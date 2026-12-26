import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Express, Request, Response } from 'express';
import ExcelJS from 'exceljs';
import multer from 'multer';
import { GoogleGenAI } from '@google/genai';
import { assignPersonnelMemberCode, getDb, nextReferenceNumber, PRIVATE_STORAGE_DIR } from './db';
import { getEmailRuntimeStatus, sendTransactionalEmail, wrapBrandedEmailShell } from './email';
import {
  type AuthenticatedRequest,
  checkGenericThrottle,
  createNotificationIdempotent,
  inspectFileMagicBytes,
  redactPiiText,
  requireAuth,
  sha256,
  writeActivityTimeline,
  writeAuditLog,
} from './security';
import { INDONESIA_PROVINCES, PROVINCE_BY_CODE } from '../src/lib/provinces';
import { calculateAlumniWindow, csvSafeCell, hasPermission, ROLE_LABELS } from '../src/lib/rbac';
import { resolveActiveDutaBatchId, resolveEffectiveBatchIdForRole, validateGoogleDriveDocUrl } from './syncService';
import type { RoleCode } from '../src/lib/types';

const importUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
});

const mediaUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 20 * 1024 * 1024 },
});

function persistUploadedFile(
  db: ReturnType<typeof getDb>,
  file: Express.Multer.File,
  moduleName: string,
  uploadedBy: string,
  options?: { allowImagesOnly?: boolean; allowVideo?: boolean; maxBytes?: number; allowOfficeDocs?: boolean }
): { fileId: string; originalName: string; mimeType: string; sizeBytes: number } {
  const maxBytes = options?.maxBytes ?? 8 * 1024 * 1024;
  if (file.size > maxBytes) {
    throw new Error(`Ukuran berkas melebihi batas maksimal ${Math.round(maxBytes / (1024 * 1024))} MB.`);
  }
  const magic = inspectFileMagicBytes(file.buffer, file.mimetype, file.originalname, {
    allowOfficeDocs: options?.allowOfficeDocs ?? true,
    allowVideo: Boolean(options?.allowVideo),
  });
  if (!magic.valid) {
    throw new Error(magic.reason || 'Format berkas tidak valid atau tidak cocok dengan tanda tangan isi file.');
  }
  const allowedMimes = ['image/png', 'image/jpeg', 'image/webp'];
  if (!options?.allowImagesOnly) {
    allowedMimes.push(
      'application/pdf',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
  }
  if (options?.allowVideo) {
    allowedMimes.push('video/mp4', 'video/webm');
  }
  if (options?.allowImagesOnly && !['image/png', 'image/jpeg', 'image/webp', ...(options.allowVideo ? ['video/mp4', 'video/webm'] : [])].includes(magic.detectedMime)) {
    throw new Error(options.allowVideo ? 'Hanya gambar PNG/JPG/WebP atau video MP4/WebM yang diizinkan.' : 'Hanya gambar PNG, JPG, atau WebP yang diizinkan.');
  }
  if (!allowedMimes.includes(magic.detectedMime)) {
    throw new Error('Format berkas tidak diizinkan untuk modul ini.');
  }

  const fileId = crypto.randomUUID();
  const ext = path.extname(file.originalname || '').replace(/[^a-zA-Z0-9.]/g, '').slice(0, 12) || '.bin';
  const storedName = `${fileId}${ext}`;
  const fullPath = path.join(PRIVATE_STORAGE_DIR, storedName);
  fs.mkdirSync(PRIVATE_STORAGE_DIR, { recursive: true });
  fs.writeFileSync(fullPath, file.buffer);
  const checksum = crypto.createHash('sha256').update(file.buffer).digest('hex');
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO stored_files (id, original_name, stored_name, mime_type, size_bytes, checksum_sha256, module, uploaded_by, is_archived, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`
  ).run(fileId, file.originalname, storedName, magic.detectedMime, file.size, checksum, moduleName, uploadedBy, now);
  return { fileId, originalName: file.originalname, mimeType: magic.detectedMime, sizeBytes: file.size };
}

function streamStoredFile(res: Response, db: ReturnType<typeof getDb>, fileId: string, download = false): boolean {
  const sf = db.prepare('SELECT original_name, stored_name, mime_type FROM stored_files WHERE id = ? AND is_archived = 0 LIMIT 1').get(fileId) as
    | { original_name: string; stored_name: string; mime_type: string }
    | undefined;
  if (!sf) return false;
  const fullPath = path.join(PRIVATE_STORAGE_DIR, path.basename(sf.stored_name));
  if (!fs.existsSync(fullPath)) return false;
  res.setHeader('Content-Type', sf.mime_type || 'application/octet-stream');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  const safeName = sf.original_name.replace(/[^a-zA-Z0-9._-]/g, '_');
  res.setHeader('Content-Disposition', `${download ? 'attachment' : 'inline'}; filename="${safeName}"`);
  fs.createReadStream(fullPath).pipe(res);
  return true;
}

function evaluateDynamicFormAvailability(form: Record<string, unknown>, currentCount: number) {
  const nowIso = new Date().toISOString();
  const status = String(form.status || 'aktif');
  const quota = form.quota ? Number(form.quota) : null;
  const opensAt = form.opens_at ? String(form.opens_at) : null;
  const closesAt = form.closes_at ? String(form.closes_at) : null;
  const remainingQuota = quota !== null ? Math.max(0, quota - currentCount) : null;

  if (status !== 'aktif') {
    return {
      isOpen: false,
      availabilityState: status === 'draft' ? 'draft' : 'ditutup',
      availabilityReason: 'Formulir saat ini tidak berstatus aktif.',
      remainingQuota,
      submissionCount: currentCount,
    };
  }
  if (opensAt && nowIso < opensAt) {
    return {
      isOpen: false,
      availabilityState: 'belum_dibuka',
      availabilityReason: `Pendaftaran baru dibuka mulai ${opensAt}.`,
      remainingQuota,
      submissionCount: currentCount,
    };
  }
  if (closesAt && nowIso > closesAt) {
    return {
      isOpen: false,
      availabilityState: 'kadaluarsa',
      availabilityReason: 'Periode penerimaan formulir telah berakhir.',
      remainingQuota,
      submissionCount: currentCount,
    };
  }
  if (quota !== null && currentCount >= quota) {
    return {
      isOpen: false,
      availabilityState: 'kuota_penuh',
      availabilityReason: `Kuota maksimal (${quota} pendaftar) telah terpenuhi.`,
      remainingQuota: 0,
      submissionCount: currentCount,
    };
  }
  return {
    isOpen: true,
    availabilityState: 'dibuka',
    availabilityReason: null,
    remainingQuota,
    submissionCount: currentCount,
  };
}

function promoteDueBlogPosts(db: ReturnType<typeof getDb>): void {
  const now = new Date().toISOString();
  db.prepare(
    `UPDATE blog_posts
     SET status = 'diterbitkan',
         published_at = COALESCE(published_at, scheduled_publish_at, ?),
         updated_at = ?
     WHERE status = 'terjadwal' AND scheduled_publish_at IS NOT NULL AND scheduled_publish_at <= ?`
  ).run(now, now, now);
}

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

  // ==================== 4. GLOBAL RBAC-SCOPED SEARCH (14 MODULES) ====================
  const handleGlobalSearch = (req: AuthenticatedRequest, res: Response) => {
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

    const quickNavs = [
      { title: 'Beranda Operasional', path: '/beranda', module: 'dashboard' },
      { title: 'Pusat Dokumen & Verifikasi TTE', path: '/pusat-dokumen', module: 'dokumen' },
      { title: 'Form Builder Digital', path: '/formulir-builder', module: 'formulir' },
      { title: 'Galeri Nusantara & Watermark', path: '/galeri-admin', module: 'cms' },
      { title: 'Pengelolaan Mitra Eksternal', path: '/mitra-kelola', module: 'pengaturan' },
      { title: 'Kalender Editorial Berita & Artikel', path: '/kalendar-editorial', module: 'cms' },
      { title: 'Audit Log & Jejak Aktivitas', path: '/audit-log', module: 'sistem' },
      { title: 'War Room Koordinasi 38 Provinsi', path: '/wilayah', module: 'wilayah' },
      { title: 'Pusat Email & Pratinjau Kampanye', path: '/email', module: 'email' },
    ];
    for (const nav of quickNavs) {
      if (nav.title.toLowerCase().includes(qRaw.toLowerCase()) && hasPermission(user.permissions, nav.module as any, 'view')) {
        results.push({ category: 'Navigasi Cepat', id: `nav:${nav.path}`, title: nav.title, subtitle: nav.path, path: nav.path });
      }
    }

    // 1. Personel
    if (hasPermission(user.permissions, 'personalia', 'view')) {
      const pSql = isNational
        ? 'SELECT id, member_number, full_name, province_code FROM personnel WHERE archived_at IS NULL AND (LOWER(full_name) LIKE ? OR LOWER(member_number) LIKE ?) LIMIT 5'
        : user.role === 'koordinator_wilayah' && user.provinceCode
        ? 'SELECT id, member_number, full_name, province_code FROM personnel WHERE archived_at IS NULL AND province_code = ? AND (LOWER(full_name) LIKE ? OR LOWER(member_number) LIKE ?) LIMIT 5'
        : 'SELECT id, member_number, full_name, province_code FROM personnel WHERE archived_at IS NULL AND id = ? AND (LOWER(full_name) LIKE ? OR LOWER(member_number) LIKE ?) LIMIT 3';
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
          path: '/personalia',
        });
      }
    }

    // 2. LKL
    if (hasPermission(user.permissions, 'lkl', 'view')) {
      const lSql = isNational
        ? 'SELECT id, reference_number, activity_name AS title, status FROM lkl_reports WHERE LOWER(activity_name) LIKE ? OR LOWER(reference_number) LIKE ? LIMIT 5'
        : user.role === 'koordinator_wilayah' && user.provinceCode
        ? 'SELECT id, reference_number, activity_name AS title, status FROM lkl_reports WHERE province_code = ? AND (LOWER(activity_name) LIKE ? OR LOWER(reference_number) LIKE ?) LIMIT 5'
        : 'SELECT id, reference_number, activity_name AS title, status FROM lkl_reports WHERE submitter_personnel_id = ? AND (LOWER(activity_name) LIKE ? OR LOWER(reference_number) LIKE ?) LIMIT 5';
      const lRows = (
        isNational
          ? db.prepare(lSql).all(like, like)
          : user.role === 'koordinator_wilayah' && user.provinceCode
          ? db.prepare(lSql).all(user.provinceCode, like, like)
          : db.prepare(lSql).all(user.personnelId || '__none__', like, like)
      ) as Record<string, unknown>[];
      for (const r of lRows) {
        results.push({
          category: 'LKL',
          id: String(r.id),
          title: String(r.title),
          subtitle: `${String(r.reference_number)} · ${String(r.status).replace(/_/g, ' ')}`,
          path: '/laporan-kegiatan',
        });
      }
    }

    // 3. Proposal
    if (hasPermission(user.permissions, 'proposal', 'view')) {
      const propSql = isNational
        ? 'SELECT id, reference_number, title, status FROM proposals WHERE soft_deleted_at IS NULL AND (LOWER(title) LIKE ? OR LOWER(reference_number) LIKE ?) LIMIT 5'
        : user.role === 'koordinator_wilayah' && user.provinceCode
        ? 'SELECT id, reference_number, title, status FROM proposals WHERE soft_deleted_at IS NULL AND province_code = ? AND (LOWER(title) LIKE ? OR LOWER(reference_number) LIKE ?) LIMIT 5'
        : 'SELECT id, reference_number, title, status FROM proposals WHERE soft_deleted_at IS NULL AND applicant_personnel_id = ? AND (LOWER(title) LIKE ? OR LOWER(reference_number) LIKE ?) LIMIT 5';
      const propRows = (
        isNational
          ? db.prepare(propSql).all(like, like)
          : user.role === 'koordinator_wilayah' && user.provinceCode
          ? db.prepare(propSql).all(user.provinceCode, like, like)
          : db.prepare(propSql).all(user.personnelId || '__none__', like, like)
      ) as Record<string, unknown>[];
      for (const p of propRows) {
        results.push({
          category: 'Proposal',
          id: String(p.id),
          title: String(p.title),
          subtitle: `${String(p.reference_number)} · ${String(p.status).replace(/_/g, ' ')}`,
          path: '/proposal',
        });
      }
    }

    // 4. Program Kerja
    if (hasPermission(user.permissions, 'program', 'view')) {
      const progRows = db
        .prepare("SELECT id, name, slug, status FROM flagship_programs WHERE LOWER(name) LIKE ? OR LOWER(bidang) LIKE ? LIMIT 5")
        .all(like, like) as Record<string, unknown>[];
      for (const pg of progRows) {
        results.push({
          category: 'Program Kerja',
          id: String(pg.id),
          title: String(pg.name),
          subtitle: `Status: ${String(pg.status)}`,
          path: '/program-kerja',
        });
      }
    }

    // 5. Persuratan
    if (hasPermission(user.permissions, 'persuratan', 'view')) {
      const corrSql = isNational
        ? 'SELECT id, reference_number, subject, status FROM correspondence WHERE LOWER(subject) LIKE ? OR LOWER(reference_number) LIKE ? LIMIT 5'
        : user.role === 'koordinator_wilayah' && user.provinceCode
        ? 'SELECT id, reference_number, subject, status FROM correspondence WHERE province_code = ? AND (LOWER(subject) LIKE ? OR LOWER(reference_number) LIKE ?) LIMIT 5'
        : 'SELECT id, reference_number, subject, status FROM correspondence WHERE created_by = ? AND (LOWER(subject) LIKE ? OR LOWER(reference_number) LIKE ?) LIMIT 5';
      const corrRows = (
        isNational
          ? db.prepare(corrSql).all(like, like)
          : user.role === 'koordinator_wilayah' && user.provinceCode
          ? db.prepare(corrSql).all(user.provinceCode, like, like)
          : db.prepare(corrSql).all(user.id, like, like)
      ) as Record<string, unknown>[];
      for (const c of corrRows) {
        results.push({
          category: 'Surat',
          id: String(c.id),
          title: String(c.subject),
          subtitle: `${String(c.reference_number)} · ${String(c.status)}`,
          path: '/persuratan',
        });
      }
    }

    // 6. Dokumen Resmi
    const docSql = isNational
      ? "SELECT id, verification_id, document_number, title, status FROM official_documents WHERE LOWER(title) LIKE ? OR LOWER(verification_id) LIKE ? OR LOWER(COALESCE(document_number, '')) LIKE ? LIMIT 5"
      : "SELECT id, verification_id, document_number, title, status FROM official_documents WHERE (issuer_user_id = ? OR owner_user_id = ? OR public_preview_allowed = 1) AND (LOWER(title) LIKE ? OR LOWER(verification_id) LIKE ? OR LOWER(COALESCE(document_number, '')) LIKE ?) LIMIT 5";
    const docRows = (
      isNational ? db.prepare(docSql).all(like, like, like) : db.prepare(docSql).all(user.id, user.id, like, like, like)
    ) as Record<string, unknown>[];
    for (const d of docRows) {
      results.push({
        category: 'Dokumen',
        id: String(d.id),
        title: String(d.title),
        subtitle: `${String(d.document_number || d.verification_id)} · ${String(d.status)}`,
        path: '/pusat-dokumen',
      });
    }

    // 7 & 8. Berita & Artikel terpisah
    const edRows = db
      .prepare(
        `SELECT id, slug, title, content_type, status
         FROM blog_posts
         WHERE (status = 'diterbitkan' OR author_id = ? OR ? = 1)
           AND (LOWER(title) LIKE ? OR LOWER(category) LIKE ?)
         LIMIT 8`
      )
      .all(user.id, isNational ? 1 : 0, like, like) as Record<string, unknown>[];
    for (const e of edRows) {
      const isArt = String(e.content_type || 'berita') === 'artikel';
      results.push({
        category: isArt ? 'Artikel' : 'Berita',
        id: String(e.id),
        title: String(e.title),
        subtitle: `${isArt ? 'Artikel' : 'Berita'} · ${String(e.status)}`,
        path: String(e.status) === 'diterbitkan' ? `/${isArt ? 'artikel' : 'berita'}/${String(e.slug)}` : '/studio-konten',
      });
    }

    // 9. Pengumuman
    const annRows = db
      .prepare("SELECT id, title, status, scope FROM announcements WHERE (status = 'terbit' OR ? = 1) AND LOWER(title) LIKE ? LIMIT 4")
      .all(isNational ? 1 : 0, like) as Record<string, unknown>[];
    for (const a of annRows) {
      results.push({
        category: 'Pengumuman',
        id: String(a.id),
        title: String(a.title),
        subtitle: `Pengumuman Resmi (${String(a.status)})`,
        path: '/pengumuman',
      });
    }

    // 10. Formulir
    if (
      hasPermission(user.permissions, 'dokumen', 'view') ||
      hasPermission(user.permissions, 'pengaturan', 'view') ||
      ['super_admin', 'wakil_super_admin', 'sekretariat_nasional', 'pengurus_nasional', 'koordinator_wilayah'].includes(user.role)
    ) {
      const fSql = isNational
        ? 'SELECT id, slug, title, status FROM dynamic_forms WHERE COALESCE(is_archived, 0) = 0 AND COALESCE(show_in_internal_search, 1) = 1 AND (LOWER(title) LIKE ? OR LOWER(slug) LIKE ?) LIMIT 5'
        : 'SELECT id, slug, title, status FROM dynamic_forms WHERE COALESCE(is_archived, 0) = 0 AND COALESCE(show_in_internal_search, 1) = 1 AND (created_by_id = ? OR province_code = ?) AND (LOWER(title) LIKE ? OR LOWER(slug) LIKE ?) LIMIT 5';
      const fRows = (
        isNational
          ? db.prepare(fSql).all(like, like)
          : db.prepare(fSql).all(user.id, user.provinceCode || '__none__', like, like)
      ) as Record<string, unknown>[];
      for (const f of fRows) {
        results.push({
          category: 'Formulir',
          id: String(f.id),
          title: String(f.title),
          subtitle: `/formulir/${String(f.slug)} · ${String(f.status)}`,
          path: '/formulir-builder',
        });
      }

      // 11. Respons Formulir (scoped by creator / national)
      const subSql = isNational
        ? `SELECT fs.id, fs.submission_code AS submission_number, fs.applicant_name AS submitter_name, df.title AS form_title
           FROM dynamic_form_submissions fs JOIN dynamic_forms df ON df.id = fs.form_id
           WHERE LOWER(fs.applicant_name) LIKE ? OR LOWER(fs.submission_code) LIKE ? LIMIT 4`
        : `SELECT fs.id, fs.submission_code AS submission_number, fs.applicant_name AS submitter_name, df.title AS form_title
           FROM dynamic_form_submissions fs JOIN dynamic_forms df ON df.id = fs.form_id
           WHERE (df.created_by_id = ? OR fs.user_id = ?) AND (LOWER(fs.applicant_name) LIKE ? OR LOWER(fs.submission_code) LIKE ?) LIMIT 4`;
      const subRows = (
        isNational ? db.prepare(subSql).all(like, like) : db.prepare(subSql).all(user.id, user.id, like, like)
      ) as Record<string, unknown>[];
      for (const sr of subRows) {
        results.push({
          category: 'Respons Formulir',
          id: String(sr.id),
          title: `${String(sr.submitter_name)} (${String(sr.submission_number || sr.id)})`,
          subtitle: `Respons: ${String(sr.form_title)}`,
          path: '/formulir-builder',
        });
      }
    }

    // 12. Mitra (hanya staf nasional berwenang)
    if (isNational) {
      const mRows = db
        .prepare('SELECT id, org_name, title, reference_code, status FROM partner_proposals WHERE LOWER(org_name) LIKE ? OR LOWER(title) LIKE ? OR LOWER(reference_code) LIKE ? LIMIT 5')
        .all(like, like, like) as Record<string, unknown>[];
      for (const m of mRows) {
        results.push({
          category: 'Mitra',
          id: String(m.id),
          title: `${String(m.org_name)} — ${String(m.title)}`,
          subtitle: `${String(m.reference_code)} · ${String(m.status)}`,
          path: '/mitra-kelola',
        });
      }
    }

    // 13. Tiket & Pengaduan
    const tSql = isNational
      ? 'SELECT id, ticket_number, title, status FROM support_tickets WHERE LOWER(title) LIKE ? OR LOWER(ticket_number) LIKE ? LIMIT 5'
      : 'SELECT id, ticket_number, title, status FROM support_tickets WHERE user_id = ? AND (LOWER(title) LIKE ? OR LOWER(ticket_number) LIKE ?) LIMIT 5';
    const tRows = (
      isNational ? db.prepare(tSql).all(like, like) : db.prepare(tSql).all(user.id, like, like)
    ) as Record<string, unknown>[];
    for (const t of tRows) {
      results.push({
        category: 'Tiket',
        id: String(t.id),
        title: String(t.title),
        subtitle: `${String(t.ticket_number)} · ${String(t.status)}`,
        path: '/kendala',
      });
    }

    // 14. Arsip (documents + archived proposals/lkl/correspondence)
    const archRows = db
      .prepare('SELECT id, title, category FROM documents WHERE LOWER(title) LIKE ? OR LOWER(category) LIKE ? LIMIT 4')
      .all(like, like) as Record<string, unknown>[];
    for (const ar of archRows) {
      results.push({
        category: 'Arsip',
        id: String(ar.id),
        title: String(ar.title),
        subtitle: `Arsip Dokumen · ${String(ar.category || 'Umum')}`,
        path: '/dokumen',
      });
    }

    // Wilayah Provinsi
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

    res.json({ query: qRaw, results: results.slice(0, 36) });
  };
  app.get('/api/v47/search', requireAuth, handleGlobalSearch);
  app.get('/api/search', requireAuth, handleGlobalSearch);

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
    const npRow = db.prepare('SELECT * FROM notification_preferences WHERE user_id = ?').get(user.id) as
      | Record<string, unknown>
      | undefined;
    const saved = parseJsonSafe<Record<string, unknown>>(uRow?.notification_prefs_json, {});
    const prefs = {
      inAppEnabled: saved.inAppEnabled !== false,
      emailEnabled: saved.emailEnabled !== false,
      digestMode: ['instant', 'daily_wib', 'weekly_wib'].includes(String(npRow?.digest_mode || saved.digestMode || ''))
        ? String(npRow?.digest_mode || saved.digestMode)
        : 'instant',
      quietHoursEnabled:
        npRow?.quiet_hours_enabled !== undefined ? Number(npRow.quiet_hours_enabled) === 1 : Boolean(saved.quietHoursEnabled),
      quietHoursStartWib: String(npRow?.quiet_start_wib || saved.quietHoursStartWib || '22:00'),
      quietHoursEndWib: String(npRow?.quiet_end_wib || saved.quietHoursEndWib || '06:00'),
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
    const digestMode = ['instant', 'daily_wib', 'weekly_wib'].includes(String(b.digestMode || ''))
      ? String(b.digestMode)
      : String(cur.digestMode || 'instant');
    const quietHoursEnabled = Boolean(b.quietHoursEnabled);
    const quietHoursStartWib = String(b.quietHoursStartWib || cur.quietHoursStartWib || '22:00');
    const quietHoursEndWib = String(b.quietHoursEndWib || cur.quietHoursEndWib || '06:00');
    const now = new Date().toISOString();

    const merged = {
      ...cur,
      inAppEnabled: b.inAppEnabled !== false,
      emailEnabled: b.emailEnabled !== false,
      digestMode,
      quietHoursEnabled,
      quietHoursStartWib,
      quietHoursEndWib,
      mutedModules: Array.isArray(b.mutedModules) ? b.mutedModules.map(String) : cur.mutedModules || [],
      preferredDensity,
    };
    db.prepare('UPDATE users SET notification_prefs_json = ? WHERE id = ?').run(JSON.stringify(merged), user.id);
    db.prepare(
      `INSERT INTO notification_preferences
       (user_id, email_dokumen, email_proposal, email_tugas, email_kegiatan, email_pengingat_aktif,
        quiet_hours_enabled, quiet_start_wib, quiet_end_wib, digest_mode, updated_at)
       VALUES (?, 1, 1, 1, 1, 1, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET
         quiet_hours_enabled = excluded.quiet_hours_enabled,
         quiet_start_wib = excluded.quiet_start_wib,
         quiet_end_wib = excluded.quiet_end_wib,
         digest_mode = excluded.digest_mode,
         updated_at = excluded.updated_at`
    ).run(user.id, quietHoursEnabled ? 1 : 0, quietHoursStartWib, quietHoursEndWib, digestMode, now);
    if (b.preferredDensity && ['nyaman', 'kompak', 'cetak'].includes(String(b.preferredDensity))) {
      db.prepare('UPDATE user_preferences SET display_scale = ?, updated_at = ? WHERE user_id = ?').run(
        preferredDensity,
        now,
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

    const defaultBatchId = String(req.body?.batchId || req.body?.defaultBatchId || resolveActiveDutaBatchId(db)).trim();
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
      const rowBatchId = resolveEffectiveBatchIdForRole(db, roleCode, raw.batchid || raw.angkatan || defaultBatchId);

      const driveLinkCv = String(raw.drivelinkcv || raw.drive_link_cv || raw.link_cv || '').trim();
      const driveLinkRekomendasi = String(raw.drivelinkrekomendasi || raw.drive_link_rekomendasi || raw.link_rekomendasi || '').trim();
      const driveLinkSuratPernyataan = String(raw.drivelinksuratpernyataan || raw.drive_link_surat_pernyataan || raw.link_surat_pernyataan || '').trim();
      const driveLinkPendukung = String(raw.drivelinkpendukung || raw.drive_link_pendukung || raw.link_pendukung || '').trim();

      const errors: string[] = [];
      if (fullName.trim().length < 3) errors.push('Nama lengkap minimal 3 karakter');
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errors.push('Format email tidak valid');
      if (!provCode) errors.push(`Provinsi '${rawProv || '-'}' tidak dikenali`);
      if (user.role === 'koordinator_wilayah' && user.provinceCode && provCode && provCode !== user.provinceCode) {
        errors.push('Di luar wilayah provinsi Anda');
      }
      for (const [docLabel, rawLink] of [
        ['CV', driveLinkCv],
        ['Rekomendasi', driveLinkRekomendasi],
        ['Surat Pernyataan', driveLinkSuratPernyataan],
        ['Dokumen Pendukung', driveLinkPendukung],
      ]) {
        if (!rawLink) continue;
        const chk = validateGoogleDriveDocUrl(rawLink);
        if (!chk.valid) {
          errors.push(`${docLabel}: ${chk.reason}`);
        }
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
          batchId: rowBatchId,
          driveLinkCv,
          driveLinkRekomendasi,
          driveLinkSuratPernyataan,
          driveLinkPendukung,
        },
      };
    });

    const issueRows = previewRows
      .filter((r) => r.status !== 'valid')
      .map((r) => ({
        rowNumber: r.rowIndex + 1,
        fullName: r.normalized.fullName,
        email: r.normalized.email,
        code: (r.status === 'duplicate' ? 'duplicate_in_db' : 'missing_required') as 'duplicate_in_db' | 'missing_required',
        message: r.errors.join('; '),
      }));

    res.json({
      ok: true,
      importType,
      fileName: req.file?.originalname || 'input-tabel.xlsx',
      defaultBatchId,
      totalRows: previewRows.length,
      validCount: previewRows.filter((r) => r.status === 'valid').length,
      duplicateCount: previewRows.filter((r) => r.status === 'duplicate').length,
      errorCount: previewRows.filter((r) => r.status === 'error').length,
      errorCsv:
        issueRows.length > 0
          ? ['Baris,Nama,Email,Keterangan', ...issueRows.map((i) => `${i.rowNumber},"${i.fullName.replace(/"/g, '""')}","${i.email}","${i.message.replace(/"/g, '""')}"`)].join('\n')
          : '',
      rows: previewRows,
    });
  });

  app.post('/api/v47/import/commit', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!hasPermission(user.permissions, 'personalia', 'create') && !hasPermission(user.permissions, 'sistem', 'manage')) {
      res.status(403).json({ error: 'Anda tidak memiliki izin mengonfirmasi impor data.', code: 403 });
      return;
    }
    const db = getDb();
    const importType = String(req.body?.importType || 'personnel');
    const fileName = String(req.body?.fileName || 'impor-excel.xlsx');
    const defaultBatchId = String(req.body?.batchId || req.body?.defaultBatchId || resolveActiveDutaBatchId(db)).trim();
    const rows = Array.isArray(req.body?.rows) ? req.body.rows : [];
    const totalRows = Number(req.body?.totalRows || rows.length);
    const duplicateRows = Number(req.body?.duplicateRows || 0);
    const errorRows = Number(req.body?.errorRows || 0);

    if (rows.length === 0) {
      res.status(422).json({ error: 'Pilih minimal 1 baris valid untuk diimpor.', code: 422 });
      return;
    }

    const now = new Date().toISOString();
    const batchId = `imp-${crypto.randomUUID().slice(0, 8)}`;
    let committed = 0;
    let importedDocsCount = 0;

    const DRIVE_DOC_COLUMNS: Array<{ field: string; docKey: string; label: string }> = [
      { field: 'driveLinkCv', docKey: 'cv', label: 'Curriculum Vitae (Google Drive)' },
      { field: 'driveLinkRekomendasi', docKey: 'suratSekolah', label: 'Surat Rekomendasi (Google Drive)' },
      { field: 'driveLinkSuratPernyataan', docKey: 'paktaIntegritas', label: 'Surat Pernyataan / Pakta Integritas (Google Drive)' },
      { field: 'driveLinkPendukung', docKey: 'dokumenPendukung', label: 'Dokumen Pendukung (Google Drive)' },
    ];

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

        const validDocs: Array<{ docKey: string; label: string; url: string; fileId: string | null; status: string | null }> = [];
        let badDrive = false;
        for (const colDef of DRIVE_DOC_COLUMNS) {
          const rawUrl = String(norm[colDef.field] || '').trim();
          if (!rawUrl) continue;
          const chk = validateGoogleDriveDocUrl(rawUrl);
          if (!chk.valid || !chk.normalizedUrl) {
            badDrive = true;
            break;
          }
          validDocs.push({
            docKey: colDef.docKey,
            label: colDef.label,
            url: chk.normalizedUrl,
            fileId: chk.driveFileId,
            status: chk.driveAccessStatus,
          });
        }
        if (badDrive) continue;

        const persId = crypto.randomUUID();
        const refNo = nextReferenceNumber(db, 'PERS');
        const roleCode = String(norm.roleCode || 'duta');
        const targetBatchId = resolveEffectiveBatchIdForRole(db, roleCode, String(norm.batchId || defaultBatchId));
        const memberNo = assignPersonnelMemberCode(db, roleCode, refNo);
        const verifStatus = validDocs.length > 0 ? 'menunggu_verifikasi' : 'belum_lengkap';
        db.prepare(
          `INSERT INTO personnel (
            id, member_number, reference_number, full_name, email, phone, province_code, regency,
            school_name, batch_id, position_title, bidang, role_code, personnel_status, verification_status,
            docs_checklist_json, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'aktif', ?, '{}', ?, ?)`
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
          targetBatchId,
          ROLE_LABELS[roleCode as RoleCode] || 'Duta Pelajar',
          String(norm.bidang || 'Bidang Pendidikan & Kebudayaan'),
          roleCode,
          verifStatus,
          now,
          now
        );

        for (const doc of validDocs) {
          const docId = crypto.randomUUID();
          db.prepare(
            `INSERT INTO personnel_documents (
              id, personnel_id, role_code, doc_key, label, source_type, file_id, file_name, mime_type, drive_url,
              drive_file_id, drive_access_status, drive_access_confirmed, verification_status, version_number, uploaded_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, 'drive', NULL, NULL, NULL, ?, ?, ?, 0, 'menunggu_verifikasi', 1, ?, ?, ?)`
          ).run(docId, persId, roleCode, doc.docKey, doc.label, doc.url, doc.fileId, doc.status, user.fullName, now, now);
          db.prepare(
            `INSERT INTO personnel_document_versions (id, document_id, personnel_id, doc_key, version_number, source_type, file_id, file_name, drive_url, uploaded_by_id, uploaded_by_name, note, created_at)
             VALUES (?, ?, ?, ?, 1, 'drive', NULL, '', ?, ?, ?, ?, ?)`
          ).run(crypto.randomUUID(), docId, persId, doc.docKey, doc.url, user.id, user.fullName, `Impor Excel (${fileName})`, now);
          importedDocsCount += 1;
        }

        if (targetBatchId) {
          db.prepare(
            `INSERT INTO personnel_batch_history
             (id, personnel_id, from_batch_id, to_batch_id, role_in_batch, action, reason, actor_name, started_at, created_at)
             VALUES (?, ?, NULL, ?, ?, 'IMPOR_EXCEL', ?, ?, ?, ?)`
          ).run(
            `bh-${crypto.randomUUID().slice(0, 10)}`,
            persId,
            targetBatchId,
            roleCode,
            `Impor massal dari ${fileName}`,
            user.fullName,
            now,
            now
          );
        }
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
        `Impor atomik ${committed} data ${importType}, ${importedDocsCount} tautan Drive (angkatan target ${defaultBatchId}) selesai.`,
        user.id,
        user.fullName,
        now
      );
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }

    writeAuditLog(db, user, 'COMMIT_EXCEL_IMPORT', 'personnel', batchId, 'berhasil', `${committed} baris, ${importedDocsCount} tautan Drive disimpan dari ${fileName}`, {
      after: { batchId, committed, importedDocsCount, fileName, defaultBatchId },
      riskLevel: 'medium',
    });
    res.status(201).json({ ok: true, batchId, committedRows: committed, importedDocsCount });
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

    const apiKey = process.env.NODE_ENV === 'test' ? '' : (process.env.GEMINI_API_KEY || '').trim();
    if (apiKey) {
      try {
        const ai = new GoogleGenAI({
          apiKey,
          httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
        });
        const response = await Promise.race([
          ai.models.generateContent({
            model: 'gemini-2.5-flash',
            contents: [
              `Anda adalah asisten tata naskah resmi Duta Pelajar Berbudaya Indonesia (DPBI) berbahasa Indonesia baku (EYD/PUEBI).`,
              `Tugas: Susun draf awal untuk jenis dokumen/konten "${kind}" dengan gaya bahasa "${tone}".`,
              `ATURAN KERAS: Jangan pernah mengarang nomor surat, nama orang nyata, NIK, nomor telepon, dasar hukum fiktif, atau klaim persetujuan. Gunakan placeholder seperti [NOMOR_DOKUMEN_RESMI], [NAMA_PEJABAT_BERWENANG], [DASAR_KEGIATAN_PERLU_VERIFIKASI] jika perlu.`,
              `Topik (sudah disamarkan PII): ${topic}`,
              context ? `Konteks tambahan: ${context}` : '',
            ]
              .filter(Boolean)
              .join('\n'),
          }),
          new Promise<never>((_, reject) => setTimeout(() => reject(new Error('Gemini request timeout')), 10_000)),
        ]);
        const draftText = String(response.text || '').trim();
        if (draftText) {
          writeAuditLog(getDb(), user, 'AI_DRAFT_ASSISTANT', 'writing_assistant', kind, 'berhasil', 'gemini-2.5-flash (PII redacted)');
          res.json({ ok: true, mode: 'gemini_live', model: 'gemini-2.5-flash', draftText, redactedTopic: topic, aiDisclaimer });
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

  // ==================== 8. PUBLIC MEDIA UPLOAD & DYNAMIC PUBLIC FORMS ====================
  app.post('/api/v47/media/upload', requireAuth, mediaUpload.single('file'), (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!['super_admin', 'wakil_super_admin', 'sekretariat_nasional', 'pengurus_nasional', 'koordinator_wilayah', 'duta'].includes(user.role)) {
      res.status(403).json({ error: 'Tidak memiliki izin mengunggah media CMS.', code: 403 });
      return;
    }
    if (!req.file) {
      res.status(422).json({ error: 'Pilih berkas gambar PNG/JPG/WebP atau video MP4/WebM.' });
      return;
    }
    const allowVideo = req.body?.allowVideo === 'true' || req.query.allowVideo === '1';
    if (allowVideo && user.role === 'duta') {
      res.status(403).json({ error: 'Unggah video galeri memerlukan peran Koordinator Wilayah ke atas.', code: 403 });
      return;
    }
    try {
      const db = getDb();
      const saved = persistUploadedFile(db, req.file, 'public_media', user.id, {
        allowImagesOnly: true,
        allowVideo,
        maxBytes: allowVideo ? 20 * 1024 * 1024 : 5 * 1024 * 1024,
        allowOfficeDocs: false,
      });
      writeAuditLog(db, user, 'UPLOAD_CMS_MEDIA', 'stored_files', saved.fileId, 'berhasil', saved.originalName);
      res.status(201).json({
        ok: true,
        ...saved,
        mediaType: saved.mimeType.startsWith('video/') ? 'video' : 'image',
        url: `/api/public/files/${saved.fileId}`,
      });
    } catch (err) {
      res.status(422).json({ error: err instanceof Error ? err.message : 'Gagal mengunggah berkas media.' });
    }
  });

  const normalizeFormCustomSlug = (raw: string, fallback = 'form'): string => {
    const segments = String(raw || '')
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .split('/')
      .map((seg) =>
        seg
          .replace(/[^a-z0-9-]+/g, '-')
          .replace(/^-+|-+$/g, '')
          .slice(0, 60)
      )
      .filter((s) => s.length > 0 && s !== '.' && s !== '..')
      .slice(0, 3);
    return segments.length > 0 ? segments.join('/') : `${fallback}-${crypto.randomBytes(2).toString('hex')}`;
  };

  const resolvePublicFormBySlug = (db: ReturnType<typeof getDb>, rawSlug: string) => {
    const clean = decodeURIComponent(String(rawSlug || '')).replace(/^\/+|\/+$/g, '').trim();
    if (!clean) return { form: undefined as Record<string, unknown> | undefined, redirectSlug: null as string | null };
    const direct = db
      .prepare(
        `SELECT df.*, (SELECT COUNT(*) FROM dynamic_form_submissions dfs WHERE dfs.form_id = df.id) AS submission_count
         FROM dynamic_forms df
         WHERE df.slug = ? AND df.status IN ('aktif', 'ditutup') AND df.is_public = 1 AND COALESCE(df.approval_status, 'disetujui') = 'disetujui'
         LIMIT 1`
      )
      .get(clean) as Record<string, unknown> | undefined;
    if (direct) return { form: direct, redirectSlug: null };
    const redir = db
      .prepare('SELECT new_slug FROM form_slug_redirects WHERE old_slug = ? LIMIT 1')
      .get(clean) as { new_slug: string } | undefined;
    if (redir) {
      const target = db
        .prepare(
          `SELECT df.*, (SELECT COUNT(*) FROM dynamic_form_submissions dfs WHERE dfs.form_id = df.id) AS submission_count
           FROM dynamic_forms df
           WHERE df.slug = ? AND df.status IN ('aktif', 'ditutup') AND df.is_public = 1 AND COALESCE(df.approval_status, 'disetujui') = 'disetujui'
           LIMIT 1`
        )
        .get(redir.new_slug) as Record<string, unknown> | undefined;
      if (target) return { form: target, redirectSlug: redir.new_slug };
    }
    return { form: undefined, redirectSlug: null };
  };

  const serializePublicForm = (f: Record<string, unknown>) => {
    const subCount = Number(f.submission_count || 0);
    const avail = evaluateDynamicFormAvailability(f, subCount);
    return {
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
      provinceName: f.province_code ? PROVINCE_BY_CODE.get(String(f.province_code))?.name ?? null : 'Nasional',
      confirmationMessage: String(f.confirmation_message || ''),
      ...avail,
    };
  };

  app.get('/api/public/forms', (_req, res: Response) => {
    const db = getDb();
    const rows = db
      .prepare(
        `SELECT df.*, (SELECT COUNT(*) FROM dynamic_form_submissions dfs WHERE dfs.form_id = df.id) AS submission_count
         FROM dynamic_forms df
         WHERE df.status IN ('aktif', 'ditutup') AND df.is_public = 1 AND COALESCE(df.approval_status, 'disetujui') = 'disetujui'
         ORDER BY df.created_at DESC`
      )
      .all() as Record<string, unknown>[];
    res.json({ forms: rows.map(serializePublicForm) });
  });

  app.get('/api/public/forms/by-slug', (req, res: Response) => {
    const db = getDb();
    const { form, redirectSlug } = resolvePublicFormBySlug(db, String(req.query.slug || ''));
    if (!form) {
      res.status(404).json({ error: 'Formulir publik tidak ditemukan, belum disetujui, atau sudah diarsipkan.', code: 404 });
      return;
    }
    res.json({ form: serializePublicForm(form), redirectSlug });
  });

  app.get('/api/public/forms/:slug', (req, res: Response) => {
    const db = getDb();
    const { form, redirectSlug } = resolvePublicFormBySlug(db, String(req.params.slug));
    if (!form) {
      res.status(404).json({ error: 'Formulir publik tidak ditemukan, belum disetujui, atau sudah diarsipkan.', code: 404 });
      return;
    }
    res.json({ form: serializePublicForm(form), redirectSlug });
  });

  const handlePublicFormUpload = (req: Request, res: Response, rawSlug: string) => {
    const throttle = checkGenericThrottle(`pubform-up:${req.ip || 'local'}:${rawSlug}`, 20, 15 * 60_000);
    if (!throttle.allowed) {
      res.status(429).json({ error: `Terlalu banyak unggahan berkas. Coba lagi dalam ${throttle.retryAfterSec} detik.` });
      return;
    }
    const db = getDb();
    const { form } = resolvePublicFormBySlug(db, rawSlug);
    if (!form || String(form.status) !== 'aktif') {
      res.status(404).json({ error: 'Formulir tidak aktif atau tidak ditemukan.' });
      return;
    }
    if (!req.file) {
      res.status(422).json({ error: 'Pilih berkas PDF, DOCX, PNG, JPG, atau WebP.' });
      return;
    }
    try {
      const saved = persistUploadedFile(db, req.file, 'form_submission', `public:${String(form.id)}`, {
        maxBytes: 8 * 1024 * 1024,
        allowOfficeDocs: true,
      });
      res.status(201).json({ ok: true, ...saved });
    } catch (err) {
      res.status(422).json({ error: err instanceof Error ? err.message : 'Gagal mengunggah berkas formulir.' });
    }
  };

  app.post('/api/public/forms/by-slug/upload', mediaUpload.single('file'), (req: Request, res: Response) => {
    handlePublicFormUpload(req, res, String(req.query.slug || req.body?.slug || ''));
  });

  app.post('/api/public/forms/:slug/upload', mediaUpload.single('file'), (req: Request, res: Response) => {
    handlePublicFormUpload(req, res, String(req.params.slug || ''));
  });

  const handlePublicFormSubmit = async (req: Request, res: Response, rawSlug: string) => {
    const throttle = checkGenericThrottle(`pubform:${req.ip || 'local'}:${rawSlug}`, 10, 15 * 60_000);
    if (!throttle.allowed) {
      res.status(429).json({ error: `Terlalu banyak pengiriman formulir. Coba lagi dalam ${throttle.retryAfterSec} detik.` });
      return;
    }
    const db = getDb();
    const { form } = resolvePublicFormBySlug(db, rawSlug);
    if (!form || String(form.status) !== 'aktif') {
      res.status(404).json({ error: 'Formulir tidak aktif atau tidak ditemukan.' });
      return;
    }
    const currentCountRow = db
      .prepare('SELECT COUNT(*) AS c FROM dynamic_form_submissions WHERE form_id = ?')
      .get(String(form.id)) as { c: number };
    const avail = evaluateDynamicFormAvailability(form, Number(currentCountRow?.c || 0));
    if (!avail.isOpen) {
      res.status(422).json({ error: avail.availabilityReason || 'Formulir sedang ditutup.', code: 422 });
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
    if (b.privacyConsent === false) {
      res.status(422).json({ error: 'Persetujuan kebijakan privasi data diperlukan untuk mengirimkan formulir.', code: 422 });
      return;
    }
    const recentDup = db
      .prepare("SELECT submission_code FROM dynamic_form_submissions WHERE form_id = ? AND LOWER(applicant_email) = ? AND created_at > ? LIMIT 1")
      .get(String(form.id), applicantEmail, new Date(Date.now() - 120_000).toISOString()) as { submission_code: string } | undefined;
    if (recentDup) {
      res.status(429).json({ error: `Pendaftaran dengan email ini baru saja tercatat (${recentDup.submission_code}). Tunggu beberapa saat sebelum mengirim ulang.` });
      return;
    }

    const fields = parseJsonSafe<{ key: string; label: string; type?: string; required?: boolean }[]>(form.fields_json, []);
    for (const f of fields) {
      if (f.type === 'section') continue;
      const val = answers[f.key];
      const isMissing =
        val === undefined ||
        val === null ||
        (typeof val === 'boolean' && !val) ||
        (Array.isArray(val) && val.length === 0) ||
        (typeof val === 'string' && !val.trim()) ||
        (typeof val === 'object' && !Array.isArray(val) && !String((val as { fileId?: string }).fileId || '').trim());
      if (f.required && isMissing) {
        res.status(422).json({ error: `Isian "${f.label}" wajib dilengkapi.`, code: 422 });
        return;
      }
      if (f.type === 'email' && typeof val === 'string' && val.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val.trim())) {
        res.status(422).json({ error: `Format email pada "${f.label}" tidak valid.`, code: 422 });
        return;
      }
    }

    const subId = crypto.randomUUID();
    const subCode = `FRM-${new Date().getFullYear()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const now = new Date().toISOString();

    db.exec('BEGIN IMMEDIATE;');
    try {
      const recheckRow = db
        .prepare('SELECT COUNT(*) AS c FROM dynamic_form_submissions WHERE form_id = ?')
        .get(String(form.id)) as { c: number };
      const recheck = evaluateDynamicFormAvailability(form, Number(recheckRow?.c || 0));
      if (!recheck.isOpen) {
        db.exec('ROLLBACK;');
        res.status(422).json({ error: recheck.availabilityReason || 'Kuota formulir sudah terpenuhi.', code: 422 });
        return;
      }
      db.prepare(
        `INSERT INTO dynamic_form_submissions (
          id, form_id, submission_code, applicant_name, applicant_email, applicant_phone, province_code, answers_json, status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'diterima', ?, ?)`
      ).run(subId, String(form.id), subCode, applicantName, applicantEmail, applicantPhone, provinceCode, JSON.stringify(answers), now, now);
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
      fallbackSubject: `[SATU DPBI] Bukti Pendaftaran ${String(form.title)} (${subCode})`,
      fallbackBody: `Yth. ${applicantName},\n\nPengiriman formulir "${String(form.title)}" Anda telah tercatat dengan nomor referensi ${subCode}.\n\n${confirmationMessage}`,
    });

    const notifyEmails = parseJsonSafe<string[]>(form.notify_emails_json, []).filter((em) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em));
    for (const adminEmail of notifyEmails.slice(0, 5)) {
      await sendTransactionalEmail(db, {
        templateCode: 'konfirmasi_pendaftaran_kegiatan',
        toEmail: adminEmail,
        toName: 'Pengelola Formulir DPBI',
        referenceCode: subCode,
        namaProgram: String(form.title),
        fallbackSubject: `[SATU DPBI] Pendaftar Baru: ${String(form.title)} (${subCode})`,
        fallbackBody: `Pendaftar baru atas nama ${applicantName} (${applicantEmail}) telah mengirimkan formulir "${String(form.title)}" dengan referensi ${subCode}.`,
      });
    }

    res.status(201).json({ ok: true, submissionCode: subCode, status: 'diterima', confirmationMessage });
  };

  app.post('/api/public/forms/by-slug/submit', (req: Request, res: Response) => {
    void handlePublicFormSubmit(req, res, String(req.query.slug || req.body?.slug || ''));
  });

  app.post('/api/public/forms/:slug/submit', (req: Request, res: Response) => {
    void handlePublicFormSubmit(req, res, String(req.params.slug || ''));
  });

  app.get('/api/v47/forms', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    const db = getDb();
    const forms = (
      user.role === 'koordinator_wilayah' && user.provinceCode
        ? db
            .prepare(
              `SELECT df.*, (SELECT COUNT(*) FROM dynamic_form_submissions dfs WHERE dfs.form_id = df.id) AS submission_count
               FROM dynamic_forms df WHERE df.soft_deleted_at IS NULL AND (df.province_code = ? OR df.province_code IS NULL) ORDER BY df.created_at DESC`
            )
            .all(user.provinceCode)
        : db
            .prepare(
              `SELECT df.*, (SELECT COUNT(*) FROM dynamic_form_submissions dfs WHERE dfs.form_id = df.id) AS submission_count
               FROM dynamic_forms df WHERE df.soft_deleted_at IS NULL ORDER BY df.created_at DESC`
            )
            .all()
    ) as Record<string, unknown>[];
    res.json({
      forms: forms.map((f) => ({
        id: String(f.id),
        slug: String(f.slug),
        title: String(f.title),
        category: String(f.category),
        description: String(f.description || ''),
        fields: parseJsonSafe(f.fields_json, []),
        status: String(f.status),
        approvalStatus: String(f.approval_status || 'disetujui'),
        requiresNationalApproval: Number(f.requires_national_approval || 0) === 1,
        approvedByName: f.approved_by_name ? String(f.approved_by_name) : null,
        approvalNote: String(f.approval_note || ''),
        quota: f.quota ? Number(f.quota) : null,
        opensAt: f.opens_at ? String(f.opens_at) : null,
        closesAt: f.closes_at ? String(f.closes_at) : null,
        confirmationMessage: String(f.confirmation_message || ''),
        notifyEmails: parseJsonSafe<string[]>(f.notify_emails_json, []),
        requiresReview: true,
        provinceScope: f.province_code ? String(f.province_code) : null,
        provinceName: f.province_code ? PROVINCE_BY_CODE.get(String(f.province_code))?.name ?? String(f.province_code) : 'Nasional',
        submissionCount: Number(f.submission_count || 0),
        createdById: String(f.created_by_id || ''),
        createdByName: String(f.created_by_name),
        createdAt: String(f.created_at),
        updatedAt: String(f.updated_at),
      })),
    });
  });

  app.post('/api/v47/forms', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    const hasCustomFormPerm = hasPermission(user.permissions, 'program', 'create') && user.role === 'duta';
    const isKorwil = user.role === 'koordinator_wilayah';
    const isNational = ['super_admin', 'wakil_super_admin', 'sekretariat_nasional', 'pengurus_nasional'].includes(user.role);
    if (!isNational && !isKorwil && !hasCustomFormPerm) {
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
    const customSlug = b.slug ? normalizeFormCustomSlug(String(b.slug), 'form') : `${normalizeFormCustomSlug(title, 'form')}-${crypto.randomBytes(2).toString('hex')}`;
    const dupSlug =
      db.prepare('SELECT id FROM dynamic_forms WHERE slug = ? LIMIT 1').get(customSlug) ||
      db.prepare('SELECT form_id FROM form_slug_redirects WHERE old_slug = ? LIMIT 1').get(customSlug);
    if (dupSlug) {
      res.status(422).json({ error: `Slug URL "/formulir/${customSlug}" sudah digunakan formulir lain.` });
      return;
    }
    const now = new Date().toISOString();
    const fields = Array.isArray(b.fields) ? b.fields : [];
    const needsNational = isKorwil || hasCustomFormPerm;
    const desiredStatus = needsNational
      ? 'draft'
      : ['draft', 'aktif', 'ditutup'].includes(String(b.status))
      ? String(b.status)
      : 'aktif';
    const approvalStatus = needsNational ? (b.status === 'draft' ? 'draft' : 'menunggu_nasional') : 'disetujui';
    const notifyEmails = Array.isArray(b.notifyEmails)
      ? b.notifyEmails.map((s: unknown) => String(s || '').trim()).filter(Boolean)
      : String(b.notifyEmails || '')
          .split(/[,;\n]/)
          .map((s) => s.trim())
          .filter(Boolean);
    db.prepare(
      `INSERT INTO dynamic_forms (
        id, slug, title, category, description, fields_json, status, is_public,
        requires_national_approval, approval_status, approved_by_name,
        quota, opens_at, closes_at, province_code, confirmation_message, notify_emails_json,
        created_by_id, created_by_name, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      customSlug,
      title,
      String(b.category || 'kegiatan'),
      String(b.description || ''),
      JSON.stringify(fields),
      desiredStatus,
      needsNational ? 1 : 0,
      approvalStatus,
      needsNational ? null : user.fullName,
      b.quota ? Number(b.quota) : null,
      b.opensAt ? String(b.opensAt) : null,
      b.closesAt ? String(b.closesAt) : null,
      isKorwil ? user.provinceCode : b.provinceScope ? String(b.provinceScope) : null,
      String(b.confirmationMessage || 'Pendaftaran atau kiriman formulir Anda telah diterima dan tercatat resmi.'),
      JSON.stringify(notifyEmails),
      user.id,
      user.fullName,
      now,
      now
    );

    if (approvalStatus === 'menunggu_nasional') {
      const natAdmins = db
        .prepare("SELECT id FROM users WHERE role IN ('super_admin', 'sekretariat_nasional', 'wakil_super_admin') AND account_status = 'aktif' LIMIT 10")
        .all() as { id: string }[];
      for (const na of natAdmins) {
        createNotificationIdempotent(db, {
          userId: na.id,
          title: `Pengajuan Formulir Regional: ${title}`,
          message: `${user.fullName} mengajukan formulir "${title}" untuk persetujuan nasional.`,
          category: 'Persetujuan',
          targetPath: '/persetujuan',
          eventKey: `form-nat:${id}:${na.id}`,
        });
      }
    }

    writeAuditLog(db, user, 'CREATE_DYNAMIC_FORM', 'dynamic_forms', customSlug, 'berhasil', `${title} (${approvalStatus})`);
    res.status(201).json({ ok: true, id, slug: customSlug, approvalStatus, status: desiredStatus });
  });

  app.post('/api/v47/forms/:id/approve', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!['super_admin', 'wakil_super_admin', 'sekretariat_nasional', 'pengurus_nasional'].includes(user.role)) {
      res.status(403).json({ error: 'Hanya pimpinan/sekretariat nasional yang dapat menyetujui formulir regional.', code: 403 });
      return;
    }
    const db = getDb();
    const id = String(req.params.id);
    const form = db.prepare('SELECT * FROM dynamic_forms WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!form) {
      res.status(404).json({ error: 'Formulir tidak ditemukan.' });
      return;
    }
    const b = req.body ?? {};
    const decision = b.decision === 'ditolak' ? 'ditolak' : 'disetujui';
    const note = String(b.note || '').trim();
    const now = new Date().toISOString();
    const nextStatus = decision === 'disetujui' ? (b.activate === false ? String(form.status || 'aktif') : 'aktif') : 'draft';
    db.prepare(
      `UPDATE dynamic_forms SET approval_status = ?, status = ?, approved_by_name = ?, approval_note = ?, updated_at = ? WHERE id = ?`
    ).run(decision, nextStatus, user.fullName, note, now, id);
    if (form.created_by_id) {
      createNotificationIdempotent(db, {
        userId: String(form.created_by_id),
        title: `Formulir ${decision === 'disetujui' ? 'Disetujui & Diterbitkan' : 'Ditolak'}: ${String(form.title)}`,
        message: note || `Keputusan nasional oleh ${user.fullName}.`,
        category: 'Persetujuan',
        targetPath: '/studio-konten',
        eventKey: `form-dec:${id}:${decision}:${now.slice(0, 16)}`,
      });
    }
    writeAuditLog(db, user, 'APPROVE_DYNAMIC_FORM', 'dynamic_forms', id, 'berhasil', `${decision} (${note || '-'})`);
    res.json({ ok: true, approvalStatus: decision, status: nextStatus });
  });

  app.post('/api/v47/forms/:id/duplicate', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    const isNational = ['super_admin', 'wakil_super_admin', 'sekretariat_nasional', 'pengurus_nasional'].includes(user.role);
    const isKorwil = user.role === 'koordinator_wilayah';
    if (!isNational && !isKorwil) {
      res.status(403).json({ error: 'Tidak memiliki izin menduplikasi formulir.' });
      return;
    }
    const db = getDb();
    const src = db.prepare('SELECT * FROM dynamic_forms WHERE id = ?').get(String(req.params.id)) as Record<string, unknown> | undefined;
    if (!src) {
      res.status(404).json({ error: 'Formulir sumber tidak ditemukan.' });
      return;
    }
    if (isKorwil && src.province_code && src.province_code !== user.provinceCode) {
      res.status(403).json({ error: 'Korwil hanya dapat menduplikasi formulir wilayahnya atau template nasional.' });
      return;
    }
    const id = `df-${crypto.randomUUID().slice(0, 8)}`;
    const newSlug = `${String(src.slug)}-salinan-${crypto.randomBytes(2).toString('hex')}`;
    const now = new Date().toISOString();
    const approvalStatus = isKorwil ? 'menunggu_nasional' : 'disetujui';
    db.prepare(
      `INSERT INTO dynamic_forms (
        id, slug, title, category, description, fields_json, status, is_public,
        requires_national_approval, approval_status, quota, opens_at, closes_at,
        province_code, confirmation_message, notify_emails_json, created_by_id, created_by_name, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'draft', 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      newSlug,
      `${String(src.title)} (Salinan)`,
      String(src.category),
      String(src.description || ''),
      String(src.fields_json || '[]'),
      isKorwil ? 1 : 0,
      approvalStatus,
      src.quota != null ? Number(src.quota) : null,
      src.opens_at ? String(src.opens_at) : null,
      src.closes_at ? String(src.closes_at) : null,
      isKorwil ? (user.provinceCode || null) : src.province_code ? String(src.province_code) : null,
      String(src.confirmation_message || ''),
      String(src.notify_emails_json || '[]'),
      user.id,
      user.fullName,
      now,
      now
    );
    writeAuditLog(db, user, 'DUPLICATE_DYNAMIC_FORM', 'dynamic_forms', id, 'berhasil', `Dari ${String(src.id)}`);
    res.status(201).json({ ok: true, id, slug: newSlug });
  });

  app.patch('/api/v47/forms/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!['super_admin', 'wakil_super_admin', 'sekretariat_nasional', 'pengurus_nasional', 'koordinator_wilayah'].includes(user.role)) {
      res.status(403).json({ error: 'Tidak memiliki izin memperbarui formulir dinamis.', code: 403 });
      return;
    }
    const db = getDb();
    const id = String(req.params.id);
    const existing = db.prepare('SELECT * FROM dynamic_forms WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Formulir tidak ditemukan.' });
      return;
    }
    const isKorwil = user.role === 'koordinator_wilayah';
    if (isKorwil && existing.province_code !== user.provinceCode) {
      res.status(403).json({ error: 'Korwil hanya dapat mengubah formulir wilayahnya sendiri.' });
      return;
    }
    const b = req.body ?? {};
    let nextSlug = String(existing.slug);
    if (b.slug !== undefined && String(b.slug).trim()) {
      const candidate = normalizeFormCustomSlug(String(b.slug), 'form');
      if (candidate !== nextSlug) {
        const conflict = db.prepare('SELECT id FROM dynamic_forms WHERE slug = ? AND id != ? LIMIT 1').get(candidate, id);
        if (conflict) {
          res.status(422).json({ error: `Slug "/formulir/${candidate}" sudah dipakai formulir lain.` });
          return;
        }
        nextSlug = candidate;
      }
    }
    const reqStatus = b.status && ['draft', 'aktif', 'ditutup'].includes(String(b.status)) ? String(b.status) : null;
    const status =
      isKorwil && String(existing.approval_status || 'disetujui') !== 'disetujui' && reqStatus === 'aktif'
        ? String(existing.status)
        : reqStatus;
    const notifyEmails =
      b.notifyEmails !== undefined
        ? Array.isArray(b.notifyEmails)
          ? b.notifyEmails.map((s: unknown) => String(s || '').trim()).filter(Boolean)
          : String(b.notifyEmails || '')
              .split(/[,;\n]/)
              .map((s) => s.trim())
              .filter(Boolean)
        : null;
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
        slug = ?,
        title = COALESCE(?, title),
        category = COALESCE(?, category),
        description = COALESCE(?, description),
        fields_json = COALESCE(?, fields_json),
        status = COALESCE(?, status),
        quota = ?,
        opens_at = ?,
        closes_at = ?,
        province_code = ?,
        confirmation_message = COALESCE(?, confirmation_message),
        notify_emails_json = COALESCE(?, notify_emails_json),
        updated_at = ?
       WHERE id = ?`
    ).run(
      nextSlug,
      b.title !== undefined ? String(b.title).trim() : null,
      b.category !== undefined ? String(b.category) : null,
      b.description !== undefined ? String(b.description) : null,
      Array.isArray(b.fields) ? JSON.stringify(b.fields) : null,
      status,
      b.quota === undefined ? (existing.quota != null ? Number(existing.quota) : null) : b.quota ? Number(b.quota) : null,
      b.opensAt === undefined ? (existing.opens_at ? String(existing.opens_at) : null) : b.opensAt ? String(b.opensAt) : null,
      b.closesAt === undefined ? (existing.closes_at ? String(existing.closes_at) : null) : b.closesAt ? String(b.closesAt) : null,
      isKorwil
        ? (user.provinceCode || null)
        : b.provinceScope === undefined
        ? (existing.province_code ? String(existing.province_code) : null)
        : b.provinceScope
        ? String(b.provinceScope)
        : null,
      b.confirmationMessage !== undefined ? String(b.confirmationMessage) : null,
      notifyEmails ? JSON.stringify(notifyEmails) : null,
      now,
      id
    );
    writeAuditLog(db, user, 'UPDATE_DYNAMIC_FORM', 'dynamic_forms', id, 'berhasil', `${String(b.title || existing.title)} (${nextSlug})`);
    res.json({ ok: true, slug: nextSlug });
  });

  app.delete('/api/v47/forms/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!['super_admin', 'wakil_super_admin', 'sekretariat_nasional', 'pengurus_nasional'].includes(user.role)) {
      res.status(403).json({ error: 'Tidak memiliki izin menghapus formulir dinamis.', code: 403 });
      return;
    }
    const db = getDb();
    const id = String(req.params.id);
    const existing = db
      .prepare('SELECT id, title, soft_deleted_at FROM dynamic_forms WHERE id = ?')
      .get(id) as { id: string; title: string; soft_deleted_at: string | null } | undefined;
    if (!existing || existing.soft_deleted_at) {
      res.status(404).json({ error: 'Formulir tidak ditemukan.' });
      return;
    }
    const now = new Date().toISOString();
    const reason = String((req.body ?? {}).reason || 'Dipindahkan ke Pusat Sampah oleh pengelola formulir.').trim();
    db.prepare(
      'UPDATE dynamic_forms SET soft_deleted_at = ?, soft_deleted_by = ?, soft_deleted_reason = ?, updated_at = ? WHERE id = ?'
    ).run(now, user.fullName, reason.slice(0, 240), now, id);
    writeAuditLog(db, user, 'SOFT_DELETE_DYNAMIC_FORM', 'formulir', id, 'berhasil', `${existing.title} (${reason})`);
    res.json({ ok: true, softDeletedAt: now });
  });

  app.get('/api/v47/forms/:id/submissions', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!['super_admin', 'wakil_super_admin', 'sekretariat_nasional', 'pengurus_nasional', 'koordinator_wilayah'].includes(user.role)) {
      res.status(403).json({ error: 'Akses ditolak.', code: 403 });
      return;
    }
    const db = getDb();
    const formId = String(req.params.id);
    const rows = (
      user.role === 'koordinator_wilayah' && user.provinceCode
        ? db
            .prepare(
              'SELECT * FROM dynamic_form_submissions WHERE form_id = ? AND (province_code = ? OR province_code IS NULL) ORDER BY created_at DESC LIMIT 300'
            )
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

  app.patch('/api/v47/forms/:id/submissions/:subId', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!['super_admin', 'wakil_super_admin', 'sekretariat_nasional', 'pengurus_nasional', 'koordinator_wilayah'].includes(user.role)) {
      res.status(403).json({ error: 'Akses ditolak.', code: 403 });
      return;
    }
    const db = getDb();
    const formId = String(req.params.id);
    const subId = String(req.params.subId);
    const sub = db
      .prepare('SELECT * FROM dynamic_form_submissions WHERE id = ? AND form_id = ?')
      .get(subId, formId) as Record<string, unknown> | undefined;
    if (!sub) {
      res.status(404).json({ error: 'Data pendaftar tidak ditemukan.' });
      return;
    }
    const b = req.body ?? {};
    const status = ['masuk', 'diterima', 'ditinjau', 'disetujui', 'ditolak'].includes(String(b.status))
      ? String(b.status)
      : String(sub.status);
    const note = b.reviewerNote !== undefined ? String(b.reviewerNote) : String(sub.reviewer_note || '');
    db.prepare('UPDATE dynamic_form_submissions SET status = ?, reviewer_note = ?, updated_at = ? WHERE id = ?').run(
      status,
      note,
      new Date().toISOString(),
      subId
    );
    writeAuditLog(db, user, 'REVIEW_FORM_SUBMISSION', 'dynamic_form_submissions', subId, 'berhasil', `${status}`);
    res.json({ ok: true, status });
  });

  app.delete('/api/v47/forms/:id/submissions/:subId', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!['super_admin', 'wakil_super_admin', 'sekretariat_nasional', 'pengurus_nasional'].includes(user.role)) {
      res.status(403).json({ error: 'Akses ditolak.', code: 403 });
      return;
    }
    const db = getDb();
    const formId = String(req.params.id);
    const subId = String(req.params.subId);
    db.prepare('DELETE FROM dynamic_form_submissions WHERE id = ? AND form_id = ?').run(subId, formId);
    writeAuditLog(db, user, 'DELETE_FORM_SUBMISSION', 'dynamic_form_submissions', subId, 'berhasil');
    res.json({ ok: true });
  });

  app.get('/api/v47/forms/:id/files/:fileId', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!['super_admin', 'wakil_super_admin', 'sekretariat_nasional', 'pengurus_nasional', 'koordinator_wilayah'].includes(user.role)) {
      res.status(403).json({ error: 'Akses berkas ditolak.', code: 403 });
      return;
    }
    const db = getDb();
    const formId = String(req.params.id);
    const fileId = String(req.params.fileId);
    const subs = db
      .prepare('SELECT answers_json, province_code FROM dynamic_form_submissions WHERE form_id = ?')
      .all(formId) as { answers_json: string; province_code: string | null }[];
    const matched = subs.find((s) => s.answers_json.includes(fileId));
    if (!matched) {
      res.status(404).json({ error: 'Berkas formulir tidak ditemukan.' });
      return;
    }
    if (user.role === 'koordinator_wilayah' && matched.province_code && matched.province_code !== user.provinceCode) {
      res.status(403).json({ error: 'Berkas berasal dari luar wilayah Anda.' });
      return;
    }
    if (!streamStoredFile(res, db, fileId, req.query.download === '1')) {
      res.status(404).json({ error: 'Berkas fisik tidak ditemukan.' });
    }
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
    const header = ['Kode', 'Nama', 'Email', 'Telepon', 'Provinsi', 'Status', 'Catatan Peninjau', 'Waktu', 'Jawaban'];
    const lines = [
      header.map((h) => csvSafeCell(h)).join(','),
      ...rows.map((r) =>
        [
          r.submission_code,
          r.applicant_name,
          r.applicant_email,
          r.applicant_phone || '-',
          r.province_code ? PROVINCE_BY_CODE.get(String(r.province_code))?.name ?? String(r.province_code) : '-',
          r.status,
          r.reviewer_note || '',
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

  app.get('/api/v47/forms/:id/export-xlsx', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!['super_admin', 'wakil_super_admin', 'sekretariat_nasional', 'pengurus_nasional'].includes(user.role)) {
      res.status(403).json({ error: 'Akses ekspor Excel ditolak.', code: 403 });
      return;
    }
    const db = getDb();
    const form = db.prepare('SELECT title, fields_json FROM dynamic_forms WHERE id = ?').get(String(req.params.id)) as
      | { title: string; fields_json: string }
      | undefined;
    if (!form) {
      res.status(404).json({ error: 'Formulir tidak ditemukan.' });
      return;
    }
    const fields = parseJsonSafe<{ key: string; label: string }[]>(form.fields_json, []);
    const rows = db
      .prepare('SELECT * FROM dynamic_form_submissions WHERE form_id = ? ORDER BY created_at DESC')
      .all(String(req.params.id)) as Record<string, unknown>[];
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Pendaftar');
    ws.addRow([
      'Kode Referensi',
      'Nama Pendaftar',
      'Email',
      'Telepon',
      'Provinsi',
      'Status',
      'Catatan Peninjau',
      'Waktu Kirim',
      ...fields.map((f) => f.label || f.key),
    ]);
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
            return String((v as { fileName?: string; fileId?: string }).fileName || (v as { fileId?: string }).fileId || '');
          }
          if (Array.isArray(v)) return v.join(', ');
          if (typeof v === 'boolean') return v ? 'Ya' : 'Tidak';
          return String(v ?? '');
        }),
      ]);
    }
    const buf = await wb.xlsx.writeBuffer();
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="formulir-${String(req.params.id)}.xlsx"`);
    res.send(Buffer.from(buf));
  });

  // ==================== 9. PARTNER / SPONSOR PORTAL ====================
  app.post('/api/public/partner/upload', mediaUpload.single('file'), (req: Request, res: Response) => {
    const throttle = checkGenericThrottle(`partner-up:${req.ip || 'local'}`, 15, 15 * 60_000);
    if (!throttle.allowed) {
      res.status(429).json({ error: `Terlalu banyak unggahan proposal. Coba lagi dalam ${throttle.retryAfterSec} detik.` });
      return;
    }
    if (!req.file) {
      res.status(422).json({ error: 'Pilih berkas proposal (PDF, DOCX, PNG, JPG, atau WebP).' });
      return;
    }
    try {
      const db = getDb();
      const saved = persistUploadedFile(db, req.file, 'partner_proposal', 'public_partner', {
        maxBytes: 10 * 1024 * 1024,
        allowOfficeDocs: true,
      });
      res.status(201).json({ ok: true, ...saved });
    } catch (err) {
      res.status(422).json({ error: err instanceof Error ? err.message : 'Gagal mengunggah lampiran proposal kemitraan.' });
    }
  });

  app.post('/api/public/partner/submit', async (req: Request, res: Response) => {
    const throttle = checkGenericThrottle(`partner:${req.ip || 'local'}`, 8, 15 * 60_000);
    if (!throttle.allowed) {
      res.status(429).json({ error: `Terlalu banyak pengiriman kemitraan. Coba lagi dalam ${throttle.retryAfterSec} detik.` });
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
    const attachmentFileId = b.attachmentFileId ? String(b.attachmentFileId).trim() : null;
    const attachmentFileName = b.attachmentFileName ? String(b.attachmentFileName).trim() : null;

    db.prepare(
      `INSERT INTO partner_proposals (
        id, reference_code, org_name, contact_name, contact_email, contact_phone, sector, province_code,
        title, summary, attachment_file_id, attachment_file_name, status, collaboration_progress, access_token_hash, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'diajukan', 'Proposal diterima sistem dan menunggu peninjauan tim kemitraan DPBI.', ?, ?, ?)`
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
      attachmentFileId,
      attachmentFileName,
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
      .prepare('SELECT * FROM partner_proposals WHERE UPPER(reference_code) = ? LIMIT 1')
      .get(code) as Record<string, unknown> | undefined;
    if (!row || String(row.access_token_hash) !== sha256(token)) {
      res.status(404).json({ error: 'Kombinasi kode pelacakan dan token tidak ditemukan.' });
      return;
    }
    const messages = db
      .prepare('SELECT id, sender_type, sender_name, message, attachment_file_id, attachment_file_name, created_at FROM partner_messages WHERE proposal_id = ? ORDER BY created_at ASC')
      .all(String(row.id)) as Record<string, unknown>[];
    res.json({
      proposal: {
        trackingCode: String(row.reference_code),
        organizationName: String(row.org_name),
        title: String(row.title),
        sector: String(row.sector),
        status: String(row.status),
        partnerStatus: String(row.partner_status || 'aktif'),
        validFrom: row.valid_from ? String(row.valid_from) : null,
        validUntil: row.valid_until ? String(row.valid_until) : null,
        progressNote: String(row.collaboration_progress),
        publicMilestoneNote: String(row.public_milestone_note || ''),
        monitoringNotes: String(row.monitoring_notes || ''),
        outcomeReport: String(row.outcome_report || ''),
        attachmentFileId: row.attachment_file_id ? String(row.attachment_file_id) : null,
        attachmentFileName: row.attachment_file_name ? String(row.attachment_file_name) : null,
        mouFileId: row.mou_file_id ? String(row.mou_file_id) : null,
        mouFileName: row.mou_file_name ? String(row.mou_file_name) : null,
        picName: row.assigned_pic_name ? String(row.assigned_pic_name) : 'Sekretariat Kemitraan DPBI',
        updatedAt: String(row.updated_at),
        messages: messages.map((m) => ({
          id: String(m.id),
          senderType: String(m.sender_type),
          senderName: String(m.sender_name),
          message: String(m.message),
          attachmentFileId: m.attachment_file_id ? String(m.attachment_file_id) : null,
          attachmentFileName: m.attachment_file_name ? String(m.attachment_file_name) : null,
          createdAt: String(m.created_at),
        })),
      },
    });
  });

  app.post('/api/public/partner/message', (req: Request, res: Response) => {
    const b = req.body ?? {};
    const code = String(b.code || b.trackingCode || '').trim().toUpperCase();
    const token = String(b.token || b.accessToken || '').trim().toUpperCase();
    const message = String(b.message || '').trim();
    if (!code || !token || message.length < 3) {
      res.status(422).json({ error: 'Kode pelacakan, token, dan isi pesan (min. 3 karakter) wajib diisi.' });
      return;
    }
    const db = getDb();
    const row = db
      .prepare('SELECT id, org_name, contact_name, access_token_hash FROM partner_proposals WHERE UPPER(reference_code) = ? LIMIT 1')
      .get(code) as { id: string; org_name: string; contact_name: string; access_token_hash: string } | undefined;
    if (!row || row.access_token_hash !== sha256(token)) {
      res.status(404).json({ error: 'Kombinasi kode pelacakan dan token tidak ditemukan.' });
      return;
    }
    const now = new Date().toISOString();
    const msgId = `pm-${crypto.randomUUID().slice(0, 8)}`;
    db.prepare(
      `INSERT INTO partner_messages (id, proposal_id, sender_type, sender_name, message, attachment_file_id, attachment_file_name, created_at)
       VALUES (?, ?, 'mitra', ?, ?, ?, ?, ?)`
    ).run(
      msgId,
      row.id,
      `${row.contact_name} (${row.org_name})`,
      message,
      b.attachmentFileId ? String(b.attachmentFileId) : null,
      b.attachmentFileName ? String(b.attachmentFileName) : null,
      now
    );
    db.prepare('UPDATE partner_proposals SET updated_at = ? WHERE id = ?').run(now, row.id);
    res.status(201).json({ ok: true, id: msgId });
  });

  app.get('/api/public/partner/files/:fileId', (req: Request, res: Response) => {
    const code = String(req.query.code || '').trim().toUpperCase();
    const token = String(req.query.token || '').trim().toUpperCase();
    const fileId = String(req.params.fileId);
    if (!code || !token) {
      res.status(403).json({ error: 'Kode dan token diperlukan untuk mengakses berkas kemitraan.' });
      return;
    }
    const db = getDb();
    const row = db
      .prepare('SELECT id, attachment_file_id, mou_file_id, access_token_hash FROM partner_proposals WHERE UPPER(reference_code) = ? LIMIT 1')
      .get(code) as { id: string; attachment_file_id: string | null; mou_file_id: string | null; access_token_hash: string } | undefined;
    if (!row || row.access_token_hash !== sha256(token)) {
      res.status(403).json({ error: 'Token kemitraan tidak valid.' });
      return;
    }
    const msgFile = db
      .prepare('SELECT 1 FROM partner_messages WHERE proposal_id = ? AND attachment_file_id = ? LIMIT 1')
      .get(row.id, fileId);
    if (row.attachment_file_id !== fileId && row.mou_file_id !== fileId && !msgFile) {
      res.status(404).json({ error: 'Berkas tidak tertaut pada pengajuan kemitraan ini.' });
      return;
    }
    if (!streamStoredFile(res, db, fileId, req.query.download === '1')) {
      res.status(404).json({ error: 'Berkas fisik tidak ditemukan.' });
    }
  });

  app.get('/api/v47/partners', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!['super_admin', 'wakil_super_admin', 'sekretariat_nasional', 'pengurus_nasional', 'penanggung_jawab'].includes(user.role)) {
      res.status(403).json({ error: 'Akses ditolak.', code: 403 });
      return;
    }
    const db = getDb();
    const todayStr = new Date().toISOString().slice(0, 10);
    const soonStr = new Date(Date.now() + 30 * 86400_000).toISOString().slice(0, 10);
    const rows = db.prepare('SELECT * FROM partner_proposals ORDER BY created_at DESC LIMIT 150').all() as Record<string, unknown>[];
    res.json({
      partners: rows.map((r) => {
        const validUntil = r.valid_until ? String(r.valid_until) : null;
        const partnerStatus = String(r.partner_status || 'aktif');
        const isExpired = Boolean(partnerStatus === 'berakhir' || (validUntil && validUntil < todayStr));
        const isExpiringSoon = Boolean(!isExpired && validUntil && validUntil <= soonStr && partnerStatus === 'aktif');
        return {
          id: String(r.id),
          trackingCode: String(r.reference_code),
          organizationName: String(r.org_name),
          contactName: String(r.contact_name),
          contactEmail: String(r.contact_email),
          contactPhone: String(r.contact_phone || ''),
          partnershipType: String(r.sector),
          provinceCode: r.province_code ? String(r.province_code) : null,
          provinceName: r.province_code ? PROVINCE_BY_CODE.get(String(r.province_code))?.name ?? null : 'Nasional',
          title: String(r.title),
          summary: String(r.summary),
          proposedStartDate: r.valid_from ? String(r.valid_from) : null,
          validFrom: r.valid_from ? String(r.valid_from) : null,
          validUntil,
          partnerStatus,
          isExpired,
          isExpiringSoon,
          status: String(r.status),
          picName: r.assigned_pic_name ? String(r.assigned_pic_name) : null,
          decisionNote: String(r.collaboration_progress || ''),
          publicMilestoneNote: String(r.public_milestone_note || ''),
          monitoringNotes: String(r.monitoring_notes || ''),
          outcomeReport: String(r.outcome_report || ''),
          attachmentFileId: r.attachment_file_id ? String(r.attachment_file_id) : null,
          attachmentFileName: r.attachment_file_name ? String(r.attachment_file_name) : null,
          mouFileId: r.mou_file_id ? String(r.mou_file_id) : null,
          mouFileName: r.mou_file_name ? String(r.mou_file_name) : null,
          createdAt: String(r.created_at),
          updatedAt: String(r.updated_at),
        };
      }),
    });
  });

  app.get('/api/v47/partners/:id/messages', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!['super_admin', 'wakil_super_admin', 'sekretariat_nasional', 'pengurus_nasional', 'penanggung_jawab'].includes(user.role)) {
      res.status(403).json({ error: 'Akses ditolak.', code: 403 });
      return;
    }
    const db = getDb();
    const messages = db
      .prepare('SELECT * FROM partner_messages WHERE proposal_id = ? ORDER BY created_at ASC')
      .all(String(req.params.id)) as Record<string, unknown>[];
    res.json({
      messages: messages.map((m) => ({
        id: String(m.id),
        senderType: String(m.sender_type),
        senderName: String(m.sender_name),
        message: String(m.message),
        attachmentFileId: m.attachment_file_id ? String(m.attachment_file_id) : null,
        attachmentFileName: m.attachment_file_name ? String(m.attachment_file_name) : null,
        createdAt: String(m.created_at),
      })),
    });
  });

  app.post('/api/v47/partners/:id/messages', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!['super_admin', 'wakil_super_admin', 'sekretariat_nasional', 'pengurus_nasional'].includes(user.role)) {
      res.status(403).json({ error: 'Akses ditolak.', code: 403 });
      return;
    }
    const db = getDb();
    const id = String(req.params.id);
    const partner = db.prepare('SELECT * FROM partner_proposals WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!partner) {
      res.status(404).json({ error: 'Pengajuan kemitraan tidak ditemukan.' });
      return;
    }
    const message = String(req.body?.message || '').trim();
    if (message.length < 3) {
      res.status(422).json({ error: 'Pesan balasan minimal 3 karakter.' });
      return;
    }
    const now = new Date().toISOString();
    const msgId = `pm-${crypto.randomUUID().slice(0, 8)}`;
    db.prepare(
      `INSERT INTO partner_messages (id, proposal_id, sender_type, sender_name, message, created_at)
       VALUES (?, ?, 'sekretariat', ?, ?, ?)`
    ).run(msgId, id, `${user.fullName} (DPBI)`, message, now);
    db.prepare('UPDATE partner_proposals SET updated_at = ? WHERE id = ?').run(now, id);

    await sendTransactionalEmail(db, {
      templateCode: 'konfirmasi_kemitraan',
      toEmail: String(partner.contact_email),
      toName: String(partner.contact_name),
      referenceCode: String(partner.reference_code),
      namaProgram: String(partner.title),
      fallbackSubject: `[SATU DPBI] Pesan Kemitraan ${String(partner.reference_code)}`,
      fallbackBody: `Yth. ${String(partner.contact_name)},\n\nTim Kemitraan DPBI (${user.fullName}) mengirim pesan terkait usulan "${String(partner.title)}":\n\n${message}`,
    });

    writeAuditLog(db, user, 'SEND_PARTNER_MESSAGE', 'partner_proposals', id, 'berhasil');
    res.status(201).json({ ok: true, id: msgId });
  });

  app.post('/api/v47/partners/:id/upload-mou', requireAuth, mediaUpload.single('file'), (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!['super_admin', 'wakil_super_admin', 'sekretariat_nasional', 'pengurus_nasional'].includes(user.role)) {
      res.status(403).json({ error: 'Akses ditolak.', code: 403 });
      return;
    }
    const db = getDb();
    const id = String(req.params.id);
    const partner = db.prepare('SELECT id, reference_code FROM partner_proposals WHERE id = ?').get(id) as
      | { id: string; reference_code: string }
      | undefined;
    if (!partner) {
      res.status(404).json({ error: 'Pengajuan kemitraan tidak ditemukan.' });
      return;
    }
    if (!req.file) {
      res.status(422).json({ error: 'Pilih berkas MoU (PDF/DOCX).' });
      return;
    }
    try {
      const saved = persistUploadedFile(db, req.file, 'partner_mou', user.id, {
        maxBytes: 10 * 1024 * 1024,
        allowOfficeDocs: true,
      });
      db.prepare('UPDATE partner_proposals SET mou_file_id = ?, mou_file_name = ?, updated_at = ? WHERE id = ?').run(
        saved.fileId,
        saved.originalName,
        new Date().toISOString(),
        id
      );
      writeAuditLog(db, user, 'UPLOAD_PARTNER_MOU', 'partner_proposals', partner.reference_code, 'berhasil', saved.originalName);
      res.status(201).json({ ok: true, ...saved });
    } catch (err) {
      res.status(422).json({ error: err instanceof Error ? err.message : 'Gagal mengunggah berkas MoU.' });
    }
  });

  app.get('/api/v47/partners/:id/files/:fileId', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!['super_admin', 'wakil_super_admin', 'sekretariat_nasional', 'pengurus_nasional', 'penanggung_jawab'].includes(user.role)) {
      res.status(403).json({ error: 'Akses ditolak.', code: 403 });
      return;
    }
    const db = getDb();
    if (!streamStoredFile(res, db, String(req.params.fileId), req.query.download === '1')) {
      res.status(404).json({ error: 'Berkas kemitraan tidak ditemukan.' });
    }
  });

  app.patch('/api/v47/partners/:id', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!['super_admin', 'wakil_super_admin', 'sekretariat_nasional', 'pengurus_nasional'].includes(user.role)) {
      res.status(403).json({ error: 'Akses ditolak.', code: 403 });
      return;
    }
    const db = getDb();
    const id = String(req.params.id);
    const existing = db.prepare('SELECT * FROM partner_proposals WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Pengajuan kemitraan tidak ditemukan.' });
      return;
    }
    const b = req.body ?? {};
    const now = new Date().toISOString();
    const nextStatus =
      b.status && ['diajukan', 'ditinjau', 'perlu_revisi', 'diskusi_lanjutan', 'disetujui', 'ditolak'].includes(String(b.status))
        ? String(b.status)
        : null;
    const nextPartnerStatus =
      b.partnerStatus && ['aktif', 'nonaktif', 'berakhir'].includes(String(b.partnerStatus))
        ? String(b.partnerStatus)
        : null;
    db.prepare(
      `UPDATE partner_proposals SET
        status = COALESCE(?, status),
        partner_status = COALESCE(?, partner_status),
        valid_from = ?,
        valid_until = ?,
        collaboration_progress = COALESCE(?, collaboration_progress),
        public_milestone_note = COALESCE(?, public_milestone_note),
        assigned_pic_name = COALESCE(?, assigned_pic_name),
        monitoring_notes = COALESCE(?, monitoring_notes),
        outcome_report = COALESCE(?, outcome_report),
        updated_at = ?
       WHERE id = ?`
    ).run(
      nextStatus,
      nextPartnerStatus,
      b.validFrom === undefined ? (existing.valid_from as string | null) : b.validFrom ? String(b.validFrom) : null,
      b.validUntil === undefined ? (existing.valid_until as string | null) : b.validUntil ? String(b.validUntil) : null,
      b.decisionNote !== undefined ? String(b.decisionNote) : null,
      b.publicMilestoneNote !== undefined ? String(b.publicMilestoneNote) : null,
      b.picName !== undefined ? String(b.picName) : null,
      b.monitoringNotes !== undefined ? String(b.monitoringNotes) : null,
      b.outcomeReport !== undefined ? String(b.outcomeReport) : null,
      now,
      id
    );

    if (nextStatus && nextStatus !== String(existing.status)) {
      await sendTransactionalEmail(db, {
        templateCode: 'konfirmasi_kemitraan',
        toEmail: String(existing.contact_email),
        toName: String(existing.contact_name),
        referenceCode: String(existing.reference_code),
        namaProgram: String(existing.title),
        fallbackSubject: `[SATU DPBI] Pembaruan Status Kemitraan ${String(existing.reference_code)}: ${nextStatus.toUpperCase()}`,
        fallbackBody: `Yth. ${String(existing.contact_name)},\n\nStatus usulan kemitraan "${String(existing.title)}" (${String(existing.reference_code)}) telah diperbarui menjadi ${nextStatus.toUpperCase()}.\n\nCatatan: ${String(b.decisionNote || existing.collaboration_progress || '-')}`,
      });
    }

    writeAuditLog(db, user, 'UPDATE_PARTNER_PROPOSAL', 'partner_proposals', id, 'berhasil', `Status: ${nextStatus || nextPartnerStatus || 'updated'}`);
    res.json({ ok: true });
  });

  app.post('/api/v47/partners/:id/remind-expiry', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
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
    await sendTransactionalEmail(db, {
      templateCode: 'konfirmasi_kemitraan',
      toEmail: String(partner.contact_email),
      toName: String(partner.contact_name),
      referenceCode: String(partner.reference_code),
      namaProgram: String(partner.title),
      fallbackSubject: `[SATU DPBI] Pengingat Masa Berlaku Kemitraan ${String(partner.reference_code)}`,
      fallbackBody: `Yth. ${String(partner.contact_name)} (${String(partner.org_name)}),\n\nKami mengingatkan bahwa masa berlaku kerja sama "${String(partner.title)}" (${String(partner.reference_code)}) tercatat hingga tanggal ${validUntil}.\n\nSilakan menghubungi tim kemitraan DPBI melalui portal mitra untuk koordinasi pembaruan atau evaluasi akhir.`,
    });
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO partner_messages (id, proposal_id, sender_type, sender_name, message, created_at)
       VALUES (?, ?, 'sekretariat', ?, ?, ?)`
    ).run(`pm-${crypto.randomUUID().slice(0, 8)}`, id, `${user.fullName} (Pengingat Sistem)`, `Pengingat masa berlaku kemitraan hingga ${validUntil} telah dikirim via email resmi.`, now);
    writeAuditLog(db, user, 'REMIND_PARTNER_EXPIRY', 'partner_proposals', id, 'berhasil', `validUntil=${validUntil}`);
    res.json({ ok: true });
  });

  // ==================== 10. ALUMNI RETENTION & CONSENT ====================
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
    writeAuditLog(db, user, 'UPDATE_PUBLIC_CONSENT', 'personnel', user.personnelId || user.id, 'berhasil', `consent=${granted}`);
    res.json({ ok: true, publicConsentGranted: granted });
  });

  // ==================== 11. BLOG CMS, CURATED GALLERY, TICKET-TO-FAQ & PROGRAM ENRICHMENT ====================
  const serializeBlogPost = (p: Record<string, unknown>, currentUser?: { id: string; role: string; provinceCode?: string | null }) => {
    const stage = String(p.approval_stage || 'selesai');
    const authorId = String(p.author_id || '');
    const korwilDone = Boolean(p.korwil_approved_by);
    const superDone = Boolean(p.super_admin_approved_by);
    const sekDone = Boolean(p.sekretariat_approved_by);
    let canCurrentUserDecide = false;
    if (currentUser && authorId !== currentUser.id && String(p.status) === 'ditinjau') {
      if (stage === 'menunggu_korwil') {
        canCurrentUserDecide =
          (currentUser.role === 'koordinator_wilayah' && (!p.province_code || currentUser.provinceCode === String(p.province_code))) ||
          ['super_admin', 'wakil_super_admin'].includes(currentUser.role);
      } else if (stage === 'menunggu_nasional') {
        canCurrentUserDecide =
          (['super_admin', 'wakil_super_admin'].includes(currentUser.role) && !superDone) ||
          (currentUser.role === 'sekretariat_nasional' && !sekDone);
      }
    }
    return {
      ...p,
      tags: parseJsonSafe<string[]>(p.tags_json, []),
      supportingGallery: parseJsonSafe<{ url: string; caption?: string }[]>(p.supporting_gallery_json, []),
      approvalStage: stage,
      proposerRole: String(p.proposer_role || 'sekretariat_nasional'),
      korwilApproved: korwilDone,
      superAdminApproved: superDone,
      sekretariatApproved: sekDone,
      canCurrentUserDecide,
      provinceName: p.province_code ? PROVINCE_BY_CODE.get(String(p.province_code))?.name ?? null : 'Nasional',
    };
  };

  app.get('/api/public/blog', (_req, res: Response) => {
    const db = getDb();
    promoteDueBlogPosts(db);
    const rows = db
      .prepare(
        `SELECT id, slug, title, category, excerpt, thumbnail_url, seo_title, seo_description, focus_keyword, og_image_url,
                event_location, event_date, photo_caption, photo_source, source_references, supporting_gallery_json,
                tags_json, author_name, published_at, province_code
         FROM blog_posts
         WHERE status = 'diterbitkan'
         ORDER BY published_at DESC, created_at DESC LIMIT 60`
      )
      .all() as Record<string, unknown>[];
    res.json({
      posts: rows.map((p) => ({
        ...p,
        tags: parseJsonSafe<string[]>(p.tags_json, []),
        supportingGallery: parseJsonSafe<{ url: string; caption?: string }[]>(p.supporting_gallery_json, []),
        provinceName: p.province_code ? PROVINCE_BY_CODE.get(String(p.province_code))?.name ?? null : 'Nasional',
      })),
    });
  });

  app.get('/api/public/blog/:slug', (req, res: Response) => {
    const db = getDb();
    promoteDueBlogPosts(db);
    const reqSlug = String(req.params.slug || '').trim();
    let post = db
      .prepare("SELECT * FROM blog_posts WHERE slug = ? AND status = 'diterbitkan' LIMIT 1")
      .get(reqSlug) as Record<string, unknown> | undefined;
    let redirectToSlug: string | null = null;
    if (!post) {
      const redir = db
        .prepare('SELECT new_slug FROM blog_slug_redirects WHERE old_slug = ? LIMIT 1')
        .get(reqSlug) as { new_slug: string } | undefined;
      if (redir) {
        const target = db
          .prepare("SELECT * FROM blog_posts WHERE slug = ? AND status = 'diterbitkan' LIMIT 1")
          .get(redir.new_slug) as Record<string, unknown> | undefined;
        if (target) {
          post = target;
          redirectToSlug = redir.new_slug;
        }
      }
    }
    if (!post) {
      res.status(404).json({ error: 'Artikel berita tidak ditemukan.' });
      return;
    }
    const related = db
      .prepare(
        `SELECT id, slug, title, category, excerpt, thumbnail_url, author_name, published_at, province_code
         FROM blog_posts WHERE status = 'diterbitkan' AND id != ?
         ORDER BY CASE WHEN category = ? THEN 0 ELSE 1 END, published_at DESC LIMIT 3`
      )
      .all(String(post.id), String(post.category || '')) as Record<string, unknown>[];
    res.json({
      redirectToSlug,
      post: {
        ...post,
        tags: parseJsonSafe<string[]>(post.tags_json, []),
        supportingGallery: parseJsonSafe<{ url: string; caption?: string }[]>(post.supporting_gallery_json, []),
        provinceName: post.province_code ? PROVINCE_BY_CODE.get(String(post.province_code))?.name ?? null : 'Nasional',
      },
      related,
    });
  });

  app.get('/api/v47/blog', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    promoteDueBlogPosts(db);
    let rows: Record<string, unknown>[] = [];
    if (['super_admin', 'wakil_super_admin', 'sekretariat_nasional', 'pengurus_nasional'].includes(user.role)) {
      rows = db.prepare('SELECT * FROM blog_posts ORDER BY created_at DESC LIMIT 160').all() as Record<string, unknown>[];
    } else if (user.role === 'koordinator_wilayah') {
      rows = db
        .prepare('SELECT * FROM blog_posts WHERE author_id = ? OR (province_code IS NOT NULL AND province_code = ?) ORDER BY created_at DESC LIMIT 120')
        .all(user.id, user.provinceCode || '') as Record<string, unknown>[];
    } else {
      rows = db
        .prepare('SELECT * FROM blog_posts WHERE author_id = ? ORDER BY created_at DESC LIMIT 120')
        .all(user.id) as Record<string, unknown>[];
    }
    res.json({
      posts: rows.map((p) => serializeBlogPost(p, user)),
    });
  });

  app.post('/api/v47/blog', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!['super_admin', 'wakil_super_admin', 'sekretariat_nasional', 'pengurus_nasional', 'koordinator_wilayah', 'duta'].includes(user.role)) {
      res.status(403).json({ error: 'Tidak memiliki izin membuat atau mengajukan artikel berita.', code: 403 });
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
    const baseSlug = toSlug(String(b.slug || title), 'berita');
    const existingSlug = db.prepare('SELECT id FROM blog_posts WHERE slug = ? LIMIT 1').get(baseSlug);
    const slug = existingSlug ? `${baseSlug}-${crypto.randomBytes(2).toString('hex')}` : baseSlug;

    const isDutaOrKorwil = user.role === 'duta' || user.role === 'koordinator_wilayah';
    const requestedStatus = ['draft', 'ditinjau', 'terjadwal', 'diterbitkan', 'arsip'].includes(String(b.status))
      ? String(b.status)
      : isDutaOrKorwil
      ? 'ditinjau'
      : 'diterbitkan';

    if (isDutaOrKorwil && ['diterbitkan', 'terjadwal'].includes(requestedStatus)) {
      res.status(403).json({ error: 'Duta dan Koordinator Wilayah harus mengajukan artikel melalui alur tinjauan berjenjang sebelum tayang.', code: 403 });
      return;
    }

    const status = requestedStatus;
    let approvalStage = 'selesai';
    if (status === 'draft') {
      approvalStage = 'draft';
    } else if (status === 'ditinjau') {
      approvalStage = user.role === 'duta' ? 'menunggu_korwil' : 'menunggu_nasional';
    }

    const scheduledAt = status === 'terjadwal' && b.scheduledPublishAt ? String(b.scheduledPublishAt) : null;
    if (status === 'terjadwal' && !scheduledAt) {
      res.status(422).json({ error: 'Tanggal jadwal tayang wajib diisi untuk status Terjadwal.' });
      return;
    }
    const tags = Array.isArray(b.tags)
      ? b.tags.map((t: unknown) => String(t || '').trim()).filter(Boolean)
      : String(b.tags || '')
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean);
    const supportingGallery = Array.isArray(b.supportingGallery)
      ? b.supportingGallery.filter((g: unknown) => Boolean(g && typeof g === 'object' && (g as { url?: string }).url)).slice(0, 12)
      : [];
    const provinceCode = normalizeProvinceInput(String(b.provinceCode || user.provinceCode || '')) || (user.provinceCode || null);
    const now = new Date().toISOString();

    db.prepare(
      `INSERT INTO blog_posts (
        id, slug, title, category, excerpt, body_markdown, thumbnail_url, seo_title, seo_description, tags_json,
        focus_keyword, event_location, event_date, photo_caption, photo_source, source_references, supporting_gallery_json, og_image_url,
        author_id, author_name, proposer_role, approval_stage, status, scheduled_publish_at, published_at, province_code, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      slug,
      title,
      String(b.category || 'Berita Organisasi'),
      String(b.excerpt || body.slice(0, 180)),
      body,
      String(b.coverImageUrl || b.thumbnailUrl || ''),
      String(b.seoTitle || title),
      String(b.seoDescription || b.excerpt || body.slice(0, 150)),
      JSON.stringify(tags),
      String(b.focusKeyword || ''),
      String(b.eventLocation || ''),
      String(b.eventDate || ''),
      String(b.photoCaption || ''),
      String(b.photoSource || ''),
      String(b.sourceReferences || ''),
      JSON.stringify(supportingGallery),
      String(b.ogImageUrl || b.coverImageUrl || b.thumbnailUrl || ''),
      user.id,
      user.fullName,
      user.role,
      approvalStage,
      status,
      scheduledAt,
      status === 'diterbitkan' ? now : null,
      provinceCode,
      now,
      now
    );

    db.prepare(
      `INSERT INTO blog_post_history (id, post_id, action, status_after, actor_user_id, actor_name, note, created_at)
       VALUES (?, ?, 'dibuat', ?, ?, ?, ?, ?)`
    ).run(crypto.randomUUID(), id, status, user.id, user.fullName, title, now);

    db.prepare(
      `INSERT INTO blog_approval_history (id, post_id, stage, decision, actor_user_id, actor_name, actor_role, note, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      crypto.randomUUID(),
      id,
      approvalStage,
      status === 'draft' ? 'simpan_draf' : 'ajukan',
      user.id,
      user.fullName,
      user.role,
      `Artikel "${title}" (${status})`,
      now
    );

    if (approvalStage === 'menunggu_korwil') {
      const korwils = provinceCode
        ? (db.prepare("SELECT id FROM users WHERE role = 'koordinator_wilayah' AND province_code = ? AND account_status = 'aktif'").all(provinceCode) as { id: string }[])
        : [];
      const targets = korwils.length > 0
        ? korwils
        : (db.prepare("SELECT id FROM users WHERE role IN ('super_admin', 'sekretariat_nasional') AND account_status = 'aktif'").all() as { id: string }[]);
      for (const t of targets) {
        createNotificationIdempotent(db, {
          userId: t.id,
          title: 'Artikel Duta Menunggu Tinjauan Korwil',
          message: `${user.fullName} mengajukan artikel "${title}" untuk verifikasi wilayah.`,
          category: 'approval',
          targetPath: '/persetujuan',
          eventKey: `blog-submit:${id}:${t.id}`,
        });
      }
    } else if (approvalStage === 'menunggu_nasional') {
      const nats = db
        .prepare("SELECT id FROM users WHERE role IN ('super_admin', 'wakil_super_admin', 'sekretariat_nasional') AND account_status = 'aktif'")
        .all() as { id: string }[];
      for (const t of nats) {
        createNotificationIdempotent(db, {
          userId: t.id,
          title: 'Artikel Menunggu Persetujuan Nasional',
          message: `${user.fullName} mengajukan artikel "${title}" ke tahap persetujuan nasional.`,
          category: 'approval',
          targetPath: '/persetujuan',
          eventKey: `blog-nat:${id}:${t.id}`,
        });
      }
    }

    writeAuditLog(db, user, 'CREATE_BLOG_POST', 'blog_posts', slug, 'berhasil', `${status}:${approvalStage}`);
    res.status(201).json({ ok: true, id, slug, status, approvalStage });
  });

  app.patch('/api/v47/blog/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    const db = getDb();
    const id = String(req.params.id);
    const existing = db.prepare('SELECT * FROM blog_posts WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Artikel berita tidak ditemukan.' });
      return;
    }
    const isNational = ['super_admin', 'wakil_super_admin', 'sekretariat_nasional', 'pengurus_nasional'].includes(user.role);
    const isOwnEditable = existing.author_id === user.id && ['draft', 'revisi', 'ditinjau'].includes(String(existing.status));
    if (!isNational && !isOwnEditable) {
      res.status(403).json({ error: 'Tidak memiliki izin memperbarui artikel berita ini.', code: 403 });
      return;
    }
    const b = req.body ?? {};
    const status = b.status && ['draft', 'ditinjau', 'revisi', 'terjadwal', 'diterbitkan', 'arsip'].includes(String(b.status))
      ? String(b.status)
      : String(existing.status);

    if (!isNational && ['diterbitkan', 'terjadwal'].includes(status)) {
      res.status(403).json({ error: 'Penulis daerah tidak dapat menerbitkan artikel secara langsung.', code: 403 });
      return;
    }
    const scheduledAt =
      status === 'terjadwal'
        ? String(b.scheduledPublishAt || existing.scheduled_publish_at || '')
        : null;
    if (status === 'terjadwal' && !scheduledAt) {
      res.status(422).json({ error: 'Tanggal jadwal tayang wajib diisi untuk status Terjadwal.' });
      return;
    }
    const nextSlug = b.slug ? toSlug(String(b.slug), 'berita') : String(existing.slug);
    const conflict = db.prepare('SELECT id FROM blog_posts WHERE slug = ? AND id != ? LIMIT 1').get(nextSlug, id);
    if (conflict) {
      res.status(422).json({ error: 'Slug URL artikel sudah digunakan artikel lain.' });
      return;
    }
    const tags =
      b.tags !== undefined
        ? Array.isArray(b.tags)
          ? b.tags.map((t: unknown) => String(t || '').trim()).filter(Boolean)
          : String(b.tags || '')
              .split(',')
              .map((t) => t.trim())
              .filter(Boolean)
        : null;
    const supportingGalleryJson =
      b.supportingGallery !== undefined
        ? JSON.stringify(
            Array.isArray(b.supportingGallery)
              ? b.supportingGallery.filter((g: unknown) => Boolean(g && typeof g === 'object' && (g as { url?: string }).url)).slice(0, 12)
              : []
          )
        : null;
    const now = new Date().toISOString();
    const nextPublishedAt =
      status === 'diterbitkan' ? (existing.published_at ? String(existing.published_at) : now) : (existing.published_at as string | null);

    let nextApprovalStage = String(existing.approval_stage || 'selesai');
    if (status === 'draft') nextApprovalStage = 'draft';
    else if (status === 'ditinjau' && ['draft', 'revisi'].includes(String(existing.status))) {
      nextApprovalStage = user.role === 'duta' ? 'menunggu_korwil' : 'menunggu_nasional';
    } else if (status === 'diterbitkan') {
      nextApprovalStage = 'selesai';
    }

    if (nextSlug !== String(existing.slug)) {
      db.prepare(
        `INSERT OR REPLACE INTO blog_slug_redirects (old_slug, new_slug, post_id, created_at) VALUES (?, ?, ?, ?)`
      ).run(String(existing.slug), nextSlug, id, now);
    }

    db.prepare(
      `UPDATE blog_posts SET
        slug = ?,
        title = COALESCE(?, title),
        category = COALESCE(?, category),
        excerpt = COALESCE(?, excerpt),
        body_markdown = COALESCE(?, body_markdown),
        thumbnail_url = COALESCE(?, thumbnail_url),
        seo_title = COALESCE(?, seo_title),
        seo_description = COALESCE(?, seo_description),
        tags_json = COALESCE(?, tags_json),
        focus_keyword = COALESCE(?, focus_keyword),
        event_location = COALESCE(?, event_location),
        event_date = COALESCE(?, event_date),
        photo_caption = COALESCE(?, photo_caption),
        photo_source = COALESCE(?, photo_source),
        source_references = COALESCE(?, source_references),
        supporting_gallery_json = COALESCE(?, supporting_gallery_json),
        og_image_url = COALESCE(?, og_image_url),
        approval_stage = ?,
        status = ?,
        scheduled_publish_at = ?,
        published_at = ?,
        province_code = ?,
        updated_at = ?
       WHERE id = ?`
    ).run(
      nextSlug,
      b.title !== undefined ? String(b.title).trim() : null,
      b.category !== undefined ? String(b.category) : null,
      b.excerpt !== undefined ? String(b.excerpt) : null,
      b.bodyMarkdown !== undefined ? String(b.bodyMarkdown).trim() : null,
      b.coverImageUrl !== undefined ? String(b.coverImageUrl) : b.thumbnailUrl !== undefined ? String(b.thumbnailUrl) : null,
      b.seoTitle !== undefined ? String(b.seoTitle) : null,
      b.seoDescription !== undefined ? String(b.seoDescription) : null,
      tags ? JSON.stringify(tags) : null,
      b.focusKeyword !== undefined ? String(b.focusKeyword) : null,
      b.eventLocation !== undefined ? String(b.eventLocation) : null,
      b.eventDate !== undefined ? String(b.eventDate) : null,
      b.photoCaption !== undefined ? String(b.photoCaption) : null,
      b.photoSource !== undefined ? String(b.photoSource) : null,
      b.sourceReferences !== undefined ? String(b.sourceReferences) : null,
      supportingGalleryJson,
      b.ogImageUrl !== undefined ? String(b.ogImageUrl) : null,
      nextApprovalStage,
      status,
      scheduledAt,
      nextPublishedAt,
      b.provinceCode === undefined ? (existing.province_code as string | null) : b.provinceCode ? String(b.provinceCode) : null,
      now,
      id
    );
    db.prepare(
      `INSERT INTO blog_post_history (id, post_id, action, status_after, actor_user_id, actor_name, note, created_at)
       VALUES (?, ?, 'diperbarui', ?, ?, ?, ?, ?)`
    ).run(crypto.randomUUID(), id, status, user.id, user.fullName, String(b.title || existing.title), now);
    writeAuditLog(db, user, 'UPDATE_BLOG_POST', 'blog_posts', id, 'berhasil', `${status}:${nextSlug}`);
    res.json({ ok: true, status, slug: nextSlug, approvalStage: nextApprovalStage });
  });

  app.post('/api/v47/blog/:id/decide', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!['koordinator_wilayah', 'super_admin', 'wakil_super_admin', 'sekretariat_nasional'].includes(user.role)) {
      res.status(403).json({ error: 'Tidak memiliki kewenangan menyetujui atau meninjau artikel.', code: 403 });
      return;
    }
    const db = getDb();
    const id = String(req.params.id);
    const existing = db.prepare('SELECT * FROM blog_posts WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Artikel berita tidak ditemukan.' });
      return;
    }
    if (String(existing.author_id || '') === user.id) {
      res.status(403).json({ error: 'Anti-self-approval: Penulis tidak dapat menyetujui artikel yang ditulisnya sendiri.', code: 403 });
      return;
    }
    const b = req.body ?? {};
    const decision = ['approve', 'revisi', 'reject'].includes(String(b.decision)) ? String(b.decision) : 'approve';
    const note = String(b.note || '').trim();
    if ((decision === 'revisi' || decision === 'reject') && note.length < 5) {
      res.status(422).json({ error: 'Catatan revisi atau alasan penolakan minimal 5 karakter.' });
      return;
    }
    const stage = String(existing.approval_stage || 'menunggu_nasional');
    const now = new Date().toISOString();

    if (decision === 'revisi' || decision === 'reject') {
      const nextStatus = decision === 'revisi' ? 'revisi' : 'arsip';
      const nextStage = decision === 'revisi' ? 'revisi' : 'ditolak';
      db.prepare(
        `UPDATE blog_posts SET status = ?, approval_stage = ?, revision_note = ?, super_admin_approved_by = NULL, super_admin_approved_at = NULL, sekretariat_approved_by = NULL, sekretariat_approved_at = NULL, updated_at = ? WHERE id = ?`
      ).run(nextStatus, nextStage, note, now, id);
      db.prepare(
        `INSERT INTO blog_approval_history (id, post_id, stage, decision, actor_user_id, actor_name, actor_role, note, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(crypto.randomUUID(), id, stage, decision, user.id, user.fullName, user.role, note, now);
      db.prepare(
        `INSERT INTO blog_post_history (id, post_id, action, status_after, actor_user_id, actor_name, note, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(crypto.randomUUID(), id, decision, nextStatus, user.id, user.fullName, note, now);
      if (existing.author_id) {
        createNotificationIdempotent(db, {
          userId: String(existing.author_id),
          title: decision === 'revisi' ? 'Artikel Memerlukan Perbaikan' : 'Artikel Ditolak / Diarsipkan',
          message: `Artikel "${String(existing.title)}": ${note}`,
          category: 'approval',
          targetPath: '/studio-konten',
          eventKey: `blog-dec:${id}:${decision}:${now.slice(0, 16)}`,
        });
      }
      writeAuditLog(db, user, 'DECIDE_BLOG_POST', 'blog_posts', id, 'berhasil', `${decision}:${note}`);
      res.json({ ok: true, status: nextStatus, approvalStage: nextStage });
      return;
    }

    // decision === 'approve'
    if (stage === 'menunggu_korwil') {
      const hasProvinceKorwil = existing.province_code
        ? db.prepare("SELECT 1 FROM users WHERE role = 'koordinator_wilayah' AND province_code = ? AND account_status = 'aktif' LIMIT 1").get(String(existing.province_code))
        : null;
      if (user.role === 'koordinator_wilayah') {
        if (existing.province_code && user.provinceCode !== String(existing.province_code)) {
          res.status(403).json({ error: 'Koordinator Wilayah hanya dapat meninjau artikel dari provinsinya sendiri.', code: 403 });
          return;
        }
      } else if (hasProvinceKorwil && !['super_admin', 'wakil_super_admin'].includes(user.role)) {
        res.status(403).json({ error: 'Artikel Duta menunggu verifikasi Koordinator Wilayah provinsi terkait terlebih dahulu.', code: 403 });
        return;
      }

      db.prepare(
        `UPDATE blog_posts SET approval_stage = 'menunggu_nasional', status = 'ditinjau', korwil_approved_by = ?, korwil_approved_at = ?, revision_note = COALESCE(?, revision_note), updated_at = ? WHERE id = ?`
      ).run(user.id, now, note || null, now, id);
      db.prepare(
        `INSERT INTO blog_approval_history (id, post_id, stage, decision, actor_user_id, actor_name, actor_role, note, created_at)
         VALUES (?, ?, 'menunggu_korwil', 'approve', ?, ?, ?, ?, ?)`
      ).run(crypto.randomUUID(), id, user.id, user.fullName, user.role, note || 'Disetujui Koordinator Wilayah menuju tahap Nasional.', now);
      db.prepare(
        `INSERT INTO blog_post_history (id, post_id, action, status_after, actor_user_id, actor_name, note, created_at)
         VALUES (?, ?, 'disetujui_korwil', 'ditinjau', ?, ?, ?, ?)`
      ).run(crypto.randomUUID(), id, user.id, user.fullName, note || 'Lolos tinjauan wilayah', now);

      const nats = db
        .prepare("SELECT id FROM users WHERE role IN ('super_admin', 'wakil_super_admin', 'sekretariat_nasional') AND account_status = 'aktif'")
        .all() as { id: string }[];
      for (const t of nats) {
        createNotificationIdempotent(db, {
          userId: t.id,
          title: 'Artikel Lolos Korwil Menunggu Persetujuan Nasional',
          message: `Artikel "${String(existing.title)}" telah disetujui ${user.fullName} dan menunggu pengesahan Super Admin & Sekretariat Nasional.`,
          category: 'approval',
          targetPath: '/persetujuan',
          eventKey: `blog-nat:${id}:${t.id}`,
        });
      }
      writeAuditLog(db, user, 'APPROVE_BLOG_KORWIL', 'blog_posts', id, 'berhasil', 'menunggu_nasional');
      res.json({ ok: true, status: 'ditinjau', approvalStage: 'menunggu_nasional' });
      return;
    }

    if (stage !== 'menunggu_nasional') {
      res.status(422).json({ error: `Artikel berada pada tahap "${stage}" dan tidak berada pada antrean persetujuan.` });
      return;
    }
    if (!['super_admin', 'wakil_super_admin', 'sekretariat_nasional'].includes(user.role)) {
      res.status(403).json({ error: 'Tahap nasional memerlukan persetujuan Super Admin dan Sekretariat Nasional.', code: 403 });
      return;
    }

    const nextSuperBy = ['super_admin', 'wakil_super_admin'].includes(user.role)
      ? user.id
      : (existing.super_admin_approved_by as string | null);
    const nextSuperAt = ['super_admin', 'wakil_super_admin'].includes(user.role)
      ? now
      : (existing.super_admin_approved_at as string | null);
    const nextSekBy = user.role === 'sekretariat_nasional'
      ? user.id
      : (existing.sekretariat_approved_by as string | null);
    const nextSekAt = user.role === 'sekretariat_nasional'
      ? now
      : (existing.sekretariat_approved_at as string | null);

    const bothSignedOff = Boolean(nextSuperBy && nextSekBy);
    const scheduledAt = b.scheduledPublishAt ? String(b.scheduledPublishAt) : (existing.scheduled_publish_at as string | null);
    const finalStatus = bothSignedOff ? (scheduledAt ? 'terjadwal' : 'diterbitkan') : 'ditinjau';
    const finalStage = bothSignedOff ? 'selesai' : 'menunggu_nasional';

    db.prepare(
      `UPDATE blog_posts SET
        super_admin_approved_by = ?,
        super_admin_approved_at = ?,
        sekretariat_approved_by = ?,
        sekretariat_approved_at = ?,
        approval_stage = ?,
        status = ?,
        scheduled_publish_at = ?,
        published_at = CASE WHEN ? = 'diterbitkan' THEN COALESCE(published_at, ?) ELSE published_at END,
        updated_at = ?
       WHERE id = ?`
    ).run(nextSuperBy, nextSuperAt, nextSekBy, nextSekAt, finalStage, finalStatus, scheduledAt || null, finalStatus, now, now, id);

    db.prepare(
      `INSERT INTO blog_approval_history (id, post_id, stage, decision, actor_user_id, actor_name, actor_role, note, created_at)
       VALUES (?, ?, 'menunggu_nasional', 'approve', ?, ?, ?, ?, ?)`
    ).run(
      crypto.randomUUID(),
      id,
      user.id,
      user.fullName,
      user.role,
      note || (bothSignedOff ? 'Pengesahan lengkap Super Admin & Sekretariat Nasional.' : 'Persetujuan parsial tercatat, menunggu tanda tangan pihak kedua.'),
      now
    );
    db.prepare(
      `INSERT INTO blog_post_history (id, post_id, action, status_after, actor_user_id, actor_name, note, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(crypto.randomUUID(), id, bothSignedOff ? 'disetujui_nasional' : 'persetujuan_parsial', finalStatus, user.id, user.fullName, note || finalStage, now);

    if (bothSignedOff) {
      if (existing.author_id) {
        createNotificationIdempotent(db, {
          userId: String(existing.author_id),
          title: 'Artikel Berita Resmi Diterbitkan',
          message: `Artikel "${String(existing.title)}" telah disetujui penuh oleh Super Admin dan Sekretariat Nasional.`,
          category: 'approval',
          targetPath: '/studio-konten',
          eventKey: `blog-pub:${id}:${now.slice(0, 16)}`,
        });
      }
      writeAuditLog(db, user, 'PUBLISH_APPROVED_BLOG_POST', 'blog_posts', id, 'berhasil', finalStatus);
      res.json({ ok: true, status: finalStatus, approvalStage: finalStage, superAdminApproved: true, sekretariatApproved: true });
      return;
    }

    const pendingRoles = !nextSuperBy ? "('super_admin', 'wakil_super_admin')" : "('sekretariat_nasional')";
    const pendingUsers = db.prepare(`SELECT id FROM users WHERE role IN ${pendingRoles} AND account_status = 'aktif'`).all() as { id: string }[];
    for (const u of pendingUsers) {
      createNotificationIdempotent(db, {
        userId: u.id,
        title: 'Artikel Menunggu Pengesahan Pihak Kedua',
        message: `Artikel "${String(existing.title)}" sudah disetujui ${user.fullName} (${ROLE_LABELS[user.role as RoleCode] || user.role}) dan menunggu tanda tangan Anda.`,
        category: 'approval',
        targetPath: '/persetujuan',
        eventKey: `blog-2nd:${id}:${u.id}`,
      });
    }
    writeAuditLog(db, user, 'PARTIAL_APPROVE_BLOG_POST', 'blog_posts', id, 'berhasil', `super=${Boolean(nextSuperBy)} sek=${Boolean(nextSekBy)}`);
    res.json({
      ok: true,
      status: 'ditinjau',
      approvalStage: 'menunggu_nasional',
      superAdminApproved: Boolean(nextSuperBy),
      sekretariatApproved: Boolean(nextSekBy),
      awaitingPartnerRole: !nextSuperBy ? 'Super Admin' : 'Sekretariat Nasional',
    });
  });

  app.delete('/api/v47/blog/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    const db = getDb();
    const id = String(req.params.id);
    const existing = db.prepare('SELECT id, title, author_id, status FROM blog_posts WHERE id = ?').get(id) as
      | { id: string; title: string; author_id: string | null; status: string }
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Artikel berita tidak ditemukan.' });
      return;
    }
    const isNational = ['super_admin', 'wakil_super_admin', 'sekretariat_nasional', 'pengurus_nasional'].includes(user.role);
    const isOwnDraft = existing.author_id === user.id && ['draft', 'revisi'].includes(existing.status);
    if (!isNational && !isOwnDraft) {
      res.status(403).json({ error: 'Tidak memiliki izin menghapus artikel berita.', code: 403 });
      return;
    }
    db.prepare('DELETE FROM blog_approval_history WHERE post_id = ?').run(id);
    db.prepare('DELETE FROM blog_slug_redirects WHERE post_id = ?').run(id);
    db.prepare('DELETE FROM blog_post_history WHERE post_id = ?').run(id);
    db.prepare('DELETE FROM blog_posts WHERE id = ?').run(id);
    writeAuditLog(db, user, 'DELETE_BLOG_POST', 'blog_posts', id, 'berhasil', existing.title);
    res.json({ ok: true });
  });

  app.get('/api/v47/blog/:id/history', requireAuth, (_req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const id = String(_req.params.id);
    const history = db
      .prepare('SELECT * FROM blog_post_history WHERE post_id = ? ORDER BY created_at DESC LIMIT 40')
      .all(id);
    const approvalHistory = db
      .prepare('SELECT * FROM blog_approval_history WHERE post_id = ? ORDER BY created_at DESC LIMIT 40')
      .all(id);
    res.json({ history, approvalHistory });
  });

  app.get('/api/public/gallery', (_req, res: Response) => {
    const db = getDb();
    const rows = db
      .prepare(
        `SELECT id, title, caption, album_name, alt_text, sort_order, program_slug, province_code, image_url,
                media_type, location, activity_date, photo_credit, usage_rights, created_at
         FROM curated_gallery
         WHERE is_public = 1 AND moderation_status = 'disetujui' AND pii_screened = 1
         ORDER BY sort_order ASC, created_at DESC LIMIT 120`
      )
      .all() as Record<string, unknown>[];
    const items = rows.map((r) => ({
      ...r,
      media_type: String(r.media_type || 'image'),
      location: String(r.location || ''),
      activity_date: String(r.activity_date || ''),
      album_name: String(r.album_name || 'Galeri Nusantara'),
      alt_text: String(r.alt_text || r.title || ''),
      provinceName: r.province_code ? PROVINCE_BY_CODE.get(String(r.province_code))?.name ?? null : 'Nasional',
    }));
    const albums = Array.from(new Set(items.map((i) => i.album_name))).sort();
    res.json({ items, albums });
  });

  app.get('/api/v47/gallery', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const rows = (user.role === 'koordinator_wilayah' && user.provinceCode
      ? db.prepare('SELECT * FROM curated_gallery WHERE province_code = ? OR uploaded_by_id = ? ORDER BY sort_order ASC, created_at DESC LIMIT 160').all(user.provinceCode, user.id)
      : db.prepare('SELECT * FROM curated_gallery ORDER BY sort_order ASC, created_at DESC LIMIT 160').all()) as Record<string, unknown>[];
    res.json({
      items: rows.map((r) => ({
        ...r,
        media_type: String(r.media_type || 'image'),
        location: String(r.location || ''),
        activity_date: String(r.activity_date || ''),
        provinceName: r.province_code ? PROVINCE_BY_CODE.get(String(r.province_code))?.name ?? null : 'Nasional',
      })),
    });
  });

  app.post('/api/v47/gallery', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!['super_admin', 'wakil_super_admin', 'sekretariat_nasional', 'pengurus_nasional', 'koordinator_wilayah'].includes(user.role)) {
      res.status(403).json({ error: 'Akses ditolak.', code: 403 });
      return;
    }
    const db = getDb();
    const b = req.body ?? {};
    const listInput = Array.isArray(b.items) ? b.items : [b];
    const now = new Date().toISOString();
    const isAdmin = ['super_admin', 'wakil_super_admin', 'sekretariat_nasional'].includes(user.role);
    const createdIds: string[] = [];

    for (const entry of listInput) {
      const title = String(entry?.title || '').trim();
      const imageUrl = String(entry?.imageUrl || '').trim();
      if (!title || !imageUrl) {
        if (listInput.length === 1) {
          res.status(422).json({ error: 'Judul dan URL/path foto atau video terkurasi wajib diisi.' });
          return;
        }
        continue;
      }
      const id = `gal-${crypto.randomUUID().slice(0, 8)}`;
      const piiScreened = entry.piiScreened !== false ? 1 : 0;
      const mediaType = entry.mediaType === 'video' ? 'video' : 'image';
      const modStatus = isAdmin && piiScreened ? 'disetujui' : 'menunggu';
      db.prepare(
        `INSERT INTO curated_gallery (
          id, title, caption, album_name, alt_text, sort_order, program_slug, province_code, image_url,
          media_type, location, activity_date, photo_credit, usage_rights, pii_screened, moderation_status, is_public, uploaded_by_id, uploaded_by_name, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        id,
        title,
        String(entry.caption || ''),
        String(entry.albumName || 'Galeri Nusantara'),
        String(entry.altText || title),
        Number(entry.sortOrder ?? 10),
        entry.programSlug ? String(entry.programSlug) : null,
        entry.provinceCode ? String(entry.provinceCode) : user.provinceCode || null,
        imageUrl,
        mediaType,
        String(entry.location || ''),
        String(entry.activityDate || ''),
        String(entry.photoCredit || user.fullName),
        String(entry.usageRights || 'Hak Publikasi Internal & Publik DPBI'),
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
      ).run(crypto.randomUUID(), id, modStatus, user.id, user.fullName, `${mediaType === 'video' ? 'Video' : 'Foto'}: ${title}`, now);
      createdIds.push(id);
    }

    if (createdIds.length === 0) {
      res.status(422).json({ error: 'Tidak ada item galeri valid yang dikirim.' });
      return;
    }
    writeAuditLog(db, user, 'CREATE_GALLERY_ITEM', 'curated_gallery', createdIds[0], 'berhasil', `${createdIds.length} item`);
    res.status(201).json({ ok: true, id: createdIds[0], ids: createdIds });
  });

  app.post('/api/v47/gallery/bulk', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!['super_admin', 'wakil_super_admin', 'sekretariat_nasional', 'pengurus_nasional'].includes(user.role)) {
      res.status(403).json({ error: 'Aksi massal galeri hanya untuk pengelola nasional.', code: 403 });
      return;
    }
    const b = req.body ?? {};
    const ids = Array.isArray(b.ids) ? b.ids.map((x: unknown) => String(x || '').trim()).filter(Boolean).slice(0, 100) : [];
    const action = String(b.action || '');
    if (ids.length === 0 || !['approve', 'reject', 'archive', 'delete'].includes(action)) {
      res.status(422).json({ error: 'Pilih minimal satu item galeri dan aksi massal yang valid.' });
      return;
    }
    const db = getDb();
    const now = new Date().toISOString();
    let affected = 0;

    for (const id of ids) {
      const existing = db.prepare('SELECT id, title, pii_screened FROM curated_gallery WHERE id = ?').get(id) as
        | { id: string; title: string; pii_screened: number }
        | undefined;
      if (!existing) continue;
      if (action === 'delete') {
        db.prepare('DELETE FROM gallery_history WHERE gallery_id = ?').run(id);
        db.prepare('DELETE FROM curated_gallery WHERE id = ?').run(id);
        affected += 1;
        continue;
      }
      const nextStatus = action === 'approve' ? 'disetujui' : action === 'reject' ? 'ditolak' : 'diarsipkan';
      const nextPublic = action === 'approve' && Number(existing.pii_screened || 0) === 1 ? 1 : 0;
      db.prepare('UPDATE curated_gallery SET moderation_status = ?, is_public = ?, updated_at = ? WHERE id = ?').run(
        nextStatus,
        nextPublic,
        now,
        id
      );
      db.prepare(
        `INSERT INTO gallery_history (id, gallery_id, action, status_after, actor_user_id, actor_name, note, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(crypto.randomUUID(), id, `massal_${action}`, nextStatus, user.id, user.fullName, `Moderasi massal: ${nextStatus}`, now);
      affected += 1;
    }
    writeAuditLog(db, user, 'BULK_GALLERY_ACTION', 'curated_gallery', ids[0], 'berhasil', `${action}:${affected}`);
    res.json({ ok: true, affected });
  });

  app.patch('/api/v47/gallery/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!['super_admin', 'wakil_super_admin', 'sekretariat_nasional', 'pengurus_nasional', 'koordinator_wilayah'].includes(user.role)) {
      res.status(403).json({ error: 'Akses ditolak.', code: 403 });
      return;
    }
    const db = getDb();
    const id = String(req.params.id);
    const existing = db.prepare('SELECT * FROM curated_gallery WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Item galeri tidak ditemukan.' });
      return;
    }
    const b = req.body ?? {};
    const canApprove = ['super_admin', 'wakil_super_admin', 'sekretariat_nasional', 'pengurus_nasional'].includes(user.role);
    const piiScreened = b.piiScreened !== undefined ? (b.piiScreened ? 1 : 0) : Number(existing.pii_screened || 0);
    const nextModStatus =
      canApprove && b.moderationStatus && ['menunggu', 'disetujui', 'ditolak', 'diarsipkan'].includes(String(b.moderationStatus))
        ? String(b.moderationStatus)
        : String(existing.moderation_status || 'menunggu');
    const nextIsPublic =
      b.isPublic !== undefined
        ? b.isPublic && nextModStatus === 'disetujui' && piiScreened === 1
          ? 1
          : 0
        : nextModStatus === 'disetujui' && piiScreened === 1
        ? Number(existing.is_public || 0)
        : 0;
    const now = new Date().toISOString();

    db.prepare(
      `UPDATE curated_gallery SET
        title = COALESCE(?, title),
        caption = COALESCE(?, caption),
        album_name = COALESCE(?, album_name),
        alt_text = COALESCE(?, alt_text),
        sort_order = COALESCE(?, sort_order),
        program_slug = ?,
        province_code = ?,
        image_url = COALESCE(?, image_url),
        media_type = COALESCE(?, media_type),
        location = COALESCE(?, location),
        activity_date = COALESCE(?, activity_date),
        photo_credit = COALESCE(?, photo_credit),
        usage_rights = COALESCE(?, usage_rights),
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
      b.sortOrder !== undefined ? Number(b.sortOrder) : null,
      b.programSlug === undefined ? (existing.program_slug as string | null) : b.programSlug ? String(b.programSlug) : null,
      b.provinceCode === undefined ? (existing.province_code as string | null) : b.provinceCode ? String(b.provinceCode) : null,
      b.imageUrl !== undefined ? String(b.imageUrl).trim() : null,
      b.mediaType === 'video' ? 'video' : b.mediaType === 'image' ? 'image' : null,
      b.location !== undefined ? String(b.location) : null,
      b.activityDate !== undefined ? String(b.activityDate) : null,
      b.photoCredit !== undefined ? String(b.photoCredit) : null,
      b.usageRights !== undefined ? String(b.usageRights) : null,
      piiScreened,
      nextModStatus,
      nextIsPublic,
      now,
      id
    );
    db.prepare(
      `INSERT INTO gallery_history (id, gallery_id, action, status_after, actor_user_id, actor_name, note, created_at)
       VALUES (?, ?, 'diperbarui', ?, ?, ?, ?, ?)`
    ).run(crypto.randomUUID(), id, nextModStatus, user.id, user.fullName, `Status moderasi: ${nextModStatus}`, now);
    if (existing.uploaded_by_id && nextModStatus !== String(existing.moderation_status)) {
      createNotificationIdempotent(db, {
        userId: String(existing.uploaded_by_id),
        title: `Moderasi Galeri: ${nextModStatus.toUpperCase()}`,
        message: `Dokumentasi "${String(existing.title)}" berstatus ${nextModStatus}.`,
        category: 'approval',
        targetPath: '/studio-konten',
        eventKey: `gal-mod:${id}:${nextModStatus}:${now.slice(0, 16)}`,
      });
    }
    writeAuditLog(db, user, 'UPDATE_GALLERY_ITEM', 'curated_gallery', id, 'berhasil', `${nextModStatus}`);
    res.json({ ok: true, moderationStatus: nextModStatus, isPublic: nextIsPublic === 1 });
  });

  app.get('/api/v47/gallery/:id/history', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const history = db
      .prepare('SELECT * FROM gallery_history WHERE gallery_id = ? ORDER BY created_at DESC LIMIT 30')
      .all(String(req.params.id));
    res.json({ history });
  });

  app.delete('/api/v47/gallery/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!['super_admin', 'wakil_super_admin', 'sekretariat_nasional', 'pengurus_nasional'].includes(user.role)) {
      res.status(403).json({ error: 'Akses ditolak.', code: 403 });
      return;
    }
    const db = getDb();
    const id = String(req.params.id);
    const existing = db.prepare('SELECT id, title FROM curated_gallery WHERE id = ?').get(id) as { id: string; title: string } | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Item galeri tidak ditemukan.' });
      return;
    }
    db.prepare('DELETE FROM gallery_history WHERE gallery_id = ?').run(id);
    db.prepare('DELETE FROM curated_gallery WHERE id = ?').run(id);
    writeAuditLog(db, user, 'DELETE_GALLERY_ITEM', 'curated_gallery', id, 'berhasil', existing.title);
    res.json({ ok: true });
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
    res.json({ faqs: db.prepare('SELECT * FROM faq_candidates ORDER BY created_at DESC LIMIT 120').all() });
  });

  app.post('/api/v47/faq', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!['super_admin', 'wakil_super_admin', 'sekretariat_nasional', 'pengurus_nasional'].includes(user.role)) {
      res.status(403).json({ error: 'Akses pengelolaan FAQ ditolak.', code: 403 });
      return;
    }
    const b = req.body ?? {};
    const cleanQ = redactPiiText(String(b.question || '').trim());
    const cleanA = redactPiiText(String(b.answer || '').trim());
    if (cleanQ.length < 5 || cleanA.length < 10) {
      res.status(422).json({ error: 'Pertanyaan (min. 5 karakter) dan jawaban (min. 10 karakter) wajib diisi.' });
      return;
    }
    const db = getDb();
    const id = `faq-${crypto.randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();
    const status = b.status === 'disetujui' ? 'disetujui' : 'menunggu_persetujuan';
    db.prepare(
      `INSERT INTO faq_candidates (id, source_ticket_id, question, answer, category, pii_scrubbed, status, approved_by_name, approved_at, created_by_name, created_at, updated_at)
       VALUES (?, NULL, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      cleanQ,
      cleanA,
      String(b.category || 'Umum'),
      status,
      status === 'disetujui' ? user.fullName : null,
      status === 'disetujui' ? now : null,
      user.fullName,
      now,
      now
    );
    writeAuditLog(db, user, 'CREATE_FAQ_ITEM', 'faq_candidates', id, 'berhasil', cleanQ);
    res.status(201).json({ ok: true, id, status });
  });

  app.patch('/api/v47/faq/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!['super_admin', 'wakil_super_admin', 'sekretariat_nasional', 'pengurus_nasional'].includes(user.role)) {
      res.status(403).json({ error: 'Akses ditolak.', code: 403 });
      return;
    }
    const db = getDb();
    const id = String(req.params.id);
    const existing = db.prepare('SELECT * FROM faq_candidates WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Entri FAQ tidak ditemukan.' });
      return;
    }
    const b = req.body ?? {};
    const status =
      b.status && ['disetujui', 'ditolak', 'menunggu_persetujuan'].includes(String(b.status))
        ? String(b.status)
        : String(existing.status);
    const now = new Date().toISOString();
    const cleanQ = b.question !== undefined ? redactPiiText(String(b.question).trim()) : String(existing.question);
    const cleanA = b.answer !== undefined ? redactPiiText(String(b.answer).trim()) : String(existing.answer);
    db.prepare(
      `UPDATE faq_candidates SET
        question = ?,
        answer = ?,
        category = COALESCE(?, category),
        pii_scrubbed = 1,
        status = ?,
        approved_by_name = CASE WHEN ? = 'disetujui' THEN ? ELSE approved_by_name END,
        approved_at = CASE WHEN ? = 'disetujui' THEN COALESCE(approved_at, ?) ELSE approved_at END,
        updated_at = ?
       WHERE id = ?`
    ).run(
      cleanQ,
      cleanA,
      b.category !== undefined ? String(b.category) : null,
      status,
      status,
      user.fullName,
      status,
      now,
      now,
      id
    );
    writeAuditLog(db, user, 'UPDATE_FAQ_ITEM', 'faq_candidates', id, 'berhasil', status);
    res.json({ ok: true, status });
  });

  app.delete('/api/v47/faq/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!['super_admin', 'wakil_super_admin', 'sekretariat_nasional', 'pengurus_nasional'].includes(user.role)) {
      res.status(403).json({ error: 'Akses ditolak.', code: 403 });
      return;
    }
    const db = getDb();
    const id = String(req.params.id);
    const existing = db.prepare('SELECT id, question FROM faq_candidates WHERE id = ?').get(id) as { id: string; question: string } | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Entri FAQ tidak ditemukan.' });
      return;
    }
    db.prepare('DELETE FROM faq_candidates WHERE id = ?').run(id);
    writeAuditLog(db, user, 'DELETE_FAQ_ITEM', 'faq_candidates', id, 'berhasil', existing.question);
    res.json({ ok: true });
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
    const approveNow = b.approveNow === true && ['super_admin', 'wakil_super_admin'].includes(user.role);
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

  // ==================== 14. PUSAT KOORDINASI KORWIL (5 BAGIAN TERSTRUKTUR) ====================
  app.get('/api/v47/korwil-hub', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    const isNational = ['super_admin', 'wakil_super_admin', 'sekretariat_nasional', 'pengurus_nasional', 'penanggung_jawab'].includes(user.role);
    const isKorwil = user.role === 'koordinator_wilayah';
    if (!isKorwil && !isNational) {
      res.status(403).json({ error: 'Pusat Koordinasi Wilayah hanya untuk Koordinator Wilayah dan Pimpinan Nasional.', code: 403 });
      return;
    }

    const requestedProv = req.query.provinceCode ? String(req.query.provinceCode).trim() : null;
    if (isKorwil) {
      if (!user.provinceCode) {
        res.status(403).json({ error: 'Akun Koordinator Wilayah belum ditautkan ke kode provinsi.', code: 403 });
        return;
      }
      if (requestedProv && requestedProv !== user.provinceCode) {
        res.status(403).json({ error: 'Akses lintas wilayah ditolak: Korwil hanya dapat mengakses provinsi tugasnya sendiri.', code: 403 });
        return;
      }
    }

    const provinceCode = isKorwil ? user.provinceCode! : requestedProv || '31';
    const db = getDb();
    const prov = db.prepare('SELECT * FROM provinces WHERE code = ? LIMIT 1').get(provinceCode) as Record<string, unknown> | undefined;
    if (!prov) {
      res.status(404).json({ error: 'Data provinsi tidak ditemukan.', code: 404 });
      return;
    }

    const todayStr = new Date().toISOString().slice(0, 10);
    const regencies = db
      .prepare('SELECT * FROM regencies WHERE province_code = ? ORDER BY name ASC')
      .all(provinceCode) as Record<string, unknown>[];
    const personnel = db
      .prepare(
        `SELECT p.id, p.member_number, p.full_name, p.role_code, p.position_title, p.regency, p.personnel_status, p.batch_id
         FROM personnel p
         WHERE p.province_code = ?
         ORDER BY p.full_name ASC LIMIT 100`
      )
      .all(provinceCode) as Record<string, unknown>[];

    const proposals = db
      .prepare(
        `SELECT id, reference_number, title, applicant_name, status, COALESCE(realization_budget_planned, 0) AS budget_estimate, event_date AS proposed_date, updated_at
         FROM proposals
         WHERE province_code = ? AND soft_deleted_at IS NULL
         ORDER BY updated_at DESC LIMIT 40`
      )
      .all(provinceCode) as Record<string, unknown>[];

    const lklReports = db
      .prepare(
        `SELECT id, reference_number, activity_name, submitter_name, event_date, participant_count, status, updated_at
         FROM lkl_reports
         WHERE province_code = ? AND soft_deleted_at IS NULL
         ORDER BY updated_at DESC LIMIT 40`
      )
      .all(provinceCode) as Record<string, unknown>[];

    const tasks = db
      .prepare(
        `SELECT id, reference_number, title, priority, status, deadline, assignee_name, category
         FROM tasks
         WHERE province_code = ? AND soft_deleted_at IS NULL
         ORDER BY deadline ASC LIMIT 40`
      )
      .all(provinceCode) as Record<string, unknown>[];

    const openTickets = db
      .prepare(
        `SELECT id, ticket_number, title, category, priority, status, user_name AS reporter_name, created_at
         FROM support_tickets
         WHERE (province_code = ? OR province_code IS NULL) AND status NOT IN ('selesai', 'ditutup', 'ditolak')
         ORDER BY created_at DESC LIMIT 20`
      )
      .all(provinceCode) as Record<string, unknown>[];

    const events = db
      .prepare(
        `SELECT id, title, category, start_at, end_at, location, description, COALESCE(visibility, 'internal') AS visibility, COALESCE(status, 'terjadwal') AS status
         FROM calendar_events
         WHERE province_code = ? OR province_code IS NULL
         ORDER BY start_at ASC LIMIT 20`
      )
      .all(provinceCode) as Record<string, unknown>[];

    const lkwReports = db
      .prepare(
        `SELECT id, reference_number, period_label, report_type, activities_summary, status, created_at
         FROM coordinator_reports
         WHERE province_code = ?
         ORDER BY created_at DESC LIMIT 12`
      )
      .all(provinceCode) as Record<string, unknown>[];

    const pendingPropStatuses = new Set(['diajukan', 'pemeriksaan_wilayah', 'menunggu_persetujuan_nasional', 'perlu_revisi']);
    const pendingLklStatuses = new Set(['diajukan', 'menunggu_pemeriksaan', 'perlu_revisi']);

    res.json({
      provinceCode,
      provinceName: String(prov.name),
      ringkasanWilayah: {
        code: String(prov.code),
        name: String(prov.name),
        island: String(prov.island),
        status: String(prov.status),
        totalPersonnel: personnel.length,
        activeDuta: personnel.filter((p) => String(p.role_code) === 'duta' && String(p.personnel_status) === 'aktif').length,
        regenciesTotal: regencies.length,
        regenciesActive: regencies.filter((r) => ['aktif', 'dalam_pengembangan'].includes(String(r.status))).length,
        pendingProposals: proposals.filter((p) => pendingPropStatuses.has(String(p.status))).length,
        pendingLkl: lklReports.filter((l) => pendingLklStatuses.has(String(l.status))).length,
        overdueTasks: tasks.filter((t) => !['selesai', 'diarsipkan', 'dibatalkan'].includes(String(t.status)) && String(t.deadline) < todayStr).length,
        openTicketsCount: openTickets.length,
      },
      pusatPemeriksaan: {
        proposals: proposals.map((p) => ({
          id: String(p.id),
          referenceNumber: String(p.reference_number),
          title: String(p.title),
          applicantName: String(p.applicant_name),
          status: String(p.status),
          budgetEstimate: Number(p.budget_estimate || 0),
          proposedDate: String(p.proposed_date || ''),
        })),
        lklReports: lklReports.map((l) => ({
          id: String(l.id),
          referenceNumber: String(l.reference_number),
          activityName: String(l.activity_name),
          submitterName: String(l.submitter_name),
          eventDate: String(l.event_date || ''),
          participantCount: Number(l.participant_count || 0),
          status: String(l.status),
        })),
      },
      pusatKoordinasi: {
        tasks: tasks.map((t) => ({
          id: String(t.id),
          referenceNumber: String(t.reference_number),
          title: String(t.title),
          priority: String(t.priority),
          status: String(t.status),
          deadline: String(t.deadline),
          assigneeName: String(t.assignee_name),
          category: String(t.category || 'umum'),
        })),
        openTickets: openTickets.map((k) => ({
          id: String(k.id),
          ticketNumber: String(k.ticket_number),
          title: String(k.title),
          category: String(k.category),
          priority: String(k.priority),
          status: String(k.status),
          reporterName: String(k.reporter_name || ''),
        })),
      },
      pemantauanWilayah: {
        regencies: regencies.map((r) => ({
          code: String(r.code),
          name: String(r.name),
          kind: String(r.kind),
          status: String(r.status),
          coordinatorName: r.coordinator_name ? String(r.coordinator_name) : null,
        })),
        personnel: personnel.map((p) => ({
          id: String(p.id),
          memberNumber: String(p.member_number),
          fullName: String(p.full_name),
          roleCode: String(p.role_code),
          positionTitle: String(p.position_title),
          regency: String(p.regency || ''),
          personnelStatus: String(p.personnel_status),
        })),
      },
      agendaRapat: {
        events: events.map((e) => ({
          id: String(e.id),
          title: String(e.title),
          category: String(e.category),
          startAt: String(e.start_at),
          endAt: String(e.end_at || e.start_at),
          location: String(e.location),
          description: String(e.description || ''),
          visibility: String(e.visibility || 'internal'),
          status: String(e.status || 'terjadwal'),
        })),
        lkwReports: lkwReports.map((w) => ({
          id: String(w.id),
          referenceNumber: String(w.reference_number),
          periodLabel: String(w.period_label),
          title: `${String(w.report_type || 'LKW').toUpperCase()} — ${String(w.activities_summary || w.period_label).slice(0, 80)}`,
          status: String(w.status),
          updatedAt: String(w.created_at),
        })),
      },
    });
  });
}
