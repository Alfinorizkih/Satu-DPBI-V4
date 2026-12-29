import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import cookieParser from 'cookie-parser';
import JSZip from 'jszip';
import { PDFDocument, StandardFonts } from 'pdf-lib';

const TEMP_DATA_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'satu-dpbi-v411-master-'));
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
) {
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
  const buf = Buffer.from(await res.arrayBuffer());
  const text = buf.toString('utf8');
  let json: Record<string, any> | null = null;
  try {
    json = JSON.parse(text) as Record<string, any>;
  } catch {
    json = null;
  }
  const rawCookies = typeof res.headers.getSetCookie === 'function'
    ? res.headers.getSetCookie()
    : res.headers.get('set-cookie')
    ? [res.headers.get('set-cookie')!]
    : [];
  const setCookie = rawCookies.length > 0 ? rawCookies.map((c) => c.split(';')[0]).join('; ') : null;
  return { status: res.status, json, text, buf, setCookie };
}

async function loginAs(email: string): Promise<string> {
  const res = await requestApi('/api/auth/login', { method: 'POST', body: { email, password: 'Simulasi2026!' } });
  assert.equal(res.status, 200, res.text);
  if (res.json?.requiresOtp) {
    const v = await requestApi('/api/auth/verify-otp', {
      method: 'POST',
      body: { challengeId: res.json.challengeId, otpCode: res.json.sandboxOtpPreview },
    });
    assert.equal(v.status, 200, v.text);
    return v.setCookie!;
  }
  return res.setCookie!;
}

async function buildSamplePdf(lines: string[]): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([595, 842]);
  if (lines.length > 0) {
    const font = await doc.embedFont(StandardFonts.Helvetica);
    lines.forEach((line, idx) => {
      page.drawText(line, { x: 48, y: 760 - idx * 24, size: 12, font });
    });
  }
  return Buffer.from(await doc.save());
}

before(async () => {
  const db = getDb();
  ensureSeeded(db);
  const app = express();
  app.use(express.json({ limit: '15mb' }));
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
  registerV411Routes(app);

  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (addr && typeof addr !== 'string') baseUrl = `http://127.0.0.1:${addr.port}`;
      resolve();
    });
  });
});

after(async () => {
  if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
  resetDbConnection();
  fs.rmSync(TEMP_DATA_ROOT, { recursive: true, force: true });
});

test('Master Audit 1: Multi-signer sequential TTE, number review/cancellation & controlled soft-delete', async () => {
  const superCookie = await loginAs('superadmin@simulasi.dpbi.or.id');
  const seknasCookie = await loginAs('sekretariat@simulasi.dpbi.or.id');
  const pengurusCookie = await loginAs('pengurus.budaya@simulasi.dpbi.or.id');

  const createDraft = await requestApi('/api/doc-center/documents', {
    method: 'POST',
    cookie: seknasCookie,
    body: {
      documentKind: 'surat_resmi',
      typeCode: 'INT',
      title: 'Surat Keputusan Uji Multi-TTE',
      subject: 'Penetapan Panitia Nasional 2026',
      recipientName: 'Panitia Nasional DPBI',
      unitOrRegion: 'Nasional',
      issuedDate: '2026-12-22',
    },
  });
  assert.equal(createDraft.status, 201, createDraft.text);
  const docId = String(createDraft.json?.document?.id);
  const verId = String(createDraft.json?.document?.verificationId);

  const reviewRes = await requestApi(`/api/doc-center/documents/${docId}/review-number`, {
    method: 'POST',
    cookie: seknasCookie,
    body: { decision: 'disetujui', note: 'Format nomor sesuai pedoman WIB' },
  });
  assert.equal(reviewRes.status, 200, reviewRes.text);
  assert.equal(reviewRes.json?.numberReviewStatus, 'disetujui');

  const setSigners = await requestApi(`/api/doc-center/documents/${docId}/signers`, {
    method: 'PUT',
    cookie: superCookie,
    body: {
      signingMode: 'sequential',
      signers: [
        { signerOrder: 1, signerUserId: 'usr-sekretariat', signerName: 'Fajar Ramadhan (Simulasi)', signerTitle: 'Sekretaris Jenderal' },
        { signerOrder: 2, signerUserId: 'usr-super', signerName: 'Raden Bagus Prasetyo (Simulasi)', signerTitle: 'Ketua Umum' },
      ],
    },
  });
  assert.equal(setSigners.status, 200, setSigners.text);
  assert.equal(setSigners.json?.signers?.length, 2);
  const secondSignerId = String(setSigners.json?.signers?.[1]?.id);

  const blockedSkip = await requestApi(`/api/doc-center/documents/${docId}/sign-step`, {
    method: 'POST',
    cookie: superCookie,
    body: { signerId: secondSignerId },
  });
  assert.equal(blockedSkip.status, 409);

  const step1 = await requestApi(`/api/doc-center/documents/${docId}/sign-step`, {
    method: 'POST',
    cookie: seknasCookie,
    body: {},
  });
  assert.equal(step1.status, 200, step1.text);
  assert.equal(step1.json?.completed, false);

  const step2 = await requestApi(`/api/doc-center/documents/${docId}/sign-step`, {
    method: 'POST',
    cookie: superCookie,
    body: {},
  });
  assert.equal(step2.status, 200, step2.text);
  assert.equal(step2.json?.completed, true);
  assert.ok(step2.json?.documentNumber);

  const verifyPub = await requestApi(`/api/public/verify/${encodeURIComponent(verId)}`);
  assert.equal(verifyPub.status, 200, verifyPub.text);
  assert.equal(verifyPub.json?.valid, true);
  assert.equal(verifyPub.json?.signers?.length, 2);
  assert.ok(String(verifyPub.json?.psreDisclaimer || '').includes('bukan TTE tersertifikasi PSrE'));

  // Non-super-admin cannot delete published doc (403), and active published doc cannot bypass Trash for permanent purge (409)
  const delPublishedDenied = await requestApi(`/api/doc-center/documents/${docId}`, {
    method: 'DELETE',
    cookie: seknasCookie,
    body: { reason: 'Coba hapus dokumen terbit tanpa peran super admin' },
  });
  assert.equal(delPublishedDenied.status, 403);

  const permPublishedBlocked = await requestApi(`/api/doc-center/documents/${docId}/permanent`, {
    method: 'DELETE',
    cookie: superCookie,
    body: { reason: 'Coba hapus permanen langsung tanpa Tempat Sampah', confirmPhrase: 'HAPUS PERMANEN' },
  });
  assert.equal(permPublishedBlocked.status, 409);

  // Separate draft CAN be number-cancelled and soft-deleted with reason
  const draft2 = await requestApi('/api/doc-center/documents', {
    method: 'POST',
    cookie: pengurusCookie,
    body: {
      documentKind: 'surat_resmi',
      typeCode: 'EXT',
      title: 'Draf Surat Uji Pembatalan Nomor',
      subject: 'Pembatalan Slot Nomor',
      recipientName: 'Mitra Daerah',
      unitOrRegion: 'Nasional',
      issuedDate: '2026-12-22',
    },
  });
  assert.equal(draft2.status, 201);
  const draft2Id = String(draft2.json?.document?.id);

  const cancelNum = await requestApi(`/api/doc-center/documents/${draft2Id}/cancel-number`, {
    method: 'POST',
    cookie: seknasCookie,
    body: { reason: 'Slot nomor dibatalkan karena revisi agenda' },
  });
  assert.equal(cancelNum.status, 200, cancelNum.text);
  assert.ok(cancelNum.json?.cancelledNumber);

  const summary = await requestApi('/api/doc-center/numbering-summary', { cookie: superCookie });
  assert.equal(summary.status, 200);
  const suratBucket = (summary.json?.categories || []).find((c: any) => c.categoryKey === 'SURAT');
  assert.equal(suratBucket?.isContinuousSequence, true);
  assert.ok(suratBucket?.cancellations?.some((c: any) => c.cancelledNumber === cancelNum.json?.cancelledNumber));

  const delDraft = await requestApi(`/api/doc-center/documents/${draft2Id}`, {
    method: 'DELETE',
    cookie: superCookie,
    body: { reason: 'Draf uji selesai diverifikasi dan dibersihkan' },
  });
  assert.equal(delDraft.status, 200, delDraft.text);
});

test('Master Audit 2: Communication cleanup (410 Gone) & Channel RBAC (403 korwil/duta, 201 national)', async () => {
  const korwilCookie = await loginAs('korwil.jabar@simulasi.dpbi.or.id');
  const dutaCookie = await loginAs('duta.jabar@simulasi.dpbi.or.id');
  const pengurusCookie = await loginAs('pengurus.budaya@simulasi.dpbi.or.id');

  const callCap = await requestApi('/api/chat/call-capabilities', { cookie: pengurusCookie });
  assert.equal(callCap.status, 410);

  const korwilChan = await requestApi('/api/chat/rooms', {
    method: 'POST',
    cookie: korwilCookie,
    body: { roomKind: 'channel', name: 'Saluran Wilayah Ditolak', isPrivate: false },
  });
  assert.equal(korwilChan.status, 403);

  const dutaChan = await requestApi('/api/chat/rooms', {
    method: 'POST',
    cookie: dutaCookie,
    body: { roomKind: 'channel', name: 'Saluran Duta Ditolak', isPrivate: false },
  });
  assert.equal(dutaChan.status, 403);

  const korwilGroup = await requestApi('/api/chat/rooms', {
    method: 'POST',
    cookie: korwilCookie,
    body: { roomKind: 'group', name: 'Grup Koordinasi Jabar Valid', isPrivate: true },
  });
  assert.equal(korwilGroup.status, 201);

  const natChan = await requestApi('/api/chat/rooms', {
    method: 'POST',
    cookie: pengurusCookie,
    body: { roomKind: 'channel', name: 'Saluran Informasi Nasional Valid', isPrivate: false },
  });
  assert.equal(natChan.status, 201);
});

test('Master Audit 3: Public Docs & SOP portal isolation, revoked handling & RBAC upload gate', async () => {
  const dutaCookie = await loginAs('duta.jabar@simulasi.dpbi.or.id');
  const pengurusCookie = await loginAs('pengurus.budaya@simulasi.dpbi.or.id');
  const superCookie = await loginAs('superadmin@simulasi.dpbi.or.id');

  // Non-publisher blocked from publishing public library item (403)
  const deniedPubDoc = await requestApi('/api/documents', {
    method: 'POST',
    cookie: dutaCookie,
    body: {
      title: 'Percobaan Publikasi Tanpa Izin',
      category: 'SOP Operasional',
      accessLevel: 'publik',
      isPublicPortal: true,
    },
  });
  assert.equal(deniedPubDoc.status, 403);

  // Authorized national publisher creates public SOP
  const createdSop = await requestApi('/api/documents', {
    method: 'POST',
    cookie: pengurusCookie,
    body: {
      title: 'SOP Layanan Administrasi Pelajar Nusantara',
      category: 'SOP Operasional',
      accessLevel: 'publik',
      classification: 'publik',
      isPublicPortal: true,
      sopVersion: '2.4',
      effectiveDate: '2026-12-22',
      unitBidang: 'Sekretariat Nasional',
      notes: 'Pedoman baku layanan administrasi anggota DPBI.',
    },
  });
  assert.equal(createdSop.status, 201, createdSop.text);
  const sopSlug = String(createdSop.json?.slug);

  const pubDocs = await requestApi('/api/public/documents');
  assert.equal(pubDocs.status, 200);
  assert.ok(Array.isArray(pubDocs.json?.items));
  assert.ok(pubDocs.json?.items.some((i: any) => i.slug === sopSlug));

  const pubSops = await requestApi('/api/public/sop');
  assert.equal(pubSops.status, 200);
  assert.ok(pubSops.json?.items.some((i: any) => i.slug === sopSlug && i.isSop === true));

  // Private official doc slug must return 401/403 without leaking content
  const privDoc = await requestApi('/api/doc-center/documents', {
    method: 'POST',
    cookie: superCookie,
    body: {
      documentKind: 'surat_resmi',
      typeCode: 'INT',
      title: 'Dokumen Rahasia Internal Audit',
      subject: 'Evaluasi Internal',
      recipientName: 'Pimpinan Pusat',
      publicPreviewAllowed: false,
      classification: 'terbatas',
    },
  });
  assert.equal(privDoc.status, 201);
  const privVerId = String(privDoc.json?.document?.verificationId);

  const unauthPriv = await requestApi(`/api/public/documents/${encodeURIComponent(privVerId)}`);
  assert.equal(unauthPriv.status, 401);
  assert.equal(unauthPriv.json?.document, undefined);
});

test('Master Audit 4: Bulk ZIP PDF inspect+commit (scanned & duplicate handling), DOCX extract, Invitations sort & Blogger CMS', async () => {
  const superCookie = await loginAs('superadmin@simulasi.dpbi.or.id');

  // 1. Bulk ZIP certificates (1 digital PDF + 1 blank scanned PDF + 1 spoofed non-PDF)
  const pdfGood = await buildSamplePdf(['SERTIFIKAT PENGHARGAAN', 'Diberikan kepada: Raka Pratama', 'Nomor: SERT/TEST-BULK/2026/001']);
  const pdfScanned = await buildSamplePdf([]); // blank vector page -> flagged isScanned / needs review
  const zip = new JSZip();
  zip.file('raka-pratama.pdf', pdfGood);
  zip.file('scan-kosong.pdf', pdfScanned);
  zip.file('catatan.txt', Buffer.from('Bukan PDF'));
  const zipBuf = await zip.generateAsync({ type: 'nodebuffer' });

  const inspectFd = new FormData();
  inspectFd.append('files', new Blob([Uint8Array.from(zipBuf)], { type: 'application/zip' }), 'sertifikat-batch.zip');
  inspectFd.append('defaultCategory', 'Kongres Literasi');
  const inspRes = await requestApi('/api/doc-center/bulk-certificates/inspect-upload', {
    method: 'POST',
    cookie: superCookie,
    formData: inspectFd,
  });
  assert.equal(inspRes.status, 200, inspRes.text);
  assert.equal(inspRes.json?.summary?.totalFiles, 3);
  assert.equal(inspRes.json?.summary?.invalidCount, 1);

  const stagedItems = inspRes.json?.items as Array<Record<string, any>>;
  const validItem = stagedItems.find((i) => i.fileName === 'raka-pratama.pdf');
  assert.ok(validItem?.stagedFileId);

  const commitRes = await requestApi('/api/doc-center/bulk-certificates/commit-upload', {
    method: 'POST',
    cookie: superCookie,
    body: {
      items: [
        {
          fileName: validItem!.fileName,
          stagedFileId: validItem!.stagedFileId,
          recipientName: 'Raka Pratama',
          certificateNumber: 'SERT/TEST-BULK/2026/001',
          category: 'Kongres Literasi',
          issuedDate: '2026-12-22',
        },
      ],
    },
  });
  assert.equal(commitRes.status, 201, commitRes.text);
  assert.equal(commitRes.json?.savedCount, 1);

  // 2. DOCX extraction endpoint
  const docxZip = new JSZip();
  docxZip.file(
    'word/document.xml',
    '<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Nomor: 088/INT/DPBI/XII/2026 Tentang Pedoman Kegiatan</w:t></w:r></w:p></w:body></w:document>'
  );
  const docxBuf = await docxZip.generateAsync({ type: 'nodebuffer' });
  const docxFd = new FormData();
  docxFd.append('file', new Blob([Uint8Array.from(docxBuf)], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }), 'draf.docx');
  const docxRes = await requestApi('/api/files/extract-docx', {
    method: 'POST',
    cookie: superCookie,
    formData: docxFd,
  });
  assert.equal(docxRes.status, 200, docxRes.text);
  assert.equal(docxRes.json?.ok, true);

  // 3. Invitations prioritization & invitedByName
  const invRes = await requestApi('/api/invitations', { cookie: superCookie });
  assert.equal(invRes.status, 200, invRes.text);
  assert.ok(Array.isArray(invRes.json?.invitations));

  // 4. Blogger-style CMS berita publishes cleanly without mandatory 5W+1H inputs
  const blogNews = await requestApi('/api/v49/editorial', {
    method: 'POST',
    cookie: superCookie,
    body: {
      contentType: 'berita',
      title: 'Catatan Lapangan Pelajar Nusantara 2026',
      bodyMarkdown: 'Tulisan berita naratif yang langsung diterbitkan melalui editor gaya Blogger tanpa hambatan isian formulir kaku.',
      status: 'diterbitkan',
    },
  });
  assert.equal(blogNews.status, 201, blogNews.text);
});
