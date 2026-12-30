import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Express, Request, Response } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import multer from 'multer';
import { getDb, PRIVATE_STORAGE_DIR } from './db';
import {
  checkOfficialDocumentDependencies,
  collectCandidateFileIdsForOfficialDoc,
  findDeletedTombstoneByPublicInput,
  findDeletedTombstoneBySha256,
  purgeUnusedStoredFilesInsideTx,
  unlinkStoredNamesSafelyAfterCommit,
} from './docLifecycleService';
import { dispatchAutomationEvent } from './automationEngine';
import { sendTransactionalEmail } from './email';
import {
  allocateNextOfficialNumber,
  commitOfficialNumberSequence,
  extractPdfStructuredData,
  generateOfficialTemplatePdf,
  generateQrPngBuffer,
  generateQrSvgWithCenterLogo,
  extractIdentifiersFromPdfBuffer,
  inspectUploadedDocx,
  inspectUploadedPdf,
  InternalSatuDpbiSignatureProvider,
  loadDefaultLetterheadConfig,
  loadLetterheadConfigById,
  mapLetterheadRow,
  previewNextOfficialNumber,
  renderPdfPagePreviewPng,
  stampSingleSignerBlockOnPdf,
  withOfficialNumberingLock,
  type PdfInspectionResult,
} from './docPdfService';
import {
  extractKopFromDocxBuffer,
  formatBeritaAcaraBodyText,
  generateBeritaAcaraDocx,
} from './docxService';
import {
  type AuthenticatedRequest,
  canAccessStoredFile,
  checkGenericThrottle,
  createNotificationIdempotent,
  idempotencyGuard,
  inspectFileMagicBytes,
  requireAuth,
  resolveOptionalAuth,
  sha256,
  verifyPassword,
  writeAuditLog,
} from './security';
import {
  buildDefaultFieldRulesForType,
  buildPublicVerificationResponse,
  buildVerificationUrl,
  DEFAULT_SIGNATURE_PLACEMENT_LANDSCAPE,
  DEFAULT_SIGNATURE_PLACEMENT_PORTRAIT,
  DOC_TYPE_MAP,
  extractVerificationIdFromInput,
  formatOfficialCertificateNumber,
  formatOfficialLetterNumber,
  formatOfficialProposalNumber,
  formatSubmissionNumber,
  generateVerificationId,
  getJakartaDateParts,
  getSequenceCategoryAndPeriod,
  isValidVerifySlug,
  OFFICIAL_DOC_FIELD_DEFINITIONS,
  OFFICIAL_DOCUMENT_TYPES,
  OFFICIAL_VERIFICATION_FOOTER_TEXT,
  type OfficialDocFieldRules,
  type OfficialDocumentKind,
  type OfficialDocumentLifecycleStatus,
  type OfficialDocumentTypeRecord,
  type OfficialNumberingKind,
  type PublicVerifyRecordInput,
  type SignaturePlacementConfig,
  type SignatureTrustLevel,
  type StampMode,
  toSafeDocumentSlug,
  validateBulkCertificateRows,
  validateVerifyQrContent,
} from '../src/lib/documentVerify';
import { PROVINCE_BY_CODE } from '../src/lib/provinces';

const pdfUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024 },
});

const batchUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024 },
});

const bulkPdfMultiUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 30 * 1024 * 1024, files: 50 },
});

function resolvePrivateFilePath(storedName: string): string | null {
  const base = path.resolve(PRIVATE_STORAGE_DIR);
  const cleanName = path.basename(String(storedName || ''));
  if (!cleanName) return null;
  const full = path.resolve(base, cleanName);
  if (!full.startsWith(base + path.sep)) return null;
  return full;
}

function savePrivatePdfBuffer(
  db: DatabaseSync,
  params: {
    buffer: Buffer;
    originalName: string;
    mimeType?: string;
    moduleName: 'dokumen_resmi' | 'dokumen_batch_zip' | 'public_media';
    uploadedBy: string;
    prefix?: string;
  }
): { fileId: string; storedName: string; fileSha256: string; sizeBytes: number } {
  const fileId = crypto.randomUUID();
  const safeBase = path
    .basename(params.originalName)
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .slice(0, 96);
  const storedName = `${params.prefix || 'doc'}-${Date.now()}-${fileId.slice(0, 8)}-${safeBase}`;
  const destPath = resolvePrivateFilePath(storedName);
  if (!destPath) {
    throw new Error('Lokasi penyimpanan berkas tidak valid.');
  }
  fs.mkdirSync(PRIVATE_STORAGE_DIR, { recursive: true });
  fs.writeFileSync(destPath, params.buffer);
  const fileSha256 = sha256(params.buffer);
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO stored_files (id, original_name, stored_name, mime_type, size_bytes, checksum_sha256, module, uploaded_by, is_archived, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`
  ).run(
    fileId,
    params.originalName,
    storedName,
    params.mimeType || 'application/pdf',
    params.buffer.length,
    fileSha256,
    params.moduleName,
    params.uploadedBy,
    now
  );
  return { fileId, storedName, fileSha256, sizeBytes: params.buffer.length };
}

function loadStoredFileBuffer(db: DatabaseSync, fileId: string): { buffer: Buffer; row: Record<string, unknown> } | null {
  const row = db.prepare('SELECT * FROM stored_files WHERE id = ?').get(fileId) as Record<string, unknown> | undefined;
  if (!row) return null;
  const full = resolvePrivateFilePath(String(row.stored_name || ''));
  if (!full || !fs.existsSync(full)) return null;
  return { buffer: fs.readFileSync(full), row };
}

function writeDocumentAudit(
  db: DatabaseSync,
  params: {
    documentId?: string | null;
    batchId?: string | null;
    action: string;
    fromStatus?: string | null;
    toStatus?: string | null;
    versionNumber?: number | null;
    actorId: string;
    actorName: string;
    actorRole: string;
    note?: string;
    metadata?: Record<string, unknown>;
  }
): void {
  db.prepare(
    `INSERT INTO document_audit_logs
     (id, document_id, batch_id, action, from_status, to_status, version_number, actor_user_id, actor_name, actor_role, note, metadata_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    crypto.randomUUID(),
    params.documentId || null,
    params.batchId || null,
    params.action,
    params.fromStatus || null,
    params.toStatus || null,
    params.versionNumber ?? null,
    params.actorId,
    params.actorName,
    params.actorRole,
    (params.note || '').slice(0, 500),
    JSON.stringify(params.metadata || {}),
    new Date().toISOString()
  );
}

function parseJsonSafe<T>(raw: unknown, fallback: T): T {
  if (!raw || typeof raw !== 'string') return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function mapOfficialDocTypeRow(row: Record<string, unknown>): OfficialDocumentTypeRecord {
  const numberingKindRaw = String(row.numbering_kind || 'surat');
  const numberingKind: OfficialNumberingKind =
    numberingKindRaw === 'proposal' || numberingKindRaw === 'sertifikat' ? numberingKindRaw : 'surat';
  const baseDef = {
    kind: String(row.kind) as OfficialDocumentKind,
    label: String(row.label),
    defaultLetterCode: String(row.default_letter_code || row.code || 'INT'),
    numberingKind,
    requiresActivityCode: Number(row.requires_activity_code || 0) === 1,
    showsRecipient: Number(row.shows_recipient ?? 1) === 1,
    showsUnitRegion: Number(row.shows_unit_region ?? 1) === 1,
    showsBatch: Number(row.shows_batch || 0) === 1,
    showsExpiry: Number(row.shows_expiry || 0) === 1,
    showsSubject: Number(row.shows_subject ?? 1) === 1,
    defaultOrientation: row.default_orientation === 'landscape' ? 'landscape' : 'portrait',
  } as const;
  const parsedRules = parseJsonSafe<Partial<OfficialDocFieldRules>>(row.field_rules_json, {});
  const mergedRules = { ...buildDefaultFieldRulesForType(baseDef), ...parsedRules } as OfficialDocFieldRules;
  const scopeRaw = String(row.scope_level || 'semua');
  return {
    ...baseDef,
    category: String(row.category || (numberingKind === 'sertifikat' ? 'sertifikat' : numberingKind === 'proposal' ? 'proposal' : 'persuratan')),
    description: String(row.description || ''),
    numberFormat: String(row.number_format || '{SEQ}/DPBI/{KODE}/{BULAN_ROMAWI}/{TAHUN}'),
    isActive: Number(row.is_active ?? 1) === 1,
    signerRules: parseJsonSafe<string[]>(row.signer_rules_json, ['super_admin', 'wakil_super_admin']),
    requiredDocs: parseJsonSafe<string[]>(row.required_docs_json, ['Berkas Draf PDF']),
    scopeLevel: scopeRaw === 'nasional' || scopeRaw === 'wilayah' ? scopeRaw : 'semua',
    fieldRules: mergedRules,
    isSystem: Number(row.is_system || 0) === 1,
    sortOrder: Number(row.sort_order || 50),
    createdAt: row.created_at ? String(row.created_at) : undefined,
    updatedAt: row.updated_at ? String(row.updated_at) : undefined,
  };
}

function listOfficialDocumentTypes(db: DatabaseSync, includeInactive = false): OfficialDocumentTypeRecord[] {
  const rows = (
    includeInactive
      ? db.prepare('SELECT * FROM official_document_types ORDER BY sort_order ASC, label ASC').all()
      : db.prepare('SELECT * FROM official_document_types WHERE is_active = 1 ORDER BY sort_order ASC, label ASC').all()
  ) as Record<string, unknown>[];
  if (rows.length > 0) {
    return rows.map(mapOfficialDocTypeRow);
  }
  return OFFICIAL_DOCUMENT_TYPES.map((def, i) => ({
    ...def,
    category: def.numberingKind === 'proposal' ? 'proposal' : def.numberingKind === 'sertifikat' ? 'sertifikat' : 'persuratan',
    description: '',
    numberFormat:
      def.numberingKind === 'sertifikat'
        ? 'DPBI/SERT/{KODE}/{BATCH}/{TAHUN}/{SEQ}'
        : def.numberingKind === 'proposal'
        ? '{SEQ}/DPBI/{KEGIATAN}/{BULAN_ROMAWI}/{TAHUN}'
        : '{SEQ}/DPBI/{KODE}/{BULAN_ROMAWI}/{TAHUN}',
    isActive: true,
    signerRules: ['super_admin', 'wakil_super_admin'],
    requiredDocs: ['Berkas Draf PDF'],
    scopeLevel: 'semua',
    fieldRules: buildDefaultFieldRulesForType(def),
    isSystem: true,
    sortOrder: i + 1,
  }));
}

function findOfficialDocumentType(db: DatabaseSync, kind: string): OfficialDocumentTypeRecord | null {
  const row = db.prepare('SELECT * FROM official_document_types WHERE kind = ? LIMIT 1').get(kind) as
    | Record<string, unknown>
    | undefined;
  if (row) return mapOfficialDocTypeRow(row);
  const fallback = DOC_TYPE_MAP.get(kind as OfficialDocumentKind);
  if (!fallback) return null;
  return {
    ...fallback,
    category: fallback.numberingKind === 'proposal' ? 'proposal' : fallback.numberingKind === 'sertifikat' ? 'sertifikat' : 'persuratan',
    description: '',
    numberFormat: '{SEQ}/DPBI/{KODE}/{BULAN_ROMAWI}/{TAHUN}',
    isActive: true,
    signerRules: ['super_admin', 'wakil_super_admin'],
    requiredDocs: ['Berkas Draf PDF'],
    scopeLevel: 'semua',
    fieldRules: buildDefaultFieldRulesForType(fallback),
    isSystem: true,
    sortOrder: 99,
  };
}

function getOfficialDocFooterText(db: DatabaseSync): string {
  try {
    const row = db
      .prepare("SELECT value FROM system_settings WHERE key = 'official_doc_footer_text' LIMIT 1")
      .get() as { value?: string } | undefined;
    const val = String(row?.value || '').trim();
    if (val.length >= 20) return val;
  } catch {
    // fallback if column/row not present yet
  }
  return OFFICIAL_VERIFICATION_FOOTER_TEXT;
}

function mapAuditActionToPublicHistory(
  action: string,
  toStatus: string | null
): { label: string; status: string | null } | null {
  const a = action.toUpperCase();
  if (a === 'CREATE_DOCUMENT_DRAFT' || a === 'CREATE_AND_SUBMIT_DOCUMENT' || a === 'SUBMIT_FOR_SUPER_ADMIN_APPROVAL') {
    return { label: 'Dokumen Diajukan untuk Peninjauan Resmi', status: toStatus || 'menunggu_persetujuan_super_admin' };
  }
  if (a === 'UPLOAD_DOCUMENT_VERSION') {
    return { label: 'Pembaruan Naskah PDF Diterima', status: toStatus };
  }
  if (a === 'REQUEST_DOCUMENT_REVISION') {
    return { label: 'Dikembalikan untuk Perbaikan Naskah', status: 'perlu_perbaikan' };
  }
  if (a === 'REJECT_DOCUMENT') {
    return { label: 'Pengajuan Ditolak', status: 'ditolak' };
  }
  if (a === 'APPROVE_SIGN_AND_ISSUE_DOCUMENT' || a === 'BATCH_CERTIFICATE_ISSUED') {
    return { label: 'Disahkan & Diterbitkan Secara Digital (TTE Internal SATU DPBI)', status: 'diterbitkan' };
  }
  if (a === 'REVOKE_OFFICIAL_DOCUMENT') {
    return { label: 'Keabsahan Dokumen Dicabut Resmi', status: 'dicabut' };
  }
  if (a === 'EDIT_PUBLISHED_DOCUMENT') {
    return { label: 'Pembaruan Resmi Dokumen Terbit (Integritas TTE Diperbarui)', status: 'diterbitkan' };
  }
  return null;
}

function getPublicStatusHistory(
  db: DatabaseSync,
  row: Record<string, unknown>
): { label: string; status: string | null; occurredAt: string }[] {
  const docId = String(row.id);
  const logs = db
    .prepare(
      'SELECT action, to_status, created_at FROM document_audit_logs WHERE document_id = ? ORDER BY created_at ASC'
    )
    .all(docId) as { action: string; to_status: string | null; created_at: string }[];

  const mapped: { label: string; status: string | null; occurredAt: string }[] = [];
  for (const log of logs) {
    const item = mapAuditActionToPublicHistory(String(log.action || ''), log.to_status ? String(log.to_status) : null);
    if (item && log.created_at) {
      mapped.push({
        label: item.label,
        status: item.status,
        occurredAt: String(log.created_at),
      });
    }
  }

  if (mapped.length > 0) return mapped;

  const fallback: { label: string; status: string | null; occurredAt: string }[] = [];
  if (row.submitted_at || row.created_at) {
    fallback.push({
      label: 'Dokumen Diajukan untuk Peninjauan Resmi',
      status: 'menunggu_persetujuan_super_admin',
      occurredAt: String(row.submitted_at || row.created_at),
    });
  }
  if (row.signed_at || row.issued_at || row.approved_at) {
    fallback.push({
      label: 'Disahkan & Diterbitkan Secara Digital (TTE Internal SATU DPBI)',
      status: 'diterbitkan',
      occurredAt: String(row.issued_at || row.signed_at || row.approved_at),
    });
  }
  if (String(row.status) === 'dicabut' && row.revoked_at) {
    fallback.push({
      label: 'Keabsahan Dokumen Dicabut Resmi',
      status: 'dicabut',
      occurredAt: String(row.revoked_at),
    });
  }
  return fallback;
}

function mapSignerRow(s: Record<string, unknown>, fallbackPlacement: SignaturePlacementConfig) {
  return {
    id: String(s.id),
    documentId: String(s.document_id),
    signerOrder: Number(s.signer_order || 1),
    signerUserId: s.signer_user_id ? String(s.signer_user_id) : null,
    signerName: String(s.signer_name || ''),
    signerTitle: String(s.signer_title || ''),
    approvalStatus: String(s.approval_status || 'menunggu') as 'menunggu' | 'disetujui' | 'revisi' | 'ditolak',
    signingStatus: String(s.signing_status || 'belum_ttd') as 'belum_ttd' | 'sudah_ttd' | 'dilewati',
    placement: parseJsonSafe<SignaturePlacementConfig>(s.placement_json, fallbackPlacement),
    stampMode: (['qr_and_tte', 'qr_with_caption', 'qr_only'].includes(String(s.stamp_mode || ''))
      ? String(s.stamp_mode)
      : 'qr_and_tte') as StampMode,
    trustLevel: String(s.trust_level || 'satu_dpbi_internal_tte') as SignatureTrustLevel,
    signedAt: s.signed_at ? String(s.signed_at) : null,
    note: s.note ? String(s.note) : null,
    notifiedAt: s.notified_at ? String(s.notified_at) : null,
  };
}

function loadDocumentSigners(
  db: DatabaseSync,
  docId: string,
  fallbackPlacement: SignaturePlacementConfig
) {
  try {
    const rows = db
      .prepare('SELECT * FROM official_document_signers WHERE document_id = ? ORDER BY signer_order ASC, created_at ASC')
      .all(docId) as Record<string, unknown>[];
    return rows.map((s) => mapSignerRow(s, fallbackPlacement));
  } catch {
    return [];
  }
}

function resolveExactCertificateRecipient(
  db: DatabaseSync,
  opts: { recipientPersonnelId?: string | null; recipientName?: string | null }
): { personnelId: string | null; userId: string | null } {
  const explicitPersId = opts.recipientPersonnelId ? String(opts.recipientPersonnelId).trim() : '';
  if (explicitPersId) {
    const pRow = db
      .prepare('SELECT id, user_id FROM personnel WHERE id = ? AND soft_deleted_at IS NULL LIMIT 1')
      .get(explicitPersId) as { id: string; user_id: string | null } | undefined;
    if (pRow) {
      let uid = pRow.user_id ? String(pRow.user_id) : null;
      if (!uid) {
        const u = db.prepare('SELECT id FROM users WHERE personnel_id = ? LIMIT 1').get(pRow.id) as { id: string } | undefined;
        if (u) uid = u.id;
      }
      return { personnelId: pRow.id, userId: uid };
    }
  }
  const cleanName = String(opts.recipientName || '').trim();
  if (cleanName.length >= 3) {
    const matches = db
      .prepare(
        `SELECT id, user_id FROM personnel
         WHERE soft_deleted_at IS NULL
           AND archived_at IS NULL
           AND LOWER(TRIM(full_name)) = LOWER(TRIM(?))`
      )
      .all(cleanName) as Array<{ id: string; user_id: string | null }>;
    if (matches.length === 1) {
      let uid = matches[0].user_id ? String(matches[0].user_id) : null;
      if (!uid) {
        const u = db.prepare('SELECT id FROM users WHERE personnel_id = ? LIMIT 1').get(matches[0].id) as { id: string } | undefined;
        if (u) uid = u.id;
      }
      return { personnelId: matches[0].id, userId: uid };
    }
  }
  return { personnelId: null, userId: null };
}

function canUserAccessOfficialDoc(
  user: NonNullable<AuthenticatedRequest['authUser']>,
  row: Record<string, unknown>,
  db?: DatabaseSync
): boolean {
  if (['super_admin', 'wakil_super_admin', 'penanggung_jawab'].includes(user.role)) return true;
  if (
    String(row.issuer_user_id) === user.id ||
    String(row.owner_user_id || '') === user.id ||
    String(row.signer_user_id || '') === user.id ||
    (user.personnelId && String(row.recipient_personnel_id || '') === user.personnelId)
  ) {
    return true;
  }
  if (db) {
    try {
      const assigned = db
        .prepare('SELECT 1 FROM official_document_signers WHERE document_id = ? AND signer_user_id = ? LIMIT 1')
        .get(String(row.id), user.id);
      if (assigned) return true;
    } catch {
      // ignore if table absent
    }
  }
  const classification = String(row.classification || 'internal');
  if (classification === 'rahasia') return false;
  const scope = String(row.private_scope || 'organisasi');
  if (['sekretariat_nasional', 'pengurus_nasional'].includes(user.role)) {
    return scope !== 'rahasia';
  }
  if (user.role === 'koordinator_wilayah') {
    if (user.provinceCode && String(row.province_code || '') === user.provinceCode && scope !== 'rahasia' && scope !== 'pribadi') {
      return true;
    }
    return String(row.status) === 'diterbitkan' && scope === 'organisasi' && classification !== 'terbatas';
  }
  // Duta & Alumni
  if (classification === 'terbatas') return false;
  return String(row.status) === 'diterbitkan' && scope === 'organisasi';
}

function canUserApproveOfficialDoc(
  user: NonNullable<AuthenticatedRequest['authUser']>,
  row: Record<string, unknown>,
  db?: DatabaseSync
): boolean {
  if (user.role === 'super_admin') return true;
  if (user.role === 'koordinator_wilayah') {
    const docProv = row.province_code ? String(row.province_code).trim() : '';
    if (user.provinceCode && docProv && docProv === user.provinceCode) return true;
  }
  if (db) {
    try {
      const assigned = db
        .prepare('SELECT 1 FROM official_document_signers WHERE document_id = ? AND signer_user_id = ? LIMIT 1')
        .get(String(row.id), user.id);
      if (assigned) return true;
    } catch {
      // ignore
    }
  }
  return false;
}

function canUserEditOfficialDoc(
  user: NonNullable<AuthenticatedRequest['authUser']>,
  row: Record<string, unknown>
): boolean {
  if (['super_admin', 'sekretariat_nasional'].includes(user.role)) return true;
  if (String(row.issuer_user_id) === user.id) return true;
  if (user.role === 'pengurus_nasional') return true;
  if (user.role === 'koordinator_wilayah' && user.provinceCode && String(row.province_code || '') === user.provinceCode) {
    return true;
  }
  return false;
}

function mapOfficialDocRow(
  row: Record<string, unknown>,
  user?: NonNullable<AuthenticatedRequest['authUser']>,
  db?: DatabaseSync
) {
  const kind = String(row.document_kind) as OfficialDocumentKind;
  const def = DOC_TYPE_MAP.get(kind);
  const placementFallback =
    def?.defaultOrientation === 'landscape'
      ? DEFAULT_SIGNATURE_PLACEMENT_LANDSCAPE
      : DEFAULT_SIGNATURE_PLACEMENT_PORTRAIT;
  const docId = String(row.id);
  const signers = db ? loadDocumentSigners(db, docId, placementFallback) : undefined;

  return {
    id: docId,
    verificationId: String(row.verification_id),
    documentNumber: row.document_number ? String(row.document_number) : null,
    legacyDocumentId: row.legacy_document_id ? String(row.legacy_document_id) : null,
    documentKind: kind,
    documentKindLabel: def?.label ?? kind,
    typeCode: String(row.type_code || ''),
    activityCode: row.activity_code ? String(row.activity_code) : null,
    title: String(row.title || ''),
    subject: String(row.subject || ''),
    description: String(row.description || ''),
    issuedDate: String(row.issued_date || ''),
    expiresAt: row.expires_at ? String(row.expires_at) : null,
    issuerUserId: String(row.issuer_user_id || ''),
    issuerName: String(row.issuer_name || ''),
    signerUserId: row.signer_user_id ? String(row.signer_user_id) : null,
    signerName: String(row.signer_name || ''),
    signerTitle: String(row.signer_title || ''),
    unitOrRegion: String(row.unit_or_region || 'Nasional'),
    provinceCode: row.province_code ? String(row.province_code) : null,
    recipientName: String(row.recipient_name || ''),
    recipientPersonnelId: row.recipient_personnel_id ? String(row.recipient_personnel_id) : null,
    batchCode: String(row.batch_code || ''),
    templateId: row.template_id ? String(row.template_id) : null,
    templateVersion: row.template_version ? Number(row.template_version) : null,
    batchId: row.batch_id ? String(row.batch_id) : null,
    status: String(row.status) as OfficialDocumentLifecycleStatus,
    signingMode: (row.signing_mode === 'parallel' ? 'parallel' : 'sequential') as 'sequential' | 'parallel',
    numberReviewStatus: (['belum_direview', 'disetujui', 'perlu_revisi', 'dibatalkan'].includes(String(row.number_review_status || ''))
      ? String(row.number_review_status)
      : 'belum_direview') as 'belum_direview' | 'disetujui' | 'perlu_revisi' | 'dibatalkan',
    numberReviewedBy: row.number_reviewed_by ? String(row.number_reviewed_by) : null,
    numberReviewedAt: row.number_reviewed_at ? String(row.number_reviewed_at) : null,
    numberReviewNote: row.number_review_note ? String(row.number_review_note) : null,
    deletedAt: row.deleted_at ? String(row.deleted_at) : null,
    deletedBy: row.deleted_by ? String(row.deleted_by) : null,
    deletedByName: row.deleted_by_name ? String(row.deleted_by_name) : null,
    deletedReason: row.deleted_reason ? String(row.deleted_reason) : null,
    deletedRetentionUntil: row.deleted_retention_until ? String(row.deleted_retention_until) : null,
    reissuedFromId: row.reissued_from_id ? String(row.reissued_from_id) : null,
    reissuedFromNumber: row.reissued_from_number ? String(row.reissued_from_number) : null,
    replacedById: row.replaced_by_id ? String(row.replaced_by_id) : null,
    replacedByNumber: row.replaced_by_number ? String(row.replaced_by_number) : null,
    replacedByVerificationId: row.replaced_by_verification_id ? String(row.replaced_by_verification_id) : null,
    slug: row.slug ? String(row.slug) : null,
    sopVersion: row.sop_version ? String(row.sop_version) : null,
    effectiveDate: row.effective_date ? String(row.effective_date) : null,
    isPublicPortal: Number(row.is_public_portal || 0) === 1,
    publicCategory: row.public_category ? String(row.public_category) : null,
    signers,
    currentVersion: Number(row.current_version || 1),
    activeFileId: row.active_file_id ? String(row.active_file_id) : null,
    activeFileName: row.active_file_name ? String(row.active_file_name) : null,
    activeFileSha256: row.active_file_sha256 ? String(row.active_file_sha256) : null,
    finalFileId: row.final_file_id ? String(row.final_file_id) : null,
    finalFileName: row.final_file_name ? String(row.final_file_name) : null,
    finalPdfSha256: row.final_pdf_sha256 ? String(row.final_pdf_sha256) : null,
    signatureTrustLevel: String(row.signature_trust_level || 'satu_dpbi_internal_tte') as SignatureTrustLevel,
    stampMode: (['qr_and_tte', 'qr_with_caption', 'qr_only'].includes(String(row.stamp_mode || ''))
      ? String(row.stamp_mode)
      : 'qr_and_tte') as StampMode,
    psreDisclaimer:
      'Pengesahan digital SATU DPBI merupakan TTE Internal & QR Verifikasi Organisasi (SHA-256), bukan sertifikat PSrE tersertifikasi Kominfo/BSrE eksternal.',
    placement: parseJsonSafe<SignaturePlacementConfig>(row.signature_placement_json, placementFallback),
    inspectionStatus: String(row.inspection_status || 'Memerlukan pemeriksaan manual'),
    inspectionReport: parseJsonSafe<Partial<PdfInspectionResult>>(row.inspection_report_json, {}),
    publicPreviewAllowed: Number(row.public_preview_allowed ?? 1) === 1,
    privateScope: String(row.private_scope || 'organisasi'),
    classification: (row.classification ? String(row.classification) : 'internal') as
      | 'publik'
      | 'internal'
      | 'terbatas'
      | 'rahasia',
    documentOrigin: (row.document_origin === 'eksternal' ? 'eksternal' : 'internal') as 'internal' | 'eksternal',
    fileKind: String(row.file_kind || 'pdf'),
    watermarkEnabled: Number(row.watermark_enabled ?? 1) === 1,
    letterheadId: row.letterhead_id ? String(row.letterhead_id) : null,
    beritaAcaraData: parseJsonSafe<Record<string, unknown>>(row.extra_payload_json, {}),
    ownerUserId: row.owner_user_id ? String(row.owner_user_id) : null,
    submittedAt: row.submitted_at ? String(row.submitted_at) : null,
    approvedById: row.approved_by_id ? String(row.approved_by_id) : null,
    approvedByName: row.approved_by_name ? String(row.approved_by_name) : null,
    approvedAt: row.approved_at ? String(row.approved_at) : null,
    signedAt: row.signed_at ? String(row.signed_at) : null,
    issuedAt: row.issued_at ? String(row.issued_at) : null,
    revokedById: row.revoked_by_id ? String(row.revoked_by_id) : null,
    revokedByName: row.revoked_by_name ? String(row.revoked_by_name) : null,
    revokedAt: row.revoked_at ? String(row.revoked_at) : null,
    revocationReasonPublic: row.revocation_reason_public ? String(row.revocation_reason_public) : null,
    verificationUrl: buildVerificationUrl(String(row.verification_id)),
    submissionNumber: formatSubmissionNumber(String(row.verification_id), String(row.created_at || '')),
    canApprove: user ? canUserApproveOfficialDoc(user, row, db) : undefined,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function mapTemplateRow(r: Record<string, unknown>) {
  return {
    id: String(r.id),
    code: String(r.code),
    documentKind: String(r.document_kind) as OfficialDocumentKind,
    name: String(r.name),
    version: Number(r.version || 1),
    orientation: String(r.orientation || 'portrait') as 'portrait' | 'landscape',
    pageSize: String(r.page_size || 'A4'),
    letterheadTitle: String(r.letterhead_title),
    letterheadSubtitle: String(r.letterhead_subtitle),
    bodyTemplate: String(r.body_template),
    footerText: String(r.footer_text),
    placeholders: parseJsonSafe<string[]>(r.placeholders_json, []),
    defaultPlacement: parseJsonSafe<SignaturePlacementConfig>(
      r.default_placement_json,
      String(r.orientation) === 'landscape'
        ? DEFAULT_SIGNATURE_PLACEMENT_LANDSCAPE
        : DEFAULT_SIGNATURE_PLACEMENT_PORTRAIT
    ),
    numberingRule: String(r.numbering_rule),
    isActive: Number(r.is_active ?? 1) === 1,
    createdBy: String(r.created_by),
    createdAt: String(r.created_at),
  };
}

function toPublicVerifyInput(row: Record<string, unknown>): PublicVerifyRecordInput {
  return {
    id: String(row.id),
    verificationId: String(row.verification_id),
    documentNumber: row.document_number ? String(row.document_number) : null,
    documentKind: String(row.document_kind) as OfficialDocumentKind,
    title: String(row.title || ''),
    description: row.description ? String(row.description) : null,
    status: String(row.status) as OfficialDocumentLifecycleStatus,
    inspectionStatus: row.inspection_status ? String(row.inspection_status) : null,
    currentVersion: Number(row.current_version || 1),
    issuedAt: row.issued_at ? String(row.issued_at) : null,
    approvedAt: row.approved_at ? String(row.approved_at) : null,
    signedAt: row.signed_at ? String(row.signed_at) : null,
    revokedAt: row.revoked_at ? String(row.revoked_at) : null,
    revocationReasonPublic: row.revocation_reason_public ? String(row.revocation_reason_public) : null,
    expiresAt: row.expires_at ? String(row.expires_at) : null,
    signerName: row.signer_name ? String(row.signer_name) : null,
    signerTitle: row.signer_title ? String(row.signer_title) : null,
    signatureTrustLevel: String(row.signature_trust_level || 'satu_dpbi_internal_tte') as SignatureTrustLevel,
    unitOrRegion: row.unit_or_region ? String(row.unit_or_region) : null,
    finalPdfSha256: row.final_pdf_sha256 ? String(row.final_pdf_sha256) : null,
    publicPreviewAllowed: Number(row.public_preview_allowed ?? 1) === 1,
  };
}

function buildCsvMatrixFromText(text: string): string[][] {
  const clean = text.replace(/^\uFEFF/, '');
  const firstLine = clean.split(/\r?\n/, 1)[0] || '';
  const commaCount = (firstLine.match(/,/g) || []).length;
  const semiCount = (firstLine.match(/;/g) || []).length;
  const delim = semiCount > commaCount ? ';' : ',';

  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < clean.length; i += 1) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delim) {
      row.push(cell.trim());
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && clean[i + 1] === '\n') i += 1;
      row.push(cell.trim());
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  row.push(cell.trim());
  if (row.some((c) => c.length > 0)) rows.push(row);
  return rows;
}

function cellValueToString(val: ExcelJS.CellValue): string {
  if (val === null || val === undefined) return '';
  if (typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean') {
    return String(val).trim();
  }
  if (val instanceof Date) {
    return val.toISOString().slice(0, 10);
  }
  if (typeof val === 'object') {
    if ('text' in val && typeof (val as { text?: unknown }).text === 'string') {
      return String((val as { text: string }).text).trim();
    }
    if ('result' in val && (val as { result?: unknown }).result !== undefined) {
      return String((val as { result: unknown }).result).trim();
    }
    if ('richText' in val && Array.isArray((val as { richText?: unknown[] }).richText)) {
      return (val as { richText: { text: string }[] }).richText.map((t) => t.text).join('').trim();
    }
  }
  return String(val).trim();
}

async function parseBulkSpreadsheetUpload(
  fileName: string,
  buffer: Buffer
): Promise<{ headers: string[]; rows: Record<string, string>[] }> {
  const ext = path.extname(fileName).toLowerCase();
  if (ext === '.xlsx') {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer as unknown as ArrayBuffer);
    const sheet = workbook.worksheets[0];
    if (!sheet) throw new Error('Lembar kerja Excel (.xlsx) kosong.');
    const matrix: string[][] = [];
    sheet.eachRow((row) => {
      const vals: string[] = [];
      row.eachCell({ includeEmpty: true }, (cell, colNumber) => {
        vals[colNumber - 1] = cellValueToString(cell.value);
      });
      if (vals.some((v) => v && v.length > 0)) {
        matrix.push(vals.map((v) => v ?? ''));
      }
    });
    if (matrix.length < 2) throw new Error('File Excel minimal berisi 1 baris header dan 1 baris data penerima.');
    const headers = matrix[0].map((h, i) => h || `Kolom_${i + 1}`);
    const dataRows = matrix.slice(1, 501).map((r) => {
      const obj: Record<string, string> = {};
      headers.forEach((h, i) => {
        obj[h] = r[i] ?? '';
      });
      return obj;
    });
    return { headers, rows: dataRows };
  }

  if (ext === '.csv') {
    const text = buffer.toString('utf8');
    const matrix = buildCsvMatrixFromText(text);
    if (matrix.length < 2) throw new Error('File CSV minimal berisi 1 baris header dan 1 baris data penerima.');
    const headers = matrix[0].map((h, i) => h || `Kolom_${i + 1}`);
    const dataRows = matrix.slice(1, 501).map((r) => {
      const obj: Record<string, string> = {};
      headers.forEach((h, i) => {
        obj[h] = r[i] ?? '';
      });
      return obj;
    });
    return { headers, rows: dataRows };
  }

  throw new Error('Format berkas tidak didukung. Unggah berkas .csv atau .xlsx.');
}

function suggestCertColumnMapping(headers: string[]): Record<string, string> {
  const findCol = (patterns: RegExp[]) =>
    headers.find((h) => patterns.some((p) => p.test(h.toLowerCase()))) || '';
  return {
    recipientName: findCol([/nama/, /penerima/, /peserta/, /recipient/, /name/]),
    certTypeCode: findCol([/jenis/, /kode/, /type/, /kategori/]),
    batchCode: findCol([/angkatan/, /batch/]),
    year: findCol([/tahun/, /year/]),
    activityName: findCol([/kegiatan/, /acara/, /program/, /activity/]),
    issuedDate: findCol([/tanggal/, /terbit/, /date/]),
    signerTitle: findCol([/penandatangan/, /jabatan/, /signer/]),
    notes: findCol([/catatan/, /keterangan/, /note/]),
  };
}

function renderTemplateBody(
  bodyTemplate: string,
  vars: Record<string, string>
): string {
  return bodyTemplate.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_m, key: string) => {
    return vars[key] ?? '';
  });
}

function notifyApproversForDocument(
  db: DatabaseSync,
  docId: string,
  title: string,
  issuerName: string,
  kindLabel: string,
  provinceCode?: string | null,
  targetPath = '/pusat-dokumen'
): void {
  const superAdmins = db
    .prepare("SELECT id, email, full_name FROM users WHERE role = 'super_admin' AND account_status = 'aktif'")
    .all() as { id: string; email: string; full_name: string }[];
  const korwils = provinceCode
    ? (db
        .prepare(
          "SELECT id, email, full_name FROM users WHERE role = 'koordinator_wilayah' AND province_code = ? AND account_status = 'aktif'"
        )
        .all(provinceCode) as { id: string; email: string; full_name: string }[])
    : [];
  const seen = new Set<string>();
  for (const adm of [...superAdmins, ...korwils]) {
    if (seen.has(adm.id)) continue;
    seen.add(adm.id);
    createNotificationIdempotent(db, {
      userId: adm.id,
      title: `Pengajuan Dokumen Resmi Menunggu Persetujuan`,
      message: `${issuerName} mengajukan ${kindLabel}: "${title}". Periksa pratinjau PDF & posisi pengesahan sebelum mengesahkan.`,
      category: 'persetujuan',
      targetPath,
      eventKey: `doc-submit:${docId}:${adm.id}`,
    });
  }
}

export async function processCertificateBatchAsync(
  db: DatabaseSync,
  batchId: string
): Promise<{ issuedCount: number; failedCount: number; zipFileId: string | null }> {
  const batch = db.prepare('SELECT * FROM document_batches WHERE id = ?').get(batchId) as
    | Record<string, unknown>
    | undefined;
  if (!batch) {
    throw new Error('Batch sertifikat tidak ditemukan.');
  }

  const tpl = db
    .prepare('SELECT * FROM document_templates WHERE id = ?')
    .get(String(batch.template_id)) as Record<string, unknown> | undefined;

  const signerUserId = batch.signer_user_id ? String(batch.signer_user_id) : String(batch.approved_by_id || 'user-superadmin');
  const signerName = String(batch.signer_name || 'Super Admin SATU DPBI');
  const signerTitle = String(batch.signer_title || 'Ketua Umum DPBI');
  const unitOrRegion = String(batch.unit_or_region || 'Nasional');
  const placement = parseJsonSafe<SignaturePlacementConfig>(
    tpl?.default_placement_json,
    DEFAULT_SIGNATURE_PLACEMENT_LANDSCAPE
  );

  const items = db
    .prepare("SELECT * FROM document_batch_items WHERE batch_id = ? ORDER BY row_index ASC")
    .all(batchId) as Record<string, unknown>[];

  const tteProvider = new InternalSatuDpbiSignatureProvider();
  const zip = new JSZip();
  let issuedCount = 0;
  let failedCount = 0;

  for (const item of items) {
    const itemId = String(item.id);
    const nowIso = new Date().toISOString();

    // Idempotent skip for items already minted into official_documents
    if (String(item.status) === 'diterbitkan' && item.assigned_document_id) {
      issuedCount += 1;
      const existingDoc = db
        .prepare('SELECT final_file_id, final_file_name FROM official_documents WHERE id = ?')
        .get(String(item.assigned_document_id)) as { final_file_id?: string; final_file_name?: string } | undefined;
      if (existingDoc?.final_file_id) {
        const loaded = loadStoredFileBuffer(db, existingDoc.final_file_id);
        if (loaded) {
          zip.file(existingDoc.final_file_name || `sertifikat-${item.row_index}.pdf`, loaded.buffer);
        }
      }
      continue;
    }

    try {
      const recipientName = String(item.recipient_name || '').trim();
      const activityName = String(item.activity_name || '').trim();
      if (!recipientName || !activityName) {
        throw new Error('Nama penerima atau nama kegiatan kosong.');
      }

      const certTypeCode = String(item.cert_type_code || batch.cert_type_code || 'PK');
      const batchCode = String(item.batch_code || batch.batch_code || 'A1');
      const issuedDate = String(item.issued_date || new Date().toISOString().slice(0, 10));
      const itemSignerTitle = String(item.signer_title || signerTitle);
      const verificationId = generateVerificationId('sertifikat');
      const docId = crypto.randomUUID();

      const issuedYear = Number(String(issuedDate).slice(0, 4)) || getJakartaDateParts(issuedDate).year;
      const certOutcome = await withOfficialNumberingLock(`SERTIFIKAT:${issuedYear}`, async () => {
        const previewAlloc = previewNextOfficialNumber(db, {
          documentKind: 'sertifikat',
          typeCode: certTypeCode,
          batchCode,
          issuedAt: issuedDate,
        });

        const bodyText = tpl?.body_template
          ? renderTemplateBody(String(tpl.body_template), {
              nama_penerima: recipientName,
              nama_kegiatan: activityName,
              angkatan: batchCode,
              tanggal_terbit: issuedDate,
              catatan: String(item.notes || ''),
            })
          : `Diberikan kepada ${recipientName} atas peran dan kontribusi aktif pada kegiatan ${activityName} Duta Pelajar Berbudaya Indonesia (${batchCode}).`;

        const officialFooterText = getOfficialDocFooterText(db);
        const draftBuffer = await generateOfficialTemplatePdf({
          documentKind: 'sertifikat',
          title: `Sertifikat ${activityName}`,
          documentNumber: previewAlloc.documentNumber,
          verificationId,
          recipientName,
          unitOrRegion,
          batchCode,
          issuedDate,
          signerName,
          signerTitle: itemSignerTitle,
          bodyText,
          letterheadTitle: tpl?.letterhead_title ? String(tpl.letterhead_title) : 'SERTIFIKAT PENGHARGAAN',
          footerText: officialFooterText,
          orientation: 'landscape',
          db,
          watermarkEnabled: true,
        });

        const signed = await tteProvider.signDocumentPdf(draftBuffer, {
          documentNumber: previewAlloc.documentNumber,
          verificationId,
          signerName,
          signerTitle: itemSignerTitle,
          trustLevel: 'satu_dpbi_internal_tte',
          signedAtIso: nowIso,
          placement,
          stampFooterIfMissing: true,
          footerText: officialFooterText,
        });

        const pdfFileName = `${previewAlloc.documentNumber.replace(/[^a-zA-Z0-9._-]+/g, '_')}-${recipientName
          .replace(/[^a-zA-Z0-9_-]+/g, '_')
          .slice(0, 32)}.pdf`;

        const stored = savePrivatePdfBuffer(db, {
          buffer: signed.signedPdfBuffer,
          originalName: pdfFileName,
          mimeType: 'application/pdf',
          moduleName: 'dokumen_resmi',
          uploadedBy: signerUserId,
          prefix: 'cert',
        });

        const insp = await inspectUploadedPdf(signed.signedPdfBuffer, {
          documentKind: 'sertifikat',
          expectedNumber: previewAlloc.documentNumber,
          expectedOrientation: 'landscape',
          hasCollision: false,
        });

        db.exec('BEGIN IMMEDIATE;');
        try {
          const curItem = db.prepare('SELECT status, assigned_document_id FROM document_batch_items WHERE id = ?').get(itemId) as
            | { status: string; assigned_document_id: string | null }
            | undefined;
          if (curItem?.status === 'diterbitkan' && curItem.assigned_document_id) {
            db.exec('ROLLBACK;');
            return { skippedAlreadyIssued: true as const, pdfFileName: null, signedPdfBuffer: null };
          }

          commitOfficialNumberSequence(db, previewAlloc.categoryKey, previewAlloc.periodKey, previewAlloc.seq);

          const resolvedRecip = resolveExactCertificateRecipient(db, {
            recipientPersonnelId: item.recipient_personnel_id ? String(item.recipient_personnel_id) : null,
            recipientName,
          });
          const linkedOwnerUserId = resolvedRecip.userId || String(batch.created_by_id);

          db.prepare(
            `INSERT INTO official_documents (
              id, verification_id, document_number, document_kind, type_code, title, subject, description,
              issued_date, issuer_user_id, issuer_name, signer_user_id, signer_name, signer_title,
              unit_or_region, recipient_name, recipient_personnel_id, batch_code, template_id, template_version, batch_id,
              status, current_version, active_file_id, active_file_name, active_file_sha256,
              final_file_id, final_file_name, final_pdf_sha256, signature_trust_level, signature_placement_json,
              inspection_status, inspection_report_json, public_preview_allowed, private_scope, owner_user_id,
              submitted_at, approved_by_id, approved_by_name, approved_at, signed_at, issued_at, created_at, updated_at
            ) VALUES (?, ?, ?, 'sertifikat', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'diterbitkan', 1, ?, ?, ?, ?, ?, ?, 'satu_dpbi_internal_tte', ?, ?, ?, 1, 'organisasi', ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).run(
            docId,
            verificationId,
            previewAlloc.documentNumber,
            certTypeCode,
            `Sertifikat ${activityName} — ${recipientName}`,
            activityName,
            bodyText,
            issuedDate,
            String(batch.created_by_id),
            String(batch.created_by_name),
            signerUserId,
            signerName,
            itemSignerTitle,
            unitOrRegion,
            recipientName,
            resolvedRecip.personnelId,
            batchCode,
            String(batch.template_id),
            Number(batch.template_version || 1),
            batchId,
            stored.fileId,
            pdfFileName,
            signed.documentHashSha256,
            stored.fileId,
            pdfFileName,
            signed.documentHashSha256,
            JSON.stringify(placement),
            insp.status,
            JSON.stringify(insp),
            linkedOwnerUserId,
            String(batch.created_at),
            batch.approved_by_id ? String(batch.approved_by_id) : signerUserId,
            batch.approved_by_name ? String(batch.approved_by_name) : signerName,
            nowIso,
            nowIso,
            nowIso,
            nowIso,
            nowIso
          );

          if (resolvedRecip.userId && resolvedRecip.userId !== String(batch.created_by_id)) {
            createNotificationIdempotent(db, {
              userId: resolvedRecip.userId,
              title: 'Sertifikat Resmi Diterbitkan',
              message: `Sertifikat "${activityName}" (${previewAlloc.documentNumber}) telah terbit dan terhubung ke profil Anda.`,
              category: 'dokumen',
              targetPath: '/profil',
              eventKey: `cert-issued:${docId}:${resolvedRecip.userId}`,
            });
          }

          db.prepare(
            `INSERT INTO document_versions (id, document_id, version_number, file_id, file_name, file_sha256, is_signed_final, inspection_status, inspection_report_json, change_note, uploaded_by_id, uploaded_by_name, created_at)
             VALUES (?, ?, 1, ?, ?, ?, 1, ?, ?, 'Diterbitkan via Generator Sertifikat Massal', ?, ?, ?)`
          ).run(
            crypto.randomUUID(),
            docId,
            stored.fileId,
            pdfFileName,
            signed.documentHashSha256,
            insp.status,
            JSON.stringify(insp),
            signerUserId,
            signerName,
            nowIso
          );

          db.prepare(
            `INSERT INTO document_signatures (id, document_id, version_number, signer_user_id, signer_name, signer_title, trust_level, provider_code, provider_ref, placement_json, document_hash_sha256, reauth_verified, signed_at, created_at)
             VALUES (?, ?, 1, ?, ?, ?, 'satu_dpbi_internal_tte', ?, ?, ?, ?, 0, ?, ?)`
          ).run(
            crypto.randomUUID(),
            docId,
            signerUserId,
            signerName,
            itemSignerTitle,
            tteProvider.providerCode,
            signed.providerRef,
            JSON.stringify(placement),
            signed.documentHashSha256,
            nowIso,
            nowIso
          );

          db.prepare(
            `INSERT INTO document_verifications (id, document_id, verification_id, document_number, verify_url, final_pdf_sha256, is_public_active, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`
          ).run(
            crypto.randomUUID(),
            docId,
            verificationId,
            previewAlloc.documentNumber,
            buildVerificationUrl(verificationId),
            signed.documentHashSha256,
            nowIso,
            nowIso
          );

          db.prepare(
            `UPDATE document_batch_items
             SET status = 'diterbitkan', error_message = NULL, assigned_document_id = ?, assigned_document_number = ?, assigned_verification_id = ?, attempts = attempts + 1, updated_at = ?
             WHERE id = ?`
          ).run(docId, previewAlloc.documentNumber, verificationId, nowIso, itemId);

          writeDocumentAudit(db, {
            documentId: docId,
            batchId,
            action: 'BATCH_CERTIFICATE_ISSUED',
            toStatus: 'diterbitkan',
            versionNumber: 1,
            actorId: signerUserId,
            actorName: signerName,
            actorRole: 'super_admin',
            note: `Nomor ${previewAlloc.documentNumber} untuk ${recipientName}`,
          });

          db.exec('COMMIT;');
          return { skippedAlreadyIssued: false as const, pdfFileName, signedPdfBuffer: signed.signedPdfBuffer };
        } catch (txErr) {
          try {
            db.exec('ROLLBACK;');
          } catch {
            // ignore
          }
          throw txErr;
        }
      });

      if (!certOutcome.skippedAlreadyIssued && certOutcome.pdfFileName && certOutcome.signedPdfBuffer) {
        zip.file(certOutcome.pdfFileName, certOutcome.signedPdfBuffer);
      }
      issuedCount += 1;
    } catch (err) {
      failedCount += 1;
      const errMsg = err instanceof Error ? err.message.slice(0, 240) : 'Gagal memproses baris sertifikat.';
      db.prepare(
        `UPDATE document_batch_items SET status = 'gagal', error_message = ?, attempts = attempts + 1, updated_at = ? WHERE id = ?`
      ).run(errMsg, new Date().toISOString(), itemId);
    }
  }

  let zipFileId: string | null = null;
  let zipFileName: string | null = null;
  if (issuedCount > 0) {
    const zipBuffer = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
    zipFileName = `sertifikat-batch-${String(batch.batch_code || 'A1')}-${String(batch.year || '2026')}.zip`;
    const savedZip = savePrivatePdfBuffer(db, {
      buffer: zipBuffer,
      originalName: zipFileName,
      mimeType: 'application/zip',
      moduleName: 'dokumen_batch_zip',
      uploadedBy: String(batch.created_by_id),
      prefix: 'batchzip',
    });
    zipFileId = savedZip.fileId;
  }

  const finalStatus =
    failedCount > 0 && issuedCount === 0
      ? 'gagal'
      : failedCount > 0
      ? 'sebagian_gagal'
      : 'selesai';

  const doneNow = new Date().toISOString();
  db.prepare(
    `UPDATE document_batches
     SET status = ?, issued_count = ?, failed_count = ?, zip_file_id = COALESCE(?, zip_file_id), zip_file_name = COALESCE(?, zip_file_name), updated_at = ?
     WHERE id = ?`
  ).run(finalStatus, issuedCount, failedCount, zipFileId, zipFileName, doneNow, batchId);

  createNotificationIdempotent(db, {
    userId: String(batch.created_by_id),
    title: 'Batch Sertifikat Resmi Selesai Diproses',
    message: `Batch "${String(batch.title)}" selesai: ${issuedCount} sertifikat terbit${
      failedCount > 0 ? `, ${failedCount} baris perlu dicoba ulang` : ''
    }.`,
    category: 'dokumen',
    targetPath: '/pusat-dokumen/sertifikat-massal',
    eventKey: `batch-done:${batchId}:${issuedCount}:${failedCount}`,
  });

  const creatorUser = db.prepare('SELECT email, full_name FROM users WHERE id = ?').get(String(batch.created_by_id)) as
    | { email: string; full_name: string }
    | undefined;
  if (creatorUser?.email) {
    await sendTransactionalEmail(db, {
      templateCode: 'sertifikat_tersedia',
      toEmail: creatorUser.email,
      toName: creatorUser.full_name,
      userId: String(batch.created_by_id),
      referenceCode: String(batch.title),
      namaProgram: String(batch.title),
      tautanDokumen: `${process.env.APP_URL || 'https://satu.dutapelajarberbudaya.web.id'}/pusat-dokumen`,
      fallbackSubject: `[SATU DPBI] Sertifikat Batch ${String(batch.title)} Tersedia`,
      fallbackBody: `Yth. ${creatorUser.full_name},\n\nBatch sertifikat "${String(
        batch.title
      )}" telah selesai diterbitkan (${issuedCount} berhasil, ${failedCount} gagal). Anda dapat mengunduh arsip ZIP melalui Pusat Dokumen SATU DPBI.`,
      actorId: signerUserId,
      actorName: signerName,
    });
  }

  return { issuedCount, failedCount, zipFileId };
}

function setNoStoreVerifyHeaders(res: Response) {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
}

function findOfficialDocByPublicInput(db: DatabaseSync, rawInput: string): Record<string, unknown> | undefined {
  const cleanRaw = String(rawInput || '').replace(/[\x00-\x1f\x7f]/g, '').trim();
  if (!cleanRaw || cleanRaw.includes('..') || cleanRaw.length > 180) return undefined;

  const extracted = extractVerificationIdFromInput(cleanRaw);
  const candidates = Array.from(new Set([extracted, cleanRaw].filter((x) => x && !x.includes('..'))));

  for (const cand of candidates) {
    const byVid = db
      .prepare('SELECT * FROM official_documents WHERE verification_id = ? AND deleted_at IS NULL LIMIT 1')
      .get(cand) as Record<string, unknown> | undefined;
    if (byVid) return byVid;

    const byExactNo = db
      .prepare('SELECT * FROM official_documents WHERE UPPER(document_number) = UPPER(?) AND deleted_at IS NULL LIMIT 1')
      .get(cand) as Record<string, unknown> | undefined;
    if (byExactNo) return byExactNo;

    const slugCand = toSafeDocumentSlug(cand);
    const bySlugNo = db
      .prepare("SELECT * FROM official_documents WHERE REPLACE(UPPER(document_number), '/', '-') = UPPER(?) AND deleted_at IS NULL LIMIT 1")
      .get(slugCand) as Record<string, unknown> | undefined;
    if (bySlugNo) return bySlugNo;
  }
  return undefined;
}

function getSanitizedPublicSigners(db: DatabaseSync, docId: string) {
  try {
    const rows = db
      .prepare(
        `SELECT signer_order, signer_name, signer_title, signing_status, signed_at, trust_level
         FROM official_document_signers WHERE document_id = ? ORDER BY signer_order ASC`
      )
      .all(docId) as Record<string, unknown>[];
    return rows.map((s) => ({
      signerOrder: Number(s.signer_order || 1),
      signerName: String(s.signer_name || ''),
      signerTitle: String(s.signer_title || ''),
      signingStatus: String(s.signing_status || 'belum_ttd'),
      signedAt: s.signed_at ? String(s.signed_at) : null,
      trustLevel: String(s.trust_level || 'satu_dpbi_internal_tte'),
    }));
  } catch {
    return [];
  }
}

function formatPublicVerifyApiPayload(
  payload: ReturnType<typeof buildPublicVerificationResponse>,
  row?: Record<string, unknown> | null,
  extra?: {
    checkedInput?: string | null;
    computedSha256?: string;
    matchedArtifactType?: 'final_pdf' | 'source_docx' | 'metadata_only' | null;
    statusHistory?: { label: string; status: string | null; occurredAt: string }[];
    signers?: {
      signerOrder: number;
      signerName: string;
      signerTitle: string;
      signingStatus: string;
      signedAt: string | null;
      trustLevel: string;
    }[];
    reissuedFromVerificationId?: string | null;
    replacedByVerificationId?: string | null;
    replacedByNumber?: string | null;
  }
) {
  let mappedStatus: 'valid' | 'dicabut' | 'kedaluwarsa' | 'belum_resmi' | 'tidak_ditemukan' | 'dihapus' | 'hash_mismatch';
  if (payload.verificationStatus === 'valid') mappedStatus = 'valid';
  else if (payload.verificationStatus === 'dicabut') mappedStatus = 'dicabut';
  else if (payload.verificationStatus === 'kedaluwarsa') mappedStatus = 'kedaluwarsa';
  else if (payload.verificationStatus === 'dihapus') mappedStatus = 'dihapus';
  else if (payload.verificationStatus === 'hash_tidak_cocok') mappedStatus = 'hash_mismatch';
  else if (
    payload.verificationStatus === 'tidak_ditemukan' ||
    payload.verificationStatus === 'token_qr_tidak_valid' ||
    payload.verificationStatus === 'file_tidak_dapat_diverifikasi'
  ) {
    mappedStatus = 'tidak_ditemukan';
  } else {
    mappedStatus = 'belum_resmi';
  }

  const verId = payload.verificationId;
  return {
    ...payload,
    ...extra,
    status: mappedStatus,
    valid: mappedStatus === 'valid',
    title: payload.statusLabel,
    documentTitle: payload.title,
    verifyUrl: payload.verificationUrl,
    signingMode: row && payload.found ? String(row.signing_mode || 'sequential') : null,
    signers: extra?.signers ?? [],
    signatureTrustLevel:
      row && payload.found
        ? (String(row.signature_trust_level || 'satu_dpbi_internal_tte') as SignatureTrustLevel)
        : null,
    stampMode:
      row && payload.found
        ? (String(row.stamp_mode || 'qr_and_tte') as StampMode)
        : null,
    psreDisclaimer:
      'Verifikasi SATU DPBI memeriksa keabsahan catatan dokumen digital & QR internal organisasi (bukan TTE tersertifikasi PSrE eksternal).',
    qrSvgUrl: verId && !payload.isDeletedTombstone ? `/api/public/verify/${encodeURIComponent(verId)}/qr.svg` : undefined,
    qrPngUrl: verId && !payload.isDeletedTombstone ? `/api/public/verify/${encodeURIComponent(verId)}/qr.png` : undefined,
    pdfPreviewUrl:
      verId && payload.publicPdfAvailable && payload.hashMatchesUploadedFile !== false
        ? `/api/public/verify/${encodeURIComponent(verId)}/preview-pdf`
        : null,
    statusHistory: extra?.statusHistory ?? [],
  };
}

export function registerDocVerifyRoutes(app: Express): void {
  // =========================================================================
  // A. PORTAL VERIFIKASI DIGITAL PUBLIK (ZERO PII & NO STALE CACHE)
  // =========================================================================
  const handlePublicVerifyLookup = (req: Request, res: Response) => {
    setNoStoreVerifyHeaders(res);
    const throttle = checkGenericThrottle(`pub-verify:${req.ip || 'local'}`, 60, 60_000);
    if (!throttle.allowed) {
      res.setHeader('Retry-After', String(throttle.retryAfterSec));
      res.status(429).json({
        error: `Terlalu banyak permintaan verifikasi. Coba kembali dalam ${throttle.retryAfterSec} detik.`,
        code: 429,
      });
      return;
    }

    const rawInput = String(req.params.id || req.query.id || req.query.q || req.query.nomor || '').trim();
    if (!rawInput || rawInput.length > 180) {
      res.status(400).json({ error: 'Masukkan ID Verifikasi atau nomor dokumen yang valid.', code: 400 });
      return;
    }

    if (rawInput.includes('..') || /^(javascript|data|vbscript|file):/i.test(rawInput)) {
      const invalidPayload = buildPublicVerificationResponse(null, { queriedInput: 'input-tidak-valid' });
      invalidPayload.verificationStatus = 'token_qr_tidak_valid';
      invalidPayload.statusLabel = 'Token atau Jalur Verifikasi Tidak Valid';
      invalidPayload.statusDescription = 'Format token atau masukan verifikasi tidak memenuhi standar keamanan SATU DPBI.';
      res.status(400).json(formatPublicVerifyApiPayload(invalidPayload, null, { checkedInput: rawInput }));
      return;
    }

    const sourceParam = String(req.query.source || '').toLowerCase();
    if (sourceParam === 'qr') {
      const qrCheck = validateVerifyQrContent(rawInput, req.get('host') || undefined);
      if (!qrCheck.allowed) {
        const qrInvalidPayload = buildPublicVerificationResponse(null, { queriedInput: rawInput });
        qrInvalidPayload.verificationStatus = 'token_qr_tidak_valid';
        qrInvalidPayload.statusLabel = 'Token QR Code Tidak Valid';
        qrInvalidPayload.statusDescription =
          qrCheck.reason || 'QR Code tidak berasal dari domain verifikasi resmi SATU DPBI.';
        res.json(formatPublicVerifyApiPayload(qrInvalidPayload, null, { checkedInput: rawInput }));
        return;
      }
    }

    const db = getDb();
    const row = findOfficialDocByPublicInput(db, rawInput);

    if (!row) {
      const deletedHit = findDeletedTombstoneByPublicInput(db, rawInput);
      if (deletedHit) {
        res.json(
          formatPublicVerifyApiPayload(deletedHit.payload, null, {
            checkedInput: rawInput,
          })
        );
        return;
      }
      res.json(
        formatPublicVerifyApiPayload(
          buildPublicVerificationResponse(null, { queriedInput: rawInput }),
          null,
          { checkedInput: rawInput }
        )
      );
      return;
    }

    const nowIso = new Date().toISOString();
    db.prepare(
      'UPDATE document_verifications SET check_count = check_count + 1, last_checked_at = ?, updated_at = ? WHERE document_id = ?'
    ).run(nowIso, nowIso, String(row.id));

    const payload = buildPublicVerificationResponse(toPublicVerifyInput(row), { nowIso, queriedInput: rawInput });
    let replacedByVerificationId: string | null = null;
    let replacedByNumber: string | null = null;
    if (row.replaced_by_id) {
      const repRow = db
        .prepare("SELECT verification_id, document_number, status, deleted_at FROM official_documents WHERE id = ? AND deleted_at IS NULL LIMIT 1")
        .get(String(row.replaced_by_id)) as { verification_id?: string; document_number?: string; status?: string } | undefined;
      if (repRow && repRow.status === 'diterbitkan') {
        replacedByVerificationId = repRow.verification_id ? String(repRow.verification_id) : null;
        replacedByNumber = repRow.document_number ? String(repRow.document_number) : null;
      }
    }
    const statusHistory = getPublicStatusHistory(db, row);
    const signers = getSanitizedPublicSigners(db, String(row.id));
    res.json(
      formatPublicVerifyApiPayload(payload, row, {
        checkedInput: rawInput,
        statusHistory,
        signers,
        replacedByVerificationId,
        replacedByNumber,
      })
    );
  };

  app.get('/api/public/verify', handlePublicVerifyLookup);
  app.get('/api/public/verify/:id', handlePublicVerifyLookup);

  app.post('/api/public/verify/check-hash', pdfUpload.single('file'), async (req: Request, res: Response) => {
    setNoStoreVerifyHeaders(res);
    const throttle = checkGenericThrottle(`pub-verify-hash:${req.ip || 'local'}`, 30, 60_000);
    if (!throttle.allowed) {
      res.setHeader('Retry-After', String(throttle.retryAfterSec));
      res.status(429).json({
        error: `Batas pengecekan berkas dokumen tercapai. Tunggu ${throttle.retryAfterSec} detik.`,
        code: 429,
      });
      return;
    }

    const file = req.file;
    if (!file || file.buffer.length < 16) {
      res.status(400).json({ error: 'Unggah berkas PDF atau DOCX yang valid untuk verifikasi.', code: 400 });
      return;
    }

    const isPdf = file.buffer.subarray(0, 5).toString('ascii') === '%PDF-';
    const isZipDocx =
      file.buffer.length >= 30 &&
      file.buffer[0] === 0x50 &&
      file.buffer[1] === 0x4b &&
      file.buffer[2] === 0x03 &&
      file.buffer[3] === 0x04 &&
      (file.originalname.toLowerCase().endsWith('.docx') || file.mimetype.includes('wordprocessingml'));

    if (!isPdf && !isZipDocx) {
      res.status(400).json({ error: 'Berkas yang diunggah wajib berformat PDF (.pdf) atau Word (.docx) yang sah.', code: 400 });
      return;
    }

    const uploadedSha256 = sha256(file.buffer);
    const rawQuery = String(req.body?.query || req.body?.verificationId || req.body?.documentNumber || '').trim();
    const checkedLabel = rawQuery || file.originalname || 'Berkas Unggahan';
    const db = getDb();

    let row: Record<string, unknown> | undefined;
    let matchedArtifactType: 'final_pdf' | 'source_docx' | 'metadata_only' | null = null;

    if (isZipDocx) {
      const docxInsp = await inspectUploadedDocx(file.buffer, { documentKind: 'surat_resmi' });
      if (!docxInsp.validFile) {
        res.status(422).json({
          error: docxInsp.reasons[0] || 'Berkas DOCX tidak dapat dibaca aman atau mengandung komponen dilarang.',
          code: 422,
        });
        return;
      }

      if (rawQuery) {
        row = findOfficialDocByPublicInput(db, rawQuery);
      }
      if (!row) {
        const attMatch = db
          .prepare(
            `SELECT d.* FROM official_documents d
             INNER JOIN document_attachments a ON a.document_id = d.id
             INNER JOIN stored_files sf ON sf.id = a.file_id
             WHERE sf.checksum_sha256 = ? AND d.deleted_at IS NULL LIMIT 1`
          )
          .get(uploadedSha256) as Record<string, unknown> | undefined;
        if (attMatch) {
          row = attMatch;
          matchedArtifactType = 'source_docx';
        }
      }
      if (!row && docxInsp.detectedVerificationIds.length > 0) {
        for (const vid of docxInsp.detectedVerificationIds) {
          const hit = findOfficialDocByPublicInput(db, vid);
          if (hit) {
            row = hit;
            matchedArtifactType = 'metadata_only';
            break;
          }
        }
      }
      if (!row && docxInsp.detectedNumbers.length > 0) {
        for (const num of docxInsp.detectedNumbers) {
          const hit = findOfficialDocByPublicInput(db, num);
          if (hit) {
            row = hit;
            matchedArtifactType = 'metadata_only';
            break;
          }
        }
      }

      if (!row) {
        const deletedDocxHit =
          (rawQuery ? findDeletedTombstoneByPublicInput(db, rawQuery) : null) ||
          findDeletedTombstoneBySha256(db, uploadedSha256) ||
          docxInsp.detectedVerificationIds.map((vid) => findDeletedTombstoneByPublicInput(db, vid)).find(Boolean) ||
          docxInsp.detectedNumbers.map((num) => findDeletedTombstoneByPublicInput(db, num)).find(Boolean) ||
          null;
        if (deletedDocxHit) {
          res.json(
            formatPublicVerifyApiPayload(deletedDocxHit.payload, null, {
              checkedInput: checkedLabel,
              computedSha256: uploadedSha256,
              matchedArtifactType: null,
            })
          );
          return;
        }
        res.json(
          formatPublicVerifyApiPayload(
            buildPublicVerificationResponse(null, { queriedInput: checkedLabel }),
            null,
            {
              checkedInput: checkedLabel,
              computedSha256: uploadedSha256,
              matchedArtifactType: null,
            }
          )
        );
        return;
      }

      if (!matchedArtifactType) {
        const hasExactDocx = db
          .prepare(
            `SELECT 1 FROM document_attachments a
             INNER JOIN stored_files sf ON sf.id = a.file_id
             WHERE a.document_id = ? AND sf.checksum_sha256 = ? LIMIT 1`
          )
          .get(String(row.id), uploadedSha256);
        matchedArtifactType = hasExactDocx ? 'source_docx' : 'metadata_only';
      }

      const nowIso = new Date().toISOString();
      db.prepare(
        'UPDATE document_verifications SET check_count = check_count + 1, last_checked_at = ?, updated_at = ? WHERE document_id = ?'
      ).run(nowIso, nowIso, String(row.id));

      const basePayload = buildPublicVerificationResponse(toPublicVerifyInput(row), { nowIso, queriedInput: checkedLabel });
      if (basePayload.verificationStatus === 'valid' && matchedArtifactType === 'metadata_only') {
        basePayload.statusDescription =
          'Dokumen terdaftar sah di SATU DPBI berdasarkan nomor/token di dalam naskah DOCX. Hash berkas DOCX berbeda dari PDF terbitan final yang telah berstempel QR.';
      } else if (basePayload.verificationStatus === 'valid' && matchedArtifactType === 'source_docx') {
        basePayload.statusDescription =
          'Berkas DOCX cocok 100% dengan dokumen sumber resmi yang tersimpan pada sistem pengajuan SATU DPBI.';
      }
      basePayload.hashMatchesUploadedFile = matchedArtifactType === 'source_docx';
      const statusHistory = getPublicStatusHistory(db, row);
      res.json(
        formatPublicVerifyApiPayload(basePayload, row, {
          checkedInput: checkedLabel,
          computedSha256: uploadedSha256,
          matchedArtifactType,
          statusHistory,
        })
      );
      return;
    }

    // PDF verification flow: query > exact SHA-256 > FlateDecode/metadata identifier lookup
    if (rawQuery) {
      row = findOfficialDocByPublicInput(db, rawQuery);
    } else {
      row = db
        .prepare('SELECT * FROM official_documents WHERE final_pdf_sha256 = ? AND deleted_at IS NULL LIMIT 1')
        .get(uploadedSha256) as Record<string, unknown> | undefined;
    }

    let pdfExtractInfo: Awaited<ReturnType<typeof extractIdentifiersFromPdfBuffer>> | null = null;
    if (!row) {
      pdfExtractInfo = await extractIdentifiersFromPdfBuffer(file.buffer);
      if (!pdfExtractInfo.validPdf) {
        const unverifiable = buildPublicVerificationResponse(null, { queriedInput: checkedLabel });
        unverifiable.verificationStatus = 'file_tidak_dapat_diverifikasi';
        unverifiable.statusLabel = 'File PDF Tidak Dapat Diverifikasi';
        unverifiable.statusDescription =
          pdfExtractInfo.errorReason || 'Berkas PDF rusak atau terenkripsi sehingga tidak dapat diperiksa otomatis.';
        res.json(
          formatPublicVerifyApiPayload(unverifiable, null, {
            checkedInput: checkedLabel,
            computedSha256: uploadedSha256,
            matchedArtifactType: null,
          })
        );
        return;
      }
      for (const vid of pdfExtractInfo.detectedVerificationIds) {
        const hit = findOfficialDocByPublicInput(db, vid);
        if (hit) {
          row = hit;
          matchedArtifactType = 'metadata_only';
          break;
        }
      }
      if (!row) {
        for (const num of pdfExtractInfo.detectedNumbers) {
          const hit = findOfficialDocByPublicInput(db, num);
          if (hit) {
            row = hit;
            matchedArtifactType = 'metadata_only';
            break;
          }
        }
      }
    }

    if (!row) {
      const deletedPdfHit =
        (rawQuery ? findDeletedTombstoneByPublicInput(db, rawQuery) : null) ||
        findDeletedTombstoneBySha256(db, uploadedSha256) ||
        pdfExtractInfo?.detectedVerificationIds.map((vid) => findDeletedTombstoneByPublicInput(db, vid)).find(Boolean) ||
        pdfExtractInfo?.detectedNumbers.map((num) => findDeletedTombstoneByPublicInput(db, num)).find(Boolean) ||
        null;
      if (deletedPdfHit) {
        res.json(
          formatPublicVerifyApiPayload(deletedPdfHit.payload, null, {
            checkedInput: checkedLabel,
            computedSha256: uploadedSha256,
          })
        );
        return;
      }
      const notFoundPayload = buildPublicVerificationResponse(null, { queriedInput: checkedLabel });
      if (pdfExtractInfo?.isScanned) {
        notFoundPayload.verificationStatus = 'perlu_pemeriksaan_manual';
        notFoundPayload.statusLabel = 'Berkas Memerlukan Pemeriksaan Manual';
        notFoundPayload.statusDescription =
          'Berkas PDF terbaca sebagai dokumen hasil pindaian gambar tanpa lapisan teks atau nomor dokumen yang terbaca otomatis. Masukkan nomor dokumen atau pindai QR Code pada lembar dokumen.';
      }
      res.json(
        formatPublicVerifyApiPayload(notFoundPayload, null, {
          checkedInput: checkedLabel,
          computedSha256: uploadedSha256,
        })
      );
      return;
    }

    const nowIso = new Date().toISOString();
    db.prepare(
      'UPDATE document_verifications SET check_count = check_count + 1, last_checked_at = ?, updated_at = ? WHERE document_id = ?'
    ).run(nowIso, nowIso, String(row.id));

    const payload = buildPublicVerificationResponse(toPublicVerifyInput(row), {
      uploadedFileSha256: uploadedSha256,
      nowIso,
      queriedInput: checkedLabel,
    });
    const statusHistory = getPublicStatusHistory(db, row);
    res.json(
      formatPublicVerifyApiPayload(payload, row, {
        checkedInput: checkedLabel,
        computedSha256: uploadedSha256,
        matchedArtifactType: payload.hashMatchesUploadedFile ? 'final_pdf' : matchedArtifactType,
        statusHistory,
      })
    );
  });

  app.get('/api/public/verify/:id/qr.svg', (req: Request, res: Response) => {
    const id = extractVerificationIdFromInput(String(req.params.id || ''));
    if (!id || id.length > 90 || !isValidVerifySlug(toSafeDocumentSlug(id))) {
      res.status(400).send('ID verifikasi tidak valid');
      return;
    }
    const verifyUrl = buildVerificationUrl(id);
    const svg = generateQrSvgWithCenterLogo(verifyUrl, 240);
    const asDownload = req.query.download === '1' || req.query.download === 'true';
    res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
    if (asDownload) {
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="qr-${id.replace(/[^a-zA-Z0-9._-]+/g, '_')}.svg"`
      );
    }
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.send(svg);
  });

  app.get('/api/public/verify/:id/qr.png', async (req: Request, res: Response) => {
    const id = extractVerificationIdFromInput(String(req.params.id || ''));
    if (!id || id.length > 90 || !isValidVerifySlug(toSafeDocumentSlug(id))) {
      res.status(400).send('ID verifikasi tidak valid');
      return;
    }
    const verifyUrl = buildVerificationUrl(id);
    const pngBuffer = await generateQrPngBuffer(verifyUrl, 420);
    const asDownload = req.query.download === '1' || req.query.download === 'true';
    res.setHeader('Content-Type', 'image/png');
    if (asDownload) {
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="qr-${id.replace(/[^a-zA-Z0-9._-]+/g, '_')}.png"`
      );
    }
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.send(pngBuffer);
  });

  app.get('/api/public/verify/:id/preview-pdf', (req: Request, res: Response) => {
    setNoStoreVerifyHeaders(res);
    const throttle = checkGenericThrottle(`pub-verify-pdf:${req.ip || 'local'}`, 40, 60_000);
    if (!throttle.allowed) {
      res.status(429).json({ error: 'Terlalu banyak permintaan pratinjau PDF.', code: 429 });
      return;
    }
    const rawParam = String(req.params.id || '').trim();
    const db = getDb();
    const foundDoc = findOfficialDocByPublicInput(db, rawParam);

    if (
      !foundDoc ||
      String(foundDoc.status) !== 'diterbitkan' ||
      Number(foundDoc.public_preview_allowed ?? 1) !== 1 ||
      !foundDoc.final_file_id
    ) {
      res.status(404).json({ error: 'Pratinjau PDF publik tidak tersedia untuk dokumen ini.', code: 404 });
      return;
    }
    const loaded = loadStoredFileBuffer(db, String(foundDoc.final_file_id));
    if (!loaded) {
      res.status(404).json({ error: 'Berkas PDF final tidak ditemukan di penyimpanan aman.', code: 404 });
      return;
    }
    const asDownload = req.query.download === '1' || req.query.download === 'true';
    const docVerId = String(foundDoc.verification_id || rawParam);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `${asDownload ? 'attachment' : 'inline'}; filename="${path.basename(String(foundDoc.final_file_name || `${docVerId}.pdf`)).replace(/"/g, '')}"`
    );
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(loaded.buffer);
  });

  // =========================================================================
  // B. PUSAT DOKUMEN RESMI, TTE INTERNAL & SERTIFIKAT MASSAL
  // =========================================================================
  app.get('/api/doc-center/overview', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const allRows = db.prepare('SELECT * FROM official_documents WHERE deleted_at IS NULL ORDER BY updated_at DESC').all() as Record<string, unknown>[];
    const visibleDocs = allRows.filter((r) => canUserAccessOfficialDoc(user, r, db));

    const statusCounts: Record<string, number> = {};
    for (const d of visibleDocs) {
      const st = String(d.status);
      statusCounts[st] = (statusCounts[st] || 0) + 1;
    }

    const batches = db.prepare('SELECT status FROM document_batches').all() as { status: string }[];
    const signerRows = db
      .prepare(
        `SELECT u.id, u.full_name, u.role, p.position_title
         FROM users u
         LEFT JOIN personnel p ON p.id = u.personnel_id
         WHERE u.account_status = 'aktif'
           AND u.role IN ('super_admin', 'wakil_super_admin', 'penanggung_jawab', 'sekretariat_nasional', 'pengurus_nasional')
         ORDER BY CASE u.role WHEN 'super_admin' THEN 1 WHEN 'penanggung_jawab' THEN 2 WHEN 'wakil_super_admin' THEN 3 ELSE 4 END, u.full_name ASC`
      )
      .all() as Record<string, unknown>[];

    const recentAudit = db
      .prepare('SELECT * FROM document_audit_logs ORDER BY created_at DESC LIMIT 20')
      .all() as Record<string, unknown>[];

    res.json({
      stats: {
        totalVisible: visibleDocs.length,
        waitingSuperAdmin: statusCounts['menunggu_persetujuan_super_admin'] || 0,
        issuedCount: statusCounts['diterbitkan'] || 0,
        needsRevisionCount: statusCounts['perlu_perbaikan'] || 0,
        revokedCount: statusCounts['dicabut'] || 0,
        draftCount: (statusCounts['draft'] || 0) + (statusCounts['siap_diajukan'] || 0),
        totalBatches: batches.length,
        pendingBatches: batches.filter((b) => b.status === 'menunggu_persetujuan_super_admin').length,
      },
      capabilities: {
        canApproveDocs: ['super_admin', 'koordinator_wilayah'].includes(user.role),
        canSignInternalTte: ['super_admin', 'koordinator_wilayah'].includes(user.role),
        canRevokeDocs: user.role === 'super_admin',
        canManageTemplates: ['super_admin', 'sekretariat_nasional'].includes(user.role),
        canManageKopRegional: ['super_admin', 'sekretariat_nasional', 'koordinator_wilayah'].includes(user.role),
        canManageNumbering: user.role === 'super_admin',
        canCreateDocs: !['alumni'].includes(user.role),
        canRunBulkCertificates: ['super_admin', 'wakil_super_admin', 'sekretariat_nasional', 'pengurus_nasional'].includes(
          user.role
        ),
        approvalScope:
          user.role === 'super_admin'
            ? 'nasional'
            : user.role === 'koordinator_wilayah'
            ? user.provinceName || user.provinceCode || 'wilayah'
            : null,
      },
      signerCandidates: signerRows.map((s) => ({
        userId: String(s.id),
        fullName: String(s.full_name),
        role: String(s.role),
        positionTitle: s.position_title ? String(s.position_title) : 'Pimpinan DPBI',
      })),
      documentTypes: listOfficialDocumentTypes(db, user.role === 'super_admin'),
      fieldDefinitions: OFFICIAL_DOC_FIELD_DEFINITIONS,
      certificateTypes: (
        db
          .prepare('SELECT * FROM document_certificate_types ORDER BY sort_order ASC, code ASC')
          .all() as Record<string, unknown>[]
      ).map((ct) => ({
        code: String(ct.code),
        label: String(ct.label),
        description: String(ct.description || ''),
        isSystem: Number(ct.is_system || 0) === 1,
        isActive: Number(ct.is_active || 0) === 1,
        sortOrder: Number(ct.sort_order || 10),
        createdBy: String(ct.created_by || 'system'),
        createdAt: String(ct.created_at),
        updatedAt: String(ct.updated_at),
      })),
      settings: {
        officialDocFooterText: getOfficialDocFooterText(db),
      },
      defaultLetterhead: loadDefaultLetterheadConfig(db),
      recentAudit: recentAudit
        .filter((a) => user.role === 'super_admin' || ['sekretariat_nasional', 'wakil_super_admin', 'penanggung_jawab', 'pengurus_nasional'].includes(user.role) || (user.role === 'koordinator_wilayah' && visibleDocs.some((d) => String(d.id) === String(a.document_id))) || String(a.actor_user_id) === user.id)
        .slice(0, 12)
        .map((a) => ({
          id: String(a.id),
          documentId: a.document_id ? String(a.document_id) : null,
          batchId: a.batch_id ? String(a.batch_id) : null,
          action: String(a.action),
          fromStatus: a.from_status ? String(a.from_status) : null,
          toStatus: a.to_status ? String(a.to_status) : null,
          actorName: String(a.actor_name),
          actorRole: String(a.actor_role),
          note: String(a.note || ''),
          createdAt: String(a.created_at),
        })),
    });
  });

  app.get('/api/doc-center/bootstrap', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    res.json({
      ok: true,
      documentTypes: listOfficialDocumentTypes(db, user.role === 'super_admin'),
      fieldDefinitions: OFFICIAL_DOC_FIELD_DEFINITIONS,
      numberingKindOptions: ['surat', 'sertifikat', 'proposal'],
      capabilities: {
        canManageDocTypes: user.role === 'super_admin',
      },
    });
  });

  app.get('/api/doc-center/doc-types', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const includeInactive =
      String(req.query.includeInactive || '') === '1' && req.authUser?.role === 'super_admin';
    res.json({
      documentTypes: listOfficialDocumentTypes(db, includeInactive),
      fieldDefinitions: OFFICIAL_DOC_FIELD_DEFINITIONS,
    });
  });

  app.post('/api/doc-center/doc-types', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (user.role !== 'super_admin') {
      res.status(403).json({ error: 'Hanya Super Admin yang berwenang menambah master jenis dokumen resmi.', code: 403 });
      return;
    }
    const db = getDb();
    const b = req.body ?? {};
    const label = String(b.label || '').trim();
    const rawKind = String(b.kind || label)
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 48);
    const code = String(b.code || b.defaultLetterCode || '')
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9-]/g, '')
      .slice(0, 12);

    if (!rawKind || rawKind.length < 2) {
      res.status(422).json({ error: 'Kode pengenal jenis dokumen tidak valid.', code: 422 });
      return;
    }
    if (!code || code.length < 2) {
      res.status(422).json({ error: 'Kode surat/dokumen minimal 2 karakter huruf kapital/angka.', code: 422 });
      return;
    }
    if (label.length < 3 || label.length > 120) {
      res.status(422).json({ error: 'Nama jenis dokumen harus 3–120 karakter.', code: 422 });
      return;
    }

    const exists = db.prepare('SELECT kind FROM official_document_types WHERE kind = ?').get(rawKind);
    if (exists) {
      res.status(409).json({ error: `Jenis dokumen '${rawKind}' sudah ada.`, code: 409 });
      return;
    }

    const numberingKind: OfficialNumberingKind =
      b.numberingKind === 'proposal' || b.numberingKind === 'sertifikat' ? b.numberingKind : 'surat';
    const category = String(b.category || (numberingKind === 'sertifikat' ? 'sertifikat' : numberingKind === 'proposal' ? 'proposal' : 'persuratan')).trim();
    const description = String(b.description || '').trim().slice(0, 300);
    const numberFormat = String(
      b.numberFormat ||
        (numberingKind === 'sertifikat'
          ? 'DPBI/SERT/{KODE}/{BATCH}/{TAHUN}/{SEQ}'
          : numberingKind === 'proposal'
          ? '{SEQ}/DPBI/{KEGIATAN}/{BULAN_ROMAWI}/{TAHUN}'
          : '{SEQ}/DPBI/{KODE}/{BULAN_ROMAWI}/{TAHUN}')
    ).trim();
    const scopeLevel = b.scopeLevel === 'nasional' || b.scopeLevel === 'wilayah' ? b.scopeLevel : 'semua';
    const defaultOrientation = b.defaultOrientation === 'landscape' ? 'landscape' : 'portrait';
    const signerRules = Array.isArray(b.signerRules) && b.signerRules.length > 0
      ? b.signerRules.map(String)
      : ['super_admin', 'wakil_super_admin'];
    const requiredDocs = Array.isArray(b.requiredDocs) && b.requiredDocs.length > 0
      ? b.requiredDocs.map(String)
      : ['Berkas Draf PDF'];
    const defaultRules = buildDefaultFieldRulesForType({
      kind: rawKind,
      label,
      defaultLetterCode: code,
      numberingKind,
      requiresActivityCode: Boolean(b.requiresActivityCode),
      showsRecipient: b.showsRecipient !== false,
      showsUnitRegion: b.showsUnitRegion !== false,
      showsBatch: Boolean(b.showsBatch),
      showsExpiry: Boolean(b.showsExpiry),
      showsSubject: b.showsSubject !== false,
      defaultOrientation,
    });
    const fieldRules = {
      ...defaultRules,
      ...(b.fieldRules && typeof b.fieldRules === 'object' ? b.fieldRules : {}),
    };
    const sortOrder = Number.isFinite(Number(b.sortOrder)) ? Math.max(1, Math.min(999, Math.round(Number(b.sortOrder)))) : 50;
    const nowIso = new Date().toISOString();

    db.prepare(
      `INSERT INTO official_document_types (
        kind, code, label, category, numbering_kind, description, number_format, is_active,
        signer_rules_json, required_docs_json, scope_level, field_rules_json, default_letter_code,
        requires_activity_code, shows_recipient, shows_unit_region, shows_batch, shows_expiry,
        shows_subject, default_orientation, is_system, sort_order, created_by, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`
    ).run(
      rawKind,
      code,
      label,
      category,
      numberingKind,
      description,
      numberFormat,
      b.isActive !== false ? 1 : 0,
      JSON.stringify(signerRules),
      JSON.stringify(requiredDocs),
      scopeLevel,
      JSON.stringify(fieldRules),
      code,
      b.requiresActivityCode ? 1 : 0,
      fieldRules.recipientName !== 'hidden' ? 1 : 0,
      fieldRules.unitOrRegion !== 'hidden' ? 1 : 0,
      fieldRules.batchCode !== 'hidden' ? 1 : 0,
      b.showsExpiry ? 1 : 0,
      fieldRules.subject !== 'hidden' ? 1 : 0,
      defaultOrientation,
      sortOrder,
      user.id,
      nowIso,
      nowIso
    );

    writeAuditLog(db, user, 'CREATE_OFFICIAL_DOC_TYPE', 'official_document_types', rawKind, 'berhasil', `${code} — ${label}`);
    res.status(201).json({ ok: true, documentType: findOfficialDocumentType(db, rawKind) });
  });

  app.patch('/api/doc-center/doc-types/:kind', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (user.role !== 'super_admin') {
      res.status(403).json({ error: 'Hanya Super Admin yang berwenang mengubah master jenis dokumen resmi.', code: 403 });
      return;
    }
    const kind = String(req.params.kind || '').trim();
    const db = getDb();
    const existing = db.prepare('SELECT * FROM official_document_types WHERE kind = ?').get(kind) as
      | Record<string, unknown>
      | undefined;
    if (!existing) {
      res.status(404).json({ error: `Jenis dokumen '${kind}' tidak ditemukan.`, code: 404 });
      return;
    }

    const b = req.body ?? {};
    const curMapped = mapOfficialDocTypeRow(existing);
    const nextLabel = b.label !== undefined ? String(b.label).trim() : curMapped.label;
    const nextCode =
      b.code !== undefined || b.defaultLetterCode !== undefined
        ? String(b.code ?? b.defaultLetterCode).trim().toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 12)
        : curMapped.defaultLetterCode;
    if (nextLabel.length < 3 || nextLabel.length > 120) {
      res.status(422).json({ error: 'Nama jenis dokumen harus 3–120 karakter.', code: 422 });
      return;
    }
    const nextNumberingKind: OfficialNumberingKind =
      b.numberingKind === 'proposal' || b.numberingKind === 'sertifikat' || b.numberingKind === 'surat'
        ? b.numberingKind
        : curMapped.numberingKind;
    const nextFieldRules =
      b.fieldRules && typeof b.fieldRules === 'object'
        ? { ...curMapped.fieldRules, ...b.fieldRules }
        : curMapped.fieldRules;
    const nextSignerRules = Array.isArray(b.signerRules) ? b.signerRules.map(String) : curMapped.signerRules;
    const nextRequiredDocs = Array.isArray(b.requiredDocs) ? b.requiredDocs.map(String) : curMapped.requiredDocs;
    const nowIso = new Date().toISOString();

    db.prepare(
      `UPDATE official_document_types
       SET code = ?, default_letter_code = ?, label = ?, category = ?, numbering_kind = ?, description = ?,
           number_format = ?, is_active = ?, signer_rules_json = ?, required_docs_json = ?, scope_level = ?,
           field_rules_json = ?, shows_recipient = ?, shows_unit_region = ?, shows_batch = ?, shows_subject = ?,
           shows_expiry = ?, requires_activity_code = ?, default_orientation = ?, sort_order = ?, updated_at = ?
       WHERE kind = ?`
    ).run(
      nextCode || curMapped.defaultLetterCode,
      nextCode || curMapped.defaultLetterCode,
      nextLabel,
      b.category !== undefined ? String(b.category).trim() : curMapped.category,
      nextNumberingKind,
      b.description !== undefined ? String(b.description).trim().slice(0, 300) : curMapped.description,
      b.numberFormat !== undefined ? String(b.numberFormat).trim() : curMapped.numberFormat,
      b.isActive !== undefined ? (b.isActive ? 1 : 0) : curMapped.isActive ? 1 : 0,
      JSON.stringify(nextSignerRules),
      JSON.stringify(nextRequiredDocs),
      b.scopeLevel === 'nasional' || b.scopeLevel === 'wilayah' || b.scopeLevel === 'semua' ? b.scopeLevel : curMapped.scopeLevel,
      JSON.stringify(nextFieldRules),
      nextFieldRules.recipientName !== 'hidden' ? 1 : 0,
      nextFieldRules.unitOrRegion !== 'hidden' ? 1 : 0,
      nextFieldRules.batchCode !== 'hidden' ? 1 : 0,
      nextFieldRules.subject !== 'hidden' ? 1 : 0,
      b.showsExpiry !== undefined ? (b.showsExpiry ? 1 : 0) : curMapped.showsExpiry ? 1 : 0,
      b.requiresActivityCode !== undefined ? (b.requiresActivityCode ? 1 : 0) : curMapped.requiresActivityCode ? 1 : 0,
      b.defaultOrientation === 'landscape' || b.defaultOrientation === 'portrait' ? b.defaultOrientation : curMapped.defaultOrientation,
      b.sortOrder !== undefined && Number.isFinite(Number(b.sortOrder))
        ? Math.max(1, Math.min(999, Math.round(Number(b.sortOrder))))
        : curMapped.sortOrder,
      nowIso,
      kind
    );

    writeAuditLog(db, user, 'UPDATE_OFFICIAL_DOC_TYPE', 'official_document_types', kind, 'berhasil', nextLabel);
    res.json({ ok: true, documentType: findOfficialDocumentType(db, kind) });
  });

  app.delete('/api/doc-center/doc-types/:kind', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (user.role !== 'super_admin') {
      res.status(403).json({ error: 'Hanya Super Admin yang berwenang menghapus jenis dokumen.', code: 403 });
      return;
    }
    const kind = String(req.params.kind || '').trim();
    const db = getDb();
    const existing = db.prepare('SELECT kind, is_system FROM official_document_types WHERE kind = ?').get(kind) as
      | { kind: string; is_system: number }
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Jenis dokumen tidak ditemukan.', code: 404 });
      return;
    }
    if (Number(existing.is_system || 0) === 1) {
      res.status(422).json({ error: 'Jenis dokumen bawaan sistem tidak dapat dihapus, cukup nonaktifkan jika perlu.', code: 422 });
      return;
    }
    const inUse = db.prepare('SELECT 1 FROM official_documents WHERE document_kind = ? LIMIT 1').get(kind);
    if (inUse) {
      res.status(409).json({ error: 'Jenis dokumen sudah dipakai oleh arsip dokumen resmi; nonaktifkan alih-alih menghapus.', code: 409 });
      return;
    }
    db.prepare('DELETE FROM official_document_types WHERE kind = ?').run(kind);
    writeAuditLog(db, user, 'DELETE_OFFICIAL_DOC_TYPE', 'official_document_types', kind, 'berhasil', kind);
    res.json({ ok: true });
  });

  app.get('/api/doc-center/certificate-types', requireAuth, (_req, res: Response) => {
    const db = getDb();
    const rows = db
      .prepare('SELECT * FROM document_certificate_types ORDER BY sort_order ASC, code ASC')
      .all() as Record<string, unknown>[];
    res.json({
      certificateTypes: rows.map((ct) => ({
        code: String(ct.code),
        label: String(ct.label),
        description: String(ct.description || ''),
        isSystem: Number(ct.is_system || 0) === 1,
        isActive: Number(ct.is_active || 0) === 1,
        sortOrder: Number(ct.sort_order || 10),
        createdBy: String(ct.created_by || 'system'),
        createdAt: String(ct.created_at),
        updatedAt: String(ct.updated_at),
      })),
    });
  });

  app.post('/api/doc-center/certificate-types', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (user.role !== 'super_admin') {
      res.status(403).json({ error: 'Hanya Super Admin yang berwenang menambah kode jenis sertifikat.', code: 403 });
      return;
    }
    const code = String(req.body?.code || '').trim().toUpperCase();
    const label = String(req.body?.label || '').trim();
    const description = String(req.body?.description || '').trim().slice(0, 300);
    const sortOrder = Number.isFinite(Number(req.body?.sortOrder)) ? Math.max(1, Math.min(999, Math.round(Number(req.body?.sortOrder)))) : 50;

    if (!/^[A-Z0-9]{2,10}$/.test(code)) {
      res.status(400).json({ error: 'Kode jenis sertifikat harus 2–10 karakter huruf kapital atau angka tanpa spasi.', code: 400 });
      return;
    }
    if (label.length < 3 || label.length > 120) {
      res.status(400).json({ error: 'Label jenis sertifikat harus terdiri dari 3 sampai 120 karakter.', code: 400 });
      return;
    }

    const db = getDb();
    const exists = db.prepare('SELECT code FROM document_certificate_types WHERE UPPER(code) = ?').get(code);
    if (exists) {
      res.status(409).json({ error: `Kode jenis sertifikat '${code}' sudah terdaftar.`, code: 409 });
      return;
    }

    const nowIso = new Date().toISOString();
    db.prepare(
      `INSERT INTO document_certificate_types (code, label, description, is_system, is_active, sort_order, created_by, created_at, updated_at)
       VALUES (?, ?, ?, 0, 1, ?, ?, ?, ?)`
    ).run(code, label, description, sortOrder, user.fullName, nowIso, nowIso);

    writeDocumentAudit(db, {
      action: 'CREATE_CERTIFICATE_TYPE',
      actorId: user.id,
      actorName: user.fullName,
      actorRole: user.role,
      note: `${code} — ${label}`,
    });
    writeAuditLog(db, user, 'CREATE_CERTIFICATE_TYPE', 'document_certificate_types', code, 'berhasil', label);

    res.status(201).json({
      ok: true,
      certificateType: {
        code,
        label,
        description,
        isSystem: false,
        isActive: true,
        sortOrder,
        createdBy: user.fullName,
        createdAt: nowIso,
        updatedAt: nowIso,
      },
    });
  });

  app.patch('/api/doc-center/certificate-types/:code', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (user.role !== 'super_admin') {
      res.status(403).json({ error: 'Hanya Super Admin yang berwenang mengubah kode jenis sertifikat.', code: 403 });
      return;
    }
    const code = String(req.params.code || '').trim().toUpperCase();
    const db = getDb();
    const existing = db.prepare('SELECT * FROM document_certificate_types WHERE UPPER(code) = ?').get(code) as
      | Record<string, unknown>
      | undefined;
    if (!existing) {
      res.status(404).json({ error: `Kode jenis sertifikat '${code}' tidak ditemukan.`, code: 404 });
      return;
    }

    const nextLabel = req.body?.label !== undefined ? String(req.body.label).trim() : String(existing.label);
    const nextDescription =
      req.body?.description !== undefined ? String(req.body.description).trim().slice(0, 300) : String(existing.description || '');
    const nextIsActive = req.body?.isActive !== undefined ? (req.body.isActive ? 1 : 0) : Number(existing.is_active ?? 1);
    const nextSortOrder =
      req.body?.sortOrder !== undefined && Number.isFinite(Number(req.body.sortOrder))
        ? Math.max(1, Math.min(999, Math.round(Number(req.body.sortOrder))))
        : Number(existing.sort_order ?? 10);

    if (nextLabel.length < 3 || nextLabel.length > 120) {
      res.status(400).json({ error: 'Label jenis sertifikat harus terdiri dari 3 sampai 120 karakter.', code: 400 });
      return;
    }

    const nowIso = new Date().toISOString();
    db.prepare(
      `UPDATE document_certificate_types
       SET label = ?, description = ?, is_active = ?, sort_order = ?, updated_at = ?
       WHERE code = ?`
    ).run(nextLabel, nextDescription, nextIsActive, nextSortOrder, nowIso, String(existing.code));

    writeDocumentAudit(db, {
      action: 'UPDATE_CERTIFICATE_TYPE',
      actorId: user.id,
      actorName: user.fullName,
      actorRole: user.role,
      note: `${String(existing.code)} — ${nextLabel} (${nextIsActive ? 'aktif' : 'nonaktif'})`,
    });
    writeAuditLog(db, user, 'UPDATE_CERTIFICATE_TYPE', 'document_certificate_types', String(existing.code), 'berhasil', nextLabel);

    res.json({
      ok: true,
      certificateType: {
        code: String(existing.code),
        label: nextLabel,
        description: nextDescription,
        isSystem: Number(existing.is_system || 0) === 1,
        isActive: nextIsActive === 1,
        sortOrder: nextSortOrder,
        createdBy: String(existing.created_by || 'system'),
        createdAt: String(existing.created_at),
        updatedAt: nowIso,
      },
    });
  });

  app.delete('/api/doc-center/certificate-types/:code', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (user.role !== 'super_admin') {
      res.status(403).json({ error: 'Hanya Super Admin yang berwenang menghapus kode jenis sertifikat.', code: 403 });
      return;
    }
    const code = String(req.params.code || '').trim().toUpperCase();
    const db = getDb();
    const existing = db.prepare('SELECT * FROM document_certificate_types WHERE UPPER(code) = ?').get(code) as
      | Record<string, unknown>
      | undefined;
    if (!existing) {
      res.status(404).json({ error: `Kode jenis sertifikat '${code}' tidak ditemukan.`, code: 404 });
      return;
    }
    if (Number(existing.is_system || 0) === 1) {
      res.status(409).json({
        error: `Kode bawaan sistem '${code}' tidak dapat dihapus. Anda dapat menonaktifkannya jika diperlukan.`,
        code: 409,
      });
      return;
    }
    const docRef = (
      db
        .prepare(
          `SELECT COUNT(*) AS c FROM official_documents
           WHERE document_kind IN ('sertifikat', 'piagam_penghargaan') AND UPPER(type_code) = ?`
        )
        .get(code) as { c: number }
    ).c;
    const batchRef = (
      db.prepare('SELECT COUNT(*) AS c FROM document_batches WHERE UPPER(cert_type_code) = ?').get(code) as { c: number }
    ).c;
    const itemRef = (
      db.prepare('SELECT COUNT(*) AS c FROM document_batch_items WHERE UPPER(cert_type_code) = ?').get(code) as { c: number }
    ).c;

    if (docRef > 0 || batchRef > 0 || itemRef > 0) {
      res.status(409).json({
        error: `Kode '${code}' sudah pernah digunakan pada dokumen atau batch sertifikat sehingga tidak dapat dihapus. Nonaktifkan statusnya saja.`,
        code: 409,
      });
      return;
    }

    db.prepare('DELETE FROM document_certificate_types WHERE code = ?').run(String(existing.code));
    writeDocumentAudit(db, {
      action: 'DELETE_CERTIFICATE_TYPE',
      actorId: user.id,
      actorName: user.fullName,
      actorRole: user.role,
      note: String(existing.code),
    });
    writeAuditLog(db, user, 'DELETE_CERTIFICATE_TYPE', 'document_certificate_types', String(existing.code), 'berhasil', 'Dihapus');
    res.json({ ok: true });
  });

  app.patch('/api/doc-center/settings', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (user.role !== 'super_admin') {
      res.status(403).json({ error: 'Hanya Super Admin yang berwenang memperbarui teks footer verifikasi resmi.', code: 403 });
      return;
    }
    const footerText = String(req.body?.officialDocFooterText || '').trim();
    if (footerText.length < 30 || footerText.length > 900) {
      res.status(422).json({ error: 'Teks footer verifikasi resmi harus terdiri dari 30 sampai 900 karakter.', code: 422 });
      return;
    }
    const db = getDb();
    const nowIso = new Date().toISOString();
    db.prepare(
      `INSERT INTO system_settings (key, value, updated_at) VALUES ('official_doc_footer_text', ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    ).run(footerText, nowIso);

    writeDocumentAudit(db, {
      action: 'UPDATE_OFFICIAL_DOC_FOOTER',
      actorId: user.id,
      actorName: user.fullName,
      actorRole: user.role,
      note: 'Memperbarui teks footer verifikasi digital dokumen resmi PDF.',
    });
    writeAuditLog(db, user, 'UPDATE_DOC_CENTER_SETTINGS', 'system_settings', 'official_doc_footer_text', 'berhasil', `${footerText.length} karakter`);
    res.json({ ok: true, officialDocFooterText: footerText });
  });

  // Templates
  app.get('/api/doc-center/templates', requireAuth, (_req, res: Response) => {
    const db = getDb();
    const rows = db
      .prepare('SELECT * FROM document_templates ORDER BY document_kind ASC, code ASC, version DESC')
      .all() as Record<string, unknown>[];
    res.json({ templates: rows.map(mapTemplateRow) });
  });

  app.post('/api/doc-center/templates', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!['super_admin', 'sekretariat_nasional'].includes(user.role)) {
      res.status(403).json({ error: 'Hanya Super Admin atau Sekretariat Nasional yang dapat mengelola templat resmi.', code: 403 });
      return;
    }
    const db = getDb();
    const code = String(req.body?.code || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '_');
    const documentKind = String(req.body?.documentKind || 'surat_resmi') as OfficialDocumentKind;
    const name = String(req.body?.name || '').trim();
    const letterheadTitle = String(req.body?.letterheadTitle || name).trim();
    const bodyTemplate = String(req.body?.bodyTemplate || '').trim();
    const orientation = req.body?.orientation === 'landscape' ? 'landscape' : 'portrait';
    const numberingRule = String(req.body?.numberingRule || '[001]/DPBI/[KODE]/[ROMAWI]/[TAHUN]').trim();
    const footerText = String(req.body?.footerText || '').trim();

    if (!code || !name || !bodyTemplate) {
      res.status(400).json({ error: 'Kode templat, nama templat, dan isi templat wajib diisi.', code: 400 });
      return;
    }

    const maxVerRow = db
      .prepare('SELECT MAX(version) AS maxVer FROM document_templates WHERE code = ?')
      .get(code) as { maxVer: number | null };
    const nextVersion = Number(maxVerRow?.maxVer ?? 0) + 1;
    const id = `dtpl-${code.toLowerCase()}-v${nextVersion}-${crypto.randomUUID().slice(0, 6)}`;
    const now = new Date().toISOString();
    const placeholders = Array.from(bodyTemplate.matchAll(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g)).map((m) => m[1]);
    const defaultPlacement =
      orientation === 'landscape' ? DEFAULT_SIGNATURE_PLACEMENT_LANDSCAPE : DEFAULT_SIGNATURE_PLACEMENT_PORTRAIT;

    db.prepare(
      `INSERT INTO document_templates (
        id, code, document_kind, name, version, orientation, page_size, letterhead_title, letterhead_subtitle,
        body_template, footer_text, placeholders_json, default_placement_json, numbering_rule, is_active, created_by, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'A4', ?, 'DUTA PELAJAR BERBUDAYA INDONESIA', ?, ?, ?, ?, ?, 1, ?, ?)`
    ).run(
      id,
      code,
      documentKind,
      name,
      nextVersion,
      orientation,
      letterheadTitle,
      bodyTemplate,
      footerText ||
        'Untuk memastikan keaslian dokumen ini, silakan lakukan verifikasi digital melalui sistem resmi Duta Pelajar Berbudaya Indonesia.',
      JSON.stringify([...new Set(placeholders)]),
      JSON.stringify(defaultPlacement),
      numberingRule,
      user.fullName,
      now
    );

    writeAuditLog(db, user, 'CREATE_DOC_TEMPLATE_VERSION', 'document_template', id, 'berhasil', `${code} v${nextVersion}`);
    res.status(201).json({ ok: true, id, version: nextVersion });
  });

  app.get('/api/doc-center/templates/:id/preview', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const tplRow = db.prepare('SELECT * FROM document_templates WHERE id = ?').get(String(req.params.id)) as
      | Record<string, unknown>
      | undefined;
    if (!tplRow) {
      res.status(404).json({ error: 'Templat tidak ditemukan.', code: 404 });
      return;
    }
    const tpl = mapTemplateRow(tplRow);
    const sampleBody = renderTemplateBody(tpl.bodyTemplate, {
      nama_penerima: 'Nadia Kusuma Putri',
      nama_kegiatan: 'Festival Pelajar Berbudaya Nusantara 2026',
      angkatan: 'Angkatan IV',
      tanggal_terbit: new Date().toISOString().slice(0, 10),
      unit_wilayah: 'Nasional',
      catatan: 'Contoh pratinjau tata letak resmi SATU DPBI',
    });
    const previewVid = `DPBI-PREVIEW-${tpl.code}`;
    const pdfBuf = await generateOfficialTemplatePdf({
      documentKind: tpl.documentKind,
      title: tpl.name,
      documentNumber: tpl.numberingRule,
      verificationId: previewVid,
      subject: `Pratinjau Templat ${tpl.code} v${tpl.version}`,
      recipientName: 'Contoh Penerima Resmi',
      unitOrRegion: 'Nasional',
      batchCode: 'Angkatan IV',
      issuedDate: new Date().toISOString().slice(0, 10),
      signerName: 'Ketua Umum DPBI',
      signerTitle: 'Ketua Umum DPBI',
      bodyText: sampleBody,
      letterheadTitle: tpl.letterheadTitle,
      footerText: getOfficialDocFooterText(db),
      orientation: tpl.orientation,
      db,
      watermarkEnabled: true,
    });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="preview-${tpl.code}-v${tpl.version}.pdf"`);
    res.send(pdfBuf);
  });

  // Letterhead / Kop Surat & Watermark Management (Multi-Level + DOCX Extract)
  app.get('/api/doc-center/letterheads', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const defaultCfg = loadDefaultLetterheadConfig(db);
    const rows = db.prepare('SELECT * FROM letterhead_configs ORDER BY is_default DESC, updated_at DESC').all() as Record<string, unknown>[];
    const mapped = rows.map(mapLetterheadRow).filter((lh) => {
      if (['super_admin', 'wakil_super_admin', 'sekretariat_nasional', 'pengurus_nasional', 'penanggung_jawab'].includes(user.role)) {
        return true;
      }
      if (lh.scope === 'nasional' || lh.scope === 'sekretariat' || lh.scope === 'khusus') return true;
      return Boolean(user.provinceCode && lh.provinceCode && lh.provinceCode === user.provinceCode);
    });
    res.json({
      defaultLetterhead: defaultCfg,
      letterheads: mapped,
    });
  });

  app.post(
    '/api/doc-center/letterheads/upload-image',
    requireAuth,
    pdfUpload.single('file'),
    (req: AuthenticatedRequest, res: Response) => {
      const user = req.authUser!;
      if (!['super_admin', 'sekretariat_nasional', 'koordinator_wilayah'].includes(user.role)) {
        res.status(403).json({
          error: 'Hanya Super Admin, Sekretariat Nasional, atau Koordinator Wilayah yang dapat mengunggah gambar kop surat.',
          code: 403,
        });
        return;
      }
      if (!req.file) {
        res.status(422).json({ error: 'Berkas gambar kop surat wajib dilampirkan.', code: 422 });
        return;
      }
      const insp = inspectFileMagicBytes(req.file.buffer, req.file.mimetype, req.file.originalname);
      if (!insp.valid || !['image/png', 'image/jpeg', 'image/webp'].includes(insp.detectedMime)) {
        res.status(422).json({ error: insp.reason || 'Gambar kop surat harus berformat PNG, JPG/JPEG, atau WebP.', code: 422 });
        return;
      }
      const db = getDb();
      const saved = savePrivatePdfBuffer(db, {
        buffer: req.file.buffer,
        originalName: req.file.originalname || 'kop-surat.png',
        mimeType: insp.detectedMime,
        moduleName: 'public_media',
        uploadedBy: user.id,
        prefix: 'kop',
      });
      writeAuditLog(db, user, 'UPLOAD_LETTERHEAD_IMAGE', 'letterhead_configs', saved.fileId, 'berhasil', req.file.originalname);
      res.status(201).json({ ok: true, fileId: saved.fileId, mimeType: insp.detectedMime });
    }
  );

  app.post(
    '/api/doc-center/letterheads/parse-docx',
    requireAuth,
    pdfUpload.single('file'),
    async (req: AuthenticatedRequest, res: Response) => {
      const user = req.authUser!;
      if (!['super_admin', 'sekretariat_nasional', 'koordinator_wilayah'].includes(user.role)) {
        res.status(403).json({
          error: 'Hanya Super Admin, Sekretariat Nasional, atau Koordinator Wilayah yang dapat mengekstrak Kop Surat dari DOCX.',
          code: 403,
        });
        return;
      }
      if (!req.file) {
        res.status(422).json({ error: 'Berkas template DOCX wajib diunggah.', code: 422 });
        return;
      }
      if (!req.file.originalname.toLowerCase().endsWith('.docx')) {
        res.status(422).json({ error: 'Format file harus .docx (bukan .docm atau format lain).', code: 422 });
        return;
      }
      try {
        const extracted = await extractKopFromDocxBuffer(req.file.buffer);
        const db = getDb();
        let logoFileId: string | null = null;
        if (extracted.logoImage) {
          const saved = savePrivatePdfBuffer(db, {
            buffer: extracted.logoImage.buffer,
            originalName: extracted.logoImage.fileName,
            mimeType: extracted.logoImage.mimeType,
            moduleName: 'public_media',
            uploadedBy: user.id,
            prefix: 'kop-docx-logo',
          });
          logoFileId = saved.fileId;
        }
        writeAuditLog(
          db,
          user,
          'PARSE_DOCX_LETTERHEAD',
          'letterhead_configs',
          logoFileId || req.file.originalname,
          'berhasil',
          `${extracted.orgLine1} / ${extracted.orgLine2}`
        );
        res.json({
          ok: true,
          logoFileId,
          extracted: {
            orgLine1: extracted.orgLine1,
            orgLine2: extracted.orgLine2,
            unitName: extracted.unitName,
            addressLine: extracted.addressLine,
            phoneLine: extracted.phoneLine,
            emailLine: extracted.emailLine,
            websiteLine: extracted.websiteLine,
            rawLines: extracted.rawLines,
          },
        });
      } catch (err) {
        res.status(422).json({
          error: err instanceof Error ? err.message : 'Gagal membaca struktur Kop Surat dari berkas DOCX.',
          code: 422,
        });
      }
    }
  );

  app.put('/api/doc-center/letterheads/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!['super_admin', 'sekretariat_nasional', 'koordinator_wilayah'].includes(user.role)) {
      res.status(403).json({
        error: 'Hanya Super Admin, Sekretariat Nasional, atau Koordinator Wilayah yang dapat mengubah kop surat.',
        code: 403,
      });
      return;
    }

    const db = getDb();
    const rawId = String(req.params.id || 'kop-dpbi-resmi').replace(/[^a-zA-Z0-9_-]/g, '') || 'kop-dpbi-resmi';
    const b = req.body ?? {};
    const requestedScopeRaw = String(b.scope || (user.role === 'koordinator_wilayah' ? 'korwil' : 'nasional'));
    const scope = (['nasional', 'sekretariat', 'korwil', 'wilayah', 'khusus'].includes(requestedScopeRaw)
      ? requestedScopeRaw
      : 'nasional') as 'nasional' | 'sekretariat' | 'korwil' | 'wilayah' | 'khusus';

    const requestedProvince = b.provinceCode ? String(b.provinceCode).trim() : null;

    const existingRow = db.prepare('SELECT * FROM letterhead_configs WHERE id = ? LIMIT 1').get(rawId) as
      | Record<string, unknown>
      | undefined;

    if (user.role === 'koordinator_wilayah') {
      if (!user.provinceCode) {
        res.status(403).json({ error: 'Akun Koordinator Wilayah belum terikat dengan kode provinsi.', code: 403 });
        return;
      }
      if (!['korwil', 'wilayah'].includes(scope)) {
        res.status(403).json({
          error: 'Koordinator Wilayah hanya dapat mengelola Kop Surat tingkat wilayah/korwil.',
          code: 403,
        });
        return;
      }
      if (requestedProvince && requestedProvince !== user.provinceCode) {
        res.status(403).json({
          error: 'Koordinator Wilayah dilarang mengubah Kop Surat milik provinsi lain.',
          code: 403,
        });
        return;
      }
      if (existingRow) {
        const exScope = String(existingRow.scope || 'nasional');
        const exProv = existingRow.province_code ? String(existingRow.province_code) : null;
        if (!['korwil', 'wilayah'].includes(exScope) || exProv !== user.provinceCode) {
          res.status(403).json({
            error: 'Anda hanya dapat mengubah Kop Surat wilayah provinsi Anda sendiri.',
            code: 403,
          });
          return;
        }
      }
    } else if (user.role === 'sekretariat_nasional' && scope === 'nasional' && rawId !== 'kop-dpbi-resmi' && rawId !== 'default') {
      // Allowed for sekretariat & nasional operational updates
    }

    const effectiveProvince =
      user.role === 'koordinator_wilayah'
        ? user.provinceCode!
        : ['korwil', 'wilayah'].includes(scope)
        ? requestedProvince
        : null;

    const orgLine1 = String(b.orgLine1 ?? 'DUTA PELAJAR').trim();
    const orgLine2 = String(b.orgLine2 ?? 'BERBUDAYA INDONESIA').trim();
    const unitName = String(b.unitName ?? '').trim().slice(0, 140);
    const addressLine = String(b.addressLine ?? '').trim().slice(0, 220);
    const phoneLine = String(b.phoneLine ?? '').trim().slice(0, 80);
    const emailLine = String(b.emailLine ?? 'E-mail: dutapelajarberbudayaindonesia@gmail.com').trim();
    const websiteLine = String(b.websiteLine ?? 'Website: linktr.ee/dutapelajarberbudaya').trim();
    const borderStyle =
      b.borderStyle === 'single_navy' || b.borderStyle === 'custom_image' ? b.borderStyle : 'double_black';
    const fontFamily = b.fontFamily === 'Helvetica' ? 'Helvetica' : 'TimesRoman';
    const fontSize = Math.max(12, Math.min(22, Math.round(Number(b.fontSize ?? 17) || 17)));
    const spacingPx = Math.max(2, Math.min(18, Math.round(Number(b.spacingPx ?? 6) || 6)));
    const textAlign = b.textAlign === 'left' ? 'left' : 'center';
    const dividerThickness = Math.max(1, Math.min(4, Math.round(Number(b.dividerThickness ?? 2) || 2)));
    const watermarkEnabled = b.watermarkEnabled !== false && b.watermarkEnabled !== 0 ? 1 : 0;
    const watermarkSource = 'logo';
    const watermarkText = '';
    const watermarkOpacity = Math.max(5, Math.min(35, Math.round(Number(b.watermarkOpacity ?? 15) || 15)));
    const watermarkSize = Math.max(20, Math.min(64, Math.round(Number(b.watermarkSize ?? 36) || 36)));
    const watermarkPosition =
      b.watermarkPosition === 'center' || b.watermarkPosition === 'tile' ? b.watermarkPosition : 'diagonal';
    const watermarkSpacing = Math.max(80, Math.min(280, Math.round(Number(b.watermarkSpacing ?? 140) || 140)));
    const watermarkRotation = Math.max(-85, Math.min(85, Math.round(Number(b.watermarkRotation ?? -32) || -32)));
    const watermarkRepeat = b.watermarkRepeat !== false && b.watermarkRepeat !== 0 ? 1 : 0;
    const headerImageFileId = b.headerImageFileId ? String(b.headerImageFileId).trim() : null;

    if (!orgLine1 || !orgLine2) {
      res.status(422).json({ error: 'Nama instansi pada Kop Surat wajib diisi.', code: 422 });
      return;
    }

    const isDefaultFlag =
      user.role === 'koordinator_wilayah'
        ? 0
        : rawId === 'default' || rawId === 'kop-dpbi-resmi' || b.isDefault === true
        ? 1
        : 0;

    const now = new Date().toISOString();
    const defaultLabel =
      effectiveProvince && PROVINCE_BY_CODE.get(effectiveProvince)
        ? `Kop Surat Wilayah ${PROVINCE_BY_CODE.get(effectiveProvince)!.name}`
        : 'Kop Surat Resmi Nasional DPBI';

    db.prepare(
      `INSERT INTO letterhead_configs
       (id, name, scope, province_code, org_line_1, org_line_2, unit_name, address_line, phone_line, email_line, website_line, logo_url,
        border_style, font_family, font_size, spacing_px, text_align, divider_thickness, header_image_file_id,
        watermark_enabled, watermark_source, watermark_text, watermark_opacity, watermark_size, watermark_position, watermark_spacing, watermark_rotation, watermark_repeat,
        is_default, updated_by, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '/assets/aistudio/logotp_bf31c116.png', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         name = excluded.name,
         scope = excluded.scope,
         province_code = excluded.province_code,
         org_line_1 = excluded.org_line_1,
         org_line_2 = excluded.org_line_2,
         unit_name = excluded.unit_name,
         address_line = excluded.address_line,
         phone_line = excluded.phone_line,
         email_line = excluded.email_line,
         website_line = excluded.website_line,
         border_style = excluded.border_style,
         font_family = excluded.font_family,
         font_size = excluded.font_size,
         spacing_px = excluded.spacing_px,
         text_align = excluded.text_align,
         divider_thickness = excluded.divider_thickness,
         header_image_file_id = excluded.header_image_file_id,
         watermark_enabled = excluded.watermark_enabled,
         watermark_source = excluded.watermark_source,
         watermark_text = excluded.watermark_text,
         watermark_opacity = excluded.watermark_opacity,
         watermark_size = excluded.watermark_size,
         watermark_position = excluded.watermark_position,
         watermark_spacing = excluded.watermark_spacing,
         watermark_rotation = excluded.watermark_rotation,
         watermark_repeat = excluded.watermark_repeat,
         is_default = excluded.is_default,
         updated_by = excluded.updated_by,
         updated_at = excluded.updated_at`
    ).run(
      rawId,
      String(b.name || defaultLabel).trim(),
      scope,
      effectiveProvince,
      orgLine1,
      orgLine2,
      unitName,
      addressLine,
      phoneLine,
      emailLine,
      websiteLine,
      borderStyle,
      fontFamily,
      fontSize,
      spacingPx,
      textAlign,
      dividerThickness,
      headerImageFileId,
      watermarkEnabled,
      watermarkSource,
      watermarkText,
      watermarkOpacity,
      watermarkSize,
      watermarkPosition,
      watermarkSpacing,
      watermarkRotation,
      watermarkRepeat,
      isDefaultFlag,
      user.fullName,
      now
    );

    const savedRow = db.prepare('SELECT * FROM letterhead_configs WHERE id = ?').get(rawId) as Record<string, unknown>;
    writeAuditLog(
      db,
      user,
      'UPDATE_LETTERHEAD_CONFIG',
      'letterhead_configs',
      rawId,
      'berhasil',
      `[${scope}${effectiveProvince ? `:${effectiveProvince}` : ''}] ${orgLine1} ${orgLine2} (WM ${watermarkOpacity}%)`
    );
    res.json({ ok: true, letterhead: mapLetterheadRow(savedRow) });
  });

  // Numbering & Collision Check
  app.get('/api/doc-center/numbering', requireAuth, (_req, res: Response) => {
    const db = getDb();
    const seqs = db
      .prepare('SELECT * FROM document_number_sequences ORDER BY category_key ASC, period_key DESC')
      .all() as Record<string, unknown>[];
    const prefixRow = db.prepare("SELECT value FROM system_settings WHERE key = 'doc_numbering_prefix'").get() as
      | { value: string }
      | undefined;

    const jakartaParts = getJakartaDateParts();
    const dateIso = `${jakartaParts.year}-${String(jakartaParts.month).padStart(2, '0')}-${String(jakartaParts.day).padStart(2, '0')}`;

    res.json({
      prefix: prefixRow?.value || 'DPBI',
      jakartaNow: { ...jakartaParts, dateIso },
      sequences: seqs.map((s) => ({
        categoryKey: String(s.category_key),
        periodKey: String(s.period_key),
        lastSeq: Number(s.last_seq || 0),
        updatedAt: String(s.updated_at),
      })),
    });
  });

  app.patch('/api/doc-center/numbering', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (user.role !== 'super_admin') {
      res.status(403).json({ error: 'Hanya Super Admin yang dapat memperbarui pengaturan penomoran.', code: 403 });
      return;
    }
    const db = getDb();
    const categoryKey = String(req.body?.categoryKey || '').trim().toUpperCase();
    const periodKey = String(req.body?.periodKey || '').trim();
    const nextLastSeq = Number(req.body?.lastSeq);
    if (!categoryKey || !periodKey || !Number.isInteger(nextLastSeq) || nextLastSeq < 0) {
      res.status(400).json({ error: 'Parameter kategori, periode, atau nomor urut tidak valid.', code: 400 });
      return;
    }
    const existing = db
      .prepare('SELECT last_seq FROM document_number_sequences WHERE category_key = ? AND period_key = ?')
      .get(categoryKey, periodKey) as { last_seq: number } | undefined;
    if (existing && nextLastSeq < Number(existing.last_seq)) {
      res.status(409).json({
        error: `Nomor urut tidak boleh diturunkan di bawah urutan terakhir (${existing.last_seq}) demi mencegah tabrakan nomor.`,
        code: 409,
      });
      return;
    }
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO document_number_sequences (category_key, period_key, last_seq, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(category_key, period_key) DO UPDATE SET last_seq = excluded.last_seq, updated_at = excluded.updated_at`
    ).run(categoryKey, periodKey, nextLastSeq, now);
    writeAuditLog(
      db,
      user,
      'UPDATE_DOC_SEQUENCE',
      'document_number_sequences',
      `${categoryKey}:${periodKey}`,
      'berhasil',
      `last_seq=${nextLastSeq}`
    );
    res.json({ ok: true, categoryKey, periodKey, lastSeq: nextLastSeq });
  });

  app.post('/api/doc-center/numbering/test-collision', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const documentKind = String(req.body?.documentKind || 'surat_keputusan') as OfficialDocumentKind;
    const typeCode = String(req.body?.typeCode || 'SK').trim();
    const activityCode = req.body?.activityCode ? String(req.body.activityCode).trim() : null;
    const batchCode = req.body?.batchCode ? String(req.body.batchCode).trim() : 'A1';
    const issuedDate = req.body?.issuedDate ? String(req.body.issuedDate) : new Date().toISOString();
    const customCandidate = req.body?.candidateNumber ? String(req.body.candidateNumber).trim() : '';

    const scope = getSequenceCategoryAndPeriod({
      documentKind,
      typeCode,
      activityCode,
      batchCode,
      issuedAt: issuedDate,
    });
    const seqRow = db
      .prepare('SELECT last_seq FROM document_number_sequences WHERE category_key = ? AND period_key = ?')
      .get(scope.categoryKey, scope.periodKey) as { last_seq: number } | undefined;

    let candidateSeq = Number(seqRow?.last_seq ?? 0) + 1;
    let nextPreview = '';
    for (let i = 0; i < 50; i += 1) {
      if (scope.numberingKind === 'proposal') {
        nextPreview = formatOfficialProposalNumber({
          seq: candidateSeq,
          activityCode: activityCode || typeCode || 'PRO-SOS',
          issuedAt: issuedDate,
        });
      } else if (scope.numberingKind === 'sertifikat') {
        nextPreview = formatOfficialCertificateNumber({
          seq: candidateSeq,
          certTypeCode: typeCode || 'PK',
          batchCode,
          year: Number(scope.periodKey),
          issuedAt: issuedDate,
        });
      } else {
        nextPreview = formatOfficialLetterNumber({
          seq: candidateSeq,
          typeCode: typeCode || 'INT',
          activityCode,
          issuedAt: issuedDate,
        });
      }
      const exists = db
        .prepare(
          `SELECT 1 FROM official_documents WHERE UPPER(document_number) = UPPER(?)
           UNION SELECT 1 FROM documents WHERE UPPER(document_number) = UPPER(?) LIMIT 1`
        )
        .get(nextPreview, nextPreview);
      if (!exists) break;
      candidateSeq += 1;
    }

    const toCheck = customCandidate || nextPreview;
    const collisionHit = db
      .prepare(
        `SELECT id, title, status FROM official_documents WHERE UPPER(document_number) = UPPER(?) LIMIT 1`
      )
      .get(toCheck) as { id: string; title: string; status: string } | undefined;

    res.json({
      categoryKey: scope.categoryKey,
      periodKey: scope.periodKey,
      numberingKind: scope.numberingKind,
      currentLastSeq: Number(seqRow?.last_seq ?? 0),
      nextNumberPreview: nextPreview,
      checkedNumber: toCheck,
      hasCollision: Boolean(collisionHit),
      collisionDetail: collisionHit || null,
    });
  });

  // Numbering Summary Telemetry (Asia/Jakarta, separated rules per category, zero fabricated quota)
  app.get('/api/doc-center/numbering-summary', requireAuth, (_req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const jakartaParts = getJakartaDateParts();
    const currentYear = String(jakartaParts.year);
    const dateIso = `${currentYear}-${String(jakartaParts.month).padStart(2, '0')}-${String(jakartaParts.day).padStart(2, '0')}`;

    const defs: { categoryKey: 'SURAT' | 'SERTIFIKAT' | 'PROPOSAL'; label: string; kind: OfficialDocumentKind; ruleDescription: string }[] = [
      {
        categoryKey: 'SURAT',
        label: 'Surat Resmi & Ketetapan',
        kind: 'surat_resmi',
        ruleDescription: 'Format {SEQ}/DPBI/{KODE}/{BULAN_ROMAWI}/{TAHUN}. Reset urutan per tahun takwim (Asia/Jakarta).',
      },
      {
        categoryKey: 'SERTIFIKAT',
        label: 'Sertifikat & Piagam Resmi',
        kind: 'sertifikat',
        ruleDescription: 'Format DPBI/SERT/{KODE}/{ANGKATAN}/{TAHUN}/{SEQ}. Terpisah dari urutan surat & proposal.',
      },
      {
        categoryKey: 'PROPOSAL',
        label: 'Proposal & Kerangka Kegiatan',
        kind: 'proposal',
        ruleDescription: 'Format {SEQ}/DPBI/{KODE_KEGIATAN}/{BULAN_ROMAWI}/{TAHUN}. Terpisah dari surat resmi & sertifikat.',
      },
    ];

    const categories = defs.map((d) => {
      const seqRow = db
        .prepare('SELECT last_seq, updated_at FROM document_number_sequences WHERE category_key = ? AND period_key = ?')
        .get(d.categoryKey, currentYear) as { last_seq: number; updated_at: string } | undefined;

      const lastUsedSeq = Number(seqRow?.last_seq || 0);
      const preview = previewNextOfficialNumber(db, {
        documentKind: d.kind,
        issuedAt: dateIso,
      });

      const kindsFilter =
        d.categoryKey === 'SERTIFIKAT'
          ? "('sertifikat', 'piagam_penghargaan')"
          : d.categoryKey === 'PROPOSAL'
          ? "('proposal')"
          : "('surat_resmi', 'surat_keputusan', 'surat_tugas', 'surat_pengantar', 'berita_acara', 'undangan_kegiatan', 'sop')";

      const issuedRows = db
        .prepare(
          `SELECT id, document_number, title, status, issued_at, updated_at
           FROM official_documents
           WHERE document_kind IN ${kindsFilter}
             AND document_number IS NOT NULL
             AND deleted_at IS NULL
           ORDER BY COALESCE(issued_at, updated_at) DESC
           LIMIT 12`
        )
        .all() as Record<string, unknown>[];

      const cancelledRows = db
        .prepare(
          `SELECT id, document_id, cancelled_number, reason, cancelled_by_name, cancelled_at
           FROM official_number_cancellations
           WHERE category_key = ? AND period_key = ?
           ORDER BY cancelled_at DESC
           LIMIT 10`
        )
        .all(d.categoryKey, currentYear) as Record<string, unknown>[];

      const lastUsedRow = issuedRows[0];
      return {
        categoryKey: d.categoryKey,
        label: d.label,
        year: currentYear,
        lastUsedSeq,
        lastUsedNumber: lastUsedRow?.document_number ? String(lastUsedRow.document_number) : null,
        nextAvailableSeq: preview.seq,
        nextAvailableNumber: preview.documentNumber,
        usedCount: lastUsedSeq,
        quotaLimit: null,
        isContinuousSequence: true,
        sequenceNote:
          'Sistem menggunakan penomoran urut berkelanjutan tanpa batas kuota tetap per tahun (nomor terbit/dibatalkan tidak pernah dipakai ulang).',
        ruleDescription: d.ruleDescription,
        recentHistory: issuedRows.map((r) => ({
          documentId: String(r.id),
          documentNumber: String(r.document_number),
          title: String(r.title || ''),
          status: String(r.status),
          timestamp: String(r.issued_at || r.updated_at),
        })),
        cancellations: cancelledRows.map((c) => ({
          id: String(c.id),
          documentId: c.document_id ? String(c.document_id) : null,
          cancelledNumber: String(c.cancelled_number),
          reason: String(c.reason || ''),
          cancelledByName: String(c.cancelled_by_name || ''),
          cancelledAt: String(c.cancelled_at),
        })),
      };
    });

    res.json({
      timezone: 'Asia/Jakarta',
      dateIso,
      year: currentYear,
      categories,
    });
  });

  // Document List & Detail
  app.get('/api/doc-center/documents', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const statusFilter = String(req.query.status || '').trim();
    const kindFilter = String(req.query.kind || '').trim();
    const q = String(req.query.q || '').trim().toLowerCase();

    const rows = db
      .prepare('SELECT * FROM official_documents WHERE deleted_at IS NULL ORDER BY updated_at DESC')
      .all() as Record<string, unknown>[];
    const filtered = rows
      .filter((r) => canUserAccessOfficialDoc(user, r, db))
      .filter((r) => !statusFilter || String(r.status) === statusFilter)
      .filter((r) => !kindFilter || String(r.document_kind) === kindFilter)
      .filter((r) => {
        if (!q) return true;
        return (
          String(r.title || '').toLowerCase().includes(q) ||
          String(r.document_number || '').toLowerCase().includes(q) ||
          String(r.verification_id || '').toLowerCase().includes(q) ||
          String(r.recipient_name || '').toLowerCase().includes(q) ||
          String(r.issuer_name || '').toLowerCase().includes(q)
        );
      });

    res.json({ documents: filtered.map((r) => mapOfficialDocRow(r, user, db)) });
  });

  app.get('/api/doc-center/documents/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const id = String(req.params.id);
    const row = db
      .prepare('SELECT * FROM official_documents WHERE (id = ? OR verification_id = ?) AND deleted_at IS NULL LIMIT 1')
      .get(id, id) as Record<string, unknown> | undefined;
    if (!row) {
      res.status(404).json({ error: 'Dokumen resmi tidak ditemukan.', code: 404 });
      return;
    }
    if (!canUserAccessOfficialDoc(user, row, db)) {
      res.status(403).json({ error: 'Anda tidak memiliki izin mengakses detail dokumen ini.', code: 403 });
      return;
    }

    const docId = String(row.id);
    const versions = db
      .prepare('SELECT * FROM document_versions WHERE document_id = ? ORDER BY version_number DESC')
      .all(docId) as Record<string, unknown>[];
    const submissions = db
      .prepare('SELECT * FROM document_submissions WHERE document_id = ? ORDER BY created_at DESC')
      .all(docId) as Record<string, unknown>[];
    const approvals = db
      .prepare('SELECT * FROM document_approvals WHERE document_id = ? ORDER BY created_at DESC')
      .all(docId) as Record<string, unknown>[];
    const signatures = db
      .prepare('SELECT * FROM document_signatures WHERE document_id = ? ORDER BY signed_at DESC')
      .all(docId) as Record<string, unknown>[];
    const verification = db.prepare('SELECT * FROM document_verifications WHERE document_id = ?').get(docId) as
      | Record<string, unknown>
      | undefined;
    const attachments = db
      .prepare('SELECT * FROM document_attachments WHERE document_id = ? ORDER BY created_at DESC')
      .all(docId) as Record<string, unknown>[];
    const auditLogs = db
      .prepare('SELECT * FROM document_audit_logs WHERE document_id = ? ORDER BY created_at DESC')
      .all(docId) as Record<string, unknown>[];

    res.json({
      document: mapOfficialDocRow(row, user, db),
      versions: versions.map((v) => ({
        id: String(v.id),
        versionNumber: Number(v.version_number),
        fileId: String(v.file_id),
        fileName: String(v.file_name),
        fileSha256: String(v.file_sha256),
        isSignedFinal: Number(v.is_signed_final || 0) === 1,
        inspectionStatus: String(v.inspection_status),
        inspectionReport: parseJsonSafe<Partial<PdfInspectionResult>>(v.inspection_report_json, {}),
        changeNote: String(v.change_note || ''),
        uploadedByName: String(v.uploaded_by_name),
        createdAt: String(v.created_at),
      })),
      submissions,
      approvals,
      signatures,
      verification: verification
        ? {
            verificationId: String(verification.verification_id),
            verifyUrl: String(verification.verify_url),
            isPublicActive: Number(verification.is_public_active || 0) === 1,
            checkCount: Number(verification.check_count || 0),
            lastCheckedAt: verification.last_checked_at ? String(verification.last_checked_at) : null,
          }
        : null,
      attachments: attachments.map((att) => ({
        id: String(att.id),
        fileId: String(att.file_id),
        fileName: String(att.file_name),
        mimeType: String(att.mime_type),
        sizeBytes: Number(att.size_bytes || 0),
        createdAt: String(att.created_at),
      })),
      auditLogs: auditLogs.map((a) => ({
        id: String(a.id),
        action: String(a.action),
        fromStatus: a.from_status ? String(a.from_status) : null,
        toStatus: a.to_status ? String(a.to_status) : null,
        versionNumber: a.version_number ? Number(a.version_number) : null,
        actorName: String(a.actor_name),
        actorRole: String(a.actor_role),
        note: String(a.note || ''),
        createdAt: String(a.created_at),
      })),
      canEdit: canUserEditOfficialDoc(user, row),
      canApprove: canUserApproveOfficialDoc(user, row),
    });
  });

  // Create Official Document (JSON template generation OR multipart PDF upload)
  app.post('/api/doc-center/documents', requireAuth, pdfUpload.single('file'), async (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (user.role === 'alumni') {
      res.status(403).json({ error: 'Peran Alumni tidak diizinkan membuat pengajuan dokumen baru.', code: 403 });
      return;
    }

    const db = getDb();
    const rawBody = req.body?.payloadJson
      ? parseJsonSafe<Record<string, unknown>>(String(req.body.payloadJson), {})
      : (req.body ?? {});

    const documentKind = String(rawBody.documentKind || 'surat_resmi') as OfficialDocumentKind;
    const def = findOfficialDocumentType(db, documentKind);
    if (!def) {
      res.status(400).json({ error: 'Jenis dokumen tidak dikenali.', code: 400 });
      return;
    }
    if (!def.isActive) {
      res.status(422).json({ error: `Jenis dokumen '${def.label}' sedang dinonaktifkan oleh Super Admin.`, code: 422 });
      return;
    }

    const title = String(rawBody.title || '').trim();
    const subject = String(rawBody.subject || '').trim();
    const description = String(rawBody.description || '').trim();
    const typeCode = String(rawBody.typeCode || def.defaultLetterCode).trim().toUpperCase();
    const activityCode = rawBody.activityCode ? String(rawBody.activityCode).trim().toUpperCase() : null;
    if (def.numberingKind === 'sertifikat') {
      const certRow = db
        .prepare('SELECT code, is_active FROM document_certificate_types WHERE UPPER(code) = ?')
        .get(typeCode) as { code: string; is_active: number } | undefined;
      if (!certRow) {
        res.status(422).json({ error: `Kode jenis sertifikat '${typeCode}' belum terdaftar di pengaturan pusat dokumen.`, code: 422 });
        return;
      }
      if (Number(certRow.is_active) === 0) {
        res.status(422).json({ error: `Kode jenis sertifikat '${typeCode}' sedang dinonaktifkan oleh Super Admin.`, code: 422 });
        return;
      }
    }
    const issuedDate = String(rawBody.issuedDate || new Date().toISOString().slice(0, 10)).trim();
    const expiresAt = rawBody.expiresAt ? String(rawBody.expiresAt).trim() : null;
    const recipientName = String(rawBody.recipientName || '').trim();
    const rawProvince = rawBody.provinceCode ? String(rawBody.provinceCode).trim() : null;
    const provinceCode =
      user.role === 'koordinator_wilayah'
        ? user.provinceCode || null
        : user.role === 'duta'
        ? user.provinceCode || rawProvince
        : rawProvince;
    const unitOrRegion = String(
      rawBody.unitOrRegion ||
        (provinceCode && PROVINCE_BY_CODE.get(provinceCode)?.name) ||
        user.provinceName ||
        'Nasional'
    ).trim();
    const batchCode = String(rawBody.batchCode || '').trim();
    const templateId = rawBody.templateId ? String(rawBody.templateId).trim() : null;
    const signerUserId = rawBody.signerUserId ? String(rawBody.signerUserId).trim() : null;
    let signerName = String(rawBody.signerName || 'Super Admin SATU DPBI').trim();
    let signerTitle = String(rawBody.signerTitle || 'Ketua Umum DPBI').trim();
    const publicPreviewAllowed = rawBody.publicPreviewAllowed !== false && rawBody.publicPreviewAllowed !== 'false';
    const privateScope = String(rawBody.privateScope || 'organisasi');
    const submitImmediately = rawBody.submitImmediately === true || rawBody.submitImmediately === 'true';

    if (!title) {
      res.status(400).json({ error: 'Judul dokumen wajib diisi.', code: 400 });
      return;
    }
    if (def.fieldRules) {
      const rules = def.fieldRules;
      if (rules.subject === 'required' && !subject) {
        res.status(422).json({ error: `Field Perihal / Subjek wajib diisi untuk jenis dokumen ${def.label}.`, code: 422 });
        return;
      }
      if (rules.recipientName === 'required' && !recipientName) {
        res.status(422).json({ error: `Field Penerima / Tujuan wajib diisi untuk jenis dokumen ${def.label}.`, code: 422 });
        return;
      }
      if (rules.unitOrRegion === 'required' && !unitOrRegion) {
        res.status(422).json({ error: `Field Unit / Wilayah wajib diisi untuk jenis dokumen ${def.label}.`, code: 422 });
        return;
      }
      if (rules.batchCode === 'required' && !batchCode) {
        res.status(422).json({ error: `Field Angkatan/Batch wajib diisi untuk jenis dokumen ${def.label}.`, code: 422 });
        return;
      }
      if (rules.documentDate === 'required' && !issuedDate) {
        res.status(422).json({ error: `Field Tanggal Dokumen wajib diisi untuk jenis dokumen ${def.label}.`, code: 422 });
        return;
      }
      if (rules.description === 'required' && !description) {
        res.status(422).json({ error: `Field Keterangan / Ringkasan wajib diisi untuk jenis dokumen ${def.label}.`, code: 422 });
        return;
      }
      if (submitImmediately && rules.draftFile === 'required' && !req.file) {
        res.status(422).json({ error: `Unggahan draf PDF wajib dilampirkan untuk jenis dokumen ${def.label}.`, code: 422 });
        return;
      }
    }

    if (signerUserId) {
      const signerRow = db
        .prepare(
          `SELECT u.full_name, p.position_title FROM users u LEFT JOIN personnel p ON p.id = u.personnel_id WHERE u.id = ? LIMIT 1`
        )
        .get(signerUserId) as { full_name?: string; position_title?: string } | undefined;
      if (signerRow?.full_name) {
        signerName = signerRow.full_name;
        if (!rawBody.signerTitle && signerRow.position_title) {
          signerTitle = signerRow.position_title;
        }
      }
    }

    const docId = crypto.randomUUID();
    const verificationId = generateVerificationId(documentKind);
    const nowIso = new Date().toISOString();

    let templateRow: Record<string, unknown> | undefined;
    if (templateId) {
      templateRow = db.prepare('SELECT * FROM document_templates WHERE id = ?').get(templateId) as
        | Record<string, unknown>
        | undefined;
    }

    let pdfBuffer: Buffer;
    let fileName: string;
    let sourceDocxSaved: { fileId: string; fileSha256: string; originalName: string; sizeBytes: number } | null = null;
    let docxSummaryNote: string | null = null;

    const watermarkEnabled = rawBody.watermarkEnabled !== false && rawBody.watermarkEnabled !== 'false';
    const classification = ['publik', 'internal', 'terbatas', 'rahasia'].includes(String(rawBody.classification || ''))
      ? String(rawBody.classification)
      : 'internal';
    const documentOrigin = rawBody.documentOrigin === 'eksternal' ? 'eksternal' : 'internal';
    const requestedLetterheadId = rawBody.letterheadId ? String(rawBody.letterheadId).trim() : null;
    const matchedLetterhead = loadLetterheadConfigById(db, requestedLetterheadId, provinceCode);
    const beritaAcaraData =
      rawBody.beritaAcaraData && typeof rawBody.beritaAcaraData === 'object'
        ? (rawBody.beritaAcaraData as Record<string, unknown>)
        : null;
    const effectiveDescription =
      description ||
      (documentKind === 'berita_acara' && beritaAcaraData
        ? formatBeritaAcaraBodyText({
            hariTanggalWaktu: beritaAcaraData.hariTanggalWaktu ? String(beritaAcaraData.hariTanggalWaktu) : undefined,
            tempat: beritaAcaraData.tempat ? String(beritaAcaraData.tempat) : undefined,
            agenda: beritaAcaraData.agenda ? String(beritaAcaraData.agenda) : undefined,
            pimpinan: beritaAcaraData.pimpinan ? String(beritaAcaraData.pimpinan) : undefined,
            unitOrRegion,
            pesertaList: beritaAcaraData.pesertaList as string[] | string | undefined,
            hasilKeputusan: beritaAcaraData.hasilKeputusan ? String(beritaAcaraData.hasilKeputusan) : undefined,
            catatan: beritaAcaraData.catatan ? String(beritaAcaraData.catatan) : undefined,
          })
        : '');

    if (req.file) {
      const isPdfUpload = req.file.buffer.subarray(0, 5).toString('ascii') === '%PDF-';
      const isDocxUpload =
        req.file.buffer.length >= 30 &&
        req.file.buffer[0] === 0x50 &&
        req.file.buffer[1] === 0x4b &&
        req.file.buffer[2] === 0x03 &&
        req.file.buffer[3] === 0x04 &&
        (req.file.originalname.toLowerCase().endsWith('.docx') || req.file.mimetype.includes('wordprocessingml'));

      if (!isPdfUpload && !isDocxUpload) {
        res.status(422).json({ error: 'Berkas yang diunggah wajib berformat PDF (.pdf) atau DOCX (.docx) sah.', code: 422 });
        return;
      }

      if (isPdfUpload) {
        pdfBuffer = req.file.buffer;
        fileName = path.basename(req.file.originalname || `${verificationId}.pdf`);
      } else {
        const docxInsp = await inspectUploadedDocx(req.file.buffer, {
          documentKind,
          expectedNumber: null,
          hasCollision: false,
        });
        if (!docxInsp.validFile) {
          res.status(422).json({
            error: docxInsp.reasons[0] || 'Berkas DOCX tidak valid atau mengandung makro berbahaya.',
            inspection: docxInsp,
            code: 422,
          });
          return;
        }
        const safeDocxName = path.basename(req.file.originalname || `${verificationId}.docx`);
        const savedDocx = savePrivatePdfBuffer(db, {
          buffer: req.file.buffer,
          originalName: safeDocxName,
          mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          moduleName: 'dokumen_resmi',
          uploadedBy: user.id,
          prefix: 'docx-src',
        });
        sourceDocxSaved = {
          fileId: savedDocx.fileId,
          fileSha256: savedDocx.fileSha256,
          originalName: safeDocxName,
          sizeBytes: savedDocx.sizeBytes,
        };
        docxSummaryNote = docxInsp.summary;
        const renderedFromDocx =
          docxInsp.extractedText ||
          effectiveDescription ||
          `${title}\n\n${subject ? `Perihal: ${subject}\n\n` : ''}Salinan pratinjau dari berkas Word (${safeDocxName}).`;
        pdfBuffer = await generateOfficialTemplatePdf({
          documentKind,
          title,
          documentNumber: null,
          verificationId,
          subject,
          recipientName,
          unitOrRegion,
          batchCode,
          issuedDate,
          expiresAt,
          signerName,
          signerTitle,
          bodyText: renderedFromDocx,
          letterheadTitle: templateRow?.letterhead_title ? String(templateRow.letterhead_title) : undefined,
          footerText: getOfficialDocFooterText(db),
          orientation:
            (templateRow?.orientation as 'portrait' | 'landscape' | undefined) || def.defaultOrientation,
          db,
          letterhead: matchedLetterhead,
          watermarkEnabled,
        });
        fileName = `${safeDocxName.replace(/\.docx$/i, '')}-preview.pdf`;
      }
    } else {
      const bodyText =
        effectiveDescription ||
        (templateRow?.body_template
          ? renderTemplateBody(String(templateRow.body_template), {
              nama_penerima: recipientName || 'Penerima Resmi',
              nama_kegiatan: title,
              angkatan: batchCode || 'Angkatan Aktif',
              tanggal_terbit: issuedDate,
              unit_wilayah: unitOrRegion,
              catatan: subject || '',
            })
          : `${title}\n\n${subject ? `Perihal: ${subject}\n\n` : ''}Dokumen resmi Duta Pelajar Berbudaya Indonesia (DPBI) diajukan melalui SATU DPBI untuk penomoran resmi, pengesahan berwenang, dan verifikasi digital.`);

      pdfBuffer = await generateOfficialTemplatePdf({
        documentKind,
        title,
        documentNumber: null,
        verificationId,
        subject,
        recipientName,
        unitOrRegion,
        batchCode,
        issuedDate,
        expiresAt,
        signerName,
        signerTitle,
        bodyText,
        letterheadTitle: templateRow?.letterhead_title ? String(templateRow.letterhead_title) : undefined,
        footerText: getOfficialDocFooterText(db),
        orientation:
          (templateRow?.orientation as 'portrait' | 'landscape' | undefined) || def.defaultOrientation,
        db,
        letterhead: matchedLetterhead,
        watermarkEnabled,
      });
      fileName = `generated-${verificationId.toLowerCase()}.pdf`;
    }

    const inspection = await inspectUploadedPdf(pdfBuffer, {
      documentKind,
      expectedNumber: null,
      expectedOrientation:
        (templateRow?.orientation as 'portrait' | 'landscape' | undefined) || def.defaultOrientation,
      hasCollision: false,
    });
    if (!inspection.validFile) {
      res.status(422).json({
        error: inspection.reasons[0] || 'Berkas PDF tidak memenuhi ketentuan dasar atau korup.',
        inspection,
        code: 422,
      });
      return;
    }

    const saved = savePrivatePdfBuffer(db, {
      buffer: pdfBuffer,
      originalName: fileName,
      mimeType: 'application/pdf',
      moduleName: 'dokumen_resmi',
      uploadedBy: user.id,
      prefix: 'draft',
    });

    const initialPlacement: SignaturePlacementConfig = parseJsonSafe<SignaturePlacementConfig>(
      rawBody.placement ? JSON.stringify(rawBody.placement) : templateRow?.default_placement_json,
      def.defaultOrientation === 'landscape'
        ? DEFAULT_SIGNATURE_PLACEMENT_LANDSCAPE
        : DEFAULT_SIGNATURE_PLACEMENT_PORTRAIT
    );

    const initialStatus: OfficialDocumentLifecycleStatus = submitImmediately
      ? 'menunggu_persetujuan_super_admin'
      : 'draft';

    const enrichedInspection = sourceDocxSaved
      ? {
          ...inspection,
          sourceFormat: 'docx',
          sourceDocxSha256: sourceDocxSaved.fileSha256,
          summary: `${docxSummaryNote || 'DOCX sah.'} (${inspection.summary})`,
        }
      : inspection;

    const isCertKind = documentKind === 'sertifikat' || documentKind === 'piagam_penghargaan';
    const resolvedDocRecipient = isCertKind || rawBody.recipientPersonnelId
      ? resolveExactCertificateRecipient(db, {
          recipientPersonnelId: rawBody.recipientPersonnelId ? String(rawBody.recipientPersonnelId) : null,
          recipientName,
        })
      : { personnelId: null, userId: null };
    const effectiveOwnerUserId = resolvedDocRecipient.userId || user.id;

    db.prepare(
      `INSERT INTO official_documents (
        id, verification_id, document_number, document_kind, type_code, activity_code, title, subject, description,
        issued_date, expires_at, issuer_user_id, issuer_name, signer_user_id, signer_name, signer_title,
        unit_or_region, province_code, recipient_name, recipient_personnel_id, batch_code, template_id, template_version,
        status, current_version, active_file_id, active_file_name, active_file_sha256,
        signature_trust_level, signature_placement_json, inspection_status, inspection_report_json,
        public_preview_allowed, private_scope, classification, document_origin, file_kind, watermark_enabled, letterhead_id, extra_payload_json, owner_user_id, submitted_at, created_at, updated_at
      ) VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, 'satu_dpbi_internal_tte', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      docId,
      verificationId,
      documentKind,
      typeCode,
      activityCode,
      title,
      subject,
      effectiveDescription || description,
      issuedDate,
      expiresAt,
      user.id,
      user.fullName,
      signerUserId,
      signerName,
      signerTitle,
      unitOrRegion,
      provinceCode,
      recipientName,
      resolvedDocRecipient.personnelId,
      batchCode,
      templateId,
      templateRow ? Number(templateRow.version || 1) : null,
      initialStatus,
      saved.fileId,
      fileName,
      saved.fileSha256,
      JSON.stringify(initialPlacement),
      enrichedInspection.status,
      JSON.stringify(enrichedInspection),
      publicPreviewAllowed ? 1 : 0,
      privateScope,
      classification,
      documentOrigin,
      sourceDocxSaved ? 'docx' : 'pdf',
      watermarkEnabled ? 1 : 0,
      matchedLetterhead.id,
      JSON.stringify(beritaAcaraData || {}),
      effectiveOwnerUserId,
      submitImmediately ? nowIso : null,
      nowIso,
      nowIso
    );

    if (sourceDocxSaved) {
      db.prepare(
        `INSERT INTO document_attachments (id, document_id, file_id, file_name, mime_type, size_bytes, uploaded_by_id, created_at)
         VALUES (?, ?, ?, ?, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', ?, ?, ?)`
      ).run(
        crypto.randomUUID(),
        docId,
        sourceDocxSaved.fileId,
        sourceDocxSaved.originalName,
        sourceDocxSaved.sizeBytes,
        user.id,
        nowIso
      );
    }

    db.prepare(
      `INSERT INTO document_versions (
        id, document_id, version_number, file_id, file_name, file_sha256, is_signed_final, inspection_status, inspection_report_json, change_note, uploaded_by_id, uploaded_by_name, created_at
      ) VALUES (?, ?, 1, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?)`
    ).run(
      crypto.randomUUID(),
      docId,
      saved.fileId,
      fileName,
      saved.fileSha256,
      enrichedInspection.status,
      JSON.stringify(enrichedInspection),
      req.file
        ? sourceDocxSaved
          ? `Unggahan awal DOCX (${sourceDocxSaved.originalName}) + pratinjau PDF`
          : 'Unggahan awal PDF oleh pengusul'
        : 'Dibuat otomatis dari templat resmi SATU DPBI',
      user.id,
      user.fullName,
      nowIso
    );

    db.prepare(
      `INSERT INTO document_verifications (
        id, document_id, verification_id, document_number, verify_url, final_pdf_sha256, is_public_active, created_at, updated_at
      ) VALUES (?, ?, ?, NULL, ?, NULL, 0, ?, ?)`
    ).run(crypto.randomUUID(), docId, verificationId, buildVerificationUrl(verificationId), nowIso, nowIso);

    if (submitImmediately) {
      db.prepare(
        `INSERT INTO document_submissions (id, document_id, version_number, submitted_by_id, submitted_by_name, submitted_by_role, submission_note, status, created_at)
         VALUES (?, ?, 1, ?, ?, ?, ?, 'menunggu', ?)`
      ).run(crypto.randomUUID(), docId, user.id, user.fullName, user.role, 'Pengajuan awal untuk pemeriksaan dan persetujuan berwenang', nowIso);
      notifyApproversForDocument(db, docId, title, user.fullName, def.label, provinceCode);
    }

    writeDocumentAudit(db, {
      documentId: docId,
      action: submitImmediately ? 'CREATE_AND_SUBMIT_DOCUMENT' : 'CREATE_DOCUMENT_DRAFT',
      toStatus: initialStatus,
      versionNumber: 1,
      actorId: user.id,
      actorName: user.fullName,
      actorRole: user.role,
      note: title,
    });
    writeAuditLog(db, user, 'CREATE_OFFICIAL_DOCUMENT', 'official_document', verificationId, 'berhasil', `${def.label}: ${title}`);

    const created = db.prepare('SELECT * FROM official_documents WHERE id = ?').get(docId) as Record<string, unknown>;
    res.status(201).json({
      ok: true,
      id: docId,
      verificationId,
      status: initialStatus,
      document: mapOfficialDocRow(created, user),
      inspection: enrichedInspection,
    });
  });

  // Upload new PDF version
  app.post('/api/doc-center/documents/:id/upload-version', requireAuth, pdfUpload.single('file'), async (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const docId = String(req.params.id);
    const row = db.prepare('SELECT * FROM official_documents WHERE id = ?').get(docId) as Record<string, unknown> | undefined;
    if (!row) {
      res.status(404).json({ error: 'Dokumen tidak ditemukan.', code: 404 });
      return;
    }
    if (!canUserEditOfficialDoc(user, row)) {
      res.status(403).json({ error: 'Anda tidak memiliki izin memperbarui versi dokumen ini.', code: 403 });
      return;
    }
    if (['diterbitkan', 'dicabut', 'disetujui'].includes(String(row.status))) {
      res.status(409).json({ error: 'Dokumen yang telah disahkan atau dicabut bersifat imutabel dan tidak dapat diubah.', code: 409 });
      return;
    }
    if (!req.file) {
      res.status(422).json({ error: 'Unggah berkas PDF (.pdf) atau DOCX (.docx) yang valid.', code: 422 });
      return;
    }

    const isPdfVer = req.file.buffer.subarray(0, 5).toString('ascii') === '%PDF-';
    const isDocxVer =
      req.file.buffer.length >= 30 &&
      req.file.buffer[0] === 0x50 &&
      req.file.buffer[1] === 0x4b &&
      req.file.buffer[2] === 0x03 &&
      req.file.buffer[3] === 0x04 &&
      (req.file.originalname.toLowerCase().endsWith('.docx') || req.file.mimetype.includes('wordprocessingml'));

    if (!isPdfVer && !isDocxVer) {
      res.status(422).json({ error: 'Format revisi harus PDF (.pdf) atau DOCX (.docx) yang sah.', code: 422 });
      return;
    }

    const kind = String(row.document_kind) as OfficialDocumentKind;
    const def = DOC_TYPE_MAP.get(kind);
    const nextVer = Number(row.current_version || 1) + 1;
    const now = new Date().toISOString();
    let pdfVersionBuffer: Buffer;
    let fileName: string;
    let sourceDocxInfo: { fileId: string; fileSha256: string; originalName: string; sizeBytes: number } | null = null;

    if (isPdfVer) {
      pdfVersionBuffer = req.file.buffer;
      fileName = path.basename(req.file.originalname || `revisi-v${nextVer}.pdf`);
    } else {
      const docxInsp = await inspectUploadedDocx(req.file.buffer, {
        documentKind: kind,
        expectedNumber: row.document_number ? String(row.document_number) : null,
      });
      if (!docxInsp.validFile) {
        res.status(422).json({
          error: docxInsp.reasons[0] || 'Berkas DOCX tidak valid atau mengandung makro.',
          inspection: docxInsp,
          code: 422,
        });
        return;
      }
      const safeDocxName = path.basename(req.file.originalname || `revisi-v${nextVer}.docx`);
      const savedDocx = savePrivatePdfBuffer(db, {
        buffer: req.file.buffer,
        originalName: safeDocxName,
        mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        moduleName: 'dokumen_resmi',
        uploadedBy: user.id,
        prefix: `docx-v${nextVer}`,
      });
      sourceDocxInfo = {
        fileId: savedDocx.fileId,
        fileSha256: savedDocx.fileSha256,
        originalName: safeDocxName,
        sizeBytes: savedDocx.sizeBytes,
      };
      pdfVersionBuffer = await generateOfficialTemplatePdf({
        documentKind: kind,
        title: String(row.title),
        documentNumber: row.document_number ? String(row.document_number) : null,
        verificationId: String(row.verification_id),
        subject: String(row.subject || ''),
        recipientName: String(row.recipient_name || ''),
        unitOrRegion: String(row.unit_or_region || 'Nasional'),
        batchCode: String(row.batch_code || ''),
        issuedDate: String(row.issued_date || now.slice(0, 10)),
        expiresAt: row.expires_at ? String(row.expires_at) : null,
        signerName: String(row.signer_name || 'Super Admin SATU DPBI'),
        signerTitle: String(row.signer_title || 'Ketua Umum DPBI'),
        bodyText: docxInsp.extractedText || String(row.description || row.title),
        footerText: getOfficialDocFooterText(db),
        orientation: def?.defaultOrientation || 'portrait',
      });
      fileName = `${safeDocxName.replace(/\.docx$/i, '')}-v${nextVer}-preview.pdf`;
    }

    const insp = await inspectUploadedPdf(pdfVersionBuffer, {
      documentKind: kind,
      expectedNumber: row.document_number ? String(row.document_number) : null,
    });
    if (!insp.validFile) {
      res.status(422).json({ error: insp.reasons[0] || 'Berkas PDF korup atau terenkripsi.', inspection: insp, code: 422 });
      return;
    }

    const saved = savePrivatePdfBuffer(db, {
      buffer: pdfVersionBuffer,
      originalName: fileName,
      mimeType: 'application/pdf',
      moduleName: 'dokumen_resmi',
      uploadedBy: user.id,
      prefix: `v${nextVer}`,
    });
    const changeNote = String(req.body?.changeNote || `Pembaruan versi v${nextVer}`).trim().slice(0, 300);
    const mergedInsp = sourceDocxInfo
      ? { ...insp, sourceFormat: 'docx', sourceDocxSha256: sourceDocxInfo.fileSha256 }
      : insp;

    db.prepare(
      `UPDATE official_documents
       SET current_version = ?, active_file_id = ?, active_file_name = ?, active_file_sha256 = ?, inspection_status = ?, inspection_report_json = ?, updated_at = ?
       WHERE id = ?`
    ).run(nextVer, saved.fileId, fileName, saved.fileSha256, mergedInsp.status, JSON.stringify(mergedInsp), now, docId);

    if (sourceDocxInfo) {
      db.prepare(
        `INSERT INTO document_attachments (id, document_id, file_id, file_name, mime_type, size_bytes, uploaded_by_id, created_at)
         VALUES (?, ?, ?, ?, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', ?, ?, ?)`
      ).run(
        crypto.randomUUID(),
        docId,
        sourceDocxInfo.fileId,
        sourceDocxInfo.originalName,
        sourceDocxInfo.sizeBytes,
        user.id,
        now
      );
    }

    db.prepare(
      `INSERT INTO document_versions (id, document_id, version_number, file_id, file_name, file_sha256, is_signed_final, inspection_status, inspection_report_json, change_note, uploaded_by_id, uploaded_by_name, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?)`
    ).run(
      crypto.randomUUID(),
      docId,
      nextVer,
      saved.fileId,
      fileName,
      saved.fileSha256,
      mergedInsp.status,
      JSON.stringify(mergedInsp),
      changeNote,
      user.id,
      user.fullName,
      now
    );

    writeDocumentAudit(db, {
      documentId: docId,
      action: 'UPLOAD_DOCUMENT_VERSION',
      fromStatus: String(row.status),
      toStatus: String(row.status),
      versionNumber: nextVer,
      actorId: user.id,
      actorName: user.fullName,
      actorRole: user.role,
      note: changeNote,
    });

    res.json({ ok: true, versionNumber: nextVer, inspection: mergedInsp });
  });

  // Update QR & TTE Placement Coordinates
  app.patch('/api/doc-center/documents/:id/placement', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const docId = String(req.params.id);
    const row = db.prepare('SELECT * FROM official_documents WHERE id = ?').get(docId) as Record<string, unknown> | undefined;
    if (!row) {
      res.status(404).json({ error: 'Dokumen tidak ditemukan.', code: 404 });
      return;
    }
    if (!canUserEditOfficialDoc(user, row) && !canUserApproveOfficialDoc(user, row)) {
      res.status(403).json({ error: 'Tidak memiliki izin mengatur posisi tanda tangan dokumen ini.', code: 403 });
      return;
    }
    if (['diterbitkan', 'dicabut', 'disetujui'].includes(String(row.status))) {
      res.status(409).json({ error: 'Posisi TTE & QR tidak dapat diubah setelah dokumen disahkan.', code: 409 });
      return;
    }

    const cur = parseJsonSafe<SignaturePlacementConfig>(
      row.signature_placement_json,
      DEFAULT_SIGNATURE_PLACEMENT_PORTRAIT
    );
    const reqMode = String(req.body?.stampMode || cur.stampMode || row.stamp_mode || 'qr_and_tte');
    const stampMode: StampMode = ['qr_and_tte', 'qr_with_caption', 'qr_only'].includes(reqMode)
      ? (reqMode as StampMode)
      : 'qr_and_tte';
    const nextPlacement: SignaturePlacementConfig = {
      page: Math.max(1, Math.round(Number(req.body?.page ?? cur.page) || 1)),
      sigX: Math.max(20, Math.min(760, Number(req.body?.sigX ?? cur.sigX))),
      sigY: Math.max(20, Math.min(760, Number(req.body?.sigY ?? cur.sigY))),
      sigWidth: Math.max(160, Math.min(290, Number(req.body?.sigWidth ?? cur.sigWidth))),
      sigHeight: Math.max(68, Math.min(110, Number(req.body?.sigHeight ?? cur.sigHeight))),
      qrX: Math.max(20, Math.min(760, Number(req.body?.qrX ?? cur.qrX))),
      qrY: Math.max(20, Math.min(760, Number(req.body?.qrY ?? cur.qrY))),
      qrSize: Math.max(54, Math.min(150, Number(req.body?.qrSize ?? cur.qrSize))),
      stampMode,
    };

    db.prepare('UPDATE official_documents SET signature_placement_json = ?, stamp_mode = ?, updated_at = ? WHERE id = ?').run(
      JSON.stringify(nextPlacement),
      stampMode,
      new Date().toISOString(),
      docId
    );
    writeDocumentAudit(db, {
      documentId: docId,
      action: 'UPDATE_SIGNATURE_PLACEMENT',
      actorId: user.id,
      actorName: user.fullName,
      actorRole: user.role,
      note: `Hal ${nextPlacement.page} | Mode=${stampMode} | TTE(${nextPlacement.sigX},${nextPlacement.sigY}) QR(${nextPlacement.qrX},${nextPlacement.qrY})`,
    });
    res.json({ ok: true, placement: nextPlacement, stampMode });
  });

  // Real Ghostscript PDF Page PNG Preview for interactive signature/QR placement
  const handlePdfPagePreview = async (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const row = db
      .prepare('SELECT * FROM official_documents WHERE id = ? OR verification_id = ? LIMIT 1')
      .get(String(req.params.id), String(req.params.id)) as Record<string, unknown> | undefined;
    if (!row || !canUserAccessOfficialDoc(user, row)) {
      res.status(404).json({ error: 'Dokumen tidak ditemukan atau akses ditolak.', code: 404 });
      return;
    }
    const wantVersion = String(req.query.version || 'current');
    const fileId =
      wantVersion === 'final'
        ? String(row.final_file_id || row.active_file_id || '')
        : String(row.active_file_id || row.final_file_id || '');
    const loaded = fileId ? loadStoredFileBuffer(db, fileId) : null;
    if (!loaded) {
      res.status(404).json({ error: 'Berkas PDF belum tersedia.', code: 404 });
      return;
    }
    try {
      const pageNum = Math.max(1, Number(req.query.page || 1) || 1);
      const rendered = await renderPdfPagePreviewPng(loaded.buffer, pageNum, 144);
      res.setHeader('Content-Type', 'image/png');
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
      res.setHeader('X-Page-Count', String(rendered.pageCount));
      res.setHeader('X-Current-Page', String(rendered.currentPage));
      res.setHeader('X-Page-Width-Pt', String(rendered.widthPt));
      res.setHeader('X-Page-Height-Pt', String(rendered.heightPt));
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.send(rendered.pngBuffer);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Gagal merender pratinjau halaman PDF.' });
    }
  };
  app.get('/api/doc-center/documents/:id/page-preview', requireAuth, handlePdfPagePreview);
  app.get('/api/doc-verify/:id/page-preview', requireAuth, handlePdfPagePreview);

  app.get('/api/doc-center/documents/:id/page-meta', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const row = db
      .prepare('SELECT * FROM official_documents WHERE id = ? OR verification_id = ? LIMIT 1')
      .get(String(req.params.id), String(req.params.id)) as Record<string, unknown> | undefined;
    if (!row || !canUserAccessOfficialDoc(user, row)) {
      res.status(404).json({ error: 'Dokumen tidak ditemukan atau akses ditolak.', code: 404 });
      return;
    }
    const fileId = String(row.active_file_id || row.final_file_id || '');
    const loaded = fileId ? loadStoredFileBuffer(db, fileId) : null;
    if (!loaded) {
      res.status(404).json({ error: 'Berkas PDF belum tersedia.', code: 404 });
      return;
    }
    try {
      const { PDFDocument } = await import('pdf-lib');
      const pdfDoc = await PDFDocument.load(loaded.buffer, { ignoreEncryption: false });
      const pages = pdfDoc.getPages().map((p, idx) => {
        const s = p.getSize();
        return { page: idx + 1, widthPt: Math.round(s.width), heightPt: Math.round(s.height) };
      });
      res.json({
        pageCount: pages.length,
        pages,
        stampMode: String(row.stamp_mode || 'qr_and_tte'),
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Gagal membaca dimensi PDF.' });
    }
  });

  // Re-run automated PDF inspection
  app.post('/api/doc-center/documents/:id/inspect', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const docId = String(req.params.id);
    const row = db.prepare('SELECT * FROM official_documents WHERE id = ?').get(docId) as Record<string, unknown> | undefined;
    if (!row || !canUserAccessOfficialDoc(user, row)) {
      res.status(404).json({ error: 'Dokumen tidak ditemukan atau akses ditolak.', code: 404 });
      return;
    }
    const targetFileId = String(row.final_file_id || row.active_file_id || '');
    const loaded = targetFileId ? loadStoredFileBuffer(db, targetFileId) : null;
    if (!loaded) {
      res.status(404).json({ error: 'Berkas PDF aktif tidak ditemukan.', code: 404 });
      return;
    }
    const hasCollision = row.document_number
      ? Boolean(
          db
            .prepare('SELECT 1 FROM official_documents WHERE document_number = ? AND id != ? LIMIT 1')
            .get(String(row.document_number), docId)
        )
      : false;
    const insp = await inspectUploadedPdf(loaded.buffer, {
      documentKind: String(row.document_kind) as OfficialDocumentKind,
      expectedNumber: row.document_number ? String(row.document_number) : null,
      hasCollision,
    });
    db.prepare('UPDATE official_documents SET inspection_status = ?, inspection_report_json = ?, updated_at = ? WHERE id = ?').run(
      insp.status,
      JSON.stringify(insp),
      new Date().toISOString(),
      docId
    );
    res.json({ ok: true, inspection: insp });
  });

  // Submit for Super Admin Approval
  app.post('/api/doc-center/documents/:id/submit', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const docId = String(req.params.id);
    const row = db.prepare('SELECT * FROM official_documents WHERE id = ?').get(docId) as Record<string, unknown> | undefined;
    if (!row) {
      res.status(404).json({ error: 'Dokumen tidak ditemukan.', code: 404 });
      return;
    }
    if (!canUserEditOfficialDoc(user, row)) {
      res.status(403).json({ error: 'Tidak memiliki izin mengajukan dokumen ini.', code: 403 });
      return;
    }
    const curStatus = String(row.status);
    if (!['draft', 'perlu_perbaikan', 'siap_diajukan', 'pemeriksaan_otomatis'].includes(curStatus)) {
      res.status(409).json({ error: `Dokumen berstatus '${curStatus}' tidak dapat diajukan ulang.`, code: 409 });
      return;
    }
    const note = String(req.body?.note || 'Diajukan untuk pemeriksaan dan pengesahan resmi Super Admin.').trim().slice(0, 400);
    const now = new Date().toISOString();

    db.prepare("UPDATE official_documents SET status = 'menunggu_persetujuan_super_admin', submitted_at = ?, updated_at = ? WHERE id = ?").run(
      now,
      now,
      docId
    );
    db.prepare(
      `INSERT INTO document_submissions (id, document_id, version_number, submitted_by_id, submitted_by_name, submitted_by_role, submission_note, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'menunggu', ?)`
    ).run(crypto.randomUUID(), docId, Number(row.current_version || 1), user.id, user.fullName, user.role, note, now);

    const def = DOC_TYPE_MAP.get(String(row.document_kind) as OfficialDocumentKind);
    notifyApproversForDocument(
      db,
      docId,
      String(row.title),
      user.fullName,
      def?.label || 'Dokumen Resmi',
      row.province_code ? String(row.province_code) : null
    );

    const superAdmins = db
      .prepare("SELECT id, email, full_name FROM users WHERE role = 'super_admin' AND account_status = 'aktif'")
      .all() as { id: string; email: string; full_name: string }[];
    for (const adm of superAdmins) {
      await sendTransactionalEmail(db, {
        templateCode: 'persetujuan_menunggu_tindakan',
        toEmail: adm.email,
        toName: adm.full_name,
        userId: adm.id,
        referenceCode: String(row.verification_id),
        namaProgram: String(row.title),
        tautanDokumen: `${process.env.APP_URL || 'https://satu.dutapelajarberbudaya.web.id'}/pusat-dokumen`,
        fallbackSubject: `[SATU DPBI] Antrean Pengesahan Dokumen: ${String(row.title)}`,
        fallbackBody: `Yth. ${adm.full_name},\n\n${user.fullName} mengajukan dokumen "${String(
          row.title
        )}" (${String(row.verification_id)}) untuk peninjauan PDF dan TTE Internal oleh Super Admin.`,
        actorId: user.id,
        actorName: user.fullName,
      });
    }

    const issuerUser = db.prepare('SELECT email, full_name FROM users WHERE id = ?').get(String(row.issuer_user_id)) as
      | { email: string; full_name: string }
      | undefined;
    if (issuerUser?.email) {
      await sendTransactionalEmail(db, {
        templateCode: 'dokumen_diajukan_verifikasi',
        toEmail: issuerUser.email,
        toName: issuerUser.full_name,
        userId: String(row.issuer_user_id),
        referenceCode: String(row.verification_id),
        namaProgram: String(row.title),
        tautanDokumen: `${process.env.APP_URL || 'https://satu.dutapelajarberbudaya.web.id'}/pusat-dokumen`,
        fallbackSubject: `[SATU DPBI] Pengajuan Verifikasi Dokumen Diterima (${String(row.verification_id)})`,
        fallbackBody: `Yth. ${issuerUser.full_name},\n\nDokumen "${String(
          row.title
        )}" telah masuk ke antrean pemeriksaan dan persetujuan Super Admin.`,
        actorId: user.id,
        actorName: user.fullName,
      });
    }

    writeDocumentAudit(db, {
      documentId: docId,
      action: 'SUBMIT_FOR_SUPER_ADMIN_APPROVAL',
      fromStatus: curStatus,
      toStatus: 'menunggu_persetujuan_super_admin',
      versionNumber: Number(row.current_version || 1),
      actorId: user.id,
      actorName: user.fullName,
      actorRole: user.role,
      note,
    });

    res.json({ ok: true, status: 'menunggu_persetujuan_super_admin' });
  });

  // Authorize PDF preview/download for document center
  app.get('/api/doc-center/documents/:id/pdf', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const row = db
      .prepare('SELECT * FROM official_documents WHERE id = ? OR verification_id = ? LIMIT 1')
      .get(String(req.params.id), String(req.params.id)) as Record<string, unknown> | undefined;
    if (!row) {
      res.status(404).json({ error: 'Dokumen tidak ditemukan.', code: 404 });
      return;
    }
    if (!canUserAccessOfficialDoc(user, row)) {
      res.status(403).json({ error: 'Anda tidak memiliki izin membuka PDF dokumen ini.', code: 403 });
      return;
    }
    const wantVariant = String(req.query.variant || 'latest');
    const fileId =
      wantVariant === 'draft'
        ? String(row.active_file_id || '')
        : String(row.final_file_id || row.active_file_id || '');
    const fileName =
      wantVariant === 'draft'
        ? String(row.active_file_name || 'dokumen-draft.pdf')
        : String(row.final_file_name || row.active_file_name || 'dokumen-resmi.pdf');

    const loaded = fileId ? loadStoredFileBuffer(db, fileId) : null;
    if (!loaded) {
      res.status(404).json({ error: 'Berkas PDF belum tersedia.', code: 404 });
      return;
    }
    const download = req.query.download === '1' || req.query.download === 'true';
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `${download ? 'attachment' : 'inline'}; filename="${path.basename(fileName).replace(/"/g, '')}"`
    );
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(loaded.buffer);
  });

  // Export official document (especially Berita Acara) as clean OOXML .docx
  app.get('/api/doc-center/documents/:id/docx', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const row = db
      .prepare('SELECT * FROM official_documents WHERE id = ? OR verification_id = ? LIMIT 1')
      .get(String(req.params.id), String(req.params.id)) as Record<string, unknown> | undefined;
    if (!row) {
      res.status(404).json({ error: 'Dokumen tidak ditemukan.', code: 404 });
      return;
    }
    if (!canUserAccessOfficialDoc(user, row)) {
      res.status(403).json({ error: 'Anda tidak memiliki izin mengunduh DOCX dokumen ini.', code: 403 });
      return;
    }

    const extra = parseJsonSafe<Record<string, unknown>>(row.extra_payload_json, {});
    const lh = loadLetterheadConfigById(
      db,
      row.letterhead_id ? String(row.letterhead_id) : null,
      row.province_code ? String(row.province_code) : null
    );
    const docxBuffer = await generateBeritaAcaraDocx({
      title: String(row.title || 'Berita Acara Resmi DPBI'),
      documentNumber: row.document_number ? String(row.document_number) : null,
      verificationId: String(row.verification_id),
      hariTanggalWaktu: extra.hariTanggalWaktu ? String(extra.hariTanggalWaktu) : undefined,
      tempat: extra.tempat ? String(extra.tempat) : String(row.unit_or_region || 'Sekretariat DPBI'),
      agenda: extra.agenda ? String(extra.agenda) : String(row.subject || row.title || ''),
      pimpinan: extra.pimpinan ? String(extra.pimpinan) : String(row.issuer_name || ''),
      unitOrRegion: String(row.unit_or_region || 'Nasional'),
      pesertaList: (extra.pesertaList as string[] | string | undefined) || undefined,
      hasilKeputusan: extra.hasilKeputusan ? String(extra.hasilKeputusan) : String(row.description || ''),
      catatan: extra.catatan ? String(extra.catatan) : '',
      signerName: String(row.signer_name || 'Pimpinan DPBI'),
      signerTitle: String(row.signer_title || 'Pejabat Berwenang DPBI'),
      issuedDate: String(row.issued_date || new Date().toISOString().slice(0, 10)),
      letterhead: lh,
    });
    const safeSlug = toSafeDocumentSlug(String(row.document_number || row.verification_id));
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    res.setHeader('Content-Disposition', `attachment; filename="berita-acara-${safeSlug}.docx"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(docxBuffer);
  });

  // Export draft/live Berita Acara directly to OOXML .docx
  app.post('/api/doc-center/berita-acara/export-docx', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (user.role === 'alumni') {
      res.status(403).json({ error: 'Peran Alumni tidak diizinkan mengekspor dokumen administrasi baru.', code: 403 });
      return;
    }
    const db = getDb();
    const b = req.body ?? {};
    const ba = (b.beritaAcaraData && typeof b.beritaAcaraData === 'object' ? b.beritaAcaraData : {}) as Record<string, unknown>;
    const title = String(b.title || 'Berita Acara Kegiatan Resmi DPBI').trim();
    const provinceCode = user.role === 'koordinator_wilayah' ? user.provinceCode : b.provinceCode ? String(b.provinceCode) : null;
    const lh = loadLetterheadConfigById(db, b.letterheadId ? String(b.letterheadId) : null, provinceCode);
    const hariTanggalWaktu =
      b.hariTanggalWaktu
        ? String(b.hariTanggalWaktu)
        : ba.hariTanggalWaktu
        ? String(ba.hariTanggalWaktu)
        : [ba.hariTanggal, ba.waktu].filter(Boolean).join(' · ') || undefined;
    const docxBuffer = await generateBeritaAcaraDocx({
      title,
      documentNumber: b.documentNumber ? String(b.documentNumber) : null,
      verificationId: String(b.verificationId || `DRAFT-BA-${Date.now()}`),
      hariTanggalWaktu,
      tempat: String(b.tempat || ba.tempat || user.provinceName || 'Sekretariat DPBI'),
      agenda: String(b.agenda || ba.agenda || title),
      pimpinan: String(b.pimpinan || ba.pimpinan || user.fullName),
      unitOrRegion: String(b.unitOrRegion || b.unitName || user.provinceName || 'Nasional'),
      pesertaList: (b.pesertaList || ba.pesertaList || ba.peserta) as string[] | string | undefined,
      hasilKeputusan: String(b.hasilKeputusan || ba.hasilKeputusan || ''),
      catatan: String(b.catatan || ba.catatan || ba.penutup || ''),
      signerName: String(b.signerName || ba.namaPenandatangan || user.fullName),
      signerTitle: String(b.signerTitle || ba.jabatanPenandatangan || 'Pejabat Berwenang DPBI'),
      issuedDate: String(b.issuedDate || new Date().toISOString().slice(0, 10)),
      letterhead: lh,
    });
    const safeSlug = toSafeDocumentSlug(title).slice(0, 60);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    res.setHeader('Content-Disposition', `attachment; filename="berita-acara-${safeSlug}.docx"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(docxBuffer);
  });

  // Approval + Official Numbering + Pengesahan Digital DPBI (Super Admin nasional / Korwil sesuai wilayah)
  app.post(
    '/api/doc-center/documents/:id/approve',
    requireAuth,
    idempotencyGuard,
    async (req: AuthenticatedRequest, res: Response) => {
      const user = req.authUser!;
      const db = getDb();
      const docId = String(req.params.id);
      const inspectedPreview = Boolean(req.body?.inspectedPreview);
      if (!inspectedPreview) {
        res.status(422).json({
          error: 'Konfirmasi pemeriksaan pratinjau PDF (inspectedPreview) wajib dilakukan sebelum pengesahan dokumen resmi.',
          code: 422,
        });
        return;
      }

      const row = db.prepare('SELECT * FROM official_documents WHERE id = ?').get(docId) as Record<string, unknown> | undefined;
      if (!row) {
        res.status(404).json({ error: 'Dokumen resmi tidak ditemukan.', code: 404 });
        return;
      }
      if (!canUserApproveOfficialDoc(user, row)) {
        res.status(403).json({
          error:
            user.role === 'koordinator_wilayah'
              ? 'Koordinator Wilayah hanya berwenang menyetujui dokumen resmi milik wilayah provinsinya (dokumen nasional atau wilayah lain ditangani Super Admin).'
              : 'Hanya Super Admin atau Koordinator Wilayah berwenang yang dapat menyetujui dan mengesahkan dokumen resmi.',
          code: 403,
        });
        return;
      }

      const curStatus = String(row.status);
      if (['diterbitkan', 'dicabut', 'ditolak', 'disetujui'].includes(curStatus)) {
        res.status(409).json({ error: `Dokumen berstatus '${curStatus}' sudah final dan tidak dapat disetujui ulang.`, code: 409 });
        return;
      }

      // Optional signer password re-authentication for higher TTE assurance
      let reauthVerified = false;
      if (req.body?.requireReauth || req.body?.reauthPassword) {
        const pw = String(req.body?.reauthPassword || '');
        const userRec = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(user.id) as
          | { password_hash: string }
          | undefined;
        if (!pw || !userRec || !verifyPassword(pw, userRec.password_hash)) {
          res.status(401).json({ error: 'Verifikasi ulang kata sandi penandatangan gagal.', code: 401 });
          return;
        }
        reauthVerified = true;
      }

      const kind = String(row.document_kind) as OfficialDocumentKind;
      const def = findOfficialDocumentType(db, kind);
      const verificationId = String(row.verification_id);
      const nowIso = new Date().toISOString();
      const note = String(req.body?.note || 'Disetujui & disahkan dengan TTE Internal SATU DPBI.').trim().slice(0, 400);
      const customSignerName = String(req.body?.signerName || row.signer_name || user.fullName).trim();
      const customSignerTitle = String(req.body?.signerTitle || row.signer_title || 'Super Admin SATU DPBI').trim();
      const reqTrustLevel = String(req.body?.trustLevel || row.signature_trust_level || 'satu_dpbi_internal_tte') as SignatureTrustLevel;
      const trustLevel: SignatureTrustLevel = reqTrustLevel === 'internal_approval' ? 'internal_approval' : 'satu_dpbi_internal_tte';
      const placementOverride = req.body?.placement as Partial<SignaturePlacementConfig> | undefined;
      const savedPlacement = parseJsonSafe<SignaturePlacementConfig>(
        row.signature_placement_json,
        def?.defaultOrientation === 'landscape'
          ? DEFAULT_SIGNATURE_PLACEMENT_LANDSCAPE
          : DEFAULT_SIGNATURE_PLACEMENT_PORTRAIT
      );
      const rawStampMode = String(
        req.body?.stampMode || placementOverride?.stampMode || savedPlacement.stampMode || row.stamp_mode || 'qr_and_tte'
      );
      const stampMode: StampMode = ['qr_and_tte', 'qr_with_caption', 'qr_only'].includes(rawStampMode)
        ? (rawStampMode as StampMode)
        : 'qr_and_tte';
      const mergedPlacement: SignaturePlacementConfig = {
        ...savedPlacement,
        ...(placementOverride || {}),
        stampMode,
      };

      const lockScope = getSequenceCategoryAndPeriod({
        documentKind: kind,
        numberingKindOverride: def?.numberingKind,
        typeCode: String(row.type_code || def?.defaultLetterCode || 'INT'),
        activityCode: row.activity_code ? String(row.activity_code) : null,
        batchCode: row.batch_code ? String(row.batch_code) : 'A1',
        issuedAt: String(row.issued_date || nowIso),
      });

      const approveResult = await withOfficialNumberingLock(
        `${lockScope.categoryKey}:${lockScope.periodKey}`,
        async () => {
          const freshRow = db.prepare('SELECT * FROM official_documents WHERE id = ?').get(docId) as
            | Record<string, unknown>
            | undefined;
          if (!freshRow) {
            return { ok: false as const, statusCode: 404, error: 'Dokumen resmi tidak ditemukan.' };
          }
          const freshStatus = String(freshRow.status);
          if (['diterbitkan', 'dicabut', 'ditolak', 'disetujui'].includes(freshStatus)) {
            return {
              ok: false as const,
              statusCode: 409,
              error: `Dokumen berstatus '${freshStatus}' sudah final dan tidak dapat disetujui ulang.`,
            };
          }

          // Preview next official number WITHOUT advancing document_number_sequences yet!
          // If PDF build, disk load, or transaction fails, ZERO sequence numbers are burned.
          const previewAlloc = freshRow.document_number
            ? null
            : previewNextOfficialNumber(db, {
                documentKind: kind,
                numberingKindOverride: def?.numberingKind,
                typeCode: String(freshRow.type_code || def?.defaultLetterCode || 'INT'),
                activityCode: freshRow.activity_code ? String(freshRow.activity_code) : null,
                batchCode: freshRow.batch_code ? String(freshRow.batch_code) : 'A1',
                issuedAt: String(freshRow.issued_date || nowIso),
              });
          const allocatedNumber = freshRow.document_number
            ? String(freshRow.document_number)
            : previewAlloc!.documentNumber;

          const officialFooterText = getOfficialDocFooterText(db);

          let basePdfBuffer: Buffer;
          const isTemplateGenerated = String(freshRow.active_file_name || '').startsWith('generated-');
          if (isTemplateGenerated || !freshRow.active_file_id) {
            const tplRow = freshRow.template_id
              ? (db.prepare('SELECT * FROM document_templates WHERE id = ?').get(String(freshRow.template_id)) as Record<string, unknown> | undefined)
              : undefined;
            const matchedLh = loadLetterheadConfigById(
              db,
              freshRow.letterhead_id ? String(freshRow.letterhead_id) : null,
              freshRow.province_code ? String(freshRow.province_code) : null
            );
            basePdfBuffer = await generateOfficialTemplatePdf({
              documentKind: kind,
              title: String(freshRow.title),
              documentNumber: allocatedNumber,
              verificationId,
              subject: String(freshRow.subject || ''),
              recipientName: String(freshRow.recipient_name || ''),
              unitOrRegion: String(freshRow.unit_or_region || 'Nasional'),
              batchCode: String(freshRow.batch_code || ''),
              issuedDate: String(freshRow.issued_date || nowIso.slice(0, 10)),
              expiresAt: freshRow.expires_at ? String(freshRow.expires_at) : null,
              signerName: customSignerName,
              signerTitle: customSignerTitle,
              bodyText:
                String(freshRow.description || '').trim() ||
                `Dokumen resmi "${String(freshRow.title)}" telah ditetapkan dan disahkan secara elektronik melalui SATU DPBI.`,
              letterheadTitle: tplRow?.letterhead_title ? String(tplRow.letterhead_title) : undefined,
              footerText: officialFooterText,
              orientation:
                (tplRow?.orientation as 'portrait' | 'landscape' | undefined) || def?.defaultOrientation || 'portrait',
              db,
              letterhead: matchedLh,
              watermarkEnabled: Number(freshRow.watermark_enabled ?? 1) === 1,
            });
          } else {
            const loaded = loadStoredFileBuffer(db, String(freshRow.active_file_id));
            if (!loaded) {
              return { ok: false as const, statusCode: 404, error: 'Berkas PDF draf aktif tidak ditemukan di penyimpanan.' };
            }
            basePdfBuffer = loaded.buffer;
          }

          const tteProvider = new InternalSatuDpbiSignatureProvider();
          const signed = await tteProvider.signDocumentPdf(basePdfBuffer, {
            documentNumber: allocatedNumber,
            verificationId,
            signerName: customSignerName,
            signerTitle: customSignerTitle,
            trustLevel,
            signedAtIso: nowIso,
            placement: mergedPlacement,
            stampMode,
            stampFooterIfMissing: true,
            footerText: officialFooterText,
          });

          const finalFileName = `${allocatedNumber.replace(/[^a-zA-Z0-9._-]+/g, '_')}-${verificationId}.pdf`;
          const savedFinal = savePrivatePdfBuffer(db, {
            buffer: signed.signedPdfBuffer,
            originalName: finalFileName,
            mimeType: 'application/pdf',
            moduleName: 'dokumen_resmi',
            uploadedBy: user.id,
            prefix: 'final',
          });

          const finalInsp = await inspectUploadedPdf(signed.signedPdfBuffer, {
            documentKind: kind,
            expectedNumber: allocatedNumber,
            expectedOrientation: def?.defaultOrientation,
            hasCollision: false,
          });

          const nextVer = Number(freshRow.current_version || 1) + 1;
          const idemHeader = req.header('x-idempotency-key')?.trim() || null;

          db.exec('BEGIN IMMEDIATE;');
          try {
            const latest = db.prepare('SELECT status FROM official_documents WHERE id = ?').get(docId) as
              | { status: string }
              | undefined;
            if (!latest || ['diterbitkan', 'dicabut', 'ditolak', 'disetujui'].includes(latest.status)) {
              db.exec('ROLLBACK;');
              return { ok: false as const, statusCode: 409, error: 'Dokumen sudah diputuskan oleh proses lain.' };
            }

            // Commit the sequence number ONLY inside the final atomic transaction after PDF build succeeds
            if (previewAlloc) {
              commitOfficialNumberSequence(db, previewAlloc.categoryKey, previewAlloc.periodKey, previewAlloc.seq);
            }

            db.prepare(
              `UPDATE official_documents
               SET document_number = ?, status = 'diterbitkan', current_version = ?,
                   signer_name = ?, signer_title = ?, signature_trust_level = ?, signature_placement_json = ?, stamp_mode = ?,
                   final_file_id = ?, final_file_name = ?, final_pdf_sha256 = ?,
                   inspection_status = ?, inspection_report_json = ?,
                   approved_by_id = ?, approved_by_name = ?, approved_at = ?, signed_at = ?, issued_at = ?, updated_at = ?
               WHERE id = ?`
            ).run(
              allocatedNumber,
              nextVer,
              customSignerName,
              customSignerTitle,
              trustLevel,
              JSON.stringify(mergedPlacement),
              stampMode,
              savedFinal.fileId,
              finalFileName,
              signed.documentHashSha256,
              finalInsp.status,
              JSON.stringify(finalInsp),
              user.id,
              user.fullName,
              nowIso,
              nowIso,
              nowIso,
              nowIso,
              docId
            );

            db.prepare(
              `INSERT INTO document_versions (id, document_id, version_number, file_id, file_name, file_sha256, is_signed_final, inspection_status, inspection_report_json, change_note, uploaded_by_id, uploaded_by_name, created_at)
               VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?)`
            ).run(
              crypto.randomUUID(),
              docId,
              nextVer,
              savedFinal.fileId,
              finalFileName,
              signed.documentHashSha256,
              finalInsp.status,
              JSON.stringify(finalInsp),
              `Versi final bertanda tangan TTE Internal SATU DPBI (${allocatedNumber})`,
              user.id,
              user.fullName,
              nowIso
            );

            db.prepare(
              `INSERT INTO document_approvals (id, document_id, decision, approver_user_id, approver_name, approver_role, decision_note, inspected_preview, idempotency_key, created_at)
               VALUES (?, ?, 'disetujui', ?, ?, ?, ?, 1, ?, ?)`
            ).run(crypto.randomUUID(), docId, user.id, user.fullName, user.role, note, idemHeader, nowIso);

            db.prepare(
              `INSERT INTO document_signatures (id, document_id, version_number, signer_user_id, signer_name, signer_title, trust_level, provider_code, provider_ref, placement_json, document_hash_sha256, reauth_verified, signed_at, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            ).run(
              crypto.randomUUID(),
              docId,
              nextVer,
              user.id,
              customSignerName,
              customSignerTitle,
              trustLevel,
              tteProvider.providerCode,
              signed.providerRef,
              JSON.stringify(mergedPlacement),
              signed.documentHashSha256,
              reauthVerified ? 1 : 0,
              nowIso,
              nowIso
            );

            db.prepare(
              `UPDATE document_verifications
               SET document_number = ?, final_pdf_sha256 = ?, is_public_active = 1, updated_at = ?
               WHERE document_id = ?`
            ).run(allocatedNumber, signed.documentHashSha256, nowIso, docId);

            db.prepare("UPDATE document_submissions SET status = 'disetujui' WHERE document_id = ? AND status = 'menunggu'").run(docId);

            if (row.reissued_from_id) {
              db.prepare(
                `UPDATE official_documents
                 SET replaced_by_id = ?, replaced_by_number = ?, replaced_by_verification_id = ?, updated_at = ?
                 WHERE id = ?`
              ).run(docId, allocatedNumber, verificationId, nowIso, String(row.reissued_from_id));
              writeDocumentAudit(db, {
                documentId: String(row.reissued_from_id),
                action: 'REISSUE_SUPERSEDED_PUBLISHED',
                actorId: user.id,
                actorName: user.fullName,
                actorRole: user.role,
                note: `Digantikan oleh dokumen terbit baru ${allocatedNumber} (${verificationId})`,
                metadata: { replacementDocumentId: docId, replacementNumber: allocatedNumber },
              });
            }

            writeDocumentAudit(db, {
              documentId: docId,
              action: 'APPROVE_SIGN_AND_ISSUE_DOCUMENT',
              fromStatus: freshStatus,
              toStatus: 'diterbitkan',
              versionNumber: nextVer,
              actorId: user.id,
              actorName: user.fullName,
              actorRole: user.role,
              note: `${allocatedNumber} | ${note}`,
              metadata: { sha256: signed.documentHashSha256, reauthVerified, trustLevel },
            });

            db.exec('COMMIT;');
            return {
              ok: true as const,
              allocatedNumber,
              signed,
              savedFinal,
              finalFileName,
            };
          } catch (txErr) {
            try {
              db.exec('ROLLBACK;');
            } catch {
              // ignore
            }
            throw txErr;
          }
        }
      );

      if (!approveResult.ok) {
        res.status(approveResult.statusCode).json({ error: approveResult.error, code: approveResult.statusCode });
        return;
      }

      const { allocatedNumber, signed, savedFinal, finalFileName } = approveResult;

      // Bridge backwards compatibility into legacy documents archive if needed
      try {
        db.prepare(
          `INSERT OR IGNORE INTO documents (id, reference_number, document_number, title, category, access_level, version, file_id, file_name, uploader_name, source_type, verification_status, verified_by, verified_at, created_at)
           VALUES (?, ?, ?, ?, 'Surat Keputusan', 'internal_semua', '1.0', ?, ?, ?, 'file', 'terverifikasi', ?, ?, ?)`
        ).run(
          `leg-${docId}`,
          verificationId,
          allocatedNumber,
          String(row.title),
          savedFinal.fileId,
          finalFileName,
          user.fullName,
          user.fullName,
          nowIso,
          nowIso
        );
      } catch {
        // non-fatal legacy mirror
      }

      createNotificationIdempotent(db, {
        userId: String(row.issuer_user_id),
        title: 'Dokumen Resmi Disetujui & Terbit',
        message: `Dokumen "${String(row.title)}" telah disetujui ${user.role === 'koordinator_wilayah' ? 'Koordinator Wilayah' : 'Super Admin'} (${user.fullName}) dengan nomor ${allocatedNumber} dan QR verifikasi digital aktif.`,
        category: 'dokumen',
        targetPath: '/pusat-dokumen',
        eventKey: `doc-issued:${docId}`,
      });
      if (row.owner_user_id && String(row.owner_user_id) !== String(row.issuer_user_id)) {
        createNotificationIdempotent(db, {
          userId: String(row.owner_user_id),
          title: kind === 'sertifikat' || kind === 'piagam_penghargaan' ? 'Sertifikat Resmi Terbit' : 'Dokumen Resmi Terbit untuk Anda',
          message: `"${String(row.title)}" (${allocatedNumber}) telah terbit dan tertaut ke profil Anda.`,
          category: 'dokumen',
          targetPath: '/profil',
          eventKey: `doc-issued-owner:${docId}:${String(row.owner_user_id)}`,
        });
      }

      const issuerUser = db.prepare('SELECT email, full_name FROM users WHERE id = ?').get(String(row.issuer_user_id)) as
        | { email: string; full_name: string }
        | undefined;
      if (issuerUser?.email) {
        await sendTransactionalEmail(db, {
          templateCode: kind === 'sertifikat' ? 'sertifikat_tersedia' : 'dokumen_disetujui_resmi',
          toEmail: issuerUser.email,
          toName: issuerUser.full_name,
          userId: String(row.issuer_user_id),
          referenceCode: verificationId,
          nomorSurat: allocatedNumber,
          namaProgram: String(row.title),
          tautanDokumen: buildVerificationUrl(verificationId),
          fallbackSubject: `[SATU DPBI] Dokumen Resmi Disetujui (${allocatedNumber})`,
          fallbackBody: `Yth. ${issuerUser.full_name},\n\nDokumen "${String(
            row.title
          )}" telah disetujui dan diterbitkan dengan nomor resmi ${allocatedNumber}. Halaman verifikasi digital: ${buildVerificationUrl(
            verificationId
          )}`,
          actorId: user.id,
          actorName: user.fullName,
        });
      }

      dispatchAutomationEvent(
        db,
        'official_doc.issued',
        docId,
        {
          documentId: docId,
          documentNumber: allocatedNumber,
          documentKind: kind,
          title: String(row.title),
          issuerUserId: String(row.issuer_user_id),
          actorName: user.fullName,
        },
        docId
      );
      if (kind === 'proposal') {
        dispatchAutomationEvent(
          db,
          'proposal.approved',
          docId,
          {
            proposalId: docId,
            title: String(row.title),
            proposerUserId: String(row.issuer_user_id),
            documentNumber: allocatedNumber,
            actorName: user.fullName,
          },
          `doc-prop:${docId}`
        );
      }

      writeAuditLog(db, user, 'APPROVE_OFFICIAL_DOCUMENT', 'official_document', verificationId, 'berhasil', allocatedNumber);
      const updated = db.prepare('SELECT * FROM official_documents WHERE id = ?').get(docId) as Record<string, unknown>;
      res.json({
        ok: true,
        id: docId,
        verificationId,
        document: mapOfficialDocRow(updated, user),
        documentNumber: allocatedNumber,
        finalPdfSha256: signed.documentHashSha256,
        verificationUrl: buildVerificationUrl(verificationId),
      });
    }
  );

  // Request Revision (Super Admin nasional / Korwil sesuai wilayah)
  app.post('/api/doc-center/documents/:id/request-revision', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    const db = getDb();
    const docId = String(req.params.id);
    const note = String(req.body?.note || '').trim();
    if (note.length < 5) {
      res.status(422).json({ error: 'Catatan revisi wajib diisi minimal 5 karakter.', code: 422 });
      return;
    }
    const row = db.prepare('SELECT * FROM official_documents WHERE id = ?').get(docId) as Record<string, unknown> | undefined;
    if (!row) {
      res.status(404).json({ error: 'Dokumen tidak ditemukan.', code: 404 });
      return;
    }
    if (!canUserApproveOfficialDoc(user, row)) {
      res.status(403).json({ error: 'Anda tidak berwenang mengembalikan dokumen ini untuk revisi.', code: 403 });
      return;
    }
    const curStatus = String(row.status);
    if (['diterbitkan', 'dicabut'].includes(curStatus)) {
      res.status(409).json({ error: 'Dokumen yang sudah terbit atau dicabut tidak dapat dikembalikan ke revisi.', code: 409 });
      return;
    }
    const now = new Date().toISOString();
    db.prepare("UPDATE official_documents SET status = 'perlu_perbaikan', updated_at = ? WHERE id = ?").run(now, docId);
    db.prepare(
      `INSERT INTO document_approvals (id, document_id, decision, approver_user_id, approver_name, approver_role, decision_note, inspected_preview, created_at)
       VALUES (?, ?, 'minta_revisi', ?, ?, ?, ?, 1, ?)`
    ).run(crypto.randomUUID(), docId, user.id, user.fullName, user.role, note, now);
    db.prepare("UPDATE document_submissions SET status = 'revisi' WHERE document_id = ? AND status = 'menunggu'").run(docId);

    writeDocumentAudit(db, {
      documentId: docId,
      action: 'REQUEST_DOCUMENT_REVISION',
      fromStatus: curStatus,
      toStatus: 'perlu_perbaikan',
      versionNumber: Number(row.current_version || 1),
      actorId: user.id,
      actorName: user.fullName,
      actorRole: user.role,
      note,
    });

    createNotificationIdempotent(db, {
      userId: String(row.issuer_user_id),
      title: 'Dokumen Memerlukan Perbaikan',
      message: `Super Admin meminta perbaikan pada "${String(row.title)}": ${note}`,
      category: 'dokumen',
      targetPath: '/pusat-dokumen',
    });

    const issuerUser = db.prepare('SELECT email, full_name FROM users WHERE id = ?').get(String(row.issuer_user_id)) as
      | { email: string; full_name: string }
      | undefined;
    if (issuerUser?.email) {
      await sendTransactionalEmail(db, {
        templateCode: 'dokumen_perlu_revisi',
        toEmail: issuerUser.email,
        toName: issuerUser.full_name,
        userId: String(row.issuer_user_id),
        referenceCode: String(row.verification_id),
        namaProgram: String(row.title),
        catatanPemeriksa: note,
        namaPemeriksa: user.fullName,
        tautanDokumen: `${process.env.APP_URL || 'https://satu.dutapelajarberbudaya.web.id'}/pusat-dokumen`,
        fallbackSubject: `[SATU DPBI] Dokumen Memerlukan Revisi: ${String(row.title)}`,
        fallbackBody: `Yth. ${issuerUser.full_name},\n\nPengajuan dokumen "${String(row.title)}" dikembalikan untuk revisi.\nCatatan Super Admin: ${note}`,
        actorId: user.id,
        actorName: user.fullName,
      });
    }

    res.json({ ok: true, status: 'perlu_perbaikan' });
  });

  // Reject (Super Admin nasional / Korwil sesuai wilayah)
  app.post('/api/doc-center/documents/:id/reject', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    const db = getDb();
    const docId = String(req.params.id);
    const note = String(req.body?.note || req.body?.reason || '').trim();
    if (note.length < 5) {
      res.status(422).json({ error: 'Alasan penolakan wajib diisi minimal 5 karakter.', code: 422 });
      return;
    }
    const row = db.prepare('SELECT * FROM official_documents WHERE id = ?').get(docId) as Record<string, unknown> | undefined;
    if (!row) {
      res.status(404).json({ error: 'Dokumen tidak ditemukan.', code: 404 });
      return;
    }
    if (!canUserApproveOfficialDoc(user, row)) {
      res.status(403).json({ error: 'Anda tidak berwenang menolak pengajuan dokumen ini.', code: 403 });
      return;
    }
    const curStatus = String(row.status);
    if (['diterbitkan', 'dicabut'].includes(curStatus)) {
      res.status(409).json({ error: 'Dokumen yang sudah terbit gunakan mekanisme pencabutan (revoke).', code: 409 });
      return;
    }
    const now = new Date().toISOString();
    db.prepare("UPDATE official_documents SET status = 'ditolak', updated_at = ? WHERE id = ?").run(now, docId);
    db.prepare(
      `INSERT INTO document_approvals (id, document_id, decision, approver_user_id, approver_name, approver_role, decision_note, inspected_preview, created_at)
       VALUES (?, ?, 'ditolak', ?, ?, ?, ?, 1, ?)`
    ).run(crypto.randomUUID(), docId, user.id, user.fullName, user.role, note, now);
    db.prepare("UPDATE document_submissions SET status = 'ditolak' WHERE document_id = ? AND status = 'menunggu'").run(docId);

    writeDocumentAudit(db, {
      documentId: docId,
      action: 'REJECT_DOCUMENT',
      fromStatus: curStatus,
      toStatus: 'ditolak',
      versionNumber: Number(row.current_version || 1),
      actorId: user.id,
      actorName: user.fullName,
      actorRole: user.role,
      note,
    });

    createNotificationIdempotent(db, {
      userId: String(row.issuer_user_id),
      title: 'Pengajuan Dokumen Ditolak',
      message: `Pengajuan "${String(row.title)}" ditolak oleh Super Admin: ${note}`,
      category: 'dokumen',
      targetPath: '/pusat-dokumen',
    });

    if (String(row.kind) === 'proposal') {
      dispatchAutomationEvent(
        db,
        'proposal.cancelled',
        docId,
        { referenceNumber: String(row.submission_number || docId), status: 'ditolak', reason: note },
        `doc-rej:${docId}`
      );
    }

    const issuerUser = db.prepare('SELECT email, full_name FROM users WHERE id = ?').get(String(row.issuer_user_id)) as
      | { email: string; full_name: string }
      | undefined;
    if (issuerUser?.email) {
      await sendTransactionalEmail(db, {
        templateCode: 'dokumen_ditolak_resmi',
        toEmail: issuerUser.email,
        toName: issuerUser.full_name,
        userId: String(row.issuer_user_id),
        referenceCode: String(row.verification_id),
        namaProgram: String(row.title),
        catatanPemeriksa: note,
        namaPemeriksa: user.fullName,
        fallbackSubject: `[SATU DPBI] Pengajuan Dokumen Ditolak: ${String(row.title)}`,
        fallbackBody: `Yth. ${issuerUser.full_name},\n\nPengajuan dokumen "${String(row.title)}" tidak dapat disetujui.\nAlasan: ${note}`,
        actorId: user.id,
        actorName: user.fullName,
      });
    }

    res.json({ ok: true, status: 'ditolak' });
  });

  // Revoke Published Document (Super Admin only, NEVER deletes or reuses document_number)
  app.post('/api/doc-center/documents/:id/revoke', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (user.role !== 'super_admin') {
      res.status(403).json({ error: 'Hanya Super Admin yang berwenang mencabut keabsahan dokumen resmi.', code: 403 });
      return;
    }
    const db = getDb();
    const docId = String(req.params.id);
    const publicReason = String(req.body?.publicReason || req.body?.reason || '').trim();
    const internalReason = String(req.body?.internalReason || publicReason).trim();
    if (publicReason.length < 5) {
      res.status(422).json({ error: 'Alasan pencabutan wajib diisi minimal 5 karakter.', code: 422 });
      return;
    }

    const row = db
      .prepare('SELECT * FROM official_documents WHERE id = ? AND deleted_at IS NULL')
      .get(docId) as Record<string, unknown> | undefined;
    if (!row) {
      res.status(404).json({ error: 'Dokumen tidak ditemukan.', code: 404 });
      return;
    }
    if (String(row.status) !== 'diterbitkan') {
      res.status(409).json({ error: 'Hanya dokumen berstatus diterbitkan yang dapat dicabut.', code: 409 });
      return;
    }

    const now = new Date().toISOString();
    db.exec('BEGIN IMMEDIATE;');
    try {
      db.prepare(
        `UPDATE official_documents
         SET status = 'dicabut', public_preview_allowed = 0,
             revoked_by_id = ?, revoked_by_name = ?, revoked_at = ?,
             revocation_reason_public = ?, revocation_reason_internal = ?, updated_at = ?
         WHERE id = ?`
      ).run(user.id, user.fullName, now, publicReason, internalReason, now, docId);

      db.prepare('UPDATE document_verifications SET updated_at = ? WHERE document_id = ?').run(now, docId);

      // Revoke all active sharing links for this revoked document
      try {
        db.prepare(
          `UPDATE document_share_links
           SET revoked_at = COALESCE(revoked_at, ?), revoked_by = COALESCE(revoked_by, ?)
           WHERE doc_source = 'official_documents' AND document_id = ? AND revoked_at IS NULL`
        ).run(now, `${user.fullName} (Pencabutan Dokumen)`, docId);
      } catch {
        // ignore if table absent
      }

      try {
        db.prepare(
          `UPDATE documents SET status = 'dicabut', verification_status = 'dicabut' WHERE id = ?`
        ).run(`leg-${docId}`);
      } catch {
        // ignore if table/col absent
      }

      writeDocumentAudit(db, {
        documentId: docId,
        action: 'REVOKE_OFFICIAL_DOCUMENT',
        fromStatus: 'diterbitkan',
        toStatus: 'dicabut',
        versionNumber: Number(row.current_version || 1),
        actorId: user.id,
        actorName: user.fullName,
        actorRole: user.role,
        note: internalReason,
        metadata: { publicReason, documentNumberPreserved: row.document_number },
      });
      writeAuditLog(
        db,
        user,
        'REVOKE_OFFICIAL_DOCUMENT',
        'official_document',
        String(row.verification_id),
        'berhasil',
        `${String(row.document_number || '')}: ${internalReason}`
      );
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }

    createNotificationIdempotent(db, {
      userId: String(row.issuer_user_id),
      title: 'Dokumen Resmi Dicabut (Nonaktif)',
      message: `Dokumen ${String(row.document_number || row.verification_id)} telah dicabut oleh Super Admin: ${publicReason}`,
      category: 'keamanan',
      targetPath: '/pusat-dokumen',
    });

    const issuerUser = db.prepare('SELECT email, full_name FROM users WHERE id = ?').get(String(row.issuer_user_id)) as
      | { email: string; full_name: string }
      | undefined;
    if (issuerUser?.email) {
      await sendTransactionalEmail(db, {
        templateCode: 'dokumen_dicabut_resmi',
        toEmail: issuerUser.email,
        toName: issuerUser.full_name,
        userId: String(row.issuer_user_id),
        referenceCode: String(row.verification_id),
        nomorSurat: String(row.document_number || '-'),
        namaProgram: String(row.title),
        catatanPemeriksa: publicReason,
        namaPemeriksa: user.fullName,
        tautanDokumen: buildVerificationUrl(String(row.verification_id)),
        fallbackSubject: `[SATU DPBI] Pemberitahuan Pencabutan Dokumen (${String(row.document_number || row.verification_id)})`,
        fallbackBody: `Yth. ${issuerUser.full_name},\n\nDokumen resmi ${String(row.document_number || row.verification_id)} telah dicabut dan dinyatakan tidak berlaku di portal verifikasi DPBI.\nAlasan resmi: ${publicReason}`,
        actorId: user.id,
        actorName: user.fullName,
      });
    }

    const updatedDoc = db.prepare('SELECT * FROM official_documents WHERE id = ?').get(docId) as Record<string, unknown>;
    res.json({
      ok: true,
      status: 'dicabut',
      documentNumber: row.document_number,
      revokedAt: now,
      document: mapOfficialDocRow(updatedDoc, user, db),
    });
  });

  // Penerbitan Ulang (Reissue) dari Dokumen Dicabut atau Kedaluwarsa dengan ID & Nomor Baru
  app.post('/api/doc-center/documents/:id/reissue', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    const db = getDb();
    const oldDocId = String(req.params.id);
    const oldRow = db
      .prepare('SELECT * FROM official_documents WHERE id = ? AND deleted_at IS NULL LIMIT 1')
      .get(oldDocId) as Record<string, unknown> | undefined;

    if (!oldRow) {
      res.status(404).json({ error: 'Dokumen sumber tidak ditemukan.', code: 404 });
      return;
    }
    if (user.role !== 'super_admin' && !canUserEditOfficialDoc(user, oldRow)) {
      res.status(403).json({ error: 'Anda tidak berwenang menerbitkan ulang dokumen ini.', code: 403 });
      return;
    }
    const oldStatus = String(oldRow.status || '');
    if (!['dicabut', 'kedaluwarsa'].includes(oldStatus)) {
      res.status(409).json({
        error: 'Penerbitan ulang hanya diizinkan untuk dokumen berstatus Dicabut atau Kedaluwarsa.',
        code: 409,
      });
      return;
    }

    const note = String(req.body?.note || '').trim().slice(0, 400);
    const submitImmediately = req.body?.submitImmediately !== false;
    const customTitle = String(req.body?.title || '').trim();
    const nextTitle = customTitle.length >= 3 ? customTitle : String(oldRow.title || 'Dokumen Pengganti');
    const kind = String(oldRow.document_kind) as OfficialDocumentKind;
    const def = findOfficialDocumentType(db, kind);
    const newDocId = crypto.randomUUID();
    const newVerificationId = generateVerificationId(kind);
    const now = new Date().toISOString();
    const todayDate = getJakartaDateParts(now);
    const issuedDate = `${todayDate.year}-${String(todayDate.month).padStart(2, '0')}-${String(todayDate.day).padStart(2, '0')}`;
    const targetStatus: OfficialDocumentLifecycleStatus = submitImmediately ? 'menunggu_persetujuan_super_admin' : 'draft';

    // Clone clean draft PDF or regenerate template PDF WITHOUT carrying over the revoked number or final signature
    let draftBuffer: Buffer | null = null;
    let draftOrigName = `reissue-${newVerificationId}.pdf`;
    if (oldRow.active_file_id) {
      const loadedActive = loadStoredFileBuffer(db, String(oldRow.active_file_id));
      if (loadedActive && !oldRow.final_file_id) {
        draftBuffer = loadedActive.buffer;
        draftOrigName = `reissue-${path.basename(String(oldRow.active_file_name || draftOrigName))}`;
      }
    }
    if (!draftBuffer) {
      const lh = oldRow.letterhead_id ? loadLetterheadConfigById(db, String(oldRow.letterhead_id)) : loadDefaultLetterheadConfig(db);
      const bodyText =
        String(oldRow.description || '').trim() ||
        `${nextTitle}\n\nPenerbitan ulang resmi atas dokumen sebelumnya (${String(oldRow.document_number || oldRow.verification_id)})${note ? `.\nCatatan penerbitan ulang: ${note}` : '.'}`;
      draftBuffer = await generateOfficialTemplatePdf({
        documentKind: kind,
        title: nextTitle,
        documentNumber: null,
        verificationId: newVerificationId,
        subject: String(oldRow.subject || ''),
        recipientName: String(oldRow.recipient_name || ''),
        unitOrRegion: String(oldRow.unit_or_region || 'Nasional'),
        batchCode: String(oldRow.batch_code || ''),
        issuedDate,
        expiresAt: null,
        signerName: String(oldRow.signer_name || ''),
        signerTitle: String(oldRow.signer_title || ''),
        bodyText,
        footerText: getOfficialDocFooterText(db),
        orientation: def?.defaultOrientation || 'portrait',
        db,
        letterhead: lh,
        watermarkEnabled: Number(oldRow.watermark_enabled ?? 1) === 1,
      });
    }

    const savedPdf = savePrivatePdfBuffer(db, {
      buffer: draftBuffer,
      originalName: draftOrigName,
      mimeType: 'application/pdf',
      moduleName: 'dokumen_resmi',
      uploadedBy: user.id,
      prefix: 'reissue',
    });

    const insp = await inspectUploadedPdf(draftBuffer, {
      documentKind: kind,
      expectedNumber: null,
      expectedOrientation: def?.defaultOrientation,
      hasCollision: false,
    });

    db.exec('BEGIN IMMEDIATE;');
    try {
      db.prepare(
        `INSERT INTO official_documents (
          id, verification_id, document_number, legacy_document_id, document_kind, type_code, activity_code,
          title, subject, description, issued_date, expires_at, issuer_user_id, issuer_name,
          signer_user_id, signer_name, signer_title, unit_or_region, province_code, recipient_name, recipient_personnel_id,
          batch_code, template_id, template_version, status, current_version,
          active_file_id, active_file_name, active_file_sha256,
          signature_trust_level, stamp_mode, signature_placement_json,
          inspection_status, inspection_report_json, public_preview_allowed, private_scope,
          classification, document_origin, file_kind, watermark_enabled, letterhead_id, extra_payload_json,
          owner_user_id, submitted_at, reissued_from_id, reissued_from_number, created_at, updated_at
        ) VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, 'pdf', ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        newDocId,
        newVerificationId,
        oldRow.legacy_document_id ? String(oldRow.legacy_document_id) : null,
        kind,
        String(oldRow.type_code || def?.defaultLetterCode || 'INT'),
        oldRow.activity_code ? String(oldRow.activity_code) : null,
        nextTitle,
        String(oldRow.subject || ''),
        String(oldRow.description || ''),
        issuedDate,
        user.id,
        user.fullName,
        oldRow.signer_user_id ? String(oldRow.signer_user_id) : null,
        String(oldRow.signer_name || ''),
        String(oldRow.signer_title || ''),
        String(oldRow.unit_or_region || 'Nasional'),
        oldRow.province_code ? String(oldRow.province_code) : null,
        String(oldRow.recipient_name || ''),
        oldRow.recipient_personnel_id ? String(oldRow.recipient_personnel_id) : null,
        String(oldRow.batch_code || ''),
        oldRow.template_id ? String(oldRow.template_id) : null,
        oldRow.template_version ? Number(oldRow.template_version) : null,
        targetStatus,
        savedPdf.fileId,
        draftOrigName,
        savedPdf.fileSha256,
        String(oldRow.signature_trust_level || 'satu_dpbi_internal_tte'),
        String(oldRow.stamp_mode || 'qr_and_tte'),
        String(oldRow.signature_placement_json || JSON.stringify(DEFAULT_SIGNATURE_PLACEMENT_PORTRAIT)),
        insp.status,
        JSON.stringify(insp),
        String(oldRow.private_scope || 'organisasi'),
        String(oldRow.classification || 'internal'),
        String(oldRow.document_origin || 'internal'),
        Number(oldRow.watermark_enabled ?? 1),
        oldRow.letterhead_id ? String(oldRow.letterhead_id) : null,
        String(oldRow.extra_payload_json || '{}'),
        oldRow.owner_user_id ? String(oldRow.owner_user_id) : null,
        submitImmediately ? now : null,
        oldDocId,
        oldRow.document_number ? String(oldRow.document_number) : String(oldRow.verification_id),
        now,
        now
      );

      db.prepare(
        `INSERT INTO document_versions (
          id, document_id, version_number, file_id, file_name, file_sha256, is_signed_final,
          inspection_status, inspection_report_json, change_note, uploaded_by_id, uploaded_by_name, created_at
        ) VALUES (?, ?, 1, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?)`
      ).run(
        crypto.randomUUID(),
        newDocId,
        savedPdf.fileId,
        draftOrigName,
        savedPdf.fileSha256,
        insp.status,
        JSON.stringify(insp),
        `Penerbitan ulang dari ${String(oldRow.document_number || oldRow.verification_id)}${note ? `: ${note}` : ''}`,
        user.id,
        user.fullName,
        now
      );

      db.prepare(
        `INSERT INTO document_verifications (
          id, document_id, verification_id, document_number, verify_url, final_pdf_sha256, is_public_active, check_count, created_at, updated_at
        ) VALUES (?, ?, ?, NULL, ?, NULL, 0, 0, ?, ?)`
      ).run(crypto.randomUUID(), newDocId, newVerificationId, buildVerificationUrl(newVerificationId), now, now);

      if (submitImmediately) {
        db.prepare(
          `INSERT INTO document_submissions (id, document_id, version_number, submitted_by_id, submitted_by_name, submitted_by_role, submission_note, status, created_at)
           VALUES (?, ?, 1, ?, ?, ?, ?, 'menunggu', ?)`
        ).run(
          crypto.randomUUID(),
          newDocId,
          user.id,
          user.fullName,
          user.role,
          note || `Penerbitan ulang dari ${String(oldRow.document_number || oldRow.verification_id)}`,
          now
        );
      }

      db.prepare(
        `UPDATE official_documents
         SET replaced_by_id = ?, replaced_by_verification_id = ?, updated_at = ?
         WHERE id = ?`
      ).run(newDocId, newVerificationId, now, oldDocId);

      writeDocumentAudit(db, {
        documentId: newDocId,
        action: submitImmediately ? 'SUBMIT_FOR_SUPER_ADMIN_APPROVAL' : 'CREATE_DOCUMENT_DRAFT',
        fromStatus: null,
        toStatus: targetStatus,
        versionNumber: 1,
        actorId: user.id,
        actorName: user.fullName,
        actorRole: user.role,
        note: `Penerbitan ulang dari ${String(oldRow.document_number || oldRow.verification_id)}${note ? ` · ${note}` : ''}`,
        metadata: { reissuedFromId: oldDocId, reissuedFromNumber: oldRow.document_number },
      });

      writeDocumentAudit(db, {
        documentId: oldDocId,
        action: 'REISSUE_DOCUMENT_CREATED',
        fromStatus: oldStatus,
        toStatus: oldStatus,
        actorId: user.id,
        actorName: user.fullName,
        actorRole: user.role,
        note: `Draf penerbitan ulang dibuat (${newVerificationId})${note ? ` · ${note}` : ''}`,
        metadata: { replacementDocumentId: newDocId, replacementVerificationId: newVerificationId },
      });

      writeAuditLog(
        db,
        user,
        'REISSUE_OFFICIAL_DOCUMENT',
        'official_document',
        String(oldRow.verification_id),
        'berhasil',
        `New=${newVerificationId}`
      );

      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      res.status(500).json({ error: err instanceof Error ? err.message : 'Gagal membuat dokumen penerbitan ulang.', code: 500 });
      return;
    }

    const createdDoc = db.prepare('SELECT * FROM official_documents WHERE id = ?').get(newDocId) as Record<string, unknown>;
    res.status(201).json({
      ok: true,
      document: mapOfficialDocRow(createdDoc, user, db),
    });
  });

  // Ubah Dokumen yang Telah Dipublikasi (Khusus Super Admin; menjaga nomor resmi & ID verifikasi tetap imutabel)
  app.patch(
    '/api/doc-center/documents/:id/edit-published',
    requireAuth,
    pdfUpload.single('file'),
    async (req: AuthenticatedRequest, res: Response) => {
      const user = req.authUser!;
      if (user.role !== 'super_admin') {
        res.status(403).json({
          error: 'Hanya Super Admin yang berwenang mengubah dokumen resmi yang telah dipublikasi.',
          code: 403,
        });
        return;
      }

      const db = getDb();
      const docId = String(req.params.id || '').trim();
      const row = db
        .prepare('SELECT * FROM official_documents WHERE id = ? AND deleted_at IS NULL LIMIT 1')
        .get(docId) as Record<string, unknown> | undefined;

      if (!row) {
        res.status(404).json({ error: 'Dokumen resmi tidak ditemukan.', code: 404 });
        return;
      }

      const currentStatus = String(row.status || '');
      if (currentStatus === 'dicabut') {
        res.status(409).json({
          error: 'Dokumen yang telah dicabut tidak dapat diubah. Gunakan fitur Penerbitan Ulang untuk membuat dokumen pengganti.',
          code: 409,
        });
        return;
      }
      if (currentStatus !== 'diterbitkan') {
        res.status(409).json({
          error: `Dokumen berstatus '${currentStatus}' belum dipublikasi; silakan edit sebagai draf.`,
          code: 409,
        });
        return;
      }

      const rawBody = req.body?.payloadJson
        ? parseJsonSafe<Record<string, unknown>>(String(req.body.payloadJson), {})
        : ((req.body ?? {}) as Record<string, unknown>);

      const editReason = String(rawBody.editReason || req.body?.editReason || '').trim();
      if (editReason.length < 5) {
        res.status(422).json({
          error: 'Alasan perubahan dokumen terpublikasi wajib diisi minimal 5 karakter untuk pencatatan audit.',
          code: 422,
        });
        return;
      }

      const kind = String(row.document_kind) as OfficialDocumentKind;
      const def = findOfficialDocumentType(db, kind);
      const verificationId = String(row.verification_id);
      const documentNumber = row.document_number ? String(row.document_number) : null;
      const nowIso = new Date().toISOString();

      const nextTitle =
        rawBody.title !== undefined ? String(rawBody.title).trim() : String(row.title || '');
      if (nextTitle.length < 3) {
        res.status(422).json({ error: 'Judul dokumen minimal 3 karakter.', code: 422 });
        return;
      }

      const nextSubject =
        rawBody.subject !== undefined ? String(rawBody.subject).trim() : String(row.subject || '');
      const nextDescription =
        rawBody.description !== undefined
          ? String(rawBody.description).trim()
          : String(row.description || '');
      const nextRecipientName =
        rawBody.recipientName !== undefined
          ? String(rawBody.recipientName).trim()
          : String(row.recipient_name || '');
      const nextUnitOrRegion =
        rawBody.unitOrRegion !== undefined
          ? String(rawBody.unitOrRegion).trim()
          : String(row.unit_or_region || 'Nasional');
      const nextProvinceCode =
        rawBody.provinceCode !== undefined
          ? (String(rawBody.provinceCode || '').trim() || null)
          : (row.province_code ? String(row.province_code) : null);
      const nextBatchCode =
        rawBody.batchCode !== undefined
          ? String(rawBody.batchCode).trim()
          : String(row.batch_code || '');
      const nextIssuedDate =
        rawBody.issuedDate !== undefined
          ? String(rawBody.issuedDate).trim()
          : String(row.issued_date || nowIso.slice(0, 10));
      const nextExpiresAt =
        rawBody.expiresAt !== undefined
          ? (String(rawBody.expiresAt || '').trim() || null)
          : (row.expires_at ? String(row.expires_at) : null);
      const nextClassification =
        rawBody.classification !== undefined &&
        ['publik', 'internal', 'terbatas', 'rahasia'].includes(String(rawBody.classification))
          ? String(rawBody.classification)
          : String(row.classification || 'internal');
      const nextPublicPreviewAllowed =
        rawBody.publicPreviewAllowed !== undefined
          ? rawBody.publicPreviewAllowed === true || rawBody.publicPreviewAllowed === 'true' || rawBody.publicPreviewAllowed === 1
          : Number(row.public_preview_allowed ?? 1) === 1;
      const nextIsPublicPortal =
        rawBody.isPublicPortal !== undefined
          ? rawBody.isPublicPortal === true || rawBody.isPublicPortal === 'true' || rawBody.isPublicPortal === 1
          : Number(row.is_public_portal || 0) === 1;
      const nextPublicCategory =
        rawBody.publicCategory !== undefined
          ? (String(rawBody.publicCategory || '').trim() || null)
          : (row.public_category ? String(row.public_category) : null);
      const nextSopVersion =
        rawBody.sopVersion !== undefined
          ? (String(rawBody.sopVersion || '').trim() || null)
          : (row.sop_version ? String(row.sop_version) : null);
      const nextEffectiveDate =
        rawBody.effectiveDate !== undefined
          ? (String(rawBody.effectiveDate || '').trim() || null)
          : (row.effective_date ? String(row.effective_date) : null);
      const nextWatermarkEnabled =
        rawBody.watermarkEnabled !== undefined
          ? rawBody.watermarkEnabled === true || rawBody.watermarkEnabled === 'true' || rawBody.watermarkEnabled === 1
          : Number(row.watermark_enabled ?? 1) === 1;
      const nextSignerName =
        rawBody.signerName !== undefined
          ? String(rawBody.signerName).trim() || String(row.signer_name || user.fullName)
          : String(row.signer_name || user.fullName);
      const nextSignerTitle =
        rawBody.signerTitle !== undefined
          ? String(rawBody.signerTitle).trim() || String(row.signer_title || 'Super Admin SATU DPBI')
          : String(row.signer_title || 'Super Admin SATU DPBI');
      const nextLetterheadId =
        rawBody.letterheadId !== undefined
          ? (String(rawBody.letterheadId || '').trim() || null)
          : (row.letterhead_id ? String(row.letterhead_id) : null);
      const rawStamp =
        rawBody.stampMode !== undefined ? String(rawBody.stampMode) : String(row.stamp_mode || 'qr_and_tte');
      const nextStampMode: StampMode = ['qr_and_tte', 'qr_with_caption', 'qr_only'].includes(rawStamp)
        ? (rawStamp as StampMode)
        : 'qr_and_tte';

      const prevExtra = parseJsonSafe<Record<string, unknown>>(row.extra_payload_json, {});
      const incomingExtra =
        rawBody.beritaAcaraData && typeof rawBody.beritaAcaraData === 'object'
          ? (rawBody.beritaAcaraData as Record<string, unknown>)
          : null;
      const nextExtra = incomingExtra ? { ...prevExtra, ...incomingExtra } : prevExtra;

      const savedPlacement = parseJsonSafe<SignaturePlacementConfig>(
        row.signature_placement_json,
        def?.defaultOrientation === 'landscape'
          ? DEFAULT_SIGNATURE_PLACEMENT_LANDSCAPE
          : DEFAULT_SIGNATURE_PLACEMENT_PORTRAIT
      );
      const mergedPlacement: SignaturePlacementConfig = {
        ...savedPlacement,
        stampMode: nextStampMode,
      };

      let nextActiveFileId = row.active_file_id ? String(row.active_file_id) : null;
      let nextActiveFileName = row.active_file_name ? String(row.active_file_name) : null;
      let nextActiveFileSha256 = row.active_file_sha256 ? String(row.active_file_sha256) : null;

      const officialFooterText = getOfficialDocFooterText(db);
      let basePdfBuffer: Buffer;

      if (req.file) {
        if (req.file.buffer.subarray(0, 5).toString('ascii') !== '%PDF-') {
          res.status(422).json({ error: 'Berkas pengganti harus berupa dokumen PDF yang valid (%PDF-).', code: 422 });
          return;
        }
        const uploadedInsp = await inspectUploadedPdf(req.file.buffer, {
          documentKind: kind,
          expectedNumber: documentNumber,
          expectedOrientation: def?.defaultOrientation,
          hasCollision: false,
        });
        if (!uploadedInsp.validFile) {
          res.status(422).json({
            error: uploadedInsp.warnings[0] || 'Berkas PDF pengganti korup atau terenkripsi.',
            code: 422,
          });
          return;
        }
        const savedSrc = savePrivatePdfBuffer(db, {
          buffer: req.file.buffer,
          originalName: path.basename(req.file.originalname || `revisi-${verificationId}.pdf`),
          mimeType: 'application/pdf',
          moduleName: 'dokumen_resmi',
          uploadedBy: user.id,
          prefix: 'edit-src',
        });
        nextActiveFileId = savedSrc.fileId;
        nextActiveFileName = path.basename(req.file.originalname || `revisi-${verificationId}.pdf`);
        nextActiveFileSha256 = savedSrc.fileSha256;
        basePdfBuffer = req.file.buffer;
      } else {
        const isTemplateGenerated =
          !row.active_file_id || String(row.active_file_name || '').startsWith('generated-');
        if (isTemplateGenerated) {
          const tplRow = row.template_id
            ? (db
                .prepare('SELECT * FROM document_templates WHERE id = ?')
                .get(String(row.template_id)) as Record<string, unknown> | undefined)
            : undefined;
          const matchedLh = loadLetterheadConfigById(db, nextLetterheadId, nextProvinceCode);
          const bodyForPdf =
            kind === 'berita_acara' && Object.keys(nextExtra).length > 0
              ? formatBeritaAcaraBodyText({
                  ...nextExtra,
                  description: nextDescription,
                }) || nextDescription
              : nextDescription ||
                `Dokumen resmi "${nextTitle}" telah diperbarui secara resmi melalui SATU DPBI.`;
          basePdfBuffer = await generateOfficialTemplatePdf({
            documentKind: kind,
            title: nextTitle,
            documentNumber,
            verificationId,
            subject: nextSubject,
            recipientName: nextRecipientName,
            unitOrRegion: nextUnitOrRegion,
            batchCode: nextBatchCode,
            issuedDate: nextIssuedDate,
            expiresAt: nextExpiresAt,
            signerName: nextSignerName,
            signerTitle: nextSignerTitle,
            bodyText: bodyForPdf,
            letterheadTitle: tplRow?.letterhead_title ? String(tplRow.letterhead_title) : undefined,
            footerText: officialFooterText,
            orientation:
              (tplRow?.orientation as 'portrait' | 'landscape' | undefined) ||
              def?.defaultOrientation ||
              'portrait',
            db,
            letterhead: matchedLh,
            watermarkEnabled: nextWatermarkEnabled,
          });
          const genName = `generated-${verificationId}-v${Number(row.current_version || 1) + 1}.pdf`;
          const savedGen = savePrivatePdfBuffer(db, {
            buffer: basePdfBuffer,
            originalName: genName,
            mimeType: 'application/pdf',
            moduleName: 'dokumen_resmi',
            uploadedBy: user.id,
            prefix: 'edit-gen',
          });
          nextActiveFileId = savedGen.fileId;
          nextActiveFileName = genName;
          nextActiveFileSha256 = savedGen.fileSha256;
        } else {
          // Load original unsigned draft PDF (never the already-stamped final_file_id if distinct)
          const loadedSrc = loadStoredFileBuffer(db, String(row.active_file_id));
          if (!loadedSrc) {
            res.status(404).json({
              error: 'Berkas PDF sumber asli tidak ditemukan; unggah PDF pengganti untuk memperbarui dokumen ini.',
              code: 404,
            });
            return;
          }
          basePdfBuffer = loadedSrc.buffer;
        }
      }

      const trustLevel: SignatureTrustLevel =
        String(row.signature_trust_level || '') === 'internal_approval'
          ? 'internal_approval'
          : 'satu_dpbi_internal_tte';
      const tteProvider = new InternalSatuDpbiSignatureProvider();
      const signed = await tteProvider.signDocumentPdf(basePdfBuffer, {
        documentNumber: documentNumber || verificationId,
        verificationId,
        signerName: nextSignerName,
        signerTitle: nextSignerTitle,
        trustLevel,
        signedAtIso: nowIso,
        placement: mergedPlacement,
        stampMode: nextStampMode,
        stampFooterIfMissing: true,
        footerText: officialFooterText,
      });

      const nextVer = Number(row.current_version || 1) + 1;
      const finalFileName = `${(documentNumber || verificationId).replace(/[^a-zA-Z0-9._-]+/g, '_')}-${verificationId}-v${nextVer}.pdf`;
      const savedFinal = savePrivatePdfBuffer(db, {
        buffer: signed.signedPdfBuffer,
        originalName: finalFileName,
        mimeType: 'application/pdf',
        moduleName: 'dokumen_resmi',
        uploadedBy: user.id,
        prefix: 'final',
      });
      const finalInsp = await inspectUploadedPdf(signed.signedPdfBuffer, {
        documentKind: kind,
        expectedNumber: documentNumber,
        expectedOrientation: def?.defaultOrientation,
        hasCollision: false,
      });

      const beforeSnapshot = {
        title: String(row.title || ''),
        subject: String(row.subject || ''),
        description: String(row.description || ''),
        recipientName: String(row.recipient_name || ''),
        unitOrRegion: String(row.unit_or_region || ''),
        issuedDate: String(row.issued_date || ''),
        expiresAt: row.expires_at ? String(row.expires_at) : null,
        classification: String(row.classification || 'internal'),
        publicPreviewAllowed: Number(row.public_preview_allowed ?? 1) === 1,
        watermarkEnabled: Number(row.watermark_enabled ?? 1) === 1,
        signerName: String(row.signer_name || ''),
        signerTitle: String(row.signer_title || ''),
        stampMode: String(row.stamp_mode || 'qr_and_tte'),
        version: Number(row.current_version || 1),
        finalPdfSha256: row.final_pdf_sha256 ? String(row.final_pdf_sha256) : null,
      };
      const afterSnapshot = {
        title: nextTitle,
        subject: nextSubject,
        description: nextDescription,
        recipientName: nextRecipientName,
        unitOrRegion: nextUnitOrRegion,
        issuedDate: nextIssuedDate,
        expiresAt: nextExpiresAt,
        classification: nextClassification,
        publicPreviewAllowed: nextPublicPreviewAllowed,
        watermarkEnabled: nextWatermarkEnabled,
        signerName: nextSignerName,
        signerTitle: nextSignerTitle,
        stampMode: nextStampMode,
        version: nextVer,
        finalPdfSha256: signed.documentHashSha256,
        replacedPdfUpload: Boolean(req.file),
      };
      const changedFields = Object.keys(beforeSnapshot).filter(
        (k) =>
          JSON.stringify((beforeSnapshot as Record<string, unknown>)[k]) !==
          JSON.stringify((afterSnapshot as Record<string, unknown>)[k])
      );

      db.exec('BEGIN IMMEDIATE;');
      try {
        db.prepare(
          `UPDATE official_documents
           SET title = ?, subject = ?, description = ?, recipient_name = ?, unit_or_region = ?, province_code = ?,
               batch_code = ?, issued_date = ?, expires_at = ?, classification = ?, public_preview_allowed = ?,
               is_public_portal = ?, public_category = ?, sop_version = ?, effective_date = ?, watermark_enabled = ?,
               signer_name = ?, signer_title = ?, letterhead_id = ?, stamp_mode = ?, signature_placement_json = ?,
               extra_payload_json = ?, current_version = ?,
               active_file_id = ?, active_file_name = ?, active_file_sha256 = ?,
               final_file_id = ?, final_file_name = ?, final_pdf_sha256 = ?,
               inspection_status = ?, inspection_report_json = ?, signed_at = ?, updated_at = ?
           WHERE id = ?`
        ).run(
          nextTitle,
          nextSubject,
          nextDescription,
          nextRecipientName,
          nextUnitOrRegion,
          nextProvinceCode,
          nextBatchCode,
          nextIssuedDate,
          nextExpiresAt,
          nextClassification,
          nextPublicPreviewAllowed ? 1 : 0,
          nextIsPublicPortal ? 1 : 0,
          nextPublicCategory,
          nextSopVersion,
          nextEffectiveDate,
          nextWatermarkEnabled ? 1 : 0,
          nextSignerName,
          nextSignerTitle,
          nextLetterheadId,
          nextStampMode,
          JSON.stringify(mergedPlacement),
          JSON.stringify(nextExtra),
          nextVer,
          nextActiveFileId,
          nextActiveFileName,
          nextActiveFileSha256,
          savedFinal.fileId,
          finalFileName,
          signed.documentHashSha256,
          finalInsp.status,
          JSON.stringify(finalInsp),
          nowIso,
          nowIso,
          docId
        );

        db.prepare(
          `INSERT INTO document_versions (
            id, document_id, version_number, file_id, file_name, file_sha256, is_signed_final,
            inspection_status, inspection_report_json, change_note, uploaded_by_id, uploaded_by_name, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?)`
        ).run(
          crypto.randomUUID(),
          docId,
          nextVer,
          savedFinal.fileId,
          finalFileName,
          signed.documentHashSha256,
          finalInsp.status,
          JSON.stringify(finalInsp),
          `Pembaruan dokumen terbit (v${nextVer}): ${editReason}`,
          user.id,
          user.fullName,
          nowIso
        );

        db.prepare(
          `INSERT INTO document_signatures (
            id, document_id, version_number, signer_user_id, signer_name, signer_title, trust_level,
            provider_code, provider_ref, placement_json, document_hash_sha256, reauth_verified, signed_at, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`
        ).run(
          crypto.randomUUID(),
          docId,
          nextVer,
          user.id,
          nextSignerName,
          nextSignerTitle,
          trustLevel,
          tteProvider.providerCode,
          signed.providerRef,
          JSON.stringify(mergedPlacement),
          signed.documentHashSha256,
          nowIso,
          nowIso
        );

        db.prepare(
          `UPDATE document_verifications
           SET final_pdf_sha256 = ?, is_public_active = ?, updated_at = ?
           WHERE document_id = ?`
        ).run(signed.documentHashSha256, nextPublicPreviewAllowed ? 1 : 0, nowIso, docId);

        try {
          db.prepare(
            `UPDATE documents
             SET title = ?, file_id = ?, file_name = ?, version = ?, access_level = ?
             WHERE id = ?`
          ).run(
            nextTitle,
            savedFinal.fileId,
            finalFileName,
            `${nextVer}.0`,
            nextClassification === 'publik' ? 'publik' : 'internal_semua',
            `leg-${docId}`
          );
        } catch {
          // non-fatal legacy mirror
        }

        writeDocumentAudit(db, {
          documentId: docId,
          action: 'EDIT_PUBLISHED_DOCUMENT',
          fromStatus: 'diterbitkan',
          toStatus: 'diterbitkan',
          versionNumber: nextVer,
          actorId: user.id,
          actorName: user.fullName,
          actorRole: user.role,
          note: `${documentNumber || verificationId} | ${editReason}`,
          metadata: {
            reason: editReason,
            changedFields,
            before: beforeSnapshot,
            after: afterSnapshot,
          },
        });

        writeAuditLog(
          db,
          user,
          'EDIT_PUBLISHED_OFFICIAL_DOCUMENT',
          'official_documents',
          verificationId,
          'berhasil',
          editReason,
          {
            before: beforeSnapshot,
            after: afterSnapshot,
            reason: editReason,
            riskLevel: 'high',
          }
        );

        db.exec('COMMIT;');
      } catch (err) {
        try {
          db.exec('ROLLBACK;');
        } catch {
          // ignore
        }
        throw err;
      }

      if (String(row.issuer_user_id) !== user.id) {
        createNotificationIdempotent(db, {
          userId: String(row.issuer_user_id),
          title: 'Dokumen Resmi Terbit Diperbarui',
          message: `Super Admin (${user.fullName}) memperbarui "${nextTitle}" (${documentNumber || verificationId}) menjadi versi v${nextVer}. Alasan: ${editReason}`,
          category: 'dokumen',
          targetPath: '/pusat-dokumen',
          eventKey: `doc-edited:${docId}:v${nextVer}`,
        });
      }

      dispatchAutomationEvent(
        db,
        'official_doc.updated',
        docId,
        {
          documentId: docId,
          documentNumber,
          verificationId,
          version: nextVer,
          title: nextTitle,
          reason: editReason,
          sha256: signed.documentHashSha256,
          actorName: user.fullName,
        },
        `doc-edit:${docId}:v${nextVer}`
      );

      const updatedRow = db
        .prepare('SELECT * FROM official_documents WHERE id = ?')
        .get(docId) as Record<string, unknown>;

      res.json({
        ok: true,
        document: mapOfficialDocRow(updatedRow, user, db),
        versionNumber: nextVer,
        finalPdfSha256: signed.documentHashSha256,
        changedFields,
      });
    }
  );

  app.get('/api/doc-center/documents/:id/audit', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const docId = String(req.params.id);
    const row = db.prepare('SELECT * FROM official_documents WHERE id = ?').get(docId) as Record<string, unknown> | undefined;
    if (!row || !canUserAccessOfficialDoc(user, row)) {
      res.status(404).json({ error: 'Dokumen tidak ditemukan atau akses ditolak.', code: 404 });
      return;
    }
    const logs = db
      .prepare('SELECT * FROM document_audit_logs WHERE document_id = ? ORDER BY created_at DESC')
      .all(docId);
    res.json({ logs });
  });

  // Document Supporting Attachments (PDF, DOCX, PNG/JPG/WEBP, XLSX/CSV)
  app.post('/api/doc-center/documents/:id/attachments', requireAuth, pdfUpload.single('file'), (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const docId = String(req.params.id);
    const row = db.prepare('SELECT * FROM official_documents WHERE id = ?').get(docId) as Record<string, unknown> | undefined;
    if (!row) {
      res.status(404).json({ error: 'Dokumen tidak ditemukan.', code: 404 });
      return;
    }
    if (!canUserEditOfficialDoc(user, row) && !canUserApproveOfficialDoc(user, row)) {
      res.status(403).json({ error: 'Anda tidak berwenang menambahkan lampiran pada dokumen ini.', code: 403 });
      return;
    }
    if (['diterbitkan', 'dicabut'].includes(String(row.status))) {
      res.status(409).json({ error: 'Lampiran tidak dapat diubah setelah dokumen diterbitkan atau dicabut.', code: 409 });
      return;
    }
    if (!req.file || req.file.buffer.length < 8) {
      res.status(400).json({ error: 'Pilih berkas lampiran yang valid.', code: 400 });
      return;
    }
    const buf = req.file.buffer;
    const orig = path.basename(req.file.originalname || 'lampiran');
    const ext = path.extname(orig).toLowerCase();
    const allowedExt = new Set(['.pdf', '.docx', '.png', '.jpg', '.jpeg', '.webp', '.xlsx', '.csv']);
    if (!allowedExt.has(ext)) {
      res.status(422).json({ error: 'Format lampiran harus PDF, DOCX, PNG, JPG, WEBP, XLSX, atau CSV.', code: 422 });
      return;
    }
    const isPdfMag = buf.subarray(0, 5).toString('ascii') === '%PDF-';
    const isZipMag = buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04;
    const isPngMag = buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
    const isJpgMag = buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
    const isWebpMag = buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP';
    const magicOk =
      (ext === '.pdf' && isPdfMag) ||
      ((ext === '.docx' || ext === '.xlsx') && isZipMag) ||
      (ext === '.png' && isPngMag) ||
      ((ext === '.jpg' || ext === '.jpeg') && isJpgMag) ||
      (ext === '.webp' && isWebpMag) ||
      (ext === '.csv' && !buf.includes(0));
    if (!magicOk) {
      res.status(422).json({ error: 'Isi berkas lampiran tidak cocok dengan ekstensi yang diunggah.', code: 422 });
      return;
    }

    const mimeByExt: Record<string, string> = {
      '.pdf': 'application/pdf',
      '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      '.png': 'image/png',
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.webp': 'image/webp',
      '.csv': 'text/csv; charset=utf-8',
    };
    const mimeType = mimeByExt[ext] || 'application/octet-stream';
    const saved = savePrivatePdfBuffer(db, {
      buffer: buf,
      originalName: orig,
      mimeType,
      moduleName: 'dokumen_resmi',
      uploadedBy: user.id,
      prefix: 'att',
    });
    const attId = crypto.randomUUID();
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO document_attachments (id, document_id, file_id, file_name, mime_type, size_bytes, uploaded_by_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(attId, docId, saved.fileId, orig, mimeType, saved.sizeBytes, user.id, now);

    writeDocumentAudit(db, {
      documentId: docId,
      action: 'ADD_DOCUMENT_ATTACHMENT',
      actorId: user.id,
      actorName: user.fullName,
      actorRole: user.role,
      note: `Lampiran: ${orig}`,
    });

    res.status(201).json({
      ok: true,
      attachment: {
        id: attId,
        fileId: saved.fileId,
        fileName: orig,
        mimeType,
        sizeBytes: saved.sizeBytes,
        createdAt: now,
      },
    });
  });

  app.get('/api/doc-center/attachments/:attachmentId/download', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const attId = String(req.params.attachmentId);
    const att = db.prepare('SELECT * FROM document_attachments WHERE id = ? LIMIT 1').get(attId) as
      | Record<string, unknown>
      | undefined;
    if (!att) {
      res.status(404).json({ error: 'Lampiran dokumen tidak ditemukan.', code: 404 });
      return;
    }
    const docRow = db.prepare('SELECT * FROM official_documents WHERE id = ? LIMIT 1').get(String(att.document_id)) as
      | Record<string, unknown>
      | undefined;
    if (!docRow || !canUserAccessOfficialDoc(user, docRow)) {
      res.status(403).json({ error: 'Anda tidak memiliki izin mengunduh lampiran dokumen ini.', code: 403 });
      return;
    }
    const loaded = loadStoredFileBuffer(db, String(att.file_id));
    if (!loaded) {
      res.status(404).json({ error: 'Berkas lampiran tidak ditemukan di penyimpanan privat.', code: 404 });
      return;
    }
    res.setHeader('Content-Type', String(att.mime_type || 'application/octet-stream'));
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${path.basename(String(att.file_name || 'lampiran')).replace(/"/g, '')}"`
    );
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(loaded.buffer);
  });

  app.delete('/api/doc-center/documents/:id/attachments/:attachmentId', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const docId = String(req.params.id);
    const attId = String(req.params.attachmentId);
    const row = db.prepare('SELECT * FROM official_documents WHERE id = ?').get(docId) as Record<string, unknown> | undefined;
    if (!row) {
      res.status(404).json({ error: 'Dokumen tidak ditemukan.', code: 404 });
      return;
    }
    if (!canUserEditOfficialDoc(user, row)) {
      res.status(403).json({ error: 'Anda tidak berwenang menghapus lampiran ini.', code: 403 });
      return;
    }
    if (['diterbitkan', 'dicabut'].includes(String(row.status))) {
      res.status(409).json({ error: 'Lampiran dokumen terbit tidak dapat dihapus.', code: 409 });
      return;
    }
    const att = db.prepare('SELECT * FROM document_attachments WHERE id = ? AND document_id = ?').get(attId, docId) as
      | { file_name?: string }
      | undefined;
    if (!att) {
      res.status(404).json({ error: 'Lampiran tidak ditemukan.', code: 404 });
      return;
    }
    db.prepare('DELETE FROM document_attachments WHERE id = ? AND document_id = ?').run(attId, docId);
    writeDocumentAudit(db, {
      documentId: docId,
      action: 'DELETE_DOCUMENT_ATTACHMENT',
      actorId: user.id,
      actorName: user.fullName,
      actorRole: user.role,
      note: `Hapus lampiran: ${String(att.file_name || attId)}`,
    });
    res.json({ ok: true });
  });

  // =========================================================================
  // C. GENERATOR SERTIFIKAT MASSAL (.CSV / .XLSX)
  // =========================================================================
  app.post('/api/doc-center/batches/parse', requireAuth, batchUpload.single('file'), async (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!['super_admin', 'wakil_super_admin', 'sekretariat_nasional', 'pengurus_nasional'].includes(user.role)) {
      res.status(403).json({ error: 'Anda tidak memiliki izin mengimpor daftar sertifikat massal.', code: 403 });
      return;
    }
    if (!req.file) {
      res.status(400).json({ error: 'Unggah berkas .csv atau .xlsx terlebih dahulu.', code: 400 });
      return;
    }
    try {
      const parsed = await parseBulkSpreadsheetUpload(req.file.originalname || 'data.csv', req.file.buffer);
      res.json({
        ok: true,
        fileName: req.file.originalname,
        headers: parsed.headers,
        totalRows: parsed.rows.length,
        suggestedMapping: suggestCertColumnMapping(parsed.headers),
        rows: parsed.rows,
      });
    } catch (err) {
      res.status(422).json({ error: err instanceof Error ? err.message : 'Gagal membaca berkas sertifikat.', code: 422 });
    }
  });

  app.get('/api/doc-center/batches', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const rows = db.prepare('SELECT * FROM document_batches ORDER BY created_at DESC LIMIT 60').all() as Record<string, unknown>[];
    const visible = ['super_admin', 'wakil_super_admin', 'penanggung_jawab', 'sekretariat_nasional', 'pengurus_nasional'].includes(
      user.role
    )
      ? rows
      : rows.filter((r) => String(r.created_by_id) === user.id);

    res.json({
      batches: visible.map((b) => ({
        id: String(b.id),
        title: String(b.title),
        documentKind: String(b.document_kind),
        templateId: String(b.template_id),
        certTypeCode: String(b.cert_type_code),
        batchCode: String(b.batch_code),
        year: Number(b.year),
        signerName: String(b.signer_name),
        signerTitle: String(b.signer_title),
        unitOrRegion: String(b.unit_or_region),
        sourceFileName: String(b.source_file_name || ''),
        totalRows: Number(b.total_rows || 0),
        validRows: Number(b.valid_rows || 0),
        duplicateRows: Number(b.duplicate_rows || 0),
        invalidRows: Number(b.invalid_rows || 0),
        issuedCount: Number(b.issued_count || 0),
        failedCount: Number(b.failed_count || 0),
        status: String(b.status),
        zipFileId: b.zip_file_id ? String(b.zip_file_id) : null,
        zipFileName: b.zip_file_name ? String(b.zip_file_name) : null,
        createdByName: String(b.created_by_name),
        approvedByName: b.approved_by_name ? String(b.approved_by_name) : null,
        approvedAt: b.approved_at ? String(b.approved_at) : null,
        createdAt: String(b.created_at),
        updatedAt: String(b.updated_at),
      })),
    });
  });

  app.get('/api/doc-center/batches/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const batchId = String(req.params.id);
    const batch = db.prepare('SELECT * FROM document_batches WHERE id = ?').get(batchId) as Record<string, unknown> | undefined;
    if (!batch) {
      res.status(404).json({ error: 'Batch sertifikat tidak ditemukan.', code: 404 });
      return;
    }
    const isStaff = ['super_admin', 'wakil_super_admin', 'penanggung_jawab', 'sekretariat_nasional', 'pengurus_nasional'].includes(
      user.role
    );
    if (!isStaff && String(batch.created_by_id) !== user.id) {
      res.status(403).json({ error: 'Anda tidak memiliki izin mengakses batch sertifikat ini.', code: 403 });
      return;
    }
    const items = db
      .prepare('SELECT * FROM document_batch_items WHERE batch_id = ? ORDER BY row_index ASC')
      .all(batchId) as Record<string, unknown>[];

    res.json({
      batch,
      items: items.map((i) => ({
        id: String(i.id),
        rowIndex: Number(i.row_index),
        recipientName: String(i.recipient_name),
        certTypeCode: String(i.cert_type_code),
        batchCode: String(i.batch_code),
        year: Number(i.year),
        activityName: String(i.activity_name),
        issuedDate: String(i.issued_date),
        signerTitle: String(i.signer_title),
        notes: String(i.notes || ''),
        status: String(i.status),
        errorMessage: i.error_message ? String(i.error_message) : null,
        assignedDocumentId: i.assigned_document_id ? String(i.assigned_document_id) : null,
        assignedDocumentNumber: i.assigned_document_number ? String(i.assigned_document_number) : null,
        assignedVerificationId: i.assigned_verification_id ? String(i.assigned_verification_id) : null,
      })),
    });
  });

  app.post('/api/doc-center/batches', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!['super_admin', 'wakil_super_admin', 'sekretariat_nasional', 'pengurus_nasional'].includes(user.role)) {
      res.status(403).json({ error: 'Tidak memiliki izin membuat batch sertifikat massal.', code: 403 });
      return;
    }
    const db = getDb();
    const title = String(req.body?.title || '').trim();
    const templateId = String(req.body?.templateId || 'dtpl-sert-pk-v1').trim();
    const certTypeCode = String(req.body?.certTypeCode || 'PK').trim().toUpperCase();
    const batchCode = String(req.body?.batchCode || 'A1').trim().toUpperCase();
    const year = Number(req.body?.year || getJakartaDateParts().year);
    const signerUserId = req.body?.signerUserId ? String(req.body.signerUserId) : null;
    const signerName = String(req.body?.signerName || 'Super Admin SATU DPBI').trim();
    const signerTitle = String(req.body?.signerTitle || 'Ketua Umum DPBI').trim();
    const unitOrRegion = String(req.body?.unitOrRegion || 'Nasional').trim();
    const sourceFileName = String(req.body?.sourceFileName || 'impor-sertifikat.csv').trim();
    const submitImmediately = Boolean(req.body?.submitImmediately);
    const rawRows = Array.isArray(req.body?.rows) ? req.body.rows : [];

    if (!title || rawRows.length === 0) {
      res.status(400).json({ error: 'Judul batch dan daftar baris penerima wajib diisi.', code: 400 });
      return;
    }

    const certTypeRow = db
      .prepare('SELECT code, is_active FROM document_certificate_types WHERE UPPER(code) = ?')
      .get(certTypeCode) as { code: string; is_active: number } | undefined;
    if (!certTypeRow) {
      res.status(422).json({ error: `Kode jenis sertifikat '${certTypeCode}' belum terdaftar.`, code: 422 });
      return;
    }
    if (Number(certTypeRow.is_active) === 0) {
      res.status(422).json({ error: `Kode jenis sertifikat '${certTypeCode}' sedang dinonaktifkan.`, code: 422 });
      return;
    }

    const tpl = db.prepare('SELECT id, version FROM document_templates WHERE id = ?').get(templateId) as
      | { id: string; version: number }
      | undefined;
    if (!tpl) {
      res.status(404).json({ error: 'Templat sertifikat tidak ditemukan.', code: 404 });
      return;
    }

    const validated = validateBulkCertificateRows(
      rawRows.map((r: Record<string, unknown>, idx: number) => ({
        rowIndex: Number(r.rowIndex || idx + 1),
        recipientName: String(r.recipientName || ''),
        certTypeCode: String(r.certTypeCode || certTypeCode),
        batchCode: String(r.batchCode || batchCode),
        year: Number(r.year || year),
        activityName: String(r.activityName || title),
        issuedDate: String(r.issuedDate || new Date().toISOString().slice(0, 10)),
        signerTitle: String(r.signerTitle || signerTitle),
        notes: String(r.notes || ''),
      }))
    );

    if (validated.validRows.length === 0) {
      res.status(422).json({
        error: 'Tidak ada baris penerima sertifikat yang valid setelah validasi nama & duplikasi.',
        validation: validated,
        code: 422,
      });
      return;
    }

    const batchId = crypto.randomUUID();
    const now = new Date().toISOString();
    const initStatus = submitImmediately ? 'menunggu_persetujuan_super_admin' : 'draft';

    db.prepare(
      `INSERT INTO document_batches (
        id, title, document_kind, template_id, template_version, cert_type_code, batch_code, year,
        signer_user_id, signer_name, signer_title, unit_or_region, source_file_name, column_mapping_json,
        total_rows, valid_rows, duplicate_rows, invalid_rows, issued_count, failed_count, status,
        created_by_id, created_by_name, created_at, updated_at
      ) VALUES (?, ?, 'sertifikat', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?, ?, ?)`
    ).run(
      batchId,
      title,
      tpl.id,
      tpl.version,
      certTypeCode,
      batchCode,
      year,
      signerUserId,
      signerName,
      signerTitle,
      unitOrRegion,
      sourceFileName,
      JSON.stringify(req.body?.columnMapping || {}),
      validated.totalRows,
      validated.validRows.length,
      validated.duplicateRows.length,
      validated.invalidRows.length,
      initStatus,
      user.id,
      user.fullName,
      now,
      now
    );

    const itemStmt = db.prepare(
      `INSERT INTO document_batch_items (
        id, batch_id, row_index, idempotency_key, recipient_name, cert_type_code, batch_code, year,
        activity_name, issued_date, signer_title, notes, payload_json, status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'menunggu', ?, ?)`
    );
    for (const r of validated.validRows) {
      itemStmt.run(
        crypto.randomUUID(),
        batchId,
        r.rowIndex,
        `${batchId}:row:${r.rowIndex}`,
        r.recipientName,
        r.certTypeCode,
        r.batchCode,
        r.year,
        r.activityName,
        r.issuedDate,
        r.signerTitle,
        r.notes || '',
        JSON.stringify(r),
        now,
        now
      );
    }

    if (submitImmediately) {
      notifyApproversForDocument(db, batchId, title, user.fullName, 'Batch Sertifikat Massal', null, '/pusat-dokumen');
    }

    writeDocumentAudit(db, {
      batchId,
      action: submitImmediately ? 'CREATE_AND_SUBMIT_CERT_BATCH' : 'CREATE_CERT_BATCH_DRAFT',
      toStatus: initStatus,
      actorId: user.id,
      actorName: user.fullName,
      actorRole: user.role,
      note: `${validated.validRows.length} baris valid (${validated.duplicateRows.length} duplikat, ${validated.invalidRows.length} tidak valid)`,
    });

    res.status(201).json({
      ok: true,
      batchId,
      status: initStatus,
      validation: validated,
    });
  });

  app.post('/api/doc-center/batches/:id/submit', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const batchId = String(req.params.id);
    const batch = db.prepare('SELECT * FROM document_batches WHERE id = ?').get(batchId) as Record<string, unknown> | undefined;
    if (!batch) {
      res.status(404).json({ error: 'Batch tidak ditemukan.', code: 404 });
      return;
    }
    if (String(batch.created_by_id) !== user.id && !['super_admin', 'sekretariat_nasional'].includes(user.role)) {
      res.status(403).json({ error: 'Tidak memiliki izin mengajukan batch sertifikat ini.', code: 403 });
      return;
    }
    if (String(batch.status) !== 'draft') {
      res.status(409).json({ error: 'Batch sudah diajukan atau selesai diproses.', code: 409 });
      return;
    }
    const now = new Date().toISOString();
    db.prepare("UPDATE document_batches SET status = 'menunggu_persetujuan_super_admin', updated_at = ? WHERE id = ?").run(now, batchId);
    notifyApproversForDocument(db, batchId, String(batch.title), user.fullName, 'Batch Sertifikat Massal', null, '/pusat-dokumen');
    writeDocumentAudit(db, {
      batchId,
      action: 'SUBMIT_CERT_BATCH',
      fromStatus: 'draft',
      toStatus: 'menunggu_persetujuan_super_admin',
      actorId: user.id,
      actorName: user.fullName,
      actorRole: user.role,
      note: String(batch.title),
    });
    res.json({ ok: true, status: 'menunggu_persetujuan_super_admin' });
  });

  app.post(
    '/api/doc-center/batches/:id/approve',
    requireAuth,
    idempotencyGuard,
    (req: AuthenticatedRequest, res: Response) => {
      const user = req.authUser!;
      if (user.role !== 'super_admin') {
        res.status(403).json({ error: 'Hanya Super Admin yang dapat menyetujui dan menerbitkan batch sertifikat massal.', code: 403 });
        return;
      }
      const db = getDb();
      const batchId = String(req.params.id);
      const batch = db.prepare('SELECT * FROM document_batches WHERE id = ?').get(batchId) as Record<string, unknown> | undefined;
      if (!batch) {
        res.status(404).json({ error: 'Batch tidak ditemukan.', code: 404 });
        return;
      }
      const st = String(batch.status);
      if (st === 'memproses' || st === 'selesai') {
        res.status(409).json({ error: `Batch berstatus '${st}' tidak dapat disetujui ulang.`, code: 409 });
        return;
      }

      const now = new Date().toISOString();
      const note = String(req.body?.note || 'Disetujui Super Admin untuk penerbitan sertifikat massal').trim().slice(0, 300);
      db.prepare(
        `UPDATE document_batches
         SET status = 'memproses', approved_by_id = ?, approved_by_name = ?, approved_at = ?, decision_note = ?, updated_at = ?
         WHERE id = ?`
      ).run(user.id, user.fullName, now, note, now, batchId);

      writeDocumentAudit(db, {
        batchId,
        action: 'APPROVE_CERT_BATCH_ASYNC',
        fromStatus: st,
        toStatus: 'memproses',
        actorId: user.id,
        actorName: user.fullName,
        actorRole: user.role,
        note,
      });

      const syncMode = Boolean(req.body?.sync);
      if (syncMode) {
        void processCertificateBatchAsync(db, batchId)
          .then((result) => {
            res.status(200).json({ ok: true, status: 'selesai', ...result });
          })
          .catch((err) => {
            res.status(500).json({ error: err instanceof Error ? err.message : 'Gagal memproses batch.', code: 500 });
          });
        return;
      }

      setImmediate(() => {
        void processCertificateBatchAsync(db, batchId).catch(() => {
          // Recorded on batch status
        });
      });

      res.status(202).json({
        ok: true,
        status: 'memproses',
        batchId,
        message: 'Batch sertifikat disetujui dan sedang diterbitkan di latar belakang.',
      });
    }
  );

  app.post('/api/doc-center/batches/:id/retry-failed', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (user.role !== 'super_admin') {
      res.status(403).json({ error: 'Hanya Super Admin yang dapat memproses ulang item sertifikat yang gagal.', code: 403 });
      return;
    }
    const db = getDb();
    const batchId = String(req.params.id);
    const batch = db.prepare('SELECT * FROM document_batches WHERE id = ?').get(batchId) as Record<string, unknown> | undefined;
    if (!batch) {
      res.status(404).json({ error: 'Batch tidak ditemukan.', code: 404 });
      return;
    }
    db.prepare("UPDATE document_batches SET status = 'memproses', updated_at = ? WHERE id = ?").run(new Date().toISOString(), batchId);
    const result = await processCertificateBatchAsync(db, batchId);
    res.json({ ok: true, ...result });
  });

  app.get('/api/doc-center/batches/:id/download-zip', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const batchId = String(req.params.id);
    const batch = db.prepare('SELECT * FROM document_batches WHERE id = ?').get(batchId) as Record<string, unknown> | undefined;
    if (!batch || !batch.zip_file_id) {
      res.status(404).json({ error: 'Arsip ZIP sertifikat batch tidak ditemukan.', code: 404 });
      return;
    }
    const access = canAccessStoredFile(db, user, String(batch.zip_file_id));
    if (!access.allowed) {
      res.status(403).json({ error: 'Anda tidak memiliki izin mengunduh arsip ZIP batch ini.', code: 403 });
      return;
    }
    const loaded = loadStoredFileBuffer(db, String(batch.zip_file_id));
    if (!loaded) {
      res.status(404).json({ error: 'Berkas ZIP tidak ditemukan di penyimpanan aman.', code: 404 });
      return;
    }
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${path.basename(String(batch.zip_file_name || 'sertifikat-dpbi.zip')).replace(/"/g, '')}"`
    );
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(loaded.buffer);
  });

  // Register External Official Document (surat / sertifikat eksternal untuk validasi /verify)
  app.post(
    '/api/doc-center/documents/register-external',
    requireAuth,
    pdfUpload.single('file'),
    async (req: AuthenticatedRequest, res: Response) => {
      const user = req.authUser!;
      if (user.role === 'alumni') {
        res.status(403).json({ error: 'Peran Alumni tidak diizinkan mendaftarkan dokumen eksternal.', code: 403 });
        return;
      }
      const db = getDb();
      const rawBody = req.body?.payloadJson
        ? parseJsonSafe<Record<string, unknown>>(String(req.body.payloadJson), {})
        : (req.body ?? {});

      const title = String(rawBody.title || '').trim();
      const externalNumber = String(rawBody.externalNumber || rawBody.documentNumber || '').trim();
      const documentKind = String(rawBody.documentKind || 'sertifikat') as OfficialDocumentKind;
      const def = DOC_TYPE_MAP.get(documentKind);
      if (!def) {
        res.status(400).json({ error: 'Jenis dokumen tidak dikenali.', code: 400 });
        return;
      }
      if (!title || !externalNumber) {
        res.status(422).json({ error: 'Judul dan nomor dokumen eksternal wajib diisi.', code: 422 });
        return;
      }

      const duplicateNum = db
        .prepare('SELECT id FROM official_documents WHERE UPPER(document_number) = UPPER(?) LIMIT 1')
        .get(externalNumber);
      if (duplicateNum) {
        res.status(409).json({ error: `Nomor dokumen '${externalNumber}' sudah terdaftar di SATU DPBI.`, code: 409 });
        return;
      }

      const issuerName = String(rawBody.issuerName || user.fullName).trim();
      const recipientName = String(rawBody.recipientName || '').trim();
      const issuedDate = String(rawBody.issuedDate || new Date().toISOString().slice(0, 10)).trim();
      const expiresAt = rawBody.expiresAt ? String(rawBody.expiresAt).trim() : null;
      const unitOrRegion = String(rawBody.unitOrRegion || user.provinceName || 'Nasional').trim();
      const description = String(rawBody.description || '').trim();
      const classification = ['publik', 'internal', 'terbatas', 'rahasia'].includes(String(rawBody.classification || ''))
        ? String(rawBody.classification)
        : 'internal';
      const publicPreviewAllowed = rawBody.publicPreviewAllowed !== false && rawBody.publicPreviewAllowed !== 'false';

      const docId = crypto.randomUUID();
      const verificationId = generateVerificationId(documentKind);
      const nowIso = new Date().toISOString();
      const canAutoIssue = ['super_admin', 'wakil_super_admin', 'sekretariat_nasional', 'pengurus_nasional', 'koordinator_wilayah'].includes(
        user.role
      );
      const status: OfficialDocumentLifecycleStatus = canAutoIssue
        ? 'diterbitkan'
        : 'menunggu_persetujuan_super_admin';

      let savedFileId: string | null = null;
      let savedFileName: string | null = null;
      let fileKind = 'metadata';
      let hashSha256: string;

      if (req.file) {
        const insp = inspectFileMagicBytes(req.file.buffer, req.file.mimetype, req.file.originalname, {
          allowRichDocumentMedia: true,
        });
        if (!insp.valid) {
          res.status(422).json({ error: insp.reason || 'Berkas dokumen eksternal tidak lolos validasi keamanan.', code: 422 });
          return;
        }
        const saved = savePrivatePdfBuffer(db, {
          buffer: req.file.buffer,
          originalName: req.file.originalname || `${verificationId}.pdf`,
          mimeType: insp.detectedMime,
          moduleName: 'dokumen_resmi',
          uploadedBy: user.id,
          prefix: 'extdoc',
        });
        savedFileId = saved.fileId;
        savedFileName = req.file.originalname || `${verificationId}.pdf`;
        fileKind = path.extname(savedFileName).replace('.', '').toLowerCase() || 'pdf';
        hashSha256 = saved.fileSha256;
      } else {
        hashSha256 = sha256(
          Buffer.from(
            JSON.stringify({ externalNumber, title, documentKind, issuerName, issuedDate, recipientName }),
            'utf8'
          )
        );
      }

      db.prepare(
        `INSERT INTO official_documents (
          id, verification_id, document_number, document_kind, type_code, title, subject, description,
          issued_date, expires_at, issuer_user_id, issuer_name, signer_name, signer_title,
          unit_or_region, province_code, recipient_name, status, current_version,
          active_file_id, active_file_name, active_file_sha256,
          final_file_id, final_file_name, final_pdf_sha256,
          signature_trust_level, signature_placement_json, inspection_status, inspection_report_json,
          public_preview_allowed, private_scope, classification, document_origin, file_kind, watermark_enabled,
          owner_user_id, approved_by_id, approved_by_name, approved_at, issued_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, 'internal_approval', ?, 'Teregistrasi Eksternal', ?, ?, 'organisasi', ?, 'eksternal', ?, 0, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        docId,
        verificationId,
        externalNumber,
        documentKind,
        def.defaultLetterCode,
        title,
        `Arsip Resmi Eksternal — ${issuerName}`,
        description || `Dokumen eksternal bernomor ${externalNumber} diterbitkan oleh ${issuerName}.`,
        issuedDate,
        expiresAt,
        user.id,
        issuerName,
        issuerName,
        'Penerbit Eksternal / Terverifikasi SATU DPBI',
        unitOrRegion,
        user.provinceCode || null,
        recipientName,
        status,
        savedFileId,
        savedFileName,
        hashSha256,
        canAutoIssue && fileKind === 'pdf' ? savedFileId : null,
        canAutoIssue && fileKind === 'pdf' ? savedFileName : null,
        canAutoIssue ? hashSha256 : null,
        JSON.stringify(DEFAULT_SIGNATURE_PLACEMENT_PORTRAIT),
        JSON.stringify({
          status: 'Teregistrasi Eksternal',
          summary: 'Dokumen eksternal dicatat beserta checksum SHA-256 keaslian.',
        }),
        publicPreviewAllowed ? 1 : 0,
        classification,
        fileKind,
        user.id,
        canAutoIssue ? user.id : null,
        canAutoIssue ? user.fullName : null,
        canAutoIssue ? nowIso : null,
        canAutoIssue ? nowIso : null,
        nowIso,
        nowIso
      );

      db.prepare(
        `INSERT INTO document_verifications (
          id, document_id, verification_id, document_number, verify_url, final_pdf_sha256, is_public_active, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        crypto.randomUUID(),
        docId,
        verificationId,
        externalNumber,
        buildVerificationUrl(verificationId),
        hashSha256,
        canAutoIssue ? 1 : 0,
        nowIso,
        nowIso
      );

      writeDocumentAudit(db, {
        documentId: docId,
        action: 'REGISTER_EXTERNAL_DOCUMENT',
        toStatus: status,
        versionNumber: 1,
        actorId: user.id,
        actorName: user.fullName,
        actorRole: user.role,
        note: `Registrasi dokumen eksternal ${externalNumber} (${issuerName})`,
      });
      writeAuditLog(db, user, 'REGISTER_EXTERNAL_DOCUMENT', 'official_documents', externalNumber, 'berhasil', verificationId);

      res.status(201).json({
        ok: true,
        id: docId,
        verificationId,
        documentNumber: externalNumber,
        status,
        sha256: hashSha256,
        verifyUrl: buildVerificationUrl(verificationId),
      });
    }
  );

  // Version Diff / Compare
  app.get('/api/doc-center/documents/:id/compare', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const docId = String(req.params.id);
    const row = db.prepare('SELECT * FROM official_documents WHERE id = ? OR verification_id = ? LIMIT 1').get(docId, docId) as
      | Record<string, unknown>
      | undefined;
    if (!row || !canUserAccessOfficialDoc(user, row)) {
      res.status(404).json({ error: 'Dokumen tidak ditemukan atau akses ditolak.', code: 404 });
      return;
    }
    const versions = db
      .prepare('SELECT * FROM document_versions WHERE document_id = ? ORDER BY version_number ASC')
      .all(String(row.id)) as Record<string, unknown>[];
    const v1Num = Number(req.query.v1 || Math.max(1, versions.length - 1));
    const v2Num = Number(req.query.v2 || versions[versions.length - 1]?.version_number || 1);
    const v1 = versions.find((v) => Number(v.version_number) === v1Num) || versions[0] || null;
    const v2 = versions.find((v) => Number(v.version_number) === v2Num) || versions[versions.length - 1] || null;

    res.json({
      documentId: String(row.id),
      title: String(row.title),
      totalVersions: versions.length,
      v1: v1
        ? {
            versionNumber: Number(v1.version_number),
            fileName: String(v1.file_name),
            fileSha256: String(v1.file_sha256),
            inspectionStatus: String(v1.inspection_status),
            changeNote: String(v1.change_note || ''),
            uploadedByName: String(v1.uploaded_by_name),
            createdAt: String(v1.created_at),
            isSignedFinal: Number(v1.is_signed_final || 0) === 1,
          }
        : null,
      v2: v2
        ? {
            versionNumber: Number(v2.version_number),
            fileName: String(v2.file_name),
            fileSha256: String(v2.file_sha256),
            inspectionStatus: String(v2.inspection_status),
            changeNote: String(v2.change_note || ''),
            uploadedByName: String(v2.uploaded_by_name),
            createdAt: String(v2.created_at),
            isSignedFinal: Number(v2.is_signed_final || 0) === 1,
          }
        : null,
      checksumChanged: v1 && v2 ? String(v1.file_sha256) !== String(v2.file_sha256) : false,
    });
  });

  // Bulk Correction Preview & Atomic Commit (draft/perlu_perbaikan only — published docs stay immutable)
  app.post('/api/doc-center/bulk-correct-preview', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!['super_admin', 'wakil_super_admin', 'sekretariat_nasional', 'pengurus_nasional'].includes(user.role)) {
      res.status(403).json({ error: 'Tidak memiliki izin koreksi massal draf dokumen.', code: 403 });
      return;
    }
    const db = getDb();
    const docIds = Array.isArray(req.body?.documentIds) ? req.body.documentIds.map((id: unknown) => String(id)) : [];
    const patch = (req.body?.patch && typeof req.body.patch === 'object' ? req.body.patch : {}) as Record<string, unknown>;
    if (docIds.length === 0) {
      res.status(422).json({ error: 'Pilih minimal 1 dokumen untuk pratinjau koreksi massal.', code: 422 });
      return;
    }
    const eligible: { id: string; title: string; status: string; changes: Record<string, { before: string; after: string }> }[] = [];
    const skipped: { id: string; title: string; status: string; reason: string }[] = [];
    for (const docId of docIds.slice(0, 100)) {
      const row = db.prepare('SELECT id, title, status, recipient_name, unit_or_region, subject, signer_name, signer_title FROM official_documents WHERE id = ?').get(docId) as Record<string, unknown> | undefined;
      if (!row) {
        skipped.push({ id: docId, title: docId, status: '-', reason: 'Dokumen tidak ditemukan' });
        continue;
      }
      const st = String(row.status);
      if (!['draft', 'perlu_perbaikan', 'siap_diajukan'].includes(st)) {
        skipped.push({ id: docId, title: String(row.title), status: st, reason: 'Dokumen final/terbit bersifat imutabel' });
        continue;
      }
      const changes: Record<string, { before: string; after: string }> = {};
      if (patch.unitOrRegion && String(patch.unitOrRegion) !== String(row.unit_or_region || '')) {
        changes.unitOrRegion = { before: String(row.unit_or_region || ''), after: String(patch.unitOrRegion) };
      }
      if (patch.signerName && String(patch.signerName) !== String(row.signer_name || '')) {
        changes.signerName = { before: String(row.signer_name || ''), after: String(patch.signerName) };
      }
      if (patch.signerTitle && String(patch.signerTitle) !== String(row.signer_title || '')) {
        changes.signerTitle = { before: String(row.signer_title || ''), after: String(patch.signerTitle) };
      }
      if (patch.subjectPrefix && !String(row.subject || '').startsWith(String(patch.subjectPrefix))) {
        changes.subject = { before: String(row.subject || ''), after: `${String(patch.subjectPrefix)} ${String(row.subject || '')}`.trim() };
      }
      eligible.push({ id: docId, title: String(row.title), status: st, changes });
    }
    res.json({ ok: true, eligibleCount: eligible.length, skippedCount: skipped.length, eligible, skipped });
  });

  app.post('/api/doc-center/bulk-correct-commit', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!['super_admin', 'wakil_super_admin', 'sekretariat_nasional', 'pengurus_nasional'].includes(user.role)) {
      res.status(403).json({ error: 'Tidak memiliki izin koreksi massal draf dokumen.', code: 403 });
      return;
    }
    const db = getDb();
    const docIds = Array.isArray(req.body?.documentIds) ? req.body.documentIds.map((id: unknown) => String(id)) : [];
    const patch = (req.body?.patch && typeof req.body.patch === 'object' ? req.body.patch : {}) as Record<string, unknown>;
    const reason = String(req.body?.reason || 'Koreksi metadata batch').trim();
    if (docIds.length === 0) {
      res.status(422).json({ error: 'Pilih minimal 1 dokumen untuk dikoreksi.' });
      return;
    }
    const now = new Date().toISOString();
    let updatedCount = 0;
    db.exec('BEGIN IMMEDIATE;');
    try {
      for (const docId of docIds.slice(0, 100)) {
        const row = db.prepare('SELECT id, title, status, unit_or_region, subject, signer_name, signer_title FROM official_documents WHERE id = ?').get(docId) as Record<string, unknown> | undefined;
        if (!row || !['draft', 'perlu_perbaikan', 'siap_diajukan'].includes(String(row.status))) continue;
        const nextUnit = patch.unitOrRegion ? String(patch.unitOrRegion).trim() : String(row.unit_or_region || '');
        const nextSigner = patch.signerName ? String(patch.signerName).trim() : String(row.signer_name || '');
        const nextTitle = patch.signerTitle ? String(patch.signer_title).trim() : String(row.signer_title || '');
        const nextSubject =
          patch.subjectPrefix && !String(row.subject || '').startsWith(String(patch.subjectPrefix))
            ? `${String(patch.subjectPrefix)} ${String(row.subject || '')}`.trim()
            : String(row.subject || '');
        db.prepare(
          'UPDATE official_documents SET unit_or_region = ?, signer_name = ?, signer_title = ?, subject = ?, updated_at = ? WHERE id = ?'
        ).run(nextUnit, nextSigner, nextTitle, nextSubject, now, docId);
        writeDocumentAudit(db, {
          documentId: docId,
          action: 'BULK_CORRECT_METADATA',
          fromStatus: String(row.status),
          toStatus: String(row.status),
          actorId: user.id,
          actorName: user.fullName,
          actorRole: user.role,
          note: reason,
        });
        updatedCount += 1;
      }
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
    writeAuditLog(db, user, 'BULK_CORRECT_DOCUMENTS', 'official_documents', `${updatedCount} docs`, 'berhasil', reason, {
      after: { updatedCount, patch },
      reason,
      riskLevel: 'medium',
    });
    res.json({ ok: true, updatedCount });
  });

  // Restore revoked/expired or draft document back to perlu_perbaikan (Super Admin only, preserves document_number history)
  app.post('/api/doc-center/documents/:id/restore', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (user.role !== 'super_admin') {
      res.status(403).json({ error: 'Hanya Super Admin yang berwenang memulihkan status dokumen.', code: 403 });
      return;
    }
    const db = getDb();
    const docId = String(req.params.id);
    const reason = String(req.body?.reason || '').trim();
    if (reason.length < 5) {
      res.status(422).json({ error: 'Alasan pemulihan minimal 5 karakter wajib diisi.' });
      return;
    }
    const row = db.prepare('SELECT * FROM official_documents WHERE id = ?').get(docId) as Record<string, unknown> | undefined;
    if (!row) {
      res.status(404).json({ error: 'Dokumen tidak ditemukan.' });
      return;
    }
    const prevStatus = String(row.status);
    if (!['ditolak', 'dicabut', 'kedaluwarsa'].includes(prevStatus)) {
      res.status(409).json({ error: 'Hanya dokumen berstatus ditolak, dicabut, atau kedaluwarsa yang dapat dipulihkan.' });
      return;
    }
    const targetStatus: OfficialDocumentLifecycleStatus = prevStatus === 'dicabut' ? 'diterbitkan' : 'perlu_perbaikan';
    const now = new Date().toISOString();
    db.prepare(
      `UPDATE official_documents SET status = ?, public_preview_allowed = ?, revoked_at = NULL, revocation_reason_public = NULL, revocation_reason_internal = NULL, updated_at = ? WHERE id = ?`
    ).run(targetStatus, targetStatus === 'diterbitkan' ? 1 : Number(row.public_preview_allowed || 0), now, docId);
    writeDocumentAudit(db, {
      documentId: docId,
      action: 'RESTORE_DOCUMENT_STATUS',
      fromStatus: prevStatus,
      toStatus: targetStatus,
      actorId: user.id,
      actorName: user.fullName,
      actorRole: user.role,
      note: reason,
    });
    writeAuditLog(db, user, 'RESTORE_OFFICIAL_DOCUMENT', 'official_documents', String(row.verification_id), 'berhasil', reason, {
      before: { status: prevStatus },
      after: { status: targetStatus },
      reason,
      riskLevel: 'high',
    });
    res.json({ ok: true, status: targetStatus });
  });

  // Certificate Inventory with filter, verification URL, & status
  app.get('/api/doc-center/certificates', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    const db = getDb();
    const q = String(req.query.q || '').trim().toLowerCase();
    const statusFilter = String(req.query.status || '').trim();
    const yearFilter = String(req.query.year || '').trim();
    const batchFilter = String(req.query.batchCode || '').trim().toUpperCase();

    const rows = db
      .prepare(
        `SELECT * FROM official_documents
         WHERE document_kind IN ('sertifikat', 'piagam_penghargaan')
           AND deleted_at IS NULL
         ORDER BY created_at DESC LIMIT 300`
      )
      .all() as Record<string, unknown>[];

    const filtered = rows
      .filter((r) => canUserAccessOfficialDoc(user, r, db))
      .filter((r) => {
        if (statusFilter && String(r.status) !== statusFilter) return false;
        if (yearFilter && !String(r.issued_date || '').startsWith(yearFilter)) return false;
        if (batchFilter && String(r.batch_code || '').toUpperCase() !== batchFilter) return false;
        if (!q) return true;
        return (
          String(r.recipient_name || '').toLowerCase().includes(q) ||
          String(r.title || '').toLowerCase().includes(q) ||
          String(r.document_number || '').toLowerCase().includes(q) ||
          String(r.verification_id || '').toLowerCase().includes(q)
        );
      })
      .map((r) => mapOfficialDocRow(r, user, db));

    res.json({ certificates: filtered });
  });

  // =========================================================================
  // D. REVIEW PENOMORAN, MULTI-SIGNER TTE, SOFT DELETE, PUBLIC DOCS & BULK PDF
  // =========================================================================

  // Preview & Review Penomoran Dokumen sebelum Pengesahan Final
  app.post('/api/doc-center/documents/:id/review-number', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    const db = getDb();
    const docId = String(req.params.id);
    const row = db
      .prepare('SELECT * FROM official_documents WHERE id = ? AND deleted_at IS NULL')
      .get(docId) as Record<string, unknown> | undefined;
    if (!row) {
      res.status(404).json({ error: 'Dokumen tidak ditemukan.', code: 404 });
      return;
    }
    if (!canUserApproveOfficialDoc(user, row, db) && user.role !== 'sekretariat_nasional') {
      res.status(403).json({ error: 'Anda tidak berwenang meninjau penomoran dokumen ini.', code: 403 });
      return;
    }
    if (['diterbitkan', 'dicabut'].includes(String(row.status))) {
      res.status(409).json({ error: 'Nomor dokumen yang sudah diterbitkan bersifat final dan tidak dapat direvisi.', code: 409 });
      return;
    }

    const decision = String(req.body?.decision || 'disetujui');
    const note = String(req.body?.note || '').trim().slice(0, 400);
    if (decision === 'perlu_revisi' && note.length < 5) {
      res.status(422).json({ error: 'Catatan revisi penomoran wajib diisi minimal 5 karakter.', code: 422 });
      return;
    }

    const kind = String(row.document_kind) as OfficialDocumentKind;
    const def = findOfficialDocumentType(db, kind);
    const candidatePreview = row.document_number
      ? String(row.document_number)
      : previewNextOfficialNumber(db, {
          documentKind: kind,
          numberingKindOverride: def?.numberingKind,
          typeCode: String(row.type_code || def?.defaultLetterCode || 'INT'),
          activityCode: row.activity_code ? String(row.activity_code) : null,
          batchCode: row.batch_code ? String(row.batch_code) : 'A1',
          issuedAt: String(row.issued_date || new Date().toISOString()),
        }).documentNumber;

    const collision = db
      .prepare(
        `SELECT id, title FROM official_documents
         WHERE UPPER(document_number) = UPPER(?) AND id != ? AND deleted_at IS NULL LIMIT 1`
      )
      .get(candidatePreview, docId) as { id: string; title: string } | undefined;

    if (decision === 'disetujui' && collision) {
      res.status(409).json({
        error: `Potensi duplikasi nomor terdeteksi (${candidatePreview} dipakai oleh "${collision.title}").`,
        code: 409,
      });
      return;
    }

    const reviewStatus = decision === 'perlu_revisi' ? 'perlu_revisi' : 'disetujui';
    const nextDocStatus = decision === 'perlu_revisi' ? 'perlu_perbaikan' : String(row.status);
    const now = new Date().toISOString();

    db.prepare(
      `UPDATE official_documents
       SET number_review_status = ?, number_reviewed_by = ?, number_reviewed_at = ?, number_review_note = ?, status = ?, updated_at = ?
       WHERE id = ?`
    ).run(reviewStatus, user.fullName, now, note || null, nextDocStatus, now, docId);

    writeDocumentAudit(db, {
      documentId: docId,
      action: decision === 'perlu_revisi' ? 'RETURN_NUMBER_FOR_REVISION' : 'APPROVE_NUMBER_REVIEW',
      fromStatus: String(row.status),
      toStatus: nextDocStatus,
      actorId: user.id,
      actorName: user.fullName,
      actorRole: user.role,
      note: `${candidatePreview}${note ? ` | ${note}` : ''}`,
    });

    if (decision === 'perlu_revisi') {
      createNotificationIdempotent(db, {
        userId: String(row.issuer_user_id),
        title: 'Revisi Penomoran / Metadata Dokumen',
        message: `Penomoran dokumen "${String(row.title)}" dikembalikan untuk perbaikan: ${note}`,
        category: 'dokumen',
        targetPath: '/pusat-dokumen',
      });
    }

    res.json({
      ok: true,
      numberReviewStatus: reviewStatus,
      previewNumber: candidatePreview,
      hasCollision: Boolean(collision),
      status: nextDocStatus,
    });
  });

  // Catat Pembatalan Nomor Dokumen (Nomor tidak akan pernah dialokasikan ulang)
  app.post('/api/doc-center/documents/:id/cancel-number', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!['super_admin', 'sekretariat_nasional'].includes(user.role)) {
      res.status(403).json({ error: 'Hanya Super Admin atau Sekretariat Nasional yang dapat membatalkan nomor dokumen.', code: 403 });
      return;
    }
    const db = getDb();
    const docId = String(req.params.id);
    const reason = String(req.body?.reason || '').trim();
    if (reason.length < 5) {
      res.status(422).json({ error: 'Alasan pembatalan nomor wajib diisi minimal 5 karakter.', code: 422 });
      return;
    }
    const row = db.prepare('SELECT * FROM official_documents WHERE id = ? AND deleted_at IS NULL').get(docId) as
      | Record<string, unknown>
      | undefined;
    if (!row) {
      res.status(404).json({ error: 'Dokumen tidak ditemukan.', code: 404 });
      return;
    }
    if (['diterbitkan', 'dicabut'].includes(String(row.status))) {
      res.status(409).json({ error: 'Dokumen terbit gunakan aksi Pencabutan Dokumen (Revoke), bukan pembatalan draf nomor.', code: 409 });
      return;
    }

    const kind = String(row.document_kind) as OfficialDocumentKind;
    const def = findOfficialDocumentType(db, kind);
    const scope = getSequenceCategoryAndPeriod({
      documentKind: kind,
      numberingKindOverride: def?.numberingKind,
      typeCode: String(row.type_code || def?.defaultLetterCode || 'INT'),
      activityCode: row.activity_code ? String(row.activity_code) : null,
      batchCode: row.batch_code ? String(row.batch_code) : 'A1',
      issuedAt: String(row.issued_date || new Date().toISOString()),
    });

    const targetNumber = String(req.body?.numberToCancel || row.document_number || '').trim() ||
      previewNextOfficialNumber(db, {
        documentKind: kind,
        numberingKindOverride: def?.numberingKind,
        typeCode: String(row.type_code || def?.defaultLetterCode || 'INT'),
        activityCode: row.activity_code ? String(row.activity_code) : null,
        batchCode: row.batch_code ? String(row.batch_code) : 'A1',
        issuedAt: String(row.issued_date || new Date().toISOString()),
      }).documentNumber;

    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO official_number_cancellations (id, document_id, category_key, period_key, document_number, cancelled_number, reason, cancelled_by_id, cancelled_by_name, cancelled_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(crypto.randomUUID(), docId, scope.categoryKey, scope.periodKey, targetNumber, targetNumber, reason, user.id, user.fullName, now);

    db.prepare(
      `UPDATE official_documents
       SET number_review_status = 'dibatalkan', number_review_note = ?, document_number = NULL, status = 'perlu_perbaikan', updated_at = ?
       WHERE id = ?`
    ).run(reason, now, docId);

    writeDocumentAudit(db, {
      documentId: docId,
      action: 'CANCEL_OFFICIAL_NUMBER',
      fromStatus: String(row.status),
      toStatus: 'perlu_perbaikan',
      actorId: user.id,
      actorName: user.fullName,
      actorRole: user.role,
      note: `Nomor dibatalkan permanen: ${targetNumber} (${reason})`,
    });

    res.json({ ok: true, cancelledNumber: targetNumber, preservedPermanentHistory: true });
  });

  // Konfigurasi Multi-Signer TTE (>= 2 Penandatangan, Berurutan atau Paralel)
  app.put('/api/doc-center/documents/:id/signers', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    const db = getDb();
    const docId = String(req.params.id);
    const row = db.prepare('SELECT * FROM official_documents WHERE id = ? AND deleted_at IS NULL').get(docId) as
      | Record<string, unknown>
      | undefined;
    if (!row) {
      res.status(404).json({ error: 'Dokumen tidak ditemukan.', code: 404 });
      return;
    }
    if (!canUserEditOfficialDoc(user, row) && !canUserApproveOfficialDoc(user, row, db)) {
      res.status(403).json({ error: 'Tidak memiliki izin mengatur daftar penandatangan dokumen ini.', code: 403 });
      return;
    }
    if (['diterbitkan', 'dicabut'].includes(String(row.status))) {
      res.status(409).json({ error: 'Daftar penandatangan tidak dapat diubah setelah dokumen diterbitkan.', code: 409 });
      return;
    }

    const signingMode = req.body?.signingMode === 'parallel' ? 'parallel' : 'sequential';
    const rawSigners = Array.isArray(req.body?.signers) ? req.body.signers : [];
    if (rawSigners.length === 0) {
      res.status(422).json({ error: 'Sertakan minimal 1 penandatangan.', code: 422 });
      return;
    }
    if (rawSigners.length > 10) {
      res.status(422).json({ error: 'Maksimal 10 penandatangan dalam satu dokumen.', code: 422 });
      return;
    }

    const def = DOC_TYPE_MAP.get(String(row.document_kind) as OfficialDocumentKind);
    const fallbackPlacement =
      def?.defaultOrientation === 'landscape'
        ? DEFAULT_SIGNATURE_PLACEMENT_LANDSCAPE
        : DEFAULT_SIGNATURE_PLACEMENT_PORTRAIT;

    const now = new Date().toISOString();
    db.exec('BEGIN IMMEDIATE;');
    try {
      db.prepare('DELETE FROM official_document_signers WHERE document_id = ?').run(docId);
      const insertStmt = db.prepare(
        `INSERT INTO official_document_signers (
          id, document_id, signer_order, signer_user_id, signer_name, signer_title,
          approval_status, signing_status, placement_json, stamp_mode, trust_level, notified_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, 'menunggu', 'belum_ttd', ?, ?, ?, ?, ?, ?)`
      );

      for (let idx = 0; idx < rawSigners.length; idx += 1) {
        const s = (rawSigners[idx] || {}) as Record<string, unknown>;
        const sUserId = s.signerUserId ? String(s.signerUserId).trim() : null;
        let sName = String(s.signerName || '').trim();
        let sTitle = String(s.signerTitle || '').trim();
        if (sUserId && (!sName || !sTitle)) {
          const uRow = db
            .prepare(
              `SELECT u.full_name, p.position_title FROM users u LEFT JOIN personnel p ON p.id = u.personnel_id WHERE u.id = ? LIMIT 1`
            )
            .get(sUserId) as { full_name?: string; position_title?: string } | undefined;
          if (uRow) {
            if (!sName) sName = String(uRow.full_name || '');
            if (!sTitle) sTitle = String(uRow.position_title || 'Pejabat DPBI');
          }
        }
        if (!sName) {
          throw new Error(`Nama penandatangan urutan #${idx + 1} wajib diisi.`);
        }
        const orderNum = Number(s.signerOrder) > 0 ? Math.round(Number(s.signerOrder)) : idx + 1;
        const rawPlace = (s.placement && typeof s.placement === 'object' ? s.placement : {}) as Partial<SignaturePlacementConfig>;
        const mergedPlace: SignaturePlacementConfig = {
          page: Math.max(1, Number(rawPlace.page || fallbackPlacement.page)),
          sigX: Number(rawPlace.sigX ?? Math.max(30, fallbackPlacement.sigX - idx * 210)),
          sigY: Number(rawPlace.sigY ?? fallbackPlacement.sigY),
          sigWidth: Math.max(160, Math.min(290, Number(rawPlace.sigWidth ?? fallbackPlacement.sigWidth))),
          sigHeight: Math.max(68, Math.min(110, Number(rawPlace.sigHeight ?? fallbackPlacement.sigHeight))),
          qrX: Number(rawPlace.qrX ?? fallbackPlacement.qrX),
          qrY: Number(rawPlace.qrY ?? fallbackPlacement.qrY),
          qrSize: Math.max(54, Math.min(150, Number(rawPlace.qrSize ?? fallbackPlacement.qrSize))),
        };
        const stampMode: StampMode = ['qr_and_tte', 'qr_with_caption', 'qr_only'].includes(String(s.stampMode || ''))
          ? (String(s.stampMode) as StampMode)
          : 'qr_and_tte';
        const trustLevel: SignatureTrustLevel = s.trustLevel === 'internal_approval' ? 'internal_approval' : 'satu_dpbi_internal_tte';
        const shouldNotifyNow = signingMode === 'parallel' || idx === 0;

        insertStmt.run(
          crypto.randomUUID(),
          docId,
          orderNum,
          sUserId,
          sName,
          sTitle || 'Pejabat DPBI',
          JSON.stringify(mergedPlace),
          stampMode,
          trustLevel,
          shouldNotifyNow ? now : null,
          now,
          now
        );

        if (shouldNotifyNow && sUserId) {
          createNotificationIdempotent(db, {
            userId: sUserId,
            title: `Giliran TTE Dokumen #${orderNum}`,
            message: `Anda ditetapkan sebagai penandatangan #${orderNum} untuk "${String(row.title)}".`,
            category: 'persetujuan',
            targetPath: '/pusat-dokumen',
            eventKey: `multisign-init:${docId}:${orderNum}:${sUserId}`,
          });
        }
      }

      db.prepare('UPDATE official_documents SET signing_mode = ?, updated_at = ? WHERE id = ?').run(signingMode, now, docId);
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      res.status(422).json({ error: err instanceof Error ? err.message : 'Gagal menyimpan daftar penandatangan.', code: 422 });
      return;
    }

    writeDocumentAudit(db, {
      documentId: docId,
      action: 'CONFIGURE_MULTI_SIGNERS',
      actorId: user.id,
      actorName: user.fullName,
      actorRole: user.role,
      note: `${rawSigners.length} penandatangan (${signingMode})`,
    });

    const signers = loadDocumentSigners(db, docId, fallbackPlacement);
    res.json({ ok: true, signingMode, signers });
  });

  // Eksekusi Langkah Penandatanganan Multi-Signer (Sequential / Parallel)
  app.post('/api/doc-center/documents/:id/sign-step', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    const db = getDb();
    const docId = String(req.params.id);
    const signerId = req.body?.signerId ? String(req.body.signerId) : null;

    const row = db.prepare('SELECT * FROM official_documents WHERE id = ? AND deleted_at IS NULL').get(docId) as
      | Record<string, unknown>
      | undefined;
    if (!row) {
      res.status(404).json({ error: 'Dokumen tidak ditemukan.', code: 404 });
      return;
    }
    if (['diterbitkan', 'dicabut', 'ditolak'].includes(String(row.status))) {
      res.status(409).json({ error: `Dokumen berstatus '${String(row.status)}' sudah final.`, code: 409 });
      return;
    }

    const allSigners = db
      .prepare('SELECT * FROM official_document_signers WHERE document_id = ? ORDER BY signer_order ASC, created_at ASC')
      .all(docId) as Record<string, unknown>[];

    if (allSigners.length === 0) {
      res.status(422).json({ error: 'Belum ada konfigurasi multi-penandatangan pada dokumen ini. Gunakan /signers terlebih dahulu.', code: 422 });
      return;
    }

    const signingMode = row.signing_mode === 'parallel' ? 'parallel' : 'sequential';
    let targetSigner: Record<string, unknown> | undefined;
    if (signerId) {
      targetSigner = allSigners.find((s) => String(s.id) === signerId);
    } else if (signingMode === 'sequential') {
      targetSigner = allSigners.find((s) => String(s.signing_status) === 'belum_ttd');
    } else {
      targetSigner =
        allSigners.find((s) => String(s.signing_status) === 'belum_ttd' && String(s.signer_user_id || '') === user.id) ||
        allSigners.find((s) => String(s.signing_status) === 'belum_ttd');
    }

    if (!targetSigner) {
      res.status(409).json({ error: 'Seluruh penandatangan pada dokumen ini sudah menyelesaikan TTE.', code: 409 });
      return;
    }
    if (String(targetSigner.signing_status) === 'sudah_ttd') {
      res.status(409).json({ error: 'Slot penandatangan ini sudah ditandatangani sebelumnya.', code: 409 });
      return;
    }

    const isAssignedUser = targetSigner.signer_user_id && String(targetSigner.signer_user_id) === user.id;
    const isTopAdmin = user.role === 'super_admin' || canUserApproveOfficialDoc(user, row, db);
    if (!isAssignedUser && !isTopAdmin) {
      res.status(403).json({ error: 'Anda bukan penandatangan yang ditugaskan pada langkah ini.', code: 403 });
      return;
    }

    if (signingMode === 'sequential') {
      const targetOrder = Number(targetSigner.signer_order || 1);
      const blocker = allSigners.find(
        (s) => Number(s.signer_order || 1) < targetOrder && String(s.signing_status) !== 'sudah_ttd'
      );
      if (blocker) {
        res.status(409).json({
          error: `Mode penandatanganan berurutan aktif: menunggu TTE #${String(blocker.signer_order)} (${String(blocker.signer_name)}) terlebih dahulu.`,
          code: 409,
        });
        return;
      }
    }

    const loaded = row.active_file_id ? loadStoredFileBuffer(db, String(row.active_file_id)) : null;
    if (!loaded) {
      res.status(404).json({ error: 'Berkas PDF draf aktif tidak ditemukan.', code: 404 });
      return;
    }

    const kind = String(row.document_kind) as OfficialDocumentKind;
    const def = findOfficialDocumentType(db, kind);
    const verificationId = String(row.verification_id);
    const nowIso = new Date().toISOString();
    const fallbackPlacement =
      def?.defaultOrientation === 'landscape'
        ? DEFAULT_SIGNATURE_PLACEMENT_LANDSCAPE
        : DEFAULT_SIGNATURE_PLACEMENT_PORTRAIT;
    const stepPlacement = parseJsonSafe<SignaturePlacementConfig>(
      req.body?.placement ? JSON.stringify(req.body.placement) : targetSigner.placement_json,
      fallbackPlacement
    );
    const stampMode: StampMode = ['qr_and_tte', 'qr_with_caption', 'qr_only'].includes(String(targetSigner.stamp_mode || ''))
      ? (String(targetSigner.stamp_mode) as StampMode)
      : 'qr_and_tte';
    const trustLevel: SignatureTrustLevel =
      targetSigner.trust_level === 'internal_approval' ? 'internal_approval' : 'satu_dpbi_internal_tte';
    const note = String(req.body?.note || '').trim().slice(0, 300);

    const remainingBeforeThis = allSigners.filter(
      (s) => String(s.id) !== String(targetSigner!.id) && String(s.signing_status) !== 'sudah_ttd'
    );
    const isFinalStep = remainingBeforeThis.length === 0;
    const officialFooterText = getOfficialDocFooterText(db);

    const lockScope = getSequenceCategoryAndPeriod({
      documentKind: kind,
      numberingKindOverride: def?.numberingKind,
      typeCode: String(row.type_code || def?.defaultLetterCode || 'INT'),
      activityCode: row.activity_code ? String(row.activity_code) : null,
      batchCode: row.batch_code ? String(row.batch_code) : 'A1',
      issuedAt: String(row.issued_date || nowIso),
    });

    const outcome = await withOfficialNumberingLock(`${lockScope.categoryKey}:${lockScope.periodKey}`, async () => {
      let allocatedNumber = row.document_number ? String(row.document_number) : null;
      let seqPreview: ReturnType<typeof previewNextOfficialNumber> | null = null;
      if (isFinalStep && !allocatedNumber) {
        seqPreview = previewNextOfficialNumber(db, {
          documentKind: kind,
          numberingKindOverride: def?.numberingKind,
          typeCode: String(row.type_code || def?.defaultLetterCode || 'INT'),
          activityCode: row.activity_code ? String(row.activity_code) : null,
          batchCode: row.batch_code ? String(row.batch_code) : 'A1',
          issuedAt: String(row.issued_date || nowIso),
        });
        allocatedNumber = seqPreview.documentNumber;
      }

      const stamped = await stampSingleSignerBlockOnPdf(loaded.buffer, {
        signerOrder: Number(targetSigner!.signer_order || 1),
        signerName: String(targetSigner!.signer_name),
        signerTitle: String(targetSigner!.signer_title),
        trustLevel,
        signedAtIso: nowIso,
        documentNumber: allocatedNumber,
        verificationId,
        placement: stepPlacement,
        stampMode,
        includeQr: isFinalStep,
        includeFooter: isFinalStep,
        footerText: officialFooterText,
      });

      const nextVer = Number(row.current_version || 1) + 1;
      const stepFileName = isFinalStep && allocatedNumber
        ? `${allocatedNumber.replace(/[^a-zA-Z0-9._-]+/g, '_')}-${verificationId}.pdf`
        : `tte-step-${String(targetSigner!.signer_order)}-${verificationId}.pdf`;
      const savedPdf = savePrivatePdfBuffer(db, {
        buffer: stamped.finalPdfBuffer,
        originalName: stepFileName,
        mimeType: 'application/pdf',
        moduleName: 'dokumen_resmi',
        uploadedBy: user.id,
        prefix: isFinalStep ? 'final' : `sign${String(targetSigner!.signer_order)}`,
      });

      const insp = await inspectUploadedPdf(stamped.finalPdfBuffer, {
        documentKind: kind,
        expectedNumber: allocatedNumber,
        expectedOrientation: def?.defaultOrientation,
        hasCollision: false,
      });

      db.exec('BEGIN IMMEDIATE;');
      try {
        if (seqPreview) {
          commitOfficialNumberSequence(db, seqPreview.categoryKey, seqPreview.periodKey, seqPreview.seq);
        }

        db.prepare(
          `UPDATE official_document_signers
           SET approval_status = 'disetujui', signing_status = 'sudah_ttd', signed_at = ?, note = COALESCE(?, note), updated_at = ?
           WHERE id = ?`
        ).run(nowIso, note || null, nowIso, String(targetSigner!.id));

        if (isFinalStep) {
          db.prepare(
            `UPDATE official_documents
             SET document_number = ?, status = 'diterbitkan', current_version = ?,
                 active_file_id = ?, active_file_name = ?, active_file_sha256 = ?,
                 final_file_id = ?, final_file_name = ?, final_pdf_sha256 = ?,
                 inspection_status = ?, inspection_report_json = ?,
                 approved_by_id = ?, approved_by_name = ?, approved_at = ?, signed_at = ?, issued_at = ?, updated_at = ?
             WHERE id = ?`
          ).run(
            allocatedNumber,
            nextVer,
            savedPdf.fileId,
            stepFileName,
            stamped.sha256Hex,
            savedPdf.fileId,
            stepFileName,
            stamped.sha256Hex,
            insp.status,
            JSON.stringify(insp),
            user.id,
            user.fullName,
            nowIso,
            nowIso,
            nowIso,
            nowIso,
            docId
          );

          db.prepare(
            `UPDATE document_verifications
             SET document_number = ?, final_pdf_sha256 = ?, is_public_active = 1, updated_at = ?
             WHERE document_id = ?`
          ).run(allocatedNumber, stamped.sha256Hex, nowIso, docId);
          db.prepare("UPDATE document_submissions SET status = 'disetujui' WHERE document_id = ? AND status = 'menunggu'").run(docId);

          if (row.reissued_from_id) {
            db.prepare(
              `UPDATE official_documents
               SET replaced_by_id = ?, replaced_by_number = ?, replaced_by_verification_id = ?, updated_at = ?
               WHERE id = ?`
            ).run(docId, allocatedNumber, verificationId, nowIso, String(row.reissued_from_id));
            writeDocumentAudit(db, {
              documentId: String(row.reissued_from_id),
              action: 'REISSUE_SUPERSEDED_PUBLISHED',
              actorId: user.id,
              actorName: user.fullName,
              actorRole: user.role,
              note: `Digantikan oleh dokumen terbit baru ${allocatedNumber} (${verificationId})`,
              metadata: { replacementDocumentId: docId, replacementNumber: allocatedNumber },
            });
          }
        } else {
          db.prepare(
            `UPDATE official_documents
             SET status = 'menunggu_persetujuan_super_admin', current_version = ?,
                 active_file_id = ?, active_file_name = ?, active_file_sha256 = ?,
                 inspection_status = ?, inspection_report_json = ?, updated_at = ?
             WHERE id = ?`
          ).run(nextVer, savedPdf.fileId, stepFileName, stamped.sha256Hex, insp.status, JSON.stringify(insp), nowIso, docId);
        }

        db.prepare(
          `INSERT INTO document_versions (id, document_id, version_number, file_id, file_name, file_sha256, is_signed_final, inspection_status, inspection_report_json, change_note, uploaded_by_id, uploaded_by_name, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          crypto.randomUUID(),
          docId,
          nextVer,
          savedPdf.fileId,
          stepFileName,
          stamped.sha256Hex,
          isFinalStep ? 1 : 0,
          insp.status,
          JSON.stringify(insp),
          isFinalStep
            ? `TTE Final Penandatangan #${String(targetSigner!.signer_order)} (${String(targetSigner!.signer_name)}) · ${allocatedNumber}`
            : `TTE Parsial Penandatangan #${String(targetSigner!.signer_order)} (${String(targetSigner!.signer_name)})`,
          user.id,
          user.fullName,
          nowIso
        );

        db.prepare(
          `INSERT INTO document_signatures (id, document_id, version_number, signer_user_id, signer_name, signer_title, trust_level, provider_code, provider_ref, placement_json, document_hash_sha256, reauth_verified, signed_at, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'satu_dpbi_internal', ?, ?, ?, 0, ?, ?)`
        ).run(
          crypto.randomUUID(),
          docId,
          nextVer,
          user.id,
          String(targetSigner!.signer_name),
          String(targetSigner!.signer_title),
          trustLevel,
          `SATU-TTE-STEP-${String(targetSigner!.signer_order)}-${verificationId}`,
          JSON.stringify(stepPlacement),
          stamped.sha256Hex,
          nowIso,
          nowIso
        );

        writeDocumentAudit(db, {
          documentId: docId,
          action: isFinalStep ? 'APPROVE_SIGN_AND_ISSUE_DOCUMENT' : 'SIGN_STEP_MULTI_SIGNER',
          fromStatus: String(row.status),
          toStatus: isFinalStep ? 'diterbitkan' : 'menunggu_persetujuan_super_admin',
          versionNumber: nextVer,
          actorId: user.id,
          actorName: user.fullName,
          actorRole: user.role,
          note: `Penandatangan #${String(targetSigner!.signer_order)} (${String(targetSigner!.signer_name)})${
            isFinalStep && allocatedNumber ? ` · Terbit ${allocatedNumber}` : ''
          }`,
        });

        db.exec('COMMIT;');
        return { allocatedNumber, sha256Hex: stamped.sha256Hex, isFinalStep };
      } catch (err) {
        db.exec('ROLLBACK;');
        throw err;
      }
    });

    if (!outcome.isFinalStep && signingMode === 'sequential') {
      const nextPending = db
        .prepare(
          "SELECT * FROM official_document_signers WHERE document_id = ? AND signing_status = 'belum_ttd' ORDER BY signer_order ASC LIMIT 1"
        )
        .get(docId) as Record<string, unknown> | undefined;
      if (nextPending?.signer_user_id) {
        db.prepare('UPDATE official_document_signers SET notified_at = ? WHERE id = ?').run(nowIso, String(nextPending.id));
        createNotificationIdempotent(db, {
          userId: String(nextPending.signer_user_id),
          title: `Menunggu TTE Anda (#${String(nextPending.signer_order)})`,
          message: `Penandatangan #${String(targetSigner.signer_order)} telah menandatangani "${String(row.title)}". Silakan lanjutkan TTE berikutnya.`,
          category: 'persetujuan',
          targetPath: '/pusat-dokumen',
          eventKey: `multisign-next:${docId}:${String(nextPending.id)}`,
        });
      }
    } else if (outcome.isFinalStep) {
      createNotificationIdempotent(db, {
        userId: String(row.issuer_user_id),
        title: 'Dokumen Multi-TTE Disahkan & Terbit',
        message: `Seluruh penandatangan telah mengesahkan "${String(row.title)}" dengan nomor resmi ${outcome.allocatedNumber}.`,
        category: 'dokumen',
        targetPath: '/pusat-dokumen',
        eventKey: `doc-issued:${docId}`,
      });
    }

    const updated = db.prepare('SELECT * FROM official_documents WHERE id = ?').get(docId) as Record<string, unknown>;
    res.json({
      ok: true,
      completed: outcome.isFinalStep,
      documentNumber: outcome.allocatedNumber,
      sha256: outcome.sha256Hex,
      document: mapOfficialDocRow(updated, user, db),
    });
  });

  // Dependency Check before Soft Delete or Permanent Delete
  app.get('/api/doc-center/documents/:id/dependencies', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    const db = getDb();
    const docId = String(req.params.id);
    const row = db
      .prepare('SELECT * FROM official_documents WHERE id = ? OR verification_id = ? LIMIT 1')
      .get(docId, docId) as Record<string, unknown> | undefined;
    if (!row) {
      res.status(404).json({ error: 'Dokumen tidak ditemukan.', code: 404 });
      return;
    }
    if (!canUserAccessOfficialDoc(user, row, db)) {
      res.status(403).json({ error: 'Anda tidak berwenang memeriksa dependensi dokumen ini.', code: 403 });
      return;
    }
    const check = checkOfficialDocumentDependencies(db, row);
    res.json(check);
  });

  // Tahap 1 Penghapusan: Pindahkan ke Tempat Sampah (Soft Delete + Retensi 30 Hari + Tombstone Publik)
  app.delete('/api/doc-center/documents/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    const db = getDb();
    const docId = String(req.params.id);
    const reason = String(req.body?.reason || req.query.reason || '').trim();
    const row = db.prepare('SELECT * FROM official_documents WHERE id = ? AND deleted_at IS NULL').get(docId) as
      | Record<string, unknown>
      | undefined;
    if (!row) {
      res.status(404).json({ error: 'Dokumen tidak ditemukan atau sudah berada di Tempat Sampah.', code: 404 });
      return;
    }
    if (!canUserEditOfficialDoc(user, row) && user.role !== 'super_admin') {
      res.status(403).json({ error: 'Anda tidak berwenang menghapus dokumen ini.', code: 403 });
      return;
    }
    const st = String(row.status);
    const hasOfficialNumberOrPublished = ['diterbitkan', 'dicabut'].includes(st) || Boolean(row.document_number);
    if (hasOfficialNumberOrPublished && user.role !== 'super_admin') {
      res.status(403).json({
        error:
          'Dokumen bernomor resmi atau berstatus terbit/dicabut hanya dapat dipindahkan ke Tempat Sampah oleh Super Admin.',
        code: 403,
      });
      return;
    }
    if (reason.length < 5) {
      res.status(422).json({ error: 'Alasan penghapusan wajib diisi minimal 5 karakter.', code: 422 });
      return;
    }

    const depCheck = checkOfficialDocumentDependencies(db, row);
    if (depCheck.blockers.length > 0) {
      res.status(409).json({
        error: depCheck.blockers.map((b) => b.detail).join(' '),
        blockers: depCheck.blockers,
        code: 409,
      });
      return;
    }

    const now = new Date().toISOString();
    const retentionUntil = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
    const tombSha = row.final_pdf_sha256
      ? String(row.final_pdf_sha256)
      : row.active_file_sha256
      ? String(row.active_file_sha256)
      : null;

    db.exec('BEGIN IMMEDIATE;');
    try {
      db.prepare(
        `UPDATE official_documents
         SET deleted_at = ?, deleted_by = ?, deleted_by_name = ?, deleted_reason = ?,
             deleted_retention_until = ?, public_preview_allowed = 0, updated_at = ?
         WHERE id = ?`
      ).run(now, user.id, user.fullName, reason, retentionUntil, now, docId);

      db.prepare('UPDATE document_verifications SET is_public_active = 0, updated_at = ? WHERE document_id = ?').run(
        now,
        docId
      );

      try {
        db.prepare(
          `UPDATE document_share_links
           SET revoked_at = COALESCE(revoked_at, ?), revoked_by = COALESCE(revoked_by, ?)
           WHERE doc_source = 'official_documents' AND document_id = ? AND revoked_at IS NULL`
        ).run(now, `${user.fullName} (Dipindahkan ke Tempat Sampah)`, docId);
      } catch {
        // ignore
      }

      db.prepare(
        `INSERT INTO deleted_document_tombstones (
          id, document_id, verification_id, document_number, document_kind, title, file_sha256,
          delete_stage, deleted_reason, deleted_by_id, deleted_by_name, deleted_at, retention_until,
          restored_at, restored_by, metadata_json, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 'soft', ?, ?, ?, ?, ?, NULL, NULL, ?, ?, ?)
        ON CONFLICT(document_id) DO UPDATE SET
          verification_id = excluded.verification_id,
          document_number = excluded.document_number,
          document_kind = excluded.document_kind,
          title = excluded.title,
          file_sha256 = excluded.file_sha256,
          delete_stage = 'soft',
          deleted_reason = excluded.deleted_reason,
          deleted_by_id = excluded.deleted_by_id,
          deleted_by_name = excluded.deleted_by_name,
          deleted_at = excluded.deleted_at,
          retention_until = excluded.retention_until,
          restored_at = NULL,
          restored_by = NULL,
          updated_at = excluded.updated_at`
      ).run(
        crypto.randomUUID(),
        docId,
        String(row.verification_id),
        row.document_number ? String(row.document_number) : null,
        row.document_kind ? String(row.document_kind) : null,
        String(row.title || ''),
        tombSha,
        reason,
        user.id,
        user.fullName,
        now,
        retentionUntil,
        JSON.stringify({ prevStatus: st, issuerName: row.issuer_name, unitOrRegion: row.unit_or_region }),
        now,
        now
      );

      try {
        db.prepare(
          `UPDATE documents SET soft_deleted_at = ?, deleted_at = ?, status = 'dihapus' WHERE id = ?`
        ).run(now, now, `leg-${docId}`);
      } catch {
        // ignore
      }

      writeDocumentAudit(db, {
        documentId: docId,
        action: 'SOFT_DELETE_OFFICIAL_DOCUMENT',
        fromStatus: st,
        toStatus: 'deleted_soft',
        actorId: user.id,
        actorName: user.fullName,
        actorRole: user.role,
        note: `${reason} (Retensi s.d. ${retentionUntil.slice(0, 10)})`,
      });
      writeAuditLog(
        db,
        user,
        'SOFT_DELETE_OFFICIAL_DOCUMENT',
        'official_documents',
        String(row.verification_id),
        'berhasil',
        reason,
        {
          before: { status: st, title: row.title, documentNumber: row.document_number },
          reason,
          riskLevel: hasOfficialNumberOrPublished ? 'high' : 'medium',
        }
      );
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }

    res.json({ ok: true, softDeleted: true, deletedAt: now, retentionUntil });
  });

  // Pulihkan dari Tempat Sampah (Restore Soft-Deleted Document)
  app.post('/api/doc-center/documents/:id/trash-restore', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    const db = getDb();
    const docId = String(req.params.id);
    const reason = String(req.body?.reason || 'Dipulihkan dari Tempat Sampah oleh pengelola').trim();
    const row = db.prepare('SELECT * FROM official_documents WHERE id = ? AND deleted_at IS NOT NULL').get(docId) as
      | Record<string, unknown>
      | undefined;
    if (!row) {
      res.status(404).json({ error: 'Dokumen di Tempat Sampah tidak ditemukan.', code: 404 });
      return;
    }
    const st = String(row.status);
    const hasOfficialNumberOrPublished = ['diterbitkan', 'dicabut'].includes(st) || Boolean(row.document_number);
    if (hasOfficialNumberOrPublished && user.role !== 'super_admin') {
      res.status(403).json({
        error: 'Hanya Super Admin yang berwenang memulihkan dokumen resmi dari Tempat Sampah.',
        code: 403,
      });
      return;
    }
    if (!canUserEditOfficialDoc(user, row) && user.role !== 'super_admin') {
      res.status(403).json({ error: 'Anda tidak berwenang memulihkan dokumen ini.', code: 403 });
      return;
    }

    const now = new Date().toISOString();
    const shouldBePublicActive = st === 'diterbitkan' ? 1 : 0;
    db.exec('BEGIN IMMEDIATE;');
    try {
      db.prepare(
        `UPDATE official_documents
         SET deleted_at = NULL, deleted_by = NULL, deleted_by_name = NULL, deleted_reason = NULL,
             deleted_retention_until = NULL, public_preview_allowed = ?, updated_at = ?
         WHERE id = ?`
      ).run(shouldBePublicActive, now, docId);

      db.prepare('UPDATE document_verifications SET is_public_active = ?, updated_at = ? WHERE document_id = ?').run(
        shouldBePublicActive,
        now,
        docId
      );

      db.prepare(
        `UPDATE deleted_document_tombstones
         SET restored_at = ?, restored_by = ?, updated_at = ?
         WHERE document_id = ? AND delete_stage = 'soft'`
      ).run(now, user.fullName, now, docId);

      try {
        db.prepare(
          `UPDATE documents SET soft_deleted_at = NULL, deleted_at = NULL, status = ? WHERE id = ?`
        ).run(st === 'dicabut' ? 'dicabut' : 'berlaku', `leg-${docId}`);
      } catch {
        // ignore
      }

      writeDocumentAudit(db, {
        documentId: docId,
        action: 'TRASH_RESTORE_OFFICIAL_DOCUMENT',
        fromStatus: 'deleted_soft',
        toStatus: st,
        actorId: user.id,
        actorName: user.fullName,
        actorRole: user.role,
        note: reason,
      });
      writeAuditLog(db, user, 'TRASH_RESTORE_OFFICIAL_DOCUMENT', 'official_documents', String(row.verification_id), 'berhasil', reason);
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }

    const restoredRow = db.prepare('SELECT * FROM official_documents WHERE id = ?').get(docId) as Record<string, unknown>;
    res.json({ ok: true, restored: true, document: mapOfficialDocRow(restoredRow, user, db) });
  });

  // Tahap 2 Penghapusan: Hapus Permanen (Super Admin Only, Tombstone + Audit Preserved, Shared-File Safe)
  app.delete('/api/doc-center/documents/:id/permanent', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (user.role !== 'super_admin') {
      res.status(403).json({ error: 'Hanya Super Admin yang berwenang melakukan penghapusan permanen dokumen.', code: 403 });
      return;
    }
    const db = getDb();
    const docId = String(req.params.id);
    const reason = String(req.body?.reason || '').trim();
    const confirmPhrase = String(req.body?.confirmPhrase || '').trim();

    if (confirmPhrase !== 'HAPUS PERMANEN') {
      res.status(422).json({
        error: 'Ketik frasa konfirmasi "HAPUS PERMANEN" secara tepat untuk melanjutkan penghapusan permanen.',
        code: 422,
      });
      return;
    }
    if (reason.length < 5) {
      res.status(422).json({ error: 'Alasan penghapusan permanen wajib diisi minimal 5 karakter.', code: 422 });
      return;
    }

    const row = db.prepare('SELECT * FROM official_documents WHERE id = ? LIMIT 1').get(docId) as
      | Record<string, unknown>
      | undefined;
    if (!row) {
      res.status(404).json({ error: 'Dokumen tidak ditemukan atau telah dihapus permanen.', code: 404 });
      return;
    }
    if (!row.deleted_at) {
      res.status(409).json({
        error: 'Dokumen harus dipindahkan ke Tempat Sampah terlebih dahulu sebelum dapat dihapus permanen.',
        code: 409,
      });
      return;
    }

    const now = new Date().toISOString();
    let fileCleanupSummary: { deletedFileIds: string[]; keptSharedFileIds: string[]; unlinkableStoredNames: string[] } = {
      deletedFileIds: [],
      keptSharedFileIds: [],
      unlinkableStoredNames: [],
    };

    db.exec('BEGIN IMMEDIATE;');
    try {
      const freshRow = db.prepare('SELECT * FROM official_documents WHERE id = ? LIMIT 1').get(docId) as
        | Record<string, unknown>
        | undefined;
      if (!freshRow || !freshRow.deleted_at) {
        db.exec('ROLLBACK;');
        res.status(409).json({ error: 'Status dokumen berubah dan tidak berada di Tempat Sampah.', code: 409 });
        return;
      }

      const depCheck = checkOfficialDocumentDependencies(db, freshRow);
      if (depCheck.blockers.length > 0) {
        db.exec('ROLLBACK;');
        res.status(409).json({
          error: depCheck.blockers.map((b) => b.detail).join(' '),
          blockers: depCheck.blockers,
          code: 409,
        });
        return;
      }

      const candidateFileIds = collectCandidateFileIdsForOfficialDoc(db, docId, freshRow);
      const tombSha = freshRow.final_pdf_sha256
        ? String(freshRow.final_pdf_sha256)
        : freshRow.active_file_sha256
        ? String(freshRow.active_file_sha256)
        : null;

      // Preserve permanent verification tombstone so QR/URL/hash checks remain "dihapus" & number is never reused
      db.prepare(
        `INSERT INTO deleted_document_tombstones (
          id, document_id, verification_id, document_number, document_kind, title, file_sha256,
          delete_stage, deleted_reason, deleted_by_id, deleted_by_name, deleted_at, retention_until,
          restored_at, restored_by, purged_at, purged_by_id, purged_by_name, purged_reason, metadata_json, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 'permanent', ?, ?, ?, ?, ?, NULL, NULL, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(document_id) DO UPDATE SET
          verification_id = excluded.verification_id,
          document_number = excluded.document_number,
          document_kind = excluded.document_kind,
          title = excluded.title,
          file_sha256 = excluded.file_sha256,
          delete_stage = 'permanent',
          restored_at = NULL,
          restored_by = NULL,
          purged_at = excluded.purged_at,
          purged_by_id = excluded.purged_by_id,
          purged_by_name = excluded.purged_by_name,
          purged_reason = excluded.purged_reason,
          updated_at = excluded.updated_at`
      ).run(
        crypto.randomUUID(),
        docId,
        String(freshRow.verification_id),
        freshRow.document_number ? String(freshRow.document_number) : null,
        freshRow.document_kind ? String(freshRow.document_kind) : null,
        String(freshRow.title || ''),
        tombSha,
        String(freshRow.deleted_reason || reason),
        freshRow.deleted_by ? String(freshRow.deleted_by) : user.id,
        freshRow.deleted_by_name ? String(freshRow.deleted_by_name) : user.fullName,
        String(freshRow.deleted_at || now),
        freshRow.deleted_retention_until ? String(freshRow.deleted_retention_until) : null,
        now,
        user.id,
        user.fullName,
        reason,
        JSON.stringify({
          issuerName: freshRow.issuer_name,
          unitOrRegion: freshRow.unit_or_region,
          reissuedFromId: freshRow.reissued_from_id || null,
          replacedById: freshRow.replaced_by_id || null,
        }),
        now,
        now
      );

      // Remove child document records (while KEEPING document_audit_logs, audit_logs, document_access_logs & tombstones intact)
      db.prepare('DELETE FROM document_versions WHERE document_id = ?').run(docId);
      db.prepare('DELETE FROM document_attachments WHERE document_id = ?').run(docId);
      db.prepare('DELETE FROM document_submissions WHERE document_id = ?').run(docId);
      db.prepare('DELETE FROM document_approvals WHERE document_id = ?').run(docId);
      db.prepare('DELETE FROM document_signatures WHERE document_id = ?').run(docId);
      db.prepare('DELETE FROM document_verifications WHERE document_id = ?').run(docId);
      db.prepare('DELETE FROM official_document_signers WHERE document_id = ?').run(docId);
      db.prepare("DELETE FROM document_share_links WHERE doc_source = 'official_documents' AND document_id = ?").run(docId);
      try {
        db.prepare('DELETE FROM documents WHERE id = ?').run(`leg-${docId}`);
      } catch {
        // ignore
      }

      // Clear any soft replacement backlinks if another doc referenced this row only as replaced_by_id
      db.prepare('UPDATE official_documents SET replaced_by_id = NULL WHERE replaced_by_id = ?').run(docId);

      // Delete primary document record
      db.prepare('DELETE FROM official_documents WHERE id = ?').run(docId);

      // Clean ONLY truly unreferenced stored_files inside the same transaction
      fileCleanupSummary = purgeUnusedStoredFilesInsideTx(db, candidateFileIds);

      writeDocumentAudit(db, {
        documentId: docId,
        action: 'PERMANENT_DELETE_OFFICIAL_DOCUMENT',
        fromStatus: 'deleted_soft',
        toStatus: 'deleted_permanent',
        actorId: user.id,
        actorName: user.fullName,
        actorRole: user.role,
        note: reason,
        metadata: {
          verificationId: freshRow.verification_id,
          documentNumber: freshRow.document_number,
          deletedFileIds: fileCleanupSummary.deletedFileIds,
          keptSharedFileIds: fileCleanupSummary.keptSharedFileIds,
        },
      });
      writeAuditLog(
        db,
        user,
        'PERMANENT_DELETE_OFFICIAL_DOCUMENT',
        'official_documents',
        String(freshRow.verification_id),
        'berhasil',
        reason,
        {
          before: {
            title: freshRow.title,
            documentNumber: freshRow.document_number,
            status: freshRow.status,
          },
          reason,
          riskLevel: 'high',
        }
      );

      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }

    // Safely unlink orphaned physical files ONLY after DB commit succeeded
    const unlinkedFiles = unlinkStoredNamesSafelyAfterCommit(fileCleanupSummary.unlinkableStoredNames);

    res.json({
      ok: true,
      permanentlyDeleted: true,
      documentId: docId,
      verificationId: String(row.verification_id),
      deletedFileCount: unlinkedFiles.length,
      keptSharedFileCount: fileCleanupSummary.keptSharedFileIds.length,
    });
  });

  // Daftar Gabungan Riwayat Hidup Dokumen: Aktif, Dicabut, Tempat Sampah & Dihapus Permanen (Filter Pencarian, Status, Tanggal, Penerbit)
  app.get('/api/doc-center/lifecycle-history', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const q = String(req.query.q || '').trim().toLowerCase();
    const stageFilter = String(req.query.lifecycleStage || '').trim();
    const dateFrom = String(req.query.dateFrom || '').trim();
    const dateTo = String(req.query.dateTo || '').trim();
    const issuerFilter = String(req.query.issuer || '').trim().toLowerCase();

    const activeAndTrashRows = db
      .prepare('SELECT * FROM official_documents ORDER BY updated_at DESC LIMIT 600')
      .all() as Record<string, unknown>[];

    const tombstones = db
      .prepare("SELECT * FROM deleted_document_tombstones WHERE delete_stage = 'permanent' ORDER BY purged_at DESC LIMIT 300")
      .all() as Record<string, unknown>[];

    const isSuperAdmin = user.role === 'super_admin';
    const isAdminOrStaff = ['super_admin', 'wakil_super_admin', 'sekretariat_nasional', 'pengurus_nasional'].includes(user.role);

    const items: Record<string, unknown>[] = [];

    for (const r of activeAndTrashRows) {
      if (!canUserAccessOfficialDoc(user, r, db) && !isAdminOrStaff) continue;
      const isDeleted = Boolean(r.deleted_at);
      const st = String(r.status || 'draft');
      const lifecycleStage: 'aktif' | 'dicabut' | 'sampah' = isDeleted
        ? 'sampah'
        : st === 'dicabut'
        ? 'dicabut'
        : 'aktif';

      const kind = String(r.document_kind) as OfficialDocumentKind;
      const def = DOC_TYPE_MAP.get(kind);
      const actorName = isDeleted
        ? String(r.deleted_by_name || r.deleted_by || 'Administrator')
        : st === 'dicabut'
        ? String(r.revoked_by_name || r.approved_by_name || r.issuer_name || '')
        : String(r.approved_by_name || r.issuer_name || '');
      const eventAt = isDeleted
        ? String(r.deleted_at || r.updated_at)
        : st === 'dicabut'
        ? String(r.revoked_at || r.updated_at)
        : String(r.issued_at || r.updated_at || r.created_at);
      const reason = isDeleted
        ? r.deleted_reason
          ? String(r.deleted_reason)
          : null
        : st === 'dicabut'
        ? r.revocation_reason_public
          ? String(r.revocation_reason_public)
          : null
        : null;

      const hasNumberOrPublished = ['diterbitkan', 'dicabut'].includes(st) || Boolean(r.document_number);
      const canEditThis = canUserEditOfficialDoc(user, r);

      items.push({
        id: String(r.id),
        documentId: String(r.id),
        verificationId: String(r.verification_id),
        documentNumber: r.document_number ? String(r.document_number) : null,
        documentKind: kind,
        documentKindLabel: def?.label ?? kind,
        title: String(r.title || ''),
        status: st,
        lifecycleStage,
        issuerName: String(r.issuer_name || ''),
        unitOrRegion: String(r.unit_or_region || 'Nasional'),
        actorName: actorName || null,
        eventAt,
        reason,
        retentionUntil: r.deleted_retention_until ? String(r.deleted_retention_until) : null,
        reissuedFromId: r.reissued_from_id ? String(r.reissued_from_id) : null,
        reissuedFromNumber: r.reissued_from_number ? String(r.reissued_from_number) : null,
        replacedById: r.replaced_by_id ? String(r.replaced_by_id) : null,
        replacedByNumber: r.replaced_by_number ? String(r.replaced_by_number) : null,
        replacedByVerificationId: r.replaced_by_verification_id ? String(r.replaced_by_verification_id) : null,
        canRevoke: !isDeleted && isSuperAdmin && st === 'diterbitkan',
        canReissue: !isDeleted && (isSuperAdmin || canEditThis) && ['dicabut', 'kedaluwarsa'].includes(st),
        canSoftDelete: !isDeleted && (hasNumberOrPublished ? isSuperAdmin : isSuperAdmin || canEditThis),
        canRestoreFromTrash: isDeleted && (hasNumberOrPublished ? isSuperAdmin : isSuperAdmin || canEditThis),
        canPermanentDelete: isDeleted && isSuperAdmin,
      });
    }

    if (isAdminOrStaff) {
      for (const t of tombstones) {
        const meta = parseJsonSafe<{ issuerName?: string; unitOrRegion?: string }>(t.metadata_json, {});
        const kind = String(t.document_kind || 'surat_resmi') as OfficialDocumentKind;
        const def = DOC_TYPE_MAP.get(kind);
        items.push({
          id: String(t.id),
          documentId: String(t.document_id),
          verificationId: String(t.verification_id),
          documentNumber: t.document_number ? String(t.document_number) : null,
          documentKind: kind,
          documentKindLabel: def?.label ?? kind,
          title: String(t.title || 'Dokumen Dihapus Permanen'),
          status: 'dihapus_permanen',
          lifecycleStage: 'dihapus_permanen',
          issuerName: meta.issuerName || String(t.deleted_by_name || 'Administrator'),
          unitOrRegion: meta.unitOrRegion || 'Nasional',
          actorName: t.purged_by_name ? String(t.purged_by_name) : String(t.deleted_by_name || ''),
          eventAt: String(t.purged_at || t.updated_at || t.deleted_at),
          reason: t.purged_reason ? String(t.purged_reason) : t.deleted_reason ? String(t.deleted_reason) : null,
          retentionUntil: null,
          reissuedFromId: null,
          reissuedFromNumber: null,
          replacedById: null,
          replacedByNumber: null,
          replacedByVerificationId: null,
          canRevoke: false,
          canReissue: false,
          canSoftDelete: false,
          canRestoreFromTrash: false,
          canPermanentDelete: false,
        });
      }
    }

    const filtered = items
      .filter((item) => {
        if (stageFilter && String(item.lifecycleStage) !== stageFilter) return false;
        if (issuerFilter) {
          const iss = `${String(item.issuerName || '')} ${String(item.actorName || '')}`.toLowerCase();
          if (!iss.includes(issuerFilter)) return false;
        }
        const evDate = String(item.eventAt || '').slice(0, 10);
        if (dateFrom && evDate < dateFrom) return false;
        if (dateTo && evDate > dateTo) return false;
        if (!q) return true;
        return (
          String(item.title || '').toLowerCase().includes(q) ||
          String(item.documentNumber || '').toLowerCase().includes(q) ||
          String(item.verificationId || '').toLowerCase().includes(q) ||
          String(item.reason || '').toLowerCase().includes(q) ||
          String(item.issuerName || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => String(b.eventAt || '').localeCompare(String(a.eventAt || '')));

    const counts = {
      aktif: items.filter((i) => i.lifecycleStage === 'aktif').length,
      dicabut: items.filter((i) => i.lifecycleStage === 'dicabut').length,
      sampah: items.filter((i) => i.lifecycleStage === 'sampah').length,
      dihapus_permanen: items.filter((i) => i.lifecycleStage === 'dihapus_permanen').length,
    };

    res.json({ items: filtered, counts });
  });

  // Bulk Sertifikat dari File PDF Jadi (Upload ZIP atau Multi-PDF)
  app.post(
    '/api/doc-center/bulk-certificates/inspect-upload',
    requireAuth,
    bulkPdfMultiUpload.array('files', 50),
    async (req: AuthenticatedRequest, res: Response) => {
      const user = req.authUser!;
      if (!['super_admin', 'wakil_super_admin', 'sekretariat_nasional', 'pengurus_nasional'].includes(user.role)) {
        res.status(403).json({ error: 'Anda tidak berwenang mengunggah sertifikat massal.', code: 403 });
        return;
      }
      const uploadedFiles = (req.files as Express.Multer.File[] | undefined) || [];
      if (uploadedFiles.length === 0) {
        res.status(422).json({ error: 'Unggah 1 berkas ZIP berisi PDF atau beberapa berkas PDF.', code: 422 });
        return;
      }

      try {
        const db = getDb();
        const personnelRows = db
          .prepare(
            "SELECT id, full_name, member_number, province_code FROM personnel WHERE soft_deleted_at IS NULL AND archived_at IS NULL AND COALESCE(personnel_status, 'aktif') NOT IN ('berhenti', 'dikeluarkan')"
          )
          .all() as { id: string; full_name: string; member_number: string | null; province_code: string | null }[];
        const existingCertNumbers = new Set(
          (
            db
              .prepare("SELECT UPPER(document_number) AS num FROM official_documents WHERE document_number IS NOT NULL AND deleted_at IS NULL")
              .all() as { num: string }[]
          ).map((r) => r.num)
        );

      interface CandidateFile {
        fileName: string;
        buffer: Buffer;
        uploadMode: 'zip' | 'multi_pdf';
      }
      const candidates: CandidateFile[] = [];

      for (const f of uploadedFiles) {
        const lower = (f.originalname || '').toLowerCase();
        const isZip = lower.endsWith('.zip') || (f.buffer.length >= 4 && f.buffer[0] === 0x50 && f.buffer[1] === 0x4b && f.buffer[2] === 0x03 && f.buffer[3] === 0x04);
        if (isZip && uploadedFiles.length === 1 && lower.endsWith('.zip')) {
          try {
            const zip = await JSZip.loadAsync(f.buffer);
            const entries = Object.values(zip.files).filter((e) => !e.dir && !e.name.startsWith('__MACOSX/'));
            if (entries.length > 60) {
              res.status(422).json({ error: 'Arsip ZIP melebihi batas maksimal 60 berkas.', code: 422 });
              return;
            }
            let totalUncompressed = 0;
            for (const entry of entries) {
              const ext = path.extname(entry.name).toLowerCase();
              const baseName = path.basename(entry.name);
              if (ext !== '.pdf') {
                candidates.push({ fileName: baseName, buffer: Buffer.alloc(0), uploadMode: 'zip' });
                continue;
              }
              const buf = await entry.async('nodebuffer');
              totalUncompressed += buf.length;
              if (totalUncompressed > 60 * 1024 * 1024) {
                res.status(422).json({ error: 'Ukuran total ekstrak ZIP melebihi batas aman 60 MB.', code: 422 });
                return;
              }
              candidates.push({ fileName: baseName, buffer: buf, uploadMode: 'zip' });
            }
          } catch {
            res.status(422).json({ error: 'Berkas ZIP rusak atau tidak dapat diekstrak aman.', code: 422 });
            return;
          }
        } else {
          candidates.push({ fileName: path.basename(f.originalname || 'sertifikat.pdf'), buffer: f.buffer, uploadMode: 'multi_pdf' });
        }
      }

      const defaultCategory = String(req.body?.defaultCategory || 'Pelatihan & Kepemimpinan').trim();
      const defaultIssuedDate = String(req.body?.defaultIssuedDate || new Date().toISOString().slice(0, 10)).trim();
      const seenBatchCertNums = new Set<string>();
      const sessionId = crypto.randomUUID();
      const items: Record<string, unknown>[] = [];
      const stagedBuffers: Record<string, string> = {};

      for (let idx = 0; idx < candidates.length; idx += 1) {
        const c = candidates[idx];
        const itemKey = `${sessionId}:${idx}`;
        const ext = path.extname(c.fileName).toLowerCase();
        const isPdfMagic = c.buffer.length >= 16 && c.buffer.subarray(0, 5).toString('ascii') === '%PDF-';

        if (ext !== '.pdf' || !isPdfMagic) {
          items.push({
            itemKey,
            fileName: c.fileName,
            recipientName: '',
            matchedPersonnelId: null,
            matchedMemberNumber: null,
            certificateNumber: null,
            category: defaultCategory,
            issuedDate: defaultIssuedDate,
            confidenceScore: 0,
            matchMethod: 'unmapped',
            verificationStatus: 'tidak_valid',
            mappingStatus: 'invalid_file',
            errorReason: 'Bukan berkas PDF yang valid (%PDF-).',
          });
          continue;
        }

        const extracted = await extractPdfStructuredData(c.buffer);
        if (!extracted.validPdf) {
          items.push({
            itemKey,
            fileName: c.fileName,
            recipientName: '',
            matchedPersonnelId: null,
            matchedMemberNumber: null,
            certificateNumber: null,
            category: defaultCategory,
            issuedDate: defaultIssuedDate,
            confidenceScore: 0,
            matchMethod: 'unmapped',
            verificationStatus: 'tidak_valid',
            mappingStatus: 'invalid_file',
            errorReason: extracted.warnings[0] || 'Berkas PDF korup atau terenkripsi.',
          });
          continue;
        }

        const detectedCertNumber = extracted.documentNumber || extracted.detectedNumbers[0] || null;
        const cleanFileStem = c.fileName
          .replace(/\.pdf$/i, '')
          .replace(/sertifikat|certificate|dpbi|[-_]+/gi, ' ')
          .replace(/\s+/g, ' ')
          .trim();
        const candidateName = (extracted.applicantName || cleanFileStem || '').trim();

        let matchedPerson: (typeof personnelRows)[number] | undefined;
        let matchMethod: 'member_number' | 'name' | 'certificate_number' | 'unmapped' = 'unmapped';
        let confidence = 0;

        // 1. Check member_number in text or filename
        for (const p of personnelRows) {
          if (p.member_number && (c.fileName.includes(p.member_number) || extracted.summarySnippet.includes(p.member_number))) {
            matchedPerson = p;
            matchMethod = 'member_number';
            confidence = 95;
            break;
          }
        }
        // 2. Check existing certificate number match
        if (!matchedPerson && detectedCertNumber && existingCertNumbers.has(detectedCertNumber.toUpperCase())) {
          matchMethod = 'certificate_number';
          confidence = 85;
        }
        // 3. Check exact/confident name match (>= 2 tokens matched)
        if (!matchedPerson && candidateName.length >= 4 && !extracted.isScanned) {
          const candLow = candidateName.toLowerCase();
          matchedPerson = personnelRows.find((p) => {
            const pLow = p.full_name.toLowerCase();
            return pLow === candLow || (pLow.length >= 6 && (candLow.includes(pLow) || pLow.includes(candLow)));
          });
          if (matchedPerson) {
            matchMethod = 'name';
            confidence = matchedPerson.full_name.toLowerCase() === candLow ? 92 : 76;
          }
        } else if (!matchedPerson && cleanFileStem.length >= 5) {
          const stemLow = cleanFileStem.toLowerCase();
          const exactStemMatch = personnelRows.find((p) => p.full_name.toLowerCase() === stemLow);
          if (exactStemMatch) {
            matchedPerson = exactStemMatch;
            matchMethod = 'name';
            confidence = 88;
          }
        }

        const isDup = Boolean(
          detectedCertNumber &&
            (existingCertNumbers.has(detectedCertNumber.toUpperCase()) || seenBatchCertNums.has(detectedCertNumber.toUpperCase()))
        );
        if (detectedCertNumber) seenBatchCertNums.add(detectedCertNumber.toUpperCase());

        let mappingStatus: 'mapped' | 'unmapped' | 'duplicate' | 'needs_review' = 'unmapped';
        if (isDup) mappingStatus = 'duplicate';
        else if (matchedPerson && confidence >= 75) mappingStatus = 'mapped';
        else if (extracted.isScanned || (candidateName && confidence < 75)) mappingStatus = 'needs_review';

        const savedStage = savePrivatePdfBuffer(db, {
          buffer: c.buffer,
          originalName: c.fileName,
          mimeType: 'application/pdf',
          moduleName: 'dokumen_resmi',
          uploadedBy: user.id,
          prefix: 'bulk-stage',
        });
        stagedBuffers[itemKey] = savedStage.fileId;

        items.push({
          itemKey,
          stagedFileId: savedStage.fileId,
          fileSha256: savedStage.fileSha256,
          fileName: c.fileName,
          recipientName: matchedPerson ? matchedPerson.full_name : extracted.isScanned ? '' : candidateName,
          matchedPersonnelId: matchedPerson?.id || null,
          matchedMemberNumber: matchedPerson?.member_number || null,
          certificateNumber: detectedCertNumber,
          category: defaultCategory,
          issuedDate: extracted.detectedDates[0] || defaultIssuedDate,
          confidenceScore: confidence,
          matchMethod,
          verificationStatus:
            !isDup && matchedPerson && detectedCertNumber ? 'siap_diterbitkan' : 'perlu_pemeriksaan',
          mappingStatus,
          isScanned: extracted.isScanned,
          errorReason: isDup
            ? `Nomor sertifikat ${detectedCertNumber} duplikat atau sudah terdaftar.`
            : extracted.isScanned
            ? 'PDF hasil scan; isi nama & nomor sertifikat secara manual.'
            : null,
        });
      }

      const summary = {
        totalFiles: items.length,
        mappedCount: items.filter((i) => i.mappingStatus === 'mapped').length,
        unmappedCount: items.filter((i) => i.mappingStatus === 'unmapped').length,
        duplicateCount: items.filter((i) => i.mappingStatus === 'duplicate').length,
        invalidCount: items.filter((i) => i.mappingStatus === 'invalid_file').length,
        needsReviewCount: items.filter((i) => i.mappingStatus === 'needs_review').length,
      };

        res.json({ ok: true, sessionId, summary, items });
      } catch (err) {
        res.status(500).json({ error: err instanceof Error ? err.message : 'Gagal memeriksa berkas sertifikat massal.', code: 500 });
      }
    }
  );

  app.post('/api/doc-center/bulk-certificates/commit-upload', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!['super_admin', 'wakil_super_admin', 'sekretariat_nasional', 'pengurus_nasional'].includes(user.role)) {
      res.status(403).json({ error: 'Anda tidak berwenang menyimpan sertifikat massal.', code: 403 });
      return;
    }
    const db = getDb();
    const rawItems = Array.isArray(req.body?.items) ? req.body.items : [];
    if (rawItems.length === 0) {
      res.status(422).json({ error: 'Tidak ada item sertifikat untuk disimpan.', code: 422 });
      return;
    }

    const canAuthorizeVerification = ['super_admin', 'wakil_super_admin', 'sekretariat_nasional'].includes(user.role);
    const now = new Date().toISOString();
    const results: { fileName: string; id?: string; verificationId?: string; status: string; skippedReason?: string }[] = [];

    db.exec('BEGIN IMMEDIATE;');
    try {
      for (const raw of rawItems as Record<string, unknown>[]) {
        const fileName = String(raw.fileName || 'sertifikat.pdf');
        const stagedFileId = String(raw.stagedFileId || '').trim();
        const recipientName = String(raw.recipientName || '').trim();
        const certNo = raw.certificateNumber ? String(raw.certificateNumber).trim() : null;
        const category = String(raw.category || 'Sertifikat Kegiatan').trim();
        const issuedDate = String(raw.issuedDate || now.slice(0, 10)).trim();
        const matchedPersonnelId = raw.matchedPersonnelId ? String(raw.matchedPersonnelId).trim() : null;

        if (!stagedFileId || !recipientName) {
          results.push({ fileName, status: 'skipped', skippedReason: 'Nama penerima atau berkas PDF tidak lengkap.' });
          continue;
        }

        const sfRow = db.prepare('SELECT id, checksum_sha256, original_name FROM stored_files WHERE id = ?').get(stagedFileId) as
          | { id: string; checksum_sha256: string; original_name: string }
          | undefined;
        if (!sfRow) {
          results.push({ fileName, status: 'skipped', skippedReason: 'Berkas PDF sementara tidak ditemukan.' });
          continue;
        }

        if (certNo) {
          const dup = db
            .prepare("SELECT id FROM official_documents WHERE UPPER(document_number) = UPPER(?) AND deleted_at IS NULL LIMIT 1")
            .get(certNo);
          if (dup) {
            results.push({ fileName, status: 'skipped', skippedReason: `Nomor ${certNo} sudah terdaftar.` });
            continue;
          }
        }

        const docId = crypto.randomUUID();
        const verificationId = generateVerificationId('sertifikat');
        // Never blindly mark as verified unless authorized issuer AND both recipient & valid number exist
        const verifiedReady = canAuthorizeVerification && Boolean(certNo) && recipientName.length >= 2;
        const lifecycleStatus: OfficialDocumentLifecycleStatus = verifiedReady
          ? 'diterbitkan'
          : 'menunggu_persetujuan_super_admin';

        const resolvedBulkRecip = resolveExactCertificateRecipient(db, {
          recipientPersonnelId: matchedPersonnelId,
          recipientName,
        });
        const ownerUserId = resolvedBulkRecip.userId || user.id;

        db.prepare(
          `INSERT INTO official_documents (
            id, verification_id, document_number, document_kind, type_code, title, subject, description,
            issued_date, issuer_user_id, issuer_name, signer_name, signer_title,
            unit_or_region, recipient_name, recipient_personnel_id, status, current_version,
            active_file_id, active_file_name, active_file_sha256,
            final_file_id, final_file_name, final_pdf_sha256,
            signature_trust_level, signature_placement_json, inspection_status, inspection_report_json,
            public_preview_allowed, private_scope, classification, document_origin, file_kind, watermark_enabled,
            owner_user_id, approved_by_id, approved_by_name, approved_at, issued_at, created_at, updated_at
          ) VALUES (?, ?, ?, 'sertifikat', 'BULK', ?, ?, ?, ?, ?, ?, ?, ?, 'Nasional', ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, 'internal_approval', ?, ?, ?, ?, 'organisasi', 'internal', 'eksternal', 'pdf', 0, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          docId,
          verificationId,
          certNo,
          `Sertifikat ${category} — ${recipientName}`,
          category,
          `Sertifikat massal diunggah langsung (${fileName}) untuk ${recipientName}.`,
          issuedDate,
          user.id,
          user.fullName,
          user.fullName,
          user.roleLabel,
          recipientName,
          resolvedBulkRecip.personnelId,
          lifecycleStatus,
          sfRow.id,
          fileName,
          sfRow.checksum_sha256,
          verifiedReady ? sfRow.id : null,
          verifiedReady ? fileName : null,
          verifiedReady ? sfRow.checksum_sha256 : null,
          JSON.stringify(DEFAULT_SIGNATURE_PLACEMENT_LANDSCAPE),
          verifiedReady ? 'Terverifikasi dari Unggahan PDF Jadi' : 'Menunggu Verifikasi Admin',
          JSON.stringify({ summary: 'Sertifikat PDF jadi diimpor melalui unggahan massal.' }),
          verifiedReady ? 1 : 0,
          ownerUserId,
          verifiedReady ? user.id : null,
          verifiedReady ? user.fullName : null,
          verifiedReady ? now : null,
          verifiedReady ? now : null,
          now,
          now
        );

        if (verifiedReady && resolvedBulkRecip.userId && resolvedBulkRecip.userId !== user.id) {
          createNotificationIdempotent(db, {
            userId: resolvedBulkRecip.userId,
            title: 'Sertifikat Resmi Tersedia di Profil',
            message: `Sertifikat "${category}" (${certNo}) telah diverifikasi dan terhubung ke akun Anda.`,
            category: 'dokumen',
            targetPath: '/profil',
            eventKey: `cert-bulk-issued:${docId}:${resolvedBulkRecip.userId}`,
          });
        }

        db.prepare(
          `INSERT INTO document_verifications (id, document_id, verification_id, document_number, verify_url, final_pdf_sha256, is_public_active, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          crypto.randomUUID(),
          docId,
          verificationId,
          certNo,
          buildVerificationUrl(verificationId),
          sfRow.checksum_sha256,
          verifiedReady ? 1 : 0,
          now,
          now
        );

        writeDocumentAudit(db, {
          documentId: docId,
          action: verifiedReady ? 'BULK_PDF_CERT_ISSUED' : 'BULK_PDF_CERT_STAGED',
          toStatus: lifecycleStatus,
          versionNumber: 1,
          actorId: user.id,
          actorName: user.fullName,
          actorRole: user.role,
          note: `Penerima: ${recipientName}${certNo ? ` · No: ${certNo}` : ' · Tanpa nomor'}`,
        });

        results.push({ fileName, id: docId, verificationId, status: lifecycleStatus });
      }
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      res.status(500).json({ error: err instanceof Error ? err.message : 'Gagal menyimpan sertifikat massal.' });
      return;
    }

    writeAuditLog(db, user, 'COMMIT_BULK_PDF_CERTIFICATES', 'official_documents', `${results.length} files`, 'berhasil');
    res.status(201).json({
      ok: true,
      savedCount: results.filter((r) => r.status !== 'skipped').length,
      skippedCount: results.filter((r) => r.status === 'skipped').length,
      results,
    });
  });

  // =========================================================================
  // E. PORTAL DOKUMEN PUBLIK & PUSTAKA SOP (SINGLE SOURCE OF TRUTH, STRICT RBAC)
  // =========================================================================
  function isPubliclySafeLegacyDoc(row: Record<string, unknown>): boolean {
    if (row.deleted_at || row.soft_deleted_at) return false;
    const access = String(row.access_level || 'internal_semua').toLowerCase();
    if (access !== 'publik') return false;
    const cat = String(row.category || '').toLowerCase();
    const title = String(row.title || '').toLowerCase();
    // Never expose internal RAB / budget / confidential docs publicly
    if (cat.includes('rab') || cat.includes('anggaran') || title.includes('rab ') || cat.includes('keuangan privat')) {
      return false;
    }
    return true;
  }

  function isPubliclySafeOfficialDoc(row: Record<string, unknown>): boolean {
    if (row.deleted_at) return false;
    const st = String(row.status || '');
    if (!['diterbitkan', 'dicabut'].includes(st)) return false;
    const isPub = Number(row.is_public_portal || 0) === 1 || String(row.classification || '') === 'publik';
    if (!isPub) return false;
    const kind = String(row.document_kind || '').toLowerCase();
    if (kind === 'rab' || kind === 'lpj_keuangan') return false;
    return true;
  }

  function mapPublicItemFromLegacy(row: Record<string, unknown>) {
    const slug = String(row.slug || toSafeDocumentSlug(`${String(row.title || row.id)}-${String(row.id).slice(0, 6)}`));
    const isSop = String(row.category || '').toLowerCase().includes('sop');
    return {
      id: String(row.id),
      source: 'documents' as const,
      slug,
      title: String(row.title || ''),
      documentNumber: row.document_number ? String(row.document_number) : String(row.reference_number || ''),
      category: String(row.category || 'Dokumen Organisasi'),
      isSop,
      sopVersion: row.sop_version ? String(row.sop_version) : isSop ? String(row.version || '1.0') : null,
      effectiveDate: row.effective_date ? String(row.effective_date) : String(row.created_at || '').slice(0, 10),
      unitBidang: String(row.unit_bidang || 'Sekretariat Nasional'),
      summary: String(row.summary || ''),
      status: String(row.verification_status || 'terverifikasi'),
      isRevoked: false,
      revocationReasonPublic: null,
      verificationId: null,
      fileAvailable: Boolean(row.file_id || row.file_name),
      directPath: isSop ? `/sop/${slug}` : `/dokumen/${slug}`,
      pdfUrl: `/api/public/documents/${encodeURIComponent(slug)}/pdf`,
      publishedAt: String(row.verified_at || row.created_at),
    };
  }

  function mapPublicItemFromOfficial(row: Record<string, unknown>) {
    const slug = String(row.slug || toSafeDocumentSlug(String(row.verification_id || row.document_number || row.id)));
    const kind = String(row.document_kind || 'surat_resmi');
    const def = DOC_TYPE_MAP.get(kind as OfficialDocumentKind);
    const isSop = kind === 'sop' || String(row.public_category || '').toLowerCase().includes('sop');
    const isRevoked = String(row.status) === 'dicabut';
    return {
      id: String(row.id),
      source: 'official_documents' as const,
      slug,
      title: String(row.title || ''),
      documentNumber: row.document_number ? String(row.document_number) : null,
      category: String(row.public_category || def?.label || kind),
      isSop,
      sopVersion: row.sop_version ? String(row.sop_version) : isSop ? `v${String(row.current_version || 1)}.0` : null,
      effectiveDate: row.effective_date ? String(row.effective_date) : String(row.issued_date || ''),
      unitBidang: String(row.unit_or_region || 'Nasional'),
      summary: String(row.subject || row.description || ''),
      status: isRevoked ? 'dicabut' : 'diterbitkan',
      isRevoked,
      revocationReasonPublic: isRevoked ? (row.revocation_reason_public ? String(row.revocation_reason_public) : 'Dokumen dicabut resmi.') : null,
      verificationId: String(row.verification_id),
      fileAvailable: Boolean(!isRevoked && (row.final_file_id || row.active_file_id)),
      directPath: isSop ? `/sop/${slug}` : `/dokumen/${slug}`,
      pdfUrl: !isRevoked ? `/api/public/documents/${encodeURIComponent(slug)}/pdf` : null,
      publishedAt: String(row.issued_at || row.updated_at || row.created_at),
    };
  }

  function listUnifiedPublicDocsAndSops(db: DatabaseSync, opts?: { onlySop?: boolean; category?: string; q?: string }) {
    const legacyRows = db.prepare('SELECT * FROM documents WHERE deleted_at IS NULL AND soft_deleted_at IS NULL ORDER BY created_at DESC').all() as Record<string, unknown>[];
    const officialRows = db.prepare('SELECT * FROM official_documents WHERE deleted_at IS NULL ORDER BY COALESCE(issued_at, updated_at) DESC').all() as Record<string, unknown>[];

    const seenKeys = new Set<string>();
    const combined: ReturnType<typeof mapPublicItemFromOfficial | typeof mapPublicItemFromLegacy>[] = [];

    for (const r of officialRows) {
      if (!isPubliclySafeOfficialDoc(r)) continue;
      const item = mapPublicItemFromOfficial(r);
      seenKeys.add(item.id);
      if (r.legacy_document_id) seenKeys.add(String(r.legacy_document_id));
      combined.push(item);
    }

    for (const r of legacyRows) {
      if (!isPubliclySafeLegacyDoc(r)) continue;
      if (seenKeys.has(String(r.id))) continue;
      combined.push(mapPublicItemFromLegacy(r));
    }

    return combined.filter((item) => {
      if (opts?.onlySop && !item.isSop) return false;
      if (opts?.category && opts.category !== 'all' && !item.category.toLowerCase().includes(opts.category.toLowerCase())) {
        return false;
      }
      if (opts?.q) {
        const needle = opts.q.toLowerCase();
        return (
          item.title.toLowerCase().includes(needle) ||
          String(item.documentNumber || '').toLowerCase().includes(needle) ||
          item.category.toLowerCase().includes(needle) ||
          item.unitBidang.toLowerCase().includes(needle)
        );
      }
      return true;
    });
  }

  app.get('/api/public/documents', (req: Request, res: Response) => {
    const db = getDb();
    const q = String(req.query.q || '').trim();
    const category = String(req.query.category || '').trim();
    const items = listUnifiedPublicDocsAndSops(db, { category, q });
    res.json({ items });
  });

  app.get('/api/public/sop', (req: Request, res: Response) => {
    const db = getDb();
    const q = String(req.query.q || '').trim();
    const category = String(req.query.category || '').trim();
    const items = listUnifiedPublicDocsAndSops(db, { onlySop: true, category, q });
    res.json({ items });
  });

  const handlePublicDocDetailBySlug = (req: Request, res: Response, onlySop = false) => {
    const db = getDb();
    const slug = String(req.params.slug || '').trim();
    if (!slug) {
      res.status(400).json({ error: 'Slug dokumen tidak valid.' });
      return;
    }

    const officialRow = db
      .prepare(
        `SELECT * FROM official_documents
         WHERE (slug = ? OR id = ? OR verification_id = ?) AND deleted_at IS NULL LIMIT 1`
      )
      .get(slug, slug, slug) as Record<string, unknown> | undefined;

    if (officialRow) {
      if (!isPubliclySafeOfficialDoc(officialRow)) {
        const hasSession = Boolean((req as AuthenticatedRequest).authUser || req.cookies?.satu_dpbi_session);
        res.status(hasSession ? 403 : 401).json({
          error: hasSession
            ? 'Dokumen ini bersifat internal/terbatas dan tidak dipublikasikan ke portal publik.'
            : 'Dokumen bersifat privat/internal. Masuk dengan akun berwenang untuk mengakses.',
          code: hasSession ? 403 : 401,
          restricted: true,
        });
        return;
      }
      const mapped = mapPublicItemFromOfficial(officialRow);
      if (onlySop && !mapped.isSop) {
        res.status(404).json({ error: 'SOP publik tidak ditemukan.', code: 404 });
        return;
      }
      res.json({ ok: true, document: mapped });
      return;
    }

    const legacyRow = db
      .prepare('SELECT * FROM documents WHERE (slug = ? OR id = ? OR reference_number = ?) AND deleted_at IS NULL LIMIT 1')
      .get(slug, slug, slug) as Record<string, unknown> | undefined;

    if (legacyRow) {
      if (!isPubliclySafeLegacyDoc(legacyRow)) {
        const hasSession = Boolean((req as AuthenticatedRequest).authUser || req.cookies?.satu_dpbi_session);
        res.status(hasSession ? 403 : 401).json({
          error: hasSession
            ? 'Dokumen ini berstatus privat/internal dan tidak tersedia secara publik.'
            : 'Dokumen bersifat privat. Silakan masuk terlebih dahulu.',
          code: hasSession ? 403 : 401,
          restricted: true,
        });
        return;
      }
      const mapped = mapPublicItemFromLegacy(legacyRow);
      if (onlySop && !mapped.isSop) {
        res.status(404).json({ error: 'SOP publik tidak ditemukan.', code: 404 });
        return;
      }
      res.json({ ok: true, document: mapped });
      return;
    }

    res.status(404).json({ error: 'Dokumen publik tidak ditemukan.', code: 404 });
  };

  app.get('/api/public/documents/:slug', (req: Request, res: Response) => handlePublicDocDetailBySlug(req, res, false));
  app.get('/api/public/sop/:slug', (req: Request, res: Response) => handlePublicDocDetailBySlug(req, res, true));

  app.get('/api/public/documents/:slug/pdf', (req: Request, res: Response) => {
    const db = getDb();
    const slug = String(req.params.slug || '').trim();
    const officialRow = db
      .prepare(
        `SELECT * FROM official_documents
         WHERE (slug = ? OR id = ? OR verification_id = ?) AND deleted_at IS NULL LIMIT 1`
      )
      .get(slug, slug, slug) as Record<string, unknown> | undefined;

    if (officialRow) {
      if (!isPubliclySafeOfficialDoc(officialRow)) {
        res.status(403).json({ error: 'Berkas dokumen privat tidak dapat diakses tanpa otorisasi.', code: 403 });
        return;
      }
      if (String(officialRow.status) === 'dicabut') {
        res.status(410).json({ error: 'Dokumen ini telah dicabut resmi sehingga berkasnya tidak berlaku.', code: 410 });
        return;
      }
      const fileId = String(officialRow.final_file_id || officialRow.active_file_id || '');
      const loaded = fileId ? loadStoredFileBuffer(db, fileId) : null;
      if (!loaded) {
        res.status(404).json({ error: 'Berkas PDF belum tersedia.', code: 404 });
        return;
      }
      const dl = req.query.download === '1';
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader(
        'Content-Disposition',
        `${dl ? 'attachment' : 'inline'}; filename="${path.basename(String(officialRow.final_file_name || `${slug}.pdf`)).replace(/"/g, '')}"`
      );
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.send(loaded.buffer);
      return;
    }

    const legacyRow = db
      .prepare('SELECT * FROM documents WHERE (slug = ? OR id = ?) AND deleted_at IS NULL LIMIT 1')
      .get(slug, slug) as Record<string, unknown> | undefined;
    if (legacyRow) {
      if (!isPubliclySafeLegacyDoc(legacyRow)) {
        res.status(403).json({ error: 'Berkas dokumen privat tidak dapat diakses secara publik.', code: 403 });
        return;
      }
      const loaded = legacyRow.file_id ? loadStoredFileBuffer(db, String(legacyRow.file_id)) : null;
      if (!loaded) {
        res.status(404).json({ error: 'Berkas PDF dokumen belum diunggah ke penyimpanan.', code: 404 });
        return;
      }
      const dl = req.query.download === '1';
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader(
        'Content-Disposition',
        `${dl ? 'attachment' : 'inline'}; filename="${path.basename(String(legacyRow.file_name || `${slug}.pdf`)).replace(/"/g, '')}"`
      );
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.send(loaded.buffer);
      return;
    }

    res.status(404).json({ error: 'Dokumen publik tidak ditemukan.', code: 404 });
  });

  // =========================================================================
  // F. TAUTAN BERBAGI DOKUMEN TERKENDALI (SCOPED SHARE LINKS & AUDIT AKSES)
  // =========================================================================
  const VALID_SHARE_ROLES = new Set([
    'super_admin',
    'wakil_super_admin',
    'penanggung_jawab',
    'sekretariat_nasional',
    'pengurus_nasional',
    'koordinator_wilayah',
    'duta',
    'alumni',
  ]);

  function loadShareTargetDocument(
    db: DatabaseSync,
    docSource: 'documents' | 'official_documents',
    documentId: string
  ): Record<string, unknown> | undefined {
    if (docSource === 'official_documents') {
      return db
        .prepare('SELECT * FROM official_documents WHERE id = ? AND deleted_at IS NULL LIMIT 1')
        .get(documentId) as Record<string, unknown> | undefined;
    }
    return db
      .prepare('SELECT * FROM documents WHERE id = ? AND deleted_at IS NULL AND soft_deleted_at IS NULL LIMIT 1')
      .get(documentId) as Record<string, unknown> | undefined;
  }

  function canUserManageShareLink(
    user: NonNullable<AuthenticatedRequest['authUser']>,
    docSource: 'documents' | 'official_documents',
    row: Record<string, unknown>,
    db: DatabaseSync
  ): boolean {
    if (['super_admin', 'wakil_super_admin', 'sekretariat_nasional', 'pengurus_nasional'].includes(user.role)) {
      return true;
    }
    if (docSource === 'official_documents') {
      if (String(row.issuer_user_id || '') === user.id || String(row.owner_user_id || '') === user.id) {
        return true;
      }
      if (user.role === 'koordinator_wilayah' && user.provinceCode && String(row.province_code || '') === user.provinceCode) {
        return String(row.classification || 'internal') !== 'rahasia';
      }
      return canUserEditOfficialDoc(user, row);
    }
    if (String(row.created_by || '') === user.id) return true;
    if (user.role === 'koordinator_wilayah' && user.provinceCode && String(row.province_code || '') === user.provinceCode) {
      return String(row.access_level || 'internal_semua') !== 'rahasia';
    }
    const permDok = user.permissions?.dokumen || [];
    if (permDok.includes('publish') || permDok.includes('edit')) {
      return String(row.access_level || '') !== 'rahasia';
    }
    void db;
    return false;
  }

  function logShareDocumentAccess(
    db: DatabaseSync,
    params: {
      shareLinkId?: string | null;
      docSource: string;
      documentId: string;
      user?: NonNullable<AuthenticatedRequest['authUser']> | null;
      action: string;
      outcome: string;
      ip?: string;
    }
  ): void {
    try {
      db.prepare(
        `INSERT INTO document_access_logs
         (id, share_link_id, doc_source, document_id, user_id, user_name, user_role, action, outcome, ip_hash, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        crypto.randomUUID(),
        params.shareLinkId || null,
        params.docSource,
        params.documentId,
        params.user?.id || null,
        params.user?.fullName || null,
        params.user?.role || null,
        params.action,
        params.outcome,
        params.ip ? sha256(params.ip).slice(0, 24) : null,
        new Date().toISOString()
      );
    } catch {
      // ignore non-critical audit failure
    }
  }

  function mapShareLinkRow(row: Record<string, unknown>) {
    const nowMs = Date.now();
    const revokedAt = row.revoked_at ? String(row.revoked_at) : null;
    const expiresAt = row.expires_at ? String(row.expires_at) : null;
    const isExpired = Boolean(expiresAt && Number.isFinite(Date.parse(expiresAt)) && Date.parse(expiresAt) <= nowMs);
    return {
      id: String(row.id),
      docSource: String(row.doc_source) as 'documents' | 'official_documents',
      documentId: String(row.document_id),
      tokenPrefix: String(row.token_prefix),
      visibilityMode: String(row.visibility_mode || 'login') as 'public' | 'login' | 'role',
      allowedRoles: parseJsonSafe<string[]>(row.allowed_roles_json, []),
      expiresAt,
      revokedAt,
      revokedBy: row.revoked_by ? String(row.revoked_by) : null,
      isActive: !revokedAt && !isExpired,
      isExpired,
      accessCount: Number(row.access_count || 0),
      lastAccessedAt: row.last_accessed_at ? String(row.last_accessed_at) : null,
      createdById: String(row.created_by_id),
      createdByName: String(row.created_by_name),
      createdAt: String(row.created_at),
    };
  }

  const handleCreateShareLink = (docSource: 'documents' | 'official_documents') => (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    const db = getDb();
    const documentId = String(req.params.id || '').trim();
    const targetDoc = loadShareTargetDocument(db, docSource, documentId);
    if (!targetDoc) {
      res.status(404).json({ error: 'Dokumen tidak ditemukan.' });
      return;
    }
    if (!canUserManageShareLink(user, docSource, targetDoc, db)) {
      res.status(403).json({ error: 'Anda tidak memiliki izin membuat tautan berbagi untuk dokumen ini.' });
      return;
    }

    const b = req.body ?? {};
    const visibilityMode = ['public', 'login', 'role'].includes(String(b.visibilityMode || 'login'))
      ? (String(b.visibilityMode || 'login') as 'public' | 'login' | 'role')
      : 'login';

    const docClass = docSource === 'official_documents' ? String(targetDoc.classification || 'internal') : String(targetDoc.access_level || 'internal_semua');
    if (visibilityMode === 'public' && docClass === 'rahasia' && user.role !== 'super_admin') {
      res.status(403).json({ error: 'Dokumen berklasifikasi rahasia tidak dapat dibagikan sebagai tautan publik terbuka.' });
      return;
    }

    let allowedRoles: string[] = [];
    if (visibilityMode === 'role') {
      const rawRoles = Array.isArray(b.allowedRoles) ? b.allowedRoles : [];
      allowedRoles = rawRoles
        .map((r: unknown) => String(r || '').trim())
        .filter((r: string) => VALID_SHARE_ROLES.has(r));
      if (allowedRoles.length === 0) {
        res.status(422).json({ error: 'Pilih minimal satu peran DPBI yang diizinkan membuka tautan khusus peran.' });
        return;
      }
    }

    let expiresAt: string | null = null;
    if (b.expiresAt) {
      const parsed = Date.parse(String(b.expiresAt));
      if (!Number.isFinite(parsed) || parsed <= Date.now()) {
        res.status(422).json({ error: 'Tanggal kedaluwarsa tautan harus lebih besar dari waktu sekarang.' });
        return;
      }
      expiresAt = new Date(parsed).toISOString();
    } else if (b.expiresInDays !== undefined && b.expiresInDays !== null && b.expiresInDays !== '') {
      const days = Number(b.expiresInDays);
      if (!Number.isFinite(days) || days <= 0 || days > 365) {
        res.status(422).json({ error: 'Masa berlaku tautan harus antara 1 hingga 365 hari.' });
        return;
      }
      expiresAt = new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
    }

    const rawToken = crypto.randomBytes(24).toString('base64url');
    const tokenHash = sha256(rawToken);
    const tokenPrefix = rawToken.slice(0, 10);
    const linkId = `dshare-${crypto.randomUUID().slice(0, 10)}`;
    const now = new Date().toISOString();

    db.prepare(
      `INSERT INTO document_share_links
       (id, doc_source, document_id, token_hash, token_prefix, visibility_mode, allowed_roles_json, expires_at, created_by_id, created_by_name, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      linkId,
      docSource,
      documentId,
      tokenHash,
      tokenPrefix,
      visibilityMode,
      JSON.stringify(allowedRoles),
      expiresAt,
      user.id,
      user.fullName,
      now
    );

    logShareDocumentAccess(db, {
      shareLinkId: linkId,
      docSource,
      documentId,
      user,
      action: 'create_share_link',
      outcome: 'created',
      ip: req.ip,
    });

    writeAuditLog(db, user, 'CREATE_DOCUMENT_SHARE_LINK', docSource, documentId, 'berhasil', `mode=${visibilityMode} prefix=${tokenPrefix}`);
    const origin = `${String(req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim()}://${String(req.headers['x-forwarded-host'] || req.get('host') || 'satu.dutapelajarberbudaya.web.id').split(',')[0].trim()}`;
    const sharePath = `/share/dokumen/${rawToken}`;

    res.status(201).json({
      ok: true,
      link: {
        id: linkId,
        docSource,
        documentId,
        tokenPrefix,
        visibilityMode,
        allowedRoles,
        expiresAt,
        isActive: true,
        isExpired: false,
        accessCount: 0,
        createdById: user.id,
        createdByName: user.fullName,
        createdAt: now,
      },
      sharePath,
      shareUrl: `${origin.replace(/\/$/, '')}${sharePath}`,
    });
  };

  const handleListShareLinks = (docSource: 'documents' | 'official_documents') => (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    const db = getDb();
    const documentId = String(req.params.id || '').trim();
    const targetDoc = loadShareTargetDocument(db, docSource, documentId);
    if (!targetDoc) {
      res.status(404).json({ error: 'Dokumen tidak ditemukan.' });
      return;
    }
    if (!canUserManageShareLink(user, docSource, targetDoc, db)) {
      res.status(403).json({ error: 'Anda tidak memiliki izin mengelola tautan berbagi dokumen ini.' });
      return;
    }
    const links = (
      db
        .prepare('SELECT * FROM document_share_links WHERE doc_source = ? AND document_id = ? ORDER BY created_at DESC')
        .all(docSource, documentId) as Record<string, unknown>[]
    ).map(mapShareLinkRow);

    const accessLogs = db
      .prepare('SELECT id, share_link_id, user_id, user_name, user_role, action, outcome, created_at FROM document_access_logs WHERE doc_source = ? AND document_id = ? ORDER BY created_at DESC LIMIT 30')
      .all(docSource, documentId);

    res.json({ links, accessLogs });
  };

  app.post('/api/documents/:id/share-links', requireAuth, handleCreateShareLink('documents'));
  app.get('/api/documents/:id/share-links', requireAuth, handleListShareLinks('documents'));
  app.post('/api/official-documents/:id/share-links', requireAuth, handleCreateShareLink('official_documents'));
  app.get('/api/official-documents/:id/share-links', requireAuth, handleListShareLinks('official_documents'));

  app.delete('/api/documents/share-links/:linkId', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    const db = getDb();
    const linkId = String(req.params.linkId || '').trim();
    const row = db.prepare('SELECT * FROM document_share_links WHERE id = ? LIMIT 1').get(linkId) as Record<string, unknown> | undefined;
    if (!row) {
      res.status(404).json({ error: 'Tautan berbagi tidak ditemukan.' });
      return;
    }
    const isAdminOrCreator =
      String(row.created_by_id) === user.id ||
      ['super_admin', 'wakil_super_admin', 'sekretariat_nasional', 'pengurus_nasional'].includes(user.role);
    if (!isAdminOrCreator) {
      res.status(403).json({ error: 'Anda tidak berwenang mencabut tautan berbagi ini.' });
      return;
    }
    const now = new Date().toISOString();
    db.prepare('UPDATE document_share_links SET revoked_at = ?, revoked_by = ? WHERE id = ?').run(now, user.fullName, linkId);
    logShareDocumentAccess(db, {
      shareLinkId: linkId,
      docSource: String(row.doc_source),
      documentId: String(row.document_id),
      user,
      action: 'revoke_share_link',
      outcome: 'revoked',
      ip: req.ip,
    });
    writeAuditLog(db, user, 'REVOKE_DOCUMENT_SHARE_LINK', String(row.doc_source), String(row.document_id), 'berhasil', `link=${linkId}`);
    res.json({ ok: true, revokedAt: now });
  });

  function resolveShareTokenAccess(
    req: Request,
    res: Response,
    token: string,
    action: 'view_share_metadata' | 'stream_share_pdf'
  ):
    | {
        ok: true;
        db: DatabaseSync;
        link: Record<string, unknown>;
        docSource: 'documents' | 'official_documents';
        docRow: Record<string, unknown>;
        authUser: NonNullable<AuthenticatedRequest['authUser']> | null;
      }
    | { ok: false } {
    const db = getDb();
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');

    const cleanToken = String(token || '').trim();
    if (!cleanToken || cleanToken.length < 16) {
      res.status(404).json({ error: 'Tautan berbagi dokumen tidak valid.', code: 404 });
      return { ok: false };
    }

    const link = db
      .prepare('SELECT * FROM document_share_links WHERE token_hash = ? LIMIT 1')
      .get(sha256(cleanToken)) as Record<string, unknown> | undefined;
    if (!link) {
      res.status(404).json({ error: 'Tautan berbagi dokumen tidak ditemukan atau sudah dihapus.', code: 404 });
      return { ok: false };
    }

    const docSource = String(link.doc_source) === 'official_documents' ? 'official_documents' : 'documents';
    const documentId = String(link.document_id);
    const linkId = String(link.id);
    const optionalSession = resolveOptionalAuth(req as AuthenticatedRequest, res);
    const authUser = optionalSession && 'user' in optionalSession ? optionalSession.user : null;

    if (link.revoked_at) {
      logShareDocumentAccess(db, { shareLinkId: linkId, docSource, documentId, user: authUser, action, outcome: 'denied_revoked', ip: req.ip });
      res.status(410).json({ error: 'Tautan berbagi dokumen ini telah dicabut oleh pengelola.', code: 410 });
      return { ok: false };
    }

    if (link.expires_at && Number.isFinite(Date.parse(String(link.expires_at))) && Date.parse(String(link.expires_at)) <= Date.now()) {
      logShareDocumentAccess(db, { shareLinkId: linkId, docSource, documentId, user: authUser, action, outcome: 'denied_expired', ip: req.ip });
      res.status(410).json({ error: 'Masa berlaku tautan berbagi dokumen ini telah berakhir.', code: 410 });
      return { ok: false };
    }

    const visibilityMode = String(link.visibility_mode || 'login');
    const allowedRoles = parseJsonSafe<string[]>(link.allowed_roles_json, []);

    if (visibilityMode === 'login' && !authUser) {
      logShareDocumentAccess(db, { shareLinkId: linkId, docSource, documentId, user: null, action, outcome: 'denied_unauthenticated', ip: req.ip });
      res.status(401).json({
        error: 'Dokumen ini memerlukan akun SATU DPBI yang masuk untuk dilihat.',
        code: 401,
        requiresAuth: true,
        visibilityMode,
      });
      return { ok: false };
    }

    if (visibilityMode === 'role') {
      if (!authUser) {
        logShareDocumentAccess(db, { shareLinkId: linkId, docSource, documentId, user: null, action, outcome: 'denied_unauthenticated', ip: req.ip });
        res.status(401).json({
          error: 'Masuk terlebih dahulu untuk memverifikasi peran akses dokumen ini.',
          code: 401,
          requiresAuth: true,
          visibilityMode,
        });
        return { ok: false };
      }
      if (authUser.role !== 'super_admin' && !allowedRoles.includes(authUser.role)) {
        logShareDocumentAccess(db, { shareLinkId: linkId, docSource, documentId, user: authUser, action, outcome: 'denied_forbidden_role', ip: req.ip });
        res.status(403).json({
          error: 'Peran akun Anda tidak memiliki izin membuka dokumen yang dibagikan melalui tautan ini.',
          code: 403,
          visibilityMode,
          requiredRoles: allowedRoles,
        });
        return { ok: false };
      }
    }

    const docRow = loadShareTargetDocument(db, docSource, documentId);
    if (!docRow) {
      logShareDocumentAccess(db, { shareLinkId: linkId, docSource, documentId, user: authUser, action, outcome: 'denied_missing_doc', ip: req.ip });
      res.status(404).json({ error: 'Dokumen terkait tidak lagi tersedia.', code: 404 });
      return { ok: false };
    }

    return { ok: true, db, link, docSource, docRow, authUser };
  }

  app.get('/api/public/share/:token', (req: Request, res: Response) => {
    const token = String(req.params.token || '').trim();
    const resolved = resolveShareTokenAccess(req, res, token, 'view_share_metadata');
    if (!resolved.ok) return;

    const { db, link, docSource, docRow, authUser } = resolved;
    const now = new Date().toISOString();
    db.prepare('UPDATE document_share_links SET access_count = access_count + 1, last_accessed_at = ? WHERE id = ?').run(now, String(link.id));
    logShareDocumentAccess(db, {
      shareLinkId: String(link.id),
      docSource,
      documentId: String(docRow.id),
      user: authUser,
      action: 'view_share_metadata',
      outcome: 'allowed',
      ip: req.ip,
    });

    const isOfficial = docSource === 'official_documents';
    const isRevokedDoc = isOfficial && String(docRow.status || '') === 'dicabut';
    const fileId = isOfficial ? String(docRow.final_file_id || docRow.active_file_id || '') : String(docRow.file_id || '');
    const fileAvailable = Boolean(!isRevokedDoc && fileId && loadStoredFileBuffer(db, fileId));

    res.json({
      ok: true,
      share: {
        id: String(link.id),
        visibilityMode: String(link.visibility_mode),
        allowedRoles: parseJsonSafe<string[]>(link.allowed_roles_json, []),
        expiresAt: link.expires_at ? String(link.expires_at) : null,
        accessCount: Number(link.access_count || 0) + 1,
        sharedByName: String(link.created_by_name),
      },
      document: {
        id: String(docRow.id),
        docSource,
        title: String(docRow.title || ''),
        documentNumber: isOfficial
          ? docRow.document_number
            ? String(docRow.document_number)
            : null
          : docRow.reference_number
          ? String(docRow.reference_number)
          : null,
        verificationId: isOfficial && docRow.verification_id ? String(docRow.verification_id) : null,
        category: isOfficial ? String(docRow.public_category || docRow.document_kind || 'Dokumen Resmi') : String(docRow.category || 'Dokumen'),
        unitOrRegion: isOfficial ? String(docRow.unit_or_region || 'Nasional') : String(docRow.unit_bidang || 'Sekretariat Nasional'),
        issuedDate: isOfficial ? String(docRow.issued_date || '') : String(docRow.created_at || '').slice(0, 10),
        signerName: isOfficial ? String(docRow.signer_name || '') : '',
        summary: isOfficial ? String(docRow.subject || docRow.description || '') : String(docRow.summary || ''),
        status: String(docRow.status || 'berlaku'),
        isRevoked: isRevokedDoc,
        fileAvailable,
        pdfUrl: fileAvailable ? `/api/public/share/${encodeURIComponent(token)}/pdf` : null,
      },
    });
  });

  app.get('/api/public/share/:token/pdf', (req: Request, res: Response) => {
    const token = String(req.params.token || '').trim();
    const resolved = resolveShareTokenAccess(req, res, token, 'stream_share_pdf');
    if (!resolved.ok) return;

    const { db, link, docSource, docRow, authUser } = resolved;
    const isOfficial = docSource === 'official_documents';
    if (isOfficial && String(docRow.status || '') === 'dicabut') {
      res.status(410).json({ error: 'Dokumen telah dicabut resmi sehingga berkas PDF tidak dapat diunduh.', code: 410 });
      return;
    }

    const fileId = isOfficial ? String(docRow.final_file_id || docRow.active_file_id || '') : String(docRow.file_id || '');
    const loaded = fileId ? loadStoredFileBuffer(db, fileId) : null;
    if (!loaded) {
      res.status(404).json({ error: 'Berkas PDF untuk dokumen ini belum tersedia.', code: 404 });
      return;
    }

    logShareDocumentAccess(db, {
      shareLinkId: String(link.id),
      docSource,
      documentId: String(docRow.id),
      user: authUser,
      action: req.query.download === '1' ? 'download_share_pdf' : 'view_share_pdf',
      outcome: 'allowed',
      ip: req.ip,
    });

    const dl = req.query.download === '1';
    const rawFileName = isOfficial
      ? String(docRow.final_file_name || docRow.active_file_name || `${docRow.id}.pdf`)
      : String(docRow.file_name || `${docRow.id}.pdf`);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `${dl ? 'attachment' : 'inline'}; filename="${path.basename(rawFileName).replace(/"/g, '')}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(loaded.buffer);
  });
}
