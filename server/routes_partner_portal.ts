import crypto from 'node:crypto';
import type { Express, NextFunction, Request, Response } from 'express';
import multer from 'multer';
import { getDb, IS_DEMO_MODE, nextReferenceNumber } from './db';
import { sendTransactionalEmail } from './email';
import { extractPdfStructuredData } from './docPdfService';
import {
  type AuthenticatedRequest,
  checkGenericThrottle,
  createNotificationIdempotent,
  hashPassword,
  inspectFileMagicBytes,
  persistUploadedFile,
  requireAuth,
  sha256,
  streamStoredFile,
  verifyPassword,
  writeAuditLog,
} from './security';
import { PROVINCE_BY_CODE } from '../src/lib/provinces';

const PARTNER_SESSION_COOKIE = IS_DEMO_MODE ? 'dpbi_partner_demo_sid' : 'dpbi_partner_sid';
const PARTNER_CSRF_COOKIE = IS_DEMO_MODE ? 'dpbi_partner_demo_csrf' : 'dpbi_partner_csrf';

const partnerUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 12 * 1024 * 1024 },
});

export interface PartnerAccountView {
  id: string;
  registrationCode: string | null;
  email: string;
  organizationName: string;
  shortName: string;
  organizationType: string;
  sector: string;
  provinceCode: string | null;
  provinceName: string;
  regency: string;
  institutionPhone: string;
  picName: string;
  picTitle: string;
  picPhone: string;
  picRelationship: string;
  website: string;
  address: string;
  cooperationFocus: string;
  organizationProfile: string;
  logoFileId: string | null;
  legalDocFileId: string | null;
  picIdFileId: string | null;
  status: string;
  verificationStatus: string;
  verificationNote: string;
  consents: Record<string, unknown>;
  consentPublicPortfolio: boolean;
  portfolioVisible: boolean;
  portfolioSortOrder: number;
  portfolioCategory: string;
  submittedAt: string | null;
  verifiedBy: string | null;
  verifiedAt: string | null;
  suspendedReason: string;
  revokedReason: string;
  lastLoginAt: string | null;
  createdAt: string;
}

interface PartnerRequest extends Request {
  partnerAccount?: PartnerAccountView;
  partnerSessionId?: string;
}

const VALID_PARTNER_WORKFLOW_STATUSES = [
  'draf',
  'diajukan',
  'verifikasi',
  'ditinjau',
  'revisi',
  'disetujui',
  'ditolak',
  'aktif',
  'dalam_evaluasi',
  'selesai',
  'berakhir',
] as const;

const PARTNER_LOGIN_STATUS_LABELS: Record<string, string> = {
  menunggu_verifikasi: 'Pendaftaran akun organisasi masih menunggu verifikasi Sekretariat Nasional DPBI.',
  sedang_ditinjau: 'Pendaftaran akun organisasi sedang ditinjau oleh tim Sekretariat Nasional DPBI.',
  perlu_perbaikan: 'Pendaftaran memerlukan perbaikan data atau dokumen pendukung. Periksa catatan admin atau ajukan perbaikan.',
  ditolak: 'Pendaftaran akun mitra ditolak oleh Sekretariat Nasional DPBI.',
  ditangguhkan: 'Akun mitra sementara ditangguhkan oleh Sekretariat Nasional DPBI.',
  dicabut: 'Akses kemitraan akun ini telah dicabut oleh Sekretariat Nasional DPBI.',
};

function resolvePartnerCookieOptions(maxAgeMs?: number) {
  const rawSameSite = (process.env.COOKIE_SAMESITE || 'lax').toLowerCase();
  const sameSite: 'lax' | 'none' | 'strict' =
    rawSameSite === 'none' || rawSameSite === 'strict' ? rawSameSite : 'lax';
  const secure =
    sameSite === 'none'
      ? process.env.ALLOW_INSECURE_COOKIE !== 'true'
      : process.env.NODE_ENV === 'production' && process.env.ALLOW_INSECURE_COOKIE !== 'true';
  return {
    httpOnly: true,
    sameSite,
    secure,
    path: '/',
    ...(maxAgeMs !== undefined ? { maxAge: maxAgeMs } : {}),
  };
}

function hydratePartnerAccount(row: Record<string, unknown>): PartnerAccountView {
  const provCode = row.province_code ? String(row.province_code) : null;
  let consents: Record<string, unknown> = {};
  if (row.consents_json && typeof row.consents_json === 'string') {
    try {
      consents = JSON.parse(row.consents_json) as Record<string, unknown>;
    } catch {
      consents = {};
    }
  }
  return {
    id: String(row.id),
    registrationCode: row.registration_code ? String(row.registration_code) : null,
    email: String(row.email),
    organizationName: String(row.organization_name),
    shortName: String(row.short_name || ''),
    organizationType: String(row.organization_type || 'Komunitas / Lembaga'),
    sector: String(row.sector || row.cooperation_focus || 'Pendidikan & Kebudayaan'),
    provinceCode: provCode,
    provinceName: provCode ? PROVINCE_BY_CODE.get(provCode)?.name ?? provCode : 'Nasional',
    regency: String(row.regency || ''),
    institutionPhone: String(row.institution_phone || ''),
    picName: String(row.pic_name),
    picTitle: String(row.pic_title || 'Penanggung Jawab'),
    picPhone: String(row.pic_phone || ''),
    picRelationship: String(row.pic_relationship || ''),
    website: String(row.website || ''),
    address: String(row.address || ''),
    cooperationFocus: String(row.cooperation_focus || 'Pendidikan & Kebudayaan'),
    organizationProfile: String(row.organization_profile || ''),
    logoFileId: row.logo_file_id ? String(row.logo_file_id) : null,
    legalDocFileId: row.legal_doc_file_id ? String(row.legal_doc_file_id) : null,
    picIdFileId: row.pic_id_file_id ? String(row.pic_id_file_id) : null,
    status: String(row.status || 'aktif'),
    verificationStatus: String(row.verification_status || 'menunggu'),
    verificationNote: String(row.verification_note || ''),
    consents,
    consentPublicPortfolio: Number(row.consent_public_portfolio ?? 0) === 1,
    portfolioVisible: Number(row.portfolio_visible ?? 1) === 1,
    portfolioSortOrder: Number(row.portfolio_sort_order ?? 100),
    portfolioCategory: String(row.portfolio_category || row.organization_type || ''),
    submittedAt: row.submitted_at ? String(row.submitted_at) : null,
    verifiedBy: row.verified_by ? String(row.verified_by) : null,
    verifiedAt: row.verified_at ? String(row.verified_at) : null,
    suspendedReason: String(row.suspended_reason || ''),
    revokedReason: String(row.revoked_reason || ''),
    lastLoginAt: row.last_login_at ? String(row.last_login_at) : null,
    createdAt: String(row.created_at),
  };
}

function parseJsonSafe<T>(raw: unknown, fallback: T): T {
  if (!raw || typeof raw !== 'string') return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function serializePartnerProposalForPortal(r: Record<string, unknown>) {
  const todayStr = new Date().toISOString().slice(0, 10);
  const soonStr = new Date(Date.now() + 30 * 86400_000).toISOString().slice(0, 10);
  const validUntil = r.valid_until ? String(r.valid_until) : null;
  const workflowStatus = String(r.status || 'diajukan');
  const partnerStatus = String(r.partner_status || workflowStatus);
  const isExpired = Boolean(workflowStatus === 'berakhir' || partnerStatus === 'berakhir' || (validUntil && validUntil < todayStr));
  const isExpiringSoon = Boolean(!isExpired && validUntil && validUntil <= soonStr && ['aktif', 'disetujui'].includes(workflowStatus));
  return {
    id: String(r.id),
    trackingCode: String(r.reference_code),
    partnerAccountId: r.partner_account_id ? String(r.partner_account_id) : null,
    organizationName: String(r.org_name),
    contactName: String(r.contact_name),
    contactEmail: String(r.contact_email),
    contactPhone: String(r.contact_phone || ''),
    partnershipType: String(r.sector || 'Pendidikan & Kebudayaan'),
    provinceCode: r.province_code ? String(r.province_code) : null,
    provinceName: r.province_code ? PROVINCE_BY_CODE.get(String(r.province_code))?.name ?? null : 'Nasional',
    title: String(r.title),
    summary: String(r.summary || ''),
    status: workflowStatus,
    partnerStatus,
    validFrom: r.valid_from ? String(r.valid_from) : null,
    validUntil,
    isExpired,
    isExpiringSoon,
    picName: r.assigned_pic_name ? String(r.assigned_pic_name) : null,
    decisionNote: String(r.collaboration_progress || ''),
    publicMilestoneNote: String(r.public_milestone_note || ''),
    monitoringNotes: String(r.monitoring_notes || ''),
    outcomeReport: String(r.outcome_report || ''),
    evaluationSummary: String(r.evaluation_summary || ''),
    milestones: parseJsonSafe<unknown[]>(r.milestones_json, []),
    meetingNotes: parseJsonSafe<unknown[]>(r.meeting_notes_json, []),
    attachmentFileId: r.attachment_file_id ? String(r.attachment_file_id) : null,
    attachmentFileName: r.attachment_file_name ? String(r.attachment_file_name) : null,
    mouFileId: r.mou_file_id ? String(r.mou_file_id) : null,
    mouFileName: r.mou_file_name ? String(r.mou_file_name) : null,
    expiryAlertSentAt: r.expiry_alert_sent_at ? String(r.expiry_alert_sent_at) : null,
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

function createPartnerSessionAndCookies(res: Response, partnerAccountId: string, req: Request) {
  const db = getDb();
  const rawSessionId = crypto.randomBytes(24).toString('hex');
  const csrfToken = crypto.randomBytes(24).toString('hex');
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString();
  db.prepare(
    `INSERT INTO partner_sessions (id, partner_account_id, csrf_token, ip_address, user_agent, expires_at, revoked_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, NULL, ?)`
  ).run(
    sha256(rawSessionId),
    partnerAccountId,
    csrfToken,
    String(req.ip || ''),
    String(req.headers['user-agent'] || '').slice(0, 220),
    expiresAt,
    now.toISOString()
  );
  res.cookie(PARTNER_SESSION_COOKIE, rawSessionId, resolvePartnerCookieOptions(24 * 60 * 60 * 1000));
  res.cookie(PARTNER_CSRF_COOKIE, csrfToken, {
    ...resolvePartnerCookieOptions(24 * 60 * 60 * 1000),
    httpOnly: false,
  });
  return { csrfToken, expiresAt };
}

function clearPartnerCookies(res: Response) {
  const opts = resolvePartnerCookieOptions();
  res.clearCookie(PARTNER_SESSION_COOKIE, opts);
  res.clearCookie(PARTNER_CSRF_COOKIE, { ...opts, httpOnly: false });
}

function requirePartnerAuth(req: PartnerRequest, res: Response, next: NextFunction): void {
  const rawToken = req.cookies?.[PARTNER_SESSION_COOKIE];
  if (!rawToken || typeof rawToken !== 'string' || rawToken.length < 32) {
    res.status(401).json({ error: 'Sesi Portal Mitra tidak ditemukan. Silakan masuk sebagai mitra.', code: 401 });
    return;
  }
  const db = getDb();
  const sessionHash = sha256(rawToken);
  const row = db
    .prepare(
      `SELECT ps.id AS ps_id, ps.expires_at, ps.revoked_at, ps.csrf_token, pa.*
       FROM partner_sessions ps
       JOIN partner_accounts pa ON pa.id = ps.partner_account_id
       WHERE ps.id = ? LIMIT 1`
    )
    .get(sessionHash) as Record<string, unknown> | undefined;

  if (!row || row.revoked_at) {
    clearPartnerCookies(res);
    res.status(401).json({ error: 'Sesi Portal Mitra tidak valid atau telah dicabut.', code: 401 });
    return;
  }
  if (Date.parse(String(row.expires_at)) < Date.now()) {
    db.prepare('UPDATE partner_sessions SET revoked_at = ? WHERE id = ?').run(new Date().toISOString(), sessionHash);
    clearPartnerCookies(res);
    res.status(419).json({ error: 'Sesi Portal Mitra kedaluwarsa. Silakan masuk kembali.', code: 419 });
    return;
  }
  if (String(row.status) !== 'aktif') {
    clearPartnerCookies(res);
    res.status(403).json({ error: 'Akun mitra sedang dinonaktifkan.', code: 403 });
    return;
  }
  req.partnerSessionId = sessionHash;
  req.partnerAccount = hydratePartnerAccount(row);
  next();
}

export function registerPartnerPortalRoutes(app: Express): void {
  const appUrl = (process.env.APP_URL || 'https://satu.dutapelajarberbudaya.web.id').replace(/\/$/, '');

  // ==================== 1. ISOLATED PARTNER AUTH & 4-STEP WIZARD ====================
  app.post('/api/partner-auth/upload-registration-doc', partnerUpload.single('file'), (req: Request, res: Response) => {
    const throttle = checkGenericThrottle(`partner-reg-upload:${req.ip || 'local'}`, 30, 60_000);
    if (!throttle.allowed) {
      res.status(429).json({ error: 'Terlalu banyak unggahan dokumen. Coba sebentar lagi.', code: 429 });
      return;
    }
    const kind = String(req.body?.docType || req.body?.assetKind || 'legal_doc');
    if (!['logo', 'legal_doc', 'identitas_pic', 'surat_tugas', 'legalitas_institusi', 'pendukung_kerjasama', 'tambahan'].includes(kind)) {
      res.status(422).json({ error: 'Jenis dokumen pendaftaran tidak valid.', code: 422 });
      return;
    }
    if (!req.file) {
      res.status(422).json({ error: 'Pilih berkas terlebih dahulu.', code: 422 });
      return;
    }
    const db = getDb();
    try {
      const saved = persistUploadedFile(db, req.file, `partner_reg_${kind}`, 'partner-pre-registration', {
        allowImagesOnly: kind === 'logo',
        allowOfficeDocs: kind !== 'logo',
        maxBytes: 10 * 1024 * 1024,
      });
      res.status(201).json({ ok: true, docType: kind, ...saved });
    } catch (err) {
      res.status(422).json({ error: err instanceof Error ? err.message : 'Gagal mengunggah dokumen pendaftaran.' });
    }
  });

  app.get('/api/partner-auth/register-draft', (req: Request, res: Response) => {
    const token = String(req.query.token || '').trim();
    if (!token || token.length < 12) {
      res.status(404).json({ error: 'Draf pendaftaran tidak ditemukan.', code: 404 });
      return;
    }
    const db = getDb();
    const row = db
      .prepare('SELECT * FROM partner_registration_drafts WHERE draft_token = ? LIMIT 1')
      .get(token) as Record<string, unknown> | undefined;
    if (!row) {
      res.status(404).json({ error: 'Draf pendaftaran tidak ditemukan.', code: 404 });
      return;
    }
    res.json({
      draftToken: String(row.draft_token),
      step: Number(row.step || 1),
      payload: parseJsonSafe<Record<string, unknown>>(row.payload_json, {}),
      updatedAt: String(row.updated_at),
    });
  });

  app.post('/api/partner-auth/register-draft', (req: Request, res: Response) => {
    const throttle = checkGenericThrottle(`partner-draft:${req.ip || 'local'}`, 40, 60_000);
    if (!throttle.allowed) {
      res.status(429).json({ error: 'Terlalu banyak pembaruan draf.', code: 429 });
      return;
    }
    const b = req.body ?? {};
    const token = String(b.draftToken || '').trim() || crypto.randomBytes(16).toString('hex');
    const step = Math.max(1, Math.min(4, Math.round(Number(b.step || 1))));
    const payload = typeof b.payload === 'object' && b.payload !== null ? { ...b.payload } : {};
    delete (payload as Record<string, unknown>).password;
    delete (payload as Record<string, unknown>).confirmPassword;
    const email = String((payload as Record<string, unknown>).email || b.email || '').trim().toLowerCase();
    const now = new Date().toISOString();
    const db = getDb();
    db.prepare(
      `INSERT INTO partner_registration_drafts (id, draft_token, email, step, payload_json, updated_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(draft_token) DO UPDATE SET email = excluded.email, step = excluded.step, payload_json = excluded.payload_json, updated_at = excluded.updated_at`
    ).run(`prd-${crypto.randomUUID().slice(0, 10)}`, token, email, step, JSON.stringify(payload), now, now);

    res.json({ ok: true, draftToken: token, step, updatedAt: now });
  });

  app.get('/api/partner-auth/registration-status', (req: Request, res: Response) => {
    const code = String(req.query.code || '').trim().toUpperCase();
    const email = String(req.query.email || '').trim().toLowerCase();
    if (!code || !email) {
      res.status(422).json({ error: 'Kode pendaftaran dan email resmi wajib diisi.', code: 422 });
      return;
    }
    const db = getDb();
    const row = db
      .prepare('SELECT id, registration_code, organization_name, status, verification_status, verification_note, submitted_at, verified_at FROM partner_accounts WHERE UPPER(COALESCE(registration_code, \'\')) = ? AND LOWER(email) = ? LIMIT 1')
      .get(code, email) as Record<string, unknown> | undefined;
    if (!row) {
      res.status(404).json({ error: 'Data pendaftaran mitra dengan kode dan email tersebut tidak ditemukan.', code: 404 });
      return;
    }
    res.json({
      registrationCode: String(row.registration_code || code),
      organizationName: String(row.organization_name),
      status: String(row.status),
      verificationStatus: String(row.verification_status),
      verificationNote: String(row.verification_note || ''),
      submittedAt: row.submitted_at ? String(row.submitted_at) : null,
      verifiedAt: row.verified_at ? String(row.verified_at) : null,
    });
  });

  app.post('/api/partner-auth/register', async (req: Request, res: Response) => {
    const throttle = checkGenericThrottle(`partner-reg:${req.ip || 'local'}`, 12, 60_000);
    if (!throttle.allowed) {
      res.status(429).json({ error: 'Terlalu banyak percobaan pendaftaran. Coba sebentar lagi.', code: 429 });
      return;
    }
    const b = req.body ?? {};
    const wizardMode = b.wizardMode === true;
    const email = String(b.email || '').trim().toLowerCase();
    const password = String(b.password || '');
    const organizationName = String(b.organizationName || b.institutionName || '').trim();
    const shortName = String(b.shortName || '').trim();
    const organizationType = String(b.organizationType || 'Komunitas / Lembaga').trim();
    const sector = String(b.sector || b.cooperationFocus || 'Pendidikan & Kebudayaan').trim();
    const provinceCode = b.provinceCode ? String(b.provinceCode).trim() : null;
    const regency = String(b.regency || '').trim();
    const institutionPhone = String(b.institutionPhone || '').trim();
    const picName = String(b.picName || b.contactName || '').trim();
    const picTitle = String(b.picTitle || 'Penanggung Jawab').trim();
    const picPhone = String(b.picPhone || b.contactPhone || '').trim();
    const picRelationship = String(b.picRelationship || 'Pengurus Resmi').trim();
    const website = String(b.website || '').trim();
    const address = String(b.address || '').trim();
    const cooperationFocus = String(b.cooperationFocus || sector || 'Pendidikan & Kebudayaan').trim();
    const organizationProfile = String(b.organizationProfile || '').trim();
    const logoFileId = b.logoFileId ? String(b.logoFileId).trim() : null;
    const legalDocFileId = b.legalDocFileId ? String(b.legalDocFileId).trim() : null;
    const picIdFileId = b.picIdFileId ? String(b.picIdFileId).trim() : null;
    const consents = typeof b.consents === 'object' && b.consents !== null ? (b.consents as Record<string, unknown>) : {};
    const consentPublicPortfolio = Boolean(consents.publicPortfolio ?? b.consentPublicPortfolio);

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
      res.status(422).json({ error: 'Alamat email resmi institusi tidak valid.', code: 422 });
      return;
    }
    if (password.length < 8) {
      res.status(422).json({ error: 'Kata sandi minimal 8 karakter.', code: 422 });
      return;
    }
    if (organizationName.length < 3 || picName.length < 3) {
      res.status(422).json({ error: 'Nama institusi dan nama penanggung jawab (PIC) wajib diisi.', code: 422 });
      return;
    }
    if (wizardMode) {
      if (!provinceCode || !regency) {
        res.status(422).json({ error: 'Provinsi dan kota/kabupaten institusi wajib dipilih.', code: 422 });
        return;
      }
      if (!picPhone || !picTitle || !picRelationship) {
        res.status(422).json({ error: 'Data lengkap penanggung jawab (jabatan, WhatsApp/telepon, dan status hubungan organisasi) wajib diisi.', code: 422 });
        return;
      }
      if (!consents.truthful || !consents.terms || !consents.dataProcessing || !consents.authorized) {
        res.status(422).json({ error: 'Semua pernyataan kebenaran data, syarat kemitraan, dan kewenangan institusi wajib disetujui.', code: 422 });
        return;
      }
    }

    const db = getDb();
    const exists = db.prepare('SELECT id FROM partner_accounts WHERE LOWER(email) = LOWER(?) LIMIT 1').get(email);
    if (exists) {
      res.status(409).json({ error: 'Email tersebut sudah terdaftar pada Portal Mitra SATU DPBI.', code: 409 });
      return;
    }

    const id = `pa-${crypto.randomUUID().slice(0, 12)}`;
    const registrationCode = nextReferenceNumber(db, 'MTR');
    const now = new Date().toISOString();
    const pwHash = hashPassword(password);
    const initialAccountStatus = wizardMode ? 'menunggu_verifikasi' : 'aktif';
    const initialVerificationStatus = wizardMode ? 'menunggu_verifikasi' : 'menunggu';

    db.prepare(
      `INSERT INTO partner_accounts
       (id, registration_code, email, password_hash, organization_name, short_name, organization_type, sector,
        province_code, regency, institution_phone, pic_name, pic_title, pic_phone, pic_relationship,
        website, address, cooperation_focus, organization_profile, logo_file_id, legal_doc_file_id, pic_id_file_id,
        status, verification_status, verification_note, consents_json, consent_public_portfolio,
        portfolio_visible, portfolio_sort_order, portfolio_category, submitted_at, last_login_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?, 1, 100, ?, ?, ?, ?, ?)`
    ).run(
      id,
      registrationCode,
      email,
      pwHash,
      organizationName,
      shortName,
      organizationType,
      sector,
      provinceCode,
      regency,
      institutionPhone,
      picName,
      picTitle,
      picPhone,
      picRelationship,
      website,
      address,
      cooperationFocus,
      organizationProfile,
      logoFileId,
      legalDocFileId,
      picIdFileId,
      initialAccountStatus,
      initialVerificationStatus,
      JSON.stringify(consents),
      consentPublicPortfolio ? 1 : 0,
      organizationType,
      now,
      wizardMode ? null : now,
      now,
      now
    );

    const docEntries = Array.isArray(b.documents) ? b.documents : [];
    const insertDocStmt = db.prepare(
      `INSERT INTO partner_documents
       (id, partner_account_id, doc_type, title, file_id, file_name, mime_type, expires_at, review_status, review_note, version_number, uploaded_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'menunggu', '', 1, ?, ?)`
    );
    const attachDocIfMissing = (docType: string, title: string, fileId: string | null, fileNameFallback: string, expiresAt?: string | null) => {
      if (!fileId) return;
      const sf = db.prepare('SELECT id, original_name, mime_type FROM stored_files WHERE id = ? LIMIT 1').get(fileId) as
        | { id: string; original_name: string; mime_type: string }
        | undefined;
      if (!sf) return;
      insertDocStmt.run(
        `pdoc-${crypto.randomUUID().slice(0, 10)}`,
        id,
        docType,
        title,
        sf.id,
        sf.original_name || fileNameFallback,
        sf.mime_type || 'application/octet-stream',
        expiresAt || null,
        now,
        now
      );
    };
    if (legalDocFileId) attachDocIfMissing('legalitas_institusi', 'Legalitas Institusi / SK Pendirian', legalDocFileId, 'legalitas.pdf');
    if (picIdFileId) attachDocIfMissing('identitas_pic', 'Identitas Resmi Penanggung Jawab (PIC)', picIdFileId, 'identitas-pic.pdf');
    for (const d of docEntries) {
      if (!d || typeof d !== 'object') continue;
      const fid = String((d as any).fileId || '').trim();
      const dtype = String((d as any).docType || 'pendukung_kerjasama').trim();
      const title = String((d as any).title || dtype).trim();
      const expiresAt = (d as any).expiresAt ? String((d as any).expiresAt) : null;
      if (fid && fid !== legalDocFileId && fid !== picIdFileId) {
        attachDocIfMissing(dtype, title, fid, `${dtype}.pdf`, expiresAt);
      }
    }

    db.prepare(
      `INSERT INTO partner_verification_history
       (id, partner_account_id, from_status, to_status, action, note, actor_user_id, actor_name, created_at)
       VALUES (?, ?, NULL, ?, 'pendaftaran_dikirim', ?, ?, ?, ?)`
    ).run(
      `pvh-${crypto.randomUUID().slice(0, 10)}`,
      id,
      initialVerificationStatus,
      wizardMode
        ? `Pendaftaran akun mitra resmi dikirim melalui formulir 4-langkah (${registrationCode}).`
        : 'Pendaftaran akun Portal Mitra diterima.',
      id,
      `${picName} (${organizationName})`,
      now
    );

    if (b.draftToken) {
      db.prepare('DELETE FROM partner_registration_drafts WHERE draft_token = ?').run(String(b.draftToken));
    }

    // Link any historical partner proposals sharing the exact email
    db.prepare('UPDATE partner_proposals SET partner_account_id = ? WHERE LOWER(contact_email) = ? AND partner_account_id IS NULL').run(
      id,
      email
    );

    const createdRow = db.prepare('SELECT * FROM partner_accounts WHERE id = ?').get(id) as Record<string, unknown>;

    if (wizardMode) {
      const reviewers = db
        .prepare("SELECT id FROM users WHERE role IN ('super_admin', 'wakil_super_admin', 'sekretariat_nasional') AND account_status = 'aktif'")
        .all() as { id: string }[];
      for (const r of reviewers) {
        createNotificationIdempotent(db, {
          userId: r.id,
          title: 'Pendaftaran Akun Mitra Baru',
          message: `${organizationName} (${registrationCode}) mengajukan pendaftaran akun mitra resmi untuk diverifikasi.`,
          category: 'kemitraan',
          targetPath: '/mitra-kelola',
          eventKey: `partner-acc:${id}`,
        });
      }
    }

    await sendTransactionalEmail(db, {
      templateCode: 'konfirmasi_kemitraan',
      toEmail: email,
      toName: picName,
      referenceCode: registrationCode,
      namaProgram: `Pendaftaran Akun Mitra: ${organizationName}`,
      tautan: `${appUrl}/mitra/daftar?cek=${encodeURIComponent(registrationCode)}`,
      fallbackSubject: `[SATU DPBI] Pendaftaran Akun Mitra Diterima — ${registrationCode}`,
      fallbackBody: wizardMode
        ? `Yth. ${picName} (${organizationName}),\n\nPendaftaran akun organisasi Anda pada Portal Kemitraan SATU DPBI telah berhasil diterima.\nNomor Registrasi: ${registrationCode}\nStatus Saat Ini: MENUNGGU VERIFIKASI SEKRETARIAT NASIONAL\n\nAnda akan menerima email resmi setelah tim kami selesai meninjau legalitas organisasi dan identitas PIC. Pantau status pendaftaran Anda di:\n${appUrl}/mitra/daftar`
        : `Yth. ${picName} (${organizationName}),\n\nAkun organisasi mitra Anda pada Portal Kemitraan SATU DPBI telah berhasil dibuat (${registrationCode}).`,
    });

    if (wizardMode) {
      res.status(201).json({
        ok: true,
        requiresApproval: true,
        registrationCode,
        partner: hydratePartnerAccount(createdRow),
      });
      return;
    }

    const { csrfToken } = createPartnerSessionAndCookies(res, id, req);
    res.status(201).json({ ok: true, requiresApproval: false, registrationCode, csrfToken, partner: hydratePartnerAccount(createdRow) });
  });

  app.post('/api/partner-auth/revision-resubmit', async (req: Request, res: Response) => {
    const b = req.body ?? {};
    const email = String(b.email || '').trim().toLowerCase();
    const password = String(b.password || '');
    const registrationCode = String(b.registrationCode || '').trim().toUpperCase();
    const db = getDb();
    const row = db.prepare('SELECT * FROM partner_accounts WHERE LOWER(email) = ? LIMIT 1').get(email) as
      | Record<string, unknown>
      | undefined;
    if (!row || !verifyPassword(password, String(row.password_hash || ''))) {
      res.status(401).json({ error: 'Email atau kata sandi tidak sesuai.', code: 401 });
      return;
    }
    if (registrationCode && String(row.registration_code || '').toUpperCase() !== registrationCode) {
      res.status(403).json({ error: 'Kode registrasi tidak cocok dengan akun tersebut.', code: 403 });
      return;
    }
    if (String(row.status) !== 'perlu_perbaikan') {
      res.status(409).json({ error: 'Pengajuan ulang hanya tersedia saat status akun Perlu Perbaikan.', code: 409 });
      return;
    }
    const now = new Date().toISOString();
    const id = String(row.id);
    db.prepare(
      `UPDATE partner_accounts
       SET organization_name = COALESCE(?, organization_name),
           website = COALESCE(?, website),
           address = COALESCE(?, address),
           organization_profile = COALESCE(?, organization_profile),
           logo_file_id = COALESCE(?, logo_file_id),
           legal_doc_file_id = COALESCE(?, legal_doc_file_id),
           pic_id_file_id = COALESCE(?, pic_id_file_id),
           status = 'menunggu_verifikasi',
           verification_status = 'menunggu_verifikasi',
           submitted_at = ?,
           updated_at = ?
       WHERE id = ?`
    ).run(
      b.organizationName ? String(b.organizationName).trim() : null,
      b.website !== undefined ? String(b.website).trim() : null,
      b.address ? String(b.address).trim() : null,
      b.organizationProfile ? String(b.organizationProfile).trim() : null,
      b.logoFileId ? String(b.logoFileId).trim() : null,
      b.legalDocFileId ? String(b.legalDocFileId).trim() : null,
      b.picIdFileId ? String(b.picIdFileId).trim() : null,
      now,
      now,
      id
    );
    db.prepare(
      `INSERT INTO partner_verification_history
       (id, partner_account_id, from_status, to_status, action, note, actor_user_id, actor_name, created_at)
       VALUES (?, ?, 'perlu_perbaikan', 'menunggu_verifikasi', 'perbaikan_dikirim', ?, ?, ?, ?)`
    ).run(
      `pvh-${crypto.randomUUID().slice(0, 10)}`,
      id,
      String(b.revisionNote || 'Institusi mitra mengirimkan perbaikan data dan dokumen pendukung.'),
      id,
      String(row.pic_name),
      now
    );

    await sendTransactionalEmail(db, {
      templateCode: 'konfirmasi_kemitraan',
      toEmail: String(row.email),
      toName: String(row.pic_name),
      referenceCode: String(row.registration_code || id.toUpperCase()),
      namaProgram: `Perbaikan Pendaftaran Mitra: ${String(row.organization_name)}`,
      fallbackSubject: `[SATU DPBI] Perbaikan Pendaftaran Mitra Diterima — ${String(row.registration_code || id)}`,
      fallbackBody: `Yth. ${String(row.pic_name)} (${String(row.organization_name)}),\n\nPerbaikan data dan dokumen pendaftaran Anda telah kami terima dan berstatus MENUNGGU VERIFIKASI ulang oleh Sekretariat Nasional DPBI.`,
    });

    res.json({ ok: true, status: 'menunggu_verifikasi', verificationStatus: 'menunggu_verifikasi' });
  });

  app.post('/api/partner-auth/login', (req: Request, res: Response) => {
    const throttle = checkGenericThrottle(`partner-login:${req.ip || 'local'}`, 20, 60_000);
    if (!throttle.allowed) {
      res.status(429).json({ error: `Terlalu banyak percobaan login. Tunggu ${throttle.retryAfterSec} detik.`, code: 429 });
      return;
    }
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    if (!email || !password) {
      res.status(422).json({ error: 'Email dan kata sandi wajib diisi.', code: 422 });
      return;
    }

    const db = getDb();
    const row = db.prepare('SELECT * FROM partner_accounts WHERE LOWER(email) = ? LIMIT 1').get(email) as
      | Record<string, unknown>
      | undefined;
    if (!row || !verifyPassword(password, String(row.password_hash || ''))) {
      res.status(401).json({ error: 'Email atau kata sandi akun mitra tidak sesuai.', code: 401 });
      return;
    }
    const accStatus = String(row.status || 'aktif');
    if (accStatus !== 'aktif') {
      const reasonMsg =
        PARTNER_LOGIN_STATUS_LABELS[accStatus] ||
        'Akun mitra belum aktif atau dinonaktifkan. Hubungi Sekretariat Nasional DPBI.';
      res.status(403).json({
        error: reasonMsg,
        code: 403,
        status: accStatus,
        verificationStatus: String(row.verification_status || accStatus),
        verificationNote: String(row.verification_note || row.suspended_reason || row.revoked_reason || ''),
        registrationCode: row.registration_code ? String(row.registration_code) : null,
      });
      return;
    }

    const now = new Date().toISOString();
    db.prepare('UPDATE partner_accounts SET last_login_at = ?, updated_at = ? WHERE id = ?').run(now, now, String(row.id));
    const { csrfToken } = createPartnerSessionAndCookies(res, String(row.id), req);
    res.json({ ok: true, csrfToken, partner: hydratePartnerAccount({ ...row, last_login_at: now }) });
  });

  app.post('/api/partner-auth/logout', (req: Request, res: Response) => {
    const rawToken = req.cookies?.[PARTNER_SESSION_COOKIE];
    if (rawToken && typeof rawToken === 'string') {
      const db = getDb();
      db.prepare('UPDATE partner_sessions SET revoked_at = ? WHERE id = ?').run(new Date().toISOString(), sha256(rawToken));
    }
    clearPartnerCookies(res);
    res.json({ ok: true });
  });

  app.get('/api/partner-auth/session', (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const rawToken = req.cookies?.[PARTNER_SESSION_COOKIE];
    if (!rawToken || typeof rawToken !== 'string' || rawToken.length < 32) {
      res.json({ authenticated: false, partner: null });
      return;
    }
    const db = getDb();
    const row = db
      .prepare(
        `SELECT ps.expires_at, ps.revoked_at, pa.*
         FROM partner_sessions ps
         JOIN partner_accounts pa ON pa.id = ps.partner_account_id
         WHERE ps.id = ? LIMIT 1`
      )
      .get(sha256(rawToken)) as Record<string, unknown> | undefined;
    if (!row || row.revoked_at || Date.parse(String(row.expires_at)) < Date.now() || String(row.status) !== 'aktif') {
      res.json({ authenticated: false, partner: null });
      return;
    }
    res.json({ authenticated: true, partner: hydratePartnerAccount(row) });
  });

  app.get('/api/partner-auth/me', requirePartnerAuth, (req: PartnerRequest, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ partner: req.partnerAccount });
  });

  app.post('/api/partner-auth/forgot-password', async (req: Request, res: Response) => {
    const throttle = checkGenericThrottle(`partner-fp:${req.ip || 'local'}`, 8, 60_000);
    if (!throttle.allowed) {
      res.status(429).json({ error: 'Batas permintaan reset sandi tercapai. Coba lagi nanti.', code: 429 });
      return;
    }
    const email = String(req.body?.email || '').trim().toLowerCase();
    const db = getDb();
    const row = email
      ? (db.prepare('SELECT * FROM partner_accounts WHERE LOWER(email) = ? LIMIT 1').get(email) as Record<string, unknown> | undefined)
      : undefined;

    if (row && String(row.status) === 'aktif') {
      const rawResetToken = crypto.randomBytes(24).toString('hex');
      const resetHash = sha256(rawResetToken);
      const exp = new Date(Date.now() + 30 * 60 * 1000).toISOString();
      db.prepare('UPDATE partner_accounts SET reset_token_hash = ?, reset_expires_at = ?, updated_at = ? WHERE id = ?').run(
        resetHash,
        exp,
        new Date().toISOString(),
        String(row.id)
      );
      const resetUrl = `${appUrl}/mitra/lupa-sandi?token=${encodeURIComponent(rawResetToken)}`;
      await sendTransactionalEmail(db, {
        templateCode: 'reset_password',
        toEmail: String(row.email),
        toName: String(row.pic_name),
        tautan: resetUrl,
        fallbackSubject: '[SATU DPBI] Tautan Pemulihan Sandi Portal Mitra',
        fallbackBody: `Yth. ${String(row.pic_name)} (${String(row.organization_name)}),\n\nKami menerima permintaan pemulihan kata sandi akun Portal Mitra SATU DPBI.\nGunakan tautan aman berikut dalam 30 menit:\n${resetUrl}\n\nJika Anda tidak merasa meminta perubahan ini, abaikan email ini.`,
      });
    }

    res.json({
      ok: true,
      message: 'Jika email terdaftar pada Portal Mitra, tautan pemulihan kata sandi telah dikirimkan.',
    });
  });

  app.post('/api/partner-auth/reset-password', (req: Request, res: Response) => {
    const token = String(req.body?.token || '').trim();
    const newPassword = String(req.body?.newPassword || '');
    if (!token || token.length < 24 || newPassword.length < 8) {
      res.status(422).json({ error: 'Token pemulihan tidak valid atau kata sandi baru kurang dari 8 karakter.', code: 422 });
      return;
    }
    const db = getDb();
    const row = db
      .prepare('SELECT id, reset_expires_at FROM partner_accounts WHERE reset_token_hash = ? LIMIT 1')
      .get(sha256(token)) as { id: string; reset_expires_at: string | null } | undefined;
    if (!row || !row.reset_expires_at || Date.parse(row.reset_expires_at) < Date.now()) {
      res.status(400).json({ error: 'Token pemulihan kata sandi tidak valid atau sudah kedaluwarsa.', code: 400 });
      return;
    }
    const now = new Date().toISOString();
    db.prepare(
      'UPDATE partner_accounts SET password_hash = ?, reset_token_hash = NULL, reset_expires_at = NULL, updated_at = ? WHERE id = ?'
    ).run(hashPassword(newPassword), now, row.id);
    db.prepare('UPDATE partner_sessions SET revoked_at = ? WHERE partner_account_id = ? AND revoked_at IS NULL').run(now, row.id);
    res.json({ ok: true, message: 'Kata sandi akun mitra berhasil diperbarui. Silakan masuk kembali.' });
  });

  // ==================== 2. PARTNER DASHBOARD, PROFILE & ASSETS ====================
  app.get('/api/partner/dashboard', requirePartnerAuth, (req: PartnerRequest, res: Response) => {
    const db = getDb();
    const partner = req.partnerAccount!;
    const rows = db
      .prepare('SELECT * FROM partner_proposals WHERE partner_account_id = ? ORDER BY updated_at DESC')
      .all(partner.id) as Record<string, unknown>[];
    const proposals = rows.map(serializePartnerProposalForPortal);
    const activeCount = proposals.filter((p) => ['aktif', 'disetujui'].includes(p.status) && !p.isExpired).length;
    const reviewCount = proposals.filter((p) => ['diajukan', 'verifikasi', 'ditinjau', 'dalam_evaluasi'].includes(p.status)).length;
    const revisionCount = proposals.filter((p) => ['revisi', 'perlu_revisi'].includes(p.status)).length;
    const expiringSoonCount = proposals.filter((p) => p.isExpiringSoon).length;
    const completedCount = proposals.filter((p) => ['selesai', 'berakhir'].includes(p.status)).length;

    const proposalIds = proposals.map((p) => p.id);
    const recentMessages =
      proposalIds.length > 0
        ? (db
            .prepare(
              `SELECT pm.*, pp.reference_code, pp.title AS proposal_title
               FROM partner_messages pm
               JOIN partner_proposals pp ON pp.id = pm.proposal_id
               WHERE pp.partner_account_id = ?
               ORDER BY pm.created_at DESC LIMIT 12`
            )
            .all(partner.id) as Record<string, unknown>[]).map((m) => ({
            id: String(m.id),
            proposalId: String(m.proposal_id),
            referenceCode: String(m.reference_code),
            proposalTitle: String(m.proposal_title),
            senderType: String(m.sender_type),
            senderName: String(m.sender_name),
            message: String(m.message),
            createdAt: String(m.created_at),
          }))
        : [];

    const upcomingMeetings = proposals
      .flatMap((p) =>
        (Array.isArray(p.meetingNotes) ? p.meetingNotes : []).map((mn: any) => ({
          proposalId: p.id,
          referenceCode: p.trackingCode,
          proposalTitle: p.title,
          date: String(mn?.date || ''),
          agenda: String(mn?.agenda || ''),
          summary: String(mn?.summary || ''),
        }))
      )
      .filter((m) => m.agenda || m.date)
      .slice(0, 8);

    const missingChecklist: string[] = [];
    if (!partner.legalDocFileId) missingChecklist.push('Unggah dokumen legalitas organisasi (SK/Akta/NPWP/Profil PDF)');
    if (!partner.logoFileId) missingChecklist.push('Unggah logo resmi organisasi');
    if (!partner.address) missingChecklist.push('Lengkapi alamat sekretariat organisasi');

    const mouDocuments = proposals
      .filter((p) => p.mouFileId)
      .map((p) => ({
        proposalId: p.id,
        referenceCode: p.trackingCode,
        title: p.title,
        status: p.status,
        validFrom: p.validFrom,
        validUntil: p.validUntil,
        fileId: p.mouFileId,
        fileName: p.mouFileName || `MoU-${p.trackingCode}.pdf`,
        downloadUrl: `/api/partner/files/${p.mouFileId}?download=1`,
      }));

    const verificationHistory = (
      db
        .prepare('SELECT id, from_status, to_status, action, note, actor_name, created_at FROM partner_verification_history WHERE partner_account_id = ? ORDER BY created_at DESC LIMIT 20')
        .all(partner.id) as Record<string, unknown>[]
    ).map((h) => ({
      id: String(h.id),
      fromStatus: h.from_status ? String(h.from_status) : null,
      toStatus: String(h.to_status),
      action: String(h.action),
      note: String(h.note || ''),
      actorName: String(h.actor_name || ''),
      createdAt: String(h.created_at),
    }));

    const partnerTasks = (
      db
        .prepare('SELECT * FROM partner_tasks WHERE partner_account_id = ? ORDER BY due_date ASC, created_at DESC LIMIT 50')
        .all(partner.id) as Record<string, unknown>[]
    ).map((t) => ({
      id: String(t.id),
      proposalId: t.proposal_id ? String(t.proposal_id) : null,
      title: String(t.title),
      description: String(t.description || ''),
      dueDate: t.due_date ? String(t.due_date) : null,
      priority: String(t.priority || 'sedang'),
      status: String(t.status || 'belum_dimulai'),
      completionNote: String(t.completion_note || ''),
      createdByName: String(t.created_by_name || ''),
      createdAt: String(t.created_at),
      updatedAt: String(t.updated_at),
    }));

    const partnerEvaluations = (
      db
        .prepare('SELECT * FROM partner_evaluations WHERE partner_account_id = ? ORDER BY created_at DESC LIMIT 20')
        .all(partner.id) as Record<string, unknown>[]
    ).map((e) => ({
      id: String(e.id),
      proposalId: e.proposal_id ? String(e.proposal_id) : null,
      periodLabel: String(e.period_label || 'Semester Berjalan'),
      scoreCoordination: Number(e.score_coordination || 0),
      scoreImpact: Number(e.score_impact || 0),
      scoreCompliance: Number(e.score_compliance || 0),
      averageScore: Number(((Number(e.score_coordination || 0) + Number(e.score_impact || 0) + Number(e.score_compliance || 0)) / 3).toFixed(2)),
      summary: String(e.summary || ''),
      recommendations: String(e.recommendations || ''),
      evaluatorName: String(e.evaluator_name || ''),
      createdAt: String(e.created_at),
    }));

    const sharedPrograms = (
      db
        .prepare("SELECT id, slug, name, tagline, description, bidang, period_label, status FROM flagship_programs WHERE status IN ('aktif', 'dibuka') ORDER BY updated_at DESC LIMIT 12")
        .all() as Record<string, unknown>[]
    ).map((fp) => ({
      id: String(fp.id),
      slug: String(fp.slug),
      title: String(fp.name),
      summary: String(fp.tagline || fp.description || ''),
      category: String(fp.bidang || ''),
      periodLabel: String(fp.period_label || ''),
      status: String(fp.status),
    }));

    const partnerNotifications: { id: string; level: 'info' | 'warning' | 'success'; title: string; detail: string; createdAt: string }[] = [];
    if (expiringSoonCount > 0) {
      partnerNotifications.push({
        id: 'pn-exp',
        level: 'warning',
        title: `${expiringSoonCount} Kerja Sama / MoU Mendekati Masa Berakhir`,
        detail: 'Tinjau tab MoU / PKS untuk perpanjangan atau pembaruan dokumen.',
        createdAt: new Date().toISOString(),
      });
    }
    for (const pt of partnerTasks.filter((t) => t.status !== 'selesai').slice(0, 3)) {
      partnerNotifications.push({
        id: `pn-task-${pt.id}`,
        level: 'info',
        title: `Tugas Kolaborasi: ${pt.title}`,
        detail: pt.dueDate ? `Tenggat ${pt.dueDate} · Status: ${pt.status.replace(/_/g, ' ')}` : `Status: ${pt.status.replace(/_/g, ' ')}`,
        createdAt: pt.updatedAt,
      });
    }
    for (const vh of verificationHistory.slice(0, 3)) {
      partnerNotifications.push({
        id: `pn-vh-${vh.id}`,
        level: vh.toStatus === 'disetujui' || vh.toStatus === 'aktif' ? 'success' : 'info',
        title: `Pembaruan Verifikasi: ${vh.toStatus.replace(/_/g, ' ')}`,
        detail: vh.note || vh.action,
        createdAt: vh.createdAt,
      });
    }

    const faqItems = [
      {
        q: 'Bagaimana alur verifikasi proposal kerja sama di SATU DPBI?',
        a: 'Proposal yang dikirim melalui Dashboard Mitra berstatus Diajukan -> Verifikasi Sekretariat -> Ditinjau Pengurus -> Disetujui / Aktif dengan penerbitan dokumen MoU/PKS resmi.',
      },
      {
        q: 'Bagaimana jika dokumen legalitas mendekati masa kedaluwarsa?',
        a: 'Sistem scheduler mengirimkan pengingat otomatis H-30 dan H-7 sebelum masa berlaku berakhir. Unggah pembaruan dokumen berversi baru pada tab Dokumen & Legalitas.',
      },
      {
        q: 'Siapa yang dapat melihat pesan dan dokumen organisasi kami?',
        a: 'Semua data proposal, dokumen legalitas, tugas, dan evaluasi bersifat terisolasi ketat per organisasi mitra dan hanya dapat diakses akun mitra Anda serta Sekretariat Nasional DPBI.',
      },
    ];

    res.json({
      partner,
      summary: {
        totalProposals: proposals.length,
        inProcess: reviewCount,
        needsRevision: revisionCount,
        activeCooperations: activeCount,
        expiringSoon: expiringSoonCount,
        completedOrEnded: completedCount,
        pendingChecklistCount: missingChecklist.length,
        pendingTasksCount: partnerTasks.filter((t) => t.status !== 'selesai').length,
        evaluationsCount: partnerEvaluations.length,
      },
      missingChecklist,
      proposals,
      sharedPrograms,
      partnerTasks,
      partnerEvaluations,
      partnerNotifications,
      recentMessages,
      upcomingMeetings,
      mouDocuments,
      verificationHistory,
      faqItems,
    });
  });

  app.patch('/api/partner/tasks/:id/status', requirePartnerAuth, (req: PartnerRequest, res: Response) => {
    const db = getDb();
    const partner = req.partnerAccount!;
    const id = String(req.params.id);
    const existing = db
      .prepare('SELECT * FROM partner_tasks WHERE id = ? AND partner_account_id = ? LIMIT 1')
      .get(id, partner.id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Tugas mitra tidak ditemukan atau bukan milik organisasi Anda.', code: 404 });
      return;
    }
    const status = ['belum_dimulai', 'dikerjakan', 'selesai'].includes(String(req.body?.status))
      ? String(req.body.status)
      : 'dikerjakan';
    const completionNote = req.body?.completionNote !== undefined ? String(req.body.completionNote).trim() : String(existing.completion_note || '');
    const now = new Date().toISOString();
    db.prepare('UPDATE partner_tasks SET status = ?, completion_note = ?, updated_at = ? WHERE id = ?').run(
      status,
      completionNote,
      now,
      id
    );
    res.json({ ok: true, id, status, completionNote, updatedAt: now });
  });

  app.get('/api/partner/sessions', requirePartnerAuth, (req: PartnerRequest, res: Response) => {
    const db = getDb();
    const rows = db
      .prepare(
        `SELECT id, ip_address, user_agent, expires_at, revoked_at, created_at
         FROM partner_sessions
         WHERE partner_account_id = ? AND revoked_at IS NULL AND expires_at > ?
         ORDER BY created_at DESC LIMIT 20`
      )
      .all(req.partnerAccount!.id, new Date().toISOString()) as Record<string, unknown>[];
    res.json({
      sessions: rows.map((s) => ({
        id: String(s.id),
        isCurrent: String(s.id) === req.partnerSessionId,
        ipAddress: String(s.ip_address || '-'),
        userAgent: String(s.user_agent || 'Perangkat Tidak Dikenal'),
        expiresAt: String(s.expires_at),
        createdAt: String(s.created_at),
      })),
    });
  });

  app.delete('/api/partner/sessions/:sessionId', requirePartnerAuth, (req: PartnerRequest, res: Response) => {
    const db = getDb();
    const targetId = String(req.params.sessionId);
    if (targetId === req.partnerSessionId) {
      res.status(400).json({ error: 'Gunakan tombol Keluar untuk mengakhiri sesi perangkat saat ini.' });
      return;
    }
    const info = db
      .prepare('UPDATE partner_sessions SET revoked_at = ? WHERE id = ? AND partner_account_id = ? AND revoked_at IS NULL')
      .run(new Date().toISOString(), targetId, req.partnerAccount!.id);
    if (!info.changes) {
      res.status(404).json({ error: 'Sesi tidak ditemukan atau sudah berakhir.' });
      return;
    }
    res.json({ ok: true });
  });

  app.post('/api/partner/sessions/revoke-others', requirePartnerAuth, (req: PartnerRequest, res: Response) => {
    const db = getDb();
    const info = db
      .prepare('UPDATE partner_sessions SET revoked_at = ? WHERE partner_account_id = ? AND id != ? AND revoked_at IS NULL')
      .run(new Date().toISOString(), req.partnerAccount!.id, req.partnerSessionId || '');
    res.json({ ok: true, revokedCount: Number(info.changes || 0) });
  });

  app.post('/api/partner/change-password', requirePartnerAuth, (req: PartnerRequest, res: Response) => {
    const partner = req.partnerAccount!;
    const currentPassword = String(req.body?.currentPassword || '');
    const newPassword = String(req.body?.newPassword || '');
    if (!currentPassword || newPassword.length < 8) {
      res.status(422).json({ error: 'Kata sandi saat ini wajib diisi dan kata sandi baru minimal 8 karakter.' });
      return;
    }
    const db = getDb();
    const row = db
      .prepare('SELECT id, password_hash FROM partner_accounts WHERE id = ? LIMIT 1')
      .get(partner.id) as { id: string; password_hash: string } | undefined;
    if (!row || !verifyPassword(currentPassword, row.password_hash)) {
      res.status(401).json({ error: 'Kata sandi saat ini tidak sesuai.' });
      return;
    }
    const now = new Date().toISOString();
    db.prepare('UPDATE partner_accounts SET password_hash = ?, updated_at = ? WHERE id = ?').run(
      hashPassword(newPassword),
      now,
      partner.id
    );
    db.prepare('UPDATE partner_sessions SET revoked_at = ? WHERE partner_account_id = ? AND id != ? AND revoked_at IS NULL').run(
      now,
      partner.id,
      req.partnerSessionId || ''
    );
    res.json({ ok: true, message: 'Kata sandi Portal Mitra berhasil diperbarui dan sesi perangkat lain dicabut.' });
  });

  app.post(
    '/api/partner/extract-pdf',
    requirePartnerAuth,
    partnerUpload.single('file'),
    async (req: PartnerRequest, res: Response) => {
      if (!req.file?.buffer) {
        res.status(422).json({ error: 'Pilih berkas PDF untuk diekstrak.' });
        return;
      }
      const magic = inspectFileMagicBytes(req.file.buffer, req.file.mimetype, req.file.originalname, { allowOfficeDocs: false });
      if (!magic.valid || magic.detectedMime !== 'application/pdf') {
        res.status(400).json({ error: magic.reason || 'Berkas harus berupa PDF yang valid.' });
        return;
      }
      const extracted = await extractPdfStructuredData(req.file.buffer);
      res.json({ ok: extracted.validPdf, fileName: req.file.originalname, extracted });
    }
  );

  app.get('/api/partner/profile', requirePartnerAuth, (req: PartnerRequest, res: Response) => {
    res.json({ partner: req.partnerAccount });
  });

  app.patch('/api/partner/profile', requirePartnerAuth, (req: PartnerRequest, res: Response) => {
    const db = getDb();
    const partner = req.partnerAccount!;
    const b = req.body ?? {};
    const now = new Date().toISOString();
    db.prepare(
      `UPDATE partner_accounts
       SET organization_name = COALESCE(?, organization_name),
           short_name = COALESCE(?, short_name),
           organization_type = COALESCE(?, organization_type),
           sector = COALESCE(?, sector),
           province_code = COALESCE(?, province_code),
           regency = COALESCE(?, regency),
           institution_phone = COALESCE(?, institution_phone),
           pic_name = COALESCE(?, pic_name),
           pic_title = COALESCE(?, pic_title),
           pic_phone = COALESCE(?, pic_phone),
           pic_relationship = COALESCE(?, pic_relationship),
           website = COALESCE(?, website),
           address = COALESCE(?, address),
           cooperation_focus = COALESCE(?, cooperation_focus),
           organization_profile = COALESCE(?, organization_profile),
           consent_public_portfolio = COALESCE(?, consent_public_portfolio),
           updated_at = ?
       WHERE id = ?`
    ).run(
      b.organizationName !== undefined ? String(b.organizationName).trim() : null,
      b.shortName !== undefined ? String(b.shortName).trim() : null,
      b.organizationType !== undefined ? String(b.organizationType).trim() : null,
      b.sector !== undefined ? String(b.sector).trim() : null,
      b.provinceCode !== undefined ? (b.provinceCode ? String(b.provinceCode).trim() : null) : null,
      b.regency !== undefined ? String(b.regency).trim() : null,
      b.institutionPhone !== undefined ? String(b.institutionPhone).trim() : null,
      b.picName !== undefined ? String(b.picName).trim() : null,
      b.picTitle !== undefined ? String(b.picTitle).trim() : null,
      b.picPhone !== undefined ? String(b.picPhone).trim() : null,
      b.picRelationship !== undefined ? String(b.picRelationship).trim() : null,
      b.website !== undefined ? String(b.website).trim() : null,
      b.address !== undefined ? String(b.address).trim() : null,
      b.cooperationFocus !== undefined ? String(b.cooperationFocus).trim() : null,
      b.organizationProfile !== undefined ? String(b.organizationProfile).trim() : null,
      b.consentPublicPortfolio !== undefined ? (b.consentPublicPortfolio ? 1 : 0) : null,
      now,
      partner.id
    );
    const updated = db.prepare('SELECT * FROM partner_accounts WHERE id = ?').get(partner.id) as Record<string, unknown>;
    res.json({ ok: true, partner: hydratePartnerAccount(updated) });
  });

  app.get('/api/partner/documents', requirePartnerAuth, (req: PartnerRequest, res: Response) => {
    const db = getDb();
    const todayStr = new Date().toISOString().slice(0, 10);
    const soonStr = new Date(Date.now() + 30 * 86400_000).toISOString().slice(0, 10);
    const rows = db
      .prepare('SELECT * FROM partner_documents WHERE partner_account_id = ? ORDER BY updated_at DESC')
      .all(req.partnerAccount!.id) as Record<string, unknown>[];
    res.json({
      documents: rows.map((d) => {
        const exp = d.expires_at ? String(d.expires_at) : null;
        return {
          id: String(d.id),
          partnerAccountId: String(d.partner_account_id),
          docType: String(d.doc_type),
          title: String(d.title || d.doc_type),
          fileId: String(d.file_id),
          fileName: String(d.file_name),
          mimeType: String(d.mime_type || ''),
          expiresAt: exp,
          isExpired: Boolean(exp && exp < todayStr),
          isExpiringSoon: Boolean(exp && exp >= todayStr && exp <= soonStr),
          reviewStatus: String(d.review_status || 'menunggu'),
          reviewNote: String(d.review_note || ''),
          versionNumber: Number(d.version_number || 1),
          uploadedAt: String(d.uploaded_at),
          updatedAt: String(d.updated_at),
        };
      }),
    });
  });

  app.post('/api/partner/documents', requirePartnerAuth, async (req: PartnerRequest, res: Response) => {
    const partner = req.partnerAccount!;
    const db = getDb();
    const b = req.body ?? {};
    const fileId = String(b.fileId || '').trim();
    const docType = String(b.docType || 'pendukung_kerjasama').trim();
    const title = String(b.title || docType).trim();
    const expiresAt = b.expiresAt ? String(b.expiresAt).slice(0, 10) : null;
    if (!fileId) {
      res.status(422).json({ error: 'Berkas dokumen wajib diunggah terlebih dahulu.', code: 422 });
      return;
    }
    const sf = db.prepare('SELECT id, original_name, mime_type FROM stored_files WHERE id = ? LIMIT 1').get(fileId) as
      | { id: string; original_name: string; mime_type: string }
      | undefined;
    if (!sf) {
      res.status(404).json({ error: 'Berkas tidak ditemukan di penyimpanan aman.', code: 404 });
      return;
    }
    const maxRow = db
      .prepare('SELECT COALESCE(MAX(version_number), 0) AS m FROM partner_documents WHERE partner_account_id = ? AND doc_type = ?')
      .get(partner.id, docType) as { m: number };
    const nextVersion = Number(maxRow?.m ?? 0) + 1;
    const now = new Date().toISOString();
    const id = `pdoc-${crypto.randomUUID().slice(0, 10)}`;
    db.prepare(
      `INSERT INTO partner_documents
       (id, partner_account_id, doc_type, title, file_id, file_name, mime_type, expires_at, review_status, review_note, version_number, uploaded_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'menunggu', '', ?, ?, ?)`
    ).run(id, partner.id, docType, title, sf.id, sf.original_name, sf.mime_type, expiresAt, nextVersion, now, now);

    if (docType === 'legalitas_institusi' || docType === 'legal_doc') {
      db.prepare('UPDATE partner_accounts SET legal_doc_file_id = ?, updated_at = ? WHERE id = ?').run(sf.id, now, partner.id);
    } else if (docType === 'identitas_pic') {
      db.prepare('UPDATE partner_accounts SET pic_id_file_id = ?, updated_at = ? WHERE id = ?').run(sf.id, now, partner.id);
    }

    await sendTransactionalEmail(db, {
      templateCode: 'konfirmasi_kemitraan',
      toEmail: partner.email,
      toName: partner.picName,
      referenceCode: partner.registrationCode || partner.id.toUpperCase(),
      namaProgram: `Pembaruan Dokumen: ${title} (v${nextVersion})`,
      tautan: `${appUrl}/mitra/dashboard`,
      fallbackSubject: `[SATU DPBI] Dokumen Mitra Diperbarui — ${title}`,
      fallbackBody: `Yth. ${partner.picName} (${partner.organizationName}),\n\nDokumen "${title}" versi v${nextVersion} berhasil diperbarui ke Portal Mitra SATU DPBI${expiresAt ? ` (Berlaku hingga ${expiresAt})` : ''}.`,
    });

    res.status(201).json({ ok: true, id, versionNumber: nextVersion });
  });

  app.post('/api/partner/upload-asset', requirePartnerAuth, partnerUpload.single('file'), (req: PartnerRequest, res: Response) => {
    const partner = req.partnerAccount!;
    const kind = String(req.body?.assetKind || 'legal_doc');
    if (!['logo', 'legal_doc', 'proposal_doc', 'identitas_pic', 'surat_tugas', 'pendukung_kerjasama'].includes(kind)) {
      res.status(422).json({ error: 'Jenis berkas tidak dikenal (gunakan logo, legal_doc, identitas_pic, atau proposal_doc).' });
      return;
    }
    if (!req.file) {
      res.status(422).json({ error: 'Pilih berkas untuk diunggah.' });
      return;
    }
    const db = getDb();
    try {
      const saved = persistUploadedFile(db, req.file, `partner_${kind}`, partner.id, {
        allowImagesOnly: kind === 'logo',
        allowOfficeDocs: kind !== 'logo',
        maxBytes: 10 * 1024 * 1024,
      });
      const now = new Date().toISOString();
      if (kind === 'logo') {
        db.prepare('UPDATE partner_accounts SET logo_file_id = ?, updated_at = ? WHERE id = ?').run(saved.fileId, now, partner.id);
      } else if (kind === 'legal_doc') {
        db.prepare('UPDATE partner_accounts SET legal_doc_file_id = ?, updated_at = ? WHERE id = ?').run(saved.fileId, now, partner.id);
      } else if (kind === 'identitas_pic') {
        db.prepare('UPDATE partner_accounts SET pic_id_file_id = ?, updated_at = ? WHERE id = ?').run(saved.fileId, now, partner.id);
      }
      res.status(201).json({ ok: true, ...saved });
    } catch (err) {
      res.status(422).json({ error: err instanceof Error ? err.message : 'Gagal mengunggah berkas mitra.' });
    }
  });

  app.get('/api/partner/files/:fileId', requirePartnerAuth, (req: PartnerRequest, res: Response) => {
    const db = getDb();
    const partner = req.partnerAccount!;
    const fileId = String(req.params.fileId);
    const ownProfileFile = partner.logoFileId === fileId || partner.legalDocFileId === fileId || partner.picIdFileId === fileId;
    const ownPartnerDoc = db
      .prepare('SELECT 1 FROM partner_documents WHERE partner_account_id = ? AND file_id = ? LIMIT 1')
      .get(partner.id, fileId);
    const ownProposalFile = db
      .prepare(
        `SELECT 1 FROM partner_proposals
         WHERE partner_account_id = ? AND (attachment_file_id = ? OR mou_file_id = ?) LIMIT 1`
      )
      .get(partner.id, fileId, fileId);
    const ownMessageFile = db
      .prepare(
        `SELECT 1 FROM partner_messages pm
         JOIN partner_proposals pp ON pp.id = pm.proposal_id
         WHERE pp.partner_account_id = ? AND pm.attachment_file_id = ? LIMIT 1`
      )
      .get(partner.id, fileId);
    const ownUploaded = db
      .prepare('SELECT 1 FROM stored_files WHERE id = ? AND uploaded_by = ? LIMIT 1')
      .get(fileId, partner.id);

    if (!ownProfileFile && !ownPartnerDoc && !ownProposalFile && !ownMessageFile && !ownUploaded) {
      res.status(403).json({ error: 'Anda tidak memiliki akses ke berkas organisasi lain.', code: 403 });
      return;
    }
    if (!streamStoredFile(res, db, fileId, req.query.download === '1')) {
      res.status(404).json({ error: 'Berkas tidak ditemukan.' });
    }
  });

  // ==================== 3. PARTNER COOPERATION PROPOSALS & REPORTING ====================
  app.get('/api/partner/proposals', requirePartnerAuth, (req: PartnerRequest, res: Response) => {
    const db = getDb();
    const rows = db
      .prepare('SELECT * FROM partner_proposals WHERE partner_account_id = ? ORDER BY updated_at DESC')
      .all(req.partnerAccount!.id) as Record<string, unknown>[];
    res.json({ proposals: rows.map(serializePartnerProposalForPortal) });
  });

  app.post('/api/partner/proposals', requirePartnerAuth, async (req: PartnerRequest, res: Response) => {
    const partner = req.partnerAccount!;
    const b = req.body ?? {};
    const title = String(b.title || '').trim();
    const summary = String(b.summary || '').trim();
    const partnershipType = String(b.partnershipType || b.sector || partner.cooperationFocus || 'Pendidikan & Kebudayaan').trim();
    const provinceCode = b.provinceCode ? String(b.provinceCode) : null;
    const asDraft = b.asDraft === true || b.status === 'draf';
    const attachmentFileId = b.attachmentFileId ? String(b.attachmentFileId) : null;
    const attachmentFileName = b.attachmentFileName ? String(b.attachmentFileName) : null;

    if (title.length < 5 || summary.length < 15) {
      res.status(422).json({ error: 'Judul pengajuan minimal 5 karakter dan ringkasan kerja sama minimal 15 karakter.', code: 422 });
      return;
    }

    const db = getDb();
    const id = `pp-${crypto.randomUUID().slice(0, 10)}`;
    const trackingCode = `DPBI-MTR-${new Date().getFullYear()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    const accessToken = crypto.randomBytes(12).toString('hex');
    const now = new Date().toISOString();
    const initialStatus = asDraft ? 'draf' : 'diajukan';

    db.prepare(
      `INSERT INTO partner_proposals
       (id, reference_code, org_name, contact_name, contact_email, contact_phone, sector, province_code, title, summary,
        attachment_file_id, attachment_file_name, status, partner_status, collaboration_progress, public_milestone_note,
        access_token_hash, partner_account_id, milestones_json, meeting_notes_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?, '[]', '[]', ?, ?)`
    ).run(
      id,
      trackingCode,
      partner.organizationName,
      partner.picName,
      partner.email,
      partner.picPhone,
      partnershipType,
      provinceCode,
      title,
      summary,
      attachmentFileId,
      attachmentFileName,
      initialStatus,
      initialStatus,
      asDraft ? 'Tersimpan sebagai draf di Dashboard Mitra.' : 'Proposal kerja sama diterima dari Portal Mitra.',
      sha256(accessToken),
      partner.id,
      now,
      now
    );

    if (!asDraft) {
      const staff = db
        .prepare("SELECT id FROM users WHERE role IN ('super_admin', 'sekretariat_nasional', 'pengurus_nasional') AND account_status = 'aktif'")
        .all() as { id: string }[];
      for (const s of staff) {
        createNotificationIdempotent(db, {
          userId: s.id,
          title: 'Proposal Kemitraan Baru',
          message: `${partner.organizationName} mengajukan proposal "${title}" (${trackingCode}).`,
          category: 'kemitraan',
          targetPath: '/mitra-kelola',
          eventKey: `partner-prop:${id}`,
        });
      }

      await sendTransactionalEmail(db, {
        templateCode: 'konfirmasi_kemitraan',
        toEmail: partner.email,
        toName: partner.picName,
        referenceCode: trackingCode,
        namaProgram: title,
        tautan: `${appUrl}/mitra/dashboard`,
        fallbackSubject: `[SATU DPBI] Pengajuan Kerja Sama Diterima — ${trackingCode}`,
        fallbackBody: `Yth. ${partner.picName} (${partner.organizationName}),\n\nProposal kerja sama "${title}" (${trackingCode}) telah berhasil diajukan dan sedang menunggu verifikasi Sekretariat Nasional DPBI.\n\nPantau progres dan komunikasi langsung melalui Dashboard Mitra:\n${appUrl}/mitra/dashboard`,
      });
    }

    const row = db.prepare('SELECT * FROM partner_proposals WHERE id = ?').get(id) as Record<string, unknown>;
    res.status(201).json({ ok: true, proposal: serializePartnerProposalForPortal(row) });
  });

  app.get('/api/partner/proposals/:id', requirePartnerAuth, (req: PartnerRequest, res: Response) => {
    const db = getDb();
    const row = db
      .prepare('SELECT * FROM partner_proposals WHERE id = ? AND partner_account_id = ? LIMIT 1')
      .get(String(req.params.id), req.partnerAccount!.id) as Record<string, unknown> | undefined;
    if (!row) {
      res.status(404).json({ error: 'Pengajuan kemitraan tidak ditemukan atau bukan milik organisasi Anda.', code: 404 });
      return;
    }
    const messages = (db
      .prepare('SELECT * FROM partner_messages WHERE proposal_id = ? ORDER BY created_at ASC')
      .all(String(row.id)) as Record<string, unknown>[]).map((m) => ({
      id: String(m.id),
      senderType: String(m.sender_type),
      senderName: String(m.sender_name),
      message: String(m.message),
      attachmentFileId: m.attachment_file_id ? String(m.attachment_file_id) : null,
      attachmentFileName: m.attachment_file_name ? String(m.attachment_file_name) : null,
      createdAt: String(m.created_at),
    }));
    res.json({ proposal: serializePartnerProposalForPortal(row), messages });
  });

  app.patch('/api/partner/proposals/:id', requirePartnerAuth, async (req: PartnerRequest, res: Response) => {
    const db = getDb();
    const partner = req.partnerAccount!;
    const id = String(req.params.id);
    const existing = db
      .prepare('SELECT * FROM partner_proposals WHERE id = ? AND partner_account_id = ? LIMIT 1')
      .get(id, partner.id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Pengajuan kemitraan tidak ditemukan.', code: 404 });
      return;
    }

    const curStatus = String(existing.status || 'diajukan');
    const b = req.body ?? {};
    if (b.status && !['draf', 'diajukan'].includes(String(b.status))) {
      res.status(403).json({ error: 'Mitra eksternal tidak dapat menetapkan status persetujuan internal.', code: 403 });
      return;
    }
    if (!['draf', 'revisi', 'perlu_revisi', 'aktif', 'disetujui'].includes(curStatus)) {
      res.status(409).json({ error: `Proposal berstatus '${curStatus}' sedang ditinjau internal dan tidak dapat diubah langsung.`, code: 409 });
      return;
    }

    const canEditContent = ['draf', 'revisi', 'perlu_revisi'].includes(curStatus);
    const nextStatus = canEditContent && b.submit === true ? 'diajukan' : canEditContent && b.status ? String(b.status) : curStatus;
    const now = new Date().toISOString();

    db.prepare(
      `UPDATE partner_proposals
       SET title = COALESCE(?, title),
           summary = COALESCE(?, summary),
           attachment_file_id = COALESCE(?, attachment_file_id),
           attachment_file_name = COALESCE(?, attachment_file_name),
           outcome_report = COALESCE(?, outcome_report),
           status = ?,
           updated_at = ?
       WHERE id = ?`
    ).run(
      canEditContent && b.title !== undefined ? String(b.title).trim() : null,
      canEditContent && b.summary !== undefined ? String(b.summary).trim() : null,
      b.attachmentFileId !== undefined ? String(b.attachmentFileId) : null,
      b.attachmentFileName !== undefined ? String(b.attachmentFileName) : null,
      b.outcomeReport !== undefined ? String(b.outcomeReport).trim() : null,
      nextStatus,
      now,
      id
    );

    if (canEditContent && nextStatus === 'diajukan' && curStatus !== 'diajukan') {
      db.prepare(
        `INSERT INTO partner_messages (id, proposal_id, sender_type, sender_name, message, created_at)
         VALUES (?, ?, 'mitra', ?, ?, ?)`
      ).run(`pm-${crypto.randomUUID().slice(0, 8)}`, id, `${partner.picName} (${partner.organizationName})`, 'Mengirim ulang perbaikan proposal kerja sama.', now);
    }

    const updated = db.prepare('SELECT * FROM partner_proposals WHERE id = ?').get(id) as Record<string, unknown>;
    res.json({ ok: true, proposal: serializePartnerProposalForPortal(updated) });
  });

  app.post('/api/partner/proposals/:id/messages', requirePartnerAuth, (req: PartnerRequest, res: Response) => {
    const db = getDb();
    const partner = req.partnerAccount!;
    const id = String(req.params.id);
    const existing = db
      .prepare('SELECT id FROM partner_proposals WHERE id = ? AND partner_account_id = ? LIMIT 1')
      .get(id, partner.id);
    if (!existing) {
      res.status(404).json({ error: 'Pengajuan kemitraan tidak ditemukan.', code: 404 });
      return;
    }
    const message = String(req.body?.message || '').trim();
    if (message.length < 3) {
      res.status(422).json({ error: 'Pesan minimal 3 karakter.' });
      return;
    }
    const now = new Date().toISOString();
    const msgId = `pm-${crypto.randomUUID().slice(0, 8)}`;
    db.prepare(
      `INSERT INTO partner_messages (id, proposal_id, sender_type, sender_name, message, attachment_file_id, attachment_file_name, created_at)
       VALUES (?, ?, 'mitra', ?, ?, ?, ?, ?)`
    ).run(
      msgId,
      id,
      `${partner.picName} (${partner.organizationName})`,
      message,
      req.body?.attachmentFileId ? String(req.body.attachmentFileId) : null,
      req.body?.attachmentFileName ? String(req.body.attachmentFileName) : null,
      now
    );
    db.prepare('UPDATE partner_proposals SET updated_at = ? WHERE id = ?').run(now, id);
    res.status(201).json({ ok: true, id: msgId });
  });

  app.post('/api/partner/proposals/:id/report', requirePartnerAuth, (req: PartnerRequest, res: Response) => {
    const db = getDb();
    const partner = req.partnerAccount!;
    const id = String(req.params.id);
    const existing = db
      .prepare('SELECT * FROM partner_proposals WHERE id = ? AND partner_account_id = ? LIMIT 1')
      .get(id, partner.id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Pengajuan kemitraan tidak ditemukan.', code: 404 });
      return;
    }
    const outcomeReport = String(req.body?.outcomeReport || '').trim();
    if (outcomeReport.length < 15) {
      res.status(422).json({ error: 'Laporan realisasi kerja sama minimal 15 karakter.' });
      return;
    }
    const milestones = Array.isArray(req.body?.milestones)
      ? req.body.milestones
      : parseJsonSafe<unknown[]>(existing.milestones_json, []);
    const now = new Date().toISOString();
    db.prepare(
      `UPDATE partner_proposals
       SET outcome_report = ?, milestones_json = ?, updated_at = ?
       WHERE id = ?`
    ).run(outcomeReport, JSON.stringify(milestones), now, id);
    res.json({ ok: true });
  });

  // ==================== 4. INTERNAL GOVERNANCE (/api/v49/partners*) ====================
  app.get('/api/v49/partners', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!['super_admin', 'wakil_super_admin', 'sekretariat_nasional', 'pengurus_nasional', 'penanggung_jawab'].includes(user.role)) {
      res.status(403).json({ error: 'Akses pengelolaan mitra hanya untuk pengurus/sekretariat nasional.', code: 403 });
      return;
    }
    const db = getDb();
    const accounts = (db.prepare('SELECT * FROM partner_accounts ORDER BY created_at DESC LIMIT 200').all() as Record<string, unknown>[]).map(
      hydratePartnerAccount
    );
    const proposals = (db.prepare('SELECT * FROM partner_proposals ORDER BY updated_at DESC LIMIT 200').all() as Record<string, unknown>[]).map(
      serializePartnerProposalForPortal
    );
    res.json({ accounts, partners: proposals });
  });

  app.get('/api/v49/partners/files/:fileId', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!['super_admin', 'wakil_super_admin', 'sekretariat_nasional', 'pengurus_nasional', 'penanggung_jawab'].includes(user.role)) {
      res.status(403).json({ error: 'Akses ditolak.', code: 403 });
      return;
    }
    const db = getDb();
    if (!streamStoredFile(res, db, String(req.params.fileId), req.query.download === '1')) {
      res.status(404).json({ error: 'Berkas mitra tidak ditemukan.' });
    }
  });

  app.post('/api/v49/partners/:id/verify-org', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!['super_admin', 'wakil_super_admin', 'sekretariat_nasional'].includes(user.role)) {
      res.status(403).json({ error: 'Hanya Super Admin atau Sekretariat Nasional yang dapat memverifikasi akun organisasi mitra.', code: 403 });
      return;
    }
    const db = getDb();
    const accountId = String(req.params.id);
    const account = db.prepare('SELECT * FROM partner_accounts WHERE id = ? LIMIT 1').get(accountId) as Record<string, unknown> | undefined;
    if (!account) {
      res.status(404).json({ error: 'Akun organisasi mitra tidak ditemukan.', code: 404 });
      return;
    }
    const rawRequested = String(req.body?.verificationStatus || req.body?.status || 'terverifikasi');
    const verificationStatus = ['terverifikasi', 'disetujui', 'perlu_lengkapi', 'perlu_perbaikan', 'ditolak', 'menunggu', 'menunggu_verifikasi'].includes(rawRequested)
      ? rawRequested
      : 'terverifikasi';
    const verificationNote = String(req.body?.verificationNote || req.body?.note || '').trim();
    const now = new Date().toISOString();
    const nextAccStatus = ['terverifikasi', 'disetujui'].includes(verificationStatus)
      ? 'aktif'
      : ['perlu_lengkapi', 'perlu_perbaikan'].includes(verificationStatus)
      ? 'perlu_perbaikan'
      : verificationStatus === 'ditolak'
      ? 'ditolak'
      : String(account.status || 'aktif');

    db.prepare(
      'UPDATE partner_accounts SET status = ?, verification_status = ?, verification_note = ?, verified_by = ?, verified_at = ?, updated_at = ? WHERE id = ?'
    ).run(
      nextAccStatus,
      verificationStatus,
      verificationNote,
      ['terverifikasi', 'disetujui'].includes(verificationStatus) ? user.fullName : (account.verified_by ? String(account.verified_by) : null),
      ['terverifikasi', 'disetujui'].includes(verificationStatus) ? now : (account.verified_at ? String(account.verified_at) : null),
      now,
      accountId
    );

    db.prepare(
      `INSERT INTO partner_verification_history
       (id, partner_account_id, from_status, to_status, action, note, actor_user_id, actor_name, created_at)
       VALUES (?, ?, ?, ?, 'verifikasi_akun', ?, ?, ?, ?)`
    ).run(
      `pvh-${crypto.randomUUID().slice(0, 10)}`,
      accountId,
      String(account.verification_status || 'menunggu'),
      verificationStatus,
      verificationNote || `Status diperbarui ke ${verificationStatus}`,
      user.id,
      user.fullName,
      now
    );

    await sendTransactionalEmail(db, {
      templateCode: 'konfirmasi_kemitraan',
      toEmail: String(account.email),
      toName: String(account.pic_name),
      referenceCode: String(account.registration_code || accountId.toUpperCase()),
      namaProgram: `Verifikasi Institusi: ${String(account.organization_name)}`,
      tautan: `${appUrl}/mitra/dashboard`,
      fallbackSubject: `[SATU DPBI] Status Verifikasi Organisasi Mitra: ${verificationStatus.toUpperCase()}`,
      fallbackBody: `Yth. ${String(account.pic_name)} (${String(account.organization_name)}),\n\nStatus verifikasi akun organisasi mitra Anda diperbarui menjadi ${verificationStatus.toUpperCase()}.\n\nCatatan: ${verificationNote || 'Tidak ada catatan tambahan.'}`,
      actorId: user.id,
      actorName: user.fullName,
    });

    writeAuditLog(db, user, 'VERIFY_PARTNER_ORGANIZATION', 'partner_accounts', accountId, 'berhasil', verificationStatus);
    res.json({ ok: true, status: nextAccStatus, verificationStatus, verificationNote });
  });

  app.post('/api/v49/partners/:id/verify-action', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!['super_admin', 'wakil_super_admin', 'sekretariat_nasional'].includes(user.role)) {
      res.status(403).json({ error: 'Hanya Super Admin atau Sekretariat Nasional yang dapat mengambil keputusan verifikasi mitra.', code: 403 });
      return;
    }
    const db = getDb();
    const accountId = String(req.params.id);
    const account = db.prepare('SELECT * FROM partner_accounts WHERE id = ? LIMIT 1').get(accountId) as Record<string, unknown> | undefined;
    if (!account) {
      res.status(404).json({ error: 'Akun organisasi mitra tidak ditemukan.', code: 404 });
      return;
    }
    const action = String(req.body?.action || '').trim();
    const note = String(req.body?.note || '').trim();
    if (!['tinjau', 'perlu_perbaikan', 'setujui', 'tolak', 'tangguhkan', 'cabut', 'aktifkan_kembali'].includes(action)) {
      res.status(422).json({ error: 'Aksi verifikasi mitra tidak valid.', code: 422 });
      return;
    }
    if (['perlu_perbaikan', 'tolak', 'tangguhkan', 'cabut'].includes(action) && note.length < 5) {
      res.status(422).json({ error: 'Catatan alasan resmi minimal 5 karakter wajib diisi untuk tindakan ini.', code: 422 });
      return;
    }

    const now = new Date().toISOString();
    const fromStatus = String(account.status || 'menunggu_verifikasi');
    let nextStatus = fromStatus;
    let nextVerificationStatus = String(account.verification_status || 'menunggu_verifikasi');
    let suspendedReason = String(account.suspended_reason || '');
    let revokedReason = String(account.revoked_reason || '');
    let emailSubject = '';
    let emailBody = '';
    const orgName = String(account.organization_name);
    const picName = String(account.pic_name);
    const regCode = String(account.registration_code || accountId.toUpperCase());

    if (action === 'tinjau') {
      nextStatus = 'sedang_ditinjau';
      nextVerificationStatus = 'sedang_ditinjau';
      emailSubject = `[SATU DPBI] Pendaftaran Akun Mitra Sedang Ditinjau — ${regCode}`;
      emailBody = `Yth. ${picName} (${orgName}),\n\nPendaftaran akun mitra Anda (${regCode}) saat ini sedang dalam proses pemeriksaan administratif oleh Sekretariat Nasional DPBI.\nCatatan pemeriksa: ${note || 'Menunggu kelengkapan verifikasi.'}`;
    } else if (action === 'perlu_perbaikan') {
      nextStatus = 'perlu_perbaikan';
      nextVerificationStatus = 'perlu_perbaikan';
      emailSubject = `[SATU DPBI] Perlu Perbaikan Pendaftaran Akun Mitra — ${regCode}`;
      emailBody = `Yth. ${picName} (${orgName}),\n\nTim Sekretariat Nasional DPBI meminta perbaikan data atau dokumen untuk pendaftaran mitra Anda (${regCode}).\n\nCatatan Perbaikan:\n${note}\n\nSilakan perbaiki dan kirim ulang melalui halaman pendaftaran mitra:\n${appUrl}/mitra/daftar`;
    } else if (action === 'setujui') {
      nextStatus = 'aktif';
      nextVerificationStatus = 'disetujui';
      suspendedReason = '';
      emailSubject = `[SATU DPBI] Selamat! Akun Mitra Resmi Anda Telah Disetujui — ${regCode}`;
      emailBody = `Yth. ${picName} (${orgName}),\n\nSelamat! Akun mitra organisasi Anda (${regCode}) telah diverifikasi dan disetujui oleh Sekretariat Nasional DPBI.\n\nAnda kini dapat masuk ke Portal Mitra melalui ${appUrl}/login (pilih jalur Masuk sebagai Mitra Resmi) untuk mengajukan proposal dan mengelola dokumen kerja sama.`;
    } else if (action === 'tolak') {
      nextStatus = 'ditolak';
      nextVerificationStatus = 'ditolak';
      db.prepare('UPDATE partner_sessions SET revoked_at = ? WHERE partner_account_id = ? AND revoked_at IS NULL').run(now, accountId);
      emailSubject = `[SATU DPBI] Pemberitahuan Penolakan Pendaftaran Mitra — ${regCode}`;
      emailBody = `Yth. ${picName} (${orgName}),\n\nMohon maaf, pendaftaran akun mitra Anda (${regCode}) belum dapat kami setujui saat ini.\n\nAlasan:\n${note}`;
    } else if (action === 'tangguhkan') {
      nextStatus = 'ditangguhkan';
      nextVerificationStatus = 'ditangguhkan';
      suspendedReason = note;
      db.prepare('UPDATE partner_sessions SET revoked_at = ? WHERE partner_account_id = ? AND revoked_at IS NULL').run(now, accountId);
      emailSubject = `[SATU DPBI] Pemberitahuan Penangguhan Sementara Akun Mitra — ${regCode}`;
      emailBody = `Yth. ${picName} (${orgName}),\n\nAkun mitra organisasi Anda pada SATU DPBI ditangguhkan sementara.\n\nAlasan:\n${note}\n\nHubungi Sekretariat Nasional DPBI untuk klarifikasi lebih lanjut.`;
    } else if (action === 'cabut') {
      nextStatus = 'dicabut';
      nextVerificationStatus = 'dicabut';
      revokedReason = note;
      db.prepare('UPDATE partner_sessions SET revoked_at = ? WHERE partner_account_id = ? AND revoked_at IS NULL').run(now, accountId);
      emailSubject = `[SATU DPBI] Pencabutan Akses Akun Mitra Resmi — ${regCode}`;
      emailBody = `Yth. ${picName} (${orgName}),\n\nDengan pemberitahuan resmi ini, akses Portal Mitra untuk ${orgName} (${regCode}) dinyatakan dicabut.\n\nAlasan:\n${note}`;
    } else if (action === 'aktifkan_kembali') {
      nextStatus = 'aktif';
      nextVerificationStatus = 'disetujui';
      suspendedReason = '';
      revokedReason = '';
      emailSubject = `[SATU DPBI] Akun Mitra Diaktifkan Kembali — ${regCode}`;
      emailBody = `Yth. ${picName} (${orgName}),\n\nAkun mitra organisasi Anda (${regCode}) telah diaktifkan kembali oleh Sekretariat Nasional DPBI.\nCatatan: ${note || 'Akun aktif dan dapat digunakan kembali.'}`;
    }

    db.prepare(
      `UPDATE partner_accounts
       SET status = ?, verification_status = ?, verification_note = ?,
           suspended_reason = ?, revoked_reason = ?,
           verified_by = CASE WHEN ? IN ('setujui', 'aktifkan_kembali') THEN ? ELSE verified_by END,
           verified_at = CASE WHEN ? IN ('setujui', 'aktifkan_kembali') THEN ? ELSE verified_at END,
           updated_at = ?
       WHERE id = ?`
    ).run(
      nextStatus,
      nextVerificationStatus,
      note || String(account.verification_note || ''),
      suspendedReason,
      revokedReason,
      action,
      user.fullName,
      action,
      now,
      now,
      accountId
    );

    db.prepare(
      `INSERT INTO partner_verification_history
       (id, partner_account_id, from_status, to_status, action, note, actor_user_id, actor_name, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      `pvh-${crypto.randomUUID().slice(0, 10)}`,
      accountId,
      fromStatus,
      nextStatus,
      action,
      note || `Aksi ${action} dijalankan oleh ${user.fullName}.`,
      user.id,
      user.fullName,
      now
    );

    await sendTransactionalEmail(db, {
      templateCode: 'konfirmasi_kemitraan',
      toEmail: String(account.email),
      toName: picName,
      referenceCode: regCode,
      namaProgram: `${orgName} (${nextStatus.replace(/_/g, ' ').toUpperCase()})`,
      tautan: `${appUrl}/login`,
      fallbackSubject: emailSubject,
      fallbackBody: emailBody,
      actorId: user.id,
      actorName: user.fullName,
    });

    writeAuditLog(db, user, 'PARTNER_ACCOUNT_LIFECYCLE', 'partner_accounts', accountId, 'berhasil', `${action} -> ${nextStatus}`);
    const updated = db.prepare('SELECT * FROM partner_accounts WHERE id = ?').get(accountId) as Record<string, unknown>;
    res.json({ ok: true, partner: hydratePartnerAccount(updated) });
  });

  app.get('/api/v49/partners/:id/tasks', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!['super_admin', 'wakil_super_admin', 'sekretariat_nasional', 'pengurus_nasional', 'penanggung_jawab'].includes(user.role)) {
      res.status(403).json({ error: 'Akses ditolak.', code: 403 });
      return;
    }
    const db = getDb();
    const rows = db
      .prepare('SELECT * FROM partner_tasks WHERE partner_account_id = ? ORDER BY due_date ASC, created_at DESC')
      .all(String(req.params.id));
    res.json({ tasks: rows });
  });

  app.post('/api/v49/partners/:id/tasks', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!['super_admin', 'wakil_super_admin', 'sekretariat_nasional', 'pengurus_nasional'].includes(user.role)) {
      res.status(403).json({ error: 'Hanya admin/sekretariat yang dapat memberi tugas kepada mitra.', code: 403 });
      return;
    }
    const db = getDb();
    const accountId = String(req.params.id);
    const acc = db.prepare('SELECT id FROM partner_accounts WHERE id = ? LIMIT 1').get(accountId);
    if (!acc) {
      res.status(404).json({ error: 'Akun mitra tidak ditemukan.', code: 404 });
      return;
    }
    const b = req.body ?? {};
    const title = String(b.title || '').trim();
    if (title.length < 3) {
      res.status(422).json({ error: 'Judul tugas mitra minimal 3 karakter.' });
      return;
    }
    const id = `ptask-${crypto.randomUUID().slice(0, 10)}`;
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO partner_tasks (id, partner_account_id, proposal_id, title, description, due_date, priority, status, created_by_id, created_by_name, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'belum_dimulai', ?, ?, ?, ?)`
    ).run(
      id,
      accountId,
      b.proposalId ? String(b.proposalId) : null,
      title,
      String(b.description || ''),
      b.dueDate ? String(b.dueDate).slice(0, 10) : null,
      ['rendah', 'sedang', 'tinggi', 'mendesak'].includes(String(b.priority)) ? String(b.priority) : 'sedang',
      user.id,
      user.fullName,
      now,
      now
    );
    writeAuditLog(db, user, 'CREATE_PARTNER_TASK', 'partner_tasks', id, 'berhasil', title);
    res.status(201).json({ ok: true, id });
  });

  app.get('/api/v49/partners/:id/evaluations', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!['super_admin', 'wakil_super_admin', 'sekretariat_nasional', 'pengurus_nasional', 'penanggung_jawab'].includes(user.role)) {
      res.status(403).json({ error: 'Akses ditolak.', code: 403 });
      return;
    }
    const db = getDb();
    const rows = db
      .prepare('SELECT * FROM partner_evaluations WHERE partner_account_id = ? ORDER BY created_at DESC')
      .all(String(req.params.id));
    res.json({ evaluations: rows });
  });

  app.post('/api/v49/partners/:id/evaluations', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!['super_admin', 'wakil_super_admin', 'sekretariat_nasional', 'pengurus_nasional', 'penanggung_jawab'].includes(user.role)) {
      res.status(403).json({ error: 'Hanya penilai internal berwenang yang dapat mencatat evaluasi kemitraan.', code: 403 });
      return;
    }
    const db = getDb();
    const accountId = String(req.params.id);
    const acc = db.prepare('SELECT id FROM partner_accounts WHERE id = ? LIMIT 1').get(accountId);
    if (!acc) {
      res.status(404).json({ error: 'Akun mitra tidak ditemukan.', code: 404 });
      return;
    }
    const b = req.body ?? {};
    const clampScore = (v: unknown) => Math.max(1, Math.min(5, Math.round(Number(v) || 4)));
    const id = `peval-${crypto.randomUUID().slice(0, 10)}`;
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO partner_evaluations (id, partner_account_id, proposal_id, period_label, score_coordination, score_impact, score_compliance, summary, recommendations, evaluator_id, evaluator_name, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      accountId,
      b.proposalId ? String(b.proposalId) : null,
      String(b.periodLabel || 'Evaluasi Kerja Sama'),
      clampScore(b.scoreCoordination),
      clampScore(b.scoreImpact),
      clampScore(b.scoreCompliance),
      String(b.summary || ''),
      String(b.recommendations || ''),
      user.id,
      user.fullName,
      now
    );
    writeAuditLog(db, user, 'CREATE_PARTNER_EVALUATION', 'partner_evaluations', id, 'berhasil', String(b.periodLabel || 'Evaluasi Kerja Sama'));
    res.status(201).json({ ok: true, id });
  });

  app.get('/api/v49/partners/:id/history', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!['super_admin', 'wakil_super_admin', 'sekretariat_nasional', 'pengurus_nasional', 'penanggung_jawab'].includes(user.role)) {
      res.status(403).json({ error: 'Akses ditolak.', code: 403 });
      return;
    }
    const db = getDb();
    const accountId = String(req.params.id);
    const history = db
      .prepare('SELECT * FROM partner_verification_history WHERE partner_account_id = ? ORDER BY created_at DESC')
      .all(accountId) as Record<string, unknown>[];
    res.json({
      history: history.map((h) => ({
        id: String(h.id),
        fromStatus: h.from_status ? String(h.from_status) : null,
        toStatus: String(h.to_status),
        action: String(h.action),
        note: String(h.note || ''),
        actorName: String(h.actor_name),
        createdAt: String(h.created_at),
      })),
    });
  });

  app.get('/api/v49/partners/:partnerId/documents', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!['super_admin', 'wakil_super_admin', 'sekretariat_nasional', 'pengurus_nasional', 'penanggung_jawab'].includes(user.role)) {
      res.status(403).json({ error: 'Akses ditolak.', code: 403 });
      return;
    }
    const db = getDb();
    const todayStr = new Date().toISOString().slice(0, 10);
    const soonStr = new Date(Date.now() + 30 * 86400_000).toISOString().slice(0, 10);
    const rows = db
      .prepare('SELECT * FROM partner_documents WHERE partner_account_id = ? ORDER BY updated_at DESC')
      .all(String(req.params.partnerId)) as Record<string, unknown>[];
    res.json({
      documents: rows.map((d) => {
        const exp = d.expires_at ? String(d.expires_at) : null;
        return {
          id: String(d.id),
          docType: String(d.doc_type),
          title: String(d.title || d.doc_type),
          fileId: String(d.file_id),
          fileName: String(d.file_name),
          mimeType: String(d.mime_type || ''),
          expiresAt: exp,
          isExpired: Boolean(exp && exp < todayStr),
          isExpiringSoon: Boolean(exp && exp >= todayStr && exp <= soonStr),
          reviewStatus: String(d.review_status || 'menunggu'),
          reviewNote: String(d.review_note || ''),
          versionNumber: Number(d.version_number || 1),
          uploadedAt: String(d.uploaded_at),
          updatedAt: String(d.updated_at),
        };
      }),
    });
  });

  app.patch('/api/v49/partners/:partnerId/documents/:docId/review', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!['super_admin', 'wakil_super_admin', 'sekretariat_nasional'].includes(user.role)) {
      res.status(403).json({ error: 'Akses ditolak.', code: 403 });
      return;
    }
    const db = getDb();
    const partnerId = String(req.params.partnerId);
    const docId = String(req.params.docId);
    const doc = db
      .prepare('SELECT * FROM partner_documents WHERE id = ? AND partner_account_id = ? LIMIT 1')
      .get(docId, partnerId) as Record<string, unknown> | undefined;
    const acc = db.prepare('SELECT * FROM partner_accounts WHERE id = ? LIMIT 1').get(partnerId) as Record<string, unknown> | undefined;
    if (!doc || !acc) {
      res.status(404).json({ error: 'Dokumen atau akun mitra tidak ditemukan.', code: 404 });
      return;
    }
    const reviewStatus = ['disetujui', 'perlu_perbaikan', 'ditolak', 'menunggu'].includes(String(req.body?.reviewStatus))
      ? String(req.body.reviewStatus)
      : 'disetujui';
    const reviewNote = String(req.body?.reviewNote || '').trim();
    const now = new Date().toISOString();
    db.prepare('UPDATE partner_documents SET review_status = ?, review_note = ?, updated_at = ? WHERE id = ?').run(
      reviewStatus,
      reviewNote,
      now,
      docId
    );
    db.prepare(
      `INSERT INTO partner_verification_history
       (id, partner_account_id, from_status, to_status, action, note, actor_user_id, actor_name, created_at)
       VALUES (?, ?, ?, ?, 'review_dokumen', ?, ?, ?, ?)`
    ).run(
      `pvh-${crypto.randomUUID().slice(0, 10)}`,
      partnerId,
      String(doc.review_status || 'menunggu'),
      reviewStatus,
      `Dokumen "${String(doc.title)}" -> ${reviewStatus.toUpperCase()}${reviewNote ? `: ${reviewNote}` : ''}`,
      user.id,
      user.fullName,
      now
    );

    if (reviewStatus === 'perlu_perbaikan' || reviewStatus === 'ditolak') {
      await sendTransactionalEmail(db, {
        templateCode: 'konfirmasi_kemitraan',
        toEmail: String(acc.email),
        toName: String(acc.pic_name),
        referenceCode: String(acc.registration_code || partnerId.toUpperCase()),
        namaProgram: `Pemeriksaan Dokumen Mitra: ${String(doc.title)}`,
        tautan: `${appUrl}/mitra/dashboard`,
        fallbackSubject: `[SATU DPBI] Dokumen Mitra Memerlukan Tindak Lanjut — ${String(doc.title)}`,
        fallbackBody: `Yth. ${String(acc.pic_name)} (${String(acc.organization_name)}),\n\nDokumen "${String(doc.title)}" berstatus ${reviewStatus.replace(/_/g, ' ').toUpperCase()}.\nCatatan: ${reviewNote || 'Mohon perbarui berkas dokumen terkait.'}`,
        actorId: user.id,
        actorName: user.fullName,
      });
    }

    writeAuditLog(db, user, 'REVIEW_PARTNER_DOCUMENT', 'partner_documents', docId, 'berhasil', `${reviewStatus}`);
    res.json({ ok: true, reviewStatus, reviewNote });
  });

  app.patch('/api/v49/partners/:id/portfolio', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!['super_admin', 'wakil_super_admin', 'sekretariat_nasional'].includes(user.role)) {
      res.status(403).json({ error: 'Akses ditolak.', code: 403 });
      return;
    }
    const db = getDb();
    const accountId = String(req.params.id);
    const existing = db.prepare('SELECT id FROM partner_accounts WHERE id = ? LIMIT 1').get(accountId);
    if (!existing) {
      res.status(404).json({ error: 'Akun mitra tidak ditemukan.', code: 404 });
      return;
    }
    const b = req.body ?? {};
    const now = new Date().toISOString();
    db.prepare(
      `UPDATE partner_accounts
       SET portfolio_visible = COALESCE(?, portfolio_visible),
           portfolio_sort_order = COALESCE(?, portfolio_sort_order),
           portfolio_category = COALESCE(?, portfolio_category),
           cooperation_focus = COALESCE(?, cooperation_focus),
           organization_profile = COALESCE(?, organization_profile),
           updated_at = ?
       WHERE id = ?`
    ).run(
      b.portfolioVisible !== undefined ? (b.portfolioVisible ? 1 : 0) : null,
      b.portfolioSortOrder !== undefined ? Math.max(1, Math.min(9999, Math.round(Number(b.portfolioSortOrder) || 100))) : null,
      b.portfolioCategory !== undefined ? String(b.portfolioCategory).trim() : null,
      b.cooperationFocus !== undefined ? String(b.cooperationFocus).trim() : null,
      b.organizationProfile !== undefined ? String(b.organizationProfile).trim() : null,
      now,
      accountId
    );
    writeAuditLog(db, user, 'UPDATE_PARTNER_PORTFOLIO_VISIBILITY', 'partner_accounts', accountId, 'berhasil', `visible=${String(b.portfolioVisible)}`);
    const updated = db.prepare('SELECT * FROM partner_accounts WHERE id = ?').get(accountId) as Record<string, unknown>;
    res.json({ ok: true, partner: hydratePartnerAccount(updated) });
  });

  app.patch('/api/v49/partners/:id/status', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!['super_admin', 'wakil_super_admin', 'sekretariat_nasional', 'pengurus_nasional'].includes(user.role)) {
      res.status(403).json({ error: 'Akses ditolak.', code: 403 });
      return;
    }
    const db = getDb();
    const id = String(req.params.id);
    const existing = db.prepare('SELECT * FROM partner_proposals WHERE id = ? LIMIT 1').get(id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Pengajuan kemitraan tidak ditemukan.', code: 404 });
      return;
    }

    const b = req.body ?? {};
    const requestedStatus = b.status ? String(b.status) : null;
    if (requestedStatus && !VALID_PARTNER_WORKFLOW_STATUSES.includes(requestedStatus as (typeof VALID_PARTNER_WORKFLOW_STATUSES)[number])) {
      res.status(422).json({ error: 'Status alur kemitraan tidak dikenal.', code: 422 });
      return;
    }
    const nextStatus = requestedStatus || String(existing.status);
    const nextPartnerStatus =
      b.partnerStatus !== undefined
        ? String(b.partnerStatus)
        : ['aktif', 'dalam_evaluasi', 'selesai', 'berakhir'].includes(nextStatus)
        ? nextStatus
        : String(existing.partner_status || 'aktif');

    const now = new Date().toISOString();
    db.prepare(
      `UPDATE partner_proposals
       SET status = ?,
           partner_status = ?,
           assigned_pic_name = COALESCE(?, assigned_pic_name),
           valid_from = COALESCE(?, valid_from),
           valid_until = COALESCE(?, valid_until),
           collaboration_progress = COALESCE(?, collaboration_progress),
           public_milestone_note = COALESCE(?, public_milestone_note),
           monitoring_notes = COALESCE(?, monitoring_notes),
           evaluation_summary = COALESCE(?, evaluation_summary),
           milestones_json = COALESCE(?, milestones_json),
           updated_at = ?
       WHERE id = ?`
    ).run(
      nextStatus,
      nextPartnerStatus,
      b.picName !== undefined ? String(b.picName) : null,
      b.validFrom !== undefined ? String(b.validFrom) : null,
      b.validUntil !== undefined ? String(b.validUntil) : null,
      b.decisionNote !== undefined ? String(b.decisionNote) : null,
      b.publicMilestoneNote !== undefined ? String(b.publicMilestoneNote) : null,
      b.monitoringNotes !== undefined ? String(b.monitoringNotes) : null,
      b.evaluationSummary !== undefined ? String(b.evaluationSummary) : null,
      Array.isArray(b.milestones) ? JSON.stringify(b.milestones) : null,
      now,
      id
    );

    if (requestedStatus && requestedStatus !== String(existing.status)) {
      db.prepare(
        `INSERT INTO partner_messages (id, proposal_id, sender_type, sender_name, message, created_at)
         VALUES (?, ?, 'sekretariat', ?, ?, ?)`
      ).run(
        `pm-${crypto.randomUUID().slice(0, 8)}`,
        id,
        `${user.fullName} (DPBI)`,
        `Status kerja sama diperbarui ke "${nextStatus.replace(/_/g, ' ').toUpperCase()}". ${String(b.decisionNote || '').trim()}`,
        now
      );

      await sendTransactionalEmail(db, {
        templateCode: 'konfirmasi_kemitraan',
        toEmail: String(existing.contact_email),
        toName: String(existing.contact_name),
        referenceCode: String(existing.reference_code),
        namaProgram: String(existing.title),
        tautan: `${appUrl}/mitra/dashboard`,
        fallbackSubject: `[SATU DPBI] Status Kemitraan ${String(existing.reference_code)}: ${nextStatus.toUpperCase()}`,
        fallbackBody: `Yth. ${String(existing.contact_name)} (${String(existing.org_name)}),\n\nStatus kerja sama "${String(existing.title)}" (${String(existing.reference_code)}) diperbarui menjadi ${nextStatus.toUpperCase()}.\nCatatan: ${String(b.decisionNote || b.evaluationSummary || '-')}`,
        actorId: user.id,
        actorName: user.fullName,
      });
    }

    writeAuditLog(db, user, 'UPDATE_PARTNER_WORKFLOW', 'partner_proposals', id, 'berhasil', `status=${nextStatus}`);
    const updated = db.prepare('SELECT * FROM partner_proposals WHERE id = ?').get(id) as Record<string, unknown>;
    res.json({ ok: true, proposal: serializePartnerProposalForPortal(updated) });
  });

  app.post('/api/v49/partners/:id/meetings', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!['super_admin', 'wakil_super_admin', 'sekretariat_nasional', 'pengurus_nasional'].includes(user.role)) {
      res.status(403).json({ error: 'Akses ditolak.', code: 403 });
      return;
    }
    const db = getDb();
    const id = String(req.params.id);
    const existing = db.prepare('SELECT meeting_notes_json FROM partner_proposals WHERE id = ? LIMIT 1').get(id) as
      | { meeting_notes_json?: string }
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Pengajuan kemitraan tidak ditemukan.' });
      return;
    }
    const b = req.body ?? {};
    const agenda = String(b.agenda || '').trim();
    const summary = String(b.summary || b.notulen || '').trim();
    if (agenda.length < 3 || summary.length < 5) {
      res.status(422).json({ error: 'Agenda dan notulen pertemuan wajib diisi.' });
      return;
    }
    const list = parseJsonSafe<unknown[]>(existing.meeting_notes_json, []);
    const item = {
      id: `mtg-${crypto.randomUUID().slice(0, 8)}`,
      date: String(b.date || new Date().toISOString().slice(0, 10)),
      agenda,
      summary,
      commitments: String(b.commitments || ''),
      recordedBy: user.fullName,
      createdAt: new Date().toISOString(),
    };
    list.unshift(item);
    db.prepare('UPDATE partner_proposals SET meeting_notes_json = ?, updated_at = ? WHERE id = ?').run(
      JSON.stringify(list),
      new Date().toISOString(),
      id
    );
    writeAuditLog(db, user, 'RECORD_PARTNER_MEETING', 'partner_proposals', id, 'berhasil', agenda);
    res.status(201).json({ ok: true, meeting: item, meetingNotes: list });
  });

  app.post('/api/v49/partners/:id/remind-expiry', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!['super_admin', 'wakil_super_admin', 'sekretariat_nasional', 'pengurus_nasional'].includes(user.role)) {
      res.status(403).json({ error: 'Akses ditolak.', code: 403 });
      return;
    }
    const db = getDb();
    const id = String(req.params.id);
    const partner = db.prepare('SELECT * FROM partner_proposals WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!partner) {
      res.status(404).json({ error: 'Mitra tidak ditemukan.' });
      return;
    }
    const validUntil = partner.valid_until ? String(partner.valid_until) : 'belum ditentukan';
    const now = new Date().toISOString();
    await sendTransactionalEmail(db, {
      templateCode: 'konfirmasi_kemitraan',
      toEmail: String(partner.contact_email),
      toName: String(partner.contact_name),
      referenceCode: String(partner.reference_code),
      namaProgram: String(partner.title),
      tautan: `${appUrl}/mitra/dashboard`,
      fallbackSubject: `[SATU DPBI] Pengingat Masa Berlaku Kemitraan ${String(partner.reference_code)}`,
      fallbackBody: `Yth. ${String(partner.contact_name)} (${String(partner.org_name)}),\n\nMasa berlaku kerja sama "${String(partner.title)}" (${String(partner.reference_code)}) tercatat hingga tanggal ${validUntil}.\nSilakan koordinasikan pembaruan atau evaluasi akhir melalui Dashboard Mitra SATU DPBI.`,
      actorId: user.id,
      actorName: user.fullName,
    });
    db.prepare('UPDATE partner_proposals SET expiry_alert_sent_at = ?, updated_at = ? WHERE id = ?').run(now, now, id);
    db.prepare(
      `INSERT INTO partner_messages (id, proposal_id, sender_type, sender_name, message, created_at)
       VALUES (?, ?, 'sekretariat', ?, ?, ?)`
    ).run(
      `pm-${crypto.randomUUID().slice(0, 8)}`,
      id,
      `${user.fullName} (Pengingat Sistem)`,
      `Pengingat masa berlaku kemitraan hingga ${validUntil} telah dikirimkan.`,
      now
    );
    writeAuditLog(db, user, 'REMIND_PARTNER_EXPIRY', 'partner_proposals', id, 'berhasil', `validUntil=${validUntil}`);
    res.json({ ok: true, expiryAlertSentAt: now });
  });

  // ==================== 5. PUBLIC PARTNER PORTFOLIO CAROUSEL (ZERO PII) ====================
  const serializePublicPartner = (db: ReturnType<typeof getDb>, row: Record<string, unknown>) => {
    const id = String(row.id);
    const props = db
      .prepare('SELECT id, title, status, partner_status, valid_from, valid_until, sector, public_milestone_note FROM partner_proposals WHERE partner_account_id = ? ORDER BY updated_at DESC')
      .all(id) as Record<string, unknown>[];
    const hasActive = props.some((p) => ['aktif', 'disetujui'].includes(String(p.status)) || ['aktif', 'disetujui'].includes(String(p.partner_status)));
    const hasCompleted = props.some((p) => ['selesai', 'berakhir'].includes(String(p.status)) || ['selesai', 'berakhir'].includes(String(p.partner_status)));
    const relationshipStatus = hasActive ? 'Mitra Resmi' : hasCompleted ? 'Pernah Bekerja Sama' : 'Mitra Resmi';
    const years = props
      .flatMap((p) => [p.valid_from ? String(p.valid_from).slice(0, 4) : '', p.valid_until ? String(p.valid_until).slice(0, 4) : ''])
      .filter((y) => /^\d{4}$/.test(y))
      .sort();
    const cooperationPeriod =
      years.length >= 2 && years[0] !== years[years.length - 1]
        ? `${years[0]} – ${years[years.length - 1]}`
        : years.length >= 1
        ? years[0]
        : String(row.created_at || '').slice(0, 4) || String(new Date().getFullYear());
    const provCode = row.province_code ? String(row.province_code) : null;

    return {
      id,
      organizationName: String(row.organization_name),
      shortName: String(row.short_name || ''),
      organizationType: String(row.portfolio_category || row.organization_type || 'Mitra Institusi'),
      sector: String(row.sector || row.cooperation_focus || 'Pendidikan & Kebudayaan'),
      provinceName: provCode ? PROVINCE_BY_CODE.get(provCode)?.name ?? provCode : 'Nasional',
      regency: String(row.regency || ''),
      cooperationFocus: String(row.cooperation_focus || 'Pendidikan & Kebudayaan'),
      organizationProfile: String(row.organization_profile || ''),
      website: String(row.website || ''),
      logoUrl: row.logo_file_id ? `/api/public/partners/logo/${encodeURIComponent(String(row.logo_file_id))}` : null,
      relationshipStatus,
      cooperationPeriod,
      activeProgramsCount: props.filter((p) => ['aktif', 'disetujui', 'selesai'].includes(String(p.status))).length,
      programs: props
        .filter((p) => ['aktif', 'disetujui', 'selesai', 'berakhir'].includes(String(p.status)))
        .slice(0, 6)
        .map((p) => ({
          id: String(p.id),
          title: String(p.title),
          sector: String(p.sector || 'Kemitraan'),
          status: String(p.status),
          validFrom: p.valid_from ? String(p.valid_from) : null,
          validUntil: p.valid_until ? String(p.valid_until) : null,
          publicMilestoneNote: String(p.public_milestone_note || ''),
        })),
    };
  };

  app.get('/api/public/partners', (_req: Request, res: Response) => {
    const db = getDb();
    const rows = db
      .prepare(
        `SELECT * FROM partner_accounts
         WHERE status = 'aktif'
           AND verification_status IN ('disetujui', 'terverifikasi')
           AND portfolio_visible = 1
           AND consent_public_portfolio = 1
         ORDER BY portfolio_sort_order ASC, created_at DESC
         LIMIT 50`
      )
      .all() as Record<string, unknown>[];
    res.json({ partners: rows.map((r) => serializePublicPartner(db, r)) });
  });

  app.get('/api/public/partners/logo/:fileId', (req: Request, res: Response) => {
    const db = getDb();
    const fileId = String(req.params.fileId);
    const eligible = db
      .prepare(
        `SELECT id FROM partner_accounts
         WHERE logo_file_id = ?
           AND status = 'aktif'
           AND verification_status IN ('disetujui', 'terverifikasi')
           AND portfolio_visible = 1
           AND consent_public_portfolio = 1
         LIMIT 1`
      )
      .get(fileId);
    if (!eligible) {
      res.status(404).json({ error: 'Logo mitra publik tidak ditemukan.' });
      return;
    }
    if (!streamStoredFile(res, db, fileId, false)) {
      res.status(404).json({ error: 'Berkas logo tidak ditemukan.' });
    }
  });

  app.get('/api/public/partners/:id', (req: Request, res: Response) => {
    const db = getDb();
    const row = db
      .prepare(
        `SELECT * FROM partner_accounts
         WHERE id = ?
           AND status = 'aktif'
           AND verification_status IN ('disetujui', 'terverifikasi')
           AND portfolio_visible = 1
           AND consent_public_portfolio = 1
         LIMIT 1`
      )
      .get(String(req.params.id)) as Record<string, unknown> | undefined;
    if (!row) {
      res.status(404).json({ error: 'Profil mitra tidak tersedia untuk publik.', code: 404 });
      return;
    }
    res.json({ partner: serializePublicPartner(db, row) });
  });
}
