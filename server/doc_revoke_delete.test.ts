import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test, { after, before } from 'node:test';
import cookieParser from 'cookie-parser';
import express from 'express';

const TEMP_DATA_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'satu-dpbi-doc-revoke-del-test-'));
process.env.DEMO_MODE = 'true';
process.env.NODE_ENV = 'test';
process.env.SATU_DPBI_DATA_ROOT = TEMP_DATA_ROOT;

const { getDb, PRIVATE_STORAGE_DIR, resetDbConnection } = await import('./db');
const { ensureOfficialDemoPdfFiles, ensureSeeded } = await import('./seed');
const { registerCoreRoutes } = await import('./routes');
const { registerModuleRoutes } = await import('./routes_modules');
const { registerWorkflowAndEmailRoutes } = await import('./routes_workflow_email');
const { registerProgramAndCorrespondenceRoutes } = await import('./routes_programs_correspondence');
const { registerAddendumRoutes } = await import('./routes_addendum');
const { registerDocVerifyRoutes } = await import('./routes_doc_verify');
const { requireNotInMaintenance, requireSafeOrigin } = await import('./security');
const { previewNextOfficialNumber } = await import('./docPdfService');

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
  return {
    status: res.status,
    headers: res.headers,
    buf,
    text,
    json,
    setCookie: cookies[0] || null,
  };
}

async function loginAs(email: string, password = 'Simulasi2026!'): Promise<string> {
  const res = await requestRaw('/api/auth/login', {
    method: 'POST',
    body: { email, password },
  });
  assert.equal(res.status, 200, `Login failed for ${email}: ${res.text}`);
  if (res.json?.requiresOtp) {
    const challengeId = String(res.json.challengeId || '');
    const otpCode = String(res.json.sandboxOtpPreview || '');
    const verifyRes = await requestRaw('/api/auth/verify-otp', {
      method: 'POST',
      body: { challengeId, otpCode },
    });
    assert.equal(verifyRes.status, 200, `OTP failed: ${verifyRes.text}`);
    assert.ok(verifyRes.setCookie);
    return verifyRes.setCookie!;
  }
  assert.ok(res.setCookie);
  return res.setCookie!;
}

async function createAndApproveOfficialDoc(
  cookie: string,
  overrides: Record<string, unknown> = {}
) {
  const createRes = await requestRaw('/api/doc-center/documents', {
    method: 'POST',
    cookie,
    body: {
      documentKind: 'surat_tugas',
      title: 'Surat Tugas Uji Siklus Hidup Dokumen',
      subject: 'Audit Siklus Hidup v5.0',
      recipientName: 'Raka Pratama',
      unitOrRegion: 'Nasional',
      submitImmediately: true,
      ...overrides,
    },
  });
  assert.equal(createRes.status, 201, createRes.text);
  const createdDoc = createRes.json?.document as Record<string, unknown>;
  const docId = String(createdDoc.id);

  const approveRes = await requestRaw(`/api/doc-center/documents/${docId}/approve`, {
    method: 'POST',
    cookie,
    body: { inspectedPreview: true, trustLevel: 'satu_dpbi_internal_tte' },
  });
  assert.equal(approveRes.status, 200, approveRes.text);
  return approveRes.json?.document as Record<string, unknown>;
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

test('5.A Revoke & Reissue: RBAC, share-link revocation, zero-PII invalid verify, non-reusable numbers, and parent lineage update', async () => {
  const superCookie = await loginAs('superadmin@simulasi.dpbi.or.id');
  const korwilCookie = await loginAs('korwil.jabar@simulasi.dpbi.or.id');
  const dutaCookie = await loginAs('duta.jabar@simulasi.dpbi.or.id');

  const issuedDoc = await createAndApproveOfficialDoc(superCookie, {
    title: 'Surat Keputusan Pelaksana Uji Pencabutan',
  });
  const docId = String(issuedDoc.id);
  const verId = String(issuedDoc.verificationId);
  const docNo = String(issuedDoc.documentNumber);
  assert.ok(docNo.includes('/DPBI/'));

  // Create an active share link before revoking
  const shareRes = await requestRaw(`/api/official-documents/${docId}/share-links`, {
    method: 'POST',
    cookie: superCookie,
    body: {
      visibilityMode: 'public',
      expiresInDays: 7,
    },
  });
  assert.equal(shareRes.status, 201, shareRes.text);
  const shareToken = String(shareRes.json?.sharePath || '').split('/').pop() || '';
  assert.ok(shareToken);

  // Non-super-admin roles CANNOT revoke (403)
  for (const deniedCookie of [korwilCookie, dutaCookie]) {
    const r = await requestRaw(`/api/doc-center/documents/${docId}/revoke`, {
      method: 'POST',
      cookie: deniedCookie,
      body: { publicReason: 'Pencobaan pencabutan tanpa kewenangan' },
    });
    assert.equal(r.status, 403);
  }

  // Missing or short reason returns 422
  const shortReasonRes = await requestRaw(`/api/doc-center/documents/${docId}/revoke`, {
    method: 'POST',
    cookie: superCookie,
    body: { publicReason: 'abc' },
  });
  assert.equal(shortReasonRes.status, 422);

  // Valid revocation by Super Admin
  const revokeRes = await requestRaw(`/api/doc-center/documents/${docId}/revoke`, {
    method: 'POST',
    cookie: superCookie,
    body: {
      publicReason: 'Dinyatakan tidak berlaku karena terdapat perubahan struktur panitia pelaksana.',
      internalReason: 'Audit internal: revisi susunan panitia nasional',
    },
  });
  assert.equal(revokeRes.status, 200, revokeRes.text);
  assert.equal(revokeRes.json?.status, 'dicabut');
  assert.equal((revokeRes.json?.document as Record<string, unknown>)?.status, 'dicabut');
  assert.ok((revokeRes.json?.document as Record<string, unknown>)?.revokedByName);

  // Active share link is automatically revoked (410 Gone)
  const sharedFetchAfterRevoke = await requestRaw(`/api/public/share/${shareToken}`);
  assert.equal(sharedFetchAfterRevoke.status, 410);

  // DB archive and PDF stored_files remain intact (NEVER deleted on revoke)
  const db = getDb();
  const rowAfterRevoke = db.prepare('SELECT * FROM official_documents WHERE id = ?').get(docId) as Record<string, unknown>;
  assert.ok(rowAfterRevoke);
  assert.equal(rowAfterRevoke.status, 'dicabut');
  assert.equal(rowAfterRevoke.deleted_at, null);
  const sfRow = db.prepare('SELECT stored_name FROM stored_files WHERE id = ?').get(String(rowAfterRevoke.final_file_id)) as
    | { stored_name: string }
    | undefined;
  assert.ok(sfRow?.stored_name);
  assert.equal(fs.existsSync(path.join(PRIVATE_STORAGE_DIR, sfRow!.stored_name)), true);

  // Public verification lookup via old ID AND slug returns dicabut + canonical /verify/invalid/... + no preview PDF
  for (const queryToken of [verId, docNo.replace(/\//g, '-')]) {
    const pubVerify = await requestRaw(`/api/public/verify/${encodeURIComponent(queryToken)}`);
    assert.equal(pubVerify.status, 200, pubVerify.text);
    assert.equal(pubVerify.json?.verificationStatus, 'dicabut');
    assert.match(String(pubVerify.json?.suggestedRoute || ''), /^\/verify\/invalid\//);
    assert.equal(pubVerify.json?.publicPdfAvailable, false);
    assert.match(String(pubVerify.json?.revocationReasonPublic || ''), /perubahan struktur panitia/);
  }
  const previewBlocked = await requestRaw(`/api/public/verify/${encodeURIComponent(verId)}/preview-pdf`);
  assert.equal(previewBlocked.status, 404);

  // Reissue creates linked draft with BRAND-NEW verificationId, NEVER reuses old number
  const reissueRes = await requestRaw(`/api/doc-center/documents/${docId}/reissue`, {
    method: 'POST',
    cookie: superCookie,
    body: {
      title: 'Surat Keputusan Pelaksana Revisi Resmi',
      note: 'Penerbitan ulang struktur panitia terbaru',
      submitImmediately: true,
    },
  });
  assert.equal(reissueRes.status, 201, reissueRes.text);
  const newDoc = reissueRes.json?.document as Record<string, unknown>;
  const newDocId = String(newDoc.id);
  const newVerId = String(newDoc.verificationId);
  assert.notEqual(newDocId, docId);
  assert.notEqual(newVerId, verId);
  assert.equal(newDoc.reissuedFromId, docId);
  assert.equal(newDoc.reissuedFromNumber, docNo);
  assert.equal(newDoc.documentNumber, null);

  // Approve replacement document -> allocates next sequential number, updates parent replacedByNumber
  const approveNewRes = await requestRaw(`/api/doc-center/documents/${newDocId}/approve`, {
    method: 'POST',
    cookie: superCookie,
    body: { inspectedPreview: true, trustLevel: 'satu_dpbi_internal_tte' },
  });
  assert.equal(approveNewRes.status, 200, approveNewRes.text);
  const approvedNew = approveNewRes.json?.document as Record<string, unknown>;
  const newDocNo = String(approvedNew.documentNumber);
  assert.ok(newDocNo);
  assert.notEqual(newDocNo, docNo);

  // Old revoked verification endpoint now points to replacement verificationId & number
  const oldVerifyAfterReissue = await requestRaw(`/api/public/verify/${encodeURIComponent(verId)}`);
  assert.equal(oldVerifyAfterReissue.status, 200);
  assert.equal(oldVerifyAfterReissue.json?.verificationStatus, 'dicabut');
  assert.equal(oldVerifyAfterReissue.json?.replacedByVerificationId, newVerId);
  assert.equal(oldVerifyAfterReissue.json?.replacedByNumber, newDocNo);

  // Parent is protected by dependency blocker while active child exists (cannot soft-delete)
  const parentDeps = await requestRaw(`/api/doc-center/documents/${docId}/dependencies`, { cookie: superCookie });
  assert.equal(parentDeps.status, 200);
  assert.equal(parentDeps.json?.canSoftDelete, false);
  const parentDelBlocked = await requestRaw(`/api/doc-center/documents/${docId}`, {
    method: 'DELETE',
    cookie: superCookie,
    body: { reason: 'Coba hapus dokumen yang punya dokumen pengganti aktif' },
  });
  assert.equal(parentDelBlocked.status, 409);
});

test('5.B Delete Two-Stage Flow: Dependency blockers, Soft Delete -> Trash -> Restore -> Permanent Purge -> Tombstone -> Shared File Safety & Number Lock', async () => {
  const superCookie = await loginAs('superadmin@simulasi.dpbi.or.id');
  const korwilCookie = await loginAs('korwil.jabar@simulasi.dpbi.or.id');
  const db = getDb();

  // Create two issued docs: Doc A (to be deleted cleanly) and Doc B (to test blocking + shared file safety)
  const docA = await createAndApproveOfficialDoc(superCookie, {
    title: 'Surat Tugas Uji Hapus Dua Tahap A',
  });
  const docAId = String(docA.id);
  const docAVerId = String(docA.verificationId);
  const docANo = String(docA.documentNumber);

  const docARow = db.prepare('SELECT final_file_id, final_pdf_sha256 FROM official_documents WHERE id = ?').get(docAId) as {
    final_file_id: string;
    final_pdf_sha256: string;
  };
  const docASfRow = db.prepare('SELECT stored_name FROM stored_files WHERE id = ?').get(docARow.final_file_id) as {
    stored_name: string;
  };
  const docAPhysicalPath = path.join(PRIVATE_STORAGE_DIR, docASfRow.stored_name);
  assert.equal(fs.existsSync(docAPhysicalPath), true);
  const docABuffer = fs.readFileSync(docAPhysicalPath);

  // Create another unreferenced draft's active_file pointing to a DIFFERENT file, vs a shared stored_file reused by Doc C
  const sharedDoc = await createAndApproveOfficialDoc(superCookie, {
    title: 'Dokumen Induk Berkas Bersama',
  });
  const sharedDocId = String(sharedDoc.id);
  const sharedRow = db.prepare('SELECT final_file_id, active_file_id FROM official_documents WHERE id = ?').get(sharedDocId) as {
    final_file_id: string;
    active_file_id: string;
  };
  const sharedSf = db.prepare('SELECT stored_name FROM stored_files WHERE id = ?').get(sharedRow.final_file_id) as {
    stored_name: string;
  };
  const sharedPhysicalPath = path.join(PRIVATE_STORAGE_DIR, sharedSf.stored_name);
  assert.equal(fs.existsSync(sharedPhysicalPath), true);

  // Create Doc C that shares the exact same `final_file_id` as `sharedDoc` (e.g. reused file_id)
  const docCId = crypto.randomUUID();
  const docCVer = `dpbi-doc-${crypto.randomBytes(12).toString('hex')}`;
  const nowIso = new Date().toISOString();
  db.prepare(
    `INSERT INTO official_documents (
      id, verification_id, document_kind, type_code, title, issued_date, status, issuer_user_id, issuer_name,
      signer_name, signer_title, unit_or_region, active_file_id, final_file_id, created_at, updated_at
    ) VALUES (?, ?, 'surat_tugas', 'ST', 'Dokumen Peminjam Berkas Bersama', ?, 'draft', 'usr-super-1', 'Super Admin', 'Super Admin', 'Ketua Umum DPBI', 'Nasional', ?, ?, ?, ?)`
  ).run(docCId, docCVer, nowIso.slice(0, 10), sharedRow.final_file_id, sharedRow.final_file_id, nowIso, nowIso);

  // 1. Korwil CANNOT soft-delete numbered issued Doc A (403)
  const korwilDelIssued = await requestRaw(`/api/doc-center/documents/${docAId}`, {
    method: 'DELETE',
    cookie: korwilCookie,
    body: { reason: 'Coba hapus surat bernomor resmi tanpa hak' },
  });
  assert.equal(korwilDelIssued.status, 403);

  // 2. Test Public SOP portal blocker on Doc A
  db.prepare('UPDATE official_documents SET is_public_portal = 1 WHERE id = ?').run(docAId);
  const blockedBySop = await requestRaw(`/api/doc-center/documents/${docAId}`, {
    method: 'DELETE',
    cookie: superCookie,
    body: { reason: 'Coba hapus dokumen yang masih aktif di portal SOP' },
  });
  assert.equal(blockedBySop.status, 409);
  db.prepare('UPDATE official_documents SET is_public_portal = 0 WHERE id = ?').run(docAId);

  // 3. Cannot permanently delete before moving to Trash (409)
  const permBeforeSoft = await requestRaw(`/api/doc-center/documents/${docAId}/permanent`, {
    method: 'DELETE',
    cookie: superCookie,
    body: { reason: 'Langsung hapus permanen tanpa masuk tempat sampah', confirmPhrase: 'HAPUS PERMANEN' },
  });
  assert.equal(permBeforeSoft.status, 409);

  // 4. Stage 1 Soft Delete (Move to Trash) succeeds -> Verify returns 'dihapus' + PDF locked
  const softDelRes = await requestRaw(`/api/doc-center/documents/${docAId}`, {
    method: 'DELETE',
    cookie: superCookie,
    body: { reason: 'Dokumen diuji coba penghapusan tahap pertama ke tempat sampah' },
  });
  assert.equal(softDelRes.status, 200, softDelRes.text);
  assert.equal(softDelRes.json?.softDeleted, true);

  const verifyInTrash = await requestRaw(`/api/public/verify/${encodeURIComponent(docAVerId)}`);
  assert.equal(verifyInTrash.status, 200);
  assert.equal(verifyInTrash.json?.verificationStatus, 'dihapus');
  assert.equal(verifyInTrash.json?.publicPdfAvailable, false);
  assert.equal(verifyInTrash.json?.documentTitle, null);
  assert.equal(verifyInTrash.json?.signerName, null);

  // Upload check-hash of deleted PDF also resolves to 'dihapus'
  const trashHashFd = new FormData();
  trashHashFd.append('file', new Blob([new Uint8Array(docABuffer)], { type: 'application/pdf' }), 'docA.pdf');
  const trashHashRes = await requestRaw('/api/public/verify/check-hash', {
    method: 'POST',
    body: trashHashFd,
  });
  assert.equal(trashHashRes.status, 200, trashHashRes.text);
  assert.equal(trashHashRes.json?.verificationStatus, 'dihapus');
  assert.equal(trashHashRes.json?.status, 'dihapus');

  // 5. Trash Restore restores full validity
  const restoreRes = await requestRaw(`/api/doc-center/documents/${docAId}/trash-restore`, {
    method: 'POST',
    cookie: superCookie,
    body: { reason: 'Dipulihkan kembali setelah pengecekan arsip' },
  });
  assert.equal(restoreRes.status, 200, restoreRes.text);
  const verifyRestored = await requestRaw(`/api/public/verify/${encodeURIComponent(docAVerId)}`);
  assert.equal(verifyRestored.status, 200);
  assert.equal(verifyRestored.json?.verificationStatus, 'valid');

  // 6. Re-soft-delete Doc A & execute Stage 2 Permanent Purge
  const softDel2 = await requestRaw(`/api/doc-center/documents/${docAId}`, {
    method: 'DELETE',
    cookie: superCookie,
    body: { reason: 'Masuk kembali ke tempat sampah untuk hapus permanen' },
  });
  assert.equal(softDel2.status, 200);

  // Korwil CANNOT permanently delete (403)
  const korwilPerm = await requestRaw(`/api/doc-center/documents/${docAId}/permanent`, {
    method: 'DELETE',
    cookie: korwilCookie,
    body: { reason: 'Penghapusan oleh non super admin', confirmPhrase: 'HAPUS PERMANEN' },
  });
  assert.equal(korwilPerm.status, 403);

  // Wrong phrase -> 422
  const badPhrasePerm = await requestRaw(`/api/doc-center/documents/${docAId}/permanent`, {
    method: 'DELETE',
    cookie: superCookie,
    body: { reason: 'Penghapusan permanen arsip uji', confirmPhrase: 'HAPUS' },
  });
  assert.equal(badPhrasePerm.status, 422);

  // Valid permanent purge
  const permRes = await requestRaw(`/api/doc-center/documents/${docAId}/permanent`, {
    method: 'DELETE',
    cookie: superCookie,
    body: { reason: 'Penghapusan permanen dokumen uji selesai diverifikasi', confirmPhrase: 'HAPUS PERMANEN' },
  });
  assert.equal(permRes.status, 200, permRes.text);
  assert.equal(permRes.json?.permanentlyDeleted, true);
  assert.ok(Number(permRes.json?.deletedFileCount || 0) >= 1);

  // Primary doc & mirror gone, physical file unlinked, BUT tombstone & audit logs remain preserved
  assert.equal(db.prepare('SELECT id FROM official_documents WHERE id = ?').get(docAId), undefined);
  assert.equal(db.prepare('SELECT id FROM documents WHERE id = ?').get(`leg-${docAId}`), undefined);
  assert.equal(fs.existsSync(docAPhysicalPath), false);

  const tombRow = db
    .prepare('SELECT * FROM deleted_document_tombstones WHERE document_id = ?')
    .get(docAId) as Record<string, unknown> | undefined;
  assert.ok(tombRow);
  assert.equal(tombRow.delete_stage, 'permanent');
  assert.equal(tombRow.document_number, docANo);

  const auditRows = db
    .prepare('SELECT action FROM document_audit_logs WHERE document_id = ?')
    .all(docAId) as { action: string }[];
  assert.ok(auditRows.some((a) => a.action === 'PERMANENT_DELETE_OFFICIAL_DOCUMENT'));

  // Public verification via ID, old number slug, AND PDF upload hash still distinguishes 'dihapus' cleanly
  for (const token of [docAVerId, docANo.replace(/\//g, '-')]) {
    const permVerify = await requestRaw(`/api/public/verify/${encodeURIComponent(token)}`);
    assert.equal(permVerify.status, 200);
    assert.equal(permVerify.json?.verificationStatus, 'dihapus');
    assert.equal(permVerify.json?.isDeletedTombstone, true);
    assert.equal(permVerify.json?.publicPdfAvailable, false);
    assert.equal(permVerify.json?.documentTitle, null);
    assert.equal(permVerify.json?.signerName, null);
  }
  const permHashFd = new FormData();
  permHashFd.append('file', new Blob([new Uint8Array(docABuffer)], { type: 'application/pdf' }), 'docA.pdf');
  const permHashRes = await requestRaw('/api/public/verify/check-hash', {
    method: 'POST',
    body: permHashFd,
  });
  assert.equal(permHashRes.status, 200);
  assert.equal(permHashRes.json?.verificationStatus, 'dihapus');

  // Numbering safety: previewNextOfficialNumber NEVER reuses deleted docANo
  const nextPreview = previewNextOfficialNumber(db, {
    documentKind: 'surat_tugas',
    typeCode: 'ST',
  });
  assert.notEqual(nextPreview.documentNumber, docANo);

  // Shared file safety: Soft-delete & permanently purge `sharedDoc` while `docC` still points to `sharedRow.final_file_id`
  const softShared = await requestRaw(`/api/doc-center/documents/${sharedDocId}`, {
    method: 'DELETE',
    cookie: superCookie,
    body: { reason: 'Hapus induk yang berbagi berkas fisik dengan dokumen lain' },
  });
  assert.equal(softShared.status, 200, softShared.text);

  const permShared = await requestRaw(`/api/doc-center/documents/${sharedDocId}/permanent`, {
    method: 'DELETE',
    cookie: superCookie,
    body: { reason: 'Uji keamanan berkas bersama saat hapus permanen', confirmPhrase: 'HAPUS PERMANEN' },
  });
  assert.equal(permShared.status, 200, permShared.text);
  assert.ok(Number(permShared.json?.keptSharedFileCount || 0) >= 1);
  // Physical shared blob MUST still exist because Doc C still references sharedRow.final_file_id!
  assert.equal(fs.existsSync(sharedPhysicalPath), true);

  // Lifecycle history endpoint lists deleted_permanent tombstone & filterable by stage
  const historyRes = await requestRaw('/api/doc-center/lifecycle-history?lifecycleStage=dihapus_permanen', {
    cookie: superCookie,
  });
  assert.equal(historyRes.status, 200, historyRes.text);
  const histItems = (historyRes.json?.items as Record<string, unknown>[]) || [];
  assert.ok(histItems.some((item) => item.documentId === docAId && item.lifecycleStage === 'dihapus_permanen'));
});
