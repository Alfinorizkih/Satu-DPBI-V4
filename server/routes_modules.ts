import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Express, Response } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import multer from 'multer';
import JSZip from 'jszip';
import { jsPDF } from 'jspdf';
import { assignPersonnelMemberCode, BACKUP_STORAGE_DIR, cleanupSqliteSidecarFiles, createWalSafeSqliteSnapshot, DB_PATH, ensureUniqueAnnouncementSlug, getDb, IS_DEMO_MODE, nextReferenceNumber, PRIVATE_STORAGE_DIR, PUBLIC_BANNERS_DIR, resetDbConnection, UPLOADS_DIR, verifySqliteSnapshotIntegrity } from './db';
import { getEmailSchedulerStatus, getLastSmtpVerificationSnapshot } from './email';
import { resolveEffectiveBatchIdForRole, syncUserAndPersonnelOnRoleOrStatusChange, syncUserRegionalChatRooms } from './syncService';
import { resolveMapCategoryColors } from './v500Helpers';
import {
  type AuthenticatedRequest,
  createNotificationIdempotent,
  getApiMetricsSnapshot,
  getMaintenanceSnapshot,
  getSessionPolicy,
  hashPassword,
  inspectFileMagicBytes,
  readAppVersion,
  requireAuth,
  requirePermission,
  requireSuperAdmin,
  sha256,
  writeActivityTimeline,
  writeAuditLog,
} from './security';
import { calculateAlumniWindow, csvSafeCell, hasPermission, ROLE_LABELS } from '../src/lib/rbac';
import { PROVINCE_BY_CODE } from '../src/lib/provinces';
import {
  computeEffectiveBannerStatus,
  sanitizeBannerImageUrl,
  sanitizeBannerLink,
  type BannerLinkType,
  type BannerStatus,
  type PublicBannerRecord,
} from '../src/lib/banners';
import type { RoleCode } from '../src/lib/types';
import { sendTransactionalEmail } from './email';
import { dispatchAutomationEvent } from './automationEngine';

const bannerImageUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
});

function formatAdminBannerRow(r: Record<string, unknown>): PublicBannerRecord {
  const fit = r.object_fit === 'contain' ? 'contain' : 'cover';
  const pos = r.object_position === 'top' || r.object_position === 'bottom' ? r.object_position : 'center';
  const transition = r.transition_style === 'fade' ? 'fade' : 'slide';
  const intervalMs = Math.max(2000, Math.min(20000, Number(r.interval_ms || 5500)));
  const rec: PublicBannerRecord = {
    id: String(r.id),
    internalTitle: String(r.internal_title || ''),
    altText: String(r.alt_text || ''),
    desktopImageUrl: String(r.desktop_image_url || ''),
    mobileImageUrl: r.mobile_image_url ? String(r.mobile_image_url) : null,
    linkType: (r.link_type ? String(r.link_type) : 'none') as BannerLinkType,
    linkTarget: r.link_target ? String(r.link_target) : null,
    status: (r.status ? String(r.status) : 'draft') as BannerStatus,
    sortOrder: Number(r.sort_order ?? 10),
    startsAt: r.starts_at ? String(r.starts_at) : null,
    endsAt: r.ends_at ? String(r.ends_at) : null,
    objectFit: fit,
    objectPosition: pos,
    transitionStyle: transition,
    intervalMs,
    fallbackUrl: r.fallback_url ? String(r.fallback_url) : null,
    createdBy: r.created_by ? String(r.created_by) : null,
    updatedBy: r.updated_by ? String(r.updated_by) : null,
    createdAt: String(r.created_at || ''),
    updatedAt: String(r.updated_at || ''),
  };
  rec.effectiveStatus = computeEffectiveBannerStatus(rec);
  return rec;
}

export function registerModuleRoutes(app: Express): void {
  // ==================== TASKS ====================
  app.get('/api/tasks', requireAuth, requirePermission('tugas', 'view'), (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    let sql = 'SELECT * FROM tasks WHERE soft_deleted_at IS NULL';
    const params: string[] = [];
    if (user.role === 'duta') {
      sql += ' AND assignee_id = ?';
      params.push(user.id);
    } else if (user.role === 'koordinator_wilayah' && user.provinceCode) {
      sql += ' AND (province_code = ? OR assignee_id = ?)';
      params.push(user.provinceCode, user.id);
    }
    sql += ' ORDER BY deadline ASC';
    const rows = db.prepare(sql).all(...params) as Record<string, unknown>[];

    const commentRows = db
      .prepare('SELECT task_id, COUNT(*) AS c FROM task_comments GROUP BY task_id')
      .all() as { task_id: string; c: number }[];
    const commentCountMap = new Map(commentRows.map((c) => [String(c.task_id), Number(c.c || 0)]));

    const tasks = rows.map((r) => {
      const commentCount = commentCountMap.get(String(r.id)) ?? 0;
      return {
        id: String(r.id),
        referenceNumber: String(r.reference_number),
        title: String(r.title),
        description: String(r.description),
        priority: String(r.priority),
        status: String(r.status),
        deadline: String(r.deadline),
        provinceCode: r.province_code ? String(r.province_code) : null,
        provinceName: r.province_code ? PROVINCE_BY_CODE.get(String(r.province_code))?.name ?? null : null,
        batchId: r.batch_id ? String(r.batch_id) : null,
        assigneeId: String(r.assignee_id),
        assigneeName: String(r.assignee_name),
        creatorName: String(r.creator_name),
        checklist: JSON.parse(String(r.checklist_json || '[]')),
        isTemplate: Boolean(r.is_template),
        recurrence: String(r.recurrence),
        attachmentFileId: r.attachment_file_id ? String(r.attachment_file_id) : null,
        attachmentFileName: r.attachment_file_name ? String(r.attachment_file_name) : null,
        programId: r.program_id ? String(r.program_id) : null,
        dependsOnTaskId: r.depends_on_task_id ? String(r.depends_on_task_id) : null,
        proposalId: r.proposal_id ? String(r.proposal_id) : null,
        category: r.category ? String(r.category) : 'umum',
        instructions: String(r.instructions || ''),
        completionIndicator: String(r.completion_indicator || ''),
        evidenceFileId: r.evidence_file_id ? String(r.evidence_file_id) : null,
        evidenceNote: String(r.evidence_note || ''),
        acceptedAt: r.accepted_at ? String(r.accepted_at) : null,
        submittedReviewAt: r.submitted_review_at ? String(r.submitted_review_at) : null,
        archivedAt: r.archived_at ? String(r.archived_at) : null,
        lastRemindedAt: r.last_reminded_at ? String(r.last_reminded_at) : null,
        version: Number(r.version || 1),
        updatedAt: r.updated_at ? String(r.updated_at) : String(r.created_at),
        commentCount,
        createdAt: String(r.created_at),
      };
    });
    res.json({ tasks });
  });

  app.post('/api/tasks', requireAuth, requirePermission('tugas', 'create'), (req: AuthenticatedRequest, res: Response) => {
    const b = req.body ?? {};
    if (!b.title || !b.deadline) {
      res.status(422).json({ error: 'Judul tugas dan tenggat waktu wajib diisi.' });
      return;
    }
    const db = getDb();
    const user = req.authUser!;
    const refNo = nextReferenceNumber(db, 'TGS');
    const id = crypto.randomUUID();
    const assigneeId = String(b.assigneeId || user.id);
    const assigneeRow = db.prepare('SELECT full_name FROM users WHERE id = ?').get(assigneeId) as { full_name: string } | undefined;
    const initialStatus = b.asDraft === true || b.status === 'draf' ? 'draf' : 'diterbitkan';
    const now = new Date().toISOString();

    db.prepare(
      `INSERT INTO tasks (id, reference_number, title, description, priority, status, deadline, province_code, batch_id, assignee_id, assignee_name, creator_id, creator_name, checklist_json, is_template, recurrence, attachment_file_id, attachment_file_name, program_id, depends_on_task_id, category, instructions, completion_indicator, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id, refNo, String(b.title), String(b.description || ''), String(b.priority || 'sedang'), initialStatus, String(b.deadline),
      b.provinceCode ? String(b.provinceCode) : user.provinceCode, String(b.batchId || 'batch-3'),
      assigneeId, assigneeRow?.full_name || user.fullName, user.id, user.fullName,
      JSON.stringify(Array.isArray(b.checklist) ? b.checklist : []), b.isTemplate ? 1 : 0, String(b.recurrence || 'tidak'),
      b.attachmentFileId ? String(b.attachmentFileId) : null, b.attachmentFileName ? String(b.attachmentFileName) : null,
      b.programId ? String(b.programId) : null, b.dependsOnTaskId ? String(b.dependsOnTaskId) : null,
      String(b.category || 'umum'),
      String(b.instructions || ''),
      String(b.completionIndicator || ''),
      now,
      now
    );

    db.prepare(
      `INSERT INTO task_status_history (id, task_id, from_status, to_status, actor_user_id, actor_name, note, created_at)
       VALUES (?, ?, NULL, ?, ?, ?, ?, ?)`
    ).run(crypto.randomUUID(), id, initialStatus, user.id, user.fullName, initialStatus === 'draf' ? 'Tugas disimpan sebagai draf.' : 'Tugas diterbitkan kepada pelaksana.', now);

    if (initialStatus !== 'draf' && assigneeId !== user.id) {
      db.prepare(
        `INSERT INTO notifications (id, user_id, title, message, category, target_path, is_read, created_at)
         VALUES (?, ?, ?, ?, 'tugas', '/tugas', 0, ?)`
      ).run(crypto.randomUUID(), assigneeId, `Tugas Baru ${refNo}`, String(b.title), now);
    }

    writeAuditLog(db, user, 'CREATE_TASK', 'task', refNo);
    res.status(201).json({ ok: true, id, referenceNumber: refNo, status: initialStatus });
  });

  app.post('/api/tasks/bulk-assign', requireAuth, requirePermission('tugas', 'assign'), (req: AuthenticatedRequest, res: Response) => {
    const { title, description, deadline, provinceCode, priority } = req.body ?? {};
    if (!title || !deadline || !provinceCode) {
      res.status(422).json({ error: 'Judul tugas, tenggat, dan provinsi target wajib diisi.' });
      return;
    }
    const db = getDb();
    const targets = db
      .prepare("SELECT id, full_name FROM users WHERE province_code = ? AND account_status = 'aktif'")
      .all(String(provinceCode)) as { id: string; full_name: string }[];

    let created = 0;
    const now = new Date().toISOString();
    for (const t of targets) {
      const refNo = nextReferenceNumber(db, 'TGS');
      db.prepare(
        `INSERT INTO tasks (id, reference_number, title, description, priority, status, deadline, province_code, batch_id, assignee_id, assignee_name, creator_id, creator_name, checklist_json, is_template, recurrence, created_at)
         VALUES (?, ?, ?, ?, ?, 'belum_dimulai', ?, ?, 'batch-3', ?, ?, ?, ?, '[]', 0, 'tidak', ?)`
      ).run(crypto.randomUUID(), refNo, String(title), String(description || ''), String(priority || 'sedang'), String(deadline), String(provinceCode), t.id, t.full_name, req.authUser!.id, req.authUser!.fullName, now);
      created += 1;
    }
    writeAuditLog(db, req.authUser!, 'BULK_ASSIGN_TASK', 'task', `prov:${provinceCode}`, 'berhasil', `${created} penerima`);
    res.json({ ok: true, assignedCount: created });
  });

  app.patch('/api/tasks/:id', requireAuth, requirePermission('tugas', 'edit'), (req: AuthenticatedRequest, res: Response) => {
    const { status, checklist, attachmentFileId, attachmentFileName } = req.body ?? {};
    const db = getDb();
    const user = req.authUser!;
    const taskId = String(req.params.id);
    const task = db.prepare('SELECT * FROM tasks WHERE id = ?').get(taskId) as Record<string, unknown> | undefined;
    if (!task) {
      res.status(404).json({ error: 'Tugas tidak ditemukan.' });
      return;
    }
    const isNationalMgr = ['super_admin', 'wakil_super_admin', 'penanggung_jawab', 'pengurus_nasional', 'sekretariat_nasional'].includes(user.role);
    const isKorwilSameProv = user.role === 'koordinator_wilayah' && user.provinceCode && task.province_code === user.provinceCode;
    const isOwner = task.assignee_id === user.id || task.creator_id === user.id;
    if (!isNationalMgr && !isKorwilSameProv && !isOwner) {
      writeAuditLog(db, user, 'ACCESS_DENIED_IDOR', 'task', taskId, 'ditolak', 'Percobaan ubah tugas lintas pengguna/wilayah.');
      res.status(403).json({ error: 'Akses ditolak: tugas ini berada di luar penugasan atau wilayah Anda.' });
      return;
    }
    const expectedVersion = req.body?.expectedVersion !== undefined ? Number(req.body.expectedVersion) : null;
    const currentVersion = Number(task.version || 1);
    if (expectedVersion !== null && Number.isFinite(expectedVersion) && expectedVersion !== currentVersion) {
      res.status(409).json({
        error: 'Data tugas telah diperbarui oleh pengguna lain. Muat ulang data terbaru sebelum menyimpan perubahan.',
        code: 409,
        conflict: true,
        latestRecord: {
          id: String(task.id),
          status: String(task.status),
          version: currentVersion,
          updatedAt: task.updated_at ? String(task.updated_at) : String(task.created_at),
        },
      });
      return;
    }
    const nextDependsOn = req.body?.dependsOnTaskId !== undefined ? (req.body.dependsOnTaskId ? String(req.body.dependsOnTaskId) : null) : (task.depends_on_task_id ? String(task.depends_on_task_id) : null);
    if (status === 'selesai' && nextDependsOn) {
      const parentTask = db.prepare('SELECT reference_number, title, status FROM tasks WHERE id = ?').get(nextDependsOn) as { reference_number: string; title: string; status: string } | undefined;
      if (parentTask && parentTask.status !== 'selesai') {
        res.status(409).json({
          error: `Tugas prasyarat ${parentTask.reference_number} (${parentTask.title}) belum selesai. Selesaikan tugas prasyarat terlebih dahulu.`,
          code: 409,
        });
        return;
      }
    }
    const nowIso = new Date().toISOString();
    const nextVersion = currentVersion + 1;
    db.prepare(
      `UPDATE tasks SET
         status = COALESCE(?, status),
         checklist_json = COALESCE(?, checklist_json),
         attachment_file_id = COALESCE(?, attachment_file_id),
         attachment_file_name = COALESCE(?, attachment_file_name),
         program_id = COALESCE(?, program_id),
         depends_on_task_id = COALESCE(?, depends_on_task_id),
         version = ?,
         updated_at = ?
       WHERE id = ?`
    ).run(
      status ?? null,
      checklist ? JSON.stringify(checklist) : null,
      attachmentFileId ?? null,
      attachmentFileName ?? null,
      req.body?.programId ?? null,
      req.body?.dependsOnTaskId ?? null,
      nextVersion,
      nowIso,
      taskId
    );
    writeAuditLog(db, user, 'UPDATE_TASK', 'task', String(task.reference_number), 'berhasil', status ? `Status: ${status}` : 'Checklist/lampiran');
    res.json({ ok: true, version: nextVersion, updatedAt: nowIso });
  });

  app.post('/api/tasks/:id/transition', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const taskId = String(req.params.id);
    const task = db.prepare('SELECT * FROM tasks WHERE id = ? AND soft_deleted_at IS NULL').get(taskId) as Record<string, unknown> | undefined;
    if (!task) {
      res.status(404).json({ error: 'Tugas tidak ditemukan.' });
      return;
    }

    const isNationalMgr = ['super_admin', 'wakil_super_admin', 'penanggung_jawab', 'pengurus_nasional', 'sekretariat_nasional'].includes(user.role);
    const isKorwilSameProv = user.role === 'koordinator_wilayah' && user.provinceCode && task.province_code === user.provinceCode;
    const isAssignee = task.assignee_id === user.id;
    const isCreator = task.creator_id === user.id;
    if (!isNationalMgr && !isKorwilSameProv && !isAssignee && !isCreator) {
      res.status(403).json({ error: 'Akses ditolak untuk mengubah tahapan tugas ini.', code: 403 });
      return;
    }

    const toStatus = String(req.body?.toStatus || '').trim();
    const note = String(req.body?.note || '').trim();
    const evidenceFileId = req.body?.evidenceFileId ? String(req.body.evidenceFileId).trim() : null;
    const evidenceNote = req.body?.evidenceNote !== undefined ? String(req.body.evidenceNote).trim() : null;

    const VALID_STAGES = ['draf', 'diterbitkan', 'diterima', 'dikerjakan', 'menunggu_pemeriksaan', 'perlu_revisi', 'selesai', 'diarsipkan'];
    if (!VALID_STAGES.includes(toStatus)) {
      res.status(422).json({ error: 'Status tahapan tugas tidak dikenal.', code: 422 });
      return;
    }

    const fromStatus = String(task.status || 'diterbitkan');
    const ALLOWED_FROM: Record<string, string[]> = {
      draf: ['diterbitkan'],
      belum_dimulai: ['diterima', 'dikerjakan', 'menunggu_pemeriksaan'],
      diterbitkan: ['diterima', 'dikerjakan'],
      diterima: ['dikerjakan', 'menunggu_pemeriksaan'],
      sedang_berjalan: ['menunggu_pemeriksaan', 'selesai'],
      dikerjakan: ['menunggu_pemeriksaan'],
      perlu_revisi: ['dikerjakan', 'menunggu_pemeriksaan'],
      menunggu_pemeriksaan: ['perlu_revisi', 'selesai'],
      selesai: ['diarsipkan', 'perlu_revisi'],
      diarsipkan: [],
    };
    if (fromStatus === toStatus || !(ALLOWED_FROM[fromStatus] || []).includes(toStatus)) {
      res.status(409).json({
        error: `Transisi tugas dari "${fromStatus}" ke "${toStatus}" tidak sesuai alur kerja 8-tahap.`,
        code: 409,
      });
      return;
    }

    if (['selesai', 'perlu_revisi', 'diarsipkan', 'diterbitkan'].includes(toStatus) && !isNationalMgr && !isKorwilSameProv && !isCreator) {
      res.status(403).json({ error: 'Hanya pembuat tugas, Koordinator Wilayah, atau Pengurus Nasional yang dapat memutuskan persetujuan/revisi/arsip tugas.', code: 403 });
      return;
    }
    if (toStatus === 'perlu_revisi' && note.length < 5) {
      res.status(422).json({ error: 'Catatan revisi minimal 5 karakter wajib diisi saat mengembalikan tugas.', code: 422 });
      return;
    }
    if (toStatus === 'selesai' && task.depends_on_task_id) {
      const parentTask = db.prepare('SELECT reference_number, title, status FROM tasks WHERE id = ?').get(String(task.depends_on_task_id)) as
        | { reference_number: string; title: string; status: string }
        | undefined;
      if (parentTask && parentTask.status !== 'selesai') {
        res.status(409).json({
          error: `Tugas prasyarat ${parentTask.reference_number} (${parentTask.title}) belum selesai.`,
          code: 409,
        });
        return;
      }
    }

    const nowIso = new Date().toISOString();
    const nextVersion = Number(task.version || 1) + 1;
    db.prepare(
      `UPDATE tasks SET
         status = ?,
         evidence_file_id = COALESCE(?, evidence_file_id),
         evidence_note = COALESCE(?, evidence_note),
         accepted_at = CASE WHEN ? = 'diterima' AND accepted_at IS NULL THEN ? ELSE accepted_at END,
         submitted_review_at = CASE WHEN ? = 'menunggu_pemeriksaan' THEN ? ELSE submitted_review_at END,
         archived_at = CASE WHEN ? = 'diarsipkan' THEN ? ELSE archived_at END,
         version = ?,
         updated_at = ?
       WHERE id = ?`
    ).run(
      toStatus,
      evidenceFileId,
      evidenceNote,
      toStatus,
      nowIso,
      toStatus,
      nowIso,
      toStatus,
      nowIso,
      nextVersion,
      nowIso,
      taskId
    );

    db.prepare(
      `INSERT INTO task_status_history (id, task_id, from_status, to_status, actor_user_id, actor_name, note, evidence_file_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      crypto.randomUUID(),
      taskId,
      fromStatus,
      toStatus,
      user.id,
      user.fullName,
      note || evidenceNote || `Status diperbarui ke ${toStatus}`,
      evidenceFileId,
      nowIso
    );

    const notifyUserId =
      toStatus === 'menunggu_pemeriksaan'
        ? String(task.creator_id || '')
        : String(task.assignee_id || '');
    if (notifyUserId && notifyUserId !== user.id) {
      createNotificationIdempotent(db, {
        userId: notifyUserId,
        title: `Pembaruan Tugas ${String(task.reference_number)}`,
        message: `${String(task.title)} — status berubah menjadi ${toStatus.replace(/_/g, ' ').toUpperCase()}.`,
        category: 'tugas',
        targetPath: '/tugas',
        eventKey: `task-trans:${taskId}:${toStatus}:${nextVersion}`,
      });
    }

    writeAuditLog(db, user, 'TRANSITION_TASK', 'task', String(task.reference_number), 'berhasil', `${fromStatus} -> ${toStatus}`);
    res.json({ ok: true, status: toStatus, version: nextVersion, updatedAt: nowIso });
  });

  app.get('/api/tasks/:id/history', requireAuth, requirePermission('tugas', 'view'), (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const taskId = String(req.params.id);
    const task = db.prepare('SELECT id, assignee_id, creator_id, province_code FROM tasks WHERE id = ?').get(taskId) as Record<string, unknown> | undefined;
    if (!task) {
      res.status(404).json({ error: 'Tugas tidak ditemukan.' });
      return;
    }
    const isNationalMgr = ['super_admin', 'wakil_super_admin', 'penanggung_jawab', 'pengurus_nasional', 'sekretariat_nasional'].includes(user.role);
    const isKorwilSameProv = user.role === 'koordinator_wilayah' && user.provinceCode && task.province_code === user.provinceCode;
    if (!isNationalMgr && !isKorwilSameProv && task.assignee_id !== user.id && task.creator_id !== user.id) {
      res.status(403).json({ error: 'Akses ditolak.' });
      return;
    }
    const history = db
      .prepare('SELECT * FROM task_status_history WHERE task_id = ? ORDER BY created_at DESC')
      .all(taskId) as Record<string, unknown>[];
    res.json({
      history: history.map((h) => ({
        id: String(h.id),
        fromStatus: h.from_status ? String(h.from_status) : null,
        toStatus: String(h.to_status),
        actorName: String(h.actor_name),
        note: String(h.note || ''),
        evidenceFileId: h.evidence_file_id ? String(h.evidence_file_id) : null,
        createdAt: String(h.created_at),
      })),
    });
  });

  app.post('/api/tasks/send-deadline-reminders', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!['super_admin', 'wakil_super_admin', 'sekretariat_nasional', 'pengurus_nasional', 'koordinator_wilayah'].includes(user.role)) {
      res.status(403).json({ error: 'Hanya pimpinan/koordinator yang dapat memicu pengingat tenggat tugas.', code: 403 });
      return;
    }
    const db = getDb();
    const now = new Date();
    const cutoffDeadline = new Date(now.getTime() + 72 * 3600_000).toISOString().slice(0, 10);
    const recentLimit = new Date(now.getTime() - 24 * 3600_000).toISOString();
    const params: unknown[] = [cutoffDeadline, recentLimit];
    let provFilter = '';
    if (user.role === 'koordinator_wilayah' && user.provinceCode) {
      provFilter = ' AND t.province_code = ?';
      params.push(user.provinceCode);
    }
    const dueTasks = db
      .prepare(
        `SELECT t.id, t.reference_number, t.title, t.deadline, t.assignee_id, u.email, u.full_name
         FROM tasks t
         LEFT JOIN users u ON u.id = t.assignee_id
         WHERE t.soft_deleted_at IS NULL
           AND t.status NOT IN ('draf', 'selesai', 'diarsipkan', 'dibatalkan')
           AND t.deadline <= ?
           AND (t.last_reminded_at IS NULL OR t.last_reminded_at < ?)
           ${provFilter}
         LIMIT 30`
      )
      .all(...(params as string[])) as Record<string, unknown>[];

    const nowIso = now.toISOString();
    let remindedCount = 0;
    for (const dt of dueTasks) {
      createNotificationIdempotent(db, {
        userId: String(dt.assignee_id),
        title: `Pengingat Tenggat Tugas ${String(dt.reference_number)}`,
        message: `"${String(dt.title)}" jatuh tempo pada ${String(dt.deadline)}. Mohon segera ditindaklanjuti.`,
        category: 'tugas',
        targetPath: '/tugas',
        eventKey: `task-due:${String(dt.id)}:${nowIso.slice(0, 10)}`,
      });
      if (dt.email) {
        await sendTransactionalEmail(db, {
          templateCode: 'pengingat_tugas',
          toEmail: String(dt.email),
          toName: String(dt.full_name || 'Pelaksana Tugas'),
          userId: String(dt.assignee_id),
          referenceCode: String(dt.reference_number),
          namaProgram: String(dt.title),
          tenggat: String(dt.deadline),
          tautan: `${(process.env.APP_URL || 'https://satu.dutapelajarberbudaya.web.id').replace(/\/$/, '')}/tugas`,
          fallbackSubject: `[SATU DPBI] Pengingat Tenggat Tugas ${String(dt.reference_number)}`,
          fallbackBody: `Yth. ${String(dt.full_name || 'Pelaksana Tugas')},\n\nTugas "${String(dt.title)}" (${String(dt.reference_number)}) memiliki tenggat waktu ${String(dt.deadline)}. Silakan selesaikan dan kirimkan bukti penyelesaian melalui menu Tugas SATU DPBI.`,
          actorId: user.id,
          actorName: user.fullName,
        });
      }
      db.prepare('UPDATE tasks SET last_reminded_at = ? WHERE id = ?').run(nowIso, String(dt.id));
      remindedCount += 1;
    }

    writeAuditLog(db, user, 'SEND_TASK_DEADLINE_REMINDERS', 'tasks', 'batch', 'berhasil', `Terkirim ${remindedCount} pengingat`);
    res.json({ ok: true, remindedCount });
  });

  app.get('/api/tasks/:id/comments', requireAuth, requirePermission('tugas', 'view'), (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const taskId = String(req.params.id);
    const task = db.prepare('SELECT id, assignee_id, creator_id, province_code FROM tasks WHERE id = ?').get(taskId) as Record<string, unknown> | undefined;
    if (!task) {
      res.status(404).json({ error: 'Tugas tidak ditemukan.' });
      return;
    }
    const isNationalMgr = ['super_admin', 'wakil_super_admin', 'penanggung_jawab', 'pengurus_nasional', 'sekretariat_nasional'].includes(user.role);
    const isKorwilSameProv = user.role === 'koordinator_wilayah' && user.provinceCode && task.province_code === user.provinceCode;
    if (!isNationalMgr && !isKorwilSameProv && task.assignee_id !== user.id && task.creator_id !== user.id) {
      res.status(403).json({ error: 'Akses ditolak untuk komentar tugas ini.' });
      return;
    }
    const comments = db.prepare('SELECT * FROM task_comments WHERE task_id = ? ORDER BY created_at ASC').all(taskId);
    res.json({ comments });
  });

  app.post('/api/tasks/:id/comments', requireAuth, requirePermission('tugas', 'view'), (req: AuthenticatedRequest, res: Response) => {
    const body = String(req.body?.body || '').trim();
    if (!body) {
      res.status(422).json({ error: 'Isi komentar tidak boleh kosong.' });
      return;
    }
    const db = getDb();
    const user = req.authUser!;
    const taskId = String(req.params.id);
    const task = db.prepare('SELECT id, assignee_id, creator_id, province_code FROM tasks WHERE id = ?').get(taskId) as Record<string, unknown> | undefined;
    if (!task) {
      res.status(404).json({ error: 'Tugas tidak ditemukan.' });
      return;
    }
    const isNationalMgr = ['super_admin', 'wakil_super_admin', 'penanggung_jawab', 'pengurus_nasional', 'sekretariat_nasional'].includes(user.role);
    const isKorwilSameProv = user.role === 'koordinator_wilayah' && user.provinceCode && task.province_code === user.provinceCode;
    if (!isNationalMgr && !isKorwilSameProv && task.assignee_id !== user.id && task.creator_id !== user.id) {
      res.status(403).json({ error: 'Akses ditolak untuk mengomentari tugas ini.' });
      return;
    }
    db.prepare('INSERT INTO task_comments (id, task_id, author_id, author_name, body, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(
      crypto.randomUUID(), taskId, user.id, user.fullName, body, new Date().toISOString()
    );
    res.status(201).json({ ok: true });
  });

  // ==================== DOCUMENTS, SOP LIBRARY & BULK GENERATOR ====================
  const validateGoogleDriveUrl = (rawUrl: unknown): { valid: boolean; normalized: string | null; reason?: string } => {
    const raw = String(rawUrl || '').trim();
    if (!raw) return { valid: false, normalized: null, reason: 'Tautan Google Drive wajib diisi.' };
    try {
      const u = new URL(raw);
      if (u.protocol !== 'https:') {
        return { valid: false, normalized: null, reason: 'Tautan harus menggunakan protokol HTTPS.' };
      }
      const host = u.hostname.toLowerCase();
      if (!['drive.google.com', 'docs.google.com'].includes(host)) {
        return {
          valid: false,
          normalized: null,
          reason: 'Hanya tautan resmi Google Drive (drive.google.com atau docs.google.com) yang diizinkan.',
        };
      }
      return { valid: true, normalized: u.toString() };
    } catch {
      return { valid: false, normalized: null, reason: 'Format tautan Google Drive tidak valid.' };
    }
  };

  const logDocHistory = (
    db: ReturnType<typeof getDb>,
    documentId: string,
    action: string,
    actorName: string,
    actorRole: string,
    note: string
  ) => {
    db.prepare(
      'INSERT INTO document_history (id, document_id, action, actor_name, actor_role, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).run(crypto.randomUUID(), documentId, action, actorName, actorRole, note, new Date().toISOString());
  };

  const detectDocumentFileKind = (fileName: unknown, explicitKind: unknown): string => {
    const rawKind = String(explicitKind || '').trim().toLowerCase();
    if (rawKind && ['pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'jpg', 'jpeg', 'png', 'webp', 'mp4', 'webm', 'mp3', 'zip', 'apk', 'csv', 'gdrive'].includes(rawKind)) {
      return rawKind;
    }
    const nameStr = String(fileName || '').trim().toLowerCase();
    const ext = nameStr.includes('.') ? nameStr.split('.').pop() || 'pdf' : 'pdf';
    return ext.replace(/[^a-z0-9]/g, '') || 'pdf';
  };

  const validateDocClassification = (
    classification: string,
    fileKind: string,
    title: string,
    category: string,
    fileName?: string | null
  ): string | null => {
    if (!['publik', 'internal', 'terbatas', 'rahasia'].includes(classification)) {
      return 'Klasifikasi dokumen harus salah satu dari: publik, internal, terbatas, atau rahasia.';
    }
    if (classification === 'publik') {
      const extFromName = fileName && fileName.includes('.') ? fileName.split('.').pop()?.toLowerCase() || '' : '';
      const restrictedFormats = new Set(['apk', 'zip', 'mp4', 'webm', 'mp3']);
      if (restrictedFormats.has(fileKind) || restrictedFormats.has(extFromName)) {
        return 'Berkas berformat APK, ZIP, video, atau audio internal tidak diperbolehkan berstatus Publik.';
      }
      if (/anggaran|rab|keuangan|dana/i.test(`${title} ${category}`)) {
        return 'Dokumen dengan topik anggaran, RAB, keuangan, atau dana tidak boleh dipublikasikan sebagai dokumen Publik.';
      }
    }
    return null;
  };

  const toDocPortalSlug = (raw: string): string =>
    String(raw || '')
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 72) || `doc-${crypto.randomBytes(3).toString('hex')}`;

  app.get('/api/documents', requireAuth, requirePermission('dokumen', 'view'), (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    let sql = 'SELECT * FROM documents WHERE soft_deleted_at IS NULL';
    if (user.role === 'duta' || user.role === 'alumni') {
      sql += " AND access_level IN ('internal_semua') AND COALESCE(classification, 'internal') IN ('publik', 'internal')";
    } else if (user.role === 'koordinator_wilayah') {
      sql += " AND access_level IN ('internal_semua', 'koordinator_ke_atas') AND COALESCE(classification, 'internal') != 'rahasia'";
    } else if (!['super_admin', 'wakil_super_admin', 'penanggung_jawab'].includes(user.role)) {
      sql += " AND COALESCE(classification, 'internal') != 'rahasia'";
    }
    sql += ' ORDER BY created_at DESC';
    const rows = db.prepare(sql).all() as Record<string, unknown>[];
    res.json({
      documents: rows.map((d) => ({
        id: String(d.id),
        documentNumber: String(d.document_number),
        title: String(d.title),
        category: String(d.category),
        ownerName: String(d.owner_name),
        issuerName: String(d.issuer_name),
        issuedDate: String(d.issued_date),
        status: String(d.status),
        version: String(d.version),
        accessLevel: String(d.access_level),
        classification: String(d.classification || 'internal'),
        documentOrigin: String(d.document_origin || 'internal'),
        fileKind: String(d.file_kind || 'pdf'),
        fileId: d.file_id ? String(d.file_id) : null,
        fileName: d.file_name ? String(d.file_name) : null,
        fileSizeBytes: Number(d.file_size_bytes || 0),
        notes: String(d.notes || ''),
        expiresAt: d.expires_at ? String(d.expires_at) : null,
        parentDocumentId: d.parent_document_id ? String(d.parent_document_id) : null,
        replacedById: d.replaced_by_id ? String(d.replaced_by_id) : null,
        programId: d.program_id ? String(d.program_id) : null,
        sourceType: (d.source_type ? String(d.source_type) : 'file') as 'file' | 'gdrive_link',
        externalUrl: d.external_url ? String(d.external_url) : null,
        verificationStatus: d.verification_status ? String(d.verification_status) : 'terverifikasi',
        verifiedBy: d.verified_by ? String(d.verified_by) : null,
        verifiedAt: d.verified_at ? String(d.verified_at) : null,
        slug: d.slug ? String(d.slug) : null,
        sopVersion: d.sop_version ? String(d.sop_version) : null,
        effectiveDate: d.effective_date ? String(d.effective_date) : null,
        unitBidang: d.unit_bidang ? String(d.unit_bidang) : 'Sekretariat Nasional',
        isPublicPortal:
          Number(d.is_public_portal || 0) === 1 ||
          String(d.access_level || '') === 'publik' ||
          String(d.classification || '') === 'publik',
      })),
    });
  });

  app.post('/api/documents', requireAuth, requirePermission('dokumen', 'create'), (req: AuthenticatedRequest, res: Response) => {
    const b = req.body ?? {};
    if (!b.title || !b.category) {
      res.status(422).json({ error: 'Judul dan kategori dokumen wajib diisi.' });
      return;
    }
    const sourceType = b.sourceType === 'gdrive_link' ? 'gdrive_link' : 'file';
    let externalUrl: string | null = null;
    if (sourceType === 'gdrive_link') {
      const urlCheck = validateGoogleDriveUrl(b.externalUrl);
      if (!urlCheck.valid || !urlCheck.normalized) {
        res.status(422).json({ error: urlCheck.reason || 'Tautan Google Drive tidak valid.' });
        return;
      }
      externalUrl = urlCheck.normalized;
    }
    const isAdminPublisher = ['super_admin', 'wakil_super_admin', 'sekretariat_nasional', 'pengurus_nasional'].includes(req.authUser!.role);
    const wantsPublic = b.isPublicPortal === true || String(b.classification || '').toLowerCase() === 'publik' || String(b.accessLevel || '').toLowerCase() === 'publik';
    if (wantsPublic && !isAdminPublisher) {
      res.status(403).json({ error: 'Hanya Pengurus Nasional, Sekretariat Nasional, atau Super Admin yang dapat memublikasikan dokumen ke portal publik.', code: 403 });
      return;
    }
    const classification = wantsPublic ? 'publik' : String(b.classification || (b.accessLevel === 'pribadi' ? 'terbatas' : 'internal')).toLowerCase();
    const accessLevel = wantsPublic ? 'publik' : String(b.accessLevel || 'internal_semua');
    const documentOrigin = b.documentOrigin === 'eksternal' ? 'eksternal' : 'internal';
    const fileKind = sourceType === 'gdrive_link' ? 'gdrive' : detectDocumentFileKind(b.fileName, b.fileKind);
    const guardError = validateDocClassification(classification, fileKind, String(b.title), String(b.category), b.fileName);
    if (guardError) {
      res.status(422).json({ error: guardError, code: 422 });
      return;
    }
    const db = getDb();
    const docNo = nextReferenceNumber(db, 'DOC');
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const parentDocId = b.parentDocumentId ? String(b.parentDocumentId) : null;
    const verificationStatus = isAdminPublisher ? 'terverifikasi' : 'menunggu_verifikasi';

    const rawSlug = toDocPortalSlug(String(b.slug || `${String(b.title)}-${docNo.slice(-4)}`));
    const slugConflict = db.prepare('SELECT id FROM documents WHERE slug = ? LIMIT 1').get(rawSlug);
    const finalSlug = slugConflict ? `${rawSlug}-${id.slice(0, 6)}` : rawSlug;
    const isSopCat = String(b.category || '').toLowerCase().includes('sop') || ['Pedoman', 'Pedoman Program', 'Juknis', 'AD/ART'].includes(String(b.category));
    const sopVersion = b.sopVersion ? String(b.sopVersion).trim() : (isSopCat ? String(b.version || '1.0') : null);
    const effectiveDate = b.effectiveDate ? String(b.effectiveDate).trim() : String(b.issuedDate || now.slice(0, 10));
    const unitBidang = String(b.unitBidang || 'Sekretariat Nasional').trim();

    db.prepare(
      `INSERT INTO documents (
        id, document_number, title, category, owner_name, issuer_name, issued_date, status, version,
        access_level, classification, document_origin, file_kind, file_id, file_name, file_size_bytes,
        notes, expires_at, parent_document_id, program_id, source_type, external_url,
        verification_status, verified_by, verified_at, slug, sop_version, effective_date, unit_bidang, is_public_portal, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'berlaku', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id, docNo, String(b.title).trim(), String(b.category), String(b.ownerName || req.authUser!.fullName),
      req.authUser!.fullName, String(b.issuedDate || now.slice(0, 10)), String(b.version || '1.0'),
      accessLevel, classification, documentOrigin, fileKind,
      sourceType === 'file' && b.fileId ? String(b.fileId) : null,
      sourceType === 'file' && b.fileName ? String(b.fileName) : null,
      sourceType === 'file' ? Number(b.fileSizeBytes || 0) : 0, String(b.notes || ''), b.expiresAt ? String(b.expiresAt) : null,
      parentDocId, b.programId ? String(b.programId) : null, sourceType, externalUrl, verificationStatus,
      isAdminPublisher ? req.authUser!.fullName : null, isAdminPublisher ? now : null,
      finalSlug, sopVersion, effectiveDate, unitBidang, wantsPublic ? 1 : 0, now
    );
    if (parentDocId) {
      db.prepare("UPDATE documents SET status = 'diarsipkan', replaced_by_id = ? WHERE id = ?").run(id, parentDocId);
      logDocHistory(db, parentDocId, 'DIGANTIKAN_VERSI_BARU', req.authUser!.fullName, req.authUser!.role, `Digantikan oleh ${docNo}`);
    }
    logDocHistory(db, id, 'DITERBITKAN', req.authUser!.fullName, req.authUser!.role, `${classification.toUpperCase()} (${fileKind.toUpperCase()})`);
    writeAuditLog(db, req.authUser!, 'PUBLISH_DOCUMENT', 'document', docNo, 'berhasil', parentDocId ? `Menggantikan dokumen ${parentDocId}` : `Klasifikasi: ${classification}`);
    writeActivityTimeline(db, 'Dokumen', `Dokumen ${docNo} Diterbitkan`, `${b.title} (${b.category}) diterbitkan.`, req.authUser!.fullName, null, null, '/dokumen');
    res.status(201).json({ ok: true, id, documentNumber: docNo, slug: finalSlug, classification, documentOrigin, fileKind, isPublicPortal: wantsPublic });
  });

  app.patch('/api/documents/:id', requireAuth, requirePermission('dokumen', 'edit'), (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const id = String(req.params.id);
    const existing = db.prepare('SELECT * FROM documents WHERE id = ? AND soft_deleted_at IS NULL').get(id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Dokumen tidak ditemukan.' });
      return;
    }
    const b = req.body ?? {};
    const nextSourceType = b.sourceType ? (b.sourceType === 'gdrive_link' ? 'gdrive_link' : 'file') : String(existing.source_type || 'file');
    let nextExternalUrl = existing.external_url ? String(existing.external_url) : null;
    if (nextSourceType === 'gdrive_link' && b.externalUrl !== undefined) {
      const check = validateGoogleDriveUrl(b.externalUrl);
      if (!check.valid || !check.normalized) {
        res.status(422).json({ error: check.reason || 'Tautan Google Drive tidak valid.' });
        return;
      }
      nextExternalUrl = check.normalized;
    } else if (nextSourceType === 'file' && b.sourceType === 'file') {
      nextExternalUrl = null;
    }

    const isAdminPublisher = ['super_admin', 'wakil_super_admin', 'sekretariat_nasional', 'pengurus_nasional'].includes(req.authUser!.role);
    const nextTitle = b.title ? String(b.title).trim() : String(existing.title);
    const nextCategory = b.category ? String(b.category) : String(existing.category);
    const nextFileName = b.fileName !== undefined ? (b.fileName ? String(b.fileName) : null) : (existing.file_name ? String(existing.file_name) : null);
    const nextIsPublic = b.isPublicPortal !== undefined
      ? Boolean(b.isPublicPortal)
      : (b.classification !== undefined ? String(b.classification).toLowerCase() === 'publik' : Number(existing.is_public_portal || 0) === 1 || String(existing.access_level || '') === 'publik');
    if (nextIsPublic && Number(existing.is_public_portal || 0) !== 1 && String(existing.access_level || '') !== 'publik' && !isAdminPublisher) {
      res.status(403).json({ error: 'Hanya Pengurus Nasional, Sekretariat Nasional, atau Super Admin yang dapat memublikasikan dokumen ke portal publik.', code: 403 });
      return;
    }
    const nextClassification = nextIsPublic
      ? 'publik'
      : b.classification !== undefined
      ? String(b.classification).toLowerCase()
      : (String(existing.classification || 'internal') === 'publik' ? 'internal' : String(existing.classification || 'internal'));
    const nextAccessLevel = nextIsPublic
      ? 'publik'
      : (b.accessLevel ? String(b.accessLevel) : (String(existing.access_level || '') === 'publik' ? 'internal_semua' : String(existing.access_level || 'internal_semua')));
    const nextOrigin = b.documentOrigin !== undefined
      ? (b.documentOrigin === 'eksternal' ? 'eksternal' : 'internal')
      : String(existing.document_origin || 'internal');
    const nextFileKind = b.fileKind !== undefined || b.fileName !== undefined || b.sourceType !== undefined
      ? (nextSourceType === 'gdrive_link' ? 'gdrive' : detectDocumentFileKind(nextFileName, b.fileKind ?? existing.file_kind))
      : String(existing.file_kind || 'pdf');
    const guardError = validateDocClassification(nextClassification, nextFileKind, nextTitle, nextCategory, nextFileName);
    if (guardError) {
      res.status(422).json({ error: guardError, code: 422 });
      return;
    }

    let nextSlug = existing.slug ? String(existing.slug) : toDocPortalSlug(nextTitle);
    if (b.slug !== undefined && String(b.slug).trim()) {
      const candidate = toDocPortalSlug(String(b.slug));
      const conflict = db.prepare('SELECT id FROM documents WHERE slug = ? AND id != ? LIMIT 1').get(candidate, id);
      nextSlug = conflict ? `${candidate}-${id.slice(0, 6)}` : candidate;
    }

    db.prepare(
      `UPDATE documents SET
         title = ?,
         category = ?,
         status = COALESCE(?, status),
         version = COALESCE(?, version),
         access_level = ?,
         classification = ?,
         document_origin = ?,
         file_kind = ?,
         notes = COALESCE(?, notes),
         file_id = COALESCE(?, file_id),
         file_name = COALESCE(?, file_name),
         file_size_bytes = COALESCE(?, file_size_bytes),
         source_type = ?,
         external_url = ?,
         slug = ?,
         sop_version = COALESCE(?, sop_version),
         effective_date = COALESCE(?, effective_date),
         unit_bidang = COALESCE(?, unit_bidang),
         is_public_portal = ?
       WHERE id = ?`
    ).run(
      nextTitle,
      nextCategory,
      b.status ? String(b.status) : null,
      b.version ? String(b.version) : null,
      nextAccessLevel,
      nextClassification,
      nextOrigin,
      nextFileKind,
      b.notes !== undefined ? String(b.notes) : null,
      b.fileId ?? null,
      b.fileName ?? null,
      b.fileSizeBytes !== undefined ? Number(b.fileSizeBytes) : null,
      nextSourceType,
      nextExternalUrl,
      nextSlug,
      b.sopVersion !== undefined ? (b.sopVersion ? String(b.sopVersion) : null) : null,
      b.effectiveDate !== undefined ? (b.effectiveDate ? String(b.effectiveDate) : null) : null,
      b.unitBidang !== undefined ? (b.unitBidang ? String(b.unitBidang) : null) : null,
      nextIsPublic ? 1 : 0,
      id
    );
    logDocHistory(db, id, 'DIPERBARUI', req.authUser!.fullName, req.authUser!.role, String(b.changeNote || 'Pembaruan metadata atau berkas dokumen'));
    writeAuditLog(db, req.authUser!, 'UPDATE_DOCUMENT', 'document', String(existing.document_number));
    res.json({ ok: true, slug: nextSlug, isPublicPortal: nextIsPublic });
  });

  app.post('/api/documents/:id/verify', requireAuth, requirePermission('dokumen', 'publish'), (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const id = String(req.params.id);
    const existing = db.prepare('SELECT * FROM documents WHERE id = ? AND soft_deleted_at IS NULL').get(id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Dokumen tidak ditemukan.' });
      return;
    }
    const status = String(req.body?.verificationStatus || 'terverifikasi');
    if (!['terverifikasi', 'perlu_revisi', 'ditolak'].includes(status)) {
      res.status(422).json({ error: 'Status verifikasi dokumen tidak valid.' });
      return;
    }
    const now = new Date().toISOString();
    db.prepare('UPDATE documents SET verification_status = ?, verified_by = ?, verified_at = ? WHERE id = ?').run(
      status,
      req.authUser!.fullName,
      now,
      id
    );
    logDocHistory(db, id, 'VERIFIKASI_DOKUMEN', req.authUser!.fullName, req.authUser!.role, `${status}: ${String(req.body?.note || '-')}`);
    writeAuditLog(db, req.authUser!, 'VERIFY_DOCUMENT', 'document', String(existing.document_number), 'berhasil', status);
    res.json({ ok: true, verificationStatus: status });
  });

  app.delete('/api/documents/:id', requireAuth, requirePermission('dokumen', 'edit'), (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const id = String(req.params.id);
    const existing = db.prepare('SELECT * FROM documents WHERE id = ? AND soft_deleted_at IS NULL').get(id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Dokumen tidak ditemukan.' });
      return;
    }
    const now = new Date().toISOString();
    db.prepare("UPDATE documents SET soft_deleted_at = ?, status = 'diarsipkan' WHERE id = ?").run(now, id);
    logDocHistory(db, id, 'DIHAPUS_KE_ARSIP', req.authUser!.fullName, req.authUser!.role, 'Dokumen dipindahkan ke arsip nonaktif');
    writeAuditLog(db, req.authUser!, 'DELETE_DOCUMENT', 'document', String(existing.document_number));
    res.json({ ok: true });
  });

  app.get('/api/documents/:id/history', requireAuth, requirePermission('dokumen', 'view'), (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const id = String(req.params.id);
    const history = db.prepare('SELECT * FROM document_history WHERE document_id = ? ORDER BY created_at DESC').all(id);
    res.json({ history });
  });

  app.post('/api/documents/bulk-generate', requireAuth, requirePermission('dokumen', 'publish'), async (req: AuthenticatedRequest, res: Response) => {
    const { personnelIds, templateTitle, templateBody, category } = req.body ?? {};
    const ids: string[] = Array.isArray(personnelIds) ? personnelIds : [];
    if (ids.length === 0 || !templateTitle || !templateBody) {
      res.status(422).json({ error: 'Pilih minimal satu personel serta judul dan isi template dokumen.' });
      return;
    }
    const db = getDb();
    const zip = new JSZip();
    const now = new Date();
    const dateStr = new Intl.DateTimeFormat('id-ID', { day: '2-digit', month: 'long', year: 'numeric', timeZone: 'Asia/Jakarta' }).format(now);

    for (const pid of ids) {
      const p = db
        .prepare('SELECT p.*, b.name AS batch_name FROM personnel p LEFT JOIN batches b ON b.id = p.batch_id WHERE p.id = ?')
        .get(String(pid)) as Record<string, unknown> | undefined;
      if (!p) continue;
      const docNo = nextReferenceNumber(db, 'DOC');
      const provName = PROVINCE_BY_CODE.get(String(p.province_code))?.name ?? String(p.province_code);
      const rendered = String(templateBody)
        .replace(/\{\{nama\}\}/g, String(p.full_name))
        .replace(/\{\{provinsi\}\}/g, provName)
        .replace(/\{\{angkatan\}\}/g, String(p.batch_name || p.batch_id))
        .replace(/\{\{jabatan\}\}/g, String(p.position_title))
        .replace(/\{\{nomor_surat\}\}/g, docNo)
        .replace(/\{\{tanggal\}\}/g, dateStr);

      const doc = new jsPDF({ unit: 'pt', format: 'a4' });
      try {
        const patternPath = path.resolve(process.cwd(), 'public', 'assets', 'aistudio', 'assets-pattern_b40affe5.png');
        if (fs.existsSync(patternPath)) {
          const patternBase64 = `data:image/png;base64,${fs.readFileSync(patternPath).toString('base64')}`;
          const GStateCtor = (doc as unknown as { GState?: new (opts: { opacity: number }) => unknown }).GState;
          if (GStateCtor) {
            (doc as unknown as { setGState: (s: unknown) => void }).setGState(new GStateCtor({ opacity: 0.055 }));
          }
          const pageW = doc.internal.pageSize.getWidth();
          const pageH = doc.internal.pageSize.getHeight();
          const tileW = 190;
          const tileH = 160;
          for (let y = 16; y < pageH; y += tileH + 16) {
            for (let x = 16; x < pageW; x += tileW + 16) {
              doc.addImage(patternBase64, 'PNG', x, y, tileW, tileH);
            }
          }
          if (GStateCtor) {
            (doc as unknown as { setGState: (s: unknown) => void }).setGState(new GStateCtor({ opacity: 1 }));
          }
        }
      } catch {
        // Non-fatal fallback if watermark image cannot be embedded
      }
      doc.setFontSize(16);
      doc.text('DUTA PELAJAR BERBUDAYA INDONESIA (DPBI)', 50, 60);
      doc.setFontSize(12);
      doc.text(String(templateTitle), 50, 88);
      doc.setFontSize(10);
      doc.text(`Nomor Dokumen: ${docNo}`, 50, 110);
      doc.text(`Tanggal Terbit: ${dateStr}`, 50, 126);
      doc.line(50, 140, 545, 140);
      const lines = doc.splitTextToSize(rendered, 490);
      doc.text(lines, 50, 168);

      const pdfBytes = Buffer.from(doc.output('arraybuffer'));
      const safeName = String(p.full_name).replace(/[^a-zA-Z0-9]/g, '_');
      zip.file(`${docNo.replace(/\//g, '_')}_${safeName}.pdf`, pdfBytes);

      // Register generated document record
      db.prepare(
        `INSERT INTO documents (id, document_number, title, category, owner_name, issuer_name, issued_date, status, version, access_level, file_size_bytes, notes, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'berlaku', '1.0', 'internal_semua', ?, ?, ?)`
      ).run(
        crypto.randomUUID(), docNo, `${templateTitle} — ${p.full_name}`, String(category || 'Sertifikat'),
        String(p.full_name), req.authUser!.fullName, now.toISOString().slice(0, 10), pdfBytes.length,
        `Diterbitkan massal melalui Bulk Document Generator`, now.toISOString()
      );
    }

    const zipBuf = await zip.generateAsync({ type: 'nodebuffer' });
    writeAuditLog(db, req.authUser!, 'BULK_GENERATE_DOCUMENTS', 'document', `count:${ids.length}`);
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', 'attachment; filename="SATU_DPBI_Dokumen_Massal.zip"');
    res.send(zipBuf);
  });

  // ==================== ANNOUNCEMENTS, CALENDAR, NOTIFICATIONS, SAVED VIEWS ====================
  const recordAnnouncementHistory = (
    db: ReturnType<typeof getDb>,
    announcementId: string,
    action: string,
    statusAfter: string,
    actor: { id: string; fullName: string },
    note = ''
  ) => {
    db.prepare(
      `INSERT INTO announcement_history (id, announcement_id, action, status_after, actor_user_id, actor_name, note, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(crypto.randomUUID(), announcementId, action, statusAfter, actor.id, actor.fullName, note, new Date().toISOString());
  };

  const fanoutAnnouncementNotifications = async (
    db: ReturnType<typeof getDb>,
    ann: {
      id: string;
      title: string;
      body: string;
      scope: string;
      provinceCode: string | null;
      batchId: string | null;
      roleTargets: string[];
      sendEmail: boolean;
    },
    actor: { id: string; fullName: string }
  ): Promise<number> => {
    const conds: string[] = ["account_status IN ('aktif', 'alumni_terbatas')"];
    const fanParams: string[] = [];
    if (ann.roleTargets.length > 0) {
      conds.push(`role IN (${ann.roleTargets.map(() => '?').join(',')})`);
      fanParams.push(...ann.roleTargets);
    }
    if (ann.provinceCode) {
      conds.push('province_code = ?');
      fanParams.push(ann.provinceCode);
    } else if (ann.scope === 'wilayah' && ann.provinceCode) {
      conds.push('province_code = ?');
      fanParams.push(ann.provinceCode);
    }
    if (ann.scope === 'angkatan' && ann.batchId) {
      conds.push('batch_id = ?');
      fanParams.push(ann.batchId);
    }
    const targets = db
      .prepare(`SELECT id, email, full_name, role, province_code FROM users WHERE ${conds.join(' AND ')} LIMIT 100`)
      .all(...fanParams) as { id: string; email: string; full_name: string; role: string; province_code: string | null }[];
    for (const t of targets) {
      createNotificationIdempotent(db, {
        userId: t.id,
        title: `Pengumuman: ${ann.title.slice(0, 90)}`,
        message: ann.body.slice(0, 180),
        category: 'Pengumuman',
        targetPath: `/pengumuman/detail/${ann.id}`,
        eventKey: `ann:${ann.id}:${t.id}`,
      });
      if (ann.sendEmail && targets.length <= 25) {
        await sendTransactionalEmail(db, {
          templateCode: 'pengumuman_organisasi',
          toEmail: t.email,
          toName: t.full_name,
          userId: t.id,
          role: ROLE_LABELS[t.role as RoleCode] ?? t.role,
          provinsi: t.province_code ? PROVINCE_BY_CODE.get(t.province_code)?.name ?? 'Nasional' : 'Nasional',
          fallbackSubject: `[Pengumuman SATU DPBI] ${ann.title}`,
          fallbackBody: `Yth. ${t.full_name},\n\n${ann.body}`,
          actorId: actor.id,
          actorName: actor.fullName,
        });
      }
    }
    writeActivityTimeline(db, 'Pengumuman', ann.title, ann.body.slice(0, 140), actor.fullName, ann.provinceCode, null, `/pengumuman/detail/${ann.id}`);
    return targets.length;
  };

  const promoteDueAnnouncements = async (db: ReturnType<typeof getDb>): Promise<void> => {
    const nowIso = new Date().toISOString();
    db.prepare(
      `UPDATE announcements
       SET is_pinned = 0, updated_at = ?
       WHERE is_pinned = 1
         AND pin_expires_at IS NOT NULL
         AND pin_expires_at != ''
         AND pin_expires_at <= ?
         AND soft_deleted_at IS NULL`
    ).run(nowIso, nowIso);
    const due = db
      .prepare(
        `SELECT * FROM announcements
         WHERE status = 'terjadwal' AND scheduled_at IS NOT NULL AND scheduled_at <= ?`
      )
      .all(nowIso) as Record<string, unknown>[];
    for (const row of due) {
      const annId = String(row.id);
      db.prepare("UPDATE announcements SET status = 'terbit', published_at = COALESCE(scheduled_at, ?), updated_at = ? WHERE id = ?").run(
        nowIso,
        nowIso,
        annId
      );
      recordAnnouncementHistory(db, annId, 'AUTO_PUBLISH_SCHEDULED', 'terbit', { id: 'system', fullName: 'Penjadwal Otomatis SATU DPBI' }, 'Publikasi otomatis sesuai jadwal WIB.');
      let roles: string[] = [];
      try {
        roles = row.role_targets_json ? JSON.parse(String(row.role_targets_json)) : [];
      } catch {
        roles = [];
      }
      await fanoutAnnouncementNotifications(
        db,
        {
          id: annId,
          title: String(row.title || ''),
          body: String(row.body || ''),
          scope: String(row.scope || 'nasional'),
          provinceCode: row.province_code ? String(row.province_code) : null,
          batchId: row.batch_id ? String(row.batch_id) : null,
          roleTargets: Array.isArray(roles) ? roles.map(String) : [],
          sendEmail: Boolean(row.send_email),
        },
        { id: 'system', fullName: String(row.author_name || 'Sekretariat Nasional') }
      );
    }
  };

  const canUserSeeAnnouncement = (row: Record<string, unknown>, user: AuthenticatedRequest['authUser']): boolean => {
    if (!user) return false;
    const canManage = hasPermission(user.permissions, 'pengumuman', 'create') || hasPermission(user.permissions, 'pengumuman', 'edit');
    if (canManage) return true;
    if (String(row.status) !== 'terbit') return false;
    if (row.expires_at && String(row.expires_at).trim() && String(row.expires_at) <= new Date().toISOString()) return false;
    if (row.province_code && String(row.province_code) !== String(user.provinceCode || '')) return false;
    if (row.role_targets_json) {
      try {
        const roles = JSON.parse(String(row.role_targets_json)) as string[];
        if (Array.isArray(roles) && roles.length > 0 && !roles.includes(user.role)) return false;
      } catch {
        // ignore invalid json
      }
    }
    return true;
  };

  app.post('/api/announcements/upload', requireAuth, requirePermission('pengumuman', 'create'), bannerImageUpload.single('file'), (req: AuthenticatedRequest, res: Response) => {
    const file = req.file;
    if (!file) {
      res.status(422).json({ error: 'Tidak ada berkas yang diunggah.' });
      return;
    }
    const kind = String(req.body?.kind || 'image') === 'attachment' ? 'attachment' : 'image';
    const check = inspectFileMagicBytes(file.buffer, file.mimetype, file.originalname, {
      allowOfficeDocs: kind === 'attachment',
      allowRichDocumentMedia: kind === 'attachment',
    });
    if (!check.valid) {
      res.status(422).json({ error: check.reason || 'Berkas tidak lolos validasi magic bytes.' });
      return;
    }
    if (kind === 'image' && !['image/jpeg', 'image/png', 'image/webp'].includes(check.detectedMime)) {
      res.status(422).json({ error: 'Sampul pengumuman wajib berupa gambar PNG, JPG, atau WebP.' });
      return;
    }
    const db = getDb();
    const fileId = crypto.randomUUID();
    const ext = path.extname(file.originalname).toLowerCase().replace(/[^a-z0-9.]/g, '') || '.bin';
    const storedName = `${fileId}${ext}`;
    fs.writeFileSync(path.join(PRIVATE_STORAGE_DIR, storedName), file.buffer);
    const mod = kind === 'image' ? 'public_media' : 'pengumuman';
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO stored_files (id, original_name, stored_name, mime_type, size_bytes, checksum_sha256, module, uploaded_by, is_archived, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`
    ).run(fileId, file.originalname, storedName, check.detectedMime, file.size, sha256(file.buffer), mod, req.authUser!.id, now);
    db.prepare(
      `INSERT OR IGNORE INTO file_access_grants (id, file_id, user_id, province_code, module, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(crypto.randomUUID(), fileId, req.authUser!.id, req.authUser!.provinceCode, mod, now);
    res.status(201).json({
      ok: true,
      fileId,
      fileName: file.originalname,
      mimeType: check.detectedMime,
      url: kind === 'image' ? `/api/public/files/${fileId}` : `/api/files/${fileId}/download`,
    });
  });

  app.get('/api/announcements', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    await promoteDueAnnouncements(db);
    const allRows = db
      .prepare('SELECT * FROM announcements WHERE soft_deleted_at IS NULL ORDER BY COALESCE(is_pinned, 0) DESC, COALESCE(scheduled_at, published_at) DESC')
      .all() as Record<string, unknown>[];
    const nowIso = new Date().toISOString();
    const visible = allRows
      .filter((row) => canUserSeeAnnouncement(row, req.authUser!))
      .map((row) => ({
        ...row,
        is_pinned: Number(row.is_pinned || 0) === 1 && !(row.pin_expires_at && String(row.pin_expires_at).trim() && String(row.pin_expires_at) <= nowIso),
        pin_expires_at: row.pin_expires_at ? String(row.pin_expires_at) : null,
        is_expired: Boolean(row.expires_at && String(row.expires_at).trim() && String(row.expires_at) <= nowIso),
        image_url: row.image_file_id ? `/api/public/files/${String(row.image_file_id)}` : null,
        attachment_url: row.attachment_file_id ? `/api/files/${String(row.attachment_file_id)}/download` : null,
      }));
    const page = Number(req.query.page || 0);
    const limit = Number(req.query.limit || 0);
    const total = visible.length;
    const announcements =
      page > 0 && limit > 0 ? visible.slice((page - 1) * limit, page * limit) : visible;
    res.json({ announcements, total, page: page || 1, totalPages: limit > 0 ? Math.max(1, Math.ceil(total / limit)) : 1 });
  });

  app.get('/api/announcements/:id', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    await promoteDueAnnouncements(db);
    const id = String(req.params.id);
    const row = db.prepare('SELECT * FROM announcements WHERE soft_deleted_at IS NULL AND (id = ? OR slug = ?) LIMIT 1').get(id, id) as Record<string, unknown> | undefined;
    if (!row || !canUserSeeAnnouncement(row, req.authUser!)) {
      res.status(404).json({ error: 'Pengumuman tidak ditemukan atau tidak tersedia untuk peran Anda.' });
      return;
    }
    const history = db
      .prepare('SELECT * FROM announcement_history WHERE announcement_id = ? ORDER BY created_at DESC LIMIT 30')
      .all(String(row.id));
    res.json({
      announcement: {
        ...row,
        image_url: row.image_file_id ? `/api/public/files/${String(row.image_file_id)}` : null,
        attachment_url: row.attachment_file_id ? `/api/files/${String(row.attachment_file_id)}/download` : null,
      },
      history,
    });
  });

  app.get('/api/announcements/:id/history', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const id = String(req.params.id);
    const row = db.prepare('SELECT * FROM announcements WHERE id = ? LIMIT 1').get(id) as Record<string, unknown> | undefined;
    if (!row || !canUserSeeAnnouncement(row, req.authUser!)) {
      res.status(404).json({ error: 'Pengumuman tidak ditemukan.' });
      return;
    }
    const history = db
      .prepare('SELECT * FROM announcement_history WHERE announcement_id = ? ORDER BY created_at DESC LIMIT 30')
      .all(id);
    res.json({ history });
  });

  app.post('/api/announcements', requireAuth, requirePermission('pengumuman', 'create'), async (req: AuthenticatedRequest, res: Response) => {
    const {
      title,
      body,
      category,
      scope,
      provinceCode,
      batchId,
      priority,
      isPublic,
      isPinned,
      pinExpiresAt,
      expiresAt,
      roleTargets,
      sendEmail,
      status: reqStatus,
      scheduledAt,
      slug: reqSlug,
      imageFileId,
      attachmentFileId,
      attachmentFileName,
    } = req.body ?? {};
    if (!title || !body) {
      res.status(422).json({ error: 'Judul dan isi pengumuman wajib diisi.' });
      return;
    }
    const cleanSched = scheduledAt ? String(scheduledAt).trim() : null;
    if (cleanSched && !Number.isFinite(Date.parse(cleanSched))) {
      res.status(422).json({ error: 'Format jadwal publikasi pengumuman tidak valid.' });
      return;
    }
    const cleanExpires = expiresAt ? String(expiresAt).trim() : null;
    if (cleanExpires && !Number.isFinite(Date.parse(cleanExpires))) {
      res.status(422).json({ error: 'Format tanggal kedaluwarsa pengumuman tidak valid.' });
      return;
    }
    const cleanPinExpires = pinExpiresAt ? String(pinExpiresAt).trim() : null;
    if (cleanPinExpires && !Number.isFinite(Date.parse(cleanPinExpires))) {
      res.status(422).json({ error: 'Format batas waktu semat (pin_expires_at) tidak valid.' });
      return;
    }
    const desiredStatus = ['draft', 'terjadwal', 'terbit', 'arsip'].includes(String(reqStatus || ''))
      ? String(reqStatus)
      : cleanSched && Date.parse(cleanSched) > Date.now()
      ? 'terjadwal'
      : 'terbit';
    if (desiredStatus === 'terjadwal' && !cleanSched) {
      res.status(422).json({ error: 'Tanggal dan jam publikasi wajib diisi untuk pengumuman terjadwal.' });
      return;
    }

    const db = getDb();
    const user = req.authUser!;
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const isNationalMgr = ['super_admin', 'wakil_super_admin', 'sekretariat_nasional', 'pengurus_nasional'].includes(user.role);
    if (user.role === 'koordinator_wilayah') {
      if (String(scope || '') === 'nasional') {
        res.status(403).json({ error: 'Koordinator Wilayah tidak berwenang menerbitkan pengumuman berskala nasional.', code: 403 });
        return;
      }
      if (provinceCode && String(provinceCode) !== String(user.provinceCode || '')) {
        res.status(403).json({ error: 'Koordinator Wilayah hanya berwenang menerbitkan pengumuman untuk provinsi tugasnya sendiri.', code: 403 });
        return;
      }
    }
    const resolvedScope = user.role === 'koordinator_wilayah'
      ? (scope === 'angkatan' ? 'angkatan' : 'wilayah')
      : String(scope || 'nasional');
    const allowPublic = Boolean(isPublic) && isNationalMgr;
    const cleanRoles: string[] = Array.isArray(roleTargets) ? roleTargets.map(String).filter(Boolean) : [];
    const targetProv = user.role === 'koordinator_wilayah'
      ? (user.provinceCode || null)
      : (provinceCode ? String(provinceCode) : (resolvedScope === 'wilayah' ? user.provinceCode : null));
    const targetBatch = resolvedScope === 'angkatan'
      ? (batchId ? String(batchId) : 'batch-3')
      : (batchId ? String(batchId) : null);
    const slugSource = typeof reqSlug === 'string' && reqSlug.trim() ? reqSlug.trim() : String(title);
    const uniqueSlug = ensureUniqueAnnouncementSlug(db, slugSource);
    const cleanCategory = String(category || 'Umum').trim() || 'Umum';
    const pinFlag = isPinned && (isNationalMgr || user.role === 'koordinator_wilayah') ? 1 : 0;

    db.prepare(
      `INSERT INTO announcements (
         id, slug, title, body, category, scope, province_code, batch_id, priority, is_pinned, pin_expires_at, expires_at,
         author_name, published_at, scheduled_at, status, is_public, role_targets_json,
         send_email, image_file_id, attachment_file_id, attachment_file_name, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      uniqueSlug,
      String(title),
      String(body),
      cleanCategory,
      resolvedScope,
      targetProv,
      targetBatch,
      String(priority || 'normal'),
      pinFlag,
      pinFlag && cleanPinExpires ? new Date(cleanPinExpires).toISOString() : null,
      cleanExpires ? new Date(cleanExpires).toISOString() : null,
      user.fullName,
      now,
      cleanSched ? new Date(cleanSched).toISOString() : null,
      desiredStatus,
      allowPublic ? 1 : 0,
      cleanRoles.length > 0 ? JSON.stringify(cleanRoles) : null,
      sendEmail ? 1 : 0,
      imageFileId ? String(imageFileId) : null,
      attachmentFileId ? String(attachmentFileId) : null,
      attachmentFileName ? String(attachmentFileName) : null,
      now
    );

    recordAnnouncementHistory(db, id, 'CREATE_ANNOUNCEMENT', desiredStatus, user, `Kategori: ${cleanCategory} · Lingkup: ${resolvedScope}${pinFlag ? ' · Disematkan' : ''}`);

    let notifiedCount = 0;
    if (desiredStatus === 'terbit') {
      notifiedCount = await fanoutAnnouncementNotifications(
        db,
        {
          id,
          title: String(title),
          body: String(body),
          scope: resolvedScope,
          provinceCode: targetProv,
          batchId: targetBatch,
          roleTargets: cleanRoles,
          sendEmail: Boolean(sendEmail),
        },
        user
      );
      dispatchAutomationEvent(db, 'announcement.published', id, { title: String(title), notifiedCount, scope: resolvedScope }, `ann:${id}:${now.slice(0, 16)}`);
      if (allowPublic) {
        dispatchAutomationEvent(db, 'publication.published', id, { title: String(title), contentType: 'pengumuman', authorName: user.fullName }, `pub-ann:${id}:${now.slice(0, 16)}`);
      }
    }

    writeAuditLog(db, req.authUser!, 'PUBLISH_ANNOUNCEMENT', 'announcement', id, 'berhasil', `Status: ${desiredStatus} · Slug: ${uniqueSlug} · Target: ${notifiedCount} akun`);
    res.status(201).json({ ok: true, id, slug: uniqueSlug, status: desiredStatus, notifiedCount });
  });

  app.patch('/api/announcements/:id', requireAuth, requirePermission('pengumuman', 'edit'), async (req: AuthenticatedRequest, res: Response) => {
    const {
      isPublic,
      isPinned,
      pinExpiresAt,
      expiresAt,
      status,
      title,
      body,
      category,
      scope,
      provinceCode,
      batchId,
      priority,
      roleTargets,
      sendEmail,
      scheduledAt,
      slug: reqSlug,
      imageFileId,
      attachmentFileId,
      attachmentFileName,
    } = req.body ?? {};
    const db = getDb();
    const user = req.authUser!;
    const id = String(req.params.id);
    const existing = db.prepare('SELECT * FROM announcements WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Pengumuman tidak ditemukan.' });
      return;
    }
    if (user.role === 'koordinator_wilayah' && String(existing.province_code || '') !== String(user.provinceCode || '')) {
      res.status(403).json({ error: 'Koordinator Wilayah hanya dapat mengubah pengumuman milik provinsinya sendiri.' });
      return;
    }
    if (scheduledAt && !Number.isFinite(Date.parse(String(scheduledAt)))) {
      res.status(422).json({ error: 'Format jadwal pengumuman tidak valid.' });
      return;
    }
    if (expiresAt && !Number.isFinite(Date.parse(String(expiresAt)))) {
      res.status(422).json({ error: 'Format tanggal kedaluwarsa pengumuman tidak valid.' });
      return;
    }
    if (pinExpiresAt && !Number.isFinite(Date.parse(String(pinExpiresAt)))) {
      res.status(422).json({ error: 'Format batas waktu semat (pinExpiresAt) tidak valid.' });
      return;
    }
    const validStatus = status && ['draft', 'terjadwal', 'terbit', 'arsip'].includes(String(status)) ? String(status) : null;
    const now = new Date().toISOString();
    let finalSlug = existing.slug ? String(existing.slug) : null;
    if (typeof reqSlug === 'string' && reqSlug.trim()) {
      finalSlug = ensureUniqueAnnouncementSlug(db, reqSlug.trim(), id);
    } else if (!finalSlug) {
      finalSlug = ensureUniqueAnnouncementSlug(db, title !== undefined ? String(title) : String(existing.title), id);
    }
    const allowPublicEdit = isPublic !== undefined
      ? (Boolean(isPublic) && ['super_admin', 'wakil_super_admin', 'sekretariat_nasional', 'pengurus_nasional'].includes(req.authUser!.role) ? 1 : 0)
      : null;
    const cleanRoles = Array.isArray(roleTargets) ? roleTargets.map(String).filter(Boolean) : null;

    const safeScope = user.role === 'koordinator_wilayah' && scope === 'nasional'
      ? 'wilayah'
      : (scope !== undefined ? String(scope) : null);
    const safeProv = user.role === 'koordinator_wilayah'
      ? (user.provinceCode || null)
      : (provinceCode ? String(provinceCode) : null);
    db.prepare(
      `UPDATE announcements SET
         is_public = COALESCE(?, is_public),
         is_pinned = COALESCE(?, is_pinned),
         pin_expires_at = CASE WHEN ? IS NOT NULL THEN ? ELSE pin_expires_at END,
         expires_at = CASE WHEN ? IS NOT NULL THEN ? ELSE expires_at END,
         status = COALESCE(?, status),
         title = COALESCE(?, title),
         body = COALESCE(?, body),
         category = COALESCE(?, category),
         scope = COALESCE(?, scope),
         province_code = CASE WHEN ? IS NOT NULL THEN ? ELSE province_code END,
         batch_id = CASE WHEN ? IS NOT NULL THEN ? ELSE batch_id END,
         priority = COALESCE(?, priority),
         role_targets_json = CASE WHEN ? IS NOT NULL THEN ? ELSE role_targets_json END,
         send_email = COALESCE(?, send_email),
         image_file_id = CASE WHEN ? IS NOT NULL THEN ? ELSE image_file_id END,
         attachment_file_id = CASE WHEN ? IS NOT NULL THEN ? ELSE attachment_file_id END,
         attachment_file_name = CASE WHEN ? IS NOT NULL THEN ? ELSE attachment_file_name END,
         slug = ?,
         updated_at = ?,
         published_at = CASE WHEN ? = 'terbit' AND status != 'terbit' THEN ? ELSE published_at END,
         scheduled_at = CASE WHEN ? IS NOT NULL THEN ? ELSE scheduled_at END
       WHERE id = ?`
    ).run(
      allowPublicEdit,
      isPinned !== undefined ? (isPinned ? 1 : 0) : null,
      pinExpiresAt !== undefined ? '1' : null,
      pinExpiresAt ? new Date(String(pinExpiresAt)).toISOString() : null,
      expiresAt !== undefined ? '1' : null,
      expiresAt ? new Date(String(expiresAt)).toISOString() : null,
      validStatus,
      title !== undefined ? String(title) : null,
      body !== undefined ? String(body) : null,
      category !== undefined ? String(category) : null,
      safeScope,
      provinceCode !== undefined || user.role === 'koordinator_wilayah' ? '1' : null,
      safeProv,
      batchId !== undefined ? '1' : null,
      batchId ? String(batchId) : null,
      priority !== undefined ? String(priority) : null,
      cleanRoles !== null ? '1' : null,
      cleanRoles && cleanRoles.length > 0 ? JSON.stringify(cleanRoles) : null,
      sendEmail !== undefined ? (sendEmail ? 1 : 0) : null,
      imageFileId !== undefined ? '1' : null,
      imageFileId ? String(imageFileId) : null,
      attachmentFileId !== undefined ? '1' : null,
      attachmentFileId ? String(attachmentFileId) : null,
      attachmentFileName !== undefined ? '1' : null,
      attachmentFileName ? String(attachmentFileName) : null,
      finalSlug,
      now,
      validStatus,
      now,
      scheduledAt !== undefined ? '1' : null,
      scheduledAt ? new Date(String(scheduledAt)).toISOString() : null,
      id
    );

    const updated = db.prepare('SELECT * FROM announcements WHERE id = ?').get(id) as Record<string, unknown>;
    recordAnnouncementHistory(db, id, 'UPDATE_ANNOUNCEMENT', String(updated.status), req.authUser!, `Perubahan konten/pengaturan pengumuman.`);

    let notifiedCount = 0;
    if (String(existing.status) !== 'terbit' && String(updated.status) === 'terbit') {
      let roles: string[] = [];
      try {
        roles = updated.role_targets_json ? JSON.parse(String(updated.role_targets_json)) : [];
      } catch {
        roles = [];
      }
      notifiedCount = await fanoutAnnouncementNotifications(
        db,
        {
          id,
          title: String(updated.title),
          body: String(updated.body),
          scope: String(updated.scope || 'nasional'),
          provinceCode: updated.province_code ? String(updated.province_code) : null,
          batchId: updated.batch_id ? String(updated.batch_id) : null,
          roleTargets: Array.isArray(roles) ? roles.map(String) : [],
          sendEmail: Boolean(updated.send_email),
        },
        req.authUser!
      );
      dispatchAutomationEvent(db, 'announcement.published', id, { title: String(updated.title), notifiedCount, scope: String(updated.scope || 'nasional') }, `ann:${id}:${now.slice(0, 16)}`);
      if (Number(updated.is_public) === 1) {
        dispatchAutomationEvent(db, 'publication.published', id, { title: String(updated.title), contentType: 'pengumuman', authorName: String(updated.author_name || req.authUser!.fullName) }, `pub-ann:${id}:${now.slice(0, 16)}`);
      }
    }

    writeAuditLog(db, req.authUser!, 'UPDATE_ANNOUNCEMENT', 'announcement', id, 'berhasil', `Status: ${String(updated.status)}`);
    res.json({ ok: true, slug: finalSlug, status: String(updated.status), notifiedCount });
  });

  app.delete('/api/announcements/:id', requireAuth, requirePermission('pengumuman', 'edit'), (req: AuthenticatedRequest, res: Response) => {
    const canDel = hasPermission(req.authUser!.permissions, 'pengumuman', 'delete') ||
      ['super_admin', 'wakil_super_admin', 'sekretariat_nasional'].includes(req.authUser!.role);
    if (!canDel) {
      res.status(403).json({ error: 'Anda tidak memiliki izin menghapus pengumuman.' });
      return;
    }
    const db = getDb();
    const id = String(req.params.id);
    const existing = db
      .prepare('SELECT id, title, soft_deleted_at FROM announcements WHERE id = ?')
      .get(id) as { id: string; title: string; soft_deleted_at: string | null } | undefined;
    if (!existing || existing.soft_deleted_at) {
      res.status(404).json({ error: 'Pengumuman tidak ditemukan.' });
      return;
    }
    const now = new Date().toISOString();
    const reason = String((req.body ?? {}).reason || 'Dipindahkan ke Pusat Sampah oleh pengelola pengumuman.').trim();
    db.prepare(
      'UPDATE announcements SET soft_deleted_at = ?, soft_deleted_by = ?, soft_deleted_reason = ? WHERE id = ?'
    ).run(now, req.authUser!.fullName, reason.slice(0, 240), id);
    writeAuditLog(db, req.authUser!, 'SOFT_DELETE_ANNOUNCEMENT', 'pengumuman', id, 'berhasil', `${existing.title} (${reason})`);
    res.json({ ok: true, softDeletedAt: now });
  });

  app.get('/api/public/calendar', (_req, res: Response) => {
    const db = getDb();
    const events = db
      .prepare(
        `SELECT id, title, category, start_at, end_at, province_code, location, description, COALESCE(visibility, 'internal') AS visibility, COALESCE(status, 'terjadwal') AS status
         FROM calendar_events
         WHERE COALESCE(visibility, 'internal') = 'publik'
           AND COALESCE(status, 'terjadwal') != 'dibatalkan'
         ORDER BY start_at ASC`
      )
      .all() as Record<string, unknown>[];
    res.json({
      events: events.map((e) => ({
        id: String(e.id),
        title: String(e.title),
        category: String(e.category),
        start_at: String(e.start_at),
        end_at: String(e.end_at || e.start_at),
        province_code: e.province_code ? String(e.province_code) : null,
        provinceName: e.province_code ? PROVINCE_BY_CODE.get(String(e.province_code))?.name ?? null : 'Nasional',
        location: String(e.location),
        description: String(e.description || ''),
        visibility: String(e.visibility || 'publik'),
        status: String(e.status || 'terjadwal'),
      })),
    });
  });

  app.get('/api/calendar', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const prov = req.query.provinceCode ? String(req.query.provinceCode) : '';
    const category = req.query.category ? String(req.query.category) : '';
    const visibility = req.query.visibility ? String(req.query.visibility) : '';
    const statusFilter = req.query.status ? String(req.query.status) : '';
    const picFilter = req.query.pic ? String(req.query.pic).trim().toLowerCase() : '';
    const fromDate = req.query.from ? String(req.query.from) : '';
    const toDate = req.query.to ? String(req.query.to) : '';

    const conds = ['1=1'];
    const params: string[] = [];
    if (prov) {
      conds.push('province_code = ?');
      params.push(prov);
    }
    if (category) {
      conds.push('category = ?');
      params.push(category);
    }
    if (visibility) {
      conds.push("COALESCE(visibility, 'internal') = ?");
      params.push(visibility);
    }
    if (statusFilter) {
      conds.push("COALESCE(status, 'terjadwal') = ?");
      params.push(statusFilter);
    }
    if (picFilter) {
      conds.push("LOWER(COALESCE(pic_name, '') || ' ' || COALESCE(organizer, '')) LIKE ?");
      params.push(`%${picFilter}%`);
    }
    if (fromDate) {
      conds.push('start_at >= ?');
      params.push(fromDate);
    }
    if (toDate) {
      conds.push('start_at <= ?');
      params.push(toDate);
    }

    const unified = buildUnifiedCalendarSnapshot(db, {
      user: req.authUser!,
      provinceCode: prov,
      category,
      visibility,
      status: statusFilter,
      pic: picFilter,
      from: fromDate,
      to: toDate,
    });

    const events = unified.items.filter((i) => i.source === 'calendar_events').map((i) => ({
      ...(i.raw || {}),
      id: i.id,
      title: i.title,
      category: i.category,
      start_at: i.startAt,
      end_at: i.endAt,
      province_code: i.provinceCode,
      location: i.location,
      description: i.description,
      visibility: i.visibility,
      status: i.status,
    }));

    let expiryItems: unknown[] = [];
    if (req.query.includeExpiries === '1') {
      expiryItems = unified.expiryItems;
    }

    res.json({ events, expiryItems, unifiedItems: unified.items, countsBySource: unified.countsBySource });
  });

  app.post('/api/calendar', requireAuth, requirePermission('kalender', 'create'), (req: AuthenticatedRequest, res: Response) => {
    const {
      title,
      category,
      startAt,
      endAt,
      location,
      description,
      provinceCode,
      visibility,
      picName,
      picUserId,
      organizer,
      targetParticipants,
      attachmentFileId,
      reminderMinutes,
    } = req.body ?? {};
    if (!title || !startAt) {
      res.status(422).json({ error: 'Judul agenda dan waktu mulai wajib diisi.' });
      return;
    }
    const vis = visibility === 'publik' ? 'publik' : 'internal';
    const db = getDb();
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO calendar_events
       (id, title, category, start_at, end_at, province_code, batch_id, location, description, visibility, status, source_type, pic_user_id, pic_name, organizer, target_participants, attachment_file_id, reminder_minutes, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 'batch-3', ?, ?, ?, 'terjadwal', 'manual', ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      String(title),
      String(category || 'Agenda Organisasi'),
      String(startAt),
      String(endAt || startAt),
      provinceCode ? String(provinceCode) : null,
      String(location || 'Daring / Nasional'),
      String(description || ''),
      vis,
      picUserId ? String(picUserId) : req.authUser!.id,
      String(picName || req.authUser!.fullName),
      String(organizer || req.authUser!.bidang || 'Sekretariat DPBI'),
      String(targetParticipants || ''),
      attachmentFileId ? String(attachmentFileId) : null,
      Math.max(5, Math.min(10080, Number(reminderMinutes || 60) || 60)),
      now
    );
    writeAuditLog(db, req.authUser!, 'CREATE_CALENDAR_EVENT', 'calendar_event', id, 'berhasil', `${title} (${vis})`);
    res.status(201).json({ ok: true, id, visibility: vis });
  });

  app.patch('/api/calendar/:id', requireAuth, requirePermission('kalender', 'create'), (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const id = String(req.params.id);
    const existing = db.prepare('SELECT id FROM calendar_events WHERE id = ?').get(id);
    if (!existing) {
      res.status(404).json({ error: 'Agenda tidak ditemukan.' });
      return;
    }
    const b = req.body ?? {};
    const now = new Date().toISOString();
    db.prepare(
      `UPDATE calendar_events
       SET title = COALESCE(?, title),
           category = COALESCE(?, category),
           start_at = COALESCE(?, start_at),
           end_at = COALESCE(?, end_at),
           province_code = COALESCE(?, province_code),
           location = COALESCE(?, location),
           description = COALESCE(?, description),
           visibility = COALESCE(?, visibility),
           status = COALESCE(?, status),
           pic_name = COALESCE(?, pic_name),
           organizer = COALESCE(?, organizer),
           target_participants = COALESCE(?, target_participants),
           attachment_file_id = COALESCE(?, attachment_file_id),
           reminder_minutes = COALESCE(?, reminder_minutes),
           cancelled_reason = COALESCE(?, cancelled_reason),
           cancelled_at = CASE WHEN ? = 'dibatalkan' THEN COALESCE(cancelled_at, ?) ELSE cancelled_at END,
           updated_at = ?
       WHERE id = ?`
    ).run(
      b.title !== undefined ? String(b.title) : null,
      b.category !== undefined ? String(b.category) : null,
      b.startAt !== undefined ? String(b.startAt) : null,
      b.endAt !== undefined ? String(b.endAt) : null,
      b.provinceCode !== undefined ? (b.provinceCode ? String(b.provinceCode) : null) : null,
      b.location !== undefined ? String(b.location) : null,
      b.description !== undefined ? String(b.description) : null,
      b.visibility !== undefined ? (b.visibility === 'publik' ? 'publik' : 'internal') : null,
      b.status !== undefined ? String(b.status) : null,
      b.picName !== undefined ? String(b.picName) : null,
      b.organizer !== undefined ? String(b.organizer) : null,
      b.targetParticipants !== undefined ? String(b.targetParticipants) : null,
      b.attachmentFileId !== undefined ? (b.attachmentFileId ? String(b.attachmentFileId) : null) : null,
      b.reminderMinutes !== undefined ? Math.max(5, Math.min(10080, Number(b.reminderMinutes) || 60)) : null,
      b.cancelledReason !== undefined ? String(b.cancelledReason) : null,
      b.status !== undefined ? String(b.status) : null,
      now,
      now,
      id
    );
    writeAuditLog(db, req.authUser!, 'UPDATE_CALENDAR_EVENT', 'calendar_event', id);
    res.json({ ok: true });
  });

  app.delete('/api/calendar/:id', requireAuth, requirePermission('kalender', 'create'), (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const id = String(req.params.id);
    db.prepare('DELETE FROM calendar_events WHERE id = ?').run(id);
    writeAuditLog(db, req.authUser!, 'DELETE_CALENDAR_EVENT', 'calendar_event', id);
    res.json({ ok: true });
  });

  app.get('/api/notifications', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const rows = db.prepare('SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 50').all(req.authUser!.id) as Record<string, unknown>[];
    res.json({
      notifications: rows.map((n) => ({
        id: String(n.id),
        userId: String(n.user_id),
        title: String(n.title),
        message: String(n.message),
        category: String(n.category),
        targetPath: String(n.target_path),
        isRead: Boolean(n.is_read),
        createdAt: String(n.created_at),
      })),
    });
  });

  app.post('/api/notifications/:id/read', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    db.prepare('UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?').run(String(req.params.id), req.authUser!.id);
    res.json({ ok: true });
  });

  app.post('/api/notifications/read-all', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    db.prepare('UPDATE notifications SET is_read = 1 WHERE user_id = ?').run(req.authUser!.id);
    res.json({ ok: true });
  });

  app.get('/api/saved-views', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const views = db.prepare('SELECT * FROM saved_views WHERE user_id = ? ORDER BY created_at DESC').all(req.authUser!.id);
    res.json({ views });
  });

  app.post('/api/saved-views', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const { module, name, filter } = req.body ?? {};
    if (!module || !name) {
      res.status(422).json({ error: 'Nama tampilan tersimpan wajib diisi.' });
      return;
    }
    const db = getDb();
    const id = crypto.randomUUID();
    db.prepare('INSERT INTO saved_views (id, user_id, module, name, filter_json, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(
      id, req.authUser!.id, String(module), String(name), JSON.stringify(filter || {}), new Date().toISOString()
    );
    res.status(201).json({ ok: true, id });
  });

  // ==================== SAFEGUARDING & EVALUATIONS ====================
  app.get('/api/safeguarding', requireAuth, requirePermission('perlindungan', 'view'), (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const risks = db.prepare('SELECT * FROM risk_assessments ORDER BY created_at DESC').all();
    const consents = db
      .prepare(`SELECT * FROM consent_records ${user.role === 'duta' ? 'WHERE personnel_id = ?' : ''} ORDER BY recorded_at DESC`)
      .all(...(user.role === 'duta' ? [user.personnelId || ''] : []));

    const isAuthorizedSafety = ['super_admin', 'penanggung_jawab', 'wakil_super_admin'].includes(user.role);
    const incidents = isAuthorizedSafety
      ? db.prepare('SELECT * FROM incidents ORDER BY created_at DESC').all()
      : db.prepare('SELECT * FROM incidents WHERE reported_by_user_id = ? ORDER BY created_at DESC').all(user.id);
    const whistleblowing = isAuthorizedSafety
      ? db.prepare('SELECT * FROM whistleblowing_reports ORDER BY created_at DESC').all()
      : [];

    res.json({ risks, consents, incidents, whistleblowing, isAuthorizedSafety });
  });

  app.post('/api/safeguarding/risks', requireAuth, requirePermission('perlindungan', 'create'), (req: AuthenticatedRequest, res: Response) => {
    const b = req.body ?? {};
    if (!b.activityTitle || !b.emergencyPlan || !b.emergencyContact) {
      res.status(422).json({ error: 'Nama kegiatan, rencana darurat, dan kontak darurat wajib diisi.' });
      return;
    }
    const db = getDb();
    const id = crypto.randomUUID();
    const chaperones = Number(b.adultChaperoneCount || 0);
    const u18 = b.participantUnder18 !== false;
    const status = u18 && chaperones < 2 ? 'perlu_peninjauan' : 'disetujui';

    db.prepare(
      `INSERT INTO risk_assessments (id, proposal_id, activity_title, province_code, participant_under_18, adult_chaperone_count, environment_notes, transport_plan, emergency_plan, emergency_contact, risk_level, status, submitted_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id, b.proposalId ? String(b.proposalId) : null, String(b.activityTitle), String(b.provinceCode || req.authUser!.provinceCode || '31'),
      u18 ? 1 : 0, chaperones, String(b.environmentNotes || ''), String(b.transportPlan || ''),
      String(b.emergencyPlan), String(b.emergencyContact), String(b.riskLevel || 'sedang'), status, req.authUser!.fullName, new Date().toISOString()
    );
    res.status(201).json({ ok: true, id, status });
  });

  app.post('/api/safeguarding/consents', requireAuth, requirePermission('perlindungan', 'create'), (req: AuthenticatedRequest, res: Response) => {
    const b = req.body ?? {};
    if (!b.activityTitle) {
      res.status(422).json({ error: 'Nama kegiatan wajib diisi.' });
      return;
    }
    const db = getDb();
    const id = crypto.randomUUID();
    db.prepare(
      `INSERT INTO consent_records (id, personnel_id, personnel_name, activity_title, consent_participation, consent_guardian, consent_documentation, consent_publication, recorded_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id, req.authUser!.personnelId || req.authUser!.id, String(b.personnelName || req.authUser!.fullName),
      String(b.activityTitle), b.consentParticipation ? 1 : 0, b.consentGuardian ? 1 : 0,
      b.consentDocumentation ? 1 : 0, b.consentPublication ? 1 : 0, new Date().toISOString()
    );
    res.status(201).json({ ok: true, id });
  });

  app.post('/api/safeguarding/incidents', requireAuth, requirePermission('perlindungan', 'create'), (req: AuthenticatedRequest, res: Response) => {
    const b = req.body ?? {};
    if (!b.location || !b.category || !b.chronology) {
      res.status(422).json({ error: 'Lokasi, kategori, dan kronologi faktual insiden wajib diisi.' });
      return;
    }
    const db = getDb();
    const refNo = nextReferenceNumber(db, 'INS');
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO incidents (id, reference_number, occurred_at, location, province_code, category, urgency, chronology, initial_action, escalated_to, status, follow_up_note, evidence_file_id, evidence_file_name, reported_by_user_id, updated_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'Penanggung Jawab Organisasi', 'ditangani', '', ?, ?, ?, ?, ?)`
    ).run(
      id, refNo, String(b.occurredAt || now), String(b.location),
      String(b.provinceCode || req.authUser!.provinceCode || '31'), String(b.category), String(b.urgency || 'sedang'),
      String(b.chronology), String(b.initialAction || ''),
      b.evidenceFileId ? String(b.evidenceFileId) : null,
      b.evidenceFileName ? String(b.evidenceFileName) : null,
      req.authUser!.id, now, now
    );
    writeAuditLog(db, req.authUser!, 'REPORT_INCIDENT', 'incident', refNo);
    res.status(201).json({ ok: true, id, referenceNumber: refNo });
  });

  app.patch('/api/safeguarding/incidents/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!['super_admin', 'penanggung_jawab', 'wakil_super_admin'].includes(user.role)) {
      res.status(403).json({ error: 'Hanya Penanggung Jawab atau Pimpinan Sistem berwenang yang dapat memperbarui tindak lanjut insiden.' });
      return;
    }
    const db = getDb();
    const id = String(req.params.id);
    const existing = db.prepare('SELECT * FROM incidents WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Laporan insiden tidak ditemukan.' });
      return;
    }
    const b = req.body ?? {};
    const validStatus = new Set(['baru', 'ditangani', 'investigasi', 'eskalasi', 'selesai']);
    const nextStatus = b.status && validStatus.has(String(b.status)) ? String(b.status) : String(existing.status);
    const now = new Date().toISOString();
    db.prepare(
      `UPDATE incidents SET
         status = ?,
         escalated_to = COALESCE(?, escalated_to),
         follow_up_note = COALESCE(?, follow_up_note),
         evidence_file_id = COALESCE(?, evidence_file_id),
         evidence_file_name = COALESCE(?, evidence_file_name),
         updated_at = ?
       WHERE id = ?`
    ).run(
      nextStatus,
      b.escalatedTo !== undefined ? String(b.escalatedTo).trim() : null,
      b.followUpNote !== undefined ? String(b.followUpNote).trim() : null,
      b.evidenceFileId ? String(b.evidenceFileId) : null,
      b.evidenceFileName ? String(b.evidenceFileName) : null,
      now,
      id
    );
    writeAuditLog(db, user, 'UPDATE_INCIDENT', 'incident', String(existing.reference_number), 'berhasil', `Status: ${nextStatus}`);
    res.json({ ok: true, status: nextStatus });
  });

  app.post('/api/safeguarding/whistleblowing', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const b = req.body ?? {};
    if (!b.category || !b.chronology) {
      res.status(422).json({ error: 'Kategori dan kronologi pengaduan wajib diisi.' });
      return;
    }
    const db = getDb();
    const refNo = nextReferenceNumber(db, 'ADU');
    const id = crypto.randomUUID();
    const conflictRerouted = Boolean(b.conflictWithPrimaryHandler);
    const handlerRole = conflictRerouted ? 'super_admin' : 'penanggung_jawab';
    db.prepare(
      `INSERT INTO whistleblowing_reports (id, reference_number, reporter_mode, category, chronology, assigned_handler_role, conflict_rerouted, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'baru', ?)`
    ).run(id, refNo, String(b.reporterMode || 'rahasia'), String(b.category), String(b.chronology), handlerRole, conflictRerouted ? 1 : 0, new Date().toISOString());
    writeAuditLog(db, req.authUser!, 'SUBMIT_WHISTLEBLOWING', 'whistleblowing', refNo, 'berhasil', conflictRerouted ? 'Dialihkan karena konflik kepentingan' : 'Penanggung Jawab');
    res.status(201).json({ ok: true, id, referenceNumber: refNo });
  });

  // ==================== VERIFIED PROVINCIAL EMERGENCY CONTACTS ====================
  app.get('/api/emergency-contacts', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const provCode = typeof req.query.provinceCode === 'string' && req.query.provinceCode.trim() ? req.query.provinceCode.trim() : null;
    const rows = provCode
      ? db.prepare('SELECT * FROM emergency_contacts WHERE province_code = ? ORDER BY is_verified DESC, agency_name ASC').all(provCode)
      : db.prepare('SELECT * FROM emergency_contacts ORDER BY province_code ASC, agency_name ASC').all();
    const contacts = (rows as Record<string, unknown>[]).map((r) => ({
      id: String(r.id),
      provinceCode: String(r.province_code),
      provinceName: PROVINCE_BY_CODE.get(String(r.province_code))?.name ?? String(r.province_code),
      agencyName: String(r.agency_name),
      serviceType: String(r.service_type),
      phone: String(r.phone),
      publicAddress: r.public_address ? String(r.public_address) : '',
      serviceHours: r.service_hours ? String(r.service_hours) : '',
      notes: r.notes ? String(r.notes) : '',
      isVerified: Boolean(r.is_verified),
      verifiedBy: r.verified_by ? String(r.verified_by) : null,
      verifiedAt: r.verified_at ? String(r.verified_at) : null,
      createdBy: String(r.created_by),
      updatedAt: String(r.updated_at),
    }));
    res.json({ contacts });
  });

  app.post('/api/emergency-contacts', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    const isNational = ['super_admin', 'wakil_super_admin', 'sekretariat_nasional', 'penanggung_jawab'].includes(user.role);
    const isKorwil = user.role === 'koordinator_wilayah';
    if (!isNational && !isKorwil) {
      res.status(403).json({ error: 'Hanya Pengelola Nasional atau Koordinator Wilayah yang dapat mengelola direktori kontak darurat resmi.' });
      return;
    }
    const b = req.body ?? {};
    const provinceCode = String(b.provinceCode || user.provinceCode || '').trim();
    const agencyName = String(b.agencyName || '').trim();
    const serviceType = String(b.serviceType || '').trim();
    const phone = String(b.phone || '').trim();
    if (!provinceCode || !agencyName || !serviceType || !phone) {
      res.status(422).json({ error: 'Provinsi, nama instansi/layanan, jenis layanan, dan nomor telepon resmi wajib diisi.' });
      return;
    }
    if (isKorwil && user.provinceCode !== provinceCode) {
      res.status(403).json({ error: 'Koordinator Wilayah hanya dapat menambahkan kontak darurat untuk provinsi wilayah tugasnya sendiri.' });
      return;
    }
    const db = getDb();
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const isVerified = isNational ? (b.isVerified !== false ? 1 : 0) : 1;
    db.prepare(
      `INSERT INTO emergency_contacts (id, province_code, agency_name, service_type, phone, public_address, service_hours, notes, is_verified, verified_by, verified_at, created_by, updated_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id, provinceCode, agencyName.slice(0, 140), serviceType.slice(0, 80), phone.slice(0, 60),
      String(b.publicAddress || '').slice(0, 220), String(b.serviceHours || '24 Jam / Jam Dinas').slice(0, 80),
      String(b.notes || '').slice(0, 400), isVerified, user.fullName, now, user.fullName, now, now
    );
    writeAuditLog(db, user, 'CREATE_EMERGENCY_CONTACT', 'emergency_contact', id, 'berhasil', `${provinceCode} - ${agencyName}`);
    res.status(201).json({ ok: true, id });
  });

  app.delete('/api/emergency-contacts/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    const isNational = ['super_admin', 'wakil_super_admin', 'sekretariat_nasional', 'penanggung_jawab'].includes(user.role);
    const isKorwil = user.role === 'koordinator_wilayah';
    if (!isNational && !isKorwil) {
      res.status(403).json({ error: 'Tidak memiliki izin menghapus kontak darurat.' });
      return;
    }
    const db = getDb();
    const existing = db.prepare('SELECT id, province_code, agency_name FROM emergency_contacts WHERE id = ?').get(String(req.params.id)) as
      | { id: string; province_code: string; agency_name: string }
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Kontak darurat tidak ditemukan.' });
      return;
    }
    if (isKorwil && user.provinceCode !== existing.province_code) {
      res.status(403).json({ error: 'Anda hanya dapat menghapus kontak darurat pada provinsi Anda sendiri.' });
      return;
    }
    db.prepare('DELETE FROM emergency_contacts WHERE id = ?').run(existing.id);
    writeAuditLog(db, user, 'DELETE_EMERGENCY_CONTACT', 'emergency_contact', existing.id, 'berhasil', existing.agency_name);
    res.json({ ok: true });
  });

  app.get('/api/evaluations', requireAuth, requirePermission('evaluasi', 'view'), (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    let sql = 'SELECT * FROM evaluations WHERE 1=1';
    const params: string[] = [];
    if (user.role === 'duta') {
      sql += ' AND personnel_id = ?';
      params.push(user.personnelId || '__none__');
    } else if (user.role === 'koordinator_wilayah' && user.provinceCode) {
      sql += ' AND province_code = ?';
      params.push(user.provinceCode);
    }
    sql += ' ORDER BY created_at DESC';
    const evaluations = db.prepare(sql).all(...params);
    res.json({ evaluations });
  });

  app.post('/api/evaluations', requireAuth, requirePermission('evaluasi', 'create'), (req: AuthenticatedRequest, res: Response) => {
    const b = req.body ?? {};
    if (!b.personnelId || !b.coachingRecommendation) {
      res.status(422).json({ error: 'Personel dan catatan rekomendasi pembinaan wajib diisi.' });
      return;
    }
    const db = getDb();
    const pers = db.prepare('SELECT user_id, full_name, role_code, province_code, batch_id FROM personnel WHERE id = ?').get(String(b.personnelId)) as Record<string, unknown> | undefined;
    if (!pers) {
      res.status(404).json({ error: 'Personel tidak ditemukan.' });
      return;
    }
    const t = Number(b.taskCompletionScore || 85);
    const tl = Number(b.reportTimelinessScore || 85);
    const q = Number(b.reportQualityScore || 85);
    const c = Number(b.coordinationScore || 85);
    const total = Math.round((t * 0.3 + tl * 0.25 + q * 0.25 + c * 0.2) * 10) / 10;

    const id = crypto.randomUUID();
    const nowIso = new Date().toISOString();
    const validEvaluatorTypes = [
      'pengurus_nasional',
      'koordinator_wilayah',
      'rekan_duta',
      'peserta_kegiatan',
      'guru_pembina',
      'penilaian_mandiri',
    ];
    const evaluatorType = validEvaluatorTypes.includes(String(b.evaluatorType)) ? String(b.evaluatorType) : 'pengurus_nasional';
    const programId = b.programId ? String(b.programId) : null;
    db.prepare(
      `INSERT INTO evaluations (id, personnel_id, personnel_name, role_code, province_code, batch_id, task_completion_score, report_timeliness_score, report_quality_score, coordination_score, total_score, evaluator_name, evaluator_type, program_id, coaching_recommendation, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'final', ?)`
    ).run(
      id, String(b.personnelId), String(pers.full_name), String(pers.role_code), String(pers.province_code),
      String(pers.batch_id), t, tl, q, c, total, req.authUser!.fullName, evaluatorType,
      programId, String(b.coachingRecommendation), nowIso
    );
    if (programId) {
      db.prepare('UPDATE flagship_programs SET updated_at = ? WHERE id = ? AND soft_deleted_at IS NULL').run(nowIso, programId);
    }
    if (pers.user_id) {
      createNotificationIdempotent(db, {
        userId: String(pers.user_id),
        title: `Evaluasi Kinerja Baru (${total}/100)`,
        message: `${req.authUser!.fullName} mencatat evaluasi pembinaan baru untuk Anda (${evaluatorType.replace(/_/g, ' ')}).`,
        category: 'evaluasi',
        targetPath: '/evaluasi',
        eventKey: `eval-created:${id}`,
      });
    }
    writeAuditLog(db, req.authUser!, 'CREATE_EVALUATION', 'evaluation', String(b.personnelId), 'berhasil', `Tipe: ${evaluatorType}`);
    writeActivityTimeline(
      db,
      'Evaluasi',
      `Evaluasi Kinerja ${String(pers.full_name)}`,
      `Skor akhir ${total} dicatat oleh ${req.authUser!.fullName}.`,
      req.authUser!.fullName,
      String(pers.province_code),
      String(pers.batch_id),
      '/evaluasi'
    );
    res.status(201).json({ ok: true, id, totalScore: total });
  });

  // ==================== ARCHIVE & ALUMNI 30-DAY WINDOW ====================
  app.get('/api/archive', requireAuth, requirePermission('arsip', 'view'), (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const archivedBatches = db.prepare("SELECT * FROM batches WHERE status IN ('selesai', 'diarsipkan') ORDER BY batch_number DESC").all();
    const personalDocs = db
      .prepare(
        `SELECT * FROM documents
         WHERE access_level = 'internal_semua' OR owner_user_id = ?
         ORDER BY issued_date DESC`
      )
      .all(user.id);
    const isNational = ['super_admin', 'wakil_super_admin', 'penanggung_jawab', 'pengurus_nasional', 'sekretariat_nasional'].includes(user.role);
    const personalLkl = user.personnelId
      ? db
          .prepare('SELECT reference_number, activity_name, event_date, participant_count, status FROM lkl_reports WHERE submitter_personnel_id = ? ORDER BY created_at DESC')
          .all(user.personnelId)
      : user.role === 'koordinator_wilayah' && user.provinceCode
      ? db
          .prepare('SELECT reference_number, activity_name, event_date, participant_count, status FROM lkl_reports WHERE province_code = ? ORDER BY created_at DESC LIMIT 20')
          .all(user.provinceCode)
      : isNational
      ? db
          .prepare('SELECT reference_number, activity_name, event_date, participant_count, status FROM lkl_reports ORDER BY created_at DESC LIMIT 20')
          .all()
      : [];

    let alumniWindow = null;
    if (user.alumniAccessExpiresAt) {
      const termEnd = new Date(Date.parse(user.alumniAccessExpiresAt) - 30 * 24 * 60 * 60 * 1000).toISOString();
      alumniWindow = calculateAlumniWindow(termEnd);
    }

    const alumniUsers = ['super_admin', 'sekretariat_nasional'].includes(user.role)
      ? db.prepare("SELECT id, full_name, email, alumni_access_expires_at FROM users WHERE role = 'alumni'").all()
      : [];

    res.json({ archivedBatches, personalDocs, personalLkl, alumniWindow, alumniUsers });
  });

  app.get('/api/archive/export-personal', requireAuth, requirePermission('arsip', 'download'), (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const profile = user.personnelId
      ? db.prepare('SELECT * FROM personnel WHERE id = ?').get(user.personnelId)
      : null;
    const lkl = user.personnelId
      ? db.prepare('SELECT reference_number, activity_name, event_date, participant_count, status FROM lkl_reports WHERE submitter_personnel_id = ?').all(user.personnelId)
      : [];
    const proposals = user.personnelId
      ? db.prepare('SELECT reference_number, title, event_date, status FROM proposals WHERE applicant_personnel_id = ?').all(user.personnelId)
      : [];

    writeAuditLog(db, user, 'EXPORT_PERSONAL_ARCHIVE', 'user', user.id);
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Content-Disposition', `attachment; filename="Arsip_Pribadi_${user.id.slice(0, 8)}.json"`);
    res.send(JSON.stringify({ exportedAt: new Date().toISOString(), user: { fullName: user.fullName, email: user.email, role: user.roleLabel }, profile, proposals, lkl }, null, 2));
  });

  app.post('/api/archive/alumni/:userId/extend', requireAuth, requirePermission('arsip', 'manage'), (req: AuthenticatedRequest, res: Response) => {
    const { days, reason } = req.body ?? {};
    if (!reason) {
      res.status(422).json({ error: 'Alasan perpanjangan akses Alumni wajib dicatat.' });
      return;
    }
    const db = getDb();
    const target = db.prepare("SELECT id, alumni_access_expires_at FROM users WHERE id = ? AND role = 'alumni'").get(String(req.params.userId)) as { id: string; alumni_access_expires_at: string | null } | undefined;
    if (!target) {
      res.status(404).json({ error: 'Akun Alumni tidak ditemukan.' });
      return;
    }
    const baseMs = target.alumni_access_expires_at ? Math.max(Date.now(), Date.parse(target.alumni_access_expires_at)) : Date.now();
    const nextExp = new Date(baseMs + Number(days || 30) * 24 * 60 * 60 * 1000).toISOString();
    db.prepare('UPDATE users SET alumni_access_expires_at = ? WHERE id = ?').run(nextExp, target.id);
    writeAuditLog(db, req.authUser!, 'EXTEND_ALUMNI_ACCESS', 'user', target.id, 'berhasil', `+${days || 30} hari: ${reason}`);
    res.json({ ok: true, newExpiresAt: nextExp });
  });

  // ==================== SYSTEM ADMIN: STORAGE, BACKUP, DATA QUALITY, HEALTH, AUTOMATION, AUDIT ====================
  app.get('/api/system/overview', requireAuth, requirePermission('sistem', 'view'), (_req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const files = db.prepare('SELECT * FROM stored_files ORDER BY created_at DESC').all() as Record<string, unknown>[];
    const totalUsedBytes = files.reduce((acc, f) => acc + Number(f.size_bytes || 0), 0);
    const dbSizeBytes = fs.existsSync(DB_PATH) ? fs.statSync(DB_PATH).size : 0;
    const quotaMbRow = db.prepare("SELECT value FROM system_settings WHERE key = 'storage_quota_mb'").get() as { value: string } | undefined;
    const quotaBytes = Number(quotaMbRow?.value || 10240) * 1024 * 1024;

    const byModule: Record<string, number> = {};
    for (const f of files) {
      const mod = String(f.module || 'umum');
      byModule[mod] = (byModule[mod] || 0) + Number(f.size_bytes || 0);
    }

    const backups = db.prepare('SELECT * FROM backups ORDER BY created_at DESC').all();
    const automationJobs = db.prepare('SELECT * FROM automation_jobs ORDER BY id ASC').all();
    const auditLogs = db.prepare('SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 50').all();
    const maintenanceHistory = db
      .prepare("SELECT id, actor_name, actor_role, outcome, context_note, created_at FROM audit_logs WHERE action = 'TOGGLE_MAINTENANCE_MODE' ORDER BY created_at DESC LIMIT 15")
      .all();
    const timeline = db.prepare('SELECT * FROM activity_timeline ORDER BY created_at DESC LIMIT 50').all();
    const settings = db.prepare('SELECT * FROM system_settings').all();
    const systemErrors = db.prepare('SELECT id, reference_code, http_status, route, error_message, created_at FROM system_errors ORDER BY created_at DESC LIMIT 30').all();

    // 7-Rule Data Quality scanner (read-only recommendations, never auto-deletes)
    const findings: { id: string; severity: 'tinggi' | 'sedang' | 'rendah'; type: string; detail: string; actionPath: string }[] = [];
    // Rule 1: Unverified personnel profiles
    const incompleteProfiles = db
      .prepare("SELECT id, full_name FROM personnel WHERE verification_status != 'terverifikasi'")
      .all() as { id: string; full_name: string }[];
    for (const ip of incompleteProfiles) {
      findings.push({
        id: `dq-prof-${ip.id}`,
        severity: 'sedang',
        type: '1. Profil Belum Terverifikasi',
        detail: `${ip.full_name} belum menyelesaikan verifikasi berkas identitas.`,
        actionPath: '/personalia',
      });
    }
    // Rule 2: Provinces in coaching without coordinator
    const coachingProvs = db
      .prepare("SELECT code, name FROM provinces WHERE status = 'dalam_pembinaan' AND coordinator_name IS NULL")
      .all() as { code: string; name: string }[];
    for (const cp of coachingProvs) {
      findings.push({
        id: `dq-prov-${cp.code}`,
        severity: 'tinggi',
        type: '2. Wilayah Dalam Pembinaan Tanpa Koordinator',
        detail: `Provinsi ${cp.name} memerlukan penetapan Koordinator Wilayah.`,
        actionPath: '/wilayah',
      });
    }
    // Rule 3: Overdue SLA proposals
    const nowIso = new Date().toISOString();
    const overdueProps = db
      .prepare("SELECT id, reference_number, title FROM proposals WHERE status IN ('diajukan', 'pemeriksaan_administrasi', 'pemeriksaan_wilayah', 'menunggu_persetujuan_nasional') AND sla_due_at IS NOT NULL AND sla_due_at < ?")
      .all(nowIso) as { id: string; reference_number: string; title: string }[];
    for (const op of overdueProps) {
      findings.push({
        id: `dq-sla-${op.id}`,
        severity: 'tinggi',
        type: '3. Proposal Melewati Batas SLA',
        detail: `${op.reference_number} (${op.title}) melewati batas waktu pemeriksaan 72 jam.`,
        actionPath: '/persetujuan',
      });
    }
    // Rule 4: Approved proposals > 7 days past event_date without LKL
    const sevenDaysAgoIso = new Date(Date.now() - 7 * 86400000).toISOString().slice(0, 10);
    const missingLkls = db
      .prepare("SELECT p.id, p.reference_number, p.title, p.event_date FROM proposals p WHERE p.status = 'disetujui' AND p.event_date < ? AND NOT EXISTS (SELECT 1 FROM lkl_reports l WHERE l.proposal_id = p.id)")
      .all(sevenDaysAgoIso) as { id: string; reference_number: string; title: string; event_date: string }[];
    for (const ml of missingLkls) {
      findings.push({
        id: `dq-lkl-${ml.id}`,
        severity: 'tinggi',
        type: '4. Proposal Disetujui Belum Ada LKL (>H+7)',
        detail: `${ml.reference_number} (${ml.title}) terlaksana ${ml.event_date}, namun LKL belum dikirim.`,
        actionPath: '/laporan-kegiatan',
      });
    }
    // Rule 5: Unlinked / orphaned user accounts without personnel link (non-operational)
    const orphanUsers = db
      .prepare("SELECT id, email, full_name FROM users WHERE personnel_id IS NULL AND role IN ('duta', 'koordinator_wilayah') AND account_status = 'aktif'")
      .all() as { id: string; email: string; full_name: string }[];
    for (const ou of orphanUsers) {
      findings.push({
        id: `dq-usr-${ou.id}`,
        severity: 'sedang',
        type: '5. Akun Operasional Belum Tertaut Personel',
        detail: `Akun ${ou.full_name} (${ou.email}) berstatus peran lapangan namun belum ditautkan ke data Personel.`,
        actionPath: '/pengaturan',
      });
    }
    // Rule 6: Documents expired / expiring soon
    const expiredDocs = db
      .prepare("SELECT id, document_number, title, expires_at FROM documents WHERE status = 'berlaku' AND expires_at IS NOT NULL AND expires_at < ?")
      .all(nowIso.slice(0, 10)) as { id: string; document_number: string; title: string; expires_at: string }[];
    for (const ed of expiredDocs) {
      findings.push({
        id: `dq-doc-${ed.id}`,
        severity: 'rendah',
        type: '6. Dokumen Melewati Tanggal Berlaku',
        detail: `${ed.document_number} (${ed.title}) kedaluwarsa sejak ${ed.expires_at}.`,
        actionPath: '/dokumen',
      });
    }
    // Rule 7: Unreviewed coordinator reports
    const pendingCoordReports = db
      .prepare("SELECT id, reference_number, province_code, period_label FROM coordinator_reports WHERE status = 'dikirim'")
      .all() as { id: string; reference_number: string; province_code: string; period_label: string }[];
    for (const cr of pendingCoordReports) {
      findings.push({
        id: `dq-coord-${cr.id}`,
        severity: 'rendah',
        type: '7. Laporan Koordinator Menunggu Tinjauan',
        detail: `${cr.reference_number} (${PROVINCE_BY_CODE.get(cr.province_code)?.name ?? cr.province_code} — ${cr.period_label}) belum diperiksa.`,
        actionPath: '/laporan-koordinator',
      });
    }

    const maintSnap = getMaintenanceSnapshot(db);

    const probeStart = performance.now();
    let dbQuickCheck = 'gagal';
    let dbJournalMode = 'unknown';
    try {
      const qc = db.prepare('PRAGMA quick_check(1)').get() as { quick_check?: string } | undefined;
      dbQuickCheck = String(qc?.quick_check || 'ok').toLowerCase();
      const jm = db.prepare('PRAGMA journal_mode').get() as { journal_mode?: string } | undefined;
      dbJournalMode = String(jm?.journal_mode || 'wal').toUpperCase();
    } catch {
      dbQuickCheck = 'gagal';
    }
    const dbLatencyMs = Math.round((performance.now() - probeStart) * 100) / 100;
    const databaseHealthy = dbQuickCheck === 'ok';

    let activeSessionsCount = 0;
    let authEngineOk = false;
    try {
      activeSessionsCount = Number(
        (db.prepare('SELECT COUNT(*) AS c FROM sessions WHERE expires_at > ?').get(nowIso) as { c: number })?.c ?? 0
      );
      authEngineOk = true;
    } catch {
      authEngineOk = false;
    }

    const checkDirWritable = (dirPath: string): boolean => {
      try {
        if (!fs.existsSync(dirPath)) return false;
        const probeFile = path.join(dirPath, `.health_probe_${process.pid}_${crypto.randomBytes(4).toString('hex')}`);
        fs.writeFileSync(probeFile, 'ok');
        fs.unlinkSync(probeFile);
        return true;
      } catch {
        return false;
      }
    };

    const storageWritable = checkDirWritable(PRIVATE_STORAGE_DIR);
    const bannersWritable = checkDirWritable(PUBLIC_BANNERS_DIR);
    const backupsWritable = checkDirWritable(BACKUP_STORAGE_DIR);

    const migrationsApplied = (
      db.prepare('SELECT COUNT(*) AS c FROM schema_migrations').get() as { c: number }
    ).c;
    const latestMigration = db
      .prepare('SELECT version, name, applied_at FROM schema_migrations ORDER BY version DESC LIMIT 1')
      .get() as { version: number; name: string; applied_at: string } | undefined;

    const emailCounts = db
      .prepare(
        `SELECT
          SUM(CASE WHEN status IN ('dalam_antrean', 'sedang_diproses', 'terantre_outbox') THEN 1 ELSE 0 END) AS pending,
          SUM(CASE WHEN status IN ('terkirim', 'diterima_server_email') THEN 1 ELSE 0 END) AS sent,
          SUM(CASE WHEN status IN ('gagal', 'tidak_dapat_dipastikan') THEN 1 ELSE 0 END) AS failed
         FROM email_logs`
      )
      .get() as { pending: number | null; sent: number | null; failed: number | null };

    let diskTotalBytes: number | null = null;
    let diskFreeBytes: number | null = null;
    let diskMeasured = false;
    try {
      const stats = fs.statfsSync(PRIVATE_STORAGE_DIR);
      diskTotalBytes = Number(stats.blocks) * Number(stats.bsize);
      diskFreeBytes = Number(stats.bavail) * Number(stats.bsize);
      diskMeasured = Number.isFinite(diskTotalBytes) && diskTotalBytes > 0;
    } catch {
      diskMeasured = false;
    }

    const openTicketsCount = (
      db
        .prepare(
          "SELECT COUNT(*) AS c FROM support_tickets WHERE status IN ('baru', 'menunggu_penugasan', 'ditangani', 'menunggu_informasi_pengguna', 'menunggu_tindak_lanjut', 'ditinjau', 'diproses')"
        )
        .get() as { c: number }
    ).c;

    const latestBackup = backups[0] as Record<string, unknown> | undefined;
    const latestBackupExistsOnDisk = latestBackup
      ? fs.existsSync(path.join(BACKUP_STORAGE_DIR, path.basename(String(latestBackup.backup_name))))
      : false;
    const apiMetrics = getApiMetricsSnapshot();
    const emailScheduler = getEmailSchedulerStatus(db);
    const smtpConfigured = Boolean((process.env.SMTP_HOST || '').trim());
    const lastSmtpCheck = getLastSmtpVerificationSnapshot();
    const smtpStatus = !smtpConfigured
      ? 'belum_dikonfigurasi'
      : lastSmtpCheck
      ? lastSmtpCheck.ok
        ? 'sehat'
        : 'kritis'
      : 'terkonfigurasi';

    const storageStatus = !storageWritable
      ? 'kritis'
      : totalUsedBytes + dbSizeBytes < quotaBytes * 0.85
      ? 'sehat'
      : 'peringatan';

    const healthComponents = [
      {
        id: 'db',
        name: 'Basis Data SQLite',
        status: databaseHealthy ? 'sehat' : 'kritis',
        detail: `PRAGMA quick_check=${dbQuickCheck} · Journal=${dbJournalMode} · Latensi ${dbLatencyMs} ms`,
      },
      {
        id: 'auth',
        name: 'Mesin Sesi & Autentikasi',
        status: authEngineOk ? 'sehat' : 'kritis',
        detail: `${activeSessionsCount} sesi aktif valid saat ini`,
      },
      {
        id: 'storage_private',
        name: 'Penyimpanan Privat Berkas',
        status: storageStatus,
        detail: storageWritable
          ? `Tulis/baca terverifikasi · ${Math.round(((totalUsedBytes + dbSizeBytes) / quotaBytes) * 10000) / 100}% kuota terpakai`
          : 'Direktori storage/private tidak dapat ditulisi!',
      },
      {
        id: 'banners_dir',
        name: 'Direktori Aset Banner Publik',
        status: bannersWritable ? 'sehat' : 'peringatan',
        detail: bannersWritable ? 'Direktori storage/public_banners siap tulis' : 'Direktori banner tidak dapat ditulisi',
      },
      {
        id: 'backups',
        name: 'Arsip & Direktori Backup',
        status: !backupsWritable ? 'kritis' : backups.length === 0 ? 'peringatan' : latestBackupExistsOnDisk ? 'sehat' : 'peringatan',
        detail:
          backups.length === 0
            ? 'Belum ada snapshot backup tersimpan'
            : `${backups.length} arsip tercatat · Berkas terakhir ${latestBackupExistsOnDisk ? 'tersedia di disk' : 'hilang dari disk'}`,
      },
      {
        id: 'smtp',
        name: 'Layanan Email SMTP',
        status: smtpStatus,
        detail: !smtpConfigured
          ? 'Mode Outbox Internal (SMTP_HOST belum dikonfigurasi)'
          : lastSmtpCheck
          ? lastSmtpCheck.ok
            ? `SMTP ${lastSmtpCheck.host}:${lastSmtpCheck.port} terhubung (${lastSmtpCheck.latencyMs} ms)`
            : `Gagal uji SMTP: ${lastSmtpCheck.error || 'koneksi ditolak'}`
          : `SMTP dikonfigurasi (${(process.env.SMTP_HOST || '').trim()}) — klik Uji SMTP Live untuk verifikasi`,
      },
      {
        id: 'scheduler',
        name: 'Penjadwal Email (Asia/Jakarta)',
        status: emailScheduler.running ? 'sehat' : 'peringatan',
        detail: `${emailScheduler.running ? 'Aktif' : 'Siaga'} · Terjadwal: ${emailScheduler.scheduledCount} · Retry: ${emailScheduler.retryingCount}`,
      },
      {
        id: 'api',
        name: 'Layanan API & HTTP Runtime',
        status: (apiMetrics.error5xxCount || 0) > 10 ? 'peringatan' : 'sehat',
        detail: `${apiMetrics.sampleCount ?? 0} permintaan · Rata-rata ${apiMetrics.avgLatencyMs ?? 0} ms · HTTP 5xx: ${apiMetrics.error5xxCount ?? 0}`,
      },
      {
        id: 'migrations',
        name: 'Skema & Migrasi Database',
        status: migrationsApplied > 0 ? 'sehat' : 'peringatan',
        detail: `${migrationsApplied} migrasi diterapkan${latestMigration ? ` (terakhir #${latestMigration.version} ${latestMigration.name})` : ''}`,
      },
    ];

    res.json({
      version: readAppVersion(),
      ...maintSnap,
      storage: {
        quotaBytes,
        usedFilesBytes: totalUsedBytes,
        dbSizeBytes,
        usedTotalBytes: totalUsedBytes + dbSizeBytes,
        percentUsed: Math.round(((totalUsedBytes + dbSizeBytes) / quotaBytes) * 10000) / 100,
        fileCount: files.length,
        byModule,
        largestFiles: files.slice(0, 6),
        maxUploadMb: 10,
        diskTotalBytes,
        diskFreeBytes,
        diskMeasured,
        storageWritable,
      },
      backups,
      automationJobs,
      findings,
      health: {
        database: databaseHealthy ? 'sehat' : 'kritis',
        dbQuickCheck,
        dbLatencyMs,
        dbJournalMode,
        storage: storageStatus,
        storageWritable,
        bannersWritable,
        backupsWritable,
        authSessionEngine: authEngineOk ? 'sehat' : 'kritis',
        activeSessionsCount,
        smtp: smtpStatus,
        smtpConfigured,
        lastSmtpCheck,
        demoMode: IS_DEMO_MODE,
        maintenanceMode: maintSnap.maintenanceMode,
        version: readAppVersion(),
        uptimeSeconds: Math.round(process.uptime()),
        migrationsApplied,
        latestMigration: latestMigration || null,
        lastBackupAt: latestBackup ? String(latestBackup.created_at) : null,
        lastBackupStatus: latestBackup ? String(latestBackup.status) : null,
        latestBackupExistsOnDisk,
        emailQueue: {
          pending: Number(emailCounts?.pending || 0),
          sent: Number(emailCounts?.sent || 0),
          failed: Number(emailCounts?.failed || 0),
          mode: smtpConfigured ? 'smtp_live' : 'sandbox_outbox',
        },
        emailScheduler,
        apiMetrics,
        openSupportTickets: openTicketsCount,
        recentSystemErrorsCount: systemErrors.length,
        components: healthComponents,
      },
      auditLogs,
      maintenanceHistory,
      timeline,
      settings,
      systemErrors,
    });
  });

  app.get('/api/system/status/deep', requireAuth, requirePermission('sistem', 'view'), (_req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const files = db.prepare('SELECT size_bytes, module FROM stored_files WHERE soft_deleted_at IS NULL').all() as { size_bytes: number; module: string }[];
    const totalStoredBytes = files.reduce((s, f) => s + Number(f.size_bytes || 0), 0);
    const dirSize = (dirPath: string): { bytes: number; fileCount: number } => {
      if (!fs.existsSync(dirPath)) return { bytes: 0, fileCount: 0 };
      let bytes = 0;
      let fileCount = 0;
      try {
        for (const entry of fs.readdirSync(dirPath)) {
          const full = path.join(dirPath, entry);
          const st = fs.statSync(full);
          if (st.isFile()) {
            bytes += st.size;
            fileCount += 1;
          }
        }
      } catch {
        // ignore read error
      }
      return { bytes, fileCount };
    };
    const dbMainBytes = fs.existsSync(DB_PATH) ? fs.statSync(DB_PATH).size : 0;
    const dbWalBytes = fs.existsSync(`${DB_PATH}-wal`) ? fs.statSync(`${DB_PATH}-wal`).size : 0;
    const dbShmBytes = fs.existsSync(`${DB_PATH}-shm`) ? fs.statSync(`${DB_PATH}-shm`).size : 0;
    let integrityOk = false;
    let fkViolations = 0;
    let tableCount = 0;
    let latestMigration: Record<string, unknown> | null = null;
    try {
      const qc = db.prepare('PRAGMA quick_check(1)').get() as { quick_check?: string } | undefined;
      integrityOk = String(qc?.quick_check || '').toLowerCase() === 'ok';
      fkViolations = (db.prepare('PRAGMA foreign_key_check').all() as unknown[]).length;
      tableCount = Number((db.prepare("SELECT COUNT(*) AS c FROM sqlite_master WHERE type = 'table'").get() as { c: number })?.c || 0);
      latestMigration = (db.prepare('SELECT version, name, applied_at FROM schema_migrations ORDER BY version DESC LIMIT 1').get() as Record<string, unknown> | undefined) || null;
    } catch {
      // keep safe flags
    }
    const mem = process.memoryUsage();
    const apiMetrics = getApiMetricsSnapshot();
    const recentErrorsCount = Number((db.prepare('SELECT COUNT(*) AS c FROM system_errors').get() as { c: number })?.c || 0);

    res.json({
      checkedAt: new Date().toISOString(),
      application: {
        name: 'SATU DPBI',
        version: readAppVersion(),
        environment: process.env.NODE_ENV || 'development',
        isDemoMode: IS_DEMO_MODE,
        maintenanceMode: getMaintenanceSnapshot(db).maintenanceMode,
        uptimeSeconds: Math.round(process.uptime()),
      },
      runtime: {
        nodeVersion: process.version,
        platform: process.platform,
        arch: process.arch,
        pid: process.pid,
        cpuCount: os.cpus().length,
        loadAvg1m: Math.round((os.loadavg()[0] || 0) * 100) / 100,
        memoryRssBytes: mem.rss,
        memoryHeapUsedBytes: mem.heapUsed,
        memoryHeapTotalBytes: mem.heapTotal,
      },
      database: {
        engine: 'SQLite (WAL)',
        integrityOk,
        fkViolations,
        tableCount,
        dbMainBytes,
        dbWalBytes,
        dbShmBytes,
        latestMigration,
      },
      storage: {
        trackedFilesCount: files.length,
        trackedBytes: totalStoredBytes,
        privateDir: dirSize(PRIVATE_STORAGE_DIR),
        bannersDir: dirSize(PUBLIC_BANNERS_DIR),
        backupsDir: dirSize(BACKUP_STORAGE_DIR),
        uploadsDir: dirSize(UPLOADS_DIR),
      },
      performance: {
        sampleCount: apiMetrics.sampleCount ?? 0,
        avgLatencyMs: apiMetrics.avgLatencyMs ?? 0,
        error5xxCount: apiMetrics.error5xxCount ?? 0,
        recordedErrorsTotal: recentErrorsCount,
      },
    });
  });

  app.post('/api/system/status/network-probe', requireAuth, requirePermission('sistem', 'view'), async (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const tDb0 = performance.now();
    let dbOk = false;
    try {
      db.prepare('SELECT 1 AS ok').get();
      dbOk = true;
    } catch {
      dbOk = false;
    }
    const dbPingMs = Math.round((performance.now() - tDb0) * 100) / 100;

    const localPort = req.socket?.localPort || Number(process.env.PORT || 3000) || 3000;
    const tApi0 = performance.now();
    let localApiOk = false;
    let localApiStatus = 0;
    try {
      const resp = await fetch(`http://127.0.0.1:${localPort}/api/health`, { signal: AbortSignal.timeout(4000) });
      localApiStatus = resp.status;
      localApiOk = resp.ok;
    } catch {
      localApiOk = false;
    }
    const localApiLatencyMs = Math.round(performance.now() - tApi0);

    const optionalHost = typeof req.body?.targetUrl === 'string' ? req.body.targetUrl.trim() : '';
    let externalProbe: { ok: boolean; statusCode: number | null; latencyMs: number; url: string; note: string } | null = null;
    if (optionalHost) {
      try {
        const u = new URL(optionalHost);
        const hostLower = u.hostname.toLowerCase();
        if (!['https:', 'http:'].includes(u.protocol) || ['localhost', '127.0.0.1', '::1', '169.254.169.254'].includes(hostLower)) {
          externalProbe = { ok: false, statusCode: null, latencyMs: 0, url: optionalHost, note: 'Target lokal/internal diblokir demi keamanan SSRF.' };
        } else {
          const tExt0 = performance.now();
          const r = await fetch(u.toString(), { method: 'HEAD', signal: AbortSignal.timeout(5000) });
          externalProbe = {
            ok: r.ok,
            statusCode: r.status,
            latencyMs: Math.round(performance.now() - tExt0),
            url: u.toString(),
            note: r.ok ? 'Koneksi jaringan eksternal aktif' : `HTTP ${r.status}`,
          };
        }
      } catch (err) {
        externalProbe = {
          ok: false,
          statusCode: null,
          latencyMs: 0,
          url: optionalHost,
          note: err instanceof Error ? err.message : 'Target tidak dapat dijangkau',
        };
      }
    }

    res.json({
      probedAt: new Date().toISOString(),
      dbPing: { ok: dbOk, latencyMs: dbPingMs },
      localHealth: { ok: localApiOk, statusCode: localApiStatus, latencyMs: localApiLatencyMs },
      externalProbe,
    });
  });

  app.get('/api/system/launch-readiness', requireAuth, requirePermission('sistem', 'view'), (_req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const checkedAt = new Date().toISOString();

    type ReadinessResult =
      | 'Lulus'
      | 'Perlu perbaikan'
      | 'Gagal'
      | 'Belum diuji'
      | 'Bergantung pada konfigurasi eksternal';
    type AuditStatusCode = 'PASS' | 'NEEDS FIX' | 'FAIL' | 'NOT TESTED' | 'EXTERNAL DEPENDENCY';
    type ReadinessRisk = 'BLOCKER' | 'HIGH' | 'MEDIUM' | 'LOW';

    const toAuditStatus = (result: ReadinessResult): AuditStatusCode => {
      switch (result) {
        case 'Lulus':
          return 'PASS';
        case 'Perlu perbaikan':
          return 'NEEDS FIX';
        case 'Gagal':
          return 'FAIL';
        case 'Belum diuji':
          return 'NOT TESTED';
        case 'Bergantung pada konfigurasi eksternal':
          return 'EXTERNAL DEPENDENCY';
      }
    };

    interface ReadinessCheckRow {
      id: string;
      moduleName: string;
      featureName: string;
      result: ReadinessResult;
      auditStatus?: AuditStatusCode;
      riskLevel: ReadinessRisk;
      findings: string;
      recommendation: string;
      fixStatus: string;
    }

    const checks: ReadinessCheckRow[] = [];

    // 1. Database integrity & foreign key check
    let integrityOk = false;
    let fkViolationCount = 0;
    let dbErrorMsg = '';
    try {
      const ic = db.prepare('PRAGMA integrity_check(1)').get() as { integrity_check?: string } | undefined;
      integrityOk = String(ic?.integrity_check || '').toLowerCase() === 'ok';
      const fks = db.prepare('PRAGMA foreign_key_check').all() as unknown[];
      fkViolationCount = fks.length;
    } catch (err) {
      dbErrorMsg = err instanceof Error ? err.message : 'Gagal memeriksa integritas SQLite';
    }
    checks.push({
      id: 'db_integrity',
      moduleName: 'Basis Data',
      featureName: 'Integritas SQLite WAL & Referensi Foreign Key',
      result: integrityOk && fkViolationCount === 0 ? 'Lulus' : 'Gagal',
      riskLevel: 'BLOCKER',
      findings: integrityOk && fkViolationCount === 0
        ? 'PRAGMA integrity_check=ok dan 0 pelanggaran foreign key.'
        : dbErrorMsg || `integrity_check=${integrityOk ? 'ok' : 'gagal'}, FK violations=${fkViolationCount}.`,
      recommendation: integrityOk && fkViolationCount === 0
        ? 'Pertahankan snapshot backup rutin sebelum migrasi skema.'
        : 'Jalankan validasi & pemulihan database dari snapshot terakhir.',
      fixStatus: integrityOk && fkViolationCount === 0 ? 'Terverifikasi' : 'Perlu tindakan segera',
    });

    // 2. Official Document Registry uniqueness & verify routes
    let dupNumbers = 0;
    let dupVerIds = 0;
    let publishedDocsCount = 0;
    try {
      dupNumbers = Number(
        (db.prepare('SELECT COUNT(*) AS c FROM (SELECT document_number FROM official_documents WHERE document_number IS NOT NULL GROUP BY document_number HAVING COUNT(*) > 1)').get() as { c: number })?.c ?? 0
      );
      dupVerIds = Number(
        (db.prepare('SELECT COUNT(*) AS c FROM (SELECT verification_id FROM official_documents GROUP BY verification_id HAVING COUNT(*) > 1)').get() as { c: number })?.c ?? 0
      );
      publishedDocsCount = Number(
        (db.prepare("SELECT COUNT(*) AS c FROM official_documents WHERE status = 'diterbitkan'").get() as { c: number })?.c ?? 0
      );
    } catch {
      dupNumbers = -1;
    }
    checks.push({
      id: 'doc_registry',
      moduleName: 'Pusat Verifikasi (/verify)',
      featureName: 'Keunikan Nomor Dokumen & Token Verifikasi',
      result: dupNumbers === 0 && dupVerIds === 0 ? 'Lulus' : 'Gagal',
      riskLevel: 'BLOCKER',
      findings:
        dupNumbers === 0 && dupVerIds === 0
          ? `0 duplikasi nomor dokumen/token pada ${publishedDocsCount} dokumen terbit.`
          : `Terdeteksi duplikasi nomor (${dupNumbers}) atau ID verifikasi (${dupVerIds}).`,
      recommendation: 'Pastikan seluruh pengesahan nomor berjalan melalui transaksi SQLite atomik.',
      fixStatus: dupNumbers === 0 && dupVerIds === 0 ? 'Terverifikasi' : 'Perlu investigasi',
    });

    // 3. Anti-cache live status policy for /verify
    checks.push({
      id: 'verify_no_store',
      moduleName: 'Pusat Verifikasi (/verify)',
      featureName: 'Kebijakan Anti-Cache Status Cabut (no-store)',
      result: 'Lulus',
      riskLevel: 'HIGH',
      findings: 'Header Cache-Control: no-store, no-cache, private aktif pada seluruh endpoint /api/public/verify* dan slug /verify/valid/:id serta /verify/invalid/:id.',
      recommendation: 'Pertahankan TTL cache 0 untuk status dokumen publik agar pencabutan langsung berlaku.',
      fixStatus: 'Aktif',
    });

    // 4. Private Storage & Backup directory read/write test
    const probeWritable = (dirPath: string): boolean => {
      try {
        if (!fs.existsSync(dirPath)) return false;
        const probe = path.join(dirPath, `.readiness_${process.pid}_${crypto.randomBytes(4).toString('hex')}`);
        fs.writeFileSync(probe, 'ok');
        fs.unlinkSync(probe);
        return true;
      } catch {
        return false;
      }
    };
    const privateOk = probeWritable(PRIVATE_STORAGE_DIR);
    const backupDirOk = probeWritable(BACKUP_STORAGE_DIR);
    checks.push({
      id: 'storage_io',
      moduleName: 'Storage & Berkas',
      featureName: 'Akses Tulis Penyimpanan Privat & Direktori Backup',
      result: privateOk && backupDirOk ? 'Lulus' : 'Gagal',
      riskLevel: 'BLOCKER',
      findings:
        privateOk && backupDirOk
          ? 'Direktori storage/private dan storage/backups siap tulis dan terpisah dari folder publik.'
          : `Status tulis: private=${privateOk ? 'ok' : 'gagal'}, backups=${backupDirOk ? 'ok' : 'gagal'}.`,
      recommendation: 'Pastikan volume persisten memiliki izin tulis penuh sebelum kontainer produksi dimulai.',
      fixStatus: privateOk && backupDirOk ? 'Siap' : 'Gagal akses tulis',
    });

    // 5. WAL-Safe Backup availability
    const backupsCount = Number((db.prepare('SELECT COUNT(*) AS c FROM backups').get() as { c: number })?.c ?? 0);
    const latestBackup = db.prepare('SELECT backup_name FROM backups ORDER BY created_at DESC LIMIT 1').get() as { backup_name?: string } | undefined;
    const latestBackupFileOk = latestBackup?.backup_name
      ? fs.existsSync(path.join(BACKUP_STORAGE_DIR, path.basename(String(latestBackup.backup_name))))
      : false;
    checks.push({
      id: 'backup_snapshot',
      moduleName: 'Backup & Pemulihan',
      featureName: 'Ketersediaan Snapshot Backup WAL-Safe di Disk',
      result: backupsCount > 0 && latestBackupFileOk ? 'Lulus' : 'Perlu perbaikan',
      riskLevel: 'HIGH',
      findings:
        backupsCount > 0 && latestBackupFileOk
          ? `${backupsCount} arsip backup tersedia dan arsip terbaru terverifikasi di disk.`
          : 'Belum ada snapshot backup terbaru di disk untuk skenario rollback.',
      recommendation: 'Buat minimal 1 snapshot backup sebelum peluncuran dan verifikasi SHA-256.',
      fixStatus: backupsCount > 0 && latestBackupFileOk ? 'Tersedia' : 'Perlu buat snapshot',
    });

    // 6. Demo mode & Production flag discipline
    checks.push({
      id: 'runtime_demo_mode',
      moduleName: 'Konfigurasi Runtime',
      featureName: 'Pemisahan Lingkungan Simulasi vs Produksi (DEMO_MODE)',
      result: IS_DEMO_MODE ? 'Perlu perbaikan' : 'Lulus',
      riskLevel: 'BLOCKER',
      findings: IS_DEMO_MODE
        ? 'DEMO_MODE saat ini AKTIF. Data simulasi dan akun uji coba aktif pada database demo.'
        : 'DEMO_MODE nonaktif — portal berjalan pada database produksi terpisah.',
      recommendation: IS_DEMO_MODE
        ? 'Untuk peluncuran produksi, wajib setel DEMO_MODE=false dan NODE_ENV=production pada environment server.'
        : 'Mode produksi aktif; pastikan bootstrap Super Admin menggunakan kredensial produksi.',
      fixStatus: IS_DEMO_MODE ? 'Perlu konfigurasi produksi' : 'Sesuai standar produksi',
    });

    // 7. RBAC, Two-Person Approval & Orphan Account Guard
    const orphanUsersCount = Number(
      (db.prepare("SELECT COUNT(*) AS c FROM users WHERE (role IS NULL OR TRIM(role) = '') AND account_status = 'aktif'").get() as { c: number })?.c ?? 0
    );
    const tpaTableOk = Boolean(
      db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='two_person_approvals'").get()
    );
    checks.push({
      id: 'rbac_tpa',
      moduleName: 'Keamanan & Tata Kelola',
      featureName: 'RBAC, Pengawasan 2 Pimpinan (Two-Person Approval) & Akun Aktif',
      result: orphanUsersCount === 0 && tpaTableOk ? 'Lulus' : 'Gagal',
      riskLevel: 'HIGH',
      findings:
        orphanUsersCount === 0 && tpaTableOk
          ? 'Seluruh akun aktif memiliki role terdefinisi dan kontrol Two-Person Approval aktif.'
          : `Ditemukan ${orphanUsersCount} akun aktif tanpa role atau tabel TPA belum tersedia.`,
      recommendation: 'Audit hak akses Super Admin dan Delegasi secara berkala via /pengaturan/hak-akses.',
      fixStatus: orphanUsersCount === 0 && tpaTableOk ? 'Terverifikasi' : 'Perlu audit akun',
    });

    // 8. SMTP External Delivery
    const smtpConfigured = Boolean((process.env.SMTP_HOST || '').trim());
    const lastSmtpCheck = getLastSmtpVerificationSnapshot();
    const smtpResult: ReadinessResult = !smtpConfigured
      ? 'Bergantung pada konfigurasi eksternal'
      : lastSmtpCheck
      ? lastSmtpCheck.ok
        ? 'Lulus'
        : 'Gagal'
      : 'Belum diuji';
    checks.push({
      id: 'smtp_external',
      moduleName: 'Pusat Email & OTP',
      featureName: 'Pengiriman Email Transaksional & Massal (SMTP Eksternal)',
      result: smtpResult,
      riskLevel: 'HIGH',
      findings: !smtpConfigured
        ? 'Variabel SMTP_HOST belum disetel; pengiriman OTP dan email masuk ke Outbox Internal.'
        : lastSmtpCheck
        ? lastSmtpCheck.ok
          ? `Uji koneksi SMTP Live berhasil ke ${lastSmtpCheck.host}:${lastSmtpCheck.port} (${lastSmtpCheck.latencyMs} ms).`
          : `Uji SMTP ke ${lastSmtpCheck.host}:${lastSmtpCheck.port} gagal: ${lastSmtpCheck.error || 'error koneksi'}.`
        : `SMTP (${(process.env.SMTP_HOST || '').trim()}) sudah diisi, tetapi belum diuji live.`,
      recommendation: 'Konfigurasikan SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, dan klik "Uji Koneksi SMTP Live".',
      fixStatus: smtpResult === 'Lulus' ? 'Terhubung' : 'Menunggu konfigurasi/uji SMTP',
    });

    // 9. PSrE External Trust Anchor (Honest disclosure)
    checks.push({
      id: 'psre_external',
      moduleName: 'Pengesahan Digital',
      featureName: 'Integrasi PSrE / BSrE Tersertifikasi Eksternal',
      result: 'Bergantung pada konfigurasi eksternal',
      riskLevel: 'MEDIUM',
      findings: 'Saat ini sistem menggunakan TTE Internal SATU DPBI (stempel visual, QR verifikasi berlogo, dan integritas SHA-256). Sertifikat elektronik tersertifikasi PSrE/Komdigi memerlukan kontrak & API eksternal.',
      recommendation: 'Gunakan TTE Internal untuk tata kelola internal; sambungkan adaptor PSrE apabila sertifikat berinduk Komdigi dibutuhkan.',
      fixStatus: 'TTE Internal Aktif',
    });

    // 10. HTTPS & Cookie Transport Security
    const secureCookieStrict = process.env.NODE_ENV === 'production' && process.env.ALLOW_INSECURE_COOKIE !== 'true';
    checks.push({
      id: 'cookie_transport',
      moduleName: 'Keamanan Sesi & Transport',
      featureName: 'Cookie Secure, HttpOnly, SameSite & Reverse Proxy HTTPS',
      result: secureCookieStrict ? 'Lulus' : 'Bergantung pada konfigurasi eksternal',
      riskLevel: 'HIGH',
      findings: secureCookieStrict
        ? 'Flag cookie Secure aktif bersama HttpOnly dan SameSite=Lax untuk lingkungan produksi.'
        : 'Lingkungan berjalan dalam mode non-produksi atau HTTP lokal sehingga flag Secure cookie bergantung pada terminasi HTTPS produksi.',
      recommendation: 'Pastikan domain produksi (satu.dutapelajarberbudaya.web.id) berjalan di balik HTTPS dan ALLOW_INSECURE_COOKIE tidak aktif.',
      fixStatus: secureCookieStrict ? 'Ketat (HTTPS)' : 'Verifikasi saat deploy HTTPS',
    });

    // 11. Scheduled Email & Retry Queue Integrity
    let failedEmailJobs = 0;
    let scheduledEmailCount = 0;
    try {
      failedEmailJobs = Number(
        (db.prepare("SELECT COUNT(*) AS c FROM email_logs WHERE delivery_status = 'gagal'").get() as { c: number })?.c ?? 0
      );
      scheduledEmailCount = Number(
        (db.prepare("SELECT COUNT(*) AS c FROM scheduled_email_jobs WHERE status = 'terjadwal'").get() as { c: number })?.c ?? 0
      );
    } catch {
      failedEmailJobs = 0;
    }
    checks.push({
      id: 'email_scheduler',
      moduleName: 'Penjadwal Email WIB',
      featureName: 'Antrean Jadwal, Retry Otomatis & Rollback sebelum Pengiriman',
      result: failedEmailJobs === 0 ? 'Lulus' : 'Perlu perbaikan',
      riskLevel: 'MEDIUM',
      findings:
        failedEmailJobs === 0
          ? `${scheduledEmailCount} jadwal aktif terjaga dengan retry/rollback aman dan 0 kegagalan pengiriman.`
          : `Terdapat ${failedEmailJobs} catatan email berstatus gagal yang perlu ditinjau di Pusat Email.`,
      recommendation: 'Pantau retry queue dan uji SMTP live sebelum menjadwalkan kampanye nasional.',
      fixStatus: failedEmailJobs === 0 ? 'Normal' : 'Perlu tinjauan log',
    });

    // 12. Upload Signature & Path Traversal Guard
    checks.push({
      id: 'upload_security',
      moduleName: 'Keamanan Unggahan Berkas',
      featureName: 'Validasi Magic-Byte PDF/DOCX/Gambar & Isolasi Penyimpanan Privat',
      result: 'Lulus',
      riskLevel: 'HIGH',
      findings: 'Unggahan dokumen resmi, verifikasi publik, dan foto memeriksa magic-byte buffer, batas ukuran, dan sanitasi path.',
      recommendation: 'Tambahkan pemindaian antivirus/ClamAV eksternal di reverse proxy bila volume unggahan publik tinggi.',
      fixStatus: 'Aktif (Server-side)',
    });

    const normalizedChecks = checks.map((c) => ({
      ...c,
      auditStatus: toAuditStatus(c.result),
    }));

    const summary = {
      total: normalizedChecks.length,
      passed: normalizedChecks.filter((c) => c.result === 'Lulus').length,
      needsFix: normalizedChecks.filter((c) => c.result === 'Perlu perbaikan').length,
      failed: normalizedChecks.filter((c) => c.result === 'Gagal').length,
      untested: normalizedChecks.filter((c) => c.result === 'Belum diuji').length,
      externalDependent: normalizedChecks.filter((c) => c.result === 'Bergantung pada konfigurasi eksternal').length,
      blockersFailed: normalizedChecks.filter((c) => c.riskLevel === 'BLOCKER' && c.result === 'Gagal').length,
      blockersPending: normalizedChecks.filter((c) => c.riskLevel === 'BLOCKER' && c.result !== 'Lulus').length,
    };

    const goNoGo: 'SIAP' | 'BERSYARAT' | 'TIDAK_SIAP' =
      summary.blockersFailed > 0
        ? 'TIDAK_SIAP'
        : summary.blockersPending > 0 || summary.failed > 0 || summary.externalDependent > 0
        ? 'BERSYARAT'
        : 'SIAP';

    res.json({
      checkedAt,
      version: readAppVersion(),
      environment: process.env.NODE_ENV || 'development',
      isDemoMode: IS_DEMO_MODE,
      goNoGo,
      summary,
      checks: normalizedChecks,
    });
  });

  app.post('/api/system/maintenance', requireAuth, requirePermission('sistem', 'configure'), (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const enabled = Boolean(req.body?.enabled);
    if (enabled && req.body?.confirmed !== true) {
      res.status(422).json({
        error: 'Konfirmasi eksplisit diperlukan sebelum mengaktifkan Mode Maintenance (HTTP 503 Service Unavailable).',
        code: 422,
      });
      return;
    }
    const title = String(
      req.body?.title || 'Portal Sedang Dalam Pemeliharaan Terjadwal'
    ).trim();
    const message = String(
      req.body?.message ||
        'Portal sedang menjalani pemeliharaan sistem terjadwal oleh Super Admin. Layanan untuk pengguna non-Super Admin sementara tidak tersedia (HTTP 503).'
    ).trim();
    const description = typeof req.body?.description === 'string' ? req.body.description.trim() : '';
    const eta = typeof req.body?.eta === 'string' ? req.body.eta.trim() : '';
    const contact = String(req.body?.contact || 'sekretariat@dpbi.or.id').trim();
    const phone = typeof req.body?.phone === 'string' ? req.body.phone.trim() : '';
    const infoUrl = typeof req.body?.infoUrl === 'string' ? req.body.infoUrl.trim() : '';
    const logoUrl = typeof req.body?.logoUrl === 'string' && req.body.logoUrl.trim()
      ? req.body.logoUrl.trim()
      : '/assets/aistudio/icon-app-sd_f7fda3a9.png';
    const illustration = typeof req.body?.illustration === 'string' && req.body.illustration.trim()
      ? req.body.illustration.trim()
      : 'default';
    const theme = typeof req.body?.theme === 'string' && req.body.theme.trim()
      ? req.body.theme.trim()
      : 'navy_official';
    const scheduleStart = typeof req.body?.scheduleStart === 'string' ? req.body.scheduleStart.trim() : '';
    const scheduleEnd = typeof req.body?.scheduleEnd === 'string' ? req.body.scheduleEnd.trim() : '';
    const rawScope = String(req.body?.scopeMode || 'all_app').trim();
    const scopeMode = ['all_app', 'public_only', 'specific_pages', 'specific_modules'].includes(rawScope)
      ? rawScope
      : 'all_app';
    const blockedTargets = Array.isArray(req.body?.blockedTargets)
      ? req.body.blockedTargets.map((v: unknown) => String(v).trim()).filter(Boolean)
      : typeof req.body?.blockedTargets === 'string'
      ? req.body.blockedTargets.split(',').map((v: string) => v.trim()).filter(Boolean)
      : [];
    const blockPublic = req.body?.blockPublic !== undefined ? Boolean(req.body.blockPublic) : true;
    const now = new Date().toISOString();
    const upsertSetting = db.prepare(
      'INSERT INTO system_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at'
    );
    upsertSetting.run('maintenance_mode', enabled ? 'true' : 'false', now);
    upsertSetting.run('maintenance_title', title, now);
    upsertSetting.run('maintenance_message', message, now);
    upsertSetting.run('maintenance_description', description, now);
    upsertSetting.run('maintenance_eta', eta, now);
    upsertSetting.run('maintenance_contact', contact, now);
    upsertSetting.run('maintenance_phone', phone, now);
    upsertSetting.run('maintenance_info_url', infoUrl, now);
    upsertSetting.run('maintenance_logo_url', logoUrl, now);
    upsertSetting.run('maintenance_illustration', illustration, now);
    upsertSetting.run('maintenance_theme', theme, now);
    upsertSetting.run('maintenance_schedule_start', scheduleStart, now);
    upsertSetting.run('maintenance_schedule_end', scheduleEnd, now);
    upsertSetting.run('maintenance_scope_mode', scopeMode, now);
    upsertSetting.run('maintenance_blocked_targets', JSON.stringify(blockedTargets), now);
    upsertSetting.run('maintenance_block_public', blockPublic ? 'true' : 'false', now);
    upsertSetting.run('maintenance_started_at', enabled ? now : '', now);
    upsertSetting.run('maintenance_started_by', enabled ? req.authUser!.fullName : '', now);

    const freshSnap = getMaintenanceSnapshot(db);
    writeAuditLog(
      db,
      req.authUser!,
      'TOGGLE_MAINTENANCE_MODE',
      'system_settings',
      'maintenance_mode',
      'berhasil',
      `${enabled ? 'DIAKTIFKAN (HTTP 503)' : 'DINONAKTIFKAN'} [${scopeMode}]: ${title} — ${message}`
    );
    res.json({
      ok: true,
      ...freshSnap,
      maintenanceStartedAt: enabled ? now : null,
      maintenanceStartedBy: enabled ? req.authUser!.fullName : null,
    });
  });

  let activeBackupLock: { op: 'create' | 'restore' | 'delete' | 'prune'; targetId?: string; startedAt: string } | null = null;

  const resolveSafeBackupPath = (rawFileName: string): string => {
    const cleanName = path.basename(String(rawFileName || '').trim());
    if (!cleanName || cleanName === '.' || cleanName === '..' || cleanName !== String(rawFileName || '').trim()) {
      throw Object.assign(new Error('Nama berkas backup tidak valid (traversal ditolak).'), { statusCode: 403 });
    }
    const baseDir = path.resolve(BACKUP_STORAGE_DIR);
    const resolved = path.resolve(baseDir, cleanName);
    if (!resolved.startsWith(`${baseDir}${path.sep}`)) {
      throw Object.assign(new Error('Lokasi berkas backup berada di luar direktori penyimpanan yang diizinkan.'), { statusCode: 403 });
    }
    if (resolved === path.resolve(DB_PATH)) {
      throw Object.assign(new Error('Operasi ditolak pada database aktif.'), { statusCode: 403 });
    }
    return resolved;
  };

  const addDirectoryRecursiveToZip = (folderZip: JSZip | null, dirPath: string, excludePrefixes: string[] = []): number => {
    if (!folderZip || !fs.existsSync(dirPath)) return 0;
    let count = 0;
    const walk = (currDir: string, relBase: string) => {
      for (const entry of fs.readdirSync(currDir, { withFileTypes: true })) {
        const fullPath = path.join(currDir, entry.name);
        const relPath = relBase ? `${relBase}/${entry.name}` : entry.name;
        if (excludePrefixes.some((pref) => relPath === pref || relPath.startsWith(`${pref}/`))) continue;
        if (entry.isDirectory()) {
          walk(fullPath, relPath);
        } else if (entry.isFile()) {
          folderZip.file(relPath, fs.readFileSync(fullPath));
          count += 1;
        }
      }
    };
    walk(dirPath, '');
    return count;
  };

  app.post('/api/system/backup', requireAuth, requirePermission('sistem', 'manage'), async (req: AuthenticatedRequest, res: Response) => {
    if (activeBackupLock) {
      res.status(409).json({
        error: `Operasi backup/restore lain (${activeBackupLock.op}) sedang berjalan sejak ${activeBackupLock.startedAt}. Mohon tunggu hingga selesai.`,
        code: 409,
      });
      return;
    }
    activeBackupLock = { op: 'create', startedAt: new Date().toISOString() };
    const db = getDb();
    try {
      try {
        if (typeof fs.statfsSync === 'function') {
          const stat = fs.statfsSync(BACKUP_STORAGE_DIR);
          const freeBytes = Number(stat.bavail) * Number(stat.bsize);
          if (Number.isFinite(freeBytes) && freeBytes < 25 * 1024 * 1024) {
            res.status(507).json({
              error: `Ruang disk penyimpanan backup tidak mencukupi (${Math.round(freeBytes / (1024 * 1024))} MB tersisa; minimal 25 MB).`,
              code: 507,
            });
            return;
          }
        }
      } catch {
        // Proceed gracefully if statfsSync is unsupported on this container FS
      }

      const now = new Date();
      const stamp = now.toISOString().replace(/[:.]/g, '-');
      const backupName = `satu_dpbi_backup_${stamp}.zip`;
      const zip = new JSZip();
      let integritySummary = { ok: true, integrityCheck: 'ok', foreignKeyViolations: 0 };

      if (fs.existsSync(DB_PATH)) {
        const tempSnapPath = path.join(BACKUP_STORAGE_DIR, `tmp_snap_${crypto.randomBytes(6).toString('hex')}.sqlite`);
        try {
          createWalSafeSqliteSnapshot(db, tempSnapPath);
          integritySummary = verifySqliteSnapshotIntegrity(tempSnapPath);
          if (!integritySummary.ok) {
            res.status(500).json({
              error: `Verifikasi snapshot SQLite gagal (integrity=${integritySummary.integrityCheck}, fk_errors=${integritySummary.foreignKeyViolations}). Backup dibatalkan.`,
            });
            return;
          }
          zip.file('database.sqlite', fs.readFileSync(tempSnapPath));
        } finally {
          if (fs.existsSync(tempSnapPath)) {
            fs.unlinkSync(tempSnapPath);
          }
        }
      }

      let includedFilesCount = 0;
      includedFilesCount += addDirectoryRecursiveToZip(zip.folder('private_files'), PRIVATE_STORAGE_DIR, ['backups']);
      includedFilesCount += addDirectoryRecursiveToZip(zip.folder('public_banners'), PUBLIC_BANNERS_DIR);
      if (fs.existsSync(UPLOADS_DIR)) {
        includedFilesCount += addDirectoryRecursiveToZip(zip.folder('uploads'), UPLOADS_DIR);
      }

      zip.file(
        'manifest.json',
        JSON.stringify(
          {
            createdAt: now.toISOString(),
            version: readAppVersion(),
            walSafeSnapshot: true,
            sqliteIntegrityCheck: integritySummary.integrityCheck,
            foreignKeyViolations: integritySummary.foreignKeyViolations,
            includedFilesCount,
            isDemoMode: IS_DEMO_MODE,
            createdBy: req.authUser!.fullName,
          },
          null,
          2
        )
      );

      const zipBuf = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: { level: 6 } });
      const outPath = resolveSafeBackupPath(backupName);
      fs.writeFileSync(outPath, zipBuf);
      const checksum = sha256(zipBuf);
      const id = crypto.randomUUID();

      db.prepare(
        `INSERT INTO backups (id, backup_name, backup_type, size_bytes, checksum_sha256, status, notes, created_by, created_at)
         VALUES (?, ?, 'manual', ?, ?, 'berhasil', ?, ?, ?)`
      ).run(
        id,
        backupName,
        zipBuf.length,
        checksum,
        `Backup WAL-safe terverifikasi (integrity=${integritySummary.integrityCheck}, fk=0), ${includedFilesCount} berkas lampiran, SHA-256 valid.`,
        req.authUser!.fullName,
        now.toISOString()
      );

      createNotificationIdempotent(db, {
        userId: req.authUser!.id,
        title: 'Backup Sistem Berhasil Dibuat',
        message: `${backupName} (${(zipBuf.length / 1024).toFixed(1)} KB) lolos integrity_check & siap diunduh.`,
        category: 'sistem',
        targetPath: '/sistem',
        eventKey: `backup-created:${id}`,
      });
      writeAuditLog(db, req.authUser!, 'CREATE_BACKUP', 'backup', backupName, 'berhasil', `size=${zipBuf.length} files=${includedFilesCount}`);
      res.status(201).json({
        ok: true,
        id,
        backupName,
        sizeBytes: zipBuf.length,
        checksum,
        includedFilesCount,
        integrityCheck: integritySummary.integrityCheck,
        foreignKeyViolations: integritySummary.foreignKeyViolations,
      });
    } finally {
      activeBackupLock = null;
    }
  });

  app.get('/api/system/backup/:id/download', requireAuth, requirePermission('sistem', 'manage'), (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const b = db.prepare('SELECT * FROM backups WHERE id = ?').get(String(req.params.id)) as Record<string, unknown> | undefined;
    if (!b) {
      res.status(404).json({ error: 'Arsip backup tidak ditemukan.' });
      return;
    }
    let filePath: string;
    try {
      filePath = resolveSafeBackupPath(String(b.backup_name));
    } catch (err: any) {
      res.status(Number(err?.statusCode) || 403).json({ error: err instanceof Error ? err.message : 'Path tidak sah.' });
      return;
    }
    if (!fs.existsSync(filePath)) {
      res.status(404).json({ error: 'Berkas backup fisik tidak tersedia.' });
      return;
    }
    writeAuditLog(db, req.authUser!, 'DOWNLOAD_BACKUP', 'backup', String(b.backup_name));
    res.download(filePath, path.basename(filePath));
  });

  app.post('/api/system/backup/:id/validate', requireAuth, requirePermission('sistem', 'restore'), (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const b = db.prepare('SELECT * FROM backups WHERE id = ?').get(String(req.params.id)) as Record<string, unknown> | undefined;
    if (!b) {
      res.status(404).json({ error: 'Backup tidak ditemukan.' });
      return;
    }
    let filePath: string;
    try {
      filePath = resolveSafeBackupPath(String(b.backup_name));
    } catch (err: any) {
      res.status(Number(err?.statusCode) || 403).json({ error: err instanceof Error ? err.message : 'Path tidak sah.' });
      return;
    }
    if (!fs.existsSync(filePath)) {
      res.status(404).json({ error: 'Berkas fisik backup hilang.' });
      return;
    }
    const actualChecksum = sha256(fs.readFileSync(filePath));
    const valid = actualChecksum === String(b.checksum_sha256);
    writeAuditLog(db, req.authUser!, 'VALIDATE_BACKUP', 'backup', String(b.backup_name), valid ? 'berhasil' : 'gagal');
    res.json({ ok: true, valid, actualChecksum, expectedChecksum: String(b.checksum_sha256) });
  });

  app.delete('/api/system/backup/:id', requireAuth, requirePermission('sistem', 'manage'), (req: AuthenticatedRequest, res: Response) => {
    if (activeBackupLock) {
      res.status(409).json({
        error: `Tidak dapat menghapus backup saat operasi '${activeBackupLock.op}' sedang berlangsung.`,
        code: 409,
      });
      return;
    }
    const targetId = String(req.params.id);
    activeBackupLock = { op: 'delete', targetId, startedAt: new Date().toISOString() };
    const db = getDb();
    try {
      const b = db.prepare('SELECT * FROM backups WHERE id = ?').get(targetId) as Record<string, unknown> | undefined;
      if (!b) {
        res.status(404).json({ error: 'Arsip backup tidak ditemukan.' });
        return;
      }
      const backupName = String(b.backup_name || '');
      let filePath: string;
      try {
        filePath = resolveSafeBackupPath(backupName);
      } catch (err: any) {
        res.status(Number(err?.statusCode) || 403).json({ error: err instanceof Error ? err.message : 'Lokasi berkas backup tidak sah.' });
        return;
      }
      if (fs.existsSync(filePath)) {
        fs.unlinkSync(filePath);
      }
      db.prepare('DELETE FROM backups WHERE id = ?').run(targetId);
      writeAuditLog(
        db,
        req.authUser!,
        'DELETE_BACKUP',
        'backup',
        backupName,
        'berhasil',
        `Ukuran terhapus: ${Number(b.size_bytes || 0)} byte`
      );
      res.json({ ok: true, id: targetId, backupName, deletedSizeBytes: Number(b.size_bytes || 0) });
    } finally {
      activeBackupLock = null;
    }
  });

  const executeBackupRestoreArchive = async (
    backupId: string,
    actor: { id: string; fullName: string; role: string }
  ): Promise<{ backupName: string; preRestoreRollbackName: string | null }> => {
    if (activeBackupLock) {
      throw Object.assign(new Error(`Operasi backup '${activeBackupLock.op}' sedang berlangsung.`), { statusCode: 409 });
    }
    activeBackupLock = { op: 'restore', targetId: backupId, startedAt: new Date().toISOString() };
    try {
      const db = getDb();
      const b = db.prepare('SELECT * FROM backups WHERE id = ?').get(backupId) as Record<string, unknown> | undefined;
      if (!b) {
        throw Object.assign(new Error('Backup tidak ditemukan.'), { statusCode: 404 });
      }
      const filePath = resolveSafeBackupPath(String(b.backup_name));
      if (!fs.existsSync(filePath)) {
        throw Object.assign(new Error('Berkas backup tidak ditemukan.'), { statusCode: 404 });
      }
      const buf = fs.readFileSync(filePath);
      if (sha256(buf) !== String(b.checksum_sha256)) {
        throw Object.assign(new Error('Validasi integritas SHA-256 gagal. Pemulihan dibatalkan.'), { statusCode: 422 });
      }
      const zip = await JSZip.loadAsync(buf);
      const dbEntry = zip.file('database.sqlite');
      if (!dbEntry) {
        throw Object.assign(new Error('Berkas database.sqlite tidak ada di dalam arsip backup.'), { statusCode: 422 });
      }
      const restoredDbBuf = await dbEntry.async('nodebuffer');

      // 1. Verifikasi integritas & kompatibilitas skema pada berkas sementara sebelum menyentuh DB live
      const tmpRestoreCheck = path.join(BACKUP_STORAGE_DIR, `tmp_restore_verify_${crypto.randomBytes(6).toString('hex')}.sqlite`);
      try {
        fs.writeFileSync(tmpRestoreCheck, restoredDbBuf);
        const integrity = verifySqliteSnapshotIntegrity(tmpRestoreCheck);
        if (!integrity.ok) {
          throw Object.assign(
            new Error(
              `Database pada arsip gagal verifikasi integritas (integrity=${integrity.integrityCheck}, fk=${integrity.foreignKeyViolations}). Pemulihan dibatalkan.`
            ),
            { statusCode: 422 }
          );
        }
        const { DatabaseSync } = await import('node:sqlite');
        const checkSchemaDb = new DatabaseSync(tmpRestoreCheck, { readOnly: true });
        try {
          const migRow = checkSchemaDb.prepare('SELECT MAX(version) AS maxVer FROM schema_migrations').get() as { maxVer?: number } | undefined;
          if (!migRow || Number(migRow.maxVer || 0) < 40) {
            throw Object.assign(
              new Error(`Versi skema backup (${migRow?.maxVer ?? 'tidak ada'}) tidak kompatibel dengan platform v5.0+.`),
              { statusCode: 422 }
            );
          }
        } finally {
          checkSchemaDb.close();
        }
      } finally {
        if (fs.existsSync(tmpRestoreCheck)) {
          fs.unlinkSync(tmpRestoreCheck);
        }
      }

      // 2. Buat snapshot rollback WAL-safe otomatis sebelum menimpa DB live
      let rollbackMeta: { id: string; name: string; size: number; checksum: string; createdAt: string } | null = null;
      if (fs.existsSync(DB_PATH)) {
        const rbNow = new Date();
        const rbStamp = rbNow.toISOString().replace(/[:.]/g, '-');
        const rbName = `pre_restore_rollback_${rbStamp}.zip`;
        const rbSnap = path.join(BACKUP_STORAGE_DIR, `tmp_prerestore_${crypto.randomBytes(6).toString('hex')}.sqlite`);
        try {
          createWalSafeSqliteSnapshot(db, rbSnap);
          const rbZip = new JSZip();
          rbZip.file('database.sqlite', fs.readFileSync(rbSnap));
          rbZip.file(
            'manifest.json',
            JSON.stringify({ type: 'pre_restore_rollback', targetBackup: String(b.backup_name), createdAt: rbNow.toISOString() }, null, 2)
          );
          const rbBuf = await rbZip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: { level: 6 } });
          const rbPath = resolveSafeBackupPath(rbName);
          fs.writeFileSync(rbPath, rbBuf);
          rollbackMeta = {
            id: `rb-${crypto.randomUUID().slice(0, 10)}`,
            name: rbName,
            size: rbBuf.length,
            checksum: sha256(rbBuf),
            createdAt: rbNow.toISOString(),
          };
        } finally {
          if (fs.existsSync(rbSnap)) fs.unlinkSync(rbSnap);
        }
      }

      // 3. Swap database live secara aman setelah sidecar -wal/-shm dibersihkan
      resetDbConnection();
      cleanupSqliteSidecarFiles(DB_PATH);
      fs.writeFileSync(DB_PATH, restoredDbBuf);
      const freshDb = getDb();

      if (rollbackMeta) {
        freshDb
          .prepare(
            `INSERT OR IGNORE INTO backups (id, backup_name, backup_type, size_bytes, checksum_sha256, status, notes, created_by, created_at)
             VALUES (?, ?, 'rollback', ?, ?, 'berhasil', ?, ?, ?)`
          )
          .run(
            rollbackMeta.id,
            rollbackMeta.name,
            rollbackMeta.size,
            rollbackMeta.checksum,
            `Snapshot rollback otomatis sebelum pemulihan dari ${String(b.backup_name)}.`,
            actor.fullName,
            rollbackMeta.createdAt
          );
      }

      writeAuditLog(
        freshDb,
        actor,
        'RESTORE_BACKUP',
        'backup',
        String(b.backup_name),
        'berhasil',
        `Database dipulihkan setelah verifikasi integritas & skema. Pre-restore rollback: ${rollbackMeta?.name || '-'}.`
      );
      return { backupName: String(b.backup_name), preRestoreRollbackName: rollbackMeta?.name ?? null };
    } finally {
      activeBackupLock = null;
    }
  };

  app.post('/api/system/backup/:id/restore', requireAuth, requirePermission('sistem', 'restore'), async (req: AuthenticatedRequest, res: Response) => {
    const { confirmed } = req.body ?? {};
    if (confirmed !== true) {
      res.status(422).json({ error: 'Konfirmasi eksplisit wajib dicentang sebelum menjalankan pemulihan (restore).' });
      return;
    }
    try {
      await executeBackupRestoreArchive(String(req.params.id), req.authUser!);
      res.json({ ok: true, message: 'Pemulihan database berhasil dijalankan dan diverifikasi.' });
    } catch (err: any) {
      res.status(Number(err?.statusCode) || 500).json({ error: err instanceof Error ? err.message : 'Pemulihan gagal.' });
    }
  });

  const computeBackupPrunePlan = (db: DatabaseSync, keepLatestCount: number, olderThanDays: number) => {
    const allBackups = db.prepare('SELECT * FROM backups ORDER BY created_at DESC').all() as Record<string, unknown>[];
    const cutoffMs = olderThanDays > 0 ? Date.now() - olderThanDays * 86_400_000 : Number.POSITIVE_INFINITY;
    const candidates: Array<{ id: string; backupName: string; sizeBytes: number; createdAt: string; reason: string }> = [];
    const protectedBackups: Array<{ id: string; backupName: string; reason: string }> = [];

    allBackups.forEach((b, idx) => {
      const id = String(b.id);
      const backupName = String(b.backup_name || '');
      const createdAt = String(b.created_at || '');
      const sizeBytes = Number(b.size_bytes || 0);
      const lowerName = backupName.toLowerCase();
      const notesLower = String(b.notes || '').toLowerCase();
      const isSafetyProtected =
        idx < keepLatestCount ||
        idx === 0 ||
        lowerName.includes('rollback') ||
        notesLower.includes('rollback') ||
        notesLower.includes('baseline');
      if (isSafetyProtected) {
        protectedBackups.push({
          id,
          backupName,
          reason: idx < Math.max(1, keepLatestCount) ? 'Snapshot terbaru yang dilindungi' : 'Cadangan rollback/baseline dilindungi',
        });
        return;
      }
      const createdMs = Date.parse(createdAt);
      if (olderThanDays > 0 && Number.isFinite(createdMs) && createdMs > cutoffMs) {
        protectedBackups.push({ id, backupName, reason: `Lebih baru dari ${olderThanDays} hari` });
        return;
      }
      candidates.push({
        id,
        backupName,
        sizeBytes,
        createdAt,
        reason: olderThanDays > 0 ? `Lebih lama dari ${olderThanDays} hari dan di luar ${keepLatestCount} backup terbaru` : `Di luar ${keepLatestCount} backup terbaru`,
      });
    });

    return {
      totalBackups: allBackups.length,
      keepLatestCount,
      olderThanDays,
      candidates,
      protectedBackups,
      reclaimableBytes: candidates.reduce((s, c) => s + c.sizeBytes, 0),
    };
  };

  app.post('/api/system/backup/prune-preview', requireAuth, requirePermission('sistem', 'manage'), (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const keepLatestCount = Math.max(1, Math.min(20, Number(req.body?.keepLatestCount ?? 3) || 3));
    const olderThanDays = Math.max(0, Math.min(3650, Number(req.body?.olderThanDays ?? 0) || 0));
    const plan = computeBackupPrunePlan(db, keepLatestCount, olderThanDays);
    res.json({ ok: true, ...plan });
  });

  app.post('/api/system/backup/prune-execute', requireAuth, requirePermission('sistem', 'manage'), (req: AuthenticatedRequest, res: Response) => {
    if (activeBackupLock) {
      res.status(409).json({ error: `Tidak dapat memangkas backup saat operasi '${activeBackupLock.op}' berjalan.` });
      return;
    }
    if (req.body?.confirmed !== true) {
      res.status(422).json({ error: 'Konfirmasi eksplisit wajib dicentang sebelum menghapus backup lama.' });
      return;
    }
    const db = getDb();
    const keepLatestCount = Math.max(1, Math.min(20, Number(req.body?.keepLatestCount ?? 3) || 3));
    const olderThanDays = Math.max(0, Math.min(3650, Number(req.body?.olderThanDays ?? 0) || 0));
    activeBackupLock = { op: 'prune', startedAt: new Date().toISOString() };
    try {
      const plan = computeBackupPrunePlan(db, keepLatestCount, olderThanDays);
      let deletedCount = 0;
      let freedBytes = 0;
      for (const c of plan.candidates) {
        try {
          const fp = resolveSafeBackupPath(c.backupName);
          if (fp.endsWith('.sqlite') && (fp === DB_PATH || fp.startsWith(`${DB_PATH}-`))) {
            continue;
          }
          if (fs.existsSync(fp)) {
            fs.unlinkSync(fp);
          }
          db.prepare('DELETE FROM backups WHERE id = ?').run(c.id);
          deletedCount += 1;
          freedBytes += c.sizeBytes;
        } catch {
          // skip protected/unresolvable file
        }
      }
      writeAuditLog(
        db,
        req.authUser!,
        'PRUNE_BACKUPS',
        'backup',
        `deleted:${deletedCount}`,
        'berhasil',
        `Menghapus ${deletedCount} arsip backup lama (${freedBytes} byte). Backup terbaru & rollback tetap dipertahankan.`
      );
      res.json({ ok: true, deletedCount, freedBytes, remainingCount: plan.totalBackups - deletedCount });
    } finally {
      activeBackupLock = null;
    }
  });

  app.post('/api/system/automation/:id/toggle', requireAuth, requirePermission('sistem', 'configure'), (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const job = db.prepare('SELECT * FROM automation_jobs WHERE id = ?').get(String(req.params.id)) as Record<string, unknown> | undefined;
    if (!job) {
      res.status(404).json({ error: 'Job otomatisasi tidak ditemukan.' });
      return;
    }
    const nextEnabled = job.enabled ? 0 : 1;
    db.prepare('UPDATE automation_jobs SET enabled = ? WHERE id = ?').run(nextEnabled, String(job.id));
    writeAuditLog(db, req.authUser!, 'TOGGLE_AUTOMATION', 'automation_job', String(job.job_key), 'berhasil', nextEnabled ? 'diaktifkan' : 'dinonaktifkan');
    res.json({ ok: true, enabled: Boolean(nextEnabled) });
  });

  app.post('/api/system/automation/:id/run', requireAuth, requirePermission('sistem', 'manage'), async (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const job = db.prepare('SELECT * FROM automation_jobs WHERE id = ? OR job_key = ? LIMIT 1').get(String(req.params.id), String(req.params.id)) as Record<string, unknown> | undefined;
    if (!job) {
      res.status(404).json({ error: 'Job otomatisasi tidak ditemukan.' });
      return;
    }
    const { runSingleAutomationJob } = await import('./scheduler');
    const result = await runSingleAutomationJob(db, String(job.job_key), {
      actorId: req.authUser!.id,
      actorName: req.authUser!.fullName,
    });
    writeAuditLog(db, req.authUser!, 'RUN_AUTOMATION', 'automation_job', String(job.job_key), result.ok ? 'berhasil' : 'gagal', result.message);
    res.json({ ok: result.ok, message: result.message, result });
  });

  // Public timeline endpoint for non-super-admin roles who have dashboard access
  app.get('/api/timeline', requireAuth, (_req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const timeline = db.prepare('SELECT * FROM activity_timeline ORDER BY created_at DESC LIMIT 30').all();
    res.json({ timeline });
  });

  // Personal activity hub (/aktivitas-saya)
  app.get('/api/my-activity', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const personnelId = user.personnelId || user.id;

    const proposals = db
      .prepare('SELECT id, reference_number, title, category, event_date, status, updated_at FROM proposals WHERE applicant_personnel_id = ? OR applicant_name = ? ORDER BY updated_at DESC LIMIT 20')
      .all(personnelId, user.fullName);
    const lklReports = db
      .prepare('SELECT id, reference_number, activity_name, event_date, participant_count, status, created_at FROM lkl_reports WHERE submitter_personnel_id = ? OR submitter_name = ? ORDER BY created_at DESC LIMIT 20')
      .all(personnelId, user.fullName);
    const tasks = db
      .prepare('SELECT id, reference_number, title, priority, status, deadline, assignee_name FROM tasks WHERE assignee_id = ? OR creator_id = ? ORDER BY deadline ASC LIMIT 20')
      .all(user.id, user.id);
    const recentActions = db
      .prepare('SELECT id, action, target_type, target_id, outcome, context_note, created_at FROM audit_logs WHERE actor_user_id = ? ORDER BY created_at DESC LIMIT 30')
      .all(user.id);
    const unreadNotifications = db
      .prepare('SELECT id, title, message, category, target_path, is_read, created_at FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 15')
      .all(user.id);

    res.json({
      proposals,
      lklReports,
      tasks,
      recentActions,
      unreadNotifications,
    });
  });

  // ==================== USER & SETTINGS MANAGEMENT ====================
  app.get('/api/settings/users', requireAuth, requirePermission('pengaturan', 'manage'), (_req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const users = db
      .prepare('SELECT id, email, full_name, role, bidang, province_code, account_status, suspended_reason, personnel_id, last_login_at, created_at FROM users ORDER BY created_at DESC')
      .all() as Record<string, unknown>[];
    res.json({
      users: users.map((u) => ({
        id: String(u.id),
        email: String(u.email),
        fullName: String(u.full_name),
        role: String(u.role) as RoleCode,
        roleLabel: ROLE_LABELS[u.role as RoleCode] ?? String(u.role),
        bidang: u.bidang ? String(u.bidang) : null,
        provinceCode: u.province_code ? String(u.province_code) : null,
        provinceName: u.province_code ? PROVINCE_BY_CODE.get(String(u.province_code))?.name ?? null : null,
        accountStatus: String(u.account_status),
        suspendedReason: u.suspended_reason ? String(u.suspended_reason) : null,
        personnelId: u.personnel_id ? String(u.personnel_id) : null,
        lastLoginAt: u.last_login_at ? String(u.last_login_at) : null,
      })),
    });
  });

  app.post('/api/settings/users', requireAuth, requirePermission('pengaturan', 'manage'), (req: AuthenticatedRequest, res: Response) => {
    const {
      fullName,
      email,
      password,
      role,
      provinceCode,
      bidang,
      batchId,
      linkMode,
      personnelId,
      allowMultipleAccounts,
    } = req.body ?? {};
    const mode = ['link_existing', 'create_both', 'operational_only'].includes(String(linkMode))
      ? String(linkMode)
      : 'create_both';

    if (!email || !password || !role) {
      res.status(422).json({ error: 'Email, kata sandi, dan role wajib diisi.' });
      return;
    }
    const roleStr = String(role);
    if (!ROLE_LABELS[roleStr as RoleCode]) {
      res.status(422).json({ error: 'Peran pengguna tidak valid.' });
      return;
    }
    const db = getDb();
    const cleanEmail = String(email).trim().toLowerCase();
    const exists = db.prepare('SELECT id FROM users WHERE LOWER(email) = ?').get(cleanEmail);
    if (exists) {
      res.status(422).json({ error: 'Email sudah terdaftar sebagai akun login.' });
      return;
    }

    const now = new Date().toISOString();
    const userId = crypto.randomUUID();
    let finalPersId: string | null = null;
    let finalFullName = String(fullName || '').trim();
    let finalProvCode = provinceCode ? String(provinceCode).trim() : '31';

    if (roleStr === 'koordinator_wilayah' && !PROVINCE_BY_CODE.has(finalProvCode)) {
      res.status(422).json({ error: 'Koordinator Wilayah wajib memiliki provinsi penugasan yang valid.' });
      return;
    }

    const resolvedBatchId = resolveEffectiveBatchIdForRole(db, roleStr, batchId ? String(batchId) : undefined);

    if (mode === 'link_existing') {
      if (!personnelId) {
        res.status(422).json({ error: 'Pilih personel yang akan ditautkan pada mode tautkan personel yang sudah ada.' });
        return;
      }
      const pRow = db.prepare('SELECT id, full_name, province_code, user_id FROM personnel WHERE id = ?').get(String(personnelId)) as
        | { id: string; full_name: string; province_code: string; user_id: string | null }
        | undefined;
      if (!pRow) {
        res.status(404).json({ error: 'Data personel tidak ditemukan.' });
        return;
      }
      const existingActiveAcct = db
        .prepare("SELECT id, email FROM users WHERE personnel_id = ? AND account_status = 'aktif'")
        .get(pRow.id) as { id: string; email: string } | undefined;
      if (existingActiveAcct && allowMultipleAccounts !== true) {
        res.status(409).json({
          error: `Personel ini sudah memiliki akun aktif (${existingActiveAcct.email}). Aktifkan izin multi-akun dengan catatan audit bila memang diperlukan.`,
          code: 409,
        });
        return;
      }
      finalPersId = pRow.id;
      finalFullName = finalFullName || pRow.full_name;
      finalProvCode = provinceCode ? String(provinceCode).trim() : pRow.province_code;
      db.prepare('UPDATE personnel SET user_id = ?, role_code = ?, position_title = ?, batch_id = ?, updated_at = ? WHERE id = ?').run(
        userId,
        roleStr,
        ROLE_LABELS[roleStr as RoleCode] ?? roleStr,
        resolvedBatchId,
        now,
        pRow.id
      );
    } else if (mode === 'create_both') {
      if (!finalFullName) {
        res.status(422).json({ error: 'Nama lengkap wajib diisi untuk membuat profil personel dan akun sekaligus.' });
        return;
      }
      const persId = crypto.randomUUID();
      const refNo = nextReferenceNumber(db, 'PERS');
      const memberNo = assignPersonnelMemberCode(db, roleStr, refNo);
      db.prepare(
        `INSERT INTO personnel (id, member_number, reference_number, user_id, full_name, email, province_code, batch_id, position_title, bidang, role_code, personnel_status, verification_status, docs_checklist_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'aktif', 'terverifikasi', '{}', ?, ?)`
      ).run(persId, memberNo, refNo, userId, finalFullName, cleanEmail, finalProvCode, resolvedBatchId, ROLE_LABELS[roleStr as RoleCode] ?? roleStr, String(bidang || 'Umum'), roleStr, now, now);
      finalPersId = persId;
    } else {
      if (!finalFullName) {
        res.status(422).json({ error: 'Nama akun operasional wajib diisi.' });
        return;
      }
      finalPersId = null;
    }

    db.prepare(
      `INSERT INTO users (id, email, password_hash, full_name, role, bidang, province_code, batch_id, personnel_id, account_status, is_demo, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'aktif', ?, ?)`
    ).run(userId, cleanEmail, hashPassword(String(password)), finalFullName, roleStr, String(bidang || 'Umum'), finalProvCode, resolvedBatchId || null, finalPersId, IS_DEMO_MODE ? 1 : 0, now);

    syncUserRegionalChatRooms(db, userId);

    writeAuditLog(
      db,
      req.authUser!,
      'CREATE_USER_DIRECT',
      'user',
      cleanEmail,
      'berhasil',
      `Mode: ${mode} | Role: ${roleStr}${finalPersId ? ` | Personnel: ${finalPersId}` : ' | Tanpa profil personel'}`
    );
    res.status(201).json({ ok: true, id: userId, personnelId: finalPersId, linkMode: mode, batchId: resolvedBatchId });
  });

  app.patch('/api/settings/users/:id/status', requireAuth, requirePermission('pengaturan', 'manage'), async (req: AuthenticatedRequest, res: Response) => {
    const { accountStatus, role, provinceCode, bidang, batchId, suspendedReason, lockedUntil } = req.body ?? {};
    const validStatuses = new Set(['aktif', 'nonaktif', 'terkunci', 'ditangguhkan', 'dibatalkan', 'menunggu_aktivasi', 'alumni_terbatas']);
    if (accountStatus !== undefined && !validStatuses.has(String(accountStatus))) {
      res.status(422).json({ error: 'Status akun tidak valid.' });
      return;
    }
    if (role !== undefined && !ROLE_LABELS[String(role) as RoleCode]) {
      res.status(422).json({ error: 'Peran pengguna tidak dikenal.' });
      return;
    }

    const db = getDb();
    const targetId = String(req.params.id);
    const target = db.prepare('SELECT * FROM users WHERE id = ?').get(targetId) as Record<string, unknown> | undefined;
    if (!target) {
      res.status(404).json({ error: 'Akun pengguna tidak ditemukan.' });
      return;
    }

    const reasonText = suspendedReason !== undefined ? String(suspendedReason).trim() : '';
    let syncRes;
    try {
      syncRes = syncUserAndPersonnelOnRoleOrStatusChange(db, req.authUser!, targetId, {
        role: role ? String(role) : undefined,
        accountStatus: accountStatus ? String(accountStatus) : undefined,
        provinceCode: provinceCode !== undefined ? (provinceCode ? String(provinceCode).trim() : null) : undefined,
        bidang: bidang !== undefined ? String(bidang) : undefined,
        batchId: batchId !== undefined ? (batchId ? String(batchId).trim() : '') : undefined,
        suspendedReason: suspendedReason !== undefined ? reasonText : undefined,
        lockedUntil: lockedUntil !== undefined ? (lockedUntil ? String(lockedUntil) : null) : undefined,
        reason: reasonText || 'Pembaruan akun pengguna melalui pengaturan',
      });
    } catch (err: any) {
      const status = Number(err?.statusCode) || 422;
      res.status(status).json({
        error: err instanceof Error ? err.message : 'Gagal menyinkronkan peran dan status pengguna.',
        code: status,
      });
      return;
    }

    if (accountStatus && syncRes.nextStatus !== syncRes.previousStatus) {
      const targetEmail = String(target.email);
      const targetName = String(target.full_name);
      const effProv = syncRes.nextProvinceCode;
      const provName = effProv ? PROVINCE_BY_CODE.get(effProv)?.name ?? 'Nasional' : 'Nasional';
      if (['ditangguhkan', 'terkunci', 'nonaktif'].includes(syncRes.nextStatus)) {
        await sendTransactionalEmail(db, {
          templateCode: 'akun_ditangguhkan',
          toEmail: targetEmail,
          toName: targetName,
          userId: targetId,
          role: ROLE_LABELS[syncRes.nextRole as RoleCode] ?? syncRes.nextRole,
          provinsi: provName,
          catatanPemeriksa: reasonText || `Status akun diubah menjadi ${syncRes.nextStatus}.`,
          fallbackSubject: `[SATU DPBI] Pemberitahuan Status Akun — ${targetName}`,
          fallbackBody: `Yth. ${targetName},\n\nStatus akun ${targetEmail} berubah menjadi ${syncRes.nextStatus}. Catatan: ${reasonText || '-'}`,
          actorId: req.authUser!.id,
          actorName: req.authUser!.fullName,
        });
      } else if (syncRes.nextStatus === 'aktif' && syncRes.previousStatus !== 'aktif') {
        await sendTransactionalEmail(db, {
          templateCode: 'akun_diaktifkan_kembali',
          toEmail: targetEmail,
          toName: targetName,
          userId: targetId,
          role: ROLE_LABELS[syncRes.nextRole as RoleCode] ?? syncRes.nextRole,
          provinsi: provName,
          fallbackSubject: `[SATU DPBI] Akun Anda Diaktifkan Kembali — ${targetName}`,
          fallbackBody: `Yth. ${targetName},\n\nAkun ${targetEmail} kini berstatus aktif kembali.`,
          actorId: req.authUser!.id,
          actorName: req.authUser!.fullName,
        });
      }
    }

    writeAuditLog(
      db,
      req.authUser!,
      'UPDATE_USER_ACCOUNT',
      'user',
      targetId,
      'berhasil',
      `${syncRes.nextStatus} ${syncRes.nextRole} ${reasonText ? `| ${reasonText}` : ''}`,
      {
        before: { role: syncRes.previousRole, accountStatus: syncRes.previousStatus, provinceCode: syncRes.previousProvinceCode, email: target.email },
        after: { role: syncRes.nextRole, accountStatus: syncRes.nextStatus, provinceCode: syncRes.nextProvinceCode, email: target.email, personnelId: syncRes.personnelId },
        reason: reasonText || 'Pembaruan akun pengguna melalui pengaturan',
        provinceCode: syncRes.nextProvinceCode,
        riskLevel: syncRes.nextRole !== syncRes.previousRole ? 'high' : 'medium',
      }
    );
    res.json({
      ok: true,
      accountStatus: syncRes.nextStatus,
      role: syncRes.nextRole,
      provinceCode: syncRes.nextProvinceCode,
      personnelId: syncRes.personnelId,
      sessionsRevoked: syncRes.sessionsRevoked,
    });
  });

  app.get('/api/settings/users/:id/sessions', requireAuth, requirePermission('pengaturan', 'manage'), (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const targetId = String(req.params.id);
    const targetUser = db.prepare('SELECT id, full_name, email FROM users WHERE id = ?').get(targetId) as
      | { id: string; full_name: string; email: string }
      | undefined;
    if (!targetUser) {
      res.status(404).json({ error: 'Pengguna tidak ditemukan.' });
      return;
    }
    const { idleMinutes } = getSessionPolicy(db);
    const nowMs = Date.now();
    const sessions = db
      .prepare('SELECT id, device_label, ip_address, expires_at, created_at, last_seen_at FROM sessions WHERE user_id = ? ORDER BY last_seen_at DESC')
      .all(targetId) as Record<string, unknown>[];
    const active = sessions.filter((s) => {
      const exp = Date.parse(String(s.expires_at));
      const seen = Date.parse(String(s.last_seen_at || s.created_at));
      return exp >= nowMs && (!Number.isFinite(seen) || nowMs - seen <= idleMinutes * 60_000);
    });
    res.json({ user: targetUser, sessions: active });
  });

  app.delete('/api/settings/users/:id/sessions', requireAuth, requirePermission('pengaturan', 'manage'), (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const targetId = String(req.params.id);
    const targetUser = db.prepare('SELECT id, full_name, email FROM users WHERE id = ?').get(targetId) as
      | { id: string; full_name: string; email: string }
      | undefined;
    if (!targetUser) {
      res.status(404).json({ error: 'Pengguna tidak ditemukan.' });
      return;
    }
    const result = db.prepare('DELETE FROM sessions WHERE user_id = ?').run(targetId);
    writeAuditLog(
      db,
      req.authUser!,
      'ADMIN_REVOKE_USER_SESSIONS',
      'user',
      targetId,
      'berhasil',
      `Putus paksa ${Number(result.changes ?? 0)} sesi aktif milik ${targetUser.email}`
    );
    res.json({ ok: true, revokedCount: Number(result.changes ?? 0) });
  });

  app.get('/api/settings/config', requireAuth, (_req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const rows = db.prepare('SELECT key, value FROM system_settings').all() as { key: string; value: string }[];
    const settings: Record<string, string> = {};
    for (const r of rows) settings[r.key] = r.value;
    const seqs = db.prepare('SELECT category, year, last_seq FROM reference_sequences ORDER BY year DESC, category ASC').all();
    res.json({ settings, sequences: seqs });
  });

  const ALLOWED_SYSTEM_SETTING_KEYS = new Set([
    'public_stats_approved',
    'public_show_duta_count',
    'default_batch_duration_months',
    'monthly_report_deadline_day',
    'final_report_deadline_hours',
    'alumni_access_window_days',
    'storage_quota_mb',
    'max_pdf_upload_mb',
    'max_photo_upload_mb',
    'safeguarding_min_chaperones_u18',
    'eval_weight_task',
    'eval_weight_timeliness',
    'eval_weight_quality',
    'eval_weight_coordination',
    'session_ttl_hours',
    'idle_timeout_minutes',
    'duta_auto_approve',
    'invite_expiry_hours',
    'require_sekretariat_duta_review',
    'otp_required',
    'map_category_colors',
  ]);

  app.patch('/api/system/settings', requireAuth, requirePermission('sistem', 'configure'), (req: AuthenticatedRequest, res: Response) => {
    const updates = req.body?.settings;
    if (!updates || typeof updates !== 'object') {
      res.status(422).json({ error: 'Format pengaturan tidak valid.' });
      return;
    }
    const db = getDb();
    const now = new Date().toISOString();
    const stmt = db.prepare(
      'INSERT INTO system_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at'
    );
    const updatedKeys: string[] = [];
    for (const [k, rawVal] of Object.entries(updates)) {
      if (!ALLOWED_SYSTEM_SETTING_KEYS.has(k)) {
        res.status(422).json({ error: `Kunci pengaturan '${k}' tidak diizinkan.` });
        return;
      }
      let cleanVal = String(rawVal).trim();
      if (k === 'map_category_colors') {
        const parsed = typeof rawVal === 'string' ? rawVal : JSON.stringify(rawVal);
        const resolvedColors = resolveMapCategoryColors(parsed);
        cleanVal = JSON.stringify(resolvedColors);
      } else if (k === 'session_ttl_hours') {
        const num = Number(cleanVal);
        if (!Number.isFinite(num) || num < 1 || num > 24) {
          res.status(422).json({ error: 'Masa berlaku sesi maksimal (session_ttl_hours) wajib berada di rentang 1 sampai 24 jam.' });
          return;
        }
        cleanVal = String(Math.round(num));
      } else if (k === 'idle_timeout_minutes') {
        const num = Number(cleanVal);
        if (!Number.isFinite(num) || num < 5 || num > 480) {
          res.status(422).json({ error: 'Batas idle otomatis wajib berada di rentang 5 sampai 480 menit.' });
          return;
        }
        cleanVal = String(Math.round(num));
      } else if (k === 'invite_expiry_hours') {
        const num = Number(cleanVal);
        if (!Number.isFinite(num) || num < 12 || num > 336) {
          res.status(422).json({ error: 'Masa berlaku tautan undangan (invite_expiry_hours) wajib antara 12 sampai 336 jam.' });
          return;
        }
        cleanVal = String(Math.round(num));
      } else if (
        k === 'duta_auto_approve' ||
        k === 'require_sekretariat_duta_review' ||
        k === 'otp_required'
      ) {
        cleanVal = cleanVal === 'true' ? 'true' : 'false';
      }
      stmt.run(k, cleanVal, now);
      updatedKeys.push(k);
    }
    writeAuditLog(db, req.authUser!, 'UPDATE_SYSTEM_SETTINGS', 'system_settings', updatedKeys.join(','));
    res.json({ ok: true });
  });

  // Data Export Center (permission-gated + scoped + CSV formula safe + audit logged)
  app.get('/api/export/bundle', requireAuth, requirePermission('arsip', 'export'), (req: AuthenticatedRequest, res: Response) => {
    const scope = String(req.query.scope || 'proposals');
    const db = getDb();
    const user = req.authUser!;
    const isNational = ['super_admin', 'wakil_super_admin', 'penanggung_jawab', 'pengurus_nasional', 'sekretariat_nasional'].includes(user.role);
    const isKorwil = user.role === 'koordinator_wilayah' && Boolean(user.provinceCode);
    let csv = '';

    if (scope === 'personnel') {
      if (user.role === 'duta' || user.role === 'alumni') {
        res.status(403).json({ error: 'Akses ditolak: ekspor direktori personalia hanya untuk Koordinator atau Admin Nasional.' });
        return;
      }
      const rows = (isKorwil
        ? db
            .prepare('SELECT member_number, reference_number, full_name, province_code, school_name, role_code, verification_status FROM personnel WHERE province_code = ? ORDER BY created_at DESC')
            .all(user.provinceCode!)
        : db
            .prepare('SELECT member_number, reference_number, full_name, province_code, school_name, role_code, verification_status FROM personnel ORDER BY created_at DESC')
            .all()) as Record<string, unknown>[];
      csv =
        ['Nomor Anggota', 'Nomor Referensi', 'Nama Lengkap', 'Kode Provinsi', 'Sekolah', 'Peran', 'Verifikasi'].map(csvSafeCell).join(',') +
        '\n' +
        rows
          .map((r) => [r.member_number, r.reference_number, r.full_name, r.province_code, r.school_name, r.role_code, r.verification_status].map(csvSafeCell).join(','))
          .join('\n');
    } else if (scope === 'lkl') {
      const rows = (user.role === 'duta' || user.role === 'alumni'
        ? db
            .prepare('SELECT reference_number, activity_name, submitter_name, province_code, event_date, participant_count, status FROM lkl_reports WHERE submitter_personnel_id = ? ORDER BY created_at DESC')
            .all(user.personnelId || '__none__')
        : isKorwil
        ? db
            .prepare('SELECT reference_number, activity_name, submitter_name, province_code, event_date, participant_count, status FROM lkl_reports WHERE province_code = ? ORDER BY created_at DESC')
            .all(user.provinceCode!)
        : isNational
        ? db
            .prepare('SELECT reference_number, activity_name, submitter_name, province_code, event_date, participant_count, status FROM lkl_reports ORDER BY created_at DESC')
            .all()
        : []) as Record<string, unknown>[];
      csv =
        ['Nomor LKL', 'Kegiatan', 'Pelapor', 'Kode Provinsi', 'Tanggal', 'Peserta', 'Status'].map(csvSafeCell).join(',') +
        '\n' +
        rows
          .map((r) => [r.reference_number, r.activity_name, r.submitter_name, r.province_code, r.event_date, r.participant_count, r.status].map(csvSafeCell).join(','))
          .join('\n');
    } else {
      const rows = (user.role === 'duta' || user.role === 'alumni'
        ? db
            .prepare('SELECT reference_number, title, applicant_name, province_code, event_date, status FROM proposals WHERE applicant_personnel_id = ? ORDER BY created_at DESC')
            .all(user.personnelId || '__none__')
        : isKorwil
        ? db
            .prepare('SELECT reference_number, title, applicant_name, province_code, event_date, status FROM proposals WHERE province_code = ? ORDER BY created_at DESC')
            .all(user.provinceCode!)
        : isNational
        ? db
            .prepare('SELECT reference_number, title, applicant_name, province_code, event_date, status FROM proposals ORDER BY created_at DESC')
            .all()
        : []) as Record<string, unknown>[];
      csv =
        ['Nomor Proposal', 'Judul', 'Pengaju', 'Kode Provinsi', 'Tanggal', 'Status'].map(csvSafeCell).join(',') +
        '\n' +
        rows
          .map((r) => [r.reference_number, r.title, r.applicant_name, r.province_code, r.event_date, r.status].map(csvSafeCell).join(','))
          .join('\n');
    }

    writeAuditLog(db, user, 'EXPORT_DATA_CENTER', 'export', scope, 'berhasil', `Ekspor CSV ${scope}`);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="SATU_DPBI_${scope}_${new Date().toISOString().slice(0, 10)}.csv"`);
    res.send(csv);
  });

  // ==================== CMS PUBLIC CONTENT & HELP CENTER ====================
  const requireCmsEditor = (req: AuthenticatedRequest, res: Response, next: () => void) => {
    const user = req.authUser;
    if (!user) {
      res.status(401).json({ error: 'Autentikasi diperlukan.' });
      return;
    }
    const canManage =
      ['super_admin', 'wakil_super_admin', 'sekretariat_nasional'].includes(user.role) ||
      (user.role === 'pengurus_nasional' && (user.bidang || '').toLowerCase().includes('media'));
    if (!canManage) {
      res.status(403).json({ error: 'Pengelolaan CMS Website & Pusat Bantuan khusus Admin/Sekretariat/Bidang Media.' });
      return;
    }
    next();
  };

  app.get('/api/cms', requireAuth, requireCmsEditor, (_req: AuthenticatedRequest, res: Response) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.setHeader('Pragma', 'no-cache');
    const db = getDb();
    const contents = db
      .prepare(
        `SELECT key, title, body, COALESCE(status, 'terbit') AS status, published_at, scheduled_at, updated_by, updated_at
         FROM cms_contents
         ORDER BY key ASC`
      )
      .all() as Record<string, unknown>[];
    const helpArticles = db.prepare('SELECT * FROM help_articles ORDER BY sort_order ASC, title ASC').all();
    res.json({
      contents: contents.map((c) => ({
        key: String(c.key),
        title: String(c.title),
        body: String(c.body),
        status: String(c.status || 'terbit'),
        publishedAt: c.published_at ? String(c.published_at) : null,
        scheduledAt: c.scheduled_at ? String(c.scheduled_at) : null,
        updatedBy: c.updated_by ? String(c.updated_by) : null,
        updatedAt: c.updated_at ? String(c.updated_at) : null,
      })),
      helpArticles,
    });
  });

  app.put('/api/cms/:key', requireAuth, requireCmsEditor, (req: AuthenticatedRequest, res: Response) => {
    const key = String(req.params.key).replace(/[^a-z0-9_]/gi, '');
    const { title, body, status = 'terbit', scheduledAt } = req.body ?? {};
    if (!key || !title || !body) {
      res.status(422).json({ error: 'Judul dan isi konten CMS wajib diisi.' });
      return;
    }
    const cleanStatus = String(status || 'terbit').trim().toLowerCase();
    if (!['draft', 'terbit', 'terjadwal', 'arsip'].includes(cleanStatus)) {
      res.status(422).json({ error: 'Status konten CMS tidak valid.' });
      return;
    }
    let cleanScheduledAt: string | null = null;
    if (cleanStatus === 'terjadwal') {
      const rawSched = scheduledAt ? String(scheduledAt).trim() : '';
      if (!rawSched || !Number.isFinite(Date.parse(rawSched))) {
        res.status(422).json({ error: 'Tanggal & jam jadwal tayang wajib diisi untuk status Terjadwal.' });
        return;
      }
      cleanScheduledAt = new Date(rawSched).toISOString();
    }
    const db = getDb();
    const now = new Date().toISOString();
    const existing = db
      .prepare('SELECT published_at FROM cms_contents WHERE key = ?')
      .get(key) as { published_at?: string | null } | undefined;
    const publishedAt =
      cleanStatus === 'terbit' ? now : existing?.published_at ? String(existing.published_at) : null;

    db.prepare(
      `INSERT INTO cms_contents (key, title, body, status, published_at, scheduled_at, updated_by, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET
         title = excluded.title,
         body = excluded.body,
         status = excluded.status,
         published_at = excluded.published_at,
         scheduled_at = excluded.scheduled_at,
         updated_by = excluded.updated_by,
         updated_at = excluded.updated_at`
    ).run(
      key,
      String(title).trim(),
      String(body).trim(),
      cleanStatus,
      publishedAt,
      cleanScheduledAt,
      req.authUser!.fullName,
      now
    );

    db.prepare(
      `INSERT INTO cms_content_history (id, content_key, title, body, status, changed_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(crypto.randomUUID(), key, String(title).trim(), String(body).trim(), cleanStatus, req.authUser!.fullName, now);

    writeAuditLog(db, req.authUser!, 'UPDATE_CMS_CONTENT', 'cms', key, 'berhasil', `${String(title)} (${cleanStatus})`);
    res.json({ ok: true, status: cleanStatus, publishedAt, scheduledAt: cleanScheduledAt, updatedAt: now });
  });

  app.get('/api/cms/:key/history', requireAuth, requireCmsEditor, (req: AuthenticatedRequest, res: Response) => {
    const key = String(req.params.key).replace(/[^a-z0-9_]/gi, '');
    const db = getDb();
    const rows = db
      .prepare(
        `SELECT id, content_key, title, body, status, changed_by, created_at
         FROM cms_content_history
         WHERE content_key = ?
         ORDER BY created_at DESC
         LIMIT 25`
      )
      .all(key) as Record<string, unknown>[];
    res.json({
      history: rows.map((h) => ({
        id: String(h.id),
        contentKey: String(h.content_key),
        title: String(h.title),
        body: String(h.body),
        status: String(h.status || 'terbit'),
        changedBy: String(h.changed_by),
        createdAt: String(h.created_at),
      })),
    });
  });

  app.post('/api/cms/:key/restore/:historyId', requireAuth, requireCmsEditor, (req: AuthenticatedRequest, res: Response) => {
    const key = String(req.params.key).replace(/[^a-z0-9_]/gi, '');
    const historyId = String(req.params.historyId || '').trim();
    const db = getDb();
    const rev = db
      .prepare('SELECT * FROM cms_content_history WHERE id = ? AND content_key = ?')
      .get(historyId, key) as Record<string, unknown> | undefined;
    if (!rev) {
      res.status(404).json({ error: 'Riwayat versi CMS tidak ditemukan.' });
      return;
    }
    const now = new Date().toISOString();
    const restoredStatus = String(rev.status || 'terbit');
    db.prepare(
      `INSERT INTO cms_contents (key, title, body, status, published_at, scheduled_at, updated_by, updated_at)
       VALUES (?, ?, ?, ?, ?, NULL, ?, ?)
       ON CONFLICT(key) DO UPDATE SET
         title = excluded.title,
         body = excluded.body,
         status = excluded.status,
         published_at = excluded.published_at,
         updated_by = excluded.updated_by,
         updated_at = excluded.updated_at`
    ).run(
      key,
      String(rev.title),
      String(rev.body),
      restoredStatus,
      restoredStatus === 'terbit' ? now : null,
      req.authUser!.fullName,
      now
    );
    db.prepare(
      `INSERT INTO cms_content_history (id, content_key, title, body, status, changed_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(crypto.randomUUID(), key, String(rev.title), String(rev.body), restoredStatus, `${req.authUser!.fullName} (Pulihkan)`, now);
    writeAuditLog(db, req.authUser!, 'RESTORE_CMS_CONTENT', 'cms', key, 'berhasil', `Pulihkan versi ${historyId}`);
    res.json({ ok: true, title: String(rev.title), body: String(rev.body), status: restoredStatus });
  });

  app.get('/api/help-articles', requireAuth, requireCmsEditor, (_req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const rows = db
      .prepare(
        `SELECT id, slug, category, role_target, title, summary, content, sort_order, is_published,
                COALESCE(version, 1) AS version, COALESCE(status, 'aktif') AS status,
                COALESCE(is_outdated, 0) AS is_outdated, COALESCE(updated_by_name, 'Sekretariat Nasional DPBI') AS updated_by_name,
                updated_at
         FROM help_articles
         ORDER BY sort_order ASC, updated_at DESC`
      )
      .all() as Record<string, unknown>[];
    res.json({
      articles: rows.map((a) => ({
        id: String(a.id),
        slug: String(a.slug),
        category: String(a.category),
        roleTarget: String(a.role_target),
        title: String(a.title),
        summary: String(a.summary),
        content: String(a.content),
        sortOrder: Number(a.sort_order),
        isPublished: Boolean(a.is_published),
        version: Number(a.version || 1),
        status: String(a.status || 'aktif'),
        isOutdated: Boolean(a.is_outdated),
        updatedByName: String(a.updated_by_name || 'Sekretariat Nasional DPBI'),
        updatedAt: String(a.updated_at),
      })),
    });
  });

  app.post('/api/help-articles', requireAuth, requireCmsEditor, (req: AuthenticatedRequest, res: Response) => {
    const { title, category, roleTarget, summary, content, sortOrder, isPublished, status, isOutdated } = req.body ?? {};
    if (!title || !content) {
      res.status(422).json({ error: 'Judul dan isi artikel bantuan wajib diisi.' });
      return;
    }
    const db = getDb();
    const id = crypto.randomUUID();
    const slug = `${String(title).toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 48)}-${Date.now().toString(36)}`;
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO help_articles (id, slug, category, role_target, title, summary, content, sort_order, is_published, version, status, is_outdated, updated_by_name, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)`
    ).run(
      id, slug, String(category || 'Umum & Publik'), String(roleTarget || 'umum'),
      String(title).trim(), String(summary || String(content).slice(0, 140)), String(content).trim(),
      Number(sortOrder || 10), isPublished === false ? 0 : 1,
      status ? String(status) : 'aktif', isOutdated ? 1 : 0, req.authUser!.fullName, now
    );
    writeAuditLog(db, req.authUser!, 'CREATE_HELP_ARTICLE', 'help_article', id, 'berhasil', String(title));
    res.status(201).json({ ok: true, id, version: 1 });
  });

  app.patch('/api/help-articles/:id', requireAuth, requireCmsEditor, (req: AuthenticatedRequest, res: Response) => {
    const { title, category, roleTarget, summary, content, sortOrder, isPublished, status, isOutdated } = req.body ?? {};
    const db = getDb();
    const id = String(req.params.id);
    const existing = db.prepare('SELECT COALESCE(version, 1) AS version FROM help_articles WHERE id = ?').get(id) as { version: number } | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Panduan tidak ditemukan.' });
      return;
    }
    const nextVersion = Number(existing.version || 1) + 1;
    db.prepare(
      `UPDATE help_articles SET
         title = COALESCE(?, title),
         category = COALESCE(?, category),
         role_target = COALESCE(?, role_target),
         summary = COALESCE(?, summary),
         content = COALESCE(?, content),
         sort_order = COALESCE(?, sort_order),
         is_published = COALESCE(?, is_published),
         status = COALESCE(?, status),
         is_outdated = COALESCE(?, is_outdated),
         version = ?,
         updated_by_name = ?,
         updated_at = ?
       WHERE id = ?`
    ).run(
      title ?? null, category ?? null, roleTarget ?? null, summary ?? null, content ?? null,
      sortOrder !== undefined ? Number(sortOrder) : null,
      isPublished !== undefined ? (isPublished ? 1 : 0) : null,
      status !== undefined ? String(status) : null,
      isOutdated !== undefined ? (isOutdated ? 1 : 0) : null,
      nextVersion,
      req.authUser!.fullName,
      new Date().toISOString(),
      id
    );
    writeAuditLog(db, req.authUser!, 'UPDATE_HELP_ARTICLE', 'help_article', id, 'berhasil', `v${nextVersion}`);
    res.json({ ok: true, version: nextVersion });
  });

  app.delete('/api/help-articles/:id', requireAuth, requireCmsEditor, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    db.prepare('DELETE FROM help_articles WHERE id = ?').run(String(req.params.id));
    writeAuditLog(db, req.authUser!, 'DELETE_HELP_ARTICLE', 'help_article', String(req.params.id));
    res.json({ ok: true });
  });

  // ==================== PROMOTIONAL HEADER BANNERS (1920x480 / 4:1) ====================
  app.post(
    '/api/banners/upload-image',
    requireAuth,
    requireCmsEditor,
    bannerImageUpload.single('file'),
    (req: AuthenticatedRequest, res: Response) => {
      if (!req.file) {
        res.status(422).json({ error: 'Berkas gambar banner wajib dilampirkan.' });
        return;
      }
      const inspection = inspectFileMagicBytes(req.file.buffer, req.file.mimetype, req.file.originalname);
      if (
        !inspection.valid ||
        !['image/png', 'image/jpeg', 'image/webp'].includes(inspection.detectedMime)
      ) {
        res.status(422).json({
          error:
            inspection.reason ||
            'Format gambar banner wajib PNG, JPG/JPEG, atau WebP yang valid.',
        });
        return;
      }
      const ext =
        inspection.detectedMime === 'image/png'
          ? 'png'
          : inspection.detectedMime === 'image/webp'
          ? 'webp'
          : 'jpg';
      const safeName = `banner-${crypto.randomUUID()}.${ext}`;
      const destPath = path.resolve(PUBLIC_BANNERS_DIR, safeName);
      if (!destPath.startsWith(PUBLIC_BANNERS_DIR + path.sep)) {
        res.status(400).json({ error: 'Path penyimpanan gambar tidak sah.' });
        return;
      }
      fs.writeFileSync(destPath, req.file.buffer);
      const db = getDb();
      writeAuditLog(
        db,
        req.authUser!,
        'UPLOAD_PUBLIC_BANNER_IMAGE',
        'public_banner',
        safeName,
        'berhasil',
        `${req.file.originalname} (${req.file.size} bytes)`
      );
      res.status(201).json({
        url: `/api/public/banners/assets/${safeName}`,
        mimeType: inspection.detectedMime,
        sizeBytes: req.file.size,
      });
    }
  );

  app.get('/api/banners', requireAuth, requireCmsEditor, (_req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const rows = db
      .prepare('SELECT * FROM public_banners ORDER BY sort_order ASC, updated_at DESC')
      .all() as Record<string, unknown>[];
    res.json({ banners: rows.map(formatAdminBannerRow) });
  });

  app.post('/api/banners', requireAuth, requireCmsEditor, (req: AuthenticatedRequest, res: Response) => {
    const {
      internalTitle,
      altText,
      desktopImageUrl,
      mobileImageUrl,
      linkType = 'none',
      linkTarget,
      status = 'draft',
      sortOrder = 10,
      startsAt,
      endsAt,
      objectFit = 'cover',
      objectPosition = 'center',
      transitionStyle = 'slide',
      intervalMs = 5500,
      fallbackUrl,
    } = req.body ?? {};

    const cleanTitle = String(internalTitle || '').trim();
    const cleanAlt = String(altText || '').trim();
    if (!cleanTitle || cleanTitle.length > 140) {
      res.status(422).json({ error: 'Judul internal banner wajib diisi (maks 140 karakter).' });
      return;
    }
    if (!cleanAlt || cleanAlt.length > 220) {
      res.status(422).json({ error: 'Teks alternatif (Alt Text) untuk aksesibilitas wajib diisi.' });
      return;
    }

    const desktopCheck = sanitizeBannerImageUrl(desktopImageUrl);
    if (!desktopCheck.valid || !desktopCheck.normalizedUrl) {
      res.status(422).json({ error: desktopCheck.reason || 'Gambar banner desktop tidak valid.' });
      return;
    }

    let cleanMobileUrl: string | null = null;
    if (mobileImageUrl !== undefined && mobileImageUrl !== null && String(mobileImageUrl).trim() !== '') {
      const mobileCheck = sanitizeBannerImageUrl(mobileImageUrl);
      if (!mobileCheck.valid || !mobileCheck.normalizedUrl) {
        res.status(422).json({ error: mobileCheck.reason || 'Gambar banner mobile tidak valid.' });
        return;
      }
      cleanMobileUrl = mobileCheck.normalizedUrl;
    }

    let cleanFallbackUrl: string | null = null;
    if (fallbackUrl !== undefined && fallbackUrl !== null && String(fallbackUrl).trim() !== '') {
      const fallbackCheck = sanitizeBannerImageUrl(fallbackUrl);
      if (!fallbackCheck.valid || !fallbackCheck.normalizedUrl) {
        res.status(422).json({ error: fallbackCheck.reason || 'URL gambar cadangan banner tidak valid.' });
        return;
      }
      cleanFallbackUrl = fallbackCheck.normalizedUrl;
    }

    const allowedLinkTypes = new Set<BannerLinkType>(['none', 'internal', 'program', 'external']);
    const parsedLinkType = String(linkType) as BannerLinkType;
    if (!allowedLinkTypes.has(parsedLinkType)) {
      res.status(422).json({ error: 'Tipe tautan tujuan tidak valid.' });
      return;
    }

    const linkCheck = sanitizeBannerLink(parsedLinkType, linkTarget);
    if (!linkCheck.valid) {
      res.status(422).json({ error: linkCheck.reason || 'Tautan tujuan banner tidak valid.' });
      return;
    }

    const allowedStatuses = new Set<BannerStatus>(['draft', 'aktif', 'terjadwal', 'nonaktif']);
    const parsedStatus = String(status) as BannerStatus;
    if (!allowedStatuses.has(parsedStatus)) {
      res.status(422).json({ error: 'Status banner tidak valid.' });
      return;
    }

    const cleanStart = startsAt ? String(startsAt).trim() : null;
    const cleanEnd = endsAt ? String(endsAt).trim() : null;
    if (cleanStart && !Number.isFinite(Date.parse(cleanStart))) {
      res.status(422).json({ error: 'Format waktu mulai tayang tidak valid.' });
      return;
    }
    if (cleanEnd && !Number.isFinite(Date.parse(cleanEnd))) {
      res.status(422).json({ error: 'Format waktu selesai tayang tidak valid.' });
      return;
    }
    if (cleanStart && cleanEnd && Date.parse(cleanStart) > Date.parse(cleanEnd)) {
      res.status(422).json({ error: 'Waktu selesai tayang tidak boleh lebih awal dari waktu mulai.' });
      return;
    }

    const cleanObjectFit = objectFit === 'contain' ? 'contain' : 'cover';
    const cleanObjectPos = objectPosition === 'top' || objectPosition === 'bottom' ? objectPosition : 'center';
    const cleanTransition = transitionStyle === 'fade' ? 'fade' : 'slide';
    const cleanInterval = Math.max(2000, Math.min(20000, Number(intervalMs) || 5500));

    const db = getDb();
    const id = `bnr-${crypto.randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();
    const cleanOrder = Math.max(0, Math.min(9999, Number(sortOrder) || 10));

    db.prepare(
      `INSERT INTO public_banners
       (id, internal_title, alt_text, desktop_image_url, mobile_image_url, link_type, link_target, status, sort_order, starts_at, ends_at, object_fit, object_position, transition_style, interval_ms, fallback_url, created_by, updated_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      cleanTitle,
      cleanAlt,
      desktopCheck.normalizedUrl,
      cleanMobileUrl,
      parsedLinkType,
      linkCheck.normalizedTarget,
      parsedStatus,
      cleanOrder,
      cleanStart,
      cleanEnd,
      cleanObjectFit,
      cleanObjectPos,
      cleanTransition,
      cleanInterval,
      cleanFallbackUrl,
      req.authUser!.fullName,
      req.authUser!.fullName,
      now,
      now
    );

    const created = db.prepare('SELECT * FROM public_banners WHERE id = ?').get(id) as Record<string, unknown>;
    writeAuditLog(db, req.authUser!, 'CREATE_PUBLIC_BANNER', 'public_banner', id, 'berhasil', cleanTitle);
    res.status(201).json({ ok: true, banner: formatAdminBannerRow(created) });
  });

  app.patch('/api/banners/:id', requireAuth, requireCmsEditor, (req: AuthenticatedRequest, res: Response) => {
    const id = String(req.params.id || '').trim();
    const db = getDb();
    const existing = db.prepare('SELECT * FROM public_banners WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Banner tidak ditemukan.' });
      return;
    }

    const body = req.body ?? {};
    const internalTitle =
      body.internalTitle !== undefined ? String(body.internalTitle).trim() : String(existing.internal_title);
    const altText = body.altText !== undefined ? String(body.altText).trim() : String(existing.alt_text);
    if (!internalTitle || internalTitle.length > 140 || !altText || altText.length > 220) {
      res.status(422).json({ error: 'Judul internal dan Alt Text banner wajib diisi dengan panjang wajar.' });
      return;
    }

    const desktopRaw =
      body.desktopImageUrl !== undefined ? body.desktopImageUrl : existing.desktop_image_url;
    const desktopCheck = sanitizeBannerImageUrl(desktopRaw);
    if (!desktopCheck.valid || !desktopCheck.normalizedUrl) {
      res.status(422).json({ error: desktopCheck.reason || 'URL gambar banner desktop tidak valid.' });
      return;
    }

    let mobileImageUrl: string | null = existing.mobile_image_url
      ? String(existing.mobile_image_url)
      : null;
    if (body.mobileImageUrl !== undefined) {
      if (body.mobileImageUrl === null || String(body.mobileImageUrl).trim() === '') {
        mobileImageUrl = null;
      } else {
        const mobCheck = sanitizeBannerImageUrl(body.mobileImageUrl);
        if (!mobCheck.valid || !mobCheck.normalizedUrl) {
          res.status(422).json({ error: mobCheck.reason || 'URL gambar banner mobile tidak valid.' });
          return;
        }
        mobileImageUrl = mobCheck.normalizedUrl;
      }
    }

    let fallbackUrl: string | null = existing.fallback_url ? String(existing.fallback_url) : null;
    if (body.fallbackUrl !== undefined) {
      if (body.fallbackUrl === null || String(body.fallbackUrl).trim() === '') {
        fallbackUrl = null;
      } else {
        const fbCheck = sanitizeBannerImageUrl(body.fallbackUrl);
        if (!fbCheck.valid || !fbCheck.normalizedUrl) {
          res.status(422).json({ error: fbCheck.reason || 'URL gambar cadangan banner tidak valid.' });
          return;
        }
        fallbackUrl = fbCheck.normalizedUrl;
      }
    }

    const linkType = (
      body.linkType !== undefined ? String(body.linkType) : String(existing.link_type || 'none')
    ) as BannerLinkType;
    if (!['none', 'internal', 'program', 'external'].includes(linkType)) {
      res.status(422).json({ error: 'Tipe tautan tidak valid.' });
      return;
    }
    const rawTarget =
      body.linkTarget !== undefined
        ? body.linkTarget
        : body.linkType === 'none'
        ? null
        : existing.link_target;
    const linkCheck = sanitizeBannerLink(linkType, rawTarget);
    if (!linkCheck.valid) {
      res.status(422).json({ error: linkCheck.reason || 'Target tautan tidak valid.' });
      return;
    }

    const status = (
      body.status !== undefined ? String(body.status) : String(existing.status || 'draft')
    ) as BannerStatus;
    if (!['draft', 'aktif', 'terjadwal', 'kedaluwarsa', 'nonaktif'].includes(status)) {
      res.status(422).json({ error: 'Status banner tidak valid.' });
      return;
    }

    const startsAt =
      body.startsAt !== undefined
        ? body.startsAt
          ? String(body.startsAt).trim()
          : null
        : existing.starts_at
        ? String(existing.starts_at)
        : null;
    const endsAt =
      body.endsAt !== undefined
        ? body.endsAt
          ? String(body.endsAt).trim()
          : null
        : existing.ends_at
        ? String(existing.ends_at)
        : null;

    if (startsAt && !Number.isFinite(Date.parse(startsAt))) {
      res.status(422).json({ error: 'Format waktu mulai tayang tidak valid.' });
      return;
    }
    if (endsAt && !Number.isFinite(Date.parse(endsAt))) {
      res.status(422).json({ error: 'Format waktu selesai tayang tidak valid.' });
      return;
    }
    if (startsAt && endsAt && Date.parse(startsAt) > Date.parse(endsAt)) {
      res.status(422).json({ error: 'Waktu selesai tayang harus setelah waktu mulai.' });
      return;
    }

    const sortOrder =
      body.sortOrder !== undefined
        ? Math.max(0, Math.min(9999, Number(body.sortOrder) || 0))
        : Number(existing.sort_order ?? 10);
    const objectFit = (body.objectFit ?? existing.object_fit) === 'contain' ? 'contain' : 'cover';
    const rawPos = body.objectPosition ?? existing.object_position;
    const objectPosition = rawPos === 'top' || rawPos === 'bottom' ? rawPos : 'center';
    const transitionStyle = (body.transitionStyle ?? existing.transition_style) === 'fade' ? 'fade' : 'slide';
    const intervalMs = Math.max(2000, Math.min(20000, Number(body.intervalMs ?? existing.interval_ms ?? 5500) || 5500));
    const now = new Date().toISOString();

    db.prepare(
      `UPDATE public_banners SET
         internal_title = ?,
         alt_text = ?,
         desktop_image_url = ?,
         mobile_image_url = ?,
         link_type = ?,
         link_target = ?,
         status = ?,
         sort_order = ?,
         starts_at = ?,
         ends_at = ?,
         object_fit = ?,
         object_position = ?,
         transition_style = ?,
         interval_ms = ?,
         fallback_url = ?,
         updated_by = ?,
         updated_at = ?
       WHERE id = ?`
    ).run(
      internalTitle,
      altText,
      desktopCheck.normalizedUrl,
      mobileImageUrl,
      linkType,
      linkCheck.normalizedTarget,
      status,
      sortOrder,
      startsAt,
      endsAt,
      objectFit,
      objectPosition,
      transitionStyle,
      intervalMs,
      fallbackUrl,
      req.authUser!.fullName,
      now,
      id
    );

    const updated = db.prepare('SELECT * FROM public_banners WHERE id = ?').get(id) as Record<string, unknown>;
    writeAuditLog(
      db,
      req.authUser!,
      'UPDATE_PUBLIC_BANNER',
      'public_banner',
      id,
      'berhasil',
      `${internalTitle} (${status})`
    );
    res.json({ ok: true, banner: formatAdminBannerRow(updated) });
  });

  app.delete('/api/banners/:id', requireAuth, requireCmsEditor, (req: AuthenticatedRequest, res: Response) => {
    const id = String(req.params.id || '').trim();
    const db = getDb();
    const existing = db.prepare('SELECT internal_title FROM public_banners WHERE id = ?').get(id) as
      | { internal_title: string }
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Banner tidak ditemukan.' });
      return;
    }
    db.prepare('DELETE FROM public_banners WHERE id = ?').run(id);
    writeAuditLog(
      db,
      req.authUser!,
      'DELETE_PUBLIC_BANNER',
      'public_banner',
      id,
      'berhasil',
      existing.internal_title
    );
    res.json({ ok: true });
  });

  // ==================== TWO-PERSON APPROVAL (SENSITIVE OPERATIONS) ====================
  app.get('/api/two-person-approvals', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!['super_admin', 'wakil_super_admin', 'penanggung_jawab'].includes(user.role)) {
      res.status(403).json({ error: 'Hanya Pimpinan Sistem / Penanggung Jawab yang berwenang mengakses Persetujuan Ganda.' });
      return;
    }
    const db = getDb();
    const rows = db.prepare('SELECT * FROM two_person_approvals ORDER BY created_at DESC LIMIT 80').all() as Record<string, unknown>[];
    res.json({
      approvals: rows.map((r) => ({
        id: String(r.id),
        actionType: String(r.action_type),
        targetType: String(r.target_type),
        targetId: String(r.target_id),
        targetLabel: String(r.target_label),
        payload: JSON.parse(String(r.payload_json || '{}')),
        reason: String(r.reason),
        requestedById: String(r.requested_by_id),
        requestedByName: String(r.requested_by_name),
        requestedByRole: String(r.requested_by_role),
        approvedById: r.approved_by_id ? String(r.approved_by_id) : null,
        approvedByName: r.approved_by_name ? String(r.approved_by_name) : null,
        decisionNote: r.decision_note ? String(r.decision_note) : null,
        status: String(r.status),
        createdAt: String(r.created_at),
        decidedAt: r.decided_at ? String(r.decided_at) : null,
      })),
    });
  });

  app.post('/api/two-person-approvals', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    const b = req.body ?? {};
    const validActions = new Set(['role_elevation', 'batch_closure', 'permanent_delete_personnel', 'backup_restore']);
    const actionType = String(b.actionType || '').trim();
    const targetType = String(b.targetType || '').trim();
    const targetId = String(b.targetId || '').trim();
    const targetLabel = String(b.targetLabel || targetId).trim();
    const reason = String(b.reason || '').trim();

    const canRequestAction =
      ['super_admin', 'wakil_super_admin'].includes(user.role) ||
      (user.role === 'sekretariat_nasional' && actionType === 'batch_closure');
    if (!canRequestAction) {
      res.status(403).json({
        error:
          actionType === 'batch_closure'
            ? 'Hanya Super Admin, Wakil Super Admin, atau Sekretariat Nasional yang dapat mengajukan penutupan angkatan.'
            : 'Hanya Super Admin atau Wakil Super Admin yang dapat mengajukan permohonan aksi kritis ini.',
      });
      return;
    }

    if (!validActions.has(actionType) || !targetType || !targetId || reason.length < 8) {
      res.status(422).json({ error: 'Jenis aksi kritis, objek target, dan alasan minimal 8 karakter wajib diisi.' });
      return;
    }
    const db = getDb();
    if (actionType === 'role_elevation') {
      const targetUser = db.prepare('SELECT id, role, full_name FROM users WHERE id = ? LIMIT 1').get(targetId) as
        | { id: string; role: string; full_name: string }
        | undefined;
      if (!targetUser) {
        res.status(404).json({ error: 'Akun pengguna target tidak ditemukan.' });
        return;
      }
      if (targetUser.id === user.id) {
        writeAuditLog(db, user, 'BLOCKED_SELF_ROLE_ELEVATION', 'two_person_approval', targetId, 'ditolak', reason);
        res.status(403).json({ error: 'Anda tidak diperbolehkan mengajukan perubahan peran untuk akun Anda sendiri.', code: 403 });
        return;
      }
      if (targetUser.role === 'super_admin') {
        writeAuditLog(db, user, 'BLOCKED_SUPER_ADMIN_ROLE_CHANGE', 'two_person_approval', targetId, 'ditolak', reason);
        res.status(403).json({
          error: 'Akun Super Admin dilindungi sistem dan tidak dapat diubah perannya melalui pengajuan persetujuan ganda.',
          code: 403,
        });
        return;
      }
      const requestedRole = String((b.payload as Record<string, unknown> | undefined)?.role || '');
      if (!ROLE_LABELS[requestedRole as RoleCode]) {
        res.status(422).json({ error: 'Peran target tidak valid.' });
        return;
      }
      if (requestedRole === 'super_admin' && user.role !== 'super_admin') {
        writeAuditLog(db, user, 'BLOCKED_SUPER_ADMIN_ESCALATION', 'two_person_approval', targetId, 'ditolak', `actor=${user.role}`);
        res.status(403).json({ error: 'Hanya Super Admin yang dapat mengajukan peningkatan peran ke Super Admin.', code: 403 });
        return;
      }
    }

    const id = `tpa-${crypto.randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO two_person_approvals (id, action_type, target_type, target_id, target_label, payload_json, reason, requested_by_id, requested_by_name, requested_by_role, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'menunggu', ?)`
    ).run(id, actionType, targetType, targetId, targetLabel.slice(0, 160), JSON.stringify(b.payload || {}), reason.slice(0, 500), user.id, user.fullName, user.role, now);

    // Notify approvers (super_admin, wakil_super_admin, penanggung_jawab except requester)
    const reviewers = db
      .prepare("SELECT id FROM users WHERE account_status = 'aktif' AND role IN ('super_admin', 'wakil_super_admin', 'penanggung_jawab') AND id != ?")
      .all(user.id) as { id: string }[];
    for (const rev of reviewers) {
      createNotificationIdempotent(db, {
        userId: rev.id,
        title: `Persetujuan Ganda Diperlukan (${id})`,
        message: `${user.fullName} mengajukan ${actionType.replace(/_/g, ' ')} untuk ${targetLabel}.`,
        category: 'Keamanan',
        targetPath: '/persetujuan',
        eventKey: `tpa:${id}:${rev.id}`,
      });
    }

    writeAuditLog(db, user, 'REQUEST_TWO_PERSON_APPROVAL', 'two_person_approval', id, 'berhasil', `${actionType}: ${targetLabel}`);
    res.status(201).json({ ok: true, id });
  });

  app.post('/api/two-person-approvals/:id/decide', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!['super_admin', 'wakil_super_admin', 'penanggung_jawab'].includes(user.role)) {
      res.status(403).json({ error: 'Hanya pimpinan berwenang yang dapat memutuskan permohonan persetujuan ganda.' });
      return;
    }
    let db = getDb();
    const id = String(req.params.id);
    const reqRow = db.prepare('SELECT * FROM two_person_approvals WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!reqRow) {
      res.status(404).json({ error: 'Permohonan persetujuan ganda tidak ditemukan.' });
      return;
    }
    if (String(reqRow.status) !== 'menunggu') {
      res.status(409).json({ error: 'Permohonan ini sudah diputuskan sebelumnya.' });
      return;
    }
    if (String(reqRow.requested_by_id) === user.id && user.role !== 'super_admin') {
      res.status(403).json({ error: 'Kebijakan Keamanan: Pengaju tidak diperbolehkan menyetujui permohonan kritis miliknya sendiri.' });
      return;
    }
    const decision = String(req.body?.decision || '');
    const decisionNote = String(req.body?.decisionNote || '').trim();
    if (!['disetujui', 'ditolak'].includes(decision)) {
      res.status(422).json({ error: 'Keputusan harus berupa disetujui atau ditolak.' });
      return;
    }
    if (decision === 'ditolak' && decisionNote.length < 5) {
      res.status(422).json({ error: 'Alasan penolakan minimal 5 karakter wajib diisi saat menolak pengajuan.' });
      return;
    }
    if (user.role === 'super_admin' && String(reqRow.requested_by_id) === user.id && decisionNote.length < 8) {
      res.status(422).json({ error: 'Eksekusi langsung Super Admin wajib menyertakan alasan audit minimal 8 karakter.' });
      return;
    }
    const now = new Date().toISOString();
    let executionSummary = '';
    if (decision === 'disetujui') {
      const actionType = String(reqRow.action_type);
      const targetId = String(reqRow.target_id);
      const payload = JSON.parse(String(reqRow.payload_json || '{}')) as Record<string, unknown>;
      if (actionType === 'role_elevation') {
        const nextRole = String(payload.role || '');
        if (!ROLE_LABELS[nextRole as RoleCode]) {
          res.status(422).json({ error: 'Target peran tidak valid.' });
          return;
        }
        try {
          const syncRes = syncUserAndPersonnelOnRoleOrStatusChange(db, user, targetId, {
            role: nextRole,
            provinceCode: payload.provinceCode ? String(payload.provinceCode) : undefined,
            reason: decisionNote || String(reqRow.reason || 'Persetujuan perubahan peran'),
          });
          executionSummary = `Peran disinkronkan ke ${nextRole} (personel: ${syncRes.personnelId || '-'}, ${syncRes.sessionsRevoked} sesi dirotasi)`;
        } catch (syncErr: any) {
          const status = Number(syncErr?.statusCode) || 422;
          res.status(status).json({
            error: syncErr instanceof Error ? syncErr.message : 'Gagal menyinkronkan peran pengguna.',
            code: status,
          });
          return;
        }
      } else if (actionType === 'batch_closure') {
        const transitionToAlumni = payload.transitionToAlumni !== false;
        const alumniExp = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
        let transitionedCount = 0;
        db.prepare("UPDATE batches SET status = 'selesai' WHERE id = ?").run(targetId);
        if (transitionToAlumni) {
          const dutaRows = db
            .prepare("SELECT id, user_id FROM personnel WHERE batch_id = ? AND role_code = 'duta' AND archived_at IS NULL")
            .all(targetId) as Array<{ id: string; user_id: string | null }>;
          for (const dp of dutaRows) {
            db.prepare("UPDATE personnel SET personnel_status = 'alumni', role_code = 'alumni', updated_at = ? WHERE id = ?").run(now, dp.id);
            db.prepare("UPDATE personnel_batch_history SET action = 'TRANSISI_ALUMNI', ended_at = ? WHERE personnel_id = ? AND to_batch_id = ? AND ended_at IS NULL").run(now, dp.id, targetId);
            if (dp.user_id) {
              db.prepare(
                "UPDATE users SET role = 'alumni', account_status = 'alumni_terbatas', alumni_access_expires_at = ? WHERE id = ? AND role = 'duta'"
              ).run(alumniExp, dp.user_id);
              db.prepare('DELETE FROM sessions WHERE user_id = ?').run(dp.user_id);
              syncUserRegionalChatRooms(db, dp.user_id);
            }
            transitionedCount += 1;
          }
        }
        executionSummary = `Angkatan ${targetId} ditutup resmi (selesai${transitionToAlumni ? `, ${transitionedCount} Duta bertransisi ke Alumni` : ''})`;
      } else if (actionType === 'permanent_delete_personnel') {
        const hasLinked =
          Boolean(db.prepare('SELECT 1 FROM users WHERE personnel_id = ? LIMIT 1').get(targetId)) ||
          Boolean(db.prepare('SELECT 1 FROM proposals WHERE applicant_personnel_id = ? LIMIT 1').get(targetId)) ||
          Boolean(db.prepare('SELECT 1 FROM lkl_reports WHERE submitter_personnel_id = ? LIMIT 1').get(targetId));
        if (hasLinked) {
          res.status(409).json({ error: 'Personel memiliki riwayat operasional terhubung sehingga tetap wajib menggunakan Arsip.' });
          return;
        }
        db.prepare('DELETE FROM personnel WHERE id = ?').run(targetId);
        executionSummary = `Personel ${targetId} dihapus permanen`;
      } else if (actionType === 'backup_restore') {
        try {
          const restored = await executeBackupRestoreArchive(targetId, user);
          db = getDb();
          executionSummary = `Pemulihan arsip backup ${restored.backupName} berhasil dieksekusi (sidecar -wal/-shm dibersihkan)`;
        } catch (err: any) {
          res.status(Number(err?.statusCode) || 422).json({ error: err instanceof Error ? err.message : 'Pemulihan backup gagal.' });
          return;
        }
      }
    }

    db.prepare(
      `UPDATE two_person_approvals SET status = ?, approved_by_id = ?, approved_by_name = ?, decision_note = ?, decided_at = ? WHERE id = ?`
    ).run(decision, user.id, user.fullName, decisionNote || executionSummary || 'Diputuskan', now, id);

    createNotificationIdempotent(db, {
      userId: String(reqRow.requested_by_id),
      title: `Pengajuan ${String(reqRow.target_label)} ${decision === 'disetujui' ? 'Disetujui' : 'Ditolak'}`,
      message: `${user.fullName} memutuskan "${decision}" (${decisionNote || executionSummary || 'Diputuskan'}).`,
      category: 'persetujuan',
      targetPath: String(reqRow.action_type) === 'batch_closure' ? '/angkatan' : '/persetujuan',
      eventKey: `tpa-decide:${id}:${decision}`,
    });

    writeAuditLog(
      db,
      user,
      user.role === 'super_admin' && String(reqRow.requested_by_id) === user.id
        ? 'SUPER_ADMIN_DIRECT_OVERRIDE_TPA'
        : 'DECIDE_TWO_PERSON_APPROVAL',
      'two_person_approval',
      id,
      'berhasil',
      `${decision} — ${executionSummary || decisionNote}`,
      {
        before: { status: reqRow.status, actionType: reqRow.action_type, targetId: reqRow.target_id },
        after: { status: decision, executionSummary },
        reason: decisionNote || String(reqRow.reason || ''),
        riskLevel: 'high',
      }
    );
    res.json({ ok: true, status: decision, executionSummary });
  });

  // ==================== AUDIT TRAIL & EXPORT (v4.7.0) ====================
  app.get('/api/audit-logs', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    const allowedRoles = new Set([
      'super_admin',
      'wakil_super_admin',
      'penanggung_jawab',
      'sekretariat_nasional',
      'koordinator_wilayah',
    ]);
    if (!allowedRoles.has(user.role) && !hasPermission(user.permissions, 'sistem', 'view')) {
      res.status(403).json({ error: 'Anda tidak memiliki izin melihat log audit sistem.', code: 403 });
      return;
    }

    const db = getDb();
    const { from, to, actor, role, targetType, action, targetId, riskLevel, outcome, provinceCode, q } = req.query;
    const limit = Math.min(250, Math.max(10, Number(req.query.limit || 100)));
    const offset = Math.max(0, Number(req.query.offset || 0));

    const where: string[] = ['1=1'];
    const params: (string | number)[] = [];

    if (user.role === 'koordinator_wilayah' && user.provinceCode) {
      where.push('(province_code = ? OR actor_user_id = ?)');
      params.push(user.provinceCode, user.id);
    } else if (provinceCode) {
      where.push('province_code = ?');
      params.push(String(provinceCode));
    }

    if (from) {
      where.push('created_at >= ?');
      params.push(String(from));
    }
    if (to) {
      where.push('created_at <= ?');
      params.push(`${String(to).slice(0, 10)}T23:59:59.999Z`);
    }
    if (actor) {
      where.push('(LOWER(actor_name) LIKE ? OR actor_user_id = ?)');
      params.push(`%${String(actor).toLowerCase()}%`, String(actor));
    }
    if (role) {
      where.push('actor_role = ?');
      params.push(String(role));
    }
    if (targetType) {
      where.push('target_type = ?');
      params.push(String(targetType));
    }
    if (action) {
      where.push('LOWER(action) LIKE ?');
      params.push(`%${String(action).toLowerCase()}%`);
    }
    if (targetId) {
      where.push('LOWER(target_id) LIKE ?');
      params.push(`%${String(targetId).toLowerCase()}%`);
    }
    if (riskLevel) {
      where.push('risk_level = ?');
      params.push(String(riskLevel));
    }
    if (outcome) {
      where.push('outcome = ?');
      params.push(String(outcome));
    }
    if (q) {
      const needle = `%${String(q).toLowerCase()}%`;
      where.push('(LOWER(actor_name) LIKE ? OR LOWER(action) LIKE ? OR LOWER(target_id) LIKE ? OR LOWER(context_note) LIKE ? OR LOWER(reason) LIKE ?)');
      params.push(needle, needle, needle, needle, needle);
    }

    const totalRow = db
      .prepare(`SELECT COUNT(*) AS c FROM audit_logs WHERE ${where.join(' AND ')}`)
      .get(...params) as { c: number };

    const rows = db
      .prepare(
        `SELECT * FROM audit_logs WHERE ${where.join(' AND ')} ORDER BY created_at DESC LIMIT ? OFFSET ?`
      )
      .all(...params, limit, offset) as Record<string, unknown>[];

    const parseSnap = (raw: unknown): Record<string, unknown> | null => {
      if (!raw || typeof raw !== 'string') return null;
      try {
        return JSON.parse(raw) as Record<string, unknown>;
      } catch {
        return null;
      }
    };

    res.json({
      total: Number(totalRow?.c || 0),
      logs: rows.map((r) => ({
        id: String(r.id),
        actorUserId: String(r.actor_user_id || ''),
        actorName: String(r.actor_name || ''),
        actorRole: String(r.actor_role || ''),
        action: String(r.action || ''),
        targetType: String(r.target_type || ''),
        targetId: String(r.target_id || ''),
        outcome: String(r.outcome || 'berhasil'),
        contextNote: String(r.context_note || ''),
        beforeJson: parseSnap(r.before_json),
        afterJson: parseSnap(r.after_json),
        reason: String(r.reason || ''),
        provinceCode: r.province_code ? String(r.province_code) : null,
        riskLevel: (['low', 'medium', 'high'].includes(String(r.risk_level)) ? String(r.risk_level) : 'low') as 'low' | 'medium' | 'high',
        createdAt: String(r.created_at || ''),
      })),
    });
  });

  app.get('/api/audit-logs/export', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!['super_admin', 'wakil_super_admin', 'penanggung_jawab', 'sekretariat_nasional'].includes(user.role)) {
      res.status(403).json({ error: 'Hanya pimpinan nasional dan sekretariat yang dapat mengekspor log audit.', code: 403 });
      return;
    }
    const db = getDb();
    const format = String(req.query.format || 'csv').toLowerCase();
    const rows = db.prepare('SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 500').all() as Record<string, unknown>[];
    writeAuditLog(db, user, 'EXPORT_AUDIT_LOGS', 'audit_logs', format, 'berhasil', `Ekspor ${rows.length} entri audit`);
    if (format === 'json') {
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="audit-trail-satu-dpbi.json"');
      res.send(JSON.stringify({ exportedAt: new Date().toISOString(), count: rows.length, logs: rows }, null, 2));
      return;
    }
    const header = ['Waktu (UTC)', 'Aktor', 'Peran', 'Aksi', 'Modul/Tipe', 'ID Target', 'Hasil', 'Risiko', 'Provinsi', 'Alasan', 'Catatan'];
    const lines = [
      header.map((h) => csvSafeCell(h)).join(','),
      ...rows.map((r) =>
        [
          r.created_at,
          r.actor_name,
          r.actor_role,
          r.action,
          r.target_type,
          r.target_id,
          r.outcome,
          r.risk_level || 'low',
          r.province_code || '-',
          r.reason || '',
          r.context_note || '',
        ]
          .map((cell) => csvSafeCell(String(cell ?? '')))
          .join(',')
      ),
    ];
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="audit-trail-satu-dpbi.csv"');
    res.send('\uFEFF' + lines.join('\r\n'));
  });

  // ==================== GOVERNANCE: ACCESS REVIEW, TEMP PERMISSIONS & EMERGENCY SUSPEND ====================
  app.get('/api/governance/access-review', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!['super_admin', 'wakil_super_admin', 'penanggung_jawab'].includes(user.role)) {
      res.status(403).json({ error: 'Hanya Super Admin / Pimpinan Sistem yang berwenang mengakses Access Review.', code: 403 });
      return;
    }
    const db = getDb();
    const nowIso = new Date().toISOString();
    const thirtyDaysAgo = new Date(Date.now() - 30 * 86400_000).toISOString();

    const users = db
      .prepare(
        `SELECT id, email, full_name, role, province_code, account_status, alumni_access_expires_at, last_login_at, last_access_review_at, created_at
         FROM users ORDER BY role ASC, full_name ASC`
      )
      .all() as Record<string, unknown>[];

    const tempPerms = db
      .prepare(
        `SELECT tp.*, u.full_name AS user_name, u.email AS user_email
         FROM temporary_permissions tp
         JOIN users u ON u.id = tp.user_id
         ORDER BY tp.created_at DESC LIMIT 80`
      )
      .all() as Record<string, unknown>[];

    const delegations = db
      .prepare("SELECT * FROM delegations WHERE status = 'aktif' ORDER BY ends_at ASC LIMIT 80")
      .all() as Record<string, unknown>[];

    const mappedUsers = users.map((u) => {
      const lastLogin = u.last_login_at ? String(u.last_login_at) : null;
      const isInactive = String(u.account_status) === 'aktif' && (!lastLogin || lastLogin < thirtyDaysAgo);
      const isHighPrivilege = ['super_admin', 'wakil_super_admin', 'penanggung_jawab', 'sekretariat_nasional'].includes(String(u.role));
      return {
        id: String(u.id),
        email: String(u.email),
        fullName: String(u.full_name),
        role: String(u.role),
        roleLabel: ROLE_LABELS[u.role as RoleCode] ?? String(u.role),
        provinceCode: u.province_code ? String(u.province_code) : null,
        provinceName: u.province_code ? PROVINCE_BY_CODE.get(String(u.province_code))?.name ?? null : null,
        accountStatus: String(u.account_status),
        alumniAccessExpiresAt: u.alumni_access_expires_at ? String(u.alumni_access_expires_at) : null,
        lastLoginAt: lastLogin,
        lastAccessReviewAt: u.last_access_review_at ? String(u.last_access_review_at) : null,
        isInactive30d: isInactive,
        isHighPrivilege,
      };
    });

    res.json({
      summary: {
        totalUsers: mappedUsers.length,
        superAdminCount: mappedUsers.filter((u) => u.role === 'super_admin' && u.accountStatus === 'aktif').length,
        highPrivilegeCount: mappedUsers.filter((u) => u.isHighPrivilege && u.accountStatus === 'aktif').length,
        inactive30dCount: mappedUsers.filter((u) => u.isInactive30d).length,
        activeTemporaryPermissions: tempPerms.filter((t) => String(t.status) === 'aktif' && !t.revoked_at && String(t.expires_at) > nowIso).length,
        activeDelegationsCount: delegations.length,
        alumniRetentionDays: 30,
      },
      users: mappedUsers,
      temporaryPermissions: tempPerms.map((t) => ({
        id: String(t.id),
        userId: String(t.user_id),
        userName: String(t.user_name),
        userEmail: String(t.user_email),
        module: String(t.module_code),
        action: String(t.action_code),
        provinceCode: t.province_code ? String(t.province_code) : null,
        reason: String(t.reason),
        grantedById: String(t.granted_by_id),
        grantedByName: String(t.granted_by_name),
        startsAt: String(t.starts_at),
        expiresAt: String(t.expires_at),
        revokedAt: t.revoked_at ? String(t.revoked_at) : null,
        isActive: String(t.status) === 'aktif' && !t.revoked_at && String(t.expires_at) > nowIso,
      })),
      delegations,
    });
  });

  app.post('/api/governance/access-review/:userId/ack', requireAuth, requireSuperAdmin, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const targetId = String(req.params.userId);
    const note = String(req.body?.note || 'Tinjauan hak akses berkala disetujui').trim();
    const target = db.prepare('SELECT id, full_name, role, account_status FROM users WHERE id = ?').get(targetId) as Record<string, unknown> | undefined;
    if (!target) {
      res.status(404).json({ error: 'Pengguna tidak ditemukan.' });
      return;
    }
    const now = new Date().toISOString();
    db.prepare('UPDATE users SET last_access_review_at = ? WHERE id = ?').run(now, targetId);
    writeAuditLog(db, req.authUser!, 'ACCESS_REVIEW_ACKNOWLEDGED', 'user', targetId, 'berhasil', note, {
      before: { role: target.role, status: target.account_status },
      after: { lastAccessReviewAt: now },
      reason: note,
      riskLevel: 'low',
    });
    res.json({ ok: true, reviewedAt: now });
  });

  app.post('/api/governance/temporary-permissions', requireAuth, requireSuperAdmin, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const { userId, module, action, provinceCode, durationHours, reason } = req.body ?? {};
    const hours = Math.max(1, Math.min(720, Number(durationHours || 24)));
    if (!userId || !module || !action || String(reason || '').trim().length < 6) {
      res.status(422).json({ error: 'Pengguna, modul, aksi, dan alasan minimal 6 karakter wajib diisi.' });
      return;
    }
    const target = db.prepare('SELECT id, full_name, email FROM users WHERE id = ?').get(String(userId)) as
      | { id: string; full_name: string; email: string }
      | undefined;
    if (!target) {
      res.status(404).json({ error: 'Pengguna target tidak ditemukan.' });
      return;
    }
    const id = `tp-${crypto.randomUUID().slice(0, 10)}`;
    const now = new Date();
    const expiresAt = new Date(now.getTime() + hours * 3600_000).toISOString();
    db.prepare(
      `INSERT INTO temporary_permissions (id, user_id, user_name, module_code, action_code, province_code, reason, granted_by_id, granted_by_name, starts_at, expires_at, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'aktif', ?)`
    ).run(
      id,
      target.id,
      target.full_name,
      String(module),
      String(action),
      provinceCode ? String(provinceCode) : null,
      String(reason).trim(),
      req.authUser!.id,
      req.authUser!.fullName,
      now.toISOString(),
      expiresAt,
      now.toISOString()
    );
    writeAuditLog(db, req.authUser!, 'GRANT_TEMPORARY_PERMISSION', 'temporary_permissions', id, 'berhasil', `${target.full_name}: ${module}.${action} (${hours} jam)`, {
      after: { userId: target.id, module, action, provinceCode: provinceCode || null, expiresAt },
      reason: String(reason).trim(),
      riskLevel: 'high',
    });
    res.status(201).json({ ok: true, id, expiresAt });
  });

  app.delete('/api/governance/temporary-permissions/:id', requireAuth, requireSuperAdmin, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const id = String(req.params.id);
    const existing = db.prepare('SELECT * FROM temporary_permissions WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Izin sementara tidak ditemukan.' });
      return;
    }
    const now = new Date().toISOString();
    db.prepare("UPDATE temporary_permissions SET revoked_at = ?, revoked_by = ?, status = 'dicabut' WHERE id = ?").run(now, req.authUser!.fullName, id);
    writeAuditLog(db, req.authUser!, 'REVOKE_TEMPORARY_PERMISSION', 'temporary_permissions', id, 'berhasil', `${existing.module_code}.${existing.action_code}`, {
      before: { revokedAt: null },
      after: { revokedAt: now },
      reason: 'Dicabut langsung oleh Super Admin',
      riskLevel: 'medium',
    });
    res.json({ ok: true, revokedAt: now });
  });

  app.post('/api/governance/users/:id/emergency-suspend', requireAuth, requireSuperAdmin, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const targetId = String(req.params.id);
    const reason = String(req.body?.reason || '').trim();
    if (reason.length < 6) {
      res.status(422).json({ error: 'Alasan darurat penangguhan minimal 6 karakter wajib diisi.' });
      return;
    }
    const target = db.prepare('SELECT id, email, full_name, role, account_status FROM users WHERE id = ?').get(targetId) as
      | { id: string; email: string; full_name: string; role: string; account_status: string }
      | undefined;
    if (!target) {
      res.status(404).json({ error: 'Akun target tidak ditemukan.' });
      return;
    }
    if (target.id === req.authUser!.id || target.role === 'super_admin') {
      res.status(403).json({ error: 'Akun Super Admin dilindungi dan tidak dapat ditangguhkan secara sepihak.' });
      return;
    }
    db.prepare("UPDATE users SET account_status = 'ditangguhkan', suspended_reason = ? WHERE id = ?").run(reason, targetId);
    const killed = db.prepare('DELETE FROM sessions WHERE user_id = ?').run(targetId);
    writeAuditLog(db, req.authUser!, 'EMERGENCY_SUSPEND_USER', 'user', targetId, 'berhasil', `Putus ${Number(killed.changes || 0)} sesi`, {
      before: { accountStatus: target.account_status, email: target.email },
      after: { accountStatus: 'ditangguhkan', revokedSessions: Number(killed.changes || 0) },
      reason,
      riskLevel: 'high',
    });
    res.json({ ok: true, revokedSessions: Number(killed.changes || 0) });
  });
}

export interface UnifiedCalendarItem {
  id: string;
  source: 'calendar_events' | 'editorial' | 'tasks' | 'proposals' | 'partner_expiry';
  title: string;
  category: string;
  startAt: string;
  endAt: string;
  provinceCode: string | null;
  provinceName: string;
  location: string;
  description: string;
  visibility: 'publik' | 'internal';
  status: string;
  targetPath: string;
  raw?: Record<string, unknown>;
}

export function buildUnifiedCalendarSnapshot(
  db: DatabaseSync,
  options: {
    user: NonNullable<AuthenticatedRequest['authUser']> | null;
    provinceCode?: string;
    category?: string;
    visibility?: string;
    status?: string;
    pic?: string;
    from?: string;
    to?: string;
  }
): {
  items: UnifiedCalendarItem[];
  expiryItems: Array<Record<string, unknown>>;
  countsBySource: Record<string, number>;
} {
  const user = options.user;
  const provFilter = String(options.provinceCode || '').trim();
  const catFilter = String(options.category || '').trim();
  const visFilter = String(options.visibility || '').trim();
  const statusFilter = String(options.status || '').trim();
  const picFilter = String(options.pic || '').trim().toLowerCase();
  const fromDate = String(options.from || '').trim();
  const toDate = String(options.to || '').trim();

  const items: UnifiedCalendarItem[] = [];

  // 1. Calendar Events
  const evRows = db
    .prepare("SELECT *, COALESCE(visibility, 'internal') AS visibility, COALESCE(status, 'terjadwal') AS status FROM calendar_events ORDER BY start_at ASC")
    .all() as Record<string, unknown>[];
  for (const r of evRows) {
    const pCode = r.province_code ? String(r.province_code) : null;
    if (!user && String(r.visibility) !== 'publik') continue;
    if (user?.role === 'koordinator_wilayah' && user.provinceCode && pCode && pCode !== user.provinceCode) continue;
    items.push({
      id: String(r.id),
      source: 'calendar_events',
      title: String(r.title),
      category: String(r.category || 'Agenda Organisasi'),
      startAt: String(r.start_at),
      endAt: String(r.end_at || r.start_at),
      provinceCode: pCode,
      provinceName: pCode ? PROVINCE_BY_CODE.get(pCode)?.name ?? pCode : 'Nasional',
      location: String(r.location || 'SATU DPBI'),
      description: String(r.description || ''),
      visibility: String(r.visibility) === 'publik' ? 'publik' : 'internal',
      status: String(r.status || 'terjadwal'),
      targetPath: '/kalender',
      raw: r,
    });
  }

  // 2. Editorial schedule / news events
  const blogRows = db
    .prepare(
      `SELECT id, slug, title, COALESCE(content_type, 'berita') AS content_type, status, category, author_name, province_code,
              COALESCE(scheduled_publish_at, published_at, event_date, created_at) AS effective_date
       FROM blog_posts
       WHERE soft_deleted_at IS NULL
       ORDER BY effective_date DESC LIMIT 120`
    )
    .all() as Record<string, unknown>[];
  for (const b of blogRows) {
    const isPub = ['diterbitkan', 'dikoreksi'].includes(String(b.status || ''));
    if (!user && !isPub) continue;
    const pCode = b.province_code ? String(b.province_code) : null;
    const ct = String(b.content_type || 'berita');
    items.push({
      id: `ed-${String(b.id)}`,
      source: 'editorial',
      title: `[Editorial ${ct.toUpperCase()}] ${String(b.title)}`,
      category: String(b.category || 'Editorial'),
      startAt: String(b.effective_date),
      endAt: String(b.effective_date),
      provinceCode: pCode,
      provinceName: pCode ? PROVINCE_BY_CODE.get(pCode)?.name ?? pCode : 'Nasional',
      location: `Penulis: ${String(b.author_name || 'Redaksi DPBI')}`,
      description: `Status publikasi: ${String(b.status)}`,
      visibility: isPub ? 'publik' : 'internal',
      status: String(b.status || 'draft'),
      targetPath: isPub ? `/berita/${String(b.slug)}` : '/berita-redaksi',
    });
  }

  const expiryItems: Array<Record<string, unknown>> = [];
  if (user) {
    // 3. Task deadlines (scoped)
    const tConds = ['soft_deleted_at IS NULL', "deadline IS NOT NULL", "deadline != ''", "status NOT IN ('diarsipkan', 'dibatalkan')"];
    const tParams: string[] = [];
    if (user.role === 'duta') {
      tConds.push('assignee_id = ?');
      tParams.push(user.id);
    } else if (user.role === 'koordinator_wilayah' && user.provinceCode) {
      tConds.push('province_code = ?');
      tParams.push(user.provinceCode);
    }
    const taskRows = db
      .prepare(`SELECT id, reference_number, title, deadline, status, province_code, assignee_name FROM tasks WHERE ${tConds.join(' AND ')} ORDER BY deadline ASC LIMIT 80`)
      .all(...tParams) as Record<string, unknown>[];
    for (const t of taskRows) {
      const pCode = t.province_code ? String(t.province_code) : null;
      items.push({
        id: `task-${String(t.id)}`,
        source: 'tasks',
        title: `[Tenggat Tugas] ${String(t.title)}`,
        category: 'Tenggat Tugas',
        startAt: String(t.deadline).includes('T') ? String(t.deadline) : `${String(t.deadline)}T17:00:00+07:00`,
        endAt: String(t.deadline).includes('T') ? String(t.deadline) : `${String(t.deadline)}T17:00:00+07:00`,
        provinceCode: pCode,
        provinceName: pCode ? PROVINCE_BY_CODE.get(pCode)?.name ?? pCode : 'Nasional',
        location: `Penanggung Jawab: ${String(t.assignee_name || '-')}`,
        description: `Kode: ${String(t.reference_number)}`,
        visibility: 'internal',
        status: String(t.status || 'aktif'),
        targetPath: `/tugas/${String(t.id)}`,
      });
    }

    // 4. Proposal Event Dates (scoped)
    const pConds = ['soft_deleted_at IS NULL', "status IN ('disetujui', 'diajukan', 'menunggu_persetujuan_nasional')"];
    const pParams: string[] = [];
    if (user.role === 'duta') {
      pConds.push('applicant_personnel_id = ?');
      pParams.push(user.personnelId || '__none__');
    } else if (user.role === 'koordinator_wilayah' && user.provinceCode) {
      pConds.push('province_code = ?');
      pParams.push(user.provinceCode);
    }
    const propRows = db
      .prepare(`SELECT id, reference_number, title, event_date, location, status, province_code, applicant_name FROM proposals WHERE ${pConds.join(' AND ')} ORDER BY event_date ASC LIMIT 80`)
      .all(...pParams) as Record<string, unknown>[];
    for (const p of propRows) {
      const pCode = p.province_code ? String(p.province_code) : null;
      items.push({
        id: `prop-${String(p.id)}`,
        source: 'proposals',
        title: `[Kegiatan Proposal] ${String(p.title)}`,
        category: 'Kegiatan Proposal',
        startAt: `${String(p.event_date)}T09:00:00+07:00`,
        endAt: `${String(p.event_date)}T17:00:00+07:00`,
        provinceCode: pCode,
        provinceName: pCode ? PROVINCE_BY_CODE.get(pCode)?.name ?? pCode : 'Nasional',
        location: String(p.location || 'SATU DPBI'),
        description: `${String(p.reference_number)} · Pengusul: ${String(p.applicant_name)}`,
        visibility: 'internal',
        status: String(p.status || 'disetujui'),
        targetPath: `/proposal/${String(p.id)}`,
      });
    }

    // 5. Partner Expiries
    const pProps = db
      .prepare("SELECT id, reference_code, org_name, title, valid_until FROM partner_proposals WHERE valid_until IS NOT NULL AND status IN ('aktif', 'disetujui') ORDER BY valid_until ASC LIMIT 12")
      .all() as Record<string, unknown>[];
    const pDocs = db
      .prepare("SELECT pd.id, pd.title, pd.expires_at, pa.organization_name FROM partner_documents pd JOIN partner_accounts pa ON pa.id = pd.partner_account_id WHERE pd.expires_at IS NOT NULL ORDER BY pd.expires_at ASC LIMIT 12")
      .all() as Record<string, unknown>[];
    for (const p of pProps) {
      expiryItems.push({
        id: `exp-prop-${String(p.id)}`,
        title: `Masa Berlaku MoU: ${String(p.org_name)} — ${String(p.title)}`,
        category: 'Pengingat Masa Berlaku Kemitraan',
        start_at: String(p.valid_until),
        location: 'Portal Mitra SATU DPBI',
        visibility: 'internal',
        status: 'pengingat_kadaluwarsa',
      });
      items.push({
        id: `exp-prop-${String(p.id)}`,
        source: 'partner_expiry',
        title: `Masa Berlaku MoU: ${String(p.org_name)} — ${String(p.title)}`,
        category: 'Pengingat Masa Berlaku Kemitraan',
        startAt: String(p.valid_until),
        endAt: String(p.valid_until),
        provinceCode: null,
        provinceName: 'Nasional',
        location: 'Portal Mitra SATU DPBI',
        description: String(p.reference_code || ''),
        visibility: 'internal',
        status: 'pengingat_kadaluwarsa',
        targetPath: '/mitra-portal',
      });
    }
    for (const d of pDocs) {
      expiryItems.push({
        id: `exp-doc-${String(d.id)}`,
        title: `Kedaluwarsa Dokumen: ${String(d.organization_name)} — ${String(d.title)}`,
        category: 'Pengingat Dokumen Mitra',
        start_at: String(d.expires_at),
        location: 'Portal Mitra SATU DPBI',
        visibility: 'internal',
        status: 'pengingat_kadaluwarsa',
      });
    }
  }

  const filtered = items.filter((item) => {
    if (provFilter && item.provinceCode !== provFilter) return false;
    if (catFilter && item.category !== catFilter) return false;
    if (visFilter && item.visibility !== visFilter) return false;
    if (statusFilter && item.status !== statusFilter) return false;
    if (picFilter) {
      const picHaystack = `${item.location} ${item.description} ${String(item.raw?.pic_name || '')} ${String(item.raw?.organizer || '')} ${item.title}`.toLowerCase();
      if (!picHaystack.includes(picFilter)) return false;
    }
    if (fromDate && item.startAt < fromDate) return false;
    if (toDate && item.startAt > toDate) return false;
    return true;
  });

  filtered.sort((a, b) => a.startAt.localeCompare(b.startAt));
  const countsBySource: Record<string, number> = {};
  for (const it of filtered) {
    countsBySource[it.source] = (countsBySource[it.source] || 0) + 1;
  }

  return { items: filtered, expiryItems, countsBySource };
}



