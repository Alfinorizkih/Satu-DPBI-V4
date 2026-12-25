import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import cookieParser from 'cookie-parser';

const TEMP_DATA_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'satu-dpbi-v412-audit-'));
process.env.DEMO_MODE = 'true';
process.env.NODE_ENV = 'test';
process.env.SATU_DPBI_DATA_ROOT = TEMP_DATA_ROOT;
process.env.CRON_SECRET = 'cron-v412-audit-secret-2026';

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
const { registerV411Routes } = await import('./routes_v411');
const { requireNotInMaintenance, requireSafeOrigin } = await import('./security');

let server: http.Server;
let baseUrl = '';

async function requestApi(
  urlPath: string,
  options: {
    method?: string;
    cookie?: string;
    body?: unknown;
    formData?: FormData;
  } = {}
): Promise<{
  status: number;
  json: Record<string, any> | null;
  text: string;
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
  const text = await res.text();
  let json: Record<string, any> | null = null;
  try {
    json = JSON.parse(text) as Record<string, any>;
  } catch {
    json = null;
  }
  return { status: res.status, json, text };
}

async function loginAs(email: string, password = 'Simulasi2026!'): Promise<string> {
  const res = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  assert.equal(res.status, 200, `Login failed for ${email}`);
  const body = (await res.json()) as Record<string, any>;
  if (body?.requiresOtp) {
    const verifyRes = await fetch(`${baseUrl}/api/auth/verify-otp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ challengeId: body.challengeId, otpCode: body.sandboxOtpPreview }),
    });
    assert.equal(verifyRes.status, 200);
    const cookies = verifyRes.headers.getSetCookie?.() || [];
    return cookies.map((c) => c.split(';')[0]).join('; ');
  }
  const cookies = res.headers.getSetCookie?.() || [];
  return cookies.map((c) => c.split(';')[0]).join('; ');
}

function buildValidPdfBuffer(): Buffer {
  return Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n', 'utf8');
}

before(async () => {
  const db = getDb();
  ensureSeeded(db);

  const app = express();
  app.use(express.json({ limit: '15mb' }));
  app.use(cookieParser());
  app.use('/api', requireSafeOrigin);
  app.use('/api', requireNotInMaintenance);

  // Also mount sitemap.xml/sitemap-news.xml/rss checks mirroring server.ts
  app.get('/sitemap.xml', (_req, res) => {
    const posts = db
      .prepare(
        "SELECT slug, COALESCE(content_type, 'berita') AS content_type FROM blog_posts WHERE soft_deleted_at IS NULL AND status IN ('diterbitkan', 'dikoreksi') AND slug IS NOT NULL AND slug != ''"
      )
      .all() as { slug: string; content_type: string }[];
    const locs = posts
      .map((p) => {
        const prefix = p.content_type === 'opini' ? '/opini' : p.content_type === 'artikel' ? '/artikel' : '/berita';
        return `<url><loc>http://localhost:3000${prefix}/${encodeURIComponent(p.slug)}</loc></url>`;
      })
      .join('\n');
    res.type('application/xml').send(`<urlset>${locs}</urlset>`);
  });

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

  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (addr && typeof addr === 'object') baseUrl = `http://127.0.0.1:${addr.port}`;
      resolve();
    });
  });
});

after(async () => {
  await new Promise<void>((resolve) => {
    server?.close(() => resolve());
  });
  resetDbConnection();
  fs.rmSync(TEMP_DATA_ROOT, { recursive: true, force: true });
});

test('Audit Formulir §28 Cases 1-10: Multi-section validation, conditional branching, file checks, draft separation, and Proposal/LKL backend guard', async () => {
  const superCookie = await loginAs('superadmin@simulasi.dpbi.or.id');
  const dutaCookie = await loginAs('duta.jabar@simulasi.dpbi.or.id');

  // Create multi-section form with conditional field & required file
  const formRes = await requestApi('/api/v49/forms', {
    method: 'POST',
    cookie: superCookie,
    body: {
      title: 'Formulir Uji Multi Bagian v412',
      category: 'seleksi',
      visibilityMode: 'publik',
      status: 'aktif',
      fields: [
        { key: 'sec_1', label: 'Bagian 1: Data Sekolah', type: 'section' },
        { key: 'asal_sekolah', label: 'Asal Sekolah', type: 'text', required: true, minLength: 4 },
        { key: 'butuh_surat', label: 'Butuh Surat Tugas?', type: 'radio', required: true, options: ['Ya', 'Tidak'] },
        {
          key: 'alasan_surat',
          label: 'Alasan Surat Tugas',
          type: 'text',
          required: true,
          showIf: { fieldKey: 'butuh_surat', operator: 'equals', value: 'Ya' },
        },
        { key: 'sec_2', label: 'Bagian 2: Minat & Dokumen', type: 'section' },
        { key: 'bidang_minat', label: 'Bidang Minat', type: 'checkbox', required: true, options: ['Tari', 'Sastra', 'Musik'], minSelections: 1 },
        { key: 'lampiran_pdf', label: 'Dokumen PDF Wajib', type: 'file', required: true },
        { key: 'catatan', label: 'Catatan Opsional', type: 'textarea', required: false },
      ],
    },
  });
  assert.equal(formRes.status, 201, formRes.text);
  const slug = String(formRes.json?.slug);

  // Upload real valid PDF file
  const fd = new FormData();
  fd.append('file', new Blob([new Uint8Array(buildValidPdfBuffer())], { type: 'application/pdf' }), 'surat.pdf');
  const upRes = await requestApi(`/api/public/forms/${encodeURIComponent(slug)}/upload`, {
    method: 'POST',
    formData: fd,
  });
  assert.equal(upRes.status, 201, upRes.text);
  const validFileId = String(upRes.json?.fileId);

  // Kasus 1: Bagian pertama (identitas / section 1) kosong, bagian lain lengkap -> ditolak 422
  const case1 = await requestApi(`/api/public/forms/${encodeURIComponent(slug)}/submit`, {
    method: 'POST',
    body: {
      applicantName: '',
      applicantEmail: '',
      privacyConsent: true,
      answers: {
        asal_sekolah: 'SMAN 1 Bandung',
        butuh_surat: 'Tidak',
        bidang_minat: ['Tari'],
        lampiran_pdf: { fileId: validFileId, status: 'berhasil' },
      },
    },
  });
  assert.equal(case1.status, 422);
  assert.equal(case1.json?.firstInvalidSectionIndex, 0);

  // Kasus 2: Bagian pertama lengkap, bagian ketiga kosong -> ditolak 422
  const case2 = await requestApi(`/api/public/forms/${encodeURIComponent(slug)}/submit`, {
    method: 'POST',
    body: {
      applicantName: 'Nadia Putri',
      applicantEmail: 'nadia@example.id',
      privacyConsent: true,
      answers: {
        asal_sekolah: 'SMAN 1 Bandung',
        butuh_surat: 'Tidak',
        // bidang_minat missing
        lampiran_pdf: { fileId: validFileId, status: 'berhasil' },
      },
    },
  });
  assert.equal(case2.status, 422);
  assert.equal(case2.json?.firstInvalidSectionIndex, 2);

  // Kasus 4: Field conditional wajib muncul tetapi belum diisi -> ditolak 422
  const case4 = await requestApi(`/api/public/forms/${encodeURIComponent(slug)}/submit`, {
    method: 'POST',
    body: {
      applicantName: 'Nadia Putri',
      applicantEmail: 'nadia@example.id',
      privacyConsent: true,
      answers: {
        asal_sekolah: 'SMAN 1 Bandung',
        butuh_surat: 'Ya',
        // alasan_surat omitted even though butuh_surat === 'Ya'
        bidang_minat: ['Tari'],
        lampiran_pdf: { fileId: validFileId, status: 'berhasil' },
      },
    },
  });
  assert.equal(case4.status, 422);
  assert.ok(case4.json?.fieldErrors?.alasan_surat);

  // Kasus 6: File wajib belum diunggah -> ditolak 422
  const case6 = await requestApi(`/api/public/forms/${encodeURIComponent(slug)}/submit`, {
    method: 'POST',
    body: {
      applicantName: 'Nadia Putri',
      applicantEmail: 'nadia@example.id',
      privacyConsent: true,
      answers: {
        asal_sekolah: 'SMAN 1 Bandung',
        butuh_surat: 'Tidak',
        bidang_minat: ['Tari'],
      },
    },
  });
  assert.equal(case6.status, 422);
  assert.ok(case6.json?.fieldErrors?.lampiran_pdf);

  // Kasus 7 & 8: Upload gagal / forged fileId not in stored_files -> ditolak 422
  const case7 = await requestApi(`/api/public/forms/${encodeURIComponent(slug)}/submit`, {
    method: 'POST',
    body: {
      applicantName: 'Nadia Putri',
      applicantEmail: 'nadia@example.id',
      privacyConsent: true,
      answers: {
        asal_sekolah: 'SMAN 1 Bandung',
        butuh_surat: 'Tidak',
        bidang_minat: ['Tari'],
        lampiran_pdf: { fileId: '', status: 'gagal' },
      },
    },
  });
  assert.equal(case7.status, 422);

  const case8ForgedFile = await requestApi(`/api/public/forms/${encodeURIComponent(slug)}/submit`, {
    method: 'POST',
    body: {
      applicantName: 'Nadia Putri',
      applicantEmail: 'nadia@example.id',
      privacyConsent: true,
      answers: {
        asal_sekolah: 'SMAN 1 Bandung',
        butuh_surat: 'Tidak',
        bidang_minat: ['Tari'],
        lampiran_pdf: { fileId: 'forged-nonexistent-file-id', status: 'berhasil' },
      },
    },
  });
  assert.equal(case8ForgedFile.status, 422);
  assert.ok(case8ForgedFile.json?.fieldErrors?.lampiran_pdf);

  // Kasus 9: Simpan draft belum lengkap tetap diperbolehkan (tidak menjadi submission resmi)
  const case9Draft = await requestApi(`/api/public/forms/${encodeURIComponent(slug)}/draft`, {
    method: 'POST',
    body: {
      draftKey: 'audit-draft-001',
      applicantName: 'Nadia Putri',
      applicantEmail: 'nadia@example.id',
      answers: { asal_sekolah: 'SMAN 1 Bandung' },
    },
  });
  assert.equal(case9Draft.status, 200, case9Draft.text);

  // Kasus 3, 5, 10: Semua wajib terisi, conditional tidak berlaku diabaikan, opsional kosong -> 201 sukses
  const case10Success = await requestApi(`/api/public/forms/${encodeURIComponent(slug)}/submit`, {
    method: 'POST',
    body: {
      applicantName: 'Nadia Putri',
      applicantEmail: 'nadia@example.id',
      privacyConsent: true,
      answers: {
        asal_sekolah: 'SMAN 1 Bandung',
        butuh_surat: 'Tidak',
        bidang_minat: ['Tari', 'Musik'],
        lampiran_pdf: { fileId: validFileId, status: 'berhasil' },
      },
    },
  });
  assert.equal(case10Success.status, 201, case10Success.text);

  // Backend guard for Proposal & LKL: missing section fields rejected on submit, permitted on saveAsDraft
  const propDraft = await requestApi('/api/proposals', {
    method: 'POST',
    cookie: dutaCookie,
    body: { title: 'Draft Proposal Tanpa Lokasi', saveAsDraft: true },
  });
  assert.equal(propDraft.status, 201, propDraft.text);
  const propDraftId = String(propDraft.json?.id);

  // Promoting incomplete draft with submitNow=true MUST be rejected (422)
  const propSubmitIncomplete = await requestApi(`/api/proposals/${propDraftId}`, {
    method: 'PATCH',
    cookie: dutaCookie,
    body: { submitNow: true },
  });
  assert.equal(propSubmitIncomplete.status, 422, propSubmitIncomplete.text);
  assert.ok(propSubmitIncomplete.json?.fieldErrors);

  // Forged pdfFileId on LKL submit MUST be rejected (422)
  const lklBadPdf = await requestApi('/api/lkl', {
    method: 'POST',
    cookie: dutaCookie,
    body: {
      activityName: 'Pelaksanaan Uji LKL Valid',
      activityMode: 'luring',
      eventDate: '2026-12-20',
      regency: 'Kota Bandung',
      venueName: 'Aula Merdeka',
      participantCount: 40,
      summary: 'Kegiatan literasi budaya pelajar berlangsung tertib dan lancar.',
      outcomes: 'Terbentuk kelompok belajar aksara daerah.',
      pdfFileId: 'fake-pdf-not-in-db',
    },
  });
  assert.equal(lklBadPdf.status, 422, lklBadPdf.text);
});

test('Audit Portal Berita, Artikel & Opini §29: CMS publishing, Draft exclusion, Real popularity sorting, SEO sitemap, and RBAC', async () => {
  const superCookie = await loginAs('superadmin@simulasi.dpbi.or.id');
  const dutaCookie = await loginAs('duta.jabar@simulasi.dpbi.or.id');

  // RBAC check: Duta cannot publish directly / manage categories without review
  const dutaPublishDenied = await requestApi('/api/v49/editorial', {
    method: 'POST',
    cookie: dutaCookie,
    body: {
      title: 'Percobaan Terbit Langsung Oleh Duta',
      contentType: 'berita',
      category: 'Organisasi',
      bodyMarkdown: 'Konten uji RBAC redaksi minimal beberapa kalimat agar lolos panjang dasar.',
      status: 'diterbitkan',
    },
  });
  assert.equal(dutaPublishDenied.status, 403, `Expected 403 when Duta tries to direct-publish, got ${dutaPublishDenied.status}: ${dutaPublishDenied.text}`);

  // Create a Draft Berita (must NEVER appear publicly or in sitemap)
  const draftNews = await requestApi('/api/v49/editorial', {
    method: 'POST',
    cookie: superCookie,
    body: {
      title: 'Draft Berita Rahasia Internal v412',
      contentType: 'berita',
      category: 'Organisasi',
      excerpt: 'Ringkasan draft berita internal.',
      bodyMarkdown: 'Isi draft berita internal yang tidak boleh tampil di portal publik sebelum diterbitkan.',
      status: 'draft',
    },
  });
  assert.equal(draftNews.status, 201, draftNews.text);
  const draftSlug = String(draftNews.json?.slug);

  // Publish an Opini post
  const opiniRes = await requestApi('/api/v49/editorial', {
    method: 'POST',
    cookie: superCookie,
    body: {
      title: 'Menguatkan Literasi Aksara Nusantara di Sekolah Menengah',
      subtitle: 'Perspektif pelajar dalam menjaga warisan tulis daerah.',
      contentType: 'opini',
      category: 'Sosial dan Budaya',
      provinceCode: '32',
      excerpt: 'Opini tentang pelestarian aksara daerah bagi pelajar masa kini.',
      bodyMarkdown: 'Pelestarian aksara daerah membutuhkan pendekatan ruang kelas yang relevan bagi pelajar.',
      authorBio: 'Duta Pelajar Jawa Barat Bidang Literasi Budaya.',
      tags: ['aksara', 'opini-pelajar'],
      status: 'diterbitkan',
    },
  });
  assert.equal(opiniRes.status, 201, opiniRes.text);
  const opiniSlug = String(opiniRes.json?.slug);

  // Publish a Berita post & trigger detail view
  const beritaA = await requestApi('/api/v49/editorial', {
    method: 'POST',
    cookie: superCookie,
    body: {
      title: 'Liputan Festival Budaya Nusantara Bandung 2026',
      contentType: 'berita',
      category: 'Kegiatan',
      provinceCode: '32',
      excerpt: 'Ratusan pelajar mengikuti festival budaya di Bandung.',
      bodyMarkdown: 'Festival budaya diikuti oleh perwakilan pelajar dari berbagai kabupaten/kota di Jawa Barat.',
      status: 'diterbitkan',
    },
  });
  assert.equal(beritaA.status, 201, beritaA.text);
  const beritaASlug = String(beritaA.json?.slug);

  // Public list checks: Draft hidden, Opini separated into /api/public/opinions, Berita in /api/public/news
  const pubNews = await requestApi('/api/public/news');
  assert.equal(pubNews.status, 200);
  const newsSlugs = (pubNews.json?.items || []).map((x: any) => x.slug);
  assert.ok(newsSlugs.includes(beritaASlug), 'Published berita must appear on /api/public/news');
  assert.ok(!newsSlugs.includes(draftSlug), 'Draft berita MUST NOT appear on /api/public/news');
  assert.ok(!newsSlugs.includes(opiniSlug), 'Opini MUST NOT mix into /api/public/news');
  assert.ok(Array.isArray(pubNews.json?.provinces), 'Public news list must return real province facets');

  const pubOpinions = await requestApi('/api/public/opinions');
  assert.equal(pubOpinions.status, 200);
  assert.ok((pubOpinions.json?.items || []).some((x: any) => x.slug === opiniSlug), 'Published opini must appear on /api/public/opinions');

  // Detail access increments real viewsCount & draft returns 404
  const draftDetail = await requestApi(`/api/public/news/${encodeURIComponent(draftSlug)}`);
  assert.equal(draftDetail.status, 404);

  const opiniDetail = await requestApi(`/api/public/opinions/${encodeURIComponent(opiniSlug)}`);
  assert.equal(opiniDetail.status, 200);
  assert.equal(opiniDetail.json?.post?.canonicalContentType || opiniDetail.json?.canonicalContentType, 'opini');
  assert.ok(Number(opiniDetail.json?.post?.viewsCount || 0) >= 1);

  // Sitemap contains published /opini/:slug and /berita/:slug, but NEVER draftSlug
  const sitemapRes = await requestApi('/sitemap.xml');
  assert.equal(sitemapRes.status, 200);
  assert.ok(sitemapRes.text.includes(`/opini/${encodeURIComponent(opiniSlug)}`));
  assert.ok(sitemapRes.text.includes(`/berita/${encodeURIComponent(beritaASlug)}`));
  assert.ok(!sitemapRes.text.includes(draftSlug), 'Draft slug MUST NEVER appear in sitemap.xml');
});
