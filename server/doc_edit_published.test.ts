import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test, { after, before } from 'node:test';
import cookieParser from 'cookie-parser';
import express from 'express';
import { PDFDocument, StandardFonts } from 'pdf-lib';

const TEMP_DATA_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'satu-dpbi-edit-pub-test-'));
process.env.DEMO_MODE = 'true';
process.env.NODE_ENV = 'test';
process.env.SATU_DPBI_DATA_ROOT = TEMP_DATA_ROOT;

const { getDb, resetDbConnection } = await import('./db');
const { ensureOfficialDemoPdfFiles, ensureSeeded } = await import('./seed');
const { registerCoreRoutes } = await import('./routes');
const { registerModuleRoutes } = await import('./routes_modules');
const { registerWorkflowAndEmailRoutes } = await import('./routes_workflow_email');
const { registerProgramAndCorrespondenceRoutes } = await import('./routes_programs_correspondence');
const { registerAddendumRoutes } = await import('./routes_addendum');
const { registerDocVerifyRoutes } = await import('./routes_doc_verify');
const { requireNotInMaintenance, requireSafeOrigin } = await import('./security');

let server: http.Server;
let baseUrl = '';

async function requestRaw(
  urlPath: string,
  options: {
    method?: string;
    cookie?: string;
    body?: unknown;
    headers?: Record<string, string>;
  } = {}
) {
  const headers: Record<string, string> = { ...(options.headers || {}) };
  if (options.cookie) headers.cookie = options.cookie;
  let body: BodyInit | undefined;
  if (options.body instanceof FormData) {
    body = options.body;
  } else if (options.body !== undefined) {
    headers['content-type'] = 'application/json';
    body = JSON.stringify(options.body);
  }
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method: options.method || 'GET',
    headers,
    body,
    redirect: 'manual',
  });
  const buf = Buffer.from(await res.arrayBuffer());
  const text = buf.toString('utf8');
  let json: Record<string, unknown> | null = null;
  try {
    json = JSON.parse(text) as Record<string, unknown>;
  } catch {
    json = null;
  }
  const rawSetCookies =
    typeof (res.headers as unknown as { getSetCookie?: () => string[] }).getSetCookie === 'function'
      ? (res.headers as unknown as { getSetCookie: () => string[] }).getSetCookie()
      : res.headers.get('set-cookie')
      ? [res.headers.get('set-cookie')!]
      : [];
  const cookies = rawSetCookies.map((c) => c.split(';')[0]).filter(Boolean);
  return { status: res.status, buf, text, json, setCookie: cookies[0] || null };
}

async function loginAs(email: string, password = 'Simulasi2026!'): Promise<string> {
  const res = await requestRaw('/api/auth/login', {
    method: 'POST',
    body: { email, password },
  });
  assert.equal(res.status, 200, `Login failed for ${email}: ${res.text}`);
  if (res.json?.requiresOtp) {
    const verifyRes = await requestRaw('/api/auth/verify-otp', {
      method: 'POST',
      body: {
        challengeId: String(res.json.challengeId || ''),
        otpCode: String(res.json.sandboxOtpPreview || ''),
      },
    });
    assert.equal(verifyRes.status, 200, `OTP failed: ${verifyRes.text}`);
    assert.ok(verifyRes.setCookie);
    return verifyRes.setCookie!;
  }
  assert.ok(res.setCookie);
  return res.setCookie!;
}

async function buildSamplePdfBuffer(lines: string | string[]): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([595.28, 841.89]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const arr = Array.isArray(lines) ? lines : [lines];
  arr.forEach((line, idx) => {
    page.drawText(line, { x: 48, y: 760 - idx * 20, size: 12, font });
  });
  const bytes = await doc.save();
  return Buffer.from(bytes);
}

before(async () => {
  const db = getDb();
  ensureSeeded(db);
  await ensureOfficialDemoPdfFiles(db);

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

  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (addr && typeof addr === 'object') {
        baseUrl = `http://127.0.0.1:${addr.port}`;
      }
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

test('Super Admin can edit a published document while preserving document_number & verification_id and updating SHA-256 + audit log', async () => {
  const superCookie = await loginAs('superadmin@simulasi.dpbi.or.id');
  const dutaCookie = await loginAs('duta.jabar@simulasi.dpbi.or.id');

  // 1. Create and publish an official document
  const createRes = await requestRaw('/api/doc-center/documents', {
    method: 'POST',
    cookie: superCookie,
    body: {
      documentKind: 'surat_tugas',
      title: 'Surat Tugas Awal Sebelum Koreksi',
      subject: 'Kunjungan Budaya Jawa Barat',
      recipientName: 'Siti Aisyah',
      unitOrRegion: 'Nasional',
      submitImmediately: true,
    },
  });
  assert.equal(createRes.status, 201, createRes.text);
  const createdDoc = createRes.json?.document as Record<string, unknown>;
  const docId = String(createdDoc.id);

  const approveRes = await requestRaw(`/api/doc-center/documents/${docId}/approve`, {
    method: 'POST',
    cookie: superCookie,
    body: { inspectedPreview: true, trustLevel: 'satu_dpbi_internal_tte' },
  });
  assert.equal(approveRes.status, 200, approveRes.text);
  const publishedDoc = approveRes.json?.document as Record<string, unknown>;
  const origDocNumber = String(publishedDoc.documentNumber);
  const origVerId = String(publishedDoc.verificationId);
  const origSha = String(publishedDoc.finalPdfSha256);
  const origVersion = Number(publishedDoc.currentVersion);
  assert.ok(origDocNumber.length > 5);
  assert.ok(origVerId.length >= 6);

  // 2. Non-Super-Admin must receive 403
  const forbiddenRes = await requestRaw(`/api/doc-center/documents/${docId}/edit-published`, {
    method: 'PATCH',
    cookie: dutaCookie,
    body: { title: 'Tidak Berwenang', editReason: 'Mencoba ubah ilegal' },
  });
  assert.equal(forbiddenRes.status, 403);

  // 3. Missing/short editReason must return 422
  const invalidReasonRes = await requestRaw(`/api/doc-center/documents/${docId}/edit-published`, {
    method: 'PATCH',
    cookie: superCookie,
    body: { title: 'Judul Valid', editReason: 'abc' },
  });
  assert.equal(invalidReasonRes.status, 422);

  // 4. Super Admin updates metadata/content on template-backed published document
  const editRes = await requestRaw(`/api/doc-center/documents/${docId}/edit-published`, {
    method: 'PATCH',
    cookie: superCookie,
    body: {
      title: 'Surat Tugas Final Setelah Ralat Resmi',
      subject: 'Kunjungan Budaya Nasional & Daerah',
      recipientName: 'Siti Aisyah Putri',
      description: 'Penugasan diperbarui mengikuti jadwal resmi Sekretariat Nasional.',
      editReason: 'Ralat ejaan nama penerima dan subjek surat tugas resmi',
    },
  });
  assert.equal(editRes.status, 200, editRes.text);
  const updatedDoc = editRes.json?.document as Record<string, unknown>;
  assert.equal(String(updatedDoc.documentNumber), origDocNumber, 'Document number must remain immutable');
  assert.equal(String(updatedDoc.verificationId), origVerId, 'Verification ID must remain immutable');
  assert.equal(String(updatedDoc.title), 'Surat Tugas Final Setelah Ralat Resmi');
  assert.equal(Number(updatedDoc.currentVersion), origVersion + 1);
  assert.notEqual(String(updatedDoc.finalPdfSha256), origSha, 'Final PDF SHA-256 must update');

  // 5. Public /verify endpoint must immediately serve the updated title and Valid status
  const verifyRes = await requestRaw(`/api/public/verify/${encodeURIComponent(origVerId)}`);
  assert.equal(verifyRes.status, 200, verifyRes.text);
  assert.equal(verifyRes.json?.valid, true);
  assert.equal(String(verifyRes.json?.documentTitle), 'Surat Tugas Final Setelah Ralat Resmi');

  // 6. Replacement custom PDF upload on published document must succeed and preserve identifiers
  const replacementBuf = await buildSamplePdfBuffer([
    'DUTA PELAJAR BERBUDAYA INDONESIA (SATU DPBI)',
    `Nomor: ${origDocNumber}`,
    'Tanggal: 29 Desember 2026',
    'Naskah Revisi Resmi Lampiran Terbaru DPBI',
    'Tembusan: Arsip Sekretariat Nasional',
  ]);
  const fd = new FormData();
  fd.append(
    'payloadJson',
    JSON.stringify({
      title: 'Surat Tugas Lampiran PDF Pengganti',
      editReason: 'Unggah naskah PDF perbaikan bertandatangan diperbarui',
    })
  );
  fd.append('file', new Blob([new Uint8Array(replacementBuf)], { type: 'application/pdf' }), 'naskah-revisi.pdf');

  const pdfEditRes = await requestRaw(`/api/doc-center/documents/${docId}/edit-published`, {
    method: 'PATCH',
    cookie: superCookie,
    body: fd,
  });
  assert.equal(pdfEditRes.status, 200, pdfEditRes.text);
  const pdfUpdatedDoc = pdfEditRes.json?.document as Record<string, unknown>;
  assert.equal(String(pdfUpdatedDoc.documentNumber), origDocNumber);
  assert.equal(String(pdfUpdatedDoc.verificationId), origVerId);
  assert.equal(Number(pdfUpdatedDoc.currentVersion), origVersion + 2);

  // 7. Audit log must contain EDIT_PUBLISHED_DOCUMENT entries
  const auditRes = await requestRaw(`/api/doc-center/documents/${docId}/audit`, { cookie: superCookie });
  assert.equal(auditRes.status, 200, auditRes.text);
  const logs = (auditRes.json?.logs || []) as Array<Record<string, unknown>>;
  const editLogs = logs.filter((l) => String(l.action) === 'EDIT_PUBLISHED_DOCUMENT');
  assert.equal(editLogs.length, 2);

  // 8. Revoking document prevents edit-published with 409
  const revokeRes = await requestRaw(`/api/doc-center/documents/${docId}/revoke`, {
    method: 'POST',
    cookie: superCookie,
    body: { publicReason: 'Uji pembatalan setelah edit berhasil dilakukan' },
  });
  assert.equal(revokeRes.status, 200, revokeRes.text);

  const editRevokedRes = await requestRaw(`/api/doc-center/documents/${docId}/edit-published`, {
    method: 'PATCH',
    cookie: superCookie,
    body: { title: 'Gagal Setelah Cabut', editReason: 'Harus ditolak karena dicabut' },
  });
  assert.equal(editRevokedRes.status, 409);
});
