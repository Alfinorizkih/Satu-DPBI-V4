import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test, { after, before } from 'node:test';
import cookieParser from 'cookie-parser';
import express from 'express';

const TEMP_DATA_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'satu-dpbi-platform-infra-'));
process.env.DEMO_MODE = 'true';
process.env.NODE_ENV = 'test';
process.env.SATU_DPBI_DATA_ROOT = TEMP_DATA_ROOT;

const { getDb, PRIVATE_STORAGE_DIR, resetDbConnection } = await import('./db');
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
const { registerOrgBoardAndPartnersRoutes } = await import('./routes_org_board');
const { registerApiGatewayAndCenterRoutes } = await import('./routes_api_gateway');
const { registerPlatformCoreRoutes } = await import('./routes_platform_core');
const { registerPlatformServicesRoutes } = await import('./routes_platform_services');
const { registerSelectionPlatformRoutes } = await import('./routes_selection_platform');
const { registerPlatformReliabilityRoutes } = await import('./routes_platform_reliability');
const { signTenantWebhookPayload } = await import('./v500Helpers');

let server: http.Server;
let baseUrl = '';

function buildValid1x1PngBuffer(): Buffer {
  return Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
    'base64'
  );
}

async function reqApi(
  urlPath: string,
  options: { method?: string; cookie?: string; body?: unknown; formData?: FormData; headers?: Record<string, string> } = {}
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
  const buf = Buffer.from(await res.arrayBuffer());
  const text = buf.toString('utf8');
  let json: Record<string, any> | null = null;
  try {
    json = JSON.parse(text);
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
  return {
    status: res.status,
    json,
    text,
    buf,
    setCookie,
    headers: res.headers,
  };
}

function extractCookie(setCookie: string | null): string {
  assert.ok(setCookie, 'Expected Set-Cookie header');
  return setCookie;
}

before(async () => {
  ensureSeeded(getDb());
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '5mb' }));
  app.use(cookieParser());
  app.use('/api/v1/platform', express.json({ limit: '5mb' }));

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
  registerOrgBoardAndPartnersRoutes(app);
  registerApiGatewayAndCenterRoutes(app);
  registerPlatformCoreRoutes(app);
  registerPlatformServicesRoutes(app);
  registerSelectionPlatformRoutes(app);
  registerPlatformReliabilityRoutes(app);

  server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

after(async () => {
  if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
  resetDbConnection();
  fs.rmSync(TEMP_DATA_ROOT, { recursive: true, force: true });
});

async function loginSuperAdmin(): Promise<string> {
  const res = await reqApi('/api/auth/login', {
    method: 'POST',
    body: {
      email: 'superadmin@simulasi.dpbi.or.id',
      password: process.env.DEMO_SEED_PASSWORD || 'Simulasi2026!',
    },
  });
  assert.equal(res.status, 200, res.text);
  if (res.json?.requiresOtp) {
    const verifyRes = await reqApi('/api/auth/verify-otp', {
      method: 'POST',
      body: { challengeId: res.json.challengeId, otpCode: res.json.sandboxOtpPreview },
    });
    assert.equal(verifyRes.status, 200, verifyRes.text);
    return extractCookie(verifyRes.setCookie);
  }
  return extractCookie(res.setCookie);
}

test('Central Infrastructure Platform End-to-End Verification', async () => {
  const superCookie = await loginSuperAdmin();

  // 1. Register App A (starts in draft) & App B (approved immediately)
  const appARes = await reqApi('/api/admin/api/applications', {
    method: 'POST',
    cookie: superCookie,
    body: {
      name: 'Portal Seleksi Eksternal',
      slug: 'portal-seleksi-ext',
      ownerName: 'Tim Seleksi Nasional',
      approvalStatus: 'draft',
      quotaDailyRequests: 5000,
      quotaStorageMb: 50,
    },
  });
  assert.equal(appARes.status, 201, appARes.text);
  const appAId = String(appARes.json?.application?.id);

  const appBRes = await reqApi('/api/admin/api/applications', {
    method: 'POST',
    cookie: superCookie,
    body: {
      name: 'Portal Alumni Eksternal',
      slug: 'portal-alumni-ext',
      ownerName: 'Tim Alumni',
      approvalStatus: 'aktif',
      quotaDailyRequests: 5000,
      quotaStorageMb: 50,
    },
  });
  assert.equal(appBRes.status, 201, appBRes.text);
  const appBId = String(appBRes.json?.application?.id);

  // Create server_secret, public_client, and webhook_secret keys for App A
  const keyAServerRes = await reqApi('/api/admin/api/keys', {
    method: 'POST',
    cookie: superCookie,
    body: {
      tenantId: appAId,
      keyType: 'server_secret',
      scopes: [
        'applications:read',
        'applications:write',
        'database:schema',
        'database:read',
        'database:write',
        'database:export',
        'storage:read',
        'storage:write',
        'storage:signed_url',
        'email:send',
        'email:read',
        'import:write',
        'export:read',
        'webhook:read',
        'satu:organization:read',
        'satu:personnel:read',
        'satu:approvals:read',
        'satu:announcements:read',
        'satu:correspondence:read',
        'satu:documents:read',
        'satu:calendar:read',
        'satu:activities:read',
        'satu:audit:read',
        'selection:read',
        'selection:write',
        'backup:read',
        'backup:trigger',
      ],
      rateLimitPerMin: 500,
    },
  });
  assert.equal(keyAServerRes.status, 201, keyAServerRes.text);
  const appAServerKey = String(keyAServerRes.json?.secretOnce);
  const appAServerKeyId = String(keyAServerRes.json?.key?.id);

  const keyAPublicRes = await reqApi('/api/admin/api/keys', {
    method: 'POST',
    cookie: superCookie,
    body: {
      tenantId: appAId,
      keyType: 'public_client',
      scopes: ['database:read', 'database:write', 'email:send', 'satu:organization:read'],
    },
  });
  assert.equal(keyAPublicRes.status, 201);
  const appAPublicKey = String(keyAPublicRes.json?.secretOnce);

  const keyAWebhookRes = await reqApi('/api/admin/api/keys', {
    method: 'POST',
    cookie: superCookie,
    body: {
      tenantId: appAId,
      keyType: 'webhook_secret',
      scopes: ['webhook:read'],
    },
  });
  assert.equal(keyAWebhookRes.status, 201);
  const appAWebhookKey = String(keyAWebhookRes.json?.secretOnce);

  const keyBServerRes = await reqApi('/api/admin/api/keys', {
    method: 'POST',
    cookie: superCookie,
    body: {
      tenantId: appBId,
      keyType: 'server_secret',
      scopes: ['database:schema', 'database:read', 'database:write', 'storage:read', 'storage:write'],
    },
  });
  assert.equal(keyBServerRes.status, 201);
  const appBServerKey = String(keyBServerRes.json?.secretOnce);

  // GATE CHECK 1: draft app blocked on live gateway routes (HTTP 403)
  const blockedDraftRes = await reqApi('/api/v1/platform/satu/wilayah', {
    headers: { authorization: `Bearer ${appAServerKey}` },
  });
  assert.equal(blockedDraftRes.status, 403, blockedDraftRes.text);

  // Transition App A: draft -> menunggu_persetujuan -> disetujui -> aktif
  for (const targetStatus of ['menunggu_persetujuan', 'disetujui', 'aktif']) {
    const tr = await reqApi(`/api/admin/api/applications/${appAId}/transition`, {
      method: 'POST',
      cookie: superCookie,
      body: { targetStatus, notes: `Audit transisi ke ${targetStatus}` },
    });
    assert.equal(tr.status, 200, tr.text);
  }

  // GATE CHECK 2: Now aktif -> all 12 /api/v1/platform/satu/* read modules allowed!
  for (const satuEndpoint of [
    'personalia',
    'pengguna',
    'angkatan',
    'alumni',
    'wilayah',
    'persetujuan',
    'pengumuman',
    'persuratan',
    'dokumen',
    'kalender',
    'aktivitas',
    'audit-log',
  ]) {
    const satuRes = await reqApi(`/api/v1/platform/satu/${satuEndpoint}`, {
      headers: { authorization: `Bearer ${appAServerKey}` },
    });
    assert.equal(satuRes.status, 200, `GET /api/v1/platform/satu/${satuEndpoint}: ${satuRes.text}`);
  }

  // GATE CHECK 3: Key separation -> public_client blocked from email/write; webhook_secret blocked as Bearer
  const pubWriteBlocked = await reqApi('/api/v1/platform/email/send', {
    method: 'POST',
    headers: { authorization: `Bearer ${appAPublicKey}` },
    body: { to: 'someone@example.org', subject: 'Test', bodyText: 'Halo' },
  });
  assert.equal(pubWriteBlocked.status, 403, pubWriteBlocked.text);

  const whBearerBlocked = await reqApi('/api/v1/platform/satu/wilayah', {
    headers: { authorization: `Bearer ${appAWebhookKey}` },
  });
  assert.equal(whBearerBlocked.status, 403, whBearerBlocked.text);

  // GATE CHECK 4: IP allowlist enforcement
  const ipRestrictedRes = await reqApi('/api/admin/api/keys', {
    method: 'POST',
    cookie: superCookie,
    body: {
      tenantId: appAId,
      keyType: 'server_secret',
      ipAllowlist: ['203.0.113.99'],
      scopes: ['satu:organization:read'],
    },
  });
  assert.equal(ipRestrictedRes.status, 201);
  const ipBlockedCall = await reqApi('/api/v1/platform/satu/wilayah', {
    headers: { authorization: `Bearer ${String(ipRestrictedRes.json?.secretOnce)}` },
  });
  assert.equal(ipBlockedCall.status, 403, ipBlockedCall.text);

  // GATE CHECK 5: Key rotation invalidates old key & revoke rejects 401
  const rotKeyRes = await reqApi('/api/admin/api/keys', {
    method: 'POST',
    cookie: superCookie,
    body: { tenantId: appAId, keyType: 'server_secret', scopes: ['satu:organization:read'] },
  });
  const tempKeyId = String(rotKeyRes.json?.key?.id);
  const tempOldSecret = String(rotKeyRes.json?.secretOnce);
  const rotated = await reqApi(`/api/admin/api/keys/${tempKeyId}/rotate`, {
    method: 'POST',
    cookie: superCookie,
    body: {},
  });
  assert.equal(rotated.status, 200);
  const tempNewSecret = String(rotated.json?.secretOnce);

  const oldKeyAttempt = await reqApi('/api/v1/platform/satu/wilayah', {
    headers: { authorization: `Bearer ${tempOldSecret}` },
  });
  assert.equal(oldKeyAttempt.status, 401);

  const newKeyAttempt = await reqApi('/api/v1/platform/satu/wilayah', {
    headers: { authorization: `Bearer ${tempNewSecret}` },
  });
  assert.equal(newKeyAttempt.status, 200);

  await reqApi(`/api/admin/api/keys/${tempKeyId}/revoke`, {
    method: 'POST',
    cookie: superCookie,
    body: { reason: 'Audit uji pencabutan' },
  });
  const revokedAttempt = await reqApi('/api/v1/platform/satu/wilayah', {
    headers: { authorization: `Bearer ${tempNewSecret}` },
  });
  assert.equal(revokedAttempt.status, 401);

  // 2. DBaaS Cross-Tenant Isolation & Atomic Batch Transaction
  const tblCreate = await reqApi(`/api/admin/api/database/${appAId}/tables`, {
    method: 'POST',
    cookie: superCookie,
    body: {
      tableName: 'berkas_pendaftar',
      displayName: 'Berkas Pendaftar',
      columns: [
        { name: 'nama', type: 'text', required: true },
        { name: 'nilai', type: 'number', required: true },
      ],
    },
  });
  assert.equal(tblCreate.status, 201, tblCreate.text);

  const apiTableCreate = await reqApi('/api/v1/platform/database/schema', {
    method: 'POST',
    headers: { authorization: `Bearer ${appAServerKey}` },
    body: { tableName: 'admission_records', displayName: 'ADMISSION Records', columns: [{ name: 'record_key', type: 'text', required: true }, { name: 'payload', type: 'json', required: true }] },
  });
  assert.equal(apiTableCreate.status, 201, apiTableCreate.text);

  const insertA = await reqApi('/api/v1/platform/data/berkas_pendaftar', {
    method: 'POST',
    headers: { authorization: `Bearer ${appAServerKey}` },
    body: { externalRef: 'ext-1', data: { nama: 'Siti Aisyah', nilai: 88 } },
  });
  assert.equal(insertA.status, 201, insertA.text);

  const createdRowId = String(insertA.json?.data?.id || '');
  assert.ok(createdRowId, 'DBaaS insert must return row id');
  const singleRowA = await reqApi(`/api/v1/platform/data/berkas_pendaftar/${encodeURIComponent(createdRowId)}`, {
    headers: { authorization: `Bearer ${appAServerKey}` },
  });
  assert.equal(singleRowA.status, 200, singleRowA.text);
  assert.equal(singleRowA.json?.data?.data?.nama, 'Siti Aisyah');

  // App B MUST NOT see App A's table or data
  const crossTenantRead = await reqApi('/api/v1/platform/data/berkas_pendaftar', {
    headers: { authorization: `Bearer ${appBServerKey}` },
  });
  assert.equal(crossTenantRead.status, 404, crossTenantRead.text);

  // Atomic batch rollback when one op violates required field
  const badBatch = await reqApi('/api/v1/platform/data/berkas_pendaftar/batch', {
    method: 'POST',
    headers: { authorization: `Bearer ${appAServerKey}` },
    body: {
      operations: [
        { op: 'insert', data: { nama: 'Harus Ter-rollback', nilai: 90 } },
        { op: 'insert', data: { nilai: 50 } }, // missing required 'nama'
      ],
    },
  });
  assert.equal(badBatch.status, 422, badBatch.text);
  const afterBadBatch = await reqApi('/api/v1/platform/data/berkas_pendaftar', {
    headers: { authorization: `Bearer ${appAServerKey}` },
  });
  assert.equal(afterBadBatch.json?.data?.rows?.length, 1, 'Rollback must leave zero rows from failed batch');

  // 3. Storage as a Service: private vs public bucket, expiring/max-use signed URL, cross-tenant, reference check
  const pubBucketRes = await reqApi('/api/v1/platform/storage/buckets', {
    method: 'POST',
    headers: { authorization: `Bearer ${appAServerKey}` },
    body: { bucketSlug: 'cdn-pub', visibility: 'public' },
  });
  assert.equal(pubBucketRes.status, 201, pubBucketRes.text);

  const fdPriv = new FormData();
  fdPriv.append('file', new Blob([new Uint8Array(buildValid1x1PngBuffer())], { type: 'image/png' }), 'rahasia.png');
  const upPriv = await reqApi('/api/v1/platform/storage/private-assets/upload', {
    method: 'POST',
    headers: { authorization: `Bearer ${appAServerKey}` },
    formData: fdPriv,
  });
  assert.equal(upPriv.status, 201, upPriv.text);
  const privFileId = String(upPriv.json?.data?.fileId);

  // Public unauthenticated URL MUST reject private bucket object (403)
  const privPublicAttempt = await reqApi(`/api/v1/platform/storage/public/portal-seleksi-ext/private-assets/rahasia.png`);
  assert.equal(privPublicAttempt.status, 403);

  // Cross-tenant storage read rejected (404)
  const crossStorage = await reqApi(`/api/v1/platform/storage/objects/${privFileId}`, {
    headers: { authorization: `Bearer ${appBServerKey}` },
  });
  assert.equal(crossStorage.status, 404);

  // Signed URL with maxUses = 1 works once then returns 410
  const sigCreate = await reqApi(`/api/v1/platform/storage/objects/${privFileId}/signed-url`, {
    method: 'POST',
    headers: { authorization: `Bearer ${appAServerKey}` },
    body: { expiresInMinutes: 10, maxUses: 1 },
  });
  assert.equal(sigCreate.status, 201, sigCreate.text);
  const signedPath = String(sigCreate.json?.data?.signedUrl);

  const use1 = await reqApi(signedPath);
  assert.equal(use1.status, 200);
  const use2 = await reqApi(signedPath);
  assert.equal(use2.status, 410);

  // Reference check blocks permanent delete with 409 when referenced by an official_document
  const objDbRow = getDb().prepare('SELECT stored_file_id FROM platform_storage_objects WHERE id = ?').get(privFileId) as { stored_file_id: string };
  getDb()
    .prepare(
      `INSERT INTO official_documents (id, verification_id, document_number, document_kind, type_code, title, issued_date, issuer_user_id, issuer_name, signer_name, signer_title, status, active_file_id, created_at, updated_at)
       VALUES (?, ?, ?, 'sertifikat', 'SRT', 'Sertifikat Terikat', '2026-12-30', 'audit-user', 'Audit', 'Ketua Umum', 'Ketua Umum', 'issued', ?, ?, ?)`
    )
    .run('doc-ref-test', 'VER-REF-TEST', 'DPBI/REF/2026/001', objDbRow.stored_file_id, new Date().toISOString(), new Date().toISOString());

  const blockedDelete = await reqApi(`/api/v1/platform/storage/objects/${privFileId}?permanent=1`, {
    method: 'DELETE',
    headers: { authorization: `Bearer ${appAServerKey}` },
  });
  assert.equal(blockedDelete.status, 409, blockedDelete.text);

  // 4. Central Email Service: missing variable -> 422, suppression list enforcement, bulk queue
  const missingVarEmail = await reqApi('/api/v1/platform/email/send', {
    method: 'POST',
    headers: { authorization: `Bearer ${appAServerKey}` },
    body: {
      to: 'kandidat@example.org',
      subject: 'Halo {{nama}}',
      bodyText: 'Kode Anda: {{kode_rahasia}}',
      variables: { nama: 'Rani' },
    },
  });
  assert.equal(missingVarEmail.status, 422, missingVarEmail.text);

  await reqApi('/api/admin/api/email/suppressions', {
    method: 'POST',
    cookie: superCookie,
    body: { email: 'blocked-bounce@example.org', reason: 'bounced' },
  });
  const suppressedSend = await reqApi('/api/v1/platform/email/send', {
    method: 'POST',
    headers: { authorization: `Bearer ${appAServerKey}` },
    body: {
      to: 'blocked-bounce@example.org',
      subject: 'Pemberitahuan',
      bodyText: 'Isi pesan',
    },
  });
  assert.equal(suppressedSend.status, 200, suppressedSend.text);
  assert.equal(suppressedSend.json?.data?.status, 'Suppressed');

  const bulkSend = await reqApi('/api/v1/platform/email/bulk', {
    method: 'POST',
    headers: { authorization: `Bearer ${appAServerKey}` },
    body: {
      subject: 'Info {{nama}}',
      bodyText: 'Selamat datang {{nama}}',
      recipients: [
        { email: 'ok-satu@example.org', name: 'Budi' },
        { email: 'blocked-bounce@example.org', name: 'Bounce' },
      ],
    },
  });
  assert.equal(bulkSend.status, 202, bulkSend.text);
  assert.equal(bulkSend.json?.data?.queuedCount, 1);
  assert.equal(bulkSend.json?.data?.suppressedCount, 1);

  // Process queue tick
  const tickRes = await reqApi('/api/admin/api/queues/tick', {
    method: 'POST',
    cookie: superCookie,
    body: {},
  });
  assert.equal(tickRes.status, 200, tickRes.text);

  // 5. Two-Way Webhooks: HMAC signature + timestamp anti-replay + delivery_id idempotency
  const whCreate = await reqApi(`/api/system/tenants/${appAId}/webhooks`, {
    method: 'POST',
    cookie: superCookie,
    body: {
      name: 'Webhook Portal',
      targetUrl: 'https://example.org/hook',
      events: ['record.created', 'record.updated'],
      signingSecret: 'whsec_test_secret_1234567890',
    },
  });
  assert.equal(whCreate.status, 201, whCreate.text);
  const whRowSecret = String(whCreate.json?.signingSecretOnce || 'whsec_test_secret_1234567890');

  const inboundPayload = { event: 'candidate.submitted', id: 'cand-99' };
  const expiredTs = Math.floor(Date.now() / 1000) - 600;
  const expiredSig = signTenantWebhookPayload(whRowSecret, expiredTs, JSON.stringify(inboundPayload));
  const replayBlocked = await reqApi('/api/v1/platform/webhooks/inbound/portal-seleksi-ext', {
    method: 'POST',
    headers: {
      'x-dpbi-webhook-signature': `sha256=${expiredSig}`,
      'x-dpbi-webhook-timestamp': String(expiredTs),
      'x-dpbi-delivery-id': 'deliv-old-1',
    },
    body: inboundPayload,
  });
  assert.equal(replayBlocked.status, 401, replayBlocked.text);

  const validTs = Math.floor(Date.now() / 1000);
  const validSig = signTenantWebhookPayload(whRowSecret, validTs, JSON.stringify(inboundPayload));
  const inboundOk = await reqApi('/api/v1/platform/webhooks/inbound/portal-seleksi-ext', {
    method: 'POST',
    headers: {
      'x-dpbi-webhook-signature': `sha256=${validSig}`,
      'x-dpbi-webhook-timestamp': String(validTs),
      'x-dpbi-delivery-id': 'deliv-ok-1',
    },
    body: inboundPayload,
  });
  assert.equal(inboundOk.status, 202, inboundOk.text);

  const inboundDup = await reqApi('/api/v1/platform/webhooks/inbound/portal-seleksi-ext', {
    method: 'POST',
    headers: {
      'x-dpbi-webhook-signature': `sha256=${validSig}`,
      'x-dpbi-webhook-timestamp': String(validTs),
      'x-dpbi-delivery-id': 'deliv-ok-1',
    },
    body: inboundPayload,
  });
  assert.equal(inboundDup.status, 200);
  assert.equal(inboundDup.json?.duplicateIgnored, true);

  // 6. Central Import Engine: PDF tabular rejected (422), CSV stage -> commit -> rollback
  const fdPdfImp = new FormData();
  fdPdfImp.append('tenantId', appAId);
  fdPdfImp.append('targetTable', 'berkas_pendaftar');
  fdPdfImp.append('file', new Blob(['%PDF-1.4\n%fake'], { type: 'application/pdf' }), 'tabel.pdf');
  const pdfImportReject = await reqApi('/api/admin/api/import/stage', {
    method: 'POST',
    cookie: superCookie,
    formData: fdPdfImp,
  });
  assert.equal(pdfImportReject.status, 422, pdfImportReject.text);

  const fdCsvImp = new FormData();
  fdCsvImp.append('tenantId', appAId);
  fdCsvImp.append('targetTable', 'berkas_pendaftar');
  fdCsvImp.append('file', new Blob(['nama,nilai\nDewi Sartika,94\nRaden Saleh,91'], { type: 'text/csv' }), 'peserta.csv');
  const csvStage = await reqApi('/api/admin/api/import/stage', {
    method: 'POST',
    cookie: superCookie,
    formData: fdCsvImp,
  });
  assert.equal(csvStage.status, 201, csvStage.text);
  const impId = String(csvStage.json?.importJobId);
  assert.equal(csvStage.json?.totalRows, 2);

  const impCommit = await reqApi(`/api/admin/api/import/${impId}/commit`, {
    method: 'POST',
    cookie: superCookie,
    body: {},
  });
  assert.equal(impCommit.status, 200, impCommit.text);
  assert.equal(impCommit.json?.committedRows, 2);

  const impRollback = await reqApi(`/api/admin/api/import/${impId}/rollback`, {
    method: 'POST',
    cookie: superCookie,
    body: {},
  });
  assert.equal(impRollback.status, 200, impRollback.text);
  assert.equal(impRollback.json?.rolledBackRows, 2);

  // Export CSV + JSON + ZIP
  for (const format of ['csv', 'json', 'xlsx', 'zip', 'pdf']) {
    const exp = await reqApi('/api/admin/api/export/create', {
      method: 'POST',
      cookie: superCookie,
      body: { sourceKind: 'satu_directory', format },
    });
    assert.equal(exp.status, 201, exp.text);
    const dl = await reqApi(String(exp.json?.downloadUrl));
    assert.equal(dl.status, 200);
    assert.ok(dl.buf.length > 20);
  }

  // 7. 3-Stage Selection Pipeline + CMS WIB Schedule + Conflict Detection + Approval-Gated Sync
  const selBatchRes = await reqApi('/api/admin/api/selection/batches', {
    method: 'POST',
    cookie: superCookie,
    body: {
      code: 'SEL-TEST-2026',
      title: 'Seleksi Duta 2026 Uji',
      year: 2026,
      passingGrade: 75,
      isPublished: true,
    },
  });
  assert.equal(selBatchRes.status, 201, selBatchRes.text);
  const selBatchId = String(selBatchRes.json?.batch?.id);

  // Active WIB schedule -> Public API reflects active schedule
  const nowMs = Date.now();
  await reqApi(`/api/admin/api/selection/batches/${selBatchId}/schedules`, {
    method: 'POST',
    cookie: superCookie,
    body: {
      stageKey: 'pendaftaran',
      stageLabel: 'Pendaftaran Nasional',
      startsAt: new Date(nowMs - 3600_000).toISOString(),
      endsAt: new Date(nowMs + 7200_000).toISOString(),
    },
  });
  // Overlapping CBT schedule triggers conflict warning
  const overlapSched = await reqApi(`/api/admin/api/selection/batches/${selBatchId}/schedules`, {
    method: 'POST',
    cookie: superCookie,
    body: {
      stageKey: 'cbt',
      stageLabel: 'Tes CBT',
      startsAt: new Date(nowMs + 1800_000).toISOString(),
      endsAt: new Date(nowMs + 10800_000).toISOString(),
    },
  });
  assert.equal(overlapSched.status, 200);
  assert.ok(Array.isArray(overlapSched.json?.conflicts) && overlapSched.json?.conflicts.length > 0);

  const pubStatus = await reqApi('/api/v1/public/selection-status');
  assert.equal(pubStatus.status, 200);
  assert.equal(pubStatus.json?.timezone, 'Asia/Jakarta');
  assert.ok(pubStatus.json?.activeBatch?.derivedPeriodState);

  // External app sends two candidates + stage scores
  const cand1 = await reqApi('/api/v1/platform/selection/participants', {
    method: 'POST',
    headers: { authorization: `Bearer ${appAServerKey}` },
    body: {
      selectionBatchId: selBatchId,
      externalApplicationId: 'ext-cand-1',
      fullName: 'Cut Nyak Dhien Muda',
      email: 'cnd.seleksi2026@example.org',
      provinceCode: '11',
      regency: 'Kota Banda Aceh',
    },
  });
  assert.equal(cand1.status, 201, cand1.text);
  const p1Id = String(cand1.json?.data?.participantId);

  const cand2 = await reqApi('/api/v1/platform/selection/participants', {
    method: 'POST',
    headers: { authorization: `Bearer ${appAServerKey}` },
    body: {
      selectionBatchId: selBatchId,
      externalApplicationId: 'ext-cand-2',
      fullName: 'Kartini Digital',
      email: 'kartini.seleksi2026@example.org',
      provinceCode: '33',
      regency: 'Kabupaten Jepara',
    },
  });
  assert.equal(cand2.status, 201);
  const p2Id = String(cand2.json?.data?.participantId);

  for (const [stageKey, score] of [
    ['administrasi', 90],
    ['cbt', 85],
    ['video_profil', 88],
  ] as const) {
    const sr1 = await reqApi(`/api/v1/platform/selection/stages/${stageKey}/results`, {
      method: 'POST',
      headers: { authorization: `Bearer ${appAServerKey}` },
      body: { participantId: p1Id, score },
    });
    assert.equal(sr1.status, 201, sr1.text);
  }
  for (const [stageKey, score] of [
    ['administrasi', 80],
    ['cbt', 76],
    ['video_profil', 78],
  ] as const) {
    await reqApi(`/api/v1/platform/selection/stages/${stageKey}/results`, {
      method: 'POST',
      headers: { authorization: `Bearer ${appAServerKey}` },
      body: { participantId: p2Id, score },
    });
  }

  // Approve ONLY p1Id -> p2Id remains blocked by approval gate
  const appr1 = await reqApi(`/api/admin/api/selection/participants/${p1Id}/approve`, {
    method: 'POST',
    cookie: superCookie,
    body: { decision: 'disetujui' },
  });
  assert.equal(appr1.status, 200);

  const syncPreview = await reqApi('/api/admin/api/selection-sync', {
    method: 'POST',
    cookie: superCookie,
    body: { selectionBatchId: selBatchId, mode: 'preview' },
  });
  assert.equal(syncPreview.status, 200);
  assert.equal(syncPreview.json?.readyCount, 1);
  assert.equal(syncPreview.json?.blockedCount, 1);

  const syncExec = await reqApi('/api/admin/api/selection-sync', {
    method: 'POST',
    cookie: superCookie,
    body: { selectionBatchId: selBatchId, mode: 'execute' },
  });
  assert.equal(syncExec.status, 200);
  assert.equal(syncExec.json?.syncedCount, 1);
  assert.equal(syncExec.json?.failedCount, 1);

  // Verify synced person appears in personnel table AND approve p2Id + retryFailedOnly!
  const syncedRow = getDb().prepare("SELECT id, full_name FROM personnel WHERE email = 'cnd.seleksi2026@example.org'").get() as {
    id: string;
    full_name: string;
  };
  assert.ok(syncedRow, 'Approved & synced selection candidate must exist in personnel');

  await reqApi(`/api/admin/api/selection/participants/${p2Id}/approve`, {
    method: 'POST',
    cookie: superCookie,
    body: { decision: 'disetujui' },
  });
  const retrySync = await reqApi('/api/admin/api/selection-sync', {
    method: 'POST',
    cookie: superCookie,
    body: { selectionBatchId: selBatchId, mode: 'execute', retryFailedOnly: true },
  });
  assert.equal(retrySync.status, 200);
  assert.equal(retrySync.json?.syncedCount, 1);
  assert.equal(retrySync.json?.failedCount, 0);

  // 8. Monitoring Telemetry, Verified WAL Backup/Restore + Pre-Restore Rollback, Incidents & Alerts
  const mon = await reqApi('/api/admin/api/monitoring', { cookie: superCookie });
  assert.equal(mon.status, 200, mon.text);
  assert.equal(mon.json?.database?.journalMode, 'wal');
  assert.equal(mon.json?.database?.quickCheck, 'ok');

  const bkpCreate = await reqApi('/api/admin/api/backups/create', {
    method: 'POST',
    cookie: superCookie,
    body: {},
  });
  assert.equal(bkpCreate.status, 201, bkpCreate.text);
  const bkpId = String(bkpCreate.json?.id);

  const bkpVerify = await reqApi(`/api/admin/api/backups/${bkpId}/verify`, {
    method: 'POST',
    cookie: superCookie,
    body: {},
  });
  assert.equal(bkpVerify.status, 200, bkpVerify.text);
  assert.equal(bkpVerify.json?.sha256Valid, true);
  assert.equal(bkpVerify.json?.sqliteIntegrityOk, true);
  assert.equal(bkpVerify.json?.compatible, true);

  const bkpRestore = await reqApi(`/api/admin/api/backups/${bkpId}/restore`, {
    method: 'POST',
    cookie: superCookie,
    body: { confirmed: true },
  });
  assert.equal(bkpRestore.status, 200, bkpRestore.text);
  assert.ok(String(bkpRestore.json?.preRestoreRollback?.backupName).startsWith('pre_restore_rollback_'));

  // Incidents & Alert evaluation
  const incCreate = await reqApi('/api/admin/api/incidents', {
    method: 'POST',
    cookie: superCookie,
    body: {
      title: 'Latensi sementara database audit',
      severity: 'sedang',
      affectedService: 'DBaaS',
      description: 'Pengujian siklus hidup insiden.',
    },
  });
  assert.equal(incCreate.status, 201);
  const incId = String(incCreate.json?.id);
  const incResolve = await reqApi(`/api/admin/api/incidents/${incId}`, {
    method: 'PATCH',
    cookie: superCookie,
    body: { status: 'Resolved', rootCause: 'Pengujian terkontrol', followUp: 'Tidak ada tindakan lanjut' },
  });
  assert.equal(incResolve.status, 200);
  assert.equal(incResolve.json?.status, 'Resolved');

  const alertRule = await reqApi('/api/admin/api/alerts/rules', {
    method: 'POST',
    cookie: superCookie,
    body: {
      ruleKey: 'test_zero_threshold_storage',
      title: 'Ambang Storage Teruji',
      metricKey: 'platform_storage_mb',
      thresholdValue: 0,
      severity: 'rendah',
    },
  });
  assert.equal(alertRule.status, 201);
  const evalAlerts = await reqApi('/api/admin/api/alerts/evaluate', {
    method: 'POST',
    cookie: superCookie,
    body: {},
  });
  assert.equal(evalAlerts.status, 200);
  assert.ok(evalAlerts.json?.newlyTriggered?.length >= 1);

  // OpenAPI 3.1 live doc check
  const docs = await reqApi('/api/v1/docs');
  assert.equal(docs.status, 200);
  assert.equal(docs.json?.openapi, '3.1.0');
  assert.ok(docs.json?.paths?.['/public/selection-status']);
  assert.ok(docs.json?.paths?.['/platform/data/{resource}']);
});
