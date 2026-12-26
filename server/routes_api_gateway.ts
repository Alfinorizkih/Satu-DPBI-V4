import crypto from 'node:crypto';
import type { Express, NextFunction, Request, Response } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { assignPersonnelMemberCode, getDb, nextReferenceNumber } from './db';
import {
  type AuthenticatedRequest,
  createNotificationIdempotent,
  requireAuth,
  writeAuditLog,
} from './security';
import {
  ALL_API_SCOPE_META,
  ALL_API_SCOPES,
  type ApiScope,
  buildPublicApiEnvelope,
  computeApiKeyExpiryIso,
  extractBearerToken,
  generateHighEntropyApiKey,
  hashApiKey,
  isApiKeyExpired,
  maskClientIp,
  normalizeAllowedScopes,
  sanitizePublicRecord,
  SlidingWindowKeyRateLimiter,
  timingSafeHexEquals,
  validateCorsOriginForIntegration,
} from './gatewaySecurity';
import {
  buildPublicDirectorySnapshot,
  buildPublicOrganizationSnapshot,
  buildPublicPartnersSnapshot,
  buildPublicProvinceDirectoryDetail,
} from './routes_org_board';
import { PROVINCE_BY_CODE } from '../src/lib/provinces';
import { ROLE_LABELS } from '../src/lib/rbac';
import { isDutaCohortRole, resolveEffectiveBatchIdForRole } from './syncService';
import type { RoleCode } from '../src/lib/types';

const apiGatewayRateLimiter = new SlidingWindowKeyRateLimiter();

export function resetApiGatewayRateLimiter(): void {
  apiGatewayRateLimiter.clear();
}

function requireSuperAdminOnly(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const user = req.authUser;
  if (!user) {
    res.status(401).json({ error: 'Autentikasi diperlukan.', code: 401 });
    return;
  }
  if (user.role !== 'super_admin') {
    res.status(403).json({
      error: 'Akses ditolak: API Integration Center hanya dapat diakses secara eksklusif oleh Super Admin.',
      code: 403,
    });
    return;
  }
  next();
}

function recordApiGatewayUsage(
  db: DatabaseSync,
  params: {
    integrationId?: string | null;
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
      `INSERT INTO api_usage_logs (id, integration_id, key_id, key_prefix, request_id, method, endpoint, status_code, scope_required, latency_ms, masked_ip, user_agent, error_code, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      crypto.randomUUID(),
      params.integrationId || null,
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
    // never crash request path on telemetry log insert
  }
}

function resolveRequestBaseUrl(req: Request): string {
  const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim();
  const host = String(req.headers['x-forwarded-host'] || req.get('host') || 'satu.dutapelajarberbudaya.web.id').split(',')[0].trim();
  return `${proto}://${host}`.replace(/\/$/, '');
}

function absolutizePublicAssetUrls<T>(input: T, baseUrl: string): T {
  if (input === null || input === undefined) return input;
  if (Array.isArray(input)) {
    return input.map((i) => absolutizePublicAssetUrls(i, baseUrl)) as unknown as T;
  }
  if (typeof input === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
      if ((k === 'photoUrl' || k === 'logoUrl' || k === 'photo') && typeof v === 'string' && v.startsWith('/')) {
        out[k] = `${baseUrl}${v}`;
      } else {
        out[k] = absolutizePublicAssetUrls(v, baseUrl);
      }
    }
    return out as T;
  }
  return input;
}

function authenticateGateway(requiredScope: ApiScope) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const startMs = performance.now();
    const requestId = `req-${crypto.randomUUID().slice(0, 12)}`;
    const db = getDb();
    const maskedIp = maskClientIp(req.ip || req.socket?.remoteAddress);
    const userAgent = String(req.headers['user-agent'] || '');

    res.setHeader('X-Request-Id', requestId);
    res.setHeader('X-API-Version', 'v1');
    res.setHeader('X-Content-Type-Options', 'nosniff');

    const fail = (status: number, errorCode: string, message: string, keyRow?: Record<string, unknown> | null) => {
      recordApiGatewayUsage(db, {
        integrationId: keyRow?.integration_id ? String(keyRow.integration_id) : null,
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
        error: {
          code: errorCode,
          message,
        },
        meta: {
          version: 'v1',
          request_id: requestId,
          generated_at: new Date().toISOString(),
        },
      });
    };

    // Never allow secret API keys in query parameters (security requirement)
    if (req.query.api_key || req.query.apiKey || req.query.key || req.query.token) {
      fail(401, 'QUERY_KEY_FORBIDDEN', 'API key dilarang dikirim melalui URL query parameter. Gunakan header Authorization: Bearer <API_KEY>.');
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
        `SELECT k.*, i.name AS integration_name, i.status AS integration_status,
                i.rate_limit_per_min AS integ_rate_limit, i.allowed_domains AS allowed_domains
         FROM api_keys k
         JOIN api_integrations i ON i.id = k.integration_id
         WHERE k.key_hash = ?
         LIMIT 1`
      )
      .get(presentedHash) as Record<string, unknown> | undefined;

    if (!keyRow || !timingSafeHexEquals(presentedHash, String(keyRow.key_hash || ''))) {
      fail(401, 'INVALID_API_KEY', 'API key tidak valid atau tidak terdaftar.');
      return;
    }

    if (String(keyRow.integration_status) !== 'aktif') {
      fail(401, 'INTEGRATION_DISABLED', 'Integrasi eksternal sedang dinonaktifkan atau dicabut.', keyRow);
      return;
    }

    if (String(keyRow.status) === 'dicabut') {
      fail(401, 'API_KEY_REVOKED', 'API key ini telah dicabut oleh Super Admin.', keyRow);
      return;
    }

    if (String(keyRow.status) === 'kedaluwarsa' || isApiKeyExpired(keyRow.expires_at ? String(keyRow.expires_at) : null)) {
      if (String(keyRow.status) !== 'kedaluwarsa') {
        db.prepare("UPDATE api_keys SET status = 'kedaluwarsa' WHERE id = ?").run(String(keyRow.id));
      }
      fail(401, 'API_KEY_EXPIRED', 'API key telah kedaluwarsa. Lakukan rotasi atau pembuatan key baru melalui API Integration Center.', keyRow);
      return;
    }

    if (String(keyRow.status) !== 'aktif') {
      fail(401, 'API_KEY_INACTIVE', 'API key tidak aktif.', keyRow);
      return;
    }

    const originHeader = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
    const corsCheck = validateCorsOriginForIntegration(
      originHeader,
      keyRow.allowed_domains ? String(keyRow.allowed_domains) : ''
    );
    if (!corsCheck.allowed) {
      fail(403, 'ORIGIN_NOT_ALLOWED', 'Origin permintaan eksternal tidak tercantum dalam daftar domain yang diizinkan (allowed_domains).', keyRow);
      return;
    }
    if (corsCheck.matchedOrigin) {
      res.setHeader('Access-Control-Allow-Origin', corsCheck.matchedOrigin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PATCH,OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-Requested-With');
    }

    const normalizedScopes = db
      .prepare('SELECT scope FROM api_key_scopes WHERE key_id = ?')
      .all(String(keyRow.id)) as Array<{ scope: string }>;
    const keyScopes = new Set(normalizedScopes.map((s) => s.scope));
    if (keyScopes.size === 0 && keyRow.scopes_json) {
      try {
        for (const s of JSON.parse(String(keyRow.scopes_json)) as string[]) {
          keyScopes.add(String(s));
        }
      } catch {
        // ignore
      }
    }

    if (!keyScopes.has(requiredScope)) {
      fail(403, 'INSUFFICIENT_SCOPE', `API key tidak memiliki izin scope '${requiredScope}'.`, keyRow);
      return;
    }

    const limitPerMin = Number(keyRow.rate_limit_per_min || keyRow.integ_rate_limit || 60);
    const rateCheck = apiGatewayRateLimiter.checkAndRecord(String(keyRow.id), limitPerMin, 60_000);
    res.setHeader('X-RateLimit-Limit', String(rateCheck.limit));
    res.setHeader('X-RateLimit-Remaining', String(rateCheck.remaining));
    res.setHeader('X-RateLimit-Reset', String(rateCheck.resetAtEpochSec));

    if (!rateCheck.allowed) {
      res.setHeader('Retry-After', String(rateCheck.retryAfterSec));
      fail(429, 'RATE_LIMIT_EXCEEDED', `Batas permintaan API (${rateCheck.limit}/menit) terlampaui. Coba lagi dalam ${rateCheck.retryAfterSec} detik.`, keyRow);
      return;
    }

    db.prepare('UPDATE api_keys SET last_used_at = ? WHERE id = ?').run(new Date().toISOString(), String(keyRow.id));

    (req as Request & { apiGatewayContext?: { requestId: string; integrationId: string; keyId: string; keyPrefix: string } }).apiGatewayContext = {
      requestId,
      integrationId: String(keyRow.integration_id),
      keyId: String(keyRow.id),
      keyPrefix: String(keyRow.key_prefix),
    };

    res.on('finish', () => {
      if (res.statusCode < 400 || res.statusCode === 404) {
        recordApiGatewayUsage(db, {
          integrationId: String(keyRow.integration_id),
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

export function registerApiGatewayAndCenterRoutes(app: Express): void {
  // ==================== SUPER ADMIN ONLY: API INTEGRATION CENTER ====================

  app.get('/api/system/integrations/overview', requireAuth, requireSuperAdminOnly, (_req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const integrations = db.prepare('SELECT id, name, external_app_name, category, environment, rate_limit_per_min, status, updated_at FROM api_integrations ORDER BY created_at DESC').all() as Record<string, unknown>[];
    const keys = db.prepare('SELECT id, integration_id, key_prefix, status, expires_at, rate_limit_per_min, last_used_at, created_at FROM api_keys ORDER BY created_at DESC').all() as Record<string, unknown>[];

    // Lazily flag expired keys so counts reflect real-time state
    const nowIso = new Date().toISOString();
    for (const k of keys) {
      if (k.status === 'aktif' && isApiKeyExpired(k.expires_at ? String(k.expires_at) : null)) {
        db.prepare("UPDATE api_keys SET status = 'kedaluwarsa' WHERE id = ?").run(String(k.id));
        k.status = 'kedaluwarsa';
      }
    }

    const dayPrefix = nowIso.slice(0, 10);
    const todayCounts = db
      .prepare(
        `SELECT
           COUNT(*) AS total_today,
           SUM(CASE WHEN status_code IN (401, 403, 429) THEN 1 ELSE 0 END) AS denied_today,
           SUM(CASE WHEN status_code >= 500 THEN 1 ELSE 0 END) AS error_today
         FROM api_usage_logs
         WHERE substr(created_at, 1, 10) = ?`
      )
      .get(dayPrefix) as { total_today: number; denied_today: number | null; error_today: number | null };

    const usageByIntegration = db
      .prepare(
        `SELECT i.id, i.name, i.external_app_name, i.environment, i.status, i.rate_limit_per_min,
                COUNT(l.id) AS total_requests,
                SUM(CASE WHEN l.status_code >= 400 THEN 1 ELSE 0 END) AS error_requests
         FROM api_integrations i
         LEFT JOIN api_usage_logs l ON l.integration_id = i.id
         GROUP BY i.id
         ORDER BY total_requests DESC, i.created_at DESC`
      )
      .all() as Record<string, unknown>[];

    const minuteAgoIso = new Date(Date.now() - 60_000).toISOString();
    const recentMinuteByKey = db
      .prepare(
        `SELECT key_id, COUNT(*) AS hits_last_min
         FROM api_usage_logs
         WHERE created_at >= ? AND key_id IS NOT NULL
         GROUP BY key_id`
      )
      .all(minuteAgoIso) as Array<{ key_id: string; hits_last_min: number }>;
    const minMap = new Map(recentMinuteByKey.map((r) => [r.key_id, r.hits_last_min]));

    const nearLimitKeys = keys
      .filter((k) => k.status === 'aktif')
      .map((k) => {
        const limit = Number(k.rate_limit_per_min || 60);
        const used = minMap.get(String(k.id)) || 0;
        const ratio = limit > 0 ? used / limit : 0;
        return { keyId: String(k.id), keyPrefix: String(k.key_prefix), usedPerMin: used, limitPerMin: limit, ratio };
      })
      .filter((item) => item.ratio >= 0.7);

    const recentLogs = db
      .prepare('SELECT id, integration_id, key_prefix, request_id, method, endpoint, status_code, scope_required, latency_ms, masked_ip, error_code, created_at FROM api_usage_logs ORDER BY created_at DESC LIMIT 25')
      .all();

    res.json({
      kpis: {
        totalIntegrations: integrations.length,
        activeIntegrations: integrations.filter((i) => i.status === 'aktif').length,
        activeKeys: keys.filter((k) => k.status === 'aktif').length,
        revokedKeys: keys.filter((k) => k.status === 'dicabut').length,
        expiredKeys: keys.filter((k) => k.status === 'kedaluwarsa').length,
        requestsToday: Number(todayCounts?.total_today || 0),
        deniedToday: Number(todayCounts?.denied_today || 0),
        errorsToday: Number(todayCounts?.error_today || 0),
        nearLimitCount: nearLimitKeys.length,
      },
      usageByIntegration,
      nearLimitKeys,
      recentLogs,
      scopesCatalog: ALL_API_SCOPES.map((scope) => ({
        scope,
        ...ALL_API_SCOPE_META[scope],
      })),
    });
  });

  // Live API Connection Tester (Super Admin only, executes real HTTP request against local Express /api/v1/*)
  app.post('/api/system/integrations/test-connection', requireAuth, requireSuperAdminOnly, async (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const b = req.body ?? {};
    const method = String(b.method || 'GET').trim().toUpperCase();
    const rawPath = String(b.path || '').trim();
    const apiKey = b.apiKey !== undefined ? String(b.apiKey).trim() : '';
    const originHeader = b.origin !== undefined ? String(b.origin).trim() : '';

    if (!['GET', 'POST', 'PATCH'].includes(method)) {
      res.status(422).json({ error: 'Metode HTTP tidak didukung untuk uji koneksi (gunakan GET, POST, atau PATCH).' });
      return;
    }
    if (!rawPath.startsWith('/api/v1/') || rawPath.includes('..') || rawPath.includes('://') || !/^\/api\/v1\/[a-zA-Z0-9/_?&=%.+-]+$/.test(rawPath)) {
      res.status(422).json({ error: 'Path endpoint wajib berada di bawah /api/v1/ dan bebas karakter tidak aman.' });
      return;
    }

    const localPort = req.socket?.localPort || Number(process.env.PORT || 3000) || 3000;
    const targetUrl = `http://127.0.0.1:${localPort}${rawPath}`;
    const headers: Record<string, string> = {
      Accept: 'application/json',
    };
    if (apiKey) headers.Authorization = apiKey.toLowerCase().startsWith('bearer ') ? apiKey : `Bearer ${apiKey}`;
    if (originHeader) headers.Origin = originHeader;
    let bodyStr: string | undefined;
    if ((method === 'POST' || method === 'PATCH') && b.body !== undefined && b.body !== null) {
      headers['Content-Type'] = 'application/json';
      bodyStr = typeof b.body === 'string' ? b.body : JSON.stringify(b.body);
    }

    const t0 = performance.now();
    try {
      const upstream = await fetch(targetUrl, {
        method,
        headers,
        body: bodyStr,
        signal: AbortSignal.timeout(10_000),
      });
      const latencyMs = Math.round(performance.now() - t0);
      const rawText = await upstream.text();
      let parsedBody: unknown = rawText;
      try {
        parsedBody = JSON.parse(rawText);
      } catch {
        // leave as raw text
      }

      writeAuditLog(
        db,
        user,
        'TEST_API_GATEWAY_CONNECTION',
        'api_gateway',
        rawPath.slice(0, 120),
        upstream.ok ? 'berhasil' : 'gagal',
        `${method} status=${upstream.status} latency=${latencyMs}ms`
      );

      res.json({
        ok: upstream.ok,
        statusCode: upstream.status,
        latencyMs,
        headers: {
          contentType: upstream.headers.get('content-type') || null,
          requestId: upstream.headers.get('x-request-id') || null,
          rateLimit: upstream.headers.get('x-ratelimit-limit') || null,
          rateLimitRemaining: upstream.headers.get('x-ratelimit-remaining') || null,
          allowOrigin: upstream.headers.get('access-control-allow-origin') || null,
        },
        body: parsedBody,
      });
    } catch (err) {
      const latencyMs = Math.round(performance.now() - t0);
      writeAuditLog(db, user, 'TEST_API_GATEWAY_CONNECTION', 'api_gateway', rawPath.slice(0, 120), 'gagal', (err as Error).message.slice(0, 120));
      res.status(502).json({
        ok: false,
        statusCode: 502,
        latencyMs,
        error: 'Gagal menghubungi endpoint API Gateway lokal.',
      });
    }
  });

  app.get('/api/system/integrations', requireAuth, requireSuperAdminOnly, (_req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const integrations = db.prepare('SELECT * FROM api_integrations ORDER BY created_at DESC').all() as Record<string, unknown>[];
    const keys = db
      .prepare(
        `SELECT id, integration_id, key_prefix, scopes_json, status, expires_at, rate_limit_per_min, last_used_at, revoked_at, revoked_by, revoke_reason, rotated_from_key_id, created_by, created_at
         FROM api_keys ORDER BY created_at DESC`
      )
      .all() as Record<string, unknown>[];
    const usageAgg = db
      .prepare(
        `SELECT key_id, COUNT(*) AS total_hits, SUM(CASE WHEN status_code >= 400 THEN 1 ELSE 0 END) AS error_hits
         FROM api_usage_logs WHERE key_id IS NOT NULL GROUP BY key_id`
      )
      .all() as Array<{ key_id: string; total_hits: number; error_hits: number }>;
    const usageMap = new Map(usageAgg.map((u) => [u.key_id, u]));

    const mapped = integrations.map((integ) => {
      const integKeys = keys
        .filter((k) => String(k.integration_id) === String(integ.id))
        .map((k) => {
          let status = String(k.status);
          if (status === 'aktif' && isApiKeyExpired(k.expires_at ? String(k.expires_at) : null)) {
            db.prepare("UPDATE api_keys SET status = 'kedaluwarsa' WHERE id = ?").run(String(k.id));
            status = 'kedaluwarsa';
          }
          let scopes: string[] = [];
          try {
            scopes = JSON.parse(String(k.scopes_json || '[]')) as string[];
          } catch {
            scopes = [];
          }
          const stats = usageMap.get(String(k.id));
          return {
            id: String(k.id),
            keyPrefix: String(k.key_prefix),
            maskedToken: `${String(k.key_prefix)}.••••••••••••••••`,
            scopes,
            status,
            expiresAt: k.expires_at ? String(k.expires_at) : null,
            rateLimitPerMin: Number(k.rate_limit_per_min || 60),
            lastUsedAt: k.last_used_at ? String(k.last_used_at) : null,
            revokedAt: k.revoked_at ? String(k.revoked_at) : null,
            revokedBy: k.revoked_by ? String(k.revoked_by) : null,
            revokeReason: k.revoke_reason ? String(k.revoke_reason) : null,
            totalRequests: Number(stats?.total_hits || 0),
            errorRequests: Number(stats?.error_hits || 0),
            createdBy: String(k.created_by),
            createdAt: String(k.created_at),
          };
        });

      return {
        id: String(integ.id),
        name: String(integ.name),
        description: String(integ.description || ''),
        externalAppName: String(integ.external_app_name),
        category: String(integ.category),
        environment: String(integ.environment),
        allowedDomains: String(integ.allowed_domains || ''),
        rateLimitPerMin: Number(integ.rate_limit_per_min || 60),
        status: String(integ.status),
        createdByName: String(integ.created_by_name),
        createdAt: String(integ.created_at),
        updatedAt: String(integ.updated_at),
        keys: integKeys,
      };
    });

    res.json({ integrations: mapped });
  });

  app.post('/api/system/integrations', requireAuth, requireSuperAdminOnly, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    const db = getDb();
    const b = req.body ?? {};
    const name = String(b.name || '').trim();
    const externalAppName = String(b.externalAppName || '').trim();
    if (name.length < 3 || externalAppName.length < 2) {
      res.status(422).json({ error: 'Nama integrasi dan nama aplikasi eksternal wajib diisi.' });
      return;
    }

    const scopes = normalizeAllowedScopes(b.scopes);
    if (b.createInitialKey !== false && scopes.length === 0) {
      res.status(422).json({ error: 'Pilih minimal satu scope hak akses spesifik (prinsip least privilege) untuk API key.' });
      return;
    }

    const environment = b.environment === 'development' ? 'development' : 'production';
    const category = ['website_publik', 'website_organisasi', 'dashboard_eksternal', 'aplikasi_mitra', 'sistem_internal', 'lainnya'].includes(String(b.category || ''))
      ? String(b.category)
      : 'website_publik';
    const rateLimit = Math.max(5, Math.min(2000, Number(b.rateLimitPerMin || 60) || 60));

    let expiresAt: string | null = null;
    try {
      expiresAt = computeApiKeyExpiryIso(b.validityDays ?? 90);
    } catch (err) {
      res.status(422).json({ error: (err as Error).message });
      return;
    }

    const integId = `integ-${crypto.randomUUID().slice(0, 10)}`;
    const now = new Date().toISOString();

    db.prepare(
      `INSERT INTO api_integrations (id, name, description, external_app_name, category, environment, allowed_domains, rate_limit_per_min, status, created_by_user_id, created_by_name, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'aktif', ?, ?, ?, ?)`
    ).run(
      integId,
      name,
      String(b.description || '').trim(),
      externalAppName,
      category,
      environment,
      String(b.allowedDomains || '').trim(),
      rateLimit,
      user.id,
      user.fullName,
      now,
      now
    );

    let secretOnce: string | null = null;
    let keyMeta: Record<string, unknown> | null = null;

    if (b.createInitialKey !== false) {
      const { plaintextKey, keyPrefix, keyHash } = generateHighEntropyApiKey(environment);
      const keyId = `key-${crypto.randomUUID().slice(0, 10)}`;
      db.prepare(
        `INSERT INTO api_keys (id, integration_id, key_prefix, key_hash, scopes_json, status, expires_at, rate_limit_per_min, created_by, created_at)
         VALUES (?, ?, ?, ?, ?, 'aktif', ?, ?, ?, ?)`
      ).run(keyId, integId, keyPrefix, keyHash, JSON.stringify(scopes), expiresAt, rateLimit, user.fullName, now);

      const insScope = db.prepare('INSERT INTO api_key_scopes (key_id, scope, granted_at) VALUES (?, ?, ?)');
      for (const sc of scopes) {
        insScope.run(keyId, sc, now);
      }

      secretOnce = plaintextKey;
      keyMeta = {
        id: keyId,
        keyPrefix,
        scopes,
        expiresAt,
        rateLimitPerMin: rateLimit,
        status: 'aktif',
      };
    }

    db.prepare(
      `INSERT INTO api_audit_logs (id, integration_id, key_id, actor_user_id, actor_name, action, detail, created_at)
       VALUES (?, ?, ?, ?, ?, 'CREATE_INTEGRATION', ?, ?)`
    ).run(
      crypto.randomUUID(),
      integId,
      keyMeta ? String(keyMeta.id) : null,
      user.id,
      user.fullName,
      `Membuat integrasi '${name}' (${environment}) untuk '${externalAppName}' dengan ${scopes.length} scope`,
      now
    );

    writeAuditLog(db, user, 'CREATE_API_INTEGRATION', 'api_integration', integId, 'berhasil', name);

    res.status(201).json({
      ok: true,
      integrationId: integId,
      key: keyMeta,
      secretOnce,
      warning: 'Salin API key ini sekarang. Secret hanya ditampilkan SATU KALI dan tidak disimpan dalam bentuk plaintext.',
    });
  });

  app.patch('/api/system/integrations/:id', requireAuth, requireSuperAdminOnly, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    const db = getDb();
    const id = String(req.params.id || '');
    const existing = db.prepare('SELECT * FROM api_integrations WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Integrasi API tidak ditemukan.' });
      return;
    }
    const b = req.body ?? {};
    const now = new Date().toISOString();
    const nextStatus = b.status && ['aktif', 'nonaktif', 'dicabut'].includes(String(b.status)) ? String(b.status) : null;
    db.prepare(
      `UPDATE api_integrations
       SET name = COALESCE(?, name),
           description = COALESCE(?, description),
           external_app_name = COALESCE(?, external_app_name),
           allowed_domains = COALESCE(?, allowed_domains),
           rate_limit_per_min = COALESCE(?, rate_limit_per_min),
           status = COALESCE(?, status),
           updated_at = ?
       WHERE id = ?`
    ).run(
      b.name !== undefined ? String(b.name).trim() : null,
      b.description !== undefined ? String(b.description).trim() : null,
      b.externalAppName !== undefined ? String(b.externalAppName).trim() : null,
      b.allowedDomains !== undefined ? String(b.allowedDomains).trim() : null,
      b.rateLimitPerMin !== undefined ? Math.max(5, Math.min(2000, Number(b.rateLimitPerMin) || 60)) : null,
      nextStatus,
      now,
      id
    );
    db.prepare(
      `INSERT INTO api_audit_logs (id, integration_id, actor_user_id, actor_name, action, detail, created_at)
       VALUES (?, ?, ?, ?, 'UPDATE_INTEGRATION', ?, ?)`
    ).run(crypto.randomUUID(), id, user.id, user.fullName, `Memperbarui konfigurasi integrasi '${String(existing.name)}'`, now);
    writeAuditLog(db, user, 'UPDATE_API_INTEGRATION', 'api_integration', id);
    res.json({ ok: true });
  });

  app.post('/api/system/integrations/:id/keys', requireAuth, requireSuperAdminOnly, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    const db = getDb();
    const integId = String(req.params.id || '');
    const integ = db.prepare('SELECT * FROM api_integrations WHERE id = ?').get(integId) as Record<string, unknown> | undefined;
    if (!integ) {
      res.status(404).json({ error: 'Integrasi API tidak ditemukan.' });
      return;
    }
    const scopes = normalizeAllowedScopes(req.body?.scopes);
    if (scopes.length === 0) {
      res.status(422).json({ error: 'Pilih minimal satu scope izin API (prinsip least privilege).' });
      return;
    }
    let expiresAt: string | null = null;
    try {
      expiresAt = computeApiKeyExpiryIso(req.body?.validityDays ?? 90);
    } catch (err) {
      res.status(422).json({ error: (err as Error).message });
      return;
    }
    const env = integ.environment === 'development' ? 'development' : 'production';
    const rateLimit = Math.max(5, Math.min(2000, Number(req.body?.rateLimitPerMin || integ.rate_limit_per_min || 60) || 60));
    const { plaintextKey, keyPrefix, keyHash } = generateHighEntropyApiKey(env);
    const keyId = `key-${crypto.randomUUID().slice(0, 10)}`;
    const now = new Date().toISOString();

    db.prepare(
      `INSERT INTO api_keys (id, integration_id, key_prefix, key_hash, scopes_json, status, expires_at, rate_limit_per_min, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, 'aktif', ?, ?, ?, ?)`
    ).run(keyId, integId, keyPrefix, keyHash, JSON.stringify(scopes), expiresAt, rateLimit, user.fullName, now);

    const insScope = db.prepare('INSERT INTO api_key_scopes (key_id, scope, granted_at) VALUES (?, ?, ?)');
    for (const sc of scopes) insScope.run(keyId, sc, now);

    db.prepare(
      `INSERT INTO api_audit_logs (id, integration_id, key_id, actor_user_id, actor_name, action, detail, created_at)
       VALUES (?, ?, ?, ?, ?, 'CREATE_API_KEY', ?, ?)`
    ).run(crypto.randomUUID(), integId, keyId, user.id, user.fullName, `Membuat API key prefix ${keyPrefix} (${scopes.join(', ')})`, now);

    writeAuditLog(db, user, 'CREATE_API_KEY', 'api_key', keyId, 'berhasil', `prefix=${keyPrefix}`);
    res.status(201).json({
      ok: true,
      key: { id: keyId, keyPrefix, scopes, expiresAt, rateLimitPerMin: rateLimit, status: 'aktif' },
      secretOnce: plaintextKey,
    });
  });

  app.patch('/api/system/integrations/keys/:keyId', requireAuth, requireSuperAdminOnly, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    const db = getDb();
    const keyId = String(req.params.keyId || '');
    const keyRow = db.prepare('SELECT * FROM api_keys WHERE id = ?').get(keyId) as Record<string, unknown> | undefined;
    if (!keyRow) {
      res.status(404).json({ error: 'API key tidak ditemukan.' });
      return;
    }
    const scopes = req.body?.scopes !== undefined ? normalizeAllowedScopes(req.body.scopes) : null;
    if (scopes !== null && scopes.length === 0) {
      res.status(422).json({ error: 'Minimal satu scope harus aktif pada API key.' });
      return;
    }
    const rateLimit = req.body?.rateLimitPerMin !== undefined ? Math.max(5, Math.min(2000, Number(req.body.rateLimitPerMin) || 60)) : null;
    const now = new Date().toISOString();

    if (scopes !== null) {
      db.prepare('UPDATE api_keys SET scopes_json = ? WHERE id = ?').run(JSON.stringify(scopes), keyId);
      db.prepare('DELETE FROM api_key_scopes WHERE key_id = ?').run(keyId);
      const insScope = db.prepare('INSERT INTO api_key_scopes (key_id, scope, granted_at) VALUES (?, ?, ?)');
      for (const sc of scopes) insScope.run(keyId, sc, now);
    }
    if (rateLimit !== null) {
      db.prepare('UPDATE api_keys SET rate_limit_per_min = ? WHERE id = ?').run(rateLimit, keyId);
    }

    db.prepare(
      `INSERT INTO api_audit_logs (id, integration_id, key_id, actor_user_id, actor_name, action, detail, created_at)
       VALUES (?, ?, ?, ?, ?, 'UPDATE_API_KEY', ?, ?)`
    ).run(
      crypto.randomUUID(),
      String(keyRow.integration_id),
      keyId,
      user.id,
      user.fullName,
      `Memperbarui scope/rate-limit key ${String(keyRow.key_prefix)}`,
      now
    );

    res.json({ ok: true });
  });

  app.post('/api/system/integrations/keys/:keyId/rotate', requireAuth, requireSuperAdminOnly, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    const db = getDb();
    const oldKeyId = String(req.params.keyId || '');
    const oldKey = db
      .prepare('SELECT k.*, i.environment FROM api_keys k JOIN api_integrations i ON i.id = k.integration_id WHERE k.id = ?')
      .get(oldKeyId) as Record<string, unknown> | undefined;
    if (!oldKey) {
      res.status(404).json({ error: 'API key tidak ditemukan.' });
      return;
    }

    let scopes = normalizeAllowedScopes(req.body?.scopes);
    if (scopes.length === 0) {
      try {
        scopes = normalizeAllowedScopes(JSON.parse(String(oldKey.scopes_json || '[]')));
      } catch {
        scopes = [];
      }
    }
    if (scopes.length === 0) {
      res.status(422).json({ error: 'Minimal satu scope wajib tersedia pada key rotasi.' });
      return;
    }

    let expiresAt: string | null = oldKey.expires_at ? String(oldKey.expires_at) : null;
    if (req.body?.validityDays !== undefined) {
      expiresAt = computeApiKeyExpiryIso(req.body.validityDays);
    }

    const env = oldKey.environment === 'development' ? 'development' : 'production';
    const rateLimit = Number(req.body?.rateLimitPerMin || oldKey.rate_limit_per_min || 60);
    const { plaintextKey, keyPrefix, keyHash } = generateHighEntropyApiKey(env);
    const newKeyId = `key-${crypto.randomUUID().slice(0, 10)}`;
    const now = new Date().toISOString();

    // Immediately revoke old key
    db.prepare(
      `UPDATE api_keys SET status = 'dicabut', revoked_at = ?, revoked_by = ?, revoke_reason = 'Dirotasi ke key baru' WHERE id = ?`
    ).run(now, user.fullName, oldKeyId);
    apiGatewayRateLimiter.clear(oldKeyId);

    // Mint new key
    db.prepare(
      `INSERT INTO api_keys (id, integration_id, key_prefix, key_hash, scopes_json, status, expires_at, rate_limit_per_min, rotated_from_key_id, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, 'aktif', ?, ?, ?, ?, ?)`
    ).run(newKeyId, String(oldKey.integration_id), keyPrefix, keyHash, JSON.stringify(scopes), expiresAt, rateLimit, oldKeyId, user.fullName, now);

    const insScope = db.prepare('INSERT INTO api_key_scopes (key_id, scope, granted_at) VALUES (?, ?, ?)');
    for (const sc of scopes) insScope.run(newKeyId, sc, now);

    db.prepare(
      `INSERT INTO api_audit_logs (id, integration_id, key_id, actor_user_id, actor_name, action, detail, created_at)
       VALUES (?, ?, ?, ?, ?, 'ROTATE_API_KEY', ?, ?)`
    ).run(
      crypto.randomUUID(),
      String(oldKey.integration_id),
      newKeyId,
      user.id,
      user.fullName,
      `Rotasi key ${String(oldKey.key_prefix)} -> ${keyPrefix}`,
      now
    );

    writeAuditLog(db, user, 'ROTATE_API_KEY', 'api_key', newKeyId, 'berhasil', `from=${oldKey.key_prefix}`);
    res.status(201).json({
      ok: true,
      key: { id: newKeyId, keyPrefix, scopes, expiresAt, rateLimitPerMin: rateLimit, status: 'aktif' },
      secretOnce: plaintextKey,
    });
  });

  app.post('/api/system/integrations/keys/:keyId/revoke', requireAuth, requireSuperAdminOnly, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    const db = getDb();
    const keyId = String(req.params.keyId || '');
    const keyRow = db.prepare('SELECT * FROM api_keys WHERE id = ?').get(keyId) as Record<string, unknown> | undefined;
    if (!keyRow) {
      res.status(404).json({ error: 'API key tidak ditemukan.' });
      return;
    }
    const reason = String(req.body?.reason || 'Dicabut langsung oleh Super Admin').trim();
    const now = new Date().toISOString();
    db.prepare(
      `UPDATE api_keys SET status = 'dicabut', revoked_at = ?, revoked_by = ?, revoke_reason = ? WHERE id = ?`
    ).run(now, user.fullName, reason, keyId);
    apiGatewayRateLimiter.clear(keyId);

    db.prepare(
      `INSERT INTO api_audit_logs (id, integration_id, key_id, actor_user_id, actor_name, action, detail, created_at)
       VALUES (?, ?, ?, ?, ?, 'REVOKE_API_KEY', ?, ?)`
    ).run(crypto.randomUUID(), String(keyRow.integration_id), keyId, user.id, user.fullName, `Pencabutan key ${String(keyRow.key_prefix)}: ${reason}`, now);

    writeAuditLog(db, user, 'REVOKE_API_KEY', 'api_key', keyId, 'berhasil', reason);
    res.json({ ok: true, status: 'dicabut' });
  });

  app.get('/api/system/integrations/logs', requireAuth, requireSuperAdminOnly, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const kind = String(req.query.kind || 'usage');
    const integrationId = req.query.integrationId ? String(req.query.integrationId) : '';
    const limit = Math.min(100, Math.max(10, Number(req.query.limit || 50)));

    if (kind === 'audit') {
      const rows = integrationId
        ? db.prepare('SELECT * FROM api_audit_logs WHERE integration_id = ? ORDER BY created_at DESC LIMIT ?').all(integrationId, limit)
        : db.prepare('SELECT * FROM api_audit_logs ORDER BY created_at DESC LIMIT ?').all(limit);
      res.json({ auditLogs: rows });
      return;
    }

    const usageLogs = integrationId
      ? db.prepare('SELECT * FROM api_usage_logs WHERE integration_id = ? ORDER BY created_at DESC LIMIT ?').all(integrationId, limit)
      : db.prepare('SELECT * FROM api_usage_logs ORDER BY created_at DESC LIMIT ?').all(limit);
    res.json({ usageLogs });
  });

  // ==================== VERSIONED EXTERNAL API GATEWAY (/api/v1/public/*) ====================

  const sendV1 = (req: Request, res: Response, data: unknown, extraMeta?: Record<string, unknown>) => {
    const ctx = (req as Request & { apiGatewayContext?: { requestId: string } }).apiGatewayContext;
    const baseUrl = resolveRequestBaseUrl(req);
    const cleaned = absolutizePublicAssetUrls(sanitizePublicRecord(data), baseUrl);
    res.setHeader('Cache-Control', 'public, max-age=30, must-revalidate');
    res.json(buildPublicApiEnvelope(cleaned, ctx?.requestId || `req-${crypto.randomUUID().slice(0, 8)}`, extraMeta));
  };

  // Organization endpoints
  app.get('/api/v1/public/organization', authenticateGateway('public:organization:read'), (req, res) => {
    const snap = buildPublicOrganizationSnapshot(getDb());
    sendV1(req, res, { organization: snap.organization, terms: snap.terms });
  });

  app.get('/api/v1/public/organization/structure', authenticateGateway('public:organization:read'), (req, res) => {
    const snap = buildPublicOrganizationSnapshot(getDb());
    sendV1(req, res, { units: snap.units, positions: snap.positions });
  });

  app.get('/api/v1/public/organization/leadership', authenticateGateway('public:organization:read'), (req, res) => {
    const snap = buildPublicOrganizationSnapshot(getDb());
    sendV1(req, res, { leadership: snap.leadership });
  });

  // Regions & Coordinators endpoints
  app.get('/api/v1/public/regions', authenticateGateway('public:regions:read'), (req, res) => {
    const snap = buildPublicOrganizationSnapshot(getDb());
    const status = req.query.status ? String(req.query.status) : '';
    const chapters = status ? snap.chaptersSummary.filter((c) => c.status === status) : snap.chaptersSummary;
    sendV1(req, res, { regions: chapters }, { total: chapters.length });
  });

  app.get('/api/v1/public/regions/:provinceCode', authenticateGateway('public:regions:read'), (req, res) => {
    const detail = buildPublicProvinceDirectoryDetail(getDb(), String(req.params.provinceCode || ''));
    if (!detail) {
      res.status(404).json({ success: false, error: { code: 'PROVINCE_NOT_FOUND', message: 'Provinsi tidak ditemukan.' } });
      return;
    }
    sendV1(req, res, detail);
  });

  app.get('/api/v1/public/regions/:provinceCode/coordinator', authenticateGateway('public:coordinators:read'), (req, res) => {
    const detail = buildPublicProvinceDirectoryDetail(getDb(), String(req.params.provinceCode || ''));
    if (!detail) {
      res.status(404).json({ success: false, error: { code: 'PROVINCE_NOT_FOUND', message: 'Provinsi tidak ditemukan.' } });
      return;
    }
    sendV1(req, res, {
      province: detail.province,
      coordinator: detail.coordinator
        ? {
            name: detail.coordinator.fullName,
            position: detail.coordinator.positionTitle,
            bidang: detail.coordinator.bidang,
            term: detail.coordinator.termLabel,
            photo: detail.coordinator.photoUrl,
          }
        : null,
    });
  });

  app.get('/api/v1/public/regions/:provinceCode/board', authenticateGateway('public:directory:read'), (req, res) => {
    const detail = buildPublicProvinceDirectoryDetail(getDb(), String(req.params.provinceCode || ''));
    if (!detail) {
      res.status(404).json({ success: false, error: { code: 'PROVINCE_NOT_FOUND', message: 'Provinsi tidak ditemukan.' } });
      return;
    }
    sendV1(req, res, { province: detail.province, board: detail.board, positionHierarchy: detail.positionHierarchy });
  });

  // Public Directory endpoints
  app.get('/api/v1/public/directory', authenticateGateway('public:directory:read'), (req, res) => {
    const page = Math.max(1, Number(req.query.page || 1));
    const limit = Math.min(100, Math.max(1, Number(req.query.limit || 50)));
    const snap = buildPublicDirectorySnapshot(getDb(), {
      province: req.query.province ? String(req.query.province) : undefined,
      search: req.query.search ? String(req.query.search) : undefined,
      position: req.query.position ? String(req.query.position) : undefined,
      level: req.query.level ? String(req.query.level) : undefined,
    });
    const start = (page - 1) * limit;
    const pagedRegional = snap.regionalMembers.slice(start, start + limit);
    sendV1(
      req,
      res,
      {
        stats: snap.stats,
        leadership: snap.leadership,
        regionalMembers: pagedRegional,
        chapters: snap.chapters,
      },
      { page, limit, totalRegional: snap.regionalMembers.length }
    );
  });

  app.get('/api/v1/public/directory/:slug', authenticateGateway('public:directory:read'), (req, res) => {
    const detail = buildPublicProvinceDirectoryDetail(getDb(), String(req.params.slug || ''));
    if (detail) {
      sendV1(req, res, detail);
      return;
    }
    const snap = buildPublicDirectorySnapshot(getDb());
    const person = snap.regionalMembers.find((m) => m.slug === String(req.params.slug || '') || m.id === String(req.params.slug || ''));
    if (!person) {
      res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Entri direktori publik tidak ditemukan.' } });
      return;
    }
    sendV1(req, res, { member: person });
  });

  // Partners & Communities endpoints
  app.get('/api/v1/public/partners', authenticateGateway('public:partners:read'), (req, res) => {
    const page = Math.max(1, Number(req.query.page || 1));
    const limit = Math.min(100, Math.max(1, Number(req.query.limit || 50)));
    const snap = buildPublicPartnersSnapshot(getDb(), {
      category: req.query.category ? String(req.query.category) : undefined,
      search: req.query.search ? String(req.query.search) : undefined,
    });
    const start = (page - 1) * limit;
    const items = snap.items.slice(start, start + limit);
    sendV1(req, res, { categories: snap.categories, partners: items }, { page, limit, total: snap.items.length });
  });

  app.get('/api/v1/public/partners/:slug', authenticateGateway('public:partners:read'), (req, res) => {
    const slug = String(req.params.slug || '').trim().toLowerCase();
    const snap = buildPublicPartnersSnapshot(getDb());
    const partner = snap.items.find((p) => p.slug.toLowerCase() === slug || p.id.toLowerCase() === slug);
    if (!partner) {
      res.status(404).json({ success: false, error: { code: 'PARTNER_NOT_FOUND', message: 'Mitra publik tidak ditemukan.' } });
      return;
    }
    sendV1(req, res, { partner });
  });

  app.get('/api/v1/public/communities', authenticateGateway('public:communities:read'), (req, res) => {
    const snap = buildPublicPartnersSnapshot(getDb(), { onlyCommunities: true, search: req.query.search ? String(req.query.search) : undefined });
    sendV1(req, res, { communities: snap.items }, { total: snap.items.length });
  });

  // Programs, News, Announcements & Strictly Public Documents
  app.get('/api/v1/public/programs', authenticateGateway('public:programs:read'), (req, res) => {
    const db = getDb();
    const rows = db
      .prepare('SELECT id, slug, name, tagline, description, objectives, bidang, status, target_provinces, period_label FROM flagship_programs WHERE is_public = 1 AND soft_deleted_at IS NULL ORDER BY id ASC')
      .all() as Record<string, unknown>[];
    sendV1(req, res, { programs: rows }, { total: rows.length });
  });

  app.get('/api/v1/public/news', authenticateGateway('public:news:read'), (req, res) => {
    const db = getDb();
    const limit = Math.min(50, Math.max(1, Number(req.query.limit || 20)));
    const rows = db
      .prepare(
        `SELECT id, slug, COALESCE(content_type, 'berita') AS contentType, title, excerpt, category, author_name AS authorName, province_code AS provinceCode, published_at AS publishedAt
         FROM blog_posts
         WHERE status = 'diterbitkan'
         ORDER BY published_at DESC, created_at DESC LIMIT ?`
      )
      .all(limit) as Record<string, unknown>[];
    sendV1(req, res, { articles: rows }, { total: rows.length });
  });

  app.get('/api/v1/public/announcements', authenticateGateway('public:announcements:read'), (req, res) => {
    const db = getDb();
    const rows = db
      .prepare(
        `SELECT id, slug, title, body, category, priority, province_code AS provinceCode, published_at AS publishedAt
         FROM announcements
         WHERE is_public = 1 AND status = 'terbit'
         ORDER BY published_at DESC LIMIT 25`
      )
      .all() as Record<string, unknown>[];
    sendV1(req, res, { announcements: rows }, { total: rows.length });
  });

  // Strictly ONLY public documents (NEVER internal/rahasia/personalia docs!)
  app.get('/api/v1/public/documents', authenticateGateway('public:documents:read'), (req, res) => {
    const db = getDb();
    const docs = db
      .prepare(
        `SELECT id, slug, verification_id AS verificationId, document_number AS documentNumber, document_kind AS documentKind,
                title, public_category AS category, sop_version AS sopVersion, effective_date AS effectiveDate, issued_at AS publishedAt
         FROM official_documents
         WHERE deleted_at IS NULL
           AND status = 'diterbitkan'
           AND classification = 'publik'
           AND COALESCE(is_public_portal, 0) = 1
         ORDER BY COALESCE(issued_at, updated_at) DESC LIMIT 50`
      )
      .all() as Record<string, unknown>[];

    const legacySops = db
      .prepare(
        `SELECT id, slug, title, category, sop_version AS sopVersion, effective_date AS effectiveDate, summary, created_at AS publishedAt
         FROM documents
         WHERE soft_deleted_at IS NULL
           AND status = 'berlaku'
           AND access_level = 'publik'
           AND COALESCE(is_public_portal, 0) = 1
         ORDER BY created_at DESC LIMIT 50`
      )
      .all() as Record<string, unknown>[];

    sendV1(req, res, { officialDocuments: docs, sops: legacySops }, { total: docs.length + legacySops.length });
  });

  app.get('/api/v1/public/documents/:slug', authenticateGateway('public:documents:read'), (req, res) => {
    const db = getDb();
    const slug = String(req.params.slug || '').trim();
    const official = db
      .prepare(
        `SELECT id, slug, verification_id AS verificationId, document_number AS documentNumber, document_kind AS documentKind,
                title, public_category AS category, sop_version AS sopVersion, effective_date AS effectiveDate, issued_at AS publishedAt
         FROM official_documents
         WHERE (slug = ? OR id = ? OR verification_id = ?)
           AND deleted_at IS NULL
           AND status = 'diterbitkan'
           AND classification = 'publik'
           AND COALESCE(is_public_portal, 0) = 1
         LIMIT 1`
      )
      .get(slug, slug, slug) as Record<string, unknown> | undefined;

    if (official) {
      sendV1(req, res, { document: official });
      return;
    }

    const legacy = db
      .prepare(
        `SELECT id, slug, title, category, sop_version AS sopVersion, effective_date AS effectiveDate, summary, created_at AS publishedAt
         FROM documents
         WHERE (slug = ? OR id = ?)
           AND soft_deleted_at IS NULL
           AND status = 'berlaku'
           AND access_level = 'publik'
           AND COALESCE(is_public_portal, 0) = 1
         LIMIT 1`
      )
      .get(slug, slug) as Record<string, unknown> | undefined;

    if (!legacy) {
      res.status(404).json({ success: false, error: { code: 'PUBLIC_DOCUMENT_NOT_FOUND', message: 'Dokumen publik tidak ditemukan atau bersifat terbatas.' } });
      return;
    }
    sendV1(req, res, { document: legacy });
  });

  // ==================== BIDIRECTIONAL INTEGRATIONS (/api/v1/integrations/*) ====================

  app.options('/api/v1/*', (req: Request, res: Response) => {
    const origin = typeof req.headers.origin === 'string' ? req.headers.origin : '';
    if (!origin) {
      res.status(204).end();
      return;
    }
    const db = getDb();
    const activeIntegs = db
      .prepare("SELECT allowed_domains FROM api_integrations WHERE status = 'aktif'")
      .all() as Array<{ allowed_domains: string | null }>;
    const allowed = activeIntegs.some((row) => validateCorsOriginForIntegration(origin, row.allowed_domains).allowed);
    if (!allowed) {
      res.status(403).json({ success: false, error: { code: 'ORIGIN_NOT_ALLOWED', message: 'Origin tidak diizinkan untuk preflight API Gateway.' } });
      return;
    }
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PATCH,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-Requested-With');
    res.status(204).end();
  });

  const sendV1NoStore = (req: Request, res: Response, data: unknown, extraMeta?: Record<string, unknown>, status = 200) => {
    const ctx = (req as Request & { apiGatewayContext?: { requestId: string } }).apiGatewayContext;
    const baseUrl = resolveRequestBaseUrl(req);
    const cleaned = absolutizePublicAssetUrls(sanitizePublicRecord(data), baseUrl);
    res.setHeader('Cache-Control', 'no-store');
    res.status(status).json(buildPublicApiEnvelope(cleaned, ctx?.requestId || `req-${crypto.randomUUID().slice(0, 8)}`, extraMeta));
  };

  app.get('/api/v1/integrations/members', authenticateGateway('integrations:members:read'), (req, res) => {
    const db = getDb();
    const page = Math.max(1, Number(req.query.page || 1) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit || 50) || 50));
    const offset = (page - 1) * limit;
    const conds = ['p.soft_deleted_at IS NULL', 'p.archived_at IS NULL'];
    const params: (string | number)[] = [];

    if (req.query.batchId) {
      conds.push('p.batch_id = ?');
      params.push(String(req.query.batchId).trim());
    }
    if (req.query.provinceCode) {
      conds.push('COALESCE(p.assignment_province_code, p.province_code) = ?');
      params.push(String(req.query.provinceCode).trim());
    }
    if (req.query.roleCode) {
      conds.push('p.role_code = ?');
      params.push(String(req.query.roleCode).trim());
    }

    const totalRow = db
      .prepare(`SELECT COUNT(*) AS c FROM personnel p WHERE ${conds.join(' AND ')}`)
      .get(...params) as { c: number };

    const rows = db
      .prepare(
        `SELECT p.id, p.member_number AS memberNumber, p.reference_number AS referenceNumber,
                p.full_name AS fullName, p.role_code AS roleCode, p.position_title AS positionTitle,
                p.bidang, p.province_code AS provinceCode, p.assignment_province_code AS assignmentProvinceCode,
                p.batch_id AS batchId, b.name AS batchName, p.school_name AS schoolName,
                p.regency, p.personnel_status AS personnelStatus, p.verification_status AS verificationStatus,
                p.updated_at AS updatedAt
         FROM personnel p
         LEFT JOIN batches b ON b.id = p.batch_id
         WHERE ${conds.join(' AND ')}
         ORDER BY p.created_at DESC
         LIMIT ? OFFSET ?`
      )
      .all(...params, limit, offset) as Record<string, unknown>[];

    sendV1NoStore(req, res, { members: rows }, { page, limit, total: Number(totalRow?.c || 0) });
  });

  app.post('/api/v1/integrations/members', authenticateGateway('integrations:members:write'), (req, res) => {
    const db = getDb();
    const b = req.body ?? {};
    const fullName = String(b.fullName || '').trim();
    const email = String(b.email || '').trim().toLowerCase();
    const provinceCode = String(b.provinceCode || '').trim();
    const requestedRole = String(b.roleCode || 'duta').trim();
    const ALLOWED_EXT_ROLES = new Set(['duta', 'alumni', 'koordinator_wilayah', 'pengurus_nasional', 'sekretariat_nasional']);

    if (fullName.length < 3) {
      res.status(422).json({ success: false, error: { code: 'INVALID_FULL_NAME', message: 'fullName minimal 3 karakter wajib diisi.' } });
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      res.status(422).json({ success: false, error: { code: 'INVALID_EMAIL', message: 'Format email tidak valid.' } });
      return;
    }
    if (!PROVINCE_BY_CODE.has(provinceCode)) {
      res.status(422).json({ success: false, error: { code: 'INVALID_PROVINCE', message: 'provinceCode wajib berupa kode provinsi resmi 38 provinsi.' } });
      return;
    }
    if (!ALLOWED_EXT_ROLES.has(requestedRole)) {
      res.status(403).json({ success: false, error: { code: 'FORBIDDEN_ROLE', message: 'Peran yang diminta tidak diizinkan melalui integrasi eksternal.' } });
      return;
    }

    const dup = db
      .prepare('SELECT id FROM personnel WHERE LOWER(email) = ? AND soft_deleted_at IS NULL LIMIT 1')
      .get(email) as { id: string } | undefined;
    if (dup) {
      res.status(409).json({ success: false, error: { code: 'DUPLICATE_EMAIL', message: 'Email personel sudah terdaftar di SATU DPBI.' } });
      return;
    }

    const effectiveBatchId = resolveEffectiveBatchIdForRole(db, requestedRole, b.batchId ? String(b.batchId) : undefined);
    const id = `pers-${crypto.randomUUID().slice(0, 10)}`;
    const refNo = nextReferenceNumber(db, 'PERS');
    const memberNo = assignPersonnelMemberCode(db, requestedRole, refNo);
    const now = new Date().toISOString();
    const posTitle = String(b.positionTitle || ROLE_LABELS[requestedRole as RoleCode] || 'Duta Pelajar Berbudaya').trim();
    const ctx = (req as Request & { apiGatewayContext?: { integrationId: string; keyPrefix: string } }).apiGatewayContext;

    db.prepare(
      `INSERT INTO personnel (
         id, member_number, reference_number, full_name, email, phone, province_code, assignment_province_code,
         regency, school_name, education_level, batch_id, position_title, bidang, role_code,
         personnel_status, verification_status, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'menunggu_verifikasi', ?, ?)`
    ).run(
      id,
      memberNo,
      refNo,
      fullName,
      email,
      String(b.phone || '').trim(),
      provinceCode,
      String(b.assignmentProvinceCode || provinceCode).trim(),
      String(b.regency || '').trim(),
      String(b.schoolName || '').trim(),
      String(b.educationLevel || 'SMA/SMK/MA').trim(),
      effectiveBatchId,
      posTitle,
      String(b.bidang || 'Kebudayaan').trim(),
      requestedRole,
      requestedRole === 'alumni' ? 'alumni' : 'aktif',
      now,
      now
    );

    if (effectiveBatchId) {
      db.prepare(
        `INSERT INTO personnel_batch_history (id, personnel_id, from_batch_id, to_batch_id, role_in_batch, action, reason, actor_name, started_at, created_at)
         VALUES (?, ?, NULL, ?, ?, 'INTEGRASI_API', ?, ?, ?, ?)`
      ).run(
        crypto.randomUUID(),
        id,
        effectiveBatchId,
        requestedRole,
        `Sinkronisasi masuk melalui API Gateway (${ctx?.keyPrefix || 'api'})`,
        `Integrasi API (${ctx?.integrationId || 'external'})`,
        now,
        now
      );
    }

    writeAuditLog(
      db,
      { id: ctx?.integrationId || 'api-gateway', fullName: `API Key ${ctx?.keyPrefix || 'v1'}`, role: 'api_gateway' },
      'API_INTEGRATION_CREATE_MEMBER',
      'personnel',
      id,
      'berhasil',
      `role=${requestedRole} batch=${effectiveBatchId || 'non_duta'}`
    );

    sendV1NoStore(
      req,
      res,
      {
        member: {
          id,
          memberNumber: memberNo,
          referenceNumber: refNo,
          fullName,
          roleCode: requestedRole,
          provinceCode,
          batchId: effectiveBatchId || null,
          isDutaCohort: isDutaCohortRole(requestedRole),
          verificationStatus: 'menunggu_verifikasi',
        },
      },
      undefined,
      201
    );
  });

  app.patch('/api/v1/integrations/members/:id', authenticateGateway('integrations:members:write'), (req, res) => {
    const db = getDb();
    const id = String(req.params.id || '').trim();
    const existing = db
      .prepare('SELECT * FROM personnel WHERE (id = ? OR member_number = ?) AND soft_deleted_at IS NULL LIMIT 1')
      .get(id, id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ success: false, error: { code: 'MEMBER_NOT_FOUND', message: 'Personel tidak ditemukan.' } });
      return;
    }

    const b = req.body ?? {};
    if (b.provinceCode !== undefined && !PROVINCE_BY_CODE.has(String(b.provinceCode))) {
      res.status(422).json({ success: false, error: { code: 'INVALID_PROVINCE', message: 'provinceCode tidak valid.' } });
      return;
    }
    const roleCode = String(existing.role_code || 'duta');
    const nextBatch =
      b.batchId !== undefined
        ? resolveEffectiveBatchIdForRole(db, roleCode, String(b.batchId || ''))
        : String(existing.batch_id || '');
    const now = new Date().toISOString();

    db.prepare(
      `UPDATE personnel SET
         full_name = COALESCE(?, full_name),
         school_name = COALESCE(?, school_name),
         regency = COALESCE(?, regency),
         bidang = COALESCE(?, bidang),
         province_code = COALESCE(?, province_code),
         assignment_province_code = COALESCE(?, assignment_province_code),
         batch_id = ?,
         updated_at = ?
       WHERE id = ?`
    ).run(
      b.fullName !== undefined ? String(b.fullName).trim() : null,
      b.schoolName !== undefined ? String(b.schoolName).trim() : null,
      b.regency !== undefined ? String(b.regency).trim() : null,
      b.bidang !== undefined ? String(b.bidang).trim() : null,
      b.provinceCode !== undefined ? String(b.provinceCode).trim() : null,
      b.assignmentProvinceCode !== undefined ? String(b.assignmentProvinceCode).trim() : null,
      nextBatch,
      now,
      String(existing.id)
    );

    const ctx = (req as Request & { apiGatewayContext?: { integrationId: string; keyPrefix: string } }).apiGatewayContext;
    writeAuditLog(
      db,
      { id: ctx?.integrationId || 'api-gateway', fullName: `API Key ${ctx?.keyPrefix || 'v1'}`, role: 'api_gateway' },
      'API_INTEGRATION_UPDATE_MEMBER',
      'personnel',
      String(existing.id),
      'berhasil',
      `batch=${nextBatch || 'non_duta'}`
    );

    sendV1NoStore(req, res, {
      updated: true,
      memberId: String(existing.id),
      memberNumber: String(existing.member_number),
      batchId: nextBatch || null,
    });
  });

  app.get('/api/v1/integrations/applications', authenticateGateway('integrations:applications:read'), (req, res) => {
    const db = getDb();
    const page = Math.max(1, Number(req.query.page || 1) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit || 50) || 50));
    const offset = (page - 1) * limit;
    const conds: string[] = ['1=1'];
    const params: (string | number)[] = [];
    if (req.query.status) {
      conds.push('status = ?');
      params.push(String(req.query.status).trim());
    }
    if (req.query.provinceCode) {
      conds.push('province_code = ?');
      params.push(String(req.query.provinceCode).trim());
    }
    if (req.query.batchId) {
      conds.push('batch_id = ?');
      params.push(String(req.query.batchId).trim());
    }
    const totalRow = db
      .prepare(`SELECT COUNT(*) AS c FROM account_requests WHERE ${conds.join(' AND ')}`)
      .get(...params) as { c: number };
    const rows = db
      .prepare(
        `SELECT id, reference_number AS referenceNumber, full_name AS fullName,
                province_code AS provinceCode, batch_id AS batchId, school_name AS schoolName,
                status, created_at AS createdAt, decided_at AS decidedAt
         FROM account_requests
         WHERE ${conds.join(' AND ')}
         ORDER BY created_at DESC
         LIMIT ? OFFSET ?`
      )
      .all(...params, limit, offset) as Record<string, unknown>[];

    sendV1NoStore(req, res, { applications: rows }, { page, limit, total: Number(totalRow?.c || 0) });
  });

  app.post('/api/v1/integrations/applications', authenticateGateway('integrations:applications:write'), (req, res) => {
    const db = getDb();
    const b = req.body ?? {};
    const fullName = String(b.fullName || '').trim();
    const email = String(b.email || '').trim().toLowerCase();
    const phone = String(b.phone || '').trim();
    const provinceCode = String(b.provinceCode || '').trim();
    const schoolName = String(b.schoolName || '').trim();

    if (fullName.length < 3 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !PROVINCE_BY_CODE.has(provinceCode) || schoolName.length < 3) {
      res.status(422).json({
        success: false,
        error: { code: 'INVALID_APPLICATION_PAYLOAD', message: 'fullName, email valid, provinceCode resmi, dan schoolName wajib diisi.' },
      });
      return;
    }

    const dupPending = db
      .prepare("SELECT id FROM account_requests WHERE LOWER(email) = ? AND status IN ('menunggu', 'perlu_revisi') LIMIT 1")
      .get(email) as { id: string } | undefined;
    if (dupPending) {
      res.status(409).json({ success: false, error: { code: 'DUPLICATE_APPLICATION', message: 'Pengajuan dengan email tersebut masih berada dalam antrean review.' } });
      return;
    }

    const batchId = resolveEffectiveBatchIdForRole(db, 'duta', b.batchId ? String(b.batchId) : undefined);
    const id = `accreq-${crypto.randomUUID().slice(0, 10)}`;
    const refNo = nextReferenceNumber(db, 'AKUN');
    const now = new Date().toISOString();
    const ctx = (req as Request & { apiGatewayContext?: { integrationId: string; keyPrefix: string } }).apiGatewayContext;

    db.prepare(
      `INSERT INTO account_requests
       (id, reference_number, full_name, email, phone, province_code, batch_id, school_name, school_npsn, guardian_name, docs_checklist_json, revision_count, auto_approved, requested_by_user_id, requested_by_name, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, 'menunggu', ?)`
    ).run(
      id,
      refNo,
      fullName,
      email,
      phone,
      provinceCode,
      batchId,
      schoolName,
      String(b.npsn || '').trim(),
      String(b.guardianName || '').trim(),
      JSON.stringify({ source: 'api_gateway', keyPrefix: ctx?.keyPrefix || 'v1' }),
      ctx?.integrationId || 'api-gateway',
      `Integrasi API (${ctx?.keyPrefix || 'v1'})`,
      now
    );

    const admins = db
      .prepare("SELECT id FROM users WHERE account_status = 'aktif' AND (role IN ('super_admin', 'sekretariat_nasional') OR (role = 'koordinator_wilayah' AND province_code = ?))")
      .all(provinceCode) as { id: string }[];
    for (const adm of admins) {
      createNotificationIdempotent(db, {
        userId: adm.id,
        title: 'Pengajuan Kandidat Baru via Integrasi API',
        message: `${fullName} (${PROVINCE_BY_CODE.get(provinceCode)?.name || provinceCode}) masuk ke antrean peninjauan.`,
        category: 'sistem',
        targetPath: '/personalia?tab=persetujuan',
        eventKey: `api-app:${id}:${adm.id}`,
      });
    }

    writeAuditLog(
      db,
      { id: ctx?.integrationId || 'api-gateway', fullName: `API Key ${ctx?.keyPrefix || 'v1'}`, role: 'api_gateway' },
      'API_INTEGRATION_SUBMIT_APPLICATION',
      'account_request',
      id,
      'berhasil',
      `ref=${refNo} prov=${provinceCode}`
    );

    sendV1NoStore(
      req,
      res,
      {
        application: {
          id,
          referenceNumber: refNo,
          fullName,
          provinceCode,
          batchId,
          schoolName,
          status: 'menunggu',
          createdAt: now,
        },
      },
      undefined,
      201
    );
  });
}
