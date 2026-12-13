import 'dotenv/config';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import cookieParser from 'cookie-parser';
import { createServer as createViteServer, type ViteDevServer } from 'vite';
import { getDb, IS_DEMO_MODE, PRIVATE_STORAGE_DIR, resetDbConnection } from './server/db';
import { ensureOfficialDemoPdfFiles, ensureSeeded } from './server/seed';
import { startEmailScheduler, stopEmailScheduler } from './server/email';
import { registerCoreRoutes } from './server/routes';
import { registerModuleRoutes } from './server/routes_modules';
import { registerWorkflowAndEmailRoutes } from './server/routes_workflow_email';
import { registerProgramAndCorrespondenceRoutes } from './server/routes_programs_correspondence';
import { registerAddendumRoutes } from './server/routes_addendum';
import { registerDocVerifyRoutes } from './server/routes_doc_verify';
import { registerV47Routes } from './server/routes_v47';
import { computeRetryAfterSeconds, getMaintenanceSnapshot, isActiveSuperAdminRequest, readAppVersion, recordApiMetric, recordSystemError, requireNotInMaintenance, requireSafeOrigin } from './server/security';
import { LEGACY_VERIFY_HOST, OFFICIAL_VERIFY_BASE_URL } from './src/lib/documentVerify';

async function startServer() {
  const app = express();
  const readCliArg = (flag: string): string | undefined => {
    const exactIdx = process.argv.indexOf(flag);
    if (exactIdx !== -1 && process.argv[exactIdx + 1] && !process.argv[exactIdx + 1].startsWith('--')) {
      return process.argv[exactIdx + 1];
    }
    const prefix = `${flag}=`;
    const eqArg = process.argv.find((a) => a.startsWith(prefix));
    return eqArg ? eqArg.slice(prefix.length) : undefined;
  };
  const cliPort = Number(readCliArg('--port'));
  const cliHost = readCliArg('--host')?.trim();
  const envPort =
    process.env.PORT && process.env.PORT !== process.env.NGINX_PORT
      ? Number(process.env.PORT)
      : Number(process.env.DEFAULT_APP_PORT || 3000);
  const PORT = Number.isFinite(cliPort) && cliPort > 0 ? cliPort : envPort || 3000;
  const HOST = cliHost || process.env.HOST || '0.0.0.0';

  // Initialize database & fast synchronous seeding (heavy demo PDF stamping runs post-listen)
  const db = getDb();
  ensureSeeded(db);
  if (process.env.NODE_ENV !== 'test') {
    startEmailScheduler(db, 30_000);
  }

  // Legacy verification subdomain redirect (verify.dutapelajarberbudaya.web.id -> satu.dutapelajarberbudaya.web.id/verify)
  app.use((req, res, next) => {
    const reqHost = String(req.headers['x-forwarded-host'] || req.hostname || '')
      .split(':')[0]
      .trim()
      .toLowerCase();
    if (reqHost === LEGACY_VERIFY_HOST) {
      const suffix = !req.originalUrl || req.originalUrl === '/' ? '' : req.originalUrl;
      res.redirect(301, `${OFFICIAL_VERIFY_BASE_URL}${suffix.startsWith('/') ? suffix : `/${suffix}`}`);
      return;
    }
    next();
  });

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
    res.setHeader('Permissions-Policy', 'camera=(self), microphone=(), geolocation=(self)');
    if (process.env.NODE_ENV === 'production') {
      res.setHeader(
        'Content-Security-Policy',
        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; img-src 'self' data: blob:; font-src 'self' data: https://fonts.gstatic.com; connect-src 'self'; frame-ancestors 'self';"
      );
      if (req.secure || req.headers['x-forwarded-proto'] === 'https') {
        res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
      }
    }
    next();
  });

  app.use(express.json({ limit: '10mb' }));
  app.use(cookieParser());

  // Serve public uploaded static assets (cache optimized WebP assets safely)
  app.use(
    '/assets/optimized',
    express.static(path.resolve(process.cwd(), 'public', 'assets', 'optimized'), {
      maxAge: '7d',
      immutable: false,
    })
  );
  app.use('/assets', express.static(path.resolve(process.cwd(), 'public', 'assets'), { maxAge: '1h' }));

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

  app.get('/api/ready', (_req, res) => {
    try {
      db.prepare('SELECT 1').get();
      fs.accessSync(PRIVATE_STORAGE_DIR, fs.constants.W_OK);
      res.json({
        ok: true,
        database: 'siap',
        storage: 'siap',
        version: readAppVersion(),
        uptimeSeconds: Math.round(process.uptime()),
        timestamp: new Date().toISOString(),
      });
    } catch {
      res.status(503).json({
        ok: false,
        database: 'tidak_siap',
        version: readAppVersion(),
        timestamp: new Date().toISOString(),
      });
    }
  });

  app.get('/api/system/version', (req, res) => {
    const maint = getMaintenanceSnapshot(db);
    const superActive = isActiveSuperAdminRequest(req, db);
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      version: readAppVersion(),
      service: 'SATU DPBI',
      mode: IS_DEMO_MODE ? 'DEMO_SIMULASI' : 'PRODUKSI',
      isDemoMode: IS_DEMO_MODE,
      maintenanceMode: maint.maintenanceActiveNow,
      maintenanceTitle: maint.maintenanceTitle,
      maintenanceMessage: maint.maintenanceMessage,
      maintenanceDescription: maint.maintenanceDescription,
      maintenanceEta: maint.maintenanceEta,
      maintenanceContact: maint.maintenanceContact,
      maintenancePhone: maint.maintenancePhone,
      maintenanceInfoUrl: maint.maintenanceInfoUrl,
      maintenanceLogoUrl: maint.maintenanceLogoUrl,
      maintenanceIllustration: maint.maintenanceIllustration,
      maintenanceTheme: maint.maintenanceTheme,
      maintenanceScopeMode: maint.maintenanceScopeMode,
      maintenanceBlockedTargets: maint.maintenanceBlockedTargets,
      maintenanceBlockPublic: maint.maintenanceBlockPublic,
      ...(superActive ? maint : {}),
    });
  });

  app.get('/robots.txt', (req, res) => {
    const baseUrl = (process.env.APP_URL || `${req.protocol}://${req.get('host') || 'satu.dutapelajarberbudaya.web.id'}`).replace(/\/$/, '');
    res.type('text/plain').send(
      [
        'User-agent: *',
        'Allow: /',
        'Allow: /tentang',
        'Allow: /wilayah',
        'Allow: /program',
        'Allow: /pengumuman',
        'Allow: /berita',
        'Allow: /galeri',
        'Allow: /formulir',
        'Allow: /mitra',
        'Allow: /portofolio',
        'Allow: /verify',
        'Allow: /bantuan',
        'Allow: /privasi',
        'Allow: /ketentuan',
        'Allow: /llms.txt',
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
    const baseUrl = (process.env.APP_URL || `${req.protocol}://${req.get('host') || 'satu.dutapelajarberbudaya.web.id'}`).replace(/\/$/, '');
    const staticPaths = ['/', '/tentang', '/wilayah', '/program', '/berita', '/galeri', '/formulir', '/mitra', '/portofolio', '/verify', '/bantuan', '/privasi', '/ketentuan'];
    let programPaths: string[] = [];
    let announcementPaths: string[] = [];
    try {
      const progs = db.prepare("SELECT slug FROM flagship_programs WHERE status != 'arsip'").all() as { slug: string }[];
      programPaths = progs.map((p) => `/program/${encodeURIComponent(p.slug)}`);
      const anns = db
        .prepare("SELECT slug FROM announcements WHERE is_public = 1 AND status = 'terbit' AND slug IS NOT NULL AND slug != '' ORDER BY published_at DESC LIMIT 100")
        .all() as { slug: string }[];
      announcementPaths = anns.map((a) => `/pengumuman/${encodeURIComponent(a.slug)}`);
    } catch {
      programPaths = [];
      announcementPaths = [];
    }
    const allPaths = [...staticPaths, ...programPaths, ...announcementPaths];
    const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${allPaths
      .map((p) => `  <url><loc>${baseUrl}${p}</loc><changefreq>weekly</changefreq></url>`)
      .join('\n')}\n</urlset>`;
    res.type('application/xml').send(xml);
  });

  app.get('/llms.txt', (req, res) => {
    const baseUrl = (process.env.APP_URL || `${req.protocol}://${req.get('host') || 'satu.dutapelajarberbudaya.web.id'}`).replace(/\/$/, '');
    let programLines: string[] = [];
    let announcementLines: string[] = [];
    try {
      const progs = db.prepare("SELECT name, slug, bidang FROM flagship_programs WHERE status != 'arsip' ORDER BY name ASC LIMIT 20").all() as { name: string; slug: string; bidang: string }[];
      programLines = progs.map((p) => `- [${p.name} (${p.bidang})](${baseUrl}/program/${encodeURIComponent(p.slug)})`);
      const anns = db
        .prepare("SELECT title, slug FROM announcements WHERE is_public = 1 AND status = 'terbit' AND slug IS NOT NULL AND slug != '' ORDER BY published_at DESC LIMIT 15")
        .all() as { title: string; slug: string }[];
      announcementLines = anns.map((a) => `- [${a.title}](${baseUrl}/pengumuman/${encodeURIComponent(a.slug)})`);
    } catch {
      programLines = [];
      announcementLines = [];
    }
    const md = [
      '# SATU DPBI',
      '',
      '> Sistem Administrasi Terpadu Duta Pelajar Berbudaya Indonesia (DPBI) — Portal informasi publik, verifikasi keaslian dokumen resmi digital (/verify), direktori program unggulan, dan koordinasi 38 provinsi di Indonesia.',
      '',
      '## Portal Publik',
      `- [Beranda Portal SATU DPBI](${baseUrl}/)`,
      `- [Profil & Tentang DPBI](${baseUrl}/tentang)`,
      `- [Direktori 38 Provinsi](${baseUrl}/wilayah)`,
      `- [Program Unggulan Nasional](${baseUrl}/program)`,
      `- [Verifikasi Dokumen Resmi & Sertifikat](${baseUrl}/verify)`,
      `- [Pusat Bantuan & FAQ](${baseUrl}/bantuan)`,
      `- [Kebijakan Privasi Data Pelajar](${baseUrl}/privasi)`,
      `- [Ketentuan Tata Kelola](${baseUrl}/ketentuan)`,
      ...(announcementLines.length > 0 ? ['', '## Pengumuman Resmi Publik', ...announcementLines] : []),
      ...(programLines.length > 0 ? ['', '## Program Unggulan Terdaftar', ...programLines] : []),
      '',
      '## Catatan Akses',
      '- Hanya rute publik di atas yang terbuka untuk pembacaan umum dan pengindeksan.',
      '- Rute internal (/dashboard, /personalia, /kendala, /pusat-dokumen, /pengaturan) dan berkas privat dilindungi otentikasi dan RBAC.',
    ].join('\n');
    res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.send(md);
  });

  app.get('/.well-known/ard.json', (req, res) => {
    const baseUrl = (process.env.APP_URL || `${req.protocol}://${req.get('host') || 'satu.dutapelajarberbudaya.web.id'}`).replace(/\/$/, '');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      schema: 'ard-v1',
      name: 'SATU DPBI',
      version: readAppVersion(),
      description: 'Sistem Administrasi Terpadu Duta Pelajar Berbudaya Indonesia',
      baseUrl,
      llmsTxt: `${baseUrl}/llms.txt`,
      sitemap: `${baseUrl}/sitemap.xml`,
      publicEndpoints: {
        overview: `${baseUrl}/api/public/overview`,
        announcements: `${baseUrl}/api/public/announcements`,
        verifyDocument: `${baseUrl}/api/public/verify`,
        health: `${baseUrl}/api/health`,
      },
      publicRoutes: ['/', '/tentang', '/wilayah', '/program', '/pengumuman/:slug', '/berita', '/galeri', '/formulir', '/mitra', '/portofolio', '/verify', '/bantuan', '/privasi', '/ketentuan'],
      authenticationRequired: ['/beranda', '/dashboard', '/personalia', '/kendala', '/pusat-dokumen', '/pengaturan', '/sistem'],
    });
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
  registerDocVerifyRoutes(app);
  registerV47Routes(app);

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
      if (!snap.maintenanceActiveNow) return 200;
      const cleanPath = (req.path || '/').replace(/\/+$/, '') || '/';
      if (cleanPath === '/admin-access' || cleanPath === '/superadmin-access' || cleanPath === '/pemeliharaan') {
        return 200;
      }
      if (isActiveSuperAdminRequest(req, db)) return 200;
      const isPublicRoute = ['/', '/tentang', '/wilayah', '/program', '/pengumuman', '/berita', '/galeri', '/formulir', '/mitra', '/portofolio', '/verify', '/v', '/bantuan', '/privasi', '/ketentuan'].some(
        (p) => cleanPath === p || (p !== '/' && cleanPath.startsWith(`${p}/`))
      );
      if (snap.maintenanceScopeMode === 'public_only') {
        return isPublicRoute ? 503 : 200;
      }
      if (snap.maintenanceScopeMode === 'specific_pages' || snap.maintenanceScopeMode === 'specific_modules') {
        const hit = snap.maintenanceBlockedTargets.some((t) => {
          const norm = t.trim().toLowerCase();
          return norm && (cleanPath.toLowerCase() === norm || cleanPath.toLowerCase().startsWith(`${norm}/`));
        });
        return hit ? 503 : 200;
      }
      if (!snap.maintenanceBlockPublic && isPublicRoute) {
        return 200;
      }
      return 503;
    } catch {
      return 200;
    }
  };

  const httpServer = http.createServer(app);
  let viteServer: ViteDevServer | null = null;
  let viteReadyPromise: Promise<ViteDevServer> | null = null;

  // Frontend middleware (Vite in dev initialized concurrently so TCP port binds fast, static dist in production)
  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir, { index: false }));
    app.get('*', (req, res) => {
      const status = resolveHtmlHttpStatus(req);
      if (status === 503) {
        const snap = getMaintenanceSnapshot(db);
        const retryAfterSec = computeRetryAfterSeconds(snap.maintenanceEta);
        if (retryAfterSec !== null) {
          res.setHeader('Retry-After', String(retryAfterSec));
        }
      }
      res.status(status).sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const hmrDisabled = process.env.DISABLE_HMR === 'true';
    viteReadyPromise = createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
        ws: hmrDisabled ? false : { server: httpServer },
        hmr: !hmrDisabled,
        watch: hmrDisabled
          ? null
          : {
              ignored: ['**/data/**', '**/storage/**', '**/.playwright-cli/**', '**/dist/**'],
            },
      },
      appType: 'custom',
    })
      .then((instance) => {
        viteServer = instance;
        return instance;
      })
      .catch((err) => {
        console.error('[SATU DPBI] Gagal menginisialisasi Vite dev middleware:', err);
        throw err;
      });

    app.use(async (req, res, next) => {
      if (req.path === '/api' || req.path.startsWith('/api/')) {
        next();
        return;
      }
      try {
        const v = viteServer || (await viteReadyPromise!);
        v.middlewares(req, res, next);
      } catch (err) {
        next(err);
      }
    });

    app.get('*', async (req, res, next) => {
      try {
        const v = viteServer || (await viteReadyPromise!);
        const htmlPath = path.resolve(process.cwd(), 'index.html');
        let html = fs.readFileSync(htmlPath, 'utf8');
        html = await v.transformIndexHtml(req.originalUrl, html);
        const status = resolveHtmlHttpStatus(req);
        if (status === 503) {
          const snap = getMaintenanceSnapshot(db);
          const retryAfterSec = computeRetryAfterSeconds(snap.maintenanceEta);
          if (retryAfterSec !== null) {
            res.setHeader('Retry-After', String(retryAfterSec));
          }
        }
        res.status(status).set({ 'Content-Type': 'text/html' }).end(html);
      } catch (err) {
        next(err);
      }
    });
  }

  let listenAttempts = 0;
  httpServer.on('error', (err: NodeJS.ErrnoException) => {
    if (err.code === 'EADDRINUSE' && listenAttempts < 4) {
      listenAttempts += 1;
      console.warn(`[SATU DPBI] Port ${PORT} masih dipakai, mencoba ulang (${listenAttempts}/4)...`);
      setTimeout(() => {
        httpServer.listen(PORT, HOST);
      }, 400);
      return;
    }
    console.error('[SATU DPBI] Kesalahan HTTP server:', err);
    process.exit(1);
  });

  const server = httpServer.listen(PORT, HOST, () => {
    console.log(
      `[SATU DPBI] Server berjalan pada port ${PORT} (${HOST}) | Mode: ${IS_DEMO_MODE ? 'DEMO_SIMULASI' : 'PRODUKSI'}`
    );
    void ensureOfficialDemoPdfFiles(db).catch((err) => {
      console.error('[SATU DPBI] Peringatan sinkronisasi PDF demo:', err);
    });
  });

  let shuttingDown = false;
  const gracefulShutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    stopEmailScheduler();
    const forceExit = setTimeout(() => {
      resetDbConnection();
      process.exit(0);
    }, 1000);
    forceExit.unref?.();
    try {
      if (viteServer) {
        await viteServer.close();
      }
    } catch {
      // ignore vite close errors on shutdown
    }
    server.closeAllConnections?.();
    server.close(() => {
      clearTimeout(forceExit);
      resetDbConnection();
      process.exit(0);
    });
  };
  process.once('SIGINT', () => {
    void gracefulShutdown();
  });
  process.once('SIGTERM', () => {
    void gracefulShutdown();
  });
}

startServer().catch((err) => {
  console.error('[SATU DPBI] Gagal memulai server:', err);
  process.exit(1);
});
