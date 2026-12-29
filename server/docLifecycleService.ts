import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { PRIVATE_STORAGE_DIR } from './db';
import {
  buildDeletedVerificationResponse,
  evaluateStoredFileDeletionSafety,
  extractVerificationIdFromInput,
  toSafeDocumentSlug,
  type PublicVerificationView,
} from '../src/lib/documentVerify';
import type {
  DocumentDependencyCheckResult,
  DocumentDependencyItem,
} from '../src/lib/types';

export interface DeletedTombstoneResolution {
  payload: PublicVerificationView;
  tombstoneRow?: Record<string, unknown>;
  softDeletedRow?: Record<string, unknown>;
}

function resolvePrivateStoragePath(storedName: string): string | null {
  const base = path.resolve(PRIVATE_STORAGE_DIR);
  const cleanName = path.basename(String(storedName || '').trim());
  if (!cleanName || cleanName === '.' || cleanName === '..') return null;
  const full = path.resolve(base, cleanName);
  if (!full.startsWith(base + path.sep)) return null;
  return full;
}

export function findDeletedTombstoneByPublicInput(
  db: DatabaseSync,
  rawInput: string
): DeletedTombstoneResolution | null {
  const cleanRaw = String(rawInput || '').replace(/[\x00-\x1f\x7f]/g, '').trim();
  if (!cleanRaw || cleanRaw.includes('..') || cleanRaw.length > 180) return null;

  const extracted = extractVerificationIdFromInput(cleanRaw);
  const candidates = Array.from(new Set([extracted, cleanRaw].filter((x) => x && !x.includes('..'))));

  for (const cand of candidates) {
    const slugCand = toSafeDocumentSlug(cand);

    // 1. Check deleted_document_tombstones (permanent OR active un-restored soft delete)
    try {
      const tombByVid = db
        .prepare(
          `SELECT * FROM deleted_document_tombstones
           WHERE (delete_stage = 'permanent' OR restored_at IS NULL)
             AND verification_id = ?
           ORDER BY updated_at DESC LIMIT 1`
        )
        .get(cand) as Record<string, unknown> | undefined;
      if (tombByVid) {
        return {
          tombstoneRow: tombByVid,
          payload: buildDeletedVerificationResponse({
            verificationId: String(tombByVid.verification_id || cand),
            documentNumber: tombByVid.document_number ? String(tombByVid.document_number) : null,
            queriedInput: cleanRaw,
            isPermanent: String(tombByVid.delete_stage) === 'permanent',
          }),
        };
      }

      const tombByNum = db
        .prepare(
          `SELECT * FROM deleted_document_tombstones
           WHERE (delete_stage = 'permanent' OR restored_at IS NULL)
             AND (UPPER(document_number) = UPPER(?) OR REPLACE(UPPER(document_number), '/', '-') = UPPER(?))
           ORDER BY updated_at DESC LIMIT 1`
        )
        .get(cand, slugCand) as Record<string, unknown> | undefined;
      if (tombByNum) {
        return {
          tombstoneRow: tombByNum,
          payload: buildDeletedVerificationResponse({
            verificationId: tombByNum.verification_id ? String(tombByNum.verification_id) : null,
            documentNumber: tombByNum.document_number ? String(tombByNum.document_number) : null,
            queriedInput: cleanRaw,
            isPermanent: String(tombByNum.delete_stage) === 'permanent',
          }),
        };
      }
    } catch {
      // ignore if tombstone table missing on pre-migration test DB
    }

    // 2. Fallback check soft-deleted official_documents row directly
    const softRow = db
      .prepare(
        `SELECT id, verification_id, document_number, deleted_at FROM official_documents
         WHERE deleted_at IS NOT NULL
           AND (verification_id = ? OR UPPER(document_number) = UPPER(?) OR REPLACE(UPPER(document_number), '/', '-') = UPPER(?))
         LIMIT 1`
      )
      .get(cand, cand, slugCand) as Record<string, unknown> | undefined;
    if (softRow) {
      return {
        softDeletedRow: softRow,
        payload: buildDeletedVerificationResponse({
          verificationId: softRow.verification_id ? String(softRow.verification_id) : null,
          documentNumber: softRow.document_number ? String(softRow.document_number) : null,
          queriedInput: cleanRaw,
          isPermanent: false,
        }),
      };
    }
  }

  return null;
}

export function findDeletedTombstoneBySha256(
  db: DatabaseSync,
  sha256Hex: string
): DeletedTombstoneResolution | null {
  const cleanHash = String(sha256Hex || '').trim().toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(cleanHash)) return null;

  try {
    const tomb = db
      .prepare(
        `SELECT * FROM deleted_document_tombstones
         WHERE (delete_stage = 'permanent' OR restored_at IS NULL)
           AND LOWER(file_sha256) = ?
         ORDER BY updated_at DESC LIMIT 1`
      )
      .get(cleanHash) as Record<string, unknown> | undefined;
    if (tomb) {
      return {
        tombstoneRow: tomb,
        payload: buildDeletedVerificationResponse({
          verificationId: tomb.verification_id ? String(tomb.verification_id) : null,
          documentNumber: tomb.document_number ? String(tomb.document_number) : null,
          queriedInput: cleanHash.slice(0, 16),
          isPermanent: String(tomb.delete_stage) === 'permanent',
        }),
      };
    }
  } catch {
    // ignore if pre-migration fixture
  }

  const softRow = db
    .prepare(
      `SELECT id, verification_id, document_number, deleted_at FROM official_documents
       WHERE deleted_at IS NOT NULL
         AND (LOWER(final_pdf_sha256) = ? OR LOWER(active_file_sha256) = ?)
       LIMIT 1`
    )
    .get(cleanHash, cleanHash) as Record<string, unknown> | undefined;
  if (softRow) {
    return {
      softDeletedRow: softRow,
      payload: buildDeletedVerificationResponse({
        verificationId: softRow.verification_id ? String(softRow.verification_id) : null,
        documentNumber: softRow.document_number ? String(softRow.document_number) : null,
        queriedInput: cleanHash.slice(0, 16),
        isPermanent: false,
      }),
    };
  }

  return null;
}

export function collectCandidateFileIdsForOfficialDoc(
  db: DatabaseSync,
  docId: string,
  row?: Record<string, unknown>
): string[] {
  const fileIds = new Set<string>();
  const targetRow =
    row ||
    (db.prepare('SELECT active_file_id, final_file_id FROM official_documents WHERE id = ?').get(docId) as
      | Record<string, unknown>
      | undefined);

  if (targetRow?.active_file_id) fileIds.add(String(targetRow.active_file_id));
  if (targetRow?.final_file_id) fileIds.add(String(targetRow.final_file_id));

  try {
    const versionRows = db
      .prepare('SELECT DISTINCT file_id FROM document_versions WHERE document_id = ? AND file_id IS NOT NULL')
      .all(docId) as { file_id: string }[];
    for (const v of versionRows) {
      if (v.file_id) fileIds.add(String(v.file_id));
    }
  } catch {
    // ignore
  }

  try {
    const attachRows = db
      .prepare('SELECT DISTINCT file_id FROM document_attachments WHERE document_id = ? AND file_id IS NOT NULL')
      .all(docId) as { file_id: string }[];
    for (const a of attachRows) {
      if (a.file_id) fileIds.add(String(a.file_id));
    }
  } catch {
    // ignore
  }

  return Array.from(fileIds);
}

/**
 * Counts active references to `fileId` across ALL database tables dynamically
 * (excluding internal `file_access_grants` metadata rows, which are cleaned when a stored_file is purged).
 */
export function countDatabaseReferencesToFileId(db: DatabaseSync, fileId: string): number {
  let refs = 0;
  const tables = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
    .all() as { name: string }[];

  for (const { name } of tables) {
    if (name === 'stored_files' || name === 'file_access_grants') continue;
    const cols = db.prepare(`PRAGMA table_info("${name.replace(/"/g, '""')}")`).all() as { name: string }[];
    for (const col of cols) {
      const colName = col.name;
      const isSingleFileCol = colName === 'file_id' || colName.endsWith('_file_id');
      const isJsonFileListCol = colName.endsWith('_file_ids_json');
      if (!isSingleFileCol && !isJsonFileListCol) continue;

      const safeTable = `"${name.replace(/"/g, '""')}"`;
      const safeCol = `"${colName.replace(/"/g, '""')}"`;
      if (isSingleFileCol) {
        const hit = db
          .prepare(`SELECT COUNT(*) AS cnt FROM ${safeTable} WHERE ${safeCol} = ?`)
          .get(fileId) as { cnt?: number } | undefined;
        refs += Number(hit?.cnt || 0);
      } else {
        const hit = db
          .prepare(`SELECT COUNT(*) AS cnt FROM ${safeTable} WHERE ${safeCol} LIKE ?`)
          .get(`%${fileId}%`) as { cnt?: number } | undefined;
        refs += Number(hit?.cnt || 0);
      }
    }
  }

  try {
    const sysHit = db
      .prepare("SELECT COUNT(*) AS cnt FROM system_settings WHERE key LIKE '%file_id%' AND value = ?")
      .get(fileId) as { cnt?: number } | undefined;
    refs += Number(sysHit?.cnt || 0);
  } catch {
    // ignore
  }

  return refs;
}

export function checkOfficialDocumentDependencies(
  db: DatabaseSync,
  row: Record<string, unknown>,
  options?: { excludeDocumentId?: string }
): DocumentDependencyCheckResult {
  const docId = String(row.id);
  const docNumber = row.document_number ? String(row.document_number) : '';
  const legacyDocId = row.legacy_document_id ? String(row.legacy_document_id) : '';
  const dependencies: DocumentDependencyItem[] = [];

  // 1. Public Portal SOP / Dokumen Publik
  if (Number(row.is_public_portal || 0) === 1 && String(row.status) === 'diterbitkan') {
    dependencies.push({
      module: 'public_sop_portal',
      label: 'Portal Dokumen Publik / SOP',
      severity: 'blocking',
      count: 1,
      detail: 'Dokumen ini sedang dipublikasikan di Portal SOP/Dokumen Publik. Cabut publikasi atau cabut dokumen terlebih dahulu.',
    });
  }

  // 2. Document Batch Items
  try {
    const batchRows = db
      .prepare(
        `SELECT bi.id, b.title AS batch_title, b.status AS batch_status
         FROM document_batch_items bi
         LEFT JOIN document_batches b ON b.id = bi.batch_id
         WHERE bi.assigned_document_id = ?`
      )
      .all(docId) as { id: string; batch_title?: string; batch_status?: string }[];
    if (batchRows.length > 0) {
      const hasActiveBatch = batchRows.some((b) =>
        ['diproses', 'selesai', 'menunggu_persetujuan'].includes(String(b.batch_status || ''))
      );
      dependencies.push({
        module: 'document_batches',
        label: 'Sertifikat Massal (Batch)',
        severity: hasActiveBatch ? 'blocking' : 'warning',
        count: batchRows.length,
        detail: `Tertaut pada ${batchRows.length} item batch (${batchRows[0].batch_title || 'Batch Sertifikat'}).`,
      });
    }
  } catch {
    // ignore
  }

  // 3. Replacement / Reissue Chain Children
  try {
    const childDocs = db
      .prepare(
        `SELECT id, title, status FROM official_documents
         WHERE reissued_from_id = ? AND deleted_at IS NULL`
      )
      .all(docId) as { id: string; title: string; status: string }[];
    if (childDocs.length > 0) {
      dependencies.push({
        module: 'reissue_lineage',
        label: 'Riwayat Penerbitan Ulang',
        severity: 'blocking',
        count: childDocs.length,
        detail: `Menjadi dokumen induk bagi ${childDocs.length} dokumen penerbitan ulang aktif ("${childDocs[0].title}").`,
      });
    }
  } catch {
    // ignore
  }

  // 4. Cross-Module References by documentNumber or file_id
  const candidateFiles = collectCandidateFileIdsForOfficialDoc(db, docId, row);
  let sharedFileCount = 0;

  if (docNumber) {
    try {
      const corrCnt = db
        .prepare(
          `SELECT COUNT(*) AS cnt FROM correspondence
           WHERE reference_number = ? OR subject LIKE ? OR summary LIKE ?`
        )
        .get(docNumber, `%${docNumber}%`, `%${docNumber}%`) as { cnt?: number } | undefined;
      if (Number(corrCnt?.cnt || 0) > 0) {
        dependencies.push({
          module: 'correspondence',
          label: 'Persuratan (Korespondensi)',
          severity: 'blocking',
          count: Number(corrCnt?.cnt || 0),
          detail: `Nomor dokumen ${docNumber} tercatat dalam ${corrCnt?.cnt} entri Persuratan.`,
        });
      }
    } catch {
      // ignore
    }

    try {
      const propCnt = db
        .prepare(
          `SELECT COUNT(*) AS cnt FROM proposals
           WHERE soft_deleted_at IS NULL AND (reference_number = ? OR title LIKE ?)`
        )
        .get(docNumber, `%${docNumber}%`) as { cnt?: number } | undefined;
      if (Number(propCnt?.cnt || 0) > 0) {
        dependencies.push({
          module: 'proposals',
          label: 'Proposal Kegiatan',
          severity: 'blocking',
          count: Number(propCnt?.cnt || 0),
          detail: `Tertaut pada ${propCnt?.cnt} proposal kegiatan aktif.`,
        });
      }
    } catch {
      // ignore
    }
  }

  if (legacyDocId) {
    try {
      const legRow = db
        .prepare('SELECT id, title FROM documents WHERE id = ? AND soft_deleted_at IS NULL LIMIT 1')
        .get(legacyDocId) as { id: string; title: string } | undefined;
      if (legRow) {
        dependencies.push({
          module: 'legacy_documents',
          label: 'Arsip Dokumen Terkait',
          severity: 'warning',
          count: 1,
          detail: `Terhubung dengan catatan arsip "${legRow.title}".`,
        });
      }
    } catch {
      // ignore
    }
  }

  // 5. Active Share Links (warning on soft-delete because soft-delete revokes them automatically)
  try {
    const shareCnt = db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM document_share_links
         WHERE doc_source = 'official_documents' AND document_id = ? AND revoked_at IS NULL`
      )
      .get(docId) as { cnt?: number } | undefined;
    if (Number(shareCnt?.cnt || 0) > 0) {
      dependencies.push({
        module: 'document_share_links',
        label: 'Tautan Berbagi Aktif',
        severity: 'warning',
        count: Number(shareCnt?.cnt || 0),
        detail: `${shareCnt?.cnt} tautan berbagi masih aktif dan akan otomatis dinonaktifkan saat dokumen dihapus.`,
      });
    }
  } catch {
    // ignore
  }

  // 6. Shared Physical File Check (non-blocking info — shared files will NEVER be deleted from disk)
  if (candidateFiles.length > 0) {
    for (const fid of candidateFiles) {
      // Count references outside this document's own official_documents / versions / attachments
      let totalRefs = countDatabaseReferencesToFileId(db, fid);
      // Subtract self-references inside this official_document so we measure external reuse accurately
      if (String(row.active_file_id || '') === fid) totalRefs = Math.max(0, totalRefs - 1);
      if (String(row.final_file_id || '') === fid) totalRefs = Math.max(0, totalRefs - 1);
      const selfVer = db
        .prepare('SELECT COUNT(*) AS cnt FROM document_versions WHERE document_id = ? AND file_id = ?')
        .get(docId, fid) as { cnt?: number } | undefined;
      totalRefs = Math.max(0, totalRefs - Number(selfVer?.cnt || 0));
      const selfAtt = db
        .prepare('SELECT COUNT(*) AS cnt FROM document_attachments WHERE document_id = ? AND file_id = ?')
        .get(docId, fid) as { cnt?: number } | undefined;
      totalRefs = Math.max(0, totalRefs - Number(selfAtt?.cnt || 0));
      try {
        const selfMirror = db
          .prepare('SELECT COUNT(*) AS cnt FROM documents WHERE id = ? AND file_id = ?')
          .get(`leg-${docId}`, fid) as { cnt?: number } | undefined;
        totalRefs = Math.max(0, totalRefs - Number(selfMirror?.cnt || 0));
      } catch {
        // ignore
      }
      if (options?.excludeDocumentId) {
        // already handled via docId
      }
      if (totalRefs > 0) {
        sharedFileCount += 1;
      }
    }
    if (sharedFileCount > 0) {
      dependencies.push({
        module: 'shared_stored_files',
        label: 'Berkas Fisik Digunakan Entitas Lain',
        severity: 'warning',
        count: sharedFileCount,
        detail: `${sharedFileCount} berkas fisik juga direferensikan oleh entitas lain dan akan tetap dipertahankan aman di penyimpanan.`,
      });
    }
  }

  const blockers = dependencies.filter((d) => d.severity === 'blocking');
  const warnings = dependencies.filter((d) => d.severity === 'warning');

  return {
    ok: blockers.length === 0,
    documentId: docId,
    canSoftDelete: blockers.length === 0,
    canPermanentDelete: blockers.length === 0,
    blockers,
    warnings,
    dependencies,
    sharedFileCount,
  };
}

/**
 * Removes truly unreferenced `stored_files` rows inside an active DB transaction,
 * and returns a list of physical `stored_name` files on disk to unlink ONLY AFTER `COMMIT`.
 */
export function purgeUnusedStoredFilesInsideTx(
  db: DatabaseSync,
  candidateFileIds: string[]
): {
  deletedFileIds: string[];
  keptSharedFileIds: string[];
  unlinkableStoredNames: string[];
} {
  const uniqueIds = Array.from(new Set(candidateFileIds.filter(Boolean)));
  if (uniqueIds.length === 0) {
    return { deletedFileIds: [], keptSharedFileIds: [], unlinkableStoredNames: [] };
  }

  const activeReferencesByFileId: Record<string, number> = {};
  const storedNameByFileId: Record<string, string | null> = {};
  const remainingStoredNameCounts: Record<string, number> = {};

  for (const fileId of uniqueIds) {
    activeReferencesByFileId[fileId] = countDatabaseReferencesToFileId(db, fileId);
    const sfRow = db
      .prepare('SELECT stored_name FROM stored_files WHERE id = ? LIMIT 1')
      .get(fileId) as { stored_name?: string } | undefined;
    const storedName = sfRow?.stored_name ? String(sfRow.stored_name) : null;
    storedNameByFileId[fileId] = storedName;
    if (storedName && remainingStoredNameCounts[storedName] === undefined) {
      const cntRow = db
        .prepare('SELECT COUNT(*) AS cnt FROM stored_files WHERE stored_name = ?')
        .get(storedName) as { cnt?: number } | undefined;
      remainingStoredNameCounts[storedName] = Number(cntRow?.cnt || 0);
    }
  }

  const plan = evaluateStoredFileDeletionSafety({
    targetFileIds: uniqueIds,
    activeReferencesByFileId,
    storedNameByFileId,
    remainingStoredNameCounts,
  });

  for (const fileId of plan.deletableFileIds) {
    try {
      db.prepare('DELETE FROM file_access_grants WHERE file_id = ?').run(fileId);
    } catch {
      // ignore if table absent
    }
    db.prepare('DELETE FROM stored_files WHERE id = ?').run(fileId);
  }

  return {
    deletedFileIds: plan.deletableFileIds,
    keptSharedFileIds: plan.keptSharedFileIds,
    unlinkableStoredNames: plan.unlinkableStoredNames,
  };
}

export function unlinkStoredNamesSafelyAfterCommit(storedNames: string[]): string[] {
  const unlinked: string[] = [];
  for (const name of storedNames) {
    const fullPath = resolvePrivateStoragePath(name);
    if (!fullPath) continue;
    try {
      if (fs.existsSync(fullPath)) {
        fs.unlinkSync(fullPath);
        unlinked.push(name);
      }
    } catch {
      // Best-effort post-commit unlink; orphan GC can sweep later if file handle busy
    }
  }
  return unlinked;
}
