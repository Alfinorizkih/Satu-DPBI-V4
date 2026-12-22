import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import cookieParser from 'cookie-parser';

const TEMP_DATA_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'satu-dpbi-v410-paripurna-'));
process.env.DEMO_MODE = 'true';
process.env.NODE_ENV = 'test';
process.env.SATU_DPBI_DATA_ROOT = TEMP_DATA_ROOT;
process.env.CRON_SECRET = 'cron-paripurna-test-secret-2026';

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
const { registerSchedulerRoutes, runSingleAutomationJob } = await import('./scheduler');
const { registerPdfToolsRoutes } = await import('./routes_pdf_tools');
const { registerChatRoutes } = await import('./routes_chat');
const { registerTrashAndDraftRoutes } = await import('./routes_trash_drafts');
const { requireNotInMaintenance, requireSafeOrigin, sha256 } = await import('./security');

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
  const text = await res.text();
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
  return { status: res.status, json, text, setCookie, headers: res.headers };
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

test('v4.10.0 DB Schema: Migration 33 tables and columns are initialized cleanly', () => {
  const db = getDb();
  const migRow = db.prepare('SELECT MAX(version) AS maxId FROM schema_migrations').get() as { maxId: number };
  assert.ok(Number(migRow.maxId) >= 33, `Expected schema migration >= 33, got ${migRow.maxId}`);

  const requiredTables = [
    'chat_communities',
    'chat_user_privacy',
    'chat_group_invites',
    'chat_join_requests',
    'chat_starred_messages',
    'chat_poll_votes',
    'chat_reports',
    'partner_tasks',
    'partner_evaluations',
  ];
  for (const tbl of requiredTables) {
    const exists = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(tbl);
    assert.ok(exists, `Table ${tbl} should exist after Migration 33`);
  }
});

test('v4.10.0 SSE Real-Time Stream: auth enforced and ready event emitted', async () => {
  const unauth = await fetch(`${baseUrl}/api/chat/stream`);
  assert.equal(unauth.status, 401);

  const dutaCookie = await loginAs('duta.jabar@simulasi.dpbi.or.id');
  const controller = new AbortController();
  const res = await fetch(`${baseUrl}/api/chat/stream`, {
    headers: { cookie: dutaCookie },
    signal: controller.signal,
  });
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type') || '', /text\/event-stream/);
  const reader = res.body!.getReader();
  const { value } = await reader.read();
  const chunk = new TextDecoder().decode(value);
  assert.match(chunk, /event:\s*ready/);
  controller.abort();
});

test('v4.10.0 DM Privacy, Block/Unblock, and Strict Zero-DM Isolation from Super Admin', async () => {
  const superCookie = await loginAs('superadmin@simulasi.dpbi.or.id');
  const jabarCookie = await loginAs('duta.jabar@simulasi.dpbi.or.id');
  const jatengCookie = await loginAs('duta.jateng@simulasi.dpbi.or.id');

  // Jabar sets DM restriction to same_province
  const privRes = await requestApi('/api/chat/privacy', {
    method: 'PATCH',
    cookie: jabarCookie,
    body: { allowDmFrom: 'same_province', showReadReceipts: true },
  });
  assert.equal(privRes.status, 200);
  assert.equal(privRes.json?.privacy?.allowDmFrom, 'same_province');

  // Jateng (different province) is rejected 403
  const blockedCrossProv = await requestApi('/api/chat/dm', {
    method: 'POST',
    cookie: jatengCookie,
    body: { targetUserId: 'usr-duta-jabar' },
  });
  assert.equal(blockedCrossProv.status, 403);

  // Jabar relaxes privacy to 'all'
  await requestApi('/api/chat/privacy', {
    method: 'PATCH',
    cookie: jabarCookie,
    body: { allowDmFrom: 'all' },
  });

  // Now Jateng opens DM with Jabar and sends confidential DM
  const dmRes = await requestApi('/api/chat/dm', {
    method: 'POST',
    cookie: jatengCookie,
    body: { targetUserId: 'usr-duta-jabar' },
  });
  assert.equal(dmRes.status, 200, dmRes.text);
  const dmRoomId = dmRes.json?.room?.id as string;
  assert.ok(dmRoomId);

  const sendDm = await requestApi(`/api/chat/rooms/${encodeURIComponent(dmRoomId)}/messages`, {
    method: 'POST',
    cookie: jatengCookie,
    body: { body: 'Pesan pribadi rahasia antara dua duta.' },
  });
  assert.equal(sendDm.status, 201, sendDm.text);

  // Super Admin CANNOT read or post inside 1-on-1 DM
  const superReadDm = await requestApi(`/api/chat/rooms/${encodeURIComponent(dmRoomId)}/messages`, {
    cookie: superCookie,
  });
  assert.equal(superReadDm.status, 403, 'Super Admin must be strictly isolated from 1-on-1 DM threads');

  const superPostDm = await requestApi(`/api/chat/rooms/${encodeURIComponent(dmRoomId)}/messages`, {
    method: 'POST',
    cookie: superCookie,
    body: { body: 'Percobaan intervensi admin' },
  });
  assert.equal(superPostDm.status, 403);

  // Admin Governance overview returns ONLY aggregate count for DMs
  const overview = await requestApi('/api/chat/admin/overview', { cookie: superCookie });
  assert.equal(overview.status, 200);
  assert.ok(Number(overview.json?.stats?.activeDmCountAggregateOnly || 0) >= 1);
  assert.ok(!JSON.stringify(overview.json).includes('Pesan pribadi rahasia antara dua duta'));

  // Block & Unblock enforcement
  const blockRes = await requestApi('/api/chat/users/usr-duta-jateng/block', {
    method: 'POST',
    cookie: jabarCookie,
  });
  assert.equal(blockRes.status, 200);
  assert.equal(blockRes.json?.blocked, true);

  const sendWhileBlocked = await requestApi(`/api/chat/rooms/${encodeURIComponent(dmRoomId)}/messages`, {
    method: 'POST',
    cookie: jatengCookie,
    body: { body: 'Harusnya ditolak karena diblokir' },
  });
  assert.equal(sendWhileBlocked.status, 403);

  // Unblock restores posting
  const unblockRes = await requestApi('/api/chat/users/usr-duta-jateng/block', {
    method: 'POST',
    cookie: jabarCookie,
  });
  assert.equal(unblockRes.status, 200);
  assert.equal(unblockRes.json?.blocked, false);

  const sendAfterUnblock = await requestApi(`/api/chat/rooms/${encodeURIComponent(dmRoomId)}/messages`, {
    method: 'POST',
    cookie: jatengCookie,
    body: { body: 'Pesan kembali lancar setelah blokir dibuka.' },
  });
  assert.equal(sendAfterUnblock.status, 201);
});

test('v4.10.0 Group Permissions, Role Transfer, Invites, Non-PII Preview & Approval Queue', async () => {
  const jabarCookie = await loginAs('duta.jabar@simulasi.dpbi.or.id');
  const jatengCookie = await loginAs('duta.jateng@simulasi.dpbi.or.id');
  const alumniCookie = await loginAs('alumni.b2@simulasi.dpbi.or.id');

  // Jabar creates a private group with whoCanPost='admins' and joinApprovalRequired=true
  const grpRes = await requestApi('/api/chat/rooms', {
    method: 'POST',
    cookie: jabarCookie,
    body: {
      roomKind: 'group',
      name: 'Tim Persiapan Festival Aksara',
      description: 'Koordinasi panitia lintas wilayah',
      rulesText: 'Gunakan bahasa santun dan lampirkan progres mingguan.',
      isPrivate: true,
      whoCanPost: 'admins',
      joinApprovalRequired: true,
    },
  });
  assert.equal(grpRes.status, 201, grpRes.text);
  const groupId = grpRes.json?.id as string;

  // Admin creates revocable invite link
  const invRes = await requestApi(`/api/chat/rooms/${encodeURIComponent(groupId)}/invites`, {
    method: 'POST',
    cookie: jabarCookie,
    body: { expiresInHours: 24, maxUses: 3, requireApproval: true },
  });
  assert.equal(invRes.status, 201, invRes.text);
  const rawToken = invRes.json?.token as string;
  const inviteId = invRes.json?.inviteId as string;
  assert.ok(rawToken && inviteId);

  // Verify token is stored hashed in DB
  const db = getDb();
  const invRow = db.prepare('SELECT token_hash FROM chat_group_invites WHERE id = ?').get(inviteId) as { token_hash: string };
  assert.equal(invRow.token_hash, sha256(rawToken));
  assert.notEqual(invRow.token_hash, rawToken);

  // Jateng opens NON-PII invite preview -> zero member PII or message leaks
  const previewRes = await requestApi(`/api/chat/invites/${encodeURIComponent(rawToken)}/preview`, {
    cookie: jatengCookie,
  });
  assert.equal(previewRes.status, 200, previewRes.text);
  assert.equal(previewRes.json?.groupName, 'Tim Persiapan Festival Aksara');
  assert.equal(previewRes.json?.requireApproval, true);
  assert.ok(!('members' in (previewRes.json || {})), 'Invite preview must not expose member PII');
  assert.ok(!('messages' in (previewRes.json || {})), 'Invite preview must not expose messages');

  // Jateng submits join request -> pending_approval
  const joinRes = await requestApi(`/api/chat/invites/${encodeURIComponent(rawToken)}/join`, {
    method: 'POST',
    cookie: jatengCookie,
    body: { note: 'Siap bantu seksi acara.' },
  });
  assert.equal(joinRes.status, 200);
  assert.equal(joinRes.json?.status, 'pending_approval');

  // Admin reviews pending join request & approves
  const reqListRes = await requestApi(`/api/chat/rooms/${encodeURIComponent(groupId)}/join-requests`, {
    cookie: jabarCookie,
  });
  assert.equal(reqListRes.status, 200);
  const reqId = reqListRes.json?.requests?.[0]?.id as string;
  assert.ok(reqId);

  const approveRes = await requestApi(
    `/api/chat/rooms/${encodeURIComponent(groupId)}/join-requests/${encodeURIComponent(reqId)}/decide`,
    { method: 'POST', cookie: jabarCookie, body: { decision: 'approve' } }
  );
  assert.equal(approveRes.status, 200);

  // Regular member Jateng is blocked from posting when whoCanPost='admins'
  const deniedPost = await requestApi(`/api/chat/rooms/${encodeURIComponent(groupId)}/messages`, {
    method: 'POST',
    cookie: jatengCookie,
    body: { body: 'Tes posting saat hanya admin.' },
  });
  assert.equal(deniedPost.status, 403);

  // Promote Jateng to moderator & allow posting
  const promRes = await requestApi(`/api/chat/rooms/${encodeURIComponent(groupId)}/members/usr-duta-jateng`, {
    method: 'PATCH',
    cookie: jabarCookie,
    body: { memberRole: 'moderator' },
  });
  assert.equal(promRes.status, 200);

  // Admin posts a poll and Jateng votes
  const pollRes = await requestApi(`/api/chat/rooms/${encodeURIComponent(groupId)}/messages`, {
    method: 'POST',
    cookie: jatengCookie,
    body: {
      messageType: 'poll',
      poll: { question: 'Hari rapat mingguan?', options: ['Sabtu 19.00 WIB', 'Minggu 16.00 WIB'] },
    },
  });
  assert.equal(pollRes.status, 201, pollRes.text);
  const pollMsgId = pollRes.json?.id as string;

  const voteRes = await requestApi(`/api/chat/messages/${encodeURIComponent(pollMsgId)}/poll-vote`, {
    method: 'POST',
    cookie: jabarCookie,
    body: { optionIndex: 0 },
  });
  assert.equal(voteRes.status, 200, voteRes.text);

  const msgFetch = await requestApi(`/api/chat/rooms/${encodeURIComponent(groupId)}/messages`, {
    cookie: jabarCookie,
  });
  const pollMsg = (msgFetch.json?.messages || []).find((m: any) => m.id === pollMsgId);
  assert.equal(pollMsg?.poll?.totalVotes, 1);

  // Transfer owner to Jateng
  const transferRes = await requestApi(`/api/chat/rooms/${encodeURIComponent(groupId)}/transfer-owner`, {
    method: 'POST',
    cookie: jabarCookie,
    body: { targetUserId: 'usr-duta-jateng' },
  });
  assert.equal(transferRes.status, 200);

  // Revoke invite link -> Alumni cannot preview anymore
  const revokeRes = await requestApi(
    `/api/chat/rooms/${encodeURIComponent(groupId)}/invites/${encodeURIComponent(inviteId)}`,
    { method: 'DELETE', cookie: jatengCookie }
  );
  assert.equal(revokeRes.status, 200);

  const previewRevoked = await requestApi(`/api/chat/invites/${encodeURIComponent(rawToken)}/preview`, {
    cookie: alumniCookie,
  });
  assert.equal(previewRevoked.status, 404);
});

test('v4.10.0 Channels: Verify RBAC (Super Admin Only), Anti-Leak Private Share, & Scheduled Publishing', async () => {
  const superCookie = await loginAs('superadmin@simulasi.dpbi.or.id');
  const korwilCookie = await loginAs('korwil.jabar@simulasi.dpbi.or.id');
  const jabarCookie = await loginAs('duta.jabar@simulasi.dpbi.or.id');

  // Korwil is forbidden from creating channels (403), while still allowed to create groups (201)
  const korwilChanDeny = await requestApi('/api/chat/rooms', {
    method: 'POST',
    cookie: korwilCookie,
    body: {
      roomKind: 'channel',
      name: 'Saluran Ilegal Korwil',
      description: 'Harus ditolak RBAC v4.11',
      isPrivate: true,
    },
  });
  assert.equal(korwilChanDeny.status, 403);

  // National Super Admin creates a private channel & Korwil creates an open public group
  const privChanRes = await requestApi('/api/chat/rooms', {
    method: 'POST',
    cookie: superCookie,
    body: {
      roomKind: 'channel',
      name: 'Saluran Internal Evaluasi Nasional',
      description: 'Khusus pengelola & undangan nasional',
      isPrivate: true,
    },
  });
  assert.equal(privChanRes.status, 201, privChanRes.text);
  const privChanId = privChanRes.json?.id as string;

  const openGroupRes = await requestApi('/api/chat/rooms', {
    method: 'POST',
    cookie: korwilCookie,
    body: {
      roomKind: 'group',
      name: 'Grup Terbuka Pelajar Nusantara',
      isPrivate: false,
      whoCanPost: 'all',
    },
  });
  assert.equal(openGroupRes.status, 201, openGroupRes.text);
  const openGroupId = openGroupRes.json?.id as string;

  // Non-super_admin cannot verify channel
  const korwilVerify = await requestApi(`/api/chat/admin/channels/${encodeURIComponent(privChanId)}/verify`, {
    method: 'POST',
    cookie: korwilCookie,
    body: { verified: true },
  });
  assert.equal(korwilVerify.status, 403);

  // Super Admin CAN verify channel
  const superVerify = await requestApi(`/api/chat/admin/channels/${encodeURIComponent(privChanId)}/verify`, {
    method: 'POST',
    cookie: superCookie,
    body: { verified: true, note: 'Channel terverifikasi resmi DPBI' },
  });
  assert.equal(superVerify.status, 200);
  assert.equal(superVerify.json?.isVerified, true);

  // Post a channel update & try sharing private channel into non-private group -> blocked 403!
  const updRes = await requestApi(`/api/chat/rooms/${encodeURIComponent(privChanId)}/messages`, {
    method: 'POST',
    cookie: superCookie,
    body: { body: 'Laporan internal khusus Nasional.' },
  });
  assert.equal(updRes.status, 201);

  const leakShare = await requestApi(`/api/chat/channels/${encodeURIComponent(privChanId)}/share`, {
    method: 'POST',
    cookie: superCookie,
    body: { targetRoomId: openGroupId, messageId: updRes.json?.id },
  });
  assert.equal(leakShare.status, 403, 'Private channel must not be shareable to open non-private group');

  // Scheduled channel update promoted by scheduler job
  const pastIso = new Date(Date.now() - 60_000).toISOString();
  const schedMsgRes = await requestApi(`/api/chat/rooms/${encodeURIComponent(privChanId)}/messages`, {
    method: 'POST',
    cookie: superCookie,
    body: {
      body: 'Rilis terjadwal otomatis saluran resmi.',
      publishStatus: 'scheduled',
      scheduledFor: pastIso,
    },
  });
  assert.equal(schedMsgRes.status, 201);
  assert.equal(schedMsgRes.json?.publishStatus, 'scheduled');

  const db = getDb();
  const jobRes = await runSingleAutomationJob(db, 'scheduled_channel_updates', {
    actorId: 'test-runner',
    actorName: 'Test Scheduler',
  });
  assert.equal(jobRes.ok, true);
  assert.ok(jobRes.affectedCount >= 1);

  const promotedRow = db.prepare('SELECT publish_status FROM chat_messages WHERE id = ?').get(String(schedMsgRes.json?.id)) as {
    publish_status: string;
  };
  assert.equal(promotedRow.publish_status, 'published');

  // Public channel follow/unfollow
  const pubChanRes = await requestApi('/api/chat/rooms', {
    method: 'POST',
    cookie: superCookie,
    body: { roomKind: 'channel', name: 'Saluran Nasional Terbuka', isPrivate: false },
  });
  assert.equal(pubChanRes.status, 201);
  const pubChanId = pubChanRes.json?.id as string;

  const followRes = await requestApi(`/api/chat/channels/${encodeURIComponent(pubChanId)}/follow`, {
    method: 'POST',
    cookie: jabarCookie,
  });
  assert.equal(followRes.status, 200);
  assert.equal(followRes.json?.following, true);

  const unfollowRes = await requestApi(`/api/chat/channels/${encodeURIComponent(pubChanId)}/follow`, {
    method: 'DELETE',
    cookie: jabarCookie,
  });
  assert.equal(unfollowRes.status, 200);
  assert.equal(unfollowRes.json?.following, false);
});

test('v4.10.0 Media & Voice Note Security: Magic-byte validation + DM attachment isolation', async () => {
  const jabarCookie = await loginAs('duta.jabar@simulasi.dpbi.or.id');
  const jatengCookie = await loginAs('duta.jateng@simulasi.dpbi.or.id');
  const alumniCookie = await loginAs('alumni.b2@simulasi.dpbi.or.id');

  const dmRes = await requestApi('/api/chat/dm', {
    method: 'POST',
    cookie: jabarCookie,
    body: { targetUserId: 'usr-duta-jateng' },
  });
  const dmRoomId = dmRes.json?.room?.id as string;

  // Reject spoofed MZ binary disguised as PNG attachment
  const spoofFd = new FormData();
  spoofFd.append(
    'file',
    new Blob([Buffer.from('MZ\x90\x00\x03\x00\x00\x00malicious-payload')], { type: 'image/png' }),
    'lampiran.png'
  );
  const spoofRes = await requestApi(`/api/chat/rooms/${encodeURIComponent(dmRoomId)}/upload`, {
    method: 'POST',
    cookie: jabarCookie,
    formData: spoofFd,
  });
  assert.equal(spoofRes.status, 400, 'Spoofed executable header in attachment upload must be rejected with 400');

  // New audio upload & voice_note message creation return 410 Gone
  const oggBytes = Buffer.concat([Buffer.from('OggS\x00\x02'), Buffer.alloc(64, 0x41)]);
  const audioFd = new FormData();
  audioFd.append('file', new Blob([oggBytes], { type: 'audio/ogg' }), 'catatan-suara.ogg');
  const audioUploadRes = await requestApi(`/api/chat/rooms/${encodeURIComponent(dmRoomId)}/upload`, {
    method: 'POST',
    cookie: jabarCookie,
    formData: audioUploadResOrCheck(),
  });
  function audioUploadResOrCheck() {
    return audioFd;
  }
  assert.equal(audioUploadRes.status, 410, 'New audio upload must return 410 Gone');

  // Seed historical voice_note file & message directly in DB to verify playback + DM isolation still work
  const db = getDb();
  const { PRIVATE_STORAGE_DIR } = await import('./db');
  const fsSync = await import('node:fs');
  const pathMod = await import('node:path');
  fsSync.mkdirSync(PRIVATE_STORAGE_DIR, { recursive: true });
  const fileId = `hist-vn-file-${Date.now()}`;
  const storedName = `hist-${fileId}.ogg`;
  fsSync.writeFileSync(pathMod.resolve(PRIVATE_STORAGE_DIR, storedName), oggBytes);
  db.prepare(
    `INSERT INTO stored_files (id, original_name, stored_name, mime_type, size_bytes, checksum_sha256, module, uploaded_by, is_archived, created_at)
     VALUES (?, 'catatan-suara.ogg', ?, 'audio/ogg', ?, 'deadbeef', 'obrolan_organisasi', 'usr-duta-jabar', 0, ?)`
  ).run(fileId, storedName, oggBytes.length, new Date().toISOString());

  // Creating NEW voice_note message is decommissioned (410 Gone)
  const voiceMsg = await requestApi(`/api/chat/rooms/${encodeURIComponent(dmRoomId)}/messages`, {
    method: 'POST',
    cookie: jabarCookie,
    body: {
      messageType: 'voice_note',
      attachmentFileId: fileId,
      attachmentName: 'catatan-suara.ogg',
      attachmentMime: 'audio/ogg',
      mediaDurationSec: 5,
    },
  });
  assert.equal(voiceMsg.status, 410);

  // Historical voice_note record remains readable in DB & DM attachment isolation holds
  const histMsgId = `hist-vn-${Date.now()}`;
  db.prepare(
    `INSERT INTO chat_messages (id, room_id, sender_user_id, sender_name, sender_role, message_type, body, attachment_file_id, attachment_name, attachment_mime, media_duration_sec, publish_status, created_at)
     VALUES (?, ?, 'usr-duta-jabar', 'Duta Jabar', 'duta', 'voice_note', '', ?, 'catatan-suara.ogg', 'audio/ogg', 5, 'published', ?)`
  ).run(histMsgId, dmRoomId, fileId, new Date().toISOString());

  const histList = await requestApi(`/api/chat/rooms/${encodeURIComponent(dmRoomId)}/messages`, {
    cookie: jatengCookie,
  });
  assert.equal(histList.status, 200);
  assert.ok((histList.json?.messages as Array<{ id: string; messageType: string }>).some((m) => m.id === histMsgId && m.messageType === 'voice_note'));

  const superCookie = await loginAs('superadmin@simulasi.dpbi.or.id');

  // DM participant CAN fetch historical attachment
  const jatengFetch = await requestApi(`/api/files/${encodeURIComponent(fileId)}/preview`, {
    cookie: jatengCookie,
  });
  assert.equal(jatengFetch.status, 200);

  // Non-participant (Alumni) gets strictly 403
  const alumniFetch = await requestApi(`/api/files/${encodeURIComponent(fileId)}/preview`, {
    cookie: alumniCookie,
  });
  assert.equal(alumniFetch.status, 403, 'Non-member must not be able to access DM voice attachment');

  // Super Admin MUST ALSO get 403 on DM voice attachment (Zero-DM-Snooping)
  const superFetch = await requestApi(`/api/files/${encodeURIComponent(fileId)}/preview`, {
    cookie: superCookie,
  });
  assert.equal(superFetch.status, 403, 'Super Admin must not be able to access DM voice attachment');
});

test('v4.10.0 Role-Aware Dashboard Scope Isolation (/api/dashboard)', async () => {
  const superCookie = await loginAs('superadmin@simulasi.dpbi.or.id');
  const korwilCookie = await loginAs('korwil.jabar@simulasi.dpbi.or.id');
  const dutaCookie = await loginAs('duta.jabar@simulasi.dpbi.or.id');
  const alumniCookie = await loginAs('alumni.b2@simulasi.dpbi.or.id');

  const [superDash, korwilDash, dutaDash, alumniDash] = await Promise.all([
    requestApi('/api/dashboard', { cookie: superCookie }),
    requestApi('/api/dashboard', { cookie: korwilCookie }),
    requestApi('/api/dashboard', { cookie: dutaCookie }),
    requestApi('/api/dashboard', { cookie: alumniCookie }),
  ]);

  assert.equal(superDash.status, 200, superDash.text);
  assert.equal(superDash.json?.roleWorkspace?.mode, 'super_admin');
  assert.ok(superDash.json?.roleWorkspace?.governanceSnapshot, 'Super Admin dashboard must expose governanceSnapshot');
  assert.ok(Number(superDash.json?.summary?.totalPersonnel) > 1);

  assert.equal(korwilDash.status, 200, korwilDash.text);
  assert.equal(korwilDash.json?.roleWorkspace?.mode, 'koordinator_wilayah');
  assert.equal(korwilDash.json?.roleWorkspace?.governanceSnapshot, undefined);
  assert.ok(korwilDash.json?.roleWorkspace?.korwilProvinceSummary, 'Korwil dashboard must expose province summary');

  assert.equal(dutaDash.status, 200, dutaDash.text);
  assert.equal(dutaDash.json?.roleWorkspace?.mode, 'duta');
  assert.equal(dutaDash.json?.summary?.totalPersonnel, 1);
  assert.equal(dutaDash.json?.roleWorkspace?.governanceSnapshot, undefined);
  assert.ok(dutaDash.json?.roleWorkspace?.personalStats, 'Duta dashboard must expose personalStats');

  assert.equal(alumniDash.status, 200, alumniDash.text);
  assert.equal(alumniDash.json?.roleWorkspace?.mode, 'alumni');
  assert.equal(alumniDash.json?.summary?.pendingProposals, 0);
  assert.equal(alumniDash.json?.summary?.pendingLkl, 0);
});

test('v4.10.0 Partner Portal Tasks, Evaluations & Cross-Partner Isolation', async () => {
  const sekretariatCookie = await loginAs('sekretariat@simulasi.dpbi.or.id');
  const db = getDb();

  // Seed/create two approved partner accounts and sessions
  const p1Id = 'ptr-test-alpha';
  const p2Id = 'ptr-test-beta';
  const now = new Date().toISOString();
  const { hashPassword } = await import('./security');
  const pwHash = hashPassword('MitraTest2026!');

  for (const [id, email, name] of [
    [p1Id, 'alpha@mitra.test', 'Lembaga Alpha Nusantara'],
    [p2Id, 'beta@mitra.test', 'Yayasan Beta Berbudaya'],
  ]) {
    db.prepare(
      `INSERT OR IGNORE INTO partner_accounts
       (id, registration_code, email, password_hash, organization_name, short_name, organization_type, sector, province_code,
        pic_name, pic_title, pic_phone, status, verification_status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 'komunitas', 'pendidikan_kebudayaan', '32', 'Ketua PIC', 'Direktur', '08123456789', 'aktif', 'terverifikasi', ?, ?)`
    ).run(id, `REG-${id}`, email, pwHash, name, name, now, now);
  }

  // Admin assigns task & evaluation to Partner Alpha
  const createTask = await requestApi(`/api/v49/partners/${p1Id}/tasks`, {
    method: 'POST',
    cookie: sekretariatCookie,
    body: {
      title: 'Kirim Laporan Publikasi Hari Aksara',
      description: 'Unggah dokumentasi dan ringkasan peserta.',
      dueDate: '2026-12-30',
      priority: 'tinggi',
    },
  });
  assert.equal(createTask.status, 201, createTask.text);
  const taskId = createTask.json?.id as string;

  const createEval = await requestApi(`/api/v49/partners/${p1Id}/evaluations`, {
    method: 'POST',
    cookie: sekretariatCookie,
    body: {
      periodLabel: 'Triwulan IV 2026',
      scoreCoordination: 5,
      scoreImpact: 5,
      scoreCompliance: 4,
      summary: 'Pelaksanaan program sangat baik.',
      recommendations: 'Perluas ke 3 kabupaten sekitar.',
    },
  });
  assert.equal(createEval.status, 201, createEval.text);

  // Partner logins
  const loginPartner = async (email: string) => {
    const r = await requestApi('/api/partner-auth/login', {
      method: 'POST',
      body: { email, password: 'MitraTest2026!' },
    });
    assert.equal(r.status, 200, r.text);
    return r.setCookie!;
  };
  const alphaCookie = await loginPartner('alpha@mitra.test');
  const betaCookie = await loginPartner('beta@mitra.test');

  // Alpha sees own task & evaluation on dashboard
  const alphaDash = await requestApi('/api/partner/dashboard', { cookie: alphaCookie });
  assert.equal(alphaDash.status, 200, alphaDash.text);
  assert.ok((alphaDash.json?.partnerTasks || []).some((t: any) => t.id === taskId));
  assert.ok((alphaDash.json?.partnerEvaluations || []).some((e: any) => e.periodLabel === 'Triwulan IV 2026'));

  // Alpha updates own task status -> 200
  const alphaUpdate = await requestApi(`/api/partner/tasks/${encodeURIComponent(taskId)}/status`, {
    method: 'PATCH',
    cookie: alphaCookie,
    body: { status: 'dikerjakan', completionNote: 'Sedang menyiapkan dokumentasi.' },
  });
  assert.equal(alphaUpdate.status, 200);

  // Partner Beta cannot see Alpha's task or mutate it -> 403/404
  const betaDash = await requestApi('/api/partner/dashboard', { cookie: betaCookie });
  assert.ok(!(betaDash.json?.partnerTasks || []).some((t: any) => t.id === taskId));

  const betaAttempt = await requestApi(`/api/partner/tasks/${encodeURIComponent(taskId)}/status`, {
    method: 'PATCH',
    cookie: betaCookie,
    body: { status: 'selesai' },
  });
  assert.ok([403, 404].includes(betaAttempt.status), `Cross-partner task update must be denied, got ${betaAttempt.status}`);
});
