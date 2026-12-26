import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { INDONESIA_PROVINCES, PROVINCE_BY_CODE } from '../src/lib/provinces';
import { ROLE_LABELS } from '../src/lib/rbac';
import type { RoleCode } from '../src/lib/types';
import { createNotificationIdempotent, writeAuditLog } from './security';

export const DUTA_COHORT_ROLES = new Set(['duta', 'alumni']);

export function isDutaCohortRole(roleCode: string | null | undefined): boolean {
  return DUTA_COHORT_ROLES.has(String(roleCode || '').trim().toLowerCase());
}

/**
 * Resolves the active or latest Duta batch id from the database (single source of truth).
 */
export function resolveActiveDutaBatchId(db: DatabaseSync): string {
  const row = db
    .prepare(
      `SELECT id
       FROM batches
       ORDER BY
         CASE status
           WHEN 'aktif' THEN 0
           WHEN 'pendaftaran' THEN 1
           WHEN 'perencanaan' THEN 2
           ELSE 3
         END ASC,
         batch_number DESC
       LIMIT 1`
    )
    .get() as { id: string } | undefined;
  return row?.id || 'batch-3';
}

/**
 * Resolves effective batch_id according to role isolation rules:
 * - Duta / Alumni belong to a real cohort batch in `batches`.
 * - Non-Duta structural staff (`super_admin`, `wakil_super_admin`, `penanggung_jawab`,
 *   `pengurus_nasional`, `sekretariat_nasional`, `koordinator_wilayah`) use '' so they never pollute Duta batch totals.
 */
export function resolveEffectiveBatchIdForRole(
  db: DatabaseSync,
  roleCode: string | null | undefined,
  requestedBatchId?: string | null
): string {
  if (!isDutaCohortRole(roleCode)) {
    return '';
  }
  const cleanReq = String(requestedBatchId || '').trim();
  if (cleanReq) {
    const exists = db.prepare('SELECT id FROM batches WHERE id = ? LIMIT 1').get(cleanReq) as { id: string } | undefined;
    if (exists) return exists.id;
  }
  return resolveActiveDutaBatchId(db);
}

export interface DriveLinkValidationResult {
  valid: boolean;
  empty: boolean;
  normalizedUrl: string | null;
  driveFileId: string | null;
  driveAccessStatus: 'menunggu_verifikasi_manual' | 'siap_diperiksa_api' | null;
  reason: string | null;
}

/**
 * Strictly validates an HTTPS Google Drive / Google Docs link and extracts its Drive file/folder ID.
 * Never fabricates live Google Drive API accessibility checks when GOOGLE_DRIVE_API_KEY is absent.
 */
export function validateGoogleDriveDocUrl(rawUrl: unknown): DriveLinkValidationResult {
  const raw = String(rawUrl ?? '').trim();
  if (!raw) {
    return {
      valid: false,
      empty: true,
      normalizedUrl: null,
      driveFileId: null,
      driveAccessStatus: null,
      reason: null,
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return {
      valid: false,
      empty: false,
      normalizedUrl: null,
      driveFileId: null,
      driveAccessStatus: null,
      reason: 'Format URL Google Drive tidak valid.',
    };
  }

  const host = parsed.hostname.toLowerCase();
  if (parsed.protocol !== 'https:' || (host !== 'drive.google.com' && host !== 'docs.google.com')) {
    return {
      valid: false,
      empty: false,
      normalizedUrl: null,
      driveFileId: null,
      driveAccessStatus: null,
      reason: 'Tautan dokumen wajib menggunakan HTTPS dari domain drive.google.com atau docs.google.com.',
    };
  }

  const pathname = parsed.pathname || '';
  const pathMatch = /\/(?:file\/d|document\/d|spreadsheets\/d|presentation\/d|folders)\/([a-zA-Z0-9_-]{8,})/i.exec(pathname);
  const queryId = parsed.searchParams.get('id');
  const driveFileId = pathMatch?.[1] || (queryId && /^[a-zA-Z0-9_-]{8,}$/.test(queryId) ? queryId : null);

  if (!driveFileId) {
    return {
      valid: false,
      empty: false,
      normalizedUrl: null,
      driveFileId: null,
      driveAccessStatus: null,
      reason: 'Tautan Google Drive harus menunjuk ke berkas/folder valid (mis. /file/d/<ID> atau ?id=<ID>).',
    };
  }

  return {
    valid: true,
    empty: false,
    normalizedUrl: parsed.toString(),
    driveFileId,
    driveAccessStatus: process.env.GOOGLE_DRIVE_API_KEY?.trim() ? 'siap_diperiksa_api' : 'menunggu_verifikasi_manual',
    reason: null,
  };
}

/**
 * Ensures every official 38 province group room (`room-prov-XX`) exists in `chat_rooms`.
 */
export function ensureProvinceChatRoomsExist(db: DatabaseSync): void {
  const now = new Date().toISOString();
  const findRoom = db.prepare('SELECT id FROM chat_rooms WHERE id = ? LIMIT 1');
  const insRoom = db.prepare(
    `INSERT OR IGNORE INTO chat_rooms
     (id, slug, name, description, room_type, room_kind, scope_province_code, is_read_only_for_members, is_private, created_by_id, created_by_name, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'wilayah', 'group', ?, 0, 0, 'system', 'Sistem SATU DPBI', ?, ?)`
  );
  for (const prv of INDONESIA_PROVINCES) {
    const roomId = `room-prov-${prv.code}`;
    if (!findRoom.get(roomId)) {
      insRoom.run(
        roomId,
        `ruang-wilayah-${prv.code}`,
        `Grup Wilayah · ${prv.name}`,
        `Ruang koordinasi resmi Duta dan Koordinator Wilayah Provinsi ${prv.name}.`,
        prv.code,
        now,
        now
      );
    }
  }
}

/**
 * Synchronizes a user's province chat room membership atomically:
 * - Active non-alumni users with valid province_code become active members of `room-prov-<province_code>`.
 * - All stale `room-prov-*` memberships from old provinces (or for alumni / inactive users) are removed.
 */
export function syncUserRegionalChatRooms(db: DatabaseSync, userId: string): void {
  const userRow = db
    .prepare('SELECT id, role, province_code, account_status FROM users WHERE id = ? LIMIT 1')
    .get(userId) as
    | { id: string; role: string; province_code: string | null; account_status: string }
    | undefined;
  if (!userRow) return;

  ensureProvinceChatRoomsExist(db);

  const provCode = userRow.province_code ? String(userRow.province_code).trim() : '';
  const eligibleForProvRoom =
    userRow.account_status === 'aktif' &&
    userRow.role !== 'alumni' &&
    Boolean(provCode && PROVINCE_BY_CODE.has(provCode));

  if (!eligibleForProvRoom) {
    db.prepare("DELETE FROM chat_room_members WHERE user_id = ? AND room_id LIKE 'room-prov-%'").run(userRow.id);
    return;
  }

  const targetRoomId = `room-prov-${provCode}`;
  db.prepare("DELETE FROM chat_room_members WHERE user_id = ? AND room_id LIKE 'room-prov-%' AND room_id != ?").run(
    userRow.id,
    targetRoomId
  );

  const memberRole = userRow.role === 'koordinator_wilayah' ? 'moderator' : 'anggota';
  const existing = db
    .prepare('SELECT id, member_role, status FROM chat_room_members WHERE room_id = ? AND user_id = ? LIMIT 1')
    .get(targetRoomId, userRow.id) as { id: string; member_role: string; status: string } | undefined;

  if (!existing) {
    db.prepare(
      `INSERT INTO chat_room_members (id, room_id, user_id, member_role, status, joined_at)
       VALUES (?, ?, ?, ?, 'active', ?)`
    ).run(crypto.randomUUID(), targetRoomId, userRow.id, memberRole, new Date().toISOString());
  } else if (existing.member_role !== memberRole || existing.status !== 'active') {
    db.prepare(
      `UPDATE chat_room_members
       SET member_role = ?, status = 'active', kicked_at = NULL
       WHERE id = ?`
    ).run(memberRole, existing.id);
  }
}

export interface RoleStatusSyncInput {
  role?: RoleCode | string;
  accountStatus?: string;
  provinceCode?: string | null;
  bidang?: string | null;
  batchId?: string | null;
  suspendedReason?: string | null;
  lockedUntil?: string | null;
  reason?: string;
}

export interface RoleStatusSyncResult {
  userId: string;
  personnelId: string | null;
  previousRole: string;
  nextRole: string;
  previousStatus: string;
  nextStatus: string;
  previousProvinceCode: string | null;
  nextProvinceCode: string | null;
  sessionsRevoked: number;
}

/**
 * Single cross-module synchronization routine when an account's role, status, province, or cohort changes.
 * Synchronizes: `users` -> `personnel` -> `personnel_batch_history` -> `regional_chapters` -> `sessions` -> `chat_room_members` -> `notifications` -> `audit_logs`.
 */
export function syncUserAndPersonnelOnRoleOrStatusChange(
  db: DatabaseSync,
  actor: { id: string; fullName: string; role: string },
  targetUserId: string,
  input: RoleStatusSyncInput
): RoleStatusSyncResult {
  const target = db.prepare('SELECT * FROM users WHERE id = ? LIMIT 1').get(targetUserId) as Record<string, unknown> | undefined;
  if (!target) {
    throw Object.assign(new Error('Akun pengguna tidak ditemukan.'), { statusCode: 404 });
  }

  const currentRole = String(target.role);
  const currentStatus = String(target.account_status);
  const currentProv = target.province_code ? String(target.province_code) : null;

  const nextRole = input.role ? String(input.role).trim() : currentRole;
  const nextStatus = input.accountStatus ? String(input.accountStatus).trim() : currentStatus;
  const nextProv =
    input.provinceCode !== undefined
      ? (input.provinceCode ? String(input.provinceCode).trim() : null)
      : currentProv;
  const nextBidang =
    input.bidang !== undefined
      ? (input.bidang ? String(input.bidang).trim() : String(target.bidang || 'Umum'))
      : String(target.bidang || 'Umum');

  if (!ROLE_LABELS[nextRole as RoleCode]) {
    throw Object.assign(new Error('Peran pengguna tidak dikenal.'), { statusCode: 422 });
  }

  if (currentRole === 'super_admin' && (nextRole !== 'super_admin' || nextStatus !== 'aktif')) {
    writeAuditLog(db, actor, 'BLOCKED_SUPER_ADMIN_MUTATION', 'user', targetUserId, 'ditolak', `nextRole=${nextRole} nextStatus=${nextStatus}`);
    throw Object.assign(
      new Error('Akun Super Admin dilindungi penuh oleh kebijakan keamanan dan tidak dapat diturunkan perannya, ditangguhkan, atau dinonaktifkan.'),
      { statusCode: 403 }
    );
  }

  if (nextRole === 'super_admin' && currentRole !== 'super_admin' && actor.role !== 'super_admin') {
    writeAuditLog(db, actor, 'BLOCKED_SUPER_ADMIN_ELEVATION', 'user', targetUserId, 'ditolak', `actorRole=${actor.role}`);
    throw Object.assign(new Error('Hanya Super Admin yang berwenang menetapkan peran Super Admin.'), { statusCode: 403 });
  }

  if (nextRole === 'koordinator_wilayah' && (!nextProv || !PROVINCE_BY_CODE.has(nextProv))) {
    throw Object.assign(new Error('Koordinator Wilayah wajib memiliki kode provinsi penugasan yang valid (38 provinsi).'), { statusCode: 422 });
  }

  const now = new Date().toISOString();
  const reasonText =
    input.suspendedReason !== undefined
      ? (input.suspendedReason ? String(input.suspendedReason).trim() : null)
      : nextStatus === 'aktif'
      ? null
      : target.suspended_reason
      ? String(target.suspended_reason)
      : null;

  const alumniExp =
    nextRole === 'alumni' && currentRole !== 'alumni'
      ? new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString()
      : null;

  // Locate linked personnel record cleanly
  let pers = target.personnel_id
    ? (db.prepare('SELECT * FROM personnel WHERE id = ? AND soft_deleted_at IS NULL LIMIT 1').get(String(target.personnel_id)) as
        | Record<string, unknown>
        | undefined)
    : undefined;
  if (!pers && target.email) {
    pers = db
      .prepare('SELECT * FROM personnel WHERE LOWER(email) = LOWER(?) AND soft_deleted_at IS NULL LIMIT 1')
      .get(String(target.email)) as Record<string, unknown> | undefined;
  }

  const spName = `sync_role_${crypto.randomBytes(4).toString('hex')}`;
  db.exec(`SAVEPOINT ${spName};`);
  try {
    let effectiveBatchId = target.batch_id ? String(target.batch_id) : '';
    if (input.batchId !== undefined) {
      effectiveBatchId = resolveEffectiveBatchIdForRole(db, nextRole, input.batchId);
    } else if (nextRole !== currentRole) {
      if (!isDutaCohortRole(nextRole)) {
        effectiveBatchId = '';
      } else if (!effectiveBatchId) {
        effectiveBatchId = resolveActiveDutaBatchId(db);
      }
    }

    db.prepare(
      `UPDATE users SET
        account_status = ?,
        role = ?,
        province_code = ?,
        bidang = ?,
        batch_id = ?,
        suspended_reason = ?,
        locked_until = CASE WHEN ? = 'aktif' THEN NULL ELSE COALESCE(?, locked_until) END,
        alumni_access_expires_at = CASE WHEN ? IS NOT NULL THEN ? ELSE alumni_access_expires_at END,
        personnel_id = COALESCE(personnel_id, ?)
       WHERE id = ?`
    ).run(
      nextStatus,
      nextRole,
      nextProv,
      nextBidang,
      effectiveBatchId || null,
      reasonText,
      nextStatus,
      input.lockedUntil ?? null,
      alumniExp,
      alumniExp,
      pers ? String(pers.id) : null,
      targetUserId
    );

    let sessionsRevoked = 0;
    if (nextStatus !== currentStatus || nextRole !== currentRole || nextProv !== currentProv) {
      const delRes = db.prepare('DELETE FROM sessions WHERE user_id = ?').run(targetUserId) as { changes?: number };
      sessionsRevoked = Number(delRes?.changes || 0);
    }

    if (pers) {
      const persId = String(pers.id);
      const nextPersStatus =
        nextStatus === 'aktif'
          ? nextRole === 'alumni'
            ? 'alumni'
            : 'aktif'
          : nextStatus === 'alumni_terbatas'
          ? 'alumni'
          : 'nonaktif';

      const prevPersBatch = pers.batch_id ? String(pers.batch_id) : '';
      const persBatchId =
        input.batchId !== undefined
          ? resolveEffectiveBatchIdForRole(db, nextRole, input.batchId)
          : nextRole !== currentRole
          ? isDutaCohortRole(nextRole)
            ? (prevPersBatch || resolveActiveDutaBatchId(db))
            : ''
          : prevPersBatch;

      const nextPosTitle =
        nextRole !== currentRole
          ? ROLE_LABELS[nextRole as RoleCode] || String(pers.position_title || nextRole)
          : String(pers.position_title || ROLE_LABELS[nextRole as RoleCode] || nextRole);

      db.prepare(
        `UPDATE personnel SET
          user_id = COALESCE(user_id, ?),
          role_code = ?,
          position_title = ?,
          bidang = ?,
          province_code = COALESCE(?, province_code),
          assignment_province_code = COALESCE(?, assignment_province_code),
          personnel_status = ?,
          batch_id = ?,
          updated_at = ?
         WHERE id = ?`
      ).run(
        targetUserId,
        nextRole,
        nextPosTitle,
        nextBidang,
        nextProv,
        nextProv,
        nextPersStatus,
        persBatchId,
        now,
        persId
      );

      if (persBatchId !== prevPersBatch) {
        db.prepare('UPDATE personnel_batch_history SET ended_at = ? WHERE personnel_id = ? AND ended_at IS NULL').run(now, persId);
        if (persBatchId) {
          db.prepare(
            `INSERT INTO personnel_batch_history (id, personnel_id, from_batch_id, to_batch_id, role_in_batch, action, reason, actor_name, started_at, created_at)
             VALUES (?, ?, ?, ?, ?, 'SINKRON_PERAN', ?, ?, ?, ?)`
          ).run(
            crypto.randomUUID(),
            persId,
            prevPersBatch || null,
            persBatchId,
            nextRole,
            input.reason || `Sinkronisasi peran ke ${ROLE_LABELS[nextRole as RoleCode] || nextRole}`,
            actor.fullName,
            now,
            now
          );
        }
      }
    }

    // Synchronize regional_chapters coordinator assignment when Koordinator Wilayah changes province/role/status
    const persIdForChapter = pers ? String(pers.id) : null;
    if (currentRole === 'koordinator_wilayah' && currentProv && (nextRole !== 'koordinator_wilayah' || nextStatus !== 'aktif' || nextProv !== currentProv)) {
      if (persIdForChapter) {
        db.prepare(
          `UPDATE regional_chapters
           SET coordinator_personnel_id = NULL, coordinator_name = NULL, updated_at = ?
           WHERE province_code = ? AND coordinator_personnel_id = ?`
        ).run(now, currentProv, persIdForChapter);
      }
    }

    if (nextRole === 'koordinator_wilayah' && nextStatus === 'aktif' && nextProv) {
      const chap = db
        .prepare('SELECT coordinator_personnel_id, status FROM regional_chapters WHERE province_code = ? LIMIT 1')
        .get(nextProv) as { coordinator_personnel_id: string | null; status: string } | undefined;
      if (chap && (!chap.coordinator_personnel_id || chap.coordinator_personnel_id === persIdForChapter)) {
        db.prepare(
          `UPDATE regional_chapters
           SET coordinator_personnel_id = COALESCE(?, coordinator_personnel_id),
               coordinator_name = ?,
               status = CASE WHEN status = 'belum_terbentuk' THEN 'aktif' ELSE status END,
               updated_at = ?
           WHERE province_code = ?`
        ).run(persIdForChapter, String(target.full_name), now, nextProv);
      }
    }

    // Synchronize province chat room memberships strictly
    syncUserRegionalChatRooms(db, targetUserId);

    // Notify target user when active or changed cleanly
    if (nextRole !== currentRole || nextStatus !== currentStatus || nextProv !== currentProv) {
      createNotificationIdempotent(db, {
        userId: targetUserId,
        title: 'Pembaruan Peran & Status Akun SATU DPBI',
        message: `Peran (${ROLE_LABELS[nextRole as RoleCode] || nextRole}), status (${nextStatus}), atau wilayah penugasan Anda telah diperbarui oleh ${actor.fullName}.`,
        category: 'sistem',
        targetPath: '/profil',
        eventKey: `role-sync:${targetUserId}:${nextRole}:${nextStatus}:${nextProv || 'nas'}:${now.slice(0, 16)}`,
      });
    }

    db.exec(`RELEASE SAVEPOINT ${spName};`);

    return {
      userId: targetUserId,
      personnelId: pers ? String(pers.id) : null,
      previousRole: currentRole,
      nextRole,
      previousStatus: currentStatus,
      nextStatus,
      previousProvinceCode: currentProv,
      nextProvinceCode: nextProv,
      sessionsRevoked,
    };
  } catch (err) {
    db.exec(`ROLLBACK TO SAVEPOINT ${spName};`);
    db.exec(`RELEASE SAVEPOINT ${spName};`);
    throw err;
  }
}
