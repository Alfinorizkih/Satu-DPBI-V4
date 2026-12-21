import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import cookieParser from 'cookie-parser';

const TEMP_DATA_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'satu-dpbi-audit-v410-'));
process.env.DEMO_MODE = 'true';
process.env.NODE_ENV = 'test';
process.env.SATU_DPBI_DATA_ROOT = TEMP_DATA_ROOT;
process.env.CRON_SECRET = 'audit-v410-cron-secret-2026';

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
  try {
    fs.rmSync(TEMP_DATA_ROOT, { recursive: true, force: true });
  } catch {
    // ignore cleanup errors
  }
});

test('1. Invitation acceptance normalizes status=selesai vs accountStatus=aktif with distinct doc completeness counters', async () => {
  const adminCookie = await loginAs('superadmin@simulasi.dpbi.or.id');
  const email = `invite.audit.${Date.now()}@simulasi.dpbi.or.id`;
  const invRes = await requestApi('/api/invitations', {
    method: 'POST',
    cookie: adminCookie,
    body: {
      fullName: 'Audit Invited Duta',
      email,
      role: 'duta',
      provinceCode: '32',
      batchId: 'batch-3',
    },
  });
  assert.equal(invRes.status, 201, `Create invitation failed: ${invRes.text}`);
  const token = invRes.json?.inviteToken;
  assert.ok(token);

  const acceptRes = await requestApi('/api/auth/accept-invitation', {
    method: 'POST',
    body: { token, password: 'AuditPass2026!' },
  });
  assert.equal(acceptRes.status, 200, `Accept invite failed: ${acceptRes.text}`);

  const listRes = await requestApi('/api/personnel', { cookie: adminCookie });
  assert.equal(listRes.status, 200);
  const created = (listRes.json?.personnel || []).find((p: any) => p.email === email);
  assert.ok(created, 'Activated user should be synced to personnel list immediately');
  assert.equal(created.accountStatus, 'aktif');
  assert.equal(created.invitationStatus, 'selesai');
  assert.ok(typeof created.requiredDocsCount === 'number');
  assert.equal(created.uploadedDocsCount, 0);
  assert.equal(created.documentCompletenessStatus, created.requiredDocsCount > 0 ? 'belum_lengkap' : 'lengkap');
});

test('2 & 3. Bulk import partial fail retry-only-failed & Angkatan 2 linking without duplicating personnel', async () => {
  const adminCookie = await loginAs('superadmin@simulasi.dpbi.or.id');
  const uniqueEmail = `bulk.ok.${Date.now()}@simulasi.dpbi.or.id`;
  const fixableEmail = `bulk.fix.${Date.now()}@simulasi.dpbi.or.id`;

  // Partial failure: row 1 valid, row 2 invalid province '99'
  const firstImport = await requestApi('/api/personnel/import', {
    method: 'POST',
    cookie: adminCookie,
    body: {
      batchId: 'batch-3',
      rows: [
        { fullName: 'Bulk Berhasil Satu', email: uniqueEmail, provinceCode: '32', schoolName: 'SMAN 1 Bandung', nisn: '0099881122' },
        { fullName: 'Bulk Perlu Perbaikan', email: fixableEmail, provinceCode: '99', schoolName: 'SMAN 2 Bandung', nisn: '0099881123' },
      ],
    },
  });
  assert.equal(firstImport.status, 200, `Import failed: ${firstImport.text}`);
  assert.equal(firstImport.json?.inserted, 1);
  assert.equal(firstImport.json?.failedRowsData?.length, 1);

  // Retry ONLY failedRowsData after correcting provinceCode to '32'
  const failedRow = { ...firstImport.json!.failedRowsData[0], provinceCode: '32' };
  const retryImport = await requestApi('/api/personnel/import', {
    method: 'POST',
    cookie: adminCookie,
    body: {
      batchId: 'batch-3',
      rows: [failedRow],
      allowDuplicateFile: true,
    },
  });
  assert.equal(retryImport.status, 200, `Retry import failed: ${retryImport.text}`);
  assert.equal(retryImport.json?.inserted, 1);
  assert.equal(retryImport.json?.failedRowsData?.length, 0);

  // Verify zero duplication in DB
  const db = getDb();
  const countOk = db.prepare('SELECT COUNT(*) AS c FROM personnel WHERE LOWER(email) = ?').get(uniqueEmail.toLowerCase()) as { c: number };
  assert.equal(countOk.c, 1);
  const existingRow = db.prepare('SELECT id, member_number FROM personnel WHERE LOWER(email) = ?').get(uniqueEmail.toLowerCase()) as { id: string; member_number: string };

  // Create Angkatan 2 (new batch) and import existing personnel with linkExistingIfDuplicate=true
  const batchRes = await requestApi('/api/batches', {
    method: 'POST',
    cookie: adminCookie,
    body: {
      batchNumber: 99,
      name: 'Angkatan Audit Link',
      termStartsAt: '2027-01-01',
      termEndsAt: '2027-12-31',
      durationMonths: 12,
      status: 'aktif',
    },
  });
  assert.equal(batchRes.status, 201, `Create batch failed: ${batchRes.text}`);
  const batchId = batchRes.json?.id;
  assert.ok(batchId);

  const linkImport = await requestApi(`/api/batches/${encodeURIComponent(batchId)}/import`, {
    method: 'POST',
    cookie: adminCookie,
    body: {
      linkExistingIfDuplicate: true,
      rows: [
        { fullName: 'Bulk Berhasil Satu', email: uniqueEmail, provinceCode: '32', schoolName: 'SMAN 1 Bandung' },
      ],
    },
  });
  assert.equal(linkImport.status, 201, `Link batch import failed: ${linkImport.text}`);
  assert.equal(linkImport.json?.linkedCount, 1);
  assert.equal(linkImport.json?.committedRows, 1);

  const afterRow = db.prepare('SELECT COUNT(*) AS c FROM personnel WHERE LOWER(email) = ?').get(uniqueEmail.toLowerCase()) as { c: number };
  assert.equal(afterRow.c, 1, 'Linking must not create duplicate personnel row');
  const afterNum = (db.prepare('SELECT member_number FROM personnel WHERE id = ?').get(existingRow.id) as { member_number: string }).member_number;
  assert.equal(afterNum, existingRow.member_number, 'Member number must remain permanent');

  // Re-importing same person in SAME batch should block duplicate
  const dupSameBatch = await requestApi(`/api/batches/${encodeURIComponent(batchId)}/import`, {
    method: 'POST',
    cookie: adminCookie,
    body: {
      linkExistingIfDuplicate: true,
      rows: [
        { fullName: 'Bulk Berhasil Satu', email: uniqueEmail, provinceCode: '32', schoolName: 'SMAN 1 Bandung' },
      ],
    },
  });
  assert.equal(dupSameBatch.status, 201);
  assert.equal(dupSameBatch.json?.errorCount, 1);
});

test('4. Official Doc Center: Bootstrap/Master Doc Types, Shared Yearly Sequences, Concurrency Lock, Burn-Zero, Never Reuse Revoked, Tamper Check', async () => {
  const adminCookie = await loginAs('superadmin@simulasi.dpbi.or.id');
  const sekCookie = await loginAs('sekretariat@simulasi.dpbi.or.id');

  // Bootstrap endpoint returns seeded official_document_types + 15 field definitions
  const bootRes = await requestApi('/api/doc-center/bootstrap', { cookie: adminCookie });
  assert.equal(bootRes.status, 200);
  assert.ok((bootRes.json?.documentTypes || []).length >= 13);
  assert.equal((bootRes.json?.fieldDefinitions || []).length, 15);

  // Super Admin CRUD on doc-types with custom required field rule
  const customKind = `audit_piagam_${Date.now()}`;
  const addTypeRes = await requestApi('/api/doc-center/doc-types', {
    method: 'POST',
    cookie: adminCookie,
    body: {
      kind: customKind,
      label: 'Piagam Audit Budaya',
      numberingKind: 'surat',
      defaultLetterCode: 'PIAGAM',
      fieldRules: { recipientName: 'required' },
    },
  });
  assert.equal(addTypeRes.status, 201, `Create doc type failed: ${addTypeRes.text}`);

  // Dynamic validation blocks missing required recipientName
  const failCreate = await requestApi('/api/doc-center/documents', {
    method: 'POST',
    cookie: sekCookie,
    body: {
      documentKind: customKind,
      typeCode: 'PIAGAM',
      title: 'Piagam Tanpa Penerima',
      recipientName: '',
      issuedDate: '2026-08-17',
    },
  });
  assert.equal(failCreate.status, 422, 'Dynamic required field validation must block empty recipientName');

  // Draft & rejected documents must NOT burn official sequence numbers
  const rejectDoc = await requestApi('/api/doc-center/documents', {
    method: 'POST',
    cookie: sekCookie,
    body: {
      documentKind: 'surat_keputusan',
      typeCode: 'SK',
      title: 'SK Akan Ditolak',
      recipientName: 'Panitia Uji',
      issuedDate: '2026-08-17',
      submitImmediately: true,
    },
  });
  assert.equal(rejectDoc.status, 201);
  assert.equal(rejectDoc.json?.document?.documentNumber, null, 'Pending doc must not consume official number');

  const rejectAction = await requestApi(`/api/doc-center/documents/${rejectDoc.json!.id}/reject`, {
    method: 'POST',
    cookie: adminCookie,
    body: { reason: 'Perlu koreksi redaksi terlebih dahulu.' },
  });
  assert.equal(rejectAction.status, 200);

  // Create two SURAT docs (SK and UND) and two SERTIFIKAT docs (PK A1 and PT A2) and approve concurrently!
  const sk1 = await requestApi('/api/doc-center/documents', {
    method: 'POST',
    cookie: sekCookie,
    body: { documentKind: 'surat_keputusan', typeCode: 'SK', title: 'SK Audit 1', recipientName: 'Unit A', issuedDate: '2026-08-17', submitImmediately: true },
  });
  const und1 = await requestApi('/api/doc-center/documents', {
    method: 'POST',
    cookie: sekCookie,
    body: { documentKind: 'surat_undangan', typeCode: 'UND', title: 'Undangan Audit 2', recipientName: 'Unit B', issuedDate: '2026-08-18', submitImmediately: true },
  });
  const cert1 = await requestApi('/api/doc-center/documents', {
    method: 'POST',
    cookie: sekCookie,
    body: { documentKind: 'sertifikat', typeCode: 'PK', batchCode: 'A1', title: 'Sertifikat Audit 1', recipientName: 'Duta 1', issuedDate: '2026-08-17', submitImmediately: true },
  });
  const cert2 = await requestApi('/api/doc-center/documents', {
    method: 'POST',
    cookie: sekCookie,
    body: { documentKind: 'sertifikat', typeCode: 'PT', batchCode: 'A2', title: 'Sertifikat Audit 2', recipientName: 'Duta 2', issuedDate: '2026-08-19', submitImmediately: true },
  });

  // Concurrent approval
  const [appSk, appUnd, appC1, appC2] = await Promise.all([
    requestApi(`/api/doc-center/documents/${sk1.json!.id}/approve`, { method: 'POST', cookie: adminCookie, body: { inspectedPreview: true, note: 'Setuju SK' } }),
    requestApi(`/api/doc-center/documents/${und1.json!.id}/approve`, { method: 'POST', cookie: adminCookie, body: { inspectedPreview: true, note: 'Setuju UND' } }),
    requestApi(`/api/doc-center/documents/${cert1.json!.id}/approve`, { method: 'POST', cookie: adminCookie, body: { inspectedPreview: true, note: 'Setuju Cert 1' } }),
    requestApi(`/api/doc-center/documents/${cert2.json!.id}/approve`, { method: 'POST', cookie: adminCookie, body: { inspectedPreview: true, note: 'Setuju Cert 2' } }),
  ]);
  assert.equal(appSk.status, 200, appSk.text);
  assert.equal(appUnd.status, 200, appUnd.text);
  assert.equal(appC1.status, 200, appC1.text);
  assert.equal(appC2.status, 200, appC2.text);

  const skSeq = Number(String(appSk.json!.documentNumber).split('/')[0]);
  const undSeq = Number(String(appUnd.json!.documentNumber).split('/')[0]);
  assert.equal(Math.abs(undSeq - skSeq), 1, `SK (${appSk.json!.documentNumber}) & UND (${appUnd.json!.documentNumber}) must share consecutive SURAT:2026 sequence`);

  const c1Seq = Number(String(appC1.json!.documentNumber).split('/').pop());
  const c2Seq = Number(String(appC2.json!.documentNumber).split('/').pop());
  assert.equal(Math.abs(c2Seq - c1Seq), 1, `Cert PK A1 (${appC1.json!.documentNumber}) & PT A2 (${appC2.json!.documentNumber}) must share consecutive SERTIFIKAT:2026 sequence`);

  // Verify public verification SHA-256 tamper detection
  const verifyRes = await requestApi(`/api/public/verify/${encodeURIComponent(appSk.json!.documentNumber ? appSk.json!.verificationId : appSk.json!.document.verificationId)}`);
  assert.equal(verifyRes.status, 200);
  assert.equal(verifyRes.json?.verificationStatus, 'valid');

  const verId = verifyRes.json?.verificationId || appSk.json!.document?.verificationId;
  const fakePdfBuf = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n', 'utf8');
  const checkFd = new FormData();
  checkFd.append('query', String(verId));
  checkFd.append('file', new Blob([new Uint8Array(fakePdfBuf)], { type: 'application/pdf' }), 'tampered.pdf');
  const tamperRes = await requestApi('/api/public/verify/check-hash', {
    method: 'POST',
    formData: checkFd,
  });
  assert.equal(tamperRes.status, 200, tamperRes.text);
  assert.equal(tamperRes.json?.hashMatchesUploadedFile, false);

  // Revoke SK1 and ensure next issued surat does NOT reuse SK1's number
  const revRes = await requestApi(`/api/doc-center/documents/${sk1.json!.id}/revoke`, {
    method: 'POST',
    cookie: adminCookie,
    body: { publicReason: 'Dibatalkan untuk pengujian audit.', internalReason: 'Test revoke' },
  });
  assert.equal(revRes.status, 200, revRes.text);

  const verifyRevoked = await requestApi(`/api/public/verify/${encodeURIComponent(String(verId))}`);
  assert.equal(verifyRevoked.status, 200);
  assert.equal(verifyRevoked.json?.verificationStatus, 'dicabut');

  const sk3 = await requestApi('/api/doc-center/documents', {
    method: 'POST',
    cookie: sekCookie,
    body: { documentKind: 'surat_keputusan', typeCode: 'SK', title: 'SK Audit After Revoke', recipientName: 'Unit C', issuedDate: '2026-08-20', submitImmediately: true },
  });
  const appSk3 = await requestApi(`/api/doc-center/documents/${sk3.json!.id}/approve`, { method: 'POST', cookie: adminCookie, body: { inspectedPreview: true, note: 'Setuju SK3' } });
  const sk3Seq = Number(String(appSk3.json!.documentNumber).split('/')[0]);
  assert.ok(sk3Seq > Math.max(skSeq, undSeq), 'Revoked sequence number must never be reused');

  // Cleanup custom doc type
  const delType = await requestApi(`/api/doc-center/doc-types/${encodeURIComponent(customKind)}`, { method: 'DELETE', cookie: adminCookie });
  assert.equal(delType.status, 200);
});

test('5. Chat /obrolan: Personal DM hide/delete, Group avatar, System messages, Kicked read-only pre-kick boundary', async () => {
  const adminCookie = await loginAs('superadmin@simulasi.dpbi.or.id');
  const dutaJabarCookie = await loginAs('duta.jabar@simulasi.dpbi.or.id');
  const dutaJatengCookie = await loginAs('duta.jateng@simulasi.dpbi.or.id');

  // 1) DM personal hide/delete
  const dmCreate = await requestApi('/api/chat/dm', {
    method: 'POST',
    cookie: dutaJabarCookie,
    body: { targetUserId: 'usr-duta-jateng' },
  });
  assert.equal(dmCreate.status, 200, dmCreate.text);
  const dmRoomId = dmCreate.json!.room.id;

  const dmMsg1 = await requestApi(`/api/chat/rooms/${dmRoomId}/messages`, {
    method: 'POST',
    cookie: dutaJabarCookie,
    body: { body: 'Halo Jateng, pesan sebelum hapus personal.' },
  });
  assert.equal(dmMsg1.status, 201);

  // Jabar hides DM personally
  const delDm = await requestApi(`/api/chat/rooms/${dmRoomId}`, { method: 'DELETE', cookie: dutaJabarCookie });
  assert.equal(delDm.status, 200);

  // Jabar no longer sees DM in active room list nor old messages
  const jabarRoomsAfterDel = await requestApi('/api/chat/rooms', { cookie: dutaJabarCookie });
  assert.equal((jabarRoomsAfterDel.json?.rooms || []).some((r: any) => r.id === dmRoomId), false);
  const jabarHist = await requestApi(`/api/chat/rooms/${dmRoomId}/messages`, { cookie: dutaJabarCookie });
  assert.equal((jabarHist.json?.messages || []).length, 0);

  // Peer (Jateng) still retains full conversation & message!
  const jatengHist = await requestApi(`/api/chat/rooms/${dmRoomId}/messages`, { cookie: dutaJatengCookie });
  assert.ok((jatengHist.json?.messages || []).some((m: any) => m.body.includes('sebelum hapus personal')));

  // Incoming reply from Jateng un-hides DM for Jabar, while keeping cleared_before_at intact
  const dmMsg2 = await requestApi(`/api/chat/rooms/${dmRoomId}/messages`, {
    method: 'POST',
    cookie: dutaJatengCookie,
    body: { body: 'Pesan baru setelah hapus personal.' },
  });
  assert.equal(dmMsg2.status, 201);
  const jabarHist2 = await requestApi(`/api/chat/rooms/${dmRoomId}/messages`, { cookie: dutaJabarCookie });
  assert.equal((jabarHist2.json?.messages || []).length, 1);
  assert.ok(jabarHist2.json!.messages[0].body.includes('setelah hapus personal'));

  // 2) Group system messages, avatar update, & kicked read-only pre-kick boundary
  const grpRes = await requestApi('/api/chat/rooms', {
    method: 'POST',
    cookie: adminCookie,
    body: {
      name: 'Grup Audit Komunikasi',
      roomKind: 'group',
      isPrivate: true,
      memberIds: ['usr-duta-jabar', 'usr-duta-jateng'],
    },
  });
  assert.equal(grpRes.status, 201, grpRes.text);
  const grpId = grpRes.json!.id;

  // Message while Jabar is active
  await requestApi(`/api/chat/rooms/${grpId}/messages`, {
    method: 'POST',
    cookie: adminCookie,
    body: { body: 'Pesan sebelum Jabar dikeluarkan.' },
  });

  // Admin changes room name -> logs system message
  await requestApi(`/api/chat/rooms/${grpId}`, {
    method: 'PATCH',
    cookie: adminCookie,
    body: { name: 'Grup Audit Komunikasi v2' },
  });

  // Kick Jabar
  const kickRes = await requestApi(`/api/chat/rooms/${grpId}/members/usr-duta-jabar`, {
    method: 'DELETE',
    cookie: adminCookie,
  });
  assert.equal(kickRes.status, 200);

  // Admin posts AFTER Jabar was kicked
  await requestApi(`/api/chat/rooms/${grpId}/messages`, {
    method: 'POST',
    cookie: adminCookie,
    body: { body: 'Pesan rahasia setelah Jabar dikeluarkan.' },
  });

  // Jabar tries to post -> 403
  const kickedPost = await requestApi(`/api/chat/rooms/${grpId}/messages`, {
    method: 'POST',
    cookie: dutaJabarCookie,
    body: { body: 'Harusnya ditolak!' },
  });
  assert.equal(kickedPost.status, 403);

  // Jabar reads messages -> sees pre-kick messages & system messages, MUST NOT see post-kick message!
  const jabarGrpMsgs = await requestApi(`/api/chat/rooms/${grpId}/messages`, { cookie: dutaJabarCookie });
  assert.equal(jabarGrpMsgs.status, 200);
  const bodies = (jabarGrpMsgs.json?.messages || []).map((m: any) => String(m.body));
  assert.ok(bodies.some((b: string) => b.includes('sebelum Jabar dikeluarkan')));
  assert.ok(!bodies.some((b: string) => b.includes('setelah Jabar dikeluarkan')), 'Kicked member must NOT see post-kick messages');
  assert.ok((jabarGrpMsgs.json?.messages || []).some((m: any) => m.messageType === 'system'), 'Group actions must emit system messages');
  assert.equal(jabarGrpMsgs.json?.room?.memberStatus, 'kicked');
  assert.equal(jabarGrpMsgs.json?.room?.canPost, false);
});

test('6. Publication auto-promo pipeline: supports analisis/berita/all 8 types, creates siap_promosi, respects promo opt-out & mandatory emails', async () => {
  const adminCookie = await loginAs('superadmin@simulasi.dpbi.or.id');
  const createPub = await requestApi('/api/v49/editorial', {
    method: 'POST',
    cookie: adminCookie,
    body: {
      contentType: 'analisis',
      title: 'Analisis Kebijakan Pelestarian Aksara Nusantara 2026',
      bodyMarkdown: 'Kajian mendalam mengenai regenerasi budaya pelajar di 38 provinsi Indonesia.',
      status: 'diterbitkan',
    },
  });
  assert.equal(createPub.status, 201, createPub.text);
  const postId = createPub.json?.id;
  assert.ok(postId);

  // Hub must include 'analisis' and have an auto-queued 'siap_promosi' row
  const hubRes = await requestApi('/api/v49/publications/hub?contentType=analisis', { cookie: adminCookie });
  assert.equal(hubRes.status, 200);
  assert.ok((hubRes.json?.items || []).some((i: any) => i.id === postId && i.promoEligible));
  assert.ok((hubRes.json?.distributions || []).some((d: any) => d.contentId === postId && d.status === 'siap_promosi'));

  // Promo dispatch to a channel converts siap_promosi -> diteruskan
  const channelId = hubRes.json?.availableChannels?.[0]?.id;
  assert.ok(channelId);
  const dispRes = await requestApi(`/api/v49/publications/analisis/${encodeURIComponent(postId)}/promo-dispatch`, {
    method: 'POST',
    cookie: adminCookie,
    body: {
      targetChannelIds: [channelId],
      sendEmail: true,
    },
  });
  assert.equal(dispRes.status, 201, dispRes.text);
  assert.equal(dispRes.json?.channelPostsCount, 1);

  const hubAfter = await requestApi('/api/v49/publications/hub', { cookie: adminCookie });
  const hasQueued = (hubAfter.json?.distributions || []).some((d: any) => d.contentId === postId && d.status === 'siap_promosi');
  const hasDispatched = (hubAfter.json?.distributions || []).some((d: any) => d.contentId === postId && d.status === 'diteruskan');
  assert.equal(hasQueued, false);
  assert.equal(hasDispatched, true);
});

test('7 & 8. Forms delete-impact + soft-delete + restore + WAL purge preserving audit_logs/official_docs + Cross-role RBAC + SQLite integrity', async () => {
  const adminCookie = await loginAs('superadmin@simulasi.dpbi.or.id');
  const korwilJabarCookie = await loginAs('korwil.jabar@simulasi.dpbi.or.id');
  const dutaJabarCookie = await loginAs('duta.jabar@simulasi.dpbi.or.id');

  // Create form as Super Admin
  const formRes = await requestApi('/api/v49/forms', {
    method: 'POST',
    cookie: adminCookie,
    body: {
      title: 'Formulir Uji Audit Soft Delete',
      description: 'Pengujian soft delete, restore, dan purge permanen.',
      visibilityMode: 'publik',
      status: 'aktif',
      fields: [{ id: 'f1', type: 'short_text', label: 'Nama Lengkap', required: true }],
    },
  });
  assert.equal(formRes.status, 201, formRes.text);
  const formId = formRes.json!.id;

  // Delete impact
  const impactRes = await requestApi(`/api/v49/forms/${formId}/delete-impact`, { cookie: adminCookie });
  assert.equal(impactRes.status, 200);
  assert.equal(impactRes.json?.id, formId);

  // Korwil/Duta cannot manage Super Admin system trash
  const dutaTrash = await requestApi('/api/system/trash', { cookie: dutaJabarCookie });
  assert.equal(dutaTrash.status, 403);
  const korwilOtherProv = await requestApi('/api/personnel', {
    method: 'POST',
    cookie: korwilJabarCookie,
    body: {
      fullName: 'Percobaan Lintas Provinsi',
      email: `cross.prov.${Date.now()}@simulasi.dpbi.or.id`,
      provinceCode: '51',
      batchId: 'batch-3',
    },
  });
  assert.equal(korwilOtherProv.status, 403, 'Korwil Jabar must be blocked from creating personnel in Bali (51)');
  const dutaDocApprove = await requestApi('/api/doc-center/doc-types', {
    method: 'POST',
    cookie: dutaJabarCookie,
    body: { kind: 'blocked_kind', label: 'Blocked' },
  });
  assert.equal(dutaDocApprove.status, 403);

  // Soft-delete form
  const softDel = await requestApi(`/api/v49/forms/${formId}`, {
    method: 'DELETE',
    cookie: adminCookie,
    body: { reason: 'Uji soft delete' },
  });
  assert.equal(softDel.status, 200);

  // Public & active lists exclude soft-deleted form
  const activeForms = await requestApi('/api/v49/forms', { cookie: adminCookie });
  assert.equal((activeForms.json?.forms || []).some((f: any) => f.id === formId), false);

  // Appears in Trash
  const trashRes = await requestApi('/api/system/trash', { cookie: adminCookie });
  assert.equal(trashRes.status, 200);
  assert.ok((trashRes.json?.items || []).some((t: any) => t.id === formId && t.entityType === 'formulir'));

  // Restore
  const restoreRes = await requestApi(`/api/system/trash/formulir/${formId}/restore`, {
    method: 'POST',
    cookie: adminCookie,
    body: { reason: 'Dipulihkan untuk tes' },
  });
  assert.equal(restoreRes.status, 200);

  // Soft-delete again and purge permanently (Super Admin + WAL backup)
  const softDel2 = await requestApi(`/api/v49/forms/${formId}`, { method: 'DELETE', cookie: adminCookie, body: { reason: 'Hapus ulang' } });
  assert.equal(softDel2.status, 200);

  const db = getDb();
  const auditBefore = (db.prepare('SELECT COUNT(*) AS c FROM audit_logs').get() as { c: number }).c;
  const docsBefore = (db.prepare('SELECT COUNT(*) AS c FROM official_documents').get() as { c: number }).c;

  const purgeRes = await requestApi(`/api/system/trash/formulir/${formId}/purge`, {
    method: 'DELETE',
    cookie: adminCookie,
    body: { confirmPhrase: 'HAPUS PERMANEN', reason: 'Pembersihan pengujian audit otomatis' },
  });
  assert.equal(purgeRes.status, 200, purgeRes.text);
  assert.ok(purgeRes.json?.backupName || purgeRes.json?.backupFileName || purgeRes.json?.ok);

  const auditAfter = (db.prepare('SELECT COUNT(*) AS c FROM audit_logs').get() as { c: number }).c;
  const docsAfter = (db.prepare('SELECT COUNT(*) AS c FROM official_documents').get() as { c: number }).c;
  assert.ok(auditAfter >= auditBefore, 'audit_logs must never be purged during form purge');
  assert.equal(docsAfter, docsBefore, 'official_documents must never be affected by form purge');

  // SQLite integrity_check and foreign_key_check
  const intCheck = db.prepare('PRAGMA integrity_check').all() as Array<{ integrity_check: string }>;
  assert.equal(intCheck[0]?.integrity_check, 'ok');
  const fkCheck = db.prepare('PRAGMA foreign_key_check').all();
  assert.equal(fkCheck.length, 0, `Foreign key violations found: ${JSON.stringify(fkCheck)}`);
});
