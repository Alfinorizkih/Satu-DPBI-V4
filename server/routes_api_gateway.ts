import crypto from 'node:crypto';
import type { Express, NextFunction, Request, Response } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { getDb } from './db';
import {
  type AuthenticatedRequest,
  requireAuth,
  writeAuditLog,
} from './security';
import {
  buildPublicApiEnvelope,
  computeApiKeyExpiryIso,
  extractBearerToken,
  generateHighEntropyApiKey,
  hashApiKey,
  isApiKeyExpired,
  maskClientIp,
  normalizeAllowedScopes,
  PUBLIC_API_SCOPE_META,
  PUBLIC_API_SCOPES,
  type PublicApiScope,
  sanitizePublicRecord,
  SlidingWindowKeyRateLimiter,
  timingSafeHexEquals,
} from './gatewaySecurity';
import {
  buildPublicDirectorySnapshot,
  buildPublicOrganizationSnapshot,
  buildPublicPartnersSnapshot,
  buildPublicProvinceDirectoryDetail,
} from './routes_org_board';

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

function authenticateGateway(requiredScope: PublicApiScope) {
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
        `SELECT k.*, i.name AS integration_name, i.status AS integration_status, i.rate_limit_per_min AS integ_rate_limit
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
      scopesCatalog: PUBLIC_API_SCOPES.map((scope) => ({
        scope,
        ...PUBLIC_API_SCOPE_META[scope],
      })),
    });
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
}
