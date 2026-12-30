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
import { registerWorkflowAdminRoutes } from './server/routes_workflow_admin';
import { registerAddendum2EditorialRoutes } from './server/routes_addendum2_editorial';
import { registerAddendum2FormsGalleryRoutes } from './server/routes_addendum2_forms_gallery';
import { registerPartnerPortalRoutes } from './server/routes_partner_portal';
import { registerV47Routes } from './server/routes_v47';
import { registerSchedulerRoutes, startCentralScheduler, stopCentralScheduler } from './server/scheduler';
import { registerPdfToolsRoutes } from './server/routes_pdf_tools';
import { registerChatRoutes } from './server/routes_chat';
import { registerTrashAndDraftRoutes } from './server/routes_trash_drafts';
import { registerV411Routes } from './server/routes_v411';
import { registerOrgBoardAndPartnersRoutes } from './server/routes_org_board';
import { registerApiGatewayAndCenterRoutes } from './server/routes_api_gateway';
import { registerPlatformCoreRoutes } from './server/routes_platform_core';
import { registerPlatformServicesRoutes } from './server/routes_platform_services';
import { registerSelectionPlatformRoutes } from './server/routes_selection_platform';
import { registerPlatformReliabilityRoutes } from './server/routes_platform_reliability';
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
    startCentralScheduler(db, 60_000);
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
    if (req.path.startsWith('/v1/')) {
      next();
      return;
    }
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
    res.setHeader('Permissions-Policy', 'camera=(self), microphone=(self), geolocation=(self)');
    if (process.env.NODE_ENV === 'production') {
      res.setHeader(
        'Content-Security-Policy',
        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; img-src 'self' data: blob:; media-src 'self' blob:; font-src 'self' data: https://fonts.gstatic.com; connect-src 'self'; frame-ancestors 'self';"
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

  const xmlEsc = (val: unknown): string =>
    String(val ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&apos;');

  const htmlEsc = (val: unknown): string =>
    String(val ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');

  const resolveBaseUrl = (req: express.Request): string =>
    (process.env.APP_URL || `${req.protocol}://${req.get('host') || 'satu.dutapelajarberbudaya.web.id'}`).replace(/\/$/, '');

  app.get('/robots.txt', (req, res) => {
    const baseUrl = resolveBaseUrl(req);
    res.type('text/plain').send(
      [
        'User-agent: *',
        'Allow: /',
        'Allow: /tentang',
        'Allow: /direktori',
        'Allow: /wilayah',
        'Allow: /program',
        'Allow: /pengumuman',
        'Allow: /berita',
        'Allow: /artikel',
        'Allow: /opini',
        'Allow: /opini',
        'Allow: /penulis',
        'Allow: /galeri',
        'Allow: /formulir',
        'Allow: /mitra',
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
        'Disallow: /pengurus-wilayah',
        'Disallow: /persetujuan',
        'Disallow: /studio-konten',
        'Disallow: /kalendar-editorial',
        'Disallow: /pustaka-media',
        'Disallow: /analitik-konten',
        'Disallow: /formulir-builder',
        'Disallow: /galeri-admin',
        'Disallow: /mitra-kelola',
        'Disallow: /mitra/dashboard',
        'Disallow: /personalia',
        'Disallow: /profil',
        'Disallow: /obrolan',
        'Disallow: /otomatisasi',
        'Disallow: /sampah',
        `Sitemap: ${baseUrl}/sitemap.xml`,
        `Sitemap: ${baseUrl}/sitemap-news.xml`,
      ].join('\n')
    );
  });

  app.get('/sitemap.xml', (req, res) => {
    const baseUrl = resolveBaseUrl(req);
    const staticPaths = ['/', '/tentang', '/direktori', '/wilayah', '/program', '/berita', '/artikel', '/opini', '/galeri', '/formulir', '/mitra', '/pustaka-dokumen', '/pustaka-sop', '/verify', '/bantuan', '/privasi', '/ketentuan'];
    const entries: { loc: string; lastmod?: string; changefreq: string; priority: string }[] = staticPaths.map((p) => ({
      loc: `${baseUrl}${p}`,
      changefreq: p === '/' || p === '/berita' || p === '/artikel' || p === '/opini' || p === '/pustaka-dokumen' ? 'daily' : 'weekly',
      priority: p === '/' ? '1.0' : '0.8',
    }));
    const nowIso = new Date().toISOString();
    try {
      const progs = db.prepare("SELECT slug FROM flagship_programs WHERE status != 'arsip'").all() as { slug: string }[];
      for (const p of progs) {
        entries.push({ loc: `${baseUrl}/program/${encodeURIComponent(p.slug)}`, changefreq: 'weekly', priority: '0.7' });
      }
      const anns = db
        .prepare("SELECT slug, updated_at, published_at FROM announcements WHERE is_public = 1 AND status = 'terbit' AND (expires_at IS NULL OR expires_at > ?) AND slug IS NOT NULL AND slug != '' ORDER BY published_at DESC LIMIT 120")
        .all(nowIso) as { slug: string; updated_at?: string; published_at?: string }[];
      for (const a of anns) {
        entries.push({ loc: `${baseUrl}/pengumuman/${encodeURIComponent(a.slug)}`, lastmod: a.updated_at || a.published_at, changefreq: 'weekly', priority: '0.7' });
      }
      const posts = db
        .prepare("SELECT slug, COALESCE(content_type, 'berita') AS content_type, updated_at, published_at FROM blog_posts WHERE soft_deleted_at IS NULL AND status IN ('diterbitkan', 'dikoreksi') AND slug IS NOT NULL AND slug != '' ORDER BY published_at DESC LIMIT 500")
        .all() as { slug: string; content_type: string; updated_at?: string; published_at?: string }[];
      for (const b of posts) {
        const prefix = b.content_type === 'opini' ? '/opini' : b.content_type === 'artikel' ? '/artikel' : '/berita';
        entries.push({ loc: `${baseUrl}${prefix}/${encodeURIComponent(b.slug)}`, lastmod: b.updated_at || b.published_at, changefreq: 'daily', priority: b.content_type === 'berita' ? '0.9' : '0.85' });
      }
      const cats = db
        .prepare("SELECT content_type, slug, updated_at FROM editorial_categories WHERE status = 'aktif' ORDER BY sort_order ASC, name ASC LIMIT 100")
        .all() as { content_type: string; slug: string; updated_at?: string }[];
      for (const c of cats) {
        const prefix = c.content_type === 'opini' ? '/opini/kategori' : c.content_type === 'artikel' ? '/artikel/kategori' : '/berita/kategori';
        entries.push({ loc: `${baseUrl}${prefix}/${encodeURIComponent(c.slug)}`, lastmod: c.updated_at, changefreq: 'weekly', priority: '0.65' });
      }
      const pubOfficialDocs = db
        .prepare(
          `SELECT slug, document_kind, COALESCE(issued_at, updated_at) AS lastmod
           FROM official_documents
           WHERE deleted_at IS NULL AND status = 'diterbitkan'
             AND (COALESCE(is_public_portal, 0) = 1 OR COALESCE(classification, 'internal') = 'publik')
             AND slug IS NOT NULL AND slug != '' LIMIT 200`
        )
        .all() as { slug: string; document_kind: string; lastmod?: string }[];
      for (const od of pubOfficialDocs) {
        const prefix = od.document_kind === 'sop' ? '/sop' : '/dokumen';
        entries.push({ loc: `${baseUrl}${prefix}/${encodeURIComponent(od.slug)}`, lastmod: od.lastmod, changefreq: 'weekly', priority: '0.7' });
      }
      const pubLegacyDocs = db
        .prepare(
          `SELECT slug, category, created_at AS lastmod
           FROM documents
           WHERE soft_deleted_at IS NULL AND (access_level = 'publik' OR COALESCE(is_public_portal, 0) = 1)
             AND slug IS NOT NULL AND slug != '' LIMIT 200`
        )
        .all() as { slug: string; category: string; lastmod?: string }[];
      for (const ld of pubLegacyDocs) {
        const prefix = String(ld.category || '').toLowerCase().includes('sop') ? '/sop' : '/dokumen';
        entries.push({ loc: `${baseUrl}${prefix}/${encodeURIComponent(ld.slug)}`, lastmod: ld.lastmod, changefreq: 'weekly', priority: '0.7' });
      }
      const forms = db
        .prepare("SELECT slug, updated_at FROM dynamic_forms WHERE is_public = 1 AND COALESCE(visibility_mode, 'publik') = 'publik' AND COALESCE(allow_search_index, 1) = 1 AND COALESCE(is_archived, 0) = 0 AND status = 'aktif' AND COALESCE(approval_status, 'disetujui') = 'disetujui' AND slug IS NOT NULL AND slug != '' ORDER BY updated_at DESC LIMIT 120")
        .all() as { slug: string; updated_at?: string }[];
      for (const f of forms) {
        const cleanSlug = f.slug.split('/').map((s) => encodeURIComponent(s)).join('/');
        entries.push({ loc: `${baseUrl}/formulir/${cleanSlug}`, lastmod: f.updated_at, changefreq: 'weekly', priority: '0.7' });
      }
      const provs = db.prepare('SELECT code FROM provinces ORDER BY code ASC').all() as { code: string }[];
      for (const prv of provs) {
        entries.push({ loc: `${baseUrl}/wilayah/${encodeURIComponent(prv.code)}`, changefreq: 'monthly', priority: '0.6' });
      }
    } catch {
      // ignore fallback DB errors
    }
    const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries
      .map(
        (e) =>
          `  <url><loc>${xmlEsc(e.loc)}</loc>${e.lastmod ? `<lastmod>${xmlEsc(e.lastmod.slice(0, 10))}</lastmod>` : ''}<changefreq>${e.changefreq}</changefreq><priority>${e.priority}</priority></url>`
      )
      .join('\n')}\n</urlset>`;
    res.type('application/xml').send(xml);
  });

  app.get('/sitemap-news.xml', (req, res) => {
    const baseUrl = resolveBaseUrl(req);
    let posts: Record<string, unknown>[] = [];
    try {
      posts = db
        .prepare(
          `SELECT slug, title, category, focus_keyword, tags_json, published_at, created_at
           FROM blog_posts
           WHERE soft_deleted_at IS NULL AND status IN ('diterbitkan', 'dikoreksi') AND COALESCE(content_type, 'berita') = 'berita'
           ORDER BY published_at DESC, created_at DESC LIMIT 200`
        )
        .all() as Record<string, unknown>[];
    } catch {
      posts = [];
    }
    const itemsXml = posts
      .map((p) => {
        let tags: string[] = [];
        try {
          tags = JSON.parse(String(p.tags_json || '[]')) as string[];
        } catch {
          tags = [];
        }
        const kw = [String(p.focus_keyword || '').trim(), ...tags].filter(Boolean).join(', ');
        const pubDate = String(p.published_at || p.created_at || new Date().toISOString());
        return [
          '  <url>',
          `    <loc>${xmlEsc(`${baseUrl}/berita/${encodeURIComponent(String(p.slug))}`)}</loc>`,
          '    <news:news>',
          '      <news:publication>',
          '        <news:name>SATU DPBI News</news:name>',
          '        <news:language>id</news:language>',
          '      </news:publication>',
          `      <news:publication_date>${xmlEsc(pubDate)}</news:publication_date>`,
          `      <news:title>${xmlEsc(String(p.title || ''))}</news:title>`,
          kw ? `      <news:keywords>${xmlEsc(kw)}</news:keywords>` : '',
          '    </news:news>',
          '  </url>',
        ]
          .filter(Boolean)
          .join('\n');
      })
      .join('\n');
    const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:news="http://www.google.com/schemas/sitemap-news/0.9">\n${itemsXml}\n</urlset>`;
    res.type('application/xml').send(xml);
  });

  const serveRssFeed = (req: express.Request, res: express.Response, mode: 'all' | 'berita' | 'artikel' | 'opini') => {
    const baseUrl = resolveBaseUrl(req);
    let posts: Record<string, unknown>[] = [];
    try {
      const whereClause =
        mode === 'berita'
          ? "WHERE soft_deleted_at IS NULL AND status IN ('diterbitkan', 'dikoreksi') AND COALESCE(content_type, 'berita') = 'berita'"
          : mode === 'artikel'
          ? "WHERE soft_deleted_at IS NULL AND status IN ('diterbitkan', 'dikoreksi') AND COALESCE(content_type, 'berita') = 'artikel'"
          : mode === 'opini'
          ? "WHERE soft_deleted_at IS NULL AND status IN ('diterbitkan', 'dikoreksi') AND COALESCE(content_type, 'berita') = 'opini'"
          : "WHERE soft_deleted_at IS NULL AND status IN ('diterbitkan', 'dikoreksi')";
      posts = db
        .prepare(
          `SELECT slug, COALESCE(content_type, 'berita') AS content_type, title, excerpt, category, author_name, published_at, created_at
           FROM blog_posts ${whereClause} ORDER BY published_at DESC, created_at DESC LIMIT 40`
        )
        .all() as Record<string, unknown>[];
    } catch {
      posts = [];
    }
    const items = posts
      .map((p) => {
        const cType = String(p.content_type || 'berita');
        const prefix = cType === 'opini' ? '/opini' : cType === 'artikel' ? '/artikel' : '/berita';
        const link = `${baseUrl}${prefix}/${encodeURIComponent(String(p.slug))}`;
        const pubDate = new Date(String(p.published_at || p.created_at || new Date().toISOString())).toUTCString();
        return [
          '    <item>',
          `      <title>${xmlEsc(String(p.title || ''))}</title>`,
          `      <link>${xmlEsc(link)}</link>`,
          `      <guid isPermaLink="true">${xmlEsc(link)}</guid>`,
          `      <description>${xmlEsc(String(p.excerpt || ''))}</description>`,
          `      <category>${xmlEsc(String(p.category || (prefix === '/opini' ? 'Opini' : prefix === '/artikel' ? 'Artikel' : 'Berita')))}</category>`,
          `      <pubDate>${xmlEsc(pubDate)}</pubDate>`,
          '    </item>',
        ].join('\n');
      })
      .join('\n');
    const channelTitle =
      mode === 'berita'
        ? 'Berita Resmi SATU DPBI'
        : mode === 'artikel'
        ? 'Artikel &amp; Kajian Resmi SATU DPBI'
        : mode === 'opini'
        ? 'Kolom Opini Publik SATU DPBI'
        : 'Berita, Artikel &amp; Opini SATU DPBI';
    const channelPath = mode === 'opini' ? '/opini' : mode === 'artikel' ? '/artikel' : '/berita';
    const channelDesc =
      mode === 'berita'
        ? 'Laporan faktual dan berita resmi kegiatan Duta Pelajar Berbudaya Indonesia di 38 provinsi.'
        : mode === 'opini'
        ? 'Kolom opini, gagasan, dan refleksi pelajar serta kontributor Duta Pelajar Berbudaya Indonesia.'
        : mode === 'artikel'
        ? 'Artikel mendalam, esai kebudayaan, dan analisis Duta Pelajar Berbudaya Indonesia.'
        : 'Kabar resmi, artikel budaya, opini, dan dokumentasi kegiatan Duta Pelajar Berbudaya Indonesia di 38 provinsi.';
    const rss = `<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0">\n  <channel>\n    <title>${channelTitle}</title>\n    <link>${xmlEsc(baseUrl)}${channelPath}</link>\n    <description>${channelDesc}</description>\n    <language>id-id</language>\n${items}\n  </channel>\n</rss>`;
    res.type('application/rss+xml').send(rss);
  };

  app.get('/rss.xml', (req, res) => serveRssFeed(req, res, 'all'));
  app.get('/rss-berita.xml', (req, res) => serveRssFeed(req, res, 'berita'));
  app.get('/rss-artikel.xml', (req, res) => serveRssFeed(req, res, 'artikel'));
  app.get('/rss-opini.xml', (req, res) => serveRssFeed(req, res, 'opini'));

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
      `- [Pustaka Dokumen Resmi Publik](${baseUrl}/pustaka-dokumen)`,
      `- [Pustaka SOP Nasional](${baseUrl}/pustaka-sop)`,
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
        documents: `${baseUrl}/api/public/documents`,
        sop: `${baseUrl}/api/public/sop`,
        verifyDocument: `${baseUrl}/api/public/verify`,
        health: `${baseUrl}/api/health`,
      },
      publicRoutes: ['/', '/tentang', '/wilayah', '/program', '/pengumuman/:slug', '/berita', '/artikel', '/galeri', '/formulir', '/mitra', '/pustaka-dokumen', '/pustaka-sop', '/sop/:slug', '/verify', '/bantuan', '/privasi', '/ketentuan'],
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
  registerWorkflowAdminRoutes(app);
  registerAddendum2EditorialRoutes(app);
  registerAddendum2FormsGalleryRoutes(app);
  registerPartnerPortalRoutes(app);
  registerV47Routes(app);
  registerSchedulerRoutes(app);
  registerPdfToolsRoutes(app);
  registerChatRoutes(app);
  registerTrashAndDraftRoutes(app);
  registerV411Routes(app);
  registerOrgBoardAndPartnersRoutes(app);
  registerApiGatewayAndCenterRoutes(app);
  registerPlatformCoreRoutes(app);
  registerPlatformServicesRoutes(app);
  registerSelectionPlatformRoutes(app);
  registerPlatformReliabilityRoutes(app);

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
      const isPublicRoute = ['/', '/tentang', '/direktori', '/wilayah', '/program', '/pengumuman', '/berita', '/artikel', '/penulis', '/galeri', '/formulir', '/mitra', '/pustaka-dokumen', '/pustaka-sop', '/sop', '/verify', '/v', '/bantuan', '/privasi', '/ketentuan'].some(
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

  const checkPublicRedirect = (req: express.Request): string | null => {
    try {
      const cleanPath = (req.path || '/').replace(/\/+$/, '') || '/';
      if ((cleanPath.startsWith('/berita/') && !cleanPath.startsWith('/berita/kategori/')) || (cleanPath.startsWith('/artikel/') && !cleanPath.startsWith('/artikel/kategori/'))) {
        const isArtikel = cleanPath.startsWith('/artikel/');
        const rawSub = isArtikel ? cleanPath.slice('/artikel/'.length) : cleanPath.slice('/berita/'.length);
        const slug = decodeURIComponent(rawSub).split('/')[0];
        if (slug) {
          const redir = db
            .prepare(
              `SELECT r.new_slug, COALESCE(bp.content_type, 'berita') AS content_type
               FROM blog_slug_redirects r
               LEFT JOIN blog_posts bp ON bp.id = r.post_id
               WHERE r.old_slug = ? LIMIT 1`
            )
            .get(slug) as { new_slug: string; content_type: string } | undefined;
          if (redir) {
            const prefix = redir.content_type === 'artikel' ? '/artikel' : '/berita';
            return `${prefix}/${encodeURIComponent(redir.new_slug)}`;
          }
        }
      }
      if (cleanPath.startsWith('/formulir/')) {
        const slug = decodeURIComponent(cleanPath.slice('/formulir/'.length));
        if (slug) {
          const redir = db.prepare('SELECT new_slug FROM form_slug_redirects WHERE old_slug = ? LIMIT 1').get(slug) as { new_slug: string } | undefined;
          if (redir) {
            const safeSub = redir.new_slug.split('/').map((s) => encodeURIComponent(s)).join('/');
            return `/formulir/${safeSub}`;
          }
        }
      }
    } catch {
      // ignore
    }
    return null;
  };

  const injectRouteSeoHtml = (rawHtml: string, req: express.Request): string => {
    try {
      const baseUrl = resolveBaseUrl(req);
      const cleanPath = (req.path || '/').replace(/\/+$/, '') || '/';
      let title = 'SATU DPBI — Portal Resmi Duta Pelajar Berbudaya Indonesia';
      let description =
        'Sistem Administrasi Terpadu Duta Pelajar Berbudaya Indonesia — Berita resmi, artikel kebudayaan, verifikasi dokumen digital, galeri nusantara, dan koordinasi 38 provinsi.';
      let keywords = 'SATU DPBI, Duta Pelajar Berbudaya Indonesia, Berita DPBI, Artikel Kebudayaan Pelajar, Verifikasi Dokumen';
      let ogImage = `${baseUrl}/assets/aistudio/logotp_bf31c116.png`;
      let ogType = 'website';
      let robots = 'index, follow';
      let canonical = `${baseUrl}${cleanPath === '/' ? '' : cleanPath}`;
      let extraHead = '';
      let noscriptContent = '';

      const isPublic = ['/', '/tentang', '/wilayah', '/program', '/pengumuman', '/berita', '/artikel', '/penulis', '/galeri', '/formulir', '/mitra', '/pustaka-dokumen', '/pustaka-sop', '/sop', '/verify', '/v', '/bantuan', '/privasi', '/ketentuan'].some(
        (p) => cleanPath === p || (p !== '/' && cleanPath.startsWith(`${p}/`))
      );
      if (!isPublic || cleanPath === '/mitra/dashboard') {
        robots = 'noindex, nofollow';
      }

      if (cleanPath.startsWith('/berita/kategori/') || cleanPath.startsWith('/artikel/kategori/')) {
        const isArtikelCat = cleanPath.startsWith('/artikel/kategori/');
        const catSlug = decodeURIComponent(cleanPath.slice(isArtikelCat ? '/artikel/kategori/'.length : '/berita/kategori/'.length)).split('/')[0];
        const cat = catSlug
          ? (db.prepare("SELECT name, description FROM editorial_categories WHERE slug = ? AND content_type = ? LIMIT 1").get(catSlug, isArtikelCat ? 'artikel' : 'berita') as { name: string; description?: string } | undefined)
          : undefined;
        const label = cat?.name || catSlug;
        title = `${isArtikelCat ? 'Kategori Artikel' : 'Kategori Berita'}: ${label} | SATU DPBI`;
        description = (cat?.description || `Arsip ${isArtikelCat ? 'artikel' : 'berita'} resmi SATU DPBI pada kategori ${label}.`).slice(0, 165);
      } else if (cleanPath.startsWith('/berita/') || cleanPath.startsWith('/artikel/')) {
        const isArtikelRoute = cleanPath.startsWith('/artikel/');
        const slug = decodeURIComponent(cleanPath.slice(isArtikelRoute ? '/artikel/'.length : '/berita/'.length)).split('/')[0];
        const post = slug
          ? (db
              .prepare("SELECT * FROM blog_posts WHERE slug = ? AND status = 'diterbitkan' LIMIT 1")
              .get(slug) as Record<string, unknown> | undefined)
          : undefined;
        if (post) {
          const isArtikel = String(post.content_type || 'berita') === 'artikel';
          title = `${String(post.seo_title || post.title)} | ${isArtikel ? 'Artikel' : 'Berita'} SATU DPBI`;
          description = String(post.seo_description || post.excerpt || description).slice(0, 165);
          let tags: string[] = [];
          try {
            tags = JSON.parse(String(post.tags_json || '[]')) as string[];
          } catch {
            tags = [];
          }
          keywords = [String(post.focus_keyword || '').trim(), ...tags, 'SATU DPBI'].filter(Boolean).join(', ');
          const rawImg = String(post.og_image_url || post.thumbnail_url || '').trim();
          if (rawImg) {
            ogImage = rawImg.startsWith('http') ? rawImg : `${baseUrl}${rawImg.startsWith('/') ? rawImg : `/${rawImg}`}`;
          }
          ogType = 'article';
          canonical = `${baseUrl}${isArtikel ? '/artikel' : '/berita'}/${encodeURIComponent(String(post.slug))}`;
          const jsonLd = JSON.stringify({
            '@context': 'https://schema.org',
            '@type': isArtikel ? 'Article' : 'NewsArticle',
            headline: String(post.title || ''),
            description,
            articleSection: String(post.category || (isArtikel ? 'Artikel' : 'Berita')),
            datePublished: String(post.published_at || post.created_at || ''),
            dateModified: String(post.updated_at || post.published_at || ''),
            author: { '@type': 'Person', name: String(post.author_name || 'Redaksi SATU DPBI') },
            publisher: { '@type': 'Organization', name: 'Duta Pelajar Berbudaya Indonesia (DPBI)' },
            image: [ogImage],
            mainEntityOfPage: canonical,
          }).replace(/</g, '\\u003c');
          extraHead = `\n    <script type="application/ld+json">${jsonLd}</script>`;
          noscriptContent = `<noscript><article style="max-width:760px;margin:2rem auto;padding:1.5rem;font-family:sans-serif"><h1>${htmlEsc(post.title)}</h1><p><em>${htmlEsc(post.category)} — ${htmlEsc(post.author_name)}</em></p><p>${htmlEsc(description)}</p><pre style="white-space:pre-wrap;font-family:inherit">${htmlEsc(post.body_markdown)}</pre></article></noscript>`;
        } else {
          robots = 'noindex, nofollow';
        }
      } else if (cleanPath === '/berita') {
        title = 'Portal Berita Resmi Nasional | SATU DPBI';
        description = 'Laporan faktual, liputan kegiatan, dan kabar resmi 38 provinsi Duta Pelajar Berbudaya Indonesia.';
      } else if (cleanPath === '/artikel') {
        title = 'Portal Artikel & Kajian Budaya | SATU DPBI';
        description = 'Esai, opini pelajar, panduan literasi budaya, dan refleksi edukatif Duta Pelajar Berbudaya Indonesia.';
      } else if (cleanPath.startsWith('/penulis/')) {
        const authorKey = decodeURIComponent(cleanPath.slice('/penulis/'.length)).split('/')[0];
        title = `Profil Penulis${authorKey ? `: ${authorKey}` : ''} | SATU DPBI`;
        description = 'Karya berita, artikel, dan profil kontributor resmi SATU DPBI.';
      } else if (cleanPath.startsWith('/formulir/')) {
        const slug = decodeURIComponent(cleanPath.slice('/formulir/'.length));
        const form = slug
          ? (db
              .prepare("SELECT title, description, is_public, COALESCE(visibility_mode, 'publik') AS visibility_mode, COALESCE(allow_search_index, 1) AS allow_search_index, status, COALESCE(approval_status, 'disetujui') AS approval_status FROM dynamic_forms WHERE slug = ? AND COALESCE(is_archived, 0) = 0 LIMIT 1")
              .get(slug) as { title: string; description: string; is_public: number; visibility_mode: string; allow_search_index: number; status: string; approval_status: string } | undefined)
          : undefined;
        if (form) {
          title = `${form.title} | Formulir SATU DPBI`;
          description = String(form.description || description).slice(0, 160);
          if (form.visibility_mode !== 'publik' || Number(form.is_public) !== 1 || Number(form.allow_search_index) !== 1 || form.status !== 'aktif' || form.approval_status !== 'disetujui') {
            robots = 'noindex, nofollow';
          }
        } else {
          robots = 'noindex, nofollow';
        }
      } else if (cleanPath === '/direktori' || cleanPath.startsWith('/direktori/')) {
        title = 'Direktori Pengurus Nasional & 38 Provinsi | SATU DPBI';
        description = 'Direktori resmi susunan Pengurus Nasional, Koordinator Wilayah, dan Pengurus Provinsi Duta Pelajar Berbudaya Indonesia.';
      } else if (cleanPath === '/mitra' || cleanPath.startsWith('/mitra/')) {
        title = 'Portal Mitra & Kemitraan Strategis | SATU DPBI';
        description = 'Kanal resmi kemitraan eksternal, pengajuan kerja sama program, dan pemantauan kolaborasi Duta Pelajar Berbudaya Indonesia.';
      } else if (cleanPath === '/pustaka-dokumen' || cleanPath.startsWith('/pustaka-dokumen/')) {
        title = 'Pustaka Dokumen Resmi Publik | SATU DPBI';
        description = 'Repositori dokumen resmi publik, pedoman, keputusan, dan publikasi terverifikasi Duta Pelajar Berbudaya Indonesia.';
      } else if (cleanPath === '/pustaka-sop' || cleanPath === '/sop' || cleanPath.startsWith('/sop/')) {
        title = 'Pustaka Standar Operasional Prosedur (SOP) | SATU DPBI';
        description = 'Repositori resmi Standar Operasional Prosedur (SOP), juknis, dan tata kelola organisasi SATU DPBI.';
      } else if (cleanPath.startsWith('/pengumuman/') && !cleanPath.startsWith('/pengumuman/detail/') && !cleanPath.endsWith('/ubah') && cleanPath !== '/pengumuman/baru') {
        const slug = decodeURIComponent(cleanPath.slice('/pengumuman/'.length)).split('/')[0];
        const ann = slug
          ? (db.prepare("SELECT title, body FROM announcements WHERE slug = ? AND is_public = 1 AND status = 'terbit' LIMIT 1").get(slug) as { title: string; body: string } | undefined)
          : undefined;
        if (ann) {
          title = `${ann.title} | Pengumuman Resmi SATU DPBI`;
          description = ann.body.slice(0, 160);
        }
      }

      const seoTags = [
        `<meta name="description" content="${htmlEsc(description)}" />`,
        `<meta name="keywords" content="${htmlEsc(keywords)}" />`,
        `<meta name="robots" content="${htmlEsc(robots)}" />`,
        `<link rel="canonical" href="${htmlEsc(canonical)}" />`,
        `<meta property="og:site_name" content="SATU DPBI" />`,
        `<meta property="og:type" content="${htmlEsc(ogType)}" />`,
        `<meta property="og:title" content="${htmlEsc(title)}" />`,
        `<meta property="og:description" content="${htmlEsc(description)}" />`,
        `<meta property="og:url" content="${htmlEsc(canonical)}" />`,
        `<meta property="og:image" content="${htmlEsc(ogImage)}" />`,
        `<meta name="twitter:card" content="summary_large_image" />`,
        `<meta name="twitter:title" content="${htmlEsc(title)}" />`,
        `<meta name="twitter:description" content="${htmlEsc(description)}" />`,
        `<meta name="twitter:image" content="${htmlEsc(ogImage)}" />`,
      ].join('\n    ') + extraHead;

      let out = rawHtml.replace(/<title>[\s\S]*?<\/title>/i, `<title>${htmlEsc(title)}</title>`);
      out = out.replace(/<meta\s+name="description"[^>]*>/i, '');
      out = out.replace(/<meta\s+property="og:title"[^>]*>/i, '');
      out = out.replace(/<meta\s+property="og:description"[^>]*>/i, '');
      out = out.replace('</head>', `    ${seoTags}\n  </head>`);
      if (noscriptContent) {
        out = out.replace('</body>', `${noscriptContent}\n  </body>`);
      }
      return out;
    } catch {
      return rawHtml;
    }
  };

  // Frontend middleware (Vite in dev initialized concurrently so TCP port binds fast, static dist in production)
  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir, { index: false }));
    app.get('*', (req, res) => {
      const redir = checkPublicRedirect(req);
      if (redir) {
        res.redirect(301, redir);
        return;
      }
      const status = resolveHtmlHttpStatus(req);
      if (status === 503) {
        const snap = getMaintenanceSnapshot(db);
        const retryAfterSec = computeRetryAfterSeconds(snap.maintenanceEta);
        if (retryAfterSec !== null) {
          res.setHeader('Retry-After', String(retryAfterSec));
        }
      }
      const htmlPath = path.join(distDir, 'index.html');
      const rawHtml = fs.readFileSync(htmlPath, 'utf8');
      res.status(status).set({ 'Content-Type': 'text/html' }).send(injectRouteSeoHtml(rawHtml, req));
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
        const redir = checkPublicRedirect(req);
        if (redir) {
          res.redirect(301, redir);
          return;
        }
        const v = viteServer || (await viteReadyPromise!);
        const htmlPath = path.resolve(process.cwd(), 'index.html');
        let html = fs.readFileSync(htmlPath, 'utf8');
        html = await v.transformIndexHtml(req.originalUrl, html);
        html = injectRouteSeoHtml(html, req);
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
    stopCentralScheduler();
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
