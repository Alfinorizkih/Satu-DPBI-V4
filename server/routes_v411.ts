import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Express, Response } from 'express';
import multer from 'multer';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import { assignPersonnelMemberCode, getDb, nextReferenceNumber, PRIVATE_STORAGE_DIR } from './db';
import {
  type AuthenticatedRequest,
  createNotificationIdempotent,
  inspectFileMagicBytes,
  requireAuth,
  requirePermission,
  sha256,
  writeActivityTimeline,
  writeAuditLog,
} from './security';
import { PROVINCE_BY_CODE } from '../src/lib/provinces';
import { csvSafeCell, hasPermission, ROLE_LABELS } from '../src/lib/rbac';
import {
  deriveCanonicalAccountStatus,
  evaluatePersonnelVerificationStatus,
} from '../src/lib/personnelSync';
import { describeMemberCodeKind, isDutaRoleCode } from '../src/lib/memberCode';
import {
  autoMapImportHeaders,
  buildImportErrorCsv,
  isUnsafeArchiveEntryPath,
  matchBulkDocumentFilename,
  validateAndNormalizeImportRows,
  type CanonicalImportField,
  type PersonnelMatchRef,
} from '../src/lib/bulkImport';
import {
  buildDistributionDedupeKey,
  generatePromoCopy,
  isEligibleForAutoPromo,
  normalizePromoContentType,
  type PromoContentType,
} from '../src/lib/publicationPromo';
import { dispatchAutomationEvent, getHostingReadinessSnapshot } from './automationEngine';
import { executeEmailCampaign, resolvePromoAudienceWithOptOut, type AudienceFilter } from './email';
import { getCallInfrastructureCapabilities } from './routes_chat';
import type { RoleCode } from '../src/lib/types';

const bulkUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 55 * 1024 * 1024, files: 100 },
});

interface StagedBulkDocFile {
  entryKey: string;
  fileName: string;
  ext: string;
  mimeType: string;
  sizeBytes: number;
  buffer: Buffer;
  matchedPersonnelId: string | null;
  matchedPersonnelName: string | null;
  matchedRoleCode: string | null;
  docKeyHint: string | null;
  matchBy: string | null;
}

const stagedBulkDocBatches = new Map<
  string,
  {
    createdAt: number;
    userId: string;
    sourceMode: 'multi_file' | 'zip_archive';
    files: StagedBulkDocFile[];
  }
>();

function cleanupExpiredBulkStages() {
  const cutoff = Date.now() - 30 * 60 * 1000;
  for (const [key, val] of stagedBulkDocBatches.entries()) {
    if (val.createdAt < cutoff) stagedBulkDocBatches.delete(key);
  }
  if (stagedBulkDocBatches.size > 20) {
    const oldestKey = stagedBulkDocBatches.keys().next().value;
    if (oldestKey) stagedBulkDocBatches.delete(oldestKey);
  }
}

function isNationalPersonnelManager(role: string): boolean {
  return ['super_admin', 'wakil_super_admin', 'penanggung_jawab', 'sekretariat_nasional', 'pengurus_nasional'].includes(
    role
  );
}

function resolveRequirementList(db: ReturnType<typeof getDb>, roleCode: string) {
  return db
    .prepare(
      `SELECT doc_key, label, is_required, category, max_size_mb, allowed_extensions, has_expiry, expires_days
       FROM role_document_requirements
       WHERE role_code = ?
       ORDER BY sort_order ASC, label ASC`
    )
    .all(roleCode) as Array<{
    doc_key: string;
    label: string;
    is_required: number;
    category?: string;
    max_size_mb?: number;
    allowed_extensions?: string;
    has_expiry?: number;
    expires_days?: number | null;
  }>;
}

function recalculatePersonnelVerification(db: ReturnType<typeof getDb>, personnelId: string, nowIso: string) {
  const person = db
    .prepare('SELECT id, role_code, docs_checklist_json, verification_status FROM personnel WHERE id = ?')
    .get(personnelId) as
    | { id: string; role_code: string; docs_checklist_json: string; verification_status: string }
    | undefined;
  if (!person) return null;

  const reqs = resolveRequirementList(db, String(person.role_code || 'duta')).map((r) => ({
    docKey: r.doc_key,
    label: r.label,
    isRequired: Number(r.is_required) === 1,
  }));
  const docs = db
    .prepare('SELECT doc_key, verification_status, file_id, drive_url, expires_at FROM personnel_documents WHERE personnel_id = ?')
    .all(personnelId) as Array<{
    doc_key: string;
    verification_status: string;
    file_id: string | null;
    drive_url: string | null;
    expires_at: string | null;
  }>;

  let checklist: Record<string, boolean> = {};
  try {
    checklist = JSON.parse(String(person.docs_checklist_json || '{}'));
  } catch {
    checklist = {};
  }

  const evalRes = evaluatePersonnelVerificationStatus(
    reqs,
    docs.map((d) => ({
      docKey: d.doc_key,
      status: d.verification_status,
      fileId: d.file_id,
      driveUrl: d.drive_url,
      expiresAt: d.expires_at,
    })),
    checklist
  );

  db.prepare('UPDATE personnel SET verification_status = ?, updated_at = ? WHERE id = ?').run(
    evalRes.recommendedStatus,
    nowIso,
    personnelId
  );

  return evalRes;
}

function loadPublicationRecord(
  db: ReturnType<typeof getDb>,
  contentType: PromoContentType,
  id: string
): {
  id: string;
  contentType: PromoContentType;
  title: string;
  subtitle: string;
  excerpt: string;
  bodyMarkdown: string;
  category: string;
  authorName: string;
  slug: string;
  status: string;
  approvalStatus: string;
  approvalStage: string;
  softDeletedAt: string | null;
  publishedAt: string | null;
  provinceCode: string | null;
} | null {
  const normType = normalizePromoContentType(String(contentType));
  if (['berita', 'artikel', 'opini', 'analisis', 'edukasi', 'ulasan'].includes(normType)) {
    const row = db
      .prepare('SELECT * FROM blog_posts WHERE id = ? LIMIT 1')
      .get(id) as Record<string, unknown> | undefined;
    if (!row) return null;
    const rawKind = String(row.article_kind || '').trim().toLowerCase();
    const resolvedType: PromoContentType = ['analisis', 'edukasi', 'ulasan'].includes(rawKind)
      ? (rawKind as PromoContentType)
      : (normalizePromoContentType(String(row.content_type || normType)) as PromoContentType);
    return {
      id: String(row.id),
      contentType: resolvedType,
      title: String(row.title || ''),
      subtitle: String(row.subtitle || ''),
      excerpt: String(row.excerpt || ''),
      bodyMarkdown: String(row.body_markdown || ''),
      category: String(row.category || ''),
      authorName: String(row.author_name || ''),
      slug: String(row.slug || row.id),
      status: String(row.status || 'draft'),
      approvalStatus: String(row.approval_stage || 'selesai') === 'selesai' ? 'disetujui' : String(row.approval_stage || ''),
      approvalStage: String(row.approval_stage || 'selesai'),
      softDeletedAt: row.soft_deleted_at ? String(row.soft_deleted_at) : null,
      publishedAt: row.published_at ? String(row.published_at) : null,
      provinceCode: row.province_code ? String(row.province_code) : null,
    };
  }
  if (normType === 'pengumuman') {
    const row = db
      .prepare('SELECT * FROM announcements WHERE id = ? LIMIT 1')
      .get(id) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      id: String(row.id),
      contentType: 'pengumuman',
      title: String(row.title || ''),
      subtitle: String(row.scope || ''),
      excerpt: String(row.body || '').slice(0, 220),
      bodyMarkdown: String(row.body || ''),
      category: String(row.priority || 'normal'),
      authorName: String(row.author_name || ''),
      slug: String(row.slug || row.id),
      status: String(row.status || 'terbit'),
      approvalStatus: String(row.status || '') === 'terbit' ? 'disetujui' : 'draft',
      approvalStage: String(row.status || '') === 'terbit' ? 'selesai' : 'draft',
      softDeletedAt: row.soft_deleted_at ? String(row.soft_deleted_at) : null,
      publishedAt: row.published_at ? String(row.published_at) : null,
      provinceCode: row.province_code ? String(row.province_code) : null,
    };
  }
  if (normType === 'dokumentasi') {
    const row = db
      .prepare('SELECT * FROM curated_gallery WHERE id = ? LIMIT 1')
      .get(id) as Record<string, unknown> | undefined;
    if (!row) return null;
    const isPub = Number(row.is_public || 0) === 1 && String(row.moderation_status || '') === 'disetujui' && Number(row.is_archived || 0) === 0;
    return {
      id: String(row.id),
      contentType: 'dokumentasi',
      title: String(row.title || ''),
      subtitle: String(row.album_name || ''),
      excerpt: String(row.caption || ''),
      bodyMarkdown: String(row.caption || ''),
      category: String(row.album_name || 'Galeri'),
      authorName: String(row.photographer_name || row.photo_credit || row.uploaded_by_name || ''),
      slug: String(row.id),
      status: isPub ? 'diterbitkan' : 'draft',
      approvalStatus: String(row.moderation_status || 'menunggu'),
      approvalStage: isPub ? 'selesai' : 'menunggu_nasional',
      softDeletedAt: Number(row.is_archived || 0) === 1 ? String(row.updated_at || '') : null,
      publishedAt: String(row.created_at || ''),
      provinceCode: row.province_code ? String(row.province_code) : null,
    };
  }
  if (normType === 'program') {
    const row = db
      .prepare('SELECT * FROM flagship_programs WHERE id = ? LIMIT 1')
      .get(id) as Record<string, unknown> | undefined;
    if (!row) return null;
    const isPub = Number(row.is_public || 0) === 1 && String(row.status || '') === 'aktif';
    return {
      id: String(row.id),
      contentType: 'program',
      title: String(row.name || ''),
      subtitle: String(row.tagline || ''),
      excerpt: String(row.description || '').slice(0, 220),
      bodyMarkdown: String(row.description || ''),
      category: String(row.bidang || 'Program Kerja'),
      authorName: String(row.lead_name || ''),
      slug: String(row.slug || row.id),
      status: isPub ? 'aktif' : 'draft',
      approvalStatus: isPub ? 'disetujui' : 'draft',
      approvalStage: isPub ? 'selesai' : 'draft',
      softDeletedAt: row.soft_deleted_at ? String(row.soft_deleted_at) : null,
      publishedAt: String(row.updated_at || ''),
      provinceCode: null,
    };
  }
  return null;
}

export function registerV411Routes(app: Express): void {
  // =========================================================================
  // 1. PERSONALIA & ACCOUNT RECONCILIATION
  // =========================================================================
  app.post(
    '/api/personnel/reconcile-accounts',
    requireAuth,
    requirePermission('personalia', 'edit'),
    (req: AuthenticatedRequest, res: Response) => {
      const user = req.authUser!;
      if (!isNationalPersonnelManager(user.role)) {
        res.status(403).json({ error: 'Hanya pengelola nasional yang berwenang menjalankan rekonsiliasi akun personalia.' });
        return;
      }
      const db = getDb();
      const now = new Date().toISOString();

      let linkedUserPairs = 0;
      let expiredInvitations = 0;
      let createdBatchHistory = 0;
      let repairedVerificationStatus = 0;

      db.exec('BEGIN IMMEDIATE;');
      try {
        // 1) Mark stale invitations as expired
        const expUpd = db
          .prepare(
            `UPDATE invitations
             SET status = 'kedaluwarsa'
             WHERE status IN ('undangan_terkirim', 'aktivasi_dibuka', 'terkirim', 'dibuka', 'siap_diundang')
               AND expires_at IS NOT NULL
               AND expires_at != ''
               AND expires_at < ?`
          )
          .run(now);
        expiredInvitations = Number(expUpd.changes || 0);

        // 2) Link personnel <-> users consistently by email when missing user_id / personnel_id
        const personnelList = db
          .prepare('SELECT id, user_id, email, batch_id, role_code, appointed_at, created_at, verification_status, docs_checklist_json FROM personnel WHERE soft_deleted_at IS NULL')
          .all() as Array<{
          id: string;
          user_id: string | null;
          email: string;
          batch_id: string;
          role_code: string;
          appointed_at: string | null;
          created_at: string;
          verification_status: string;
          docs_checklist_json: string;
        }>;

        const usersAll = db
          .prepare('SELECT id, email, personnel_id, account_status, role FROM users')
          .all() as Array<{
          id: string;
          email: string;
          personnel_id: string | null;
          account_status: string;
          role: string;
        }>;
        const userById = new Map(usersAll.map((u) => [u.id, u]));
        const userByEmail = new Map(usersAll.map((u) => [u.email.toLowerCase(), u]));

        for (const p of personnelList) {
          const matchedUser =
            (p.user_id ? userById.get(p.user_id) : undefined) || userByEmail.get(String(p.email || '').toLowerCase());
          if (matchedUser) {
            if (p.user_id !== matchedUser.id) {
              db.prepare('UPDATE personnel SET user_id = ?, updated_at = ? WHERE id = ?').run(matchedUser.id, now, p.id);
              linkedUserPairs += 1;
            }
            if (matchedUser.personnel_id !== p.id) {
              db.prepare('UPDATE users SET personnel_id = ? WHERE id = ?').run(p.id, matchedUser.id);
              linkedUserPairs += 1;
            }
          }

          // Ensure initial batch history exists
          if (p.batch_id) {
            const hasHist = db
              .prepare('SELECT id FROM personnel_batch_history WHERE personnel_id = ? LIMIT 1')
              .get(p.id);
            if (!hasHist) {
              db.prepare(
                `INSERT INTO personnel_batch_history (id, personnel_id, from_batch_id, to_batch_id, role_in_batch, action, reason, actor_name, started_at, created_at)
                 VALUES (?, ?, NULL, ?, ?, 'PENEMPATAN_AWAL', 'Sinkronisasi riwayat angkatan awal', ?, ?, ?)`
              ).run(
                `bh-sync-${crypto.randomUUID().slice(0, 10)}`,
                p.id,
                p.batch_id,
                p.role_code || 'duta',
                user.fullName,
                p.appointed_at || p.created_at || now,
                now
              );
              createdBatchHistory += 1;
            }
          }

          // Re-verify that verification_status wasn't falsely marked 'terverifikasi' with zero verified docs
          if (p.verification_status === 'terverifikasi') {
            const reqs = resolveRequirementList(db, p.role_code || 'duta');
            const requiredCount = reqs.filter((r) => Number(r.is_required) === 1).length;
            if (requiredCount > 0) {
              const docEval = recalculatePersonnelVerification(db, p.id, now);
              if (docEval && docEval.recommendedStatus !== 'terverifikasi') {
                repairedVerificationStatus += 1;
              }
            }
          }
        }

        db.exec('COMMIT;');
      } catch (err) {
        db.exec('ROLLBACK;');
        throw err;
      }

      dispatchAutomationEvent(
        db,
        'account.activated',
        'reconcile_batch',
        { actor: user.fullName, linkedUserPairs, expiredInvitations },
        now.slice(0, 16)
      );

      writeAuditLog(
        db,
        user,
        'RECONCILE_PERSONNEL_ACCOUNTS',
        'personnel',
        'bulk',
        'berhasil',
        `Tautan akun: ${linkedUserPairs}, undangan kedaluwarsa: ${expiredInvitations}, riwayat batch: ${createdBatchHistory}, perbaikan status dokumen: ${repairedVerificationStatus}`
      );

      res.json({
        ok: true,
        linkedUserPairs,
        expiredInvitations,
        createdBatchHistory,
        repairedVerificationStatus,
      });
    }
  );

  // =========================================================================
  // 2. UNLIMITED DOCUMENT TYPES CRUD (ROLE DOCUMENT REQUIREMENTS)
  // =========================================================================
  app.post(
    '/api/role-document-requirements',
    requireAuth,
    (req: AuthenticatedRequest, res: Response) => {
      const user = req.authUser!;
      if (!['super_admin', 'wakil_super_admin', 'sekretariat_nasional'].includes(user.role)) {
        res.status(403).json({ error: 'Hanya pimpinan/sekretariat nasional yang dapat menambah jenis dokumen.', code: 403 });
        return;
      }
      const b = req.body ?? {};
      const roleCode = String(b.roleCode || 'duta').trim();
      const label = String(b.label || '').trim();
      if (label.length < 2) {
        res.status(422).json({ error: 'Nama jenis dokumen wajib diisi minimal 2 karakter.' });
        return;
      }
      const rawKey = String(b.docKey || label)
        .trim()
        .replace(/[^a-zA-Z0-9]+(.)/g, (_, chr: string) => chr.toUpperCase())
        .replace(/[^a-zA-Z0-9_]/g, '');
      const docKey = rawKey || `doc_${crypto.randomBytes(3).toString('hex')}`;
      const db = getDb();
      const dup = db
        .prepare('SELECT id FROM role_document_requirements WHERE role_code = ? AND doc_key = ? LIMIT 1')
        .get(roleCode, docKey);
      if (dup) {
        res.status(409).json({ error: `Kunci dokumen "${docKey}" sudah ada pada peran ${roleCode}.` });
        return;
      }

      const id = `rdr-${crypto.randomUUID().slice(0, 10)}`;
      const now = new Date().toISOString();
      const allowedExt = String(b.allowedExtensions || 'pdf,jpg,jpeg,png,docx').trim().toLowerCase();
      const maxSizeMb = Math.max(1, Math.min(50, Number(b.maxSizeMb || 15)));
      const hasExpiry = b.hasExpiry ? 1 : 0;
      const expiresDays = hasExpiry && b.expiresDays ? Math.max(1, Number(b.expiresDays)) : null;

      db.prepare(
        `INSERT INTO role_document_requirements
         (id, role_code, doc_key, label, description, is_required, allowed_formats, allow_drive_link, sort_order,
          category, max_size_mb, allowed_extensions, has_expiry, expires_days, updated_by, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        id,
        roleCode,
        docKey,
        label,
        String(b.description || ''),
        b.isRequired !== false ? 1 : 0,
        allowedExt.toUpperCase().replace(/,/g, ' / '),
        b.allowDriveLink !== false ? 1 : 0,
        Number(b.sortOrder || 50),
        String(b.category || 'identitas'),
        maxSizeMb,
        allowedExt,
        hasExpiry,
        expiresDays,
        user.fullName,
        now
      );

      writeAuditLog(db, user, 'CREATE_DOC_REQUIREMENT', 'role_document_requirements', id, 'berhasil', `${roleCode}:${docKey} (${label})`);
      res.status(201).json({ ok: true, id, docKey, roleCode });
    }
  );

  app.patch(
    '/api/role-document-requirements/:id',
    requireAuth,
    (req: AuthenticatedRequest, res: Response) => {
      const user = req.authUser!;
      if (!['super_admin', 'wakil_super_admin', 'sekretariat_nasional'].includes(user.role)) {
        res.status(403).json({ error: 'Hanya pimpinan/sekretariat nasional yang dapat mengubah jenis dokumen.', code: 403 });
        return;
      }
      const id = String(req.params.id);
      const db = getDb();
      const existing = db.prepare('SELECT * FROM role_document_requirements WHERE id = ?').get(id) as Record<string, unknown> | undefined;
      if (!existing) {
        res.status(404).json({ error: 'Persyaratan dokumen tidak ditemukan.' });
        return;
      }
      const b = req.body ?? {};
      const now = new Date().toISOString();
      const allowedExt = b.allowedExtensions !== undefined ? String(b.allowedExtensions).toLowerCase() : String(existing.allowed_extensions || 'pdf,jpg,jpeg,png,docx');
      const hasExpiry = b.hasExpiry !== undefined ? (b.hasExpiry ? 1 : 0) : Number(existing.has_expiry || 0);
      const expiresDays = b.expiresDays !== undefined ? (b.expiresDays ? Number(b.expiresDays) : null) : (existing.expires_days != null ? Number(existing.expires_days) : null);

      db.prepare(
        `UPDATE role_document_requirements
         SET label = COALESCE(?, label),
             description = COALESCE(?, description),
             is_required = ?,
             category = COALESCE(?, category),
             max_size_mb = ?,
             allowed_extensions = ?,
             allowed_formats = ?,
             allow_drive_link = ?,
             has_expiry = ?,
             expires_days = ?,
             sort_order = ?,
             updated_by = ?,
             updated_at = ?
         WHERE id = ?`
      ).run(
        b.label !== undefined ? String(b.label).trim() : null,
        b.description !== undefined ? String(b.description) : null,
        b.isRequired !== undefined ? (b.isRequired ? 1 : 0) : Number(existing.is_required),
        b.category !== undefined ? String(b.category) : null,
        b.maxSizeMb !== undefined ? Math.max(1, Math.min(50, Number(b.maxSizeMb))) : Number(existing.max_size_mb || 15),
        allowedExt,
        allowedExt.toUpperCase().replace(/,/g, ' / '),
        b.allowDriveLink !== undefined ? (b.allowDriveLink ? 1 : 0) : Number(existing.allow_drive_link),
        hasExpiry,
        hasExpiry ? expiresDays : null,
        b.sortOrder !== undefined ? Number(b.sortOrder) : Number(existing.sort_order || 10),
        user.fullName,
        now,
        id
      );

      writeAuditLog(db, user, 'UPDATE_DOC_REQUIREMENT', 'role_document_requirements', id, 'berhasil', String(b.label || existing.label));
      res.json({ ok: true });
    }
  );

  app.get(
    '/api/role-document-requirements/:id/impact',
    requireAuth,
    (req: AuthenticatedRequest, res: Response) => {
      const db = getDb();
      const id = String(req.params.id);
      const existing = db.prepare('SELECT id, role_code, doc_key, label FROM role_document_requirements WHERE id = ?').get(id) as
        | { id: string; role_code: string; doc_key: string; label: string }
        | undefined;
      if (!existing) {
        res.status(404).json({ error: 'Persyaratan dokumen tidak ditemukan.' });
        return;
      }
      const usageCount = Number(
        (
          db
            .prepare('SELECT COUNT(*) AS c FROM personnel_documents WHERE role_code = ? AND doc_key = ?')
            .get(existing.role_code, existing.doc_key) as { c: number }
        ).c || 0
      );
      res.json({
        id: existing.id,
        roleCode: existing.role_code,
        docKey: existing.doc_key,
        label: existing.label,
        existingUploadsCount: usageCount,
        preservesUploadedFiles: true,
        warning:
          usageCount > 0
            ? `Sudah ada ${usageCount} berkas personel menggunakan jenis dokumen ini. Menghapus aturan hanya menghapus kewajiban baru; berkas terunggah tetap dipertahankan secara historis.`
            : 'Belum ada berkas personel yang menggunakan jenis dokumen ini.',
      });
    }
  );

  app.delete(
    '/api/role-document-requirements/:id',
    requireAuth,
    (req: AuthenticatedRequest, res: Response) => {
      const user = req.authUser!;
      if (!['super_admin', 'wakil_super_admin', 'sekretariat_nasional'].includes(user.role)) {
        res.status(403).json({ error: 'Hanya pimpinan/sekretariat nasional yang dapat menghapus jenis dokumen.', code: 403 });
        return;
      }
      const db = getDb();
      const id = String(req.params.id);
      const existing = db.prepare('SELECT * FROM role_document_requirements WHERE id = ?').get(id) as Record<string, unknown> | undefined;
      if (!existing) {
        res.status(404).json({ error: 'Persyaratan dokumen tidak ditemukan.' });
        return;
      }
      const usageCount = Number(
        (
          db
            .prepare('SELECT COUNT(*) AS c FROM personnel_documents WHERE role_code = ? AND doc_key = ?')
            .get(String(existing.role_code), String(existing.doc_key)) as { c: number }
        ).c || 0
      );
      // Non-destructive: remove requirement rule only, preserve personnel_documents rows
      db.prepare('DELETE FROM role_document_requirements WHERE id = ?').run(id);
      writeAuditLog(
        db,
        user,
        'DELETE_DOC_REQUIREMENT',
        'role_document_requirements',
        id,
        'berhasil',
        `Aturan ${String(existing.role_code)}:${String(existing.doc_key)} dihapus (${usageCount} dokumen terunggah tetap dipertahankan).`
      );
      res.json({ ok: true, preservedUploadedDocuments: usageCount });
    }
  );

  // =========================================================================
  // 3. PUSAT DOKUMEN PERSONALIA (CROSS-MEMBER REGISTRY, BULK UPLOAD/ZIP, BULK VERIFY)
  // =========================================================================
  app.get(
    '/api/personnel-documents',
    requireAuth,
    requirePermission('personalia', 'view'),
    (req: AuthenticatedRequest, res: Response) => {
      const user = req.authUser!;
      const db = getDb();

      let sql = `
        SELECT pd.*,
               p.full_name, p.member_number, p.reference_number, p.email, p.province_code, p.batch_id,
               b.name AS batch_name,
               sf.size_bytes, sf.checksum_sha256
        FROM personnel_documents pd
        JOIN personnel p ON p.id = pd.personnel_id
        LEFT JOIN batches b ON b.id = p.batch_id
        LEFT JOIN stored_files sf ON sf.id = pd.file_id
        WHERE p.soft_deleted_at IS NULL
      `;
      const params: string[] = [];

      if (user.role === 'koordinator_wilayah' && user.provinceCode) {
        sql += ' AND p.province_code = ?';
        params.push(user.provinceCode);
      } else if (!isNationalPersonnelManager(user.role)) {
        if (user.personnelId) {
          sql += ' AND p.id = ?';
          params.push(user.personnelId);
        } else {
          sql += ' AND 1 = 0';
        }
      } else if (req.query.provinceCode) {
        sql += ' AND p.province_code = ?';
        params.push(String(req.query.provinceCode));
      }

      if (req.query.batchId) {
        sql += ' AND p.batch_id = ?';
        params.push(String(req.query.batchId));
      }
      if (req.query.roleCode) {
        sql += ' AND p.role_code = ?';
        params.push(String(req.query.roleCode));
      }
      if (req.query.docKey) {
        sql += ' AND pd.doc_key = ?';
        params.push(String(req.query.docKey));
      }
      if (req.query.status) {
        sql += ' AND pd.verification_status = ?';
        params.push(String(req.query.status));
      }
      if (req.query.q && String(req.query.q).trim()) {
        const like = `%${String(req.query.q).trim().toLowerCase()}%`;
        sql += ` AND (LOWER(p.full_name) LIKE ? OR LOWER(p.email) LIKE ? OR LOWER(COALESCE(p.member_number, '')) LIKE ? OR LOWER(pd.label) LIKE ? OR LOWER(COALESCE(pd.file_name, '')) LIKE ?)`;
        params.push(like, like, like, like, like);
      }

      sql += ' ORDER BY pd.updated_at DESC LIMIT 400';
      const rows = db.prepare(sql).all(...params) as Record<string, unknown>[];

      const nowMs = Date.now();
      const soonMs = nowMs + 14 * 86400000;
      const expiryFilter = String(req.query.expiryFilter || 'all');

      let documents = rows.map((r) => {
        const expiresAt = r.expires_at ? String(r.expires_at) : null;
        const expMs = expiresAt ? Date.parse(expiresAt) : NaN;
        const expiryState = !Number.isFinite(expMs)
          ? 'none'
          : expMs < nowMs
          ? 'expired'
          : expMs <= soonMs
          ? 'expiring_soon'
          : 'valid';
        const rawCode = String(r.member_number || '');
        const codeKind = describeMemberCodeKind(rawCode);
        return {
          id: String(r.id),
          personnelId: String(r.personnel_id),
          fullName: String(r.full_name),
          email: String(r.email),
          displayCode: rawCode,
          codeKind: codeKind.kind,
          referenceNumber: String(r.reference_number),
          roleCode: String(r.role_code),
          provinceCode: String(r.province_code),
          provinceName: PROVINCE_BY_CODE.get(String(r.province_code))?.name ?? String(r.province_code),
          batchId: String(r.batch_id || ''),
          batchName: String(r.batch_name || r.batch_id || ''),
          docKey: String(r.doc_key),
          label: String(r.label),
          sourceType: String(r.source_type || 'file'),
          fileId: r.file_id ? String(r.file_id) : null,
          fileName: r.file_name ? String(r.file_name) : null,
          mimeType: r.mime_type ? String(r.mime_type) : null,
          sizeBytes: Number(r.size_bytes || 0),
          driveUrl: r.drive_url ? String(r.drive_url) : null,
          verificationStatus: String(r.verification_status),
          verificationNote: r.verification_note ? String(r.verification_note) : null,
          revisionRequestedReason: r.revision_requested_reason ? String(r.revision_requested_reason) : null,
          verifiedBy: r.verified_by ? String(r.verified_by) : null,
          verifiedAt: r.verified_at ? String(r.verified_at) : null,
          versionNumber: Number(r.version_number || 1),
          expiresAt,
          expiryState,
          createdAt: String(r.created_at),
          updatedAt: String(r.updated_at),
        };
      });

      if (expiryFilter === 'expired') {
        documents = documents.filter((d) => d.expiryState === 'expired');
      } else if (expiryFilter === 'expiring_soon') {
        documents = documents.filter((d) => d.expiryState === 'expiring_soon' || d.expiryState === 'expired');
      }

      const requirements = db
        .prepare('SELECT * FROM role_document_requirements ORDER BY role_code ASC, sort_order ASC')
        .all() as Record<string, unknown>[];

      const summary = {
        total: documents.length,
        menunggu: documents.filter((d) => d.verificationStatus === 'menunggu_verifikasi').length,
        terverifikasi: documents.filter((d) => d.verificationStatus === 'terverifikasi').length,
        revisi: documents.filter((d) => d.verificationStatus === 'perlu_revisi' || d.verificationStatus === 'ditolak').length,
        kedaluwarsa: documents.filter((d) => d.expiryState === 'expired' || d.expiryState === 'expiring_soon').length,
      };

      res.json({
        documents,
        summary,
        requirements: requirements.map((q) => ({
          id: String(q.id),
          roleCode: String(q.role_code),
          docKey: String(q.doc_key),
          label: String(q.label),
          category: String(q.category || 'identitas'),
          isRequired: Number(q.is_required) === 1,
          maxSizeMb: Number(q.max_size_mb || 15),
          allowedExtensions: String(q.allowed_extensions || 'pdf,jpg,jpeg,png,docx'),
          hasExpiry: Number(q.has_expiry || 0) === 1,
          expiresDays: q.expires_days != null ? Number(q.expires_days) : null,
        })),
      });
    }
  );

  app.get(
    '/api/personnel-documents/:docId/history',
    requireAuth,
    requirePermission('personalia', 'view'),
    (req: AuthenticatedRequest, res: Response) => {
      const user = req.authUser!;
      const db = getDb();
      const docId = String(req.params.docId);
      const doc = db
        .prepare('SELECT pd.id, pd.personnel_id, p.province_code FROM personnel_documents pd JOIN personnel p ON p.id = pd.personnel_id WHERE pd.id = ?')
        .get(docId) as { id: string; personnel_id: string; province_code: string } | undefined;
      if (!doc) {
        res.status(404).json({ error: 'Dokumen personalia tidak ditemukan.' });
        return;
      }
      const allowed =
        isNationalPersonnelManager(user.role) ||
        user.personnelId === doc.personnel_id ||
        (user.role === 'koordinator_wilayah' && user.provinceCode === doc.province_code);
      if (!allowed) {
        res.status(403).json({ error: 'Akses riwayat dokumen ditolak.' });
        return;
      }
      const versions = db
        .prepare('SELECT * FROM personnel_document_versions WHERE document_id = ? ORDER BY version_number DESC')
        .all(docId) as Record<string, unknown>[];
      res.json({
        versions: versions.map((v) => ({
          id: String(v.id),
          versionNumber: Number(v.version_number || 1),
          sourceType: String(v.source_type || 'upload'),
          fileId: v.file_id ? String(v.file_id) : null,
          fileName: String(v.file_name || ''),
          driveUrl: String(v.drive_url || ''),
          uploadedByName: String(v.uploaded_by_name || ''),
          note: String(v.note || ''),
          createdAt: String(v.created_at),
        })),
      });
    }
  );

  app.post(
    '/api/personnel-documents/bulk-verify',
    requireAuth,
    requirePermission('personalia', 'edit'),
    (req: AuthenticatedRequest, res: Response) => {
      const user = req.authUser!;
      const b = req.body ?? {};
      const docIds = Array.isArray(b.docIds) ? (b.docIds as unknown[]).map((x) => String(x)).filter(Boolean) : [];
      const status = ['terverifikasi', 'perlu_revisi', 'ditolak', 'menunggu_verifikasi'].includes(String(b.status))
        ? String(b.status)
        : '';
      const note = String(b.note || '').trim();

      if (docIds.length === 0 || !status) {
        res.status(422).json({ error: 'Pilih minimal 1 dokumen dan status verifikasi yang valid.' });
        return;
      }
      if ((status === 'perlu_revisi' || status === 'ditolak') && note.length < 4) {
        res.status(422).json({ error: 'Catatan revisi/penolakan minimal 4 karakter wajib diisi.' });
        return;
      }

      const db = getDb();
      const now = new Date().toISOString();
      const touchedPersonnel = new Set<string>();
      let updatedCount = 0;

      db.exec('BEGIN IMMEDIATE;');
      try {
        for (const docId of docIds) {
          const row = db
            .prepare(
              `SELECT pd.id, pd.personnel_id, pd.label, p.province_code, p.user_id
               FROM personnel_documents pd
               JOIN personnel p ON p.id = pd.personnel_id
               WHERE pd.id = ?`
            )
            .get(docId) as
            | { id: string; personnel_id: string; label: string; province_code: string; user_id: string | null }
            | undefined;
          if (!row) continue;
          if (user.role === 'koordinator_wilayah' && user.provinceCode !== row.province_code) continue;

          db.prepare(
            `UPDATE personnel_documents
             SET verification_status = ?,
                 verification_note = ?,
                 revision_requested_reason = ?,
                 verified_by = ?,
                 verified_by_id = ?,
                 verified_at = ?,
                 updated_at = ?
             WHERE id = ?`
          ).run(
            status,
            note || null,
            status === 'perlu_revisi' || status === 'ditolak' ? note : null,
            user.fullName,
            user.id,
            now,
            now,
            docId
          );
          touchedPersonnel.add(row.personnel_id);
          updatedCount += 1;

          dispatchAutomationEvent(
            db,
            'document.reviewed',
            row.personnel_id,
            { docId, docLabel: row.label, status, userId: row.user_id, note },
            `${docId}:${status}:${now.slice(0, 16)}`
          );
        }

        for (const persId of touchedPersonnel) {
          recalculatePersonnelVerification(db, persId, now);
        }

        db.exec('COMMIT;');
      } catch (err) {
        db.exec('ROLLBACK;');
        throw err;
      }

      writeAuditLog(
        db,
        user,
        'BULK_VERIFY_PERSONNEL_DOCS',
        'personnel_documents',
        `${updatedCount}_docs`,
        'berhasil',
        `Status -> ${status}. Catatan: ${note || '-'}`
      );

      res.json({
        ok: true,
        updatedCount,
        affectedPersonnelCount: touchedPersonnel.size,
        status,
      });
    }
  );

  app.post(
    '/api/personnel-documents/bulk-upload-match',
    requireAuth,
    requirePermission('personalia', 'edit'),
    bulkUpload.array('files', 100),
    async (req: AuthenticatedRequest, res: Response) => {
      const user = req.authUser!;
      const uploadedFiles = (req.files as Express.Multer.File[] | undefined) || [];
      if (uploadedFiles.length === 0) {
        res.status(422).json({ error: 'Unggah minimal 1 berkas dokumen atau arsip .zip.' });
        return;
      }

      cleanupExpiredBulkStages();
      const db = getDb();

      let persQuery = 'SELECT id, member_number, reference_number, email, full_name, role_code, province_code FROM personnel WHERE soft_deleted_at IS NULL';
      const qParams: string[] = [];
      if (user.role === 'koordinator_wilayah' && user.provinceCode) {
        persQuery += ' AND province_code = ?';
        qParams.push(user.provinceCode);
      }
      const persRows = db.prepare(persQuery).all(...qParams) as Array<{
        id: string;
        member_number: string;
        reference_number: string;
        email: string;
        full_name: string;
        role_code: string;
      }>;
      const matchRefs: PersonnelMatchRef[] = persRows.map((p) => ({
        id: p.id,
        memberNumber: p.member_number,
        referenceNumber: p.reference_number,
        email: p.email,
        fullName: p.full_name,
        roleCode: p.role_code,
      }));

      const knownKeys = Array.from(
        new Set(
          (db.prepare('SELECT DISTINCT doc_key FROM role_document_requirements').all() as Array<{ doc_key: string }>).map(
            (r) => r.doc_key
          )
        )
      );

      const stagedFiles: StagedBulkDocFile[] = [];
      const rejectedEntries: Array<{ fileName: string; reason: string }> = [];
      let sourceMode: 'multi_file' | 'zip_archive' = 'multi_file';

      const MAX_ZIP_ENTRIES = 200;
      const MAX_ZIP_UNCOMPRESSED_BYTES = 50 * 1024 * 1024;
      const ALLOWED_EXTS = new Set(['pdf', 'jpg', 'jpeg', 'png', 'docx']);

      for (const f of uploadedFiles) {
        const lowerName = f.originalname.toLowerCase();
        if (lowerName.endsWith('.zip')) {
          sourceMode = 'zip_archive';
          let zip: JSZip;
          try {
            zip = await JSZip.loadAsync(f.buffer);
          } catch {
            res.status(422).json({ error: `Arsip ZIP "${f.originalname}" rusak atau tidak dapat dibaca.` });
            return;
          }
          const entries = Object.values(zip.files).filter((entry) => !entry.dir);
          if (entries.length > MAX_ZIP_ENTRIES) {
            res.status(422).json({ error: `Arsip ZIP melebihi batas maksimum ${MAX_ZIP_ENTRIES} berkas.` });
            return;
          }
          let totalUncompressed = 0;
          for (const entry of entries) {
            const rawEntryPath =
              (entry as unknown as { unsafeOriginalName?: string }).unsafeOriginalName || entry.name;
            if (isUnsafeArchiveEntryPath(rawEntryPath) || isUnsafeArchiveEntryPath(entry.name)) {
              rejectedEntries.push({ fileName: rawEntryPath, reason: 'Jalur arsip tidak aman (path traversal ditolak).' });
              continue;
            }
            const base = entry.name.split('/').pop() || entry.name;
            if (base.startsWith('._') || base.startsWith('.DS_Store')) continue;
            const ext = path.extname(base).replace('.', '').toLowerCase();
            if (!ALLOWED_EXTS.has(ext)) {
              rejectedEntries.push({ fileName: base, reason: `Ekstensi .${ext || '?'} tidak didukung.` });
              continue;
            }
            const buf = await entry.async('nodebuffer');
            totalUncompressed += buf.length;
            if (totalUncompressed > MAX_ZIP_UNCOMPRESSED_BYTES) {
              res.status(422).json({ error: 'Total ukuran isi arsip ZIP melampaui batas aman 50 MB.' });
              return;
            }
            const guessedMime =
              ext === 'pdf'
                ? 'application/pdf'
                : ext === 'docx'
                ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
                : `image/${ext === 'jpg' ? 'jpeg' : ext}`;
            const magic = inspectFileMagicBytes(buf, guessedMime, base, { allowOfficeDocs: true });
            if (!magic.valid) {
              rejectedEntries.push({ fileName: base, reason: 'Signature magic-bytes berkas tidak valid.' });
              continue;
            }
            const matched = matchBulkDocumentFilename(base, matchRefs, knownKeys);
            stagedFiles.push({
              entryKey: `entry-${crypto.randomUUID().slice(0, 8)}`,
              fileName: matched.safeFileName,
              ext,
              mimeType: magic.detectedMime,
              sizeBytes: buf.length,
              buffer: buf,
              matchedPersonnelId: matched.matchedPersonnel?.id || null,
              matchedPersonnelName: matched.matchedPersonnel?.fullName || null,
              matchedRoleCode: matched.matchedPersonnel?.roleCode || null,
              docKeyHint: matched.docKeyHint || 'dokumenPendukung',
              matchBy: matched.matchBy,
            });
          }
        } else {
          const ext = path.extname(f.originalname).replace('.', '').toLowerCase();
          if (!ALLOWED_EXTS.has(ext)) {
            rejectedEntries.push({ fileName: f.originalname, reason: `Ekstensi .${ext || '?'} tidak didukung.` });
            continue;
          }
          const magic = inspectFileMagicBytes(f.buffer, f.mimetype || 'application/octet-stream', f.originalname, { allowOfficeDocs: true });
          if (!magic.valid) {
            rejectedEntries.push({ fileName: f.originalname, reason: 'Signature magic-bytes berkas tidak valid.' });
            continue;
          }
          const matched = matchBulkDocumentFilename(f.originalname, matchRefs, knownKeys);
          stagedFiles.push({
            entryKey: `entry-${crypto.randomUUID().slice(0, 8)}`,
            fileName: matched.safeFileName,
            ext,
            mimeType: magic.detectedMime,
            sizeBytes: f.buffer.length,
            buffer: f.buffer,
            matchedPersonnelId: matched.matchedPersonnel?.id || null,
            matchedPersonnelName: matched.matchedPersonnel?.fullName || null,
            matchedRoleCode: matched.matchedPersonnel?.roleCode || null,
            docKeyHint: matched.docKeyHint || 'dokumenPendukung',
            matchBy: matched.matchBy,
          });
        }
      }

      const stagingToken = `blkdoc-${crypto.randomUUID()}`;
      stagedBulkDocBatches.set(stagingToken, {
        createdAt: Date.now(),
        userId: user.id,
        sourceMode,
        files: stagedFiles,
      });

      res.json({
        ok: true,
        stagingToken,
        sourceMode,
        totalFiles: stagedFiles.length,
        matchedCount: stagedFiles.filter((s) => Boolean(s.matchedPersonnelId)).length,
        unmatchedCount: stagedFiles.filter((s) => !s.matchedPersonnelId).length,
        rejectedEntries,
        items: stagedFiles.map(({ buffer: _b, ...rest }) => rest),
      });
    }
  );

  app.post(
    '/api/personnel-documents/bulk-upload-commit',
    requireAuth,
    requirePermission('personalia', 'edit'),
    (req: AuthenticatedRequest, res: Response) => {
      const user = req.authUser!;
      const b = req.body ?? {};
      const stagingToken = String(b.stagingToken || '');
      const staged = stagedBulkDocBatches.get(stagingToken);
      if (!staged || staged.userId !== user.id) {
        res.status(404).json({ error: 'Sesi pratinjau unggah massal tidak ditemukan atau telah kedaluwarsa.' });
        return;
      }

      const mappings = Array.isArray(b.mappings) ? b.mappings : [];
      if (mappings.length === 0) {
        res.status(422).json({ error: 'Pilih minimal 1 berkas yang sudah dipasangkan ke personel.' });
        return;
      }

      const fileMap = new Map(staged.files.map((f) => [f.entryKey, f]));
      const db = getDb();
      fs.mkdirSync(PRIVATE_STORAGE_DIR, { recursive: true });
      const now = new Date().toISOString();
      const touchedPersonnel = new Set<string>();
      const committedSummary: Array<{ fileName: string; personnelId: string; docKey: string; documentId: string; versionNumber: number }> = [];

      db.exec('BEGIN IMMEDIATE;');
      try {
        for (const m of mappings as Array<Record<string, unknown>>) {
          const entryKey = String(m.entryKey || '');
          const personnelId = String(m.personnelId || '').trim();
          const docKey = String(m.docKey || 'dokumenPendukung').trim();
          const stagedFile = fileMap.get(entryKey);
          if (!stagedFile || !personnelId) continue;

          const person = db
            .prepare('SELECT id, role_code, province_code, docs_checklist_json FROM personnel WHERE id = ? AND soft_deleted_at IS NULL')
            .get(personnelId) as
            | { id: string; role_code: string; province_code: string; docs_checklist_json: string }
            | undefined;
          if (!person) continue;
          if (user.role === 'koordinator_wilayah' && user.provinceCode !== person.province_code) continue;

          const reqMeta = db
            .prepare('SELECT label, has_expiry, expires_days FROM role_document_requirements WHERE role_code = ? AND doc_key = ? LIMIT 1')
            .get(person.role_code, docKey) as { label: string; has_expiry: number; expires_days: number | null } | undefined;

          const label = String(m.label || reqMeta?.label || docKey);
          let expiresAt = m.expiresAt ? String(m.expiresAt) : null;
          if (!expiresAt && reqMeta?.has_expiry && reqMeta.expires_days) {
            expiresAt = new Date(Date.now() + Number(reqMeta.expires_days) * 86400000).toISOString().slice(0, 10);
          }

          const storedId = `file-${crypto.randomUUID().slice(0, 12)}`;
          const storedName = `${Date.now()}-${storedId}.${stagedFile.ext}`;
          fs.writeFileSync(path.join(PRIVATE_STORAGE_DIR, storedName), stagedFile.buffer);

          db.prepare(
            `INSERT INTO stored_files (id, original_name, stored_name, mime_type, size_bytes, checksum_sha256, module, uploaded_by, is_archived, created_at)
             VALUES (?, ?, ?, ?, ?, ?, 'personalia', ?, 0, ?)`
          ).run(
            storedId,
            stagedFile.fileName,
            storedName,
            stagedFile.mimeType,
            stagedFile.sizeBytes,
            sha256(stagedFile.buffer),
            user.fullName,
            now
          );

          const existingDoc = db
            .prepare('SELECT id, version_number FROM personnel_documents WHERE personnel_id = ? AND doc_key = ? LIMIT 1')
            .get(personnelId, docKey) as { id: string; version_number: number } | undefined;

          let documentId = '';
          let versionNumber = 1;
          if (existingDoc) {
            documentId = existingDoc.id;
            versionNumber = Number(existingDoc.version_number || 1) + 1;
            db.prepare(
              `UPDATE personnel_documents
               SET source_type = 'file',
                   file_id = ?,
                   file_name = ?,
                   mime_type = ?,
                   verification_status = 'menunggu_verifikasi',
                   verification_note = NULL,
                   revision_requested_reason = NULL,
                   version_number = ?,
                   expires_at = COALESCE(?, expires_at),
                   uploaded_by = ?,
                   updated_at = ?
               WHERE id = ?`
            ).run(storedId, stagedFile.fileName, stagedFile.mimeType, versionNumber, expiresAt, user.fullName, now, documentId);
          } else {
            documentId = `pdoc-${crypto.randomUUID().slice(0, 12)}`;
            db.prepare(
              `INSERT INTO personnel_documents
               (id, personnel_id, role_code, doc_key, label, source_type, file_id, file_name, mime_type,
                verification_status, version_number, expires_at, uploaded_by, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, 'file', ?, ?, ?, 'menunggu_verifikasi', 1, ?, ?, ?, ?)`
            ).run(
              documentId,
              personnelId,
              person.role_code,
              docKey,
              label,
              storedId,
              stagedFile.fileName,
              stagedFile.mimeType,
              expiresAt,
              user.fullName,
              now,
              now
            );
          }

          db.prepare(
            `INSERT INTO personnel_document_versions
             (id, document_id, personnel_id, doc_key, version_number, source_type, file_id, file_name, drive_url, uploaded_by_id, uploaded_by_name, note, created_at)
             VALUES (?, ?, ?, ?, ?, 'file', ?, ?, '', ?, ?, ?, ?)`
          ).run(
            `dv-${crypto.randomUUID().slice(0, 10)}`,
            documentId,
            personnelId,
            docKey,
            versionNumber,
            storedId,
            stagedFile.fileName,
            user.id,
            user.fullName,
            String(m.note || `Unggah massal (${staged.sourceMode})`),
            now
          );

          let checklist: Record<string, boolean> = {};
          try {
            checklist = JSON.parse(String(person.docs_checklist_json || '{}'));
          } catch {
            checklist = {};
          }
          checklist[docKey] = true;
          db.prepare('UPDATE personnel SET docs_checklist_json = ?, updated_at = ? WHERE id = ?').run(
            JSON.stringify(checklist),
            now,
            personnelId
          );
          touchedPersonnel.add(personnelId);

          committedSummary.push({
            fileName: stagedFile.fileName,
            personnelId,
            docKey,
            documentId,
            versionNumber,
          });
        }

        for (const persId of touchedPersonnel) {
          recalculatePersonnelVerification(db, persId, now);
        }

        const batchLogId = `bdimp-${crypto.randomUUID().slice(0, 10)}`;
        db.prepare(
          `INSERT INTO bulk_doc_import_batches
           (id, source_mode, total_files, matched_count, unmatched_count, committed_count, summary_json, actor_id, actor_name, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          batchLogId,
          staged.sourceMode,
          staged.files.length,
          staged.files.filter((f) => Boolean(f.matchedPersonnelId)).length,
          staged.files.filter((f) => !f.matchedPersonnelId).length,
          committedSummary.length,
          JSON.stringify(committedSummary),
          user.id,
          user.fullName,
          now
        );

        db.exec('COMMIT;');
      } catch (err) {
        db.exec('ROLLBACK;');
        throw err;
      }

      stagedBulkDocBatches.delete(stagingToken);
      writeAuditLog(
        db,
        user,
        'BULK_UPLOAD_PERSONNEL_DOCS',
        'personnel_documents',
        stagingToken,
        'berhasil',
        `${committedSummary.length} berkas dokumen diunggah ke ${touchedPersonnel.size} personel (${staged.sourceMode}).`
      );

      res.status(201).json({
        ok: true,
        committedCount: committedSummary.length,
        affectedPersonnelCount: touchedPersonnel.size,
        committed: committedSummary,
      });
    }
  );

  // =========================================================================
  // 4. BATCHES / ANGKATAN INTEGRATED WORKSPACE
  // =========================================================================
  app.get(
    '/api/batches/:id',
    requireAuth,
    requirePermission('angkatan', 'view'),
    (req: AuthenticatedRequest, res: Response) => {
      const user = req.authUser!;
      const db = getDb();
      const batchId = String(req.params.id);
      const batch = db.prepare('SELECT * FROM batches WHERE id = ? LIMIT 1').get(batchId) as Record<string, unknown> | undefined;
      if (!batch) {
        res.status(404).json({ error: 'Angkatan tidak ditemukan.' });
        return;
      }

      let memSql = `
        SELECT p.*, u.id AS linked_user_id, u.account_status AS user_account_status
        FROM personnel p
        LEFT JOIN users u ON u.id = p.user_id OR LOWER(u.email) = LOWER(p.email)
        WHERE p.batch_id = ? AND p.soft_deleted_at IS NULL
      `;
      const memParams: string[] = [batchId];
      if (user.role === 'koordinator_wilayah' && user.provinceCode) {
        memSql += ' AND p.province_code = ?';
        memParams.push(user.provinceCode);
      }
      memSql += ' ORDER BY p.full_name ASC';
      const rawMembers = db.prepare(memSql).all(...memParams) as Record<string, unknown>[];

      const mapMember = (r: Record<string, unknown>) => {
        const rawCode = String(r.member_number || '');
        const rawRole = String(r.role_code || 'duta');
        const codeMeta = describeMemberCodeKind(rawCode);
        const acct = deriveCanonicalAccountStatus({
          user: r.linked_user_id
            ? {
                id: String(r.linked_user_id),
                account_status: r.user_account_status ? String(r.user_account_status) : 'aktif',
                role: rawRole,
              }
            : null,
        });
        return {
          id: String(r.id),
          fullName: String(r.full_name),
          email: String(r.email),
          displayCode: rawCode,
          memberNumber: isDutaRoleCode(rawRole) && !rawCode.startsWith('STAF-') ? rawCode : '',
          staffCode: !isDutaRoleCode(rawRole) || rawCode.startsWith('STAF-') ? rawCode : '',
          codeKind: codeMeta.kind,
          referenceNumber: String(r.reference_number),
          roleCode: rawRole,
          roleLabel: ROLE_LABELS[rawRole as RoleCode] || rawRole,
          positionTitle: String(r.position_title || ''),
          bidang: String(r.bidang || ''),
          provinceCode: String(r.province_code),
          provinceName: PROVINCE_BY_CODE.get(String(r.province_code))?.name ?? String(r.province_code),
          regency: String(r.regency || ''),
          schoolName: String(r.school_name || ''),
          personnelStatus: String(r.personnel_status || 'aktif'),
          verificationStatus: String(r.verification_status || 'menunggu_verifikasi'),
          accountStatus: acct.accountStatus,
          hasAccount: acct.hasAccount,
          appointedAt: String(r.appointed_at || ''),
          archivedAt: r.archived_at ? String(r.archived_at) : null,
        };
      };

      const members = rawMembers.map(mapMember);
      const aktif = members.filter((m) => m.personnelStatus === 'aktif' && !m.archivedAt);
      const alumni = members.filter((m) => m.personnelStatus === 'alumni' || m.roleCode === 'alumni');
      const nonaktif = members.filter(
        (m) => m.personnelStatus === 'nonaktif' || m.personnelStatus === 'diarsipkan' || Boolean(m.archivedAt)
      );

      // Eks pengurus includes personnel whose current or historical role in this batch was non-duta and are now alumni/nonaktif or moved
      const historyRows = db
        .prepare(
          `SELECT h.*, p.full_name, p.member_number, p.email, p.province_code, p.role_code AS current_role, p.personnel_status AS current_status
           FROM personnel_batch_history h
           JOIN personnel p ON p.id = h.personnel_id
           WHERE h.to_batch_id = ? OR h.from_batch_id = ?
           ORDER BY h.created_at DESC`
        )
        .all(batchId, batchId) as Record<string, unknown>[];

      const eksMap = new Map<string, Record<string, unknown>>();
      for (const m of members) {
        if (!isDutaRoleCode(m.roleCode) && (m.personnelStatus !== 'aktif' || m.archivedAt)) {
          eksMap.set(m.id, {
            id: m.id,
            fullName: m.fullName,
            email: m.email,
            displayCode: m.displayCode,
            roleCode: m.roleCode,
            roleLabel: m.roleLabel,
            positionTitle: m.positionTitle,
            provinceName: m.provinceName,
            personnelStatus: m.personnelStatus,
            note: 'Eks Pengurus pada Angkatan',
          });
        }
      }
      for (const h of historyRows) {
        const pid = String(h.personnel_id);
        const histRole = String(h.role_in_batch || '');
        if (!isDutaRoleCode(histRole) && !eksMap.has(pid)) {
          const isFormer =
            String(h.from_batch_id || '') === batchId ||
            String(h.current_status || '') !== 'aktif' ||
            String(h.current_role || '') === 'alumni';
          if (isFormer) {
            eksMap.set(pid, {
              id: pid,
              fullName: String(h.full_name),
              email: String(h.email),
              displayCode: String(h.member_number || ''),
              roleCode: histRole,
              roleLabel: ROLE_LABELS[histRole as RoleCode] || histRole,
              positionTitle: String(h.reason || 'Riwayat Pengurus Angkatan'),
              provinceName: PROVINCE_BY_CODE.get(String(h.province_code))?.name ?? String(h.province_code),
              personnelStatus: String(h.current_status || 'alumni'),
              note: `Riwayat ${String(h.action)} (${String(h.started_at || '').slice(0, 10)})`,
            });
          }
        }
      }

      // Province & structure distribution
      const provAgg = new Map<string, { provinceCode: string; provinceName: string; total: number; active: number; verified: number }>();
      const bidangAgg = new Map<string, number>();
      const roleAgg = new Map<string, number>();
      for (const m of members) {
        const curProv = provAgg.get(m.provinceCode) || {
          provinceCode: m.provinceCode,
          provinceName: m.provinceName,
          total: 0,
          active: 0,
          verified: 0,
        };
        curProv.total += 1;
        if (m.personnelStatus === 'aktif' && !m.archivedAt) curProv.active += 1;
        if (m.verificationStatus === 'terverifikasi') curProv.verified += 1;
        provAgg.set(m.provinceCode, curProv);

        const bd = m.bidang || 'Umum';
        bidangAgg.set(bd, (bidangAgg.get(bd) || 0) + 1);
        roleAgg.set(m.roleLabel, (roleAgg.get(m.roleLabel) || 0) + 1);
      }

      // Activities: proposals, LKL, calendar events
      const proposals = db
        .prepare("SELECT id, reference_number, title, status, province_code, event_date AS start_date, created_at FROM proposals WHERE batch_id = ? AND soft_deleted_at IS NULL ORDER BY created_at DESC LIMIT 80")
        .all(batchId) as Record<string, unknown>[];
      const lkls = db
        .prepare(
          `SELECT l.id, l.reference_number, l.activity_name, l.status, l.province_code, l.event_date AS activity_date, l.participant_count AS participants_count
           FROM lkl_reports l
           JOIN proposals p ON p.id = l.proposal_id
           WHERE p.batch_id = ? AND l.soft_deleted_at IS NULL
           ORDER BY l.created_at DESC LIMIT 80`
        )
        .all(batchId) as Record<string, unknown>[];
      const events = db
        .prepare('SELECT id, title, category, start_at, end_at, province_code, location FROM calendar_events WHERE batch_id = ? ORDER BY start_at DESC LIMIT 60')
        .all(batchId) as Record<string, unknown>[];

      // Documents in batch
      const batchDocs = db
        .prepare(
          `SELECT pd.id, pd.personnel_id, p.full_name, pd.doc_key, pd.label, pd.verification_status, pd.file_name, pd.updated_at
           FROM personnel_documents pd
           JOIN personnel p ON p.id = pd.personnel_id
           WHERE p.batch_id = ? AND p.soft_deleted_at IS NULL
           ORDER BY pd.updated_at DESC LIMIT 120`
        )
        .all(batchId) as Record<string, unknown>[];

      // Batch announcements
      const batchAnnouncements = db
        .prepare('SELECT * FROM announcements WHERE batch_id = ? AND soft_deleted_at IS NULL ORDER BY published_at DESC LIMIT 40')
        .all(batchId) as Record<string, unknown>[];

      res.json({
        batch: {
          id: String(batch.id),
          batchNumber: Number(batch.batch_number),
          name: String(batch.name),
          openedAt: String(batch.opened_at),
          closedAt: String(batch.closed_at),
          briefingAt: String(batch.briefing_at),
          termStartsAt: String(batch.term_starts_at),
          termEndsAt: String(batch.term_ends_at),
          durationMonths: Number(batch.duration_months),
          status: String(batch.status),
        },
        stats: {
          totalMembers: members.length,
          activeCount: aktif.length,
          alumniCount: alumni.length,
          nonaktifCount: nonaktif.length,
          eksPengurusCount: eksMap.size,
          verifiedDocsCount: members.filter((m) => m.verificationStatus === 'terverifikasi').length,
          activeAccountCount: members.filter((m) => m.accountStatus === 'aktif').length,
          proposalCount: proposals.length,
          lklCount: lkls.length,
          provinceCount: provAgg.size,
        },
        segments: {
          aktif,
          alumni,
          nonaktif,
          eksPengurus: Array.from(eksMap.values()),
        },
        orgStructure: {
          byBidang: Array.from(bidangAgg.entries()).map(([name, count]) => ({ name, count })),
          byRole: Array.from(roleAgg.entries()).map(([name, count]) => ({ name, count })),
        },
        provinceDistribution: Array.from(provAgg.values()).sort((a, b) => b.total - a.total),
        activities: {
          proposals: proposals.map((p) => ({
            id: String(p.id),
            referenceNumber: String(p.reference_number),
            title: String(p.title),
            status: String(p.status),
            provinceName: PROVINCE_BY_CODE.get(String(p.province_code))?.name ?? String(p.province_code),
            startDate: String(p.start_date || ''),
          })),
          lkls: lkls.map((l) => ({
            id: String(l.id),
            referenceNumber: String(l.reference_number),
            title: String(l.activity_name),
            status: String(l.status),
            provinceName: PROVINCE_BY_CODE.get(String(l.province_code))?.name ?? String(l.province_code),
            activityDate: String(l.activity_date || ''),
            participantsCount: Number(l.participants_count || 0),
          })),
          events: events.map((e) => ({
            id: String(e.id),
            title: String(e.title),
            category: String(e.category),
            startAt: String(e.start_at),
            location: String(e.location || ''),
          })),
        },
        documents: batchDocs.map((d) => ({
          id: String(d.id),
          personnelId: String(d.personnel_id),
          fullName: String(d.full_name),
          docKey: String(d.doc_key),
          label: String(d.label),
          verificationStatus: String(d.verification_status),
          fileName: d.file_name ? String(d.file_name) : null,
          updatedAt: String(d.updated_at),
        })),
        announcements: batchAnnouncements.map((a) => ({
          id: String(a.id),
          title: String(a.title),
          body: String(a.body),
          priority: String(a.priority || 'normal'),
          authorName: String(a.author_name || ''),
          publishedAt: String(a.published_at || ''),
          status: String(a.status || 'terbit'),
        })),
        history: historyRows.map((h) => ({
          id: String(h.id),
          personnelId: String(h.personnel_id),
          fullName: String(h.full_name),
          displayCode: String(h.member_number || ''),
          fromBatchId: h.from_batch_id ? String(h.from_batch_id) : null,
          toBatchId: String(h.to_batch_id),
          roleInBatch: String(h.role_in_batch || 'duta'),
          action: String(h.action || 'TRANSFER'),
          reason: String(h.reason || ''),
          actorName: String(h.actor_name || ''),
          startedAt: String(h.started_at || ''),
          endedAt: h.ended_at ? String(h.ended_at) : null,
          createdAt: String(h.created_at),
        })),
      });
    }
  );

  app.post(
    '/api/batches/:id/members',
    requireAuth,
    requirePermission('angkatan', 'edit'),
    (req: AuthenticatedRequest, res: Response) => {
      const user = req.authUser!;
      const batchId = String(req.params.id);
      const b = req.body ?? {};
      const ids = Array.isArray(b.personnelIds)
        ? (b.personnelIds as unknown[]).map((x) => String(x)).filter(Boolean)
        : b.personnelId
        ? [String(b.personnelId)]
        : [];
      if (ids.length === 0) {
        res.status(422).json({ error: 'Pilih minimal 1 personel untuk dihubungkan atau dipindahkan ke angkatan ini.' });
        return;
      }

      const db = getDb();
      const batch = db.prepare('SELECT id, name FROM batches WHERE id = ? LIMIT 1').get(batchId) as
        | { id: string; name: string }
        | undefined;
      if (!batch) {
        res.status(404).json({ error: 'Angkatan tujuan tidak ditemukan.' });
        return;
      }

      const roleInBatch = b.roleInBatch ? String(b.roleInBatch) : null;
      const reason = String(b.reason || `Penempatan / transfer ke ${batch.name}`).trim();
      const now = new Date().toISOString();
      let transferredCount = 0;

      db.exec('BEGIN IMMEDIATE;');
      try {
        for (const pid of ids) {
          const person = db
            .prepare('SELECT id, batch_id, role_code, province_code, user_id FROM personnel WHERE id = ? AND soft_deleted_at IS NULL')
            .get(pid) as
            | { id: string; batch_id: string; role_code: string; province_code: string; user_id: string | null }
            | undefined;
          if (!person) continue;
          if (user.role === 'koordinator_wilayah' && user.provinceCode !== person.province_code) continue;

          const fromBatch = person.batch_id || null;
          const nextRole = roleInBatch || person.role_code || 'duta';
          // Preserve immutable member_number!
          db.prepare('UPDATE personnel SET batch_id = ?, role_code = ?, updated_at = ? WHERE id = ?').run(
            batchId,
            nextRole,
            now,
            pid
          );
          if (person.user_id) {
            db.prepare('UPDATE users SET batch_id = ? WHERE id = ?').run(batchId, person.user_id);
          }

          db.prepare(
            'UPDATE personnel_batch_history SET ended_at = ? WHERE personnel_id = ? AND ended_at IS NULL'
          ).run(now, pid);

          db.prepare(
            `INSERT INTO personnel_batch_history
             (id, personnel_id, from_batch_id, to_batch_id, role_in_batch, action, reason, actor_name, started_at, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).run(
            `bh-${crypto.randomUUID().slice(0, 10)}`,
            pid,
            fromBatch,
            batchId,
            nextRole,
            fromBatch && fromBatch !== batchId ? 'TRANSFER' : 'PENEMPATAN',
            reason,
            user.fullName,
            now,
            now
          );
          transferredCount += 1;
        }
        db.exec('COMMIT;');
      } catch (err) {
        db.exec('ROLLBACK;');
        throw err;
      }

      writeAuditLog(
        db,
        user,
        'LINK_BATCH_MEMBERS',
        'batch',
        batchId,
        'berhasil',
        `${transferredCount} personel ditautkan/dipindahkan ke ${batch.name}. Alasan: ${reason}`
      );
      res.json({ ok: true, batchId, transferredCount });
    }
  );

  app.post(
    '/api/batches/:id/import',
    requireAuth,
    requirePermission('angkatan', 'edit'),
    bulkUpload.single('file'),
    async (req: AuthenticatedRequest, res: Response) => {
      const user = req.authUser!;
      const batchId = String(req.params.id);
      const db = getDb();
      const batch = db.prepare('SELECT id, name FROM batches WHERE id = ? LIMIT 1').get(batchId) as
        | { id: string; name: string }
        | undefined;
      if (!batch) {
        res.status(404).json({ error: 'Angkatan tidak ditemukan.' });
        return;
      }

      let rawRows: Record<string, unknown>[] = [];
      let headers: string[] = [];

      if (req.file) {
        const lower = req.file.originalname.toLowerCase();
        if (lower.endsWith('.xlsx')) {
          const wb = new ExcelJS.Workbook();
          await wb.xlsx.load(req.file.buffer as any);
          const ws = wb.worksheets[0];
          if (ws) {
            ws.getRow(1).eachCell((cell, col) => {
              headers[col - 1] = String(cell.value ?? '').trim();
            });
            ws.eachRow((row, rowNumber) => {
              if (rowNumber === 1) return;
              const obj: Record<string, unknown> = {};
              let hasVal = false;
              headers.forEach((h, idx) => {
                const cell = row.getCell(idx + 1);
                const val = cell.text ? cell.text.trim() : String(cell.value ?? '').trim();
                if (val) hasVal = true;
                obj[h] = val;
              });
              if (hasVal) rawRows.push(obj);
            });
          }
        } else {
          const text = req.file.buffer.toString('utf8').replace(/^\uFEFF/, '');
          const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
          if (lines.length >= 2) {
            const sep = lines[0].includes(';') && !lines[0].includes(',') ? ';' : ',';
            headers = lines[0].split(sep).map((h) => h.trim().replace(/^"|"$/g, ''));
            for (const line of lines.slice(1)) {
              const cols = line.split(sep).map((c) => c.trim().replace(/^"|"$/g, ''));
              const obj: Record<string, unknown> = {};
              headers.forEach((h, idx) => {
                obj[h] = cols[idx] || '';
              });
              rawRows.push(obj);
            }
          }
        }
      } else if (Array.isArray(req.body?.rows)) {
        rawRows = req.body.rows;
        headers = rawRows.length > 0 ? Object.keys(rawRows[0]) : [];
      }

      if (rawRows.length === 0) {
        res.status(422).json({ error: 'Tidak ada baris data yang dapat diproses untuk impor angkatan.' });
        return;
      }

      const linkExistingIfDuplicate = req.body?.linkExistingIfDuplicate !== false && req.body?.linkExistingIfDuplicate !== 'false';
      const existingRows = db
        .prepare('SELECT id, LOWER(email) AS email, nisn, batch_id, role_code, member_number FROM personnel WHERE soft_deleted_at IS NULL')
        .all() as Array<{ id: string; email: string; nisn: string | null; batch_id: string | null; role_code: string; member_number: string }>;
      const existingByEmail = new Map(existingRows.map((r) => [r.email, r]));
      const existingByNisn = new Map(
        existingRows.filter((r) => r.nisn && r.nisn.trim().length >= 6 && r.nisn !== '-').map((r) => [String(r.nisn).trim(), r])
      );
      const existingEmails = new Set<string>(linkExistingIfDuplicate ? [] : existingRows.map((r) => r.email));

      const headerMapping = autoMapImportHeaders(
        headers,
        req.body?.mapping && typeof req.body.mapping === 'object'
          ? (req.body.mapping as Record<string, CanonicalImportField | ''>)
          : undefined
      );
      const provinces = Array.from(PROVINCE_BY_CODE.values()).map((p) => ({ code: p.code, name: p.name }));
      const { validRows, errorRows: initialErrorRows } = validateAndNormalizeImportRows({
        rawRows,
        headerMapping,
        existingEmails,
        provinces,
        defaultBatchId: batchId,
      });

      const errorRows = [...initialErrorRows];
      const failedRowsData: Array<{ rowNumber: number; email: string; fullName: string; code: string; message: string; row: Record<string, unknown> }> = [];
      for (const err of initialErrorRows) {
        const orig = rawRows[err.rowNumber - 1] ?? {};
        failedRowsData.push({ ...err, row: orig });
      }

      const now = new Date().toISOString();
      let createdRows = 0;
      let linkedCount = 0;

      db.exec('BEGIN IMMEDIATE;');
      try {
        for (const row of validRows) {
          if (user.role === 'koordinator_wilayah' && user.provinceCode && row.provinceCode !== user.provinceCode) {
            const msg = `Di luar wilayah Koordinator (${row.provinceCode})`;
            errorRows.push({ rowNumber: row.rowNumber, email: row.email, fullName: row.fullName, code: 'forbidden_province', message: msg });
            failedRowsData.push({ rowNumber: row.rowNumber, email: row.email, fullName: row.fullName, code: 'forbidden_province', message: msg, row: rawRows[row.rowNumber - 1] ?? {} });
            continue;
          }

          const matched = existingByEmail.get(row.email.toLowerCase()) || (row.nisn ? existingByNisn.get(row.nisn) : undefined);
          if (matched) {
            if (matched.batch_id === batchId) {
              const msg = `Sudah terdaftar sebagai anggota pada ${batch.name} (tidak diduplikasi).`;
              errorRows.push({ rowNumber: row.rowNumber, email: row.email, fullName: row.fullName, code: 'duplicate_in_same_batch', message: msg });
              failedRowsData.push({ rowNumber: row.rowNumber, email: row.email, fullName: row.fullName, code: 'duplicate_in_same_batch', message: msg, row: rawRows[row.rowNumber - 1] ?? {} });
              continue;
            }
            if (!linkExistingIfDuplicate) {
              const msg = 'Email atau NISN sudah terdaftar di data master.';
              errorRows.push({ rowNumber: row.rowNumber, email: row.email, fullName: row.fullName, code: 'duplicate_in_db', message: msg });
              failedRowsData.push({ rowNumber: row.rowNumber, email: row.email, fullName: row.fullName, code: 'duplicate_in_db', message: msg, row: rawRows[row.rowNumber - 1] ?? {} });
              continue;
            }

            // Link existing master personnel record to the new batch without creating a duplicate row or altering member_number
            db.prepare('UPDATE personnel SET batch_id = ?, updated_at = ? WHERE id = ?').run(batchId, now, matched.id);
            db.prepare(
              `INSERT INTO personnel_batch_history
               (id, personnel_id, from_batch_id, to_batch_id, role_in_batch, action, reason, actor_name, started_at, created_at)
               VALUES (?, ?, ?, ?, ?, 'IMPOR_ANGKATAN_TAUTKAN', ?, ?, ?, ?)`
            ).run(
              `bh-${crypto.randomUUID().slice(0, 10)}`,
              matched.id,
              matched.batch_id,
              batchId,
              row.roleCode || matched.role_code || 'duta',
              `Penautan otomatis dari impor ${batch.name} tanpa duplikasi data induk`,
              user.fullName,
              now,
              now
            );
            linkedCount += 1;
            continue;
          }

          const id = crypto.randomUUID();
          const refNo = nextReferenceNumber(db, 'PERS');
          const memberCode = assignPersonnelMemberCode(db, row.roleCode, refNo);
          db.prepare(
            `INSERT INTO personnel (
              id, member_number, reference_number, full_name, email, phone, gender, nik, nisn,
              province_code, regency, school_name, education_level, grade_class, batch_id,
              position_title, bidang, role_code, personnel_status, verification_status,
              docs_checklist_json, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'belum_lengkap', '{}', ?, ?)`
          ).run(
            id,
            memberCode,
            refNo,
            row.fullName,
            row.email,
            row.phone,
            row.gender,
            row.nik,
            row.nisn,
            row.provinceCode,
            row.regency,
            row.schoolName,
            row.educationLevel,
            row.gradeClass,
            batchId,
            row.positionTitle,
            row.bidang,
            row.roleCode,
            row.personnelStatus,
            now,
            now
          );
          db.prepare(
            `INSERT INTO personnel_batch_history
             (id, personnel_id, from_batch_id, to_batch_id, role_in_batch, action, reason, actor_name, started_at, created_at)
             VALUES (?, ?, NULL, ?, ?, 'IMPOR_ANGKATAN', ?, ?, ?, ?)`
          ).run(
            `bh-${crypto.randomUUID().slice(0, 10)}`,
            id,
            batchId,
            row.roleCode,
            `Impor massal ke ${batch.name}`,
            user.fullName,
            now,
            now
          );
          existingByEmail.set(row.email.toLowerCase(), {
            id,
            email: row.email.toLowerCase(),
            nisn: row.nisn || null,
            batch_id: batchId,
            role_code: row.roleCode,
            member_number: memberCode,
          });
          createdRows += 1;
        }
        db.exec('COMMIT;');
      } catch (err) {
        db.exec('ROLLBACK;');
        throw err;
      }

      const committedRows = createdRows + linkedCount;
      writeAuditLog(
        db,
        user,
        'BATCH_IMPORT_MEMBERS',
        'batch',
        batchId,
        'berhasil',
        `${createdRows} baru & ${linkedCount} ditautkan ke ${batch.name} (${errorRows.length} bermasalah).`
      );

      res.status(201).json({
        ok: true,
        batchId,
        committedRows,
        createdRows,
        linkedCount,
        errorCount: errorRows.length,
        errors: errorRows,
        failedRowsData,
        errorCsv: errorRows.length > 0 ? buildImportErrorCsv(errorRows) : '',
      });
    }
  );

  app.get(
    '/api/batches/:id/export',
    requireAuth,
    requirePermission('angkatan', 'view'),
    async (req: AuthenticatedRequest, res: Response) => {
      const user = req.authUser!;
      const batchId = String(req.params.id);
      const format = String(req.query.format || 'xlsx').toLowerCase() === 'csv' ? 'csv' : 'xlsx';
      const db = getDb();
      const batch = db.prepare('SELECT id, name FROM batches WHERE id = ? LIMIT 1').get(batchId) as
        | { id: string; name: string }
        | undefined;
      if (!batch) {
        res.status(404).json({ error: 'Angkatan tidak ditemukan.' });
        return;
      }

      let sql = 'SELECT * FROM personnel WHERE batch_id = ? AND soft_deleted_at IS NULL';
      const params: string[] = [batchId];
      if (user.role === 'koordinator_wilayah' && user.provinceCode) {
        sql += ' AND province_code = ?';
        params.push(user.provinceCode);
      }
      sql += ' ORDER BY full_name ASC';
      const rows = db.prepare(sql).all(...params) as Record<string, unknown>[];

      if (format === 'csv') {
        const headers = ['Kode Anggota/Staf', 'Referensi', 'Nama Lengkap', 'Email', 'Peran', 'Provinsi', 'Kabupaten/Kota', 'Bidang', 'Status Personel', 'Status Verifikasi'];
        const csvLines = [headers.join(',')];
        for (const r of rows) {
          csvLines.push(
            [
              csvSafeCell(String(r.member_number || '')),
              csvSafeCell(String(r.reference_number || '')),
              csvSafeCell(String(r.full_name || '')),
              csvSafeCell(String(r.email || '')),
              csvSafeCell(ROLE_LABELS[String(r.role_code || 'duta') as RoleCode] || String(r.role_code || '')),
              csvSafeCell(PROVINCE_BY_CODE.get(String(r.province_code))?.name ?? String(r.province_code || '')),
              csvSafeCell(String(r.regency || '')),
              csvSafeCell(String(r.bidang || '')),
              csvSafeCell(String(r.personnel_status || '')),
              csvSafeCell(String(r.verification_status || '')),
            ].join(',')
          );
        }
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="angkatan-${batchId}.csv"`);
        res.send(`\uFEFF${csvLines.join('\n')}`);
        return;
      }

      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet(batch.name.slice(0, 30));
      ws.addRow(['Kode Anggota/Staf', 'Referensi', 'Nama Lengkap', 'Email', 'Peran', 'Provinsi', 'Kabupaten/Kota', 'Bidang', 'Status Personel', 'Status Verifikasi']);
      for (const r of rows) {
        ws.addRow([
          String(r.member_number || ''),
          String(r.reference_number || ''),
          String(r.full_name || ''),
          String(r.email || ''),
          ROLE_LABELS[String(r.role_code || 'duta') as RoleCode] || String(r.role_code || ''),
          PROVINCE_BY_CODE.get(String(r.province_code))?.name ?? String(r.province_code || ''),
          String(r.regency || ''),
          String(r.bidang || ''),
          String(r.personnel_status || ''),
          String(r.verification_status || ''),
        ]);
      }
      const buf = Buffer.from(await wb.xlsx.writeBuffer());
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="angkatan-${batchId}.xlsx"`);
      res.send(buf);
    }
  );

  app.post(
    '/api/batches/:id/announcements',
    requireAuth,
    requirePermission('angkatan', 'edit'),
    (req: AuthenticatedRequest, res: Response) => {
      const user = req.authUser!;
      const batchId = String(req.params.id);
      const b = req.body ?? {};
      const title = String(b.title || '').trim();
      const body = String(b.body || '').trim();
      if (title.length < 3 || body.length < 6) {
        res.status(422).json({ error: 'Judul dan isi pengumuman angkatan wajib diisi.' });
        return;
      }

      const db = getDb();
      const batch = db.prepare('SELECT id, name FROM batches WHERE id = ? LIMIT 1').get(batchId) as
        | { id: string; name: string }
        | undefined;
      if (!batch) {
        res.status(404).json({ error: 'Angkatan tidak ditemukan.' });
        return;
      }

      const id = `ann-batch-${crypto.randomUUID().slice(0, 8)}`;
      const now = new Date().toISOString();
      const slug = `angkatan-${batchId}-${crypto.randomBytes(2).toString('hex')}`;
      db.prepare(
        `INSERT INTO announcements (id, title, body, scope, province_code, batch_id, priority, author_name, published_at, status, slug)
         VALUES (?, ?, ?, 'angkatan', NULL, ?, ?, ?, ?, 'terbit', ?)`
      ).run(id, title, body, batchId, String(b.priority || 'normal'), user.fullName, now, slug);

      const batchUsers = db
        .prepare("SELECT id FROM users WHERE batch_id = ? AND account_status = 'aktif' LIMIT 200")
        .all(batchId) as Array<{ id: string }>;
      for (const u of batchUsers) {
        createNotificationIdempotent(db, {
          userId: u.id,
          title: `[${batch.name}] ${title}`,
          message: body.slice(0, 180),
          category: 'Pengumuman Angkatan',
          targetPath: `/angkatan/${batchId}`,
          eventKey: `ann-batch:${id}:${u.id}`,
        });
      }

      writeAuditLog(db, user, 'CREATE_BATCH_ANNOUNCEMENT', 'announcement', id, 'berhasil', `${batch.name}: ${title}`);
      res.status(201).json({ ok: true, id, slug, notifiedUsers: batchUsers.length });
    }
  );

  // =========================================================================
  // 5. UNIFIED PUBLICATION & AUTOMATED PROMOTION / DISTRIBUTION HUB
  // =========================================================================
  app.get(
    '/api/v49/publications/hub',
    requireAuth,
    (req: AuthenticatedRequest, res: Response) => {
      const db = getDb();
      const filterType = req.query.contentType ? String(req.query.contentType) : 'all';
      const statusFilter = req.query.status ? String(req.query.status) : 'all';
      const q = String(req.query.q || '').trim().toLowerCase();

      const items: Array<Record<string, unknown>> = [];

      const normFilter = filterType === 'all' ? 'all' : normalizePromoContentType(filterType);

      if (filterType === 'all' || ['berita', 'artikel', 'opini', 'analisis', 'edukasi', 'ulasan'].includes(normFilter)) {
        const posts = db
          .prepare('SELECT * FROM blog_posts WHERE soft_deleted_at IS NULL ORDER BY COALESCE(published_at, updated_at) DESC LIMIT 120')
          .all() as Record<string, unknown>[];
        for (const r of posts) {
          const ct = String(r.content_type || 'berita') as PromoContentType;
          const kind = String(r.article_kind || '').trim().toLowerCase();
          if (filterType !== 'all' && ct !== normFilter && kind !== normFilter) continue;
          const loaded = loadPublicationRecord(db, ['analisis', 'edukasi', 'ulasan'].includes(kind) ? (kind as PromoContentType) : ct, String(r.id));
          if (!loaded) continue;
          const elig = isEligibleForAutoPromo({
            contentType: loaded.contentType,
            status: loaded.status,
            approvalStatus: loaded.approvalStatus,
            approvalStage: loaded.approvalStage,
            softDeletedAt: loaded.softDeletedAt,
          });
          items.push({ ...loaded, promoEligible: elig.eligible, promoBlockedReason: elig.reason || null });
        }
      }

      if (filterType === 'all' || normFilter === 'pengumuman') {
        const anns = db
          .prepare('SELECT * FROM announcements WHERE soft_deleted_at IS NULL ORDER BY published_at DESC LIMIT 80')
          .all() as Record<string, unknown>[];
        for (const r of anns) {
          const loaded = loadPublicationRecord(db, 'pengumuman', String(r.id));
          if (!loaded) continue;
          const elig = isEligibleForAutoPromo({
            contentType: 'pengumuman',
            status: loaded.status,
            approvalStatus: loaded.approvalStatus,
            approvalStage: loaded.approvalStage,
            softDeletedAt: loaded.softDeletedAt,
          });
          items.push({ ...loaded, promoEligible: elig.eligible, promoBlockedReason: elig.reason || null });
        }
      }

      if (filterType === 'all' || normFilter === 'dokumentasi') {
        const gals = db
          .prepare('SELECT * FROM curated_gallery WHERE COALESCE(is_archived, 0) = 0 ORDER BY created_at DESC LIMIT 60')
          .all() as Record<string, unknown>[];
        for (const r of gals) {
          const loaded = loadPublicationRecord(db, 'dokumentasi', String(r.id));
          if (!loaded) continue;
          const elig = isEligibleForAutoPromo({
            contentType: 'dokumentasi',
            status: loaded.status,
            approvalStatus: loaded.approvalStatus,
            approvalStage: loaded.approvalStage,
            softDeletedAt: loaded.softDeletedAt,
          });
          items.push({ ...loaded, promoEligible: elig.eligible, promoBlockedReason: elig.reason || null });
        }
      }

      if (filterType === 'all' || normFilter === 'program') {
        const progs = db
          .prepare('SELECT * FROM flagship_programs WHERE soft_deleted_at IS NULL ORDER BY updated_at DESC LIMIT 40')
          .all() as Record<string, unknown>[];
        for (const r of progs) {
          const loaded = loadPublicationRecord(db, 'program', String(r.id));
          if (!loaded) continue;
          const elig = isEligibleForAutoPromo({
            contentType: 'program',
            status: loaded.status,
            approvalStatus: loaded.approvalStatus,
            approvalStage: loaded.approvalStage,
            softDeletedAt: loaded.softDeletedAt,
          });
          items.push({ ...loaded, promoEligible: elig.eligible, promoBlockedReason: elig.reason || null });
        }
      }

      const distRows = db
        .prepare('SELECT * FROM publication_distributions ORDER BY created_at DESC LIMIT 100')
        .all() as Record<string, unknown>[];
      const channels = db
        .prepare("SELECT id, name, room_kind, scope_province_code FROM chat_rooms WHERE soft_deleted_at IS NULL AND archived_at IS NULL AND room_kind IN ('channel', 'group') ORDER BY room_kind ASC, name ASC")
        .all() as Record<string, unknown>[];

      let filtered = items;
      if (q) {
        filtered = filtered.filter(
          (i) =>
            String(i.title || '').toLowerCase().includes(q) ||
            String(i.category || '').toLowerCase().includes(q) ||
            String(i.authorName || '').toLowerCase().includes(q)
        );
      }
      if (statusFilter === 'eligible') {
        filtered = filtered.filter((i) => Boolean(i.promoEligible));
      } else if (statusFilter === 'draft') {
        filtered = filtered.filter((i) => !i.promoEligible);
      }

      res.json({
        items: filtered,
        distributions: distRows.map((d) => ({
          id: String(d.id),
          contentType: String(d.content_type),
          contentId: String(d.content_id),
          contentTitle: String(d.content_title),
          promoTitle: String(d.promo_title),
          targetChannels: JSON.parse(String(d.target_channels_json || '[]')),
          sendEmail: Number(d.send_email) === 1,
          emailCampaignId: d.email_campaign_id ? String(d.email_campaign_id) : null,
          status: String(d.status),
          recipientCount: Number(d.recipient_count || 0),
          channelPostsCount: Number(d.channel_posts_count || 0),
          dispatchedByName: String(d.dispatched_by_name),
          createdAt: String(d.created_at),
          cancelledAt: d.cancelled_at ? String(d.cancelled_at) : null,
        })),
        availableChannels: channels.map((c) => ({
          id: String(c.id),
          name: String(c.name),
          roomKind: String(c.room_kind),
          provinceCode: c.scope_province_code ? String(c.scope_province_code) : null,
        })),
      });
    }
  );

  app.post(
    '/api/v49/publications/:contentType/:id/promo-preview',
    requireAuth,
    (req: AuthenticatedRequest, res: Response) => {
      const contentType = String(req.params.contentType) as PromoContentType;
      const id = String(req.params.id);
      const db = getDb();
      const record = loadPublicationRecord(db, contentType, id);
      if (!record) {
        res.status(404).json({ error: 'Konten publikasi tidak ditemukan.' });
        return;
      }

      const elig = isEligibleForAutoPromo({
        contentType: record.contentType,
        status: record.status,
        approvalStatus: record.approvalStatus,
        approvalStage: record.approvalStage,
        softDeletedAt: record.softDeletedAt,
      });
      if (!elig.eligible) {
        res.status(422).json({ error: elig.reason || 'Konten belum disetujui atau diterbitkan.' });
        return;
      }

      const copy = generatePromoCopy({
        id: record.id,
        contentType: record.contentType,
        title: record.title,
        subtitle: record.subtitle,
        excerpt: record.excerpt,
        bodyMarkdown: record.bodyMarkdown,
        category: record.category,
        authorName: record.authorName,
        slug: record.slug,
      });

      const b = req.body ?? {};
      const audienceFilter: AudienceFilter & { includeVerifiedPartners?: boolean } = {
        allActive: b.allActive !== false && !b.provinceCode && !b.batchId && !(Array.isArray(b.roles) && b.roles.length > 0),
        roles: Array.isArray(b.roles) ? b.roles.map((r: unknown) => String(r)) : undefined,
        provinceCode: b.provinceCode ? String(b.provinceCode) : undefined,
        batchId: b.batchId ? String(b.batchId) : undefined,
        includeVerifiedPartners: Boolean(b.includeVerifiedPartners),
      };
      const audience = resolvePromoAudienceWithOptOut(db, audienceFilter, 24);

      const channelIds = Array.isArray(b.targetChannelIds) ? (b.targetChannelIds as unknown[]).map(String) : [];
      const dedupeKey = buildDistributionDedupeKey(record.contentType, record.id, channelIds, Boolean(b.sendEmail));
      const existingDist = db
        .prepare("SELECT id, created_at FROM publication_distributions WHERE dedupe_key = ? AND status != 'dibatalkan' LIMIT 1")
        .get(dedupeKey) as { id: string; created_at: string } | undefined;

      res.json({
        ok: true,
        eligible: true,
        copy,
        audience: {
          eligibleRecipientCount: audience.recipients.length,
          totalMatched: audience.totalMatched,
          optedOutExcludedCount: audience.optedOutExcludedCount,
          cappedRecentCount: audience.cappedRecentCount,
        },
        duplicateWarning: existingDist
          ? `Promosi identik sudah dikirim hari ini (${existingDist.created_at.slice(0, 16).replace('T', ' ')}).`
          : null,
      });
    }
  );

  app.post(
    '/api/v49/publications/:contentType/:id/promo-dispatch',
    requireAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      const user = req.authUser!;
      if (!hasPermission(user.permissions, 'pengumuman', 'create') && !isNationalPersonnelManager(user.role)) {
        res.status(403).json({ error: 'Anda tidak memiliki izin mendistribusikan promosi publikasi.' });
        return;
      }

      const contentType = String(req.params.contentType) as PromoContentType;
      const id = String(req.params.id);
      const db = getDb();
      const record = loadPublicationRecord(db, contentType, id);
      if (!record) {
        res.status(404).json({ error: 'Konten publikasi tidak ditemukan.' });
        return;
      }

      const elig = isEligibleForAutoPromo({
        contentType: record.contentType,
        status: record.status,
        approvalStatus: record.approvalStatus,
        approvalStage: record.approvalStage,
        softDeletedAt: record.softDeletedAt,
      });
      if (!elig.eligible) {
        res.status(422).json({ error: elig.reason || 'Konten belum memenuhi syarat promosi otomatis.' });
        return;
      }

      const b = req.body ?? {};
      const targetChannelIds = Array.isArray(b.targetChannelIds)
        ? (b.targetChannelIds as unknown[]).map((x) => String(x)).filter(Boolean)
        : [];
      const sendEmail = Boolean(b.sendEmail);

      if (targetChannelIds.length === 0 && !sendEmail) {
        res.status(422).json({ error: 'Pilih minimal 1 channel obrolan atau aktifkan pengiriman email opt-in.' });
        return;
      }

      const dedupeKey = buildDistributionDedupeKey(record.contentType, record.id, targetChannelIds, sendEmail);
      if (!b.allowDuplicate) {
        const dup = db
          .prepare("SELECT id FROM publication_distributions WHERE dedupe_key = ? AND status != 'dibatalkan' LIMIT 1")
          .get(dedupeKey);
        if (dup) {
          res.status(409).json({ error: 'Promosi identik sudah pernah didistribusikan hari ini (duplikasi dicegah).' });
          return;
        }
      }

      const copy = generatePromoCopy({
        id: record.id,
        contentType: record.contentType,
        title: record.title,
        subtitle: record.subtitle,
        excerpt: record.excerpt,
        bodyMarkdown: record.bodyMarkdown,
        category: record.category,
        authorName: record.authorName,
        slug: record.slug,
      });

      const promoTitle = String(b.promoTitle || copy.promoTitle).trim();
      const promoSummary = String(b.promoSummary || copy.promoSummary).trim();
      const messageBody = String(b.channelMessageBody || copy.channelMessageBody).trim();
      const now = new Date().toISOString();
      let channelPostsCount = 0;

      for (const roomId of targetChannelIds) {
        const room = db
          .prepare('SELECT id FROM chat_rooms WHERE id = ? AND soft_deleted_at IS NULL AND archived_at IS NULL')
          .get(roomId) as { id: string } | undefined;
        if (!room) continue;
        db.prepare(
          `INSERT INTO chat_messages
           (id, room_id, sender_user_id, sender_name, sender_role, message_type, body, created_at)
           VALUES (?, ?, ?, ?, ?, 'text', ?, ?)`
        ).run(`cmsg-${crypto.randomUUID().slice(0, 10)}`, roomId, user.id, user.fullName, user.role, messageBody, now);
        db.prepare('UPDATE chat_rooms SET updated_at = ? WHERE id = ?').run(now, roomId);
        channelPostsCount += 1;
      }

      let emailCampaignId: string | null = null;
      let recipientCount = 0;

      if (sendEmail) {
        const audienceFilter: AudienceFilter & { includeVerifiedPartners?: boolean } = {
          allActive: b.allActive !== false && !b.provinceCode && !b.batchId && !(Array.isArray(b.roles) && b.roles.length > 0),
          roles: Array.isArray(b.roles) ? b.roles.map((r: unknown) => String(r)) : undefined,
          provinceCode: b.provinceCode ? String(b.provinceCode) : undefined,
          batchId: b.batchId ? String(b.batchId) : undefined,
          includeVerifiedPartners: Boolean(b.includeVerifiedPartners),
        };
        const resolved = resolvePromoAudienceWithOptOut(db, audienceFilter, 24);
        if (resolved.recipients.length > 0) {
          const campaignRes = await executeEmailCampaign(db, {
            title: `Promosi: ${promoTitle}`,
            subject: promoTitle,
            bodyText: `${promoTitle}\n\n${promoSummary}\n\nBaca selengkapnya: {{tautan}}`,
            campaignType: 'promosi_publikasi',
            sourceContentType: record.contentType,
            sourceContentId: record.id,
            audienceFilter,
            recipients: resolved.recipients,
            actionMode: 'send_now',
            createdBy: user.id,
            createdByName: user.fullName,
            tautan: copy.publicPath,
          });
          emailCampaignId = campaignRes.campaignId;
          recipientCount = campaignRes.totalRecipients;
        }
      }

      const distId = `pdist-${crypto.randomUUID().slice(0, 10)}`;
      db.prepare(
        `UPDATE publication_distributions
         SET status = 'diteruskan'
         WHERE content_id = ? AND status = 'siap_promosi'`
      ).run(record.id);
      db.prepare(
        `INSERT INTO publication_distributions
         (id, content_type, content_id, content_title, promo_title, promo_summary, short_description,
          target_channels_json, send_email, email_campaign_id, dedupe_key, status, recipient_count, channel_posts_count,
          dispatched_by_id, dispatched_by_name, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'selesai', ?, ?, ?, ?, ?)`
      ).run(
        distId,
        record.contentType,
        record.id,
        record.title,
        promoTitle,
        promoSummary,
        copy.shortDescription,
        JSON.stringify(targetChannelIds),
        sendEmail ? 1 : 0,
        emailCampaignId,
        dedupeKey,
        recipientCount,
        channelPostsCount,
        user.id,
        user.fullName,
        now
      );

      writeAuditLog(
        db,
        user,
        'DISPATCH_PUBLICATION_PROMO',
        record.contentType,
        record.id,
        'berhasil',
        `Channel: ${channelPostsCount}, Email Opt-in: ${recipientCount}`
      );
      writeActivityTimeline(
        db,
        record.contentType,
        record.id,
        'PROMOSI_DITERBITKAN',
        `Didistribusikan ke ${channelPostsCount} channel obrolan dan ${recipientCount} penerima email opt-in`,
        user.fullName
      );

      res.status(201).json({
        ok: true,
        distributionId: distId,
        channelPostsCount,
        recipientCount,
        emailCampaignId,
        publicPath: copy.publicPath,
      });
    }
  );

  app.post(
    '/api/v49/publications/distributions/:distId/cancel',
    requireAuth,
    (req: AuthenticatedRequest, res: Response) => {
      const user = req.authUser!;
      if (!hasPermission(user.permissions, 'pengumuman', 'edit') && !isNationalPersonnelManager(user.role)) {
        res.status(403).json({ error: 'Tidak memiliki izin membatalkan distribusi.' });
        return;
      }
      const distId = String(req.params.distId);
      const db = getDb();
      const row = db
        .prepare('SELECT id, email_campaign_id, status FROM publication_distributions WHERE id = ?')
        .get(distId) as { id: string; email_campaign_id: string | null; status: string } | undefined;
      if (!row) {
        res.status(404).json({ error: 'Riwayat distribusi tidak ditemukan.' });
        return;
      }
      const now = new Date().toISOString();
      db.prepare("UPDATE publication_distributions SET status = 'dibatalkan', cancelled_at = ? WHERE id = ?").run(now, distId);
      if (row.email_campaign_id) {
        db.prepare("UPDATE email_campaigns SET status = 'dibatalkan' WHERE id = ? AND status IN ('draft', 'dijadwalkan')").run(
          row.email_campaign_id
        );
      }
      writeAuditLog(db, user, 'CANCEL_PUBLICATION_PROMO', 'publication_distributions', distId, 'berhasil', 'Distribusi dihentikan/dibatalkan.');
      res.json({ ok: true, status: 'dibatalkan' });
    }
  );

  // =========================================================================
  // 6. V4.9 FORMS SOFT DELETE & IMPACT CHECK
  // =========================================================================
  app.get('/api/v49/forms/:id/delete-impact', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const id = String(req.params.id);
    const form = db
      .prepare('SELECT id, title, slug, status FROM dynamic_forms WHERE id = ? LIMIT 1')
      .get(id) as { id: string; title: string; slug: string; status: string } | undefined;
    if (!form) {
      res.status(404).json({ error: 'Formulir tidak ditemukan.' });
      return;
    }
    const submissionCount = Number(
      (db.prepare('SELECT COUNT(*) AS c FROM dynamic_form_submissions WHERE form_id = ?').get(id) as { c: number }).c || 0
    );
    res.json({
      id: form.id,
      title: form.title,
      slug: form.slug,
      status: form.status,
      submissionCount,
      softDeleteNote:
        submissionCount > 0
          ? `Formulir memiliki ${submissionCount} kiriman responden. Menghapus akan memindahkan formulir ke Pusat Sampah secara aman tanpa menghapus data kiriman.`
          : 'Formulir akan dipindahkan ke Pusat Sampah dan dapat dipulihkan sewaktu-waktu.',
    });
  });

  app.delete('/api/v49/forms/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    const id = String(req.params.id);
    const db = getDb();
    const form = db
      .prepare('SELECT id, title, province_code, created_by_id, soft_deleted_at FROM dynamic_forms WHERE id = ? LIMIT 1')
      .get(id) as
      | { id: string; title: string; province_code: string | null; created_by_id: string | null; soft_deleted_at: string | null }
      | undefined;
    if (!form || form.soft_deleted_at) {
      res.status(404).json({ error: 'Formulir tidak ditemukan atau sudah berada di Pusat Sampah.' });
      return;
    }
    const canDelete =
      isNationalPersonnelManager(user.role) ||
      form.created_by_id === user.id ||
      (user.role === 'koordinator_wilayah' && form.province_code === user.provinceCode);
    if (!canDelete) {
      res.status(403).json({ error: 'Anda tidak memiliki hak menghapus formulir ini.', code: 403 });
      return;
    }
    const now = new Date().toISOString();
    const reason = String((req.body ?? {}).reason || 'Dihapus melalui manajemen formulir (soft-delete).').trim();
    db.prepare(
      'UPDATE dynamic_forms SET soft_deleted_at = ?, soft_deleted_by = ?, soft_deleted_reason = ?, updated_at = ? WHERE id = ?'
    ).run(now, user.fullName, reason.slice(0, 240), now, id);

    writeAuditLog(db, user, 'SOFT_DELETE_V49_FORM', 'formulir', id, 'berhasil', `${form.title} (${reason})`);
    res.json({ ok: true, softDeletedAt: now });
  });

  // =========================================================================
  // 7. CROSS-MODULE AUTOMATION CENTER & HOSTING READINESS
  // =========================================================================
  app.get(
    '/api/system/automation/rules',
    requireAuth,
    requirePermission('sistem', 'view'),
    (_req: AuthenticatedRequest, res: Response) => {
      const db = getDb();
      const rules = db.prepare('SELECT * FROM automation_rules ORDER BY name ASC').all() as Record<string, unknown>[];
      res.json({
        rules: rules.map((r) => ({
          id: String(r.id),
          ruleKey: String(r.rule_key),
          name: String(r.name),
          description: String(r.description || ''),
          triggerEvent: String(r.trigger_event),
          actionType: String(r.action_type),
          isEnabled: Number(r.is_enabled) === 1,
          maxRetries: Number(r.max_retries || 2),
          lastTriggeredAt: r.last_triggered_at ? String(r.last_triggered_at) : null,
          totalExecutions: Number(r.total_executions || 0),
          failedExecutions: Number(r.failed_executions || 0),
          updatedAt: String(r.updated_at || ''),
        })),
      });
    }
  );

  app.patch(
    '/api/system/automation/rules/:ruleKey/toggle',
    requireAuth,
    requirePermission('sistem', 'manage'),
    (req: AuthenticatedRequest, res: Response) => {
      const user = req.authUser!;
      const ruleKey = String(req.params.ruleKey);
      const db = getDb();
      const row = db.prepare('SELECT * FROM automation_rules WHERE rule_key = ? LIMIT 1').get(ruleKey) as Record<string, unknown> | undefined;
      if (!row) {
        res.status(404).json({ error: 'Aturan otomatisasi tidak ditemukan.' });
        return;
      }
      const nextEnabled =
        req.body?.isEnabled !== undefined ? (req.body.isEnabled ? 1 : 0) : Number(row.is_enabled) === 1 ? 0 : 1;
      const now = new Date().toISOString();
      db.prepare('UPDATE automation_rules SET is_enabled = ?, updated_at = ? WHERE rule_key = ?').run(nextEnabled, now, ruleKey);
      writeAuditLog(
        db,
        user,
        'TOGGLE_AUTOMATION_RULE',
        'automation_rule',
        ruleKey,
        'berhasil',
        `${String(row.name)} -> ${nextEnabled === 1 ? 'AKTIF' : 'NONAKTIF'}`
      );
      res.json({ ok: true, ruleKey, isEnabled: nextEnabled === 1 });
    }
  );

  app.get(
    '/api/system/automation/executions',
    requireAuth,
    requirePermission('sistem', 'view'),
    (req: AuthenticatedRequest, res: Response) => {
      const db = getDb();
      const limit = Math.max(10, Math.min(200, Number(req.query.limit || 60)));
      const rows = db
        .prepare('SELECT * FROM automation_executions ORDER BY created_at DESC LIMIT ?')
        .all(limit) as Record<string, unknown>[];
      res.json({
        executions: rows.map((e) => ({
          id: String(e.id),
          ruleKey: String(e.rule_key),
          triggerEvent: String(e.trigger_event),
          targetId: String(e.target_id || ''),
          status: String(e.status),
          attemptCount: Number(e.attempt_count || 1),
          summary: String(e.summary || ''),
          errorMessage: e.error_message ? String(e.error_message) : null,
          createdAt: String(e.created_at),
          finishedAt: String(e.finished_at),
        })),
      });
    }
  );

  app.post(
    '/api/system/automation/rules/:ruleKey/trigger',
    requireAuth,
    requirePermission('sistem', 'manage'),
    (req: AuthenticatedRequest, res: Response) => {
      const user = req.authUser!;
      const ruleKey = String(req.params.ruleKey);
      const db = getDb();
      const row = db.prepare('SELECT * FROM automation_rules WHERE rule_key = ? LIMIT 1').get(ruleKey) as Record<string, unknown> | undefined;
      if (!row) {
        res.status(404).json({ error: 'Aturan otomatisasi tidak ditemukan.' });
        return;
      }
      const triggerResults = dispatchAutomationEvent(
        db,
        String(row.trigger_event),
        `manual:${user.id}`,
        { triggeredBy: user.fullName, manual: true },
        `manual-${Date.now()}`
      );
      res.json({ ok: true, results: triggerResults });
    }
  );

  app.get(
    '/api/system/hosting-readiness',
    requireAuth,
    requirePermission('sistem', 'view'),
    (_req: AuthenticatedRequest, res: Response) => {
      const snapshot = getHostingReadinessSnapshot();
      res.json({
        ok: true,
        readiness: {
          ...snapshot,
          callInfrastructure: getCallInfrastructureCapabilities(),
        },
      });
    }
  );
}
