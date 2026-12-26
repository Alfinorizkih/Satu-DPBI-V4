import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import nodemailer from 'nodemailer';
import type { DatabaseSync } from 'node:sqlite';
import { PRIVATE_STORAGE_DIR } from './db';
import { PROVINCE_BY_CODE } from '../src/lib/provinces';
import { csvSafeCell, renderEmailTemplate, ROLE_LABELS, validateEmailTemplatePlaceholders } from '../src/lib/rbac';
import {
  determineEligibleInactiveMilestone,
  shouldSendNotificationEmailForCategory,
} from '../src/lib/documentVerify';
import type { EmailAttachmentRecord, RoleCode } from '../src/lib/types';

export interface AudienceFilter {
  mode?: 'single' | 'bulk' | 'transactional';
  allActive?: boolean;
  roles?: string[];
  bidang?: string;
  provinceCode?: string;
  batchId?: string;
  manualEmails?: string[];
}

export interface ResolvedRecipient {
  userId: string | null;
  email: string;
  fullName: string;
  jabatan: string;
  role?: string;
  provinsi: string;
  kabupaten?: string;
  angkatan: string;
  nomorAnggota?: string;
  unsubscribeToken?: string;
}

export function ensurePromoPreferenceRow(
  db: DatabaseSync,
  emailRaw: string,
  userId?: string | null,
  partnerId?: string | null
): { email: string; optInPromo: boolean; unsubscribeToken: string } {
  const email = String(emailRaw || '').trim().toLowerCase();
  const existing = db
    .prepare('SELECT email, opt_in_promo, unsubscribe_token FROM promotional_email_preferences WHERE LOWER(email) = ? LIMIT 1')
    .get(email) as { email: string; opt_in_promo: number; unsubscribe_token: string } | undefined;
  if (existing) {
    return {
      email: existing.email,
      optInPromo: Number(existing.opt_in_promo ?? 1) === 1,
      unsubscribeToken: existing.unsubscribe_token,
    };
  }
  const token = crypto.randomBytes(20).toString('hex');
  const now = new Date().toISOString();
  db.prepare(
    `INSERT OR IGNORE INTO promotional_email_preferences
     (email, user_id, partner_id, opt_in_promo, unsubscribe_token, unsubscribed_at, unsubscribe_reason, updated_at)
     VALUES (?, ?, ?, 1, ?, NULL, '', ?)`
  ).run(email, userId || null, partnerId || null, token, now);
  const created = db
    .prepare('SELECT email, opt_in_promo, unsubscribe_token FROM promotional_email_preferences WHERE LOWER(email) = ? LIMIT 1')
    .get(email) as { email: string; opt_in_promo: number; unsubscribe_token: string };
  return {
    email: created?.email || email,
    optInPromo: Number(created?.opt_in_promo ?? 1) === 1,
    unsubscribeToken: created?.unsubscribe_token || token,
  };
}

export function resolvePromoAudienceWithOptOut(
  db: DatabaseSync,
  filter: AudienceFilter & { includeVerifiedPartners?: boolean },
  frequencyCapHours = 24
): {
  recipients: ResolvedRecipient[];
  totalMatched: number;
  optedOutExcludedCount: number;
  cappedRecentCount: number;
  truncatedByLimit: boolean;
  batchLimit: number;
} {
  const base = resolveEmailAudience(db, filter);
  const combinedMap = new Map<string, ResolvedRecipient>();
  for (const r of base.recipients) {
    combinedMap.set(r.email.toLowerCase(), r);
  }
  if (filter.includeVerifiedPartners) {
    const partnerRows = db
      .prepare("SELECT id, email, pic_name, organization_name, province_code FROM partner_accounts WHERE status = 'aktif' AND verification_status IN ('disetujui', 'terverifikasi')")
      .all() as Record<string, unknown>[];
    for (const p of partnerRows) {
      const em = String(p.email || '').trim().toLowerCase();
      if (!isValidEmailAddress(em) || combinedMap.has(em)) continue;
      const provCode = p.province_code ? String(p.province_code) : null;
      combinedMap.set(em, {
        userId: null,
        email: em,
        fullName: String(p.pic_name || p.organization_name || em),
        jabatan: `PIC Mitra (${String(p.organization_name || 'Mitra')})`,
        role: 'Mitra Resmi',
        provinsi: provCode ? PROVINCE_BY_CODE.get(provCode)?.name ?? provCode : 'Nasional',
        kabupaten: '—',
        angkatan: 'Mitra Resmi',
        nomorAnggota: '—',
      });
    }
  }

  const allCandidates = [...combinedMap.values()];
  const cutoffIso = frequencyCapHours > 0 ? new Date(Date.now() - frequencyCapHours * 3600_000).toISOString() : null;
  let optedOutExcludedCount = 0;
  let cappedRecentCount = 0;
  const eligible: ResolvedRecipient[] = [];

  for (const cand of allCandidates) {
    const pref = ensurePromoPreferenceRow(db, cand.email, cand.userId);
    if (!pref.optInPromo) {
      optedOutExcludedCount += 1;
      continue;
    }
    if (cutoffIso) {
      const recentPromo = db
        .prepare(
          `SELECT 1 FROM email_logs l
           JOIN email_campaigns c ON c.id = l.campaign_id
           WHERE LOWER(l.recipient_email) = ?
             AND COALESCE(c.campaign_type, 'operasional') = 'promosi_publikasi'
             AND COALESCE(l.sent_at, l.created_at) >= ?
           LIMIT 1`
        )
        .get(cand.email.toLowerCase(), cutoffIso);
      if (recentPromo) {
        cappedRecentCount += 1;
        continue;
      }
    }
    eligible.push({ ...cand, unsubscribeToken: pref.unsubscribeToken });
  }

  return {
    recipients: eligible.slice(0, base.batchLimit),
    totalMatched: allCandidates.length,
    optedOutExcludedCount,
    cappedRecentCount,
    truncatedByLimit: eligible.length > base.batchLimit,
    batchLimit: base.batchLimit,
  };
}

const BLOCKED_ATTACHMENT_EXTENSIONS = new Set([
  '.exe', '.bat', '.cmd', '.sh', '.msi', '.dll', '.js', '.mjs', '.cjs', '.vbs', '.ps1', '.php', '.py', '.rb', '.jar',
]);

export function getEmailRuntimeStatus(): {
  smtpConfigured: boolean;
  deliveryMode: 'smtp_live' | 'sandbox_outbox';
  senderAddress: string;
  batchLimit: number;
  ratePerMin: number;
  hostLabel: string | null;
} {
  const host = (process.env.SMTP_HOST || '').trim();
  const smtpConfigured = Boolean(host);
  return {
    smtpConfigured,
    deliveryMode: smtpConfigured ? 'smtp_live' : 'sandbox_outbox',
    senderAddress: (process.env.SMTP_FROM || 'SATU DPBI <noreply@dpbi.or.id>').trim(),
    batchLimit: Math.max(1, Math.min(100, Number(process.env.EMAIL_BATCH_LIMIT || 100) || 100)),
    ratePerMin: Math.max(5, Math.min(600, Number(process.env.EMAIL_RATE_PER_MIN || 100) || 100)),
    hostLabel: smtpConfigured ? host : null,
  };
}

function isValidEmailAddress(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

export interface SmtpVerificationSnapshot {
  ok: boolean;
  smtpConfigured: boolean;
  deliveryMode: 'smtp_live' | 'sandbox_outbox';
  host: string | null;
  port: number;
  secure: boolean;
  senderAddress: string;
  latencyMs: number;
  error: string | null;
  checkedAt: string;
}

let lastSmtpVerification: SmtpVerificationSnapshot | null = null;

export function getLastSmtpVerificationSnapshot(): SmtpVerificationSnapshot | null {
  return lastSmtpVerification;
}

export async function verifySmtpConnection(): Promise<SmtpVerificationSnapshot> {
  const runtime = getEmailRuntimeStatus();
  const host = (process.env.SMTP_HOST || '').trim() || null;
  const port = Number(process.env.SMTP_PORT || 587) || 587;
  const secure = process.env.SMTP_SECURE === 'true';
  const checkedAt = new Date().toISOString();

  if (!runtime.smtpConfigured || !host) {
    const snap: SmtpVerificationSnapshot = {
      ok: false,
      smtpConfigured: false,
      deliveryMode: 'sandbox_outbox',
      host: null,
      port,
      secure,
      senderAddress: runtime.senderAddress,
      latencyMs: 0,
      error: 'Variabel SMTP_HOST belum dikonfigurasi pada server.',
      checkedAt,
    };
    lastSmtpVerification = snap;
    return snap;
  }

  const startedAt = Date.now();
  try {
    const transporter = nodemailer.createTransport({
      host,
      port,
      secure,
      connectionTimeout: 10_000,
      greetingTimeout: 8_000,
      socketTimeout: 10_000,
      auth:
        process.env.SMTP_USER && process.env.SMTP_PASS
          ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
          : undefined,
    });
    await transporter.verify();
    const snap: SmtpVerificationSnapshot = {
      ok: true,
      smtpConfigured: true,
      deliveryMode: 'smtp_live',
      host,
      port,
      secure,
      senderAddress: runtime.senderAddress,
      latencyMs: Math.max(1, Date.now() - startedAt),
      error: null,
      checkedAt,
    };
    lastSmtpVerification = snap;
    return snap;
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : 'Gagal terhubung ke server SMTP.';
    const safeMsg = rawMsg.replace(/pass[^\s]*/gi, '[TERLINDUNGI]').slice(0, 240);
    const snap: SmtpVerificationSnapshot = {
      ok: false,
      smtpConfigured: true,
      deliveryMode: 'smtp_live',
      host,
      port,
      secure,
      senderAddress: runtime.senderAddress,
      latencyMs: Math.max(1, Date.now() - startedAt),
      error: safeMsg,
      checkedAt,
    };
    lastSmtpVerification = snap;
    return snap;
  }
}

export function resolveEmailAttachmentsForOwner(
  db: DatabaseSync,
  ownerType: 'template' | 'campaign',
  ownerId: string
): { records: EmailAttachmentRecord[]; mailAttachments: { filename: string; path: string; contentType?: string }[] } {
  const rows = db
    .prepare(
      `SELECT ea.id, ea.owner_type, ea.owner_id, ea.file_id, ea.file_name, ea.mime_type, ea.size_bytes, ea.created_at,
              sf.stored_name, sf.is_archived
       FROM email_attachments ea
       JOIN stored_files sf ON sf.id = ea.file_id
       WHERE ea.owner_type = ? AND ea.owner_id = ?
       ORDER BY ea.created_at ASC`
    )
    .all(ownerType, ownerId) as Record<string, unknown>[];

  const records: EmailAttachmentRecord[] = [];
  const mailAttachments: { filename: string; path: string; contentType?: string }[] = [];
  const resolvedBase = path.resolve(PRIVATE_STORAGE_DIR);

  for (const r of rows) {
    const fileName = String(r.file_name || 'lampiran');
    const ext = path.extname(fileName).toLowerCase();
    const isArchived = Number(r.is_archived || 0) === 1;
    records.push({
      id: String(r.id),
      ownerType: ownerType,
      ownerId: String(r.owner_id),
      fileId: String(r.file_id),
      fileName,
      mimeType: String(r.mime_type || 'application/octet-stream'),
      sizeBytes: Number(r.size_bytes || 0),
      createdAt: String(r.created_at),
    });
    if (isArchived || BLOCKED_ATTACHMENT_EXTENSIONS.has(ext)) continue;
    const storedName = String(r.stored_name || '');
    const targetPath = path.resolve(resolvedBase, storedName);
    if (!targetPath.startsWith(resolvedBase + path.sep)) continue;
    if (fs.existsSync(targetPath)) {
      mailAttachments.push({
        filename: fileName,
        path: targetPath,
        contentType: String(r.mime_type || 'application/octet-stream'),
      });
    }
  }

  return { records, mailAttachments };
}

export function resolveEmailAudience(
  db: DatabaseSync,
  filter: AudienceFilter
): {
  recipients: ResolvedRecipient[];
  totalMatched: number;
  truncatedByLimit: boolean;
  batchLimit: number;
} {
  const { batchLimit } = getEmailRuntimeStatus();
  const byEmail = new Map<string, ResolvedRecipient>();

  const hasUserFilters =
    Boolean(filter.allActive) ||
    Boolean(filter.roles && filter.roles.length > 0) ||
    Boolean(filter.bidang?.trim()) ||
    Boolean(filter.provinceCode?.trim()) ||
    Boolean(filter.batchId?.trim());

  if (hasUserFilters) {
    const conds: string[] = ["u.account_status IN ('aktif', 'alumni_terbatas')"];
    const params: unknown[] = [];

    if (filter.roles && filter.roles.length > 0) {
      conds.push(`u.role IN (${filter.roles.map(() => '?').join(',')})`);
      params.push(...filter.roles);
    }
    if (filter.bidang?.trim()) {
      conds.push("LOWER(COALESCE(u.bidang, '')) = LOWER(?)");
      params.push(filter.bidang.trim());
    }
    if (filter.provinceCode?.trim()) {
      conds.push('u.province_code = ?');
      params.push(filter.provinceCode.trim());
    }
    if (filter.batchId?.trim()) {
      conds.push('u.batch_id = ?');
      params.push(filter.batchId.trim());
    }

    const rows = db
      .prepare(
        `SELECT u.id, u.email, u.full_name, u.role, u.province_code, u.batch_id,
                b.name AS batch_name, p.regency, p.member_number
         FROM users u
         LEFT JOIN batches b ON b.id = u.batch_id
         LEFT JOIN personnel p ON p.id = u.personnel_id
         WHERE ${conds.join(' AND ')}
         ORDER BY u.full_name ASC`
      )
      .all(...(params as string[])) as Record<string, unknown>[];

    for (const r of rows) {
      const email = String(r.email || '').trim().toLowerCase();
      if (!isValidEmailAddress(email) || byEmail.has(email)) continue;
      const role = String(r.role) as RoleCode;
      const provCode = r.province_code ? String(r.province_code) : null;
      byEmail.set(email, {
        userId: String(r.id),
        email,
        fullName: String(r.full_name || email),
        jabatan: ROLE_LABELS[role] ?? role,
        role: ROLE_LABELS[role] ?? role,
        provinsi: provCode ? PROVINCE_BY_CODE.get(provCode)?.name ?? provCode : 'Nasional',
        kabupaten: r.regency ? String(r.regency) : '—',
        angkatan: r.batch_name ? String(r.batch_name) : 'Nasional',
        nomorAnggota: r.member_number ? String(r.member_number) : '—',
      });
    }
  }

  for (const raw of filter.manualEmails ?? []) {
    const email = raw.trim().toLowerCase();
    if (!isValidEmailAddress(email) || byEmail.has(email)) continue;
    const existing = db
      .prepare(
        `SELECT u.id, u.full_name, u.role, u.province_code, b.name AS batch_name, p.regency, p.member_number
         FROM users u
         LEFT JOIN batches b ON b.id = u.batch_id
         LEFT JOIN personnel p ON p.id = u.personnel_id
         WHERE LOWER(u.email) = ? LIMIT 1`
      )
      .get(email) as Record<string, unknown> | undefined;

    if (existing) {
      const role = String(existing.role) as RoleCode;
      const provCode = existing.province_code ? String(existing.province_code) : null;
      byEmail.set(email, {
        userId: String(existing.id),
        email,
        fullName: String(existing.full_name),
        jabatan: ROLE_LABELS[role] ?? role,
        role: ROLE_LABELS[role] ?? role,
        provinsi: provCode ? PROVINCE_BY_CODE.get(provCode)?.name ?? provCode : 'Nasional',
        kabupaten: existing.regency ? String(existing.regency) : '—',
        angkatan: existing.batch_name ? String(existing.batch_name) : 'Nasional',
        nomorAnggota: existing.member_number ? String(existing.member_number) : '—',
      });
    } else {
      const persOnly = db
        .prepare(
          `SELECT p.full_name, p.position_title, p.role_code, p.province_code, p.regency, p.member_number, b.name AS batch_name
           FROM personnel p LEFT JOIN batches b ON b.id = p.batch_id
           WHERE LOWER(p.email) = ? LIMIT 1`
        )
        .get(email) as Record<string, unknown> | undefined;

      if (persOnly) {
        const provCode = persOnly.province_code ? String(persOnly.province_code) : null;
        byEmail.set(email, {
          userId: null,
          email,
          fullName: String(persOnly.full_name),
          jabatan: String(persOnly.position_title || 'Personel DPBI'),
          role: ROLE_LABELS[String(persOnly.role_code) as RoleCode] ?? String(persOnly.role_code || 'duta'),
          provinsi: provCode ? PROVINCE_BY_CODE.get(provCode)?.name ?? provCode : 'Nasional',
          kabupaten: persOnly.regency ? String(persOnly.regency) : '—',
          angkatan: persOnly.batch_name ? String(persOnly.batch_name) : 'Nasional',
          nomorAnggota: persOnly.member_number ? String(persOnly.member_number) : '—',
        });
      } else {
        byEmail.set(email, {
          userId: null,
          email,
          fullName: email.split('@')[0],
          jabatan: 'Penerima Eksternal / Undangan',
          role: 'Eksternal',
          provinsi: 'Nasional',
          kabupaten: '—',
          angkatan: '—',
          nomorAnggota: '—',
        });
      }
    }
  }

  const all = [...byEmail.values()];
  return {
    recipients: all.slice(0, batchLimit),
    totalMatched: all.length,
    truncatedByLimit: all.length > batchLimit,
    batchLimit,
  };
}

function buildTemplateVars(
  r: ResolvedRecipient,
  campaignId: string,
  tanggalLabel: string,
  meta?: {
    referenceCode?: string;
    nomorSurat?: string;
    nomorPengajuan?: string;
    namaProgram?: string;
    tenggat?: string;
    tautan?: string;
    tautanAktivasi?: string;
    tautanDokumen?: string;
    catatanPemeriksa?: string;
    namaPemeriksa?: string;
    kodeOtp?: string;
    jumlahNotifikasi?: string | number;
  },
  db?: DatabaseSync
): Record<string, string> {
  const appUrl = (process.env.APP_URL || 'https://satu.dutapelajarberbudaya.web.id').replace(/\/$/, '');
  const ref = meta?.referenceCode || campaignId.slice(0, 8).toUpperCase();
  const baseLink = meta?.tautan || appUrl;
  let unreadNotifCount = meta?.jumlahNotifikasi !== undefined ? String(meta.jumlahNotifikasi) : '0';
  if (meta?.jumlahNotifikasi === undefined && db && r.userId) {
    try {
      const cntRow = db
        .prepare('SELECT COUNT(*) AS c FROM notifications WHERE user_id = ? AND is_read = 0')
        .get(r.userId) as { c: number } | undefined;
      unreadNotifCount = String(cntRow?.c ?? 0);
    } catch {
      unreadNotifCount = '0';
    }
  }
  return {
    nama: r.fullName,
    email: r.email,
    jabatan: r.jabatan,
    role: r.role || r.jabatan,
    provinsi: r.provinsi,
    kabupaten: r.kabupaten || '—',
    angkatan: r.angkatan,
    nomor_anggota: r.nomorAnggota || '—',
    nomor_surat: meta?.nomorSurat || ref,
    nomor_pengajuan: meta?.nomorPengajuan || ref,
    nomor_dokumen: meta?.nomorSurat || meta?.referenceCode || ref,
    nama_program: meta?.namaProgram || 'Program Resmi DPBI',
    judul_kegiatan: meta?.namaProgram || meta?.nomorPengajuan || 'Kegiatan Resmi DPBI',
    tanggal: tanggalLabel,
    tenggat: meta?.tenggat || tanggalLabel,
    tautan: baseLink,
    tautan_aktivasi: meta?.tautanAktivasi || baseLink,
    tautan_dokumen: meta?.tautanDokumen || `${appUrl}/dokumen`,
    tautan_aksi: meta?.tautanAktivasi || meta?.tautan || baseLink,
    catatan_pemeriksa: meta?.catatanPemeriksa || '—',
    nama_pemeriksa: meta?.namaPemeriksa || 'Sekretariat Nasional DPBI',
    nama_organisasi: 'Duta Pelajar Berbudaya Indonesia (DPBI)',
    referensi: ref,
    jumlah_notifikasi: unreadNotifCount,
    kode_otp: meta?.kodeOtp || '',
  };
}

function redactSensitiveTokenInLog(text: string): string {
  return text
    .replace(/([?&]token=)[a-zA-Z0-9_-]{12,}/g, '$1[TOKEN_TERLINDUNGI]')
    .replace(/(Kode\s*OTP\s*:\s*)\d{6}/gi, '$1[OTP_TERLINDUNGI]');
}

function escapeHtmlEmail(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function sanitizeEmailHtmlFragment(rawHtml: string): string {
  const input = String(rawHtml || '').trim();
  if (!input) return '';
  return input
    .replace(/<(script|iframe|frame|frameset|object|embed|applet|svg|math|form|noscript)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<\/?(script|iframe|frame|frameset|object|embed|applet|svg|math|form|base|link|noscript)\b[^>]*>/gi, '')
    .replace(/<meta\b[^>]*http-equiv\s*=[^>]*>/gi, '')
    .replace(/\s+on[a-z0-9_-]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(
      /\b(href|src|action|formaction|poster|background)\s*=\s*(["']?)\s*(?:javascript|vbscript|data\s*:\s*text\/html|data\s*:\s*image\/svg\+xml)[^"'>\s]*\2/gi,
      '$1="#"'
    )
    .replace(/expression\s*\([^)]*\)/gi, '')
    .replace(/url\s*\([^)]*\)/gi, 'none')
    .trim();
}

function formatParagraphHtml(paragraph: string): string {
  const escaped = escapeHtmlEmail(paragraph);
  const linked = escaped.replace(
    /(https?:\/\/[^\s<"]+)/g,
    '<a href="$1" style="color:#0284C7;text-decoration:underline;word-break:break-all;">$1</a>'
  );
  return `<p style="margin:0 0 14px 0;line-height:1.65;color:#334155;font-size:14px;">${linked.replace(/\n/g, '<br/>')}</p>`;
}

export interface BrandedEmailShellOptions {
  preheader?: string;
  headline?: string;
  subheadline?: string;
  dataRows?: { label: string; value: string }[];
  ctaLabel?: string;
  ctaUrl?: string;
  helpNote?: string;
  contactEmail?: string;
  orgDisplayName?: string;
}

export function wrapBrandedEmailShell(
  subject: string,
  innerHtml: string,
  preheaderOrOptions?: string | BrandedEmailShellOptions
): string {
  const appUrl = (process.env.APP_URL || 'https://satu.dutapelajarberbudaya.web.id').replace(/\/$/, '');
  const logoSatuUrl = `${appUrl}/assets/aistudio/icon-utama_7bb14cc7.png`;
  const logoDpbiUrl = `${appUrl}/assets/aistudio/logotp_bf31c116.png`;
  const opts: BrandedEmailShellOptions =
    typeof preheaderOrOptions === 'string'
      ? { preheader: preheaderOrOptions }
      : preheaderOrOptions || {};
  const headline = (opts.headline || subject).trim();
  const subheadline = (
    opts.subheadline || 'Sistem Administrasi Terpadu Duta Pelajar Berbudaya Indonesia'
  ).trim();
  const orgDisplayName = (opts.orgDisplayName || 'Duta Pelajar Berbudaya Indonesia').trim();
  const officialContactEmail = (opts.contactEmail || 'dutapelajarberbudayaindonesia@gmail.com').trim();
  const helpCenterUrl = `${appUrl}/bantuan`;
  const privacyUrl = `${appUrl}/privasi`;
  const preheaderText = (opts.preheader || `${headline} — Pemberitahuan resmi SATU DPBI.`).slice(0, 140);
  const year = new Date().getFullYear();

  const dataBoxHtml =
    opts.dataRows && opts.dataRows.length > 0
      ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:20px 0 8px 0;background-color:#F8FAFC;border:1px solid #CBD5E1;border-left:4px solid #C9972C;">
           ${opts.dataRows
             .map(
               (row, idx) => `<tr>
                 <td style="padding:10px 14px;${idx < opts.dataRows!.length - 1 ? 'border-bottom:1px solid #E2E8F0;' : ''}font-size:12px;font-weight:700;color:#475569;width:38%;vertical-align:top;">${escapeHtmlEmail(row.label)}</td>
                 <td style="padding:10px 14px;${idx < opts.dataRows!.length - 1 ? 'border-bottom:1px solid #E2E8F0;' : ''}font-size:13px;font-weight:600;color:#0B1F3A;vertical-align:top;">${escapeHtmlEmail(row.value)}</td>
               </tr>`
             )
             .join('')}
         </table>`
      : '';

  const ctaHtml =
    opts.ctaLabel && opts.ctaUrl
      ? `<table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin:24px 0 12px 0;">
           <tr>
             <td align="center" bgcolor="#0B1F3A" style="border-radius:6px;background-color:#0B1F3A;border-bottom:3px solid #C9972C;">
               <a href="${escapeHtmlEmail(opts.ctaUrl)}" style="display:inline-block;padding:12px 24px;font-size:13px;font-weight:700;color:#FFFFFF;text-decoration:none;letter-spacing:0.02em;">${escapeHtmlEmail(opts.ctaLabel)}</a>
             </td>
           </tr>
         </table>`
      : '';

  const helpNoteHtml = opts.helpNote
    ? `<p style="margin:16px 0 0 0;padding:12px 14px;background-color:#FFFBEB;border:1px solid #FDE68A;border-radius:6px;font-size:12px;line-height:1.6;color:#78350F;">${escapeHtmlEmail(opts.helpNote)}</p>`
    : '';

  return `<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1.0" />
  <title>${escapeHtmlEmail(subject)}</title>
</head>
<body style="margin:0;padding:24px 12px;background-color:#EEF2F6;font-family:'Segoe UI',Arial,Helvetica,sans-serif;color:#1E293B;-webkit-font-smoothing:antialiased;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;mso-hide:all;">${escapeHtmlEmail(preheaderText)}</div>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" align="center" style="max-width:600px;margin:0 auto;background-color:#FFFFFF;border:1px solid #CBD5E1;">
    <tr>
      <td bgcolor="#0B1F3A" style="padding:20px 28px;background-color:#0B1F3A;border-bottom:3px solid #C9972C;">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
          <tr>
            <td width="98" style="vertical-align:middle;padding-right:14px;">
              <table role="presentation" cellspacing="0" cellpadding="0" border="0">
                <tr>
                  <td style="vertical-align:middle;padding-right:8px;">
                    <img src="${escapeHtmlEmail(logoSatuUrl)}" alt="Logo Resmi SATU DPBI" height="38" style="display:block;height:38px;width:auto;border:0;border-radius:6px;" />
                  </td>
                  <td style="vertical-align:middle;border-left:1px solid rgba(255,255,255,0.28);padding-left:8px;">
                    <img src="${escapeHtmlEmail(logoDpbiUrl)}" alt="Logo Resmi Duta Pelajar Berbudaya Indonesia" height="38" style="display:block;height:38px;width:auto;border:0;" />
                  </td>
                </tr>
              </table>
            </td>
            <td style="vertical-align:middle;">
              <p style="margin:0;font-size:15px;font-weight:700;color:#FFFFFF;letter-spacing:0.03em;line-height:1.2;">SATU DPBI</p>
              <p style="margin:3px 0 0 0;font-size:11px;color:#E2E8F0;line-height:1.3;">${escapeHtmlEmail(orgDisplayName)}</p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
    <tr>
      <td style="padding:28px 28px 18px 28px;background-color:#FFFFFF;">
        <p style="margin:0 0 8px 0;font-size:11px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:#9A6E14;">Pemberitahuan Resmi Sistem</p>
        <h1 style="margin:0 0 6px 0;font-size:20px;line-height:1.32;font-weight:700;color:#0B1F3A;">${escapeHtmlEmail(headline)}</h1>
        <p style="margin:0 0 18px 0;font-size:13px;line-height:1.5;color:#64748B;">${escapeHtmlEmail(subheadline)}</p>
        <div style="border-top:1px solid #E2E8F0;padding-top:18px;color:#334155;font-size:14px;line-height:1.68;">
          ${innerHtml}
          ${dataBoxHtml}
          ${ctaHtml}
          ${helpNoteHtml}
        </div>
      </td>
    </tr>
    <tr>
      <td bgcolor="#F8FAFC" style="padding:20px 28px 24px 28px;background-color:#F8FAFC;border-top:1px solid #E2E8F0;">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
          <tr>
            <td style="font-size:12px;color:#475569;line-height:1.6;">
              <p style="margin:0 0 8px 0;padding:10px 12px;background-color:#FFFFFF;border:1px solid #E2E8F0;font-size:11px;color:#334155;line-height:1.55;">
                Email ini dikirim secara otomatis oleh sistem SATU DPBI. Mohon tidak membalas email ini. Apabila memerlukan bantuan, silakan kunjungi Pusat Bantuan SATU DPBI.
              </p>
              <p style="margin:0 0 4px 0;font-weight:700;color:#0B1F3A;">SATU DPBI — ${escapeHtmlEmail(orgDisplayName)}</p>
              <p style="margin:0 0 6px 0;font-size:11px;color:#64748B;">
                Website: <a href="${escapeHtmlEmail(appUrl)}" style="color:#0B1F3A;text-decoration:underline;">${escapeHtmlEmail(appUrl)}</a>
                &middot; Kontak Resmi: <a href="mailto:${escapeHtmlEmail(officialContactEmail)}" style="color:#0B1F3A;text-decoration:underline;">${escapeHtmlEmail(officialContactEmail)}</a>
                &middot; <a href="${escapeHtmlEmail(helpCenterUrl)}" style="color:#0B1F3A;text-decoration:underline;">Pusat Bantuan</a>
                &middot; <a href="${escapeHtmlEmail(privacyUrl)}" style="color:#0B1F3A;text-decoration:underline;">Kebijakan Privasi</a>
              </p>
              <p style="margin:0;font-size:11px;color:#64748B;">
                &copy; ${year} ${escapeHtmlEmail(orgDisplayName)}. Seluruh hak dilindungi.
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

export function wrapBrandedEmailHtml(
  subject: string,
  bodyText: string,
  preheaderOrOptions?: string | BrandedEmailShellOptions
): string {
  const paragraphs = bodyText
    .split(/\n{2,}/)
    .filter((p) => p.trim().length > 0)
    .map(formatParagraphHtml)
    .join('');
  return wrapBrandedEmailShell(subject, paragraphs || formatParagraphHtml(bodyText), preheaderOrOptions);
}

export type EmailDispatchStatus =
  | 'diterima_server_email'
  | 'terantre_outbox'
  | 'gagal'
  | 'tidak_dapat_dipastikan';

export const NO_REPLY_TEXT_NOTICE =
  'Email ini dikirim secara otomatis oleh sistem SATU DPBI. Mohon tidak membalas email ini. Apabila memerlukan bantuan, silakan kunjungi Pusat Bantuan SATU DPBI.';

export function appendNoReplyFooterText(bodyText: string): string {
  const clean = String(bodyText || '').trimEnd();
  if (/pusat bantuan satu dpbi/i.test(clean)) {
    return clean;
  }
  return `${clean}\n\n---\n${NO_REPLY_TEXT_NOTICE}\nWebsite: https://satu.dutapelajarberbudaya.web.id | Pusat Bantuan: https://satu.dutapelajarberbudaya.web.id/bantuan\n© ${new Date().getFullYear()} Duta Pelajar Berbudaya Indonesia`;
}

export async function dispatchSingleEmail(
  recipientEmail: string,
  subject: string,
  bodyText: string,
  bodyHtml?: string | null,
  attachments: { filename: string; path: string; contentType?: string }[] = []
): Promise<{
  ok: boolean;
  status: EmailDispatchStatus;
  mode: 'smtp_live' | 'sandbox_outbox';
  messageId?: string;
  error?: string;
}> {
  const runtime = getEmailRuntimeStatus();
  const finalBodyText = appendNoReplyFooterText(bodyText);
  const safeHtml = bodyHtml ? sanitizeEmailHtmlFragment(bodyHtml) : '';
  const effectiveHtml = !safeHtml
    ? wrapBrandedEmailHtml(subject, bodyText)
    : /<!doctype\s+html/i.test(safeHtml) && safeHtml.includes('Pusat Bantuan SATU DPBI') && safeHtml.includes('icon-utama_7bb14cc7.png')
    ? safeHtml
    : /<!doctype\s+html/i.test(safeHtml)
    ? wrapBrandedEmailHtml(subject, bodyText)
    : wrapBrandedEmailShell(subject, safeHtml);
  if (!runtime.smtpConfigured) {
    return {
      ok: true,
      status: 'terantre_outbox',
      mode: 'sandbox_outbox',
      messageId: `outbox-${crypto.randomBytes(6).toString('hex')}`,
    };
  }

  try {
    const transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT || 587),
      secure: process.env.SMTP_SECURE === 'true',
      connectionTimeout: 12_000,
      greetingTimeout: 10_000,
      socketTimeout: 15_000,
      auth:
        process.env.SMTP_USER && process.env.SMTP_PASS
          ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
          : undefined,
    });
    const info = await transporter.sendMail({
      from: runtime.senderAddress,
      to: recipientEmail,
      subject,
      text: finalBodyText,
      html: effectiveHtml,
      ...(attachments.length > 0 ? { attachments } : {}),
    });
    const accepted = Array.isArray(info.accepted) ? info.accepted.length : 1;
    const rejected = Array.isArray(info.rejected) ? info.rejected.length : 0;
    if (rejected > 0 && accepted === 0) {
      return {
        ok: false,
        status: 'gagal',
        mode: 'smtp_live',
        error: 'Server email tujuan menolak penerima.',
      };
    }
    return {
      ok: true,
      status: 'diterima_server_email',
      mode: 'smtp_live',
      messageId: info.messageId || `smtp-${crypto.randomBytes(6).toString('hex')}`,
    };
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : 'Gagal menghubungi server email.';
    const isAmbiguous = /timeout|ETIMEDOUT|ESOCKET|ECONNRESET/i.test(rawMsg);
    return {
      ok: false,
      status: isAmbiguous ? 'tidak_dapat_dipastikan' : 'gagal',
      mode: 'smtp_live',
      error: isAmbiguous
        ? 'Koneksi ke server email terputus sebelum konfirmasi penerimaan selesai.'
        : rawMsg.replace(/pass[^\s]*/gi, '[TERLINDUNGI]').slice(0, 240),
    };
  }
}

export function formatJakartaTimestamp(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  try {
    return `${new Intl.DateTimeFormat('id-ID', {
      timeZone: 'Asia/Jakarta',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(d)} WIB`;
  } catch {
    return iso;
  }
}

export function computeRetryBackoffIso(attempt: number, nowMs = Date.now(), baseDelayMs = 60_000): string {
  const safeAttempt = Math.max(1, attempt);
  const delayMs = Math.min(15 * 60_000, baseDelayMs * Math.pow(2, safeAttempt - 1));
  return new Date(nowMs + delayMs).toISOString();
}

export function isCampaignDueForExecution(
  row: {
    status: string;
    scheduled_at?: string | null;
    next_retry_at?: string | null;
    cancelled_at?: string | null;
    paused?: number | null;
  },
  nowIso: string
): boolean {
  if (row.cancelled_at || row.status === 'dibatalkan' || Number(row.paused || 0) === 1) {
    return false;
  }
  const nowMs = Date.parse(nowIso);
  if (Number.isNaN(nowMs)) return false;
  if (row.status === 'terjadwal') {
    if (!row.scheduled_at) return false;
    const schedMs = Date.parse(String(row.scheduled_at));
    return !Number.isNaN(schedMs) && schedMs <= nowMs;
  }
  if (row.status === 'menunggu_percobaan_ulang') {
    if (!row.next_retry_at) return true;
    const retryMs = Date.parse(String(row.next_retry_at));
    return Number.isNaN(retryMs) || retryMs <= nowMs;
  }
  return row.status === 'sedang_dikirim' || row.status === 'dalam_antrean';
}

export async function processQueuedCampaignChunk(
  db: DatabaseSync,
  campaignId: string,
  chunkSize = 15,
  options?: { nowIso?: string }
): Promise<{ processed: number; remaining: number; status: string }> {
  const startedAt = Date.now();
  const nowRefIso = options?.nowIso || new Date().toISOString();
  const cmp = db.prepare('SELECT * FROM email_campaigns WHERE id = ?').get(campaignId) as Record<string, unknown> | undefined;
  if (!cmp) {
    return { processed: 0, remaining: 0, status: 'tidak_ditemukan' };
  }
  if (Number(cmp.paused || 0) === 1 || cmp.cancelled_at || String(cmp.status) === 'dibatalkan') {
    const rem = (
      db
        .prepare("SELECT COUNT(*) AS c FROM email_queue WHERE campaign_id = ? AND queue_status IN ('dalam_antrean', 'menunggu_percobaan_ulang')")
        .get(campaignId) as { c: number }
    ).c;
    return { processed: 0, remaining: rem, status: String(cmp.status) };
  }

  const pendingItems = db
    .prepare(
      `SELECT * FROM email_queue
       WHERE campaign_id = ?
         AND (
           queue_status = 'dalam_antrean'
           OR (queue_status = 'menunggu_percobaan_ulang' AND (next_retry_at IS NULL OR next_retry_at <= ?))
         )
       ORDER BY created_at ASC LIMIT ?`
    )
    .all(campaignId, nowRefIso, chunkSize) as Record<string, unknown>[];

  if (pendingItems.length === 0) {
    const waitingRetry = db
      .prepare(
        "SELECT MIN(next_retry_at) AS next_retry, COUNT(*) AS c FROM email_queue WHERE campaign_id = ? AND queue_status = 'menunggu_percobaan_ulang'"
      )
      .get(campaignId) as { next_retry: string | null; c: number };
    if (Number(waitingRetry?.c || 0) > 0) {
      db.prepare(
        "UPDATE email_campaigns SET status = 'menunggu_percobaan_ulang', queued_count = ?, next_retry_at = ? WHERE id = ?"
      ).run(Number(waitingRetry.c), waitingRetry.next_retry || nowRefIso, campaignId);
      return { processed: 0, remaining: Number(waitingRetry.c), status: 'menunggu_percobaan_ulang' };
    }

    const counts = db
      .prepare(
        `SELECT
           SUM(CASE WHEN status IN ('terkirim', 'diterima_server_email', 'terantre_outbox') THEN 1 ELSE 0 END) AS sent_c,
           SUM(CASE WHEN status IN ('gagal', 'tidak_dapat_dipastikan') THEN 1 ELSE 0 END) AS fail_c
         FROM email_logs WHERE campaign_id = ?`
      )
      .get(campaignId) as { sent_c: number | null; fail_c: number | null };
    const sentCount = Number(counts?.sent_c ?? 0);
    const failedCount = Number(counts?.fail_c ?? 0);
    const finalStatus = failedCount > 0 && sentCount === 0 ? 'gagal' : failedCount > 0 ? 'sebagian_gagal' : 'terkirim';
    db.prepare(
      'UPDATE email_campaigns SET status = ?, sent_count = ?, failed_count = ?, queued_count = 0, next_retry_at = NULL, sent_at = COALESCE(sent_at, ?) WHERE id = ?'
    ).run(finalStatus, sentCount, failedCount, nowRefIso, campaignId);
    return { processed: 0, remaining: 0, status: finalStatus };
  }

  const { mailAttachments } = resolveEmailAttachmentsForOwner(db, 'campaign', campaignId);
  const logStmt = db.prepare(
    `INSERT INTO email_logs
     (id, campaign_id, recipient_user_id, recipient_email, recipient_name, subject_rendered, body_rendered, status, delivery_mode, delivery_channel, error_message, provider_message_id, sent_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const markProcessing = db.prepare(
    "UPDATE email_queue SET queue_status = 'sedang_diproses' WHERE id = ? AND queue_status IN ('dalam_antrean', 'menunggu_percobaan_ulang')"
  );
  const updQueueDone = db.prepare(
    'UPDATE email_queue SET queue_status = ?, attempts = attempts + 1, next_retry_at = ?, last_error = ?, processed_at = ? WHERE id = ?'
  );

  // Mark selected items in-flight atomically so concurrent workers never double-send
  const claimedItems: Record<string, unknown>[] = [];
  for (const item of pendingItems) {
    const ch = markProcessing.run(String(item.id));
    if (Number(ch.changes ?? 0) > 0) {
      claimedItems.push(item);
    }
  }

  const concurrency = 5;
  let processed = 0;
  let lastItemError: string | null = null;
  for (let i = 0; i < claimedItems.length; i += concurrency) {
    const subChunk = claimedItems.slice(i, i + concurrency);
    const results = await Promise.all(
      subChunk.map(async (item) => {
        const res = await dispatchSingleEmail(
          String(item.recipient_email),
          String(item.subject_rendered),
          String(item.body_rendered),
          item.html_rendered ? String(item.html_rendered) : null,
          mailAttachments
        );
        return { item, res };
      })
    );
    for (const { item, res } of results) {
      const now = new Date().toISOString();
      const safeBody = redactSensitiveTokenInLog(String(item.body_rendered));
      const nextAttempt = Number(item.attempts || 0) + 1;
      const maxAttempts = Math.max(1, Number(item.max_attempts || 3));
      const canRetryItem = !res.ok && nextAttempt < maxAttempts;
      if (res.error) lastItemError = res.error;

      if (canRetryItem) {
        const retryAt = computeRetryBackoffIso(nextAttempt, Date.parse(nowRefIso) || Date.now());
        updQueueDone.run('menunggu_percobaan_ulang', retryAt, res.error || 'Pengiriman sementara gagal', null, String(item.id));
        logStmt.run(
          crypto.randomUUID(),
          campaignId,
          item.recipient_user_id ? String(item.recipient_user_id) : null,
          String(item.recipient_email),
          String(item.recipient_name || item.recipient_email),
          String(item.subject_rendered),
          safeBody,
          'menunggu_percobaan_ulang',
          res.mode,
          res.mode,
          res.error || 'Menunggu percobaan ulang otomatis',
          res.messageId || null,
          null,
          now
        );
      } else {
        logStmt.run(
          crypto.randomUUID(),
          campaignId,
          item.recipient_user_id ? String(item.recipient_user_id) : null,
          String(item.recipient_email),
          String(item.recipient_name || item.recipient_email),
          String(item.subject_rendered),
          safeBody,
          res.status,
          res.mode,
          res.mode,
          res.error || null,
          res.messageId || null,
          res.ok ? now : null,
          now
        );
        updQueueDone.run(res.ok ? 'selesai' : 'gagal', null, res.error || null, now, String(item.id));
      }
      processed += 1;
    }
  }

  const remRow = db
    .prepare(
      `SELECT
         SUM(CASE WHEN queue_status IN ('dalam_antrean', 'sedang_diproses') THEN 1 ELSE 0 END) AS immediate_rem,
         SUM(CASE WHEN queue_status = 'menunggu_percobaan_ulang' THEN 1 ELSE 0 END) AS retry_rem,
         MIN(CASE WHEN queue_status = 'menunggu_percobaan_ulang' THEN next_retry_at ELSE NULL END) AS min_retry_at
       FROM email_queue WHERE campaign_id = ?`
    )
    .get(campaignId) as { immediate_rem: number | null; retry_rem: number | null; min_retry_at: string | null };

  const immediateRemaining = Number(remRow?.immediate_rem ?? 0);
  const retryRemaining = Number(remRow?.retry_rem ?? 0);
  const remaining = immediateRemaining + retryRemaining;

  const counts = db
    .prepare(
      `SELECT
         SUM(CASE WHEN status IN ('terkirim', 'diterima_server_email', 'terantre_outbox') THEN 1 ELSE 0 END) AS sent_c,
         SUM(CASE WHEN status IN ('gagal', 'tidak_dapat_dipastikan') THEN 1 ELSE 0 END) AS fail_c
       FROM email_logs WHERE campaign_id = ?`
    )
    .get(campaignId) as { sent_c: number | null; fail_c: number | null };
  const sentCount = Number(counts?.sent_c ?? 0);
  const failedCount = Number(counts?.fail_c ?? 0);

  const nextStatus =
    immediateRemaining > 0
      ? 'sedang_dikirim'
      : retryRemaining > 0
      ? 'menunggu_percobaan_ulang'
      : failedCount > 0 && sentCount === 0
      ? 'gagal'
      : failedCount > 0
      ? 'sebagian_gagal'
      : 'terkirim';

  const elapsedMs = Date.now() - startedAt;
  db.prepare(
    `UPDATE email_campaigns
     SET status = ?, sent_count = ?, failed_count = ?, queued_count = ?,
         next_retry_at = ?, last_error = COALESCE(?, last_error),
         processing_duration_ms = COALESCE(processing_duration_ms, 0) + ?,
         sent_at = CASE WHEN ? IN ('terkirim', 'sebagian_gagal') THEN COALESCE(sent_at, ?) ELSE sent_at END
     WHERE id = ?`
  ).run(
    nextStatus,
    sentCount,
    failedCount,
    remaining,
    retryRemaining > 0 ? remRow.min_retry_at || computeRetryBackoffIso(1) : null,
    lastItemError,
    elapsedMs,
    nextStatus,
    nowRefIso,
    campaignId
  );

  return { processed, remaining, status: nextStatus };
}

export function scheduleCampaignQueueTick(db: DatabaseSync, campaignId: string, delayMs = 150): void {
  setTimeout(async () => {
    try {
      const res = await processQueuedCampaignChunk(db, campaignId, 15);
      if (res.remaining > 0 && res.status === 'sedang_dikirim') {
        scheduleCampaignQueueTick(db, campaignId, delayMs);
      }
    } catch {
      // Non-fatal background queue tick failure; scheduler tick will recover
    }
  }, delayMs);
}

export function enqueueScheduledCampaign(
  db: DatabaseSync,
  campaignId: string,
  nowIso = new Date().toISOString()
): { queued: number; status: string } {
  const cmp = db.prepare('SELECT * FROM email_campaigns WHERE id = ?').get(campaignId) as Record<string, unknown> | undefined;
  if (!cmp) return { queued: 0, status: 'tidak_ditemukan' };

  const existingCount = (
    db.prepare('SELECT COUNT(*) AS c FROM email_queue WHERE campaign_id = ?').get(campaignId) as { c: number }
  ).c;
  if (existingCount > 0) {
    return { queued: existingCount, status: String(cmp.status) };
  }

  let filter: AudienceFilter = {};
  try {
    filter = JSON.parse(String(cmp.audience_filter_json || '{}')) as AudienceFilter;
  } catch {
    filter = { mode: 'single' };
  }
  const resolved = resolveEmailAudience(db, filter);
  if (resolved.recipients.length === 0) {
    db.prepare(
      "UPDATE email_campaigns SET status = 'gagal', queued_count = 0, last_error = ? WHERE id = ?"
    ).run('Tidak ada alamat email penerima yang valid pada saat eksekusi jadwal.', campaignId);
    return { queued: 0, status: 'gagal' };
  }

  const tanggalLabel = new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    day: '2-digit',
    month: 'long',
    year: 'numeric',
  }).format(new Date(nowIso));

  const subjectTpl = String(cmp.subject || '');
  const bodyTpl = String(cmp.body_text || '');
  const htmlTpl = cmp.body_html ? sanitizeEmailHtmlFragment(String(cmp.body_html)) : null;
  const maxAttempts = Math.max(1, Number(cmp.max_attempts || 3));

  db.exec('BEGIN IMMEDIATE');
  try {
    const qStmt = db.prepare(
      `INSERT INTO email_queue
       (id, campaign_id, recipient_user_id, recipient_email, recipient_name, subject_rendered, body_rendered, html_rendered, queue_status, attempts, max_attempts, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'dalam_antrean', 0, ?, ?)`
    );
    for (const r of resolved.recipients) {
      const vars = buildTemplateVars(r, campaignId, tanggalLabel, undefined, db);
      const subjectRendered = renderEmailTemplate(subjectTpl, vars);
      const bodyRendered = renderEmailTemplate(bodyTpl, vars);
      const htmlRendered = htmlTpl ? renderEmailTemplate(htmlTpl, vars, { htmlEscape: true }) : null;
      qStmt.run(
        crypto.randomUUID(),
        campaignId,
        r.userId,
        r.email,
        r.fullName,
        subjectRendered,
        bodyRendered,
        htmlRendered,
        maxAttempts,
        nowIso
      );
    }
    db.prepare(
      "UPDATE email_campaigns SET status = 'sedang_dikirim', total_recipients = ?, queued_count = ?, attempts = attempts + 1 WHERE id = ?"
    ).run(resolved.recipients.length, resolved.recipients.length, campaignId);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  return { queued: resolved.recipients.length, status: 'sedang_dikirim' };
}

export function rescheduleEmailCampaign(
  db: DatabaseSync,
  campaignId: string,
  newScheduledAtIso: string,
  timezone = 'Asia/Jakarta'
): { ok: boolean; scheduledAt: string; timezone: string } {
  const parsed = Date.parse(newScheduledAtIso);
  if (Number.isNaN(parsed)) {
    throw new Error('Format waktu penjadwalan baru tidak valid.');
  }
  const cmp = db.prepare('SELECT id, status FROM email_campaigns WHERE id = ?').get(campaignId) as
    | { id: string; status: string }
    | undefined;
  if (!cmp) {
    throw new Error('Kampanye email tidak ditemukan.');
  }
  if (['terkirim', 'dibatalkan'].includes(cmp.status)) {
    throw new Error('Kampanye yang sudah terkirim atau dibatalkan tidak dapat dijadwalkan ulang.');
  }
  const canonicalIso = new Date(parsed).toISOString();
  db.prepare(
    `UPDATE email_campaigns
     SET status = 'terjadwal', scheduled_at = ?, timezone = ?, paused = 0,
         next_retry_at = NULL, locked_by = NULL, locked_at = NULL, cancelled_at = NULL, last_error = NULL
     WHERE id = ?`
  ).run(canonicalIso, timezone || 'Asia/Jakarta', campaignId);
  return { ok: true, scheduledAt: canonicalIso, timezone: timezone || 'Asia/Jakarta' };
}

export function updateScheduledCampaign(
  db: DatabaseSync,
  campaignId: string,
  patch: {
    title?: string;
    templateId?: string | null;
    subject?: string;
    bodyText?: string;
    bodyHtml?: string | null;
    audienceFilter?: AudienceFilter;
    resolvedRecipientCount?: number;
    attachmentFiles?: { fileId: string; fileName: string; mimeType: string; sizeBytes: number }[];
    updatedBy?: string;
    paused?: boolean;
    scheduledAt?: string | null;
    timezone?: string;
  }
): {
  ok: boolean;
  status: string;
  scheduledAt: string | null;
  totalRecipients: number;
  paused: boolean;
} {
  const existing = db.prepare('SELECT * FROM email_campaigns WHERE id = ?').get(campaignId) as
    | Record<string, unknown>
    | undefined;
  if (!existing) {
    throw new Error('Kampanye email tidak ditemukan.');
  }
  const currentStatus = String(existing.status || '');
  if (!['draft', 'terjadwal', 'gagal', 'menunggu_percobaan_ulang', 'dibatalkan'].includes(currentStatus)) {
    throw new Error('Kampanye yang sudah terkirim atau sedang diproses tidak dapat diubah.');
  }

  const nextTitle = patch.title !== undefined ? patch.title.trim() : String(existing.title || '');
  const nextTemplateId =
    patch.templateId !== undefined ? (patch.templateId ? patch.templateId.trim() : null) : (existing.template_id ? String(existing.template_id) : null);
  const nextSubject = patch.subject !== undefined ? patch.subject.trim() : String(existing.subject || '');
  const nextBodyText = patch.bodyText !== undefined ? patch.bodyText.trim() : String(existing.body_text || '');
  const nextBodyHtml =
    patch.bodyHtml !== undefined
      ? patch.bodyHtml
        ? sanitizeEmailHtmlFragment(patch.bodyHtml)
        : null
      : existing.body_html
      ? sanitizeEmailHtmlFragment(String(existing.body_html))
      : null;

  if (!nextTitle || !nextSubject || !nextBodyText) {
    throw new Error('Judul, subjek, dan isi pesan kampanye wajib diisi.');
  }

  const subCheck = validateEmailTemplatePlaceholders(nextSubject);
  const bodyCheck = validateEmailTemplatePlaceholders(nextBodyText);
  const htmlCheck = nextBodyHtml
    ? validateEmailTemplatePlaceholders(nextBodyHtml)
    : { valid: true, invalidVariables: [], unclosedBraces: false };
  if (!subCheck.valid || !bodyCheck.valid || !htmlCheck.valid) {
    const bad = [...subCheck.invalidVariables, ...bodyCheck.invalidVariables, ...htmlCheck.invalidVariables];
    throw new Error(
      bad.length > 0
        ? `Variabel templat tidak valid: ${bad.map((v) => `{{${v}}}`).join(', ')}.`
        : 'Format tanda kurung kurawal {{variabel}} pada templat belum tertutup dengan benar.'
    );
  }

  let nextAudienceJson = String(existing.audience_filter_json || '{"mode":"single"}');
  let nextTotalRecipients = Number(existing.total_recipients || 0);
  if (patch.audienceFilter !== undefined) {
    const resolvedCount =
      patch.resolvedRecipientCount !== undefined
        ? patch.resolvedRecipientCount
        : resolveEmailAudience(db, patch.audienceFilter).recipients.length;
    if (resolvedCount === 0) {
      throw new Error('Target penerima tidak boleh kosong. Pastikan minimal 1 alamat email valid.');
    }
    nextAudienceJson = JSON.stringify(patch.audienceFilter);
    nextTotalRecipients = resolvedCount;
  }

  let nextScheduledAt = existing.scheduled_at ? String(existing.scheduled_at) : null;
  let nextStatus = currentStatus;
  if (patch.scheduledAt !== undefined) {
    if (patch.scheduledAt === null || patch.scheduledAt.trim() === '') {
      nextScheduledAt = null;
      if (nextStatus === 'terjadwal') nextStatus = 'draft';
    } else {
      const parsed = Date.parse(patch.scheduledAt);
      if (Number.isNaN(parsed)) {
        throw new Error('Format waktu penjadwalan tidak valid.');
      }
      nextScheduledAt = new Date(parsed).toISOString();
      nextStatus = 'terjadwal';
    }
  }

  const nextPaused =
    patch.paused !== undefined
      ? patch.paused
        ? 1
        : 0
      : ['terjadwal', 'draft'].includes(nextStatus) && patch.scheduledAt !== undefined
      ? 0
      : Number(existing.paused || 0);

  const nextTimezone = (patch.timezone || String(existing.timezone || 'Asia/Jakarta')).trim() || 'Asia/Jakarta';
  const now = new Date().toISOString();

  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare(
      `UPDATE email_campaigns
       SET title = ?, template_id = ?, subject = ?, body_text = ?, body_html = ?,
           audience_filter_json = ?, total_recipients = ?,
           scheduled_at = ?, timezone = ?, status = ?, paused = ?,
           cancelled_at = CASE WHEN ? = 'terjadwal' THEN NULL ELSE cancelled_at END,
           next_retry_at = CASE WHEN ? IN ('terjadwal', 'draft') THEN NULL ELSE next_retry_at END,
           last_error = CASE WHEN ? IN ('terjadwal', 'draft') THEN NULL ELSE last_error END
       WHERE id = ?`
    ).run(
      nextTitle,
      nextTemplateId,
      nextSubject,
      nextBodyText,
      nextBodyHtml,
      nextAudienceJson,
      nextTotalRecipients,
      nextScheduledAt,
      nextTimezone,
      nextStatus,
      nextPaused,
      nextStatus,
      nextStatus,
      nextStatus,
      campaignId
    );

    if (patch.attachmentFiles !== undefined) {
      db.prepare("DELETE FROM email_attachments WHERE owner_type = 'campaign' AND owner_id = ?").run(campaignId);
      if (patch.attachmentFiles.length > 0) {
        const attStmt = db.prepare(
          `INSERT INTO email_attachments (id, owner_type, owner_id, file_id, file_name, mime_type, size_bytes, uploaded_by, created_at)
           VALUES (?, 'campaign', ?, ?, ?, ?, ?, ?, ?)`
        );
        for (const f of patch.attachmentFiles) {
          attStmt.run(
            crypto.randomUUID(),
            campaignId,
            f.fileId,
            f.fileName,
            f.mimeType,
            f.sizeBytes,
            patch.updatedBy || String(existing.created_by || 'system'),
            now
          );
        }
      }
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  return {
    ok: true,
    status: nextStatus,
    scheduledAt: nextScheduledAt,
    totalRecipients: nextTotalRecipients,
    paused: Boolean(nextPaused),
  };
}

export function deleteEmailCampaign(db: DatabaseSync, campaignId: string): { ok: boolean; title: string } {
  const existing = db.prepare('SELECT id, title, status, locked_by, locked_at FROM email_campaigns WHERE id = ?').get(campaignId) as
    | { id: string; title: string; status: string; locked_by: string | null; locked_at: string | null }
    | undefined;
  if (!existing) {
    throw new Error('Kampanye email tidak ditemukan.');
  }
  if (existing.status === 'terkirim') {
    throw new Error('Riwayat kampanye yang sudah terkirim tidak dapat dihapus demi keutuhan jejak audit.');
  }
  if (existing.status === 'sedang_dikirim') {
    throw new Error('Hentikan atau batalkan kampanye yang sedang dikirim sebelum menghapusnya.');
  }
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare("DELETE FROM email_attachments WHERE owner_type = 'campaign' AND owner_id = ?").run(campaignId);
    db.prepare('DELETE FROM email_queue WHERE campaign_id = ?').run(campaignId);
    db.prepare('DELETE FROM email_logs WHERE campaign_id = ?').run(campaignId);
    db.prepare('DELETE FROM email_campaigns WHERE id = ?').run(campaignId);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  return { ok: true, title: existing.title };
}

interface SchedulerRuntimeState {
  running: boolean;
  intervalMs: number;
  lastTickAt: string | null;
  lastRecoveredStaleLocks: number;
  lastProcessedCount: number;
}

const schedulerState: SchedulerRuntimeState = {
  running: false,
  intervalMs: 30_000,
  lastTickAt: null,
  lastRecoveredStaleLocks: 0,
  lastProcessedCount: 0,
};

let schedulerTimer: ReturnType<typeof setInterval> | null = null;

export function processScheduledContent(
  db: DatabaseSync,
  nowIso = new Date().toISOString()
): { publishedAnnouncements: number; activatedBanners: number; expiredBanners: number; publishedEditorial: number } {
  const dueAnnouncements = db
    .prepare(
      `SELECT id, title, body, scope, province_code, batch_id, role_targets_json
       FROM announcements
       WHERE status = 'terjadwal' AND scheduled_at IS NOT NULL AND scheduled_at <= ?`
    )
    .all(nowIso) as {
    id: string;
    title: string;
    body: string;
    scope: string;
    province_code: string | null;
    batch_id: string | null;
    role_targets_json: string | null;
  }[];

  let publishedAnnouncements = 0;
  for (const ann of dueAnnouncements) {
    const ch = db
      .prepare("UPDATE announcements SET status = 'terbit', published_at = ? WHERE id = ? AND status = 'terjadwal'")
      .run(nowIso, ann.id);
    if (Number(ch.changes ?? 0) === 0) continue;
    publishedAnnouncements += 1;
    let cleanRoles: string[] = [];
    try {
      const parsed = JSON.parse(String(ann.role_targets_json || '[]'));
      if (Array.isArray(parsed)) cleanRoles = parsed.map(String).filter(Boolean);
    } catch {
      cleanRoles = [];
    }
    const conds: string[] = ["account_status IN ('aktif', 'alumni_terbatas')"];
    const fanParams: string[] = [];
    if (cleanRoles.length > 0) {
      conds.push(`role IN (${cleanRoles.map(() => '?').join(',')})`);
      fanParams.push(...cleanRoles);
    }
    if (ann.province_code) {
      conds.push('province_code = ?');
      fanParams.push(ann.province_code);
    }
    if (ann.batch_id && ann.scope !== 'nasional') {
      conds.push('batch_id = ?');
      fanParams.push(ann.batch_id);
    }
    const targets = db
      .prepare(`SELECT id FROM users WHERE ${conds.join(' AND ')} LIMIT 100`)
      .all(...fanParams) as { id: string }[];
    const notifStmt = db.prepare(
      `INSERT OR IGNORE INTO notifications (id, user_id, title, message, category, target_path, is_read, created_at, event_key)
       VALUES (?, ?, ?, ?, 'Pengumuman', '/pengumuman', 0, ?, ?)`
    );
    for (const t of targets) {
      notifStmt.run(
        crypto.randomUUID(),
        t.id,
        `Pengumuman: ${ann.title.slice(0, 90)}`,
        ann.body.slice(0, 180),
        nowIso,
        `ann:${ann.id}:${t.id}`
      );
    }
  }

  let publishedEditorial = 0;
  try {
    const duePosts = db
      .prepare(
        `SELECT id, slug, title, content_type, author_id, scheduled_publish_at
         FROM blog_posts
         WHERE status = 'terjadwal' AND scheduled_publish_at IS NOT NULL AND scheduled_publish_at <= ?`
      )
      .all(nowIso) as {
      id: string;
      slug: string;
      title: string;
      content_type: string | null;
      author_id: string | null;
      scheduled_publish_at: string | null;
    }[];

    for (const p of duePosts) {
      const ch = db
        .prepare(
          `UPDATE blog_posts
           SET status = 'diterbitkan',
               approval_stage = 'selesai',
               published_at = COALESCE(published_at, scheduled_publish_at, ?),
               updated_at = ?
           WHERE id = ? AND status = 'terjadwal'`
        )
        .run(nowIso, nowIso, p.id);
      if (Number(ch.changes ?? 0) === 0) continue;
      publishedEditorial += 1;
      db.prepare(
        `INSERT INTO blog_post_history (id, post_id, action, status_after, actor_user_id, actor_name, note, created_at)
         VALUES (?, ?, 'terbit_terjadwal', 'diterbitkan', 'system', 'Penjadwal Otomatis', ?, ?)`
      ).run(crypto.randomUUID(), p.id, `Publikasi otomatis sesuai jadwal (${p.scheduled_publish_at || nowIso})`, nowIso);
      if (p.author_id) {
        const routePrefix = String(p.content_type || 'berita') === 'artikel' ? '/artikel' : '/berita';
        db.prepare(
          `INSERT OR IGNORE INTO notifications (id, user_id, title, message, category, target_path, is_read, created_at, event_key)
           VALUES (?, ?, ?, ?, 'Editorial', ?, 0, ?, ?)`
        ).run(
          crypto.randomUUID(),
          p.author_id,
          `Konten Terjadwal Kini Terbit: ${p.title.slice(0, 80)}`,
          `"${p.title}" telah diterbitkan otomatis sesuai jadwal tayang.`,
          `${routePrefix}/${p.slug}`,
          nowIso,
          `ed-sched:${p.id}:${p.author_id}`
        );
      }
    }
  } catch {
    // non-fatal if blog_posts table unavailable
  }

  const activatedBanners = Number(
    db
      .prepare(
        `UPDATE public_banners
         SET status = 'aktif', updated_at = ?
         WHERE status = 'terjadwal'
           AND (starts_at IS NULL OR starts_at <= ?)
           AND (ends_at IS NULL OR ends_at >= ?)`
      )
      .run(nowIso, nowIso, nowIso).changes ?? 0
  );

  const expiredBanners = Number(
    db
      .prepare(
        `UPDATE public_banners
         SET status = 'kedaluwarsa', updated_at = ?
         WHERE status = 'aktif'
           AND ends_at IS NOT NULL AND ends_at < ?`
      )
      .run(nowIso, nowIso).changes ?? 0
  );

  return { publishedAnnouncements, activatedBanners, expiredBanners, publishedEditorial };
}

export async function runEmailSchedulerTick(
  db: DatabaseSync,
  options?: { nowIso?: string; workerId?: string; staleLockMs?: number }
): Promise<{
  checked: number;
  started: number;
  processed: number;
  recoveredStaleLocks: number;
  tickAt: string;
}> {
  const nowIso = options?.nowIso || new Date().toISOString();
  const nowMs = Date.parse(nowIso) || Date.now();
  const workerId = options?.workerId || `worker-${process.pid}-${crypto.randomBytes(3).toString('hex')}`;
  const staleCutoffIso = new Date(nowMs - (options?.staleLockMs ?? 5 * 60_000)).toISOString();

  // 0. Publish due scheduled announcements & banners
  try {
    processScheduledContent(db, nowIso);
  } catch {
    // Non-fatal scheduled content promotion error
  }

  // 1. Startup / stale-lock recovery
  const staleRes = db
    .prepare(
      `UPDATE email_campaigns
       SET locked_by = NULL, locked_at = NULL
       WHERE locked_at IS NOT NULL AND locked_at < ?`
    )
    .run(staleCutoffIso);
  const recoveredStaleLocks = Number(staleRes.changes ?? 0);
  if (recoveredStaleLocks > 0) {
    db.prepare(
      `UPDATE email_queue
       SET queue_status = 'dalam_antrean'
       WHERE queue_status = 'sedang_diproses'
         AND campaign_id IN (SELECT id FROM email_campaigns WHERE locked_by IS NULL AND status IN ('sedang_dikirim', 'dalam_antrean'))`
    ).run();
  }

  // 2. Find due scheduled, retrying, or active queued campaigns
  const candidates = db
    .prepare(
      `SELECT id, status, scheduled_at, next_retry_at, cancelled_at, paused
       FROM email_campaigns
       WHERE cancelled_at IS NULL
         AND COALESCE(paused, 0) = 0
         AND (
           (status = 'terjadwal' AND scheduled_at IS NOT NULL AND scheduled_at <= ?)
           OR (status = 'menunggu_percobaan_ulang' AND (next_retry_at IS NULL OR next_retry_at <= ?))
           OR status IN ('sedang_dikirim', 'dalam_antrean')
         )
       ORDER BY COALESCE(scheduled_at, created_at) ASC
       LIMIT 8`
    )
    .all(nowIso, nowIso) as {
    id: string;
    status: string;
    scheduled_at: string | null;
    next_retry_at: string | null;
    cancelled_at: string | null;
    paused: number | null;
  }[];

  let started = 0;
  let processed = 0;
  for (const row of candidates) {
    if (!isCampaignDueForExecution(row, nowIso)) continue;

    // Atomic distributed/process lock
    const lockRes = db
      .prepare(
        `UPDATE email_campaigns
         SET locked_by = ?, locked_at = ?
         WHERE id = ? AND (locked_by IS NULL OR locked_at < ?)`
      )
      .run(workerId, nowIso, row.id, staleCutoffIso);
    if (Number(lockRes.changes ?? 0) === 0) continue;

    try {
      if (row.status === 'terjadwal') {
        const enq = enqueueScheduledCampaign(db, row.id, nowIso);
        if (enq.queued === 0) {
          continue;
        }
        started += 1;
      }

      for (let round = 0; round < 4; round += 1) {
        const chunk = await processQueuedCampaignChunk(db, row.id, 25, { nowIso });
        processed += chunk.processed;
        if (chunk.remaining === 0 || chunk.status !== 'sedang_dikirim') {
          break;
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message.slice(0, 240) : 'Kesalahan penjadwal email';
      const cur = db.prepare('SELECT attempts, max_attempts FROM email_campaigns WHERE id = ?').get(row.id) as
        | { attempts: number; max_attempts: number }
        | undefined;
      const attempt = Number(cur?.attempts || 0) + 1;
      const maxAtt = Math.max(1, Number(cur?.max_attempts || 3));
      if (attempt < maxAtt) {
        db.prepare(
          "UPDATE email_campaigns SET status = 'menunggu_percobaan_ulang', attempts = ?, next_retry_at = ?, last_error = ? WHERE id = ?"
        ).run(attempt, computeRetryBackoffIso(attempt, nowMs), msg, row.id);
      } else {
        db.prepare(
          "UPDATE email_campaigns SET status = 'gagal', attempts = ?, last_error = ? WHERE id = ?"
        ).run(attempt, msg, row.id);
      }
    } finally {
      db.prepare('UPDATE email_campaigns SET locked_by = NULL, locked_at = NULL WHERE id = ? AND locked_by = ?').run(
        row.id,
        workerId
      );
    }
  }

  try {
    await runInactiveLoginReminderSweep(db, { nowMs });
  } catch {
    // Non-fatal inactive reminder sweep error
  }

  schedulerState.lastTickAt = nowIso;
  schedulerState.lastRecoveredStaleLocks = recoveredStaleLocks;
  schedulerState.lastProcessedCount = processed;
  return {
    checked: candidates.length,
    started,
    processed,
    recoveredStaleLocks,
    tickAt: nowIso,
  };
}

export function getEmailSchedulerStatus(db: DatabaseSync): {
  running: boolean;
  timezone: string;
  intervalMs: number;
  lastTickAt: string | null;
  lastRecoveredStaleLocks: number;
  lastProcessedCount: number;
  scheduledCount: number;
  dueNowCount: number;
  processingCount: number;
  retryingCount: number;
  failedCount: number;
} {
  const nowIso = new Date().toISOString();
  const row = db
    .prepare(
      `SELECT
         SUM(CASE WHEN status = 'terjadwal' AND cancelled_at IS NULL THEN 1 ELSE 0 END) AS scheduled_c,
         SUM(CASE WHEN status = 'terjadwal' AND cancelled_at IS NULL AND scheduled_at IS NOT NULL AND scheduled_at <= ? THEN 1 ELSE 0 END) AS due_c,
         SUM(CASE WHEN status IN ('dalam_antrean', 'sedang_dikirim') AND cancelled_at IS NULL THEN 1 ELSE 0 END) AS proc_c,
         SUM(CASE WHEN status = 'menunggu_percobaan_ulang' AND cancelled_at IS NULL THEN 1 ELSE 0 END) AS retry_c,
         SUM(CASE WHEN status = 'gagal' THEN 1 ELSE 0 END) AS fail_c
       FROM email_campaigns`
    )
    .get(nowIso) as {
    scheduled_c: number | null;
    due_c: number | null;
    proc_c: number | null;
    retry_c: number | null;
    fail_c: number | null;
  };

  return {
    running: schedulerState.running,
    timezone: 'Asia/Jakarta',
    intervalMs: schedulerState.intervalMs,
    lastTickAt: schedulerState.lastTickAt,
    lastRecoveredStaleLocks: schedulerState.lastRecoveredStaleLocks,
    lastProcessedCount: schedulerState.lastProcessedCount,
    scheduledCount: Number(row?.scheduled_c ?? 0),
    dueNowCount: Number(row?.due_c ?? 0),
    processingCount: Number(row?.proc_c ?? 0),
    retryingCount: Number(row?.retry_c ?? 0),
    failedCount: Number(row?.fail_c ?? 0),
  };
}

export function startEmailScheduler(db: DatabaseSync, intervalMs = 30_000): void {
  if (schedulerTimer) return;
  schedulerState.running = true;
  schedulerState.intervalMs = Math.max(5_000, intervalMs);
  void runEmailSchedulerTick(db, { workerId: 'startup-recovery' }).catch(() => {
    // non-fatal startup recovery check
  });
  schedulerTimer = setInterval(() => {
    void runEmailSchedulerTick(db).catch(() => {
      // non-fatal background tick
    });
  }, schedulerState.intervalMs);
  if (typeof schedulerTimer.unref === 'function') {
    schedulerTimer.unref();
  }
}

export function stopEmailScheduler(): void {
  if (schedulerTimer) {
    clearInterval(schedulerTimer);
    schedulerTimer = null;
  }
  schedulerState.running = false;
}

export async function executeEmailCampaign(
  db: DatabaseSync,
  input: {
    title: string;
    templateId?: string | null;
    subject: string;
    bodyText: string;
    bodyHtml?: string | null;
    campaignType?: 'operasional' | 'promosi_publikasi';
    sourceContentType?: string | null;
    sourceContentId?: string | null;
    audienceFilter: AudienceFilter;
    recipients: ResolvedRecipient[];
    actionMode: 'send_now' | 'save_draft' | 'schedule' | 'test_self';
    scheduledAt?: string | null;
    createdBy: string;
    createdByName: string;
    referenceCode?: string;
    nomorSurat?: string;
    nomorPengajuan?: string;
    namaProgram?: string;
    tenggat?: string;
    tautan?: string;
    attachmentFiles?: { fileId: string; fileName: string; mimeType: string; sizeBytes: number }[];
    useQueue?: boolean;
  }
): Promise<{
  campaignId: string;
  deliveryMode: 'smtp_live' | 'sandbox_outbox';
  status: string;
  totalRecipients: number;
  sentCount: number;
  failedCount: number;
  queuedCount: number;
}> {
  const subCheck = validateEmailTemplatePlaceholders(input.subject);
  const bodyCheck = validateEmailTemplatePlaceholders(input.bodyText);
  const htmlCheck = input.bodyHtml
    ? validateEmailTemplatePlaceholders(input.bodyHtml)
    : { valid: true, invalidVariables: [], unclosedBraces: false };
  if (!subCheck.valid || !bodyCheck.valid || !htmlCheck.valid) {
    const bad = [...subCheck.invalidVariables, ...bodyCheck.invalidVariables, ...htmlCheck.invalidVariables];
    throw new Error(
      bad.length > 0
        ? `Variabel templat tidak valid: ${bad.map((v) => `{{${v}}}`).join(', ')}.`
        : 'Format tanda kurung kurawal {{variabel}} pada templat email belum tertutup dengan benar.'
    );
  }

  const runtime = getEmailRuntimeStatus();
  const campaignId = crypto.randomUUID();
  const now = new Date().toISOString();
  const appUrl = (process.env.APP_URL || 'https://satu.dutapelajarberbudaya.web.id').replace(/\/$/, '');
  const campaignType = input.campaignType === 'promosi_publikasi' ? 'promosi_publikasi' : 'operasional';
  const sourceContentType = input.sourceContentType || null;
  const sourceContentId = input.sourceContentId || null;

  const tanggalLabel = new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    day: '2-digit',
    month: 'long',
    year: 'numeric',
  }).format(new Date());

  const persistCampaignAttachments = () => {
    if (!input.attachmentFiles?.length) return;
    const attStmt = db.prepare(
      `INSERT INTO email_attachments (id, owner_type, owner_id, file_id, file_name, mime_type, size_bytes, uploaded_by, created_at)
       VALUES (?, 'campaign', ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const f of input.attachmentFiles) {
      attStmt.run(crypto.randomUUID(), campaignId, f.fileId, f.fileName, f.mimeType, f.sizeBytes, input.createdBy, now);
    }
  };

  const safeInputBodyHtml = input.bodyHtml ? sanitizeEmailHtmlFragment(input.bodyHtml) : null;

  const injectPromoFooterAndTracking = (
    recipient: ResolvedRecipient,
    logId: string,
    vars: Record<string, string>,
    bodyTextRaw: string,
    bodyHtmlRaw: string | null
  ) => {
    if (campaignType !== 'promosi_publikasi') {
      return {
        bodyText: renderEmailTemplate(bodyTextRaw, vars),
        bodyHtml: bodyHtmlRaw ? renderEmailTemplate(bodyHtmlRaw, vars, { htmlEscape: true }) : null,
      };
    }
    const token = recipient.unsubscribeToken || ensurePromoPreferenceRow(db, recipient.email, recipient.userId).unsubscribeToken;
    const unsubUrl = `${appUrl}/berhenti-berlangganan?token=${encodeURIComponent(token)}`;
    const trackedLink =
      input.tautan && (input.tautan.startsWith('/') || input.tautan.startsWith(appUrl))
        ? `${appUrl}/api/public/email/click/${encodeURIComponent(campaignId)}/${encodeURIComponent(logId)}?url=${encodeURIComponent(input.tautan)}`
        : vars.tautan;
    const promoVars = { ...vars, tautan: trackedLink, tautan_aksi: trackedLink };
    const renderedText = `${renderEmailTemplate(bodyTextRaw, promoVars)}\n\n---\nIngin berhenti menerima email promosi & ringkasan publikasi? Klik tautan berikut:\n${unsubUrl}`;
    const renderedHtmlBase = bodyHtmlRaw ? renderEmailTemplate(bodyHtmlRaw, promoVars, { htmlEscape: true }) : null;
    const promoUnsubHtml = `<p style="margin:18px 0 0 0;padding-top:12px;border-top:1px solid #E2E8F0;font-size:12px;color:#64748B;">Email promosi publikasi SATU DPBI. <a href="${escapeHtmlEmail(unsubUrl)}" style="color:#0B1F3A;text-decoration:underline;">Berhenti berlangganan email promosi</a> (email akun &amp; verifikasi sistem tetap berjalan).</p>`;
    return {
      bodyText: renderedText,
      bodyHtml: renderedHtmlBase ? `${renderedHtmlBase}${promoUnsubHtml}` : null,
    };
  };

  if (input.actionMode === 'save_draft' || input.actionMode === 'schedule') {
    const status = input.actionMode === 'schedule' ? 'terjadwal' : 'draft';
    db.prepare(
      `INSERT INTO email_campaigns
       (id, title, template_id, subject, body_text, body_html, audience_filter_json, delivery_mode, status, total_recipients, sent_count, failed_count, queued_count, scheduled_at, sent_at, created_by, created_by_name, campaign_type, source_content_type, source_content_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 0, ?, NULL, ?, ?, ?, ?, ?, ?)`
    ).run(
      campaignId,
      input.title,
      input.templateId || null,
      input.subject,
      input.bodyText,
      safeInputBodyHtml,
      JSON.stringify(input.audienceFilter),
      runtime.deliveryMode,
      status,
      input.recipients.length,
      input.scheduledAt || null,
      input.createdBy,
      input.createdByName,
      campaignType,
      sourceContentType,
      sourceContentId,
      now
    );
    persistCampaignAttachments();

    return {
      campaignId,
      deliveryMode: runtime.deliveryMode,
      status,
      totalRecipients: input.recipients.length,
      sentCount: 0,
      failedCount: 0,
      queuedCount: 0,
    };
  }

  if (input.recipients.length > runtime.batchLimit) {
    throw new Error(`Maksimal penerima dalam satu batch pengiriman adalah ${runtime.batchLimit} alamat email.`);
  }

  const shouldUseQueue = input.actionMode === 'send_now' && (Boolean(input.useQueue) || input.recipients.length > 10);

  if (shouldUseQueue) {
    db.prepare(
      `INSERT INTO email_campaigns
       (id, title, template_id, subject, body_text, body_html, audience_filter_json, delivery_mode, status, total_recipients, sent_count, failed_count, queued_count, paused, scheduled_at, sent_at, created_by, created_by_name, campaign_type, source_content_type, source_content_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'sedang_dikirim', ?, 0, 0, ?, 0, NULL, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      campaignId,
      input.title,
      input.templateId || null,
      input.subject,
      input.bodyText,
      safeInputBodyHtml,
      JSON.stringify(input.audienceFilter),
      runtime.deliveryMode,
      input.recipients.length,
      input.recipients.length,
      now,
      input.createdBy,
      input.createdByName,
      campaignType,
      sourceContentType,
      sourceContentId,
      now
    );
    persistCampaignAttachments();

    const qStmt = db.prepare(
      `INSERT INTO email_queue
       (id, campaign_id, recipient_user_id, recipient_email, recipient_name, subject_rendered, body_rendered, html_rendered, queue_status, attempts, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'dalam_antrean', 0, ?)`
    );
    for (const r of input.recipients) {
      const qId = crypto.randomUUID();
      const vars = buildTemplateVars(r, campaignId, tanggalLabel, input, db);
      const subjectRendered = renderEmailTemplate(input.subject, vars);
      const { bodyText: bodyRendered, bodyHtml: htmlRendered } = injectPromoFooterAndTracking(
        r,
        qId,
        vars,
        input.bodyText,
        safeInputBodyHtml
      );
      qStmt.run(qId, campaignId, r.userId, r.email, r.fullName, subjectRendered, bodyRendered, htmlRendered, now);
    }

    const firstChunk = await processQueuedCampaignChunk(db, campaignId, 15);
    if (firstChunk.remaining > 0 && firstChunk.status === 'sedang_dikirim') {
      scheduleCampaignQueueTick(db, campaignId, 150);
    }
    const updatedRow = db.prepare('SELECT status, sent_count, failed_count, queued_count FROM email_campaigns WHERE id = ?').get(campaignId) as {
      status: string;
      sent_count: number;
      failed_count: number;
      queued_count: number;
    };
    return {
      campaignId,
      deliveryMode: runtime.deliveryMode,
      status: String(updatedRow?.status || firstChunk.status),
      totalRecipients: input.recipients.length,
      sentCount: Number(updatedRow?.sent_count ?? 0),
      failedCount: Number(updatedRow?.failed_count ?? 0),
      queuedCount: Number(updatedRow?.queued_count ?? 0),
    };
  }

  const startImmediate = Date.now();
  let sentCount = 0;
  let failedCount = 0;

  db.prepare(
    `INSERT INTO email_campaigns
     (id, title, template_id, subject, body_text, body_html, audience_filter_json, delivery_mode, status, total_recipients, sent_count, failed_count, queued_count, scheduled_at, sent_at, created_by, created_by_name, campaign_type, source_content_type, source_content_id, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'terkirim', ?, 0, 0, 0, NULL, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    campaignId,
    input.title,
    input.templateId || null,
    input.subject,
    input.bodyText,
    safeInputBodyHtml,
    JSON.stringify(input.audienceFilter),
    runtime.deliveryMode,
    input.recipients.length,
    now,
    input.createdBy,
    input.createdByName,
    campaignType,
    sourceContentType,
    sourceContentId,
    now
  );
  persistCampaignAttachments();

  const { mailAttachments } = resolveEmailAttachmentsForOwner(db, 'campaign', campaignId);
  const logStmt = db.prepare(
    `INSERT INTO email_logs
     (id, campaign_id, recipient_user_id, recipient_email, recipient_name, subject_rendered, body_rendered, status, delivery_mode, delivery_channel, error_message, provider_message_id, sent_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );

  for (const r of input.recipients) {
    const logId = crypto.randomUUID();
    const vars = buildTemplateVars(r, campaignId, tanggalLabel, input, db);
    const subjectRendered = renderEmailTemplate(input.subject, vars);
    const { bodyText: bodyRendered, bodyHtml: htmlRendered } = injectPromoFooterAndTracking(
      r,
      logId,
      vars,
      input.bodyText,
      safeInputBodyHtml
    );
    const result = await dispatchSingleEmail(r.email, subjectRendered, bodyRendered, htmlRendered, mailAttachments);

    if (result.ok) sentCount += 1;
    else failedCount += 1;

    logStmt.run(
      logId,
      campaignId,
      r.userId,
      r.email,
      r.fullName,
      subjectRendered,
      redactSensitiveTokenInLog(bodyRendered),
      result.status,
      result.mode,
      result.mode,
      result.error || null,
      result.messageId || null,
      result.ok ? new Date().toISOString() : null,
      now
    );
  }

  const finalStatus =
    failedCount > 0 && sentCount === 0
      ? 'gagal'
      : failedCount > 0
      ? 'sebagian_gagal'
      : 'terkirim';

  db.prepare('UPDATE email_campaigns SET status = ?, sent_count = ?, failed_count = ?, processing_duration_ms = ? WHERE id = ?').run(
    finalStatus,
    sentCount,
    failedCount,
    Date.now() - startImmediate,
    campaignId
  );

  return {
    campaignId,
    deliveryMode: runtime.deliveryMode,
    status: finalStatus,
    totalRecipients: input.recipients.length,
    sentCount,
    failedCount,
    queuedCount: 0,
  };
}

export async function sendTransactionalEmail(
  db: DatabaseSync,
  input: {
    templateCode: string;
    toEmail: string;
    toName: string;
    userId?: string | null;
    role?: string;
    provinsi?: string;
    kabupaten?: string;
    angkatan?: string;
    nomorAnggota?: string;
    referenceCode?: string;
    nomorSurat?: string;
    nomorPengajuan?: string;
    namaProgram?: string;
    tenggat?: string;
    tautan?: string;
    tautanAktivasi?: string;
    tautanDokumen?: string;
    catatanPemeriksa?: string;
    namaPemeriksa?: string;
    kodeOtp?: string;
    fallbackSubject: string;
    fallbackBody: string;
    actorId?: string;
    actorName?: string;
  }
): Promise<{ ok: boolean; campaignId: string; status: string; mode: 'smtp_live' | 'sandbox_outbox'; error?: string }> {
  const email = input.toEmail.trim().toLowerCase();
  if (!isValidEmailAddress(email)) {
    return { ok: false, campaignId: '', status: 'invalid_email', mode: 'sandbox_outbox' };
  }
  const runtime = getEmailRuntimeStatus();
  const SECURITY_CRITICAL_TEMPLATES = new Set([
    'otp_verifikasi',
    'reset_password',
    'aktivasi_akun',
    'undangan_akun',
    'perubahan_email_otp',
  ]);
  const isSecurityCritical = SECURITY_CRITICAL_TEMPLATES.has(input.templateCode);
  if (input.userId) {
    const prefRow = db
      .prepare('SELECT * FROM notification_preferences WHERE user_id = ?')
      .get(input.userId) as Record<string, unknown> | undefined;
    let userPrefs: Record<string, unknown> | null = null;
    if (prefRow) {
      userPrefs = {
        emailDokumen: Number(prefRow.email_dokumen ?? 1) === 1,
        emailProposal: Number(prefRow.email_proposal ?? 1) === 1,
        emailTugas: Number(prefRow.email_tugas ?? 1) === 1,
        emailKegiatan: Number(prefRow.email_kegiatan ?? 1) === 1,
        emailPengingatAktif: Number(prefRow.email_pengingat_aktif ?? 1) === 1,
      };
    } else {
      const upRow = db
        .prepare('SELECT notification_prefs_json FROM user_preferences WHERE user_id = ?')
        .get(input.userId) as { notification_prefs_json?: string } | undefined;
      if (upRow?.notification_prefs_json) {
        try {
          userPrefs = JSON.parse(String(upRow.notification_prefs_json)) as Record<string, unknown>;
        } catch {
          userPrefs = null;
        }
      }
    }
    if (!isSecurityCritical && !shouldSendNotificationEmailForCategory(input.templateCode, userPrefs)) {
      return { ok: true, campaignId: '', status: 'dilewati_preferensi_pengguna', mode: runtime.deliveryMode };
    }
    if (!isSecurityCritical && prefRow) {
      const digestMode = String(prefRow.digest_mode || 'instant');
      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      if (digestMode === 'daily_wib' || digestMode === 'weekly_wib') {
        const wibDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(new Date(nowMs));
        const nextDailyUtc = Date.parse(`${wibDate}T07:00:00+07:00`);
        const targetMs =
          digestMode === 'daily_wib'
            ? nextDailyUtc > nowMs
              ? nextDailyUtc
              : nextDailyUtc + 86_400_000
            : nextDailyUtc + 7 * 86_400_000;
        const scheduledFor = new Date(targetMs).toISOString();
        try {
          db.prepare(
            `INSERT INTO email_digest_queue
             (id, user_id, recipient_email, recipient_name, digest_mode, template_code, subject, body_text, category, reference_code, target_url, status, scheduled_for, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`
          ).run(
            crypto.randomUUID(),
            input.userId,
            email,
            input.toName,
            digestMode,
            input.templateCode,
            input.fallbackSubject,
            input.fallbackBody,
            input.templateCode,
            input.referenceCode || input.nomorSurat || input.nomorPengajuan || '',
            input.tautan || input.tautanDokumen || '',
            scheduledFor,
            nowIso
          );
        } catch {
          // non-fatal if test fixture lacks email_digest_queue
        }
        return { ok: true, campaignId: '', status: 'dijadwalkan_digest', mode: runtime.deliveryMode };
      }
      if (Number(prefRow.quiet_hours_enabled ?? 0) === 1) {
        const wibTime = new Intl.DateTimeFormat('en-GB', {
          timeZone: 'Asia/Jakarta',
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
        }).format(new Date(nowMs));
        const start = String(prefRow.quiet_start_wib || '22:00');
        const end = String(prefRow.quiet_end_wib || '06:00');
        const inQuiet = start <= end ? wibTime >= start && wibTime <= end : wibTime >= start || wibTime <= end;
        if (inQuiet) {
          const wibDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(new Date(nowMs));
          let releaseMs = Date.parse(`${wibDate}T${end}:00+07:00`);
          if (Number.isNaN(releaseMs) || releaseMs <= nowMs) releaseMs = nowMs + 8 * 3600_000;
          try {
            db.prepare(
              `INSERT INTO email_digest_queue
               (id, user_id, recipient_email, recipient_name, digest_mode, template_code, subject, body_text, category, reference_code, target_url, status, scheduled_for, created_at)
               VALUES (?, ?, ?, ?, 'quiet_release', ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`
            ).run(
              crypto.randomUUID(),
              input.userId,
              email,
              input.toName,
              input.templateCode,
              input.fallbackSubject,
              input.fallbackBody,
              input.templateCode,
              input.referenceCode || '',
              input.tautan || '',
              new Date(releaseMs).toISOString(),
              nowIso
            );
          } catch {
            // non-fatal if test fixture lacks email_digest_queue
          }
          return { ok: true, campaignId: '', status: 'ditunda_quiet_hours', mode: runtime.deliveryMode };
        }
      }
    }
  }

  const tpl = db
    .prepare('SELECT id, subject, body_text, body_html, is_active FROM email_templates WHERE code = ? LIMIT 1')
    .get(input.templateCode) as Record<string, unknown> | undefined;

  const useTpl = tpl && Number(tpl.is_active ?? 1) === 1;
  const subject = useTpl ? String(tpl.subject) : input.fallbackSubject;
  const bodyText = useTpl ? String(tpl.body_text) : input.fallbackBody;
  const bodyHtml = useTpl && tpl.body_html ? String(tpl.body_html) : null;
  const campaignId = crypto.randomUUID();
  const now = new Date().toISOString();
  const tanggalLabel = new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    day: '2-digit',
    month: 'long',
    year: 'numeric',
  }).format(new Date());

  const recipient: ResolvedRecipient = {
    userId: input.userId || null,
    email,
    fullName: input.toName,
    jabatan: input.role || 'Pengguna SATU DPBI',
    role: input.role || 'Pengguna SATU DPBI',
    provinsi: input.provinsi || 'Nasional',
    kabupaten: input.kabupaten || '—',
    angkatan: input.angkatan || 'Angkatan Aktif',
    nomorAnggota: input.nomorAnggota || '—',
  };

  const vars = buildTemplateVars(recipient, campaignId, tanggalLabel, input, db);
  const subjectRendered = renderEmailTemplate(subject, vars);
  const bodyRendered = renderEmailTemplate(bodyText, vars);
  const htmlRendered = bodyHtml ? renderEmailTemplate(bodyHtml, vars, { htmlEscape: true }) : null;

  const dispatchRes = await dispatchSingleEmail(email, subjectRendered, bodyRendered, htmlRendered);
  const cmpStatus = dispatchRes.ok ? 'terkirim' : 'gagal';

  db.prepare(
    `INSERT INTO email_campaigns
     (id, title, template_id, subject, body_text, body_html, audience_filter_json, delivery_mode, status, total_recipients, sent_count, failed_count, queued_count, scheduled_at, sent_at, created_by, created_by_name, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, 0, NULL, ?, ?, ?, ?)`
  ).run(
    campaignId,
    `[Transaksional] ${subjectRendered.replace(/\b\d{6}\b/g, '******').slice(0, 80)}`,
    useTpl ? String(tpl.id) : null,
    subject,
    bodyText,
    bodyHtml,
    JSON.stringify({ mode: 'transactional', templateCode: input.templateCode }),
    runtime.deliveryMode,
    cmpStatus,
    dispatchRes.ok ? 1 : 0,
    dispatchRes.ok ? 0 : 1,
    now,
    input.actorId || 'system',
    input.actorName || 'Sistem SATU DPBI',
    now
  );

  db.prepare(
    `INSERT INTO email_logs
     (id, campaign_id, recipient_user_id, recipient_email, recipient_name, subject_rendered, body_rendered, status, delivery_mode, delivery_channel, error_message, provider_message_id, sent_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'transactional', ?, ?, ?, ?)`
  ).run(
    crypto.randomUUID(),
    campaignId,
    input.userId || null,
    email,
    input.toName,
    subjectRendered.replace(/\b\d{6}\b/g, '******'),
    redactSensitiveTokenInLog(bodyRendered),
    dispatchRes.status,
    dispatchRes.mode,
    dispatchRes.error || null,
    dispatchRes.messageId || null,
    dispatchRes.ok ? now : null,
    now
  );

  return { ok: dispatchRes.ok, campaignId, status: dispatchRes.status, mode: dispatchRes.mode, error: dispatchRes.error };
}

export async function retryCampaignFailedLogs(
  db: DatabaseSync,
  campaignId: string
): Promise<{ retried: number; succeeded: number; stillFailed: number }> {
  const failedLogs = db
    .prepare("SELECT * FROM email_logs WHERE campaign_id = ? AND status IN ('gagal', 'tidak_dapat_dipastikan')")
    .all(campaignId) as Record<string, unknown>[];

  const { mailAttachments } = resolveEmailAttachmentsForOwner(db, 'campaign', campaignId);
  let succeeded = 0;
  let stillFailed = 0;

  for (const row of failedLogs) {
    const res = await dispatchSingleEmail(
      String(row.recipient_email),
      String(row.subject_rendered),
      String(row.body_rendered),
      null,
      mailAttachments
    );
    if (res.ok) {
      succeeded += 1;
      db.prepare(
        'UPDATE email_logs SET status = ?, delivery_mode = ?, error_message = NULL, provider_message_id = ?, sent_at = ? WHERE id = ?'
      ).run(res.status, res.mode, res.messageId || null, new Date().toISOString(), String(row.id));
    } else {
      stillFailed += 1;
      db.prepare('UPDATE email_logs SET status = ?, error_message = ? WHERE id = ?').run(
        res.status,
        res.error || 'Pengiriman ulang gagal.',
        String(row.id)
      );
    }
  }

  const counts = db
    .prepare(
      `SELECT
         SUM(CASE WHEN status IN ('terkirim', 'diterima_server_email', 'terantre_outbox') THEN 1 ELSE 0 END) AS sent_c,
         SUM(CASE WHEN status IN ('gagal', 'tidak_dapat_dipastikan') THEN 1 ELSE 0 END) AS fail_c
       FROM email_logs WHERE campaign_id = ?`
    )
    .get(campaignId) as { sent_c: number | null; fail_c: number | null };

  const sentCount = Number(counts?.sent_c ?? 0);
  const failedCount = Number(counts?.fail_c ?? 0);
  const newStatus = failedCount > 0 && sentCount === 0 ? 'gagal' : failedCount > 0 ? 'sebagian_gagal' : 'terkirim';
  db.prepare('UPDATE email_campaigns SET sent_count = ?, failed_count = ?, status = ? WHERE id = ?').run(
    sentCount,
    failedCount,
    newStatus,
    campaignId
  );

  return { retried: failedLogs.length, succeeded, stillFailed };
}

export function exportCampaignLogsCsv(db: DatabaseSync, campaignId?: string): string {
  const rows = (campaignId
    ? db
        .prepare(
          `SELECT l.id, c.title AS campaign_title, l.recipient_email, l.recipient_name, l.subject_rendered,
                  l.status, l.delivery_mode, l.provider_message_id, l.error_message, l.sent_at, l.created_at
           FROM email_logs l
           LEFT JOIN email_campaigns c ON c.id = l.campaign_id
           WHERE l.campaign_id = ?
           ORDER BY l.created_at DESC`
        )
        .all(campaignId)
    : db
        .prepare(
          `SELECT l.id, c.title AS campaign_title, l.recipient_email, l.recipient_name, l.subject_rendered,
                  l.status, l.delivery_mode, l.provider_message_id, l.error_message, l.sent_at, l.created_at
           FROM email_logs l
           LEFT JOIN email_campaigns c ON c.id = l.campaign_id
           ORDER BY l.created_at DESC LIMIT 1000`
        )
        .all()) as Record<string, unknown>[];

  const header = [
    'ID Log',
    'Kampanye',
    'Email Penerima',
    'Nama Penerima',
    'Subjek',
    'Status',
    'Mode Pengiriman',
    'Referensi Provider',
    'Catatan Error',
    'Waktu Kirim',
  ]
    .map(csvSafeCell)
    .join(',');

  const lines = rows.map((r) =>
    [
      r.id,
      r.campaign_title || '—',
      r.recipient_email,
      r.recipient_name,
      r.subject_rendered,
      r.status,
      r.delivery_mode,
      r.provider_message_id || '',
      r.error_message || '',
      r.sent_at || r.created_at,
    ]
      .map(csvSafeCell)
      .join(',')
  );

  return [header, ...lines].join('\n');
}

function getJakartaDayBoundsUtcIso(nowMs: number): { startIso: string; endIso: string; dateLabel: string } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(nowMs));
  const y = parts.find((p) => p.type === 'year')?.value || '2026';
  const m = parts.find((p) => p.type === 'month')?.value || '01';
  const d = parts.find((p) => p.type === 'day')?.value || '01';
  const startUtcMs = Date.parse(`${y}-${m}-${d}T00:00:00+07:00`);
  const endUtcMs = startUtcMs + 24 * 60 * 60 * 1000;
  return {
    startIso: new Date(startUtcMs).toISOString(),
    endIso: new Date(endUtcMs).toISOString(),
    dateLabel: `${y}-${m}-${d}`,
  };
}

export function getInactiveReminderOverview(db: DatabaseSync, options?: { nowMs?: number }) {
  const nowMs = options?.nowMs ?? Date.now();
  const settingRows = db
    .prepare("SELECT key, value FROM system_settings WHERE key IN ('inactive_reminder_enabled', 'inactive_reminder_daily_limit')")
    .all() as { key: string; value: string }[];
  const map = new Map(settingRows.map((r) => [r.key, r.value]));
  const enabled = map.get('inactive_reminder_enabled') !== 'false';
  const dailyLimit = Math.max(1, Math.min(500, Number(map.get('inactive_reminder_daily_limit') ?? 50) || 50));

  const { startIso, endIso } = getJakartaDayBoundsUtcIso(nowMs);
  const sentTodayRow = db
    .prepare('SELECT COUNT(*) AS c FROM inactive_reminder_logs WHERE sent_at >= ? AND sent_at < ?')
    .get(startIso, endIso) as { c: number };
  const sentToday = Number(sentTodayRow?.c ?? 0);

  const logs = db
    .prepare(
      `SELECT l.*, u.full_name, u.role, u.last_login_at
       FROM inactive_reminder_logs l
       LEFT JOIN users u ON u.id = l.user_id
       ORDER BY l.sent_at DESC
       LIMIT 100`
    )
    .all() as Record<string, unknown>[];

  const exclusions = db
    .prepare(
      `SELECT e.*, u.email, u.full_name, u.role
       FROM inactive_reminder_exclusions e
       LEFT JOIN users u ON u.id = e.user_id
       ORDER BY e.created_at DESC`
    )
    .all() as Record<string, unknown>[];

  const persCols = db.prepare('PRAGMA table_info(personnel)').all() as { name: string }[];
  const hasPersonnelArchiveCols =
    persCols.some((c) => c.name === 'archived_at') && persCols.some((c) => c.name === 'personnel_status');

  const activeUsers = db
    .prepare(
      `SELECT u.id, u.email, u.full_name, u.role, u.account_status, u.last_login_at,
              np.email_pengingat_aktif,
              CASE WHEN ex.user_id IS NOT NULL THEN 1 ELSE 0 END AS is_excluded
       FROM users u
       LEFT JOIN personnel p ON p.id = u.personnel_id
       LEFT JOIN notification_preferences np ON np.user_id = u.id
       LEFT JOIN inactive_reminder_exclusions ex ON ex.user_id = u.id
       WHERE u.account_status = 'aktif'
         AND u.role != 'alumni'
         ${hasPersonnelArchiveCols ? "AND COALESCE(p.personnel_status, 'aktif') != 'diarsipkan' AND p.archived_at IS NULL" : ''}
       ORDER BY u.last_login_at ASC NULLS FIRST`
    )
    .all() as Record<string, unknown>[];

  const candidates = activeUsers
    .filter((u) => isValidEmailAddress(String(u.email || '').trim().toLowerCase()))
    .map((u) => {
      const uid = String(u.id);
      const lastLoginAt = u.last_login_at ? String(u.last_login_at) : null;
      const sentStages = lastLoginAt
        ? (
            db
              .prepare(
                "SELECT stage_days FROM inactive_reminder_logs WHERE user_id = ? AND login_anchor_at = ? AND status != 'dibatalkan_pengguna_login'"
              )
              .all(uid, lastLoginAt) as { stage_days: number }[]
          ).map((r) => Number(r.stage_days))
        : [];
      const optedOut = Number(u.email_pengingat_aktif ?? 1) === 0;
      const excluded = Number(u.is_excluded ?? 0) === 1 || optedOut;
      const eligibleStage = determineEligibleInactiveMilestone({
        accountStatus: String(u.account_status),
        lastLoginAt,
        sentStagesAfterLastLogin: sentStages,
        excluded,
        nowMs,
      });
      const inactiveDays = lastLoginAt ? Math.max(0, Math.floor((nowMs - Date.parse(lastLoginAt)) / 86_400_000)) : null;
      return {
        userId: uid,
        email: String(u.email),
        fullName: String(u.full_name),
        role: String(u.role),
        lastLoginAt,
        inactiveDays,
        eligibleStage,
        sentStages,
        isExcluded: Number(u.is_excluded ?? 0) === 1,
        optedOutByUser: optedOut,
      };
    })
    .filter((c) => (c.inactiveDays !== null && c.inactiveDays >= 7) || c.eligibleStage !== null);

  return {
    config: { enabled, dailyLimit },
    sentToday,
    remainingToday: Math.max(0, dailyLimit - sentToday),
    candidates,
    exclusions: exclusions.map((e) => ({
      userId: String(e.user_id),
      email: e.email ? String(e.email) : '-',
      fullName: e.full_name ? String(e.full_name) : '-',
      role: e.role ? String(e.role) : '-',
      reason: String(e.reason || ''),
      excludedByName: String(e.excluded_by_name || ''),
      createdAt: String(e.created_at),
    })),
    logs: logs.map((l) => ({
      id: String(l.id),
      userId: String(l.user_id),
      email: String(l.email),
      fullName: l.full_name ? String(l.full_name) : String(l.email),
      role: l.role ? String(l.role) : '-',
      stageDays: Number(l.stage_days),
      loginAnchorAt: String(l.login_anchor_at),
      status: String(l.status),
      deliveryMode: String(l.delivery_mode || 'sandbox_outbox'),
      errorMessage: l.error_message ? String(l.error_message) : null,
      campaignId: l.campaign_id ? String(l.campaign_id) : null,
      sentAt: String(l.sent_at),
    })),
  };
}

export async function runInactiveLoginReminderSweep(
  db: DatabaseSync,
  options?: { nowMs?: number; actorId?: string; actorName?: string; forceEvenIfDisabled?: boolean }
): Promise<{
  skippedDisabled: boolean;
  checkedUsers: number;
  sentCount: number;
  skippedLimitCount: number;
  details: { userId: string; email: string; stageDays: number; status: string }[];
}> {
  const nowMs = options?.nowMs ?? Date.now();
  const overview = getInactiveReminderOverview(db, { nowMs });
  if (!overview.config.enabled && !options?.forceEvenIfDisabled) {
    return {
      skippedDisabled: true,
      checkedUsers: overview.candidates.length,
      sentCount: 0,
      skippedLimitCount: 0,
      details: [],
    };
  }

  let budgetLeft = overview.remainingToday;
  let sentCount = 0;
  let skippedLimitCount = 0;
  const details: { userId: string; email: string; stageDays: number; status: string }[] = [];
  const appUrl = (process.env.APP_URL || 'https://satu.dutapelajarberbudaya.web.id').replace(/\/$/, '');

  const userDetailsStmt = db.prepare('SELECT role, province_code FROM users WHERE id = ?');

  for (const cand of overview.candidates) {
    if (!cand.eligibleStage || !cand.lastLoginAt) continue;
    if (budgetLeft <= 0) {
      skippedLimitCount += 1;
      continue;
    }

    const rowId = crypto.randomUUID();
    const sentIso = new Date(nowMs).toISOString();
    // Atomic idempotency claim so concurrent ticks or retries cannot double-send for the same (user, stage, loginAnchor)
    const claim = db
      .prepare(
        `INSERT OR IGNORE INTO inactive_reminder_logs
         (id, user_id, email, stage_days, login_anchor_at, status, delivery_mode, sent_at)
         VALUES (?, ?, ?, ?, ?, 'mengirim', 'sandbox_outbox', ?)`
      )
      .run(rowId, cand.userId, cand.email, cand.eligibleStage, cand.lastLoginAt, sentIso);

    if (Number(claim.changes ?? 0) === 0) continue;

    const uMeta = userDetailsStmt.get(cand.userId) as { role?: string; province_code?: string | null } | undefined;
    const roleLabel = uMeta?.role ? ROLE_LABELS[uMeta.role as RoleCode] ?? String(uMeta.role) : cand.role;
    const provName = uMeta?.province_code ? PROVINCE_BY_CODE.get(String(uMeta.province_code))?.name ?? 'Nasional' : 'Nasional';

    const stageCopy =
      cand.eligibleStage === 7
        ? {
            subject: `[SATU DPBI] Tetap Terhubung Bersama Gerakan Pelajar Berbudaya`,
            body: `Halo ${cand.fullName},\n\nSudah 7 hari sejak Anda terakhir masuk ke portal SATU DPBI (${roleLabel} — ${provName}). Ada agenda koordinasi wilayah serta dokumen resmi terbaru yang siap Anda tinjau bersama tim.\n\nMasuk kembali ke SATU DPBI melalui tautan berikut:\n${appUrl}/login`,
          }
        : cand.eligibleStage === 14
        ? {
            subject: `[SATU DPBI] Agenda & Pembaruan Tugas Wilayah Menunggu Anda — ${cand.fullName}`,
            body: `Yth. ${cand.fullName} (${roleLabel} — ${provName}),\n\nSistem mencatat Anda belum mengakses portal SATU DPBI selama 14 hari terakhir. Mohon luangkan waktu sejenak untuk memeriksa penugasan, pengumuman organisasi, dan laporan kegiatan terbaru.\n\nAkses portal resmi SATU DPBI:\n${appUrl}/login`,
          }
        : {
            subject: `[SATU DPBI] Kami Merindukan Kontribusi Anda di SATU DPBI`,
            body: `Yth. ${cand.fullName} (${roleLabel} — ${provName}),\n\nSelama 30 hari terakhir akun Anda belum tercatat melakukan login di portal SATU DPBI. Pastikan koordinasi wilayah, berkas keanggotaan, dan dokumen resmi Anda tetap terpantau dengan baik.\n\nSilakan masuk kembali melalui portal resmi:\n${appUrl}/login`,
          };

    const mailRes = await sendTransactionalEmail(db, {
      templateCode: `pengingat_tidak_aktif_${cand.eligibleStage}`,
      toEmail: cand.email,
      toName: cand.fullName,
      userId: cand.userId,
      role: roleLabel,
      provinsi: provName,
      tautan: `${appUrl}/login`,
      fallbackSubject: stageCopy.subject,
      fallbackBody: stageCopy.body,
      actorId: options?.actorId || 'system-inactive-scheduler',
      actorName: options?.actorName || 'Penjadwal Pengingat SATU DPBI',
    });

    db.prepare(
      'UPDATE inactive_reminder_logs SET status = ?, delivery_mode = ?, campaign_id = ?, error_message = ? WHERE id = ?'
    ).run(
      mailRes.status,
      mailRes.mode,
      mailRes.campaignId || null,
      mailRes.ok ? null : 'Pengiriman email gagal',
      rowId
    );

    if (mailRes.status !== 'dilewati_preferensi_pengguna') {
      sentCount += 1;
      budgetLeft -= 1;
    }
    details.push({
      userId: cand.userId,
      email: cand.email,
      stageDays: cand.eligibleStage,
      status: mailRes.status,
    });
  }

  return {
    skippedDisabled: false,
    checkedUsers: overview.candidates.length,
    sentCount,
    skippedLimitCount,
    details,
  };
}

export function cancelPendingInactiveRemindersForUser(db: DatabaseSync, userId: string): number {
  let cancelledCount = 0;
  try {
    const nowIso = new Date().toISOString();
    const res1 = db
      .prepare("UPDATE inactive_reminder_logs SET status = 'dibatalkan_pengguna_login' WHERE user_id = ? AND status = 'mengirim'")
      .run(userId);
    cancelledCount += Number(res1.changes ?? 0);

    const res2 = db
      .prepare(
        `UPDATE email_queue
         SET queue_status = 'dibatalkan', cancelled_at = ?, processed_at = ?
         WHERE recipient_user_id = ?
           AND queue_status IN ('dalam_antrean', 'menunggu_percobaan_ulang')
           AND campaign_id IN (
             SELECT id FROM email_campaigns
             WHERE audience_filter_json LIKE '%pengingat_tidak_aktif%'
                OR title LIKE '%Pengingat%'
           )`
      )
      .run(nowIso, nowIso, userId);
    cancelledCount += Number(res2.changes ?? 0);
  } catch {
    // Non-fatal in minimal test fixtures without inactive_reminder_logs
  }
  return cancelledCount;
}

