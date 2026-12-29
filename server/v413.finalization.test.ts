import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import cookieParser from 'cookie-parser';
import ExcelJS from 'exceljs';

const TEMP_DATA_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'satu-dpbi-v413-final-'));
process.env.DEMO_MODE = 'true';
process.env.NODE_ENV = 'test';
process.env.SATU_DPBI_DATA_ROOT = TEMP_DATA_ROOT;

const {
  BACKUP_STORAGE_DIR,
  DB_PATH,
  getDb,
  resetDbConnection,
  rollbackMigration41,
  rollbackMigration42,
  rollbackMigration43,
  verifySqliteSnapshotIntegrity,
} = await import('./db');
const { ensureSeeded } = await import('./seed');
const { registerCoreRoutes } = await import('./routes');
const { registerModuleRoutes } = await import('./routes_modules');
const { registerV47Routes } = await import('./routes_v47');
const { registerChatRoutes } = await import('./routes_chat');
const { registerOrgBoardAndPartnersRoutes } = await import('./routes_org_board');
const { registerApiGatewayAndCenterRoutes } = await import('./routes_api_gateway');
const { readAppVersion, requireNotInMaintenance, requireSafeOrigin } = await import('./security');
const { appendNoReplyFooterText, wrapBrandedEmailHtml } = await import('./email');
const { validateGoogleDriveDocUrl } = await import('./syncService');

let server: http.Server;
let baseUrl = '';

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
  const rawCookies =
    typeof res.headers.getSetCookie === 'function'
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
  registerV47Routes(app);
  registerChatRoutes(app);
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

test('v4.13.0 T1: Consistent 5.0.0 versioning + Migration 41/42 schema + clean rollback & reapply', async () => {
  assert.equal(readAppVersion(), '5.0.0');
  const health = await requestApi('/api/health');
  assert.equal(health.status, 200);
  assert.equal(health.json?.version, '5.0.0');

  const superCookie = await loginAs('superadmin@simulasi.dpbi.or.id');
  const overview = await requestApi('/api/system/overview', { cookie: superCookie });
  assert.equal(overview.status, 200);
  assert.equal(overview.json?.version, '5.0.0');

  const readiness = await requestApi('/api/system/launch-readiness', { cookie: superCookie });
  assert.equal(readiness.status, 200);
  assert.equal(readiness.json?.version, '5.0.0');

  const db = getDb();
  const appVer = db.prepare("SELECT value FROM system_settings WHERE key = 'app_version'").get() as { value: string };
  assert.equal(appVer.value, '5.0.0');

  const provRooms = (db.prepare("SELECT COUNT(*) AS c FROM chat_rooms WHERE id LIKE 'room-prov-%'").get() as { c: number }).c;
  assert.equal(provRooms, 38, 'Migration 41 must ensure all 38 Indonesian province chat rooms exist');

  // Verify rollbackMigration42 + rollbackMigration41 on isolated DB copy
  const copyRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dpbi-m41-rb-'));
  try {
    const dstDbPath = path.join(copyRoot, 'copy.sqlite');
    db.exec(`VACUUM INTO '${dstDbPath.replace(/'/g, "''")}';`);

    const { DatabaseSync } = await import('node:sqlite');
    const copyDb = new DatabaseSync(dstDbPath);
    rollbackMigration43(copyDb);
    rollbackMigration42(copyDb);
    rollbackMigration41(copyDb);
    const verAfterRb = copyDb.prepare("SELECT value FROM system_settings WHERE key = 'app_version'").get() as { value: string };
    const maxMigAfterRb = copyDb.prepare('SELECT MAX(version) AS v FROM schema_migrations').get() as { v: number };
    assert.equal(verAfterRb.value, '4.12.0');
    assert.equal(maxMigAfterRb.v, 40);
    copyDb.close();

    const snapCheck = verifySqliteSnapshotIntegrity(dstDbPath);
    assert.equal(snapCheck.ok, true);
    assert.equal(snapCheck.foreignKeyViolations, 0);
  } finally {
    fs.rmSync(copyRoot, { recursive: true, force: true });
  }
  assert.ok(fs.existsSync(DB_PATH));
});

test('v4.13.0 T2: Non-Duta Cohort Isolation across Personnel, Users, and /api/batches counters', async () => {
  const superCookie = await loginAs('superadmin@simulasi.dpbi.or.id');
  const db = getDb();

  // Attempt to create a Korwil while passing batchId = 'batch-3' -> backend must enforce batch_id = ''
  const createKorwil = await requestApi('/api/personnel', {
    method: 'POST',
    cookie: superCookie,
    body: {
      fullName: 'Korwil Isolasi Bengkulu',
      email: 'korwil.bengkulu.iso@simulasi.dpbi.or.id',
      provinceCode: '17',
      roleCode: 'koordinator_wilayah',
      batchId: 'batch-3',
      schoolName: 'SMAN 1 Bengkulu',
    },
  });
  assert.equal(createKorwil.status, 201, createKorwil.text);
  const persRow = db
    .prepare("SELECT batch_id, role_code FROM personnel WHERE email = 'korwil.bengkulu.iso@simulasi.dpbi.or.id'")
    .get() as { batch_id: string; role_code: string };
  assert.equal(persRow.role_code, 'koordinator_wilayah');
  assert.equal(persRow.batch_id, '', 'Non-Duta personnel MUST NOT carry a Duta batch_id');

  // Create Sekretariat user via settings/users -> users.batch_id MUST stay NULL
  const createSek = await requestApi('/api/settings/users', {
    method: 'POST',
    cookie: superCookie,
    body: {
      fullName: 'Staf Sekretariat Uji',
      email: 'staf.sek.uji@simulasi.dpbi.or.id',
      password: 'Simulasi2026!',
      role: 'sekretariat_nasional',
      provinceCode: '31',
      batchId: 'batch-3',
    },
  });
  assert.equal(createSek.status, 201, createSek.text);
  const usrRow = db
    .prepare("SELECT batch_id, role FROM users WHERE email = 'staf.sek.uji@simulasi.dpbi.or.id'")
    .get() as { batch_id: string | null; role: string };
  assert.equal(usrRow.role, 'sekretariat_nasional');
  assert.equal(usrRow.batch_id, null, 'Non-Duta user MUST have NULL batch_id');

  // /api/batches must report nonDutaCount > 0 and exclude non-Duta from batch-3 memberCount
  const batchesRes = await requestApi('/api/batches', { cookie: superCookie });
  assert.equal(batchesRes.status, 200);
  const nonDutaCount = Number(batchesRes.json?.nonDutaCount || 0);
  assert.ok(nonDutaCount >= 2, `Expected nonDutaCount >= 2, got ${nonDutaCount}`);
  const actualDutaInB3 = (
    db
      .prepare("SELECT COUNT(*) AS c FROM personnel WHERE batch_id = 'batch-3' AND role_code IN ('duta', 'alumni') AND soft_deleted_at IS NULL")
      .get() as { c: number }
  ).c;
  const batches = (batchesRes.json?.batches || []) as Array<{ id: string; activePersonnelCount: number }>;
  const b3 = batches.find((b) => b.id === 'batch-3');
  assert.ok(b3);
  assert.equal(b3.activePersonnelCount, actualDutaInB3, 'batch-3 activePersonnelCount must strictly count Duta/Alumni cohort only');
});

test('v4.13.0 T3: Cross-module Role/Status Sync, Super Admin Immunity, Korwil Province Gate, Session Revocation & Regional Sync', async () => {
  const superCookie = await loginAs('superadmin@simulasi.dpbi.or.id');
  const wakilCookie = await loginAs('wakil@simulasi.dpbi.or.id');
  const db = getDb();

  // 1. Super Admin cannot be demoted or disabled
  const blockSuperDemote = await requestApi('/api/settings/users/usr-super/status', {
    method: 'PATCH',
    cookie: superCookie,
    body: { role: 'duta', accountStatus: 'nonaktif' },
  });
  assert.equal(blockSuperDemote.status, 403);

  // 2. Wakil Super Admin cannot promote someone to super_admin
  const blockElevate = await requestApi('/api/settings/users/usr-duta-jabar/status', {
    method: 'PATCH',
    cookie: wakilCookie,
    body: { role: 'super_admin' },
  });
  assert.equal(blockElevate.status, 403);

  // 3. Provision a fresh Duta user in province 13 to test atomic cross-module sync
  const createDuta = await requestApi('/api/settings/users', {
    method: 'POST',
    cookie: superCookie,
    body: {
      fullName: 'Duta Uji Sinkronisasi',
      email: 'duta.sync.test@simulasi.dpbi.or.id',
      password: 'Simulasi2026!',
      role: 'duta',
      provinceCode: '13',
      batchId: 'batch-3',
    },
  });
  assert.equal(createDuta.status, 201, createDuta.text);
  const targetUserId = String(createDuta.json?.id || '');
  assert.ok(targetUserId);

  // Log in as target user to create a real active session and assert revocation on role/province change
  await loginAs('duta.sync.test@simulasi.dpbi.or.id');

  // 4. Attempting to promote to koordinator_wilayah with invalid province '99' -> 422
  const badKorwilProv = await requestApi(`/api/settings/users/${targetUserId}/status`, {
    method: 'PATCH',
    cookie: superCookie,
    body: { role: 'koordinator_wilayah', provinceCode: '99' },
  });
  assert.equal(badKorwilProv.status, 422);

  // 5. Promote Duta (13) -> Koordinator Wilayah (14, Riau) -> full sync across users, personnel, regional_chapters, sessions, chat, notifications
  const promoteRes = await requestApi(`/api/settings/users/${targetUserId}/status`, {
    method: 'PATCH',
    cookie: superCookie,
    body: { role: 'koordinator_wilayah', provinceCode: '14', accountStatus: 'aktif' },
  });
  assert.equal(promoteRes.status, 200, promoteRes.text);
  assert.ok(Number(promoteRes.json?.sessionsRevoked || 0) >= 1, 'Sessions must be revoked when role/province changes');

  const syncedUser = db.prepare('SELECT role, province_code, batch_id, personnel_id FROM users WHERE id = ?').get(targetUserId) as {
    role: string;
    province_code: string;
    batch_id: string | null;
    personnel_id: string;
  };
  assert.equal(syncedUser.role, 'koordinator_wilayah');
  assert.equal(syncedUser.province_code, '14');
  assert.equal(syncedUser.batch_id, null, 'Promoted Non-Duta user must clear batch_id');

  const syncedPers = db
    .prepare('SELECT role_code, province_code, batch_id, personnel_status FROM personnel WHERE id = ?')
    .get(syncedUser.personnel_id) as {
    role_code: string;
    province_code: string;
    batch_id: string;
    personnel_status: string;
  };
  assert.equal(syncedPers.role_code, 'koordinator_wilayah');
  assert.equal(syncedPers.province_code, '14');
  assert.equal(syncedPers.batch_id, '');
  assert.equal(syncedPers.personnel_status, 'aktif');

  const riauChatMem = db
    .prepare("SELECT member_role, status FROM chat_room_members WHERE room_id = 'room-prov-14' AND user_id = ?")
    .get(targetUserId) as { member_role: string; status: string } | undefined;
  assert.equal(riauChatMem?.member_role, 'moderator');
  assert.equal(riauChatMem?.status, 'active');

  const oldChatMem = db
    .prepare("SELECT id FROM chat_room_members WHERE room_id = 'room-prov-13' AND user_id = ?")
    .get(targetUserId);
  assert.equal(oldChatMem, undefined, 'Old province room membership must be removed on province transfer');

  const notifCount = (
    db.prepare('SELECT COUNT(*) AS c FROM notifications WHERE user_id = ?').get(targetUserId) as { c: number }
  ).c;
  assert.ok(notifCount >= 1, 'Promoted user must receive role sync notification');
});

test('v4.13.0 T4: Bulk CSV & XLSX Google Drive Link Validation + Strict Pending Verification Queue (never auto-verified)', async () => {
  const superCookie = await loginAs('superadmin@simulasi.dpbi.or.id');
  const db = getDb();

  // Direct Drive URL validator checks
  assert.equal(validateGoogleDriveDocUrl('http://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/view').valid, false);
  assert.equal(validateGoogleDriveDocUrl('https://evil.example.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/view').valid, false);
  assert.equal(validateGoogleDriveDocUrl('https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/view').valid, true);
  assert.equal(validateGoogleDriveDocUrl('https://docs.google.com/document/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/edit').valid, true);

  // CSV Preview rejects insecure URL while validating good row
  const previewRes = await requestApi('/api/personnel/import/preview', {
    method: 'POST',
    cookie: superCookie,
    body: {
      batchId: 'batch-3',
      rows: [
        {
          fullName: 'Kandidat Drive Valid CSV',
          email: 'drive.valid.csv@simulasi.dpbi.or.id',
          provinceCode: '32',
          roleCode: 'duta',
          driveLinkCv: 'https://drive.google.com/file/d/1AbCdEfGhIj1234567890/view',
          driveLinkSuratPernyataan: 'https://docs.google.com/document/d/1ZyXwVuTsRqPoNmLkJiHg/edit',
        },
        {
          fullName: 'Kandidat Drive Palsu',
          email: 'drive.invalid.csv@simulasi.dpbi.or.id',
          provinceCode: '32',
          roleCode: 'duta',
          driveLinkCv: 'https://phishing.site/file/d/1AbCdEfGhIj1234567890/view',
        },
      ],
    },
  });
  assert.equal(previewRes.status, 200, previewRes.text);
  assert.equal(previewRes.json?.validCount, 1);
  assert.equal(previewRes.json?.invalidCount, 1);

  // CSV Commit -> creates personnel + personnel_documents strictly in 'menunggu_verifikasi' + summaryCsv
  const commitCsv = await requestApi('/api/personnel/import', {
    method: 'POST',
    cookie: superCookie,
    body: {
      fileName: 'uji-drive.csv',
      batchId: 'batch-3',
      rows: (previewRes.json?.validRows || []) as unknown[],
    },
  });
  assert.equal(commitCsv.status, 200, commitCsv.text);
  assert.equal(commitCsv.json?.inserted, 1);
  assert.equal(commitCsv.json?.importedDocsCount, 2);
  assert.ok(String(commitCsv.json?.summaryCsv || '').includes('drive.valid.csv@simulasi.dpbi.or.id'));

  const insertedPers = db
    .prepare("SELECT id, verification_status, batch_id FROM personnel WHERE email = 'drive.valid.csv@simulasi.dpbi.or.id'")
    .get() as { id: string; verification_status: string; batch_id: string };
  assert.equal(insertedPers.verification_status, 'menunggu_verifikasi');
  assert.equal(insertedPers.batch_id, 'batch-3');

  const docs = db
    .prepare('SELECT doc_key, source_type, drive_url, verification_status FROM personnel_documents WHERE personnel_id = ?')
    .all(insertedPers.id) as Array<{ doc_key: string; source_type: string; drive_url: string; verification_status: string }>;
  assert.equal(docs.length, 2);
  for (const d of docs) {
    assert.equal(d.source_type, 'drive');
    assert.equal(d.verification_status, 'menunggu_verifikasi', 'Imported Drive docs MUST NEVER skip manual verification');
  }

  // XLSX Upload Preview & Commit via /api/v47/import/*
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Personalia');
  ws.addRow([
    'fullName',
    'email',
    'provinceCode',
    'roleCode',
    'schoolName',
    'driveLinkCv',
    'driveLinkRekomendasi',
  ]);
  ws.addRow([
    'Kandidat XLSX Valid',
    'drive.valid.xlsx@simulasi.dpbi.or.id',
    '34',
    'duta',
    'SMAN 1 Yogyakarta',
    'https://drive.google.com/file/d/1XlsxDriveFileId9876543/view',
    'https://drive.google.com/file/d/1XlsxRekomId987654321/view',
  ]);
  const xlsxBuf = Buffer.from((await wb.xlsx.writeBuffer()) as ArrayBuffer);
  const fd = new FormData();
  fd.append('file', new Blob([xlsxBuf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), 'uji.xlsx');
  fd.append('batchId', 'batch-3');

  const xlsxPrev = await requestApi('/api/v47/import/preview', { method: 'POST', cookie: superCookie, formData: fd });
  assert.equal(xlsxPrev.status, 200, xlsxPrev.text);
  assert.equal(xlsxPrev.json?.validCount, 1);

  const validXlsxRows = ((xlsxPrev.json?.rows || []) as Array<{ status: string; normalized: unknown }>)
    .filter((r) => r.status === 'valid')
    .map((r) => r.normalized);
  const xlsxCommit = await requestApi('/api/v47/import/commit', {
    method: 'POST',
    cookie: superCookie,
    body: {
      importType: 'personnel',
      fileName: 'uji.xlsx',
      batchId: 'batch-3',
      totalRows: 1,
      rows: validXlsxRows,
    },
  });
  assert.equal(xlsxCommit.status, 201, xlsxCommit.text);
  assert.equal(xlsxCommit.json?.committedRows, 1);
  assert.equal(xlsxCommit.json?.importedDocsCount, 2);
});

test('v4.13.0 T5: Regional Chat IDOR Defense, Alumni Exclusion & Batch Filtering', async () => {
  const dutaJabarCookie = await loginAs('duta.jabar@simulasi.dpbi.or.id'); // province 32, batch-3
  const alumniCookie = await loginAs('alumni.b2@simulasi.dpbi.or.id'); // alumni
  const superCookie = await loginAs('superadmin@simulasi.dpbi.or.id');
  const db = getDb();

  // Inject forged/stale chat_room_members rows trying to grant Duta Jabar & Alumni access to Jateng room (33)
  db.prepare(
    `INSERT OR REPLACE INTO chat_room_members (id, room_id, user_id, member_role, status, joined_at)
     VALUES (?, 'room-prov-33', 'usr-duta-jabar', 'anggota', 'active', ?)`
  ).run(crypto.randomUUID(), new Date().toISOString());
  db.prepare(
    `INSERT OR REPLACE INTO chat_room_members (id, room_id, user_id, member_role, status, joined_at)
     VALUES (?, 'room-prov-32', 'usr-alumni', 'anggota', 'active', ?)`
  ).run(crypto.randomUUID(), new Date().toISOString());

  // Cross-province IDOR MUST return 403 despite chat_room_members row
  const crossProvAttempt = await requestApi('/api/chat/rooms/room-prov-33/messages', { cookie: dutaJabarCookie });
  assert.equal(crossProvAttempt.status, 403, 'Duta Jabar must receive 403 when reading Jateng room despite forged member row');

  // Alumni MUST return 403 on active province room
  const alumniProvAttempt = await requestApi('/api/chat/rooms/room-prov-32/messages', { cookie: alumniCookie });
  assert.equal(alumniProvAttempt.status, 403, 'Alumni must NOT access active province chat rooms');

  // Duta Jabar sends message to room-prov-32, then queries ?batchId= filter
  const postMsg = await requestApi('/api/chat/rooms/room-prov-32/messages', {
    method: 'POST',
    cookie: dutaJabarCookie,
    body: { body: 'Halo koordinasi Jabar Angkatan 3!' },
  });
  assert.equal(postMsg.status, 201, postMsg.text);

  const listAll = await requestApi('/api/chat/rooms/room-prov-32/messages', { cookie: superCookie });
  assert.equal(listAll.status, 200);
  const availBatches = (listAll.json?.availableBatches || []) as Array<{ id: string }>;
  assert.ok(availBatches.length > 0, 'Province chat response must include availableBatches filter metadata');

  const filteredB3 = await requestApi('/api/chat/rooms/room-prov-32/messages?batchId=batch-3', { cookie: dutaJabarCookie });
  assert.equal(filteredB3.status, 200);
  const b3Msgs = (filteredB3.json?.messages || []) as Array<{ body: string; senderBatchId: string | null }>;
  assert.ok(b3Msgs.some((m) => m.body.includes('Halo koordinasi Jabar Angkatan 3!')));
  for (const m of b3Msgs) {
    assert.equal(m.senderBatchId, 'batch-3');
  }

  const filteredB1 = await requestApi('/api/chat/rooms/room-prov-32/messages?batchId=batch-1', { cookie: dutaJabarCookie });
  assert.equal(filteredB1.status, 200);
  const b1Msgs = (filteredB1.json?.messages || []) as Array<{ body: string }>;
  assert.ok(!b1Msgs.some((m) => m.body.includes('Halo koordinasi Jabar Angkatan 3!')));
});

test('v4.13.0 T6: Bidirectional API Gateway v1, allowed_domains CORS, Zero PII, and Live Connection Tester', async () => {
  const superCookie = await loginAs('superadmin@simulasi.dpbi.or.id');
  const dutaCookie = await loginAs('duta.jabar@simulasi.dpbi.or.id');

  // Create bidirectional integration with explicit allowed_domains
  const createInteg = await requestApi('/api/system/integrations', {
    method: 'POST',
    cookie: superCookie,
    body: {
      name: 'Portal Eksternal DPBI Sync',
      externalAppName: 'Portal Mitra Provinsi',
      category: 'website_organisasi',
      environment: 'production',
      allowedDomains: 'https://portal-mitra.example.org',
      rateLimitPerMin: 120,
      validityDays: 90,
      scopes: [
        'integrations:members:read',
        'integrations:members:write',
        'integrations:applications:read',
        'integrations:applications:write',
      ],
    },
  });
  assert.equal(createInteg.status, 201, createInteg.text);
  const apiKey = String(createInteg.json?.secretOnce || '');
  assert.ok(apiKey.startsWith('dpbi_live_'));

  // 1. CORS enforcement blocks unauthorized origin with 403 ORIGIN_NOT_ALLOWED
  const badOrigin = await requestApi('/api/v1/integrations/members', {
    headers: {
      Authorization: `Bearer ${apiKey}`,
      Origin: 'https://evil-domain.attacker',
    },
  });
  assert.equal(badOrigin.status, 403, badOrigin.text);
  assert.equal((badOrigin.json?.error as Record<string, unknown>)?.code, 'ORIGIN_NOT_ALLOWED');

  // 2. Allowed origin receives Access-Control-Allow-Origin + clean non-PII members payload
  const goodOrigin = await requestApi('/api/v1/integrations/members?limit=10', {
    headers: {
      Authorization: `Bearer ${apiKey}`,
      Origin: 'https://portal-mitra.example.org',
    },
  });
  assert.equal(goodOrigin.status, 200, goodOrigin.text);
  assert.equal(goodOrigin.headers.get('access-control-allow-origin'), 'https://portal-mitra.example.org');
  const members = ((goodOrigin.json?.data as Record<string, unknown>)?.members || []) as Record<string, unknown>[];
  assert.ok(members.length > 0);
  for (const m of members) {
    assert.equal(m.email, undefined, 'API Gateway /members MUST NEVER expose personal email');
    assert.equal(m.phone, undefined, 'API Gateway /members MUST NEVER expose phone');
    assert.equal(m.nisn, undefined, 'API Gateway /members MUST NEVER expose NISN');
  }

  // 3. Write member + patch member via API Gateway
  const pushMember = await requestApi('/api/v1/integrations/members', {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, Origin: 'https://portal-mitra.example.org' },
    body: {
      fullName: 'Peserta Eksternal Sinkron',
      email: 'peserta.eksternal.api@simulasi.dpbi.or.id',
      provinceCode: '32',
      roleCode: 'duta',
      schoolName: 'SMAN 3 Bandung',
    },
  });
  assert.equal(pushMember.status, 201, pushMember.text);
  const createdMemberId = String(((pushMember.json?.data as Record<string, unknown>)?.member as Record<string, unknown>)?.id || '');
  assert.ok(createdMemberId);

  const patchMember = await requestApi(`/api/v1/integrations/members/${createdMemberId}`, {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${apiKey}`, Origin: 'https://portal-mitra.example.org' },
    body: { bidang: 'Seni Pertunjukan' },
  });
  assert.equal(patchMember.status, 200, patchMember.text);

  // 4. Write & Read candidate application via API Gateway
  const pushApp = await requestApi('/api/v1/integrations/applications', {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}` },
    body: {
      fullName: 'Kandidat Dari Portal Eksternal',
      email: 'kandidat.api.gw@simulasi.dpbi.or.id',
      phone: '081234567890',
      provinceCode: '51',
      schoolName: 'SMAN 1 Denpasar',
    },
  });
  assert.equal(pushApp.status, 201, pushApp.text);

  const listApps = await requestApi('/api/v1/integrations/applications', {
    headers: { Authorization: `Bearer ${apiKey}` },
  });
  assert.equal(listApps.status, 200, listApps.text);
  const appsList = ((listApps.json?.data as Record<string, unknown>)?.applications || []) as Array<{ fullName: string }>;
  assert.ok(appsList.some((a) => a.fullName === 'Kandidat Dari Portal Eksternal'));

  // 5. Super Admin Live Connection Tester works + rejects non-/api/v1/ SSRF paths + blocks Duta (403)
  const testConnDuta = await requestApi('/api/system/integrations/test-connection', {
    method: 'POST',
    cookie: dutaCookie,
    body: { method: 'GET', path: '/api/v1/integrations/members' },
  });
  assert.equal(testConnDuta.status, 403);

  const testConnSsrf = await requestApi('/api/system/integrations/test-connection', {
    method: 'POST',
    cookie: superCookie,
    body: { method: 'GET', path: 'http://169.254.169.254/latest/meta-data/' },
  });
  assert.equal(testConnSsrf.status, 422);

  const testConnOk = await requestApi('/api/system/integrations/test-connection', {
    method: 'POST',
    cookie: superCookie,
    body: {
      method: 'GET',
      path: '/api/v1/integrations/members?limit=3',
      origin: 'https://portal-mitra.example.org',
      apiKey,
    },
  });
  assert.equal(testConnOk.status, 200, testConnOk.text);
  assert.equal(testConnOk.json?.ok, true);
  assert.equal(testConnOk.json?.statusCode, 200);
});

test('v4.13.0 T7: WAL Backup Integrity Verification, Path Traversal Guard, Safe Delete & Dual-Logo Warm Email Template', async () => {
  const superCookie = await loginAs('superadmin@simulasi.dpbi.or.id');
  const db = getDb();

  // 1. Create WAL-safe backup -> verify integrity -> download -> delete
  const createBk = await requestApi('/api/system/backup', {
    method: 'POST',
    cookie: superCookie,
    body: { notes: 'Backup Finalisasi v4.13.0' },
  });
  assert.equal(createBk.status, 201, createBk.text);
  const backupId = String(createBk.json?.id || '');
  const backupName = String(createBk.json?.backupName || '');
  assert.ok(backupId && backupName.endsWith('.zip'));
  assert.ok(fs.existsSync(path.join(BACKUP_STORAGE_DIR, backupName)));

  const valBk = await requestApi(`/api/system/backup/${backupId}/validate`, {
    method: 'POST',
    cookie: superCookie,
  });
  assert.equal(valBk.status, 200, valBk.text);
  assert.equal(valBk.json?.valid, true);

  const dlBk = await fetch(`${baseUrl}/api/system/backup/${backupId}/download`, {
    headers: { cookie: superCookie },
  });
  assert.equal(dlBk.status, 200);
  const dlBuf = Buffer.from(await dlBk.arrayBuffer());
  assert.ok(dlBuf.length > 500);

  // Traversal guard test on forged backup record
  const evilBkId = `bk-evil-${crypto.randomUUID().slice(0, 6)}`;
  db.prepare(
    `INSERT INTO backups (id, backup_name, backup_type, size_bytes, checksum_sha256, status, notes, created_by, created_at)
     VALUES (?, '../../etc/passwd', 'penuh', 10, 'abc', 'tersedia', 'evil', 'Test', ?)`
  ).run(evilBkId, new Date().toISOString());

  const delEvil = await requestApi(`/api/system/backup/${evilBkId}`, { method: 'DELETE', cookie: superCookie });
  assert.equal(delEvil.status, 403, 'Path traversal backup delete must return 403');
  db.prepare('DELETE FROM backups WHERE id = ?').run(evilBkId);

  // Cleanly delete valid backup
  const delOk = await requestApi(`/api/system/backup/${backupId}`, { method: 'DELETE', cookie: superCookie });
  assert.equal(delOk.status, 200, delOk.text);
  assert.equal(fs.existsSync(path.join(BACKUP_STORAGE_DIR, backupName)), false, 'Physical zip must be unlinked on delete');

  // 2. Dual-logo email shell & warm copy check
  const renderedHtml = wrapBrandedEmailHtml('Undangan Koordinasi Nasional', 'Halo Pengurus, silakan meninjau agenda resmi.');
  assert.ok(renderedHtml.includes('icon-utama_7bb14cc7.png'), 'Email header must include official SATU DPBI logo');
  assert.ok(renderedHtml.includes('logotp_bf31c116.png'), 'Email header must include official DPBI logo');
  assert.ok(renderedHtml.includes('Pusat Bantuan SATU DPBI'), 'Email footer must include warm Pusat Bantuan copy');
  assert.equal(renderedHtml.includes('Kotak masuk ini tidak dipantau'), false, 'Legacy cold unmonitored copy must not appear');

  const renderedTxt = appendNoReplyFooterText('Pesan uji coba.');
  assert.ok(renderedTxt.includes('Pusat Bantuan SATU DPBI'));
  assert.equal(renderedTxt.includes('Kotak masuk ini tidak dipantau'), false);
});
