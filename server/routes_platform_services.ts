import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Express, Request, Response } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import multer from 'multer';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { assignPersonnelMemberCode, getDb, nextReferenceNumber, PRIVATE_STORAGE_DIR } from './db';
import { dispatchSingleEmail, getEmailRuntimeStatus } from './email';
import {
  authenticatePlatformGateway,
  type PlatformGatewayReq,
  recordPlatformAudit,
  requireSuperAdminOnly,
  sendPlatformEnvelope,
} from './routes_platform_core';
import { sanitizePublicRecord } from './gatewaySecurity';
import { type AuthenticatedRequest, requireAuth, sha256, writeAuditLog } from './security';
import { csvSafeCell, renderEmailTemplate, validateEmailTemplatePlaceholders } from '../src/lib/rbac';
import { signTenantWebhookPayload, validateWebhookTargetUrl } from './v500Helpers';
import { PROVINCE_BY_CODE } from '../src/lib/provinces';

const importFileUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 20 * 1024 * 1024 },
});

const webhookCircuitState = new Map<string, { consecutiveFailures: number; openUntilMs: number }>();

function resolvePlatformWebhookCipherKey(db: DatabaseSync): Buffer {
  const rawEnv = (process.env.WEBHOOK_SECRET_KEY || process.env.SESSION_SECRET || process.env.OTP_COOKIE_SECRET || '').trim();
  if (rawEnv) return crypto.createHash('sha256').update(rawEnv).digest();
  try {
    const row = db.prepare("SELECT value FROM system_settings WHERE key = 'otp_cookie_secret' LIMIT 1").get() as
      | { value?: string }
      | undefined;
    if (row?.value) return crypto.createHash('sha256').update(row.value).digest();
  } catch {
    // fallback
  }
  return crypto.createHash('sha256').update('satu-dpbi-webhook-secret-key').digest();
}

function decryptWebhookSecretSafe(db: DatabaseSync, encrypted: string): string {
  const parts = String(encrypted || '').split('.');
  if (parts.length !== 3) return String(encrypted || '');
  try {
    const key = resolvePlatformWebhookCipherKey(db);
    const iv = Buffer.from(parts[0], 'base64url');
    const tag = Buffer.from(parts[1], 'base64url');
    const enc = Buffer.from(parts[2], 'base64url');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(enc), decipher.final()]).toString('utf8');
  } catch {
    return '';
  }
}

function computeNextJobRetryIso(attempts: number, nowMs = Date.now()): string {
  const delaySec = Math.min(900, 15 * Math.pow(2, Math.max(0, attempts - 1)));
  return new Date(nowMs + delaySec * 1000).toISOString();
}

export function enqueuePlatformJob(
  db: DatabaseSync,
  params: {
    tenantId?: string | null;
    jobType: string;
    payload: Record<string, unknown>;
    priority?: number;
    maxAttempts?: number;
    idempotencyKey?: string | null;
    createdBy?: string;
    delaySeconds?: number;
  }
): string {
  const id = `job-${crypto.randomUUID().slice(0, 12)}`;
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const nextRunAt = new Date(nowMs + Math.max(0, params.delaySeconds || 0) * 1000).toISOString();
  db.prepare(
    `INSERT INTO platform_jobs (id, tenant_id, job_type, priority, idempotency_key, payload_json, result_json, status, progress_pct, attempts, max_attempts, next_run_at, created_by, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, '{}', 'pending', 0, 0, ?, ?, ?, ?, ?)`
  ).run(
    id,
    params.tenantId || null,
    params.jobType,
    params.priority ?? 5,
    params.idempotencyKey || null,
    JSON.stringify(params.payload || {}),
    Math.max(1, Math.min(5, params.maxAttempts ?? 3)),
    nextRunAt,
    params.createdBy || 'system',
    nowIso,
    nowIso
  );
  return id;
}

async function deliverWebhookDirect(
  db: DatabaseSync,
  wh: Record<string, unknown>,
  eventName: string,
  payload: unknown,
  deliveryId?: string
): Promise<{ ok: boolean; statusCode: number | null; latencyMs: number; excerpt: string; logId: string }> {
  const url = String(wh.target_url || '');
  const hostKey = (() => {
    try {
      return new URL(url).host;
    } catch {
      return url;
    }
  })();

  const cb = webhookCircuitState.get(hostKey);
  if (cb && cb.openUntilMs > Date.now()) {
    const logId = `whlog-${crypto.randomUUID().slice(0, 12)}`;
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO api_tenant_webhook_logs (id, webhook_id, tenant_id, event_name, status_code, success, latency_ms, response_excerpt, attempt_count, created_at)
       VALUES (?, ?, ?, ?, 503, 0, 0, ?, 1, ?)`
    ).run(logId, String(wh.id), String(wh.tenant_id), eventName, 'Circuit breaker terbuka sementara karena kegagalan berulang.', now);
    return { ok: false, statusCode: 503, latencyMs: 0, excerpt: 'Circuit breaker terbuka', logId };
  }

  const check = validateWebhookTargetUrl(url, false);
  if (!check.valid || !check.normalized) {
    return { ok: false, statusCode: null, latencyMs: 0, excerpt: check.reason || 'URL tidak sah', logId: '' };
  }

  const rawSecret = decryptWebhookSecretSafe(db, String(wh.signing_secret_enc || ''));
  const bodyObj = {
    event: eventName,
    tenantId: String(wh.tenant_id),
    deliveryId: deliveryId || crypto.randomUUID(),
    timestamp: new Date().toISOString(),
    data: sanitizePublicRecord(payload),
  };
  const bodyStr = JSON.stringify(bodyObj);
  const tsSec = Math.floor(Date.now() / 1000);
  const sig = signTenantWebhookPayload(rawSecret, tsSec, bodyStr);
  const tsHeader = String(tsSec);
  const start = performance.now();
  let statusCode: number | null = null;
  let ok = false;
  let excerpt = '';

  try {
    const resp = await fetch(check.normalized, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-dpbi-webhook-event': eventName,
        'x-dpbi-webhook-signature': `sha256=${sig}`,
        'x-dpbi-webhook-timestamp': tsHeader,
        'x-dpbi-delivery-id': bodyObj.deliveryId,
      },
      body: bodyStr,
      signal: AbortSignal.timeout(5000),
    });
    statusCode = resp.status;
    ok = resp.ok;
    excerpt = (await resp.text()).slice(0, 260);
  } catch (err) {
    excerpt = err instanceof Error ? err.message.slice(0, 260) : 'Timeout / network error';
  }

  const latencyMs = Math.max(1, Math.round(performance.now() - start));
  if (ok) {
    webhookCircuitState.delete(hostKey);
  } else {
    const prev = webhookCircuitState.get(hostKey) || { consecutiveFailures: 0, openUntilMs: 0 };
    const nextFail = prev.consecutiveFailures + 1;
    webhookCircuitState.set(hostKey, {
      consecutiveFailures: nextFail,
      openUntilMs: nextFail >= 5 ? Date.now() + 120_000 : 0,
    });
  }

  const logId = `whlog-${crypto.randomUUID().slice(0, 12)}`;
  db.prepare(
    `INSERT INTO api_tenant_webhook_logs (id, webhook_id, tenant_id, event_name, status_code, success, latency_ms, response_excerpt, attempt_count, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`
  ).run(logId, String(wh.id), String(wh.tenant_id), eventName, statusCode, ok ? 1 : 0, latencyMs, excerpt, new Date().toISOString());

  return { ok, statusCode, latencyMs, excerpt, logId };
}

export async function processDuePlatformJobs(
  db: DatabaseSync,
  nowMs = Date.now(),
  limit = 20
): Promise<{ checked: number; completed: number; retried: number; deadLettered: number }> {
  const nowIso = new Date(nowMs).toISOString();
  const dueJobs = db
    .prepare(
      `SELECT * FROM platform_jobs
       WHERE status IN ('pending', 'retry_waiting') AND next_run_at <= ?
       ORDER BY priority ASC, created_at ASC LIMIT ?`
    )
    .all(nowIso, limit) as Record<string, unknown>[];

  let completed = 0;
  let retried = 0;
  let deadLettered = 0;

  for (const job of dueJobs) {
    const jobId = String(job.id);
    const lockRes = db
      .prepare("UPDATE platform_jobs SET status = 'processing', started_at = COALESCE(started_at, ?), updated_at = ? WHERE id = ? AND status IN ('pending', 'retry_waiting')")
      .run(nowIso, nowIso, jobId);
    if (Number(lockRes.changes || 0) === 0) continue;

    const attempts = Number(job.attempts || 0) + 1;
    const maxAttempts = Math.max(1, Number(job.max_attempts || 3));
    const payload = (() => {
      try {
        return JSON.parse(String(job.payload_json || '{}')) as Record<string, unknown>;
      } catch {
        return {};
      }
    })();

    try {
      let resultObj: Record<string, unknown> = {};
      if (String(job.job_type) === 'email_dispatch') {
        const dispatchId = String(payload.dispatchId || '');
        const row = db.prepare('SELECT * FROM platform_email_dispatches WHERE id = ? LIMIT 1').get(dispatchId) as Record<string, unknown> | undefined;
        if (!row) throw new Error(`Email dispatch '${dispatchId}' tidak ditemukan.`);
        const isSuppressed = Boolean(db.prepare('SELECT 1 FROM email_suppression_list WHERE LOWER(email) = LOWER(?) LIMIT 1').get(String(row.recipient_email)));
        if (isSuppressed) {
          db.prepare("UPDATE platform_email_dispatches SET status = 'Suppressed', last_error = 'Penerima berada di daftar suppression.', updated_at = ? WHERE id = ?").run(nowIso, dispatchId);
          resultObj = { status: 'Suppressed' };
        } else {
          db.prepare("UPDATE platform_email_dispatches SET status = 'Processing', attempts = attempts + 1, updated_at = ? WHERE id = ?").run(nowIso, dispatchId);
          const sendRes = await dispatchSingleEmail(String(row.recipient_email), String(row.subject), String(row.body_text), row.body_html ? String(row.body_html) : null);
          const mappedStatus =
            sendRes.ok && sendRes.mode === 'smtp_live'
              ? 'Accepted'
              : sendRes.ok
              ? 'Queued'
              : 'Failed';
          if (!sendRes.ok) {
            db.prepare("UPDATE platform_email_dispatches SET status = 'Failed', provider_mode = ?, last_error = ?, updated_at = ? WHERE id = ?").run(sendRes.mode, sendRes.error || 'Pengiriman SMTP gagal.', nowIso, dispatchId);
            throw new Error(sendRes.error || 'Pengiriman email gagal.');
          }
          db.prepare("UPDATE platform_email_dispatches SET status = ?, provider_mode = ?, provider_message_id = ?, sent_at = ?, updated_at = ? WHERE id = ?")
            .run(mappedStatus, sendRes.mode, sendRes.messageId || null, nowIso, nowIso, dispatchId);
          resultObj = { status: mappedStatus, providerMode: sendRes.mode, messageId: sendRes.messageId };
        }
      } else if (String(job.job_type) === 'webhook_delivery') {
        const wh = db.prepare('SELECT * FROM api_tenant_webhooks WHERE id = ? LIMIT 1').get(String(payload.webhookId || '')) as Record<string, unknown> | undefined;
        if (!wh) throw new Error('Endpoint webhook tidak ditemukan.');
        const resDeliv = await deliverWebhookDirect(db, wh, String(payload.eventName || 'event'), payload.data ?? {}, String(payload.deliveryId || jobId));
        if (!resDeliv.ok) {
          throw new Error(`Webhook gagal (${resDeliv.statusCode ?? 'network'}): ${resDeliv.excerpt}`);
        }
        resultObj = resDeliv;
      } else {
        resultObj = { acknowledged: true, jobType: String(job.job_type) };
      }

      db.prepare("UPDATE platform_jobs SET status = 'completed', progress_pct = 100, attempts = ?, completed_at = ?, result_json = ?, updated_at = ? WHERE id = ?")
        .run(attempts, new Date().toISOString(), JSON.stringify(resultObj), new Date().toISOString(), jobId);
      completed += 1;
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'Gagal mengeksekusi job antrean.';
      if (attempts < maxAttempts) {
        db.prepare("UPDATE platform_jobs SET status = 'retry_waiting', attempts = ?, next_run_at = ?, last_error = ?, updated_at = ? WHERE id = ?")
          .run(attempts, computeNextJobRetryIso(attempts, nowMs), errMsg.slice(0, 480), new Date().toISOString(), jobId);
        retried += 1;
      } else {
        db.prepare("UPDATE platform_jobs SET status = 'dead_lettered', attempts = ?, dead_lettered_at = ?, last_error = ?, updated_at = ? WHERE id = ?")
          .run(attempts, new Date().toISOString(), errMsg.slice(0, 480), new Date().toISOString(), jobId);
        deadLettered += 1;
      }
    }
  }

  return { checked: dueJobs.length, completed, retried, deadLettered };
}

function parseCsvLines(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field.trim());
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i += 1;
      row.push(field.trim());
      if (row.some((c) => c !== '')) rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  row.push(field.trim());
  if (row.some((c) => c !== '')) rows.push(row);
  return rows;
}

async function parseTabularImportBuffer(
  buffer: Buffer,
  fileName: string
): Promise<{ format: 'csv' | 'xlsx' | 'json' | 'zip'; rows: Record<string, unknown>[] }> {
  const ext = path.extname(fileName || '').toLowerCase();
  if (ext === '.pdf' || buffer.subarray(0, 5).toString('ascii') === '%PDF-') {
    throw Object.assign(new Error('File PDF hanya didukung sebagai dokumen/lampiran, bukan data tabular otomatis untuk Central Import Engine.'), {
      statusCode: 422,
    });
  }
  if (ext === '.json') {
    const parsed = JSON.parse(buffer.toString('utf8')) as unknown;
    const arr = Array.isArray(parsed) ? parsed : Array.isArray((parsed as Record<string, unknown>)?.rows) ? ((parsed as Record<string, unknown>).rows as unknown[]) : [];
    return {
      format: 'json',
      rows: arr.filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object' && !Array.isArray(x))),
    };
  }
  if (ext === '.xlsx') {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer as unknown as Parameters<ExcelJS.Workbook['xlsx']['load']>[0]);
    const ws = wb.worksheets[0];
    if (!ws) return { format: 'xlsx', rows: [] };
    const headers: string[] = [];
    const out: Record<string, unknown>[] = [];
    ws.eachRow((row, rowNumber) => {
      const vals = (row.values as unknown[]).slice(1).map((v) => (v === null || v === undefined ? '' : String(v).trim()));
      if (rowNumber === 1) {
        vals.forEach((h, idx) => headers.push(h || `col_${idx + 1}`));
      } else if (vals.some((v) => v !== '')) {
        const obj: Record<string, unknown> = {};
        headers.forEach((h, idx) => {
          obj[h] = vals[idx] ?? '';
        });
        out.push(obj);
      }
    });
    return { format: 'xlsx', rows: out };
  }
  if (ext === '.zip') {
    const zip = await JSZip.loadAsync(buffer);
    const out: Record<string, unknown>[] = [];
    for (const [entryName, entry] of Object.entries(zip.files)) {
      if (entry.dir) continue;
      if (entryName.endsWith('.csv') || entryName.endsWith('.json')) {
        const subBuf = await entry.async('nodebuffer');
        const sub = await parseTabularImportBuffer(subBuf, entryName);
        out.push(...sub.rows);
      }
    }
    return { format: 'zip', rows: out };
  }

  // Default CSV
  const table = parseCsvLines(buffer.toString('utf8'));
  if (table.length < 2) return { format: 'csv', rows: [] };
  const headers = table[0];
  const rows = table.slice(1).map((r) => {
    const obj: Record<string, unknown> = {};
    headers.forEach((h, idx) => {
      obj[h || `col_${idx + 1}`] = r[idx] ?? '';
    });
    return obj;
  });
  return { format: 'csv', rows };
}

export function registerPlatformServicesRoutes(app: Express): void {
  // ==================== PRIORITY 3: QUEUES & TWO-WAY WEBHOOKS ====================

  app.get('/api/admin/api/queues', requireAuth, requireSuperAdminOnly, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const status = req.query.status ? String(req.query.status).trim() : '';
    const jobs = db
      .prepare(
        `SELECT * FROM platform_jobs ${status ? 'WHERE status = ?' : ''} ORDER BY created_at DESC LIMIT 120`
      )
      .all(...(status ? [status] : []));
    const counts = db.prepare('SELECT status, COUNT(*) AS c FROM platform_jobs GROUP BY status').all();
    res.json({ jobs, counts });
  });

  app.post('/api/admin/api/queues/tick', requireAuth, requireSuperAdminOnly, async (_req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const summary = await processDuePlatformJobs(db);
    res.json({ ok: true, ...summary });
  });

  app.post('/api/admin/api/queues/:jobId/retry', requireAuth, requireSuperAdminOnly, async (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const jobId = String(req.params.jobId || '').trim();
    const upd = db
      .prepare("UPDATE platform_jobs SET status = 'pending', next_run_at = ?, updated_at = ? WHERE id = ? AND status IN ('dead_lettered', 'retry_waiting', 'failed')")
      .run(new Date().toISOString(), new Date().toISOString(), jobId);
    if (Number(upd.changes || 0) === 0) {
      res.status(404).json({ error: 'Job tidak ditemukan atau tidak berada pada status gagal/dead-letter.' });
      return;
    }
    const summary = await processDuePlatformJobs(db);
    res.json({ ok: true, summary });
  });

  app.post('/api/admin/api/queues/:jobId/cancel', requireAuth, requireSuperAdminOnly, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const jobId = String(req.params.jobId || '').trim();
    const upd = db
      .prepare("UPDATE platform_jobs SET status = 'cancelled', updated_at = ? WHERE id = ? AND status IN ('pending', 'retry_waiting')")
      .run(new Date().toISOString(), jobId);
    if (Number(upd.changes || 0) === 0) {
      res.status(404).json({ error: 'Job tidak ditemukan atau sudah diproses.' });
      return;
    }
    res.json({ ok: true });
  });

  // Two-Way Webhook Admin Console + Replay
  app.get('/api/admin/api/webhooks', requireAuth, requireSuperAdminOnly, (_req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const endpoints = db
      .prepare(
        `SELECT w.id, w.tenant_id, w.name, w.target_url, w.events_json, w.is_active, w.created_at, t.name AS app_name, t.slug AS app_slug
         FROM api_tenant_webhooks w
         LEFT JOIN api_tenants t ON t.id = w.tenant_id
         ORDER BY w.created_at DESC`
      )
      .all();
    const outboundLogs = db
      .prepare('SELECT * FROM api_tenant_webhook_logs ORDER BY created_at DESC LIMIT 80')
      .all();
    const inboundLogs = db
      .prepare('SELECT * FROM platform_webhook_inbound_logs ORDER BY created_at DESC LIMIT 60')
      .all();
    res.json({ endpoints, outboundLogs, inboundLogs });
  });

  app.post('/api/admin/api/webhooks/:logId/replay', requireAuth, requireSuperAdminOnly, async (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    const db = getDb();
    const logRow = db.prepare('SELECT * FROM api_tenant_webhook_logs WHERE id = ? LIMIT 1').get(String(req.params.logId || '')) as Record<string, unknown> | undefined;
    if (!logRow) {
      res.status(404).json({ error: 'Log webhook tidak ditemukan.' });
      return;
    }
    const wh = db.prepare('SELECT * FROM api_tenant_webhooks WHERE id = ? LIMIT 1').get(String(logRow.webhook_id)) as Record<string, unknown> | undefined;
    if (!wh) {
      res.status(404).json({ error: 'Endpoint webhook asli sudah dihapus.' });
      return;
    }
    const result = await deliverWebhookDirect(db, wh, String(logRow.event_name), { replayedFromLogId: String(logRow.id), replayedBy: user.fullName });
    recordPlatformAudit(db, user.fullName, 'REPLAY_WEBHOOK', 'api_tenant_webhook_logs', String(logRow.id), `ok=${result.ok}; status=${result.statusCode}`);
    res.json({ ok: result.ok, result });
  });

  // External Two-Way Webhook Inbound Receiver (HMAC + Timestamp Replay Window + Idempotency Delivery ID)
  app.post('/api/v1/platform/webhooks/inbound/:tenantSlug', (req: Request, res: Response) => {
    const db = getDb();
    const tenantSlug = String(req.params.tenantSlug || '').trim();
    const tenant = db.prepare('SELECT * FROM api_tenants WHERE slug = ? LIMIT 1').get(tenantSlug) as Record<string, unknown> | undefined;
    if (!tenant) {
      res.status(404).json({ success: false, error: { code: 'TENANT_NOT_FOUND', message: 'Aplikasi tidak terdaftar.' } });
      return;
    }

    const sigHeader = String(req.headers['x-dpbi-webhook-signature'] || '').trim();
    const tsHeader = String(req.headers['x-dpbi-webhook-timestamp'] || '').trim();
    const deliveryId = String(req.headers['x-dpbi-delivery-id'] || '').trim();
    const eventName = String(req.headers['x-dpbi-webhook-event'] || req.body?.event || 'inbound.event').trim();

    if (!sigHeader || !tsHeader || !deliveryId) {
      res.status(401).json({
        success: false,
        error: { code: 'MISSING_WEBHOOK_HEADERS', message: 'Header X-DPBI-Webhook-Signature, X-DPBI-Webhook-Timestamp, dan X-DPBI-Delivery-Id wajib disertakan.' },
      });
      return;
    }

    const tsNum = Number(tsHeader);
    if (!Number.isFinite(tsNum) || Math.abs(Math.floor(Date.now() / 1000) - tsNum) > 300) {
      res.status(401).json({
        success: false,
        error: { code: 'REPLAY_TIMESTAMP_EXPIRED', message: 'Timestamp webhook kedaluwarsa (> 5 menit) atau tidak valid.' },
      });
      return;
    }

    const dup = db
      .prepare('SELECT id FROM platform_webhook_inbound_logs WHERE tenant_id = ? AND delivery_id = ? LIMIT 1')
      .get(String(tenant.id), deliveryId);
    if (dup) {
      res.status(200).json({ success: true, duplicateIgnored: true, deliveryId });
      return;
    }

    const rawBody = JSON.stringify(req.body ?? {});
    const candidateWebhooks = db
      .prepare('SELECT signing_secret_enc FROM api_tenant_webhooks WHERE tenant_id = ? AND is_active = 1')
      .all(String(tenant.id)) as Array<{ signing_secret_enc: string }>;

    const providedHex = sigHeader.replace(/^sha256=/i, '').trim();
    let sigMatched = false;
    for (const cw of candidateWebhooks) {
      const secret = decryptWebhookSecretSafe(db, cw.signing_secret_enc);
      if (!secret) continue;
      const expectedHex = signTenantWebhookPayload(secret, tsNum, rawBody);
      if (providedHex === expectedHex) {
        sigMatched = true;
        break;
      }
    }

    const payloadHash = sha256(Buffer.from(rawBody, 'utf8'));
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO platform_webhook_inbound_logs (id, tenant_id, tenant_slug, event_name, delivery_id, signature_valid, timestamp_header, payload_sha256, payload_json, processing_status, error_message, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      crypto.randomUUID(),
      String(tenant.id),
      tenantSlug,
      eventName,
      deliveryId,
      sigMatched ? 1 : 0,
      tsHeader,
      payloadHash,
      rawBody.slice(0, 64_000),
      sigMatched ? 'accepted' : 'rejected_signature',
      sigMatched ? null : 'Signature HMAC-SHA256 tidak cocok.',
      now
    );

    if (!sigMatched) {
      res.status(401).json({ success: false, error: { code: 'INVALID_WEBHOOK_SIGNATURE', message: 'Signature HMAC webhook tidak valid.' } });
      return;
    }

    const jobId = enqueuePlatformJob(db, {
      tenantId: String(tenant.id),
      jobType: 'inbound_webhook_event',
      payload: { eventName, deliveryId, tenantSlug },
      createdBy: `webhook:${tenantSlug}`,
    });
    res.status(202).json({ success: true, accepted: true, deliveryId, queuedJobId: jobId });
  });

  // External Webhook Management API (/api/v1/platform/webhooks)
  app.get('/api/v1/platform/webhooks', authenticatePlatformGateway('webhook:read'), (req, res) => {
    const ctx = (req as PlatformGatewayReq).platformContext!;
    const db = getDb();
    const endpoints = db
      .prepare('SELECT id, name, target_url, events_json, is_active, created_at, updated_at FROM api_tenant_webhooks WHERE tenant_id = ? ORDER BY created_at DESC')
      .all(ctx.tenantId);
    const logs = db
      .prepare('SELECT id, webhook_id, event_name, status_code, success, latency_ms, attempt_count, created_at FROM api_tenant_webhook_logs WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 50')
      .all(ctx.tenantId);
    sendPlatformEnvelope(req, res, { endpoints, logs }, { tenant: ctx.tenantSlug });
  });

  // ==================== PRIORITY 3: CENTRAL EMAIL API ====================

  app.get('/api/admin/api/email', requireAuth, requireSuperAdminOnly, (_req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const dispatches = db.prepare('SELECT * FROM platform_email_dispatches ORDER BY created_at DESC LIMIT 120').all();
    const suppressions = db.prepare('SELECT * FROM email_suppression_list ORDER BY created_at DESC LIMIT 100').all();
    const templates = db.prepare('SELECT id, name, category, subject, variables_json, updated_at FROM email_templates ORDER BY name ASC').all();
    res.json({ runtime: getEmailRuntimeStatus(), dispatches, suppressions, templates });
  });

  app.post('/api/admin/api/email/suppressions', requireAuth, requireSuperAdminOnly, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    const db = getDb();
    const email = String(req.body?.email || '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      res.status(422).json({ error: 'Alamat email tidak valid.' });
      return;
    }
    const id = `sup-${crypto.randomUUID().slice(0, 10)}`;
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO email_suppression_list (id, email, reason, notes, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(email) DO UPDATE SET reason = excluded.reason, notes = excluded.notes`
    ).run(id, email, String(req.body?.reason || 'admin_suppressed'), String(req.body?.notes || ''), user.fullName, now);
    res.status(201).json({ ok: true, email });
  });

  app.delete('/api/admin/api/email/suppressions/:email', requireAuth, requireSuperAdminOnly, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    db.prepare('DELETE FROM email_suppression_list WHERE LOWER(email) = LOWER(?)').run(decodeURIComponent(String(req.params.email || '')));
    res.json({ ok: true });
  });

  app.post('/api/v1/platform/email/send', authenticatePlatformGateway('email:send'), async (req, res) => {
    const ctx = (req as PlatformGatewayReq).platformContext!;
    const db = getDb();
    const b = req.body ?? {};
    const toEmail = String(b.to || '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(toEmail)) {
      res.status(422).json({ success: false, error: { code: 'INVALID_RECIPIENT', message: 'Alamat email penerima tidak valid.' } });
      return;
    }

    const idempotencyKey = (req.headers['x-idempotency-key'] ? String(req.headers['x-idempotency-key']) : b.idempotencyKey ? String(b.idempotencyKey) : '').trim() || null;
    if (idempotencyKey) {
      const existing = db
        .prepare('SELECT id, status, provider_mode, provider_message_id FROM platform_email_dispatches WHERE tenant_id = ? AND idempotency_key = ? LIMIT 1')
        .get(ctx.tenantId, idempotencyKey) as Record<string, unknown> | undefined;
      if (existing) {
        sendPlatformEnvelope(req, res, { dispatchId: existing.id, status: existing.status, deduplicated: true }, { tenant: ctx.tenantSlug });
        return;
      }
    }

    // Check suppression list BEFORE rendering/sending
    const suppressed = db.prepare('SELECT reason FROM email_suppression_list WHERE LOWER(email) = LOWER(?) LIMIT 1').get(toEmail) as { reason?: string } | undefined;
    if (suppressed) {
      const dispId = `eml-${crypto.randomUUID().slice(0, 12)}`;
      const now = new Date().toISOString();
      db.prepare(
        `INSERT INTO platform_email_dispatches (id, tenant_id, key_id, idempotency_key, recipient_email, recipient_name, subject, body_text, email_kind, status, last_error, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'Suppressed', ?, ?, ?)`
      ).run(dispId, ctx.tenantId, ctx.keyId, idempotencyKey, toEmail, String(b.recipientName || ''), String(b.subject || 'Suppressed'), '[Diblokir suppression list]', String(b.emailKind || 'transactional'), `Suppressed: ${suppressed.reason}`, now, now);
      sendPlatformEnvelope(req, res, { dispatchId: dispId, status: 'Suppressed', reason: suppressed.reason }, { tenant: ctx.tenantSlug }, 200);
      return;
    }

    let subjectTpl = String(b.subject || '').trim();
    let bodyTpl = String(b.bodyText || '').trim();
    let htmlTpl = b.bodyHtml ? String(b.bodyHtml) : '';

    const templateKey = b.templateKey ? String(b.templateKey).trim() : null;
    if (templateKey) {
      const tpl = db
        .prepare('SELECT id, subject, body_text, body_html FROM email_templates WHERE id = ? OR LOWER(name) = LOWER(?) LIMIT 1')
        .get(templateKey, templateKey) as Record<string, unknown> | undefined;
      if (!tpl) {
        res.status(404).json({ success: false, error: { code: 'TEMPLATE_NOT_FOUND', message: `Template email '${templateKey}' tidak ditemukan.` } });
        return;
      }
      if (!subjectTpl) subjectTpl = String(tpl.subject || '');
      if (!bodyTpl) bodyTpl = String(tpl.body_text || '');
      if (!htmlTpl && tpl.body_html) htmlTpl = String(tpl.body_html);
    }

    if (!subjectTpl || !bodyTpl) {
      res.status(422).json({ success: false, error: { code: 'MISSING_CONTENT', message: 'Subject dan bodyText (atau templateKey valid) wajib disertakan.' } });
      return;
    }

    // Strict template variable check before queueing/sending
    const varsObj: Record<string, string> = {};
    if (b.variables && typeof b.variables === 'object' && !Array.isArray(b.variables)) {
      for (const [k, v] of Object.entries(b.variables as Record<string, unknown>)) {
        if (v !== undefined && v !== null && String(v).trim() !== '') {
          varsObj[k] = String(v);
        }
      }
    }
    const requiredSubjectVars = [...subjectTpl.matchAll(/\{\{\s*([a-z0-9_]+)\s*\}\}/gi)].map((m) => m[1].toLowerCase());
    const requiredBodyVars = [...bodyTpl.matchAll(/\{\{\s*([a-z0-9_]+)\s*\}\}/gi)].map((m) => m[1].toLowerCase());
    const providedLower = new Set(Object.keys(varsObj).map((k) => k.toLowerCase()));
    const missingVars = [...new Set([...requiredSubjectVars, ...requiredBodyVars])].filter((v) => !providedLower.has(v));
    if (missingVars.length > 0) {
      res.status(422).json({
        success: false,
        error: {
          code: 'MISSING_TEMPLATE_VARIABLES',
          message: `Variabel wajib template belum terisi: ${missingVars.map((v) => `{{${v}}}`).join(', ')}`,
          missingVariables: missingVars,
        },
      });
      return;
    }

    const renderedSubject = renderEmailTemplate(subjectTpl, varsObj);
    const renderedBody = renderEmailTemplate(bodyTpl, varsObj);
    const renderedHtml = htmlTpl ? renderEmailTemplate(htmlTpl, varsObj, { htmlEscape: true }) : null;

    const dispId = `eml-${crypto.randomUUID().slice(0, 12)}`;
    const now = new Date().toISOString();
    const emailKind = b.emailKind === 'marketing' || b.emailKind === 'nontransactional' ? 'nontransactional' : 'transactional';
    const appBase = (process.env.APP_URL || 'https://satu.dutapelajarberbudaya.web.id').replace(/\/$/, '');
    const unsubNote =
      emailKind === 'nontransactional'
        ? `\n\nBerhenti berlangganan: ${appBase}/api/v1/public/email/unsubscribe?email=${encodeURIComponent(toEmail)}`
        : '';

    db.prepare(
      `INSERT INTO platform_email_dispatches (id, tenant_id, key_id, idempotency_key, recipient_email, recipient_name, template_key, subject, body_text, body_html, variables_json, email_kind, status, provider_mode, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Queued', ?, ?, ?)`
    ).run(dispId, ctx.tenantId, ctx.keyId, idempotencyKey, toEmail, String(b.recipientName || ''), templateKey, renderedSubject, `${renderedBody}${unsubNote}`, renderedHtml, JSON.stringify(varsObj), emailKind, getEmailRuntimeStatus().deliveryMode, now, now);

    // If queued async requested, defer to platform_jobs worker; otherwise attempt immediate dispatch cleanly
    if (b.async === true) {
      const jobId = enqueuePlatformJob(db, {
        tenantId: ctx.tenantId,
        jobType: 'email_dispatch',
        payload: { dispatchId: dispId },
        createdBy: `key:${ctx.keyPrefix}`,
      });
      sendPlatformEnvelope(req, res, { dispatchId: dispId, status: 'Queued', queuedJobId: jobId, providerMode: getEmailRuntimeStatus().deliveryMode }, { tenant: ctx.tenantSlug }, 202);
      return;
    }

    const sendRes = await dispatchSingleEmail(toEmail, renderedSubject, `${renderedBody}${unsubNote}`, renderedHtml);
    const honestStatus = sendRes.ok && sendRes.mode === 'smtp_live' ? 'Accepted' : sendRes.ok ? 'Queued' : 'Failed';
    db.prepare(
      'UPDATE platform_email_dispatches SET status = ?, attempts = 1, provider_mode = ?, provider_message_id = ?, last_error = ?, sent_at = ?, updated_at = ? WHERE id = ?'
    ).run(honestStatus, sendRes.mode, sendRes.messageId || null, sendRes.error || null, sendRes.ok ? now : null, new Date().toISOString(), dispId);

    if (!sendRes.ok) {
      enqueuePlatformJob(db, {
        tenantId: ctx.tenantId,
        jobType: 'email_dispatch',
        payload: { dispatchId: dispId },
        delaySeconds: 30,
        createdBy: `key:${ctx.keyPrefix}`,
      });
    }

    sendPlatformEnvelope(
      req,
      res,
      {
        dispatchId: dispId,
        status: honestStatus,
        providerMode: sendRes.mode,
        messageId: sendRes.messageId || null,
        error: sendRes.error || null,
      },
      { tenant: ctx.tenantSlug },
      sendRes.ok ? 200 : 202
    );
  });

  app.post('/api/v1/platform/email/bulk', authenticatePlatformGateway('email:send'), (req, res) => {
    const ctx = (req as PlatformGatewayReq).platformContext!;
    const db = getDb();
    const b = req.body ?? {};
    const recipientsRaw = Array.isArray(b.recipients) ? b.recipients : [];
    if (recipientsRaw.length === 0 || recipientsRaw.length > 500) {
      res.status(422).json({ success: false, error: { code: 'INVALID_BULK_RECIPIENTS', message: 'Daftar penerima bulk wajib berisi 1–500 entri.' } });
      return;
    }
    const subjectTpl = String(b.subject || '').trim();
    const bodyTpl = String(b.bodyText || '').trim();
    if (!subjectTpl || !bodyTpl) {
      res.status(422).json({ success: false, error: { code: 'MISSING_CONTENT', message: 'Subject dan bodyText wajib diisi.' } });
      return;
    }

    const seen = new Set<string>();
    let queuedCount = 0;
    let suppressedCount = 0;
    let invalidCount = 0;
    const jobIds: string[] = [];
    const now = new Date().toISOString();

    for (const item of recipientsRaw) {
      const email = String(item?.email || '').trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || seen.has(email)) {
        invalidCount += 1;
        continue;
      }
      seen.add(email);
      const dispId = `eml-${crypto.randomUUID().slice(0, 12)}`;
      const isSup = Boolean(db.prepare('SELECT 1 FROM email_suppression_list WHERE LOWER(email) = LOWER(?) LIMIT 1').get(email));
      if (isSup) {
        suppressedCount += 1;
        db.prepare(
          `INSERT INTO platform_email_dispatches (id, tenant_id, key_id, recipient_email, recipient_name, subject, body_text, email_kind, status, last_error, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, '[Suppressed]', 'nontransactional', 'Suppressed', 'Penerima berada di daftar suppression.', ?, ?)`
        ).run(dispId, ctx.tenantId, ctx.keyId, email, String(item?.name || ''), subjectTpl, now, now);
        continue;
      }
      const vars = { nama: String(item?.name || email), email, ...(item?.variables && typeof item.variables === 'object' ? item.variables : {}) };
      db.prepare(
        `INSERT INTO platform_email_dispatches (id, tenant_id, key_id, recipient_email, recipient_name, subject, body_text, variables_json, email_kind, status, provider_mode, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'nontransactional', 'Queued', ?, ?, ?)`
      ).run(dispId, ctx.tenantId, ctx.keyId, email, String(item?.name || ''), renderEmailTemplate(subjectTpl, vars), renderEmailTemplate(bodyTpl, vars), JSON.stringify(vars), getEmailRuntimeStatus().deliveryMode, now, now);
      const jid = enqueuePlatformJob(db, { tenantId: ctx.tenantId, jobType: 'email_dispatch', payload: { dispatchId: dispId }, createdBy: `bulk:${ctx.keyPrefix}` });
      jobIds.push(jid);
      queuedCount += 1;
    }

    sendPlatformEnvelope(req, res, { queuedCount, suppressedCount, invalidOrDuplicateCount: invalidCount, jobIds }, { tenant: ctx.tenantSlug }, 202);
  });

  app.get('/api/v1/platform/email/logs', authenticatePlatformGateway('email:read'), (req, res) => {
    const ctx = (req as PlatformGatewayReq).platformContext!;
    const db = getDb();
    const logs = db
      .prepare('SELECT id, recipient_email, recipient_name, template_key, subject, email_kind, status, provider_mode, provider_message_id, attempts, last_error, sent_at, created_at FROM platform_email_dispatches WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 100')
      .all(ctx.tenantId);
    sendPlatformEnvelope(req, res, { logs }, { tenant: ctx.tenantSlug });
  });

  app.get('/api/v1/platform/email/templates', authenticatePlatformGateway('email:read'), (req, res) => {
    const ctx = (req as PlatformGatewayReq).platformContext!;
    const db = getDb();
    const templates = db.prepare('SELECT id, name, category, subject, body_text, variables_json FROM email_templates ORDER BY name ASC').all();
    sendPlatformEnvelope(req, res, { templates }, { tenant: ctx.tenantSlug });
  });

  app.get('/api/v1/public/email/unsubscribe', (req: Request, res: Response) => {
    const db = getDb();
    const email = String(req.query.email || '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      res.status(400).json({ error: 'Alamat email tidak valid.' });
      return;
    }
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO email_suppression_list (id, email, reason, notes, created_by, created_at)
       VALUES (?, ?, 'unsubscribed', 'Berhenti berlangganan via tautan publik', 'self_service', ?)
       ON CONFLICT(email) DO UPDATE SET reason = 'unsubscribed'`
    ).run(`sup-${crypto.randomUUID().slice(0, 10)}`, email, now);
    res.json({ ok: true, unsubscribed: true, email });
  });

  // ==================== PRIORITY 3: CENTRAL IMPORT & EXPORT ENGINE ====================

  app.get('/api/admin/api/import', requireAuth, requireSuperAdminOnly, (_req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const jobs = db.prepare('SELECT * FROM platform_import_jobs ORDER BY created_at DESC LIMIT 80').all();
    res.json({ jobs });
  });

  const stageImportHandler = async (
    db: DatabaseSync,
    tenantId: string | null,
    actorName: string,
    targetKind: string,
    targetTable: string | null,
    fileName: string,
    buffer: Buffer,
    mapping: Record<string, string>
  ) => {
    const parsed = await parseTabularImportBuffer(buffer, fileName);
    const rows = parsed.rows.slice(0, 2000);
    const mappedPreview = rows.slice(0, 25).map((r) => {
      const out: Record<string, unknown> = {};
      if (Object.keys(mapping).length === 0) return r;
      for (const [srcCol, destCol] of Object.entries(mapping)) {
        out[destCol] = r[srcCol] ?? null;
      }
      return out;
    });

    const seenKeys = new Set<string>();
    let dupCount = 0;
    let errCount = 0;
    const errors: string[] = [];

    rows.forEach((r, idx) => {
      const vals = Object.values(r).filter((v) => String(v || '').trim() !== '');
      if (vals.length === 0) {
        errCount += 1;
        errors.push(`Baris ${idx + 1}: baris kosong.`);
      }
      const sig = JSON.stringify(r);
      if (seenKeys.has(sig)) dupCount += 1;
      seenKeys.add(sig);
    });

    const id = `imp-${crypto.randomUUID().slice(0, 12)}`;
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO platform_import_jobs (id, tenant_id, target_kind, target_table, source_format, file_name, mapping_json, preview_rows_json, validation_report_json, total_rows, valid_rows, duplicate_rows, error_rows, status, dry_run_ok, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'dry_run_ready', ?, ?, ?, ?)`
    ).run(
      id,
      tenantId,
      targetKind,
      targetTable,
      parsed.format,
      fileName,
      JSON.stringify(mapping),
      JSON.stringify({ preview: mappedPreview, allRows: rows }),
      JSON.stringify({ errors: errors.slice(0, 40), duplicateCount: dupCount }),
      rows.length,
      Math.max(0, rows.length - errCount - dupCount),
      dupCount,
      errCount,
      errCount === 0 && rows.length > 0 ? 1 : 0,
      actorName,
      now,
      now
    );

    return {
      importJobId: id,
      format: parsed.format,
      totalRows: rows.length,
      validRows: Math.max(0, rows.length - errCount - dupCount),
      duplicateRows: dupCount,
      errorRows: errCount,
      preview: mappedPreview.slice(0, 10),
      dryRunOk: errCount === 0 && rows.length > 0,
    };
  };

  app.post('/api/admin/api/import/stage', requireAuth, requireSuperAdminOnly, importFileUpload.single('file'), async (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    if (!req.file) {
      res.status(422).json({ error: 'Berkas impor pada field "file" wajib disertakan.' });
      return;
    }
    try {
      const mapping = req.body?.mapping ? JSON.parse(String(req.body.mapping)) : {};
      const staged = await stageImportHandler(
        db,
        req.body?.tenantId ? String(req.body.tenantId).trim() : null,
        req.authUser!.fullName,
        String(req.body?.targetKind || 'dbaas_table'),
        req.body?.targetTable ? String(req.body.targetTable).trim() : null,
        req.file.originalname,
        req.file.buffer,
        mapping
      );
      res.status(201).json({ ok: true, ...staged });
    } catch (err: any) {
      res.status(Number(err?.statusCode) || 422).json({ error: err instanceof Error ? err.message : 'Gagal memproses berkas impor.' });
    }
  });

  app.post('/api/v1/platform/import/stage', authenticatePlatformGateway('import:write'), importFileUpload.single('file'), async (req, res) => {
    const ctx = (req as PlatformGatewayReq).platformContext!;
    const db = getDb();
    if (!req.file) {
      res.status(422).json({ success: false, error: { code: 'MISSING_FILE', message: 'Field "file" wajib disertakan.' } });
      return;
    }
    try {
      const mapping = req.body?.mapping ? JSON.parse(String(req.body.mapping)) : {};
      const staged = await stageImportHandler(
        db,
        ctx.tenantId,
        `key:${ctx.keyPrefix}`,
        String(req.body?.targetKind || 'dbaas_table'),
        req.body?.targetTable ? String(req.body.targetTable).trim() : null,
        req.file.originalname,
        req.file.buffer,
        mapping
      );
      sendPlatformEnvelope(req, res, staged, { tenant: ctx.tenantSlug }, 201);
    } catch (err: any) {
      res.status(Number(err?.statusCode) || 422).json({ success: false, error: { code: 'IMPORT_STAGE_FAILED', message: err instanceof Error ? err.message : 'Gagal memproses berkas.' } });
    }
  });

  const commitImportJob = (db: DatabaseSync, importId: string, actorName: string, scopeTenantId?: string | null) => {
    const job = db.prepare('SELECT * FROM platform_import_jobs WHERE id = ? LIMIT 1').get(importId) as Record<string, unknown> | undefined;
    if (!job) throw Object.assign(new Error('Job impor tidak ditemukan.'), { statusCode: 404 });
    if (scopeTenantId && String(job.tenant_id || '') !== scopeTenantId) {
      throw Object.assign(new Error('Job impor bukan milik aplikasi ini.'), { statusCode: 403 });
    }
    if (String(job.status) === 'committed') {
      throw Object.assign(new Error('Job impor sudah pernah di-commit.'), { statusCode: 409 });
    }
    const parsedStore = JSON.parse(String(job.preview_rows_json || '{}')) as { allRows?: Record<string, unknown>[] };
    const rows = Array.isArray(parsedStore.allRows) ? parsedStore.allRows : [];
    const targetTenantId = String(job.tenant_id || scopeTenantId || '');
    const targetTable = String(job.target_table || 'imported_records');
    const tbl = db.prepare('SELECT id FROM platform_db_tables WHERE tenant_id = ? AND table_name = ? LIMIT 1').get(targetTenantId, targetTable) as { id: string } | undefined;
    if (!tbl) {
      throw Object.assign(new Error(`Tabel tujuan '${targetTable}' belum ada pada space aplikasi. Buat tabel terlebih dahulu di DBaaS.`), { statusCode: 422 });
    }
    const createdIds: string[] = [];
    const now = new Date().toISOString();
    db.exec('BEGIN IMMEDIATE;');
    try {
      const stmt = db.prepare(
        `INSERT INTO platform_db_rows (id, tenant_id, table_id, table_name, data_json, version, status, created_by_key_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 1, 'aktif', ?, ?, ?)`
      );
      for (const r of rows) {
        const rid = `row-${crypto.randomUUID().slice(0, 12)}`;
        stmt.run(rid, targetTenantId, tbl.id, targetTable, JSON.stringify(r), actorName, now, now);
        createdIds.push(rid);
      }
      db.prepare("UPDATE platform_import_jobs SET status = 'committed', committed_rows = ?, created_ids_json = ?, committed_by = ?, updated_at = ? WHERE id = ?")
        .run(createdIds.length, JSON.stringify(createdIds), actorName, now, importId);
      db.exec('COMMIT;');
    } catch (err) {
      try {
        db.exec('ROLLBACK;');
      } catch {
        // ignore
      }
      throw err;
    }
    return { importId, committedRows: createdIds.length, createdIdsCount: createdIds.length };
  };

  app.post('/api/admin/api/import/:id/commit', requireAuth, requireSuperAdminOnly, (req: AuthenticatedRequest, res: Response) => {
    try {
      const result = commitImportJob(getDb(), String(req.params.id || ''), req.authUser!.fullName);
      res.json({ ok: true, ...result });
    } catch (err: any) {
      res.status(Number(err?.statusCode) || 500).json({ error: err instanceof Error ? err.message : 'Gagal commit impor.' });
    }
  });

  app.post('/api/v1/platform/import/:id/commit', authenticatePlatformGateway('import:write'), (req, res) => {
    const ctx = (req as PlatformGatewayReq).platformContext!;
    try {
      const result = commitImportJob(getDb(), String(req.params.id || ''), `key:${ctx.keyPrefix}`, ctx.tenantId);
      sendPlatformEnvelope(req, res, result, { tenant: ctx.tenantSlug });
    } catch (err: any) {
      res.status(Number(err?.statusCode) || 500).json({ success: false, error: { code: 'IMPORT_COMMIT_FAILED', message: err instanceof Error ? err.message : 'Gagal commit.' } });
    }
  });

  app.post('/api/admin/api/import/:id/rollback', requireAuth, requireSuperAdminOnly, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const id = String(req.params.id || '').trim();
    const job = db.prepare('SELECT * FROM platform_import_jobs WHERE id = ? LIMIT 1').get(id) as Record<string, unknown> | undefined;
    if (!job || String(job.status) !== 'committed') {
      res.status(409).json({ error: 'Hanya job impor berstatus committed yang dapat di-rollback.' });
      return;
    }
    const createdIds = JSON.parse(String(job.created_ids_json || '[]')) as string[];
    const now = new Date().toISOString();
    const upd = db.prepare('UPDATE platform_db_rows SET soft_deleted_at = ?, updated_at = ? WHERE id = ?');
    for (const rid of createdIds) upd.run(now, now, rid);
    db.prepare("UPDATE platform_import_jobs SET status = 'rolled_back', rolled_back_at = ?, updated_at = ? WHERE id = ?").run(now, now, id);
    res.json({ ok: true, rolledBackRows: createdIds.length });
  });

  // Export Engine
  app.get('/api/admin/api/export', requireAuth, requireSuperAdminOnly, (_req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const jobs = db.prepare('SELECT * FROM platform_export_jobs ORDER BY created_at DESC LIMIT 80').all();
    res.json({ jobs });
  });

  async function buildPlatformExportArtifact(
    db: DatabaseSync,
    params: { tenantId: string | null; sourceKind: string; format: 'csv' | 'xlsx' | 'json' | 'pdf' | 'zip'; tableName?: string | null; columns?: string[]; actorName: string }
  ) {
    let rows: Record<string, unknown>[] = [];
    if (params.sourceKind === 'database_table' && params.tenantId && params.tableName) {
      const raw = db
        .prepare('SELECT id, external_ref, data_json, created_at FROM platform_db_rows WHERE tenant_id = ? AND table_name = ? AND soft_deleted_at IS NULL ORDER BY updated_at DESC LIMIT 2000')
        .all(params.tenantId, params.tableName) as Record<string, unknown>[];
      rows = raw.map((r) => ({ id: r.id, externalRef: r.external_ref, ...(JSON.parse(String(r.data_json || '{}')) as Record<string, unknown>), createdAt: r.created_at }));
    } else if (params.sourceKind === 'platform_email_logs') {
      rows = db
        .prepare(
          params.tenantId
            ? 'SELECT id, recipient_email, subject, status, provider_mode, sent_at, created_at FROM platform_email_dispatches WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 1000'
            : 'SELECT id, recipient_email, subject, status, provider_mode, sent_at, created_at FROM platform_email_dispatches ORDER BY created_at DESC LIMIT 1000'
        )
        .all(...(params.tenantId ? [params.tenantId] : [])) as Record<string, unknown>[];
    } else if (params.sourceKind === 'selection_participants') {
      rows = db
        .prepare('SELECT id, registration_number, full_name, province_code, current_stage, final_score, final_status, approval_status FROM selection_participants ORDER BY final_score DESC LIMIT 2000')
        .all() as Record<string, unknown>[];
    } else {
      rows = db
        .prepare("SELECT full_name, member_number, role_code, province_code, regency FROM personnel WHERE personnel_status = 'aktif' AND archived_at IS NULL AND soft_deleted_at IS NULL ORDER BY full_name ASC LIMIT 1000")
        .all() as Record<string, unknown>[];
    }

    const colSet = params.columns && params.columns.length > 0 ? params.columns : rows.length > 0 ? Object.keys(rows[0]) : ['id'];
    const filteredRows = rows.map((r) => {
      const obj: Record<string, unknown> = {};
      for (const c of colSet) obj[c] = r[c] ?? '';
      return obj;
    });

    let outBuf: Buffer;
    let mime = 'text/csv';
    const ext = params.format;
    if (ext === 'json') {
      outBuf = Buffer.from(JSON.stringify({ rows: filteredRows }, null, 2), 'utf8');
      mime = 'application/json';
    } else if (ext === 'xlsx') {
      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet('Export SATU DPBI');
      ws.addRow(colSet);
      for (const r of filteredRows) ws.addRow(colSet.map((c) => r[c] ?? ''));
      outBuf = Buffer.from(await wb.xlsx.writeBuffer());
      mime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    } else if (ext === 'pdf') {
      const pdfDoc = await PDFDocument.create();
      const page = pdfDoc.addPage([595.28, 841.89]);
      const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
      page.drawText(`Ekspor Resmi SATU DPBI — ${params.sourceKind} (${filteredRows.length} baris)`, { x: 40, y: 800, size: 12, font });
      filteredRows.slice(0, 35).forEach((r, idx) => {
        page.drawText(`${idx + 1}. ${JSON.stringify(r).slice(0, 95)}`, { x: 40, y: 775 - idx * 18, size: 9, font });
      });
      outBuf = Buffer.from(await pdfDoc.save());
      mime = 'application/pdf';
    } else if (ext === 'zip') {
      const zip = new JSZip();
      zip.file('data.json', JSON.stringify({ rows: filteredRows }, null, 2));
      const csvLines = [colSet.join(','), ...filteredRows.map((r) => colSet.map((c) => csvSafeCell(String(r[c] ?? ''))).join(','))];
      zip.file('data.csv', csvLines.join('\n'));
      outBuf = await zip.generateAsync({ type: 'nodebuffer' });
      mime = 'application/zip';
    } else {
      const csvLines = [colSet.join(','), ...filteredRows.map((r) => colSet.map((c) => csvSafeCell(String(r[c] ?? ''))).join(','))];
      outBuf = Buffer.from(csvLines.join('\n'), 'utf8');
      mime = 'text/csv';
    }

    fs.mkdirSync(PRIVATE_STORAGE_DIR, { recursive: true });
    const storedFileId = crypto.randomUUID();
    const storedName = `export-${Date.now()}-${storedFileId.slice(0, 8)}.${ext}`;
    fs.writeFileSync(path.join(PRIVATE_STORAGE_DIR, storedName), outBuf);
    const now = new Date().toISOString();
    const expiresAt = new Date(Date.now() + 24 * 3600_000).toISOString();
    const rawToken = `pexp_${crypto.randomBytes(20).toString('base64url')}`;
    const tokenHash = sha256(Buffer.from(rawToken, 'utf8'));

    db.prepare(
      `INSERT INTO stored_files (id, original_name, stored_name, mime_type, size_bytes, checksum_sha256, module, uploaded_by, is_archived, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 'platform_export', ?, 0, ?)`
    ).run(storedFileId, `export-${params.sourceKind}.${ext}`, storedName, mime, outBuf.length, sha256(outBuf), params.actorName, now);

    const exportId = `exp-${crypto.randomUUID().slice(0, 12)}`;
    db.prepare(
      `INSERT INTO platform_export_jobs (id, tenant_id, source_kind, export_format, filters_json, selected_columns_json, row_count, stored_file_id, download_token_hash, expires_at, status, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, '{}', ?, ?, ?, ?, ?, 'completed', ?, ?, ?)`
    ).run(exportId, params.tenantId, params.sourceKind, ext, JSON.stringify(colSet), filteredRows.length, storedFileId, tokenHash, expiresAt, params.actorName, now, now);

    return {
      exportJobId: exportId,
      rowCount: filteredRows.length,
      format: ext,
      downloadUrl: `/api/v1/platform/export/download/${rawToken}`,
      expiresAt,
    };
  }

  app.post('/api/admin/api/export/create', requireAuth, requireSuperAdminOnly, async (req: AuthenticatedRequest, res: Response) => {
    const b = req.body ?? {};
    const fmt = ['csv', 'xlsx', 'json', 'pdf', 'zip'].includes(String(b.format)) ? (String(b.format) as 'csv' | 'xlsx' | 'json' | 'pdf' | 'zip') : 'csv';
    const art = await buildPlatformExportArtifact(getDb(), {
      tenantId: b.tenantId ? String(b.tenantId) : null,
      sourceKind: String(b.sourceKind || 'satu_directory'),
      format: fmt,
      tableName: b.tableName ? String(b.tableName) : null,
      columns: Array.isArray(b.columns) ? b.columns.map(String) : undefined,
      actorName: req.authUser!.fullName,
    });
    res.status(201).json({ ok: true, ...art });
  });

  app.post('/api/v1/platform/export', authenticatePlatformGateway('export:read'), async (req, res) => {
    const ctx = (req as PlatformGatewayReq).platformContext!;
    const b = req.body ?? {};
    const sourceKind = String(b.sourceKind || 'database_table');
    // Strict permission enforcement: external API keys can only export their own data/logs or non-PII directory with scope
    if (sourceKind === 'database_table' && !ctx.scopes.has('database:export') && !ctx.scopes.has('database:read')) {
      res.status(403).json({ success: false, error: { code: 'EXPORT_SCOPE_DENIED', message: 'Diperlukan scope database:export atau database:read.' } });
      return;
    }
    const fmt = ['csv', 'xlsx', 'json', 'pdf', 'zip'].includes(String(b.format)) ? (String(b.format) as 'csv' | 'xlsx' | 'json' | 'pdf' | 'zip') : 'csv';
    const art = await buildPlatformExportArtifact(getDb(), {
      tenantId: ctx.tenantId,
      sourceKind,
      format: fmt,
      tableName: b.tableName ? String(b.tableName) : null,
      columns: Array.isArray(b.columns) ? b.columns.map(String) : undefined,
      actorName: `key:${ctx.keyPrefix}`,
    });
    sendPlatformEnvelope(req, res, art, { tenant: ctx.tenantSlug }, 201);
  });

  app.get('/api/v1/platform/export/download/:token', (req: Request, res: Response) => {
    const db = getDb();
    const tokenHash = sha256(Buffer.from(String(req.params.token || ''), 'utf8'));
    const job = db
      .prepare(
        `SELECT e.*, sf.original_name, sf.stored_name, sf.mime_type
         FROM platform_export_jobs e
         JOIN stored_files sf ON sf.id = e.stored_file_id
         WHERE e.download_token_hash = ? LIMIT 1`
      )
      .get(tokenHash) as Record<string, unknown> | undefined;
    if (!job || Date.parse(String(job.expires_at)) <= Date.now()) {
      res.status(410).json({ error: 'Tautan ekspor tidak ditemukan atau sudah kedaluwarsa.' });
      return;
    }
    const fullPath = path.resolve(PRIVATE_STORAGE_DIR, path.basename(String(job.stored_name || '')));
    if (!fs.existsSync(fullPath)) {
      res.status(404).json({ error: 'Berkas ekspor fisik tidak ditemukan.' });
      return;
    }
    res.setHeader('Content-Type', String(job.mime_type || 'application/octet-stream'));
    res.setHeader('Content-Disposition', `attachment; filename="${path.basename(String(job.original_name || 'export')).replace(/"/g, '')}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.send(fs.readFileSync(fullPath));
  });

  // ==================== PRIORITY 4: VALIDATED SATU DPBI INTEGRATION SERVICE ====================

  app.get('/api/v1/platform/satu/personalia', authenticatePlatformGateway('satu:personnel:read'), (req, res) => {
    const ctx = (req as PlatformGatewayReq).platformContext!;
    const db = getDb();
    const rows = db
      .prepare("SELECT id, full_name, member_number, role_code, position_title, province_code, regency, batch_id, personnel_status AS status FROM personnel WHERE personnel_status = 'aktif' AND archived_at IS NULL AND soft_deleted_at IS NULL ORDER BY full_name ASC LIMIT 200")
      .all() as Record<string, unknown>[];
    sendPlatformEnvelope(req, res, { personnel: sanitizePublicRecord(rows) }, { tenant: ctx.tenantSlug, total: rows.length });
  });

  app.post('/api/v1/platform/satu/personalia', authenticatePlatformGateway('satu:personnel:write'), (req, res) => {
    const ctx = (req as PlatformGatewayReq).platformContext!;
    const db = getDb();
    const b = req.body ?? {};
    const fullName = String(b.fullName || '').trim();
    const email = String(b.email || '').trim().toLowerCase();
    if (!fullName || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      res.status(422).json({ success: false, error: { code: 'VALIDATION_ERROR', message: 'fullName dan email valid wajib diisi.' } });
      return;
    }
    const duplicate = db.prepare('SELECT id FROM personnel WHERE LOWER(email) = LOWER(?) LIMIT 1').get(email) as { id: string } | undefined;
    const reqId = `acreq-${crypto.randomUUID().slice(0, 12)}`;
    const now = new Date().toISOString();
    const refNo = nextReferenceNumber(db, 'AKUN');
    db.prepare(
      `INSERT INTO account_requests (id, reference_number, full_name, email, phone, province_code, batch_id, school_name, requested_by_user_id, requested_by_name, status, decision_note, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'menunggu', ?, ?)`
    ).run(
      reqId,
      refNo,
      fullName,
      email,
      String(b.phone || '-'),
      String(b.provinceCode || 'JKT'),
      String(b.batchId || 'batch-1'),
      String(b.schoolName || '-'),
      `tenant:${ctx.tenantId}`,
      `app:${ctx.tenantSlug}`,
      `Integrasi eksternal (${ctx.tenantSlug})${duplicate ? ' [Catatan: email serupa ada di personalia]' : ''}`,
      now
    );
    recordPlatformAudit(db, `key:${ctx.keyPrefix}`, 'STAGE_PERSONNEL_SUBMISSION', 'account_requests', reqId, `ref=${refNo}; dup=${Boolean(duplicate)}`, ctx.integrationId);
    sendPlatformEnvelope(req, res, { stagedRequestId: reqId, referenceNumber: refNo, approvalRequired: true, duplicateDetected: Boolean(duplicate) }, { tenant: ctx.tenantSlug }, 201);
  });

  app.get('/api/v1/platform/satu/pengguna', authenticatePlatformGateway('satu:personnel:read'), (req, res) => {
    const ctx = (req as PlatformGatewayReq).platformContext!;
    const db = getDb();
    const users = db.prepare("SELECT id, full_name, role, province_code, account_status FROM users WHERE account_status = 'aktif' ORDER BY full_name ASC LIMIT 200").all();
    sendPlatformEnvelope(req, res, { users: sanitizePublicRecord(users) }, { tenant: ctx.tenantSlug });
  });

  app.get('/api/v1/platform/satu/angkatan', authenticatePlatformGateway('satu:organization:read'), (req, res) => {
    const ctx = (req as PlatformGatewayReq).platformContext!;
    const db = getDb();
    const batches = db.prepare('SELECT id, batch_number, name, opened_at, closed_at, term_starts_at, term_ends_at, status FROM batches ORDER BY batch_number DESC').all();
    sendPlatformEnvelope(req, res, { batches }, { tenant: ctx.tenantSlug });
  });

  app.get('/api/v1/platform/satu/alumni', authenticatePlatformGateway('satu:organization:read'), (req, res) => {
    const ctx = (req as PlatformGatewayReq).platformContext!;
    const db = getDb();
    const alumni = db.prepare("SELECT id, full_name, member_number, province_code, batch_id FROM personnel WHERE role_code = 'alumni' AND archived_at IS NULL AND soft_deleted_at IS NULL ORDER BY full_name ASC LIMIT 200").all();
    sendPlatformEnvelope(req, res, { alumni: sanitizePublicRecord(alumni) }, { tenant: ctx.tenantSlug });
  });

  app.get('/api/v1/platform/satu/wilayah', authenticatePlatformGateway('satu:organization:read'), (req, res) => {
    const ctx = (req as PlatformGatewayReq).platformContext!;
    const db = getDb();
    const chapters = db.prepare('SELECT province_code, province_name, slug, status, term_label, published_members_count FROM regional_chapters ORDER BY province_name ASC').all();
    sendPlatformEnvelope(req, res, { chapters, total: chapters.length }, { tenant: ctx.tenantSlug });
  });

  app.get('/api/v1/platform/satu/persetujuan', authenticatePlatformGateway('satu:approvals:read'), (req, res) => {
    const ctx = (req as PlatformGatewayReq).platformContext!;
    const db = getDb();
    const accountRequests = db.prepare('SELECT id, reference_number, full_name, province_code, batch_id, status, created_at FROM account_requests ORDER BY created_at DESC LIMIT 50').all();
    const twoPerson = db.prepare('SELECT id, action_type, target_id, status, created_at FROM two_person_approvals ORDER BY created_at DESC LIMIT 30').all();
    sendPlatformEnvelope(req, res, { accountRequests: sanitizePublicRecord(accountRequests), twoPersonApprovals: twoPerson }, { tenant: ctx.tenantSlug });
  });

  app.get('/api/v1/platform/satu/pengumuman', authenticatePlatformGateway('satu:announcements:read'), (req, res) => {
    const ctx = (req as PlatformGatewayReq).platformContext!;
    const db = getDb();
    const rows = db.prepare("SELECT id, title, slug, scope, category, status, published_at FROM announcements WHERE soft_deleted_at IS NULL AND status IN ('terbit', 'terjadwal') ORDER BY published_at DESC LIMIT 50").all();
    sendPlatformEnvelope(req, res, { announcements: rows }, { tenant: ctx.tenantSlug });
  });

  app.post('/api/v1/platform/satu/pengumuman', authenticatePlatformGateway('satu:announcements:write'), (req, res) => {
    const ctx = (req as PlatformGatewayReq).platformContext!;
    const db = getDb();
    const b = req.body ?? {};
    const title = String(b.title || '').trim();
    if (title.length < 4) {
      res.status(422).json({ success: false, error: { code: 'INVALID_TITLE', message: 'Judul pengumuman minimal 4 karakter.' } });
      return;
    }
    const id = `ann-api-${crypto.randomUUID().slice(0, 10)}`;
    const slug = `${title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60)}-${id.slice(-4)}`;
    const now = new Date().toISOString();
    const status = b.publishNow === true ? 'terbit' : 'draf';
    db.prepare(
      `INSERT INTO announcements (id, title, slug, body, scope, category, status, published_at, author_name, updated_at)
       VALUES (?, ?, ?, ?, 'nasional', ?, ?, ?, ?, ?)`
    ).run(id, title, slug, String(b.content || b.body || b.summary || ''), String(b.category || 'Umum'), status, now, `API: ${ctx.tenantSlug}`, now);
    sendPlatformEnvelope(req, res, { id, slug, status, title }, { tenant: ctx.tenantSlug }, 201);
  });

  app.get('/api/v1/platform/satu/persuratan', authenticatePlatformGateway('satu:correspondence:read'), (req, res) => {
    const ctx = (req as PlatformGatewayReq).platformContext!;
    const db = getDb();
    const rows = db.prepare('SELECT id, reference_number, direction, letter_type, subject, status, letter_date FROM correspondence WHERE soft_deleted_at IS NULL ORDER BY created_at DESC LIMIT 50').all();
    sendPlatformEnvelope(req, res, { correspondence: sanitizePublicRecord(rows) }, { tenant: ctx.tenantSlug });
  });

  app.get('/api/v1/platform/satu/dokumen', authenticatePlatformGateway('satu:documents:read'), (req, res) => {
    const ctx = (req as PlatformGatewayReq).platformContext!;
    const db = getDb();
    const rows = db.prepare("SELECT id, verification_id, document_number, document_kind, title, status, issued_date FROM official_documents WHERE deleted_at IS NULL AND status = 'diterbitkan' ORDER BY issued_at DESC LIMIT 80").all();
    sendPlatformEnvelope(req, res, { documents: rows }, { tenant: ctx.tenantSlug });
  });

  app.get('/api/v1/platform/satu/kalender', authenticatePlatformGateway('satu:calendar:read'), (req, res) => {
    const ctx = (req as PlatformGatewayReq).platformContext!;
    const db = getDb();
    const events = db.prepare('SELECT id, title, start_at, end_at, location, province_code, category FROM calendar_events ORDER BY start_at DESC LIMIT 60').all();
    sendPlatformEnvelope(req, res, { events }, { tenant: ctx.tenantSlug });
  });

  app.get('/api/v1/platform/satu/aktivitas', authenticatePlatformGateway('satu:activities:read'), (req, res) => {
    const ctx = (req as PlatformGatewayReq).platformContext!;
    const db = getDb();
    const programs = db.prepare('SELECT id, slug, name, status, bidang, period_label FROM flagship_programs WHERE soft_deleted_at IS NULL AND is_archived = 0 ORDER BY updated_at DESC LIMIT 50').all();
    sendPlatformEnvelope(req, res, { programs }, { tenant: ctx.tenantSlug });
  });

  app.get('/api/v1/platform/satu/audit-log', authenticatePlatformGateway('satu:audit:read'), (req, res) => {
    const ctx = (req as PlatformGatewayReq).platformContext!;
    const db = getDb();
    const logs = db.prepare('SELECT id, actor_user_id, actor_name, action, detail, created_at FROM api_audit_logs WHERE integration_id = ? ORDER BY created_at DESC LIMIT 80').all(ctx.integrationId);
    sendPlatformEnvelope(req, res, { logs }, { tenant: ctx.tenantSlug });
  });
}
