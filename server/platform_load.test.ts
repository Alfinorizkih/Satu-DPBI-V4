import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test, { after, before } from 'node:test';
import cookieParser from 'cookie-parser';
import express from 'express';

const TEMP_DATA_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'satu-dpbi-load-bench-'));
process.env.DEMO_MODE = 'true';
process.env.NODE_ENV = 'test';
process.env.SATU_DPBI_DATA_ROOT = TEMP_DATA_ROOT;

const { getDb, resetDbConnection } = await import('./db');
const { ensureSeeded } = await import('./seed');
const { registerCoreRoutes } = await import('./routes');
const { registerApiGatewayAndCenterRoutes } = await import('./routes_api_gateway');
const { registerPlatformCoreRoutes } = await import('./routes_platform_core');
const { registerPlatformServicesRoutes } = await import('./routes_platform_services');
const { registerSelectionPlatformRoutes } = await import('./routes_selection_platform');

let server: http.Server;
let baseUrl = '';

function pct(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor(sorted.length * p));
  return Number(sorted[idx].toFixed(2));
}

async function runConcurrentBurst(
  label: string,
  concurrency: number,
  makeRequest: (index: number) => Promise<Response>
): Promise<{
  label: string;
  count: number;
  elapsedMs: number;
  rps: number;
  ok2xx: number;
  rateLimited429: number;
  otherErrors: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
}> {
  const latencies: number[] = [];
  let ok2xx = 0;
  let rateLimited429 = 0;
  let otherErrors = 0;
  const startAll = performance.now();

  await Promise.all(
    Array.from({ length: concurrency }, async (_, i) => {
      const t0 = performance.now();
      try {
        const res = await makeRequest(i);
        await res.arrayBuffer();
        if (res.status >= 200 && res.status < 300) ok2xx += 1;
        else if (res.status === 429) rateLimited429 += 1;
        else otherErrors += 1;
      } catch {
        otherErrors += 1;
      } finally {
        latencies.push(performance.now() - t0);
      }
    })
  );

  const elapsedMs = Number((performance.now() - startAll).toFixed(2));
  latencies.sort((a, b) => a - b);
  const rps = Number(((concurrency / Math.max(1, elapsedMs)) * 1000).toFixed(1));
  const summary = {
    label,
    count: concurrency,
    elapsedMs,
    rps,
    ok2xx,
    rateLimited429,
    otherErrors,
    p50Ms: pct(latencies, 0.5),
    p95Ms: pct(latencies, 0.95),
    p99Ms: pct(latencies, 0.99),
  };
  console.log('[LOAD_BENCHMARK]', JSON.stringify(summary));
  return summary;
}

before(async () => {
  ensureSeeded(getDb());
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '5mb' }));
  app.use(cookieParser());
  registerCoreRoutes(app);
  registerApiGatewayAndCenterRoutes(app);
  registerPlatformCoreRoutes(app);
  registerPlatformServicesRoutes(app);
  registerSelectionPlatformRoutes(app);
  server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

after(async () => {
  if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
  resetDbConnection();
  fs.rmSync(TEMP_DATA_ROOT, { recursive: true, force: true });
});

test('Concurrent Load Benchmarks & Real HTTP 429 Rate Limit Enforcement', async () => {
  const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      email: 'superadmin@simulasi.dpbi.or.id',
      password: process.env.DEMO_SEED_PASSWORD || 'Simulasi2026!',
    }),
  });
  assert.equal(loginRes.status, 200);
  const loginJson = (await loginRes.json()) as Record<string, any>;
  const extractCookies = (h: Headers) => {
    const arr = typeof h.getSetCookie === 'function' ? h.getSetCookie() : h.get('set-cookie') ? [h.get('set-cookie')!] : [];
    return arr.map((c) => c.split(';')[0]).join('; ');
  };
  let cookie = extractCookies(loginRes.headers);
  if (loginJson?.requiresOtp) {
    const vRes = await fetch(`${baseUrl}/api/auth/verify-otp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ challengeId: loginJson.challengeId, otpCode: loginJson.sandboxOtpPreview }),
    });
    assert.equal(vRes.status, 200);
    cookie = extractCookies(vRes.headers);
  }
  assert.ok(cookie);

  // Setup an approved app, DBaaS table, and selection batch
  const appRes = await fetch(`${baseUrl}/api/admin/api/applications`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({
      name: 'Load Benchmark Client',
      slug: 'load-bench-client',
      approvalStatus: 'aktif',
      quotaDailyRequests: 50000,
    }),
  }).then((r) => r.json());
  const appId = String(appRes.application.id);

  await fetch(`${baseUrl}/api/admin/api/database/${appId}/tables`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({
      tableName: 'bench_items',
      displayName: 'Bench Items',
      columns: [
        { name: 'judul', type: 'text', required: true },
        { name: 'seq', type: 'number', required: true },
      ],
    }),
  });

  const highCapKeyRes = await fetch(`${baseUrl}/api/admin/api/keys`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({
      tenantId: appId,
      keyType: 'server_secret',
      scopes: ['database:read', 'database:write', 'satu:organization:read'],
      rateLimitPerMin: 2000,
    }),
  }).then((r) => r.json());
  const highCapKey = String(highCapKeyRes.secretOnce);

  // 1. 120 concurrent requests to /api/v1/public/selection-status
  const b1 = await runConcurrentBurst('GET /api/v1/public/selection-status (120 concurrent)', 120, () =>
    fetch(`${baseUrl}/api/v1/public/selection-status`)
  );
  assert.equal(b1.ok2xx, 120);
  assert.equal(b1.otherErrors, 0);

  // 2. 100 concurrent DBaaS parallel writes + reads under SQLite WAL (testing busy_timeout & transaction safety)
  const b2 = await runConcurrentBurst('Mixed DBaaS parallel POST+GET (100 concurrent)', 100, (idx) => {
    if (idx % 2 === 0) {
      return fetch(`${baseUrl}/api/v1/platform/data/bench_items`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${highCapKey}` },
        body: JSON.stringify({ data: { judul: `Item ${idx}`, seq: idx } }),
      });
    }
    return fetch(`${baseUrl}/api/v1/platform/data/bench_items?limit=10`, {
      headers: { authorization: `Bearer ${highCapKey}` },
    });
  });
  assert.equal(b2.ok2xx, 100, `Expected 100/100 success with WAL busy_timeout, got ${JSON.stringify(b2)}`);

  // 3. 100 concurrent requests to /api/v1/platform/satu/wilayah
  const b3 = await runConcurrentBurst('GET /api/v1/platform/satu/wilayah (100 concurrent)', 100, () =>
    fetch(`${baseUrl}/api/v1/platform/satu/wilayah`, {
      headers: { authorization: `Bearer ${highCapKey}` },
    })
  );
  assert.equal(b3.ok2xx, 100);

  // 4. Real HTTP 429 Retry-After enforcement using rateLimitPerMin = 15 with 30 requests
  const strictKeyRes = await fetch(`${baseUrl}/api/admin/api/keys`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({
      tenantId: appId,
      keyType: 'server_secret',
      scopes: ['satu:organization:read'],
      rateLimitPerMin: 15,
    }),
  }).then((r) => r.json());
  const strictKey = String(strictKeyRes.secretOnce);

  let retryAfterSeen = false;
  const b4 = await runConcurrentBurst('Rate-limit 429 enforcement (30 req on 15 rpm key)', 30, async () => {
    const res = await fetch(`${baseUrl}/api/v1/platform/satu/wilayah`, {
      headers: { authorization: `Bearer ${strictKey}` },
    });
    if (res.status === 429 && res.headers.get('retry-after')) {
      retryAfterSeen = true;
    }
    return res;
  });
  assert.ok(b4.ok2xx <= 15 && b4.rateLimited429 >= 15, `Expected <=15 200s and >=15 429s, got ${JSON.stringify(b4)}`);
  assert.ok(retryAfterSeen, 'Expected Retry-After header on 429 responses');
});
