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
import type { RoleCode } from '../src/lib/types';

const chatUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
});

const ELEVATED_CHAT_MODERATORS = new Set(['super_admin', 'wakil_super_admin', 'sekretariat_nasional', 'penanggung_jawab']);

function canUserAccessRoom(
  db: DatabaseSync,
  user: NonNullable<AuthenticatedRequest['authUser']>,
  room: Record<string, unknown>
): boolean {
  if (room.archived_at && !ELEVATED_CHAT_MODERATORS.has(user.role)) return false;
  if (ELEVATED_CHAT_MODERATORS.has(user.role)) return true;

  const isMember = db
    .prepare('SELECT id FROM chat_room_members WHERE room_id = ? AND user_id = ? LIMIT 1')
    .get(String(room.id), user.id);
  if (isMember) return true;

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
  if (ELEVATED_CHAT_MODERATORS.has(user.role)) return true;
  if (
    user.role === 'koordinator_wilayah' &&
    room.scope_province_code &&
    user.provinceCode === String(room.scope_province_code)
  ) {
    return true;
  }
  const m = db
    .prepare('SELECT member_role FROM chat_room_members WHERE room_id = ? AND user_id = ? LIMIT 1')
    .get(String(room.id), user.id) as { member_role?: string } | undefined;
  return Boolean(m && (m.member_role === 'admin' || m.member_role === 'moderator'));
}

function canUserPostInRoom(
  db: DatabaseSync,
  user: NonNullable<AuthenticatedRequest['authUser']>,
  room: Record<string, unknown>
): boolean {
  if (room.archived_at) return false;
  if (user.role === 'alumni' && String(room.room_type) !== 'alumni') {
    return false;
  }
  if (Number(room.is_read_only_for_members ?? 0) === 1) {
    return canUserModerateRoom(db, user, room);
  }
  return canUserAccessRoom(db, user, room);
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
     (id, slug, name, description, room_type, scope_province_code, is_read_only_for_members, created_by_id, created_by_name, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'wilayah', ?, 0, 'system', 'Sistem SATU DPBI', ?, ?)`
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

export function registerChatRoutes(app: Express): void {
  // Total unread counter for top bar & sidebar badge
  app.get('/api/chat/unread-summary', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    ensureRegionalRoomForUser(db, user);
    const rooms = db.prepare('SELECT * FROM chat_rooms WHERE archived_at IS NULL').all() as Record<string, unknown>[];
    let totalUnread = 0;
    for (const r of rooms) {
      if (!canUserAccessRoom(db, user, r)) continue;
      const member = db
        .prepare('SELECT last_read_at FROM chat_room_members WHERE room_id = ? AND user_id = ?')
        .get(String(r.id), user.id) as { last_read_at?: string } | undefined;
      const since = member?.last_read_at || '1970-01-01T00:00:00.000Z';
      const cnt = (
        db
          .prepare(
            `SELECT COUNT(*) AS c FROM chat_messages
             WHERE room_id = ? AND deleted_at IS NULL AND sender_user_id != ? AND created_at > ?`
          )
          .get(String(r.id), user.id, since) as { c: number }
      ).c;
      totalUnread += Number(cnt || 0);
    }
    res.json({ totalUnread });
  });

  // List accessible rooms with unread & last message
  app.get('/api/chat/rooms', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    ensureRegionalRoomForUser(db, user);

    const allRooms = db
      .prepare('SELECT * FROM chat_rooms ORDER BY room_type ASC, updated_at DESC')
      .all() as Record<string, unknown>[];

    const accessible = allRooms.filter((r) => canUserAccessRoom(db, user, r));
    const items = accessible.map((r) => {
      const rid = String(r.id);
      const member = db
        .prepare('SELECT * FROM chat_room_members WHERE room_id = ? AND user_id = ?')
        .get(rid, user.id) as Record<string, unknown> | undefined;
      const since = member?.last_read_at ? String(member.last_read_at) : '1970-01-01T00:00:00.000Z';
      const unreadCount = Number(
        (
          db
            .prepare(
              'SELECT COUNT(*) AS c FROM chat_messages WHERE room_id = ? AND deleted_at IS NULL AND sender_user_id != ? AND created_at > ?'
            )
            .get(rid, user.id, since) as { c: number }
        ).c || 0
      );
      const lastMsg = db
        .prepare(
          'SELECT id, sender_name, message_type, body, attachment_name, created_at FROM chat_messages WHERE room_id = ? AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 1'
        )
        .get(rid) as Record<string, unknown> | undefined;
      const pinnedCount = Number(
        (db.prepare('SELECT COUNT(*) AS c FROM chat_messages WHERE room_id = ? AND deleted_at IS NULL AND is_pinned = 1').get(rid) as { c: number }).c || 0
      );
      return {
        id: rid,
        slug: String(r.slug),
        name: String(r.name),
        description: String(r.description || ''),
        roomType: String(r.room_type),
        scopeProvinceCode: r.scope_province_code ? String(r.scope_province_code) : null,
        scopeBidang: r.scope_bidang ? String(r.scope_bidang) : null,
        isReadOnlyForMembers: Number(r.is_read_only_for_members ?? 0) === 1,
        archivedAt: r.archived_at ? String(r.archived_at) : null,
        unreadCount,
        pinnedCount,
        canPost: canUserPostInRoom(db, user, r),
        canModerate: canUserModerateRoom(db, user, r),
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
    });

    res.json({ rooms: items });
  });

  // Create new room
  app.post('/api/chat/rooms', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    if (!['super_admin', 'wakil_super_admin', 'sekretariat_nasional', 'pengurus_nasional', 'koordinator_wilayah'].includes(user.role)) {
      res.status(403).json({ error: 'Anda tidak berwenang membuat ruang obrolan baru.' });
      return;
    }
    const b = req.body ?? {};
    const name = String(b.name || '').trim();
    if (name.length < 3) {
      res.status(422).json({ error: 'Nama ruang obrolan minimal 3 karakter.' });
      return;
    }
    const allowedTypes = new Set(['organisasi', 'wilayah', 'bidang', 'program', 'kegiatan', 'pengumuman_resmi']);
    const roomType = allowedTypes.has(String(b.roomType)) ? String(b.roomType) : 'kegiatan';
    const scopeProv = user.role === 'koordinator_wilayah' ? user.provinceCode : b.scopeProvinceCode ? String(b.scopeProvinceCode) : null;
    const isReadOnly = b.isReadOnlyForMembers ? 1 : 0;

    const id = `room-${crypto.randomUUID().slice(0, 12)}`;
    const slug = `${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 48)}-${id.slice(-4)}`;
    const now = new Date().toISOString();

    db.prepare(
      `INSERT INTO chat_rooms
       (id, slug, name, description, room_type, scope_province_code, scope_bidang, program_slug, is_read_only_for_members, created_by_id, created_by_name, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      slug,
      name,
      String(b.description || ''),
      roomType,
      scopeProv,
      b.scopeBidang ? String(b.scopeBidang) : null,
      b.programSlug ? String(b.programSlug) : null,
      isReadOnly,
      user.id,
      user.fullName,
      now,
      now
    );

    db.prepare(
      `INSERT OR IGNORE INTO chat_room_members (id, room_id, user_id, member_role, last_read_at, joined_at)
       VALUES (?, ?, ?, 'admin', ?, ?)`
    ).run(crypto.randomUUID(), id, user.id, now, now);

    writeAuditLog(db, user, 'CREATE_CHAT_ROOM', 'chat_room', id, 'berhasil', `${name} (${roomType})`);
    res.status(201).json({ ok: true, id, slug });
  });

  // Get room messages (with reply preview, emoji reactions, pins, and search)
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

    const q = String(req.query.q || '').trim().toLowerCase();
    const limit = Math.max(10, Math.min(120, Number(req.query.limit || 60) || 60));

    const conds = ['room_id = ?', 'deleted_at IS NULL'];
    const params: (string | number)[] = [roomId];
    if (q) {
      conds.push('(LOWER(body) LIKE ? OR LOWER(sender_name) LIKE ?)');
      params.push(`%${q}%`, `%${q}%`);
    }

    const rows = db
      .prepare(`SELECT * FROM chat_messages WHERE ${conds.join(' AND ')} ORDER BY created_at DESC LIMIT ?`)
      .all(...params, limit) as Record<string, unknown>[];
    rows.reverse();

    const msgIds = rows.map((m) => String(m.id));
    const reactionMap = new Map<string, { emoji: string; count: number; mine: boolean }[]>();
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
    }

    const replyLookup = db.prepare('SELECT id, sender_name, body FROM chat_messages WHERE id = ? AND deleted_at IS NULL');
    const formatMsg = (m: Record<string, unknown>) => {
      const replyRow = m.reply_to_message_id
        ? (replyLookup.get(String(m.reply_to_message_id)) as { id: string; sender_name: string; body: string } | undefined)
        : undefined;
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
        body: String(m.body),
        attachmentFileId: m.attachment_file_id ? String(m.attachment_file_id) : null,
        attachmentName: m.attachment_name ? String(m.attachment_name) : null,
        attachmentMime: m.attachment_mime ? String(m.attachment_mime) : null,
        isPinned: Number(m.is_pinned ?? 0) === 1,
        pinnedBy: m.pinned_by ? String(m.pinned_by) : null,
        editedAt: m.edited_at ? String(m.edited_at) : null,
        createdAt: String(m.created_at),
        reactions: reactionMap.get(String(m.id)) || [],
      };
    };

    const pinnedRows = db
      .prepare('SELECT * FROM chat_messages WHERE room_id = ? AND deleted_at IS NULL AND is_pinned = 1 ORDER BY pinned_at DESC LIMIT 5')
      .all(roomId) as Record<string, unknown>[];

    const members = db
      .prepare(
        `SELECT m.user_id, m.member_role, m.last_read_at, m.joined_at, u.full_name, u.role, u.province_code
         FROM chat_room_members m
         JOIN users u ON u.id = m.user_id
         WHERE m.room_id = ?
         ORDER BY m.joined_at ASC LIMIT 80`
      )
      .all(roomId) as Record<string, unknown>[];

    res.json({
      room: {
        id: String(room.id),
        name: String(room.name),
        description: String(room.description || ''),
        roomType: String(room.room_type),
        isReadOnlyForMembers: Number(room.is_read_only_for_members ?? 0) === 1,
        canPost: canUserPostInRoom(db, user, room),
        canModerate: canUserModerateRoom(db, user, room),
      },
      messages: rows.map(formatMsg),
      pinnedMessages: pinnedRows.map(formatMsg),
      members: members.map((mb) => ({
        userId: String(mb.user_id),
        fullName: String(mb.full_name),
        role: String(mb.role),
        roleLabel: ROLE_LABELS[mb.role as RoleCode] || String(mb.role),
        memberRole: String(mb.member_role),
        lastReadAt: mb.last_read_at ? String(mb.last_read_at) : null,
      })),
    });
  });

  // Upload attachment for chat room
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
      const magic = inspectFileMagicBytes(file.buffer, file.mimetype, file.originalname, { allowOfficeDocs: true });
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

  // Post message to room
  app.post('/api/chat/rooms/:roomId/messages', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const throttle = checkGenericThrottle(`chat-msg:${user.id}`, 30, 60_000);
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
    if (!body && !attachmentFileId) {
      res.status(422).json({ error: 'Tulis isi pesan atau lampirkan berkas terlebih dahulu.' });
      return;
    }
    if (body.length > 2500) {
      res.status(422).json({ error: 'Panjang pesan maksimal 2.500 karakter.' });
      return;
    }

    const canAnnounce = canUserModerateRoom(db, user, room);
    const messageType =
      b.messageType === 'announcement' && canAnnounce
        ? 'announcement'
        : attachmentFileId && !body
        ? 'attachment'
        : 'text';

    const now = new Date().toISOString();
    const msgId = crypto.randomUUID();
    db.prepare(
      `INSERT INTO chat_messages
       (id, room_id, sender_user_id, sender_name, sender_role, reply_to_message_id, message_type, body, attachment_file_id, attachment_name, attachment_mime, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      msgId,
      roomId,
      user.id,
      user.fullName,
      user.role,
      b.replyToMessageId ? String(b.replyToMessageId) : null,
      messageType,
      body || `(Lampiran: ${String(b.attachmentName || 'Berkas')})`,
      attachmentFileId,
      b.attachmentName ? String(b.attachmentName) : null,
      b.attachmentMime ? String(b.attachmentMime) : null,
      now
    );

    db.prepare('UPDATE chat_rooms SET updated_at = ? WHERE id = ?').run(now, roomId);
    db.prepare(
      `INSERT INTO chat_room_members (id, room_id, user_id, member_role, last_read_message_id, last_read_at, joined_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(room_id, user_id) DO UPDATE SET last_read_message_id = excluded.last_read_message_id, last_read_at = excluded.last_read_at`
    ).run(crypto.randomUUID(), roomId, user.id, canAnnounce ? 'moderator' : 'anggota', msgId, now, now);

    res.status(201).json({ ok: true, id: msgId, createdAt: now });
  });

  // Mark room read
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
      `INSERT INTO chat_room_members (id, room_id, user_id, member_role, last_read_message_id, last_read_at, joined_at)
       VALUES (?, ?, ?, 'anggota', ?, ?, ?)
       ON CONFLICT(room_id, user_id) DO UPDATE SET last_read_message_id = COALESCE(excluded.last_read_message_id, chat_room_members.last_read_message_id), last_read_at = excluded.last_read_at`
    ).run(crypto.randomUUID(), roomId, user.id, lastId, now, now);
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
    if (!room || !canUserModerateRoom(db, user, room)) {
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
    res.json({ ok: true, isPinned: Boolean(nextPinned) });
  });

  // Soft delete message (sender or moderator)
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
    const reason = String((req.body ?? {}).reason || (isOwner ? 'Dihapus pengirim' : 'Moderasi ruang'));
    db.prepare('UPDATE chat_messages SET deleted_at = ?, deleted_by = ?, deleted_reason = ? WHERE id = ?').run(
      new Date().toISOString(),
      user.fullName,
      reason.slice(0, 200),
      messageId
    );
    writeAuditLog(db, user, 'DELETE_CHAT_MESSAGE', 'chat_message', messageId, 'berhasil', reason);
    res.json({ ok: true });
  });

  // Report inappropriate message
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
    res.status(201).json({ ok: true, id: reportId });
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
        `SELECT cr.*, cm.body AS message_body, cm.sender_name, rm.name AS room_name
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
      db.prepare('UPDATE chat_messages SET deleted_at = ?, deleted_by = ?, deleted_reason = ? WHERE id = ?').run(
        now,
        user.fullName,
        note || 'Dihapus melalui moderasi laporan',
        String(report.message_id)
      );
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
}
