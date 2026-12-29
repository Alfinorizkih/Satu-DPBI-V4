import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Express, Response } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import JSZip from 'jszip';
import { BACKUP_STORAGE_DIR, createWalSafeSqliteSnapshot, getDb, PRIVATE_STORAGE_DIR } from './db';
import {
  type AuthenticatedRequest,
  requireAuth,
  requirePermission,
  sha256,
  writeAuditLog,
} from './security';

interface TrashEntityConfig {
  table: string;
  label: string;
  titleCol: string;
  refCol: string;
  statusCol: string;
  provinceCol: string | null;
  extraWhere?: string;
  relationWarning?: string;
}

const TRASH_ENTITY_MAP: Record<string, TrashEntityConfig> = {
  proposal: {
    table: 'proposals',
    label: 'Proposal Kegiatan',
    titleCol: 'title',
    refCol: 'reference_number',
    statusCol: 'status',
    provinceCol: 'province_code',
    relationWarning: 'Memiliki keterkaitan potensial ke kalender kegiatan, tugas bertaut, dan riwayat LKL.',
  },
  lkl: {
    table: 'lkl_reports',
    label: 'Laporan Kegiatan (LKL)',
    titleCol: 'activity_name',
    refCol: 'reference_number',
    statusCol: 'status',
    provinceCol: 'province_code',
  },
  tugas: {
    table: 'tasks',
    label: 'Tugas Operasional',
    titleCol: 'title',
    refCol: 'reference_number',
    statusCol: 'status',
    provinceCol: 'province_code',
  },
  dokumen: {
    table: 'documents',
    label: 'Dokumen & SK',
    titleCol: 'title',
    refCol: 'document_number',
    statusCol: 'status',
    provinceCol: null,
  },
  pengumuman: {
    table: 'announcements',
    label: 'Pengumuman',
    titleCol: 'title',
    refCol: 'slug',
    statusCol: 'status',
    provinceCol: 'province_code',
  },
  berita: {
    table: 'blog_posts',
    label: 'Berita, Artikel & Opini',
    titleCol: 'title',
    refCol: 'slug',
    statusCol: 'status',
    provinceCol: 'province_code',
  },
  formulir: {
    table: 'dynamic_forms',
    label: 'Formulir Dinamis',
    titleCol: 'title',
    refCol: 'slug',
    statusCol: 'status',
    provinceCol: 'province_code',
    relationWarning: 'Kiriman responden pada formulir dapat terdampak bila formulir dihapus permanen.',
  },
  persuratan: {
    table: 'correspondence',
    label: 'Agenda Persuratan',
    titleCol: 'subject',
    refCol: 'reference_number',
    statusCol: 'status',
    provinceCol: 'province_code',
  },
  program_kerja: {
    table: 'flagship_programs',
    label: 'Program Kerja',
    titleCol: 'name',
    refCol: 'slug',
    statusCol: 'status',
    provinceCol: null,
    relationWarning: 'Proposal atau LKL bertaut tetap tersimpan meski program diarsipkan atau dipulihkan.',
  },
  grup_obrolan: {
    table: 'chat_rooms',
    label: 'Grup Obrolan',
    titleCol: 'name',
    refCol: 'slug',
    statusCol: 'room_type',
    provinceCol: 'scope_province_code',
    extraWhere: "COALESCE(room_kind, 'group') = 'group'",
    relationWarning: 'Penghapusan permanen akan menghapus ruang grup dari daftar obrolan aktif.',
  },
  channel_obrolan: {
    table: 'chat_rooms',
    label: 'Channel Resmi',
    titleCol: 'name',
    refCol: 'slug',
    statusCol: 'room_type',
    provinceCol: 'scope_province_code',
    extraWhere: "room_kind = 'channel'",
    relationWarning: 'Penghapusan permanen akan menghapus channel beserta publikasi di dalamnya.',
  },
  pesan_obrolan: {
    table: 'chat_messages',
    label: 'Pesan Obrolan',
    titleCol: 'body',
    refCol: 'sender_name',
    statusCol: 'message_type',
    provinceCol: null,
    relationWarning: 'Memulihkan pesan akan mengembalikannya ke utas obrolan terkait.',
  },
  galeri: {
    table: 'curated_gallery',
    label: 'Galeri Terkurasi',
    titleCol: 'title',
    refCol: 'photo_credit',
    statusCol: 'moderation_status',
    provinceCol: 'province_code',
    relationWarning: 'Memulihkan item galeri akan mengembalikannya ke daftar moderasi galeri.',
  },
  media: {
    table: 'stored_files',
    label: 'Pustaka Media',
    titleCol: 'original_name',
    refCol: 'module',
    statusCol: 'mime_type',
    provinceCol: null,
    extraWhere: "module IN ('editorial_media', 'curated_gallery', 'public_media', 'pengumuman', 'blog_media')",
    relationWarning: 'Penghapusan permanen menghapus catatan media yang sudah dipindahkan ke sampah.',
  },
};

function createPrePurgeBackupZip(db: DatabaseSync, actor: NonNullable<AuthenticatedRequest['authUser']>, note: string): string {
  fs.mkdirSync(BACKUP_STORAGE_DIR, { recursive: true });
  const now = new Date().toISOString();
  const safeStamp = now.replace(/[:.]/g, '-');
  const backupName = `pre-purge-${safeStamp}.zip`;
  const tmpSqlite = path.join(BACKUP_STORAGE_DIR, `tmp-${crypto.randomUUID()}.sqlite`);
  try {
    createWalSafeSqliteSnapshot(db, tmpSqlite);
    const zip = new JSZip();
    zip.file('database.sqlite', fs.readFileSync(tmpSqlite));
    zip.file(
      'manifest.json',
      JSON.stringify({ type: 'pre_purge_safety_backup', actor: actor.email, reason: note, createdAt: now }, null, 2)
    );
    // Use synchronous zip not available directly in JSZip, so we write snapshot sqlite atomically fallback if needed; wait JSZip generateAsync is async, handled in async route!
    return tmpSqlite;
  } catch (err) {
    if (fs.existsSync(tmpSqlite)) fs.unlinkSync(tmpSqlite);
    throw err;
  }
}

async function createAutomaticWalSafetyBackup(
  db: DatabaseSync,
  actor: NonNullable<AuthenticatedRequest['authUser']>,
  note: string
): Promise<{ id: string; backupName: string }> {
  const tmpSqlite = createPrePurgeBackupZip(db, actor, note);
  const now = new Date().toISOString();
  const backupName = `pre-purge-${now.replace(/[:.]/g, '-')}.zip`;
  const destZip = path.join(BACKUP_STORAGE_DIR, backupName);
  try {
    const zip = new JSZip();
    zip.file('database.sqlite', fs.readFileSync(tmpSqlite));
    zip.file(
      'manifest.json',
      JSON.stringify({ type: 'pre_purge_safety_backup', actor: actor.email, reason: note, createdAt: now }, null, 2)
    );
    const buf = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
    fs.writeFileSync(destZip, buf);
    const backupId = crypto.randomUUID();
    db.prepare(
      `INSERT INTO backups (id, backup_name, size_bytes, checksum_sha256, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(backupId, backupName, buf.length, sha256(buf), actor.fullName, now);
    return { id: backupId, backupName };
  } finally {
    if (fs.existsSync(tmpSqlite)) fs.unlinkSync(tmpSqlite);
  }
}

function buildFilteredQuery(
  cfg: TrashEntityConfig,
  mode: 'soft_delete' | 'archive' | 'restore' | 'permanent_purge',
  filter: Record<string, unknown>
): { whereSql: string; params: string[] } {
  const conds: string[] = [];
  const params: string[] = [];

  if (cfg.extraWhere) {
    conds.push(cfg.extraWhere);
  }

  if (mode === 'restore' || mode === 'permanent_purge') {
    conds.push('soft_deleted_at IS NOT NULL');
  } else {
    conds.push('soft_deleted_at IS NULL');
  }

  if (cfg.table === 'chat_messages' && (mode === 'permanent_purge' || mode === 'soft_delete')) {
    conds.push(
      "COALESCE(evidence_hold, 0) = 0 AND NOT EXISTS (SELECT 1 FROM chat_reports cr WHERE cr.message_id = chat_messages.id AND cr.status = 'menunggu')"
    );
  }
  if (cfg.table === 'chat_rooms' && (mode === 'permanent_purge' || mode === 'soft_delete')) {
    conds.push(
      "suspended_at IS NULL AND NOT EXISTS (SELECT 1 FROM chat_messages cm WHERE cm.room_id = chat_rooms.id AND (COALESCE(cm.evidence_hold, 0) = 1 OR EXISTS (SELECT 1 FROM chat_reports cr WHERE cr.message_id = cm.id AND cr.status = 'menunggu')))"
    );
  }

  if (filter.status && String(filter.status).trim()) {
    conds.push(`${cfg.statusCol} = ?`);
    params.push(String(filter.status).trim());
  }
  if (cfg.provinceCol && filter.provinceCode && String(filter.provinceCode).trim()) {
    conds.push(`${cfg.provinceCol} = ?`);
    params.push(String(filter.provinceCode).trim());
  }
  if (filter.olderThanDays && Number(filter.olderThanDays) > 0) {
    const cutoff = new Date(Date.now() - Number(filter.olderThanDays) * 86_400_000).toISOString();
    conds.push('created_at < ?');
    params.push(cutoff);
  }
  if (filter.dateFrom && String(filter.dateFrom).trim()) {
    conds.push('COALESCE(soft_deleted_at, created_at) >= ?');
    params.push(`${String(filter.dateFrom).trim()}T00:00:00.000Z`);
  }
  if (filter.dateTo && String(filter.dateTo).trim()) {
    conds.push('COALESCE(soft_deleted_at, created_at) <= ?');
    params.push(`${String(filter.dateTo).trim()}T23:59:59.999Z`);
  }
  if (filter.q && String(filter.q).trim()) {
    const like = `%${String(filter.q).trim().toLowerCase()}%`;
    conds.push(`(LOWER(COALESCE(${cfg.titleCol}, '')) LIKE ? OR LOWER(COALESCE(${cfg.refCol}, '')) LIKE ?)`);
    params.push(like, like);
  }

  return { whereSql: conds.join(' AND '), params };
}

export function registerTrashAndDraftRoutes(app: Express): void {
  // List soft-deleted items in Pusat Sampah
  app.get(
    '/api/system/trash',
    requireAuth,
    requirePermission('sistem', 'view'),
    (req: AuthenticatedRequest, res: Response) => {
      const db = getDb();
      const filterEntity = req.query.entityType ? String(req.query.entityType).trim() : '';
      const dateFrom = req.query.dateFrom ? String(req.query.dateFrom).trim() : '';
      const dateTo = req.query.dateTo ? String(req.query.dateTo).trim() : '';
      const q = req.query.q ? String(req.query.q).trim() : '';

      const items: Array<{
        entityType: string;
        entityLabel: string;
        id: string;
        reference: string;
        title: string;
        status: string;
        softDeletedAt: string;
        softDeletedBy: string;
        softDeletedReason: string;
      }> = [];

      for (const [entityType, cfg] of Object.entries(TRASH_ENTITY_MAP)) {
        if (filterEntity && filterEntity !== 'all' && entityType !== filterEntity) continue;
        const { whereSql, params } = buildFilteredQuery(cfg, 'restore', { dateFrom, dateTo, q });
        const rows = db
          .prepare(
            `SELECT id, ${cfg.refCol} AS ref_val, ${cfg.titleCol} AS title_val, ${cfg.statusCol} AS status_val,
                    soft_deleted_at, soft_deleted_by, soft_deleted_reason
             FROM ${cfg.table}
             WHERE ${whereSql}
             ORDER BY soft_deleted_at DESC
             LIMIT 100`
          )
          .all(...params) as Record<string, unknown>[];
        for (const r of rows) {
          items.push({
            entityType,
            entityLabel: cfg.label,
            id: String(r.id),
            reference: String(r.ref_val || r.id),
            title: String(r.title_val || '-').slice(0, 140),
            status: String(r.status_val || '-'),
            softDeletedAt: String(r.soft_deleted_at),
            softDeletedBy: String(r.soft_deleted_by || 'Sistem'),
            softDeletedReason: String(r.soft_deleted_reason || ''),
          });
        }
      }

      items.sort((a, b) => b.softDeletedAt.localeCompare(a.softDeletedAt));
      res.json({ items, categories: Object.entries(TRASH_ENTITY_MAP).map(([k, v]) => ({ key: k, label: v.label })) });
    }
  );

  // Pre-purge / pre-restore detail & relation impact preview
  app.get(
    '/api/system/trash/:entityType/:id/preview',
    requireAuth,
    requirePermission('sistem', 'view'),
    (req: AuthenticatedRequest, res: Response) => {
      const entityType = String(req.params.entityType);
      const cfg = TRASH_ENTITY_MAP[entityType];
      if (!cfg) {
        res.status(400).json({ error: 'Jenis entitas tidak valid.' });
        return;
      }
      const id = String(req.params.id);
      const db = getDb();
      const extraSql = cfg.extraWhere ? ` AND ${cfg.extraWhere}` : '';
      const row = db
        .prepare(
          `SELECT id, ${cfg.refCol} AS ref_val, ${cfg.titleCol} AS title_val, ${cfg.statusCol} AS status_val,
                  soft_deleted_at, soft_deleted_by, soft_deleted_reason
           FROM ${cfg.table} WHERE id = ?${extraSql} LIMIT 1`
        )
        .get(id) as Record<string, unknown> | undefined;
      if (!row) {
        res.status(404).json({ error: 'Data tidak ditemukan.' });
        return;
      }
      let relatedCounts: Record<string, number> = {};
      if (entityType === 'formulir') {
        const subCount = Number((db.prepare('SELECT COUNT(*) AS c FROM dynamic_form_submissions WHERE form_id = ?').get(id) as { c: number }).c || 0);
        relatedCounts = { kirimanResponden: subCount };
      } else if (entityType === 'grup_obrolan' || entityType === 'channel_obrolan') {
        const msgCount = Number((db.prepare('SELECT COUNT(*) AS c FROM chat_messages WHERE room_id = ?').get(id) as { c: number }).c || 0);
        relatedCounts = { pesanObrolan: msgCount };
      }
      res.json({
        entityType,
        entityLabel: cfg.label,
        id: String(row.id),
        reference: String(row.ref_val || row.id),
        title: String(row.title_val || '-'),
        status: String(row.status_val || '-'),
        softDeletedAt: row.soft_deleted_at ? String(row.soft_deleted_at) : null,
        softDeletedBy: String(row.soft_deleted_by || 'Sistem'),
        softDeletedReason: String(row.soft_deleted_reason || ''),
        relationWarning: cfg.relationWarning || null,
        relatedCounts,
        auditLogsPreserved: true,
      });
    }
  );

  // Move single record to Trash (Soft Delete)
  app.post(
    '/api/system/trash/:entityType/:id/soft-delete',
    requireAuth,
    requirePermission('sistem', 'manage'),
    (req: AuthenticatedRequest, res: Response) => {
      const entityType = String(req.params.entityType);
      const cfg = TRASH_ENTITY_MAP[entityType];
      if (!cfg) {
        res.status(400).json({ error: 'Jenis entitas tidak didukung untuk tempat sampah.' });
        return;
      }
      const id = String(req.params.id);
      const reason = String((req.body ?? {}).reason || 'Dipindahkan ke tempat sampah oleh pengelola').trim();
      const db = getDb();
      const now = new Date().toISOString();
      const upd = db
        .prepare(
          `UPDATE ${cfg.table}
           SET soft_deleted_at = ?, soft_deleted_by = ?, soft_deleted_reason = ?
           WHERE id = ? AND soft_deleted_at IS NULL`
        )
        .run(now, req.authUser!.fullName, reason.slice(0, 240), id);
      if (Number(upd.changes ?? 0) === 0) {
        res.status(404).json({ error: 'Data tidak ditemukan atau sudah berada di tempat sampah.' });
        return;
      }
      writeAuditLog(db, req.authUser!, 'SOFT_DELETE_RECORD', entityType, id, 'berhasil', reason);
      res.json({ ok: true, softDeletedAt: now });
    }
  );

  // Restore single record from Trash
  app.post(
    '/api/system/trash/:entityType/:id/restore',
    requireAuth,
    requirePermission('sistem', 'restore'),
    (req: AuthenticatedRequest, res: Response) => {
      const entityType = String(req.params.entityType);
      const cfg = TRASH_ENTITY_MAP[entityType];
      if (!cfg) {
        res.status(400).json({ error: 'Jenis entitas tidak valid.' });
        return;
      }
      const id = String(req.params.id);
      const db = getDb();
      const extraSql = cfg.extraWhere ? ` AND ${cfg.extraWhere}` : '';
      const clearCols =
        entityType === 'pesan_obrolan'
          ? 'soft_deleted_at = NULL, soft_deleted_by = NULL, soft_deleted_reason = NULL, deleted_at = NULL, deleted_by = NULL, deleted_reason = NULL'
          : entityType === 'media'
          ? 'is_archived = 0, soft_deleted_at = NULL, soft_deleted_by = NULL, soft_deleted_reason = NULL'
          : entityType === 'galeri'
          ? 'is_archived = 0, soft_deleted_at = NULL, soft_deleted_by = NULL, soft_deleted_reason = NULL'
          : 'soft_deleted_at = NULL, soft_deleted_by = NULL, soft_deleted_reason = NULL';
      const upd = db
        .prepare(
          `UPDATE ${cfg.table}
           SET ${clearCols}
           WHERE id = ? AND soft_deleted_at IS NOT NULL${extraSql}`
        )
        .run(id);
      if (Number(upd.changes ?? 0) === 0) {
        res.status(404).json({ error: 'Data di tempat sampah tidak ditemukan.' });
        return;
      }
      writeAuditLog(db, req.authUser!, 'RESTORE_TRASH_RECORD', entityType, id, 'berhasil', 'Dipulihkan dari tempat sampah.');
      res.json({ ok: true });
    }
  );

  // Permanent purge single record (Strictly Super Admin, auto-backup before execute, audit_logs & approval_history preserved)
  app.delete(
    '/api/system/trash/:entityType/:id/purge',
    requireAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      const user = req.authUser!;
      if (user.role !== 'super_admin') {
        res.status(403).json({ error: 'Penghapusan permanen data hanya diizinkan bagi Super Admin.' });
        return;
      }
      const entityType = String(req.params.entityType);
      const cfg = TRASH_ENTITY_MAP[entityType];
      if (!cfg) {
        res.status(400).json({ error: 'Jenis entitas tidak valid.' });
        return;
      }
      const b = req.body ?? {};
      if (b.confirmPhrase !== 'HAPUS PERMANEN') {
        res.status(422).json({ error: 'Ketik persis "HAPUS PERMANEN" untuk konfirmasi penghapusan permanen.' });
        return;
      }
      const reason = String(b.reason || '').trim();
      if (reason.length < 6) {
        res.status(422).json({ error: 'Alasan penghapusan permanen minimal 6 karakter wajib diisi.' });
        return;
      }

      const id = String(req.params.id);
      const db = getDb();
      const row = db.prepare(`SELECT id, soft_deleted_at FROM ${cfg.table} WHERE id = ?`).get(id) as
        | { id: string; soft_deleted_at: string | null }
        | undefined;
      if (!row || !row.soft_deleted_at) {
        res.status(409).json({ error: 'Data harus dipindahkan ke Tempat Sampah (soft delete) terlebih dahulu sebelum dihapus permanen.' });
        return;
      }

      if (entityType === 'pesan_obrolan') {
        const holdCheck = db
          .prepare(
            `SELECT COALESCE(evidence_hold, 0) AS evidence_hold,
                    EXISTS(SELECT 1 FROM chat_reports WHERE message_id = ? AND status = 'menunggu') AS has_open_report
             FROM chat_messages WHERE id = ?`
          )
          .get(id, id) as { evidence_hold: number; has_open_report: number } | undefined;
        if (holdCheck && (Number(holdCheck.evidence_hold) === 1 || Number(holdCheck.has_open_report) === 1)) {
          res.status(423).json({
            error: 'Pesan ini berada di bawah Penahanan Bukti Resmi / laporan aktif dan tidak dapat dihapus permanen.',
          });
          return;
        }
      }

      if (entityType === 'grup_obrolan' || entityType === 'channel_obrolan') {
        const roomHoldCheck = db
          .prepare(
            `SELECT suspended_at,
                    EXISTS(
                      SELECT 1 FROM chat_messages cm
                      WHERE cm.room_id = chat_rooms.id
                        AND (COALESCE(cm.evidence_hold, 0) = 1 OR EXISTS(SELECT 1 FROM chat_reports cr WHERE cr.message_id = cm.id AND cr.status = 'menunggu'))
                    ) AS has_evidence_hold
             FROM chat_rooms WHERE id = ?`
          )
          .get(id) as { suspended_at: string | null; has_evidence_hold: number } | undefined;
        if (roomHoldCheck && (roomHoldCheck.suspended_at || Number(roomHoldCheck.has_evidence_hold) === 1)) {
          res.status(423).json({
            error: 'Ruang obrolan ini memuat bukti dalam Penahanan Resmi / laporan aktif atau sedang ditangguhkan sehingga tidak dapat dihapus permanen.',
          });
          return;
        }
      }

      const backup = await createAutomaticWalSafetyBackup(db, user, `Single purge ${entityType}:${id} (${reason})`);
      db.prepare(`DELETE FROM ${cfg.table} WHERE id = ?`).run(id);
      writeAuditLog(
        db,
        user,
        'PERMANENT_PURGE_RECORD',
        entityType,
        id,
        'berhasil',
        `Dihapus permanen setelah backup otomatis ${backup.backupName}. Alasan: ${reason}. Log audit & approval_history tetap dipertahankan.`
      );
      res.json({ ok: true, backupName: backup.backupName });
    }
  );

  // Filtered Bulk Action Preview (counts, category breakdown, sample rows, relation notes)
  app.post(
    '/api/system/trash/bulk-preview',
    requireAuth,
    requirePermission('sistem', 'view'),
    (req: AuthenticatedRequest, res: Response) => {
      const b = req.body ?? {};
      const mode = (['soft_delete', 'archive', 'restore', 'permanent_purge'].includes(String(b.mode))
        ? String(b.mode)
        : 'soft_delete') as 'soft_delete' | 'archive' | 'restore' | 'permanent_purge';
      const reqTypes = Array.isArray(b.entityTypes) && b.entityTypes.length > 0
        ? (b.entityTypes as string[]).filter((k) => Boolean(TRASH_ENTITY_MAP[k]))
        : Object.keys(TRASH_ENTITY_MAP);
      const filter = (b.filter && typeof b.filter === 'object' ? b.filter : {}) as Record<string, unknown>;

      const db = getDb();
      const breakdown: Array<{
        entityType: string;
        label: string;
        count: number;
        relationWarning: string | null;
        samples: { id: string; reference: string; title: string; status: string }[];
      }> = [];
      let totalCount = 0;

      for (const et of reqTypes) {
        const cfg = TRASH_ENTITY_MAP[et];
        if (!cfg) continue;
        const { whereSql, params } = buildFilteredQuery(cfg, mode, filter);
        const count = Number(
          (db.prepare(`SELECT COUNT(*) AS c FROM ${cfg.table} WHERE ${whereSql}`).get(...params) as { c: number }).c || 0
        );
        if (count === 0) continue;
        totalCount += count;
        const sampleRows = db
          .prepare(
            `SELECT id, ${cfg.refCol} AS ref_val, ${cfg.titleCol} AS title_val, ${cfg.statusCol} AS status_val
             FROM ${cfg.table} WHERE ${whereSql} LIMIT 5`
          )
          .all(...params) as Record<string, unknown>[];
        breakdown.push({
          entityType: et,
          label: cfg.label,
          count,
          relationWarning: cfg.relationWarning || null,
          samples: sampleRows.map((s) => ({
            id: String(s.id),
            reference: String(s.ref_val || s.id),
            title: String(s.title_val || '-'),
            status: String(s.status_val || '-'),
          })),
        });
      }

      res.json({ mode, totalCount, breakdown });
    }
  );

  // Filtered Bulk Action Execute
  app.post(
    '/api/system/trash/bulk-execute',
    requireAuth,
    requirePermission('sistem', 'manage'),
    async (req: AuthenticatedRequest, res: Response) => {
      const user = req.authUser!;
      const b = req.body ?? {};
      const mode = (['soft_delete', 'archive', 'restore', 'permanent_purge'].includes(String(b.mode))
        ? String(b.mode)
        : 'soft_delete') as 'soft_delete' | 'archive' | 'restore' | 'permanent_purge';

      if (b.confirmed !== true) {
        res.status(422).json({ error: 'Konfirmasi eksekusi massal wajib dicentang.' });
        return;
      }
      const reason = String(b.reason || '').trim();
      if (reason.length < 6) {
        res.status(422).json({ error: 'Alasan aksi massal minimal 6 karakter wajib diisi.' });
        return;
      }
      if (mode === 'permanent_purge') {
        if (user.role !== 'super_admin') {
          res.status(403).json({ error: 'Hapus permanen massal hanya diizinkan bagi Super Admin.' });
          return;
        }
        if (b.confirmPhrase !== 'HAPUS PERMANEN') {
          res.status(422).json({ error: 'Ketik persis "HAPUS PERMANEN" untuk melanjutkan hapus permanen massal.' });
          return;
        }
      }

      const reqTypes = Array.isArray(b.entityTypes) && b.entityTypes.length > 0
        ? (b.entityTypes as string[]).filter((k) => Boolean(TRASH_ENTITY_MAP[k]))
        : Object.keys(TRASH_ENTITY_MAP);
      const filter = (b.filter && typeof b.filter === 'object' ? b.filter : {}) as Record<string, unknown>;

      const db = getDb();
      let backupName: string | null = null;
      if (mode === 'permanent_purge') {
        const bk = await createAutomaticWalSafetyBackup(db, user, `Bulk purge: ${reason}`);
        backupName = bk.backupName;
      }

      const now = new Date().toISOString();
      let affectedTotal = 0;
      const perCategory: Record<string, number> = {};

      for (const et of reqTypes) {
        const cfg = TRASH_ENTITY_MAP[et];
        if (!cfg) continue;
        const { whereSql, params } = buildFilteredQuery(cfg, mode, filter);
        let changes = 0;
        if (mode === 'soft_delete') {
          const r = db
            .prepare(`UPDATE ${cfg.table} SET soft_deleted_at = ?, soft_deleted_by = ?, soft_deleted_reason = ? WHERE ${whereSql}`)
            .run(now, user.fullName, reason.slice(0, 240), ...params);
          changes = Number(r.changes ?? 0);
        } else if (mode === 'restore') {
          const restoreCols =
            et === 'pesan_obrolan'
              ? 'soft_deleted_at = NULL, soft_deleted_by = NULL, soft_deleted_reason = NULL, deleted_at = NULL, deleted_by = NULL, deleted_reason = NULL'
              : 'soft_deleted_at = NULL, soft_deleted_by = NULL, soft_deleted_reason = NULL';
          const r = db
            .prepare(`UPDATE ${cfg.table} SET ${restoreCols} WHERE ${whereSql}`)
            .run(...params);
          changes = Number(r.changes ?? 0);
        } else if (mode === 'archive') {
          const r = db
            .prepare(`UPDATE ${cfg.table} SET ${cfg.statusCol} = 'diarsipkan' WHERE ${whereSql}`)
            .run(...params);
          changes = Number(r.changes ?? 0);
        } else if (mode === 'permanent_purge') {
          const r = db.prepare(`DELETE FROM ${cfg.table} WHERE ${whereSql}`).run(...params);
          changes = Number(r.changes ?? 0);
        }
        if (changes > 0) {
          perCategory[et] = changes;
          affectedTotal += changes;
        }
      }

      writeAuditLog(
        db,
        user,
        `BULK_${mode.toUpperCase()}`,
        'bulk_trash',
        reqTypes.join(','),
        'berhasil',
        `${affectedTotal} baris diproses (${JSON.stringify(perCategory)}). Alasan: ${reason}${backupName ? `. Pre-backup: ${backupName}` : ''}. Audit & approval_history tetap terjaga.`
      );

      res.json({ ok: true, mode, affectedTotal, perCategory, backupName });
    }
  );

  // Orphan Storage Files Scanner & Safe Cleaner (Super Admin)
  const scanOrphanStorageFiles = (db: DatabaseSync) => {
    const knownStoredNames = new Set(
      (db.prepare('SELECT stored_name FROM stored_files').all() as Array<{ stored_name: string }>).map((r) => path.basename(String(r.stored_name)))
    );
    const tenantStored = new Set(
      (db.prepare('SELECT f.stored_file_id, sf.stored_name FROM api_tenant_files f JOIN stored_files sf ON sf.id = f.stored_file_id').all() as Array<{ stored_name: string }>).map((r) => path.basename(String(r.stored_name)))
    );
    const orphans: Array<{ fileName: string; sizeBytes: number; modifiedAt: string }> = [];
    if (fs.existsSync(PRIVATE_STORAGE_DIR)) {
      for (const entry of fs.readdirSync(PRIVATE_STORAGE_DIR)) {
        if (entry.startsWith('.')) continue;
        const full = path.join(PRIVATE_STORAGE_DIR, entry);
        let st: fs.Stats;
        try {
          st = fs.statSync(full);
        } catch {
          continue;
        }
        if (!st.isFile()) continue;
        if (!knownStoredNames.has(entry) && !tenantStored.has(entry)) {
          orphans.push({
            fileName: entry,
            sizeBytes: st.size,
            modifiedAt: st.mtime.toISOString(),
          });
        }
      }
    }
    return orphans.sort((a, b) => b.sizeBytes - a.sizeBytes);
  };

  app.get(
    '/api/system/storage/orphans',
    requireAuth,
    requirePermission('sistem', 'view'),
    (_req: AuthenticatedRequest, res: Response) => {
      const db = getDb();
      const orphans = scanOrphanStorageFiles(db);
      res.json({
        orphans,
        totalCount: orphans.length,
        totalBytes: orphans.reduce((s, o) => s + o.sizeBytes, 0),
      });
    }
  );

  app.post(
    '/api/system/storage/orphans/cleanup',
    requireAuth,
    (req: AuthenticatedRequest, res: Response) => {
      if (req.authUser!.role !== 'super_admin') {
        res.status(403).json({ error: 'Pembersihan berkas yatim hanya dapat dilakukan oleh Super Admin.' });
        return;
      }
      if (req.body?.confirmed !== true) {
        res.status(422).json({ error: 'Konfirmasi eksplisit wajib dicentang.' });
        return;
      }
      const db = getDb();
      const currentOrphans = new Set(scanOrphanStorageFiles(db).map((o) => o.fileName));
      const requested: string[] = Array.isArray(req.body?.fileNames) && req.body.fileNames.length > 0
        ? req.body.fileNames.map((n: unknown) => path.basename(String(n)))
        : Array.from(currentOrphans);

      let deletedCount = 0;
      let freedBytes = 0;
      const base = path.resolve(PRIVATE_STORAGE_DIR);
      for (const name of requested) {
        if (!currentOrphans.has(name)) continue;
        const full = path.resolve(base, name);
        if (!full.startsWith(base + path.sep) || !fs.existsSync(full)) continue;
        const size = fs.statSync(full).size;
        fs.unlinkSync(full);
        deletedCount += 1;
        freedBytes += size;
      }
      writeAuditLog(db, req.authUser!, 'CLEANUP_ORPHAN_STORAGE_FILES', 'storage', `count:${deletedCount}`, 'berhasil', `${freedBytes} byte dibebaskan`);
      res.json({ ok: true, deletedCount, freedBytes });
    }
  );

  // Server-backed Work Drafts (Unified Autosave + Conflict Detection)
  app.get('/api/work-drafts/:entityType/:entityId', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const entityType = String(req.params.entityType).replace(/[^a-zA-Z0-9_-]/g, '');
    const entityId = String(req.params.entityId || 'new').replace(/[^a-zA-Z0-9_-]/g, '');
    const row = db
      .prepare('SELECT payload_json, version, updated_at FROM work_drafts WHERE user_id = ? AND entity_type = ? AND entity_id = ? LIMIT 1')
      .get(user.id, entityType, entityId) as { payload_json: string; version: number; updated_at: string } | undefined;
    if (!row) {
      res.json({ draft: null });
      return;
    }
    let payload: unknown = {};
    try {
      payload = JSON.parse(row.payload_json);
    } catch {
      payload = {};
    }
    res.json({
      draft: {
        entityType,
        entityId,
        payload,
        version: Number(row.version),
        updatedAt: row.updated_at,
      },
    });
  });

  app.put('/api/work-drafts/:entityType/:entityId', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const entityType = String(req.params.entityType).replace(/[^a-zA-Z0-9_-]/g, '');
    const entityId = String(req.params.entityId || 'new').replace(/[^a-zA-Z0-9_-]/g, '');
    if (!entityType) {
      res.status(400).json({ error: 'Tipe draf tidak valid.' });
      return;
    }
    const b = req.body ?? {};
    const expectedVersion = b.expectedVersion !== undefined ? Number(b.expectedVersion) : undefined;
    const payloadStr = JSON.stringify(b.payload ?? {});
    if (payloadStr.length > 200_000) {
      res.status(413).json({ error: 'Ukuran draf melebihi batas 200 KB.' });
      return;
    }

    const existing = db
      .prepare('SELECT id, version, updated_at FROM work_drafts WHERE user_id = ? AND entity_type = ? AND entity_id = ? LIMIT 1')
      .get(user.id, entityType, entityId) as { id: string; version: number; updated_at: string } | undefined;

    if (existing && expectedVersion !== undefined && Number(existing.version) > expectedVersion) {
      res.status(409).json({
        error: 'Draf terbaru tersimpan pada tab atau perangkat lain. Muat ulang versi terbaru agar data tidak tertimpa.',
        code: 409,
        conflict: true,
        serverVersion: Number(existing.version),
        updatedAt: existing.updated_at,
      });
      return;
    }

    const now = new Date().toISOString();
    const nextVersion = existing ? Number(existing.version) + 1 : 1;
    if (existing) {
      db.prepare('UPDATE work_drafts SET payload_json = ?, version = ?, updated_at = ? WHERE id = ?').run(
        payloadStr,
        nextVersion,
        now,
        existing.id
      );
    } else {
      db.prepare(
        `INSERT INTO work_drafts (id, user_id, entity_type, entity_id, payload_json, version, updated_at)
         VALUES (?, ?, ?, ?, ?, 1, ?)`
      ).run(crypto.randomUUID(), user.id, entityType, entityId, payloadStr, now);
    }

    res.json({ ok: true, version: nextVersion, updatedAt: now });
  });

  app.delete('/api/work-drafts/:entityType/:entityId', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const entityType = String(req.params.entityType).replace(/[^a-zA-Z0-9_-]/g, '');
    const entityId = String(req.params.entityId || 'new').replace(/[^a-zA-Z0-9_-]/g, '');
    db.prepare('DELETE FROM work_drafts WHERE user_id = ? AND entity_type = ? AND entity_id = ?').run(
      user.id,
      entityType,
      entityId
    );
    res.json({ ok: true });
  });
}
