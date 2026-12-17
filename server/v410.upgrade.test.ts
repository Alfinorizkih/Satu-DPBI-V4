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

const TEMP_DATA_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'satu-dpbi-v410-upgrade-'));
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
const { sendTransactionalEmail } = await import('./email');
const { applyWatermarkToImageBuffer } = await import('./watermark');

let server: http.Server;
let baseUrl = '';

async function buildSamplePngBuffer(width = 480, height = 320): Promise<Buffer> {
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

async function buildSamplePdfBuffer(label = 'Dokumen Uji SATU DPBI v4.10.0'): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([595, 842]);
  page.drawText(label, { x: 50, y: 760, size: 15 });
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
    redirect?: RequestRedirect;
  } = {}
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
    redirect: options.redirect ?? 'follow',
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

test('v4.10.0 T1: App v4.10.0, 4-Step Partner Registration, Draft Restore, Status Lookup, Revision Loop, Suspension Revocation & Public Portfolio (Zero PII)', async () => {
  assert.equal(readAppVersion(), '4.10.0');
  const superCookie = await loginAs('superadmin@simulasi.dpbi.or.id');

  // 1. Upload registration documents (logo, legalitas, identitas PIC)
  const logoFd = new FormData();
  logoFd.append('docType', 'logo');
  logoFd.append('file', new Blob([new Uint8Array(await buildSamplePngBuffer(256, 256))], { type: 'image/png' }), 'logo-mitra.png');
  const logoUp = await requestApi('/api/partner-auth/upload-registration-doc', { method: 'POST', formData: logoFd });
  assert.equal(logoUp.status, 201, logoUp.text);
  const logoFileId = String(logoUp.json?.fileId);

  const legalFd = new FormData();
  legalFd.append('docType', 'legal_doc');
  legalFd.append('file', new Blob([new Uint8Array(await buildSamplePdfBuffer('Akta Yayasan v1'))], { type: 'application/pdf' }), 'akta.pdf');
  const legalUp = await requestApi('/api/partner-auth/upload-registration-doc', { method: 'POST', formData: legalFd });
  assert.equal(legalUp.status, 201, legalUp.text);
  const legalDocFileId = String(legalUp.json?.fileId);

  const picFd = new FormData();
  picFd.append('docType', 'identitas_pic');
  picFd.append('file', new Blob([new Uint8Array(await buildSamplePdfBuffer('Surat Tugas PIC'))], { type: 'application/pdf' }), 'pic-id.pdf');
  const picUp = await requestApi('/api/partner-auth/upload-registration-doc', { method: 'POST', formData: picFd });
  assert.equal(picUp.status, 201, picUp.text);
  const picIdFileId = String(picUp.json?.fileId);

  // 2. Save & restore registration draft
  const draftToken = 'draft-mitra-test-v410';
  const draftSave = await requestApi('/api/partner-auth/register-draft', {
    method: 'POST',
    body: {
      draftToken,
      email: 'sekretariat@pustakajabar.or.id',
      step: 3,
      payload: {
        organizationName: 'Yayasan Pustaka Jabar',
        organizationType: 'Yayasan',
        picName: 'Raden Dewi',
      },
    },
  });
  assert.equal(draftSave.status, 200, draftSave.text);

  const draftGet = await requestApi(`/api/partner-auth/register-draft?token=${encodeURIComponent(draftToken)}`);
  assert.equal(draftGet.status, 200, draftGet.text);
  assert.equal(draftGet.json?.step, 3);

  // 3. Submit 4-step registration wizard
  const regRes = await requestApi('/api/partner-auth/register', {
    method: 'POST',
    body: {
      wizardMode: true,
      draftToken,
      email: 'sekretariat@pustakajabar.or.id',
      password: 'MitraSecure2026!',
      organizationName: 'Yayasan Pustaka Jabar',
      organizationType: 'Yayasan',
      sector: 'Pendidikan & Literasi Budaya',
      provinceCode: '32',
      regency: 'Kota Bandung',
      institutionPhone: '0227123456',
      picName: 'Raden Dewi',
      picTitle: 'Direktur Kemitraan',
      picPhone: '081234567899',
      picRelationship: 'Penanggung Jawab Resmi',
      website: 'https://pustakajabar.or.id',
      address: 'Jl. Asia Afrika No. 45, Bandung',
      cooperationFocus: 'Literasi Aksara Daerah & Beasiswa Pelajar',
      organizationProfile: 'Lembaga nirlaba pelestari literasi pelajar Jawa Barat.',
      logoFileId,
      legalDocFileId,
      picIdFileId,
      consentPublicPortfolio: true,
      consents: {
        truthful: true,
        terms: true,
        dataProcessing: true,
        authorized: true,
      },
    },
  });
  assert.equal(regRes.status, 201, regRes.text);
  assert.equal(regRes.json?.requiresApproval, true);
  const regCode = String(regRes.json?.registrationCode);
  assert.ok(regCode.startsWith('MTR-'));
  const partnerId = String((regRes.json?.partner as Record<string, unknown>)?.id);

  // 4. Status lookup & login blocked before approval
  const statusCheck = await requestApi(
    `/api/partner-auth/registration-status?code=${encodeURIComponent(regCode)}&email=${encodeURIComponent('sekretariat@pustakajabar.or.id')}`
  );
  assert.equal(statusCheck.status, 200, statusCheck.text);
  assert.equal(statusCheck.json?.status, 'menunggu_verifikasi');

  const blockedLogin = await requestApi('/api/partner-auth/login', {
    method: 'POST',
    body: { email: 'sekretariat@pustakajabar.or.id', password: 'MitraSecure2026!' },
  });
  assert.equal(blockedLogin.status, 403);

  // 5. Admin requests revision (perlu_perbaikan) -> Partner resubmits -> Admin approves
  const reqFix = await requestApi(`/api/v49/partners/${partnerId}/verify-action`, {
    method: 'POST',
    cookie: superCookie,
    body: { action: 'perlu_perbaikan', note: 'Mohon perbarui ringkasan fokus kerja sama secara spesifik.' },
  });
  assert.equal(reqFix.status, 200, reqFix.text);
  assert.equal((reqFix.json?.partner as Record<string, unknown>)?.status, 'perlu_perbaikan');

  const resubmit = await requestApi('/api/partner-auth/revision-resubmit', {
    method: 'POST',
    body: {
      email: 'sekretariat@pustakajabar.or.id',
      password: 'MitraSecure2026!',
      registrationCode: regCode,
      organizationProfile: 'Lembaga nirlaba resmi literasi & beasiswa budaya pelajar Jawa Barat sejak 2018.',
      revisionNote: 'Profil organisasi telah diperjelas sesuai arahan Sekretariat Nasional.',
    },
  });
  assert.equal(resubmit.status, 200, resubmit.text);
  assert.equal(resubmit.json?.status, 'menunggu_verifikasi');

  const approve = await requestApi(`/api/v49/partners/${partnerId}/verify-action`, {
    method: 'POST',
    cookie: superCookie,
    body: { action: 'setujui', note: 'Seluruh dokumen legalitas dan identitas PIC terverifikasi sah.' },
  });
  assert.equal(approve.status, 200, approve.text);
  assert.equal((approve.json?.partner as Record<string, unknown>)?.status, 'aktif');

  // 6. Active partner logs in and uploads versioned document (v2)
  const partnerLogin = await requestApi('/api/partner-auth/login', {
    method: 'POST',
    body: { email: 'sekretariat@pustakajabar.or.id', password: 'MitraSecure2026!' },
  });
  assert.equal(partnerLogin.status, 200, partnerLogin.text);
  const partnerCookie = partnerLogin.setCookie!;
  assert.ok(partnerCookie);

  const v2UpFd = new FormData();
  v2UpFd.append('assetKind', 'legal_doc');
  v2UpFd.append('file', new Blob([new Uint8Array(await buildSamplePdfBuffer('Akta Yayasan v2'))], { type: 'application/pdf' }), 'akta-v2.pdf');
  const v2Asset = await requestApi('/api/partner/upload-asset', { method: 'POST', cookie: partnerCookie, formData: v2UpFd });
  assert.equal(v2Asset.status, 201, v2Asset.text);

  const docCreate = await requestApi('/api/partner/documents', {
    method: 'POST',
    cookie: partnerCookie,
    body: {
      fileId: v2Asset.json?.fileId,
      docType: 'legalitas_institusi',
      title: 'Akta Notaris Pembaruan 2026',
      expiresAt: '2028-12-31',
    },
  });
  assert.equal(docCreate.status, 201, docCreate.text);
  assert.equal(docCreate.json?.versionNumber, 2);

  // 7. Public Partner Portfolio & Zero-PII check
  const portCfg = await requestApi(`/api/v49/partners/${partnerId}/portfolio`, {
    method: 'PATCH',
    cookie: superCookie,
    body: {
      portfolioVisible: true,
      portfolioSortOrder: 5,
      portfolioCategory: 'Pendidikan & Literasi',
      cooperationFocus: 'Beasiswa Pelajar Daerah',
    },
  });
  assert.equal(portCfg.status, 200, portCfg.text);

  const pubList = await requestApi('/api/public/partners');
  assert.equal(pubList.status, 200, pubList.text);
  const partners = (pubList.json?.partners || []) as Record<string, unknown>[];
  const foundPub = partners.find((p) => p.id === partnerId);
  assert.ok(foundPub, 'Approved & portfolio-visible partner must appear in public carousel');
  assert.equal(foundPub.email, undefined);
  assert.equal(foundPub.picPhone, undefined);
  assert.equal(foundPub.picTitle, undefined);

  const pubDetail = await requestApi(`/api/public/partners/${partnerId}`);
  assert.equal(pubDetail.status, 200, pubDetail.text);
  const detailObj = pubDetail.json?.partner as Record<string, unknown>;
  assert.equal(detailObj.organizationName, 'Yayasan Pustaka Jabar');
  assert.equal(detailObj.email, undefined);
  assert.equal(detailObj.picPhone, undefined);

  const logoRes = await requestApi(`/api/public/partners/logo/${logoFileId}`);
  assert.equal(logoRes.status, 200);
  assert.equal(logoRes.headers.get('content-type'), 'image/png');

  // 8. Admin suspends partner -> active session is immediately revoked
  const suspendRes = await requestApi(`/api/v49/partners/${partnerId}/verify-action`, {
    method: 'POST',
    cookie: superCookie,
    body: { action: 'tangguhkan', note: 'Evaluasi kepatuhan administratif tahunan.' },
  });
  assert.equal(suspendRes.status, 200, suspendRes.text);

  const dashAfterSuspend = await requestApi('/api/partner/dashboard', { cookie: partnerCookie });
  assert.equal(dashAfterSuspend.status, 401);

  const sessionAfterSuspend = await requestApi('/api/partner-auth/session', { cookie: partnerCookie });
  assert.equal(sessionAfterSuspend.json?.authenticated, false);
});

test('v4.10.0 T2: Editorial Opini Content Type, Comment Edit Audit History & Parent Reply Notification', async () => {
  const superCookie = await loginAs('superadmin@simulasi.dpbi.or.id');
  const dutaJabarCookie = await loginAs('duta.jabar@simulasi.dpbi.or.id');
  const dutaJatengCookie = await loginAs('duta.jateng@simulasi.dpbi.or.id');

  const createOpini = await requestApi('/api/v49/editorial', {
    method: 'POST',
    cookie: superCookie,
    body: {
      contentType: 'opini',
      title: 'Mengapa Pelajar Daerah Perlu Ruang Ekspresi Budaya Mandiri',
      subtitle: 'Catatan kritis mengenai ekosistem literasi daerah dan diplomasi siswa.',
      category: 'Opini Pelajar',
      bodyMarkdown: '## Pendahuluan\n\nPelajar di berbagai provinsi memiliki kekayaan tradisi yang sering terpinggirkan oleh arus konten instan. Ruang kurasi yang sehat memungkinkan dialog lintas budaya berjalan setara.',
      commentsEnabled: true,
      ratingsEnabled: true,
      status: 'diterbitkan',
    },
  });
  assert.equal(createOpini.status, 201, createOpini.text);
  const postId = String(createOpini.json?.id);
  const slug = String(createOpini.json?.slug);
  assert.ok(postId.startsWith('opn-'));

  const listOpini = await requestApi('/api/public/editorial?type=opini');
  assert.equal(listOpini.status, 200, listOpini.text);
  const items = (listOpini.json?.items || []) as Record<string, unknown>[];
  assert.ok(items.some((p) => p.id === postId && p.contentType === 'opini'));

  const detailOpini = await requestApi(`/api/public/opinions/${encodeURIComponent(slug)}`);
  assert.equal(detailOpini.status, 200, detailOpini.text);
  assert.equal((detailOpini.json?.post as Record<string, unknown>)?.contentType, 'opini');

  // Duta Jabar adds comment and edits it
  const cmtCreate = await requestApi(`/api/public/editorial/${postId}/comments`, {
    method: 'POST',
    cookie: dutaJabarCookie,
    body: { body: 'Tulisan opini ini sangat relevan dengan kondisi komunitas literasi di Bandung.' },
  });
  assert.equal(cmtCreate.status, 201, cmtCreate.text);
  const commentId = String(cmtCreate.json?.id);

  const cmtEdit = await requestApi(`/api/public/editorial/comments/${commentId}`, {
    method: 'PATCH',
    cookie: dutaJabarCookie,
    body: { body: 'Tulisan opini ini sangat relevan dengan program literasi sekolah di Jawa Barat.' },
  });
  assert.equal(cmtEdit.status, 200, cmtEdit.text);
  assert.ok(cmtEdit.json?.editedAt);

  const cmtHistory = await requestApi(`/api/v49/editorial/comments/${commentId}/history`, { cookie: superCookie });
  assert.equal(cmtHistory.status, 200, cmtHistory.text);
  const histRows = (cmtHistory.json?.history || []) as Record<string, unknown>[];
  assert.ok(histRows.some((h) => h.action === 'diedit' && String(h.afterBody).includes('Jawa Barat')));

  // Duta Jateng replies -> triggers in-app notification for Duta Jabar
  const replyRes = await requestApi(`/api/public/editorial/${postId}/comments`, {
    method: 'POST',
    cookie: dutaJatengCookie,
    body: {
      parentCommentId: commentId,
      body: 'Setuju sekali, di Jawa Tengah kami juga mengaitkan literasi dengan teater pelajar.',
    },
  });
  assert.equal(replyRes.status, 201, replyRes.text);

  const jabarNotif = await requestApi('/api/notifications', { cookie: dutaJabarCookie });
  assert.equal(jabarNotif.status, 200, jabarNotif.text);
  const notifs = (jabarNotif.json?.notifications || []) as Record<string, unknown>[];
  assert.ok(notifs.some((n) => String(n.title).includes('Balasan Baru atas Komentar Anda')));
});

test('v4.10.0 T3: Promotional Email Channel, Unsubscribe Isolation, Frequency Cap & Safe Click Redirect', async () => {
  const superCookie = await loginAs('superadmin@simulasi.dpbi.or.id');
  const db = getDb();

  // 1. Send promo email to duta.jateng -> creates promotional_email_preferences token
  const promoFirst = await requestApi('/api/email/promo/send', {
    method: 'POST',
    cookie: superCookie,
    body: {
      title: 'Rekomendasi Publikasi Pilihan Pekan Ini',
      subject: 'Baca Artikel & Opini Pelajar Terbaru di SATU DPBI',
      bodyText: 'Temukan ringkasan kegiatan budaya pelajar dan panduan program pekan ini.',
      sourceContentType: 'artikel',
      tautan: '/artikel',
      actionMode: 'send_now',
      audienceFilter: {
        mode: 'bulk',
        manualEmails: ['duta.jateng@simulasi.dpbi.or.id', 'duta.jabar@simulasi.dpbi.or.id'],
      },
    },
  });
  assert.equal(promoFirst.status, 201, promoFirst.text);
  assert.equal(promoFirst.json?.sentCount, 2);
  const campaignId = String(promoFirst.json?.campaignId);

  const prefRow = db
    .prepare('SELECT unsubscribe_token, opt_in_promo FROM promotional_email_preferences WHERE LOWER(email) = ? LIMIT 1')
    .get('duta.jateng@simulasi.dpbi.or.id') as { unsubscribe_token: string; opt_in_promo: number } | undefined;
  assert.ok(prefRow?.unsubscribe_token);
  assert.equal(prefRow?.opt_in_promo, 1);

  // 2. Unsubscribe lookup & opt-out
  const unsubLookup = await requestApi(`/api/public/email/unsubscribe?token=${encodeURIComponent(prefRow!.unsubscribe_token)}`);
  assert.equal(unsubLookup.status, 200, unsubLookup.text);
  assert.equal(unsubLookup.json?.optInPromo, true);

  const unsubPost = await requestApi('/api/public/email/unsubscribe', {
    method: 'POST',
    body: { token: prefRow!.unsubscribe_token, optIn: false, reason: 'Ingin fokus menerima email tugas resmi saja.' },
  });
  assert.equal(unsubPost.status, 200, unsubPost.text);
  assert.equal(unsubPost.json?.optInPromo, false);

  // 3. Targeting opted-out recipient for promo is excluded; 24h cap blocks immediate resend to duta.jabar
  const promoOptOutBlocked = await requestApi('/api/email/promo/send', {
    method: 'POST',
    cookie: superCookie,
    body: {
      subject: 'Promosi Kedua ke Penerima Opt-Out',
      bodyText: 'Pesan promosi tidak boleh terkirim ke pengguna opt-out.',
      actionMode: 'send_now',
      audienceFilter: { mode: 'bulk', manualEmails: ['duta.jateng@simulasi.dpbi.or.id'] },
    },
  });
  assert.equal(promoOptOutBlocked.status, 400);

  const promoCapped = await requestApi('/api/email/promo/send', {
    method: 'POST',
    cookie: superCookie,
    body: {
      subject: 'Promosi Ulang Cepat (Harus Terblokir Cap 24 Jam)',
      bodyText: 'Konten uji frequency cap 24 jam.',
      actionMode: 'send_now',
      audienceFilter: { mode: 'bulk', manualEmails: ['duta.jabar@simulasi.dpbi.or.id'] },
    },
  });
  assert.equal(promoCapped.status, 400);

  // 4. Transactional OTP / security email MUST still be sent to the opted-out recipient
  const txRes = await sendTransactionalEmail(db, {
    templateCode: 'otp_verifikasi',
    toEmail: 'duta.jateng@simulasi.dpbi.or.id',
    toName: 'Duta Jateng',
    kodeOtp: '849201',
    fallbackSubject: '[SATU DPBI] Kode OTP Masuk Anda: 849201',
    fallbackBody: 'Gunakan kode OTP {{kode_otp}} untuk masuk.',
  });
  assert.equal(txRes.ok, true);
  const txLog = db
    .prepare("SELECT status, subject_rendered, body_rendered FROM email_logs WHERE LOWER(recipient_email) = 'duta.jateng@simulasi.dpbi.or.id' ORDER BY created_at DESC LIMIT 1")
    .get() as { status: string; subject_rendered: string; body_rendered: string } | undefined;
  assert.ok(
    txLog && `${txLog.subject_rendered}\n${txLog.body_rendered}`.includes('849201'),
    'Transactional email log must be created even when promotional email is opted out'
  );

  // 5. Open-redirect protection + click counter on promo tracking
  const evilRedirect = await requestApi(`/api/public/email/click/${campaignId}/log-test?url=${encodeURIComponent('https://evil.example/steal')}`, {
    redirect: 'manual',
  });
  assert.equal(evilRedirect.status, 302);
  assert.equal(evilRedirect.headers.get('location'), '/');

  const safeRedirect = await requestApi(`/api/public/email/click/${campaignId}/log-test?url=${encodeURIComponent('/artikel')}`, {
    redirect: 'manual',
  });
  assert.equal(safeRedirect.status, 302);
  assert.equal(safeRedirect.headers.get('location'), '/artikel');

  const clickRow = db.prepare('SELECT click_count FROM email_campaigns WHERE id = ?').get(campaignId) as { click_count: number };
  assert.ok(Number(clickRow.click_count) >= 2);
});

test('v4.10.0 T4: Dynamic Form 410 Gone State, Draft Save/Restore & Revision History', async () => {
  const superCookie = await loginAs('superadmin@simulasi.dpbi.or.id');

  const formCreate = await requestApi('/api/v49/forms', {
    method: 'POST',
    cookie: superCookie,
    body: {
      title: 'Pendaftaran Jambore Pelajar Berbudaya 2026',
      description: 'Formulir seleksi delegasi daerah.',
      visibilityMode: 'publik',
      status: 'aktif',
      allowDraft: true,
      fields: [
        { id: 'f_nama', label: 'Nama Lengkap', type: 'text', required: true },
        { id: 'f_asal', label: 'Asal Sekolah', type: 'text', required: true },
      ],
    },
  });
  assert.equal(formCreate.status, 201, formCreate.text);
  const formId = String(formCreate.json?.id);
  const slug = String(formCreate.json?.slug);

  const draftSave = await requestApi(`/api/public/forms/${encodeURIComponent(slug)}/draft`, {
    method: 'POST',
    body: {
      draftKey: 'jambore-draft-key-01',
      applicantName: 'Nadia Kusuma',
      applicantEmail: 'nadia@pelajar.id',
      answers: { f_nama: 'Nadia Kusuma', f_asal: 'SMAN 3 Bandung' },
    },
  });
  assert.equal(draftSave.status, 200, draftSave.text);

  const draftGet = await requestApi(`/api/public/forms/${encodeURIComponent(slug)}/draft?draftKey=jambore-draft-key-01`);
  assert.equal(draftGet.status, 200, draftGet.text);
  assert.equal((draftGet.json?.draft as Record<string, unknown>)?.applicantName, 'Nadia Kusuma');

  // Close the form -> creates v2 revision and forces 410 Gone publicly
  const closeRes = await requestApi(`/api/v49/forms/${formId}`, {
    method: 'PATCH',
    cookie: superCookie,
    body: {
      status: 'ditutup',
      closedMessage: 'Masa pendaftaran Jambore 2026 telah berakhir resmi.',
      changeNote: 'Penutupan formulir setelah kuota terpenuhi.',
    },
  });
  assert.equal(closeRes.status, 200, closeRes.text);

  const revRes = await requestApi(`/api/v49/forms/${formId}/revisions`, { cookie: superCookie });
  assert.equal(revRes.status, 200, revRes.text);
  const revs = (revRes.json?.revisions || []) as Record<string, unknown>[];
  assert.ok(revs.length >= 2);
  assert.equal(revs[0].versionNumber, 2);

  const pubClosed = await requestApi(`/api/public/forms/${encodeURIComponent(slug)}`);
  assert.equal(pubClosed.status, 410, pubClosed.text);
  assert.equal(pubClosed.json?.formClosed, true);

  const subClosed = await requestApi(`/api/public/forms/${encodeURIComponent(slug)}/submit`, {
    method: 'POST',
    body: { applicantName: 'Terlambat', applicantEmail: 'late@pelajar.id', answers: { f_nama: 'Terlambat', f_asal: 'SMA' } },
  });
  assert.equal(subClosed.status, 410);
});

test('v4.10.0 T5: Gallery Monochrome Logo-Only Watermark Enforcement & Distinct Sharp Output', async () => {
  const superCookie = await loginAs('superadmin@simulasi.dpbi.or.id');
  const db = getDb();

  const wmSave = await requestApi('/api/v49/gallery/watermark', {
    method: 'PUT',
    cookie: superCookie,
    body: {
      enabled: true,
      text: 'TEKS INI HARUS DIKOSONGKAN',
      position: 'bottom-right',
      opacity: 0.42,
      logoScale: 0.12,
      margin: 20,
    },
  });
  assert.equal(wmSave.status, 200, wmSave.text);
  assert.equal((wmSave.json?.config as Record<string, unknown>)?.text, '');

  const srcBuf = await buildSamplePngBuffer(800, 500);
  const plain = await applyWatermarkToImageBuffer(srcBuf, { enabled: false }, { db, outputFormat: 'png' });
  const marked = await applyWatermarkToImageBuffer(srcBuf, { enabled: true, position: 'bottom-right', logoScale: 0.14, opacity: 0.5 }, { db, outputFormat: 'png' });
  assert.equal(marked.mimeType, 'image/png');
  assert.notDeepEqual(marked.buffer, plain.buffer, 'Watermarked PNG must differ from unwatermarked image');
});

test('v4.10.0 T6: Korwil Coordination Hub 5 Sections & Cross-Province RBAC Guard', async () => {
  const korwilJabar = await loginAs('korwil.jabar@simulasi.dpbi.or.id');
  const superCookie = await loginAs('superadmin@simulasi.dpbi.or.id');
  const dutaJabar = await loginAs('duta.jabar@simulasi.dpbi.or.id');

  const hubJabar = await requestApi('/api/v47/korwil-hub', { cookie: korwilJabar });
  assert.equal(hubJabar.status, 200, hubJabar.text);
  assert.ok(hubJabar.json?.ringkasanWilayah);
  assert.ok(hubJabar.json?.pusatPemeriksaan);
  assert.ok(hubJabar.json?.pusatKoordinasi);
  assert.ok(hubJabar.json?.pemantauanWilayah);
  assert.ok(hubJabar.json?.agendaRapat);

  const crossProv = await requestApi('/api/v47/korwil-hub?provinceCode=35', { cookie: korwilJabar });
  assert.equal(crossProv.status, 403);

  const dutaDenied = await requestApi('/api/v47/korwil-hub', { cookie: dutaJabar });
  assert.equal(dutaDenied.status, 403);

  const superView = await requestApi('/api/v47/korwil-hub?provinceCode=32', { cookie: superCookie });
  assert.equal(superView.status, 200);
});

test('v4.10.0 T7: Tasks 8-Stage Lifecycle, Revision Note Validation, Audit History & Deadline Reminders', async () => {
  const superCookie = await loginAs('superadmin@simulasi.dpbi.or.id');
  const dutaJabarCookie = await loginAs('duta.jabar@simulasi.dpbi.or.id');
  const db = getDb();

  const dutaRow = db.prepare("SELECT id FROM users WHERE LOWER(email) = 'duta.jabar@simulasi.dpbi.or.id' LIMIT 1").get() as { id: string };
  const tomorrow = new Date(Date.now() + 24 * 3600_000).toISOString().slice(0, 10);

  const createDraft = await requestApi('/api/tasks', {
    method: 'POST',
    cookie: superCookie,
    body: {
      title: 'Pendataan Sanggar Pelajar Bandung',
      description: 'Himpun daftar aktif sanggar budaya pelajar tingkat SMA.',
      instructions: 'Gunakan format tabel resmi dan sertakan foto kegiatan.',
      completionIndicator: 'Minimal 5 sanggar terverifikasi diunggah.',
      priority: 'tinggi',
      deadline: tomorrow,
      provinceCode: '32',
      assigneeId: dutaRow.id,
      asDraft: true,
    },
  });
  assert.equal(createDraft.status, 201, createDraft.text);
  assert.equal(createDraft.json?.status, 'draf');
  const taskId = String(createDraft.json?.id);

  // draf -> diterbitkan -> diterima -> dikerjakan -> menunggu_pemeriksaan
  for (const [cookie, toStatus, extra] of [
    [superCookie, 'diterbitkan', { note: 'Tugas diterbitkan secara resmi.' }],
    [dutaJabarCookie, 'diterima', { note: 'Siap dilaksanakan minggu ini.' }],
    [dutaJabarCookie, 'dikerjakan', { note: 'Pengumpulan data lapangan dimulai.' }],
    [dutaJabarCookie, 'menunggu_pemeriksaan', { evidenceNote: '5 sanggar sudah didokumentasikan.' }],
  ] as const) {
    const tr = await requestApi(`/api/tasks/${taskId}/transition`, {
      method: 'POST',
      cookie,
      body: { toStatus, ...extra },
    });
    assert.equal(tr.status, 200, `Transition to ${toStatus} failed: ${tr.text}`);
  }

  // Trigger deadline reminder while task is active
  const remindRes = await requestApi('/api/tasks/send-deadline-reminders', { method: 'POST', cookie: superCookie });
  assert.equal(remindRes.status, 200, remindRes.text);
  assert.ok(Number(remindRes.json?.remindedCount) >= 1);

  // Short revision note rejected (422)
  const shortRev = await requestApi(`/api/tasks/${taskId}/transition`, {
    method: 'POST',
    cookie: superCookie,
    body: { toStatus: 'perlu_revisi', note: 'kur' },
  });
  assert.equal(shortRev.status, 422);

  // Valid revision -> resubmit -> assignee cannot self-approve (403) -> superAdmin approves -> archive
  const okRev = await requestApi(`/api/tasks/${taskId}/transition`, {
    method: 'POST',
    cookie: superCookie,
    body: { toStatus: 'perlu_revisi', note: 'Tambahkan kontak resmi pembina masing-masing sanggar.' },
  });
  assert.equal(okRev.status, 200);

  const resubmit = await requestApi(`/api/tasks/${taskId}/transition`, {
    method: 'POST',
    cookie: dutaJabarCookie,
    body: { toStatus: 'menunggu_pemeriksaan', evidenceNote: 'Kontak pembina telah dilengkapi.' },
  });
  assert.equal(resubmit.status, 200);

  const selfApprove = await requestApi(`/api/tasks/${taskId}/transition`, {
    method: 'POST',
    cookie: dutaJabarCookie,
    body: { toStatus: 'selesai' },
  });
  assert.equal(selfApprove.status, 403);

  const approveTask = await requestApi(`/api/tasks/${taskId}/transition`, {
    method: 'POST',
    cookie: superCookie,
    body: { toStatus: 'selesai', note: 'Lengkap dan disetujui.' },
  });
  assert.equal(approveTask.status, 200);

  const archiveTask = await requestApi(`/api/tasks/${taskId}/transition`, {
    method: 'POST',
    cookie: superCookie,
    body: { toStatus: 'diarsipkan', note: 'Tugas diarsipkan pasca penyelesaian.' },
  });
  assert.equal(archiveTask.status, 200);

  const histRes = await requestApi(`/api/tasks/${taskId}/history`, { cookie: superCookie });
  assert.equal(histRes.status, 200, histRes.text);
  const hist = (histRes.json?.history || []) as Record<string, unknown>[];
  assert.ok(hist.length >= 8);
});

test('v4.10.0 T8: Calendar Visibility Isolation, Partnership Expiry Items & Help Article Versioning', async () => {
  const superCookie = await loginAs('superadmin@simulasi.dpbi.or.id');

  const privEv = await requestApi('/api/calendar', {
    method: 'POST',
    cookie: superCookie,
    body: {
      title: 'Rapat Evaluasi Internal Keuangan',
      category: 'Rapat Internal',
      startAt: '2026-12-20T10:00',
      visibility: 'internal',
    },
  });
  assert.equal(privEv.status, 201, privEv.text);

  const pubEv = await requestApi('/api/calendar', {
    method: 'POST',
    cookie: superCookie,
    body: {
      title: 'Festival Budaya Pelajar Terbuka 2026',
      category: 'Kegiatan Publik',
      startAt: '2026-12-22T09:00',
      visibility: 'publik',
    },
  });
  assert.equal(pubEv.status, 201, pubEv.text);

  const pubCal = await requestApi('/api/public/calendar');
  assert.equal(pubCal.status, 200, pubCal.text);
  const pubEvents = (pubCal.json?.events || []) as Record<string, unknown>[];
  assert.ok(pubEvents.some((e) => e.id === pubEv.json?.id));
  assert.ok(!pubEvents.some((e) => e.id === privEv.json?.id), 'Internal calendar events must never leak to /api/public/calendar');

  const intCal = await requestApi('/api/calendar?includeExpiries=1', { cookie: superCookie });
  assert.equal(intCal.status, 200, intCal.text);
  assert.ok(Array.isArray(intCal.json?.expiryItems));

  // Help article versioning
  const helpCreate = await requestApi('/api/help-articles', {
    method: 'POST',
    cookie: superCookie,
    body: {
      title: 'Panduan Alur Tugas 8-Tahap',
      category: 'Tata Kelola',
      roleTarget: 'semua',
      summary: 'Ringkasan alur tugas baru v4.10.0',
      content: 'Setiap tugas bergerak dari draf hingga arsip dengan jejak audit lengkap.',
    },
  });
  assert.equal(helpCreate.status, 201, helpCreate.text);
  assert.equal(helpCreate.json?.version, 1);
  const helpId = String(helpCreate.json?.id);

  const helpUpdate = await requestApi(`/api/help-articles/${helpId}`, {
    method: 'PATCH',
    cookie: superCookie,
    body: {
      summary: 'Ringkasan alur tugas diperbarui v2',
      isOutdated: true,
    },
  });
  assert.equal(helpUpdate.status, 200, helpUpdate.text);
  assert.equal(helpUpdate.json?.version, 2);
});
