import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Express, Request, Response } from 'express';
import multer from 'multer';
import { getDb, PRIVATE_STORAGE_DIR } from './db';
import {
  type AuthenticatedRequest,
  checkGenericThrottle,
  createNotificationIdempotent,
  inspectFileMagicBytes,
  requireAuth,
  resolveOptionalAuth,
  sha256,
  writeAuditLog,
} from './security';
import { PROVINCE_BY_CODE } from '../src/lib/provinces';
import { ROLE_LABELS } from '../src/lib/rbac';
import {
  calculateReadingMinutes,
  isPubliclyVisibleEditorialStatus,
  normalizeEditorialStatus,
  screenCommentText,
  validateNewsFiveWOneH,
  type ArticleKind,
  type EditorialContentType,
  type EditorialStatus,
} from '../src/lib/editorial';
import { dispatchAutomationEvent } from './automationEngine';
import { buildUnifiedCalendarSnapshot } from './routes_modules';
import type { RoleCode } from '../src/lib/types';

const mediaUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 20 * 1024 * 1024 },
});

function parseJsonSafe<T>(raw: unknown, fallback: T): T {
  if (!raw || typeof raw !== 'string') return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function toSlug(raw: string, fallback = 'konten'): string {
  const s = String(raw || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  return s || `${fallback}-${crypto.randomBytes(3).toString('hex')}`;
}

function isNationalEditorialRole(role: string): boolean {
  return ['super_admin', 'wakil_super_admin', 'sekretariat_nasional', 'pengurus_nasional'].includes(role);
}

function canApproveNationalEditorial(role: string): boolean {
  return ['super_admin', 'wakil_super_admin', 'sekretariat_nasional'].includes(role);
}

function normalizeContentType(raw: unknown): EditorialContentType {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'artikel') return 'artikel';
  if (s === 'opini') return 'opini';
  return 'berita';
}

function contentTypeRoutePrefix(ct: EditorialContentType): string {
  if (ct === 'artikel') return '/artikel';
  if (ct === 'opini') return '/opini';
  return '/berita';
}

function contentTypeTitleLabel(ct: EditorialContentType): string {
  if (ct === 'artikel') return 'Artikel';
  if (ct === 'opini') return 'Opini';
  return 'Berita';
}

export function promoteDueEditorialPosts(db: ReturnType<typeof getDb>): void {
  const now = new Date().toISOString();
  db.prepare(
    `UPDATE blog_posts
     SET status = 'diterbitkan',
         approval_stage = 'selesai',
         published_at = COALESCE(published_at, scheduled_publish_at, ?),
         updated_at = ?
     WHERE status = 'terjadwal' AND scheduled_publish_at IS NOT NULL AND scheduled_publish_at <= ?`
  ).run(now, now, now);
}

function computeRatingSummary(db: ReturnType<typeof getDb>, postId: string, currentUserId?: string | null) {
  const rows = db
    .prepare('SELECT rating, user_id FROM editorial_ratings WHERE post_id = ?')
    .all(postId) as { rating: number; user_id: string }[];
  const histogram: Record<number, number> = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  let sum = 0;
  let userRating: number | null = null;
  for (const r of rows) {
    const val = Math.max(1, Math.min(5, Math.round(Number(r.rating) || 0)));
    histogram[val] = (histogram[val] || 0) + 1;
    sum += val;
    if (currentUserId && r.user_id === currentUserId) {
      userRating = val;
    }
  }
  const count = rows.length;
  const average = count > 0 ? Math.round((sum / count) * 10) / 10 : 0;
  return { average, count, histogram, userRating };
}

function serializeEditorialRow(
  db: ReturnType<typeof getDb>,
  p: Record<string, unknown>,
  currentUser?: { id: string; role: string; provinceCode?: string | null } | null,
  includeFullBody = false
) {
  const normalizedStatus = normalizeEditorialStatus(p.status, p.approval_stage);
  const contentType: EditorialContentType = normalizeContentType(p.content_type);
  const stage = String(p.approval_stage || 'selesai');
  const authorId = String(p.author_id || '');
  const korwilDone = Boolean(p.korwil_approved_by);
  const superDone = Boolean(p.super_admin_approved_by);
  const sekDone = Boolean(p.sekretariat_approved_by);
  const waitingReview = ['pemeriksaan_wilayah', 'pemeriksaan_nasional', 'diajukan'].includes(normalizedStatus);

  let canCurrentUserDecide = false;
  if (currentUser && authorId !== currentUser.id && waitingReview) {
    if (normalizedStatus === 'pemeriksaan_wilayah' || stage === 'menunggu_korwil') {
      canCurrentUserDecide =
        (currentUser.role === 'koordinator_wilayah' && (!p.province_code || currentUser.provinceCode === String(p.province_code))) ||
        ['super_admin', 'wakil_super_admin'].includes(currentUser.role);
    } else if (normalizedStatus === 'pemeriksaan_nasional' || stage === 'menunggu_nasional') {
      canCurrentUserDecide =
        (['super_admin', 'wakil_super_admin'].includes(currentUser.role) && !superDone) ||
        (currentUser.role === 'sekretariat_nasional' && !sekDone);
    }
  }

  const bodyMarkdown = String(p.body_markdown || '');
  const readingMinutes = Number(p.reading_minutes || 0) || calculateReadingMinutes(bodyMarkdown);
  const ratingSummary = computeRatingSummary(db, String(p.id), currentUser?.id ?? null);
  const commentCountRow = db
    .prepare("SELECT COUNT(*) AS c FROM editorial_comments WHERE post_id = ? AND status = 'diterbitkan'")
    .get(String(p.id)) as { c: number } | undefined;

  const fiveWOneH = validateNewsFiveWOneH({
    whoText: String(p.who_text || ''),
    whatText: String(p.what_text || ''),
    whenText: String(p.when_text || ''),
    whereText: String(p.where_text || ''),
    whyText: String(p.why_text || ''),
    howText: String(p.how_text || ''),
    sourceReferences: String(p.source_references || ''),
  });

  const authorKey = authorId || toSlug(String(p.author_name || 'penulis'), 'penulis');

  return {
    id: String(p.id),
    slug: String(p.slug),
    contentType,
    title: String(p.title),
    subtitle: String(p.subtitle || ''),
    category: String(p.category || ''),
    excerpt: String(p.excerpt || ''),
    ...(includeFullBody ? { body_markdown: bodyMarkdown, bodyMarkdown } : {}),
    thumbnail_url: String(p.thumbnail_url || ''),
    thumbnailUrl: String(p.thumbnail_url || ''),
    og_image_url: String(p.og_image_url || ''),
    ogImageUrl: String(p.og_image_url || ''),
    seo_title: String(p.seo_title || ''),
    seoTitle: String(p.seo_title || ''),
    seo_description: String(p.seo_description || ''),
    seoDescription: String(p.seo_description || ''),
    focus_keyword: String(p.focus_keyword || ''),
    focusKeyword: String(p.focus_keyword || ''),
    tags: parseJsonSafe<string[]>(p.tags_json, []),
    supportingGallery: parseJsonSafe<{ url: string; caption?: string; credit?: string }[]>(p.supporting_gallery_json, []),
    photoCaption: String(p.photo_caption || ''),
    photoSource: String(p.photo_source || ''),
    eventLocation: String(p.event_location || ''),
    eventDate: p.event_date ? String(p.event_date) : null,
    reporterName: String(p.reporter_name || p.author_name || ''),
    editorReviewerName: String(p.editor_reviewer_name || ''),
    factCheckNotes: String(p.fact_check_notes || ''),
    interviewees: parseJsonSafe<string[]>(p.interviewees_json, []),
    interviewQuotes: parseJsonSafe<{ speaker: string; role?: string; quote: string }[]>(p.interview_quotes_json, []),
    supportingDocRefs: parseJsonSafe<string[]>(p.supporting_doc_refs_json, []),
    sourceReferences: String(p.source_references || ''),
    whoText: String(p.who_text || ''),
    whatText: String(p.what_text || ''),
    whenText: String(p.when_text || ''),
    whereText: String(p.where_text || ''),
    whyText: String(p.why_text || ''),
    howText: String(p.how_text || ''),
    fiveWOneH,
    bibliography: String(p.bibliography || ''),
    articleKind: (String(p.article_kind || 'opini') as ArticleKind),
    authorId,
    authorKey,
    authorName: String(p.author_name || 'Tim Redaksi DPBI'),
    author_name: String(p.author_name || 'Tim Redaksi DPBI'),
    authorBio: String(p.author_bio || ''),
    proposerRole: String(p.proposer_role || 'sekretariat_nasional'),
    provinceCode: p.province_code ? String(p.province_code) : null,
    province_code: p.province_code ? String(p.province_code) : null,
    provinceName: p.province_code ? PROVINCE_BY_CODE.get(String(p.province_code))?.name ?? null : 'Nasional',
    programSlug: String(p.program_slug || ''),
    status: normalizedStatus,
    rawStatus: String(p.status || 'draft'),
    approvalStage: stage,
    korwilApproved: korwilDone,
    superAdminApproved: superDone,
    sekretariatApproved: sekDone,
    canCurrentUserDecide,
    revisionNote: String(p.revision_note || ''),
    correctionNote: String(p.correction_note || ''),
    correctedAt: p.corrected_at ? String(p.corrected_at) : null,
    isFeatured: Number(p.is_featured || 0) === 1,
    commentsEnabled: Number(p.comments_enabled ?? 1) === 1,
    ratingsEnabled: Number(p.ratings_enabled ?? 1) === 1,
    ratingScaleMax: Number(p.rating_scale_max || 5),
    viewsCount: Number(p.views_count || 0),
    uniqueVisitorsCount: Number(p.unique_visitors_count || 0),
    readingMinutes,
    commentsCount: Number(commentCountRow?.c || 0),
    ratingSummary,
    scheduledPublishAt: p.scheduled_publish_at ? String(p.scheduled_publish_at) : null,
    publishedAt: p.published_at ? String(p.published_at) : null,
    published_at: p.published_at ? String(p.published_at) : null,
    writtenAt: p.written_at ? String(p.written_at) : null,
    createdAt: String(p.created_at),
    updatedAt: String(p.updated_at),
  };
}

function recordRevisionSnapshot(
  db: ReturnType<typeof getDb>,
  postId: string,
  actor: { id: string; fullName: string },
  changeNote: string,
  editorNote = ''
) {
  const post = db.prepare('SELECT * FROM blog_posts WHERE id = ?').get(postId) as Record<string, unknown> | undefined;
  if (!post) return;
  const maxRow = db
    .prepare('SELECT MAX(version_number) AS m FROM editorial_revisions WHERE post_id = ?')
    .get(postId) as { m: number | null } | undefined;
  const nextVer = Number(maxRow?.m || 0) + 1;
  db.prepare(
    `INSERT INTO editorial_revisions (
      id, post_id, version_number, content_type, title, status_at_snapshot, snapshot_json, change_note, editor_note, actor_user_id, actor_name, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    crypto.randomUUID(),
    postId,
    nextVer,
    String(post.content_type || 'berita'),
    String(post.title || ''),
    String(post.status || 'draft'),
    JSON.stringify(post),
    changeNote.slice(0, 300),
    editorNote.slice(0, 500),
    actor.id,
    actor.fullName,
    new Date().toISOString()
  );
}

export function registerAddendum2EditorialRoutes(app: Express): void {
  // ==================== PUBLIC PORTAL: BERITA & ARTIKEL TERPISAH ====================
  const handlePublicList = (req: Request, res: Response, forcedType?: EditorialContentType) => {
    const db = getDb();
    promoteDueEditorialPosts(db);
    const optAuth = resolveOptionalAuth(req as AuthenticatedRequest, res);
    const currentUser = optAuth?.user ?? null;

    const typeParam =
      forcedType ||
      (['berita', 'artikel', 'opini'].includes(String(req.query.contentType || ''))
        ? (String(req.query.contentType) as EditorialContentType)
        : null);
    const category = String(req.query.category || '').trim();
    const tag = String(req.query.tag || '').trim().toLowerCase();
    const province = String(req.query.province || '').trim();
    const archiveMonth = String(req.query.archiveMonth || '').trim();
    const articleKind = String(req.query.articleKind || '').trim();
    const q = String(req.query.q || '').trim().toLowerCase();
    const sort = String(req.query.sort || 'terbaru');
    const featuredOnly = req.query.featured === '1';
    const page = Math.max(1, Number(req.query.page || 1) || 1);
    const limit = Math.max(1, Math.min(48, Number(req.query.limit || 12) || 12));

    const where: string[] = ["soft_deleted_at IS NULL", "status IN ('diterbitkan', 'dikoreksi')"];
    const params: (string | number)[] = [];
    if (typeParam) {
      where.push("COALESCE(content_type, 'berita') = ?");
      params.push(typeParam);
    }
    if (province) {
      where.push('province_code = ?');
      params.push(province);
    }
    if (articleKind) {
      where.push('article_kind = ?');
      params.push(articleKind);
    }
    if (featuredOnly) {
      where.push('is_featured = 1');
    }
    if (archiveMonth && /^\d{4}-\d{2}$/.test(archiveMonth)) {
      where.push("substr(COALESCE(published_at, created_at), 1, 7) = ?");
      params.push(archiveMonth);
    }

    const orderBy =
      sort === 'populer'
        ? 'views_count DESC, published_at DESC'
        : 'is_featured DESC, published_at DESC, created_at DESC';

    const allMatched = db
      .prepare(`SELECT * FROM blog_posts WHERE ${where.join(' AND ')} ORDER BY ${orderBy}`)
      .all(...params) as Record<string, unknown>[];

    let serialized = allMatched.map((r) => serializeEditorialRow(db, r, currentUser, false));

    if (category) {
      const catNorm = toSlug(category, category.toLowerCase());
      serialized = serialized.filter(
        (item) =>
          item.category.toLowerCase() === category.toLowerCase() ||
          toSlug(item.category, '') === catNorm
      );
    }

    if (tag) {
      serialized = serialized.filter((item) => item.tags.some((t) => t.toLowerCase() === tag));
    }
    if (q) {
      serialized = serialized.filter(
        (item) =>
          item.title.toLowerCase().includes(q) ||
          item.subtitle.toLowerCase().includes(q) ||
          item.excerpt.toLowerCase().includes(q) ||
          item.authorName.toLowerCase().includes(q) ||
          item.tags.some((t) => t.toLowerCase().includes(q))
      );
    }
    if (sort === 'rating') {
      serialized.sort((a, b) => b.ratingSummary.average - a.ratingSummary.average || b.ratingSummary.count - a.ratingSummary.count);
    }

    const total = serialized.length;
    const totalPages = Math.max(1, Math.ceil(total / limit));
    const safePage = Math.min(page, totalPages);
    const items = serialized.slice((safePage - 1) * limit, safePage * limit);

    // Compute facets from published records of this type
    const facetRows = db
      .prepare(
        `SELECT category, tags_json, province_code, COALESCE(published_at, created_at) AS pub_date
         FROM blog_posts
         WHERE soft_deleted_at IS NULL AND status IN ('diterbitkan', 'dikoreksi') ${typeParam ? "AND COALESCE(content_type, 'berita') = ?" : ''}`
      )
      .all(...(typeParam ? [typeParam] : [])) as { category: string; tags_json: string; province_code: string | null; pub_date: string }[];

    const categories = Array.from(new Set(facetRows.map((f) => f.category).filter(Boolean))).sort();
    const tagSet = new Set<string>();
    const archiveMap = new Map<string, number>();
    const provinceMap = new Map<string, string>();
    for (const f of facetRows) {
      for (const t of parseJsonSafe<string[]>(f.tags_json, [])) {
        if (t) tagSet.add(t);
      }
      const ym = String(f.pub_date || '').slice(0, 7);
      if (/^\d{4}-\d{2}$/.test(ym)) {
        archiveMap.set(ym, (archiveMap.get(ym) || 0) + 1);
      }
      const pCode = String(f.province_code || '').trim();
      if (pCode) {
        provinceMap.set(pCode, PROVINCE_BY_CODE.get(pCode)?.name ?? pCode);
      }
    }
    const archives = Array.from(archiveMap.entries())
      .map(([month, count]) => ({ month, count }))
      .sort((a, b) => b.month.localeCompare(a.month));
    const provinces = Array.from(provinceMap.entries())
      .map(([code, name]) => ({ code, name }))
      .sort((a, b) => a.name.localeCompare(b.name, 'id'));

    const popular = [...serialized]
      .sort((a, b) => b.viewsCount - a.viewsCount || b.ratingSummary.average - a.ratingSummary.average)
      .slice(0, 5);
    const featured = serialized.filter((i) => i.isFeatured).slice(0, 3);

    res.json({
      items,
      posts: items,
      total,
      page: safePage,
      limit,
      totalPages,
      categories,
      tags: Array.from(tagSet).sort(),
      archives,
      provinces,
      popular,
      featured,
    });
  };

  app.get('/api/public/news', (req, res) => handlePublicList(req, res, 'berita'));
  app.get('/api/public/articles', (req, res) => handlePublicList(req, res, 'artikel'));
  app.get('/api/public/opinions', (req, res) => handlePublicList(req, res, 'opini'));
  app.get('/api/public/editorial', (req, res) => handlePublicList(req, res));
  app.get('/api/public/blog', (req, res) => handlePublicList(req, res));

  const handlePublicDetail = (req: Request, res: Response, expectedType?: EditorialContentType) => {
    const db = getDb();
    promoteDueEditorialPosts(db);
    const optAuth = resolveOptionalAuth(req as AuthenticatedRequest, res);
    const currentUser = optAuth?.user ?? null;

    const reqSlug = String(req.params.slug || '').trim();
    let post = db
      .prepare("SELECT * FROM blog_posts WHERE soft_deleted_at IS NULL AND slug = ? AND status IN ('diterbitkan', 'dikoreksi') LIMIT 1")
      .get(reqSlug) as Record<string, unknown> | undefined;
    let redirectToSlug: string | null = null;
    if (!post) {
      const redir = db.prepare('SELECT new_slug FROM blog_slug_redirects WHERE old_slug = ? LIMIT 1').get(reqSlug) as
        | { new_slug: string }
        | undefined;
      if (redir) {
        const target = db
          .prepare("SELECT * FROM blog_posts WHERE soft_deleted_at IS NULL AND slug = ? AND status IN ('diterbitkan', 'dikoreksi') LIMIT 1")
          .get(redir.new_slug) as Record<string, unknown> | undefined;
        if (target) {
          post = target;
          redirectToSlug = redir.new_slug;
        }
      }
    }
    if (!post) {
      res.status(404).json({
        error: expectedType === 'artikel' ? 'Artikel tidak ditemukan.' : expectedType === 'opini' ? 'Opini tidak ditemukan.' : 'Berita tidak ditemukan.',
      });
      return;
    }

    const actualType: EditorialContentType = normalizeContentType(post.content_type);

    // Track view & daily unique visitor deduplication
    try {
      const now = new Date();
      const nowIso = now.toISOString();
      const viewDate = nowIso.slice(0, 10);
      const rawIp = String(req.ip || req.headers['x-forwarded-for'] || 'local');
      const ua = String(req.headers['user-agent'] || '');
      const visitorHash = sha256(`${rawIp}|${ua}|${currentUser?.id || 'anon'}`).slice(0, 32);
      const ins = db
        .prepare(
          `INSERT OR IGNORE INTO editorial_views (id, post_id, visitor_hash, view_date, created_at)
           VALUES (?, ?, ?, ?, ?)`
        )
        .run(crypto.randomUUID(), String(post.id), visitorHash, viewDate, nowIso);
      const isUniqueNew = Number(ins.changes ?? 0) > 0;
      db.prepare(
        `UPDATE blog_posts
         SET views_count = COALESCE(views_count, 0) + 1,
             unique_visitors_count = COALESCE(unique_visitors_count, 0) + ?
         WHERE id = ?`
      ).run(isUniqueNew ? 1 : 0, String(post.id));
      post.views_count = Number(post.views_count || 0) + 1;
      if (isUniqueNew) {
        post.unique_visitors_count = Number(post.unique_visitors_count || 0) + 1;
      }
    } catch {
      // ignore view counter errors
    }

    const serializedPost = serializeEditorialRow(db, post, currentUser, true);

    const relatedRows = db
      .prepare(
        `SELECT * FROM blog_posts
         WHERE status IN ('diterbitkan', 'dikoreksi') AND id != ? AND COALESCE(content_type, 'berita') = ?
         ORDER BY CASE WHEN category = ? THEN 0 ELSE 1 END, published_at DESC LIMIT 4`
      )
      .all(String(post.id), actualType, String(post.category || '')) as Record<string, unknown>[];

    const comments = db
      .prepare(
        `SELECT id, post_id, parent_comment_id, user_id, author_name, author_role, body, status, report_count, edited_at, created_at
         FROM editorial_comments
         WHERE post_id = ? AND status = 'diterbitkan'
         ORDER BY created_at ASC LIMIT 200`
      )
      .all(String(post.id)) as Record<string, unknown>[];

    const corrections = db
      .prepare(
        `SELECT version_number, change_note, editor_note, actor_name, created_at
         FROM editorial_revisions
         WHERE post_id = ? AND status_at_snapshot = 'dikoreksi'
         ORDER BY created_at DESC LIMIT 10`
      )
      .all(String(post.id));

    const authorStats = db
      .prepare(
        `SELECT COUNT(*) AS published_count
         FROM blog_posts
         WHERE (author_id = ? OR author_name = ?) AND status IN ('diterbitkan', 'dikoreksi')`
      )
      .get(String(post.author_id || ''), String(post.author_name || '')) as { published_count: number };

    res.json({
      redirectToSlug,
      canonicalContentType: actualType,
      wrongRoutePrefix: Boolean(expectedType && expectedType !== actualType),
      post: {
        ...serializedPost,
        authorPublishedCount: Number(authorStats?.published_count || 1),
      },
      related: relatedRows.map((r) => serializeEditorialRow(db, r, currentUser, false)),
      comments: comments.map((c) => ({
        id: String(c.id),
        postId: String(c.post_id),
        parentCommentId: c.parent_comment_id ? String(c.parent_comment_id) : null,
        isOwnComment: Boolean(currentUser?.id && c.user_id && String(c.user_id) === currentUser.id),
        authorName: String(c.author_name),
        authorRole: String(c.author_role || 'pembaca'),
        body: String(c.body),
        reportCount: Number(c.report_count || 0),
        editedAt: c.edited_at ? String(c.edited_at) : null,
        createdAt: String(c.created_at),
      })),
      corrections,
    });
  };

  app.get('/api/public/news/:slug', (req, res) => handlePublicDetail(req, res, 'berita'));
  app.get('/api/public/articles/:slug', (req, res) => handlePublicDetail(req, res, 'artikel'));
  app.get('/api/public/opinions/:slug', (req, res) => handlePublicDetail(req, res, 'opini'));
  app.get('/api/public/blog/:slug', (req, res) => handlePublicDetail(req, res));

  // Public Author Profile Page (/penulis/:key) — NO private PII exposed
  app.get('/api/public/authors/:key', (req, res) => {
    const db = getDb();
    promoteDueEditorialPosts(db);
    const key = decodeURIComponent(String(req.params.key || '')).trim();
    if (!key) {
      res.status(404).json({ error: 'Profil penulis tidak ditemukan.' });
      return;
    }

    const publishedPosts = db
      .prepare(
        `SELECT * FROM blog_posts
         WHERE status IN ('diterbitkan', 'dikoreksi')
         ORDER BY published_at DESC, created_at DESC`
      )
      .all() as Record<string, unknown>[];

    const matchingPosts = publishedPosts.filter(
      (p) =>
        String(p.author_id || '') === key ||
        toSlug(String(p.author_name || ''), 'penulis') === key.toLowerCase()
    );

    const userRow = db
      .prepare(
        `SELECT u.id, u.full_name, u.role, u.province_code, u.avatar_file_id, p.position_title, p.bidang
         FROM users u
         LEFT JOIN personnel p ON p.id = u.personnel_id
         WHERE u.id = ? LIMIT 1`
      )
      .get(matchingPosts[0]?.author_id ? String(matchingPosts[0].author_id) : key) as Record<string, unknown> | undefined;

    if (!userRow && matchingPosts.length === 0) {
      res.status(404).json({ error: 'Profil penulis tidak ditemukan atau belum memiliki publikasi.' });
      return;
    }

    const provCode = userRow?.province_code
      ? String(userRow.province_code)
      : matchingPosts[0]?.province_code
      ? String(matchingPosts[0].province_code)
      : null;
    const roleCode = String(userRow?.role || matchingPosts[0]?.proposer_role || 'duta') as RoleCode;

    const author = {
      key,
      name: String(userRow?.full_name || matchingPosts[0]?.author_name || 'Penulis SATU DPBI'),
      roleLabel: ROLE_LABELS[roleCode] || 'Kontributor',
      positionTitle: String(userRow?.position_title || ''),
      bidang: String(userRow?.bidang || ''),
      provinceCode: provCode,
      provinceName: provCode ? PROVINCE_BY_CODE.get(provCode)?.name ?? provCode : 'Nasional',
      bio: String(matchingPosts.find((m) => String(m.author_bio || '').trim())?.author_bio || 'Kontributor resmi portal berita dan artikel Duta Pelajar Berbudaya Indonesia.'),
      publishedCount: matchingPosts.length,
      newsCount: matchingPosts.filter((m) => normalizeContentType(m.content_type) === 'berita').length,
      articlesCount: matchingPosts.filter((m) => normalizeContentType(m.content_type) === 'artikel').length,
      opinionsCount: matchingPosts.filter((m) => normalizeContentType(m.content_type) === 'opini').length,
    };

    res.json({
      author,
      items: matchingPosts.map((p) => serializeEditorialRow(db, p, null, false)),
    });
  });

  // ==================== SHARED COMMENTS & 1-5 RATINGS ====================
  app.post('/api/public/editorial/:id/comments', (req: Request, res: Response) => {
    const throttle = checkGenericThrottle(`ed-comment:${req.ip || 'local'}`, 12, 15 * 60_000);
    if (!throttle.allowed) {
      res.status(429).json({ error: `Terlalu banyak komentar dalam waktu singkat. Coba lagi dalam ${throttle.retryAfterSec} detik.` });
      return;
    }
    const db = getDb();
    const postId = String(req.params.id);
    const post = db
      .prepare("SELECT id, title, slug, content_type, status, comments_enabled, author_id FROM blog_posts WHERE id = ? LIMIT 1")
      .get(postId) as Record<string, unknown> | undefined;
    if (!post || !isPubliclyVisibleEditorialStatus(post.status)) {
      res.status(404).json({ error: 'Konten tidak ditemukan atau belum diterbitkan.' });
      return;
    }
    if (Number(post.comments_enabled ?? 1) !== 1) {
      res.status(403).json({ error: 'Kolom komentar dinonaktifkan pada konten ini.' });
      return;
    }

    const optAuth = resolveOptionalAuth(req as AuthenticatedRequest, res);
    const authUser = optAuth?.user ?? null;
    const b = req.body ?? {};
    const authorName = authUser ? authUser.fullName : String(b.authorName || '').trim();
    const authorEmail = authUser ? authUser.email : String(b.authorEmail || '').trim().toLowerCase();
    const authorRole = authUser ? (ROLE_LABELS[authUser.role] || authUser.role) : 'Pembaca Publik';

    if (!authorName || authorName.length < 3) {
      res.status(422).json({ error: 'Nama penanggap minimal 3 karakter.' });
      return;
    }
    if (!authUser && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(authorEmail)) {
      res.status(422).json({ error: 'Masukkan alamat email aktif untuk verifikasi komentar pembaca.' });
      return;
    }

    const screening = screenCommentText(String(b.body || ''));
    if (!screening.ok) {
      res.status(422).json({ error: screening.reason || 'Komentar tidak memenuhi pedoman.' });
      return;
    }

    const parentCommentId = b.parentCommentId ? String(b.parentCommentId).trim() : null;
    let parentRow: { id: string; user_id: string | null; author_name: string } | undefined;
    if (parentCommentId) {
      parentRow = db
        .prepare('SELECT id, user_id, author_name FROM editorial_comments WHERE id = ? AND post_id = ? LIMIT 1')
        .get(parentCommentId, postId) as { id: string; user_id: string | null; author_name: string } | undefined;
      if (!parentRow) {
        res.status(422).json({ error: 'Komentar induk untuk balasan tidak ditemukan.' });
        return;
      }
    }

    const commentId = crypto.randomUUID();
    const now = new Date().toISOString();
    // Logged-in verified members auto-publish cleanly; anonymous public readers go to moderation queue
    const commentStatus = authUser ? 'diterbitkan' : 'menunggu';
    const ipHash = sha256(String(req.ip || 'local')).slice(0, 24);

    db.prepare(
      `INSERT INTO editorial_comments (
        id, post_id, parent_comment_id, user_id, author_name, author_role, author_email, body, status, ip_hash, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      commentId,
      postId,
      parentCommentId,
      authUser?.id ?? null,
      authorName.slice(0, 100),
      authorRole.slice(0, 60),
      authorEmail.slice(0, 140),
      screening.cleanText,
      commentStatus,
      ipHash,
      now,
      now
    );

    db.prepare(
      `INSERT INTO editorial_comment_history (
        id, comment_id, post_id, action, before_body, after_body, before_status, after_status, actor_user_id, actor_name, note, created_at
      ) VALUES (?, ?, ?, ?, NULL, ?, NULL, ?, ?, ?, ?, ?)`
    ).run(
      crypto.randomUUID(),
      commentId,
      postId,
      parentCommentId ? 'dibalas' : 'dibuat',
      screening.cleanText,
      commentStatus,
      authUser?.id ?? null,
      authorName.slice(0, 100),
      parentCommentId ? `Balasan terhadap komentar ${parentRow?.author_name || ''}`.trim() : 'Komentar awal dikirim',
      now
    );

    const targetUrl = `${contentTypeRoutePrefix(normalizeContentType(post.content_type))}/${String(post.slug)}`;
    if (post.author_id && post.author_id !== authUser?.id) {
      createNotificationIdempotent(db, {
        userId: String(post.author_id),
        title: commentStatus === 'menunggu' ? 'Komentar Baru Menunggu Moderasi' : 'Komentar Baru pada Konten Anda',
        message: `${authorName} mengomentari "${String(post.title)}": "${screening.cleanText.slice(0, 100)}"`,
        category: 'Editorial',
        targetPath: targetUrl,
        eventKey: `ed-cmt:${commentId}`,
      });
    }
    if (parentRow?.user_id && parentRow.user_id !== authUser?.id && parentRow.user_id !== String(post.author_id || '')) {
      createNotificationIdempotent(db, {
        userId: String(parentRow.user_id),
        title: 'Balasan Baru atas Komentar Anda',
        message: `${authorName} membalas komentar Anda pada "${String(post.title)}": "${screening.cleanText.slice(0, 100)}"`,
        category: 'Editorial',
        targetPath: targetUrl,
        eventKey: `ed-cmt-reply:${commentId}`,
      });
    }

    res.status(201).json({
      ok: true,
      id: commentId,
      status: commentStatus,
      message:
        commentStatus === 'menunggu'
          ? 'Komentar Anda telah dikirim dan menunggu persetujuan moderator redaksi.'
          : 'Komentar Anda berhasil dipublikasikan.',
    });
  });

  app.patch('/api/public/editorial/comments/:commentId', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    const db = getDb();
    const commentId = String(req.params.commentId);
    const existing = db.prepare('SELECT * FROM editorial_comments WHERE id = ? LIMIT 1').get(commentId) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Komentar tidak ditemukan.' });
      return;
    }
    const isMod = isNationalEditorialRole(user.role) || user.role === 'koordinator_wilayah';
    if (String(existing.user_id || '') !== user.id && !isMod) {
      res.status(403).json({ error: 'Anda hanya dapat menyunting komentar Anda sendiri.', code: 403 });
      return;
    }
    if (String(existing.status) === 'dihapus') {
      res.status(410).json({ error: 'Komentar yang telah dihapus tidak dapat disunting.' });
      return;
    }
    const screening = screenCommentText(String(req.body?.body || ''));
    if (!screening.ok) {
      res.status(422).json({ error: screening.reason || 'Suntingan komentar tidak memenuhi pedoman.' });
      return;
    }
    const now = new Date().toISOString();
    db.prepare('UPDATE editorial_comments SET body = ?, edited_at = ?, updated_at = ? WHERE id = ?').run(
      screening.cleanText,
      now,
      now,
      commentId
    );
    db.prepare(
      `INSERT INTO editorial_comment_history (
        id, comment_id, post_id, action, before_body, after_body, before_status, after_status, actor_user_id, actor_name, note, created_at
      ) VALUES (?, ?, ?, 'diedit', ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      crypto.randomUUID(),
      commentId,
      String(existing.post_id),
      String(existing.body || ''),
      screening.cleanText,
      String(existing.status),
      String(existing.status),
      user.id,
      user.fullName,
      'Penyuntingan komentar oleh pengguna',
      now
    );
    res.json({ ok: true, body: screening.cleanText, editedAt: now });
  });

  app.post('/api/public/editorial/comments/:commentId/report', (req: Request, res: Response) => {
    const throttle = checkGenericThrottle(`ed-rpt:${req.ip || 'local'}`, 10, 15 * 60_000);
    if (!throttle.allowed) {
      res.status(429).json({ error: 'Terlalu banyak laporan dalam waktu singkat.' });
      return;
    }
    const db = getDb();
    const commentId = String(req.params.commentId);
    const existing = db.prepare('SELECT id, report_count, report_reasons_json FROM editorial_comments WHERE id = ? LIMIT 1').get(commentId) as
      | { id: string; report_count: number; report_reasons_json: string }
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Komentar tidak ditemukan.' });
      return;
    }
    const reason = String(req.body?.reason || 'Konten tidak pantas / spam').trim().slice(0, 200);
    const reasons = parseJsonSafe<string[]>(existing.report_reasons_json, []);
    reasons.push(reason);
    db.prepare(
      'UPDATE editorial_comments SET report_count = report_count + 1, report_reasons_json = ?, updated_at = ? WHERE id = ?'
    ).run(JSON.stringify(reasons.slice(-20)), new Date().toISOString(), commentId);
    res.json({ ok: true, message: 'Laporan komentar telah diteruskan ke moderator redaksi.' });
  });

  app.post('/api/public/editorial/:id/rating', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    const db = getDb();
    const postId = String(req.params.id);
    const post = db
      .prepare('SELECT id, status, ratings_enabled, rating_scale_max FROM blog_posts WHERE id = ? LIMIT 1')
      .get(postId) as { id: string; status: string; ratings_enabled: number; rating_scale_max: number } | undefined;
    if (!post || !isPubliclyVisibleEditorialStatus(post.status)) {
      res.status(404).json({ error: 'Konten tidak ditemukan atau belum dipublikasikan.' });
      return;
    }
    if (Number(post.ratings_enabled ?? 1) !== 1) {
      res.status(403).json({ error: 'Fitur penilaian pembaca dinonaktifkan pada konten ini.' });
      return;
    }
    const maxScale = Math.max(3, Math.min(5, Number(post.rating_scale_max || 5)));
    const ratingVal = Math.round(Number(req.body?.rating));
    if (!Number.isFinite(ratingVal) || ratingVal < 1 || ratingVal > maxScale) {
      res.status(422).json({ error: `Penilaian wajib bernilai antara 1 hingga ${maxScale}.` });
      return;
    }
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO editorial_ratings (id, post_id, user_id, rating, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(post_id, user_id) DO UPDATE SET rating = excluded.rating, updated_at = excluded.updated_at`
    ).run(crypto.randomUUID(), postId, user.id, ratingVal, now, now);

    const summary = computeRatingSummary(db, postId, user.id);
    res.json({ ok: true, ratingSummary: summary });
  });

  // ==================== INTERNAL EDITORIAL WORKSPACE (BERITA & ARTIKEL) ====================
  app.get('/api/v49/editorial', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    promoteDueEditorialPosts(db);
    const typeFilter = ['berita', 'artikel', 'opini'].includes(String(req.query.contentType || ''))
      ? String(req.query.contentType)
      : null;

    let rows: Record<string, unknown>[] = [];
    if (isNationalEditorialRole(user.role)) {
      rows = db
        .prepare(
          `SELECT * FROM blog_posts WHERE soft_deleted_at IS NULL ${typeFilter ? "AND COALESCE(content_type, 'berita') = ?" : ''} ORDER BY updated_at DESC, created_at DESC LIMIT 250`
        )
        .all(...(typeFilter ? [typeFilter] : [])) as Record<string, unknown>[];
    } else if (user.role === 'koordinator_wilayah') {
      rows = db
        .prepare(
          `SELECT * FROM blog_posts
           WHERE soft_deleted_at IS NULL AND (author_id = ? OR (province_code IS NOT NULL AND province_code = ?))
             ${typeFilter ? "AND COALESCE(content_type, 'berita') = ?" : ''}
           ORDER BY updated_at DESC, created_at DESC LIMIT 180`
        )
        .all(...(typeFilter ? [user.id, user.provinceCode || '', typeFilter] : [user.id, user.provinceCode || ''])) as Record<string, unknown>[];
    } else {
      rows = db
        .prepare(
          `SELECT * FROM blog_posts WHERE soft_deleted_at IS NULL AND author_id = ? ${typeFilter ? "AND COALESCE(content_type, 'berita') = ?" : ''} ORDER BY updated_at DESC, created_at DESC LIMIT 180`
        )
        .all(...(typeFilter ? [user.id, typeFilter] : [user.id])) as Record<string, unknown>[];
    }

    res.json({
      items: rows.map((r) => serializeEditorialRow(db, r, user, false)),
    });
  });

  app.get('/api/v49/editorial/comments', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!isNationalEditorialRole(user.role) && user.role !== 'koordinator_wilayah') {
      res.status(403).json({ error: 'Hanya redaksi/koordinator yang dapat memoderasi komentar.', code: 403 });
      return;
    }
    const db = getDb();
    const statusFilter = String(req.query.status || '').trim();
    const contentTypeFilter = String(req.query.contentType || '').trim();
    const qFilter = String(req.query.q || '').trim().toLowerCase();
    const reportedOnly = req.query.reportedOnly === '1';
    const conds: string[] = [];
    const params: string[] = [];
    if (statusFilter) {
      conds.push('c.status = ?');
      params.push(statusFilter);
    }
    if (['berita', 'artikel', 'opini'].includes(contentTypeFilter)) {
      conds.push("COALESCE(bp.content_type, 'berita') = ?");
      params.push(contentTypeFilter);
    }
    if (reportedOnly) {
      conds.push('c.report_count > 0');
    }
    if (qFilter) {
      conds.push('(LOWER(c.body) LIKE ? OR LOWER(c.author_name) LIKE ? OR LOWER(bp.title) LIKE ?)');
      const likeQ = `%${qFilter}%`;
      params.push(likeQ, likeQ, likeQ);
    }
    if (user.role === 'koordinator_wilayah' && user.provinceCode) {
      conds.push('bp.province_code = ?');
      params.push(user.provinceCode);
    }
    const rows = db
      .prepare(
        `SELECT c.*, bp.title AS post_title, bp.slug AS post_slug, bp.content_type AS post_type
         FROM editorial_comments c
         JOIN blog_posts bp ON bp.id = c.post_id
         ${conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : ''}
         ORDER BY c.report_count DESC, c.created_at DESC LIMIT 200`
      )
      .all(...params) as Record<string, unknown>[];
    res.json({
      comments: rows.map((r) => ({
        id: String(r.id),
        postId: String(r.post_id),
        postTitle: String(r.post_title),
        postSlug: String(r.post_slug),
        postType: String(r.post_type || 'berita'),
        parentCommentId: r.parent_comment_id ? String(r.parent_comment_id) : null,
        authorName: String(r.author_name),
        authorRole: String(r.author_role),
        body: String(r.body),
        status: String(r.status),
        reportCount: Number(r.report_count || 0),
        reportReasons: parseJsonSafe<string[]>(r.report_reasons_json, []),
        moderatedBy: r.moderated_by ? String(r.moderated_by) : null,
        moderationNote: String(r.moderation_note || ''),
        editedAt: r.edited_at ? String(r.edited_at) : null,
        deletedBy: r.deleted_by ? String(r.deleted_by) : null,
        deletedReason: String(r.deleted_reason || ''),
        createdAt: String(r.created_at),
      })),
    });
  });

  app.get('/api/v49/editorial/comments/:commentId/history', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!isNationalEditorialRole(user.role) && user.role !== 'koordinator_wilayah') {
      res.status(403).json({ error: 'Hanya redaksi/koordinator yang dapat melihat riwayat audit komentar.', code: 403 });
      return;
    }
    const db = getDb();
    const commentId = String(req.params.commentId);
    const comment = db.prepare('SELECT id, post_id, author_name, body, status, created_at FROM editorial_comments WHERE id = ? LIMIT 1').get(commentId) as Record<string, unknown> | undefined;
    if (!comment) {
      res.status(404).json({ error: 'Komentar tidak ditemukan.' });
      return;
    }
    const history = db
      .prepare('SELECT * FROM editorial_comment_history WHERE comment_id = ? ORDER BY created_at DESC LIMIT 60')
      .all(commentId) as Record<string, unknown>[];
    res.json({
      comment,
      history: history.map((h) => ({
        id: String(h.id),
        action: String(h.action),
        beforeBody: h.before_body ? String(h.before_body) : null,
        afterBody: h.after_body ? String(h.after_body) : null,
        beforeStatus: h.before_status ? String(h.before_status) : null,
        afterStatus: h.after_status ? String(h.after_status) : null,
        actorName: String(h.actor_name),
        note: String(h.note || ''),
        createdAt: String(h.created_at),
      })),
    });
  });

  app.patch('/api/v49/editorial/comments/:commentId', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!isNationalEditorialRole(user.role) && user.role !== 'koordinator_wilayah') {
      res.status(403).json({ error: 'Tidak memiliki izin memoderasi komentar.', code: 403 });
      return;
    }
    const db = getDb();
    const commentId = String(req.params.commentId);
    const existing = db.prepare('SELECT id, post_id, body, status FROM editorial_comments WHERE id = ? LIMIT 1').get(commentId) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Komentar tidak ditemukan.' });
      return;
    }
    const nextStatus = String(req.body?.status || '').trim();
    if (!['menunggu', 'diterbitkan', 'disembunyikan', 'dihapus'].includes(nextStatus)) {
      res.status(422).json({ error: 'Status moderasi komentar tidak valid.' });
      return;
    }
    const note = String(req.body?.moderationNote || '').trim().slice(0, 300);
    const now = new Date().toISOString();
    const deletedBy = nextStatus === 'dihapus' ? user.fullName : null;
    const deletedReason = nextStatus === 'dihapus' ? note || 'Dihapus oleh moderator redaksi' : '';
    db.prepare(
      'UPDATE editorial_comments SET status = ?, moderated_by = ?, moderation_note = ?, deleted_by = COALESCE(?, deleted_by), deleted_reason = CASE WHEN ? = \'dihapus\' THEN ? ELSE deleted_reason END, updated_at = ? WHERE id = ?'
    ).run(nextStatus, user.fullName, note, deletedBy, nextStatus, deletedReason, now, commentId);

    db.prepare(
      `INSERT INTO editorial_comment_history (
        id, comment_id, post_id, action, before_body, after_body, before_status, after_status, actor_user_id, actor_name, note, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      crypto.randomUUID(),
      commentId,
      String(existing.post_id),
      nextStatus === 'dihapus' ? 'dihapus' : nextStatus === 'disembunyikan' ? 'disembunyikan' : 'dimoderasi',
      String(existing.body || ''),
      String(existing.body || ''),
      String(existing.status || ''),
      nextStatus,
      user.id,
      user.fullName,
      note || `Status diubah menjadi ${nextStatus}`,
      now
    );

    writeAuditLog(db, user, 'MODERATE_EDITORIAL_COMMENT', 'editorial_comments', commentId, 'berhasil', nextStatus);
    res.json({ ok: true, status: nextStatus });
  });

  app.get('/api/v49/editorial/calendar', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const posts = db
      .prepare(
        `SELECT id, slug, title, COALESCE(content_type, 'berita') AS content_type, status, category, author_name, province_code,
                scheduled_publish_at, published_at, event_date, created_at
         FROM blog_posts WHERE soft_deleted_at IS NULL ORDER BY COALESCE(scheduled_publish_at, published_at, created_at) DESC LIMIT 200`
      )
      .all() as Record<string, unknown>[];
    const announcements = db
      .prepare(
        `SELECT id, slug, title, status, priority, scheduled_at, published_at, expires_at
         FROM announcements WHERE soft_deleted_at IS NULL ORDER BY COALESCE(scheduled_at, published_at) DESC LIMIT 100`
      )
      .all() as Record<string, unknown>[];
    const unified = buildUnifiedCalendarSnapshot(db, { user: req.authUser! });
    const events = unified.items.filter((i) => i.source === 'calendar_events').map((i) => i.raw || i);

    res.json({
      editorialItems: posts.map((p) => ({
        id: String(p.id),
        slug: String(p.slug),
        title: String(p.title),
        contentType: String(p.content_type || 'berita'),
        status: normalizeEditorialStatus(p.status),
        category: String(p.category || ''),
        authorName: String(p.author_name || ''),
        provinceName: p.province_code ? PROVINCE_BY_CODE.get(String(p.province_code))?.name ?? null : 'Nasional',
        date: String(p.scheduled_publish_at || p.published_at || p.event_date || p.created_at),
        scheduledPublishAt: p.scheduled_publish_at ? String(p.scheduled_publish_at) : null,
        publishedAt: p.published_at ? String(p.published_at) : null,
      })),
      announcements,
      organizationEvents: events,
      unifiedItems: unified.items,
      countsBySource: unified.countsBySource,
    });
  });

  app.get('/api/v49/editorial/analytics', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!isNationalEditorialRole(user.role) && user.role !== 'koordinator_wilayah') {
      res.status(403).json({ error: 'Akses statistik konten memerlukan peran pengurus/sekretariat/koordinator.', code: 403 });
      return;
    }
    const db = getDb();
    const posts = db.prepare('SELECT * FROM blog_posts ORDER BY views_count DESC, published_at DESC').all() as Record<string, unknown>[];
    const serialized = posts.map((p) => serializeEditorialRow(db, p, user, false));

    const newsItems = serialized.filter((i) => i.contentType === 'berita');
    const articleItems = serialized.filter((i) => i.contentType === 'artikel');
    const opinionItems = serialized.filter((i) => i.contentType === 'opini');
    const totalViews = serialized.reduce((sum, i) => sum + i.viewsCount, 0);
    const totalUniqueVisitors = serialized.reduce((sum, i) => sum + i.uniqueVisitorsCount, 0);
    const totalRatings = serialized.reduce((sum, i) => sum + i.ratingSummary.count, 0);
    const weightedRatingSum = serialized.reduce((sum, i) => sum + i.ratingSummary.average * i.ratingSummary.count, 0);
    const avgRating = totalRatings > 0 ? Math.round((weightedRatingSum / totalRatings) * 10) / 10 : 0;

    const statusCounts: Record<string, number> = {};
    const categoryCounts: Record<string, number> = {};
    const provinceCounts: Record<string, { name: string; count: number; views: number }> = {};
    const authorMap = new Map<string, { name: string; count: number; views: number }>();

    for (const item of serialized) {
      statusCounts[item.status] = (statusCounts[item.status] || 0) + 1;
      if (item.category) categoryCounts[item.category] = (categoryCounts[item.category] || 0) + 1;
      const pKey = item.provinceCode || 'NAS';
      const pEntry = provinceCounts[pKey] || { name: item.provinceName || 'Nasional', count: 0, views: 0 };
      pEntry.count += 1;
      pEntry.views += item.viewsCount;
      provinceCounts[pKey] = pEntry;

      const aKey = item.authorName || 'Redaksi';
      const aEntry = authorMap.get(aKey) || { name: aKey, count: 0, views: 0 };
      aEntry.count += 1;
      aEntry.views += item.viewsCount;
      authorMap.set(aKey, aEntry);
    }

    const commentStats = db
      .prepare('SELECT status, COUNT(*) AS c FROM editorial_comments GROUP BY status')
      .all() as { status: string; c: number }[];
    const commentsByStatus: Record<string, number> = {};
    for (const cs of commentStats) {
      commentsByStatus[cs.status] = Number(cs.c || 0);
    }

    const formTotals = db
      .prepare(
        `SELECT
           (SELECT COUNT(*) FROM dynamic_forms WHERE COALESCE(is_archived, 0) = 0) AS active_forms,
           (SELECT COUNT(*) FROM dynamic_form_submissions) AS total_submissions`
      )
      .get() as { active_forms: number; total_submissions: number };

    const galleryStats = db
      .prepare(
        `SELECT COUNT(*) AS total_items, COALESCE(SUM(download_count), 0) AS total_downloads
         FROM curated_gallery WHERE COALESCE(is_archived, 0) = 0`
      )
      .get() as { total_items: number; total_downloads: number };

    res.json({
      summary: {
        totalPosts: serialized.length,
        newsCount: newsItems.length,
        articleCount: articleItems.length,
        opinionCount: opinionItems.length,
        publishedCount: serialized.filter((i) => isPubliclyVisibleEditorialStatus(i.status)).length,
        pendingReviewCount: serialized.filter((i) => ['pemeriksaan_wilayah', 'pemeriksaan_nasional', 'diajukan'].includes(i.status)).length,
        totalViews,
        totalUniqueVisitors,
        avgRating,
        totalRatings,
        totalComments: Object.values(commentsByStatus).reduce((a, b) => a + b, 0),
        pendingComments: commentsByStatus.menunggu || 0,
        activeForms: Number(formTotals?.active_forms || 0),
        formSubmissions: Number(formTotals?.total_submissions || 0),
        galleryItems: Number(galleryStats?.total_items || 0),
        galleryDownloads: Number(galleryStats?.total_downloads || 0),
      },
      statusCounts,
      categoryCounts,
      commentsByStatus,
      topViewed: [...serialized].sort((a, b) => b.viewsCount - a.viewsCount).slice(0, 8),
      topRated: [...serialized]
        .filter((i) => i.ratingSummary.count > 0)
        .sort((a, b) => b.ratingSummary.average - a.ratingSummary.average || b.ratingSummary.count - a.ratingSummary.count)
        .slice(0, 8),
      provinces: Object.entries(provinceCounts).map(([code, v]) => ({ code, ...v })).sort((a, b) => b.count - a.count),
      authors: Array.from(authorMap.values()).sort((a, b) => b.count - a.count || b.views - a.views).slice(0, 12),
    });
  });

  app.get('/api/v49/media-library', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    if (!['super_admin', 'wakil_super_admin', 'sekretariat_nasional', 'pengurus_nasional', 'koordinator_wilayah', 'duta'].includes(user.role)) {
      res.status(403).json({ error: 'Akses Pustaka Media ditolak.', code: 403 });
      return;
    }
    const files = (
      isNationalEditorialRole(user.role)
        ? db
            .prepare(
              `SELECT sf.*, u.full_name AS uploader_name
               FROM stored_files sf
               LEFT JOIN users u ON u.id = sf.uploaded_by
               WHERE sf.is_archived = 0 AND sf.module IN ('editorial_media', 'curated_gallery', 'public_media', 'pengumuman', 'blog_media')
               ORDER BY sf.created_at DESC LIMIT 200`
            )
            .all()
        : db
            .prepare(
              `SELECT sf.*, u.full_name AS uploader_name
               FROM stored_files sf
               LEFT JOIN users u ON u.id = sf.uploaded_by
               WHERE sf.is_archived = 0 AND sf.module IN ('editorial_media', 'curated_gallery', 'public_media', 'pengumuman', 'blog_media')
                 AND sf.uploaded_by = ?
               ORDER BY sf.created_at DESC LIMIT 120`
            )
            .all(user.id)
    ) as Record<string, unknown>[];

    const galleryRows = db.prepare('SELECT id, title, image_url, private_file_id, file_id FROM curated_gallery WHERE COALESCE(is_archived, 0) = 0 LIMIT 200').all() as Record<string, unknown>[];
    const postRows = db.prepare('SELECT id, title, thumbnail_url, og_image_url, supporting_gallery_json, body_markdown FROM blog_posts LIMIT 200').all() as Record<string, unknown>[];

    const items = files.map((f) => {
      const fid = String(f.id);
      const usedInPosts = postRows
        .filter((p) =>
          String(p.thumbnail_url || '').includes(fid) ||
          String(p.og_image_url || '').includes(fid) ||
          String(p.supporting_gallery_json || '').includes(fid) ||
          String(p.body_markdown || '').includes(fid)
        )
        .map((p) => ({ id: String(p.id), title: String(p.title) }));
      const usedInGallery = galleryRows
        .filter((g) => String(g.private_file_id || '') === fid || String(g.file_id || '') === fid || String(g.image_url || '').includes(fid))
        .map((g) => ({ id: String(g.id), title: String(g.title) }));
      return {
        id: fid,
        fileName: String(f.original_name),
        mimeType: String(f.mime_type),
        sizeBytes: Number(f.size_bytes || 0),
        module: String(f.module),
        uploaderName: String(f.uploader_name || 'Pengguna'),
        viewUrl: `/api/v49/media-library/file/${fid}`,
        usedInPosts,
        usedInGallery,
        createdAt: String(f.created_at),
      };
    });

    res.json({ items });
  });

  app.post('/api/v49/media-library/upload', requireAuth, mediaUpload.single('file'), (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!['super_admin', 'wakil_super_admin', 'sekretariat_nasional', 'pengurus_nasional', 'koordinator_wilayah', 'duta'].includes(user.role)) {
      res.status(403).json({ error: 'Tidak memiliki izin mengunggah media.', code: 403 });
      return;
    }
    if (!req.file) {
      res.status(422).json({ error: 'Pilih file gambar (PNG, JPG, WebP) atau PDF.' });
      return;
    }
    const magic = inspectFileMagicBytes(req.file.buffer, req.file.mimetype, req.file.originalname, { allowOfficeDocs: false, allowVideo: true });
    if (!magic.valid || !['image/png', 'image/jpeg', 'image/webp', 'application/pdf', 'video/mp4', 'video/webm'].includes(magic.detectedMime)) {
      res.status(422).json({ error: magic.reason || 'Format berkas media tidak didukung.' });
      return;
    }
    const db = getDb();
    const fileId = crypto.randomUUID();
    const ext = path.extname(req.file.originalname || '').replace(/[^a-zA-Z0-9.]/g, '').slice(0, 12) || '.bin';
    const storedName = `${fileId}${ext}`;
    fs.mkdirSync(PRIVATE_STORAGE_DIR, { recursive: true });
    fs.writeFileSync(path.join(PRIVATE_STORAGE_DIR, storedName), req.file.buffer);
    const checksum = crypto.createHash('sha256').update(req.file.buffer).digest('hex');
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO stored_files (id, original_name, stored_name, mime_type, size_bytes, checksum_sha256, module, uploaded_by, is_archived, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 'editorial_media', ?, 0, ?)`
    ).run(fileId, req.file.originalname, storedName, magic.detectedMime, req.file.size, checksum, user.id, now);
    writeAuditLog(db, user, 'UPLOAD_EDITORIAL_MEDIA', 'stored_files', fileId, 'berhasil', req.file.originalname);
    res.status(201).json({
      ok: true,
      fileId,
      originalName: req.file.originalname,
      mimeType: magic.detectedMime,
      sizeBytes: req.file.size,
      viewUrl: `/api/v49/media-library/file/${fileId}`,
    });
  });

  app.get('/api/v49/media-library/file/:fileId', (req: Request, res: Response) => {
    const db = getDb();
    const fileId = String(req.params.fileId || '').trim();
    const sf = db
      .prepare("SELECT original_name, stored_name, mime_type, module FROM stored_files WHERE id = ? AND is_archived = 0 LIMIT 1")
      .get(fileId) as { original_name: string; stored_name: string; mime_type: string; module: string } | undefined;
    if (!sf) {
      res.status(404).json({ error: 'Berkas media tidak ditemukan.' });
      return;
    }
    // Allow public rendering only if module is editorial_media / public_media / pengumuman OR authenticated user
    const optAuth = resolveOptionalAuth(req as AuthenticatedRequest, res);
    if (!optAuth?.user && !['editorial_media', 'public_media', 'pengumuman'].includes(sf.module)) {
      res.status(401).json({ error: 'Autentikasi diperlukan untuk melihat berkas media ini.' });
      return;
    }
    const fullPath = path.resolve(PRIVATE_STORAGE_DIR, path.basename(sf.stored_name));
    if (!fullPath.startsWith(PRIVATE_STORAGE_DIR + path.sep) || !fs.existsSync(fullPath)) {
      res.status(404).json({ error: 'Berkas fisik tidak ditemukan.' });
      return;
    }
    res.setHeader('Content-Type', sf.mime_type || 'application/octet-stream');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    fs.createReadStream(fullPath).pipe(res);
  });

  app.delete('/api/v49/media-library/:fileId', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const fileId = String(req.params.fileId || '').trim();
    const sf = db
      .prepare('SELECT id, original_name, uploaded_by, module, is_archived, soft_deleted_at FROM stored_files WHERE id = ? LIMIT 1')
      .get(fileId) as { id: string; original_name: string; uploaded_by: string; module: string; is_archived: number; soft_deleted_at: string | null } | undefined;
    if (!sf || sf.soft_deleted_at) {
      res.status(404).json({ error: 'Berkas media tidak ditemukan.' });
      return;
    }
    const isAdminOrEditorial = isNationalEditorialRole(user.role);
    if (!isAdminOrEditorial && sf.uploaded_by !== user.id) {
      res.status(403).json({ error: 'Anda tidak memiliki izin menghapus berkas media milik pengguna lain.', code: 403 });
      return;
    }

    const usedInPosts = db
      .prepare(
        `SELECT id, title FROM blog_posts
         WHERE soft_deleted_at IS NULL
           AND (COALESCE(thumbnail_url, '') LIKE ? OR COALESCE(og_image_url, '') LIKE ? OR COALESCE(supporting_gallery_json, '') LIKE ? OR COALESCE(body_markdown, '') LIKE ?)`
      )
      .all(`%${fileId}%`, `%${fileId}%`, `%${fileId}%`, `%${fileId}%`) as Array<{ id: string; title: string }>;
    const usedInGallery = db
      .prepare(
        `SELECT id, title FROM curated_gallery
         WHERE COALESCE(is_archived, 0) = 0 AND soft_deleted_at IS NULL
           AND (private_file_id = ? OR file_id = ? OR COALESCE(image_url, '') LIKE ?)`
      )
      .all(fileId, fileId, `%${fileId}%`) as Array<{ id: string; title: string }>;
    const usedInPrograms = db
      .prepare('SELECT id, name AS title FROM flagship_programs WHERE soft_deleted_at IS NULL AND logo_file_id = ?')
      .all(fileId) as Array<{ id: string; title: string }>;
    const usedInAnnouncements = db
      .prepare('SELECT id, title FROM announcements WHERE soft_deleted_at IS NULL AND (image_file_id = ? OR attachment_file_id = ?)')
      .all(fileId, fileId) as Array<{ id: string; title: string }>;

    const references = [
      ...usedInPosts.map((r) => ({ type: 'editorial', ...r })),
      ...usedInGallery.map((r) => ({ type: 'galeri', ...r })),
      ...usedInPrograms.map((r) => ({ type: 'program', ...r })),
      ...usedInAnnouncements.map((r) => ({ type: 'pengumuman', ...r })),
    ];

    if (references.length > 0 && req.query.force !== '1') {
      res.status(409).json({
        error: `Media ini masih digunakan pada ${references.length} entitas aktif. Lepaskan tautan atau gunakan penghapusan paksa jika yakin.`,
        references,
      });
      return;
    }

    const now = new Date().toISOString();
    const reason = String((req.body ?? {}).reason || 'Dihapus melalui Pustaka Media ke Pusat Sampah').trim();
    db.prepare(
      'UPDATE stored_files SET is_archived = 1, soft_deleted_at = ?, soft_deleted_by = ?, soft_deleted_reason = ? WHERE id = ?'
    ).run(now, user.fullName, reason.slice(0, 240), fileId);

    writeAuditLog(db, user, 'DELETE_MEDIA_LIBRARY_FILE', 'stored_files', fileId, 'berhasil', sf.original_name);
    res.json({ ok: true, id: fileId, softDeletedAt: now, references });
  });

  app.post('/api/v49/editorial', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!['super_admin', 'wakil_super_admin', 'sekretariat_nasional', 'pengurus_nasional', 'koordinator_wilayah', 'duta'].includes(user.role)) {
      res.status(403).json({ error: 'Tidak memiliki izin membuat berita atau artikel.', code: 403 });
      return;
    }
    const b = req.body ?? {};
    const rawCT = String(b.contentType || '').trim().toLowerCase();
    const isExtendedArtikelKind = ['analisis', 'edukasi', 'ulasan'].includes(rawCT);
    const contentType: EditorialContentType = isExtendedArtikelKind ? 'artikel' : normalizeContentType(b.contentType);
    const resolvedArticleKind = String(
      b.articleKind || (isExtendedArtikelKind ? rawCT : contentType === 'opini' ? 'opini' : 'edukasi')
    );
    const promoContentType = isExtendedArtikelKind ? rawCT : contentType;
    const title = String(b.title || '').trim();
    const body = String(b.bodyMarkdown || b.content || '').trim();
    if (!title || body.length < 20) {
      res.status(422).json({ error: 'Judul dan isi konten (min. 20 karakter) wajib diisi.' });
      return;
    }

    const db = getDb();
    const idPrefix = contentType === 'artikel' ? 'art' : contentType === 'opini' ? 'opn' : 'brt';
    const id = `${idPrefix}-${crypto.randomUUID().slice(0, 8)}`;
    const baseSlug = toSlug(String(b.slug || title), contentType);
    const existingSlug =
      db.prepare('SELECT id FROM blog_posts WHERE slug = ? LIMIT 1').get(baseSlug) ||
      db.prepare('SELECT post_id FROM blog_slug_redirects WHERE old_slug = ? LIMIT 1').get(baseSlug);
    const slug = existingSlug ? `${baseSlug}-${crypto.randomBytes(2).toString('hex')}` : baseSlug;

    const isNational = isNationalEditorialRole(user.role);
    const rawRequested = normalizeEditorialStatus(b.status || (isNational ? 'diterbitkan' : 'diajukan'));
    if (!isNational && ['disetujui', 'terjadwal', 'diterbitkan', 'dikoreksi'].includes(rawRequested)) {
      res.status(403).json({ error: 'Duta dan Koordinator Wilayah harus mengajukan konten melalui persetujuan berjenjang.', code: 403 });
      return;
    }

    const provinceCode = b.provinceCode ? String(b.provinceCode) : user.provinceCode || null;
    const hasProvinceKorwil = provinceCode
      ? Boolean(db.prepare("SELECT 1 FROM users WHERE role = 'koordinator_wilayah' AND province_code = ? AND account_status = 'aktif' LIMIT 1").get(provinceCode))
      : false;

    let finalStatus: EditorialStatus = rawRequested;
    let approvalStage = 'selesai';
    if (rawRequested === 'draft') {
      finalStatus = 'draft';
      approvalStage = 'draft';
    } else if (!isNational || rawRequested === 'diajukan' || rawRequested === 'pemeriksaan_wilayah' || rawRequested === 'pemeriksaan_nasional') {
      if (user.role === 'duta' && hasProvinceKorwil) {
        finalStatus = 'pemeriksaan_wilayah';
        approvalStage = 'menunggu_korwil';
      } else if (!isNational || rawRequested === 'pemeriksaan_nasional') {
        finalStatus = 'pemeriksaan_nasional';
        approvalStage = 'menunggu_nasional';
      }
    }

    const scheduledAt = finalStatus === 'terjadwal' && b.scheduledPublishAt ? String(b.scheduledPublishAt) : null;
    if (finalStatus === 'terjadwal' && !scheduledAt) {
      res.status(422).json({ error: 'Waktu jadwal publikasi wajib ditentukan untuk status Terjadwal.' });
      return;
    }

    const tags = Array.isArray(b.tags)
      ? b.tags.map((t: unknown) => String(t || '').trim()).filter(Boolean)
      : String(b.tags || '').split(',').map((t) => t.trim()).filter(Boolean);
    const supportingGallery = Array.isArray(b.supportingGallery)
      ? b.supportingGallery.filter((g: unknown) => Boolean(g && typeof g === 'object' && (g as { url?: string }).url)).slice(0, 12)
      : [];
    const interviewees = Array.isArray(b.interviewees)
      ? b.interviewees.map((s: unknown) => String(s || '').trim()).filter(Boolean)
      : String(b.interviewees || '').split(/[\n,]/).map((s) => s.trim()).filter(Boolean);
    const interviewQuotes = Array.isArray(b.interviewQuotes)
      ? b.interviewQuotes.filter((q: unknown) => Boolean(q && typeof q === 'object' && (q as { quote?: string }).quote))
      : [];
    const supportingDocRefs = Array.isArray(b.supportingDocRefs)
      ? b.supportingDocRefs.map((s: unknown) => String(s || '').trim()).filter(Boolean)
      : String(b.supportingDocRefs || '').split(/[\n,]/).map((s) => s.trim()).filter(Boolean);

    const readingMinutes = calculateReadingMinutes(body);
    const now = new Date().toISOString();

    db.prepare(
      `INSERT INTO blog_posts (
        id, slug, content_type, title, subtitle, category, excerpt, body_markdown, thumbnail_url, og_image_url,
        seo_title, seo_description, focus_keyword, tags_json, supporting_gallery_json, photo_caption, photo_source,
        event_location, event_date, reporter_name, editor_reviewer_name, fact_check_notes,
        interviewees_json, interview_quotes_json, supporting_doc_refs_json, source_references,
        who_text, what_text, when_text, where_text, why_text, how_text,
        bibliography, article_kind, author_bio, is_featured, comments_enabled, ratings_enabled, rating_scale_max,
        reading_minutes, program_slug, written_at,
        author_id, author_name, proposer_role, approval_stage, status, scheduled_publish_at, published_at, province_code, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      slug,
      contentType,
      title,
      String(b.subtitle || '').trim(),
      String(b.category || (contentType === 'artikel' ? 'Edukasi & Tata Kelola' : contentType === 'opini' ? 'Opini Pelajar' : 'Kegiatan Nasional')),
      String(b.excerpt || body.replace(/[#>*_`-]/g, '').slice(0, 180)),
      body,
      String(b.thumbnailUrl || b.coverImageUrl || ''),
      String(b.ogImageUrl || b.thumbnailUrl || b.coverImageUrl || ''),
      String(b.seoTitle || title),
      String(b.seoDescription || b.excerpt || body.slice(0, 155)),
      String(b.focusKeyword || ''),
      JSON.stringify(tags),
      JSON.stringify(supportingGallery),
      String(b.photoCaption || ''),
      String(b.photoSource || ''),
      String(b.eventLocation || ''),
      String(b.eventDate || ''),
      String(b.reporterName || user.fullName),
      String(b.editorReviewerName || ''),
      String(b.factCheckNotes || ''),
      JSON.stringify(interviewees),
      JSON.stringify(interviewQuotes),
      JSON.stringify(supportingDocRefs),
      String(b.sourceReferences || ''),
      String(b.whoText || ''),
      String(b.whatText || ''),
      String(b.whenText || ''),
      String(b.whereText || ''),
      String(b.whyText || ''),
      String(b.howText || ''),
      String(b.bibliography || ''),
      resolvedArticleKind,
      String(b.authorBio || ''),
      isNational && b.isFeatured ? 1 : 0,
      b.commentsEnabled === false ? 0 : 1,
      b.ratingsEnabled === false ? 0 : 1,
      5,
      readingMinutes,
      String(b.programSlug || ''),
      b.writtenAt ? String(b.writtenAt) : now,
      user.id,
      user.fullName,
      user.role,
      approvalStage,
      finalStatus,
      scheduledAt,
      finalStatus === 'diterbitkan' ? now : null,
      provinceCode,
      now,
      now
    );

    recordRevisionSnapshot(db, id, user, `Membuat ${contentType}: ${title} (${finalStatus})`);
    db.prepare(
      `INSERT INTO blog_post_history (id, post_id, action, status_after, actor_user_id, actor_name, note, created_at)
       VALUES (?, ?, 'dibuat', ?, ?, ?, ?, ?)`
    ).run(crypto.randomUUID(), id, finalStatus, user.id, user.fullName, title, now);
    db.prepare(
      `INSERT INTO blog_approval_history (id, post_id, stage, decision, actor_user_id, actor_name, actor_role, note, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(crypto.randomUUID(), id, approvalStage, finalStatus === 'draft' ? 'simpan_draf' : 'ajukan', user.id, user.fullName, user.role, `${contentType}: ${title}`, now);

    const cLabel = contentTypeTitleLabel(contentType);
    if (approvalStage === 'menunggu_korwil' && provinceCode) {
      const korwils = db
        .prepare("SELECT id FROM users WHERE role = 'koordinator_wilayah' AND province_code = ? AND account_status = 'aktif'")
        .all(provinceCode) as { id: string }[];
      for (const k of korwils) {
        createNotificationIdempotent(db, {
          userId: k.id,
          title: `${cLabel} Duta Menunggu Pemeriksaan Wilayah`,
          message: `${user.fullName} mengajukan "${title}" untuk verifikasi Koordinator Wilayah.`,
          category: 'Persetujuan',
          targetPath: '/persetujuan',
          eventKey: `ed-kw:${id}:${k.id}`,
        });
      }
    } else if (approvalStage === 'menunggu_nasional') {
      const nats = db
        .prepare("SELECT id FROM users WHERE role IN ('super_admin', 'wakil_super_admin', 'sekretariat_nasional') AND account_status = 'aktif'")
        .all() as { id: string }[];
      for (const n of nats) {
        createNotificationIdempotent(db, {
          userId: n.id,
          title: `${cLabel} Menunggu Pemeriksaan Nasional`,
          message: `${user.fullName} mengajukan "${title}" ke tahap persetujuan Super Admin & Sekretariat Nasional.`,
          category: 'Persetujuan',
          targetPath: '/persetujuan',
          eventKey: `ed-nat:${id}:${n.id}`,
        });
      }
    }

    if (finalStatus === 'diterbitkan') {
      dispatchAutomationEvent(
        db,
        'publication.published',
        id,
        { title, contentType: promoContentType, authorName: user.fullName },
        `pub:${id}:${now.slice(0, 16)}`
      );
    }

    writeAuditLog(db, user, 'CREATE_EDITORIAL', 'blog_posts', id, 'berhasil', `${promoContentType}:${finalStatus}`);
    res.status(201).json({ ok: true, id, slug, contentType: promoContentType, articleKind: resolvedArticleKind, status: finalStatus, approvalStage });
  });

  app.patch('/api/v49/editorial/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    const db = getDb();
    const id = String(req.params.id);
    const existing = db.prepare('SELECT * FROM blog_posts WHERE id = ? LIMIT 1').get(id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Konten tidak ditemukan.' });
      return;
    }
    const isNational = isNationalEditorialRole(user.role);
    const curStatus = normalizeEditorialStatus(existing.status, existing.approval_stage);
    const isOwnEditable = existing.author_id === user.id && ['draft', 'revisi', 'diajukan', 'pemeriksaan_wilayah', 'pemeriksaan_nasional'].includes(curStatus);
    if (!isNational && !isOwnEditable) {
      res.status(403).json({ error: 'Tidak memiliki izin memperbarui konten ini.', code: 403 });
      return;
    }

    const b = req.body ?? {};
    const contentType: EditorialContentType =
      b.contentType !== undefined ? normalizeContentType(b.contentType) : normalizeContentType(existing.content_type);

    let nextStatus: EditorialStatus =
      b.status !== undefined ? normalizeEditorialStatus(b.status) : curStatus;

    if (!isNational && ['disetujui', 'terjadwal', 'diterbitkan', 'dikoreksi'].includes(nextStatus)) {
      res.status(403).json({ error: 'Penulis wilayah tidak dapat menerbitkan konten langsung tanpa persetujuan nasional.', code: 403 });
      return;
    }

    const provinceCode =
      b.provinceCode === undefined
        ? (existing.province_code as string | null)
        : b.provinceCode
        ? String(b.provinceCode)
        : null;
    const hasProvinceKorwil = provinceCode
      ? Boolean(db.prepare("SELECT 1 FROM users WHERE role = 'koordinator_wilayah' AND province_code = ? AND account_status = 'aktif' LIMIT 1").get(provinceCode))
      : false;

    let nextStage = String(existing.approval_stage || 'selesai');
    if (nextStatus === 'draft') {
      nextStage = 'draft';
    } else if (nextStatus === 'diajukan' || nextStatus === 'pemeriksaan_wilayah' || nextStatus === 'pemeriksaan_nasional') {
      if (user.role === 'duta' && hasProvinceKorwil && nextStatus !== 'pemeriksaan_nasional') {
        nextStatus = 'pemeriksaan_wilayah';
        nextStage = 'menunggu_korwil';
      } else if (!isNational || nextStatus === 'pemeriksaan_nasional') {
        nextStatus = 'pemeriksaan_nasional';
        nextStage = 'menunggu_nasional';
      }
    } else if (['diterbitkan', 'dikoreksi', 'disetujui'].includes(nextStatus)) {
      nextStage = 'selesai';
    }

    const scheduledAt =
      nextStatus === 'terjadwal'
        ? String(b.scheduledPublishAt || existing.scheduled_publish_at || '')
        : null;
    if (nextStatus === 'terjadwal' && !scheduledAt) {
      res.status(422).json({ error: 'Tanggal jadwal tayang wajib diisi untuk status Terjadwal.' });
      return;
    }

    let nextSlug = String(existing.slug);
    if (b.slug !== undefined && String(b.slug).trim()) {
      const candidate = toSlug(String(b.slug), contentType);
      const conflict = db.prepare('SELECT id FROM blog_posts WHERE slug = ? AND id != ? LIMIT 1').get(candidate, id);
      if (conflict) {
        res.status(422).json({ error: `Slug URL "${candidate}" sudah dipakai konten lain.` });
        return;
      }
      nextSlug = candidate;
    }

    const now = new Date().toISOString();
    if (nextSlug !== String(existing.slug)) {
      db.prepare('INSERT OR REPLACE INTO blog_slug_redirects (old_slug, post_id, new_slug, created_at) VALUES (?, ?, ?, ?)').run(
        String(existing.slug),
        id,
        nextSlug,
        now
      );
    }

    const bodyText = b.bodyMarkdown !== undefined ? String(b.bodyMarkdown).trim() : String(existing.body_markdown || '');
    const readingMinutes = calculateReadingMinutes(bodyText);
    const nextPublishedAt =
      nextStatus === 'diterbitkan' || nextStatus === 'dikoreksi'
        ? existing.published_at
          ? String(existing.published_at)
          : now
        : (existing.published_at as string | null);

    const tags =
      b.tags !== undefined
        ? JSON.stringify(
            Array.isArray(b.tags)
              ? b.tags.map((t: unknown) => String(t || '').trim()).filter(Boolean)
              : String(b.tags || '').split(',').map((t) => t.trim()).filter(Boolean)
          )
        : null;
    const supportingGallery =
      b.supportingGallery !== undefined
        ? JSON.stringify(
            Array.isArray(b.supportingGallery)
              ? b.supportingGallery.filter((g: unknown) => Boolean(g && typeof g === 'object' && (g as { url?: string }).url)).slice(0, 12)
              : []
          )
        : null;
    const interviewees =
      b.interviewees !== undefined
        ? JSON.stringify(
            Array.isArray(b.interviewees)
              ? b.interviewees.map((s: unknown) => String(s || '').trim()).filter(Boolean)
              : String(b.interviewees || '').split(/[\n,]/).map((s) => s.trim()).filter(Boolean)
          )
        : null;
    const interviewQuotes =
      b.interviewQuotes !== undefined
        ? JSON.stringify(
            Array.isArray(b.interviewQuotes)
              ? b.interviewQuotes.filter((q: unknown) => Boolean(q && typeof q === 'object' && (q as { quote?: string }).quote))
              : []
          )
        : null;
    const supportingDocRefs =
      b.supportingDocRefs !== undefined
        ? JSON.stringify(
            Array.isArray(b.supportingDocRefs)
              ? b.supportingDocRefs.map((s: unknown) => String(s || '').trim()).filter(Boolean)
              : String(b.supportingDocRefs || '').split(/[\n,]/).map((s) => s.trim()).filter(Boolean)
          )
        : null;

    db.prepare(
      `UPDATE blog_posts SET
        slug = ?,
        content_type = ?,
        title = COALESCE(?, title),
        subtitle = COALESCE(?, subtitle),
        category = COALESCE(?, category),
        excerpt = COALESCE(?, excerpt),
        body_markdown = ?,
        thumbnail_url = COALESCE(?, thumbnail_url),
        og_image_url = COALESCE(?, og_image_url),
        seo_title = COALESCE(?, seo_title),
        seo_description = COALESCE(?, seo_description),
        focus_keyword = COALESCE(?, focus_keyword),
        tags_json = COALESCE(?, tags_json),
        supporting_gallery_json = COALESCE(?, supporting_gallery_json),
        photo_caption = COALESCE(?, photo_caption),
        photo_source = COALESCE(?, photo_source),
        event_location = COALESCE(?, event_location),
        event_date = COALESCE(?, event_date),
        reporter_name = COALESCE(?, reporter_name),
        editor_reviewer_name = COALESCE(?, editor_reviewer_name),
        fact_check_notes = COALESCE(?, fact_check_notes),
        interviewees_json = COALESCE(?, interviewees_json),
        interview_quotes_json = COALESCE(?, interview_quotes_json),
        supporting_doc_refs_json = COALESCE(?, supporting_doc_refs_json),
        source_references = COALESCE(?, source_references),
        who_text = COALESCE(?, who_text),
        what_text = COALESCE(?, what_text),
        when_text = COALESCE(?, when_text),
        where_text = COALESCE(?, where_text),
        why_text = COALESCE(?, why_text),
        how_text = COALESCE(?, how_text),
        bibliography = COALESCE(?, bibliography),
        article_kind = COALESCE(?, article_kind),
        author_bio = COALESCE(?, author_bio),
        is_featured = COALESCE(?, is_featured),
        comments_enabled = COALESCE(?, comments_enabled),
        ratings_enabled = COALESCE(?, ratings_enabled),
        reading_minutes = ?,
        program_slug = COALESCE(?, program_slug),
        correction_note = COALESCE(?, correction_note),
        corrected_at = CASE WHEN ? = 'dikoreksi' THEN ? ELSE corrected_at END,
        approval_stage = ?,
        status = ?,
        scheduled_publish_at = ?,
        published_at = ?,
        province_code = ?,
        updated_at = ?
       WHERE id = ?`
    ).run(
      nextSlug,
      contentType,
      b.title !== undefined ? String(b.title).trim() : null,
      b.subtitle !== undefined ? String(b.subtitle).trim() : null,
      b.category !== undefined ? String(b.category) : null,
      b.excerpt !== undefined ? String(b.excerpt) : null,
      bodyText,
      b.thumbnailUrl !== undefined ? String(b.thumbnailUrl) : b.coverImageUrl !== undefined ? String(b.coverImageUrl) : null,
      b.ogImageUrl !== undefined ? String(b.ogImageUrl) : null,
      b.seoTitle !== undefined ? String(b.seoTitle) : null,
      b.seoDescription !== undefined ? String(b.seoDescription) : null,
      b.focusKeyword !== undefined ? String(b.focusKeyword) : null,
      tags,
      supportingGallery,
      b.photoCaption !== undefined ? String(b.photoCaption) : null,
      b.photoSource !== undefined ? String(b.photoSource) : null,
      b.eventLocation !== undefined ? String(b.eventLocation) : null,
      b.eventDate !== undefined ? String(b.eventDate) : null,
      b.reporterName !== undefined ? String(b.reporterName) : null,
      b.editorReviewerName !== undefined ? String(b.editorReviewerName) : null,
      b.factCheckNotes !== undefined ? String(b.factCheckNotes) : null,
      interviewees,
      interviewQuotes,
      supportingDocRefs,
      b.sourceReferences !== undefined ? String(b.sourceReferences) : null,
      b.whoText !== undefined ? String(b.whoText) : null,
      b.whatText !== undefined ? String(b.whatText) : null,
      b.whenText !== undefined ? String(b.whenText) : null,
      b.whereText !== undefined ? String(b.whereText) : null,
      b.whyText !== undefined ? String(b.whyText) : null,
      b.howText !== undefined ? String(b.howText) : null,
      b.bibliography !== undefined ? String(b.bibliography) : null,
      b.articleKind !== undefined ? String(b.articleKind) : null,
      b.authorBio !== undefined ? String(b.authorBio) : null,
      isNational && b.isFeatured !== undefined ? (b.isFeatured ? 1 : 0) : null,
      b.commentsEnabled !== undefined ? (b.commentsEnabled ? 1 : 0) : null,
      b.ratingsEnabled !== undefined ? (b.ratingsEnabled ? 1 : 0) : null,
      readingMinutes,
      b.programSlug !== undefined ? String(b.programSlug) : null,
      b.correctionNote !== undefined ? String(b.correctionNote) : null,
      nextStatus,
      now,
      nextStage,
      nextStatus,
      scheduledAt,
      nextPublishedAt,
      provinceCode,
      now,
      id
    );

    recordRevisionSnapshot(
      db,
      id,
      user,
      String(b.changeNote || b.correctionNote || `Memperbarui ${contentType} (${nextStatus})`),
      String(b.factCheckNotes || '')
    );
    db.prepare(
      `INSERT INTO blog_post_history (id, post_id, action, status_after, actor_user_id, actor_name, note, created_at)
       VALUES (?, ?, 'diperbarui', ?, ?, ?, ?, ?)`
    ).run(crypto.randomUUID(), id, nextStatus, user.id, user.fullName, String(b.changeNote || b.title || existing.title), now);

    if (nextStage === 'menunggu_korwil' && curStatus !== 'pemeriksaan_wilayah' && provinceCode) {
      const korwils = db
        .prepare("SELECT id FROM users WHERE role = 'koordinator_wilayah' AND province_code = ? AND account_status = 'aktif'")
        .all(provinceCode) as { id: string }[];
      for (const k of korwils) {
        createNotificationIdempotent(db, {
          userId: k.id,
          title: `Perbaikan ${contentTypeTitleLabel(contentType)} Menunggu Tinjauan Korwil`,
          message: `${user.fullName} mengirim ulang "${String(b.title || existing.title)}" setelah revisi.`,
          category: 'Persetujuan',
          targetPath: '/persetujuan',
          eventKey: `ed-resub:${id}:${now.slice(0, 16)}:${k.id}`,
        });
      }
    }

    if (nextStatus === 'diterbitkan' && curStatus !== 'diterbitkan') {
      dispatchAutomationEvent(
        db,
        'publication.published',
        id,
        { title: String(b.title || existing.title), contentType, authorName: String(existing.author_name || user.fullName) },
        `pub:${id}:${now.slice(0, 16)}`
      );
    }

    writeAuditLog(db, user, 'UPDATE_EDITORIAL', 'blog_posts', id, 'berhasil', `${contentType}:${nextStatus}`);
    res.json({ ok: true, slug: nextSlug, status: nextStatus, approvalStage: nextStage });
  });

  app.post('/api/v49/editorial/:id/decide', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!['koordinator_wilayah', 'super_admin', 'wakil_super_admin', 'sekretariat_nasional'].includes(user.role)) {
      res.status(403).json({ error: 'Tidak memiliki kewenangan menyetujui atau meninjau konten.', code: 403 });
      return;
    }
    const db = getDb();
    const id = String(req.params.id);
    const existing = db.prepare('SELECT * FROM blog_posts WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Konten editorial tidak ditemukan.' });
      return;
    }
    if (String(existing.author_id || '') === user.id) {
      res.status(403).json({ error: 'Anti-self-approval: Penulis tidak dapat menyetujui konten yang ditulisnya sendiri.', code: 403 });
      return;
    }

    const decision = ['approve', 'revisi', 'reject', 'archive'].includes(String(req.body?.decision))
      ? String(req.body.decision)
      : 'approve';
    const note = String(req.body?.note || '').trim();
    if ((decision === 'revisi' || decision === 'reject') && note.length < 5) {
      res.status(422).json({ error: 'Catatan revisi atau alasan penolakan minimal 5 karakter.' });
      return;
    }
    const curStatus = normalizeEditorialStatus(existing.status, existing.approval_stage);
    const stage = String(existing.approval_stage || (curStatus === 'pemeriksaan_wilayah' ? 'menunggu_korwil' : 'menunggu_nasional'));
    const now = new Date().toISOString();

    if (decision === 'revisi' || decision === 'reject' || decision === 'archive') {
      const nextStatus: EditorialStatus = decision === 'revisi' ? 'revisi' : 'diarsipkan';
      const nextStage = decision === 'revisi' ? 'revisi' : 'ditolak';
      db.prepare(
        `UPDATE blog_posts SET status = ?, approval_stage = ?, revision_note = ?, super_admin_approved_by = NULL, super_admin_approved_at = NULL, sekretariat_approved_by = NULL, sekretariat_approved_at = NULL, updated_at = ? WHERE id = ?`
      ).run(nextStatus, nextStage, note, now, id);
      db.prepare(
        `INSERT INTO blog_approval_history (id, post_id, stage, decision, actor_user_id, actor_name, actor_role, note, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(crypto.randomUUID(), id, stage, decision, user.id, user.fullName, user.role, note || nextStatus, now);
      recordRevisionSnapshot(db, id, user, `Keputusan redaksi: ${decision}`, note);
      if (existing.author_id) {
        createNotificationIdempotent(db, {
          userId: String(existing.author_id),
          title: decision === 'revisi' ? 'Konten Memerlukan Revisi' : 'Konten Diarsipkan / Ditolak',
          message: `"${String(existing.title)}": ${note || 'Lihat catatan redaksi.'}`,
          category: 'Persetujuan',
          targetPath: '/studio-konten',
          eventKey: `ed-dec:${id}:${decision}:${now.slice(0, 16)}`,
        });
      }
      writeAuditLog(db, user, 'DECIDE_EDITORIAL', 'blog_posts', id, 'berhasil', `${decision}:${note}`);
      res.json({ ok: true, status: nextStatus, approvalStage: nextStage });
      return;
    }

    if (stage === 'menunggu_korwil' || curStatus === 'pemeriksaan_wilayah') {
      const hasProvinceKorwil = existing.province_code
        ? db.prepare("SELECT 1 FROM users WHERE role = 'koordinator_wilayah' AND province_code = ? AND account_status = 'aktif' LIMIT 1").get(String(existing.province_code))
        : null;
      if (user.role === 'koordinator_wilayah') {
        if (existing.province_code && user.provinceCode !== String(existing.province_code)) {
          res.status(403).json({ error: 'Koordinator Wilayah hanya dapat meninjau konten dari provinsinya sendiri.', code: 403 });
          return;
        }
      } else if (hasProvinceKorwil && !['super_admin', 'wakil_super_admin'].includes(user.role)) {
        res.status(403).json({ error: 'Konten Duta menunggu verifikasi Koordinator Wilayah provinsi terkait terlebih dahulu.', code: 403 });
        return;
      }

      db.prepare(
        `UPDATE blog_posts SET approval_stage = 'menunggu_nasional', status = 'pemeriksaan_nasional', korwil_approved_by = ?, korwil_approved_at = ?, editor_reviewer_name = ?, revision_note = COALESCE(?, revision_note), updated_at = ? WHERE id = ?`
      ).run(user.id, now, user.fullName, note || null, now, id);
      db.prepare(
        `INSERT INTO blog_approval_history (id, post_id, stage, decision, actor_user_id, actor_name, actor_role, note, created_at)
         VALUES (?, ?, 'menunggu_korwil', 'approve', ?, ?, ?, ?, ?)`
      ).run(crypto.randomUUID(), id, user.id, user.fullName, user.role, note || 'Disetujui Koordinator Wilayah menuju tahap Nasional.', now);
      recordRevisionSnapshot(db, id, user, 'Lolos Pemeriksaan Wilayah (Korwil)', note);

      const nats = db
        .prepare("SELECT id FROM users WHERE role IN ('super_admin', 'wakil_super_admin', 'sekretariat_nasional') AND account_status = 'aktif'")
        .all() as { id: string }[];
      for (const n of nats) {
        createNotificationIdempotent(db, {
          userId: n.id,
          title: 'Konten Lolos Korwil Menunggu Pengesahan Nasional',
          message: `"${String(existing.title)}" lolos tinjauan wilayah oleh ${user.fullName}.`,
          category: 'Persetujuan',
          targetPath: '/persetujuan',
          eventKey: `ed-nat:${id}:${n.id}`,
        });
      }
      writeAuditLog(db, user, 'APPROVE_EDITORIAL_KORWIL', 'blog_posts', id, 'berhasil', 'pemeriksaan_nasional');
      res.json({ ok: true, status: 'pemeriksaan_nasional', approvalStage: 'menunggu_nasional' });
      return;
    }

    if (!canApproveNationalEditorial(user.role)) {
      res.status(403).json({ error: 'Tahap nasional memerlukan persetujuan Super Admin dan Sekretariat Nasional.', code: 403 });
      return;
    }

    const nextSuperBy = ['super_admin', 'wakil_super_admin'].includes(user.role)
      ? user.id
      : (existing.super_admin_approved_by as string | null);
    const nextSuperAt = ['super_admin', 'wakil_super_admin'].includes(user.role)
      ? now
      : (existing.super_admin_approved_at as string | null);
    const nextSekBy = user.role === 'sekretariat_nasional'
      ? user.id
      : (existing.sekretariat_approved_by as string | null);
    const nextSekAt = user.role === 'sekretariat_nasional'
      ? now
      : (existing.sekretariat_approved_at as string | null);

    const bothSignedOff = Boolean(nextSuperBy && nextSekBy);
    const scheduledAt = req.body?.scheduledPublishAt ? String(req.body.scheduledPublishAt) : (existing.scheduled_publish_at as string | null);
    const holdAsApprovedOnly = req.body?.publishNow === false && !scheduledAt;
    const finalStatus: EditorialStatus = bothSignedOff
      ? scheduledAt
        ? 'terjadwal'
        : holdAsApprovedOnly
        ? 'disetujui'
        : 'diterbitkan'
      : 'pemeriksaan_nasional';
    const finalStage = bothSignedOff ? 'selesai' : 'menunggu_nasional';

    db.prepare(
      `UPDATE blog_posts SET
        super_admin_approved_by = ?,
        super_admin_approved_at = ?,
        sekretariat_approved_by = ?,
        sekretariat_approved_at = ?,
        editor_reviewer_name = ?,
        approval_stage = ?,
        status = ?,
        scheduled_publish_at = ?,
        published_at = CASE WHEN ? = 'diterbitkan' THEN COALESCE(published_at, ?) ELSE published_at END,
        updated_at = ?
       WHERE id = ?`
    ).run(nextSuperBy, nextSuperAt, nextSekBy, nextSekAt, user.fullName, finalStage, finalStatus, scheduledAt || null, finalStatus, now, now, id);

    db.prepare(
      `INSERT INTO blog_approval_history (id, post_id, stage, decision, actor_user_id, actor_name, actor_role, note, created_at)
       VALUES (?, ?, 'menunggu_nasional', 'approve', ?, ?, ?, ?, ?)`
    ).run(
      crypto.randomUUID(),
      id,
      user.id,
      user.fullName,
      user.role,
      note || (bothSignedOff ? `Pengesahan lengkap Super Admin & Seknas (${finalStatus}).` : 'Persetujuan parsial tercatat.'),
      now
    );
    recordRevisionSnapshot(db, id, user, bothSignedOff ? `Pengesahan Nasional (${finalStatus})` : 'Persetujuan Parsial Nasional', note);

    if (bothSignedOff) {
      if (existing.author_id) {
        createNotificationIdempotent(db, {
          userId: String(existing.author_id),
          title: `Konten Resmi ${finalStatus === 'diterbitkan' ? 'Diterbitkan' : 'Disetujui'}`,
          message: `"${String(existing.title)}" telah disahkan Super Admin & Sekretariat Nasional.`,
          category: 'Persetujuan',
          targetPath: '/studio-konten',
          eventKey: `ed-pub:${id}:${now.slice(0, 16)}`,
        });
      }
      if (finalStatus === 'diterbitkan') {
        dispatchAutomationEvent(
          db,
          'publication.published',
          id,
          {
            title: String(existing.title),
            contentType: String(existing.content_type || 'berita'),
            authorName: String(existing.author_name || ''),
          },
          `pub:${id}:${now.slice(0, 16)}`
        );
      }
      writeAuditLog(db, user, 'PUBLISH_APPROVED_EDITORIAL', 'blog_posts', id, 'berhasil', finalStatus);
      res.json({ ok: true, status: finalStatus, approvalStage: finalStage, superAdminApproved: true, sekretariatApproved: true });
      return;
    }

    const pendingRoles = !nextSuperBy ? "('super_admin', 'wakil_super_admin')" : "('sekretariat_nasional')";
    const pendingUsers = db.prepare(`SELECT id FROM users WHERE role IN ${pendingRoles} AND account_status = 'aktif'`).all() as { id: string }[];
    for (const u of pendingUsers) {
      createNotificationIdempotent(db, {
        userId: u.id,
        title: 'Konten Menunggu Pengesahan Pihak Kedua',
        message: `"${String(existing.title)}" sudah disetujui ${user.fullName} dan menunggu pengesahan Anda.`,
        category: 'Persetujuan',
        targetPath: '/persetujuan',
        eventKey: `ed-2nd:${id}:${u.id}`,
      });
    }

    res.json({
      ok: true,
      status: 'pemeriksaan_nasional',
      approvalStage: 'menunggu_nasional',
      superAdminApproved: Boolean(nextSuperBy),
      sekretariatApproved: Boolean(nextSekBy),
      awaitingPartnerRole: !nextSuperBy ? 'Super Admin' : 'Sekretariat Nasional',
    });
  });

  app.post('/api/v49/editorial/:id/correct', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!isNationalEditorialRole(user.role)) {
      res.status(403).json({ error: 'Hanya redaksi/sekretariat nasional yang dapat menerbitkan ralat koreksi resmi.', code: 403 });
      return;
    }
    const db = getDb();
    const id = String(req.params.id);
    const existing = db.prepare('SELECT * FROM blog_posts WHERE id = ? LIMIT 1').get(id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Konten tidak ditemukan.' });
      return;
    }
    const correctionNote = String(req.body?.correctionNote || '').trim();
    if (correctionNote.length < 8) {
      res.status(422).json({ error: 'Catatan koreksi/ralat resmi minimal 8 karakter.' });
      return;
    }
    const bodyText = req.body?.bodyMarkdown !== undefined ? String(req.body.bodyMarkdown).trim() : String(existing.body_markdown || '');
    const title = req.body?.title !== undefined ? String(req.body.title).trim() : String(existing.title);
    const now = new Date().toISOString();

    db.prepare(
      `UPDATE blog_posts
       SET title = ?, body_markdown = ?, reading_minutes = ?, status = 'dikoreksi', correction_note = ?, corrected_at = ?, editor_reviewer_name = ?, updated_at = ?
       WHERE id = ?`
    ).run(title, bodyText, calculateReadingMinutes(bodyText), correctionNote, now, user.fullName, now, id);

    recordRevisionSnapshot(db, id, user, `Ralat / Koreksi Resmi: ${correctionNote.slice(0, 120)}`, correctionNote);
    writeAuditLog(db, user, 'CORRECT_EDITORIAL', 'blog_posts', id, 'berhasil', correctionNote.slice(0, 200));
    res.json({ ok: true, status: 'dikoreksi', correctedAt: now });
  });

  app.post('/api/v49/editorial/:id/revisions/:revId/restore', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    const db = getDb();
    const id = String(req.params.id);
    const revId = String(req.params.revId);
    const existing = db.prepare('SELECT * FROM blog_posts WHERE id = ? LIMIT 1').get(id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Konten tidak ditemukan.' });
      return;
    }
    if (!isNationalEditorialRole(user.role) && String(existing.author_id) !== user.id) {
      res.status(403).json({ error: 'Tidak memiliki izin memulihkan versi konten ini.', code: 403 });
      return;
    }
    const rev = db
      .prepare('SELECT * FROM editorial_revisions WHERE id = ? AND post_id = ? LIMIT 1')
      .get(revId, id) as Record<string, unknown> | undefined;
    if (!rev) {
      res.status(404).json({ error: 'Snapshot revisi tidak ditemukan.' });
      return;
    }
    const snap = parseJsonSafe<Record<string, unknown>>(rev.snapshot_json, {});
    const now = new Date().toISOString();
    const restoredTitle = String(snap.title || existing.title);
    const restoredBody = String(snap.body_markdown || existing.body_markdown || '');
    const restoredStatus: EditorialStatus = isNationalEditorialRole(user.role) && String(req.body?.keepStatus) === '1'
      ? normalizeEditorialStatus(existing.status)
      : 'draft';

    db.prepare(
      `UPDATE blog_posts
       SET title = ?, subtitle = ?, category = ?, excerpt = ?, body_markdown = ?, source_references = ?,
           bibliography = ?, who_text = ?, what_text = ?, when_text = ?, where_text = ?, why_text = ?, how_text = ?,
           reading_minutes = ?, status = ?, approval_stage = ?, updated_at = ?
       WHERE id = ?`
    ).run(
      restoredTitle,
      String(snap.subtitle ?? existing.subtitle ?? ''),
      String(snap.category ?? existing.category ?? ''),
      String(snap.excerpt ?? existing.excerpt ?? ''),
      restoredBody,
      String(snap.source_references ?? existing.source_references ?? ''),
      String(snap.bibliography ?? existing.bibliography ?? ''),
      String(snap.who_text ?? existing.who_text ?? ''),
      String(snap.what_text ?? existing.what_text ?? ''),
      String(snap.when_text ?? existing.when_text ?? ''),
      String(snap.where_text ?? existing.where_text ?? ''),
      String(snap.why_text ?? existing.why_text ?? ''),
      String(snap.how_text ?? existing.how_text ?? ''),
      calculateReadingMinutes(restoredBody),
      restoredStatus,
      restoredStatus === 'draft' ? 'draft' : String(existing.approval_stage || 'selesai'),
      now,
      id
    );
    recordRevisionSnapshot(db, id, user, `Pemulihan ke versi #${String(rev.version_number)} (${restoredStatus})`);
    writeAuditLog(db, user, 'RESTORE_EDITORIAL_REVISION', 'blog_posts', id, 'berhasil', `v${String(rev.version_number)}`);
    res.json({ ok: true, restoredVersion: Number(rev.version_number), status: restoredStatus });
  });

  // ==================== KATEGORI & TAG TERPISAH (BERITA, ARTIKEL, OPINI) ====================
  app.get('/api/public/editorial/categories', (req: Request, res: Response) => {
    const db = getDb();
    const rawType = String(req.query.contentType || '').trim();
    const typeFilter = ['berita', 'artikel', 'opini'].includes(rawType) ? rawType : null;
    const rows = (
      typeFilter
        ? db
            .prepare(
              `SELECT c.*,
                (SELECT COUNT(*) FROM blog_posts bp
                 WHERE bp.category = c.name AND COALESCE(bp.content_type, 'berita') = c.content_type
                   AND bp.status IN ('diterbitkan', 'dikoreksi')) AS post_count
               FROM editorial_categories c
               WHERE c.status = 'aktif' AND c.content_type = ?
               ORDER BY c.sort_order ASC, c.name ASC`
            )
            .all(typeFilter)
        : db
            .prepare(
              `SELECT c.*,
                (SELECT COUNT(*) FROM blog_posts bp
                 WHERE bp.category = c.name AND COALESCE(bp.content_type, 'berita') = c.content_type
                   AND bp.status IN ('diterbitkan', 'dikoreksi')) AS post_count
               FROM editorial_categories c
               WHERE c.status = 'aktif'
               ORDER BY c.content_type ASC, c.sort_order ASC, c.name ASC`
            )
            .all()
    ) as Record<string, unknown>[];
    res.json({
      categories: rows.map((r) => ({
        id: String(r.id),
        contentType: normalizeContentType(r.content_type),
        name: String(r.name),
        slug: String(r.slug),
        description: String(r.description || ''),
        imageUrl: String(r.image_url || ''),
        status: String(r.status || 'aktif'),
        sortOrder: Number(r.sort_order || 10),
        postCount: Number(r.post_count || 0),
      })),
    });
  });

  app.get('/api/public/editorial/tags', (req: Request, res: Response) => {
    const db = getDb();
    const rawType = String(req.query.contentType || '').trim();
    const typeFilter = ['berita', 'artikel', 'opini'].includes(rawType) ? rawType : null;
    const rows = (
      typeFilter
        ? db.prepare("SELECT * FROM editorial_tags WHERE status = 'aktif' AND content_type = ? ORDER BY name ASC").all(typeFilter)
        : db.prepare("SELECT * FROM editorial_tags WHERE status = 'aktif' ORDER BY content_type ASC, name ASC").all()
    ) as Record<string, unknown>[];
    res.json({
      tags: rows.map((r) => ({
        id: String(r.id),
        contentType: normalizeContentType(r.content_type),
        name: String(r.name),
        slug: String(r.slug),
        status: String(r.status || 'aktif'),
      })),
    });
  });

  app.get('/api/v49/editorial/categories', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const rawType = String(req.query.contentType || '').trim();
    const typeFilter = ['berita', 'artikel', 'opini'].includes(rawType) ? rawType : null;
    const rows = (
      typeFilter
        ? db
            .prepare(
              `SELECT c.*, (SELECT COUNT(*) FROM blog_posts bp WHERE bp.category = c.name AND COALESCE(bp.content_type, 'berita') = c.content_type) AS post_count
               FROM editorial_categories c WHERE c.content_type = ? ORDER BY c.sort_order ASC, c.name ASC`
            )
            .all(typeFilter)
        : db
            .prepare(
              `SELECT c.*, (SELECT COUNT(*) FROM blog_posts bp WHERE bp.category = c.name AND COALESCE(bp.content_type, 'berita') = c.content_type) AS post_count
               FROM editorial_categories c ORDER BY c.content_type ASC, c.sort_order ASC, c.name ASC`
            )
            .all()
    ) as Record<string, unknown>[];
    res.json({
      categories: rows.map((r) => ({
        id: String(r.id),
        contentType: normalizeContentType(r.content_type),
        name: String(r.name),
        slug: String(r.slug),
        description: String(r.description || ''),
        imageUrl: String(r.image_url || ''),
        status: String(r.status || 'aktif'),
        sortOrder: Number(r.sort_order || 10),
        postCount: Number(r.post_count || 0),
        createdAt: String(r.created_at),
        updatedAt: String(r.updated_at),
      })),
    });
  });

  app.post('/api/v49/editorial/categories', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!isNationalEditorialRole(user.role)) {
      res.status(403).json({ error: 'Hanya pengelola redaksi nasional yang dapat mengelola kategori berita & artikel.', code: 403 });
      return;
    }
    const b = req.body ?? {};
    const contentType: EditorialContentType = normalizeContentType(b.contentType);
    const name = String(b.name || '').trim();
    if (name.length < 2) {
      res.status(422).json({ error: 'Nama kategori minimal 2 karakter.' });
      return;
    }
    const slug = toSlug(String(b.slug || name), 'kategori');
    const db = getDb();
    const dup = db
      .prepare('SELECT id FROM editorial_categories WHERE content_type = ? AND (slug = ? OR LOWER(name) = LOWER(?)) LIMIT 1')
      .get(contentType, slug, name);
    if (dup) {
      res.status(422).json({ error: `Kategori "${name}" (${slug}) sudah terdaftar pada modul ${contentType}.` });
      return;
    }
    const id = `cat-${contentType[0]}-${crypto.randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO editorial_categories (id, content_type, name, slug, description, image_url, status, sort_order, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 'aktif', ?, ?, ?)`
    ).run(id, contentType, name, slug, String(b.description || '').trim(), String(b.imageUrl || '').trim(), Number(b.sortOrder ?? 50) || 50, now, now);
    writeAuditLog(db, user, 'CREATE_EDITORIAL_CATEGORY', 'editorial_categories', id, 'berhasil', `${contentType}:${name}`);
    res.status(201).json({ ok: true, id, slug, contentType, name });
  });

  app.patch('/api/v49/editorial/categories/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!isNationalEditorialRole(user.role)) {
      res.status(403).json({ error: 'Hanya pengelola redaksi nasional yang dapat mengubah kategori.', code: 403 });
      return;
    }
    const db = getDb();
    const id = String(req.params.id);
    const existing = db.prepare('SELECT * FROM editorial_categories WHERE id = ? LIMIT 1').get(id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Kategori tidak ditemukan.' });
      return;
    }
    const b = req.body ?? {};
    const nextName = b.name !== undefined ? String(b.name).trim() : String(existing.name);
    const nextSlug = b.slug !== undefined && String(b.slug).trim() ? toSlug(String(b.slug), 'kategori') : String(existing.slug);
    const dup = db
      .prepare('SELECT id FROM editorial_categories WHERE content_type = ? AND (slug = ? OR LOWER(name) = LOWER(?)) AND id != ? LIMIT 1')
      .get(String(existing.content_type), nextSlug, nextName, id);
    if (dup) {
      res.status(422).json({ error: `Nama atau slug kategori sudah dipakai di modul ${String(existing.content_type)}.` });
      return;
    }
    const nextStatus = b.status && ['aktif', 'diarsipkan'].includes(String(b.status)) ? String(b.status) : String(existing.status);
    const now = new Date().toISOString();
    db.prepare(
      `UPDATE editorial_categories
       SET name = ?, slug = ?, description = COALESCE(?, description), image_url = COALESCE(?, image_url),
           status = ?, sort_order = COALESCE(?, sort_order), updated_at = ?
       WHERE id = ?`
    ).run(
      nextName,
      nextSlug,
      b.description !== undefined ? String(b.description) : null,
      b.imageUrl !== undefined ? String(b.imageUrl) : null,
      nextStatus,
      b.sortOrder !== undefined ? Number(b.sortOrder) : null,
      now,
      id
    );
    if (nextName !== String(existing.name)) {
      db.prepare("UPDATE blog_posts SET category = ?, updated_at = ? WHERE category = ? AND COALESCE(content_type, 'berita') = ?").run(
        nextName,
        now,
        String(existing.name),
        String(existing.content_type)
      );
    }
    writeAuditLog(db, user, 'UPDATE_EDITORIAL_CATEGORY', 'editorial_categories', id, 'berhasil', `${nextName} (${nextStatus})`);
    res.json({ ok: true, status: nextStatus, name: nextName, slug: nextSlug });
  });

  app.delete('/api/v49/editorial/categories/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!isNationalEditorialRole(user.role)) {
      res.status(403).json({ error: 'Hanya pengelola redaksi nasional yang dapat mengarsipkan kategori.', code: 403 });
      return;
    }
    const db = getDb();
    const id = String(req.params.id);
    const existing = db.prepare('SELECT id, name FROM editorial_categories WHERE id = ? LIMIT 1').get(id) as { id: string; name: string } | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Kategori tidak ditemukan.' });
      return;
    }
    db.prepare("UPDATE editorial_categories SET status = 'diarsipkan', updated_at = ? WHERE id = ?").run(new Date().toISOString(), id);
    writeAuditLog(db, user, 'ARCHIVE_EDITORIAL_CATEGORY', 'editorial_categories', id, 'berhasil', existing.name);
    res.json({ ok: true, status: 'diarsipkan' });
  });

  app.get('/api/v49/editorial/tags', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const rawType = String(req.query.contentType || '').trim();
    const rows = (
      ['berita', 'artikel', 'opini'].includes(rawType)
        ? db.prepare('SELECT * FROM editorial_tags WHERE content_type = ? ORDER BY name ASC').all(rawType)
        : db.prepare('SELECT * FROM editorial_tags ORDER BY content_type ASC, name ASC').all()
    ) as Record<string, unknown>[];
    res.json({
      tags: rows.map((r) => ({
        id: String(r.id),
        contentType: normalizeContentType(r.content_type),
        name: String(r.name),
        slug: String(r.slug),
        status: String(r.status || 'aktif'),
      })),
    });
  });

  app.post('/api/v49/editorial/tags', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!isNationalEditorialRole(user.role) && user.role !== 'koordinator_wilayah') {
      res.status(403).json({ error: 'Tidak memiliki izin menambah tag editorial.', code: 403 });
      return;
    }
    const b = req.body ?? {};
    const contentType: EditorialContentType = normalizeContentType(b.contentType);
    const name = String(b.name || '').trim();
    if (name.length < 2) {
      res.status(422).json({ error: 'Nama tag minimal 2 karakter.' });
      return;
    }
    const slug = toSlug(String(b.slug || name), 'tag');
    const db = getDb();
    const existing = db.prepare('SELECT id FROM editorial_tags WHERE content_type = ? AND slug = ? LIMIT 1').get(contentType, slug) as { id: string } | undefined;
    if (existing) {
      res.status(422).json({ error: `Tag "${name}" sudah terdaftar pada modul ${contentType}.` });
      return;
    }
    const id = `tag-${contentType[0]}-${crypto.randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();
    db.prepare("INSERT INTO editorial_tags (id, content_type, name, slug, status, created_at, updated_at) VALUES (?, ?, ?, ?, 'aktif', ?, ?)").run(
      id,
      contentType,
      name,
      slug,
      now,
      now
    );
    writeAuditLog(db, user, 'CREATE_EDITORIAL_TAG', 'editorial_tags', id, 'berhasil', `${contentType}:${name}`);
    res.status(201).json({ ok: true, id, contentType, name, slug });
  });

  app.patch('/api/v49/editorial/tags/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!isNationalEditorialRole(user.role)) {
      res.status(403).json({ error: 'Hanya pengelola redaksi nasional yang dapat mengelola tag.', code: 403 });
      return;
    }
    const db = getDb();
    const id = String(req.params.id);
    const existing = db.prepare('SELECT * FROM editorial_tags WHERE id = ? LIMIT 1').get(id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Tag tidak ditemukan.' });
      return;
    }
    const b = req.body ?? {};
    const nextName = b.name !== undefined ? String(b.name).trim() : String(existing.name);
    const nextSlug = b.slug !== undefined && String(b.slug).trim() ? toSlug(String(b.slug), 'tag') : String(existing.slug);
    const nextStatus = b.status && ['aktif', 'diarsipkan'].includes(String(b.status)) ? String(b.status) : String(existing.status);
    db.prepare('UPDATE editorial_tags SET name = ?, slug = ?, status = ?, updated_at = ? WHERE id = ?').run(
      nextName,
      nextSlug,
      nextStatus,
      new Date().toISOString(),
      id
    );
    writeAuditLog(db, user, 'UPDATE_EDITORIAL_TAG', 'editorial_tags', id, 'berhasil', `${nextName} (${nextStatus})`);
    res.json({ ok: true, name: nextName, slug: nextSlug, status: nextStatus });
  });

  // Parameterized single-item lookup placed AFTER literal routes (/categories, /tags, /comments, /calendar, /analytics)
  app.get('/api/v49/editorial/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const id = String(req.params.id);
    const row = db.prepare('SELECT * FROM blog_posts WHERE id = ? LIMIT 1').get(id) as Record<string, unknown> | undefined;
    if (!row) {
      res.status(404).json({ error: 'Konten tidak ditemukan.' });
      return;
    }
    const canView =
      isNationalEditorialRole(user.role) ||
      String(row.author_id) === user.id ||
      (user.role === 'koordinator_wilayah' && row.province_code && String(row.province_code) === user.provinceCode);
    if (!canView) {
      res.status(403).json({ error: 'Anda tidak memiliki hak akses terhadap draf konten ini.', code: 403 });
      return;
    }
    const revisions = db
      .prepare('SELECT id, version_number, content_type, title, status_at_snapshot, snapshot_json, change_note, editor_note, actor_name, created_at FROM editorial_revisions WHERE post_id = ? ORDER BY version_number DESC LIMIT 40')
      .all(id);
    const approvalHistory = db
      .prepare('SELECT * FROM blog_approval_history WHERE post_id = ? ORDER BY created_at DESC LIMIT 40')
      .all(id);
    const comments = db
      .prepare('SELECT * FROM editorial_comments WHERE post_id = ? ORDER BY created_at DESC LIMIT 100')
      .all(id);
    res.json({
      item: serializeEditorialRow(db, row, user, true),
      revisions,
      approvalHistory,
      comments,
    });
  });
}
