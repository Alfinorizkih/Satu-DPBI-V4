import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import cookieParser from 'cookie-parser';

const TEMP_DATA_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'satu-dpbi-v44-'));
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
const { requireNotInMaintenance, requireSafeOrigin } = await import('./security');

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
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const rawScanline = Buffer.from([0, 20, 40, 80, 255]);
  const idatData = zlib.deflateSync(rawScanline);
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', idatData), chunk('IEND', Buffer.alloc(0))]);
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
  setCookie: string | null;
  cookies: string[];
  retryAfter: string | null;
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
  const arrayBuf = await res.arrayBuffer();
  const buffer = Buffer.from(arrayBuf);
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
    setCookie: cookies[0] || null,
    cookies,
    retryAfter: res.headers.get('retry-after'),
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

test('P1: Persistent OTP challenge cookie, Super Admin 1-click supremacy, and invitation extend/retry', async () => {
  // 1. Login generates signed OTP challenge cookie that survives page reload (/api/auth/otp-challenge)
  const loginRes = await requestApi('/api/auth/login', {
    method: 'POST',
    body: { email: 'duta.jateng@simulasi.dpbi.or.id', password: 'Simulasi2026!' },
  });
  assert.equal(loginRes.status, 200);
  assert.equal(loginRes.json?.requiresOtp, true);
  const otpChallengeCookie = loginRes.cookies.find(
    (c) => c.startsWith('satu_dpbi_demo_otp=') || c.startsWith('satu_dpbi_otp=')
  );
  assert.ok(otpChallengeCookie, 'Signed OTP challenge cookie must be set on login');

  const restoreRes = await requestApi('/api/auth/otp-challenge', { cookie: otpChallengeCookie });
  assert.equal(restoreRes.status, 200);
  assert.equal(restoreRes.json?.active, true);
  assert.equal(restoreRes.json?.challengeId, loginRes.json?.challengeId);
  assert.equal(restoreRes.json?.sandboxOtpPreview, loginRes.json?.sandboxOtpPreview);

  // Cancel OTP challenge clears it cleanly
  const cancelOtp = await requestApi('/api/auth/otp-challenge', {
    method: 'DELETE',
    cookie: otpChallengeCookie,
  });
  assert.equal(cancelOtp.status, 200);
  const afterCancel = await requestApi('/api/auth/otp-challenge', { cookie: otpChallengeCookie });
  assert.equal(afterCancel.json?.active, false);

  // 2. Super Admin 1-click account status & role update works immediately without Two-Person Approval block
  const superCookie = await loginAs('superadmin@simulasi.dpbi.or.id');
  const suspendRes = await requestApi('/api/settings/users/usr-duta-jabar/status', {
    method: 'PATCH',
    cookie: superCookie,
    body: { accountStatus: 'ditangguhkan', suspendedReason: 'Audit forensik P1' },
  });
  assert.equal(suspendRes.status, 200);
  assert.equal(suspendRes.json?.accountStatus, 'ditangguhkan');

  const reactivateRes = await requestApi('/api/settings/users/usr-duta-jabar/status', {
    method: 'PATCH',
    cookie: superCookie,
    body: { accountStatus: 'aktif' },
  });
  assert.equal(reactivateRes.status, 200);
  assert.equal(reactivateRes.json?.accountStatus, 'aktif');

  // 3. Invitation lifecycle: create -> extend -> retry
  const uniqueInviteEmail = `calon.p1.${Date.now()}@simulasi.dpbi.or.id`;
  const createPers = await requestApi('/api/personnel', {
    method: 'POST',
    cookie: superCookie,
    body: {
      fullName: 'Calon Uji Undangan P1',
      email: uniqueInviteEmail,
      provinceCode: 'ID-JB',
      roleCode: 'duta',
      accountAction: 'invite',
    },
  });
  assert.equal(createPers.status, 201, createPers.text);

  const listInv = await requestApi('/api/invitations', { cookie: superCookie });
  assert.equal(listInv.status, 200);
  const invs = (listInv.json?.invitations as Array<{ id: string; email: string }>) || [];
  const createdInv = invs.find((i) => i.email.toLowerCase() === uniqueInviteEmail.toLowerCase());
  assert.ok(createdInv, 'Created invitation must appear in /api/invitations');

  const extendRes = await requestApi(`/api/invitations/${createdInv.id}/extend`, {
    method: 'POST',
    cookie: superCookie,
    body: { hours: 48 },
  });
  assert.equal(extendRes.status, 200, extendRes.text);
  assert.ok(Number(extendRes.json?.extendedCount) >= 1);

  const retryRes = await requestApi(`/api/invitations/${createdInv.id}/retry`, {
    method: 'POST',
    cookie: superCookie,
    body: {},
  });
  assert.equal(retryRes.status, 200, retryRes.text);
  assert.ok(Number(retryRes.json?.resendCount) >= 1);
  assert.ok(retryRes.json?.inviteToken);
});

test('P2: Personnel Duta DPBI-YYYY-XXXX vs STAF code, role document requirements, per-doc verification & batch CSV dispatch', async () => {
  const superCookie = await loginAs('superadmin@simulasi.dpbi.or.id');
  const suffix = Date.now();

  // 1. Duta receives DPBI-YYYY-XXXX; Sekretariat staff does NOT get DPBI member code (gets STAF- in DB and empty in response)
  const dutaCreate = await requestApi('/api/personnel', {
    method: 'POST',
    cookie: superCookie,
    body: {
      fullName: 'Duta Forensik P2',
      email: `duta.p2.${suffix}@simulasi.dpbi.or.id`,
      provinceCode: '33',
      roleCode: 'duta',
      accountAction: 'none',
    },
  });
  assert.equal(dutaCreate.status, 201, dutaCreate.text);
  assert.match(String(dutaCreate.json?.memberNumber || ''), /^DPBI-\d{4}-(\d{4}|[A-F0-9]{8})$/);

  const staffCreate = await requestApi('/api/personnel', {
    method: 'POST',
    cookie: superCookie,
    body: {
      fullName: 'Staf Sekretariat P2',
      email: `staf.p2.${suffix}@simulasi.dpbi.or.id`,
      provinceCode: '31',
      roleCode: 'sekretariat_nasional',
      accountAction: 'none',
    },
  });
  assert.equal(staffCreate.status, 201, staffCreate.text);
  assert.equal(String(staffCreate.json?.memberNumber || ''), '');

  const persId = String(dutaCreate.json?.id);

  // 2. Role document requirements CRUD + per-document Drive upload & verification
  const reqRes = await requestApi('/api/role-document-requirements?roleCode=duta', { cookie: superCookie });
  assert.equal(reqRes.status, 200);
  const existingReqs = (reqRes.json?.requirements as Array<Record<string, unknown>>) || [];
  assert.ok(existingReqs.length > 0);

  const customReqs = [
    ...existingReqs,
    {
      docKey: 'paktaIntegritasP2',
      label: 'Pakta Integritas Duta P2',
      description: 'Dokumen wajib uji forensik P2',
      isRequired: true,
      allowedFormats: 'PDF / Google Drive',
      allowDriveLink: true,
      sortOrder: 99,
    },
  ];
  const putReqRes = await requestApi('/api/role-document-requirements/duta', {
    method: 'PUT',
    cookie: superCookie,
    body: { requirements: customReqs },
  });
  assert.equal(putReqRes.status, 200, putReqRes.text);

  // Restore original requirements cleanly after test step
  try {
    // Upload Drive document requiring HTTPS google drive + access confirmation
    const badDrive = await requestApi(`/api/personnel/${persId}/documents`, {
      method: 'POST',
      cookie: superCookie,
      body: {
        docKey: 'paktaIntegritasP2',
        label: 'Pakta Integritas Duta P2',
        sourceType: 'drive',
        driveUrl: 'https://evil-host.example/file',
        driveAccessConfirmed: true,
      },
    });
    assert.equal(badDrive.status, 422);

    const goodDrive = await requestApi(`/api/personnel/${persId}/documents`, {
      method: 'POST',
      cookie: superCookie,
      body: {
        docKey: 'paktaIntegritasP2',
        label: 'Pakta Integritas Duta P2',
        sourceType: 'drive',
        driveUrl: 'https://drive.google.com/file/d/sample-dpbi-doc/view',
        driveAccessConfirmed: true,
      },
    });
    assert.equal(goodDrive.status, 201, goodDrive.text);
    const docId = String(goodDrive.json?.id);

    const verifyDocRes = await requestApi(`/api/personnel/${persId}/documents/${docId}/verify`, {
      method: 'PATCH',
      cookie: superCookie,
      body: { status: 'terverifikasi', note: 'Sesuai standar berkas Duta P2' },
    });
    assert.equal(verifyDocRes.status, 200, verifyDocRes.text);

    // 3. Batch CSV import queue -> dispatch
    const batchEmail = `batch.csv.${suffix}@simulasi.dpbi.or.id`;
    const csvRes = await requestApi('/api/personnel/import', {
      method: 'POST',
      cookie: superCookie,
      body: {
        rows: [
          {
            fullName: 'Peserta Batch CSV P2',
            email: batchEmail,
            provinceCode: '34',
            roleCode: 'duta',
            schoolName: 'SMA Negeri 1 Yogyakarta',
            batchId: 'batch-3',
          },
        ],
        createInvitations: true,
      },
    });
    assert.equal(csvRes.status, 200, csvRes.text);
    assert.ok(Number(csvRes.json?.invitationsCreatedCount) >= 1);

    const dispatchRes = await requestApi('/api/invitations/batch-dispatch', {
      method: 'POST',
      cookie: superCookie,
      body: { limit: 20 },
    });
    assert.equal(dispatchRes.status, 200, dispatchRes.text);
    assert.ok(Number(dispatchRes.json?.dispatchedCount) >= 1);
  } finally {
    await requestApi('/api/role-document-requirements/duta', {
      method: 'PUT',
      cookie: superCookie,
      body: { requirements: existingReqs },
    });
  }
});

test('P3: CMS lifecycle + version restore, Banner Carousel metadata, Maintenance HTTP 503 scopes, Kop Surat + Watermark + External Doc + Classification', async () => {
  const superCookie = await loginAs('superadmin@simulasi.dpbi.or.id');
  const dutaCookie = await loginAs('duta.jabar@simulasi.dpbi.or.id');

  // 1. CMS Draft -> History -> Publish -> Restore
  const cmsDraft = await requestApi('/api/cms/sambutan_ketua', {
    method: 'PUT',
    cookie: superCookie,
    body: {
      title: 'Sambutan Uji Versi 1',
      body: 'Draf sambutan P3 untuk pengujian riwayat versi.',
      status: 'draft',
    },
  });
  assert.equal(cmsDraft.status, 200, cmsDraft.text);

  const cmsPublish = await requestApi('/api/cms/sambutan_ketua', {
    method: 'PUT',
    cookie: superCookie,
    body: {
      title: 'Sambutan Uji Versi 2 (Terbit)',
      body: 'Konten sambutan terbaru yang sudah diterbitkan.',
      status: 'terbit',
    },
  });
  assert.equal(cmsPublish.status, 200, cmsPublish.text);

  const cmsHist = await requestApi('/api/cms/sambutan_ketua/history', { cookie: superCookie });
  assert.equal(cmsHist.status, 200);
  const histRows = (cmsHist.json?.history as Array<{ id: string; title: string }>) || [];
  const firstDraftHist = histRows.find((h) => h.title === 'Sambutan Uji Versi 1');
  assert.ok(firstDraftHist, 'CMS history must track previous draft version');

  const restoreHist = await requestApi(`/api/cms/sambutan_ketua/restore/${firstDraftHist.id}`, {
    method: 'POST',
    cookie: superCookie,
  });
  assert.equal(restoreHist.status, 200);
  assert.equal(restoreHist.json?.title, 'Sambutan Uji Versi 1');

  // Restore clean published copy
  await requestApi('/api/cms/sambutan_ketua', {
    method: 'PUT',
    cookie: superCookie,
    body: {
      title: 'Sambutan Resmi Pimpinan DPBI',
      body: 'Portal SATU DPBI menyatukan administrasi, pembinaan program, dan arsip nasional Duta Pelajar Berbudaya Indonesia.',
      status: 'terbit',
    },
  });

  // 2. Public Banner Carousel metadata persistence
  const createBanner = await requestApi('/api/banners', {
    method: 'POST',
    cookie: superCookie,
    body: {
      internalTitle: 'Banner Carousel Forensik P3',
      altText: 'Poster program nasional SATU DPBI',
      desktopImageUrl: '/assets/aistudio/DPBI%20BG%202_dd873035.png',
      status: 'aktif',
      sortOrder: 5,
      objectFit: 'contain',
      objectPosition: 'top',
      transitionStyle: 'fade',
      intervalMs: 7000,
    },
  });
  assert.equal(createBanner.status, 201, createBanner.text);
  const bannerObj = (createBanner.json?.banner as Record<string, unknown>) || {};
  const bannerId = String(bannerObj.id || '');
  assert.ok(bannerId);
  const pubPortal = await requestApi('/api/public/overview');
  assert.equal(pubPortal.status, 200);
  const activeBanners = (pubPortal.json?.publicBanners as Array<Record<string, unknown>>) || [];
  const foundBanner = activeBanners.find((b) => b.id === bannerId);
  assert.ok(foundBanner);
  assert.equal(foundBanner.transitionStyle, 'fade');
  assert.equal(foundBanner.intervalMs, 7000);
  await requestApi(`/api/banners/${bannerId}`, { method: 'DELETE', cookie: superCookie });

  // 3. Maintenance Mode HTTP 503 + Retry-After + Scope Modes (ALWAYS turn OFF in finally)
  try {
    const maintOn = await requestApi('/api/system/maintenance', {
      method: 'POST',
      cookie: superCookie,
      body: {
        enabled: true,
        confirmed: true,
        title: 'Pemeliharaan Terjadwal Forensik',
        message: 'Sistem sedang diperbarui.',
        eta: new Date(Date.now() + 900_000).toISOString(),
        scopeMode: 'all_app',
        blockPublic: true,
      },
    });
    assert.equal(maintOn.status, 200, maintOn.text);

    // Non-Super Admin gets HTTP 503 with Retry-After and ZERO /admin-access hint
    const blockedDuta = await requestApi('/api/beranda', { cookie: dutaCookie });
    assert.equal(blockedDuta.status, 503);
    assert.ok(blockedDuta.retryAfter && Number(blockedDuta.retryAfter) > 0);
    assert.equal(/admin-access|superadmin-access/i.test(blockedDuta.text), false);

    // Switch to public_only: /api/public/overview returns 503, but /api/beranda for logged-in user stays 200
    const maintPublicOnly = await requestApi('/api/system/maintenance', {
      method: 'POST',
      cookie: superCookie,
      body: {
        enabled: true,
        confirmed: true,
        title: 'Pemeliharaan Portal Publik',
        message: 'Halaman publik sedang diperbarui.',
        scopeMode: 'public_only',
        blockPublic: true,
      },
    });
    assert.equal(maintPublicOnly.status, 200);
    const pubBlocked = await requestApi('/api/public/overview');
    assert.equal(pubBlocked.status, 503);
    const dutaAllowed = await requestApi('/api/beranda', { cookie: dutaCookie });
    assert.equal(dutaAllowed.status, 200);
  } finally {
    const maintOff = await requestApi('/api/system/maintenance', {
      method: 'POST',
      cookie: superCookie,
      body: { enabled: false },
    });
    assert.equal(maintOff.status, 200);
  }

  // 4. Kop Surat config + Watermarked PDF + External Document Registration + Classification guard
  const lhUpdate = await requestApi('/api/doc-center/letterheads/default', {
    method: 'PUT',
    cookie: superCookie,
    body: {
      orgLine1: 'DUTA PELAJAR',
      orgLine2: 'BERBUDAYA INDONESIA',
      emailLine: 'E-mail: dutapelajarberbudayaindonesia@gmail.com',
      websiteLine: 'Website: linktr.ee/dutapelajarberbudaya',
      borderStyle: 'double_black',
      watermarkText: 'RESMI SATU DPBI',
      watermarkOpacity: 15,
    },
  });
  assert.equal(lhUpdate.status, 200, lhUpdate.text);

  // Create internal Berita Acara with classification = rahasia -> Duta blocked, Super Admin allowed
  const createBa = await requestApi('/api/doc-center/documents', {
    method: 'POST',
    cookie: superCookie,
    body: {
      documentKind: 'berita_acara',
      title: 'Berita Acara Sidang Etik Forensik',
      subject: 'Audit Internal P3',
      recipientName: 'Sekretariat Nasional',
      unitOrRegion: 'Nasional',
      classification: 'rahasia',
      watermarkEnabled: true,
      bodyText: 'Dengan ini dinyatakan Berita Acara hasil verifikasi resmi SATU DPBI v4.4.0.',
    },
  });
  assert.equal(createBa.status, 201, createBa.text);
  const baDocId = String(createBa.json?.id);

  // Duta cannot access 'rahasia' document
  const dutaDocDetail = await requestApi(`/api/doc-center/documents/${baDocId}`, { cookie: dutaCookie });
  assert.equal(dutaDocDetail.status, 403);

  // Super Admin can download PDF and inspect %PDF header
  const baPdf = await requestApi(`/api/doc-center/documents/${baDocId}/pdf`, { cookie: superCookie });
  assert.equal(baPdf.status, 200);
  assert.equal(baPdf.buffer.subarray(0, 5).toString('ascii'), '%PDF-');

  // External document registration -> publicly verifiable at /api/public/verify/:id
  const extNum = `EXT/KEMEN/${Date.now()}/2026`;
  const regExt = await requestApi('/api/doc-center/documents/register-external', {
    method: 'POST',
    cookie: superCookie,
    body: {
      documentKind: 'surat_resmi',
      externalNumber: extNum,
      title: 'Surat Dukungan Eksternal Mitra Pendidikan',
      issuerName: 'Lembaga Mitra Kebudayaan',
      recipientName: 'DPBI Pusat',
      classification: 'publik',
      publicPreviewAllowed: true,
    },
  });
  assert.equal(regExt.status, 201, regExt.text);
  const extVrfId = String(regExt.json?.verificationId);

  const pubVerifyExt = await requestApi(`/api/public/verify/${encodeURIComponent(extVrfId)}`);
  assert.equal(pubVerifyExt.status, 200, pubVerifyExt.text);
  assert.equal(pubVerifyExt.json?.found, true);
  assert.equal(pubVerifyExt.json?.valid, true);
});

test('P4: Dedicated /api/profile, avatar upload/delete, 2-step OTP email change, Support internal notes, real ETA, typing TTL & close workflow', async () => {
  const superCookie = await loginAs('superadmin@simulasi.dpbi.or.id');
  const dutaCookie = await loginAs('duta.jabar@simulasi.dpbi.or.id');

  // 1. /api/profile GET + PATCH self-editable fields vs locked fullName guard for Duta
  const profileRes = await requestApi('/api/profile', { cookie: dutaCookie });
  assert.equal(profileRes.status, 200, profileRes.text);
  assert.ok(Array.isArray(profileRes.json?.selfEditableFields));
  assert.ok(Array.isArray(profileRes.json?.lockedIdentityFields));

  const forbiddenNameChange = await requestApi('/api/profile', {
    method: 'PATCH',
    cookie: dutaCookie,
    body: { fullName: 'Nama Palsu Duta' },
  });
  assert.equal(forbiddenNameChange.status, 403);

  const patchProfile = await requestApi('/api/profile', {
    method: 'PATCH',
    cookie: dutaCookie,
    body: {
      nickname: 'RakaP4',
      phone: '081234567890',
      skills: 'Orasi Budaya, Desain Grafis',
    },
  });
  assert.equal(patchProfile.status, 200);

  // 2. Avatar upload (real valid PNG) -> accessible -> delete
  const pngForm = new FormData();
  pngForm.append('file', new Blob([new Uint8Array(buildValid1x1PngBuffer())], { type: 'image/png' }), 'avatar.png');
  const avatarUp = await requestApi('/api/profile/avatar', {
    method: 'POST',
    cookie: dutaCookie,
    formData: pngForm,
  });
  assert.equal(avatarUp.status, 201, avatarUp.text);
  const avatarUrl = String(avatarUp.json?.avatarUrl || '');
  assert.ok(avatarUrl.startsWith('/api/files/'));

  const avatarFetch = await requestApi(avatarUrl, { cookie: dutaCookie });
  assert.equal(avatarFetch.status, 200);

  const avatarDel = await requestApi('/api/profile/avatar', { method: 'DELETE', cookie: dutaCookie });
  assert.equal(avatarDel.status, 200);

  // 3. 2-step OTP email change (request + verify) and restore original email
  const tempEmail = `raka.new.${Date.now()}@simulasi.dpbi.or.id`;
  const reqEmailRes = await requestApi('/api/profile/request-email-change', {
    method: 'POST',
    cookie: dutaCookie,
    body: { newEmail: tempEmail },
  });
  assert.equal(reqEmailRes.status, 200, reqEmailRes.text);
  const otpPreview = String(reqEmailRes.json?.sandboxOtpPreview || '');
  assert.equal(otpPreview.length, 6);

  const badVerify = await requestApi('/api/profile/verify-email-change', {
    method: 'POST',
    cookie: dutaCookie,
    body: { code: '000000' },
  });
  assert.equal(badVerify.status, 401);

  const okVerify = await requestApi('/api/profile/verify-email-change', {
    method: 'POST',
    cookie: dutaCookie,
    body: { code: otpPreview },
  });
  assert.equal(okVerify.status, 200, okVerify.text);
  assert.equal(okVerify.json?.email, tempEmail);

  // Restore Duta's email via new login & DB reset cleanly so subsequent tests stay predictable
  const db = getDb();
  db.prepare("UPDATE users SET email = 'duta.jabar@simulasi.dpbi.or.id' WHERE id = 'usr-duta-jabar'").run();
  db.prepare("UPDATE personnel SET email = 'duta.jabar@simulasi.dpbi.or.id' WHERE id = 'pers-duta-jabar'").run();
  const freshDutaCookie = await loginAs('duta.jabar@simulasi.dpbi.or.id');

  // 4. Support Tickets: internal note isolation, real responseEta honesty, typing TTL, and close/reopen flow
  const createTicket = await requestApi('/api/support-tickets', {
    method: 'POST',
    cookie: freshDutaCookie,
    body: {
      title: 'Uji Forensik Dukungan Real-Time P4',
      description: 'Deskripsi minimal sepuluh karakter untuk verifikasi kendala P4.',
      category: 'bug_fungsional',
      priority: 'tinggi',
      pagePath: '/profil',
    },
  });
  assert.equal(createTicket.status, 201, createTicket.text);
  const ticketId = String(createTicket.json?.id);

  // Check initial ETA when < 2 historical first_staff_reply_at samples exist
  const initialList = await requestApi('/api/support-tickets', { cookie: freshDutaCookie });
  assert.equal(initialList.status, 200);
  const initialEta = initialList.json?.responseEta as { sampleCount: number; label: string };
  assert.equal(initialEta.sampleCount, 0);
  assert.equal(initialEta.label, 'Estimasi waktu respons belum tersedia');

  // Reporter CANNOT send isInternal note
  const dutaInternalAttempt = await requestApi(`/api/support-tickets/${ticketId}/messages`, {
    method: 'POST',
    cookie: freshDutaCookie,
    body: { message: 'Percobaan catatan rahasia', isInternal: true },
  });
  assert.equal(dutaInternalAttempt.status, 403);

  // Staff adds internal note -> hidden from Duta's GET messages
  const staffInternal = await requestApi(`/api/support-tickets/${ticketId}/messages`, {
    method: 'POST',
    cookie: superCookie,
    body: { message: 'Catatan koordinasi teknis internal staf', isInternal: true },
  });
  assert.equal(staffInternal.status, 201);

  // Staff sends public reply -> records first_staff_reply_at
  const staffPublic = await requestApi(`/api/support-tickets/${ticketId}/messages`, {
    method: 'POST',
    cookie: superCookie,
    body: { message: 'Halo, tim sedang menindaklanjuti kendala Anda.' },
  });
  assert.equal(staffPublic.status, 201);

  const dutaMsgs = await requestApi(`/api/support-tickets/${ticketId}/messages`, { cookie: freshDutaCookie });
  assert.equal(dutaMsgs.status, 200);
  const dutaMsgList = (dutaMsgs.json?.messages as Array<{ message: string; isInternal: boolean }>) || [];
  assert.equal(dutaMsgList.some((m) => m.isInternal), false, 'Internal staff notes must NEVER be returned to reporter');
  assert.equal(dutaMsgList.some((m) => m.message.includes('tim sedang menindaklanjuti')), true);

  // Typing TTL: staff types -> Duta sees staff typing -> sender excluded -> stops cleanly
  const typeRes = await requestApi(`/api/support-tickets/${ticketId}/typing`, {
    method: 'POST',
    cookie: superCookie,
    body: { isTyping: true },
  });
  assert.equal(typeRes.status, 200);
  const getTypingDuta = await requestApi(`/api/support-tickets/${ticketId}/typing`, { cookie: freshDutaCookie });
  assert.equal(getTypingDuta.status, 200);
  assert.equal((getTypingDuta.json?.activeTypers as unknown[]).length, 1);

  // Mutual Close Workflow: Staff request-close -> Reporter approve-close -> Reopen -> Approve close
  const reqClose = await requestApi(`/api/support-tickets/${ticketId}/request-close`, {
    method: 'POST',
    cookie: superCookie,
    body: { resolutionNote: 'Sudah diperbaiki di rilis patch.' },
  });
  assert.equal(reqClose.status, 200, reqClose.text);
  assert.equal(reqClose.json?.status, 'menunggu_informasi_pengguna');

  const approveClose = await requestApi(`/api/support-tickets/${ticketId}/approve-close`, {
    method: 'POST',
    cookie: freshDutaCookie,
    body: {},
  });
  assert.equal(approveClose.status, 200, approveClose.text);
  assert.equal(approveClose.json?.status, 'ditutup');

  const reopenRes = await requestApi(`/api/support-tickets/${ticketId}/reopen`, {
    method: 'POST',
    cookie: freshDutaCookie,
    body: { reason: 'Masih perlu pengecekan tambahan pada browser mobile.' },
  });
  assert.equal(reopenRes.status, 200, reopenRes.text);
  assert.equal(reopenRes.json?.status, 'ditangani');

  // Create a 2nd ticket + staff reply to verify real ETA computes median/avg once >= 2 samples exist
  const t2 = await requestApi('/api/support-tickets', {
    method: 'POST',
    cookie: freshDutaCookie,
    body: {
      title: 'Tiket Sampel ETA Kedua',
      description: 'Menguji penghitungan rata-rata waktu respons awal secara nyata.',
      category: 'saran_perbaikan',
    },
  });
  assert.equal(t2.status, 201);
  await requestApi(`/api/support-tickets/${String(t2.json?.id)}/messages`, {
    method: 'POST',
    cookie: superCookie,
    body: { message: 'Terima kasih, kami catat.' },
  });
  const listWith2Samples = await requestApi('/api/support-tickets', { cookie: freshDutaCookie });
  const etaAfter = listWith2Samples.json?.responseEta as { sampleCount: number; medianMinutes: number; label: string };
  assert.ok(etaAfter.sampleCount >= 2);
  assert.equal(typeof etaAfter.medianMinutes, 'number');
  assert.ok(etaAfter.label.includes('Rata-rata respons awal'));
});
