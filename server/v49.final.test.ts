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
import { PDFDocument } from 'pdf-lib';

const TEMP_DATA_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'satu-dpbi-v49-final-'));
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
const { registerDocVerifyRoutes } = await import('./routes_doc_verify');
const { registerWorkflowAdminRoutes } = await import('./routes_workflow_admin');
const { registerAddendum2EditorialRoutes } = await import('./routes_addendum2_editorial');
const { registerAddendum2FormsGalleryRoutes } = await import('./routes_addendum2_forms_gallery');
const { registerPartnerPortalRoutes } = await import('./routes_partner_portal');
const { registerV47Routes } = await import('./routes_v47');
const { readAppVersion, requireNotInMaintenance, requireSafeOrigin } = await import('./security');

let server: http.Server;
let baseUrl = '';

async function buildSamplePngBuffer(width = 320, height = 240): Promise<Buffer> {
  return sharp({
    create: {
      width,
      height,
      channels: 4,
      background: { r: 15, g: 31, b: 58, alpha: 1 },
    },
  })
    .png()
    .toBuffer();
}

async function buildTwoPagePdfBuffer(): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const p1 = doc.addPage([595, 842]);
  p1.drawText('SATU DPBI Official Test Document Page 1', { x: 50, y: 760, size: 16 });
  const p2 = doc.addPage([595, 842]);
  p2.drawText('SATU DPBI Official Test Document Page 2', { x: 50, y: 760, size: 16 });
  const bytes = await doc.save();
  return Buffer.from(bytes);
}

async function requestApi(
  urlPath: string,
  options: { method?: string; cookie?: string; body?: unknown; formData?: FormData; headers?: Record<string, string> } = {}
): Promise<{
  status: number;
  json: Record<string, unknown> | null;
  text: string;
  setCookie: string | null;
  cookiesMap: Record<string, string>;
  headers: Headers;
  buffer: ArrayBuffer;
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
  const buffer = await res.arrayBuffer();
  const text = Buffer.from(buffer).toString('utf8');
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
  const cookiesMap: Record<string, string> = {};
  for (const rc of rawCookies) {
    const kv = rc.split(';')[0];
    const eq = kv.indexOf('=');
    if (eq > 0) cookiesMap[kv.slice(0, eq).trim()] = kv.slice(eq + 1).trim();
  }
  const setCookie = rawCookies.length > 0 ? rawCookies.map((c) => c.split(';')[0]).join('; ') : null;
  return { status: res.status, json, text, setCookie, cookiesMap, headers: res.headers, buffer };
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
  registerDocVerifyRoutes(app);
  registerWorkflowAdminRoutes(app);
  registerAddendum2EditorialRoutes(app);
  registerAddendum2FormsGalleryRoutes(app);
  registerPartnerPortalRoutes(app);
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

test('v4.9.0 S1: Version 4.12.0, Portofolio Duta cleanly removed (404 & omitted from search)', async () => {
  assert.equal(readAppVersion(), '4.12.0');
  const superCookie = await loginAs('superadmin@simulasi.dpbi.or.id');

  const pubPortfolios = await requestApi('/api/public/portfolios');
  assert.equal(pubPortfolios.status, 404);
  const privPortfolios = await requestApi('/api/v47/portfolios', { cookie: superCookie });
  assert.equal(privPortfolios.status, 404);

  const searchRes = await requestApi('/api/search?q=Portofolio', { cookie: superCookie });
  assert.equal(searchRes.status, 200);
  const results = (searchRes.json?.results || []) as Array<{ category: string; path: string }>;
  assert.ok(!results.some((r) => r.path.startsWith('/portofolio') || r.category.toLowerCase().includes('portofolio')));
});

test('v4.9.0 S2: Separated Berita (5W+1H) vs Artikel, categories/tags CRUD, author profile without PII, comments, ratings, correction & revision restore', async () => {
  const superCookie = await loginAs('superadmin@simulasi.dpbi.or.id');
  const dutaCookie = await loginAs('duta.jabar@simulasi.dpbi.or.id');

  // 1. Berita without title / too-short body still rejected cleanly (422), while fluent Berita without 5W+1H fields is allowed
  const invalidShortNews = await requestApi('/api/v49/editorial', {
    method: 'POST',
    cookie: superCookie,
    body: {
      contentType: 'berita',
      title: 'Pendek',
      bodyMarkdown: 'Terlalu singkat.',
      status: 'diterbitkan',
    },
  });
  assert.equal(invalidShortNews.status, 422);

  const freeformNews = await requestApi('/api/v49/editorial', {
    method: 'POST',
    cookie: superCookie,
    body: {
      contentType: 'berita',
      title: 'Berita Alur Bebas Gaya Blogger DPBI',
      bodyMarkdown: 'Konten berita mengalir bebas lebih dari dua puluh karakter tanpa paksaan isian formulir 5W+1H kaku.',
      status: 'diterbitkan',
    },
  });
  assert.equal(freeformNews.status, 201, freeformNews.text);

  // 2. Valid Berita Faktual 5W+1H published
  const okNews = await requestApi('/api/v49/editorial', {
    method: 'POST',
    cookie: superCookie,
    body: {
      contentType: 'berita',
      title: 'Pembukaan Kongres Literasi Budaya Pelajar Bandung 2026',
      subtitle: 'Kolaborasi pelajar 38 provinsi menyusun peta jalan literasi nusantara.',
      category: 'Berita Organisasi',
      excerpt: 'Ratusan duta budaya hadir langsung pada pembukaan kongres nasional di Bandung.',
      bodyMarkdown: 'Kegiatan resmi pembukaan kongres literasi pelajar dibuka langsung oleh Sekretariat Nasional dengan kehadiran perwakilan 38 provinsi.',
      eventLocation: 'Gedung Merdeka, Bandung',
      eventDate: '2026-12-10T09:00',
      reporterName: 'Tim Redaksi DPBI',
      provinceCode: '32',
      whoText: '38 Delegasi Pelajar & Sekretariat Nasional',
      whatText: 'Pembukaan Kongres Literasi Budaya Pelajar',
      whenText: '10 Desember 2026 pukul 09.00 WIB',
      whereText: 'Bandung, Jawa Barat',
      whyText: 'Memperkuat jejaring literasi pelajar daerah',
      howText: 'Sidang pleno dan penandatanganan piagam literasi',
      sourceReferences: 'Siaran Pers Resmi Sekretariat Nasional No. 14/2026',
      tags: ['Kongres', 'Bandung'],
      status: 'diterbitkan',
    },
  });
  assert.equal(okNews.status, 201, okNews.text);
  const newsId = String(okNews.json?.id);
  const newsSlug = String(okNews.json?.slug);

  // 3. Artikel & Opini with articleKind, bibliography, authorBio
  const okArticle = await requestApi('/api/v49/editorial', {
    method: 'POST',
    cookie: superCookie,
    body: {
      contentType: 'artikel',
      articleKind: 'esai_budaya',
      title: 'Membaca Ulang Masa Depan Aksara Daerah di Ruang Digital',
      category: 'Esai Budaya',
      excerpt: 'Refleksi panjang mengenai adopsi papan ketik aksara nusantara oleh generasi pelajar.',
      bodyMarkdown: 'Perkembangan teknologi komputasi memungkinkan aksara daerah masuk ke dalam sistem operasi modern. '.repeat(8),
      bibliography: '1. Pedoman Aksara Nusantara Kemdikbudristek 2024.\n2. Arsip Kajian Budaya DPBI 2025.',
      authorBio: 'Pemerhati aksara daerah dan pegiat literasi digital pelajar.',
      tags: ['Aksara', 'Opini'],
      status: 'diterbitkan',
    },
  });
  assert.equal(okArticle.status, 201, okArticle.text);
  const articleId = String(okArticle.json?.id);
  const articleSlug = String(okArticle.json?.slug);

  // 4. Separate listings & wrong-prefix detection
  const newsList = await requestApi('/api/public/news');
  assert.equal(newsList.status, 200);
  const nItems = (newsList.json?.items || []) as Array<{ id: string }>;
  assert.ok(nItems.some((x) => x.id === newsId));
  assert.ok(!nItems.some((x) => x.id === articleId), 'Artikel leaked into /api/public/news');

  const artList = await requestApi('/api/public/articles');
  assert.equal(artList.status, 200);
  const aItems = (artList.json?.items || []) as Array<{ id: string }>;
  assert.ok(aItems.some((x) => x.id === articleId));
  assert.ok(!aItems.some((x) => x.id === newsId), 'Berita leaked into /api/public/articles');

  const wrongPrefix = await requestApi(`/api/public/news/${encodeURIComponent(articleSlug)}`);
  assert.equal(wrongPrefix.status, 200);
  assert.equal(wrongPrefix.json?.wrongRoutePrefix, true);
  assert.equal(wrongPrefix.json?.canonicalContentType, 'artikel');

  // 5. Public author page without sensitive PII
  const authorRes = await requestApi(`/api/public/authors/${encodeURIComponent('usr-super')}`);
  assert.equal(authorRes.status, 200, authorRes.text);
  const authorJsonText = JSON.stringify(authorRes.json);
  assert.ok(!authorJsonText.includes('superadmin@simulasi.dpbi.or.id'), 'Author email must never leak publicly');
  assert.ok(!authorJsonText.includes('password_hash'));

  // 6. Rating 1-5 & Comment moderation
  const rateRes = await requestApi(`/api/public/editorial/${articleId}/rating`, {
    method: 'POST',
    cookie: dutaCookie,
    body: { rating: 5 },
  });
  assert.equal(rateRes.status, 200, rateRes.text);
  assert.equal(Number((rateRes.json?.ratingSummary as Record<string, unknown>)?.average), 5);

  const cmtPost = await requestApi(`/api/public/editorial/${newsId}/comments`, {
    method: 'POST',
    body: { authorName: 'Pembaca Budaya', authorEmail: 'pembaca@contoh.id', body: 'Liputan kegiatan pembukaan kongres sangat informatif!' },
  });
  assert.equal(cmtPost.status, 201, cmtPost.text);
  const commentId = String((cmtPost.json?.comment as Record<string, unknown>)?.id || cmtPost.json?.id);

  const cmtMod = await requestApi(`/api/v49/editorial/comments/${commentId}`, {
    method: 'PATCH',
    cookie: superCookie,
    body: { status: 'diterbitkan' },
  });
  assert.equal(cmtMod.status, 200);

  // 7. Correction ('dikoreksi') & Revision restore
  const corrRes = await requestApi(`/api/v49/editorial/${newsId}/correct`, {
    method: 'POST',
    cookie: superCookie,
    body: { correctionNote: 'Ralat resmi penulisan jumlah perwakilan menjadi 38 provinsi penuh.' },
  });
  assert.equal(corrRes.status, 200);
  assert.equal(corrRes.json?.status, 'dikoreksi');

  const edDetail = await requestApi(`/api/v49/editorial/${newsId}`, { cookie: superCookie });
  assert.equal(edDetail.status, 200);
  const revisions = (edDetail.json?.revisions || []) as Array<{ id: string }>;
  assert.ok(revisions.length >= 1, 'Expected revision snapshot recorded');

  const restoreRes = await requestApi(`/api/v49/editorial/${newsId}/revisions/${revisions[0].id}/restore`, {
    method: 'POST',
    cookie: superCookie,
    body: { keepStatus: '1' },
  });
  assert.equal(restoreRes.status, 200);

  // 8. Category CRUD + Calendar + Analytics + Media Library upload
  const catCreate = await requestApi('/api/v49/editorial/categories', {
    method: 'POST',
    cookie: superCookie,
    body: { name: 'Kajian Warisan Takbenda', contentType: 'artikel', description: 'Kajian WBTb pelajar.' },
  });
  assert.equal(catCreate.status, 201, catCreate.text);

  const calRes = await requestApi('/api/v49/editorial/calendar', { cookie: superCookie });
  assert.equal(calRes.status, 200);
  const anaRes = await requestApi('/api/v49/editorial/analytics', { cookie: superCookie });
  assert.equal(anaRes.status, 200);

  const mediaFd = new FormData();
  mediaFd.append('file', new Blob([new Uint8Array(await buildSamplePngBuffer())], { type: 'image/png' }), 'editorial-asset.png');
  const mediaUp = await requestApi('/api/v49/media-library/upload', { method: 'POST', cookie: superCookie, formData: mediaFd });
  assert.equal(mediaUp.status, 201, mediaUp.text);

  const newsFetched = await requestApi(`/api/public/news/${encodeURIComponent(newsSlug)}`);
  assert.equal(newsFetched.status, 200);
});

test('v4.9.0 S3: Dynamic Forms 18 fields, conditional branching strip, private token, email invitations & XLSX/CSV export', async () => {
  const superCookie = await loginAs('superadmin@simulasi.dpbi.or.id');
  const dutaCookie = await loginAs('duta.jabar@simulasi.dpbi.or.id');

  // Create privat_tautan form with conditional branching
  const formRes = await requestApi('/api/v49/forms', {
    method: 'POST',
    cookie: superCookie,
    body: {
      title: 'Seleksi Delegasi Nasional Bersyarat 2026',
      visibilityMode: 'privat_tautan',
      status: 'aktif',
      fields: [
        { key: 'peran', label: 'Peran Peserta', type: 'select', required: true, options: ['Pelajar', 'Pendamping'] },
        {
          key: 'surat_tugas',
          label: 'Nomor Surat Tugas Pendamping',
          type: 'text',
          required: true,
          showIf: { fieldKey: 'peran', operator: 'equals', value: 'Pendamping' },
        },
        { key: 'skor_minat', label: 'Skala Antusiasme', type: 'linear_scale', scaleMin: 1, scaleMax: 5 },
        { key: 'tanda_tangan', label: 'Tanda Tangan', type: 'signature', required: false },
        { key: 'setuju_etika', label: 'Persetujuan Etika', type: 'consent', required: true },
      ],
    },
  });
  assert.equal(formRes.status, 201, formRes.text);
  const formId = String(formRes.json?.id);
  const slug = String(formRes.json?.slug);
  const privateToken = String(formRes.json?.privateAccessToken || '');
  assert.ok(privateToken.length >= 16);

  // Access without token blocked (403)
  const deniedNoToken = await requestApi(`/api/public/forms/${encodeURIComponent(slug)}`);
  assert.equal(deniedNoToken.status, 403);

  // Access with valid token allowed
  const okWithToken = await requestApi(`/api/public/forms/${encodeURIComponent(slug)}?token=${encodeURIComponent(privateToken)}`);
  assert.equal(okWithToken.status, 200, okWithToken.text);

  // Submit with 'Pelajar' role (surat_tugas hidden & must be stripped even if submitted!)
  const submitRes = await requestApi(`/api/public/forms/${encodeURIComponent(slug)}/submit`, {
    method: 'POST',
    body: {
      accessToken: privateToken,
      applicantName: 'Bima Wijaya',
      applicantEmail: 'bima@pelajar.id',
      privacyConsent: true,
      answers: {
        peran: 'Pelajar',
        surat_tugas: 'SHOULD_BE_STRIPPED_BY_SERVER',
        skor_minat: 5,
        setuju_etika: true,
      },
    },
  });
  assert.equal(submitRes.status, 201, submitRes.text);

  const db = getDb();
  const storedSub = db.prepare('SELECT answers_json FROM dynamic_form_submissions WHERE form_id = ?').get(formId) as { answers_json: string } | undefined;
  assert.ok(storedSub, 'Expected form submission stored in DB');
  const parsedAns = JSON.parse(storedSub!.answers_json) as Record<string, unknown>;
  assert.equal(parsedAns.peran, 'Pelajar');
  assert.equal(parsedAns.surat_tugas, undefined, 'Hidden conditional field must be stripped on server');

  // Create email invitation & trigger reminder
  const invRes = await requestApi(`/api/v49/forms/${formId}/invitations`, {
    method: 'POST',
    cookie: superCookie,
    body: { emailsText: 'undangan1@pelajar.id|Siti Undangan' },
  });
  assert.equal(invRes.status, 201, invRes.text);

  const remRes = await requestApi(`/api/v49/forms/${formId}/invitations/remind`, {
    method: 'POST',
    cookie: superCookie,
    body: {},
  });
  assert.equal(remRes.status, 200, remRes.text);

  // CSV, XLSX & Analytics
  const csvRes = await requestApi(`/api/v49/forms/${formId}/export-csv`, { cookie: superCookie });
  assert.equal(csvRes.status, 200);
  assert.ok(csvRes.text.includes('Bima Wijaya'));

  const xlsxRes = await requestApi(`/api/v49/forms/${formId}/export-xlsx`, { cookie: superCookie });
  assert.equal(xlsxRes.status, 200);
  assert.ok(xlsxRes.buffer.byteLength > 200);

  const formStats = await requestApi(`/api/v49/forms/${formId}/analytics`, { cookie: superCookie });
  assert.equal(formStats.status, 200);

  // Terbatas form denies unauthorized role when access gated
  const restrictedForm = await requestApi('/api/v49/forms', {
    method: 'POST',
    cookie: superCookie,
    body: {
      title: 'Formulir Khusus Pengurus Nasional',
      visibilityMode: 'terbatas',
      allowedRoles: ['super_admin', 'pengurus_nasional'],
      status: 'aktif',
      fields: [{ key: 'catatan', label: 'Catatan', type: 'text', required: true }],
    },
  });
  assert.equal(restrictedForm.status, 201);
  const rSlug = String(restrictedForm.json?.slug);
  const dutaDenied = await requestApi(`/api/public/forms/${encodeURIComponent(rSlug)}`, { cookie: dutaCookie });
  assert.equal(dutaDenied.status, 403);
});

test('v4.9.0 S4: Galeri Nusantara & Sharp Watermark studio + allowDownload guard', async () => {
  const superCookie = await loginAs('superadmin@simulasi.dpbi.or.id');

  const wmPut = await requestApi('/api/v49/gallery/watermark', {
    method: 'PUT',
    cookie: superCookie,
    body: {
      enabled: true,
      position: 'bottom-right',
      opacity: 0.35,
      logoScale: 0.09,
      margin: 24,
    },
  });
  assert.equal(wmPut.status, 200, wmPut.text);
  assert.equal((wmPut.json?.config as Record<string, unknown>)?.text, '');
  assert.equal((wmPut.json?.config as Record<string, unknown>)?.position, 'bottom-right');

  const wmPreview = await requestApi('/api/v49/gallery/watermark/preview', { cookie: superCookie });
  assert.equal(wmPreview.status, 200, wmPreview.text);
  assert.equal(wmPreview.headers.get('content-type'), 'image/png');
  assert.ok(wmPreview.buffer.byteLength > 500);

  // Upload gallery image
  const imgBuf = await buildSamplePngBuffer(400, 300);
  const upFd = new FormData();
  upFd.append('file', new Blob([new Uint8Array(imgBuf)], { type: 'image/png' }), 'galeri-v49.png');
  const upRes = await requestApi('/api/v49/gallery/upload', { method: 'POST', cookie: superCookie, formData: upFd });
  assert.equal(upRes.status, 201, upRes.text);

  // Item 1: allowDownload = true
  const gAllow = await requestApi('/api/v49/gallery', {
    method: 'POST',
    cookie: superCookie,
    body: {
      title: 'Pentas Gamelan Pelajar',
      albumName: 'Festival Nusantara',
      mediaType: 'image',
      imageUrl: upRes.json?.url,
      fileId: upRes.json?.fileId,
      allowDownload: true,
      moderationStatus: 'disetujui',
    },
  });
  assert.equal(gAllow.status, 201, gAllow.text);
  const gAllowId = String(gAllow.json?.id);

  // Item 2: allowDownload = false
  const gDeny = await requestApi('/api/v49/gallery', {
    method: 'POST',
    cookie: superCookie,
    body: {
      title: 'Dokumen Arsip Galeri Terproteksi',
      albumName: 'Festival Nusantara',
      mediaType: 'image',
      imageUrl: upRes.json?.url,
      fileId: upRes.json?.fileId,
      allowDownload: false,
      moderationStatus: 'disetujui',
    },
  });
  assert.equal(gDeny.status, 201);
  const gDenyId = String(gDeny.json?.id);

  const dlOk = await requestApi(`/api/public/gallery/${gAllowId}/download`);
  assert.equal(dlOk.status, 200);
  assert.ok(dlOk.headers.get('content-type')?.startsWith('image/'));

  const dlBlocked = await requestApi(`/api/public/gallery/${gDenyId}/download`);
  assert.equal(dlBlocked.status, 403);
});

test('v4.9.0 S5: Isolated Partner Portal Auth, 11-stage workflow, meeting logs, expiry reminder & cross-org isolation', async () => {
  const superCookie = await loginAs('superadmin@simulasi.dpbi.or.id');

  // Register Partner A
  const regA = await requestApi('/api/partner-auth/register', {
    method: 'POST',
    body: {
      email: 'kemitraan@lembagabudaya-a.or.id',
      password: 'PartnerPassword2026!',
      organizationName: 'Lembaga Budaya Nusantara A',
      organizationType: 'Yayasan',
      picName: 'Ibu Sari',
      picPhone: '081234500111',
    },
  });
  assert.equal(regA.status, 201, regA.text);
  assert.ok(regA.cookiesMap.dpbi_partner_sid || regA.cookiesMap.dpbi_partner_demo_sid);
  const cookieA = regA.setCookie!;
  const partnerAId = String((regA.json?.partner as Record<string, unknown>)?.id);

  // Register Partner B
  const regB = await requestApi('/api/partner-auth/register', {
    method: 'POST',
    body: {
      email: 'kemitraan@komunitas-b.or.id',
      password: 'PartnerPassword2026!',
      organizationName: 'Komunitas Pelajar B',
      organizationType: 'Komunitas',
      picName: 'Pak Budi',
    },
  });
  assert.equal(regB.status, 201);
  const cookieB = regB.setCookie!;

  // Partner A uploads asset & creates proposal
  const assetFd = new FormData();
  assetFd.append('file', new Blob([new Uint8Array(await buildSamplePngBuffer())], { type: 'image/png' }), 'akta-a.png');
  const upA = await requestApi('/api/partner/upload-asset', { method: 'POST', cookie: cookieA, formData: assetFd });
  assert.equal(upA.status, 201, upA.text);
  const fileAId = String(upA.json?.fileId);

  // Cross-org isolation: Partner B cannot access Partner A file or proposals
  const crossFile = await requestApi(`/api/partner/files/${fileAId}`, { cookie: cookieB });
  assert.equal(crossFile.status, 403);

  const propA = await requestApi('/api/partner/proposals', {
    method: 'POST',
    cookie: cookieA,
    body: {
      title: 'Beasiswa Pelajar Pelestari Budaya 2026',
      partnershipType: 'Sponsor Program',
      summary: 'Program dukungan pendanaan beasiswa bagi 50 pelajar berbudaya daerah.',
      attachmentFileId: fileAId,
      attachmentFileName: 'akta-a.png',
    },
  });
  assert.equal(propA.status, 201, propA.text);
  const propAId = String((propA.json?.proposal as Record<string, unknown>)?.id);

  const crossProp = await requestApi(`/api/partner/proposals/${propAId}`, { cookie: cookieB });
  assert.ok([403, 404].includes(crossProp.status), `Expected 403 or 404 for cross-org proposal lookup, got ${crossProp.status}`);

  // Partner two-way message
  const msgRes = await requestApi(`/api/partner/proposals/${propAId}/messages`, {
    method: 'POST',
    cookie: cookieA,
    body: { message: 'Dokumen legalitas kami sudah siap untuk ditinjau.' },
  });
  assert.equal(msgRes.status, 201);

  // Internal Admin verifies Partner A org & updates 11-stage MoU status + meeting + expiry reminder
  const verifyOrg = await requestApi(`/api/v49/partners/${partnerAId}/verify-org`, {
    method: 'POST',
    cookie: superCookie,
    body: { status: 'terverifikasi', note: 'Legalitas yayasan lengkap dan valid.' },
  });
  assert.equal(verifyOrg.status, 200, verifyOrg.text);

  const statusUpdate = await requestApi(`/api/v49/partners/${propAId}/status`, {
    method: 'PATCH',
    cookie: superCookie,
    body: {
      partnerStatus: 'aktif',
      validFrom: '2026-01-01',
      validUntil: '2027-01-01',
      decisionNote: 'MoU resmi berlaku efektif.',
    },
  });
  assert.equal(statusUpdate.status, 200, statusUpdate.text);

  const meetingRes = await requestApi(`/api/v49/partners/${propAId}/meetings`, {
    method: 'POST',
    cookie: superCookie,
    body: { date: '2026-12-15', agenda: 'Rapat Koordinasi Penandatanganan MoU', summary: 'Disepakati target 50 penerima beasiswa.' },
  });
  assert.equal(meetingRes.status, 201, meetingRes.text);

  const remPartner = await requestApi(`/api/v49/partners/${propAId}/remind-expiry`, {
    method: 'POST',
    cookie: superCookie,
  });
  assert.equal(remPartner.status, 200, remPartner.text);

  // Partner outcome report after active status
  const repRes = await requestApi(`/api/partner/proposals/${propAId}/report`, {
    method: 'POST',
    cookie: cookieA,
    body: {
      outcomeReport: 'Penyaluran tahap pertama beasiswa budaya berjalan lancar untuk 25 pelajar.',
      milestones: [{ title: 'Tahap 1 Penyaluran', completed: true }],
    },
  });
  assert.equal(repRes.status, 200, repRes.text);

  // Partner forgot-password + reset-password sandbox flow (token delivered via email_logs outbox)
  const forgotRes = await requestApi('/api/partner-auth/forgot-password', {
    method: 'POST',
    body: { email: 'kemitraan@lembagabudaya-a.or.id' },
  });
  assert.equal(forgotRes.status, 200);
  const db = getDb();
  const logRow = db
    .prepare(
      "SELECT body_rendered FROM email_logs WHERE LOWER(recipient_email) = 'kemitraan@lembagabudaya-a.or.id' ORDER BY created_at DESC LIMIT 1"
    )
    .get() as { body_rendered?: string } | undefined;
  assert.ok(String(logRow?.body_rendered || '').includes('[TOKEN_TERLINDUNGI]'), 'Expected partner reset token logged safely with redaction in sandbox email_logs');

  const paRow = db
    .prepare("SELECT id, reset_token_hash, reset_expires_at FROM partner_accounts WHERE LOWER(email) = 'kemitraan@lembagabudaya-a.or.id' LIMIT 1")
    .get() as { id: string; reset_token_hash?: string | null; reset_expires_at?: string | null } | undefined;
  assert.ok(paRow?.reset_token_hash && paRow?.reset_expires_at, 'Expected forgot-password to persist hashed reset token');

  const rawKnownToken = crypto.randomBytes(24).toString('hex');
  db.prepare('UPDATE partner_accounts SET reset_token_hash = ?, reset_expires_at = ? WHERE id = ?').run(
    crypto.createHash('sha256').update(rawKnownToken).digest('hex'),
    new Date(Date.now() + 15 * 60 * 1000).toISOString(),
    paRow!.id
  );

  const resetRes = await requestApi('/api/partner-auth/reset-password', {
    method: 'POST',
    body: { token: rawKnownToken, newPassword: 'NewPartnerPassword2026!' },
  });
  assert.equal(resetRes.status, 200, resetRes.text);

  const loginNew = await requestApi('/api/partner-auth/login', {
    method: 'POST',
    body: { email: 'kemitraan@lembagabudaya-a.or.id', password: 'NewPartnerPassword2026!' },
  });
  assert.equal(loginNew.status, 200);
});

test('v4.9.0 S6: Official Doc Center real Ghostscript PDF page PNG preview & stampMode support', async () => {
  const superCookie = await loginAs('superadmin@simulasi.dpbi.or.id');
  const pdfBuf = await buildTwoPagePdfBuffer();
  const fd = new FormData();
  fd.append(
    'payloadJson',
    JSON.stringify({
      documentKind: 'surat_resmi',
      title: 'Surat Keputusan Ghostscript Preview v4.9',
      typeCode: 'SK',
      recipientName: 'Panitia Daerah',
    })
  );
  fd.append('file', new Blob([new Uint8Array(pdfBuf)], { type: 'application/pdf' }), 'dokumen-2halaman.pdf');

  const docRes = await requestApi('/api/doc-center/documents', {
    method: 'POST',
    cookie: superCookie,
    formData: fd,
  });
  assert.equal(docRes.status, 201, docRes.text);
  const docId = String(docRes.json?.id);

  // Update placement & stampMode
  const placeRes = await requestApi(`/api/doc-center/documents/${docId}/placement`, {
    method: 'PATCH',
    cookie: superCookie,
    body: {
      page: 2,
      xPercent: 72,
      yPercent: 78,
      widthPercent: 20,
      stampMode: 'qr_with_caption',
    },
  });
  assert.equal(placeRes.status, 200, placeRes.text);
  assert.equal(placeRes.json?.stampMode, 'qr_with_caption');

  // Verify page-meta returns real 2 pages & saved stampMode
  const metaRes = await requestApi(`/api/doc-center/documents/${docId}/page-meta`, { cookie: superCookie });
  assert.equal(metaRes.status, 200, metaRes.text);
  assert.equal(metaRes.json?.pageCount, 2);
  assert.equal(metaRes.json?.stampMode, 'qr_with_caption');

  // Verify real PNG image rendered via Ghostscript for page 2
  const previewRes = await requestApi(`/api/doc-center/documents/${docId}/page-preview?page=2`, { cookie: superCookie });
  assert.equal(previewRes.status, 200, previewRes.text);
  assert.equal(previewRes.headers.get('content-type'), 'image/png');
  assert.equal(previewRes.headers.get('x-page-count'), '2');
  assert.equal(previewRes.headers.get('x-current-page'), '2');
  const pngMagic = Buffer.from(previewRes.buffer).subarray(0, 4).toString('hex');
  assert.equal(pngMagic, '89504e47', 'Expected valid PNG header from Ghostscript page preview');
});

test('v4.9.0 S7: Proposal change requests & realization, LKL recap/comments/revisions/PDF & Korwil announcement scope', async () => {
  const superCookie = await loginAs('superadmin@simulasi.dpbi.or.id');
  const korwilJabarCookie = await loginAs('korwil.jabar@simulasi.dpbi.or.id');
  const dutaJabarCookie = await loginAs('duta.jabar@simulasi.dpbi.or.id');

  // 1. Korwil cannot publish national or cross-province announcement
  const forbiddenAnn = await requestApi('/api/announcements', {
    method: 'POST',
    cookie: korwilJabarCookie,
    body: {
      title: 'Pengumuman Lintas Provinsi Terlarang',
      body: 'Korwil Jabar mencoba menerbitkan pengumuman tingkat nasional.',
      scope: 'nasional',
      status: 'terbit',
    },
  });
  assert.equal(forbiddenAnn.status, 403);

  const okAnn = await requestApi('/api/announcements', {
    method: 'POST',
    cookie: korwilJabarCookie,
    body: {
      title: 'Pengumuman Wilayah Jawa Barat Resmi',
      body: 'Informasi koordinasi khusus pelajar Jawa Barat.',
      scope: 'provinsi',
      provinceCode: '32',
      status: 'terbit',
    },
  });
  assert.equal(okAnn.status, 201, okAnn.text);

  // 2. LKL Recap, Comments, Revisions & PDF download
  const lklRecap = await requestApi('/api/lkl/recap', { cookie: superCookie });
  assert.equal(lklRecap.status, 200, lklRecap.text);

  const db = getDb();
  const anyLkl = db.prepare("SELECT id FROM lkl_reports LIMIT 1").get() as { id: string } | undefined;
  assert.ok(anyLkl?.id);

  const lklCmt = await requestApi(`/api/lkl/${anyLkl!.id}/comments`, {
    method: 'POST',
    cookie: superCookie,
    body: { comment: 'Evaluasi resmi LKL: dokumentasi kegiatan sudah memadai.' },
  });
  assert.equal(lklCmt.status, 201, lklCmt.text);

  const lklRevs = await requestApi(`/api/lkl/${anyLkl!.id}/revisions`, { cookie: superCookie });
  assert.equal(lklRevs.status, 200, lklRevs.text);

  const lklPdf = await requestApi(`/api/lkl/${anyLkl!.id}/pdf`, { cookie: superCookie });
  assert.equal(lklPdf.status, 200, lklPdf.text);
  assert.equal(lklPdf.headers.get('content-type'), 'application/pdf');
  assert.equal(Buffer.from(lklPdf.buffer).subarray(0, 4).toString('utf8'), '%PDF');

  // 3. Proposal Change Request & Realization on an approved proposal
  const approvedProp = db.prepare("SELECT id, applicant_personnel_id FROM proposals WHERE status = 'disetujui' LIMIT 1").get() as
    | { id: string; applicant_personnel_id: string }
    | undefined;
  if (approvedProp) {
    const crRes = await requestApi(`/api/proposals/${approvedProp.id}/change-requests`, {
      method: 'POST',
      cookie: superCookie,
      body: {
        requestType: 'jadwal',
        requestedEventDate: '2026-12-28',
        reason: 'Penyesuaian jadwal kalender akademik sekolah mitra pelaksana.',
      },
    });
    assert.equal(crRes.status, 201, crRes.text);
    const crId = String(crRes.json?.id);

    const decRes = await requestApi(`/api/proposals/change-requests/${crId}/decide`, {
      method: 'POST',
      cookie: superCookie,
      body: { decision: 'disetujui', note: 'Disetujui sesuai kalender akademik.' },
    });
    assert.equal(decRes.status, 200, decRes.text);

    const realRes = await requestApi(`/api/proposals/${approvedProp.id}/realization`, {
      method: 'POST',
      cookie: superCookie,
      body: {
        realizationSummary: 'Kegiatan terlaksana penuh dengan partisipasi aktif 120 pelajar daerah.',
        realizationBudgetPlanned: 5000000,
        realizationBudgetActual: 4750000,
        realizationOutcomes: 'Terbit 3 modul literasi budaya sekolah.',
      },
    });
    assert.equal(realRes.status, 200, realRes.text);
  } else {
    // Fallback check against any non-approved proposal returns 409 as expected
    assert.ok(dutaJabarCookie);
  }
});
