import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Express, Response } from 'express';
import multer from 'multer';
import ExcelJS from 'exceljs';
import { assignPersonnelMemberCode, getDb, IS_DEMO_MODE, nextReferenceNumber, PRIVATE_STORAGE_DIR, PUBLIC_BANNERS_DIR } from './db';
import {
  type AuthenticatedRequest,
  canAccessStoredFile,
  checkGenericThrottle,
  checkLoginThrottle,
  clearLoginFailures,
  clearOtpChallengeCookie,
  clearSessionCookie,
  clearTrustedDeviceCookie,
  computeRetryAfterSeconds,
  createNotificationIdempotent,
  createSession,
  createTrustedDevice,
  getMaintenanceSnapshot,
  getOtpChallengeCookie,
  getTrustedDeviceTokenFromReq,
  hashPassword,
  hasScopedUserPermission,
  idempotencyGuard,
  inspectFileMagicBytes,
  logSensitivePiiAccess,
  recordLoginFailure,
  requireAuth,
  requirePermission,
  resolveOptionalAuth,
  rotateSession,
  setOtpChallengeCookie,
  setSessionCookie,
  setTrustedDeviceCookie,
  sha256,
  verifyPassword,
  verifyTrustedDevice,
  writeActivityTimeline,
  writeAuditLog,
} from './security';
import {
  computeDashboardAnalytics,
  computeObjectDiff,
  onLklApproved,
  onProposalApproved,
  onProposalCancelledOrRejected,
  onProposalScheduleUpdated,
  recordApprovalHistory,
} from './workflow';
import { csvSafeCell } from '../src/lib/rbac';
import { dispatchAutomationEvent } from './automationEngine';
import { cancelPendingInactiveRemindersForUser, getEmailRuntimeStatus, sendTransactionalEmail } from './email';
import {
  calculateAlumniWindow,
  calculateProfileCompleteness,
  hasPermission,
  isRecordRelevantToBidang,
  resolveBidangDefinition,
  resolveProposalApprover,
  ROLE_LABELS,
  sanitizePublicStatsPayload,
  verifyCoordinateInProvince,
} from '../src/lib/rbac';
import { PROVINCE_BY_CODE } from '../src/lib/provinces';
import { validateLklFull, validateProposalFull } from '../src/lib/workflowValidation';
import {
  filterActivePublicBanners,
  type BannerLinkType,
  type BannerStatus,
  type PublicBannerRecord,
} from '../src/lib/banners';
import { deriveCanonicalAccountStatus, evaluatePersonnelVerificationStatus } from '../src/lib/personnelSync';
import { describeMemberCodeKind, isDutaRoleCode } from '../src/lib/memberCode';
import { autoMapImportHeaders, buildImportErrorCsv } from '../src/lib/bulkImport';
import {
  isDutaCohortRole,
  resolveActiveDutaBatchId,
  resolveEffectiveBatchIdForRole,
  syncUserAndPersonnelOnRoleOrStatusChange,
  syncUserRegionalChatRooms,
  validateGoogleDriveDocUrl,
} from './syncService';
import type { RoleCode } from '../src/lib/types';
import {
  computeLklDueAtIso,
  computeLklRemainingSummary,
  computeThreeMonthCohortDates,
  resolveMapCategoryColors,
} from './v500Helpers';
import { syncLklObligationsFromCompletedProposals } from './scheduler';

function mapPublicBannerRow(r: Record<string, unknown>): PublicBannerRecord {
  const fit = r.object_fit === 'contain' ? 'contain' : 'cover';
  const pos = r.object_position === 'top' || r.object_position === 'bottom' ? r.object_position : 'center';
  const transition = r.transition_style === 'fade' ? 'fade' : 'slide';
  const intervalMs = Math.max(2000, Math.min(20000, Number(r.interval_ms || 5500)));
  return {
    id: String(r.id),
    internalTitle: String(r.internal_title || ''),
    altText: String(r.alt_text || ''),
    desktopImageUrl: String(r.desktop_image_url || ''),
    mobileImageUrl: r.mobile_image_url ? String(r.mobile_image_url) : null,
    linkType: (r.link_type ? String(r.link_type) : 'none') as BannerLinkType,
    linkTarget: r.link_target ? String(r.link_target) : null,
    status: (r.status ? String(r.status) : 'draft') as BannerStatus,
    sortOrder: Number(r.sort_order ?? 10),
    startsAt: r.starts_at ? String(r.starts_at) : null,
    endsAt: r.ends_at ? String(r.ends_at) : null,
    objectFit: fit,
    objectPosition: pos,
    transitionStyle: transition,
    intervalMs,
    fallbackUrl: r.fallback_url ? String(r.fallback_url) : null,
    createdBy: r.created_by ? String(r.created_by) : null,
    updatedBy: r.updated_by ? String(r.updated_by) : null,
    createdAt: String(r.created_at || ''),
    updatedAt: String(r.updated_at || ''),
  };
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024 },
});

interface PersonnelAccountMeta {
  userRow?: { id: string; account_status?: string | null; is_active?: number | boolean | null; role?: string | null } | null;
  invitationRow?: {
    status?: string | null;
    expires_at?: string | null;
    opened_at?: string | null;
    used_at?: string | null;
    accepted_at?: string | null;
    delivery_status?: string | null;
  } | null;
  requestRow?: { status?: string | null } | null;
  docStats?: { uploadedCount: number; requiredCount: number; verifiedCount: number } | null;
}

function maskPersonnelRow(
  row: Record<string, unknown>,
  viewer: AuthenticatedRequest['authUser'],
  accountMeta?: PersonnelAccountMeta
) {
  const isOwner = viewer?.personnelId === row.id;
  const canSeeSensitive =
    isOwner ||
    ['super_admin', 'wakil_super_admin', 'sekretariat_nasional', 'penanggung_jawab'].includes(
      viewer?.role ?? ''
    ) ||
    (viewer?.role === 'koordinator_wilayah' && viewer.provinceCode === row.province_code);

  const docsChecklist = JSON.parse(String(row.docs_checklist_json || '{}'));
  const comp = calculateProfileCompleteness({
    fullName: String(row.full_name || ''),
    birthPlace: String(row.birth_place || ''),
    birthDate: String(row.birth_date || ''),
    email: String(row.email || ''),
    phone: String(row.phone || ''),
    provinceCode: String(row.province_code || ''),
    regency: String(row.regency || ''),
    fullAddress: String(row.full_address || ''),
    schoolName: String(row.school_name || ''),
    educationLevel: String(row.education_level || ''),
    gradeClass: String(row.grade_class || ''),
    guardianName: String(row.guardian_name || ''),
    guardianPhone: String(row.guardian_phone || ''),
    docsChecklist,
  });

  const rawRole = String(row.role_code || 'duta');
  const rawMemberNo = String(row.member_number || '');
  const visibleMemberNumber =
    isDutaRoleCode(rawRole) && !rawMemberNo.startsWith('STAF-')
      ? rawMemberNo
      : '';
  const staffCode =
    !isDutaRoleCode(rawRole) || rawMemberNo.startsWith('STAF-')
      ? rawMemberNo
      : '';
  const codeMeta = describeMemberCodeKind(rawMemberNo);
  const resolvedUserRow =
    accountMeta !== undefined
      ? accountMeta.userRow ?? null
      : row.user_id
      ? { id: String(row.user_id), account_status: 'aktif', role: rawRole }
      : null;
  const syncMeta = deriveCanonicalAccountStatus({
    user: resolvedUserRow,
    latestInvitation: accountMeta?.invitationRow
      ? {
          ...accountMeta.invitationRow,
          accepted_at: accountMeta.invitationRow.accepted_at ?? accountMeta.invitationRow.used_at ?? null,
        }
      : null,
    latestAccountRequest: accountMeta?.requestRow ?? null,
  });
  const docStats = accountMeta?.docStats;
  const legacyCheckedCount = Object.values(docsChecklist || {}).filter(Boolean).length;
  const uploadedDocsCount = docStats ? docStats.uploadedCount : legacyCheckedCount;
  const requiredDocsCount = docStats ? docStats.requiredCount : 0;
  const documentCompletenessStatus =
    requiredDocsCount > 0
      ? uploadedDocsCount >= requiredDocsCount
        ? 'lengkap'
        : uploadedDocsCount > 0
        ? 'sebagian'
        : 'belum_lengkap'
      : uploadedDocsCount > 0
      ? 'lengkap'
      : 'belum_lengkap';

  return {
    id: String(row.id),
    memberNumber: visibleMemberNumber,
    staffCode,
    displayCode: rawMemberNo,
    codeKind: codeMeta.kind,
    codeKindLabel: codeMeta.label,
    codeIsLegacy: codeMeta.isLegacy,
    referenceNumber: String(row.reference_number),
    userId: row.user_id ? String(row.user_id) : null,
    hasAccount: syncMeta.hasAccount,
    accountStatus: syncMeta.accountStatus,
    invitationStatus: syncMeta.invitationStatus,
    invitationDeliveryStatus: accountMeta?.invitationRow?.delivery_status
      ? String(accountMeta.invitationRow.delivery_status)
      : null,
    fullName: String(row.full_name),
    nickname: String(row.nickname || ''),
    birthPlace: canSeeSensitive ? String(row.birth_place || '') : 'Terlindungi',
    birthDate: canSeeSensitive ? String(row.birth_date || '') : 'Terlindungi',
    gender: String(row.gender || ''),
    email: String(row.email),
    phone: canSeeSensitive ? String(row.phone || '') : 'Terlindungi',
    altPhone: canSeeSensitive ? String(row.alt_phone || '') : '',
    nik: canSeeSensitive ? String(row.nik || '') : 'Terlindungi',
    provinceCode: String(row.province_code),
    provinceName: PROVINCE_BY_CODE.get(String(row.province_code))?.name ?? String(row.province_code),
    assignmentProvinceCode: row.assignment_province_code ? String(row.assignment_province_code) : String(row.province_code),
    assignmentProvinceName: PROVINCE_BY_CODE.get(String(row.assignment_province_code || row.province_code))?.name ?? String(row.province_code),
    regencyCode: row.regency_code ? String(row.regency_code) : null,
    regency: String(row.regency || ''),
    district: canSeeSensitive ? String(row.district || '') : '',
    village: canSeeSensitive ? String(row.village || '') : '',
    postalCode: canSeeSensitive ? String(row.postal_code || '') : '',
    fullAddress: canSeeSensitive ? String(row.full_address || '') : 'Akses alamat dibatasi',
    schoolName: String(row.school_name || ''),
    educationLevel: String(row.education_level || ''),
    gradeClass: String(row.grade_class || ''),
    major: String(row.major || ''),
    npsn: String(row.npsn || ''),
    nisn: canSeeSensitive ? String(row.nisn || '') : '********',
    entryYear: Number(row.entry_year || 2024),
    expectedGradYear: Number(row.expected_grad_year || 2027),
    schoolAddress: String(row.school_address || ''),
    schoolRegency: String(row.school_regency || ''),
    schoolProvince: String(row.school_province || ''),
    batchId: String(row.batch_id),
    batchName: String(row.batch_name || row.batch_id),
    positionTitle: String(row.position_title || ''),
    bidang: String(row.bidang || ''),
    roleCode: row.role_code as RoleCode,
    appointedAt: String(row.appointed_at || ''),
    termStartsAt: String(row.term_starts_at || ''),
    termEndsAt: String(row.term_ends_at || ''),
    personnelStatus: String(row.personnel_status),
    verificationStatus: String(row.verification_status),
    documentCompletenessStatus,
    uploadedDocsCount,
    requiredDocsCount,
    verifiedDocsCount: docStats ? docStats.verifiedCount : 0,
    verificationNote: row.verification_note ? String(row.verification_note) : null,
    culturalInterests: String(row.cultural_interests || ''),
    activityInterests: String(row.activity_interests || ''),
    orgExperience: String(row.org_experience || ''),
    skills: String(row.skills || ''),
    guardianName: canSeeSensitive ? String(row.guardian_name || '') : 'Terlindungi',
    guardianRelation: canSeeSensitive ? String(row.guardian_relation || '') : '-',
    guardianPhone: canSeeSensitive ? String(row.guardian_phone || '') : 'Terlindungi',
    docsChecklist,
    avatarFileId: row.avatar_file_id ? String(row.avatar_file_id) : null,
    completenessScore: comp.score,
    missingFields: comp.missingFields,
    restrictedFieldsMasked: !canSeeSensitive,
    archivedAt: row.archived_at ? String(row.archived_at) : null,
    archivedReason: row.archived_reason ? String(row.archived_reason) : null,
  };
}

export function registerCoreRoutes(app: Express): void {
  // ==================== PUBLIC PORTAL & CMS ====================
  app.get('/api/public/overview', (_req, res: Response) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.setHeader('Pragma', 'no-cache');
    const db = getDb();
    const nowIso = new Date().toISOString();
    const userCount = (db.prepare('SELECT COUNT(*) AS c FROM users').get() as { c: number }).c;
    const settingsRows = db
      .prepare("SELECT key, value FROM system_settings WHERE key IN ('public_stats_approved', 'public_show_duta_count', 'map_category_colors')")
      .all() as { key: string; value: string }[];
    const settingsMap = new Map(settingsRows.map((r) => [r.key, r.value]));
    const statsApproved = settingsMap.get('public_stats_approved') === 'true';
    const showDutaCount = settingsMap.get('public_show_duta_count') !== 'false';
    const mapCategoryColors = resolveMapCategoryColors(settingsMap.get('map_category_colors'));

    const activeProvinces = (db.prepare("SELECT COUNT(*) AS c FROM provinces WHERE status = 'aktif'").get() as { c: number }).c;
    const developingProvinces = (db.prepare("SELECT COUNT(*) AS c FROM provinces WHERE status = 'dalam_pengembangan'").get() as { c: number }).c;
    const totalRegencies = (db.prepare('SELECT COUNT(*) AS c FROM regencies').get() as { c: number }).c;
    const coveredRegencies = (db.prepare("SELECT COUNT(*) AS c FROM regencies WHERE status IN ('aktif', 'dalam_pengembangan', 'dalam_pembinaan')").get() as { c: number }).c;
    const activePersonnel = (db.prepare("SELECT COUNT(*) AS c FROM personnel WHERE personnel_status = 'aktif'").get() as { c: number }).c;
    const approvedActivities = (db.prepare("SELECT COUNT(*) AS c FROM lkl_reports WHERE status = 'diterima'").get() as { c: number }).c;
    const activeBatches = (db.prepare("SELECT COUNT(*) AS c FROM batches WHERE status = 'aktif'").get() as { c: number }).c;

    const publicStats = statsApproved
      ? {
          ...sanitizePublicStatsPayload(
            {
              activeProvinces,
              totalProvinces: 38,
              activePersonnel,
              approvedActivities,
              activeBatches,
            },
            showDutaCount
          ),
          developingProvinces,
          coveredRegencies,
          totalRegencies,
        }
      : null;

    // CMS Public Content (Sanitized & Published Only)
    const cmsRows = db
      .prepare(
        `SELECT key, title, body, COALESCE(status, 'terbit') AS status, published_at, scheduled_at, updated_at
         FROM cms_contents
         WHERE COALESCE(status, 'terbit') = 'terbit'
            OR (status = 'terjadwal' AND scheduled_at IS NOT NULL AND scheduled_at <= ?)`
      )
      .all(nowIso) as {
      key: string;
      title: string;
      body: string;
      status: string;
      published_at: string | null;
      scheduled_at: string | null;
      updated_at: string;
    }[];
    const cms: Record<string, { title: string; body: string; status: string; publishedAt: string | null; updatedAt: string }> = {};
    for (const row of cmsRows) {
      cms[row.key] = {
        title: row.title,
        body: row.body,
        status: row.status,
        publishedAt: row.published_at,
        updatedAt: row.updated_at,
      };
    }

    // Approved Public Announcements Only (auto-publish due scheduled announcements first)
    db.prepare(
      `UPDATE announcements
       SET status = 'terbit', published_at = COALESCE(scheduled_at, ?), updated_at = ?
       WHERE status = 'terjadwal' AND scheduled_at IS NOT NULL AND scheduled_at <= ?`
    ).run(nowIso, nowIso, nowIso);
    const publicAnnouncements = db
      .prepare(
        `SELECT id, slug, title, body, scope, category, priority, is_pinned, expires_at, image_file_id, published_at, updated_at
         FROM announcements
         WHERE is_public = 1 AND status = 'terbit'
           AND (expires_at IS NULL OR expires_at = '' OR expires_at > ?)
         ORDER BY COALESCE(is_pinned, 0) DESC, published_at DESC
         LIMIT 6`
      )
      .all(nowIso) as { id: string; slug: string | null; title: string; body: string; scope: string; category?: string; priority: string; is_pinned?: number; expires_at?: string | null; image_file_id?: string | null; published_at: string; updated_at: string | null }[];

    // Public-safe province aggregate summary (ZERO PII: no email, phone, home address, or personal ID)
    const provRows = db
      .prepare(
        `SELECT pr.code, pr.name, pr.island, pr.status, pr.logo_file_id, pr.description,
          (SELECT COUNT(*) FROM regencies rg WHERE rg.province_code = pr.code) AS regency_count,
          (SELECT COUNT(*) FROM regencies rg WHERE rg.province_code = pr.code AND rg.status IN ('aktif', 'dalam_pengembangan')) AS active_regency_count,
          (SELECT COUNT(*) FROM lkl_reports l WHERE l.province_code = pr.code AND l.status = 'diterima') AS approved_lkl_count,
          (SELECT COUNT(*) FROM personnel p WHERE p.province_code = pr.code AND p.role_code = 'duta' AND p.personnel_status = 'aktif') AS active_duta_count
         FROM provinces pr
         ORDER BY pr.code ASC`
      )
      .all() as Record<string, unknown>[];

    const publicProvinces = provRows.map((r) => ({
      code: String(r.code),
      name: String(r.name),
      island: String(r.island),
      status: String(r.status),
      logoFileId: r.logo_file_id ? String(r.logo_file_id) : null,
      description: r.description ? String(r.description) : null,
      regencyCount: Number(r.regency_count || 0),
      activeRegencyCount: Number(r.active_regency_count || 0),
      approvedLklCount: Number(r.approved_lkl_count || 0),
      activeDutaCount: showDutaCount ? Number(r.active_duta_count || 0) : null,
    }));

    const demoAccounts = IS_DEMO_MODE
      ? (
          db
            .prepare(
              'SELECT id, email, full_name, role, bidang, province_code FROM users WHERE is_demo = 1 ORDER BY created_at ASC'
            )
            .all() as Record<string, unknown>[]
        ).map((u) => ({
          id: String(u.id),
          email: String(u.email),
          fullName: String(u.full_name),
          role: String(u.role) as RoleCode,
          roleLabel: ROLE_LABELS[u.role as RoleCode] ?? String(u.role),
          bidang: u.bidang ? String(u.bidang) : null,
          provinceName: u.province_code ? PROVINCE_BY_CODE.get(String(u.province_code))?.name ?? null : null,
        }))
      : [];

    const bannerRows = db
      .prepare('SELECT * FROM public_banners ORDER BY sort_order ASC, updated_at DESC')
      .all() as Record<string, unknown>[];
    const publicBanners = filterActivePublicBanners(bannerRows.map(mapPublicBannerRow));

    res.json({
      isDemoMode: IS_DEMO_MODE,
      bootstrapRequired: !IS_DEMO_MODE && userCount === 0,
      statsApproved,
      showDutaCount,
      publicStats,
      cms,
      publicBanners,
      publicAnnouncements: publicAnnouncements.map((a) => ({
        id: a.id,
        slug: a.slug || a.id,
        title: a.title,
        body: a.body,
        scope: a.scope,
        category: a.category || 'Umum',
        priority: a.priority,
        isPinned: Number(a.is_pinned || 0) === 1,
        expiresAt: a.expires_at || null,
        imageUrl: a.image_file_id ? `/api/public/files/${a.image_file_id}` : null,
        publishedAt: a.published_at,
        updatedAt: a.updated_at || a.published_at,
      })),
      provinces: publicProvinces,
      mapCategoryColors,
      demoAccounts,
    });
  });

  app.get('/api/public/announcements', (_req, res: Response) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.setHeader('Pragma', 'no-cache');
    const db = getDb();
    const nowIso = new Date().toISOString();
    db.prepare(
      `UPDATE announcements
       SET status = 'terbit', published_at = COALESCE(scheduled_at, ?), updated_at = ?
       WHERE status = 'terjadwal' AND scheduled_at IS NOT NULL AND scheduled_at <= ?`
    ).run(nowIso, nowIso, nowIso);
    const rows = db
      .prepare(
        `SELECT id, slug, title, body, scope, category, province_code, priority, is_pinned, expires_at, image_file_id, author_name, published_at, updated_at
         FROM announcements
         WHERE is_public = 1 AND status = 'terbit'
           AND (expires_at IS NULL OR expires_at = '' OR expires_at > ?)
         ORDER BY COALESCE(is_pinned, 0) DESC, published_at DESC
         LIMIT 30`
      )
      .all(nowIso) as Record<string, unknown>[];
    res.json({
      announcements: rows.map((r) => ({
        id: String(r.id),
        slug: r.slug ? String(r.slug) : String(r.id),
        title: String(r.title),
        body: String(r.body),
        scope: String(r.scope || 'nasional'),
        category: String(r.category || 'Umum'),
        provinceCode: r.province_code ? String(r.province_code) : null,
        provinceName: r.province_code ? PROVINCE_BY_CODE.get(String(r.province_code))?.name ?? null : null,
        priority: String(r.priority || 'normal'),
        isPinned: Number(r.is_pinned || 0) === 1,
        expiresAt: r.expires_at ? String(r.expires_at) : null,
        imageUrl: r.image_file_id ? `/api/public/files/${String(r.image_file_id)}` : null,
        authorName: String(r.author_name || 'Sekretariat Nasional DPBI'),
        publishedAt: String(r.published_at),
        updatedAt: String(r.updated_at || r.published_at),
      })),
    });
  });

  app.get('/api/public/announcements/:slug', (req, res: Response) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.setHeader('Pragma', 'no-cache');
    const rawSlug = decodeURIComponent(String(req.params.slug || '')).trim();
    if (!rawSlug || rawSlug.length > 160) {
      res.status(404).json({ error: 'Pengumuman publik tidak ditemukan.' });
      return;
    }
    const db = getDb();
    const nowIso = new Date().toISOString();
    db.prepare(
      `UPDATE announcements
       SET status = 'terbit', published_at = COALESCE(scheduled_at, ?), updated_at = ?
       WHERE status = 'terjadwal' AND scheduled_at IS NOT NULL AND scheduled_at <= ?`
    ).run(nowIso, nowIso, nowIso);
    const row = db
      .prepare(
        `SELECT id, slug, title, body, scope, category, province_code, priority, is_pinned, expires_at, image_file_id, author_name, published_at, updated_at
         FROM announcements
         WHERE (slug = ? OR id = ?)
           AND is_public = 1
           AND status = 'terbit'
           AND (expires_at IS NULL OR expires_at = '' OR expires_at > ?)
         LIMIT 1`
      )
      .get(rawSlug, rawSlug, nowIso) as Record<string, unknown> | undefined;
    if (!row) {
      res.status(404).json({ error: 'Pengumuman publik tidak ditemukan, sudah kedaluwarsa, atau belum diterbitkan.' });
      return;
    }
    const relatedRows = db
      .prepare(
        `SELECT id, slug, title, scope, priority, published_at
         FROM announcements
         WHERE id != ?
           AND is_public = 1
           AND status = 'terbit'
           AND (expires_at IS NULL OR expires_at = '' OR expires_at > ?)
         ORDER BY COALESCE(is_pinned, 0) DESC, published_at DESC
         LIMIT 4`
      )
      .all(String(row.id), nowIso) as Record<string, unknown>[];
    res.json({
      announcement: {
        id: String(row.id),
        slug: row.slug ? String(row.slug) : String(row.id),
        title: String(row.title),
        body: String(row.body),
        scope: String(row.scope || 'nasional'),
        category: String(row.category || 'Umum'),
        provinceCode: row.province_code ? String(row.province_code) : null,
        provinceName: row.province_code ? PROVINCE_BY_CODE.get(String(row.province_code))?.name ?? null : null,
        priority: String(row.priority || 'normal'),
        isPinned: Number(row.is_pinned || 0) === 1,
        expiresAt: row.expires_at ? String(row.expires_at) : null,
        imageUrl: row.image_file_id ? `/api/public/files/${String(row.image_file_id)}` : null,
        authorName: String(row.author_name || 'Sekretariat Nasional DPBI'),
        publishedAt: String(row.published_at),
        updatedAt: String(row.updated_at || row.published_at),
      },
      related: relatedRows.map((r) => ({
        id: String(r.id),
        slug: r.slug ? String(r.slug) : String(r.id),
        title: String(r.title),
        scope: String(r.scope || 'nasional'),
        priority: String(r.priority || 'normal'),
        publishedAt: String(r.published_at),
      })),
    });
  });

  app.get('/api/public/banners', (_req, res: Response) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.setHeader('Pragma', 'no-cache');
    const db = getDb();
    const rows = db
      .prepare('SELECT * FROM public_banners ORDER BY sort_order ASC, updated_at DESC')
      .all() as Record<string, unknown>[];
    res.json({ banners: filterActivePublicBanners(rows.map(mapPublicBannerRow)) });
  });

  app.get('/api/public/banners/assets/:filename', (req, res: Response) => {
    const filename = String(req.params.filename || '').trim();
    if (!/^[a-zA-Z0-9_-]+\.(png|jpg|jpeg|webp)$/i.test(filename)) {
      res.status(400).json({ error: 'Nama berkas banner tidak valid.' });
      return;
    }
    const fullPath = path.resolve(PUBLIC_BANNERS_DIR, filename);
    if (!fullPath.startsWith(PUBLIC_BANNERS_DIR + path.sep) || !fs.existsSync(fullPath)) {
      res.status(404).json({ error: 'Berkas gambar banner tidak ditemukan.' });
      return;
    }
    const ext = path.extname(filename).toLowerCase();
    const mime =
      ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
    res.setHeader('Content-Type', mime);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.sendFile(fullPath);
  });

  app.get('/api/public/provinces/:code', (req, res: Response) => {
    const code = String(req.params.code).replace(/[^0-9]/g, '');
    const db = getDb();
    const row = db
      .prepare(
        `SELECT pr.code, pr.name, pr.island, pr.status, pr.logo_file_id, pr.description,
                (SELECT COUNT(*) FROM lkl_reports l WHERE l.province_code = pr.code AND l.status = 'diterima') AS approved_lkl_count
         FROM provinces pr WHERE pr.code = ?`
      )
      .get(code) as Record<string, unknown> | undefined;
    if (!row) {
      res.status(404).json({ error: 'Provinsi tidak ditemukan.' });
      return;
    }
    const regRows = db
      .prepare('SELECT code, name, kind, status, coordinator_name FROM regencies WHERE province_code = ? ORDER BY kind DESC, name ASC')
      .all(code) as Record<string, unknown>[];

    res.json({
      province: {
        code: String(row.code),
        name: String(row.name),
        island: String(row.island),
        status: String(row.status),
        logoFileId: row.logo_file_id ? String(row.logo_file_id) : null,
        description: row.description ? String(row.description) : null,
        approvedLklCount: Number(row.approved_lkl_count || 0),
        regencyCount: regRows.length,
        activeRegencyCount: regRows.filter((r) => r.status === 'aktif' || r.status === 'dalam_pengembangan').length,
      },
      regencies: regRows.map((r) => ({
        code: String(r.code),
        provinceCode: code,
        name: String(r.name),
        kind: String(r.kind),
        status: String(r.status),
        hasCoordinator: Boolean(r.coordinator_name),
      })),
    });
  });

  app.get('/api/public/help', (_req, res: Response) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.setHeader('Pragma', 'no-cache');
    const db = getDb();
    const articles = db
      .prepare(
        `SELECT id, slug, category, role_target, title, summary, content, sort_order, is_published,
                COALESCE(version, 1) AS version, COALESCE(status, 'aktif') AS status,
                COALESCE(is_outdated, 0) AS is_outdated, COALESCE(updated_by_name, 'Sekretariat Nasional DPBI') AS updated_by_name,
                updated_at
         FROM help_articles
         WHERE is_published = 1 AND COALESCE(status, 'aktif') != 'diarsipkan'
         ORDER BY sort_order ASC, title ASC`
      )
      .all() as Record<string, unknown>[];
    res.json({
      articles: articles.map((a) => ({
        id: String(a.id),
        slug: String(a.slug),
        category: String(a.category),
        roleTarget: String(a.role_target),
        title: String(a.title),
        summary: String(a.summary),
        content: String(a.content),
        sortOrder: Number(a.sort_order),
        isPublished: Boolean(a.is_published),
        version: Number(a.version || 1),
        status: String(a.status || 'aktif'),
        isOutdated: Boolean(a.is_outdated),
        updatedByName: String(a.updated_by_name || 'Sekretariat Nasional DPBI'),
        updatedAt: String(a.updated_at),
      })),
    });
  });

  app.get('/api/public/files/:id', (req, res: Response) => {
    const db = getDb();
    const fileId = String(req.params.id).replace(/[^a-zA-Z0-9-]/g, '');
    const row = db
      .prepare("SELECT stored_name, mime_type, original_name, module FROM stored_files WHERE id = ? AND module IN ('province_logo', 'public_media')")
      .get(fileId) as { stored_name: string; mime_type: string; original_name: string; module: string } | undefined;
    const allowedMimes =
      row?.module === 'public_media'
        ? ['image/jpeg', 'image/png', 'image/webp', 'video/mp4', 'video/webm']
        : ['image/jpeg', 'image/png', 'image/webp'];
    if (!row || !allowedMimes.includes(row.mime_type)) {
      res.status(404).json({ error: 'Aset media publik tidak ditemukan.' });
      return;
    }
    const resolvedBase = path.resolve(PRIVATE_STORAGE_DIR);
    const fullPath = path.resolve(resolvedBase, path.basename(row.stored_name));
    if (!fullPath.startsWith(resolvedBase + path.sep) || !fs.existsSync(fullPath)) {
      res.status(404).json({ error: 'Berkas aset tidak ditemukan.' });
      return;
    }
    res.setHeader('Content-Type', row.mime_type);
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.sendFile(fullPath);
  });

  app.get('/api/locations/cascade', (req, res: Response) => {
    const db = getDb();
    const provinceCode = req.query.provinceCode ? String(req.query.provinceCode).replace(/[^0-9]/g, '') : '';
    const regencyCode = req.query.regencyCode ? String(req.query.regencyCode).replace(/[^0-9.]/g, '') : '';
    const districtCode = req.query.districtCode ? String(req.query.districtCode).replace(/[^0-9.]/g, '') : '';

    const regencies = provinceCode
      ? db.prepare('SELECT code, province_code, name, kind, status FROM regencies WHERE province_code = ? ORDER BY kind DESC, name ASC').all(provinceCode)
      : [];
    const districts = regencyCode
      ? db.prepare('SELECT code, regency_code, name FROM districts WHERE regency_code = ? ORDER BY name ASC').all(regencyCode)
      : [];
    const villages = districtCode
      ? db.prepare('SELECT code, district_code, name FROM villages WHERE district_code = ? ORDER BY name ASC').all(districtCode)
      : [];

    res.json({ regencies, districts, villages });
  });

  // ==================== AUTHENTICATION ====================
  app.post('/api/auth/bootstrap', (req, res: Response) => {
    const db = getDb();
    const userCount = (db.prepare('SELECT COUNT(*) AS c FROM users').get() as { c: number }).c;
    if (userCount > 0) {
      res.status(403).json({
        error: 'Bootstrap awal telah dinonaktifkan karena Super Admin sudah terdaftar.',
      });
      return;
    }
    const { fullName, email, password } = req.body ?? {};
    if (!fullName || !email || !password || String(password).length < 10) {
      res.status(422).json({
        error: 'Nama lengkap, email resmi, dan password minimal 10 karakter wajib diisi.',
      });
      return;
    }

    const now = new Date().toISOString();
    const userId = crypto.randomUUID();
    const persId = crypto.randomUUID();
    const refNo = nextReferenceNumber(db, 'PERS');

    db.exec('BEGIN IMMEDIATE;');
    try {
      const initDates = computeThreeMonthCohortDates(now.slice(0, 10), 3);
      db.prepare(
        `INSERT INTO batches (id, batch_number, name, opened_at, closed_at, briefing_at, term_starts_at, term_ends_at, duration_months, status, created_at)
         VALUES ('batch-init', 1, 'Angkatan I — Periode Awal', ?, ?, ?, ?, ?, ?, 'aktif', ?)`
      ).run(now.slice(0, 10), now.slice(0, 10), now.slice(0, 10), initDates.startDate, initDates.endDate, initDates.durationMonths, now);

      const staffCode = assignPersonnelMemberCode(db, 'super_admin', refNo);
      db.prepare(
        `INSERT INTO personnel (id, member_number, reference_number, user_id, full_name, email, province_code, batch_id, position_title, bidang, role_code, personnel_status, verification_status, docs_checklist_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, '31', 'batch-init', 'Super Admin Sistem', 'Tata Kelola Nasional', 'super_admin', 'aktif', 'terverifikasi', '{}', ?, ?)`
      ).run(persId, staffCode, refNo, userId, String(fullName).trim(), String(email).trim().toLowerCase(), now, now);

      db.prepare(
        `INSERT INTO users (id, email, password_hash, full_name, role, bidang, province_code, batch_id, personnel_id, account_status, is_demo, created_at)
         VALUES (?, ?, ?, ?, 'super_admin', 'Tata Kelola Nasional', '31', 'batch-init', ?, 'aktif', 0, ?)`
      ).run(userId, String(email).trim().toLowerCase(), hashPassword(String(password)), String(fullName).trim(), persId, now);

      writeAuditLog(db, { id: userId, fullName: String(fullName), role: 'super_admin' }, 'BOOTSTRAP_SUPER_ADMIN', 'user', userId, 'berhasil', 'Pendaftaran satu kali Super Admin pertama.');
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      res.status(500).json({ error: 'Gagal membuat akun Super Admin awal.' });
      return;
    }

    const { rawToken } = createSession(db, userId, req.headers['user-agent']?.slice(0, 80) || 'Browser', req.ip || '127.0.0.1');
    setSessionCookie(res, rawToken);
    res.status(201).json({ ok: true, message: 'Super Admin berhasil diinisialisasi. Endpoint bootstrap kini dikunci.' });
  });

  const generateOtpCode = () => String(crypto.randomInt(100000, 1000000));
  const maskEmailAddr = (rawEmail: string) => {
    const [local, domain] = rawEmail.split('@');
    if (!local || !domain) return '***';
    return `${local.slice(0, 2)}***@${domain}`;
  };

  app.post('/api/auth/login', async (req, res: Response) => {
    const email = String(req.body?.email ?? '').trim().toLowerCase();
    const password = String(req.body?.password ?? '');
    const adminAccessOnly = Boolean(req.body?.adminAccessOnly);
    if (!email || !password) {
      res.status(422).json({ error: 'Email dan kata sandi wajib diisi.' });
      return;
    }

    const throttleKey = `${req.ip}:${email}`;
    const throttle = checkLoginThrottle(throttleKey);
    if (!throttle.allowed) {
      res.status(429).json({
        error: `Terlalu banyak percobaan masuk gagal. Silakan coba lagi dalam ${throttle.retryAfterSec} detik.`,
        code: 429,
      });
      return;
    }

    const db = getDb();
    const userRow = db.prepare('SELECT * FROM users WHERE email = ?').get(email) as Record<string, unknown> | undefined;

    if (!userRow || !verifyPassword(password, String(userRow.password_hash))) {
      recordLoginFailure(throttleKey);
      writeAuditLog(
        db,
        { id: userRow ? String(userRow.id) : 'anonymous', fullName: email || 'Tidak Dikenal', role: userRow ? String(userRow.role) : 'anonymous' },
        'LOGIN_FAILED',
        'session',
        email || 'empty',
        'gagal',
        `IP: ${req.ip || '127.0.0.1'}`
      );
      res.status(401).json({ error: 'Email atau kata sandi tidak sesuai.', code: 401 });
      return;
    }

    if (['menunggu_persetujuan', 'menunggu_aktivasi', 'menunggu_verifikasi', 'belum_diundang'].includes(String(userRow.account_status))) {
      res.status(403).json({
        error: 'Akun Anda belum diaktivasi atau masih menunggu persetujuan Sekretariat Nasional.',
        code: 403,
        accountStatus: String(userRow.account_status),
      });
      return;
    }

    if (['nonaktif', 'terkunci', 'ditangguhkan', 'dibatalkan'].includes(String(userRow.account_status))) {
      const reasonMsg = userRow.suspended_reason ? ` Alasan: ${String(userRow.suspended_reason)}` : '';
      res.status(403).json({ error: `Akun ini sedang berstatus ${String(userRow.account_status)} dan tidak dapat masuk.${reasonMsg}`, code: 403 });
      return;
    }

    if (userRow.locked_until && Number.isFinite(Date.parse(String(userRow.locked_until))) && Date.parse(String(userRow.locked_until)) > Date.now()) {
      res.status(403).json({ error: 'Akun Anda sedang terkunci sementara oleh administrator.', code: 403 });
      return;
    }

    if (userRow.role === 'alumni' && userRow.alumni_access_expires_at) {
      if (Date.parse(String(userRow.alumni_access_expires_at)) < Date.now()) {
        res.status(403).json({
          error: 'Masa akses arsip Alumni 30 hari telah berakhir. Hubungi Sekretariat Nasional.',
          code: 403,
        });
        return;
      }
    }

    if (adminAccessOnly && String(userRow.role) !== 'super_admin') {
      writeAuditLog(
        db,
        { id: String(userRow.id), fullName: String(userRow.full_name), role: String(userRow.role) },
        'ADMIN_ACCESS_DENIED',
        'auth',
        String(userRow.id),
        'ditolak',
        `Percobaan masuk melalui portal /admin-access oleh role ${String(userRow.role)}`
      );
      res.status(403).json({
        error: 'Akses ditolak. Portal akses khusus ini hanya diperuntukkan bagi Super Admin.',
        code: 403,
      });
      return;
    }

    const maint = getMaintenanceSnapshot(db);
    if (maint.maintenanceActiveNow && String(userRow.role) !== 'super_admin') {
      const retryAfterSec = computeRetryAfterSeconds(maint.maintenanceEta || maint.maintenanceScheduleEnd);
      if (retryAfterSec !== null) {
        res.setHeader('Retry-After', String(retryAfterSec));
      }
      res.status(503).json({
        error:
          maint.maintenanceMessage ||
          'SATU DPBI sedang menjalani pemeliharaan sistem terjadwal. Silakan coba kembali beberapa saat lagi.',
        code: 503,
        maintenanceMode: true,
        maintenanceTitle: maint.maintenanceTitle,
        maintenanceMessage: maint.maintenanceMessage,
        maintenanceEta: maint.maintenanceEta || null,
        maintenanceContact: maint.maintenanceContact || null,
      });
      return;
    }

    clearLoginFailures(throttleKey);
    const userId = String(userRow.id);
    const isSuperAdmin = String(userRow.role) === 'super_admin';
    const otpSettingRow = db.prepare("SELECT value FROM system_settings WHERE key = 'otp_required'").get() as { value: string } | undefined;
    const otpRequired = otpSettingRow ? otpSettingRow.value !== 'false' : true;

    if (!otpRequired) {
      db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(new Date().toISOString(), userId);
      cancelPendingInactiveRemindersForUser(db, userId);
      const { rawToken } = createSession(
        db,
        userId,
        String(req.headers['user-agent'] || 'Web Browser').slice(0, 80),
        req.ip || '127.0.0.1'
      );
      setSessionCookie(res, rawToken);
      writeAuditLog(
        db,
        { id: userId, fullName: String(userRow.full_name), role: String(userRow.role) },
        'LOGIN',
        'session',
        userId,
        'berhasil',
        IS_DEMO_MODE ? 'Login simulasi (OTP dinonaktifkan)' : 'Login portal internal (OTP dinonaktifkan)'
      );
      res.json({ ok: true, requiresOtp: false, authenticated: true });
      return;
    }

    const trustedToken = getTrustedDeviceTokenFromReq(req);
    const trustedDevice = isSuperAdmin ? verifyTrustedDevice(db, userId, trustedToken) : null;
    if (trustedDevice) {
      db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(new Date().toISOString(), userId);
      cancelPendingInactiveRemindersForUser(db, userId);
      const { rawToken } = createSession(
        db,
        userId,
        String(req.headers['user-agent'] || 'Web Browser').slice(0, 80),
        req.ip || '127.0.0.1'
      );
      setSessionCookie(res, rawToken);
      writeAuditLog(
        db,
        { id: userId, fullName: String(userRow.full_name), role: String(userRow.role) },
        'LOGIN_TRUSTED_DEVICE',
        'trusted_device',
        trustedDevice.id,
        'berhasil',
        `Masuk tanpa OTP melalui perangkat tepercaya: ${trustedDevice.deviceLabel}`
      );
      res.json({
        ok: true,
        requiresOtp: false,
        authenticated: true,
        trustedDeviceUsed: true,
        trustedDeviceLabel: trustedDevice.deviceLabel,
      });
      return;
    }

    // Issue real single-use hashed 6-digit OTP challenge
    const nowIso = new Date().toISOString();
    const expiresAt = new Date(Date.now() + 5 * 60_000).toISOString();
    const resendAvailableAt = new Date(Date.now() + 45_000).toISOString();
    const otpCode = generateOtpCode();
    const challengeId = crypto.randomUUID();
    const runtime = getEmailRuntimeStatus();

    db.prepare(
      'UPDATE otp_challenges SET invalidated_at = ? WHERE user_id = ? AND verified_at IS NULL AND invalidated_at IS NULL'
    ).run(nowIso, userId);

    const provName = userRow.province_code ? PROVINCE_BY_CODE.get(String(userRow.province_code))?.name ?? 'Nasional' : 'Nasional';
    const expLabel = new Intl.DateTimeFormat('id-ID', {
      timeStyle: 'short',
      dateStyle: 'medium',
      timeZone: 'Asia/Jakarta',
    }).format(new Date(expiresAt));

    const mailRes = await sendTransactionalEmail(db, {
      templateCode: 'kode_otp_login',
      toEmail: email,
      toName: String(userRow.full_name),
      userId,
      role: ROLE_LABELS[String(userRow.role) as RoleCode] ?? String(userRow.role),
      provinsi: provName,
      tenggat: expLabel,
      kodeOtp: otpCode,
      fallbackSubject: `[SATU DPBI] Kode Verifikasi Masuk Portal`,
      fallbackBody: `Yth. ${String(userRow.full_name)},\n\nKode OTP: ${otpCode}\nKode berlaku hingga ${expLabel} (5 menit) dan hanya dapat digunakan satu kali.`,
      actorId: userId,
      actorName: String(userRow.full_name),
    });

    db.prepare(
      `INSERT INTO otp_challenges (id, user_id, email, code_hash, attempts, max_attempts, ip_address, expires_at, resend_available_at, delivery_mode, delivery_status, created_at)
       VALUES (?, ?, ?, ?, 0, 5, ?, ?, ?, ?, ?, ?)`
    ).run(
      challengeId,
      userId,
      email,
      sha256(otpCode),
      req.ip || '127.0.0.1',
      expiresAt,
      resendAvailableAt,
      mailRes.mode,
      mailRes.status,
      nowIso
    );

    writeAuditLog(
      db,
      { id: userId, fullName: String(userRow.full_name), role: String(userRow.role) },
      'LOGIN_OTP_REQUESTED',
      'otp_challenge',
      challengeId,
      'berhasil',
      `Mode pengiriman OTP: ${mailRes.mode === 'smtp_live' ? 'SMTP Resmi' : 'Antrean Internal Portal'}`
    );

    const sandboxPreview = IS_DEMO_MODE && !runtime.smtpConfigured ? otpCode : undefined;
    setOtpChallengeCookie(res, db, {
      challengeId,
      adminAccessOnly,
      allowTrustDevice: isSuperAdmin,
      maskedEmail: maskEmailAddr(email),
      ...(sandboxPreview ? { sandboxOtpPreview: sandboxPreview } : {}),
    });

    res.json({
      ok: true,
      requiresOtp: true,
      challengeId,
      maskedEmail: maskEmailAddr(email),
      expiresAt,
      resendCooldownSec: 45,
      allowTrustDevice: isSuperAdmin,
      deliveryStatus: mailRes.status,
      deliveryMode: mailRes.mode,
      ...(sandboxPreview ? { sandboxOtpPreview: sandboxPreview } : {}),
    });
  });

  app.get('/api/auth/otp-challenge', (req, res: Response) => {
    const db = getDb();
    const cookiePayload = getOtpChallengeCookie(req, db);
    if (!cookiePayload) {
      res.json({ active: false, hasChallenge: false });
      return;
    }
    const ch = db
      .prepare('SELECT * FROM otp_challenges WHERE id = ?')
      .get(cookiePayload.challengeId) as Record<string, unknown> | undefined;
    if (!ch || ch.verified_at || ch.invalidated_at || Date.parse(String(ch.expires_at)) <= Date.now()) {
      clearOtpChallengeCookie(res);
      res.json({ active: false, hasChallenge: false });
      return;
    }
    const cooldownLeft = Math.max(0, Math.ceil((Date.parse(String(ch.resend_available_at || ch.created_at)) - Date.now()) / 1000));
    const runtime = getEmailRuntimeStatus();
    res.json({
      active: true,
      hasChallenge: true,
      challengeId: String(ch.id),
      maskedEmail: cookiePayload.maskedEmail || maskEmailAddr(String(ch.email || '')),
      expiresAt: String(ch.expires_at),
      resendCooldownSec: cooldownLeft,
      allowTrustDevice: Boolean(cookiePayload.allowTrustDevice),
      adminAccessOnly: Boolean(cookiePayload.adminAccessOnly),
      deliveryStatus: String(ch.delivery_status || 'terantre_outbox'),
      deliveryMode: String(ch.delivery_mode || 'sandbox_outbox'),
      ...(IS_DEMO_MODE && !runtime.smtpConfigured && cookiePayload.sandboxOtpPreview
        ? { sandboxOtpPreview: cookiePayload.sandboxOtpPreview }
        : {}),
    });
  });

  app.delete('/api/auth/otp-challenge', (req, res: Response) => {
    const db = getDb();
    const cookiePayload = getOtpChallengeCookie(req, db);
    if (cookiePayload?.challengeId) {
      db.prepare(
        'UPDATE otp_challenges SET invalidated_at = COALESCE(invalidated_at, ?) WHERE id = ? AND verified_at IS NULL'
      ).run(new Date().toISOString(), cookiePayload.challengeId);
    }
    clearOtpChallengeCookie(res);
    res.json({ ok: true });
  });

  app.post('/api/auth/verify-otp', (req, res: Response) => {
    const challengeId = String(req.body?.challengeId ?? '').trim();
    const cleanOtp = String(req.body?.otpCode ?? '').replace(/\D+/g, '');
    if (!challengeId || cleanOtp.length !== 6) {
      res.status(422).json({ error: 'Masukkan 6 digit kode OTP yang valid.' });
      return;
    }

    const throttle = checkGenericThrottle(`otp-verify:${req.ip || 'local'}:${challengeId}`, 10, 10 * 60_000);
    if (!throttle.allowed) {
      res.status(429).json({
        error: `Terlalu banyak percobaan OTP. Tunggu ${throttle.retryAfterSec} detik.`,
        code: 429,
      });
      return;
    }

    const db = getDb();
    const ch = db
      .prepare('SELECT * FROM otp_challenges WHERE id = ?')
      .get(challengeId) as Record<string, unknown> | undefined;
    if (!ch || ch.verified_at || ch.invalidated_at) {
      res.status(400).json({ error: 'Sesi verifikasi OTP tidak valid atau sudah digunakan. Silakan masuk ulang.' });
      return;
    }
    if (Date.parse(String(ch.expires_at)) < Date.now()) {
      db.prepare('UPDATE otp_challenges SET invalidated_at = ? WHERE id = ?').run(new Date().toISOString(), challengeId);
      res.status(410).json({ error: 'Kode OTP sudah kedaluwarsa. Klik Kirim Ulang Kode atau ulangi login.' });
      return;
    }

    const attempts = Number(ch.attempts || 0);
    const maxAttempts = Number(ch.max_attempts || 5);
    if (attempts >= maxAttempts) {
      db.prepare('UPDATE otp_challenges SET invalidated_at = ? WHERE id = ?').run(new Date().toISOString(), challengeId);
      res.status(429).json({ error: 'Batas salah kode OTP tercapai. Silakan masuk kembali untuk meminta kode baru.', code: 429 });
      return;
    }

    const expectedBuf = Buffer.from(String(ch.code_hash), 'utf8');
    const actualBuf = Buffer.from(sha256(cleanOtp), 'utf8');
    const match = expectedBuf.length === actualBuf.length && crypto.timingSafeEqual(expectedBuf, actualBuf);

    if (!match) {
      const nextAttempts = attempts + 1;
      const lockedNow = nextAttempts >= maxAttempts;
      db.prepare('UPDATE otp_challenges SET attempts = ?, invalidated_at = COALESCE(invalidated_at, ?) WHERE id = ?').run(
        nextAttempts,
        lockedNow ? new Date().toISOString() : null,
        challengeId
      );
      const remaining = Math.max(0, maxAttempts - nextAttempts);
      writeAuditLog(
        db,
        { id: String(ch.user_id), fullName: String(ch.email), role: 'user' },
        'LOGIN_OTP_FAILED',
        'otp_challenge',
        challengeId,
        'ditolak',
        `Percobaan salah ke-${nextAttempts}`
      );
      res.status(lockedNow ? 429 : 401).json({
        error: lockedNow
          ? 'Terlalu banyak percobaan OTP salah. Silakan ulangi proses login.'
          : `Kode OTP tidak sesuai. Sisa percobaan: ${remaining} kali.`,
        remainingAttempts: remaining,
        code: lockedNow ? 429 : 401,
      });
      return;
    }

    const userRow = db.prepare('SELECT * FROM users WHERE id = ?').get(String(ch.user_id)) as Record<string, unknown> | undefined;
    if (!userRow || !['aktif', 'alumni_terbatas'].includes(String(userRow.account_status))) {
      res.status(403).json({ error: 'Akun Anda tidak aktif atau menunggu verifikasi.' });
      return;
    }
    if (userRow.role === 'alumni' && userRow.alumni_access_expires_at && Date.parse(String(userRow.alumni_access_expires_at)) < Date.now()) {
      res.status(403).json({
        error: 'Masa akses arsip Alumni 30 hari telah berakhir. Hubungi Sekretariat Nasional.',
        code: 403,
      });
      return;
    }
    const adminAccessOnly = Boolean(req.body?.adminAccessOnly);
    if (adminAccessOnly && String(userRow.role) !== 'super_admin') {
      writeAuditLog(
        db,
        { id: String(userRow.id), fullName: String(userRow.full_name), role: String(userRow.role) },
        'ADMIN_ACCESS_DENIED',
        'otp_challenge',
        challengeId,
        'ditolak',
        `Percobaan verifikasi OTP pada /admin-access oleh role ${String(userRow.role)}`
      );
      res.status(403).json({
        error: 'Akses ditolak. Portal akses khusus ini hanya diperuntukkan bagi Super Admin.',
        code: 403,
      });
      return;
    }
    const maint = getMaintenanceSnapshot(db);
    if (maint.maintenanceActiveNow && String(userRow.role) !== 'super_admin') {
      const retryAfterSec = computeRetryAfterSeconds(maint.maintenanceEta || maint.maintenanceScheduleEnd);
      if (retryAfterSec !== null) {
        res.setHeader('Retry-After', String(retryAfterSec));
      }
      res.status(503).json({
        error:
          maint.maintenanceMessage ||
          'SATU DPBI sedang menjalani pemeliharaan sistem terjadwal. Silakan coba kembali beberapa saat lagi.',
        code: 503,
        maintenanceMode: true,
        maintenanceTitle: maint.maintenanceTitle,
        maintenanceMessage: maint.maintenanceMessage,
        maintenanceEta: maint.maintenanceEta || null,
        maintenanceContact: maint.maintenanceContact || null,
      });
      return;
    }

    const nowIso = new Date().toISOString();
    const consumeRes = db
      .prepare('UPDATE otp_challenges SET verified_at = ? WHERE id = ? AND verified_at IS NULL AND invalidated_at IS NULL')
      .run(nowIso, challengeId);
    if (Number(consumeRes.changes ?? 0) === 0) {
      res.status(409).json({ error: 'Kode OTP ini sudah pernah digunakan sebelumnya.' });
      return;
    }

    const userId = String(userRow.id);
    db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(nowIso, userId);
    cancelPendingInactiveRemindersForUser(db, userId);
    const { rawToken } = createSession(
      db,
      userId,
      String(req.headers['user-agent'] || 'Web Browser').slice(0, 80),
      req.ip || '127.0.0.1'
    );
    setSessionCookie(res, rawToken);

    const trustThisDevice = Boolean(req.body?.trustThisDevice);
    let trustedDeviceRegistered = false;
    if (trustThisDevice && String(userRow.role) === 'super_admin') {
      const customLabel = String(req.body?.deviceLabel || req.headers['user-agent'] || 'Browser Super Admin').trim();
      const td = createTrustedDevice(
        db,
        userId,
        customLabel.slice(0, 80) || 'Browser Super Admin',
        req.ip || '127.0.0.1',
        String(req.headers['user-agent'] || 'Unknown').slice(0, 180),
        30
      );
      setTrustedDeviceCookie(res, td.rawToken);
      trustedDeviceRegistered = true;
      writeAuditLog(
        db,
        { id: userId, fullName: String(userRow.full_name), role: String(userRow.role) },
        'TRUSTED_DEVICE_REGISTERED',
        'trusted_device',
        td.id,
        'berhasil',
        `Perangkat tepercaya disimpan hingga ${td.expiresAt}`
      );
    }

    clearOtpChallengeCookie(res);
    writeAuditLog(
      db,
      { id: userId, fullName: String(userRow.full_name), role: String(userRow.role) },
      'LOGIN',
      'session',
      userId,
      'berhasil',
      IS_DEMO_MODE ? 'Login 2-langkah OTP (Simulasi)' : 'Login 2-langkah OTP (Produksi)'
    );
    res.json({ ok: true, authenticated: true, trustedDeviceRegistered });
  });

  app.post('/api/auth/resend-otp', async (req, res: Response) => {
    const challengeId = String(req.body?.challengeId ?? '').trim();
    if (!challengeId) {
      res.status(422).json({ error: 'Referensi verifikasi OTP wajib disertakan.' });
      return;
    }

    const throttle = checkGenericThrottle(`otp-resend:${req.ip || 'local'}:${challengeId}`, 5, 10 * 60_000);
    if (!throttle.allowed) {
      res.status(429).json({
        error: `Terlalu sering meminta kirim ulang OTP. Coba lagi dalam ${throttle.retryAfterSec} detik.`,
        code: 429,
      });
      return;
    }

    const db = getDb();
    const ch = db
      .prepare('SELECT * FROM otp_challenges WHERE id = ?')
      .get(challengeId) as Record<string, unknown> | undefined;
    if (!ch || ch.verified_at || ch.invalidated_at) {
      res.status(400).json({ error: 'Sesi OTP sebelumnya sudah tidak berlaku. Silakan masuk ulang.' });
      return;
    }
    const cooldownMs = Date.parse(String(ch.resend_available_at)) - Date.now();
    if (Number.isFinite(cooldownMs) && cooldownMs > 0) {
      res.status(429).json({
        error: `Harap tunggu ${Math.ceil(cooldownMs / 1000)} detik sebelum meminta kode OTP baru.`,
        retryAfterSec: Math.ceil(cooldownMs / 1000),
        code: 429,
      });
      return;
    }

    const userRow = db.prepare('SELECT * FROM users WHERE id = ?').get(String(ch.user_id)) as Record<string, unknown> | undefined;
    if (!userRow || !['aktif', 'alumni_terbatas'].includes(String(userRow.account_status))) {
      res.status(403).json({ error: 'Akun tidak aktif.' });
      return;
    }
    if (userRow.role === 'alumni' && userRow.alumni_access_expires_at && Date.parse(String(userRow.alumni_access_expires_at)) < Date.now()) {
      res.status(403).json({
        error: 'Masa akses arsip Alumni 30 hari telah berakhir. Hubungi Sekretariat Nasional.',
        code: 403,
      });
      return;
    }

    const nowIso = new Date().toISOString();
    const expiresAt = new Date(Date.now() + 5 * 60_000).toISOString();
    const resendAvailableAt = new Date(Date.now() + 45_000).toISOString();
    const newChallengeId = crypto.randomUUID();
    const otpCode = generateOtpCode();
    const runtime = getEmailRuntimeStatus();
    const email = String(userRow.email).trim().toLowerCase();

    db.prepare(
      'UPDATE otp_challenges SET invalidated_at = ? WHERE user_id = ? AND verified_at IS NULL AND invalidated_at IS NULL'
    ).run(nowIso, String(userRow.id));

    const provName = userRow.province_code ? PROVINCE_BY_CODE.get(String(userRow.province_code))?.name ?? 'Nasional' : 'Nasional';
    const expLabel = new Intl.DateTimeFormat('id-ID', {
      timeStyle: 'short',
      dateStyle: 'medium',
      timeZone: 'Asia/Jakarta',
    }).format(new Date(expiresAt));

    const mailRes = await sendTransactionalEmail(db, {
      templateCode: 'kode_otp_login',
      toEmail: email,
      toName: String(userRow.full_name),
      userId: String(userRow.id),
      role: ROLE_LABELS[String(userRow.role) as RoleCode] ?? String(userRow.role),
      provinsi: provName,
      tenggat: expLabel,
      kodeOtp: otpCode,
      fallbackSubject: `[SATU DPBI] Kode Verifikasi Baru Masuk Portal`,
      fallbackBody: `Yth. ${String(userRow.full_name)},\n\nKode OTP: ${otpCode}\nKode baru berlaku hingga ${expLabel} (5 menit).`,
      actorId: String(userRow.id),
      actorName: String(userRow.full_name),
    });

    db.prepare(
      `INSERT INTO otp_challenges (id, user_id, email, code_hash, attempts, max_attempts, ip_address, expires_at, resend_available_at, delivery_mode, delivery_status, created_at)
       VALUES (?, ?, ?, ?, 0, 5, ?, ?, ?, ?, ?, ?)`
    ).run(
      newChallengeId,
      String(userRow.id),
      email,
      sha256(otpCode),
      req.ip || '127.0.0.1',
      expiresAt,
      resendAvailableAt,
      mailRes.mode,
      mailRes.status,
      nowIso
    );

    writeAuditLog(
      db,
      { id: String(userRow.id), fullName: String(userRow.full_name), role: String(userRow.role) },
      'LOGIN_OTP_RESENT',
      'otp_challenge',
      newChallengeId,
      'berhasil',
      `Menggantikan ${challengeId}`
    );

    const cookiePayload = getOtpChallengeCookie(req, db);
    const sandboxPreview = IS_DEMO_MODE && !runtime.smtpConfigured ? otpCode : undefined;
    setOtpChallengeCookie(res, db, {
      challengeId: newChallengeId,
      adminAccessOnly: Boolean(cookiePayload?.adminAccessOnly),
      allowTrustDevice: String(userRow.role) === 'super_admin',
      maskedEmail: maskEmailAddr(email),
      ...(sandboxPreview ? { sandboxOtpPreview: sandboxPreview } : {}),
    });

    res.json({
      ok: true,
      requiresOtp: true,
      challengeId: newChallengeId,
      maskedEmail: maskEmailAddr(email),
      expiresAt,
      resendCooldownSec: 45,
      deliveryStatus: mailRes.status,
      deliveryMode: mailRes.mode,
      ...(sandboxPreview ? { sandboxOtpPreview: sandboxPreview } : {}),
    });
  });

  app.post('/api/auth/demo-switch', (req, res: Response) => {
    if (!IS_DEMO_MODE) {
      res.status(403).json({ error: 'Mode Demo dinonaktifkan pada lingkungan produksi.' });
      return;
    }
    const email = String(req.body?.email ?? '').trim().toLowerCase();
    const db = getDb();
    const userRow = db
      .prepare('SELECT * FROM users WHERE email = ? AND is_demo = 1')
      .get(email) as Record<string, unknown> | undefined;
    if (!userRow) {
      res.status(404).json({ error: 'Akun simulasi tidak ditemukan.' });
      return;
    }
    const maint = getMaintenanceSnapshot(db);
    if (maint.maintenanceActiveNow && String(userRow.role) !== 'super_admin') {
      const retryAfterSec = computeRetryAfterSeconds(maint.maintenanceEta || maint.maintenanceScheduleEnd);
      if (retryAfterSec !== null) {
        res.setHeader('Retry-After', String(retryAfterSec));
      }
      res.status(503).json({
        error:
          maint.maintenanceMessage ||
          'SATU DPBI sedang menjalani pemeliharaan sistem terjadwal. Silakan coba kembali beberapa saat lagi.',
        code: 503,
        maintenanceMode: true,
        maintenanceTitle: maint.maintenanceTitle,
        maintenanceMessage: maint.maintenanceMessage,
        maintenanceEta: maint.maintenanceEta || null,
        maintenanceContact: maint.maintenanceContact || null,
      });
      return;
    }
    const userId = String(userRow.id);
    db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(new Date().toISOString(), userId);
    cancelPendingInactiveRemindersForUser(db, userId);
    const { rawToken } = createSession(db, userId, 'Demo Role Switcher', req.ip || '127.0.0.1');
    setSessionCookie(res, rawToken);
    clearOtpChallengeCookie(res);
    writeAuditLog(
      db,
      { id: userId, fullName: String(userRow.full_name), role: String(userRow.role) },
      'DEMO_SWITCH',
      'session',
      userId,
      'berhasil',
      'Berpindah peran simulasi demo'
    );
    res.json({ ok: true });
  });

  app.post('/api/auth/logout', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    if (req.sessionId) {
      db.prepare('DELETE FROM sessions WHERE id = ?').run(req.sessionId);
    }
    if (req.authUser) {
      writeAuditLog(db, req.authUser, 'LOGOUT', 'session', req.authUser.id);
    }
    clearSessionCookie(res);
    clearOtpChallengeCookie(res);
    res.json({ ok: true });
  });

  app.get('/api/auth/session', (req: AuthenticatedRequest, res: Response) => {
    const resolved = resolveOptionalAuth(req, res);
    if (!resolved) {
      res.json({ authenticated: false, user: null, isDemoMode: IS_DEMO_MODE, expiredReason: null });
      return;
    }
    if ('expiredReason' in resolved && resolved.user === null) {
      res.json({
        authenticated: false,
        user: null,
        isDemoMode: IS_DEMO_MODE,
        expiredReason: resolved.expiredReason,
      });
      return;
    }
    res.json({
      authenticated: true,
      user: resolved.user,
      isDemoMode: IS_DEMO_MODE,
      sessionExpiresAt: resolved.expiresAt,
      idleMinutes: resolved.idleMinutes,
      expiredReason: null,
    });
  });

  app.get('/api/auth/me', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    res.json({ user: req.authUser, isDemoMode: IS_DEMO_MODE });
  });

  app.get('/api/auth/sessions', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const rows = db
      .prepare('SELECT id, device_label, ip_address, expires_at, created_at, last_seen_at FROM sessions WHERE user_id = ? ORDER BY last_seen_at DESC')
      .all(req.authUser!.id) as Record<string, unknown>[];
    res.json({
      sessions: rows.map((r) => ({
        id: String(r.id),
        deviceLabel: String(r.device_label),
        ipAddress: String(r.ip_address),
        expiresAt: String(r.expires_at),
        createdAt: String(r.created_at),
        lastSeenAt: String(r.last_seen_at),
        isCurrent: String(r.id) === req.sessionId,
      })),
    });
  });

  app.delete('/api/auth/sessions/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const targetId = String(req.params.id);
    const owned = db.prepare('SELECT id FROM sessions WHERE id = ? AND user_id = ?').get(targetId, req.authUser!.id);
    if (!owned) {
      res.status(404).json({ error: 'Sesi perangkat tidak ditemukan.' });
      return;
    }
    db.prepare('DELETE FROM sessions WHERE id = ?').run(targetId);
    writeAuditLog(db, req.authUser!, 'REVOKE_SINGLE_SESSION', 'session', targetId);
    if (targetId === req.sessionId) {
      clearSessionCookie(res);
    }
    res.json({ ok: true, revokedCurrent: targetId === req.sessionId });
  });

  app.post('/api/auth/sessions/revoke-all', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(req.authUser!.id);
    writeAuditLog(db, req.authUser!, 'REVOKE_ALL_SESSIONS', 'user', req.authUser!.id);
    clearSessionCookie(res);
    res.json({ ok: true });
  });

  app.get('/api/auth/trusted-devices', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    if (req.authUser!.role !== 'super_admin') {
      res.status(403).json({ error: 'Fitur Perangkat Tepercaya hanya tersedia untuk Super Admin.', code: 403 });
      return;
    }
    const db = getDb();
    const curRaw = getTrustedDeviceTokenFromReq(req);
    const curHash = curRaw ? sha256(curRaw) : null;
    const rows = db
      .prepare(
        `SELECT id, token_hash, device_label, ip_address, expires_at, revoked_at, last_used_at, created_at
         FROM trusted_devices
         WHERE user_id = ?
         ORDER BY COALESCE(revoked_at, '9999') DESC, last_used_at DESC
         LIMIT 25`
      )
      .all(req.authUser!.id) as Record<string, unknown>[];
    res.json({
      devices: rows.map((r) => ({
        id: String(r.id),
        deviceLabel: String(r.device_label),
        ipAddress: String(r.ip_address),
        expiresAt: String(r.expires_at),
        revokedAt: r.revoked_at ? String(r.revoked_at) : null,
        lastUsedAt: String(r.last_used_at),
        createdAt: String(r.created_at),
        isCurrent: Boolean(curHash && String(r.token_hash) === curHash && !r.revoked_at),
      })),
    });
  });

  app.delete('/api/auth/trusted-devices/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    if (req.authUser!.role !== 'super_admin') {
      res.status(403).json({ error: 'Fitur Perangkat Tepercaya hanya tersedia untuk Super Admin.', code: 403 });
      return;
    }
    const db = getDb();
    const targetId = String(req.params.id);
    const row = db
      .prepare('SELECT id, token_hash FROM trusted_devices WHERE id = ? AND user_id = ?')
      .get(targetId, req.authUser!.id) as { id: string; token_hash: string } | undefined;
    if (!row) {
      res.status(404).json({ error: 'Perangkat tepercaya tidak ditemukan.' });
      return;
    }
    const now = new Date().toISOString();
    db.prepare('UPDATE trusted_devices SET revoked_at = ? WHERE id = ?').run(now, targetId);
    const curRaw = getTrustedDeviceTokenFromReq(req);
    const isCurrent = Boolean(curRaw && sha256(curRaw) === row.token_hash);
    if (isCurrent) {
      clearTrustedDeviceCookie(res);
    }
    writeAuditLog(db, req.authUser!, 'TRUSTED_DEVICE_REVOKED', 'trusted_device', targetId);
    res.json({ ok: true, revokedCurrent: isCurrent });
  });

  app.post('/api/auth/trusted-devices/revoke-all', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    if (req.authUser!.role !== 'super_admin') {
      res.status(403).json({ error: 'Fitur Perangkat Tepercaya hanya tersedia untuk Super Admin.', code: 403 });
      return;
    }
    const db = getDb();
    const now = new Date().toISOString();
    db.prepare('UPDATE trusted_devices SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL').run(
      now,
      req.authUser!.id
    );
    clearTrustedDeviceCookie(res);
    writeAuditLog(db, req.authUser!, 'TRUSTED_DEVICE_REVOKE_ALL', 'user', req.authUser!.id);
    res.json({ ok: true });
  });

  app.post('/api/auth/change-password', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const { currentPassword, newPassword } = req.body ?? {};
    if (!currentPassword || !newPassword || String(newPassword).length < 8) {
      res.status(422).json({ error: 'Kata sandi saat ini dan kata sandi baru (minimal 8 karakter) wajib diisi.' });
      return;
    }
    const db = getDb();
    const userRow = db.prepare('SELECT * FROM users WHERE id = ?').get(req.authUser!.id) as Record<string, unknown> | undefined;
    if (!userRow || !verifyPassword(String(currentPassword), String(userRow.password_hash))) {
      res.status(401).json({ error: 'Kata sandi saat ini tidak sesuai.' });
      return;
    }
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(String(newPassword)), req.authUser!.id);
    // Invalidate all other sessions and rotate current session ID
    db.prepare('DELETE FROM sessions WHERE user_id = ? AND id != ?').run(req.authUser!.id, req.sessionId || '');
    const rotated = rotateSession(
      db,
      req.sessionId,
      req.authUser!.id,
      String(req.headers['user-agent'] || 'Web Browser').slice(0, 80),
      req.ip || '127.0.0.1'
    );
    setSessionCookie(res, rotated.rawToken);
    writeAuditLog(db, req.authUser!, 'CHANGE_PASSWORD_ROTATE_SESSION', 'user', req.authUser!.id);
    res.json({ ok: true, message: 'Kata sandi diperbarui dan ID sesi dirotasi dengan aman.' });
  });

  app.patch('/api/auth/profile', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const { fullName, notificationPrefs } = req.body ?? {};
    const db = getDb();
    const user = req.authUser!;
    const isNationalAdmin = ['super_admin', 'wakil_super_admin', 'sekretariat_nasional'].includes(user.role);
    if (fullName !== undefined && String(fullName).trim() !== user.fullName) {
      if (!isNationalAdmin) {
        res.status(403).json({
          error: 'Nama lengkap inti terkunci. Gunakan fitur Ajukan Koreksi Data agar diperiksa Administrator.',
          code: 403,
        });
        return;
      }
      if (String(fullName).trim().length >= 3) {
        db.prepare('UPDATE users SET full_name = ? WHERE id = ?').run(String(fullName).trim(), user.id);
        if (user.personnelId) {
          db.prepare('UPDATE personnel SET full_name = ?, updated_at = ? WHERE id = ?').run(
            String(fullName).trim(),
            new Date().toISOString(),
            user.personnelId
          );
        }
      }
    }
    if (notificationPrefs && typeof notificationPrefs === 'object') {
      db.prepare('UPDATE users SET notification_prefs_json = ? WHERE id = ?').run(
        JSON.stringify(notificationPrefs),
        user.id
      );
    }
    writeAuditLog(db, user, 'UPDATE_SELF_PROFILE', 'user', user.id);
    res.json({ ok: true });
  });

  app.get('/api/auth/login-history', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const logs = db
      .prepare(
        `SELECT id, action, outcome, context_note, created_at
         FROM audit_logs
         WHERE actor_user_id = ? AND action IN ('LOGIN', 'DEMO_SWITCH', 'LOGOUT', 'REVOKE_ALL_SESSIONS', 'CHANGE_PASSWORD_ROTATE_SESSION')
         ORDER BY created_at DESC LIMIT 20`
      )
      .all(req.authUser!.id);
    res.json({ logs });
  });

  const handleForgotPasswordRequest = async (req: AuthenticatedRequest, res: Response) => {
    const email = String(req.body?.email ?? '').trim().toLowerCase();
    const throttle = checkGenericThrottle(`reset-req:${req.ip || 'local'}:${email}`, 8, 15 * 60_000);
    if (!throttle.allowed) {
      res.status(429).json({
        error: `Terlalu banyak permintaan reset kata sandi. Coba lagi dalam ${throttle.retryAfterSec} detik.`,
        retryAfterSec: throttle.retryAfterSec,
        code: 429,
      });
      return;
    }
    if (!email || !email.includes('@')) {
      res.status(422).json({ error: 'Masukkan alamat email akun yang valid.' });
      return;
    }
    const db = getDb();
    const user = db
      .prepare('SELECT id, full_name, role, province_code, account_status FROM users WHERE email = ?')
      .get(email) as
      | { id: string; full_name: string; role: string; province_code: string | null; account_status: string }
      | undefined;

    if (user && String(user.account_status) === 'aktif') {
      const latestReset = db
        .prepare('SELECT created_at FROM password_resets WHERE user_id = ? ORDER BY created_at DESC LIMIT 1')
        .get(user.id) as { created_at: string } | undefined;
      if (latestReset) {
        const elapsedMs = Date.now() - Date.parse(latestReset.created_at);
        if (Number.isFinite(elapsedMs) && elapsedMs < 45_000) {
          const waitSec = Math.max(1, Math.ceil((45_000 - elapsedMs) / 1000));
          res.status(429).json({
            error: `Harap tunggu ${waitSec} detik sebelum mengirim ulang permintaan reset kata sandi.`,
            retryAfterSec: waitSec,
            code: 429,
          });
          return;
        }
      }
    }

    writeAuditLog(
      db,
      user ? { id: user.id, fullName: user.full_name, role: user.role } : { id: 'anonymous', fullName: email, role: 'anonymous' },
      'PASSWORD_RESET_REQUEST',
      'user',
      email,
      'berhasil',
      `IP: ${req.ip || '127.0.0.1'}`
    );

    if (user && String(user.account_status) === 'aktif') {
      const nowIso = new Date().toISOString();
      // Single active token policy: invalidate all prior unconsumed reset tokens for this user
      db.prepare('UPDATE password_resets SET used_at = ? WHERE user_id = ? AND used_at IS NULL').run(nowIso, user.id);

      const rawToken = crypto.randomBytes(24).toString('hex');
      const tokenHash = sha256(rawToken);
      const expiresAt = new Date(Date.now() + 30 * 60 * 1000).toISOString();
      db.prepare(
        'INSERT INTO password_resets (id, user_id, token_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?)'
      ).run(crypto.randomUUID(), user.id, tokenHash, expiresAt, nowIso);

      const appUrl = (process.env.APP_URL || 'https://satu.dutapelajarberbudaya.web.id').replace(/\/$/, '');
      const resetLink = `${appUrl}/reset-password?token=${rawToken}`;
      const provName = user.province_code ? PROVINCE_BY_CODE.get(user.province_code)?.name ?? 'Nasional' : 'Nasional';
      const expLabel = new Intl.DateTimeFormat('id-ID', {
        dateStyle: 'medium',
        timeStyle: 'short',
        timeZone: 'Asia/Jakarta',
      }).format(new Date(expiresAt));

      await sendTransactionalEmail(db, {
        templateCode: 'reset_password',
        toEmail: email,
        toName: user.full_name,
        userId: user.id,
        role: ROLE_LABELS[user.role as RoleCode] ?? user.role,
        provinsi: provName,
        tenggat: `${expLabel} (berlaku 30 menit)`,
        tautan: resetLink,
        fallbackSubject: `[SATU DPBI] Permintaan Reset Kata Sandi — ${user.full_name}`,
        fallbackBody: `Yth. ${user.full_name},\n\nGunakan tautan berikut untuk mengatur ulang kata sandi Anda (berlaku 30 menit hingga ${expLabel}): ${resetLink}`,
        actorId: user.id,
        actorName: user.full_name,
      });

      res.json({
        ok: true,
        message: 'Jika email terdaftar dan aktif, instruksi serta tautan reset kata sandi telah diproses (berlaku 30 menit).',
        expiresInMinutes: 30,
        resendCooldownSec: 45,
        ...(IS_DEMO_MODE ? { demoResetToken: rawToken } : {}),
      });
      return;
    }
    res.json({
      ok: true,
      message: 'Jika email terdaftar dan aktif, instruksi serta tautan reset kata sandi telah diproses (berlaku 30 menit).',
      expiresInMinutes: 30,
      resendCooldownSec: 45,
    });
  };

  app.post('/api/auth/request-reset', handleForgotPasswordRequest);
  app.post('/api/auth/forgot-password', handleForgotPasswordRequest);

  app.get('/api/auth/reset-password/validate', (req, res: Response) => {
    const token = String(req.query.token ?? '').trim();
    if (!token) {
      res.status(400).json({ valid: false, reason: 'invalid', error: 'Token reset kata sandi wajib disertakan.' });
      return;
    }
    const db = getDb();
    const row = db
      .prepare('SELECT id, expires_at, used_at FROM password_resets WHERE token_hash = ?')
      .get(sha256(token)) as { id: string; expires_at: string; used_at: string | null } | undefined;
    if (!row) {
      res.status(400).json({ valid: false, reason: 'invalid', error: 'Token reset kata sandi tidak valid atau tidak ditemukan.' });
      return;
    }
    if (row.used_at) {
      res.status(410).json({ valid: false, reason: 'used', error: 'Token reset kata sandi ini sudah digunakan atau telah digantikan oleh permintaan baru.' });
      return;
    }
    if (Date.parse(String(row.expires_at)) < Date.now()) {
      res.status(410).json({ valid: false, reason: 'expired', error: 'Token reset kata sandi sudah kedaluwarsa (melebihi 30 menit). Silakan minta ulang tautan reset.' });
      return;
    }
    res.json({ valid: true, expiresAt: String(row.expires_at) });
  });

  const handleCompletePasswordReset = async (req: AuthenticatedRequest, res: Response) => {
    const throttle = checkGenericThrottle(`reset-complete:${req.ip || 'local'}`, 8, 15 * 60_000);
    if (!throttle.allowed) {
      res.status(429).json({ error: `Terlalu banyak percobaan reset. Tunggu ${throttle.retryAfterSec} detik.`, code: 429 });
      return;
    }
    const token = String(req.body?.token ?? '').trim();
    const newPassword = String(req.body?.newPassword ?? '');
    const confirmPassword = req.body?.confirmPassword;
    if (!token) {
      res.status(422).json({ error: 'Token reset kata sandi tidak boleh kosong.' });
      return;
    }
    if (!newPassword || newPassword.trim().length < 8) {
      res.status(422).json({ error: 'Kata sandi baru minimal 8 karakter dan tidak boleh hanya berisi spasi.' });
      return;
    }
    if (confirmPassword !== undefined && String(confirmPassword) !== newPassword) {
      res.status(422).json({ error: 'Konfirmasi kata sandi tidak cocok dengan kata sandi baru.' });
      return;
    }
    const db = getDb();
    const row = db
      .prepare('SELECT * FROM password_resets WHERE token_hash = ? AND used_at IS NULL')
      .get(sha256(token)) as Record<string, unknown> | undefined;
    if (!row || Date.parse(String(row.expires_at)) < Date.now()) {
      res.status(400).json({ error: 'Token reset kata sandi tidak valid, sudah digunakan, atau telah kedaluwarsa.' });
      return;
    }
    const userId = String(row.user_id);
    const now = new Date().toISOString();
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(newPassword), userId);
    db.prepare('UPDATE password_resets SET used_at = ? WHERE id = ?').run(now, String(row.id));
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
    db.prepare('UPDATE trusted_devices SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL').run(now, userId);

    const userRow = db
      .prepare('SELECT id, email, full_name, role, province_code FROM users WHERE id = ?')
      .get(userId) as { id: string; email: string; full_name: string; role: string; province_code: string | null } | undefined;

    writeAuditLog(
      db,
      {
        id: userId,
        fullName: userRow?.full_name || userId,
        role: userRow?.role || 'user',
      },
      'PASSWORD_RESET_COMPLETE',
      'user',
      userId,
      'berhasil',
      'Kata sandi direset & seluruh sesi/perangkat tepercaya lama dicabut'
    );

    if (userRow) {
      try {
        const provName = userRow.province_code ? PROVINCE_BY_CODE.get(userRow.province_code)?.name ?? 'Nasional' : 'Nasional';
        await sendTransactionalEmail(db, {
          templateCode: 'peringatan_keamanan_login',
          toEmail: userRow.email,
          toName: userRow.full_name,
          userId,
          role: ROLE_LABELS[userRow.role as RoleCode] ?? userRow.role,
          provinsi: provName,
          tenggat: new Intl.DateTimeFormat('id-ID', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Jakarta' }).format(new Date()),
          fallbackSubject: `[SATU DPBI] Kata Sandi Berhasil Diatur Ulang`,
          fallbackBody: `Yth. ${userRow.full_name},\n\nKata sandi akun SATU DPBI Anda baru saja diperbarui dan semua sesi aktif lama telah dicabut demi keamanan.`,
          actorId: userId,
          actorName: userRow.full_name,
        });
      } catch {
        // Non-blocking confirmation email
      }
    }

    res.json({ ok: true, message: 'Kata sandi berhasil diperbarui. Silakan masuk dengan kata sandi baru Anda.' });
  };

  app.post('/api/auth/complete-reset', handleCompletePasswordReset);
  app.post('/api/auth/reset-password', handleCompletePasswordReset);

  app.get('/api/invitations/verify-token/:token', (req, res: Response) => {
    const token = String(req.params.token || '').trim();
    if (!token) {
      res.status(400).json({ error: 'Token undangan tidak valid.' });
      return;
    }
    const db = getDb();
    const inv = db
      .prepare('SELECT * FROM invitations WHERE token_hash = ?')
      .get(sha256(token)) as Record<string, unknown> | undefined;
    if (!inv || ['dibatalkan', 'ditolak', 'aktif', 'selesai'].includes(String(inv.status)) || inv.used_at) {
      res.status(404).json({ error: 'Undangan tidak valid, sudah digunakan, atau telah dibatalkan.' });
      return;
    }
    if (Date.parse(String(inv.expires_at)) < Date.now()) {
      db.prepare("UPDATE invitations SET status = 'kedaluwarsa' WHERE id = ? AND status IN ('undangan_terkirim', 'aktivasi_dibuka')").run(String(inv.id));
      res.status(410).json({ error: 'Tautan undangan telah kedaluwarsa. Minta pengelola mengirim ulang undangan.' });
      return;
    }
    if (String(inv.status) === 'undangan_terkirim') {
      db.prepare("UPDATE invitations SET status = 'aktivasi_dibuka', opened_at = ? WHERE id = ?").run(
        new Date().toISOString(),
        String(inv.id)
      );
    }
    const email = String(inv.email);
    const [uPart, dPart] = email.split('@');
    const maskedEmail = uPart ? `${uPart.slice(0, 2)}***@${dPart || ''}` : '***';
    res.json({
      valid: true,
      fullName: String(inv.full_name),
      emailMasked: maskedEmail,
      role: String(inv.role),
      roleLabel: ROLE_LABELS[inv.role as RoleCode] ?? String(inv.role),
      provinceCode: inv.province_code ? String(inv.province_code) : null,
      provinceName: inv.province_code ? PROVINCE_BY_CODE.get(String(inv.province_code))?.name ?? String(inv.province_code) : 'Nasional',
      batchId: String(inv.batch_id || 'batch-3'),
      expiresAt: String(inv.expires_at),
    });
  });

  app.post('/api/auth/accept-invitation', (req, res: Response) => {
    const throttle = checkGenericThrottle(`invite-accept:${req.ip || 'local'}`, 10, 15 * 60_000);
    if (!throttle.allowed) {
      res.status(429).json({ error: `Terlalu banyak percobaan aktivasi. Tunggu ${throttle.retryAfterSec} detik.`, code: 429 });
      return;
    }
    const { token, password } = req.body ?? {};
    if (!token || !password || String(password).length < 8) {
      res.status(422).json({ error: 'Token undangan dan kata sandi minimal 8 karakter wajib diisi.' });
      return;
    }
    const db = getDb();
    const inv = db
      .prepare("SELECT * FROM invitations WHERE token_hash = ? AND used_at IS NULL AND status NOT IN ('aktif', 'selesai', 'dibatalkan', 'ditolak')")
      .get(sha256(String(token))) as Record<string, unknown> | undefined;
    if (!inv || Date.parse(String(inv.expires_at)) < Date.now()) {
      res.status(400).json({ error: 'Undangan tidak valid, sudah dibatalkan, atau telah kedaluwarsa.' });
      return;
    }
    const cleanEmail = String(inv.email).trim().toLowerCase();
    const dupUser = db.prepare('SELECT id FROM users WHERE LOWER(email) = ?').get(cleanEmail);
    if (dupUser) {
      res.status(409).json({ error: 'Akun login untuk email ini sudah aktif sebelumnya.' });
      return;
    }

    const now = new Date().toISOString();
    const userId = crypto.randomUUID();
    const linkedPersonnelId = inv.personnel_id ? String(inv.personnel_id) : null;
    let finalPersId = linkedPersonnelId;

    db.exec('BEGIN IMMEDIATE;');
    try {
      if (linkedPersonnelId) {
        const existingPers = db.prepare('SELECT id FROM personnel WHERE id = ?').get(linkedPersonnelId) as { id: string } | undefined;
        if (existingPers) {
          db.prepare('UPDATE personnel SET user_id = ?, updated_at = ? WHERE id = ?').run(userId, now, linkedPersonnelId);
        } else {
          finalPersId = null;
        }
      } else {
        const byEmailPers = db.prepare('SELECT id FROM personnel WHERE LOWER(email) = ? LIMIT 1').get(cleanEmail) as { id: string } | undefined;
        if (byEmailPers) {
          finalPersId = byEmailPers.id;
          db.prepare('UPDATE personnel SET user_id = ?, updated_at = ? WHERE id = ?').run(userId, now, finalPersId);
        } else {
          finalPersId = crypto.randomUUID();
          const refNo = nextReferenceNumber(db, 'PERS');
          const memberNo = assignPersonnelMemberCode(db, String(inv.role || 'duta'), refNo);
          db.prepare(
            `INSERT INTO personnel (id, member_number, reference_number, user_id, full_name, email, province_code, batch_id, position_title, bidang, role_code, personnel_status, verification_status, docs_checklist_json, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'Kebudayaan', ?, 'aktif', 'belum_lengkap', '{}', ?, ?)`
          ).run(
            finalPersId,
            memberNo,
            refNo,
            userId,
            String(inv.full_name),
            cleanEmail,
            String(inv.province_code || '31'),
            String(inv.batch_id || 'batch-3'),
            ROLE_LABELS[inv.role as RoleCode] ?? 'Duta Pelajar Berbudaya',
            String(inv.role),
            now,
            now
          );
        }
      }

      db.prepare(
        `INSERT INTO users (id, email, password_hash, full_name, role, province_code, batch_id, personnel_id, account_status, is_demo, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'aktif', ?, ?)`
      ).run(userId, cleanEmail, hashPassword(String(password)), String(inv.full_name), String(inv.role), String(inv.province_code || '31'), String(inv.batch_id || 'batch-3'), finalPersId, IS_DEMO_MODE ? 1 : 0, now);

      db.prepare("UPDATE invitations SET used_at = ?, status = 'selesai' WHERE id = ?").run(now, String(inv.id));
      if (finalPersId) {
        const hasBatchHist = db.prepare('SELECT 1 FROM personnel_batch_history WHERE personnel_id = ? LIMIT 1').get(finalPersId);
        if (!hasBatchHist) {
          db.prepare(
            `INSERT INTO personnel_batch_history (id, personnel_id, from_batch_id, to_batch_id, role_in_batch, action, reason, actor_name, started_at, created_at)
             VALUES (?, ?, NULL, ?, ?, 'PENEMPATAN_AWAL', 'Aktivasi akun melalui undangan resmi', ?, ?, ?)`
          ).run(
            crypto.randomUUID(),
            finalPersId,
            String(inv.batch_id || 'batch-3'),
            String(inv.role || 'duta'),
            String(inv.full_name),
            now,
            now
          );
        }
      }
      db.exec('COMMIT;');
    } catch {
      db.exec('ROLLBACK;');
      res.status(500).json({ error: 'Gagal mengaktifkan akun undangan.' });
      return;
    }
    dispatchAutomationEvent(db, 'account.activated', userId, {
      userId,
      personnelId: finalPersId,
      fullName: String(inv.full_name),
      email: cleanEmail,
      role: String(inv.role),
      provinceCode: inv.province_code ? String(inv.province_code) : null,
      batchId: String(inv.batch_id || 'batch-3'),
    }, `acct-act:${userId}`);
    writeAuditLog(db, { id: userId, fullName: String(inv.full_name), role: String(inv.role) }, 'ACCEPT_INVITATION', 'user', userId, 'berhasil', `Personnel linked: ${finalPersId || 'none'}`);
    res.json({ ok: true, message: 'Akun berhasil diaktifkan. Silakan masuk menggunakan email dan password Anda.' });
  });

  // ==================== SECURE FILE UPLOAD & AUTHENTICATED DOWNLOAD ====================
  app.post('/api/files/upload', requireAuth, upload.single('file'), (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    const throttle = checkGenericThrottle(`file-upload:${user.id}`, 30, 60_000);
    if (!throttle.allowed) {
      res.status(429).json({ error: `Batas unggah sementara tercapai. Tunggu ${throttle.retryAfterSec} detik.`, code: 429 });
      return;
    }
    const file = req.file;
    if (!file) {
      res.status(422).json({ error: 'Tidak ada berkas yang diunggah.' });
      return;
    }
    const moduleName = String(req.body?.module || 'umum');
    const allowVideo = moduleName === 'support_ticket' || moduleName === 'insiden_perlindungan';
    const allowRichDocumentMedia = moduleName === 'dokumen' || moduleName === 'dokumen_resmi';
    const allowOfficeDocs = moduleName === 'support_ticket';
    const check = inspectFileMagicBytes(file.buffer, file.mimetype, file.originalname, {
      allowVideo,
      allowRichDocumentMedia,
      allowOfficeDocs,
    });
    if (!check.valid) {
      res.status(422).json({ error: check.reason || 'Berkas gagal validasi keamanan.' });
      return;
    }
    const maxNonVideoMb = allowRichDocumentMedia ? 15 : 10;
    if (!check.detectedMime.startsWith('video/') && file.size > maxNonVideoMb * 1024 * 1024) {
      res.status(422).json({ error: `Ukuran berkas dokumen atau gambar maksimal ${maxNonVideoMb} MB.` });
      return;
    }
    const db = getDb();
    const checksum = sha256(file.buffer);
    const now = new Date().toISOString();
    const existing = db
      .prepare('SELECT id, original_name, mime_type, size_bytes FROM stored_files WHERE checksum_sha256 = ?')
      .get(checksum) as Record<string, unknown> | undefined;

    if (existing) {
      const existingFileId = String(existing.id);
      db.prepare(
        `INSERT OR IGNORE INTO file_access_grants (id, file_id, user_id, province_code, module, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      ).run(crypto.randomUUID(), existingFileId, user.id, user.provinceCode, moduleName, now);
      res.json({
        fileId: existingFileId,
        fileName: file.originalname,
        mimeType: String(existing.mime_type),
        sizeBytes: Number(existing.size_bytes),
        deduplicated: true,
      });
      return;
    }

    const fileId = crypto.randomUUID();
    const ext = path.extname(file.originalname).toLowerCase().replace(/[^a-z0-9.]/g, '') || '.bin';
    const storedName = `${fileId}${ext}`;
    fs.writeFileSync(path.join(PRIVATE_STORAGE_DIR, storedName), file.buffer);

    db.prepare(
      `INSERT INTO stored_files (id, original_name, stored_name, mime_type, size_bytes, checksum_sha256, module, uploaded_by, is_archived, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`
    ).run(
      fileId,
      file.originalname,
      storedName,
      check.detectedMime,
      file.size,
      checksum,
      moduleName,
      user.id,
      now
    );

    db.prepare(
      `INSERT OR IGNORE INTO file_access_grants (id, file_id, user_id, province_code, module, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(crypto.randomUUID(), fileId, user.id, user.provinceCode, moduleName, now);

    writeAuditLog(db, user, 'UPLOAD_FILE', 'file', fileId, 'berhasil', `${file.originalname} (${check.detectedMime})`);
    res.status(201).json({
      fileId,
      fileName: file.originalname,
      mimeType: check.detectedMime,
      sizeBytes: file.size,
      deduplicated: false,
    });
  });

  const serveStoredFile = (req: AuthenticatedRequest, res: Response, forceDownload: boolean) => {
    const db = getDb();
    const user = req.authUser!;
    const fileId = String(req.params.id).replace(/[^a-zA-Z0-9-]/g, '');
    const acl = canAccessStoredFile(db, user, fileId);
    if (!acl.exists || !acl.file) {
      res.status(404).json({ error: 'Berkas tidak ditemukan.', code: 404 });
      return;
    }
    if (!acl.allowed) {
      writeAuditLog(db, user, 'ACCESS_DENIED_IDOR', 'file', fileId, 'ditolak', 'Percobaan akses berkas lintas objek/wilayah.');
      res.status(403).json({ error: 'Akses ditolak: Anda tidak berwenang melihat atau mengunduh berkas ini.', code: 403 });
      return;
    }
    const row = acl.file;
    const resolvedBase = path.resolve(PRIVATE_STORAGE_DIR);
    const safeStored = path.basename(String(row.stored_name));
    const fullPath = path.resolve(resolvedBase, safeStored);
    if (!fullPath.startsWith(resolvedBase + path.sep) || !fs.existsSync(fullPath)) {
      res.status(404).json({ error: 'Berkas fisik tidak ditemukan di penyimpanan privat.' });
      return;
    }
    writeAuditLog(db, user, forceDownload ? 'DOWNLOAD_FILE' : 'PREVIEW_FILE', 'file', fileId, 'berhasil', String(row.original_name));
    const mimeStr = String(row.mime_type || 'application/octet-stream').toLowerCase();
    const origNameLower = String(row.original_name || '').toLowerCase();
    const isUnsafeInline =
      mimeStr === 'application/vnd.android.package-archive' ||
      mimeStr === 'application/zip' ||
      mimeStr === 'application/x-zip-compressed' ||
      mimeStr === 'application/octet-stream' ||
      mimeStr === 'application/x-msdownload' ||
      mimeStr === 'text/html' ||
      origNameLower.endsWith('.apk') ||
      origNameLower.endsWith('.zip') ||
      origNameLower.endsWith('.exe') ||
      origNameLower.endsWith('.html') ||
      origNameLower.endsWith('.htm');
    const mustAttach = forceDownload || isUnsafeInline;
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Type', String(row.mime_type));
    res.setHeader(
      'Content-Disposition',
      `${mustAttach ? 'attachment' : 'inline'}; filename="${encodeURIComponent(String(row.original_name))}"`
    );
    res.sendFile(fullPath);
  };

  app.get('/api/files/:id/preview', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    serveStoredFile(req, res, false);
  });

  app.get('/api/files/:id/download', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    serveStoredFile(req, res, true);
  });

  app.get('/api/files/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    serveStoredFile(req, res, req.query.download === '1');
  });

  // ==================== DASHBOARD & GLOBAL SEARCH ====================
  app.get('/api/dashboard', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const isNational = ['super_admin', 'wakil_super_admin', 'penanggung_jawab', 'pengurus_nasional', 'sekretariat_nasional'].includes(user.role);
    const isKorwil = user.role === 'koordinator_wilayah';
    const rawDays = Number(req.query.days || 30);
    const daysWindow: 7 | 30 | 90 = rawDays === 7 || rawDays === 90 ? rawDays : 30;

    let persSql = 'SELECT COUNT(*) AS c FROM personnel WHERE 1=1';
    let dutaSql = "SELECT COUNT(*) AS c FROM personnel WHERE role_code = 'duta' AND personnel_status = 'aktif'";
    const persParams: string[] = [];
    if (user.role === 'duta' || user.role === 'alumni') {
      persSql += ' AND id = ?';
      dutaSql += ' AND id = ?';
      persParams.push(user.personnelId || '__none__');
    } else if (isKorwil && user.provinceCode) {
      persSql += ' AND province_code = ?';
      dutaSql += ' AND province_code = ?';
      persParams.push(user.provinceCode);
    }

    const totalPersonnel = (db.prepare(persSql).get(...persParams) as { c: number }).c;
    const activeDuta = (db.prepare(dutaSql).get(...persParams) as { c: number }).c;
    const activeProvinces = (db.prepare("SELECT COUNT(*) AS c FROM provinces WHERE status = 'aktif'").get() as { c: number }).c;

    let pendingProposals = 0;
    if (user.role === 'duta') {
      const pRow = db
        .prepare("SELECT COUNT(*) AS c FROM proposals WHERE applicant_personnel_id = ? AND status IN ('diajukan', 'menunggu_persetujuan_nasional', 'perlu_revisi')")
        .get(user.personnelId || '__none__') as { c: number };
      pendingProposals = pRow.c;
    } else if (user.role !== 'alumni') {
      let propSql = 'SELECT COUNT(*) AS c FROM proposals WHERE 1=1';
      const propParams: string[] = [];
      if (isKorwil && user.provinceCode) {
        propSql += " AND province_code = ? AND status IN ('diajukan', 'pemeriksaan_wilayah', 'menunggu_persetujuan_nasional', 'perlu_revisi')";
        propParams.push(user.provinceCode);
      } else {
        propSql += " AND status IN ('diajukan', 'pemeriksaan_administrasi', 'pemeriksaan_wilayah', 'menunggu_persetujuan_nasional', 'perlu_revisi')";
      }
      pendingProposals = (db.prepare(propSql).get(...propParams) as { c: number }).c;
    }

    let pendingLkl = 0;
    if (user.role === 'duta') {
      const lRow = db
        .prepare("SELECT COUNT(*) AS c FROM lkl_reports WHERE submitter_personnel_id = ? AND status IN ('diajukan', 'menunggu_pemeriksaan', 'perlu_revisi')")
        .get(user.personnelId || '__none__') as { c: number };
      pendingLkl = lRow.c;
    } else if (user.role !== 'alumni') {
      let lklSql = 'SELECT COUNT(*) AS c FROM lkl_reports WHERE 1=1';
      const lklParams: string[] = [];
      if (isKorwil && user.provinceCode) {
        lklSql += " AND province_code = ? AND status IN ('diajukan', 'menunggu_pemeriksaan', 'perlu_revisi')";
        lklParams.push(user.provinceCode);
      } else {
        lklSql += " AND status IN ('diajukan', 'menunggu_pemeriksaan', 'perlu_revisi')";
      }
      pendingLkl = (db.prepare(lklSql).get(...lklParams) as { c: number }).c;
    }

    let taskSql = "SELECT COUNT(*) AS c FROM tasks WHERE status NOT IN ('selesai', 'dibatalkan') AND deadline < ?";
    const taskParams: string[] = [new Date().toISOString().slice(0, 10)];
    if (user.role === 'duta') {
      taskSql += ' AND assignee_id = ?';
      taskParams.push(user.id);
    } else if (isKorwil && user.provinceCode) {
      taskSql += ' AND province_code = ?';
      taskParams.push(user.provinceCode);
    }
    const overdueTasks = (db.prepare(taskSql).get(...taskParams) as { c: number }).c;

    const unreadNotifications = (
      db.prepare('SELECT COUNT(*) AS c FROM notifications WHERE user_id = ? AND is_read = 0').get(user.id) as { c: number }
    ).c;

    const isPersonalOnly = user.role === 'duta' || user.role === 'alumni';
    const totalStorageBytes = isPersonalOnly
      ? 0
      : (db.prepare('SELECT COALESCE(SUM(size_bytes), 0) AS s FROM stored_files').get() as { s: number }).s;

    // Attention Center (strictly non-sensitive summaries)
    const attentionItems: { id: string; level: 'kritis' | 'perhatian' | 'info'; title: string; detail: string; path: string }[] = [];

    if (isNational || isKorwil) {
      if (pendingProposals > 0) {
        attentionItems.push({
          id: 'att-prop',
          level: 'perhatian',
          title: `${pendingProposals} Proposal Menunggu Tindak Lanjut`,
          detail: 'Terdapat pengajuan proposal kegiatan yang memerlukan peninjauan atau revisi.',
          path: '/proposal',
        });
      }
      if (pendingLkl > 0) {
        attentionItems.push({
          id: 'att-lkl',
          level: 'perhatian',
          title: `${pendingLkl} LKL Menunggu Pemeriksaan`,
          detail: 'Laporan Kegiatan Lapangan perlu diverifikasi oleh Koordinator Wilayah.',
          path: '/laporan-kegiatan',
        });
      }
    }

    if (user.role === 'super_admin' || user.role === 'sekretariat_nasional') {
      const pendingAccReq = (db.prepare("SELECT COUNT(*) AS c FROM account_requests WHERE status = 'menunggu'").get() as { c: number }).c;
      if (pendingAccReq > 0) {
        attentionItems.push({
          id: 'att-acc',
          level: 'info',
          title: `${pendingAccReq} Permintaan Akun Duta Baru`,
          detail: 'Diajukan oleh Koordinator Wilayah untuk verifikasi Sekretariat/Admin.',
          path: '/personalia',
        });
      }
      const coachingProv = (db.prepare("SELECT COUNT(*) AS c FROM provinces WHERE status = 'dalam_pembinaan'").get() as { c: number }).c;
      if (coachingProv > 0) {
        attentionItems.push({
          id: 'att-prov',
          level: 'perhatian',
          title: `${coachingProv} Provinsi dalam Status Pembinaan`,
          detail: 'Perlu pendampingan koordinasi wilayah dan penetapan koordinator aktif.',
          path: '/wilayah',
        });
      }
    }

    if (overdueTasks > 0) {
      attentionItems.push({
        id: 'att-task',
        level: 'kritis',
        title: `${overdueTasks} Tugas Melewati Tenggat`,
        detail: 'Segera selesaikan atau eskalasikan tugas operasional terkait.',
        path: '/tugas',
      });
    }

    if (user.role === 'penanggung_jawab' || user.role === 'super_admin' || user.role === 'wakil_super_admin') {
      const newAduan = (db.prepare("SELECT COUNT(*) AS c FROM whistleblowing_reports WHERE status IN ('baru', 'ditinjau')").get() as { c: number }).c;
      if (newAduan > 0) {
        attentionItems.push({
          id: 'att-adu',
          level: 'kritis',
          title: `${newAduan} Laporan Pengaduan Membutuhkan Tindak Lanjut Berwenang`,
          detail: 'Akses terbatas hanya untuk Penanggung Jawab dan pihak berwenang.',
          path: '/perlindungan',
        });
      }
    }

    if (user.role === 'alumni' && user.alumniAccessExpiresAt) {
      const win = calculateAlumniWindow(
        new Date(Date.parse(user.alumniAccessExpiresAt) - 30 * 24 * 60 * 60 * 1000).toISOString()
      );
      attentionItems.push({
        id: 'att-alumni',
        level: win.daysRemaining <= 7 ? 'kritis' : 'info',
        title: `Masa Akses Arsip Alumni Tersisa ${win.daysRemaining} Hari`,
        detail: 'Unduh sertifikat dan ekspor riwayat kegiatan pribadi sebelum masa akses 30 hari berakhir.',
        path: '/arsip',
      });
    }

    // Real DB queries for Recharts (strictly scoped — Duta & Alumni never receive cross-province rankings)
    const personnelPerBatch = isPersonalOnly
      ? []
      : (
          db
            .prepare(
              `SELECT b.name AS batchName, COUNT(p.id) AS total
               FROM batches b
               LEFT JOIN personnel p ON p.batch_id = b.id
               GROUP BY b.id
               ORDER BY b.batch_number ASC`
            )
            .all() as { batchName: string; total: number }[]
        ).map((r) => ({ name: r.batchName.split('—')[0].trim(), jumlah: r.total }));

    const provinceStatusChart = isPersonalOnly
      ? []
      : (
          db.prepare(`SELECT status, COUNT(*) AS total FROM provinces GROUP BY status`).all() as { status: string; total: number }[]
        ).map((r) => ({ status: r.status.replace(/_/g, ' '), total: r.total }));

    const topProvinceActivities = isPersonalOnly
      ? []
      : isKorwil && user.provinceCode
      ? (db
          .prepare(
            `SELECT pr.name AS provinceName,
                    (SELECT COUNT(*) FROM proposals p WHERE p.province_code = pr.code) AS proposalCount,
                    (SELECT COUNT(*) FROM lkl_reports l WHERE l.province_code = pr.code) AS lklCount
             FROM provinces pr
             WHERE pr.code = ?
             LIMIT 1`
          )
          .all(user.provinceCode) as { provinceName: string; proposalCount: number; lklCount: number }[])
      : (db
          .prepare(
            `SELECT pr.name AS provinceName,
                    (SELECT COUNT(*) FROM proposals p WHERE p.province_code = pr.code) AS proposalCount,
                    (SELECT COUNT(*) FROM lkl_reports l WHERE l.province_code = pr.code) AS lklCount
             FROM provinces pr
             WHERE pr.status IN ('aktif', 'dalam_pengembangan')
             ORDER BY (proposalCount + lklCount) DESC, pr.name ASC
             LIMIT 8`
          )
          .all() as { provinceName: string; proposalCount: number; lklCount: number }[]);

    const timelineWhere = isPersonalOnly
      ? 'WHERE actor_name = ? OR province_code IS NULL'
      : isKorwil && user.provinceCode
      ? 'WHERE province_code IS NULL OR province_code = ?'
      : '';
    const timelineParams = isPersonalOnly
      ? [user.fullName]
      : isKorwil && user.provinceCode
      ? [user.provinceCode]
      : [];
    const timelineSql = `SELECT id, category, title, description, province_code, actor_name, related_path, created_at
       FROM activity_timeline
       ${timelineWhere}
       ORDER BY created_at DESC
       LIMIT 8`;
    const recentActivities = (
      db
        .prepare(timelineSql)
        .all(...timelineParams) as Record<string, unknown>[]
    ).map((a) => ({
      id: String(a.id),
      category: String(a.category),
      title: String(a.title),
      description: String(a.description),
      provinceName: a.province_code ? PROVINCE_BY_CODE.get(String(a.province_code))?.name ?? null : null,
      actorName: String(a.actor_name),
      relatedPath: String(a.related_path),
      createdAt: String(a.created_at),
    }));

    const upcomingEvents = (
      db
        .prepare('SELECT id, title, category, start_at, location FROM calendar_events ORDER BY start_at ASC LIMIT 5')
        .all() as Record<string, unknown>[]
    ).map((e) => ({
      id: String(e.id),
      title: String(e.title),
      category: String(e.category),
      startAt: String(e.start_at),
      location: String(e.location),
    }));

    const activeBidang = user.role === 'pengurus_nasional' ? resolveBidangDefinition(user.bidang) : null;
    const bidangStats = activeBidang
      ? (() => {
          const allProps = db
            .prepare("SELECT id, bidang, category, status FROM proposals WHERE status IN ('diajukan', 'pemeriksaan_administrasi', 'pemeriksaan_wilayah', 'menunggu_persetujuan_nasional', 'perlu_revisi')")
            .all() as { id: string; bidang: string; category: string; status: string }[];
          const scopedProps = allProps.filter((p) => isRecordRelevantToBidang(user.bidang, p.bidang, p.category));
          return {
            code: activeBidang.code,
            label: activeBidang.label,
            description: activeBidang.description,
            primaryModules: activeBidang.primaryModules,
            scopedPendingProposals: scopedProps.length,
          };
        })()
      : null;

    const analytics = computeDashboardAnalytics(db, user, daysWindow);

    // Non-PII rule-based early monitoring signals (requires human verification)
    const earlySignals: { id: string; level: 'kritis' | 'perhatian' | 'info'; ruleLabel: string; count: number; detail: string; path: string }[] = [];
    const nowIso = new Date().toISOString();
    const staleDraftCutoff = new Date(Date.now() - 14 * 86400 * 1000).toISOString();
    if (analytics.overdueSlaCount > 0) {
      earlySignals.push({
        id: 'sig-sla-overdue',
        level: 'kritis',
        ruleLabel: 'Pengajuan Melewati Batas SLA',
        count: analytics.overdueSlaCount,
        detail: `${analytics.overdueSlaCount} pengajuan melewati batas SLA peninjauan (72 jam). Perlu pemeriksaan pengurus.`,
        path: '/persetujuan',
      });
    }
    const staleDraftProps = (
      db
        .prepare("SELECT COUNT(*) AS c FROM proposals WHERE soft_deleted_at IS NULL AND status = 'draft' AND updated_at < ?")
        .get(staleDraftCutoff) as { c: number }
    ).c;
    if (staleDraftProps > 0) {
      earlySignals.push({
        id: 'sig-stale-draft',
        level: 'perhatian',
        ruleLabel: 'Draft Proposal Tidak Aktif > 14 Hari',
        count: staleDraftProps,
        detail: `${staleDraftProps} draft proposal belum dikirimkan melebihi 14 hari sejak pembaruan terakhir.`,
        path: '/proposal',
      });
    }
    if (overdueTasks > 0) {
      earlySignals.push({
        id: 'sig-overdue-tasks',
        level: 'perhatian',
        ruleLabel: 'Tugas Melewati Tenggat Waktu',
        count: overdueTasks,
        detail: `${overdueTasks} tugas operasional tercatat melewati tanggal tenggat (${nowIso.slice(0, 10)}).`,
        path: '/tugas',
      });
    }
    if (['super_admin', 'wakil_super_admin', 'penanggung_jawab', 'sekretariat_nasional'].includes(user.role)) {
      const urgentTickets = (
        db
          .prepare("SELECT COUNT(*) AS c FROM support_tickets WHERE priority IN ('tinggi', 'kritis') AND status NOT IN ('selesai', 'ditutup', 'ditolak')")
          .get() as { c: number }
      ).c;
      if (urgentTickets > 0) {
        earlySignals.push({
          id: 'sig-urgent-tickets',
          level: 'kritis',
          ruleLabel: 'Tiket Kendala Prioritas Tinggi/Kritis Terbuka',
          count: urgentTickets,
          detail: `${urgentTickets} tiket kendala prioritas tinggi/kritis menunggu tindak lanjut di Pusat Kendala.`,
          path: '/kendala',
        });
      }
      const pendingPartnerAccs = (
        db
          .prepare("SELECT COUNT(*) AS c FROM partner_accounts WHERE status IN ('menunggu_verifikasi', 'sedang_ditinjau')")
          .get() as { c: number }
      ).c;
      if (pendingPartnerAccs > 0) {
        attentionItems.push({
          id: 'att-partner-acc',
          level: 'perhatian',
          title: `${pendingPartnerAccs} Pendaftaran Akun Mitra Menunggu Verifikasi`,
          detail: 'Organisasi mitra baru memerlukan peninjauan legalitas dan identitas PIC.',
          path: '/mitra-kelola',
        });
      }
    }

    const openTicketsCount = isPersonalOnly
      ? (db.prepare("SELECT COUNT(*) AS c FROM support_tickets WHERE user_id = ? AND status NOT IN ('selesai', 'ditutup', 'ditolak')").get(user.id) as { c: number }).c
      : (db.prepare("SELECT COUNT(*) AS c FROM support_tickets WHERE status NOT IN ('selesai', 'ditutup', 'ditolak')").get() as { c: number }).c;
    const recentPublicationsCount = (
      db.prepare("SELECT COUNT(*) AS c FROM blog_posts WHERE status IN ('diterbitkan', 'dikoreksi')").get() as { c: number }
    ).c;
    const recentDocsCount = (
      db.prepare("SELECT COUNT(*) AS c FROM documents WHERE soft_deleted_at IS NULL AND status = 'berlaku'").get() as { c: number }
    ).c;
    const activeProgramsCount = (
      db.prepare("SELECT COUNT(*) AS c FROM flagship_programs WHERE status IN ('aktif', 'dibuka')").get() as { c: number }
    ).c;
    const upcomingAgendaCount = (
      db.prepare('SELECT COUNT(*) AS c FROM calendar_events WHERE start_at >= ?').get(nowIso.slice(0, 10)) as { c: number }
    ).c;
    const partnerProposalsPending = isPersonalOnly
      ? 0
      : (db.prepare("SELECT COUNT(*) AS c FROM partner_proposals WHERE status IN ('diajukan', 'verifikasi', 'ditinjau')").get() as { c: number }).c;
    const myActiveTasksCount = (
      db
        .prepare("SELECT COUNT(*) AS c FROM tasks WHERE soft_deleted_at IS NULL AND assignee_id = ? AND status NOT IN ('selesai', 'diarsipkan', 'dibatalkan')")
        .get(user.id) as { c: number }
    ).c;

    // Role-specific workspace summary cards
    const roleWorkspace: Record<string, unknown> = {
      mode: user.role,
    };
    if (isPersonalOnly) {
      const myPropTotal = (db.prepare('SELECT COUNT(*) AS c FROM proposals WHERE applicant_personnel_id = ? AND soft_deleted_at IS NULL').get(user.personnelId || '__none__') as { c: number }).c;
      const myLklTotal = (db.prepare('SELECT COUNT(*) AS c FROM lkl_reports WHERE submitter_personnel_id = ? AND soft_deleted_at IS NULL').get(user.personnelId || '__none__') as { c: number }).c;
      const myCertTotal = (db.prepare(
        `SELECT COUNT(*) AS c FROM official_documents
         WHERE document_kind IN ('sertifikat', 'piagam_penghargaan')
           AND deleted_at IS NULL
           AND status = 'diterbitkan'
           AND (
             owner_user_id = ?
             OR (? != '' AND recipient_personnel_id = ?)
             OR (recipient_personnel_id IS NULL AND LOWER(TRIM(recipient_name)) = LOWER(TRIM(?)))
           )`
      ).get(user.id, user.personnelId || '', user.personnelId || '', user.fullName) as { c: number }).c;
      roleWorkspace.personalStats = {
        myProposalsTotal: myPropTotal,
        myLklTotal,
        myCertificatesTotal: myCertTotal,
        myActiveTasksCount,
      };
    } else if (isKorwil && user.provinceCode) {
      const provProp = (db.prepare('SELECT COUNT(*) AS c FROM proposals WHERE province_code = ? AND soft_deleted_at IS NULL').get(user.provinceCode) as { c: number }).c;
      const provLkl = (db.prepare('SELECT COUNT(*) AS c FROM lkl_reports WHERE province_code = ? AND soft_deleted_at IS NULL').get(user.provinceCode) as { c: number }).c;
      const provReports = (db.prepare('SELECT COUNT(*) AS c FROM coordinator_reports WHERE province_code = ?').get(user.provinceCode) as { c: number }).c;
      roleWorkspace.korwilProvinceSummary = {
        provinceCode: user.provinceCode,
        provinceName: PROVINCE_BY_CODE.get(user.provinceCode)?.name || user.provinceCode,
        personnelCount: totalPersonnel,
        activeDutaCount: activeDuta,
        proposalCount: provProp,
        lklCount: provLkl,
        coordinatorReportsCount: provReports,
      };
    } else if (['super_admin', 'wakil_super_admin', 'penanggung_jawab'].includes(user.role)) {
      const openIncidents = (db.prepare("SELECT COUNT(*) AS c FROM incidents WHERE status NOT IN ('selesai', 'ditutup')").get() as { c: number }).c;
      const whistlePending = (db.prepare("SELECT COUNT(*) AS c FROM whistleblowing_reports WHERE status IN ('baru', 'ditinjau')").get() as { c: number }).c;
      const twoPersonPending = (db.prepare("SELECT COUNT(*) AS c FROM two_person_approvals WHERE status = 'menunggu'").get() as { c: number }).c;
      const openChatReports = (db.prepare("SELECT COUNT(*) AS c FROM chat_reports WHERE status = 'menunggu'").get() as { c: number }).c;
      roleWorkspace.governanceSnapshot = {
        openIncidents,
        whistlePending,
        twoPersonPending,
        openChatReports,
      };
    } else if (user.role === 'sekretariat_nasional') {
      const incomingCorr = (db.prepare("SELECT COUNT(*) AS c FROM correspondence WHERE soft_deleted_at IS NULL AND status IN ('diterima', 'diproses', 'disposisi')").get() as { c: number }).c;
      const pendingAccReq = (db.prepare("SELECT COUNT(*) AS c FROM account_requests WHERE status = 'menunggu'").get() as { c: number }).c;
      const pendingPartnerAcc = (db.prepare("SELECT COUNT(*) AS c FROM partner_accounts WHERE status IN ('menunggu_verifikasi', 'sedang_ditinjau')").get() as { c: number }).c;
      roleWorkspace.secretariatSnapshot = {
        incomingCorrespondence: incomingCorr,
        pendingAccountRequests: pendingAccReq,
        pendingPartnerAccounts: pendingPartnerAcc,
        pendingPartnerProposals: partnerProposalsPending,
      };
    }

    const recentDocuments = (
      db
        .prepare(
          `SELECT id, document_number, title, category, issued_date, status
           FROM documents
           WHERE soft_deleted_at IS NULL
             ${user.role === 'duta' || user.role === 'alumni' ? "AND classification IN ('publik', 'internal')" : ''}
           ORDER BY issued_date DESC, created_at DESC
           LIMIT 4`
        )
        .all() as Record<string, unknown>[]
    ).map((d) => ({
      id: String(d.id),
      documentNumber: String(d.document_number),
      title: String(d.title),
      category: String(d.category),
      issuedDate: String(d.issued_date),
      status: String(d.status),
    }));

    const recentPublications = (
      db
        .prepare(
          `SELECT id, COALESCE(content_type, 'berita') AS content_type, title, slug, category, published_at, views_count
           FROM blog_posts
           WHERE status IN ('diterbitkan', 'dikoreksi')
           ORDER BY COALESCE(published_at, updated_at) DESC
           LIMIT 4`
        )
        .all() as Record<string, unknown>[]
    ).map((p) => ({
      id: String(p.id),
      contentType: String(p.content_type || 'berita'),
      title: String(p.title),
      slug: String(p.slug),
      category: String(p.category || ''),
      publishedAt: p.published_at ? String(p.published_at) : null,
      viewsCount: Number(p.views_count || 0),
    }));

    res.json({
      summary: {
        totalPersonnel,
        activeDuta,
        activeProvinces,
        totalProvinces: 38,
        pendingProposals,
        pendingLkl,
        overdueTasks,
        unreadNotifications,
        totalStorageBytes,
        openTicketsCount,
        recentPublicationsCount,
        recentDocsCount,
        activeProgramsCount,
        upcomingAgendaCount,
        partnerProposalsPending,
        myActiveTasksCount,
      },
      roleWorkspace,
      analytics,
      earlySignals: isPersonalOnly ? earlySignals.filter((s) => s.id === 'sig-overdue-tasks') : earlySignals,
      bidangScope: bidangStats,
      attentionItems,
      charts: {
        personnelPerBatch,
        provinceStatusChart,
        topProvinceActivities,
      },
      recentActivities,
      upcomingEvents,
      recentDocuments,
      recentPublications,
    });
  });

  app.get('/api/search', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const q = String(req.query.q || '').trim().toLowerCase();
    if (!q) {
      res.json({ results: [] });
      return;
    }
    const db = getDb();
    const user = req.authUser!;
    const like = `%${q}%`;
    const results: { type: string; title: string; subtitle: string; path: string }[] = [];

    // Provinces
    const provs = db.prepare('SELECT code, name, status FROM provinces WHERE LOWER(name) LIKE ? LIMIT 5').all(like) as Record<string, unknown>[];
    for (const p of provs) {
      results.push({ type: 'Wilayah', title: String(p.name), subtitle: `Kode ${p.code} · Status ${String(p.status).replace(/_/g, ' ')}`, path: '/wilayah' });
    }

    // Personnel (RBAC isolated + parameterized; supports Duta, Staff, & Legacy memberNumber search)
    if (hasPermission(user.permissions, 'personalia', 'view')) {
      let sql = 'SELECT id, full_name, member_number, reference_number, role_code, province_code FROM personnel WHERE soft_deleted_at IS NULL AND (LOWER(full_name) LIKE ? OR LOWER(member_number) LIKE ? OR LOWER(reference_number) LIKE ? OR LOWER(email) LIKE ?)';
      const params: string[] = [like, like, like, like];
      if (user.role === 'duta' || user.role === 'alumni') {
        sql += ' AND id = ?';
        params.push(user.personnelId || '__none__');
      } else if (user.role === 'koordinator_wilayah' && user.provinceCode) {
        sql += ' AND province_code = ?';
        params.push(user.provinceCode);
      }
      sql += ' LIMIT 5';
      const pers = db.prepare(sql).all(...params) as Record<string, unknown>[];
      for (const p of pers) {
        results.push({ type: 'Personalia', title: String(p.full_name), subtitle: `${p.member_number} · ${PROVINCE_BY_CODE.get(String(p.province_code))?.name ?? ''}`, path: `/personalia/${String(p.id)}` });
      }
    }

    // Proposals (RBAC scoped)
    if (hasPermission(user.permissions, 'proposal', 'view')) {
      let pSql = 'SELECT id, reference_number, title, status FROM proposals WHERE soft_deleted_at IS NULL AND (LOWER(title) LIKE ? OR LOWER(reference_number) LIKE ?)';
      const pParams: string[] = [like, like];
      if (user.role === 'duta') {
        pSql += ' AND applicant_personnel_id = ?';
        pParams.push(user.personnelId || '__none__');
      } else if (user.role === 'koordinator_wilayah' && user.provinceCode) {
        pSql += ' AND province_code = ?';
        pParams.push(user.provinceCode);
      }
      pSql += ' LIMIT 5';
      const props = db.prepare(pSql).all(...pParams) as Record<string, unknown>[];
      for (const pr of props) {
        results.push({ type: 'Proposal', title: String(pr.title), subtitle: `${pr.reference_number} · ${String(pr.status).replace(/_/g, ' ')}`, path: `/proposal/${String(pr.id)}` });
      }
    }

    // LKL (RBAC scoped)
    if (hasPermission(user.permissions, 'lkl', 'view')) {
      let lSql = 'SELECT id, reference_number, activity_name, status FROM lkl_reports WHERE soft_deleted_at IS NULL AND (LOWER(activity_name) LIKE ? OR LOWER(reference_number) LIKE ?)';
      const lParams: string[] = [like, like];
      if (user.role === 'duta') {
        lSql += ' AND submitter_personnel_id = ?';
        lParams.push(user.personnelId || '__none__');
      } else if (user.role === 'koordinator_wilayah' && user.provinceCode) {
        lSql += ' AND province_code = ?';
        lParams.push(user.provinceCode);
      }
      lSql += ' LIMIT 5';
      const lmls = db.prepare(lSql).all(...lParams) as Record<string, unknown>[];
      for (const l of lmls) {
        results.push({ type: 'LKL', title: String(l.activity_name), subtitle: `${l.reference_number} · ${String(l.status).replace(/_/g, ' ')}`, path: `/laporan-kegiatan/${String(l.id)}` });
      }
    }

    // Documents (RBAC scoped)
    if (hasPermission(user.permissions, 'dokumen', 'view')) {
      let dSql = 'SELECT id, document_number, title, category FROM documents WHERE soft_deleted_at IS NULL AND (LOWER(title) LIKE ? OR LOWER(document_number) LIKE ?)';
      if (user.role === 'duta' || user.role === 'alumni') {
        dSql += " AND access_level = 'internal_semua'";
      } else if (user.role === 'koordinator_wilayah') {
        dSql += " AND access_level IN ('internal_semua', 'koordinator_ke_atas')";
      }
      dSql += ' LIMIT 5';
      const docs = db.prepare(dSql).all(like, like) as Record<string, unknown>[];
      for (const d of docs) {
        results.push({ type: 'Dokumen', title: String(d.title), subtitle: `${d.document_number} · ${d.category}`, path: `/dokumen/${String(d.id)}` });
      }
    }

    // Flagship Programs (RBAC scoped)
    if (hasPermission(user.permissions, 'program', 'view')) {
      const progs = db
        .prepare("SELECT id, slug, name, bidang, period_label FROM flagship_programs WHERE status != 'diarsipkan' AND (LOWER(name) LIKE ? OR LOWER(bidang) LIKE ?) LIMIT 4")
        .all(like, like) as Record<string, unknown>[];
      for (const pr of progs) {
        results.push({ type: 'Program Unggulan', title: String(pr.name), subtitle: `${pr.bidang} · ${pr.period_label}`, path: `/program/${String(pr.slug)}` });
      }
    }

    // Tasks (RBAC scoped)
    if (hasPermission(user.permissions, 'tugas', 'view')) {
      let tSql = 'SELECT id, reference_number, title, status FROM tasks WHERE soft_deleted_at IS NULL AND (LOWER(title) LIKE ? OR LOWER(reference_number) LIKE ?)';
      const tParams: string[] = [like, like];
      if (user.role === 'duta') {
        tSql += ' AND assignee_id = ?';
        tParams.push(user.id);
      } else if (user.role === 'koordinator_wilayah' && user.provinceCode) {
        tSql += ' AND (province_code = ? OR assignee_id = ?)';
        tParams.push(user.provinceCode, user.id);
      }
      tSql += ' LIMIT 5';
      const tasks = db.prepare(tSql).all(...tParams) as Record<string, unknown>[];
      for (const tk of tasks) {
        results.push({ type: 'Tugas', title: String(tk.title), subtitle: `${tk.reference_number} · ${String(tk.status).replace(/_/g, ' ')}`, path: `/tugas/${String(tk.id)}` });
      }
    }

    // Correspondence (RBAC scoped)
    if (hasPermission(user.permissions, 'persuratan', 'view')) {
      let cSql = 'SELECT id, reference_number, subject, direction, status FROM correspondence WHERE soft_deleted_at IS NULL AND (LOWER(subject) LIKE ? OR LOWER(reference_number) LIKE ?)';
      const cParams: string[] = [like, like];
      if (user.role === 'duta') {
        cSql += ' AND (created_by = ? OR province_code = ?)';
        cParams.push(user.id, user.provinceCode || '__none__');
      } else if (user.role === 'koordinator_wilayah' && user.provinceCode) {
        cSql += ' AND (province_code IS NULL OR province_code = ? OR created_by = ?)';
        cParams.push(user.provinceCode, user.id);
      }
      cSql += ' LIMIT 5';
      const corrs = db.prepare(cSql).all(...cParams) as Record<string, unknown>[];
      for (const cr of corrs) {
        results.push({ type: 'Persuratan', title: String(cr.subject), subtitle: `${cr.reference_number} · Surat ${cr.direction}`, path: `/persuratan/${String(cr.id)}` });
      }
    }

    // Support Tickets (RBAC scoped: user own tickets or Admin triage)
    const isTicketAdmin = ['super_admin', 'wakil_super_admin', 'penanggung_jawab', 'sekretariat_nasional'].includes(user.role);
    let sSql = 'SELECT id, ticket_number, title, page_path, status FROM support_tickets WHERE (LOWER(title) LIKE ? OR LOWER(ticket_number) LIKE ? OR LOWER(description) LIKE ?)';
    const sParams: string[] = [like, like, like];
    if (!isTicketAdmin) {
      sSql += ' AND user_id = ?';
      sParams.push(user.id);
    }
    sSql += ' LIMIT 4';
    const tks = db.prepare(sSql).all(...sParams) as Record<string, unknown>[];
    for (const tk of tks) {
      results.push({ type: 'Tiket Kendala', title: String(tk.title || tk.ticket_number), subtitle: `${tk.ticket_number} · ${String(tk.status).replace(/_/g, ' ')}`, path: '/kendala' });
    }

    // Pengumuman
    if (hasPermission(user.permissions, 'pengumuman', 'view')) {
      const canManageAnn = hasPermission(user.permissions, 'pengumuman', 'create') || hasPermission(user.permissions, 'pengumuman', 'edit');
      const aSql = canManageAnn
        ? 'SELECT id, title, category, status FROM announcements WHERE soft_deleted_at IS NULL AND (LOWER(title) LIKE ? OR LOWER(body) LIKE ?) LIMIT 4'
        : "SELECT id, title, category, status FROM announcements WHERE soft_deleted_at IS NULL AND status = 'terbit' AND (LOWER(title) LIKE ? OR LOWER(body) LIKE ?) LIMIT 4";
      const anns = db.prepare(aSql).all(like, like) as Record<string, unknown>[];
      for (const a of anns) {
        results.push({
          type: 'Pengumuman',
          title: String(a.title),
          subtitle: `${String(a.category || 'Umum')} · ${String(a.status)}`,
          path: `/pengumuman/detail/${String(a.id)}`,
        });
      }
    }

    // Berita & Artikel
    const isEditorRole = ['super_admin', 'wakil_super_admin', 'sekretariat_nasional', 'pengurus_nasional'].includes(user.role);
    const blogSql = isEditorRole
      ? 'SELECT id, slug, title, category, status FROM blog_posts WHERE soft_deleted_at IS NULL AND (LOWER(title) LIKE ? OR LOWER(excerpt) LIKE ?) LIMIT 4'
      : "SELECT id, slug, title, category, status FROM blog_posts WHERE soft_deleted_at IS NULL AND (status = 'diterbitkan' OR author_id = ?) AND (LOWER(title) LIKE ? OR LOWER(excerpt) LIKE ?) LIMIT 4";
    const blogs = (
      isEditorRole ? db.prepare(blogSql).all(like, like) : db.prepare(blogSql).all(user.id, like, like)
    ) as Record<string, unknown>[];
    for (const b of blogs) {
      results.push({
        type: 'Berita & Artikel',
        title: String(b.title),
        subtitle: `${String(b.category)} · ${String(b.status)}`,
        path: b.status === 'diterbitkan' ? `/berita/${String(b.slug)}` : '/studio-konten',
      });
    }

    // Formulir Dinamis
    if (['super_admin', 'wakil_super_admin', 'sekretariat_nasional', 'pengurus_nasional', 'koordinator_wilayah'].includes(user.role)) {
      const fRows = db
        .prepare('SELECT id, slug, title, category, status FROM dynamic_forms WHERE soft_deleted_at IS NULL AND (LOWER(title) LIKE ? OR LOWER(slug) LIKE ?) LIMIT 4')
        .all(like, like) as Record<string, unknown>[];
      for (const fr of fRows) {
        results.push({
          type: 'Formulir',
          title: String(fr.title),
          subtitle: `${String(fr.category)} · /formulir/${String(fr.slug)}`,
          path: fr.status === 'aktif' ? `/formulir/${String(fr.slug)}` : '/studio-konten',
        });
      }
    }

    // Portal Kemitraan (National/Admin only)
    if (['super_admin', 'wakil_super_admin', 'sekretariat_nasional', 'pengurus_nasional', 'penanggung_jawab'].includes(user.role)) {
      const mRows = db
        .prepare('SELECT id, reference_code, org_name, title, status FROM partner_proposals WHERE LOWER(org_name) LIKE ? OR LOWER(title) LIKE ? OR LOWER(reference_code) LIKE ? LIMIT 4')
        .all(like, like, like) as Record<string, unknown>[];
      for (const mr of mRows) {
        results.push({
          type: 'Mitra',
          title: `${String(mr.org_name)} — ${String(mr.title)}`,
          subtitle: `${String(mr.reference_code)} · ${String(mr.status)}`,
          path: '/pengaturan/cms',
        });
      }
    }

    res.json({ results });
  });

  // ==================== PROVINCES, REGENCIES, HANDOVER & LOCATION ====================
  app.get('/api/provinces', requireAuth, (_req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const rows = db
      .prepare(
        `SELECT pr.*,
          (SELECT COUNT(*) FROM personnel p WHERE p.province_code = pr.code AND p.role_code = 'duta' AND p.personnel_status = 'aktif') AS active_duta_count,
          (SELECT COUNT(*) FROM personnel p WHERE COALESCE(NULLIF(p.assignment_province_code, ''), p.province_code) = pr.code AND p.role_code = 'duta' AND p.personnel_status = 'aktif') AS assignment_duta_count,
          (SELECT COUNT(*) FROM personnel p WHERE p.province_code = pr.code AND p.personnel_status = 'alumni') AS alumni_count,
          (SELECT COUNT(*) FROM proposals prop WHERE prop.province_code = pr.code) AS proposal_count,
          (SELECT COUNT(*) FROM lkl_reports l WHERE l.province_code = pr.code) AS lkl_count,
          (SELECT COUNT(*) FROM regencies rg WHERE rg.province_code = pr.code) AS regency_count,
          (SELECT COUNT(*) FROM regencies rg WHERE rg.province_code = pr.code AND rg.status IN ('aktif', 'dalam_pengembangan')) AS active_regency_count
         FROM provinces pr
         ORDER BY pr.code ASC`
      )
      .all() as Record<string, unknown>[];

    res.json({
      provinces: rows.map((r) => ({
        code: String(r.code),
        name: String(r.name),
        island: String(r.island),
        status: String(r.status),
        coordinatorId: r.coordinator_id ? String(r.coordinator_id) : null,
        coordinatorName: r.coordinator_name ? String(r.coordinator_name) : null,
        logoFileId: r.logo_file_id ? String(r.logo_file_id) : null,
        description: r.description ? String(r.description) : null,
        activeDutaCount: Number(r.active_duta_count),
        domicileDutaCount: Number(r.active_duta_count),
        assignmentDutaCount: Number(r.assignment_duta_count),
        alumniCount: Number(r.alumni_count),
        proposalCount: Number(r.proposal_count),
        lklCount: Number(r.lkl_count),
        regencyCount: Number(r.regency_count || 0),
        activeRegencyCount: Number(r.active_regency_count || 0),
        monthlyReportSubmitted: Number(r.lkl_count) > 0,
        finalReportSubmitted: false,
        coachingNote: r.coaching_note ? String(r.coaching_note) : null,
        minLat: Number(r.min_lat),
        maxLat: Number(r.max_lat),
        minLng: Number(r.min_lng),
        maxLng: Number(r.max_lng),
        centerLat: Number(r.center_lat),
        centerLng: Number(r.center_lng),
      })),
    });
  });

  app.patch('/api/provinces/:code', requireAuth, requirePermission('wilayah', 'edit'), (req: AuthenticatedRequest, res: Response) => {
    const code = String(req.params.code);
    const user = req.authUser!;
    if (user.role === 'koordinator_wilayah' && user.provinceCode !== code) {
      res.status(403).json({ error: 'Koordinator Wilayah hanya dapat memperbarui provinsi penugasannya.' });
      return;
    }
    const { status, coordinatorName, coachingNote, logoFileId, description } = req.body ?? {};
    const db = getDb();
    db.prepare(
      `UPDATE provinces SET
         status = COALESCE(?, status),
         coordinator_name = COALESCE(?, coordinator_name),
         coaching_note = COALESCE(?, coaching_note),
         logo_file_id = COALESCE(?, logo_file_id),
         description = COALESCE(?, description)
       WHERE code = ?`
    ).run(
      status ?? null,
      coordinatorName ?? null,
      coachingNote ?? null,
      logoFileId ?? null,
      description ?? null,
      code
    );
    db.prepare(
      `INSERT INTO region_history (id, region_type, region_code, action, summary, actor_name, created_at)
       VALUES (?, 'provinsi', ?, 'PEMBARUAN_DATA', ?, ?, ?)`
    ).run(
      crypto.randomUUID(),
      code,
      `Pembaruan provinsi ${PROVINCE_BY_CODE.get(code)?.name ?? code}${status ? ` (status: ${status})` : ''}${logoFileId ? ' + logo wilayah' : ''}`,
      user.fullName,
      new Date().toISOString()
    );
    writeAuditLog(db, user, 'UPDATE_PROVINCE', 'province', code, 'berhasil', `Pembaruan data wilayah ${code}`);
    res.json({ ok: true });
  });

  app.get('/api/provinces/:code/regencies', requireAuth, requirePermission('wilayah', 'view'), (req: AuthenticatedRequest, res: Response) => {
    const code = String(req.params.code).replace(/[^0-9]/g, '');
    const db = getDb();
    const rows = db
      .prepare('SELECT * FROM regencies WHERE province_code = ? ORDER BY kind DESC, name ASC')
      .all(code) as Record<string, unknown>[];
    res.json({
      regencies: rows.map((r) => ({
        code: String(r.code),
        provinceCode: String(r.province_code),
        name: String(r.name),
        kind: String(r.kind),
        status: String(r.status),
        coordinatorName: r.coordinator_name ? String(r.coordinator_name) : null,
        coachingNote: r.coaching_note ? String(r.coaching_note) : null,
      })),
    });
  });

  app.post('/api/regencies', requireAuth, requirePermission('wilayah', 'edit'), (req: AuthenticatedRequest, res: Response) => {
    const { code, provinceCode, name, kind, status, coordinatorName, coachingNote } = req.body ?? {};
    if (!code || !provinceCode || !name) {
      res.status(422).json({ error: 'Kode wilayah, kode provinsi, dan nama Kabupaten/Kota wajib diisi.' });
      return;
    }
    const db = getDb();
    const exists = db.prepare('SELECT code FROM regencies WHERE code = ?').get(String(code));
    if (exists) {
      res.status(422).json({ error: 'Kode Kabupaten/Kota sudah terdaftar.' });
      return;
    }
    db.prepare(
      `INSERT INTO regencies (code, province_code, name, kind, status, coordinator_name, coaching_note)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(
      String(code).trim(),
      String(provinceCode).trim(),
      String(name).trim(),
      kind === 'kota' ? 'kota' : 'kabupaten',
      String(status || 'dalam_pengembangan'),
      coordinatorName ? String(coordinatorName) : null,
      coachingNote ? String(coachingNote) : null
    );
    db.prepare(
      `INSERT INTO region_history (id, region_type, region_code, action, summary, actor_name, created_at)
       VALUES (?, 'kabupaten', ?, 'PEMEKARAN_TAMBAH', ?, ?, ?)`
    ).run(
      crypto.randomUUID(),
      String(code).trim(),
      `Penambahan daerah ${name} (${provinceCode})`,
      req.authUser!.fullName,
      new Date().toISOString()
    );
    writeAuditLog(db, req.authUser!, 'CREATE_REGENCY', 'regency', String(code), 'berhasil', String(name));
    res.status(201).json({ ok: true, code: String(code).trim() });
  });

  app.patch('/api/regencies/:code', requireAuth, requirePermission('wilayah', 'edit'), (req: AuthenticatedRequest, res: Response) => {
    const code = String(req.params.code);
    const { name, status, coordinatorName, coachingNote } = req.body ?? {};
    const db = getDb();
    const existing = db.prepare('SELECT * FROM regencies WHERE code = ?').get(code) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Kabupaten/Kota tidak ditemukan.' });
      return;
    }
    const user = req.authUser!;
    if (user.role === 'koordinator_wilayah' && user.provinceCode !== existing.province_code) {
      res.status(403).json({ error: 'Koordinator hanya dapat mengubah daerah di provinsinya.' });
      return;
    }
    db.prepare(
      `UPDATE regencies SET
         name = COALESCE(?, name),
         status = COALESCE(?, status),
         coordinator_name = COALESCE(?, coordinator_name),
         coaching_note = COALESCE(?, coaching_note)
       WHERE code = ?`
    ).run(name ?? null, status ?? null, coordinatorName ?? null, coachingNote ?? null, code);
    db.prepare(
      `INSERT INTO region_history (id, region_type, region_code, action, summary, actor_name, created_at)
       VALUES (?, 'kabupaten', ?, 'PEMBARUAN_DAERAH', ?, ?, ?)`
    ).run(
      crypto.randomUUID(),
      code,
      `Pembaruan ${existing.name}${status ? ` -> status ${status}` : ''}${name && name !== existing.name ? ` (nama baru: ${name})` : ''}`,
      user.fullName,
      new Date().toISOString()
    );
    writeAuditLog(db, user, 'UPDATE_REGENCY', 'regency', code);
    res.json({ ok: true });
  });

  app.get('/api/regions/history', requireAuth, requirePermission('wilayah', 'view'), (_req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const history = db.prepare('SELECT * FROM region_history ORDER BY created_at DESC LIMIT 40').all();
    res.json({ history });
  });

  app.get('/api/handovers', requireAuth, requirePermission('wilayah', 'view'), (_req, res: Response) => {
    const db = getDb();
    const rows = db.prepare('SELECT * FROM handovers ORDER BY created_at DESC').all() as Record<string, unknown>[];
    res.json({
      handovers: rows.map((r) => ({
        id: String(r.id),
        referenceNumber: String(r.reference_number),
        provinceCode: String(r.province_code),
        provinceName: PROVINCE_BY_CODE.get(String(r.province_code))?.name ?? String(r.province_code),
        outgoingCoordinatorId: r.outgoing_coordinator_id ? String(r.outgoing_coordinator_id) : null,
        outgoingCoordinatorName: String(r.outgoing_coordinator_name),
        incomingCoordinatorId: r.incoming_coordinator_id ? String(r.incoming_coordinator_id) : null,
        incomingCoordinatorName: String(r.incoming_coordinator_name),
        activeTasksCount: Number(r.active_tasks_count),
        openProposalsCount: Number(r.open_proposals_count),
        notes: String(r.notes),
        status: String(r.status),
        approvedBy: r.approved_by ? String(r.approved_by) : null,
        approvedAt: r.approved_at ? String(r.approved_at) : null,
        packageSnapshot: r.package_json ? (() => { try { return JSON.parse(String(r.package_json)); } catch { return null; } })() : null,
        createdAt: String(r.created_at),
      })),
    });
  });

  app.post('/api/handovers', requireAuth, requirePermission('wilayah', 'edit'), (req: AuthenticatedRequest, res: Response) => {
    const { provinceCode, outgoingCoordinatorId, outgoingCoordinatorName, incomingCoordinatorId, incomingCoordinatorName, notes } = req.body ?? {};
    if (!provinceCode || !outgoingCoordinatorName || !incomingCoordinatorName) {
      res.status(422).json({ error: 'Provinsi, Koordinator lama, dan calon pengganti wajib diisi.' });
      return;
    }
    const user = req.authUser!;
    if (user.role === 'koordinator_wilayah' && user.provinceCode !== String(provinceCode)) {
      const db = getDb();
      writeAuditLog(db, user, 'ACCESS_DENIED_IDOR', 'handover', String(provinceCode), 'ditolak', 'Koordinator mencoba membuat serah terima provinsi lain');
      res.status(403).json({ error: 'Koordinator hanya dapat mengajukan serah terima untuk provinsinya sendiri.' });
      return;
    }
    const db = getDb();
    const refNo = nextReferenceNumber(db, 'HND');
    const id = crypto.randomUUID();
    const pCode = String(provinceCode);
    const activeTasks = db.prepare("SELECT id, reference_number, title, deadline FROM tasks WHERE province_code = ? AND status != 'selesai' LIMIT 20").all(pCode) as Record<string, unknown>[];
    const openProposals = db.prepare("SELECT id, reference_number, title, status FROM proposals WHERE province_code = ? AND status NOT IN ('disetujui', 'ditolak', 'dibatalkan', 'diarsipkan') LIMIT 20").all(pCode) as Record<string, unknown>[];
    const pendingReports = db.prepare("SELECT COUNT(*) AS c FROM coordinator_reports WHERE province_code = ? AND status != 'diterima'").get(pCode) as { c: number };
    const upcomingEvents = db.prepare("SELECT COUNT(*) AS c FROM calendar_events WHERE province_code = ?").get(pCode) as { c: number };

    const packageSnapshot = {
      generatedAt: new Date().toISOString(),
      activeTasks: activeTasks.map((t) => ({ id: t.id, ref: t.reference_number, title: t.title, deadline: t.deadline })),
      openProposals: openProposals.map((p) => ({ id: p.id, ref: p.reference_number, title: p.title, status: p.status })),
      pendingReportsCount: Number(pendingReports?.c || 0),
      upcomingEventsCount: Number(upcomingEvents?.c || 0),
    };

    db.prepare(
      `INSERT INTO handovers (id, reference_number, province_code, outgoing_coordinator_id, outgoing_coordinator_name, incoming_coordinator_id, incoming_coordinator_name, active_tasks_count, open_proposals_count, package_json, notes, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'menunggu_persetujuan', ?)`
    ).run(
      id,
      refNo,
      pCode,
      outgoingCoordinatorId ? String(outgoingCoordinatorId) : null,
      String(outgoingCoordinatorName),
      incomingCoordinatorId ? String(incomingCoordinatorId) : null,
      String(incomingCoordinatorName),
      activeTasks.length,
      openProposals.length,
      JSON.stringify(packageSnapshot),
      String(notes || ''),
      new Date().toISOString()
    );

    recordApprovalHistory(db, {
      entityType: 'handover',
      entityId: id,
      action: 'submit',
      fromStatus: null,
      toStatus: 'menunggu_persetujuan',
      stageLabel: 'Pengajuan Paket Serah Terima Wilayah',
      actor: user,
      note: `${outgoingCoordinatorName} -> ${incomingCoordinatorName} (${activeTasks.length} tugas, ${openProposals.length} proposal)`,
    });

    writeAuditLog(db, user, 'CREATE_HANDOVER', 'handover', refNo);
    res.status(201).json({ ok: true, id, referenceNumber: refNo, packageSnapshot });
  });

  app.post('/api/handovers/:id/approve', requireAuth, requirePermission('organisasi', 'assign'), (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const h = db.prepare('SELECT * FROM handovers WHERE id = ?').get(String(req.params.id)) as Record<string, unknown> | undefined;
    if (!h) {
      res.status(404).json({ error: 'Data serah terima tidak ditemukan.' });
      return;
    }
    if (String(h.status) !== 'menunggu_persetujuan') {
      res.status(409).json({ error: 'Serah terima ini sudah diproses dan tidak dapat disahkan ulang.' });
      return;
    }
    const now = new Date().toISOString();
    const pCode = String(h.province_code);
    db.prepare("UPDATE handovers SET status = 'disetujui', approved_by = ?, approved_at = ? WHERE id = ?").run(req.authUser!.fullName, now, String(h.id));
    db.prepare('UPDATE provinces SET coordinator_name = ? WHERE code = ?').run(String(h.incoming_coordinator_name), pCode);

    // Close outgoing coordinator org_position_history & record incoming holder
    const outPersId = h.outgoing_coordinator_id ? String(h.outgoing_coordinator_id) : null;
    const inPersId = h.incoming_coordinator_id ? String(h.incoming_coordinator_id) : null;
    if (outPersId) {
      db.prepare('UPDATE org_position_history SET ended_at = ? WHERE personnel_id = ? AND ended_at IS NULL').run(now, outPersId);
      const outUser = db.prepare('SELECT id FROM users WHERE personnel_id = ? OR id = ? LIMIT 1').get(outPersId, outPersId) as { id: string } | undefined;
      if (outUser) {
        // Revoke active sessions of outgoing coordinator upon handover approval
        db.prepare('DELETE FROM sessions WHERE user_id = ?').run(outUser.id);
        createNotificationIdempotent(db, {
          userId: outUser.id,
          title: `Serah Terima Wilayah ${PROVINCE_BY_CODE.get(pCode)?.name ?? pCode} Disahkan`,
          message: `Jabatan koordinator telah diserahkan kepada ${String(h.incoming_coordinator_name)} (${String(h.reference_number)}).`,
          category: 'wilayah',
          targetPath: '/wilayah',
          eventKey: `hnd_out_${String(h.id)}`,
        });
      }
    }
    const provPos = db
      .prepare("SELECT id, title, bidang FROM organization_positions WHERE role_binding = 'koordinator_wilayah' AND (title LIKE ? OR id LIKE ?) LIMIT 1")
      .get(`%${PROVINCE_BY_CODE.get(pCode)?.name ?? pCode}%`, `%${pCode}%`) as { id: string; title: string; bidang: string } | undefined;
    db.prepare(
      `INSERT INTO org_position_history (id, position_id, position_title, personnel_id, holder_name, bidang, province_code, sk_number, started_at, ended_at, change_reason, actor_name, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?)`
    ).run(
      crypto.randomUUID(),
      provPos?.id || `pos-korwil-${pCode}`,
      provPos?.title || `Koordinator Wilayah ${PROVINCE_BY_CODE.get(pCode)?.name ?? pCode}`,
      inPersId,
      String(h.incoming_coordinator_name),
      provPos?.bidang || 'Bidang Pengembangan Wilayah',
      pCode,
      String(h.reference_number),
      now,
      `Serah terima resmi dari ${String(h.outgoing_coordinator_name)}`,
      req.authUser!.fullName,
      now
    );

    if (inPersId) {
      const inUser = db.prepare('SELECT id FROM users WHERE personnel_id = ? OR id = ? LIMIT 1').get(inPersId, inPersId) as { id: string } | undefined;
      if (inUser) {
        createNotificationIdempotent(db, {
          userId: inUser.id,
          title: `Penetapan Koordinator Wilayah ${PROVINCE_BY_CODE.get(pCode)?.name ?? pCode}`,
          message: `Anda resmi ditetapkan menerima serah terima ${String(h.reference_number)}.`,
          category: 'wilayah',
          targetPath: `/wilayah/${pCode}`,
          eventKey: `hnd_in_${String(h.id)}`,
        });
      }
    }

    recordApprovalHistory(db, {
      entityType: 'handover',
      entityId: String(h.id),
      action: 'approve',
      fromStatus: 'menunggu_persetujuan',
      toStatus: 'disetujui',
      stageLabel: 'Pengesahan Serah Terima & Rotasi Sesi',
      actor: req.authUser!,
      note: `${String(h.outgoing_coordinator_name)} -> ${String(h.incoming_coordinator_name)}`,
    });

    writeAuditLog(db, req.authUser!, 'APPROVE_HANDOVER', 'handover', String(h.reference_number), 'berhasil', `Serah terima ke ${h.incoming_coordinator_name}; sesi lama dicabut`);
    writeActivityTimeline(db, 'Organisasi', `Serah Terima Koordinator ${PROVINCE_BY_CODE.get(pCode)?.name}`, `Berita acara ${h.reference_number} disahkan.`, req.authUser!.fullName, pCode, null, '/wilayah');
    res.json({ ok: true });
  });

  // Location verification (On-Demand ONLY, no background tracking)
  app.get('/api/location/logs', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const isNational = ['super_admin', 'wakil_super_admin', 'penanggung_jawab', 'sekretariat_nasional'].includes(req.authUser!.role);
    const logs = db
      .prepare(
        `SELECT * FROM location_verifications ${isNational ? '' : 'WHERE user_id = ?'} ORDER BY created_at DESC LIMIT 20`
      )
      .all(...(isNational ? [] : [req.authUser!.id])) as Record<string, unknown>[];

    const exceptions = db
      .prepare(
        `SELECT * FROM location_exceptions ${isNational ? '' : 'WHERE user_id = ?'} ORDER BY created_at DESC LIMIT 20`
      )
      .all(...(isNational ? [] : [req.authUser!.id])) as Record<string, unknown>[];

    res.json({ logs, exceptions });
  });

  app.post('/api/location/verify', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const { latitude, longitude, provinceCode, actionType, mode, reportedLocationText } = req.body ?? {};
    const targetProvince = String(provinceCode || req.authUser!.provinceCode || '31');
    const db = getDb();

    let matched = false;
    let reason = '';
    let verifiedProof = '';
    if (mode === 'manual_daring') {
      matched = true;
      reason = 'Verifikasi manual / kegiatan daring tercatat tanpa GPS fisik.';
      verifiedProof = 'Daring / Pengecualian Manual Terverifikasi';
    } else if (typeof latitude === 'number' && typeof longitude === 'number') {
      const check = verifyCoordinateInProvince(latitude, longitude, targetProvince);
      matched = check.matched;
      reason = check.reason;
      verifiedProof = `GPS Browser (${latitude.toFixed(4)}, ${longitude.toFixed(4)}) -> ${check.matched ? 'Sesuai Provinsi' : 'Luar Batas Provinsi'}`;
    } else {
      matched = false;
      reason = 'Koordinat lokasi browser tidak tersedia atau izin lokasi ditolak.';
      verifiedProof = 'Tidak ada bukti koordinat GPS';
    }

    const id = crypto.randomUUID();
    db.prepare(
      `INSERT INTO location_verifications (id, user_id, user_name, province_code, action_type, latitude, longitude, matched, verification_mode, reason, reported_location_text, verified_location_proof, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      req.authUser!.id,
      req.authUser!.fullName,
      targetProvince,
      String(actionType || 'aksi_wilayah'),
      latitude ?? null,
      longitude ?? null,
      matched ? 1 : 0,
      String(mode || 'gps_browser'),
      reason,
      String(reportedLocationText || PROVINCE_BY_CODE.get(targetProvince)?.name || targetProvince),
      verifiedProof,
      new Date().toISOString()
    );

    res.json({
      id,
      matched,
      reason,
      reportedLocationText: String(reportedLocationText || PROVINCE_BY_CODE.get(targetProvince)?.name || targetProvince),
      verifiedLocationProof: verifiedProof,
      provinceName: PROVINCE_BY_CODE.get(targetProvince)?.name ?? targetProvince,
    });
  });

  app.post('/api/location/exceptions', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const { provinceCode, reason, evidenceNote, validUntil } = req.body ?? {};
    if (!reason || !validUntil) {
      res.status(422).json({ error: 'Alasan dan masa berlaku pengecualian wajib diisi.' });
      return;
    }
    const db = getDb();
    const id = crypto.randomUUID();
    db.prepare(
      `INSERT INTO location_exceptions (id, user_id, user_name, province_code, reason, evidence_note, valid_until, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'menunggu', ?)`
    ).run(id, req.authUser!.id, req.authUser!.fullName, String(provinceCode || req.authUser!.provinceCode || '31'), String(reason), String(evidenceNote || ''), String(validUntil), new Date().toISOString());

    writeAuditLog(db, req.authUser!, 'REQUEST_LOCATION_EXCEPTION', 'location_exception', id);
    res.status(201).json({ ok: true, id });
  });

  app.post('/api/location/exceptions/:id/decide', requireAuth, requirePermission('wilayah', 'manage'), (req: AuthenticatedRequest, res: Response) => {
    const { decision } = req.body ?? {};
    const status = decision === 'disetujui' ? 'disetujui' : 'ditolak';
    const db = getDb();
    const ex = db.prepare('SELECT * FROM location_exceptions WHERE id = ?').get(String(req.params.id)) as Record<string, unknown> | undefined;
    if (!ex) {
      res.status(404).json({ error: 'Pengajuan pengecualian lokasi tidak ditemukan.' });
      return;
    }
    const user = req.authUser!;
    if (user.role === 'koordinator_wilayah' && user.provinceCode !== String(ex.province_code)) {
      writeAuditLog(db, user, 'ACCESS_DENIED_IDOR', 'location_exception', String(ex.id), 'ditolak', 'Koordinator mencoba memutus pengecualian provinsi lain');
      res.status(403).json({ error: 'Koordinator hanya dapat memutus pengecualian di wilayahnya.' });
      return;
    }
    if (String(ex.status) !== 'menunggu') {
      res.status(409).json({ error: 'Pengajuan pengecualian ini sudah diputuskan.' });
      return;
    }
    db.prepare('UPDATE location_exceptions SET status = ?, decided_by = ? WHERE id = ?').run(status, user.fullName, String(ex.id));
    writeAuditLog(db, user, 'DECIDE_LOCATION_EXCEPTION', 'location_exception', String(ex.id), 'berhasil', status);
    res.json({ ok: true });
  });

  // ==================== PERSONNEL & ACCOUNT REQUESTS ====================
  app.get('/api/personnel', requireAuth, requirePermission('personalia', 'view'), (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const includeArchived = req.query.includeArchived === '1' && ['super_admin', 'wakil_super_admin', 'sekretariat_nasional', 'koordinator_wilayah'].includes(user.role);
    let sql = `SELECT p.*, b.name AS batch_name, u.account_status AS user_account_status
               FROM personnel p
               LEFT JOIN batches b ON b.id = p.batch_id
               LEFT JOIN users u ON u.id = p.user_id
               WHERE p.soft_deleted_at IS NULL`;
    if (!includeArchived) {
      sql += ' AND p.archived_at IS NULL';
    }
    const params: string[] = [];

    if (user.role === 'duta' || user.role === 'alumni') {
      sql += ' AND p.id = ?';
      params.push(user.personnelId || '__none__');
    } else if (user.role === 'koordinator_wilayah' && user.provinceCode) {
      sql += ' AND p.province_code = ?';
      params.push(user.provinceCode);
    }

    if (req.query.provinceCode) {
      sql += ' AND p.province_code = ?';
      params.push(String(req.query.provinceCode));
    }
    if (req.query.batchId) {
      sql += ' AND p.batch_id = ?';
      params.push(String(req.query.batchId));
    }
    if (req.query.roleCode) {
      sql += ' AND p.role_code = ?';
      params.push(String(req.query.roleCode));
    }
    if (req.query.bidang) {
      sql += ' AND LOWER(p.bidang) = ?';
      params.push(String(req.query.bidang).trim().toLowerCase());
    }
    if (req.query.personnelStatus) {
      sql += ' AND p.personnel_status = ?';
      params.push(String(req.query.personnelStatus));
    }
    const verFilter = req.query.verificationStatus || req.query.status;
    if (verFilter) {
      sql += ' AND p.verification_status = ?';
      params.push(String(verFilter));
    }
    if (req.query.q && String(req.query.q).trim()) {
      const like = `%${String(req.query.q).trim().toLowerCase()}%`;
      sql += ` AND (LOWER(p.full_name) LIKE ? OR LOWER(p.email) LIKE ? OR LOWER(p.member_number) LIKE ? OR LOWER(p.reference_number) LIKE ? OR LOWER(COALESCE(p.school_name, '')) LIKE ? OR LOWER(COALESCE(p.regency, '')) LIKE ?)`;
      params.push(like, like, like, like, like, like);
    }

    const sortDir = String(req.query.sortDir || 'desc').toLowerCase() === 'asc' ? 'ASC' : 'DESC';
    const sortBy = String(req.query.sortBy || 'createdAt');
    const orderClause =
      sortBy === 'name'
        ? `p.full_name ${sortDir}`
        : sortBy === 'batch'
        ? `p.batch_id ${sortDir}, p.full_name ASC`
        : sortBy === 'status'
        ? `p.verification_status ${sortDir}, p.full_name ASC`
        : `p.created_at ${sortDir}`;
    sql += ` ORDER BY ${orderClause}`;

    const rows = db.prepare(sql).all(...params) as Record<string, unknown>[];

    const userRows = db.prepare('SELECT id, email, personnel_id, account_status, role FROM users').all() as {
      id: string;
      email: string;
      personnel_id: string | null;
      account_status: string;
      role: string;
    }[];
    const userByPersId = new Map<string, { id: string; account_status: string; role: string }>();
    const userByEmail = new Map<string, { id: string; account_status: string; role: string }>();
    for (const u of userRows) {
      if (u.personnel_id) userByPersId.set(u.personnel_id, u);
      userByEmail.set(u.email.toLowerCase(), u);
    }

    const invRows = db
      .prepare('SELECT email, personnel_id, status, expires_at, used_at, delivery_status, created_at FROM invitations ORDER BY created_at DESC')
      .all() as {
      email: string;
      personnel_id: string | null;
      status: string;
      expires_at: string | null;
      used_at: string | null;
      delivery_status: string | null;
    }[];
    const invByPersId = new Map<string, (typeof invRows)[number]>();
    const invByEmail = new Map<string, (typeof invRows)[number]>();
    for (const inv of invRows) {
      if (inv.personnel_id && !invByPersId.has(inv.personnel_id)) invByPersId.set(inv.personnel_id, inv);
      const em = inv.email.toLowerCase();
      if (!invByEmail.has(em)) invByEmail.set(em, inv);
    }

    const reqRows = db
      .prepare('SELECT email, status, created_at FROM account_requests ORDER BY created_at DESC')
      .all() as { email: string; status: string }[];
    const reqByEmail = new Map<string, { status: string }>();
    for (const r of reqRows) {
      const em = r.email.toLowerCase();
      if (!reqByEmail.has(em)) reqByEmail.set(em, r);
    }

    const reqCountByRole = new Map<string, number>();
    const roleReqRows = db
      .prepare('SELECT role_code, COUNT(*) AS c FROM role_document_requirements WHERE is_required = 1 GROUP BY role_code')
      .all() as { role_code: string; c: number }[];
    for (const rr of roleReqRows) {
      reqCountByRole.set(String(rr.role_code), Number(rr.c || 0));
    }
    const defaultReqCount = reqCountByRole.get('*') || reqCountByRole.get('duta') || 3;

    const docAggMap = new Map<string, { uploadedCount: number; verifiedCount: number }>();
    const docAggRows = db
      .prepare(
        `SELECT personnel_id,
                COUNT(DISTINCT doc_key) AS uploaded_c,
                COUNT(DISTINCT CASE WHEN verification_status = 'terverifikasi' THEN doc_key END) AS verified_c
         FROM personnel_documents
         GROUP BY personnel_id`
      )
      .all() as { personnel_id: string; uploaded_c: number; verified_c: number }[];
    for (const da of docAggRows) {
      docAggMap.set(String(da.personnel_id), {
        uploadedCount: Number(da.uploaded_c || 0),
        verifiedCount: Number(da.verified_c || 0),
      });
    }

    let mapped = rows.map((r) => {
      const pid = String(r.id);
      const em = String(r.email || '').toLowerCase();
      const userRow = (r.user_id ? userByPersId.get(pid) : undefined) || userByPersId.get(pid) || userByEmail.get(em) || null;
      const invitationRow = invByPersId.get(pid) || invByEmail.get(em) || null;
      const requestRow = reqByEmail.get(em) || null;
      const roleKey = String(r.role_code || 'duta');
      const requiredCount = reqCountByRole.get(roleKey) ?? defaultReqCount;
      const agg = docAggMap.get(pid);
      return maskPersonnelRow(r, user, {
        userRow,
        invitationRow,
        requestRow,
        docStats: {
          uploadedCount: agg?.uploadedCount ?? 0,
          requiredCount,
          verifiedCount: agg?.verifiedCount ?? 0,
        },
      });
    });

    if (req.query.accountStatus) {
      const acctFilter = String(req.query.accountStatus);
      mapped = mapped.filter((m) => m.accountStatus === acctFilter);
    }

    res.json({ personnel: mapped });
  });

  app.get('/api/personnel/check-duplicate', requireAuth, requirePermission('personalia', 'view'), (req: AuthenticatedRequest, res: Response) => {
    const email = String(req.query.email || '').trim().toLowerCase();
    const nisn = String(req.query.nisn || '').trim();
    const fullName = String(req.query.fullName || '').trim().toLowerCase();
    const excludeId = String(req.query.excludeId || '');
    const db = getDb();

    const matches: { id: string; fullName: string; memberNumber: string; provinceName: string; reason: string }[] = [];
    if (email) {
      const rows = db.prepare('SELECT id, full_name, member_number, province_code FROM personnel WHERE LOWER(email) = ? AND id != ?').all(email, excludeId) as Record<string, unknown>[];
      for (const r of rows) {
        matches.push({ id: String(r.id), fullName: String(r.full_name), memberNumber: String(r.member_number), provinceName: PROVINCE_BY_CODE.get(String(r.province_code))?.name ?? '', reason: 'Email sama sudah terdaftar' });
      }
    }
    if (nisn && nisn.length >= 6 && nisn !== '-') {
      const rows = db.prepare('SELECT id, full_name, member_number, province_code FROM personnel WHERE nisn = ? AND id != ?').all(nisn, excludeId) as Record<string, unknown>[];
      for (const r of rows) {
        if (!matches.some((m) => m.id === String(r.id))) {
          matches.push({ id: String(r.id), fullName: String(r.full_name), memberNumber: String(r.member_number), provinceName: PROVINCE_BY_CODE.get(String(r.province_code))?.name ?? '', reason: 'NISN sama sudah terdaftar' });
        }
      }
    }
    if (fullName && fullName.length >= 4) {
      const rows = db.prepare('SELECT id, full_name, member_number, province_code FROM personnel WHERE LOWER(full_name) = ? AND id != ?').all(fullName, excludeId) as Record<string, unknown>[];
      for (const r of rows) {
        if (!matches.some((m) => m.id === String(r.id))) {
          matches.push({ id: String(r.id), fullName: String(r.full_name), memberNumber: String(r.member_number), provinceName: PROVINCE_BY_CODE.get(String(r.province_code))?.name ?? '', reason: 'Nama lengkap identik tercatat (cek lintas angkatan)' });
        }
      }
    }
    res.json({ duplicates: matches });
  });

  app.post('/api/personnel', requireAuth, requirePermission('personalia', 'create'), async (req: AuthenticatedRequest, res: Response) => {
    const b = req.body ?? {};
    if (!b.fullName || !b.email || !b.provinceCode) {
      res.status(422).json({ error: 'Nama lengkap, email, dan provinsi wajib diisi.' });
      return;
    }
    const user = req.authUser!;
    if (user.role === 'koordinator_wilayah' && user.provinceCode !== b.provinceCode) {
      res.status(403).json({ error: 'Koordinator hanya dapat menambahkan personel di provinsinya sendiri.' });
      return;
    }
    const db = getDb();
    const cleanEmail = String(b.email).trim().toLowerCase();
    const id = crypto.randomUUID();
    const refNo = nextReferenceNumber(db, 'PERS');
    const roleCodeVal = String(b.roleCode || 'duta');
    const memberNo = assignPersonnelMemberCode(db, roleCodeVal, refNo);
    const now = new Date().toISOString();
    const accountAction = ['none', 'invite', 'create_active'].includes(String(b.accountAction))
      ? String(b.accountAction)
      : 'none';

    if (accountAction !== 'none') {
      if (roleCodeVal === 'super_admin' && user.role !== 'super_admin') {
        res.status(403).json({ error: 'Hanya Super Admin yang dapat menyiapkan akun Super Admin.' });
        return;
      }
      const existingAcct = db.prepare('SELECT id FROM users WHERE LOWER(email) = ?').get(cleanEmail);
      if (existingAcct) {
        res.status(409).json({ error: 'Email tersebut sudah terdaftar sebagai akun login.' });
        return;
      }
      if (accountAction === 'create_active') {
        if (!['super_admin', 'wakil_super_admin', 'sekretariat_nasional'].includes(user.role)) {
          res.status(403).json({ error: 'Hanya Administrator Nasional yang dapat langsung membuat akun aktif.' });
          return;
        }
        if (!b.initialPassword || String(b.initialPassword).length < 8) {
          res.status(422).json({ error: 'Kata sandi awal minimal 8 karakter wajib diisi saat langsung mengaktifkan akun.' });
          return;
        }
      }
    }

    let linkedUserId: string | null = null;
    let inviteToken: string | null = null;
    const requestedBatch = b.batchId ? String(b.batchId).trim() : '';
    if (isDutaCohortRole(roleCodeVal) && requestedBatch) {
      const batchExists = db.prepare('SELECT id FROM batches WHERE id = ? LIMIT 1').get(requestedBatch);
      if (!batchExists) {
        res.status(422).json({ error: `Angkatan '${requestedBatch}' tidak ditemukan di master data angkatan.` });
        return;
      }
    }
    const targetBatchId = resolveEffectiveBatchIdForRole(db, roleCodeVal, requestedBatch);
    const hasInitialDocs = Array.isArray(b.documents) && b.documents.length > 0;
    const initialVerifStatus = hasInitialDocs ? 'menunggu_verifikasi' : 'belum_lengkap';

    db.exec('BEGIN IMMEDIATE;');
    try {
      if (accountAction === 'create_active') {
        linkedUserId = crypto.randomUUID();
      }
      db.prepare(
        `INSERT INTO personnel (
          id, member_number, reference_number, user_id, full_name, nickname, birth_place, birth_date, gender,
          email, phone, alt_phone, nik, province_code, assignment_province_code, regency_code, regency, district, village, postal_code, full_address,
          school_name, education_level, grade_class, major, npsn, nisn, avatar_file_id,
          batch_id, position_title, bidang, role_code, personnel_status, verification_status,
          guardian_name, guardian_relation, guardian_phone, cultural_interests, activity_interests, org_experience, skills,
          docs_checklist_json, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'aktif', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        id, memberNo, refNo, linkedUserId, String(b.fullName).trim(), String(b.nickname || ''), String(b.birthPlace || ''), String(b.birthDate || ''), String(b.gender || ''),
        cleanEmail, String(b.phone || ''), String(b.altPhone || ''), String(b.nik || ''), String(b.provinceCode), String(b.assignmentProvinceCode || b.provinceCode),
        b.regencyCode ? String(b.regencyCode) : null, String(b.regency || ''), String(b.district || ''), String(b.village || ''), String(b.postalCode || ''), String(b.fullAddress || ''),
        String(b.schoolName || ''), String(b.educationLevel || 'SMA/SMK/MA'), String(b.gradeClass || ''), String(b.major || ''), String(b.npsn || ''), String(b.nisn || ''),
        b.avatarFileId ? String(b.avatarFileId) : null,
        targetBatchId, String(b.positionTitle || ROLE_LABELS[roleCodeVal as RoleCode] || 'Duta Pelajar Berbudaya'), String(b.bidang || 'Bidang Pendidikan & Kebudayaan'), roleCodeVal,
        initialVerifStatus,
        String(b.guardianName || ''), String(b.guardianRelation || ''), String(b.guardianPhone || ''),
        String(b.culturalInterests || ''), String(b.activityInterests || ''), String(b.orgExperience || ''), String(b.skills || ''),
        JSON.stringify(b.docsChecklist || { pasFoto: false, kartuPelajar: false, suratSekolah: false, izinWali: false, suratKesediaan: false }),
        now, now
      );

      if (targetBatchId) {
        db.prepare(
          `INSERT INTO personnel_batch_history (id, personnel_id, from_batch_id, to_batch_id, role_in_batch, action, reason, actor_name, started_at, created_at)
           VALUES (?, ?, NULL, ?, ?, 'PENEMPATAN_AWAL', 'Penempatan awal saat pendaftaran personel', ?, ?, ?)`
        ).run(
          crypto.randomUUID(),
          id,
          targetBatchId,
          roleCodeVal,
          user.fullName,
          now,
          now
        );
      }

      if (Array.isArray(b.documents)) {
        for (const docItem of b.documents as Array<Record<string, unknown>>) {
          const docKey = String(docItem.docKey || '').trim();
          const label = String(docItem.label || docKey).trim();
          const sourceType = docItem.sourceType === 'drive' ? 'drive' : 'file';
          if (!docKey) continue;
          if (sourceType === 'file' && !docItem.fileId) continue;
          let validatedDriveUrl: string | null = null;
          let validatedDriveFileId: string | null = null;
          let validatedDriveStatus: string | null = null;
          if (sourceType === 'drive') {
            if (!docItem.driveUrl || !docItem.driveAccessConfirmed) continue;
            const driveCheck = validateGoogleDriveDocUrl(docItem.driveUrl);
            if (!driveCheck.valid || !driveCheck.normalizedUrl) continue;
            validatedDriveUrl = driveCheck.normalizedUrl;
            validatedDriveFileId = driveCheck.driveFileId;
            validatedDriveStatus = driveCheck.driveAccessStatus;
          }
          const newDocId = crypto.randomUUID();
          const fId = sourceType === 'file' ? String(docItem.fileId) : null;
          const fName = sourceType === 'file' ? String(docItem.fileName || '') : null;
          const fMime = sourceType === 'file' ? String(docItem.mimeType || '') : null;
          db.prepare(
            `INSERT INTO personnel_documents (
              id, personnel_id, role_code, doc_key, label, source_type, file_id, file_name, mime_type, drive_url,
              drive_file_id, drive_access_status, drive_access_confirmed, verification_status, version_number, uploaded_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'menunggu_verifikasi', 1, ?, ?, ?)`
          ).run(
            newDocId,
            id,
            roleCodeVal,
            docKey,
            label,
            sourceType,
            fId,
            fName,
            fMime,
            validatedDriveUrl,
            validatedDriveFileId,
            validatedDriveStatus,
            sourceType === 'drive' && docItem.driveAccessConfirmed ? 1 : 0,
            user.fullName,
            now,
            now
          );
          db.prepare(
            `INSERT INTO personnel_document_versions (id, document_id, personnel_id, doc_key, version_number, source_type, file_id, file_name, drive_url, uploaded_by_id, uploaded_by_name, note, created_at)
             VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, 'Unggah awal personel', ?)`
          ).run(crypto.randomUUID(), newDocId, id, docKey, sourceType, fId, fName || '', validatedDriveUrl || '', user.id, user.fullName, now);
        }
      }

      if (accountAction === 'create_active' && linkedUserId) {
        db.prepare(
          `INSERT INTO users (id, email, password_hash, full_name, role, bidang, province_code, batch_id, personnel_id, account_status, is_demo, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'aktif', 0, ?)`
        ).run(
          linkedUserId,
          cleanEmail,
          hashPassword(String(b.initialPassword)),
          String(b.fullName).trim(),
          roleCodeVal,
          String(b.bidang || 'Bidang Pendidikan & Kebudayaan'),
          String(b.provinceCode),
          targetBatchId || null,
          id,
          now
        );
        syncUserRegionalChatRooms(db, linkedUserId);
      } else if (accountAction === 'invite') {
        const ttlSetting = db.prepare("SELECT value FROM system_settings WHERE key = 'invite_expiry_hours'").get() as { value: string } | undefined;
        const ttlHours = Math.max(12, Math.min(336, Number(ttlSetting?.value || 72) || 72));
        inviteToken = crypto.randomBytes(20).toString('hex');
        const exp = new Date(Date.now() + ttlHours * 3600000).toISOString();
        db.prepare(
          `INSERT INTO invitations (id, email, full_name, role, province_code, batch_id, personnel_id, token_hash, status, resend_count, last_sent_at, expires_at, created_by, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'undangan_terkirim', 0, ?, ?, ?, ?)`
        ).run(
          crypto.randomUUID(),
          cleanEmail,
          String(b.fullName).trim(),
          roleCodeVal,
          String(b.provinceCode),
          targetBatchId || resolveActiveDutaBatchId(db),
          id,
          sha256(inviteToken),
          now,
          exp,
          user.id,
          now
        );
      }
      db.exec('COMMIT;');
    } catch {
      db.exec('ROLLBACK;');
      res.status(500).json({ error: 'Gagal menyimpan data personel baru.' });
      return;
    }

    if (accountAction === 'create_active' && linkedUserId) {
      dispatchAutomationEvent(db, 'account.activated', linkedUserId, {
        userId: linkedUserId,
        personnelId: id,
        fullName: String(b.fullName).trim(),
        email: cleanEmail,
        role: roleCodeVal,
        provinceCode: String(b.provinceCode),
        batchId: targetBatchId || null,
      }, `acct-act:${linkedUserId}`);
    }

    if (accountAction === 'invite' && inviteToken) {
      const appUrl = (process.env.APP_URL || 'https://satu.dutapelajarberbudaya.web.id').replace(/\/$/, '');
      const provName = PROVINCE_BY_CODE.get(String(b.provinceCode))?.name ?? 'Nasional';
      await sendTransactionalEmail(db, {
        templateCode: 'undangan_akun',
        toEmail: cleanEmail,
        toName: String(b.fullName).trim(),
        role: ROLE_LABELS[roleCodeVal as RoleCode] ?? roleCodeVal,
        provinsi: provName,
        referenceCode: refNo,
        tautan: `${appUrl}/aktivasi-undangan?token=${inviteToken}`,
        tautanAktivasi: `${appUrl}/aktivasi-undangan?token=${inviteToken}`,
        fallbackSubject: `[SATU DPBI] Undangan Aktivasi Akun ${ROLE_LABELS[roleCodeVal as RoleCode] ?? roleCodeVal}`,
        fallbackBody: `Yth. ${String(b.fullName).trim()},\n\nAkun resmi Anda telah disiapkan. Aktivasi melalui tautan: ${appUrl}/aktivasi-undangan?token=${inviteToken}`,
        actorId: user.id,
        actorName: user.fullName,
      });
    }

    writeAuditLog(db, user, 'CREATE_PERSONNEL', 'personnel', refNo, 'berhasil', `Account action: ${accountAction}`);
    writeActivityTimeline(db, 'Personalia', `Personel Baru ${b.fullName}`, `${refNo} didaftarkan di ${PROVINCE_BY_CODE.get(String(b.provinceCode))?.name}.`, user.fullName, String(b.provinceCode), targetBatchId || undefined, '/personalia');
    res.status(201).json({
      ok: true,
      id,
      referenceNumber: refNo,
      memberNumber: isDutaRoleCode(roleCodeVal) ? memberNo : '',
      staffCode: !isDutaRoleCode(roleCodeVal) ? memberNo : '',
      displayCode: memberNo,
      batchId: targetBatchId,
      accountAction,
      accountStatus: accountAction === 'create_active' ? 'aktif' : accountAction === 'invite' ? 'undangan_terkirim' : 'belum_ada_akun',
      verificationStatus: initialVerifStatus,
      userId: linkedUserId,
      inviteToken: IS_DEMO_MODE && inviteToken ? inviteToken : undefined,
    });
  });

  app.get('/api/personnel/:id/history', requireAuth, requirePermission('personalia', 'view'), (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const id = String(req.params.id);
    const user = req.authUser!;
    const person = db.prepare('SELECT id, province_code FROM personnel WHERE id = ?').get(id) as { id: string; province_code: string } | undefined;
    if (!person) {
      res.status(404).json({ error: 'Personel tidak ditemukan.' });
      return;
    }
    if ((user.role === 'duta' || user.role === 'alumni') && user.personnelId !== id) {
      res.status(403).json({ error: 'Akses riwayat personel lain dibatasi.' });
      return;
    }
    if (user.role === 'koordinator_wilayah' && user.provinceCode !== person.province_code) {
      res.status(403).json({ error: 'Personel berada di luar wilayah Anda.' });
      return;
    }
    if (req.query.reveal === '1') {
      logSensitivePiiAccess(db, user, 'personnel', id, 'Membuka detail riwayat & identitas personel');
    }
    const personDetail = db.prepare('SELECT id, user_id, province_code FROM personnel WHERE id = ?').get(id) as
      | { id: string; user_id: string | null; province_code: string }
      | undefined;
    const proposals = db.prepare('SELECT id, reference_number, title, status, event_date FROM proposals WHERE applicant_personnel_id = ? ORDER BY created_at DESC LIMIT 10').all(id);
    const lkl = db.prepare('SELECT id, reference_number, activity_name, status, event_date, participant_count FROM lkl_reports WHERE submitter_personnel_id = ? ORDER BY created_at DESC LIMIT 10').all(id);
    const evaluations = db.prepare('SELECT id, total_score, evaluator_type, coaching_recommendation, evaluator_name, created_at FROM evaluations WHERE personnel_id = ? ORDER BY created_at DESC LIMIT 10').all(id);
    const positionHistory = db.prepare('SELECT * FROM org_position_history WHERE personnel_id = ? ORDER BY started_at DESC LIMIT 20').all(id);
    const certificates = (db
      .prepare(
        `SELECT od.id, od.verification_id, od.document_number, od.document_kind, od.title, od.subject,
                od.issued_date, od.status, od.revocation_reason_public, dv.verify_url
         FROM official_documents od
         LEFT JOIN document_verifications dv ON dv.document_id = od.id
         WHERE od.document_kind IN ('sertifikat', 'piagam_penghargaan')
           AND od.deleted_at IS NULL
           AND od.status IN ('diterbitkan', 'dicabut')
           AND (od.recipient_personnel_id = ? OR (? != '' AND od.owner_user_id = ?))
         ORDER BY COALESCE(od.issued_at, od.created_at) DESC LIMIT 30`
      )
      .all(id, personDetail?.user_id || '', personDetail?.user_id || '') as Record<string, unknown>[]).map((c) => ({
      id: String(c.id),
      verificationId: String(c.verification_id),
      documentNumber: c.document_number ? String(c.document_number) : null,
      documentKind: String(c.document_kind),
      title: String(c.title),
      subject: String(c.subject || ''),
      issuedDate: String(c.issued_date || ''),
      status: String(c.status),
      revocationReasonPublic: c.revocation_reason_public ? String(c.revocation_reason_public) : null,
      verifyUrl: c.verify_url ? String(c.verify_url) : `/verify/${String(c.verification_id)}`,
    }));
    res.json({ proposals, lkl, evaluations, positionHistory, certificates });
  });

  app.patch('/api/personnel/:id', requireAuth, requirePermission('personalia', 'edit'), (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const id = String(req.params.id);
    const existing = db.prepare('SELECT * FROM personnel WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Personel tidak ditemukan.' });
      return;
    }
    const user = req.authUser!;
    if (user.role === 'duta' && user.personnelId !== id) {
      res.status(403).json({ error: 'Duta hanya dapat mengubah profil pribadinya sendiri.' });
      return;
    }
    if (user.role === 'koordinator_wilayah' && user.provinceCode !== existing.province_code) {
      res.status(403).json({ error: 'Koordinator hanya dapat mengelola personel di wilayahnya.' });
      return;
    }
    const b = req.body ?? {};
    if (
      b.memberNumber !== undefined &&
      String(b.memberNumber).trim() !== '' &&
      String(b.memberNumber).trim() !== String(existing.member_number || '')
    ) {
      res.status(403).json({
        error: 'Nomor Anggota / Kode Identitas Personel bersifat permanen dan tidak dapat diubah oleh peran mana pun.',
        lockedFields: ['Nomor Anggota'],
        code: 403,
      });
      return;
    }

    const isNationalAdmin = ['super_admin', 'wakil_super_admin', 'sekretariat_nasional'].includes(user.role);
    if (!isNationalAdmin) {
      const attemptedLocked: string[] = [];
      if (b.fullName !== undefined && String(b.fullName).trim() !== String(existing.full_name)) {
        attemptedLocked.push('Nama Lengkap');
      }
      if (b.email !== undefined && String(b.email).trim().toLowerCase() !== String(existing.email).toLowerCase()) {
        attemptedLocked.push('Email');
      }
      if (b.roleCode !== undefined && String(b.roleCode) !== String(existing.role_code)) {
        attemptedLocked.push('Role Sistem');
      }
      if (attemptedLocked.length > 0) {
        res.status(403).json({
          error: `Perubahan field identitas inti (${attemptedLocked.join(', ')}) dikunci. Ajukan Permintaan Koreksi Data untuk pemeriksaan Administrator.`,
          lockedFields: attemptedLocked,
          code: 403,
        });
        return;
      }
    }

    const effectiveNextRole = isNationalAdmin && b.roleCode ? String(b.roleCode) : String(existing.role_code || 'duta');
    let nextBatchId: string | null = null;
    if (user.role !== 'duta' && b.batchId !== undefined) {
      const requested = String(b.batchId || '').trim();
      if (isDutaCohortRole(effectiveNextRole)) {
        if (requested && !db.prepare('SELECT id FROM batches WHERE id = ? LIMIT 1').get(requested)) {
          res.status(422).json({ error: 'Angkatan tujuan tidak ditemukan.' });
          return;
        }
        nextBatchId = resolveEffectiveBatchIdForRole(db, effectiveNextRole, requested);
      } else {
        nextBatchId = '';
      }
    }

    const nowIso = new Date().toISOString();
    db.prepare(
      `UPDATE personnel SET
        full_name = COALESCE(?, full_name),
        email = COALESCE(?, email),
        nickname = COALESCE(?, nickname),
        birth_place = COALESCE(?, birth_place),
        birth_date = COALESCE(?, birth_date),
        gender = COALESCE(?, gender),
        phone = COALESCE(?, phone),
        alt_phone = COALESCE(?, alt_phone),
        nik = COALESCE(?, nik),
        assignment_province_code = COALESCE(?, assignment_province_code),
        regency_code = COALESCE(?, regency_code),
        regency = COALESCE(?, regency),
        district = COALESCE(?, district),
        village = COALESCE(?, village),
        postal_code = COALESCE(?, postal_code),
        full_address = COALESCE(?, full_address),
        school_name = COALESCE(?, school_name),
        education_level = COALESCE(?, education_level),
        grade_class = COALESCE(?, grade_class),
        major = COALESCE(?, major),
        npsn = COALESCE(?, npsn),
        nisn = COALESCE(?, nisn),
        guardian_name = COALESCE(?, guardian_name),
        guardian_relation = COALESCE(?, guardian_relation),
        guardian_phone = COALESCE(?, guardian_phone),
        cultural_interests = COALESCE(?, cultural_interests),
        activity_interests = COALESCE(?, activity_interests),
        org_experience = COALESCE(?, org_experience),
        skills = COALESCE(?, skills),
        avatar_file_id = COALESCE(?, avatar_file_id),
        docs_checklist_json = COALESCE(?, docs_checklist_json),
        batch_id = COALESCE(?, batch_id),
        position_title = COALESCE(?, position_title),
        bidang = COALESCE(?, bidang),
        role_code = COALESCE(?, role_code),
        updated_at = ?
       WHERE id = ?`
    ).run(
      isNationalAdmin && b.fullName !== undefined ? String(b.fullName).trim() : null,
      isNationalAdmin && b.email !== undefined ? String(b.email).trim().toLowerCase() : null,
      b.nickname ?? null,
      b.birthPlace ?? null,
      b.birthDate ?? null,
      b.gender ?? null,
      b.phone ?? null,
      b.altPhone ?? null,
      b.nik ?? null,
      b.assignmentProvinceCode ?? null,
      b.regencyCode ?? null,
      b.regency ?? null,
      b.district ?? null,
      b.village ?? null,
      b.postalCode ?? null,
      b.fullAddress ?? null,
      b.schoolName ?? null,
      b.educationLevel ?? null,
      b.gradeClass ?? null,
      b.major ?? null,
      b.npsn ?? null,
      b.nisn ?? null,
      b.guardianName ?? null,
      b.guardianRelation ?? null,
      b.guardianPhone ?? null,
      b.culturalInterests ?? null,
      b.activityInterests ?? null,
      b.orgExperience ?? null,
      b.skills ?? null,
      b.avatarFileId ?? null,
      b.docsChecklist ? JSON.stringify(b.docsChecklist) : null,
      nextBatchId,
      user.role !== 'duta' ? (b.positionTitle ?? null) : null,
      user.role !== 'duta' ? (b.bidang ?? null) : null,
      isNationalAdmin ? (b.roleCode ?? null) : null,
      nowIso,
      id
    );
    if (isNationalAdmin && existing.user_id && (b.fullName || b.email || nextBatchId !== null || b.roleCode || b.bidang || b.assignmentProvinceCode)) {
      db.prepare('UPDATE users SET full_name = COALESCE(?, full_name), email = COALESCE(?, email) WHERE id = ?').run(
        b.fullName ? String(b.fullName).trim() : null,
        b.email ? String(b.email).trim().toLowerCase() : null,
        String(existing.user_id)
      );
      if (
        (b.roleCode && String(b.roleCode) !== String(existing.role_code)) ||
        nextBatchId !== null ||
        b.bidang ||
        b.assignmentProvinceCode
      ) {
        try {
          syncUserAndPersonnelOnRoleOrStatusChange(db, user, String(existing.user_id), {
            role: b.roleCode ? String(b.roleCode) : undefined,
            provinceCode: b.assignmentProvinceCode ? String(b.assignmentProvinceCode) : undefined,
            bidang: b.bidang ? String(b.bidang) : undefined,
            batchId: nextBatchId !== null ? nextBatchId : undefined,
            reason: String(b.batchChangeReason || b.positionChangeReason || 'Pembaruan profil personel oleh administrator'),
          });
        } catch (syncErr: any) {
          res.status(Number(syncErr?.statusCode) || 422).json({
            error: syncErr instanceof Error ? syncErr.message : 'Gagal menyinkronkan akun terkait.',
          });
          return;
        }
      }
    }
    if (nextBatchId && nextBatchId !== String(existing.batch_id)) {
      db.prepare('UPDATE personnel_batch_history SET ended_at = ? WHERE personnel_id = ? AND ended_at IS NULL').run(nowIso, id);
      db.prepare(
        `INSERT INTO personnel_batch_history (id, personnel_id, from_batch_id, to_batch_id, role_in_batch, action, reason, actor_name, started_at, created_at)
         VALUES (?, ?, ?, ?, ?, 'TRANSFER', ?, ?, ?, ?)`
      ).run(
        crypto.randomUUID(),
        id,
        existing.batch_id ? String(existing.batch_id) : null,
        nextBatchId,
        effectiveNextRole,
        String(b.batchChangeReason || `Pemindahan dari ${String(existing.batch_id)} ke ${nextBatchId}`),
        user.fullName,
        nowIso,
        nowIso
      );
    }
    if (user.role !== 'duta' && (b.positionTitle || b.bidang) && (b.positionTitle !== existing.position_title || b.bidang !== existing.bidang)) {
      db.prepare('UPDATE org_position_history SET ended_at = ? WHERE personnel_id = ? AND ended_at IS NULL').run(nowIso, id);
      db.prepare(
        `INSERT INTO org_position_history (id, position_id, position_title, personnel_id, holder_name, bidang, province_code, sk_number, started_at, ended_at, change_reason, actor_name, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, NULL, ?, ?, ?)`
      ).run(
        crypto.randomUUID(),
        `pers-pos-${id}`,
        String(b.positionTitle || existing.position_title || 'Duta Pelajar Berbudaya'),
        id,
        String(b.fullName || existing.full_name),
        String(b.bidang || existing.bidang || 'Kebudayaan'),
        String(existing.province_code),
        nowIso,
        String(b.positionChangeReason || 'Pembaruan jabatan pada profil personel'),
        user.fullName,
        nowIso
      );
    }
    writeAuditLog(db, user, 'UPDATE_PERSONNEL', 'personnel', String(existing.reference_number));
    res.json({ ok: true });
  });

  // ==================== DATA CORRECTION REQUESTS (CORE IDENTITY LOCK) ====================
  app.get('/api/data-correction-requests', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const isNationalAdmin = ['super_admin', 'wakil_super_admin', 'sekretariat_nasional'].includes(user.role);
    let sql = `SELECT r.*, p.full_name AS personnel_name, p.province_code AS p_prov
               FROM data_correction_requests r
               LEFT JOIN personnel p ON p.id = r.personnel_id
               WHERE 1=1`;
    const params: string[] = [];
    if (!isNationalAdmin) {
      if (user.role === 'koordinator_wilayah' && user.provinceCode) {
        sql += ' AND (r.requester_user_id = ? OR p.province_code = ?)';
        params.push(user.id, user.provinceCode);
      } else {
        sql += ' AND r.requester_user_id = ?';
        params.push(user.id);
      }
    }
    sql += ' ORDER BY r.created_at DESC LIMIT 80';
    const rows = db.prepare(sql).all(...params) as Record<string, unknown>[];
    res.json({
      requests: rows.map((r) => ({
        id: String(r.id),
        personnelId: String(r.personnel_id),
        personnelName: r.personnel_name ? String(r.personnel_name) : 'Personel DPBI',
        requesterUserId: String(r.requester_user_id),
        requesterName: String(r.requester_name),
        fieldName: String(r.field_name),
        currentValue: String(r.current_value),
        requestedValue: String(r.requested_value),
        reason: String(r.reason),
        evidenceFileId: r.evidence_file_id ? String(r.evidence_file_id) : null,
        status: String(r.status),
        decidedBy: r.decided_by ? String(r.decided_by) : null,
        decisionNote: r.decision_note ? String(r.decision_note) : null,
        decidedAt: r.decided_at ? String(r.decided_at) : null,
        createdAt: String(r.created_at),
      })),
    });
  });

  app.post('/api/data-correction-requests', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const b = req.body ?? {};
    const targetPersId = String(b.personnelId || user.personnelId || '').trim();
    const fieldName = String(b.fieldName || '').trim();
    const requestedValue = String(b.requestedValue || '').trim();
    const reason = String(b.reason || '').trim();

    if (!targetPersId || !['full_name', 'email', 'province_code', 'position_title', 'school_name'].includes(fieldName)) {
      res.status(422).json({ error: 'Target personel dan kolom data koreksi tidak valid.' });
      return;
    }
    if (!requestedValue || reason.length < 6) {
      res.status(422).json({ error: 'Nilai usulan baru dan alasan pengajuan koreksi minimal 6 karakter wajib diisi.' });
      return;
    }
    const pers = db.prepare('SELECT * FROM personnel WHERE id = ?').get(targetPersId) as Record<string, unknown> | undefined;
    if (!pers) {
      res.status(404).json({ error: 'Data personel tidak ditemukan.' });
      return;
    }
    const isNationalAdmin = ['super_admin', 'wakil_super_admin', 'sekretariat_nasional'].includes(user.role);
    if (!isNationalAdmin && user.personnelId !== targetPersId && !(user.role === 'koordinator_wilayah' && user.provinceCode === String(pers.province_code))) {
      res.status(403).json({ error: 'Anda tidak berwenang mengajukan koreksi data untuk personel ini.' });
      return;
    }

    const currentValue = String(pers[fieldName] ?? '');
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO data_correction_requests (id, personnel_id, requester_user_id, requester_name, field_name, current_value, requested_value, reason, evidence_file_id, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'menunggu', ?)`
    ).run(id, targetPersId, user.id, user.fullName, fieldName, currentValue, requestedValue, reason, b.evidenceFileId ? String(b.evidenceFileId) : null, now);

    writeAuditLog(db, user, 'CREATE_DATA_CORRECTION_REQUEST', 'data_correction_request', id, 'berhasil', `${fieldName}: ${requestedValue}`);
    res.status(201).json({ ok: true, id });
  });

  app.post('/api/data-correction-requests/:id/decide', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    if (!['super_admin', 'wakil_super_admin', 'sekretariat_nasional'].includes(user.role)) {
      res.status(403).json({ error: 'Hanya Super Admin / Sekretariat Nasional yang dapat menyetujui koreksi data inti.' });
      return;
    }
    const id = String(req.params.id);
    const reqRow = db.prepare('SELECT * FROM data_correction_requests WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!reqRow) {
      res.status(404).json({ error: 'Permintaan koreksi data tidak ditemukan.' });
      return;
    }
    if (String(reqRow.status) !== 'menunggu') {
      res.status(409).json({ error: 'Permintaan koreksi data ini sudah diproses.' });
      return;
    }
    const decision = String(req.body?.decision || '');
    const note = String(req.body?.note || '').trim();
    if (!['disetujui', 'ditolak'].includes(decision)) {
      res.status(422).json({ error: 'Keputusan harus disetujui atau ditolak.' });
      return;
    }
    const now = new Date().toISOString();
    const fieldName = String(reqRow.field_name);
    const newVal = String(reqRow.requested_value);
    const persId = String(reqRow.personnel_id);

    db.exec('BEGIN IMMEDIATE;');
    try {
      db.prepare('UPDATE data_correction_requests SET status = ?, decided_by = ?, decision_note = ?, decided_at = ? WHERE id = ?').run(
        decision,
        user.fullName,
        note || (decision === 'disetujui' ? 'Disetujui Administrator Nasional' : 'Ditolak'),
        now,
        id
      );

      if (decision === 'disetujui') {
        const colAllowed = ['full_name', 'email', 'province_code', 'position_title', 'school_name'];
        if (colAllowed.includes(fieldName)) {
          const sanitizedVal = fieldName === 'email' ? newVal.toLowerCase() : newVal;
          db.prepare(`UPDATE personnel SET ${fieldName} = ?, updated_at = ? WHERE id = ?`).run(sanitizedVal, now, persId);
          const pers = db.prepare('SELECT user_id FROM personnel WHERE id = ?').get(persId) as { user_id: string | null } | undefined;
          if (pers?.user_id && ['full_name', 'email', 'province_code'].includes(fieldName)) {
            db.prepare(`UPDATE users SET ${fieldName} = ? WHERE id = ?`).run(sanitizedVal, pers.user_id);
          }
        }
      }
      db.exec('COMMIT;');
    } catch {
      db.exec('ROLLBACK;');
      res.status(500).json({ error: 'Gagal memproses keputusan koreksi data.' });
      return;
    }

    createNotificationIdempotent(db, {
      userId: String(reqRow.requester_user_id),
      title: `Koreksi Data ${decision === 'disetujui' ? 'Disetujui' : 'Ditolak'}`,
      message: `Usulan perubahan ${fieldName} menjadi "${newVal}" ${decision}.`,
      category: 'Personalia',
      targetPath: '/personalia',
      eventKey: `corr:${id}`,
    });
    writeAuditLog(db, user, 'DECIDE_DATA_CORRECTION_REQUEST', 'data_correction_request', id, 'berhasil', `${decision} (${fieldName})`);
    res.json({ ok: true, status: decision });
  });

  app.post('/api/personnel/:id/verify', requireAuth, requirePermission('personalia', 'review'), (req: AuthenticatedRequest, res: Response) => {
    const { status, note } = req.body ?? {};
    const validStatuses = ['terverifikasi', 'perlu_perbaikan', 'tidak_valid', 'menunggu_verifikasi'];
    if (!validStatuses.includes(String(status))) {
      res.status(422).json({ error: 'Status verifikasi tidak valid.' });
      return;
    }
    const db = getDb();
    const existing = db.prepare('SELECT * FROM personnel WHERE id = ?').get(String(req.params.id)) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Personel tidak ditemukan.' });
      return;
    }
    const user = req.authUser!;
    if (user.role === 'koordinator_wilayah' && user.provinceCode !== String(existing.province_code)) {
      writeAuditLog(db, user, 'ACCESS_DENIED_IDOR', 'personnel', String(existing.reference_number), 'ditolak', 'Koordinator mencoba verifikasi personel luar provinsi');
      res.status(403).json({ error: 'Koordinator hanya dapat memverifikasi personel di wilayahnya sendiri.' });
      return;
    }
    if (status === 'terverifikasi') {
      const docs = JSON.parse(String(existing.docs_checklist_json || '{}')) as Record<string, boolean>;
      const reqRows = db
        .prepare('SELECT doc_key, label, is_required FROM role_document_requirements WHERE role_code = ? ORDER BY sort_order ASC')
        .all(String(existing.role_code || 'duta')) as { doc_key: string; label: string; is_required: number }[];
      const uploadedRows = db
        .prepare('SELECT doc_key, verification_status, file_id, drive_url, expires_at FROM personnel_documents WHERE personnel_id = ?')
        .all(String(existing.id)) as { doc_key: string; verification_status: string; file_id: string | null; drive_url: string | null; expires_at: string | null }[];
      const labelByKey = new Map(reqRows.map((r) => [r.doc_key, r.label]));
      const evalRes = evaluatePersonnelVerificationStatus(
        reqRows.map((r) => ({ docKey: r.doc_key, label: r.label, isRequired: Number(r.is_required) === 1 })),
        uploadedRows.map((d) => ({ docKey: d.doc_key, status: d.verification_status, fileId: d.file_id, driveUrl: d.drive_url, expiresAt: d.expires_at })),
        docs
      );
      if (evalRes.missingRequiredKeys.length > 0 && evalRes.recommendedStatus === 'belum_lengkap') {
        const missingLabels = evalRes.missingRequiredKeys.map((k) => labelByKey.get(k) || k);
        res.status(422).json({
          error: `Tidak dapat memverifikasi sebelum dokumen wajib (${missingLabels.join(', ')}) dilengkapi atau dicentang.`,
        });
        return;
      }
      if (evalRes.recommendedStatus === 'tidak_valid' || evalRes.recommendedStatus === 'perlu_perbaikan') {
        res.status(422).json({
          error: 'Masih ada dokumen berstatus tidak valid atau perlu perbaikan. Perbarui dokumen terkait terlebih dahulu.',
        });
        return;
      }
    }
    db.prepare('UPDATE personnel SET verification_status = ?, verification_note = ?, updated_at = ? WHERE id = ?').run(
      String(status),
      String(note || ''),
      new Date().toISOString(),
      String(existing.id)
    );
    dispatchAutomationEvent(db, 'document.reviewed', String(existing.id), {
      personnelId: String(existing.id),
      userId: existing.user_id ? String(existing.user_id) : null,
      fullName: String(existing.full_name),
      status: String(status),
      note: String(note || ''),
      reviewer: user.fullName,
    }, `pers-verify:${String(existing.id)}:${String(status)}:${new Date().toISOString().slice(0, 16)}`);
    writeAuditLog(db, user, 'VERIFY_PERSONNEL', 'personnel', String(existing.reference_number), 'berhasil', `${status}: ${note || ''}`);
    res.json({ ok: true });
  });

  // Configurable Role Document Requirements & Per-Person Document Uploads
  app.get('/api/role-document-requirements', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const roleCode = req.query.roleCode ? String(req.query.roleCode).trim() : null;
    const rows = (
      roleCode
        ? db.prepare('SELECT * FROM role_document_requirements WHERE role_code = ? ORDER BY sort_order ASC, label ASC').all(roleCode)
        : db.prepare('SELECT * FROM role_document_requirements ORDER BY role_code ASC, sort_order ASC, label ASC').all()
    ) as Record<string, unknown>[];
    res.json({
      requirements: rows.map((r) => ({
        id: String(r.id),
        roleCode: String(r.role_code),
        docKey: String(r.doc_key),
        label: String(r.label),
        description: String(r.description || ''),
        category: String(r.category || 'umum'),
        isRequired: Number(r.is_required) === 1,
        allowedFormats: String(r.allowed_formats || 'PDF / JPG / PNG / Google Drive'),
        allowedExtensions: String(r.allowed_extensions || 'pdf,jpg,jpeg,png,webp'),
        maxSizeMb: Number(r.max_size_mb || 15),
        hasExpiry: Number(r.has_expiry || 0) === 1,
        expiresDays: r.expires_days ? Number(r.expires_days) : null,
        allowDriveLink: Number(r.allow_drive_link) === 1,
        sortOrder: Number(r.sort_order ?? 10),
      })),
    });
  });

  app.put('/api/role-document-requirements/:roleCode', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!['super_admin', 'wakil_super_admin', 'sekretariat_nasional'].includes(user.role)) {
      res.status(403).json({ error: 'Hanya Super Admin atau Sekretariat Nasional yang dapat mengatur persyaratan dokumen peran.' });
      return;
    }
    const roleCode = String(req.params.roleCode || '').trim() as RoleCode;
    if (!ROLE_LABELS[roleCode]) {
      res.status(422).json({ error: 'Kode peran tidak valid.' });
      return;
    }
    const items = Array.isArray(req.body?.requirements) ? (req.body.requirements as Array<Record<string, unknown>>) : null;
    if (!items) {
      res.status(422).json({ error: 'Daftar persyaratan dokumen wajib dikirimkan dalam bentuk array.' });
      return;
    }
    const db = getDb();
    const now = new Date().toISOString();
    const sanitized = items
      .map((it, idx) => {
        const docKey = String(it.docKey || '').trim().replace(/[^a-zA-Z0-9_-]/g, '_');
        const label = String(it.label || '').trim();
        if (!docKey || !label) return null;
        return {
          docKey,
          label,
          description: String(it.description || '').trim(),
          category: String(it.category || 'umum').trim() || 'umum',
          isRequired: it.isRequired === false ? 0 : 1,
          allowedFormats: String(it.allowedFormats || 'PDF / JPG / PNG / Google Drive'),
          allowedExtensions: String(it.allowedExtensions || 'pdf,jpg,jpeg,png,webp').toLowerCase(),
          maxSizeMb: Math.max(1, Math.min(50, Number(it.maxSizeMb || 15) || 15)),
          hasExpiry: it.hasExpiry ? 1 : 0,
          expiresDays: it.expiresDays ? Number(it.expiresDays) : null,
          allowDriveLink: it.allowDriveLink === false ? 0 : 1,
          sortOrder: Number.isFinite(Number(it.sortOrder)) ? Number(it.sortOrder) : (idx + 1) * 10,
        };
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x));

    db.exec('BEGIN IMMEDIATE;');
    try {
      const keepKeys = new Set(sanitized.map((s) => s.docKey));
      const existingRows = db
        .prepare('SELECT id, doc_key FROM role_document_requirements WHERE role_code = ?')
        .all(roleCode) as { id: string; doc_key: string }[];
      for (const er of existingRows) {
        if (!keepKeys.has(er.doc_key)) {
          db.prepare('DELETE FROM role_document_requirements WHERE id = ?').run(er.id);
        }
      }
      const upsert = db.prepare(
        `INSERT INTO role_document_requirements
         (id, role_code, doc_key, label, description, category, is_required, allowed_formats, allowed_extensions, max_size_mb, has_expiry, expires_days, allow_drive_link, sort_order, updated_by, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(role_code, doc_key) DO UPDATE SET
           label = excluded.label,
           description = excluded.description,
           category = excluded.category,
           is_required = excluded.is_required,
           allowed_formats = excluded.allowed_formats,
           allowed_extensions = excluded.allowed_extensions,
           max_size_mb = excluded.max_size_mb,
           has_expiry = excluded.has_expiry,
           expires_days = excluded.expires_days,
           allow_drive_link = excluded.allow_drive_link,
           sort_order = excluded.sort_order,
           updated_by = excluded.updated_by,
           updated_at = excluded.updated_at`
      );
      for (const it of sanitized) {
        upsert.run(
          `req-${roleCode}-${it.docKey}`,
          roleCode,
          it.docKey,
          it.label,
          it.description,
          it.category,
          it.isRequired,
          it.allowedFormats,
          it.allowedExtensions,
          it.maxSizeMb,
          it.hasExpiry,
          it.expiresDays,
          it.allowDriveLink,
          it.sortOrder,
          user.fullName,
          now
        );
      }
      db.exec('COMMIT;');
    } catch {
      db.exec('ROLLBACK;');
      res.status(500).json({ error: 'Gagal menyimpan konfigurasi persyaratan dokumen peran.' });
      return;
    }
    writeAuditLog(db, user, 'UPDATE_ROLE_DOCUMENT_REQUIREMENTS', 'role_document_requirements', roleCode, 'berhasil', `Total item: ${sanitized.length}`);
    const saved = db.prepare('SELECT * FROM role_document_requirements WHERE role_code = ? ORDER BY sort_order ASC').all(roleCode) as Record<string, unknown>[];
    res.json({
      ok: true,
      requirements: saved.map((r) => ({
        id: String(r.id),
        roleCode: String(r.role_code),
        docKey: String(r.doc_key),
        label: String(r.label),
        description: String(r.description || ''),
        category: String(r.category || 'umum'),
        isRequired: Number(r.is_required) === 1,
        allowedFormats: String(r.allowed_formats || 'PDF / JPG / PNG / Google Drive'),
        allowedExtensions: String(r.allowed_extensions || 'pdf,jpg,jpeg,png,webp'),
        maxSizeMb: Number(r.max_size_mb || 15),
        hasExpiry: Number(r.has_expiry || 0) === 1,
        expiresDays: r.expires_days ? Number(r.expires_days) : null,
        allowDriveLink: Number(r.allow_drive_link) === 1,
        sortOrder: Number(r.sort_order ?? 10),
      })),
    });
  });

  app.get('/api/personnel/:id/documents', requireAuth, requirePermission('personalia', 'view'), (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const persId = String(req.params.id);
    const person = db.prepare('SELECT id, role_code, province_code FROM personnel WHERE id = ?').get(persId) as
      | { id: string; role_code: string; province_code: string }
      | undefined;
    if (!person) {
      res.status(404).json({ error: 'Personel tidak ditemukan.' });
      return;
    }
    if ((user.role === 'duta' || user.role === 'alumni') && user.personnelId !== persId) {
      res.status(403).json({ error: 'Akses berkas personel lain dibatasi.' });
      return;
    }
    if (user.role === 'koordinator_wilayah' && user.provinceCode !== person.province_code) {
      res.status(403).json({ error: 'Personel berada di luar wilayah Koordinator Anda.' });
      return;
    }
    const reqRows = db
      .prepare('SELECT * FROM role_document_requirements WHERE role_code = ? ORDER BY sort_order ASC, label ASC')
      .all(person.role_code || 'duta') as Record<string, unknown>[];
    const docRows = db
      .prepare('SELECT * FROM personnel_documents WHERE personnel_id = ? ORDER BY updated_at DESC')
      .all(persId) as Record<string, unknown>[];

    res.json({
      requirements: reqRows.map((r) => ({
        id: String(r.id),
        roleCode: String(r.role_code),
        docKey: String(r.doc_key),
        label: String(r.label),
        description: String(r.description || ''),
        category: String(r.category || 'umum'),
        isRequired: Number(r.is_required) === 1,
        allowedFormats: String(r.allowed_formats || 'PDF / JPG / PNG / Google Drive'),
        allowedExtensions: String(r.allowed_extensions || 'pdf,jpg,jpeg,png,webp'),
        maxSizeMb: Number(r.max_size_mb || 15),
        hasExpiry: Number(r.has_expiry || 0) === 1,
        expiresDays: r.expires_days ? Number(r.expires_days) : null,
        allowDriveLink: Number(r.allow_drive_link) === 1,
        sortOrder: Number(r.sort_order ?? 10),
      })),
      documents: docRows.map((d) => ({
        id: String(d.id),
        personnelId: String(d.personnel_id),
        roleCode: String(d.role_code),
        docKey: String(d.doc_key),
        label: String(d.label),
        sourceType: String(d.source_type) as 'file' | 'drive',
        fileId: d.file_id ? String(d.file_id) : null,
        fileName: d.file_name ? String(d.file_name) : null,
        mimeType: d.mime_type ? String(d.mime_type) : null,
        driveUrl: d.drive_url ? String(d.drive_url) : null,
        driveAccessConfirmed: Number(d.drive_access_confirmed) === 1,
        verificationStatus: String(d.verification_status),
        verificationNote: d.verification_note ? String(d.verification_note) : null,
        verifiedBy: d.verified_by ? String(d.verified_by) : null,
        verifiedAt: d.verified_at ? String(d.verified_at) : null,
        versionNumber: Number(d.version_number || 1),
        expiresAt: d.expires_at ? String(d.expires_at) : null,
        uploadedBy: String(d.uploaded_by),
        createdAt: String(d.created_at),
        updatedAt: String(d.updated_at),
      })),
    });
  });

  app.post('/api/personnel/:id/documents', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const persId = String(req.params.id);
    const person = db.prepare('SELECT id, reference_number, role_code, province_code, verification_status, docs_checklist_json FROM personnel WHERE id = ?').get(persId) as
      | { id: string; reference_number: string; role_code: string; province_code: string; verification_status: string; docs_checklist_json: string }
      | undefined;
    if (!person) {
      res.status(404).json({ error: 'Personel tidak ditemukan.' });
      return;
    }
    const isOwner = user.personnelId === persId;
    const isAdminOrKorwil =
      ['super_admin', 'wakil_super_admin', 'sekretariat_nasional', 'pengurus_nasional'].includes(user.role) ||
      (user.role === 'koordinator_wilayah' && user.provinceCode === person.province_code);
    if (!isOwner && !isAdminOrKorwil) {
      res.status(403).json({ error: 'Anda tidak memiliki izin mengunggah dokumen untuk personel ini.' });
      return;
    }

    const { docKey, label, sourceType = 'file', fileId, fileName, mimeType, driveUrl, driveAccessConfirmed, expiresAt } = req.body ?? {};
    const cleanKey = String(docKey || '').trim();
    const cleanLabel = String(label || cleanKey).trim();
    if (!cleanKey || !cleanLabel) {
      res.status(422).json({ error: 'Kunci dan label dokumen wajib diisi.' });
      return;
    }
    const src = sourceType === 'drive' ? 'drive' : 'file';
    let normalizedDriveUrl: string | null = null;
    if (src === 'drive') {
      const rawUrl = String(driveUrl || '').trim();
      try {
        const u = new URL(rawUrl);
        if (u.protocol !== 'https:' || !['drive.google.com', 'docs.google.com'].includes(u.hostname.toLowerCase())) {
          res.status(422).json({ error: 'Hanya tautan HTTPS resmi Google Drive (drive.google.com / docs.google.com) yang diizinkan.' });
          return;
        }
        normalizedDriveUrl = u.toString();
      } catch {
        res.status(422).json({ error: 'Format tautan Google Drive tidak valid.' });
        return;
      }
      if (!driveAccessConfirmed) {
        res.status(422).json({ error: 'Centang konfirmasi bahwa tautan Google Drive sudah disetel "Siapa saja yang memiliki link dapat melihat".' });
        return;
      }
    } else {
      if (!fileId || !db.prepare('SELECT id FROM stored_files WHERE id = ?').get(String(fileId))) {
        res.status(422).json({ error: 'Berkas unggahan belum valid atau tidak ditemukan.' });
        return;
      }
    }

    const now = new Date().toISOString();
    const existingDoc = db
      .prepare('SELECT id, version_number FROM personnel_documents WHERE personnel_id = ? AND doc_key = ? LIMIT 1')
      .get(persId, cleanKey) as { id: string; version_number?: number } | undefined;
    const docId = existingDoc?.id || crypto.randomUUID();
    const nextVersion = existingDoc ? Number(existingDoc.version_number || 1) + 1 : 1;
    const finalFileId = src === 'file' ? String(fileId) : null;
    const finalFileName = src === 'file' ? String(fileName || 'dokumen') : null;
    const finalMime = src === 'file' ? String(mimeType || 'application/octet-stream') : null;
    const cleanExpiresAt = expiresAt ? String(expiresAt).trim() : null;

    if (existingDoc) {
      db.prepare(
        `UPDATE personnel_documents SET
          label = ?, source_type = ?, file_id = ?, file_name = ?, mime_type = ?, drive_url = ?,
          drive_access_confirmed = ?, verification_status = 'menunggu_verifikasi', verification_note = NULL,
          verified_by = NULL, verified_at = NULL, version_number = ?, expires_at = COALESCE(?, expires_at),
          uploaded_by = ?, updated_at = ?
         WHERE id = ?`
      ).run(
        cleanLabel,
        src,
        finalFileId,
        finalFileName,
        finalMime,
        normalizedDriveUrl,
        src === 'drive' && driveAccessConfirmed ? 1 : 0,
        nextVersion,
        cleanExpiresAt,
        user.fullName,
        now,
        docId
      );
    } else {
      db.prepare(
        `INSERT INTO personnel_documents (
          id, personnel_id, role_code, doc_key, label, source_type, file_id, file_name, mime_type,
          drive_url, drive_access_confirmed, verification_status, version_number, expires_at, uploaded_by, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'menunggu_verifikasi', 1, ?, ?, ?, ?)`
      ).run(
        docId,
        persId,
        person.role_code || 'duta',
        cleanKey,
        cleanLabel,
        src,
        finalFileId,
        finalFileName,
        finalMime,
        normalizedDriveUrl,
        src === 'drive' && driveAccessConfirmed ? 1 : 0,
        cleanExpiresAt,
        user.fullName,
        now,
        now
      );
    }

    db.prepare(
      `INSERT INTO personnel_document_versions (
        id, document_id, personnel_id, doc_key, version_number, source_type, file_id, file_name, drive_url,
        uploaded_by_id, uploaded_by_name, note, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Pembaruan dokumen personel', ?)`
    ).run(
      crypto.randomUUID(),
      docId,
      persId,
      cleanKey,
      nextVersion,
      src,
      finalFileId,
      finalFileName || '',
      normalizedDriveUrl || '',
      user.id,
      user.fullName,
      now
    );

    // Keep docs_checklist_json in sync for core boolean keys & move belum_lengkap -> menunggu_verifikasi
    try {
      const checklist = JSON.parse(String(person.docs_checklist_json || '{}')) as Record<string, boolean>;
      if (['pasFoto', 'kartuPelajar', 'suratSekolah', 'izinWali', 'suratKesediaan'].includes(cleanKey)) {
        checklist[cleanKey] = true;
      }
      const nextPersVer = person.verification_status === 'belum_lengkap' || person.verification_status === 'perlu_perbaikan'
        ? 'menunggu_verifikasi'
        : person.verification_status;
      db.prepare('UPDATE personnel SET docs_checklist_json = ?, verification_status = ?, updated_at = ? WHERE id = ?').run(
        JSON.stringify(checklist),
        nextPersVer,
        now,
        persId
      );
    } catch {
      // Ignore parse error
    }

    writeAuditLog(db, user, 'UPLOAD_PERSONNEL_DOCUMENT', 'personnel_document', docId, 'berhasil', `${person.reference_number}: ${cleanKey} v${nextVersion} (${src})`);
    res.status(201).json({ ok: true, id: docId, versionNumber: nextVersion });
  });

  app.patch('/api/personnel/:id/documents/:docId/verify', requireAuth, requirePermission('personalia', 'review'), (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const persId = String(req.params.id);
    const docId = String(req.params.docId);
    const { status, note } = req.body ?? {};
    const validStatuses = ['terverifikasi', 'perlu_perbaikan', 'tidak_valid', 'menunggu_verifikasi'];
    if (!validStatuses.includes(String(status))) {
      res.status(422).json({ error: 'Status verifikasi dokumen tidak valid.' });
      return;
    }
    const person = db.prepare('SELECT id, user_id, full_name, role_code, province_code, docs_checklist_json FROM personnel WHERE id = ?').get(persId) as
      | { id: string; user_id: string | null; full_name: string; role_code: string; province_code: string; docs_checklist_json: string }
      | undefined;
    if (!person) {
      res.status(404).json({ error: 'Personel tidak ditemukan.' });
      return;
    }
    if (user.role === 'koordinator_wilayah' && user.provinceCode !== person.province_code) {
      res.status(403).json({ error: 'Koordinator hanya dapat memverifikasi dokumen personel di wilayahnya.' });
      return;
    }
    const doc = db.prepare('SELECT id, doc_key, label FROM personnel_documents WHERE id = ? AND personnel_id = ?').get(docId, persId) as
      | { id: string; doc_key: string; label: string }
      | undefined;
    if (!doc) {
      res.status(404).json({ error: 'Dokumen personel tidak ditemukan.' });
      return;
    }
    if ((status === 'perlu_revisi' || status === 'ditolak') && String(note || '').trim().length < 4) {
      res.status(422).json({ error: 'Catatan revisi/penolakan minimal 4 karakter wajib diisi.' });
      return;
    }
    const now = new Date().toISOString();
    const cleanNote = String(note || '').trim();
    const revReason = status === 'perlu_revisi' || status === 'ditolak' ? cleanNote : null;
    db.prepare(
      `UPDATE personnel_documents
       SET verification_status = ?, verification_note = ?, revision_requested_reason = ?, verified_by = ?, verified_by_id = ?, verified_at = ?, updated_at = ?
       WHERE id = ?`
    ).run(String(status), cleanNote || null, revReason, user.fullName, user.id, now, now, docId);

    const reqRows = db
      .prepare('SELECT doc_key, label, is_required FROM role_document_requirements WHERE role_code = ?')
      .all(person.role_code || 'duta') as { doc_key: string; label: string; is_required: number }[];
    const docRows = db
      .prepare('SELECT doc_key, verification_status, file_id, drive_url, expires_at FROM personnel_documents WHERE personnel_id = ?')
      .all(persId) as { doc_key: string; verification_status: string; file_id: string | null; drive_url: string | null; expires_at: string | null }[];
    const checklist = (() => {
      try {
        return JSON.parse(String(person.docs_checklist_json || '{}')) as Record<string, boolean>;
      } catch {
        return {};
      }
    })();
    const evalRes = evaluatePersonnelVerificationStatus(
      reqRows.map((r) => ({ docKey: r.doc_key, label: r.label, isRequired: Number(r.is_required) === 1 })),
      docRows.map((d) => ({ docKey: d.doc_key, status: d.verification_status, fileId: d.file_id, driveUrl: d.drive_url, expiresAt: d.expires_at })),
      checklist
    );
    db.prepare('UPDATE personnel SET verification_status = ?, updated_at = ? WHERE id = ?').run(evalRes.recommendedStatus, now, persId);

    dispatchAutomationEvent(db, 'document.reviewed', docId, {
      docId,
      personnelId: persId,
      userId: person.user_id,
      fullName: person.full_name,
      docLabel: doc.label,
      status: String(status),
      note: String(note || ''),
      reviewer: user.fullName,
    }, `doc-verify:${docId}:${String(status)}:${now.slice(0, 16)}`);

    writeAuditLog(db, user, 'VERIFY_PERSONNEL_DOCUMENT', 'personnel_document', docId, 'berhasil', `${status}: ${note || ''}`);
    res.json({ ok: true, personnelVerificationStatus: evalRes.recommendedStatus });
  });

  app.post('/api/invitations/batch-dispatch', requireAuth, requirePermission('personalia', 'create'), async (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const limit = Math.min(100, Math.max(1, Number(req.body?.limit || 50)));
    const targetIds = Array.isArray(req.body?.invitationIds)
      ? req.body.invitationIds.map((x: unknown) => String(x)).filter(Boolean)
      : null;

    let sql = "SELECT * FROM invitations WHERE status = 'siap_diundang'";
    const params: string[] = [];
    if (user.role === 'koordinator_wilayah' && user.provinceCode) {
      sql += ' AND province_code = ?';
      params.push(user.provinceCode);
    }
    if (targetIds && targetIds.length > 0) {
      sql += ` AND id IN (${targetIds.map(() => '?').join(',')})`;
      params.push(...targetIds);
    }
    sql += ` ORDER BY created_at ASC LIMIT ${limit}`;

    const rows = db.prepare(sql).all(...params) as Record<string, unknown>[];
    if (rows.length === 0) {
      res.json({ ok: true, dispatchedCount: 0, failedCount: 0 });
      return;
    }
    const appUrl = (process.env.APP_URL || 'https://satu.dutapelajarberbudaya.web.id').replace(/\/$/, '');
    const now = new Date().toISOString();
    let dispatchedCount = 0;
    let failedCount = 0;
    for (const inv of rows) {
      const rawToken = crypto.randomBytes(20).toString('hex');
      const exp = new Date(Date.now() + 72 * 3600000).toISOString();
      const mailRes = await sendTransactionalEmail(db, {
        templateCode: 'undangan_akun',
        toEmail: String(inv.email),
        toName: String(inv.full_name),
        role: ROLE_LABELS[String(inv.role) as RoleCode] ?? String(inv.role),
        provinsi: PROVINCE_BY_CODE.get(String(inv.province_code || ''))?.name ?? 'Nasional',
        tautan: `${appUrl}/aktivasi-undangan?token=${rawToken}`,
        tautanAktivasi: `${appUrl}/aktivasi-undangan?token=${rawToken}`,
        fallbackSubject: '[SATU DPBI] Undangan Aktivasi Akun Resmi',
        fallbackBody: `Yth. ${String(inv.full_name)},\n\nSilakan aktivasi akun Anda melalui tautan: ${appUrl}/aktivasi-undangan?token=${rawToken}`,
        actorId: user.id,
        actorName: user.fullName,
      });
      if (mailRes.status === 'gagal') {
        failedCount += 1;
        db.prepare(
          'UPDATE invitations SET token_hash = ?, delivery_status = ?, last_error = ?, last_sent_at = ?, expires_at = ? WHERE id = ?'
        ).run(sha256(rawToken), 'gagal', mailRes.error || 'Pengiriman gagal.', now, exp, String(inv.id));
      } else {
        dispatchedCount += 1;
        db.prepare(
          "UPDATE invitations SET token_hash = ?, status = 'undangan_terkirim', delivery_status = ?, last_error = NULL, last_sent_at = ?, expires_at = ? WHERE id = ?"
        ).run(sha256(rawToken), mailRes.status, now, exp, String(inv.id));
      }
    }
    writeAuditLog(db, user, 'BATCH_DISPATCH_INVITATIONS', 'invitation', 'batch', 'berhasil', `Terkirim: ${dispatchedCount}, Gagal: ${failedCount}`);
    res.json({ ok: true, dispatchedCount, failedCount });
  });

  app.post('/api/personnel/:id/archive', requireAuth, requirePermission('personalia', 'edit'), (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    if (user.role === 'duta' || user.role === 'alumni') {
      res.status(403).json({ error: 'Hanya Koordinator atau Pengelola Nasional yang dapat mengarsipkan data personel.' });
      return;
    }
    const id = String(req.params.id);
    const existing = db.prepare('SELECT * FROM personnel WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Personel tidak ditemukan.' });
      return;
    }
    if (user.role === 'koordinator_wilayah' && user.provinceCode !== String(existing.province_code)) {
      res.status(403).json({ error: 'Koordinator hanya dapat mengarsipkan personel di provinsinya.' });
      return;
    }
    if (existing.archived_at) {
      res.status(409).json({ error: 'Personel ini sudah berstatus arsip.' });
      return;
    }
    const reason = String(req.body?.reason || 'Diarsipkan dari direktori aktif operasional').trim();
    const now = new Date().toISOString();
    db.prepare(
      "UPDATE personnel SET personnel_status = 'diarsipkan', archived_at = ?, archived_reason = ?, archived_by = ?, updated_at = ? WHERE id = ?"
    ).run(now, reason, user.fullName, now, id);
    writeAuditLog(db, user, 'ARCHIVE_PERSONNEL', 'personnel', String(existing.reference_number), 'berhasil', reason);
    res.json({ ok: true, archivedAt: now });
  });

  app.post('/api/personnel/:id/restore', requireAuth, requirePermission('personalia', 'edit'), (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    if (user.role === 'duta' || user.role === 'alumni') {
      res.status(403).json({ error: 'Hanya Koordinator atau Pengelola Nasional yang dapat memulihkan arsip personel.' });
      return;
    }
    const id = String(req.params.id);
    const existing = db.prepare('SELECT * FROM personnel WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Personel tidak ditemukan.' });
      return;
    }
    if (user.role === 'koordinator_wilayah' && user.provinceCode !== String(existing.province_code)) {
      res.status(403).json({ error: 'Koordinator hanya dapat memulihkan personel di provinsinya.' });
      return;
    }
    const now = new Date().toISOString();
    db.prepare(
      "UPDATE personnel SET personnel_status = 'aktif', archived_at = NULL, archived_reason = NULL, archived_by = NULL, updated_at = ? WHERE id = ?"
    ).run(now, id);
    writeAuditLog(db, user, 'RESTORE_PERSONNEL', 'personnel', String(existing.reference_number), 'berhasil', 'Dipulihkan ke direktori aktif');
    res.json({ ok: true });
  });

  app.delete('/api/personnel/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    if (user.role !== 'super_admin') {
      res.status(403).json({ error: 'Hanya Super Admin yang dapat melakukan penghapusan permanen data personel tanpa riwayat.' });
      return;
    }
    const id = String(req.params.id);
    const existing = db.prepare('SELECT * FROM personnel WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Personel tidak ditemukan.' });
      return;
    }
    const hasLinked =
      Boolean(existing.user_id) ||
      Boolean(db.prepare('SELECT 1 FROM users WHERE personnel_id = ? LIMIT 1').get(id)) ||
      Boolean(db.prepare('SELECT 1 FROM proposals WHERE applicant_personnel_id = ? LIMIT 1').get(id)) ||
      Boolean(db.prepare('SELECT 1 FROM lkl_reports WHERE submitter_personnel_id = ? LIMIT 1').get(id)) ||
      Boolean(db.prepare('SELECT 1 FROM evaluations WHERE personnel_id = ? LIMIT 1').get(id)) ||
      Boolean(db.prepare('SELECT 1 FROM org_position_history WHERE personnel_id = ? LIMIT 1').get(id));

    if (hasLinked) {
      res.status(409).json({
        error: 'Personel ini memiliki riwayat akun, proposal, LKL, evaluasi, atau jabatan yang terhubung. Gunakan fitur Arsipkan agar integritas audit tetap terjaga.',
        code: 409,
      });
      return;
    }

    db.prepare('DELETE FROM personnel WHERE id = ?').run(id);
    writeAuditLog(db, user, 'DELETE_PERSONNEL_PERMANENT', 'personnel', String(existing.reference_number), 'berhasil', `Hapus permanen: ${String(existing.full_name)}`);
    res.json({ ok: true });
  });

  app.get('/api/personnel/import-template', requireAuth, requirePermission('personalia', 'view'), async (req, res: Response) => {
    const db = getDb();
    const activeBatchId = resolveActiveDutaBatchId(db);
    const header = [
      'fullName',
      'email',
      'provinceCode',
      'schoolName',
      'batchId',
      'nisn',
      'phone',
      'regency',
      'positionTitle',
      'bidang',
      'roleCode',
      'driveLinkCv',
      'driveLinkRekomendasi',
      'driveLinkSuratPernyataan',
      'driveLinkPendukung',
    ];
    const sample = [
      'Alya Ramadhani',
      'alya.calon@dpbi.or.id',
      '32',
      'SMAN 3 Bandung',
      activeBatchId,
      '0089123456',
      '081234567890',
      'Kota Bandung',
      'Duta Pelajar Berbudaya',
      'Bidang Pendidikan & Kebudayaan',
      'duta',
      'https://drive.google.com/file/d/1SampleCvFileId123456/view?usp=sharing',
      'https://drive.google.com/file/d/1SampleRekomFileId123456/view?usp=sharing',
      'https://drive.google.com/file/d/1SamplePernyataanId123456/view?usp=sharing',
      '',
    ];
    const fmt = String(req.query.format || 'csv').toLowerCase();
    if (fmt === 'xlsx') {
      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet('Template Impor Personel');
      ws.addRow(header);
      ws.addRow(sample);
      ws.getRow(1).font = { bold: true };
      const buf = await wb.xlsx.writeBuffer();
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', 'attachment; filename="template-impor-personel-satu-dpbi.xlsx"');
      res.send(Buffer.from(buf));
      return;
    }
    const csv = [header.map(csvSafeCell).join(','), sample.map(csvSafeCell).join(',')].join('\n');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="template-impor-personel-satu-dpbi.csv"');
    res.send(csv);
  });

  app.get('/api/personnel/import-batches', requireAuth, requirePermission('personalia', 'view'), (_req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const batches = db.prepare('SELECT * FROM import_batches ORDER BY created_at DESC LIMIT 30').all();
    res.json({ batches });
  });

  app.post('/api/personnel/import/preview', requireAuth, requirePermission('personalia', 'create'), (req: AuthenticatedRequest, res: Response) => {
    const rawRows = Array.isArray(req.body?.rows) ? req.body.rows : [];
    const fileChecksum = req.body?.fileChecksum ? String(req.body.fileChecksum).trim() : null;
    const db = getDb();
    const defaultBatchId = String(req.body?.batchId || resolveActiveDutaBatchId(db)).trim();
    const customColumnMap = (req.body?.columnMap && typeof req.body.columnMap === 'object' ? req.body.columnMap : undefined) as Record<string, string> | undefined;
    if (rawRows.length === 0) {
      res.status(422).json({ error: 'Tidak ada baris CSV/Excel untuk dipratinjau.' });
      return;
    }
    const user = req.authUser!;
    const duplicateBatch = fileChecksum
      ? (db.prepare("SELECT id, file_name, created_at FROM import_batches WHERE file_checksum = ? AND status != 'dibatalkan_rollback' LIMIT 1").get(fileChecksum) as
          | { id: string; file_name: string; created_at: string }
          | undefined)
      : undefined;

    const firstRowKeys = rawRows[0] && typeof rawRows[0] === 'object' ? Object.keys(rawRows[0] as Record<string, unknown>) : [];
    const detectedMapping = customColumnMap || autoMapImportHeaders(firstRowKeys);

    const seenEmails = new Set<string>();
    const validRows: Array<Record<string, unknown>> = [];
    const invalidRows: Array<{ row: number; email: string; fullName: string; reason: string }> = [];

    for (let i = 0; i < rawRows.length; i += 1) {
      const orig = rawRows[i] as Record<string, unknown>;
      const mapped: Record<string, unknown> = { ...orig };
      for (const [srcKey, targetField] of Object.entries(detectedMapping)) {
        if (targetField && orig[srcKey] !== undefined && mapped[targetField] === undefined) {
          mapped[targetField] = orig[srcKey];
        }
      }
      const email = String(mapped.email || '').trim().toLowerCase();
      const fullName = String(mapped.fullName || '').trim();
      const nisn = String(mapped.nisn || '').trim();
      const prov = String(mapped.provinceCode || user.provinceCode || '31').trim();
      const requestedRole = String(mapped.roleCode || 'duta').trim().toLowerCase();
      const rowBatchId = resolveEffectiveBatchIdForRole(db, requestedRole, String(mapped.batchId || defaultBatchId));

      if (!email || !fullName || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        invalidRows.push({ row: i + 1, email: email || '(kosong)', fullName: fullName || '(kosong)', reason: 'Nama kosong atau format email tidak valid' });
        continue;
      }
      if (seenEmails.has(email)) {
        invalidRows.push({ row: i + 1, email, fullName, reason: 'Email duplikat di dalam file impor yang sama' });
        continue;
      }
      seenEmails.add(email);
      if (requestedRole === 'super_admin' || requestedRole === 'wakil_super_admin') {
        invalidRows.push({ row: i + 1, email, fullName, reason: `Hak peran '${requestedRole}' tidak dapat diberikan melalui impor massal.` });
        continue;
      }
      if (!PROVINCE_BY_CODE.has(prov)) {
        invalidRows.push({ row: i + 1, email, fullName, reason: `Kode provinsi '${prov}' tidak dikenal.` });
        continue;
      }
      if (user.role === 'koordinator_wilayah' && prov !== user.provinceCode) {
        invalidRows.push({ row: i + 1, email, fullName, reason: `Di luar wilayah Koordinator (${prov})` });
        continue;
      }
      if (db.prepare('SELECT id FROM personnel WHERE LOWER(email) = ?').get(email)) {
        invalidRows.push({ row: i + 1, email, fullName, reason: 'Email sudah terdaftar di database personel' });
        continue;
      }
      if (nisn && nisn.length >= 6 && nisn !== '-' && db.prepare('SELECT id FROM personnel WHERE nisn = ?').get(nisn)) {
        invalidRows.push({ row: i + 1, email, fullName, reason: `NISN ${nisn} sudah terdaftar` });
        continue;
      }

      const driveFields: Array<[string, string]> = [
        ['CV', String(mapped.driveLinkCv || '').trim()],
        ['Rekomendasi', String(mapped.driveLinkRekomendasi || '').trim()],
        ['Surat Pernyataan', String(mapped.driveLinkSuratPernyataan || '').trim()],
        ['Dokumen Pendukung', String(mapped.driveLinkPendukung || '').trim()],
      ];
      let driveErr: string | null = null;
      let driveDocCount = 0;
      for (const [label, rawUrl] of driveFields) {
        if (!rawUrl) continue;
        const chk = validateGoogleDriveDocUrl(rawUrl);
        if (!chk.valid) {
          driveErr = `${label}: ${chk.reason}`;
          break;
        }
        driveDocCount += 1;
      }
      if (driveErr) {
        invalidRows.push({ row: i + 1, email, fullName, reason: driveErr });
        continue;
      }

      validRows.push({ ...mapped, email, fullName, provinceCode: prov, roleCode: requestedRole, batchId: rowBatchId, driveDocCount });
    }

    res.json({
      totalRows: rawRows.length,
      validCount: validRows.length,
      invalidCount: invalidRows.length,
      detectedMapping,
      validRows: validRows.slice(0, 100),
      invalidRows,
      errorCsv:
        invalidRows.length > 0
          ? buildImportErrorCsv(
              invalidRows.map((x) => ({
                rowNumber: x.row,
                email: x.email,
                fullName: x.fullName,
                code: x.reason.includes('sudah terdaftar') ? 'duplicate_in_db' : x.reason.includes('Google Drive') ? 'invalid_drive_link' : 'invalid_email',
                message: x.reason,
              }))
            )
          : '',
      duplicateFileWarning: duplicateBatch ? `File dengan isi identik sudah pernah diimpor pada ${duplicateBatch.created_at} (${duplicateBatch.file_name}).` : null,
    });
  });

  app.post('/api/personnel/import', requireAuth, requirePermission('personalia', 'create'), (req: AuthenticatedRequest, res: Response) => {
    const rows = Array.isArray(req.body?.rows) ? req.body.rows : [];
    const fileName = String(req.body?.fileName || 'impor-personel.csv').trim();
    const fileChecksum = req.body?.fileChecksum ? String(req.body.fileChecksum).trim() : null;
    const createInvitations = Boolean(req.body?.createInvitations);
    const db = getDb();
    const defaultBatchId = String(req.body?.batchId || resolveActiveDutaBatchId(db)).trim();
    if (rows.length === 0) {
      res.status(422).json({ error: 'Tidak ada baris data yang dikirim untuk diimpor.' });
      return;
    }
    const user = req.authUser!;
    if (fileChecksum) {
      const dupBatch = db
        .prepare("SELECT id, file_name FROM import_batches WHERE file_checksum = ? AND status != 'dibatalkan_rollback' LIMIT 1")
        .get(fileChecksum) as { id: string; file_name: string } | undefined;
      if (dupBatch && !req.body?.allowDuplicateFile) {
        res.status(409).json({
          error: `File dengan checksum yang sama sudah pernah diimpor (${dupBatch.file_name}).`,
          code: 409,
        });
        return;
      }
    }

    const now = new Date().toISOString();
    const batchImportId = crypto.randomUUID();
    let inserted = 0;
    let importedDocsCount = 0;
    let invitationsCreatedCount = 0;
    const skipped: { row: number; email: string; reason: string }[] = [];
    const failedRowsData: { rowNumber: number; email: string; fullName: string; code: string; reason: string; row: Record<string, unknown> }[] = [];
    const summaryRows: Array<{ rowNumber: number; email: string; fullName: string; status: string; detail: string }> = [];
    const pushFailure = (rowIdx: number, emailVal: string, fullNameVal: string, code: string, reason: string, originalRow: Record<string, unknown>) => {
      skipped.push({ row: rowIdx, email: emailVal, reason });
      failedRowsData.push({ rowNumber: rowIdx, email: emailVal, fullName: fullNameVal, code, reason, row: originalRow });
      summaryRows.push({ rowNumber: rowIdx, email: emailVal, fullName: fullNameVal, status: 'DILEWATI', detail: reason });
    };

    const DRIVE_DOC_COLUMNS: Array<{ field: string; docKey: string; label: string }> = [
      { field: 'driveLinkCv', docKey: 'cv', label: 'Curriculum Vitae (Google Drive)' },
      { field: 'driveLinkRekomendasi', docKey: 'suratSekolah', label: 'Surat Rekomendasi (Google Drive)' },
      { field: 'driveLinkSuratPernyataan', docKey: 'paktaIntegritas', label: 'Surat Pernyataan / Pakta Integritas (Google Drive)' },
      { field: 'driveLinkPendukung', docKey: 'dokumenPendukung', label: 'Dokumen Pendukung (Google Drive)' },
    ];

    db.exec('BEGIN IMMEDIATE;');
    try {
      for (let i = 0; i < rows.length; i += 1) {
        const r = rows[i] as Record<string, unknown>;
        const email = String(r.email || '').trim().toLowerCase();
        const fullName = String(r.fullName || '').trim();
        const nisn = String(r.nisn || '').trim();
        const prov = String(r.provinceCode || user.provinceCode || '31').trim();
        const requestedRole = String(r.roleCode || 'duta').trim().toLowerCase();

        if (!email || !fullName || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
          pushFailure(i + 1, email || '(kosong)', fullName, 'invalid_email', 'Nama kosong atau format email tidak valid', r);
          continue;
        }
        if (requestedRole === 'super_admin' || requestedRole === 'wakil_super_admin') {
          pushFailure(i + 1, email, fullName, 'restricted_role', `Hak peran '${requestedRole}' tidak dapat diberikan melalui impor massal.`, r);
          continue;
        }
        if (!PROVINCE_BY_CODE.has(prov)) {
          pushFailure(i + 1, email, fullName, 'invalid_province', `Kode provinsi '${prov}' tidak dikenal (gunakan kode resmi BPS 2 digit).`, r);
          continue;
        }
        if (user.role === 'koordinator_wilayah' && prov !== user.provinceCode) {
          pushFailure(i + 1, email, fullName, 'forbidden_province', `Di luar wilayah Koordinator (${prov})`, r);
          continue;
        }
        const safeRoleCode = user.role === 'koordinator_wilayah'
          ? 'duta'
          : (ROLE_LABELS[requestedRole as RoleCode] ? requestedRole : 'duta');
        const targetBatchId = resolveEffectiveBatchIdForRole(db, safeRoleCode, String(r.batchId || defaultBatchId));

        const dupEmail = db.prepare('SELECT id FROM personnel WHERE LOWER(email) = ?').get(email);
        if (dupEmail) {
          pushFailure(i + 1, email, fullName, 'duplicate_in_db', 'Email duplikat sudah terdaftar', r);
          continue;
        }
        if (nisn && nisn.length >= 6 && nisn !== '-') {
          const dupNisn = db.prepare('SELECT id FROM personnel WHERE nisn = ?').get(nisn);
          if (dupNisn) {
            pushFailure(i + 1, email, fullName, 'duplicate_nisn', `NISN ${nisn} duplikat sudah terdaftar`, r);
            continue;
          }
        }

        const validatedDriveDocs: Array<{ docKey: string; label: string; url: string; fileId: string | null; status: string | null }> = [];
        let badDriveMsg: string | null = null;
        for (const colDef of DRIVE_DOC_COLUMNS) {
          const rawUrl = String(r[colDef.field] || '').trim();
          if (!rawUrl) continue;
          const chk = validateGoogleDriveDocUrl(rawUrl);
          if (!chk.valid || !chk.normalizedUrl) {
            badDriveMsg = `${colDef.label}: ${chk.reason}`;
            break;
          }
          validatedDriveDocs.push({
            docKey: colDef.docKey,
            label: colDef.label,
            url: chk.normalizedUrl,
            fileId: chk.driveFileId,
            status: chk.driveAccessStatus,
          });
        }
        if (badDriveMsg) {
          pushFailure(i + 1, email, fullName, 'invalid_drive_link', badDriveMsg, r);
          continue;
        }

        const persId = crypto.randomUUID();
        const refNo = nextReferenceNumber(db, 'PERS');
        const memberNo = assignPersonnelMemberCode(db, safeRoleCode, refNo);
        const posTitle = String(r.positionTitle || ROLE_LABELS[safeRoleCode as RoleCode] || 'Duta Pelajar Berbudaya');
        const initialVerif = validatedDriveDocs.length > 0 ? 'menunggu_verifikasi' : 'belum_lengkap';
        const checklistJson = JSON.stringify({
          pasFoto: false,
          kartuPelajar: false,
          suratSekolah: validatedDriveDocs.some((d) => d.docKey === 'suratSekolah'),
          izinWali: false,
          suratKesediaan: validatedDriveDocs.some((d) => d.docKey === 'paktaIntegritas'),
          cvDrive: validatedDriveDocs.some((d) => d.docKey === 'cv'),
        });

        db.prepare(
          `INSERT INTO personnel (id, member_number, reference_number, full_name, email, phone, province_code, regency, school_name, nisn, batch_id, position_title, bidang, role_code, personnel_status, verification_status, import_batch_id, docs_checklist_json, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'aktif', ?, ?, ?, ?, ?)`
        ).run(
          persId,
          memberNo,
          refNo,
          fullName,
          email,
          String(r.phone || ''),
          prov,
          String(r.regency || ''),
          String(r.schoolName || ''),
          nisn,
          targetBatchId,
          posTitle,
          String(r.bidang || 'Bidang Pendidikan & Kebudayaan'),
          safeRoleCode,
          initialVerif,
          batchImportId,
          checklistJson,
          now,
          now
        );

        for (const doc of validatedDriveDocs) {
          const docId = crypto.randomUUID();
          db.prepare(
            `INSERT INTO personnel_documents (
              id, personnel_id, role_code, doc_key, label, source_type, file_id, file_name, mime_type, drive_url,
              drive_file_id, drive_access_status, drive_access_confirmed, verification_status, version_number, uploaded_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, 'drive', NULL, NULL, NULL, ?, ?, ?, 0, 'menunggu_verifikasi', 1, ?, ?, ?)`
          ).run(docId, persId, safeRoleCode, doc.docKey, doc.label, doc.url, doc.fileId, doc.status, user.fullName, now, now);
          db.prepare(
            `INSERT INTO personnel_document_versions (id, document_id, personnel_id, doc_key, version_number, source_type, file_id, file_name, drive_url, uploaded_by_id, uploaded_by_name, note, created_at)
             VALUES (?, ?, ?, ?, 1, 'drive', NULL, '', ?, ?, ?, ?, ?)`
          ).run(crypto.randomUUID(), docId, persId, doc.docKey, doc.url, user.id, user.fullName, `Impor massal (${fileName})`, now);
          importedDocsCount += 1;
        }

        if (targetBatchId) {
          db.prepare(
            `INSERT INTO personnel_batch_history (id, personnel_id, from_batch_id, to_batch_id, role_in_batch, action, reason, actor_name, started_at, created_at)
             VALUES (?, ?, NULL, ?, ?, 'IMPOR_MASSAL', ?, ?, ?, ?)`
          ).run(crypto.randomUUID(), persId, targetBatchId, safeRoleCode, `Impor massal (${fileName})`, user.fullName, now, now);
        }
        inserted += 1;
        summaryRows.push({
          rowNumber: i + 1,
          email,
          fullName,
          status: 'BERHASIL',
          detail: `${memberNo}${validatedDriveDocs.length > 0 ? ` (${validatedDriveDocs.length} tautan Drive masuk antrean verifikasi)` : ''}`,
        });

        if (createInvitations && !db.prepare('SELECT id FROM users WHERE LOWER(email) = ?').get(email)) {
          const rawToken = crypto.randomBytes(20).toString('hex');
          const exp = new Date(Date.now() + 72 * 3600000).toISOString();
          db.prepare(
            `INSERT INTO invitations (id, email, full_name, role, province_code, batch_id, personnel_id, token_hash, status, resend_count, last_sent_at, expires_at, created_by, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'siap_diundang', 0, ?, ?, ?, ?)`
          ).run(
            crypto.randomUUID(),
            email,
            fullName,
            safeRoleCode,
            prov,
            targetBatchId || resolveActiveDutaBatchId(db),
            persId,
            sha256(rawToken),
            now,
            exp,
            user.id,
            now
          );
          invitationsCreatedCount += 1;
        }
      }

      db.prepare(
        `INSERT INTO import_batches (id, file_name, file_checksum, invitations_created_count, total_rows, success_count, skipped_count, error_count, status, imported_by, imported_by_name, notes, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 0, 'selesai', ?, ?, ?, ?)`
      ).run(
        batchImportId,
        fileName,
        fileChecksum,
        invitationsCreatedCount,
        rows.length,
        inserted,
        skipped.length,
        user.id,
        user.fullName,
        `Impor massal oleh ${user.fullName}: ${inserted} masuk, ${importedDocsCount} tautan Drive, ${skipped.length} dilewati${invitationsCreatedCount ? `, ${invitationsCreatedCount} undangan disiapkan` : ''}.`,
        now
      );
      db.exec('COMMIT;');
    } catch {
      db.exec('ROLLBACK;');
      res.status(500).json({ error: 'Gagal memproses impor massal dalam transaksi database.' });
      return;
    }
    const summaryCsv = [
      'Baris,Nama,Email,Status,Keterangan',
      ...summaryRows.map((s) => [s.rowNumber, csvSafeCell(s.fullName), csvSafeCell(s.email), s.status, csvSafeCell(s.detail)].join(',')),
    ].join('\n');
    writeAuditLog(db, user, 'BULK_IMPORT_PERSONNEL', 'import_batch', batchImportId, 'berhasil', `Masuk: ${inserted}, Docs Drive: ${importedDocsCount}, Dilewati: ${skipped.length}`);
    res.json({
      ok: true,
      batchId: batchImportId,
      inserted,
      importedDocsCount,
      skipped,
      failedRowsData,
      invitationsCreatedCount,
      summaryCsv,
      errorCsv:
        skipped.length > 0
          ? buildImportErrorCsv(
              failedRowsData.map((f) => ({
                rowNumber: f.rowNumber,
                email: f.email,
                fullName: f.fullName,
                code: f.code,
                message: f.reason,
              }))
            )
          : '',
    });
  });

  app.post('/api/personnel/import-batches/:id/rollback', requireAuth, requirePermission('personalia', 'manage'), (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const batchId = String(req.params.id);
    const batch = db.prepare('SELECT * FROM import_batches WHERE id = ?').get(batchId) as Record<string, unknown> | undefined;
    if (!batch) {
      res.status(404).json({ error: 'Batch impor tidak ditemukan.' });
      return;
    }
    if (String(batch.status) === 'dibatalkan_rollback') {
      res.status(409).json({ error: 'Batch impor ini sudah di-rollback sebelumnya.' });
      return;
    }
    const candidates = db.prepare('SELECT id, user_id, full_name FROM personnel WHERE import_batch_id = ?').all(batchId) as { id: string; user_id: string | null; full_name: string }[];
    let deletedCount = 0;
    let retainedCount = 0;
    const now = new Date().toISOString();

    db.exec('BEGIN IMMEDIATE;');
    try {
      for (const c of candidates) {
        const hasProp = db.prepare('SELECT 1 FROM proposals WHERE applicant_personnel_id = ? LIMIT 1').get(c.id);
        const hasLkl = db.prepare('SELECT 1 FROM lkl_reports WHERE submitter_personnel_id = ? LIMIT 1').get(c.id);
        if (c.user_id || hasProp || hasLkl) {
          retainedCount += 1;
        } else {
          db.prepare('DELETE FROM personnel WHERE id = ?').run(c.id);
          deletedCount += 1;
        }
      }
      db.prepare("UPDATE import_batches SET status = 'dibatalkan_rollback', rolled_back_at = ?, notes = notes || ? WHERE id = ?").run(
        now,
        ` | Rollback oleh ${user.fullName}: ${deletedCount} dihapus, ${retainedCount} dipertahankan karena sudah tertaut aktivitas/akun.`,
        batchId
      );
      db.exec('COMMIT;');
    } catch {
      db.exec('ROLLBACK;');
      res.status(500).json({ error: 'Gagal membatalkan batch impor.' });
      return;
    }
    writeAuditLog(db, user, 'ROLLBACK_IMPORT_BATCH', 'import_batch', batchId, 'berhasil', `Dihapus: ${deletedCount}, Dipertahankan: ${retainedCount}`);
    res.json({ ok: true, deletedCount, retainedCount });
  });

  // ==================== INVITATION LIFECYCLE ====================
  app.get('/api/invitations', requireAuth, requirePermission('personalia', 'view'), (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    let sql = `SELECT i.*, inviter.full_name AS invited_by_name
               FROM invitations i
               LEFT JOIN users inviter ON inviter.id = i.created_by
               WHERE 1=1`;
    const params: string[] = [];
    if (user.role === 'koordinator_wilayah' && user.provinceCode) {
      sql += ' AND i.province_code = ?';
      params.push(user.provinceCode);
    }
    sql += ` ORDER BY
      CASE
        WHEN i.used_at IS NOT NULL OR i.status IN ('aktif', 'selesai', 'dibatalkan', 'ditolak') THEN 2
        WHEN i.delivery_status = 'gagal' OR i.status IN ('kedaluwarsa', 'gagal_kirim', 'terkendala') THEN 0
        ELSE 1
      END ASC,
      COALESCE(i.last_sent_at, i.created_at) DESC
      LIMIT 250`;
    const rows = db.prepare(sql).all(...params) as Record<string, unknown>[];
    const nowMs = Date.now();
    res.json({
      invitations: rows.map((r) => {
        const rawStatus = String(r.status || 'undangan_terkirim');
        const expMs = Date.parse(String(r.expires_at || ''));
        const isDone = Boolean(r.used_at) || ['aktif', 'selesai', 'dibatalkan', 'ditolak'].includes(rawStatus);
        const computedStatus = r.used_at
          ? 'selesai'
          : !isDone && Number.isFinite(expMs) && expMs < nowMs
          ? 'kedaluwarsa'
          : rawStatus;
        return {
          id: String(r.id),
          email: String(r.email),
          fullName: String(r.full_name),
          role: String(r.role) as RoleCode,
          roleLabel: ROLE_LABELS[r.role as RoleCode] ?? String(r.role),
          provinceCode: r.province_code ? String(r.province_code) : null,
          provinceName: r.province_code ? PROVINCE_BY_CODE.get(String(r.province_code))?.name ?? String(r.province_code) : 'Nasional',
          batchId: r.batch_id ? String(r.batch_id) : '',
          personnelId: r.personnel_id ? String(r.personnel_id) : null,
          status: computedStatus,
          resendCount: Number(r.resend_count || 0),
          extendedCount: Number(r.extended_count || 0),
          deliveryStatus: r.delivery_status ? String(r.delivery_status) : 'terantre_outbox',
          lastError: r.last_error ? String(r.last_error) : null,
          lastSentAt: r.last_sent_at ? String(r.last_sent_at) : String(r.created_at),
          openedAt: r.opened_at ? String(r.opened_at) : null,
          expiresAt: String(r.expires_at),
          usedAt: r.used_at ? String(r.used_at) : null,
          cancelledAt: r.cancelled_at ? String(r.cancelled_at) : null,
          cancelledBy: r.cancelled_by ? String(r.cancelled_by) : null,
          createdBy: r.created_by ? String(r.created_by) : null,
          invitedBy: r.created_by ? String(r.created_by) : null,
          invitedByName: r.invited_by_name ? String(r.invited_by_name) : 'Administrator',
          createdAt: String(r.created_at),
        };
      }),
    });
  });

  app.post('/api/invitations', requireAuth, requirePermission('personalia', 'create'), async (req: AuthenticatedRequest, res: Response) => {
    const { email, fullName, role, provinceCode, batchId, personnelId } = req.body ?? {};
    if (!email || !fullName) {
      res.status(422).json({ error: 'Nama lengkap dan email penerima undangan wajib diisi.' });
      return;
    }
    const db = getDb();
    const user = req.authUser!;
    const cleanEmail = String(email).trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      res.status(422).json({ error: 'Format alamat email tidak valid.' });
      return;
    }
    const existingUser = db.prepare('SELECT id FROM users WHERE LOWER(email) = ?').get(cleanEmail);
    if (existingUser) {
      res.status(409).json({ error: 'Email tersebut sudah memiliki akun login aktif.' });
      return;
    }
    const requestedRole = String(role || 'duta');
    if (requestedRole === 'super_admin' && user.role !== 'super_admin') {
      res.status(403).json({ error: 'Hanya Super Admin yang dapat mengundang peran Super Admin baru.' });
      return;
    }
    if (user.role === 'koordinator_wilayah' && requestedRole !== 'duta') {
      res.status(403).json({ error: 'Koordinator Wilayah hanya dapat mengajukan atau mengundang akun Duta.' });
      return;
    }
    const prov = user.role === 'koordinator_wilayah' && user.provinceCode
      ? user.provinceCode
      : (provinceCode ? String(provinceCode) : (user.provinceCode || '31'));
    if (user.role === 'koordinator_wilayah' && user.provinceCode && provinceCode && String(provinceCode) !== user.provinceCode) {
      res.status(403).json({ error: 'Koordinator hanya dapat mengirim undangan untuk provinsinya sendiri.' });
      return;
    }

    const ttlSetting = db.prepare("SELECT value FROM system_settings WHERE key = 'invite_expiry_hours'").get() as { value: string } | undefined;
    const ttlHours = Math.max(12, Math.min(336, Number(ttlSetting?.value || 72) || 72));
    const id = crypto.randomUUID();
    const rawToken = crypto.randomBytes(20).toString('hex');
    const now = new Date().toISOString();
    const exp = new Date(Date.now() + ttlHours * 3600000).toISOString();
    const finalRole = ROLE_LABELS[requestedRole as RoleCode] ? requestedRole : 'duta';
    const resolvedInviteBatch = resolveEffectiveBatchIdForRole(db, finalRole, batchId ? String(batchId) : undefined);

    db.prepare(
      `INSERT INTO invitations (id, email, full_name, role, province_code, batch_id, personnel_id, token_hash, status, resend_count, last_sent_at, expires_at, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'undangan_terkirim', 0, ?, ?, ?, ?)`
    ).run(
      id,
      cleanEmail,
      String(fullName).trim(),
      finalRole,
      prov,
      resolvedInviteBatch,
      personnelId ? String(personnelId) : null,
      sha256(rawToken),
      now,
      exp,
      user.id,
      now
    );

    const appUrl = (process.env.APP_URL || 'https://satu.dutapelajarberbudaya.web.id').replace(/\/$/, '');
    const provName = PROVINCE_BY_CODE.get(prov)?.name ?? 'Nasional';
    const mailRes = await sendTransactionalEmail(db, {
      templateCode: 'undangan_akun',
      toEmail: cleanEmail,
      toName: String(fullName).trim(),
      role: ROLE_LABELS[finalRole as RoleCode] ?? finalRole,
      provinsi: provName,
      referenceCode: id.slice(0, 8).toUpperCase(),
      tenggat: new Intl.DateTimeFormat('id-ID', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Jakarta' }).format(new Date(exp)),
      tautan: `${appUrl}/aktivasi-undangan?token=${rawToken}`,
      tautanAktivasi: `${appUrl}/aktivasi-undangan?token=${rawToken}`,
      fallbackSubject: `[SATU DPBI] Undangan Aktivasi Akun ${ROLE_LABELS[finalRole as RoleCode] ?? finalRole}`,
      fallbackBody: `Yth. ${String(fullName).trim()},\n\nAkun resmi Anda telah disiapkan. Aktivasi melalui tautan: ${appUrl}/aktivasi-undangan?token=${rawToken}`,
      actorId: user.id,
      actorName: user.fullName,
    });

    db.prepare('UPDATE invitations SET delivery_status = ?, last_error = ? WHERE id = ?').run(
      mailRes.status,
      mailRes.ok ? null : (mailRes.error || 'Pengiriman email undangan gagal'),
      id
    );

    writeAuditLog(db, user, 'CREATE_INVITATION', 'invitation', cleanEmail, 'berhasil', `Role: ${finalRole} · Pengiriman: ${mailRes.status}`);
    res.status(201).json({
      ok: true,
      id,
      expiresAt: exp,
      deliveryStatus: mailRes.status,
      deliveryMode: mailRes.mode,
      activationLink: IS_DEMO_MODE ? `/aktivasi-undangan?token=${rawToken}` : undefined,
      inviteToken: IS_DEMO_MODE ? rawToken : undefined,
    });
  });

  app.post('/api/invitations/:id/resend', requireAuth, requirePermission('personalia', 'create'), async (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const id = String(req.params.id);
    const inv = db.prepare('SELECT * FROM invitations WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!inv) {
      res.status(404).json({ error: 'Undangan tidak ditemukan.' });
      return;
    }
    if (user.role === 'koordinator_wilayah' && user.provinceCode !== String(inv.province_code)) {
      res.status(403).json({ error: 'Koordinator hanya dapat mengelola undangan provinsinya.' });
      return;
    }
    if (['aktif', 'selesai', 'dibatalkan'].includes(String(inv.status)) || inv.used_at) {
      res.status(409).json({ error: `Undangan berstatus ${String(inv.status)} tidak dapat dikirim ulang.` });
      return;
    }
    const lastSentMs = Date.parse(String(inv.last_sent_at || inv.created_at));
    const elapsedSec = Math.floor((Date.now() - lastSentMs) / 1000);
    if (Number.isFinite(elapsedSec) && elapsedSec < 60) {
      res.status(429).json({ error: `Harap tunggu ${60 - elapsedSec} detik sebelum mengirim ulang undangan.`, code: 429 });
      return;
    }

    const ttlSetting = db.prepare("SELECT value FROM system_settings WHERE key = 'invite_expiry_hours'").get() as { value: string } | undefined;
    const ttlHours = Math.max(12, Math.min(336, Number(ttlSetting?.value || 72) || 72));
    const rawToken = crypto.randomBytes(20).toString('hex');
    const now = new Date().toISOString();
    const exp = new Date(Date.now() + ttlHours * 3600000).toISOString();
    const nextResend = Number(inv.resend_count || 0) + 1;

    db.prepare(
      `UPDATE invitations
       SET token_hash = ?, status = 'undangan_terkirim', resend_count = ?, last_sent_at = ?, expires_at = ?
       WHERE id = ?`
    ).run(sha256(rawToken), nextResend, now, exp, id);

    const appUrl = (process.env.APP_URL || 'https://satu.dutapelajarberbudaya.web.id').replace(/\/$/, '');
    const provName = inv.province_code ? PROVINCE_BY_CODE.get(String(inv.province_code))?.name ?? 'Nasional' : 'Nasional';
    const mailRes = await sendTransactionalEmail(db, {
      templateCode: 'kirim_ulang_undangan',
      toEmail: String(inv.email),
      toName: String(inv.full_name),
      role: ROLE_LABELS[String(inv.role) as RoleCode] ?? String(inv.role),
      provinsi: provName,
      referenceCode: id.slice(0, 8).toUpperCase(),
      tenggat: new Intl.DateTimeFormat('id-ID', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Jakarta' }).format(new Date(exp)),
      tautan: `${appUrl}/aktivasi-undangan?token=${rawToken}`,
      tautanAktivasi: `${appUrl}/aktivasi-undangan?token=${rawToken}`,
      fallbackSubject: `[SATU DPBI] Pengingat & Tautan Baru Aktivasi Akun — ${String(inv.full_name)}`,
      fallbackBody: `Yth. ${String(inv.full_name)},\n\nTautan aktivasi terbaru Anda: ${appUrl}/aktivasi-undangan?token=${rawToken}. Tautan lama otomatis dinonaktifkan.`,
      actorId: user.id,
      actorName: user.fullName,
    });

    db.prepare('UPDATE invitations SET delivery_status = ?, last_error = ? WHERE id = ?').run(
      mailRes.status,
      mailRes.ok ? null : (mailRes.error || 'Pengiriman ulang gagal'),
      id
    );

    writeAuditLog(db, user, 'RESEND_INVITATION', 'invitation', String(inv.email), 'berhasil', `Kirim ulang ke-${nextResend} · Pengiriman: ${mailRes.status}`);
    res.json({
      ok: true,
      resendCount: nextResend,
      expiresAt: exp,
      deliveryStatus: mailRes.status,
      deliveryMode: mailRes.mode,
      activationLink: IS_DEMO_MODE ? `/aktivasi-undangan?token=${rawToken}` : undefined,
      inviteToken: IS_DEMO_MODE ? rawToken : undefined,
    });
  });

  app.post('/api/invitations/:id/extend', requireAuth, requirePermission('personalia', 'edit'), (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const id = String(req.params.id);
    const inv = db.prepare('SELECT * FROM invitations WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!inv) {
      res.status(404).json({ error: 'Undangan tidak ditemukan.' });
      return;
    }
    if (user.role === 'koordinator_wilayah' && user.provinceCode !== String(inv.province_code)) {
      res.status(403).json({ error: 'Koordinator hanya dapat memperpanjang undangan provinsinya.' });
      return;
    }
    if (['aktif', 'selesai', 'dibatalkan'].includes(String(inv.status)) || inv.used_at) {
      res.status(409).json({ error: `Undangan berstatus ${String(inv.status)} tidak dapat diperpanjang.` });
      return;
    }
    const extraHours = Math.max(24, Math.min(168, Number(req.body?.hours || 72) || 72));
    const baseMs = Math.max(Date.now(), Date.parse(String(inv.expires_at)) || Date.now());
    const nextExp = new Date(baseMs + extraHours * 3600000).toISOString();
    const nextStatus = String(inv.status) === 'kedaluwarsa' ? 'undangan_terkirim' : String(inv.status);
    const nextExtendedCount = Number(inv.extended_count || 0) + 1;

    db.prepare(
      'UPDATE invitations SET expires_at = ?, status = ?, extended_count = ? WHERE id = ?'
    ).run(nextExp, nextStatus, nextExtendedCount, id);

    writeAuditLog(db, user, 'EXTEND_INVITATION', 'invitation', String(inv.email), 'berhasil', `Diperpanjang +${extraHours} jam hingga ${nextExp}`);
    res.json({ ok: true, expiresAt: nextExp, status: nextStatus, extendedCount: nextExtendedCount });
  });

  app.post('/api/invitations/:id/retry', requireAuth, requirePermission('personalia', 'create'), async (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const id = String(req.params.id);
    const inv = db.prepare('SELECT * FROM invitations WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!inv) {
      res.status(404).json({ error: 'Undangan tidak ditemukan.' });
      return;
    }
    if (user.role === 'koordinator_wilayah' && user.provinceCode !== String(inv.province_code)) {
      res.status(403).json({ error: 'Koordinator hanya dapat mencoba ulang undangan provinsinya.' });
      return;
    }
    if (['aktif', 'selesai', 'dibatalkan'].includes(String(inv.status)) || inv.used_at) {
      res.status(409).json({ error: `Undangan berstatus ${String(inv.status)} tidak dapat dikirim ulang.` });
      return;
    }

    const ttlSetting = db.prepare("SELECT value FROM system_settings WHERE key = 'invite_expiry_hours'").get() as { value: string } | undefined;
    const ttlHours = Math.max(12, Math.min(336, Number(ttlSetting?.value || 72) || 72));
    const rawToken = crypto.randomBytes(20).toString('hex');
    const now = new Date().toISOString();
    const exp = Date.parse(String(inv.expires_at)) > Date.now()
      ? String(inv.expires_at)
      : new Date(Date.now() + ttlHours * 3600000).toISOString();
    const nextResend = Number(inv.resend_count || 0) + 1;

    db.prepare(
      `UPDATE invitations
       SET token_hash = ?, status = 'undangan_terkirim', resend_count = ?, last_sent_at = ?, expires_at = ?
       WHERE id = ?`
    ).run(sha256(rawToken), nextResend, now, exp, id);

    const appUrl = (process.env.APP_URL || 'https://satu.dutapelajarberbudaya.web.id').replace(/\/$/, '');
    const provName = inv.province_code ? PROVINCE_BY_CODE.get(String(inv.province_code))?.name ?? 'Nasional' : 'Nasional';
    const mailRes = await sendTransactionalEmail(db, {
      templateCode: 'kirim_ulang_undangan',
      toEmail: String(inv.email),
      toName: String(inv.full_name),
      role: ROLE_LABELS[String(inv.role) as RoleCode] ?? String(inv.role),
      provinsi: provName,
      referenceCode: id.slice(0, 8).toUpperCase(),
      tenggat: new Intl.DateTimeFormat('id-ID', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Jakarta' }).format(new Date(exp)),
      tautan: `${appUrl}/aktivasi-undangan?token=${rawToken}`,
      tautanAktivasi: `${appUrl}/aktivasi-undangan?token=${rawToken}`,
      fallbackSubject: `[SATU DPBI] Pengiriman Ulang Tautan Aktivasi Akun — ${String(inv.full_name)}`,
      fallbackBody: `Yth. ${String(inv.full_name)},\n\nTautan aktivasi terbaru Anda: ${appUrl}/aktivasi-undangan?token=${rawToken}.`,
      actorId: user.id,
      actorName: user.fullName,
    });

    db.prepare('UPDATE invitations SET delivery_status = ?, last_error = ? WHERE id = ?').run(
      mailRes.status,
      mailRes.ok ? null : (mailRes.error || 'Percobaan ulang pengiriman gagal'),
      id
    );

    writeAuditLog(db, user, 'RETRY_INVITATION', 'invitation', String(inv.email), 'berhasil', `Retry ke-${nextResend} · ${mailRes.status}`);
    res.json({
      ok: true,
      resendCount: nextResend,
      expiresAt: exp,
      deliveryStatus: mailRes.status,
      deliveryMode: mailRes.mode,
      activationLink: IS_DEMO_MODE ? `/aktivasi-undangan?token=${rawToken}` : undefined,
      inviteToken: IS_DEMO_MODE ? rawToken : undefined,
    });
  });

  app.post('/api/invitations/:id/cancel', requireAuth, requirePermission('personalia', 'edit'), (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const id = String(req.params.id);
    const inv = db.prepare('SELECT * FROM invitations WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!inv) {
      res.status(404).json({ error: 'Undangan tidak ditemukan.' });
      return;
    }
    if (['aktif', 'selesai'].includes(String(inv.status)) || inv.used_at) {
      res.status(409).json({ error: 'Akun undangan sudah aktif dan tidak dapat dibatalkan.' });
      return;
    }
    const now = new Date().toISOString();
    db.prepare("UPDATE invitations SET status = 'dibatalkan', cancelled_at = ?, cancelled_by = ? WHERE id = ?").run(
      now,
      user.fullName,
      id
    );
    writeAuditLog(db, user, 'CANCEL_INVITATION', 'invitation', String(inv.email), 'berhasil', 'Undangan dibatalkan sebelum aktivasi');
    res.json({ ok: true });
  });

  app.get('/api/account-requests', requireAuth, requirePermission('personalia', 'view'), (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const rows = db
      .prepare(
        `SELECT * FROM account_requests ${user.role === 'koordinator_wilayah' && user.provinceCode ? 'WHERE province_code = ?' : ''} ORDER BY created_at DESC`
      )
      .all(...(user.role === 'koordinator_wilayah' && user.provinceCode ? [user.provinceCode] : [])) as Record<string, unknown>[];

    res.json({
      requests: rows.map((r) => ({
        id: String(r.id),
        referenceNumber: String(r.reference_number),
        fullName: String(r.full_name),
        email: String(r.email),
        phone: String(r.phone),
        provinceCode: String(r.province_code),
        provinceName: PROVINCE_BY_CODE.get(String(r.province_code))?.name ?? String(r.province_code),
        batchId: String(r.batch_id),
        schoolName: String(r.school_name),
        schoolNpsn: r.school_npsn ? String(r.school_npsn) : '',
        guardianName: r.guardian_name ? String(r.guardian_name) : '',
        docsChecklist: (() => {
          try {
            return JSON.parse(String(r.docs_checklist_json || '{}'));
          } catch {
            return {};
          }
        })(),
        revisionCount: Number(r.revision_count || 0),
        autoApproved: Boolean(r.auto_approved),
        requestedByName: String(r.requested_by_name),
        status: String(r.status),
        decisionNote: r.decision_note ? String(r.decision_note) : null,
        decidedBy: r.decided_by ? String(r.decided_by) : null,
        createdAt: String(r.created_at),
      })),
    });
  });

  app.post('/api/account-requests', requireAuth, requirePermission('personalia', 'create'), async (req: AuthenticatedRequest, res: Response) => {
    const { fullName, email, phone, provinceCode, batchId, schoolName, schoolNpsn, guardianName, docsChecklist } = req.body ?? {};
    const user = req.authUser!;
    const cleanEmail = String(email || '').trim().toLowerCase();
    const targetProv = user.role === 'koordinator_wilayah' && user.provinceCode
      ? user.provinceCode
      : String(provinceCode || user.provinceCode || '');

    if (!fullName || !cleanEmail || !targetProv || !schoolName) {
      res.status(422).json({ error: 'Nama calon Duta, email, provinsi, dan nama sekolah wajib diisi.' });
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      res.status(422).json({ error: 'Format alamat email calon Duta tidak valid.' });
      return;
    }
    if (user.role === 'koordinator_wilayah' && user.provinceCode && provinceCode && String(provinceCode) !== user.provinceCode) {
      res.status(403).json({ error: 'Koordinator Wilayah hanya dapat mengajukan akun Duta untuk provinsinya sendiri.' });
      return;
    }
    if (!PROVINCE_BY_CODE.has(targetProv)) {
      res.status(422).json({ error: 'Kode provinsi tidak valid.' });
      return;
    }

    const db = getDb();
    const dupUser = db.prepare('SELECT id FROM users WHERE LOWER(email) = ?').get(cleanEmail);
    const dupPers = db.prepare('SELECT id FROM personnel WHERE LOWER(email) = ? AND archived_at IS NULL').get(cleanEmail);
    const dupReq = db.prepare("SELECT id FROM account_requests WHERE LOWER(email) = ? AND status IN ('menunggu', 'perlu_revisi')").get(cleanEmail);
    if (dupUser || dupReq) {
      res.status(409).json({ error: 'Email calon Duta tersebut sudah terdaftar sebagai akun atau memiliki pengajuan aktif.' });
      return;
    }

    const checklist = (docsChecklist && typeof docsChecklist === 'object') ? docsChecklist : { pasFoto: false, kartuPelajar: false };
    const isCompleteForAutoApprove =
      Boolean(String(phone || '').trim()) &&
      Boolean(String(schoolName || '').trim()) &&
      Boolean((checklist as Record<string, unknown>).pasFoto) &&
      Boolean((checklist as Record<string, unknown>).kartuPelajar) &&
      !dupPers;

    const policyRows = db
      .prepare("SELECT key, value FROM system_settings WHERE key IN ('duta_auto_approve', 'require_sekretariat_duta_review', 'invite_expiry_hours')")
      .all() as { key: string; value: string }[];
    const policyMap = new Map(policyRows.map((p) => [p.key, p.value]));
    const autoApproveEnabled = policyMap.get('duta_auto_approve') === 'true' && policyMap.get('require_sekretariat_duta_review') !== 'true';
    const shouldAutoApprove = autoApproveEnabled && isCompleteForAutoApprove;
    const ttlHours = Math.max(12, Math.min(336, Number(policyMap.get('invite_expiry_hours') || 72) || 72));

    const refNo = nextReferenceNumber(db, 'AKUN');
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const provName = PROVINCE_BY_CODE.get(targetProv)?.name ?? targetProv;

    const effectiveReqBatchId = resolveEffectiveBatchIdForRole(db, 'duta', batchId ? String(batchId) : undefined);
    let inviteToken: string | null = null;
    if (shouldAutoApprove) {
      let personnelId = crypto.randomUUID();
      const persRef = nextReferenceNumber(db, 'PERS');
      const memberNo = assignPersonnelMemberCode(db, 'duta', persRef);
      inviteToken = crypto.randomBytes(20).toString('hex');
      const exp = new Date(Date.now() + ttlHours * 3600000).toISOString();

      db.exec('BEGIN IMMEDIATE;');
      try {
        db.prepare(
          `INSERT INTO account_requests (id, reference_number, full_name, email, phone, province_code, batch_id, school_name, school_npsn, guardian_name, docs_checklist_json, revision_count, auto_approved, requested_by_user_id, requested_by_name, status, decided_by, decision_note, decided_at, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 1, ?, ?, 'disetujui', 'Kebijakan Otomatis Sistem', 'Disetujui otomatis karena data & berkas syarat Duta lengkap serta non-duplikat.', ?, ?)`
        ).run(
          id, refNo, String(fullName).trim(), cleanEmail, String(phone || ''), targetProv, effectiveReqBatchId,
          String(schoolName).trim(), String(schoolNpsn || ''), String(guardianName || ''), JSON.stringify(checklist),
          user.id, user.fullName, now, now
        );
        db.prepare(
          `INSERT INTO personnel (id, member_number, reference_number, full_name, email, phone, province_code, school_name, npsn, batch_id, position_title, bidang, role_code, guardian_name, docs_checklist_json, personnel_status, verification_status, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Duta Pelajar Berbudaya', 'Bidang Pendidikan & Kebudayaan', 'duta', ?, ?, 'aktif', 'terverifikasi', ?, ?)`
        ).run(
          personnelId, memberNo, persRef, String(fullName).trim(), cleanEmail, String(phone || ''), targetProv,
          String(schoolName).trim(), String(schoolNpsn || ''), effectiveReqBatchId, String(guardianName || ''),
          JSON.stringify(checklist), now, now
        );
        db.prepare(
          `INSERT INTO invitations (id, email, full_name, role, province_code, batch_id, personnel_id, token_hash, status, resend_count, last_sent_at, expires_at, created_by, created_at)
           VALUES (?, ?, ?, 'duta', ?, ?, ?, ?, 'undangan_terkirim', 0, ?, ?, ?, ?)`
        ).run(
          crypto.randomUUID(), cleanEmail, String(fullName).trim(), targetProv, effectiveReqBatchId,
          personnelId, sha256(inviteToken), now, exp, user.id, now
        );
        db.exec('COMMIT;');
      } catch {
        db.exec('ROLLBACK;');
        res.status(500).json({ error: 'Gagal memproses persetujuan otomatis akun Duta.' });
        return;
      }

      const appUrl = (process.env.APP_URL || 'https://satu.dutapelajarberbudaya.web.id').replace(/\/$/, '');
      await sendTransactionalEmail(db, {
        templateCode: 'undangan_akun',
        toEmail: cleanEmail,
        toName: String(fullName).trim(),
        role: ROLE_LABELS.duta,
        provinsi: provName,
        referenceCode: refNo,
        tenggat: new Intl.DateTimeFormat('id-ID', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Jakarta' }).format(new Date(exp)),
        tautan: `${appUrl}/aktivasi-undangan?token=${inviteToken}`,
        tautanAktivasi: `${appUrl}/aktivasi-undangan?token=${inviteToken}`,
        fallbackSubject: `[SATU DPBI] Undangan Aktivasi Akun Duta Pelajar — ${provName}`,
        fallbackBody: `Yth. ${String(fullName).trim()},\n\nPengajuan akun Duta Anda (${refNo}) telah disetujui otomatis. Aktivasi di: ${appUrl}/aktivasi-undangan?token=${inviteToken}`,
        actorId: user.id,
        actorName: user.fullName,
      });

      writeAuditLog(db, user, 'CREATE_ACCOUNT_REQUEST_AUTO_APPROVED', 'account_request', refNo, 'berhasil', cleanEmail);
      res.status(201).json({
        ok: true,
        id,
        referenceNumber: refNo,
        status: 'disetujui',
        autoApproved: true,
        inviteToken: IS_DEMO_MODE ? inviteToken : undefined,
      });
      return;
    }

    db.prepare(
      `INSERT INTO account_requests (id, reference_number, full_name, email, phone, province_code, batch_id, school_name, school_npsn, guardian_name, docs_checklist_json, revision_count, auto_approved, requested_by_user_id, requested_by_name, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, 'menunggu', ?)`
    ).run(
      id, refNo, String(fullName).trim(), cleanEmail, String(phone || ''), targetProv, effectiveReqBatchId,
      String(schoolName).trim(), String(schoolNpsn || ''), String(guardianName || ''), JSON.stringify(checklist),
      user.id, user.fullName, now
    );

    await sendTransactionalEmail(db, {
      templateCode: 'permohonan_akun_diterima',
      toEmail: cleanEmail,
      toName: String(fullName).trim(),
      role: ROLE_LABELS.duta,
      provinsi: provName,
      referenceCode: refNo,
      fallbackSubject: `[SATU DPBI] Pengajuan Akun Duta Diterima (${refNo})`,
      fallbackBody: `Yth. ${String(fullName).trim()},\n\nPengajuan akun Duta (${refNo}) dari wilayah ${provName} telah diterima dan menunggu verifikasi Sekretariat Nasional.`,
      actorId: user.id,
      actorName: user.fullName,
    });

    writeAuditLog(db, user, 'CREATE_ACCOUNT_REQUEST', 'account_request', refNo);
    res.status(201).json({ ok: true, id, referenceNumber: refNo, status: 'menunggu', autoApproved: false });
  });

  app.patch('/api/account-requests/:id/resubmit', requireAuth, requirePermission('personalia', 'create'), (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const id = String(req.params.id);
    const existing = db.prepare('SELECT * FROM account_requests WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Permintaan akun tidak ditemukan.' });
      return;
    }
    if (user.role === 'koordinator_wilayah' && user.provinceCode !== String(existing.province_code)) {
      res.status(403).json({ error: 'Koordinator hanya dapat merevisi permintaan akun dari provinsinya sendiri.' });
      return;
    }
    if (!['perlu_revisi', 'menunggu'].includes(String(existing.status))) {
      res.status(409).json({ error: 'Hanya permintaan akun berstatus perlu revisi atau menunggu yang dapat diperbarui.' });
      return;
    }
    const { fullName, phone, schoolName, schoolNpsn, guardianName, docsChecklist } = req.body ?? {};
    const nextRevision = Number(existing.revision_count || 0) + 1;
    db.prepare(
      `UPDATE account_requests SET
        full_name = COALESCE(?, full_name),
        phone = COALESCE(?, phone),
        school_name = COALESCE(?, school_name),
        school_npsn = COALESCE(?, school_npsn),
        guardian_name = COALESCE(?, guardian_name),
        docs_checklist_json = COALESCE(?, docs_checklist_json),
        revision_count = ?,
        status = 'menunggu',
        decision_note = NULL
       WHERE id = ?`
    ).run(
      fullName ? String(fullName).trim() : null,
      phone !== undefined ? String(phone) : null,
      schoolName ? String(schoolName).trim() : null,
      schoolNpsn !== undefined ? String(schoolNpsn) : null,
      guardianName !== undefined ? String(guardianName) : null,
      docsChecklist ? JSON.stringify(docsChecklist) : null,
      nextRevision,
      id
    );
    writeAuditLog(db, user, 'RESUBMIT_ACCOUNT_REQUEST', 'account_request', String(existing.reference_number), 'berhasil', `Revisi ke-${nextRevision}`);
    res.json({ ok: true, status: 'menunggu', revisionCount: nextRevision });
  });

  app.post('/api/account-requests/:id/decide', requireAuth, requirePermission('personalia', 'review'), async (req: AuthenticatedRequest, res: Response) => {
    if (!['super_admin', 'wakil_super_admin', 'sekretariat_nasional'].includes(req.authUser!.role)) {
      res.status(403).json({ error: 'Persetujuan permintaan akun Duta hanya dapat dilakukan pihak Nasional.' });
      return;
    }
    const { decision, note } = req.body ?? {};
    if (!['disetujui', 'perlu_revisi', 'ditolak'].includes(String(decision))) {
      res.status(422).json({ error: 'Keputusan harus disetujui, perlu_revisi, atau ditolak.' });
      return;
    }
    if ((decision === 'perlu_revisi' || decision === 'ditolak') && !String(note || '').trim()) {
      res.status(422).json({ error: 'Catatan alasan wajib diisi saat meminta revisi atau menolak permohonan akun.' });
      return;
    }
    const db = getDb();
    const reqRow = db.prepare('SELECT * FROM account_requests WHERE id = ?').get(String(req.params.id)) as Record<string, unknown> | undefined;
    if (!reqRow) {
      res.status(404).json({ error: 'Permintaan akun tidak ditemukan.' });
      return;
    }
    if (!['menunggu', 'perlu_revisi'].includes(String(reqRow.status))) {
      res.status(409).json({ error: 'Permintaan akun ini sudah diputuskan sebelumnya.' });
      return;
    }
    const now = new Date().toISOString();
    const user = req.authUser!;
    db.prepare('UPDATE account_requests SET status = ?, decision_note = ?, decided_by = ?, decided_at = ? WHERE id = ?').run(
      String(decision),
      String(note || ''),
      user.fullName,
      now,
      String(reqRow.id)
    );

    const cleanEmail = String(reqRow.email).trim().toLowerCase();
    const provCode = String(reqRow.province_code);
    const provName = PROVINCE_BY_CODE.get(provCode)?.name ?? provCode;
    let inviteToken: string | null = null;

    if (decision === 'disetujui') {
      let linkedPers = db.prepare('SELECT id FROM personnel WHERE LOWER(email) = ? LIMIT 1').get(cleanEmail) as { id: string } | undefined;
      let personnelId = linkedPers?.id ?? null;
      const reqBatchId = resolveEffectiveBatchIdForRole(db, 'duta', reqRow.batch_id ? String(reqRow.batch_id) : undefined);
      if (!personnelId) {
        personnelId = crypto.randomUUID();
        const persRef = nextReferenceNumber(db, 'PERS');
        const memberNo = assignPersonnelMemberCode(db, 'duta', persRef);
        const reqChecklist = (() => {
          try {
            return JSON.parse(String(reqRow.docs_checklist_json || '{}')) as Record<string, unknown>;
          } catch {
            return {};
          }
        })();
        const hasAnyReqDoc = Object.values(reqChecklist).some(Boolean);
        db.prepare(
          `INSERT INTO personnel (id, member_number, reference_number, full_name, email, phone, province_code, school_name, npsn, batch_id, position_title, bidang, role_code, guardian_name, docs_checklist_json, personnel_status, verification_status, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Duta Pelajar Berbudaya', 'Bidang Pendidikan & Kebudayaan', 'duta', ?, ?, 'aktif', ?, ?, ?)`
        ).run(
          personnelId,
          memberNo,
          persRef,
          String(reqRow.full_name),
          cleanEmail,
          String(reqRow.phone || ''),
          provCode,
          String(reqRow.school_name || ''),
          String(reqRow.school_npsn || ''),
          reqBatchId,
          String(reqRow.guardian_name || ''),
          String(reqRow.docs_checklist_json || '{}'),
          hasAnyReqDoc ? 'menunggu_verifikasi' : 'belum_lengkap',
          now,
          now
        );
        db.prepare(
          `INSERT INTO personnel_batch_history (id, personnel_id, from_batch_id, to_batch_id, role_in_batch, action, reason, actor_name, started_at, created_at)
           VALUES (?, ?, NULL, ?, 'duta', 'PENEMPATAN_AWAL', 'Penempatan otomatis dari persetujuan permohonan akun', ?, ?, ?)`
        ).run(crypto.randomUUID(), personnelId, reqBatchId, user.fullName, now, now);
      }

      const ttlSetting = db.prepare("SELECT value FROM system_settings WHERE key = 'invite_expiry_hours'").get() as { value: string } | undefined;
      const ttlHours = Math.max(12, Math.min(336, Number(ttlSetting?.value || 72) || 72));
      inviteToken = crypto.randomBytes(20).toString('hex');
      const exp = new Date(Date.now() + ttlHours * 60 * 60 * 1000).toISOString();
      db.prepare(
        `INSERT INTO invitations (id, email, full_name, role, province_code, batch_id, personnel_id, token_hash, status, resend_count, last_sent_at, expires_at, created_by, created_at)
         VALUES (?, ?, ?, 'duta', ?, ?, ?, ?, 'undangan_terkirim', 0, ?, ?, ?, ?)`
      ).run(crypto.randomUUID(), cleanEmail, String(reqRow.full_name), provCode, reqBatchId, personnelId, sha256(inviteToken), now, exp, user.id, now);

      const appUrl = (process.env.APP_URL || 'https://satu.dutapelajarberbudaya.web.id').replace(/\/$/, '');
      await sendTransactionalEmail(db, {
        templateCode: 'undangan_akun',
        toEmail: cleanEmail,
        toName: String(reqRow.full_name),
        role: ROLE_LABELS.duta,
        provinsi: provName,
        referenceCode: String(reqRow.reference_number),
        tenggat: new Intl.DateTimeFormat('id-ID', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Jakarta' }).format(new Date(exp)),
        tautan: `${appUrl}/aktivasi-undangan?token=${inviteToken}`,
        tautanAktivasi: `${appUrl}/aktivasi-undangan?token=${inviteToken}`,
        fallbackSubject: `[SATU DPBI] Undangan Aktivasi Akun Duta Pelajar — ${provName}`,
        fallbackBody: `Yth. ${String(reqRow.full_name)},\n\nPermohonan akun Duta (${String(reqRow.reference_number)}) telah disetujui. Aktivasi akun Anda di: ${appUrl}/aktivasi-undangan?token=${inviteToken}`,
        actorId: user.id,
        actorName: user.fullName,
      });
    } else {
      await sendTransactionalEmail(db, {
        templateCode: decision === 'perlu_revisi' ? 'permohonan_akun_revisi' : 'permohonan_akun_ditolak',
        toEmail: cleanEmail,
        toName: String(reqRow.full_name),
        role: ROLE_LABELS.duta,
        provinsi: provName,
        referenceCode: String(reqRow.reference_number),
        catatanPemeriksa: String(note || ''),
        namaPemeriksa: user.fullName,
        fallbackSubject: `[SATU DPBI] Status Permohonan Akun ${String(reqRow.reference_number)}`,
        fallbackBody: `Yth. ${String(reqRow.full_name)},\n\nPermohonan akun ${String(reqRow.reference_number)} berstatus ${String(decision)}. Catatan: ${String(note || '-')}`,
        actorId: user.id,
        actorName: user.fullName,
      });
    }

    writeAuditLog(db, user, 'DECIDE_ACCOUNT_REQUEST', 'account_request', String(reqRow.reference_number), 'berhasil', String(decision));
    res.json({ ok: true, status: String(decision), inviteToken: IS_DEMO_MODE ? inviteToken : undefined });
  });

  // ==================== ORGANIZATION & BATCHES ====================
  app.get('/api/organization', requireAuth, requirePermission('organisasi', 'view'), (_req, res: Response) => {
    const db = getDb();
    const positions = db.prepare('SELECT * FROM organization_positions ORDER BY sort_order ASC, level ASC, title ASC').all();
    const delegations = db.prepare('SELECT * FROM delegations ORDER BY created_at DESC').all();
    const positionHistory = db.prepare('SELECT * FROM org_position_history ORDER BY created_at DESC LIMIT 60').all();
    res.json({ positions, delegations, positionHistory });
  });

  app.post('/api/organization/positions', requireAuth, requirePermission('organisasi', 'edit'), (req: AuthenticatedRequest, res: Response) => {
    const { title, bidang, level, holderPersonnelId, holderName, skNumber, termStartsAt, termEndsAt, parentId, category, roleBinding } = req.body ?? {};
    if (!title || !bidang) {
      res.status(422).json({ error: 'Nama jabatan dan bidang wajib diisi.' });
      return;
    }
    const db = getDb();
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const isVacant = !String(holderName || '').trim();
    db.prepare(
      `INSERT INTO organization_positions (id, title, bidang, level, holder_personnel_id, holder_name, sk_number, term_starts_at, term_ends_at, status, parent_id, category, sort_order, is_vacant, role_binding, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'aktif', ?, ?, 30, ?, ?, ?)`
    ).run(
      id,
      String(title),
      String(bidang),
      String(level || 'Nasional'),
      holderPersonnelId ? String(holderPersonnelId) : null,
      isVacant ? null : String(holderName),
      String(skNumber || ''),
      String(termStartsAt || ''),
      String(termEndsAt || ''),
      parentId ? String(parentId) : null,
      String(category || level || 'Bidang'),
      isVacant ? 1 : 0,
      roleBinding ? String(roleBinding) : null,
      now
    );
    if (!isVacant) {
      db.prepare(
        `INSERT INTO org_position_history (id, position_id, position_title, personnel_id, holder_name, bidang, province_code, sk_number, started_at, ended_at, change_reason, actor_name, created_at)
         VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, NULL, 'Penetapan jabatan baru', ?, ?)`
      ).run(crypto.randomUUID(), id, String(title), holderPersonnelId ? String(holderPersonnelId) : null, String(holderName), String(bidang), String(skNumber || ''), String(termStartsAt || now), req.authUser!.fullName, now);
    }
    writeAuditLog(db, req.authUser!, 'CREATE_ORG_POSITION', 'organization_position', id);
    res.status(201).json({ ok: true, id });
  });

  app.patch('/api/organization/positions/:id', requireAuth, requirePermission('organisasi', 'assign'), (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const posId = String(req.params.id);
    const existing = db.prepare('SELECT * FROM organization_positions WHERE id = ?').get(posId) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Jabatan organisasi tidak ditemukan.' });
      return;
    }
    const { holderPersonnelId, holderName, skNumber, termStartsAt, termEndsAt, isVacant, changeReason } = req.body ?? {};
    const vacate = Boolean(isVacant) || !String(holderName || '').trim();
    const now = new Date().toISOString();

    db.prepare('UPDATE org_position_history SET ended_at = ? WHERE position_id = ? AND ended_at IS NULL').run(now, posId);

    db.prepare(
      `UPDATE organization_positions SET
        holder_personnel_id = ?,
        holder_name = ?,
        sk_number = COALESCE(?, sk_number),
        term_starts_at = COALESCE(?, term_starts_at),
        term_ends_at = COALESCE(?, term_ends_at),
        is_vacant = ?
       WHERE id = ?`
    ).run(
      vacate ? null : (holderPersonnelId ? String(holderPersonnelId) : null),
      vacate ? null : String(holderName).trim(),
      skNumber ?? null,
      termStartsAt ?? null,
      termEndsAt ?? null,
      vacate ? 1 : 0,
      posId
    );

    if (!vacate) {
      db.prepare(
        `INSERT INTO org_position_history (id, position_id, position_title, personnel_id, holder_name, bidang, province_code, sk_number, started_at, ended_at, change_reason, actor_name, created_at)
         VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, NULL, ?, ?, ?)`
      ).run(
        crypto.randomUUID(),
        posId,
        String(existing.title),
        holderPersonnelId ? String(holderPersonnelId) : null,
        String(holderName).trim(),
        String(existing.bidang),
        skNumber ? String(skNumber) : (existing.sk_number ? String(existing.sk_number) : null),
        termStartsAt ? String(termStartsAt) : now,
        String(changeReason || 'Penetapan pejabat posisi organisasi'),
        req.authUser!.fullName,
        now
      );
      if (holderPersonnelId) {
        db.prepare(
          `UPDATE personnel SET position_title = ?, bidang = ?, updated_at = ? WHERE id = ? AND soft_deleted_at IS NULL`
        ).run(String(existing.title), String(existing.bidang), now, String(holderPersonnelId));
      }
    }

    writeAuditLog(db, req.authUser!, 'UPDATE_ORG_POSITION', 'organization_position', posId, 'berhasil', vacate ? 'Posisi dikosongkan (Kosong)' : `Diisi oleh ${String(holderName)}`);
    res.json({ ok: true });
  });

  app.post('/api/organization/delegations', requireAuth, requirePermission('organisasi', 'assign'), (req: AuthenticatedRequest, res: Response) => {
    const { delegateUserId, module, action, provinceCode, startsAt, endsAt, reason } = req.body ?? {};
    if (!delegateUserId || !module || !action || !startsAt || !endsAt || !reason) {
      res.status(422).json({ error: 'Semua data delegasi dan alasan wajib diisi.' });
      return;
    }
    const startMs = Date.parse(String(startsAt));
    const endMs = Date.parse(String(endsAt));
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || startMs >= endMs) {
      res.status(422).json({ error: 'Rentang waktu delegasi tidak valid: waktu mulai harus lebih awal dari waktu berakhir.' });
      return;
    }
    const user = req.authUser!;
    if (user.role !== 'super_admin' && !hasPermission(user.permissions, String(module) as never, String(action) as never)) {
      res.status(403).json({ error: 'Anda tidak dapat mendelegasikan kewenangan yang tidak Anda miliki.' });
      return;
    }
    const scopedProvince = user.role === 'koordinator_wilayah'
      ? (user.provinceCode || null)
      : (provinceCode ? String(provinceCode) : null);
    if (user.role === 'koordinator_wilayah' && (!scopedProvince || (provinceCode && String(provinceCode) !== user.provinceCode))) {
      res.status(403).json({ error: 'Koordinator Wilayah hanya dapat mendelegasikan kewenangan untuk provinsinya sendiri.' });
      return;
    }
    const db = getDb();
    const targetUser = db.prepare('SELECT id, full_name FROM users WHERE id = ?').get(String(delegateUserId)) as { id: string; full_name: string } | undefined;
    if (!targetUser) {
      res.status(404).json({ error: 'Pengguna penerima delegasi tidak ditemukan.' });
      return;
    }
    const id = crypto.randomUUID();
    db.prepare(
      `INSERT INTO delegations (id, delegate_user_id, delegate_name, grantor_user_id, grantor_name, module, action, province_code, starts_at, ends_at, reason, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'aktif', ?)`
    ).run(id, targetUser.id, targetUser.full_name, user.id, user.fullName, String(module), String(action), scopedProvince, String(startsAt), String(endsAt), String(reason), new Date().toISOString());
    writeAuditLog(db, user, 'CREATE_DELEGATION', 'delegation', id, 'berhasil', `${targetUser.full_name} -> ${module}:${action}`);
    res.status(201).json({ ok: true, id });
  });

  app.post('/api/organization/delegations/:id/revoke', requireAuth, requirePermission('organisasi', 'assign'), (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    db.prepare("UPDATE delegations SET status = 'dicabut' WHERE id = ?").run(String(req.params.id));
    writeAuditLog(db, req.authUser!, 'REVOKE_DELEGATION', 'delegation', String(req.params.id));
    res.json({ ok: true });
  });

  app.get('/api/batches', requireAuth, requirePermission('angkatan', 'view'), (_req, res: Response) => {
    const db = getDb();
    const rows = db
      .prepare(
        `SELECT b.*,
          (SELECT COUNT(*)
           FROM personnel p
           WHERE p.batch_id = b.id
             AND p.soft_deleted_at IS NULL
             AND p.archived_at IS NULL
             AND p.role_code IN ('duta', 'alumni')) AS personnel_count,
          (SELECT COUNT(*) FROM proposals pr WHERE pr.batch_id = b.id) AS proposal_count,
          (SELECT COUNT(*) FROM lkl_reports l JOIN proposals pr ON pr.id = l.proposal_id WHERE pr.batch_id = b.id) AS lkl_count
         FROM batches b
         ORDER BY b.batch_number DESC`
      )
      .all() as Record<string, unknown>[];
    const nonDutaRow = db
      .prepare(
        `SELECT COUNT(*) AS c
         FROM personnel
         WHERE soft_deleted_at IS NULL
           AND archived_at IS NULL
           AND role_code NOT IN ('duta', 'alumni')`
      )
      .get() as { c: number } | undefined;
    res.json({
      batches: rows.map((b) => ({
        id: String(b.id),
        batchNumber: Number(b.batch_number),
        name: String(b.name),
        openedAt: String(b.opened_at),
        closedAt: String(b.closed_at),
        briefingAt: String(b.briefing_at),
        termStartsAt: String(b.term_starts_at),
        termEndsAt: String(b.term_ends_at),
        durationMonths: Number(b.duration_months),
        status: String(b.status),
        activePersonnelCount: Number(b.personnel_count),
        proposalCount: Number(b.proposal_count),
        lklCount: Number(b.lkl_count),
      })),
      nonDutaCount: Number(nonDutaRow?.c || 0),
    });
  });

  app.post('/api/batches', requireAuth, requirePermission('angkatan', 'create'), (req: AuthenticatedRequest, res: Response) => {
    const { batchNumber, name, openedAt, closedAt, briefingAt, termStartsAt, termEndsAt, durationMonths, status } = req.body ?? {};
    if (!batchNumber || !name || !termStartsAt) {
      res.status(422).json({ error: 'Nomor angkatan, nama batch, dan tanggal mulai masa tugas wajib diisi.' });
      return;
    }
    const effectiveMonths = Number(durationMonths) > 0 ? Math.min(24, Math.max(1, Math.round(Number(durationMonths)))) : 3;
    const calculated = computeThreeMonthCohortDates(String(termStartsAt), effectiveMonths);
    const resolvedEnd = termEndsAt && String(termEndsAt).trim() ? String(termEndsAt).trim() : calculated.endDate;
    const db = getDb();
    const id = `batch-${batchNumber}-${Date.now()}`;
    db.prepare(
      `INSERT INTO batches (id, batch_number, name, opened_at, closed_at, briefing_at, term_starts_at, term_ends_at, duration_months, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id, Number(batchNumber), String(name),
      String(openedAt || calculated.startDate), String(closedAt || calculated.startDate), String(briefingAt || calculated.startDate),
      calculated.startDate, resolvedEnd, effectiveMonths, String(status || 'perencanaan'), new Date().toISOString()
    );
    writeAuditLog(db, req.authUser!, 'CREATE_BATCH', 'batch', id, 'berhasil', `Durasi ${effectiveMonths} bulan (${calculated.startDate} s.d. ${resolvedEnd})`);
    res.status(201).json({ ok: true, id, termStartsAt: calculated.startDate, termEndsAt: resolvedEnd, durationMonths: effectiveMonths });
  });

  app.patch('/api/batches/:id', requireAuth, requirePermission('angkatan', 'edit'), (req: AuthenticatedRequest, res: Response) => {
    const { status, durationMonths } = req.body ?? {};
    const db = getDb();
    db.prepare('UPDATE batches SET status = COALESCE(?, status), duration_months = COALESCE(?, duration_months) WHERE id = ?').run(
      status ?? null,
      durationMonths ? Number(durationMonths) : null,
      String(req.params.id)
    );
    writeAuditLog(db, req.authUser!, 'UPDATE_BATCH', 'batch', String(req.params.id), 'berhasil', `Status: ${status}`);
    res.json({ ok: true });
  });

  app.post('/api/batches/:id/complete', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const actor = req.authUser!;
    if (!['super_admin', 'wakil_super_admin'].includes(actor.role)) {
      res.status(403).json({
        error: 'Penyelesaian angkatan langsung dalam 1 klik hanya dapat dijalankan oleh Super Admin atau Wakil Super Admin.',
        code: 403,
      });
      return;
    }
    const batchId = String(req.params.id);
    const db = getDb();
    const batch = db.prepare('SELECT * FROM batches WHERE id = ?').get(batchId) as Record<string, unknown> | undefined;
    if (!batch) {
      res.status(404).json({ error: 'Angkatan tidak ditemukan.' });
      return;
    }
    const transitionToAlumni = req.body?.transitionToAlumni !== false;
    const notes = String(req.body?.notes || 'Penyelesaian angkatan resmi langsung oleh pimpinan tertinggi.');
    const now = new Date().toISOString();
    const alumniExp = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
    let transitionedCount = 0;

    db.exec('BEGIN IMMEDIATE;');
    try {
      db.prepare("UPDATE batches SET status = 'selesai' WHERE id = ?").run(batchId);
      if (transitionToAlumni) {
        const dutaPersonnel = db
          .prepare("SELECT id, user_id FROM personnel WHERE batch_id = ? AND role_code = 'duta' AND archived_at IS NULL")
          .all(batchId) as { id: string; user_id: string | null }[];
        for (const dp of dutaPersonnel) {
          db.prepare("UPDATE personnel SET personnel_status = 'alumni', role_code = 'alumni', updated_at = ? WHERE id = ?").run(now, dp.id);
          db.prepare("UPDATE personnel_batch_history SET action = 'TRANSISI_ALUMNI', ended_at = ? WHERE personnel_id = ? AND to_batch_id = ? AND ended_at IS NULL").run(now, dp.id, batchId);
          if (dp.user_id) {
            db.prepare(
              "UPDATE users SET role = 'alumni', account_status = 'alumni_terbatas', alumni_access_expires_at = ? WHERE id = ? AND role = 'duta'"
            ).run(alumniExp, dp.user_id);
          }
          transitionedCount += 1;
        }
      }
      writeAuditLog(
        db,
        actor,
        'COMPLETE_BATCH_DIRECT',
        'batch',
        batchId,
        'berhasil',
        `${String(batch.name)} diselesaikan langsung. Transisi alumni: ${transitionedCount} personel. Catatan: ${notes}`
      );
      writeActivityTimeline(
        db,
        'angkatan',
        `Angkatan Selesai: ${String(batch.name)}`,
        `Diselesaikan langsung oleh ${actor.fullName}${transitionToAlumni ? ` (${transitionedCount} Duta bertransisi ke Alumni dengan akses 30 hari)` : ''}.`,
        actor.fullName,
        null,
        batchId,
        `/angkatan/${batchId}`
      );
      db.exec('COMMIT;');
    } catch {
      db.exec('ROLLBACK;');
      res.status(500).json({ error: 'Gagal menyelesaikan angkatan.' });
      return;
    }

    dispatchAutomationEvent(db, 'batch.completed', batchId, {
      batchId,
      batchName: String(batch.name),
      transitionedCount,
      completedBy: actor.fullName,
    }, `batch-complete:${batchId}`);

    res.json({
      ok: true,
      id: batchId,
      status: 'selesai',
      transitionedCount,
    });
  });

  // ==================== PROPOSALS & APPROVAL MATRIX ====================
  app.get('/api/proposals', requireAuth, requirePermission('proposal', 'view'), (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const includeTrash = req.query.includeDeleted === '1';
    let sql = `SELECT p.*, b.name AS batch_name FROM proposals p LEFT JOIN batches b ON b.id = p.batch_id WHERE 1=1`;
    if (!includeTrash) {
      sql += ' AND p.soft_deleted_at IS NULL';
    }
    const params: string[] = [];

    if (user.role === 'duta') {
      sql += ' AND p.applicant_personnel_id = ?';
      params.push(user.personnelId || '__none__');
    } else if (user.role === 'koordinator_wilayah' && user.provinceCode) {
      sql += ' AND p.province_code = ?';
      params.push(user.provinceCode);
    }
    if (req.query.status) {
      sql += ' AND p.status = ?';
      params.push(String(req.query.status));
    }
    sql += ' ORDER BY p.created_at DESC';

    const rows = db.prepare(sql).all(...params) as Record<string, unknown>[];
    const matrixRules = db.prepare('SELECT * FROM approval_matrix_rules').all();
    const mapped = rows.map((r) => ({
      id: String(r.id),
      referenceNumber: String(r.reference_number),
      version: Number(r.version),
      title: String(r.title),
      applicantPersonnelId: String(r.applicant_personnel_id),
      applicantName: String(r.applicant_name),
      provinceCode: String(r.province_code),
      provinceName: PROVINCE_BY_CODE.get(String(r.province_code))?.name ?? String(r.province_code),
      batchId: String(r.batch_id),
      batchName: String(r.batch_name || r.batch_id),
      bidang: String(r.bidang),
      category: String(r.category),
      riskLevel: String(r.risk_level),
      usesDpbiIdentity: Boolean(r.uses_dpbi_identity),
      externalPermitNeeded: Boolean(r.external_permit_needed),
      assignedApproverRole: String(r.assigned_approver_role),
      bidangRelevant: user.role === 'pengurus_nasional' ? isRecordRelevantToBidang(user.bidang, String(r.bidang), String(r.category)) : true,
      objective: String(r.objective),
      targetAudience: String(r.target_audience),
      eventDate: String(r.event_date),
      eventTime: String(r.event_time),
      location: String(r.location),
      picName: String(r.pic_name),
      estimatedParticipants: Number(r.estimated_participants),
      activityMode: String(r.activity_mode),
      pdfFileId: r.pdf_file_id ? String(r.pdf_file_id) : null,
      pdfFileName: r.pdf_file_name ? String(r.pdf_file_name) : null,
      status: String(r.status),
      decisionNote: r.decision_note ? String(r.decision_note) : null,
      decidedBy: r.decided_by ? String(r.decided_by) : null,
      decidedAt: r.decided_at ? String(r.decided_at) : null,
      slaDueAt: r.sla_due_at ? String(r.sla_due_at) : null,
      escalatedTo: r.escalated_to ? String(r.escalated_to) : null,
      escalatedAt: r.escalated_at ? String(r.escalated_at) : null,
      cancelledReason: r.cancelled_reason ? String(r.cancelled_reason) : null,
      programId: r.program_id ? String(r.program_id) : null,
      rabSummary: String(r.rab_summary || ''),
      fundingSource: String(r.funding_source || ''),
      successIndicators: String(r.success_indicators || ''),
      partnerOrg: String(r.partner_org || ''),
      riskMitigation: String(r.risk_mitigation || ''),
      realizationSummary: String(r.realization_summary || ''),
      realizationBudgetPlanned: Number(r.realization_budget_planned || 0),
      realizationBudgetActual: Number(r.realization_budget_actual || 0),
      realizationProofFileId: r.realization_proof_file_id ? String(r.realization_proof_file_id) : null,
      realizationOutcomes: String(r.realization_outcomes || ''),
      realizationSubmittedAt: r.realization_submitted_at ? String(r.realization_submitted_at) : null,
      archivedAt: r.archived_at ? String(r.archived_at) : null,
      softDeletedAt: r.soft_deleted_at ? String(r.soft_deleted_at) : null,
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    }));

    const bidangOnly = req.query.bidangOnly === '1';
    res.json({
      proposals: bidangOnly ? mapped.filter((p) => p.bidangRelevant) : mapped,
      activeBidang: user.role === 'pengurus_nasional' ? resolveBidangDefinition(user.bidang) : null,
      matrixRules,
    });
  });

  app.get('/api/proposals/check-duplicate', requireAuth, requirePermission('proposal', 'view'), (req: AuthenticatedRequest, res: Response) => {
    const title = String(req.query.title || '').trim().toLowerCase();
    const eventDate = String(req.query.eventDate || '').trim();
    const provinceCode = String(req.query.provinceCode || req.authUser!.provinceCode || '').trim();
    const excludeId = String(req.query.excludeId || '');
    if (title.length < 4) {
      res.json({ duplicates: [] });
      return;
    }
    const db = getDb();
    const token = title.split(/\s+/).filter((w) => w.length >= 3).slice(0, 3).join('%');
    const rows = db
      .prepare(
        `SELECT id, reference_number, title, event_date, province_code, status
         FROM proposals
         WHERE id != ? AND status NOT IN ('ditolak', 'dibatalkan', 'diarsipkan')
           AND (LOWER(title) LIKE ? OR (event_date = ? AND province_code = ?))
         ORDER BY created_at DESC LIMIT 8`
      )
      .all(excludeId, `%${token || title}%`, eventDate, provinceCode) as Record<string, unknown>[];

    res.json({
      duplicates: rows.map((r) => ({
        id: String(r.id),
        referenceNumber: String(r.reference_number),
        title: String(r.title),
        eventDate: String(r.event_date),
        provinceName: PROVINCE_BY_CODE.get(String(r.province_code))?.name ?? String(r.province_code),
        status: String(r.status),
      })),
    });
  });

  app.get('/api/proposals/:id/versions', requireAuth, requirePermission('proposal', 'view'), (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const prop = db.prepare('SELECT id, applicant_personnel_id, province_code FROM proposals WHERE id = ?').get(String(req.params.id)) as Record<string, unknown> | undefined;
    if (!prop) {
      res.status(404).json({ error: 'Proposal tidak ditemukan.' });
      return;
    }
    const user = req.authUser!;
    if (user.role === 'duta' && prop.applicant_personnel_id !== user.personnelId && prop.applicant_personnel_id !== user.id) {
      writeAuditLog(db, user, 'ACCESS_DENIED_IDOR', 'proposal_versions', String(req.params.id), 'ditolak', 'Duta mencoba melihat versi proposal lain');
      res.status(403).json({ error: 'Anda hanya dapat melihat riwayat versi proposal milik sendiri.' });
      return;
    }
    if (user.role === 'koordinator_wilayah' && user.provinceCode !== prop.province_code) {
      writeAuditLog(db, user, 'ACCESS_DENIED_IDOR', 'proposal_versions', String(req.params.id), 'ditolak', 'Koordinator mencoba melihat versi proposal provinsi lain');
      res.status(403).json({ error: 'Proposal ini berada di luar wilayah provinsi Anda.' });
      return;
    }
    const versions = db.prepare('SELECT * FROM proposal_versions WHERE proposal_id = ? ORDER BY version DESC').all(String(req.params.id));
    res.json({ versions });
  });

  app.post('/api/proposals', requireAuth, requirePermission('proposal', 'create'), idempotencyGuard, (req: AuthenticatedRequest, res: Response) => {
    const b = req.body ?? {};
    const isDraft = Boolean(b.saveAsDraft);
    const estParticipants = b.estimatedParticipants ?? b.participantTarget ?? b.targetParticipants;
    const targetAudienceVal = b.targetAudience !== undefined ? String(b.targetAudience) : (isDraft ? '' : 'Pelajar');
    const propValidation = validateProposalFull(
      {
        title: String(b.title || ''),
        bidang: b.bidang ? String(b.bidang) : '',
        category: b.category ? String(b.category) : '',
        riskLevel: b.riskLevel ? String(b.riskLevel) : 'rendah',
        eventDate: b.eventDate ? String(b.eventDate) : '',
        location: b.location ? String(b.location) : '',
        estimatedParticipants: estParticipants ?? (isDraft ? 0 : undefined),
        activityMode: b.activityMode ? String(b.activityMode) : 'luring',
        objective: b.objective ? String(b.objective) : '',
        targetAudience: targetAudienceVal,
        pdfFileId: b.pdfFileId ? String(b.pdfFileId) : null,
        pdfUploadFailed: Boolean(b.pdfUploadFailed),
      },
      { saveAsDraft: isDraft, submittedAttempt: true }
    );
    if (!propValidation.valid) {
      res.status(422).json({
        error: propValidation.summaryMessage || propValidation.errors[0] || 'Data proposal belum lengkap.',
        code: 422,
        fieldErrors: propValidation.fieldErrors,
        incompleteSections: propValidation.incompleteSections,
        firstInvalidSectionIndex: propValidation.firstInvalidSectionIndex,
      });
      return;
    }
    const db = getDb();
    const user = req.authUser!;
    const provCode = String(b.provinceCode || user.provinceCode || '31');
    if ((user.role === 'duta' || user.role === 'koordinator_wilayah') && user.provinceCode && provCode !== user.provinceCode) {
      res.status(403).json({ error: 'Anda hanya dapat mengajukan proposal pada provinsi asal Anda.' });
      return;
    }
    if (b.pdfFileId) {
      const fRow = db.prepare('SELECT id FROM stored_files WHERE id = ? AND COALESCE(is_archived, 0) = 0 LIMIT 1').get(String(b.pdfFileId));
      if (!fRow) {
        res.status(422).json({
          error: 'Berkas PDF proposal tidak ditemukan atau unggahan gagal.',
          code: 422,
          fieldErrors: { pdfFileId: 'Berkas PDF tidak valid di server. Silakan unggah ulang.' },
        });
        return;
      }
    }
    const refNo = nextReferenceNumber(db, 'PROP');
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const slaDue = isDraft ? null : new Date(Date.now() + 72 * 60 * 60 * 1000).toISOString();
    const riskLevel = (['rendah', 'sedang', 'tinggi'].includes(b.riskLevel) ? b.riskLevel : 'rendah') as 'rendah' | 'sedang' | 'tinggi';
    const usesDpbiIdentity = b.usesDpbiIdentity !== false;
    const externalPermitNeeded = Boolean(b.externalPermitNeeded);
    const route = resolveProposalApprover({ category: String(b.category || 'Lokakarya / Literasi Pelajar'), riskLevel, usesDpbiIdentity, externalPermitNeeded });
    const initialStatus = isDraft
      ? 'draft'
      : route.approverRole === 'pengurus_nasional'
      ? 'menunggu_persetujuan_nasional'
      : 'diajukan';

    db.prepare(
      `INSERT INTO proposals (
        id, reference_number, version, title, applicant_personnel_id, applicant_name, province_code, batch_id,
        bidang, category, risk_level, uses_dpbi_identity, external_permit_needed, assigned_approver_role,
        objective, target_audience, event_date, event_time, location, pic_name, estimated_participants,
        activity_mode, pdf_file_id, pdf_file_name, program_id, rab_summary, funding_source, success_indicators, partner_org, risk_mitigation, realization_budget_planned, status, sla_due_at, created_at, updated_at
      ) VALUES (?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id, refNo, String(b.title).trim(), user.personnelId || user.id, user.fullName, provCode, String(b.batchId || user.batchId || 'batch-3'),
      String(b.bidang || 'Kebudayaan'), String(b.category || 'Lokakarya / Literasi Pelajar'), riskLevel, usesDpbiIdentity ? 1 : 0, externalPermitNeeded ? 1 : 0, route.approverRole,
      String(b.objective || ''), String(targetAudienceVal || 'Pelajar'), String(b.eventDate || (isDraft ? '' : '2026-12-10')), String(b.eventTime || '09:00 WIB'),
      String(b.location || ''), String(b.picName || user.fullName), Number(estParticipants ?? (isDraft ? 0 : 30)), String(b.activityMode || 'luring'),
      b.pdfFileId ? String(b.pdfFileId) : null, b.pdfFileName ? String(b.pdfFileName) : null, b.programId ? String(b.programId) : null,
      String(b.rabSummary || ''), String(b.fundingSource || ''), String(b.successIndicators || ''), String(b.partnerOrg || ''), String(b.riskMitigation || ''), Number(b.realizationBudgetPlanned || 0),
      initialStatus, slaDue, now, now
    );

    if (!isDraft) {
      recordApprovalHistory(db, {
        entityType: 'proposal',
        entityId: id,
        action: 'submit',
        fromStatus: null,
        toStatus: initialStatus,
        stageLabel: 'Pengajuan Awal Proposal',
        actor: user,
        note: String(b.title).trim(),
      });
    }

    if (b.pdfFileId) {
      db.prepare(
        `INSERT INTO proposal_versions (id, proposal_id, version, pdf_file_id, pdf_file_name, change_note, uploaded_by, created_at)
         VALUES (?, ?, 1, ?, ?, ?, ?, ?)`
      ).run(crypto.randomUUID(), id, String(b.pdfFileId), String(b.pdfFileName || 'proposal.pdf'), isDraft ? 'Simpan draft dokumen proposal' : 'Pengajuan awal dokumen proposal PDF', user.fullName, now);
    }

    writeAuditLog(db, user, isDraft ? 'SAVE_PROPOSAL_DRAFT' : 'SUBMIT_PROPOSAL', 'proposal', refNo);
    if (!isDraft) {
      writeActivityTimeline(db, 'Proposal', `Proposal Baru ${refNo}`, `${b.title} diajukan oleh ${user.fullName}.`, user.fullName, provCode, String(b.batchId || 'batch-3'), '/proposal');
    }

    res.status(201).json({ ok: true, id, referenceNumber: refNo, status: initialStatus, assignedApproverRole: route.approverRole });
  });

  app.patch('/api/proposals/:id', requireAuth, requirePermission('proposal', 'edit'), (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const id = String(req.params.id);
    const prop = db.prepare('SELECT * FROM proposals WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!prop) {
      res.status(404).json({ error: 'Proposal tidak ditemukan.' });
      return;
    }
    const user = req.authUser!;
    if (user.role === 'duta' && prop.applicant_personnel_id !== user.personnelId && prop.applicant_personnel_id !== user.id) {
      writeAuditLog(db, user, 'ACCESS_DENIED_IDOR', 'proposal', String(prop.reference_number), 'ditolak', 'Duta mencoba mengubah proposal lain');
      res.status(403).json({ error: 'Anda hanya dapat mengubah proposal milik sendiri.' });
      return;
    }
    if (user.role === 'koordinator_wilayah' && user.provinceCode !== prop.province_code) {
      writeAuditLog(db, user, 'ACCESS_DENIED_IDOR', 'proposal', String(prop.reference_number), 'ditolak', 'Koordinator mencoba mengubah proposal luar provinsi');
      res.status(403).json({ error: 'Koordinator hanya dapat mengubah proposal di provinsinya.' });
      return;
    }
    if (prop.soft_deleted_at) {
      res.status(409).json({ error: 'Draft proposal berada di tempat sampah sementara. Pulihkan terlebih dahulu sebelum mengubah.' });
      return;
    }
    if (['ditolak', 'dibatalkan', 'diarsipkan'].includes(String(prop.status))) {
      res.status(409).json({ error: 'Proposal dengan status final (ditolak/dibatalkan/diarsipkan) tidak dapat diubah.' });
      return;
    }
    const b = req.body ?? {};
    if (b.expectedUpdatedAt && String(b.expectedUpdatedAt) !== String(prop.updated_at)) {
      res.status(409).json({
        error: 'Proposal ini telah diperbarui oleh pihak lain atau sesi lain. Muat ulang versi terbaru sebelum menyimpan perubahan agar data tidak tertimpa.',
        code: 409,
        conflict: true,
        latestRecord: {
          id: String(prop.id),
          title: String(prop.title),
          status: String(prop.status),
          updatedAt: String(prop.updated_at),
        },
      });
      return;
    }
    const submitNow = Boolean(b.submitNow);
    const mergedTitle = String(b.title !== undefined ? b.title : prop.title || '').trim();
    const mergedBidang = String(b.bidang !== undefined ? b.bidang : prop.bidang || '').trim();
    const mergedCategory = String(b.category !== undefined ? b.category : prop.category || '').trim();
    const mergedEventDate = String(b.eventDate !== undefined ? b.eventDate : prop.event_date || '').trim();
    const mergedLocation = String(b.location !== undefined ? b.location : prop.location || '').trim();
    const mergedObjective = String(b.objective !== undefined ? b.objective : prop.objective || '').trim();
    const mergedTargetAudience = String(b.targetAudience !== undefined ? b.targetAudience : prop.target_audience || 'Pelajar').trim();
    const mergedEstimatedParticipants =
      b.estimatedParticipants !== undefined
        ? Number(b.estimatedParticipants)
        : Number(prop.estimated_participants || 0);
    const mergedPdfFileId = b.pdfFileId !== undefined ? (b.pdfFileId ? String(b.pdfFileId) : null) : (prop.pdf_file_id ? String(prop.pdf_file_id) : null);
    if (submitNow) {
      const patchValidation = validateProposalFull(
        {
          title: mergedTitle,
          bidang: mergedBidang,
          category: mergedCategory,
          eventDate: mergedEventDate,
          location: mergedLocation,
          estimatedParticipants: mergedEstimatedParticipants,
          objective: mergedObjective,
          targetAudience: mergedTargetAudience,
          pdfFileId: mergedPdfFileId,
          pdfUploadFailed: Boolean(b.pdfUploadFailed),
        },
        { saveAsDraft: false, submittedAttempt: true }
      );
      if (!patchValidation.valid) {
        res.status(422).json({
          error: patchValidation.summaryMessage || patchValidation.errors[0] || 'Data proposal belum lengkap untuk diajukan.',
          code: 422,
          fieldErrors: patchValidation.fieldErrors,
          incompleteSections: patchValidation.incompleteSections,
          firstInvalidSectionIndex: patchValidation.firstInvalidSectionIndex,
        });
        return;
      }
    }
    if (b.pdfFileId) {
      const fRow = db.prepare('SELECT id FROM stored_files WHERE id = ? AND COALESCE(is_archived, 0) = 0 LIMIT 1').get(String(b.pdfFileId));
      if (!fRow) {
        res.status(422).json({
          error: 'Berkas PDF proposal tidak ditemukan di server.',
          code: 422,
          fieldErrors: { pdfFileId: 'Berkas PDF tidak valid di server.' },
        });
        return;
      }
    }
    const riskLevel = (['rendah', 'sedang', 'tinggi'].includes(b.riskLevel) ? b.riskLevel : prop.risk_level) as 'rendah' | 'sedang' | 'tinggi';
    const usesDpbiIdentity = b.usesDpbiIdentity !== undefined ? Boolean(b.usesDpbiIdentity) : Boolean(prop.uses_dpbi_identity);
    const externalPermitNeeded = b.externalPermitNeeded !== undefined ? Boolean(b.externalPermitNeeded) : Boolean(prop.external_permit_needed);
    const route = resolveProposalApprover({
      category: String(b.category || prop.category),
      riskLevel,
      usesDpbiIdentity,
      externalPermitNeeded,
    });
    const nextStatus = submitNow
      ? route.approverRole === 'pengurus_nasional'
        ? 'menunggu_persetujuan_nasional'
        : 'diajukan'
      : String(prop.status);
    const now = new Date().toISOString();
    const nextSla = submitNow && !prop.sla_due_at ? new Date(Date.now() + 72 * 60 * 60 * 1000).toISOString() : (prop.sla_due_at ? String(prop.sla_due_at) : null);

    db.prepare(
      `UPDATE proposals SET
        title = COALESCE(?, title),
        bidang = COALESCE(?, bidang),
        category = COALESCE(?, category),
        risk_level = ?,
        uses_dpbi_identity = ?,
        external_permit_needed = ?,
        assigned_approver_role = ?,
        objective = COALESCE(?, objective),
        event_date = COALESCE(?, event_date),
        location = COALESCE(?, location),
        estimated_participants = COALESCE(?, estimated_participants),
        activity_mode = COALESCE(?, activity_mode),
        pdf_file_id = COALESCE(?, pdf_file_id),
        pdf_file_name = COALESCE(?, pdf_file_name),
        program_id = COALESCE(?, program_id),
        status = ?,
        sla_due_at = ?,
        updated_at = ?
       WHERE id = ?`
    ).run(
      b.title ?? null, b.bidang ?? null, b.category ?? null, riskLevel, usesDpbiIdentity ? 1 : 0, externalPermitNeeded ? 1 : 0,
      route.approverRole, b.objective ?? null, b.eventDate ?? null, b.location ?? null,
      b.estimatedParticipants ? Number(b.estimatedParticipants) : null, b.activityMode ?? null,
      b.pdfFileId ?? null, b.pdfFileName ?? null, b.programId ?? null, nextStatus, nextSla, now, id
    );

    if (String(prop.status) === 'disetujui' || b.eventDate !== undefined || b.location !== undefined || b.title !== undefined) {
      const updated = db.prepare('SELECT * FROM proposals WHERE id = ?').get(id) as Record<string, unknown> | undefined;
      if (updated) {
        onProposalScheduleUpdated(db, updated);
      }
    }

    writeAuditLog(db, user, submitNow ? 'SUBMIT_PROPOSAL_FROM_DRAFT' : 'UPDATE_PROPOSAL_DRAFT', 'proposal', String(prop.reference_number));
    res.json({ ok: true, status: nextStatus, assignedApproverRole: route.approverRole });
  });

  app.post('/api/proposals/:id/decide', requireAuth, requirePermission('proposal', 'review'), (req: AuthenticatedRequest, res: Response) => {
    const { decision, note } = req.body ?? {};
    const valid = ['disetujui', 'perlu_revisi', 'ditolak'];
    if (!valid.includes(String(decision))) {
      res.status(422).json({ error: 'Keputusan harus disetujui, perlu_revisi, atau ditolak.' });
      return;
    }
    if ((decision === 'perlu_revisi' || decision === 'ditolak') && !String(note || '').trim()) {
      res.status(422).json({ error: 'Alasan atau catatan wajib diisi untuk revisi atau penolakan.' });
      return;
    }
    const db = getDb();
    const prop = db.prepare('SELECT * FROM proposals WHERE id = ?').get(String(req.params.id)) as Record<string, unknown> | undefined;
    if (!prop) {
      res.status(404).json({ error: 'Proposal tidak ditemukan.' });
      return;
    }
    const user = req.authUser!;
    if (user.role === 'koordinator_wilayah' && user.provinceCode !== prop.province_code) {
      writeAuditLog(db, user, 'ACCESS_DENIED_IDOR', 'proposal', String(prop.reference_number), 'ditolak', 'Koordinator mencoba memutus proposal provinsi lain');
      res.status(403).json({ error: 'Koordinator hanya dapat memeriksa proposal dari provinsinya sendiri.' });
      return;
    }
    if (prop.applicant_personnel_id === user.personnelId || prop.applicant_personnel_id === user.id) {
      res.status(403).json({ error: 'Pengusul tidak dapat menyetujui atau memeriksa proposalnya sendiri (pemisahan wewenang).' });
      return;
    }
    if (['disetujui', 'ditolak', 'dibatalkan', 'diarsipkan'].includes(String(prop.status))) {
      res.status(409).json({ error: 'Proposal ini sudah memiliki keputusan final dan tidak dapat diputuskan ulang.' });
      return;
    }
    if (decision === 'disetujui' && !hasScopedUserPermission(user, 'proposal', 'approve', String(prop.province_code))) {
      if (!(user.role === 'koordinator_wilayah' && prop.assigned_approver_role === 'koordinator_wilayah' && user.provinceCode === prop.province_code)) {
        res.status(403).json({ error: 'Proposal ini memerlukan persetujuan Pengurus Nasional sesuai Approval Matrix.' });
        return;
      }
    }

    const now = new Date().toISOString();
    const prevStatus = String(prop.status);
    db.prepare('UPDATE proposals SET status = ?, decision_note = ?, decided_by = ?, decided_at = ?, updated_at = ? WHERE id = ?').run(
      String(decision), String(note || ''), user.fullName, now, now, String(prop.id)
    );
    recordApprovalHistory(db, {
      entityType: 'proposal',
      entityId: String(prop.id),
      action: String(decision),
      fromStatus: prevStatus,
      toStatus: String(decision),
      stageLabel: decision === 'disetujui' ? 'Keputusan Akhir (Disetujui)' : decision === 'ditolak' ? 'Keputusan Akhir (Ditolak)' : 'Pengembalian Revisi',
      actor: user,
      note: String(note || ''),
      diff: computeObjectDiff(prop, { ...prop, status: decision, decision_note: note }, ['status', 'decision_note']),
    });

    const applicantUser = db.prepare('SELECT id FROM users WHERE personnel_id = ?').get(String(prop.applicant_personnel_id)) as { id: string } | undefined;
    if (applicantUser) {
      createNotificationIdempotent(db, {
        userId: applicantUser.id,
        title: `Status Proposal ${prop.reference_number}: ${String(decision).replace(/_/g, ' ')}`,
        message: String(note || prop.title),
        category: 'proposal',
        targetPath: '/proposal',
        eventKey: `proposal:${prop.id}:${decision}:${now.slice(0, 16)}`,
      });
    }

    let workflowEffects: { eventId?: string; createdTaskIds?: string[]; cancelledEventCount?: number; cancelledTaskCount?: number } | null = null;
    if (decision === 'disetujui') {
      workflowEffects = onProposalApproved(db, prop, user);
      dispatchAutomationEvent(
        db,
        'proposal.approved',
        String(prop.id),
        { referenceNumber: String(prop.reference_number), title: String(prop.title), eventId: workflowEffects?.eventId },
        `prop-app:${prop.id}`
      );
    } else if (decision === 'ditolak') {
      workflowEffects = onProposalCancelledOrRejected(db, prop, user, 'ditolak', String(note || ''));
      dispatchAutomationEvent(
        db,
        'proposal.cancelled',
        String(prop.id),
        { referenceNumber: String(prop.reference_number), status: 'ditolak', ...workflowEffects },
        `prop-rej:${prop.id}`
      );
    }

    writeAuditLog(db, user, `DECIDE_PROPOSAL_${String(decision).toUpperCase()}`, 'proposal', String(prop.reference_number), 'berhasil', String(note || ''));
    writeActivityTimeline(db, 'Proposal', `Proposal ${prop.reference_number} ${String(decision).replace(/_/g, ' ')}`, `${prop.title} ditindaklanjuti oleh ${user.fullName}.`, user.fullName, String(prop.province_code), String(prop.batch_id), '/proposal');

    res.json({ ok: true, workflowEffects });
  });

  app.post('/api/proposals/:id/cancel', requireAuth, requirePermission('proposal', 'edit'), (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const id = String(req.params.id);
    const prop = db.prepare('SELECT * FROM proposals WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!prop) {
      res.status(404).json({ error: 'Proposal tidak ditemukan.' });
      return;
    }
    const user = req.authUser!;
    const isOwner = prop.applicant_personnel_id === user.personnelId || prop.applicant_personnel_id === user.id;
    const isElevated = ['super_admin', 'wakil_super_admin', 'sekretariat_nasional'].includes(user.role);
    const isKorwilScope = user.role === 'koordinator_wilayah' && user.provinceCode === prop.province_code;
    if (!isOwner && !isElevated && !isKorwilScope) {
      res.status(403).json({ error: 'Anda tidak berwenang membatalkan proposal ini.' });
      return;
    }
    const reason = String((req.body ?? {}).reason || '').trim();
    if (reason.length < 5) {
      res.status(422).json({ error: 'Alasan pembatalan minimal 5 karakter wajib diisi.' });
      return;
    }
    if (['ditolak', 'dibatalkan', 'diarsipkan'].includes(String(prop.status))) {
      res.status(409).json({ error: 'Proposal sudah berada pada status akhir.' });
      return;
    }
    const now = new Date().toISOString();
    const prevStatus = String(prop.status);
    db.prepare('UPDATE proposals SET status = ?, decision_note = ?, updated_at = ? WHERE id = ?').run(
      'dibatalkan',
      `Dibatalkan oleh ${user.fullName}: ${reason}`,
      now,
      id
    );
    recordApprovalHistory(db, {
      entityType: 'proposal',
      entityId: id,
      action: 'dibatalkan',
      fromStatus: prevStatus,
      toStatus: 'dibatalkan',
      stageLabel: 'Pembatalan Proposal',
      actor: user,
      note: reason,
    });
    const syncEffects = onProposalCancelledOrRejected(db, prop, user, 'dibatalkan', reason);
    dispatchAutomationEvent(
      db,
      'proposal.cancelled',
      id,
      { referenceNumber: String(prop.reference_number), status: 'dibatalkan', reason, ...syncEffects },
      `prop-can:${id}`
    );
    writeAuditLog(db, user, 'CANCEL_PROPOSAL', 'proposal', String(prop.reference_number), 'berhasil', reason);
    res.json({ ok: true, status: 'dibatalkan', syncEffects });
  });

  app.post('/api/proposals/:id/revise', requireAuth, requirePermission('proposal', 'edit'), (req: AuthenticatedRequest, res: Response) => {
    const { pdfFileId, pdfFileName, changeNote } = req.body ?? {};
    const db = getDb();
    const prop = db.prepare('SELECT * FROM proposals WHERE id = ?').get(String(req.params.id)) as Record<string, unknown> | undefined;
    if (!prop) {
      res.status(404).json({ error: 'Proposal tidak ditemukan.' });
      return;
    }
    const user = req.authUser!;
    if (user.role === 'duta' && prop.applicant_personnel_id !== user.personnelId && prop.applicant_personnel_id !== user.id) {
      writeAuditLog(db, user, 'ACCESS_DENIED_IDOR', 'proposal', String(prop.reference_number), 'ditolak', 'Duta mencoba merevisi proposal lain');
      res.status(403).json({ error: 'Anda hanya dapat mengirim revisi untuk proposal milik sendiri.' });
      return;
    }
    if (user.role === 'koordinator_wilayah' && user.provinceCode !== prop.province_code) {
      writeAuditLog(db, user, 'ACCESS_DENIED_IDOR', 'proposal', String(prop.reference_number), 'ditolak', 'Koordinator mencoba merevisi proposal provinsi lain');
      res.status(403).json({ error: 'Proposal ini berada di luar wilayah provinsi Anda.' });
      return;
    }
    if (!['draft', 'perlu_revisi', 'perlu_kelengkapan'].includes(String(prop.status))) {
      res.status(409).json({ error: 'Revisi hanya dapat dikirim untuk proposal berstatus draft, perlu revisi, atau perlu kelengkapan.' });
      return;
    }
    const nextVersion = Number(prop.version) + 1;
    const now = new Date().toISOString();
    const prevStatus = String(prop.status);
    const nextStatus = prop.assigned_approver_role === 'pengurus_nasional' ? 'menunggu_persetujuan_nasional' : 'diajukan';
    const nextSla = new Date(Date.now() + 72 * 60 * 60 * 1000).toISOString();

    db.prepare('UPDATE proposals SET version = ?, pdf_file_id = COALESCE(?, pdf_file_id), pdf_file_name = COALESCE(?, pdf_file_name), status = ?, sla_due_at = ?, updated_at = ? WHERE id = ?').run(
      nextVersion, pdfFileId ?? null, pdfFileName ?? null, nextStatus, nextSla, now, String(prop.id)
    );
    db.prepare(
      `INSERT INTO proposal_versions (id, proposal_id, version, pdf_file_id, pdf_file_name, change_note, uploaded_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(crypto.randomUUID(), String(prop.id), nextVersion, pdfFileId ?? prop.pdf_file_id, pdfFileName ?? prop.pdf_file_name, String(changeNote || `Revisi versi ${nextVersion}`), user.fullName, now);

    recordApprovalHistory(db, {
      entityType: 'proposal',
      entityId: String(prop.id),
      action: 'revise',
      fromStatus: prevStatus,
      toStatus: nextStatus,
      stageLabel: `Pengiriman Ulang Revisi v${nextVersion}`,
      actor: user,
      note: String(changeNote || `Revisi versi ${nextVersion}`),
      diff: computeObjectDiff(prop, { ...prop, version: nextVersion, pdf_file_name: pdfFileName ?? prop.pdf_file_name, status: nextStatus }, ['version', 'pdf_file_name', 'status']),
    });

    writeAuditLog(db, user, 'REVISE_PROPOSAL', 'proposal', String(prop.reference_number), 'berhasil', `Versi ${nextVersion}`);
    res.json({ ok: true, version: nextVersion });
  });

  app.post('/api/proposals/:id/complete', requireAuth, requirePermission('proposal', 'edit'), (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const id = String(req.params.id);
    const prop = db.prepare('SELECT * FROM proposals WHERE id = ? AND soft_deleted_at IS NULL').get(id) as Record<string, unknown> | undefined;
    if (!prop) {
      res.status(404).json({ error: 'Proposal tidak ditemukan.' });
      return;
    }
    const user = req.authUser!;
    const isOwner = prop.applicant_personnel_id === user.personnelId || prop.applicant_personnel_id === user.id;
    const isElevated = ['super_admin', 'wakil_super_admin', 'sekretariat_nasional', 'pengurus_nasional'].includes(user.role);
    const isKorwilScope = user.role === 'koordinator_wilayah' && user.provinceCode === prop.province_code;
    if (!isOwner && !isElevated && !isKorwilScope) {
      res.status(403).json({ error: 'Anda tidak berwenang menandai penyelesaian proposal ini.' });
      return;
    }
    if (String(prop.status) !== 'disetujui') {
      res.status(422).json({ error: 'Hanya proposal berstatus disetujui yang dapat ditandai selesai melaksanakan kegiatan.' });
      return;
    }

    const nowIso = new Date().toISOString();
    const completedAt = req.body?.completedAt && Number.isFinite(Date.parse(String(req.body.completedAt)))
      ? new Date(String(req.body.completedAt)).toISOString()
      : nowIso;
    const dueAt = computeLklDueAtIso(completedAt);
    const organizerUser = db
      .prepare('SELECT id FROM users WHERE personnel_id = ? LIMIT 1')
      .get(String(prop.applicant_personnel_id || '')) as { id: string } | undefined;

    const existingLkl = db
      .prepare("SELECT id, created_at FROM lkl_reports WHERE proposal_id = ? AND soft_deleted_at IS NULL AND status != 'draft' ORDER BY created_at DESC LIMIT 1")
      .get(id) as { id: string; created_at: string } | undefined;

    const obId = `obl-${id}`;
    const nextStatus = existingLkl ? 'terpenuhi' : (Date.parse(dueAt) < Date.now() ? 'terlambat' : 'menunggu');

    db.prepare(
      `INSERT INTO lkl_obligations (
         id, proposal_id, reference_number, activity_title, province_code, organizer_user_id, organizer_personnel_id,
         activity_completed_at, due_at, status, lkl_report_id, fulfilled_at, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(proposal_id) DO UPDATE SET
         activity_completed_at = excluded.activity_completed_at,
         due_at = excluded.due_at,
         status = CASE WHEN lkl_obligations.status = 'terpenuhi' THEN 'terpenuhi' ELSE excluded.status END,
         updated_at = excluded.updated_at`
    ).run(
      obId,
      id,
      String(prop.reference_number),
      String(prop.title),
      prop.province_code ? String(prop.province_code) : null,
      organizerUser?.id || null,
      prop.applicant_personnel_id ? String(prop.applicant_personnel_id) : null,
      completedAt,
      dueAt,
      nextStatus,
      existingLkl?.id || null,
      existingLkl?.created_at || null,
      nowIso,
      nowIso
    );

    if (organizerUser && !existingLkl) {
      createNotificationIdempotent(db, {
        userId: organizerUser.id,
        title: `Kewajiban LKL 7 Hari Dibuka: ${String(prop.reference_number)}`,
        message: `Kegiatan "${String(prop.title)}" ditandai selesai. Unggah Laporan Kegiatan Lapangan (LKL) paling lambat ${dueAt.slice(0, 10)}.`,
        category: 'lkl',
        targetPath: '/laporan-kegiatan/baru',
        eventKey: `lkl-obl-open:${id}`,
      });
    }

    const remSummary = computeLklRemainingSummary(dueAt);
    writeAuditLog(db, user, 'COMPLETE_PROPOSAL_ACTIVITY', 'proposal', String(prop.reference_number), 'berhasil', `Batas LKL: ${dueAt}`);
    res.json({
      ok: true,
      obligation: {
        id: obId,
        proposalId: id,
        referenceNumber: String(prop.reference_number),
        activityCompletedAt: completedAt,
        dueAt,
        status: nextStatus,
        effectiveStatus: nextStatus,
        remainingHours: nextStatus === 'terpenuhi' ? 0 : Math.max(0, remSummary.hoursRemaining),
        remainingDays: nextStatus === 'terpenuhi' ? 0 : Math.max(0, remSummary.daysRemaining),
        overdueHours: nextStatus === 'terpenuhi' || !remSummary.isOverdue ? 0 : Math.abs(remSummary.hoursRemaining),
        remainingLabel: remSummary.label,
      },
    });
  });

  // ==================== LKL & COORDINATOR REPORTS ====================
  app.get('/api/lkl', requireAuth, requirePermission('lkl', 'view'), (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    let sql = 'SELECT * FROM lkl_reports WHERE soft_deleted_at IS NULL';
    const params: string[] = [];
    if (user.role === 'duta') {
      sql += ' AND submitter_personnel_id = ?';
      params.push(user.personnelId || '__none__');
    } else if (user.role === 'koordinator_wilayah' && user.provinceCode) {
      sql += ' AND province_code = ?';
      params.push(user.provinceCode);
    }
    sql += ' ORDER BY created_at DESC';
    const rows = db.prepare(sql).all(...params) as Record<string, unknown>[];
    res.json({
      reports: rows.map((r) => ({
        id: String(r.id),
        referenceNumber: String(r.reference_number),
        version: Number(r.version),
        activityName: String(r.activity_name),
        proposalId: r.proposal_id ? String(r.proposal_id) : null,
        proposalRef: r.proposal_ref ? String(r.proposal_ref) : null,
        submitterPersonnelId: String(r.submitter_personnel_id),
        submitterName: String(r.submitter_name),
        provinceCode: String(r.province_code),
        provinceName: PROVINCE_BY_CODE.get(String(r.province_code))?.name ?? String(r.province_code),
        regency: String(r.regency || ''),
        district: String(r.district || ''),
        village: String(r.village || ''),
        venueName: String(r.venue_name || ''),
        venueAddress: String(r.venue_address || ''),
        eventDate: String(r.event_date),
        startTime: String(r.start_time),
        endTime: String(r.end_time),
        category: String(r.category),
        activityMode: String(r.activity_mode) as 'luring' | 'daring',
        platformName: r.platform_name ? String(r.platform_name) : null,
        platformLink: r.platform_link ? String(r.platform_link) : null,
        picName: String(r.pic_name),
        participantCount: Number(r.participant_count),
        summary: String(r.summary),
        outcomes: String(r.outcomes),
        obstacles: String(r.obstacles || ''),
        followUp: String(r.follow_up || ''),
        pdfFileId: r.pdf_file_id ? String(r.pdf_file_id) : null,
        pdfFileName: r.pdf_file_name ? String(r.pdf_file_name) : null,
        photoFileIds: JSON.parse(String(r.photo_file_ids_json || '[]')),
        status: String(r.status),
        approvalStage: String(r.approval_stage || 'pengajuan'),
        korwilReviewedBy: r.korwil_reviewed_by ? String(r.korwil_reviewed_by) : null,
        korwilReviewedAt: r.korwil_reviewed_at ? String(r.korwil_reviewed_at) : null,
        sekretariatReviewedBy: r.sekretariat_reviewed_by ? String(r.sekretariat_reviewed_by) : null,
        sekretariatReviewedAt: r.sekretariat_reviewed_at ? String(r.sekretariat_reviewed_at) : null,
        finalizedBy: r.finalized_by ? String(r.finalized_by) : null,
        finalizedAt: r.finalized_at ? String(r.finalized_at) : null,
        archivedAt: r.archived_at ? String(r.archived_at) : null,
        impactSummary: String(r.impact_summary || ''),
        partnerOrg: String(r.partner_org || ''),
        achievementIndicators: String(r.achievement_indicators || ''),
        completenessChecklist: (() => {
          try { return JSON.parse(String(r.completeness_checklist_json || '{}')); } catch { return {}; }
        })(),
        reviewNote: r.review_note ? String(r.review_note) : null,
        reviewedBy: r.reviewed_by ? String(r.reviewed_by) : null,
        reviewedAt: r.reviewed_at ? String(r.reviewed_at) : null,
        programId: r.program_id ? String(r.program_id) : null,
        createdAt: String(r.created_at),
      })),
    });
  });

  app.get('/api/lkl/obligations', requireAuth, requirePermission('lkl', 'view'), (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    syncLklObligationsFromCompletedProposals(db);
    const user = req.authUser!;
    const conds: string[] = ['1=1'];
    const params: string[] = [];
    if (user.role === 'duta') {
      conds.push('(organizer_personnel_id = ? OR organizer_user_id = ?)');
      params.push(user.personnelId || '__none__', user.id);
    } else if (user.role === 'koordinator_wilayah' && user.provinceCode) {
      conds.push('province_code = ?');
      params.push(user.provinceCode);
    } else if (req.query.provinceCode) {
      conds.push('province_code = ?');
      params.push(String(req.query.provinceCode));
    }
    if (req.query.status) {
      conds.push('status = ?');
      params.push(String(req.query.status));
    }
    const rows = db
      .prepare(`SELECT * FROM lkl_obligations WHERE ${conds.join(' AND ')} ORDER BY CASE WHEN status = 'terlambat' THEN 0 WHEN status = 'menunggu' THEN 1 ELSE 2 END, due_at ASC LIMIT 120`)
      .all(...params) as Record<string, unknown>[];

    const obligations = rows.map((o) => {
      const storedStatus = String(o.status || 'menunggu');
      const rem = computeLklRemainingSummary(String(o.due_at));
      const effectiveStatus = storedStatus === 'terpenuhi' ? 'terpenuhi' : rem.isOverdue ? 'terlambat' : storedStatus;
      const pCode = o.province_code ? String(o.province_code) : null;
      return {
        id: String(o.id),
        proposalId: String(o.proposal_id),
        referenceNumber: String(o.reference_number),
        activityTitle: String(o.activity_title),
        provinceCode: pCode,
        provinceName: pCode ? PROVINCE_BY_CODE.get(pCode)?.name ?? pCode : 'Nasional',
        organizerUserId: o.organizer_user_id ? String(o.organizer_user_id) : null,
        organizerPersonnelId: o.organizer_personnel_id ? String(o.organizer_personnel_id) : null,
        activityCompletedAt: String(o.activity_completed_at),
        dueAt: String(o.due_at),
        status: effectiveStatus,
        lklReportId: o.lkl_report_id ? String(o.lkl_report_id) : null,
        fulfilledAt: o.fulfilled_at ? String(o.fulfilled_at) : null,
        remainingHours: effectiveStatus === 'terpenuhi' ? 0 : Math.max(0, rem.hoursRemaining),
        remainingDays: effectiveStatus === 'terpenuhi' ? 0 : Math.max(0, rem.daysRemaining),
        overdueHours: effectiveStatus === 'terpenuhi' || !rem.isOverdue ? 0 : Math.abs(rem.hoursRemaining),
        remainingLabel: effectiveStatus === 'terpenuhi' ? 'Terpenuhi' : rem.label,
      };
    });

    res.json({
      obligations,
      summary: {
        total: obligations.length,
        pending: obligations.filter((o) => o.status === 'menunggu').length,
        overdue: obligations.filter((o) => o.status === 'terlambat').length,
        fulfilled: obligations.filter((o) => o.status === 'terpenuhi').length,
      },
    });
  });

  app.post('/api/lkl', requireAuth, requirePermission('lkl', 'create'), idempotencyGuard, (req: AuthenticatedRequest, res: Response) => {
    const b = req.body ?? {};
    const saveAsDraft = Boolean(b.saveAsDraft);
    const mode = (b.activityMode || b.deliveryMode) === 'daring' ? 'daring' : 'luring';
    const resolvedVenueName = String(b.venueName !== undefined ? b.venueName : (b.locationName || '')).trim();
    const lklValidation = validateLklFull(
      {
        activityName: String(b.activityName || ''),
        activityMode: mode,
        eventDate: b.eventDate ? String(b.eventDate) : '',
        participantCount: b.participantCount ?? (saveAsDraft ? 0 : undefined),
        regency: b.regency ? String(b.regency) : '',
        venueName: resolvedVenueName,
        platformName: b.platformName ? String(b.platformName) : '',
        platformLink: b.platformLink ? String(b.platformLink) : '',
        summary: b.summary ? String(b.summary) : '',
        outcomes: b.outcomes ? String(b.outcomes) : '',
        pdfFileId: b.pdfFileId ? String(b.pdfFileId) : null,
        pdfUploadFailed: Boolean(b.pdfUploadFailed),
        photoUploadFailed: Boolean(b.photoUploadFailed),
      },
      { saveAsDraft, submittedAttempt: true }
    );
    if (!lklValidation.valid) {
      res.status(422).json({
        error: lklValidation.summaryMessage || lklValidation.errors[0] || 'Data LKL belum lengkap.',
        code: 422,
        fieldErrors: lklValidation.fieldErrors,
        incompleteSections: lklValidation.incompleteSections,
        firstInvalidSectionIndex: lklValidation.firstInvalidSectionIndex,
      });
      return;
    }
    const db = getDb();
    const user = req.authUser!;
    const provCode = String(b.provinceCode || user.provinceCode || '31');
    if ((user.role === 'duta' || user.role === 'koordinator_wilayah') && user.provinceCode && provCode !== user.provinceCode) {
      res.status(403).json({ error: 'Anda hanya dapat mengirim LKL untuk provinsi asal Anda.' });
      return;
    }

    if (b.pdfFileId) {
      const fRow = db.prepare('SELECT id FROM stored_files WHERE id = ? AND COALESCE(is_archived, 0) = 0 LIMIT 1').get(String(b.pdfFileId));
      if (!fRow) {
        res.status(422).json({
          error: 'Berkas PDF LKL tidak ditemukan di server. Silakan unggah ulang.',
          code: 422,
          fieldErrors: { pdfFileId: 'Berkas PDF LKL tidak valid di server.' },
        });
        return;
      }
    }
    if (Array.isArray(b.photoFileIds)) {
      for (const pid of b.photoFileIds) {
        const pRow = db.prepare('SELECT id FROM stored_files WHERE id = ? AND COALESCE(is_archived, 0) = 0 LIMIT 1').get(String(pid));
        if (!pRow) {
          res.status(422).json({
            error: 'Salah satu foto dokumentasi LKL tidak valid atau belum selesai diunggah.',
            code: 422,
            fieldErrors: { photoFileIds: 'Foto dokumentasi tidak valid di server.' },
          });
          return;
        }
      }
    }

    let proposalRef: string | null = null;
    let proposalProgramId: string | null = null;
    if (b.proposalId) {
      const p = db.prepare('SELECT id, reference_number, status, province_code, applicant_personnel_id, program_id FROM proposals WHERE id = ?').get(String(b.proposalId)) as Record<string, unknown> | undefined;
      if (!p) {
        res.status(404).json({ error: 'Proposal rujukan tidak ditemukan.' });
        return;
      }
      if (user.role === 'duta' && p.applicant_personnel_id !== user.personnelId && p.applicant_personnel_id !== user.id) {
        res.status(403).json({ error: 'Proposal rujukan bukan milik akun Anda.' });
        return;
      }
      if (user.role === 'koordinator_wilayah' && p.province_code !== user.provinceCode) {
        res.status(403).json({ error: 'Proposal rujukan berada di luar wilayah provinsi Anda.' });
        return;
      }
      if (String(p.status) !== 'disetujui') {
        res.status(422).json({ error: 'Proposal rujukan harus berstatus disetujui sebelum LKL dapat dikirim.' });
        return;
      }
      proposalRef = String(p.reference_number);
      proposalProgramId = p.program_id ? String(p.program_id) : null;
    }

    const refNo = nextReferenceNumber(db, 'LKL');
    const id = crypto.randomUUID();
    const initialStatus = saveAsDraft ? 'draft' : (b.useStagedFlow ? 'diajukan' : 'menunggu_pemeriksaan');
    const initialStage = saveAsDraft ? 'draft' : 'pemeriksaan_korwil';
    const now = new Date().toISOString();

    db.prepare(
      `INSERT INTO lkl_reports (
        id, reference_number, version, activity_name, proposal_id, proposal_ref, submitter_personnel_id, submitter_name,
        province_code, regency, district, village, venue_name, venue_address, event_date, start_time, end_time,
        category, activity_mode, platform_name, platform_link, pic_name, participant_count, summary, outcomes,
        obstacles, follow_up, impact_summary, partner_org, achievement_indicators, completeness_checklist_json,
        pdf_file_id, pdf_file_name, photo_file_ids_json, program_id, status, approval_stage, submission_deadline, updated_at, created_at
      ) VALUES (?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id, refNo, String(b.activityName).trim(), b.proposalId ? String(b.proposalId) : null, proposalRef,
      user.personnelId || user.id, user.fullName, provCode,
      mode === 'luring' ? String(b.regency || '') : '',
      mode === 'luring' ? String(b.district || '') : '',
      mode === 'luring' ? String(b.village || '') : '',
      mode === 'luring' ? resolvedVenueName : '',
      mode === 'luring' ? String(b.venueAddress || '') : '',
      String(b.eventDate || now.slice(0, 10)), String(b.startTime || '09:00'), String(b.endTime || '12:00'),
      String(b.category || 'Kegiatan Budaya'), mode,
      mode === 'daring' ? String(b.platformName || 'Platform Konferensi Video') : null,
      mode === 'daring' ? String(b.platformLink || '') : null,
      String(b.picName || user.fullName), Number(b.participantCount || 0), String(b.summary || ''), String(b.outcomes || ''),
      String(b.obstacles || ''), String(b.followUp || ''),
      String(b.impactSummary || ''), String(b.partnerOrg || ''), String(b.achievementIndicators || ''),
      JSON.stringify(b.completenessChecklist || {}),
      b.pdfFileId ? String(b.pdfFileId) : null, b.pdfFileName ? String(b.pdfFileName) : null,
      JSON.stringify(Array.isArray(b.photoFileIds) ? b.photoFileIds : []), b.programId ? String(b.programId) : proposalProgramId,
      initialStatus, initialStage, b.submissionDeadline ? String(b.submissionDeadline) : null, now, now
    );

    db.prepare(
      `INSERT INTO lkl_revisions (id, lkl_id, version_number, snapshot_json, change_note, actor_user_id, actor_name, created_at)
       VALUES (?, ?, 1, ?, ?, ?, ?, ?)`
    ).run(crypto.randomUUID(), id, JSON.stringify({ activityName: String(b.activityName), summary: String(b.summary || ''), status: initialStatus }), saveAsDraft ? 'Draft awal LKL' : 'Pengiriman LKL v1', user.id, user.fullName, now);

    if (!saveAsDraft) {
      recordApprovalHistory(db, {
        entityType: 'lkl',
        entityId: id,
        action: 'submit',
        fromStatus: null,
        toStatus: initialStatus,
        stageLabel: 'Pengiriman Awal LKL',
        actor: user,
        note: String(b.activityName),
      });
      writeActivityTimeline(db, 'LKL', `LKL ${refNo} Dikirim`, `${b.activityName} (${mode}) dikirim oleh ${user.fullName}.`, user.fullName, provCode, user.batchId, '/laporan-kegiatan');
      if (b.proposalId) {
        db.prepare(
          `UPDATE lkl_obligations
           SET status = 'terpenuhi', lkl_report_id = ?, fulfilled_at = ?, updated_at = ?
           WHERE proposal_id = ?`
        ).run(id, now, now, String(b.proposalId));
      }
    }

    writeAuditLog(db, user, saveAsDraft ? 'SAVE_LKL_DRAFT' : 'SUBMIT_LKL', 'lkl', refNo);
    res.status(201).json({ ok: true, id, referenceNumber: refNo, status: initialStatus, approvalStage: initialStage });
  });

  app.post('/api/lkl/:id/revise', requireAuth, requirePermission('lkl', 'edit'), (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const lkl = db.prepare('SELECT * FROM lkl_reports WHERE id = ?').get(String(req.params.id)) as Record<string, unknown> | undefined;
    if (!lkl) {
      res.status(404).json({ error: 'LKL tidak ditemukan.' });
      return;
    }
    const user = req.authUser!;
    if (user.role === 'duta' && lkl.submitter_personnel_id !== user.personnelId && lkl.submitter_personnel_id !== user.id) {
      writeAuditLog(db, user, 'ACCESS_DENIED_IDOR', 'lkl', String(lkl.reference_number), 'ditolak', 'Duta mencoba merevisi LKL milik orang lain');
      res.status(403).json({ error: 'Anda hanya dapat merevisi LKL milik sendiri.' });
      return;
    }
    if (user.role === 'koordinator_wilayah' && user.provinceCode !== lkl.province_code) {
      writeAuditLog(db, user, 'ACCESS_DENIED_IDOR', 'lkl', String(lkl.reference_number), 'ditolak', 'Koordinator mencoba merevisi LKL provinsi lain');
      res.status(403).json({ error: 'LKL berada di luar wilayah provinsi Anda.' });
      return;
    }
    if (!['perlu_revisi', 'draft'].includes(String(lkl.status))) {
      res.status(409).json({ error: 'Revisi hanya dapat dikirim untuk LKL berstatus perlu revisi atau draft.' });
      return;
    }
    const b = req.body ?? {};
    const revValidation = validateLklFull(
      {
        activityName: String(b.activityName !== undefined ? b.activityName : lkl.activity_name || ''),
        activityMode: String(b.activityMode !== undefined ? b.activityMode : lkl.activity_mode || 'luring'),
        eventDate: String(b.eventDate !== undefined ? b.eventDate : lkl.event_date || ''),
        participantCount: b.participantCount !== undefined ? Number(b.participantCount) : Number(lkl.participant_count || 0),
        regency: String(b.regency !== undefined ? b.regency : lkl.regency || ''),
        venueName: String(b.venueName !== undefined ? b.venueName : lkl.venue_name || ''),
        platformName: String(b.platformName !== undefined ? b.platformName : lkl.platform_name || ''),
        platformLink: String(b.platformLink !== undefined ? b.platformLink : lkl.platform_link || ''),
        summary: String(b.summary !== undefined ? b.summary : lkl.summary || ''),
        outcomes: String(b.outcomes !== undefined ? b.outcomes : lkl.outcomes || ''),
        pdfFileId: b.pdfFileId !== undefined ? (b.pdfFileId ? String(b.pdfFileId) : null) : (lkl.pdf_file_id ? String(lkl.pdf_file_id) : null),
        pdfUploadFailed: Boolean(b.pdfUploadFailed),
        photoUploadFailed: Boolean(b.photoUploadFailed),
      },
      { saveAsDraft: false, submittedAttempt: true }
    );
    if (!revValidation.valid) {
      res.status(422).json({
        error: revValidation.summaryMessage || revValidation.errors[0] || 'Data revisi LKL belum lengkap.',
        code: 422,
        fieldErrors: revValidation.fieldErrors,
        incompleteSections: revValidation.incompleteSections,
        firstInvalidSectionIndex: revValidation.firstInvalidSectionIndex,
      });
      return;
    }
    if (b.pdfFileId) {
      const fRow = db.prepare('SELECT id FROM stored_files WHERE id = ? AND COALESCE(is_archived, 0) = 0 LIMIT 1').get(String(b.pdfFileId));
      if (!fRow) {
        res.status(422).json({
          error: 'Berkas PDF revisi LKL tidak ditemukan di server.',
          code: 422,
          fieldErrors: { pdfFileId: 'Berkas PDF tidak valid di server.' },
        });
        return;
      }
    }
    const nextVersion = Number(lkl.version || 1) + 1;
    const now = new Date().toISOString();
    const targetStatus = String(lkl.status) === 'perlu_revisi' && b.useStagedFlow ? 'diajukan_kembali' : 'menunggu_pemeriksaan';
    db.prepare(
      `UPDATE lkl_reports SET
        version = ?,
        activity_name = COALESCE(?, activity_name),
        summary = COALESCE(?, summary),
        outcomes = COALESCE(?, outcomes),
        obstacles = COALESCE(?, obstacles),
        follow_up = COALESCE(?, follow_up),
        impact_summary = COALESCE(?, impact_summary),
        partner_org = COALESCE(?, partner_org),
        achievement_indicators = COALESCE(?, achievement_indicators),
        participant_count = COALESCE(?, participant_count),
        pdf_file_id = COALESCE(?, pdf_file_id),
        pdf_file_name = COALESCE(?, pdf_file_name),
        photo_file_ids_json = COALESCE(?, photo_file_ids_json),
        status = ?,
        approval_stage = 'pemeriksaan_korwil',
        updated_at = ?
       WHERE id = ?`
    ).run(
      nextVersion,
      b.activityName ?? null,
      b.summary ?? null,
      b.outcomes ?? null,
      b.obstacles ?? null,
      b.followUp ?? null,
      b.impactSummary ?? null,
      b.partnerOrg ?? null,
      b.achievementIndicators ?? null,
      b.participantCount !== undefined ? Number(b.participantCount) : null,
      b.pdfFileId ?? null,
      b.pdfFileName ?? null,
      Array.isArray(b.photoFileIds) ? JSON.stringify(b.photoFileIds) : null,
      targetStatus,
      now,
      String(lkl.id)
    );
    db.prepare(
      `INSERT INTO lkl_revisions (id, lkl_id, version_number, snapshot_json, change_note, actor_user_id, actor_name, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      crypto.randomUUID(),
      String(lkl.id),
      nextVersion,
      JSON.stringify({ activityName: b.activityName ?? lkl.activity_name, summary: b.summary ?? lkl.summary, participantCount: b.participantCount ?? lkl.participant_count }),
      String(b.changeNote || `Revisi LKL v${nextVersion}`),
      user.id,
      user.fullName,
      now
    );
    if (lkl.proposal_id) {
      db.prepare(
        `UPDATE lkl_obligations
         SET status = 'terpenuhi', lkl_report_id = ?, fulfilled_at = COALESCE(fulfilled_at, ?), updated_at = ?
         WHERE proposal_id = ?`
      ).run(String(lkl.id), now, now, String(lkl.proposal_id));
    }
    writeAuditLog(db, user, 'REVISE_LKL', 'lkl', String(lkl.reference_number), 'berhasil', `Versi ${nextVersion}`);
    res.json({ ok: true, version: nextVersion, status: targetStatus });
  });

  app.post('/api/lkl/:id/review', requireAuth, requirePermission('lkl', 'review'), (req: AuthenticatedRequest, res: Response) => {
    const { decision, stageDecision, note } = req.body ?? {};
    const effectiveDecision = String(stageDecision || decision || '');
    const allowedDecisions = [
      'diterima', 'disetujui', 'perlu_revisi', 'ditolak',
      'lanjut_sekretariat', 'lanjut_finalisasi', 'diarsipkan',
    ];
    if (!allowedDecisions.includes(effectiveDecision)) {
      res.status(422).json({ error: 'Keputusan pemeriksaan LKL tidak valid.' });
      return;
    }
    if ((effectiveDecision === 'perlu_revisi' || effectiveDecision === 'ditolak') && !String(note || '').trim()) {
      res.status(422).json({ error: 'Alasan atau catatan perbaikan wajib diisi saat meminta revisi atau menolak LKL.' });
      return;
    }
    const db = getDb();
    const lkl = db.prepare('SELECT * FROM lkl_reports WHERE id = ?').get(String(req.params.id)) as Record<string, unknown> | undefined;
    if (!lkl) {
      res.status(404).json({ error: 'LKL tidak ditemukan.' });
      return;
    }
    const user = req.authUser!;
    if (user.role === 'koordinator_wilayah' && user.provinceCode !== lkl.province_code) {
      writeAuditLog(db, user, 'ACCESS_DENIED_IDOR', 'lkl', String(lkl.reference_number), 'ditolak', 'Koordinator mencoba memeriksa LKL provinsi lain');
      res.status(403).json({ error: 'Koordinator hanya dapat memeriksa LKL di provinsinya.' });
      return;
    }
    if (lkl.submitter_personnel_id === user.personnelId || lkl.submitter_personnel_id === user.id) {
      res.status(403).json({ error: 'Pengirim LKL tidak dapat memeriksa laporannya sendiri (pemisahan wewenang).' });
      return;
    }
    const now = new Date().toISOString();
    const prevStatus = String(lkl.status);
    let nextStatus = effectiveDecision;
    let nextStage = String(lkl.approval_stage || 'pemeriksaan_korwil');
    let setKorwil = false;
    let setSekretariat = false;
    let setFinal = false;
    let setArchived = false;

    if (effectiveDecision === 'lanjut_sekretariat') {
      nextStatus = 'ditinjau_sekretariat';
      nextStage = 'pemeriksaan_sekretariat';
      setKorwil = true;
    } else if (effectiveDecision === 'lanjut_finalisasi') {
      if (!['super_admin', 'wakil_super_admin', 'sekretariat_nasional', 'pengurus_nasional'].includes(user.role)) {
        res.status(403).json({ error: 'Tahap validasi Sekretariat hanya dapat diteruskan oleh pengelola nasional.' });
        return;
      }
      nextStatus = 'menunggu_finalisasi';
      nextStage = 'finalisasi_super_admin';
      setSekretariat = true;
    } else if (effectiveDecision === 'disetujui' || effectiveDecision === 'diterima') {
      nextStatus = effectiveDecision === 'disetujui' ? 'disetujui' : 'diterima';
      nextStage = 'selesai';
      setFinal = true;
    } else if (effectiveDecision === 'diarsipkan') {
      nextStatus = 'diarsipkan';
      nextStage = 'arsip';
      setArchived = true;
    }

    db.prepare(
      `UPDATE lkl_reports SET
         status = ?,
         approval_stage = ?,
         review_note = ?,
         reviewed_by = ?,
         reviewed_at = ?,
         korwil_reviewed_by = CASE WHEN ? THEN ? ELSE korwil_reviewed_by END,
         korwil_reviewed_at = CASE WHEN ? THEN ? ELSE korwil_reviewed_at END,
         sekretariat_reviewed_by = CASE WHEN ? THEN ? ELSE sekretariat_reviewed_by END,
         sekretariat_reviewed_at = CASE WHEN ? THEN ? ELSE sekretariat_reviewed_at END,
         finalized_by = CASE WHEN ? THEN ? ELSE finalized_by END,
         finalized_at = CASE WHEN ? THEN ? ELSE finalized_at END,
         archived_by = CASE WHEN ? THEN ? ELSE archived_by END,
         archived_at = CASE WHEN ? THEN ? ELSE archived_at END,
         updated_at = ?
       WHERE id = ?`
    ).run(
      nextStatus, nextStage, String(note || ''), user.fullName, now,
      setKorwil ? 1 : 0, user.fullName, setKorwil ? 1 : 0, now,
      setSekretariat ? 1 : 0, user.fullName, setSekretariat ? 1 : 0, now,
      setFinal ? 1 : 0, user.fullName, setFinal ? 1 : 0, now,
      setArchived ? 1 : 0, user.fullName, setArchived ? 1 : 0, now,
      now, String(lkl.id)
    );

    recordApprovalHistory(db, {
      entityType: 'lkl',
      entityId: String(lkl.id),
      action: effectiveDecision,
      fromStatus: prevStatus,
      toStatus: nextStatus,
      stageLabel: nextStage.replace(/_/g, ' '),
      actor: user,
      note: String(note || ''),
      diff: computeObjectDiff(lkl, { ...lkl, status: nextStatus, review_note: note }, ['status', 'review_note']),
    });

    const submitterUser = db.prepare('SELECT id FROM users WHERE personnel_id = ?').get(String(lkl.submitter_personnel_id)) as { id: string } | undefined;
    if (submitterUser) {
      createNotificationIdempotent(db, {
        userId: submitterUser.id,
        title: `Pemeriksaan LKL ${lkl.reference_number}: ${nextStatus.replace(/_/g, ' ')}`,
        message: String(note || lkl.activity_name),
        category: 'lkl',
        targetPath: '/laporan-kegiatan',
        eventKey: `lkl:${lkl.id}:${nextStatus}:${now.slice(0, 16)}`,
      });
    }

    if (nextStatus === 'diterima' || nextStatus === 'disetujui') {
      onLklApproved(db, lkl, user);
    }

    writeAuditLog(db, user, `REVIEW_LKL_${nextStatus.toUpperCase()}`, 'lkl', String(lkl.reference_number), 'berhasil', String(note || ''));
    writeActivityTimeline(db, 'LKL', `LKL ${lkl.reference_number} ${nextStatus.replace(/_/g, ' ')}`, `${lkl.activity_name} diperiksa oleh ${user.fullName}.`, user.fullName, String(lkl.province_code), null, '/laporan-kegiatan');
    res.json({ ok: true, status: nextStatus, approvalStage: nextStage });
  });

  app.get('/api/coordinator-reports', requireAuth, requirePermission('laporan_koordinator', 'view'), (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const rows = db
      .prepare(
        `SELECT * FROM coordinator_reports ${user.role === 'koordinator_wilayah' && user.provinceCode ? 'WHERE province_code = ?' : ''} ORDER BY created_at DESC`
      )
      .all(...(user.role === 'koordinator_wilayah' && user.provinceCode ? [user.provinceCode] : [])) as Record<string, unknown>[];

    res.json({
      reports: rows.map((r) => ({
        id: String(r.id),
        referenceNumber: String(r.reference_number),
        reportType: String(r.report_type),
        provinceCode: String(r.province_code),
        provinceName: PROVINCE_BY_CODE.get(String(r.province_code))?.name ?? String(r.province_code),
        batchId: String(r.batch_id),
        coordinatorName: String(r.coordinator_name),
        periodLabel: String(r.period_label),
        personnelCondition: String(r.personnel_condition),
        activitiesSummary: String(r.activities_summary),
        lklRecapCount: Number(r.lkl_recap_count),
        obstacles: String(r.obstacles),
        coachingNeeds: String(r.coaching_needs),
        followUpPlan: String(r.follow_up_plan),
        pdfFileId: r.pdf_file_id ? String(r.pdf_file_id) : null,
        pdfFileName: r.pdf_file_name ? String(r.pdf_file_name) : null,
        status: String(r.status),
        reviewNote: r.review_note ? String(r.review_note) : null,
        createdAt: String(r.created_at),
      })),
    });
  });

  app.post('/api/coordinator-reports', requireAuth, requirePermission('laporan_koordinator', 'create'), (req: AuthenticatedRequest, res: Response) => {
    const b = req.body ?? {};
    if (!b.periodLabel || !b.personnelCondition || !b.activitiesSummary) {
      res.status(422).json({ error: 'Periode laporan, kondisi personel, dan ringkasan kegiatan wajib diisi.' });
      return;
    }
    const db = getDb();
    const user = req.authUser!;
    const provCode = String(b.provinceCode || user.provinceCode || '31');
    if (user.role === 'koordinator_wilayah' && user.provinceCode && provCode !== user.provinceCode) {
      writeAuditLog(db, user, 'ACCESS_DENIED_IDOR', 'coordinator_report', provCode, 'ditolak', 'Koordinator mencoba membuat laporan untuk provinsi lain');
      res.status(403).json({ error: 'Koordinator hanya dapat membuat laporan untuk provinsinya sendiri.' });
      return;
    }
    const refNo = nextReferenceNumber(db, 'LKW');
    const id = crypto.randomUUID();
    const lklCnt = (db.prepare("SELECT COUNT(*) AS c FROM lkl_reports WHERE province_code = ? AND status = 'diterima'").get(provCode) as { c: number }).c;

    db.prepare(
      `INSERT INTO coordinator_reports (id, reference_number, report_type, province_code, batch_id, coordinator_id, coordinator_name, period_label, personnel_condition, activities_summary, lkl_recap_count, obstacles, coaching_needs, follow_up_plan, pdf_file_id, pdf_file_name, status, version, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'dikirim', 1, ?)`
    ).run(
      id, refNo, b.reportType === 'akhir' ? 'akhir' : 'bulanan', provCode, String(b.batchId || user.batchId || 'batch-3'),
      user.id, user.fullName, String(b.periodLabel), String(b.personnelCondition), String(b.activitiesSummary),
      lklCnt, String(b.obstacles || ''), String(b.coachingNeeds || ''), String(b.followUpPlan || ''),
      b.pdfFileId ? String(b.pdfFileId) : null, b.pdfFileName ? String(b.pdfFileName) : null, new Date().toISOString()
    );

    writeAuditLog(db, user, 'SUBMIT_COORDINATOR_REPORT', 'coordinator_report', refNo);
    writeActivityTimeline(db, 'Laporan Wilayah', `Laporan ${b.reportType === 'akhir' ? 'Akhir' : 'Bulanan'} ${PROVINCE_BY_CODE.get(provCode)?.name}`, `${refNo} (${b.periodLabel}) dikirim oleh ${user.fullName}.`, user.fullName, provCode, String(b.batchId || 'batch-3'), '/laporan-koordinator');
    res.status(201).json({ ok: true, id, referenceNumber: refNo });
  });

  app.post('/api/coordinator-reports/:id/revise', requireAuth, requirePermission('laporan_koordinator', 'edit'), (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const r = db.prepare('SELECT * FROM coordinator_reports WHERE id = ?').get(String(req.params.id)) as Record<string, unknown> | undefined;
    if (!r) {
      res.status(404).json({ error: 'Laporan koordinator tidak ditemukan.' });
      return;
    }
    const user = req.authUser!;
    if (user.role === 'koordinator_wilayah' && user.provinceCode !== r.province_code) {
      writeAuditLog(db, user, 'ACCESS_DENIED_IDOR', 'coordinator_report', String(r.reference_number), 'ditolak', 'Koordinator mencoba merevisi laporan provinsi lain');
      res.status(403).json({ error: 'Laporan koordinator ini berada di luar wilayah provinsi Anda.' });
      return;
    }
    if (String(r.status) !== 'perlu_revisi') {
      res.status(409).json({ error: 'Revisi hanya dapat dikirim untuk laporan koordinator berstatus perlu revisi.' });
      return;
    }
    const b = req.body ?? {};
    const nextVersion = Number(r.version || 1) + 1;
    db.prepare(
      `UPDATE coordinator_reports SET
        version = ?,
        period_label = COALESCE(?, period_label),
        personnel_condition = COALESCE(?, personnel_condition),
        activities_summary = COALESCE(?, activities_summary),
        obstacles = COALESCE(?, obstacles),
        coaching_needs = COALESCE(?, coaching_needs),
        follow_up_plan = COALESCE(?, follow_up_plan),
        pdf_file_id = COALESCE(?, pdf_file_id),
        pdf_file_name = COALESCE(?, pdf_file_name),
        status = 'dikirim'
       WHERE id = ?`
    ).run(
      nextVersion,
      b.periodLabel ?? null,
      b.personnelCondition ?? null,
      b.activitiesSummary ?? null,
      b.obstacles ?? null,
      b.coachingNeeds ?? null,
      b.followUpPlan ?? null,
      b.pdfFileId ?? null,
      b.pdfFileName ?? null,
      String(r.id)
    );
    writeAuditLog(db, user, 'REVISE_COORDINATOR_REPORT', 'coordinator_report', String(r.reference_number), 'berhasil', `Versi ${nextVersion}`);
    writeActivityTimeline(db, 'Laporan Wilayah', `Revisi Laporan ${r.reference_number}`, `${r.period_label} diperbaiki dan dikirim ulang oleh ${user.fullName}.`, user.fullName, String(r.province_code), String(r.batch_id), '/laporan-koordinator');
    res.json({ ok: true, version: nextVersion });
  });

  app.post('/api/coordinator-reports/:id/review', requireAuth, requirePermission('laporan_koordinator', 'review'), (req: AuthenticatedRequest, res: Response) => {
    const { decision, note } = req.body ?? {};
    if (!['diterima', 'perlu_revisi'].includes(String(decision))) {
      res.status(422).json({ error: 'Keputusan harus diterima atau perlu_revisi.' });
      return;
    }
    if (decision === 'perlu_revisi' && !String(note || '').trim()) {
      res.status(422).json({ error: 'Catatan perbaikan wajib diisi saat mengembalikan laporan koordinator.' });
      return;
    }
    const user = req.authUser!;
    if (user.role === 'koordinator_wilayah') {
      res.status(403).json({ error: 'Pemeriksaan laporan koordinator dilakukan oleh Sekretariat Nasional / Admin.' });
      return;
    }
    const db = getDb();
    const r = db.prepare('SELECT * FROM coordinator_reports WHERE id = ?').get(String(req.params.id)) as Record<string, unknown> | undefined;
    if (!r) {
      res.status(404).json({ error: 'Laporan koordinator tidak ditemukan.' });
      return;
    }
    if (r.coordinator_id === user.id) {
      res.status(403).json({ error: 'Pembuat laporan tidak dapat mengesahkan laporannya sendiri.' });
      return;
    }
    const now = new Date().toISOString();
    db.prepare('UPDATE coordinator_reports SET status = ?, review_note = ?, reviewed_by = ?, reviewed_at = ? WHERE id = ?').run(
      String(decision),
      String(note || ''),
      user.fullName,
      now,
      String(r.id)
    );
    if (decision === 'diterima') {
      if (String(r.report_type) === 'akhir') {
        db.prepare('UPDATE provinces SET final_report_submitted = 1 WHERE code = ?').run(String(r.province_code));
      } else {
        db.prepare('UPDATE provinces SET monthly_report_submitted = 1 WHERE code = ?').run(String(r.province_code));
      }
      if (r.coordinator_id) {
        createNotificationIdempotent(db, {
          userId: String(r.coordinator_id),
          title: `Laporan Koordinator ${r.reference_number} Diterima`,
          message: `Laporan ${r.period_label} telah disahkan oleh ${user.fullName}.`,
          category: 'laporan_koordinator',
          targetPath: '/laporan-koordinator',
          eventKey: `cr:${r.id}:diterima:${now.slice(0, 16)}`,
        });
      }
    } else if (r.coordinator_id) {
      createNotificationIdempotent(db, {
        userId: String(r.coordinator_id),
        title: `Laporan Koordinator ${r.reference_number} Perlu Revisi`,
        message: String(note || ''),
        category: 'laporan_koordinator',
        targetPath: '/laporan-koordinator',
        eventKey: `cr:${r.id}:perlu_revisi:${now.slice(0, 16)}`,
      });
    }
    writeAuditLog(db, user, 'REVIEW_COORDINATOR_REPORT', 'coordinator_report', String(r.reference_number), 'berhasil', String(decision));
    res.json({ ok: true });
  });
}
