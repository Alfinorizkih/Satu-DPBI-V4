import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import cookieParser from 'cookie-parser';

const TEMP_DATA_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'satu-dpbi-v48-test-'));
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
const { readAppVersion, requireNotInMaintenance, requireSafeOrigin } = await import('./security');

let server: http.Server;
let baseUrl = '';

function buildPngBuffer(): Buffer {
  // Minimal valid 1x1 PNG file
  return Buffer.from(
    '89504e470d0a1a0a0000000d4948445200000001000000010802000000907753de0000000c49444154789c63f80f00000101000518d4e20000000049454e44ae426082',
    'hex'
  );
}

async function requestApi(
  urlPath: string,
  options: { method?: string; cookie?: string; body?: unknown; formData?: FormData } = {}
): Promise<{
  status: number;
  json: Record<string, unknown> | null;
  text: string;
  setCookie: string | null;
  headers: Headers;
  buffer: ArrayBuffer;
}> {
  const headers: Record<string, string> = {};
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
  const buffer = await res.arrayBuffer();
  const text = Buffer.from(buffer).toString('utf8');
  let json: Record<string, unknown> | null = null;
  try {
    json = JSON.parse(text) as Record<string, unknown>;
  } catch {
    json = null;
  }
  const rawSetCookie = res.headers.get('set-cookie');
  const setCookie = rawSetCookie ? rawSetCookie.split(';')[0] : null;
  return { status: res.status, json, text, setCookie, headers: res.headers, buffer };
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

test('v4.12.0 version & CMS 7 new public keys are present on /api/public/overview', async () => {
  assert.equal(readAppVersion(), '4.12.0');
  const ov = await requestApi('/api/public/overview');
  assert.equal(ov.status, 200);
  const cms = (ov.json?.cms || {}) as Record<string, { title: string; body: string }>;
  for (const key of [
    'org_profile',
    'programs_intro',
    'activities_intro',
    'regions_intro',
    'legal_privacy',
    'legal_terms',
    'help_contact',
    'footer_copyright',
  ]) {
    assert.ok(cms[key]?.title && cms[key]?.body, `Missing seeded CMS key: ${key}`);
  }
});

test('Announcements pin, expiry filtering, and pagination work reliably', async () => {
  const superCookie = await loginAs('superadmin@simulasi.dpbi.or.id');
  const expiredRes = await requestApi('/api/announcements', {
    method: 'POST',
    cookie: superCookie,
    body: {
      title: 'Pengumuman Kedaluwarsa Uji',
      category: 'Resmi',
      body: 'Konten pengumuman yang sudah lewat masa tayang.',
      isPublic: true,
      status: 'terbit',
      expiresAt: '2020-01-01T00:00:00.000Z',
    },
  });
  assert.equal(expiredRes.status, 201);

  const pinnedRes = await requestApi('/api/announcements', {
    method: 'POST',
    cookie: superCookie,
    body: {
      title: 'Pengumuman Disematkan Utama',
      category: 'Resmi',
      body: 'Pengumuman prioritas utama yang disematkan di atas daftar.',
      isPublic: true,
      isPinned: true,
      status: 'terbit',
    },
  });
  assert.equal(pinnedRes.status, 201);

  const publicAnns = await requestApi('/api/public/announcements');
  assert.equal(publicAnns.status, 200);
  const list = (publicAnns.json?.announcements || []) as Array<{ id: string; title: string; isPinned?: boolean }>;
  assert.ok(!list.some((a) => a.title === 'Pengumuman Kedaluwarsa Uji'), 'Expired announcement leaked to public feed');
  assert.equal(list[0]?.title, 'Pengumuman Disematkan Utama');

  const paged = await requestApi('/api/announcements?page=1&limit=2', { cookie: superCookie });
  assert.equal(paged.status, 200);
  assert.equal((paged.json?.announcements as unknown[]).length, 2);
  assert.ok(Number(paged.json?.totalPages) >= 2);
});

test('Blog multi-stage approval workflow enforces Korwil province scope, anti-self-approval, and dual national sign-off', async () => {
  const dutaJabarCookie = await loginAs('duta.jabar@simulasi.dpbi.or.id');
  const korwilJabarCookie = await loginAs('korwil.jabar@simulasi.dpbi.or.id');
  const korwilBaliCookie = await loginAs('korwil.bali@simulasi.dpbi.or.id');
  const superCookie = await loginAs('superadmin@simulasi.dpbi.or.id');
  const seknasCookie = await loginAs('sekretariat@simulasi.dpbi.or.id');

  const createRes = await requestApi('/api/v47/blog', {
    method: 'POST',
    cookie: dutaJabarCookie,
    body: {
      title: 'Festival Aksara Sunda Pelajar Bandung Raya',
      category: 'Karya Duta',
      excerpt: 'Pelajar Jawa Barat menghidupkan kembali literasi aksara daerah di ruang publik.',
      bodyMarkdown: '## Semangat Literasi\n\nLebih dari 200 pelajar mengikuti kelas aksara Sunda dan penulisan esai budaya.',
      status: 'ditinjau',
      focusKeyword: 'festival aksara sunda',
      tags: ['Aksara', 'Jawa Barat'],
    },
  });
  assert.equal(createRes.status, 201, createRes.text);
  assert.equal(createRes.json?.approvalStage, 'menunggu_korwil');
  assert.equal(createRes.json?.status, 'ditinjau');
  const postId = String(createRes.json?.id);
  const slug = String(createRes.json?.slug);

  // Wrong-province Korwil blocked
  const wrongKorwil = await requestApi(`/api/v47/blog/${postId}/decide`, {
    method: 'POST',
    cookie: korwilBaliCookie,
    body: { decision: 'approve', note: 'Coba lintas wilayah' },
  });
  assert.equal(wrongKorwil.status, 403);

  // Anti-self-approval check (duta author cannot approve own article; non-approver role gets 403 too)
  const selfApprove = await requestApi(`/api/v47/blog/${postId}/decide`, {
    method: 'POST',
    cookie: dutaJabarCookie,
    body: { decision: 'approve' },
  });
  assert.equal(selfApprove.status, 403);

  // Korwil Jabar approves Stage 1 -> moves to menunggu_nasional
  const stage1 = await requestApi(`/api/v47/blog/${postId}/decide`, {
    method: 'POST',
    cookie: korwilJabarCookie,
    body: { decision: 'approve', note: 'Terverifikasi oleh Korwil Jabar.' },
  });
  assert.equal(stage1.status, 200);
  assert.equal(stage1.json?.approvalStage, 'menunggu_nasional');
  assert.equal(stage1.json?.status, 'ditinjau');

  // Super Admin signs off Stage 2a -> still waiting for Sekretariat Nasional
  const stage2a = await requestApi(`/api/v47/blog/${postId}/decide`, {
    method: 'POST',
    cookie: superCookie,
    body: { decision: 'approve', note: 'Disetujui Super Admin.' },
  });
  assert.equal(stage2a.status, 200);
  assert.equal(stage2a.json?.status, 'ditinjau');
  assert.equal(stage2a.json?.superAdminApproved, true);
  assert.equal(stage2a.json?.sekretariatApproved, false);

  // Seknas signs off Stage 2b -> published!
  const stage2b = await requestApi(`/api/v47/blog/${postId}/decide`, {
    method: 'POST',
    cookie: seknasCookie,
    body: { decision: 'approve', note: 'Pengesahan akhir Sekretariat Nasional.' },
  });
  assert.equal(stage2b.status, 200);
  assert.equal(stage2b.json?.status, 'diterbitkan');
  assert.equal(stage2b.json?.approvalStage, 'selesai');

  // Slug update creates redirect record
  const renameRes = await requestApi(`/api/v47/blog/${postId}`, {
    method: 'PATCH',
    cookie: superCookie,
    body: { slug: `${slug}-edisi-revisi` },
  });
  assert.equal(renameRes.status, 200);

  const oldSlugFetch = await requestApi(`/api/public/blog/${encodeURIComponent(slug)}`);
  assert.equal(oldSlugFetch.status, 200);
  assert.equal(oldSlugFetch.json?.redirectToSlug, `${slug}-edisi-revisi`);
});

test('Dynamic Form Builder supports Korwil approval, nested custom URL slug, file upload, submission, duplicate, and XLSX export', async () => {
  const korwilCookie = await loginAs('korwil.jabar@simulasi.dpbi.or.id');
  const seknasCookie = await loginAs('sekretariat@simulasi.dpbi.or.id');

  const nestedSlug = 'jawa-barat/pendaftaran/pasanggiri-2026';
  const createForm = await requestApi('/api/v47/forms', {
    method: 'POST',
    cookie: korwilCookie,
    body: {
      title: 'Pendaftaran Pasanggiri Pelajar Jabar 2026',
      slug: nestedSlug,
      category: 'pendaftaran',
      description: 'Formulir pendataan delegasi pelajar Jawa Barat.',
      fields: [
        { key: 'nama_lengkap', label: 'Nama Lengkap', type: 'text', required: true },
        { key: 'email_peserta', label: 'Email Aktif', type: 'email', required: true },
        { key: 'minat', label: 'Minat Program', type: 'checkbox_group', required: true, options: ['Literasi', 'Tari Tradisional'] },
        { key: 'lampiran', label: 'Kartu Pelajar', type: 'file', required: true },
      ],
      confirmationMessage: 'Terima kasih, berkas Pasanggiri Jabar Anda telah kami terima.',
    },
  });
  assert.equal(createForm.status, 201, createForm.text);
  assert.equal(createForm.json?.approvalStatus, 'menunggu_nasional');
  assert.equal(createForm.json?.slug, nestedSlug);
  const formId = String(createForm.json?.id);

  // Not yet publicly accessible before National approval
  const preApprove = await requestApi(`/api/public/forms/by-slug?slug=${encodeURIComponent(nestedSlug)}`);
  assert.equal(preApprove.status, 404);

  // National approval activates the form
  const approveRes = await requestApi(`/api/v47/forms/${formId}/approve`, {
    method: 'POST',
    cookie: seknasCookie,
    body: { decision: 'approve', note: 'Siap dibuka untuk publik Jabar.' },
  });
  assert.equal(approveRes.status, 200);
  assert.equal(approveRes.json?.status, 'aktif');

  const pubFetch = await requestApi(`/api/public/forms/by-slug?slug=${encodeURIComponent(nestedSlug)}`);
  assert.equal(pubFetch.status, 200, pubFetch.text);
  assert.equal((pubFetch.json?.form as Record<string, unknown>)?.slug, nestedSlug);

  // Public file upload via /by-slug/upload
  const fd = new FormData();
  fd.append('file', new Blob([new Uint8Array(buildPngBuffer())], { type: 'image/png' }), 'kartu.png');
  const upRes = await requestApi(`/api/public/forms/by-slug/upload?slug=${encodeURIComponent(nestedSlug)}`, {
    method: 'POST',
    formData: fd,
  });
  assert.equal(upRes.status, 201, upRes.text);
  const fileId = String(upRes.json?.fileId);

  // Submit form via /by-slug/submit
  const submitRes = await requestApi(`/api/public/forms/by-slug/submit?slug=${encodeURIComponent(nestedSlug)}`, {
    method: 'POST',
    body: {
      applicantName: 'Nadia Putri',
      applicantEmail: 'nadia@example.id',
      privacyConsent: true,
      answers: {
        nama_lengkap: 'Nadia Putri',
        email_peserta: 'nadia@example.id',
        minat: ['Literasi', 'Tari Tradisional'],
        lampiran: fileId,
      },
    },
  });
  assert.equal(submitRes.status, 201, submitRes.text);

  // Duplicate form
  const dupRes = await requestApi(`/api/v47/forms/${formId}/duplicate`, {
    method: 'POST',
    cookie: seknasCookie,
  });
  assert.equal(dupRes.status, 201, dupRes.text);

  // Export XLSX
  const xlsxRes = await requestApi(`/api/v47/forms/${formId}/export-xlsx`, { cookie: seknasCookie });
  assert.equal(xlsxRes.status, 200);
  assert.ok(xlsxRes.headers.get('content-type')?.includes('spreadsheetml'));
  assert.ok(xlsxRes.buffer.byteLength > 200);
});

test('Galeri Nusantara media upload, bulk moderation, and public album filter succeed', async () => {
  const superCookie = await loginAs('superadmin@simulasi.dpbi.or.id');
  const fd = new FormData();
  fd.append('file', new Blob([new Uint8Array(buildPngBuffer())], { type: 'image/png' }), 'galeri.png');
  const uploadMedia = await requestApi('/api/v47/media/upload', { method: 'POST', cookie: superCookie, formData: fd });
  assert.equal(uploadMedia.status, 201, uploadMedia.text);
  const imageUrl = String(uploadMedia.json?.url);

  const g1 = await requestApi('/api/v47/gallery', {
    method: 'POST',
    cookie: superCookie,
    body: {
      title: 'Pameran Kain Tenun Nusantara',
      albumName: 'Pekan Budaya 2026',
      mediaType: 'image',
      imageUrl,
      caption: 'Dokumentasi tenun ikat pelajar NTT.',
      photoCredit: 'Humas DPBI NTT',
      provinceCode: '53',
      moderationStatus: 'menunggu',
    },
  });
  assert.equal(g1.status, 201, g1.text);
  const gid = String(g1.json?.id);

  // Bulk approve
  const bulk = await requestApi('/api/v47/gallery/bulk', {
    method: 'POST',
    cookie: superCookie,
    body: { ids: [gid], action: 'approve', note: 'Lolos kurasi editorial' },
  });
  assert.equal(bulk.status, 200);

  const pubGal = await requestApi('/api/public/gallery');
  assert.equal(pubGal.status, 200);
  const items = (pubGal.json?.items || pubGal.json?.gallery || []) as Array<{ id: string; album_name: string }>;
  assert.ok(items.some((x) => x.id === gid && x.album_name === 'Pekan Budaya 2026'));

  // Public file stream succeeds for image
  const imgFetch = await requestApi(imageUrl);
  assert.equal(imgFetch.status, 200);
});

test('Partner Portal supports file upload, validity/expiry reminder, MoU, and 2-way chat', async () => {
  const superCookie = await loginAs('superadmin@simulasi.dpbi.or.id');

  const upFd = new FormData();
  upFd.append('file', new Blob([new Uint8Array(buildPngBuffer())], { type: 'image/png' }), 'proposal-mitra.png');
  const pubUp = await requestApi('/api/public/partner/upload', { method: 'POST', formData: upFd });
  assert.equal(pubUp.status, 201, pubUp.text);

  const submit = await requestApi('/api/public/partner/submit', {
    method: 'POST',
    body: {
      orgName: 'Yayasan Aksara Nusantara',
      contactName: 'Raka Pratama',
      contactEmail: 'raka@aksara.or.id',
      partnershipType: 'Kolaborasi Program',
      title: 'Pelatihan Literasi Daerah 10 Provinsi',
      summary: 'Dukungan pelatihan modul literasi pelajar selama 6 bulan penuh.',
      attachmentFileId: pubUp.json?.fileId,
      attachmentFileName: pubUp.json?.originalName,
    },
  });
  assert.equal(submit.status, 201, submit.text);
  const refCode = String(submit.json?.trackingCode);
  const trackingToken = String(submit.json?.accessToken);

  // Find partner ID via admin list
  const partnersList = await requestApi('/api/v47/partners', { cookie: superCookie });
  assert.equal(partnersList.status, 200);
  const partner = (partnersList.json?.partners as Array<{ id: string; trackingCode: string }>).find(
    (p) => p.trackingCode === refCode
  );
  assert.ok(partner);

  // Set validity dates and trigger expiry reminder
  const patchPartner = await requestApi(`/api/v47/partners/${partner!.id}`, {
    method: 'PATCH',
    cookie: superCookie,
    body: {
      status: 'disetujui',
      partnerStatus: 'aktif',
      validFrom: '2026-01-01',
      validUntil: '2026-12-31',
      decisionNote: 'Disetujui dengan MoU aktif.',
    },
  });
  assert.equal(patchPartner.status, 200);

  const remind = await requestApi(`/api/v47/partners/${partner!.id}/remind-expiry`, {
    method: 'POST',
    cookie: superCookie,
  });
  assert.equal(remind.status, 200);

  // Partner 2-way chat from public portal
  const chat = await requestApi('/api/public/partner/message', {
    method: 'POST',
    body: { trackingCode: refCode, accessToken: trackingToken, message: 'Siap menandatangani MoU minggu ini.' },
  });
  assert.equal(chat.status, 201, chat.text);

  const statusRes = await requestApi(
    `/api/public/partner/status?code=${encodeURIComponent(refCode)}&token=${encodeURIComponent(trackingToken)}`
  );
  assert.equal(statusRes.status, 200);
  const prop = statusRes.json?.proposal as Record<string, unknown>;
  assert.equal(prop?.validUntil, '2026-12-31');
  const msgs = (prop?.messages || []) as Array<{ message: string }>;
  assert.ok(msgs.some((m) => m.message.includes('MoU minggu ini')));
});

test('Duta Portfolio endpoints are cleanly decommissioned (404) per addendum', async () => {
  const dutaCookie = await loginAs('duta.jabar@simulasi.dpbi.or.id');
  const pubList = await requestApi('/api/public/portfolios');
  assert.equal(pubList.status, 404);
  const privList = await requestApi('/api/v47/portfolios', { cookie: dutaCookie });
  assert.equal(privList.status, 404);
  const retRes = await requestApi('/api/v47/alumni/retention', { cookie: dutaCookie });
  assert.equal(retRes.status, 200);
});

test('Global search returns v4.8.0 community entities cleanly', async () => {
  const superCookie = await loginAs('superadmin@simulasi.dpbi.or.id');
  const res = await requestApi('/api/search?q=Pasanggiri', { cookie: superCookie });
  assert.equal(res.status, 200);
  const results = (res.json?.results || []) as Array<{ type: string; title: string; path: string }>;
  assert.ok(results.some((r) => r.title.includes('Pasanggiri')));
});
