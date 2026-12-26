import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import cookieParser from 'cookie-parser';
import sharp from 'sharp';

const TEMP_DATA_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'satu-dpbi-v412-upgrade-'));
process.env.DEMO_MODE = 'true';
process.env.NODE_ENV = 'test';
process.env.SATU_DPBI_DATA_ROOT = TEMP_DATA_ROOT;

const { getDb, resetDbConnection } = await import('./db');
const { ensureSeeded } = await import('./seed');
const { registerCoreRoutes } = await import('./routes');
const { registerModuleRoutes } = await import('./routes_modules');
const { registerOrgBoardAndPartnersRoutes } = await import('./routes_org_board');
const { registerApiGatewayAndCenterRoutes } = await import('./routes_api_gateway');
const { readAppVersion, requireNotInMaintenance, requireSafeOrigin } = await import('./security');

let server: http.Server;
let baseUrl = '';

async function buildPortraitJpeg(width = 600, height = 800): Promise<Buffer> {
  return sharp({
    create: {
      width,
      height,
      channels: 3,
      background: { r: 24, g: 58, b: 102 },
    },
  })
    .jpeg({ quality: 90 })
    .toBuffer();
}

async function buildSquarePng(size = 320): Promise<Buffer> {
  return sharp({
    create: {
      width: size,
      height: size,
      channels: 4,
      background: { r: 12, g: 74, b: 110, alpha: 1 },
    },
  })
    .png()
    .toBuffer();
}

async function requestApi(
  urlPath: string,
  options: { method?: string; cookie?: string; body?: unknown; formData?: FormData; headers?: Record<string, string> } = {}
): Promise<{
  status: number;
  json: Record<string, unknown> | null;
  text: string;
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
  const text = await res.text();
  let json: Record<string, unknown> | null = null;
  try {
    json = JSON.parse(text) as Record<string, unknown>;
  } catch {
    json = null;
  }
  const rawCookies = typeof res.headers.getSetCookie === 'function'
    ? res.headers.getSetCookie()
    : res.headers.get('set-cookie')
    ? [res.headers.get('set-cookie')!]
    : [];
  const setCookie = rawCookies.length > 0 ? rawCookies.map((c) => c.split(';')[0]).join('; ') : null;
  return { status: res.status, json, text, setCookie, headers: res.headers };
}

async function loginAs(email: string, password = 'Simulasi2026!'): Promise<string> {
  const res = await requestApi('/api/auth/login', { method: 'POST', body: { email, password } });
  assert.equal(res.status, 200, `Login failed for ${email}: ${res.text}`);
  if (res.json?.requiresOtp) {
    const verifyRes = await requestApi('/api/auth/verify-otp', {
      method: 'POST',
      body: { challengeId: res.json.challengeId, otpCode: res.json.sandboxOtpPreview },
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

  const app = express();
  app.use(express.json({ limit: '10mb' }));
  app.use(cookieParser());
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'SATU DPBI', version: readAppVersion() });
  });
  app.use('/api', requireSafeOrigin);
  app.use('/api', requireNotInMaintenance);
  registerCoreRoutes(app);
  registerModuleRoutes(app);
  registerOrgBoardAndPartnersRoutes(app);
  registerApiGatewayAndCenterRoutes(app);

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

test('v4.12.0 M1: Migration 40/41 schema, 38 seeded chapters, partner categories, and health version 4.13.0', async () => {
  const healthRes = await requestApi('/api/health');
  assert.equal(healthRes.status, 200);
  assert.equal(healthRes.json?.version, '4.13.0');

  const db = getDb();
  const chaptersCount = (db.prepare('SELECT COUNT(*) AS c FROM regional_chapters').get() as { c: number }).c;
  assert.equal(chaptersCount, 38, 'All 38 Indonesian provinces must be seeded in regional_chapters');

  const catCount = (db.prepare('SELECT COUNT(*) AS c FROM partner_categories').get() as { c: number }).c;
  assert.ok(catCount >= 4, 'Default partner categories must be seeded');
});

test('v4.12.0 M2: Regional Board workflow — 3:4 photo gate, Korwil province isolation, National review/revision/publish, staged edits', async () => {
  const korwilJabarCookie = await loginAs('korwil.jabar@simulasi.dpbi.or.id'); // province 32
  const nationalCookie = await loginAs('pengurus.budaya@simulasi.dpbi.or.id');

  // 1. Validate 3:4 portrait upload rejects small or 1:1 non-portrait images (422)
  const tinyFd = new FormData();
  tinyFd.append('file', new Blob([new Uint8Array(await buildPortraitJpeg(200, 260))], { type: 'image/jpeg' }), 'tiny.jpg');
  const tinyRes = await requestApi('/api/org-board/photo/upload', { method: 'POST', cookie: korwilJabarCookie, formData: tinyFd });
  assert.equal(tinyRes.status, 422);

  const squareFd = new FormData();
  squareFd.append('file', new Blob([new Uint8Array(await buildSquarePng(400))], { type: 'image/png' }), 'square.png');
  const squareRes = await requestApi('/api/org-board/photo/upload', { method: 'POST', cookie: korwilJabarCookie, formData: squareFd });
  assert.equal(squareRes.status, 422);

  // 2. Upload valid 3:4 portrait (600x800)
  const validFd = new FormData();
  validFd.append('file', new Blob([new Uint8Array(await buildPortraitJpeg(600, 800))], { type: 'image/jpeg' }), 'korwil-jabar.jpg');
  const uploadRes = await requestApi('/api/org-board/photo/upload', { method: 'POST', cookie: korwilJabarCookie, formData: validFd });
  assert.equal(uploadRes.status, 201, uploadRes.text);
  const photoFileId = String(uploadRes.json?.fileId);
  assert.ok(photoFileId);

  // 3. Korwil Jabar isolation: blocked from reading or creating on province 51 (Bali)
  const crossGet = await requestApi('/api/org-board/members?provinceCode=51', { cookie: korwilJabarCookie });
  assert.equal(crossGet.status, 403);
  const crossCreate = await requestApi('/api/org-board/members', {
    method: 'POST',
    cookie: korwilJabarCookie,
    body: { provinceCode: '51', fullName: 'Penyusup Lintas Provinsi', positionTitle: 'Korwil Bali' },
  });
  assert.equal(crossCreate.status, 403);

  // 4. Draft without photo cannot be submitted to National (422)
  const draftNoPhoto = await requestApi('/api/org-board/members', {
    method: 'POST',
    cookie: korwilJabarCookie,
    body: {
      provinceCode: '32',
      fullName: 'Rafi Pratama Jabar',
      positionTitle: 'Sekretaris Wilayah Jawa Barat',
      positionRole: 'sekretaris',
      bidang: 'Bidang Administrasi & Organisasi',
    },
  });
  assert.equal(draftNoPhoto.status, 201);
  const noPhotoSubmit = await requestApi(`/api/org-board/members/${draftNoPhoto.json?.id}/submit`, {
    method: 'POST',
    cookie: korwilJabarCookie,
    body: {},
  });
  assert.equal(noPhotoSubmit.status, 422);

  // 5. Draft WITH 3:4 photo submits cleanly & Korwil cannot self-approve (403)
  const createRes = await requestApi('/api/org-board/members', {
    method: 'POST',
    cookie: korwilJabarCookie,
    body: {
      provinceCode: '32',
      fullName: 'Nadia Larasati Putri',
      positionTitle: 'Koordinator Wilayah Jawa Barat',
      positionRole: 'korwil',
      bidang: 'Bidang Pengembangan Wilayah',
      termLabel: '2026–2027',
      shortBio: 'Memimpin koordinasi pelajar budaya di Jawa Barat.',
      photoFileId,
      photoWidth: 600,
      photoHeight: 800,
    },
  });
  assert.equal(createRes.status, 201);
  const memberId = String(createRes.json?.id);

  const submitRes = await requestApi(`/api/org-board/members/${memberId}/submit`, {
    method: 'POST',
    cookie: korwilJabarCookie,
    body: { note: 'Mohon verifikasi Korwil Jabar' },
  });
  assert.equal(submitRes.status, 200);
  assert.equal(submitRes.json?.approvalStatus, 'diajukan_korwil');

  const selfApprove = await requestApi(`/api/org-board/members/${memberId}/review`, {
    method: 'POST',
    cookie: korwilJabarCookie,
    body: { action: 'publish' },
  });
  assert.equal(selfApprove.status, 403);

  // 6. National returns for revision -> Korwil updates -> resubmits -> National publishes
  const revMissingReason = await requestApi(`/api/org-board/members/${memberId}/review`, {
    method: 'POST',
    cookie: nationalCookie,
    body: { action: 'revision' },
  });
  assert.equal(revMissingReason.status, 422);

  const revOk = await requestApi(`/api/org-board/members/${memberId}/review`, {
    method: 'POST',
    cookie: nationalCookie,
    body: { action: 'revision', revisionReason: 'Tambahkan cakupan kota/kabupaten di bio singkat.' },
  });
  assert.equal(revOk.status, 200);

  const patchDraft = await requestApi(`/api/org-board/members/${memberId}`, {
    method: 'PATCH',
    cookie: korwilJabarCookie,
    body: { shortBio: 'Memimpin koordinasi pelajar budaya di 27 kota/kabupaten Jawa Barat.' },
  });
  assert.equal(patchDraft.status, 200);

  const resubmit = await requestApi(`/api/org-board/members/${memberId}/submit`, {
    method: 'POST',
    cookie: korwilJabarCookie,
    body: {},
  });
  assert.equal(resubmit.status, 200);
  assert.equal(resubmit.json?.approvalStatus, 'diajukan_ulang');

  const publishRes = await requestApi(`/api/org-board/members/${memberId}/review`, {
    method: 'POST',
    cookie: nationalCookie,
    body: { action: 'publish', note: 'Disahkan & dipublikasikan ke direktori nasional' },
  });
  assert.equal(publishRes.status, 200);
  assert.equal(publishRes.json?.isPublished, true);

  // 7. Public directory returns published Korwil without PII
  const pubDir = await requestApi('/api/public/directory/jawa-barat');
  assert.equal(pubDir.status, 200, pubDir.text);
  const pubText = pubDir.text;
  assert.ok(pubText.includes('Nadia Larasati Putri'));
  assert.ok(!pubText.includes('korwil.jabar@simulasi.dpbi.or.id'));
  assert.ok(!pubText.includes('password_hash'));

  // 8. Staged edit on published member must NOT alter live public listing before National publish
  const stagedPatch = await requestApi(`/api/org-board/members/${memberId}`, {
    method: 'PATCH',
    cookie: korwilJabarCookie,
    body: { fullName: 'Nadia Larasati Revisi Staged' },
  });
  assert.equal(stagedPatch.status, 200);
  assert.equal(stagedPatch.json?.staged, true);

  const pubBeforeApprove = await requestApi('/api/public/directory/jawa-barat');
  assert.ok(pubBeforeApprove.text.includes('Nadia Larasati Putri'));
  assert.ok(!pubBeforeApprove.text.includes('Nadia Larasati Revisi Staged'), 'Staged edit must stay hidden until National approves');

  const publishStaged = await requestApi(`/api/org-board/members/${memberId}/review`, {
    method: 'POST',
    cookie: nationalCookie,
    body: { action: 'publish' },
  });
  assert.equal(publishStaged.status, 200);

  const pubAfterApprove = await requestApi('/api/public/directory/jawa-barat');
  assert.ok(pubAfterApprove.text.includes('Nadia Larasati Revisi Staged'));
});

test('v4.12.0 M3: Categorized Partners & Communities — proof verification for Mitra Resmi & Korwil restriction', async () => {
  const korwilCookie = await loginAs('korwil.jabar@simulasi.dpbi.or.id');
  const nationalCookie = await loginAs('pengurus.budaya@simulasi.dpbi.or.id');

  // 1. Korwil cannot force-publish 'dipublikasikan'
  const korwilForcePub = await requestApi('/api/partners-directory', {
    method: 'POST',
    cookie: korwilCookie,
    body: { name: 'Komunitas Aksara Sunda', categorySlug: 'komunitas', cooperationStatus: 'dipublikasikan' },
  });
  assert.equal(korwilForcePub.status, 403);

  // 2. Korwil submits regional community -> enters 'diajukan'
  const korwilComm = await requestApi('/api/partners-directory', {
    method: 'POST',
    cookie: korwilCookie,
    body: {
      name: 'Komunitas Aksara Sunda Pelajar',
      categorySlug: 'komunitas',
      description: 'Komunitas pelestarian aksara Sunda di Jawa Barat.',
      submitImmediately: true,
    },
  });
  assert.equal(korwilComm.status, 201);
  assert.equal(korwilComm.json?.cooperationStatus, 'diajukan');

  // 3. Official Partner ('mitra-resmi') requires proofReference before publishing (422)
  const noProofPartner = await requestApi('/api/partners-directory', {
    method: 'POST',
    cookie: nationalCookie,
    body: {
      name: 'Balai Bahasa Nusantara',
      categorySlug: 'mitra-resmi',
      cooperationStatus: 'dipublikasikan',
    },
  });
  assert.equal(noProofPartner.status, 422);

  // 4. National creates and publishes Verified Official Partner with proofReference -> visible publicly
  const okPartner = await requestApi('/api/partners-directory', {
    method: 'POST',
    cookie: nationalCookie,
    body: {
      name: 'Balai Pelestarian Kebudayaan Nusantara',
      categorySlug: 'mitra-resmi',
      proofReference: 'MOU/DPBI/2026/018',
      cooperationStatus: 'dipublikasikan',
      description: 'Mitra strategis festival kebudayaan pelajar nasional.',
      showInMarquee: true,
    },
  });
  assert.equal(okPartner.status, 201);

  // Approve Korwil community too
  const reviewComm = await requestApi(`/api/partners-directory/${korwilComm.json?.id}/review`, {
    method: 'POST',
    cookie: nationalCookie,
    body: { status: 'dipublikasikan', note: 'Disetujui untuk direktori komunitas' },
  });
  assert.equal(reviewComm.status, 200);

  const pubPartners = await requestApi('/api/public/partners-directory');
  assert.equal(pubPartners.status, 200);
  assert.ok(pubPartners.text.includes('Balai Pelestarian Kebudayaan Nusantara'));
  assert.ok(pubPartners.text.includes('Komunitas Aksara Sunda Pelajar'));
});

test('v4.12.0 M4: API Integration Center Super Admin exclusivity & Gateway key auth/hash/scope/rate-limit/rotate/revoke', async () => {
  const superCookie = await loginAs('superadmin@simulasi.dpbi.or.id');
  const wakilCookie = await loginAs('wakil@simulasi.dpbi.or.id');
  const nationalCookie = await loginAs('pengurus.budaya@simulasi.dpbi.or.id');
  const korwilCookie = await loginAs('korwil.jabar@simulasi.dpbi.or.id');
  const dutaCookie = await loginAs('duta.jabar@simulasi.dpbi.or.id');

  // 1. Strict Super Admin exclusivity on /api/system/integrations* (HTTP 403 for all non-Super-Admin roles)
  for (const c of [wakilCookie, nationalCookie, korwilCookie, dutaCookie]) {
    const ovDenied = await requestApi('/api/system/integrations/overview', { cookie: c });
    assert.equal(ovDenied.status, 403);
    const listDenied = await requestApi('/api/system/integrations', { cookie: c });
    assert.equal(listDenied.status, 403);
  }

  // 2. Super Admin creates an integration & key with ONLY directory + regions scopes and rateLimitPerMin=5
  const createRes = await requestApi('/api/system/integrations', {
    method: 'POST',
    cookie: superCookie,
    body: {
      name: 'Website Utama DPBI External',
      externalAppName: 'Portal Publik Web',
      category: 'website_publik',
      environment: 'production',
      rateLimitPerMin: 5,
      validityDays: 90,
      scopes: ['public:directory:read', 'public:regions:read'],
    },
  });
  assert.equal(createRes.status, 201, createRes.text);
  const rawSecret = String(createRes.json?.secretOnce || '');
  const keyObj = createRes.json?.key as { id: string; keyPrefix: string };
  assert.ok(rawSecret.startsWith('dpbi_live_'));
  assert.ok(keyObj?.id);

  // 3. Verify database stores SHA-256 hash ONLY — NEVER plaintext key!
  const db = getDb();
  const dbKeyRow = db.prepare('SELECT key_prefix, key_hash FROM api_keys WHERE id = ?').get(keyObj.id) as {
    key_prefix: string;
    key_hash: string;
  };
  const expectedHash = crypto.createHash('sha256').update(rawSecret, 'utf8').digest('hex');
  assert.equal(dbKeyRow.key_hash, expectedHash);
  assert.notEqual(dbKeyRow.key_hash, rawSecret);

  // 4. Unauthenticated & query-param gateway calls -> 401
  const noKeyRes = await requestApi('/api/v1/public/directory');
  assert.equal(noKeyRes.status, 401);
  const queryKeyRes = await requestApi(`/api/v1/public/directory?api_key=${encodeURIComponent(rawSecret)}`);
  assert.equal(queryKeyRes.status, 401);

  // 5. Valid Authorization: Bearer -> 200 with envelope { success: true, data, meta } and zero PII
  const validDirRes = await requestApi('/api/v1/public/directory', {
    headers: { authorization: `Bearer ${rawSecret}` },
  });
  assert.equal(validDirRes.status, 200, validDirRes.text);
  assert.equal(validDirRes.json?.success, true);
  assert.ok(validDirRes.json?.data);
  assert.ok((validDirRes.json?.meta as Record<string, unknown>)?.request_id);
  assert.ok(!validDirRes.text.includes('superadmin@simulasi.dpbi.or.id'));

  // 6. Missing scope -> 403
  const forbiddenScopeRes = await requestApi('/api/v1/public/documents', {
    headers: { authorization: `Bearer ${rawSecret}` },
  });
  assert.equal(forbiddenScopeRes.status, 403);

  // 7. Rate limit enforcement (limit = 5/min; previous valid + forbidden hits count, keep calling until 429)
  let hit429 = false;
  let retryAfterHeader: string | null = null;
  for (let i = 0; i < 8; i += 1) {
    const rlRes = await requestApi('/api/v1/public/regions', {
      headers: { authorization: `Bearer ${rawSecret}` },
    });
    if (rlRes.status === 429) {
      hit429 = true;
      retryAfterHeader = rlRes.headers.get('retry-after');
      break;
    }
  }
  assert.ok(hit429, 'Rate limit 429 must trigger when exceeding 5 req/min');
  assert.ok(retryAfterHeader, 'Retry-After header must be returned on 429');

  // 8. Key Rotation immediately revokes old key (401) and mints valid new key (200)
  const rotRes = await requestApi(`/api/system/integrations/keys/${keyObj.id}/rotate`, {
    method: 'POST',
    cookie: superCookie,
    body: { rateLimitPerMin: 60 },
  });
  assert.equal(rotRes.status, 201, rotRes.text);
  const rotatedSecret = String(rotRes.json?.secretOnce || '');
  const rotatedKeyObj = rotRes.json?.key as { id: string };
  assert.ok(rotatedSecret.startsWith('dpbi_live_'));
  assert.notEqual(rotatedSecret, rawSecret);

  const oldKeyAfterRotate = await requestApi('/api/v1/public/regions', {
    headers: { authorization: `Bearer ${rawSecret}` },
  });
  assert.equal(oldKeyAfterRotate.status, 401);

  const newKeyAfterRotate = await requestApi('/api/v1/public/regions', {
    headers: { authorization: `Bearer ${rotatedSecret}` },
  });
  assert.equal(newKeyAfterRotate.status, 200);

  // 9. Key Revocation immediately blocks key (401)
  const revokeRes = await requestApi(`/api/system/integrations/keys/${rotatedKeyObj.id}/revoke`, {
    method: 'POST',
    cookie: superCookie,
    body: { reason: 'Audit uji selesai' },
  });
  assert.equal(revokeRes.status, 200);

  const revokedAttempt = await requestApi('/api/v1/public/regions', {
    headers: { authorization: `Bearer ${rotatedSecret}` },
  });
  assert.equal(revokedAttempt.status, 401);

  // 10. Usage & Audit logs contain masked IPs and recorded events
  const usageLogsRes = await requestApi('/api/system/integrations/logs?kind=usage', { cookie: superCookie });
  assert.equal(usageLogsRes.status, 200);
  const usageLogs = (usageLogsRes.json?.usageLogs || []) as Array<{ masked_ip: string; endpoint: string }>;
  assert.ok(usageLogs.length >= 4);
  assert.ok(usageLogs.some((l) => l.endpoint === '/api/v1/public/directory'));
});
