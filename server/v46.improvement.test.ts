import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import cookieParser from 'cookie-parser';
import JSZip from 'jszip';

const TEMP_DATA_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'satu-dpbi-v46-'));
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
const { readAppVersion, requireNotInMaintenance, requireSafeOrigin } = await import('./security');

let server: http.Server;
let baseUrl = '';

function buildValid1x1PngBuffer(): Buffer {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const crc32 = (buf: Buffer): number => {
    let c = 0xffffffff;
    for (const byte of buf) {
      c ^= byte;
      for (let i = 0; i < 8; i += 1) {
        c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
      }
    }
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer): Buffer => {
    const t = Buffer.from(type, 'ascii');
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
    return Buffer.concat([len, t, data, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(1, 0);
  ihdr.writeUInt32BE(1, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const rawScanline = Buffer.from([0, 20, 40, 80, 255]);
  const idatData = zlib.deflateSync(rawScanline);
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', idatData), chunk('IEND', Buffer.alloc(0))]);
}

async function buildSampleKopDocxBuffer(options?: { withMacro?: boolean }): Promise<Buffer> {
  const zip = new JSZip();
  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Default Extension="png" ContentType="image/png"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/>
</Types>`
  );
  zip.file(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`
  );
  zip.file(
    'word/header1.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:p><w:r><w:t>DUTA PELAJAR BERBUDAYA INDONESIA</w:t></w:r></w:p>
  <w:p><w:r><w:t>KOORDINATOR WILAYAH JAWA BARAT</w:t></w:r></w:p>
  <w:p><w:r><w:t>E-mail: jabar@dpbi.or.id | Website: s.id/dpbi-jabar | Telp: 022-8877665</w:t></w:r></w:p>
  <w:p><w:r><w:t>Jl. Asia Afrika No. 88, Bandung, Jawa Barat</w:t></w:r></w:p>
</w:hdr>`
  );
  zip.file(
    'word/document.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p><w:r><w:t>Dokumen contoh kop surat wilayah.</w:t></w:r></w:p>
  </w:body>
</w:document>`
  );
  zip.file('word/media/image1.png', buildValid1x1PngBuffer());
  if (options?.withMacro) {
    zip.file('word/vbaProject.bin', Buffer.from('FAKE_VBA_MACRO'));
  }
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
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
  buffer: Buffer;
  headers: Headers;
  setCookie: string | null;
}> {
  const headers: Record<string, string> = {
    ...(options.headers || {}),
  };
  if (options.cookie) {
    headers.cookie = options.cookie;
  }
  let bodyPayload: string | FormData | undefined;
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
  const buffer = Buffer.from(await res.arrayBuffer());
  const text = buffer.toString('utf8');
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
  return {
    status: res.status,
    json,
    text,
    buffer,
    headers: res.headers,
    setCookie: cookies[0] || null,
  };
}

async function loginAs(email: string, password = 'Simulasi2026!'): Promise<string> {
  const res = await requestApi('/api/auth/login', {
    method: 'POST',
    body: { email, password },
  });
  assert.equal(res.status, 200, `Login failed for ${email}: ${res.text}`);
  if (res.json?.requiresOtp) {
    const challengeId = String(res.json.challengeId || '');
    const otpCode = String(res.json.sandboxOtpPreview || '');
    assert.ok(challengeId && otpCode.length === 6, `Expected OTP challenge preview for ${email}`);
    const verifyRes = await requestApi('/api/auth/verify-otp', {
      method: 'POST',
      body: { challengeId, otpCode },
    });
    assert.equal(verifyRes.status, 200, `OTP verify failed for ${email}: ${verifyRes.text}`);
    assert.ok(verifyRes.setCookie, `Expected session cookie after OTP verify for ${email}`);
    return verifyRes.setCookie!;
  }
  assert.ok(res.setCookie, `Expected session cookie for ${email}`);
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

test('v4.6.0 T1: Super Admin cannot be demoted, disabled, TPA-targeted, or elevated by non-super_admin', async () => {
  assert.equal(readAppVersion(), '4.12.0');
  const superCookie = await loginAs('superadmin@simulasi.dpbi.or.id');
  const wakilCookie = await loginAs('wakil@simulasi.dpbi.or.id');

  // Cannot disable Super Admin even by Super Admin
  const disableSuper = await requestApi('/api/settings/users/usr-super/status', {
    method: 'PATCH',
    cookie: superCookie,
    body: { accountStatus: 'nonaktif' },
  });
  assert.equal(disableSuper.status, 403);

  // Wakil Super Admin cannot change Super Admin role or status
  const wakilDisableSuper = await requestApi('/api/settings/users/usr-super/status', {
    method: 'PATCH',
    cookie: wakilCookie,
    body: { accountStatus: 'nonaktif' },
  });
  assert.equal(wakilDisableSuper.status, 403);

  const wakilChangeSuperRole = await requestApi('/api/settings/users/usr-super/status', {
    method: 'PATCH',
    cookie: wakilCookie,
    body: { role: 'sekretariat_nasional' },
  });
  assert.equal(wakilChangeSuperRole.status, 403);

  // Two-person approval targeting Super Admin is rejected with 403
  const tpaTargetSuper = await requestApi('/api/two-person-approvals', {
    method: 'POST',
    cookie: wakilCookie,
    body: {
      actionType: 'role_elevation',
      targetType: 'user',
      targetId: 'usr-super',
      targetLabel: 'Super Admin',
      payload: { role: 'alumni' },
      reason: 'Uji keamanan lock Super Admin',
    },
  });
  assert.equal(tpaTargetSuper.status, 403);

  // Wakil Super Admin cannot elevate another account into super_admin
  const wakilElevate = await requestApi('/api/settings/users/usr-sekretariat/status', {
    method: 'PATCH',
    cookie: wakilCookie,
    body: { role: 'super_admin' },
  });
  assert.equal(wakilElevate.status, 403);
});

test('v4.6.0 T2: Support ticket routing is strictly super_admin-only with backup PIC fallback, history, and /kendala/:id chat room', async () => {
  const superCookie = await loginAs('superadmin@simulasi.dpbi.or.id');
  const wakilCookie = await loginAs('wakil@simulasi.dpbi.or.id');
  const sekreCookie = await loginAs('sekretariat@simulasi.dpbi.or.id');
  const dutaCookie = await loginAs('duta.jabar@simulasi.dpbi.or.id');
  const db = getDb();

  // Only super_admin may view or edit routing rules
  const wakilRead = await requestApi('/api/support-tickets/routing', { cookie: wakilCookie });
  assert.equal(wakilRead.status, 403);

  const sekreWrite = await requestApi('/api/support-tickets/routing', {
    method: 'PUT',
    cookie: sekreCookie,
    body: { rules: [{ category: 'bug_fungsional', assigneeUserId: 'usr-sekretariat', targetRole: 'sekretariat_nasional', slaHours: 12 }] },
  });
  assert.equal(sekreWrite.status, 403);

  // Create an inactive primary PIC to verify fallback / routing audit history
  const inactivePicId = 'usr-inactive-pic-test';
  db.prepare(
    `INSERT OR REPLACE INTO users (id, email, password_hash, full_name, role, account_status, created_at)
     VALUES (?, 'inactive.pic@simulasi.dpbi.or.id', 'x', 'PIC Nonaktif Uji', 'sekretariat_nasional', 'nonaktif', ?)`
  ).run(inactivePicId, new Date().toISOString());

  const saveRule = await requestApi('/api/support-tickets/routing', {
    method: 'PUT',
    cookie: superCookie,
    body: {
      rules: [
        {
          category: 'bug_fungsional',
          assigneeUserId: 'usr-pj',
          backupAssigneeUserId: 'usr-sekretariat',
          targetRole: 'sekretariat_nasional',
          slaHours: 6,
          priority: 'tinggi',
          isActive: true,
        },
      ],
    },
  });
  assert.equal(saveRule.status, 200, saveRule.text);
  assert.equal(saveRule.json?.ok, true);

  // Deactivate primary PIC after saving rule to test runtime backup PIC fallback on ticket creation
  db.prepare("UPDATE users SET account_status = 'nonaktif' WHERE id = 'usr-pj'").run();

  const routingRes = await requestApi('/api/support-tickets/routing', { cookie: superCookie });
  assert.equal(routingRes.status, 200);
  const hist = routingRes.json?.history as Array<{ assigneeUserId?: string; backupAssigneeUserId?: string }>;
  assert.ok(Array.isArray(hist) && hist.length >= 1);
  assert.equal(hist[0].backupAssigneeUserId, 'usr-sekretariat');

  // Create ticket -> automatically resolves active backup PIC
  const ticketCreate = await requestApi('/api/support-tickets', {
    method: 'POST',
    cookie: dutaCookie,
    body: {
      category: 'bug_fungsional',
      title: 'Uji Fallback Routing & Chat Room',
      description: 'Tombol simpan tidak merespons pada halaman contoh.',
      currentUrl: '/lkl',
    },
  });
  assert.equal(ticketCreate.status, 201, ticketCreate.text);
  const ticketId = String(ticketCreate.json?.id || '');
  assert.ok(ticketId);

  const singleRes = await requestApi(`/api/support-tickets/${ticketId}`, { cookie: superCookie });
  assert.equal(singleRes.status, 200, singleRes.text);
  const ticketRow = singleRes.json?.ticket as Record<string, unknown>;
  assert.equal(ticketRow.assignedToId, 'usr-sekretariat');

  // Restore primary user status cleanly
  db.prepare("UPDATE users SET account_status = 'aktif' WHERE id = 'usr-pj'").run();

  // Notification deep-links to /kendala/:id
  const notifRow = db
    .prepare("SELECT target_path FROM notifications WHERE target_path LIKE ? ORDER BY created_at DESC LIMIT 1")
    .get(`%/kendala/${ticketId}%`) as { target_path?: string } | undefined;
  assert.equal(notifRow?.target_path, `/kendala/${ticketId}`);

  // Upload DOCX attachment via /api/files/upload then send message with attachment & reply quote
  const docxBuf = await buildSampleKopDocxBuffer();
  const upForm = new FormData();
  upForm.append(
    'file',
    new Blob([new Uint8Array(docxBuf)], {
      type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    }),
    'kronologi.docx'
  );
  upForm.append('module', 'support_ticket');
  const upDocx = await requestApi('/api/files/upload', {
    method: 'POST',
    cookie: dutaCookie,
    formData: upForm,
  });
  assert.equal(upDocx.status, 201, upDocx.text);
  const docxFileId = String(upDocx.json?.fileId || '');
  assert.ok(docxFileId);

  const msgRes = await requestApi(`/api/support-tickets/${ticketId}/messages`, {
    method: 'POST',
    cookie: dutaCookie,
    body: {
      message: 'Berikut berkas pendukung DOCX dari pengguna.',
      attachmentFileId: docxFileId,
      attachmentFileName: 'kronologi.docx',
      attachmentMimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    },
  });
  assert.equal(msgRes.status, 201, msgRes.text);
  const firstMsgId = String(msgRes.json?.id || '');
  assert.ok(firstMsgId);

  const replyRes = await requestApi(`/api/support-tickets/${ticketId}/messages`, {
    method: 'POST',
    cookie: sekreCookie,
    body: {
      message: 'Kami sudah menerima berkas DOCX tersebut.',
      replyToMessageId: firstMsgId,
    },
  });
  assert.equal(replyRes.status, 201, replyRes.text);
  const threadRes = await requestApi(`/api/support-tickets/${ticketId}/messages`, { cookie: superCookie });
  assert.equal(threadRes.status, 200);
  const threadMsgs = threadRes.json?.messages as Array<{ id: string; replyToMessageId?: string | null }>;
  const replyFound = threadMsgs.find((m) => m.id === String(replyRes.json?.id || ''));
  assert.equal(replyFound?.replyToMessageId, firstMsgId);
});

test('v4.6.0 T3: Document Center DOCX Kop upload, Korwil regional Kop isolation, and Berita Acara PDF+DOCX generation', async () => {
  const superCookie = await loginAs('superadmin@simulasi.dpbi.or.id');
  const korwilJabarCookie = await loginAs('korwil.jabar@simulasi.dpbi.or.id');

  // 1. Parse clean DOCX into Kop Surat draft + rejects macro DOCM & corrupt payload
  const docxBuf = await buildSampleKopDocxBuffer();
  const parseForm = new FormData();
  parseForm.append(
    'file',
    new Blob([new Uint8Array(docxBuf)], {
      type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    }),
    'kop-jabar.docx'
  );
  const parseOk = await requestApi('/api/doc-center/letterheads/parse-docx', {
    method: 'POST',
    cookie: korwilJabarCookie,
    formData: parseForm,
  });
  assert.equal(parseOk.status, 200, parseOk.text);
  const extracted = parseOk.json?.extracted as Record<string, unknown>;
  assert.ok(extracted);
  assert.ok(String(extracted.orgLine1 || '').includes('DUTA PELAJAR'));
  assert.ok(String(extracted.emailLine || '').includes('jabar@dpbi.or.id'));
  assert.ok(String(parseOk.json?.logoFileId || '').length > 4);

  const macroBuf = await buildSampleKopDocxBuffer({ withMacro: true });
  const macroForm = new FormData();
  macroForm.append(
    'file',
    new Blob([new Uint8Array(macroBuf)], {
      type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    }),
    'kop-macro.docm'
  );
  const macroFail = await requestApi('/api/doc-center/letterheads/parse-docx', {
    method: 'POST',
    cookie: superCookie,
    formData: macroForm,
  });
  assert.equal(macroFail.status, 422);

  // 2. Korwil Jawa Barat (32) can save own regional Kop, blocked from editing global default or DKI Jakarta (31)
  const blockGlobal = await requestApi('/api/doc-center/letterheads/kop-dpbi-resmi', {
    method: 'PUT',
    cookie: korwilJabarCookie,
    body: { orgLine1: 'Tidak Boleh Ubah Global' },
  });
  assert.equal(blockGlobal.status, 403);

  const blockJakarta = await requestApi('/api/doc-center/letterheads/kop-wilayah-31', {
    method: 'PUT',
    cookie: korwilJabarCookie,
    body: { scope: 'wilayah', provinceCode: '31', orgLine1: 'Kop Jakarta Palsu' },
  });
  assert.equal(blockJakarta.status, 403);

  const saveJabarKop = await requestApi('/api/doc-center/letterheads/kop-wilayah-32', {
    method: 'PUT',
    cookie: korwilJabarCookie,
    body: {
      name: 'Kop Surat Wilayah Jawa Barat',
      scope: 'wilayah',
      provinceCode: '32',
      orgLine1: 'DUTA PELAJAR BERBUDAYA INDONESIA',
      orgLine2: 'KOORDINATOR WILAYAH JAWA BARAT',
      unitName: 'Sekretariat Wilayah Jawa Barat',
      emailLine: 'E-mail: jabar@dpbi.or.id',
      websiteLine: 'Website: s.id/dpbi-jabar',
      addressLine: 'Jl. Asia Afrika No. 88, Bandung',
      phoneLine: 'Telp: 022-8877665',
      watermarkEnabled: true,
      watermarkText: 'RESMI WILAYAH JABAR',
      watermarkOpacity: 16,
      watermarkPosition: 'diagonal',
      watermarkRepeat: true,
    },
  });
  assert.equal(saveJabarKop.status, 200, saveJabarKop.text);

  // 3. Direct Berita Acara DOCX export
  const baExportRes = await requestApi('/api/doc-center/berita-acara/export-docx', {
    method: 'POST',
    cookie: korwilJabarCookie,
    body: {
      title: 'Berita Acara Rapat Kerja Wilayah Jawa Barat 2026',
      unitName: 'Koordinator Wilayah Jawa Barat',
      provinceCode: '32',
      letterheadId: 'kop-wilayah-32',
      beritaAcaraData: {
        hariTanggal: 'Jumat, 11 Desember 2026',
        waktu: '09:00 - 11:30 WIB',
        tempat: 'Aula Disdik Jawa Barat, Bandung',
        agenda: 'Penetapan Program Kerja Literasi Budaya 2026',
        peserta: ['Siti Nurhaliza Putri', 'Raka Pratama'],
        hasilKeputusan: 'Disepakati 4 program literasi budaya tingkat SMA/SMK se-Jawa Barat.',
        penutup: 'Rapat ditutup pada pukul 11:30 WIB dengan tertib.',
        namaPenandatangan: 'Siti Nurhaliza Putri',
        jabatanPenandatangan: 'Koordinator Wilayah Jawa Barat',
      },
    },
  });
  assert.equal(baExportRes.status, 200, baExportRes.text);
  assert.equal(baExportRes.buffer.subarray(0, 2).toString('utf8'), 'PK');
  const exportZip = await JSZip.loadAsync(baExportRes.buffer);
  assert.ok(exportZip.file('[Content_Types].xml'));
  const docXml = await exportZip.file('word/document.xml')?.async('string');
  assert.ok(docXml && docXml.includes('Penetapan Program Kerja Literasi Budaya 2026'));

  // 4. Create official Berita Acara document -> approve -> download DOCX + verify PDF header
  const createDocRes = await requestApi('/api/doc-center/documents', {
    method: 'POST',
    cookie: korwilJabarCookie,
    body: {
      title: 'Berita Acara Serah Terima Program Budaya Jabar',
      documentKind: 'berita_acara',
      unitName: 'Koordinator Wilayah Jawa Barat',
      provinceCode: '32',
      letterheadId: 'kop-wilayah-32',
      recipientName: 'Sekretariat Nasional DPBI',
      submitImmediately: true,
      beritaAcaraData: {
        hariTanggal: 'Jumat, 11 Desember 2026',
        waktu: '13:00 - 14:30 WIB',
        tempat: 'Ruang Rapat Daring Nasional',
        agenda: 'Serah Terima Berkas Program Budaya',
        peserta: ['Siti Nurhaliza Putri', 'Fajar Ramadhan'],
        hasilKeputusan: 'Seluruh berkas diserahkan lengkap dan terverifikasi.',
        penutup: 'Demikian berita acara ini disahkan.',
        namaPenandatangan: 'Siti Nurhaliza Putri',
        jabatanPenandatangan: 'Koordinator Wilayah Jawa Barat',
      },
    },
  });
  assert.equal(createDocRes.status, 201, createDocRes.text);
  const docId = String(createDocRes.json?.id || '');
  assert.ok(docId);

  const approveRes = await requestApi(`/api/doc-center/documents/${docId}/approve`, {
    method: 'POST',
    cookie: superCookie,
    body: { inspectedPreview: true, signerTitle: 'Super Admin & Pengarah Sistem' },
  });
  assert.equal(approveRes.status, 200, approveRes.text);
  const approvedDoc = approveRes.json?.document as Record<string, unknown> | undefined;
  const pdfFileId = String(approvedDoc?.finalFileId || '');
  assert.ok(pdfFileId);

  const pdfRes = await requestApi(`/api/files/${pdfFileId}/preview`, { cookie: korwilJabarCookie });
  assert.equal(pdfRes.status, 200);
  assert.equal(pdfRes.buffer.subarray(0, 5).toString('utf8'), '%PDF-');

  const docDocxRes = await requestApi(`/api/doc-center/documents/${docId}/docx`, { cookie: korwilJabarCookie });
  assert.equal(docDocxRes.status, 200);
  assert.equal(docDocxRes.buffer.subarray(0, 2).toString('utf8'), 'PK');
});

test('v4.6.0 T4: Public announcements support unique slugs and never expose internal notices on /api/public/announcements/:slug', async () => {
  const superCookie = await loginAs('superadmin@simulasi.dpbi.or.id');

  const pubAnn = await requestApi('/api/announcements', {
    method: 'POST',
    cookie: superCookie,
    body: {
      title: 'Seleksi Nasional Duta Pelajar Berbudaya 2026',
      body: 'Pendaftaran seleksi nasional dibuka bagi seluruh pelajar SMA/SMK/MA aktif di 38 provinsi Indonesia.',
      scope: 'nasional',
      priority: 'penting',
      isPublic: true,
      status: 'terbit',
    },
  });
  assert.equal(pubAnn.status, 201, pubAnn.text);
  const pubSlug = String(pubAnn.json?.slug || '');
  assert.ok(pubSlug.startsWith('seleksi-nasional-duta-pelajar-berbudaya-2026'));

  const privAnn = await requestApi('/api/announcements', {
    method: 'POST',
    cookie: superCookie,
    body: {
      title: 'Memo Internal Audit Keuangan v46',
      body: 'Dokumen khusus internal pengurus pusat.',
      scope: 'nasional',
      priority: 'normal',
      isPublic: false,
      status: 'terbit',
    },
  });
  assert.equal(privAnn.status, 201);
  const privSlug = String(privAnn.json?.slug || '');
  assert.ok(privSlug);

  const overview = await requestApi('/api/public/overview');
  assert.equal(overview.status, 200);
  const pubList = overview.json?.publicAnnouncements as Array<{ id: string; slug?: string }>;
  assert.ok(pubList.some((a) => a.slug === pubSlug));
  assert.ok(!pubList.some((a) => a.slug === privSlug));

  const detailPub = await requestApi(`/api/public/announcements/${encodeURIComponent(pubSlug)}`);
  assert.equal(detailPub.status, 200, detailPub.text);
  assert.equal((detailPub.json?.announcement as Record<string, unknown>)?.slug, pubSlug);

  const detailPriv = await requestApi(`/api/public/announcements/${encodeURIComponent(privSlug)}`);
  assert.equal(detailPriv.status, 404);
});
