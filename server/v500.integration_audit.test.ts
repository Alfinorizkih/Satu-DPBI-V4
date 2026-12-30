import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test, { after, before } from 'node:test';
import cookieParser from 'cookie-parser';
import express from 'express';

const TEMP_DATA_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'satu-dpbi-v500-audit-'));
process.env.DEMO_MODE = 'true';
process.env.NODE_ENV = 'test';
process.env.SATU_DPBI_DATA_ROOT = TEMP_DATA_ROOT;

const {
  getDb,
  PRIVATE_STORAGE_DIR,
  resetDbConnection,
  rollbackMigration42,
  rollbackMigration43,
  rollbackMigration44,
} = await import('./db');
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
const { readAppVersion, requireNotInMaintenance, requireSafeOrigin } = await import('./security');
const { signTenantWebhookPayload } = await import('./v500Helpers');

let server: http.Server;
let baseUrl = '';

function buildValid1x1PngBuffer(): Buffer {
  return Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
    'base64'
  );
}

async function requestApi(
  urlPath: string,
  options: { method?: string; cookie?: string; body?: unknown; formData?: FormData; headers?: Record<string, string> } = {}
): Promise<{
  status: number;
  json: Record<string, unknown> | null;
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
  const ab = await res.arrayBuffer();
  const buf = Buffer.from(ab);
  const text = buf.toString('utf8');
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

test('v5.0.0 I1: Version 5.0.0, Migration 42 schema & deep system status diagnostics', async () => {
  assert.equal(readAppVersion(), '5.0.0');
  const superCookie = await loginAs('superadmin@simulasi.dpbi.or.id');

  const deepRes = await requestApi('/api/system/status/deep', { cookie: superCookie });
  assert.equal(deepRes.status, 200, deepRes.text);
  const appMeta = deepRes.json?.application as Record<string, unknown>;
  assert.equal(appMeta?.version, '5.0.0');
  const dbHealth = deepRes.json?.database as Record<string, unknown>;
  assert.equal(dbHealth?.integrityOk, true);
  assert.equal(dbHealth?.fkViolations, 0);
  const latestMig = dbHealth?.latestMigration as Record<string, unknown>;
  assert.equal(latestMig?.version, 44);

  // Verify Migration 44 + 43 + 42 rollback on isolated copy leaves SQLite intact
  const copyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dpbi-m42-rollback-'));
  try {
    const db = getDb();
    const copyPath = path.join(copyDir, 'copy.db');
    db.exec(`VACUUM INTO '${copyPath.replace(/'/g, "''")}'`);
    const { DatabaseSync } = await import('node:sqlite');
    const copyDb = new DatabaseSync(copyPath);
    rollbackMigration44(copyDb);
    rollbackMigration43(copyDb);
    rollbackMigration42(copyDb);
    const maxAfterRb = (copyDb.prepare('SELECT MAX(version) AS m FROM schema_migrations').get() as { m: number }).m;
    assert.equal(maxAfterRb, 41);
    const fk = copyDb.prepare('PRAGMA foreign_key_check').all();
    assert.equal(fk.length, 0);
    copyDb.close();
  } finally {
    fs.rmSync(copyDir, { recursive: true, force: true });
  }
});

test('v5.0.0 I2: Historical cohorts preserved, 3-month default cohort dates, program archival & map colors', async () => {
  const superCookie = await loginAs('superadmin@simulasi.dpbi.or.id');

  const batchesRes = await requestApi('/api/batches', { cookie: superCookie });
  assert.equal(batchesRes.status, 200);
  const batches = (batchesRes.json?.batches || []) as Array<Record<string, unknown>>;
  const b1 = batches.find((b) => b.id === 'batch-1');
  const b2 = batches.find((b) => b.id === 'batch-2');
  assert.ok(b1 && b2, 'Expected historical batch-1 and batch-2');

  const newBatchRes = await requestApi('/api/batches', {
    method: 'POST',
    cookie: superCookie,
    body: {
      batchNumber: 9,
      name: 'Angkatan IX — 2027 (Uji 3 Bulan)',
      termStartsAt: '2027-01-31',
      status: 'perencanaan',
    },
  });
  assert.equal(newBatchRes.status, 201, newBatchRes.text);
  assert.equal(newBatchRes.json?.durationMonths, 3);
  assert.equal(newBatchRes.json?.termEndsAt, '2027-04-30');

  // Create, upload logo, archive, and verify visibility filter on Program Kerja
  const progCreate = await requestApi('/api/programs', {
    method: 'POST',
    cookie: superCookie,
    body: {
      name: 'Program Arsip Uji v5.0.0',
      tagline: 'Literasi Budaya Nusantara',
      description: 'Program uji pengarsipan historis dan logo resmi.',
      objectives: 'Menjangkau seluruh provinsi Indonesia.',
      bidang: 'Budaya & Literasi',
      leadName: 'Tim Penguji',
      isPublic: true,
    },
  });
  assert.equal(progCreate.status, 201, progCreate.text);
  const progId = String(progCreate.json?.id);

  const logoFd = new FormData();
  logoFd.append('file', new Blob([new Uint8Array(buildValid1x1PngBuffer())], { type: 'image/png' }), 'program-logo.png');
  const logoUp = await requestApi(`/api/programs/${progId}/logo`, { method: 'POST', cookie: superCookie, formData: logoFd });
  assert.equal(logoUp.status, 201, logoUp.text);
  const publicLogoRes = await requestApi(`/api/public/programs/${progId}/logo`);
  assert.equal(publicLogoRes.status, 200);
  assert.equal(publicLogoRes.headers.get('content-type'), 'image/png');

  const archRes = await requestApi(`/api/programs/${progId}`, {
    method: 'PATCH',
    cookie: superCookie,
    body: { status: 'diarsipkan', isArchived: true },
  });
  assert.equal(archRes.status, 200, archRes.text);

  const publicProgs = await requestApi('/api/public/programs');
  assert.ok(!(publicProgs.json?.programs as Array<Record<string, unknown>>).some((p) => p.id === progId));
  const activeProgs = await requestApi('/api/programs', { cookie: superCookie });
  assert.ok(!(activeProgs.json?.programs as Array<Record<string, unknown>>).some((p) => p.id === progId));
  const allProgs = await requestApi('/api/programs?includeArchived=1', { cookie: superCookie });
  assert.ok((allProgs.json?.programs as Array<Record<string, unknown>>).some((p) => p.id === progId));

  // Map category colors configurable via PATCH /api/system/settings and served cleanly on /api/public/overview
  const colorPatch = await requestApi('/api/system/settings', {
    method: 'PATCH',
    cookie: superCookie,
    body: {
      settings: {
        map_category_colors: JSON.stringify({
          aktif: '#0369A1',
          dalam_pembinaan: '#D97706',
          belum_terbentuk: '#94A3B8',
        }),
      },
    },
  });
  assert.equal(colorPatch.status, 200, colorPatch.text);
  const ovRes = await requestApi('/api/public/overview');
  assert.equal(ovRes.status, 200);
  const mapColors = ovRes.json?.mapCategoryColors as Record<string, string>;
  assert.equal(mapColors?.aktif, '#0369A1');
  assert.equal(mapColors?.dalam_pembinaan, '#D97706');
  assert.equal(mapColors?.belum_terbentuk, '#94A3B8');
});

test('v5.0.0 I3: Announcement pin expiry auto-unpins expired pin & respects active pin', async () => {
  const superCookie = await loginAs('superadmin@simulasi.dpbi.or.id');
  const pastPinIso = new Date(Date.now() - 3600_000).toISOString();
  const futurePinIso = new Date(Date.now() + 3600_000).toISOString();

  const expAnn = await requestApi('/api/announcements', {
    method: 'POST',
    cookie: superCookie,
    body: {
      title: 'Pengumuman Semat Kedaluwarsa',
      category: 'Resmi',
      body: 'Semat pengumuman ini harus otomatis lepas setelah pinExpiresAt lewat.',
      isPinned: true,
      pinExpiresAt: pastPinIso,
      status: 'terbit',
    },
  });
  assert.equal(expAnn.status, 201, expAnn.text);

  const actAnn = await requestApi('/api/announcements', {
    method: 'POST',
    cookie: superCookie,
    body: {
      title: 'Pengumuman Semat Aktif',
      category: 'Resmi',
      body: 'Semat pengumuman ini masih berlaku.',
      isPinned: true,
      pinExpiresAt: futurePinIso,
      status: 'terbit',
    },
  });
  assert.equal(actAnn.status, 201, actAnn.text);

  const list = await requestApi('/api/announcements', { cookie: superCookie });
  assert.equal(list.status, 200);
  const rows = (list.json?.announcements || []) as Array<Record<string, unknown>>;
  const expRow = rows.find((r) => r.id === expAnn.json?.id);
  const actRow = rows.find((r) => r.id === actAnn.json?.id);
  assert.equal(expRow?.is_pinned, false);
  assert.equal(actRow?.is_pinned, true);
});

test('v5.0.0 I4: Proposal activity completion triggers 7-day LKL obligation & LKL submission fulfills it', async () => {
  const superCookie = await loginAs('superadmin@simulasi.dpbi.or.id');
  const dutaCookie = await loginAs('duta.jabar@simulasi.dpbi.or.id');

  const pdfForm = new FormData();
  pdfForm.append('file', new Blob([Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n')], { type: 'application/pdf' }), 'proposal-uji.pdf');
  pdfForm.append('module', 'proposals');
  const pdfUp = await requestApi('/api/files/upload', { method: 'POST', cookie: dutaCookie, formData: pdfForm });
  assert.equal(pdfUp.status, 201, pdfUp.text);

  const propCreate = await requestApi('/api/proposals', {
    method: 'POST',
    cookie: dutaCookie,
    body: {
      title: 'Workshop Budaya Tatar Sunda v5',
      category: 'Pelatihan',
      bidang: 'Budaya & Literasi',
      programId: 'prog-1',
      eventDate: '2026-10-15',
      location: 'Bandung, Jawa Barat',
      objective: 'Mengajak pelajar memahami aksara dan literasi budaya lokal secara kolaboratif.',
      estimatedParticipants: 120,
      pdfFileId: pdfUp.json?.fileId,
      pdfFileName: 'proposal-uji.pdf',
    },
  });
  assert.equal(propCreate.status, 201, propCreate.text);
  const propId = String(propCreate.json?.id);

  // Move to disetujui via official workflow decide endpoint
  const reviewApprove = await requestApi(`/api/proposals/${propId}/decide`, {
    method: 'POST',
    cookie: superCookie,
    body: { decision: 'disetujui', note: 'Disetujui untuk pelaksanaan.' },
  });
  assert.equal(reviewApprove.status, 200, reviewApprove.text);

  const completeRes = await requestApi(`/api/proposals/${propId}/complete`, {
    method: 'POST',
    cookie: dutaCookie,
    body: { completedAt: new Date().toISOString() },
  });
  assert.equal(completeRes.status, 200, completeRes.text);
  const ob = completeRes.json?.obligation as Record<string, unknown>;
  assert.equal(ob?.status, 'menunggu');

  const oblList = await requestApi('/api/lkl/obligations', { cookie: dutaCookie });
  assert.equal(oblList.status, 200);
  const obligations = (oblList.json?.obligations || []) as Array<Record<string, unknown>>;
  assert.ok(obligations.some((o) => o.proposalId === propId && o.status === 'menunggu'));

  // Submit LKL linked to the proposal -> fulfills obligation
  const lklPdfUp = await requestApi('/api/files/upload', { method: 'POST', cookie: dutaCookie, formData: (() => {
    const f = new FormData();
    f.append('file', new Blob([Buffer.from('%PDF-1.4\n% LKL Laporan Kegiatan Lapangan v5\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n')], { type: 'application/pdf' }), 'lkl-uji.pdf');
    f.append('module', 'lkl');
    return f;
  })() });
  assert.equal(lklPdfUp.status, 201);

  const lklCreate = await requestApi('/api/lkl', {
    method: 'POST',
    cookie: dutaCookie,
    body: {
      proposalId: propId,
      programId: 'prog-1',
      activityName: 'Workshop Budaya Tatar Sunda v5',
      provinceCode: '32',
      regency: 'Kota Bandung',
      district: 'Coblong',
      village: 'Lebak Siliwangi',
      venueName: 'Aula Budaya Pelajar',
      venueAddress: 'Jl. Ganesha No. 10',
      eventDate: '2026-10-15',
      startTime: '09:00',
      endTime: '14:00',
      category: 'Pelatihan',
      activityMode: 'luring',
      picName: 'Duta Jabar',
      participantCount: 118,
      summary: 'Kegiatan berjalan tertib dan dihadiri pelajar SMA/SMK Bandung.',
      outcomes: 'Terbentuk 3 kelompok literasi budaya.',
      pdfFileId: lklPdfUp.json?.fileId,
      pdfFileName: 'lkl-uji.pdf',
      saveAsDraft: false,
    },
  });
  assert.equal(lklCreate.status, 201, lklCreate.text);

  const oblAfter = await requestApi('/api/lkl/obligations', { cookie: dutaCookie });
  const afterRow = ((oblAfter.json?.obligations || []) as Array<Record<string, unknown>>).find((o) => o.proposalId === propId);
  assert.equal(afterRow?.status, 'terpenuhi');
});

test('v5.0.0 I5: Scoped Document Share Links (public, login, role), revoke & access logging', async () => {
  const superCookie = await loginAs('superadmin@simulasi.dpbi.or.id');
  const dutaCookie = await loginAs('duta.jabar@simulasi.dpbi.or.id');
  const korwilCookie = await loginAs('korwil.jabar@simulasi.dpbi.or.id');

  const docsRes = await requestApi('/api/doc-center/documents', { cookie: superCookie });
  assert.equal(docsRes.status, 200, docsRes.text);
  const officialDocs = (docsRes.json?.documents || []) as Array<Record<string, unknown>>;
  assert.ok(officialDocs.length > 0, 'Expected at least one seeded official document');
  const targetDocId = String(officialDocs[0].id);

  // 1. Public share link
  const pubLinkRes = await requestApi(`/api/official-documents/${targetDocId}/share-links`, {
    method: 'POST',
    cookie: superCookie,
    body: { visibilityMode: 'public', expiresInDays: 7 },
  });
  assert.equal(pubLinkRes.status, 201, pubLinkRes.text);
  const pubToken = String(pubLinkRes.json?.sharePath || '').split('/').pop()!;
  const pubView = await requestApi(`/api/public/share/${pubToken}`);
  assert.equal(pubView.status, 200, pubView.text);
  assert.equal((pubView.json?.document as Record<string, unknown>)?.id, targetDocId);
  assert.ok(!pubView.text.includes('/app/') && !pubView.text.includes('C:\\'), 'Zero OS path leaks');

  // 2. Login-required share link
  const loginLinkRes = await requestApi(`/api/official-documents/${targetDocId}/share-links`, {
    method: 'POST',
    cookie: superCookie,
    body: { visibilityMode: 'login' },
  });
  assert.equal(loginLinkRes.status, 201);
  const loginToken = String(loginLinkRes.json?.sharePath || '').split('/').pop()!;
  const anonLoginCheck = await requestApi(`/api/public/share/${loginToken}`);
  assert.equal(anonLoginCheck.status, 401);
  const authedLoginCheck = await requestApi(`/api/public/share/${loginToken}`, { cookie: dutaCookie });
  assert.equal(authedLoginCheck.status, 200);

  // 3. Role-restricted share link
  const roleLinkRes = await requestApi(`/api/official-documents/${targetDocId}/share-links`, {
    method: 'POST',
    cookie: superCookie,
    body: { visibilityMode: 'role', allowedRoles: ['koordinator_wilayah'] },
  });
  assert.equal(roleLinkRes.status, 201);
  const roleToken = String(roleLinkRes.json?.sharePath || '').split('/').pop()!;
  const roleLinkId = String((roleLinkRes.json?.link as Record<string, unknown>)?.id);

  assert.equal((await requestApi(`/api/public/share/${roleToken}`)).status, 401);
  assert.equal((await requestApi(`/api/public/share/${roleToken}`, { cookie: dutaCookie })).status, 403);
  assert.equal((await requestApi(`/api/public/share/${roleToken}`, { cookie: korwilCookie })).status, 200);

  // 4. Revoke link -> HTTP 410 + access log populated
  const revokeRes = await requestApi(`/api/documents/share-links/${roleLinkId}`, {
    method: 'DELETE',
    cookie: superCookie,
  });
  assert.equal(revokeRes.status, 200);
  const afterRevoke = await requestApi(`/api/public/share/${roleToken}`, { cookie: korwilCookie });
  assert.equal(afterRevoke.status, 410);

  const listRes = await requestApi(`/api/official-documents/${targetDocId}/share-links`, { cookie: superCookie });
  assert.equal(listRes.status, 200);
  assert.ok(((listRes.json?.accessLogs || []) as unknown[]).length >= 3);
});

test('v5.0.0 I6: Email pre-send validator, media reference guard (409 vs force), orphan cleaner & dry-run backup pruning', async () => {
  const superCookie = await loginAs('superadmin@simulasi.dpbi.or.id');

  // 1. Email validation endpoint
  const badEmail = await requestApi('/api/email/validate', {
    method: 'POST',
    cookie: superCookie,
    body: {
      subject: 'Uji {{variabel_tidak_ada}}',
      bodyText: 'Halo {{nama}}',
      audienceFilter: { mode: 'single', manualEmails: [] },
    },
  });
  assert.equal(badEmail.status, 200);
  assert.equal(badEmail.json?.valid, false);
  assert.ok((badEmail.json?.unknownVariables as string[]).includes('variabel_tidak_ada'));

  const goodEmail = await requestApi('/api/email/validate', {
    method: 'POST',
    cookie: superCookie,
    body: {
      subject: 'Undangan {{nama_program}}',
      bodyText: 'Halo {{nama}} ({{provinsi}}), silakan periksa informasi berikut.',
      actionMode: 'test_self',
      audienceFilter: { mode: 'single' },
    },
  });
  assert.equal(goodEmail.status, 200);
  assert.equal(goodEmail.json?.valid, true);

  // 2. Media library upload -> link to announcement -> delete returns 409 -> ?force=1 soft-deletes to Trash -> restore
  const mediaFd = new FormData();
  mediaFd.append('file', new Blob([new Uint8Array(buildValid1x1PngBuffer())], { type: 'image/png' }), 'media-guard.png');
  mediaFd.append('module', 'public_media');
  const mUp = await requestApi('/api/v49/media-library/upload', { method: 'POST', cookie: superCookie, formData: mediaFd });
  assert.equal(mUp.status, 201, mUp.text);
  const mediaId = String(mUp.json?.fileId);

  const annUsingMedia = await requestApi('/api/announcements', {
    method: 'POST',
    cookie: superCookie,
    body: {
      title: 'Pengumuman Pemakai Media',
      category: 'Resmi',
      body: 'Pengumuman ini memakai media aktif.',
      imageFileId: mediaId,
      status: 'terbit',
    },
  });
  assert.equal(annUsingMedia.status, 201);

  const delConflict = await requestApi(`/api/v49/media-library/${mediaId}`, {
    method: 'DELETE',
    cookie: superCookie,
  });
  assert.equal(delConflict.status, 409, delConflict.text);
  assert.ok(((delConflict.json?.references || []) as unknown[]).length >= 1);

  const delForce = await requestApi(`/api/v49/media-library/${mediaId}?force=1`, {
    method: 'DELETE',
    cookie: superCookie,
    body: { reason: 'Uji soft delete ke pusat sampah' },
  });
  assert.equal(delForce.status, 200, delForce.text);

  const trashMedia = await requestApi('/api/system/trash?category=media', { cookie: superCookie });
  assert.equal(trashMedia.status, 200);
  assert.ok(((trashMedia.json?.items || []) as Array<Record<string, unknown>>).some((i) => i.id === mediaId));

  // 3. Storage orphan scan & safe cleanup
  fs.mkdirSync(PRIVATE_STORAGE_DIR, { recursive: true });
  const orphanName = `orphan-uji-${Date.now()}.txt`;
  fs.writeFileSync(path.join(PRIVATE_STORAGE_DIR, orphanName), 'orphan test data', 'utf8');

  const scanRes = await requestApi('/api/system/storage/orphans', { cookie: superCookie });
  assert.equal(scanRes.status, 200, scanRes.text);
  assert.ok(((scanRes.json?.orphans || []) as Array<Record<string, unknown>>).some((o) => o.fileName === orphanName));

  const cleanupRes = await requestApi('/api/system/storage/orphans/cleanup', {
    method: 'POST',
    cookie: superCookie,
    body: { confirmed: true, fileNames: [orphanName] },
  });
  assert.equal(cleanupRes.status, 200, cleanupRes.text);
  assert.equal(cleanupRes.json?.deletedCount, 1);
  assert.equal(fs.existsSync(path.join(PRIVATE_STORAGE_DIR, orphanName)), false);

  // 4. Dry-run backup pruning preview & execute
  const bkCreate = await requestApi('/api/system/backup', {
    method: 'POST',
    cookie: superCookie,
    body: { notes: 'Backup Uji Prune v5.0.0' },
  });
  assert.equal(bkCreate.status, 201, bkCreate.text);

  const prunePrev = await requestApi('/api/system/backup/prune-preview', {
    method: 'POST',
    cookie: superCookie,
    body: { keepLatestCount: 5, olderThanDays: 30 },
  });
  assert.equal(prunePrev.status, 200, prunePrev.text);
  assert.ok(Array.isArray(prunePrev.json?.protectedBackups) && (prunePrev.json?.protectedBackups as unknown[]).length >= 1);

  const pruneExec = await requestApi('/api/system/backup/prune-execute', {
    method: 'POST',
    cookie: superCookie,
    body: { keepLatestCount: 5, olderThanDays: 30, confirmed: true },
  });
  assert.equal(pruneExec.status, 200, pruneExec.text);
});

test('v5.0.0 I7: Multi-Tenant API isolation, quotas, signed HMAC webhooks & OpenAPI 3.1 live docs', async () => {
  const superCookie = await loginAs('superadmin@simulasi.dpbi.or.id');

  // Create Tenant A (storage quota = 1MB) & Tenant B
  const tARes = await requestApi('/api/system/tenants', {
    method: 'POST',
    cookie: superCookie,
    body: {
      name: 'Portal Budaya Nusantara',
      slug: 'portal-budaya-a',
      organizationName: 'Divisi Digital Nusantara',
      quotaDailyRequests: 25,
      quotaStorageMb: 1,
      createDefaultKey: true,
    },
  });
  assert.equal(tARes.status, 201, tARes.text);
  const tenantAId = String((tARes.json?.tenant as Record<string, unknown>)?.id);
  const keyA = String(tARes.json?.secretOnce);
  assert.ok(keyA.length > 20);

  const tBRes = await requestApi('/api/system/tenants', {
    method: 'POST',
    cookie: superCookie,
    body: {
      name: 'Portal Mitra Barat',
      slug: 'portal-mitra-b',
      quotaDailyRequests: 10,
      quotaStorageMb: 1,
      createDefaultKey: true,
    },
  });
  assert.equal(tBRes.status, 201, tBRes.text);
  const keyB = String(tBRes.json?.secretOnce);

  // Tenant A creates a record
  const recCreate = await requestApi('/api/v1/tenant/records', {
    method: 'POST',
    headers: { Authorization: `Bearer ${keyA}` },
    body: {
      collection: 'event_registrations',
      externalRef: 'EXT-2026-001',
      title: 'Peserta Gelar Budaya',
      payload: { region: 'Jawa Tengah', attendees: 45 },
    },
  });
  assert.equal(recCreate.status, 201, recCreate.text);
  const recId = String(((recCreate.json?.data as Record<string, unknown>)?.record as Record<string, unknown>)?.id);

  // Tenant B cannot read or mutate Tenant A's record (strict isolation -> 404)
  const crossGet = await requestApi(`/api/v1/tenant/records/${recId}`, {
    headers: { Authorization: `Bearer ${keyB}` },
  });
  assert.equal(crossGet.status, 404);

  const crossPatch = await requestApi(`/api/v1/tenant/records/${recId}`, {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${keyB}` },
    body: { title: 'Bajakan' },
  });
  assert.equal(crossPatch.status, 404);

  // Tenant A uploads valid PNG & downloads it
  const fdPng = new FormData();
  fdPng.append('file', new Blob([new Uint8Array(buildValid1x1PngBuffer())], { type: 'image/png' }), 'tenant-badge.png');
  const fUp = await requestApi('/api/v1/tenant/files', {
    method: 'POST',
    headers: { Authorization: `Bearer ${keyA}` },
    formData: fdPng,
  });
  assert.equal(fUp.status, 201, fUp.text);
  const fileId = String(((fUp.json?.data as Record<string, unknown>)?.file as Record<string, unknown>)?.id);

  const fDl = await requestApi(`/api/v1/tenant/files/${fileId}?download=1`, {
    headers: { Authorization: `Bearer ${keyA}` },
  });
  assert.equal(fDl.status, 200);
  assert.equal(fDl.buf.subarray(1, 4).toString('ascii'), 'PNG');

  // Exceeding 1MB storage quota returns 413 TENANT_STORAGE_QUOTA_EXCEEDED
  const bigPngPayload = Buffer.concat([buildValid1x1PngBuffer(), Buffer.alloc(1_060_000, 0)]);
  const bigFd = new FormData();
  bigFd.append('file', new Blob([new Uint8Array(bigPngPayload)], { type: 'image/png' }), 'too-big.png');
  const quotaOverRes = await requestApi('/api/v1/tenant/files', {
    method: 'POST',
    headers: { Authorization: `Bearer ${keyA}` },
    formData: bigFd,
  });
  assert.equal(quotaOverRes.status, 413, quotaOverRes.text);
  assert.equal((quotaOverRes.json?.error as Record<string, unknown>)?.code, 'TENANT_STORAGE_QUOTA_EXCEEDED');

  // Daily request quota enforcement on Tenant B (quota = 10)
  let quotaHit429 = false;
  for (let i = 0; i < 12; i += 1) {
    const r = await requestApi('/api/v1/tenant/records', {
      headers: { Authorization: `Bearer ${keyB}` },
    });
    if (r.status === 429 && (r.json?.error as Record<string, unknown>)?.code === 'TENANT_DAILY_QUOTA_EXCEEDED') {
      quotaHit429 = true;
      break;
    }
  }
  assert.equal(quotaHit429, true, 'Expected daily tenant request quota (429) enforcement');

  // Register HTTPS webhook + verify HMAC-SHA256 signature via mocked external fetch
  const whCreate = await requestApi(`/api/system/tenants/${tenantAId}/webhooks`, {
    method: 'POST',
    cookie: superCookie,
    body: {
      name: 'Webhook Mitra Budaya',
      targetUrl: 'https://hooks.mitra-budaya.or.id/dpbi-events',
      events: ['record.created', 'webhook.test'],
    },
  });
  assert.equal(whCreate.status, 201, whCreate.text);
  const webhookId = String((whCreate.json?.webhook as Record<string, unknown>)?.id);
  const signingSecret = String(whCreate.json?.signingSecretOnce);
  assert.ok(signingSecret.startsWith('whsec_'));

  // Private/localhost URL must be blocked by SSRF protection
  const badWh = await requestApi(`/api/system/tenants/${tenantAId}/webhooks`, {
    method: 'POST',
    cookie: superCookie,
    body: { name: 'SSRF', targetUrl: 'http://127.0.0.1:9000/hook', events: ['record.created'] },
  });
  assert.equal(badWh.status, 422);

  let capturedSig = '';
  let capturedTs = 0;
  let capturedBody = '';
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const u = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (u.startsWith('https://hooks.mitra-budaya.or.id/')) {
      const hdrs = new Headers(init?.headers);
      capturedSig = hdrs.get('x-dpbi-signature-256') || '';
      capturedTs = Number(hdrs.get('x-dpbi-timestamp') || 0);
      capturedBody = String(init?.body || '');
      return new Response(JSON.stringify({ received: true }), { status: 200 });
    }
    return origFetch(input, init);
  }) as typeof fetch;

  try {
    const testWhRes = await requestApi(`/api/system/tenants/${tenantAId}/webhooks/${webhookId}/test`, {
      method: 'POST',
      cookie: superCookie,
    });
    assert.equal(testWhRes.status, 200, testWhRes.text);
    assert.equal(testWhRes.json?.ok, true);
    const sigMatch = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(capturedSig);
    assert.ok(sigMatch && capturedTs > 0, `Expected t=<sec>,v1=<hex64> header, got: ${capturedSig}`);
    const expectedSig = signTenantWebhookPayload(signingSecret, capturedTs, capturedBody);
    assert.equal(sigMatch[2], expectedSig);
  } finally {
    globalThis.fetch = origFetch;
  }

  // Live OpenAPI 3.1 docs
  const docsRes = await requestApi('/api/v1/docs');
  assert.equal(docsRes.status, 200, docsRes.text);
  assert.equal(docsRes.json?.openapi, '3.1.0');
  assert.equal((docsRes.json?.info as Record<string, unknown>)?.version, '5.0.0');
  assert.ok((docsRes.json?.paths as Record<string, unknown>)?.['/tenant/records']);
});
