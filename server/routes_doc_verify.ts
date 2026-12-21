import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Express, Request, Response } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import multer from 'multer';
import { getDb, PRIVATE_STORAGE_DIR } from './db';
import { dispatchAutomationEvent } from './automationEngine';
import { sendTransactionalEmail } from './email';
import {
  allocateNextOfficialNumber,
  commitOfficialNumberSequence,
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
  limits: { fileSize: 10 * 1024 * 1024 },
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

function canUserAccessOfficialDoc(
  user: NonNullable<AuthenticatedRequest['authUser']>,
  row: Record<string, unknown>
): boolean {
  if (['super_admin', 'wakil_super_admin', 'penanggung_jawab'].includes(user.role)) return true;
  if (
    String(row.issuer_user_id) === user.id ||
    String(row.owner_user_id || '') === user.id ||
    String(row.signer_user_id || '') === user.id
  ) {
    return true;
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
  row: Record<string, unknown>
): boolean {
  if (user.role === 'super_admin') return true;
  if (user.role === 'koordinator_wilayah') {
    const docProv = row.province_code ? String(row.province_code).trim() : '';
    return Boolean(user.provinceCode && docProv && docProv === user.provinceCode);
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

function mapOfficialDocRow(row: Record<string, unknown>, user?: NonNullable<AuthenticatedRequest['authUser']>) {
  const kind = String(row.document_kind) as OfficialDocumentKind;
  const def = DOC_TYPE_MAP.get(kind);
  const placementFallback =
    def?.defaultOrientation === 'landscape'
      ? DEFAULT_SIGNATURE_PLACEMENT_LANDSCAPE
      : DEFAULT_SIGNATURE_PLACEMENT_PORTRAIT;

  return {
    id: String(row.id),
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
    batchCode: String(row.batch_code || ''),
    templateId: row.template_id ? String(row.template_id) : null,
    templateVersion: row.template_version ? Number(row.template_version) : null,
    batchId: row.batch_id ? String(row.batch_id) : null,
    status: String(row.status) as OfficialDocumentLifecycleStatus,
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
    canApprove: user ? canUserApproveOfficialDoc(user, row) : undefined,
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

          db.prepare(
            `INSERT INTO official_documents (
              id, verification_id, document_number, document_kind, type_code, title, subject, description,
              issued_date, issuer_user_id, issuer_name, signer_user_id, signer_name, signer_title,
              unit_or_region, recipient_name, batch_code, template_id, template_version, batch_id,
              status, current_version, active_file_id, active_file_name, active_file_sha256,
              final_file_id, final_file_name, final_pdf_sha256, signature_trust_level, signature_placement_json,
              inspection_status, inspection_report_json, public_preview_allowed, private_scope, owner_user_id,
              submitted_at, approved_by_id, approved_by_name, approved_at, signed_at, issued_at, created_at, updated_at
            ) VALUES (?, ?, ?, 'sertifikat', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'diterbitkan', 1, ?, ?, ?, ?, ?, ?, 'satu_dpbi_internal_tte', ?, ?, ?, 1, 'organisasi', ?, ?, ?, ?, ?, ?, ?, ?, ?)`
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
            String(batch.created_by_id),
            String(batch.created_at),
            batch.approved_by_id ? String(batch.approved_by_id) : signerUserId,
            batch.approved_by_name ? String(batch.approved_by_name) : signerName,
            nowIso,
            nowIso,
            nowIso,
            nowIso,
            nowIso
          );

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
      .prepare('SELECT * FROM official_documents WHERE verification_id = ? LIMIT 1')
      .get(cand) as Record<string, unknown> | undefined;
    if (byVid) return byVid;

    const byExactNo = db
      .prepare('SELECT * FROM official_documents WHERE UPPER(document_number) = UPPER(?) LIMIT 1')
      .get(cand) as Record<string, unknown> | undefined;
    if (byExactNo) return byExactNo;

    const slugCand = toSafeDocumentSlug(cand);
    const bySlugNo = db
      .prepare("SELECT * FROM official_documents WHERE REPLACE(UPPER(document_number), '/', '-') = UPPER(?) LIMIT 1")
      .get(slugCand) as Record<string, unknown> | undefined;
    if (bySlugNo) return bySlugNo;
  }
  return undefined;
}

function formatPublicVerifyApiPayload(
  payload: ReturnType<typeof buildPublicVerificationResponse>,
  row?: Record<string, unknown> | null,
  extra?: {
    checkedInput?: string | null;
    computedSha256?: string;
    matchedArtifactType?: 'final_pdf' | 'source_docx' | 'metadata_only' | null;
    statusHistory?: { label: string; status: string | null; occurredAt: string }[];
  }
) {
  let mappedStatus: 'valid' | 'dicabut' | 'kedaluwarsa' | 'belum_resmi' | 'tidak_ditemukan' | 'hash_mismatch';
  if (payload.verificationStatus === 'valid') mappedStatus = 'valid';
  else if (payload.verificationStatus === 'dicabut') mappedStatus = 'dicabut';
  else if (payload.verificationStatus === 'kedaluwarsa') mappedStatus = 'kedaluwarsa';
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
    qrSvgUrl: verId ? `/api/public/verify/${encodeURIComponent(verId)}/qr.svg` : undefined,
    qrPngUrl: verId ? `/api/public/verify/${encodeURIComponent(verId)}/qr.png` : undefined,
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
    const statusHistory = getPublicStatusHistory(db, row);
    res.json(
      formatPublicVerifyApiPayload(payload, row, {
        checkedInput: rawInput,
        statusHistory,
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
             WHERE sf.checksum_sha256 = ? LIMIT 1`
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
        .prepare('SELECT * FROM official_documents WHERE final_pdf_sha256 = ? LIMIT 1')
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
    const allRows = db.prepare('SELECT * FROM official_documents ORDER BY updated_at DESC').all() as Record<string, unknown>[];
    const visibleDocs = allRows.filter((r) => canUserAccessOfficialDoc(user, r));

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

  // Document List & Detail
  app.get('/api/doc-center/documents', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const statusFilter = String(req.query.status || '').trim();
    const kindFilter = String(req.query.kind || '').trim();
    const q = String(req.query.q || '').trim().toLowerCase();

    const rows = db.prepare('SELECT * FROM official_documents ORDER BY updated_at DESC').all() as Record<string, unknown>[];
    const filtered = rows
      .filter((r) => canUserAccessOfficialDoc(user, r))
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

    res.json({ documents: filtered.map((r) => mapOfficialDocRow(r, user)) });
  });

  app.get('/api/doc-center/documents/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const id = String(req.params.id);
    const row = db.prepare('SELECT * FROM official_documents WHERE id = ? OR verification_id = ? LIMIT 1').get(id, id) as
      | Record<string, unknown>
      | undefined;
    if (!row) {
      res.status(404).json({ error: 'Dokumen resmi tidak ditemukan.', code: 404 });
      return;
    }
    if (!canUserAccessOfficialDoc(user, row)) {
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
      document: mapOfficialDocRow(row, user),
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

    db.prepare(
      `INSERT INTO official_documents (
        id, verification_id, document_number, document_kind, type_code, activity_code, title, subject, description,
        issued_date, expires_at, issuer_user_id, issuer_name, signer_user_id, signer_name, signer_title,
        unit_or_region, province_code, recipient_name, batch_code, template_id, template_version,
        status, current_version, active_file_id, active_file_name, active_file_sha256,
        signature_trust_level, signature_placement_json, inspection_status, inspection_report_json,
        public_preview_allowed, private_scope, classification, document_origin, file_kind, watermark_enabled, letterhead_id, extra_payload_json, owner_user_id, submitted_at, created_at, updated_at
      ) VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, 'satu_dpbi_internal_tte', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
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
      user.id,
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
    const publicReason = String(req.body?.publicReason || '').trim();
    const internalReason = String(req.body?.internalReason || publicReason).trim();
    if (publicReason.length < 5) {
      res.status(422).json({ error: 'Alasan pencabutan untuk publik wajib diisi minimal 5 karakter.', code: 422 });
      return;
    }

    const row = db.prepare('SELECT * FROM official_documents WHERE id = ?').get(docId) as Record<string, unknown> | undefined;
    if (!row) {
      res.status(404).json({ error: 'Dokumen tidak ditemukan.', code: 404 });
      return;
    }
    if (String(row.status) !== 'diterbitkan') {
      res.status(409).json({ error: 'Hanya dokumen berstatus diterbitkan yang dapat dicabut.', code: 409 });
      return;
    }

    const now = new Date().toISOString();
    db.prepare(
      `UPDATE official_documents
       SET status = 'dicabut', public_preview_allowed = 0,
           revoked_by_id = ?, revoked_by_name = ?, revoked_at = ?,
           revocation_reason_public = ?, revocation_reason_internal = ?, updated_at = ?
       WHERE id = ?`
    ).run(user.id, user.fullName, now, publicReason, internalReason, now, docId);

    db.prepare('UPDATE document_verifications SET updated_at = ? WHERE document_id = ?').run(now, docId);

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

    res.json({
      ok: true,
      status: 'dicabut',
      documentNumber: row.document_number,
      revokedAt: now,
    });
  });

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
         ORDER BY created_at DESC LIMIT 300`
      )
      .all() as Record<string, unknown>[];

    const filtered = rows
      .filter((r) => canUserAccessOfficialDoc(user, r))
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
      .map((r) => mapOfficialDocRow(r, user));

    res.json({ certificates: filtered });
  });
}
