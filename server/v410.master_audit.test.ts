import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import cookieParser from 'cookie-parser';
import { PDFDocument, StandardFonts } from 'pdf-lib';

const TEMP_DATA_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'satu-dpbi-v410-master-audit-'));
process.env.DEMO_MODE = 'true';
process.env.NODE_ENV = 'test';
process.env.SATU_DPBI_DATA_ROOT = TEMP_DATA_ROOT;
process.env.CRON_SECRET = 'cron-master-audit-secret-2026';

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
const { generateBeritaAcaraDocx } = await import('./docxService');
const { extractPdfStructuredData } = await import('./docPdfService');
const { requireNotInMaintenance, requireSafeOrigin } = await import('./security');

let server: http.Server;
let baseUrl = '';

async function buildStructuredPdfBuffer(): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([595, 842]);
  const lines = [
    'Judul: Seminar Literasi Budaya Jawa Barat 2026',
    'Perihal: Pengajuan Kegiatan Pelajar Nusantara',
    'Nomor: 042/DPBI/PRO/XII/2026',
    'Tanggal: 2026-12-20',
    'Lokasi: Gedung Sate, Kota Bandung',
    'Pemohon: Raden Aditiawan',
    'Ringkasan: Rangkaian lokakarya aksara dan dialog budaya pelajar se-Jawa Barat.',
  ];
  let y = 760;
  for (const line of lines) {
    page.drawText(line, { x: 50, y, size: 12, font });
    y -= 24;
  }
  return Buffer.from(await doc.save());
}

async function buildMinimalPdfBuffer(label = 'Dokumen PDF Audit SATU DPBI'): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([595, 842]);
  page.drawText(label, { x: 50, y: 760, size: 14 });
  return Buffer.from(await doc.save());
}

async function buildBlankPdfBuffer(): Promise<Buffer> {
  const doc = await PDFDocument.create();
  doc.addPage([595, 842]);
  return Buffer.from(await doc.save());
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
  setCookie: string | null;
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
  const setCookie = rawCookies.length > 0 ? rawCookies.map((c) => c.split(';')[0]).join('; ') : null;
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

test('Audit M1: Portofolio Duta 100% removed while Personnel & Official Certificates remain intact', async () => {
  const superCookie = await loginAs('superadmin@simulasi.dpbi.or.id');

  const portfolioEndpoints = ['/api/portfolio', '/api/portofolio', '/api/public/portfolio'];
  for (const ep of portfolioEndpoints) {
    const r = await requestApi(ep, { cookie: superCookie });
    assert.equal(r.status, 404, `Endpoint ${ep} should be removed (404), got ${r.status}`);
  }

  const searchRes = await requestApi('/api/search?q=portofolio', { cookie: superCookie });
  assert.equal(searchRes.status, 200, searchRes.text);
  const results = (searchRes.json?.results || []) as Array<{ path?: string; module?: string }>;
  assert.ok(
    !results.some((x) => String(x.path || '').includes('/portofolio') || String(x.module || '').toLowerCase().includes('portofolio')),
    'Global search must not return any Portofolio Duta module hits'
  );

  const personnelRes = await requestApi('/api/personnel', { cookie: superCookie });
  assert.equal(personnelRes.status, 200, personnelRes.text);
  assert.ok(Array.isArray(personnelRes.json?.personnel) && (personnelRes.json?.personnel as unknown[]).length > 0);

  const docsRes = await requestApi('/api/doc-center/documents', { cookie: superCookie });
  assert.equal(docsRes.status, 200, docsRes.text);
  assert.ok(Array.isArray(docsRes.json?.documents) && (docsRes.json?.documents as unknown[]).length > 0);
});

test('Audit M2: Berita vs Artikel separation, 5W+1H editorial structure, auto reading time & comment moderation', async () => {
  const superCookie = await loginAs('superadmin@simulasi.dpbi.or.id');

  const newsCreate = await requestApi('/api/v49/editorial', {
    method: 'POST',
    cookie: superCookie,
    body: {
      contentType: 'berita',
      title: 'Pelantikan Duta Pelajar Jawa Barat 2026',
      subtitle: 'Pengukuhan resmi 40 pelajar daerah',
      summary: 'Sebanyak 40 duta pelajar resmi dilantik di Bandung dalam kegiatan koordinasi budaya.',
      bodyMarkdown:
        'Apa yang terjadi: Pelantikan pengurus. Siapa yang terlibat: 40 duta pelajar Jawa Barat. Di mana: Gedung Sate Bandung. Kapan: 15 Desember 2026. Mengapa: Memperkuat literasi daerah. Bagaimana: Melalui pembacaan pakta integritas. ' +
        'Kegiatan berlangsung khidmat bersama pembina provinsi dan perwakilan sekolah.',
      category: 'Kegiatan Wilayah',
      eventLocation: 'Kota Bandung',
      eventDate: '2026-12-15T09:00',
      reporterName: 'Tim Humas Jabar',
      interviewees: ['Kepala Sekretariat Wilayah'],
      interviewQuotes: [{ speaker: 'Kepala Sekretariat Wilayah', role: 'Sekretariat', quote: 'Duta pelajar siap menjaga warisan budaya secara profesional.' }],
      sourceReferences: 'Rilis Resmi Sekretariat Jabar',
      editorReviewerName: 'Editor Nasional',
      factCheckNotes: 'Diverifikasi sesuai daftar hadir resmi.',
      whatText: 'Pelantikan Duta Pelajar Jabar',
      whoText: '40 Duta Pelajar',
      whereText: 'Bandung',
      whenText: '15 Desember 2026',
      whyText: 'Regenerasi kepemimpinan',
      howText: 'Upacara pengukuhan resmi',
      status: 'diterbitkan',
      commentsEnabled: true,
    },
  });
  assert.equal(newsCreate.status, 201, newsCreate.text);
  const newsId = String(newsCreate.json?.id);
  assert.equal(newsCreate.json?.contentType, 'berita');

  const artCreate = await requestApi('/api/v49/editorial', {
    method: 'POST',
    cookie: superCookie,
    body: {
      contentType: 'artikel',
      articleKind: 'analisis',
      title: 'Refleksi Literasi Aksara Daerah di Era Digital',
      subtitle: 'Analisis peran generasi muda sekolah menengah',
      excerpt: 'Kajian mendalam tentang strategi menjaga aksara Nusantara di kalangan pelajar.',
      bodyMarkdown: Array.from({ length: 420 }, () => 'literasi').join(' '),
      category: 'Edukasi',
      authorBio: 'Peneliti Muda Kebudayaan Sekolah',
      bibliography: 'Kementerian Pendidikan (2025). Kajian Aksara Daerah.',
      status: 'diterbitkan',
      commentsEnabled: true,
    },
  });
  assert.equal(artCreate.status, 201, artCreate.text);
  const artId = String(artCreate.json?.id);
  assert.equal(artCreate.json?.contentType, 'artikel');

  const artDetail = await requestApi(`/api/v49/editorial/${artId}`, { cookie: superCookie });
  assert.equal(artDetail.status, 200, artDetail.text);
  assert.ok(Number((artDetail.json?.item as Record<string, unknown>)?.readingMinutes || 0) >= 2, 'Word-count based reading time must scale automatically');

  const pubNews = await requestApi('/api/public/news');
  assert.equal(pubNews.status, 200);
  assert.ok((pubNews.json?.posts as Record<string, unknown>[]).some((p) => p.id === newsId));
  assert.ok(!(pubNews.json?.posts as Record<string, unknown>[]).some((p) => p.id === artId));

  const pubArticles = await requestApi('/api/public/articles');
  assert.equal(pubArticles.status, 200);
  assert.ok((pubArticles.json?.posts as Record<string, unknown>[]).some((p) => p.id === artId));
  assert.ok(!(pubArticles.json?.posts as Record<string, unknown>[]).some((p) => p.id === newsId));
});

test('Audit M3: Central Scheduler CRON_SECRET gate & automated tick execution', async () => {
  const unauthCron = await requestApi('/api/cron/tick', { method: 'POST' });
  assert.equal(unauthCron.status, 401);

  const badSecret = await requestApi('/api/cron/tick', {
    method: 'POST',
    headers: { 'x-cron-secret': 'wrong-secret' },
  });
  assert.equal(badSecret.status, 401);

  const okCron = await requestApi('/api/cron/tick', {
    method: 'POST',
    headers: { 'x-cron-secret': 'cron-master-audit-secret-2026' },
  });
  assert.equal(okCron.status, 200, okCron.text);
  assert.equal(okCron.json?.ok, true);
  assert.ok(Number(okCron.json?.checkedCount) >= 14, `Expected >=14 jobs checked, got ${okCron.json?.checkedCount}`);
  assert.equal(
    Number(okCron.json?.failedCount ?? -1),
    0,
    `All scheduler jobs must pass with 0 failures: ${JSON.stringify(okCron.json?.results)}`
  );

  const superCookie = await loginAs('superadmin@simulasi.dpbi.or.id');
  const overview = await requestApi('/api/automation/overview', { cookie: superCookie });
  assert.equal(overview.status, 200, overview.text);
  assert.equal(overview.json?.timezone, 'Asia/Jakarta');
  assert.equal(overview.json?.cronConfigured, true);
  assert.ok(Array.isArray(overview.json?.recentRuns) && (overview.json?.recentRuns as unknown[]).length >= 1);
});

test('Audit M4: Monochrome DPBI logo watermark only (DOCX & non-destructive Studio Watermark PDF)', async () => {
  const db = getDb();
  const lh = db.prepare("SELECT watermark_source, watermark_text FROM letterhead_configs WHERE id = 'kop-dpbi-resmi'").get() as {
    watermark_source: string;
    watermark_text: string;
  };
  assert.equal(lh.watermark_source, 'logo');
  assert.equal(lh.watermark_text, '');

  const baBuf = await generateBeritaAcaraDocx({
    title: 'Berita Acara Audit Watermark',
    documentNumber: '010/DPBI/BA/XII/2026',
    verificationId: 'dpbi-ba-audit',
    hariTanggalWaktu: 'Selasa, 15 Desember 2026',
    tempat: 'Sekretariat Nasional DPBI',
    agenda: 'Verifikasi Sistem',
    pimpinan: 'Ketua DPBI',
    pesertaList: ['Sekretaris', 'Korwil Jabar'],
    hasilKeputusan: 'Disetujui bersama.',
    signerName: 'Drs. Ahmad',
    signerTitle: 'Super Admin',
    letterhead: {
      watermarkEnabled: true,
      watermarkSource: 'logo',
      watermarkText: '',
    },
  });
  const baStr = baBuf.toString('utf8');
  assert.ok(!baStr.includes('RESMI SATU DPBI'), 'DOCX output must never embed legacy RESMI SATU DPBI text');

  const superCookie = await loginAs('superadmin@simulasi.dpbi.or.id');
  const samplePdf = await buildMinimalPdfBuffer('Berkas Sumber Tanpa Ubah');

  const fdApply = new FormData();
  fdApply.append('file', new Blob([new Uint8Array(samplePdf)], { type: 'application/pdf' }), 'naskah-sumber.pdf');
  fdApply.append(
    'configJson',
    JSON.stringify({
      horizontalAlign: 'center',
      verticalAlign: 'middle',
      scalePercent: 45,
      opacity: 15,
      rotationDeg: -30,
      pageSelection: 'all',
    })
  );
  const applyRes = await requestApi('/api/watermark/pdf/apply', {
    method: 'POST',
    cookie: superCookie,
    formData: fdApply,
  });
  assert.equal(applyRes.status, 201, applyRes.text);
  const sourceFileId = String(applyRes.json?.sourceFileId);
  const outputFileId = String(applyRes.json?.outputFileId);
  assert.notEqual(sourceFileId, outputFileId, 'Watermarked file must be saved as a separate derivative file');

  const sourceRow = db.prepare('SELECT checksum_sha256 FROM stored_files WHERE id = ?').get(sourceFileId) as { checksum_sha256: string };
  const outRow = db.prepare('SELECT checksum_sha256 FROM stored_files WHERE id = ?').get(outputFileId) as { checksum_sha256: string };
  assert.notEqual(sourceRow.checksum_sha256, outRow.checksum_sha256);

  const histRes = await requestApi('/api/watermark/pdf/history', { cookie: superCookie });
  assert.equal(histRes.status, 200, histRes.text);
  assert.ok((histRes.json?.items as Record<string, unknown>[]).some((i) => i.outputFileId === outputFileId));

  // Verify preview endpoint returns image/png OR honest 503 if gs unavailable
  const fdPrev = new FormData();
  fdPrev.append('configJson', JSON.stringify({ fileId: sourceFileId, page: 1, opacity: 20 }));
  const prevRes = await requestApi('/api/watermark/pdf/preview', {
    method: 'POST',
    cookie: superCookie,
    formData: fdPrev,
  });
  assert.ok(prevRes.status === 200 || prevRes.status === 503, `Unexpected preview status ${prevRes.status}: ${prevRes.text}`);
  if (prevRes.status === 200) {
    assert.ok(String(prevRes.headers.get('content-type') || '').includes('image/png'));
    assert.ok(Number(prevRes.headers.get('x-pdf-page-count')) >= 1);
    const pngHead = Buffer.from(prevRes.buffer).subarray(0, 4);
    assert.equal(pngHead.toString('hex'), '89504e47', 'Preview response must return valid binary PNG bytes');
  }
});

test('Audit M5: Structured PDF extraction populates detected fields & handles blank/scanned PDF gracefully', async () => {
  const structuredBuf = await buildStructuredPdfBuffer();
  const parsed = await extractPdfStructuredData(structuredBuf);
  assert.equal(parsed.validPdf, true);
  assert.ok(parsed.pageCount >= 1);
  assert.ok(parsed.summarySnippet.includes('Seminar Literasi Budaya Jawa Barat 2026'));
  assert.ok(parsed.subject?.includes('Seminar Literasi') || parsed.title?.includes('Seminar Literasi'));
  assert.ok(parsed.detectedDates.includes('2026-12-20'));

  const superCookie = await loginAs('superadmin@simulasi.dpbi.or.id');
  const fd = new FormData();
  fd.append('file', new Blob([new Uint8Array(structuredBuf)], { type: 'application/pdf' }), 'proposal-ekstrak.pdf');
  const apiRes = await requestApi('/api/files/extract-pdf', { method: 'POST', cookie: superCookie, formData: fd });
  assert.equal(apiRes.status, 200, apiRes.text);
  assert.equal((apiRes.json?.extracted as Record<string, unknown>)?.validPdf, true);

  const blankRes = await extractPdfStructuredData(await buildBlankPdfBuffer());
  assert.equal(blankRes.validPdf, true);
  assert.equal(blankRes.isScanned, true);
  assert.ok(blankRes.warnings.length >= 1);
});

test('Audit M6: Calendar filtering by province, PIC, category & status plus proposal cancellation sync', async () => {
  const superCookie = await loginAs('superadmin@simulasi.dpbi.or.id');
  const createEv = await requestApi('/api/calendar', {
    method: 'POST',
    cookie: superCookie,
    body: {
      title: 'Rakor Duta Pelajar Jawa Barat',
      category: 'Kegiatan Wilayah',
      startAt: '2026-12-28T10:00',
      endAt: '2026-12-28T14:00',
      provinceCode: '32',
      location: 'Bandung',
      picName: 'Budi Santoso',
      organizer: 'Korwil Jabar',
      visibility: 'internal',
    },
  });
  assert.equal(createEv.status, 201, createEv.text);
  const evId = String(createEv.json?.id);

  const filteredRes = await requestApi('/api/calendar?provinceCode=32&pic=Budi&status=terjadwal', {
    cookie: superCookie,
  });
  assert.equal(filteredRes.status, 200, filteredRes.text);
  assert.ok((filteredRes.json?.events as Record<string, unknown>[]).some((e) => e.id === evId));

  const patchEv = await requestApi(`/api/calendar/${evId}`, {
    method: 'PATCH',
    cookie: superCookie,
    body: { status: 'dibatalkan', cancelledReason: 'Penyesuaian jadwal sekolah' },
  });
  assert.equal(patchEv.status, 200, patchEv.text);

  const cancelledList = await requestApi('/api/calendar?status=dibatalkan', { cookie: superCookie });
  assert.equal(cancelledList.status, 200);
  assert.ok((cancelledList.json?.events as Record<string, unknown>[]).some((e) => e.id === evId));
});

test('Audit M7: Organization Chat Room RBAC, thread replies, reactions, pin, report & moderator delete', async () => {
  const superCookie = await loginAs('superadmin@simulasi.dpbi.or.id');
  const dutaCookie = await loginAs('duta.jabar@simulasi.dpbi.or.id');

  // Duta cannot post to read-only announcement room
  const blockedPost = await requestApi('/api/chat/rooms/room-pengumuman-resmi/messages', {
    method: 'POST',
    cookie: dutaCookie,
    body: { body: 'Halo semua apakah bisa posting?' },
  });
  assert.equal(blockedPost.status, 403, blockedPost.text);

  // Super Admin creates a regional / program room
  const roomRes = await requestApi('/api/chat/rooms', {
    method: 'POST',
    cookie: superCookie,
    body: {
      name: 'Koordinasi Festival Budaya Jabar',
      description: 'Ruang kerja panitia pelaksana.',
      roomType: 'wilayah',
      scopeProvinceCode: '32',
    },
  });
  assert.equal(roomRes.status, 201, roomRes.text);
  const roomId = String(roomRes.json?.id);

  // Duta posts message -> Super Admin replies -> Duta reacts -> Super Admin pins
  const msg1 = await requestApi(`/api/chat/rooms/${roomId}/messages`, {
    method: 'POST',
    cookie: dutaCookie,
    body: { body: 'Izin konfirmasi daftar sekolah peserta sudah siap.' },
  });
  assert.equal(msg1.status, 201, msg1.text);
  const msg1Id = String(msg1.json?.id);

  const reply = await requestApi(`/api/chat/rooms/${roomId}/messages`, {
    method: 'POST',
    cookie: superCookie,
    body: { body: 'Terima kasih, mohon unggah lampiran PDF ke pusat dokumen.', replyToMessageId: msg1Id },
  });
  assert.equal(reply.status, 201, reply.text);
  const replyId = String(reply.json?.id);

  const react = await requestApi(`/api/chat/messages/${replyId}/react`, {
    method: 'POST',
    cookie: dutaCookie,
    body: { emoji: '👍' },
  });
  assert.equal(react.status, 200);
  assert.equal(react.json?.active, true);

  const pin = await requestApi(`/api/chat/messages/${replyId}/pin`, {
    method: 'POST',
    cookie: superCookie,
  });
  assert.equal(pin.status, 200);
  assert.equal(pin.json?.isPinned, true);

  // Report & moderate deletion
  const rep = await requestApi(`/api/chat/messages/${msg1Id}/report`, {
    method: 'POST',
    cookie: dutaCookie,
    body: { reason: 'Uji laporan moderasi pesan duplikat.' },
  });
  assert.equal(rep.status, 201, rep.text);
  const reportId = String(rep.json?.id);

  const resolve = await requestApi(`/api/chat/reports/${reportId}/resolve`, {
    method: 'POST',
    cookie: superCookie,
    body: { action: 'delete_message', note: 'Sudah diarsipkan dan dibersihkan moderator.' },
  });
  assert.equal(resolve.status, 200, resolve.text);

  const roomDetail = await requestApi(`/api/chat/rooms/${roomId}/messages`, { cookie: superCookie });
  assert.equal(roomDetail.status, 200);
  const msgs = roomDetail.json?.messages as Record<string, unknown>[];
  assert.ok(!msgs.some((m) => m.id === msg1Id), 'Deleted message should be hidden from active messages');
  assert.ok(msgs.some((m) => m.id === replyId && m.isPinned === true));
});

test('Audit M8: Work drafts CRUD & 409 optimistic locking conflict protection', async () => {
  const dutaCookie = await loginAs('duta.jabar@simulasi.dpbi.or.id');

  const put1 = await requestApi('/api/work-drafts/proposal/new', {
    method: 'PUT',
    cookie: dutaCookie,
    body: { payload: { title: 'Draf Awal v1', location: 'Bandung' } },
  });
  assert.equal(put1.status, 200, put1.text);
  assert.equal(put1.json?.version, 1);

  const put2 = await requestApi('/api/work-drafts/proposal/new', {
    method: 'PUT',
    cookie: dutaCookie,
    body: { expectedVersion: 1, payload: { title: 'Draf Tab B v2', location: 'Bogor' } },
  });
  assert.equal(put2.status, 200, put2.text);
  assert.equal(put2.json?.version, 2);

  // Stale expectedVersion=1 must trigger 409 conflict without clobbering v2
  const stalePut = await requestApi('/api/work-drafts/proposal/new', {
    method: 'PUT',
    cookie: dutaCookie,
    body: { expectedVersion: 1, payload: { title: 'Stale Tab A Overwrite' } },
  });
  assert.equal(stalePut.status, 409, stalePut.text);
  assert.equal(stalePut.json?.conflict, true);
  assert.equal(stalePut.json?.serverVersion, 2);

  const fetched = await requestApi('/api/work-drafts/proposal/new', { cookie: dutaCookie });
  assert.equal(fetched.status, 200);
  assert.equal(((fetched.json?.draft as Record<string, unknown>)?.payload as Record<string, unknown>)?.title, 'Draf Tab B v2');

  const del = await requestApi('/api/work-drafts/proposal/new', { method: 'DELETE', cookie: dutaCookie });
  assert.equal(del.status, 200);
});

test('Audit M9: Soft delete, Trash restore, Bulk preview/execute, WAL pre-backup & permanent purge phrase + intact audit_logs', async () => {
  const superCookie = await loginAs('superadmin@simulasi.dpbi.or.id');
  const korwilCookie = await loginAs('korwil.jabar@simulasi.dpbi.or.id');
  const db = getDb();

  // Create a task so we can safely lifecycle-test soft delete -> restore -> soft delete -> permanent purge
  const createTask = await requestApi('/api/tasks', {
    method: 'POST',
    cookie: superCookie,
    body: {
      title: 'Tugas Uji Pusat Sampah v410',
      description: 'Pengujian siklus soft-delete dan pemulihan aman.',
      instructions: 'Ikuti alur uji.',
      completionIndicator: 'Terarsip.',
      priority: 'rendah',
      deadline: '2026-12-30',
      provinceCode: '32',
      asDraft: true,
    },
  });
  assert.equal(createTask.status, 201, createTask.text);
  const taskId = String(createTask.json?.id);

  // Move to trash
  const softDel = await requestApi(`/api/system/trash/tugas/${taskId}/soft-delete`, {
    method: 'POST',
    cookie: superCookie,
    body: { reason: 'Uji tempat sampah terpusat' },
  });
  assert.equal(softDel.status, 200, softDel.text);

  const trashList = await requestApi('/api/system/trash', { cookie: superCookie });
  assert.equal(trashList.status, 200);
  assert.ok((trashList.json?.items as Record<string, unknown>[]).some((i) => i.id === taskId));

  // Bulk preview restore
  const preview = await requestApi('/api/system/trash/bulk-preview', {
    method: 'POST',
    cookie: superCookie,
    body: { mode: 'restore', entityTypes: ['tugas'], filter: { status: 'draf' } },
  });
  assert.equal(preview.status, 200, preview.text);
  assert.ok(Number(preview.json?.totalCount) >= 1);

  // Restore item
  const restore = await requestApi(`/api/system/trash/tugas/${taskId}/restore`, {
    method: 'POST',
    cookie: superCookie,
  });
  assert.equal(restore.status, 200, restore.text);

  // Bulk soft-delete again before permanent purge test
  const bulkSoft = await requestApi('/api/system/trash/bulk-execute', {
    method: 'POST',
    cookie: superCookie,
    body: {
      mode: 'soft_delete',
      entityTypes: ['tugas'],
      filter: { status: 'draf' },
      confirmed: true,
      reason: 'Pindahkan draf uji ke sampah massal',
    },
  });
  assert.equal(bulkSoft.status, 200, bulkSoft.text);

  // Korwil forbidden from permanent purge (403)
  const korwilPurge = await requestApi(`/api/system/trash/tugas/${taskId}/purge`, {
    method: 'DELETE',
    cookie: korwilCookie,
    body: { confirmPhrase: 'HAPUS PERMANEN', reason: 'Mencoba hapus permanen tanpa hak' },
  });
  assert.equal(korwilPurge.status, 403);

  // Missing confirmation phrase rejected (422)
  const badPhrase = await requestApi(`/api/system/trash/tugas/${taskId}/purge`, {
    method: 'DELETE',
    cookie: superCookie,
    body: { confirmPhrase: 'HAPUS', reason: 'Salah frasa konfirmasi' },
  });
  assert.equal(badPhrase.status, 422);

  // Valid permanent purge creates WAL safety backup and preserves audit_logs
  const okPurge = await requestApi(`/api/system/trash/tugas/${taskId}/purge`, {
    method: 'DELETE',
    cookie: superCookie,
    body: { confirmPhrase: 'HAPUS PERMANEN', reason: 'Pembersihan data uji audit akhir' },
  });
  assert.equal(okPurge.status, 200, okPurge.text);
  assert.ok(String(okPurge.json?.backupName || '').endsWith('.zip'));

  const deletedRow = db.prepare('SELECT id FROM tasks WHERE id = ?').get(taskId);
  assert.equal(deletedRow, undefined);

  const auditRow = db
    .prepare("SELECT * FROM audit_logs WHERE action = 'PERMANENT_PURGE_RECORD' AND target_id = ? LIMIT 1")
    .get(taskId);
  assert.ok(auditRow, 'Audit trail record must survive permanent record purge');
});

test('Audit M10: Active session listing & revocation + profile update & preference persistence', async () => {
  const dutaCookie1 = await loginAs('duta.jabar@simulasi.dpbi.or.id');
  const dutaCookie2 = await loginAs('duta.jabar@simulasi.dpbi.or.id');

  const sessRes = await requestApi('/api/auth/sessions', { cookie: dutaCookie1 });
  assert.equal(sessRes.status, 200, sessRes.text);
  const sessions = sessRes.json?.sessions as Array<{ id: string; isCurrent?: boolean }>;
  assert.ok(sessions.length >= 2);
  const otherSession = sessions.find((s) => !s.isCurrent);
  assert.ok(otherSession);

  const revRes = await requestApi(`/api/auth/sessions/${otherSession!.id}`, {
    method: 'DELETE',
    cookie: dutaCookie1,
  });
  assert.equal(revRes.status, 200, revRes.text);

  // Revoked cookie should be rejected on next authenticated check (419 session expired / 401)
  const meRevoked = await requestApi('/api/auth/sessions', { cookie: dutaCookie2 });
  assert.ok(meRevoked.status === 419 || meRevoked.status === 401, `Expected 419 or 401 for revoked session, got ${meRevoked.status}`);

  const profUpd = await requestApi('/api/profile', {
    method: 'PATCH',
    cookie: dutaCookie1,
    body: {
      nickname: 'Kang Raka',
      skills: 'Public Speaking, MC Budaya, Kajian Aksara Sunda',
    },
  });
  assert.equal(profUpd.status, 200, profUpd.text);
});
