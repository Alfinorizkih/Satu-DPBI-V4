import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import cookieParser from 'cookie-parser';

const TEMP_DATA_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'satu-dpbi-v47-test-'));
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
const { registerV47Routes } = await import('./routes_v47');
const { redactPiiText, requireNotInMaintenance, requireSafeOrigin } = await import('./security');

let server: http.Server;
let baseUrl = '';

async function requestApi(
  urlPath: string,
  options: { method?: string; cookie?: string; body?: unknown } = {}
): Promise<{ status: number; json: Record<string, unknown> | null; text: string; setCookie: string | null }> {
  const headers: Record<string, string> = {};
  if (options.cookie) headers.cookie = options.cookie;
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
  const rawSetCookie = res.headers.get('set-cookie');
  const setCookie = rawSetCookie ? rawSetCookie.split(';')[0] : null;
  return { status: res.status, json, text, setCookie };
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
  app.use('/api', requireSafeOrigin);
  app.use('/api', requireNotInMaintenance);
  registerCoreRoutes(app);
  registerModuleRoutes(app);
  registerWorkflowAndEmailRoutes(app);
  registerProgramAndCorrespondenceRoutes(app);
  registerAddendumRoutes(app);
  registerV47Routes(app);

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

test('Offline LKL sync creates draft/review without auto-approval and enforces optimistic lock conflict', async () => {
  const dutaCookie = await loginAs('duta.jabar@simulasi.dpbi.or.id');

  // Province mismatch rejected
  const wrongProv = await requestApi('/api/v47/lkl/sync', {
    method: 'POST',
    cookie: dutaCookie,
    body: {
      items: [
        {
          offlineClientId: 'off-wrong-prov',
          activityName: 'Festival Aksara',
          eventDate: '2026-12-10',
          summary: 'Ringkasan kegiatan minimal sepuluh karakter',
          provinceCode: '33',
        },
      ],
    },
  });
  assert.equal(wrongProv.status, 200);
  const wrongRes = (wrongProv.json?.results as { status: string }[])[0];
  assert.equal(wrongRes.status, 'error');

  // Valid offline sync create
  const sync1 = await requestApi('/api/v47/lkl/sync', {
    method: 'POST',
    cookie: dutaCookie,
    body: {
      items: [
        {
          offlineClientId: 'off-jabar-001',
          title: 'Lokakarya Aksara Sunda Pelajar',
          provinceCode: '32',
          eventDate: '2026-12-11',
          locationText: 'Aula SMAN 3 Bandung',
          participantCount: 45,
          summary: 'Kegiatan literasi budaya pelajar Jawa Barat dengan keterlibatan 45 peserta.',
          impactNotes: 'Meningkatkan minat baca aksara daerah.',
          submitToReview: false,
        },
      ],
    },
  });
  assert.equal(sync1.status, 200);
  const created = (sync1.json?.results as { status: string; id: string; syncVersion: number; lklStatus: string }[])[0];
  assert.equal(created.status, 'synced');
  assert.equal(created.lklStatus, 'draft');
  assert.equal(created.syncVersion, 1);

  // Update sync increments version to 2
  const sync2 = await requestApi('/api/v47/lkl/sync', {
    method: 'POST',
    cookie: dutaCookie,
    body: {
      items: [
        {
          offlineClientId: 'off-jabar-001',
          id: created.id,
          activityName: 'Lokakarya Aksara Sunda Pelajar (Revisi)',
          provinceCode: '32',
          eventDate: '2026-12-11',
          summary: 'Pembaruan laporan dengan dokumentasi kegiatan yang lebih lengkap.',
          syncVersion: 1,
          submitNow: true,
        },
      ],
    },
  });
  assert.equal(sync2.status, 200);
  const updated = (sync2.json?.results as { status: string; syncVersion: number; lklStatus: string }[])[0];
  assert.equal(updated.status, 'synced');
  assert.equal(updated.syncVersion, 2);
  assert.equal(updated.lklStatus, 'menunggu_pemeriksaan');

  // Stale syncVersion triggers 409 conflict
  const stale = await requestApi('/api/v47/lkl/sync', {
    method: 'POST',
    cookie: dutaCookie,
    body: {
      items: [
        {
          offlineClientId: 'off-jabar-001',
          id: created.id,
          activityName: 'Lokakarya Konflik',
          provinceCode: '32',
          eventDate: '2026-12-11',
          summary: 'Mencoba menimpa dengan versi klien usang v1.',
          syncVersion: 1,
        },
      ],
    },
  });
  assert.equal(stale.status, 409);
  const conflict = (stale.json?.results as { status: string }[])[0];
  assert.equal(conflict.status, 'conflict');
});

test('War Room enforces Koordinator Wilayah province scoping and Global Search obeys RBAC', async () => {
  const korwilCookie = await loginAs('korwil.jabar@simulasi.dpbi.or.id');
  const dutaCookie = await loginAs('duta.jabar@simulasi.dpbi.or.id');

  const wr = await requestApi('/api/v47/war-room', { cookie: korwilCookie });
  assert.equal(wr.status, 200);
  assert.equal(wr.json?.scopeProvinceCode, '32');

  const da = await requestApi('/api/v47/dashboard-actions', { cookie: korwilCookie });
  assert.equal(da.status, 200);
  assert.ok(Array.isArray(da.json?.actions));

  const npGet = await requestApi('/api/v47/notification-prefs', { cookie: korwilCookie });
  assert.equal(npGet.status, 200);
  const npPut = await requestApi('/api/v47/notification-prefs', {
    method: 'PUT',
    cookie: korwilCookie,
    body: { digestMode: 'weekly_wib', preferredDensity: 'kompak' },
  });
  assert.equal(npPut.status, 200);

  const forbiddenBrief = await requestApi('/api/v47/war-room/briefs', {
    method: 'POST',
    cookie: korwilCookie,
    body: { title: 'Brief Lintas Wilayah', agenda: 'Koordinasi Jawa Tengah', provinceCode: '33' },
  });
  assert.equal(forbiddenBrief.status, 403);

  const okBrief = await requestApi('/api/v47/war-room/briefs', {
    method: 'POST',
    cookie: korwilCookie,
    body: { title: 'Brief Evaluasi Jabar', agenda: 'Menyiapkan festival literasi budaya', provinceCode: '32' },
  });
  assert.equal(okBrief.status, 201);

  const dutaWr = await requestApi('/api/v47/war-room', { cookie: dutaCookie });
  assert.equal(dutaWr.status, 403);

  const searchRes = await requestApi('/api/v47/search?q=Jawa', { cookie: korwilCookie });
  assert.equal(searchRes.status, 200);
  assert.ok(Array.isArray(searchRes.json?.results));
  assert.ok((searchRes.json?.results as unknown[]).length >= 1);
});

test('AI Writing Assistant redacts PII strictly and always returns mandatory aiDisclaimer', async () => {
  const superCookie = await loginAs('superadmin@simulasi.dpbi.or.id');

  const rawText = 'Undangan untuk Andi 3273012345678901 via email andi@contoh.org telp 081234567890';
  const scrubbed = redactPiiText(rawText);
  assert.ok(!scrubbed.includes('3273012345678901'));
  assert.ok(!scrubbed.includes('andi@contoh.org'));
  assert.ok(!scrubbed.includes('081234567890'));

  const draft = await requestApi('/api/v47/writing-assistant/draft', {
    method: 'POST',
    cookie: superCookie,
    body: {
      kind: 'surat_resmi',
      topic: 'Rapat Koordinasi Budaya NIK 3273012345678901 hubungi 081234567890',
      context: 'Kirim salinan ke panitia@contoh.id',
    },
  });
  assert.equal(draft.status, 200);
  assert.ok(String(draft.json?.aiDisclaimer || '').toLowerCase().includes('ditinjau manusia'));
  assert.ok(!String(draft.json?.redactedTopic || '').includes('3273012345678901'));
  assert.ok(!String(draft.json?.draftText || '').includes('081234567890'));
});

test('Excel/CSV import preview & commit validate duplicates, enforce scope, and commit atomically', async () => {
  const superCookie = await loginAs('superadmin@simulasi.dpbi.or.id');

  const preview = await requestApi('/api/v47/import/preview', {
    method: 'POST',
    cookie: superCookie,
    body: {
      importType: 'personnel',
      rows: [
        { fullName: 'Raka Pratama', email: 'raka.import.v47@dpbi.or.id', provinceCode: '32', roleCode: 'duta' },
        { fullName: 'Raka Duplikat', email: 'raka.import.v47@dpbi.or.id', provinceCode: '32', roleCode: 'duta' },
        { fullName: 'X', email: 'invalid-email', provinceCode: '99' },
      ],
    },
  });
  assert.equal(preview.status, 200);
  assert.equal(preview.json?.validCount, 1);
  assert.equal(preview.json?.duplicateCount, 1);
  assert.equal(preview.json?.errorCount, 1);

  const validRows = (preview.json?.rows as { status: string; normalized: unknown }[])
    .filter((r) => r.status === 'valid')
    .map((r) => r.normalized);

  const commit = await requestApi('/api/v47/import/commit', {
    method: 'POST',
    cookie: superCookie,
    body: {
      importType: 'personnel',
      fileName: 'uji-impor-v47.xlsx',
      totalRows: 3,
      duplicateRows: 1,
      errorRows: 1,
      rows: validRows,
    },
  });
  assert.equal(commit.status, 201);
  assert.equal(commit.json?.committedRows, 1);
});

test('Dynamic forms, partner token-hashed tracking, portfolio consent guard, FAQ PII scrub & Analytics snapshots', async () => {
  const superCookie = await loginAs('superadmin@simulasi.dpbi.or.id');
  const dutaCookie = await loginAs('duta.jabar@simulasi.dpbi.or.id');

  // 1. Dynamic Form + Public Submit
  const createForm = await requestApi('/api/v47/forms', {
    method: 'POST',
    cookie: superCookie,
    body: {
      title: 'Pendaftaran Kemah Budaya 2026',
      category: 'seleksi',
      fields: [{ key: 'asal_sekolah', label: 'Asal Sekolah', required: true }],
    },
  });
  assert.equal(createForm.status, 201);
  const slug = String(createForm.json?.slug);

  const submitForm = await requestApi(`/api/public/forms/${encodeURIComponent(slug)}/submit`, {
    method: 'POST',
    body: {
      applicantName: 'Nadia Kusuma',
      applicantEmail: 'nadia.peserta@contoh.id',
      provinceCode: '32',
      answers: { asal_sekolah: 'SMAN 1 Bandung' },
    },
  });
  assert.equal(submitForm.status, 201);
  assert.ok(String(submitForm.json?.submissionCode || '').startsWith('FRM-'));

  // 2. Partner Submit & Token Lookup (rejects wrong token, hides private email/phone)
  const partnerSub = await requestApi('/api/public/partner/submit', {
    method: 'POST',
    body: {
      organizationName: 'Yayasan Aksara Nusantara',
      contactName: 'Bapak Hendra',
      contactEmail: 'hendra@aksara.id',
      contactPhone: '081999888777',
      title: 'Beasiswa Duta Budaya 2026',
      summary: 'Dukungan pembinaan festival literasi pelajar tingkat SMA di 10 provinsi.',
    },
  });
  assert.equal(partnerSub.status, 201);
  const trackingCode = String(partnerSub.json?.trackingCode);
  const accessToken = String(partnerSub.json?.accessToken);

  const badLookup = await requestApi(`/api/public/partner/status?code=${trackingCode}&token=WRONGTOKEN`);
  assert.equal(badLookup.status, 404);

  const okLookup = await requestApi(`/api/public/partner/status?code=${trackingCode}&token=${accessToken}`);
  assert.equal(okLookup.status, 200);
  const propText = JSON.stringify(okLookup.json);
  assert.ok(!propText.includes('hendra@aksara.id'));
  assert.ok(!propText.includes('081999888777'));

  // 3. Portfolio consent guard
  const prtNoConsent = await requestApi('/api/v47/portfolios', {
    method: 'POST',
    cookie: dutaCookie,
    body: {
      title: 'Karya Tari Tradisional Privat',
      description: 'Dokumentasi karya tari tanpa izin tampil publik untuk arsip internal.',
      consentPublic: false,
    },
  });
  assert.equal(prtNoConsent.status, 201);
  const modReject = await requestApi(`/api/v47/portfolios/${prtNoConsent.json?.id}/moderate`, {
    method: 'PATCH',
    cookie: superCookie,
    body: { status: 'disetujui' },
  });
  assert.equal(modReject.status, 422);

  const prtWithConsent = await requestApi('/api/v47/portfolios', {
    method: 'POST',
    cookie: dutaCookie,
    body: {
      title: 'Antologi Cerita Rakyat Sunda',
      description: 'Kumpulan esai dan dokumentasi cerita rakyat daerah oleh pelajar.',
      consentPublic: true,
    },
  });
  assert.equal(prtWithConsent.status, 201);
  const modApprove = await requestApi(`/api/v47/portfolios/${prtWithConsent.json?.id}/moderate`, {
    method: 'PATCH',
    cookie: superCookie,
    body: { status: 'disetujui', isFeatured: true },
  });
  assert.equal(modApprove.status, 200);

  const pubPortfolios = await requestApi('/api/public/portfolios');
  assert.equal(pubPortfolios.status, 200);
  assert.ok((pubPortfolios.json?.portfolios as { title: string }[]).some((p) => p.title === 'Antologi Cerita Rakyat Sunda'));

  // 4. Ticket-to-FAQ PII Scrub
  const db = getDb();
  const ticketId = 'tkt-v47-test';
  db.prepare(
    `INSERT INTO support_tickets (id, ticket_number, user_id, user_name, user_role, page_path, category, priority, status, title, description, resolution_note, created_at, updated_at)
     VALUES (?, 'TKT-V47-01', 'usr-duta-jabar', 'Duta Jabar', 'duta', '/kendala', 'akses_login', 'normal', 'selesai', 'Cara reset OTP?', 'Email duta@contoh.id tidak terima OTP', 'Hubungi sekretariat@dpbi.or.id atau 081234567890 untuk verifikasi.', ?, ?)`
  ).run(ticketId, new Date().toISOString(), new Date().toISOString());

  const promo = await requestApi(`/api/v47/tickets/${ticketId}/promote-faq`, {
    method: 'POST',
    cookie: superCookie,
    body: { approveNow: true },
  });
  assert.equal(promo.status, 201);
  assert.equal(promo.json?.status, 'disetujui');

  const pubFaq = await requestApi('/api/public/faq');
  assert.equal(pubFaq.status, 200);
  const faqText = JSON.stringify(pubFaq.json);
  assert.ok(!faqText.includes('081234567890'));
  assert.ok(!faqText.includes('sekretariat@dpbi.or.id'));

  // 5. Analytics Impact & Snapshot Sealing
  const analytics = await requestApi('/api/v47/analytics/impact', { cookie: superCookie });
  assert.equal(analytics.status, 200);
  assert.ok(Array.isArray(analytics.json?.regionalBenchmarks));
  assert.equal((analytics.json?.regionalBenchmarks as unknown[]).length, 38);

  const snap = await requestApi('/api/v47/analytics/snapshots', {
    method: 'POST',
    cookie: superCookie,
    body: { periodType: 'bulanan', periodLabel: '2026-12' },
  });
  assert.equal(snap.status, 201);
  assert.equal(String(snap.json?.checksumSha256 || '').length, 64);

  const pubImpact = await requestApi('/api/public/impact-summary');
  assert.equal(pubImpact.status, 200);
  assert.equal(pubImpact.json?.approved, true);

  // 6. Super Admin direct TPA override vs Non-Super Admin self-approval block
  const wakilCookie = await loginAs('wakil@simulasi.dpbi.or.id');
  const tpaBySuper = await requestApi('/api/two-person-approvals', {
    method: 'POST',
    cookie: superCookie,
    body: {
      actionType: 'role_elevation',
      targetType: 'user',
      targetId: 'usr-duta-jateng',
      targetLabel: 'Sekar Arum Sari',
      payload: { role: 'duta' },
      reason: 'Verifikasi override langsung Super Admin v4.7.',
    },
  });
  assert.equal(tpaBySuper.status, 201);
  const tpaSuperId = String(tpaBySuper.json?.id);

  const shortNoteBlocked = await requestApi(`/api/two-person-approvals/${tpaSuperId}/decide`, {
    method: 'POST',
    cookie: superCookie,
    body: { decision: 'disetujui', decisionNote: 'ok' },
  });
  assert.equal(shortNoteBlocked.status, 422);

  const superDirectOk = await requestApi(`/api/two-person-approvals/${tpaSuperId}/decide`, {
    method: 'POST',
    cookie: superCookie,
    body: { decision: 'disetujui', decisionNote: 'Disahkan langsung oleh otoritas tertinggi Super Admin.' },
  });
  assert.equal(superDirectOk.status, 200);
  assert.equal(superDirectOk.json?.status, 'disetujui');

  const tpaByWakil = await requestApi('/api/two-person-approvals', {
    method: 'POST',
    cookie: wakilCookie,
    body: {
      actionType: 'role_elevation',
      targetType: 'user',
      targetId: 'usr-duta-jateng',
      targetLabel: 'Sekar Arum Sari',
      payload: { role: 'duta' },
      reason: 'Uji pembatasan Two-Person Approval untuk role non-Super Admin.',
    },
  });
  assert.equal(tpaByWakil.status, 201);
  const wakilSelfTry = await requestApi(`/api/two-person-approvals/${tpaByWakil.json?.id}/decide`, {
    method: 'POST',
    cookie: wakilCookie,
    body: { decision: 'disetujui', decisionNote: 'Mencoba menyetujui pengajuan diri sendiri.' },
  });
  assert.equal(wakilSelfTry.status, 403);
});
