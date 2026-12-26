import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import cookieParser from 'cookie-parser';

const TEMP_DATA_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'satu-dpbi-test-'));
process.env.DEMO_MODE = 'true';
process.env.NODE_ENV = 'test';
process.env.SATU_DPBI_DATA_ROOT = TEMP_DATA_ROOT;

const { getDb, resetDbConnection } = await import('./db');
const { ensureSeeded } = await import('./seed');
const { registerCoreRoutes } = await import('./routes');
const { registerModuleRoutes } = await import('./routes_modules');
const { registerWorkflowAndEmailRoutes } = await import('./routes_workflow_email');
const { registerProgramAndCorrespondenceRoutes } = await import('./routes_programs_correspondence');
const { registerAddendumRoutes } = await import('./routes_addendum');
const { requireNotInMaintenance, requireSafeOrigin } = await import('./security');

let server: http.Server;
let baseUrl = '';

async function requestApi(
  urlPath: string,
  options: {
    method?: string;
    cookie?: string;
    body?: unknown;
    headers?: Record<string, string>;
  } = {}
): Promise<{
  status: number;
  json: Record<string, unknown> | null;
  text: string;
  setCookie: string | null;
  cookies: string[];
  retryAfter: string | null;
}> {
  const headers: Record<string, string> = {
    ...(options.headers || {}),
  };
  if (options.cookie) {
    headers.cookie = options.cookie;
  }
  let bodyStr: string | undefined;
  if (options.body !== undefined) {
    headers['content-type'] = 'application/json';
    bodyStr = JSON.stringify(options.body);
  }
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method: options.method || 'GET',
    headers,
    body: bodyStr,
  });
  const text = await res.text();
  let json: Record<string, unknown> | null = null;
  try {
    json = JSON.parse(text) as Record<string, unknown>;
  } catch {
    json = null;
  }
  const rawSetCookies =
    typeof (res.headers as unknown as { getSetCookie?: () => string[] }).getSetCookie === 'function'
      ? (res.headers as unknown as { getSetCookie: () => string[] }).getSetCookie()
      : res.headers.get('set-cookie')
      ? [res.headers.get('set-cookie')!]
      : [];
  const cookies = rawSetCookies.map((c) => c.split(';')[0]).filter(Boolean);
  const cookiePair = cookies[0] || null;
  return { status: res.status, json, text, setCookie: cookiePair, cookies, retryAfter: res.headers.get('retry-after') };
}

async function loginAs(email: string, password = 'Simulasi2026!'): Promise<string> {
  const res = await requestApi('/api/auth/login', {
    method: 'POST',
    body: { email, password },
  });
  assert.equal(res.status, 200, `Login failed for ${email}: ${res.text}`);
  if (res.json?.requiresOtp) {
    const challengeId = String(res.json.challengeId || '');
    const otpCode = String(res.json.sandboxOtpPreview || '');
    assert.ok(challengeId && otpCode.length === 6, `Expected OTP challenge + sandbox preview for ${email}: ${res.text}`);
    const verifyRes = await requestApi('/api/auth/verify-otp', {
      method: 'POST',
      body: { challengeId, otpCode },
    });
    assert.equal(verifyRes.status, 200, `OTP verify failed for ${email}: ${verifyRes.text}`);
    assert.ok(verifyRes.setCookie, `Expected session cookie after OTP verify for ${email}`);
    return verifyRes.setCookie!;
  }
  assert.ok(res.setCookie, `Expected session cookie for ${email}`);
  return res.setCookie!;
}

before(async () => {
  const db = getDb();
  ensureSeeded(db);

  const app = express();
  app.use(express.json({ limit: '10mb' }));
  app.use(cookieParser());
  app.use('/api', requireSafeOrigin);
  app.use('/api', requireNotInMaintenance);
  registerCoreRoutes(app);
  registerModuleRoutes(app);
  registerWorkflowAndEmailRoutes(app);
  registerProgramAndCorrespondenceRoutes(app);
  registerAddendumRoutes(app);

  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (addr && typeof addr === 'object') {
        baseUrl = `http://127.0.0.1:${addr.port}`;
      }
      resolve();
    });
  });
});

after(async () => {
  if (server) {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  resetDbConnection();
  fs.rmSync(TEMP_DATA_ROOT, { recursive: true, force: true });
});

test('Auth, session policy bounds (<= 24h), admin session inspection/revocation, and login failure lockout', async () => {
  const superCookie = await loginAs('superadmin@simulasi.dpbi.or.id');
  const dutaCookie = await loginAs('duta.jabar@simulasi.dpbi.or.id');

  // Verify Duta session works
  const meDuta = await requestApi('/api/auth/me', { cookie: dutaCookie });
  assert.equal(meDuta.status, 200);

  // Reject session_ttl_hours > 24
  const badTtl = await requestApi('/api/system/settings', {
    method: 'PATCH',
    cookie: superCookie,
    body: { settings: { session_ttl_hours: '48' } },
  });
  assert.equal(badTtl.status, 422);

  // Accept valid session_ttl_hours <= 24
  const okTtl = await requestApi('/api/system/settings', {
    method: 'PATCH',
    cookie: superCookie,
    body: { settings: { session_ttl_hours: '12' } },
  });
  assert.equal(okTtl.status, 200);

  // Super Admin inspects active sessions for usr-duta-jabar
  const listSess = await requestApi('/api/settings/users/usr-duta-jabar/sessions', {
    cookie: superCookie,
  });
  assert.equal(listSess.status, 200);
  const sessionsArr = listSess.json?.sessions as unknown[];
  assert.ok(Array.isArray(sessionsArr) && sessionsArr.length >= 1);

  // Super Admin revokes all active sessions of usr-duta-jabar
  const revokeSess = await requestApi('/api/settings/users/usr-duta-jabar/sessions', {
    method: 'DELETE',
    cookie: superCookie,
  });
  assert.equal(revokeSess.status, 200);
  assert.ok(Number(revokeSess.json?.revokedCount || 0) >= 1);

  // Old Duta token is immediately rejected (419 session revoked)
  const afterRevoke = await requestApi('/api/auth/me', { cookie: dutaCookie });
  assert.equal(afterRevoke.status, 419);

  // Audit log records ADMIN_REVOKE_USER_SESSIONS
  const db = getDb();
  const auditRevoke = db
    .prepare("SELECT action, target_id FROM audit_logs WHERE action = 'ADMIN_REVOKE_USER_SESSIONS' AND target_id = 'usr-duta-jabar'")
    .get() as { action: string; target_id: string } | undefined;
  assert.equal(auditRevoke?.action, 'ADMIN_REVOKE_USER_SESSIONS');

  // Wrong password attempts log LOGIN_FAILED and trigger 429 throttle on 6th attempt
  const throttleEmail = 'duta.jateng@simulasi.dpbi.or.id';
  for (let i = 0; i < 5; i += 1) {
    const fail = await requestApi('/api/auth/login', {
      method: 'POST',
      body: { email: throttleEmail, password: 'WrongPassword123!' },
    });
    assert.equal(fail.status, 401);
  }
  const locked = await requestApi('/api/auth/login', {
    method: 'POST',
    body: { email: throttleEmail, password: 'WrongPassword123!' },
  });
  assert.equal(locked.status, 429);

  const loginFailedAudit = db
    .prepare("SELECT COUNT(*) AS c FROM audit_logs WHERE action = 'LOGIN_FAILED' AND target_id = ?")
    .get(throttleEmail) as { c: number };
  assert.ok(loginFailedAudit.c >= 5);
});

test('IDOR & RBAC enforce user and province boundaries strictly', async () => {
  const dutaJabarCookie = await loginAs('duta.jabar@simulasi.dpbi.or.id');
  const korwilJabarCookie = await loginAs('korwil.jabar@simulasi.dpbi.or.id');
  const superCookie = await loginAs('superadmin@simulasi.dpbi.or.id');

  // Duta Jabar cannot view foreign proposal versions (prop-2 belongs to Duta Jateng)
  const foreignVersions = await requestApi('/api/proposals/prop-2/versions', { cookie: dutaJabarCookie });
  assert.equal(foreignVersions.status, 403);

  // Duta Jabar cannot revise foreign proposal (prop-3 is perlu_revisi owned by Bali)
  const foreignRevise = await requestApi('/api/proposals/prop-3/revise', {
    method: 'POST',
    cookie: dutaJabarCookie,
    body: { changeNote: 'Percobaan IDOR' },
  });
  assert.equal(foreignRevise.status, 403);

  // Duta Jabar cannot access a private document restricted to koordinator_ke_atas
  const db = getDb();
  const restrictedFileId = 'file-korwil-only-test';
  db.prepare(
    `INSERT INTO stored_files (id, original_name, stored_name, mime_type, size_bytes, checksum_sha256, module, uploaded_by, is_archived, created_at)
     VALUES (?, 'rahasia-korwil.pdf', 'rahasia-korwil.pdf', 'application/pdf', 128, 'abc123', 'dokumen', 'usr-super', 0, ?)`
  ).run(restrictedFileId, new Date().toISOString());
  db.prepare(
    `INSERT INTO documents (id, document_number, title, category, owner_name, issuer_name, issued_date, status, version, access_level, file_id, file_name, file_size_bytes, notes, created_at)
     VALUES ('doc-korwil-only', 'DPBI/DOC/2026/9099', 'Panduan Internal Korwil', 'SOP', 'Pusat', 'Super Admin', '2026-11-01', 'berlaku', '1.0', 'koordinator_ke_atas', ?, 'rahasia-korwil.pdf', 128, '', ?)`
  ).run(restrictedFileId, new Date().toISOString());

  const foreignFile = await requestApi(`/api/files/${restrictedFileId}`, { cookie: dutaJabarCookie });
  assert.equal(foreignFile.status, 403);

  // Duta Jabar cannot update foreign task (tgs-3 assigned to usr-pengurus in province 51)
  const foreignTask = await requestApi('/api/tasks/tgs-3', {
    method: 'PATCH',
    cookie: dutaJabarCookie,
    body: { status: 'selesai' },
  });
  assert.equal(foreignTask.status, 403);

  // Duta Jabar cannot access export bundle (lacks arsip:export), Email Center, or Approval Center
  const expBundle = await requestApi('/api/export/bundle?scope=proposals', { cookie: dutaJabarCookie });
  assert.equal(expBundle.status, 403);

  const emailView = await requestApi('/api/email/overview', { cookie: dutaJabarCookie });
  assert.equal(emailView.status, 403);

  const approvalView = await requestApi('/api/approval-center', { cookie: dutaJabarCookie });
  assert.equal(approvalView.status, 403);

  // Korwil Jabar ('32') receives 403 on cross-province actions (Jateng '33' & Bali '51')
  const crossPropEdit = await requestApi('/api/proposals/prop-2', {
    method: 'PATCH',
    cookie: korwilJabarCookie,
    body: { title: 'Edit Lintas Provinsi' },
  });
  assert.equal(crossPropEdit.status, 403);

  const crossPropDecide = await requestApi('/api/proposals/prop-2/decide', {
    method: 'POST',
    cookie: korwilJabarCookie,
    body: { decision: 'perlu_revisi', note: 'Coba lintas wilayah' },
  });
  assert.equal(crossPropDecide.status, 403);

  const crossLklReview = await requestApi('/api/lkl/lkl-2/review', {
    method: 'POST',
    cookie: korwilJabarCookie,
    body: { decision: 'diterima', note: 'Coba review Jateng' },
  });
  assert.equal(crossLklReview.status, 403);

  const crossPersVerify = await requestApi('/api/personnel/pers-9/verify', {
    method: 'POST',
    cookie: korwilJabarCookie,
    body: { status: 'perlu_perbaikan', note: 'Coba verifikasi Jateng' },
  });
  assert.equal(crossPersVerify.status, 403);

  // Cross-province location exception decide blocked
  const exRes = await requestApi('/api/location/exceptions', {
    method: 'POST',
    cookie: korwilJabarCookie,
    body: { provinceCode: '51', reason: 'Perjalanan dinas ke Bali', validUntil: '2026-12-31' },
  });
  assert.equal(exRes.status, 201);
  const exId = String(exRes.json?.id);

  // Grant temporary wilayah:manage to Korwil Jabar and verify Korwil STILL cannot decide Bali ('51') exception
  await requestApi('/api/organization/delegations', {
    method: 'POST',
    cookie: superCookie,
    body: {
      delegateUserId: 'usr-korwil-jabar',
      module: 'wilayah',
      action: 'manage',
      provinceCode: '32',
      startsAt: '2026-01-01T00:00:00Z',
      endsAt: '2027-12-31T23:59:59Z',
      reason: 'Mandat khusus wilayah Jabar',
    },
  });
  const crossLocEx = await requestApi(`/api/location/exceptions/${exId}/decide`, {
    method: 'POST',
    cookie: korwilJabarCookie,
    body: { decision: 'disetujui' },
  });
  assert.equal(crossLocEx.status, 403);

  // Delegation creation validation: startsAt >= endsAt rejected with 422
  const invalidDel = await requestApi('/api/organization/delegations', {
    method: 'POST',
    cookie: superCookie,
    body: {
      delegateUserId: 'usr-wakil',
      module: 'proposal',
      action: 'review',
      startsAt: '2026-12-10T00:00:00Z',
      endsAt: '2026-12-01T00:00:00Z',
      reason: 'Rentang tanggal terbalik',
    },
  });
  assert.equal(invalidDel.status, 422);
});

test('End-to-end connected workflow: Duplicate check -> Proposal Approval -> Calendar & 4 Tasks -> LKL Revision & Approval -> Coordinator Revise -> Approval Center Invite -> Analytics', async () => {
  const dutaJabarCookie = await loginAs('duta.jabar@simulasi.dpbi.or.id');
  const korwilJabarCookie = await loginAs('korwil.jabar@simulasi.dpbi.or.id');
  const pengurusCookie = await loginAs('pengurus.budaya@simulasi.dpbi.or.id');
  const superCookie = await loginAs('superadmin@simulasi.dpbi.or.id');

  // 1. Duta creates a Proposal in Jabar ('32')
  const createProp = await requestApi('/api/proposals', {
    method: 'POST',
    cookie: dutaJabarCookie,
    body: {
      title: 'Festival Aksara Sunda Pelajar Terpadu',
      bidang: 'Kebudayaan',
      category: 'Lokakarya / Literasi Pelajar',
      riskLevel: 'sedang',
      usesDpbiIdentity: true,
      externalPermitNeeded: false,
      objective: 'Menguatkan literasi aksara Sunda pelajar Bogor dan Bandung.',
      targetAudience: 'Pelajar SMA/SMK Jawa Barat',
      eventDate: '2026-12-15',
      eventTime: '09:00 WIB',
      location: 'Aula Dinas Pendidikan Kota Bandung',
      estimatedParticipants: 90,
      activityMode: 'luring',
    },
  });
  assert.equal(createProp.status, 201);
  const propId = String(createProp.json?.id);

  // 2. Duplicate check detects matching title/date
  const dupCheck = await requestApi(
    `/api/proposals/check-duplicate?title=${encodeURIComponent('Festival Aksara Sunda')}&eventDate=2026-12-15&provinceCode=32`,
    { cookie: dutaJabarCookie }
  );
  assert.equal(dupCheck.status, 200);
  const dups = (dupCheck.json?.duplicates as { id: string }[]) || [];
  assert.ok(dups.some((d) => d.id === propId));

  // 3. Pengurus Nasional approves the Proposal -> creates 1 Calendar event + 4 Checklist Tasks
  const approveProp = await requestApi(`/api/proposals/${propId}/decide`, {
    method: 'POST',
    cookie: pengurusCookie,
    body: { decision: 'disetujui', note: 'Disetujui untuk pelaksanaan resmi wilayah Jawa Barat.' },
  });
  assert.equal(approveProp.status, 200);
  const workflowEffects = approveProp.json?.workflowEffects as { eventId: string; createdTaskIds: string[] };
  assert.ok(workflowEffects?.eventId);
  assert.equal(workflowEffects.createdTaskIds.length, 4);

  const db = getDb();
  const calEventBefore = db
    .prepare('SELECT id, start_at, location FROM calendar_events WHERE proposal_id = ?')
    .get(propId) as { id: string; start_at: string; location: string } | undefined;
  assert.ok(calEventBefore);
  assert.equal(calEventBefore.location, 'Aula Dinas Pendidikan Kota Bandung');

  // 4. Patch proposal date/location (by Koordinator Wilayah 32 with proposal:edit) syncs Calendar event automatically
  const patchProp = await requestApi(`/api/proposals/${propId}`, {
    method: 'PATCH',
    cookie: korwilJabarCookie,
    body: {
      eventDate: '2026-12-18',
      location: 'Gedung Sate Aula Barat Bandung',
    },
  });
  assert.equal(patchProp.status, 200);
  const calEventAfter = db
    .prepare('SELECT start_at, location FROM calendar_events WHERE proposal_id = ?')
    .get(propId) as { start_at: string; location: string };
  assert.ok(calEventAfter.start_at.startsWith('2026-12-18'));
  assert.equal(calEventAfter.location, 'Gedung Sate Aula Barat Bandung');

  // 5. Submitting LKL linked to non-approved proposal (prop-2 is pending) must fail with 422
  const badLkl = await requestApi('/api/lkl', {
    method: 'POST',
    cookie: superCookie,
    body: {
      activityName: 'Uji LKL Proposal Belum Disetujui',
      proposalId: 'prop-2',
      eventDate: '2026-12-06',
      summary: 'Tidak boleh lolos sebelum proposal disetujui.',
    },
  });
  assert.equal(badLkl.status, 422);

  // 6. Duta submits LKL linked to approved proposal -> Korwil sends perlu_revisi -> Duta revises -> Korwil approves -> linked dokumentasi/pelaporan Tasks become selesai
  const createLkl = await requestApi('/api/lkl', {
    method: 'POST',
    cookie: dutaJabarCookie,
    body: {
      activityName: 'Laporan Pelaksanaan Festival Aksara Sunda',
      proposalId: propId,
      provinceCode: '32',
      regency: 'Kota Bandung',
      venueName: 'Gedung Sate Aula Barat Bandung',
      eventDate: '2026-12-18',
      category: 'Lokakarya / Literasi Pelajar',
      activityMode: 'luring',
      participantCount: 94,
      summary: 'Kegiatan berlangsung tertib dengan 94 pelajar hadir.',
      outcomes: 'Terbentuk 3 sanggar aksara pelajar.',
    },
  });
  assert.equal(createLkl.status, 201);
  const lklId = String(createLkl.json?.id);

  const reqReviseLkl = await requestApi(`/api/lkl/${lklId}/review`, {
    method: 'POST',
    cookie: korwilJabarCookie,
    body: { decision: 'perlu_revisi', note: 'Mohon tambahkan rincian tindak lanjut pascakegiatan.' },
  });
  assert.equal(reqReviseLkl.status, 200);

  const reviseLkl = await requestApi(`/api/lkl/${lklId}/revise`, {
    method: 'POST',
    cookie: dutaJabarCookie,
    body: {
      summary: 'Kegiatan berlangsung tertib dengan 94 pelajar hadir dan 2 pendamping dewasa.',
      followUp: 'Pendampingan lanjutan daring 2 minggu pascakegiatan.',
      participantCount: 95,
    },
  });
  assert.equal(reviseLkl.status, 200);
  assert.equal(reviseLkl.json?.version, 2);

  const approveLkl = await requestApi(`/api/lkl/${lklId}/review`, {
    method: 'POST',
    cookie: korwilJabarCookie,
    body: { decision: 'diterima', note: 'Revisi lengkap dan diterima.' },
  });
  assert.equal(approveLkl.status, 200);

  const completedTasks = db
    .prepare("SELECT category, status, lkl_id FROM tasks WHERE proposal_id = ? AND category IN ('dokumentasi', 'pelaporan')")
    .all(propId) as { category: string; status: string; lkl_id: string | null }[];
  assert.equal(completedTasks.length, 2);
  for (const t of completedTasks) {
    assert.equal(t.status, 'selesai');
    assert.equal(t.lkl_id, lklId);
  }

  // 7. Coordinator report perlu_revisi -> Korwil revises via /api/coordinator-reports/:id/revise
  const createCoord = await requestApi('/api/coordinator-reports', {
    method: 'POST',
    cookie: korwilJabarCookie,
    body: {
      reportType: 'bulanan',
      provinceCode: '32',
      periodLabel: 'November 2026',
      personnelCondition: 'Semua Duta aktif dan sehat.',
      activitiesSummary: 'Rekapitulasi awal kegiatan November.',
    },
  });
  assert.equal(createCoord.status, 201);
  const coordId = String(createCoord.json?.id);

  const returnCoord = await requestApi(`/api/coordinator-reports/${coordId}/review`, {
    method: 'POST',
    cookie: superCookie,
    body: { decision: 'perlu_revisi', note: 'Lengkapi rencana tindak lanjut Desember.' },
  });
  assert.equal(returnCoord.status, 200);

  const reviseCoord = await requestApi(`/api/coordinator-reports/${coordId}/revise`, {
    method: 'POST',
    cookie: korwilJabarCookie,
    body: {
      activitiesSummary: 'Rekapitulasi lengkap 5 kegiatan pelajar Jawa Barat bulan November.',
      followUpPlan: 'Finalisasi evaluasi kinerja Duta sebelum 20 Desember.',
    },
  });
  assert.equal(reviseCoord.status, 200);
  assert.equal(reviseCoord.json?.version, 2);

  // 8. Approval Center approving account_request creates usable 72h one-time invite token
  const approveAccReq = await requestApi('/api/approval-center/account_request/req-1/action', {
    method: 'POST',
    cookie: superCookie,
    body: { action: 'approve', reason: 'Disetujui melalui Pusat Persetujuan Terpadu' },
  });
  assert.equal(approveAccReq.status, 200);
  const inviteToken = String(approveAccReq.json?.inviteToken || '');
  assert.ok(inviteToken.length >= 32);

  const acceptInvite = await requestApi('/api/auth/accept-invitation', {
    method: 'POST',
    body: { token: inviteToken, password: 'AktivasiDuta2026!' },
  });
  assert.equal(acceptInvite.status, 200);

  // 9. Dashboard time window analytics respects days=7|30|90
  for (const days of [7, 30, 90] as const) {
    const dash = await requestApi(`/api/dashboard?days=${days}`, { cookie: superCookie });
    assert.equal(dash.status, 200);
    const analytics = dash.json?.analytics as Record<string, unknown>;
    assert.equal(analytics?.daysWindow, days);
    assert.ok(Number(analytics?.approvedProposalsInWindow || 0) >= 1);
    assert.ok(Array.isArray(analytics?.contributionBadges));
  }
});

test('Email Center: deduplicated audience preview, placeholder validation, sandbox_outbox send, schedule cancel, retry, and CSV formula protection', async () => {
  const superCookie = await loginAs('superadmin@simulasi.dpbi.or.id');
  const pengurusCookie = await loginAs('pengurus.budaya@simulasi.dpbi.or.id'); // email: ['view', 'create'] (no publish)

  // 1. Audience preview deduplicates overlapping user + manual email
  const preview = await requestApi('/api/email/audience-preview', {
    method: 'POST',
    cookie: superCookie,
    body: {
      filter: {
        mode: 'bulk',
        roles: ['koordinator_wilayah'],
        provinceCode: '32',
        manualEmails: ['KORWIL.JABAR@simulasi.dpbi.or.id', 'tamu.eksternal@dpbi.or.id'],
      },
    },
  });
  assert.equal(preview.status, 200);
  assert.equal(preview.json?.selectedCount, 2);

  // 2. Invalid placeholder rejected on template creation & email send
  const badTpl = await requestApi('/api/email/templates', {
    method: 'POST',
    cookie: superCookie,
    body: {
      name: 'Templat Tidak Valid',
      subject: 'Uji {{nama}}',
      bodyText: 'Rahasia {{secret_key}}',
    },
  });
  assert.equal(badTpl.status, 400);

  const badSend = await requestApi('/api/email/send', {
    method: 'POST',
    cookie: superCookie,
    body: {
      actionMode: 'test_self',
      subject: 'Subjek {{unclosed',
      bodyText: 'Halo {{nama}}',
    },
  });
  assert.equal(badSend.status, 400);

  // 3. Pengurus without email:publish cannot bulk send immediately (403)
  const deniedBulk = await requestApi('/api/email/send', {
    method: 'POST',
    cookie: pengurusCookie,
    body: {
      actionMode: 'send_now',
      title: 'Coba Massal Tanpa Publish',
      subject: 'Info {{nama}}',
      bodyText: 'Pesan untuk {{nama}} di {{provinsi}}',
      audienceFilter: {
        mode: 'bulk',
        manualEmails: ['a@dpbi.or.id', 'b@dpbi.or.id'],
      },
    },
  });
  assert.equal(deniedBulk.status, 403);

  // 4. Super Admin sends bulk email in honest sandbox_outbox mode (with CSV formula payload in title to test escaping)
  const sendBulk = await requestApi('/api/email/send', {
    method: 'POST',
    cookie: superCookie,
    body: {
      actionMode: 'send_now',
      title: '=SUM(1,2) Pengumuman Koordinasi',
      subject: 'Undangan {{jabatan}} - {{provinsi}}',
      bodyText: 'Yth. {{nama}}, silakan pantau agenda wilayah {{provinsi}}.',
      audienceFilter: {
        mode: 'bulk',
        roles: ['koordinator_wilayah'],
        manualEmails: ['+62811@dpbi.or.id'],
      },
    },
  });
  assert.equal(sendBulk.status, 201);
  assert.equal(sendBulk.json?.deliveryMode, 'sandbox_outbox');
  assert.equal(sendBulk.json?.status, 'terkirim');
  const sentCampaignId = String(sendBulk.json?.campaignId);

  // Cannot cancel already-sent campaign (409)
  const cancelSent = await requestApi(`/api/email/campaigns/${sentCampaignId}/cancel`, {
    method: 'POST',
    cookie: superCookie,
  });
  assert.equal(cancelSent.status, 409);

  // 5. Scheduled campaign can be cancelled cleanly
  const schedRes = await requestApi('/api/email/send', {
    method: 'POST',
    cookie: superCookie,
    body: {
      actionMode: 'schedule',
      scheduledAt: '2026-12-20T09:00',
      title: 'Jadwal Pengingat Akhir Tahun',
      subject: 'Pengingat {{nama}}',
      bodyText: 'Halo {{nama}}, mohon siapkan laporan akhir.',
      audienceFilter: { mode: 'single', roles: ['koordinator_wilayah'], provinceCode: '32' },
    },
  });
  assert.equal(schedRes.status, 201);
  assert.equal(schedRes.json?.status, 'terjadwal');
  const schedId = String(schedRes.json?.campaignId);

  const cancelSched = await requestApi(`/api/email/campaigns/${schedId}/cancel`, {
    method: 'POST',
    cookie: superCookie,
  });
  assert.equal(cancelSched.status, 200);

  // 6. Failed email log can be retried cleanly in sandbox_outbox mode
  const db = getDb();
  const failedLogId = 'elog-retry-test';
  db.prepare(
    `INSERT INTO email_logs (id, campaign_id, recipient_user_id, recipient_email, recipient_name, subject_rendered, body_rendered, status, delivery_mode, error_message, created_at)
     VALUES (?, ?, NULL, 'ulang@dpbi.or.id', 'Penerima Ulang', 'Subjek Ulang', 'Isi Ulang', 'gagal', 'smtp_live', 'SMTP timeout', ?)`
  ).run(failedLogId, sentCampaignId, new Date().toISOString());

  const retryRes = await requestApi(`/api/email/campaigns/${sentCampaignId}/retry`, {
    method: 'POST',
    cookie: superCookie,
  });
  assert.equal(retryRes.status, 200);
  assert.equal(retryRes.json?.retried, 1);
  assert.equal(retryRes.json?.succeeded, 1);

  // 7. CSV logs export escapes formula prefixes safely
  const csvRes = await requestApi(`/api/email/logs/export?campaignId=${sentCampaignId}`, {
    cookie: superCookie,
  });
  assert.equal(csvRes.status, 200);
  assert.ok(csvRes.text.includes("'=SUM(1,2)"), 'Expected formula prefix in campaign title to be escaped');
});

test('v4.1.0 & v4.2.0 Email Center: 50 seeded templates, active toggle, version history, HTML send, queue pause/resume, and CSV recipient parser', async () => {
  const superCookie = await loginAs('superadmin@simulasi.dpbi.or.id');

  const overview = await requestApi('/api/email/overview', { cookie: superCookie });
  assert.equal(overview.status, 200);
  const templates = overview.json?.templates as { id: string; version: number; subject: string; bodyText: string }[];
  assert.ok(Array.isArray(templates) && templates.length >= 50, `Expected >= 50 templates, got ${templates?.length}`);

  const targetTpl = templates[0];
  const toggleOff = await requestApi(`/api/email/templates/${targetTpl.id}/status`, {
    method: 'PATCH',
    cookie: superCookie,
    body: { isActive: false },
  });
  assert.equal(toggleOff.status, 200);
  assert.equal(toggleOff.json?.isActive, false);

  const toggleOn = await requestApi(`/api/email/templates/${targetTpl.id}/status`, {
    method: 'PATCH',
    cookie: superCookie,
    body: { isActive: true },
  });
  assert.equal(toggleOn.status, 200);
  assert.equal(toggleOn.json?.isActive, true);
  const updateTpl = await requestApi(`/api/email/templates/${targetTpl.id}`, {
    method: 'PUT',
    cookie: superCookie,
    body: {
      subject: `${targetTpl.subject} [v2]`,
      bodyText: `${targetTpl.bodyText}\nReferensi: {{referensi}}`,
      bodyHtml: '<p>Halo <strong>{{nama}}</strong>, nomor {{nomor_surat}}</p>',
    },
  });
  assert.equal(updateTpl.status, 200);
  assert.equal(updateTpl.json?.version, targetTpl.version + 1);

  const histRes = await requestApi(`/api/email/templates/${targetTpl.id}/history`, { cookie: superCookie });
  assert.equal(histRes.status, 200);
  const history = histRes.json?.history as unknown[];
  assert.ok(Array.isArray(history) && history.length >= 1);

  const parseCsv = await requestApi('/api/email/parse-csv', {
    method: 'POST',
    cookie: superCookie,
    body: {
      csvText: 'email\nbudi.calon@dpbi.or.id\ninvalid-email\nsari.duta@dpbi.or.id,budi.calon@dpbi.or.id',
    },
  });
  assert.equal(parseCsv.status, 200);
  assert.equal(parseCsv.json?.totalValid, 2);
  assert.equal(parseCsv.json?.ignoredCount, 1);

  const htmlSend = await requestApi('/api/email/send', {
    method: 'POST',
    cookie: superCookie,
    body: {
      actionMode: 'test_self',
      title: 'Uji Templat HTML',
      subject: 'Uji HTML {{nama}}',
      bodyText: 'Halo {{nama}}',
      bodyHtml: '<p>Halo <strong>{{nama}}</strong></p>',
    },
  });
  assert.equal(htmlSend.status, 201);
});

test('v4.1.0 Personnel Import + duplicate rejection + batch rollback, Invitation Lifecycle, and 3 User Link Modes', async () => {
  const superCookie = await loginAs('superadmin@simulasi.dpbi.or.id');

  // 1. Bulk CSV import with duplicate NISN / email detection
  const importRes = await requestApi('/api/personnel/import', {
    method: 'POST',
    cookie: superCookie,
    body: {
      fileName: 'uji-impor-v41.csv',
      rows: [
        { fullName: 'Tari Nusantara', email: 'tari.baru@dpbi.or.id', provinceCode: '32', nisn: '9900112233', schoolName: 'SMAN 5 Bandung' },
        { fullName: 'Duplikat Email', email: 'tari.baru@dpbi.or.id', provinceCode: '32', nisn: '9900112244' },
        { fullName: 'Duplikat NISN', email: 'lain.baru@dpbi.or.id', provinceCode: '32', nisn: '9900112233' },
        { fullName: 'Dian Pertiwi', email: 'dian.pertiwi@dpbi.or.id', provinceCode: '33', nisn: '9900112255', schoolName: 'SMAN 1 Semarang' },
      ],
    },
  });
  assert.equal(importRes.status, 200);
  assert.equal(importRes.json?.inserted, 2);
  const skipped = importRes.json?.skipped as unknown[];
  assert.equal(skipped.length, 2);
  const batchId = String(importRes.json?.batchId);

  // Link Tari to a user account via link_existing so rollback retains Tari and deletes Dian
  const db = getDb();
  const tariRow = db.prepare("SELECT id FROM personnel WHERE email = 'tari.baru@dpbi.or.id'").get() as { id: string };
  assert.ok(tariRow?.id);

  const linkUser = await requestApi('/api/settings/users', {
    method: 'POST',
    cookie: superCookie,
    body: {
      linkMode: 'link_existing',
      personnelId: tariRow.id,
      email: 'tari.akun@dpbi.or.id',
      password: 'PasswordTari2026!',
      role: 'duta',
    },
  });
  assert.equal(linkUser.status, 201);
  assert.equal(linkUser.json?.personnelId, tariRow.id);

  // Duplicate active account link on Tari rejected with 409 unless allowMultipleAccounts: true
  const dupLinkUser = await requestApi('/api/settings/users', {
    method: 'POST',
    cookie: superCookie,
    body: {
      linkMode: 'link_existing',
      personnelId: tariRow.id,
      email: 'tari.kedua@dpbi.or.id',
      password: 'PasswordTari2026!',
      role: 'duta',
    },
  });
  assert.equal(dupLinkUser.status, 409);

  const multiLinkUser = await requestApi('/api/settings/users', {
    method: 'POST',
    cookie: superCookie,
    body: {
      linkMode: 'link_existing',
      personnelId: tariRow.id,
      email: 'tari.kedua@dpbi.or.id',
      password: 'PasswordTari2026!',
      role: 'duta',
      allowMultipleAccounts: true,
    },
  });
  assert.equal(multiLinkUser.status, 201);

  // Operational-only user creates no personnel row
  const opOnly = await requestApi('/api/settings/users', {
    method: 'POST',
    cookie: superCookie,
    body: {
      linkMode: 'operational_only',
      fullName: 'Operator Sekretariat Uji',
      email: 'operator.sekretariat@dpbi.or.id',
      password: 'PasswordOp2026!',
      role: 'sekretariat_nasional',
    },
  });
  assert.equal(opOnly.status, 201);
  assert.equal(opOnly.json?.personnelId, null);

  // create_both mode creates both user & personnel
  const createBoth = await requestApi('/api/settings/users', {
    method: 'POST',
    cookie: superCookie,
    body: {
      linkMode: 'create_both',
      fullName: 'Bagus Prasetio',
      email: 'bagus.prasetio@dpbi.or.id',
      password: 'PasswordBagus2026!',
      role: 'duta',
      provinceCode: '35',
    },
  });
  assert.equal(createBoth.status, 201);
  assert.ok(createBoth.json?.personnelId);

  // Rollback import batch: retains Tari (has linked user) and deletes Dian (unlinked)
  const rollback = await requestApi(`/api/personnel/import-batches/${batchId}/rollback`, {
    method: 'POST',
    cookie: superCookie,
  });
  assert.equal(rollback.status, 200);
  assert.equal(rollback.json?.deletedCount, 1);
  assert.equal(rollback.json?.retainedCount, 1);

  // 2. Invitation lifecycle: create -> resend cooldown (429) -> verify-token (aktivasi_dibuka) -> accept (aktif) -> reuse rejected
  const invRes = await requestApi('/api/invitations', {
    method: 'POST',
    cookie: superCookie,
    body: {
      fullName: 'Calon Duta Undangan',
      email: 'undangan.uji@dpbi.or.id',
      role: 'duta',
      provinceCode: '32',
    },
  });
  assert.equal(invRes.status, 201);
  const invId = String(invRes.json?.id);
  const invToken = String(invRes.json?.inviteToken);
  assert.ok(invToken.length >= 20);

  const resendCooldown = await requestApi(`/api/invitations/${invId}/resend`, {
    method: 'POST',
    cookie: superCookie,
  });
  assert.equal(resendCooldown.status, 429);

  const verifyTok = await requestApi(`/api/invitations/verify-token/${invToken}`);
  assert.equal(verifyTok.status, 200);
  const invRowAfterOpen = db.prepare('SELECT status FROM invitations WHERE id = ?').get(invId) as { status: string };
  assert.equal(invRowAfterOpen.status, 'aktivasi_dibuka');

  const acceptInv = await requestApi('/api/auth/accept-invitation', {
    method: 'POST',
    body: { token: invToken, password: 'AktivasiValid2026!' },
  });
  assert.equal(acceptInv.status, 200);

  const reuseInv = await requestApi('/api/auth/accept-invitation', {
    method: 'POST',
    body: { token: invToken, password: 'AktivasiValid2026!' },
  });
  assert.ok([400, 409, 410, 422].includes(reuseInv.status), `Expected token reuse rejection, got ${reuseInv.status}`);

  // Cancel unused invitation
  const inv2 = await requestApi('/api/invitations', {
    method: 'POST',
    cookie: superCookie,
    body: { fullName: 'Batal Uji', email: 'batal.undangan@dpbi.or.id', role: 'duta', provinceCode: '32' },
  });
  assert.equal(inv2.status, 201);
  const cancelInv2 = await requestApi(`/api/invitations/${String(inv2.json?.id)}/cancel`, {
    method: 'POST',
    cookie: superCookie,
  });
  assert.equal(cancelInv2.status, 200);
});

test('v4.1.0 Approval History & Self-Approval 403, Task Dependency 409 Lock, Doc Supersede Lineage, and 6 Evaluator Types', async () => {
  const superCookie = await loginAs('superadmin@simulasi.dpbi.or.id');
  const dutaJabarCookie = await loginAs('duta.jabar@simulasi.dpbi.or.id');
  const korwilJabarCookie = await loginAs('korwil.jabar@simulasi.dpbi.or.id');

  // 1. Self-approval guard & advance_stage + approval_history
  const myProp = await requestApi('/api/proposals', {
    method: 'POST',
    cookie: korwilJabarCookie,
    body: {
      title: 'Sarasehan Bahasa Daerah Wilayah Jabar',
      bidang: 'Kebudayaan',
      category: 'Diskusi Pelajar',
      riskLevel: 'rendah',
      usesDpbiIdentity: false,
      externalPermitNeeded: false,
      objective: 'Menguatkan penguasaan bahasa daerah pelajar.',
      targetAudience: 'Pelajar SMA Jawa Barat',
      eventDate: '2026-12-22',
      eventTime: '10:00 WIB',
      location: 'Aula SMA Bandung',
      estimatedParticipants: 40,
      activityMode: 'luring',
    },
  });
  assert.equal(myProp.status, 201);
  const myPropId = String(myProp.json?.id);

  // Korwil cannot approve own proposal (403)
  const selfApprove = await requestApi(`/api/approval-center/proposal/${myPropId}/action`, {
    method: 'POST',
    cookie: korwilJabarCookie,
    body: { action: 'approve', reason: 'Mencoba menyetujui pengajuan sendiri' },
  });
  assert.equal(selfApprove.status, 403);

  // Super Admin advances stage and checks approval_history
  const advRes = await requestApi(`/api/approval-center/proposal/${myPropId}/action`, {
    method: 'POST',
    cookie: superCookie,
    body: { action: 'advance_stage', reason: 'Verifikasi awal lengkap, lanjut persetujuan nasional.' },
  });
  assert.equal(advRes.status, 200);
  const histRes = await requestApi(`/api/approval-center/proposal/${myPropId}/history`, { cookie: superCookie });
  assert.equal(histRes.status, 200);
  const histArr = histRes.json?.history as { action: string }[];
  assert.ok(histArr.some((h) => h.action === 'advance_stage'));

  // 2. Task dependency completion guard (409 while prerequisite not selesai)
  const taskA = await requestApi('/api/tasks', {
    method: 'POST',
    cookie: superCookie,
    body: { title: 'Tugas Prasyarat A', deadline: '2026-12-10', assigneeId: 'usr-duta-jabar', provinceCode: '32' },
  });
  assert.equal(taskA.status, 201);
  const taskAId = String(taskA.json?.id);

  const taskB = await requestApi('/api/tasks', {
    method: 'POST',
    cookie: superCookie,
    body: {
      title: 'Tugas Lanjutan B',
      deadline: '2026-12-12',
      assigneeId: 'usr-duta-jabar',
      provinceCode: '32',
      dependsOnTaskId: taskAId,
    },
  });
  assert.equal(taskB.status, 201);
  const taskBId = String(taskB.json?.id);

  const blockedB = await requestApi(`/api/tasks/${taskBId}`, {
    method: 'PATCH',
    cookie: dutaJabarCookie,
    body: { status: 'selesai' },
  });
  assert.equal(blockedB.status, 409);

  const finishA = await requestApi(`/api/tasks/${taskAId}`, {
    method: 'PATCH',
    cookie: dutaJabarCookie,
    body: { status: 'selesai' },
  });
  assert.equal(finishA.status, 200);

  const finishB = await requestApi(`/api/tasks/${taskBId}`, {
    method: 'PATCH',
    cookie: dutaJabarCookie,
    body: { status: 'selesai' },
  });
  assert.equal(finishB.status, 200);

  // 3. Document supersede lineage (parentDocumentId archives old version and links replacedById)
  const docV1 = await requestApi('/api/documents', {
    method: 'POST',
    cookie: superCookie,
    body: { title: 'SOP Pelaporan Lapangan', category: 'SOP', version: '1.0', notes: 'Edisi awal' },
  });
  assert.equal(docV1.status, 201);
  const docV1Id = String(docV1.json?.id);

  const docV2 = await requestApi('/api/documents', {
    method: 'POST',
    cookie: superCookie,
    body: {
      title: 'SOP Pelaporan Lapangan (Revisi)',
      category: 'SOP',
      version: '2.0',
      parentDocumentId: docV1Id,
      notes: 'Pembaruan alur LKL',
    },
  });
  assert.equal(docV2.status, 201);
  const docV2Id = String(docV2.json?.id);

  const db = getDb();
  const oldDoc = db.prepare('SELECT status, replaced_by_id FROM documents WHERE id = ?').get(docV1Id) as {
    status: string;
    replaced_by_id: string;
  };
  assert.equal(oldDoc.status, 'diarsipkan');
  assert.equal(oldDoc.replaced_by_id, docV2Id);

  // 4. Multi-evaluator (all 6 evaluatorType options + programId)
  const evalTypes = ['pengurus_nasional', 'koordinator_wilayah', 'rekan_duta', 'peserta_kegiatan', 'guru_pembina', 'penilaian_mandiri'];
  for (const et of evalTypes) {
    const ev = await requestApi('/api/evaluations', {
      method: 'POST',
      cookie: superCookie,
      body: {
        personnelId: 'pers-8',
        evaluatorType: et,
        programId: 'prog-1',
        taskCompletionScore: 90,
        reportTimelinessScore: 88,
        reportQualityScore: 92,
        coordinationScore: 86,
        coachingRecommendation: `Catatan pembinaan perspektif ${et}.`,
      },
    });
    assert.equal(ev.status, 201, `Evaluation failed for evaluatorType=${et}: ${ev.text}`);
  }
});

test('v4.1.0 Flagship Programs, Persuratan & Disposisi Digital, Handover Session Revocation, WAL Backup/Restore & Maintenance Mode', async () => {
  const superCookie = await loginAs('superadmin@simulasi.dpbi.or.id');
  const korwilJabarCookie = await loginAs('korwil.jabar@simulasi.dpbi.or.id');
  const dutaJabarCookie = await loginAs('duta.jabar@simulasi.dpbi.or.id');

  // 1. Flagship Programs public + internal + edit
  const pubProgs = await requestApi('/api/public/programs');
  assert.equal(pubProgs.status, 200);
  const progsList = pubProgs.json?.programs as { id: string; slug: string }[];
  assert.ok(Array.isArray(progsList) && progsList.length >= 1);

  const intProgs = await requestApi('/api/programs', { cookie: superCookie });
  assert.equal(intProgs.status, 200);
  const detailProg = await requestApi(`/api/programs/${progsList[0].slug}`, { cookie: superCookie });
  assert.equal(detailProg.status, 200);

  const patchProg = await requestApi(`/api/programs/${progsList[0].id}`, {
    method: 'PATCH',
    cookie: superCookie,
    body: { targetProvinces: 38 },
  });
  assert.equal(patchProg.status, 200);

  // Duta cannot edit flagship programs (403)
  const dutaPatchProg = await requestApi(`/api/programs/${progsList[0].id}`, {
    method: 'PATCH',
    cookie: dutaJabarCookie,
    body: { tagline: 'Coba Ubah' },
  });
  assert.equal(dutaPatchProg.status, 403);

  // 2. Persuratan & Disposisi workflow
  const createLetter = await requestApi('/api/correspondence', {
    method: 'POST',
    cookie: superCookie,
    body: {
      direction: 'masuk',
      letterType: 'Surat Undangan',
      subject: 'Undangan Koordinasi Nasional Kebudayaan 2026',
      senderName: 'Sekretariat Daerah',
      recipientName: 'Pengurus Nasional DPBI',
      provinceCode: '32',
      programId: progsList[0].id,
      urgency: 'segera',
    },
  });
  assert.equal(createLetter.status, 201);
  const corrId = String(createLetter.json?.id);

  const disposeRes = await requestApi(`/api/correspondence/${corrId}/dispose`, {
    method: 'POST',
    cookie: superCookie,
    body: {
      toUserId: 'usr-korwil-jabar',
      instruction: 'Mohon hadir dan laporkan hasil koordinasi.',
      dueDate: '2026-12-10',
    },
  });
  assert.equal(disposeRes.status, 201);
  const dispId = String(disposeRes.json?.id);

  const completeDisp = await requestApi(`/api/correspondence/dispositions/${dispId}`, {
    method: 'PATCH',
    cookie: korwilJabarCookie,
    body: { status: 'selesai', responseNote: 'Siap dilaksanakan dan dihadiri.' },
  });
  assert.equal(completeDisp.status, 200);

  // 3. Handover creates packageSnapshot & approval revokes outgoing coordinator active sessions
  const hndCreate = await requestApi('/api/handovers', {
    method: 'POST',
    cookie: superCookie,
    body: {
      provinceCode: '32',
      outgoingCoordinatorId: 'usr-korwil-jabar',
      outgoingCoordinatorName: 'Siti Nurhaliza',
      incomingCoordinatorName: 'Koordinator Pengganti Jabar',
      notes: 'Serah terima akhir periode 2026',
    },
  });
  assert.equal(hndCreate.status, 201);
  assert.ok(hndCreate.json?.packageSnapshot);
  const hndId = String(hndCreate.json?.id);

  const hndApprove = await requestApi(`/api/handovers/${hndId}/approve`, {
    method: 'POST',
    cookie: superCookie,
  });
  assert.equal(hndApprove.status, 200);

  // Outgoing Korwil Jabar active session was revoked immediately upon handover approval
  const afterHandover = await requestApi('/api/auth/me', { cookie: korwilJabarCookie });
  assert.equal(afterHandover.status, 419);

  // 4. WAL-safe Backup, Validate, & Restore
  const backupRes = await requestApi('/api/system/backup', {
    method: 'POST',
    cookie: superCookie,
  });
  assert.equal(backupRes.status, 201);
  const backupId = String(backupRes.json?.id);

  const validateRes = await requestApi(`/api/system/backup/${backupId}/validate`, {
    method: 'POST',
    cookie: superCookie,
  });
  assert.equal(validateRes.status, 200);
  assert.equal(validateRes.json?.valid, true);

  const restoreRes = await requestApi(`/api/system/backup/${backupId}/restore`, {
    method: 'POST',
    cookie: superCookie,
    body: { confirmed: true },
  });
  assert.equal(restoreRes.status, 200);

  // 5. Maintenance Mode blocks public & non-Super-Admin requests with HTTP 503 while leaving Super Admin working
  try {
    const maintOn = await requestApi('/api/system/maintenance', {
      method: 'POST',
      cookie: superCookie,
      body: { enabled: true, confirmed: true, message: 'Pemeliharaan uji keamanan v4.2.0' },
    });
    assert.equal(maintOn.status, 200);
    assert.equal(maintOn.json?.maintenanceMode, true);
    assert.equal(maintOn.json?.maintenanceEta, '');

    const blockedPublic = await requestApi('/api/public/overview');
    assert.equal(blockedPublic.status, 503);

    const blockedWrite = await requestApi('/api/tasks', {
      method: 'POST',
      cookie: dutaJabarCookie,
      body: { title: 'Tidak boleh lolos saat maintenance', deadline: '2026-12-30' },
    });
    assert.equal(blockedWrite.status, 503);

    const superAllowedWrite = await requestApi('/api/tasks', {
      method: 'POST',
      cookie: superCookie,
      body: { title: 'Super Admin tetap dapat beroperasi saat maintenance', deadline: '2026-12-30' },
    });
    assert.equal(superAllowedWrite.status, 201);

    const allowedRead = await requestApi('/api/programs', { cookie: superCookie });
    assert.equal(allowedRead.status, 200);
  } finally {
    const maintOff = await requestApi('/api/system/maintenance', {
      method: 'POST',
      cookie: superCookie,
      body: { enabled: false, message: '' },
    });
    assert.equal(maintOff.status, 200);
    assert.equal(maintOff.json?.maintenanceMode, false);
  }
});

test('v4.2.0 Personnel Lifecycle, CSV Role Guard, Last Super Admin Guard, 2-Pathway Duta & Email Queue Control', async () => {
  const superCookie = await loginAs('superadmin@simulasi.dpbi.or.id');
  const korwilJabarCookie = await loginAs('korwil.jabar@simulasi.dpbi.or.id');
  const dutaJabarCookie = await loginAs('duta.jabar@simulasi.dpbi.or.id');

  // 1. CSV import blocks super_admin & wakil_super_admin roles in skipped
  const blockedCsvImport = await requestApi('/api/personnel/import', {
    method: 'POST',
    cookie: superCookie,
    body: {
      fileName: 'role-escalation.csv',
      rows: [
        { fullName: 'Coba Super', email: 'escalate1@dpbi.or.id', provinceCode: '31', roleCode: 'super_admin' },
        { fullName: 'Coba Wakil', email: 'escalate2@dpbi.or.id', provinceCode: '31', roleCode: 'wakil_super_admin' },
        { fullName: 'Calon Valid', email: 'valid.import.v42@dpbi.or.id', provinceCode: '32', roleCode: 'duta', schoolName: 'SMAN 1 Bandung' },
      ],
    },
  });
  assert.equal(blockedCsvImport.status, 200);
  assert.equal(blockedCsvImport.json?.inserted, 1);
  const skippedCsv = blockedCsvImport.json?.skipped as { email: string; reason: string }[];
  assert.equal(skippedCsv.length, 2);
  assert.ok(skippedCsv.every((s) => s.reason.includes('tidak dapat diberikan')));

  // 2. Last active super_admin cannot be disabled or downgraded (409)
  const db = getDb();
  const superUserRow = db
    .prepare("SELECT id FROM users WHERE role = 'super_admin' AND account_status = 'aktif' LIMIT 1")
    .get() as { id: string };
  const activeSuperCount = (
    db.prepare("SELECT COUNT(*) AS c FROM users WHERE role = 'super_admin' AND account_status = 'aktif'").get() as { c: number }
  ).c;
  assert.equal(activeSuperCount, 1);

  // 2. Super Admin accounts are unconditionally locked against disabling/downgrading (403)
  const disableLastSuper = await requestApi(`/api/settings/users/${superUserRow.id}/status`, {
    method: 'PATCH',
    cookie: superCookie,
    body: { accountStatus: 'nonaktif', suspendedReason: 'Uji proteksi super admin terakhir' },
  });
  assert.equal(disableLastSuper.status, 403);

  // 3. Personnel Archive -> includeArchived=1 -> Restore, Duta forbidden, Permanent Delete 409 (linked) vs 200 (unlinked)
  const unlinkedRow = db
    .prepare("SELECT id FROM personnel WHERE email = 'valid.import.v42@dpbi.or.id'")
    .get() as { id: string };
  assert.ok(unlinkedRow?.id);

  const dutaArchiveDenied = await requestApi(`/api/personnel/${unlinkedRow.id}/archive`, {
    method: 'POST',
    cookie: dutaJabarCookie,
    body: { reason: 'Duta tidak boleh arsipkan' },
  });
  assert.equal(dutaArchiveDenied.status, 403);

  const archiveRes = await requestApi(`/api/personnel/${unlinkedRow.id}/archive`, {
    method: 'POST',
    cookie: superCookie,
    body: { reason: 'Uji pengarsipan personel' },
  });
  assert.equal(archiveRes.status, 200);

  const activeOnlyList = await requestApi('/api/personnel', { cookie: superCookie });
  const activeIds = ((activeOnlyList.json?.personnel as { id: string }[]) || []).map((p) => p.id);
  assert.equal(activeIds.includes(unlinkedRow.id), false);

  const withArchivedList = await requestApi('/api/personnel?includeArchived=1', { cookie: superCookie });
  const archivedIds = ((withArchivedList.json?.personnel as { id: string }[]) || []).map((p) => p.id);
  assert.equal(archivedIds.includes(unlinkedRow.id), true);

  const restoreRes = await requestApi(`/api/personnel/${unlinkedRow.id}/restore`, {
    method: 'POST',
    cookie: superCookie,
  });
  assert.equal(restoreRes.status, 200);

  const linkedPers = db
    .prepare("SELECT id FROM personnel WHERE user_id IS NOT NULL LIMIT 1")
    .get() as { id: string };
  const deleteLinked409 = await requestApi(`/api/personnel/${linkedPers.id}`, {
    method: 'DELETE',
    cookie: superCookie,
  });
  assert.equal(deleteLinked409.status, 409);

  const deleteUnlinked200 = await requestApi(`/api/personnel/${unlinkedRow.id}`, {
    method: 'DELETE',
    cookie: superCookie,
  });
  assert.equal(deleteUnlinked200.status, 200);

  // 4. Two-pathway Account Request: request -> perlu_revisi -> resubmit -> approval_center request_revision -> auto-approve policy
  const reqCreate = await requestApi('/api/account-requests', {
    method: 'POST',
    cookie: korwilJabarCookie,
    body: {
      fullName: 'Nadia Revisi Uji',
      email: 'nadia.revisi@dpbi.or.id',
      phone: '081299900011',
      provinceCode: '32',
      batchId: 'batch-3',
      schoolName: 'SMAN 2 Bogor',
      schoolNpsn: '20220301',
      guardianName: 'Ibu Nadia',
      docsChecklist: { pasFoto: true, kartuPelajar: false },
    },
  });
  assert.equal(reqCreate.status, 201);
  assert.equal(reqCreate.json?.status, 'menunggu');
  const accReqId = String(reqCreate.json?.id);

  const markRevise = await requestApi(`/api/account-requests/${accReqId}/decide`, {
    method: 'POST',
    cookie: superCookie,
    body: { decision: 'perlu_revisi', note: 'Mohon centang kartu pelajar terlebih dahulu.' },
  });
  assert.equal(markRevise.status, 200);
  assert.equal(markRevise.json?.status, 'perlu_revisi');

  const resubmitReq = await requestApi(`/api/account-requests/${accReqId}/resubmit`, {
    method: 'PATCH',
    cookie: korwilJabarCookie,
    body: {
      schoolNpsn: '20220302',
      docsChecklist: { pasFoto: true, kartuPelajar: true },
    },
  });
  assert.equal(resubmitReq.status, 200);
  assert.equal(resubmitReq.json?.status, 'menunggu');
  assert.equal(resubmitReq.json?.revisionCount, 1);

  const approvalCenterRevise = await requestApi(`/api/approval-center/account_request/${accReqId}/action`, {
    method: 'POST',
    cookie: superCookie,
    body: { action: 'request_revision', reason: 'Verifikasi ulang foto kartu pelajar.' },
  });
  assert.equal(approvalCenterRevise.status, 200);
  assert.equal(approvalCenterRevise.json?.status, 'perlu_revisi');

  // Enable auto-approve when sekretariat review is off & complete docs submitted
  const setAuto = await requestApi('/api/system/settings', {
    method: 'PATCH',
    cookie: superCookie,
    body: { settings: { duta_auto_approve: 'true', require_sekretariat_duta_review: 'false' } },
  });
  assert.equal(setAuto.status, 200);

  const autoReq = await requestApi('/api/account-requests', {
    method: 'POST',
    cookie: korwilJabarCookie,
    body: {
      fullName: 'Rafi Otomatis Duta',
      email: 'rafi.auto@dpbi.or.id',
      phone: '081233344455',
      provinceCode: '32',
      batchId: 'batch-3',
      schoolName: 'SMAN 3 Depok',
      schoolNpsn: '20229111',
      guardianName: 'Bapak Rafi',
      docsChecklist: { pasFoto: true, kartuPelajar: true },
    },
  });
  assert.equal(autoReq.status, 201);
  assert.equal(autoReq.json?.autoApproved, true);
  assert.equal(autoReq.json?.status, 'disetujui');
  assert.ok(String(autoReq.json?.inviteToken || '').length >= 20);

  // Restore conservative default policy
  await requestApi('/api/system/settings', {
    method: 'PATCH',
    cookie: superCookie,
    body: { settings: { duta_auto_approve: 'false', require_sekretariat_duta_review: 'true' } },
  });

  // 5. Email Queue chunking, pause, and resume with 12 manual recipients
  const manualBatch = Array.from({ length: 12 }, (_, idx) => `queue.user.${idx + 1}@dpbi.or.id`);
  const queuedSend = await requestApi('/api/email/send', {
    method: 'POST',
    cookie: superCookie,
    body: {
      actionMode: 'send_now',
      useQueue: true,
      title: 'Kampanye Antrean Batch v4.2.0',
      subject: 'Pemberitahuan {{nama}}',
      bodyText: 'Halo {{nama}}, informasi antrean batch.',
      audienceFilter: { mode: 'bulk', manualEmails: manualBatch },
    },
  });
  assert.equal(queuedSend.status, 201);
  const queueCmpId = String(queuedSend.json?.campaignId);
  assert.equal(queuedSend.json?.totalRecipients, 12);

  const pauseRes = await requestApi(`/api/email/campaigns/${queueCmpId}/pause`, {
    method: 'POST',
    cookie: superCookie,
  });
  assert.ok([200, 409].includes(pauseRes.status));

  const resumeRes = await requestApi(`/api/email/campaigns/${queueCmpId}/resume`, {
    method: 'POST',
    cookie: superCookie,
  });
  assert.ok([200, 409].includes(resumeRes.status));
});

test('v4.2.0 Zero-Confusion Addendum: Role-scoped Beranda, Process Tracker, Support Tickets, Preferences & Task Optimistic Locking', async () => {
  const superCookie = await loginAs('superadmin@simulasi.dpbi.or.id');
  const dutaJabarCookie = await loginAs('duta.jabar@simulasi.dpbi.or.id');

  // 1. Personal Workspace /api/beranda scoped strictly by role
  const berandaDuta = await requestApi('/api/beranda', { cookie: dutaJabarCookie });
  assert.equal(berandaDuta.status, 200);
  const dutaApprovals = berandaDuta.json?.pendingApprovals as unknown[];
  assert.deepEqual(dutaApprovals, []);
  const dutaQuick = berandaDuta.json?.quickActions as { path: string }[];
  assert.ok(dutaQuick.some((q) => q.path === '/proposal/baru'));
  assert.equal(dutaQuick.some((q) => q.path === '/status-sistem'), false);

  const berandaSuper = await requestApi('/api/beranda', { cookie: superCookie });
  assert.equal(berandaSuper.status, 200);
  const superQuick = berandaSuper.json?.quickActions as { path: string }[];
  assert.ok(superQuick.some((q) => q.path === '/status-sistem'));

  // 2. Process Tracker explains stage, reviewer, action owner, and timeline steps
  const trackerRes = await requestApi('/api/process-tracker/proposal/prop-1', { cookie: superCookie });
  assert.equal(trackerRes.status, 200);
  assert.ok(typeof trackerRes.json?.currentStageLabel === 'string');
  assert.ok(typeof trackerRes.json?.actionRequired === 'string');
  assert.ok(Array.isArray(trackerRes.json?.steps) && trackerRes.json.steps.length === 4);

  // 3. Support Tickets (/api/support-tickets) + RBAC triage guard
  const createTicket = await requestApi('/api/support-tickets', {
    method: 'POST',
    cookie: dutaJabarCookie,
    body: {
      title: 'Uji Kendala Formulir Proposal',
      description: 'Pengisian tanggal kegiatan di langkah 2 gagal disimpan sementara saat simulasi.',
      pagePath: '/proposal/baru',
      moduleName: 'proposal',
      category: 'bug_fungsional',
      priority: 'sedang',
      errorRefCode: 'ERR-TEST01',
    },
  });
  assert.equal(createTicket.status, 201);
  const ticketId = String(createTicket.json?.id);
  assert.ok(String(createTicket.json?.ticketNumber || '').startsWith('DPBI/TIKET/'));

  const dutaTriageDenied = await requestApi(`/api/support-tickets/${ticketId}`, {
    method: 'PATCH',
    cookie: dutaJabarCookie,
    body: { status: 'selesai', resolutionNote: 'Tidak boleh menutup tiket sendiri' },
  });
  assert.equal(dutaTriageDenied.status, 403);

  const adminTriageOk = await requestApi(`/api/support-tickets/${ticketId}`, {
    method: 'PATCH',
    cookie: superCookie,
    body: { status: 'selesai', priority: 'tinggi', resolutionNote: 'Diperiksa dan dikonfirmasi selesai.' },
  });
  assert.equal(adminTriageOk.status, 200);
  assert.equal(adminTriageOk.json?.status, 'selesai');

  // 4. User Preferences persistence (/api/auth/preferences)
  const patchPref = await requestApi('/api/auth/preferences', {
    method: 'PATCH',
    cookie: dutaJabarCookie,
    body: {
      startPage: '/tugas-saya',
      displayScale: 'besar',
      favoritePaths: ['/beranda', '/proposal/baru', 'invalid-relative'],
      tourCompletedRoles: ['duta'],
    },
  });
  assert.equal(patchPref.status, 200);

  const getPref = await requestApi('/api/auth/preferences', { cookie: dutaJabarCookie });
  assert.equal(getPref.status, 200);
  const prefObj = getPref.json?.preferences as { startPage: string; displayScale: string; favoritePaths: string[]; tourCompletedRoles: string[] };
  assert.equal(prefObj.startPage, '/tugas-saya');
  assert.equal(prefObj.displayScale, 'besar');
  assert.deepEqual(prefObj.favoritePaths, ['/beranda', '/proposal/baru']);
  assert.deepEqual(prefObj.tourCompletedRoles, ['duta']);

  // 5. Optimistic concurrency check on Task PATCH returns 409 on stale expectedVersion
  const taskCreate = await requestApi('/api/tasks', {
    method: 'POST',
    cookie: superCookie,
    body: { title: 'Uji Optimistic Lock Tugas', deadline: '2026-12-28', assigneeId: 'usr-duta-jabar', provinceCode: '32' },
  });
  assert.equal(taskCreate.status, 201);
  const taskId = String(taskCreate.json?.id);

  const okUpdate = await requestApi(`/api/tasks/${taskId}`, {
    method: 'PATCH',
    cookie: dutaJabarCookie,
    body: { status: 'sedang_berjalan', expectedVersion: 1 },
  });
  assert.equal(okUpdate.status, 200);
  assert.equal(okUpdate.json?.version, 2);

  const staleUpdate = await requestApi(`/api/tasks/${taskId}`, {
    method: 'PATCH',
    cookie: dutaJabarCookie,
    body: { status: 'selesai', expectedVersion: 1 },
  });
  assert.equal(staleUpdate.status, 409);
  assert.equal(staleUpdate.json?.conflict, true);
});

test('v4.3.0 Structured Maintenance Snapshot, Role-Specific memberNumber Masking, and Watermarked Bulk PDF Generation', async () => {
  const superCookie = await loginAs('superadmin@simulasi.dpbi.or.id');
  const dutaJabarCookie = await loginAs('duta.jabar@simulasi.dpbi.or.id');

  // 1. Structured Maintenance Mode fields & Super Admin bypass vs non-Super-Admin HTTP 503
  try {
    const maintOn = await requestApi('/api/system/maintenance', {
      method: 'POST',
      cookie: superCookie,
      body: {
        enabled: true,
        confirmed: true,
        title: 'Peningkatan Keamanan & Sinkronisasi Sistem',
        message: 'Sistem sedang dalam pemeliharaan terjadwal oleh pengelola.',
        eta: '30 November 2026, 02:00 WIB',
        contact: 'sekretariat@dpbi.or.id',
        blockPublic: true,
      },
    });
    assert.equal(maintOn.status, 200);
    assert.equal(maintOn.json?.maintenanceMode, true);
    assert.equal(maintOn.json?.maintenanceTitle, 'Peningkatan Keamanan & Sinkronisasi Sistem');
    assert.equal(maintOn.json?.maintenanceEta, '30 November 2026, 02:00 WIB');
    assert.equal(maintOn.json?.maintenanceContact, 'sekretariat@dpbi.or.id');
    assert.equal(maintOn.json?.maintenanceBlockPublic, true);

    const sysOverview = await requestApi('/api/system/overview', { cookie: superCookie });
    assert.equal(sysOverview.status, 200);
    assert.equal(sysOverview.json?.version, '4.13.0');
    assert.equal(sysOverview.json?.maintenanceMode, true);
    assert.equal(sysOverview.json?.maintenanceBlockPublic, true);
    assert.equal(sysOverview.json?.maintenanceEta, '30 November 2026, 02:00 WIB');
    assert.equal((sysOverview.json?.health as Record<string, unknown>)?.kemendikdasmenIntegration, undefined);
    assert.equal(sysOverview.json?.kemendikdasmenStatus, undefined);

    const blockedDuta = await requestApi('/api/lkl', {
      method: 'POST',
      cookie: dutaJabarCookie,
      body: {
        title: 'Tidak Boleh Masuk Saat Maintenance',
        activityDate: '2026-11-29',
        provinceCode: '32',
      },
    });
    assert.equal(blockedDuta.status, 503);
    assert.equal(blockedDuta.json?.code, 503);
    assert.equal(blockedDuta.json?.maintenanceMode, true);
    assert.equal(blockedDuta.json?.maintenanceEta, '30 November 2026, 02:00 WIB');

    const allowedSuper = await requestApi('/api/tasks', {
      method: 'POST',
      cookie: superCookie,
      body: { title: 'Tugas Darurat Super Admin', deadline: '2026-12-30' },
    });
    assert.equal(allowedSuper.status, 201);
  } finally {
    await requestApi('/api/system/maintenance', {
      method: 'POST',
      cookie: superCookie,
      body: { enabled: false, blockPublic: false },
    });
  }

  // 2. Role-specific memberNumber masking in Personnel and Beranda
  const persListRes = await requestApi('/api/personnel', { cookie: superCookie });
  assert.equal(persListRes.status, 200);
  const personnelRows = (persListRes.json?.personnel as Array<{ id: string; email: string; roleCode: string; memberNumber: string }>) || [];
  const superPers = personnelRows.find((p) => p.roleCode === 'super_admin' || p.roleCode === 'koordinator_wilayah');
  const dutaPers = personnelRows.find((p) => p.roleCode === 'duta');
  assert.ok(superPers, 'Expected non-Duta personnel record');
  assert.equal(superPers.memberNumber, '', 'Non-Duta personnel must have masked/empty memberNumber');
  assert.ok(dutaPers, 'Expected Duta personnel record');
  assert.ok(dutaPers.memberNumber.startsWith('DPBI-'), 'Duta personnel must have DPBI- memberNumber');

  const berandaSuper = await requestApi('/api/beranda', { cookie: superCookie });
  assert.equal(berandaSuper.status, 200);
  assert.equal((berandaSuper.json?.identity as { memberNumber: string | null })?.memberNumber, null);

  const berandaDuta = await requestApi('/api/beranda', { cookie: dutaJabarCookie });
  assert.equal(berandaDuta.status, 200);
  assert.ok(
    String((berandaDuta.json?.identity as { memberNumber: string | null })?.memberNumber || '').startsWith('DPBI-')
  );

  // 3. Bulk generate PDF ZIP (includes pattern watermark when asset is present)
  const bulkRes = await fetch(`${baseUrl}/api/documents/bulk-generate`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      cookie: superCookie,
    },
    body: JSON.stringify({
      personnelIds: [dutaPers.id],
      templateTitle: 'Sertifikat Pengabdian Resmi',
      templateBody: 'Diberikan kepada {{nama}} ({{provinsi}}) - {{nomor_surat}}',
      category: 'Sertifikat',
    }),
  });
  assert.equal(bulkRes.status, 200);
  assert.ok((bulkRes.headers.get('content-type') || '').includes('application/zip'));
  const buf = Buffer.from(await bulkRes.arrayBuffer());
  assert.ok(buf.length > 500, 'Expected non-empty ZIP archive containing generated watermarked PDF');
  assert.equal(buf[0], 0x50); // 'P'
  assert.equal(buf[1], 0x4b); // 'K'
});

test('v4.4.0 Promotional Header Banner CRUD, RBAC, Image Magic-Byte Upload, XSS Link Validation, & Public Schedule Filtering', async () => {
  const superCookie = await loginAs('superadmin@simulasi.dpbi.or.id');
  const dutaCookie = await loginAs('duta.jabar@simulasi.dpbi.or.id');

  // 1. Duta cannot access admin banner endpoints
  const dutaList = await requestApi('/api/banners', { cookie: dutaCookie });
  assert.equal(dutaList.status, 403);

  // 2. Super Admin cannot create banner with javascript: XSS destination URL
  const xssAttempt = await requestApi('/api/banners', {
    method: 'POST',
    cookie: superCookie,
    body: {
      internalTitle: 'Banner XSS Uji',
      altText: 'Alt text uji',
      desktopImageUrl: '/assets/banners/banner-satu-dpbi-default.svg',
      linkType: 'external',
      linkTarget: 'javascript:alert(1)',
      status: 'aktif',
    },
  });
  assert.equal(xssAttempt.status, 422);

  // 3. Upload rejects spoofed text payload disguised as .png
  const spoofFd = new FormData();
  spoofFd.append('file', new Blob(['not-a-real-png-binary'], { type: 'image/png' }), 'fake.png');
  const spoofRes = await fetch(`${baseUrl}/api/banners/upload-image`, {
    method: 'POST',
    headers: { cookie: superCookie },
    body: spoofFd,
  });
  assert.equal(spoofRes.status, 422);

  // 4. Upload accepts genuine PNG magic bytes and serves it cleanly with nosniff header
  const minimalPng = Buffer.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
    0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
    0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77, 0x53, 0xde,
  ]);
  const validFd = new FormData();
  validFd.append('file', new Blob([minimalPng], { type: 'image/png' }), 'promo-header.png');
  const uploadRes = await fetch(`${baseUrl}/api/banners/upload-image`, {
    method: 'POST',
    headers: { cookie: superCookie },
    body: validFd,
  });
  assert.equal(uploadRes.status, 201);
  const uploadJson = (await uploadRes.json()) as { url: string };
  assert.ok(uploadJson.url.startsWith('/api/public/banners/assets/'));

  const assetFetch = await fetch(`${baseUrl}${uploadJson.url}`);
  assert.equal(assetFetch.status, 200);
  assert.equal(assetFetch.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(assetFetch.headers.get('content-type'), 'image/png');

  // 5. Create active banner & future scheduled banner, confirm only active appears publicly
  const activeCreate = await requestApi('/api/banners', {
    method: 'POST',
    cookie: superCookie,
    body: {
      internalTitle: 'Festival Kebudayaan Pelajar Nasional',
      altText: 'Banner Festival Kebudayaan Pelajar Nasional',
      desktopImageUrl: uploadJson.url,
      linkType: 'program',
      linkTarget: 'behind-the-culture',
      status: 'aktif',
      sortOrder: 0,
    },
  });
  assert.equal(activeCreate.status, 201);
  const createdBannerId = String((activeCreate.json?.banner as { id: string })?.id);

  const futureCreate = await requestApi('/api/banners', {
    method: 'POST',
    cookie: superCookie,
    body: {
      internalTitle: 'Banner Masa Depan Terjadwal',
      altText: 'Banner Masa Depan',
      desktopImageUrl: uploadJson.url,
      linkType: 'none',
      status: 'aktif',
      startsAt: '2099-01-01T00:00:00.000Z',
      sortOrder: 1,
    },
  });
  assert.equal(futureCreate.status, 201);
  const futureBannerId = String((futureCreate.json?.banner as { id: string })?.id);
  assert.equal((futureCreate.json?.banner as { effectiveStatus: string })?.effectiveStatus, 'terjadwal');

  const pubOverview = await requestApi('/api/public/overview');
  assert.equal(pubOverview.status, 200);
  const pubBanners = (pubOverview.json?.publicBanners as Array<{ id: string; linkTarget: string }>) || [];
  assert.ok(pubBanners.some((b) => b.id === createdBannerId && b.linkTarget === '/program/behind-the-culture'));
  assert.equal(
    pubBanners.some((b) => b.id === futureBannerId),
    false,
    'Future scheduled banner must NOT be exposed publicly before startsAt'
  );

  // 6. Deactivate and delete cleanly
  const deactivateRes = await requestApi(`/api/banners/${createdBannerId}`, {
    method: 'PATCH',
    cookie: superCookie,
    body: { status: 'nonaktif' },
  });
  assert.equal(deactivateRes.status, 200);

  const pubAfterDeactivate = await requestApi('/api/public/banners');
  assert.equal(
    ((pubAfterDeactivate.json?.banners as Array<{ id: string }>) || []).some((b) => b.id === createdBannerId),
    false
  );

  const delRes = await requestApi(`/api/banners/${createdBannerId}`, {
    method: 'DELETE',
    cookie: superCookie,
  });
  assert.equal(delRes.status, 200);
  await requestApi(`/api/banners/${futureBannerId}`, { method: 'DELETE', cookie: superCookie });
});

test('v4.5.0 Final Audit: 2-Step OTP Lifecycle (Attempts, Resend Cooldown, Single-Use, Expiry, Toggle), Core Identity Lock & Correction, CSV Preview Checksum, Batch 100 Progress, GDrive SSRF & Targeted Announcements', async () => {
  const db = getDb();

  // 1. 2-Step OTP Lifecycle: wrong code lock -> resend cooldown -> invalidate old -> verify -> replay rejected -> expired rejected -> toggle off/on
  const otpLogin1 = await requestApi('/api/auth/login', {
    method: 'POST',
    body: { email: 'korwil.bali@simulasi.dpbi.or.id', password: 'Simulasi2026!' },
  });
  assert.equal(otpLogin1.status, 200);
  assert.equal(otpLogin1.json?.requiresOtp, true);
  assert.equal(
    otpLogin1.cookies.some((c) => /^satu_dpbi(_demo)?_session=/.test(c)),
    false,
    'Session cookie must NOT be issued before OTP verification'
  );
  assert.ok(
    otpLogin1.cookies.some((c) => /^satu_dpbi(_demo)?_otp=/.test(c)),
    'Signed HttpOnly OTP challenge cookie should be issued so refresh preserves OTP step'
  );
  const restoredChallenge = await requestApi('/api/auth/otp-challenge', { cookie: otpLogin1.setCookie || undefined });
  assert.equal(restoredChallenge.status, 200);
  assert.equal(restoredChallenge.json?.hasChallenge, true);
  const ch1 = String(otpLogin1.json?.challengeId);
  const code1 = String(otpLogin1.json?.sandboxOtpPreview);
  assert.equal(code1.length, 6);

  // Wrong code 5 times -> 401 on 1..4 then 429 lockout on 5th
  const wrongCode = code1 === '000000' ? '111111' : '000000';
  for (let i = 1; i <= 4; i += 1) {
    const badAttempt = await requestApi('/api/auth/verify-otp', {
      method: 'POST',
      body: { challengeId: ch1, otpCode: wrongCode },
    });
    assert.equal(badAttempt.status, 401);
    assert.equal(badAttempt.json?.remainingAttempts, 5 - i);
  }
  const fifthLock = await requestApi('/api/auth/verify-otp', {
    method: 'POST',
    body: { challengeId: ch1, otpCode: wrongCode },
  });
  assert.equal(fifthLock.status, 429);

  // New OTP request & Resend Cooldown (429 within 45s) + Resend after cooldown elapsed invalidates old challenge
  const otpLogin2 = await requestApi('/api/auth/login', {
    method: 'POST',
    body: { email: 'korwil.bali@simulasi.dpbi.or.id', password: 'Simulasi2026!' },
  });
  assert.equal(otpLogin2.status, 200);
  const ch2 = String(otpLogin2.json?.challengeId);
  const code2 = String(otpLogin2.json?.sandboxOtpPreview);

  const cooldownFail = await requestApi('/api/auth/resend-otp', {
    method: 'POST',
    body: { challengeId: ch2 },
  });
  assert.equal(cooldownFail.status, 429);

  // Simulate cooldown passed in DB
  db.prepare("UPDATE otp_challenges SET resend_available_at = ? WHERE id = ?").run(
    new Date(Date.now() - 5000).toISOString(),
    ch2
  );
  const resendOk = await requestApi('/api/auth/resend-otp', {
    method: 'POST',
    body: { challengeId: ch2 },
  });
  assert.equal(resendOk.status, 200);
  const ch3 = String(resendOk.json?.challengeId);
  const code3 = String(resendOk.json?.sandboxOtpPreview);
  assert.notEqual(ch3, ch2);

  // Old invalidated challenge cannot be verified anymore
  const oldUse = await requestApi('/api/auth/verify-otp', {
    method: 'POST',
    body: { challengeId: ch2, otpCode: code2 },
  });
  assert.equal(oldUse.status, 400);

  // Expired challenge returns 410
  const expiredId = 'otp-expired-test';
  db.prepare(
    `INSERT INTO otp_challenges (id, user_id, email, code_hash, attempts, max_attempts, ip_address, expires_at, resend_available_at, delivery_mode, delivery_status, created_at)
     VALUES (?, 'usr-korwil-bali', 'korwil.bali@simulasi.dpbi.or.id', 'deadbeef', 0, 5, '127.0.0.1', ?, ?, 'sandbox_outbox', 'terkirim', ?)`
  ).run(expiredId, new Date(Date.now() - 60_000).toISOString(), new Date().toISOString(), new Date().toISOString());
  const expVerify = await requestApi('/api/auth/verify-otp', {
    method: 'POST',
    body: { challengeId: expiredId, otpCode: '123456' },
  });
  assert.equal(expVerify.status, 410);

  // Verify valid challenge ch3 succeeds and replay fails
  const verifyOk = await requestApi('/api/auth/verify-otp', {
    method: 'POST',
    body: { challengeId: ch3, otpCode: code3 },
  });
  assert.equal(verifyOk.status, 200);
  assert.ok(verifyOk.setCookie);

  const replayFail = await requestApi('/api/auth/verify-otp', {
    method: 'POST',
    body: { challengeId: ch3, otpCode: code3 },
  });
  assert.ok([400, 409].includes(replayFail.status));

  // Super Admin can toggle otp_required to false and login directly, then restore to true
  const superCookie = await loginAs('superadmin@simulasi.dpbi.or.id');
  try {
    const toggleOff = await requestApi('/api/system/settings', {
      method: 'PATCH',
      cookie: superCookie,
      body: { settings: { otp_required: 'false' } },
    });
    assert.equal(toggleOff.status, 200);
    const directLogin = await requestApi('/api/auth/login', {
      method: 'POST',
      body: { email: 'korwil.bali@simulasi.dpbi.or.id', password: 'Simulasi2026!' },
    });
    assert.equal(directLogin.status, 200);
    assert.equal(directLogin.json?.requiresOtp, false);
    assert.ok(directLogin.setCookie);
  } finally {
    await requestApi('/api/system/settings', {
      method: 'PATCH',
      cookie: superCookie,
      body: { settings: { otp_required: 'true' } },
    });
  }

  // 2. Personnel Core Identity Lock & Data Correction atomic update
  const korwilCookie = await loginAs('korwil.jabar@simulasi.dpbi.or.id');
  const dutaJabarCookie = await loginAs('duta.jabar@simulasi.dpbi.or.id');

  const dutaPersRow = db.prepare("SELECT id, full_name FROM personnel WHERE user_id = 'usr-duta-jabar'").get() as {
    id: string;
    full_name: string;
  };
  const lockAttempt = await requestApi(`/api/personnel/${dutaPersRow.id}`, {
    method: 'PATCH',
    cookie: dutaJabarCookie,
    body: { fullName: 'Nama Diubah Paksa' },
  });
  assert.equal(lockAttempt.status, 403);

  const corrCreate = await requestApi('/api/data-correction-requests', {
    method: 'POST',
    cookie: dutaJabarCookie,
    body: {
      personnelId: dutaPersRow.id,
      fieldName: 'full_name',
      requestedValue: 'Raka Pratama Tervalidasi',
      reason: 'Penyesuaian nama sesuai akta dan kartu pelajar resmi.',
    },
  });
  assert.equal(corrCreate.status, 201);
  const corrId = String(corrCreate.json?.id);

  // Korwil cannot approve data correction (only National Admin / Sekretariat)
  const korwilDecide = await requestApi(`/api/data-correction-requests/${corrId}/decide`, {
    method: 'POST',
    cookie: korwilCookie,
    body: { decision: 'disetujui' },
  });
  assert.equal(korwilDecide.status, 403);

  const superApproveCorr = await requestApi(`/api/data-correction-requests/${corrId}/decide`, {
    method: 'POST',
    cookie: superCookie,
    body: { decision: 'disetujui', note: 'Sesuai dokumen resmi' },
  });
  assert.equal(superApproveCorr.status, 200);

  const updatedUserAndPers = db
    .prepare("SELECT u.full_name AS u_name, p.full_name AS p_name FROM personnel p JOIN users u ON u.id = p.user_id WHERE p.id = ?")
    .get(dutaPersRow.id) as { u_name: string; p_name: string };
  assert.equal(updatedUserAndPers.p_name, 'Raka Pratama Tervalidasi');
  assert.equal(updatedUserAndPers.u_name, 'Raka Pratama Tervalidasi');

  // Restore original seeded full_name cleanly
  await requestApi(`/api/personnel/${dutaPersRow.id}`, {
    method: 'PATCH',
    cookie: superCookie,
    body: { fullName: dutaPersRow.full_name },
  });

  // 3. Personnel Create with accountAction='create_active' + invite & unique member code check
  const createWithAcct = await requestApi('/api/personnel', {
    method: 'POST',
    cookie: superCookie,
    body: {
      fullName: 'Sekar Wulandari',
      email: 'sekar.aktif@dpbi.or.id',
      provinceCode: '34',
      schoolName: 'SMAN 3 Yogyakarta',
      roleCode: 'duta',
      bidang: 'Bidang Pendidikan & Kebudayaan',
      accountAction: 'create_active',
      initialPassword: 'PasswordSekar2026!',
    },
  });
  assert.equal(createWithAcct.status, 201);
  assert.ok(String(createWithAcct.json?.memberNumber || '').startsWith('DPBI-'));
  assert.ok(createWithAcct.json?.userId);

  // 4. Two-stage CSV Preview + Checksum Duplicate Guard
  const checksum = 'sha256-unique-preview-v450';
  const prevRes = await requestApi('/api/personnel/import/preview', {
    method: 'POST',
    cookie: superCookie,
    body: {
      fileChecksum: checksum,
      rows: [
        { fullName: 'Larasati Dewi', email: 'larasati.v45@dpbi.or.id', provinceCode: '32', schoolName: 'SMAN 1 Cirebon' },
        { fullName: 'Jahat Admin', email: 'bad.role@dpbi.or.id', provinceCode: '31', roleCode: 'super_admin' },
      ],
    },
  });
  assert.equal(prevRes.status, 200);
  assert.equal(prevRes.json?.validCount, 1);
  assert.equal(prevRes.json?.invalidCount, 1);
  assert.equal(prevRes.json?.duplicateFileWarning, null);

  const execRes = await requestApi('/api/personnel/import', {
    method: 'POST',
    cookie: superCookie,
    body: {
      fileName: 'uji-checksum-v450.csv',
      fileChecksum: checksum,
      createInvitations: true,
      rows: [{ fullName: 'Larasati Dewi', email: 'larasati.v45@dpbi.or.id', provinceCode: '32', schoolName: 'SMAN 1 Cirebon' }],
    },
  });
  assert.equal(execRes.status, 200);
  assert.equal(execRes.json?.inserted, 1);

  const dupImport409 = await requestApi('/api/personnel/import', {
    method: 'POST',
    cookie: superCookie,
    body: {
      fileName: 'uji-checksum-v450.csv',
      fileChecksum: checksum,
      rows: [{ fullName: 'Larasati Kedua', email: 'larasati.kedua@dpbi.or.id', provinceCode: '32' }],
    },
  });
  assert.equal(dupImport409.status, 409);

  // 5. Email Batch 100 ceiling & Progress polling endpoint
  const recipients105 = Array.from({ length: 105 }, (_, i) => `massal.${i + 1}@dpbi.or.id`);
  const preview105 = await requestApi('/api/email/audience-preview', {
    method: 'POST',
    cookie: superCookie,
    body: { filter: { mode: 'bulk', manualEmails: recipients105 } },
  });
  assert.equal(preview105.status, 200);
  assert.equal(preview105.json?.totalMatched, 105);
  assert.equal(preview105.json?.selectedCount, 100);
  assert.equal(preview105.json?.truncatedByLimit, true);
  assert.ok(Number(preview105.json?.batchLimit) <= 100);

  const bulk105 = await requestApi('/api/email/send', {
    method: 'POST',
    cookie: superCookie,
    body: {
      actionMode: 'send_now',
      useQueue: true,
      title: 'Kampanye Massal Batch 100 v4.5.0',
      subject: 'Informasi {{nama}}',
      bodyText: 'Halo {{nama}}, berikut uji batch maksimal 100.',
      audienceFilter: { mode: 'bulk', manualEmails: recipients105 },
    },
  });
  assert.equal(bulk105.status, 201);
  assert.equal(bulk105.json?.totalRecipients, 100);
  assert.ok(Number(bulk105.json?.queuedCount) >= 0);
  const camp105Id = String(bulk105.json?.campaignId);

  const progRes = await requestApi(`/api/email/campaigns/${camp105Id}/progress`, { cookie: superCookie });
  assert.equal(progRes.status, 200);
  assert.equal(progRes.json?.totalRecipients, 100);
  assert.ok(typeof progRes.json?.progressPercent === 'number');

  // 6. Document Google Drive SSRF / Non-Drive URL block vs Valid URL + Verify + History + Soft Delete
  const badDrive = await requestApi('/api/documents', {
    method: 'POST',
    cookie: superCookie,
    body: {
      title: 'Dokumen SSRF Uji',
      category: 'SOP',
      sourceType: 'gdrive_link',
      externalUrl: 'https://169.254.169.254/latest/meta-data',
    },
  });
  assert.equal(badDrive.status, 422);

  const badHost = await requestApi('/api/documents', {
    method: 'POST',
    cookie: superCookie,
    body: {
      title: 'Dokumen Host Lain',
      category: 'SOP',
      sourceType: 'gdrive_link',
      externalUrl: 'https://evil-site.example/doc.pdf',
    },
  });
  assert.equal(badHost.status, 422);

  const goodDrive = await requestApi('/api/documents', {
    method: 'POST',
    cookie: superCookie,
    body: {
      title: 'Buku Saku Budaya (Tautan Resmi Drive)',
      category: 'Panduan',
      sourceType: 'gdrive_link',
      externalUrl: 'https://drive.google.com/file/d/1AbCDefGhIjkLmNoPqRsTuVwXyZ/view',
    },
  });
  assert.equal(goodDrive.status, 201);
  const gDocId = String(goodDrive.json?.id);

  const verDoc = await requestApi(`/api/documents/${gDocId}/verify`, {
    method: 'POST',
    cookie: superCookie,
    body: { verificationStatus: 'terverifikasi', note: 'Tautan aktif dan dapat dibaca.' },
  });
  assert.equal(verDoc.status, 200);

  const histDoc = await requestApi(`/api/documents/${gDocId}/history`, { cookie: superCookie });
  assert.equal(histDoc.status, 200);
  const histEntries = histDoc.json?.history as { action: string }[];
  assert.ok(histEntries.some((h) => h.action === 'DITERBITKAN'));
  assert.ok(histEntries.some((h) => h.action === 'VERIFIKASI_DOKUMEN'));

  // 7. Targeted Announcement with roleTargets fan-out
  const targetedAnn = await requestApi('/api/announcements', {
    method: 'POST',
    cookie: superCookie,
    body: {
      title: 'Rapat Koordinasi Khusus Korwil Jawa Barat',
      body: 'Mohon seluruh Koordinator Wilayah menyiapkan laporan triwulan.',
      scope: 'provinsi',
      provinceCode: '32',
      priority: 'penting',
      roleTargets: ['koordinator_wilayah'],
    },
  });
  assert.equal(targetedAnn.status, 201);
  assert.ok(Number(targetedAnn.json?.notifiedCount || 0) >= 1);
});

test('v4.6.0 Branded Dual-Logo Email, Full Forgot/Reset Password Flow, Strict 404 Maintenance & Admin Access Trusted Device', async () => {
  const db = getDb();
  const dutaOldCookie = await loginAs('duta.jabar@simulasi.dpbi.or.id');

  // 1. Forgot Password + 45s Cooldown + Single Active Token Invalidation + Dual-Logo Branded Email HTML
  const forgot1 = await requestApi('/api/auth/forgot-password', {
    method: 'POST',
    body: { email: 'duta.jabar@simulasi.dpbi.or.id' },
  });
  assert.equal(forgot1.status, 200);
  const token1 = String(forgot1.json?.demoResetToken || '');
  assert.ok(token1.length >= 24, 'Expected demo reset token 1');

  // Check generated HTML email template & campaign contain dual logos (DPBI + SATU DPBI) and "Didukung oleh" footer
  const tplRow = db
    .prepare("SELECT body_html FROM email_templates WHERE code = 'reset_password'")
    .get() as { body_html: string } | undefined;
  assert.ok(tplRow?.body_html, 'Expected reset_password template body_html');
  assert.ok(tplRow.body_html.includes('logotp_bf31c116.png'), 'Expected DPBI logo in branded template HTML');
  assert.ok(tplRow.body_html.includes('icon-utama_7bb14cc7.png'), 'Expected SATU DPBI logo in branded template HTML');
  assert.ok(tplRow.body_html.includes('Didukung oleh'), 'Expected Didukung oleh footer in branded template HTML');

  const campRow = db
    .prepare('SELECT body_html FROM email_campaigns ORDER BY created_at DESC LIMIT 1')
    .get() as { body_html: string | null } | undefined;
  assert.ok(campRow?.body_html, 'Expected transactional campaign body_html');
  assert.ok(campRow.body_html.includes('logotp_bf31c116.png'), 'Expected DPBI logo in campaign HTML');
  assert.ok(campRow.body_html.includes('icon-utama_7bb14cc7.png'), 'Expected SATU DPBI logo in campaign HTML');
  assert.ok(campRow.body_html.includes('Didukung oleh'), 'Expected Didukung oleh footer in campaign HTML');

  // Immediate re-request hits 45s cooldown (429)
  const forgotCooldown = await requestApi('/api/auth/forgot-password', {
    method: 'POST',
    body: { email: 'duta.jabar@simulasi.dpbi.or.id' },
  });
  assert.equal(forgotCooldown.status, 429);

  // Backdate password_resets.created_at by 60s and issue second reset token -> invalidates token1
  const backdated = new Date(Date.now() - 60_000).toISOString();
  db.prepare('UPDATE password_resets SET created_at = ?').run(backdated);

  const forgot2 = await requestApi('/api/auth/forgot-password', {
    method: 'POST',
    body: { email: 'duta.jabar@simulasi.dpbi.or.id' },
  });
  assert.equal(forgot2.status, 200);
  const token2 = String(forgot2.json?.demoResetToken || '');
  assert.ok(token2.length >= 24 && token2 !== token1);

  const valOld = await requestApi(`/api/auth/reset-password/validate?token=${encodeURIComponent(token1)}`);
  assert.equal(valOld.status, 410);
  assert.equal(valOld.json?.reason, 'used');

  const valNew = await requestApi(`/api/auth/reset-password/validate?token=${encodeURIComponent(token2)}`);
  assert.equal(valNew.status, 200);
  assert.equal(valNew.json?.valid, true);

  // Mismatched confirmPassword rejected (422)
  const mismatchReset = await requestApi('/api/auth/reset-password', {
    method: 'POST',
    body: {
      token: token2,
      newPassword: 'PasswordBaru2026!',
      confirmPassword: 'PasswordBerbeda2026!',
    },
  });
  assert.equal(mismatchReset.status, 422);

  // Complete reset with matching passwords -> revokes previous sessions
  const okReset = await requestApi('/api/auth/reset-password', {
    method: 'POST',
    body: {
      token: token2,
      newPassword: 'PasswordBaru2026!',
      confirmPassword: 'PasswordBaru2026!',
    },
  });
  assert.equal(okReset.status, 200);

  const oldSessionCheck = await requestApi('/api/auth/me', { cookie: dutaOldCookie });
  assert.ok([401, 419].includes(oldSessionCheck.status), `Expected 401 or 419, got ${oldSessionCheck.status}`);

  const replayReset = await requestApi('/api/auth/reset-password', {
    method: 'POST',
    body: {
      token: token2,
      newPassword: 'PasswordReplay2026!',
      confirmPassword: 'PasswordReplay2026!',
    },
  });
  assert.equal(replayReset.status, 400);

  const dutaNewCookie = await loginAs('duta.jabar@simulasi.dpbi.or.id', 'PasswordBaru2026!');
  assert.ok(dutaNewCookie);

  // Restore demo password cleanly
  const restorePw = await requestApi('/api/auth/change-password', {
    method: 'POST',
    cookie: dutaNewCookie,
    body: { currentPassword: 'PasswordBaru2026!', newPassword: 'Simulasi2026!' },
  });
  assert.equal(restorePw.status, 200);

  // 2. Maintenance Confirmation Guard, Strict 404 Lockdown, /admin-access Role Guard, and Super Admin Trusted Device
  const superCookie = await loginAs('superadmin@simulasi.dpbi.or.id');

  const missingConfirm = await requestApi('/api/system/maintenance', {
    method: 'POST',
    cookie: superCookie,
    body: { enabled: true, title: 'Harus Gagal Tanpa Konfirmasi' },
  });
  assert.equal(missingConfirm.status, 422);

  try {
    const enableMaint = await requestApi('/api/system/maintenance', {
      method: 'POST',
      cookie: superCookie,
      body: {
        enabled: true,
        confirmed: true,
        title: 'Pemeliharaan Lockdown 404 QA',
        message: 'Lockdown aktif untuk audit keamanan.',
      },
    });
    assert.equal(enableMaint.status, 200);
    assert.equal(enableMaint.json?.maintenanceMode, true);
    assert.ok(enableMaint.json?.maintenanceStartedAt);
    assert.ok(enableMaint.json?.maintenanceStartedBy);

    // Public endpoints return 503 WITHOUT fabricated Retry-After when eta is omitted
    const pubOverview = await requestApi('/api/public/overview');
    assert.equal(pubOverview.status, 503);
    assert.equal(pubOverview.retryAfter, null, 'Retry-After must be omitted when no maintenance ETA is configured');

    // Enabling maintenance with an explicit future ETA emits numeric Retry-After >= 60
    const futureEta = new Date(Date.now() + 300_000).toISOString();
    const enableWithEta = await requestApi('/api/system/maintenance', {
      method: 'POST',
      cookie: superCookie,
      body: {
        enabled: true,
        confirmed: true,
        title: 'Pemeliharaan Terjadwal',
        message: 'Lockdown dengan ETA terukur.',
        eta: futureEta,
      },
    });
    assert.equal(enableWithEta.status, 200);
    const pubWithEta = await requestApi('/api/public/overview');
    assert.equal(pubWithEta.status, 503);
    assert.ok(pubWithEta.retryAfter && Number(pubWithEta.retryAfter) >= 60, 'Expected numeric Retry-After header when future ETA is set');

    // Super Admin routes stay accessible during maintenance (including email scheduler status & tick)
    const schedStatusRes = await requestApi('/api/email/scheduler/status', { cookie: superCookie });
    assert.equal(schedStatusRes.status, 200);
    assert.equal((schedStatusRes.json?.scheduler as Record<string, unknown>)?.timezone, 'Asia/Jakarta');

    // Non-Super Admin login blocked with 503 during maintenance
    const nonSuperLogin = await requestApi('/api/auth/login', {
      method: 'POST',
      body: { email: 'duta.jabar@simulasi.dpbi.or.id', password: 'Simulasi2026!' },
    });
    assert.equal(nonSuperLogin.status, 503);

    // Non-Super Admin on /admin-access portal rejected with 403
    const nonSuperAdminAccess = await requestApi('/api/auth/login', {
      method: 'POST',
      body: { email: 'korwil.jabar@simulasi.dpbi.or.id', password: 'Simulasi2026!', adminAccessOnly: true },
    });
    assert.equal(nonSuperAdminAccess.status, 403);

    // Super Admin login via /admin-access supports Trusted Device registration
    const saLogin1 = await requestApi('/api/auth/login', {
      method: 'POST',
      body: { email: 'superadmin@simulasi.dpbi.or.id', password: 'Simulasi2026!', adminAccessOnly: true },
    });
    assert.equal(saLogin1.status, 200);
    assert.equal(saLogin1.json?.requiresOtp, true);
    assert.equal(saLogin1.json?.allowTrustDevice, true);

    const saVerify = await requestApi('/api/auth/verify-otp', {
      method: 'POST',
      body: {
        challengeId: String(saLogin1.json?.challengeId || ''),
        otpCode: String(saLogin1.json?.sandboxOtpPreview || ''),
        adminAccessOnly: true,
        trustThisDevice: true,
        deviceLabel: 'Perangkat QA Test',
      },
    });
    assert.equal(saVerify.status, 200);
    assert.equal(saVerify.json?.trustedDeviceRegistered, true);
    const tdCookie = saVerify.cookies.find((c) => c.startsWith('satu_dpbi_demo_td='));
    const saSession1 = saVerify.cookies.find((c) => c.startsWith('satu_dpbi_demo_sid='));
    assert.ok(tdCookie, 'Expected trusted device cookie on Super Admin OTP verification');
    assert.ok(saSession1, 'Expected session cookie on Super Admin OTP verification');

    // Re-login with Trusted Device cookie bypasses OTP immediately
    const saTrustedLogin = await requestApi('/api/auth/login', {
      method: 'POST',
      cookie: tdCookie,
      body: { email: 'superadmin@simulasi.dpbi.or.id', password: 'Simulasi2026!', adminAccessOnly: true },
    });
    assert.equal(saTrustedLogin.status, 200);
    assert.equal(saTrustedLogin.json?.requiresOtp, false);
    assert.equal(saTrustedLogin.json?.trustedDeviceUsed, true);
    const saSession2 = saTrustedLogin.cookies.find((c) => c.startsWith('satu_dpbi_demo_sid='));
    assert.ok(saSession2);

    // Inspect and revoke trusted device
    const tdListRes = await requestApi('/api/auth/trusted-devices', {
      cookie: `${saSession2}; ${tdCookie}`,
    });
    assert.equal(tdListRes.status, 200);
    const devices = (tdListRes.json?.devices as Array<{ id: string; deviceLabel: string; isCurrent: boolean }>) || [];
    const currentTd = devices.find((d) => d.deviceLabel === 'Perangkat QA Test' && d.isCurrent);
    assert.ok(currentTd, 'Expected active Perangkat QA Test marked isCurrent');

    const revokeTd = await requestApi(`/api/auth/trusted-devices/${currentTd.id}`, {
      method: 'DELETE',
      cookie: `${saSession2}; ${tdCookie}`,
    });
    assert.equal(revokeTd.status, 200);
    assert.equal(revokeTd.json?.revokedCurrent, true);

    // Next Super Admin login with revoked cookie requires OTP again
    const saLoginAfterRevoke = await requestApi('/api/auth/login', {
      method: 'POST',
      cookie: tdCookie,
      body: { email: 'superadmin@simulasi.dpbi.or.id', password: 'Simulasi2026!', adminAccessOnly: true },
    });
    assert.equal(saLoginAfterRevoke.status, 200);
    assert.equal(saLoginAfterRevoke.json?.requiresOtp, true);
  } finally {
    const disableMaint = await requestApi('/api/system/maintenance', {
      method: 'POST',
      cookie: superCookie,
      body: { enabled: false },
    });
    assert.equal(disableMaint.status, 200);
    assert.equal(disableMaint.json?.maintenanceMode, false);
  }

  const pubRestored = await requestApi('/api/public/overview');
  assert.equal(pubRestored.status, 200);
});

test('v4.2.0 QA: SMTP health honesty, Helpdesk 2-way + video magic bytes, Emergency Contacts RBAC, & Two-Person Approval', async () => {
  const { inspectFileMagicBytes } = await import('./security');

  // 1. MP4 & WebM magic bytes validation
  const validMp4 = Buffer.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]);
  const validWebm = Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81]);
  const fakeMp4 = Buffer.from('NOT_A_VIDEO_PAYLOAD_XYZ');
  assert.equal(inspectFileMagicBytes(validMp4, 'video/mp4', 'demo.mp4', { allowVideo: true }).valid, true);
  assert.equal(inspectFileMagicBytes(validWebm, 'video/webm', 'demo.webm', { allowVideo: true }).valid, true);
  assert.equal(inspectFileMagicBytes(validMp4, 'video/mp4', 'demo.mp4', { allowVideo: false }).valid, false);
  assert.equal(inspectFileMagicBytes(fakeMp4, 'video/mp4', 'demo.mp4', { allowVideo: true }).valid, false);

  const superCookie = await loginAs('superadmin@simulasi.dpbi.or.id');
  const wakilCookie = await loginAs('wakil@simulasi.dpbi.or.id');
  const korwilJabarCookie = await loginAs('korwil.jabar@simulasi.dpbi.or.id');
  const dutaJabarCookie = await loginAs('duta.jabar@simulasi.dpbi.or.id');

  // 2. Honest SMTP health status & storage measurement
  const sysRes = await requestApi('/api/system/overview', { cookie: superCookie });
  assert.equal(sysRes.status, 200);
  const sysHealth = sysRes.json?.health as Record<string, unknown>;
  assert.equal(sysHealth.smtpConfigured, false);
  assert.equal(sysHealth.smtp, 'belum_dikonfigurasi');
  assert.equal(typeof sysHealth.openSupportTickets, 'number');

  // 3. Helpdesk 2-way conversation + resolutionNote >= 5 chars + owner PATCH forbidden
  const createTicket = await requestApi('/api/support-tickets', {
    method: 'POST',
    cookie: dutaJabarCookie,
    body: {
      title: 'Kendala ekspor PDF lampiran uji QA',
      category: 'bug_fungsional',
      priority: 'sedang',
      pagePath: '/proposal',
      description: 'Tombol unduh PDF tidak merespons setelah klik dua kali di browser.',
    },
  });
  assert.equal(createTicket.status, 201);
  const ticketId = String(createTicket.json?.id);

  // Outsider user cannot read another user's ticket conversation
  const outsiderRead = await requestApi(`/api/support-tickets/${ticketId}/messages`, { cookie: korwilJabarCookie });
  assert.equal(outsiderRead.status, 403);

  // Admin replies -> transitions to menunggu_informasi_pengguna
  const adminReply = await requestApi(`/api/support-tickets/${ticketId}/messages`, {
    method: 'POST',
    cookie: superCookie,
    body: { message: 'Mohon informasi versi browser yang digunakan.' },
  });
  assert.equal(adminReply.status, 201);
  assert.equal(adminReply.json?.status, 'menunggu_informasi_pengguna');

  // Reporter replies -> transitions back to menunggu_tindak_lanjut
  const ownerReply = await requestApi(`/api/support-tickets/${ticketId}/messages`, {
    method: 'POST',
    cookie: dutaJabarCookie,
    body: { message: 'Saya menggunakan Chromium terbaru di desktop.' },
  });
  assert.equal(ownerReply.status, 201);
  assert.equal(ownerReply.json?.status, 'menunggu_tindak_lanjut');

  // Owner cannot PATCH triage status
  const ownerPatch = await requestApi(`/api/support-tickets/${ticketId}`, {
    method: 'PATCH',
    cookie: dutaJabarCookie,
    body: { status: 'selesai', resolutionNote: 'Tutup sendiri' },
  });
  assert.equal(ownerPatch.status, 403);

  // Admin completing ticket without resolutionNote >= 5 chars returns 422
  const emptyResPatch = await requestApi(`/api/support-tickets/${ticketId}`, {
    method: 'PATCH',
    cookie: superCookie,
    body: { status: 'selesai', resolutionNote: 'ok' },
  });
  assert.equal(emptyResPatch.status, 422);

  // Admin completing ticket with valid resolutionNote succeeds
  const validResPatch = await requestApi(`/api/support-tickets/${ticketId}`, {
    method: 'PATCH',
    cookie: superCookie,
    body: { status: 'selesai', resolutionNote: 'Cache generator PDF telah diperbaiki.' },
  });
  assert.equal(validResPatch.status, 200);
  assert.equal(validResPatch.json?.status, 'selesai');

  // 4. Emergency contacts Korwil RBAC (32 Jabar allowed, 51 Bali rejected with 403)
  const ecOwn = await requestApi('/api/emergency-contacts', {
    method: 'POST',
    cookie: korwilJabarCookie,
    body: {
      provinceCode: '32',
      agencyName: 'UPTD PPA Jawa Barat Uji',
      serviceType: 'Perlindungan Anak',
      phone: '112',
    },
  });
  assert.equal(ecOwn.status, 201);
  const ecOther = await requestApi('/api/emergency-contacts', {
    method: 'POST',
    cookie: korwilJabarCookie,
    body: {
      provinceCode: '51',
      agencyName: 'Instansi Bali Ilegal',
      serviceType: 'Medis',
      phone: '119',
    },
  });
  assert.equal(ecOther.status, 403);
  const ecDel = await requestApi(`/api/emergency-contacts/${String(ecOwn.json?.id)}`, {
    method: 'DELETE',
    cookie: korwilJabarCookie,
  });
  assert.equal(ecDel.status, 200);

  // 5. Two-Person Approval Rule (non-super_admin self-approval blocked with 403, second pimpinan succeeds)
  const tpaCreate = await requestApi('/api/two-person-approvals', {
    method: 'POST',
    cookie: wakilCookie,
    body: {
      actionType: 'role_elevation',
      targetType: 'user',
      targetId: 'usr-duta-jateng',
      targetLabel: 'Sekar Arum Sari',
      payload: { role: 'duta' },
      reason: 'Verifikasi konsistensi dua pimpinan untuk uji QA.',
    },
  });
  assert.equal(tpaCreate.status, 201);
  const tpaId = String(tpaCreate.json?.id);

  const selfApprove = await requestApi(`/api/two-person-approvals/${tpaId}/decide`, {
    method: 'POST',
    cookie: wakilCookie,
    body: { decision: 'disetujui', decisionNote: 'Self try' },
  });
  assert.equal(selfApprove.status, 403);

  const secondApprove = await requestApi(`/api/two-person-approvals/${tpaId}/decide`, {
    method: 'POST',
    cookie: superCookie,
    body: { decision: 'disetujui', decisionNote: 'Diverifikasi pimpinan kedua' },
  });
  assert.equal(secondApprove.status, 200);
  assert.equal(secondApprove.json?.status, 'disetujui');
});

test('v4.4.0 Finalization: DOCX Inspection & Macro Blocking, Health Disk Stats v4.4.0 & Scheduled Email Dispatch', async () => {
  const { inspectUploadedDocx } = await import('./docPdfService');
  const JSZip = (await import('jszip')).default;

  // 1. Unit-level DOCX inspector: valid DOCX vs macro-bearing DOCX vs corrupt payload
  const validZip = new JSZip();
  validZip.file('[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"></Types>');
  validZip.file(
    'word/document.xml',
    '<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Duta Pelajar Berbudaya Indonesia</w:t></w:r></w:p><w:p><w:r><w:t>Nomor 099/DPBI/SK/XII/2026 ID DPBI-VRF-2026-SK0001</w:t></w:r></w:p></w:body></w:document>'
  );
  const validDocxBuf = await validZip.generateAsync({ type: 'nodebuffer' });
  const docxOk = await inspectUploadedDocx(validDocxBuf, { documentKind: 'surat_keputusan' });
  assert.equal(docxOk.validFile, true);
  assert.ok(docxOk.detectedNumbers.includes('099/DPBI/SK/XII/2026'));
  assert.ok(docxOk.detectedVerificationIds.includes('DPBI-VRF-2026-SK0001'));

  const macroZip = new JSZip();
  macroZip.file('[Content_Types].xml', '<Types/>');
  macroZip.file('word/document.xml', '<w:document/>');
  macroZip.file('word/vbaProject.bin', Buffer.from([0xd0, 0xcf, 0x11, 0xe0]));
  const macroDocxBuf = await macroZip.generateAsync({ type: 'nodebuffer' });
  const docxMacro = await inspectUploadedDocx(macroDocxBuf, { documentKind: 'surat_resmi' });
  assert.equal(docxMacro.validFile, false);
  assert.ok(docxMacro.reasons.some((r) => r.toLowerCase().includes('makro')));

  const corruptDocx = await inspectUploadedDocx(Buffer.from('NOT_A_ZIP_FILE_AT_ALL_1234567890'), {
    documentKind: 'surat_resmi',
  });
  assert.equal(corruptDocx.validFile, false);

  const superCookie = await loginAs('superadmin@simulasi.dpbi.or.id');

  // 2. System Health reports real disk bytes and version 4.5.0
  const healthRes = await requestApi('/api/system/overview', { cookie: superCookie });
  assert.equal(healthRes.status, 200);
  assert.equal(healthRes.json?.version, '4.13.0');
  const storageObj = healthRes.json?.storage as Record<string, unknown>;
  assert.equal(typeof storageObj.diskFreeBytes, 'number');
  assert.equal(typeof storageObj.diskTotalBytes, 'number');
  assert.ok(Number(storageObj.diskTotalBytes) > 0);

  // 3. Scheduled Email leaves scheduled state and enters sent logs after scheduler tick
  const pastDueIso = new Date(Date.now() - 60_000).toISOString();
  const schedCreate = await requestApi('/api/email/send', {
    method: 'POST',
    cookie: superCookie,
    body: {
      title: 'Pengingat Uji Scheduler v4.4.0',
      subject: 'Uji Penjadwalan Email v4.4.0',
      bodyText: 'Konten uji otomatis penjadwalan email SATU DPBI v4.4.0.',
      audienceFilter: { mode: 'single', manualEmails: ['duta.jabar@simulasi.dpbi.or.id'] },
      actionMode: 'schedule',
      scheduledAt: pastDueIso,
    },
  });
  assert.equal(schedCreate.status, 201);
  const schedCmpId = String(schedCreate.json?.campaignId);

  const tickRes = await requestApi('/api/email/scheduler/tick', {
    method: 'POST',
    cookie: superCookie,
  });
  assert.equal(tickRes.status, 200);

  const emailOv = await requestApi('/api/email/overview', { cookie: superCookie });
  assert.equal(emailOv.status, 200);
  const campaigns = (emailOv.json?.campaigns as Array<{ id: string; status: string }>) || [];
  const logs = (emailOv.json?.logs as Array<{ campaignId: string }>) || [];
  const processedCmp = campaigns.find((c) => c.id === schedCmpId);
  assert.ok(processedCmp, 'Scheduled campaign record must remain in history');
  assert.equal(processedCmp.status, 'terkirim');
  assert.ok(logs.some((l) => l.campaignId === schedCmpId), 'Sent log entry must be recorded cleanly');
});

test('v4.4.0 Security Fixes: Cross-site Origin overrides X-Requested-With, Email HTML sanitization, and locked_until enforcement', async () => {
  const superCookie = await loginAs('superadmin@simulasi.dpbi.or.id');
  const dutaCookie = await loginAs('duta.jabar@simulasi.dpbi.or.id');

  // 1. Forged cross-site Origin MUST be rejected with 403 even with X-Requested-With: SATU-DPBI
  const csrfCrossSite = await requestApi('/api/system/overview', {
    method: 'POST',
    cookie: superCookie,
    headers: {
      origin: 'https://evil-attacker.example',
      'x-requested-with': 'SATU-DPBI',
    },
    body: {},
  });
  assert.equal(csrfCrossSite.status, 403);

  // 2. Email send sanitizes XSS vectors from bodyHtml before storing in email_campaigns
  const xssSendRes = await requestApi('/api/email/send', {
    method: 'POST',
    cookie: superCookie,
    body: {
      title: 'Uji Sanitasi HTML Email',
      subject: 'Subjek Uji Sanitasi',
      bodyText: 'Versi teks aman.',
      bodyHtml: '<p>Salam <strong>Budaya</strong></p><script>alert(99)</script><img src=x onerror=alert(1)><a href="javascript:void(0)">Link</a>',
      audienceFilter: { mode: 'single', manualEmails: ['duta.jabar@simulasi.dpbi.or.id'] },
      actionMode: 'schedule',
      scheduledAt: '2099-08-01T08:00:00.000Z',
    },
  });
  assert.equal(xssSendRes.status, 201, xssSendRes.text);
  const cmpId = String(xssSendRes.json?.campaignId);
  const db = getDb();
  const cmpRow = db.prepare('SELECT body_html FROM email_campaigns WHERE id = ?').get(cmpId) as { body_html: string };
  assert.equal(/<script|onerror=|javascript:/i.test(cmpRow.body_html || ''), false);
  assert.ok((cmpRow.body_html || '').includes('<strong>Budaya</strong>'));

  // 3. Account locked_until blocks both active sessions and new logins immediately
  const lockUntil = new Date(Date.now() + 600_000).toISOString();
  db.prepare('UPDATE users SET locked_until = ? WHERE email = ?').run(lockUntil, 'duta.jabar@simulasi.dpbi.or.id');
  try {
    const lockedSessionRes = await requestApi('/api/auth/me', { cookie: dutaCookie });
    assert.ok([401, 403].includes(lockedSessionRes.status), `Expected 401 or 403, got ${lockedSessionRes.status}`);

    const lockedLoginRes = await requestApi('/api/auth/login', {
      method: 'POST',
      body: { email: 'duta.jabar@simulasi.dpbi.or.id', password: 'Simulasi2026!' },
    });
    assert.equal(lockedLoginRes.status, 403);
  } finally {
    db.prepare('UPDATE users SET locked_until = NULL WHERE email = ?').run('duta.jabar@simulasi.dpbi.or.id');
  }
});
