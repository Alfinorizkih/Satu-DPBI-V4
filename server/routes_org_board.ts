import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Express, Request, Response } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import multer from 'multer';
import { getDb, PRIVATE_STORAGE_DIR } from './db';
import {
  type AuthenticatedRequest,
  createNotificationIdempotent,
  inspectFileMagicBytes,
  requireAuth,
  streamStoredFile,
  writeActivityTimeline,
  writeAuditLog,
} from './security';
import {
  parseImageDimensionsFromBuffer,
  sanitizePublicRecord,
  slugifyProvinceOrEntity,
  validateFormalPortraitDimensions,
} from './gatewaySecurity';
import { PROVINCE_BY_CODE } from '../src/lib/provinces';

const portraitUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 }, // max 5MB formal portrait/logo
});

const NATIONAL_APPROVER_ROLES = new Set([
  'super_admin',
  'wakil_super_admin',
  'pengurus_nasional',
  'sekretariat_nasional',
]);

const BOARD_WORKFLOW_STATUSES = [
  'draf',
  'diajukan_korwil',
  'ditinjau_nasional',
  'revisi',
  'diajukan_ulang',
  'disetujui',
  'dipublikasikan',
  'diarsipkan',
] as const;

export type BoardWorkflowStatus = (typeof BOARD_WORKFLOW_STATUSES)[number];

let directoryCacheEpoch = 1;
const publicSnapshotCache = new Map<string, { epoch: number; expiresAt: number; payload: unknown }>();

export function invalidatePublicDirectoryCache(): void {
  directoryCacheEpoch += 1;
  publicSnapshotCache.clear();
}

export function getPublicCacheMeta(): { epoch: number } {
  return { epoch: directoryCacheEpoch };
}

function getCached<T>(key: string, builder: () => T, ttlMs = 30_000): T {
  const hit = publicSnapshotCache.get(key);
  const now = Date.now();
  if (hit && hit.epoch === directoryCacheEpoch && hit.expiresAt > now) {
    return hit.payload as T;
  }
  const payload = builder();
  publicSnapshotCache.set(key, { epoch: directoryCacheEpoch, expiresAt: now + ttlMs, payload });
  return payload;
}

function cleanDemoLabel(val: unknown): string {
  return String(val || '').replace(/\s*\(Simulasi\)\s*$/i, '').trim();
}

export function syncRegionalChapterAggregate(db: DatabaseSync, provinceCode: string): void {
  const now = new Date().toISOString();
  const prv = db.prepare('SELECT code, name, island, status, coordinator_id, coordinator_name FROM provinces WHERE code = ?').get(provinceCode) as
    | { code: string; name: string; island: string; status: string; coordinator_id: string | null; coordinator_name: string | null }
    | undefined;
  if (!prv) return;

  const publishedRows = db
    .prepare(
      `SELECT id, personnel_id, full_name, position_role, term_label
       FROM regional_board_members
       WHERE province_code = ? AND approval_status = 'dipublikasikan' AND is_published = 1 AND archived_at IS NULL
       ORDER BY CASE WHEN position_role = 'korwil' THEN 0 ELSE 1 END, sort_order ASC, created_at ASC`
    )
    .all(provinceCode) as Array<{
    id: string;
    personnel_id: string | null;
    full_name: string;
    position_role: string;
    term_label: string;
  }>;

  const pendingSubmissions = (
    db
      .prepare(
        `SELECT COUNT(*) AS c FROM regional_board_members
         WHERE province_code = ? AND approval_status IN ('diajukan_korwil', 'ditinjau_nasional', 'diajukan_ulang', 'revisi')`
      )
      .get(provinceCode) as { c: number }
  ).c;

  const publishedCoord = publishedRows.find((r) => r.position_role === 'korwil') || null;
  const publishedCount = publishedRows.length;

  let nextStatus: 'belum_terbentuk' | 'pengajuan' | 'aktif' = 'belum_terbentuk';
  if (publishedCount > 0) {
    nextStatus = 'aktif';
  } else if (pendingSubmissions > 0) {
    nextStatus = 'pengajuan';
  }

  const slug = slugifyProvinceOrEntity(prv.name, `provinsi-${prv.code}`);
  db.prepare(
    `INSERT INTO regional_chapters (province_code, slug, province_name, island, status, term_label, coordinator_board_id, coordinator_name, coordinator_personnel_id, published_members_count, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(province_code) DO UPDATE SET
       province_name = excluded.province_name,
       island = excluded.island,
       status = excluded.status,
       term_label = excluded.term_label,
       coordinator_board_id = excluded.coordinator_board_id,
       coordinator_name = excluded.coordinator_name,
       coordinator_personnel_id = excluded.coordinator_personnel_id,
       published_members_count = excluded.published_members_count,
       updated_at = excluded.updated_at`
  ).run(
    prv.code,
    slug,
    prv.name,
    prv.island,
    nextStatus,
    publishedCoord?.term_label || '2026–2027',
    publishedCoord?.id || null,
    publishedCoord?.full_name || null,
    publishedCoord?.personnel_id || null,
    publishedCount,
    now
  );

  // Sync coordinator reference safely on provinces table only when official Korwil board member changes
  if (publishedCoord) {
    db.prepare(
      `UPDATE provinces SET status = 'aktif', coordinator_id = COALESCE(?, coordinator_id), coordinator_name = ? WHERE code = ?`
    ).run(publishedCoord.personnel_id || null, publishedCoord.full_name, prv.code);
  } else if (publishedCount === 0 && pendingSubmissions === 0) {
    // Only revert coordinator_name if no legacy active seed/board remains
    const stillLegacy = prv.status === 'aktif' && prv.coordinator_name && publishedCount === 0;
    if (!stillLegacy) {
      db.prepare(`UPDATE provinces SET coordinator_name = NULL WHERE code = ? AND status != 'aktif'`).run(prv.code);
    }
  }
}

export function buildPublicOrganizationSnapshot(db: DatabaseSync) {
  return getCached('org_hierarchy', () => {
    const units = db
      .prepare('SELECT id, code, name, scope_level, tier, parent_unit_id, description, sort_order FROM organization_units WHERE is_active = 1 ORDER BY sort_order ASC')
      .all() as Record<string, unknown>[];

    const terms = db
      .prepare('SELECT id, label, starts_at, ends_at, is_active, description FROM organization_terms ORDER BY is_active DESC, starts_at DESC')
      .all() as Record<string, unknown>[];

    const posRows = db
      .prepare(
        `SELECT id, title, bidang, level, parent_id, category, sort_order, is_vacant, holder_name, role_binding, unit_code, photo_file_id, province_code, is_public, bio_short, term_label, tier, COALESCE(governance_layer, 'operasional') AS governance_layer
         FROM organization_positions
         WHERE status = 'aktif' AND COALESCE(is_public, 1) = 1 AND (province_code IS NULL OR province_code = '')
         ORDER BY sort_order ASC, level ASC, title ASC`
      )
      .all() as Record<string, unknown>[];

    const normalizeTier = (row: Record<string, unknown>): 'founder' | 'co_founder' | 'pengurus_nasional' | 'sekretariat_nasional' | 'bidang' => {
      const explicit = String(row.tier || '').toLowerCase();
      const titleLower = String(row.title || '').toLowerCase();
      const levelLower = String(row.level || '').toLowerCase();
      if (explicit === 'founder' || (titleLower.includes('founder') && !titleLower.includes('co-founder') && !titleLower.includes('co founder'))) {
        return 'founder';
      }
      if (explicit === 'co_founder' || titleLower.includes('co-founder') || titleLower.includes('co founder')) {
        return 'co_founder';
      }
      if (explicit === 'sekretariat_nasional' || levelLower.includes('sekretariat') || String(row.role_binding || '') === 'sekretariat_nasional') {
        return 'sekretariat_nasional';
      }
      if (
        explicit === 'pengurus_nasional' ||
        levelLower.includes('pembina') ||
        levelLower.includes('pimpinan') ||
        String(row.role_binding || '') === 'super_admin' ||
        String(row.role_binding || '') === 'wakil_super_admin'
      ) {
        return 'pengurus_nasional';
      }
      return 'bidang';
    };

    const positions = posRows
      .filter((r) => String(r.category || '') !== 'Koordinator Wilayah' && !String(r.id).startsWith('pos-korwil-'))
      .map((r) => {
        const tier = normalizeTier(r);
        const isVacant = Boolean(r.is_vacant) || !r.holder_name;
        const photoFileId = r.photo_file_id ? String(r.photo_file_id) : null;
        const governanceLayer =
          String(r.governance_layer || 'operasional') === 'yayasan_pembina' ||
          String(r.id) === 'pos-root-pembina' ||
          String(r.level || '').toLowerCase().includes('pembina')
            ? 'yayasan_pembina'
            : 'operasional';
        return sanitizePublicRecord({
          id: String(r.id),
          title: String(r.title),
          bidang: String(r.bidang),
          level: String(r.level),
          tier,
          governanceLayer,
          category: String(r.category || 'Bidang Nasional'),
          sortOrder: Number(r.sort_order || 10),
          isVacant,
          holderName: isVacant ? null : cleanDemoLabel(r.holder_name),
          termLabel: String(r.term_label || '2026–2027'),
          bioShort: r.bio_short ? String(r.bio_short) : '',
          photoUrl: photoFileId ? `/api/public/directory/photo/${encodeURIComponent(photoFileId)}` : null,
        });
      });

    const chapters = db
      .prepare(
        `SELECT province_code, slug, province_name, island, status, term_label, coordinator_name, published_members_count, updated_at
         FROM regional_chapters ORDER BY province_code ASC`
      )
      .all() as Record<string, unknown>[];

    const publishedBoardCount = (
      db
        .prepare("SELECT COUNT(*) AS c FROM regional_board_members WHERE approval_status = 'dipublikasikan' AND is_published = 1 AND archived_at IS NULL")
        .get() as { c: number }
    ).c;

    const naunganPositions = positions.filter((p) => p.governanceLayer === 'yayasan_pembina');
    const operasionalPositions = positions.filter((p) => p.governanceLayer !== 'yayasan_pembina');

    return {
      organization: {
        name: 'Duta Pelajar Berbudaya Indonesia',
        shortName: 'DPBI',
        platformName: 'SATU DPBI',
        tagline: 'Sistem Administrasi Terpadu Duta Pelajar Berbudaya Indonesia',
        totalProvinces: 38,
        formedChaptersCount: chapters.filter((c) => c.status === 'aktif').length,
        publishedRegionalMembersCount: publishedBoardCount,
        activeTerm: terms.find((t) => Boolean(t.is_active)) || null,
      },
      units: units.map((u) => sanitizePublicRecord({
        id: String(u.id),
        code: String(u.code),
        name: String(u.name),
        scopeLevel: String(u.scope_level),
        tier: String(u.tier),
        parentUnitId: u.parent_unit_id ? String(u.parent_unit_id) : null,
        description: String(u.description || ''),
        sortOrder: Number(u.sort_order || 10),
      })),
      terms,
      naungan: {
        label: 'Naungan Yayasan & Dewan Pembina (Non-Operasional Harian)',
        positions: naunganPositions,
      },
      operasional: {
        founders: operasionalPositions.filter((p) => p.tier === 'founder' || p.tier === 'co_founder'),
        executives: operasionalPositions.filter((p) => p.tier === 'pengurus_nasional' || p.tier === 'sekretariat_nasional'),
        bidang: operasionalPositions.filter((p) => p.tier === 'bidang'),
      },
      leadership: {
        naungan: naunganPositions,
        founders: operasionalPositions.filter((p) => p.tier === 'founder' || p.tier === 'co_founder'),
        executives: operasionalPositions.filter((p) => p.tier === 'pengurus_nasional' || p.tier === 'sekretariat_nasional'),
        bidang: operasionalPositions.filter((p) => p.tier === 'bidang'),
      },
      positions,
      chaptersSummary: chapters.map((c) => sanitizePublicRecord({
        provinceCode: String(c.province_code),
        slug: String(c.slug),
        provinceName: String(c.province_name),
        island: String(c.island),
        status: String(c.status),
        statusLabel:
          c.status === 'aktif'
            ? 'Kepengurusan Aktif'
            : c.status === 'pengajuan'
            ? 'Dalam Proses Pengesahan'
            : 'Belum Terbentuk',
        termLabel: String(c.term_label || '2026–2027'),
        coordinatorName: c.coordinator_name ? cleanDemoLabel(c.coordinator_name) : null,
        publishedMembersCount: Number(c.published_members_count || 0),
        updatedAt: String(c.updated_at || ''),
      })),
    };
  });
}

export function buildPublicDirectorySnapshot(db: DatabaseSync, filters?: { province?: string; search?: string; position?: string; level?: string }) {
  const org = buildPublicOrganizationSnapshot(db);

  // Published regional board members ONLY (strictly zero unapproved rows!)
  const boardRows = db
    .prepare(
      `SELECT m.id, m.province_code, rc.slug AS province_slug, rc.province_name, rc.island,
              m.full_name, m.position_title, m.position_role, m.bidang, m.sort_order,
              m.term_label, m.short_bio, m.photo_file_id, m.published_at
       FROM regional_board_members m
       JOIN regional_chapters rc ON rc.province_code = m.province_code
       WHERE m.approval_status = 'dipublikasikan'
         AND m.is_published = 1
         AND m.archived_at IS NULL
       ORDER BY m.province_code ASC, CASE WHEN m.position_role = 'korwil' THEN 0 WHEN m.position_role = 'wakil_korwil' THEN 1 ELSE 2 END, m.sort_order ASC, m.full_name ASC`
    )
    .all() as Record<string, unknown>[];

  const regionalMembers = boardRows.map((r) =>
    sanitizePublicRecord({
      id: String(r.id),
      slug: `${String(r.province_slug)}-${slugifyProvinceOrEntity(String(r.full_name), String(r.id))}`,
      provinceCode: String(r.province_code),
      provinceSlug: String(r.province_slug),
      provinceName: String(r.province_name),
      island: String(r.island),
      fullName: cleanDemoLabel(r.full_name),
      positionTitle: String(r.position_title),
      positionRole: String(r.position_role || 'bidang'),
      bidang: String(r.bidang || 'Pengembangan Wilayah'),
      sortOrder: Number(r.sort_order || 50),
      termLabel: String(r.term_label || '2026–2027'),
      shortBio: String(r.short_bio || ''),
      photoUrl: r.photo_file_id ? `/api/public/directory/photo/${encodeURIComponent(String(r.photo_file_id))}` : null,
      publishedAt: r.published_at ? String(r.published_at) : null,
    })
  );

  const provinceFilter = String(filters?.province || '').trim().toLowerCase();
  const searchFilter = String(filters?.search || '').trim().toLowerCase();
  const posFilter = String(filters?.position || '').trim().toLowerCase();

  let filteredNational = org.positions.filter((p) => !p.isVacant && p.holderName);
  let filteredRegional = regionalMembers;

  if (provinceFilter && provinceFilter !== 'all' && provinceFilter !== 'semua') {
    filteredRegional = filteredRegional.filter(
      (m) => m.provinceCode === provinceFilter || m.provinceSlug.toLowerCase() === provinceFilter || m.provinceName.toLowerCase() === provinceFilter
    );
  }
  if (posFilter && posFilter !== 'all' && posFilter !== 'semua') {
    filteredRegional = filteredRegional.filter(
      (m) => m.positionRole.toLowerCase() === posFilter || m.positionTitle.toLowerCase().includes(posFilter)
    );
    filteredNational = filteredNational.filter((p) => p.title.toLowerCase().includes(posFilter) || p.tier.toLowerCase().includes(posFilter));
  }
  if (searchFilter) {
    filteredRegional = filteredRegional.filter((m) =>
      [m.fullName, m.positionTitle, m.bidang, m.provinceName].some((v) => v.toLowerCase().includes(searchFilter))
    );
    filteredNational = filteredNational.filter((p) =>
      [p.holderName || '', p.title, p.bidang].some((v) => v.toLowerCase().includes(searchFilter))
    );
  }

  return {
    stats: {
      totalProvinces: 38,
      activeChaptersCount: org.chaptersSummary.filter((c) => c.status === 'aktif').length,
      unformedChaptersCount: org.chaptersSummary.filter((c) => c.status !== 'aktif').length,
      publishedNationalCount: org.positions.filter((p) => !p.isVacant && p.holderName).length,
      publishedRegionalCount: regionalMembers.length,
    },
    leadership: {
      founders: filteredNational.filter((p) => p.tier === 'founder' || p.tier === 'co_founder'),
      executives: filteredNational.filter((p) => p.tier === 'pengurus_nasional' || p.tier === 'sekretariat_nasional'),
      bidang: filteredNational.filter((p) => p.tier === 'bidang'),
    },
    nationalPositions: filteredNational,
    regionalMembers: filteredRegional,
    chapters: org.chaptersSummary,
  };
}

export function buildPublicProvinceDirectoryDetail(db: DatabaseSync, slugOrCode: string) {
  const key = String(slugOrCode || '').trim().toLowerCase();
  const chapter = db
    .prepare(
      `SELECT rc.*, p.status AS legacy_province_status
       FROM regional_chapters rc
       JOIN provinces p ON p.code = rc.province_code
       WHERE LOWER(rc.province_code) = ? OR LOWER(rc.slug) = ?
       LIMIT 1`
    )
    .get(key, key) as Record<string, unknown> | undefined;

  if (!chapter) return null;

  const provCode = String(chapter.province_code);
  const membersRows = db
    .prepare(
      `SELECT id, full_name, position_title, position_role, bidang, sort_order, term_label, short_bio, photo_file_id, published_at
       FROM regional_board_members
       WHERE province_code = ? AND approval_status = 'dipublikasikan' AND is_published = 1 AND archived_at IS NULL
       ORDER BY CASE WHEN position_role = 'korwil' THEN 0 WHEN position_role = 'wakil_korwil' THEN 1 WHEN position_role = 'sekretaris' THEN 2 WHEN position_role = 'bendahara' THEN 3 ELSE 4 END, sort_order ASC, full_name ASC`
    )
    .all(provCode) as Record<string, unknown>[];

  const board = membersRows.map((r) =>
    sanitizePublicRecord({
      id: String(r.id),
      fullName: cleanDemoLabel(r.full_name),
      positionTitle: String(r.position_title),
      positionRole: String(r.position_role || 'bidang'),
      bidang: String(r.bidang || 'Pengembangan Wilayah'),
      sortOrder: Number(r.sort_order || 50),
      termLabel: String(r.term_label || '2026–2027'),
      shortBio: String(r.short_bio || ''),
      photoUrl: r.photo_file_id ? `/api/public/directory/photo/${encodeURIComponent(String(r.photo_file_id))}` : null,
      publishedAt: r.published_at ? String(r.published_at) : null,
    })
  );

  const coordinator = board.find((m) => m.positionRole === 'korwil') || null;
  const approvedLklCount = (
    db.prepare("SELECT COUNT(*) AS c FROM lkl_reports WHERE province_code = ? AND status = 'diterima'").get(provCode) as { c: number }
  ).c;
  const recentRegionalNews = db
    .prepare(
      `SELECT id, slug, title, excerpt, category, published_at
       FROM blog_posts
       WHERE status = 'diterbitkan' AND province_code = ?
       ORDER BY published_at DESC LIMIT 4`
    )
    .all(provCode) as Record<string, unknown>[];

  const publishedPrograms = db
    .prepare(
      `SELECT DISTINCT fp.id, fp.slug, fp.name, fp.bidang
       FROM flagship_programs fp
       JOIN lkl_reports l ON l.program_id = fp.id
       WHERE fp.is_public = 1 AND fp.soft_deleted_at IS NULL AND l.province_code = ? AND l.status = 'diterima'
       ORDER BY fp.id ASC LIMIT 6`
    )
    .all(provCode) as Record<string, unknown>[];

  const statusValue = board.length > 0 ? 'aktif' : String(chapter.status || 'belum_terbentuk');

  return sanitizePublicRecord({
    province: {
      code: provCode,
      slug: String(chapter.slug),
      name: String(chapter.province_name),
      island: String(chapter.island),
      status: statusValue,
      statusLabel:
        statusValue === 'aktif'
          ? 'Kepengurusan Resmi Terbentuk'
          : statusValue === 'pengajuan'
          ? 'Dalam Proses Pengesahan Nasional'
          : 'Belum Terbentuk',
      termLabel: String(chapter.term_label || '2026–2027'),
      publishedMembersCount: board.length,
      approvedActivitiesCount: approvedLklCount,
    },
    coordinator,
    board,
    positionHierarchy: [
      { role: 'korwil', label: 'Koordinator Wilayah', members: board.filter((b) => b.positionRole === 'korwil') },
      { role: 'wakil_korwil', label: 'Wakil Koordinator Wilayah', members: board.filter((b) => b.positionRole === 'wakil_korwil') },
      { role: 'sekretaris', label: 'Sekretaris Wilayah', members: board.filter((b) => b.positionRole === 'sekretaris') },
      { role: 'bendahara', label: 'Bendahara Wilayah', members: board.filter((b) => b.positionRole === 'bendahara') },
      { role: 'bidang', label: 'Divisi & Pengurus Bidang', members: board.filter((b) => !['korwil', 'wakil_korwil', 'sekretaris', 'bendahara'].includes(b.positionRole)) },
    ].filter((g) => g.members.length > 0),
    programs: publishedPrograms,
    recentNews: recentRegionalNews,
  });
}

export function buildPublicPartnersSnapshot(db: DatabaseSync, filters?: { category?: string; search?: string; onlyCommunities?: boolean }) {
  const categories = db
    .prepare(
      `SELECT id, slug, name, description, sort_order, show_in_marquee
       FROM partner_categories
       WHERE is_active = 1
       ORDER BY sort_order ASC, name ASC`
    )
    .all() as Array<{ id: string; slug: string; name: string; description: string; sort_order: number; show_in_marquee: number }>;

  const rows = db
    .prepare(
      `SELECT d.*, p.name AS province_name
       FROM partners_directory d
       LEFT JOIN provinces p ON p.code = d.province_code
       WHERE d.cooperation_status = 'dipublikasikan'
         AND d.archived_at IS NULL
       ORDER BY d.sort_order ASC, d.is_featured DESC, d.created_at DESC`
    )
    .all() as Record<string, unknown>[];

  const mapped = rows.map((r) => {
    const logoFileId = r.logo_file_id ? String(r.logo_file_id) : null;
    const partnerAccId = r.partner_account_id ? String(r.partner_account_id) : null;
    const slug = String(r.slug);
    const catSlug = String(r.category_slug || 'mitra-resmi');
    const catMeta = categories.find((c) => c.slug === catSlug);
    return sanitizePublicRecord({
      id: String(r.id),
      slug,
      profileUrl: partnerAccId ? `/mitra/profil/${encodeURIComponent(partnerAccId)}` : `/mitra/${encodeURIComponent(slug)}`,
      categorySlug: catSlug,
      categoryName: catMeta?.name || catSlug,
      name: cleanDemoLabel(r.name),
      shortName: cleanDemoLabel(r.short_name || r.name),
      provinceCode: r.province_code ? String(r.province_code) : null,
      provinceName: r.province_name ? String(r.province_name) : 'Nasional',
      logoUrl: logoFileId ? `/api/public/partners-directory/logo/${encodeURIComponent(logoFileId)}` : null,
      website: String(r.website || ''),
      description: String(r.description || ''),
      cooperationPeriod: String(r.cooperation_period || ''),
      cooperationStatus: String(r.cooperation_status),
      cooperationStatusLabel: 'Aktif · Dipublikasikan',
      relatedPrograms: String(r.related_programs || ''),
      isVerifiedOfficial: Boolean(r.is_verified_official),
      isFeatured: Boolean(r.is_featured),
      showInMarquee: Boolean(r.show_in_marquee) && Boolean(catMeta?.show_in_marquee ?? 1),
      publishedAt: r.published_at ? String(r.published_at) : null,
    });
  });

  // Also include approved legacy partner_accounts that are not already duplicated in partners_directory
  const linkedAccountIds = new Set(rows.map((r) => (r.partner_account_id ? String(r.partner_account_id) : '')).filter(Boolean));
  const legacyApproved = db
    .prepare(
      `SELECT id, organization_name, short_name, organization_type, sector, province_code, logo_file_id, website, cooperation_focus, organization_profile, created_at
       FROM partner_accounts
       WHERE status = 'aktif'
         AND verification_status IN ('disetujui', 'terverifikasi')
         AND portfolio_visible = 1
         AND consent_public_portfolio = 1
       ORDER BY portfolio_sort_order ASC, created_at DESC LIMIT 40`
    )
    .all() as Record<string, unknown>[];

  for (const acc of legacyApproved) {
    const accId = String(acc.id);
    if (linkedAccountIds.has(accId)) continue;
    const orgType = String(acc.organization_type || '').toLowerCase();
    const catSlug = orgType.includes('komunitas')
      ? 'komunitas'
      : orgType.includes('media')
      ? 'media-partner'
      : orgType.includes('support')
      ? 'support-partner'
      : orgType.includes('kolabor')
      ? 'kolaborator'
      : 'mitra-resmi';
    const catMeta = categories.find((c) => c.slug === catSlug);
    const provInfo = acc.province_code ? PROVINCE_BY_CODE.get(String(acc.province_code)) : null;
    mapped.push(
      sanitizePublicRecord({
        id: accId,
        slug: slugifyProvinceOrEntity(String(acc.organization_name), accId),
        profileUrl: `/mitra/profil/${encodeURIComponent(accId)}`,
        categorySlug: catSlug,
        categoryName: catMeta?.name || 'Mitra Resmi',
        name: cleanDemoLabel(acc.organization_name),
        shortName: cleanDemoLabel(acc.short_name || acc.organization_name),
        provinceCode: acc.province_code ? String(acc.province_code) : null,
        provinceName: provInfo?.name || 'Nasional',
        logoUrl: acc.logo_file_id ? `/api/public/partners/logo/${encodeURIComponent(String(acc.logo_file_id))}` : null,
        website: String(acc.website || ''),
        description: String(acc.organization_profile || acc.cooperation_focus || ''),
        cooperationPeriod: 'Aktif',
        cooperationStatus: 'dipublikasikan',
        cooperationStatusLabel: 'Mitra Terverifikasi',
        relatedPrograms: String(acc.cooperation_focus || ''),
        isVerifiedOfficial: true,
        isFeatured: true,
        showInMarquee: Boolean(acc.logo_file_id),
        publishedAt: String(acc.created_at || ''),
      })
    );
  }

  const catFilter = String(filters?.category || '').trim().toLowerCase();
  const qFilter = String(filters?.search || '').trim().toLowerCase();
  let items = mapped;
  if (filters?.onlyCommunities) {
    items = items.filter((i) => i.categorySlug === 'komunitas');
  } else if (catFilter && catFilter !== 'all' && catFilter !== 'semua') {
    items = items.filter((i) => i.categorySlug.toLowerCase() === catFilter);
  }
  if (qFilter) {
    items = items.filter((i) =>
      [i.name, i.shortName, i.description, i.relatedPrograms, i.provinceName].some((v) => v.toLowerCase().includes(qFilter))
    );
  }

  const marqueeItems = items.filter((i) => i.showInMarquee && i.logoUrl);

  return {
    categories: categories.map((c) => ({
      id: c.id,
      slug: c.slug,
      name: c.name,
      description: c.description,
      sortOrder: c.sort_order,
      showInMarquee: Boolean(c.show_in_marquee),
      count: mapped.filter((m) => m.categorySlug === c.slug).length,
    })),
    items,
    marqueeItems,
    stats: {
      totalPublished: mapped.length,
      officialPartnersCount: mapped.filter((m) => m.categorySlug === 'mitra-resmi').length,
      communitiesCount: mapped.filter((m) => m.categorySlug === 'komunitas').length,
    },
  };
}

export function registerOrgBoardAndPartnersRoutes(app: Express): void {
  // ==================== PUBLIC ENDPOINTS: ORG HIERARCHY, DIRECTORY & PARTNERS ====================

  app.get('/api/public/organization/hierarchy', (_req: Request, res: Response) => {
    const db = getDb();
    res.setHeader('Cache-Control', 'public, max-age=30');
    res.json(buildPublicOrganizationSnapshot(db));
  });

  app.get('/api/public/directory', (req: Request, res: Response) => {
    const db = getDb();
    const province = req.query.province ? String(req.query.province) : undefined;
    const search = req.query.search ? String(req.query.search) : undefined;
    const position = req.query.position ? String(req.query.position) : undefined;
    const level = req.query.level ? String(req.query.level) : undefined;
    res.setHeader('Cache-Control', 'public, max-age=30');
    res.json(buildPublicDirectorySnapshot(db, { province, search, position, level }));
  });

  app.get('/api/public/directory/photo/:fileId', (req: Request, res: Response) => {
    const db = getDb();
    const fileId = String(req.params.fileId || '').trim();
    const pubBoard = db
      .prepare(
        `SELECT id FROM regional_board_members
         WHERE photo_file_id = ? AND approval_status = 'dipublikasikan' AND is_published = 1 AND archived_at IS NULL
         LIMIT 1`
      )
      .get(fileId);
    const pubPos = pubBoard
      ? null
      : db
          .prepare(
            `SELECT id FROM organization_positions
             WHERE photo_file_id = ? AND status = 'aktif' AND COALESCE(is_public, 1) = 1
             LIMIT 1`
          )
          .get(fileId);

    if (!pubBoard && !pubPos) {
      res.status(404).json({ error: 'Foto resmi publik tidak tersedia atau belum disahkan untuk publikasi.' });
      return;
    }
    if (!streamStoredFile(res, db, fileId, false)) {
      res.status(404).json({ error: 'Berkas foto tidak ditemukan.' });
    }
  });

  app.get('/api/public/directory/:provinceSlug', (req: Request, res: Response) => {
    const db = getDb();
    const detail = buildPublicProvinceDirectoryDetail(db, String(req.params.provinceSlug || ''));
    if (!detail) {
      res.status(404).json({ error: 'Wilayah provinsi tidak ditemukan dalam direktori SATU DPBI.', code: 404 });
      return;
    }
    res.setHeader('Cache-Control', 'public, max-age=30');
    res.json(detail);
  });

  app.get('/api/public/partners-directory', (req: Request, res: Response) => {
    const db = getDb();
    const category = req.query.category ? String(req.query.category) : undefined;
    const search = req.query.search ? String(req.query.search) : undefined;
    res.setHeader('Cache-Control', 'public, max-age=30');
    res.json(buildPublicPartnersSnapshot(db, { category, search }));
  });

  app.get('/api/public/partners-directory/logo/:fileId', (req: Request, res: Response) => {
    const db = getDb();
    const fileId = String(req.params.fileId || '').trim();
    const eligible = db
      .prepare(
        `SELECT id FROM partners_directory
         WHERE logo_file_id = ? AND cooperation_status = 'dipublikasikan' AND archived_at IS NULL
         LIMIT 1`
      )
      .get(fileId);
    if (!eligible) {
      res.status(404).json({ error: 'Logo mitra atau komunitas publik tidak ditemukan.' });
      return;
    }
    if (!streamStoredFile(res, db, fileId, false)) {
      res.status(404).json({ error: 'Berkas logo tidak ditemukan.' });
    }
  });

  app.get('/api/public/partners-directory/:slug', (req: Request, res: Response) => {
    const db = getDb();
    const slug = String(req.params.slug || '').trim().toLowerCase();
    const snap = buildPublicPartnersSnapshot(db);
    const partner = snap.items.find((p) => p.slug.toLowerCase() === slug || p.id.toLowerCase() === slug);
    if (!partner) {
      res.status(404).json({ error: 'Profil mitra atau komunitas tidak ditemukan.', code: 404 });
      return;
    }
    res.setHeader('Cache-Control', 'public, max-age=30');
    res.json({ partner });
  });

  // ==================== REGIONAL BOARD MANAGEMENT (KORWIL + NATIONAL REVIEW) ====================

  const ensureOrgBoardAccess = (req: AuthenticatedRequest, res: Response): boolean => {
    const user = req.authUser;
    if (!user) {
      res.status(401).json({ error: 'Autentikasi diperlukan.' });
      return false;
    }
    if (NATIONAL_APPROVER_ROLES.has(user.role) || user.role === 'koordinator_wilayah') {
      return true;
    }
    res.status(403).json({ error: 'Hanya Koordinator Wilayah atau Pengurus Nasional yang dapat mengakses modul ini.', code: 403 });
    return false;
  };

  app.get('/api/org-board/members', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    if (!ensureOrgBoardAccess(req, res)) return;
    const db = getDb();
    const user = req.authUser!;
    const requestedProv = req.query.provinceCode ? String(req.query.provinceCode).trim() : '';

    if (user.role === 'koordinator_wilayah') {
      if (!user.provinceCode) {
        res.status(403).json({ error: 'Akun Koordinator Wilayah belum memiliki penugasan provinsi yang sah.', code: 403 });
        return;
      }
      if (requestedProv && requestedProv !== user.provinceCode) {
        res.status(403).json({
          error: `Akses wilayah ditolak: Koordinator Wilayah hanya berwenang mengelola Provinsi ${PROVINCE_BY_CODE.get(user.provinceCode)?.name || user.provinceCode}.`,
          code: 403,
        });
        return;
      }
    }

    const effectiveProv = user.role === 'koordinator_wilayah' ? user.provinceCode! : requestedProv;
    const statusFilter = req.query.status ? String(req.query.status).trim() : '';

    const where: string[] = [];
    const params: string[] = [];
    if (effectiveProv) {
      where.push('m.province_code = ?');
      params.push(effectiveProv);
    }
    if (statusFilter && statusFilter !== 'semua') {
      where.push('m.approval_status = ?');
      params.push(statusFilter);
    }

    const sql = `
      SELECT m.*, rc.province_name, rc.slug AS province_slug, rc.status AS chapter_status,
             p.member_number AS linked_member_number
      FROM regional_board_members m
      JOIN regional_chapters rc ON rc.province_code = m.province_code
      LEFT JOIN personnel p ON p.id = m.personnel_id
      ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
      ORDER BY m.province_code ASC, CASE WHEN m.position_role = 'korwil' THEN 0 WHEN m.position_role = 'wakil_korwil' THEN 1 ELSE 2 END, m.sort_order ASC, m.updated_at DESC
    `;

    const rows = db.prepare(sql).all(...params) as Record<string, unknown>[];
    const chapters = db
      .prepare('SELECT province_code, slug, province_name, island, status, term_label, coordinator_name, published_members_count FROM regional_chapters ORDER BY province_code ASC')
      .all() as Record<string, unknown>[];

    res.json({
      scopeProvinceCode: user.role === 'koordinator_wilayah' ? user.provinceCode : null,
      isNationalReviewer: NATIONAL_APPROVER_ROLES.has(user.role),
      chapters,
      members: rows.map((r) => {
        let pendingChanges: Record<string, unknown> | null = null;
        if (r.pending_changes_json) {
          try {
            pendingChanges = JSON.parse(String(r.pending_changes_json)) as Record<string, unknown>;
          } catch {
            pendingChanges = null;
          }
        }
        return {
          id: String(r.id),
          provinceCode: String(r.province_code),
          provinceName: String(r.province_name),
          provinceSlug: String(r.province_slug),
          chapterStatus: String(r.chapter_status),
          personnelId: r.personnel_id ? String(r.personnel_id) : null,
          linkedMemberNumber: r.linked_member_number ? String(r.linked_member_number) : null,
          fullName: String(r.full_name),
          positionTitle: String(r.position_title),
          positionRole: String(r.position_role || 'bidang'),
          bidang: String(r.bidang || 'Pengembangan Wilayah'),
          sortOrder: Number(r.sort_order || 50),
          termLabel: String(r.term_label || '2026–2027'),
          shortBio: String(r.short_bio || ''),
          photoFileId: r.photo_file_id ? String(r.photo_file_id) : null,
          photoPreviewUrl: r.photo_file_id ? `/api/org-board/photo/preview/${encodeURIComponent(String(r.photo_file_id))}` : null,
          photoWidth: Number(r.photo_width || 0),
          photoHeight: Number(r.photo_height || 0),
          approvalStatus: String(r.approval_status),
          isPublished: Boolean(r.is_published),
          hasPendingRevision: Boolean(r.has_pending_revision),
          pendingChanges,
          submittedByName: r.submitted_by_name ? String(r.submitted_by_name) : null,
          submittedAt: r.submitted_at ? String(r.submitted_at) : null,
          reviewedByName: r.reviewed_by_name ? String(r.reviewed_by_name) : null,
          reviewedAt: r.reviewed_at ? String(r.reviewed_at) : null,
          reviewNote: r.review_note ? String(r.review_note) : null,
          revisionReason: r.revision_reason ? String(r.revision_reason) : null,
          approvedAt: r.approved_at ? String(r.approved_at) : null,
          publishedAt: r.published_at ? String(r.published_at) : null,
          archivedAt: r.archived_at ? String(r.archived_at) : null,
          updatedAt: String(r.updated_at),
        };
      }),
    });
  });

  app.get('/api/org-board/personnel-lookup', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    if (!ensureOrgBoardAccess(req, res)) return;
    const db = getDb();
    const user = req.authUser!;
    const reqProv = req.query.provinceCode ? String(req.query.provinceCode).trim() : '';
    const q = String(req.query.q || '').trim().toLowerCase();

    if (user.role === 'koordinator_wilayah' && reqProv && reqProv !== user.provinceCode) {
      res.status(403).json({ error: 'Tidak berwenang mencari personel provinsi lain.', code: 403 });
      return;
    }

    const effectiveProv = user.role === 'koordinator_wilayah' ? user.provinceCode || '' : reqProv;
    const where = ['soft_deleted_at IS NULL', 'archived_at IS NULL'];
    const params: string[] = [];
    if (effectiveProv) {
      where.push('province_code = ?');
      params.push(effectiveProv);
    }
    if (q) {
      where.push('(LOWER(full_name) LIKE ? OR LOWER(member_number) LIKE ?)');
      params.push(`%${q}%`, `%${q}%`);
    }
    const rows = db
      .prepare(
        `SELECT id, member_number, full_name, province_code, school_name, role_code, position_title, verification_status
         FROM personnel WHERE ${where.join(' AND ')}
         ORDER BY full_name ASC LIMIT 40`
      )
      .all(...params) as Record<string, unknown>[];

    res.json({
      personnel: rows.map((r) => ({
        id: String(r.id),
        memberNumber: String(r.member_number),
        fullName: cleanDemoLabel(r.full_name),
        provinceCode: String(r.province_code),
        schoolName: String(r.school_name || ''),
        roleCode: String(r.role_code || 'duta'),
        positionTitle: String(r.position_title || ''),
        verificationStatus: String(r.verification_status || ''),
      })),
    });
  });

  app.get('/api/org-board/photo/preview/:fileId', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    if (!ensureOrgBoardAccess(req, res)) return;
    const db = getDb();
    const user = req.authUser!;
    const fileId = String(req.params.fileId || '').trim();
    const sf = db
      .prepare("SELECT id, uploaded_by FROM stored_files WHERE id = ? AND module IN ('org_board_portrait', 'curated_gallery') AND is_archived = 0 LIMIT 1")
      .get(fileId) as { id: string; uploaded_by: string } | undefined;
    if (!sf) {
      res.status(404).json({ error: 'Berkas pratinjau foto tidak ditemukan.' });
      return;
    }
    if (user.role === 'koordinator_wilayah') {
      const ownsOrSameProvince =
        sf.uploaded_by === user.id ||
        Boolean(
          db
            .prepare('SELECT id FROM regional_board_members WHERE photo_file_id = ? AND province_code = ? LIMIT 1')
            .get(fileId, user.provinceCode || '')
        );
      if (!ownsOrSameProvince) {
        res.status(403).json({ error: 'Tidak berwenang melihat foto pratinjau wilayah lain.', code: 403 });
        return;
      }
    }
    if (!streamStoredFile(res, db, fileId, false)) {
      res.status(404).json({ error: 'Berkas gambar tidak ditemukan di penyimpanan.' });
    }
  });

  app.post(
    '/api/org-board/photo/upload',
    requireAuth,
    portraitUpload.single('file'),
    (req: AuthenticatedRequest, res: Response) => {
      if (!ensureOrgBoardAccess(req, res)) return;
      const user = req.authUser!;
      if (!req.file?.buffer) {
        res.status(422).json({ error: 'Pilih file foto resmi (JPG, PNG, atau WebP) terlebih dahulu.' });
        return;
      }
      const magic = inspectFileMagicBytes(req.file.buffer, req.file.mimetype, req.file.originalname, {
        allowOfficeDocs: false,
      });
      if (!magic.valid || !magic.detectedMime.startsWith('image/')) {
        res.status(422).json({
          error: magic.reason || 'Berkas ditolak: magic bytes tidak sesuai dengan gambar PNG, JPEG, atau WebP yang valid.',
        });
        return;
      }
      const dims = parseImageDimensionsFromBuffer(req.file.buffer);
      const portraitCheck = validateFormalPortraitDimensions(dims, { minWidth: 300, minHeight: 400 });
      if (!portraitCheck.ok) {
        res.status(422).json({ error: portraitCheck.error || 'Foto tidak memenuhi standar pas foto formal 3:4.' });
        return;
      }

      const db = getDb();
      const fileId = crypto.randomUUID();
      const ext = dims.mimeType === 'image/png' ? '.png' : dims.mimeType === 'image/webp' ? '.webp' : '.jpg';
      const storedName = `${fileId}${ext}`;
      fs.mkdirSync(PRIVATE_STORAGE_DIR, { recursive: true });
      fs.writeFileSync(path.join(PRIVATE_STORAGE_DIR, storedName), req.file.buffer);
      const checksum = crypto.createHash('sha256').update(req.file.buffer).digest('hex');
      const now = new Date().toISOString();

      db.prepare(
        `INSERT INTO stored_files (id, original_name, stored_name, mime_type, size_bytes, checksum_sha256, module, uploaded_by, is_archived, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 'org_board_portrait', ?, 0, ?)`
      ).run(fileId, req.file.originalname || `portrait${ext}`, storedName, magic.detectedMime, req.file.size, checksum, user.id, now);

      writeAuditLog(db, user, 'UPLOAD_ORG_BOARD_PORTRAIT', 'stored_files', fileId, 'berhasil', `${dims.width}x${dims.height}`);

      res.status(201).json({
        ok: true,
        fileId,
        width: dims.width,
        height: dims.height,
        aspectRatio: dims.aspectRatio,
        mimeType: magic.detectedMime,
        sizeBytes: req.file.size,
        warning: portraitCheck.warning,
        previewUrl: `/api/org-board/photo/preview/${encodeURIComponent(fileId)}`,
      });
    }
  );

  app.post('/api/org-board/members', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    if (!ensureOrgBoardAccess(req, res)) return;
    const db = getDb();
    const user = req.authUser!;
    const b = req.body ?? {};
    const provinceCode = String(b.provinceCode || user.provinceCode || '').trim();
    if (!provinceCode || !PROVINCE_BY_CODE.has(provinceCode)) {
      res.status(422).json({ error: 'Kode provinsi (38 provinsi) wajib valid.' });
      return;
    }
    if (user.role === 'koordinator_wilayah' && provinceCode !== user.provinceCode) {
      res.status(403).json({
        error: 'Pelanggaran wilayah: Koordinator Wilayah hanya boleh menambah pengurus untuk provinsi penugasannya sendiri.',
        code: 403,
      });
      return;
    }

    const fullName = String(b.fullName || '').trim();
    const positionTitle = String(b.positionTitle || '').trim();
    if (fullName.length < 3 || positionTitle.length < 3) {
      res.status(422).json({ error: 'Nama lengkap dan nama jabatan pengurus wajib diisi minimal 3 karakter.' });
      return;
    }

    const personnelId = b.personnelId ? String(b.personnelId).trim() : null;
    if (personnelId) {
      const pRow = db.prepare('SELECT id, province_code FROM personnel WHERE id = ? AND soft_deleted_at IS NULL LIMIT 1').get(personnelId) as
        | { id: string; province_code: string }
        | undefined;
      if (!pRow) {
        res.status(404).json({ error: 'Data personel yang ditautkan tidak ditemukan.' });
        return;
      }
    }

    const photoFileId = b.photoFileId ? String(b.photoFileId).trim() : null;
    if (photoFileId) {
      const sf = db.prepare('SELECT id FROM stored_files WHERE id = ? AND is_archived = 0 LIMIT 1').get(photoFileId);
      if (!sf) {
        res.status(422).json({ error: 'ID file foto formal tidak valid.' });
        return;
      }
    }

    const id = `rbm-${crypto.randomUUID().slice(0, 10)}`;
    const now = new Date().toISOString();
    const positionRole = ['korwil', 'wakil_korwil', 'sekretaris', 'bendahara', 'bidang', 'anggota'].includes(String(b.positionRole || ''))
      ? String(b.positionRole)
      : 'bidang';

    db.prepare(
      `INSERT INTO regional_board_members (
        id, province_code, personnel_id, unit_code, full_name, position_title, position_role, bidang, sort_order,
        term_label, short_bio, photo_file_id, photo_width, photo_height, photo_crop_meta_json,
        approval_status, is_published, has_pending_revision, submitted_by_user_id, submitted_by_name, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draf', 0, 0, ?, ?, ?, ?)`
    ).run(
      id,
      provinceCode,
      personnelId,
      b.unitCode ? String(b.unitCode) : 'wilayah_provinsi',
      fullName,
      positionTitle,
      positionRole,
      String(b.bidang || 'Pengembangan Wilayah').trim(),
      Number.isFinite(Number(b.sortOrder)) ? Number(b.sortOrder) : 50,
      String(b.termLabel || '2026–2027').trim(),
      String(b.shortBio || '').trim().slice(0, 400),
      photoFileId,
      Number(b.photoWidth || 0),
      Number(b.photoHeight || 0),
      b.photoCropMeta ? JSON.stringify(b.photoCropMeta) : null,
      user.id,
      user.fullName,
      now,
      now
    );

    db.prepare(
      `INSERT INTO regional_board_revisions (id, board_member_id, province_code, from_status, to_status, actor_user_id, actor_name, actor_role, after_json, note, created_at)
       VALUES (?, ?, ?, 'baru', 'draf', ?, ?, ?, ?, ?, ?)`
    ).run(
      crypto.randomUUID(),
      id,
      provinceCode,
      user.id,
      user.fullName,
      user.role,
      JSON.stringify({ fullName, positionTitle, positionRole, bidang: b.bidang || 'Pengembangan Wilayah', termLabel: b.termLabel || '2026–2027' }),
      'Membuat draf pengurus wilayah',
      now
    );

    writeAuditLog(db, user, 'CREATE_REGIONAL_BOARD_DRAFT', 'regional_board_member', id, 'berhasil', `${fullName} (${provinceCode})`, { provinceCode });
    res.status(201).json({ ok: true, id, approvalStatus: 'draf' });
  });

  app.patch('/api/org-board/members/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    if (!ensureOrgBoardAccess(req, res)) return;
    const db = getDb();
    const user = req.authUser!;
    const id = String(req.params.id || '');
    const existing = db.prepare('SELECT * FROM regional_board_members WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Data pengurus wilayah tidak ditemukan.' });
      return;
    }
    const provinceCode = String(existing.province_code);
    if (user.role === 'koordinator_wilayah' && provinceCode !== user.provinceCode) {
      res.status(403).json({ error: 'Pelanggaran wilayah: tidak berwenang mengubah pengurus provinsi lain.', code: 403 });
      return;
    }

    const b = req.body ?? {};
    const now = new Date().toISOString();
    const nextValues = {
      fullName: b.fullName !== undefined ? String(b.fullName).trim() : String(existing.full_name),
      positionTitle: b.positionTitle !== undefined ? String(b.positionTitle).trim() : String(existing.position_title),
      positionRole: b.positionRole !== undefined ? String(b.positionRole).trim() : String(existing.position_role),
      bidang: b.bidang !== undefined ? String(b.bidang).trim() : String(existing.bidang),
      sortOrder: b.sortOrder !== undefined ? Number(b.sortOrder) : Number(existing.sort_order),
      termLabel: b.termLabel !== undefined ? String(b.termLabel).trim() : String(existing.term_label),
      shortBio: b.shortBio !== undefined ? String(b.shortBio).trim().slice(0, 400) : String(existing.short_bio || ''),
      personnelId: b.personnelId !== undefined ? (b.personnelId ? String(b.personnelId).trim() : null) : (existing.personnel_id ? String(existing.personnel_id) : null),
      photoFileId: b.photoFileId !== undefined ? (b.photoFileId ? String(b.photoFileId).trim() : null) : (existing.photo_file_id ? String(existing.photo_file_id) : null),
      photoWidth: b.photoWidth !== undefined ? Number(b.photoWidth) : Number(existing.photo_width || 0),
      photoHeight: b.photoHeight !== undefined ? Number(b.photoHeight) : Number(existing.photo_height || 0),
    };

    const currentStatus = String(existing.approval_status);
    // CRITICAL REQUIREMENT (Bagian IV §5): Never overwrite already-published public data before National approval!
    if (Boolean(existing.is_published) || currentStatus === 'dipublikasikan' || currentStatus === 'disetujui') {
      db.prepare(
        `UPDATE regional_board_members
         SET pending_changes_json = ?, has_pending_revision = 1, updated_at = ?
         WHERE id = ?`
      ).run(JSON.stringify(nextValues), now, id);

      db.prepare(
        `INSERT INTO regional_board_revisions (id, board_member_id, province_code, from_status, to_status, actor_user_id, actor_name, actor_role, before_json, after_json, note, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        crypto.randomUUID(),
        id,
        provinceCode,
        currentStatus,
        currentStatus,
        user.id,
        user.fullName,
        user.role,
        JSON.stringify({
          fullName: existing.full_name,
          positionTitle: existing.position_title,
          positionRole: existing.position_role,
          bidang: existing.bidang,
          sortOrder: existing.sort_order,
          termLabel: existing.term_label,
          shortBio: existing.short_bio,
          photoFileId: existing.photo_file_id,
        }),
        JSON.stringify(nextValues),
        'Menyimpan rancangan perubahan (data publik tetap dipertahankan hingga disetujui Nasional)',
        now
      );

      writeAuditLog(db, user, 'STAGE_REGIONAL_BOARD_CHANGE', 'regional_board_member', id, 'berhasil', `Perubahan bertahap untuk ${existing.full_name}`, { provinceCode });
      res.json({ ok: true, staged: true, approvalStatus: currentStatus });
      return;
    }

    db.prepare(
      `UPDATE regional_board_members
       SET full_name = ?, position_title = ?, position_role = ?, bidang = ?, sort_order = ?, term_label = ?, short_bio = ?,
           personnel_id = ?, photo_file_id = ?, photo_width = ?, photo_height = ?, updated_at = ?
       WHERE id = ?`
    ).run(
      nextValues.fullName,
      nextValues.positionTitle,
      nextValues.positionRole,
      nextValues.bidang,
      nextValues.sortOrder,
      nextValues.termLabel,
      nextValues.shortBio,
      nextValues.personnelId,
      nextValues.photoFileId,
      nextValues.photoWidth,
      nextValues.photoHeight,
      now,
      id
    );

    writeAuditLog(db, user, 'UPDATE_REGIONAL_BOARD_DRAFT', 'regional_board_member', id, 'berhasil', nextValues.fullName, { provinceCode });
    res.json({ ok: true, staged: false, approvalStatus: currentStatus });
  });

  app.post('/api/org-board/members/:id/submit', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    if (!ensureOrgBoardAccess(req, res)) return;
    const db = getDb();
    const user = req.authUser!;
    const id = String(req.params.id || '');
    const existing = db.prepare('SELECT * FROM regional_board_members WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Pengurus wilayah tidak ditemukan.' });
      return;
    }
    const provinceCode = String(existing.province_code);
    if (user.role === 'koordinator_wilayah' && provinceCode !== user.provinceCode) {
      res.status(403).json({ error: 'Pelanggaran wilayah: tidak berwenang mengajukan pengurus provinsi lain.', code: 403 });
      return;
    }

    let effPhotoId = existing.photo_file_id;
    if (existing.pending_changes_json) {
      try {
        const pending = JSON.parse(String(existing.pending_changes_json)) as Record<string, unknown>;
        if (pending.photoFileId) effPhotoId = pending.photoFileId;
      } catch {
        // keep
      }
    }
    if (!effPhotoId) {
      res.status(422).json({ error: 'Unggah dan konfirmasi foto formal 3:4 terlebih dahulu sebelum mengajukan ke Nasional.' });
      return;
    }

    const fromStatus = String(existing.approval_status);
    const isStagedUpdate = Boolean(existing.is_published) && Boolean(existing.has_pending_revision);
    const toStatus: BoardWorkflowStatus = isStagedUpdate
      ? 'dipublikasikan'
      : fromStatus === 'revisi'
      ? 'diajukan_ulang'
      : 'diajukan_korwil';
    const note = String(req.body?.note || '').trim();
    const now = new Date().toISOString();

    if (!isStagedUpdate) {
      db.prepare(
        `UPDATE regional_board_members
         SET approval_status = ?, submitted_by_user_id = ?, submitted_by_name = ?, submitted_at = ?, updated_at = ?
         WHERE id = ?`
      ).run(toStatus, user.id, user.fullName, now, now, id);
    } else {
      db.prepare(
        `UPDATE regional_board_members
         SET submitted_by_user_id = ?, submitted_by_name = ?, submitted_at = ?, updated_at = ?
         WHERE id = ?`
      ).run(user.id, user.fullName, now, now, id);
    }

    db.prepare(
      `INSERT INTO regional_board_submissions (id, board_member_id, province_code, submission_type, status, submitted_by_user_id, submitted_by_name, note, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      crypto.randomUUID(),
      id,
      provinceCode,
      isStagedUpdate ? 'perubahan_data_sah' : fromStatus === 'revisi' ? 'pengajuan_ulang' : 'baru',
      isStagedUpdate ? 'diajukan_korwil' : toStatus,
      user.id,
      user.fullName,
      note || 'Pengajuan pengesahan pengurus wilayah',
      now
    );

    db.prepare(
      `INSERT INTO regional_board_revisions (id, board_member_id, province_code, from_status, to_status, actor_user_id, actor_name, actor_role, note, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      crypto.randomUUID(),
      id,
      provinceCode,
      fromStatus,
      isStagedUpdate ? 'perubahan_diajukan' : toStatus,
      user.id,
      user.fullName,
      user.role,
      note || 'Diajukan oleh Koordinator Wilayah untuk pemeriksaan Nasional',
      now
    );

    syncRegionalChapterAggregate(db, provinceCode);
    const provName = PROVINCE_BY_CODE.get(provinceCode)?.name || provinceCode;
    const natUsers = db
      .prepare("SELECT id FROM users WHERE role IN ('super_admin', 'wakil_super_admin', 'pengurus_nasional', 'sekretariat_nasional') AND account_status = 'aktif' LIMIT 12")
      .all() as { id: string }[];
    for (const nu of natUsers) {
      createNotificationIdempotent(db, {
        userId: nu.id,
        category: 'persetujuan',
        title: `Pengajuan Pengurus Wilayah ${provName}`,
        message: `${user.fullName} mengajukan verifikasi ${String(existing.full_name)} (${String(existing.position_title)}).`,
        targetPath: '/pengurus-wilayah',
      });
    }

    writeAuditLog(db, user, 'SUBMIT_REGIONAL_BOARD', 'regional_board_member', id, 'berhasil', `${provinceCode} -> ${toStatus}`, { provinceCode });
    res.json({ ok: true, approvalStatus: toStatus, isStagedUpdate });
  });

  app.post('/api/org-board/members/:id/review', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!NATIONAL_APPROVER_ROLES.has(user.role)) {
      res.status(403).json({ error: 'Pengesahan dan publikasi pengurus wilayah hanya dapat dilakukan oleh Pengurus Nasional / Super Admin.', code: 403 });
      return;
    }
    const db = getDb();
    const id = String(req.params.id || '');
    const existing = db.prepare('SELECT * FROM regional_board_members WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Pengurus wilayah tidak ditemukan.' });
      return;
    }

    const action = String(req.body?.action || '').trim(); // 'review_start' | 'revision' | 'approve' | 'publish' | 'archive'
    const note = String(req.body?.note || '').trim();
    const revisionReason = String(req.body?.revisionReason || req.body?.reason || note || '').trim();
    const now = new Date().toISOString();
    const provinceCode = String(existing.province_code);
    const fromStatus = String(existing.approval_status);

    let nextStatus: BoardWorkflowStatus = fromStatus as BoardWorkflowStatus;
    let isPublished = Number(existing.is_published || 0);
    let archivedAt = existing.archived_at ? String(existing.archived_at) : null;

    if (action === 'review_start') {
      nextStatus = 'ditinjau_nasional';
    } else if (action === 'revision') {
      if (!revisionReason) {
        res.status(422).json({ error: 'Alasan revisi wajib diisi saat mengembalikan pengajuan ke Korwil.' });
        return;
      }
      if (!Boolean(existing.is_published)) {
        nextStatus = 'revisi';
      }
      // If a staged revision on an already-published member is rejected for revision, keep live published data intact and clear/update review note!
    } else if (action === 'approve') {
      nextStatus = 'disetujui';
    } else if (action === 'publish') {
      nextStatus = 'dipublikasikan';
      isPublished = 1;
      archivedAt = null;
      // Merge staged changes atomically into live published columns if any!
      if (existing.pending_changes_json) {
        try {
          const pending = JSON.parse(String(existing.pending_changes_json)) as Record<string, unknown>;
          db.prepare(
            `UPDATE regional_board_members
             SET full_name = COALESCE(?, full_name),
                 position_title = COALESCE(?, position_title),
                 position_role = COALESCE(?, position_role),
                 bidang = COALESCE(?, bidang),
                 sort_order = COALESCE(?, sort_order),
                 term_label = COALESCE(?, term_label),
                 short_bio = COALESCE(?, short_bio),
                 personnel_id = ?,
                 photo_file_id = COALESCE(?, photo_file_id),
                 photo_width = COALESCE(?, photo_width),
                 photo_height = COALESCE(?, photo_height),
                 pending_changes_json = NULL,
                 has_pending_revision = 0
             WHERE id = ?`
          ).run(
            pending.fullName ? String(pending.fullName) : null,
            pending.positionTitle ? String(pending.positionTitle) : null,
            pending.positionRole ? String(pending.positionRole) : null,
            pending.bidang ? String(pending.bidang) : null,
            pending.sortOrder !== undefined ? Number(pending.sortOrder) : null,
            pending.termLabel ? String(pending.termLabel) : null,
            pending.shortBio !== undefined ? String(pending.shortBio) : null,
            pending.personnelId !== undefined
              ? pending.personnelId
                ? String(pending.personnelId)
                : null
              : existing.personnel_id
              ? String(existing.personnel_id)
              : null,
            pending.photoFileId ? String(pending.photoFileId) : null,
            pending.photoWidth !== undefined ? Number(pending.photoWidth) : null,
            pending.photoHeight !== undefined ? Number(pending.photoHeight) : null,
            id
          );
        } catch {
          // ignore malformed pending json
        }
      }
    } else if (action === 'archive') {
      nextStatus = 'diarsipkan';
      isPublished = 0;
      archivedAt = now;
    } else {
      res.status(422).json({ error: 'Aksi pemeriksaan tidak valid.' });
      return;
    }

    db.prepare(
      `UPDATE regional_board_members
       SET approval_status = ?,
           is_published = ?,
           has_pending_revision = CASE WHEN ? IN ('publish', 'archive') THEN 0 ELSE has_pending_revision END,
           pending_changes_json = CASE WHEN ? = 'publish' THEN NULL ELSE pending_changes_json END,
           reviewed_by_user_id = ?,
           reviewed_by_name = ?,
           reviewed_at = ?,
           review_note = ?,
           revision_reason = ?,
           approved_at = CASE WHEN ? IN ('approve', 'publish') THEN COALESCE(approved_at, ?) ELSE approved_at END,
           published_at = CASE WHEN ? = 'publish' THEN COALESCE(published_at, ?) ELSE published_at END,
           archived_at = ?,
           updated_at = ?
       WHERE id = ?`
    ).run(
      nextStatus,
      isPublished,
      action,
      action,
      user.id,
      user.fullName,
      now,
      note || null,
      action === 'revision' ? revisionReason : null,
      action,
      now,
      action,
      now,
      archivedAt,
      now,
      id
    );

    db.prepare(
      `UPDATE regional_board_submissions
       SET status = ?, reviewed_by_user_id = ?, reviewed_by_name = ?, revision_reason = ?, decided_at = ?
       WHERE board_member_id = ? AND decided_at IS NULL`
    ).run(nextStatus, user.id, user.fullName, action === 'revision' ? revisionReason : null, now, id);

    db.prepare(
      `INSERT INTO regional_board_revisions (id, board_member_id, province_code, from_status, to_status, actor_user_id, actor_name, actor_role, note, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      crypto.randomUUID(),
      id,
      provinceCode,
      fromStatus,
      nextStatus,
      user.id,
      user.fullName,
      user.role,
      action === 'revision' ? `Revisi: ${revisionReason}` : note || `Status berubah menjadi ${nextStatus}`,
      now
    );

    syncRegionalChapterAggregate(db, provinceCode);
    invalidatePublicDirectoryCache();

    if (existing.submitted_by_user_id) {
      createNotificationIdempotent(db, {
        userId: String(existing.submitted_by_user_id),
        category: 'persetujuan',
        title: `Hasil Tinjauan Pengurus Wilayah (${nextStatus})`,
        message:
          action === 'revision'
            ? `${String(existing.full_name)} dikembalikan untuk revisi: ${revisionReason}`
            : `${String(existing.full_name)} kini berstatus ${nextStatus}.`,
        targetPath: '/pengurus-wilayah',
      });
    }

    writeAuditLog(db, user, `REVIEW_REGIONAL_BOARD_${action.toUpperCase()}`, 'regional_board_member', id, 'berhasil', `${provinceCode}: ${fromStatus} -> ${nextStatus}`, { provinceCode });
    writeActivityTimeline(
      db,
      'Organisasi',
      `Pengesahan Pengurus Wilayah (${nextStatus})`,
      `${String(existing.full_name)} (${String(existing.position_title)}) diperbarui menjadi status ${nextStatus}.`,
      user.fullName,
      provinceCode,
      null,
      '/pengurus-wilayah'
    );

    res.json({ ok: true, approvalStatus: nextStatus, isPublished: Boolean(isPublished) });
  });

  app.get('/api/org-board/members/:id/revisions', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    if (!ensureOrgBoardAccess(req, res)) return;
    const db = getDb();
    const user = req.authUser!;
    const id = String(req.params.id || '');
    const member = db.prepare('SELECT province_code FROM regional_board_members WHERE id = ?').get(id) as { province_code: string } | undefined;
    if (!member) {
      res.status(404).json({ error: 'Pengurus tidak ditemukan.' });
      return;
    }
    if (user.role === 'koordinator_wilayah' && member.province_code !== user.provinceCode) {
      res.status(403).json({ error: 'Akses ditolak untuk provinsi lain.', code: 403 });
      return;
    }
    const revisions = db
      .prepare('SELECT * FROM regional_board_revisions WHERE board_member_id = ? ORDER BY created_at DESC LIMIT 50')
      .all(id);
    const submissions = db
      .prepare('SELECT * FROM regional_board_submissions WHERE board_member_id = ? ORDER BY created_at DESC LIMIT 30')
      .all(id);
    res.json({ revisions, submissions });
  });

  // Update National organization position portrait / bio / tier / term
  app.patch('/api/organization/positions/:id/profile', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!NATIONAL_APPROVER_ROLES.has(user.role)) {
      res.status(403).json({ error: 'Hanya Pengurus Nasional / Super Admin yang dapat memperbarui profil posisi nasional.', code: 403 });
      return;
    }
    const db = getDb();
    const posId = String(req.params.id || '');
    const existing = db.prepare('SELECT id FROM organization_positions WHERE id = ?').get(posId);
    if (!existing) {
      res.status(404).json({ error: 'Jabatan organisasi nasional tidak ditemukan.' });
      return;
    }
    const b = req.body ?? {};
    db.prepare(
      `UPDATE organization_positions
       SET photo_file_id = COALESCE(?, photo_file_id),
           bio_short = COALESCE(?, bio_short),
           term_label = COALESCE(?, term_label),
           tier = COALESCE(?, tier),
           is_public = COALESCE(?, is_public)
       WHERE id = ?`
    ).run(
      b.photoFileId !== undefined ? (b.photoFileId ? String(b.photoFileId) : null) : null,
      b.bioShort !== undefined ? String(b.bioShort).trim().slice(0, 400) : null,
      b.termLabel !== undefined ? String(b.termLabel).trim() : null,
      b.tier !== undefined ? String(b.tier).trim() : null,
      b.isPublic !== undefined ? (b.isPublic ? 1 : 0) : null,
      posId
    );
    invalidatePublicDirectoryCache();
    writeAuditLog(db, user, 'UPDATE_NATIONAL_POS_PROFILE', 'organization_position', posId);
    res.json({ ok: true });
  });

  // ==================== PARTNERS & COMMUNITIES DIRECTORY GOVERNANCE ====================

  app.get('/api/partners-directory/categories', requireAuth, (_req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const categories = db.prepare('SELECT * FROM partner_categories ORDER BY sort_order ASC, name ASC').all();
    res.json({ categories });
  });

  app.post('/api/partners-directory/categories', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!NATIONAL_APPROVER_ROLES.has(user.role)) {
      res.status(403).json({ error: 'Pengelolaan kategori mitra hanya oleh Pengurus Nasional / Super Admin.', code: 403 });
      return;
    }
    const db = getDb();
    const name = String(req.body?.name || '').trim();
    const description = String(req.body?.description || '').trim();
    if (name.length < 2) {
      res.status(422).json({ error: 'Nama kategori mitra wajib diisi.' });
      return;
    }
    const slug = slugifyProvinceOrEntity(req.body?.slug || name, 'kategori');
    const id = `pcat-${crypto.randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO partner_categories (id, slug, name, description, sort_order, is_active, show_in_marquee, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(id, slug, name, description, Number(req.body?.sortOrder || 20), 1, req.body?.showInMarquee !== false ? 1 : 0, now, now);
    invalidatePublicDirectoryCache();
    writeAuditLog(db, user, 'CREATE_PARTNER_CATEGORY', 'partner_category', id, 'berhasil', name);
    res.status(201).json({ ok: true, id, slug });
  });

  app.patch('/api/partners-directory/categories/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!NATIONAL_APPROVER_ROLES.has(user.role)) {
      res.status(403).json({ error: 'Pengelolaan kategori mitra hanya oleh Pengurus Nasional / Super Admin.', code: 403 });
      return;
    }
    const db = getDb();
    const id = String(req.params.id || '');
    const b = req.body ?? {};
    const now = new Date().toISOString();
    db.prepare(
      `UPDATE partner_categories
       SET name = COALESCE(?, name),
           description = COALESCE(?, description),
           sort_order = COALESCE(?, sort_order),
           is_active = COALESCE(?, is_active),
           show_in_marquee = COALESCE(?, show_in_marquee),
           updated_at = ?
       WHERE id = ?`
    ).run(
      b.name !== undefined ? String(b.name).trim() : null,
      b.description !== undefined ? String(b.description).trim() : null,
      b.sortOrder !== undefined ? Number(b.sortOrder) : null,
      b.isActive !== undefined ? (b.isActive ? 1 : 0) : null,
      b.showInMarquee !== undefined ? (b.showInMarquee ? 1 : 0) : null,
      now,
      id
    );
    invalidatePublicDirectoryCache();
    writeAuditLog(db, user, 'UPDATE_PARTNER_CATEGORY', 'partner_category', id);
    res.json({ ok: true });
  });

  app.get('/api/partners-directory/manage', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!NATIONAL_APPROVER_ROLES.has(user.role) && user.role !== 'koordinator_wilayah' && user.role !== 'penanggung_jawab') {
      res.status(403).json({ error: 'Akses pengelolaan mitra ditolak.', code: 403 });
      return;
    }
    const db = getDb();
    const isKorwil = user.role === 'koordinator_wilayah';
    const items = (
      isKorwil
        ? db
            .prepare(
              `SELECT d.*, c.name AS category_name
               FROM partners_directory d
               LEFT JOIN partner_categories c ON c.slug = d.category_slug
               WHERE d.province_code = ? OR d.submitted_by_user_id = ?
               ORDER BY d.updated_at DESC`
            )
            .all(user.provinceCode || '', user.id)
        : db
            .prepare(
              `SELECT d.*, c.name AS category_name
               FROM partners_directory d
               LEFT JOIN partner_categories c ON c.slug = d.category_slug
               ORDER BY d.sort_order ASC, d.updated_at DESC`
            )
            .all()
    ) as Record<string, unknown>[];

    const categories = db.prepare('SELECT * FROM partner_categories ORDER BY sort_order ASC').all();
    res.json({
      isNationalReviewer: NATIONAL_APPROVER_ROLES.has(user.role),
      scopeProvinceCode: isKorwil ? user.provinceCode : null,
      categories,
      items: items.map((r) => ({
        id: String(r.id),
        slug: String(r.slug),
        categorySlug: String(r.category_slug),
        categoryName: String(r.category_name || r.category_slug),
        name: String(r.name),
        shortName: String(r.short_name || ''),
        provinceCode: r.province_code ? String(r.province_code) : null,
        logoFileId: r.logo_file_id ? String(r.logo_file_id) : null,
        logoPreviewUrl: r.logo_file_id ? `/api/partners-directory/logo/preview/${encodeURIComponent(String(r.logo_file_id))}` : null,
        website: String(r.website || ''),
        description: String(r.description || ''),
        cooperationPeriod: String(r.cooperation_period || ''),
        cooperationStatus: String(r.cooperation_status),
        relatedPrograms: String(r.related_programs || ''),
        proofReference: String(r.proof_reference || ''),
        isVerifiedOfficial: Boolean(r.is_verified_official),
        isFeatured: Boolean(r.is_featured),
        showInMarquee: Boolean(r.show_in_marquee),
        submittedByName: r.submitted_by_name ? String(r.submitted_by_name) : null,
        submittedByRole: r.submitted_by_role ? String(r.submitted_by_role) : null,
        reviewedByName: r.reviewed_by_name ? String(r.reviewed_by_name) : null,
        reviewNote: r.review_note ? String(r.review_note) : null,
        sortOrder: Number(r.sort_order || 100),
        updatedAt: String(r.updated_at),
      })),
    });
  });

  app.get('/api/partners-directory/logo/preview/:fileId', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const fileId = String(req.params.fileId || '').trim();
    if (!streamStoredFile(res, db, fileId, false)) {
      res.status(404).json({ error: 'Logo pratinjau tidak ditemukan.' });
    }
  });

  app.post(
    '/api/partners-directory/logo/upload',
    requireAuth,
    portraitUpload.single('file'),
    (req: AuthenticatedRequest, res: Response) => {
      const user = req.authUser!;
      if (!NATIONAL_APPROVER_ROLES.has(user.role) && user.role !== 'koordinator_wilayah') {
        res.status(403).json({ error: 'Akses unggah logo ditolak.', code: 403 });
        return;
      }
      if (!req.file?.buffer) {
        res.status(422).json({ error: 'Pilih file logo (PNG, JPG, WebP).' });
        return;
      }
      const magic = inspectFileMagicBytes(req.file.buffer, req.file.mimetype, req.file.originalname, { allowOfficeDocs: false });
      if (!magic.valid || !magic.detectedMime.startsWith('image/')) {
        res.status(422).json({ error: magic.reason || 'Logo harus berformat gambar PNG, JPEG, atau WebP yang sah.' });
        return;
      }
      const dims = parseImageDimensionsFromBuffer(req.file.buffer);
      if (!dims.valid || dims.width < 64 || dims.height < 64) {
        res.status(422).json({ error: dims.reason || 'Resolusi logo terlalu kecil (minimal 64×64px).' });
        return;
      }
      const db = getDb();
      const fileId = crypto.randomUUID();
      const ext = dims.mimeType === 'image/png' ? '.png' : dims.mimeType === 'image/webp' ? '.webp' : '.jpg';
      const storedName = `${fileId}${ext}`;
      fs.mkdirSync(PRIVATE_STORAGE_DIR, { recursive: true });
      fs.writeFileSync(path.join(PRIVATE_STORAGE_DIR, storedName), req.file.buffer);
      const checksum = crypto.createHash('sha256').update(req.file.buffer).digest('hex');
      const now = new Date().toISOString();
      db.prepare(
        `INSERT INTO stored_files (id, original_name, stored_name, mime_type, size_bytes, checksum_sha256, module, uploaded_by, is_archived, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 'partner_directory_logo', ?, 0, ?)`
      ).run(fileId, req.file.originalname || `logo${ext}`, storedName, magic.detectedMime, req.file.size, checksum, user.id, now);
      writeAuditLog(db, user, 'UPLOAD_PARTNER_DIR_LOGO', 'stored_files', fileId);
      res.status(201).json({
        ok: true,
        fileId,
        width: dims.width,
        height: dims.height,
        previewUrl: `/api/partners-directory/logo/preview/${encodeURIComponent(fileId)}`,
      });
    }
  );

  app.post('/api/partners-directory', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!NATIONAL_APPROVER_ROLES.has(user.role) && user.role !== 'koordinator_wilayah') {
      res.status(403).json({ error: 'Tidak memiliki izin mengajukan mitra atau komunitas.', code: 403 });
      return;
    }
    const db = getDb();
    const b = req.body ?? {};
    const name = String(b.name || '').trim();
    if (name.length < 3) {
      res.status(422).json({ error: 'Nama mitra/komunitas wajib diisi minimal 3 karakter.' });
      return;
    }
    const requestedCat = String(b.categorySlug || 'komunitas').trim();
    const isKorwil = user.role === 'koordinator_wilayah';
    const provinceCode = isKorwil ? user.provinceCode || null : (b.provinceCode ? String(b.provinceCode) : null);
    if (isKorwil && b.provinceCode && String(b.provinceCode) !== user.provinceCode) {
      res.status(403).json({ error: 'Korwil hanya dapat mengajukan komunitas/calon mitra pada provinsinya sendiri.', code: 403 });
      return;
    }
    if (isKorwil && b.cooperationStatus === 'dipublikasikan') {
      res.status(403).json({ error: 'Korwil tidak dapat mempublikasikan Mitra Resmi Nasional secara langsung; pengajuan harus melalui persetujuan Nasional.', code: 403 });
      return;
    }

    const baseSlug = slugifyProvinceOrEntity(b.slug || name, 'mitra');
    let slug = baseSlug;
    for (let i = 0; i < 20; i += 1) {
      const taken = db.prepare('SELECT id FROM partners_directory WHERE slug = ? LIMIT 1').get(slug);
      if (!taken) break;
      slug = `${baseSlug}-${i + 2}`;
    }

    // Enforce verification gate: Korwil submissions always enter as 'diajukan' (or 'draf'), never self-verified Official National Partner!
    const allowedInitialStatus = isKorwil
      ? b.submitImmediately === false
        ? 'draf'
        : 'diajukan'
      : ['draf', 'diajukan', 'ditinjau', 'disetujui', 'dipublikasikan'].includes(String(b.cooperationStatus || 'draf'))
      ? String(b.cooperationStatus || 'draf')
      : 'draf';

    const proofRef = String(b.proofReference || '').trim();
    if (requestedCat === 'mitra-resmi' && allowedInitialStatus === 'dipublikasikan' && !proofRef && !b.proofDocFileId) {
      res.status(422).json({ error: 'Mitra Resmi wajib mencantumkan referensi atau bukti pengesahan kerja sama sebelum dipublikasikan.' });
      return;
    }

    const id = `pdir-${crypto.randomUUID().slice(0, 10)}`;
    const now = new Date().toISOString();
    const verifiedFlag = !isKorwil && requestedCat === 'mitra-resmi' && allowedInitialStatus === 'dipublikasikan' ? 1 : 0;

    db.prepare(
      `INSERT INTO partners_directory (
        id, slug, category_slug, name, short_name, province_code, logo_file_id, website, description,
        cooperation_period, cooperation_status, related_programs, proof_doc_file_id, proof_reference,
        is_verified_official, is_featured, show_in_marquee, submitted_by_user_id, submitted_by_name, submitted_by_role,
        sort_order, published_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      slug,
      requestedCat,
      name,
      String(b.shortName || name).trim(),
      provinceCode,
      b.logoFileId ? String(b.logoFileId) : null,
      String(b.website || '').trim(),
      String(b.description || '').trim(),
      String(b.cooperationPeriod || '2026–2027').trim(),
      allowedInitialStatus,
      String(b.relatedPrograms || '').trim(),
      b.proofDocFileId ? String(b.proofDocFileId) : null,
      proofRef,
      verifiedFlag,
      b.isFeatured ? 1 : 0,
      b.showInMarquee !== false ? 1 : 0,
      user.id,
      user.fullName,
      user.role,
      Number(b.sortOrder || 100),
      allowedInitialStatus === 'dipublikasikan' ? now : null,
      now,
      now
    );

    if (allowedInitialStatus === 'diajukan') {
      db.prepare(
        `INSERT INTO partner_submissions (id, partner_id, province_code, requested_category_slug, status, submitted_by_user_id, submitted_by_name, submitted_by_role, note, created_at)
         VALUES (?, ?, ?, ?, 'diajukan', ?, ?, ?, ?, ?)`
      ).run(crypto.randomUUID(), id, provinceCode, requestedCat, user.id, user.fullName, user.role, String(b.note || ''), now);
    }

    db.prepare(
      `INSERT INTO partner_revisions (id, partner_id, from_status, to_status, actor_user_id, actor_name, note, created_at)
       VALUES (?, ?, 'baru', ?, ?, ?, ?, ?)`
    ).run(crypto.randomUUID(), id, allowedInitialStatus, user.id, user.fullName, `Entri dibuat (${requestedCat})`, now);

    invalidatePublicDirectoryCache();
    writeAuditLog(db, user, 'CREATE_PARTNER_DIRECTORY', 'partners_directory', id, 'berhasil', `${name} (${requestedCat} -> ${allowedInitialStatus})`);
    res.status(201).json({ ok: true, id, slug, cooperationStatus: allowedInitialStatus });
  });

  app.post('/api/partners-directory/:id/review', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!NATIONAL_APPROVER_ROLES.has(user.role)) {
      res.status(403).json({ error: 'Persetujuan publikasi mitra & komunitas hanya dilakukan oleh Pengurus Nasional / Super Admin.', code: 403 });
      return;
    }
    const db = getDb();
    const id = String(req.params.id || '');
    const existing = db.prepare('SELECT * FROM partners_directory WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Data mitra atau komunitas tidak ditemukan.' });
      return;
    }
    const nextStatus = String(req.body?.status || '').trim();
    if (!['diajukan', 'ditinjau', 'disetujui', 'dipublikasikan', 'berakhir', 'diarsipkan'].includes(nextStatus)) {
      res.status(422).json({ error: 'Status mitra tidak valid.' });
      return;
    }
    const note = String(req.body?.note || '').trim();
    const proofRef = String(req.body?.proofReference || existing.proof_reference || '').trim();
    if (String(existing.category_slug) === 'mitra-resmi' && nextStatus === 'dipublikasikan' && !proofRef && !existing.proof_doc_file_id) {
      res.status(422).json({ error: 'Mitra Resmi wajib memiliki referensi atau dokumen bukti kerja sama sebelum dipublikasikan.' });
      return;
    }

    const now = new Date().toISOString();
    const fromStatus = String(existing.cooperation_status);
    db.prepare(
      `UPDATE partners_directory
       SET cooperation_status = ?,
           proof_reference = ?,
           is_verified_official = CASE WHEN category_slug = 'mitra-resmi' AND ? = 'dipublikasikan' THEN 1 WHEN ? IN ('berakhir', 'diarsipkan') THEN 0 ELSE is_verified_official END,
           reviewed_by_user_id = ?,
           reviewed_by_name = ?,
           review_note = ?,
           published_at = CASE WHEN ? = 'dipublikasikan' THEN COALESCE(published_at, ?) ELSE published_at END,
           archived_at = CASE WHEN ? = 'diarsipkan' THEN ? ELSE NULL END,
           updated_at = ?
       WHERE id = ?`
    ).run(nextStatus, proofRef, nextStatus, nextStatus, user.id, user.fullName, note || null, nextStatus, now, nextStatus, now, now, id);

    db.prepare(
      `UPDATE partner_submissions SET status = ?, reviewed_by_user_id = ?, reviewed_by_name = ?, decided_at = ? WHERE partner_id = ? AND decided_at IS NULL`
    ).run(nextStatus, user.id, user.fullName, now, id);

    db.prepare(
      `INSERT INTO partner_revisions (id, partner_id, from_status, to_status, actor_user_id, actor_name, note, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(crypto.randomUUID(), id, fromStatus, nextStatus, user.id, user.fullName, note || `Review -> ${nextStatus}`, now);

    invalidatePublicDirectoryCache();
    writeAuditLog(db, user, 'REVIEW_PARTNER_DIRECTORY', 'partners_directory', id, 'berhasil', `${fromStatus} -> ${nextStatus}`);
    res.json({ ok: true, cooperationStatus: nextStatus });
  });
}
