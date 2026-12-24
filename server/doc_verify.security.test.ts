import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import cookieParser from 'cookie-parser';

const TEMP_DATA_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'satu-dpbi-doc-verify-test-'));
process.env.DEMO_MODE = 'true';
process.env.NODE_ENV = 'test';
process.env.SATU_DPBI_DATA_ROOT = TEMP_DATA_ROOT;

const { getDb, resetDbConnection } = await import('./db');
const { ensureOfficialDemoPdfFiles, ensureSeeded } = await import('./seed');
const { registerCoreRoutes } = await import('./routes');
const { registerModuleRoutes } = await import('./routes_modules');
const { registerWorkflowAndEmailRoutes } = await import('./routes_workflow_email');
const { registerProgramAndCorrespondenceRoutes } = await import('./routes_programs_correspondence');
const { registerAddendumRoutes } = await import('./routes_addendum');
const { registerDocVerifyRoutes } = await import('./routes_doc_verify');
const { requireNotInMaintenance, requireSafeOrigin } = await import('./security');
const {
  allocateNextOfficialNumber,
  generateOfficialTemplatePdf,
  generateQrSvgWithCenterLogo,
  inspectUploadedPdf,
  stampSignatureAndQrOnPdf,
} = await import('./docPdfService');
const {
  cancelPendingInactiveRemindersForUser,
  runInactiveLoginReminderSweep,
  sendTransactionalEmail,
} = await import('./email');
const { LEGACY_VERIFY_HOST, OFFICIAL_VERIFY_BASE_URL } = await import('../src/lib/documentVerify');

let server: http.Server;
let baseUrl = '';

async function requestRaw(
  urlPath: string,
  options: {
    method?: string;
    cookie?: string;
    body?: unknown;
    headers?: Record<string, string>;
    redirect?: 'manual' | 'follow';
  } = {}
) {
  const headers: Record<string, string> = {
    ...(options.headers || {}),
  };
  if (options.cookie) headers.cookie = options.cookie;
  let body: BodyInit | undefined;
  if (options.body instanceof FormData) {
    body = options.body;
  } else if (options.body !== undefined) {
    headers['content-type'] = 'application/json';
    body = JSON.stringify(options.body);
  }
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method: options.method || 'GET',
    headers,
    body,
    redirect: options.redirect || 'follow',
  });
  const buf = Buffer.from(await res.arrayBuffer());
  const text = buf.toString('utf8');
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
  return {
    status: res.status,
    headers: res.headers,
    buf,
    text,
    json,
    setCookie: cookies[0] || null,
  };
}

async function loginAs(email: string, password = 'Simulasi2026!'): Promise<string> {
  const res = await requestRaw('/api/auth/login', {
    method: 'POST',
    body: { email, password },
  });
  assert.equal(res.status, 200, `Login failed for ${email}: ${res.text}`);
  if (res.json?.requiresOtp) {
    const challengeId = String(res.json.challengeId || '');
    const otpCode = String(res.json.sandboxOtpPreview || '');
    const verifyRes = await requestRaw('/api/auth/verify-otp', {
      method: 'POST',
      body: { challengeId, otpCode },
    });
    assert.equal(verifyRes.status, 200, `OTP failed: ${verifyRes.text}`);
    assert.ok(verifyRes.setCookie);
    return verifyRes.setCookie!;
  }
  assert.ok(res.setCookie);
  return res.setCookie!;
}

before(async () => {
  const db = getDb();
  ensureSeeded(db);
  await ensureOfficialDemoPdfFiles(db);

  const app = express();
  app.use((req, res, next) => {
    const reqHost = String(req.headers['x-forwarded-host'] || req.hostname || '')
      .split(':')[0]
      .trim()
      .toLowerCase();
    if (reqHost === LEGACY_VERIFY_HOST) {
      const suffix = !req.originalUrl || req.originalUrl === '/' ? '' : req.originalUrl;
      res.redirect(301, `${OFFICIAL_VERIFY_BASE_URL}${suffix.startsWith('/') ? suffix : `/${suffix}`}`);
      return;
    }
    next();
  });
  app.use(express.json({ limit: '10mb' }));
  app.use(cookieParser());
  app.use('/api', requireSafeOrigin);
  app.use('/api', requireNotInMaintenance);
  registerCoreRoutes(app);
  registerModuleRoutes(app);
  registerWorkflowAndEmailRoutes(app);
  registerProgramAndCorrespondenceRoutes(app);
  registerAddendumRoutes(app);
  registerDocVerifyRoutes(app);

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

test('Legacy verify.dutapelajarberbudaya.web.id host redirects 301 to satu.dutapelajarberbudaya.web.id/verify', async () => {
  const res = await requestRaw('/DPBI-VRF-2026-SK0001', {
    headers: { 'x-forwarded-host': 'verify.dutapelajarberbudaya.web.id' },
    redirect: 'manual',
  });
  assert.equal(res.status, 301);
  assert.equal(res.headers.get('location'), 'https://satu.dutapelajarberbudaya.web.id/verify/DPBI-VRF-2026-SK0001');
});

test('Atomic numbering allocates monotonic Asia/Jakarta numbers across Surat, Proposal, and Sertifikat without gaps/reuse', () => {
  const db = getDb();
  const s1 = allocateNextOfficialNumber(db, {
    documentKind: 'surat_tugas',
    typeCode: 'ST',
    activityCode: 'RAKOR',
    issuedAt: '2026-04-12',
  });
  const s2 = allocateNextOfficialNumber(db, {
    documentKind: 'surat_tugas',
    typeCode: 'ST',
    activityCode: 'RAKOR',
    issuedAt: '2026-04-12',
  });
  const p1 = allocateNextOfficialNumber(db, {
    documentKind: 'proposal',
    typeCode: 'PRO',
    activityCode: 'LIT',
    issuedAt: '2026-04-12',
  });
  const c1 = allocateNextOfficialNumber(db, {
    documentKind: 'sertifikat',
    typeCode: 'PK',
    batchCode: 'B5',
    issuedAt: '2026-04-12',
  });
  assert.match(s1.documentNumber, /^\d{3}\/DPBI\/ST-RAKOR\/IV\/2026$/);
  assert.equal(s2.seq, s1.seq + 1);
  assert.match(p1.documentNumber, /^\d{3}\/DPBI\/PRO-LIT\/IV\/2026$/);
  assert.match(c1.documentNumber, /^DPBI\/SERT\/PK\/B5\/2026\/\d{3}$/);
});

test('PDF generator, QR centered logo SVG, TTE stamp, and inspection service work end-to-end', async () => {
  const qrSvg = generateQrSvgWithCenterLogo('https://satu.dutapelajarberbudaya.web.id/verify/DPBI-VRF-TEST-01', 220);
  assert.ok(qrSvg.includes('<svg') && qrSvg.includes('<rect'), 'Expected QR SVG markup');
  assert.ok(qrSvg.includes('data:image/png;base64,'), 'Expected centered DPBI logo embedded in QR SVG');

  const draftPdf = await generateOfficialTemplatePdf({
    documentKind: 'surat_tugas',
    title: 'Surat Tugas Uji Integrasi',
    documentNumber: null,
    verificationId: 'DPBI-VRF-UNIT-001',
    subject: 'Pengujian TTE & QR',
    recipientName: 'Niken Larasati',
    unitOrRegion: 'Nasional',
    signerName: 'Raden Bagus Prasetyo',
    signerTitle: 'Ketua Umum DPBI',
    issuedDate: '2026-05-10',
    bodyText: 'Dengan ini menugaskan saudari untuk mengikuti koordinasi nasional DPBI.',
  });
  const stamped = await stampSignatureAndQrOnPdf(draftPdf, {
    documentNumber: '099/DPBI/ST/V/2026',
    verificationId: 'DPBI-VRF-UNIT-001',
    signerName: 'Raden Bagus Prasetyo',
    signerTitle: 'Ketua Umum DPBI',
    signedAtIso: new Date().toISOString(),
    trustLevel: 'satu_dpbi_internal_tte',
    placement: { page: 1, sigX: 332, sigY: 84, sigWidth: 224, sigHeight: 84, qrX: 46, qrY: 84, qrSize: 82 },
  });
  assert.ok(stamped.finalPdfBuffer.subarray(0, 5).toString('ascii') === '%PDF-');
  assert.equal(stamped.sha256Hex.length, 64);

  const inspValid = await inspectUploadedPdf(stamped.finalPdfBuffer, {
    documentKind: 'surat_tugas',
    expectedOrientation: 'portrait',
    expectedNumber: '099/DPBI/ST/V/2026',
  });
  assert.equal(inspValid.status, 'Lolos pemeriksaan otomatis');

  const inspBad = await inspectUploadedPdf(Buffer.from('not-a-pdf'), {
    documentKind: 'surat_tugas',
    expectedOrientation: 'portrait',
  });
  assert.equal(inspBad.status, 'Gagal pemeriksaan');
});

test('Public verification enforces zero-PII, SHA-256 tamper detection, revoked PDF lock, and numbering non-reuse', async () => {
  const superCookie = await loginAs('superadmin@simulasi.dpbi.or.id');
  const wakilCookie = await loginAs('wakil@simulasi.dpbi.or.id');
  const dutaCookie = await loginAs('duta.jabar@simulasi.dpbi.or.id');

  // Create document as Duta (status draft)
  const createRes = await requestRaw('/api/doc-center/documents', {
    method: 'POST',
    cookie: dutaCookie,
    body: {
      documentKind: 'surat_keterangan',
      title: 'Surat Keterangan Pengabdian Uji RBAC',
      subject: 'Pengabdian Literasi Budaya',
      recipientName: 'Raka Pratama',
      description: 'Menerangkan keaktifan sebagai Duta Pelajar Berbudaya Indonesia.',
      submitImmediately: true,
    },
  });
  assert.equal(createRes.status, 201, createRes.text);
  const createdDoc = (createRes.json?.document as Record<string, unknown>) || {};
  const docId = String(createdDoc.id);
  const verId = String(createdDoc.verificationId);

  // Public verify on pending document -> belum_resmi (no PII leaked)
  const pendingPub = await requestRaw(`/api/public/verify/${encodeURIComponent(verId)}`);
  assert.equal(pendingPub.status, 200);
  assert.equal(pendingPub.json?.status, 'belum_resmi');
  assert.equal(pendingPub.json?.valid, false);

  // RBAC: Wakil & Duta MUST be forbidden (403) from Super Admin approval
  const forbiddenWakil = await requestRaw(`/api/doc-center/documents/${docId}/approve`, {
    method: 'POST',
    cookie: wakilCookie,
    body: { inspectedPreview: true },
  });
  assert.equal(forbiddenWakil.status, 403);
  const forbiddenDuta = await requestRaw(`/api/doc-center/documents/${docId}/approve`, {
    method: 'POST',
    cookie: dutaCookie,
    body: { inspectedPreview: true },
  });
  assert.equal(forbiddenDuta.status, 403);

  // Approval without inspectedPreview MUST fail 422
  const noCheckRes = await requestRaw(`/api/doc-center/documents/${docId}/approve`, {
    method: 'POST',
    cookie: superCookie,
    body: { inspectedPreview: false },
  });
  assert.equal(noCheckRes.status, 422);

  // Super Admin approves with inspectedPreview: true
  const approveRes = await requestRaw(`/api/doc-center/documents/${docId}/approve`, {
    method: 'POST',
    cookie: superCookie,
    body: { inspectedPreview: true, trustLevel: 'satu_dpbi_internal_tte', note: 'Lulus inspeksi visual' },
  });
  assert.equal(approveRes.status, 200, approveRes.text);
  const approvedDoc = (approveRes.json?.document as Record<string, unknown>) || {};
  const assignedNumber = String(approvedDoc.documentNumber || '');
  assert.ok(assignedNumber.includes('/DPBI/'), `Expected formatted number, got ${assignedNumber}`);

  // Double-approve MUST return 409 conflict
  const doubleApproveRes = await requestRaw(`/api/doc-center/documents/${docId}/approve`, {
    method: 'POST',
    cookie: superCookie,
    body: { inspectedPreview: true },
  });
  assert.equal(doubleApproveRes.status, 409);

  // Public verify -> valid + statusHistory + zero PII
  const validPub = await requestRaw(`/api/public/verify/${encodeURIComponent(verId)}`);
  assert.equal(validPub.status, 200);
  assert.equal(validPub.json?.status, 'valid');
  assert.equal(validPub.json?.valid, true);
  assert.equal(validPub.json?.documentNumber, assignedNumber);
  assert.ok(Array.isArray(validPub.json?.statusHistory), 'Expected statusHistory array on public verify response');
  const pubText = validPub.text.toLowerCase();
  assert.ok(!pubText.includes('password_hash') && !pubText.includes('@simulasi.dpbi.or.id'), 'Public verify leaked internal email/PII');

  // Public QR SVG + PDF download
  const qrRes = await requestRaw(`/api/public/verify/${encodeURIComponent(verId)}/qr.svg`);
  assert.equal(qrRes.status, 200);
  assert.ok(qrRes.text.includes('<svg'));

  const pdfRes = await requestRaw(`/api/public/verify/${encodeURIComponent(verId)}/preview-pdf`);
  assert.equal(pdfRes.status, 200);
  assert.equal(pdfRes.buf.subarray(0, 5).toString('ascii'), '%PDF-');

  // Hash verification: original bytes pass, 1 tampered byte -> hash_mismatch even if valid ID supplied
  const goodForm = new FormData();
  goodForm.append('verificationId', verId);
  goodForm.append('file', new Blob([pdfRes.buf], { type: 'application/pdf' }), 'valid.pdf');
  const goodHashRes = await requestRaw('/api/public/verify/check-hash', { method: 'POST', body: goodForm });
  assert.equal(goodHashRes.status, 200);
  assert.equal(goodHashRes.json?.status, 'valid');
  assert.equal(goodHashRes.json?.hashMatchesUploadedFile, true);

  const tamperedBytes = Buffer.from(pdfRes.buf);
  tamperedBytes[tamperedBytes.length - 10] ^= 0xff;
  const badForm = new FormData();
  badForm.append('verificationId', verId);
  badForm.append('file', new Blob([tamperedBytes], { type: 'application/pdf' }), 'tampered.pdf');
  const badHashRes = await requestRaw('/api/public/verify/check-hash', { method: 'POST', body: badForm });
  assert.equal(badHashRes.status, 200);
  assert.equal(badHashRes.json?.status, 'hash_mismatch');
  assert.equal(badHashRes.json?.valid, false);
  assert.equal(badHashRes.json?.hashMatchesUploadedFile, false);

  // Revoke separates public reason vs internal note & blocks public PDF preview
  const revokeRes = await requestRaw(`/api/doc-center/documents/${docId}/revoke`, {
    method: 'POST',
    cookie: superCookie,
    body: {
      publicReason: 'Digantikan oleh Surat Keterangan versi terbaru.',
      internalNote: 'RAHASIA-AUDIT: Ditemukan koreksi redaksi internal.',
    },
  });
  assert.equal(revokeRes.status, 200, revokeRes.text);

  const revokedPub = await requestRaw(`/api/public/verify/${encodeURIComponent(verId)}`);
  assert.equal(revokedPub.status, 200);
  assert.equal(revokedPub.json?.status, 'dicabut');
  assert.equal(revokedPub.json?.valid, false);
  assert.equal(revokedPub.json?.revocationReasonPublic, 'Digantikan oleh Surat Keterangan versi terbaru.');
  assert.ok(!revokedPub.text.includes('RAHASIA-AUDIT'), 'Internal audit note leaked publicly!');

  const revokedPdfRes = await requestRaw(`/api/public/verify/${encodeURIComponent(verId)}/preview-pdf`);
  assert.equal(revokedPdfRes.status, 404);

  // Numbering sequence must never reuse revoked document number on subsequent approval
  const createRes2 = await requestRaw('/api/doc-center/documents', {
    method: 'POST',
    cookie: superCookie,
    body: {
      documentKind: 'surat_keterangan',
      title: 'Surat Keterangan Pengganti',
      recipientName: 'Raka Pratama',
      submitImmediately: true,
    },
  });
  const doc2Id = String(((createRes2.json?.document as Record<string, unknown>) || {}).id);
  const approveRes2 = await requestRaw(`/api/doc-center/documents/${doc2Id}/approve`, {
    method: 'POST',
    cookie: superCookie,
    body: { inspectedPreview: true },
  });
  const assignedNumber2 = String(((approveRes2.json?.document as Record<string, unknown>) || {}).documentNumber || '');
  assert.notEqual(assignedNumber2, assignedNumber);
});

test('Bulk certificate batch handles 100 rows cleanly with RBAC, Super Admin minting, and private ZIP download', async () => {
  const superCookie = await loginAs('superadmin@simulasi.dpbi.or.id');
  const sekretariatCookie = await loginAs('sekretariat@simulasi.dpbi.or.id');

  const rows = Array.from({ length: 100 }, (_, i) => ({
    rowIndex: i + 1,
    recipientName: `Peserta Uji Sertifikat ${String(i + 1).padStart(3, '0')}`,
    certTypeCode: 'PK',
    batchCode: 'U1',
    year: 2026,
    activityName: 'Simposium Uji Kapasitas 100 Baris',
    issuedDate: '2026-06-15',
    signerTitle: 'Ketua Umum DPBI',
    notes: 'Baris uji massal',
  }));

  const createBatchRes = await requestRaw('/api/doc-center/batches', {
    method: 'POST',
    cookie: sekretariatCookie,
    body: {
      title: 'Uji Batch 100 Sertifikat',
      templateId: 'dtpl-sert-pk',
      certTypeCode: 'PK',
      batchCode: 'U1',
      year: 2026,
      signerName: 'Raden Bagus Prasetyo',
      signerTitle: 'Ketua Umum DPBI',
      submitImmediately: true,
      rows,
    },
  });
  assert.equal(createBatchRes.status, 201, createBatchRes.text);
  const batchId = String(createBatchRes.json?.batchId || '');

  // Sekretariat cannot approve batch
  const forbiddenBatchApprove = await requestRaw(`/api/doc-center/batches/${batchId}/approve`, {
    method: 'POST',
    cookie: sekretariatCookie,
    body: { sync: true },
  });
  assert.equal(forbiddenBatchApprove.status, 403);

  // Super Admin mints 100 rows synchronously in test
  const approveBatchRes = await requestRaw(`/api/doc-center/batches/${batchId}/approve`, {
    method: 'POST',
    cookie: superCookie,
    body: { sync: true, note: 'Sah uji massal 100 baris' },
  });
  assert.equal(approveBatchRes.status, 200, approveBatchRes.text);
  assert.equal(approveBatchRes.json?.issuedCount, 100);
  assert.equal(approveBatchRes.json?.failedCount, 0);

  // ZIP download succeeds for authorized user & is blocked for unauthenticated visitor
  const unauthZip = await requestRaw(`/api/doc-center/batches/${batchId}/download-zip`);
  assert.equal(unauthZip.status, 401);

  const authZip = await requestRaw(`/api/doc-center/batches/${batchId}/download-zip`, { cookie: superCookie });
  assert.equal(authZip.status, 200);
  assert.equal(authZip.buf.subarray(0, 2).toString('ascii'), 'PK');
});

test('Inactive login reminder 7/14/30d sweep respects idempotency, anchor reset, user opt-out, exclusions, and mandatory security emails', async () => {
  const db = getDb();
  const baseNow = Date.parse('2026-07-01T10:00:00Z');
  const dayMs = 86_400_000;

  // Create 2 test users inactive 15 days + configure opt-out on one and exclusion on another
  const uActiveEligible = 'usr-inact-eligible';
  const uOptedOut = 'usr-inact-optout';
  const uExcluded = 'usr-inact-excluded';
  const uDeactivated = 'usr-inact-disabled';
  const login15dAgo = new Date(baseNow - 15 * dayMs).toISOString();

  const insUser = db.prepare(
    `INSERT INTO users (id, email, password_hash, full_name, role, bidang, province_code, account_status, last_login_at, created_at)
     VALUES (?, ?, 'hash', ?, 'duta', 'Pendidikan', '32', ?, ?, ?)`
  );
  insUser.run(uActiveEligible, 'eligible.15d@example.org', 'Kandidat 15 Hari', 'aktif', login15dAgo, login15dAgo);
  insUser.run(uOptedOut, 'optout.15d@example.org', 'Kandidat OptOut', 'aktif', login15dAgo, login15dAgo);
  insUser.run(uExcluded, 'excluded.15d@example.org', 'Kandidat Excluded', 'aktif', login15dAgo, login15dAgo);
  insUser.run(uDeactivated, 'disabled.15d@example.org', 'Kandidat Nonaktif', 'nonaktif', login15dAgo, login15dAgo);

  db.prepare(
    `INSERT INTO notification_preferences (user_id, email_dokumen, email_proposal, email_tugas, email_kegiatan, email_pengingat_aktif, updated_at)
     VALUES (?, 0, 1, 1, 1, 0, ?)`
  ).run(uOptedOut, new Date(baseNow).toISOString());

  db.prepare(
    `INSERT INTO inactive_reminder_exclusions (user_id, reason, excluded_by_id, excluded_by_name, created_at)
     VALUES (?, 'Cuti resmi', 'usr-super', 'Super Admin', ?)`
  ).run(uExcluded, new Date(baseNow).toISOString());

  // 1. First sweep sends stage 14 only to uActiveEligible (not opt-out, not excluded, not nonaktif)
  const sweep1 = await runInactiveLoginReminderSweep(db, { nowMs: baseNow, forceEvenIfDisabled: true });
  const sentIds1 = sweep1.details.map((d) => `${d.userId}:${d.stageDays}:${d.status}`);
  assert.ok(sentIds1.some((x) => x.startsWith(`${uActiveEligible}:14:`)), `Expected eligible user reminder: ${sentIds1.join(',')}`);
  assert.ok(!sentIds1.some((x) => x.startsWith(uOptedOut)), 'Opted-out user must be skipped');
  assert.ok(!sentIds1.some((x) => x.startsWith(uExcluded)), 'Excluded user must be skipped');
  assert.ok(!sentIds1.some((x) => x.startsWith(uDeactivated)), 'Deactivated user must be skipped');

  // 2. Repeated sweep at same timestamp -> strictly idempotent (zero duplicate send for uActiveEligible stage 14)
  const sweep2 = await runInactiveLoginReminderSweep(db, { nowMs: baseNow + 60_000, forceEvenIfDisabled: true });
  assert.ok(!sweep2.details.some((d) => d.userId === uActiveEligible && d.stageDays === 14));

  // 3. Advancing to 32 days triggers stage 30
  const sweep30 = await runInactiveLoginReminderSweep(db, { nowMs: baseNow + 18 * dayMs, forceEvenIfDisabled: true });
  assert.ok(sweep30.details.some((d) => d.userId === uActiveEligible && d.stageDays === 30));

  // 4. Re-login updates last_login_at anchor -> resets future cycle (stage 7 does not fire prematurely)
  const freshLoginIso = new Date(baseNow + 19 * dayMs).toISOString();
  db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(freshLoginIso, uActiveEligible);
  const sweepAfterLogin = await runInactiveLoginReminderSweep(db, { nowMs: baseNow + 20 * dayMs, forceEvenIfDisabled: true });
  assert.ok(!sweepAfterLogin.details.some((d) => d.userId === uActiveEligible));

  // 5. Notification preference category gating: muted emailDokumen blocks doc submission notice, NEVER blocks mandatory OTP/revocation
  const docMutedRes = await sendTransactionalEmail(db, {
    templateCode: 'dokumen_diajukan_verifikasi',
    toEmail: 'optout.15d@example.org',
    toName: 'Kandidat OptOut',
    userId: uOptedOut,
    fallbackSubject: 'Dokumen Diajukan',
    fallbackBody: 'Dokumen diajukan untuk verifikasi',
  });
  assert.equal(docMutedRes.status, 'dilewati_preferensi_pengguna');

  const otpMandatoryRes = await sendTransactionalEmail(db, {
    templateCode: 'kode_otp_login',
    toEmail: 'optout.15d@example.org',
    toName: 'Kandidat OptOut',
    userId: uOptedOut,
    kodeOtp: '123456',
    fallbackSubject: 'Kode OTP Login',
    fallbackBody: 'Kode OTP Anda: {{kode_otp}}',
  });
  assert.notEqual(otpMandatoryRes.status, 'dilewati_preferensi_pengguna');
  assert.ok(otpMandatoryRes.ok);

  const revokeMandatoryRes = await sendTransactionalEmail(db, {
    templateCode: 'dokumen_dicabut_resmi',
    toEmail: 'optout.15d@example.org',
    toName: 'Kandidat OptOut',
    userId: uOptedOut,
    fallbackSubject: 'Pencabutan Dokumen Resmi',
    fallbackBody: 'Dokumen dicabut',
  });
  assert.notEqual(revokeMandatoryRes.status, 'dilewati_preferensi_pengguna');
  assert.ok(revokeMandatoryRes.ok);
});

test('Archived personnel are excluded from inactive reminders and pending reminders cancel on login', async () => {
  const db = getDb();
  const baseNow = Date.parse('2026-07-10T10:00:00Z');
  const login10dAgo = new Date(baseNow - 10 * 86_400_000).toISOString();

  const pArchId = 'pers-inact-arch';
  db.prepare(
    `INSERT INTO personnel (id, member_number, reference_number, full_name, email, province_code, batch_id, personnel_status, archived_at, created_at, updated_at)
     VALUES (?, 'DPBI-2026-9901', 'DPBI/PERS/2026/9901', 'Alumni Arsip', 'archived.user@example.org', '32', 'batch-2026-a1', 'diarsipkan', ?, ?, ?)`
  ).run(pArchId, login10dAgo, login10dAgo, login10dAgo);

  const uArchId = 'usr-inact-arch';
  db.prepare(
    `INSERT INTO users (id, email, password_hash, full_name, role, bidang, province_code, personnel_id, account_status, last_login_at, created_at)
     VALUES (?, 'archived.user@example.org', 'hash', 'User Arsip', 'duta', 'Pendidikan', '32', ?, 'aktif', ?, ?)`
  ).run(uArchId, pArchId, login10dAgo, login10dAgo);

  const sweepArch = await runInactiveLoginReminderSweep(db, { nowMs: baseNow, forceEvenIfDisabled: true });
  assert.ok(!sweepArch.details.some((d) => d.userId === uArchId), 'Archived personnel account must not receive inactive reminders');

  // Pending email queue items for a user are cancelled cleanly upon login
  const qCampId = crypto.randomUUID();
  const qItemId = crypto.randomUUID();
  db.prepare(
    `INSERT INTO email_campaigns (id, title, subject, body_text, audience_filter_json, delivery_mode, status, created_by, created_by_name, created_at)
     VALUES (?, 'Pengingat Tidak Aktif', 'Subj', 'Body', '{}', 'sandbox_outbox', 'dalam_antrean', 'usr-super', 'Super Admin', ?)`
  ).run(qCampId, login10dAgo);
  db.prepare(
    `INSERT INTO email_queue (id, campaign_id, recipient_user_id, recipient_email, recipient_name, subject_rendered, body_rendered, queue_status, created_at)
     VALUES (?, ?, 'usr-inact-eligible', 'eligible.15d@example.org', 'Kandidat', 'Subj', 'Body', 'dalam_antrean', ?)`
  ).run(qItemId, qCampId, login10dAgo);

  const cancelledCount = cancelPendingInactiveRemindersForUser(db, 'usr-inact-eligible');
  assert.ok(cancelledCount >= 1);
  const qRow = db.prepare('SELECT queue_status, cancelled_at FROM email_queue WHERE id = ?').get(qItemId) as {
    queue_status: string;
    cancelled_at: string | null;
  };
  assert.equal(qRow.queue_status, 'dibatalkan');
  assert.ok(qRow.cancelled_at);
});

test('Doc-Center footer settings (Super Admin only) & Two-Person Approval for backup_restore work end-to-end', async () => {
  const superCookie = await loginAs('superadmin@simulasi.dpbi.or.id');
  const wakilCookie = await loginAs('wakil@simulasi.dpbi.or.id');
  const dutaCookie = await loginAs('duta.jabar@simulasi.dpbi.or.id');

  // Non-super-admin cannot change footer text
  const deniedSettings = await requestRaw('/api/doc-center/settings', {
    method: 'PATCH',
    cookie: dutaCookie,
    body: { officialDocFooterText: 'Teks baru minimal dua puluh karakter.' },
  });
  assert.equal(deniedSettings.status, 403);

  const customFooter = 'Catatan footer resmi pengujian SATU DPBI yang valid lebih dari 20 karakter.';
  const okSettings = await requestRaw('/api/doc-center/settings', {
    method: 'PATCH',
    cookie: superCookie,
    body: { officialDocFooterText: customFooter },
  });
  assert.equal(okSettings.status, 200);
  assert.equal(okSettings.json?.officialDocFooterText, customFooter);

  // Create a backup first, then test Two-Person Approval backup_restore
  const bakRes = await requestRaw('/api/system/backup', {
    method: 'POST',
    cookie: superCookie,
  });
  assert.equal(bakRes.status, 201, bakRes.text);
  const backupId = String(bakRes.json?.id || '');
  assert.ok(backupId);

  const tpaReq = await requestRaw('/api/two-person-approvals', {
    method: 'POST',
    cookie: wakilCookie,
    body: {
      actionType: 'backup_restore',
      targetType: 'backup',
      targetId: backupId,
      targetLabel: String(bakRes.json?.backupName || backupId),
      reason: 'Uji persetujuan pemulihan dua orang',
    },
  });
  assert.equal(tpaReq.status, 201, tpaReq.text);
  const tpaId = String(tpaReq.json?.id || '');

  // Non-super_admin requester cannot self-approve
  const selfTry = await requestRaw(`/api/two-person-approvals/${tpaId}/decide`, {
    method: 'POST',
    cookie: wakilCookie,
    body: { decision: 'disetujui' },
  });
  assert.equal(selfTry.status, 403);

  // Second authorized leader rejects safely (testing dispatch wiring without swapping live test DB mid-suite)
  const secondDecide = await requestRaw(`/api/two-person-approvals/${tpaId}/decide`, {
    method: 'POST',
    cookie: superCookie,
    body: { decision: 'ditolak', decisionNote: 'Verifikasi dua orang lulus' },
  });
  assert.equal(secondDecide.status, 200, secondDecide.text);
  assert.equal(secondDecide.json?.status, 'ditolak');
});

test('v4.4.0 Doc Center: QR PNG endpoint, DOCX submission & verify check-hash, Korwil regional approval RBAC, and attachments', async () => {
  const JSZip = (await import('jszip')).default;
  const validZip = new JSZip();
  validZip.file('[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"></Types>');
  validZip.file(
    'word/document.xml',
    '<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Duta Pelajar Berbudaya Indonesia - Pengajuan Resmi Jabar</w:t></w:r></w:p></w:body></w:document>'
  );
  const validDocxBuf = await validZip.generateAsync({ type: 'nodebuffer' });

  const superCookie = await loginAs('superadmin@simulasi.dpbi.or.id');
  const korwilJabarCookie = await loginAs('korwil.jabar@simulasi.dpbi.or.id');
  const korwilBaliCookie = await loginAs('korwil.bali@simulasi.dpbi.or.id');
  const dutaJabarCookie = await loginAs('duta.jabar@simulasi.dpbi.or.id');

  // 1. Public QR PNG endpoint serves genuine PNG magic bytes + ?download=1 attachment header
  const qrPngRes = await requestRaw('/api/public/verify/DPBI-VRF-2026-SK0001/qr.png?download=1');
  assert.equal(qrPngRes.status, 200);
  assert.equal(qrPngRes.headers.get('content-type'), 'image/png');
  assert.ok((qrPngRes.headers.get('content-disposition') || '').includes('attachment'));
  assert.equal(qrPngRes.buf[0], 0x89);
  assert.equal(qrPngRes.buf[1], 0x50);
  assert.equal(qrPngRes.buf[2], 0x4e);
  assert.equal(qrPngRes.buf[3], 0x47);

  // 2. Submit DOCX in Doc Center & verify PGJ submission number
  const docForm = new FormData();
  docForm.append('documentKind', 'surat_keterangan');
  docForm.append('title', 'Surat Keterangan Pengabdian Jawa Barat v440');
  docForm.append('unitOrRegion', 'Jawa Barat');
  docForm.append('provinceCode', '32');
  docForm.append('signerName', 'Koordinator Wilayah Jawa Barat');
  docForm.append('signerTitle', 'Koordinator Wilayah Jawa Barat');
  docForm.append('submitImmediately', 'true');
  docForm.append(
    'file',
    new Blob([new Uint8Array(validDocxBuf)], {
      type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    }),
    'pengajuan-jabar.docx'
  );
  const docCreateRes = await requestRaw('/api/doc-center/documents', {
    method: 'POST',
    cookie: dutaJabarCookie,
    body: docForm,
  });
  assert.equal(docCreateRes.status, 201, docCreateRes.text);
  const docObj = (docCreateRes.json?.document || {}) as {
    id: string;
    verificationId: string;
    submissionNumber: string;
    provinceCode: string;
  };
  const docId = docObj.id;
  const verId = docObj.verificationId;
  assert.ok(docObj.submissionNumber.startsWith('PGJ-'));
  assert.equal(docObj.provinceCode, '32');

  // 3. Upload & download a supporting attachment (.png)
  const samplePng = Buffer.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
    0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
    0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77, 0x53, 0xde,
  ]);
  const attFd = new FormData();
  attFd.append('file', new Blob([samplePng], { type: 'image/png' }), 'bukti-pendukung.png');
  const attUpload = await requestRaw(`/api/doc-center/documents/${docId}/attachments`, {
    method: 'POST',
    cookie: dutaJabarCookie,
    body: attFd,
  });
  assert.equal(attUpload.status, 201, attUpload.text);
  const attId = String(((attUpload.json?.attachment || {}) as { id?: string }).id || '');
  assert.ok(attId);

  // Download attachment succeeds for authorized regional user and is denied cross-province
  const attDlOk = await requestRaw(`/api/doc-center/attachments/${attId}/download`, {
    cookie: korwilJabarCookie,
  });
  assert.equal(attDlOk.status, 200);
  const attDlDeny = await requestRaw(`/api/doc-center/attachments/${attId}/download`, {
    cookie: korwilBaliCookie,
  });
  assert.equal(attDlDeny.status, 403);

  // Pre-issuance attachment delete succeeds, then re-attach for issued archive immutability check
  const attDelOpen = await requestRaw(`/api/doc-center/documents/${docId}/attachments/${attId}`, {
    method: 'DELETE',
    cookie: dutaJabarCookie,
  });
  assert.equal(attDelOpen.status, 200);

  const attFd2 = new FormData();
  attFd2.append('file', new Blob([samplePng], { type: 'image/png' }), 'bukti-pendukung-final.png');
  const attUpload2 = await requestRaw(`/api/doc-center/documents/${docId}/attachments`, {
    method: 'POST',
    cookie: dutaJabarCookie,
    body: attFd2,
  });
  assert.equal(attUpload2.status, 201, attUpload2.text);
  const attId2 = String(((attUpload2.json?.attachment || {}) as { id?: string }).id || '');
  assert.ok(attId2);

  // 4. Korwil Bali (51) CANNOT approve Jabar's (32) doc -> 403; Korwil Jabar CAN approve; Korwil CANNOT revoke
  const crossProvinceApprove = await requestRaw(`/api/doc-center/documents/${docId}/approve`, {
    method: 'POST',
    cookie: korwilBaliCookie,
    body: { inspectedPreview: true },
  });
  assert.equal(crossProvinceApprove.status, 403);

  const ownProvinceApprove = await requestRaw(`/api/doc-center/documents/${docId}/approve`, {
    method: 'POST',
    cookie: korwilJabarCookie,
    body: { inspectedPreview: true, trustLevel: 'satu_dpbi_internal_tte' },
  });
  assert.equal(ownProvinceApprove.status, 200, ownProvinceApprove.text);
  assert.equal(
    (ownProvinceApprove.json?.document as { status?: string } | undefined)?.status,
    'diterbitkan'
  );

  const korwilRevoke = await requestRaw(`/api/doc-center/documents/${docId}/revoke`, {
    method: 'POST',
    cookie: korwilJabarCookie,
    body: { reason: 'Coba cabut tanpa wewenang super admin' },
  });
  assert.equal(korwilRevoke.status, 403);

  // 5. Public DOCX verification check matches stored source DOCX hash 100%
  const docxCheckFd = new FormData();
  docxCheckFd.append(
    'file',
    new Blob([new Uint8Array(validDocxBuf)], {
      type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    }),
    'pengajuan-jabar.docx'
  );
  docxCheckFd.append('query', verId);
  const docxCheckRes = await requestRaw('/api/public/verify/check-hash', {
    method: 'POST',
    body: docxCheckFd,
  });
  assert.equal(docxCheckRes.status, 200, docxCheckRes.text);
  assert.equal(docxCheckRes.json?.status, 'valid');
  assert.equal(docxCheckRes.json?.matchedArtifactType, 'source_docx');
  assert.equal(docxCheckRes.json?.hashMatchesUploadedFile, true);

  // Post-issuance attachments are locked (409 Conflict)
  const attDelLocked = await requestRaw(`/api/doc-center/documents/${docId}/attachments/${attId2}`, {
    method: 'DELETE',
    cookie: superCookie,
  });
  assert.equal(attDelLocked.status, 409);
});

test('v4.4.0 Redesign: Hyphen slug lookup, Cache-Control no-store, PDF FlateDecode extraction, QR source check, and Launch Readiness RBAC', async () => {
  const superCookie = await loginAs('superadmin@simulasi.dpbi.or.id');
  const dutaCookie = await loginAs('duta.jabar@simulasi.dpbi.or.id');

  // 1. Hyphen slug lookup & no-store headers on seeded valid document
  const seededSlugRes = await requestRaw('/api/public/verify/001-DPBI-SK-VIII-2026');
  assert.equal(seededSlugRes.status, 200);
  assert.equal(seededSlugRes.json?.verificationStatus, 'valid');
  assert.equal(seededSlugRes.json?.suggestedRoute, '/verify/valid/001-DPBI-SK-VIII-2026');
  assert.match(seededSlugRes.headers.get('cache-control') || '', /no-store/i);

  // 2. ?source=qr rejects untrusted external domain with token_qr_tidak_valid
  const badQrRes = await requestRaw(
    `/api/public/verify/${encodeURIComponent('https://evil.example.org/verify/DPBI-VRF-2026-SK0001')}?source=qr`
  );
  assert.equal(badQrRes.status, 200);
  assert.equal(badQrRes.json?.verificationStatus, 'token_qr_tidak_valid');

  // 3. FlateDecode PDF check-hash WITHOUT query param matches generated PDF automatically & updates immediately on revoke
  const createRes = await requestRaw('/api/doc-center/documents', {
    method: 'POST',
    cookie: superCookie,
    body: {
      documentKind: 'surat_tugas',
      title: 'Surat Tugas Uji FlateDecode & Revoke',
      subject: 'Audit Kesiapan v4.4.0',
      recipientName: 'Siti Rahmawati',
      submitImmediately: true,
    },
  });
  assert.equal(createRes.status, 201, createRes.text);
  const docId = String(((createRes.json?.document as Record<string, unknown>) || {}).id);
  const verId = String(((createRes.json?.document as Record<string, unknown>) || {}).verificationId);

  const approveRes = await requestRaw(`/api/doc-center/documents/${docId}/approve`, {
    method: 'POST',
    cookie: superCookie,
    body: { inspectedPreview: true, trustLevel: 'satu_dpbi_internal_tte' },
  });
  assert.equal(approveRes.status, 200, approveRes.text);
  const docNo = String(((approveRes.json?.document as Record<string, unknown>) || {}).documentNumber || '');
  const expectedSlug = docNo.replace(/\//g, '-');

  const pdfRes = await requestRaw(`/api/public/verify/${encodeURIComponent(verId)}/preview-pdf`);
  assert.equal(pdfRes.status, 200);

  // Upload PDF WITHOUT passing query/verificationId
  const autoPdfFd = new FormData();
  autoPdfFd.append('file', new Blob([pdfRes.buf], { type: 'application/pdf' }), 'auto-detect.pdf');
  const autoCheckRes = await requestRaw('/api/public/verify/check-hash', {
    method: 'POST',
    body: autoPdfFd,
  });
  assert.equal(autoCheckRes.status, 200);
  assert.equal(autoCheckRes.json?.verificationStatus, 'valid');
  assert.equal(autoCheckRes.json?.hashMatchesUploadedFile, true);
  assert.equal(autoCheckRes.json?.suggestedRoute, `/verify/valid/${expectedSlug}`);

  // Revoke and immediately re-query same slug -> flips live without stale cache
  const revRes = await requestRaw(`/api/doc-center/documents/${docId}/revoke`, {
    method: 'POST',
    cookie: superCookie,
    body: { publicReason: 'Pengujian status invalid setelah pencabutan.' },
  });
  assert.equal(revRes.status, 200);
  const postRevokeSlug = await requestRaw(`/api/public/verify/${encodeURIComponent(expectedSlug)}`);
  assert.equal(postRevokeSlug.status, 200);
  assert.equal(postRevokeSlug.json?.verificationStatus, 'dicabut');
  assert.equal(postRevokeSlug.json?.suggestedRoute, `/verify/invalid/${expectedSlug}`);

  // 4. Launch Readiness endpoint RBAC & truthful check reporting
  const dutaReadiness = await requestRaw('/api/system/launch-readiness', { cookie: dutaCookie });
  assert.equal(dutaReadiness.status, 403);

  const adminReadiness = await requestRaw('/api/system/launch-readiness', { cookie: superCookie });
  assert.equal(adminReadiness.status, 200, adminReadiness.text);
  assert.equal(adminReadiness.json?.version, '4.12.0');
  assert.equal(adminReadiness.json?.goNoGo, 'BERSYARAT');
  const checks = adminReadiness.json?.checks as Array<{ id: string; result: string; auditStatus?: string }>;
  assert.ok(Array.isArray(checks) && checks.length >= 12);
  const dbCheck = checks.find((c) => c.id === 'db_integrity');
  const demoCheck = checks.find((c) => c.id === 'runtime_demo_mode');
  const smtpCheck = checks.find((c) => c.id === 'smtp_external');
  const psreCheck = checks.find((c) => c.id === 'psre_external');
  const uploadCheck = checks.find((c) => c.id === 'upload_security');
  assert.ok(dbCheck && demoCheck && smtpCheck && psreCheck && uploadCheck);
  // Test environment has DEMO_MODE=true and no SMTP/PSrE, so it must report honestly (never fake 'Lulus'/'PASS')
  assert.equal(dbCheck?.auditStatus, 'PASS');
  assert.equal(uploadCheck?.auditStatus, 'PASS');
  assert.equal(demoCheck?.result, 'Perlu perbaikan');
  assert.equal(demoCheck?.auditStatus, 'NEEDS FIX');
  assert.equal(smtpCheck?.result, 'Bergantung pada konfigurasi eksternal');
  assert.equal(smtpCheck?.auditStatus, 'EXTERNAL DEPENDENCY');
  assert.equal(psreCheck?.result, 'Bergantung pada konfigurasi eksternal');
  assert.equal(psreCheck?.auditStatus, 'EXTERNAL DEPENDENCY');
});

test('Public verify endpoint enforces IP rate limit (429 Retry-After)', async () => {
  // Exceed 45 requests in window from test loopback
  let got429 = false;
  let retryAfterHeader: string | null = null;
  for (let i = 0; i < 65; i += 1) {
    const r = await requestRaw('/api/public/verify/DPBI-VRF-2026-SK0001');
    if (r.status === 429) {
      got429 = true;
      retryAfterHeader = r.headers.get('retry-after');
      break;
    }
  }
  assert.ok(got429, 'Expected 429 rate-limit response on rapid /api/public/verify burst');
  assert.ok(retryAfterHeader, 'Expected Retry-After header on 429 response');
});

test('v4.4.0 Configurable Certificate Types CRUD, RBAC, issuance validation, and delete-in-use protection', async () => {
  const superCookie = await loginAs('superadmin@simulasi.dpbi.or.id');
  const dutaCookie = await loginAs('duta.jabar@simulasi.dpbi.or.id');

  // Non-Super Admin cannot create/modify/delete certificate types
  const dutaCreate = await requestRaw('/api/doc-center/certificate-types', {
    method: 'POST',
    cookie: dutaCookie,
    body: { code: 'TEST9', label: 'Percobaan Non Admin' },
  });
  assert.equal(dutaCreate.status, 403);

  // Super Admin adds custom certificate type DTP26
  const addCustom = await requestRaw('/api/doc-center/certificate-types', {
    method: 'POST',
    cookie: superCookie,
    body: { code: 'DTP26', label: 'Duta Teladan Pendidikan 2026', description: 'Penghargaan khusus literasi' },
  });
  assert.equal(addCustom.status, 201, addCustom.text);

  // Listed in overview
  const ovRes = await requestRaw('/api/doc-center/overview', { cookie: superCookie });
  assert.equal(ovRes.status, 200);
  const certList = (ovRes.json?.certificateTypes as Array<{ code: string; isActive: boolean }>) || [];
  assert.ok(certList.some((c) => c.code === 'DTP26' && c.isActive));

  // Issue a certificate using custom code DTP26
  const createCert = await requestRaw('/api/doc-center/documents', {
    method: 'POST',
    cookie: superCookie,
    body: {
      documentKind: 'sertifikat',
      typeCode: 'DTP26',
      title: 'Sertifikat Duta Teladan Pendidikan 2026',
      recipientName: 'Nadia Kusuma',
      batchCode: 'A4',
      submitImmediately: true,
    },
  });
  assert.equal(createCert.status, 201, createCert.text);
  const certDocId = String(((createCert.json?.document as Record<string, unknown>) || {}).id);

  const approveCert = await requestRaw(`/api/doc-center/documents/${certDocId}/approve`, {
    method: 'POST',
    cookie: superCookie,
    body: { inspectedPreview: true },
  });
  assert.equal(approveCert.status, 200, approveCert.text);
  const assignedCertNo = String(((approveCert.json?.document as Record<string, unknown>) || {}).documentNumber || '');
  assert.ok(assignedCertNo.includes('/DTP26/'), `Expected /DTP26/ in ${assignedCertNo}`);

  // Cannot delete system code PK or in-use code DTP26
  const delSys = await requestRaw('/api/doc-center/certificate-types/PK', {
    method: 'DELETE',
    cookie: superCookie,
  });
  assert.equal(delSys.status, 409);

  const delUsed = await requestRaw('/api/doc-center/certificate-types/DTP26', {
    method: 'DELETE',
    cookie: superCookie,
  });
  assert.equal(delUsed.status, 409);

  // Unused code can be created, deactivated (blocks new issuance with 422), and deleted
  const addUnused = await requestRaw('/api/doc-center/certificate-types', {
    method: 'POST',
    cookie: superCookie,
    body: { code: 'TMP26', label: 'Sementara Uji Hapus' },
  });
  assert.equal(addUnused.status, 201);

  const deactRes = await requestRaw('/api/doc-center/certificate-types/TMP26', {
    method: 'PATCH',
    cookie: superCookie,
    body: { isActive: false },
  });
  assert.equal(deactRes.status, 200);

  const inactiveDocAttempt = await requestRaw('/api/doc-center/documents', {
    method: 'POST',
    cookie: superCookie,
    body: {
      documentKind: 'sertifikat',
      typeCode: 'TMP26',
      title: 'Harus Ditolak Nonaktif',
    },
  });
  assert.equal(inactiveDocAttempt.status, 422);

  const delUnused = await requestRaw('/api/doc-center/certificate-types/TMP26', {
    method: 'DELETE',
    cookie: superCookie,
  });
  assert.equal(delUnused.status, 200);
});

