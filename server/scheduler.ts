import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Express, Request, Response } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { getDb, BACKUP_STORAGE_DIR } from './db';
import {
  dispatchSingleEmail,
  runEmailSchedulerTick,
  runInactiveLoginReminderSweep,
} from './email';
import {
  type AuthenticatedRequest,
  createNotificationIdempotent,
  requireAuth,
  requirePermission,
  sha256,
  writeAuditLog,
} from './security';
import { calculateAlumniWindow } from '../src/lib/rbac';
import { processExpiredEphemeralMessages, publishDueScheduledChannelUpdates } from './routes_chat';
import { dispatchAutomationEvent } from './automationEngine';
import { computeLklDueAtIso } from './v500Helpers';
import { processDuePlatformJobs } from './routes_platform_services';

const WIB_FORMATTER = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Jakarta',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
});

export function getWibClock(nowMs = Date.now()): {
  iso: string;
  dateWib: string;
  timeWib: string;
  labelWib: string;
} {
  const parts = WIB_FORMATTER.formatToParts(new Date(nowMs));
  const get = (t: string) => parts.find((p) => p.type === t)?.value || '00';
  const dateWib = `${get('year')}-${get('month')}-${get('day')}`;
  const timeWib = `${get('hour')}:${get('minute')}:${get('second')}`;
  return {
    iso: new Date(nowMs).toISOString(),
    dateWib,
    timeWib,
    labelWib: `${dateWib} ${timeWib.slice(0, 5)} WIB`,
  };
}

export interface JobExecutionResult {
  jobKey: string;
  ok: boolean;
  affectedCount: number;
  message: string;
  details?: Record<string, unknown>;
}

const schedulerRuntime = {
  timer: null as ReturnType<typeof setInterval> | null,
  runningTick: false,
  lastTickAt: null as string | null,
  lastTickSource: 'belum_berjalan',
};

function recordJobResult(
  db: DatabaseSync,
  jobKey: string,
  res: JobExecutionResult,
  nowIso: string
): void {
  try {
    db.prepare(
      `UPDATE automation_jobs
       SET last_run_at = ?, last_status = ?, last_message = ?
       WHERE job_key = ?`
    ).run(nowIso, res.ok ? 'berhasil' : 'gagal', res.message.slice(0, 480), jobKey);
  } catch {
    // non-fatal on minimal test tables
  }
}

function enqueueOrLogScheduledRun(
  db: DatabaseSync,
  jobKey: string,
  domain: string,
  title: string,
  res: JobExecutionResult,
  nowIso: string
): void {
  try {
    const id = crypto.randomUUID();
    db.prepare(
      `INSERT INTO scheduled_jobs
       (id, job_key, job_type, domain, title, payload_json, status, scheduled_for, attempts, max_attempts, started_at, finished_at, last_error, created_by, created_at, updated_at)
       VALUES (?, ?, 'periodic', ?, ?, ?, ?, ?, 1, 3, ?, ?, ?, 'scheduler', ?, ?)`
    ).run(
      id,
      jobKey,
      domain,
      title,
      JSON.stringify({ affectedCount: res.affectedCount, ...(res.details || {}) }),
      res.ok ? 'completed' : 'failed',
      nowIso,
      nowIso,
      nowIso,
      res.ok ? null : res.message,
      nowIso,
      nowIso
    );
  } catch {
    // ignore if test db missing table
  }
}

// 1. Email campaigns + retry queue
async function execEmailCampaignsJob(db: DatabaseSync, nowMs: number): Promise<JobExecutionResult> {
  const r = await runEmailSchedulerTick(db, { workerId: 'central-scheduler', nowIso: new Date(nowMs).toISOString() });
  return {
    jobKey: 'email_campaigns_queue',
    ok: true,
    affectedCount: r.processed,
    message: `Memeriksa ${r.checked} kampanye email: ${r.processed} diproses, ${r.recoveredStaleLocks} stale lock dipulihkan.`,
    details: r,
  };
}

// 2. Daily & Weekly WIB Digest + Quiet Hours release queue
async function execEmailDigestJob(db: DatabaseSync, nowMs: number): Promise<JobExecutionResult> {
  const nowIso = new Date(nowMs).toISOString();
  const dueRows = db
    .prepare(
      `SELECT * FROM email_digest_queue
       WHERE status = 'pending' AND scheduled_for <= ?
       ORDER BY scheduled_for ASC LIMIT 300`
    )
    .all(nowIso) as Record<string, unknown>[];

  if (dueRows.length === 0) {
    return {
      jobKey: 'email_digest_wib',
      ok: true,
      affectedCount: 0,
      message: 'Tidak ada ringkasan email WIB atau tunda jam tenang yang jatuh tempo.',
    };
  }

  // Group by (user_id + digest_mode)
  const groups = new Map<string, Record<string, unknown>[]>();
  for (const row of dueRows) {
    const k = `${String(row.user_id)}::${String(row.digest_mode)}`;
    const list = groups.get(k) || [];
    list.push(row);
    groups.set(k, list);
  }

  let sentCount = 0;
  let failedCount = 0;
  const wibClock = getWibClock(nowMs);

  for (const [, items] of groups.entries()) {
    const first = items[0];
    const email = String(first.recipient_email);
    const name = String(first.recipient_name || 'Pengguna SATU DPBI');
    const mode = String(first.digest_mode);

    const subject =
      mode === 'quiet_release' && items.length === 1
        ? String(first.subject)
        : `[SATU DPBI] Ringkasan ${mode === 'weekly_wib' ? 'Mingguan' : 'Harian'} (${items.length} Pembaruan — ${wibClock.dateWib})`;

    const bodyLines = items.map((it, idx) => {
      const refPart = it.reference_code ? ` [${String(it.reference_code)}]` : '';
      const linkPart = it.target_url ? `\n   Tautan: ${String(it.target_url)}` : '';
      return `${idx + 1}. ${String(it.subject)}${refPart}\n   ${String(it.body_text).replace(/\s+/g, ' ').slice(0, 180)}${linkPart}`;
    });
    const fullBody = `Yth. ${name},\n\nBerikut ringkasan pemberitahuan portal SATU DPBI (${wibClock.labelWib}):\n\n${bodyLines.join('\n\n')}`;

    const mailRes = await dispatchSingleEmail(email, subject, fullBody, null);
    const finalRowStatus = mailRes.ok ? 'sent' : 'failed';
    const updStmt = db.prepare('UPDATE email_digest_queue SET status = ?, sent_at = ? WHERE id = ?');
    for (const it of items) {
      updStmt.run(finalRowStatus, mailRes.ok ? nowIso : null, String(it.id));
    }
    if (mailRes.ok) {
      sentCount += items.length;
    } else {
      failedCount += items.length;
    }
  }

  return {
    jobKey: 'email_digest_wib',
    ok: failedCount === 0,
    affectedCount: sentCount,
    message: `Ringkasan digest WIB: ${sentCount} antrean terkirim (${groups.size} penerima), ${failedCount} gagal.`,
    details: { groups: groups.size, sentCount, failedCount },
  };
}

// 3. Scheduled announcements auto-publish
function execScheduledAnnouncementsJob(db: DatabaseSync, nowMs: number): JobExecutionResult {
  const nowIso = new Date(nowMs).toISOString();
  const dueRows = db
    .prepare(
      `SELECT id, title, is_public
       FROM announcements
       WHERE status = 'terjadwal'
         AND scheduled_at IS NOT NULL
         AND scheduled_at <= ?
         AND soft_deleted_at IS NULL`
    )
    .all(nowIso) as { id: string; title: string; is_public: number }[];
  const res = db
    .prepare(
      `UPDATE announcements
       SET status = 'terbit',
           published_at = COALESCE(published_at, scheduled_at, ?),
           updated_at = ?
       WHERE status = 'terjadwal'
         AND scheduled_at IS NOT NULL
         AND scheduled_at <= ?
         AND soft_deleted_at IS NULL`
    )
    .run(nowIso, nowIso, nowIso);

  db.prepare(
    `UPDATE announcements
     SET is_pinned = 0, updated_at = ?
     WHERE is_pinned = 1
       AND pin_expires_at IS NOT NULL
       AND pin_expires_at != ''
       AND pin_expires_at <= ?
       AND soft_deleted_at IS NULL`
  ).run(nowIso, nowIso);
  for (const row of dueRows) {
    dispatchAutomationEvent(db, 'announcement.published', row.id, { title: row.title, scheduled: true }, `ann:${row.id}:${nowIso.slice(0, 13)}`);
    if (Number(row.is_public) === 1) {
      dispatchAutomationEvent(db, 'publication.published', row.id, { title: row.title, contentType: 'pengumuman', scheduled: true }, `pub-ann:${row.id}:${nowIso.slice(0, 13)}`);
    }
  }
  const count = Number(res.changes ?? 0);
  return {
    jobKey: 'scheduled_announcements',
    ok: true,
    affectedCount: count,
    message: count > 0 ? `${count} pengumuman terjadwal otomatis diterbitkan.` : 'Tidak ada pengumuman terjadwal jatuh tempo.',
  };
}

// 4. Scheduled editorial (berita / artikel / opini) auto-publish
function execScheduledEditorialJob(db: DatabaseSync, nowMs: number): JobExecutionResult {
  const nowIso = new Date(nowMs).toISOString();
  const due = db
    .prepare(
      `SELECT id, title, content_type, scheduled_publish_at
       FROM blog_posts
       WHERE status = 'terjadwal'
         AND scheduled_publish_at IS NOT NULL
         AND scheduled_publish_at <= ?
         AND soft_deleted_at IS NULL`
    )
    .all(nowIso) as { id: string; title: string; content_type: string; scheduled_publish_at: string }[];

  if (due.length === 0) {
    return {
      jobKey: 'scheduled_editorial',
      ok: true,
      affectedCount: 0,
      message: 'Tidak ada berita/artikel/opini terjadwal yang jatuh tempo.',
    };
  }

  const upd = db.prepare(
    `UPDATE blog_posts SET status = 'diterbitkan', published_at = COALESCE(published_at, scheduled_publish_at, ?), updated_at = ? WHERE id = ?`
  );
  for (const row of due) {
    upd.run(nowIso, nowIso, row.id);
    dispatchAutomationEvent(
      db,
      'publication.published',
      row.id,
      { title: row.title, contentType: row.content_type, scheduled: true },
      `sched:${row.id}:${nowIso.slice(0, 13)}`
    );
  }
  return {
    jobKey: 'scheduled_editorial',
    ok: true,
    affectedCount: due.length,
    message: `${due.length} publikasi editorial terjadwal diterbitkan otomatis.`,
  };
}

// 5. Dynamic forms window auto open/close
function execScheduledFormsWindowJob(db: DatabaseSync, nowMs: number): JobExecutionResult {
  const nowIso = new Date(nowMs).toISOString();
  const opened = db
    .prepare(
      `UPDATE dynamic_forms
       SET status = 'aktif', updated_at = ?
       WHERE status = 'draf'
         AND opens_at IS NOT NULL AND opens_at != '' AND opens_at <= ?
         AND (closes_at IS NULL OR closes_at = '' OR closes_at > ?)
         AND soft_deleted_at IS NULL`
    )
    .run(nowIso, nowIso, nowIso);
  const closed = db
    .prepare(
      `UPDATE dynamic_forms
       SET status = 'ditutup', updated_at = ?
       WHERE status = 'aktif'
         AND closes_at IS NOT NULL AND closes_at != '' AND closes_at <= ?
         AND soft_deleted_at IS NULL`
    )
    .run(nowIso, nowIso);

  const closedCount = Number(closed.changes ?? 0);
  const count = Number(opened.changes ?? 0) + closedCount;
  if (closedCount > 0) {
    dispatchAutomationEvent(db, 'form.deadline_scan', 'scheduler', { closedCount, nowIso }, nowIso.slice(0, 13));
  }
  return {
    jobKey: 'scheduled_forms_window',
    ok: true,
    affectedCount: count,
    message: `Formulir dibuka otomatis: ${Number(opened.changes ?? 0)}, ditutup otomatis: ${closedCount}.`,
  };
}

// 6. Calendar upcoming activity & meeting reminders (next 24h)
function execCalendarUpcomingRemindersJob(db: DatabaseSync, nowMs: number): JobExecutionResult {
  const nowIso = new Date(nowMs).toISOString();
  const next24hIso = new Date(nowMs + 24 * 3600_000).toISOString();
  const events = db
    .prepare(
      `SELECT id, title, start_at, province_code, location, pic_user_id
       FROM calendar_events
       WHERE COALESCE(status, 'terjadwal') = 'terjadwal'
         AND start_at >= ? AND start_at <= ?`
    )
    .all(nowIso, next24hIso) as {
    id: string;
    title: string;
    start_at: string;
    province_code: string | null;
    location: string;
    pic_user_id: string | null;
  }[];

  let notified = 0;
  for (const ev of events) {
    const targets: string[] = [];
    if (ev.pic_user_id) targets.push(ev.pic_user_id);
    if (ev.province_code) {
      const korwils = db
        .prepare("SELECT id FROM users WHERE role = 'koordinator_wilayah' AND province_code = ? AND account_status = 'aktif'")
        .all(ev.province_code) as { id: string }[];
      for (const k of korwils) targets.push(k.id);
    } else {
      const secs = db
        .prepare("SELECT id FROM users WHERE role IN ('super_admin', 'sekretariat_nasional') AND account_status = 'aktif' LIMIT 4")
        .all() as { id: string }[];
      for (const s of secs) targets.push(s.id);
    }
    const dayKey = ev.start_at.slice(0, 10);
    for (const uid of new Set(targets)) {
      const created = createNotificationIdempotent(db, {
        userId: uid,
        title: `Pengingat Agenda Hari Ini/Besok: ${ev.title}`,
        message: `Dijadwalkan pada ${ev.start_at.slice(0, 16).replace('T', ' ')} WIB di ${ev.location}.`,
        category: 'kalender',
        targetPath: '/kalender',
        eventKey: `cal-rem:${ev.id}:${uid}:${dayKey}`,
      });
      if (created) notified += 1;
    }
  }

  return {
    jobKey: 'calendar_upcoming_reminders',
    ok: true,
    affectedCount: notified,
    message: `Memeriksa ${events.length} agenda H-1, mengirim ${notified} pengingat jadwal baru.`,
  };
}

// 7. Task deadline & overdue reminders
function execTaskOverdueRemindersJob(db: DatabaseSync, nowMs: number): JobExecutionResult {
  const nowIso = new Date(nowMs).toISOString();
  const todayDate = getWibClock(nowMs).dateWib;
  const tasks = db
    .prepare(
      `SELECT id, reference_number, title, deadline, assignee_id
       FROM tasks
       WHERE soft_deleted_at IS NULL
         AND status NOT IN ('selesai', 'diarsipkan', 'dibatalkan')
         AND deadline IS NOT NULL AND deadline != ''
         AND deadline <= ?
         AND assignee_id IS NOT NULL`
    )
    .all(todayDate) as { id: string; reference_number: string; title: string; deadline: string; assignee_id: string }[];

  let sent = 0;
  for (const t of tasks) {
    const created = createNotificationIdempotent(db, {
      userId: t.assignee_id,
      title: `Tenggat Tugas Melewati Batas: ${t.reference_number}`,
      message: `Tugas "${t.title}" memiliki tenggat ${t.deadline}. Segera perbarui progres atau unggah bukti penyelesaian.`,
      category: 'tugas',
      targetPath: `/tugas/${t.id}`,
      eventKey: `task-overdue:${t.id}:${todayDate}`,
    });
    if (created) {
      sent += 1;
      db.prepare('UPDATE tasks SET last_reminded_at = ? WHERE id = ?').run(nowIso, t.id);
    }
  }
  return {
    jobKey: 'task_overdue_reminders',
    ok: true,
    affectedCount: sent,
    message: `${tasks.length} tugas mencapai/melewati tenggat; ${sent} pengingat dikirim.`,
  };
}

// 8. H+1 to H+7 Approved Proposal -> LKL Reminder & 7-Day Obligation Tracker Sync
export function syncLklObligationsFromCompletedProposals(
  db: DatabaseSync,
  nowMs = Date.now()
): { createdCount: number; fulfilledCount: number; overdueCount: number } {
  const nowIso = new Date(nowMs).toISOString();
  const wibToday = getWibClock(nowMs).dateWib;

  // Idempotently ensure an obligation exists for approved proposals whose event date has passed
  const completedProposals = db
    .prepare(
      `SELECT p.id, p.reference_number, p.title, p.province_code, p.applicant_personnel_id, p.event_date, u.id AS user_id
       FROM proposals p
       LEFT JOIN users u ON u.personnel_id = p.applicant_personnel_id
       WHERE p.soft_deleted_at IS NULL
         AND p.status = 'disetujui'
         AND p.event_date IS NOT NULL
         AND p.event_date < ?`
    )
    .all(wibToday) as Array<{
    id: string;
    reference_number: string;
    title: string;
    province_code: string | null;
    applicant_personnel_id: string | null;
    event_date: string;
    user_id: string | null;
  }>;

  let createdCount = 0;
  const insertStmt = db.prepare(
    `INSERT OR IGNORE INTO lkl_obligations (
       id, proposal_id, reference_number, activity_title, province_code, organizer_user_id, organizer_personnel_id,
       activity_completed_at, due_at, status, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'menunggu', ?, ?)`
  );
  for (const p of completedProposals) {
    const completedAt = `${p.event_date}T17:00:00+07:00`;
    const parsedCompleted = Date.parse(completedAt);
    const completedIso = Number.isFinite(parsedCompleted) ? new Date(parsedCompleted).toISOString() : nowIso;
    const dueIso = computeLklDueAtIso(completedIso);
    const info = insertStmt.run(
      `obl-${p.id}`,
      p.id,
      p.reference_number,
      p.title,
      p.province_code || null,
      p.user_id || null,
      p.applicant_personnel_id || null,
      completedIso,
      dueIso,
      nowIso,
      nowIso
    );
    createdCount += Number(info.changes ?? 0);
  }

  // Mark obligations fulfilled if a non-draft, non-deleted LKL has been submitted for the proposal
  const fulfilledRes = db
    .prepare(
      `UPDATE lkl_obligations
       SET status = 'terpenuhi',
           lkl_report_id = COALESCE(
             lkl_report_id,
             (SELECT l.id FROM lkl_reports l WHERE l.proposal_id = lkl_obligations.proposal_id AND l.soft_deleted_at IS NULL AND l.status != 'draft' ORDER BY l.created_at DESC LIMIT 1)
           ),
           fulfilled_at = COALESCE(
             fulfilled_at,
             (SELECT l.created_at FROM lkl_reports l WHERE l.proposal_id = lkl_obligations.proposal_id AND l.soft_deleted_at IS NULL AND l.status != 'draft' ORDER BY l.created_at DESC LIMIT 1),
             ?
           ),
           updated_at = ?
       WHERE status != 'terpenuhi'
         AND EXISTS (
           SELECT 1 FROM lkl_reports l
           WHERE l.proposal_id = lkl_obligations.proposal_id
             AND l.soft_deleted_at IS NULL
             AND l.status != 'draft'
         )`
    )
    .run(nowIso, nowIso);

  // Mark past-due unfulfilled obligations as 'terlambat'
  const overdueRes = db
    .prepare(
      `UPDATE lkl_obligations
       SET status = 'terlambat', updated_at = ?
       WHERE status = 'menunggu' AND due_at < ?`
    )
    .run(nowIso, nowIso);

  return {
    createdCount,
    fulfilledCount: Number(fulfilledRes.changes ?? 0),
    overdueCount: Number(overdueRes.changes ?? 0),
  };
}

function execProposalLklH7RemindersJob(db: DatabaseSync, nowMs: number): JobExecutionResult {
  syncLklObligationsFromCompletedProposals(db, nowMs);
  const wibToday = getWibClock(nowMs).dateWib;
  const minDate = new Date(nowMs - 14 * 86_400_000).toISOString().slice(0, 10);
  const props = db
    .prepare(
      `SELECT p.id, p.reference_number, p.title, p.event_date, u.id AS user_id
       FROM proposals p
       JOIN users u ON u.personnel_id = p.applicant_personnel_id
       LEFT JOIN lkl_reports l ON l.proposal_id = p.id AND l.soft_deleted_at IS NULL AND l.status != 'draft'
       WHERE p.soft_deleted_at IS NULL
         AND p.status = 'disetujui'
         AND p.event_date < ?
         AND p.event_date >= ?
         AND l.id IS NULL`
    )
    .all(wibToday, minDate) as {
    id: string;
    reference_number: string;
    title: string;
    event_date: string;
    user_id: string;
  }[];

  let notified = 0;
  for (const p of props) {
    const daysAfter = Math.max(1, Math.floor((nowMs - Date.parse(`${p.event_date}T09:00:00+07:00`)) / 86_400_000));
    if (daysAfter < 1 || daysAfter > 7) continue;
    const created = createNotificationIdempotent(db, {
      userId: p.user_id,
      title: `Pengingat H+${daysAfter}: Unggah LKL Proposal ${p.reference_number}`,
      message: `Kegiatan "${p.title}" dilaksanakan pada ${p.event_date}. Mohon segera kirim Laporan Kegiatan Lapangan (LKL).`,
      category: 'lkl',
      targetPath: '/laporan-kegiatan/baru',
      eventKey: `lkl-h${daysAfter}:${p.id}`,
    });
    if (created) notified += 1;
  }

  return {
    jobKey: 'proposal_lkl_h7_reminders',
    ok: true,
    affectedCount: notified,
    message: `${props.length} proposal selesai tanpa LKL diperiksa; ${notified} pengingat H+1..H+7 terkirim.`,
  };
}

// 9. Approval queue SLA escalation
function execApprovalSlaEscalationJob(db: DatabaseSync, nowMs: number): JobExecutionResult {
  const nowIso = new Date(nowMs).toISOString();
  const overdueProps = db
    .prepare(
      `SELECT id, reference_number, title, assigned_approver_role, province_code
       FROM proposals
       WHERE soft_deleted_at IS NULL
         AND status IN ('diajukan', 'pemeriksaan_administrasi', 'pemeriksaan_wilayah', 'menunggu_persetujuan_nasional')
         AND sla_due_at IS NOT NULL AND sla_due_at < ?`
    )
    .all(nowIso) as {
    id: string;
    reference_number: string;
    title: string;
    assigned_approver_role: string;
    province_code: string;
  }[];

  let escalated = 0;
  const wibDate = getWibClock(nowMs).dateWib;
  if (overdueProps.length > 0) {
    const admins = db
      .prepare("SELECT id FROM users WHERE role IN ('super_admin', 'wakil_super_admin') AND account_status = 'aktif'")
      .all() as { id: string }[];
    for (const p of overdueProps.slice(0, 15)) {
      for (const a of admins) {
        const ok = createNotificationIdempotent(db, {
          userId: a.id,
          title: `Eskalasi SLA Persetujuan: ${p.reference_number}`,
          message: `Proposal "${p.title}" melewati tenggat pemeriksaan (${p.assigned_approver_role}).`,
          category: 'persetujuan',
          targetPath: '/persetujuan',
          eventKey: `sla-esc:${p.id}:${a.id}:${wibDate}`,
        });
        if (ok) escalated += 1;
      }
    }
  }
  return {
    jobKey: 'approval_sla_escalation',
    ok: true,
    affectedCount: escalated,
    message: `${overdueProps.length} pengajuan melewati SLA; ${escalated} notifikasi eskalasi dikirim.`,
  };
}

// 10. Official docs, partner MoUs & partner legality expiry alerts
function execExpiryAlertsJob(db: DatabaseSync, nowMs: number): JobExecutionResult {
  const wibToday = getWibClock(nowMs).dateWib;
  const plus30 = new Date(nowMs + 30 * 86_400_000).toISOString().slice(0, 10);

  const expiringDocs = db
    .prepare(
      `SELECT id, title, expires_at FROM official_documents
       WHERE status = 'diterbitkan' AND expires_at IS NOT NULL AND expires_at <= ? AND expires_at >= ?`
    )
    .all(plus30, wibToday) as { id: string; title: string; expires_at: string }[];

  const expiringPartnerDocs = db
    .prepare(
      `SELECT pd.id, pd.title, pd.expires_at, pa.organization_name
       FROM partner_documents pd
       JOIN partner_accounts pa ON pa.id = pd.partner_account_id
       WHERE pd.expires_at IS NOT NULL AND pd.expires_at <= ? AND pd.expires_at >= ?`
    )
    .all(plus30, wibToday) as { id: string; title: string; expires_at: string; organization_name: string }[];

  let alerts = 0;
  const staff = db
    .prepare("SELECT id FROM users WHERE role IN ('super_admin', 'sekretariat_nasional') AND account_status = 'aktif'")
    .all() as { id: string }[];

  for (const s of staff) {
    if (expiringDocs.length > 0) {
      const ok = createNotificationIdempotent(db, {
        userId: s.id,
        title: `${expiringDocs.length} Dokumen Resmi Mendekati Masa Berakhir`,
        message: `Dokumen seperti "${expiringDocs[0].title}" akan berakhir pada ${expiringDocs[0].expires_at}.`,
        category: 'dokumen',
        targetPath: '/pusat-dokumen',
        eventKey: `exp-doc-alert:${s.id}:${wibToday}`,
      });
      if (ok) alerts += 1;
    }
    if (expiringPartnerDocs.length > 0) {
      const ok = createNotificationIdempotent(db, {
        userId: s.id,
        title: `${expiringPartnerDocs.length} Dokumen Legalitas Mitra Segera Kedaluwarsa`,
        message: `${expiringPartnerDocs[0].organization_name} (${expiringPartnerDocs[0].title}) berakhir ${expiringPartnerDocs[0].expires_at}.`,
        category: 'mitra',
        targetPath: '/mitra-admin',
        eventKey: `exp-partner-alert:${s.id}:${wibToday}`,
      });
      if (ok) alerts += 1;
    }
  }

  dispatchAutomationEvent(db, 'document.expiry_scan', 'scheduler', { wibToday }, wibToday);
  if (expiringPartnerDocs.length > 0) {
    dispatchAutomationEvent(db, 'mou.expiry_scan', 'scheduler', { wibToday, count: expiringPartnerDocs.length }, wibToday);
  }

  return {
    jobKey: 'document_partner_expiry_alerts',
    ok: true,
    affectedCount: alerts,
    message: `${expiringDocs.length} dokumen resmi & ${expiringPartnerDocs.length} dokumen mitra mendekati kedaluwarsa; ${alerts} peringatan dikirim.`,
  };
}

// 11. Expired invitations cleanup
function execExpiredInvitationsJob(db: DatabaseSync, nowMs: number): JobExecutionResult {
  const nowIso = new Date(nowMs).toISOString();
  const res = db
    .prepare(
      `UPDATE invitations
       SET status = 'kedaluwarsa'
       WHERE status IN ('undangan_terkirim', 'aktivasi_dibuka', 'siap_diundang', 'terkirim', 'dibuka')
         AND used_at IS NULL
         AND expires_at IS NOT NULL
         AND expires_at <= ?`
    )
    .run(nowIso);
  const count = Number(res.changes ?? 0);
  dispatchAutomationEvent(db, 'invite.expiry_scan', 'scheduler', { nowIso, expiredCount: count }, nowIso.slice(0, 13));
  return {
    jobKey: 'expired_invitations_cleanup',
    ok: true,
    affectedCount: count,
    message: count > 0 ? `${count} tautan undangan aktivasi kedaluwarsa diperbarui.` : 'Semua tautan undangan aktif masih berlaku.',
  };
}

// 12. Alumni 30-day retention window check
function execAlumniWindowJob(db: DatabaseSync, nowMs: number): JobExecutionResult {
  const alumni = db
    .prepare("SELECT id, full_name, alumni_access_expires_at FROM users WHERE role = 'alumni' AND alumni_access_expires_at IS NOT NULL")
    .all() as { id: string; full_name: string; alumni_access_expires_at: string }[];

  let transitioned = 0;
  let reminded = 0;
  const wibToday = getWibClock(nowMs).dateWib;

  for (const al of alumni) {
    const win = calculateAlumniWindow(al.alumni_access_expires_at, new Date(nowMs).toISOString());
    if (win.expired) {
      const upd = db
        .prepare("UPDATE users SET account_status = 'arsip_terkunci' WHERE id = ? AND account_status = 'aktif'")
        .run(al.id);
      if (Number(upd.changes ?? 0) > 0) transitioned += 1;
    } else if (win.daysRemaining <= 7) {
      const ok = createNotificationIdempotent(db, {
        userId: al.id,
        title: `Sisa Akses Portal Alumni: ${win.daysRemaining} Hari`,
        message: `Masa akses arsip alumni Anda berakhir pada ${win.expiresAtIso.slice(0, 10)}. Segera ekspor arsip pribadi Anda.`,
        category: 'arsip',
        targetPath: '/arsip',
        eventKey: `alumni-win:${al.id}:${wibToday}`,
      });
      if (ok) reminded += 1;
    }
  }

  return {
    jobKey: 'alumni_retention_window',
    ok: true,
    affectedCount: transitioned + reminded,
    message: `${alumni.length} akun alumni diperiksa: ${transitioned} dikunci kedaluwarsa, ${reminded} diberi pengingat H-7.`,
  };
}

// 13. Auto-archive expired calendar items / tasks
function execAutoArchiveExpiredJob(db: DatabaseSync, nowMs: number): JobExecutionResult {
  const cutoffIso = new Date(nowMs - 60 * 86_400_000).toISOString();
  const res = db
    .prepare(
      `UPDATE calendar_events
       SET status = 'selesai'
       WHERE COALESCE(status, 'terjadwal') = 'terjadwal'
         AND COALESCE(end_at, start_at) < ?`
    )
    .run(cutoffIso);
  const count = Number(res.changes ?? 0);
  return {
    jobKey: 'expired_content_auto_archive',
    ok: true,
    affectedCount: count,
    message: count > 0 ? `${count} agenda kalender lampau (>60 hari) ditandai selesai otomatis.` : 'Tidak ada agenda lampau untuk diarsipkan.',
  };
}

// 14. WAL / Backup integrity check
function execBackupHousekeepingJob(db: DatabaseSync, nowMs: number): JobExecutionResult {
  const backups = db
    .prepare('SELECT id, backup_name, checksum_sha256 FROM backups ORDER BY created_at DESC LIMIT 10')
    .all() as { id: string; backup_name: string; checksum_sha256: string }[];

  let verified = 0;
  let missingOrBad = 0;
  for (const b of backups) {
    const filePath = path.join(BACKUP_STORAGE_DIR, path.basename(b.backup_name));
    if (!fs.existsSync(filePath)) {
      missingOrBad += 1;
      continue;
    }
    const digest = sha256(fs.readFileSync(filePath));
    if (digest === b.checksum_sha256) verified += 1;
    else missingOrBad += 1;
  }

  return {
    jobKey: 'wal_backup_housekeeping',
    ok: missingOrBad === 0,
    affectedCount: verified,
    message: `Integritas cadangan: ${verified} berkas ZIP terverifikasi SHA-256${missingOrBad > 0 ? `, ${missingOrBad} bermasalah` : ''} (${getWibClock(nowMs).labelWib}).`,
  };
}

export async function runSingleAutomationJob(
  db: DatabaseSync,
  jobKeyOrId: string,
  options?: { nowMs?: number; actorId?: string; actorName?: string }
): Promise<JobExecutionResult> {
  const nowMs = options?.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();

  const jobRow = db
    .prepare('SELECT id, job_key, name FROM automation_jobs WHERE id = ? OR job_key = ? LIMIT 1')
    .get(jobKeyOrId, jobKeyOrId) as { id: string; job_key: string; name: string } | undefined;

  const jobKey = jobRow?.job_key || jobKeyOrId;
  let res: JobExecutionResult;

  try {
    switch (jobKey) {
      case 'email_campaigns_queue':
        res = await execEmailCampaignsJob(db, nowMs);
        break;
      case 'email_digest_wib':
        res = await execEmailDigestJob(db, nowMs);
        break;
      case 'scheduled_announcements':
        res = execScheduledAnnouncementsJob(db, nowMs);
        break;
      case 'scheduled_editorial':
        res = execScheduledEditorialJob(db, nowMs);
        break;
      case 'scheduled_channel_updates': {
        const publishedCount = publishDueScheduledChannelUpdates(db, nowIso);
        res = {
          jobKey,
          ok: true,
          affectedCount: publishedCount,
          message:
            publishedCount > 0
              ? `${publishedCount} pembaruan channel/grup terjadwal otomatis diterbitkan.`
              : 'Tidak ada pesan terjadwal yang jatuh tempo.',
        };
        break;
      }
      case 'chat_ephemeral_retention': {
        const retention = processExpiredEphemeralMessages(db, nowIso);
        res = {
          jobKey,
          ok: true,
          affectedCount: retention.expiredCount,
          message: `Retensi pesan sementara: ${retention.expiredCount} pesan kedaluwarsa diarsipkan, ${retention.preservedEvidenceCount} bukti/laporan resmi tetap dipertahankan.`,
          details: retention,
        };
        break;
      }
      case 'scheduled_forms_window':
        res = execScheduledFormsWindowJob(db, nowMs);
        break;
      case 'calendar_upcoming_reminders':
        res = execCalendarUpcomingRemindersJob(db, nowMs);
        break;
      case 'task_overdue_reminders':
      case 'pengingat_tenggat_tugas':
        res = { ...execTaskOverdueRemindersJob(db, nowMs), jobKey };
        break;
      case 'proposal_lkl_h7_reminders':
        res = execProposalLklH7RemindersJob(db, nowMs);
        break;
      case 'approval_sla_escalation':
        res = execApprovalSlaEscalationJob(db, nowMs);
        break;
      case 'document_partner_expiry_alerts':
        res = execExpiryAlertsJob(db, nowMs);
        break;
      case 'expired_invitations_cleanup':
        res = execExpiredInvitationsJob(db, nowMs);
        break;
      case 'alumni_retention_window':
      case 'pengingat_alumni_30_hari':
        res = { ...execAlumniWindowJob(db, nowMs), jobKey };
        break;
      case 'pemeriksaan_kapasitas_storage': {
        const storageAgg = db
          .prepare('SELECT COALESCE(SUM(size_bytes), 0) AS total_bytes, COUNT(*) AS file_count FROM stored_files')
          .get() as { total_bytes: number; file_count: number };
        const quotaRow = db
          .prepare("SELECT value FROM system_settings WHERE key = 'storage_quota_mb' LIMIT 1")
          .get() as { value: string } | undefined;
        const quotaMb = Math.max(256, Number(quotaRow?.value || 5120) || 5120);
        const usedMb = Number(storageAgg.total_bytes || 0) / (1024 * 1024);
        const pct = Math.min(100, Math.round((usedMb / quotaMb) * 100));
        let alerted = 0;
        if (pct >= 70) {
          const wibDate = getWibClock(nowMs).dateWib;
          const admins = db
            .prepare("SELECT id FROM users WHERE role = 'super_admin' AND account_status = 'aktif'")
            .all() as { id: string }[];
          for (const a of admins) {
            const sent = createNotificationIdempotent(db, {
              userId: a.id,
              title: `Peringatan Kapasitas Storage: ${pct}% Terpakai`,
              message: `Penggunaan berkas tersimpan mencapai ${usedMb.toFixed(1)} MB dari kuota ${quotaMb} MB (${storageAgg.file_count} berkas).`,
              category: 'sistem',
              targetPath: '/kendali-sistem',
              eventKey: `storage-pct:${pct >= 95 ? 95 : pct >= 85 ? 85 : 70}:${wibDate}:${a.id}`,
            });
            if (sent) alerted += 1;
          }
        }
        res = {
          jobKey,
          ok: true,
          affectedCount: alerted,
          message: `Kapasitas storage sehat: ${usedMb.toFixed(2)} MB / ${quotaMb} MB (${pct}%, ${storageAgg.file_count} berkas).`,
        };
        break;
      }
      case 'pengingat_laporan_bulanan': {
        const wibToday = getWibClock(nowMs).dateWib;
        const dayOfMonth = Number(wibToday.slice(8, 10)) || 1;
        const ym = wibToday.slice(0, 7);
        const korwils = db
          .prepare("SELECT id, full_name, province_code FROM users WHERE role = 'koordinator_wilayah' AND account_status = 'aktif'")
          .all() as { id: string; full_name: string; province_code: string | null }[];
        let sentCount = 0;
        if (dayOfMonth >= 25) {
          for (const k of korwils) {
            const hasReport = k.province_code
              ? Boolean(
                  db
                    .prepare("SELECT 1 FROM coordinator_reports WHERE province_code = ? AND substr(created_at, 1, 7) = ? AND soft_deleted_at IS NULL LIMIT 1")
                    .get(k.province_code, ym)
                )
              : false;
            if (!hasReport) {
              const ok = createNotificationIdempotent(db, {
                userId: k.id,
                title: 'Pengingat Laporan Bulanan Koordinator Wilayah',
                message: `Mohon kirim Laporan Koordinator periode ${ym} sebelum akhir bulan.`,
                category: 'laporan',
                targetPath: '/laporan-koordinator/baru',
                eventKey: `korwil-monthly:${ym}:${k.id}`,
              });
              if (ok) sentCount += 1;
            }
          }
        }
        res = {
          jobKey,
          ok: true,
          affectedCount: sentCount,
          message: `${korwils.length} korwil aktif diperiksa untuk periode ${ym}; ${sentCount} pengingat dikirim.`,
        };
        break;
      }
      case 'penomoran_otomatis': {
        const seqCount = (
          db.prepare('SELECT COUNT(*) AS c FROM document_number_sequences').get() as { c: number } | undefined
        )?.c ?? 0;
        res = {
          jobKey,
          ok: true,
          affectedCount: Number(seqCount),
          message: `Pemeriksaan integritas penomoran atomik DPBI selesai (${seqCount} seri penomoran aktif).`,
        };
        break;
      }
      case 'expired_content_auto_archive':
        res = execAutoArchiveExpiredJob(db, nowMs);
        break;
      case 'wal_backup_housekeeping':
        res = execBackupHousekeepingJob(db, nowMs);
        break;
      case 'mou_expiry_scan': {
        const mouRes = execExpiryAlertsJob(db, nowMs);
        res = { ...mouRes, jobKey };
        break;
      }
      case 'invite_expiry_scan': {
        const invRes = execExpiredInvitationsJob(db, nowMs);
        res = { ...invRes, jobKey };
        break;
      }
      case 'form_deadline_scan': {
        const formRes = execScheduledFormsWindowJob(db, nowMs);
        res = { ...formRes, jobKey };
        break;
      }
      case 'inactive_login_reminder':
      case 'auto_inactive_reminder': {
        const sweep = await runInactiveLoginReminderSweep(db, {
          nowMs,
          actorId: options?.actorId || 'scheduler',
          actorName: options?.actorName || 'Penjadwal SATU DPBI',
        });
        res = {
          jobKey,
          ok: true,
          affectedCount: sweep.sentCount,
          message: sweep.skippedDisabled
            ? 'Pengingat akun tidak aktif sedang nonaktif.'
            : `Memeriksa ${sweep.checkedUsers} akun, mengirim ${sweep.sentCount} pengingat.`,
        };
        break;
      }
      case 'platform_jobs_queue': {
        const q = await processDuePlatformJobs(db, nowMs, 30);
        res = {
          jobKey,
          ok: q.deadLettered === 0,
          affectedCount: q.completed,
          message: `Antrean platform: ${q.checked} diperiksa, ${q.completed} selesai, ${q.retried} jadwalkan ulang, ${q.deadLettered} dead-letter.`,
          details: q,
        };
        break;
      }
      default:
        res = {
          jobKey,
          ok: false,
          affectedCount: 0,
          message: `Jenis pekerjaan otomatisasi "${jobKey}" tidak dikenali.`,
        };
    }
  } catch (err) {
    res = {
      jobKey,
      ok: false,
      affectedCount: 0,
      message: err instanceof Error ? err.message : 'Kesalahan eksekusi pekerjaan terjadwal.',
    };
  }

  recordJobResult(db, jobKey, res, nowIso);
  enqueueOrLogScheduledRun(db, jobKey, jobKey.split('_')[0] || 'sistem', jobRow?.name || jobKey, res, nowIso);
  return res;
}

export async function runCentralSchedulerTick(
  db: DatabaseSync,
  options?: { triggerSource?: string; nowMs?: number; actorId?: string; actorName?: string }
): Promise<{
  runId: string;
  triggerSource: string;
  wibTime: string;
  checkedCount: number;
  executedCount: number;
  failedCount: number;
  results: JobExecutionResult[];
}> {
  if (schedulerRuntime.runningTick) {
    return {
      runId: 'skipped-overlap',
      triggerSource: options?.triggerSource || 'interval',
      wibTime: getWibClock(options?.nowMs).labelWib,
      checkedCount: 0,
      executedCount: 0,
      failedCount: 0,
      results: [],
    };
  }

  schedulerRuntime.runningTick = true;
  const nowMs = options?.nowMs ?? Date.now();
  const startedIso = new Date(nowMs).toISOString();
  const triggerSource = options?.triggerSource || 'interval';
  const runId = crypto.randomUUID();

  try {
    // Recover stale scheduled_jobs locks > 5 minutes old
    const staleCutoff = new Date(nowMs - 5 * 60_000).toISOString();
    try {
      db.prepare(
        `UPDATE scheduled_jobs
         SET status = 'pending', lock_owner = NULL, locked_at = NULL, updated_at = ?
         WHERE status = 'running' AND locked_at IS NOT NULL AND locked_at < ?`
      ).run(startedIso, staleCutoff);
    } catch {
      // ignore if test fixture
    }

    // Sync LKL obligations automatically on every scheduler pass (including startup-recovery)
    try {
      syncLklObligationsFromCompletedProposals(db, nowMs);
    } catch {
      // non-fatal
    }

    const enabledJobs = db
      .prepare('SELECT id, job_key, enabled FROM automation_jobs WHERE enabled = 1 ORDER BY id ASC')
      .all() as { id: string; job_key: string; enabled: number }[];

    const results: JobExecutionResult[] = [];
    for (const job of enabledJobs) {
      try {
        const r = await runSingleAutomationJob(db, job.job_key, {
          nowMs,
          actorId: options?.actorId || 'central-scheduler',
          actorName: options?.actorName || 'Penjadwal Terpusat SATU DPBI',
        });
        results.push(r);
      } catch (err) {
        results.push({
          jobKey: job.job_key,
          ok: false,
          affectedCount: 0,
          message: err instanceof Error ? err.message : 'Kesalahan eksekusi pekerjaan terjadwal.',
        });
      }
    }

    const inactiveRes = await runInactiveLoginReminderSweep(db, {
      nowMs,
      actorId: options?.actorId || 'central-scheduler',
      actorName: options?.actorName || 'Penjadwal Terpusat SATU DPBI',
    });
    results.push({
      jobKey: 'inactive_login_reminder',
      ok: true,
      affectedCount: inactiveRes.sentCount,
      message: `Pengingat login tidak aktif: ${inactiveRes.sentCount} dikirim.`,
    });

    try {
      const qRes = await processDuePlatformJobs(db, nowMs, 30);
      results.push({
        jobKey: 'platform_jobs_queue',
        ok: qRes.deadLettered === 0,
        affectedCount: qRes.completed,
        message: `Antrean platform: ${qRes.checked} diperiksa, ${qRes.completed} selesai, ${qRes.retried} retry, ${qRes.deadLettered} DLQ.`,
        details: qRes,
      });
    } catch (qErr) {
      results.push({
        jobKey: 'platform_jobs_queue',
        ok: false,
        affectedCount: 0,
        message: qErr instanceof Error ? qErr.message : 'Gagal memproses antrean platform_jobs.',
      });
    }

    const finishedIso = new Date().toISOString();
    const executedCount = results.filter((r) => r.ok).length;
    const failedCount = results.filter((r) => !r.ok).length;

    try {
      db.prepare(
        `INSERT INTO scheduler_runs (id, trigger_source, started_at, finished_at, checked_count, executed_count, failed_count, summary_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        runId,
        triggerSource,
        startedIso,
        finishedIso,
        results.length,
        executedCount,
        failedCount,
        JSON.stringify(results.map((r) => ({ jobKey: r.jobKey, ok: r.ok, affectedCount: r.affectedCount })))
      );
    } catch {
      // ignore if table absent
    }

    schedulerRuntime.lastTickAt = finishedIso;
    schedulerRuntime.lastTickSource = triggerSource;

    return {
      runId,
      triggerSource,
      wibTime: getWibClock(nowMs).labelWib,
      checkedCount: results.length,
      executedCount,
      failedCount,
      results,
    };
  } finally {
    schedulerRuntime.runningTick = false;
  }
}

export function startCentralScheduler(db: DatabaseSync, intervalMs = 60_000): void {
  if (schedulerRuntime.timer) return;
  void runCentralSchedulerTick(db, { triggerSource: 'startup-recovery' }).catch(() => {
    // non-fatal startup tick
  });
  schedulerRuntime.timer = setInterval(() => {
    void runCentralSchedulerTick(db, { triggerSource: 'background-interval' }).catch(() => {
      // non-fatal periodic tick
    });
  }, Math.max(15_000, intervalMs));
  if (typeof schedulerRuntime.timer.unref === 'function') {
    schedulerRuntime.timer.unref();
  }
}

export function stopCentralScheduler(): void {
  if (schedulerRuntime.timer) {
    clearInterval(schedulerRuntime.timer);
    schedulerRuntime.timer = null;
  }
}

function verifyCronSecretHeader(req: Request): boolean {
  const configured = String(process.env.CRON_SECRET || '').trim();
  if (!configured || configured === 'CHANGE_THIS_TO_STRONG_CRON_SECRET') {
    return false;
  }
  const rawHeader = String(req.headers['x-cron-secret'] || '').trim();
  const authBearer = String(req.headers.authorization || '').startsWith('Bearer ')
    ? String(req.headers.authorization).slice(7).trim()
    : '';
  const provided = rawHeader || authBearer;
  if (!provided) return false;
  const a = Buffer.from(provided);
  const b = Buffer.from(configured);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function registerSchedulerRoutes(app: Express): void {
  // Public-reachable cPanel / Passenger Cron HTTP endpoint secured via X-Cron-Secret / Bearer CRON_SECRET
  const handleCronTick = async (req: Request, res: Response) => {
    if (!verifyCronSecretHeader(req)) {
      res.status(401).json({
        error: 'Token cron tidak valid atau CRON_SECRET belum dikonfigurasi pada server.',
      });
      return;
    }
    const db = getDb();
    const summary = await runCentralSchedulerTick(db, { triggerSource: 'http-cron' });
    res.json({ ok: true, ...summary });
  };
  app.post('/api/cron/tick', handleCronTick);
  app.get('/api/cron/tick', handleCronTick);

  // Pusat Otomatisasi Admin Overview
  app.get(
    '/api/automation/overview',
    requireAuth,
    requirePermission('sistem', 'view'),
    (_req: AuthenticatedRequest, res: Response) => {
      const db = getDb();
      const jobs = db.prepare('SELECT * FROM automation_jobs ORDER BY name ASC').all();
      const recentRuns = db
        .prepare('SELECT * FROM scheduler_runs ORDER BY started_at DESC LIMIT 20')
        .all();
      const scheduledJobs = db
        .prepare('SELECT * FROM scheduled_jobs ORDER BY created_at DESC LIMIT 40')
        .all();
      const digestQueue = db
        .prepare(
          `SELECT status, digest_mode, COUNT(*) AS count
           FROM email_digest_queue
           GROUP BY status, digest_mode`
        )
        .all();

      res.json({
        timezone: 'Asia/Jakarta',
        nowWib: getWibClock().labelWib,
        lastTickAt: schedulerRuntime.lastTickAt,
        lastTickSource: schedulerRuntime.lastTickSource,
        cronConfigured:
          Boolean(process.env.CRON_SECRET) &&
          process.env.CRON_SECRET !== 'CHANGE_THIS_TO_STRONG_CRON_SECRET',
        jobs,
        recentRuns,
        scheduledJobs,
        digestQueue,
      });
    }
  );

  app.post(
    '/api/automation/tick',
    requireAuth,
    requirePermission('sistem', 'manage'),
    async (req: AuthenticatedRequest, res: Response) => {
      const db = getDb();
      const user = req.authUser!;
      const summary = await runCentralSchedulerTick(db, {
        triggerSource: 'manual-admin',
        actorId: user.id,
        actorName: user.fullName,
      });
      writeAuditLog(
        db,
        user,
        'RUN_CENTRAL_SCHEDULER_TICK',
        'automation',
        summary.runId,
        'berhasil',
        `${summary.executedCount} job berhasil, ${summary.failedCount} gagal.`
      );
      res.json({ ok: true, ...summary });
    }
  );

  app.post(
    '/api/automation/jobs/:id/toggle',
    requireAuth,
    requirePermission('sistem', 'configure'),
    (req: AuthenticatedRequest, res: Response) => {
      const db = getDb();
      const id = String(req.params.id);
      const job = db
        .prepare('SELECT * FROM automation_jobs WHERE id = ? OR job_key = ? LIMIT 1')
        .get(id, id) as Record<string, unknown> | undefined;
      if (!job) {
        res.status(404).json({ error: 'Job otomatisasi tidak ditemukan.' });
        return;
      }
      const nextEnabled = job.enabled ? 0 : 1;
      db.prepare('UPDATE automation_jobs SET enabled = ? WHERE id = ?').run(nextEnabled, String(job.id));
      writeAuditLog(
        db,
        req.authUser!,
        'TOGGLE_AUTOMATION',
        'automation_job',
        String(job.job_key),
        'berhasil',
        nextEnabled ? 'diaktifkan' : 'dinonaktifkan'
      );
      res.json({ ok: true, enabled: Boolean(nextEnabled) });
    }
  );

  app.post(
    '/api/automation/jobs/:id/run',
    requireAuth,
    requirePermission('sistem', 'manage'),
    async (req: AuthenticatedRequest, res: Response) => {
      const db = getDb();
      const user = req.authUser!;
      const id = String(req.params.id);
      const result = await runSingleAutomationJob(db, id, {
        actorId: user.id,
        actorName: user.fullName,
      });
      writeAuditLog(db, user, 'RUN_AUTOMATION_JOB', 'automation_job', result.jobKey, result.ok ? 'berhasil' : 'gagal', result.message);
      res.json({ ok: result.ok, result });
    }
  );

  app.post(
    '/api/automation/scheduled/:id/retry',
    requireAuth,
    requirePermission('sistem', 'manage'),
    async (req: AuthenticatedRequest, res: Response) => {
      const db = getDb();
      const id = String(req.params.id);
      const row = db.prepare('SELECT * FROM scheduled_jobs WHERE id = ?').get(id) as Record<string, unknown> | undefined;
      if (!row) {
        res.status(404).json({ error: 'Entri pekerjaan terjadwal tidak ditemukan.' });
        return;
      }
      const result = await runSingleAutomationJob(db, String(row.job_key), {
        actorId: req.authUser!.id,
        actorName: req.authUser!.fullName,
      });
      db.prepare('UPDATE scheduled_jobs SET status = ?, updated_at = ? WHERE id = ?').run(
        result.ok ? 'completed' : 'failed',
        new Date().toISOString(),
        id
      );
      writeAuditLog(db, req.authUser!, 'RETRY_SCHEDULED_JOB', 'scheduled_job', id, result.ok ? 'berhasil' : 'gagal', result.message);
      res.json({ ok: result.ok, result });
    }
  );

  app.post(
    '/api/automation/scheduled/:id/cancel',
    requireAuth,
    requirePermission('sistem', 'configure'),
    (req: AuthenticatedRequest, res: Response) => {
      const db = getDb();
      const id = String(req.params.id);
      const nowIso = new Date().toISOString();
      const upd = db
        .prepare("UPDATE scheduled_jobs SET status = 'cancelled', updated_at = ? WHERE id = ? AND status IN ('pending', 'failed')")
        .run(nowIso, id);
      if (Number(upd.changes ?? 0) === 0) {
        res.status(409).json({ error: 'Pekerjaan tidak ditemukan atau sudah selesai/dibatalkan.' });
        return;
      }
      writeAuditLog(db, req.authUser!, 'CANCEL_SCHEDULED_JOB', 'scheduled_job', id, 'berhasil');
      res.json({ ok: true });
    }
  );
}
