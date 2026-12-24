import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import cookieParser from 'cookie-parser';

const TEMP_DATA_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'satu-dpbi-v45-'));
process.env.DEMO_MODE = 'true';
process.env.NODE_ENV = 'test';
process.env.SATU_DPBI_DATA_ROOT = TEMP_DATA_ROOT;

const { getDb, resetDbConnection, PRIVATE_STORAGE_DIR } = await import('./db');
const { ensureSeeded } = await import('./seed');
const { registerCoreRoutes } = await import('./routes');
const { registerModuleRoutes } = await import('./routes_modules');
const { registerWorkflowAndEmailRoutes } = await import('./routes_workflow_email');
const { registerProgramAndCorrespondenceRoutes } = await import('./routes_programs_correspondence');
const { registerAddendumRoutes } = await import('./routes_addendum');
const { registerDocVerifyRoutes } = await import('./routes_doc_verify');
const { readAppVersion, requireNotInMaintenance, requireSafeOrigin, sha256 } = await import('./security');

let server: http.Server;
let baseUrl = '';

function buildValid1x1PngBuffer(): Buffer {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const crc32 = (buf: Buffer): number => {
    let c = 0xffffffff;
    for (const byte of buf) {
      c ^= byte;
      for (let i = 0; i < 8; i += 1) {
        c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
      }
    }
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer): Buffer => {
    const t = Buffer.from(type, 'ascii');
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
    return Buffer.concat([len, t, data, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(1, 0);
  ihdr.writeUInt32BE(1, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const rawScanline = Buffer.from([0, 20, 40, 80, 255]);
  const idatData = zlib.deflateSync(rawScanline);
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', idatData), chunk('IEND', Buffer.alloc(0))]);
}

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
  json: Record<string, unknown> | null;
  text: string;
  buffer: Buffer;
  headers: Headers;
  setCookie: string | null;
  cookies: string[];
}> {
  const headers: Record<string, string> = {
    ...(options.headers || {}),
  };
  if (options.cookie) {
    headers.cookie = options.cookie;
  }
  let bodyPayload: string | FormData | undefined;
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
  const buffer = Buffer.from(await res.arrayBuffer());
  const text = buffer.toString('utf8');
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
    json,
    text,
    buffer,
    headers: res.headers,
    setCookie: cookies[0] || null,
    cookies,
  };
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
    assert.ok(challengeId && otpCode.length === 6, `Expected OTP challenge preview for ${email}`);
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

test('v4.12.0 R1: Version alignment (4.12.0) across readAppVersion, overview, and launch-readiness + maintenance off', async () => {
  assert.equal(readAppVersion(), '4.12.0');

  const superCookie = await loginAs('superadmin@simulasi.dpbi.or.id');
  const overview = await requestApi('/api/system/overview', { cookie: superCookie });
  assert.equal(overview.status, 200);
  assert.equal(overview.json?.version, '4.12.0');
  assert.equal(overview.json?.maintenanceMode, false);

  const readiness = await requestApi('/api/system/launch-readiness', { cookie: superCookie });
  assert.equal(readiness.status, 200);
  assert.equal(readiness.json?.version, '4.12.0');
});

test('v4.5.0 R2: serveStoredFile forces X-Content-Type-Options nosniff & attachment for APK/ZIP/HTML on preview', async () => {
  const superCookie = await loginAs('superadmin@simulasi.dpbi.or.id');
  const db = getDb();

  // Safe image upload remains inline on /preview and attachment on /download
  const pngForm = new FormData();
  pngForm.append('file', new Blob([new Uint8Array(buildValid1x1PngBuffer())], { type: 'image/png' }), 'avatar.png');
  pngForm.append('module', 'personalia_docs');
  const pngUp = await requestApi('/api/files/upload', { method: 'POST', cookie: superCookie, formData: pngForm });
  assert.equal(pngUp.status, 201);
  const pngId = String(pngUp.json?.fileId || '');

  const pngPreview = await requestApi(`/api/files/${pngId}/preview`, { cookie: superCookie });
  assert.equal(pngPreview.status, 200);
  assert.equal(pngPreview.headers.get('x-content-type-options'), 'nosniff');
  assert.match(pngPreview.headers.get('content-disposition') || '', /^inline;/);

  const pngDownload = await requestApi(`/api/files/${pngId}/download`, { cookie: superCookie });
  assert.equal(pngDownload.status, 200);
  assert.equal(pngDownload.headers.get('x-content-type-options'), 'nosniff');
  assert.match(pngDownload.headers.get('content-disposition') || '', /^attachment;/);

  // Even if legacy/internal storage holds .apk or .zip, /preview must NEVER render inline
  const apkId = crypto.randomUUID();
  const apkBytes = Buffer.from('PK\x03\x04dummy-apk-payload');
  const storedApk = `${apkId}.apk`;
  fs.writeFileSync(path.join(PRIVATE_STORAGE_DIR, storedApk), apkBytes);
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO stored_files (id, original_name, stored_name, mime_type, size_bytes, checksum_sha256, module, uploaded_by, is_archived, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 'mobile_release', 'usr-super', 0, ?)`
  ).run(apkId, 'satu-dpbi-v45.apk', storedApk, 'application/vnd.android.package-archive', apkBytes.length, sha256(apkBytes), now);

  const apkPreview = await requestApi(`/api/files/${apkId}/preview`, { cookie: superCookie });
  assert.equal(apkPreview.status, 200);
  assert.equal(apkPreview.headers.get('x-content-type-options'), 'nosniff');
  assert.match(apkPreview.headers.get('content-disposition') || '', /^attachment; filename="satu-dpbi-v45\.apk"/);
});

test('v4.5.0 R3: Two-Person Approval allows Sekretariat batch_closure, enforces reject note, & notifies requester', async () => {
  const dutaCookie = await loginAs('duta.jabar@simulasi.dpbi.or.id');
  const korwilCookie = await loginAs('korwil.jabar@simulasi.dpbi.or.id');
  const sekretariatCookie = await loginAs('sekretariat@simulasi.dpbi.or.id');
  const superCookie = await loginAs('superadmin@simulasi.dpbi.or.id');

  // 1. Duta & Korwil remain blocked from two-person critical requests
  const dutaReq = await requestApi('/api/two-person-approvals', {
    method: 'POST',
    cookie: dutaCookie,
    body: { actionType: 'batch_closure', targetId: 'batch-3', targetLabel: 'Angkatan III', reason: 'Permohonan penutupan tidak sah.' },
  });
  assert.equal(dutaReq.status, 403);

  const korwilReq = await requestApi('/api/two-person-approvals', {
    method: 'POST',
    cookie: korwilCookie,
    body: { actionType: 'batch_closure', targetId: 'batch-3', targetLabel: 'Angkatan III', reason: 'Permohonan penutupan wilayah.' },
  });
  assert.equal(korwilReq.status, 403);

  // 2. Sekretariat Nasional remains blocked from non-batch critical actions (e.g. role_elevation)
  const sekRoleElev = await requestApi('/api/two-person-approvals', {
    method: 'POST',
    cookie: sekretariatCookie,
    body: { actionType: 'role_elevation', targetId: 'usr-duta-jabar', targetLabel: 'Duta Jabar', reason: 'Coba naikkan peran.' },
  });
  assert.equal(sekRoleElev.status, 403);

  // 3. Sekretariat Nasional CAN initiate batch_closure approval
  const sekBatchReq = await requestApi('/api/two-person-approvals', {
    method: 'POST',
    cookie: sekretariatCookie,
    body: {
      actionType: 'batch_closure',
      targetType: 'batch',
      targetId: 'batch-2',
      targetLabel: 'Angkatan II — Gelora Budaya',
      reason: 'Berita acara penutupan administrasi Angkatan II telah diverifikasi.',
    },
  });
  assert.equal(sekBatchReq.status, 201, sekBatchReq.text);
  const tpaId = String(sekBatchReq.json?.id || '');
  assert.ok(tpaId);

  // 4. Rejecting without >= 5 chars decisionNote fails 422
  const badReject = await requestApi(`/api/two-person-approvals/${tpaId}/decide`, {
    method: 'POST',
    cookie: superCookie,
    body: { decision: 'ditolak', decisionNote: 'no' },
  });
  assert.equal(badReject.status, 422);

  // 5. Rejecting with valid note succeeds & notifies Sekretariat requester
  const okReject = await requestApi(`/api/two-person-approvals/${tpaId}/decide`, {
    method: 'POST',
    cookie: superCookie,
    body: { decision: 'ditolak', decisionNote: 'Masih ada satu LKL provinsi yang menunggu lampiran final.' },
  });
  assert.equal(okReject.status, 200);

  const db = getDb();
  const sekNotif = db
    .prepare("SELECT title, target_path FROM notifications WHERE user_id = 'usr-sekretariat' AND title LIKE '%Ditolak%' ORDER BY created_at DESC LIMIT 1")
    .get() as { title?: string; target_path?: string } | undefined;
  assert.ok(sekNotif, 'Expected requester notification after TPA rejection');
  assert.equal(sekNotif?.target_path, '/angkatan');
});

test('v4.5.0 R4: Helpdesk auto-welcome message, ?tiket= deep-link notifications, & bidirectional close/reject-close/approve', async () => {
  const dutaCookie = await loginAs('duta.jabar@simulasi.dpbi.or.id');
  const superCookie = await loginAs('superadmin@simulasi.dpbi.or.id');

  // 1. Duta creates support ticket
  const createRes = await requestApi('/api/support-tickets', {
    method: 'POST',
    cookie: dutaCookie,
    body: {
      title: 'Uji Deep Link dan Sambutan Otomatis v4.5.0',
      category: 'bug_fungsional',
      priority: 'sedang',
      pagePath: '/proposal',
      description: 'Pengujian pesan sambutan otomatis dan alur penolakan penutupan tiket.',
    },
  });
  assert.equal(createRes.status, 201, createRes.text);
  const ticketId = String(createRes.json?.id || '');
  assert.ok(ticketId);

  // 2. Auto-welcome message exists immediately in ticket conversation
  const msgRes = await requestApi(`/api/support-tickets/${ticketId}/messages`, { cookie: dutaCookie });
  assert.equal(msgRes.status, 200);
  const msgs = (msgRes.json?.messages || []) as Array<{ senderUserId: string; senderName: string; isStaff: boolean; message: string }>;
  assert.ok(msgs.length >= 1, 'Expected automatic welcome message upon ticket creation');
  assert.equal(msgs[0].senderUserId, 'system-helpdesk');
  assert.equal(msgs[0].isStaff, true);
  assert.match(msgs[0].message, /Telah diterima sistem|Pusat Kendala/i);

  // 3. Notifications carry ?tiket=<ticketId> deep-link
  const db = getDb();
  const routedNotif = db
    .prepare('SELECT target_path FROM notifications WHERE target_path IN (?, ?) LIMIT 1')
    .get(`/kendala/${encodeURIComponent(ticketId)}`, `/kendala?tiket=${encodeURIComponent(ticketId)}`) as
    | { target_path?: string }
    | undefined;
  assert.ok(routedNotif, 'Expected notification target_path to deep-link to /kendala/<id>');

  // 4. Reporter requests ticket closure
  const reqClose = await requestApi(`/api/support-tickets/${ticketId}/request-close`, {
    method: 'POST',
    cookie: dutaCookie,
    body: { resolutionNote: 'Sudah berhasil setelah mencoba ulang beberapa menit kemudian.' },
  });
  assert.equal(reqClose.status, 200, reqClose.text);
  assert.equal(reqClose.json?.status, 'menunggu_tindak_lanjut');

  // 5. Admin attempts reject-close with short reason (< 5 chars) -> 422
  const shortReject = await requestApi(`/api/support-tickets/${ticketId}/reject-close`, {
    method: 'POST',
    cookie: superCookie,
    body: { reason: 'ok' },
  });
  assert.equal(shortReject.status, 422);

  // 6. Admin rejects closure with valid reason -> ditangani & appends system-formatted rejection message
  const validReject = await requestApi(`/api/support-tickets/${ticketId}/reject-close`, {
    method: 'POST',
    cookie: superCookie,
    body: { reason: 'Tim teknis masih perlu memeriksa log sinkronisasi sebelum ditutup permanen.' },
  });
  assert.equal(validReject.status, 200, validReject.text);
  assert.equal(validReject.json?.status, 'ditangani');

  const msgAfterReject = await requestApi(`/api/support-tickets/${ticketId}/messages`, { cookie: dutaCookie });
  const rejectMsg = ((msgAfterReject.json?.messages || []) as Array<{ message: string }>).find((m) =>
    m.message.includes('[Penutupan Tiket Ditolak]')
  );
  assert.ok(rejectMsg, 'Expected [Penutupan Tiket Ditolak] entry in ticket conversation');

  // 7. Admin completes triage & approves closure -> status ditutup
  const staffReqClose = await requestApi(`/api/support-tickets/${ticketId}/request-close`, {
    method: 'POST',
    cookie: superCookie,
    body: { resolutionNote: 'Verifikasi log selesai, fitur berjalan normal.' },
  });
  assert.equal(staffReqClose.status, 200);

  const approveClose = await requestApi(`/api/support-tickets/${ticketId}/approve-close`, {
    method: 'POST',
    cookie: dutaCookie,
    body: {},
  });
  assert.equal(approveClose.status, 200);
  assert.equal(approveClose.json?.status, 'ditutup');
});

test('v4.5.0 R5: Personnel POST validates Drive folder URLs and persists folder_berkas_lengkap safely', async () => {
  const superCookie = await loginAs('superadmin@simulasi.dpbi.or.id');
  const uniqueSuffix = Date.now();

  const createPers = await requestApi('/api/personnel', {
    method: 'POST',
    cookie: superCookie,
    body: {
      fullName: `Duta Folder Uji ${uniqueSuffix}`,
      email: `folder.uji.${uniqueSuffix}@simulasi.dpbi.or.id`,
      provinceCode: '32',
      schoolName: 'SMAN 3 Bandung',
      roleCode: 'duta',
      batchId: 'batch-3',
      accountAction: 'none',
      documents: [
        // Malicious or non-Google Drive URLs must be ignored/filtered out
        {
          docKey: 'evil_doc',
          label: 'Evil Link',
          sourceType: 'drive',
          driveUrl: 'javascript:alert(1)',
          driveAccessConfirmed: true,
        },
        {
          docKey: 'http_non_https',
          label: 'Non HTTPS',
          sourceType: 'drive',
          driveUrl: 'http://drive.google.com/drive/folders/insecure',
          driveAccessConfirmed: true,
        },
        // Valid single Google Drive folder link with confirmation
        {
          docKey: 'folder_berkas_lengkap',
          label: 'Folder Berkas Persyaratan Lengkap (Google Drive)',
          sourceType: 'drive',
          driveUrl: 'https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOpQrStUvWxYz?usp=sharing',
          driveAccessConfirmed: true,
        },
      ],
    },
  });
  assert.equal(createPers.status, 201, createPers.text);
  const persId = String(createPers.json?.id || '');
  assert.ok(persId);

  const docsRes = await requestApi(`/api/personnel/${persId}/documents`, { cookie: superCookie });
  assert.equal(docsRes.status, 200);
  const docs = (docsRes.json?.documents || []) as Array<{ docKey: string; sourceType: string; driveUrl: string | null }>;
  assert.equal(docs.length, 1, `Expected only validated Google Drive folder document, got ${JSON.stringify(docs)}`);
  assert.equal(docs[0].docKey, 'folder_berkas_lengkap');
  assert.equal(docs[0].sourceType, 'drive');
  assert.match(String(docs[0].driveUrl || ''), /^https:\/\/drive\.google\.com\/drive\/folders\//);
});
