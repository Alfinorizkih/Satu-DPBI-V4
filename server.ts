import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import cookieParser from 'cookie-parser';
import { createServer as createViteServer } from 'vite';
import { getDb, IS_DEMO_MODE } from './server/db';
import { ensureSeeded } from './server/seed';
import { registerCoreRoutes } from './server/routes';
import { registerModuleRoutes } from './server/routes_modules';
import { registerWorkflowAndEmailRoutes } from './server/routes_workflow_email';
import { registerProgramAndCorrespondenceRoutes } from './server/routes_programs_correspondence';
import { registerAddendumRoutes } from './server/routes_addendum';
import { getMaintenanceSnapshot, isActiveSuperAdminRequest, readAppVersion, recordApiMetric, recordSystemError, requireNotInMaintenance, requireSafeOrigin } from './server/security';

async function startServer() {
  const app = express();
  const PORT = Number(process.env.PORT || 3000);

  // Initialize database & deterministic seeding
  const db = getDb();
  ensureSeeded(db);

  // Configurable CORS for split frontend (Vercel) + backend API hosting
  const allowedOrigins = (process.env.CORS_ALLOWED_ORIGINS || '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);
  app.use('/api', (req, res, next) => {
    const origin = req.headers.origin;
    if (origin && allowedOrigins.includes(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PATCH,PUT,DELETE,OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Requested-With, Authorization, X-Idempotency-Key');
      if (req.method === 'OPTIONS') {
        res.status(204).end();
        return;
      }
    }
    next();
  });

  // Lightweight non-PII API request latency & error counter
  app.use('/api', (req, res, next) => {
    const start = performance.now();
    res.on('finish', () => {
      recordApiMetric(req.method, req.path || '/', res.statusCode, performance.now() - start);
    });
    next();
  });

  // Security headers
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('X-XSS-Protection', '0');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(self)');
    if (process.env.NODE_ENV === 'production') {
      res.setHeader(
        'Content-Security-Policy',
        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; frame-ancestors 'self';"
      );
      if (req.secure || req.headers['x-forwarded-proto'] === 'https') {
        res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
      }
    }
    next();
  });

  app.use(express.json({ limit: '10mb' }));
  app.use(cookieParser());

  // Serve public uploaded static assets (like the official DPBI logo)
  app.use('/assets', express.static(path.resolve(process.cwd(), 'public', 'assets')));

  // Lightweight health check for deployment monitoring (Vercel/ArenHost/Uptime)
  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      service: 'SATU DPBI',
      version: readAppVersion(),
      mode: IS_DEMO_MODE ? 'DEMO_SIMULASI' : 'PRODUKSI',
      timestamp: new Date().toISOString(),
    });
  });

  app.get('/api/system/version', (req, res) => {
    const maint = getMaintenanceSnapshot(db);
    const superActive = isActiveSuperAdminRequest(req, db);
    res.json({
      version: readAppVersion(),
      service: 'SATU DPBI',
      mode: IS_DEMO_MODE ? 'DEMO_SIMULASI' : 'PRODUKSI',
      isDemoMode: IS_DEMO_MODE,
      maintenanceMode: maint.maintenanceMode,
      ...(superActive ? maint : {}),
    });
  });

  app.get('/robots.txt', (req, res) => {
    const baseUrl = (process.env.APP_URL || `${req.protocol}://${req.get('host') || 'satu.dpbi.or.id'}`).replace(/\/$/, '');
    res.type('text/plain').send(
      [
        'User-agent: *',
        'Allow: /',
        'Allow: /tentang',
        'Allow: /wilayah',
        'Allow: /program',
        'Allow: /bantuan',
        'Allow: /privasi',
        'Allow: /ketentuan',
        'Disallow: /api/',
        'Disallow: /dashboard',
        'Disallow: /beranda',
        'Disallow: /sistem',
        'Disallow: /pengaturan',
        `Sitemap: ${baseUrl}/sitemap.xml`,
      ].join('\n')
    );
  });

  app.get('/sitemap.xml', (req, res) => {
    const baseUrl = (process.env.APP_URL || `${req.protocol}://${req.get('host') || 'satu.dpbi.or.id'}`).replace(/\/$/, '');
    const staticPaths = ['/', '/tentang', '/wilayah', '/program', '/bantuan', '/privasi', '/ketentuan'];
    let programPaths: string[] = [];
    try {
      const progs = db.prepare("SELECT slug FROM flagship_programs WHERE status != 'arsip'").all() as { slug: string }[];
      programPaths = progs.map((p) => `/program/${encodeURIComponent(p.slug)}`);
    } catch {
      programPaths = [];
    }
    const allPaths = [...staticPaths, ...programPaths];
    const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${allPaths
      .map((p) => `  <url><loc>${baseUrl}${p}</loc><changefreq>weekly</changefreq></url>`)
      .join('\n')}\n</urlset>`;
    res.type('application/xml').send(xml);
  });

  // CSRF / Origin validation & Maintenance Mode write-lock for API requests
  app.use('/api', requireSafeOrigin);
  app.use('/api', requireNotInMaintenance);

  // Register API Routes
  registerCoreRoutes(app);
  registerModuleRoutes(app);
  registerWorkflowAndEmailRoutes(app);
  registerProgramAndCorrespondenceRoutes(app);
  registerAddendumRoutes(app);

  // API 404 handler (prevent falling through to HTML for unknown /api/* calls)
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Endpoint API tidak ditemukan.', code: 404 });
  });

  // Safe global API error handler (never expose stack trace or DB details)
  app.use('/api', (err: unknown, req: express.Request, res: express.Response, _next: express.NextFunction) => {
    const refId = recordSystemError(db, 500, req.originalUrl, err);
    res.status(500).json({
      error: 'Terjadi kesalahan internal pada layanan. Hubungi pengelola dengan menyertakan kode referensi.',
      code: 500,
      referenceId: refId,
    });
  });

  const resolveHtmlHttpStatus = (req: express.Request): number => {
    try {
      const snap = getMaintenanceSnapshot(db);
      if (!snap.maintenanceMode) return 200;
      const cleanPath = (req.path || '/').replace(/\/+$/, '') || '/';
      if (cleanPath === '/admin-access' || cleanPath === '/superadmin-access') return 200;
      if (isActiveSuperAdminRequest(req, db)) return 200;
      return 404;
    } catch {
      return 200;
    }
  };

  // Frontend middleware (Vite in dev, static dist in production)
  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir, { index: false }));
    app.get('*', (req, res) => {
      const status = resolveHtmlHttpStatus(req);
      res.status(status).sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'custom',
    });
    app.use(vite.middlewares);
    app.get('*', async (req, res, next) => {
      try {
        const htmlPath = path.resolve(process.cwd(), 'index.html');
        let html = fs.readFileSync(htmlPath, 'utf8');
        html = await vite.transformIndexHtml(req.originalUrl, html);
        const status = resolveHtmlHttpStatus(req);
        res.status(status).set({ 'Content-Type': 'text/html' }).end(html);
      } catch (err) {
        next(err);
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(
      `[SATU DPBI] Server berjalan pada port ${PORT} | Mode: ${IS_DEMO_MODE ? 'DEMO_SIMULASI' : 'PRODUKSI'}`
    );
  });
}

startServer().catch((err) => {
  console.error('[SATU DPBI] Gagal memulai server:', err);
  process.exit(1);
});
