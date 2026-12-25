import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Express, Request, Response } from 'express';
import multer from 'multer';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import { getDb, PRIVATE_STORAGE_DIR } from './db';
import {
  type AuthenticatedRequest,
  checkGenericThrottle,
  createNotificationIdempotent,
  inspectFileMagicBytes,
  requireAuth,
  resolveOptionalAuth,
  sha256,
  streamStoredFile,
  writeAuditLog,
} from './security';
import { csvSafeCell } from '../src/lib/rbac';
import { sendTransactionalEmail } from './email';
import {
  generateWatermarkPreviewBuffer,
  getOrCreateWatermarkedGalleryImage,
  loadWatermarkConfigFromDb,
  resolveSafePublicAssetPath,
  saveWatermarkConfigToDb,
} from './watermark';
import { PROVINCE_BY_CODE } from '../src/lib/provinces';
import {
  isFieldVisibleByBranching,
  validateDynamicFormFull,
  type ExtendedFormField,
} from '../src/lib/editorial';

const mediaUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 20 * 1024 * 1024 },
});

function parseJsonSafe<T>(raw: unknown, fallback: T): T {
  if (!raw || typeof raw !== 'string') return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function normalizeFormSlug(raw: string, fallback = 'form'): string {
  const cleaned = String(raw || '')
    .trim()
    .replace(/^\/+|\/+$/g, '')
    .split('/')
    .map((seg) =>
      seg
        .toLowerCase()
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9_-]+/g, '-')
        .replace(/^-+|-+$/g, '')
    )
    .filter(Boolean)
    .join('/')
    .slice(0, 120);
  return cleaned || `${fallback}-${crypto.randomBytes(3).toString('hex')}`;
}

function isNationalManager(role: string): boolean {
  return ['super_admin', 'wakil_super_admin', 'sekretariat_nasional', 'pengurus_nasional'].includes(role);
}

function resolveFormBySlugOrRedirect(db: ReturnType<typeof getDb>, rawSlug: string): {
  form: Record<string, unknown> | null;
  redirectSlug: string | null;
} {
  const cleaned = String(rawSlug || '').trim().replace(/^\/+|\/+$/g, '');
  if (!cleaned) return { form: null, redirectSlug: null };
  const direct = db
    .prepare('SELECT * FROM dynamic_forms WHERE slug = ? AND COALESCE(is_archived, 0) = 0 AND soft_deleted_at IS NULL LIMIT 1')
    .get(cleaned) as Record<string, unknown> | undefined;
  if (direct) return { form: direct, redirectSlug: null };

  const redir = db
    .prepare('SELECT new_slug FROM form_slug_redirects WHERE old_slug = ? LIMIT 1')
    .get(cleaned) as { new_slug: string } | undefined;
  if (redir) {
    const target = db
      .prepare('SELECT * FROM dynamic_forms WHERE slug = ? AND COALESCE(is_archived, 0) = 0 AND soft_deleted_at IS NULL LIMIT 1')
      .get(redir.new_slug) as Record<string, unknown> | undefined;
    if (target) return { form: target, redirectSlug: redir.new_slug };
  }
  return { form: null, redirectSlug: null };
}

function evaluateFormAvailability(form: Record<string, unknown>, currentCount: number) {
  const now = Date.now();
  const opensAt = form.opens_at ? Date.parse(String(form.opens_at)) : null;
  const closesAt = form.closes_at ? Date.parse(String(form.closes_at)) : null;
  const quota = form.quota != null ? Number(form.quota) : null;

  let isOpen = String(form.status) === 'aktif' && String(form.approval_status || 'disetujui') === 'disetujui';
  let reason = '';
  if (String(form.approval_status || 'disetujui') !== 'disetujui') {
    isOpen = false;
    reason = 'Formulir masih menunggu persetujuan nasional.';
  } else if (String(form.status) !== 'aktif') {
    isOpen = false;
    reason = String(form.closed_message || 'Formulir ini sedang ditutup atau belum dibuka.');
  } else if (opensAt && Number.isFinite(opensAt) && now < opensAt) {
    isOpen = false;
    reason = `Formulir baru dibuka pada ${new Date(opensAt).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })} WIB.`;
  } else if (closesAt && Number.isFinite(closesAt) && now > closesAt) {
    isOpen = false;
    reason = String(form.closed_message || 'Batas waktu pengisian formulir telah berakhir.');
  } else if (quota && quota > 0 && currentCount >= quota) {
    isOpen = false;
    reason = `Kuota peserta (${quota}) untuk formulir ini telah terpenuhi.`;
  }
  const remainingQuota = quota && quota > 0 ? Math.max(0, quota - currentCount) : null;
  return { isOpen, reason, remainingQuota };
}

function checkFormAccessControl(
  db: ReturnType<typeof getDb>,
  form: Record<string, unknown>,
  req: Request,
  authUser: AuthenticatedRequest['authUser'] | null
): { allowed: boolean; statusCode: number; error?: string; invitation?: Record<string, unknown> | null } {
  const visibility = String(form.visibility_mode || 'publik');
  const requireLogin = Number(form.require_login || 0) === 1;
  const formId = String(form.id);

  if (visibility === 'privat_tautan') {
    const rawToken = String(req.query.accessToken || req.query.token || req.body?.accessToken || '').trim();
    const tokenHash = rawToken ? sha256(rawToken) : '';
    const linkExpiresAt = form.link_expires_at ? Date.parse(String(form.link_expires_at)) : null;
    if (linkExpiresAt && Number.isFinite(linkExpiresAt) && Date.now() > linkExpiresAt) {
      return { allowed: false, statusCode: 410, error: 'Masa berlaku tautan akses privat formulir ini telah berakhir (410 Gone).' };
    }
    if (!rawToken || !form.access_token_hash || tokenHash !== String(form.access_token_hash)) {
      return { allowed: false, statusCode: 403, error: 'Formulir privat ini memerlukan tautan akses khusus yang valid.' };
    }
  } else if (visibility === 'privat_email') {
    const inviteToken = String(req.query.invite || req.query.inviteToken || req.body?.inviteToken || '').trim();
    if (!inviteToken) {
      return { allowed: false, statusCode: 403, error: 'Formulir ini hanya dapat dibuka melalui tautan undangan email resmi.' };
    }
    const inv = db
      .prepare('SELECT * FROM form_invitations WHERE form_id = ? AND token_hash = ? LIMIT 1')
      .get(formId, sha256(inviteToken)) as Record<string, unknown> | undefined;
    if (!inv) {
      return { allowed: false, statusCode: 410, error: 'Token undangan email tidak valid atau telah dicabut (410 Gone).' };
    }
    if (inv.expires_at && Date.parse(String(inv.expires_at)) < Date.now()) {
      return { allowed: false, statusCode: 410, error: 'Undangan formulir Anda telah kedaluwarsa (410 Gone).' };
    }
    if (String(inv.status) === 'diisi' && Number(form.one_response_per_user || 0) === 1) {
      return { allowed: false, statusCode: 409, error: 'Undangan ini telah digunakan untuk mengirimkan jawaban formulir.' };
    }
    if (String(inv.status) === 'terkirim' || String(inv.status) === 'terjadwal') {
      db.prepare("UPDATE form_invitations SET status = 'dibuka', opened_at = COALESCE(opened_at, ?) WHERE id = ?").run(
        new Date().toISOString(),
        String(inv.id)
      );
    }
    return { allowed: true, statusCode: 200, invitation: inv };
  } else if (visibility === 'terbatas') {
    if (!authUser) {
      return { allowed: false, statusCode: 401, error: 'Formulir terbatas ini mengharuskan pengguna masuk ke akun SATU DPBI terlebih dahulu.' };
    }
    const allowedRoles = parseJsonSafe<string[]>(form.allowed_roles_json, []);
    const allowedProvinces = parseJsonSafe<string[]>(form.allowed_provinces_json, []);
    const allowedBatches = parseJsonSafe<string[]>(form.allowed_batches_json, []);
    const isAdminBypass = ['super_admin', 'wakil_super_admin'].includes(authUser.role);
    if (!isAdminBypass) {
      if (allowedRoles.length > 0 && !allowedRoles.includes(authUser.role)) {
        return { allowed: false, statusCode: 403, error: 'Peran akun Anda tidak termasuk sasaran pengisian formulir terbatas ini.' };
      }
      if (allowedProvinces.length > 0 && (!authUser.provinceCode || !allowedProvinces.includes(authUser.provinceCode))) {
        return { allowed: false, statusCode: 403, error: 'Wilayah provinsi akun Anda tidak termasuk dalam cakupan formulir ini.' };
      }
      if (allowedBatches.length > 0) {
        const pRow = authUser.personnelId
          ? (db.prepare('SELECT batch_id FROM personnel WHERE id = ?').get(authUser.personnelId) as { batch_id?: string } | undefined)
          : undefined;
        if (!pRow?.batch_id || !allowedBatches.includes(pRow.batch_id)) {
          return { allowed: false, statusCode: 403, error: 'Angkatan akun Anda tidak termasuk sasaran formulir ini.' };
        }
      }
    }
  }

  if (requireLogin && !authUser) {
    return { allowed: false, statusCode: 401, error: 'Formulir ini mewajibkan akun SATU DPBI yang sedang masuk.' };
  }

  return { allowed: true, statusCode: 200, invitation: null };
}

function serializeV49Form(form: Record<string, unknown>, currentCount: number, isAdminView = false) {
  const avail = evaluateFormAvailability(form, currentCount);
  const visibility = String(form.visibility_mode || 'publik');
  const out: Record<string, unknown> = {
    id: String(form.id),
    slug: String(form.slug),
    title: String(form.title),
    category: String(form.category || 'kegiatan'),
    description: String(form.description || ''),
    fields: parseJsonSafe<ExtendedFormField[]>(form.fields_json, []),
    status: String(form.status || 'draft'),
    approvalStatus: String(form.approval_status || 'disetujui'),
    requiresNationalApproval: Number(form.requires_national_approval || 0) === 1,
    approvedByName: form.approved_by_name ? String(form.approved_by_name) : null,
    approvalNote: String(form.approval_note || ''),
    visibilityMode: visibility,
    showInPublicList: Number(form.show_in_public_list ?? 1) === 1,
    showInInternalSearch: Number(form.show_in_internal_search ?? 1) === 1,
    allowSearchIndex: Number(form.allow_search_index ?? 1) === 1,
    requireLogin: Number(form.require_login || 0) === 1,
    oneResponsePerUser: Number(form.one_response_per_user || 0) === 1,
    allowedRoles: parseJsonSafe<string[]>(form.allowed_roles_json, []),
    allowedProvinces: parseJsonSafe<string[]>(form.allowed_provinces_json, []),
    allowedBatches: parseJsonSafe<string[]>(form.allowed_batches_json, []),
    linkExpiresAt: form.link_expires_at ? String(form.link_expires_at) : null,
    closedMessage: String(form.closed_message || 'Formulir ini sedang ditutup atau tidak lagi menerima tanggapan.'),
    quota: form.quota != null ? Number(form.quota) : null,
    submissionCount: currentCount,
    opensAt: form.opens_at ? String(form.opens_at) : null,
    closesAt: form.closes_at ? String(form.closes_at) : null,
    provinceCode: form.province_code ? String(form.province_code) : null,
    provinceScope: form.province_code ? String(form.province_code) : null,
    provinceName: form.province_code ? PROVINCE_BY_CODE.get(String(form.province_code))?.name ?? null : 'Nasional',
    confirmationMessage: String(form.confirmation_message || ''),
    allowEditResponse: Number(form.allow_edit_response || 0) === 1,
    allowDraft: Number(form.allow_draft ?? 1) === 1,
    version: Number(form.version || 1),
    isArchived: Number(form.is_archived || 0) === 1,
    formSettings: parseJsonSafe<Record<string, unknown>>(form.form_settings_json, {}),
    ...avail,
  };
  if (isAdminView) {
    out.accessTokenPreview = String(form.access_token_preview || '');
    out.notifyEmails = parseJsonSafe<string[]>(form.notify_emails_json, []);
    out.createdById = String(form.created_by_id || '');
    out.createdByName = String(form.created_by_name || '');
    out.createdAt = String(form.created_at || '');
    out.updatedAt = String(form.updated_at || '');
  }
  return out;
}

export function registerAddendum2FormsGalleryRoutes(app: Express): void {
  // ==================== 1. FORMULIR DINAMIS v4.9 (18 FIELD, BRANCHING, 4 MODE VISIBILITAS, UNDANGAN, EKSPOR) ====================
  app.get('/api/public/forms', (_req: Request, res: Response) => {
    const db = getDb();
    const rows = db
      .prepare(
        `SELECT df.*, (SELECT COUNT(*) FROM dynamic_form_submissions dfs WHERE dfs.form_id = df.id) AS submission_count
         FROM dynamic_forms df
         WHERE df.status IN ('aktif', 'ditutup')
           AND df.is_public = 1
           AND COALESCE(df.visibility_mode, 'publik') = 'publik'
           AND COALESCE(df.show_in_public_list, 1) = 1
           AND COALESCE(df.is_archived, 0) = 0
           AND df.soft_deleted_at IS NULL
           AND COALESCE(df.approval_status, 'disetujui') = 'disetujui'
         ORDER BY df.created_at DESC LIMIT 120`
      )
      .all() as Record<string, unknown>[];
    res.json({
      forms: rows.map((f) => serializeV49Form(f, Number(f.submission_count || 0), false)),
    });
  });

  const handleGetPublicForm = (req: Request, res: Response, rawSlug: string) => {
    const db = getDb();
    const { form, redirectSlug } = resolveFormBySlugOrRedirect(db, rawSlug);
    if (!form) {
      res.status(404).json({ error: 'Formulir tidak ditemukan atau sudah diarsipkan.', code: 404 });
      return;
    }
    if (String(form.approval_status || 'disetujui') !== 'disetujui' || String(form.status) === 'draft') {
      res.status(404).json({ error: 'Formulir belum disetujui atau masih berupa draf.', code: 404 });
      return;
    }
    const optAuth = resolveOptionalAuth(req as AuthenticatedRequest, res);
    const gate = checkFormAccessControl(db, form, req, optAuth?.user ?? null);
    if (!gate.allowed) {
      res.status(gate.statusCode).json({
        error: gate.error,
        code: gate.statusCode,
        requiresLogin: gate.statusCode === 401,
        visibilityMode: String(form.visibility_mode || 'publik'),
      });
      return;
    }
    const countRow = db
      .prepare('SELECT COUNT(*) AS c FROM dynamic_form_submissions WHERE form_id = ?')
      .get(String(form.id)) as { c: number };
    const serialized = serializeV49Form(form, Number(countRow?.c || 0), false);
    const closesAtMs = form.closes_at ? Date.parse(String(form.closes_at)) : null;
    const isClosedOrExpired =
      String(form.status) === 'ditutup' ||
      Boolean(closesAtMs && Number.isFinite(closesAtMs) && Date.now() > closesAtMs);
    if (isClosedOrExpired && req.query.allowClosedPreview !== '1') {
      res.status(410).json({
        error: String(serialized.reason || serialized.closedMessage || 'Formulir ini telah ditutup atau melewati tenggat pengisian.'),
        code: 410,
        formClosed: true,
        form: {
          id: serialized.id,
          slug: serialized.slug,
          title: serialized.title,
          closedMessage: serialized.closedMessage,
          closesAt: serialized.closesAt,
        },
      });
      return;
    }
    if (gate.invitation) {
      serialized.invitedEmail = String(gate.invitation.recipient_email || '');
      serialized.invitedName = String(gate.invitation.recipient_name || '');
    }
    res.json({ form: serialized, redirectSlug });
  };

  app.get('/api/public/forms/by-slug', (req: Request, res: Response) => {
    handleGetPublicForm(req, res, String(req.query.slug || ''));
  });

  app.get('/api/public/forms/:slug', (req: Request, res: Response) => {
    handleGetPublicForm(req, res, String(req.params.slug || ''));
  });

  const handleDraftGet = (req: Request, res: Response, rawSlug: string) => {
    const db = getDb();
    const { form } = resolveFormBySlugOrRedirect(db, rawSlug);
    if (!form || Number(form.allow_draft ?? 1) !== 1) {
      res.status(404).json({ error: 'Draf formulir tidak tersedia.' });
      return;
    }
    const optAuth = resolveOptionalAuth(req as AuthenticatedRequest, res);
    const gate = checkFormAccessControl(db, form, req, optAuth?.user ?? null);
    if (!gate.allowed) {
      res.status(gate.statusCode).json({ error: gate.error, code: gate.statusCode });
      return;
    }
    const requireAuthDraft = String(form.visibility_mode || 'publik') === 'terbatas' || Number(form.require_login || 0) === 1;
    const draftKey = requireAuthDraft
      ? `user:${optAuth?.user?.id || ''}`
      : String(req.query.draftKey || optAuth?.user?.id || '').trim();
    if (!draftKey || draftKey === 'user:' || (!requireAuthDraft && draftKey.length < 10)) {
      res.json({ draft: null });
      return;
    }
    const row = db
      .prepare('SELECT applicant_name, applicant_email, answers_json, updated_at FROM dynamic_form_drafts WHERE form_id = ? AND draft_key = ? LIMIT 1')
      .get(String(form.id), draftKey) as { applicant_name: string; applicant_email: string; answers_json: string; updated_at: string } | undefined;
    res.json({
      draft: row
        ? {
            applicantName: row.applicant_name,
            applicantEmail: row.applicant_email,
            answers: parseJsonSafe<Record<string, unknown>>(row.answers_json, {}),
            updatedAt: row.updated_at,
          }
        : null,
    });
  };

  const handleDraftSave = (req: Request, res: Response, rawSlug: string) => {
    const db = getDb();
    const { form } = resolveFormBySlugOrRedirect(db, rawSlug);
    if (!form) {
      res.status(404).json({ error: 'Formulir tidak ditemukan.' });
      return;
    }
    if (Number(form.allow_draft ?? 1) !== 1) {
      res.status(403).json({ error: 'Penyimpanan draf dinonaktifkan pada formulir ini.' });
      return;
    }
    const optAuth = resolveOptionalAuth(req as AuthenticatedRequest, res);
    const gate = checkFormAccessControl(db, form, req, optAuth?.user ?? null);
    if (!gate.allowed) {
      res.status(gate.statusCode).json({ error: gate.error, code: gate.statusCode });
      return;
    }
    const b = req.body ?? {};
    const requireAuthDraft = String(form.visibility_mode || 'publik') === 'terbatas' || Number(form.require_login || 0) === 1;
    const draftKey = requireAuthDraft
      ? `user:${optAuth?.user?.id || ''}`
      : String(b.draftKey || optAuth?.user?.id || '').trim();
    if (!draftKey || draftKey === 'user:' || (!requireAuthDraft && draftKey.length < 10)) {
      res.status(422).json({ error: 'Kunci draf tidak valid atau minimal 10 karakter.' });
      return;
    }
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO dynamic_form_drafts (id, form_id, draft_key, applicant_name, applicant_email, answers_json, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(form_id, draft_key) DO UPDATE SET
         applicant_name = excluded.applicant_name,
         applicant_email = excluded.applicant_email,
         answers_json = excluded.answers_json,
         updated_at = excluded.updated_at`
    ).run(
      crypto.randomUUID(),
      String(form.id),
      draftKey.slice(0, 120),
      String(b.applicantName || optAuth?.user?.fullName || '').slice(0, 120),
      String(b.applicantEmail || optAuth?.user?.email || '').slice(0, 140),
      JSON.stringify(b.answers && typeof b.answers === 'object' ? b.answers : {}),
      now
    );
    res.json({ ok: true, updatedAt: now });
  };

  app.get('/api/public/forms/by-slug/draft', (req: Request, res: Response) => handleDraftGet(req, res, String(req.query.slug || '')));
  app.get('/api/public/forms/:slug/draft', (req: Request, res: Response) => handleDraftGet(req, res, String(req.params.slug || '')));
  app.post('/api/public/forms/by-slug/draft', (req: Request, res: Response) => handleDraftSave(req, res, String(req.query.slug || req.body?.slug || '')));
  app.post('/api/public/forms/:slug/draft', (req: Request, res: Response) => handleDraftSave(req, res, String(req.params.slug || '')));

  const handleV49FormUpload = (req: Request, res: Response, rawSlug: string) => {
    const throttle = checkGenericThrottle(`pubform-up:${req.ip || 'local'}:${rawSlug}`, 20, 15 * 60_000);
    if (!throttle.allowed) {
      res.status(429).json({ error: `Terlalu banyak unggahan berkas. Coba lagi dalam ${throttle.retryAfterSec} detik.` });
      return;
    }
    const db = getDb();
    const { form } = resolveFormBySlugOrRedirect(db, rawSlug);
    if (!form || String(form.status) !== 'aktif') {
      res.status(404).json({ error: 'Formulir tidak aktif atau tidak ditemukan.' });
      return;
    }
    const optAuth = resolveOptionalAuth(req as AuthenticatedRequest, res);
    const gate = checkFormAccessControl(db, form, req, optAuth?.user ?? null);
    if (!gate.allowed) {
      res.status(gate.statusCode).json({ error: gate.error, code: gate.statusCode });
      return;
    }
    if (!req.file) {
      res.status(422).json({ error: 'Pilih berkas PDF, DOCX, PNG, JPG, atau WebP.' });
      return;
    }
    const magic = inspectFileMagicBytes(req.file.buffer, req.file.mimetype, req.file.originalname, { allowOfficeDocs: true });
    if (!magic.valid) {
      res.status(422).json({ error: magic.reason || 'Format berkas tidak valid.' });
      return;
    }
    const fileId = crypto.randomUUID();
    const ext = path.extname(req.file.originalname || '').replace(/[^a-zA-Z0-9.]/g, '').slice(0, 12) || '.bin';
    const storedName = `${fileId}${ext}`;
    fs.mkdirSync(PRIVATE_STORAGE_DIR, { recursive: true });
    fs.writeFileSync(path.join(PRIVATE_STORAGE_DIR, storedName), req.file.buffer);
    const checksum = crypto.createHash('sha256').update(req.file.buffer).digest('hex');
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO stored_files (id, original_name, stored_name, mime_type, size_bytes, checksum_sha256, module, uploaded_by, is_archived, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 'form_submission', ?, 0, ?)`
    ).run(fileId, req.file.originalname, storedName, magic.detectedMime, req.file.size, checksum, optAuth?.user?.id || `public:${String(form.id)}`, now);
    res.status(201).json({
      ok: true,
      fileId,
      originalName: req.file.originalname,
      mimeType: magic.detectedMime,
      sizeBytes: req.file.size,
    });
  };

  app.post('/api/public/forms/by-slug/upload', mediaUpload.single('file'), (req: Request, res: Response) => {
    handleV49FormUpload(req, res, String(req.query.slug || req.body?.slug || ''));
  });

  app.post('/api/public/forms/:slug/upload', mediaUpload.single('file'), (req: Request, res: Response) => {
    handleV49FormUpload(req, res, String(req.params.slug || ''));
  });

  const handleV49FormSubmit = async (req: Request, res: Response, rawSlug: string) => {
    const throttle = checkGenericThrottle(`pubform:${req.ip || 'local'}:${rawSlug}`, 12, 15 * 60_000);
    if (!throttle.allowed) {
      res.status(429).json({ error: `Terlalu banyak pengiriman formulir. Coba lagi dalam ${throttle.retryAfterSec} detik.` });
      return;
    }
    const db = getDb();
    const { form } = resolveFormBySlugOrRedirect(db, rawSlug);
    if (!form) {
      res.status(404).json({ error: 'Formulir tidak ditemukan atau sudah diarsipkan.' });
      return;
    }
    const optAuth = resolveOptionalAuth(req as AuthenticatedRequest, res);
    const authUser = optAuth?.user ?? null;
    const gate = checkFormAccessControl(db, form, req, authUser);
    if (!gate.allowed) {
      res.status(gate.statusCode).json({ error: gate.error, code: gate.statusCode });
      return;
    }
    const formId = String(form.id);
    const currentCountRow = db
      .prepare('SELECT COUNT(*) AS c FROM dynamic_form_submissions WHERE form_id = ?')
      .get(formId) as { c: number };
    const avail = evaluateFormAvailability(form, Number(currentCountRow?.c || 0));
    if (!avail.isOpen) {
      const opensAtMs = form.opens_at ? Date.parse(String(form.opens_at)) : null;
      const isNotYetOpen = Boolean(opensAtMs && Number.isFinite(opensAtMs) && Date.now() < opensAtMs);
      const code = isNotYetOpen ? 422 : 410;
      res.status(code).json({ error: avail.reason || 'Formulir sedang ditutup.', code, formClosed: code === 410 });
      return;
    }

    const b = req.body ?? {};
    const applicantName = String(b.applicantName || b.submitterName || authUser?.fullName || '').trim();
    const applicantEmail = String(b.applicantEmail || b.submitterEmail || authUser?.email || '').trim().toLowerCase();
    const applicantPhone = String(b.applicantPhone || '').trim();
    const provinceCode = b.provinceCode ? String(b.provinceCode).trim() : authUser?.provinceCode || null;
    const answers = (b.answers && typeof b.answers === 'object' ? b.answers : {}) as Record<string, unknown>;

    const fields = parseJsonSafe<ExtendedFormField[]>(form.fields_json, []);
    const validation = validateDynamicFormFull(fields, answers, {
      checkIdentity: {
        name: applicantName,
        email: applicantEmail,
        phone: applicantPhone,
        ...(b.provinceCode !== undefined ? { provinceCode: String(b.provinceCode || '').trim() } : {}),
      },
      checkPrivacyConsent: b.privacyConsent,
      requirePrivacyConsent: b.privacyConsent === false || b.requirePrivacyConsent === true,
      includeIdentitySection: true,
      includeConsentSection: b.privacyConsent !== undefined || b.requirePrivacyConsent === true,
      submittedAttempt: true,
    });
    if (!validation.valid) {
      res.status(422).json({
        error: validation.summaryMessage || validation.error || 'Isian formulir belum lengkap.',
        code: 422,
        fieldErrors: validation.fieldErrors,
        incompleteSections: validation.incompleteSections,
        firstInvalidSectionIndex: validation.firstInvalidSectionIndex,
      });
      return;
    }

    if (Number(form.one_response_per_user || 0) === 1) {
      const dupUser = authUser
        ? db.prepare('SELECT submission_code FROM dynamic_form_submissions WHERE form_id = ? AND (user_id = ? OR LOWER(applicant_email) = ?) LIMIT 1').get(formId, authUser.id, applicantEmail)
        : db.prepare('SELECT submission_code FROM dynamic_form_submissions WHERE form_id = ? AND LOWER(applicant_email) = ? LIMIT 1').get(formId, applicantEmail);
      if (dupUser) {
        res.status(409).json({
          error: `Formulir ini membatasi maksimal satu tanggapan per pengguna (${String((dupUser as { submission_code: string }).submission_code)}).`,
          code: 409,
        });
        return;
      }
    }

    // Verify all visible uploaded fileIds actually exist in stored_files
    for (const f of fields) {
      if (f.type !== 'file') continue;
      if (!isFieldVisibleByBranching(f, answers)) continue;
      const rawVal = answers[f.key];
      const fileId =
        typeof rawVal === 'string'
          ? rawVal.trim()
          : rawVal && typeof rawVal === 'object' && !Array.isArray(rawVal)
          ? String((rawVal as { fileId?: string }).fileId || '').trim()
          : '';
      if (fileId) {
        const stored = db
          .prepare('SELECT id FROM stored_files WHERE id = ? AND COALESCE(is_archived, 0) = 0 LIMIT 1')
          .get(fileId) as { id: string } | undefined;
        if (!stored) {
          res.status(422).json({
            error: `Berkas unggahan untuk "${f.label}" tidak valid atau belum selesai diunggah ke server.`,
            code: 422,
            fieldErrors: { [f.key]: 'Berkas tidak ditemukan di server. Silakan unggah ulang.' },
          });
          return;
        }
      }
    }

    // Strip invisible conditional fields cleanly before persisting
    const sanitizedAnswers: Record<string, unknown> = {};
    for (const f of fields) {
      if (f.type === 'section' || f.type === 'description') continue;
      if (isFieldVisibleByBranching(f, answers) && answers[f.key] !== undefined) {
        sanitizedAnswers[f.key] = answers[f.key];
      }
    }

    const subId = crypto.randomUUID();
    const subCode = `FRM-${new Date().getFullYear()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const now = new Date().toISOString();
    const completionSeconds = Math.max(0, Math.round(Number(b.completionSeconds || 0) || 0));

    db.exec('BEGIN IMMEDIATE;');
    try {
      const recheckRow = db
        .prepare('SELECT COUNT(*) AS c FROM dynamic_form_submissions WHERE form_id = ?')
        .get(formId) as { c: number };
      const recheck = evaluateFormAvailability(form, Number(recheckRow?.c || 0));
      if (!recheck.isOpen) {
        db.exec('ROLLBACK;');
        res.status(422).json({ error: recheck.reason || 'Kuota formulir telah terpenuhi.', code: 422 });
        return;
      }
      db.prepare(
        `INSERT INTO dynamic_form_submissions (
          id, form_id, submission_code, user_id, invitation_id, applicant_name, applicant_email,
          applicant_phone, province_code, answers_json, completion_seconds, status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'diterima', ?, ?)`
      ).run(
        subId,
        formId,
        subCode,
        authUser?.id ?? null,
        gate.invitation ? String(gate.invitation.id) : null,
        applicantName,
        applicantEmail,
        applicantPhone,
        provinceCode,
        JSON.stringify(sanitizedAnswers),
        completionSeconds,
        now,
        now
      );
      if (gate.invitation) {
        db.prepare("UPDATE form_invitations SET status = 'diisi', submitted_at = ? WHERE id = ?").run(now, String(gate.invitation.id));
      }
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }

    const confirmationMessage = String(
      form.confirmation_message || 'Pendaftaran atau kiriman formulir Anda telah diterima dan tercatat resmi.'
    );

    await sendTransactionalEmail(db, {
      templateCode: 'konfirmasi_pendaftaran_kegiatan',
      toEmail: applicantEmail,
      toName: applicantName,
      referenceCode: subCode,
      namaProgram: String(form.title),
      fallbackSubject: `[SATU DPBI] Bukti Pengiriman Formulir: ${String(form.title)} (${subCode})`,
      fallbackBody: `Yth. ${applicantName},\n\nPengiriman formulir "${String(form.title)}" Anda telah tercatat dengan kode referensi ${subCode}.\n\n${confirmationMessage}`,
    });

    const notifyEmails = parseJsonSafe<string[]>(form.notify_emails_json, []).filter((em) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em));
    for (const adminEmail of notifyEmails.slice(0, 5)) {
      await sendTransactionalEmail(db, {
        templateCode: 'konfirmasi_pendaftaran_kegiatan',
        toEmail: adminEmail,
        toName: 'Pengelola Formulir DPBI',
        referenceCode: subCode,
        namaProgram: String(form.title),
        fallbackSubject: `[SATU DPBI] Tanggapan Baru Formulir: ${String(form.title)} (${subCode})`,
        fallbackBody: `Tanggapan baru atas nama ${applicantName} (${applicantEmail}) telah dikirim untuk "${String(form.title)}" dengan referensi ${subCode}.`,
      });
    }

    res.status(201).json({ ok: true, id: subId, submissionCode: subCode, status: 'diterima', confirmationMessage });
  };

  app.post('/api/public/forms/by-slug/submit', (req: Request, res: Response) => {
    void handleV49FormSubmit(req, res, String(req.query.slug || req.body?.slug || ''));
  });

  app.post('/api/public/forms/:slug/submit', (req: Request, res: Response) => {
    void handleV49FormSubmit(req, res, String(req.params.slug || ''));
  });

  // Internal v4.9 Form Builder Workspace APIs
  app.get('/api/v49/forms', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    const db = getDb();
    let rows: Record<string, unknown>[] = [];
    if (isNationalManager(user.role)) {
      rows = db
        .prepare(
          `SELECT df.*, (SELECT COUNT(*) FROM dynamic_form_submissions dfs WHERE dfs.form_id = df.id) AS submission_count
           FROM dynamic_forms df WHERE df.soft_deleted_at IS NULL ORDER BY COALESCE(df.is_archived, 0) ASC, df.updated_at DESC`
        )
        .all() as Record<string, unknown>[];
    } else if (user.role === 'koordinator_wilayah') {
      rows = db
        .prepare(
          `SELECT df.*, (SELECT COUNT(*) FROM dynamic_form_submissions dfs WHERE dfs.form_id = df.id) AS submission_count
           FROM dynamic_forms df WHERE df.soft_deleted_at IS NULL AND (df.province_code = ? OR df.created_by_id = ? OR df.province_code IS NULL)
           ORDER BY COALESCE(df.is_archived, 0) ASC, df.updated_at DESC`
        )
        .all(user.provinceCode || '', user.id) as Record<string, unknown>[];
    } else {
      rows = db
        .prepare(
          `SELECT df.*, (SELECT COUNT(*) FROM dynamic_form_submissions dfs WHERE dfs.form_id = df.id) AS submission_count
           FROM dynamic_forms df WHERE df.soft_deleted_at IS NULL AND df.created_by_id = ?
           ORDER BY COALESCE(df.is_archived, 0) ASC, df.updated_at DESC`
        )
        .all(user.id) as Record<string, unknown>[];
    }
    res.json({
      forms: rows.map((f) => serializeV49Form(f, Number(f.submission_count || 0), true)),
    });
  });

  app.get('/api/v49/forms/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    const db = getDb();
    const id = String(req.params.id);
    const form = db
      .prepare(
        `SELECT df.*, (SELECT COUNT(*) FROM dynamic_form_submissions dfs WHERE dfs.form_id = df.id) AS submission_count
         FROM dynamic_forms df WHERE df.id = ? LIMIT 1`
      )
      .get(id) as Record<string, unknown> | undefined;
    if (!form) {
      res.status(404).json({ error: 'Formulir tidak ditemukan.' });
      return;
    }
    if (!isNationalManager(user.role) && form.created_by_id !== user.id && !(user.role === 'koordinator_wilayah' && form.province_code === user.provinceCode)) {
      res.status(403).json({ error: 'Anda tidak memiliki hak mengelola formulir ini.', code: 403 });
      return;
    }
    res.json({ form: serializeV49Form(form, Number(form.submission_count || 0), true) });
  });

  app.post('/api/v49/forms', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!isNationalManager(user.role) && user.role !== 'koordinator_wilayah' && user.role !== 'duta') {
      res.status(403).json({ error: 'Tidak memiliki izin membuat formulir.', code: 403 });
      return;
    }
    const b = req.body ?? {};
    const title = String(b.title || '').trim();
    if (title.length < 3) {
      res.status(422).json({ error: 'Judul formulir minimal 3 karakter.' });
      return;
    }
    const db = getDb();
    const id = `df-${crypto.randomUUID().slice(0, 8)}`;
    const slug = b.slug ? normalizeFormSlug(String(b.slug), 'form') : `${normalizeFormSlug(title, 'form')}-${crypto.randomBytes(2).toString('hex')}`;
    const dupSlug =
      db.prepare('SELECT id FROM dynamic_forms WHERE slug = ? LIMIT 1').get(slug) ||
      db.prepare('SELECT form_id FROM form_slug_redirects WHERE old_slug = ? LIMIT 1').get(slug);
    if (dupSlug) {
      res.status(422).json({ error: `Slug URL "/formulir/${slug}" sudah dipakai formulir lain.` });
      return;
    }

    const isDirectApprover = ['super_admin', 'wakil_super_admin', 'sekretariat_nasional', 'pengurus_nasional'].includes(user.role);
    const wantsDraft = String(b.status) === 'draft';
    const approvalStatus = wantsDraft ? 'draft' : isDirectApprover ? 'disetujui' : 'menunggu_nasional';
    const status = wantsDraft ? 'draft' : isDirectApprover ? (['aktif', 'ditutup'].includes(String(b.status)) ? String(b.status) : 'aktif') : 'draft';
    const visibilityMode = ['publik', 'privat_tautan', 'privat_email', 'terbatas'].includes(String(b.visibilityMode))
      ? String(b.visibilityMode)
      : 'publik';

    let rawPrivateToken: string | null = null;
    let accessTokenHash: string | null = null;
    let accessTokenPreview = '';
    if (visibilityMode === 'privat_tautan') {
      rawPrivateToken = crypto.randomBytes(12).toString('hex');
      accessTokenHash = sha256(rawPrivateToken);
      accessTokenPreview = `${rawPrivateToken.slice(0, 4)}••••${rawPrivateToken.slice(-4)}`;
    }

    const fields = Array.isArray(b.fields) ? b.fields : [];
    const notifyEmails = Array.isArray(b.notifyEmails)
      ? b.notifyEmails.map((s: unknown) => String(s || '').trim()).filter(Boolean)
      : String(b.notifyEmails || '').split(/[,;\n]/).map((s) => s.trim()).filter(Boolean);
    const now = new Date().toISOString();
    const isPublicFlag = visibilityMode === 'publik' ? 1 : 0;

    db.prepare(
      `INSERT INTO dynamic_forms (
        id, slug, title, category, description, fields_json, status, is_public,
        requires_national_approval, approval_status, approved_by_name,
        visibility_mode, show_in_public_list, show_in_internal_search, allow_search_index,
        require_login, one_response_per_user, allowed_roles_json, allowed_provinces_json, allowed_batches_json,
        access_token_hash, access_token_preview, link_expires_at, closed_message,
        quota, opens_at, closes_at, province_code, confirmation_message, notify_emails_json,
        form_settings_json, created_by_id, created_by_name, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      slug,
      title,
      String(b.category || 'kegiatan'),
      String(b.description || ''),
      JSON.stringify(fields),
      status,
      isPublicFlag,
      isDirectApprover ? 0 : 1,
      approvalStatus,
      isDirectApprover ? user.fullName : null,
      visibilityMode,
      visibilityMode === 'publik' && b.showInPublicList !== false ? 1 : 0,
      b.showInInternalSearch === false ? 0 : 1,
      visibilityMode === 'publik' && b.allowSearchIndex !== false ? 1 : 0,
      visibilityMode === 'terbatas' || b.requireLogin ? 1 : 0,
      b.oneResponsePerUser ? 1 : 0,
      JSON.stringify(Array.isArray(b.allowedRoles) ? b.allowedRoles : []),
      JSON.stringify(Array.isArray(b.allowedProvinces) ? b.allowedProvinces : []),
      JSON.stringify(Array.isArray(b.allowedBatches) ? b.allowedBatches : []),
      accessTokenHash,
      accessTokenPreview,
      b.linkExpiresAt ? String(b.linkExpiresAt) : null,
      String(b.closedMessage || 'Formulir ini sedang ditutup atau tidak lagi menerima tanggapan.'),
      b.quota ? Number(b.quota) : null,
      b.opensAt ? String(b.opensAt) : null,
      b.closesAt ? String(b.closesAt) : null,
      user.role === 'koordinator_wilayah' || user.role === 'duta' ? user.provinceCode : b.provinceScope ? String(b.provinceScope) : null,
      String(b.confirmationMessage || 'Pendaftaran atau kiriman formulir Anda telah diterima dan tercatat resmi.'),
      JSON.stringify(notifyEmails),
      JSON.stringify(b.formSettings && typeof b.formSettings === 'object' ? b.formSettings : {}),
      user.id,
      user.fullName,
      now,
      now
    );

    if (approvalStatus === 'menunggu_nasional') {
      const nats = db.prepare("SELECT id FROM users WHERE role IN ('super_admin', 'sekretariat_nasional', 'wakil_super_admin') AND account_status = 'aktif' LIMIT 10").all() as { id: string }[];
      for (const na of nats) {
        createNotificationIdempotent(db, {
          userId: na.id,
          title: `Pengajuan Formulir Baru: ${title}`,
          message: `${user.fullName} mengajukan formulir "${title}" untuk persetujuan nasional.`,
          category: 'Persetujuan',
          targetPath: '/persetujuan',
          eventKey: `v49-form:${id}:${na.id}`,
        });
      }
    }

    db.prepare(
      `INSERT INTO dynamic_form_revisions (id, form_id, version_number, title, fields_json, change_note, actor_user_id, actor_name, created_at)
       VALUES (?, ?, 1, ?, ?, ?, ?, ?, ?)`
    ).run(crypto.randomUUID(), id, title, JSON.stringify(fields), `Pembuatan awal formulir (${status})`, user.id, user.fullName, now);

    writeAuditLog(db, user, 'CREATE_DYNAMIC_FORM_V49', 'dynamic_forms', id, 'berhasil', `${title} (${visibilityMode}/${approvalStatus})`);
    res.status(201).json({
      ok: true,
      id,
      slug,
      status,
      approvalStatus,
      visibilityMode,
      ...(rawPrivateToken ? { privateAccessToken: rawPrivateToken } : {}),
    });
  });

  app.patch('/api/v49/forms/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    const db = getDb();
    const id = String(req.params.id);
    const existing = db.prepare('SELECT * FROM dynamic_forms WHERE id = ? LIMIT 1').get(id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Formulir tidak ditemukan.' });
      return;
    }
    const isNat = isNationalManager(user.role);
    const canEditRegional =
      (user.role === 'koordinator_wilayah' && (existing.province_code === user.provinceCode || existing.created_by_id === user.id)) ||
      (user.role === 'duta' && existing.created_by_id === user.id && String(existing.approval_status) !== 'disetujui');
    if (!isNat && !canEditRegional) {
      res.status(403).json({ error: 'Tidak memiliki izin mengubah formulir ini.', code: 403 });
      return;
    }

    const b = req.body ?? {};
    let nextSlug = String(existing.slug);
    if (b.slug !== undefined && String(b.slug).trim()) {
      const candidate = normalizeFormSlug(String(b.slug), 'form');
      if (candidate !== nextSlug) {
        const conflict = db.prepare('SELECT id FROM dynamic_forms WHERE slug = ? AND id != ? LIMIT 1').get(candidate, id);
        if (conflict) {
          res.status(422).json({ error: `Slug "${candidate}" sudah digunakan formulir lain.` });
          return;
        }
        nextSlug = candidate;
      }
    }

    const nextVisibility =
      b.visibilityMode && ['publik', 'privat_tautan', 'privat_email', 'terbatas'].includes(String(b.visibilityMode))
        ? String(b.visibilityMode)
        : String(existing.visibility_mode || 'publik');

    let newRawToken: string | null = null;
    let nextTokenHash = existing.access_token_hash ? String(existing.access_token_hash) : null;
    let nextTokenPreview = String(existing.access_token_preview || '');
    if (nextVisibility === 'privat_tautan' && (b.regenerateToken === true || !nextTokenHash)) {
      newRawToken = crypto.randomBytes(12).toString('hex');
      nextTokenHash = sha256(newRawToken);
      nextTokenPreview = `${newRawToken.slice(0, 4)}••••${newRawToken.slice(-4)}`;
    } else if (nextVisibility !== 'privat_tautan') {
      nextTokenHash = null;
      nextTokenPreview = '';
    }

    let nextApproval = String(existing.approval_status || 'disetujui');
    let nextStatus = b.status && ['draft', 'aktif', 'ditutup'].includes(String(b.status)) ? String(b.status) : String(existing.status);
    if (!isNat) {
      if (b.submitForApproval === true) {
        nextApproval = 'menunggu_nasional';
        nextStatus = 'draft';
      } else if (nextApproval !== 'disetujui' && nextStatus === 'aktif') {
        nextStatus = 'draft';
      }
    }

    const now = new Date().toISOString();
    if (nextSlug !== String(existing.slug)) {
      db.prepare('INSERT OR REPLACE INTO form_slug_redirects (old_slug, form_id, new_slug, created_at) VALUES (?, ?, ?, ?)').run(
        String(existing.slug),
        id,
        nextSlug,
        now
      );
    }

    db.prepare(
      `UPDATE dynamic_forms SET
        slug = ?, title = COALESCE(?, title), category = COALESCE(?, category), description = COALESCE(?, description),
        fields_json = COALESCE(?, fields_json), status = ?, approval_status = ?, is_public = ?,
        visibility_mode = ?, show_in_public_list = ?, show_in_internal_search = ?, allow_search_index = ?,
        require_login = ?, one_response_per_user = ?,
        allowed_roles_json = COALESCE(?, allowed_roles_json),
        allowed_provinces_json = COALESCE(?, allowed_provinces_json),
        allowed_batches_json = COALESCE(?, allowed_batches_json),
        access_token_hash = ?, access_token_preview = ?, link_expires_at = ?, closed_message = COALESCE(?, closed_message),
        quota = ?, opens_at = ?, closes_at = ?, confirmation_message = COALESCE(?, confirmation_message),
      notify_emails_json = COALESCE(?, notify_emails_json), is_archived = COALESCE(?, is_archived),
        allow_edit_response = COALESCE(?, allow_edit_response), allow_draft = COALESCE(?, allow_draft),
        version = COALESCE(version, 1) + 1,
        form_settings_json = COALESCE(?, form_settings_json), updated_at = ?
       WHERE id = ?`
    ).run(
      nextSlug,
      b.title !== undefined ? String(b.title).trim() : null,
      b.category !== undefined ? String(b.category) : null,
      b.description !== undefined ? String(b.description) : null,
      Array.isArray(b.fields) ? JSON.stringify(b.fields) : null,
      nextStatus,
      nextApproval,
      nextVisibility === 'publik' ? 1 : 0,
      nextVisibility,
      nextVisibility === 'publik' && (b.showInPublicList !== undefined ? Boolean(b.showInPublicList) : Number(existing.show_in_public_list ?? 1) === 1) ? 1 : 0,
      b.showInInternalSearch !== undefined ? (b.showInInternalSearch ? 1 : 0) : Number(existing.show_in_internal_search ?? 1),
      nextVisibility === 'publik' && (b.allowSearchIndex !== undefined ? Boolean(b.allowSearchIndex) : Number(existing.allow_search_index ?? 1) === 1) ? 1 : 0,
      nextVisibility === 'terbatas' || (b.requireLogin !== undefined ? Boolean(b.requireLogin) : Number(existing.require_login || 0) === 1) ? 1 : 0,
      b.oneResponsePerUser !== undefined ? (b.oneResponsePerUser ? 1 : 0) : Number(existing.one_response_per_user || 0),
      Array.isArray(b.allowedRoles) ? JSON.stringify(b.allowedRoles) : null,
      Array.isArray(b.allowedProvinces) ? JSON.stringify(b.allowedProvinces) : null,
      Array.isArray(b.allowedBatches) ? JSON.stringify(b.allowedBatches) : null,
      nextTokenHash,
      nextTokenPreview,
      b.linkExpiresAt === undefined ? (existing.link_expires_at as string | null) : b.linkExpiresAt ? String(b.linkExpiresAt) : null,
      b.closedMessage !== undefined ? String(b.closedMessage) : null,
      b.quota === undefined ? (existing.quota != null ? Number(existing.quota) : null) : b.quota ? Number(b.quota) : null,
      b.opensAt === undefined ? (existing.opens_at as string | null) : b.opensAt ? String(b.opensAt) : null,
      b.closesAt === undefined ? (existing.closes_at as string | null) : b.closesAt ? String(b.closesAt) : null,
      b.confirmationMessage !== undefined ? String(b.confirmationMessage) : null,
      b.notifyEmails !== undefined
        ? JSON.stringify(
            Array.isArray(b.notifyEmails)
              ? b.notifyEmails.map((s: unknown) => String(s || '').trim()).filter(Boolean)
              : String(b.notifyEmails || '').split(/[,;\n]/).map((s) => s.trim()).filter(Boolean)
          )
        : null,
      b.isArchived !== undefined ? (b.isArchived ? 1 : 0) : null,
      b.allowEditResponse !== undefined ? (b.allowEditResponse ? 1 : 0) : null,
      b.allowDraft !== undefined ? (b.allowDraft ? 1 : 0) : null,
      b.formSettings && typeof b.formSettings === 'object' ? JSON.stringify(b.formSettings) : null,
      now,
      id
    );

    const nextVer = Number(existing.version || 1) + 1;
    db.prepare(
      `INSERT INTO dynamic_form_revisions (id, form_id, version_number, title, fields_json, change_note, actor_user_id, actor_name, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      crypto.randomUUID(),
      id,
      nextVer,
      b.title !== undefined ? String(b.title).trim() : String(existing.title),
      Array.isArray(b.fields) ? JSON.stringify(b.fields) : String(existing.fields_json || '[]'),
      String(b.changeNote || `Pembaruan formulir v${nextVer} (${nextStatus})`),
      user.id,
      user.fullName,
      now
    );

    writeAuditLog(db, user, 'UPDATE_DYNAMIC_FORM_V49', 'dynamic_forms', id, 'berhasil', `${nextSlug} (${nextVisibility})`);
    res.json({
      ok: true,
      slug: nextSlug,
      status: nextStatus,
      approvalStatus: nextApproval,
      visibilityMode: nextVisibility,
      version: nextVer,
      ...(newRawToken ? { privateAccessToken: newRawToken } : {}),
    });
  });

  app.get('/api/v49/forms/:id/revisions', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!isNationalManager(user.role) && user.role !== 'koordinator_wilayah' && user.role !== 'duta') {
      res.status(403).json({ error: 'Akses riwayat revisi formulir ditolak.', code: 403 });
      return;
    }
    const db = getDb();
    const rows = db
      .prepare('SELECT * FROM dynamic_form_revisions WHERE form_id = ? ORDER BY version_number DESC LIMIT 50')
      .all(String(req.params.id)) as Record<string, unknown>[];
    res.json({
      revisions: rows.map((r) => ({
        id: String(r.id),
        formId: String(r.form_id),
        versionNumber: Number(r.version_number),
        title: String(r.title),
        changeNote: String(r.change_note || ''),
        actorName: String(r.actor_name),
        createdAt: String(r.created_at),
      })),
    });
  });

  app.post('/api/v49/forms/:id/approve', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!isNationalManager(user.role)) {
      res.status(403).json({ error: 'Hanya pimpinan/sekretariat nasional yang dapat menyetujui formulir.', code: 403 });
      return;
    }
    const db = getDb();
    const id = String(req.params.id);
    const form = db.prepare('SELECT * FROM dynamic_forms WHERE id = ? LIMIT 1').get(id) as Record<string, unknown> | undefined;
    if (!form) {
      res.status(404).json({ error: 'Formulir tidak ditemukan.' });
      return;
    }
    if (String(form.created_by_id || '') === user.id) {
      res.status(403).json({ error: 'Anti-self-approval: Pembuat formulir tidak dapat menyetujui pengajuannya sendiri.', code: 403 });
      return;
    }
    const decision = req.body?.decision === 'ditolak' ? 'ditolak' : 'disetujui';
    const note = String(req.body?.note || '').trim();
    const now = new Date().toISOString();
    const nextStatus = decision === 'disetujui' ? 'aktif' : 'draft';
    db.prepare(
      'UPDATE dynamic_forms SET approval_status = ?, status = ?, approved_by_name = ?, approval_note = ?, updated_at = ? WHERE id = ?'
    ).run(decision, nextStatus, user.fullName, note, now, id);
    if (form.created_by_id) {
      createNotificationIdempotent(db, {
        userId: String(form.created_by_id),
        title: `Formulir ${decision === 'disetujui' ? 'Disetujui & Aktif' : 'Ditolak'}: ${String(form.title)}`,
        message: note || `Keputusan nasional oleh ${user.fullName}.`,
        category: 'Persetujuan',
        targetPath: '/formulir-builder',
        eventKey: `v49-form-dec:${id}:${decision}:${now.slice(0, 16)}`,
      });
    }
    writeAuditLog(db, user, 'APPROVE_DYNAMIC_FORM_V49', 'dynamic_forms', id, 'berhasil', `${decision}:${note}`);
    res.json({ ok: true, approvalStatus: decision, status: nextStatus });
  });

  app.get('/api/v49/forms/:id/invitations', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!isNationalManager(user.role) && user.role !== 'koordinator_wilayah') {
      res.status(403).json({ error: 'Akses daftar undangan formulir ditolak.', code: 403 });
      return;
    }
    const db = getDb();
    const rows = db
      .prepare('SELECT id, form_id, recipient_email, recipient_name, province_code, role_code, status, sent_at, opened_at, submitted_at, expires_at, created_at FROM form_invitations WHERE form_id = ? ORDER BY created_at DESC LIMIT 500')
      .all(String(req.params.id)) as Record<string, unknown>[];
    res.json({
      invitations: rows.map((r) => ({
        id: String(r.id),
        email: String(r.recipient_email),
        name: String(r.recipient_name || ''),
        provinceCode: r.province_code ? String(r.province_code) : null,
        roleCode: r.role_code ? String(r.role_code) : null,
        status: String(r.status),
        sentAt: r.sent_at ? String(r.sent_at) : null,
        openedAt: r.opened_at ? String(r.opened_at) : null,
        submittedAt: r.submitted_at ? String(r.submitted_at) : null,
        expiresAt: r.expires_at ? String(r.expires_at) : null,
        createdAt: String(r.created_at),
      })),
    });
  });

  app.post('/api/v49/forms/:id/invitations', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!isNationalManager(user.role) && user.role !== 'koordinator_wilayah') {
      res.status(403).json({ error: 'Hanya pengurus nasional atau koordinator wilayah yang dapat mengirim undangan email formulir.', code: 403 });
      return;
    }
    const db = getDb();
    const formId = String(req.params.id);
    const form = db.prepare('SELECT * FROM dynamic_forms WHERE id = ? LIMIT 1').get(formId) as Record<string, unknown> | undefined;
    if (!form) {
      res.status(404).json({ error: 'Formulir tidak ditemukan.' });
      return;
    }

    const b = req.body ?? {};
    const recipients: { userId?: string; email: string; name: string; provinceCode?: string | null; roleCode?: string | null }[] = [];
    const seen = new Set<string>();
    const addRec = (email: string, name: string, userId?: string, provinceCode?: string | null, roleCode?: string | null) => {
      const cleanEmail = email.trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail) || seen.has(cleanEmail)) return;
      seen.add(cleanEmail);
      recipients.push({ userId, email: cleanEmail, name: name.trim() || cleanEmail, provinceCode, roleCode });
    };

    if (Array.isArray(b.recipients)) {
      for (const r of b.recipients) {
        if (typeof r === 'string') addRec(r, '');
        else if (r && typeof r === 'object') addRec(String(r.email || ''), String(r.name || ''));
      }
    }
    if (typeof b.emailsText === 'string' && b.emailsText.trim()) {
      for (const line of b.emailsText.split(/[\r\n,;]+/)) {
        const parts = line.trim().split('|').map((s: string) => s.trim());
        if (parts[0]) addRec(parts[0], parts[1] || '');
      }
    }
    if (b.targetRole || b.targetProvince || b.targetAllActive) {
      const conds = ["account_status = 'aktif'"];
      const params: string[] = [];
      if (b.targetRole) {
        conds.push('role = ?');
        params.push(String(b.targetRole));
      }
      const effProv = user.role === 'koordinator_wilayah' ? user.provinceCode : b.targetProvince ? String(b.targetProvince) : null;
      if (effProv) {
        conds.push('province_code = ?');
        params.push(effProv);
      }
      const matchedUsers = db
        .prepare(`SELECT id, email, full_name, province_code, role FROM users WHERE ${conds.join(' AND ')} LIMIT 300`)
        .all(...params) as { id: string; email: string; full_name: string; province_code: string | null; role: string }[];
      for (const u of matchedUsers) {
        addRec(u.email, u.full_name, u.id, u.province_code, u.role);
      }
    }

    if (recipients.length === 0) {
      res.status(422).json({ error: 'Tidak ada alamat email penerima yang valid untuk diundang.' });
      return;
    }

    const baseUrl = (process.env.APP_URL || `${req.protocol}://${req.get('host') || 'satu.dutapelajarberbudaya.web.id'}`).replace(/\/$/, '');
    const customMessage = String(b.customMessage || '').trim();
    const expiresAt = b.expiresAt ? String(b.expiresAt) : form.closes_at ? String(form.closes_at) : null;
    const now = new Date().toISOString();
    let sentCount = 0;
    let failedCount = 0;

    for (const r of recipients.slice(0, 300)) {
      const invId = `finv-${crypto.randomUUID().slice(0, 10)}`;
      const rawToken = crypto.randomBytes(12).toString('hex');
      const tokenHash = sha256(rawToken);
      const formLink = `${baseUrl}/formulir/${String(form.slug)}?invite=${rawToken}`;

      db.prepare(
        `INSERT INTO form_invitations (
          id, form_id, recipient_user_id, recipient_email, recipient_name, province_code, role_code,
          token_hash, status, expires_at, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'terjadwal', ?, ?)`
      ).run(invId, formId, r.userId ?? null, r.email, r.name, r.provinceCode ?? null, r.roleCode ?? null, tokenHash, expiresAt, now);

      const emailRes = await sendTransactionalEmail(db, {
        templateCode: 'formulir_undangan_responden',
        toEmail: r.email,
        toName: r.name,
        userId: r.userId || null,
        namaProgram: String(form.title),
        tautan: formLink,
        tenggat: expiresAt || 'Sesuai jadwal formulir',
        fallbackSubject: `[SATU DPBI] Undangan Pengisian Formulir: ${String(form.title)}`,
        fallbackBody: `Yth. ${r.name},\n\nAnda diundang untuk mengisi formulir "${String(form.title)}".${customMessage ? `\n\nCatatan: ${customMessage}` : ''}\n\nBuka formulir melalui tautan resmi: ${formLink}`,
        actorId: user.id,
        actorName: user.fullName,
      });

      const finalInvStatus = emailRes.status === 'gagal' ? 'gagal' : 'terkirim';
      if (finalInvStatus === 'terkirim') sentCount += 1;
      else failedCount += 1;
      db.prepare('UPDATE form_invitations SET status = ?, sent_at = ? WHERE id = ?').run(finalInvStatus, now, invId);
    }

    writeAuditLog(db, user, 'SEND_FORM_INVITATIONS', 'dynamic_forms', formId, 'berhasil', `${sentCount} terkirim, ${failedCount} gagal`);
    res.status(201).json({ ok: true, total: recipients.length, sentCount, failedCount });
  });

  app.post('/api/v49/forms/:id/invitations/remind', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!isNationalManager(user.role) && user.role !== 'koordinator_wilayah') {
      res.status(403).json({ error: 'Akses ditolak.', code: 403 });
      return;
    }
    const db = getDb();
    const formId = String(req.params.id);
    const form = db.prepare('SELECT id, title, slug, closes_at FROM dynamic_forms WHERE id = ? LIMIT 1').get(formId) as Record<string, unknown> | undefined;
    if (!form) {
      res.status(404).json({ error: 'Formulir tidak ditemukan.' });
      return;
    }
    const pending = db
      .prepare("SELECT * FROM form_invitations WHERE form_id = ? AND status IN ('terkirim', 'dibuka', 'gagal', 'terjadwal') LIMIT 100")
      .all(formId) as Record<string, unknown>[];
    const baseUrl = (process.env.APP_URL || `${req.protocol}://${req.get('host') || 'satu.dutapelajarberbudaya.web.id'}`).replace(/\/$/, '');
    const now = new Date().toISOString();
    let reminded = 0;

    for (const inv of pending) {
      const freshRaw = crypto.randomBytes(12).toString('hex');
      db.prepare('UPDATE form_invitations SET token_hash = ? WHERE id = ?').run(sha256(freshRaw), String(inv.id));
      const formLink = `${baseUrl}/formulir/${String(form.slug)}?invite=${freshRaw}`;
      const resMail = await sendTransactionalEmail(db, {
        templateCode: 'formulir_undangan_responden',
        toEmail: String(inv.recipient_email),
        toName: String(inv.recipient_name || 'Penerima'),
        userId: inv.recipient_user_id ? String(inv.recipient_user_id) : null,
        namaProgram: String(form.title),
        tautan: formLink,
        tenggat: form.closes_at ? String(form.closes_at) : 'Segera sebelum penutupan',
        fallbackSubject: `[SATU DPBI] Pengingat Pengisian Formulir: ${String(form.title)}`,
        fallbackBody: `Yth. ${String(inv.recipient_name || 'Bapak/Ibu')},\n\nIni adalah pengingat untuk melengkapi pengisian formulir "${String(form.title)}" melalui tautan resmi: ${formLink}`,
        actorId: user.id,
        actorName: user.fullName,
      });
      if (resMail.status !== 'gagal') {
        reminded += 1;
        db.prepare("UPDATE form_invitations SET status = 'terkirim', sent_at = ? WHERE id = ?").run(now, String(inv.id));
      }
    }
    writeAuditLog(db, user, 'REMIND_FORM_INVITATIONS', 'dynamic_forms', formId, 'berhasil', `reminded=${reminded}`);
    res.json({ ok: true, reminded, checked: pending.length });
  });

  app.get('/api/v49/forms/:id/analytics', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!isNationalManager(user.role) && user.role !== 'koordinator_wilayah' && user.role !== 'duta') {
      res.status(403).json({ error: 'Akses ditolak.', code: 403 });
      return;
    }
    const db = getDb();
    const formId = String(req.params.id);
    const form = db.prepare('SELECT * FROM dynamic_forms WHERE id = ? LIMIT 1').get(formId) as Record<string, unknown> | undefined;
    if (!form) {
      res.status(404).json({ error: 'Formulir tidak ditemukan.' });
      return;
    }
    const fields = parseJsonSafe<ExtendedFormField[]>(form.fields_json, []);
    const subs = db.prepare('SELECT * FROM dynamic_form_submissions WHERE form_id = ? ORDER BY created_at DESC').all(formId) as Record<string, unknown>[];
    const invRows = db.prepare('SELECT status, COUNT(*) AS c FROM form_invitations WHERE form_id = ? GROUP BY status').all(formId) as { status: string; c: number }[];
    const invSummary: Record<string, number> = {};
    for (const r of invRows) invSummary[r.status] = Number(r.c || 0);

    const statusCounts: Record<string, number> = {};
    const provinceCounts: Record<string, number> = {};
    const fieldBreakdown: Record<string, { label: string; type: string; answered: number; distribution: Record<string, number> }> = {};

    for (const f of fields) {
      if (f.type === 'section' || f.type === 'description') continue;
      fieldBreakdown[f.key] = { label: f.label, type: f.type, answered: 0, distribution: {} };
    }

    for (const s of subs) {
      const st = String(s.status || 'diterima');
      statusCounts[st] = (statusCounts[st] || 0) + 1;
      const pv = s.province_code ? String(s.province_code) : 'NASIONAL';
      provinceCounts[pv] = (provinceCounts[pv] || 0) + 1;
      const ans = parseJsonSafe<Record<string, unknown>>(s.answers_json, {});
      for (const f of fields) {
        if (!fieldBreakdown[f.key]) continue;
        const val = ans[f.key];
        if (val === undefined || val === null || val === '') continue;
        fieldBreakdown[f.key].answered += 1;
        if (['radio', 'select', 'linear_scale', 'rating', 'consent'].includes(f.type)) {
          const k = String(val);
          fieldBreakdown[f.key].distribution[k] = (fieldBreakdown[f.key].distribution[k] || 0) + 1;
        } else if (Array.isArray(val)) {
          for (const item of val) {
            const k = String(item);
            fieldBreakdown[f.key].distribution[k] = (fieldBreakdown[f.key].distribution[k] || 0) + 1;
          }
        }
      }
    }

    res.json({
      totalSubmissions: subs.length,
      quota: form.quota != null ? Number(form.quota) : null,
      statusCounts,
      provinceCounts,
      invitations: invSummary,
      fields: Object.entries(fieldBreakdown).map(([key, v]) => ({ key, ...v })),
    });
  });

  app.get('/api/v49/forms/:id/export-xlsx', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!isNationalManager(user.role) && user.role !== 'koordinator_wilayah') {
      res.status(403).json({ error: 'Akses ekspor Excel ditolak.', code: 403 });
      return;
    }
    const db = getDb();
    const formId = String(req.params.id);
    const form = db.prepare('SELECT title, fields_json FROM dynamic_forms WHERE id = ?').get(formId) as { title: string; fields_json: string } | undefined;
    if (!form) {
      res.status(404).json({ error: 'Formulir tidak ditemukan.' });
      return;
    }
    const fields = parseJsonSafe<ExtendedFormField[]>(form.fields_json, []).filter((f) => f.type !== 'section' && f.type !== 'description');
    const statusFilter = String(req.query.status || '').trim();
    const rows = (
      user.role === 'koordinator_wilayah' && user.provinceCode
        ? db
            .prepare(
              `SELECT * FROM dynamic_form_submissions WHERE form_id = ? AND (province_code = ? OR province_code IS NULL) ${statusFilter ? 'AND status = ?' : ''} ORDER BY created_at DESC`
            )
            .all(...(statusFilter ? [formId, user.provinceCode, statusFilter] : [formId, user.provinceCode]))
        : db
            .prepare(`SELECT * FROM dynamic_form_submissions WHERE form_id = ? ${statusFilter ? 'AND status = ?' : ''} ORDER BY created_at DESC`)
            .all(...(statusFilter ? [formId, statusFilter] : [formId]))
    ) as Record<string, unknown>[];

    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Tanggapan');
    ws.addRow(['Kode', 'Nama', 'Email', 'Telepon', 'Provinsi', 'Status', 'Catatan Peninjau', 'Waktu', ...fields.map((f) => f.label || f.key)]);
    ws.getRow(1).font = { bold: true };
    for (const r of rows) {
      const answers = parseJsonSafe<Record<string, unknown>>(r.answers_json, {});
      ws.addRow([
        String(r.submission_code),
        String(r.applicant_name),
        String(r.applicant_email),
        String(r.applicant_phone || '-'),
        r.province_code ? PROVINCE_BY_CODE.get(String(r.province_code))?.name ?? String(r.province_code) : 'Nasional',
        String(r.status),
        String(r.reviewer_note || ''),
        String(r.created_at),
        ...fields.map((f) => {
          const v = answers[f.key];
          if (v && typeof v === 'object' && !Array.isArray(v)) {
            return String((v as { originalName?: string; fileName?: string; fileId?: string }).originalName || (v as { fileName?: string; fileId?: string }).fileName || (v as { fileId?: string }).fileId || '');
          }
          if (Array.isArray(v)) return v.join(', ');
          if (typeof v === 'boolean') return v ? 'Ya' : 'Tidak';
          return String(v ?? '');
        }),
      ]);
    }
    const buf = await wb.xlsx.writeBuffer();
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="tanggapan-${formId}.xlsx"`);
    res.send(Buffer.from(buf));
  });

  app.get('/api/v49/forms/:id/export-attachments', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!isNationalManager(user.role)) {
      res.status(403).json({ error: 'Hanya pengelola nasional yang dapat mengunduh bundel lampiran ZIP.', code: 403 });
      return;
    }
    const db = getDb();
    const formId = String(req.params.id);
    const subs = db.prepare('SELECT submission_code, applicant_name, answers_json FROM dynamic_form_submissions WHERE form_id = ?').all(formId) as Record<string, unknown>[];
    const zip = new JSZip();
    let count = 0;

    for (const s of subs) {
      const ans = parseJsonSafe<Record<string, unknown>>(s.answers_json, {});
      for (const val of Object.values(ans)) {
        if (val && typeof val === 'object' && !Array.isArray(val) && (val as { fileId?: string }).fileId) {
          const fileId = String((val as { fileId: string }).fileId);
          const sf = db.prepare('SELECT original_name, stored_name FROM stored_files WHERE id = ? AND is_archived = 0 LIMIT 1').get(fileId) as
            | { original_name: string; stored_name: string }
            | undefined;
          if (!sf) continue;
          const fp = path.resolve(PRIVATE_STORAGE_DIR, path.basename(sf.stored_name));
          if (fp.startsWith(PRIVATE_STORAGE_DIR + path.sep) && fs.existsSync(fp)) {
            const safeFolder = String(s.submission_code).replace(/[^a-zA-Z0-9_-]/g, '_');
            const safeName = `${safeFolder}_${sf.original_name.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
            zip.file(safeName, fs.readFileSync(fp));
            count += 1;
          }
        }
      }
    }
    if (count === 0) {
      res.status(404).json({ error: 'Belum ada lampiran berkas pada tanggapan formulir ini.' });
      return;
    }
    const zipBuf = await zip.generateAsync({ type: 'nodebuffer' });
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="lampiran-formulir-${formId}.zip"`);
    res.send(zipBuf);
  });

  app.get('/api/v49/forms/:id/export-csv', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!isNationalManager(user.role) && user.role !== 'koordinator_wilayah') {
      res.status(403).json({ error: 'Akses ditolak.', code: 403 });
      return;
    }
    const db = getDb();
    const formId = String(req.params.id);
    const form = db.prepare('SELECT fields_json FROM dynamic_forms WHERE id = ?').get(formId) as { fields_json: string } | undefined;
    const fields = parseJsonSafe<ExtendedFormField[]>(form?.fields_json, []).filter((f) => f.type !== 'section' && f.type !== 'description');
    const rows = (
      user.role === 'koordinator_wilayah' && user.provinceCode
        ? db.prepare('SELECT * FROM dynamic_form_submissions WHERE form_id = ? AND (province_code = ? OR province_code IS NULL) ORDER BY created_at DESC').all(formId, user.provinceCode)
        : db.prepare('SELECT * FROM dynamic_form_submissions WHERE form_id = ? ORDER BY created_at DESC').all(formId)
    ) as Record<string, unknown>[];
    const header = ['Kode', 'Nama', 'Email', 'Telepon', 'Provinsi', 'Status', 'Catatan', 'Waktu', ...fields.map((f) => f.label || f.key)];
    const lines = [
      header.map((h) => csvSafeCell(h)).join(','),
      ...rows.map((r) => {
        const answers = parseJsonSafe<Record<string, unknown>>(r.answers_json, {});
        return [
          r.submission_code,
          r.applicant_name,
          r.applicant_email,
          r.applicant_phone || '-',
          r.province_code ? PROVINCE_BY_CODE.get(String(r.province_code))?.name ?? String(r.province_code) : 'Nasional',
          r.status,
          r.reviewer_note || '',
          r.created_at,
          ...fields.map((f) => {
            const v = answers[f.key];
            if (v && typeof v === 'object' && !Array.isArray(v)) {
              return String((v as { originalName?: string; fileName?: string; fileId?: string }).originalName || (v as { fileName?: string; fileId?: string }).fileName || (v as { fileId?: string }).fileId || '');
            }
            if (Array.isArray(v)) return v.join('; ');
            if (typeof v === 'boolean') return v ? 'Ya' : 'Tidak';
            return String(v ?? '');
          }),
        ]
          .map((c) => csvSafeCell(String(c ?? '')))
          .join(',');
      }),
    ];
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="tanggapan-${formId}.csv"`);
    res.send('\uFEFF' + lines.join('\r\n'));
  });

  app.get('/api/v49/forms/:id/submissions', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    const db = getDb();
    const formId = String(req.params.id);
    const form = db.prepare('SELECT id, created_by_id, province_code FROM dynamic_forms WHERE id = ? LIMIT 1').get(formId) as
      | { id: string; created_by_id: string; province_code: string | null }
      | undefined;
    if (!form) {
      res.status(404).json({ error: 'Formulir tidak ditemukan.' });
      return;
    }
    const canView =
      isNationalManager(user.role) ||
      form.created_by_id === user.id ||
      (user.role === 'koordinator_wilayah' && user.provinceCode && form.province_code === user.provinceCode);
    if (!canView) {
      res.status(403).json({ error: 'Anda tidak memiliki hak melihat respons formulir ini.', code: 403 });
      return;
    }
    const rows = (
      user.role === 'koordinator_wilayah' && user.provinceCode && form.created_by_id !== user.id
        ? db
            .prepare('SELECT * FROM dynamic_form_submissions WHERE form_id = ? AND (province_code = ? OR province_code IS NULL) ORDER BY created_at DESC LIMIT 300')
            .all(formId, user.provinceCode)
        : db.prepare('SELECT * FROM dynamic_form_submissions WHERE form_id = ? ORDER BY created_at DESC LIMIT 300').all(formId)
    ) as Record<string, unknown>[];
    res.json({
      submissions: rows.map((r) => ({
        id: String(r.id),
        formId: String(r.form_id),
        referenceCode: String(r.submission_code),
        submitterName: String(r.applicant_name),
        submitterEmail: String(r.applicant_email),
        submitterPhone: String(r.applicant_phone || ''),
        provinceCode: r.province_code ? String(r.province_code) : null,
        provinceName: r.province_code ? PROVINCE_BY_CODE.get(String(r.province_code))?.name ?? String(r.province_code) : 'Nasional',
        answers: parseJsonSafe(r.answers_json, {}),
        status: String(r.status),
        reviewNote: String(r.reviewer_note || ''),
        createdAt: String(r.created_at),
      })),
    });
  });

  app.patch('/api/v49/forms/:id/submissions/:subId', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!isNationalManager(user.role) && user.role !== 'koordinator_wilayah') {
      res.status(403).json({ error: 'Akses ditolak.', code: 403 });
      return;
    }
    const db = getDb();
    const formId = String(req.params.id);
    const subId = String(req.params.subId);
    const sub = db.prepare('SELECT * FROM dynamic_form_submissions WHERE id = ? AND form_id = ?').get(subId, formId) as Record<string, unknown> | undefined;
    if (!sub) {
      res.status(404).json({ error: 'Tanggapan formulir tidak ditemukan.' });
      return;
    }
    const status = ['masuk', 'diterima', 'ditinjau', 'disetujui', 'ditolak'].includes(String(req.body?.status))
      ? String(req.body.status)
      : String(sub.status);
    const note = req.body?.reviewerNote !== undefined ? String(req.body.reviewerNote) : String(sub.reviewer_note || '');
    const now = new Date().toISOString();
    db.prepare('UPDATE dynamic_form_submissions SET status = ?, reviewer_note = ?, updated_at = ? WHERE id = ?').run(status, note, now, subId);
    db.prepare(
      `INSERT INTO form_submission_history (id, submission_id, form_id, action, status_after, actor_user_id, actor_name, note, created_at)
       VALUES (?, ?, ?, 'tinjau', ?, ?, ?, ?, ?)`
    ).run(crypto.randomUUID(), subId, formId, status, user.id, user.fullName, note, now);
    writeAuditLog(db, user, 'REVIEW_FORM_SUBMISSION_V49', 'dynamic_form_submissions', subId, 'berhasil', status);
    res.json({ ok: true, status });
  });

  // ==================== 2. GALERI NUSANTARA & WATERMARK OTOMATIS (SHARP) ====================
  app.get('/api/public/gallery', (req: Request, res: Response) => {
    const db = getDb();
    const album = String(req.query.album || '').trim();
    const province = String(req.query.province || '').trim();
    const q = String(req.query.q || '').trim().toLowerCase();
    const conds = ["is_public = 1", "moderation_status = 'disetujui'", "pii_screened = 1", "COALESCE(is_archived, 0) = 0"];
    const params: string[] = [];
    if (album) {
      conds.push('album_name = ?');
      params.push(album);
    }
    if (province) {
      conds.push('province_code = ?');
      params.push(province);
    }
    const rows = db
      .prepare(
        `SELECT id, title, caption, album_name, alt_text, sort_order, program_slug, province_code, image_url,
                private_file_id, file_id, media_type, location, activity_date, photo_credit, photographer_name,
                event_name, usage_rights, allow_download, download_count, created_at
         FROM curated_gallery WHERE ${conds.join(' AND ')}
         ORDER BY sort_order ASC, created_at DESC LIMIT 160`
      )
      .all(...params) as Record<string, unknown>[];
    let items = rows.map((r) => {
      const hasPrivate = Boolean(r.private_file_id || r.file_id);
      return {
        id: String(r.id),
        title: String(r.title),
        caption: String(r.caption || ''),
        album_name: String(r.album_name || 'Galeri Nusantara'),
        albumName: String(r.album_name || 'Galeri Nusantara'),
        alt_text: String(r.alt_text || r.title || ''),
        program_slug: r.program_slug ? String(r.program_slug) : null,
        province_code: r.province_code ? String(r.province_code) : null,
        provinceCode: r.province_code ? String(r.province_code) : null,
        provinceName: r.province_code ? PROVINCE_BY_CODE.get(String(r.province_code))?.name ?? null : 'Nasional',
        image_url: hasPrivate ? `/api/public/gallery/${String(r.id)}/view` : String(r.image_url || ''),
        imageUrl: hasPrivate ? `/api/public/gallery/${String(r.id)}/view` : String(r.image_url || ''),
        downloadUrl: Number(r.allow_download ?? 1) === 1 ? `/api/public/gallery/${String(r.id)}/download` : null,
        allowDownload: Number(r.allow_download ?? 1) === 1,
        media_type: String(r.media_type || 'image'),
        mediaType: String(r.media_type || 'image'),
        location: String(r.location || ''),
        activity_date: String(r.activity_date || ''),
        activityDate: String(r.activity_date || ''),
        photo_credit: String(r.photographer_name || r.photo_credit || ''),
        photographerName: String(r.photographer_name || r.photo_credit || ''),
        eventName: String(r.event_name || ''),
        usage_rights: String(r.usage_rights || ''),
        downloadCount: Number(r.download_count || 0),
        createdAt: String(r.created_at),
      };
    });
    if (q) {
      items = items.filter(
        (i) =>
          i.title.toLowerCase().includes(q) ||
          i.caption.toLowerCase().includes(q) ||
          i.albumName.toLowerCase().includes(q) ||
          i.location.toLowerCase().includes(q)
      );
    }
    const albums = Array.from(new Set(items.map((i) => i.albumName))).sort();
    res.json({ items, albums });
  });

  app.get('/api/public/gallery/:id/view', (req: Request, res: Response) => {
    const db = getDb();
    const id = String(req.params.id);
    const row = db.prepare('SELECT * FROM curated_gallery WHERE id = ? LIMIT 1').get(id) as Record<string, unknown> | undefined;
    if (!row || Number(row.is_archived || 0) === 1) {
      res.status(404).json({ error: 'Item galeri tidak ditemukan.' });
      return;
    }
    const isPublicItem = Number(row.is_public) === 1 && String(row.moderation_status) === 'disetujui';
    if (!isPublicItem) {
      const optAuth = resolveOptionalAuth(req as AuthenticatedRequest, res);
      if (!optAuth?.user) {
        res.status(403).json({ error: 'Dokumentasi belum dipublikasikan ke galeri umum.' });
        return;
      }
    }
    const fid = String(row.private_file_id || row.file_id || '').trim();
    if (fid && streamStoredFile(res, db, fid, false)) {
      return;
    }
    const pubPath = resolveSafePublicAssetPath(String(row.image_url || ''));
    if (pubPath) {
      res.sendFile(pubPath);
      return;
    }
    res.status(404).json({ error: 'Berkas foto galeri tidak ditemukan.' });
  });

  app.get('/api/public/gallery/:id/download', async (req: Request, res: Response) => {
    const db = getDb();
    const id = String(req.params.id);
    const row = db.prepare('SELECT * FROM curated_gallery WHERE id = ? LIMIT 1').get(id) as Record<string, unknown> | undefined;
    if (!row || Number(row.is_archived || 0) === 1) {
      res.status(404).json({ error: 'Item galeri tidak ditemukan.' });
      return;
    }
    const optAuth = resolveOptionalAuth(req as AuthenticatedRequest, res);
    const isPublicItem = Number(row.is_public) === 1 && String(row.moderation_status) === 'disetujui' && Number(row.pii_screened || 0) === 1;
    if (!isPublicItem && !optAuth?.user) {
      res.status(403).json({ error: 'Dokumentasi galeri tidak tersedia untuk unduhan publik.' });
      return;
    }
    if (Number(row.allow_download ?? 1) !== 1 && !isNationalManager(optAuth?.user?.role || '')) {
      res.status(403).json({ error: 'Pengunduhan foto ini dinonaktifkan oleh pengelola galeri.', code: 403 });
      return;
    }
    if (String(row.media_type || 'image') === 'video') {
      const fid = String(row.private_file_id || row.file_id || '').trim();
      if (fid && streamStoredFile(res, db, fid, true)) return;
      res.status(404).json({ error: 'Berkas video tidak ditemukan.' });
      return;
    }

    try {
      const wm = await getOrCreateWatermarkedGalleryImage(db, row);
      const now = new Date().toISOString();
      db.prepare('UPDATE curated_gallery SET download_count = COALESCE(download_count, 0) + 1, updated_at = ? WHERE id = ?').run(now, id);
      db.prepare(
        `INSERT INTO gallery_download_logs (id, gallery_id, user_id, user_name, downloader_ip_hash, watermark_applied, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).run(
        crypto.randomUUID(),
        id,
        optAuth?.user?.id ?? null,
        optAuth?.user?.fullName ?? 'Pengunjung Publik',
        sha256(String(req.ip || 'local')).slice(0, 24),
        wm.watermarkApplied ? 1 : 0,
        now
      );
      const safeTitle = String(row.title || 'foto-dpbi')
        .toLowerCase()
        .replace(/[^a-z0-9_-]+/g, '-')
        .slice(0, 60);
      res.setHeader('Content-Type', wm.mimeType);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Disposition', `attachment; filename="${safeTitle}-dpbi.${wm.extension}"`);
      res.send(wm.buffer);
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Gagal memproses unduhan ber-watermark.' });
    }
  });

  app.get('/api/v49/gallery', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const rows = (
      user.role === 'koordinator_wilayah' && user.provinceCode
        ? db.prepare('SELECT * FROM curated_gallery WHERE province_code = ? OR uploaded_by_id = ? ORDER BY COALESCE(is_archived, 0) ASC, sort_order ASC, created_at DESC LIMIT 200').all(user.provinceCode, user.id)
        : db.prepare('SELECT * FROM curated_gallery ORDER BY COALESCE(is_archived, 0) ASC, sort_order ASC, created_at DESC LIMIT 200').all()
    ) as Record<string, unknown>[];
    res.json({
      items: rows.map((r) => {
        const hasPrivate = Boolean(r.private_file_id || r.file_id);
        return {
          ...r,
          imageUrl: hasPrivate ? `/api/public/gallery/${String(r.id)}/view` : String(r.image_url || ''),
          albumName: String(r.album_name || 'Galeri Nusantara'),
          altText: String(r.alt_text || r.title || ''),
          allowDownload: Number(r.allow_download ?? 1) === 1,
          photographerName: String(r.photographer_name || r.photo_credit || ''),
          eventName: String(r.event_name || ''),
          downloadCount: Number(r.download_count || 0),
          isArchived: Number(r.is_archived || 0) === 1,
          provinceName: r.province_code ? PROVINCE_BY_CODE.get(String(r.province_code))?.name ?? null : 'Nasional',
        };
      }),
    });
  });

  app.post('/api/v49/gallery/upload', requireAuth, mediaUpload.single('file'), (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!isNationalManager(user.role) && user.role !== 'koordinator_wilayah') {
      res.status(403).json({ error: 'Tidak memiliki izin mengunggah foto galeri.', code: 403 });
      return;
    }
    if (!req.file) {
      res.status(422).json({ error: 'Pilih file foto (PNG, JPG, WebP) untuk galeri.' });
      return;
    }
    const magic = inspectFileMagicBytes(req.file.buffer, req.file.mimetype, req.file.originalname, { allowOfficeDocs: false, allowVideo: true });
    if (!magic.valid || (!magic.detectedMime.startsWith('image/') && !magic.detectedMime.startsWith('video/'))) {
      res.status(422).json({ error: magic.reason || 'Hanya gambar (PNG, JPG, WebP) atau video MP4/WebM yang didukung.' });
      return;
    }
    const db = getDb();
    const fileId = crypto.randomUUID();
    const ext = path.extname(req.file.originalname || '').replace(/[^a-zA-Z0-9.]/g, '').slice(0, 12) || '.jpg';
    const storedName = `${fileId}${ext}`;
    fs.mkdirSync(PRIVATE_STORAGE_DIR, { recursive: true });
    fs.writeFileSync(path.join(PRIVATE_STORAGE_DIR, storedName), req.file.buffer);
    const checksum = crypto.createHash('sha256').update(req.file.buffer).digest('hex');
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO stored_files (id, original_name, stored_name, mime_type, size_bytes, checksum_sha256, module, uploaded_by, is_archived, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 'curated_gallery', ?, 0, ?)`
    ).run(fileId, req.file.originalname, storedName, magic.detectedMime, req.file.size, checksum, user.id, now);
    writeAuditLog(db, user, 'UPLOAD_GALLERY_ORIGINAL', 'stored_files', fileId, 'berhasil', req.file.originalname);
    res.status(201).json({
      ok: true,
      fileId,
      originalName: req.file.originalname,
      mimeType: magic.detectedMime,
      sizeBytes: req.file.size,
      previewUrl: `/api/v49/media-library/file/${fileId}`,
    });
  });

  app.post('/api/v49/gallery', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!isNationalManager(user.role) && user.role !== 'koordinator_wilayah') {
      res.status(403).json({ error: 'Akses ditolak.', code: 403 });
      return;
    }
    const b = req.body ?? {};
    const title = String(b.title || '').trim();
    const privateFileId = b.privateFileId || b.fileId ? String(b.privateFileId || b.fileId).trim() : null;
    const imageUrl = String(b.imageUrl || (privateFileId ? `/api/v49/media-library/file/${privateFileId}` : '')).trim();
    if (!title || (!imageUrl && !privateFileId)) {
      res.status(422).json({ error: 'Judul dan berkas foto atau URL aset galeri wajib diisi.' });
      return;
    }
    const db = getDb();
    const id = `gal-${crypto.randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();
    const isAdmin = ['super_admin', 'wakil_super_admin', 'sekretariat_nasional'].includes(user.role);
    const piiScreened = b.piiScreened !== false ? 1 : 0;
    const modStatus = isAdmin && piiScreened ? 'disetujui' : 'menunggu';
    db.prepare(
      `INSERT INTO curated_gallery (
        id, title, caption, album_name, alt_text, sort_order, program_slug, province_code,
        image_url, file_id, private_file_id, media_type, location, activity_date,
        photo_credit, photographer_name, event_name, usage_rights, allow_download, pii_screened,
        moderation_status, is_public, uploaded_by_id, uploaded_by_name, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      title,
      String(b.caption || ''),
      String(b.albumName || 'Galeri Nusantara'),
      String(b.altText || title),
      Number(b.sortOrder ?? 10) || 10,
      b.programSlug ? String(b.programSlug) : null,
      b.provinceCode ? String(b.provinceCode) : user.provinceCode || null,
      imageUrl,
      privateFileId,
      privateFileId,
      b.mediaType === 'video' ? 'video' : 'image',
      String(b.location || ''),
      String(b.activityDate || ''),
      String(b.photoCredit || b.photographerName || user.fullName),
      String(b.photographerName || b.photoCredit || user.fullName),
      String(b.eventName || b.albumName || ''),
      String(b.usageRights || 'Hak Publikasi Internal & Publik DPBI'),
      b.allowDownload === false ? 0 : 1,
      piiScreened,
      modStatus,
      isAdmin && piiScreened ? 1 : 0,
      user.id,
      user.fullName,
      now,
      now
    );
    db.prepare(
      `INSERT INTO gallery_history (id, gallery_id, action, status_after, actor_user_id, actor_name, note, created_at)
       VALUES (?, ?, 'diunggah', ?, ?, ?, ?, ?)`
    ).run(crypto.randomUUID(), id, modStatus, user.id, user.fullName, title, now);
    writeAuditLog(db, user, 'CREATE_GALLERY_V49', 'curated_gallery', id, 'berhasil', title);
    res.status(201).json({ ok: true, id, moderationStatus: modStatus });
  });

  app.patch('/api/v49/gallery/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!isNationalManager(user.role) && user.role !== 'koordinator_wilayah') {
      res.status(403).json({ error: 'Akses ditolak.', code: 403 });
      return;
    }
    const db = getDb();
    const id = String(req.params.id);
    const existing = db.prepare('SELECT * FROM curated_gallery WHERE id = ? LIMIT 1').get(id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Item galeri tidak ditemukan.' });
      return;
    }
    const b = req.body ?? {};
    const canApprove = isNationalManager(user.role);
    const piiScreened = b.piiScreened !== undefined ? (b.piiScreened ? 1 : 0) : Number(existing.pii_screened || 0);
    const nextModStatus =
      canApprove && b.moderationStatus && ['menunggu', 'disetujui', 'ditolak', 'diarsipkan'].includes(String(b.moderationStatus))
        ? String(b.moderationStatus)
        : String(existing.moderation_status || 'menunggu');
    const nextPublic =
      b.isPublic !== undefined
        ? b.isPublic && nextModStatus === 'disetujui' && piiScreened === 1
          ? 1
          : 0
        : nextModStatus === 'disetujui' && piiScreened === 1
        ? 1
        : 0;
    const now = new Date().toISOString();
    db.prepare(
      `UPDATE curated_gallery SET
        title = COALESCE(?, title),
        caption = COALESCE(?, caption),
        album_name = COALESCE(?, album_name),
        alt_text = COALESCE(?, alt_text),
        location = COALESCE(?, location),
        activity_date = COALESCE(?, activity_date),
        photo_credit = COALESCE(?, photo_credit),
        photographer_name = COALESCE(?, photographer_name),
        event_name = COALESCE(?, event_name),
        usage_rights = COALESCE(?, usage_rights),
        allow_download = COALESCE(?, allow_download),
        is_archived = COALESCE(?, is_archived),
        pii_screened = ?,
        moderation_status = ?,
        is_public = ?,
        updated_at = ?
       WHERE id = ?`
    ).run(
      b.title !== undefined ? String(b.title).trim() : null,
      b.caption !== undefined ? String(b.caption) : null,
      b.albumName !== undefined ? String(b.albumName) : null,
      b.altText !== undefined ? String(b.altText) : null,
      b.location !== undefined ? String(b.location) : null,
      b.activityDate !== undefined ? String(b.activityDate) : null,
      b.photoCredit !== undefined ? String(b.photoCredit) : null,
      b.photographerName !== undefined ? String(b.photographerName) : null,
      b.eventName !== undefined ? String(b.eventName) : null,
      b.usageRights !== undefined ? String(b.usageRights) : null,
      b.allowDownload !== undefined ? (b.allowDownload ? 1 : 0) : null,
      b.isArchived !== undefined ? (b.isArchived ? 1 : 0) : null,
      piiScreened,
      nextModStatus,
      nextPublic,
      now,
      id
    );
    writeAuditLog(db, user, 'UPDATE_GALLERY_V49', 'curated_gallery', id, 'berhasil', `${nextModStatus}`);
    res.json({ ok: true, moderationStatus: nextModStatus, isPublic: nextPublic === 1 });
  });

  app.get('/api/v49/gallery/watermark', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!isNationalManager(user.role)) {
      res.status(403).json({ error: 'Pengaturan watermark hanya untuk pengurus/sekretariat nasional.', code: 403 });
      return;
    }
    const db = getDb();
    res.json({ config: loadWatermarkConfigFromDb(db) });
  });

  app.put('/api/v49/gallery/watermark', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!['super_admin', 'wakil_super_admin', 'sekretariat_nasional'].includes(user.role)) {
      res.status(403).json({ error: 'Hanya Super Admin / Sekretariat Nasional yang dapat menyimpan pengaturan watermark.', code: 403 });
      return;
    }
    const db = getDb();
    const current = loadWatermarkConfigFromDb(db);
    const saved = saveWatermarkConfigToDb(db, { ...current, ...(req.body ?? {}), text: '' });
    writeAuditLog(
      db,
      user,
      'UPDATE_GALLERY_WATERMARK',
      'system_settings',
      'watermark',
      'berhasil',
      `${saved.position} | skala=${saved.logoScale} | opasitas=${saved.opacity}`
    );
    res.json({ ok: true, config: saved });
  });

  app.get('/api/v49/gallery/watermark/preview', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!isNationalManager(user.role)) {
      res.status(403).json({ error: 'Akses pratinjau watermark ditolak.', code: 403 });
      return;
    }
    const db = getDb();
    try {
      const override: Record<string, unknown> = { text: '' };
      if (req.query.position !== undefined) override.position = String(req.query.position);
      if (req.query.opacity !== undefined) override.opacity = Number(req.query.opacity);
      if (req.query.logoScale !== undefined) override.logoScale = Number(req.query.logoScale);
      if (req.query.margin !== undefined) override.margin = Number(req.query.margin);
      if (req.query.enabled !== undefined) override.enabled = req.query.enabled !== 'false';
      const out = await generateWatermarkPreviewBuffer(db, override);
      res.setHeader('Content-Type', out.mimeType);
      res.setHeader('Cache-Control', 'no-store');
      res.send(out.buffer);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Gagal membuat pratinjau watermark.' });
    }
  });
}
