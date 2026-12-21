import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Express, Response } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import multer from 'multer';
import { getDb, PRIVATE_STORAGE_DIR } from './db';
import {
  type AuthenticatedRequest,
  checkGenericThrottle,
  createNotificationIdempotent,
  inspectFileMagicBytes,
  requireAuth,
  sha256,
  writeAuditLog,
} from './security';
import { ROLE_LABELS } from '../src/lib/rbac';
import { PROVINCE_BY_CODE } from '../src/lib/provinces';
import { dispatchAutomationEvent } from './automationEngine';
import type { RoleCode } from '../src/lib/types';

const chatUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024 },
});

const ELEVATED_CHAT_MODERATORS = new Set(['super_admin', 'wakil_super_admin', 'sekretariat_nasional', 'penanggung_jawab']);

// In-process SSE connection hub keyed by userId
const sseConnections = new Map<string, Set<Response>>();

type BufferedCallSignal = {
  id: string;
  callId: string;
  roomId: string;
  fromUserId: string;
  signalType: 'offer' | 'answer' | 'ice_candidate';
  payload: unknown;
  createdAt: string;
};
const callSignalsBuffer = new Map<string, BufferedCallSignal[]>();

function writeSseEvent(res: Response, eventName: string, data: unknown): void {
  try {
    res.write(`event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`);
  } catch {
    // connection closing
  }
}

export function emitChatEventToUsers(userIds: string[], eventName: string, payload: unknown): void {
  const unique = new Set(userIds);
  for (const uid of unique) {
    const sockets = sseConnections.get(uid);
    if (!sockets || sockets.size === 0) continue;
    for (const sock of sockets) {
      writeSseEvent(sock, eventName, payload);
    }
  }
}

export function emitChatEventToRoom(db: DatabaseSync, roomId: string, eventName: string, payload: unknown): void {
  const room = db.prepare('SELECT * FROM chat_rooms WHERE id = ? LIMIT 1').get(roomId) as Record<string, unknown> | undefined;
  if (!room) return;
  const kind = String(room.room_kind || 'group');
  const isPriv = Number(room.is_private ?? 0) === 1;

  if (kind === 'dm' || isPriv) {
    const memberRows = db
      .prepare("SELECT user_id FROM chat_room_members WHERE room_id = ? AND COALESCE(status, 'active') = 'active'")
      .all(roomId) as { user_id: string }[];
    emitChatEventToUsers(
      memberRows.map((m) => m.user_id),
      eventName,
      payload
    );
    return;
  }

  // Public/organizational rooms: notify connected users who can access room AND were NOT kicked
  const kickedRows = db
    .prepare("SELECT user_id FROM chat_room_members WHERE room_id = ? AND status = 'kicked'")
    .all(roomId) as { user_id: string }[];
  const kickedSet = new Set(kickedRows.map((k) => k.user_id));

  const connectedIds = Array.from(sseConnections.keys()).filter((uid) => !kickedSet.has(uid));
  if (connectedIds.length === 0) return;
  const ph = connectedIds.map(() => '?').join(',');
  const users = db
    .prepare(`SELECT id, role, province_code, bidang, account_status FROM users WHERE id IN (${ph})`)
    .all(...connectedIds) as { id: string; role: string; province_code: string | null; bidang: string | null; account_status: string }[];
  const targets: string[] = [];
  for (const u of users) {
    if (u.account_status !== 'aktif') continue;
    const pseudoUser = {
      id: u.id,
      role: u.role as RoleCode,
      provinceCode: u.province_code,
      bidang: u.bidang,
    } as NonNullable<AuthenticatedRequest['authUser']>;
    if (canUserAccessRoom(db, pseudoUser, room)) {
      targets.push(u.id);
    }
  }
  emitChatEventToUsers(targets, eventName, payload);
}

function getRawMemberRecord(db: DatabaseSync, roomId: string, userId: string): Record<string, unknown> | undefined {
  return db
    .prepare('SELECT * FROM chat_room_members WHERE room_id = ? AND user_id = ? LIMIT 1')
    .get(roomId, userId) as Record<string, unknown> | undefined;
}

function getActiveMember(db: DatabaseSync, roomId: string, userId: string): Record<string, unknown> | undefined {
  return db
    .prepare("SELECT * FROM chat_room_members WHERE room_id = ? AND user_id = ? AND COALESCE(status, 'active') = 'active' LIMIT 1")
    .get(roomId, userId) as Record<string, unknown> | undefined;
}

function getUserPrivacy(db: DatabaseSync, userId: string): {
  allowDmFrom: 'all' | 'same_province' | 'admins_only' | 'none';
  showReadReceipts: boolean;
  blockedUserIds: string[];
} {
  const row = db.prepare('SELECT * FROM chat_user_privacy WHERE user_id = ? LIMIT 1').get(userId) as
    | { allow_dm_from?: string; show_read_receipts?: number; blocked_user_ids_json?: string }
    | undefined;
  let blocked: string[] = [];
  try {
    if (row?.blocked_user_ids_json) {
      const parsed = JSON.parse(row.blocked_user_ids_json);
      if (Array.isArray(parsed)) blocked = parsed.map(String);
    }
  } catch {
    blocked = [];
  }
  const allow = (row?.allow_dm_from || 'all') as 'all' | 'same_province' | 'admins_only' | 'none';
  return {
    allowDmFrom: ['all', 'same_province', 'admins_only', 'none'].includes(allow) ? allow : 'all',
    showReadReceipts: row?.show_read_receipts === undefined ? true : Number(row.show_read_receipts) === 1,
    blockedUserIds: blocked,
  };
}

function canUserAccessRoom(
  db: DatabaseSync,
  user: NonNullable<AuthenticatedRequest['authUser']>,
  room: Record<string, unknown>
): boolean {
  const kind = String(room.room_kind || 'group');
  const isPriv = Number(room.is_private ?? 0) === 1;
  const rawMember = getRawMemberRecord(db, String(room.id), user.id);

  // STRICT DM PRIVACY: Only the 2 DM participants can ever open a DM room (not even super_admin!)
  if (kind === 'dm') {
    return Boolean(rawMember && String(rawMember.status || 'active') === 'active');
  }

  if (room.soft_deleted_at) return false;
  if (room.archived_at && !ELEVATED_CHAT_MODERATORS.has(user.role)) return false;

  if (rawMember && String(rawMember.status || 'active') === 'active') return true;

  // Suspended rooms hidden from non-elevated users unless they moderate
  if (room.suspended_at && !ELEVATED_CHAT_MODERATORS.has(user.role)) return false;

  // Kicked member policy: may view read-only pre-kick history (`created_at <= kicked_at`) for rooms they belonged to; posting & post-kick messages stay blocked
  if (rawMember && String(rawMember.status || '') === 'kicked') {
    return Boolean(rawMember.kicked_at);
  }

  // Private channels & private groups require explicit active membership
  if (isPriv) {
    if (kind === 'channel') {
      return user.role === 'super_admin' || String(room.created_by_id || '') === user.id;
    }
    return false;
  }

  if (ELEVATED_CHAT_MODERATORS.has(user.role)) return true;

  if (kind === 'channel') {
    return true;
  }

  const rType = String(room.room_type || 'organisasi');
  if (rType === 'pengumuman_resmi' || rType === 'organisasi') {
    return true;
  }
  if (rType === 'wilayah') {
    const scopeProv = room.scope_province_code ? String(room.scope_province_code) : null;
    if (!scopeProv) {
      return ['koordinator_wilayah', 'pengurus_nasional'].includes(user.role);
    }
    return Boolean(user.provinceCode && user.provinceCode === scopeProv && user.role !== 'alumni');
  }
  if (rType === 'bidang') {
    return Boolean(
      user.role === 'pengurus_nasional' &&
        room.scope_bidang &&
        String(user.bidang || '').toLowerCase() === String(room.scope_bidang).toLowerCase()
    );
  }
  if (rType === 'program' || rType === 'kegiatan') {
    return user.role !== 'alumni';
  }
  return false;
}

function canUserModerateRoom(
  db: DatabaseSync,
  user: NonNullable<AuthenticatedRequest['authUser']>,
  room: Record<string, unknown>
): boolean {
  const kind = String(room.room_kind || 'group');
  if (kind === 'dm') {
    return false; // DMs have no moderator override on conversation content
  }
  if (ELEVATED_CHAT_MODERATORS.has(user.role)) {
    if (Number(room.is_private ?? 0) === 1 && kind === 'channel' && user.role !== 'super_admin' && String(room.created_by_id) !== user.id) {
      const m = getActiveMember(db, String(room.id), user.id);
      return Boolean(m && (m.member_role === 'admin' || m.member_role === 'moderator'));
    }
    return true;
  }
  if (
    user.role === 'koordinator_wilayah' &&
    room.scope_province_code &&
    user.provinceCode === String(room.scope_province_code) &&
    Number(room.is_private ?? 0) === 0
  ) {
    return true;
  }
  if (String(room.created_by_id || '') === user.id) return true;
  const m = getActiveMember(db, String(room.id), user.id);
  return Boolean(m && (m.member_role === 'admin' || m.member_role === 'moderator'));
}

function canUserPostInRoom(
  db: DatabaseSync,
  user: NonNullable<AuthenticatedRequest['authUser']>,
  room: Record<string, unknown>
): boolean {
  if (room.archived_at || room.suspended_at) return false;
  const rawMember = getRawMemberRecord(db, String(room.id), user.id);
  if (rawMember && String(rawMember.status || 'active') === 'kicked') return false;

  const kind = String(room.room_kind || 'group');

  if (kind === 'dm') {
    const member = getActiveMember(db, String(room.id), user.id);
    if (!member) return false;
    // Check mutual block
    const other = db
      .prepare("SELECT user_id, is_blocked FROM chat_room_members WHERE room_id = ? AND user_id != ? LIMIT 1")
      .get(String(room.id), user.id) as { user_id: string; is_blocked?: number } | undefined;
    if (!other) return false;
    if (Number(member.is_blocked ?? 0) === 1 || Number(other.is_blocked ?? 0) === 1) return false;
    const myPriv = getUserPrivacy(db, user.id);
    const otherPriv = getUserPrivacy(db, other.user_id);
    if (myPriv.blockedUserIds.includes(other.user_id) || otherPriv.blockedUserIds.includes(user.id)) return false;
    return true;
  }

  if (kind === 'channel') {
    return canUserModerateRoom(db, user, room);
  }

  if (user.role === 'alumni' && String(room.room_type) !== 'alumni') {
    return false;
  }
  if (Number(room.is_read_only_for_members ?? 0) === 1 || String(room.who_can_post || 'all') === 'admins') {
    return canUserModerateRoom(db, user, room);
  }
  return canUserAccessRoom(db, user, room);
}

function logRoomAudit(
  db: DatabaseSync,
  roomId: string,
  user: { id: string; fullName: string },
  action: string,
  detail: string
): void {
  try {
    db.prepare(
      `INSERT INTO chat_room_audit_logs (id, room_id, actor_id, actor_name, action, detail, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(crypto.randomUUID(), roomId, user.id, user.fullName, action, detail.slice(0, 400), new Date().toISOString());
  } catch {
    // non-fatal
  }
}

function insertRoomSystemMessage(
  db: DatabaseSync,
  roomId: string,
  actor: { id: string; fullName: string; role?: string },
  bodyText: string
): string | null {
  try {
    const now = new Date().toISOString();
    const msgId = `sys-${crypto.randomUUID().slice(0, 10)}`;
    db.prepare(
      `INSERT INTO chat_messages
       (id, room_id, sender_user_id, sender_name, sender_role, message_type, body, publish_status, created_at)
       VALUES (?, ?, ?, ?, ?, 'system', ?, 'published', ?)`
    ).run(msgId, roomId, actor.id, actor.fullName, actor.role || 'system', bodyText.slice(0, 400), now);
    db.prepare('UPDATE chat_rooms SET updated_at = ? WHERE id = ?').run(now, roomId);
    emitChatEventToRoom(db, roomId, 'message', { roomId, messageId: msgId, senderUserId: actor.id, messageType: 'system' });
    return msgId;
  } catch {
    return null;
  }
}

function ensureRegionalRoomForUser(db: DatabaseSync, user: NonNullable<AuthenticatedRequest['authUser']>): void {
  if (!user.provinceCode || user.role === 'alumni') return;
  const prov = PROVINCE_BY_CODE.get(user.provinceCode);
  if (!prov) return;
  const roomId = `room-prov-${user.provinceCode}`;
  const existing = db.prepare('SELECT id FROM chat_rooms WHERE id = ? LIMIT 1').get(roomId);
  if (existing) return;
  const now = new Date().toISOString();
  db.prepare(
    `INSERT OR IGNORE INTO chat_rooms
     (id, slug, name, description, room_type, room_kind, scope_province_code, is_read_only_for_members, created_by_id, created_by_name, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'wilayah', 'group', ?, 0, 'system', 'Sistem SATU DPBI', ?, ?)`
  ).run(
    roomId,
    `ruang-wilayah-${user.provinceCode}`,
    `Ruang Wilayah ${prov.name}`,
    `Koordinasi Duta dan Koordinator Wilayah Provinsi ${prov.name}.`,
    user.provinceCode,
    now,
    now
  );
}

export function getCallInfrastructureCapabilities() {
  const stunRaw = String(process.env.STUN_SERVER_URLS || 'stun:stun.l.google.com:19302').trim();
  const stunUrls = stunRaw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  const turnUrl = String(process.env.TURN_SERVER_URL || '').trim();
  const turnUsername = String(process.env.TURN_USERNAME || '').trim();
  const turnCredential = String(process.env.TURN_CREDENTIAL || '').trim();
  const turnConfigured = Boolean(turnUrl);

  const sfuProvider = String(process.env.SFU_PROVIDER || '').trim();
  const sfuWsUrl = String(process.env.SFU_WS_URL || '').trim();
  const sfuApiUrl = String(process.env.SFU_API_URL || '').trim();
  const sfuConfigured = Boolean(sfuWsUrl || sfuApiUrl);

  const iceServers: Array<{ urls: string | string[]; username?: string; credential?: string }> = [];
  if (stunUrls.length > 0) {
    iceServers.push({ urls: stunUrls.length === 1 ? stunUrls[0] : stunUrls });
  }
  if (turnConfigured) {
    iceServers.push({
      urls: turnUrl,
      ...(turnUsername ? { username: turnUsername } : {}),
      ...(turnCredential ? { credential: turnCredential } : {}),
    });
  }

  return {
    signalingReady: true,
    signalingTransport: 'sse_rest_self_hosted',
    mediaStorageReady: true,
    mediaStorageMode: 'private_local_storage',
    stunConfigured: stunUrls.length > 0,
    turnConfigured,
    turnServerLabel: turnConfigured ? turnUrl.replace(/:\/\/([^@]+@)?/, '://') : null,
    sfuConfigured,
    sfuProvider: sfuConfigured ? sfuProvider || 'eksternal' : null,
    p2pAudioVideoStatus: turnConfigured ? 'siap_penuh_turn' : 'terbatas_stun_p2p',
    p2pAudioVideoLabel: turnConfigured
      ? 'P2P Suara & Video Siap Penuh (STUN + TURN Relay Aktif)'
      : 'P2P Suara & Video Terbatas (Hanya STUN/Lokal — TURN Server belum dikonfigurasi)',
    groupCallStatus: sfuConfigured ? 'siap_sfu' : 'memerlukan_sfu',
    groupCallLabel: sfuConfigured
      ? `Panggilan Grup SFU Aktif (${sfuProvider || 'SFU Eksternal'})`
      : 'Panggilan Grup (>2 peserta) Belum Aktif — Memerlukan server SFU (SFU_WS_URL / SFU_API_URL)',
    iceServers,
  };
}

export function publishDueScheduledChannelUpdates(db: DatabaseSync, nowIso: string): number {
  const due = db
    .prepare(
      `SELECT id, room_id, body, sender_name FROM chat_messages
       WHERE publish_status = 'scheduled' AND scheduled_for IS NOT NULL AND scheduled_for <= ? AND deleted_at IS NULL`
    )
    .all(nowIso) as { id: string; room_id: string; body: string; sender_name: string }[];
  if (due.length === 0) return 0;

  const updMsg = db.prepare(
    `UPDATE chat_messages SET publish_status = 'published', created_at = ?, updated_at = ? WHERE id = ?`
  );
  const updRoom = db.prepare(`UPDATE chat_rooms SET updated_at = ? WHERE id = ?`);

  for (const row of due) {
    updMsg.run(nowIso, nowIso, row.id);
    updRoom.run(nowIso, row.room_id);
    emitChatEventToRoom(db, row.room_id, 'message', { roomId: row.room_id, messageId: row.id });
  }
  return due.length;
}

export function processExpiredEphemeralMessages(
  db: DatabaseSync,
  nowIso: string
): { expiredCount: number; preservedEvidenceCount: number } {
  const candidates = db
    .prepare(
      `SELECT m.id, m.room_id, m.evidence_hold, m.is_pinned, r.suspended_at AS room_suspended_at,
              EXISTS(SELECT 1 FROM chat_reports cr WHERE cr.message_id = m.id AND cr.status = 'menunggu') AS has_open_report
       FROM chat_messages m
       LEFT JOIN chat_rooms r ON r.id = m.room_id
       WHERE m.expires_at IS NOT NULL
         AND m.expires_at <= ?
         AND m.deleted_at IS NULL
         AND m.soft_deleted_at IS NULL`
    )
    .all(nowIso) as Array<{
    id: string;
    room_id: string;
    evidence_hold: number;
    is_pinned: number;
    room_suspended_at: string | null;
    has_open_report: number;
  }>;

  let expiredCount = 0;
  let preservedEvidenceCount = 0;

  for (const c of candidates) {
    if (
      Number(c.evidence_hold || 0) === 1 ||
      Number(c.has_open_report || 0) === 1 ||
      Number(c.is_pinned || 0) === 1 ||
      Boolean(c.room_suspended_at)
    ) {
      preservedEvidenceCount += 1;
      continue;
    }
    db.prepare(
      `UPDATE chat_messages
       SET deleted_at = ?, deleted_by = 'Kebijakan Retensi Sementara', deleted_reason = 'Masa tayang pesan sementara berakhir',
           soft_deleted_at = ?, soft_deleted_by = 'Sistem Retensi', soft_deleted_reason = 'Pesan sementara kedaluwarsa (tetap tersimpan di audit/arsip)'
       WHERE id = ?`
    ).run(nowIso, nowIso, c.id);
    emitChatEventToRoom(db, c.room_id, 'message_delete', { roomId: c.room_id, messageId: c.id });
    expiredCount += 1;
  }

  return { expiredCount, preservedEvidenceCount };
}

function hydrateRoomSummary(
  db: DatabaseSync,
  user: NonNullable<AuthenticatedRequest['authUser']>,
  r: Record<string, unknown>
): Record<string, unknown> {
  const rid = String(r.id);
  const kind = String(r.room_kind || 'group');
  const member = db
    .prepare('SELECT * FROM chat_room_members WHERE room_id = ? AND user_id = ?')
    .get(rid, user.id) as Record<string, unknown> | undefined;

  const isKicked = Boolean(member && String(member.status || 'active') === 'kicked');
  const kickedAt = isKicked && member?.kicked_at ? String(member.kicked_at) : null;
  const clearedBeforeAt = member?.cleared_before_at ? String(member.cleared_before_at) : null;
  const rawSince = member?.last_read_at ? String(member.last_read_at) : '1970-01-01T00:00:00.000Z';
  const effectiveSince = clearedBeforeAt && clearedBeforeAt > rawSince ? clearedBeforeAt : rawSince;

  const unreadCount = isKicked
    ? 0
    : Number(
        (
          db
            .prepare(
              `SELECT COUNT(*) AS c FROM chat_messages
               WHERE room_id = ? AND deleted_at IS NULL AND publish_status = 'published' AND sender_user_id != ? AND created_at > ?`
            )
            .get(rid, user.id, effectiveSince) as { c: number }
        ).c || 0
      );

  const lastMsgConds = ['room_id = ?', 'deleted_at IS NULL', "publish_status = 'published'"];
  const lastMsgParams: string[] = [rid];
  if (clearedBeforeAt) {
    lastMsgConds.push('created_at > ?');
    lastMsgParams.push(clearedBeforeAt);
  }
  if (isKicked && kickedAt) {
    lastMsgConds.push('created_at <= ?');
    lastMsgParams.push(kickedAt);
  }
  const lastMsg = db
    .prepare(
      `SELECT id, sender_name, message_type, body, attachment_name, created_at
       FROM chat_messages
       WHERE ${lastMsgConds.join(' AND ')}
       ORDER BY created_at DESC LIMIT 1`
    )
    .get(...lastMsgParams) as Record<string, unknown> | undefined;

  const pinnedConds = ['room_id = ?', 'deleted_at IS NULL', "publish_status = 'published'", 'is_pinned = 1'];
  const pinnedParams: string[] = [rid];
  if (clearedBeforeAt) {
    pinnedConds.push('created_at > ?');
    pinnedParams.push(clearedBeforeAt);
  }
  if (isKicked && kickedAt) {
    pinnedConds.push('created_at <= ?');
    pinnedParams.push(kickedAt);
  }
  const pinnedCount = Number(
    (
      db
        .prepare(`SELECT COUNT(*) AS c FROM chat_messages WHERE ${pinnedConds.join(' AND ')}`)
        .get(...pinnedParams) as { c: number }
    ).c || 0
  );

  const memberCount = Number(
    (
      db
        .prepare("SELECT COUNT(*) AS c FROM chat_room_members WHERE room_id = ? AND COALESCE(status, 'active') = 'active'")
        .get(rid) as { c: number }
    ).c || 0
  );

  let dmPeer: Record<string, unknown> | null = null;
  let displayName = String(r.name);
  let displayDescription = String(r.description || '');

  if (kind === 'dm') {
    const peerRow = db
      .prepare(
        `SELECT m.user_id, m.is_blocked, u.full_name, u.role, u.province_code, u.avatar_file_id
         FROM chat_room_members m
         JOIN users u ON u.id = m.user_id
         WHERE m.room_id = ? AND m.user_id != ?
         LIMIT 1`
      )
      .get(rid, user.id) as
      | { user_id: string; is_blocked?: number; full_name: string; role: string; province_code: string | null; avatar_file_id: string | null }
      | undefined;
    if (peerRow) {
      const myPriv = getUserPrivacy(db, user.id);
      const otherPriv = getUserPrivacy(db, peerRow.user_id);
      displayName = peerRow.full_name;
      displayDescription = `${ROLE_LABELS[peerRow.role as RoleCode] || peerRow.role}${peerRow.province_code ? ` • ${PROVINCE_BY_CODE.get(peerRow.province_code)?.name || peerRow.province_code}` : ''}`;
      dmPeer = {
        id: peerRow.user_id,
        fullName: peerRow.full_name,
        role: peerRow.role,
        roleLabel: ROLE_LABELS[peerRow.role as RoleCode] || peerRow.role,
        provinceCode: peerRow.province_code,
        avatarFileId: peerRow.avatar_file_id,
        blockedByMe: myPriv.blockedUserIds.includes(peerRow.user_id) || Number(peerRow.is_blocked ?? 0) === 1,
        blockedMe: otherPriv.blockedUserIds.includes(user.id) || Number(member?.is_blocked ?? 0) === 1,
      };
    }
  }

  return {
    id: rid,
    slug: String(r.slug),
    name: displayName,
    rawName: String(r.name),
    description: displayDescription,
    roomType: String(r.room_type),
    roomKind: kind,
    avatarFileId: r.avatar_file_id ? String(r.avatar_file_id) : null,
    isPrivate: Number(r.is_private ?? 0) === 1,
    isVerified: Number(r.is_verified ?? 0) === 1,
    verifiedBy: r.verified_by ? String(r.verified_by) : null,
    verifiedAt: r.verified_at ? String(r.verified_at) : null,
    communityId: r.community_id ? String(r.community_id) : null,
    rulesText: String(r.rules_text || ''),
    whoCanPost: String(r.who_can_post || (Number(r.is_read_only_for_members ?? 0) === 1 ? 'admins' : 'all')),
    whoCanEditInfo: String(r.who_can_edit_info || 'admins'),
    whoCanInvite: String(r.who_can_invite || 'admins'),
    joinApprovalRequired: Number(r.join_approval_required ?? 0) === 1,
    followerCount: Number(r.follower_count ?? 0) || memberCount,
    memberCount,
    isMember: Boolean(member && String(member.status || 'active') === 'active'),
    memberStatus: member ? String(member.status || 'active') : null,
    kickedAt,
    kickedPolicy: isKicked ? 'history_before_kick_only' : null,
    hiddenAt: member?.hidden_at ? String(member.hidden_at) : null,
    clearedBeforeAt,
    memberRole: member ? String(member.member_role || 'anggota') : null,
    isOwner: String(r.created_by_id || '') === user.id,
    scopeProvinceCode: r.scope_province_code ? String(r.scope_province_code) : null,
    scopeBidang: r.scope_bidang ? String(r.scope_bidang) : null,
    isReadOnlyForMembers: Number(r.is_read_only_for_members ?? 0) === 1,
    archivedAt: r.archived_at ? String(r.archived_at) : null,
    suspendedAt: r.suspended_at ? String(r.suspended_at) : null,
    suspendedReason: String(r.suspended_reason || ''),
    unreadCount,
    markedUnread: isKicked ? false : Number(member?.marked_unread ?? 0) === 1,
    isPinnedByUser: Number(member?.is_pinned_by_user ?? 0) === 1,
    isArchivedByUser: Number(member?.is_archived_by_user ?? 0) === 1,
    isMuted: Number(member?.is_muted ?? 0) === 1 || String(member?.notification_mode || 'all') === 'muted',
    notificationMode: (member?.notification_mode ? String(member.notification_mode) : Number(member?.is_muted ?? 0) === 1 ? 'muted' : 'all') as 'all' | 'mentions_only' | 'muted',
    hidePreview: Number(member?.hide_preview ?? 0) === 1,
    readReceiptOverride: (member?.read_receipt_override ? String(member.read_receipt_override) : 'inherit') as 'inherit' | 'always_on' | 'always_off',
    disappearingTtlHours: r.disappearing_ttl_hours != null ? Number(r.disappearing_ttl_hours) : null,
    pinnedCount,
    canPost: canUserPostInRoom(db, user, r),
    canModerate: canUserModerateRoom(db, user, r),
    dmPeer,
    lastMessage: lastMsg
      ? {
          id: String(lastMsg.id),
          senderName: String(lastMsg.sender_name),
          messageType: String(lastMsg.message_type),
          body: String(lastMsg.body),
          attachmentName: lastMsg.attachment_name ? String(lastMsg.attachment_name) : null,
          createdAt: String(lastMsg.created_at),
        }
      : null,
    updatedAt: String(r.updated_at),
  };
}

export function registerChatRoutes(app: Express): void {
  // Real-time Server-Sent Events stream (cookie auth, safe under CSP connect-src 'self')
  app.get('/api/chat/stream', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    if (typeof (res as unknown as { flushHeaders?: () => void }).flushHeaders === 'function') {
      (res as unknown as { flushHeaders: () => void }).flushHeaders();
    }

    let set = sseConnections.get(user.id);
    if (!set) {
      set = new Set();
      sseConnections.set(user.id, set);
    }
    set.add(res);
    writeSseEvent(res, 'ready', { ok: true, userId: user.id, connectedAt: new Date().toISOString() });

    const ping = setInterval(() => {
      try {
        res.write(`: ping ${Date.now()}\n\n`);
      } catch {
        clearInterval(ping);
      }
    }, 25_000);

    req.on('close', () => {
      clearInterval(ping);
      const curr = sseConnections.get(user.id);
      if (curr) {
        curr.delete(res);
        if (curr.size === 0) sseConnections.delete(user.id);
      }
    });
  });

  // Total unread counter for top bar & sidebar badge
  app.get('/api/chat/unread-summary', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    ensureRegionalRoomForUser(db, user);
    const rooms = db.prepare('SELECT * FROM chat_rooms WHERE soft_deleted_at IS NULL AND archived_at IS NULL AND suspended_at IS NULL').all() as Record<string, unknown>[];
    let totalUnread = 0;
    const byKind = { dm: 0, group: 0, channel: 0 };
    for (const r of rooms) {
      if (!canUserAccessRoom(db, user, r)) continue;
      const member = db
        .prepare('SELECT status, hidden_at, cleared_before_at, last_read_at, marked_unread, is_archived_by_user, is_muted FROM chat_room_members WHERE room_id = ? AND user_id = ?')
        .get(String(r.id), user.id) as
        | { status?: string; hidden_at?: string | null; cleared_before_at?: string | null; last_read_at?: string; marked_unread?: number; is_archived_by_user?: number; is_muted?: number }
        | undefined;
      if (member?.status === 'kicked') continue;
      if (String(r.room_kind) === 'dm' && member?.hidden_at) continue;
      if (Number(member?.is_archived_by_user ?? 0) === 1) continue;
      const rawSince = member?.last_read_at || '1970-01-01T00:00:00.000Z';
      const since = member?.cleared_before_at && member.cleared_before_at > rawSince ? member.cleared_before_at : rawSince;
      const cnt = Number(
        (
          db
            .prepare(
              `SELECT COUNT(*) AS c FROM chat_messages
               WHERE room_id = ? AND deleted_at IS NULL AND publish_status = 'published' AND sender_user_id != ? AND created_at > ?`
            )
            .get(String(r.id), user.id, since) as { c: number }
        ).c || 0
      );
      const effective = cnt > 0 ? cnt : Number(member?.marked_unread ?? 0) === 1 ? 1 : 0;
      totalUnread += effective;
      const kind = String(r.room_kind || 'group');
      if (kind === 'dm') byKind.dm += effective;
      else if (kind === 'channel') byKind.channel += effective;
      else byKind.group += effective;
    }
    res.json({ totalUnread, byKind });
  });

  // Searchable user directory for DM / Group member picker (non-PII fields only)
  app.get('/api/chat/users', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const q = String(req.query.q || '').trim().toLowerCase();
    const conds = ["account_status = 'aktif'", 'id != ?'];
    const params: string[] = [user.id];
    if (q) {
      conds.push('(LOWER(full_name) LIKE ? OR LOWER(role) LIKE ? OR LOWER(COALESCE(bidang, \'\')) LIKE ?)');
      params.push(`%${q}%`, `%${q}%`, `%${q}%`);
    }
    const rows = db
      .prepare(
        `SELECT id, full_name, role, province_code, bidang, avatar_file_id
         FROM users
         WHERE ${conds.join(' AND ')}
         ORDER BY full_name ASC
         LIMIT 80`
      )
      .all(...params) as Record<string, unknown>[];

    const myPriv = getUserPrivacy(db, user.id);
    const items = rows.map((u) => {
      const targetPriv = getUserPrivacy(db, String(u.id));
      let canMessage = true;
      if (targetPriv.blockedUserIds.includes(user.id) || myPriv.blockedUserIds.includes(String(u.id))) canMessage = false;
      if (targetPriv.allowDmFrom === 'none') canMessage = false;
      if (targetPriv.allowDmFrom === 'admins_only' && !ELEVATED_CHAT_MODERATORS.has(user.role)) canMessage = false;
      if (targetPriv.allowDmFrom === 'same_province' && user.provinceCode !== u.province_code && !ELEVATED_CHAT_MODERATORS.has(user.role)) {
        canMessage = false;
      }
      return {
        id: String(u.id),
        fullName: String(u.full_name),
        role: String(u.role),
        roleLabel: ROLE_LABELS[u.role as RoleCode] || String(u.role),
        provinceCode: u.province_code ? String(u.province_code) : null,
        provinceName: u.province_code ? PROVINCE_BY_CODE.get(String(u.province_code))?.name || null : null,
        bidang: u.bidang ? String(u.bidang) : null,
        avatarFileId: u.avatar_file_id ? String(u.avatar_file_id) : null,
        blockedByMe: myPriv.blockedUserIds.includes(String(u.id)),
        canStartDm: canMessage,
      };
    });
    res.json({ users: items });
  });

  // User DM & receipt privacy settings
  app.get('/api/chat/privacy', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    res.json({ privacy: getUserPrivacy(db, req.authUser!.id) });
  });

  app.patch('/api/chat/privacy', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const current = getUserPrivacy(db, user.id);
    const b = req.body ?? {};
    const allowDmFrom = ['all', 'same_province', 'admins_only', 'none'].includes(String(b.allowDmFrom))
      ? String(b.allowDmFrom)
      : current.allowDmFrom;
    const showReadReceipts = typeof b.showReadReceipts === 'boolean' ? (b.showReadReceipts ? 1 : 0) : current.showReadReceipts ? 1 : 0;
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO chat_user_privacy (user_id, allow_dm_from, show_read_receipts, blocked_user_ids_json, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET allow_dm_from = excluded.allow_dm_from, show_read_receipts = excluded.show_read_receipts, updated_at = excluded.updated_at`
    ).run(user.id, allowDmFrom, showReadReceipts, JSON.stringify(current.blockedUserIds), now);
    res.json({ ok: true, privacy: getUserPrivacy(db, user.id) });
  });

  // Block / Unblock user for DM
  app.post('/api/chat/users/:targetUserId/block', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const targetId = String(req.params.targetUserId);
    if (targetId === user.id) {
      res.status(400).json({ error: 'Tidak dapat memblokir akun sendiri.' });
      return;
    }
    const current = getUserPrivacy(db, user.id);
    const already = current.blockedUserIds.includes(targetId);
    const nextBlocked = already
      ? current.blockedUserIds.filter((x) => x !== targetId)
      : [...current.blockedUserIds, targetId];
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO chat_user_privacy (user_id, allow_dm_from, show_read_receipts, blocked_user_ids_json, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET blocked_user_ids_json = excluded.blocked_user_ids_json, updated_at = excluded.updated_at`
    ).run(user.id, current.allowDmFrom, current.showReadReceipts ? 1 : 0, JSON.stringify(nextBlocked), now);

    // Sync flag on deterministic DM room if it exists
    const dmPairKey = [user.id, targetId].sort().join('::');
    const dmRoom = db.prepare('SELECT id FROM chat_rooms WHERE dm_pair_key = ? LIMIT 1').get(dmPairKey) as { id: string } | undefined;
    if (dmRoom) {
      db.prepare('UPDATE chat_room_members SET is_blocked = ?, blocked_by = ? WHERE room_id = ? AND user_id = ?').run(
        already ? 0 : 1,
        already ? null : user.id,
        dmRoom.id,
        targetId
      );
      emitChatEventToUsers([user.id, targetId], 'room_update', { roomId: dmRoom.id });
    }
    res.json({ ok: true, blocked: !already });
  });

  // Start or resume 1-on-1 DM
  app.post('/api/chat/dm', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const targetUserId = String((req.body ?? {}).targetUserId || '').trim();
    if (!targetUserId || targetUserId === user.id) {
      res.status(422).json({ error: 'Pilih pengguna lain yang valid untuk memulai obrolan pribadi.' });
      return;
    }
    const target = db
      .prepare("SELECT id, full_name, role, province_code, account_status FROM users WHERE id = ? AND account_status = 'aktif' LIMIT 1")
      .get(targetUserId) as
      | { id: string; full_name: string; role: string; province_code: string | null; account_status: string }
      | undefined;
    if (!target) {
      res.status(404).json({ error: 'Pengguna tujuan tidak ditemukan atau tidak aktif.' });
      return;
    }

    const myPriv = getUserPrivacy(db, user.id);
    const targetPriv = getUserPrivacy(db, targetUserId);
    if (myPriv.blockedUserIds.includes(targetUserId)) {
      res.status(403).json({ error: 'Anda telah memblokir pengguna ini. Buka blokir terlebih dahulu untuk berkirim pesan.' });
      return;
    }
    if (targetPriv.blockedUserIds.includes(user.id)) {
      res.status(403).json({ error: 'Pengguna ini tidak menerima pesan langsung dari Anda.' });
      return;
    }
    if (targetPriv.allowDmFrom === 'none') {
      res.status(403).json({ error: 'Pengguna ini menonaktifkan penerimaan pesan pribadi baru.' });
      return;
    }
    if (targetPriv.allowDmFrom === 'admins_only' && !ELEVATED_CHAT_MODERATORS.has(user.role)) {
      res.status(403).json({ error: 'Pengguna ini hanya menerima pesan pribadi dari pengurus atau admin.' });
      return;
    }
    if (targetPriv.allowDmFrom === 'same_province' && user.provinceCode !== target.province_code && !ELEVATED_CHAT_MODERATORS.has(user.role)) {
      res.status(403).json({ error: 'Pengguna ini membatasi pesan pribadi hanya dari sesama provinsi.' });
      return;
    }

    const dmPairKey = [user.id, targetUserId].sort().join('::');
    let room = db.prepare('SELECT * FROM chat_rooms WHERE dm_pair_key = ? LIMIT 1').get(dmPairKey) as Record<string, unknown> | undefined;
    const now = new Date().toISOString();
    if (!room) {
      const id = `dm-${crypto.randomUUID().slice(0, 12)}`;
      const slug = `dm-${id.slice(3)}`;
      db.prepare(
        `INSERT INTO chat_rooms
         (id, slug, name, description, room_type, room_kind, is_private, dm_pair_key, who_can_post, created_by_id, created_by_name, created_at, updated_at)
         VALUES (?, ?, ?, 'Obrolan Pribadi Internal', 'dm', 'dm', 1, ?, 'all', ?, ?, ?, ?)`
      ).run(id, slug, `${user.fullName} & ${target.full_name}`, dmPairKey, user.id, user.fullName, now, now);

      const insMem = db.prepare(
        `INSERT OR IGNORE INTO chat_room_members (id, room_id, user_id, member_role, status, last_read_at, joined_at)
         VALUES (?, ?, ?, 'anggota', 'active', ?, ?)`
      );
      insMem.run(crypto.randomUUID(), id, user.id, now, now);
      insMem.run(crypto.randomUUID(), id, targetUserId, '1970-01-01T00:00:00.000Z', now);
      room = db.prepare('SELECT * FROM chat_rooms WHERE id = ?').get(id) as Record<string, unknown>;
    } else {
      // Un-hide DM for caller if they previously hid it from their personal list
      db.prepare('UPDATE chat_room_members SET hidden_at = NULL WHERE room_id = ? AND user_id = ?').run(String(room.id), user.id);
    }
    res.json({ ok: true, room: hydrateRoomSummary(db, user, room) });
  });

  // List accessible rooms, DMs, Groups, Channels, Communities
  app.get('/api/chat/rooms', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    ensureRegionalRoomForUser(db, user);

    const allRooms = db
      .prepare('SELECT * FROM chat_rooms WHERE soft_deleted_at IS NULL ORDER BY updated_at DESC')
      .all() as Record<string, unknown>[];

    const accessible = allRooms.filter((r) => canUserAccessRoom(db, user, r));
    const items = accessible
      .map((r) => hydrateRoomSummary(db, user, r))
      .filter((rm) => !(rm.roomKind === 'dm' && rm.hiddenAt));

    // Sort: pinned first, then updated_at desc
    items.sort((a, b) => {
      if (Boolean(a.isPinnedByUser) !== Boolean(b.isPinnedByUser)) {
        return a.isPinnedByUser ? -1 : 1;
      }
      return String(b.updatedAt).localeCompare(String(a.updatedAt));
    });

    const communities = db
      .prepare('SELECT * FROM chat_communities WHERE archived_at IS NULL ORDER BY created_at DESC')
      .all() as Record<string, unknown>[];

    res.json({
      rooms: items,
      communities: communities.map((c) => {
        const linked = items.filter((rm) => rm.communityId === String(c.id));
        return {
          id: String(c.id),
          slug: String(c.slug),
          name: String(c.name),
          description: String(c.description || ''),
          announcementRoomId: c.announcement_room_id ? String(c.announcement_room_id) : null,
          roomCount: linked.length,
          rooms: linked.map((rm) => ({
            id: rm.id,
            name: rm.name,
            roomKind: rm.roomKind,
            isPrivate: rm.isPrivate,
            isVerified: rm.isVerified,
            unreadCount: rm.unreadCount,
          })),
        };
      }),
    });
  });

  // Create new Group or Channel
  app.post('/api/chat/rooms', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const b = req.body ?? {};
    const roomKind = b.roomKind === 'channel' ? 'channel' : 'group';

    if (roomKind === 'channel') {
      if (!['super_admin', 'wakil_super_admin', 'penanggung_jawab', 'pengurus_nasional', 'sekretariat_nasional', 'koordinator_wilayah'].includes(user.role)) {
        res.status(403).json({ error: 'Anda tidak berwenang membuat channel baru.' });
        return;
      }
    } else {
      if (!['super_admin', 'wakil_super_admin', 'penanggung_jawab', 'pengurus_nasional', 'sekretariat_nasional', 'koordinator_wilayah', 'duta'].includes(user.role)) {
        res.status(403).json({ error: 'Anda tidak berwenang membuat grup obrolan baru.' });
        return;
      }
    }

    const name = String(b.name || '').trim();
    if (name.length < 3) {
      res.status(422).json({ error: 'Nama ruang atau channel minimal 3 karakter.' });
      return;
    }

    const allowedTypes = new Set(['organisasi', 'wilayah', 'bidang', 'program', 'kegiatan', 'pengumuman_resmi']);
    const roomType = roomKind === 'channel'
      ? 'pengumuman_resmi'
      : allowedTypes.has(String(b.roomType))
      ? String(b.roomType)
      : 'kegiatan';
    const scopeProv = user.role === 'koordinator_wilayah' ? user.provinceCode : b.scopeProvinceCode ? String(b.scopeProvinceCode) : null;
    const isPrivate = b.isPrivate ? 1 : 0;
    const isReadOnly = roomKind === 'channel' || b.isReadOnlyForMembers ? 1 : 0;
    const whoCanPost = roomKind === 'channel' || isReadOnly ? 'admins' : b.whoCanPost === 'admins' ? 'admins' : 'all';
    const joinApprovalRequired = b.joinApprovalRequired ? 1 : 0;

    const id = `${roomKind === 'channel' ? 'chan' : 'room'}-${crypto.randomUUID().slice(0, 12)}`;
    const baseSlug = String(b.slug || name)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 48);
    const slug = `${baseSlug || 'ruang'}-${id.slice(-4)}`;
    const now = new Date().toISOString();

    const avatarFileId = b.avatarFileId ? String(b.avatarFileId).trim() : null;
    if (avatarFileId) {
      const fExists = db.prepare('SELECT id FROM stored_files WHERE id = ? LIMIT 1').get(avatarFileId);
      if (!fExists) {
        res.status(404).json({ error: 'Berkas foto grup/channel tidak ditemukan.' });
        return;
      }
    }

    db.prepare(
      `INSERT INTO chat_rooms
       (id, slug, name, description, avatar_file_id, room_type, room_kind, is_private, is_verified, scope_province_code, scope_bidang, program_slug,
        community_id, rules_text, who_can_post, who_can_edit_info, who_can_invite, join_approval_required, is_read_only_for_members,
        follower_count, created_by_id, created_by_name, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)`
    ).run(
      id,
      slug,
      name,
      String(b.description || ''),
      avatarFileId,
      roomType,
      roomKind,
      isPrivate,
      scopeProv,
      b.scopeBidang ? String(b.scopeBidang) : null,
      b.programSlug ? String(b.programSlug) : null,
      b.communityId ? String(b.communityId) : null,
      String(b.rulesText || ''),
      whoCanPost,
      b.whoCanEditInfo === 'all' ? 'all' : 'admins',
      b.whoCanInvite === 'all' ? 'all' : 'admins',
      joinApprovalRequired,
      isReadOnly,
      user.id,
      user.fullName,
      now,
      now
    );

    const insMem = db.prepare(
      `INSERT OR IGNORE INTO chat_room_members (id, room_id, user_id, member_role, status, last_read_at, joined_at)
       VALUES (?, ?, ?, ?, 'active', ?, ?)`
    );
    insMem.run(crypto.randomUUID(), id, user.id, 'admin', now, now);

    if (Array.isArray(b.memberIds)) {
      for (const mid of b.memberIds.slice(0, 50)) {
        const uid = String(mid || '').trim();
        if (uid && uid !== user.id) {
          insMem.run(crypto.randomUUID(), id, uid, 'anggota', '1970-01-01T00:00:00.000Z', now);
        }
      }
    }

    logRoomAudit(db, id, user, 'CREATE_ROOM', `${name} (${roomKind}, ${isPrivate ? 'privat' : 'terbuka'})`);
    writeAuditLog(db, user, 'CREATE_CHAT_ROOM', 'chat_room', id, 'berhasil', `${name} (${roomKind}/${roomType})`);
    const createdRoom = db.prepare('SELECT * FROM chat_rooms WHERE id = ?').get(id) as Record<string, unknown>;
    res.status(201).json({ ok: true, id, slug, room: hydrateRoomSummary(db, user, createdRoom) });
  });

  // Personalia Filter-Picker for adding members to chat groups/channels cleanly
  app.get('/api/chat/personnel-picker', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    let sql = `
      SELECT p.id AS personnel_id, p.full_name, p.email, p.member_number, p.reference_number,
             p.role_code, p.bidang, p.province_code, p.regency, p.batch_id, b.name AS batch_name,
             u.id AS user_id, u.account_status
      FROM personnel p
      LEFT JOIN batches b ON b.id = p.batch_id
      LEFT JOIN users u ON (u.id = p.user_id OR LOWER(u.email) = LOWER(p.email)) AND u.account_status = 'aktif'
      WHERE p.soft_deleted_at IS NULL AND p.archived_at IS NULL
    `;
    const params: string[] = [];
    if (user.role === 'koordinator_wilayah' && user.provinceCode) {
      sql += ' AND p.province_code = ?';
      params.push(user.provinceCode);
    } else if (req.query.provinceCode) {
      sql += ' AND p.province_code = ?';
      params.push(String(req.query.provinceCode));
    }
    if (req.query.batchId) {
      sql += ' AND p.batch_id = ?';
      params.push(String(req.query.batchId));
    }
    if (req.query.roleCode) {
      sql += ' AND p.role_code = ?';
      params.push(String(req.query.roleCode));
    }
    if (req.query.bidang) {
      sql += ' AND LOWER(COALESCE(p.bidang, \'\')) LIKE ?';
      params.push(`%${String(req.query.bidang).toLowerCase()}%`);
    }
    if (req.query.q && String(req.query.q).trim()) {
      const like = `%${String(req.query.q).trim().toLowerCase()}%`;
      sql += ` AND (LOWER(p.full_name) LIKE ? OR LOWER(p.email) LIKE ? OR LOWER(COALESCE(p.member_number, '')) LIKE ? OR LOWER(COALESCE(p.regency, '')) LIKE ?)`;
      params.push(like, like, like, like);
    }
    sql += ' ORDER BY (CASE WHEN u.id IS NOT NULL THEN 0 ELSE 1 END), p.full_name ASC LIMIT 120';

    const rows = db.prepare(sql).all(...params) as Record<string, unknown>[];
    res.json({
      personnel: rows.map((r) => ({
        personnelId: String(r.personnel_id),
        userId: r.user_id ? String(r.user_id) : null,
        hasAccount: Boolean(r.user_id),
        fullName: String(r.full_name),
        email: String(r.email),
        displayCode: String(r.member_number || ''),
        roleCode: String(r.role_code || 'duta'),
        roleLabel: ROLE_LABELS[String(r.role_code || 'duta') as RoleCode] || String(r.role_code || 'duta'),
        bidang: String(r.bidang || ''),
        provinceCode: String(r.province_code || ''),
        provinceName: PROVINCE_BY_CODE.get(String(r.province_code))?.name ?? String(r.province_code || ''),
        regency: String(r.regency || ''),
        batchId: String(r.batch_id || ''),
        batchName: String(r.batch_name || r.batch_id || ''),
      })),
    });
  });

  const resolveOrgGroupTargets = (
    db: ReturnType<typeof getDb>,
    user: NonNullable<AuthenticatedRequest['authUser']>,
    body: Record<string, unknown>
  ) => {
    const scopeType = String(body.scopeType || 'angkatan').trim();
    const batchId = body.batchId ? String(body.batchId).trim() : '';
    const provinceCode =
      user.role === 'koordinator_wilayah' && user.provinceCode
        ? user.provinceCode
        : body.provinceCode
        ? String(body.provinceCode).trim()
        : '';
    const regency = body.regency ? String(body.regency).trim() : '';
    const bidang = body.bidang ? String(body.bidang).trim() : '';
    const roleCode = body.roleCode ? String(body.roleCode).trim() : '';
    const programSlug = body.programSlug ? String(body.programSlug).trim() : '';

    let sql = `
      SELECT p.id AS personnel_id, p.full_name, p.email, p.member_number, p.role_code, p.bidang,
             p.province_code, p.regency, p.batch_id, b.name AS batch_name,
             u.id AS user_id
      FROM personnel p
      LEFT JOIN batches b ON b.id = p.batch_id
      LEFT JOIN users u ON (u.id = p.user_id OR LOWER(u.email) = LOWER(p.email)) AND u.account_status = 'aktif'
      WHERE p.soft_deleted_at IS NULL AND p.archived_at IS NULL AND p.personnel_status = 'aktif'
    `;
    const params: string[] = [];

    if (batchId) {
      sql += ' AND p.batch_id = ?';
      params.push(batchId);
    }
    if (provinceCode) {
      sql += ' AND p.province_code = ?';
      params.push(provinceCode);
    }
    if (regency) {
      sql += ' AND LOWER(COALESCE(p.regency, \'\')) LIKE ?';
      params.push(`%${regency.toLowerCase()}%`);
    }
    if (bidang) {
      sql += ' AND LOWER(COALESCE(p.bidang, \'\')) LIKE ?';
      params.push(`%${bidang.toLowerCase()}%`);
    }
    if (roleCode) {
      sql += ' AND p.role_code = ?';
      params.push(roleCode);
    } else if (scopeType === 'kepengurusan') {
      sql += " AND p.role_code IN ('super_admin', 'wakil_super_admin', 'penanggung_jawab', 'sekretariat_nasional', 'pengurus_nasional', 'koordinator_wilayah')";
    }

    sql += ' ORDER BY p.full_name ASC LIMIT 300';
    const rows = db.prepare(sql).all(...params) as Record<string, unknown>[];

    const matchedWithAccount = rows.filter((r) => Boolean(r.user_id));
    const withoutAccount = rows.filter((r) => !r.user_id);

    const extraUserIds = Array.isArray(body.extraMemberUserIds)
      ? (body.extraMemberUserIds as unknown[]).map(String).filter(Boolean)
      : [];
    const uniqueUserIds = Array.from(
      new Set([user.id, ...matchedWithAccount.map((r) => String(r.user_id)), ...extraUserIds])
    );

    const scopeNames: Record<string, string> = {
      angkatan: batchId ? `Grup Angkatan ${batchId}` : 'Grup Angkatan',
      provinsi: provinceCode ? `Grup Wilayah ${PROVINCE_BY_CODE.get(provinceCode)?.name || provinceCode}` : 'Grup Provinsi',
      kabupaten: regency ? `Grup Kab/Kota ${regency}` : 'Grup Kabupaten/Kota',
      bidang: bidang ? `Grup Bidang ${bidang}` : 'Grup Bidang',
      kepengurusan: 'Grup Kepengurusan Resmi',
      panitia: 'Grup Panitia Kegiatan',
      program: programSlug ? `Grup Program ${programSlug}` : 'Grup Program Kerja',
      tim_pelaksana: 'Grup Tim Pelaksana',
    };

    return {
      scopeType,
      criteria: { scopeType, batchId, provinceCode, regency, bidang, roleCode, programSlug },
      suggestedName: String(body.name || scopeNames[scopeType] || 'Grup Organisasi').trim(),
      totalPersonnelMatched: rows.length,
      eligibleUserIds: uniqueUserIds,
      eligibleAccountCount: uniqueUserIds.length,
      withoutAccountCount: withoutAccount.length,
      sampleMembers: rows.slice(0, 30).map((r) => ({
        personnelId: String(r.personnel_id),
        userId: r.user_id ? String(r.user_id) : null,
        fullName: String(r.full_name),
        displayCode: String(r.member_number || ''),
        roleLabel: ROLE_LABELS[String(r.role_code || 'duta') as RoleCode] || String(r.role_code || ''),
        provinceName: PROVINCE_BY_CODE.get(String(r.province_code))?.name ?? String(r.province_code || ''),
        hasAccount: Boolean(r.user_id),
      })),
    };
  };

  app.post('/api/chat/rooms/org-preview', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!['super_admin', 'wakil_super_admin', 'penanggung_jawab', 'pengurus_nasional', 'sekretariat_nasional', 'koordinator_wilayah'].includes(user.role)) {
      res.status(403).json({ error: 'Anda tidak berwenang membuat grup berbasis struktur organisasi.' });
      return;
    }
    const db = getDb();
    const preview = resolveOrgGroupTargets(db, user, (req.body ?? {}) as Record<string, unknown>);
    res.json({ ok: true, preview });
  });

  app.post('/api/chat/rooms/org-create', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!['super_admin', 'wakil_super_admin', 'penanggung_jawab', 'pengurus_nasional', 'sekretariat_nasional', 'koordinator_wilayah'].includes(user.role)) {
      res.status(403).json({ error: 'Anda tidak berwenang membuat grup berbasis struktur organisasi.' });
      return;
    }
    const db = getDb();
    const b = (req.body ?? {}) as Record<string, unknown>;
    const preview = resolveOrgGroupTargets(db, user, b);
    const name = String(b.name || preview.suggestedName).trim();
    if (name.length < 3) {
      res.status(422).json({ error: 'Nama grup minimal 3 karakter.' });
      return;
    }

    const roomKind = b.roomKind === 'channel' ? 'channel' : 'group';
    const roomTypeMap: Record<string, string> = {
      angkatan: 'organisasi',
      provinsi: 'wilayah',
      kabupaten: 'wilayah',
      bidang: 'bidang',
      kepengurusan: 'organisasi',
      panitia: 'kegiatan',
      program: 'program',
      tim_pelaksana: 'kegiatan',
    };
    const roomType = roomKind === 'channel' ? 'pengumuman_resmi' : roomTypeMap[preview.scopeType] || 'organisasi';
    const id = `${roomKind === 'channel' ? 'chan' : 'room'}-org-${crypto.randomUUID().slice(0, 10)}`;
    const baseSlug = name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 44);
    const slug = `${baseSlug || 'grup-org'}-${id.slice(-4)}`;
    const now = new Date().toISOString();

    db.prepare(
      `INSERT INTO chat_rooms
       (id, slug, name, description, room_type, room_kind, is_private, is_verified,
        scope_province_code, scope_bidang, program_slug, who_can_post, who_can_edit_info,
        who_can_invite, join_approval_required, is_read_only_for_members, follower_count,
        org_criteria_json, created_by_id, created_by_name, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, 'admins', 'admins', 0, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      slug,
      name,
      String(b.description || `Grup terhubung struktur ${preview.scopeType} (${preview.eligibleAccountCount} anggota akun aktif).`),
      roomType,
      roomKind,
      b.isPrivate ? 1 : 0,
      preview.criteria.provinceCode || null,
      preview.criteria.bidang || null,
      preview.criteria.programSlug || null,
      roomKind === 'channel' || b.whoCanPost === 'admins' ? 'admins' : 'all',
      roomKind === 'channel' ? 1 : 0,
      preview.eligibleUserIds.length,
      JSON.stringify(preview.criteria),
      user.id,
      user.fullName,
      now,
      now
    );

    const insMem = db.prepare(
      `INSERT OR IGNORE INTO chat_room_members (id, room_id, user_id, member_role, status, last_read_at, joined_at)
       VALUES (?, ?, ?, ?, 'active', ?, ?)`
    );
    insMem.run(crypto.randomUUID(), id, user.id, 'admin', now, now);
    for (const uid of preview.eligibleUserIds) {
      if (uid === user.id) continue;
      insMem.run(crypto.randomUUID(), id, uid, 'anggota', '1970-01-01T00:00:00.000Z', now);
    }

    logRoomAudit(db, id, user, 'CREATE_ORG_GROUP', `${name} · Scope: ${preview.scopeType} (${preview.eligibleUserIds.length} anggota)`);
    writeAuditLog(db, user, 'CREATE_ORG_CHAT_ROOM', 'chat_room', id, 'berhasil', `${name} (${preview.scopeType})`);
    const createdRoom = db.prepare('SELECT * FROM chat_rooms WHERE id = ?').get(id) as Record<string, unknown>;
    res.status(201).json({
      ok: true,
      id,
      slug,
      addedMemberCount: preview.eligibleUserIds.length,
      room: hydrateRoomSummary(db, user, createdRoom),
    });
  });

  app.delete('/api/chat/rooms/:roomId', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const roomId = String(req.params.roomId);
    const room = db.prepare('SELECT * FROM chat_rooms WHERE id = ? AND soft_deleted_at IS NULL LIMIT 1').get(roomId) as Record<string, unknown> | undefined;
    if (!room) {
      res.status(404).json({ error: 'Ruang atau channel tidak ditemukan.' });
      return;
    }
    if (String(room.room_kind) === 'dm') {
      const dmMember = getActiveMember(db, roomId, user.id);
      if (!dmMember) {
        res.status(403).json({ error: 'Anda bukan peserta percakapan pribadi ini.' });
        return;
      }
      const now = new Date().toISOString();
      db.prepare(
        `UPDATE chat_room_members
         SET hidden_at = ?, cleared_before_at = ?, last_read_at = ?, marked_unread = 0
         WHERE room_id = ? AND user_id = ?`
      ).run(now, now, now, roomId, user.id);
      writeAuditLog(db, user, 'HIDE_DM_FOR_SELF', 'chat_room', roomId, 'berhasil', `Percakapan pribadi disembunyikan & dibersihkan untuk sisi ${user.fullName}`);
      emitChatEventToUsers([user.id], 'room_update', { roomId, mode: 'dm_hidden_for_self' });
      res.json({ ok: true, mode: 'dm_hidden_for_self', hiddenAt: now, clearedBeforeAt: now });
      return;
    }
    if (!canUserModerateRoom(db, user, room)) {
      res.status(403).json({ error: 'Anda tidak berwenang menghapus grup atau channel ini.' });
      return;
    }
    const evidenceBlock = db
      .prepare(
        `SELECT 1 FROM chat_messages cm
         WHERE cm.room_id = ?
           AND (COALESCE(cm.evidence_hold, 0) = 1 OR EXISTS(SELECT 1 FROM chat_reports cr WHERE cr.message_id = cm.id AND cr.status = 'menunggu'))
         LIMIT 1`
      )
      .get(roomId);
    if (room.suspended_at || evidenceBlock) {
      res.status(423).json({
        error: 'Ruang ini masih memuat pesan dalam Penahanan Bukti Resmi / laporan aktif atau sedang ditangguhkan sehingga tidak dapat dihapus.',
      });
      return;
    }
    const now = new Date().toISOString();
    const reason = String((req.body ?? {}).reason || 'Dipindahkan ke Pusat Sampah oleh pengelola obrolan.').trim();
    db.prepare(
      'UPDATE chat_rooms SET soft_deleted_at = ?, soft_deleted_by = ?, soft_deleted_reason = ?, updated_at = ? WHERE id = ?'
    ).run(now, user.fullName, reason.slice(0, 240), now, roomId);
    const entType = String(room.room_kind) === 'channel' ? 'channel_obrolan' : 'grup_obrolan';
    writeAuditLog(db, user, 'SOFT_DELETE_CHAT_ROOM', entType, roomId, 'berhasil', `${String(room.name)} (${reason})`);
    res.json({ ok: true, entityType: entType, softDeletedAt: now });
  });

  // Update group / channel metadata, photo, rules, permissions
  app.patch('/api/chat/rooms/:roomId', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const roomId = String(req.params.roomId);
    const room = db.prepare('SELECT * FROM chat_rooms WHERE id = ? LIMIT 1').get(roomId) as Record<string, unknown> | undefined;
    if (!room) {
      res.status(404).json({ error: 'Ruang atau channel tidak ditemukan.' });
      return;
    }
    if (String(room.room_kind) === 'dm') {
      res.status(400).json({ error: 'Pengaturan grup tidak berlaku untuk obrolan pribadi.' });
      return;
    }
    const member = getActiveMember(db, roomId, user.id);
    const isMod = canUserModerateRoom(db, user, room);
    const allowEditAll = String(room.who_can_edit_info || 'admins') === 'all' && Boolean(member);
    if (!isMod && !allowEditAll) {
      res.status(403).json({ error: 'Anda tidak berwenang mengubah pengaturan ruang ini.' });
      return;
    }
    const b = req.body ?? {};
    const nextName = b.name !== undefined ? String(b.name).trim() : String(room.name);
    if (nextName.length < 3) {
      res.status(422).json({ error: 'Nama minimal 3 karakter.' });
      return;
    }
    const nextDesc = b.description !== undefined ? String(b.description) : String(room.description || '');
    const nextRules = b.rulesText !== undefined ? String(b.rulesText) : String(room.rules_text || '');
    let nextAvatarFileId = room.avatar_file_id ? String(room.avatar_file_id) : null;
    if (b.avatarFileId !== undefined) {
      if (b.avatarFileId === null || String(b.avatarFileId).trim() === '') {
        nextAvatarFileId = null;
      } else {
        const candId = String(b.avatarFileId).trim();
        const fExists = db.prepare('SELECT id FROM stored_files WHERE id = ? LIMIT 1').get(candId);
        if (!fExists) {
          res.status(404).json({ error: 'Berkas foto grup/channel tidak ditemukan.' });
          return;
        }
        nextAvatarFileId = candId;
      }
    }
    const nextWhoPost = isMod && b.whoCanPost !== undefined
      ? (b.whoCanPost === 'admins' ? 'admins' : 'all')
      : String(room.who_can_post || 'all');
    const nextReadOnly = String(room.room_kind) === 'channel' || nextWhoPost === 'admins' ? 1 : 0;
    const nextWhoEdit = isMod && b.whoCanEditInfo !== undefined
      ? (b.whoCanEditInfo === 'all' ? 'all' : 'admins')
      : String(room.who_can_edit_info || 'admins');
    const nextWhoInvite = isMod && b.whoCanInvite !== undefined
      ? (b.whoCanInvite === 'all' ? 'all' : 'admins')
      : String(room.who_can_invite || 'admins');
    const nextApproval = isMod && b.joinApprovalRequired !== undefined ? (b.joinApprovalRequired ? 1 : 0) : Number(room.join_approval_required ?? 0);
    const nextPrivate = isMod && b.isPrivate !== undefined ? (b.isPrivate ? 1 : 0) : Number(room.is_private ?? 0);
    const nextCommunityId =
      isMod && b.communityId !== undefined ? (b.communityId ? String(b.communityId) : null) : (room.community_id ? String(room.community_id) : null);
    const nextDisappearing =
      isMod && b.disappearingTtlHours !== undefined
        ? (b.disappearingTtlHours === null || Number(b.disappearingTtlHours) <= 0 ? null : Number(b.disappearingTtlHours))
        : (room.disappearing_ttl_hours != null ? Number(room.disappearing_ttl_hours) : null);
    const now = new Date().toISOString();

    db.prepare(
      `UPDATE chat_rooms
       SET name = ?, description = ?, avatar_file_id = ?, rules_text = ?, who_can_post = ?, is_read_only_for_members = ?,
           who_can_edit_info = ?, who_can_invite = ?, join_approval_required = ?, is_private = ?,
           community_id = ?, disappearing_ttl_hours = ?, updated_at = ?
       WHERE id = ?`
    ).run(
      nextName,
      nextDesc,
      nextAvatarFileId,
      nextRules,
      nextWhoPost,
      nextReadOnly,
      nextWhoEdit,
      nextWhoInvite,
      nextApproval,
      nextPrivate,
      nextCommunityId,
      nextDisappearing,
      now,
      roomId
    );

    logRoomAudit(db, roomId, user, 'UPDATE_ROOM_SETTINGS', `Memperbarui info & izin ruang ${nextName}`);
    if (nextName !== String(room.name) || b.avatarFileId !== undefined) {
      const notes: string[] = [];
      if (nextName !== String(room.name)) notes.push(`mengubah nama ruang menjadi "${nextName}"`);
      if (b.avatarFileId !== undefined) notes.push(nextAvatarFileId ? 'memperbarui foto ruang' : 'menghapus foto ruang');
      insertRoomSystemMessage(db, roomId, user, `${user.fullName} ${notes.join(' dan ')}.`);
    }
    emitChatEventToRoom(db, roomId, 'room_update', { roomId });
    const updated = db.prepare('SELECT * FROM chat_rooms WHERE id = ?').get(roomId) as Record<string, unknown>;
    res.json({ ok: true, room: hydrateRoomSummary(db, user, updated) });
  });

  // Per-conversation privacy, notification & ephemeral retention settings
  app.get('/api/chat/rooms/:roomId/preferences', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const roomId = String(req.params.roomId);
    const room = db.prepare('SELECT * FROM chat_rooms WHERE id = ? LIMIT 1').get(roomId) as Record<string, unknown> | undefined;
    if (!room || !canUserAccessRoom(db, user, room)) {
      res.status(403).json({ error: 'Akses ruang obrolan ditolak.' });
      return;
    }
    const member = db.prepare('SELECT * FROM chat_room_members WHERE room_id = ? AND user_id = ?').get(roomId, user.id) as
      | Record<string, unknown>
      | undefined;
    res.json({
      preferences: {
        notificationMode: member?.notification_mode ? String(member.notification_mode) : Number(member?.is_muted ?? 0) === 1 ? 'muted' : 'all',
        hidePreview: Number(member?.hide_preview ?? 0) === 1,
        readReceiptOverride: member?.read_receipt_override ? String(member.read_receipt_override) : 'inherit',
        disappearingTtlHours: room.disappearing_ttl_hours != null ? Number(room.disappearing_ttl_hours) : null,
      },
      canManageDisappearing: String(room.room_kind) === 'dm' ? Boolean(member) : canUserModerateRoom(db, user, room),
    });
  });

  app.patch('/api/chat/rooms/:roomId/preferences', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const roomId = String(req.params.roomId);
    const room = db.prepare('SELECT * FROM chat_rooms WHERE id = ? LIMIT 1').get(roomId) as Record<string, unknown> | undefined;
    if (!room || !canUserAccessRoom(db, user, room)) {
      res.status(403).json({ error: 'Akses ruang obrolan ditolak.' });
      return;
    }
    const b = req.body ?? {};
    const curMember = db.prepare('SELECT * FROM chat_room_members WHERE room_id = ? AND user_id = ?').get(roomId, user.id) as
      | Record<string, unknown>
      | undefined;
    const notifMode = ['all', 'mentions_only', 'muted'].includes(String(b.notificationMode))
      ? String(b.notificationMode)
      : curMember?.notification_mode
      ? String(curMember.notification_mode)
      : 'all';
    const isMuted = notifMode === 'muted' ? 1 : 0;
    const hidePreview = typeof b.hidePreview === 'boolean' ? (b.hidePreview ? 1 : 0) : Number(curMember?.hide_preview ?? 0);
    const receiptOverride = ['inherit', 'always_on', 'always_off'].includes(String(b.readReceiptOverride))
      ? String(b.readReceiptOverride)
      : curMember?.read_receipt_override
      ? String(curMember.read_receipt_override)
      : 'inherit';
    const now = new Date().toISOString();

    db.prepare(
      `INSERT INTO chat_room_members (id, room_id, user_id, member_role, is_muted, notification_mode, hide_preview, read_receipt_override, joined_at)
       VALUES (?, ?, ?, 'anggota', ?, ?, ?, ?, ?)
       ON CONFLICT(room_id, user_id) DO UPDATE SET
         is_muted = excluded.is_muted,
         notification_mode = excluded.notification_mode,
         hide_preview = excluded.hide_preview,
         read_receipt_override = excluded.read_receipt_override`
    ).run(crypto.randomUUID(), roomId, user.id, isMuted, notifMode, hidePreview, receiptOverride, now);

    const canManageDisappearing = String(room.room_kind) === 'dm' ? Boolean(curMember) : canUserModerateRoom(db, user, room);
    if (canManageDisappearing && b.disappearingTtlHours !== undefined) {
      const ttl = b.disappearingTtlHours === null || b.disappearingTtlHours === '' || Number(b.disappearingTtlHours) <= 0
        ? null
        : Math.min(720, Math.max(1, Math.round(Number(b.disappearingTtlHours))));
      db.prepare('UPDATE chat_rooms SET disappearing_ttl_hours = ?, updated_at = ? WHERE id = ?').run(ttl, now, roomId);
      logRoomAudit(
        db,
        roomId,
        user,
        'UPDATE_DISAPPEARING_POLICY',
        ttl ? `Pesan sementara disetel ${ttl} jam (pesan terlapor/bukti tetap dilindungi)` : 'Pesan sementara dinonaktifkan'
      );
      emitChatEventToRoom(db, roomId, 'room_update', { roomId });
    }

    const updatedRoom = db.prepare('SELECT * FROM chat_rooms WHERE id = ?').get(roomId) as Record<string, unknown>;
    res.json({
      ok: true,
      preferences: {
        notificationMode: notifMode,
        hidePreview: Boolean(hidePreview),
        readReceiptOverride: receiptOverride,
        disappearingTtlHours: updatedRoom.disappearing_ttl_hours != null ? Number(updatedRoom.disappearing_ttl_hours) : null,
      },
    });
  });

  // Per-user room pin / archive / mute / unread toggles
  app.post('/api/chat/rooms/:roomId/pin-room', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const roomId = String(req.params.roomId);
    const room = db.prepare('SELECT * FROM chat_rooms WHERE id = ?').get(roomId) as Record<string, unknown> | undefined;
    if (!room || !canUserAccessRoom(db, user, room)) {
      res.status(403).json({ error: 'Akses ruang ditolak.' });
      return;
    }
    const cur = db.prepare('SELECT is_pinned_by_user FROM chat_room_members WHERE room_id = ? AND user_id = ?').get(roomId, user.id) as { is_pinned_by_user?: number } | undefined;
    const nextVal = Number(cur?.is_pinned_by_user ?? 0) === 1 ? 0 : 1;
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO chat_room_members (id, room_id, user_id, member_role, is_pinned_by_user, joined_at)
       VALUES (?, ?, ?, 'anggota', ?, ?)
       ON CONFLICT(room_id, user_id) DO UPDATE SET is_pinned_by_user = excluded.is_pinned_by_user`
    ).run(crypto.randomUUID(), roomId, user.id, nextVal, now);
    res.json({ ok: true, isPinnedByUser: Boolean(nextVal) });
  });

  app.post('/api/chat/rooms/:roomId/archive-room', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const roomId = String(req.params.roomId);
    const room = db.prepare('SELECT * FROM chat_rooms WHERE id = ?').get(roomId) as Record<string, unknown> | undefined;
    if (!room || !canUserAccessRoom(db, user, room)) {
      res.status(403).json({ error: 'Akses ruang ditolak.' });
      return;
    }
    const cur = db.prepare('SELECT is_archived_by_user FROM chat_room_members WHERE room_id = ? AND user_id = ?').get(roomId, user.id) as { is_archived_by_user?: number } | undefined;
    const nextVal = Number(cur?.is_archived_by_user ?? 0) === 1 ? 0 : 1;
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO chat_room_members (id, room_id, user_id, member_role, is_archived_by_user, joined_at)
       VALUES (?, ?, ?, 'anggota', ?, ?)
       ON CONFLICT(room_id, user_id) DO UPDATE SET is_archived_by_user = excluded.is_archived_by_user`
    ).run(crypto.randomUUID(), roomId, user.id, nextVal, now);
    res.json({ ok: true, isArchivedByUser: Boolean(nextVal) });
  });

  app.post('/api/chat/rooms/:roomId/mute', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const roomId = String(req.params.roomId);
    const room = db.prepare('SELECT * FROM chat_rooms WHERE id = ?').get(roomId) as Record<string, unknown> | undefined;
    if (!room || !canUserAccessRoom(db, user, room)) {
      res.status(403).json({ error: 'Akses ruang ditolak.' });
      return;
    }
    const cur = db.prepare('SELECT is_muted FROM chat_room_members WHERE room_id = ? AND user_id = ?').get(roomId, user.id) as { is_muted?: number } | undefined;
    const nextVal = Number(cur?.is_muted ?? 0) === 1 ? 0 : 1;
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO chat_room_members (id, room_id, user_id, member_role, is_muted, joined_at)
       VALUES (?, ?, ?, 'anggota', ?, ?)
       ON CONFLICT(room_id, user_id) DO UPDATE SET is_muted = excluded.is_muted`
    ).run(crypto.randomUUID(), roomId, user.id, nextVal, now);
    res.json({ ok: true, isMuted: Boolean(nextVal) });
  });

  app.post('/api/chat/rooms/:roomId/unread', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const roomId = String(req.params.roomId);
    const room = db.prepare('SELECT * FROM chat_rooms WHERE id = ?').get(roomId) as Record<string, unknown> | undefined;
    if (!room || !canUserAccessRoom(db, user, room)) {
      res.status(403).json({ error: 'Akses ruang ditolak.' });
      return;
    }
    const nextVal = (req.body ?? {}).unread === false ? 0 : 1;
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO chat_room_members (id, room_id, user_id, member_role, marked_unread, joined_at)
       VALUES (?, ?, ?, 'anggota', ?, ?)
       ON CONFLICT(room_id, user_id) DO UPDATE SET marked_unread = excluded.marked_unread`
    ).run(crypto.randomUUID(), roomId, user.id, nextVal, now);
    res.json({ ok: true, markedUnread: Boolean(nextVal) });
  });

  // Real-time typing indicator
  app.post('/api/chat/rooms/:roomId/typing', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const roomId = String(req.params.roomId);
    const room = db.prepare('SELECT * FROM chat_rooms WHERE id = ? LIMIT 1').get(roomId) as Record<string, unknown> | undefined;
    if (!room || !canUserPostInRoom(db, user, room)) {
      res.status(403).json({ error: 'Akses ruang ditolak.' });
      return;
    }
    const isTyping = Boolean((req.body ?? {}).isTyping ?? true);
    emitChatEventToRoom(db, roomId, 'typing', {
      roomId,
      userId: user.id,
      fullName: user.fullName,
      isTyping,
      at: new Date().toISOString(),
    });
    res.json({ ok: true });
  });

  // Group member management (add, promote/demote, kick/leave, transfer owner)
  app.post('/api/chat/rooms/:roomId/members', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const roomId = String(req.params.roomId);
    const room = db.prepare('SELECT * FROM chat_rooms WHERE id = ? LIMIT 1').get(roomId) as Record<string, unknown> | undefined;
    if (!room || String(room.room_kind) === 'dm') {
      res.status(404).json({ error: 'Grup atau channel tidak ditemukan.' });
      return;
    }
    const isMod = canUserModerateRoom(db, user, room);
    const member = getActiveMember(db, roomId, user.id);
    if (!isMod && !(String(room.who_can_invite || 'admins') === 'all' && member)) {
      res.status(403).json({ error: 'Hanya admin grup yang dapat menambahkan anggota baru.' });
      return;
    }
    const userIds: string[] = Array.isArray((req.body ?? {}).userIds)
      ? (req.body.userIds as unknown[]).map(String).filter(Boolean)
      : (req.body ?? {}).userId
      ? [String(req.body.userId)]
      : [];
    if (userIds.length === 0) {
      res.status(422).json({ error: 'Pilih minimal satu pengguna untuk ditambahkan.' });
      return;
    }
    const role = (req.body ?? {}).memberRole === 'moderator' && isMod ? 'moderator' : 'anggota';
    const now = new Date().toISOString();
    let added = 0;
    const addedNames: string[] = [];
    const addedUserIds: string[] = [];
    const stmt = db.prepare(
      `INSERT INTO chat_room_members (id, room_id, user_id, member_role, status, kicked_at, joined_at)
       VALUES (?, ?, ?, ?, 'active', NULL, ?)
       ON CONFLICT(room_id, user_id) DO UPDATE SET status = 'active', kicked_at = NULL, member_role = excluded.member_role, joined_at = excluded.joined_at`
    );
    for (const uid of userIds.slice(0, 50)) {
      const exists = db.prepare("SELECT id, full_name FROM users WHERE id = ? AND account_status = 'aktif'").get(uid) as
        | { id: string; full_name: string }
        | undefined;
      if (exists) {
        stmt.run(crypto.randomUUID(), roomId, uid, role, now);
        added += 1;
        addedNames.push(exists.full_name);
        addedUserIds.push(exists.id);
      }
    }
    logRoomAudit(db, roomId, user, 'ADD_MEMBERS', `Menambahkan ${added} anggota`);
    if (added > 0) {
      const namesLabel = addedNames.length <= 3 ? addedNames.join(', ') : `${addedNames.slice(0, 2).join(', ')} (+${addedNames.length - 2} lainnya)`;
      insertRoomSystemMessage(db, roomId, user, `${user.fullName} menambahkan ${namesLabel} ke ruang.`);
      dispatchAutomationEvent(
        db,
        'chat.room_joined',
        roomId,
        { roomName: String(room.name), addedUserIds, actorName: user.fullName },
        `add:${roomId}:${addedUserIds.join(',')}:${now.slice(0, 16)}`
      );
    }
    emitChatEventToRoom(db, roomId, 'room_update', { roomId });
    res.json({ ok: true, added });
  });

  app.patch('/api/chat/rooms/:roomId/members/:targetUserId', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const roomId = String(req.params.roomId);
    const targetUserId = String(req.params.targetUserId);
    const room = db.prepare('SELECT * FROM chat_rooms WHERE id = ? LIMIT 1').get(roomId) as Record<string, unknown> | undefined;
    if (!room || !canUserModerateRoom(db, user, room)) {
      res.status(403).json({ error: 'Hanya admin grup yang dapat mengubah peran anggota.' });
      return;
    }
    const nextRole = ['admin', 'moderator', 'anggota'].includes(String((req.body ?? {}).memberRole))
      ? String(req.body.memberRole)
      : 'anggota';
    const targetUser = db.prepare('SELECT full_name FROM users WHERE id = ? LIMIT 1').get(targetUserId) as { full_name: string } | undefined;
    db.prepare("UPDATE chat_room_members SET member_role = ? WHERE room_id = ? AND user_id = ? AND COALESCE(status, 'active') = 'active'").run(
      nextRole,
      roomId,
      targetUserId
    );
    logRoomAudit(db, roomId, user, 'CHANGE_MEMBER_ROLE', `Peran ${targetUser?.full_name || targetUserId} -> ${nextRole}`);
    insertRoomSystemMessage(db, roomId, user, `${user.fullName} mengubah peran ${targetUser?.full_name || 'anggota'} menjadi ${nextRole}.`);
    emitChatEventToRoom(db, roomId, 'room_update', { roomId });
    res.json({ ok: true, memberRole: nextRole });
  });

  app.delete('/api/chat/rooms/:roomId/members/:targetUserId', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const roomId = String(req.params.roomId);
    const targetUserId = String(req.params.targetUserId);
    const room = db.prepare('SELECT * FROM chat_rooms WHERE id = ? LIMIT 1').get(roomId) as Record<string, unknown> | undefined;
    if (!room || String(room.room_kind) === 'dm') {
      res.status(404).json({ error: 'Grup atau channel tidak ditemukan.' });
      return;
    }
    const isSelf = targetUserId === user.id;
    const isMod = canUserModerateRoom(db, user, room);
    if (!isSelf && !isMod) {
      res.status(403).json({ error: 'Anda tidak berwenang mengeluarkan anggota ini.' });
      return;
    }
    if (isSelf && String(room.created_by_id) === user.id) {
      const otherAdmins = db
        .prepare("SELECT COUNT(*) AS c FROM chat_room_members WHERE room_id = ? AND user_id != ? AND member_role = 'admin' AND COALESCE(status, 'active') = 'active'")
        .get(roomId, user.id) as { c: number };
      if (Number(otherAdmins.c || 0) === 0 && !ELEVATED_CHAT_MODERATORS.has(user.role)) {
        res.status(409).json({ error: 'Alihkan kepemilikan grup ke admin lain sebelum keluar dari grup.' });
        return;
      }
    }
    const now = new Date().toISOString();
    const targetUser = db.prepare('SELECT full_name FROM users WHERE id = ? LIMIT 1').get(targetUserId) as { full_name: string } | undefined;
    const targetName = targetUser?.full_name || user.fullName;
    if (isSelf) {
      db.prepare('UPDATE chat_room_members SET status = ?, kicked_at = NULL WHERE room_id = ? AND user_id = ?').run('left', roomId, targetUserId);
      logRoomAudit(db, roomId, user, 'LEAVE_ROOM', `User ${targetName}`);
      insertRoomSystemMessage(db, roomId, user, `${targetName} keluar dari ruang.`);
    } else {
      db.prepare(
        `INSERT INTO chat_room_members (id, room_id, user_id, member_role, status, kicked_at, joined_at)
         VALUES (?, ?, ?, 'anggota', 'kicked', ?, ?)
         ON CONFLICT(room_id, user_id) DO UPDATE SET status = 'kicked', kicked_at = excluded.kicked_at`
      ).run(crypto.randomUUID(), roomId, targetUserId, now, now);
      logRoomAudit(db, roomId, user, 'REMOVE_MEMBER', `User ${targetName} dikeluarkan pada ${now}`);
      insertRoomSystemMessage(db, roomId, user, `${targetName} dikeluarkan oleh ${user.fullName}.`);
    }
    emitChatEventToUsers([targetUserId], 'room_update', { roomId, kickedAt: isSelf ? null : now });
    emitChatEventToRoom(db, roomId, 'room_update', { roomId });
    res.json({ ok: true, kickedAt: isSelf ? null : now });
  });

  app.post('/api/chat/rooms/:roomId/transfer-owner', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const roomId = String(req.params.roomId);
    const targetUserId = String((req.body ?? {}).targetUserId || '').trim();
    const room = db.prepare('SELECT * FROM chat_rooms WHERE id = ? LIMIT 1').get(roomId) as Record<string, unknown> | undefined;
    if (!room || (String(room.created_by_id) !== user.id && !ELEVATED_CHAT_MODERATORS.has(user.role))) {
      res.status(403).json({ error: 'Hanya pemilik grup atau Super Admin yang dapat mengalihkan kepemilikan.' });
      return;
    }
    const target = db.prepare('SELECT id, full_name FROM users WHERE id = ? LIMIT 1').get(targetUserId) as { id: string; full_name: string } | undefined;
    if (!target) {
      res.status(404).json({ error: 'Pengguna penerima kepemilikan tidak ditemukan.' });
      return;
    }
    const now = new Date().toISOString();
    db.prepare('UPDATE chat_rooms SET created_by_id = ?, created_by_name = ?, updated_at = ? WHERE id = ?').run(
      target.id,
      target.full_name,
      now,
      roomId
    );
    db.prepare(
      `INSERT INTO chat_room_members (id, room_id, user_id, member_role, status, kicked_at, joined_at)
       VALUES (?, ?, ?, 'admin', 'active', NULL, ?)
       ON CONFLICT(room_id, user_id) DO UPDATE SET member_role = 'admin', status = 'active', kicked_at = NULL`
    ).run(crypto.randomUUID(), roomId, target.id, now);
    logRoomAudit(db, roomId, user, 'TRANSFER_OWNER', `Kepemilikan dialihkan ke ${target.full_name}`);
    insertRoomSystemMessage(db, roomId, user, `Kepemilikan ruang dialihkan kepada ${target.full_name}.`);
    emitChatEventToRoom(db, roomId, 'room_update', { roomId });
    res.json({ ok: true });
  });

  // Group Invite Links (hashed token, revocable, expiry, usage limit, non-PII preview, join approval queue)
  app.get('/api/chat/rooms/:roomId/invites', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const roomId = String(req.params.roomId);
    const room = db.prepare('SELECT * FROM chat_rooms WHERE id = ? LIMIT 1').get(roomId) as Record<string, unknown> | undefined;
    if (!room || !canUserModerateRoom(db, user, room)) {
      res.status(403).json({ error: 'Hanya admin grup/channel yang dapat melihat daftar tautan undangan.' });
      return;
    }
    const rows = db
      .prepare('SELECT id, room_id, token_preview, created_by_name, expires_at, max_uses, use_count, require_approval, revoked_at, created_at FROM chat_group_invites WHERE room_id = ? ORDER BY created_at DESC LIMIT 20')
      .all(roomId);
    res.json({ invites: rows });
  });

  app.post('/api/chat/rooms/:roomId/invites', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const roomId = String(req.params.roomId);
    const room = db.prepare('SELECT * FROM chat_rooms WHERE id = ? LIMIT 1').get(roomId) as Record<string, unknown> | undefined;
    if (!room || String(room.room_kind) === 'dm') {
      res.status(404).json({ error: 'Grup atau channel tidak ditemukan.' });
      return;
    }
    if (!canUserModerateRoom(db, user, room)) {
      res.status(403).json({ error: 'Hanya admin grup/channel yang dapat membuat tautan undangan.' });
      return;
    }
    const b = req.body ?? {};
    const expiresInHours = Number(b.expiresInHours || 0);
    const expiresAt = expiresInHours > 0 ? new Date(Date.now() + expiresInHours * 3600_000).toISOString() : null;
    const maxUses = Number(b.maxUses || 0) > 0 ? Math.min(1000, Number(b.maxUses)) : null;
    const requireApproval = b.requireApproval !== undefined ? (b.requireApproval ? 1 : 0) : Number(room.join_approval_required ?? 0);

    const rawToken = crypto.randomBytes(20).toString('base64url');
    const tokenHash = sha256(rawToken);
    const inviteId = crypto.randomUUID();
    const now = new Date().toISOString();

    db.prepare(
      `INSERT INTO chat_group_invites (id, room_id, token_hash, token_preview, created_by, created_by_name, expires_at, max_uses, use_count, require_approval, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`
    ).run(inviteId, roomId, tokenHash, `${rawToken.slice(0, 6)}•••`, user.id, user.fullName, expiresAt, maxUses, requireApproval, now);

    logRoomAudit(db, roomId, user, 'CREATE_INVITE_LINK', `Tautan undangan dibuat (${maxUses ? `maks ${maxUses}x` : 'tanpa batas'})`);
    res.status(201).json({
      ok: true,
      inviteId,
      token: rawToken,
      invitePath: `/gabung/${rawToken}`,
      expiresAt,
      maxUses,
      requireApproval: Boolean(requireApproval),
    });
  });

  app.delete('/api/chat/rooms/:roomId/invites/:inviteId', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const roomId = String(req.params.roomId);
    const inviteId = String(req.params.inviteId);
    const room = db.prepare('SELECT * FROM chat_rooms WHERE id = ? LIMIT 1').get(roomId) as Record<string, unknown> | undefined;
    if (!room || !canUserModerateRoom(db, user, room)) {
      res.status(403).json({ error: 'Hanya admin grup/channel yang dapat mencabut tautan undangan.' });
      return;
    }
    db.prepare('UPDATE chat_group_invites SET revoked_at = ? WHERE id = ? AND room_id = ?').run(new Date().toISOString(), inviteId, roomId);
    logRoomAudit(db, roomId, user, 'REVOKE_INVITE_LINK', `Invite ${inviteId}`);
    res.json({ ok: true });
  });

  // NON-PII Invite Preview — never reveals member names, emails, or messages before joining!
  app.get('/api/chat/invites/:token/preview', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const tokenHash = sha256(String(req.params.token || ''));
    const inv = db.prepare('SELECT * FROM chat_group_invites WHERE token_hash = ? LIMIT 1').get(tokenHash) as Record<string, unknown> | undefined;
    if (!inv || inv.revoked_at) {
      res.status(404).json({ error: 'Tautan undangan tidak valid atau telah dicabut oleh admin.' });
      return;
    }
    if (inv.expires_at && new Date(String(inv.expires_at)).getTime() < Date.now()) {
      res.status(410).json({ error: 'Tautan undangan ini telah kedaluwarsa.' });
      return;
    }
    if (inv.max_uses && Number(inv.use_count || 0) >= Number(inv.max_uses)) {
      res.status(410).json({ error: 'Batas penggunaan tautan undangan ini sudah terpenuhi.' });
      return;
    }
    const room = db.prepare('SELECT id, name, description, rules_text, room_kind, is_private, is_verified, join_approval_required, archived_at, suspended_at FROM chat_rooms WHERE id = ? LIMIT 1').get(String(inv.room_id)) as Record<string, unknown> | undefined;
    if (!room || room.archived_at || room.suspended_at) {
      res.status(404).json({ error: 'Grup atau channel tujuan sudah tidak tersedia.' });
      return;
    }
    const memberCount = Number(
      (db.prepare("SELECT COUNT(*) AS c FROM chat_room_members WHERE room_id = ? AND COALESCE(status, 'active') = 'active'").get(String(room.id)) as { c: number }).c || 0
    );
    const alreadyMember = Boolean(getActiveMember(db, String(room.id), user.id));
    const pendingReq = db
      .prepare("SELECT id, status FROM chat_join_requests WHERE room_id = ? AND user_id = ? AND status = 'menunggu' LIMIT 1")
      .get(String(room.id), user.id);

    res.json({
      valid: true,
      roomId: String(room.id),
      groupName: String(room.name),
      description: String(room.description || ''),
      rulesText: String(room.rules_text || ''),
      roomKind: String(room.room_kind || 'group'),
      isPrivate: Number(room.is_private ?? 0) === 1,
      isVerified: Number(room.is_verified ?? 0) === 1,
      memberCount,
      requireApproval: Number(inv.require_approval ?? 0) === 1 || Number(room.join_approval_required ?? 0) === 1,
      alreadyMember,
      pendingRequest: Boolean(pendingReq),
    });
  });

  app.post('/api/chat/invites/:token/join', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const tokenHash = sha256(String(req.params.token || ''));
    const inv = db.prepare('SELECT * FROM chat_group_invites WHERE token_hash = ? LIMIT 1').get(tokenHash) as Record<string, unknown> | undefined;
    if (!inv || inv.revoked_at) {
      res.status(404).json({ error: 'Tautan undangan tidak valid atau telah dicabut.' });
      return;
    }
    if (inv.expires_at && new Date(String(inv.expires_at)).getTime() < Date.now()) {
      res.status(410).json({ error: 'Tautan undangan telah kedaluwarsa.' });
      return;
    }
    if (inv.max_uses && Number(inv.use_count || 0) >= Number(inv.max_uses)) {
      res.status(410).json({ error: 'Kuota tautan undangan telah habis.' });
      return;
    }
    const room = db.prepare('SELECT * FROM chat_rooms WHERE id = ? LIMIT 1').get(String(inv.room_id)) as Record<string, unknown> | undefined;
    if (!room || room.archived_at || room.suspended_at) {
      res.status(404).json({ error: 'Ruang tujuan tidak tersedia.' });
      return;
    }
    const roomId = String(room.id);
    if (getActiveMember(db, roomId, user.id)) {
      res.json({ ok: true, status: 'already_member', roomId });
      return;
    }

    const now = new Date().toISOString();
    const needsApproval = Number(inv.require_approval ?? 0) === 1 || Number(room.join_approval_required ?? 0) === 1;
    if (needsApproval) {
      const existingReq = db
        .prepare("SELECT id FROM chat_join_requests WHERE room_id = ? AND user_id = ? AND status = 'menunggu' LIMIT 1")
        .get(roomId, user.id);
      if (!existingReq) {
        db.prepare(
          `INSERT INTO chat_join_requests (id, room_id, invite_id, user_id, user_name, note, status, created_at)
           VALUES (?, ?, ?, ?, ?, ?, 'menunggu', ?)`
        ).run(crypto.randomUUID(), roomId, String(inv.id), user.id, user.fullName, String((req.body ?? {}).note || ''), now);
        db.prepare('UPDATE chat_group_invites SET use_count = use_count + 1 WHERE id = ?').run(String(inv.id));
        emitChatEventToRoom(db, roomId, 'room_update', { roomId });
      }
      res.json({ ok: true, status: 'pending_approval', roomId });
      return;
    }

    db.prepare(
      `INSERT INTO chat_room_members (id, room_id, user_id, member_role, status, kicked_at, joined_at, last_read_at)
       VALUES (?, ?, ?, 'anggota', 'active', NULL, ?, ?)
       ON CONFLICT(room_id, user_id) DO UPDATE SET status = 'active', kicked_at = NULL, joined_at = excluded.joined_at`
    ).run(crypto.randomUUID(), roomId, user.id, now, now);
    db.prepare('UPDATE chat_group_invites SET use_count = use_count + 1 WHERE id = ?').run(String(inv.id));
    if (String(room.room_kind) === 'channel') {
      db.prepare('UPDATE chat_rooms SET follower_count = follower_count + 1 WHERE id = ?').run(roomId);
    }
    logRoomAudit(db, roomId, user, 'JOIN_VIA_INVITE', 'Bergabung melalui tautan undangan');
    insertRoomSystemMessage(db, roomId, user, `${user.fullName} bergabung melalui tautan undangan.`);
    dispatchAutomationEvent(
      db,
      'chat.room_joined',
      roomId,
      { roomName: String(room.name), addedUserIds: [user.id], actorName: user.fullName },
      `invite:${roomId}:${user.id}:${now.slice(0, 16)}`
    );
    emitChatEventToRoom(db, roomId, 'room_update', { roomId });
    res.json({ ok: true, status: 'joined', roomId });
  });

  app.get('/api/chat/rooms/:roomId/join-requests', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const roomId = String(req.params.roomId);
    const room = db.prepare('SELECT * FROM chat_rooms WHERE id = ? LIMIT 1').get(roomId) as Record<string, unknown> | undefined;
    if (!room || !canUserModerateRoom(db, user, room)) {
      res.status(403).json({ error: 'Hanya admin grup/channel yang dapat meninjau permintaan bergabung.' });
      return;
    }
    const requests = db
      .prepare("SELECT * FROM chat_join_requests WHERE room_id = ? AND status = 'menunggu' ORDER BY created_at ASC LIMIT 50")
      .all(roomId);
    res.json({ requests });
  });

  app.post('/api/chat/rooms/:roomId/join-requests/:reqId/decide', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const roomId = String(req.params.roomId);
    const reqId = String(req.params.reqId);
    const room = db.prepare('SELECT * FROM chat_rooms WHERE id = ? LIMIT 1').get(roomId) as Record<string, unknown> | undefined;
    if (!room || !canUserModerateRoom(db, user, room)) {
      res.status(403).json({ error: 'Hanya admin yang dapat memutuskan permintaan bergabung.' });
      return;
    }
    const jr = db.prepare("SELECT * FROM chat_join_requests WHERE id = ? AND room_id = ? AND status = 'menunggu' LIMIT 1").get(reqId, roomId) as Record<string, unknown> | undefined;
    if (!jr) {
      res.status(404).json({ error: 'Permintaan bergabung tidak ditemukan atau sudah diproses.' });
      return;
    }
    const approve = (req.body ?? {}).decision === 'approve';
    const now = new Date().toISOString();
    db.prepare('UPDATE chat_join_requests SET status = ?, reviewed_by = ?, reviewed_at = ? WHERE id = ?').run(
      approve ? 'disetujui' : 'ditolak',
      user.fullName,
      now,
      reqId
    );
    if (approve) {
      db.prepare(
        `INSERT INTO chat_room_members (id, room_id, user_id, member_role, status, kicked_at, last_read_at, joined_at)
         VALUES (?, ?, ?, 'anggota', 'active', NULL, ?, ?)
         ON CONFLICT(room_id, user_id) DO UPDATE SET status = 'active', kicked_at = NULL, joined_at = excluded.joined_at`
      ).run(crypto.randomUUID(), roomId, String(jr.user_id), now, now);
      insertRoomSystemMessage(db, roomId, user, `${String(jr.user_name)} bergabung setelah disetujui oleh ${user.fullName}.`);
      dispatchAutomationEvent(
        db,
        'chat.room_joined',
        roomId,
        { roomName: String(room.name), addedUserIds: [String(jr.user_id)], actorName: user.fullName },
        `approve:${reqId}`
      );
    }
    createNotificationIdempotent(db, {
      userId: String(jr.user_id),
      title: approve ? `Permintaan Bergabung Disetujui: ${String(room.name)}` : `Permintaan Bergabung Ditolak: ${String(room.name)}`,
      message: approve ? 'Anda kini dapat membuka ruang komunikasi ini.' : 'Admin ruang belum menyetujui permintaan bergabung Anda.',
      category: 'sistem',
      targetPath: '/obrolan',
      eventKey: `chat-join-decide:${reqId}`,
    });
    logRoomAudit(db, roomId, user, approve ? 'APPROVE_JOIN_REQUEST' : 'REJECT_JOIN_REQUEST', String(jr.user_name));
    emitChatEventToUsers([String(jr.user_id)], 'room_update', { roomId });
    emitChatEventToRoom(db, roomId, 'room_update', { roomId });
    res.json({ ok: true, status: approve ? 'disetujui' : 'ditolak' });
  });

  // Channels discovery, slug lookup, follow/unfollow, share, Super Admin verify
  app.get('/api/chat/channels/discover', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const rows = db
      .prepare("SELECT * FROM chat_rooms WHERE room_kind = 'channel' AND soft_deleted_at IS NULL AND archived_at IS NULL AND suspended_at IS NULL ORDER BY is_verified DESC, follower_count DESC, updated_at DESC")
      .all() as Record<string, unknown>[];
    const visible = rows.filter((r) => Number(r.is_private ?? 0) === 0 || canUserAccessRoom(db, user, r));
    res.json({ channels: visible.map((r) => hydrateRoomSummary(db, user, r)) });
  });

  app.get('/api/chat/channels/by-slug/:slug', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const slug = String(req.params.slug || '');
    const room = db.prepare("SELECT * FROM chat_rooms WHERE slug = ? AND room_kind = 'channel' LIMIT 1").get(slug) as Record<string, unknown> | undefined;
    if (!room) {
      res.status(404).json({ error: 'Channel tidak ditemukan.' });
      return;
    }
    if (!canUserAccessRoom(db, user, room)) {
      res.status(403).json({ error: 'Channel ini bersifat privat. Diperlukan tautan undangan atau izin pengelola.' });
      return;
    }
    res.json({ channel: hydrateRoomSummary(db, user, room) });
  });

  app.post('/api/chat/channels/:roomId/follow', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const roomId = String(req.params.roomId);
    const room = db.prepare("SELECT * FROM chat_rooms WHERE id = ? AND room_kind = 'channel' LIMIT 1").get(roomId) as Record<string, unknown> | undefined;
    if (!room || room.archived_at || room.suspended_at) {
      res.status(404).json({ error: 'Channel tidak ditemukan.' });
      return;
    }
    if (Number(room.is_private ?? 0) === 1 && !canUserAccessRoom(db, user, room)) {
      res.status(403).json({ error: 'Channel privat hanya dapat diikuti melalui tautan undangan.' });
      return;
    }
    const existing = getActiveMember(db, roomId, user.id);
    if (!existing) {
      const now = new Date().toISOString();
      db.prepare(
        `INSERT INTO chat_room_members (id, room_id, user_id, member_role, status, last_read_at, joined_at)
         VALUES (?, ?, ?, 'anggota', 'active', ?, ?)
         ON CONFLICT(room_id, user_id) DO UPDATE SET status = 'active'`
      ).run(crypto.randomUUID(), roomId, user.id, now, now);
      db.prepare('UPDATE chat_rooms SET follower_count = follower_count + 1 WHERE id = ?').run(roomId);
    }
    res.json({ ok: true, following: true });
  });

  app.delete('/api/chat/channels/:roomId/follow', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const roomId = String(req.params.roomId);
    const existing = getActiveMember(db, roomId, user.id);
    if (existing) {
      db.prepare("UPDATE chat_room_members SET status = 'left' WHERE room_id = ? AND user_id = ?").run(roomId, user.id);
      db.prepare('UPDATE chat_rooms SET follower_count = MAX(0, follower_count - 1) WHERE id = ?').run(roomId);
    }
    res.json({ ok: true, following: false });
  });

  // Share channel or channel update to DM or Group with strict private-channel protection
  app.post('/api/chat/channels/:roomId/share', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const sourceRoomId = String(req.params.roomId);
    const b = req.body ?? {};
    const targetRoomId = String(b.targetRoomId || '').trim();
    const sourceMsgId = b.messageId ? String(b.messageId) : null;
    const note = String(b.note || '').trim();

    const sourceRoom = db.prepare("SELECT * FROM chat_rooms WHERE id = ? AND room_kind = 'channel' LIMIT 1").get(sourceRoomId) as Record<string, unknown> | undefined;
    if (!sourceRoom) {
      res.status(404).json({ error: 'Channel sumber tidak ditemukan.' });
      return;
    }
    if (!canUserAccessRoom(db, user, sourceRoom)) {
      res.status(403).json({ error: 'Anda tidak memiliki akses untuk membagikan channel privat ini.' });
      return;
    }
    const targetRoom = db.prepare('SELECT * FROM chat_rooms WHERE id = ? LIMIT 1').get(targetRoomId) as Record<string, unknown> | undefined;
    if (!targetRoom || !canUserPostInRoom(db, user, targetRoom)) {
      res.status(403).json({ error: 'Anda tidak dapat mengirim ke ruang tujuan tersebut.' });
      return;
    }
    // Enforce zero leakage of private channel updates into non-private public groups
    if (Number(sourceRoom.is_private ?? 0) === 1 && Number(targetRoom.is_private ?? 0) === 0) {
      res.status(403).json({ error: 'Konten atau profil channel privat tidak dapat dibagikan ke ruang publik terbuka.' });
      return;
    }

    let previewBody = `Channel: ${String(sourceRoom.name)} (/saluran/${String(sourceRoom.slug)})`;
    let sharedType = 'channel';
    let sharedId = sourceRoomId;
    if (sourceMsgId) {
      const msg = db.prepare("SELECT id, body FROM chat_messages WHERE id = ? AND room_id = ? AND deleted_at IS NULL AND publish_status = 'published'").get(sourceMsgId, sourceRoomId) as { id: string; body: string } | undefined;
      if (!msg) {
        res.status(404).json({ error: 'Pembaruan channel yang dibagikan tidak ditemukan.' });
        return;
      }
      sharedType = 'channel_update';
      sharedId = msg.id;
      previewBody = `${note ? `${note}\n\n` : ''}[Dibagikan dari Channel ${String(sourceRoom.name)}]\n${msg.body.slice(0, 320)}`;
    } else if (note) {
      previewBody = `${note}\n\n${previewBody}`;
    }

    const now = new Date().toISOString();
    const newMsgId = crypto.randomUUID();
    db.prepare(
      `INSERT INTO chat_messages
       (id, room_id, sender_user_id, sender_name, sender_role, message_type, body, shared_entity_type, shared_entity_id, publish_status, created_at)
       VALUES (?, ?, ?, ?, ?, 'shared_channel', ?, ?, ?, 'published', ?)`
    ).run(newMsgId, targetRoomId, user.id, user.fullName, user.role, previewBody, sharedType, sharedId, now);
    db.prepare('UPDATE chat_rooms SET updated_at = ? WHERE id = ?').run(now, targetRoomId);
    emitChatEventToRoom(db, targetRoomId, 'message', { roomId: targetRoomId, messageId: newMsgId });
    res.status(201).json({ ok: true, id: newMsgId });
  });

  // Super Admin ONLY: Official Verified Channel toggle
  app.post('/api/chat/admin/channels/:roomId/verify', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    if (user.role !== 'super_admin') {
      res.status(403).json({ error: 'Hanya Super Admin yang berwenang menetapkan atau mencabut lencana Verifikasi Resmi Channel.' });
      return;
    }
    const roomId = String(req.params.roomId);
    const room = db.prepare("SELECT * FROM chat_rooms WHERE id = ? AND room_kind = 'channel' LIMIT 1").get(roomId) as Record<string, unknown> | undefined;
    if (!room) {
      res.status(404).json({ error: 'Channel tidak ditemukan.' });
      return;
    }
    const b = req.body ?? {};
    const verified = b.verified !== undefined ? Boolean(b.verified) : Number(room.is_verified ?? 0) === 0;
    const note = String(b.note || '');
    const now = new Date().toISOString();
    db.prepare(
      `UPDATE chat_rooms SET is_verified = ?, verified_by = ?, verified_at = ?, verification_note = ?, updated_at = ? WHERE id = ?`
    ).run(verified ? 1 : 0, verified ? user.fullName : null, verified ? now : null, note, now, roomId);

    logRoomAudit(db, roomId, user, verified ? 'VERIFY_CHANNEL' : 'UNVERIFY_CHANNEL', note || (verified ? 'Channel resmi terverifikasi' : 'Verifikasi dicabut'));
    writeAuditLog(db, user, verified ? 'VERIFY_CHANNEL' : 'UNVERIFY_CHANNEL', 'chat_channel', roomId, 'berhasil', note);
    emitChatEventToRoom(db, roomId, 'room_update', { roomId });
    res.json({ ok: true, isVerified: verified });
  });

  // Super Admin / Comms Governance Overview (strictly hides private DM conversations & bodies)
  app.get('/api/chat/admin/overview', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    if (!ELEVATED_CHAT_MODERATORS.has(user.role)) {
      res.status(403).json({ error: 'Hanya admin komunikasi yang berwenang membuka pusat tata kelola komunikasi.' });
      return;
    }
    const rooms = db
      .prepare("SELECT * FROM chat_rooms WHERE room_kind != 'dm' AND soft_deleted_at IS NULL ORDER BY updated_at DESC LIMIT 200")
      .all() as Record<string, unknown>[];
    const groups = rooms.filter((r) => String(r.room_kind || 'group') !== 'channel');
    const channels = rooms.filter((r) => String(r.room_kind) === 'channel');
    const communities = db.prepare('SELECT * FROM chat_communities ORDER BY created_at DESC LIMIT 50').all();
    const openReports = Number((db.prepare("SELECT COUNT(*) AS c FROM chat_reports WHERE status = 'menunggu'").get() as { c: number }).c || 0);
    const totalDmRooms = Number((db.prepare("SELECT COUNT(*) AS c FROM chat_rooms WHERE room_kind = 'dm'").get() as { c: number }).c || 0);

    res.json({
      stats: {
        totalGroups: groups.length,
        totalChannels: channels.length,
        verifiedChannels: channels.filter((c) => Number(c.is_verified ?? 0) === 1).length,
        totalCommunities: communities.length,
        openReports,
        activeDmCountAggregateOnly: totalDmRooms,
      },
      channels: channels.map((c) => hydrateRoomSummary(db, user, c)),
      groups: groups.map((g) => hydrateRoomSummary(db, user, g)),
      communities,
    });
  });

  app.post('/api/chat/admin/rooms/:roomId/moderate', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    if (!ELEVATED_CHAT_MODERATORS.has(user.role)) {
      res.status(403).json({ error: 'Hanya admin yang dapat menindak status grup atau channel.' });
      return;
    }
    const roomId = String(req.params.roomId);
    const room = db.prepare('SELECT * FROM chat_rooms WHERE id = ? LIMIT 1').get(roomId) as Record<string, unknown> | undefined;
    if (!room || String(room.room_kind) === 'dm') {
      res.status(404).json({ error: 'Grup atau channel tidak ditemukan.' });
      return;
    }
    const b = req.body ?? {};
    const action = String(b.action || '');
    const reason = String(b.reason || 'Tindakan tata kelola komunikasi admin');
    const now = new Date().toISOString();
    if (action === 'suspend') {
      db.prepare('UPDATE chat_rooms SET suspended_at = ?, suspended_reason = ?, updated_at = ? WHERE id = ?').run(now, reason, now, roomId);
    } else if (action === 'unsuspend') {
      db.prepare("UPDATE chat_rooms SET suspended_at = NULL, suspended_reason = '', updated_at = ? WHERE id = ?").run(now, roomId);
    } else if (action === 'archive') {
      db.prepare('UPDATE chat_rooms SET archived_at = ?, updated_at = ? WHERE id = ?').run(now, now, roomId);
    } else if (action === 'restore') {
      db.prepare('UPDATE chat_rooms SET archived_at = NULL, updated_at = ? WHERE id = ?').run(now, roomId);
    } else {
      res.status(422).json({ error: 'Aksi moderasi tidak dikenali.' });
      return;
    }
    logRoomAudit(db, roomId, user, `ADMIN_${action.toUpperCase()}`, reason);
    writeAuditLog(db, user, `CHAT_${action.toUpperCase()}`, 'chat_room', roomId, 'berhasil', reason);
    emitChatEventToRoom(db, roomId, 'room_update', { roomId });
    res.json({ ok: true });
  });

  // Communities CRUD & linking
  app.get('/api/chat/communities', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const comms = db.prepare('SELECT * FROM chat_communities WHERE archived_at IS NULL ORDER BY created_at DESC').all() as Record<string, unknown>[];
    const allRooms = db.prepare('SELECT * FROM chat_rooms WHERE community_id IS NOT NULL AND soft_deleted_at IS NULL AND archived_at IS NULL').all() as Record<string, unknown>[];
    res.json({
      communities: comms.map((c) => {
        const sub = allRooms
          .filter((r) => String(r.community_id) === String(c.id) && canUserAccessRoom(db, user, r))
          .map((r) => hydrateRoomSummary(db, user, r));
        return {
          id: String(c.id),
          slug: String(c.slug),
          name: String(c.name),
          description: String(c.description || ''),
          announcementRoomId: c.announcement_room_id ? String(c.announcement_room_id) : null,
          rooms: sub,
        };
      }),
    });
  });

  app.post('/api/chat/communities', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    if (!['super_admin', 'wakil_super_admin', 'sekretariat_nasional', 'pengurus_nasional', 'koordinator_wilayah'].includes(user.role)) {
      res.status(403).json({ error: 'Anda tidak berwenang membuat komunitas baru.' });
      return;
    }
    const b = req.body ?? {};
    const name = String(b.name || '').trim();
    if (name.length < 3) {
      res.status(422).json({ error: 'Nama komunitas minimal 3 karakter.' });
      return;
    }
    const id = `comm-${crypto.randomUUID().slice(0, 10)}`;
    const slug = `${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 48)}-${id.slice(-4)}`;
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO chat_communities (id, slug, name, description, announcement_room_id, created_by_id, created_by_name, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(id, slug, name, String(b.description || ''), b.announcementRoomId ? String(b.announcementRoomId) : null, user.id, user.fullName, now, now);

    if (Array.isArray(b.roomIds)) {
      const upd = db.prepare("UPDATE chat_rooms SET community_id = ? WHERE id = ? AND room_kind != 'dm'");
      for (const rid of b.roomIds) upd.run(id, String(rid));
    }
    res.status(201).json({ ok: true, id, slug });
  });

  // Get room messages (with reply preview, reactions, pins, poll results, starred flags, delivered/read receipt, cursor pagination)
  app.get('/api/chat/rooms/:roomId/messages', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const roomId = String(req.params.roomId);
    const room = db.prepare('SELECT * FROM chat_rooms WHERE id = ? LIMIT 1').get(roomId) as Record<string, unknown> | undefined;
    if (!room) {
      res.status(404).json({ error: 'Ruang obrolan tidak ditemukan.' });
      return;
    }
    if (!canUserAccessRoom(db, user, room)) {
      res.status(403).json({ error: 'Anda tidak memiliki akses ke ruang obrolan ini.' });
      return;
    }

    const myRawMember = getRawMemberRecord(db, roomId, user.id);
    const clearedBeforeAt = myRawMember?.cleared_before_at ? String(myRawMember.cleared_before_at) : null;
    const isKicked = Boolean(myRawMember && String(myRawMember.status || 'active') === 'kicked');
    const kickedAt = isKicked && myRawMember?.kicked_at ? String(myRawMember.kicked_at) : null;

    const q = String(req.query.q || '').trim().toLowerCase();
    const before = String(req.query.before || '').trim();
    const isMod = canUserModerateRoom(db, user, room);
    const includeScheduled = String(req.query.includeScheduled || '') === '1';
    const limit = Math.max(10, Math.min(120, Number(req.query.limit || 50) || 50));

    const conds = ['room_id = ?', 'deleted_at IS NULL'];
    const params: (string | number)[] = [roomId];
    if (clearedBeforeAt) {
      conds.push('created_at > ?');
      params.push(clearedBeforeAt);
    }
    if (isKicked && kickedAt) {
      conds.push('created_at <= ?');
      params.push(kickedAt);
    }
    if (!includeScheduled) {
      conds.push("COALESCE(publish_status, 'published') = 'published'");
    } else if (!isMod) {
      conds.push("(COALESCE(publish_status, 'published') = 'published' OR sender_user_id = ?)");
      params.push(user.id);
    }
    if (q) {
      conds.push('(LOWER(body) LIKE ? OR LOWER(sender_name) LIKE ?)');
      params.push(`%${q}%`, `%${q}%`);
    }
    if (before) {
      conds.push('created_at < ?');
      params.push(before);
    }

    const rowsPlusOne = db
      .prepare(`SELECT * FROM chat_messages WHERE ${conds.join(' AND ')} ORDER BY created_at DESC LIMIT ?`)
      .all(...params, limit + 1) as Record<string, unknown>[];
    const hasMore = rowsPlusOne.length > limit;
    const rows = rowsPlusOne.slice(0, limit);
    rows.reverse();

    const msgIds = rows.map((m) => String(m.id));
    const reactionMap = new Map<string, { emoji: string; count: number; mine: boolean }[]>();
    const starredSet = new Set<string>();
    const pollVotesMap = new Map<string, { counts: Record<number, number>; myVote: number | null; totalVotes: number }>();

    if (msgIds.length > 0) {
      const ph = msgIds.map(() => '?').join(',');
      const reacts = db
        .prepare(`SELECT message_id, user_id, emoji FROM chat_message_reactions WHERE message_id IN (${ph})`)
        .all(...msgIds) as { message_id: string; user_id: string; emoji: string }[];
      const grouped = new Map<string, Map<string, { count: number; mine: boolean }>>();
      for (const r of reacts) {
        let m = grouped.get(r.message_id);
        if (!m) {
          m = new Map();
          grouped.set(r.message_id, m);
        }
        const entry = m.get(r.emoji) || { count: 0, mine: false };
        entry.count += 1;
        if (r.user_id === user.id) entry.mine = true;
        m.set(r.emoji, entry);
      }
      for (const [mid, emap] of grouped.entries()) {
        reactionMap.set(
          mid,
          Array.from(emap.entries()).map(([emoji, v]) => ({ emoji, count: v.count, mine: v.mine }))
        );
      }

      const stars = db
        .prepare(`SELECT message_id FROM chat_starred_messages WHERE user_id = ? AND message_id IN (${ph})`)
        .all(user.id, ...msgIds) as { message_id: string }[];
      for (const s of stars) starredSet.add(s.message_id);

      const votes = db
        .prepare(`SELECT message_id, user_id, option_idx FROM chat_poll_votes WHERE message_id IN (${ph})`)
        .all(...msgIds) as { message_id: string; user_id: string; option_idx: number }[];
      for (const v of votes) {
        const entry = pollVotesMap.get(v.message_id) || { counts: {}, myVote: null, totalVotes: 0 };
        entry.counts[v.option_idx] = (entry.counts[v.option_idx] || 0) + 1;
        entry.totalVotes += 1;
        if (v.user_id === user.id) entry.myVote = v.option_idx;
        pollVotesMap.set(v.message_id, entry);
      }
    }

    const members = db
      .prepare(
        `SELECT m.user_id, m.member_role, m.last_read_at, m.last_delivered_at, m.joined_at, u.full_name, u.role, u.province_code, u.avatar_file_id,
                COALESCE(p.show_read_receipts, 1) AS show_read_receipts
         FROM chat_room_members m
         JOIN users u ON u.id = m.user_id
         LEFT JOIN chat_user_privacy p ON p.user_id = m.user_id
         WHERE m.room_id = ? AND COALESCE(m.status, 'active') = 'active'
         ORDER BY m.joined_at ASC LIMIT 100`
      )
      .all(roomId) as Record<string, unknown>[];

    const otherMembers = members.filter((mb) => String(mb.user_id) !== user.id);
    const myMemberRec = db
      .prepare('SELECT read_receipt_override FROM chat_room_members WHERE room_id = ? AND user_id = ?')
      .get(roomId, user.id) as { read_receipt_override?: string } | undefined;
    const myOverride = String(myMemberRec?.read_receipt_override || 'inherit');
    const myShowReceipt =
      myOverride === 'always_off'
        ? false
        : myOverride === 'always_on'
        ? true
        : getUserPrivacy(db, user.id).showReadReceipts;
    const nowMs = Date.now();

    const replyLookup = db.prepare('SELECT id, sender_name, body FROM chat_messages WHERE id = ? AND deleted_at IS NULL');
    const formatMsg = (m: Record<string, unknown>) => {
      const replyRow = m.reply_to_message_id
        ? (replyLookup.get(String(m.reply_to_message_id)) as { id: string; sender_name: string; body: string } | undefined)
        : undefined;

      let parsedPoll: { question: string; options: string[] } | null = null;
      if (m.poll_json) {
        try {
          parsedPoll = JSON.parse(String(m.poll_json));
        } catch {
          parsedPoll = null;
        }
      }
      const pStats = pollVotesMap.get(String(m.id));

      // Enforce non-leakage of private shared channel/update on render
      let bodyText = String(m.body);
      let sharedBlocked = false;
      if (m.shared_entity_type && m.shared_entity_id) {
        let chRoomId = String(m.shared_entity_id);
        if (m.shared_entity_type === 'channel_update') {
          const srcMsg = db.prepare('SELECT room_id FROM chat_messages WHERE id = ?').get(chRoomId) as { room_id: string } | undefined;
          chRoomId = srcMsg?.room_id || '';
        }
        const chRoom = chRoomId ? (db.prepare('SELECT * FROM chat_rooms WHERE id = ?').get(chRoomId) as Record<string, unknown> | undefined) : undefined;
        if (chRoom && Number(chRoom.is_private ?? 0) === 1 && !canUserAccessRoom(db, user, chRoom)) {
          sharedBlocked = true;
          bodyText = 'Konten Channel Privat (Akses Terbatas — Memerlukan Undangan)';
        }
      }

      // Compute real DB delivered/read state for own messages
      let deliveryStatus: 'sent' | 'delivered' | 'read' = 'sent';
      if (String(m.sender_user_id) === user.id && otherMembers.length > 0) {
        const msgTime = String(m.created_at);
        const someoneRead =
          myShowReceipt &&
          otherMembers.some(
            (om) => Number(om.show_read_receipts ?? 1) === 1 && om.last_read_at && String(om.last_read_at) >= msgTime
          );
        const someoneDelivered = otherMembers.some(
          (om) => (om.last_delivered_at && String(om.last_delivered_at) >= msgTime) || (om.last_read_at && String(om.last_read_at) >= msgTime)
        );
        if (someoneRead) deliveryStatus = 'read';
        else if (someoneDelivered) deliveryStatus = 'delivered';
      }

      const locExpiresAt = m.location_expires_at ? String(m.location_expires_at) : null;
      const locationExpired = Boolean(locExpiresAt && Number.isFinite(Date.parse(locExpiresAt)) && Date.parse(locExpiresAt) <= nowMs);

      return {
        id: String(m.id),
        roomId: String(m.room_id),
        senderUserId: String(m.sender_user_id),
        senderName: String(m.sender_name),
        senderRole: String(m.sender_role),
        senderRoleLabel: ROLE_LABELS[m.sender_role as RoleCode] || String(m.sender_role),
        replyTo: replyRow
          ? { id: replyRow.id, senderName: replyRow.sender_name, body: replyRow.body.slice(0, 120) }
          : null,
        messageType: String(m.message_type),
        body: locationExpired ? `📍 Berbagi lokasi (${String(m.location_label || 'Lokasi')}) telah berakhir sesuai batas waktu.` : bodyText,
        attachmentFileId: sharedBlocked ? null : m.attachment_file_id ? String(m.attachment_file_id) : null,
        attachmentName: sharedBlocked ? null : m.attachment_name ? String(m.attachment_name) : null,
        attachmentMime: sharedBlocked ? null : m.attachment_mime ? String(m.attachment_mime) : null,
        mediaDurationSec: m.media_duration_sec ? Number(m.media_duration_sec) : null,
        isPinned: Number(m.is_pinned ?? 0) === 1,
        pinnedBy: m.pinned_by ? String(m.pinned_by) : null,
        isEdited: Number(m.is_edited ?? 0) === 1 || Boolean(m.edited_at),
        editedAt: m.edited_at ? String(m.edited_at) : null,
        locationLat: locationExpired ? null : m.location_lat != null ? Number(m.location_lat) : null,
        locationLng: locationExpired ? null : m.location_lng != null ? Number(m.location_lng) : null,
        locationLabel: m.location_label ? String(m.location_label) : null,
        locationConsent: Number(m.location_consent ?? 0) === 1,
        locationExpiresAt: locExpiresAt,
        locationExpired,
        expiresAt: m.expires_at ? String(m.expires_at) : null,
        evidenceHold: Number(m.evidence_hold ?? 0) === 1,
        evidenceHoldReason: m.evidence_hold_reason ? String(m.evidence_hold_reason) : null,
        forwardedFromName: m.forwarded_from_name ? String(m.forwarded_from_name) : null,
        sharedEntityType: m.shared_entity_type ? String(m.shared_entity_type) : null,
        sharedEntityId: m.shared_entity_id ? String(m.shared_entity_id) : null,
        sharedAccessRestricted: sharedBlocked,
        publishStatus: String(m.publish_status || 'published'),
        scheduledFor: m.scheduled_for ? String(m.scheduled_for) : null,
        isStarred: starredSet.has(String(m.id)),
        deliveryStatus,
        poll: parsedPoll
          ? {
              question: parsedPoll.question,
              options: parsedPoll.options.map((opt, idx) => ({
                index: idx,
                label: opt,
                votes: pStats?.counts[idx] || 0,
              })),
              myVote: pStats?.myVote ?? null,
              totalVotes: pStats?.totalVotes || 0,
            }
          : null,
        createdAt: String(m.created_at),
        reactions: reactionMap.get(String(m.id)) || [],
      };
    };

    const pinConds = ['room_id = ?', 'deleted_at IS NULL', "publish_status = 'published'", 'is_pinned = 1'];
    const pinParams: string[] = [roomId];
    if (clearedBeforeAt) {
      pinConds.push('created_at > ?');
      pinParams.push(clearedBeforeAt);
    }
    if (isKicked && kickedAt) {
      pinConds.push('created_at <= ?');
      pinParams.push(kickedAt);
    }
    const pinnedRows = db
      .prepare(`SELECT * FROM chat_messages WHERE ${pinConds.join(' AND ')} ORDER BY pinned_at DESC LIMIT 8`)
      .all(...pinParams) as Record<string, unknown>[];

    // Record real delivered timestamp when fetching messages
    const nowIso = new Date().toISOString();
    if (getActiveMember(db, roomId, user.id)) {
      db.prepare('UPDATE chat_room_members SET last_delivered_at = ? WHERE room_id = ? AND user_id = ?').run(nowIso, roomId, user.id);
    }

    res.json({
      room: hydrateRoomSummary(db, user, room),
      messages: rows.map(formatMsg),
      pinnedMessages: pinnedRows.map(formatMsg),
      hasMore,
      oldestCursor: rows[0] ? String(rows[0].created_at) : null,
      members: members.map((mb) => ({
        userId: String(mb.user_id),
        fullName: String(mb.full_name),
        role: String(mb.role),
        roleLabel: ROLE_LABELS[mb.role as RoleCode] || String(mb.role),
        memberRole: String(mb.member_role),
        avatarFileId: mb.avatar_file_id ? String(mb.avatar_file_id) : null,
        lastReadAt: mb.last_read_at ? String(mb.last_read_at) : null,
      })),
    });
  });

  // Shared media, documents, and links gallery for Info Drawer
  app.get('/api/chat/rooms/:roomId/media', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const roomId = String(req.params.roomId);
    const room = db.prepare('SELECT * FROM chat_rooms WHERE id = ? LIMIT 1').get(roomId) as Record<string, unknown> | undefined;
    if (!room || !canUserAccessRoom(db, user, room)) {
      res.status(403).json({ error: 'Akses ruang obrolan ditolak.' });
      return;
    }
    const myMember = getRawMemberRecord(db, roomId, user.id);
    const mConds = ['room_id = ?', 'deleted_at IS NULL', "publish_status = 'published'"];
    const mParams: string[] = [roomId];
    if (myMember?.cleared_before_at) {
      mConds.push('created_at > ?');
      mParams.push(String(myMember.cleared_before_at));
    }
    if (myMember?.status === 'kicked' && myMember?.kicked_at) {
      mConds.push('created_at <= ?');
      mParams.push(String(myMember.kicked_at));
    }
    const rows = db
      .prepare(
        `SELECT id, body, sender_name, attachment_file_id, attachment_name, attachment_mime, created_at
         FROM chat_messages
         WHERE ${mConds.join(' AND ')}
         ORDER BY created_at DESC LIMIT 200`
      )
      .all(...mParams) as Record<string, unknown>[];

    const media: Record<string, unknown>[] = [];
    const files: Record<string, unknown>[] = [];
    const links: { messageId: string; url: string; senderName: string; createdAt: string }[] = [];
    const urlRegex = /https?:\/\/[^\s<>"')]+/gi;

    for (const r of rows) {
      const mime = String(r.attachment_mime || '');
      if (r.attachment_file_id) {
        const entry = {
          messageId: String(r.id),
          fileId: String(r.attachment_file_id),
          fileName: String(r.attachment_name || 'Lampiran'),
          mimeType: mime,
          senderName: String(r.sender_name),
          createdAt: String(r.created_at),
        };
        if (mime.startsWith('image/') || mime.startsWith('video/') || mime.startsWith('audio/')) {
          media.push(entry);
        } else {
          files.push(entry);
        }
      }
      const matches = String(r.body || '').match(urlRegex);
      if (matches) {
        for (const u of matches.slice(0, 3)) {
          links.push({
            messageId: String(r.id),
            url: u,
            senderName: String(r.sender_name),
            createdAt: String(r.created_at),
          });
        }
      }
    }
    res.json({ media, files, links });
  });

  // Upload attachment (images, PDF/Office, video, audio/voice notes)
  app.post(
    '/api/chat/rooms/:roomId/upload',
    requireAuth,
    chatUpload.single('file'),
    (req: AuthenticatedRequest, res: Response) => {
      const db = getDb();
      const user = req.authUser!;
      const roomId = String(req.params.roomId);
      const room = db.prepare('SELECT * FROM chat_rooms WHERE id = ? LIMIT 1').get(roomId) as Record<string, unknown> | undefined;
      if (!room || !canUserPostInRoom(db, user, room)) {
        res.status(403).json({ error: 'Anda tidak dapat mengunggah lampiran pada ruang ini.' });
        return;
      }
      const file = req.file;
      if (!file?.buffer) {
        res.status(400).json({ error: 'Pilih berkas untuk diunggah.' });
        return;
      }
      const magic = inspectFileMagicBytes(file.buffer, file.mimetype, file.originalname, {
        allowOfficeDocs: true,
        allowVideo: true,
        allowAudio: true,
      });
      if (!magic.valid) {
        res.status(400).json({ error: magic.reason || 'Format berkas tidak valid.' });
        return;
      }

      fs.mkdirSync(PRIVATE_STORAGE_DIR, { recursive: true });
      const fileId = crypto.randomUUID();
      const safeOrig = path.basename(file.originalname).replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80);
      const storedName = `chat-${Date.now()}-${fileId.slice(0, 8)}-${safeOrig}`;
      fs.writeFileSync(path.resolve(PRIVATE_STORAGE_DIR, storedName), file.buffer);

      db.prepare(
        `INSERT INTO stored_files (id, original_name, stored_name, mime_type, size_bytes, checksum_sha256, module, uploaded_by, is_archived, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 'obrolan_organisasi', ?, 0, ?)`
      ).run(
        fileId,
        file.originalname,
        storedName,
        magic.detectedMime || file.mimetype,
        file.buffer.length,
        sha256(file.buffer),
        user.id,
        new Date().toISOString()
      );

      res.status(201).json({
        ok: true,
        fileId,
        fileName: file.originalname,
        mimeType: magic.detectedMime || file.mimetype,
      });
    }
  );

  // Post message (text, attachment, voice_note, announcement, poll, scheduled channel update)
  app.post('/api/chat/rooms/:roomId/messages', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const throttle = checkGenericThrottle(`chat-msg:${user.id}`, 45, 60_000);
    if (!throttle.allowed) {
      res.status(429).json({ error: `Terlalu cepat mengirim pesan. Tunggu ${throttle.retryAfterSec} detik.` });
      return;
    }

    const roomId = String(req.params.roomId);
    const room = db.prepare('SELECT * FROM chat_rooms WHERE id = ? LIMIT 1').get(roomId) as Record<string, unknown> | undefined;
    if (!room) {
      res.status(404).json({ error: 'Ruang obrolan tidak ditemukan.' });
      return;
    }
    if (!canUserPostInRoom(db, user, room)) {
      res.status(403).json({ error: 'Ruang ini hanya menerima pengumuman admin atau di luar akses posting Anda.' });
      return;
    }

    const b = req.body ?? {};
    const body = String(b.body || '').trim();
    const attachmentFileId = b.attachmentFileId ? String(b.attachmentFileId) : null;
    const isPoll = b.messageType === 'poll' && b.poll && String(b.poll.question || '').trim().length >= 3;
    const isLocation = b.messageType === 'location' || (b.locationLat !== undefined && b.locationLng !== undefined);

    let locLat: number | null = null;
    let locLng: number | null = null;
    let locLabel: string | null = null;
    let locExpiresAt: string | null = null;
    if (isLocation) {
      if (b.locationConsent !== true) {
        res.status(422).json({ error: 'Berbagi lokasi memerlukan persetujuan eksplisit pengirim (locationConsent = true).' });
        return;
      }
      const latNum = Number(b.locationLat);
      const lngNum = Number(b.locationLng);
      if (!Number.isFinite(latNum) || latNum < -90 || latNum > 90 || !Number.isFinite(lngNum) || lngNum < -180 || lngNum > 180) {
        res.status(422).json({ error: 'Koordinat lokasi tidak valid.' });
        return;
      }
      const durationMins = Math.min(1440, Math.max(5, Math.round(Number(b.locationDurationMinutes || 60) || 60)));
      locLat = latNum;
      locLng = lngNum;
      locLabel = String(b.locationLabel || `${latNum.toFixed(5)}, ${lngNum.toFixed(5)}`).trim().slice(0, 140);
      locExpiresAt = new Date(Date.now() + durationMins * 60_000).toISOString();
    }

    if (!body && !attachmentFileId && !isPoll && !isLocation) {
      res.status(422).json({ error: 'Tulis isi pesan, jajak pendapat, lokasi, atau lampirkan berkas terlebih dahulu.' });
      return;
    }
    if (body.length > 3500) {
      res.status(422).json({ error: 'Panjang pesan maksimal 3.500 karakter.' });
      return;
    }

    let pollJson: string | null = null;
    if (isPoll) {
      const opts = Array.isArray(b.poll.options)
        ? (b.poll.options as unknown[]).map((o) => String(o || '').trim()).filter(Boolean).slice(0, 6)
        : [];
      if (opts.length < 2) {
        res.status(422).json({ error: 'Jajak pendapat membutuhkan minimal 2 pilihan.' });
        return;
      }
      pollJson = JSON.stringify({ question: String(b.poll.question).trim(), options: opts });
    }

    const canAnnounce = canUserModerateRoom(db, user, room);
    const isVoice = b.messageType === 'voice_note' || String(b.attachmentMime || '').startsWith('audio/');
    const messageType = isPoll
      ? 'poll'
      : isLocation
      ? 'location'
      : b.messageType === 'announcement' && canAnnounce
      ? 'announcement'
      : isVoice && attachmentFileId
      ? 'voice_note'
      : attachmentFileId && !body
      ? 'attachment'
      : 'text';

    // Support scheduled messages on channels (draft/scheduled) AND groups/DMs (scheduled)
    const reqPubStatus = String(b.publishStatus || 'published');
    const publishStatus =
      reqPubStatus === 'scheduled'
        ? 'scheduled'
        : String(room.room_kind) === 'channel' && canAnnounce && reqPubStatus === 'draft'
        ? 'draft'
        : 'published';
    const scheduledFor = publishStatus === 'scheduled' && b.scheduledFor ? String(b.scheduledFor) : null;
    if (publishStatus === 'scheduled' && (!scheduledFor || Number.isNaN(Date.parse(scheduledFor)))) {
      res.status(422).json({ error: 'Tentukan tanggal & waktu publikasi terjadwal (WIB) yang valid.' });
      return;
    }

    const roomTtlHours = room.disappearing_ttl_hours != null ? Number(room.disappearing_ttl_hours) : 0;
    const msgExpiresAt =
      roomTtlHours > 0 && messageType !== 'announcement' && publishStatus === 'published'
        ? new Date(Date.now() + roomTtlHours * 3600_000).toISOString()
        : null;

    const now = new Date().toISOString();
    const msgId = crypto.randomUUID();
    const effectiveBody = isPoll
      ? `📊 Polling: ${String(b.poll.question).trim()}`
      : isLocation
      ? body || `📍 Lokasi dibagikan: ${locLabel} (${locLat?.toFixed(5)}, ${locLng?.toFixed(5)})`
      : body || (isVoice ? '🎤 Pesan Suara' : `(Lampiran: ${String(b.attachmentName || 'Berkas')})`);

    db.prepare(
      `INSERT INTO chat_messages
       (id, room_id, sender_user_id, sender_name, sender_role, reply_to_message_id, message_type, body, attachment_file_id, attachment_name, attachment_mime,
        poll_json, media_duration_sec, publish_status, scheduled_for, location_lat, location_lng, location_label, location_consent, location_expires_at, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      msgId,
      roomId,
      user.id,
      user.fullName,
      user.role,
      b.replyToMessageId ? String(b.replyToMessageId) : null,
      messageType,
      effectiveBody,
      attachmentFileId,
      b.attachmentName ? String(b.attachmentName) : null,
      b.attachmentMime ? String(b.attachmentMime) : null,
      pollJson,
      b.mediaDurationSec ? Number(b.mediaDurationSec) : null,
      publishStatus,
      scheduledFor,
      locLat,
      locLng,
      locLabel,
      isLocation ? 1 : 0,
      locExpiresAt,
      msgExpiresAt,
      now
    );

    if (publishStatus === 'published') {
      db.prepare('UPDATE chat_rooms SET updated_at = ? WHERE id = ?').run(now, roomId);
      if (String(room.room_kind) === 'dm') {
        db.prepare('UPDATE chat_room_members SET hidden_at = NULL WHERE room_id = ?').run(roomId);
      }
    }
    db.prepare(
      `INSERT INTO chat_room_members (id, room_id, user_id, member_role, status, last_read_message_id, last_read_at, joined_at)
       VALUES (?, ?, ?, ?, 'active', ?, ?, ?)
       ON CONFLICT(room_id, user_id) DO UPDATE SET last_read_message_id = excluded.last_read_message_id, last_read_at = excluded.last_read_at, marked_unread = 0`
    ).run(crypto.randomUUID(), roomId, user.id, canAnnounce ? 'moderator' : 'anggota', msgId, now, now);

    if (publishStatus === 'published') {
      emitChatEventToRoom(db, roomId, 'message', { roomId, messageId: msgId, senderUserId: user.id });
    }
    res.status(201).json({
      ok: true,
      id: msgId,
      createdAt: now,
      publishStatus,
      locationExpiresAt: locExpiresAt,
      expiresAt: msgExpiresAt,
    });
  });

  // Stop live/voluntary location sharing early
  app.post('/api/chat/messages/:messageId/stop-location', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const messageId = String(req.params.messageId);
    const msg = db.prepare('SELECT * FROM chat_messages WHERE id = ? AND deleted_at IS NULL').get(messageId) as Record<string, unknown> | undefined;
    if (!msg || String(msg.message_type) !== 'location') {
      res.status(404).json({ error: 'Pesan berbagi lokasi tidak ditemukan.' });
      return;
    }
    if (String(msg.sender_user_id) !== user.id) {
      res.status(403).json({ error: 'Hanya pengirim lokasi yang dapat menghentikan pembagian lokasi.' });
      return;
    }
    const now = new Date().toISOString();
    db.prepare('UPDATE chat_messages SET location_expires_at = ?, updated_at = ? WHERE id = ?').run(now, now, messageId);
    emitChatEventToRoom(db, String(msg.room_id), 'message_edit', { roomId: String(msg.room_id), messageId });
    res.json({ ok: true, locationExpiresAt: now });
  });

  // Publish or retract draft/scheduled chat message immediately
  app.post('/api/chat/messages/:messageId/publish', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const messageId = String(req.params.messageId);
    const msg = db.prepare('SELECT * FROM chat_messages WHERE id = ? AND deleted_at IS NULL').get(messageId) as Record<string, unknown> | undefined;
    if (!msg) {
      res.status(404).json({ error: 'Pembaruan tidak ditemukan.' });
      return;
    }
    const room = db.prepare('SELECT * FROM chat_rooms WHERE id = ?').get(String(msg.room_id)) as Record<string, unknown> | undefined;
    const isSender = String(msg.sender_user_id) === user.id;
    if (!room || (!canUserModerateRoom(db, user, room) && !isSender)) {
      res.status(403).json({ error: 'Anda tidak berwenang menerbitkan pesan terjadwal ini.' });
      return;
    }
    const now = new Date().toISOString();
    db.prepare("UPDATE chat_messages SET publish_status = 'published', created_at = ?, updated_at = ? WHERE id = ?").run(now, now, messageId);
    db.prepare('UPDATE chat_rooms SET updated_at = ? WHERE id = ?').run(now, String(room.id));
    emitChatEventToRoom(db, String(room.id), 'message', { roomId: String(room.id), messageId });
    res.json({ ok: true });
  });

  // Edit own message
  app.patch('/api/chat/messages/:messageId', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const messageId = String(req.params.messageId);
    const body = String((req.body ?? {}).body || '').trim();
    if (!body || body.length > 3500) {
      res.status(422).json({ error: 'Isi pesan edit harus antara 1 hingga 3.500 karakter.' });
      return;
    }
    const msg = db.prepare('SELECT * FROM chat_messages WHERE id = ? AND deleted_at IS NULL').get(messageId) as Record<string, unknown> | undefined;
    if (!msg) {
      res.status(404).json({ error: 'Pesan tidak ditemukan.' });
      return;
    }
    if (String(msg.sender_user_id) !== user.id) {
      res.status(403).json({ error: 'Anda hanya dapat mengedit pesan milik Anda sendiri.' });
      return;
    }
    const now = new Date().toISOString();
    const prevVer = db
      .prepare('SELECT MAX(version_number) AS max_ver FROM chat_message_edits WHERE message_id = ?')
      .get(messageId) as { max_ver: number | null } | undefined;
    const nextVer = Number(prevVer?.max_ver || 0) + 1;
    db.prepare(
      `INSERT INTO chat_message_edits (id, message_id, version_number, previous_body, new_body, edited_by_id, edited_by_name, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(crypto.randomUUID(), messageId, nextVer, String(msg.body || ''), body, user.id, user.fullName, now);
    db.prepare('UPDATE chat_messages SET body = ?, is_edited = 1, edited_at = ?, updated_at = ? WHERE id = ?').run(body, now, now, messageId);
    emitChatEventToRoom(db, String(msg.room_id), 'message_edit', { roomId: String(msg.room_id), messageId, body, editedAt: now });
    res.json({ ok: true, editedAt: now, versionNumber: nextVer });
  });

  app.get('/api/chat/messages/:messageId/edits', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const messageId = String(req.params.messageId);
    const msg = db.prepare('SELECT id, room_id, body, created_at FROM chat_messages WHERE id = ?').get(messageId) as
      | { id: string; room_id: string; body: string; created_at: string }
      | undefined;
    if (!msg) {
      res.status(404).json({ error: 'Pesan tidak ditemukan.' });
      return;
    }
    const room = db.prepare('SELECT * FROM chat_rooms WHERE id = ?').get(msg.room_id) as Record<string, unknown> | undefined;
    if (!room || !canUserAccessRoom(db, user, room)) {
      res.status(403).json({ error: 'Akses riwayat suntingan pesan ditolak.' });
      return;
    }
    const edits = db
      .prepare('SELECT * FROM chat_message_edits WHERE message_id = ? ORDER BY version_number DESC')
      .all(messageId) as Record<string, unknown>[];
    res.json({
      messageId,
      currentBody: msg.body,
      edits: edits.map((e) => ({
        id: String(e.id),
        versionNumber: Number(e.version_number || 1),
        previousBody: String(e.previous_body || ''),
        newBody: String(e.new_body || ''),
        editedByName: String(e.edited_by_name || ''),
        createdAt: String(e.created_at),
      })),
    });
  });

  // Forward message to another accessible room/DM/group
  app.post('/api/chat/messages/:messageId/forward', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const messageId = String(req.params.messageId);
    const msg = db.prepare('SELECT * FROM chat_messages WHERE id = ? AND deleted_at IS NULL').get(messageId) as Record<string, unknown> | undefined;
    if (!msg) {
      res.status(404).json({ error: 'Pesan sumber tidak ditemukan.' });
      return;
    }
    const srcRoom = db.prepare('SELECT * FROM chat_rooms WHERE id = ?').get(String(msg.room_id)) as Record<string, unknown> | undefined;
    if (!srcRoom || !canUserAccessRoom(db, user, srcRoom)) {
      res.status(403).json({ error: 'Anda tidak memiliki akses pada pesan sumber.' });
      return;
    }
    const targetRoomIds: string[] = Array.isArray((req.body ?? {}).targetRoomIds)
      ? (req.body.targetRoomIds as unknown[]).map(String).filter(Boolean).slice(0, 10)
      : (req.body ?? {}).targetRoomId
      ? [String(req.body.targetRoomId)]
      : [];
    if (targetRoomIds.length === 0) {
      res.status(422).json({ error: 'Pilih minimal 1 tujuan obrolan atau grup.' });
      return;
    }

    const now = new Date().toISOString();
    const forwardedIds: string[] = [];
    for (const trid of targetRoomIds) {
      const target = db.prepare('SELECT * FROM chat_rooms WHERE id = ? LIMIT 1').get(trid) as Record<string, unknown> | undefined;
      if (!target || !canUserPostInRoom(db, user, target)) continue;
      if (String(srcRoom.room_kind) === 'channel' && Number(srcRoom.is_private ?? 0) === 1 && Number(target.is_private ?? 0) === 0) {
        continue;
      }
      const newId = crypto.randomUUID();
      db.prepare(
        `INSERT INTO chat_messages
         (id, room_id, sender_user_id, sender_name, sender_role, message_type, body, attachment_file_id, attachment_name, attachment_mime,
          forwarded_from_id, forwarded_from_name, forwarded_from_type, publish_status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'published', ?)`
      ).run(
        newId,
        trid,
        user.id,
        user.fullName,
        user.role,
        String(msg.message_type || 'text'),
        String(msg.body),
        msg.attachment_file_id ? String(msg.attachment_file_id) : null,
        msg.attachment_name ? String(msg.attachment_name) : null,
        msg.attachment_mime ? String(msg.attachment_mime) : null,
        String(msg.id),
        String(msg.sender_name),
        String(srcRoom.room_kind || 'group'),
        now
      );
      db.prepare('UPDATE chat_rooms SET updated_at = ? WHERE id = ?').run(now, trid);
      emitChatEventToRoom(db, trid, 'message', { roomId: trid, messageId: newId });
      forwardedIds.push(newId);
    }
    if (forwardedIds.length === 0) {
      res.status(403).json({ error: 'Tidak ada tujuan yang valid atau memenuhi syarat akses/privasi.' });
      return;
    }
    res.status(201).json({ ok: true, forwardedCount: forwardedIds.length, ids: forwardedIds });
  });

  // Star / Bookmark message & list starred messages
  app.post('/api/chat/messages/:messageId/star', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const messageId = String(req.params.messageId);
    const msg = db.prepare('SELECT id, room_id FROM chat_messages WHERE id = ? AND deleted_at IS NULL').get(messageId) as { id: string; room_id: string } | undefined;
    if (!msg) {
      res.status(404).json({ error: 'Pesan tidak ditemukan.' });
      return;
    }
    const room = db.prepare('SELECT * FROM chat_rooms WHERE id = ?').get(msg.room_id) as Record<string, unknown> | undefined;
    if (!room || !canUserAccessRoom(db, user, room)) {
      res.status(403).json({ error: 'Akses ditolak.' });
      return;
    }
    const existing = db.prepare('SELECT id FROM chat_starred_messages WHERE user_id = ? AND message_id = ?').get(user.id, messageId) as { id: string } | undefined;
    if (existing) {
      db.prepare('DELETE FROM chat_starred_messages WHERE id = ?').run(existing.id);
      res.json({ ok: true, starred: false });
      return;
    }
    db.prepare('INSERT INTO chat_starred_messages (id, user_id, message_id, room_id, created_at) VALUES (?, ?, ?, ?, ?)').run(
      crypto.randomUUID(),
      user.id,
      messageId,
      msg.room_id,
      new Date().toISOString()
    );
    res.json({ ok: true, starred: true });
  });

  app.get('/api/chat/starred', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const rows = db
      .prepare(
        `SELECT s.created_at AS starred_at, m.*, r.name AS room_name, r.room_kind
         FROM chat_starred_messages s
         JOIN chat_messages m ON m.id = s.message_id
         JOIN chat_rooms r ON r.id = m.room_id
         WHERE s.user_id = ? AND m.deleted_at IS NULL
         ORDER BY s.created_at DESC LIMIT 80`
      )
      .all(user.id) as Record<string, unknown>[];
    res.json({
      starred: rows.map((r) => ({
        messageId: String(r.id),
        roomId: String(r.room_id),
        roomName: String(r.room_name),
        roomKind: String(r.room_kind || 'group'),
        senderName: String(r.sender_name),
        body: String(r.body),
        createdAt: String(r.created_at),
        starredAt: String(r.starred_at),
      })),
    });
  });

  // Poll vote
  app.post('/api/chat/messages/:messageId/poll-vote', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const messageId = String(req.params.messageId);
    const rawOpt = (req.body ?? {}).optionIdx ?? (req.body ?? {}).optionIndex;
    const optionIdx = rawOpt === undefined || rawOpt === null || rawOpt === '' ? NaN : Number(rawOpt);
    const msg = db.prepare("SELECT id, room_id, poll_json FROM chat_messages WHERE id = ? AND message_type = 'poll' AND deleted_at IS NULL").get(messageId) as { id: string; room_id: string; poll_json: string } | undefined;
    if (!msg) {
      res.status(404).json({ error: 'Jajak pendapat tidak ditemukan.' });
      return;
    }
    const room = db.prepare('SELECT * FROM chat_rooms WHERE id = ?').get(msg.room_id) as Record<string, unknown> | undefined;
    if (!room || !canUserAccessRoom(db, user, room)) {
      res.status(403).json({ error: 'Akses ruang obrolan ditolak.' });
      return;
    }
    let optsLen = 0;
    try {
      optsLen = (JSON.parse(msg.poll_json) as { options: string[] }).options.length;
    } catch {
      optsLen = 0;
    }
    if (!Number.isInteger(optionIdx) || optionIdx < 0 || optionIdx >= optsLen) {
      res.status(422).json({ error: 'Pilihan jajak pendapat tidak valid.' });
      return;
    }
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO chat_poll_votes (id, message_id, user_id, option_idx, created_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(message_id, user_id) DO UPDATE SET option_idx = excluded.option_idx, created_at = excluded.created_at`
    ).run(crypto.randomUUID(), messageId, user.id, optionIdx, now);
    emitChatEventToRoom(db, msg.room_id, 'poll_vote', { roomId: msg.room_id, messageId });
    res.json({ ok: true, optionIdx });
  });

  // Mark room read (real DB read receipt + SSE broadcast)
  app.post('/api/chat/rooms/:roomId/read', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const roomId = String(req.params.roomId);
    const room = db.prepare('SELECT * FROM chat_rooms WHERE id = ? LIMIT 1').get(roomId) as Record<string, unknown> | undefined;
    if (!room || !canUserAccessRoom(db, user, room)) {
      res.status(403).json({ error: 'Akses ruang obrolan ditolak.' });
      return;
    }
    const now = new Date().toISOString();
    const lastId = (req.body ?? {}).lastMessageId ? String((req.body ?? {}).lastMessageId) : null;
    db.prepare(
      `INSERT INTO chat_room_members (id, room_id, user_id, member_role, status, last_read_message_id, last_read_at, last_delivered_at, marked_unread, joined_at)
       VALUES (?, ?, ?, 'anggota', 'active', ?, ?, ?, 0, ?)
       ON CONFLICT(room_id, user_id) DO UPDATE SET
         last_read_message_id = COALESCE(excluded.last_read_message_id, chat_room_members.last_read_message_id),
         last_read_at = excluded.last_read_at,
         last_delivered_at = excluded.last_delivered_at,
         marked_unread = 0`
    ).run(crypto.randomUUID(), roomId, user.id, lastId, now, now, now);
    emitChatEventToRoom(db, roomId, 'read_receipt', { roomId, userId: user.id, readAt: now });
    res.json({ ok: true, readAt: now });
  });

  // Toggle emoji reaction
  app.post('/api/chat/messages/:messageId/react', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const messageId = String(req.params.messageId);
    const emoji = String((req.body ?? {}).emoji || '').trim();
    if (!emoji || emoji.length > 8) {
      res.status(422).json({ error: 'Pilih emoji reaksi yang valid.' });
      return;
    }
    const msg = db.prepare('SELECT room_id FROM chat_messages WHERE id = ? AND deleted_at IS NULL').get(messageId) as { room_id: string } | undefined;
    if (!msg) {
      res.status(404).json({ error: 'Pesan tidak ditemukan.' });
      return;
    }
    const room = db.prepare('SELECT * FROM chat_rooms WHERE id = ?').get(msg.room_id) as Record<string, unknown> | undefined;
    if (!room || !canUserAccessRoom(db, user, room)) {
      res.status(403).json({ error: 'Akses ruang obrolan ditolak.' });
      return;
    }
    const existing = db
      .prepare('SELECT id FROM chat_message_reactions WHERE message_id = ? AND user_id = ? AND emoji = ?')
      .get(messageId, user.id, emoji) as { id: string } | undefined;
    if (existing) {
      db.prepare('DELETE FROM chat_message_reactions WHERE id = ?').run(existing.id);
      emitChatEventToRoom(db, msg.room_id, 'reaction', { roomId: msg.room_id, messageId });
      res.json({ ok: true, active: false });
      return;
    }
    db.prepare('INSERT INTO chat_message_reactions (id, message_id, user_id, emoji, created_at) VALUES (?, ?, ?, ?, ?)').run(
      crypto.randomUUID(),
      messageId,
      user.id,
      emoji,
      new Date().toISOString()
    );
    emitChatEventToRoom(db, msg.room_id, 'reaction', { roomId: msg.room_id, messageId });
    res.json({ ok: true, active: true });
  });

  // Pin / unpin message
  app.post('/api/chat/messages/:messageId/pin', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const messageId = String(req.params.messageId);
    const msg = db.prepare('SELECT * FROM chat_messages WHERE id = ? AND deleted_at IS NULL').get(messageId) as Record<string, unknown> | undefined;
    if (!msg) {
      res.status(404).json({ error: 'Pesan tidak ditemukan.' });
      return;
    }
    const room = db.prepare('SELECT * FROM chat_rooms WHERE id = ?').get(String(msg.room_id)) as Record<string, unknown> | undefined;
    const isDmParticipant = room && String(room.room_kind) === 'dm' && getActiveMember(db, String(room.id), user.id);
    if (!room || (!canUserModerateRoom(db, user, room) && !isDmParticipant)) {
      res.status(403).json({ error: 'Hanya moderator ruang atau admin yang dapat menyematkan pesan.' });
      return;
    }
    const nextPinned = Number(msg.is_pinned ?? 0) === 1 ? 0 : 1;
    db.prepare('UPDATE chat_messages SET is_pinned = ?, pinned_by = ?, pinned_at = ? WHERE id = ?').run(
      nextPinned,
      nextPinned ? user.fullName : null,
      nextPinned ? new Date().toISOString() : null,
      messageId
    );
    emitChatEventToRoom(db, String(msg.room_id), 'room_update', { roomId: String(msg.room_id) });
    res.json({ ok: true, isPinned: Boolean(nextPinned) });
  });

  // Soft delete message (sender or moderator) — blocked if under Evidence Hold or active report!
  app.delete('/api/chat/messages/:messageId', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const messageId = String(req.params.messageId);
    const msg = db.prepare('SELECT * FROM chat_messages WHERE id = ? AND deleted_at IS NULL').get(messageId) as Record<string, unknown> | undefined;
    if (!msg) {
      res.status(404).json({ error: 'Pesan tidak ditemukan.' });
      return;
    }
    const room = db.prepare('SELECT * FROM chat_rooms WHERE id = ?').get(String(msg.room_id)) as Record<string, unknown> | undefined;
    const isOwner = String(msg.sender_user_id) === user.id;
    const isMod = room ? canUserModerateRoom(db, user, room) : false;
    if (!isOwner && !isMod) {
      res.status(403).json({ error: 'Anda tidak berwenang menghapus pesan ini.' });
      return;
    }
    const hasOpenReport = Boolean(
      db.prepare("SELECT 1 FROM chat_reports WHERE message_id = ? AND status = 'menunggu' LIMIT 1").get(messageId)
    );
    if (Number(msg.evidence_hold ?? 0) === 1 || hasOpenReport) {
      res.status(423).json({
        error: 'Pesan berstatus Penahanan Bukti Resmi (terkait laporan/pemeriksaan moderasi) sehingga tidak dapat dihapus.',
      });
      return;
    }
    const reason = String((req.body ?? {}).reason || (isOwner ? 'Dihapus pengirim' : 'Moderasi ruang'));
    const now = new Date().toISOString();
    db.prepare(
      'UPDATE chat_messages SET deleted_at = ?, deleted_by = ?, deleted_reason = ?, soft_deleted_at = ?, soft_deleted_by = ?, soft_deleted_reason = ? WHERE id = ?'
    ).run(now, user.fullName, reason.slice(0, 200), now, user.fullName, reason.slice(0, 200), messageId);
    writeAuditLog(db, user, 'DELETE_CHAT_MESSAGE', 'pesan_obrolan', messageId, 'berhasil', reason);
    emitChatEventToRoom(db, String(msg.room_id), 'message_delete', { roomId: String(msg.room_id), messageId });
    res.json({ ok: true, softDeletedAt: now });
  });

  // Explicit Evidence Hold toggle by elevated moderators for official investigations
  app.post('/api/chat/messages/:messageId/evidence-hold', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!ELEVATED_CHAT_MODERATORS.has(user.role)) {
      res.status(403).json({ error: 'Hanya moderator / admin berwenang mengatur Penahanan Bukti Resmi.' });
      return;
    }
    const db = getDb();
    const messageId = String(req.params.messageId);
    const msg = db.prepare('SELECT id, room_id, evidence_hold FROM chat_messages WHERE id = ?').get(messageId) as
      | { id: string; room_id: string; evidence_hold: number }
      | undefined;
    if (!msg) {
      res.status(404).json({ error: 'Pesan tidak ditemukan.' });
      return;
    }
    const hold = typeof (req.body ?? {}).hold === 'boolean' ? ((req.body ?? {}).hold ? 1 : 0) : Number(msg.evidence_hold ?? 0) === 1 ? 0 : 1;
    const reason = String((req.body ?? {}).reason || (hold ? 'Ditahan untuk pemeriksaan resmi organisasi' : 'Penahanan bukti dicabut')).trim();
    const now = new Date().toISOString();
    db.prepare(
      'UPDATE chat_messages SET evidence_hold = ?, evidence_hold_reason = ?, evidence_hold_by = ?, evidence_hold_at = ? WHERE id = ?'
    ).run(hold, hold ? reason.slice(0, 240) : null, hold ? user.fullName : null, hold ? now : null, messageId);
    writeAuditLog(db, user, hold ? 'ENABLE_EVIDENCE_HOLD' : 'RELEASE_EVIDENCE_HOLD', 'pesan_obrolan', messageId, 'berhasil', reason);
    emitChatEventToRoom(db, msg.room_id, 'message_edit', { roomId: msg.room_id, messageId });
    res.json({ ok: true, evidenceHold: Boolean(hold), reason: hold ? reason : null });
  });

  // Report inappropriate message (automatically places message under Evidence Hold!)
  app.post('/api/chat/messages/:messageId/report', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const messageId = String(req.params.messageId);
    const reason = String((req.body ?? {}).reason || '').trim();
    if (reason.length < 5) {
      res.status(422).json({ error: 'Tuliskan alasan pelaporan pesan minimal 5 karakter.' });
      return;
    }
    const msg = db.prepare('SELECT * FROM chat_messages WHERE id = ?').get(messageId) as Record<string, unknown> | undefined;
    if (!msg) {
      res.status(404).json({ error: 'Pesan tidak ditemukan.' });
      return;
    }
    const reportId = crypto.randomUUID();
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO chat_reports (id, message_id, room_id, reporter_user_id, reporter_name, reason, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 'menunggu', ?)`
    ).run(reportId, messageId, String(msg.room_id), user.id, user.fullName, reason, now);

    // Protect reported message (and quoted parent if any) against disappearing-message auto-expiry or sender deletion
    db.prepare(
      `UPDATE chat_messages
       SET evidence_hold = 1,
           evidence_hold_reason = COALESCE(evidence_hold_reason, ?),
           evidence_hold_by = COALESCE(evidence_hold_by, ?),
           evidence_hold_at = COALESCE(evidence_hold_at, ?)
       WHERE id = ?`
    ).run('Dilaporkan untuk pemeriksaan moderasi', user.fullName, now, messageId);
    if (msg.reply_to_message_id) {
      db.prepare(
        `UPDATE chat_messages
         SET evidence_hold = 1,
             evidence_hold_reason = COALESCE(evidence_hold_reason, 'Konteks balasan pesan terlapor')
         WHERE id = ?`
      ).run(String(msg.reply_to_message_id));
    }

    const mods = db
      .prepare("SELECT id FROM users WHERE role IN ('super_admin', 'wakil_super_admin', 'sekretariat_nasional', 'penanggung_jawab') AND account_status = 'aktif'")
      .all() as { id: string }[];
    for (const m of mods) {
      createNotificationIdempotent(db, {
        userId: m.id,
        title: 'Laporan Moderasi Pesan Obrolan',
        message: `${user.fullName} melaporkan pesan oleh ${String(msg.sender_name)}: ${reason.slice(0, 100)}`,
        category: 'sistem',
        targetPath: '/obrolan',
        eventKey: `chat-report:${reportId}:${m.id}`,
      });
    }
    res.status(201).json({ ok: true, id: reportId, evidenceHoldPlaced: true });
  });

  // Moderation report queue & resolution
  app.get('/api/chat/reports', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!ELEVATED_CHAT_MODERATORS.has(user.role)) {
      res.status(403).json({ error: 'Hanya moderator / admin yang dapat meninjau antrean laporan obrolan.' });
      return;
    }
    const db = getDb();
    const reports = db
      .prepare(
        `SELECT cr.*, cm.body AS message_body, cm.sender_name,
                CASE WHEN rm.room_kind = 'dm' THEN 'Obrolan Pribadi (Dilaporkan)' ELSE rm.name END AS room_name
         FROM chat_reports cr
         LEFT JOIN chat_messages cm ON cm.id = cr.message_id
         LEFT JOIN chat_rooms rm ON rm.id = cr.room_id
         ORDER BY CASE WHEN cr.status = 'menunggu' THEN 0 ELSE 1 END, cr.created_at DESC
         LIMIT 50`
      )
      .all();
    res.json({ reports });
  });

  app.post('/api/chat/reports/:reportId/resolve', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!ELEVATED_CHAT_MODERATORS.has(user.role)) {
      res.status(403).json({ error: 'Hanya moderator / admin yang dapat memutus laporan obrolan.' });
      return;
    }
    const db = getDb();
    const reportId = String(req.params.reportId);
    const report = db.prepare('SELECT * FROM chat_reports WHERE id = ?').get(reportId) as Record<string, unknown> | undefined;
    if (!report) {
      res.status(404).json({ error: 'Laporan obrolan tidak ditemukan.' });
      return;
    }
    const b = req.body ?? {};
    const action = b.action === 'delete_message' ? 'delete_message' : 'dismiss';
    const note = String(b.note || '');
    const now = new Date().toISOString();

    if (action === 'delete_message') {
      db.prepare('UPDATE chat_messages SET deleted_at = ?, deleted_by = ?, deleted_reason = ?, soft_deleted_at = ?, soft_deleted_by = ?, soft_deleted_reason = ? WHERE id = ?').run(
        now,
        user.fullName,
        note || 'Dihapus melalui moderasi laporan',
        now,
        user.fullName,
        note || 'Dihapus melalui moderasi laporan',
        String(report.message_id)
      );
      emitChatEventToRoom(db, String(report.room_id), 'message_delete', {
        roomId: String(report.room_id),
        messageId: String(report.message_id),
      });
    } else if (b.releaseHold !== false) {
      const otherOpen = db
        .prepare("SELECT 1 FROM chat_reports WHERE message_id = ? AND id != ? AND status = 'menunggu' LIMIT 1")
        .get(String(report.message_id), reportId);
      if (!otherOpen) {
        db.prepare('UPDATE chat_messages SET evidence_hold = 0, evidence_hold_reason = NULL WHERE id = ?').run(String(report.message_id));
      }
    }
    db.prepare('UPDATE chat_reports SET status = ?, reviewed_by = ?, reviewed_at = ?, resolution_note = ? WHERE id = ?').run(
      action === 'delete_message' ? 'ditindak' : 'selesai_diabaikan',
      user.fullName,
      now,
      note,
      reportId
    );
    writeAuditLog(db, user, 'RESOLVE_CHAT_REPORT', 'chat_report', reportId, 'berhasil', `${action}: ${note}`);
    res.json({ ok: true });
  });

  // =========================================================================
  // AUDIENCE-SCOPED SHORT STATUSES / UPDATES
  // =========================================================================
  app.get('/api/chat/statuses', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const nowIso = new Date().toISOString();
    const rows = db
      .prepare(
        `SELECT * FROM chat_statuses
         WHERE soft_deleted_at IS NULL AND expires_at > ?
         ORDER BY created_at DESC LIMIT 80`
      )
      .all(nowIso) as Record<string, unknown>[];

    const visible = rows.filter((s) => {
      if (String(s.user_id) === user.id) return true;
      const scope = String(s.audience_scope || 'all');
      if (scope === 'all') return true;
      if (scope === 'same_province') return Boolean(user.provinceCode && s.province_code && user.provinceCode === String(s.province_code));
      if (scope === 'same_batch') return Boolean(user.batchId && s.batch_id && user.batchId === String(s.batch_id));
      if (scope === 'admins_only') return ELEVATED_CHAT_MODERATORS.has(user.role) || user.role === 'koordinator_wilayah';
      if (scope === 'custom_users') {
        try {
          const allowed = JSON.parse(String(s.audience_user_ids_json || '[]')) as string[];
          return allowed.includes(user.id);
        } catch {
          return false;
        }
      }
      return false;
    });

    const viewRows =
      visible.length > 0
        ? (db
            .prepare(
              `SELECT status_id, viewer_user_id, viewer_name, viewed_at FROM chat_status_views WHERE status_id IN (${visible.map(() => '?').join(',')})`
            )
            .all(...visible.map((v) => String(v.id))) as Array<{
            status_id: string;
            viewer_user_id: string;
            viewer_name: string;
            viewed_at: string;
          }>)
        : [];

    const viewsByStatus = new Map<string, typeof viewRows>();
    for (const vr of viewRows) {
      const list = viewsByStatus.get(vr.status_id) || [];
      list.push(vr);
      viewsByStatus.set(vr.status_id, list);
    }

    res.json({
      statuses: visible.map((s) => {
        const sid = String(s.id);
        const views = viewsByStatus.get(sid) || [];
        const isMine = String(s.user_id) === user.id;
        return {
          id: sid,
          userId: String(s.user_id),
          userName: String(s.user_name),
          userRole: String(s.user_role),
          userRoleLabel: ROLE_LABELS[s.user_role as RoleCode] || String(s.user_role),
          provinceCode: s.province_code ? String(s.province_code) : null,
          batchId: s.batch_id ? String(s.batch_id) : null,
          textBody: String(s.text_body),
          bgTone: String(s.bg_tone || 'sky'),
          audienceScope: String(s.audience_scope || 'all'),
          expiresAt: String(s.expires_at),
          createdAt: String(s.created_at),
          viewCount: views.length,
          myViewed: views.some((v) => v.viewer_user_id === user.id),
          viewers: isMine ? views.map((v) => ({ userName: v.viewer_name, viewedAt: v.viewed_at })) : undefined,
        };
      }),
    });
  });

  app.post('/api/chat/statuses', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const b = req.body ?? {};
    const textBody = String(b.textBody || '').trim();
    if (textBody.length < 2 || textBody.length > 500) {
      res.status(422).json({ error: 'Isi status harus antara 2 hingga 500 karakter.' });
      return;
    }
    const audienceScope = ['all', 'same_province', 'same_batch', 'admins_only', 'custom_users'].includes(String(b.audienceScope))
      ? String(b.audienceScope)
      : 'all';
    const audienceUserIds =
      audienceScope === 'custom_users' && Array.isArray(b.audienceUserIds)
        ? (b.audienceUserIds as unknown[]).map(String).filter(Boolean).slice(0, 50)
        : [];
    if (audienceScope === 'custom_users' && audienceUserIds.length === 0) {
      res.status(422).json({ error: 'Pilih minimal 1 penerima untuk status audiens khusus.' });
      return;
    }
    const durationHours = Math.min(48, Math.max(1, Math.round(Number(b.durationHours || 24) || 24)));
    const bgTone = ['sky', 'emerald', 'amber', 'slate'].includes(String(b.bgTone)) ? String(b.bgTone) : 'sky';
    const now = new Date();
    const expiresAt = new Date(now.getTime() + durationHours * 3600_000).toISOString();
    const id = `csts-${crypto.randomUUID().slice(0, 10)}`;

    db.prepare(
      `INSERT INTO chat_statuses
       (id, user_id, user_name, user_role, province_code, batch_id, text_body, bg_tone, audience_scope, audience_user_ids_json, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      user.id,
      user.fullName,
      user.role,
      user.provinceCode || null,
      user.batchId || null,
      textBody,
      bgTone,
      audienceScope,
      JSON.stringify(audienceUserIds),
      expiresAt,
      now.toISOString()
    );
    emitChatEventToUsers(Array.from(sseConnections.keys()), 'status_update', { id, userId: user.id });
    res.status(201).json({ ok: true, id, audienceScope, expiresAt });
  });

  app.post('/api/chat/statuses/:id/view', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const id = String(req.params.id);
    const status = db.prepare('SELECT id FROM chat_statuses WHERE id = ? AND soft_deleted_at IS NULL').get(id);
    if (!status) {
      res.status(404).json({ error: 'Status tidak ditemukan.' });
      return;
    }
    db.prepare(
      `INSERT OR IGNORE INTO chat_status_views (id, status_id, viewer_user_id, viewer_name, viewed_at)
       VALUES (?, ?, ?, ?, ?)`
    ).run(crypto.randomUUID(), id, user.id, user.fullName, new Date().toISOString());
    res.json({ ok: true });
  });

  app.delete('/api/chat/statuses/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const id = String(req.params.id);
    const row = db.prepare('SELECT * FROM chat_statuses WHERE id = ? AND soft_deleted_at IS NULL').get(id) as
      | Record<string, unknown>
      | undefined;
    if (!row) {
      res.status(404).json({ error: 'Status tidak ditemukan.' });
      return;
    }
    if (String(row.user_id) !== user.id && !ELEVATED_CHAT_MODERATORS.has(user.role)) {
      res.status(403).json({ error: 'Anda tidak berwenang menghapus status ini.' });
      return;
    }
    if (Number(row.evidence_hold ?? 0) === 1) {
      res.status(423).json({ error: 'Status ini berstatus penahanan bukti resmi dan tidak dapat dihapus.' });
      return;
    }
    db.prepare('UPDATE chat_statuses SET soft_deleted_at = ? WHERE id = ?').run(new Date().toISOString(), id);
    res.json({ ok: true });
  });

  // =========================================================================
  // WEBRTC CALLS & HONEST INFRASTRUCTURE DIAGNOSTICS (TURN / SFU)
  // =========================================================================
  app.get('/api/chat/call-capabilities', requireAuth, (_req: AuthenticatedRequest, res: Response) => {
    res.json({ capabilities: getCallInfrastructureCapabilities() });
  });

  app.get('/api/chat/rooms/:roomId/calls', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const roomId = String(req.params.roomId);
    const room = db.prepare('SELECT * FROM chat_rooms WHERE id = ? LIMIT 1').get(roomId) as Record<string, unknown> | undefined;
    if (!room || !canUserAccessRoom(db, user, room)) {
      res.status(403).json({ error: 'Akses ruang obrolan ditolak.' });
      return;
    }
    const calls = db
      .prepare('SELECT * FROM chat_call_sessions WHERE room_id = ? ORDER BY started_at DESC LIMIT 20')
      .all(roomId) as Record<string, unknown>[];
    res.json({
      calls: calls.map((c) => ({
        id: String(c.id),
        roomId: String(c.room_id),
        callType: String(c.call_type),
        topology: String(c.topology),
        initiatorUserId: String(c.initiator_user_id),
        initiatorName: String(c.initiator_name),
        status: String(c.status),
        turnConfigured: Number(c.turn_configured) === 1,
        sfuConfigured: Number(c.sfu_configured) === 1,
        startedAt: String(c.started_at),
        answeredAt: c.answered_at ? String(c.answered_at) : null,
        endedAt: c.ended_at ? String(c.ended_at) : null,
        endReason: c.end_reason ? String(c.end_reason) : null,
      })),
    });
  });

  app.post('/api/chat/rooms/:roomId/calls', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const roomId = String(req.params.roomId);
    const room = db.prepare('SELECT * FROM chat_rooms WHERE id = ? LIMIT 1').get(roomId) as Record<string, unknown> | undefined;
    if (!room || !canUserPostInRoom(db, user, room)) {
      res.status(403).json({ error: 'Anda tidak dapat memulai panggilan pada ruang ini.' });
      return;
    }
    const caps = getCallInfrastructureCapabilities();
    const callType = (req.body ?? {}).callType === 'video' ? 'video' : 'audio';
    const isDm = String(room.room_kind) === 'dm';
    const topology = isDm ? 'p2p' : 'sfu_group';

    if (!isDm && !caps.sfuConfigured) {
      res.status(422).json({
        error: 'Panggilan grup (>2 peserta) membutuhkan server SFU (SFU_WS_URL / SFU_API_URL) yang belum dikonfigurasi pada server.',
        capabilities: caps,
      });
      return;
    }

    const callId = `call-${crypto.randomUUID().slice(0, 10)}`;
    const now = new Date().toISOString();
    const members = db
      .prepare("SELECT user_id FROM chat_room_members WHERE room_id = ? AND COALESCE(status, 'active') = 'active'")
      .all(roomId) as { user_id: string }[];
    const peerIds = members.map((m) => m.user_id).filter((uid) => uid !== user.id);

    db.prepare(
      `INSERT INTO chat_call_sessions
       (id, room_id, call_type, topology, initiator_user_id, initiator_name, status, turn_configured, sfu_configured, participants_json, started_at)
       VALUES (?, ?, ?, ?, ?, ?, 'ringing', ?, ?, ?, ?)`
    ).run(
      callId,
      roomId,
      callType,
      topology,
      user.id,
      user.fullName,
      caps.turnConfigured ? 1 : 0,
      caps.sfuConfigured ? 1 : 0,
      JSON.stringify([user.id]),
      now
    );

    emitChatEventToUsers(peerIds, 'call_invite', {
      callId,
      roomId,
      roomName: String(room.name),
      callType,
      topology,
      initiatorUserId: user.id,
      initiatorName: user.fullName,
      startedAt: now,
    });
    writeAuditLog(db, user, 'START_WEBRTC_CALL', 'chat_call', callId, 'berhasil', `${callType} (${topology}) di ruang ${roomId}`);
    res.status(201).json({
      ok: true,
      call: {
        id: callId,
        roomId,
        callType,
        topology,
        initiatorUserId: user.id,
        initiatorName: user.fullName,
        status: 'ringing',
        turnConfigured: caps.turnConfigured,
        sfuConfigured: caps.sfuConfigured,
        startedAt: now,
      },
      capabilities: caps,
    });
  });

  app.get('/api/chat/calls/:callId/signals', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const callId = String(req.params.callId);
    const call = db.prepare('SELECT * FROM chat_call_sessions WHERE id = ?').get(callId) as Record<string, unknown> | undefined;
    if (!call) {
      res.status(404).json({ error: 'Sesi panggilan tidak ditemukan.' });
      return;
    }
    const roomId = String(call.room_id);
    if (!getActiveMember(db, roomId, user.id)) {
      res.status(403).json({ error: 'Hanya peserta ruang yang dapat membaca sinyal WebRTC.' });
      return;
    }
    const signals = (callSignalsBuffer.get(callId) || []).filter((s) => s.fromUserId !== user.id);
    res.json({ signals });
  });

  app.post('/api/chat/calls/:callId/signal', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const callId = String(req.params.callId);
    const call = db.prepare('SELECT * FROM chat_call_sessions WHERE id = ?').get(callId) as Record<string, unknown> | undefined;
    if (!call) {
      res.status(404).json({ error: 'Sesi panggilan tidak ditemukan.' });
      return;
    }
    const roomId = String(call.room_id);
    if (!getActiveMember(db, roomId, user.id)) {
      res.status(403).json({ error: 'Hanya peserta ruang yang dapat mengirim sinyal WebRTC.' });
      return;
    }
    const b = req.body ?? {};
    const signalType = ['offer', 'answer', 'ice_candidate'].includes(String(b.signalType))
      ? (String(b.signalType) as 'offer' | 'answer' | 'ice_candidate')
      : '';
    if (!signalType || !b.payload) {
      res.status(422).json({ error: 'Sinyal WebRTC (signalType & payload) wajib diisi.' });
      return;
    }
    const signalEntry: BufferedCallSignal = {
      id: crypto.randomUUID(),
      callId,
      roomId,
      fromUserId: user.id,
      signalType,
      payload: b.payload,
      createdAt: new Date().toISOString(),
    };
    const buf = callSignalsBuffer.get(callId) || [];
    buf.push(signalEntry);
    if (buf.length > 60) buf.splice(0, buf.length - 60);
    callSignalsBuffer.set(callId, buf);

    const peers = (
      db
        .prepare("SELECT user_id FROM chat_room_members WHERE room_id = ? AND COALESCE(status, 'active') = 'active' AND user_id != ?")
        .all(roomId, user.id) as { user_id: string }[]
    ).map((m) => m.user_id);

    emitChatEventToUsers(peers, 'call_signal', signalEntry);
    res.json({ ok: true, id: signalEntry.id });
  });

  app.post('/api/chat/calls/:callId/respond', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const callId = String(req.params.callId);
    const call = db.prepare('SELECT * FROM chat_call_sessions WHERE id = ?').get(callId) as Record<string, unknown> | undefined;
    if (!call) {
      res.status(404).json({ error: 'Sesi panggilan tidak ditemukan.' });
      return;
    }
    const roomId = String(call.room_id);
    if (!getActiveMember(db, roomId, user.id)) {
      res.status(403).json({ error: 'Akses sesi panggilan ditolak.' });
      return;
    }
    const action = ['accept', 'decline', 'end'].includes(String((req.body ?? {}).action)) ? String((req.body ?? {}).action) : 'end';
    const now = new Date().toISOString();
    let participants: string[] = [];
    try {
      participants = JSON.parse(String(call.participants_json || '[]'));
    } catch {
      participants = [];
    }
    if (action === 'accept' && !participants.includes(user.id)) participants.push(user.id);

    const nextStatus = action === 'accept' ? 'active' : action === 'decline' ? 'declined' : 'ended';
    db.prepare(
      `UPDATE chat_call_sessions
       SET status = ?,
           participants_json = ?,
           answered_at = CASE WHEN ? = 'active' AND answered_at IS NULL THEN ? ELSE answered_at END,
           ended_at = CASE WHEN ? IN ('declined', 'ended') THEN ? ELSE ended_at END,
           end_reason = CASE WHEN ? IN ('declined', 'ended') THEN ? ELSE end_reason END
       WHERE id = ?`
    ).run(
      nextStatus,
      JSON.stringify(participants),
      nextStatus,
      now,
      nextStatus,
      now,
      nextStatus,
      action === 'decline' ? `Ditolak oleh ${user.fullName}` : `Diakhiri oleh ${user.fullName}`,
      callId
    );

    if (nextStatus === 'declined' || nextStatus === 'ended') {
      callSignalsBuffer.delete(callId);
    }

    const peers = (
      db
        .prepare("SELECT user_id FROM chat_room_members WHERE room_id = ? AND COALESCE(status, 'active') = 'active'")
        .all(roomId) as { user_id: string }[]
    ).map((m) => m.user_id);

    emitChatEventToUsers(peers, 'call_state', {
      callId,
      roomId,
      status: nextStatus,
      actorUserId: user.id,
      actorName: user.fullName,
    });
    res.json({ ok: true, status: nextStatus });
  });
}
