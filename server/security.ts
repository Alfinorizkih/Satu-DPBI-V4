import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { getDb, IS_DEMO_MODE, PRIVATE_STORAGE_DIR } from './db';
import { hasPermission, hasScopedPermission, resolveEffectivePermissions, ROLE_LABELS } from '../src/lib/rbac';
import type {
  AuthUser,
  DelegationRecord,
  ModuleCode,
  PermissionAction,
  RoleCode,
  TemporaryPermissionRecord,
} from '../src/lib/types';
import { PROVINCE_BY_CODE } from '../src/lib/provinces';

const SESSION_COOKIE_NAME = IS_DEMO_MODE ? 'satu_dpbi_demo_sid' : 'satu_dpbi_sid';
const TRUSTED_DEVICE_COOKIE_NAME = IS_DEMO_MODE ? 'satu_dpbi_demo_td' : 'satu_dpbi_td';
const OTP_CHALLENGE_COOKIE_NAME = IS_DEMO_MODE ? 'satu_dpbi_demo_otp' : 'satu_dpbi_otp';
const EPHEMERAL_OTP_SECRET = crypto.randomBytes(32).toString('hex');
const LOGIN_ATTEMPTS = new Map<string, { count: number; lockedUntil: number; lastAttemptAt: number }>();
const GENERIC_THROTTLES = new Map<string, number[]>();

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const [salt, key] = storedHash.split(':');
  if (!salt || !key) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const storedBuf = Buffer.from(key, 'hex');
  if (derived.length !== storedBuf.length) return false;
  return crypto.timingSafeEqual(derived, storedBuf);
}

export function sha256(input: string | Buffer): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}

export function checkLoginThrottle(key: string): { allowed: boolean; retryAfterSec: number } {
  const rec = LOGIN_ATTEMPTS.get(key);
  if (!rec) return { allowed: true, retryAfterSec: 0 };
  const now = Date.now();
  if (rec.lockedUntil > now) {
    return { allowed: false, retryAfterSec: Math.ceil((rec.lockedUntil - now) / 1000) };
  }
  if ((rec.lockedUntil > 0 && now - rec.lockedUntil > 5 * 60 * 1000) || now - rec.lastAttemptAt > 15 * 60 * 1000) {
    LOGIN_ATTEMPTS.delete(key);
  }
  return { allowed: true, retryAfterSec: 0 };
}

export function recordLoginFailure(key: string): void {
  const now = Date.now();
  const rec = LOGIN_ATTEMPTS.get(key) ?? { count: 0, lockedUntil: 0, lastAttemptAt: now };
  rec.count += 1;
  rec.lastAttemptAt = now;
  if (rec.count >= 5) {
    rec.lockedUntil = now + Math.min(15 * 60 * 1000, rec.count * 30 * 1000);
  }
  LOGIN_ATTEMPTS.set(key, rec);
}

export function clearLoginFailures(key: string): void {
  LOGIN_ATTEMPTS.delete(key);
}

export function checkGenericThrottle(
  bucketKey: string,
  maxHits: number,
  windowMs: number
): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  const prev = GENERIC_THROTTLES.get(bucketKey) ?? [];
  const active = prev.filter((ts) => now - ts < windowMs);
  if (active.length >= maxHits) {
    const oldest = active[0] ?? now;
    const retryAfterSec = Math.max(1, Math.ceil((windowMs - (now - oldest)) / 1000));
    GENERIC_THROTTLES.set(bucketKey, active);
    return { allowed: false, retryAfterSec };
  }
  active.push(now);
  GENERIC_THROTTLES.set(bucketKey, active);
  return { allowed: true, retryAfterSec: 0 };
}

export function getSessionPolicy(db: DatabaseSync): { ttlHours: number; idleMinutes: number } {
  const rows = db
    .prepare("SELECT key, value FROM system_settings WHERE key IN ('session_ttl_hours', 'idle_timeout_minutes')")
    .all() as { key: string; value: string }[];
  const map = new Map(rows.map((r) => [r.key, r.value]));
  // Hard maximum 24 hours per institutional security policy
  const ttlHours = Math.max(1, Math.min(24, Number(map.get('session_ttl_hours') ?? 24) || 24));
  const idleMinutes = Math.max(5, Math.min(480, Number(map.get('idle_timeout_minutes') ?? 45) || 45));
  return { ttlHours, idleMinutes };
}

export function createSession(
  db: DatabaseSync,
  userId: string,
  deviceLabel: string,
  ipAddress: string
): { rawToken: string; sessionId: string; expiresAt: string } {
  const { ttlHours } = getSessionPolicy(db);
  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = sha256(rawToken);
  const sessionId = crypto.randomUUID();
  const now = new Date();
  const expiresAt = new Date(now.getTime() + ttlHours * 60 * 60 * 1000).toISOString();

  db.prepare(
    `INSERT INTO sessions (id, user_id, token_hash, device_label, ip_address, expires_at, created_at, last_seen_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(sessionId, userId, tokenHash, deviceLabel, ipAddress, expiresAt, now.toISOString(), now.toISOString());

  return { rawToken, sessionId, expiresAt };
}

export function rotateSession(
  db: DatabaseSync,
  oldSessionId: string | undefined,
  userId: string,
  deviceLabel: string,
  ipAddress: string
): { rawToken: string; sessionId: string; expiresAt: string } {
  if (oldSessionId) {
    db.prepare('DELETE FROM sessions WHERE id = ?').run(oldSessionId);
  }
  return createSession(db, userId, deviceLabel, ipAddress);
}

function resolveCookieOptions(maxAgeMs?: number) {
  const rawSameSite = (process.env.COOKIE_SAMESITE || 'lax').toLowerCase();
  const sameSite: 'lax' | 'none' | 'strict' =
    rawSameSite === 'none' || rawSameSite === 'strict' ? rawSameSite : 'lax';
  const secure =
    sameSite === 'none'
      ? process.env.ALLOW_INSECURE_COOKIE !== 'true'
      : process.env.NODE_ENV === 'production' && process.env.ALLOW_INSECURE_COOKIE !== 'true';
  const domain = process.env.COOKIE_DOMAIN?.trim() || undefined;
  return {
    httpOnly: true,
    sameSite,
    secure,
    path: '/',
    ...(domain ? { domain } : {}),
    ...(maxAgeMs !== undefined ? { maxAge: maxAgeMs } : {}),
  };
}

export function setSessionCookie(res: Response, rawToken: string, maxAgeMs = 24 * 60 * 60 * 1000): void {
  res.cookie(SESSION_COOKIE_NAME, rawToken, resolveCookieOptions(maxAgeMs));
}

export function clearSessionCookie(res: Response): void {
  const opts = resolveCookieOptions();
  res.clearCookie(SESSION_COOKIE_NAME, opts);
}

export function setTrustedDeviceCookie(res: Response, rawToken: string, maxAgeMs = 30 * 24 * 60 * 60 * 1000): void {
  res.cookie(TRUSTED_DEVICE_COOKIE_NAME, rawToken, resolveCookieOptions(maxAgeMs));
}

export function clearTrustedDeviceCookie(res: Response): void {
  const opts = resolveCookieOptions();
  res.clearCookie(TRUSTED_DEVICE_COOKIE_NAME, opts);
}

export function getTrustedDeviceTokenFromReq(req: Request): string | null {
  const fromCookie = req.cookies?.[TRUSTED_DEVICE_COOKIE_NAME];
  if (typeof fromCookie === 'string' && fromCookie.length >= 32) {
    return fromCookie;
  }
  return null;
}

export interface OtpChallengeCookiePayload {
  challengeId: string;
  adminAccessOnly: boolean;
  allowTrustDevice: boolean;
  maskedEmail: string;
  sandboxOtpPreview?: string;
}

function getOtpSigningKey(db: DatabaseSync): string {
  const envSecret = (process.env.OTP_COOKIE_SECRET || process.env.SESSION_SECRET || '').trim();
  if (envSecret) return envSecret;
  try {
    const existing = db
      .prepare("SELECT value FROM system_settings WHERE key = 'otp_cookie_secret'")
      .get() as { value?: string } | undefined;
    if (existing?.value && existing.value.length >= 32) {
      return existing.value;
    }
    const generated = crypto.randomBytes(32).toString('hex');
    db.prepare(
      'INSERT INTO system_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO NOTHING'
    ).run('otp_cookie_secret', generated, new Date().toISOString());
    const after = db
      .prepare("SELECT value FROM system_settings WHERE key = 'otp_cookie_secret'")
      .get() as { value?: string } | undefined;
    return after?.value || generated;
  } catch {
    return EPHEMERAL_OTP_SECRET;
  }
}

export function setOtpChallengeCookie(
  res: Response,
  db: DatabaseSync,
  payload: OtpChallengeCookiePayload,
  maxAgeMs = 10 * 60 * 1000
): void {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', getOtpSigningKey(db)).update(encoded).digest('base64url');
  res.cookie(OTP_CHALLENGE_COOKIE_NAME, `${encoded}.${sig}`, resolveCookieOptions(maxAgeMs));
}

export function clearOtpChallengeCookie(res: Response): void {
  res.clearCookie(OTP_CHALLENGE_COOKIE_NAME, resolveCookieOptions());
}

export function getOtpChallengeCookie(req: Request, db: DatabaseSync): OtpChallengeCookiePayload | null {
  const raw = req.cookies?.[OTP_CHALLENGE_COOKIE_NAME];
  if (typeof raw !== 'string' || !raw.includes('.')) return null;
  const [encoded, sig] = raw.split('.');
  if (!encoded || !sig) return null;
  const expectedSig = crypto.createHmac('sha256', getOtpSigningKey(db)).update(encoded).digest('base64url');
  const sigBuf = Buffer.from(sig, 'utf8');
  const expBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as OtpChallengeCookiePayload;
    if (!parsed || typeof parsed.challengeId !== 'string' || !parsed.challengeId) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function createTrustedDevice(
  db: DatabaseSync,
  userId: string,
  deviceLabel: string,
  ipAddress: string,
  userAgent: string,
  ttlDays = 30
): { id: string; rawToken: string; expiresAt: string } {
  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = sha256(rawToken);
  const id = crypto.randomUUID();
  const now = new Date();
  const expiresAt = new Date(now.getTime() + ttlDays * 24 * 60 * 60 * 1000).toISOString();
  db.prepare(
    `INSERT INTO trusted_devices (id, user_id, token_hash, device_label, ip_address, user_agent, expires_at, revoked_at, last_used_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`
  ).run(
    id,
    userId,
    tokenHash,
    deviceLabel.slice(0, 100) || 'Perangkat Super Admin',
    ipAddress.slice(0, 64) || '127.0.0.1',
    userAgent.slice(0, 200),
    expiresAt,
    now.toISOString(),
    now.toISOString()
  );
  return { id, rawToken, expiresAt };
}

export function verifyTrustedDevice(
  db: DatabaseSync,
  userId: string,
  rawToken: string | null
): { id: string; deviceLabel: string; expiresAt: string } | null {
  if (!rawToken || rawToken.length < 32) return null;
  const row = db
    .prepare(
      `SELECT id, device_label, expires_at, revoked_at
       FROM trusted_devices
       WHERE user_id = ? AND token_hash = ? LIMIT 1`
    )
    .get(userId, sha256(rawToken)) as
    | { id: string; device_label: string; expires_at: string; revoked_at: string | null }
    | undefined;
  if (!row || row.revoked_at) return null;
  if (Date.parse(row.expires_at) <= Date.now()) return null;
  db.prepare('UPDATE trusted_devices SET last_used_at = ? WHERE id = ?').run(new Date().toISOString(), row.id);
  return { id: row.id, deviceLabel: row.device_label, expiresAt: row.expires_at };
}

export function getSessionTokenFromReq(req: Request): string | null {
  const fromCookie = req.cookies?.[SESSION_COOKIE_NAME];
  if (typeof fromCookie === 'string' && fromCookie.length >= 32) {
    return fromCookie;
  }
  const auth = req.headers.authorization;
  if (auth && auth.startsWith('Bearer ')) {
    return auth.slice(7).trim();
  }
  return null;
}

export function hydrateAuthUser(db: DatabaseSync, userRow: Record<string, unknown>): AuthUser {
  const role = userRow.role as RoleCode;
  const userId = String(userRow.id);
  const nowIso = new Date().toISOString();
  const delegationsRows = db
    .prepare(
      `SELECT id, delegate_user_id, delegate_name, grantor_user_id, grantor_name,
              module, action, province_code, starts_at, ends_at, reason, status
       FROM delegations
       WHERE delegate_user_id = ? AND status = 'aktif'`
    )
    .all(userId) as Record<string, unknown>[];

  const activeDelegations: DelegationRecord[] = delegationsRows.map((d) => ({
    id: String(d.id),
    delegateUserId: String(d.delegate_user_id),
    delegateName: String(d.delegate_name),
    grantorUserId: String(d.grantor_user_id),
    grantorName: String(d.grantor_name),
    module: d.module as ModuleCode,
    action: d.action as PermissionAction,
    provinceCode: d.province_code ? String(d.province_code) : null,
    startsAt: String(d.starts_at),
    endsAt: String(d.ends_at),
    reason: String(d.reason),
    status: d.status as 'aktif' | 'dicabut' | 'kedaluwarsa',
  }));

  let temporaryPermissions: TemporaryPermissionRecord[] = [];
  try {
    const tempRows = db
      .prepare(
        `SELECT id, user_id, user_name, module_code, action_code, province_code, reason, granted_by_id, granted_by_name, starts_at, expires_at, revoked_at
         FROM temporary_permissions
         WHERE user_id = ? AND status = 'aktif' AND revoked_at IS NULL AND expires_at > ? AND starts_at <= ?`
      )
      .all(userId, nowIso, nowIso) as Record<string, unknown>[];
    temporaryPermissions = tempRows.map((t) => ({
      id: String(t.id),
      userId: String(t.user_id),
      userName: t.user_name ? String(t.user_name) : undefined,
      module: t.module_code as ModuleCode,
      action: t.action_code as PermissionAction,
      provinceCode: t.province_code ? String(t.province_code) : null,
      reason: String(t.reason || ''),
      grantedById: String(t.granted_by_id || ''),
      grantedByName: String(t.granted_by_name || ''),
      startsAt: String(t.starts_at),
      expiresAt: String(t.expires_at),
      revokedAt: t.revoked_at ? String(t.revoked_at) : null,
    }));
  } catch {
    temporaryPermissions = [];
  }

  const permissions = resolveEffectivePermissions(role, activeDelegations);
  for (const tp of temporaryPermissions) {
    if (permissions[tp.module] && !permissions[tp.module].includes(tp.action)) {
      permissions[tp.module].push(tp.action);
    }
  }

  const provCode = userRow.province_code ? String(userRow.province_code) : null;
  const provName = provCode ? PROVINCE_BY_CODE.get(provCode)?.name ?? provCode : null;
  const rawDensity = String(userRow.preferred_density || 'nyaman');
  const preferredDensity = (['nyaman', 'kompak', 'cetak'].includes(rawDensity) ? rawDensity : 'nyaman') as
    | 'nyaman'
    | 'kompak'
    | 'cetak';

  return {
    id: userId,
    email: String(userRow.email),
    fullName: String(userRow.full_name),
    role,
    roleLabel: ROLE_LABELS[role] ?? role,
    bidang: userRow.bidang ? String(userRow.bidang) : null,
    provinceCode: provCode,
    provinceName: provName,
    batchId: userRow.batch_id ? String(userRow.batch_id) : null,
    personnelId: userRow.personnel_id ? String(userRow.personnel_id) : null,
    avatarFileId: userRow.avatar_file_id ? String(userRow.avatar_file_id) : null,
    accountStatus: userRow.account_status as AuthUser['accountStatus'],
    alumniAccessExpiresAt: userRow.alumni_access_expires_at
      ? String(userRow.alumni_access_expires_at)
      : null,
    preferredDensity,
    permissions,
    activeDelegations,
    temporaryPermissions,
  };
}

export interface AuthenticatedRequest extends Request {
  authUser?: AuthUser;
  sessionId?: string;
}

export function resolveOptionalAuth(
  req: AuthenticatedRequest,
  res: Response
): {
  user: AuthUser;
  sessionId: string;
  expiresAt: string;
  idleMinutes: number;
  expiredReason?: 'expired' | 'idle' | 'pending' | 'inactive';
} | { user: null; expiredReason: 'expired' | 'idle' | 'pending' | 'inactive' } | null {
  const token = getSessionTokenFromReq(req);
  if (!token) return null;

  const db = getDb();
  const tokenHash = sha256(token);
  const row = db
    .prepare(
      `SELECT s.id AS session_id, s.expires_at, s.last_seen_at, s.created_at, u.*
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ?`
    )
    .get(tokenHash) as Record<string, unknown> | undefined;

  if (!row) {
    clearSessionCookie(res);
    return { user: null, expiredReason: 'expired' };
  }

  const { idleMinutes } = getSessionPolicy(db);
  const nowMs = Date.now();
  const expiresAtStr = String(row.expires_at);
  const lastSeenMs = Date.parse(String(row.last_seen_at || row.created_at));

  if (Date.parse(expiresAtStr) < nowMs) {
    db.prepare('DELETE FROM sessions WHERE id = ?').run(String(row.session_id));
    clearSessionCookie(res);
    return { user: null, expiredReason: 'expired' };
  }

  if (Number.isFinite(lastSeenMs) && nowMs - lastSeenMs > idleMinutes * 60 * 1000) {
    db.prepare('DELETE FROM sessions WHERE id = ?').run(String(row.session_id));
    clearSessionCookie(res);
    return { user: null, expiredReason: 'idle' };
  }

  if (['menunggu_persetujuan', 'menunggu_aktivasi', 'menunggu_verifikasi', 'belum_diundang'].includes(String(row.account_status))) {
    return { user: null, expiredReason: 'pending' };
  }

  if (['nonaktif', 'terkunci', 'ditangguhkan', 'dibatalkan'].includes(String(row.account_status))) {
    clearSessionCookie(res);
    return { user: null, expiredReason: 'inactive' };
  }

  if (row.locked_until && Number.isFinite(Date.parse(String(row.locked_until))) && Date.parse(String(row.locked_until)) > nowMs) {
    clearSessionCookie(res);
    return { user: null, expiredReason: 'inactive' };
  }

  if (row.role === 'alumni' && row.alumni_access_expires_at) {
    if (Date.parse(String(row.alumni_access_expires_at)) < nowMs) {
      return { user: null, expiredReason: 'inactive' };
    }
  }

  db.prepare('UPDATE sessions SET last_seen_at = ? WHERE id = ?').run(
    new Date().toISOString(),
    String(row.session_id)
  );

  return {
    sessionId: String(row.session_id),
    expiresAt: expiresAtStr,
    idleMinutes,
    user: hydrateAuthUser(db, row),
  };
}

export function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const token = getSessionTokenFromReq(req);
  if (!token) {
    res.status(401).json({ error: 'Sesi tidak ditemukan. Silakan masuk terlebih dahulu.', code: 401 });
    return;
  }

  const db = getDb();
  const tokenHash = sha256(token);
  const row = db
    .prepare(
      `SELECT s.id AS session_id, s.expires_at, s.last_seen_at, s.created_at, u.*
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ?`
    )
    .get(tokenHash) as Record<string, unknown> | undefined;

  if (!row) {
    clearSessionCookie(res);
    res.status(419).json({ error: 'Sesi Anda tidak valid atau telah dicabut. Silakan masuk kembali.', code: 419 });
    return;
  }

  const { idleMinutes } = getSessionPolicy(db);
  const nowMs = Date.now();
  const lastSeenMs = Date.parse(String(row.last_seen_at || row.created_at));

  if (Date.parse(String(row.expires_at)) < nowMs) {
    db.prepare('DELETE FROM sessions WHERE id = ?').run(String(row.session_id));
    clearSessionCookie(res);
    res.status(419).json({ error: 'Sesi Anda telah kedaluwarsa. Silakan masuk kembali.', code: 419 });
    return;
  }

  if (Number.isFinite(lastSeenMs) && nowMs - lastSeenMs > idleMinutes * 60 * 1000) {
    db.prepare('DELETE FROM sessions WHERE id = ?').run(String(row.session_id));
    clearSessionCookie(res);
    res.status(419).json({ error: 'Sesi diakhiri otomatis karena tidak ada aktivitas sesuai kebijakan keamanan.', code: 419 });
    return;
  }

  if (['menunggu_persetujuan', 'menunggu_aktivasi', 'menunggu_verifikasi', 'belum_diundang'].includes(String(row.account_status))) {
    res.status(403).json({
      error: 'Akun Anda belum aktif atau masih menunggu verifikasi Sekretariat Nasional.',
      code: 403,
      accountStatus: String(row.account_status),
    });
    return;
  }

  if (['nonaktif', 'terkunci', 'ditangguhkan', 'dibatalkan'].includes(String(row.account_status))) {
    clearSessionCookie(res);
    res.status(403).json({ error: 'Akun dinonaktifkan atau terkunci oleh administrator.', code: 403 });
    return;
  }

  if (row.locked_until && Number.isFinite(Date.parse(String(row.locked_until))) && Date.parse(String(row.locked_until)) > nowMs) {
    clearSessionCookie(res);
    res.status(403).json({ error: 'Akun sedang terkunci sementara oleh administrator.', code: 403 });
    return;
  }

  if (row.role === 'alumni' && row.alumni_access_expires_at) {
    if (Date.parse(String(row.alumni_access_expires_at)) < nowMs) {
      res.status(403).json({
        error: 'Masa akses arsip Alumni 30 hari telah berakhir. Hubungi Sekretariat Nasional untuk perpanjangan resmi.',
        code: 403,
      });
      return;
    }
  }

  db.prepare('UPDATE sessions SET last_seen_at = ? WHERE id = ?').run(
    new Date().toISOString(),
    String(row.session_id)
  );

  req.sessionId = String(row.session_id);
  req.authUser = hydrateAuthUser(db, row);
  next();
}

export function requireSafeOrigin(req: Request, res: Response, next: NextFunction): void {
  if (req.path.startsWith('/v1/') || ['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
    next();
    return;
  }
  const allowedOrigins = (process.env.CORS_ALLOWED_ORIGINS || '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);
  const origin = req.headers.origin;
  const referer = req.headers.referer;
  const host = req.headers.host;

  if (origin) {
    if (allowedOrigins.includes(origin)) {
      next();
      return;
    }
    try {
      const originHost = new URL(origin).host;
      if (host && originHost === host) {
        next();
        return;
      }
      res.status(403).json({ error: 'Permintaan lintas origin (CSRF) ditolak.', code: 403 });
      return;
    } catch {
      res.status(400).json({ error: 'Header Origin tidak valid.', code: 400 });
      return;
    }
  }

  if (referer && host) {
    try {
      const refererUrl = new URL(referer);
      const refererOriginAllowed = allowedOrigins.includes(refererUrl.origin);
      if (refererUrl.host === host || refererOriginAllowed) {
        next();
        return;
      }
      res.status(403).json({ error: 'Referer tidak sesuai origin aplikasi.', code: 403 });
      return;
    } catch {
      res.status(400).json({ error: 'Header Referer tidak valid.', code: 400 });
      return;
    }
  }

  const xRequestedWith = req.headers['x-requested-with'];
  if (xRequestedWith === 'SATU-DPBI') {
    next();
    return;
  }
  next();
}

export function requirePermission(module: ModuleCode, action: PermissionAction) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    const user = req.authUser;
    if (!user) {
      res.status(401).json({ error: 'Autentikasi diperlukan.', code: 401 });
      return;
    }
    if (!hasPermission(user.permissions, module, action)) {
      res.status(403).json({
        error: `Akses ditolak: Anda tidak memiliki izin '${action}' pada modul '${module}'.`,
        code: 403,
      });
      return;
    }
    next();
  };
}

export function requireSuperAdmin(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const user = req.authUser;
  if (!user) {
    res.status(401).json({ error: 'Autentikasi diperlukan.', code: 401 });
    return;
  }
  if (user.role !== 'super_admin') {
    res.status(403).json({ error: 'Akses eksklusif Super Admin SATU DPBI.', code: 403 });
    return;
  }
  next();
}

export function hasScopedUserPermission(
  user: AuthUser,
  module: ModuleCode,
  action: PermissionAction,
  targetProvinceCode?: string | null
): boolean {
  return hasScopedPermission(
    user.role,
    user.activeDelegations,
    module,
    action,
    targetProvinceCode,
    user.provinceCode
  );
}

export function canAccessStoredFile(
  db: DatabaseSync,
  user: AuthUser,
  fileId: string
): { exists: boolean; allowed: boolean; file?: Record<string, unknown> } {
  const file = db
    .prepare('SELECT id, original_name, stored_name, mime_type, size_bytes, module, uploaded_by FROM stored_files WHERE id = ?')
    .get(fileId) as Record<string, unknown> | undefined;

  if (!file) {
    return { exists: false, allowed: false };
  }

  if (String(file.uploaded_by) === user.id) {
    return { exists: true, allowed: true, file };
  }

  const mod = String(file.module || '');
  if (mod === 'province_logo' || mod === 'public_media') {
    return { exists: true, allowed: true, file };
  }

  if (mod === 'obrolan_organisasi') {
    const msgs = db
      .prepare(
        `SELECT r.id AS room_id, r.room_kind, r.is_private, r.scope_province_code
         FROM chat_messages m
         JOIN chat_rooms r ON r.id = m.room_id
         WHERE m.attachment_file_id = ? AND m.deleted_at IS NULL AND COALESCE(m.publish_status, 'published') = 'published'`
      )
      .all(fileId) as { room_id: string; room_kind: string; is_private: number; scope_province_code: string | null }[];

    for (const r of msgs) {
      const member = db
        .prepare("SELECT 1 FROM chat_room_members WHERE room_id = ? AND user_id = ? AND status = 'active' LIMIT 1")
        .get(r.room_id, user.id);
      if (member) {
        return { exists: true, allowed: true, file };
      }
      // For DM or private rooms, ONLY active participants (or uploader checked above) may access — never admins
      if (r.room_kind === 'dm' || Number(r.is_private || 0) === 1) {
        continue;
      }
      if (r.room_kind === 'channel') {
        return { exists: true, allowed: true, file };
      }
      if (r.room_kind === 'group') {
        if (['super_admin', 'wakil_super_admin', 'penanggung_jawab', 'sekretariat_nasional', 'pengurus_nasional'].includes(user.role)) {
          return { exists: true, allowed: true, file };
        }
        if (!r.scope_province_code || (user.provinceCode && user.provinceCode === r.scope_province_code)) {
          return { exists: true, allowed: true, file };
        }
      }
    }
    return { exists: true, allowed: false, file };
  }

  if (['super_admin', 'wakil_super_admin', 'penanggung_jawab'].includes(user.role)) {
    return { exists: true, allowed: true, file };
  }

  if (mod === 'dokumen_batch_zip') {
    if (user.role === 'sekretariat_nasional') {
      return { exists: true, allowed: true, file };
    }
    const batchOwner = db
      .prepare('SELECT 1 FROM document_batches WHERE zip_file_id = ? AND created_by_id = ? LIMIT 1')
      .get(fileId, user.id);
    return { exists: true, allowed: Boolean(batchOwner), file };
  }

  if (mod === 'dokumen_resmi') {
    const offDoc = db
      .prepare(
        `SELECT od.id, od.status, od.private_scope, od.province_code, od.issuer_user_id, od.owner_user_id, od.signer_user_id
         FROM official_documents od
         WHERE od.active_file_id = ?
            OR od.final_file_id = ?
            OR EXISTS (SELECT 1 FROM document_versions dv WHERE dv.document_id = od.id AND dv.file_id = ?)
            OR EXISTS (SELECT 1 FROM document_attachments da WHERE da.document_id = od.id AND da.file_id = ?)
         LIMIT 1`
      )
      .get(fileId, fileId, fileId, fileId) as
      | {
          id: string;
          status: string;
          private_scope: string;
          province_code: string | null;
          issuer_user_id: string;
          owner_user_id: string | null;
          signer_user_id: string | null;
        }
      | undefined;

    if (offDoc) {
      if (
        offDoc.issuer_user_id === user.id ||
        offDoc.owner_user_id === user.id ||
        offDoc.signer_user_id === user.id
      ) {
        return { exists: true, allowed: true, file };
      }
      if (['pengurus_nasional', 'sekretariat_nasional'].includes(user.role) && offDoc.private_scope !== 'rahasia') {
        return { exists: true, allowed: true, file };
      }
      if (
        user.role === 'koordinator_wilayah' &&
        user.provinceCode &&
        offDoc.province_code === user.provinceCode &&
        offDoc.private_scope !== 'rahasia' &&
        offDoc.private_scope !== 'pribadi'
      ) {
        return { exists: true, allowed: true, file };
      }
      if (offDoc.status === 'diterbitkan' && offDoc.private_scope === 'organisasi') {
        return { exists: true, allowed: true, file };
      }
      return { exists: true, allowed: false, file };
    }
    if (['pengurus_nasional', 'sekretariat_nasional'].includes(user.role)) {
      return { exists: true, allowed: true, file };
    }
    return { exists: true, allowed: false, file };
  }

  if (['pengurus_nasional', 'sekretariat_nasional'].includes(user.role) && mod !== 'perlindungan_rahasia') {
    return { exists: true, allowed: true, file };
  }

  if (mod === 'support_ticket') {
    if (user.role === 'penanggung_jawab') {
      return { exists: true, allowed: true, file };
    }
    const ticketAccess = db
      .prepare(
        `SELECT 1 FROM support_tickets st
         LEFT JOIN ticket_messages tm ON tm.ticket_id = st.id
         WHERE (st.screenshot_file_id = ? OR st.video_file_id = ? OR tm.attachment_file_id = ?)
           AND (st.user_id = ? OR st.assigned_to_id = ? OR tm.sender_user_id = ?)
         LIMIT 1`
      )
      .get(fileId, fileId, fileId, user.id, user.id, user.id);
    if (ticketAccess) {
      return { exists: true, allowed: true, file };
    }
  }

  const directGrant = db
    .prepare('SELECT 1 FROM file_access_grants WHERE file_id = ? AND user_id = ?')
    .get(fileId, user.id);
  if (directGrant) {
    return { exists: true, allowed: true, file };
  }

  const doc = db
    .prepare('SELECT access_level FROM documents WHERE file_id = ? LIMIT 1')
    .get(fileId) as { access_level: string } | undefined;
  if (doc) {
    if (doc.access_level === 'internal_semua') {
      return { exists: true, allowed: true, file };
    }
    if (doc.access_level === 'koordinator_ke_atas' && user.role !== 'duta' && user.role !== 'alumni') {
      return { exists: true, allowed: true, file };
    }
  }

  if (user.role === 'koordinator_wilayah' && user.provinceCode) {
    const prov = user.provinceCode;
    const inGrant = db
      .prepare('SELECT 1 FROM file_access_grants WHERE file_id = ? AND province_code = ?')
      .get(fileId, prov);
    const inProp = db
      .prepare('SELECT 1 FROM proposals WHERE pdf_file_id = ? AND province_code = ?')
      .get(fileId, prov);
    const inLkl = db
      .prepare('SELECT 1 FROM lkl_reports WHERE (pdf_file_id = ? OR photo_file_ids_json LIKE ?) AND province_code = ?')
      .get(fileId, `%${fileId}%`, prov);
    const inCoord = db
      .prepare('SELECT 1 FROM coordinator_reports WHERE pdf_file_id = ? AND province_code = ?')
      .get(fileId, prov);
    const inTask = db
      .prepare('SELECT 1 FROM tasks WHERE attachment_file_id = ? AND province_code = ?')
      .get(fileId, prov);
    const inPers = db
      .prepare('SELECT 1 FROM personnel WHERE avatar_file_id = ? AND (province_code = ? OR assignment_province_code = ?)')
      .get(fileId, prov, prov);
    const inReq = db
      .prepare('SELECT 1 FROM account_requests WHERE supporting_file_id = ? AND province_code = ?')
      .get(fileId, prov);

    if (inGrant || inProp || inLkl || inCoord || inTask || inPers || inReq) {
      return { exists: true, allowed: true, file };
    }
  }

  if (mod === 'profile_avatar' || mod === 'personalia_avatar') {
    const ownAvatar = db
      .prepare('SELECT 1 FROM users WHERE avatar_file_id = ? AND id = ? LIMIT 1')
      .get(fileId, user.id);
    if (ownAvatar) {
      return { exists: true, allowed: true, file };
    }
    if (user.personnelId) {
      const ownPersAvatar = db
        .prepare('SELECT 1 FROM personnel WHERE id = ? AND avatar_file_id = ? LIMIT 1')
        .get(user.personnelId, fileId);
      if (ownPersAvatar) {
        return { exists: true, allowed: true, file };
      }
    }
  }

  if (mod === 'pengumuman') {
    const ann = db
      .prepare("SELECT status, province_code FROM announcements WHERE attachment_file_id = ? AND soft_deleted_at IS NULL LIMIT 1")
      .get(fileId) as { status: string; province_code: string | null } | undefined;
    if (ann && ann.status === 'terbit' && (!ann.province_code || ann.province_code === user.provinceCode)) {
      return { exists: true, allowed: true, file };
    }
  }

  return { exists: true, allowed: false, file };
}

export function inspectFileMagicBytes(
  buffer: Buffer,
  declaredMime: string,
  originalName: string,
  options?: { allowVideo?: boolean; allowAudio?: boolean; allowRichDocumentMedia?: boolean; allowOfficeDocs?: boolean }
): { valid: boolean; detectedMime: string; reason?: string } {
  if (buffer.length < 4) {
    return { valid: false, detectedMime: 'application/octet-stream', reason: 'Berkas terlalu kecil atau rusak.' };
  }
  const ext = originalName.split('.').pop()?.toLowerCase() ?? '';
  const allowVideo = Boolean(options?.allowVideo || options?.allowRichDocumentMedia);
  const allowAudio = Boolean(options?.allowAudio || options?.allowRichDocumentMedia);

  // PDF: %PDF-
  if (buffer.subarray(0, 5).toString('ascii') === '%PDF-') {
    if (ext !== 'pdf') {
      return { valid: false, detectedMime: 'application/pdf', reason: 'Ekstensi berkas tidak cocok dengan isi PDF.' };
    }
    return { valid: true, detectedMime: 'application/pdf' };
  }

  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    if (!['jpg', 'jpeg'].includes(ext)) {
      return { valid: false, detectedMime: 'image/jpeg', reason: 'Ekstensi tidak cocok dengan berkas JPEG.' };
    }
    return { valid: true, detectedMime: 'image/jpeg' };
  }

  // PNG: 89 50 4E 47
  if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) {
    if (ext !== 'png') {
      return { valid: false, detectedMime: 'image/png', reason: 'Ekstensi tidak cocok dengan berkas PNG.' };
    }
    return { valid: true, detectedMime: 'image/png' };
  }

  // WebP: RIFF....WEBP
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    if (ext !== 'webp') {
      return { valid: false, detectedMime: 'image/webp', reason: 'Ekstensi tidak cocok dengan berkas WebP.' };
    }
    return { valid: true, detectedMime: 'image/webp' };
  }

  // WAV Audio: RIFF....WAVE
  if (
    allowAudio &&
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WAVE'
  ) {
    if (ext !== 'wav') {
      return { valid: false, detectedMime: 'audio/wav', reason: 'Ekstensi berkas audio WAV harus .wav.' };
    }
    return { valid: true, detectedMime: 'audio/wav' };
  }

  // OGG/Opus Audio: OggS
  if (allowAudio && buffer.subarray(0, 4).toString('ascii') === 'OggS') {
    if (!['ogg', 'opus', 'oga'].includes(ext)) {
      return { valid: false, detectedMime: 'audio/ogg', reason: 'Ekstensi berkas audio OGG harus .ogg atau .opus.' };
    }
    return { valid: true, detectedMime: 'audio/ogg' };
  }

  // MP4 / M4A: ISO Base Media File Format (ftyp at offset 4)
  if (
    (allowVideo || allowAudio) &&
    buffer.length >= 12 &&
    buffer.subarray(4, 8).toString('ascii') === 'ftyp'
  ) {
    if (allowAudio && ext === 'm4a') {
      return { valid: true, detectedMime: 'audio/mp4' };
    }
    if (allowVideo && ext === 'mp4') {
      return { valid: true, detectedMime: 'video/mp4' };
    }
    return { valid: false, detectedMime: 'video/mp4', reason: 'Ekstensi tidak cocok dengan berkas MP4/M4A.' };
  }

  // WebM (Video or Audio Voice Note): EBML header 1A 45 DF A3
  if (
    (allowVideo || allowAudio) &&
    buffer[0] === 0x1a &&
    buffer[1] === 0x45 &&
    buffer[2] === 0xdf &&
    buffer[3] === 0xa3
  ) {
    if (allowAudio && (ext === 'weba' || (ext === 'webm' && declaredMime.startsWith('audio/')))) {
      return { valid: true, detectedMime: 'audio/webm' };
    }
    if (ext === 'webm') {
      return { valid: true, detectedMime: allowVideo ? 'video/webm' : 'audio/webm' };
    }
    return { valid: false, detectedMime: 'video/webm', reason: 'Ekstensi tidak cocok dengan berkas WebM.' };
  }

  // MP3 Audio when allowAudio is explicitly enabled
  if (
    allowAudio &&
    (buffer.subarray(0, 3).toString('ascii') === 'ID3' ||
      (buffer[0] === 0xff && (buffer[1] === 0xfb || buffer[1] === 0xf3 || buffer[1] === 0xf2)))
  ) {
    if (ext !== 'mp3') {
      return { valid: false, detectedMime: 'audio/mpeg', reason: 'Ekstensi berkas audio harus .mp3.' };
    }
    return { valid: true, detectedMime: 'audio/mpeg' };
  }

  if (options?.allowRichDocumentMedia || options?.allowOfficeDocs) {
    // ZIP-based Office Open XML (DOCX, XLSX, PPTX), ZIP, APK: PK\x03\x04
    if (buffer[0] === 0x50 && buffer[1] === 0x4b && (buffer[2] === 0x03 || buffer[2] === 0x05)) {
      const zipMimeMap: Record<string, string> = options?.allowRichDocumentMedia
        ? {
            docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
            xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
            zip: 'application/zip',
            apk: 'application/vnd.android.package-archive',
          }
        : {
            docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
            xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
          };
      if (zipMimeMap[ext]) {
        return { valid: true, detectedMime: zipMimeMap[ext] };
      }
      return {
        valid: false,
        detectedMime: 'application/zip',
        reason: options?.allowRichDocumentMedia
          ? 'Ekstensi arsip/dokumen OOXML tidak dikenali (gunakan DOCX, XLSX, PPTX, ZIP, atau APK).'
          : 'Lampiran dukungan hanya mendukung dokumen Office DOCX, XLSX, atau PPTX yang valid.',
      };
    }

    // Legacy OLE Compound Document (DOC, XLS, PPT): D0 CF 11 E0
    if (buffer[0] === 0xd0 && buffer[1] === 0xcf && buffer[2] === 0x11 && buffer[3] === 0xe0) {
      const oleMimeMap: Record<string, string> = {
        doc: 'application/msword',
        xls: 'application/vnd.ms-excel',
        ppt: 'application/vnd.ms-powerpoint',
      };
      if (oleMimeMap[ext]) {
        return { valid: true, detectedMime: oleMimeMap[ext] };
      }
      return {
        valid: false,
        detectedMime: 'application/x-ole-storage',
        reason: 'Ekstensi berkas Office klasik harus berupa DOC, XLS, atau PPT.',
      };
    }

    // MP3 Audio: ID3 tag or MPEG Audio frame sync (FF FB / FF F3 / FF F2)
    if (
      buffer.subarray(0, 3).toString('ascii') === 'ID3' ||
      (buffer[0] === 0xff && (buffer[1] === 0xfb || buffer[1] === 0xf3 || buffer[1] === 0xf2))
    ) {
      if (ext !== 'mp3') {
        return { valid: false, detectedMime: 'audio/mpeg', reason: 'Ekstensi berkas audio harus .mp3.' };
      }
      return { valid: true, detectedMime: 'audio/mpeg' };
    }
  }

  // CSV plain text
  if (ext === 'csv' && (declaredMime === 'text/csv' || declaredMime === 'application/vnd.ms-excel' || declaredMime === 'text/plain')) {
    return { valid: true, detectedMime: 'text/csv' };
  }

  return {
    valid: false,
    detectedMime: 'unknown',
    reason: options?.allowRichDocumentMedia
      ? 'Format berkas ditolak. Hanya PDF, DOC/DOCX, XLS/XLSX, PPT/PPTX, JPG/JPEG/PNG/WebP, MP4/MP3/OGG/WAV, ZIP, APK, atau CSV yang lolos validasi keamanan.'
      : options?.allowVideo || options?.allowAudio
      ? 'Format berkas ditolak. Hanya PDF, JPG, JPEG, PNG, WebP, MP4, WebM, OGG, WAV, M4A, atau MP3 yang lolos validasi keamanan.'
      : 'Format berkas ditolak. Hanya PDF, JPG, JPEG, PNG, WebP, atau CSV yang lolos validasi signature MIME.',
  };
}

export function persistUploadedFile(
  db: DatabaseSync,
  file: Express.Multer.File,
  moduleName: string,
  uploadedBy: string,
  options?: { allowImagesOnly?: boolean; allowVideo?: boolean; allowAudio?: boolean; maxBytes?: number; allowOfficeDocs?: boolean }
): { fileId: string; originalName: string; mimeType: string; sizeBytes: number } {
  const maxBytes = options?.maxBytes ?? 8 * 1024 * 1024;
  if (file.size > maxBytes) {
    throw new Error(`Ukuran berkas melebihi batas maksimal ${Math.round(maxBytes / (1024 * 1024))} MB.`);
  }
  const magic = inspectFileMagicBytes(file.buffer, file.mimetype, file.originalname, {
    allowOfficeDocs: options?.allowOfficeDocs ?? true,
    allowVideo: Boolean(options?.allowVideo),
    allowAudio: Boolean(options?.allowAudio),
  });
  if (!magic.valid) {
    throw new Error(magic.reason || 'Format berkas tidak valid atau tidak cocok dengan tanda tangan isi file.');
  }
  const allowedMimes = ['image/png', 'image/jpeg', 'image/webp'];
  if (!options?.allowImagesOnly) {
    allowedMimes.push(
      'application/pdf',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'application/vnd.openxmlformats-officedocument.presentationml.presentation'
    );
  }
  if (options?.allowVideo) {
    allowedMimes.push('video/mp4', 'video/webm');
  }
  if (options?.allowAudio) {
    allowedMimes.push('audio/webm', 'audio/ogg', 'audio/wav', 'audio/mpeg', 'audio/mp4');
  }
  if (
    options?.allowImagesOnly &&
    !['image/png', 'image/jpeg', 'image/webp', ...(options.allowVideo ? ['video/mp4', 'video/webm'] : [])].includes(
      magic.detectedMime
    )
  ) {
    throw new Error(
      options.allowVideo
        ? 'Hanya gambar PNG/JPG/WebP atau video MP4/WebM yang diizinkan.'
        : 'Hanya gambar PNG, JPG, atau WebP yang diizinkan.'
    );
  }
  if (!allowedMimes.includes(magic.detectedMime)) {
    throw new Error('Format berkas tidak diizinkan untuk modul ini.');
  }

  const fileId = crypto.randomUUID();
  const ext = path.extname(file.originalname || '').replace(/[^a-zA-Z0-9.]/g, '').slice(0, 12) || '.bin';
  const storedName = `${fileId}${ext}`;
  const fullPath = path.join(PRIVATE_STORAGE_DIR, storedName);
  fs.mkdirSync(PRIVATE_STORAGE_DIR, { recursive: true });
  fs.writeFileSync(fullPath, file.buffer);
  const checksum = crypto.createHash('sha256').update(file.buffer).digest('hex');
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO stored_files (id, original_name, stored_name, mime_type, size_bytes, checksum_sha256, module, uploaded_by, is_archived, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`
  ).run(fileId, file.originalname, storedName, magic.detectedMime, file.size, checksum, moduleName, uploadedBy, now);
  return { fileId, originalName: file.originalname, mimeType: magic.detectedMime, sizeBytes: file.size };
}

export function streamStoredFile(res: Response, db: DatabaseSync, fileId: string, download = false): boolean {
  const sf = db
    .prepare('SELECT original_name, stored_name, mime_type FROM stored_files WHERE id = ? AND is_archived = 0 LIMIT 1')
    .get(fileId) as { original_name: string; stored_name: string; mime_type: string } | undefined;
  if (!sf) return false;
  const fullPath = path.join(PRIVATE_STORAGE_DIR, path.basename(sf.stored_name));
  if (!fs.existsSync(fullPath)) return false;
  res.setHeader('Content-Type', sf.mime_type || 'application/octet-stream');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  const safeName = sf.original_name.replace(/[^a-zA-Z0-9._-]/g, '_');
  res.setHeader('Content-Disposition', `${download ? 'attachment' : 'inline'}; filename="${safeName}"`);
  fs.createReadStream(fullPath).pipe(res);
  return true;
}

function sanitizeAuditSnapshot(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  try {
    const scrub = (v: unknown): unknown => {
      if (v === null || v === undefined) return v;
      if (Array.isArray(v)) return v.slice(0, 40).map(scrub);
      if (typeof v === 'object') {
        const out: Record<string, unknown> = {};
        for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
          if (/password|hash|secret|token|otp|nik|cookie|key/i.test(k)) {
            out[k] = '[TERLINDUNGI]';
          } else {
            out[k] = scrub(val);
          }
        }
        return out;
      }
      if (typeof v === 'string' && v.length > 400) {
        return `${v.slice(0, 397)}...`;
      }
      return v;
    };
    return JSON.stringify(scrub(value)).slice(0, 4000);
  } catch {
    return null;
  }
}

export function redactPiiText(raw: string): string {
  return String(raw || '')
    .replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, '[EMAIL_TERSARING]')
    .replace(/\b(?:\+?62|08)\d[\d\s-]{7,13}\b/g, '[KONTAK_TERSARING]')
    .replace(/\b\d{16}\b/g, '[NIK_TERSARING]')
    .replace(/\b\d{10}\b/g, '[NISN_TERSARING]');
}

export interface AuditLogExtra {
  before?: unknown;
  after?: unknown;
  reason?: string;
  provinceCode?: string | null;
  riskLevel?: 'low' | 'medium' | 'high' | 'critical';
}

export function writeAuditLog(
  db: DatabaseSync,
  actor: { id: string; fullName: string; role: string; provinceCode?: string | null },
  action: string,
  targetType: string,
  targetId: string,
  outcome: 'berhasil' | 'ditolak' | 'gagal' = 'berhasil',
  contextNote = '',
  extra?: AuditLogExtra
): void {
  const beforeJson = sanitizeAuditSnapshot(extra?.before);
  const afterJson = sanitizeAuditSnapshot(extra?.after);
  const reason = (extra?.reason || '').trim().slice(0, 500);
  const prov = extra?.provinceCode ?? actor.provinceCode ?? null;
  const inferredRisk =
    extra?.riskLevel ||
    (/DELETE|RESTORE|REVOKE|SUSPEND|ROLE|SUPER_ADMIN|MAINTENANCE|BACKUP/i.test(action)
      ? 'high'
      : /APPROVE|REJECT|CREATE_USER|PERMISSION|DELEGATION/i.test(action)
      ? 'medium'
      : 'low');

  db.prepare(
    `INSERT INTO audit_logs (id, actor_user_id, actor_name, actor_role, action, target_type, target_id, outcome, context_note, before_json, after_json, reason, province_code, risk_level, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    crypto.randomUUID(),
    actor.id,
    actor.fullName,
    actor.role,
    action,
    targetType,
    targetId,
    outcome,
    contextNote,
    beforeJson,
    afterJson,
    reason,
    prov,
    inferredRisk,
    new Date().toISOString()
  );
}

export function writeActivityTimeline(
  db: DatabaseSync,
  category: string,
  title: string,
  description: string,
  actorName: string,
  provinceCode: string | null = null,
  batchId: string | null = null,
  relatedPath = '/dashboard'
): void {
  db.prepare(
    `INSERT INTO activity_timeline (id, category, title, description, province_code, batch_id, actor_name, related_path, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    crypto.randomUUID(),
    category,
    title,
    description,
    provinceCode,
    batchId,
    actorName,
    relatedPath,
    new Date().toISOString()
  );
}

export function recordSystemError(
  db: DatabaseSync,
  httpStatus: number,
  route: string,
  err: unknown
): string {
  const ref = `ERR-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
  try {
    const msg = err instanceof Error ? err.message : String(err || 'Unknown internal error');
    db.prepare(
      `INSERT INTO system_errors (id, reference_code, http_status, route, error_message, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(crypto.randomUUID(), ref, httpStatus, route.slice(0, 160), msg.slice(0, 500), new Date().toISOString());
  } catch {
    // ignore secondary logging failure
  }
  return ref;
}

export function createNotificationIdempotent(
  db: DatabaseSync,
  params: {
    userId: string;
    title: string;
    message: string;
    category: string;
    targetPath: string;
    eventKey?: string | null;
  }
): boolean {
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  if (params.eventKey) {
    const res = db
      .prepare(
        `INSERT OR IGNORE INTO notifications (id, user_id, title, message, category, target_path, is_read, created_at, event_key)
         VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`
      )
      .run(id, params.userId, params.title, params.message, params.category, params.targetPath, now, params.eventKey);
    return Number(res.changes ?? 0) > 0;
  } else {
    const res = db
      .prepare(
        `INSERT INTO notifications (id, user_id, title, message, category, target_path, is_read, created_at, event_key)
         VALUES (?, ?, ?, ?, ?, ?, 0, ?, NULL)`
      )
      .run(id, params.userId, params.title, params.message, params.category, params.targetPath, now);
    return Number(res.changes ?? 0) > 0;
  }
}

let cachedAppVersion: string | null = null;
export function readAppVersion(): string {
  if (cachedAppVersion) return cachedAppVersion;
  try {
    const pkgPath = path.resolve(process.cwd(), 'package.json');
    const raw = fs.readFileSync(pkgPath, 'utf8');
    const parsed = JSON.parse(raw) as { version?: string };
    cachedAppVersion = parsed.version && parsed.version.trim() ? parsed.version.trim() : '4.13.0';
  } catch {
    cachedAppVersion = '4.13.0';
  }
  return cachedAppVersion;
}

const MAINTENANCE_EXEMPT_EXACT_PATHS = new Set([
  '/health',
  '/ready',
  '/system/version',
  '/auth/login',
  '/auth/verify-otp',
  '/auth/resend-otp',
  '/auth/otp-challenge',
  '/auth/logout',
  '/auth/session',
  '/auth/forgot-password',
  '/auth/reset-password',
  '/auth/reset-password/validate',
  '/auth/request-reset',
  '/auth/complete-reset',
  '/auth/accept-invitation',
  '/auth/bootstrap',
  '/system/maintenance',
]);

function isMaintenanceExemptPath(cleanPath: string): boolean {
  return MAINTENANCE_EXEMPT_EXACT_PATHS.has(cleanPath);
}

export type MaintenanceScopeMode = 'all_app' | 'public_only' | 'specific_pages' | 'specific_modules';

export interface MaintenanceSnapshot {
  maintenanceMode: boolean;
  maintenanceActiveNow: boolean;
  maintenanceTitle: string;
  maintenanceMessage: string;
  maintenanceDescription: string;
  maintenanceEta: string;
  maintenanceContact: string;
  maintenancePhone: string;
  maintenanceInfoUrl: string;
  maintenanceLogoUrl: string;
  maintenanceIllustration: string;
  maintenanceTheme: string;
  maintenanceScheduleStart: string;
  maintenanceScheduleEnd: string;
  maintenanceScopeMode: MaintenanceScopeMode;
  maintenanceBlockedTargets: string[];
  maintenanceBlockPublic: boolean;
  maintenanceStartedAt: string;
  maintenanceStartedBy: string;
}

export function isMaintenanceWindowActive(snap: {
  maintenanceMode: boolean;
  maintenanceScheduleStart?: string;
  maintenanceScheduleEnd?: string;
}): boolean {
  if (!snap.maintenanceMode) return false;
  const now = Date.now();
  const startMs = snap.maintenanceScheduleStart ? Date.parse(snap.maintenanceScheduleStart) : NaN;
  const endMs = snap.maintenanceScheduleEnd ? Date.parse(snap.maintenanceScheduleEnd) : NaN;
  if (Number.isFinite(startMs) && now < startMs) return false;
  if (Number.isFinite(endMs) && now > endMs) return false;
  return true;
}

export function getMaintenanceSnapshot(db: DatabaseSync): MaintenanceSnapshot {
  const rows = db
    .prepare(
      `SELECT key, value FROM system_settings
       WHERE key IN (
         'maintenance_mode',
         'maintenance_title',
         'maintenance_message',
         'maintenance_description',
         'maintenance_eta',
         'maintenance_contact',
         'maintenance_phone',
         'maintenance_info_url',
         'maintenance_logo_url',
         'maintenance_illustration',
         'maintenance_theme',
         'maintenance_schedule_start',
         'maintenance_schedule_end',
         'maintenance_scope_mode',
         'maintenance_blocked_targets',
         'maintenance_block_public',
         'maintenance_started_at',
         'maintenance_started_by'
       )`
    )
    .all() as { key: string; value: string }[];
  const map = new Map(rows.map((r) => [r.key, r.value]));
  const rawScope = (map.get('maintenance_scope_mode') || 'all_app').trim();
  const scopeMode: MaintenanceScopeMode = ['all_app', 'public_only', 'specific_pages', 'specific_modules'].includes(rawScope)
    ? (rawScope as MaintenanceScopeMode)
    : 'all_app';
  let blockedTargets: string[] = [];
  try {
    const parsed = JSON.parse(map.get('maintenance_blocked_targets') || '[]');
    if (Array.isArray(parsed)) {
      blockedTargets = parsed.map((v) => String(v).trim()).filter(Boolean);
    }
  } catch {
    blockedTargets = [];
  }
  const maintenanceMode = map.get('maintenance_mode') === 'true';
  const scheduleStart = (map.get('maintenance_schedule_start') || '').trim();
  const scheduleEnd = (map.get('maintenance_schedule_end') || '').trim();

  return {
    maintenanceMode,
    maintenanceActiveNow: isMaintenanceWindowActive({
      maintenanceMode,
      maintenanceScheduleStart: scheduleStart,
      maintenanceScheduleEnd: scheduleEnd,
    }),
    maintenanceTitle:
      map.get('maintenance_title') || 'Portal Sedang Dalam Pemeliharaan Terjadwal',
    maintenanceMessage:
      map.get('maintenance_message') ||
      'SATU DPBI sedang menjalani pemeliharaan sistem terjadwal oleh Super Admin. Layanan sementara tidak tersedia.',
    maintenanceDescription: (map.get('maintenance_description') || '').trim(),
    maintenanceEta: (map.get('maintenance_eta') || '').trim(),
    maintenanceContact: map.get('maintenance_contact') || 'sekretariat@dpbi.or.id',
    maintenancePhone: (map.get('maintenance_phone') || '').trim(),
    maintenanceInfoUrl: (map.get('maintenance_info_url') || '').trim(),
    maintenanceLogoUrl: (map.get('maintenance_logo_url') || '/assets/aistudio/icon-app-sd_f7fda3a9.png').trim(),
    maintenanceIllustration: (map.get('maintenance_illustration') || 'default').trim(),
    maintenanceTheme: (map.get('maintenance_theme') || 'navy_official').trim(),
    maintenanceScheduleStart: scheduleStart,
    maintenanceScheduleEnd: scheduleEnd,
    maintenanceScopeMode: scopeMode,
    maintenanceBlockedTargets: blockedTargets,
    maintenanceBlockPublic: map.get('maintenance_block_public') === 'true',
    maintenanceStartedAt: map.get('maintenance_started_at') || '',
    maintenanceStartedBy: map.get('maintenance_started_by') || '',
  };
}

export function isActiveSuperAdminRequest(req: Request, db: DatabaseSync): boolean {
  const token = getSessionTokenFromReq(req);
  if (!token) return false;
  const actor = db
    .prepare(
      `SELECT u.role, u.account_status, u.locked_until, s.id AS session_id, s.expires_at, s.last_seen_at, s.created_at
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ?`
    )
    .get(sha256(token)) as
    | {
        role: string;
        account_status: string;
        locked_until: string | null;
        session_id: string;
        expires_at: string;
        last_seen_at: string | null;
        created_at: string;
      }
    | undefined;
  if (!actor || actor.role !== 'super_admin' || actor.account_status !== 'aktif') {
    return false;
  }
  const nowMs = Date.now();
  if (actor.locked_until && Number.isFinite(Date.parse(actor.locked_until)) && Date.parse(actor.locked_until) > nowMs) {
    return false;
  }
  if (Date.parse(actor.expires_at) < nowMs) {
    db.prepare('DELETE FROM sessions WHERE id = ?').run(actor.session_id);
    return false;
  }
  const { idleMinutes } = getSessionPolicy(db);
  const lastSeenMs = Date.parse(actor.last_seen_at || actor.created_at);
  if (Number.isFinite(lastSeenMs) && nowMs - lastSeenMs > idleMinutes * 60 * 1000) {
    db.prepare('DELETE FROM sessions WHERE id = ?').run(actor.session_id);
    return false;
  }
  return true;
}

export function computeRetryAfterSeconds(eta?: string | null): number | null {
  if (eta && String(eta).trim()) {
    const parsed = Date.parse(String(eta).trim());
    if (Number.isFinite(parsed) && parsed > Date.now()) {
      return Math.max(60, Math.min(86400, Math.ceil((parsed - Date.now()) / 1000)));
    }
  }
  return null;
}

export function isMaintenancePathTargeted(snap: MaintenanceSnapshot, cleanPath: string, method = 'GET'): boolean {
  if (!snap.maintenanceActiveNow) return false;
  const isPublicApiCall =
    (method === 'GET' && (cleanPath === '/public' || cleanPath.startsWith('/public/'))) ||
    (method === 'POST' && cleanPath === '/public/verify/check-hash');
  if (snap.maintenanceScopeMode === 'public_only') {
    return isPublicApiCall;
  }
  if (snap.maintenanceScopeMode === 'specific_pages' || snap.maintenanceScopeMode === 'specific_modules') {
    if (snap.maintenanceBlockedTargets.length === 0) return false;
    const normalizedPath = cleanPath.toLowerCase();
    return snap.maintenanceBlockedTargets.some((t) => {
      const target = t.trim().toLowerCase().replace(/^\/+/, '');
      if (!target) return false;
      return normalizedPath === `/${target}` || normalizedPath.startsWith(`/${target}/`) || normalizedPath.includes(target);
    });
  }
  if (!snap.maintenanceBlockPublic && isPublicApiCall) {
    return false;
  }
  return true;
}

export function requireNotInMaintenance(req: Request, res: Response, next: NextFunction): void {
  if (['HEAD', 'OPTIONS'].includes(req.method)) {
    next();
    return;
  }
  const cleanPath = (req.path || '').replace(/\/+$/, '') || '/';
  if (isMaintenanceExemptPath(cleanPath)) {
    next();
    return;
  }
  try {
    const db = getDb();
    const snap = getMaintenanceSnapshot(db);
    if (snap.maintenanceActiveNow) {
      if (isActiveSuperAdminRequest(req, db)) {
        next();
        return;
      }
      if (!isMaintenancePathTargeted(snap, cleanPath, req.method)) {
        next();
        return;
      }

      const retryAfterSec = computeRetryAfterSeconds(snap.maintenanceEta || snap.maintenanceScheduleEnd);
      if (retryAfterSec !== null) {
        res.setHeader('Retry-After', String(retryAfterSec));
      }
      res.status(503).json({
        error:
          snap.maintenanceMessage ||
          'SATU DPBI sedang dalam pemeliharaan sistem terjadwal. Silakan coba kembali beberapa saat lagi.',
        code: 503,
        maintenanceMode: true,
        maintenanceTitle: snap.maintenanceTitle,
        maintenanceMessage: snap.maintenanceMessage,
        maintenanceDescription: snap.maintenanceDescription || null,
        maintenanceEta: snap.maintenanceEta || null,
        maintenanceContact: snap.maintenanceContact || null,
        maintenancePhone: snap.maintenancePhone || null,
        maintenanceInfoUrl: snap.maintenanceInfoUrl || null,
      });
      return;
    }
  } catch {
    // Allow fallback if DB unavailable
  }
  next();
}

export function logSensitivePiiAccess(
  db: DatabaseSync,
  actor: { id: string; fullName: string; role: string },
  targetType: string,
  targetId: string,
  note = 'Akses tampilan data pribadi sensitif'
): void {
  writeAuditLog(db, actor, 'VIEW_SENSITIVE_PII', targetType, targetId, 'berhasil', note);
}

interface ApiMetricEntry {
  ts: number;
  method: string;
  path: string;
  status: number;
  durationMs: number;
}

const API_METRIC_RING: ApiMetricEntry[] = [];
const MAX_API_METRICS = 300;

export function recordApiMetric(method: string, pathStr: string, status: number, durationMs: number): void {
  API_METRIC_RING.push({
    ts: Date.now(),
    method,
    path: pathStr.slice(0, 120),
    status,
    durationMs: Math.max(0, Math.round(durationMs * 10) / 10),
  });
  if (API_METRIC_RING.length > MAX_API_METRICS) {
    API_METRIC_RING.shift();
  }
}

export function getApiMetricsSnapshot(): {
  sampleCount: number;
  avgLatencyMs: number;
  p95LatencyMs: number;
  error5xxCount: number;
  error4xxCount: number;
} {
  if (API_METRIC_RING.length === 0) {
    return { sampleCount: 0, avgLatencyMs: 0, p95LatencyMs: 0, error5xxCount: 0, error4xxCount: 0 };
  }
  const durations = API_METRIC_RING.map((m) => m.durationMs).sort((a, b) => a - b);
  const sum = durations.reduce((acc, d) => acc + d, 0);
  const p95Idx = Math.min(durations.length - 1, Math.floor(durations.length * 0.95));
  return {
    sampleCount: API_METRIC_RING.length,
    avgLatencyMs: Math.round((sum / API_METRIC_RING.length) * 10) / 10,
    p95LatencyMs: durations[p95Idx] ?? 0,
    error5xxCount: API_METRIC_RING.filter((m) => m.status >= 500).length,
    error4xxCount: API_METRIC_RING.filter((m) => m.status >= 400 && m.status < 500).length,
  };
}

export function idempotencyGuard(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const rawKey = req.header('x-idempotency-key')?.trim();
  if (!rawKey || rawKey.length < 8 || rawKey.length > 128 || !req.authUser) {
    next();
    return;
  }
  const db = getDb();
  const userId = req.authUser.id;
  const method = req.method.toUpperCase();
  const pathKey = req.baseUrl + req.path;

  const existing = db
    .prepare(
      `SELECT status_code, response_json, created_at FROM idempotency_keys
       WHERE idem_key = ? AND user_id = ? AND method = ? AND path = ?`
    )
    .get(rawKey, userId, method, pathKey) as
    | { status_code: number; response_json: string; created_at: string }
    | undefined;

  if (existing) {
    const ageMs = Date.now() - Date.parse(existing.created_at);
    if (Number.isFinite(ageMs) && ageMs < 24 * 60 * 60 * 1000) {
      try {
        res.setHeader('X-Idempotency-Replayed', 'true');
        res.status(existing.status_code).json(JSON.parse(existing.response_json));
        return;
      } catch {
        // Fall through on malformed cached payload
      }
    }
  }

  const originalJson = res.json.bind(res);
  res.json = ((body: unknown) => {
    try {
      if (res.statusCode >= 200 && res.statusCode < 300) {
        const nowIso = new Date().toISOString();
        db.prepare(
          `INSERT OR REPLACE INTO idempotency_keys (idem_key, user_id, method, path, status_code, response_json, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        ).run(rawKey, userId, method, pathKey, res.statusCode, JSON.stringify(body ?? {}), nowIso);
      }
    } catch {
      // Never fail primary response due to idempotency cache write
    }
    return originalJson(body);
  }) as typeof res.json;

  next();
}



