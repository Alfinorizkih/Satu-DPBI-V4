import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import cookieParser from 'cookie-parser';
import JSZip from 'jszip';
import ExcelJS from 'exceljs';

const TEMP_DATA_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'satu-dpbi-v411-audit-'));
process.env.DEMO_MODE = 'true';
process.env.NODE_ENV = 'test';
process.env.SATU_DPBI_DATA_ROOT = TEMP_DATA_ROOT;
process.env.CRON_SECRET = 'cron-v411-audit-secret-2026';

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
    headers?: Record<string, string>;
  } = {}
): Promise<{
  status: number;
  json: Record<string, any> | null;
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
  const arr = await res.arrayBuffer();
  const buf = Buffer.from(arr);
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

test('Priority 1: Personalia account reconciliation, CSPRNG IDs & memberNumber immutability', async () => {
  const adminCookie = await loginAs('superadmin@simulasi.dpbi.or.id');
  const dutaCookie = await loginAs('duta.jabar@simulasi.dpbi.or.id');

  // 1) Duta cannot create or reconcile personnel
  const deniedReconcile = await requestApi('/api/personnel/reconcile-accounts', {
    method: 'POST',
    cookie: dutaCookie,
    body: {},
  });
  assert.equal(deniedReconcile.status, 403);

  // 2) Create new duta personnel -> generates CSPRNG DPBI-YYYY-XXXXXXXX code
  const createDuta = await requestApi('/api/personnel', {
    method: 'POST',
    cookie: adminCookie,
    body: {
      fullName: 'Aulia Putri Nusantara',
      email: 'aulia.nusantara@dpbi.test',
      phone: '081234567890',
      provinceCode: '32',
      regency: 'Kota Bandung',
      schoolName: 'SMAN 3 Bandung',
      batchId: 'batch-3',
      roleCode: 'duta',
      positionTitle: 'Duta Pelajar Jawa Barat',
      bidang: 'Kebudayaan',
    },
  });
  assert.equal(createDuta.status, 201, createDuta.text);
  const newDutaId = createDuta.json?.id;
  assert.ok(newDutaId);

  const db = getDb();
  const dutaRow = db.prepare('SELECT id, member_number, verification_status FROM personnel WHERE id = ?').get(newDutaId) as {
    id: string;
    member_number: string;
    verification_status: string;
  };
  assert.match(dutaRow.member_number, /^DPBI-\d{4}-[0-9A-F]{8}$/);

  // 3) Create non-duta staff personnel -> generates CSPRNG STAF-YYYY-XXXXXXXX code
  const createStaff = await requestApi('/api/personnel', {
    method: 'POST',
    cookie: adminCookie,
    body: {
      fullName: 'Budi Santoso Staf',
      email: 'budi.staf@dpbi.test',
      phone: '081298765432',
      provinceCode: '31',
      batchId: 'batch-3',
      roleCode: 'sekretariat_nasional',
      positionTitle: 'Staf Administrasi Pusat',
      bidang: 'Administrasi dan Pengembangan Organisasi',
    },
  });
  assert.equal(createStaff.status, 201, createStaff.text);
  const staffRow = db.prepare('SELECT member_number FROM personnel WHERE id = ?').get(createStaff.json?.id) as {
    member_number: string;
  };
  assert.match(staffRow.member_number, /^STAF-\d{4}-[0-9A-F]{8}$/);

  // 4) Strict memberNumber immutability on PATCH (rejects tamper with 403, allows normal update without mutating memberNumber)
  const tamperAttempt = await requestApi(`/api/personnel/${newDutaId}`, {
    method: 'PATCH',
    cookie: adminCookie,
    body: {
      memberNumber: 'DPBI-2026-FFFFFFFF',
      positionTitle: 'Duta Pelajar Utama Jawa Barat',
    },
  });
  assert.equal(tamperAttempt.status, 403, tamperAttempt.text);

  const patchAttempt = await requestApi(`/api/personnel/${newDutaId}`, {
    method: 'PATCH',
    cookie: adminCookie,
    body: {
      positionTitle: 'Duta Pelajar Utama Jawa Barat',
    },
  });
  assert.equal(patchAttempt.status, 200, patchAttempt.text);
  const afterPatch = db.prepare('SELECT member_number, position_title FROM personnel WHERE id = ?').get(newDutaId) as {
    member_number: string;
    position_title: string;
  };
  assert.equal(afterPatch.member_number, dutaRow.member_number, 'member_number MUST remain immutable');
  assert.equal(afterPatch.position_title, 'Duta Pelajar Utama Jawa Barat');

  // 5) Account reconciliation fixes stale expired invitations & false verified status
  db.prepare(
    `INSERT INTO invitations (id, email, full_name, role, batch_id, token_hash, status, created_by, expires_at, created_at)
     VALUES ('inv-stale-v411', 'stale@dpbi.test', 'Stale Test', 'duta', 'batch-3', 'tok-stale-v411', 'terkirim', 'usr-super', '2020-01-01T00:00:00.000Z', '2020-01-01T00:00:00.000Z')`
  ).run();
  db.prepare("UPDATE personnel SET verification_status = 'terverifikasi' WHERE id = ?").run(newDutaId);

  const recRes = await requestApi('/api/personnel/reconcile-accounts', {
    method: 'POST',
    cookie: adminCookie,
    body: {},
  });
  assert.equal(recRes.status, 200, recRes.text);
  assert.ok(Number(recRes.json?.expiredInvitations || 0) >= 1);
  assert.ok(Number(recRes.json?.repairedVerificationStatus || 0) >= 1);

  const invAfter = db.prepare("SELECT status FROM invitations WHERE id = 'inv-stale-v411'").get() as { status: string };
  assert.equal(invAfter.status, 'kedaluwarsa');
  const dutaAfterRec = db.prepare('SELECT verification_status FROM personnel WHERE id = ?').get(newDutaId) as { verification_status: string };
  assert.notEqual(dutaAfterRec.verification_status, 'terverifikasi');
});

test('Priority 2: Batches integrated workspace, link/transfer keeping memberNumber immutable, XLSX import & export', async () => {
  const adminCookie = await loginAs('superadmin@simulasi.dpbi.or.id');

  const workspace = await requestApi('/api/batches/batch-3', { cookie: adminCookie });
  assert.equal(workspace.status, 200, workspace.text);
  assert.equal(workspace.json?.batch?.id, 'batch-3');
  assert.ok(Array.isArray(workspace.json?.segments?.aktif));
  assert.ok(Array.isArray(workspace.json?.provinceDistribution));

  // Create a fresh personnel in batch-2 then link/transfer to batch-3
  const created = await requestApi('/api/personnel', {
    method: 'POST',
    cookie: adminCookie,
    body: {
      fullName: 'Transfer Test Person',
      email: 'transfer.test@dpbi.test',
      provinceCode: '33',
      batchId: 'batch-2',
      roleCode: 'duta',
    },
  });
  assert.equal(created.status, 201);
  const pid = created.json?.id as string;

  const db = getDb();
  const beforeTransfer = db.prepare('SELECT member_number FROM personnel WHERE id = ?').get(pid) as { member_number: string };

  const transferRes = await requestApi('/api/batches/batch-3/members', {
    method: 'POST',
    cookie: adminCookie,
    body: {
      personnelIds: [pid],
      roleInBatch: 'koordinator_wilayah',
      reason: 'Mutasi penguatan koordinator wilayah batch 3',
    },
  });
  assert.equal(transferRes.status, 200, transferRes.text);
  assert.equal(transferRes.json?.transferredCount, 1);

  const afterTransfer = db.prepare('SELECT batch_id, role_code, member_number FROM personnel WHERE id = ?').get(pid) as {
    batch_id: string;
    role_code: string;
    member_number: string;
  };
  assert.equal(afterTransfer.batch_id, 'batch-3');
  assert.equal(afterTransfer.role_code, 'koordinator_wilayah');
  assert.equal(afterTransfer.member_number, beforeTransfer.member_number);

  const histRow = db
    .prepare("SELECT * FROM personnel_batch_history WHERE personnel_id = ? AND to_batch_id = 'batch-3' ORDER BY created_at DESC LIMIT 1")
    .get(pid) as { action: string; from_batch_id: string } | undefined;
  assert.ok(histRow);
  assert.equal(histRow?.action, 'TRANSFER');
  assert.equal(histRow?.from_batch_id, 'batch-2');

  // Batch announcement
  const annRes = await requestApi('/api/batches/batch-3/announcements', {
    method: 'POST',
    cookie: adminCookie,
    body: {
      title: 'Pengumuman Pembekalan Angkatan 3',
      body: 'Seluruh Duta Angkatan 3 dimohon melengkapi verifikasi berkas maksimal hari Jumat.',
      priority: 'penting',
    },
  });
  assert.equal(annRes.status, 201, annRes.text);

  // Batch CSV & XLSX export
  const csvRes = await requestApi('/api/batches/batch-3/export?format=csv', { cookie: adminCookie });
  assert.equal(csvRes.status, 200);
  assert.match(csvRes.text, /Transfer Test Person/);

  const xlsxRes = await requestApi('/api/batches/batch-3/export?format=xlsx', { cookie: adminCookie });
  assert.equal(xlsxRes.status, 200);
  assert.equal(xlsxRes.buf.subarray(0, 2).toString('utf8'), 'PK');
});

test('Priority 3: Unified CSV/XLSX bulk importer, unlimited doc types, ZIP path traversal security & bulk verify', async () => {
  const adminCookie = await loginAs('superadmin@simulasi.dpbi.or.id');
  const korwilCookie = await loginAs('korwil.jabar@simulasi.dpbi.or.id');

  // 1) Unlimited custom doc type CRUD
  const addType = await requestApi('/api/role-document-requirements', {
    method: 'POST',
    cookie: adminCookie,
    body: {
      roleCode: 'duta',
      label: 'Surat Rekomendasi Kepala Sekolah',
      category: 'surat_resmi',
      isRequired: true,
      maxSizeMb: 10,
      allowedExtensions: 'pdf,jpg',
      hasExpiry: true,
      expiresDays: 365,
    },
  });
  assert.equal(addType.status, 201, addType.text);
  const customDocKey = addType.json?.docKey as string;
  assert.ok(customDocKey);

  // Korwil cannot create national doc requirement type
  const korwilDenied = await requestApi('/api/role-document-requirements', {
    method: 'POST',
    cookie: korwilCookie,
    body: { roleCode: 'duta', label: 'Dokumen Tidak Sah' },
  });
  assert.equal(korwilDenied.status, 403);

  // 2) XLSX preview + commit with selectable batchId
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Personalia');
  ws.addRow(['Nama Lengkap', 'Email', 'Provinsi', 'Peran', 'Bidang']);
  ws.addRow(['Citra Lestari XLSX', 'citra.xlsx@dpbi.test', 'Jawa Barat', 'duta', 'Kebudayaan']);
  ws.addRow(['Email Invalid', 'bukan-email', 'Jawa Barat', 'duta', 'Kebudayaan']);
  const xlsxBuf = Buffer.from(await wb.xlsx.writeBuffer());

  const fd = new FormData();
  fd.append('file', new Blob([xlsxBuf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), 'import_duta.xlsx');
  fd.append('defaultBatchId', 'batch-3');

  const prevRes = await requestApi('/api/v47/import/preview', {
    method: 'POST',
    cookie: adminCookie,
    formData: fd,
  });
  assert.equal(prevRes.status, 200, prevRes.text);
  assert.equal(prevRes.json?.validCount, 1);
  assert.equal(prevRes.json?.errorCount, 1);
  assert.ok(String(prevRes.json?.errorCsv || '').includes('Email Invalid'));

  const validNormRows = (prevRes.json?.rows || [])
    .filter((r: any) => r.status === 'valid')
    .map((r: any) => r.normalized);

  const commitRes = await requestApi('/api/v47/import/commit', {
    method: 'POST',
    cookie: adminCookie,
    body: {
      defaultBatchId: 'batch-3',
      fileName: 'import_duta.xlsx',
      totalRows: prevRes.json?.totalRows || 2,
      errorRows: prevRes.json?.errorCount || 1,
      rows: validNormRows,
    },
  });
  assert.equal(commitRes.status, 201, commitRes.text);
  assert.equal(commitRes.json?.committedRows, 1);

  const db = getDb();
  const importedPerson = db.prepare("SELECT id, member_number, batch_id FROM personnel WHERE email = 'citra.xlsx@dpbi.test'").get() as {
    id: string;
    member_number: string;
    batch_id: string;
  };
  assert.ok(importedPerson);
  assert.equal(importedPerson.batch_id, 'batch-3');
  assert.match(importedPerson.member_number, /^DPBI-\d{4}-[0-9A-F]{8}$/);

  // 3) Bulk ZIP document upload with real Zip-Slip path traversal entry + matching commit + bulk verify
  const fakePdf = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF', 'utf8');
  const zip = new JSZip();
  zip.file(`${importedPerson.member_number}_suratRekomendasiKepalaSekolah.pdf`, fakePdf);
  zip.file('aa/traversal.pdf', fakePdf);
  const rawZipBuf = await zip.generateAsync({ type: 'nodebuffer' });
  const zipBuf = Buffer.from(rawZipBuf.toString('latin1').replaceAll('aa/', '../'), 'latin1');

  const zipFd = new FormData();
  zipFd.append('files', new Blob([zipBuf], { type: 'application/zip' }), 'berkas_batch.zip');
  const matchRes = await requestApi('/api/personnel-documents/bulk-upload-match', {
    method: 'POST',
    cookie: adminCookie,
    formData: zipFd,
  });
  assert.equal(matchRes.status, 200, matchRes.text);
  assert.ok(matchRes.json?.rejectedEntries?.some((e: any) => String(e.reason).toLowerCase().includes('traversal')));
  assert.equal(matchRes.json?.matchedCount, 1);

  const stagedFile = matchRes.json?.items?.[0];
  assert.ok(stagedFile?.entryKey);
  const commitDocsRes = await requestApi('/api/personnel-documents/bulk-upload-commit', {
    method: 'POST',
    cookie: adminCookie,
    body: {
      stagingToken: matchRes.json?.stagingToken,
      mappings: [
        {
          entryKey: stagedFile.entryKey,
          personnelId: importedPerson.id,
          docKey: customDocKey,
        },
      ],
    },
  });
  assert.equal(commitDocsRes.status, 201, commitDocsRes.text);
  assert.equal(commitDocsRes.json?.committedCount, 1);

  // List in Document Center & Bulk Verify
  const hubRes = await requestApi(`/api/personnel-documents?batchId=batch-3&q=${encodeURIComponent(importedPerson.member_number)}`, {
    cookie: adminCookie,
  });
  assert.equal(hubRes.status, 200, hubRes.text);
  assert.ok(hubRes.json?.documents?.length >= 1);
  const docId = hubRes.json?.documents[0].id as string;

  // Bulk verify without note for revision -> 422
  const invalidRev = await requestApi('/api/personnel-documents/bulk-verify', {
    method: 'POST',
    cookie: adminCookie,
    body: { docIds: [docId], status: 'perlu_revisi', note: '' },
  });
  assert.equal(invalidRev.status, 422);

  // Valid bulk verify
  const verifyRes = await requestApi('/api/personnel-documents/bulk-verify', {
    method: 'POST',
    cookie: adminCookie,
    body: { docIds: [docId], status: 'terverifikasi', note: 'Dokumen asli tervalidasi' },
  });
  assert.equal(verifyRes.status, 200, verifyRes.text);
  assert.equal(verifyRes.json?.updatedCount, 1);

  // Check version history
  const histRes = await requestApi(`/api/personnel-documents/${docId}/history`, { cookie: adminCookie });
  assert.equal(histRes.status, 200);
  assert.ok(histRes.json?.versions?.length >= 1);
});

test('Priority 4: Official Communication Hub (org-group, edit history, consented location, soft delete)', async () => {
  const adminCookie = await loginAs('superadmin@simulasi.dpbi.or.id');
  const dutaCookie = await loginAs('duta.jabar@simulasi.dpbi.or.id');

  // 1) Non-manager Duta cannot preview org group
  const deniedOrg = await requestApi('/api/chat/rooms/org-preview', {
    method: 'POST',
    cookie: dutaCookie,
    body: { scopeType: 'angkatan', batchId: 'batch-3' },
  });
  assert.equal(deniedOrg.status, 403);

  // 2) Org preview + create
  const orgPrev = await requestApi('/api/chat/rooms/org-preview', {
    method: 'POST',
    cookie: adminCookie,
    body: { scopeType: 'angkatan', batchId: 'batch-3' },
  });
  assert.equal(orgPrev.status, 200, orgPrev.text);
  assert.ok(Number(orgPrev.json?.preview?.eligibleAccountCount || 0) >= 1);

  const orgCreate = await requestApi('/api/chat/rooms/org-create', {
    method: 'POST',
    cookie: adminCookie,
    body: { scopeType: 'angkatan', batchId: 'batch-3', name: 'Koordinasi Resmi Angkatan 3 Test' },
  });
  assert.equal(orgCreate.status, 201, orgCreate.text);
  const roomId = orgCreate.json?.id as string;

  // 3) Personalia picker
  const picker = await requestApi('/api/chat/personnel-picker?batchId=batch-3', { cookie: adminCookie });
  assert.equal(picker.status, 200);
  assert.ok(Array.isArray(picker.json?.personnel) && picker.json.personnel.length >= 1);

  // 4) Location message requires explicit consent = true
  const unconsentedLoc = await requestApi(`/api/chat/rooms/${roomId}/messages`, {
    method: 'POST',
    cookie: adminCookie,
    body: {
      messageType: 'location',
      locationLat: -6.2,
      locationLng: 106.8,
      locationLabel: 'Jakarta',
      locationConsent: false,
    },
  });
  assert.equal(unconsentedLoc.status, 422);

  const consentedLoc = await requestApi(`/api/chat/rooms/${roomId}/messages`, {
    method: 'POST',
    cookie: adminCookie,
    body: {
      messageType: 'location',
      locationLat: -6.2088,
      locationLng: 106.8456,
      locationLabel: 'Sekretariat Pusat Jakarta',
      locationConsent: true,
    },
  });
  assert.equal(consentedLoc.status, 201, consentedLoc.text);
  assert.ok(consentedLoc.json?.id);

  const roomMsgsRes = await requestApi(`/api/chat/rooms/${roomId}/messages`, { cookie: adminCookie });
  assert.equal(roomMsgsRes.status, 200);
  const locMsg = roomMsgsRes.json?.messages?.find((m: any) => m.id === consentedLoc.json?.id);
  assert.equal(locMsg?.messageType, 'location');
  assert.equal(locMsg?.locationConsent, true);

  // 5) Text message + edit + edit history log
  const txtMsg = await requestApi(`/api/chat/rooms/${roomId}/messages`, {
    method: 'POST',
    cookie: adminCookie,
    body: { body: 'Agenda pembekalan pukul 09.00 WIB.' },
  });
  assert.equal(txtMsg.status, 201);
  const msgId = txtMsg.json?.id as string;

  const editMsg = await requestApi(`/api/chat/messages/${msgId}`, {
    method: 'PATCH',
    cookie: adminCookie,
    body: { body: 'Agenda pembekalan diubah menjadi pukul 10.00 WIB.' },
  });
  assert.equal(editMsg.status, 200, editMsg.text);

  const editsRes = await requestApi(`/api/chat/messages/${msgId}/edits`, { cookie: adminCookie });
  assert.equal(editsRes.status, 200);
  assert.equal(editsRes.json?.edits?.length, 1);
  assert.equal(editsRes.json?.edits?.[0]?.previousBody, 'Agenda pembekalan pukul 09.00 WIB.');

  // 6) Soft delete message -> appears in Trash as pesan_obrolan
  const delMsg = await requestApi(`/api/chat/messages/${msgId}`, {
    method: 'DELETE',
    cookie: adminCookie,
  });
  assert.equal(delMsg.status, 200);

  // 7) Soft delete room -> disappears from active rooms, appears in Trash as grup_obrolan
  const delRoom = await requestApi(`/api/chat/rooms/${roomId}`, {
    method: 'DELETE',
    cookie: adminCookie,
    body: { reason: 'Penutupan grup uji' },
  });
  assert.equal(delRoom.status, 200);

  const trashRes = await requestApi('/api/system/trash?entityType=grup_obrolan', { cookie: adminCookie });
  assert.equal(trashRes.status, 200);
  assert.ok(trashRes.json?.items?.some((it: any) => it.id === roomId));
});

test('Priority 5: Unified Publication Hub, draft eligibility gate, opt-in email, dedupe & cancel', async () => {
  const adminCookie = await loginAs('superadmin@simulasi.dpbi.or.id');
  const db = getDb();

  // Seed 1 draft post & 1 published post
  const now = new Date().toISOString();
  const draftId = 'post-draft-v411';
  const pubId = 'post-pub-v411';
  db.prepare(
    `INSERT INTO blog_posts (id, slug, title, subtitle, category, author_id, author_name, excerpt, body_markdown, content_type, status, approval_stage, created_at, updated_at)
     VALUES (?, 'draf-uji-v411', 'Draf Belum Disetujui', 'Sub', 'Pendidikan', 'usr-super', 'Admin', 'Ringkas', 'Isi draf', 'artikel', 'draft', 'draft', ?, ?)`
  ).run(draftId, now, now);
  db.prepare(
    `INSERT INTO blog_posts (id, slug, title, subtitle, category, author_id, author_name, excerpt, body_markdown, content_type, status, approval_stage, published_at, created_at, updated_at)
     VALUES (?, 'terbit-uji-v411', 'Liputan Nasional Budaya Nusantara 2026', 'Subjudul', 'Kebudayaan', 'usr-super', 'Admin', 'Ringkasan terbit', 'Isi artikel lengkap tentang pelestarian budaya Nusantara oleh Duta Pelajar.', 'artikel', 'diterbitkan', 'selesai', ?, ?, ?)`
  ).run(pubId, now, now, now);

  // 1) Hub lists both with eligibility flags
  const hubRes = await requestApi('/api/v49/publications/hub', { cookie: adminCookie });
  assert.equal(hubRes.status, 200, hubRes.text);
  const draftItem = hubRes.json?.items?.find((i: any) => i.id === draftId);
  const pubItem = hubRes.json?.items?.find((i: any) => i.id === pubId);
  assert.equal(draftItem?.promoEligible, false);
  assert.equal(pubItem?.promoEligible, true);

  // 2) Draft CANNOT be promo-previewed or dispatched
  const draftPrev = await requestApi(`/api/v49/publications/artikel/${draftId}/promo-preview`, {
    method: 'POST',
    cookie: adminCookie,
    body: { allActive: true },
  });
  assert.equal(draftPrev.status, 422);

  // 3) Published item preview succeeds & shows audience counts
  const chan = hubRes.json?.availableChannels?.[0];
  assert.ok(chan, 'Expected at least 1 active channel/group for promo');

  const pubPrev = await requestApi(`/api/v49/publications/artikel/${pubId}/promo-preview`, {
    method: 'POST',
    cookie: adminCookie,
    body: { targetChannelIds: [chan.id], sendEmail: true, allActive: true },
  });
  assert.equal(pubPrev.status, 200, pubPrev.text);
  assert.equal(pubPrev.json?.eligible, true);
  assert.ok(String(pubPrev.json?.copy?.promoTitle || '').length > 0);

  // Opt-out user should be excluded from recipient count
  db.prepare(
    `INSERT INTO promotional_email_preferences (email, user_id, opt_in_promo, unsubscribe_token, updated_at)
     VALUES ('duta.jateng@simulasi.dpbi.or.id', 'usr-duta-jateng', 0, 'tok-optout-jateng', ?)
     ON CONFLICT(email) DO UPDATE SET opt_in_promo = 0, updated_at = excluded.updated_at`
  ).run(now);

  // 4) Dispatch promo to channel + email
  const dispatchRes = await requestApi(`/api/v49/publications/artikel/${pubId}/promo-dispatch`, {
    method: 'POST',
    cookie: adminCookie,
    body: { targetChannelIds: [chan.id], sendEmail: true, allActive: true },
  });
  assert.equal(dispatchRes.status, 201, dispatchRes.text);
  assert.equal(dispatchRes.json?.channelPostsCount, 1);
  assert.ok(Number(dispatchRes.json?.recipientCount || 0) >= 1);
  const distId = dispatchRes.json?.distributionId as string;

  // Verify opt-out user did NOT receive email log row
  const campId = dispatchRes.json?.emailCampaignId as string;
  if (campId) {
    const optedOutRow = db
      .prepare("SELECT id FROM email_logs WHERE campaign_id = ? AND recipient_email = 'duta.jateng@simulasi.dpbi.or.id'")
      .get(campId);
    assert.equal(optedOutRow, undefined, 'Opted-out user must not be emailed');
  }

  // 5) Deduplication prevents immediate duplicate dispatch
  const dupDispatch = await requestApi(`/api/v49/publications/artikel/${pubId}/promo-dispatch`, {
    method: 'POST',
    cookie: adminCookie,
    body: { targetChannelIds: [chan.id], sendEmail: true, allActive: true },
  });
  assert.equal(dupDispatch.status, 409);

  // 6) Cancel distribution
  const cancelRes = await requestApi(`/api/v49/publications/distributions/${distId}/cancel`, {
    method: 'POST',
    cookie: adminCookie,
    body: {},
  });
  assert.equal(cancelRes.status, 200);
  assert.equal(cancelRes.json?.status, 'dibatalkan');
});

test('Priority 6: Non-destructive soft delete, form delete-impact, Trash preview, restore & purge', async () => {
  const adminCookie = await loginAs('superadmin@simulasi.dpbi.or.id');
  const db = getDb();
  const now = new Date().toISOString();

  // Create form + submission, check delete-impact, soft-delete, preview in trash, restore, then purge
  const formId = 'form-soft-v411';
  db.prepare(
    `INSERT INTO dynamic_forms (id, slug, title, description, category, status, fields_json, created_by_id, created_by_name, created_at, updated_at)
     VALUES (?, 'form-v411-test', 'Formulir Evaluasi V4.11', 'Desc', 'survei', 'aktif', '[]', 'usr-super', 'Admin', ?, ?)`
  ).run(formId, now, now);
  db.prepare(
    `INSERT INTO dynamic_form_submissions (id, form_id, submission_code, applicant_name, applicant_email, answers_json, status, created_at, updated_at)
     VALUES ('sub-v411-1', ?, 'SUB-V411-001', 'Responden Satu', 'resp@dpbi.test', '{"q1":"ok"}', 'diterima', ?, ?)`
  ).run(formId, now, now);

  const impact = await requestApi(`/api/v49/forms/${formId}/delete-impact`, { cookie: adminCookie });
  assert.equal(impact.status, 200);
  assert.equal(impact.json?.submissionCount, 1);

  const softDel = await requestApi(`/api/v49/forms/${formId}`, {
    method: 'DELETE',
    cookie: adminCookie,
    body: { reason: 'Uji soft-delete formulir' },
  });
  assert.equal(softDel.status, 200);

  // Submission must STILL exist
  const subRow = db.prepare("SELECT id FROM dynamic_form_submissions WHERE id = 'sub-v411-1'").get();
  assert.ok(subRow, 'Submissions must be preserved after form soft-delete');

  // Trash preview shows kirimanResponden: 1 and auditLogsPreserved: true
  const previewTrash = await requestApi(`/api/system/trash/formulir/${formId}/preview`, { cookie: adminCookie });
  assert.equal(previewTrash.status, 200, previewTrash.text);
  assert.equal(previewTrash.json?.relatedCounts?.kirimanResponden, 1);
  assert.equal(previewTrash.json?.auditLogsPreserved, true);

  // Restore works
  const restoreRes = await requestApi(`/api/system/trash/formulir/${formId}/restore`, {
    method: 'POST',
    cookie: adminCookie,
    body: {},
  });
  assert.equal(restoreRes.status, 200);
  const formRestored = db.prepare('SELECT soft_deleted_at FROM dynamic_forms WHERE id = ?').get(formId) as {
    soft_deleted_at: string | null;
  };
  assert.equal(formRestored.soft_deleted_at, null);

  // Program soft delete -> appears in trash under program_kerja
  const progId = 'prog-soft-v411';
  db.prepare(
    `INSERT INTO flagship_programs (id, slug, name, tagline, description, objectives, bidang, lead_name, status, target_provinces, target_participants, period_label, is_public, updated_at)
     VALUES (?, 'prog-v411-test', 'Program Uji V4.11', 'Tag', 'Desc', 'Obj', 'Kebudayaan', 'Admin', 'aktif', 38, 100, '2026', 0, ?)`
  ).run(progId, now);

  const progDel = await requestApi(`/api/programs/${progId}`, {
    method: 'DELETE',
    cookie: adminCookie,
    body: { reason: 'Uji soft delete program' },
  });
  assert.equal(progDel.status, 200, progDel.text);

  const trashList = await requestApi('/api/system/trash?entityType=program_kerja', { cookie: adminCookie });
  assert.equal(trashList.status, 200);
  assert.ok(trashList.json?.items?.some((it: any) => it.id === progId));
});

test('Priority 7: Automation Rules Center, manual trigger, execution log & honest Hosting Readiness diagnostics', async () => {
  const adminCookie = await loginAs('superadmin@simulasi.dpbi.or.id');
  const dutaCookie = await loginAs('duta.jabar@simulasi.dpbi.or.id');

  // RBAC: Duta cannot access automation rules or hosting readiness
  const deniedRules = await requestApi('/api/system/automation/rules', { cookie: dutaCookie });
  assert.equal(deniedRules.status, 403);

  const rulesRes = await requestApi('/api/system/automation/rules', { cookie: adminCookie });
  assert.equal(rulesRes.status, 200, rulesRes.text);
  assert.ok(Array.isArray(rulesRes.json?.rules) && rulesRes.json.rules.length >= 4);
  const firstRule = rulesRes.json?.rules[0];

  // Toggle rule off then back on
  const toggleOff = await requestApi(`/api/system/automation/rules/${firstRule.ruleKey}/toggle`, {
    method: 'PATCH',
    cookie: adminCookie,
    body: { isEnabled: false },
  });
  assert.equal(toggleOff.status, 200);
  assert.equal(toggleOff.json?.isEnabled, false);

  const toggleOn = await requestApi(`/api/system/automation/rules/${firstRule.ruleKey}/toggle`, {
    method: 'PATCH',
    cookie: adminCookie,
    body: { isEnabled: true },
  });
  assert.equal(toggleOn.status, 200);
  assert.equal(toggleOn.json?.isEnabled, true);

  // Manual trigger records execution
  const trigRes = await requestApi(`/api/system/automation/rules/${firstRule.ruleKey}/trigger`, {
    method: 'POST',
    cookie: adminCookie,
    body: {},
  });
  assert.equal(trigRes.status, 200, trigRes.text);
  assert.ok(Array.isArray(trigRes.json?.results) && trigRes.json.results.length >= 1);

  const execRes = await requestApi('/api/system/automation/executions', { cookie: adminCookie });
  assert.equal(execRes.status, 200);
  assert.ok(execRes.json?.executions?.some((e: any) => e.ruleKey === firstRule.ruleKey));

  // Honest hosting readiness diagnostics
  const hostRes = await requestApi('/api/system/hosting-readiness', { cookie: adminCookie });
  assert.equal(hostRes.status, 200, hostRes.text);
  assert.equal(hostRes.json?.readiness?.cronSecretConfigured, true);
  assert.equal(hostRes.json?.readiness?.timezone, 'Asia/Jakarta');
  assert.equal(typeof hostRes.json?.readiness?.smtpConfigured, 'boolean');
  assert.equal(typeof hostRes.json?.readiness?.passengerDetected, 'boolean');
  assert.equal(hostRes.json?.readiness?.callInfrastructure?.turnConfigured, false);
  assert.equal(hostRes.json?.readiness?.callInfrastructure?.sfuConfigured, false);
});

test('Section F: WebRTC capabilities, P2P DM calls, SFU group block, expiring location, statuses, scheduled group msgs & Evidence Hold', async () => {
  const adminCookie = await loginAs('superadmin@simulasi.dpbi.or.id');
  const korwilCookie = await loginAs('korwil.jabar@simulasi.dpbi.or.id');
  const dutaJabarCookie = await loginAs('duta.jabar@simulasi.dpbi.or.id');
  const dutaJatengCookie = await loginAs('duta.jateng@simulasi.dpbi.or.id');
  const db = getDb();

  // 1. Honest Call Capabilities (no TURN/SFU env configured -> honest false)
  const capRes = await requestApi('/api/chat/call-capabilities', { cookie: adminCookie });
  assert.equal(capRes.status, 200, capRes.text);
  assert.equal(capRes.json?.capabilities?.signalingReady, true);
  assert.equal(capRes.json?.capabilities?.turnConfigured, false);
  assert.equal(capRes.json?.capabilities?.sfuConfigured, false);
  assert.equal(capRes.json?.capabilities?.p2pAudioVideoStatus, 'terbatas_stun_p2p');
  assert.equal(capRes.json?.capabilities?.groupCallStatus, 'memerlukan_sfu');

  // 2. Create Group & verify Group Call is honestly blocked (HTTP 422) when SFU is unconfigured
  const grpRes = await requestApi('/api/chat/rooms', {
    method: 'POST',
    cookie: adminCookie,
    body: {
      name: 'Grup Uji Komunikasi Lanjutan F',
      roomKind: 'group',
      roomType: 'kegiatan',
      memberIds: ['usr-duta-jabar', 'usr-korwil-jabar'],
    },
  });
  assert.equal(grpRes.status, 201, grpRes.text);
  const groupId = String(grpRes.json?.id);

  const groupCallFail = await requestApi(`/api/chat/rooms/${groupId}/calls`, {
    method: 'POST',
    cookie: adminCookie,
    body: { callType: 'video' },
  });
  assert.equal(groupCallFail.status, 422, groupCallFail.text);

  // 3. 1-on-1 DM WebRTC Call Lifecycle (start -> signal -> accept -> end)
  const dmRes = await requestApi('/api/chat/dm', {
    method: 'POST',
    cookie: adminCookie,
    body: { targetUserId: 'usr-duta-jabar' },
  });
  assert.equal(dmRes.status, 200, dmRes.text);
  const dmRoomId = String(dmRes.json?.room?.id);

  const dmCallRes = await requestApi(`/api/chat/rooms/${dmRoomId}/calls`, {
    method: 'POST',
    cookie: adminCookie,
    body: { callType: 'audio' },
  });
  assert.equal(dmCallRes.status, 201, dmCallRes.text);
  assert.ok(dmCallRes.json?.call?.initiatorUserId, 'Call creation must return initiatorUserId');
  assert.ok(dmCallRes.json?.call?.initiatorName, 'Call creation must return initiatorName');
  const callId = String(dmCallRes.json?.call?.id);

  const sigRes = await requestApi(`/api/chat/calls/${callId}/signal`, {
    method: 'POST',
    cookie: adminCookie,
    body: { signalType: 'offer', payload: { type: 'offer', sdp: 'v=0\r\n' } },
  });
  assert.equal(sigRes.status, 200, sigRes.text);

  // Callee can replay buffered offer signal even before opening modal; non-participant denied 403
  const replayDenied = await requestApi(`/api/chat/calls/${callId}/signals`, { cookie: dutaJatengCookie });
  assert.equal(replayDenied.status, 403);
  const replayOk = await requestApi(`/api/chat/calls/${callId}/signals`, { cookie: dutaJabarCookie });
  assert.equal(replayOk.status, 200, replayOk.text);
  assert.ok(replayOk.json?.signals?.some((s: any) => s.signalType === 'offer'));

  const accRes = await requestApi(`/api/chat/calls/${callId}/respond`, {
    method: 'POST',
    cookie: dutaJabarCookie,
    body: { action: 'accept' },
  });
  assert.equal(accRes.status, 200, accRes.text);
  assert.equal(accRes.json?.status, 'active');

  const endRes = await requestApi(`/api/chat/calls/${callId}/respond`, {
    method: 'POST',
    cookie: adminCookie,
    body: { action: 'end' },
  });
  assert.equal(endRes.status, 200, endRes.text);
  assert.equal(endRes.json?.status, 'ended');

  const afterEndSignals = await requestApi(`/api/chat/calls/${callId}/signals`, { cookie: dutaJabarCookie });
  assert.equal(afterEndSignals.status, 200);
  assert.equal(afterEndSignals.json?.signals?.length, 0, 'Call signal buffer must be cleared after call ends');

  // 4. Voluntary Location Sharing with consent, time limit & early stop
  const locDenied = await requestApi(`/api/chat/rooms/${groupId}/messages`, {
    method: 'POST',
    cookie: dutaJabarCookie,
    body: {
      messageType: 'location',
      locationLat: -6.914744,
      locationLng: 107.60981,
      locationLabel: 'Gedung Sate',
      locationConsent: false,
    },
  });
  assert.equal(locDenied.status, 422);

  const locOk = await requestApi(`/api/chat/rooms/${groupId}/messages`, {
    method: 'POST',
    cookie: dutaJabarCookie,
    body: {
      messageType: 'location',
      locationLat: -6.914744,
      locationLng: 107.60981,
      locationLabel: 'Gedung Sate Bandung',
      locationConsent: true,
      locationDurationMinutes: 30,
    },
  });
  assert.equal(locOk.status, 201, locOk.text);
  const locMsgId = String(locOk.json?.id);
  assert.ok(locOk.json?.locationExpiresAt);

  const stopLocRes = await requestApi(`/api/chat/messages/${locMsgId}/stop-location`, {
    method: 'POST',
    cookie: dutaJabarCookie,
    body: {},
  });
  assert.equal(stopLocRes.status, 200, stopLocRes.text);

  const afterStopMsgs = await requestApi(`/api/chat/rooms/${groupId}/messages`, { cookie: adminCookie });
  const stoppedMsg = afterStopMsgs.json?.messages?.find((m: any) => m.id === locMsgId);
  assert.equal(stoppedMsg?.locationExpired, true);
  assert.equal(stoppedMsg?.locationLat, null);
  assert.equal(stoppedMsg?.locationLng, null);

  // 5. Audience-Scoped Short Statuses
  const stAdmin = await requestApi('/api/chat/statuses', {
    method: 'POST',
    cookie: adminCookie,
    body: { textBody: 'Koordinasi internal pimpinan', audienceScope: 'admins_only', durationHours: 12 },
  });
  assert.equal(stAdmin.status, 201, stAdmin.text);

  const stProv = await requestApi('/api/chat/statuses', {
    method: 'POST',
    cookie: korwilCookie,
    body: { textBody: 'Agenda Jabar hari ini', audienceScope: 'same_province', durationHours: 12 },
  });
  assert.equal(stProv.status, 201, stProv.text);

  const listDutaJabar = await requestApi('/api/chat/statuses', { cookie: dutaJabarCookie });
  const listDutaJateng = await requestApi('/api/chat/statuses', { cookie: dutaJatengCookie });
  assert.ok(listDutaJabar.json?.statuses?.some((s: any) => s.id === stProv.json?.id));
  assert.ok(!listDutaJabar.json?.statuses?.some((s: any) => s.id === stAdmin.json?.id));
  assert.ok(!listDutaJateng.json?.statuses?.some((s: any) => s.id === stProv.json?.id));

  const viewRes = await requestApi(`/api/chat/statuses/${stProv.json?.id}/view`, {
    method: 'POST',
    cookie: dutaJabarCookie,
    body: {},
  });
  assert.equal(viewRes.status, 200);

  // 6. Scheduled messages in Groups
  const pastDueIso = new Date(Date.now() - 60_000).toISOString();
  const schedGroupRes = await requestApi(`/api/chat/rooms/${groupId}/messages`, {
    method: 'POST',
    cookie: adminCookie,
    body: {
      body: 'Pengingat terjadwal grup kegiatan',
      messageType: 'text',
      publishStatus: 'scheduled',
      scheduledFor: pastDueIso,
    },
  });
  assert.equal(schedGroupRes.status, 201, schedGroupRes.text);
  const schedMsgId = String(schedGroupRes.json?.id);

  // Hidden before scheduler runs
  const beforeSchedFetch = await requestApi(`/api/chat/rooms/${groupId}/messages`, { cookie: dutaJabarCookie });
  assert.ok(!beforeSchedFetch.json?.messages?.some((m: any) => m.id === schedMsgId));

  const { runSingleAutomationJob } = await import('./scheduler');
  const pubJob = await runSingleAutomationJob(db, 'scheduled_channel_updates');
  assert.equal(pubJob.ok, true);
  assert.ok(pubJob.affectedCount >= 1);

  const afterSchedFetch = await requestApi(`/api/chat/rooms/${groupId}/messages`, { cookie: dutaJabarCookie });
  assert.ok(afterSchedFetch.json?.messages?.some((m: any) => m.id === schedMsgId));

  // 7. Per-conversation preferences + disappearing retention + Evidence Hold protection
  const prefSave = await requestApi(`/api/chat/rooms/${groupId}/preferences`, {
    method: 'PATCH',
    cookie: adminCookie,
    body: {
      notificationMode: 'mentions_only',
      hidePreview: true,
      readReceiptOverride: 'always_off',
      disappearingTtlHours: 24,
    },
  });
  assert.equal(prefSave.status, 200, prefSave.text);
  assert.equal(prefSave.json?.preferences?.notificationMode, 'mentions_only');
  assert.equal(prefSave.json?.preferences?.hidePreview, true);
  assert.equal(prefSave.json?.preferences?.readReceiptOverride, 'always_off');
  assert.equal(prefSave.json?.preferences?.disappearingTtlHours, 24);

  const normalEph = await requestApi(`/api/chat/rooms/${groupId}/messages`, {
    method: 'POST',
    cookie: dutaJabarCookie,
    body: { body: 'Pesan sementara normal tanpa laporan' },
  });
  assert.equal(normalEph.status, 201, normalEph.text);
  const normalEphId = String(normalEph.json?.id);

  const reportedEph = await requestApi(`/api/chat/rooms/${groupId}/messages`, {
    method: 'POST',
    cookie: dutaJabarCookie,
    body: { body: 'Pesan yang dilaporkan sebagai bukti resmi' },
  });
  assert.equal(reportedEph.status, 201, reportedEph.text);
  const reportedEphId = String(reportedEph.json?.id);

  // Report places evidence_hold = 1
  const repRes = await requestApi(`/api/chat/messages/${reportedEphId}/report`, {
    method: 'POST',
    cookie: korwilCookie,
    body: { reason: 'Bukti pelanggaran kode etik yang harus diperiksa' },
  });
  assert.equal(repRes.status, 201, repRes.text);
  assert.equal(repRes.json?.evidenceHoldPlaced, true);

  // Simulate both messages having reached their ephemeral expiry time
  db.prepare('UPDATE chat_messages SET expires_at = ? WHERE id IN (?, ?)').run(pastDueIso, normalEphId, reportedEphId);

  const retJob = await runSingleAutomationJob(db, 'chat_ephemeral_retention');
  assert.equal(retJob.ok, true);
  assert.ok(retJob.affectedCount >= 1);

  const normalRow = db.prepare('SELECT deleted_at FROM chat_messages WHERE id = ?').get(normalEphId) as { deleted_at: string | null };
  const heldRow = db.prepare('SELECT deleted_at, evidence_hold FROM chat_messages WHERE id = ?').get(reportedEphId) as {
    deleted_at: string | null;
    evidence_hold: number;
  };
  assert.ok(normalRow.deleted_at, 'Normal expired ephemeral message must be archived');
  assert.equal(heldRow.deleted_at, null, 'Reported message under Evidence Hold MUST NOT be deleted by timer');
  assert.equal(heldRow.evidence_hold, 1);

  // Sender / moderator delete blocked by 423 while Evidence Hold is active
  const delHeldRes = await requestApi(`/api/chat/messages/${reportedEphId}`, {
    method: 'DELETE',
    cookie: dutaJabarCookie,
  });
  assert.equal(delHeldRes.status, 423, delHeldRes.text);

  // Room delete AND room trash purge are also blocked by 423 when evidence_hold exists inside room
  const delRoomBlocked = await requestApi(`/api/chat/rooms/${groupId}`, {
    method: 'DELETE',
    cookie: adminCookie,
    body: { reason: 'Uji blokir hapus ruang berbukti' },
  });
  assert.equal(delRoomBlocked.status, 423, delRoomBlocked.text);

  db.prepare('UPDATE chat_rooms SET soft_deleted_at = ? WHERE id = ?').run(pastDueIso, groupId);
  const purgeRoomBlocked = await requestApi(`/api/system/trash/grup_obrolan/${groupId}/purge`, {
    method: 'DELETE',
    cookie: adminCookie,
    body: { confirmPhrase: 'HAPUS PERMANEN', reason: 'Uji blokir purge ruang berbukti' },
  });
  assert.equal(purgeRoomBlocked.status, 423, purgeRoomBlocked.text);
  db.prepare('UPDATE chat_rooms SET soft_deleted_at = NULL WHERE id = ?').run(groupId);

  // Suspended room preserves even non-held ephemeral messages during investigation
  const suspEph = await requestApi(`/api/chat/rooms/${groupId}/messages`, {
    method: 'POST',
    cookie: dutaJabarCookie,
    body: { body: 'Pesan sementara saat ruang sedang ditangguhkan' },
  });
  assert.equal(suspEph.status, 201, suspEph.text);
  const suspEphId = String(suspEph.json?.id);
  db.prepare('UPDATE chat_messages SET expires_at = ? WHERE id = ?').run(pastDueIso, suspEphId);
  db.prepare('UPDATE chat_rooms SET suspended_at = ? WHERE id = ?').run(pastDueIso, groupId);
  await runSingleAutomationJob(db, 'chat_ephemeral_retention');
  const suspRow = db.prepare('SELECT deleted_at FROM chat_messages WHERE id = ?').get(suspEphId) as { deleted_at: string | null };
  assert.equal(suspRow.deleted_at, null, 'Suspended room ephemeral message must be preserved during investigation');
  db.prepare('UPDATE chat_rooms SET suspended_at = NULL WHERE id = ?').run(groupId);

  // Trash purge blocked by 423 even if soft_deleted_at were populated
  db.prepare('UPDATE chat_messages SET soft_deleted_at = ? WHERE id = ?').run(pastDueIso, reportedEphId);
  const purgeHeldRes = await requestApi(`/api/system/trash/pesan_obrolan/${reportedEphId}/purge`, {
    method: 'DELETE',
    cookie: adminCookie,
    body: { confirmPhrase: 'HAPUS PERMANEN', reason: 'Uji penahanan bukti' },
  });
  assert.equal(purgeHeldRes.status, 423, purgeHeldRes.text);
  db.prepare('UPDATE chat_messages SET soft_deleted_at = NULL WHERE id = ?').run(reportedEphId);
});

test('v4.11.0 Release Alignment: version 4.11.0 across overview/readiness/db & SQLite integrity clean', async () => {
  const adminCookie = await loginAs('superadmin@simulasi.dpbi.or.id');
  const db = getDb();
  const sysOv = await requestApi('/api/system/overview', { cookie: adminCookie });
  assert.equal(sysOv.status, 200);
  assert.equal(sysOv.json?.version, '4.11.0');

  const sysReady = await requestApi('/api/system/launch-readiness', { cookie: adminCookie });
  assert.equal(sysReady.status, 200);
  assert.equal(sysReady.json?.version, '4.11.0');

  const appVerRow = db.prepare("SELECT value FROM system_settings WHERE key = 'app_version'").get() as { value?: string };
  assert.equal(appVerRow?.value, '4.11.0');

  const integ = db.prepare('PRAGMA integrity_check').get() as { integrity_check: string };
  const fk = db.prepare('PRAGMA foreign_key_check').all();
  assert.equal(integ.integrity_check, 'ok');
  assert.equal(fk.length, 0);
});

test('v4.11.0 PDF Runtime: safe Ghostscript executable resolution across standard & custom paths', async () => {
  const { resolveGhostscriptExecutable } = await import('./docPdfService');
  const prevGsPath = process.env.GHOSTSCRIPT_PATH;
  try {
    delete process.env.GHOSTSCRIPT_PATH;
    const gsBin = resolveGhostscriptExecutable();
    assert.ok(gsBin, 'Ghostscript executable must resolve cleanly on CI/server');
    assert.ok(fs.existsSync(gsBin));

    // Malformed or nonexistent override must safely fall back to known standard paths without injection
    process.env.GHOSTSCRIPT_PATH = '/nonexistent/gs;rm -rf /';
    const fallbackBin = resolveGhostscriptExecutable();
    assert.equal(fallbackBin, gsBin);
  } finally {
    if (prevGsPath === undefined) {
      delete process.env.GHOSTSCRIPT_PATH;
    } else {
      process.env.GHOSTSCRIPT_PATH = prevGsPath;
    }
  }
});
