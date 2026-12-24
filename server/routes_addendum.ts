import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Express, Response } from 'express';
import multer from 'multer';
import { getDb, nextReferenceNumber, PRIVATE_STORAGE_DIR } from './db';
import {
  type AuthenticatedRequest,
  checkGenericThrottle,
  createNotificationIdempotent,
  idempotencyGuard,
  inspectFileMagicBytes,
  requireAuth,
  requirePermission,
  sha256,
  writeActivityTimeline,
  writeAuditLog,
} from './security';
import { getEmailRuntimeStatus, sendTransactionalEmail } from './email';
import { hasPermission, ROLE_LABELS } from '../src/lib/rbac';
import { PROVINCE_BY_CODE } from '../src/lib/provinces';
import type {
  PersonalWorkspacePayload,
  ProcessTrackerPayload,
  ProcessTrackerStep,
  ProfileDataPayload,
  RoleCode,
  SupportTicketCategory,
  SupportTicketEtaSummary,
  SupportTicketPriority,
  SupportTicketStatus,
  UserPreferences,
} from '../src/lib/types';

const profileAvatarUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024 },
});

function computeSupportEta(db: ReturnType<typeof getDb>): SupportTicketEtaSummary {
  const rows = db
    .prepare('SELECT created_at, first_staff_reply_at FROM support_tickets WHERE first_staff_reply_at IS NOT NULL')
    .all() as { created_at: string; first_staff_reply_at: string }[];
  const durationsMin: number[] = [];
  for (const r of rows) {
    const startMs = Date.parse(r.created_at);
    const endMs = Date.parse(r.first_staff_reply_at);
    if (Number.isFinite(startMs) && Number.isFinite(endMs) && endMs >= startMs) {
      durationsMin.push(Math.round((endMs - startMs) / 60000));
    }
  }
  if (durationsMin.length < 2) {
    return {
      sampleCount: durationsMin.length,
      medianMinutes: null,
      avgMinutes: null,
      label: 'Estimasi waktu respons belum tersedia',
    };
  }
  durationsMin.sort((a, b) => a - b);
  const mid = Math.floor(durationsMin.length / 2);
  const medianMinutes =
    durationsMin.length % 2 === 0
      ? Math.round((durationsMin[mid - 1] + durationsMin[mid]) / 2)
      : durationsMin[mid];
  const avgMinutes = Math.round(durationsMin.reduce((acc, v) => acc + v, 0) / durationsMin.length);
  const formatDuration = (mins: number) => {
    if (mins < 60) return `±${Math.max(1, mins)} menit`;
    const hrs = Math.round((mins / 60) * 10) / 10;
    return `±${hrs} jam`;
  };
  return {
    sampleCount: durationsMin.length,
    medianMinutes,
    avgMinutes,
    label: `Rata-rata respons awal ${formatDuration(medianMinutes)} (berdasarkan ${durationsMin.length} tiket terdahulu)`,
  };
}

const VALID_SCALES = new Set(['ringkas', 'nyaman', 'besar']);
const VALID_START_PAGES = new Set([
  '/beranda',
  '/dashboard',
  '/aktivitas-saya',
  '/tugas-saya',
  '/proposal',
  '/laporan-kegiatan',
  '/persetujuan',
  '/persuratan',
  '/pusat-dokumen',
]);

function parsePreferencesRow(
  row: Record<string, unknown> | undefined,
  notifRow?: Record<string, unknown> | undefined
): UserPreferences {
  const defaults = {
    emailDokumen: notifRow ? Number(notifRow.email_dokumen ?? 1) === 1 : true,
    emailProposal: notifRow ? Number(notifRow.email_proposal ?? 1) === 1 : true,
    emailTugas: notifRow ? Number(notifRow.email_tugas ?? 1) === 1 : true,
    emailKegiatan: notifRow ? Number(notifRow.email_kegiatan ?? 1) === 1 : true,
    emailPengingatAktif: notifRow ? Number(notifRow.email_pengingat_aktif ?? 1) === 1 : true,
    pengingatSesi: true,
  };
  if (!row) {
    return {
      startPage: '/beranda',
      displayScale: 'nyaman',
      favoritePaths: [],
      notificationPrefs: defaults,
      tourCompletedRoles: [],
    };
  }
  let favs: string[] = [];
  let notif = { ...defaults };
  let tours: string[] = [];
  try {
    const parsedFavs = JSON.parse(String(row.favorite_paths_json || '[]'));
    if (Array.isArray(parsedFavs)) favs = parsedFavs.filter((x): x is string => typeof x === 'string' && x.startsWith('/'));
  } catch {
    favs = [];
  }
  try {
    const parsedNotif = JSON.parse(String(row.notification_prefs_json || '{}'));
    notif = {
      emailDokumen: notifRow ? Number(notifRow.email_dokumen ?? 1) === 1 : parsedNotif.emailDokumen !== false,
      emailProposal: notifRow ? Number(notifRow.email_proposal ?? 1) === 1 : parsedNotif.emailProposal !== false,
      emailTugas: notifRow ? Number(notifRow.email_tugas ?? 1) === 1 : parsedNotif.emailTugas !== false,
      emailKegiatan: notifRow ? Number(notifRow.email_kegiatan ?? 1) === 1 : parsedNotif.emailKegiatan !== false,
      emailPengingatAktif: notifRow
        ? Number(notifRow.email_pengingat_aktif ?? 1) === 1
        : parsedNotif.emailPengingatAktif !== false,
      pengingatSesi: parsedNotif.pengingatSesi !== false,
    };
  } catch {
    // default
  }
  try {
    const parsedTours = JSON.parse(String(row.tour_completed_roles_json || '[]'));
    if (Array.isArray(parsedTours)) tours = parsedTours.filter((x): x is string => typeof x === 'string');
  } catch {
    tours = [];
  }
  const rawScale = String(row.display_scale || 'nyaman');
  const rawStart = String(row.start_page || '/beranda');
  return {
    startPage: VALID_START_PAGES.has(rawStart) ? rawStart : '/beranda',
    displayScale: VALID_SCALES.has(rawScale) ? (rawScale as UserPreferences['displayScale']) : 'nyaman',
    favoritePaths: favs.slice(0, 8),
    notificationPrefs: notif,
    tourCompletedRoles: tours,
    updatedAt: row.updated_at ? String(row.updated_at) : undefined,
  };
}

export function registerAddendumRoutes(app: Express): void {
  // ==================== 1. PERSONAL WORKSPACE (/beranda) ====================
  app.get('/api/beranda', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const personnelId = user.personnelId || user.id;

    // Identity + Personnel position details
    const pers = user.personnelId
      ? (db
          .prepare(
            `SELECT p.member_number, p.position_title, p.province_code, p.assignment_province_code, b.name AS batch_name
             FROM personnel p LEFT JOIN batches b ON b.id = p.batch_id WHERE p.id = ?`
          )
          .get(user.personnelId) as Record<string, unknown> | undefined)
      : undefined;

    const effectiveProvCode = pers?.assignment_province_code
      ? String(pers.assignment_province_code)
      : user.provinceCode;
    const effectiveProvName = effectiveProvCode
      ? PROVINCE_BY_CODE.get(effectiveProvCode)?.name ?? effectiveProvCode
      : 'Nasional';

    // Tasks to do (assigned to user, or provincial tasks for Korwil if assigned)
    const tasksToDoRows = db
      .prepare(
        `SELECT id, reference_number, title, priority, status, deadline
         FROM tasks
         WHERE soft_deleted_at IS NULL AND status != 'selesai' AND status != 'dibatalkan'
           AND (assignee_id = ? OR creator_id = ?)
         ORDER BY deadline ASC LIMIT 8`
      )
      .all(user.id, user.id) as Record<string, unknown>[];

    // User's own submissions needing action (draft / perlu_revisi)
    const propSubRows = hasPermission(user.permissions, 'proposal', 'view')
      ? (db
          .prepare(
            `SELECT id, reference_number, title, status, updated_at, decision_note
             FROM proposals
             WHERE soft_deleted_at IS NULL
               AND (applicant_personnel_id = ? OR applicant_name = ?)
               AND status IN ('draft', 'perlu_revisi', 'diajukan', 'menunggu_persetujuan_nasional')
             ORDER BY updated_at DESC LIMIT 6`
          )
          .all(personnelId, user.fullName) as Record<string, unknown>[])
      : [];

    const lklSubRows = hasPermission(user.permissions, 'lkl', 'view')
      ? (db
          .prepare(
            `SELECT id, reference_number, activity_name, status, created_at, review_note
             FROM lkl_reports
             WHERE soft_deleted_at IS NULL
               AND (submitter_personnel_id = ? OR submitter_name = ?)
               AND status IN ('draft', 'perlu_revisi', 'menunggu_pemeriksaan')
             ORDER BY created_at DESC LIMIT 6`
          )
          .all(personnelId, user.fullName) as Record<string, unknown>[])
      : [];

    // Revisions required explicitly
    const revisionsRequired: PersonalWorkspacePayload['revisionsRequired'] = [];
    for (const p of propSubRows) {
      if (String(p.status) === 'perlu_revisi') {
        revisionsRequired.push({
          id: String(p.id),
          type: 'proposal',
          referenceNumber: String(p.reference_number),
          title: String(p.title),
          note: String(p.decision_note || 'Periksa catatan peninjau untuk detail perbaikan.'),
          updatedAt: String(p.updated_at),
          targetPath: `/proposal/${String(p.id)}`,
        });
      }
    }
    for (const l of lklSubRows) {
      if (String(l.status) === 'perlu_revisi') {
        revisionsRequired.push({
          id: String(l.id),
          type: 'lkl',
          referenceNumber: String(l.reference_number),
          title: String(l.activity_name),
          note: String(l.review_note || 'Periksa catatan pemeriksaan LKL.'),
          updatedAt: String(l.created_at),
          targetPath: `/laporan-kegiatan/${String(l.id)}`,
        });
      }
    }

    // Pending approvals for reviewers only (role-scoped, never shown to Duta/Alumni)
    const pendingApprovals: PersonalWorkspacePayload['pendingApprovals'] = [];
    const nowMs = Date.now();
    if (hasPermission(user.permissions, 'persetujuan', 'review') && user.role !== 'duta' && user.role !== 'alumni') {
      const isKorwil = user.role === 'koordinator_wilayah';
      const propPendingSql = isKorwil && user.provinceCode
        ? `SELECT id, reference_number, title, applicant_name, province_code, status, sla_due_at, created_at
           FROM proposals WHERE soft_deleted_at IS NULL AND status IN ('diajukan', 'pemeriksaan_administrasi', 'pemeriksaan_wilayah') AND province_code = ? ORDER BY created_at ASC LIMIT 6`
        : `SELECT id, reference_number, title, applicant_name, province_code, status, sla_due_at, created_at
           FROM proposals WHERE soft_deleted_at IS NULL AND status IN ('diajukan', 'pemeriksaan_administrasi', 'pemeriksaan_wilayah', 'menunggu_persetujuan_nasional') ORDER BY created_at ASC LIMIT 6`;
      const pendingProps = db
        .prepare(propPendingSql)
        .all(...(isKorwil && user.provinceCode ? [user.provinceCode] : [])) as Record<string, unknown>[];

      for (const p of pendingProps) {
        if (String(p.applicant_name) === user.fullName) continue;
        const sla = p.sla_due_at ? String(p.sla_due_at) : null;
        pendingApprovals.push({
          id: String(p.id),
          itemType: 'proposal',
          referenceNumber: String(p.reference_number),
          title: String(p.title),
          applicantName: String(p.applicant_name),
          provinceName: p.province_code ? PROVINCE_BY_CODE.get(String(p.province_code))?.name ?? null : null,
          status: String(p.status),
          slaDueAt: sla,
          isOverdue: Boolean(sla && Date.parse(sla) < nowMs),
          targetPath: `/proposal/${String(p.id)}`,
        });
      }

      const lklPendingSql = isKorwil && user.provinceCode
        ? `SELECT id, reference_number, activity_name, submitter_name, province_code, status, created_at
           FROM lkl_reports WHERE soft_deleted_at IS NULL AND status = 'menunggu_pemeriksaan' AND province_code = ? ORDER BY created_at ASC LIMIT 4`
        : `SELECT id, reference_number, activity_name, submitter_name, province_code, status, created_at
           FROM lkl_reports WHERE soft_deleted_at IS NULL AND status = 'menunggu_pemeriksaan' ORDER BY created_at ASC LIMIT 4`;
      const pendingLkls = db
        .prepare(lklPendingSql)
        .all(...(isKorwil && user.provinceCode ? [user.provinceCode] : [])) as Record<string, unknown>[];
      for (const l of pendingLkls) {
        if (String(l.submitter_name) === user.fullName) continue;
        pendingApprovals.push({
          id: String(l.id),
          itemType: 'lkl',
          referenceNumber: String(l.reference_number),
          title: String(l.activity_name),
          applicantName: String(l.submitter_name),
          provinceName: l.province_code ? PROVINCE_BY_CODE.get(String(l.province_code))?.name ?? null : null,
          status: String(l.status),
          slaDueAt: null,
          isOverdue: false,
          targetPath: `/laporan-kegiatan/${String(l.id)}`,
        });
      }
    }

    // Upcoming events (province scoped for Korwil/Duta if province_code exists)
    const upcomingEventsRows = db
      .prepare('SELECT id, title, category, start_at, location FROM calendar_events ORDER BY start_at ASC LIMIT 5')
      .all() as Record<string, unknown>[];

    // Nearest deadlines combined from tasks + SLA approvals
    const nearestDeadlines: PersonalWorkspacePayload['nearestDeadlines'] = [];
    for (const t of tasksToDoRows.slice(0, 4)) {
      nearestDeadlines.push({
        id: `t-${String(t.id)}`,
        kind: 'Tugas',
        title: String(t.title),
        dueAt: String(t.deadline),
        targetPath: `/tugas/${String(t.id)}`,
      });
    }
    for (const a of pendingApprovals.filter((x) => x.slaDueAt).slice(0, 3)) {
      nearestDeadlines.push({
        id: `a-${a.id}`,
        kind: 'SLA Pemeriksaan',
        title: `${a.referenceNumber} — ${a.title}`,
        dueAt: a.slaDueAt!,
        targetPath: a.targetPath,
      });
    }
    nearestDeadlines.sort((a, b) => Date.parse(a.dueAt) - Date.parse(b.dueAt));

    // Important notifications
    const notifRows = db
      .prepare('SELECT id, title, message, category, target_path, is_read, created_at FROM notifications WHERE user_id = ? ORDER BY is_read ASC, created_at DESC LIMIT 6')
      .all(user.id) as Record<string, unknown>[];

    // Recent user activity
    const auditRows = db
      .prepare('SELECT id, action, target_type, target_id, context_note, created_at FROM audit_logs WHERE actor_user_id = ? ORDER BY created_at DESC LIMIT 6')
      .all(user.id) as Record<string, unknown>[];

    // Role-tailored primary quick actions (only operationally relevant shortcuts)
    const quickActions: PersonalWorkspacePayload['quickActions'] = [];
    if (user.role === 'duta') {
      quickActions.push(
        { label: 'Ajukan Proposal Baru', description: 'Panduan bertahap pengajuan kegiatan', path: '/proposal/baru', primary: true },
        { label: 'Kirim LKL Kegiatan', description: 'Laporkan dokumentasi & capaian', path: '/laporan-kegiatan/baru' },
        { label: 'Tugas Saya', description: 'Periksa checklist dan tenggat', path: '/tugas-saya' },
        { label: 'Laporkan Kendala', description: 'Hubungi tim dukungan portal', path: '/kendala' }
      );
    } else if (user.role === 'koordinator_wilayah') {
      quickActions.push(
        { label: 'Pusat Persetujuan Wilayah', description: 'Tinjau proposal & LKL provinsi', path: '/persetujuan', primary: true },
        { label: 'Laporan Bulanan Wilayah', description: 'Kirim rekap pembinaan daerah', path: '/laporan-koordinator' },
        { label: 'Personalia Provinsi', description: 'Verifikasi profil Duta daerah', path: '/personalia' },
        { label: 'Tugaskan Duta Wilayah', description: 'Koordinasi agenda & tugas', path: '/tugas' }
      );
    } else if (user.role === 'sekretariat_nasional') {
      quickActions.push(
        { label: 'Persuratan & Disposisi', description: 'Kelola surat masuk/keluar resmi', path: '/persuratan', primary: true },
        { label: 'Pusat Dokumen & SK', description: 'Terbitkan pedoman & SK resmi', path: '/dokumen' },
        { label: 'Pusat Kendala Pengguna', description: 'Tangani tiket bantuan operasional', path: '/kendala' },
        { label: 'Pusat Email & Undangan', description: 'Kirim pengumuman & aktivasi akun', path: '/email' }
      );
    } else if (user.role === 'alumni') {
      quickActions.push(
        { label: 'Direktori & Akses Alumni', description: 'Status masa akses alumni', path: '/alumni', primary: true },
        { label: 'Arsip & Dokumen', description: 'Unduh SK & sertifikat resmi', path: '/arsip' },
        { label: 'Program Unggulan', description: 'Ikuti perkembangan program', path: '/program' },
        { label: 'Pusat Bantuan', description: 'Panduan & kontak sekretariat', path: '/bantuan' }
      );
    } else if (user.role === 'super_admin' || user.role === 'wakil_super_admin') {
      quickActions.push(
        { label: 'Pusat Persetujuan Nasional', description: 'Antrean keputusan & SLA', path: '/persetujuan', primary: true },
        { label: 'Status & Kesehatan Sistem', description: 'Audit DB, queue email & error', path: '/status-sistem' },
        { label: 'Pusat Kendala & Tiket', description: 'Triage laporan pengguna', path: '/kendala' },
        { label: 'Kelola Pengguna & RBAC', description: 'Akun aktif & delegasi wewenang', path: '/pengaturan/pengguna' }
      );
    } else {
      quickActions.push(
        { label: 'Pusat Persetujuan Nasional', description: 'Tinjau proposal lintas bidang', path: '/persetujuan', primary: true },
        { label: 'Program Unggulan', description: 'Pantau realisasi & target', path: '/program' },
        { label: 'Evaluasi Kinerja', description: 'Tinjau capaian Duta & wilayah', path: '/evaluasi' },
        { label: 'Pusat Persuratan', description: 'Disposisi & surat resmi', path: '/persuratan' }
      );
    }

    const payload: PersonalWorkspacePayload = {
      identity: {
        fullName: user.fullName,
        role: user.role,
        roleLabel: user.roleLabel || ROLE_LABELS[user.role],
        bidang: user.bidang,
        provinceCode: effectiveProvCode,
        provinceName: effectiveProvName,
        positionTitle: pers?.position_title ? String(pers.position_title) : (ROLE_LABELS[user.role] ?? user.role),
        memberNumber:
          (user.role === 'duta' || user.role === 'alumni') &&
          pers?.member_number &&
          !String(pers.member_number).startsWith('STAF-')
            ? String(pers.member_number)
            : null,
        batchName: pers?.batch_name ? String(pers.batch_name) : null,
      },
      tasksToDo: tasksToDoRows.map((t) => ({
        id: String(t.id),
        referenceNumber: String(t.reference_number),
        title: String(t.title),
        priority: String(t.priority),
        status: String(t.status),
        deadline: String(t.deadline),
      })),
      submissionsNeedingAction: [
        ...propSubRows.map((p) => ({
          id: String(p.id),
          type: 'proposal' as const,
          referenceNumber: String(p.reference_number),
          title: String(p.title),
          status: String(p.status),
          updatedAt: String(p.updated_at),
          targetPath: `/proposal/${String(p.id)}`,
        })),
        ...lklSubRows.map((l) => ({
          id: String(l.id),
          type: 'lkl' as const,
          referenceNumber: String(l.reference_number),
          title: String(l.activity_name),
          status: String(l.status),
          updatedAt: String(l.created_at),
          targetPath: `/laporan-kegiatan/${String(l.id)}`,
        })),
      ].slice(0, 8),
      pendingApprovals,
      revisionsRequired,
      nearestDeadlines: nearestDeadlines.slice(0, 6),
      upcomingEvents: upcomingEventsRows.map((e) => ({
        id: String(e.id),
        title: String(e.title),
        category: String(e.category),
        startAt: String(e.start_at),
        location: String(e.location),
      })),
      importantNotifications: notifRows.map((n) => ({
        id: String(n.id),
        title: String(n.title),
        message: String(n.message),
        category: String(n.category),
        targetPath: String(n.target_path),
        isRead: Boolean(n.is_read),
        createdAt: String(n.created_at),
      })),
      recentActivity: auditRows.map((a) => ({
        id: String(a.id),
        action: String(a.action),
        targetType: String(a.target_type),
        targetId: String(a.target_id),
        contextNote: String(a.context_note || ''),
        createdAt: String(a.created_at),
      })),
      quickActions,
    };

    res.json(payload);
  });

  // ==================== 2. USER PREFERENCES & ACCESSIBILITY ====================
  app.get('/api/auth/preferences', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const row = db
      .prepare('SELECT * FROM user_preferences WHERE user_id = ?')
      .get(req.authUser!.id) as Record<string, unknown> | undefined;
    const notifRow = db
      .prepare('SELECT * FROM notification_preferences WHERE user_id = ?')
      .get(req.authUser!.id) as Record<string, unknown> | undefined;
    res.json({ preferences: parsePreferencesRow(row, notifRow) });
  });

  app.patch('/api/auth/preferences', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const userId = req.authUser!.id;
    const currentRow = db
      .prepare('SELECT * FROM user_preferences WHERE user_id = ?')
      .get(userId) as Record<string, unknown> | undefined;
    const currentNotifRow = db
      .prepare('SELECT * FROM notification_preferences WHERE user_id = ?')
      .get(userId) as Record<string, unknown> | undefined;
    const current = parsePreferencesRow(currentRow, currentNotifRow);
    const b = req.body ?? {};

    const nextStartPage =
      typeof b.startPage === 'string' && VALID_START_PAGES.has(b.startPage) ? b.startPage : current.startPage;
    const nextScale =
      typeof b.displayScale === 'string' && VALID_SCALES.has(b.displayScale)
        ? (b.displayScale as UserPreferences['displayScale'])
        : current.displayScale;
    const nextFavorites = Array.isArray(b.favoritePaths)
      ? [...new Set(b.favoritePaths.filter((p: unknown): p is string => typeof p === 'string' && p.startsWith('/')))].slice(0, 8)
      : current.favoritePaths;
    const np = b.notificationPrefs && typeof b.notificationPrefs === 'object' ? b.notificationPrefs : null;
    const nextNotif = np
      ? {
          emailDokumen: np.emailDokumen !== undefined ? Boolean(np.emailDokumen) : current.notificationPrefs.emailDokumen,
          emailProposal: np.emailProposal !== undefined ? Boolean(np.emailProposal) : current.notificationPrefs.emailProposal,
          emailTugas: np.emailTugas !== undefined ? Boolean(np.emailTugas) : current.notificationPrefs.emailTugas,
          emailKegiatan: np.emailKegiatan !== undefined ? Boolean(np.emailKegiatan) : current.notificationPrefs.emailKegiatan,
          emailPengingatAktif:
            np.emailPengingatAktif !== undefined
              ? Boolean(np.emailPengingatAktif)
              : current.notificationPrefs.emailPengingatAktif,
          pengingatSesi: np.pengingatSesi !== undefined ? Boolean(np.pengingatSesi) : current.notificationPrefs.pengingatSesi,
        }
      : current.notificationPrefs;
    const nextTours = Array.isArray(b.tourCompletedRoles)
      ? [...new Set(b.tourCompletedRoles.filter((r: unknown): r is string => typeof r === 'string'))].slice(0, 12)
      : current.tourCompletedRoles;

    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO user_preferences (
        user_id, start_page, display_scale, favorite_paths_json, notification_prefs_json, tour_completed_roles_json, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(user_id) DO UPDATE SET
        start_page = excluded.start_page,
        display_scale = excluded.display_scale,
        favorite_paths_json = excluded.favorite_paths_json,
        notification_prefs_json = excluded.notification_prefs_json,
        tour_completed_roles_json = excluded.tour_completed_roles_json,
        updated_at = excluded.updated_at`
    ).run(
      userId,
      nextStartPage,
      nextScale,
      JSON.stringify(nextFavorites),
      JSON.stringify(nextNotif),
      JSON.stringify(nextTours),
      now
    );

    db.prepare(
      `INSERT INTO notification_preferences (
        user_id, email_dokumen, email_proposal, email_tugas, email_kegiatan, email_pengingat_aktif, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(user_id) DO UPDATE SET
        email_dokumen = excluded.email_dokumen,
        email_proposal = excluded.email_proposal,
        email_tugas = excluded.email_tugas,
        email_kegiatan = excluded.email_kegiatan,
        email_pengingat_aktif = excluded.email_pengingat_aktif,
        updated_at = excluded.updated_at`
    ).run(
      userId,
      nextNotif.emailDokumen ? 1 : 0,
      nextNotif.emailProposal ? 1 : 0,
      nextNotif.emailTugas ? 1 : 0,
      nextNotif.emailKegiatan ? 1 : 0,
      nextNotif.emailPengingatAktif ? 1 : 0,
      now
    );

    const updated = {
      startPage: nextStartPage,
      displayScale: nextScale,
      favoritePaths: nextFavorites,
      notificationPrefs: nextNotif,
      tourCompletedRoles: nextTours,
      updatedAt: now,
    };
    res.json({ ok: true, preferences: updated });
  });

  // ==================== 3. PROCESS TRACKER (RICH SUBMISSION TIMELINE) ====================
  app.get('/api/process-tracker/:entityType/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const entityType = String(req.params.entityType);
    const id = String(req.params.id);
    if (!['proposal', 'lkl', 'persuratan'].includes(entityType)) {
      res.status(400).json({ error: 'Jenis pengajuan tidak valid untuk pelacak proses.' });
      return;
    }
    const db = getDb();
    const user = req.authUser!;

    if (entityType === 'proposal') {
      if (!hasPermission(user.permissions, 'proposal', 'view')) {
        res.status(403).json({ error: 'Tidak memiliki izin melihat proposal.' });
        return;
      }
      const prop = db.prepare('SELECT * FROM proposals WHERE id = ?').get(id) as Record<string, unknown> | undefined;
      if (!prop) {
        res.status(404).json({ error: 'Proposal tidak ditemukan.' });
        return;
      }
      if (user.role === 'duta' && prop.applicant_personnel_id !== user.personnelId && prop.applicant_personnel_id !== user.id) {
        res.status(403).json({ error: 'Proposal ini bukan milik akun Anda.' });
        return;
      }
      if (user.role === 'koordinator_wilayah' && user.provinceCode !== prop.province_code) {
        res.status(403).json({ error: 'Proposal berada di luar wilayah provinsi Anda.' });
        return;
      }

      const historyRows = db
        .prepare('SELECT * FROM approval_history WHERE entity_type = ? AND entity_id = ? ORDER BY created_at ASC')
        .all('proposal', id) as Record<string, unknown>[];

      const status = String(prop.status);
      const approverRole = String(prop.assigned_approver_role || 'koordinator_wilayah') as RoleCode;
      const approverLabel = ROLE_LABELS[approverRole] ?? approverRole.replace(/_/g, ' ');
      const lastHist = historyRows.length > 0 ? historyRows[historyRows.length - 1] : null;
      const prevHist = historyRows.length > 1 ? historyRows[historyRows.length - 2] : null;

      let currentStageLabel = 'Pengajuan Awal';
      let actionRequired = 'Lengkapi formulir proposal dan kirimkan untuk diperiksa.';
      let actionOwner = String(prop.applicant_name);
      let nextStageLabel: string | null = 'Pemeriksaan & Persetujuan';

      if (status === 'draft') {
        currentStageLabel = 'Draft (Belum Diajukan)';
        actionRequired = 'Lengkapi deskripsi, jadwal, dan dokumen PDF lalu klik "Kirim Pengajuan".';
        actionOwner = String(prop.applicant_name);
        nextStageLabel = `Pemeriksaan oleh ${approverLabel}`;
      } else if (status === 'diajukan' || status === 'pemeriksaan_administrasi' || status === 'pemeriksaan_wilayah') {
        currentStageLabel = 'Pemeriksaan Administrasi & Wilayah';
        actionRequired = 'Pemeriksa meninjau kelengkapan PDF, tujuan, risiko, dan kesiapan wilayah.';
        actionOwner = approverLabel;
        nextStageLabel = approverRole === 'pengurus_nasional' ? 'Persetujuan Pengurus Nasional' : 'Keputusan Final & Pembuatan Agenda';
      } else if (status === 'menunggu_persetujuan_nasional') {
        currentStageLabel = 'Menunggu Persetujuan Pengurus Nasional';
        actionRequired = 'Pengurus Nasional bidang terkait memeriksa kelayakan dan memberikan keputusan.';
        actionOwner = 'Pengurus Nasional / Pimpinan';
        nextStageLabel = 'Keputusan Final & Pembuatan Agenda Kerja';
      } else if (status === 'perlu_revisi') {
        currentStageLabel = 'Dikembalikan untuk Revisi';
        actionRequired = 'Pengusul wajib memperbaiki proposal atau mengunggah PDF revisi sesuai catatan pemeriksa.';
        actionOwner = String(prop.applicant_name);
        nextStageLabel = `Pemeriksaan Ulang oleh ${approverLabel}`;
      } else if (status === 'disetujui') {
        currentStageLabel = 'Disetujui & Masuk Kalender Kegiatan';
        actionRequired = 'Laksanakan kegiatan sesuai jadwal dan kirimkan LKL setelah kegiatan selesai.';
        actionOwner = String(prop.applicant_name);
        nextStageLabel = 'Pelaporan Kegiatan Lapangan (LKL)';
      } else if (status === 'ditolak' || status === 'dibatalkan') {
        currentStageLabel = status === 'ditolak' ? 'Ditolak (Final)' : 'Dibatalkan';
        actionRequired = 'Proses pengajuan dihentikan. Tinjau catatan keputusan bila perlu menyusun pengajuan baru.';
        actionOwner = 'Selesai';
        nextStageLabel = null;
      }

      const steps: ProcessTrackerStep[] = [
        {
          key: 'draft_submit',
          label: '1. Penyusunan & Pengajuan',
          description: 'Pengisian rincian kegiatan dan unggah dokumen PDF proposal.',
          state: status === 'draft' ? 'aktif' : 'selesai',
          ownerRoleLabel: 'Pengusul',
        },
        {
          key: 'review_stage',
          label: '2. Pemeriksaan Wilayah / Admin',
          description: 'Verifikasi kelayakan jadwal, peserta, dan kesiapan daerah.',
          state:
            status === 'draft'
              ? 'menunggu'
              : status === 'perlu_revisi'
              ? 'revisi'
              : ['diajukan', 'pemeriksaan_administrasi', 'pemeriksaan_wilayah'].includes(status)
              ? 'aktif'
              : 'selesai',
          ownerRoleLabel: 'Koordinator Wilayah / Sekretariat',
        },
        {
          key: 'national_approval',
          label: '3. Persetujuan Akhir',
          description: 'Penetapan keputusan resmi oleh peninjau berwenang.',
          state:
            ['draft', 'diajukan', 'pemeriksaan_administrasi', 'pemeriksaan_wilayah', 'perlu_revisi'].includes(status)
              ? 'menunggu'
              : status === 'menunggu_persetujuan_nasional'
              ? 'aktif'
              : status === 'ditolak' || status === 'dibatalkan'
              ? 'ditolak'
              : 'selesai',
          ownerRoleLabel: approverLabel,
        },
        {
          key: 'execution_lkl',
          label: '4. Pelaksanaan & LKL',
          description: 'Agenda otomatis di kalender, checklist tugas, dan pengiriman LKL.',
          state: status === 'disetujui' ? 'aktif' : status === 'ditolak' || status === 'dibatalkan' ? 'ditolak' : 'menunggu',
          ownerRoleLabel: 'Pengusul',
        },
      ];

      const tracker: ProcessTrackerPayload = {
        entityType: 'proposal',
        entityId: id,
        referenceNumber: String(prop.reference_number),
        title: String(prop.title),
        status,
        currentStageLabel,
        previousStageLabel: prevHist
          ? String(prevHist.stage_label || prevHist.to_status)
          : lastHist?.from_status
          ? String(lastHist.from_status).replace(/_/g, ' ')
          : null,
        currentReviewerLabel: prop.decided_by ? String(prop.decided_by) : approverLabel,
        actionRequired,
        actionOwner,
        reviewerNote: prop.decision_note ? String(prop.decision_note) : lastHist?.note ? String(lastHist.note) : null,
        slaDueAt: prop.sla_due_at ? String(prop.sla_due_at) : null,
        nextStageLabel,
        steps,
        history: historyRows.map((h) => ({
          id: String(h.id),
          action: String(h.action),
          fromStatus: h.from_status ? String(h.from_status) : null,
          toStatus: String(h.to_status),
          stageLabel: String(h.stage_label || h.to_status),
          actorName: String(h.actor_name),
          actorRole: ROLE_LABELS[h.actor_role as RoleCode] ?? String(h.actor_role),
          note: String(h.note || ''),
          createdAt: String(h.created_at),
        })),
      };
      res.json(tracker);
      return;
    }

    if (entityType === 'lkl') {
      if (!hasPermission(user.permissions, 'lkl', 'view')) {
        res.status(403).json({ error: 'Tidak memiliki izin melihat LKL.' });
        return;
      }
      const lkl = db.prepare('SELECT * FROM lkl_reports WHERE id = ?').get(id) as Record<string, unknown> | undefined;
      if (!lkl) {
        res.status(404).json({ error: 'LKL tidak ditemukan.' });
        return;
      }
      if (user.role === 'duta' && lkl.submitter_personnel_id !== user.personnelId && lkl.submitter_personnel_id !== user.id) {
        res.status(403).json({ error: 'LKL ini bukan milik akun Anda.' });
        return;
      }
      if (user.role === 'koordinator_wilayah' && user.provinceCode !== lkl.province_code) {
        res.status(403).json({ error: 'LKL berada di luar wilayah provinsi Anda.' });
        return;
      }
      const historyRows = db
        .prepare('SELECT * FROM approval_history WHERE entity_type = ? AND entity_id = ? ORDER BY created_at ASC')
        .all('lkl', id) as Record<string, unknown>[];

      const status = String(lkl.status);
      const lastHist = historyRows.length > 0 ? historyRows[historyRows.length - 1] : null;
      const prevHist = historyRows.length > 1 ? historyRows[historyRows.length - 2] : null;

      let currentStageLabel = 'Laporan Terkirim';
      let actionRequired = 'Koordinator Wilayah / Pemeriksa memverifikasi hasil kegiatan dan dokumentasi.';
      let actionOwner = 'Koordinator Wilayah / Pengurus Nasional';
      let nextStageLabel: string | null = 'Penerimaan LKL & Penyelesaian Tugas';

      if (status === 'perlu_revisi') {
        currentStageLabel = 'Dikembalikan untuk Perbaikan';
        actionRequired = 'Pelapor wajib melengkapi ringkasan, capaian, atau PDF/foto dokumentasi sesuai catatan.';
        actionOwner = String(lkl.submitter_name);
        nextStageLabel = 'Pemeriksaan Ulang LKL';
      } else if (status === 'diterima') {
        currentStageLabel = 'LKL Diterima & Tervalidasi';
        actionRequired = 'Pelaporan selesai dan tercatat pada statistik kinerja wilayah serta program.';
        actionOwner = 'Selesai';
        nextStageLabel = null;
      } else if (status === 'ditolak') {
        currentStageLabel = 'LKL Ditolak';
        actionRequired = 'Laporan ditolak oleh pemeriksa. Periksa catatan alasan di bawah.';
        actionOwner = 'Selesai';
        nextStageLabel = null;
      }

      const steps: ProcessTrackerStep[] = [
        {
          key: 'submit',
          label: '1. Pengiriman LKL & Dokumentasi',
          description: 'Pelapor mengisi ringkasan, jumlah peserta, PDF, dan foto kegiatan.',
          state: 'selesai',
          ownerRoleLabel: 'Pelapor',
        },
        {
          key: 'review',
          label: '2. Pemeriksaan Wilayah & Bukti',
          description: 'Verifikasi laporan, dokumentasi foto, dan kesesuaian lokasi.',
          state: status === 'perlu_revisi' ? 'revisi' : status === 'menunggu_pemeriksaan' ? 'aktif' : 'selesai',
          ownerRoleLabel: 'Koordinator Wilayah',
        },
        {
          key: 'final',
          label: '3. Validasi Akhir & Arsip',
          description: 'Pembaruan metrik kinerja dan penutupan checklist tugas pelaporan.',
          state: status === 'diterima' ? 'selesai' : status === 'ditolak' ? 'ditolak' : 'menunggu',
          ownerRoleLabel: 'Sistem & Peninjau',
        },
      ];

      res.json({
        entityType: 'lkl',
        entityId: id,
        referenceNumber: String(lkl.reference_number),
        title: String(lkl.activity_name),
        status,
        currentStageLabel,
        previousStageLabel: prevHist ? String(prevHist.stage_label || prevHist.to_status) : lastHist?.from_status ? String(lastHist.from_status) : null,
        currentReviewerLabel: lkl.reviewed_by ? String(lkl.reviewed_by) : 'Koordinator Wilayah',
        actionRequired,
        actionOwner,
        reviewerNote: lkl.review_note ? String(lkl.review_note) : null,
        slaDueAt: null,
        nextStageLabel,
        steps,
        history: historyRows.map((h) => ({
          id: String(h.id),
          action: String(h.action),
          fromStatus: h.from_status ? String(h.from_status) : null,
          toStatus: String(h.to_status),
          stageLabel: String(h.stage_label || h.to_status),
          actorName: String(h.actor_name),
          actorRole: ROLE_LABELS[h.actor_role as RoleCode] ?? String(h.actor_role),
          note: String(h.note || ''),
          createdAt: String(h.created_at),
        })),
      } satisfies ProcessTrackerPayload);
      return;
    }

    // Persuratan
    if (!hasPermission(user.permissions, 'persuratan', 'view')) {
      res.status(403).json({ error: 'Tidak memiliki izin melihat persuratan.' });
      return;
    }
    const corr = db.prepare('SELECT * FROM correspondence WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!corr) {
      res.status(404).json({ error: 'Surat tidak ditemukan.' });
      return;
    }
    if (user.role === 'koordinator_wilayah' && user.provinceCode && corr.province_code && corr.province_code !== user.provinceCode && corr.created_by !== user.id) {
      res.status(403).json({ error: 'Surat berada di luar wilayah provinsi Anda.' });
      return;
    }
    if (user.role === 'duta' && corr.created_by !== user.id && corr.province_code !== user.provinceCode) {
      res.status(403).json({ error: 'Tidak memiliki akses ke surat ini.' });
      return;
    }
    const dispRows = db
      .prepare('SELECT * FROM correspondence_dispositions WHERE correspondence_id = ? ORDER BY created_at ASC')
      .all(id) as Record<string, unknown>[];

    const status = String(corr.status);
    const activeDisp = dispRows.find((d) => String(d.status) !== 'selesai') || dispRows[dispRows.length - 1];
    const steps: ProcessTrackerStep[] = [
      {
        key: 'recorded',
        label: '1. Registrasi Surat',
        description: `Surat ${String(corr.direction)} tercatat dengan nomor ${String(corr.reference_number)}.`,
        state: 'selesai',
        ownerRoleLabel: String(corr.created_by_name),
      },
      {
        key: 'disposition',
        label: '2. Disposisi & Tindak Lanjut',
        description: dispRows.length > 0 ? `${dispRows.length} disposisi diterbitkan.` : 'Menunggu arahan disposisi pimpinan/sekretariat.',
        state: status === 'selesai' || status === 'diarsipkan' ? 'selesai' : 'aktif',
        ownerRoleLabel: activeDisp ? String(activeDisp.to_user_name) : 'Sekretariat Nasional',
      },
      {
        key: 'archived',
        label: '3. Penyelesaian & Arsip',
        description: 'Seluruh disposisi selesai dan surat diarsipkan.',
        state: status === 'selesai' || status === 'diarsipkan' ? 'selesai' : 'menunggu',
        ownerRoleLabel: 'Sekretariat Nasional',
      },
    ];

    res.json({
      entityType: 'persuratan',
      entityId: id,
      referenceNumber: String(corr.reference_number),
      title: String(corr.subject),
      status,
      currentStageLabel: status === 'selesai' ? 'Selesai Ditindaklanjuti' : dispRows.length > 0 ? 'Dalam Proses Disposisi' : 'Tercatat di Agenda Surat',
      previousStageLabel: dispRows.length > 0 ? 'Registrasi Surat' : null,
      currentReviewerLabel: activeDisp ? String(activeDisp.to_user_name) : String(corr.created_by_name),
      actionRequired: activeDisp ? String(activeDisp.instruction) : 'Tentukan penerima disposisi atau tandai tindak lanjut surat selesai.',
      actionOwner: activeDisp ? String(activeDisp.to_user_name) : 'Sekretariat / Pimpinan',
      reviewerNote: activeDisp?.response_note ? String(activeDisp.response_note) : null,
      slaDueAt: activeDisp?.due_date ? String(activeDisp.due_date) : null,
      nextStageLabel: status === 'selesai' ? null : 'Penyelesaian & Arsip Surat',
      steps,
      history: dispRows.map((d) => ({
        id: String(d.id),
        action: String(d.status),
        fromStatus: null,
        toStatus: String(d.status),
        stageLabel: `Disposisi ke ${String(d.to_user_name)}`,
        actorName: String(d.from_user_name),
        actorRole: 'Disposisi',
        note: String(d.instruction),
        createdAt: String(d.created_at),
      })),
    } satisfies ProcessTrackerPayload);
  });

  // ==================== 4. PROPOSAL SOFT-DELETE & RESTORE ====================
  app.post('/api/proposals/:id/soft-delete', requireAuth, requirePermission('proposal', 'edit'), (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const prop = db.prepare('SELECT * FROM proposals WHERE id = ?').get(String(req.params.id)) as Record<string, unknown> | undefined;
    if (!prop) {
      res.status(404).json({ error: 'Proposal tidak ditemukan.' });
      return;
    }
    const isAdmin = ['super_admin', 'wakil_super_admin'].includes(user.role);
    const isOwner = prop.applicant_personnel_id === user.personnelId || prop.applicant_personnel_id === user.id;
    if (!isAdmin && !isOwner) {
      res.status(403).json({ error: 'Anda hanya dapat menghapus draft proposal milik sendiri.' });
      return;
    }
    if (String(prop.status) !== 'draft') {
      res.status(409).json({ error: 'Hanya proposal berstatus draft yang dapat dipindahkan ke tempat sampah. Proposal aktif tidak dapat dihapus.' });
      return;
    }
    const now = new Date().toISOString();
    db.prepare('UPDATE proposals SET soft_deleted_at = ?, soft_deleted_by = ?, pre_delete_status = ?, updated_at = ? WHERE id = ?').run(
      now,
      user.fullName,
      String(prop.status),
      now,
      String(prop.id)
    );
    writeAuditLog(db, user, 'SOFT_DELETE_PROPOSAL_DRAFT', 'proposal', String(prop.reference_number));
    res.json({ ok: true, softDeletedAt: now });
  });

  app.post('/api/proposals/:id/restore', requireAuth, requirePermission('proposal', 'edit'), (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const prop = db.prepare('SELECT * FROM proposals WHERE id = ?').get(String(req.params.id)) as Record<string, unknown> | undefined;
    if (!prop) {
      res.status(404).json({ error: 'Proposal tidak ditemukan.' });
      return;
    }
    const isAdmin = ['super_admin', 'wakil_super_admin'].includes(user.role);
    const isOwner = prop.applicant_personnel_id === user.personnelId || prop.applicant_personnel_id === user.id;
    if (!isAdmin && !isOwner) {
      res.status(403).json({ error: 'Akses ditolak untuk memulihkan proposal ini.' });
      return;
    }
    if (!prop.soft_deleted_at) {
      res.status(409).json({ error: 'Proposal tidak sedang berada di tempat sampah.' });
      return;
    }
    const now = new Date().toISOString();
    db.prepare('UPDATE proposals SET soft_deleted_at = NULL, soft_deleted_by = NULL, status = COALESCE(pre_delete_status, \'draft\'), updated_at = ? WHERE id = ?').run(
      now,
      String(prop.id)
    );
    writeAuditLog(db, user, 'RESTORE_PROPOSAL_DRAFT', 'proposal', String(prop.reference_number));
    res.json({ ok: true });
  });

  // ==================== 5. GLOBAL ERROR & SUPPORT CENTER (/kendala) ====================
  app.get('/api/support-tickets/routing', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (user.role !== 'super_admin') {
      res.status(403).json({ error: 'Hanya Super Admin yang berwenang melihat dan mengatur routing otomatis tiket kendala.' });
      return;
    }
    const db = getDb();
    const rows = db.prepare('SELECT * FROM support_ticket_routing ORDER BY category ASC').all() as Record<string, unknown>[];
    const historyRows = db
      .prepare('SELECT * FROM support_ticket_routing_history ORDER BY created_at DESC LIMIT 30')
      .all() as Record<string, unknown>[];
    res.json({
      routingRules: rows.map((r) => ({
        category: String(r.category) as SupportTicketCategory,
        assigneeUserId: r.assignee_user_id ? String(r.assignee_user_id) : null,
        assigneeName: r.assignee_name ? String(r.assignee_name) : null,
        backupAssigneeUserId: r.backup_assignee_user_id ? String(r.backup_assignee_user_id) : null,
        backupAssigneeName: r.backup_assignee_name ? String(r.backup_assignee_name) : null,
        targetRole: String(r.target_role || 'sekretariat_nasional'),
        slaHours: Number(r.sla_hours || 24),
        priority: String(r.priority || 'sedang') as SupportTicketPriority,
        isActive: r.is_active === undefined || r.is_active === null ? true : Boolean(r.is_active),
        updatedBy: r.updated_by ? String(r.updated_by) : null,
        updatedAt: String(r.updated_at),
      })),
      history: historyRows.map((h) => ({
        id: String(h.id),
        category: String(h.category) as SupportTicketCategory,
        assigneeUserId: h.assignee_user_id ? String(h.assignee_user_id) : null,
        assigneeName: h.assignee_name ? String(h.assignee_name) : null,
        backupAssigneeUserId: h.backup_assignee_user_id ? String(h.backup_assignee_user_id) : null,
        backupAssigneeName: h.backup_assignee_name ? String(h.backup_assignee_name) : null,
        targetRole: String(h.target_role || 'sekretariat_nasional'),
        slaHours: Number(h.sla_hours || 24),
        priority: String(h.priority || 'sedang'),
        isActive: Boolean(h.is_active),
        actorName: String(h.actor_name),
        createdAt: String(h.created_at),
      })),
    });
  });

  app.put('/api/support-tickets/routing', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (user.role !== 'super_admin') {
      writeAuditLog(dbFromReq(), user, 'UPDATE_SUPPORT_ROUTING', 'support_ticket_routing', 'rules', 'ditolak', 'Role bukan super_admin');
      res.status(403).json({ error: 'Hanya Super Admin yang berwenang mengatur routing kategori dan penanggung jawab tiket.' });
      return;
    }
    const db = getDb();
    const rules = Array.isArray(req.body?.rules) ? (req.body.rules as Record<string, unknown>[]) : [];
    const validCategories = new Set(['bug_fungsional', 'kesalahan_akses', 'data_tidak_sesuai', 'kendala_unggah', 'kinerja_lambat', 'saran_perbaikan']);
    const validPriorities = new Set(['rendah', 'sedang', 'tinggi', 'kritis']);
    const now = new Date().toISOString();

    let updatedCount = 0;
    for (const rule of rules) {
      const cat = String(rule.category || '').trim();
      if (!validCategories.has(cat)) continue;
      let assigneeUserId: string | null = null;
      let assigneeName: string | null = null;
      if (rule.assigneeUserId) {
        const pic = db
          .prepare("SELECT id, full_name FROM users WHERE id = ? AND account_status = 'aktif'")
          .get(String(rule.assigneeUserId)) as { id: string; full_name: string } | undefined;
        if (pic) {
          assigneeUserId = pic.id;
          assigneeName = pic.full_name;
        }
      }
      let backupAssigneeUserId: string | null = null;
      let backupAssigneeName: string | null = null;
      if (rule.backupAssigneeUserId) {
        const bpic = db
          .prepare("SELECT id, full_name FROM users WHERE id = ? AND account_status = 'aktif'")
          .get(String(rule.backupAssigneeUserId)) as { id: string; full_name: string } | undefined;
        if (bpic) {
          backupAssigneeUserId = bpic.id;
          backupAssigneeName = bpic.full_name;
        }
      }
      const targetRole = String(rule.targetRole || 'sekretariat_nasional').slice(0, 64);
      const slaHours = Math.max(1, Math.min(168, Number(rule.slaHours) || 24));
      const priority = validPriorities.has(String(rule.priority)) ? String(rule.priority) : 'sedang';
      const isActive = rule.isActive === false || rule.isActive === 0 ? 0 : 1;

      db.prepare(
        `INSERT INTO support_ticket_routing (category, assignee_user_id, assignee_name, backup_assignee_user_id, backup_assignee_name, target_role, sla_hours, priority, is_active, updated_by, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(category) DO UPDATE SET
           assignee_user_id = excluded.assignee_user_id,
           assignee_name = excluded.assignee_name,
           backup_assignee_user_id = excluded.backup_assignee_user_id,
           backup_assignee_name = excluded.backup_assignee_name,
           target_role = excluded.target_role,
           sla_hours = excluded.sla_hours,
           priority = excluded.priority,
           is_active = excluded.is_active,
           updated_by = excluded.updated_by,
           updated_at = excluded.updated_at`
      ).run(cat, assigneeUserId, assigneeName, backupAssigneeUserId, backupAssigneeName, targetRole, slaHours, priority, isActive, user.fullName, now);

      db.prepare(
        `INSERT INTO support_ticket_routing_history (
           id, category, assignee_user_id, assignee_name, backup_assignee_user_id, backup_assignee_name,
           target_role, sla_hours, priority, is_active, actor_user_id, actor_name, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        crypto.randomUUID(),
        cat,
        assigneeUserId,
        assigneeName,
        backupAssigneeUserId,
        backupAssigneeName,
        targetRole,
        slaHours,
        priority,
        isActive,
        user.id,
        user.fullName,
        now
      );
      updatedCount += 1;
    }

    writeAuditLog(db, user, 'UPDATE_SUPPORT_ROUTING', 'support_ticket_routing', 'rules', 'berhasil', `${updatedCount} aturan diperbarui`);
    res.json({ ok: true, updatedCount });
  });

  function dbFromReq() {
    return getDb();
  }

  app.get('/api/support-tickets', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const canManageAll = ['super_admin', 'wakil_super_admin', 'penanggung_jawab', 'sekretariat_nasional'].includes(user.role);

    let sql = 'SELECT * FROM support_tickets WHERE 1=1';
    const params: string[] = [];
    if (!canManageAll) {
      sql += ' AND user_id = ?';
      params.push(user.id);
    } else if (req.query.mine === '1') {
      sql += ' AND user_id = ?';
      params.push(user.id);
    }
    if (req.query.status && typeof req.query.status === 'string') {
      sql += ' AND status = ?';
      params.push(req.query.status);
    }
    sql += ' ORDER BY COALESCE(last_message_at, updated_at, created_at) DESC LIMIT 100';

    const msgCounts = new Map<string, number>();
    const countSql = canManageAll
      ? 'SELECT ticket_id, COUNT(*) AS c FROM ticket_messages GROUP BY ticket_id'
      : 'SELECT ticket_id, COUNT(*) AS c FROM ticket_messages WHERE COALESCE(is_internal, 0) = 0 GROUP BY ticket_id';
    const countRows = db.prepare(countSql).all() as {
      ticket_id: string;
      c: number;
    }[];
    for (const cr of countRows) {
      msgCounts.set(String(cr.ticket_id), Number(cr.c || 0));
    }

    const rows = db.prepare(sql).all(...params) as Record<string, unknown>[];
    const tickets = rows.map((r) => ({
      id: String(r.id),
      ticketNumber: String(r.ticket_number),
      userId: String(r.user_id),
      userName: String(r.user_name),
      userRole: String(r.user_role),
      provinceCode: r.province_code ? String(r.province_code) : null,
      provinceName: r.province_code ? PROVINCE_BY_CODE.get(String(r.province_code))?.name ?? null : null,
      pagePath: String(r.page_path),
      moduleName: String(r.module_name),
      category: String(r.category) as SupportTicketCategory,
      title: String(r.title || ''),
      description: String(r.description),
      screenshotFileId: r.screenshot_file_id ? String(r.screenshot_file_id) : null,
      screenshotFileName: r.screenshot_file_name ? String(r.screenshot_file_name) : null,
      videoFileId: r.video_file_id ? String(r.video_file_id) : null,
      videoFileName: r.video_file_name ? String(r.video_file_name) : null,
      errorRefCode: r.error_ref_code ? String(r.error_ref_code) : null,
      priority: String(r.priority) as SupportTicketPriority,
      status: String(r.status) as SupportTicketStatus,
      assignedToId: r.assigned_to_id ? String(r.assigned_to_id) : null,
      assignedToName: r.assigned_to_name ? String(r.assigned_to_name) : null,
      adminNote: canManageAll ? String(r.admin_note || '') : '',
      resolutionNote: String(r.resolution_note || ''),
      closedReason: r.closed_reason ? String(r.closed_reason) : null,
      closeRequestedAt: r.close_requested_at ? String(r.close_requested_at) : null,
      closeRequestedBy: r.close_requested_by ? String(r.close_requested_by) : null,
      closeApprovedAt: r.close_approved_at ? String(r.close_approved_at) : null,
      firstStaffReplyAt: r.first_staff_reply_at ? String(r.first_staff_reply_at) : null,
      reopenedAt: r.reopened_at ? String(r.reopened_at) : null,
      lastMessageAt: r.last_message_at ? String(r.last_message_at) : null,
      messageCount: msgCounts.get(String(r.id)) ?? 0,
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
      resolvedAt: r.resolved_at ? String(r.resolved_at) : null,
    }));

    // Sanitized system error list strictly for admin triage
    const systemErrors = canManageAll
      ? (db
          .prepare('SELECT reference_code, http_status, route, created_at FROM system_errors ORDER BY created_at DESC LIMIT 15')
          .all() as { reference_code: string; http_status: number; route: string; created_at: string }[])
      : [];

    const handlers = canManageAll
      ? (db
          .prepare("SELECT id, full_name, role FROM users WHERE account_status = 'aktif' AND role IN ('super_admin', 'wakil_super_admin', 'sekretariat_nasional', 'penanggung_jawab') ORDER BY full_name ASC")
          .all() as { id: string; full_name: string; role: string }[])
      : [];

    const routingRules = user.role === 'super_admin'
      ? (db.prepare('SELECT * FROM support_ticket_routing ORDER BY category ASC').all() as Record<string, unknown>[]).map((r) => ({
          category: String(r.category) as SupportTicketCategory,
          assigneeUserId: r.assignee_user_id ? String(r.assignee_user_id) : null,
          assigneeName: r.assignee_name ? String(r.assignee_name) : null,
          backupAssigneeUserId: r.backup_assignee_user_id ? String(r.backup_assignee_user_id) : null,
          backupAssigneeName: r.backup_assignee_name ? String(r.backup_assignee_name) : null,
          targetRole: String(r.target_role || 'sekretariat_nasional'),
          slaHours: Number(r.sla_hours || 24),
          priority: String(r.priority || 'sedang') as SupportTicketPriority,
          isActive: r.is_active === undefined || r.is_active === null ? true : Boolean(r.is_active),
          updatedBy: r.updated_by ? String(r.updated_by) : null,
          updatedAt: String(r.updated_at),
        }))
      : [];

    const routingHistory = user.role === 'super_admin'
      ? (db.prepare('SELECT * FROM support_ticket_routing_history ORDER BY created_at DESC LIMIT 20').all() as Record<string, unknown>[]).map((h) => ({
          id: String(h.id),
          category: String(h.category) as SupportTicketCategory,
          assigneeUserId: h.assignee_user_id ? String(h.assignee_user_id) : null,
          assigneeName: h.assignee_name ? String(h.assignee_name) : null,
          backupAssigneeUserId: h.backup_assignee_user_id ? String(h.backup_assignee_user_id) : null,
          backupAssigneeName: h.backup_assignee_name ? String(h.backup_assignee_name) : null,
          slaHours: Number(h.sla_hours || 24),
          priority: String(h.priority || 'sedang'),
          isActive: Boolean(h.is_active),
          actorName: String(h.actor_name),
          createdAt: String(h.created_at),
        }))
      : [];

    const responseEta = computeSupportEta(db);

    res.json({ tickets, canManageAll, canEditRouting: user.role === 'super_admin', systemErrors, handlers, routingRules, routingHistory, responseEta });
  });

  app.get('/api/support-tickets/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const id = String(req.params.id);
    const r = db.prepare('SELECT * FROM support_tickets WHERE id = ? OR ticket_number = ? LIMIT 1').get(id, id) as Record<string, unknown> | undefined;
    if (!r) {
      res.status(404).json({ error: 'Tiket kendala tidak ditemukan.' });
      return;
    }
    const canManageAll = ['super_admin', 'wakil_super_admin', 'penanggung_jawab', 'sekretariat_nasional'].includes(user.role);
    if (!canManageAll && String(r.user_id) !== user.id) {
      res.status(403).json({ error: 'Anda tidak berwenang mengakses ruang percakapan tiket ini.' });
      return;
    }
    const countRow = db
      .prepare(
        canManageAll
          ? 'SELECT COUNT(*) AS c FROM ticket_messages WHERE ticket_id = ?'
          : 'SELECT COUNT(*) AS c FROM ticket_messages WHERE ticket_id = ? AND COALESCE(is_internal, 0) = 0'
      )
      .get(String(r.id)) as { c: number } | undefined;

    const handlers = canManageAll
      ? (db
          .prepare("SELECT id, full_name, role FROM users WHERE account_status = 'aktif' AND role IN ('super_admin', 'wakil_super_admin', 'sekretariat_nasional', 'penanggung_jawab') ORDER BY full_name ASC")
          .all() as { id: string; full_name: string; role: string }[])
      : [];

    res.json({
      ticket: {
        id: String(r.id),
        ticketNumber: String(r.ticket_number),
        userId: String(r.user_id),
        userName: String(r.user_name),
        userRole: String(r.user_role),
        provinceCode: r.province_code ? String(r.province_code) : null,
        provinceName: r.province_code ? PROVINCE_BY_CODE.get(String(r.province_code))?.name ?? null : null,
        pagePath: String(r.page_path),
        moduleName: String(r.module_name),
        category: String(r.category) as SupportTicketCategory,
        title: String(r.title || ''),
        description: String(r.description),
        screenshotFileId: r.screenshot_file_id ? String(r.screenshot_file_id) : null,
        screenshotFileName: r.screenshot_file_name ? String(r.screenshot_file_name) : null,
        videoFileId: r.video_file_id ? String(r.video_file_id) : null,
        videoFileName: r.video_file_name ? String(r.video_file_name) : null,
        errorRefCode: r.error_ref_code ? String(r.error_ref_code) : null,
        priority: String(r.priority) as SupportTicketPriority,
        status: String(r.status) as SupportTicketStatus,
        assignedToId: r.assigned_to_id ? String(r.assigned_to_id) : null,
        assignedToName: r.assigned_to_name ? String(r.assigned_to_name) : null,
        adminNote: canManageAll ? String(r.admin_note || '') : '',
        resolutionNote: String(r.resolution_note || ''),
        closedReason: r.closed_reason ? String(r.closed_reason) : null,
        closeRequestedAt: r.close_requested_at ? String(r.close_requested_at) : null,
        closeRequestedBy: r.close_requested_by ? String(r.close_requested_by) : null,
        closeApprovedAt: r.close_approved_at ? String(r.close_approved_at) : null,
        firstStaffReplyAt: r.first_staff_reply_at ? String(r.first_staff_reply_at) : null,
        reopenedAt: r.reopened_at ? String(r.reopened_at) : null,
        lastMessageAt: r.last_message_at ? String(r.last_message_at) : null,
        messageCount: Number(countRow?.c || 0),
        createdAt: String(r.created_at),
        updatedAt: String(r.updated_at),
        resolvedAt: r.resolved_at ? String(r.resolved_at) : null,
      },
      canManageAll,
      handlers,
      responseEta: computeSupportEta(db),
    });
  });

  app.post('/api/support-tickets', requireAuth, idempotencyGuard, async (req: AuthenticatedRequest, res: Response) => {
    const b = req.body ?? {};
    const title = String(b.title || '').trim();
    const description = String(b.description || '').trim();
    const pagePath = String(b.pagePath || '/beranda').trim().slice(0, 180);
    if (title.length < 4 || description.length < 10) {
      res.status(422).json({ error: 'Ringkasan judul (min. 4 karakter) dan uraian kendala (min. 10 karakter) wajib diisi.' });
      return;
    }

    const validCategories = new Set(['bug_fungsional', 'kesalahan_akses', 'data_tidak_sesuai', 'kendala_unggah', 'kinerja_lambat', 'saran_perbaikan']);
    const category = validCategories.has(String(b.category)) ? String(b.category) : 'bug_fungsional';
    const validPriority = new Set(['rendah', 'sedang', 'tinggi', 'kritis']);
    const priority = validPriority.has(String(b.priority)) ? String(b.priority) : 'sedang';

    const db = getDb();
    const user = req.authUser!;
    const id = crypto.randomUUID();
    const ticketNumber = nextReferenceNumber(db, 'TIKET');
    const now = new Date().toISOString();

    const routeRule = db
      .prepare('SELECT assignee_user_id, assignee_name, backup_assignee_user_id, backup_assignee_name, priority, is_active FROM support_ticket_routing WHERE category = ?')
      .get(category) as
      | {
          assignee_user_id: string | null;
          assignee_name: string | null;
          backup_assignee_user_id: string | null;
          backup_assignee_name: string | null;
          priority: string | null;
          is_active: number | null;
        }
      | undefined;

    let assignedToId: string | null = null;
    let assignedToName: string | null = null;
    const ruleIsActive = !routeRule || routeRule.is_active === null || routeRule.is_active === undefined || Number(routeRule.is_active) === 1;
    if (ruleIsActive && routeRule?.assignee_user_id) {
      const pic = db
        .prepare("SELECT id, full_name FROM users WHERE id = ? AND account_status = 'aktif'")
        .get(routeRule.assignee_user_id) as { id: string; full_name: string } | undefined;
      if (pic) {
        assignedToId = pic.id;
        assignedToName = pic.full_name;
      }
    }
    if (ruleIsActive && !assignedToId && routeRule?.backup_assignee_user_id) {
      const backupPic = db
        .prepare("SELECT id, full_name FROM users WHERE id = ? AND account_status = 'aktif'")
        .get(routeRule.backup_assignee_user_id) as { id: string; full_name: string } | undefined;
      if (backupPic) {
        assignedToId = backupPic.id;
        assignedToName = backupPic.full_name;
      }
    }
    const effectivePriority = b.priority && validPriority.has(String(b.priority))
      ? String(b.priority)
      : routeRule?.priority && validPriority.has(String(routeRule.priority))
      ? String(routeRule.priority)
      : priority;
    const initialStatus = assignedToId ? 'ditangani' : 'menunggu_penugasan';

    db.prepare(
      `INSERT INTO support_tickets (
        id, ticket_number, user_id, user_name, user_role, province_code, page_path, module_name,
        category, title, description, screenshot_file_id, screenshot_file_name, video_file_id, video_file_name, error_ref_code,
        priority, status, assigned_to_id, assigned_to_name, admin_note, resolution_note, last_message_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', '', ?, ?, ?)`
    ).run(
      id,
      ticketNumber,
      user.id,
      user.fullName,
      user.role,
      user.provinceCode,
      pagePath,
      String(b.moduleName || 'umum').slice(0, 64),
      category,
      title.slice(0, 200),
      description.slice(0, 2500),
      b.screenshotFileId ? String(b.screenshotFileId) : null,
      b.screenshotFileName ? String(b.screenshotFileName) : null,
      b.videoFileId ? String(b.videoFileId) : null,
      b.videoFileName ? String(b.videoFileName) : null,
      b.errorRefCode ? String(b.errorRefCode).slice(0, 64) : null,
      effectivePriority,
      initialStatus,
      assignedToId,
      assignedToName,
      now,
      now,
      now
    );

    // Persist automatic welcome message inside conversation history
    db.prepare(
      `INSERT INTO ticket_messages (
        id, ticket_id, sender_user_id, sender_name, sender_role, is_staff, is_internal, message, created_at
      ) VALUES (?, ?, 'system-helpdesk', 'Sistem Pusat Kendala SATU DPBI', 'Sistem Otomatis', 1, 0, ?, ?)`
    ).run(
      crypto.randomUUID(),
      id,
      `Selamat datang di Pusat Kendala & Pemulihan Operasional SATU DPBI. Tiket Anda (${ticketNumber}${
        assignedToName ? ` · PIC: ${assignedToName}` : ''
      }) sudah berhasil dibuat. Petugas kami akan membantu meninjau kendala yang disampaikan. Silakan sampaikan informasi tambahan atau unggah dokumen pendukung melalui ruang percakapan ini.`,
      now
    );

    const ticketPath = `/kendala/${encodeURIComponent(id)}`;
    if (assignedToId) {
      createNotificationIdempotent(db, {
        userId: assignedToId,
        title: `Tiket Kendala ${ticketNumber} Ditugaskan`,
        message: `${user.fullName} mengirim laporan "${title.slice(0, 80)}".`,
        category: 'Dukungan',
        targetPath: ticketPath,
        eventKey: `ticket-assign:${id}:${assignedToId}`,
      });
    } else {
      const staffAlerts = db
        .prepare("SELECT id FROM users WHERE account_status = 'aktif' AND role IN ('super_admin', 'sekretariat_nasional') AND id != ? LIMIT 6")
        .all(user.id) as { id: string }[];
      for (const stf of staffAlerts) {
        createNotificationIdempotent(db, {
          userId: stf.id,
          title: `Tiket Kendala Baru ${ticketNumber}`,
          message: `${user.fullName} melaporkan "${title.slice(0, 80)}" (menunggu penugasan).`,
          category: 'Dukungan',
          targetPath: ticketPath,
          eventKey: `ticket-new:${id}:${stf.id}`,
        });
      }
    }

    createNotificationIdempotent(db, {
      userId: user.id,
      title: `Tiket Kendala ${ticketNumber} Tercatat`,
      message: `Laporan "${title.slice(0, 80)}" masuk antrean Pusat Kendala.`,
      category: 'Dukungan',
      targetPath: ticketPath,
      eventKey: `ticket-created-self:${id}`,
    });

    const appUrl = (process.env.APP_URL || 'https://satu.dutapelajarberbudaya.web.id').replace(/\/$/, '');
    const reporterRow = db.prepare('SELECT email FROM users WHERE id = ?').get(user.id) as { email: string } | undefined;
    if (reporterRow?.email) {
      await sendTransactionalEmail(db, {
        templateCode: 'laporan_kendala_diterima',
        toEmail: reporterRow.email,
        toName: user.fullName,
        userId: user.id,
        role: user.roleLabel,
        provinsi: user.provinceName || 'Nasional',
        referenceCode: ticketNumber,
        tautan: `${appUrl}${ticketPath}`,
        fallbackSubject: `[SATU DPBI] Laporan Kendala ${ticketNumber} Diterima`,
        fallbackBody: `Yth. ${user.fullName},\n\nLaporan kendala Anda (${ticketNumber} — ${title}) telah diterima dan tercatat di Pusat Kendala SATU DPBI.\n\nBuka ruang percakapan tiket melalui: ${appUrl}${ticketPath}`,
        actorId: user.id,
        actorName: user.fullName,
      });
    }

    writeAuditLog(db, user, 'CREATE_SUPPORT_TICKET', 'support_ticket', ticketNumber, 'berhasil', title.slice(0, 80));
    writeActivityTimeline(db, 'Dukungan', `Tiket Kendala ${ticketNumber}`, `${user.fullName} melaporkan kendala pada ${pagePath}.`, user.fullName, user.provinceCode, user.batchId, ticketPath);
    res.status(201).json({ ok: true, id, ticketNumber, status: initialStatus, assignedToName });
  });

  app.get('/api/support-tickets/:id/messages', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const id = String(req.params.id);
    const ticket = db.prepare('SELECT * FROM support_tickets WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!ticket) {
      res.status(404).json({ error: 'Tiket kendala tidak ditemukan.' });
      return;
    }
    const canManageAll = ['super_admin', 'wakil_super_admin', 'penanggung_jawab', 'sekretariat_nasional'].includes(user.role);
    if (!canManageAll && String(ticket.user_id) !== user.id) {
      res.status(403).json({ error: 'Anda tidak berwenang membuka percakapan tiket milik pengguna lain.' });
      return;
    }

    const msgSql = canManageAll
      ? 'SELECT * FROM ticket_messages WHERE ticket_id = ? ORDER BY created_at ASC'
      : 'SELECT * FROM ticket_messages WHERE ticket_id = ? AND COALESCE(is_internal, 0) = 0 ORDER BY created_at ASC';
    const rows = db.prepare(msgSql).all(id) as Record<string, unknown>[];
    const msgById = new Map<string, Record<string, unknown>>();
    for (const row of rows) {
      msgById.set(String(row.id), row);
    }

    res.json({
      messages: rows.map((m) => {
        const replyId = m.reply_to_message_id ? String(m.reply_to_message_id) : null;
        const parentMsg = replyId ? msgById.get(replyId) : undefined;
        return {
          id: String(m.id),
          ticketId: String(m.ticket_id),
          senderUserId: String(m.sender_user_id),
          senderName: String(m.sender_name),
          senderRole: String(m.sender_role),
          isStaff: Boolean(m.is_staff),
          isInternal: Boolean(m.is_internal),
          replyToMessageId: replyId,
          replyToSenderName: parentMsg ? String(parentMsg.sender_name) : null,
          replyToSnippet: parentMsg
            ? String(parentMsg.message || parentMsg.attachment_file_name || '').slice(0, 120)
            : null,
          message: String(m.message),
          attachmentFileId: m.attachment_file_id ? String(m.attachment_file_id) : null,
          attachmentFileName: m.attachment_file_name ? String(m.attachment_file_name) : null,
          attachmentMimeType: m.attachment_mime_type ? String(m.attachment_mime_type) : null,
          createdAt: String(m.created_at),
        };
      }),
    });
  });

  app.post('/api/support-tickets/:id/messages', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const id = String(req.params.id);
    const ticket = db.prepare('SELECT * FROM support_tickets WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!ticket) {
      res.status(404).json({ error: 'Tiket kendala tidak ditemukan.' });
      return;
    }
    const canManageAll = ['super_admin', 'wakil_super_admin', 'penanggung_jawab', 'sekretariat_nasional'].includes(user.role);
    if (!canManageAll && String(ticket.user_id) !== user.id) {
      res.status(403).json({ error: 'Anda tidak berwenang mengirim balasan pada tiket ini.' });
      return;
    }

    const b = req.body ?? {};
    const messageText = String(b.message || '').trim();
    const attachmentFileId = b.attachmentFileId ? String(b.attachmentFileId).trim() : null;
    const attachmentFileName = b.attachmentFileName ? String(b.attachmentFileName).trim() : null;
    const attachmentMimeType = b.attachmentMimeType ? String(b.attachmentMimeType).trim() : null;
    const requestedInternal = Boolean(b.isInternal);
    let replyToMessageId: string | null = b.replyToMessageId ? String(b.replyToMessageId).trim() : null;

    if (requestedInternal && !canManageAll) {
      res.status(403).json({ error: 'Hanya pengelola dukungan yang dapat menambahkan catatan internal staf.' });
      return;
    }
    const isInternal = requestedInternal && canManageAll;

    if (replyToMessageId) {
      const parentRow = db
        .prepare('SELECT id, is_internal FROM ticket_messages WHERE id = ? AND ticket_id = ?')
        .get(replyToMessageId, id) as { id: string; is_internal: number } | undefined;
      if (!parentRow || (Boolean(parentRow.is_internal) && !canManageAll)) {
        replyToMessageId = null;
      }
    }

    if (!messageText && !attachmentFileId) {
      res.status(422).json({ error: 'Pesan balasan atau lampiran bukti wajib diisi.' });
      return;
    }

    const isStaffReply = canManageAll && (String(ticket.user_id) !== user.id || isInternal);
    const msgId = crypto.randomUUID();
    const now = new Date().toISOString();

    db.prepare(
      `INSERT INTO ticket_messages (
        id, ticket_id, sender_user_id, sender_name, sender_role, is_staff, is_internal, reply_to_message_id, message,
        attachment_file_id, attachment_file_name, attachment_mime_type, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      msgId,
      id,
      user.id,
      user.fullName,
      ROLE_LABELS[user.role] ?? user.role,
      isStaffReply ? 1 : 0,
      isInternal ? 1 : 0,
      replyToMessageId,
      messageText.slice(0, 2500),
      attachmentFileId,
      attachmentFileName,
      attachmentMimeType,
      now
    );

    // Clear active typing record for sender
    db.prepare('DELETE FROM support_ticket_typing WHERE ticket_id = ? AND user_id = ?').run(id, user.id);

    const currentStatus = String(ticket.status);
    let nextStatus = currentStatus;
    if (!isInternal && !['selesai', 'ditutup', 'ditolak'].includes(currentStatus)) {
      nextStatus = isStaffReply ? 'menunggu_informasi_pengguna' : 'menunggu_tindak_lanjut';
    }

    if (isInternal) {
      db.prepare('UPDATE support_tickets SET updated_at = ? WHERE id = ?').run(now, id);
    } else if (isStaffReply && !ticket.first_staff_reply_at) {
      db.prepare(
        'UPDATE support_tickets SET status = ?, last_message_at = ?, first_staff_reply_at = ?, updated_at = ? WHERE id = ?'
      ).run(nextStatus, now, now, now, id);
    } else {
      db.prepare('UPDATE support_tickets SET status = ?, last_message_at = ?, updated_at = ? WHERE id = ?').run(
        nextStatus,
        now,
        now,
        id
      );
    }

    if (!isInternal) {
      const ticketPath = `/kendala/${encodeURIComponent(id)}`;
      if (isStaffReply) {
        createNotificationIdempotent(db, {
          userId: String(ticket.user_id),
          title: `Balasan Tim pada Tiket ${String(ticket.ticket_number)}`,
          message: messageText ? messageText.slice(0, 140) : 'Tim dukungan melampirkan pembaruan bukti.',
          category: 'Dukungan',
          targetPath: ticketPath,
          eventKey: `ticket-reply:${msgId}`,
        });
      } else if (ticket.assigned_to_id) {
        createNotificationIdempotent(db, {
          userId: String(ticket.assigned_to_id),
          title: `Pelapor Membalas Tiket ${String(ticket.ticket_number)}`,
          message: messageText ? messageText.slice(0, 140) : 'Pelapor mengunggah lampiran tambahan.',
          category: 'Dukungan',
          targetPath: ticketPath,
          eventKey: `ticket-reply:${msgId}`,
        });
      }
    }

    writeAuditLog(
      db,
      user,
      isInternal ? 'ADD_SUPPORT_INTERNAL_NOTE' : 'REPLY_SUPPORT_TICKET',
      'support_ticket',
      String(ticket.ticket_number),
      'berhasil',
      isInternal ? 'Catatan Internal Staf' : isStaffReply ? 'Balasan Pengelola' : 'Balasan Pelapor'
    );
    res.status(201).json({
      ok: true,
      id: msgId,
      status: nextStatus,
      nextStatus,
      isStaff: isStaffReply,
      isInternal,
      createdAt: now,
    });
  });

  app.get('/api/support-tickets/:id/typing', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const id = String(req.params.id);
    const ticket = db.prepare('SELECT user_id FROM support_tickets WHERE id = ?').get(id) as { user_id: string } | undefined;
    if (!ticket) {
      res.status(404).json({ error: 'Tiket kendala tidak ditemukan.' });
      return;
    }
    const canManageAll = ['super_admin', 'wakil_super_admin', 'penanggung_jawab', 'sekretariat_nasional'].includes(user.role);
    if (!canManageAll && String(ticket.user_id) !== user.id) {
      res.status(403).json({ error: 'Akses ditolak.' });
      return;
    }
    const cutoffIso = new Date(Date.now() - 6000).toISOString();
    db.prepare('DELETE FROM support_ticket_typing WHERE updated_at < ?').run(cutoffIso);
    const rows = db
      .prepare('SELECT user_id, user_name, user_role, updated_at FROM support_ticket_typing WHERE ticket_id = ? AND user_id != ? AND updated_at >= ?')
      .all(id, user.id, cutoffIso) as Record<string, unknown>[];
    res.json({
      activeTypers: rows.map((r) => ({
        userId: String(r.user_id),
        userName: String(r.user_name),
        userRole: String(r.user_role),
        updatedAt: String(r.updated_at),
      })),
    });
  });

  app.post('/api/support-tickets/:id/typing', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const id = String(req.params.id);
    const ticket = db.prepare('SELECT user_id FROM support_tickets WHERE id = ?').get(id) as { user_id: string } | undefined;
    if (!ticket) {
      res.status(404).json({ error: 'Tiket kendala tidak ditemukan.' });
      return;
    }
    const canManageAll = ['super_admin', 'wakil_super_admin', 'penanggung_jawab', 'sekretariat_nasional'].includes(user.role);
    if (!canManageAll && String(ticket.user_id) !== user.id) {
      res.status(403).json({ error: 'Akses ditolak.' });
      return;
    }
    const cutoffIso = new Date(Date.now() - 6000).toISOString();
    db.prepare('DELETE FROM support_ticket_typing WHERE updated_at < ?').run(cutoffIso);
    if (req.body?.isTyping === false) {
      db.prepare('DELETE FROM support_ticket_typing WHERE ticket_id = ? AND user_id = ?').run(id, user.id);
    } else {
      const now = new Date().toISOString();
      db.prepare(
        `INSERT INTO support_ticket_typing (ticket_id, user_id, user_name, user_role, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(ticket_id, user_id) DO UPDATE SET
           user_name = excluded.user_name,
           user_role = excluded.user_role,
           updated_at = excluded.updated_at`
      ).run(id, user.id, user.fullName, ROLE_LABELS[user.role] ?? user.role, now);
    }
    res.json({ ok: true });
  });

  app.post('/api/support-tickets/:id/request-close', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const id = String(req.params.id);
    const ticket = db.prepare('SELECT * FROM support_tickets WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!ticket) {
      res.status(404).json({ error: 'Tiket kendala tidak ditemukan.' });
      return;
    }
    const canManageAll = ['super_admin', 'wakil_super_admin', 'penanggung_jawab', 'sekretariat_nasional'].includes(user.role);
    const isReporter = String(ticket.user_id) === user.id;
    if (!canManageAll && !isReporter) {
      res.status(403).json({ error: 'Anda tidak berwenang mengajukan penutupan untuk tiket ini.' });
      return;
    }
    if (String(ticket.status) === 'ditutup') {
      res.status(409).json({ error: 'Tiket ini sudah berstatus ditutup.' });
      return;
    }

    const isStaffInitiated = canManageAll && !isReporter;
    const rawNote = String(req.body?.resolutionNote ?? req.body?.reason ?? ticket.resolution_note ?? '').trim();
    const note = isStaffInitiated
      ? rawNote
      : rawNote || 'Pelapor mengonfirmasi kendala telah teratasi dan mengajukan penutupan tiket.';
    if (isStaffInitiated && note.length < 5) {
      res.status(422).json({ error: 'Catatan penyelesaian minimal 5 karakter wajib diisi sebelum mengajukan penutupan.' });
      return;
    }

    const nextStatus = isStaffInitiated ? 'menunggu_informasi_pengguna' : 'menunggu_tindak_lanjut';
    const now = new Date().toISOString();
    const ticketPath = `/kendala/${encodeURIComponent(id)}`;

    db.prepare(
      `UPDATE support_tickets SET
         status = ?,
         resolution_note = ?,
         close_requested_at = ?,
         close_requested_by = ?,
         updated_at = ?
       WHERE id = ?`
    ).run(nextStatus, note.slice(0, 1000), now, user.fullName, now, id);

    db.prepare(
      `INSERT INTO ticket_messages (
        id, ticket_id, sender_user_id, sender_name, sender_role, is_staff, is_internal, message, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`
    ).run(
      crypto.randomUUID(),
      id,
      user.id,
      user.fullName,
      ROLE_LABELS[user.role] ?? user.role,
      isStaffInitiated ? 1 : 0,
      `[Permintaan Penutupan Tiket] ${note.slice(0, 500)}`,
      now
    );

    if (isStaffInitiated) {
      createNotificationIdempotent(db, {
        userId: String(ticket.user_id),
        title: `Konfirmasi Penutupan Tiket ${String(ticket.ticket_number)}`,
        message: `${user.fullName} menandai tiket siap ditutup. Mohon tinjau catatan solusi dan konfirmasi penutupan.`,
        category: 'Dukungan',
        targetPath: ticketPath,
        eventKey: `ticket-req-close:${id}:${now}`,
      });
    } else {
      const targetAdmins = ticket.assigned_to_id
        ? [{ id: String(ticket.assigned_to_id) }]
        : (db
            .prepare("SELECT id FROM users WHERE account_status = 'aktif' AND role IN ('super_admin', 'sekretariat_nasional') AND id != ? LIMIT 4")
            .all(user.id) as { id: string }[]);
      for (const adm of targetAdmins) {
        createNotificationIdempotent(db, {
          userId: adm.id,
          title: `Pelapor Meminta Penutupan Tiket ${String(ticket.ticket_number)}`,
          message: `${user.fullName} mengajukan penutupan tiket. Silakan tinjau untuk menyetujui atau menolak dengan alasan.`,
          category: 'Dukungan',
          targetPath: ticketPath,
          eventKey: `ticket-req-close:${id}:${adm.id}:${now}`,
        });
      }
    }

    writeAuditLog(db, user, 'REQUEST_CLOSE_SUPPORT_TICKET', 'support_ticket', String(ticket.ticket_number), 'berhasil', note.slice(0, 100));
    res.json({ ok: true, status: nextStatus, closeRequestedAt: now, closeRequestedBy: user.fullName });
  });

  app.post('/api/support-tickets/:id/reject-close', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const id = String(req.params.id);
    const ticket = db.prepare('SELECT * FROM support_tickets WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!ticket) {
      res.status(404).json({ error: 'Tiket kendala tidak ditemukan.' });
      return;
    }
    const canManageAll = ['super_admin', 'wakil_super_admin', 'penanggung_jawab', 'sekretariat_nasional'].includes(user.role);
    const isReporter = String(ticket.user_id) === user.id;
    if (!canManageAll && !isReporter) {
      res.status(403).json({ error: 'Anda tidak berwenang menolak permintaan penutupan tiket ini.' });
      return;
    }
    if (!ticket.close_requested_at) {
      res.status(409).json({ error: 'Tidak ada permintaan penutupan aktif pada tiket ini.' });
      return;
    }
    const reason = String(req.body?.reason || '').trim();
    if (reason.length < 5) {
      res.status(422).json({ error: 'Alasan penolakan penutupan tiket minimal 5 karakter wajib diisi.' });
      return;
    }

    const now = new Date().toISOString();
    const ticketPath = `/kendala/${encodeURIComponent(id)}`;
    db.prepare(
      `UPDATE support_tickets SET
         status = 'ditangani',
         close_requested_at = NULL,
         close_requested_by = NULL,
         closed_reason = ?,
         updated_at = ?
       WHERE id = ?`
    ).run(`Penutupan ditolak oleh ${user.fullName}: ${reason.slice(0, 400)}`, now, id);

    db.prepare(
      `INSERT INTO ticket_messages (
        id, ticket_id, sender_user_id, sender_name, sender_role, is_staff, is_internal, message, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`
    ).run(
      crypto.randomUUID(),
      id,
      user.id,
      user.fullName,
      ROLE_LABELS[user.role] ?? user.role,
      canManageAll && !isReporter ? 1 : 0,
      `[Penutupan Tiket Ditolak] ${reason.slice(0, 500)}`,
      now
    );

    const notifyUserId = isReporter ? (ticket.assigned_to_id ? String(ticket.assigned_to_id) : null) : String(ticket.user_id);
    if (notifyUserId && notifyUserId !== user.id) {
      createNotificationIdempotent(db, {
        userId: notifyUserId,
        title: `Penutupan Tiket ${String(ticket.ticket_number)} Ditolak`,
        message: `${user.fullName} menolak penutupan tiket: ${reason.slice(0, 120)}`,
        category: 'Dukungan',
        targetPath: ticketPath,
        eventKey: `ticket-reject-close:${id}:${now}`,
      });
    }

    writeAuditLog(db, user, 'REJECT_CLOSE_SUPPORT_TICKET', 'support_ticket', String(ticket.ticket_number), 'berhasil', reason.slice(0, 120));
    res.json({ ok: true, status: 'ditangani', closedReason: reason });
  });

  app.post('/api/support-tickets/:id/approve-close', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const id = String(req.params.id);
    const ticket = db.prepare('SELECT * FROM support_tickets WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!ticket) {
      res.status(404).json({ error: 'Tiket kendala tidak ditemukan.' });
      return;
    }
    const isReporter = String(ticket.user_id) === user.id;
    const canManageAll = ['super_admin', 'wakil_super_admin', 'penanggung_jawab', 'sekretariat_nasional'].includes(user.role);
    const isSeniorAdmin = ['super_admin', 'wakil_super_admin'].includes(user.role);
    const reporterRequestedClose = Boolean(ticket.close_requested_at) && String(ticket.status) === 'menunggu_tindak_lanjut';
    if (!isReporter && !isSeniorAdmin && !(canManageAll && reporterRequestedClose)) {
      res.status(403).json({ error: 'Penutupan tiket hanya dapat disetujui oleh pelapor atau pengelola yang berwenang.' });
      return;
    }
    const note = String(req.body?.resolutionNote ?? ticket.resolution_note ?? 'Kendala terkonfirmasi selesai.').trim();
    const now = new Date().toISOString();
    const ticketPath = `/kendala/${encodeURIComponent(id)}`;
    db.prepare(
      `UPDATE support_tickets SET
         status = 'ditutup',
         resolution_note = ?,
         close_approved_at = ?,
         resolved_at = COALESCE(resolved_at, ?),
         closed_reason = ?,
         updated_at = ?
       WHERE id = ?`
    ).run(note, now, now, `Disetujui tutup oleh ${user.fullName}`, now, id);

    db.prepare(
      `INSERT INTO ticket_messages (
        id, ticket_id, sender_user_id, sender_name, sender_role, is_staff, is_internal, message, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`
    ).run(
      crypto.randomUUID(),
      id,
      user.id,
      user.fullName,
      ROLE_LABELS[user.role] ?? user.role,
      canManageAll && !isReporter ? 1 : 0,
      `[Tiket Resmi Ditutup] ${note.slice(0, 500)}`,
      now
    );

    if (!isReporter) {
      createNotificationIdempotent(db, {
        userId: String(ticket.user_id),
        title: `Tiket ${String(ticket.ticket_number)} Resmi Ditutup`,
        message: `${user.fullName} menyetujui penutupan tiket Anda.`,
        category: 'Dukungan',
        targetPath: ticketPath,
        eventKey: `ticket-approved-close:${id}:${now}`,
      });
    }

    const reporter = db.prepare('SELECT email, full_name, role, province_code FROM users WHERE id = ?').get(String(ticket.user_id)) as
      | { email: string; full_name: string; role: string; province_code: string | null }
      | undefined;
    if (reporter?.email) {
      const appUrl = (process.env.APP_URL || 'https://satu.dutapelajarberbudaya.web.id').replace(/\/$/, '');
      await sendTransactionalEmail(db, {
        templateCode: 'laporan_kendala_selesai',
        toEmail: reporter.email,
        toName: reporter.full_name,
        userId: String(ticket.user_id),
        role: ROLE_LABELS[reporter.role as RoleCode] ?? reporter.role,
        provinsi: reporter.province_code ? PROVINCE_BY_CODE.get(reporter.province_code)?.name ?? 'Nasional' : 'Nasional',
        referenceCode: String(ticket.ticket_number),
        catatanPemeriksa: note,
        tautan: `${appUrl}${ticketPath}`,
        fallbackSubject: `[SATU DPBI] Tiket Kendala ${String(ticket.ticket_number)} Resmi Ditutup`,
        fallbackBody: `Yth. ${reporter.full_name},\n\nTiket kendala ${String(ticket.ticket_number)} telah resmi ditutup.\nCatatan Penyelesaian: ${note}\n\nLihat detail tiket: ${appUrl}${ticketPath}`,
        actorId: user.id,
        actorName: user.fullName,
      });
    }

    writeAuditLog(db, user, 'APPROVE_CLOSE_SUPPORT_TICKET', 'support_ticket', String(ticket.ticket_number), 'berhasil', `Ditutup oleh ${user.fullName}`);
    res.json({ ok: true, status: 'ditutup', closeApprovedAt: now });
  });

  app.post('/api/support-tickets/:id/reopen', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const id = String(req.params.id);
    const ticket = db.prepare('SELECT * FROM support_tickets WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!ticket) {
      res.status(404).json({ error: 'Tiket kendala tidak ditemukan.' });
      return;
    }
    const canManageAll = ['super_admin', 'wakil_super_admin', 'penanggung_jawab', 'sekretariat_nasional'].includes(user.role);
    if (!canManageAll && String(ticket.user_id) !== user.id) {
      res.status(403).json({ error: 'Anda tidak berwenang membuka kembali tiket ini.' });
      return;
    }
    const reason = String(req.body?.reason || '').trim();
    const now = new Date().toISOString();
    const ticketPath = `/kendala/${encodeURIComponent(id)}`;
    db.prepare(
      `UPDATE support_tickets SET
         status = 'ditangani',
         close_requested_at = NULL,
         close_requested_by = NULL,
         close_approved_at = NULL,
         resolved_at = NULL,
         reopened_at = ?,
         updated_at = ?
       WHERE id = ?`
    ).run(now, now, id);

    if (reason) {
      db.prepare(
        `INSERT INTO ticket_messages (
          id, ticket_id, sender_user_id, sender_name, sender_role, is_staff, is_internal, message, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`
      ).run(
        crypto.randomUUID(),
        id,
        user.id,
        user.fullName,
        ROLE_LABELS[user.role] ?? user.role,
        canManageAll && String(ticket.user_id) !== user.id ? 1 : 0,
        `[Tiket Dibuka Kembali] ${reason.slice(0, 500)}`,
        now
      );
    }

    if (ticket.assigned_to_id && String(ticket.assigned_to_id) !== user.id) {
      createNotificationIdempotent(db, {
        userId: String(ticket.assigned_to_id),
        title: `Tiket ${String(ticket.ticket_number)} Dibuka Kembali`,
        message: reason ? reason.slice(0, 140) : `${user.fullName} meminta peninjauan lanjutan.`,
        category: 'Dukungan',
        targetPath: ticketPath,
        eventKey: `ticket-reopen:${id}:${now}`,
      });
    }

    writeAuditLog(db, user, 'REOPEN_SUPPORT_TICKET', 'support_ticket', String(ticket.ticket_number), 'berhasil', reason || 'Dibuka kembali');
    res.json({ ok: true, status: 'ditangani', reopenedAt: now });
  });

  app.patch('/api/support-tickets/:id', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    const canManageAll = ['super_admin', 'wakil_super_admin', 'penanggung_jawab', 'sekretariat_nasional'].includes(user.role);
    if (!canManageAll) {
      res.status(403).json({ error: 'Hanya Super Admin, Penanggung Jawab, atau Sekretariat Nasional yang dapat menindaklanjuti tiket kendala.' });
      return;
    }

    const db = getDb();
    const id = String(req.params.id);
    const ticket = db.prepare('SELECT * FROM support_tickets WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!ticket) {
      res.status(404).json({ error: 'Tiket kendala tidak ditemukan.' });
      return;
    }

    const b = req.body ?? {};
    const validStatus = new Set([
      'baru',
      'menunggu_penugasan',
      'ditangani',
      'menunggu_informasi_pengguna',
      'menunggu_tindak_lanjut',
      'selesai',
      'ditutup',
      'ditinjau',
      'diproses',
      'ditolak',
    ]);
    const validPriority = new Set(['rendah', 'sedang', 'tinggi', 'kritis']);
    const nextStatus = b.status && validStatus.has(String(b.status)) ? String(b.status) : String(ticket.status);
    const nextPriority = b.priority && validPriority.has(String(b.priority)) ? String(b.priority) : String(ticket.priority);

    const effectiveResolution =
      b.resolutionNote !== undefined ? String(b.resolutionNote).trim() : String(ticket.resolution_note || '').trim();
    if (['selesai', 'ditutup', 'ditolak'].includes(nextStatus) && effectiveResolution.length < 5) {
      res.status(422).json({
        error: 'Catatan penyelesaian atau alasan penutupan wajib diisi minimal 5 karakter sebelum menandai tiket selesai/ditutup.',
      });
      return;
    }

    let assignedToId = ticket.assigned_to_id ? String(ticket.assigned_to_id) : null;
    let assignedToName = ticket.assigned_to_name ? String(ticket.assigned_to_name) : null;
    if (b.assignedToId !== undefined) {
      if (!b.assignedToId) {
        assignedToId = null;
        assignedToName = null;
      } else {
        const pic = db.prepare('SELECT id, full_name FROM users WHERE id = ?').get(String(b.assignedToId)) as { id: string; full_name: string } | undefined;
        if (pic) {
          assignedToId = pic.id;
          assignedToName = pic.full_name;
        }
      }
    }

    const now = new Date().toISOString();
    const isTerminal = ['selesai', 'ditutup', 'ditolak'].includes(nextStatus);
    const resolvedAt = isTerminal ? (ticket.resolved_at ? String(ticket.resolved_at) : now) : null;
    const closedReason = b.closedReason !== undefined ? String(b.closedReason).trim() : null;

    db.prepare(
      `UPDATE support_tickets SET
         priority = ?,
         status = ?,
         assigned_to_id = ?,
         assigned_to_name = ?,
         admin_note = COALESCE(?, admin_note),
         resolution_note = COALESCE(?, resolution_note),
         closed_reason = COALESCE(?, closed_reason),
         updated_at = ?,
         resolved_at = ?
       WHERE id = ?`
    ).run(
      nextPriority,
      nextStatus,
      assignedToId,
      assignedToName,
      b.adminNote !== undefined ? String(b.adminNote) : null,
      b.resolutionNote !== undefined ? String(b.resolutionNote) : null,
      closedReason,
      now,
      resolvedAt,
      id
    );

    const ticketPath = `/kendala/${encodeURIComponent(id)}`;
    if (['selesai', 'ditutup', 'diproses', 'ditangani', 'menunggu_informasi_pengguna', 'ditolak'].includes(nextStatus)) {
      createNotificationIdempotent(db, {
        userId: String(ticket.user_id),
        title: `Tiket ${String(ticket.ticket_number)} berstatus ${nextStatus.replace(/_/g, ' ')}`,
        message: String(b.resolutionNote || ticket.title || 'Pembaruan penanganan tiket kendala Anda.'),
        category: 'Dukungan',
        targetPath: ticketPath,
        eventKey: `ticket-patch:${id}:${nextStatus}:${now}`,
      });
    }

    if (nextStatus === 'selesai' || nextStatus === 'ditutup') {
      const reporter = db.prepare('SELECT email, full_name, role, province_code FROM users WHERE id = ?').get(String(ticket.user_id)) as
        | { email: string; full_name: string; role: string; province_code: string | null }
        | undefined;
      if (reporter?.email) {
        const appUrl = (process.env.APP_URL || 'https://satu.dutapelajarberbudaya.web.id').replace(/\/$/, '');
        await sendTransactionalEmail(db, {
          templateCode: 'laporan_kendala_selesai',
          toEmail: reporter.email,
          toName: reporter.full_name,
          userId: String(ticket.user_id),
          role: ROLE_LABELS[reporter.role as RoleCode] ?? reporter.role,
          provinsi: reporter.province_code ? PROVINCE_BY_CODE.get(reporter.province_code)?.name ?? 'Nasional' : 'Nasional',
          referenceCode: String(ticket.ticket_number),
          catatanPemeriksa: effectiveResolution,
          tautan: `${appUrl}${ticketPath}`,
          fallbackSubject: `[SATU DPBI] Tiket Kendala ${String(ticket.ticket_number)} Selesai Ditangani`,
          fallbackBody: `Yth. ${reporter.full_name},\n\nTiket kendala ${String(ticket.ticket_number)} telah diperbarui menjadi ${nextStatus}.\nCatatan Penyelesaian: ${effectiveResolution}\n\nLihat detailnya di ${appUrl}${ticketPath}`,
          actorId: user.id,
          actorName: user.fullName,
        });
      }
    }

    writeAuditLog(db, user, 'UPDATE_SUPPORT_TICKET', 'support_ticket', String(ticket.ticket_number), 'berhasil', `Status: ${nextStatus} · Prioritas: ${nextPriority}`);
    res.json({ ok: true, status: nextStatus, priority: nextPriority });
  });

  // ==================== 6. DEDICATED PROFILE (/profil & /api/profile) ====================
  app.get('/api/profile', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const auth = req.authUser!;
    const userRow = db.prepare('SELECT * FROM users WHERE id = ?').get(auth.id) as Record<string, unknown> | undefined;
    if (!userRow) {
      res.status(404).json({ error: 'Akun pengguna tidak ditemukan.' });
      return;
    }

    const persRow = userRow.personnel_id
      ? (db.prepare('SELECT * FROM personnel WHERE id = ?').get(String(userRow.personnel_id)) as Record<string, unknown> | undefined)
      : (db.prepare('SELECT * FROM personnel WHERE user_id = ? LIMIT 1').get(auth.id) as Record<string, unknown> | undefined);

    const effectiveBatchId = (persRow?.batch_id || userRow.batch_id) ? String(persRow?.batch_id || userRow.batch_id) : null;
    const batchRow = effectiveBatchId
      ? (db.prepare('SELECT name FROM batches WHERE id = ?').get(effectiveBatchId) as { name?: string } | undefined)
      : undefined;

    const prefRow = db.prepare('SELECT * FROM user_preferences WHERE user_id = ?').get(auth.id) as Record<string, unknown> | undefined;
    const notifRow = db.prepare('SELECT * FROM notification_preferences WHERE user_id = ?').get(auth.id) as Record<string, unknown> | undefined;
    const prefs = parsePreferencesRow(prefRow, notifRow);

    const avatarFileId = (userRow.avatar_file_id || persRow?.avatar_file_id)
      ? String(userRow.avatar_file_id || persRow?.avatar_file_id)
      : null;

    const corrRows = db
      .prepare(
        `SELECT r.*, p.full_name AS personnel_name
         FROM data_correction_requests r
         LEFT JOIN personnel p ON p.id = r.personnel_id
         WHERE r.requester_user_id = ? OR (? != '' AND r.personnel_id = ?)
         ORDER BY r.created_at DESC LIMIT 20`
      )
      .all(auth.id, persRow ? String(persRow.id) : '', persRow ? String(persRow.id) : '') as Record<string, unknown>[];

    const linkedPersId = persRow ? String(persRow.id) : (userRow.personnel_id ? String(userRow.personnel_id) : '');
    const certRows = db
      .prepare(
        `SELECT od.id, od.verification_id, od.document_number, od.document_kind, od.title, od.subject,
                od.issued_date, od.batch_code, od.status, od.revocation_reason_public, od.final_file_id,
                dv.verify_url
         FROM official_documents od
         LEFT JOIN document_verifications dv ON dv.document_id = od.id
         WHERE od.document_kind IN ('sertifikat', 'piagam_penghargaan')
           AND od.deleted_at IS NULL
           AND od.status IN ('diterbitkan', 'dicabut')
           AND (
             od.owner_user_id = ?
             OR (? != '' AND od.recipient_personnel_id = ?)
           )
         ORDER BY COALESCE(od.issued_at, od.created_at) DESC
         LIMIT 50`
      )
      .all(auth.id, linkedPersId, linkedPersId) as Record<string, unknown>[];

    const isNationalAdmin = ['super_admin', 'wakil_super_admin', 'sekretariat_nasional'].includes(auth.role);
    const provCode = userRow.province_code ? String(userRow.province_code) : null;

    const payload: ProfileDataPayload = {
      user: {
        id: String(userRow.id),
        email: String(userRow.email),
        pendingEmail: userRow.pending_email ? String(userRow.pending_email) : null,
        emailChangeExpiresAt: userRow.email_change_expires_at ? String(userRow.email_change_expires_at) : null,
        fullName: String(userRow.full_name),
        role: auth.role,
        roleLabel: ROLE_LABELS[auth.role] ?? auth.role,
        bidang: userRow.bidang ? String(userRow.bidang) : null,
        provinceCode: provCode,
        provinceName: provCode ? PROVINCE_BY_CODE.get(provCode)?.name ?? provCode : null,
        batchId: effectiveBatchId,
        batchName: batchRow?.name ?? null,
        personnelId: persRow ? String(persRow.id) : (userRow.personnel_id ? String(userRow.personnel_id) : null),
        accountStatus: String(userRow.account_status),
        avatarFileId,
        avatarUrl: avatarFileId ? `/api/files/${avatarFileId}/preview` : null,
        lastLoginAt: userRow.last_login_at ? String(userRow.last_login_at) : null,
        createdAt: String(userRow.created_at),
      },
      personnel: persRow
        ? {
            id: String(persRow.id),
            memberNumber: String(persRow.member_number || ''),
            referenceNumber: String(persRow.reference_number || ''),
            fullName: String(persRow.full_name || ''),
            nickname: String(persRow.nickname || ''),
            email: String(persRow.email || ''),
            phone: String(persRow.phone || ''),
            altContact: String(persRow.alt_phone || persRow.alt_contact || ''),
            nik: String(persRow.nik || ''),
            provinceCode: String(persRow.province_code || ''),
            provinceName: PROVINCE_BY_CODE.get(String(persRow.province_code || ''))?.name ?? String(persRow.province_code || ''),
            regency: String(persRow.regency || ''),
            district: String(persRow.district || ''),
            schoolName: String(persRow.school_name || ''),
            batchId: String(persRow.batch_id || ''),
            batchName: batchRow?.name ?? null,
            positionTitle: String(persRow.position_title || ''),
            bidang: String(persRow.bidang || ''),
            roleCode: String(persRow.role_code || auth.role) as RoleCode,
            verificationStatus: String(persRow.verification_status || 'menunggu_verifikasi'),
            culturalInterests: String(persRow.cultural_interests || ''),
            activityInterests: String(persRow.activity_interests || ''),
            orgExperience: String(persRow.org_experience || ''),
            skills: String(persRow.skills || ''),
            identityLocked: Number(persRow.identity_locked ?? 1) === 1,
          }
        : null,
      selfEditableFields: isNationalAdmin
        ? ['fullName', 'nickname', 'phone', 'altContact', 'skills', 'culturalInterests', 'activityInterests', 'orgExperience', 'avatar', 'notificationPrefs']
        : ['nickname', 'phone', 'altContact', 'skills', 'culturalInterests', 'activityInterests', 'orgExperience', 'avatar', 'notificationPrefs'],
      lockedIdentityFields: isNationalAdmin
        ? ['memberNumber', 'nik', 'provinceCode', 'roleCode', 'batchId', 'email']
        : ['fullName', 'memberNumber', 'nik', 'provinceCode', 'roleCode', 'batchId', 'schoolName', 'email'],
      notificationPrefs: prefs.notificationPrefs,
      correctionRequests: corrRows.map((r) => ({
        id: String(r.id),
        personnelId: String(r.personnel_id),
        personnelName: r.personnel_name ? String(r.personnel_name) : String(userRow.full_name),
        requesterUserId: String(r.requester_user_id),
        requesterName: String(r.requester_name),
        fieldName: String(r.field_name),
        currentValue: String(r.current_value),
        requestedValue: String(r.requested_value),
        reason: String(r.reason),
        evidenceFileId: r.evidence_file_id ? String(r.evidence_file_id) : null,
        status: String(r.status) as 'menunggu' | 'disetujui' | 'ditolak',
        decidedBy: r.decided_by ? String(r.decided_by) : null,
        decisionNote: r.decision_note ? String(r.decision_note) : null,
        decidedAt: r.decided_at ? String(r.decided_at) : null,
        createdAt: String(r.created_at),
      })),
      certificates: certRows.map((c) => ({
        id: String(c.id),
        verificationId: String(c.verification_id),
        documentNumber: c.document_number ? String(c.document_number) : null,
        documentKind: String(c.document_kind),
        title: String(c.title),
        subject: String(c.subject || ''),
        issuedDate: String(c.issued_date || ''),
        batchCode: String(c.batch_code || ''),
        status: String(c.status),
        revocationReasonPublic: c.revocation_reason_public ? String(c.revocation_reason_public) : null,
        verifyUrl: c.verify_url ? String(c.verify_url) : `/verify/${String(c.verification_id)}`,
        pdfAvailable: Boolean(c.final_file_id),
      })),
    };

    res.json(payload);
  });

  app.patch('/api/profile', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const b = req.body ?? {};
    const isNationalAdmin = ['super_admin', 'wakil_super_admin', 'sekretariat_nasional'].includes(user.role);
    const now = new Date().toISOString();

    if (b.email !== undefined && String(b.email).trim().toLowerCase() !== user.email.toLowerCase()) {
      res.status(403).json({
        error: 'Email akun tidak dapat diubah langsung. Gunakan verifikasi OTP perubahan email.',
        code: 403,
      });
      return;
    }

    if (b.fullName !== undefined && String(b.fullName).trim() !== user.fullName) {
      if (!isNationalAdmin) {
        res.status(403).json({
          error: 'Nama lengkap resmi terkunci. Ajukan Permintaan Koreksi Data untuk memperbarui nama inti.',
          code: 403,
        });
        return;
      }
      const cleanName = String(b.fullName).trim().slice(0, 140);
      if (cleanName.length < 3) {
        res.status(422).json({ error: 'Nama lengkap minimal 3 karakter.' });
        return;
      }
      db.prepare('UPDATE users SET full_name = ? WHERE id = ?').run(cleanName, user.id);
      if (user.personnelId) {
        db.prepare('UPDATE personnel SET full_name = ?, updated_at = ? WHERE id = ?').run(cleanName, now, user.personnelId);
      }
    }

    const persRow = user.personnelId
      ? (db.prepare('SELECT id FROM personnel WHERE id = ?').get(user.personnelId) as { id: string } | undefined)
      : (db.prepare('SELECT id FROM personnel WHERE user_id = ? LIMIT 1').get(user.id) as { id: string } | undefined);

    if (persRow) {
      db.prepare(
        `UPDATE personnel SET
           nickname = COALESCE(?, nickname),
           phone = COALESCE(?, phone),
           alt_contact = COALESCE(?, alt_contact),
           alt_phone = COALESCE(?, alt_phone),
           skills = COALESCE(?, skills),
           cultural_interests = COALESCE(?, cultural_interests),
           activity_interests = COALESCE(?, activity_interests),
           org_experience = COALESCE(?, org_experience),
           updated_at = ?
         WHERE id = ?`
      ).run(
        b.nickname !== undefined ? String(b.nickname).trim().slice(0, 80) : null,
        b.phone !== undefined ? String(b.phone).trim().slice(0, 40) : null,
        b.altContact !== undefined ? String(b.altContact).trim().slice(0, 120) : null,
        b.altContact !== undefined ? String(b.altContact).trim().slice(0, 120) : null,
        b.skills !== undefined ? String(b.skills).trim().slice(0, 1000) : null,
        b.culturalInterests !== undefined ? String(b.culturalInterests).trim().slice(0, 1000) : null,
        b.activityInterests !== undefined ? String(b.activityInterests).trim().slice(0, 1000) : null,
        b.orgExperience !== undefined ? String(b.orgExperience).trim().slice(0, 1500) : null,
        now,
        persRow.id
      );
    }

    if (b.notificationPrefs && typeof b.notificationPrefs === 'object') {
      const np = b.notificationPrefs as Record<string, unknown>;
      const notifJson = JSON.stringify({
        emailDokumen: np.emailDokumen !== false,
        emailProposal: np.emailProposal !== false,
        emailTugas: np.emailTugas !== false,
        emailKegiatan: np.emailKegiatan !== false,
        emailPengingatAktif: np.emailPengingatAktif !== false,
        pengingatSesi: np.pengingatSesi !== false,
      });
      db.prepare('UPDATE users SET notification_prefs_json = ? WHERE id = ?').run(notifJson, user.id);
      db.prepare(
        `INSERT INTO user_preferences (user_id, notification_prefs_json, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET notification_prefs_json = excluded.notification_prefs_json, updated_at = excluded.updated_at`
      ).run(user.id, notifJson, now);
      db.prepare(
        `INSERT INTO notification_preferences (user_id, email_dokumen, email_proposal, email_tugas, email_kegiatan, email_pengingat_aktif, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET
           email_dokumen = excluded.email_dokumen,
           email_proposal = excluded.email_proposal,
           email_tugas = excluded.email_tugas,
           email_kegiatan = excluded.email_kegiatan,
           email_pengingat_aktif = excluded.email_pengingat_aktif,
           updated_at = excluded.updated_at`
      ).run(
        user.id,
        np.emailDokumen !== false ? 1 : 0,
        np.emailProposal !== false ? 1 : 0,
        np.emailTugas !== false ? 1 : 0,
        np.emailKegiatan !== false ? 1 : 0,
        np.emailPengingatAktif !== false ? 1 : 0,
        now
      );
    }

    writeAuditLog(db, user, 'UPDATE_PROFILE', 'user', user.id, 'berhasil', 'Pembaruan profil mandiri');
    res.json({ ok: true });
  });

  app.post('/api/profile/avatar', requireAuth, profileAvatarUpload.single('file'), (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    const file = req.file;
    if (!file) {
      res.status(422).json({ error: 'Berkas foto profil wajib diunggah.' });
      return;
    }
    const check = inspectFileMagicBytes(file.buffer, file.mimetype, file.originalname, {});
    if (!check.valid || !check.detectedMime.startsWith('image/')) {
      res.status(422).json({ error: 'Foto profil harus berupa gambar valid (PNG, JPG, atau WebP).' });
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      res.status(422).json({ error: 'Ukuran foto profil maksimal 2 MB.' });
      return;
    }

    const db = getDb();
    const checksum = sha256(file.buffer);
    const now = new Date().toISOString();
    const existing = db
      .prepare('SELECT id FROM stored_files WHERE checksum_sha256 = ?')
      .get(checksum) as { id: string } | undefined;

    let fileId: string;
    if (existing) {
      fileId = existing.id;
    } else {
      fileId = crypto.randomUUID();
      const ext = path.extname(file.originalname).toLowerCase().replace(/[^a-z0-9.]/g, '') || '.jpg';
      const storedName = `${fileId}${ext}`;
      fs.writeFileSync(path.join(PRIVATE_STORAGE_DIR, storedName), file.buffer);
      db.prepare(
        `INSERT INTO stored_files (id, original_name, stored_name, mime_type, size_bytes, checksum_sha256, module, uploaded_by, is_archived, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 'profile_avatar', ?, 0, ?)`
      ).run(fileId, file.originalname, storedName, check.detectedMime, file.size, checksum, user.id, now);
    }

    db.prepare(
      `INSERT OR IGNORE INTO file_access_grants (id, file_id, user_id, province_code, module, created_at)
       VALUES (?, ?, ?, ?, 'profile_avatar', ?)`
    ).run(crypto.randomUUID(), fileId, user.id, user.provinceCode, now);

    db.prepare('UPDATE users SET avatar_file_id = ? WHERE id = ?').run(fileId, user.id);
    if (user.personnelId) {
      db.prepare('UPDATE personnel SET avatar_file_id = ?, updated_at = ? WHERE id = ?').run(fileId, now, user.personnelId);
    }

    writeAuditLog(db, user, 'UPLOAD_PROFILE_AVATAR', 'user', user.id, 'berhasil', file.originalname);
    res.status(201).json({ ok: true, avatarFileId: fileId, avatarUrl: `/api/files/${fileId}/preview` });
  });

  app.delete('/api/profile/avatar', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const now = new Date().toISOString();
    db.prepare('UPDATE users SET avatar_file_id = NULL WHERE id = ?').run(user.id);
    if (user.personnelId) {
      db.prepare('UPDATE personnel SET avatar_file_id = NULL, updated_at = ? WHERE id = ?').run(now, user.personnelId);
    }
    writeAuditLog(db, user, 'DELETE_PROFILE_AVATAR', 'user', user.id, 'berhasil', 'Foto profil dihapus');
    res.json({ ok: true });
  });

  app.post('/api/profile/request-email-change', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const throttle = checkGenericThrottle(`email-change:${user.id}`, 5, 15 * 60_000);
    if (!throttle.allowed) {
      res.status(429).json({
        error: `Terlalu banyak permintaan perubahan email. Coba lagi dalam ${throttle.retryAfterSec} detik.`,
        retryAfterSec: throttle.retryAfterSec,
      });
      return;
    }

    const newEmail = String(req.body?.newEmail || '').trim().toLowerCase();
    if (!newEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(newEmail)) {
      res.status(422).json({ error: 'Masukkan alamat email baru yang valid.' });
      return;
    }
    if (newEmail === user.email.toLowerCase()) {
      res.status(422).json({ error: 'Alamat email baru sama dengan email akun Anda saat ini.' });
      return;
    }
    const taken = db.prepare('SELECT id FROM users WHERE LOWER(email) = ? AND id != ?').get(newEmail, user.id);
    if (taken) {
      res.status(409).json({ error: 'Alamat email tersebut sudah terdaftar pada akun lain.' });
      return;
    }

    const otpCode = String(crypto.randomInt(100000, 1000000));
    const expiresAt = new Date(Date.now() + 15 * 60_000).toISOString();
    db.prepare(
      'UPDATE users SET pending_email = ?, email_change_token_hash = ?, email_change_expires_at = ? WHERE id = ?'
    ).run(newEmail, sha256(otpCode), expiresAt, user.id);

    const runtime = getEmailRuntimeStatus();
    await sendTransactionalEmail(db, {
      templateCode: 'otp_masuk_portal',
      toEmail: newEmail,
      toName: user.fullName,
      userId: user.id,
      role: user.roleLabel,
      provinsi: user.provinceName || 'Nasional',
      kodeOtp: otpCode,
      fallbackSubject: `[SATU DPBI] Kode Verifikasi Perubahan Email (${otpCode})`,
      fallbackBody: `Yth. ${user.fullName},\n\nGunakan kode verifikasi berikut untuk mengonfirmasi perubahan email akun SATU DPBI Anda ke ${newEmail}:\n\nKode OTP: ${otpCode}\nBerlaku hingga 15 menit.`,
      actorId: user.id,
      actorName: user.fullName,
    });

    writeAuditLog(db, user, 'REQUEST_EMAIL_CHANGE', 'user', user.id, 'berhasil', `Menunggu verifikasi ke ${newEmail}`);
    res.json({
      ok: true,
      pendingEmail: newEmail,
      expiresAt,
      deliveryMode: runtime.deliveryMode,
      sandboxOtpPreview: runtime.deliveryMode === 'sandbox_outbox' ? otpCode : undefined,
    });
  });

  app.post('/api/profile/verify-email-change', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const code = String(req.body?.code || '').replace(/\s+/g, '');
    if (!/^\d{6}$/.test(code)) {
      res.status(422).json({ error: 'Masukkan 6 digit kode verifikasi OTP yang dikirim ke email baru.' });
      return;
    }
    const row = db
      .prepare('SELECT pending_email, email_change_token_hash, email_change_expires_at FROM users WHERE id = ?')
      .get(user.id) as { pending_email: string | null; email_change_token_hash: string | null; email_change_expires_at: string | null } | undefined;

    if (!row?.pending_email || !row.email_change_token_hash || !row.email_change_expires_at) {
      res.status(409).json({ error: 'Tidak ada permintaan perubahan email yang sedang menunggu verifikasi.' });
      return;
    }
    if (Date.parse(row.email_change_expires_at) < Date.now()) {
      db.prepare('UPDATE users SET pending_email = NULL, email_change_token_hash = NULL, email_change_expires_at = NULL WHERE id = ?').run(user.id);
      res.status(410).json({ error: 'Kode verifikasi perubahan email telah kedaluwarsa. Ajukan ulang perubahan email.' });
      return;
    }
    const expectedBuf = Buffer.from(row.email_change_token_hash, 'utf8');
    const actualBuf = Buffer.from(sha256(code), 'utf8');
    if (expectedBuf.length !== actualBuf.length || !crypto.timingSafeEqual(expectedBuf, actualBuf)) {
      res.status(401).json({ error: 'Kode verifikasi perubahan email tidak sesuai.' });
      return;
    }

    const nextEmail = row.pending_email.toLowerCase();
    const now = new Date().toISOString();
    db.exec('BEGIN IMMEDIATE;');
    try {
      const taken = db.prepare('SELECT id FROM users WHERE LOWER(email) = ? AND id != ?').get(nextEmail, user.id);
      if (taken) {
        db.exec('ROLLBACK;');
        res.status(409).json({ error: 'Alamat email baru sudah digunakan oleh akun lain.' });
        return;
      }
      db.prepare(
        'UPDATE users SET email = ?, pending_email = NULL, email_change_token_hash = NULL, email_change_expires_at = NULL WHERE id = ?'
      ).run(nextEmail, user.id);
      if (user.personnelId) {
        db.prepare('UPDATE personnel SET email = ?, updated_at = ? WHERE id = ?').run(nextEmail, now, user.personnelId);
      }
      db.prepare('DELETE FROM sessions WHERE user_id = ? AND id != ?').run(user.id, req.sessionId || '');
      db.exec('COMMIT;');
    } catch {
      db.exec('ROLLBACK;');
      res.status(500).json({ error: 'Gagal menyelesaikan verifikasi perubahan email.' });
      return;
    }

    writeAuditLog(db, user, 'VERIFY_EMAIL_CHANGE', 'user', user.id, 'berhasil', `Email diubah menjadi ${nextEmail}`);
    res.json({ ok: true, email: nextEmail });
  });
}
