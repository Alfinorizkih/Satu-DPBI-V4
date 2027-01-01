import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Express, NextFunction, Request, Response } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import multer from 'multer';
import { DB_PATH, getDb, PRIVATE_STORAGE_DIR } from './db';
import {
  type AuthenticatedRequest,
  inspectFileMagicBytes,
  requireAuth,
  sha256,
  writeAuditLog,
} from './security';
import {
  ALL_API_SCOPE_META,
  ALL_API_SCOPES,
  type ApiKeyType,
  type ApiScope,
  type ApplicationApprovalStatus,
  buildPublicApiEnvelope,
  computeApiKeyExpiryIso,
  evaluateKeyTypeConstraint,
  extractBearerToken,
  generateHighEntropyApiKey,
  hashApiKey,
  isApiKeyExpired,
  isIpAllowedByAllowlist,
  isTenantApprovedForProduction,
  maskClientIp,
  normalizeAllowedScopes,
  SlidingWindowKeyRateLimiter,
  slugifyProvinceOrEntity,
  timingSafeHexEquals,
  validateCorsOriginForIntegration,
} from './gatewaySecurity';
import {
  computeSignedUrlTokenHash,
  findPlatformObjectReferences,
  getStorageAdapterOverview,
  isStoredFileReferencedElsewhere,
  localPlatformStorage,
  normalizeObjectKeyPath,
} from './platformStorageAdapter';
import { getEmailRuntimeStatus } from './email';

const platformFileUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024 },
});

const platformRateLimiter = new SlidingWindowKeyRateLimiter();

export function resetPlatformRateLimiter(): void {
  platformRateLimiter.clear();
}

export interface PlatformGatewayContext {
  requestId: string;
  integrationId: string;
  keyId: string;
  keyPrefix: string;
  keyType: ApiKeyType;
  tenantId: string;
  tenantSlug: string;
  approvalStatus: ApplicationApprovalStatus;
  environment: string;
  quotaDailyRequests: number;
  quotaStorageMb: number;
  scopes: Set<string>;
}

export type PlatformGatewayReq = Request & {
  platformContext?: PlatformGatewayContext;
};

export function requireSuperAdminOnly(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const user = req.authUser;
  if (!user) {
    res.status(401).json({ error: 'Autentikasi diperlukan.', code: 401 });
    return;
  }
  if (user.role !== 'super_admin') {
    res.status(403).json({
      error: 'Akses ditolak: Pusat Infrastruktur API hanya dapat diakses oleh Super Admin.',
      code: 403,
    });
    return;
  }
  next();
}

export function recordPlatformApiUsage(
  db: DatabaseSync,
  params: {
    integrationId?: string | null;
    tenantId?: string | null;
    keyId?: string | null;
    keyPrefix?: string | null;
    requestId: string;
    method: string;
    endpoint: string;
    statusCode: number;
    scopeRequired: string;
    latencyMs: number;
    maskedIp: string;
    userAgent: string;
    errorCode?: string | null;
  }
): void {
  try {
    db.prepare(
      `INSERT INTO api_usage_logs (id, integration_id, tenant_id, key_id, key_prefix, request_id, method, endpoint, status_code, scope_required, latency_ms, masked_ip, user_agent, error_code, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      crypto.randomUUID(),
      params.integrationId || null,
      params.tenantId || null,
      params.keyId || null,
      params.keyPrefix || null,
      params.requestId,
      params.method,
      params.endpoint.slice(0, 240),
      params.statusCode,
      params.scopeRequired,
      Math.max(0, Math.round(params.latencyMs)),
      params.maskedIp,
      params.userAgent.slice(0, 180),
      params.errorCode || null,
      new Date().toISOString()
    );
  } catch {
    // non-fatal usage logging
  }
}

export function recordPlatformAudit(
  db: DatabaseSync,
  actorName: string,
  action: string,
  resourceType: string,
  resourceId: string,
  detail: string,
  integrationId?: string | null
): void {
  try {
    const combinedDetail = `[${resourceType.slice(0, 60)}:${resourceId.slice(0, 80)}] ${detail}`.slice(0, 480);
    db.prepare(
      `INSERT INTO api_audit_logs (id, integration_id, key_id, actor_user_id, actor_name, action, detail, created_at)
       VALUES (?, ?, NULL, ?, ?, ?, ?, ?)`
    ).run(
      crypto.randomUUID(),
      integrationId || null,
      actorName.slice(0, 80) || 'system',
      actorName.slice(0, 120),
      action.slice(0, 80),
      combinedDetail,
      new Date().toISOString()
    );
  } catch {
    // non-fatal
  }
}

export function sendPlatformEnvelope<T>(
  req: Request,
  res: Response,
  data: T,
  extraMeta?: Record<string, unknown>,
  statusCode = 200
): void {
  const ctx = (req as PlatformGatewayReq).platformContext;
  const reqId = ctx?.requestId || `req-${crypto.randomUUID().slice(0, 12)}`;
  res.setHeader('Cache-Control', 'no-store, no-cache, private');
  res.status(statusCode).json(buildPublicApiEnvelope(data, reqId, extraMeta));
}

export function authenticatePlatformGateway(
  requiredScope: ApiScope,
  options?: { allowSandboxKeyForUnapprovedApp?: boolean }
) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const startMs = performance.now();
    const requestId = `req-${crypto.randomUUID().slice(0, 12)}`;
    const db = getDb();
    const rawIp = req.ip || req.socket?.remoteAddress;
    const maskedIp = maskClientIp(rawIp);
    const userAgent = String(req.headers['user-agent'] || '');

    res.setHeader('X-Request-Id', requestId);
    res.setHeader('X-API-Version', 'v1');
    res.setHeader('X-Content-Type-Options', 'nosniff');

    const fail = (status: number, errorCode: string, message: string, keyRow?: Record<string, unknown> | null) => {
      recordPlatformApiUsage(db, {
        integrationId: keyRow?.integration_id ? String(keyRow.integration_id) : null,
        tenantId: keyRow?.resolved_tenant_id ? String(keyRow.resolved_tenant_id) : null,
        keyId: keyRow?.id ? String(keyRow.id) : null,
        keyPrefix: keyRow?.key_prefix ? String(keyRow.key_prefix) : null,
        requestId,
        method: req.method,
        endpoint: req.path,
        statusCode: status,
        scopeRequired: requiredScope,
        latencyMs: performance.now() - startMs,
        maskedIp,
        userAgent,
        errorCode,
      });
      res.status(status).json({
        success: false,
        error: { code: errorCode, message },
        meta: { version: 'v1', request_id: requestId, generated_at: new Date().toISOString() },
      });
    };

    if (req.query.api_key || req.query.apiKey || req.query.key || req.query.token) {
      fail(401, 'QUERY_KEY_FORBIDDEN', 'API key dilarang dikirim melalui parameter URL query. Gunakan header Authorization: Bearer <API_KEY>.');
      return;
    }

    const token = extractBearerToken(req.headers.authorization);
    if (!token) {
      fail(401, 'MISSING_OR_INVALID_AUTH', 'Header Authorization: Bearer <API_KEY> wajib disertakan dan valid.');
      return;
    }

    const presentedHash = hashApiKey(token);
    const keyRow = db
      .prepare(
        `SELECT k.*, COALESCE(k.tenant_id, i.tenant_id) AS resolved_tenant_id,
                i.status AS integration_status, i.rate_limit_per_min AS integ_rate_limit,
                i.allowed_domains AS integ_domains, i.environment AS integ_env,
                t.slug AS tenant_slug, t.status AS tenant_status, t.approval_status AS tenant_approval_status,
                t.allowed_domains AS tenant_domains, t.quota_daily_requests, t.quota_storage_mb,
                t.environment AS tenant_env
         FROM api_keys k
         JOIN api_integrations i ON i.id = k.integration_id
         LEFT JOIN api_tenants t ON t.id = COALESCE(k.tenant_id, i.tenant_id)
         WHERE k.key_hash = ?
         LIMIT 1`
      )
      .get(presentedHash) as Record<string, unknown> | undefined;

    if (!keyRow || !timingSafeHexEquals(presentedHash, String(keyRow.key_hash || ''))) {
      fail(401, 'INVALID_API_KEY', 'API key tidak valid atau tidak terdaftar.');
      return;
    }

    if (!keyRow.resolved_tenant_id || !keyRow.tenant_slug) {
      fail(403, 'APPLICATION_CONTEXT_REQUIRED', 'API key ini belum terikat ke aplikasi terdaftar di Central Registry.', keyRow);
      return;
    }

    if (String(keyRow.status) === 'dicabut') {
      fail(401, 'API_KEY_REVOKED', 'API key ini telah dicabut.', keyRow);
      return;
    }

    if (String(keyRow.status) === 'kedaluwarsa' || isApiKeyExpired(keyRow.expires_at ? String(keyRow.expires_at) : null)) {
      if (String(keyRow.status) !== 'kedaluwarsa') {
        db.prepare("UPDATE api_keys SET status = 'kedaluwarsa' WHERE id = ?").run(String(keyRow.id));
      }
      fail(401, 'API_KEY_EXPIRED', 'API key telah kedaluwarsa. Lakukan rotasi key di API Center.', keyRow);
      return;
    }

    if (String(keyRow.status) !== 'aktif' || String(keyRow.integration_status) !== 'aktif') {
      fail(401, 'API_KEY_INACTIVE', 'API key atau konektor integrasi sedang tidak aktif.', keyRow);
      return;
    }

    const approvalStatus = String(keyRow.tenant_approval_status || 'aktif') as ApplicationApprovalStatus;
    const opStatus = String(keyRow.tenant_status || 'aktif');
    const keyEnv = String(keyRow.integ_env || keyRow.tenant_env || 'production');

    if (!isTenantApprovedForProduction(approvalStatus, opStatus)) {
      if (!(options?.allowSandboxKeyForUnapprovedApp && keyEnv === 'development' && approvalStatus === 'menunggu_persetujuan')) {
        fail(
          403,
          'APPLICATION_NOT_APPROVED',
          `Aplikasi '${String(keyRow.tenant_slug)}' berstatus '${approvalStatus}/${opStatus}' dan belum disetujui untuk akses produksi.`,
          keyRow
        );
        return;
      }
    }

    const keyTypeCheck = evaluateKeyTypeConstraint(String(keyRow.key_type || 'server_secret'), requiredScope, req.method);
    if (!keyTypeCheck.allowed) {
      fail(403, keyTypeCheck.code || 'KEY_TYPE_FORBIDDEN', keyTypeCheck.reason || 'Jenis key tidak diizinkan untuk endpoint ini.', keyRow);
      return;
    }

    if (!isIpAllowedByAllowlist(rawIp, keyRow.ip_allowlist_json ? String(keyRow.ip_allowlist_json) : '[]')) {
      fail(403, 'IP_NOT_ALLOWED', 'Alamat IP klien tidak termasuk dalam IP allowlist API key.', keyRow);
      return;
    }

    const originHeader = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
    const combinedDomains = [keyRow.tenant_domains, keyRow.integ_domains].filter(Boolean).join(',');
    const corsCheck = validateCorsOriginForIntegration(originHeader, combinedDomains);
    if (!corsCheck.allowed) {
      fail(403, 'ORIGIN_NOT_ALLOWED', 'Origin permintaan tidak diizinkan dalam kebijakan domain aplikasi.', keyRow);
      return;
    }
    if (corsCheck.matchedOrigin) {
      res.setHeader('Access-Control-Allow-Origin', corsCheck.matchedOrigin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PATCH,DELETE,OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-Idempotency-Key, X-Requested-With');
    }

    const normalizedScopes = db.prepare('SELECT scope FROM api_key_scopes WHERE key_id = ?').all(String(keyRow.id)) as Array<{ scope: string }>;
    const keyScopes = new Set(normalizedScopes.map((s) => s.scope));
    if (keyScopes.size === 0 && keyRow.scopes_json) {
      try {
        for (const s of JSON.parse(String(keyRow.scopes_json)) as string[]) keyScopes.add(String(s));
      } catch {
        // ignore
      }
    }
    if (!keyScopes.has(requiredScope)) {
      fail(403, 'INSUFFICIENT_SCOPE', `API key tidak memiliki izin scope '${requiredScope}'.`, keyRow);
      return;
    }

    const limitPerMin = Number(keyRow.rate_limit_per_min || keyRow.integ_rate_limit || 120);
    const rateCheck = platformRateLimiter.checkAndRecord(String(keyRow.id), limitPerMin, 60_000);
    res.setHeader('X-RateLimit-Limit', String(rateCheck.limit));
    res.setHeader('X-RateLimit-Remaining', String(rateCheck.remaining));
    res.setHeader('X-RateLimit-Reset', String(rateCheck.resetAtEpochSec));
    if (!rateCheck.allowed) {
      res.setHeader('Retry-After', String(rateCheck.retryAfterSec));
      fail(429, 'RATE_LIMIT_EXCEEDED', `Batas rate limit (${rateCheck.limit}/menit) terlampaui. Coba lagi dalam ${rateCheck.retryAfterSec} detik.`, keyRow);
      return;
    }

    const quotaDailyRequests = Number(keyRow.quota_daily_requests || 5000);
    const dayPrefix = new Date().toISOString().slice(0, 10);
    const todayCount = (
      db
        .prepare('SELECT COUNT(*) AS c FROM api_usage_logs WHERE tenant_id = ? AND substr(created_at, 1, 10) = ?')
        .get(String(keyRow.resolved_tenant_id), dayPrefix) as { c: number }
    ).c;
    if (Number(todayCount || 0) >= quotaDailyRequests) {
      fail(429, 'TENANT_DAILY_QUOTA_EXCEEDED', `Kuota permintaan harian aplikasi (${quotaDailyRequests}/hari) tercapai.`, keyRow);
      return;
    }

    const nowIso = new Date().toISOString();
    db.prepare('UPDATE api_keys SET last_used_at = ? WHERE id = ?').run(nowIso, String(keyRow.id));
    db.prepare('UPDATE api_tenants SET last_active_at = ? WHERE id = ?').run(nowIso, String(keyRow.resolved_tenant_id));

    (req as PlatformGatewayReq).platformContext = {
      requestId,
      integrationId: String(keyRow.integration_id),
      keyId: String(keyRow.id),
      keyPrefix: String(keyRow.key_prefix),
      keyType: String(keyRow.key_type || 'server_secret') as ApiKeyType,
      tenantId: String(keyRow.resolved_tenant_id),
      tenantSlug: String(keyRow.tenant_slug),
      approvalStatus,
      environment: keyEnv,
      quotaDailyRequests,
      quotaStorageMb: Number(keyRow.quota_storage_mb || 100),
      scopes: keyScopes,
    };

    res.on('finish', () => {
      if (res.statusCode < 400 || res.statusCode === 404) {
        recordPlatformApiUsage(db, {
          integrationId: String(keyRow.integration_id),
          tenantId: String(keyRow.resolved_tenant_id),
          keyId: String(keyRow.id),
          keyPrefix: String(keyRow.key_prefix),
          requestId,
          method: req.method,
          endpoint: req.path,
          statusCode: res.statusCode,
          scopeRequired: requiredScope,
          latencyMs: performance.now() - startMs,
          maskedIp,
          userAgent,
          errorCode: res.statusCode >= 400 ? `HTTP_${res.statusCode}` : null,
        });
      }
    });

    next();
  };
}

export interface TableColumnDef {
  name: string;
  type: 'text' | 'number' | 'boolean' | 'date' | 'json';
  required?: boolean;
  filterable?: boolean;
  sortable?: boolean;
  defaultValue?: unknown;
}

function ensureTenantDbSpace(db: DatabaseSync, tenantId: string, actorName: string): Record<string, unknown> | null {
  const tenant = db.prepare('SELECT id, slug, name FROM api_tenants WHERE id = ? LIMIT 1').get(tenantId) as
    | { id: string; slug: string; name: string }
    | undefined;
  if (!tenant) return null;
  let space = db.prepare('SELECT * FROM platform_db_spaces WHERE tenant_id = ? LIMIT 1').get(tenantId) as
    | Record<string, unknown>
    | undefined;
  if (!space) {
    const id = `space-${crypto.randomUUID().slice(0, 10)}`;
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO platform_db_spaces (id, tenant_id, space_slug, display_name, quota_rows, quota_tables, read_only, description, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, 50000, 50, 0, ?, ?, ?, ?)`
    ).run(id, tenant.id, tenant.slug, `DB Space — ${tenant.name}`, `Ruang database logis terisolasi untuk ${tenant.name}`, actorName, now, now);
    space = db.prepare('SELECT * FROM platform_db_spaces WHERE id = ? LIMIT 1').get(id) as Record<string, unknown>;
  }
  return space;
}

function validateAndSanitizeRowPayload(
  rawData: unknown,
  columns: TableColumnDef[],
  mode: 'insert' | 'update'
): { ok: true; data: Record<string, unknown> } | { ok: false; error: string } {
  if (!rawData || typeof rawData !== 'object' || Array.isArray(rawData)) {
    return { ok: false, error: 'Payload data harus berupa objek JSON.' };
  }
  const src = rawData as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  const colMap = new Map(columns.map((c) => [c.name, c]));

  for (const [k, v] of Object.entries(src)) {
    if (!colMap.has(k)) {
      return { ok: false, error: `Kolom '${k}' tidak terdaftar dalam allowlist skema tabel.` };
    }
    const def = colMap.get(k)!;
    if (v === null || v === undefined) {
      if (def.required && mode === 'insert' && def.defaultValue === undefined) {
        return { ok: false, error: `Kolom wajib '${k}' tidak boleh kosong.` };
      }
      out[k] = v ?? null;
      continue;
    }
    if (def.type === 'number') {
      const n = Number(v);
      if (!Number.isFinite(n)) return { ok: false, error: `Kolom '${k}' harus bertipe angka valid.` };
      out[k] = n;
    } else if (def.type === 'boolean') {
      if (typeof v !== 'boolean' && v !== 0 && v !== 1 && v !== 'true' && v !== 'false') {
        return { ok: false, error: `Kolom '${k}' harus bertipe boolean.` };
      }
      out[k] = v === true || v === 1 || v === 'true';
    } else if (def.type === 'date') {
      const s = String(v).trim();
      if (!Number.isFinite(Date.parse(s))) {
        return { ok: false, error: `Kolom '${k}' harus bertipe tanggal ISO valid.` };
      }
      out[k] = s;
    } else if (def.type === 'json') {
      out[k] = v;
    } else {
      out[k] = String(v).slice(0, 8000);
    }
  }

  if (mode === 'insert') {
    for (const def of columns) {
      if (out[def.name] === undefined && def.defaultValue !== undefined) {
        out[def.name] = def.defaultValue;
      }
      if (def.required && (out[def.name] === undefined || out[def.name] === null || out[def.name] === '')) {
        return { ok: false, error: `Kolom wajib '${def.name}' belum diisi.` };
      }
    }
  }

  return { ok: true, data: out };
}

function mapTenantApplicationRow(db: DatabaseSync, t: Record<string, unknown>) {
  const id = String(t.id);
  const reqToday = (
    db
      .prepare('SELECT COUNT(*) AS c FROM api_usage_logs WHERE tenant_id = ? AND substr(created_at, 1, 10) = ?')
      .get(id, new Date().toISOString().slice(0, 10)) as { c: number }
  ).c;
  const activeKeysCount = (
    db
      .prepare("SELECT COUNT(*) AS c FROM api_keys WHERE tenant_id = ? AND status = 'aktif'")
      .get(id) as { c: number }
  ).c;
  const storageObjAgg = db
    .prepare('SELECT COUNT(*) AS c, COALESCE(SUM(size_bytes), 0) AS totalBytes FROM platform_storage_objects WHERE tenant_id = ? AND soft_deleted_at IS NULL')
    .get(id) as { c: number; totalBytes: number };
  const legacyFilesAgg = db
    .prepare('SELECT COUNT(*) AS c, COALESCE(SUM(size_bytes), 0) AS totalBytes FROM api_tenant_files WHERE tenant_id = ?')
    .get(id) as { c: number; totalBytes: number };
  const dbRowsCount = (
    db
      .prepare("SELECT COUNT(*) AS c FROM platform_db_rows WHERE tenant_id = ? AND soft_deleted_at IS NULL")
      .get(id) as { c: number }
  ).c;
  const dbTablesCount = (
    db.prepare('SELECT COUNT(*) AS c FROM platform_db_tables WHERE tenant_id = ?').get(id) as { c: number }
  ).c;

  return {
    id,
    slug: String(t.slug),
    name: String(t.name),
    description: String(t.description || ''),
    organizationName: String(t.organization_name || ''),
    ownerName: String(t.owner_name || t.created_by || ''),
    orgUnit: String(t.org_unit || 'Sekretariat Nasional'),
    primaryDomain: String(t.primary_domain || ''),
    allowedDomains: String(t.allowed_domains || ''),
    frontendUrl: String(t.frontend_url || ''),
    callbackUrl: String(t.callback_url || ''),
    logoFileId: t.logo_file_id ? String(t.logo_file_id) : null,
    approvalStatus: String(t.approval_status || 'aktif'),
    approvalNotes: String(t.approval_notes || ''),
    productionApprovedBy: t.production_approved_by ? String(t.production_approved_by) : null,
    productionApprovedAt: t.production_approved_at ? String(t.production_approved_at) : null,
    status: String(t.status || 'aktif'),
    environment: String(t.environment || 'production'),
    integrationVersion: String(t.integration_version || 'v1'),
    modelMode: String(t.model_mode || 'model_a_shared'),
    deploymentNotes: String(t.deployment_notes || ''),
    dataClassification: String(t.data_classification || 'internal'),
    retentionDays: Number(t.retention_days || 365),
    quotaDailyRequests: Number(t.quota_daily_requests || 5000),
    quotaStorageMb: Number(t.quota_storage_mb || 100),
    requestsToday: Number(reqToday || 0),
    activeKeysCount: Number(activeKeysCount || 0),
    storageObjectsCount: Number(storageObjAgg?.c || 0) + Number(legacyFilesAgg?.c || 0),
    storageUsedBytes: Number(storageObjAgg?.totalBytes || 0) + Number(legacyFilesAgg?.totalBytes || 0),
    dbRowsCount: Number(dbRowsCount || 0),
    dbTablesCount: Number(dbTablesCount || 0),
    lastActiveAt: t.last_active_at ? String(t.last_active_at) : null,
    createdBy: String(t.created_by || ''),
    createdAt: String(t.created_at),
    updatedAt: String(t.updated_at),
  };
}

export function registerPlatformCoreRoutes(app: Express): void {
  // ==================== PRIORITY 1: CENTRAL API DASHBOARD & APPLICATION REGISTRY ====================

  app.get('/api/admin/api/overview', requireAuth, requireSuperAdminOnly, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const tenantId = req.query.tenantId ? String(req.query.tenantId).trim() : '';
    const windowParam = String(req.query.window || '24h').trim();
    const nowMs = Date.now();
    const windowMs =
      windowParam === '7d'
        ? 7 * 86_400_000
        : windowParam === '30d'
        ? 30 * 86_400_000
        : windowParam === 'all'
        ? 3650 * 86_400_000
        : 86_400_000;
    const sinceIso = new Date(nowMs - windowMs).toISOString();
    const todayPrefix = new Date(nowMs).toISOString().slice(0, 10);

    const allApps = db.prepare('SELECT id, approval_status, status FROM api_tenants').all() as Array<{
      id: string;
      approval_status: string;
      status: string;
    }>;

    const totalApps = allApps.length;
    const activeApps = allApps.filter((a) => a.status === 'aktif' && ['aktif', 'disetujui'].includes(a.approval_status || 'aktif')).length;
    const pendingApps = allApps.filter((a) => ['draft', 'menunggu_persetujuan'].includes(a.approval_status || '')).length;
    const inactiveApps = Math.max(0, totalApps - activeApps - pendingApps);

    const activeKeys = (
      db
        .prepare(
          tenantId
            ? "SELECT COUNT(*) AS c FROM api_keys WHERE tenant_id = ? AND status = 'aktif'"
            : "SELECT COUNT(*) AS c FROM api_keys WHERE status = 'aktif'"
        )
        .get(...(tenantId ? [tenantId] : [])) as { c: number }
    ).c;

    const logConds = ['created_at >= ?'];
    const logParams: string[] = [sinceIso];
    if (tenantId) {
      logConds.push('tenant_id = ?');
      logParams.push(tenantId);
    }

    const reqAgg = db
      .prepare(
        `SELECT
           COUNT(*) AS total,
           SUM(CASE WHEN status_code < 400 THEN 1 ELSE 0 END) AS ok_count,
           SUM(CASE WHEN status_code >= 400 THEN 1 ELSE 0 END) AS fail_count,
           AVG(latency_ms) AS avg_latency
         FROM api_usage_logs
         WHERE ${logConds.join(' AND ')}`
      )
      .get(...logParams) as { total: number; ok_count: number | null; fail_count: number | null; avg_latency: number | null };

    const todayReqCount = (
      db
        .prepare(
          tenantId
            ? 'SELECT COUNT(*) AS c FROM api_usage_logs WHERE tenant_id = ? AND substr(created_at, 1, 10) = ?'
            : 'SELECT COUNT(*) AS c FROM api_usage_logs WHERE substr(created_at, 1, 10) = ?'
        )
        .get(...(tenantId ? [tenantId, todayPrefix] : [todayPrefix])) as { c: number }
    ).c;

    const latencyRows = db
      .prepare(`SELECT latency_ms FROM api_usage_logs WHERE ${logConds.join(' AND ')} ORDER BY latency_ms ASC LIMIT 1000`)
      .all(...logParams) as Array<{ latency_ms: number }>;
    const p95LatencyMs =
      latencyRows.length > 0 ? Number(latencyRows[Math.min(latencyRows.length - 1, Math.floor(latencyRows.length * 0.95))].latency_ms || 0) : 0;

    const stPlatformBytes = (
      db
        .prepare(
          tenantId
            ? 'SELECT COALESCE(SUM(size_bytes), 0) AS b FROM platform_storage_objects WHERE tenant_id = ? AND soft_deleted_at IS NULL'
            : 'SELECT COALESCE(SUM(size_bytes), 0) AS b FROM platform_storage_objects WHERE soft_deleted_at IS NULL'
        )
        .get(...(tenantId ? [tenantId] : [])) as { b: number }
    ).b;
    const stLegacyBytes = (
      db
        .prepare(
          tenantId
            ? 'SELECT COALESCE(SUM(size_bytes), 0) AS b FROM api_tenant_files WHERE tenant_id = ?'
            : 'SELECT COALESCE(SUM(size_bytes), 0) AS b FROM api_tenant_files'
        )
        .get(...(tenantId ? [tenantId] : [])) as { b: number }
    ).b;
    const dbRowsTotal = (
      db
        .prepare(
          tenantId
            ? 'SELECT COUNT(*) AS c FROM platform_db_rows WHERE tenant_id = ? AND soft_deleted_at IS NULL'
            : 'SELECT COUNT(*) AS c FROM platform_db_rows WHERE soft_deleted_at IS NULL'
        )
        .get(...(tenantId ? [tenantId] : [])) as { c: number }
    ).c;

    let sqliteBytes = 0;
    try {
      if (fs.existsSync(DB_PATH)) sqliteBytes += fs.statSync(DB_PATH).size;
      if (fs.existsSync(`${DB_PATH}-wal`)) sqliteBytes += fs.statSync(`${DB_PATH}-wal`).size;
    } catch {
      // ignore
    }

    const emailSent = (
      db
        .prepare(
          tenantId
            ? "SELECT COUNT(*) AS c FROM platform_email_dispatches WHERE tenant_id = ? AND status IN ('Accepted', 'Delivered')"
            : "SELECT COUNT(*) AS c FROM platform_email_dispatches WHERE status IN ('Accepted', 'Delivered')"
        )
        .get(...(tenantId ? [tenantId] : [])) as { c: number }
    ).c;
    const whOk = (
      db
        .prepare(
          tenantId
            ? 'SELECT COUNT(*) AS c FROM api_tenant_webhook_logs WHERE tenant_id = ? AND success = 1'
            : 'SELECT COUNT(*) AS c FROM api_tenant_webhook_logs WHERE success = 1'
        )
        .get(...(tenantId ? [tenantId] : [])) as { c: number }
    ).c;
    const queuePending = (
      db
        .prepare("SELECT COUNT(*) AS c FROM platform_jobs WHERE status IN ('pending', 'processing', 'retry_waiting')")
        .get() as { c: number }
    ).c;
    const latestBackup = db
      .prepare('SELECT id, backup_name, size_bytes, checksum_sha256, status, created_at FROM backups ORDER BY created_at DESC LIMIT 1')
      .get() as Record<string, unknown> | undefined;
    const openIncidents = (
      db.prepare("SELECT COUNT(*) AS c FROM platform_incidents WHERE status != 'Resolved'").get() as { c: number }
    ).c;

    const totalWin = Number(reqAgg?.total || 0);
    const failedWin = Number(reqAgg?.fail_count || 0);
    const okWin = Number(reqAgg?.ok_count || 0);
    const errorRatePct = totalWin > 0 ? Number(((failedWin / totalWin) * 100).toFixed(2)) : 0;

    const hourlySeries = db
      .prepare(
        `SELECT substr(created_at, 1, 13) AS bucket,
                COUNT(*) AS total,
                SUM(CASE WHEN status_code >= 400 THEN 1 ELSE 0 END) AS failed,
                ROUND(AVG(latency_ms), 1) AS avg_latency
         FROM api_usage_logs
         WHERE ${logConds.join(' AND ')}
         GROUP BY bucket
         ORDER BY bucket DESC
         LIMIT 24`
      )
      .all(...logParams)
      .reverse();

    res.json({
      window: windowParam,
      tenantFilter: tenantId || null,
      summary: {
        totalApps,
        activeApps,
        inactiveApps,
        pendingApprovalApps: pendingApps,
        activeKeys: Number(activeKeys || 0),
        requestsToday: Number(todayReqCount || 0),
        requestsWindowTotal: totalWin,
        requestsSuccess: okWin,
        requestsFailed: failedWin,
        errorRatePct,
        avgLatencyMs: reqAgg?.avg_latency !== null ? Number(Number(reqAgg.avg_latency).toFixed(1)) : 0,
        p95LatencyMs,
        storageUsedBytes: Number(stPlatformBytes || 0) + Number(stLegacyBytes || 0),
        databaseRowsCount: Number(dbRowsTotal || 0),
        databaseFileBytes: sqliteBytes,
        emailsDeliveredOrAccepted: Number(emailSent || 0),
        webhooksSucceeded: Number(whOk || 0),
        queuePending: Number(queuePending || 0),
        openIncidents: Number(openIncidents || 0),
        latestBackup: latestBackup || null,
        serviceHealth: openIncidents > 0 ? 'degraded' : 'operational',
        emailRuntime: getEmailRuntimeStatus(),
        hostingModel: {
          active: 'Model A (External Application, Central Backend)',
          modelBStatus: 'Arsitektur Disiapkan — Belum Tersedia Runtime Hosting Terisolasi pada Server Saat Ini',
        },
      },
      hourlySeries,
    });
  });

  app.get('/api/admin/api/applications', requireAuth, requireSuperAdminOnly, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const statusFilter = req.query.status ? String(req.query.status).trim() : '';
    const rows = db.prepare('SELECT * FROM api_tenants ORDER BY created_at DESC').all() as Record<string, unknown>[];
    const mapped = rows
      .map((r) => mapTenantApplicationRow(db, r))
      .filter((a) => (!statusFilter ? true : a.approvalStatus === statusFilter || a.status === statusFilter));
    res.json({ applications: mapped });
  });

  app.post('/api/admin/api/applications', requireAuth, requireSuperAdminOnly, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    const db = getDb();
    const b = req.body ?? {};
    const name = String(b.name || '').trim();
    if (name.length < 2) {
      res.status(422).json({ error: 'Nama aplikasi wajib diisi minimal 2 karakter.' });
      return;
    }
    const slug = slugifyProvinceOrEntity(String(b.slug || name), 'app');
    if (db.prepare('SELECT id FROM api_tenants WHERE slug = ? LIMIT 1').get(slug)) {
      res.status(409).json({ error: `Slug aplikasi '${slug}' sudah digunakan.` });
      return;
    }

    const allowedWorkflowStatuses = new Set(['draft', 'menunggu_persetujuan', 'disetujui', 'aktif']);
    const initialApproval = allowedWorkflowStatuses.has(String(b.approvalStatus || ''))
      ? String(b.approvalStatus)
      : 'menunggu_persetujuan';
    const opStatus = ['disetujui', 'aktif'].includes(initialApproval) ? 'aktif' : 'nonaktif';

    const tenantId = `app-${crypto.randomUUID().slice(0, 10)}`;
    const now = new Date().toISOString();
    const quotaDailyRequests = Math.max(10, Math.min(2_000_000, Number(b.quotaDailyRequests || 10000) || 10000));
    const quotaStorageMb = Math.max(1, Math.min(100_000, Number(b.quotaStorageMb || 250) || 250));
    const allowedDomains = String(b.allowedDomains || b.primaryDomain || '').trim();

    db.prepare(
      `INSERT INTO api_tenants (
         id, slug, name, description, organization_name, allowed_domains, status,
         quota_daily_requests, quota_storage_mb, config_json,
         owner_name, org_unit, primary_domain, frontend_url, callback_url,
         approval_status, approval_notes, production_approved_by, production_approved_at,
         integration_version, data_classification, retention_days, environment, model_mode,
         created_by, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'model_a_shared', ?, ?, ?)`
    ).run(
      tenantId,
      slug,
      name,
      String(b.description || '').trim(),
      String(b.organizationName || name).trim(),
      allowedDomains,
      opStatus,
      quotaDailyRequests,
      quotaStorageMb,
      JSON.stringify({ category: String(b.category || 'eksternal') }),
      String(b.ownerName || user.fullName).trim(),
      String(b.orgUnit || 'Sekretariat Nasional').trim(),
      String(b.primaryDomain || '').trim(),
      String(b.frontendUrl || '').trim(),
      String(b.callbackUrl || '').trim(),
      initialApproval,
      String(b.approvalNotes || '').trim(),
      ['disetujui', 'aktif'].includes(initialApproval) ? user.fullName : null,
      ['disetujui', 'aktif'].includes(initialApproval) ? now : null,
      String(b.integrationVersion || 'v1').trim(),
      String(b.dataClassification || 'internal').trim(),
      Math.max(30, Math.min(3650, Number(b.retentionDays || 365) || 365)),
      b.environment === 'development' ? 'development' : 'production',
      user.fullName,
      now,
      now
    );

    ensureTenantDbSpace(db, tenantId, user.fullName);
    db.prepare(
      `INSERT OR IGNORE INTO platform_storage_buckets (id, tenant_id, bucket_slug, display_name, visibility, adapter_mode, created_by, created_at, updated_at)
       VALUES (?, ?, 'private-assets', 'Berkas Privat Default', 'private', 'local_private', ?, ?, ?)`
    ).run(`bkt-${crypto.randomUUID().slice(0, 10)}`, tenantId, user.fullName, now, now);

    recordPlatformAudit(db, user.fullName, 'REGISTER_APPLICATION', 'api_tenant', tenantId, `slug=${slug}; approval=${initialApproval}`);
    writeAuditLog(db, user, 'REGISTER_PLATFORM_APPLICATION', 'api_tenant', tenantId, 'berhasil', `slug=${slug}`);

    const created = db.prepare('SELECT * FROM api_tenants WHERE id = ? LIMIT 1').get(tenantId) as Record<string, unknown>;
    res.status(201).json({ ok: true, application: mapTenantApplicationRow(db, created) });
  });

  app.get('/api/admin/api/applications/:id', requireAuth, requireSuperAdminOnly, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const id = String(req.params.id || '').trim();
    const row = db.prepare('SELECT * FROM api_tenants WHERE id = ? OR slug = ? LIMIT 1').get(id, id) as Record<string, unknown> | undefined;
    if (!row) {
      res.status(404).json({ error: 'Aplikasi tidak ditemukan dalam registry.' });
      return;
    }
    const appId = String(row.id);
    const keys = db
      .prepare('SELECT id, integration_id, tenant_id, key_prefix, key_type, owner_name, description, ip_allowlist_json, origin_policy, scopes_json, status, expires_at, rate_limit_per_min, last_used_at, last_rotated_at, revoked_at, revoked_by, revoke_reason, created_by, created_at FROM api_keys WHERE tenant_id = ? ORDER BY created_at DESC')
      .all(appId) as Record<string, unknown>[];
    const space = ensureTenantDbSpace(db, appId, req.authUser!.fullName);
    const tables = db.prepare('SELECT * FROM platform_db_tables WHERE tenant_id = ? ORDER BY created_at DESC').all(appId) as Record<string, unknown>[];
    const buckets = db.prepare('SELECT * FROM platform_storage_buckets WHERE tenant_id = ? ORDER BY created_at DESC').all(appId) as Record<string, unknown>[];
    const webhooks = db
      .prepare('SELECT id, name, target_url, events_json, is_active, created_at, updated_at FROM api_tenant_webhooks WHERE tenant_id = ? ORDER BY created_at DESC')
      .all(appId);
    const recentLogs = db
      .prepare('SELECT * FROM api_usage_logs WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 80')
      .all(appId);

    res.json({
      application: mapTenantApplicationRow(db, row),
      keys: keys.map((k) => ({
        ...k,
        scopes: (() => {
          try {
            return JSON.parse(String(k.scopes_json || '[]'));
          } catch {
            return [];
          }
        })(),
        ipAllowlist: (() => {
          try {
            return JSON.parse(String(k.ip_allowlist_json || '[]'));
          } catch {
            return [];
          }
        })(),
      })),
      databaseSpace: space,
      tables,
      buckets,
      webhooks,
      recentLogs,
    });
  });

  app.patch('/api/admin/api/applications/:id', requireAuth, requireSuperAdminOnly, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    const db = getDb();
    const id = String(req.params.id || '').trim();
    const existing = db.prepare('SELECT * FROM api_tenants WHERE id = ? LIMIT 1').get(id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Aplikasi tidak ditemukan.' });
      return;
    }
    const b = req.body ?? {};
    const now = new Date().toISOString();
    db.prepare(
      `UPDATE api_tenants
       SET name = COALESCE(?, name),
           description = COALESCE(?, description),
           organization_name = COALESCE(?, organization_name),
           owner_name = COALESCE(?, owner_name),
           org_unit = COALESCE(?, org_unit),
           primary_domain = COALESCE(?, primary_domain),
           allowed_domains = COALESCE(?, allowed_domains),
           frontend_url = COALESCE(?, frontend_url),
           callback_url = COALESCE(?, callback_url),
           integration_version = COALESCE(?, integration_version),
           data_classification = COALESCE(?, data_classification),
           quota_daily_requests = COALESCE(?, quota_daily_requests),
           quota_storage_mb = COALESCE(?, quota_storage_mb),
           environment = COALESCE(?, environment),
           deployment_notes = COALESCE(?, deployment_notes),
           updated_at = ?
       WHERE id = ?`
    ).run(
      b.name !== undefined ? String(b.name).trim() : null,
      b.description !== undefined ? String(b.description).trim() : null,
      b.organizationName !== undefined ? String(b.organizationName).trim() : null,
      b.ownerName !== undefined ? String(b.ownerName).trim() : null,
      b.orgUnit !== undefined ? String(b.orgUnit).trim() : null,
      b.primaryDomain !== undefined ? String(b.primaryDomain).trim() : null,
      b.allowedDomains !== undefined ? String(b.allowedDomains).trim() : null,
      b.frontendUrl !== undefined ? String(b.frontendUrl).trim() : null,
      b.callbackUrl !== undefined ? String(b.callbackUrl).trim() : null,
      b.integrationVersion !== undefined ? String(b.integrationVersion).trim() : null,
      b.dataClassification !== undefined ? String(b.dataClassification).trim() : null,
      b.quotaDailyRequests !== undefined ? Math.max(10, Math.min(2_000_000, Number(b.quotaDailyRequests) || 5000)) : null,
      b.quotaStorageMb !== undefined ? Math.max(1, Math.min(100_000, Number(b.quotaStorageMb) || 100)) : null,
      b.environment && ['development', 'production'].includes(String(b.environment)) ? String(b.environment) : null,
      b.deploymentNotes !== undefined ? String(b.deploymentNotes).trim() : null,
      now,
      id
    );
    recordPlatformAudit(db, user.fullName, 'UPDATE_APPLICATION', 'api_tenant', id, 'Pembaruan profil aplikasi');
    const updated = db.prepare('SELECT * FROM api_tenants WHERE id = ? LIMIT 1').get(id) as Record<string, unknown>;
    res.json({ ok: true, application: mapTenantApplicationRow(db, updated) });
  });

  app.post('/api/admin/api/applications/:id/transition', requireAuth, requireSuperAdminOnly, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    const db = getDb();
    const id = String(req.params.id || '').trim();
    const existing = db.prepare('SELECT * FROM api_tenants WHERE id = ? LIMIT 1').get(id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Aplikasi tidak ditemukan.' });
      return;
    }
    const targetState = String(req.body?.targetStatus || '').trim();
    const validStates = new Set<ApplicationApprovalStatus>([
      'draft',
      'menunggu_persetujuan',
      'disetujui',
      'aktif',
      'ditangguhkan',
      'dinonaktifkan',
      'diarsipkan',
    ]);
    if (!validStates.has(targetState as ApplicationApprovalStatus)) {
      res.status(422).json({ error: 'Status siklus hidup aplikasi tidak valid.' });
      return;
    }
    const notes = String(req.body?.notes || '').trim();
    const opStatus = targetState === 'aktif' || targetState === 'disetujui' ? 'aktif' : targetState === 'ditangguhkan' ? 'ditangguhkan' : 'nonaktif';
    const now = new Date().toISOString();

    db.prepare(
      `UPDATE api_tenants
       SET approval_status = ?,
           status = ?,
           approval_notes = CASE WHEN ? != '' THEN ? ELSE approval_notes END,
           production_approved_by = CASE WHEN ? IN ('disetujui', 'aktif') THEN COALESCE(production_approved_by, ?) ELSE production_approved_by END,
           production_approved_at = CASE WHEN ? IN ('disetujui', 'aktif') THEN COALESCE(production_approved_at, ?) ELSE production_approved_at END,
           updated_at = ?
       WHERE id = ?`
    ).run(targetState, opStatus, notes, notes, targetState, user.fullName, targetState, now, now, id);

    recordPlatformAudit(db, user.fullName, 'TRANSITION_APPLICATION_STATUS', 'api_tenant', id, `${String(existing.approval_status)} -> ${targetState}${notes ? ` (${notes})` : ''}`);
    writeAuditLog(db, user, 'TRANSITION_API_APPLICATION', 'api_tenant', id, 'berhasil', `${targetState}: ${notes}`);
    const updated = db.prepare('SELECT * FROM api_tenants WHERE id = ? LIMIT 1').get(id) as Record<string, unknown>;
    res.json({ ok: true, application: mapTenantApplicationRow(db, updated) });
  });

  // ==================== API KEY & SCOPE MANAGEMENT ====================

  app.get('/api/admin/api/keys', requireAuth, requireSuperAdminOnly, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const tenantId = req.query.tenantId ? String(req.query.tenantId).trim() : '';
    const keys = db
      .prepare(
        `SELECT k.id, k.integration_id, k.tenant_id, k.key_prefix, k.key_type, k.owner_name, k.description,
                k.ip_allowlist_json, k.origin_policy, k.scopes_json, k.status, k.expires_at,
                k.rate_limit_per_min, k.last_used_at, k.last_rotated_at, k.revoked_at, k.revoked_by,
                k.revoke_reason, k.created_by, k.created_at,
                t.name AS application_name, t.slug AS application_slug, t.approval_status AS application_approval_status,
                i.environment AS integration_environment
         FROM api_keys k
         LEFT JOIN api_tenants t ON t.id = k.tenant_id
         LEFT JOIN api_integrations i ON i.id = k.integration_id
         ${tenantId ? 'WHERE k.tenant_id = ?' : ''}
         ORDER BY k.created_at DESC`
      )
      .all(...(tenantId ? [tenantId] : [])) as Record<string, unknown>[];

    res.json({
      keys: keys.map((k) => ({
        ...k,
        scopes: (() => {
          try {
            return JSON.parse(String(k.scopes_json || '[]'));
          } catch {
            return [];
          }
        })(),
        ipAllowlist: (() => {
          try {
            return JSON.parse(String(k.ip_allowlist_json || '[]'));
          } catch {
            return [];
          }
        })(),
      })),
    });
  });

  app.post('/api/admin/api/keys', requireAuth, requireSuperAdminOnly, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    const db = getDb();
    const b = req.body ?? {};
    const tenantId = String(b.tenantId || '').trim();
    const tenant = db.prepare('SELECT * FROM api_tenants WHERE id = ? LIMIT 1').get(tenantId) as Record<string, unknown> | undefined;
    if (!tenant) {
      res.status(404).json({ error: 'Aplikasi tujuan wajib dipilih dan terdaftar di registry.' });
      return;
    }

    const keyType: ApiKeyType = ['server_secret', 'public_client', 'webhook_secret'].includes(String(b.keyType))
      ? (String(b.keyType) as ApiKeyType)
      : 'server_secret';
    const env = b.environment === 'development' ? 'development' : 'production';
    const scopes = normalizeAllowedScopes(b.scopes);
    if (keyType !== 'webhook_secret' && scopes.length === 0) {
      res.status(422).json({ error: 'Pilih minimal satu permission scope yang sah.' });
      return;
    }

    let expiresAt: string | null = null;
    try {
      expiresAt = computeApiKeyExpiryIso(b.validityDays ?? 90);
    } catch (err) {
      res.status(422).json({ error: (err as Error).message });
      return;
    }

    const ipAllowlist = Array.isArray(b.ipAllowlist)
      ? b.ipAllowlist.map((x: unknown) => String(x || '').trim()).filter(Boolean)
      : String(b.ipAllowlist || '')
          .split(/[\s,]+/)
          .map((s) => s.trim())
          .filter(Boolean);
    const rateLimit = Math.max(5, Math.min(5000, Number(b.rateLimitPerMin || 120) || 120));
    const now = new Date().toISOString();

    let integRow = db
      .prepare('SELECT id FROM api_integrations WHERE tenant_id = ? AND environment = ? LIMIT 1')
      .get(tenantId, env) as { id: string } | undefined;
    if (!integRow) {
      const integId = `integ-${crypto.randomUUID().slice(0, 10)}`;
      db.prepare(
        `INSERT INTO api_integrations (id, tenant_id, name, description, external_app_name, category, environment, allowed_domains, rate_limit_per_min, status, created_by_user_id, created_by_name, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 'aplikasi_mitra', ?, ?, ?, 'aktif', ?, ?, ?, ?)`
      ).run(
        integId,
        tenantId,
        `${String(tenant.name)} (${env})`,
        `Konektor ${keyType} untuk ${String(tenant.slug)}`,
        String(tenant.organization_name || tenant.name),
        env,
        String(tenant.allowed_domains || ''),
        rateLimit,
        user.id,
        user.fullName,
        now,
        now
      );
      integRow = { id: integId };
    }

    const keyId = `key-${crypto.randomUUID().slice(0, 10)}`;
    const { plaintextKey, keyPrefix, keyHash } = generateHighEntropyApiKey(env);
    const effectivePrefix = keyType === 'public_client' ? keyPrefix.replace('dpbi_', 'dpbi_pub_') : keyType === 'webhook_secret' ? keyPrefix.replace('dpbi_', 'dpbi_whsec_') : keyPrefix;
    const effectivePlaintext = keyType === 'server_secret' ? plaintextKey : plaintextKey.replace(keyPrefix, effectivePrefix);
    const effectiveHash = hashApiKey(effectivePlaintext);

    db.prepare(
      `INSERT INTO api_keys (id, integration_id, tenant_id, key_prefix, key_hash, key_type, owner_name, description, ip_allowlist_json, origin_policy, scopes_json, status, expires_at, rate_limit_per_min, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'aktif', ?, ?, ?, ?)`
    ).run(
      keyId,
      integRow.id,
      tenantId,
      effectivePrefix,
      effectiveHash,
      keyType,
      String(b.ownerName || tenant.owner_name || user.fullName).trim(),
      String(b.description || '').trim(),
      JSON.stringify(ipAllowlist),
      String(b.originPolicy || 'strict'),
      JSON.stringify(scopes),
      expiresAt,
      rateLimit,
      user.fullName,
      now
    );

    const insScope = db.prepare('INSERT INTO api_key_scopes (key_id, scope, granted_at) VALUES (?, ?, ?)');
    for (const sc of scopes) insScope.run(keyId, sc, now);

    recordPlatformAudit(db, user.fullName, 'CREATE_PLATFORM_API_KEY', 'api_key', keyId, `tenant=${tenantId}; type=${keyType}; prefix=${effectivePrefix}`);
    writeAuditLog(db, user, 'CREATE_PLATFORM_API_KEY', 'api_key', keyId, 'berhasil', `${keyType} ${effectivePrefix}`);

    res.status(201).json({
      ok: true,
      key: {
        id: keyId,
        tenantId,
        integrationId: integRow.id,
        keyPrefix: effectivePrefix,
        keyType,
        ownerName: String(b.ownerName || tenant.owner_name || user.fullName).trim(),
        description: String(b.description || '').trim(),
        ipAllowlist,
        scopes,
        expiresAt,
        rateLimitPerMin: rateLimit,
        status: 'aktif',
        createdAt: now,
      },
      secretOnce: effectivePlaintext,
    });
  });

  app.post('/api/admin/api/keys/:keyId/rotate', requireAuth, requireSuperAdminOnly, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    const db = getDb();
    const keyId = String(req.params.keyId || '').trim();
    const oldKey = db.prepare('SELECT * FROM api_keys WHERE id = ? LIMIT 1').get(keyId) as Record<string, unknown> | undefined;
    if (!oldKey) {
      res.status(404).json({ error: 'API key tidak ditemukan.' });
      return;
    }
    const integ = db.prepare('SELECT environment FROM api_integrations WHERE id = ? LIMIT 1').get(String(oldKey.integration_id)) as { environment?: string } | undefined;
    const env = integ?.environment === 'development' ? 'development' : 'production';
    const keyType = String(oldKey.key_type || 'server_secret');
    const { plaintextKey, keyPrefix } = generateHighEntropyApiKey(env);
    const effectivePrefix = keyType === 'public_client' ? keyPrefix.replace('dpbi_', 'dpbi_pub_') : keyType === 'webhook_secret' ? keyPrefix.replace('dpbi_', 'dpbi_whsec_') : keyPrefix;
    const effectivePlaintext = keyType === 'server_secret' ? plaintextKey : plaintextKey.replace(keyPrefix, effectivePrefix);
    const effectiveHash = hashApiKey(effectivePlaintext);
    const now = new Date().toISOString();

    db.prepare(
      `UPDATE api_keys
       SET key_prefix = ?, key_hash = ?, status = 'aktif', last_rotated_at = ?
       WHERE id = ?`
    ).run(effectivePrefix, effectiveHash, now, keyId);

    recordPlatformAudit(db, user.fullName, 'ROTATE_PLATFORM_API_KEY', 'api_key', keyId, `newPrefix=${effectivePrefix}`);
    writeAuditLog(db, user, 'ROTATE_PLATFORM_API_KEY', 'api_key', keyId);
    res.json({ ok: true, keyId, keyPrefix: effectivePrefix, rotatedAt: now, secretOnce: effectivePlaintext });
  });

  app.post('/api/admin/api/keys/:keyId/revoke', requireAuth, requireSuperAdminOnly, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    const db = getDb();
    const keyId = String(req.params.keyId || '').trim();
    const existing = db.prepare('SELECT id, key_prefix FROM api_keys WHERE id = ? LIMIT 1').get(keyId) as { id: string; key_prefix: string } | undefined;
    if (!existing) {
      res.status(404).json({ error: 'API key tidak ditemukan.' });
      return;
    }
    const reason = String(req.body?.reason || 'Dicabut melalui API Center').trim();
    const now = new Date().toISOString();
    db.prepare(
      `UPDATE api_keys
       SET status = 'dicabut', revoked_at = ?, revoked_by = ?, revoke_reason = ?
       WHERE id = ?`
    ).run(now, user.fullName, reason, keyId);

    recordPlatformAudit(db, user.fullName, 'REVOKE_PLATFORM_API_KEY', 'api_key', keyId, `prefix=${existing.key_prefix}; reason=${reason}`);
    writeAuditLog(db, user, 'REVOKE_PLATFORM_API_KEY', 'api_key', keyId, 'berhasil', reason);
    res.json({ ok: true, keyId, status: 'dicabut', revokedAt: now });
  });

  app.get('/api/admin/api/scopes', requireAuth, requireSuperAdminOnly, (_req: AuthenticatedRequest, res: Response) => {
    res.json({
      scopes: ALL_API_SCOPES.map((s) => ({
        scope: s,
        ...ALL_API_SCOPE_META[s],
      })),
    });
  });

  app.get('/api/admin/api/audit', requireAuth, requireSuperAdminOnly, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const limit = Math.min(200, Math.max(10, Number(req.query.limit || 80) || 80));
    const apiAudits = db.prepare('SELECT * FROM api_audit_logs ORDER BY created_at DESC LIMIT ?').all(limit);
    const usageLogs = db.prepare('SELECT * FROM api_usage_logs ORDER BY created_at DESC LIMIT ?').all(limit);
    res.json({ apiAudits, usageLogs });
  });

  // External self-inspection / config endpoint
  app.get('/api/v1/platform/app/me', authenticatePlatformGateway('applications:read', { allowSandboxKeyForUnapprovedApp: true }), (req, res) => {
    const ctx = (req as PlatformGatewayReq).platformContext!;
    const db = getDb();
    const row = db.prepare('SELECT * FROM api_tenants WHERE id = ? LIMIT 1').get(ctx.tenantId) as Record<string, unknown>;
    sendPlatformEnvelope(req, res, {
      application: mapTenantApplicationRow(db, row),
      keyPrefix: ctx.keyPrefix,
      keyType: ctx.keyType,
      scopes: [...ctx.scopes],
    });
  });

  app.patch('/api/v1/platform/app/me', authenticatePlatformGateway('applications:write'), (req, res) => {
    const ctx = (req as PlatformGatewayReq).platformContext!;
    const db = getDb();
    const b = req.body ?? {};
    const now = new Date().toISOString();
    db.prepare(
      `UPDATE api_tenants
       SET callback_url = COALESCE(?, callback_url),
           integration_version = COALESCE(?, integration_version),
           updated_at = ?
       WHERE id = ?`
    ).run(
      b.callbackUrl !== undefined ? String(b.callbackUrl).trim() : null,
      b.integrationVersion !== undefined ? String(b.integrationVersion).trim() : null,
      now,
      ctx.tenantId
    );
    recordPlatformAudit(db, `key:${ctx.keyPrefix}`, 'APP_SELF_UPDATE_CONFIG', 'api_tenant', ctx.tenantId, 'Updated callbackUrl/integrationVersion', ctx.integrationId);
    const row = db.prepare('SELECT * FROM api_tenants WHERE id = ? LIMIT 1').get(ctx.tenantId) as Record<string, unknown>;
    sendPlatformEnvelope(req, res, { application: mapTenantApplicationRow(db, row) });
  });

  // ==================== PRIORITY 2: DATABASE AS A SERVICE (DBaaS) ====================

  app.get('/api/admin/api/database', requireAuth, requireSuperAdminOnly, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const tenants = db.prepare('SELECT * FROM api_tenants ORDER BY name ASC').all() as Record<string, unknown>[];
    const spaces = tenants.map((t) => {
      const tenantId = String(t.id);
      const sp = ensureTenantDbSpace(db, tenantId, req.authUser!.fullName)!;
      const tableCount = (db.prepare('SELECT COUNT(*) AS c FROM platform_db_tables WHERE tenant_id = ?').get(tenantId) as { c: number }).c;
      const rowCount = (db.prepare('SELECT COUNT(*) AS c FROM platform_db_rows WHERE tenant_id = ? AND soft_deleted_at IS NULL').get(tenantId) as { c: number }).c;
      return {
        tenantId,
        tenantSlug: String(t.slug),
        tenantName: String(t.name),
        space: sp,
        tableCount: Number(tableCount || 0),
        rowCount: Number(rowCount || 0),
      };
    });
    res.json({ spaces });
  });

  app.get('/api/admin/api/database/:applicationId', requireAuth, requireSuperAdminOnly, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const appId = String(req.params.applicationId || '').trim();
    const tenant = db.prepare('SELECT * FROM api_tenants WHERE id = ? OR slug = ? LIMIT 1').get(appId, appId) as Record<string, unknown> | undefined;
    if (!tenant) {
      res.status(404).json({ error: 'Aplikasi tidak ditemukan.' });
      return;
    }
    const tenantId = String(tenant.id);
    const space = ensureTenantDbSpace(db, tenantId, req.authUser!.fullName);
    const tables = db.prepare('SELECT * FROM platform_db_tables WHERE tenant_id = ? ORDER BY table_name ASC').all(tenantId) as Record<string, unknown>[];
    const mappedTables = tables.map((tbl) => {
      const cnt = (
        db
          .prepare('SELECT COUNT(*) AS c FROM platform_db_rows WHERE tenant_id = ? AND table_id = ? AND soft_deleted_at IS NULL')
          .get(tenantId, String(tbl.id)) as { c: number }
      ).c;
      return {
        ...tbl,
        columns: (() => {
          try {
            return JSON.parse(String(tbl.schema_columns_json || '[]'));
          } catch {
            return [];
          }
        })(),
        relations: (() => {
          try {
            return JSON.parse(String(tbl.relations_json || '[]'));
          } catch {
            return [];
          }
        })(),
        indexes: (() => {
          try {
            return JSON.parse(String(tbl.indexes_json || '[]'));
          } catch {
            return [];
          }
        })(),
        rowCount: Number(cnt || 0),
      };
    });
    res.json({ application: mapTenantApplicationRow(db, tenant), space, tables: mappedTables });
  });

  app.post('/api/admin/api/database/:applicationId/tables', requireAuth, requireSuperAdminOnly, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    const db = getDb();
    const appId = String(req.params.applicationId || '').trim();
    const space = ensureTenantDbSpace(db, appId, user.fullName);
    if (!space) {
      res.status(404).json({ error: 'Aplikasi tidak ditemukan.' });
      return;
    }
    const b = req.body ?? {};
    const tableName = String(b.tableName || '').trim().toLowerCase();
    if (!/^[a-z][a-z0-9_]{1,48}$/.test(tableName)) {
      res.status(422).json({ error: 'Nama tabel harus diawali huruf kecil dan hanya boleh berisi a-z, 0-9, serta underscore (2-49 karakter).' });
      return;
    }
    if (db.prepare('SELECT id FROM platform_db_tables WHERE tenant_id = ? AND table_name = ? LIMIT 1').get(appId, tableName)) {
      res.status(409).json({ error: `Tabel '${tableName}' sudah ada di space aplikasi ini.` });
      return;
    }
    const rawCols = Array.isArray(b.columns) ? b.columns : [];
    const columns: TableColumnDef[] = rawCols
      .map((c: Record<string, unknown>) => ({
        name: String(c.name || '').trim(),
        type: (['text', 'number', 'boolean', 'date', 'json'].includes(String(c.type)) ? String(c.type) : 'text') as TableColumnDef['type'],
        required: Boolean(c.required),
        filterable: c.filterable !== false,
        sortable: c.sortable !== false,
        defaultValue: c.defaultValue,
      }))
      .filter((c: TableColumnDef) => /^[a-z][a-z0-9_]{0,48}$/.test(c.name));

    if (columns.length === 0) {
      res.status(422).json({ error: 'Definisikan minimal satu kolom skema yang valid.' });
      return;
    }
    const id = `ptbl-${crypto.randomUUID().slice(0, 10)}`;
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO platform_db_tables (id, space_id, tenant_id, table_name, display_name, description, schema_columns_json, relations_json, indexes_json, allow_public_read, row_level_policy, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      String(space.id),
      appId,
      tableName,
      String(b.displayName || tableName).trim(),
      String(b.description || '').trim(),
      JSON.stringify(columns),
      JSON.stringify(Array.isArray(b.relations) ? b.relations : []),
      JSON.stringify(Array.isArray(b.indexes) ? b.indexes : []),
      b.allowPublicRead ? 1 : 0,
      String(b.rowLevelPolicy || 'tenant_strict'),
      user.fullName,
      now,
      now
    );

    recordPlatformAudit(db, user.fullName, 'CREATE_DBAAS_TABLE', 'platform_db_tables', id, `tenant=${appId}; table=${tableName}`);
    res.status(201).json({ ok: true, table: { id, tableName, columns } });
  });

  app.get('/api/admin/api/database/:applicationId/tables/:tableName/rows', requireAuth, requireSuperAdminOnly, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const appId = String(req.params.applicationId || '').trim();
    const tableName = String(req.params.tableName || '').trim().toLowerCase();
    const rows = db
      .prepare("SELECT * FROM platform_db_rows WHERE tenant_id = ? AND table_name = ? AND soft_deleted_at IS NULL ORDER BY updated_at DESC LIMIT 100")
      .all(appId, tableName) as Record<string, unknown>[];
    res.json({
      rows: rows.map((r) => ({
        id: String(r.id),
        externalRef: r.external_ref ? String(r.external_ref) : null,
        version: Number(r.version || 1),
        status: String(r.status || 'aktif'),
        data: (() => {
          try {
            return JSON.parse(String(r.data_json || '{}'));
          } catch {
            return {};
          }
        })(),
        createdAt: String(r.created_at),
        updatedAt: String(r.updated_at),
      })),
    });
  });

  app.post('/api/admin/api/database/:applicationId/tables/:tableName/rows', requireAuth, requireSuperAdminOnly, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    const db = getDb();
    const appId = String(req.params.applicationId || '').trim();
    const tableName = String(req.params.tableName || '').trim().toLowerCase();
    const tbl = db.prepare('SELECT * FROM platform_db_tables WHERE tenant_id = ? AND table_name = ? LIMIT 1').get(appId, tableName) as Record<string, unknown> | undefined;
    if (!tbl) {
      res.status(404).json({ error: 'Tabel tidak ditemukan.' });
      return;
    }
    const columns = JSON.parse(String(tbl.schema_columns_json || '[]')) as TableColumnDef[];
    const check = validateAndSanitizeRowPayload(req.body?.data ?? req.body, columns, 'insert');
    if (!check.ok) {
      res.status(422).json({ error: check.error });
      return;
    }
    const rowId = `row-${crypto.randomUUID().slice(0, 12)}`;
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO platform_db_rows (id, tenant_id, table_id, table_name, external_ref, data_json, version, status, created_by_key_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 1, 'aktif', ?, ?, ?)`
    ).run(rowId, appId, String(tbl.id), tableName, req.body?.externalRef ? String(req.body.externalRef).trim() : null, JSON.stringify(check.data), `admin:${user.id}`, now, now);

    res.status(201).json({ ok: true, id: rowId, data: check.data });
  });

  app.delete('/api/admin/api/database/:applicationId/tables/:tableName/rows/:rowId', requireAuth, requireSuperAdminOnly, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const appId = String(req.params.applicationId || '').trim();
    const tableName = String(req.params.tableName || '').trim().toLowerCase();
    const rowId = String(req.params.rowId || '').trim();
    const now = new Date().toISOString();
    const r = db
      .prepare('UPDATE platform_db_rows SET soft_deleted_at = ?, updated_at = ? WHERE id = ? AND tenant_id = ? AND table_name = ? AND soft_deleted_at IS NULL')
      .run(now, now, rowId, appId, tableName);
    if (Number(r.changes || 0) === 0) {
      res.status(404).json({ error: 'Baris data tidak ditemukan.' });
      return;
    }
    res.json({ ok: true, id: rowId });
  });

  // External DBaaS APIs
  // External DBaaS schema creation. A tenant can create tables only inside its own logical space.
  app.post('/api/v1/platform/database/schema', authenticatePlatformGateway('database:schema'), (req, res) => {
    const ctx = (req as PlatformGatewayReq).platformContext!;
    const db = getDb();
    const space = ensureTenantDbSpace(db, ctx.tenantId, `key:${ctx.keyPrefix}`);
    if (!space) {
      res.status(404).json({ success: false, error: { code: 'DB_SPACE_NOT_FOUND', message: 'Ruang database aplikasi tidak ditemukan.' } });
      return;
    }
    if (Number(space.read_only || 0) === 1) {
      res.status(403).json({ success: false, error: { code: 'DB_SPACE_READ_ONLY', message: 'Ruang database aplikasi sedang dalam mode hanya-baca.' } });
      return;
    }
    const b = req.body ?? {};
    const tableName = String(b.tableName || '').trim().toLowerCase();
    if (!/^[a-z][a-z0-9_]{1,48}$/.test(tableName)) {
      res.status(422).json({ success: false, error: { code: 'INVALID_TABLE_NAME', message: 'Nama tabel harus diawali huruf kecil dan hanya berisi a-z, 0-9, serta underscore (2-49 karakter).' } });
      return;
    }
    if (db.prepare('SELECT id FROM platform_db_tables WHERE tenant_id = ? AND table_name = ? LIMIT 1').get(ctx.tenantId, tableName)) {
      res.status(409).json({ success: false, error: { code: 'TABLE_EXISTS', message: `Tabel '${tableName}' sudah ada di ruang database aplikasi.` } });
      return;
    }
    const currentTables = Number((db.prepare('SELECT COUNT(*) AS c FROM platform_db_tables WHERE tenant_id = ?').get(ctx.tenantId) as { c: number }).c || 0);
    const tableQuota = Math.max(1, Number(space.quota_tables || 50));
    if (currentTables >= tableQuota) {
      res.status(413).json({ success: false, error: { code: 'TABLE_QUOTA_EXCEEDED', message: `Kuota tabel DBaaS (${tableQuota}) tercapai.` } });
      return;
    }
    const rawColumns = Array.isArray(b.columns) ? b.columns : [];
    if (rawColumns.length === 0 || rawColumns.length > 100) {
      res.status(422).json({ success: false, error: { code: 'INVALID_COLUMNS', message: 'Definisikan 1–100 kolom skema.' } });
      return;
    }
    const allowedTypes = new Set(['text', 'number', 'boolean', 'date', 'json']);
    const columns: TableColumnDef[] = [];
    const columnNames = new Set<string>();
    for (const raw of rawColumns) {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        res.status(422).json({ success: false, error: { code: 'INVALID_COLUMN', message: 'Definisi kolom harus berupa objek.' } });
        return;
      }
      const c = raw as Record<string, unknown>;
      const name = String(c.name || '').trim().toLowerCase();
      const type = String(c.type || 'text').trim().toLowerCase();
      if (!/^[a-z][a-z0-9_]{0,48}$/.test(name) || !allowedTypes.has(type) || columnNames.has(name)) {
        res.status(422).json({ success: false, error: { code: 'INVALID_COLUMN', message: `Definisi kolom '${name || '(kosong)'}' tidak valid atau duplikat.` } });
        return;
      }
      columnNames.add(name);
      const column: TableColumnDef = { name, type: type as TableColumnDef['type'], required: c.required === true, filterable: c.filterable !== false, sortable: c.sortable !== false };
      if (Object.prototype.hasOwnProperty.call(c, 'defaultValue')) column.defaultValue = c.defaultValue;
      columns.push(column);
    }
    const relations = Array.isArray(b.relations) ? b.relations.slice(0, 100) : [];
    const indexes = Array.isArray(b.indexes) ? b.indexes.slice(0, 100) : [];
    const id = `ptbl-${crypto.randomUUID().slice(0, 10)}`;
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO platform_db_tables (id, space_id, tenant_id, table_name, display_name, description, schema_columns_json, relations_json, indexes_json, allow_public_read, row_level_policy, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'tenant_strict', ?, ?, ?)`
    ).run(id, String(space.id), ctx.tenantId, tableName, String(b.displayName || tableName).trim().slice(0, 120), String(b.description || '').trim().slice(0, 500), JSON.stringify(columns), JSON.stringify(relations), JSON.stringify(indexes), `key:${ctx.keyPrefix}`, now, now);
    recordPlatformAudit(db, `key:${ctx.keyPrefix}`, 'DBAAS_CREATE_TABLE', 'platform_db_tables', id, `tenant=${ctx.tenantSlug}; table=${tableName}`, ctx.integrationId);
    sendPlatformEnvelope(req, res, { table: { id, tableName, displayName: String(b.displayName || tableName), columns, relations, indexes, rowLevelPolicy: 'tenant_strict' } }, { tenant: ctx.tenantSlug }, 201);
  });

  app.get('/api/v1/platform/database/schema', authenticatePlatformGateway('database:schema'), (req, res) => {
    const ctx = (req as PlatformGatewayReq).platformContext!;
    const db = getDb();
    const space = ensureTenantDbSpace(db, ctx.tenantId, `key:${ctx.keyPrefix}`);
    const tables = db.prepare('SELECT id, table_name, display_name, description, schema_columns_json, relations_json, indexes_json, row_level_policy, updated_at FROM platform_db_tables WHERE tenant_id = ? ORDER BY table_name ASC').all(ctx.tenantId) as Record<string, unknown>[];
    sendPlatformEnvelope(req, res, {
      space,
      tables: tables.map((t) => ({
        id: String(t.id),
        tableName: String(t.table_name),
        displayName: String(t.display_name),
        description: String(t.description || ''),
        columns: JSON.parse(String(t.schema_columns_json || '[]')),
        relations: JSON.parse(String(t.relations_json || '[]')),
        indexes: JSON.parse(String(t.indexes_json || '[]')),
        rowLevelPolicy: String(t.row_level_policy || 'tenant_strict'),
        updatedAt: String(t.updated_at),
      })),
    });
  });

  app.get('/api/v1/platform/data/:resource', authenticatePlatformGateway('database:read'), (req, res) => {
    const ctx = (req as PlatformGatewayReq).platformContext!;
    const db = getDb();
    const tableName = String(req.params.resource || '').trim().toLowerCase();
    const tbl = db.prepare('SELECT * FROM platform_db_tables WHERE tenant_id = ? AND table_name = ? LIMIT 1').get(ctx.tenantId, tableName) as Record<string, unknown> | undefined;
    if (!tbl) {
      res.status(404).json({ success: false, error: { code: 'RESOURCE_NOT_FOUND', message: `Tabel '${tableName}' tidak tersedia di database space aplikasi.` } });
      return;
    }
    const columns = JSON.parse(String(tbl.schema_columns_json || '[]')) as TableColumnDef[];
    const filterableFields = new Set(columns.filter((c) => c.filterable !== false).map((c) => c.name));
    const sortableFields = new Set(columns.filter((c) => c.sortable !== false).map((c) => c.name));

    const page = Math.max(1, Number(req.query.page || 1) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit || 25) || 25));
    const offset = (page - 1) * limit;
    const q = String(req.query.q || '').trim().toLowerCase();
    const externalRef = req.query.externalRef ? String(req.query.externalRef).trim() : null;
    const rawSort = String(req.query.sort || '-updatedAt').trim();
    const sortDesc = rawSort.startsWith('-');
    const sortField = sortDesc ? rawSort.slice(1) : rawSort;

    let allRows = db
      .prepare('SELECT * FROM platform_db_rows WHERE tenant_id = ? AND table_id = ? AND soft_deleted_at IS NULL')
      .all(ctx.tenantId, String(tbl.id)) as Record<string, unknown>[];

    let mapped = allRows.map((r) => ({
      id: String(r.id),
      externalRef: r.external_ref ? String(r.external_ref) : null,
      version: Number(r.version || 1),
      status: String(r.status || 'aktif'),
      data: JSON.parse(String(r.data_json || '{}')) as Record<string, unknown>,
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    }));

    if (externalRef) {
      mapped = mapped.filter((r) => r.externalRef === externalRef);
    }

    // Apply allowlisted field filters: filter[field]=value
    if (req.query.filter && typeof req.query.filter === 'object' && !Array.isArray(req.query.filter)) {
      for (const [fk, fv] of Object.entries(req.query.filter as Record<string, unknown>)) {
        if (!filterableFields.has(fk)) {
          res.status(422).json({ success: false, error: { code: 'INVALID_FILTER_FIELD', message: `Filter kolom '${fk}' tidak diizinkan oleh skema.` } });
          return;
        }
        const targetVal = String(fv ?? '').toLowerCase();
        mapped = mapped.filter((r) => String(r.data[fk] ?? '').toLowerCase() === targetVal);
      }
    }

    if (q) {
      mapped = mapped.filter(
        (r) =>
          (r.externalRef && r.externalRef.toLowerCase().includes(q)) ||
          JSON.stringify(r.data).toLowerCase().includes(q)
      );
    }

    mapped.sort((a, b) => {
      let va: string | number = a.updatedAt;
      let vb: string | number = b.updatedAt;
      if (sortField === 'createdAt') {
        va = a.createdAt;
        vb = b.createdAt;
      } else if (sortField !== 'updatedAt' && sortableFields.has(sortField)) {
        va = String(a.data[sortField] ?? '');
        vb = String(b.data[sortField] ?? '');
      }
      const cmp = va < vb ? -1 : va > vb ? 1 : 0;
      return sortDesc ? -cmp : cmp;
    });

    const total = mapped.length;
    const paged = mapped.slice(offset, offset + limit);
    sendPlatformEnvelope(req, res, { resource: tableName, rows: paged }, { tenant: ctx.tenantSlug, page, limit, total });
  });

  app.post('/api/v1/platform/data/:resource', authenticatePlatformGateway('database:write'), (req, res) => {
    const ctx = (req as PlatformGatewayReq).platformContext!;
    const db = getDb();
    const tableName = String(req.params.resource || '').trim().toLowerCase();
    const tbl = db.prepare('SELECT * FROM platform_db_tables WHERE tenant_id = ? AND table_name = ? LIMIT 1').get(ctx.tenantId, tableName) as Record<string, unknown> | undefined;
    if (!tbl) {
      res.status(404).json({ success: false, error: { code: 'RESOURCE_NOT_FOUND', message: `Tabel '${tableName}' tidak terdaftar.` } });
      return;
    }
    const space = ensureTenantDbSpace(db, ctx.tenantId, `key:${ctx.keyPrefix}`);
    const maxRows = Number(space?.quota_rows || 50000);
    const curRows = (db.prepare('SELECT COUNT(*) AS c FROM platform_db_rows WHERE tenant_id = ? AND soft_deleted_at IS NULL').get(ctx.tenantId) as { c: number }).c;
    if (curRows >= maxRows) {
      res.status(413).json({ success: false, error: { code: 'ROW_QUOTA_EXCEEDED', message: `Kuota baris database (${maxRows}) tercapai.` } });
      return;
    }

    const columns = JSON.parse(String(tbl.schema_columns_json || '[]')) as TableColumnDef[];
    const payloadRaw = req.body?.data !== undefined ? req.body.data : req.body;
    const check = validateAndSanitizeRowPayload(payloadRaw, columns, 'insert');
    if (!check.ok) {
      res.status(422).json({ success: false, error: { code: 'SCHEMA_VALIDATION_FAILED', message: check.error } });
      return;
    }

    const rowId = `row-${crypto.randomUUID().slice(0, 12)}`;
    const now = new Date().toISOString();
    const externalRef = req.body?.externalRef ? String(req.body.externalRef).trim().slice(0, 120) : null;
    db.prepare(
      `INSERT INTO platform_db_rows (id, tenant_id, table_id, table_name, external_ref, data_json, version, status, created_by_key_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 1, 'aktif', ?, ?, ?)`
    ).run(rowId, ctx.tenantId, String(tbl.id), tableName, externalRef, JSON.stringify(check.data), ctx.keyId, now, now);

    recordPlatformAudit(db, `key:${ctx.keyPrefix}`, 'DBAAS_INSERT_ROW', `platform_db_rows:${tableName}`, rowId, `tenant=${ctx.tenantSlug}`, ctx.integrationId);
    sendPlatformEnvelope(req, res, { id: rowId, resource: tableName, externalRef, data: check.data, version: 1, createdAt: now }, { tenant: ctx.tenantSlug }, 201);
  });

  app.get('/api/v1/platform/data/:resource/:id', authenticatePlatformGateway('database:read'), (req, res) => {
    const ctx = (req as PlatformGatewayReq).platformContext!;
    const db = getDb();
    const tableName = String(req.params.resource || '').trim().toLowerCase();
    const rowId = String(req.params.id || '').trim();
    const tbl = db.prepare('SELECT id FROM platform_db_tables WHERE tenant_id = ? AND table_name = ? LIMIT 1').get(ctx.tenantId, tableName) as { id: string } | undefined;
    if (!tbl) {
      res.status(404).json({ success: false, error: { code: 'RESOURCE_NOT_FOUND', message: `Tabel '${tableName}' tidak ditemukan di ruang database aplikasi.` } });
      return;
    }
    const row = db.prepare('SELECT * FROM platform_db_rows WHERE id = ? AND tenant_id = ? AND table_id = ? AND soft_deleted_at IS NULL LIMIT 1').get(rowId, ctx.tenantId, String(tbl.id)) as Record<string, unknown> | undefined;
    if (!row) {
      res.status(404).json({ success: false, error: { code: 'ROW_NOT_FOUND', message: 'Baris data tidak ditemukan pada ruang database aplikasi ini.' } });
      return;
    }
    let data: Record<string, unknown> = {};
    try { data = JSON.parse(String(row.data_json || '{}')) as Record<string, unknown>; } catch { data = {}; }
    sendPlatformEnvelope(req, res, { id: String(row.id), resource: tableName, externalRef: row.external_ref ? String(row.external_ref) : null, version: Number(row.version || 1), status: String(row.status || 'aktif'), data, createdAt: String(row.created_at), updatedAt: String(row.updated_at) }, { tenant: ctx.tenantSlug });
  });

  app.patch('/api/v1/platform/data/:resource/:id', authenticatePlatformGateway('database:write'), (req, res) => {
    const ctx = (req as PlatformGatewayReq).platformContext!;
    const db = getDb();
    const tableName = String(req.params.resource || '').trim().toLowerCase();
    const rowId = String(req.params.id || '').trim();
    const tbl = db.prepare('SELECT * FROM platform_db_tables WHERE tenant_id = ? AND table_name = ? LIMIT 1').get(ctx.tenantId, tableName) as Record<string, unknown> | undefined;
    if (!tbl) {
      res.status(404).json({ success: false, error: { code: 'RESOURCE_NOT_FOUND', message: `Tabel '${tableName}' tidak ditemukan.` } });
      return;
    }
    const row = db
      .prepare('SELECT * FROM platform_db_rows WHERE id = ? AND tenant_id = ? AND table_id = ? AND soft_deleted_at IS NULL LIMIT 1')
      .get(rowId, ctx.tenantId, String(tbl.id)) as Record<string, unknown> | undefined;
    if (!row) {
      res.status(404).json({ success: false, error: { code: 'ROW_NOT_FOUND', message: 'Baris data tidak ditemukan pada space aplikasi ini.' } });
      return;
    }
    const columns = JSON.parse(String(tbl.schema_columns_json || '[]')) as TableColumnDef[];
    const payloadRaw = req.body?.data !== undefined ? req.body.data : req.body;
    const check = validateAndSanitizeRowPayload(payloadRaw, columns, 'update');
    if (!check.ok) {
      res.status(422).json({ success: false, error: { code: 'SCHEMA_VALIDATION_FAILED', message: check.error } });
      return;
    }
    const prevData = JSON.parse(String(row.data_json || '{}')) as Record<string, unknown>;
    const merged = { ...prevData, ...check.data };
    const nextVer = Number(row.version || 1) + 1;
    const now = new Date().toISOString();
    db.prepare(
      'UPDATE platform_db_rows SET data_json = ?, version = ?, updated_by_key_id = ?, updated_at = ? WHERE id = ? AND tenant_id = ?'
    ).run(JSON.stringify(merged), nextVer, ctx.keyId, now, rowId, ctx.tenantId);

    recordPlatformAudit(db, `key:${ctx.keyPrefix}`, 'DBAAS_UPDATE_ROW', `platform_db_rows:${tableName}`, rowId, `v=${nextVer}`, ctx.integrationId);
    sendPlatformEnvelope(req, res, { id: rowId, resource: tableName, data: merged, version: nextVer, updatedAt: now }, { tenant: ctx.tenantSlug });
  });

  app.delete('/api/v1/platform/data/:resource/:id', authenticatePlatformGateway('database:write'), (req, res) => {
    const ctx = (req as PlatformGatewayReq).platformContext!;
    const db = getDb();
    const tableName = String(req.params.resource || '').trim().toLowerCase();
    const rowId = String(req.params.id || '').trim();
    const now = new Date().toISOString();
    const r = db
      .prepare('UPDATE platform_db_rows SET soft_deleted_at = ?, updated_by_key_id = ?, updated_at = ? WHERE id = ? AND tenant_id = ? AND table_name = ? AND soft_deleted_at IS NULL')
      .run(now, ctx.keyId, now, rowId, ctx.tenantId, tableName);
    if (Number(r.changes || 0) === 0) {
      res.status(404).json({ success: false, error: { code: 'ROW_NOT_FOUND', message: 'Baris data tidak ditemukan.' } });
      return;
    }
    recordPlatformAudit(db, `key:${ctx.keyPrefix}`, 'DBAAS_DELETE_ROW', `platform_db_rows:${tableName}`, rowId, `tenant=${ctx.tenantSlug}`, ctx.integrationId);
    sendPlatformEnvelope(req, res, { deleted: true, id: rowId, resource: tableName }, { tenant: ctx.tenantSlug });
  });

  app.post('/api/v1/platform/data/:resource/batch', authenticatePlatformGateway('database:write'), (req, res) => {
    const ctx = (req as PlatformGatewayReq).platformContext!;
    const db = getDb();
    const tableName = String(req.params.resource || '').trim().toLowerCase();
    const tbl = db.prepare('SELECT * FROM platform_db_tables WHERE tenant_id = ? AND table_name = ? LIMIT 1').get(ctx.tenantId, tableName) as Record<string, unknown> | undefined;
    if (!tbl) {
      res.status(404).json({ success: false, error: { code: 'RESOURCE_NOT_FOUND', message: `Tabel '${tableName}' tidak terdaftar.` } });
      return;
    }
    const ops = Array.isArray(req.body?.operations) ? req.body.operations : [];
    if (ops.length === 0 || ops.length > 100) {
      res.status(422).json({ success: false, error: { code: 'INVALID_BATCH', message: 'Batch harus berisi 1–100 operasi.' } });
      return;
    }
    const columns = JSON.parse(String(tbl.schema_columns_json || '[]')) as TableColumnDef[];
    const now = new Date().toISOString();
    const results: Array<{ op: string; id: string }> = [];

    db.exec('BEGIN IMMEDIATE;');
    try {
      for (const item of ops) {
        const opType = String(item?.op || 'insert');
        if (opType === 'insert') {
          const chk = validateAndSanitizeRowPayload(item?.data, columns, 'insert');
          if (!chk.ok) throw new Error(chk.error);
          const id = `row-${crypto.randomUUID().slice(0, 12)}`;
          db.prepare(
            `INSERT INTO platform_db_rows (id, tenant_id, table_id, table_name, external_ref, data_json, version, status, created_by_key_id, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, 1, 'aktif', ?, ?, ?)`
          ).run(id, ctx.tenantId, String(tbl.id), tableName, item?.externalRef ? String(item.externalRef) : null, JSON.stringify(chk.data), ctx.keyId, now, now);
          results.push({ op: 'insert', id });
        } else if (opType === 'update') {
          const id = String(item?.id || '').trim();
          const row = db
            .prepare('SELECT * FROM platform_db_rows WHERE id = ? AND tenant_id = ? AND table_id = ? AND soft_deleted_at IS NULL LIMIT 1')
            .get(id, ctx.tenantId, String(tbl.id)) as Record<string, unknown> | undefined;
          if (!row) throw new Error(`Baris '${id}' tidak ditemukan untuk batch update.`);
          const chk = validateAndSanitizeRowPayload(item?.data, columns, 'update');
          if (!chk.ok) throw new Error(chk.error);
          const merged = { ...(JSON.parse(String(row.data_json || '{}')) as Record<string, unknown>), ...chk.data };
          db.prepare('UPDATE platform_db_rows SET data_json = ?, version = version + 1, updated_by_key_id = ?, updated_at = ? WHERE id = ? AND tenant_id = ?')
            .run(JSON.stringify(merged), ctx.keyId, now, id, ctx.tenantId);
          results.push({ op: 'update', id });
        } else if (opType === 'delete') {
          const id = String(item?.id || '').trim();
          const del = db
            .prepare('UPDATE platform_db_rows SET soft_deleted_at = ?, updated_by_key_id = ?, updated_at = ? WHERE id = ? AND tenant_id = ? AND table_id = ? AND soft_deleted_at IS NULL')
            .run(now, ctx.keyId, now, id, ctx.tenantId, String(tbl.id));
          if (Number(del.changes || 0) === 0) throw new Error(`Baris '${id}' tidak ditemukan untuk batch delete.`);
          results.push({ op: 'delete', id });
        } else {
          throw new Error(`Operasi batch '${opType}' tidak dikenali.`);
        }
      }
      db.exec('COMMIT;');
    } catch (err) {
      try {
        db.exec('ROLLBACK;');
      } catch {
        // ignore
      }
      res.status(422).json({
        success: false,
        error: {
          code: 'BATCH_TRANSACTION_ROLLED_BACK',
          message: err instanceof Error ? err.message : 'Transaksi batch dibatalkan.',
        },
      });
      return;
    }

    recordPlatformAudit(db, `key:${ctx.keyPrefix}`, 'DBAAS_BATCH_TX', `platform_db_rows:${tableName}`, `${results.length} ops`, `tenant=${ctx.tenantSlug}`, ctx.integrationId);
    sendPlatformEnvelope(req, res, { committed: true, count: results.length, results }, { tenant: ctx.tenantSlug }, 201);
  });

  // ==================== PRIORITY 2: STORAGE AS A SERVICE ====================

  app.get('/api/admin/api/storage', requireAuth, requireSuperAdminOnly, (_req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const tenants = db.prepare('SELECT * FROM api_tenants ORDER BY name ASC').all() as Record<string, unknown>[];
    const summary = tenants.map((t) => {
      const tenantId = String(t.id);
      const buckets = db.prepare('SELECT COUNT(*) AS c FROM platform_storage_buckets WHERE tenant_id = ?').get(tenantId) as { c: number };
      const objs = db
        .prepare('SELECT COUNT(*) AS c, COALESCE(SUM(size_bytes), 0) AS bytes FROM platform_storage_objects WHERE tenant_id = ? AND soft_deleted_at IS NULL')
        .get(tenantId) as { c: number; bytes: number };
      const trash = db
        .prepare('SELECT COUNT(*) AS c, COALESCE(SUM(size_bytes), 0) AS bytes FROM platform_storage_objects WHERE tenant_id = ? AND soft_deleted_at IS NOT NULL')
        .get(tenantId) as { c: number; bytes: number };
      return {
        tenantId,
        tenantSlug: String(t.slug),
        tenantName: String(t.name),
        quotaStorageMb: Number(t.quota_storage_mb || 100),
        bucketCount: Number(buckets.c || 0),
        objectCount: Number(objs.c || 0),
        usedBytes: Number(objs.bytes || 0),
        trashCount: Number(trash.c || 0),
        trashBytes: Number(trash.bytes || 0),
      };
    });
    res.json({ adapters: getStorageAdapterOverview(), summary });
  });

  app.get('/api/admin/api/storage/:applicationId', requireAuth, requireSuperAdminOnly, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const appId = String(req.params.applicationId || '').trim();
    const tenant = db.prepare('SELECT * FROM api_tenants WHERE id = ? OR slug = ? LIMIT 1').get(appId, appId) as Record<string, unknown> | undefined;
    if (!tenant) {
      res.status(404).json({ error: 'Aplikasi tidak ditemukan.' });
      return;
    }
    const tenantId = String(tenant.id);
    const buckets = db.prepare('SELECT * FROM platform_storage_buckets WHERE tenant_id = ? ORDER BY bucket_slug ASC').all(tenantId);
    const objects = db
      .prepare('SELECT * FROM platform_storage_objects WHERE tenant_id = ? ORDER BY updated_at DESC LIMIT 200')
      .all(tenantId) as Record<string, unknown>[];
    const duplicates = db
      .prepare(
        `SELECT checksum_sha256, COUNT(*) AS cnt, SUM(size_bytes) AS total_bytes
         FROM platform_storage_objects
         WHERE tenant_id = ? AND soft_deleted_at IS NULL
         GROUP BY checksum_sha256
         HAVING COUNT(*) > 1`
      )
      .all(tenantId);
    const largestFiles = db
      .prepare('SELECT id, bucket_slug, object_key, file_name, size_bytes, mime_type FROM platform_storage_objects WHERE tenant_id = ? AND soft_deleted_at IS NULL ORDER BY size_bytes DESC LIMIT 10')
      .all(tenantId);

    res.json({
      application: mapTenantApplicationRow(db, tenant),
      adapters: getStorageAdapterOverview(),
      buckets,
      objects: objects.map((o) => ({
        ...o,
        references: findPlatformObjectReferences(db, String(o.id), String(o.stored_file_id)),
      })),
      analysis: { duplicates, largestFiles },
    });
  });

  app.post('/api/admin/api/storage/:applicationId/buckets', requireAuth, requireSuperAdminOnly, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    const db = getDb();
    const appId = String(req.params.applicationId || '').trim();
    const tenant = db.prepare('SELECT id FROM api_tenants WHERE id = ? LIMIT 1').get(appId);
    if (!tenant) {
      res.status(404).json({ error: 'Aplikasi tidak ditemukan.' });
      return;
    }
    const bucketSlug = slugifyProvinceOrEntity(String(req.body?.bucketSlug || req.body?.displayName || ''), 'bucket');
    if (db.prepare('SELECT id FROM platform_storage_buckets WHERE tenant_id = ? AND bucket_slug = ? LIMIT 1').get(appId, bucketSlug)) {
      res.status(409).json({ error: `Bucket '${bucketSlug}' sudah ada pada aplikasi ini.` });
      return;
    }
    const visibility = req.body?.visibility === 'public' ? 'public' : 'private';
    const adapterMode = req.body?.adapterMode === 's3_compatible' ? 's3_compatible' : 'local_private';
    const id = `bkt-${crypto.randomUUID().slice(0, 10)}`;
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO platform_storage_buckets (id, tenant_id, bucket_slug, display_name, visibility, adapter_mode, max_file_size_bytes, retention_days, versioning_enabled, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      appId,
      bucketSlug,
      String(req.body?.displayName || bucketSlug).trim(),
      visibility,
      adapterMode,
      Math.max(1024, Math.min(50 * 1024 * 1024, Number(req.body?.maxFileSizeBytes || 10_485_760) || 10_485_760)),
      Math.max(7, Math.min(3650, Number(req.body?.retentionDays || 365) || 365)),
      req.body?.versioningEnabled === false ? 0 : 1,
      user.fullName,
      now,
      now
    );
    recordPlatformAudit(db, user.fullName, 'CREATE_STORAGE_BUCKET', 'platform_storage_buckets', id, `tenant=${appId}; slug=${bucketSlug}; vis=${visibility}`);
    res.status(201).json({ ok: true, id, bucketSlug, visibility });
  });

  app.post(
    '/api/admin/api/storage/:applicationId/buckets/:bucketSlug/upload',
    requireAuth,
    requireSuperAdminOnly,
    platformFileUpload.single('file'),
    (req: AuthenticatedRequest, res: Response) => {
      const user = req.authUser!;
      const db = getDb();
      const appId = String(req.params.applicationId || '').trim();
      const bucketSlug = String(req.params.bucketSlug || '').trim();
      const tenant = db.prepare('SELECT id, quota_storage_mb FROM api_tenants WHERE id = ? LIMIT 1').get(appId) as
        | { id: string; quota_storage_mb: number }
        | undefined;
      const bucket = db
        .prepare('SELECT * FROM platform_storage_buckets WHERE tenant_id = ? AND bucket_slug = ? LIMIT 1')
        .get(appId, bucketSlug) as Record<string, unknown> | undefined;
      if (!tenant || !bucket) {
        res.status(404).json({ error: 'Aplikasi atau bucket tidak ditemukan.' });
        return;
      }
      if (!req.file) {
        res.status(422).json({ error: 'Berkas pada field "file" wajib disertakan.' });
        return;
      }
      const magic = inspectFileMagicBytes(req.file.buffer, req.file.mimetype, req.file.originalname, {
        allowRichDocumentMedia: true,
        allowOfficeDocs: true,
      });
      if (!magic.valid) {
        res.status(422).json({ error: magic.reason || 'Format atau isi berkas ditolak oleh inspeksi keamanan.' });
        return;
      }
      const usedRow = db
        .prepare('SELECT COALESCE(SUM(size_bytes), 0) AS b FROM platform_storage_objects WHERE tenant_id = ? AND soft_deleted_at IS NULL')
        .get(appId) as { b: number };
      const maxQuotaBytes = Number(tenant.quota_storage_mb || 100) * 1024 * 1024;
      if (Number(usedRow.b || 0) + req.file.size > maxQuotaBytes) {
        res.status(413).json({ error: `Kuota storage aplikasi (${tenant.quota_storage_mb} MB) terlampaui.` });
        return;
      }

      const { folderPath, objectKey, cleanFileName } = normalizeObjectKeyPath(
        req.body?.folder ? String(req.body.folder) : '/',
        req.file.originalname
      );
      const written = localPlatformStorage.writeObject({
        tenantId: appId,
        bucketSlug,
        objectKey,
        originalName: cleanFileName,
        mimeType: magic.detectedMime,
        buffer: req.file.buffer,
      });
      const storedFileId = crypto.randomUUID();
      const objId = `pobj-${crypto.randomUUID().slice(0, 12)}`;
      const now = new Date().toISOString();
      const vis = req.body?.visibility === 'public' && String(bucket.visibility) === 'public' ? 'public' : String(bucket.visibility || 'private');

      db.prepare(
        `INSERT INTO stored_files (id, original_name, stored_name, mime_type, size_bytes, checksum_sha256, module, uploaded_by, is_archived, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 'platform_storage', ?, 0, ?)`
      ).run(storedFileId, cleanFileName, written.storedName, magic.detectedMime, written.sizeBytes, written.checksumSha256, `tenant:${appId}`, now);

      const existingObj = db
        .prepare('SELECT * FROM platform_storage_objects WHERE tenant_id = ? AND bucket_slug = ? AND object_key = ? LIMIT 1')
        .get(appId, bucketSlug, objectKey) as Record<string, unknown> | undefined;

      if (existingObj) {
        const nextVer = Number(existingObj.current_version || 1) + 1;
        db.prepare(
          `UPDATE platform_storage_objects
           SET stored_file_id = ?, mime_type = ?, size_bytes = ?, checksum_sha256 = ?, current_version = ?, soft_deleted_at = NULL, updated_at = ?
           WHERE id = ?`
        ).run(storedFileId, magic.detectedMime, written.sizeBytes, written.checksumSha256, nextVer, now, String(existingObj.id));
        db.prepare(
          `INSERT INTO platform_storage_versions (id, object_id, tenant_id, version_number, stored_file_id, size_bytes, checksum_sha256, change_note, created_by, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'Unggah versi baru via API Center', ?, ?)`
        ).run(crypto.randomUUID(), String(existingObj.id), appId, nextVer, storedFileId, written.sizeBytes, written.checksumSha256, user.fullName, now);
        res.status(200).json({ ok: true, id: String(existingObj.id), version: nextVer, checksumSha256: written.checksumSha256 });
        return;
      }

      db.prepare(
        `INSERT INTO platform_storage_objects (id, tenant_id, bucket_id, bucket_slug, folder_path, object_key, file_name, stored_file_id, mime_type, size_bytes, checksum_sha256, visibility, current_version, uploaded_by_user, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`
      ).run(objId, appId, String(bucket.id), bucketSlug, folderPath, objectKey, cleanFileName, storedFileId, magic.detectedMime, written.sizeBytes, written.checksumSha256, vis, user.fullName, now, now);

      db.prepare(
        `INSERT INTO platform_storage_versions (id, object_id, tenant_id, version_number, stored_file_id, size_bytes, checksum_sha256, change_note, created_by, created_at)
         VALUES (?, ?, ?, 1, ?, ?, ?, 'Unggah awal', ?, ?)`
      ).run(crypto.randomUUID(), objId, appId, storedFileId, written.sizeBytes, written.checksumSha256, user.fullName, now);

      recordPlatformAudit(db, user.fullName, 'UPLOAD_STORAGE_OBJECT', 'platform_storage_objects', objId, `tenant=${appId}; key=${bucketSlug}/${objectKey}`);
      res.status(201).json({ ok: true, id: objId, objectKey, checksumSha256: written.checksumSha256 });
    }
  );

  app.post('/api/admin/api/storage/:applicationId/objects/:objectId/actions', requireAuth, requireSuperAdminOnly, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    const db = getDb();
    const appId = String(req.params.applicationId || '').trim();
    const objectId = String(req.params.objectId || '').trim();
    const action = String(req.body?.action || '').trim();
    const obj = db
      .prepare('SELECT * FROM platform_storage_objects WHERE id = ? AND tenant_id = ? LIMIT 1')
      .get(objectId, appId) as Record<string, unknown> | undefined;
    if (!obj) {
      res.status(404).json({ error: 'Objek penyimpanan tidak ditemukan.' });
      return;
    }
    const now = new Date().toISOString();

    if (action === 'signed_url') {
      const ttlMinutes = Math.max(1, Math.min(10080, Number(req.body?.expiresInMinutes || 60) || 60));
      const rawToken = `psig_${crypto.randomBytes(24).toString('base64url')}`;
      const expiresAt = new Date(Date.now() + ttlMinutes * 60_000).toISOString();
      db.prepare(
        `INSERT INTO platform_signed_urls (id, token_hash, object_id, tenant_id, expires_at, max_uses, created_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(crypto.randomUUID(), computeSignedUrlTokenHash(rawToken), objectId, appId, expiresAt, Number(req.body?.maxUses || 0) || 0, user.fullName, now);
      res.json({ ok: true, signedUrl: `/api/v1/platform/storage/signed/${rawToken}`, expiresAt });
      return;
    }

    if (action === 'soft_delete') {
      db.prepare('UPDATE platform_storage_objects SET soft_deleted_at = ?, updated_at = ? WHERE id = ? AND tenant_id = ?').run(now, now, objectId, appId);
      res.json({ ok: true, status: 'soft_deleted' });
      return;
    }

    if (action === 'restore') {
      db.prepare('UPDATE platform_storage_objects SET soft_deleted_at = NULL, updated_at = ? WHERE id = ? AND tenant_id = ?').run(now, objectId, appId);
      res.json({ ok: true, status: 'restored' });
      return;
    }

    if (action === 'permanent_delete') {
      const refs = findPlatformObjectReferences(db, objectId, String(obj.stored_file_id));
      if (refs.length > 0 && req.body?.force !== true) {
        res.status(409).json({
          error: `Berkas masih direferensikan oleh ${refs.length} entitas aktif (${refs[0].detail}). Hapus referensi terlebih dahulu.`,
          references: refs,
        });
        return;
      }
      const sfRow = db.prepare('SELECT stored_name FROM stored_files WHERE id = ? LIMIT 1').get(String(obj.stored_file_id)) as { stored_name?: string } | undefined;
      const inUseElsewhere = isStoredFileReferencedElsewhere(db, String(obj.stored_file_id), objectId);
      db.prepare('DELETE FROM platform_signed_urls WHERE object_id = ?').run(objectId);
      db.prepare('DELETE FROM platform_storage_versions WHERE object_id = ?').run(objectId);
      db.prepare('DELETE FROM platform_storage_objects WHERE id = ? AND tenant_id = ?').run(objectId, appId);
      if (!inUseElsewhere && sfRow?.stored_name) {
        localPlatformStorage.deleteObjectPhysical(sfRow.stored_name);
        db.prepare('DELETE FROM stored_files WHERE id = ?').run(String(obj.stored_file_id));
      }
      recordPlatformAudit(db, user.fullName, 'PURGE_STORAGE_OBJECT', 'platform_storage_objects', objectId, `tenant=${appId}; physicalRemoved=${!inUseElsewhere}`);
      res.json({ ok: true, deleted: true, physicalRemoved: !inUseElsewhere });
      return;
    }

    if (action === 'rename' || action === 'move') {
      const targetFolder = action === 'move' ? String(req.body?.targetFolder || '/') : String(obj.folder_path || '/');
      const targetName = action === 'rename' ? String(req.body?.newName || obj.file_name) : String(obj.file_name);
      const { folderPath, objectKey, cleanFileName } = normalizeObjectKeyPath(targetFolder, targetName);
      if (db.prepare('SELECT id FROM platform_storage_objects WHERE tenant_id = ? AND bucket_slug = ? AND object_key = ? AND id != ? LIMIT 1').get(appId, String(obj.bucket_slug), objectKey, objectId)) {
        res.status(409).json({ error: `Objek '${objectKey}' sudah ada pada bucket tersebut.` });
        return;
      }
      db.prepare('UPDATE platform_storage_objects SET folder_path = ?, object_key = ?, file_name = ?, updated_at = ? WHERE id = ? AND tenant_id = ?')
        .run(folderPath, objectKey, cleanFileName, now, objectId, appId);
      res.json({ ok: true, objectKey, fileName: cleanFileName });
      return;
    }

    if (action === 'copy') {
      const copyName = String(req.body?.newName || `copy-${String(obj.file_name)}`).trim();
      const { folderPath, objectKey, cleanFileName } = normalizeObjectKeyPath(String(obj.folder_path || '/'), copyName);
      const newObjId = `pobj-${crypto.randomUUID().slice(0, 12)}`;
      db.prepare(
        `INSERT INTO platform_storage_objects (id, tenant_id, bucket_id, bucket_slug, folder_path, object_key, file_name, stored_file_id, mime_type, size_bytes, checksum_sha256, visibility, current_version, uploaded_by_user, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`
      ).run(newObjId, appId, String(obj.bucket_id), String(obj.bucket_slug), folderPath, objectKey, cleanFileName, String(obj.stored_file_id), String(obj.mime_type), Number(obj.size_bytes), String(obj.checksum_sha256), String(obj.visibility), user.fullName, now, now);
      res.status(201).json({ ok: true, id: newObjId, objectKey });
      return;
    }

    res.status(422).json({ error: `Aksi '${action}' tidak dikenali.` });
  });

  // External Storage API (/api/v1/platform/storage/*)
  app.get('/api/v1/platform/storage/buckets', authenticatePlatformGateway('storage:read'), (req, res) => {
    const ctx = (req as PlatformGatewayReq).platformContext!;
    const db = getDb();
    const buckets = db.prepare('SELECT id, bucket_slug, display_name, visibility, adapter_mode, max_file_size_bytes, retention_days, versioning_enabled, created_at FROM platform_storage_buckets WHERE tenant_id = ? ORDER BY bucket_slug ASC').all(ctx.tenantId);
    sendPlatformEnvelope(req, res, { buckets, adapters: getStorageAdapterOverview() }, { tenant: ctx.tenantSlug });
  });

  app.post('/api/v1/platform/storage/buckets', authenticatePlatformGateway('storage:write'), (req, res) => {
    const ctx = (req as PlatformGatewayReq).platformContext!;
    const db = getDb();
    const slug = slugifyProvinceOrEntity(String(req.body?.bucketSlug || req.body?.displayName || ''), 'bucket');
    if (db.prepare('SELECT id FROM platform_storage_buckets WHERE tenant_id = ? AND bucket_slug = ? LIMIT 1').get(ctx.tenantId, slug)) {
      res.status(409).json({ success: false, error: { code: 'BUCKET_EXISTS', message: `Bucket '${slug}' sudah ada.` } });
      return;
    }
    const visibility = req.body?.visibility === 'public' ? 'public' : 'private';
    const id = `bkt-${crypto.randomUUID().slice(0, 10)}`;
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO platform_storage_buckets (id, tenant_id, bucket_slug, display_name, visibility, adapter_mode, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'local_private', ?, ?, ?)`
    ).run(id, ctx.tenantId, slug, String(req.body?.displayName || slug).trim(), visibility, `key:${ctx.keyPrefix}`, now, now);
    sendPlatformEnvelope(req, res, { id, bucketSlug: slug, visibility, createdAt: now }, { tenant: ctx.tenantSlug }, 201);
  });

  app.get('/api/v1/platform/storage/:bucket/objects', authenticatePlatformGateway('storage:read'), (req, res) => {
    const ctx = (req as PlatformGatewayReq).platformContext!;
    const db = getDb();
    const bucketSlug = String(req.params.bucket || '').trim();
    const rows = db
      .prepare('SELECT id, bucket_slug, folder_path, object_key, file_name, mime_type, size_bytes, checksum_sha256, visibility, current_version, created_at, updated_at FROM platform_storage_objects WHERE tenant_id = ? AND bucket_slug = ? AND soft_deleted_at IS NULL ORDER BY updated_at DESC LIMIT 200')
      .all(ctx.tenantId, bucketSlug) as Record<string, unknown>[];
    sendPlatformEnvelope(
      req,
      res,
      {
        objects: rows.map((r) => ({
          id: String(r.id),
          bucketSlug: String(r.bucket_slug),
          folderPath: String(r.folder_path),
          objectKey: String(r.object_key),
          fileName: String(r.file_name),
          mimeType: String(r.mime_type),
          sizeBytes: Number(r.size_bytes),
          checksumSha256: String(r.checksum_sha256),
          visibility: String(r.visibility),
          currentVersion: Number(r.current_version || 1),
          publicUrl: String(r.visibility) === 'public' ? `/api/v1/platform/storage/public/${ctx.tenantSlug}/${bucketSlug}/${String(r.object_key)}` : null,
          createdAt: String(r.created_at),
          updatedAt: String(r.updated_at),
        })),
      },
      { tenant: ctx.tenantSlug }
    );
  });

  app.post(
    '/api/v1/platform/storage/:bucket/upload',
    authenticatePlatformGateway('storage:write'),
    platformFileUpload.single('file'),
    (req, res) => {
      const ctx = (req as PlatformGatewayReq).platformContext!;
      const db = getDb();
      const bucketSlug = String(req.params.bucket || '').trim();
      const bucket = db
        .prepare('SELECT * FROM platform_storage_buckets WHERE tenant_id = ? AND bucket_slug = ? LIMIT 1')
        .get(ctx.tenantId, bucketSlug) as Record<string, unknown> | undefined;
      if (!bucket) {
        res.status(404).json({ success: false, error: { code: 'BUCKET_NOT_FOUND', message: `Bucket '${bucketSlug}' tidak terdaftar.` } });
        return;
      }
      if (!req.file) {
        res.status(422).json({ success: false, error: { code: 'MISSING_FILE', message: 'Field multipart "file" wajib disertakan.' } });
        return;
      }
      const magic = inspectFileMagicBytes(req.file.buffer, req.file.mimetype, req.file.originalname, {
        allowRichDocumentMedia: true,
        allowOfficeDocs: true,
      });
      if (!magic.valid) {
        res.status(422).json({ success: false, error: { code: 'INVALID_FILE', message: magic.reason || 'Format berkas tidak diizinkan.' } });
        return;
      }
      const used = db
        .prepare('SELECT COALESCE(SUM(size_bytes), 0) AS b FROM platform_storage_objects WHERE tenant_id = ? AND soft_deleted_at IS NULL')
        .get(ctx.tenantId) as { b: number };
      const quotaBytes = ctx.quotaStorageMb * 1024 * 1024;
      if (Number(used.b || 0) + req.file.size > quotaBytes) {
        res.status(413).json({ success: false, error: { code: 'STORAGE_QUOTA_EXCEEDED', message: `Kuota storage aplikasi (${ctx.quotaStorageMb} MB) tercapai.` } });
        return;
      }

      const { folderPath, objectKey, cleanFileName } = normalizeObjectKeyPath(req.body?.folder ? String(req.body.folder) : '/', req.file.originalname);
      const written = localPlatformStorage.writeObject({
        tenantId: ctx.tenantId,
        bucketSlug,
        objectKey,
        originalName: cleanFileName,
        mimeType: magic.detectedMime,
        buffer: req.file.buffer,
      });
      const storedFileId = crypto.randomUUID();
      const objId = `pobj-${crypto.randomUUID().slice(0, 12)}`;
      const now = new Date().toISOString();
      const vis = req.body?.visibility === 'public' && String(bucket.visibility) === 'public' ? 'public' : String(bucket.visibility || 'private');

      db.prepare(
        `INSERT INTO stored_files (id, original_name, stored_name, mime_type, size_bytes, checksum_sha256, module, uploaded_by, is_archived, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 'platform_storage', ?, 0, ?)`
      ).run(storedFileId, cleanFileName, written.storedName, magic.detectedMime, written.sizeBytes, written.checksumSha256, `tenant:${ctx.tenantId}`, now);

      db.prepare(
        `INSERT INTO platform_storage_objects (id, tenant_id, bucket_id, bucket_slug, folder_path, object_key, file_name, stored_file_id, mime_type, size_bytes, checksum_sha256, visibility, current_version, uploaded_by_key_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)
         ON CONFLICT(tenant_id, bucket_slug, object_key) DO UPDATE SET
           stored_file_id = excluded.stored_file_id,
           mime_type = excluded.mime_type,
           size_bytes = excluded.size_bytes,
           checksum_sha256 = excluded.checksum_sha256,
           current_version = platform_storage_objects.current_version + 1,
           soft_deleted_at = NULL,
           updated_at = excluded.updated_at`
      ).run(objId, ctx.tenantId, String(bucket.id), bucketSlug, folderPath, objectKey, cleanFileName, storedFileId, magic.detectedMime, written.sizeBytes, written.checksumSha256, vis, ctx.keyId, now, now);

      const currentRow = db
        .prepare('SELECT id, current_version FROM platform_storage_objects WHERE tenant_id = ? AND bucket_slug = ? AND object_key = ? LIMIT 1')
        .get(ctx.tenantId, bucketSlug, objectKey) as { id: string; current_version: number };

      db.prepare(
        `INSERT INTO platform_storage_versions (id, object_id, tenant_id, version_number, stored_file_id, size_bytes, checksum_sha256, change_note, created_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'Upload via Storage API', ?, ?)`
      ).run(crypto.randomUUID(), currentRow.id, ctx.tenantId, currentRow.current_version, storedFileId, written.sizeBytes, written.checksumSha256, `key:${ctx.keyPrefix}`, now);

      sendPlatformEnvelope(
        req,
        res,
        {
          fileId: currentRow.id,
          storageKey: `${ctx.tenantId}/${bucketSlug}/${objectKey}`,
          bucketSlug,
          objectKey,
          contentType: magic.detectedMime,
          sizeBytes: written.sizeBytes,
          checksumSha256: written.checksumSha256,
          visibility: vis,
          version: currentRow.current_version,
          publicUrl: vis === 'public' ? `/api/v1/platform/storage/public/${ctx.tenantSlug}/${bucketSlug}/${objectKey}` : null,
          createdAt: now,
        },
        { tenant: ctx.tenantSlug },
        201
      );
    }
  );

  app.post('/api/v1/platform/storage/objects/:objectId/signed-url', authenticatePlatformGateway('storage:signed_url'), (req, res) => {
    const ctx = (req as PlatformGatewayReq).platformContext!;
    const db = getDb();
    const objectId = String(req.params.objectId || '').trim();
    const obj = db
      .prepare('SELECT id FROM platform_storage_objects WHERE id = ? AND tenant_id = ? AND soft_deleted_at IS NULL LIMIT 1')
      .get(objectId, ctx.tenantId);
    if (!obj) {
      res.status(404).json({ success: false, error: { code: 'OBJECT_NOT_FOUND', message: 'Objek penyimpanan tidak ditemukan.' } });
      return;
    }
    const ttlMinutes = Math.max(1, Math.min(1440, Number(req.body?.expiresInMinutes || 30) || 30));
    const maxUses = Math.max(0, Math.min(1000, Number(req.body?.maxUses || 0) || 0));
    const rawToken = `psig_${crypto.randomBytes(24).toString('base64url')}`;
    const now = new Date().toISOString();
    const expiresAt = new Date(Date.now() + ttlMinutes * 60_000).toISOString();

    db.prepare(
      `INSERT INTO platform_signed_urls (id, token_hash, object_id, tenant_id, expires_at, max_uses, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(crypto.randomUUID(), computeSignedUrlTokenHash(rawToken), objectId, ctx.tenantId, expiresAt, maxUses, `key:${ctx.keyPrefix}`, now);

    sendPlatformEnvelope(req, res, { signedUrl: `/api/v1/platform/storage/signed/${rawToken}`, expiresAt, maxUses }, { tenant: ctx.tenantSlug }, 201);
  });

  app.get('/api/v1/platform/storage/objects/:objectId', authenticatePlatformGateway('storage:read'), (req, res) => {
    const ctx = (req as PlatformGatewayReq).platformContext!;
    const db = getDb();
    const objectId = String(req.params.objectId || '').trim();
    const row = db
      .prepare(
        `SELECT o.*, sf.stored_name
         FROM platform_storage_objects o
         JOIN stored_files sf ON sf.id = o.stored_file_id
         WHERE o.id = ? AND o.tenant_id = ? AND o.soft_deleted_at IS NULL LIMIT 1`
      )
      .get(objectId, ctx.tenantId) as Record<string, unknown> | undefined;
    if (!row) {
      res.status(404).json({ success: false, error: { code: 'OBJECT_NOT_FOUND', message: 'Objek penyimpanan tidak ditemukan.' } });
      return;
    }
    if (req.query.download === '1' || req.query.raw === '1') {
      const buf = localPlatformStorage.readObject(String(row.stored_name || ''));
      if (!buf) {
        res.status(404).json({ success: false, error: { code: 'BINARY_MISSING', message: 'Berkas fisik tidak tersedia.' } });
        return;
      }
      res.setHeader('Content-Type', String(row.mime_type || 'application/octet-stream'));
      res.setHeader('Content-Disposition', `${req.query.download === '1' ? 'attachment' : 'inline'}; filename="${path.basename(String(row.file_name || 'file')).replace(/"/g, '')}"`);
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.send(buf);
      return;
    }
    sendPlatformEnvelope(req, res, {
      object: {
        id: String(row.id),
        bucketSlug: String(row.bucket_slug),
        objectKey: String(row.object_key),
        fileName: String(row.file_name),
        mimeType: String(row.mime_type),
        sizeBytes: Number(row.size_bytes),
        checksumSha256: String(row.checksum_sha256),
        visibility: String(row.visibility),
        currentVersion: Number(row.current_version || 1),
      },
    });
  });

  app.delete('/api/v1/platform/storage/objects/:objectId', authenticatePlatformGateway('storage:write'), (req, res) => {
    const ctx = (req as PlatformGatewayReq).platformContext!;
    const db = getDb();
    const objectId = String(req.params.objectId || '').trim();
    const obj = db.prepare('SELECT * FROM platform_storage_objects WHERE id = ? AND tenant_id = ? LIMIT 1').get(objectId, ctx.tenantId) as Record<string, unknown> | undefined;
    if (!obj) {
      res.status(404).json({ success: false, error: { code: 'OBJECT_NOT_FOUND', message: 'Objek penyimpanan tidak ditemukan.' } });
      return;
    }
    const now = new Date().toISOString();
    if (req.query.permanent === '1') {
      const refs = findPlatformObjectReferences(db, objectId, String(obj.stored_file_id));
      if (refs.length > 0) {
        res.status(409).json({ success: false, error: { code: 'OBJECT_IN_USE', message: `Berkas masih direferensikan (${refs[0].detail}).` } });
        return;
      }
      const sf = db.prepare('SELECT stored_name FROM stored_files WHERE id = ? LIMIT 1').get(String(obj.stored_file_id)) as { stored_name?: string } | undefined;
      const inUseElsewhere = isStoredFileReferencedElsewhere(db, String(obj.stored_file_id), objectId);
      db.prepare('DELETE FROM platform_signed_urls WHERE object_id = ?').run(objectId);
      db.prepare('DELETE FROM platform_storage_versions WHERE object_id = ?').run(objectId);
      db.prepare('DELETE FROM platform_storage_objects WHERE id = ? AND tenant_id = ?').run(objectId, ctx.tenantId);
      if (!inUseElsewhere && sf?.stored_name) {
        localPlatformStorage.deleteObjectPhysical(sf.stored_name);
        db.prepare('DELETE FROM stored_files WHERE id = ?').run(String(obj.stored_file_id));
      }
      sendPlatformEnvelope(req, res, { deleted: true, permanent: true, id: objectId }, { tenant: ctx.tenantSlug });
      return;
    }
    db.prepare('UPDATE platform_storage_objects SET soft_deleted_at = ?, updated_at = ? WHERE id = ? AND tenant_id = ?').run(now, now, objectId, ctx.tenantId);
    sendPlatformEnvelope(req, res, { deleted: true, permanent: false, id: objectId }, { tenant: ctx.tenantSlug });
  });

  // Tokenized Expiring Signed URL (No Bearer needed because signed token carries proof)
  app.get('/api/v1/platform/storage/signed/:token', (req: Request, res: Response) => {
    const db = getDb();
    const rawToken = String(req.params.token || '').trim();
    if (!rawToken || rawToken.length < 16) {
      res.status(400).json({ error: 'Token signed URL tidak valid.' });
      return;
    }
    const tokenHash = computeSignedUrlTokenHash(rawToken);
    const sigRow = db
      .prepare(
        `SELECT s.*, o.file_name, o.mime_type, o.soft_deleted_at, sf.stored_name
         FROM platform_signed_urls s
         JOIN platform_storage_objects o ON o.id = s.object_id AND o.tenant_id = s.tenant_id
         JOIN stored_files sf ON sf.id = o.stored_file_id
         WHERE s.token_hash = ? LIMIT 1`
      )
      .get(tokenHash) as Record<string, unknown> | undefined;

    if (!sigRow || sigRow.revoked_at || sigRow.soft_deleted_at) {
      res.status(404).json({ error: 'Tautan unduhan tidak ditemukan atau sudah dicabut.' });
      return;
    }
    if (Date.parse(String(sigRow.expires_at)) <= Date.now()) {
      res.status(410).json({ error: 'Tautan unduhan bertanda tangan telah kedaluwarsa.' });
      return;
    }
    const maxUses = Number(sigRow.max_uses || 0);
    const useCount = Number(sigRow.use_count || 0);
    if (maxUses > 0 && useCount >= maxUses) {
      res.status(410).json({ error: 'Batas jumlah pemakaian signed URL telah habis.' });
      return;
    }
    const buf = localPlatformStorage.readObject(String(sigRow.stored_name || ''));
    if (!buf) {
      res.status(404).json({ error: 'Berkas fisik tidak ditemukan di server.' });
      return;
    }
    db.prepare('UPDATE platform_signed_urls SET use_count = use_count + 1 WHERE id = ?').run(String(sigRow.id));
    res.setHeader('Content-Type', String(sigRow.mime_type || 'application/octet-stream'));
    res.setHeader('Content-Disposition', `inline; filename="${path.basename(String(sigRow.file_name || 'file')).replace(/"/g, '')}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(buf);
  });

  // Public Bucket Serving (Strictly denied for private buckets or private objects)
  app.get('/api/v1/platform/storage/public/:tenantSlug/:bucketSlug/*', (req: Request, res: Response) => {
    const db = getDb();
    const tenantSlug = String(req.params.tenantSlug || '').trim();
    const bucketSlug = String(req.params.bucketSlug || '').trim();
    const objectKey = String((req.params as Record<string, string>)['0'] || '').replace(/^\/+/, '');
    const row = db
      .prepare(
        `SELECT o.file_name, o.mime_type, o.visibility AS obj_vis, b.visibility AS bucket_vis, sf.stored_name
         FROM platform_storage_objects o
         JOIN api_tenants t ON t.id = o.tenant_id
         JOIN platform_storage_buckets b ON b.id = o.bucket_id
         JOIN stored_files sf ON sf.id = o.stored_file_id
         WHERE t.slug = ? AND b.bucket_slug = ? AND o.object_key = ? AND o.soft_deleted_at IS NULL
         LIMIT 1`
      )
      .get(tenantSlug, bucketSlug, objectKey) as Record<string, unknown> | undefined;

    if (!row) {
      res.status(404).json({ error: 'Aset tidak ditemukan.' });
      return;
    }
    if (String(row.bucket_vis) !== 'public' || String(row.obj_vis) !== 'public') {
      res.status(403).json({ error: 'Berkas bersifat privat dan hanya dapat diakses melalui Signed URL atau autentikasi API Key.' });
      return;
    }
    const buf = localPlatformStorage.readObject(String(row.stored_name || ''));
    if (!buf) {
      res.status(404).json({ error: 'Berkas fisik tidak ditemukan.' });
      return;
    }
    res.setHeader('Content-Type', String(row.mime_type || 'application/octet-stream'));
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(buf);
  });

  // ==================== PRIORITY 2 & 6: REAL MONITORING TELEMETRY ====================

  app.get('/api/admin/api/monitoring', requireAuth, requireSuperAdminOnly, (_req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const memUsage = process.memoryUsage();
    const totalMemBytes = os.totalmem();
    const freeMemBytes = os.freemem();
    const cpuCount = os.cpus().length;
    const loadAvg = os.loadavg();

    let diskTotalBytes: number | null = null;
    let diskFreeBytes: number | null = null;
    try {
      const st = fs.statfsSync(path.dirname(DB_PATH));
      diskTotalBytes = Number(st.blocks) * Number(st.bsize);
      diskFreeBytes = Number(st.bavail) * Number(st.bsize);
    } catch {
      diskTotalBytes = null;
      diskFreeBytes = null;
    }

    let dbSizeBytes = 0;
    let walSizeBytes = 0;
    try {
      if (fs.existsSync(DB_PATH)) dbSizeBytes = fs.statSync(DB_PATH).size;
      if (fs.existsSync(`${DB_PATH}-wal`)) walSizeBytes = fs.statSync(`${DB_PATH}-wal`).size;
    } catch {
      // ignore
    }

    const journalRow = db.prepare('PRAGMA journal_mode').get() as { journal_mode?: string } | undefined;
    const integRow = db.prepare('PRAGMA quick_check').get() as { quick_check?: string } | undefined;

    const last24hIso = new Date(Date.now() - 86_400_000).toISOString();
    const statusBreakdown = db
      .prepare(
        `SELECT
           COUNT(*) AS total,
           SUM(CASE WHEN status_code < 400 THEN 1 ELSE 0 END) AS s2xx,
           SUM(CASE WHEN status_code >= 400 AND status_code < 500 AND status_code != 429 THEN 1 ELSE 0 END) AS s4xx,
           SUM(CASE WHEN status_code = 429 THEN 1 ELSE 0 END) AS s429,
           SUM(CASE WHEN status_code >= 500 THEN 1 ELSE 0 END) AS s5xx,
           ROUND(AVG(latency_ms), 2) AS avgLatencyMs
         FROM api_usage_logs WHERE created_at >= ?`
      )
      .get(last24hIso) as Record<string, unknown>;

    const latVals = db
      .prepare('SELECT latency_ms FROM api_usage_logs WHERE created_at >= ? ORDER BY latency_ms ASC LIMIT 2000')
      .all(last24hIso) as Array<{ latency_ms: number }>;
    const p50 = latVals.length > 0 ? latVals[Math.floor(latVals.length * 0.5)].latency_ms : 0;
    const p95 = latVals.length > 0 ? latVals[Math.min(latVals.length - 1, Math.floor(latVals.length * 0.95))].latency_ms : 0;
    const p99 = latVals.length > 0 ? latVals[Math.min(latVals.length - 1, Math.floor(latVals.length * 0.99))].latency_ms : 0;

    const platformStorageAgg = db
      .prepare('SELECT COUNT(*) AS count, COALESCE(SUM(size_bytes), 0) AS bytes FROM platform_storage_objects WHERE soft_deleted_at IS NULL')
      .get() as { count: number; bytes: number };
    const coreStorageAgg = db
      .prepare('SELECT COUNT(*) AS count, COALESCE(SUM(size_bytes), 0) AS bytes FROM stored_files WHERE is_archived = 0')
      .get() as { count: number; bytes: number };

    const queueStats = db
      .prepare('SELECT status, COUNT(*) AS c FROM platform_jobs GROUP BY status')
      .all() as Array<{ status: string; c: number }>;
    const emailStats = db
      .prepare('SELECT status, COUNT(*) AS c FROM platform_email_dispatches GROUP BY status')
      .all() as Array<{ status: string; c: number }>;
    const whStats = db
      .prepare('SELECT SUM(CASE WHEN success = 1 THEN 1 ELSE 0 END) AS ok_c, SUM(CASE WHEN success = 0 THEN 1 ELSE 0 END) AS fail_c FROM api_tenant_webhook_logs')
      .get() as { ok_c: number | null; fail_c: number | null };

    const openAlerts = db.prepare("SELECT * FROM platform_alerts WHERE status = 'open' ORDER BY created_at DESC LIMIT 30").all();
    const recentIncidents = db.prepare('SELECT * FROM platform_incidents ORDER BY started_at DESC LIMIT 20').all();

    res.json({
      collectedAt: new Date().toISOString(),
      timezone: 'Asia/Jakarta',
      host: {
        platform: process.platform,
        nodeVersion: process.version,
        uptimeSeconds: Math.round(process.uptime()),
        cpuCount,
        loadAvg1m: Number(loadAvg[0].toFixed(2)),
        loadAvg5m: Number(loadAvg[1].toFixed(2)),
        loadAvg15m: Number(loadAvg[2].toFixed(2)),
        systemMemoryTotalBytes: totalMemBytes,
        systemMemoryFreeBytes: freeMemBytes,
        processRssBytes: memUsage.rss,
        processHeapUsedBytes: memUsage.heapUsed,
        diskTotalBytes,
        diskFreeBytes,
      },
      database: {
        engine: 'SQLite (node:sqlite)',
        journalMode: journalRow?.journal_mode || 'unknown',
        quickCheck: integRow?.quick_check || 'unknown',
        sqliteFileBytes: dbSizeBytes,
        walFileBytes: walSizeBytes,
        singleWriterNotice: 'SQLite WAL mendukung pembacaan konkuren tinggi namun memiliki batas penulis tunggal paralel.',
        postgresqlReadiness: 'Adapter siap untuk migrasi PostgreSQL bertahap saat beban tulis konkuren aplikasi eksternal melebihi ambang SQLite WAL.',
      },
      storage: {
        adapters: getStorageAdapterOverview(),
        platformObjectsCount: Number(platformStorageAgg.count || 0),
        platformObjectsBytes: Number(platformStorageAgg.bytes || 0),
        coreStoredFilesCount: Number(coreStorageAgg.count || 0),
        coreStoredFilesBytes: Number(coreStorageAgg.bytes || 0),
      },
      api24h: {
        ...statusBreakdown,
        p50LatencyMs: p50,
        p95LatencyMs: p95,
        p99LatencyMs: p99,
      },
      queues: queueStats,
      email: {
        runtime: getEmailRuntimeStatus(),
        dispatchesByStatus: emailStats,
      },
      webhooks: {
        succeeded: Number(whStats?.ok_c || 0),
        failed: Number(whStats?.fail_c || 0),
      },
      openAlerts,
      recentIncidents,
    });
  });
}
