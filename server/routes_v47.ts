import crypto from 'node:crypto';
import type { Express, Request, Response } from 'express';
import ExcelJS from 'exceljs';
import multer from 'multer';
import { GoogleGenAI } from '@google/genai';
import { assignPersonnelMemberCode, getDb, nextReferenceNumber } from './db';
import { getEmailRuntimeStatus, sendTransactionalEmail, wrapBrandedEmailShell } from './email';
import {
  type AuthenticatedRequest,
  checkGenericThrottle,
  createNotificationIdempotent,
  redactPiiText,
  requireAuth,
  sha256,
  writeActivityTimeline,
  writeAuditLog,
} from './security';
import { INDONESIA_PROVINCES, PROVINCE_BY_CODE } from '../src/lib/provinces';
import { calculateAlumniWindow, csvSafeCell, hasPermission, ROLE_LABELS } from '../src/lib/rbac';
import type { RoleCode } from '../src/lib/types';

const importUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
});

function parseJsonSafe<T>(raw: unknown, fallback: T): T {
  if (!raw || typeof raw !== 'string') return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function toSlug(raw: string, fallback = 'item'): string {
  const s = String(raw || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 72);
  return s || `${fallback}-${crypto.randomBytes(3).toString('hex')}`;
}

function normalizeProvinceInput(raw: string | null | undefined): string | null {
  const val = String(raw || '').trim();
  if (!val) return null;
  if (PROVINCE_BY_CODE.has(val)) return val;
  const low = val.toLowerCase();
  const match = INDONESIA_PROVINCES.find(
    (p) =>
      p.name.toLowerCase() === low ||
      p.name.toLowerCase().includes(low) ||
      p.code.toLowerCase() === low
  );
  return match ? match.code : null;
}

export function registerV47Routes(app: Express): void {
  // ==================== 1. ACTION-DRIVEN DASHBOARD ====================
  app.get('/api/v47/dashboard-actions', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const nowIso = new Date().toISOString();
    const in72hIso = new Date(Date.now() + 72 * 3600_000).toISOString();
    const isNational = ['super_admin', 'wakil_super_admin', 'penanggung_jawab', 'sekretariat_nasional', 'pengurus_nasional'].includes(
      user.role
    );

    const actions: {
      id: string;
      priority: 'kritis' | 'tinggi' | 'sedang' | 'info';
      title: string;
      detail: string;
      count: number;
      targetPath: string;
      ctaLabel: string;
    }[] = [];

    // Pending proposals review (reviewer roles)
    if (hasPermission(user.permissions, 'proposal', 'review') || hasPermission(user.permissions, 'persetujuan', 'review')) {
      const sql =
        user.role === 'koordinator_wilayah' && user.provinceCode
          ? "SELECT COUNT(*) AS total, SUM(CASE WHEN sla_due_at IS NOT NULL AND sla_due_at < ? THEN 1 ELSE 0 END) AS overdue FROM proposals WHERE status IN ('diajukan', 'pemeriksaan_administrasi', 'pemeriksaan_wilayah') AND province_code = ?"
          : "SELECT COUNT(*) AS total, SUM(CASE WHEN sla_due_at IS NOT NULL AND sla_due_at < ? THEN 1 ELSE 0 END) AS overdue FROM proposals WHERE status IN ('diajukan', 'pemeriksaan_administrasi', 'pemeriksaan_wilayah', 'menunggu_persetujuan_nasional')";
      const row = (
        user.role === 'koordinator_wilayah' && user.provinceCode
          ? db.prepare(sql).get(nowIso, user.provinceCode)
          : db.prepare(sql).get(nowIso)
      ) as { total: number; overdue: number | null };
      if (Number(row?.total || 0) > 0) {
        actions.push({
          id: 'act-prop-review',
          priority: Number(row?.overdue || 0) > 0 ? 'kritis' : 'tinggi',
          title: 'Proposal Menunggu Pemeriksaan',
          detail: `${Number(row.total)} proposal perlu ditindaklanjuti${Number(row.overdue || 0) > 0 ? ` (${Number(row.overdue)} melewati SLA 72 jam)` : ''}.`,
          count: Number(row.total),
          targetPath: '/persetujuan',
          ctaLabel: 'Periksa Proposal',
        });
      }
    }

    // Duta / Korwil own revision items
    if (user.personnelId) {
      const revProps = db
        .prepare("SELECT COUNT(*) AS c FROM proposals WHERE applicant_personnel_id = ? AND status = 'perlu_revisi'")
        .get(user.personnelId) as { c: number };
      if (Number(revProps?.c || 0) > 0) {
        actions.push({
          id: 'act-prop-revise',
          priority: 'kritis',
          title: 'Proposal Memerlukan Revisi Anda',
          detail: `${Number(revProps.c)} proposal dikembalikan dengan catatan perbaikan.`,
          count: Number(revProps.c),
          targetPath: '/proposal',
          ctaLabel: 'Perbaiki Proposal',
        });
      }
      const revLkl = db
        .prepare("SELECT COUNT(*) AS c FROM lkl_reports WHERE submitter_personnel_id = ? AND status = 'perlu_revisi'")
        .get(user.personnelId) as { c: number };
      if (Number(revLkl?.c || 0) > 0) {
        actions.push({
          id: 'act-lkl-revise',
          priority: 'tinggi',
          title: 'LKL Memerlukan Perbaikan',
          detail: `${Number(revLkl.c)} laporan kegiatan menunggu perbaikan Anda.`,
          count: Number(revLkl.c),
          targetPath: '/laporan-kegiatan',
          ctaLabel: 'Perbaiki LKL',
        });
      }
    }

    // Official Documents awaiting Super Admin approval
    if (user.role === 'super_admin') {
      const pendingDocs = db
        .prepare("SELECT COUNT(*) AS c FROM official_documents WHERE status = 'menunggu_persetujuan_super_admin'")
        .get() as { c: number };
      if (Number(pendingDocs?.c || 0) > 0) {
        actions.push({
          id: 'act-doc-approve',
          priority: 'tinggi',
          title: 'Dokumen Resmi Menunggu Pengesahan',
          detail: `${Number(pendingDocs.c)} dokumen & TTE digital menunggu tanda tangan Anda.`,
          count: Number(pendingDocs.c),
          targetPath: '/pusat-dokumen',
          ctaLabel: 'Tinjau & Sahkan',
        });
      }
      const openTickets = db
        .prepare("SELECT COUNT(*) AS c FROM support_tickets WHERE status IN ('baru', 'menunggu_penugasan', 'ditangani')")
        .get() as { c: number };
      if (Number(openTickets?.c || 0) > 0) {
        actions.push({
          id: 'act-tickets-open',
          priority: 'sedang',
          title: 'Tiket Bantuan & Kendala Aktif',
          detail: `${Number(openTickets.c)} tiket pengguna membutuhkan respons atau tindak lanjut.`,
          count: Number(openTickets.c),
          targetPath: '/kendala',
          ctaLabel: 'Buka Tiket',
        });
      }
    }

    // Pending LKL review for Korwil/National
    if (hasPermission(user.permissions, 'lkl', 'review')) {
      const lklSql =
        user.role === 'koordinator_wilayah' && user.provinceCode
          ? "SELECT COUNT(*) AS c FROM lkl_reports WHERE status = 'menunggu_pemeriksaan' AND province_code = ?"
          : "SELECT COUNT(*) AS c FROM lkl_reports WHERE status = 'menunggu_pemeriksaan'";
      const lklRow = (
        user.role === 'koordinator_wilayah' && user.provinceCode
          ? db.prepare(lklSql).get(user.provinceCode)
          : db.prepare(lklSql).get()
      ) as { c: number };
      if (Number(lklRow?.c || 0) > 0) {
        actions.push({
          id: 'act-lkl-review',
          priority: 'sedang',
          title: 'LKL Menunggu Pemeriksaan',
          detail: `${Number(lklRow.c)} laporan kegiatan siap diverifikasi.`,
          count: Number(lklRow.c),
          targetPath: '/laporan-kegiatan',
          ctaLabel: 'Periksa LKL',
        });
      }
    }

    // Active Tasks due within 72h
    const taskCountRow = db
      .prepare(
        `SELECT COUNT(*) AS c FROM tasks
         WHERE soft_deleted_at IS NULL
           AND status IN ('belum_dimulai', 'dikerjakan', 'perlu_perhatian')
           AND (assignee_id = ? OR ? = 1)
           AND deadline <= ?`
      )
      .get(user.id, isNational ? 1 : 0, in72hIso.slice(0, 10)) as { c: number };
    if (Number(taskCountRow?.c || 0) > 0) {
      actions.push({
        id: 'act-tasks-due',
        priority: 'sedang',
        title: 'Tugas Mendekati Tenggat',
        detail: `${Number(taskCountRow.c)} tugas aktif jatuh tempo dalam 72 jam.`,
        count: Number(taskCountRow.c),
        targetPath: '/tugas',
        ctaLabel: 'Lihat Tugas',
      });
    }

    // Open War Room briefs
    if (isNational || user.role === 'koordinator_wilayah') {
      const briefSql =
        user.role === 'koordinator_wilayah' && user.provinceCode
          ? "SELECT COUNT(*) AS c FROM war_room_briefs WHERE status != 'selesai' AND province_code = ?"
          : "SELECT COUNT(*) AS c FROM war_room_briefs WHERE status != 'selesai'";
      const briefRow = (
        user.role === 'koordinator_wilayah' && user.provinceCode
          ? db.prepare(briefSql).get(user.provinceCode)
          : db.prepare(briefSql).get()
      ) as { c: number };
      if (Number(briefRow?.c || 0) > 0) {
        actions.push({
          id: 'act-war-room',
          priority: 'info',
          title: 'Catatan Koordinasi Wilayah (War Room)',
          detail: `${Number(briefRow.c)} arahan/tindak lanjut koordinasi wilayah masih terbuka.`,
          count: Number(briefRow.c),
          targetPath: user.provinceCode ? `/wilayah/${user.provinceCode}` : '/wilayah',
          ctaLabel: 'Buka War Room',
        });
      }
    }

    // Unread notifications
    const unreadRow = db
      .prepare('SELECT COUNT(*) AS c FROM notifications WHERE user_id = ? AND is_read = 0')
      .get(user.id) as { c: number };

    // Upcoming events next 14 days
    const in14dIso = new Date(Date.now() + 14 * 86400_000).toISOString();
    const upcomingEvents = db
      .prepare(
        `SELECT id, title, category, start_at, location, province_code
         FROM calendar_events
         WHERE start_at >= ? AND start_at <= ?
         ORDER BY start_at ASC LIMIT 5`
      )
      .all(nowIso, in14dIso) as Record<string, unknown>[];

    // Alumni retention info
    const alumniSummary =
      user.role === 'alumni' && user.alumniAccessExpiresAt
        ? calculateAlumniWindow(user.alumniAccessExpiresAt)
        : null;

    res.json({
      role: user.role,
      roleLabel: user.roleLabel,
      provinceCode: user.provinceCode,
      unreadNotifications: Number(unreadRow?.c || 0),
      actions,
      upcomingEvents: upcomingEvents.map((e) => ({
        id: String(e.id),
        title: String(e.title),
        category: String(e.category || 'Agenda'),
        startAt: String(e.start_at),
        location: String(e.location || 'Daring / Nasional'),
        provinceCode: e.province_code ? String(e.province_code) : null,
      })),
      alumniSummary,
    });
  });

  // ==================== 2. OFFLINE LKL DRAFT SYNC WITH OPTIMISTIC LOCKING ====================
  app.post('/api/v47/lkl/sync', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!hasPermission(user.permissions, 'lkl', 'create') && !hasPermission(user.permissions, 'lkl', 'edit')) {
      res.status(403).json({ error: 'Anda tidak memiliki izin mengirim atau menyinkronkan LKL.', code: 403 });
      return;
    }
    const items = Array.isArray(req.body?.items)
      ? req.body.items
      : req.body?.offlineClientId
      ? [req.body]
      : [];
    if (items.length === 0) {
      res.status(422).json({ error: 'Daftar draf LKL untuk sinkronisasi kosong.', code: 422 });
      return;
    }

    const db = getDb();
    const results: {
      offlineClientId: string;
      status: 'synced' | 'conflict' | 'error';
      id?: string;
      referenceNumber?: string;
      syncVersion?: number;
      lklStatus?: string;
      error?: string;
    }[] = [];

    for (const raw of items.slice(0, 25)) {
      const item = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
      const offlineClientId = String(item.offlineClientId || '').trim();
      if (!offlineClientId) {
        results.push({ offlineClientId: '-', status: 'error', error: 'offlineClientId wajib diisi.' });
        continue;
      }

      const activityName = String(item.activityName || item.title || '').trim();
      const eventDate = String(item.eventDate || '').trim();
      const summary = String(item.summary || '').trim();
      if (!activityName || !eventDate || !summary) {
        results.push({
          offlineClientId,
          status: 'error',
          error: 'Nama kegiatan, tanggal, dan ringkasan wajib diisi sebelum sinkronisasi.',
        });
        continue;
      }

      const provCode = String(item.provinceCode || user.provinceCode || '31');
      if ((user.role === 'duta' || user.role === 'koordinator_wilayah') && user.provinceCode && provCode !== user.provinceCode) {
        results.push({ offlineClientId, status: 'error', error: 'Provinsi LKL tidak sesuai domisili akun Anda.' });
        continue;
      }

      const existing = item.id
        ? (db.prepare('SELECT * FROM lkl_reports WHERE id = ?').get(String(item.id)) as Record<string, unknown> | undefined)
        : (db.prepare('SELECT * FROM lkl_reports WHERE offline_client_id = ?').get(offlineClientId) as
            | Record<string, unknown>
            | undefined);

      // Never auto-approve LKL on sync: only draft or menunggu_pemeriksaan
      const submitNow = item.submitNow === true || item.submitToReview === true;
      const targetStatus = submitNow ? 'menunggu_pemeriksaan' : 'draft';
      const checklistJson = JSON.stringify(Array.isArray(item.checklist) ? item.checklist : []);
      const mode = item.activityMode === 'daring' ? 'daring' : 'luring';

      if (existing) {
        if (user.role === 'duta' && existing.submitter_personnel_id !== user.personnelId && existing.submitter_personnel_id !== user.id) {
          results.push({ offlineClientId, status: 'error', error: 'Bukan pemilik LKL ini.' });
          continue;
        }
        const serverSyncVer = Number(existing.sync_version || 1);
        const clientSyncVer = Number(item.syncVersion ?? item.expectedSyncVersion ?? serverSyncVer);
        if (item.id && (item.syncVersion !== undefined || item.expectedSyncVersion !== undefined) && clientSyncVer !== serverSyncVer) {
          results.push({
            offlineClientId,
            status: 'conflict',
            id: String(existing.id),
            referenceNumber: String(existing.reference_number),
            syncVersion: serverSyncVer,
            error: `Konflik versi sinkronisasi (server v${serverSyncVer}, klien v${clientSyncVer}). Muat ulang data terbaru sebelum menyimpan.`,
          });
          continue;
        }
        if (String(existing.status) === 'diterima') {
          results.push({
            offlineClientId,
            status: 'conflict',
            id: String(existing.id),
            referenceNumber: String(existing.reference_number),
            syncVersion: serverSyncVer,
            error: 'LKL sudah berstatus diterima dan bersifat final.',
          });
          continue;
        }
        const nextSyncVer = serverSyncVer + 1;
        db.prepare(
          `UPDATE lkl_reports SET
            activity_name = ?, event_date = ?, start_time = ?, end_time = ?,
            category = ?, activity_mode = ?, platform_name = ?, platform_link = ?,
            pic_name = ?, participant_count = ?, summary = ?, outcomes = ?,
            obstacles = ?, follow_up = ?, checklist_json = ?, status = ?, sync_version = ?
           WHERE id = ?`
        ).run(
          activityName,
          eventDate,
          String(item.startTime || existing.start_time || '09:00'),
          String(item.endTime || existing.end_time || '12:00'),
          String(item.category || existing.category || 'Kegiatan Budaya'),
          mode,
          mode === 'daring' ? String(item.platformName || 'Platform Konferensi Video') : null,
          mode === 'daring' ? String(item.platformLink || '') : null,
          String(item.picName || user.fullName),
          Number(item.participantCount || 0),
          summary,
          String(item.outcomes || item.impactNotes || ''),
          String(item.obstacles || ''),
          String(item.followUp || ''),
          checklistJson,
          String(existing.status) === 'perlu_revisi' && submitNow ? 'menunggu_pemeriksaan' : targetStatus,
          nextSyncVer,
          String(existing.id)
        );
        results.push({
          offlineClientId,
          status: 'synced',
          id: String(existing.id),
          referenceNumber: String(existing.reference_number),
          syncVersion: nextSyncVer,
          lklStatus: targetStatus,
        });
      } else {
        const refNo = nextReferenceNumber(db, 'LKL');
        const newId = crypto.randomUUID();
        const now = new Date().toISOString();
        db.prepare(
          `INSERT INTO lkl_reports (
            id, reference_number, version, activity_name, submitter_personnel_id, submitter_name,
            province_code, regency, district, village, venue_name, venue_address,
            event_date, start_time, end_time, category, activity_mode, platform_name, platform_link,
            pic_name, participant_count, summary, outcomes, obstacles, follow_up,
            photo_file_ids_json, status, offline_client_id, sync_version, checklist_json, created_at
          ) VALUES (?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', ?, ?, 1, ?, ?)`
        ).run(
          newId,
          refNo,
          activityName,
          user.personnelId || user.id,
          user.fullName,
          provCode,
          String(item.regency || ''),
          String(item.district || ''),
          String(item.village || ''),
          String(item.venueName || item.locationText || ''),
          String(item.venueAddress || ''),
          eventDate,
          String(item.startTime || '09:00'),
          String(item.endTime || '12:00'),
          String(item.category || 'Kegiatan Budaya'),
          mode,
          mode === 'daring' ? String(item.platformName || 'Platform Konferensi Video') : null,
          mode === 'daring' ? String(item.platformLink || '') : null,
          String(item.picName || user.fullName),
          Number(item.participantCount || 0),
          summary,
          String(item.outcomes || ''),
          String(item.obstacles || ''),
          String(item.followUp || ''),
          targetStatus,
          offlineClientId,
          checklistJson,
          now
        );
        writeAuditLog(db, user, 'SYNC_OFFLINE_LKL', 'lkl', refNo, 'berhasil', `Status: ${targetStatus}`, {
          after: { offlineClientId, status: targetStatus },
          riskLevel: 'low',
        });
        results.push({
          offlineClientId,
          status: 'synced',
          id: newId,
          referenceNumber: refNo,
          syncVersion: 1,
          lklStatus: targetStatus,
        });
      }
    }

    const hasConflict = results.some((r) => r.status === 'conflict');
    res.status(hasConflict && results.length === 1 ? 409 : 200).json({ ok: true, results });
  });

  // ==================== 3. WAR ROOM KOORDINASI WILAYAH & NASIONAL ====================
  app.get('/api/v47/war-room', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!hasPermission(user.permissions, 'wilayah', 'view') && !hasPermission(user.permissions, 'command_center', 'view')) {
      res.status(403).json({ error: 'Anda tidak memiliki izin mengakses War Room Wilayah.', code: 403 });
      return;
    }
    const db = getDb();
    const requestedProv = req.query.provinceCode ? String(req.query.provinceCode) : null;
    const scopeProv = user.role === 'koordinator_wilayah' ? user.provinceCode : requestedProv;
    const nowIso = new Date().toISOString();

    const provRows = db
      .prepare(
        `SELECT pr.code, pr.name, pr.island, pr.status, pr.coordinator_name,
          (SELECT COUNT(*) FROM personnel p WHERE p.province_code = pr.code AND p.role_code = 'duta' AND p.personnel_status = 'aktif') AS active_duta_count,
          (SELECT COUNT(*) FROM coordinator_reports cr WHERE cr.province_code = pr.code AND cr.report_type = 'bulanan') AS monthly_report_submitted,
          (SELECT COUNT(*) FROM coordinator_reports cr WHERE cr.province_code = pr.code AND cr.report_type = 'akhir') AS final_report_submitted
         FROM provinces pr
         ${scopeProv ? 'WHERE pr.code = ?' : ''}
         ORDER BY pr.name ASC`
      )
      .all(...(scopeProv ? [scopeProv] : [])) as Record<string, unknown>[];

    const briefs = db
      .prepare(
        scopeProv
          ? 'SELECT * FROM war_room_briefs WHERE province_code = ? OR province_code IS NULL ORDER BY updated_at DESC LIMIT 80'
          : 'SELECT * FROM war_room_briefs ORDER BY updated_at DESC LIMIT 120'
      )
      .all(...(scopeProv ? [scopeProv] : [])) as Record<string, unknown>[];

    const overdueProps = db
      .prepare(
        scopeProv
          ? "SELECT id, reference_number, title, province_code, status, sla_due_at FROM proposals WHERE province_code = ? AND status IN ('diajukan', 'pemeriksaan_administrasi', 'pemeriksaan_wilayah', 'menunggu_persetujuan_nasional') AND sla_due_at IS NOT NULL AND sla_due_at < ? ORDER BY sla_due_at ASC LIMIT 20"
          : "SELECT id, reference_number, title, province_code, status, sla_due_at FROM proposals WHERE status IN ('diajukan', 'pemeriksaan_administrasi', 'pemeriksaan_wilayah', 'menunggu_persetujuan_nasional') AND sla_due_at IS NOT NULL AND sla_due_at < ? ORDER BY sla_due_at ASC LIMIT 25"
      )
      .all(...(scopeProv ? [scopeProv, nowIso] : [nowIso])) as Record<string, unknown>[];

    const pendingLkls = db
      .prepare(
        scopeProv
          ? "SELECT id, reference_number, activity_name, province_code, event_date, status FROM lkl_reports WHERE province_code = ? AND status = 'menunggu_pemeriksaan' ORDER BY created_at DESC LIMIT 20"
          : "SELECT id, reference_number, activity_name, province_code, event_date, status FROM lkl_reports WHERE status = 'menunggu_pemeriksaan' ORDER BY created_at DESC LIMIT 25"
      )
      .all(...(scopeProv ? [scopeProv] : [])) as Record<string, unknown>[];

    const openTickets = db
      .prepare(
        "SELECT id, ticket_number AS reference_code, category, priority, status, title, created_at FROM support_tickets WHERE status IN ('baru', 'menunggu_penugasan', 'ditangani') ORDER BY created_at DESC LIMIT 20"
      )
      .all() as Record<string, unknown>[];

    res.json({
      scopeProvinceCode: scopeProv,
      provinces: provRows.map((p) => ({
        code: String(p.code),
        name: String(p.name),
        island: String(p.island),
        status: String(p.status),
        coordinatorName: p.coordinator_name ? String(p.coordinator_name) : null,
        activeDutaCount: Number(p.active_duta_count || 0),
        monthlyReportSubmitted: Number(p.monthly_report_submitted || 0) === 1,
        finalReportSubmitted: Number(p.final_report_submitted || 0) === 1,
      })),
      briefs: briefs.map((b) => ({
        id: String(b.id),
        provinceCode: b.province_code ? String(b.province_code) : null,
        provinceName: String(b.province_name || 'Nasional'),
        title: String(b.title),
        agenda: String(b.agenda),
        notes: String(b.notes || ''),
        decisionSummary: String(b.decision_summary || ''),
        picName: String(b.pic_name || ''),
        dueDate: b.due_date ? String(b.due_date) : null,
        priority: String(b.priority || 'sedang'),
        status: String(b.status || 'terbuka'),
        linkedProposalId: b.linked_proposal_id ? String(b.linked_proposal_id) : null,
        linkedLklId: b.linked_lkl_id ? String(b.linked_lkl_id) : null,
        linkedTicketId: b.linked_ticket_id ? String(b.linked_ticket_id) : null,
        createdById: String(b.created_by_id),
        createdByName: String(b.created_by_name),
        createdAt: String(b.created_at),
        updatedAt: String(b.updated_at),
      })),
      overdueProposals: overdueProps,
      pendingLkls,
      openTickets,
    });
  });

  app.post('/api/v47/war-room/briefs', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (
      !['super_admin', 'wakil_super_admin', 'penanggung_jawab', 'sekretariat_nasional', 'pengurus_nasional', 'koordinator_wilayah'].includes(
        user.role
      )
    ) {
      res.status(403).json({ error: 'Tidak memiliki izin membuat brief koordinasi War Room.', code: 403 });
      return;
    }
    const b = req.body ?? {};
    const title = String(b.title || '').trim();
    const agenda = String(b.agenda || '').trim();
    if (!title || !agenda) {
      res.status(422).json({ error: 'Judul dan agenda koordinasi wajib diisi.', code: 422 });
      return;
    }
    const provCode = user.role === 'koordinator_wilayah' ? user.provinceCode || null : b.provinceCode ? String(b.provinceCode) : null;
    if (user.role === 'koordinator_wilayah' && b.provinceCode && String(b.provinceCode) !== user.provinceCode) {
      res.status(403).json({ error: 'Koordinator Wilayah hanya dapat membuat brief untuk wilayah provinsinya.', code: 403 });
      return;
    }
    const provName = provCode ? PROVINCE_BY_CODE.get(provCode)?.name ?? provCode : 'Nasional';
    const id = `wrb-${crypto.randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();
    const db = getDb();

    db.prepare(
      `INSERT INTO war_room_briefs (
        id, province_code, province_name, title, agenda, notes, decision_summary,
        pic_user_id, pic_name, due_date, priority, status,
        linked_proposal_id, linked_lkl_id, linked_ticket_id,
        created_by_id, created_by_name, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      provCode,
      provName,
      title,
      agenda,
      String(b.notes || ''),
      String(b.decisionSummary || ''),
      b.picUserId ? String(b.picUserId) : null,
      String(b.picName || user.fullName),
      b.dueDate ? String(b.dueDate) : null,
      ['rendah', 'sedang', 'tinggi', 'kritis'].includes(String(b.priority)) ? String(b.priority) : 'sedang',
      'terbuka',
      b.linkedProposalId ? String(b.linkedProposalId) : null,
      b.linkedLklId ? String(b.linkedLklId) : null,
      b.linkedTicketId ? String(b.linkedTicketId) : null,
      user.id,
      user.fullName,
      now,
      now
    );

    if (b.picUserId && String(b.picUserId) !== user.id) {
      createNotificationIdempotent(db, {
        userId: String(b.picUserId),
        title: `Arahan War Room: ${title}`,
        message: `${user.fullName} menugaskan tindak lanjut di ${provName}.`,
        category: 'koordinasi',
        targetPath: provCode ? `/wilayah/${provCode}` : '/wilayah',
        eventKey: `wrb:${id}:${b.picUserId}`,
      });
    }

    writeAuditLog(db, user, 'CREATE_WAR_ROOM_BRIEF', 'war_room_briefs', id, 'berhasil', `${provName}: ${title}`, {
      provinceCode: provCode,
      after: { title, provCode },
    });
    res.status(201).json({ ok: true, id });
  });

  app.patch('/api/v47/war-room/briefs/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    const db = getDb();
    const id = String(req.params.id);
    const existing = db.prepare('SELECT * FROM war_room_briefs WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Brief War Room tidak ditemukan.', code: 404 });
      return;
    }
    if (user.role === 'koordinator_wilayah' && existing.province_code !== user.provinceCode) {
      res.status(403).json({ error: 'Koordinator Wilayah hanya dapat mengubah brief provinsinya sendiri.', code: 403 });
      return;
    }
    if (!['super_admin', 'wakil_super_admin', 'penanggung_jawab', 'sekretariat_nasional', 'pengurus_nasional', 'koordinator_wilayah'].includes(user.role)) {
      res.status(403).json({ error: 'Tidak memiliki izin memperbarui brief War Room.', code: 403 });
      return;
    }
    const b = req.body ?? {};
    const now = new Date().toISOString();
    const nextStatus = ['terbuka', 'ditindaklanjuti', 'selesai'].includes(String(b.status))
      ? String(b.status)
      : String(existing.status);
    db.prepare(
      `UPDATE war_room_briefs SET
        notes = COALESCE(?, notes),
        decision_summary = COALESCE(?, decision_summary),
        status = ?,
        priority = COALESCE(?, priority),
        updated_at = ?
       WHERE id = ?`
    ).run(
      b.notes !== undefined ? String(b.notes) : null,
      b.decisionSummary !== undefined ? String(b.decisionSummary) : null,
      nextStatus,
      b.priority !== undefined ? String(b.priority) : null,
      now,
      id
    );
    writeAuditLog(db, user, 'UPDATE_WAR_ROOM_BRIEF', 'war_room_briefs', id, 'berhasil', `Status: ${nextStatus}`);
    res.json({ ok: true, status: nextStatus });
  });

  // ==================== 4. GLOBAL RBAC-SCOPED SEARCH ====================
  app.get('/api/v47/search', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    const qRaw = String(req.query.q || '').trim();
    if (qRaw.length < 2) {
      res.json({ query: qRaw, results: [] });
      return;
    }
    const db = getDb();
    const like = `%${qRaw.toLowerCase()}%`;
    const isNational = ['super_admin', 'wakil_super_admin', 'penanggung_jawab', 'sekretariat_nasional', 'pengurus_nasional'].includes(
      user.role
    );
    const results: { category: string; id: string; title: string; subtitle: string; path: string; badge?: string }[] = [];

    // Routes quick navigation
    const quickNavs = [
      { title: 'Beranda Operasional', path: '/beranda', module: 'dashboard' },
      { title: 'Pusat Dokumen & Verifikasi TTE', path: '/pusat-dokumen', module: 'dokumen' },
      { title: 'Audit Log & Jejak Aktivitas', path: '/audit-log', module: 'sistem' },
      { title: 'Tinjauan Hak Akses & Governance', path: '/pengaturan/hak-akses', module: 'pengaturan' },
      { title: 'Analitik Dampak & KPI', path: '/analitik', module: 'dashboard' },
      { title: 'Impor Excel Massal', path: '/personalia/import', module: 'personalia' },
      { title: 'War Room Koordinasi 38 Provinsi', path: '/wilayah', module: 'wilayah' },
      { title: 'Pusat Email & Pratinjau Kampanye', path: '/email', module: 'email' },
    ];
    for (const nav of quickNavs) {
      if (nav.title.toLowerCase().includes(qRaw.toLowerCase()) && hasPermission(user.permissions, nav.module as any, 'view')) {
        results.push({ category: 'Navigasi Cepat', id: `nav:${nav.path}`, title: nav.title, subtitle: nav.path, path: nav.path });
      }
    }

    // Personnel (RBAC + province scoped, no sensitive PII in snippet)
    if (hasPermission(user.permissions, 'personalia', 'view')) {
      const pSql = isNational
        ? 'SELECT id, member_number, full_name, province_code, position_title FROM personnel WHERE archived_at IS NULL AND (LOWER(full_name) LIKE ? OR LOWER(member_number) LIKE ?) LIMIT 6'
        : user.role === 'koordinator_wilayah' && user.provinceCode
        ? 'SELECT id, member_number, full_name, province_code, position_title FROM personnel WHERE archived_at IS NULL AND province_code = ? AND (LOWER(full_name) LIKE ? OR LOWER(member_number) LIKE ?) LIMIT 6'
        : 'SELECT id, member_number, full_name, province_code, position_title FROM personnel WHERE archived_at IS NULL AND id = ? AND (LOWER(full_name) LIKE ? OR LOWER(member_number) LIKE ?) LIMIT 3';
      const pRows = (
        isNational
          ? db.prepare(pSql).all(like, like)
          : user.role === 'koordinator_wilayah' && user.provinceCode
          ? db.prepare(pSql).all(user.provinceCode, like, like)
          : db.prepare(pSql).all(user.personnelId || '__none__', like, like)
      ) as Record<string, unknown>[];
      for (const r of pRows) {
        results.push({
          category: 'Personel',
          id: String(r.id),
          title: String(r.full_name),
          subtitle: `${String(r.member_number)} · ${PROVINCE_BY_CODE.get(String(r.province_code))?.name || String(r.province_code)}`,
          path: `/personalia`,
        });
      }
    }

    // Proposals (RBAC scoped)
    if (hasPermission(user.permissions, 'proposal', 'view')) {
      const propSql = isNational
        ? 'SELECT id, reference_number, title, status, province_code FROM proposals WHERE soft_deleted_at IS NULL AND (LOWER(title) LIKE ? OR LOWER(reference_number) LIKE ?) LIMIT 6'
        : user.role === 'koordinator_wilayah' && user.provinceCode
        ? 'SELECT id, reference_number, title, status, province_code FROM proposals WHERE soft_deleted_at IS NULL AND province_code = ? AND (LOWER(title) LIKE ? OR LOWER(reference_number) LIKE ?) LIMIT 6'
        : 'SELECT id, reference_number, title, status, province_code FROM proposals WHERE soft_deleted_at IS NULL AND applicant_personnel_id = ? AND (LOWER(title) LIKE ? OR LOWER(reference_number) LIKE ?) LIMIT 6';
      const propRows = (
        isNational
          ? db.prepare(propSql).all(like, like)
          : user.role === 'koordinator_wilayah' && user.provinceCode
          ? db.prepare(propSql).all(user.provinceCode, like, like)
          : db.prepare(propSql).all(user.personnelId || '__none__', like, like)
      ) as Record<string, unknown>[];
      for (const p of propRows) {
        results.push({
          category: 'Proposal Kegiatan',
          id: String(p.id),
          title: String(p.title),
          subtitle: `${String(p.reference_number)} · ${String(p.status).replace(/_/g, ' ')}`,
          path: '/proposal',
        });
      }
    }

    // Official documents (RBAC scoped)
    const docSql = isNational
      ? 'SELECT id, verification_id, document_number, title, status FROM official_documents WHERE LOWER(title) LIKE ? OR LOWER(verification_id) LIKE ? OR LOWER(COALESCE(document_number, \'\')) LIKE ? LIMIT 6'
      : 'SELECT id, verification_id, document_number, title, status FROM official_documents WHERE (issuer_user_id = ? OR owner_user_id = ? OR public_preview_allowed = 1) AND (LOWER(title) LIKE ? OR LOWER(verification_id) LIKE ? OR LOWER(COALESCE(document_number, \'\')) LIKE ?) LIMIT 6';
    const docRows = (
      isNational ? db.prepare(docSql).all(like, like, like) : db.prepare(docSql).all(user.id, user.id, like, like, like)
    ) as Record<string, unknown>[];
    for (const d of docRows) {
      results.push({
        category: 'Dokumen Resmi',
        id: String(d.id),
        title: String(d.title),
        subtitle: `${String(d.document_number || d.verification_id)} · ${String(d.status)}`,
        path: '/pusat-dokumen',
      });
    }

    // Provinces
    for (const p of INDONESIA_PROVINCES) {
      if (p.name.toLowerCase().includes(qRaw.toLowerCase()) || p.code === qRaw) {
        results.push({
          category: 'Wilayah Provinsi',
          id: p.code,
          title: p.name,
          subtitle: `${p.island} · Kode ${p.code}`,
          path: `/wilayah/${p.code}`,
        });
      }
    }

    // Public blog & announcements
    const annRows = db
      .prepare("SELECT id, slug, title FROM announcements WHERE status = 'terbit' AND LOWER(title) LIKE ? LIMIT 4")
      .all(like) as Record<string, unknown>[];
    for (const a of annRows) {
      results.push({
        category: 'Pengumuman',
        id: String(a.id),
        title: String(a.title),
        subtitle: 'Pengumuman Resmi DPBI',
        path: a.slug ? `/pengumuman/${String(a.slug)}` : '/pengumuman',
      });
    }

    res.json({ query: qRaw, results: results.slice(0, 24) });
  });

  // ==================== 5. NOTIFICATION PREFERENCES & DIGEST PREVIEW ====================
  app.get('/api/v47/notification-prefs', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const uRow = db.prepare('SELECT notification_prefs_json FROM users WHERE id = ?').get(user.id) as
      | { notification_prefs_json?: string }
      | undefined;
    const prefRow = db.prepare('SELECT display_scale FROM user_preferences WHERE user_id = ?').get(user.id) as
      | { display_scale?: string }
      | undefined;
    const saved = parseJsonSafe<Record<string, unknown>>(uRow?.notification_prefs_json, {});
    const prefs = {
      inAppEnabled: saved.inAppEnabled !== false,
      emailEnabled: saved.emailEnabled !== false,
      digestMode: ['instant', 'daily_wib', 'weekly_wib'].includes(String(saved.digestMode || ''))
        ? String(saved.digestMode)
        : 'daily_wib',
      quietHoursEnabled: Boolean(saved.quietHoursEnabled),
      quietHoursStartWib: String(saved.quietHoursStartWib || '22:00'),
      quietHoursEndWib: String(saved.quietHoursEndWib || '06:00'),
      mutedModules: Array.isArray(saved.mutedModules) ? saved.mutedModules.map(String) : [],
      preferredDensity: String(saved.preferredDensity || prefRow?.display_scale || 'nyaman'),
    };
    const deliveryStats = db
      .prepare(
        `SELECT status, COUNT(*) AS count
         FROM email_logs
         WHERE LOWER(recipient_email) = LOWER(?)
         GROUP BY status`
      )
      .all(user.email) as { status: string; count: number }[];
    res.json({ prefs, deliveryStats, runtime: getEmailRuntimeStatus() });
  });

  app.put('/api/v47/notification-prefs', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const b = req.body ?? {};
    const existing = db.prepare('SELECT notification_prefs_json FROM users WHERE id = ?').get(user.id) as
      | { notification_prefs_json?: string }
      | undefined;
    const cur = parseJsonSafe<Record<string, unknown>>(existing?.notification_prefs_json, {});
    const preferredDensity =
      b.preferredDensity && ['nyaman', 'kompak', 'cetak'].includes(String(b.preferredDensity))
        ? String(b.preferredDensity)
        : String(cur.preferredDensity || 'nyaman');
    const merged = {
      ...cur,
      inAppEnabled: b.inAppEnabled !== false,
      emailEnabled: b.emailEnabled !== false,
      digestMode: ['instant', 'daily_wib', 'weekly_wib'].includes(String(b.digestMode || ''))
        ? String(b.digestMode)
        : String(cur.digestMode || 'daily_wib'),
      quietHoursEnabled: Boolean(b.quietHoursEnabled),
      quietHoursStartWib: String(b.quietHoursStartWib || cur.quietHoursStartWib || '22:00'),
      quietHoursEndWib: String(b.quietHoursEndWib || cur.quietHoursEndWib || '06:00'),
      mutedModules: Array.isArray(b.mutedModules) ? b.mutedModules.map(String) : cur.mutedModules || [],
      preferredDensity,
    };
    db.prepare('UPDATE users SET notification_prefs_json = ? WHERE id = ?').run(JSON.stringify(merged), user.id);
    if (b.preferredDensity && ['nyaman', 'kompak', 'cetak'].includes(String(b.preferredDensity))) {
      db.prepare('UPDATE user_preferences SET display_scale = ?, updated_at = ? WHERE user_id = ?').run(
        preferredDensity,
        new Date().toISOString(),
        user.id
      );
    }
    writeAuditLog(db, user, 'UPDATE_NOTIFICATION_PREFS', 'user', user.id, 'berhasil', `Digest=${merged.digestMode}`);
    res.json({ ok: true, prefs: merged });
  });

  app.post('/api/v47/notifications/digest-preview', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const unread = db
      .prepare('SELECT title, message, category, created_at FROM notifications WHERE user_id = ? AND is_read = 0 ORDER BY created_at DESC LIMIT 8')
      .all(user.id) as { title: string; message: string; category: string; created_at: string }[];
    const itemsHtml =
      unread.length > 0
        ? `<ul style="padding-left:18px;margin:12px 0;">${unread
            .map(
              (n) =>
                `<li style="margin-bottom:8px;"><strong>${n.title}</strong> (${n.category})<br/><span style="color:#475569;font-size:13px;">${n.message}</span></li>`
            )
            .join('')}</ul>`
        : '<p style="color:#475569;">Tidak ada notifikasi belum dibaca saat ini. Semua agenda operasional Anda dalam status terkendali.</p>';
    const subject = `[SATU DPBI] Ringkasan Digest Operasional — ${user.fullName}`;
    const html = wrapBrandedEmailShell(
      subject,
      `<p>Yth. <strong>${user.fullName}</strong>,</p><p>Berikut ringkasan aktivitas terbaru dan antrean tindak lanjut pada akun SATU DPBI Anda:</p>${itemsHtml}`,
      { headline: 'Ringkasan Digest Notifikasi', subheadline: 'Ringkasan Berkala (Asia/Jakarta WIB)' }
    );
    res.json({ ok: true, unreadCount: unread.length, subject, html });
  });

  // ==================== 6. EXCEL / CSV STRUCTURED IMPORT WIZARD ====================
  app.post('/api/v47/import/preview', requireAuth, importUpload.single('file'), async (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!hasPermission(user.permissions, 'personalia', 'create') && !hasPermission(user.permissions, 'sistem', 'manage')) {
      res.status(403).json({ error: 'Anda tidak memiliki izin mengimpor data.', code: 403 });
      return;
    }

    const importType = String(req.body?.importType || 'personnel');
    let parsedRows: Record<string, string>[] = [];

    if (req.file) {
      const nameLower = req.file.originalname.toLowerCase();
      if (nameLower.endsWith('.xlsx')) {
        try {
          const wb = new ExcelJS.Workbook();
          await wb.xlsx.load(req.file.buffer as any);
          const ws = wb.worksheets[0];
          if (ws) {
            const headers: string[] = [];
            ws.getRow(1).eachCell((cell, colNumber) => {
              headers[colNumber] = String(cell.value ?? '').trim().toLowerCase();
            });
            ws.eachRow((row, rowNumber) => {
              if (rowNumber === 1) return;
              const obj: Record<string, string> = {};
              let hasAny = false;
              row.eachCell((cell, colNumber) => {
                const key = headers[colNumber] || `col_${colNumber}`;
                const val = cell.text ? cell.text.trim() : String(cell.value ?? '').trim();
                if (val) hasAny = true;
                obj[key] = val;
              });
              if (hasAny) parsedRows.push(obj);
            });
          }
        } catch (err) {
          res.status(422).json({ error: err instanceof Error ? err.message : 'Gagal membaca berkas Excel .xlsx.', code: 422 });
          return;
        }
      } else {
        const text = req.file.buffer.toString('utf8').replace(/^\uFEFF/, '');
        const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
        if (lines.length >= 2) {
          const sep = lines[0].includes(';') && !lines[0].includes(',') ? ';' : ',';
          const headers = lines[0].split(sep).map((h) => h.trim().replace(/^"|"$/g, '').toLowerCase());
          for (const line of lines.slice(1)) {
            const cols = line.split(sep).map((c) => c.trim().replace(/^"|"$/g, ''));
            const obj: Record<string, string> = {};
            headers.forEach((h, idx) => {
              obj[h] = cols[idx] || '';
            });
            parsedRows.push(obj);
          }
        }
      }
    } else if (Array.isArray(req.body?.rows)) {
      parsedRows = req.body.rows.map((r: Record<string, unknown>) => {
        const out: Record<string, string> = {};
        for (const [k, v] of Object.entries(r)) {
          out[k.toLowerCase()] = String(v ?? '').trim();
        }
        return out;
      });
    }

    if (parsedRows.length === 0) {
      res.status(422).json({ error: 'Tidak ada baris data yang terbaca dari berkas/input.', code: 422 });
      return;
    }

    const db = getDb();
    const existingEmails = new Set(
      (db.prepare('SELECT LOWER(email) AS e FROM personnel').all() as { e: string }[]).map((r) => r.e)
    );
    const seenEmails = new Set<string>();

    const previewRows = parsedRows.slice(0, 500).map((raw, idx) => {
      const fullName = raw.fullname || raw.nama_lengkap || raw.nama || raw['nama lengkap'] || '';
      const email = (raw.email || raw.surel || '').toLowerCase();
      const rawProv = raw.provincecode || raw.kode_provinsi || raw.provinsi || raw.wilayah || '';
      const provCode = normalizeProvinceInput(rawProv);
      const roleCode = ['duta', 'koordinator_wilayah', 'pengurus_nasional', 'sekretariat_nasional', 'alumni'].includes(
        raw.rolecode || raw.role || ''
      )
        ? raw.rolecode || raw.role
        : 'duta';
      const bidang = raw.bidang || 'Bidang Pendidikan & Kebudayaan';
      const phone = raw.phone || raw.telepon || raw.hp || '';
      const schoolName = raw.schoolname || raw.sekolah || raw.instansi || '';
      const regency = raw.regency || raw.kabupaten || raw.kota || '';

      const errors: string[] = [];
      if (fullName.trim().length < 3) errors.push('Nama lengkap minimal 3 karakter');
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errors.push('Format email tidak valid');
      if (!provCode) errors.push(`Provinsi '${rawProv || '-'}' tidak dikenali`);
      if (user.role === 'koordinator_wilayah' && user.provinceCode && provCode && provCode !== user.provinceCode) {
        errors.push('Di luar wilayah provinsi Anda');
      }

      const isDuplicate = email ? existingEmails.has(email) || seenEmails.has(email) : false;
      if (email) seenEmails.add(email);

      const status = errors.length > 0 ? 'error' : isDuplicate ? 'duplicate' : 'valid';
      return {
        rowIndex: idx + 1,
        rowId: `imp-${idx + 1}`,
        status,
        errors: isDuplicate && errors.length === 0 ? ['Email sudah terdaftar / duplikat dalam berkas'] : errors,
        normalized: {
          fullName: fullName.trim(),
          email,
          provinceCode: provCode || '',
          provinceName: provCode ? PROVINCE_BY_CODE.get(provCode)?.name || provCode : '-',
          roleCode,
          bidang,
          phone,
          schoolName,
          regency,
        },
      };
    });

    res.json({
      ok: true,
      importType,
      fileName: req.file?.originalname || 'input-tabel.xlsx',
      totalRows: previewRows.length,
      validCount: previewRows.filter((r) => r.status === 'valid').length,
      duplicateCount: previewRows.filter((r) => r.status === 'duplicate').length,
      errorCount: previewRows.filter((r) => r.status === 'error').length,
      rows: previewRows,
    });
  });

  app.post('/api/v47/import/commit', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!hasPermission(user.permissions, 'personalia', 'create') && !hasPermission(user.permissions, 'sistem', 'manage')) {
      res.status(403).json({ error: 'Anda tidak memiliki izin mengonfirmasi impor data.', code: 403 });
      return;
    }
    const importType = String(req.body?.importType || 'personnel');
    const fileName = String(req.body?.fileName || 'impor-excel.xlsx');
    const rows = Array.isArray(req.body?.rows) ? req.body.rows : [];
    const totalRows = Number(req.body?.totalRows || rows.length);
    const duplicateRows = Number(req.body?.duplicateRows || 0);
    const errorRows = Number(req.body?.errorRows || 0);

    if (rows.length === 0) {
      res.status(422).json({ error: 'Pilih minimal 1 baris valid untuk diimpor.', code: 422 });
      return;
    }

    const db = getDb();
    const now = new Date().toISOString();
    const batchId = `imp-${crypto.randomUUID().slice(0, 8)}`;
    let committed = 0;

    db.exec('BEGIN IMMEDIATE;');
    try {
      for (const r of rows.slice(0, 500)) {
        const norm = (r && typeof r === 'object' ? r : {}) as Record<string, unknown>;
        const fullName = String(norm.fullName || '').trim();
        const email = String(norm.email || '').trim().toLowerCase();
        const provinceCode = normalizeProvinceInput(String(norm.provinceCode || ''));
        if (!fullName || !email || !provinceCode) continue;
        if (user.role === 'koordinator_wilayah' && user.provinceCode && provinceCode !== user.provinceCode) continue;
        const exists = db.prepare('SELECT id FROM personnel WHERE LOWER(email) = ? LIMIT 1').get(email);
        if (exists) continue;

        const persId = crypto.randomUUID();
        const refNo = nextReferenceNumber(db, 'PERS');
        const roleCode = String(norm.roleCode || 'duta');
        const memberNo = assignPersonnelMemberCode(db, roleCode, refNo);
        db.prepare(
          `INSERT INTO personnel (
            id, member_number, reference_number, full_name, email, phone, province_code, regency,
            school_name, batch_id, position_title, bidang, role_code, personnel_status, verification_status,
            docs_checklist_json, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'batch-3', ?, ?, ?, 'aktif', 'menunggu_verifikasi', '{}', ?, ?)`
        ).run(
          persId,
          memberNo,
          refNo,
          fullName,
          email,
          String(norm.phone || ''),
          provinceCode,
          String(norm.regency || ''),
          String(norm.schoolName || ''),
          ROLE_LABELS[roleCode as RoleCode] || 'Duta Pelajar',
          String(norm.bidang || 'Bidang Pendidikan & Kebudayaan'),
          roleCode,
          now,
          now
        );
        committed += 1;
      }

      db.prepare(
        `INSERT INTO excel_import_logs (
          id, import_type, file_name, total_rows, valid_rows, duplicate_rows, error_rows, committed_rows, status, summary_note, actor_id, actor_name, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'dikonfirmasi', ?, ?, ?, ?)`
      ).run(
        batchId,
        importType,
        fileName,
        totalRows,
        rows.length,
        duplicateRows,
        errorRows,
        committed,
        `Impor atomik ${committed} data ${importType} selesai.`,
        user.id,
        user.fullName,
        now
      );
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }

    writeAuditLog(db, user, 'COMMIT_EXCEL_IMPORT', 'personnel', batchId, 'berhasil', `${committed} baris disimpan dari ${fileName}`, {
      after: { batchId, committed, fileName },
      riskLevel: 'medium',
    });
    res.status(201).json({ ok: true, batchId, committedRows: committed });
  });

  app.get('/api/v47/import/history', requireAuth, (_req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const logs = db.prepare('SELECT * FROM excel_import_logs ORDER BY created_at DESC LIMIT 50').all();
    res.json({ logs });
  });

  // ==================== 7. SAFE AI WRITING ASSISTANT (SERVER-SIDE ONLY + PII REDACTED) ====================
  app.post('/api/v47/writing-assistant/draft', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    const kind = String(req.body?.kind || 'surat_resmi');
    const topic = redactPiiText(String(req.body?.topic || '').trim());
    const context = redactPiiText(String(req.body?.context || '').trim());
    const tone = String(req.body?.tone || 'formal_kenegaraan');

    if (topic.length < 6) {
      res.status(422).json({ error: 'Topik atau inti draf minimal 6 karakter wajib diisi.', code: 422 });
      return;
    }

    const aiDisclaimer =
      'Draf bantu wajib ditinjau manusia sebelum disahkan. Jangan pernah mencantumkan nomor surat, dasar hukum, atau nama penandatangan tanpa verifikasi resmi.';

    const apiKey = (process.env.GEMINI_API_KEY || '').trim();
    if (apiKey) {
      try {
        const ai = new GoogleGenAI({
          apiKey,
          httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
        });
        const response = await ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: [
            `Anda adalah asisten tata naskah resmi Duta Pelajar Berbudaya Indonesia (DPBI) berbahasa Indonesia baku (EYD/PUEBI).`,
            `Tugas: Susun draf awal untuk jenis dokumen/konten "${kind}" dengan gaya bahasa "${tone}".`,
            `ATURAN KERAS: Jangan pernah mengarang nomor surat, nama orang nyata, NIK, nomor telepon, dasar hukum fiktif, atau klaim persetujuan. Gunakan placeholder seperti [NOMOR_DOKUMEN_RESMI], [NAMA_PEJABAT_BERWENANG], [DASAR_KEGIATAN_PERLU_VERIFIKASI] jika perlu.`,
            `Topik (sudah disamarkan PII): ${topic}`,
            context ? `Konteks tambahan: ${context}` : '',
          ]
            .filter(Boolean)
            .join('\n'),
        });
        const draftText = String(response.text || '').trim();
        if (draftText) {
          writeAuditLog(getDb(), user, 'AI_DRAFT_ASSISTANT', 'writing_assistant', kind, 'berhasil', 'gemini-4-hydrogen (PII redacted)');
          res.json({ ok: true, mode: 'gemini_live', model: 'gemini-4-hydrogen', draftText, redactedTopic: topic, aiDisclaimer });
          return;
        }
      } catch {
        // fallback cleanly to structured official template below
      }
    }

    const templateLines = [
      `PERIHAL: ${topic.toUpperCase()}`,
      '',
      'Yth. [NAMA_TUJUAN / PEJABAT_BERWENANG]',
      'di Tempat',
      '',
      'Dengan hormat,',
      `Sehubungan dengan rencana pelaksanaan agenda "${topic}" pada lingkup ${user.provinceName || 'Nasional'} Duta Pelajar Berbudaya Indonesia (DPBI), bersama ini kami sampaikan kerangka usulan/naskah awal sebagai berikut:`,
      '',
      `1. Latar Belakang & Tujuan: ${context || '[ISI_TUJUAN_DAN_URGENSI_KEGIATAN_PERLU_VERIFIKASI]'}`,
      '2. Waktu & Tempat Pelaksanaan: [HARI_TANGGAL_WIB], bertempat di [LOKASI_PERLU_VERIFIKASI]',
      '3. Penanggung Jawab & Sasaran Peserta: [NAMA_PENANGGUNG_JAWAB] · [JUMLAH_PESERTA_PERLU_VERIFIKASI]',
      '',
      'Demikian naskah draf awal ini kami sampaikan. Nomor surat resmi, dasar rujukan, dan pengesahan akan ditetapkan setelah pemeriksaan pimpinan berwenang.',
      '',
      'Hormat kami,',
      '[JABATAN_PENANDATANGAN_PERLU_VERIFIKASI]',
    ];
    writeAuditLog(getDb(), user, 'AI_DRAFT_ASSISTANT', 'writing_assistant', kind, 'berhasil', 'template_fallback (PII redacted)');
    res.json({
      ok: true,
      mode: 'template_fallback',
      model: null,
      draftText: templateLines.join('\n'),
      redactedTopic: topic,
      aiDisclaimer,
    });
  });

  // ==================== 8. DYNAMIC PUBLIC FORMS & SUBMISSIONS ====================
  app.get('/api/public/forms', (_req, res: Response) => {
    const db = getDb();
    const rows = db
      .prepare("SELECT id, slug, title, category, description, fields_json, quota, opens_at, closes_at, province_code FROM dynamic_forms WHERE status = 'aktif' AND is_public = 1 ORDER BY created_at DESC")
      .all() as Record<string, unknown>[];
    res.json({
      forms: rows.map((f) => ({
        id: String(f.id),
        slug: String(f.slug),
        title: String(f.title),
        category: String(f.category),
        description: String(f.description || ''),
        fields: parseJsonSafe(f.fields_json, []),
        quota: f.quota ? Number(f.quota) : null,
        opensAt: f.opens_at ? String(f.opens_at) : null,
        closesAt: f.closes_at ? String(f.closes_at) : null,
        provinceCode: f.province_code ? String(f.province_code) : null,
      })),
    });
  });

  app.get('/api/public/forms/:slug', (req, res: Response) => {
    const db = getDb();
    const row = db
      .prepare("SELECT * FROM dynamic_forms WHERE slug = ? AND status = 'aktif' AND is_public = 1 LIMIT 1")
      .get(String(req.params.slug)) as Record<string, unknown> | undefined;
    if (!row) {
      res.status(404).json({ error: 'Formulir publik tidak ditemukan atau sudah ditutup.', code: 404 });
      return;
    }
    res.json({
      form: {
        id: String(row.id),
        slug: String(row.slug),
        title: String(row.title),
        category: String(row.category),
        description: String(row.description || ''),
        fields: parseJsonSafe(row.fields_json, []),
        quota: row.quota ? Number(row.quota) : null,
        provinceCode: row.province_code ? String(row.province_code) : null,
      },
    });
  });

  app.post('/api/public/forms/:slug/submit', async (req: Request, res: Response) => {
    const throttle = checkGenericThrottle(`pubform:${req.ip || 'local'}:${req.params.slug}`, 10, 15 * 60_000);
    if (!throttle.allowed) {
      res.status(429).json({ error: `Terlalu banyak pengiriman formulir. Coba lagi dalam ${throttle.retryAfterSec} detik.` });
      return;
    }
    const db = getDb();
    const form = db
      .prepare("SELECT * FROM dynamic_forms WHERE slug = ? AND status = 'aktif' AND is_public = 1 LIMIT 1")
      .get(String(req.params.slug)) as Record<string, unknown> | undefined;
    if (!form) {
      res.status(404).json({ error: 'Formulir tidak aktif atau tidak ditemukan.' });
      return;
    }

    const b = req.body ?? {};
    const applicantName = String(b.applicantName || b.submitterName || '').trim();
    const applicantEmail = String(b.applicantEmail || b.submitterEmail || '').trim().toLowerCase();
    const applicantPhone = String(b.applicantPhone || '').trim();
    const provinceCode = normalizeProvinceInput(String(b.provinceCode || ''));
    const answers = (b.answers && typeof b.answers === 'object' ? b.answers : {}) as Record<string, unknown>;

    if (applicantName.length < 3 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(applicantEmail)) {
      res.status(422).json({ error: 'Nama lengkap dan alamat email valid wajib diisi.', code: 422 });
      return;
    }

    const fields = parseJsonSafe<{ key: string; label: string; required?: boolean }[]>(form.fields_json, []);
    for (const f of fields) {
      if (f.required && !String(answers[f.key] ?? '').trim()) {
        res.status(422).json({ error: `Isian "${f.label}" wajib dilengkapi.`, code: 422 });
        return;
      }
    }

    const subId = crypto.randomUUID();
    const subCode = `FRM-${new Date().getFullYear()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const now = new Date().toISOString();

    db.prepare(
      `INSERT INTO dynamic_form_submissions (
        id, form_id, submission_code, applicant_name, applicant_email, applicant_phone, province_code, answers_json, status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'diterima', ?, ?)`
    ).run(subId, String(form.id), subCode, applicantName, applicantEmail, applicantPhone, provinceCode, JSON.stringify(answers), now, now);

    await sendTransactionalEmail(db, {
      templateCode: 'konfirmasi_pendaftaran_kegiatan',
      toEmail: applicantEmail,
      toName: applicantName,
      referenceCode: subCode,
      namaProgram: String(form.title),
      fallbackSubject: `[SATU DPBI] Bukti Pendaftaran ${String(form.title)} (${subCode})`,
      fallbackBody: `Yth. ${applicantName},\n\nPengiriman formulir "${String(form.title)}" Anda telah tercatat dengan nomor referensi ${subCode}.`,
    });

    res.status(201).json({ ok: true, submissionCode: subCode, status: 'diterima' });
  });

  app.get('/api/v47/forms', requireAuth, (_req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const forms = db
      .prepare(
        `SELECT df.*, (SELECT COUNT(*) FROM dynamic_form_submissions dfs WHERE dfs.form_id = df.id) AS submission_count
         FROM dynamic_forms df ORDER BY df.created_at DESC`
      )
      .all() as Record<string, unknown>[];
    res.json({
      forms: forms.map((f) => ({
        id: String(f.id),
        slug: String(f.slug),
        title: String(f.title),
        category: String(f.category),
        description: String(f.description || ''),
        fields: parseJsonSafe(f.fields_json, []),
        status: String(f.status),
        requiresReview: true,
        provinceScope: f.province_code ? String(f.province_code) : null,
        submissionCount: Number(f.submission_count || 0),
        createdByName: String(f.created_by_name),
        createdAt: String(f.created_at),
        updatedAt: String(f.updated_at),
      })),
    });
  });

  app.post('/api/v47/forms', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!['super_admin', 'wakil_super_admin', 'sekretariat_nasional', 'pengurus_nasional', 'koordinator_wilayah'].includes(user.role)) {
      res.status(403).json({ error: 'Tidak memiliki izin membuat formulir dinamis.', code: 403 });
      return;
    }
    const b = req.body ?? {};
    const title = String(b.title || '').trim();
    if (!title) {
      res.status(422).json({ error: 'Judul formulir wajib diisi.' });
      return;
    }
    const db = getDb();
    const id = `df-${crypto.randomUUID().slice(0, 8)}`;
    const slug = `${toSlug(String(b.slug || title), 'form')}-${crypto.randomBytes(2).toString('hex')}`;
    const now = new Date().toISOString();
    const fields = Array.isArray(b.fields) ? b.fields : [];
    const status = ['draft', 'aktif', 'ditutup'].includes(String(b.status)) ? String(b.status) : 'aktif';
    db.prepare(
      `INSERT INTO dynamic_forms (id, slug, title, category, description, fields_json, status, is_public, quota, province_code, created_by_id, created_by_name, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      slug,
      title,
      String(b.category || 'kegiatan'),
      String(b.description || ''),
      JSON.stringify(fields),
      status,
      b.quota ? Number(b.quota) : null,
      user.role === 'koordinator_wilayah' ? user.provinceCode : b.provinceScope ? String(b.provinceScope) : null,
      user.id,
      user.fullName,
      now,
      now
    );
    writeAuditLog(db, user, 'CREATE_DYNAMIC_FORM', 'dynamic_forms', slug, 'berhasil', title);
    res.status(201).json({ ok: true, id, slug });
  });

  app.get('/api/v47/forms/:id/submissions', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!['super_admin', 'wakil_super_admin', 'sekretariat_nasional', 'pengurus_nasional', 'koordinator_wilayah'].includes(user.role)) {
      res.status(403).json({ error: 'Akses ditolak.', code: 403 });
      return;
    }
    const db = getDb();
    const rows = db
      .prepare('SELECT * FROM dynamic_form_submissions WHERE form_id = ? ORDER BY created_at DESC LIMIT 200')
      .all(String(req.params.id)) as Record<string, unknown>[];
    res.json({
      submissions: rows.map((r) => ({
        id: String(r.id),
        formId: String(r.form_id),
        referenceCode: String(r.submission_code),
        submitterName: String(r.applicant_name),
        submitterEmail: String(r.applicant_email),
        provinceCode: r.province_code ? String(r.province_code) : null,
        answers: parseJsonSafe(r.answers_json, {}),
        status: String(r.status),
        reviewNote: String(r.reviewer_note || ''),
        createdAt: String(r.created_at),
      })),
    });
  });

  app.get('/api/v47/forms/:id/export-csv', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!['super_admin', 'wakil_super_admin', 'sekretariat_nasional', 'pengurus_nasional'].includes(user.role)) {
      res.status(403).json({ error: 'Akses ekspor ditolak.', code: 403 });
      return;
    }
    const db = getDb();
    const rows = db
      .prepare('SELECT * FROM dynamic_form_submissions WHERE form_id = ? ORDER BY created_at DESC')
      .all(String(req.params.id)) as Record<string, unknown>[];
    const header = ['Kode', 'Nama', 'Email', 'Provinsi', 'Status', 'Waktu', 'Jawaban'];
    const lines = [
      header.map((h) => csvSafeCell(h)).join(','),
      ...rows.map((r) =>
        [
          r.submission_code,
          r.applicant_name,
          r.applicant_email,
          r.province_code || '-',
          r.status,
          r.created_at,
          r.answers_json,
        ]
          .map((c) => csvSafeCell(String(c ?? '')))
          .join(',')
      ),
    ];
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="formulir-${String(req.params.id)}.csv"`);
    res.send('\uFEFF' + lines.join('\r\n'));
  });

  // ==================== 9. PARTNER / SPONSOR PORTAL ====================
  app.post('/api/public/partner/submit', async (req: Request, res: Response) => {
    const throttle = checkGenericThrottle(`partner:${req.ip || 'local'}`, 8, 15 * 60_000);
    if (!throttle.allowed) {
      res.status(429).json({ error: `Terlalu banyak pengajuan kemitraan. Coba lagi dalam ${throttle.retryAfterSec} detik.` });
      return;
    }
    const b = req.body ?? {};
    const orgName = String(b.organizationName || b.orgName || '').trim();
    const contactName = String(b.contactName || '').trim();
    const contactEmail = String(b.contactEmail || '').trim().toLowerCase();
    const title = String(b.title || '').trim();
    const summary = String(b.summary || '').trim();
    if (!orgName || !contactName || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contactEmail) || !title || summary.length < 15) {
      res.status(422).json({ error: 'Nama instansi, narahubung, email sah, judul, dan ringkasan kerja sama (min. 15 karakter) wajib diisi.' });
      return;
    }

    const db = getDb();
    const id = crypto.randomUUID();
    const trackingCode = `MTR-${new Date().getFullYear()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const accessToken = crypto.randomBytes(8).toString('hex').toUpperCase();
    const now = new Date().toISOString();

    db.prepare(
      `INSERT INTO partner_proposals (
        id, reference_code, org_name, contact_name, contact_email, contact_phone, sector, province_code,
        title, summary, status, collaboration_progress, access_token_hash, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'diajukan', 'Proposal diterima sistem dan menunggu peninjauan tim kemitraan DPBI.', ?, ?, ?)`
    ).run(
      id,
      trackingCode,
      orgName,
      contactName,
      contactEmail,
      String(b.contactPhone || ''),
      String(b.partnershipType || b.sector || 'Pendidikan & Kebudayaan'),
      normalizeProvinceInput(String(b.provinceCode || '')),
      title,
      summary,
      sha256(accessToken),
      now,
      now
    );

    await sendTransactionalEmail(db, {
      templateCode: 'konfirmasi_kemitraan',
      toEmail: contactEmail,
      toName: contactName,
      referenceCode: trackingCode,
      namaProgram: title,
      fallbackSubject: `[SATU DPBI] Konfirmasi Pengajuan Kemitraan (${trackingCode})`,
      fallbackBody: `Yth. ${contactName} (${orgName}),\n\nUsulan kemitraan "${title}" telah dicatat dengan kode pelacakan ${trackingCode} dan kode akses status ${accessToken}.`,
    });

    res.status(201).json({ ok: true, trackingCode, accessToken, status: 'diajukan' });
  });

  app.get('/api/public/partner/status', (req: Request, res: Response) => {
    const code = String(req.query.code || '').trim().toUpperCase();
    const token = String(req.query.token || '').trim().toUpperCase();
    if (!code || !token) {
      res.status(422).json({ error: 'Masukkan kode pelacakan kemitraan dan token akses.' });
      return;
    }
    const db = getDb();
    const row = db
      .prepare('SELECT reference_code, org_name, title, sector, status, collaboration_progress, public_milestone_note, assigned_pic_name, access_token_hash, updated_at FROM partner_proposals WHERE UPPER(reference_code) = ? LIMIT 1')
      .get(code) as Record<string, unknown> | undefined;
    if (!row || String(row.access_token_hash) !== sha256(token)) {
      res.status(404).json({ error: 'Kombinasi kode pelacakan dan token tidak ditemukan.' });
      return;
    }
    res.json({
      proposal: {
        trackingCode: String(row.reference_code),
        organizationName: String(row.org_name),
        title: String(row.title),
        sector: String(row.sector),
        status: String(row.status),
        progressNote: String(row.collaboration_progress),
        publicMilestoneNote: String(row.public_milestone_note || ''),
        picName: row.assigned_pic_name ? String(row.assigned_pic_name) : 'Sekretariat Kemitraan DPBI',
        updatedAt: String(row.updated_at),
      },
    });
  });

  app.get('/api/v47/partners', requireAuth, (_req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const rows = db.prepare('SELECT * FROM partner_proposals ORDER BY created_at DESC LIMIT 120').all() as Record<string, unknown>[];
    res.json({
      partners: rows.map((r) => ({
        id: String(r.id),
        trackingCode: String(r.reference_code),
        organizationName: String(r.org_name),
        contactName: String(r.contact_name),
        contactEmail: String(r.contact_email),
        contactPhone: String(r.contact_phone || ''),
        partnershipType: String(r.sector),
        provinceCode: r.province_code ? String(r.province_code) : null,
        title: String(r.title),
        summary: String(r.summary),
        proposedStartDate: null,
        status: String(r.status),
        picName: r.assigned_pic_name ? String(r.assigned_pic_name) : null,
        decisionNote: String(r.collaboration_progress || ''),
        createdAt: String(r.created_at),
        updatedAt: String(r.updated_at),
      })),
    });
  });

  app.patch('/api/v47/partners/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!['super_admin', 'wakil_super_admin', 'sekretariat_nasional', 'pengurus_nasional'].includes(user.role)) {
      res.status(403).json({ error: 'Akses ditolak.', code: 403 });
      return;
    }
    const db = getDb();
    const id = String(req.params.id);
    const b = req.body ?? {};
    const now = new Date().toISOString();
    db.prepare(
      `UPDATE partner_proposals SET
        status = COALESCE(?, status),
        collaboration_progress = COALESCE(?, collaboration_progress),
        public_milestone_note = COALESCE(?, public_milestone_note),
        assigned_pic_name = COALESCE(?, assigned_pic_name),
        updated_at = ?
       WHERE id = ?`
    ).run(
      b.status ? String(b.status) : null,
      b.decisionNote !== undefined ? String(b.decisionNote) : null,
      b.publicMilestoneNote !== undefined ? String(b.publicMilestoneNote) : null,
      b.picName !== undefined ? String(b.picName) : null,
      now,
      id
    );
    writeAuditLog(db, user, 'UPDATE_PARTNER_PROPOSAL', 'partner_proposals', id, 'berhasil', `Status: ${b.status || 'updated'}`);
    res.json({ ok: true });
  });

  // ==================== 10. DUTA PORTFOLIO & ALUMNI CONSENT / RETENTION ====================
  app.get('/api/public/portfolios', (_req, res: Response) => {
    const db = getDb();
    const rows = db
      .prepare(
        "SELECT id, author_name, province_code, title, category, description, evidence_url, achieved_at, is_featured FROM duta_portfolios WHERE moderation_status = 'disetujui' AND consent_public = 1 ORDER BY is_featured DESC, achieved_at DESC LIMIT 60"
      )
      .all() as Record<string, unknown>[];
    res.json({
      portfolios: rows.map((p) => ({
        id: String(p.id),
        displayName: String(p.author_name),
        provinceCode: p.province_code ? String(p.province_code) : null,
        provinceName: p.province_code ? PROVINCE_BY_CODE.get(String(p.province_code))?.name ?? null : 'Nasional',
        title: String(p.title),
        category: String(p.category),
        description: String(p.description),
        evidenceUrl: String(p.evidence_url || ''),
        achievedAt: String(p.achieved_at),
        isFeatured: Number(p.is_featured || 0) === 1,
      })),
    });
  });

  app.get('/api/v47/portfolios', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const rows = db
      .prepare(
        user.role === 'duta' || user.role === 'alumni'
          ? 'SELECT * FROM duta_portfolios WHERE user_id = ? ORDER BY created_at DESC'
          : user.role === 'koordinator_wilayah' && user.provinceCode
          ? 'SELECT * FROM duta_portfolios WHERE province_code = ? ORDER BY created_at DESC'
          : 'SELECT * FROM duta_portfolios ORDER BY created_at DESC LIMIT 120'
      )
      .all(...(user.role === 'duta' || user.role === 'alumni' ? [user.id] : user.role === 'koordinator_wilayah' && user.provinceCode ? [user.provinceCode] : [])) as Record<string, unknown>[];
    res.json({ portfolios: rows });
  });

  app.post('/api/v47/portfolios', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    const b = req.body ?? {};
    const title = String(b.title || '').trim();
    const description = String(b.description || '').trim();
    const consentPublic = b.consentPublic === true || b.consent_public === true;
    if (!title || description.length < 15) {
      res.status(422).json({ error: 'Judul prestasi/portofolio dan deskripsi (min. 15 karakter) wajib diisi.' });
      return;
    }
    const db = getDb();
    const id = `prt-${crypto.randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO duta_portfolios (
        id, personnel_id, user_id, author_name, province_code, title, category, description, evidence_url, achieved_at, consent_public, moderation_status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'menunggu', ?, ?)`
    ).run(
      id,
      user.personnelId,
      user.id,
      user.fullName,
      user.provinceCode || null,
      title,
      String(b.category || 'Prestasi Budaya'),
      description,
      String(b.evidenceUrl || ''),
      String(b.achievedAt || now.slice(0, 10)),
      consentPublic ? 1 : 0,
      now,
      now
    );
    if (user.personnelId && consentPublic) {
      db.prepare('UPDATE personnel SET public_consent_granted = 1 WHERE id = ?').run(user.personnelId);
    }
    writeAuditLog(db, user, 'SUBMIT_DUTA_PORTFOLIO', 'duta_portfolios', id, 'berhasil', title);
    res.status(201).json({ ok: true, id, moderationStatus: 'menunggu' });
  });

  app.patch('/api/v47/portfolios/:id/moderate', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!['super_admin', 'wakil_super_admin', 'sekretariat_nasional', 'pengurus_nasional', 'koordinator_wilayah'].includes(user.role)) {
      res.status(403).json({ error: 'Tidak memiliki izin memoderasi portofolio.', code: 403 });
      return;
    }
    const db = getDb();
    const id = String(req.params.id);
    const row = db.prepare('SELECT * FROM duta_portfolios WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!row) {
      res.status(404).json({ error: 'Portofolio tidak ditemukan.' });
      return;
    }
    if (user.role === 'koordinator_wilayah' && row.province_code !== user.provinceCode) {
      res.status(403).json({ error: 'Koordinator Wilayah hanya dapat memoderasi portofolio di provinsinya.' });
      return;
    }
    const status = ['disetujui', 'ditolak', 'menunggu'].includes(String(req.body?.status)) ? String(req.body.status) : 'disetujui';
    if (status === 'disetujui' && Number(row.consent_public || 0) !== 1) {
      res.status(422).json({ error: 'Portofolio belum memiliki persetujuan publik eksplisit dari Duta bersangkutan.' });
      return;
    }
    db.prepare('UPDATE duta_portfolios SET moderation_status = ?, moderator_note = ?, is_featured = ?, updated_at = ? WHERE id = ?').run(
      status,
      String(req.body?.note || ''),
      req.body?.isFeatured ? 1 : 0,
      new Date().toISOString(),
      id
    );
    writeAuditLog(db, user, 'MODERATE_DUTA_PORTFOLIO', 'duta_portfolios', id, 'berhasil', status);
    res.json({ ok: true, status });
  });

  app.get('/api/v47/alumni/retention', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const pRow = user.personnelId
      ? (db.prepare('SELECT public_consent_granted, member_number, batch_id FROM personnel WHERE id = ?').get(user.personnelId) as Record<string, unknown> | undefined)
      : undefined;
    const windowInfo = user.alumniAccessExpiresAt ? calculateAlumniWindow(user.alumniAccessExpiresAt) : null;
    res.json({
      role: user.role,
      retentionWindowDays: 30,
      alumniAccessExpiresAt: user.alumniAccessExpiresAt,
      windowInfo,
      publicConsentGranted: Number(pRow?.public_consent_granted || 0) === 1,
      memberNumber: pRow?.member_number || null,
    });
  });

  app.put('/api/v47/alumni/consent', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const granted = Boolean(req.body?.publicConsentGranted);
    if (user.personnelId) {
      db.prepare('UPDATE personnel SET public_consent_granted = ?, updated_at = ? WHERE id = ?').run(
        granted ? 1 : 0,
        new Date().toISOString(),
        user.personnelId
      );
    }
    db.prepare('UPDATE duta_portfolios SET consent_public = ?, updated_at = ? WHERE user_id = ?').run(
      granted ? 1 : 0,
      new Date().toISOString(),
      user.id
    );
    writeAuditLog(db, user, 'UPDATE_PUBLIC_CONSENT', 'personnel', user.personnelId || user.id, 'berhasil', `consent=${granted}`);
    res.json({ ok: true, publicConsentGranted: granted });
  });

  // ==================== 11. BLOG CMS, CURATED GALLERY, TICKET-TO-FAQ & PROGRAM ENRICHMENT ====================
  app.get('/api/public/blog', (_req, res: Response) => {
    const db = getDb();
    const rows = db
      .prepare("SELECT id, slug, title, category, excerpt, thumbnail_url, author_name, published_at, province_code FROM blog_posts WHERE status = 'diterbitkan' ORDER BY published_at DESC, created_at DESC LIMIT 60")
      .all() as Record<string, unknown>[];
    res.json({ posts: rows });
  });

  app.get('/api/public/blog/:slug', (req, res: Response) => {
    const db = getDb();
    const post = db
      .prepare("SELECT * FROM blog_posts WHERE slug = ? AND status = 'diterbitkan' LIMIT 1")
      .get(String(req.params.slug)) as Record<string, unknown> | undefined;
    if (!post) {
      res.status(404).json({ error: 'Artikel berita tidak ditemukan.' });
      return;
    }
    res.json({ post });
  });

  app.get('/api/v47/blog', requireAuth, (_req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    res.json({ posts: db.prepare('SELECT * FROM blog_posts ORDER BY created_at DESC LIMIT 100').all() });
  });

  app.post('/api/v47/blog', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!['super_admin', 'wakil_super_admin', 'sekretariat_nasional', 'pengurus_nasional'].includes(user.role)) {
      res.status(403).json({ error: 'Tidak memiliki izin mengelola artikel berita.', code: 403 });
      return;
    }
    const b = req.body ?? {};
    const title = String(b.title || '').trim();
    const body = String(b.bodyMarkdown || b.content || '').trim();
    if (!title || body.length < 20) {
      res.status(422).json({ error: 'Judul dan isi artikel (min. 20 karakter) wajib diisi.' });
      return;
    }
    const db = getDb();
    const id = `blg-${crypto.randomUUID().slice(0, 8)}`;
    const slug = `${toSlug(String(b.slug || title), 'berita')}-${crypto.randomBytes(2).toString('hex')}`;
    const status = ['draft', 'ditinjau', 'diterbitkan', 'arsip'].includes(String(b.status)) ? String(b.status) : 'diterbitkan';
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO blog_posts (id, slug, title, category, excerpt, body_markdown, thumbnail_url, seo_title, seo_description, author_id, author_name, status, published_at, province_code, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      slug,
      title,
      String(b.category || 'Berita Organisasi'),
      String(b.excerpt || body.slice(0, 180)),
      body,
      String(b.coverImageUrl || ''),
      String(b.seoTitle || title),
      String(b.seoDescription || b.excerpt || body.slice(0, 150)),
      user.id,
      user.fullName,
      status,
      status === 'diterbitkan' ? now : null,
      b.provinceCode ? String(b.provinceCode) : null,
      now,
      now
    );
    writeAuditLog(db, user, 'PUBLISH_BLOG_POST', 'blog_posts', slug, 'berhasil', title);
    res.status(201).json({ ok: true, id, slug, status });
  });

  app.get('/api/public/gallery', (_req, res: Response) => {
    const db = getDb();
    const rows = db
      .prepare("SELECT id, title, caption, program_slug, province_code, image_url, photo_credit, usage_rights, created_at FROM curated_gallery WHERE is_public = 1 AND moderation_status = 'disetujui' AND pii_screened = 1 ORDER BY created_at DESC LIMIT 80")
      .all() as Record<string, unknown>[];
    res.json({
      items: rows.map((r) => ({
        ...r,
        provinceName: r.province_code ? PROVINCE_BY_CODE.get(String(r.province_code))?.name ?? null : 'Nasional',
      })),
    });
  });

  app.get('/api/v47/gallery', requireAuth, (_req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    res.json({ items: db.prepare('SELECT * FROM curated_gallery ORDER BY created_at DESC LIMIT 100').all() });
  });

  app.post('/api/v47/gallery', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!['super_admin', 'wakil_super_admin', 'sekretariat_nasional', 'pengurus_nasional', 'koordinator_wilayah'].includes(user.role)) {
      res.status(403).json({ error: 'Akses ditolak.', code: 403 });
      return;
    }
    const b = req.body ?? {};
    const title = String(b.title || '').trim();
    const imageUrl = String(b.imageUrl || '').trim();
    if (!title || !imageUrl) {
      res.status(422).json({ error: 'Judul dan URL/path foto terkurasi wajib diisi.' });
      return;
    }
    const db = getDb();
    const id = `gal-${crypto.randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();
    const piiScreened = b.piiScreened !== false ? 1 : 0;
    const isAdmin = ['super_admin', 'wakil_super_admin', 'sekretariat_nasional'].includes(user.role);
    db.prepare(
      `INSERT INTO curated_gallery (id, title, caption, program_slug, province_code, image_url, photo_credit, pii_screened, moderation_status, is_public, uploaded_by_id, uploaded_by_name, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      title,
      String(b.caption || ''),
      b.programSlug ? String(b.programSlug) : null,
      b.provinceCode ? String(b.provinceCode) : user.provinceCode || null,
      imageUrl,
      String(b.photoCredit || user.fullName),
      piiScreened,
      isAdmin && piiScreened ? 'disetujui' : 'menunggu',
      isAdmin && piiScreened ? 1 : 0,
      user.id,
      user.fullName,
      now,
      now
    );
    writeAuditLog(db, user, 'CREATE_GALLERY_ITEM', 'curated_gallery', id, 'berhasil', title);
    res.status(201).json({ ok: true, id });
  });

  app.get('/api/public/faq', (_req, res: Response) => {
    const db = getDb();
    const rows = db
      .prepare("SELECT id, question, answer, category, created_at FROM faq_candidates WHERE status = 'disetujui' ORDER BY approved_at DESC, created_at DESC LIMIT 60")
      .all();
    res.json({ faqs: rows });
  });

  app.get('/api/v47/faq', requireAuth, (_req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    res.json({ faqs: db.prepare('SELECT * FROM faq_candidates ORDER BY created_at DESC LIMIT 100').all() });
  });

  app.post('/api/v47/tickets/:id/promote-faq', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!['super_admin', 'wakil_super_admin', 'sekretariat_nasional'].includes(user.role)) {
      res.status(403).json({ error: 'Hanya staf bantuan/sekretariat yang dapat mempromosikan tiket ke FAQ.', code: 403 });
      return;
    }
    const db = getDb();
    const ticketId = String(req.params.id);
    const ticket = db.prepare('SELECT * FROM support_tickets WHERE id = ?').get(ticketId) as Record<string, unknown> | undefined;
    if (!ticket) {
      res.status(404).json({ error: 'Tiket tidak ditemukan.' });
      return;
    }
    const b = req.body ?? {};
    const cleanQ = redactPiiText(String(b.question || ticket.title || '').trim());
    const cleanA = redactPiiText(String(b.answer || ticket.resolution_note || ticket.description || '').trim());
    if (!cleanQ || !cleanA) {
      res.status(422).json({ error: 'Pertanyaan dan jawaban bebas PII wajib diisi.' });
      return;
    }
    const id = `faq-${crypto.randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();
    const approveNow = b.approveNow === true && user.role === 'super_admin';
    db.prepare(
      `INSERT INTO faq_candidates (id, source_ticket_id, question, answer, category, pii_scrubbed, status, approved_by_name, approved_at, created_by_name, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      ticketId,
      cleanQ,
      cleanA,
      String(b.category || ticket.category || 'Umum'),
      approveNow ? 'disetujui' : 'menunggu_persetujuan',
      approveNow ? user.fullName : null,
      approveNow ? now : null,
      user.fullName,
      now,
      now
    );
    writeAuditLog(db, user, 'PROMOTE_TICKET_TO_FAQ', 'faq_candidates', id, 'berhasil', `Dari tiket ${String(ticket.ticket_number || ticketId)}`);
    res.status(201).json({ ok: true, id, status: approveNow ? 'disetujui' : 'menunggu_persetujuan' });
  });

  app.get('/api/public/programs/:slug', (req, res: Response) => {
    const db = getDb();
    const prog = db
      .prepare('SELECT * FROM flagship_programs WHERE slug = ? LIMIT 1')
      .get(String(req.params.slug)) as Record<string, unknown> | undefined;
    if (!prog) {
      res.status(404).json({ error: 'Program tidak ditemukan.' });
      return;
    }
    const gallery = db
      .prepare("SELECT id, title, caption, image_url, photo_credit FROM curated_gallery WHERE program_slug = ? AND is_public = 1 AND moderation_status = 'disetujui' LIMIT 6")
      .all(String(prog.slug));
    res.json({
      program: {
        ...prog,
        milestones: parseJsonSafe(prog.milestones_json, []),
        partners: parseJsonSafe(prog.partners_json, []),
      },
      gallery,
    });
  });

  // ==================== 12. IMPACT ANALYTICS, REGIONAL BENCHMARKS & SEALED SNAPSHOTS ====================
  const buildImpactPayload = (db: ReturnType<typeof getDb>) => {
    const provs = db
      .prepare(
        `SELECT pr.code, pr.name, pr.island, pr.status,
          (SELECT COUNT(*) FROM personnel p WHERE p.province_code = pr.code AND p.role_code = 'duta' AND p.personnel_status = 'aktif') AS active_duta_count,
          (SELECT COUNT(*) FROM proposals prop WHERE prop.province_code = pr.code AND prop.soft_deleted_at IS NULL) AS proposal_count,
          (SELECT COUNT(*) FROM lkl_reports l WHERE l.province_code = pr.code AND l.soft_deleted_at IS NULL) AS lkl_count,
          (SELECT COUNT(*) FROM coordinator_reports cr WHERE cr.province_code = pr.code AND cr.report_type = 'bulanan') AS monthly_report_submitted,
          (SELECT COUNT(*) FROM coordinator_reports cr WHERE cr.province_code = pr.code AND cr.report_type = 'akhir') AS final_report_submitted
         FROM provinces pr
         ORDER BY pr.name ASC`
      )
      .all() as Record<string, unknown>[];
    const proposalStats = db
      .prepare("SELECT status, COUNT(*) AS c FROM proposals WHERE soft_deleted_at IS NULL GROUP BY status")
      .all() as { status: string; c: number }[];
    const lklStats = db
      .prepare("SELECT status, COUNT(*) AS c, COALESCE(SUM(participant_count), 0) AS participants FROM lkl_reports WHERE soft_deleted_at IS NULL GROUP BY status")
      .all() as { status: string; c: number; participants: number }[];
    const ticketRows = db
      .prepare("SELECT status, priority, created_at, first_staff_reply_at, resolved_at FROM support_tickets")
      .all() as Record<string, unknown>[];

    const totalBeneficiaries = lklStats
      .filter((l) => l.status === 'diterima')
      .reduce((acc, row) => acc + Number(row.participants || 0), 0);

    const activeProvinces = provs.filter((p) => String(p.status) === 'aktif').length;
    const totalActiveDuta = provs.reduce((acc, p) => acc + Number(p.active_duta_count || 0), 0);
    const lklApprovedCount = lklStats.find((l) => l.status === 'diterima')?.c || 0;
    const lklPendingCount = lklStats.find((l) => l.status === 'menunggu_pemeriksaan')?.c || 0;

    // Regional normalized benchmarks (per active duta) + risk indicators
    const regionalBenchmarks = provs.map((p) => {
      const dutas = Math.max(1, Number(p.active_duta_count || 0));
      const lklCnt = Number(p.lkl_count || 0);
      const propCnt = Number(p.proposal_count || 0);
      const ratioPerDuta = Math.round(((lklCnt + propCnt) / dutas) * 100) / 100;
      const riskScore =
        String(p.status) === 'dalam_pembinaan' || Number(p.monthly_report_submitted || 0) === 0 ? 'perlu_perhatian' : 'terkendali';
      return {
        code: String(p.code),
        name: String(p.name),
        island: String(p.island),
        status: String(p.status),
        activeDutaCount: Number(p.active_duta_count || 0),
        proposalCount: propCnt,
        lklCount: lklCnt,
        normalizedActivityPerDuta: ratioPerDuta,
        monthlyReportSubmitted: Number(p.monthly_report_submitted || 0) === 1,
        riskIndicator: riskScore,
      };
    });

    // Ticket SLA turnaround metrics
    const replyMins: number[] = [];
    for (const t of ticketRows) {
      if (t.first_staff_reply_at && t.created_at) {
        const diff = (Date.parse(String(t.first_staff_reply_at)) - Date.parse(String(t.created_at))) / 60_000;
        if (Number.isFinite(diff) && diff >= 0) replyMins.push(Math.round(diff));
      }
    }
    const avgTicketReplyMin = replyMins.length > 0 ? Math.round(replyMins.reduce((a, b) => a + b, 0) / replyMins.length) : null;

    // Monthly series from LKL event dates
    const monthlySeries = db
      .prepare(
        `SELECT substr(event_date, 1, 7) AS period, COUNT(*) AS activities, COALESCE(SUM(participant_count), 0) AS participants
         FROM lkl_reports
         WHERE soft_deleted_at IS NULL AND event_date IS NOT NULL AND length(event_date) >= 7
         GROUP BY substr(event_date, 1, 7)
         ORDER BY period DESC LIMIT 12`
      )
      .all() as { period: string; activities: number; participants: number }[];

    return {
      kpis: {
        activeProvinces,
        totalProvinces: provs.length,
        totalActiveDuta,
        totalBeneficiaries,
        lklApprovedCount: Number(lklApprovedCount),
        lklPendingCount: Number(lklPendingCount),
        avgTicketReplyMinutes: avgTicketReplyMin,
        openTickets: ticketRows.filter((t) => !['selesai', 'ditutup'].includes(String(t.status))).length,
      },
      proposalStats,
      lklStats,
      monthlySeries: monthlySeries.reverse(),
      regionalBenchmarks,
      methodologyNote: 'Seluruh angka dihitung langsung dari tabel resmi provinces, proposals, lkl_reports, dan support_tickets pada basis data SQLite SATU DPBI.',
    };
  };

  app.get('/api/public/impact-summary', (_req, res: Response) => {
    const db = getDb();
    const setting = db.prepare("SELECT value FROM system_settings WHERE key = 'public_stats_approved'").get() as { value: string } | undefined;
    if (setting?.value === 'false') {
      res.json({ approved: false, message: 'Ringkasan metrik publik sedang ditinjau ulang sebelum publikasi.' });
      return;
    }
    const impact = buildImpactPayload(db);
    res.json({
      approved: true,
      kpis: impact.kpis,
      monthlySeries: impact.monthlySeries,
      provincesOverview: impact.regionalBenchmarks.map((r) => ({
        code: r.code,
        name: r.name,
        island: r.island,
        status: r.status,
        lklCount: r.lklCount,
        proposalCount: r.proposalCount,
      })),
      methodologyNote: impact.methodologyNote,
    });
  });

  app.get('/api/v47/analytics/impact', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!hasPermission(user.permissions, 'dashboard', 'view')) {
      res.status(403).json({ error: 'Akses ditolak.', code: 403 });
      return;
    }
    const db = getDb();
    const impact = buildImpactPayload(db);
    const snapshots = db.prepare('SELECT id, period_type, period_label, checksum_sha256, created_by_name, created_at FROM analytics_snapshots ORDER BY created_at DESC LIMIT 20').all();
    res.json({ ...impact, snapshots });
  });

  app.post('/api/v47/analytics/snapshots', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!['super_admin', 'wakil_super_admin', 'sekretariat_nasional', 'penanggung_jawab'].includes(user.role)) {
      res.status(403).json({ error: 'Hanya pimpinan nasional/sekretariat yang dapat menyegel snapshot analitik.', code: 403 });
      return;
    }
    const db = getDb();
    const impact = buildImpactPayload(db);
    const now = new Date().toISOString();
    const periodType = String(req.body?.periodType || 'bulanan');
    const periodLabel = String(req.body?.periodLabel || now.slice(0, 7));
    const metricsJson = JSON.stringify(impact);
    const checksum = sha256(metricsJson);
    const id = `snp-${crypto.randomUUID().slice(0, 8)}`;
    db.prepare(
      `INSERT INTO analytics_snapshots (id, period_type, period_label, metrics_json, methodology_note, checksum_sha256, is_sealed, created_by_id, created_by_name, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`
    ).run(id, periodType, periodLabel, metricsJson, impact.methodologyNote, checksum, user.id, user.fullName, now);
    writeAuditLog(db, user, 'SEAL_ANALYTICS_SNAPSHOT', 'analytics_snapshots', id, 'berhasil', `${periodType} ${periodLabel} (${checksum.slice(0, 12)})`);
    res.status(201).json({ ok: true, id, checksumSha256: checksum, periodLabel });
  });

  // ==================== 13. EMAIL BRANDED PREVIEW RENDERER ====================
  app.post('/api/v47/email/preview-render', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const b = req.body ?? {};
    const subject = String(b.subject || '[SATU DPBI] Pratinjau Komunikasi Resmi').trim();
    const body = String(b.body || 'Yth. Duta Pelajar Berbudaya Indonesia,\n\nIni adalah pratinjau tata letak email resmi SATU DPBI.').trim();
    const innerHtml = body
      .split(/\r?\n\r?\n/)
      .map((para) => `<p style="margin:0 0 14px;line-height:1.68;">${para.replace(/\r?\n/g, '<br/>')}</p>`)
      .join('');
    const html = wrapBrandedEmailShell(subject, innerHtml, {
      headline: String(b.headline || subject),
      subheadline: String(b.subheadline || 'Sistem Administrasi Terpadu Duta Pelajar Berbudaya Indonesia'),
      ctaLabel: b.ctaLabel ? String(b.ctaLabel) : undefined,
      ctaUrl: b.ctaUrl ? String(b.ctaUrl) : undefined,
    });
    const plainText = `${subject}\n\n${body}\n\n---\nEmail otomatis dari portal resmi SATU DPBI. Harap tidak membalas langsung ke alamat pengirim ini.\n© ${new Date().getFullYear()} Duta Pelajar Berbudaya Indonesia. Seluruh hak dilindungi.`;
    res.json({ ok: true, subject, html, plainText });
  });
}
