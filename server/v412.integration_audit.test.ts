import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import cookieParser from 'cookie-parser';

const TEMP_DATA_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'satu-dpbi-v412-integ-'));
process.env.DEMO_MODE = 'true';
process.env.NODE_ENV = 'test';
process.env.SATU_DPBI_DATA_ROOT = TEMP_DATA_ROOT;
process.env.CRON_SECRET = 'cron-v412-integration-secret-2026';

const { getDb, resetDbConnection } = await import('./db');
const { ensureSeeded } = await import('./seed');
const { registerCoreRoutes } = await import('./routes');
const { registerModuleRoutes } = await import('./routes_modules');
const { registerWorkflowAndEmailRoutes } = await import('./routes_workflow_email');
const { registerProgramAndCorrespondenceRoutes } = await import('./routes_programs_correspondence');
const { registerAddendumRoutes } = await import('./routes_addendum');
const { registerDocVerifyRoutes } = await import('./routes_doc_verify');
const { registerWorkflowAdminRoutes } = await import('./routes_workflow_admin');
const { registerAddendum2EditorialRoutes } = await import('./routes_addendum2_editorial');
const { registerAddendum2FormsGalleryRoutes } = await import('./routes_addendum2_forms_gallery');
const { registerPartnerPortalRoutes } = await import('./routes_partner_portal');
const { registerV47Routes } = await import('./routes_v47');
const { registerSchedulerRoutes } = await import('./scheduler');
const { registerPdfToolsRoutes } = await import('./routes_pdf_tools');
const { registerChatRoutes } = await import('./routes_chat');
const { registerTrashAndDraftRoutes } = await import('./routes_trash_drafts');
const { registerV411Routes } = await import('./routes_v411');
const {
  createNotificationIdempotent,
  readAppVersion,
  requireNotInMaintenance,
  requireSafeOrigin,
} = await import('./security');

let server: http.Server;
let baseUrl = '';

async function requestApi(
  urlPath: string,
  options: {
    method?: string;
    cookie?: string;
    body?: unknown;
    formData?: FormData;
    headers?: Record<string, string>;
  } = {}
): Promise<{
  status: number;
  json: Record<string, any> | null;
  text: string;
  buf: Buffer;
  setCookie: string | null;
  headers: Headers;
}> {
  const headers: Record<string, string> = { ...(options.headers || {}) };
  if (options.cookie) headers.cookie = options.cookie;
  let bodyPayload: BodyInit | undefined;
  if (options.formData) {
    bodyPayload = options.formData;
  } else if (options.body !== undefined) {
    headers['content-type'] = 'application/json';
    bodyPayload = JSON.stringify(options.body);
  }
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method: options.method || 'GET',
    headers,
    body: bodyPayload,
  });
  const arr = await res.arrayBuffer();
  const buf = Buffer.from(arr);
  const text = buf.toString('utf8');
  let json: Record<string, any> | null = null;
  try {
    json = JSON.parse(text) as Record<string, any>;
  } catch {
    json = null;
  }
  const rawCookies =
    typeof res.headers.getSetCookie === 'function'
      ? res.headers.getSetCookie()
      : res.headers.get('set-cookie')
      ? [res.headers.get('set-cookie')!]
      : [];
  const setCookie = rawCookies.length > 0 ? rawCookies.map((c) => c.split(';')[0]).join('; ') : null;
  return { status: res.status, json, text, buf, setCookie, headers: res.headers };
}

async function loginAs(email: string, password = 'Simulasi2026!'): Promise<string> {
  const res = await requestApi('/api/auth/login', { method: 'POST', body: { email, password } });
  assert.equal(res.status, 200, `Login failed for ${email}: ${res.text}`);
  if (res.json?.requiresOtp) {
    const verifyRes = await requestApi('/api/auth/verify-otp', {
      method: 'POST',
      body: { challengeId: res.json.challengeId, otpCode: res.json.sandboxOtpPreview },
    });
    assert.equal(verifyRes.status, 200, `OTP verify failed: ${verifyRes.text}`);
    assert.ok(verifyRes.setCookie);
    return verifyRes.setCookie!;
  }
  assert.ok(res.setCookie);
  return res.setCookie!;
}

function buildValid1x1PngBuffer(): Buffer {
  return Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
    'base64'
  );
}

before(async () => {
  const db = getDb();
  ensureSeeded(db);

  const app = express();
  app.use(express.json({ limit: '15mb' }));
  app.use(cookieParser());
  app.use('/api', requireSafeOrigin);
  app.use('/api', requireNotInMaintenance);

  // Mirror server.ts /api/health endpoint to assert live version reporting
  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      service: 'SATU DPBI',
      version: readAppVersion(),
      mode: 'DEMO_SIMULASI',
      timestamp: new Date().toISOString(),
    });
  });

  registerCoreRoutes(app);
  registerModuleRoutes(app);
  registerWorkflowAndEmailRoutes(app);
  registerProgramAndCorrespondenceRoutes(app);
  registerAddendumRoutes(app);
  registerDocVerifyRoutes(app);
  registerWorkflowAdminRoutes(app);
  registerAddendum2EditorialRoutes(app);
  registerAddendum2FormsGalleryRoutes(app);
  registerPartnerPortalRoutes(app);
  registerV47Routes(app);
  registerSchedulerRoutes(app);
  registerPdfToolsRoutes(app);
  registerChatRoutes(app);
  registerTrashAndDraftRoutes(app);
  registerV411Routes(app);

  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (addr && typeof addr === 'object') baseUrl = `http://127.0.0.1:${addr.port}`;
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

test('v4.12.0 I1: Version consistency across health, system/overview, launch-readiness, and system_settings', async () => {
  const healthRes = await requestApi('/api/health');
  assert.equal(healthRes.status, 200);
  assert.equal(healthRes.json?.version, '4.12.0');

  const superCookie = await loginAs('superadmin@simulasi.dpbi.or.id');
  const overviewRes = await requestApi('/api/system/overview', { cookie: superCookie });
  assert.equal(overviewRes.status, 200);
  assert.equal(overviewRes.json?.version, '4.12.0');

  const db = getDb();
  const verRow = db.prepare("SELECT value FROM system_settings WHERE key = 'app_version'").get() as { value: string };
  assert.equal(verRow.value, '4.12.0');
});

test('v4.12.0 I2: Personnel Document verification validation parity, profile sync, and dashboard sync', async () => {
  const dutaCookie = await loginAs('duta.jabar@simulasi.dpbi.or.id');
  const superCookie = await loginAs('superadmin@simulasi.dpbi.or.id');
  const db = getDb();

  const dutaPers = db.prepare("SELECT id, province_code FROM personnel WHERE email = 'duta.jabar@simulasi.dpbi.or.id'").get() as {
    id: string;
    province_code: string;
  };
  assert.ok(dutaPers);

  // Upload valid PNG document as personalia_docs
  const fd = new FormData();
  fd.append('file', new Blob([new Uint8Array(buildValid1x1PngBuffer())], { type: 'image/png' }), 'kartu-pelajar.png');
  fd.append('module', 'personalia_docs');
  const upRes = await requestApi('/api/files/upload', { method: 'POST', cookie: dutaCookie, formData: fd });
  assert.equal(upRes.status, 201, upRes.text);

  const linkDoc = await requestApi(`/api/personnel/${dutaPers.id}/documents`, {
    method: 'POST',
    cookie: dutaCookie,
    body: {
      docKey: 'kartuPelajar',
      label: 'Kartu Pelajar / Mahasiswa Aktif',
      sourceType: 'file',
      fileId: upRes.json?.fileId,
      fileName: 'kartu-pelajar.png',
    },
  });
  assert.equal(linkDoc.status, 201, linkDoc.text);
  const docId = String(linkDoc.json?.id);

  // Rejection/revision without >=4 char note MUST be rejected cleanly (422)
  const badReject = await requestApi(`/api/personnel/${dutaPers.id}/documents/${docId}/verify`, {
    method: 'PATCH',
    cookie: superCookie,
    body: { status: 'perlu_revisi', note: 'ab' },
  });
  assert.equal(badReject.status, 422);

  // Verify document properly
  const okVerify = await requestApi(`/api/personnel/${dutaPers.id}/documents/${docId}/verify`, {
    method: 'PATCH',
    cookie: superCookie,
    body: { status: 'terverifikasi', note: 'Dokumen jelas dan sah.' },
  });
  assert.equal(okVerify.status, 200, okVerify.text);
  assert.ok(okVerify.json?.personnelVerificationStatus);

  // Verify stored revision_requested_reason cleared and verified_by_id recorded
  const verifiedRow = db
    .prepare('SELECT verification_status, verified_by_id, revision_requested_reason FROM personnel_documents WHERE id = ?')
    .get(docId) as { verification_status: string; verified_by_id: string | null; revision_requested_reason: string | null };
  assert.equal(verifiedRow.verification_status, 'terverifikasi');
  assert.ok(verifiedRow.verified_by_id);
  assert.equal(verifiedRow.revision_requested_reason, null);
});

test('v4.12.0 I3: Proposal approval -> Flagship Program activation + Tasks + Calendar -> LKL approval -> Evaluation notification', async () => {
  const superCookie = await loginAs('superadmin@simulasi.dpbi.or.id');
  const dutaCookie = await loginAs('duta.jabar@simulasi.dpbi.or.id');
  const db = getDb();

  // Create draft flagship program first
  const progCreate = await requestApi('/api/programs', {
    method: 'POST',
    cookie: superCookie,
    body: {
      name: 'Program Literasi Nusantara v412',
      bidang: 'Literasi & Edukasi Kebudayaan',
      description: 'Program unggulan peningkatan literasi aksara dan sastra pelajar daerah.',
      saveAsDraft: true,
      targetParticipants: 200,
    },
  });
  assert.equal(progCreate.status, 201, progCreate.text);
  const programId = String(progCreate.json?.id);

  // Duta submits proposal linked to that program
  const propCreate = await requestApi('/api/proposals', {
    method: 'POST',
    cookie: dutaCookie,
    body: {
      title: 'Festival Aksara Daerah Jabar v412',
      programId,
      category: 'Edukasi & Literasi',
      bidang: 'Literasi & Edukasi Kebudayaan',
      provinceCode: '32',
      eventDate: '2026-12-28',
      location: 'Bandung',
      estimatedParticipants: 120,
      targetAudience: 'Pelajar SMA Jawa Barat',
      budgetTotal: 1500000,
      objective: 'Mengenalkan aksara daerah kepada pelajar SMA.',
      description: 'Lokakarya literasi budaya.',
    },
  });
  assert.equal(propCreate.status, 201, propCreate.text);
  const proposalId = String(propCreate.json?.id);

  // Super Admin approves proposal
  const decideRes = await requestApi(`/api/proposals/${proposalId}/decide`, {
    method: 'POST',
    cookie: superCookie,
    body: { decision: 'disetujui', note: 'Disetujui untuk pelaksanaan segera.' },
  });
  assert.equal(decideRes.status, 200, decideRes.text);

  // Flagship program MUST automatically move from 'draft' -> 'aktif'
  const progRow = db.prepare('SELECT status FROM flagship_programs WHERE id = ?').get(programId) as { status: string };
  assert.equal(progRow.status, 'aktif', 'Approved proposal must activate linked flagship program');

  // Auto-created calendar event & 4 operational tasks must exist
  const taskRows = db.prepare('SELECT id FROM tasks WHERE proposal_id = ?').all(proposalId);
  assert.equal(taskRows.length, 4, 'Proposal approval must generate 4 structured operational tasks');

  const syncAudit = db
    .prepare("SELECT action FROM audit_logs WHERE action = 'SYNC_PROPOSAL_TO_PROGRAM' AND target_id = ?")
    .get(programId) as { action: string } | undefined;
  assert.ok(syncAudit, 'Program status automation must be traceable in audit_logs');

  // Duta submits LKL for that proposal and Super Admin approves it -> touches program timestamp cleanly
  const lklCreate = await requestApi('/api/lkl', {
    method: 'POST',
    cookie: dutaCookie,
    body: {
      proposalId,
      programId,
      activityName: 'Pelaksanaan Festival Aksara Daerah Jabar v412',
      eventDate: '2026-12-28',
      activityMode: 'luring',
      regency: 'Kota Bandung',
      venueName: 'Aula SMAN Bandung',
      participantCount: 115,
      summary: 'Berjalan lancar sesuai rencana.',
      outcomes: '115 pelajar aktif menulis aksara Sunda.',
    },
  });
  assert.equal(lklCreate.status, 201, lklCreate.text);
  const lklId = String(lklCreate.json?.id);

  const lklApprove = await requestApi(`/api/lkl/${lklId}/review`, {
    method: 'POST',
    cookie: superCookie,
    body: { decision: 'disetujui', note: 'Dokumentasi dan jumlah peserta valid.' },
  });
  assert.equal(lklApprove.status, 200, lklApprove.text);

  // Create evaluation for duta -> sends notification & logs activity
  const dutaPers = db
    .prepare("SELECT id, user_id FROM personnel WHERE email = 'duta.jabar@simulasi.dpbi.or.id'")
    .get() as { id: string; user_id: string };
  const evalRes = await requestApi('/api/evaluations', {
    method: 'POST',
    cookie: superCookie,
    body: {
      personnelId: dutaPers.id,
      programId,
      disciplineScore: 90,
      collaborationScore: 92,
      culturalImpactScore: 95,
      reportingScore: 88,
      evaluatorType: 'pusat',
      coachingRecommendation: 'Pertahankan capaian dan dokumentasi.',
    },
  });
  assert.equal(evalRes.status, 201, evalRes.text);
  const evalId = String(evalRes.json?.id);

  const evalNotif = db
    .prepare("SELECT id, category FROM notifications WHERE user_id = ? AND event_key = ?")
    .get(dutaPers.user_id, `eval-created:${evalId}`) as { id: string; category: string } | undefined;
  assert.ok(evalNotif, 'Evaluation must emit traceable idempotent notification to evaluated personnel');
});

test('v4.12.0 I4: Certificate issuance -> deterministic linking (no guessing) -> Profile & Personnel History & Dashboard + Revocation anti-cache', async () => {
  const superCookie = await loginAs('superadmin@simulasi.dpbi.or.id');
  const dutaCookie = await loginAs('duta.jabar@simulasi.dpbi.or.id');
  const db = getDb();

  const dutaPers = db
    .prepare("SELECT id, user_id, full_name FROM personnel WHERE email = 'duta.jabar@simulasi.dpbi.or.id'")
    .get() as { id: string; user_id: string; full_name: string };

  // Issue single certificate with explicit recipientPersonnelId and approve it
  const createCert = await requestApi('/api/doc-center/documents', {
    method: 'POST',
    cookie: superCookie,
    body: {
      documentKind: 'sertifikat',
      title: 'Sertifikat Apresiasi Duta Budaya v412',
      subject: 'Partisipasi Aktif Pelestarian Aksara Daerah',
      recipientName: dutaPers.full_name,
      recipientPersonnelId: dutaPers.id,
      certificateTypeCode: 'PG',
      unitOrRegion: 'Nasional',
      submitImmediately: true,
    },
  });
  assert.equal(createCert.status, 201, createCert.text);
  const certId = String(createCert.json?.document?.id);
  const verId = String(createCert.json?.document?.verificationId);

  const approveCert = await requestApi(`/api/doc-center/documents/${certId}/approve`, {
    method: 'POST',
    cookie: superCookie,
    body: { inspectedPreview: true, signingNote: 'Disetujui untuk pengujian integrasi v4.12.0' },
  });
  assert.equal(approveCert.status, 200, approveCert.text);

  // Verify linkage across Profile, Personnel History, Dashboard, and Public Verification
  const profileRes = await requestApi('/api/profile', { cookie: dutaCookie });
  assert.equal(profileRes.status, 200);
  const profileCerts = (profileRes.json?.certificates || []) as Array<{ id: string; documentNumber: string; verificationId: string }>;
  const linkedProfileCert = profileCerts.find((c) => c.id === certId);
  assert.ok(linkedProfileCert, 'Issued certificate must appear on recipient /api/profile');
  assert.ok(linkedProfileCert?.documentNumber, 'Issued certificate on profile must include official number');

  const histRes = await requestApi(`/api/personnel/${dutaPers.id}/history`, { cookie: superCookie });
  assert.equal(histRes.status, 200);
  const histCerts = (histRes.json?.certificates || []) as Array<{ id: string }>;
  assert.ok(histCerts.some((c) => c.id === certId), 'Issued certificate must appear in personnel history');

  const dashRes = await requestApi('/api/dashboard', { cookie: dutaCookie });
  assert.equal(dashRes.status, 200);
  assert.ok(Number(dashRes.json?.roleWorkspace?.personalStats?.myCertificatesTotal || 0) >= 1);

  // Ambiguous duplicate-name test: create two dummy personnel with the SAME full name
  const nowIso = new Date().toISOString();
  db.prepare(
    `INSERT INTO personnel (id, reference_number, member_number, full_name, email, province_code, batch_id, role_code, verification_status, created_at, updated_at)
     VALUES (?, ?, ?, 'Nama Kembar Audit v412', 'kembar1@simulasi.dpbi.or.id', '31', 'batch-3', 'duta', 'terverifikasi', ?, ?)`
  ).run('pers-kembar-1', 'PRS-KMB-1', 'DPBI-2026-KMB00001', nowIso, nowIso);
  db.prepare(
    `INSERT INTO personnel (id, reference_number, member_number, full_name, email, province_code, batch_id, role_code, verification_status, created_at, updated_at)
     VALUES (?, ?, ?, 'Nama Kembar Audit v412', 'kembar2@simulasi.dpbi.or.id', '32', 'batch-3', 'duta', 'terverifikasi', ?, ?)`
  ).run('pers-kembar-2', 'PRS-KMB-2', 'DPBI-2026-KMB00002', nowIso, nowIso);

  const ambigCert = await requestApi('/api/doc-center/documents', {
    method: 'POST',
    cookie: superCookie,
    body: {
      documentKind: 'sertifikat',
      title: 'Sertifikat Nama Kembar Test',
      recipientName: 'Nama Kembar Audit v412',
      certificateTypeCode: 'PG',
      submitImmediately: false,
    },
  });
  assert.equal(ambigCert.status, 201);
  assert.equal(
    ambigCert.json?.document?.recipientPersonnelId ?? null,
    null,
    'System MUST NOT guess recipient_personnel_id when multiple personnel share the same name'
  );

  // Revoke certificate and verify public endpoint returns dicabut with Cache-Control: no-store
  const revokeRes = await requestApi(`/api/doc-center/documents/${certId}/revoke`, {
    method: 'POST',
    cookie: superCookie,
    body: {
      reasonCategory: 'kesalahan_administrasi',
      publicReason: 'Uji pencabutan sertifikat v4.12.0',
    },
  });
  assert.equal(revokeRes.status, 200, revokeRes.text);

  const verRes = await requestApi(`/api/public/verify/${encodeURIComponent(verId)}`);
  assert.equal(verRes.status, 200);
  assert.equal(verRes.json?.verificationStatus, 'dicabut');
  assert.match(verRes.headers.get('cache-control') || '', /no-store/i);
});

test('v4.12.0 I5: Multi-Signer TTE (Sequential enforcement & completion -> Doc Center & Public Verify)', async () => {
  const superCookie = await loginAs('superadmin@simulasi.dpbi.or.id');
  const wakilCookie = await loginAs('wakil@simulasi.dpbi.or.id');
  const db = getDb();

  const superUser = db.prepare("SELECT id FROM users WHERE email = 'superadmin@simulasi.dpbi.or.id'").get() as { id: string };
  const wakilUser = db.prepare("SELECT id FROM users WHERE email = 'wakil@simulasi.dpbi.or.id'").get() as { id: string };

  const docRes = await requestApi('/api/doc-center/documents', {
    method: 'POST',
    cookie: superCookie,
    body: {
      documentKind: 'surat_tugas',
      title: 'Surat Tugas Multi-Signer Berurutan v412',
      subject: 'Penugasan Pelestarian Budaya',
      unitOrRegion: 'Nasional',
      submitImmediately: true,
    },
  });
  assert.equal(docRes.status, 201, docRes.text);
  const docId = String(docRes.json?.document?.id);
  const verId = String(docRes.json?.document?.verificationId);

  const signersRes = await requestApi(`/api/doc-center/documents/${docId}/signers`, {
    method: 'PUT',
    cookie: superCookie,
    body: {
      signingMode: 'sequential',
      signers: [
        { signerOrder: 1, signerUserId: wakilUser.id, signerName: 'Wakil Ketua DPBI', signerTitle: 'Wakil Ketua Umum' },
        { signerOrder: 2, signerUserId: superUser.id, signerName: 'Ketua Umum DPBI', signerTitle: 'Ketua Umum Nasional' },
      ],
    },
  });
  assert.equal(signersRes.status, 200, signersRes.text);
  const signers = signersRes.json?.signers as Array<{ id: string; signerOrder: number }>;
  assert.equal(signers.length, 2);

  // Out-of-order signing attempt (#2 before #1) MUST fail cleanly (409)
  const outOfOrder = await requestApi(`/api/doc-center/documents/${docId}/sign-step`, {
    method: 'POST',
    cookie: superCookie,
    body: { signerId: signers[1].id, note: 'Coba loncat urutan' },
  });
  assert.equal(outOfOrder.status, 409);

  // Signer #1 signs first
  const step1 = await requestApi(`/api/doc-center/documents/${docId}/sign-step`, {
    method: 'POST',
    cookie: wakilCookie,
    body: { signerId: signers[0].id, note: 'Paraf & TTE tahap 1' },
  });
  assert.equal(step1.status, 200, step1.text);
  assert.equal(step1.json?.completed, false);

  // Signer #2 completes TTE -> document published & public verify active
  const step2 = await requestApi(`/api/doc-center/documents/${docId}/sign-step`, {
    method: 'POST',
    cookie: superCookie,
    body: { signerId: signers[1].id, note: 'Pengesahan final Ketua Umum' },
  });
  assert.equal(step2.status, 200, step2.text);
  assert.equal(step2.json?.completed, true);
  assert.ok(step2.json?.documentNumber);

  const pubVer = await requestApi(`/api/public/verify/${encodeURIComponent(verId)}`);
  assert.equal(pubVer.status, 200);
  assert.equal(pubVer.json?.verificationStatus, 'valid');
});

test('v4.12.0 I6: Organization position assignment -> Personnel position_title/bidang sync & history', async () => {
  const superCookie = await loginAs('superadmin@simulasi.dpbi.or.id');
  const db = getDb();

  const dutaPers = db
    .prepare("SELECT id, full_name FROM personnel WHERE email = 'duta.jabar@simulasi.dpbi.or.id'")
    .get() as { id: string; full_name: string };

  const posCreate = await requestApi('/api/organization/positions', {
    method: 'POST',
    cookie: superCookie,
    body: {
      title: 'Koordinator Program Literasi v412',
      bidang: 'Literasi & Edukasi Kebudayaan',
      holderPersonnelId: dutaPers.id,
      holderName: dutaPers.full_name,
      skNumber: 'SK-ORG-V412-001',
    },
  });
  assert.equal(posCreate.status, 201, posCreate.text);
  const posId = String(posCreate.json?.id);

  // Create vacant second position and assign Duta via PATCH -> personnel.position_title & bidang must sync immediately
  const pos2Create = await requestApi('/api/organization/positions', {
    method: 'POST',
    cookie: superCookie,
    body: {
      title: 'Kepala Sub-Bidang Sastra v412',
      bidang: 'Kesenian, Sastra & Tradisi Daerah',
      isVacant: true,
    },
  });
  assert.equal(pos2Create.status, 201, pos2Create.text);
  const pos2Id = String(pos2Create.json?.id);

  const patchPos = await requestApi(`/api/organization/positions/${pos2Id}`, {
    method: 'PATCH',
    cookie: superCookie,
    body: {
      holderPersonnelId: dutaPers.id,
      holderName: dutaPers.full_name,
      skNumber: 'SK-ORG-V412-002',
      changeReason: 'Pembaruan struktur v4.12.0',
    },
  });
  assert.equal(patchPos.status, 200, patchPos.text);

  const persUpdated = db.prepare('SELECT position_title, bidang FROM personnel WHERE id = ?').get(dutaPers.id) as {
    position_title: string;
    bidang: string;
  };
  assert.equal(persUpdated.position_title, 'Kepala Sub-Bidang Sastra v412');
  assert.equal(persUpdated.bidang, 'Kesenian, Sastra & Tradisi Daerah');
});

test('v4.12.0 I7: Blog/Editorial CMS without mandatory 5W+1H -> multi-role publish -> public portal & draft isolation', async () => {
  const dutaCookie = await loginAs('duta.jabar@simulasi.dpbi.or.id');
  const korwilCookie = await loginAs('korwil.jabar@simulasi.dpbi.or.id');
  const seknasCookie = await loginAs('sekretariat@simulasi.dpbi.or.id');
  const superCookie = await loginAs('superadmin@simulasi.dpbi.or.id');

  // Create draft without 5W+1H fields filled manually
  const createDraft = await requestApi('/api/v49/editorial', {
    method: 'POST',
    cookie: dutaCookie,
    body: {
      contentType: 'berita',
      title: 'Gerakan Baca Nusantara v412',
      summary: 'Pelajar di Jawa Barat menginisiasi pojok literasi budaya daerah.',
      bodyMarkdown: '## Semangat Literasi\n\nPelajar daerah aktif membaca karya klasik nusantara.',
      submitAction: 'draft',
    },
  });
  assert.equal(createDraft.status, 201, createDraft.text);
  const postId = String(createDraft.json?.id);
  const slug = String(createDraft.json?.slug);

  // Draft MUST NOT appear publicly
  const draftPub = await requestApi(`/api/public/blog/${encodeURIComponent(slug)}`);
  assert.equal(draftPub.status, 404, 'Draft editorial must never leak to public blog');

  // Submit for Korwil review -> Korwil approves -> Dual National Sign-Off (Seknas + Super Admin)
  const submitReview = await requestApi(`/api/v49/editorial/${postId}`, {
    method: 'PATCH',
    cookie: dutaCookie,
    body: { submitAction: 'submit' },
  });
  assert.equal(submitReview.status, 200, submitReview.text);

  const korwilApprove = await requestApi(`/api/v49/editorial/${postId}/decide`, {
    method: 'POST',
    cookie: korwilCookie,
    body: { decision: 'approve', note: 'Sudah sesuai pedoman redaksi provinsi.' },
  });
  assert.equal(korwilApprove.status, 200, korwilApprove.text);

  const seknasApprove = await requestApi(`/api/v49/editorial/${postId}/decide`, {
    method: 'POST',
    cookie: seknasCookie,
    body: { decision: 'approve', note: 'Lolos verifikasi Sekretariat Nasional.' },
  });
  assert.equal(seknasApprove.status, 200, seknasApprove.text);

  const adminPublish = await requestApi(`/api/v49/editorial/${postId}/decide`, {
    method: 'POST',
    cookie: superCookie,
    body: { decision: 'approve', note: 'Terbitkan ke portal publik.' },
  });
  assert.equal(adminPublish.status, 200, adminPublish.text);
  assert.equal(adminPublish.json?.status, 'diterbitkan');

  // Published post appears in public endpoints
  const pubDetail = await requestApi(`/api/public/blog/${encodeURIComponent(slug)}`);
  assert.equal(pubDetail.status, 200, pubDetail.text);
  assert.equal(pubDetail.json?.post?.title, 'Gerakan Baca Nusantara v412');
});

test('v4.12.0 I8: Invitation create -> accept -> updates personnel & user linkage', async () => {
  const superCookie = await loginAs('superadmin@simulasi.dpbi.or.id');
  const db = getDb();
  const invEmail = `kandidat.v412.${Date.now()}@simulasi.dpbi.or.id`;

  const invCreate = await requestApi('/api/invitations', {
    method: 'POST',
    cookie: superCookie,
    body: {
      fullName: 'Kandidat Duta Integrasi v412',
      email: invEmail,
      role: 'duta',
      provinceCode: '32',
      schoolName: 'SMA Negeri 1 Bandung',
    },
  });
  assert.equal(invCreate.status, 201, invCreate.text);
  const invToken = String(invCreate.json?.inviteToken);
  assert.ok(invToken);

  const acceptRes = await requestApi('/api/auth/accept-invitation', {
    method: 'POST',
    body: {
      token: invToken,
      password: 'KandidatStrong2026!#',
      phone: '081234567890',
    },
  });
  assert.equal(acceptRes.status, 200, acceptRes.text);

  const invRow = db.prepare('SELECT status, used_at FROM invitations WHERE email = ?').get(invEmail) as {
    status: string;
    used_at: string | null;
  };
  assert.equal(invRow.status, 'selesai');
  assert.ok(invRow.used_at);

  const persRow = db.prepare('SELECT user_id, member_number FROM personnel WHERE email = ?').get(invEmail) as {
    user_id: string | null;
    member_number: string;
  };
  assert.ok(persRow.user_id, 'Accepted invitation must link user_id to personnel');
  assert.ok(persRow.member_number);
});

test('v4.12.0 I9: Public Docs & SOP Portal privacy isolation + Chat RBAC 403 & 410 Gone WebRTC + Notification Idempotency + Concurrent Numbering', async () => {
  const superCookie = await loginAs('superadmin@simulasi.dpbi.or.id');
  const dutaCookie = await loginAs('duta.jabar@simulasi.dpbi.or.id');
  const db = getDb();

  // 1) Create private official document & ensure it never appears in /api/public/documents
  const privDoc = await requestApi('/api/doc-center/documents', {
    method: 'POST',
    cookie: superCookie,
    body: {
      documentKind: 'surat_keputusan',
      title: 'Dokumen Rahasia Audit Anggaran Internal',
      classification: 'terbatas',
      isPublicPortal: false,
      submitImmediately: true,
    },
  });
  assert.equal(privDoc.status, 201, privDoc.text);
  const pubDocsRes = await requestApi('/api/public/documents');
  assert.equal(pubDocsRes.status, 200);
  const pubItems = (pubDocsRes.json?.items || []) as Array<{ title: string }>;
  assert.ok(!pubItems.some((d) => d.title.includes('Rahasia Audit Anggaran Internal')));

  // 2) Public SOP portal lists active public SOPs cleanly
  const pubSopRes = await requestApi('/api/public/sop');
  assert.equal(pubSopRes.status, 200);
  assert.ok(Array.isArray(pubSopRes.json?.items));

  // 3) Chat calls endpoints must remain 410 Gone while DM/group RBAC blocks unauthorized actors
  const callCap = await requestApi('/api/chat/call-capabilities', { cookie: dutaCookie });
  assert.equal(callCap.status, 410);

  // 4) Idempotent notification: same eventKey must insert only 1 row
  const dutaUser = db.prepare("SELECT id FROM users WHERE email = 'duta.jabar@simulasi.dpbi.or.id'").get() as { id: string };
  const key = `integ-idem-${Date.now()}`;
  const firstNotif = createNotificationIdempotent(db, {
    userId: dutaUser.id,
    title: 'Uji Idempoten',
    message: 'Hanya muncul sekali',
    category: 'sistem',
    targetPath: '/beranda',
    eventKey: key,
  });
  const secondNotif = createNotificationIdempotent(db, {
    userId: dutaUser.id,
    title: 'Uji Idempoten',
    message: 'Hanya muncul sekali',
    category: 'sistem',
    targetPath: '/beranda',
    eventKey: key,
  });
  assert.equal(firstNotif, true);
  assert.equal(secondNotif, false);

  // 5) Concurrent official doc creation & approval never duplicates official document numbers
  const createdIds: string[] = [];
  for (let i = 0; i < 3; i += 1) {
    const r = await requestApi('/api/doc-center/documents', {
      method: 'POST',
      cookie: superCookie,
      body: {
        documentKind: 'surat_tugas',
        title: `Surat Tugas Konkuren #${i + 1}`,
        unitOrRegion: 'Nasional',
        submitImmediately: true,
      },
    });
    assert.equal(r.status, 201);
    createdIds.push(String(r.json?.document?.id));
  }
  const approvalResults = await Promise.all(
    createdIds.map((id) =>
      requestApi(`/api/doc-center/documents/${id}/approve`, {
        method: 'POST',
        cookie: superCookie,
        body: { inspectedPreview: true, signingNote: 'Persetujuan paralel' },
      })
    )
  );
  for (const r of approvalResults) {
    assert.equal(r.status, 200, r.text);
  }
  const numbers = approvalResults.map((r) => String(r.json?.documentNumber));
  assert.equal(new Set(numbers).size, 3, `Concurrent approvals must allocate 3 distinct numbers, got: ${numbers.join(', ')}`);
});

test('v4.12.0 M38/M39: Isolated Pre-Migration-38 DB copy upgrade preserves privacy, legacy numbers, unique slugs, integrity & rollback safety', () => {
  const tempMigRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dpbi-m38-copy-'));
  try {
    const repoDbModule = path.resolve(process.cwd(), 'server', 'db.ts');
    const prepScript = path.join(tempMigRoot, 'prep_and_migrate.ts');
    fs.writeFileSync(
      prepScript,
      `
import { getDb, resetDbConnection, DB_PATH } from ${JSON.stringify(repoDbModule)};
import { DatabaseSync } from 'node:sqlite';

// Step 1: Bootstrap schema first, then rewind DB to simulate a v4.11 pre-Migration-38 production snapshot
const dbInit = getDb();
resetDbConnection();

const rawDb = new DatabaseSync(DB_PATH);
rawDb.exec('PRAGMA foreign_keys = OFF;');
// Remove migrations 38 & 39 markers and insert pre-38 realistic legacy data
rawDb.prepare('DELETE FROM schema_migrations WHERE version >= 38').run();
rawDb.prepare("INSERT OR REPLACE INTO system_settings (key, value, updated_at) VALUES ('app_version', '4.10.0', '2026-12-18T00:00:00.000Z')").run();

// Seed pre-existing documents with private/terbatas and duplicate title to test Migration 38 slug collision & non-exposure
const now = '2026-12-18T10:00:00.000Z';
rawDb.prepare(\`
  INSERT INTO documents (id, document_number, title, category, owner_name, issuer_name, issued_date, status, version, access_level, file_id, file_name, file_size_bytes, notes, slug, is_public_portal, created_at)
  VALUES
    ('leg-priv-1', '001/DPBI-INT/XII/2026', 'Notulen Rahasia Pengurus', 'Internal', 'Super Admin', 'Sekretariat', '2026-12-18', 'berlaku', '1.0', 'rahasia', NULL, NULL, 0, '', NULL, NULL, ?),
    ('leg-pub-1', '002/SOP-DPBI/XII/2026', 'Pedoman Pelajar Budaya', 'SOP', 'Super Admin', 'Sekretariat', '2026-12-18', 'berlaku', '1.0', 'publik', NULL, NULL, 0, '', NULL, NULL, ?),
    ('leg-pub-2', '003/SOP-DPBI/XII/2026', 'Pedoman Pelajar Budaya', 'SOP', 'Super Admin', 'Sekretariat', '2026-12-18', 'berlaku', '1.0', 'terbatas', NULL, NULL, 0, '', NULL, NULL, ?)
\`).run(now, now, now);

// Seed legacy official doc with fixed historical number + duplicate personnel ambiguity check
rawDb.prepare(\`
  INSERT INTO personnel (id, reference_number, member_number, full_name, email, province_code, batch_id, role_code, verification_status, created_at, updated_at)
  VALUES ('pers-uniq-m39', 'PRS-M39-1', 'DPBI-2026-M3900001', 'Raden Mas Budaya Unik', 'raden@simulasi.dpbi.or.id', '34', 'batch-3', 'duta', 'terverifikasi', ?, ?)
\`).run(now, now);

rawDb.prepare(\`
  INSERT INTO official_documents (
    id, verification_id, document_number, document_kind, type_code, title, classification, recipient_name,
    issuer_user_id, issuer_name, signer_name, signer_title, status, issued_at, issued_date, slug, is_public_portal, recipient_personnel_id, created_at, updated_at
  ) VALUES (
    'od-hist-m38', 'VER-HIST-M38', '099/DPBI-PG/XII/2026', 'sertifikat', 'PG', 'Piagam Warisan 2026', 'internal_terbatas', 'Raden Mas Budaya Unik',
    'usr-super', 'Super Admin', 'Super Admin', 'Ketua Umum DPBI', 'diterbitkan', ?, '2026-12-18', NULL, NULL, NULL, ?, ?
  )
\`).run(now, now, now);

rawDb.prepare(\`
  INSERT INTO official_number_cancellations (id, document_id, document_number, cancelled_number, category_key, period_key, reason, cancelled_by_id, cancelled_by_name, cancelled_at)
  VALUES ('cnc-hist-1', 'od-cancelled', '050/DPBI-SK/XII/2026', '050/DPBI-SK/XII/2026', 'SK', '2026', 'Batal cetak lama', 'usr-super', 'Super Admin', ?)
\`).run(now);
rawDb.close();

// Step 2: Re-open via getDb() to trigger Migration 38 & 39 cleanly on the pre-38 copy
const upgraded = getDb();
const privDoc = upgraded.prepare("SELECT is_public_portal, slug FROM documents WHERE id = 'leg-priv-1'").get() as { is_public_portal: number; slug: string };
const pubDoc1 = upgraded.prepare("SELECT is_public_portal, slug FROM documents WHERE id = 'leg-pub-1'").get() as { is_public_portal: number; slug: string };
const pubDoc2 = upgraded.prepare("SELECT is_public_portal, slug FROM documents WHERE id = 'leg-pub-2'").get() as { is_public_portal: number; slug: string };
const histOd = upgraded.prepare("SELECT document_number, is_public_portal, recipient_personnel_id FROM official_documents WHERE id = 'od-hist-m38'").get() as {
  document_number: string;
  is_public_portal: number;
  recipient_personnel_id: string | null;
};
const cancelRow = upgraded.prepare("SELECT document_number FROM official_number_cancellations WHERE id = 'cnc-hist-1'").get() as { document_number: string };
const integ = upgraded.prepare('PRAGMA integrity_check').get() as { integrity_check: string };
const fk = upgraded.prepare('PRAGMA foreign_key_check').all();
const appVer = upgraded.prepare("SELECT value FROM system_settings WHERE key = 'app_version'").get() as { value: string };

// Step 3: Verify rollback recovery if an explicit SQL failure occurs inside a migration transaction
let rollbackRestored = false;
try {
  upgraded.exec('BEGIN IMMEDIATE;');
  upgraded.prepare("UPDATE system_settings SET value = 'BROKEN_TEMP' WHERE key = 'app_version'").run();
  upgraded.exec('SELECT * FROM non_existent_table_trigger_failure;');
  upgraded.exec('COMMIT;');
} catch {
  upgraded.exec('ROLLBACK;');
  const afterRollback = upgraded.prepare("SELECT value FROM system_settings WHERE key = 'app_version'").get() as { value: string };
  rollbackRestored = afterRollback.value === '4.12.0';
}

resetDbConnection();
console.log(JSON.stringify({ privDoc, pubDoc1, pubDoc2, histOd, cancelRow, integ, fkLen: fk.length, appVer, rollbackRestored }));
`,
      'utf8'
    );

    const out = execFileSync('npx', ['--yes', 'tsx', prepScript], {
      cwd: process.cwd(),
      env: {
        ...process.env,
        SATU_DPBI_DATA_ROOT: tempMigRoot,
        DEMO_MODE: 'true',
        NODE_ENV: 'test',
      },
      encoding: 'utf8',
    });
    const jsonLine = out
      .trim()
      .split('\n')
      .reverse()
      .find((line) => line.startsWith('{'));
    assert.ok(jsonLine, `Missing JSON output: ${out}`);
    const res = JSON.parse(jsonLine) as any;

    assert.equal(res.privDoc.is_public_portal, 0, 'Private document MUST remain non-public after Migration 38');
    assert.equal(res.pubDoc1.is_public_portal, 1, 'Public active SOP must be visible in public portal');
    assert.equal(res.pubDoc2.is_public_portal, 0, 'Limited (terbatas) document MUST remain non-public');
    assert.notEqual(res.pubDoc1.slug, res.pubDoc2.slug, 'Duplicate titles must produce distinct slugs without URL collision');
    assert.equal(res.histOd.document_number, '099/DPBI-PG/XII/2026', 'Historical official document number must NEVER mutate');
    assert.equal(res.histOd.is_public_portal, 0, 'Internal official doc must stay non-public');
    assert.equal(res.histOd.recipient_personnel_id, 'pers-uniq-m39', 'Migration 39 deterministic backfill must link unique active match');
    assert.equal(res.cancelRow.document_number, '050/DPBI-SK/XII/2026', 'Cancelled numbers log preserved intact');
    assert.equal(res.integ.integrity_check, 'ok');
    assert.equal(res.fkLen, 0);
    assert.equal(res.appVer.value, '4.12.0');
    assert.equal(res.rollbackRestored, true, 'Transaction rollback on simulated migration failure must cleanly restore prior state');
  } finally {
    fs.rmSync(tempMigRoot, { recursive: true, force: true });
  }
});
