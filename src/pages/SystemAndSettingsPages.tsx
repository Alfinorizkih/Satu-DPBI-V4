import React, { useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Bell,
  Building2,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  DatabaseBackup,
  Download,
  Edit3,
  Eye,
  FileText,
  Filter,
  Globe,
  HardDrive,
  Hash,
  Image as ImageIcon,
  KeyRound,
  Laptop,
  Lock,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Shield,
  ShieldAlert,
  SlidersHorizontal,
  Trash2,
  UserCheck,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { apiDelete, apiGet, apiPatch, apiPost, apiPut, apiUrl } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { INDONESIA_PROVINCES } from '../lib/provinces';
import {
  AlertBanner,
  Badge,
  ConfirmDialog,
  EmptyState,
  GlassCard,
  LoadingSkeleton,
  StatusIndicator,
} from '../components/ui/Primitives';
import { Modal } from '../components/ui/Overlay';
import { ErrorView } from '../components/ui/Feedback';
import { BannerManager } from '../components/BannerManager';
import {
  BeritaPanel,
  FaqPanel,
  FormulirPanel,
  GaleriPanel,
  MitraPanel,
} from '../components/cms/CmsCommunityPanels';
import { ApiIntegrationCenterPage } from './ApiIntegrationCenterPage';
import { BASE_ROLE_PERMISSIONS, formatTanggalIndonesia, OFFICIAL_BIDANGS, ROLE_LABELS } from '../lib/rbac';
import type {
  CmsContentHistoryRecord,
  CmsContentStatus,
  CmsSectionContent,
  ModuleCode,
  PersonnelRecord,
  RoleCode,
} from '../lib/types';

type LaunchReadinessResult =
  | 'Lulus'
  | 'Perlu perbaikan'
  | 'Gagal'
  | 'Belum diuji'
  | 'Bergantung pada konfigurasi eksternal';

type AuditStatusCode = 'PASS' | 'NEEDS FIX' | 'FAIL' | 'NOT TESTED' | 'EXTERNAL DEPENDENCY';

interface LaunchReadinessCheck {
  id: string;
  moduleName: string;
  featureName: string;
  result: LaunchReadinessResult;
  auditStatus?: AuditStatusCode;
  riskLevel: 'BLOCKER' | 'HIGH' | 'MEDIUM' | 'LOW';
  findings: string;
  recommendation: string;
  fixStatus: string;
}

interface LaunchReadinessPayload {
  checkedAt: string;
  version: string;
  environment: string;
  isDemoMode: boolean;
  goNoGo: 'SIAP' | 'BERSYARAT' | 'TIDAK_SIAP';
  summary: {
    total: number;
    passed: number;
    needsFix: number;
    failed: number;
    untested: number;
    externalDependent: number;
    blockersFailed: number;
    blockersPending: number;
  };
  checks: LaunchReadinessCheck[];
}

function mapReadinessStatusKey(result: LaunchReadinessResult): string {
  switch (result) {
    case 'Lulus':
      return 'lulus';
    case 'Perlu perbaikan':
      return 'perlu_perbaikan';
    case 'Gagal':
      return 'gagal';
    case 'Belum diuji':
      return 'belum_diuji';
    case 'Bergantung pada konfigurasi eksternal':
      return 'bergantung_eksternal';
  }
}

function resolveAuditBadge(
  result: LaunchReadinessResult,
  auditStatus?: AuditStatusCode
): { code: AuditStatusCode; tone: 'emerald' | 'amber' | 'rose' | 'neutral' | 'sky' } {
  const code: AuditStatusCode =
    auditStatus ||
    (result === 'Lulus'
      ? 'PASS'
      : result === 'Perlu perbaikan'
      ? 'NEEDS FIX'
      : result === 'Gagal'
      ? 'FAIL'
      : result === 'Belum diuji'
      ? 'NOT TESTED'
      : 'EXTERNAL DEPENDENCY');
  const tone =
    code === 'PASS'
      ? 'emerald'
      : code === 'FAIL'
      ? 'rose'
      : code === 'NOT TESTED'
      ? 'neutral'
      : 'amber';
  return { code, tone };
}

export function SystemAdminPage({
  initialTab = 'storage',
}: {
  initialTab?: 'storage' | 'backup' | 'kualitas' | 'kesehatan' | 'kesiapan' | 'otomatisasi' | 'sampah' | 'audit' | 'timeline';
}) {
  const { user, can, notify, navigate, refreshSystemMeta } = useAuth();
  const [tab, setTab] = useState<
    'storage' | 'backup' | 'kualitas' | 'kesehatan' | 'kesiapan' | 'otomatisasi' | 'sampah' | 'audit' | 'timeline'
  >(initialTab);
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [automationOverview, setAutomationOverview] = useState<any>(null);
  const [automationRules, setAutomationRules] = useState<
    Array<{
      id: string;
      ruleKey: string;
      name: string;
      description: string;
      triggerEvent: string;
      actionType: string;
      isEnabled: boolean;
      maxRetries: number;
      lastTriggeredAt: string | null;
      totalExecutions: number;
      failedExecutions: number;
      updatedAt: string;
    }>
  >([]);
  const [automationExecutions, setAutomationExecutions] = useState<
    Array<{
      id: string;
      ruleKey: string;
      triggerEvent: string;
      targetId: string;
      status: string;
      attemptCount: number;
      summary: string;
      errorMessage: string | null;
      createdAt: string;
      finishedAt: string;
    }>
  >([]);
  const [hostingReadiness, setHostingReadiness] = useState<{
    mode: string;
    cronSecretConfigured: boolean;
    smtpConfigured: boolean;
    smtpDetails?: {
      hostSet: boolean;
      portSet: boolean;
      userSet: boolean;
      passSet: boolean;
      mode: string;
    };
    passengerDetected: boolean;
    binaries?: {
      pdftotext: boolean;
      ghostscript: boolean;
    };
    timezone: string;
  } | null>(null);
  const [automationBusy, setAutomationBusy] = useState(false);
  const [trashData, setTrashData] = useState<{
    items: Array<{
      entityType: string;
      entityLabel: string;
      id: string;
      reference: string;
      title: string;
      status: string;
      softDeletedAt: string;
      softDeletedBy: string;
      softDeletedReason: string;
    }>;
    categories: { key: string; label: string }[];
  }>({ items: [], categories: [] });
  const [trashLoading, setTrashLoading] = useState(false);
  const [trashCategoryFilter, setTrashCategoryFilter] = useState('');
  const [trashQuery, setTrashQuery] = useState('');
  const [trashDateFrom, setTrashDateFrom] = useState('');
  const [trashDateTo, setTrashDateTo] = useState('');
  const [trashPreviewBusy, setTrashPreviewBusy] = useState(false);
  const [trashPreviewItem, setTrashPreviewItem] = useState<{
    entityType: string;
    entityLabel: string;
    id: string;
    reference: string;
    title: string;
    status: string;
    softDeletedAt: string | null;
    softDeletedBy: string;
    softDeletedReason: string;
    relationWarning: string | null;
    relatedCounts: Record<string, number>;
    auditLogsPreserved: boolean;
  } | null>(null);
  const [purgeTarget, setPurgeTarget] = useState<{ entityType: string; id: string; title: string } | null>(null);
  const [purgePhrase, setPurgePhrase] = useState('');
  const [purgeReason, setPurgeReason] = useState('');
  const [purgeBusy, setPurgeBusy] = useState(false);
  const [bulkMode, setBulkMode] = useState<'soft_delete' | 'archive' | 'restore' | 'permanent_purge'>('soft_delete');
  const [bulkEntities, setBulkEntities] = useState<string[]>(['proposal', 'lkl', 'tugas']);
  const [bulkFilter, setBulkFilter] = useState({ status: '', provinceCode: '', olderThanDays: '', q: '' });
  const [bulkPreview, setBulkPreview] = useState<{
    mode: string;
    totalCount: number;
    breakdown: Array<{
      entityType: string;
      label: string;
      count: number;
      relationWarning: string | null;
      samples: { id: string; reference: string; title: string; status: string }[];
    }>;
  } | null>(null);
  const [bulkConfirmed, setBulkConfirmed] = useState(false);
  const [bulkPhrase, setBulkPhrase] = useState('');
  const [bulkReason, setBulkReason] = useState('');
  const [bulkBusy, setBulkBusy] = useState(false);
  const [readinessData, setReadinessData] = useState<LaunchReadinessPayload | null>(null);
  const [readinessLoading, setReadinessLoading] = useState(false);
  const [riskFilter, setRiskFilter] = useState<'SEMUA' | 'BLOCKER' | 'HIGH' | 'MEDIUM' | 'LOW'>('SEMUA');
  const [resultFilter, setResultFilter] = useState<'SEMUA' | LaunchReadinessResult>('SEMUA');
  const [restoreConfirmOpen, setRestoreConfirmOpen] = useState<string | null>(null);
  const [restoreChecked, setRestoreChecked] = useState(false);
  const [creatingBackup, setCreatingBackup] = useState(false);
  const [validatingBackupId, setValidatingBackupId] = useState<string | null>(null);
  const [downloadingBackupId, setDownloadingBackupId] = useState<string | null>(null);
  const [deleteBackupTarget, setDeleteBackupTarget] = useState<{ id: string; name: string; sizeBytes: number } | null>(null);
  const [deletingBackup, setDeletingBackup] = useState(false);
  const [tpaBackupTarget, setTpaBackupTarget] = useState<{ id: string; name: string } | null>(null);
  const [tpaBackupReason, setTpaBackupReason] = useState('');
  const [submittingBackupTpa, setSubmittingBackupTpa] = useState(false);
  const [verifyingSmtp, setVerifyingSmtp] = useState(false);
  const [smtpVerifyResult, setSmtpVerifyResult] = useState<{
    ok: boolean;
    smtpConfigured: boolean;
    host: string | null;
    port: number;
    latencyMs: number;
    error: string | null;
    checkedAt: string;
  } | null>(null);
  const [runningTick, setRunningTick] = useState(false);
  const [severityFilter, setSeverityFilter] = useState<'semua' | 'tinggi' | 'sedang' | 'rendah'>('semua');

  // Deep Status & Network Probe (v5.0.0)
  const [deepStatus, setDeepStatus] = useState<any>(null);
  const [deepStatusLoading, setDeepStatusLoading] = useState(false);
  const [probingNetwork, setProbingNetwork] = useState(false);
  const [probeTargetUrl, setProbeTargetUrl] = useState('');
  const [networkProbeResult, setNetworkProbeResult] = useState<{
    probedAt: string;
    dbPing: { ok: boolean; latencyMs: number };
    localHealth: { ok: boolean; statusCode: number; latencyMs: number };
    externalProbe: { ok: boolean; statusCode: number | null; latencyMs: number; url: string; note: string } | null;
  } | null>(null);

  // Dry-Run Backup Pruning Wizard (v5.0.0)
  const [pruneKeepLatest, setPruneKeepLatest] = useState(3);
  const [pruneOlderThanDays, setPruneOlderThanDays] = useState(0);
  const [prunePlan, setPrunePlan] = useState<{
    totalBackups: number;
    keepLatestCount: number;
    olderThanDays: number;
    candidates: Array<{ id: string; backupName: string; sizeBytes: number; createdAt: string; reason: string }>;
    protectedBackups: Array<{ id: string; backupName: string }>;
    reclaimableBytes: number;
  } | null>(null);
  const [pruneConfirmed, setPruneConfirmed] = useState(false);
  const [pruneBusy, setPruneBusy] = useState(false);

  // Storage Orphans Scanner & Safe Cleaner (v5.0.0)
  const [orphansData, setOrphansData] = useState<{
    orphans: Array<{ fileName: string; sizeBytes: number; modifiedAt: string }>;
    totalCount: number;
    totalBytes: number;
  } | null>(null);
  const [orphansLoading, setOrphansLoading] = useState(false);
  const [orphansConfirm, setOrphansConfirm] = useState(false);
  const [orphansBusy, setOrphansBusy] = useState(false);
  const [maintTitleDraft, setMaintTitleDraft] = useState('Portal Sedang Dalam Pemeliharaan Terjadwal');
  const [maintMsgDraft, setMaintMsgDraft] = useState('');
  const [maintDescriptionDraft, setMaintDescriptionDraft] = useState('');
  const [maintEtaDraft, setMaintEtaDraft] = useState('');
  const [maintContactDraft, setMaintContactDraft] = useState('sekretariat@dpbi.or.id');
  const [maintPhoneDraft, setMaintPhoneDraft] = useState('');
  const [maintInfoUrlDraft, setMaintInfoUrlDraft] = useState('');
  const [maintLogoUrlDraft, setMaintLogoUrlDraft] = useState('/assets/optimized/icon-app-sd_f7fda3a9.webp');
  const [maintIllustrationDraft, setMaintIllustrationDraft] = useState('default');
  const [maintThemeDraft, setMaintThemeDraft] = useState('navy_official');
  const [maintScheduleStartDraft, setMaintScheduleStartDraft] = useState('');
  const [maintScheduleEndDraft, setMaintScheduleEndDraft] = useState('');
  const [maintScopeModeDraft, setMaintScopeModeDraft] = useState<'all_app' | 'public_only' | 'specific_pages' | 'specific_modules'>('all_app');
  const [maintBlockedTargetsDraft, setMaintBlockedTargetsDraft] = useState('');
  const [maintBlockPublicDraft, setMaintBlockPublicDraft] = useState(false);
  const [maintPreviewOpen, setMaintPreviewOpen] = useState(false);
  const [maintConfirmOpen, setMaintConfirmOpen] = useState(false);
  const [togglingMaint, setTogglingMaint] = useState(false);
  const [auditLogs, setAuditLogs] = useState<
    {
      id: string;
      actorUserId: string;
      actorName: string;
      actorRole: string;
      action: string;
      targetType: string;
      targetId: string;
      outcome: string;
      contextNote: string;
      beforeJson: Record<string, unknown> | null;
      afterJson: Record<string, unknown> | null;
      reason: string;
      provinceCode: string | null;
      riskLevel: 'low' | 'medium' | 'high';
      createdAt: string;
    }[]
  >([]);
  const [auditTotal, setAuditTotal] = useState(0);
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditFilters, setAuditFilters] = useState({
    q: '',
    riskLevel: '' as '' | 'low' | 'medium' | 'high',
    outcome: '',
    targetType: '',
  });
  const [expandedAuditId, setExpandedAuditId] = useState<string | null>(null);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  const loadAuditLogs = async (filtersOverride?: typeof auditFilters) => {
    const f = filtersOverride || auditFilters;
    setAuditLoading(true);
    try {
      const qs = new URLSearchParams();
      if (f.q.trim()) qs.set('q', f.q.trim());
      if (f.riskLevel) qs.set('riskLevel', f.riskLevel);
      if (f.outcome) qs.set('outcome', f.outcome);
      if (f.targetType.trim()) qs.set('targetType', f.targetType.trim());
      qs.set('limit', '100');
      const res = await apiGet<{ total: number; logs: typeof auditLogs }>(`/api/audit-logs?${qs.toString()}`);
      setAuditLogs(res.logs || []);
      setAuditTotal(Number(res.total || 0));
    } catch {
      // Fallback safely to overview auditLogs if restricted role
    } finally {
      setAuditLoading(false);
    }
  };

  const loadAutomationOverview = async () => {
    try {
      const [res, rulesRes, execRes, hostingRes] = await Promise.all([
        apiGet<any>('/api/automation/overview').catch(() => null),
        apiGet<{ rules: typeof automationRules }>('/api/system/automation/rules').catch(() => null),
        apiGet<{ executions: typeof automationExecutions }>('/api/system/automation/executions?limit=60').catch(() => null),
        apiGet<{ ok: boolean; readiness: typeof hostingReadiness }>('/api/system/hosting-readiness').catch(() => null),
      ]);
      if (res) setAutomationOverview(res);
      if (rulesRes?.rules) setAutomationRules(rulesRes.rules);
      if (execRes?.executions) setAutomationExecutions(execRes.executions);
      if (hostingRes?.readiness) setHostingReadiness(hostingRes.readiness);
    } catch {
      // fallback safely
    }
  };

  const loadTrashData = async (overrides?: {
    entityType?: string;
    q?: string;
    dateFrom?: string;
    dateTo?: string;
  }) => {
    setTrashLoading(true);
    try {
      const entityType = overrides?.entityType !== undefined ? overrides.entityType : trashCategoryFilter;
      const q = overrides?.q !== undefined ? overrides.q : trashQuery;
      const dateFrom = overrides?.dateFrom !== undefined ? overrides.dateFrom : trashDateFrom;
      const dateTo = overrides?.dateTo !== undefined ? overrides.dateTo : trashDateTo;
      const qs = new URLSearchParams();
      if (entityType) qs.set('entityType', entityType);
      if (q.trim()) qs.set('q', q.trim());
      if (dateFrom) qs.set('dateFrom', dateFrom);
      if (dateTo) qs.set('dateTo', dateTo);
      const res = await apiGet<typeof trashData>(`/api/system/trash${qs.toString() ? `?${qs.toString()}` : ''}`);
      setTrashData({ items: res.items || [], categories: res.categories || [] });
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memuat pusat sampah.', 'error');
    } finally {
      setTrashLoading(false);
    }
  };

  const loadDeepStatus = async () => {
    setDeepStatusLoading(true);
    try {
      const res = await apiGet<any>('/api/system/status/deep');
      setDeepStatus(res);
    } catch {
      // ignore if restricted
    } finally {
      setDeepStatusLoading(false);
    }
  };

  const loadStorageOrphans = async () => {
    setOrphansLoading(true);
    try {
      const res = await apiGet<NonNullable<typeof orphansData>>('/api/system/storage/orphans');
      setOrphansData(res);
      setOrphansConfirm(false);
    } catch {
      // ignore
    } finally {
      setOrphansLoading(false);
    }
  };

  useEffect(() => {
    if (tab === 'audit') {
      loadAuditLogs();
    } else if (tab === 'otomatisasi') {
      loadAutomationOverview();
    } else if (tab === 'sampah') {
      loadTrashData();
      void loadStorageOrphans();
    } else if (tab === 'kesehatan') {
      void loadDeepStatus();
    }
  }, [tab]);

  const loadReadiness = async () => {
    setReadinessLoading(true);
    try {
      const res = await apiGet<LaunchReadinessPayload>('/api/system/launch-readiness');
      setReadinessData(res);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menjalankan audit kesiapan peluncuran.', 'error');
    } finally {
      setReadinessLoading(false);
    }
  };

  const load = () => {
    setLoading(true);
    Promise.all([
      apiGet<any>('/api/system/overview'),
      apiGet<LaunchReadinessPayload>('/api/system/launch-readiness').catch(() => null),
    ])
      .then(([res, readinessRes]) => {
        setData(res);
        if (readinessRes) setReadinessData(readinessRes);
        setMaintTitleDraft(
          res?.maintenanceTitle || 'Portal Sedang Dalam Pemeliharaan Terjadwal'
        );
        setMaintMsgDraft(
          res?.maintenanceMessage ||
            'Portal sedang menjalani pemeliharaan sistem terjadwal oleh Super Admin. Layanan pengguna sementara tidak tersedia.'
        );
        setMaintDescriptionDraft(res?.maintenanceDescription || '');
        setMaintEtaDraft(res?.maintenanceEta || '');
        setMaintContactDraft(
          res?.maintenanceContact || 'sekretariat@dpbi.or.id'
        );
        setMaintPhoneDraft(res?.maintenancePhone || '');
        setMaintInfoUrlDraft(res?.maintenanceInfoUrl || '');
        setMaintLogoUrlDraft(res?.maintenanceLogoUrl || '/assets/optimized/icon-app-sd_f7fda3a9.webp');
        setMaintIllustrationDraft(res?.maintenanceIllustration || 'default');
        setMaintThemeDraft(res?.maintenanceTheme || 'navy_official');
        setMaintScheduleStartDraft(res?.maintenanceScheduleStart || '');
        setMaintScheduleEndDraft(res?.maintenanceScheduleEnd || '');
        setMaintScopeModeDraft(res?.maintenanceScopeMode || 'all_app');
        setMaintBlockedTargetsDraft(
          Array.isArray(res?.maintenanceBlockedTargets) ? res.maintenanceBlockedTargets.join(', ') : ''
        );
        setMaintBlockPublicDraft(Boolean(res?.maintenanceBlockPublic));
      })
      .catch((err) => notify(err instanceof Error ? err.message : 'Gagal memuat ikhtisar sistem.', 'error'))
      .finally(() => setLoading(false));
  };
  useEffect(() => {
    load();
  }, []);

  const handleToggleMaintenance = async (
    nextEnabled: boolean,
    keepCurrentMode = false,
    confirmed = false
  ) => {
    setTogglingMaint(true);
    try {
      const targetEnabled = keepCurrentMode ? Boolean(data?.maintenanceMode) : nextEnabled;
      const blockedTargets = maintBlockedTargetsDraft
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const res = await apiPost<{
        maintenanceMode: boolean;
        maintenanceTitle: string;
        maintenanceMessage: string;
      }>('/api/system/maintenance', {
        enabled: targetEnabled,
        confirmed: confirmed || !targetEnabled || keepCurrentMode,
        title: maintTitleDraft,
        message: maintMsgDraft,
        description: maintDescriptionDraft,
        eta: maintEtaDraft,
        contact: maintContactDraft,
        phone: maintPhoneDraft,
        infoUrl: maintInfoUrlDraft,
        logoUrl: maintLogoUrlDraft,
        illustration: maintIllustrationDraft,
        theme: maintThemeDraft,
        scheduleStart: maintScheduleStartDraft,
        scheduleEnd: maintScheduleEndDraft,
        scopeMode: maintScopeModeDraft,
        blockedTargets,
        blockPublic: targetEnabled ? maintBlockPublicDraft : false,
      });
      await refreshSystemMeta();
      setMaintConfirmOpen(false);
      notify(
        keepCurrentMode
          ? 'Konfigurasi informasi Mode Pemeliharaan disimpan.'
          : res.maintenanceMode
          ? 'Mode Pemeliharaan DIAKTIFKAN (HTTP 503 Service Unavailable). Portal publik & login standar dibatasi sementara untuk Super Admin.'
          : 'Mode Pemeliharaan DINONAKTIFKAN. Seluruh halaman publik dan internal kembali beroperasi normal.',
        keepCurrentMode ? 'success' : res.maintenanceMode ? 'warning' : 'success'
      );
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mengubah mode pemeliharaan.', 'error');
    } finally {
      setTogglingMaint(false);
    }
  };

  const handleBackup = async () => {
    if (creatingBackup) return;
    setCreatingBackup(true);
    try {
      const res = await apiPost<{ backupName: string }>('/api/system/backup');
      notify(`Backup ${res.backupName} berhasil dibuat & diverifikasi SHA-256 + integritas SQLite.`, 'success');
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Backup gagal.', 'error');
    } finally {
      setCreatingBackup(false);
    }
  };

  const handleValidateBackup = async (id: string) => {
    if (validatingBackupId) return;
    setValidatingBackupId(id);
    try {
      const res = await apiPost<{ valid: boolean }>(`/api/system/backup/${id}/validate`);
      notify(
        res.valid ? 'Integritas SHA-256 arsip backup VALID.' : 'Integritas arsip backup GAGAL!',
        res.valid ? 'success' : 'error'
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Validasi gagal.', 'error');
    } finally {
      setValidatingBackupId(null);
    }
  };

  const handleDownloadBackup = async (id: string, backupName: string) => {
    if (downloadingBackupId) return;
    setDownloadingBackupId(id);
    try {
      const res = await fetch(apiUrl(`/api/system/backup/${encodeURIComponent(id)}/download`), {
        method: 'GET',
        credentials: 'include',
      });
      if (!res.ok) {
        let msg = `Gagal mengunduh arsip backup (HTTP ${res.status}).`;
        try {
          const payload = await res.json();
          if (payload?.message || payload?.error) msg = String(payload.message || payload.error);
        } catch {
          // ignore non-json body
        }
        notify(msg, 'error');
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = backupName || `backup-${id}.zip`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      notify(`Arsip ${backupName} selesai diunduh.`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mengunduh arsip backup.', 'error');
    } finally {
      setDownloadingBackupId(null);
    }
  };

  const handleDeleteBackup = async () => {
    if (!deleteBackupTarget || deletingBackup) return;
    setDeletingBackup(true);
    try {
      const res = await apiDelete<{ message?: string }>(`/api/system/backup/${encodeURIComponent(deleteBackupTarget.id)}`);
      notify(res.message || `Backup ${deleteBackupTarget.name} berhasil dihapus.`, 'success');
      setDeleteBackupTarget(null);
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menghapus arsip backup.', 'error');
    } finally {
      setDeletingBackup(false);
    }
  };

  const handleRestore = async () => {
    if (!restoreConfirmOpen || !restoreChecked) return;
    try {
      const res = await apiPost<{ message: string }>(`/api/system/backup/${restoreConfirmOpen}/restore`, {
        confirmed: true,
      });
      notify(res.message, 'success');
      setRestoreConfirmOpen(null);
      setRestoreChecked(false);
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Pemulihan gagal.', 'error');
    }
  };

  const handleSubmitBackupTpa = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tpaBackupTarget) return;
    if (tpaBackupReason.trim().length < 8) {
      notify('Alasan pengajuan persetujuan 2 orang minimal 8 karakter.', 'error');
      return;
    }
    setSubmittingBackupTpa(true);
    try {
      const res = await apiPost<{ id: string }>('/api/two-person-approvals', {
        actionType: 'backup_restore',
        targetType: 'backup',
        targetId: tpaBackupTarget.id,
        targetLabel: tpaBackupTarget.name,
        reason: tpaBackupReason.trim(),
      });
      notify(`Permohonan Persetujuan 2 Orang (${res.id}) dikirim ke Pusat Persetujuan untuk eksekusi oleh pimpinan kedua.`, 'success');
      setTpaBackupTarget(null);
      setTpaBackupReason('');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mengajukan persetujuan pemulihan 2 orang.', 'error');
    } finally {
      setSubmittingBackupTpa(false);
    }
  };

  const handleVerifySmtpLive = async () => {
    setVerifyingSmtp(true);
    try {
      const res = await apiPost<{
        ok: boolean;
        smtpConfigured: boolean;
        host: string | null;
        port: number;
        latencyMs: number;
        error: string | null;
        checkedAt: string;
      }>('/api/email/smtp/verify', {});
      setSmtpVerifyResult(res);
      notify(
        res.ok
          ? `Koneksi SMTP Live ke ${res.host}:${res.port} berhasil (${res.latencyMs} ms).`
          : res.error || (res.smtpConfigured ? 'Uji koneksi SMTP Live gagal.' : 'Mode Outbox Internal aktif — SMTP eksternal belum dikonfigurasi.'),
        res.ok ? 'success' : res.smtpConfigured ? 'error' : 'warning'
      );
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menjalankan uji SMTP Live.', 'error');
    } finally {
      setVerifyingSmtp(false);
    }
  };

  const handleRunSchedulerTick = async () => {
    setRunningTick(true);
    try {
      const res = await apiPost<{ ok: boolean; dispatched?: number; retried?: number; reminderSent?: number }>('/api/email/scheduler/tick', {});
      notify(
        `Tick penjadwal selesai: ${res.dispatched ?? 0} kampanye diproses, ${res.retried ?? 0} antrean retry, ${res.reminderSent ?? 0} pengingat tidak aktif.`,
        'success'
      );
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menjalankan tick penjadwal.', 'error');
    } finally {
      setRunningTick(false);
    }
  };

  const handleRunNetworkProbe = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setProbingNetwork(true);
    try {
      const res = await apiPost<NonNullable<typeof networkProbeResult>>('/api/system/status/network-probe', {
        targetUrl: probeTargetUrl.trim() || undefined,
      });
      setNetworkProbeResult(res);
      notify(
        `Uji konektivitas selesai: SQLite ${res.dbPing.latencyMs} ms · API Lokal ${res.localHealth.latencyMs} ms`,
        res.dbPing.ok && res.localHealth.ok ? 'success' : 'warning'
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menjalankan uji konektivitas jaringan.', 'error');
    } finally {
      setProbingNetwork(false);
    }
  };

  const handlePreviewPruneBackups = async () => {
    setPruneBusy(true);
    try {
      const res = await apiPost<NonNullable<typeof prunePlan> & { ok: boolean }>('/api/system/backup/prune-preview', {
        keepLatestCount: pruneKeepLatest,
        olderThanDays: pruneOlderThanDays,
      });
      setPrunePlan(res);
      setPruneConfirmed(false);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memindai kandidat pemangkasan backup.', 'error');
    } finally {
      setPruneBusy(false);
    }
  };

  const handleExecutePruneBackups = async () => {
    if (!pruneConfirmed) {
      notify('Centang konfirmasi terlebih dahulu sebelum menghapus arsip backup lama.', 'error');
      return;
    }
    setPruneBusy(true);
    try {
      const res = await apiPost<{ ok: boolean; deletedCount: number; freedBytes: number }>('/api/system/backup/prune-execute', {
        keepLatestCount: pruneKeepLatest,
        olderThanDays: pruneOlderThanDays,
        confirmed: true,
      });
      notify(
        `Pemangkasan selesai: ${res.deletedCount} arsip backup lama dihapus (${(res.freedBytes / 1024).toFixed(1)} KB dibebaskan).`,
        'success'
      );
      setPrunePlan(null);
      setPruneConfirmed(false);
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mengeksekusi pemangkasan backup.', 'error');
    } finally {
      setPruneBusy(false);
    }
  };

  const handleCleanupStorageOrphans = async () => {
    if (!orphansConfirm) {
      notify('Centang konfirmasi eksplisit sebelum membersihkan berkas yatim.', 'error');
      return;
    }
    setOrphansBusy(true);
    try {
      const res = await apiPost<{ ok: boolean; deletedCount: number; freedBytes: number }>('/api/system/storage/orphans/cleanup', {
        confirmed: true,
      });
      notify(
        `Pembersihan selesai: ${res.deletedCount} berkas yatim dihapus (${(res.freedBytes / 1024).toFixed(1)} KB dibebaskan).`,
        'success'
      );
      await loadStorageOrphans();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal membersihkan berkas yatim.', 'error');
    } finally {
      setOrphansBusy(false);
    }
  };

  const handleRunCentralTick = async () => {
    setAutomationBusy(true);
    try {
      const res = await apiPost<{ wibTime: string; executedCount: number; failedCount: number }>('/api/automation/tick', {});
      notify(`Tick scheduler terpusat (${res.wibTime}) selesai: ${res.executedCount} job diproses, ${res.failedCount} gagal.`, 'success');
      await loadAutomationOverview();
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menjalankan scheduler terpusat.', 'error');
    } finally {
      setAutomationBusy(false);
    }
  };

  const toggleJob = async (id: string) => {
    try {
      await apiPost(`/api/automation/jobs/${encodeURIComponent(id)}/toggle`);
      await loadAutomationOverview();
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mengubah status otomatisasi.', 'error');
    }
  };

  const runJob = async (id: string) => {
    setAutomationBusy(true);
    try {
      const res = await apiPost<{ ok: boolean; result?: { message?: string } }>(`/api/automation/jobs/${encodeURIComponent(id)}/run`);
      notify(res.result?.message || 'Job otomatisasi selesai dijalankan.', res.ok ? 'success' : 'warning');
      await loadAutomationOverview();
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menjalankan otomatisasi.', 'error');
    } finally {
      setAutomationBusy(false);
    }
  };

  const handleRetryScheduledJob = async (id: string) => {
    setAutomationBusy(true);
    try {
      const res = await apiPost<{ ok: boolean; result?: { message?: string } }>(`/api/automation/scheduled/${encodeURIComponent(id)}/retry`);
      notify(res.result?.message || 'Job terjadwal dijalankan ulang.', res.ok ? 'success' : 'warning');
      await loadAutomationOverview();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mencoba ulang job.', 'error');
    } finally {
      setAutomationBusy(false);
    }
  };

  const handleCancelScheduledJob = async (id: string) => {
    setAutomationBusy(true);
    try {
      await apiPost(`/api/automation/scheduled/${encodeURIComponent(id)}/cancel`);
      notify('Antrean job terjadwal dibatalkan.', 'success');
      await loadAutomationOverview();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal membatalkan job terjadwal.', 'error');
    } finally {
      setAutomationBusy(false);
    }
  };

  const handleToggleAutomationRule = async (ruleKey: string, currentEnabled: boolean) => {
    setAutomationBusy(true);
    try {
      const res = await apiPatch<{ ok: boolean; isEnabled: boolean }>(
        `/api/system/automation/rules/${encodeURIComponent(ruleKey)}/toggle`,
        { isEnabled: !currentEnabled }
      );
      notify(`Aturan "${ruleKey}" diubah menjadi ${res.isEnabled ? 'Aktif' : 'Nonaktif'}.`, 'success');
      await loadAutomationOverview();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mengubah status aturan otomatis.', 'error');
    } finally {
      setAutomationBusy(false);
    }
  };

  const handleTriggerAutomationRule = async (ruleKey: string) => {
    setAutomationBusy(true);
    try {
      const res = await apiPost<{ ok: boolean; results?: Array<{ status: string; summary?: string }> }>(
        `/api/system/automation/rules/${encodeURIComponent(ruleKey)}/trigger`,
        {}
      );
      const count = Array.isArray(res.results) ? res.results.length : 0;
      notify(`Uji aturan "${ruleKey}" selesai (${count} eksekusi diproses).`, 'success');
      await loadAutomationOverview();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menjalankan uji aturan otomatis.', 'error');
    } finally {
      setAutomationBusy(false);
    }
  };

  const handlePreviewTrashItem = async (entityType: string, id: string) => {
    setTrashPreviewBusy(true);
    try {
      const res = await apiGet<NonNullable<typeof trashPreviewItem>>(
        `/api/system/trash/${encodeURIComponent(entityType)}/${encodeURIComponent(id)}/preview`
      );
      setTrashPreviewItem(res);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memuat pratinjau dampak.', 'error');
    } finally {
      setTrashPreviewBusy(false);
    }
  };

  const handleRestoreTrashItem = async (entityType: string, id: string) => {
    try {
      await apiPost(`/api/system/trash/${encodeURIComponent(entityType)}/${encodeURIComponent(id)}/restore`);
      notify('Data berhasil dipulihkan dari tempat sampah.', 'success');
      if (trashPreviewItem?.id === id && trashPreviewItem?.entityType === entityType) {
        setTrashPreviewItem(null);
      }
      await loadTrashData();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memulihkan data.', 'error');
    }
  };

  const handlePurgeTrashItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!purgeTarget) return;
    setPurgeBusy(true);
    try {
      const res = await apiDelete<{ ok: boolean; backupName: string }>(
        `/api/system/trash/${encodeURIComponent(purgeTarget.entityType)}/${encodeURIComponent(purgeTarget.id)}/purge`,
        { confirmPhrase: purgePhrase, reason: purgeReason }
      );
      notify(`Data "${purgeTarget.title}" dihapus permanen. Backup pengaman: ${res.backupName}.`, 'success');
      setPurgeTarget(null);
      setPurgePhrase('');
      setPurgeReason('');
      await loadTrashData();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menghapus permanen.', 'error');
    } finally {
      setPurgeBusy(false);
    }
  };

  const handleBulkPreview = async () => {
    setBulkBusy(true);
    try {
      const res = await apiPost<typeof bulkPreview>('/api/system/trash/bulk-preview', {
        mode: bulkMode,
        entityTypes: bulkEntities,
        filter: {
          status: bulkFilter.status || undefined,
          provinceCode: bulkFilter.provinceCode || undefined,
          olderThanDays: bulkFilter.olderThanDays ? Number(bulkFilter.olderThanDays) : undefined,
          q: bulkFilter.q || undefined,
        },
      });
      setBulkPreview(res);
      setBulkConfirmed(false);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal membuat pratinjau aksi massal.', 'error');
    } finally {
      setBulkBusy(false);
    }
  };

  const handleBulkExecute = async (e: React.FormEvent) => {
    e.preventDefault();
    setBulkBusy(true);
    try {
      const res = await apiPost<{ ok: boolean; affectedTotal: number; backupName?: string | null }>(
        '/api/system/trash/bulk-execute',
        {
          mode: bulkMode,
          entityTypes: bulkEntities,
          filter: {
            status: bulkFilter.status || undefined,
            provinceCode: bulkFilter.provinceCode || undefined,
            olderThanDays: bulkFilter.olderThanDays ? Number(bulkFilter.olderThanDays) : undefined,
            q: bulkFilter.q || undefined,
          },
          confirmed: bulkConfirmed,
          confirmPhrase: bulkPhrase,
          reason: bulkReason,
        }
      );
      notify(
        `Aksi massal selesai: ${res.affectedTotal} baris diproses.${res.backupName ? ` Backup pengaman: ${res.backupName}.` : ''}`,
        'success'
      );
      setBulkPreview(null);
      setBulkConfirmed(false);
      setBulkPhrase('');
      setBulkReason('');
      await loadTrashData();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mengeksekusi aksi massal.', 'error');
    } finally {
      setBulkBusy(false);
    }
  };

  if (loading || !data) return <LoadingSkeleton rows={6} />;

  const pct = data.storage.percentUsed;
  const alertLevel = pct >= 95 ? 'kritis' : pct >= 85 ? 'peringatan' : pct >= 70 ? 'info' : 'sehat';

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
              Pusat Kendali Sistem, Storage &amp; Audit
            </h1>
            <span className="px-2.5 py-0.5 rounded-lg bg-sky-50 dark:bg-sky-950/60 border border-sky-200 dark:border-sky-800 font-mono text-xs font-semibold text-[#0284C7]">
              v{data.version || '5.0.0'}
            </span>
          </div>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Monitoring kapasitas penyimpanan, backup WAL-safe &amp; pemulihan, kualitas data, mode pemeliharaan, otomatisasi, dan Audit Log.
          </p>
        </div>
        <button
          type="button"
          onClick={load}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold"
        >
          <RefreshCw className="w-3.5 h-3.5" /> Muat Ulang
        </button>
      </div>

      {data.maintenanceMode && (
        <div className="rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="space-y-1">
            <p className="font-bold text-amber-900 dark:text-amber-200">
              Mode Pemeliharaan Aktif (HTTP 503 Service Unavailable — Portal Umum Diblokir)
            </p>
            <p className="text-amber-800 dark:text-amber-300">{data.maintenanceMessage}</p>
            {(data.maintenanceStartedAt || data.maintenanceStartedBy) && (
              <p className="text-[11px] text-amber-800/90 dark:text-amber-300/90 tabular-nums">
                Diaktifkan{data.maintenanceStartedBy ? ` oleh ${data.maintenanceStartedBy}` : ''}
                {data.maintenanceStartedAt ? ` pada ${formatTanggalIndonesia(data.maintenanceStartedAt, true)}` : ''} · Hanya sesi Super Admin yang memiliki akses penuh selama mode ini aktif.
              </p>
            )}
          </div>
          {can('sistem', 'configure') && (
            <button
              type="button"
              disabled={togglingMaint}
              onClick={() => handleToggleMaintenance(false, false, true)}
              className="px-3.5 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-semibold"
            >
              Nonaktifkan Pemeliharaan
            </button>
          )}
        </div>
      )}

      <div className="flex flex-wrap p-1 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 gap-1">
        {[
          ['storage', 'Storage Control'],
          ['backup', 'Backup & Restore'],
          ['kualitas', `Data Quality (${data.findings?.length || 0})`],
          ['kesehatan', 'System Health & Pemeliharaan'],
          ['kesiapan', 'Audit Kesiapan Peluncuran'],
          ['otomatisasi', 'Pusat Otomatisasi'],
          ['sampah', `Sampah & Hapus Massal (${trashData.items.length})`],
          ['audit', 'Audit Log'],
          ['timeline', 'Activity Timeline'],
        ].map(([k, lbl]) => (
          <button
            key={k}
            type="button"
            onClick={() => setTab(k as typeof tab)}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors ${
              tab === k
                ? 'bg-[#0284C7] text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            {lbl}
          </button>
        ))}
      </div>

      {tab === 'storage' && (
        <div className="space-y-4">
          <GlassCard className="p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <HardDrive className="w-5 h-5 text-[#0284C7]" />
                <h2 className="text-base font-bold">Kapasitas Penyimpanan Privat & Database</h2>
              </div>
              <StatusIndicator status={alertLevel} customLabel={`${pct}% Terpakai`} />
            </div>
            <div className="w-full h-3 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
              <div className="h-full bg-[#0284C7] transition-all" style={{ width: `${Math.min(100, Math.max(2, pct))}%` }} />
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs tabular-nums">
              <div><p className="text-slate-500">Kuota Total</p><p className="font-mono font-bold text-base">{(data.storage.quotaBytes / (1024 * 1024 * 1024)).toFixed(1)} GB</p></div>
              <div><p className="text-slate-500">Total Berkas Privat</p><p className="font-mono font-bold text-base">{(data.storage.usedFilesBytes / 1024).toFixed(1)} KB ({data.storage.fileCount} file)</p></div>
              <div><p className="text-slate-500">Ukuran Database</p><p className="font-mono font-bold text-base">{(data.storage.dbSizeBytes / 1024).toFixed(1)} KB</p></div>
              <div><p className="text-slate-500">Ambang Peringatan</p><p className="font-mono font-bold text-base">70% / 85% / 95%</p></div>
            </div>
            {data.storage.diskMeasured && (
              <div className="pt-2 border-t border-slate-200/70 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 tabular-nums">
                <span>Ruang Disk Server Tersedia (statfs):</span>
                <span className="font-mono font-semibold text-slate-800 dark:text-slate-200">
                  {((data.storage.diskFreeBytes || 0) / (1024 * 1024 * 1024)).toFixed(2)} GB bebas dari{' '}
                  {((data.storage.diskTotalBytes || 0) / (1024 * 1024 * 1024)).toFixed(2)} GB
                </span>
              </div>
            )}
          </GlassCard>

          <GlassCard className="p-5 space-y-3 text-xs">
            <h3 className="font-bold text-sm">Berkas Terbesar di Penyimpanan Privat (Deduplikasi SHA-256 Aktif)</h3>
            <div className="divide-y divide-slate-200/60 dark:divide-slate-800">
              {data.storage.largestFiles.map((f: any) => (
                <div key={f.id} className="py-2 flex items-center justify-between gap-4">
                  <span className="truncate font-medium">{f.original_name} ({f.module})</span>
                  <span className="font-mono tabular-nums text-slate-500">{(f.size_bytes / 1024).toFixed(1)} KB</span>
                </div>
              ))}
            </div>
          </GlassCard>
        </div>
      )}

      {tab === 'backup' && (
        <div className="space-y-4">
          {restoreConfirmOpen && (
            <GlassCard className="p-5 border border-amber-300 dark:border-amber-800 bg-amber-50/60 dark:bg-amber-950/30 space-y-3 text-xs">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-amber-900 dark:text-amber-200">Konfirmasi Pemulihan Database (Restore)</h3>
                  <p className="text-amber-800 dark:text-amber-300 mt-1">
                    Pemulihan akan mengganti basis data aktif dengan salinan dari arsip backup setelah validasi SHA-256 berhasil. Pastikan Anda telah mengunduh backup terkini sebelum melanjutkan.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setRestoreConfirmOpen(null);
                    setRestoreChecked(false);
                  }}
                  aria-label="Tutup konfirmasi pemulihan"
                  className="p-1.5 rounded-lg border border-amber-300 dark:border-amber-800 text-amber-800 dark:text-amber-200"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <label className="flex items-center gap-2 font-semibold text-amber-950 dark:text-amber-100">
                <input type="checkbox" checked={restoreChecked} onChange={(e) => setRestoreChecked(e.target.checked)} />
                <span>Saya memahami dan mengonfirmasi pemulihan database ini.</span>
              </label>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setRestoreConfirmOpen(null);
                    setRestoreChecked(false);
                  }}
                  className="px-3.5 py-2 rounded-xl border border-amber-300 dark:border-amber-800 font-semibold"
                >
                  Batal
                </button>
                <button
                  type="button"
                  disabled={!restoreChecked}
                  onClick={handleRestore}
                  className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-semibold disabled:opacity-50"
                >
                  Jalankan Pemulihan
                </button>
              </div>
            </GlassCard>
          )}

          {deleteBackupTarget && (
            <GlassCard className="p-5 border border-rose-300 dark:border-rose-800 bg-rose-50/70 dark:bg-rose-950/30 space-y-3 text-xs">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-rose-900 dark:text-rose-200">Konfirmasi Hapus Arsip Backup</h3>
                  <p className="text-rose-800 dark:text-rose-300 mt-1">
                    Anda akan menghapus permanen arsip{' '}
                    <code className="font-mono font-bold">{deleteBackupTarget.name}</code> ({(deleteBackupTarget.sizeBytes / 1024).toFixed(1)} KB) dari penyimpanan server.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setDeleteBackupTarget(null)}
                  aria-label="Tutup konfirmasi hapus backup"
                  className="p-1.5 rounded-lg border border-rose-300 dark:border-rose-800 text-rose-800 dark:text-rose-200"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  disabled={deletingBackup}
                  onClick={() => setDeleteBackupTarget(null)}
                  className="px-3.5 py-2 rounded-xl border border-rose-300 dark:border-rose-800 font-semibold"
                >
                  Batal
                </button>
                <button
                  type="button"
                  disabled={deletingBackup}
                  onClick={handleDeleteBackup}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-semibold disabled:opacity-50"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  {deletingBackup ? 'Menghapus...' : 'Ya, Hapus Permanen'}
                </button>
              </div>
            </GlassCard>
          )}

          {tpaBackupTarget && (
            <GlassCard className="p-5 border border-sky-200 dark:border-sky-800 space-y-3 text-xs">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">Ajukan Pemulihan Backup (Persetujuan 2 Orang)</h3>
                  <p className="text-slate-600 dark:text-slate-300 mt-0.5">
                    Permohonan restore arsip <code className="font-mono font-bold text-[#0284C7]">{tpaBackupTarget.name}</code> akan dikirim ke Pusat Persetujuan untuk ditinjau pimpinan kedua.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setTpaBackupTarget(null)}
                  aria-label="Tutup form persetujuan 2 orang"
                  className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <form onSubmit={handleSubmitBackupTpa} className="space-y-3">
                <div>
                  <label className="block font-semibold mb-1">Alasan Pemulihan Database (min. 8 karakter) *</label>
                  <textarea
                    rows={3}
                    required
                    minLength={8}
                    value={tpaBackupReason}
                    onChange={(e) => setTpaBackupReason(e.target.value)}
                    placeholder="Jelaskan insiden atau kebutuhan pemulihan dari arsip snapshot ini..."
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                  />
                </div>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setTpaBackupTarget(null)}
                    className="px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 font-semibold"
                  >
                    Batal
                  </button>
                  <button
                    type="submit"
                    disabled={submittingBackupTpa}
                    className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-semibold disabled:opacity-50"
                  >
                    {submittingBackupTpa ? 'Mengajukan...' : 'Kirim Permohonan 2 Orang'}
                  </button>
                </div>
              </form>
            </GlassCard>
          )}

          <GlassCard className="p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold flex items-center gap-2">
                  <DatabaseBackup className="w-4 h-4 text-[#0284C7]" /> Manajemen Backup &amp; Pemulihan WAL-Safe
                </h2>
                <p className="text-xs text-slate-500">
                  Snapshot database menggunakan <code className="font-mono text-[#0284C7]">VACUUM INTO</code> (WAL-safe), pembersihan sidecar <code className="font-mono">-wal/-shm</code> saat restore, dan arsip ZIP tervalidasi checksum SHA-256.
                </p>
              </div>
              {can('sistem', 'manage') && (
                <button
                  type="button"
                  disabled={creatingBackup}
                  onClick={handleBackup}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white text-xs font-semibold disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${creatingBackup ? 'animate-spin' : ''}`} />
                  {creatingBackup ? 'Membuat Backup...' : 'Buat Backup Sekarang'}
                </button>
              )}
            </div>
            <div className="divide-y divide-slate-200/60 dark:divide-slate-800 text-xs">
              {data.backups.length === 0 ? (
                <p className="py-6 text-center text-slate-500">Belum ada arsip backup. Klik "Buat Backup Sekarang" untuk membuat snapshot pertama.</p>
              ) : (
                data.backups.map((b: any) => (
                  <div key={b.id} className="py-3 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <p className="font-mono font-semibold text-slate-900 dark:text-white">{b.backup_name}</p>
                      <p className="text-slate-500 tabular-nums">{(b.size_bytes / 1024).toFixed(1)} KB · {formatTanggalIndonesia(b.created_at, true)} · Oleh {b.created_by}</p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={validatingBackupId === b.id}
                        onClick={() => handleValidateBackup(b.id)}
                        className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold disabled:opacity-50"
                      >
                        {validatingBackupId === b.id ? 'Memvalidasi...' : 'Validasi SHA-256'}
                      </button>
                      <button
                        type="button"
                        disabled={downloadingBackupId === b.id}
                        onClick={() => handleDownloadBackup(b.id, b.backup_name)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-sky-50 dark:bg-sky-950 text-[#0284C7] font-semibold disabled:opacity-50"
                      >
                        <Download className="w-3.5 h-3.5" />
                        {downloadingBackupId === b.id ? 'Mengunduh...' : 'Unduh ZIP'}
                      </button>
                      {user?.role === 'wakil_super_admin' && (
                        <button
                          type="button"
                          onClick={() => {
                            setTpaBackupTarget({ id: b.id, name: b.backup_name });
                            setTpaBackupReason('');
                          }}
                          className="px-2.5 py-1.5 rounded-lg border border-amber-300 dark:border-amber-800 text-amber-700 dark:text-amber-300 font-semibold hover:bg-amber-50 dark:hover:bg-amber-950/30"
                        >
                          Ajukan Persetujuan 2 Orang
                        </button>
                      )}
                      {can('sistem', 'restore') && (
                        <button type="button" onClick={() => setRestoreConfirmOpen(b.id)} className="px-2.5 py-1.5 rounded-lg bg-amber-500 text-white font-semibold">
                          Restore
                        </button>
                      )}
                      {can('sistem', 'manage') && (
                        <button
                          type="button"
                          onClick={() => setDeleteBackupTarget({ id: b.id, name: b.backup_name, sizeBytes: Number(b.size_bytes || 0) })}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-rose-200 dark:border-rose-900 text-rose-600 dark:text-rose-400 font-semibold hover:bg-rose-50 dark:hover:bg-rose-950/30"
                        >
                          <Trash2 className="w-3.5 h-3.5" /> Hapus
                        </button>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          </GlassCard>

          {can('sistem', 'manage') && (
            <GlassCard className="p-5 space-y-4 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                    <SlidersHorizontal className="w-4 h-4 text-[#0284C7]" /> Pemangkasan Backup Terkontrol (Dry-Run Wizard)
                  </h3>
                  <p className="text-slate-500 mt-0.5">
                    Pindai dan hapus hanya arsip backup lama secara terukur sambil tetap melindungi snapshot terbaru dan arsip pra-migrasi/rollback.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={pruneBusy}
                  onClick={() => void handlePreviewPruneBackups()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[#0284C7] text-[#0284C7] font-semibold hover:bg-sky-50 dark:hover:bg-sky-950/40 disabled:opacity-50"
                >
                  <Eye className="w-3.5 h-3.5" /> {pruneBusy ? 'Memindai...' : 'Pratinjau Pemangkasan'}
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold mb-1">Pertahankan N Backup Terbaru (Minimal 1)</label>
                  <input
                    type="number"
                    min={1}
                    max={20}
                    value={pruneKeepLatest}
                    onChange={(e) => {
                      setPruneKeepLatest(Math.max(1, Math.min(20, Number(e.target.value) || 3)));
                      setPrunePlan(null);
                    }}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 tabular-nums"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Hanya Hapus Backup Lebih Tua Dari (Hari · 0 = semua luar N terbaru)</label>
                  <input
                    type="number"
                    min={0}
                    max={3650}
                    value={pruneOlderThanDays}
                    onChange={(e) => {
                      setPruneOlderThanDays(Math.max(0, Math.min(3650, Number(e.target.value) || 0)));
                      setPrunePlan(null);
                    }}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 tabular-nums"
                  />
                </div>
              </div>

              {prunePlan && (
                <div className="rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30 p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-bold text-amber-900 dark:text-amber-200 tabular-nums">
                      Hasil Dry-Run: {prunePlan.protectedBackups.length} arsip dilindungi · {prunePlan.candidates.length} kandidat dihapus ({(prunePlan.reclaimableBytes / 1024).toFixed(1)} KB dapat dibebaskan)
                    </p>
                  </div>
                  {prunePlan.candidates.length === 0 ? (
                    <p className="text-slate-600 dark:text-slate-300">Tidak ada arsip backup lama yang memenuhi kriteria pemangkasan saat ini.</p>
                  ) : (
                    <>
                      <div className="max-h-40 overflow-y-auto divide-y divide-amber-200/70 dark:divide-amber-900/60 rounded-lg bg-white/80 dark:bg-slate-900/70 px-3">
                        {prunePlan.candidates.map((c) => (
                          <div key={c.id} className="py-2 flex items-center justify-between gap-2 text-[11px]">
                            <div className="min-w-0">
                              <p className="font-mono font-semibold truncate">{c.backupName}</p>
                              <p className="text-slate-500">{c.reason}</p>
                            </div>
                            <span className="font-mono tabular-nums shrink-0">{(c.sizeBytes / 1024).toFixed(1)} KB</span>
                          </div>
                        ))}
                      </div>
                      <label className="flex items-center gap-2 font-semibold text-amber-950 dark:text-amber-100 cursor-pointer">
                        <input type="checkbox" checked={pruneConfirmed} onChange={(e) => setPruneConfirmed(e.target.checked)} />
                        <span>Saya telah meninjau daftar di atas dan menyetujui penghapusan {prunePlan.candidates.length} arsip backup lama.</span>
                      </label>
                      <div className="flex justify-end gap-2">
                        <button type="button" onClick={() => setPrunePlan(null)} className="px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 font-semibold">
                          Tutup
                        </button>
                        <button
                          type="button"
                          disabled={pruneBusy || !pruneConfirmed}
                          onClick={() => void handleExecutePruneBackups()}
                          className="px-4 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-semibold disabled:opacity-50"
                        >
                          {pruneBusy ? 'Memangkas...' : 'Eksekusi Pemangkasan Backup'}
                        </button>
                      </div>
                    </>
                  )}
                </div>
              )}
            </GlassCard>
          )}
        </div>
      )}

      {tab === 'kualitas' && (() => {
        const filteredFindings =
          severityFilter === 'semua'
            ? data.findings
            : data.findings.filter((f: any) => f.severity === severityFilter);
        return (
          <GlassCard className="p-5 space-y-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold">Data Quality Center (7 Aturan Audit — Rekomendasi Tindak Lanjut)</h2>
                <p className="text-slate-500 mt-0.5">Pemeriksaan otomatis tanpa penghapusan data sepihak.</p>
              </div>
              <div className="inline-flex p-1 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 gap-1">
                {(['semua', 'tinggi', 'sedang', 'rendah'] as const).map((sev) => (
                  <button
                    key={sev}
                    type="button"
                    onClick={() => setSeverityFilter(sev)}
                    className={`px-3 py-1 rounded-lg text-xs font-semibold capitalize ${
                      severityFilter === sev
                        ? 'bg-white dark:bg-slate-900 shadow-xs text-slate-900 dark:text-white'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    {sev}
                  </button>
                ))}
              </div>
            </div>
            <div className="divide-y divide-slate-200/60 dark:divide-slate-800">
              {filteredFindings.length === 0 ? (
                <p className="py-4 text-emerald-600 font-semibold">Tidak ada anomali kualitas data pada filter ini.</p>
              ) : (
                filteredFindings.map((f: any) => (
                  <div key={f.id} className="py-3 flex flex-wrap items-center justify-between gap-4">
                    <div>
                      <div className="flex items-center gap-2">
                        <p className="font-semibold text-slate-900 dark:text-white">{f.type}</p>
                        <StatusIndicator
                          status={f.severity === 'tinggi' ? 'kritis' : f.severity === 'sedang' ? 'peringatan' : 'info'}
                          customLabel={f.severity}
                        />
                      </div>
                      <p className="text-slate-500 mt-0.5">{f.detail}</p>
                    </div>
                    {f.actionPath && (
                      <button
                        type="button"
                        onClick={() => navigate(f.actionPath)}
                        className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold hover:border-[#0284C7] shrink-0"
                      >
                        Tindak Lanjuti
                      </button>
                    )}
                  </div>
                ))
              )}
            </div>
          </GlassCard>
        );
      })()}

      {tab === 'kesehatan' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
            <GlassCard className="p-5 space-y-1.5">
              <Activity className="w-5 h-5 text-emerald-500" />
              <p className="font-bold text-sm mt-1">Basis Data Utama Terpadu</p>
              <StatusIndicator status={data.health.database} />
              <p className="text-slate-500 font-mono tabular-nums">
                quick_check: {data.health.dbQuickCheck || 'ok'} · {data.health.dbJournalMode || 'WAL'} · {data.health.dbLatencyMs ?? '—'} ms
              </p>
              <p className="text-[11px] text-slate-400 tabular-nums">
                Skema: {data.health.migrationsApplied ?? 0} migrasi{data.health.latestMigration ? ` (#${data.health.latestMigration.version})` : ''}
              </p>
            </GlassCard>

            <GlassCard className="p-5 space-y-1.5">
              <HardDrive className="w-5 h-5 text-[#0284C7]" />
              <p className="font-bold text-sm mt-1">Penyimpanan &amp; Backup</p>
              <StatusIndicator status={data.health.storage || 'sehat'} />
              <p className="text-slate-500 font-mono tabular-nums">
                Tulis Privat: {data.health.storageWritable ? 'Siap Tulis' : 'Gagal'} · {data.storage?.percentUsed ?? 0}% ({data.storage?.fileCount ?? 0} file)
              </p>
              {data.storage?.diskMeasured && (
                <p className="text-[11px] text-slate-500 font-mono tabular-nums">
                  Disk Server: {((data.storage.diskFreeBytes || 0) / (1024 * 1024 * 1024)).toFixed(1)} / {((data.storage.diskTotalBytes || 0) / (1024 * 1024 * 1024)).toFixed(1)} GB bebas
                </p>
              )}
              <p className="text-[11px] text-slate-400 tabular-nums">
                Backup terakhir: {data.health.lastBackupAt ? formatTanggalIndonesia(data.health.lastBackupAt, true) : 'Belum ada'}
                {data.health.lastBackupStatus ? ` (${data.health.lastBackupStatus})` : ''}
              </p>
            </GlassCard>

            <GlassCard className="p-5 space-y-1.5">
              <Shield className="w-5 h-5 text-emerald-500" />
              <p className="font-bold text-sm mt-1">Antrean &amp; Penjadwal Email</p>
              <StatusIndicator
                status={data.health.smtp || (data.health.smtpConfigured ? 'terkonfigurasi' : 'belum_dikonfigurasi')}
              />
              <p className="text-slate-500 font-mono tabular-nums">
                Antre: {data.health.emailQueue?.pending ?? 0} · Terkirim: {data.health.emailQueue?.sent ?? 0} · Gagal: {data.health.emailQueue?.failed ?? 0}
              </p>
              <p className="text-[11px] text-slate-400 tabular-nums">
                Penjadwal WIB: {data.health.emailScheduler?.scheduledCount ?? 0} terjadwal · {data.health.emailScheduler?.retryingCount ?? 0} retry · Tiket: {data.health.openSupportTickets ?? 0}
              </p>
            </GlassCard>

            <GlassCard className="p-5 space-y-1.5">
              <CheckCircle2 className="w-5 h-5 text-[#0284C7]" />
              <p className="font-bold text-sm mt-1">Layanan API &amp; Sesi Aktif (v{data.version || '5.0.0'})</p>
              <p className="font-mono text-lg font-bold tabular-nums">
                {data.health.activeSessionsCount ?? 0} Sesi Aktif · {data.health.uptimeSeconds} dtk
              </p>
              <p className="text-slate-500 font-mono tabular-nums">
                Sampel API: {data.health.apiMetrics?.sampleCount ?? data.health.apiMetrics?.totalRequests ?? 0} · Rata-rata: {data.health.apiMetrics?.avgLatencyMs ?? 0} ms
              </p>
              <p className="text-[11px] text-slate-400 font-mono tabular-nums">
                HTTP 5xx: {data.health.apiMetrics?.error5xxCount ?? 0} · Error log: {data.health.recentSystemErrorsCount ?? 0}
              </p>
            </GlassCard>
          </div>

          <GlassCard className="p-5 space-y-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                  Pemeriksaan Komponen Sistem Real-Time ({Array.isArray(data.health.components) ? data.health.components.length : 0} Komponen)
                </h2>
                <p className="text-slate-500 mt-0.5">
                  Status nyata hasil probing SQLite, direktori penyimpanan, antrean penjadwal email, dan konfigurasi SMTP live.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setTab('kesiapan')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 font-semibold hover:border-[#0284C7]"
                >
                  <ClipboardCheck className="w-3.5 h-3.5 text-[#0284C7]" />
                  <span>Audit Kesiapan Peluncuran</span>
                </button>
                <button
                  type="button"
                  disabled={verifyingSmtp}
                  onClick={handleVerifySmtpLive}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-sky-300 dark:border-sky-800 bg-sky-50 dark:bg-sky-950/40 text-[#0284C7] dark:text-sky-300 font-semibold hover:bg-sky-100 disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${verifyingSmtp ? 'animate-spin' : ''}`} />
                  <span>{verifyingSmtp ? 'Menguji SMTP...' : 'Uji Koneksi SMTP Live'}</span>
                </button>
                <button
                  type="button"
                  disabled={runningTick}
                  onClick={handleRunSchedulerTick}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0284C7] hover:bg-[#0369A1] text-white font-semibold disabled:opacity-50"
                >
                  <Play className="w-3.5 h-3.5" />
                  <span>{runningTick ? 'Memproses...' : 'Jalankan Tick Penjadwal'}</span>
                </button>
              </div>
            </div>

            {(smtpVerifyResult || data.health.lastSmtpCheck) && (() => {
              const res = smtpVerifyResult || data.health.lastSmtpCheck;
              return (
                <div
                  className={`rounded-xl border p-3 flex flex-wrap items-center justify-between gap-2 ${
                    res.ok
                      ? 'border-emerald-200 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-200'
                      : 'border-amber-200 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30 text-amber-800 dark:text-amber-200'
                  }`}
                >
                  <div>
                    <p className="font-bold">
                      Hasil Uji SMTP Live: {res.ok ? `Terhubung (${res.host}:${res.port})` : res.smtpConfigured ? `Gagal (${res.host}:${res.port})` : 'Outbox Internal (SMTP belum diatur)'}
                    </p>
                    {res.error && <p className="text-[11px] mt-0.5">{res.error}</p>}
                  </div>
                  <span className="font-mono text-[11px] tabular-nums">
                    Latensi: {res.latencyMs ?? 0} ms · {res.checkedAt ? formatTanggalIndonesia(res.checkedAt, true) : ''}
                  </span>
                </div>
              );
            })()}

            {Array.isArray(data.health.components) && data.health.components.length > 0 && (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                {data.health.components.map((comp: { id: string; name: string; status: string; detail: string }) => (
                  <div
                    key={comp.id}
                    className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white/70 dark:bg-slate-900/60 p-3.5 space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <p className="font-bold text-slate-900 dark:text-white">{comp.name}</p>
                      <StatusIndicator status={comp.status} />
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed [overflow-wrap:anywhere]">{comp.detail}</p>
                  </div>
                ))}
              </div>
            )}
          </GlassCard>

          {/* Deep Diagnostics & Manual Network Probe (v5.0.0) */}
          <GlassCard className="p-5 space-y-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <Activity className="w-4 h-4 text-[#0284C7]" /> Diagnostik Sistem Mendalam &amp; Uji Konektivitas Nyata
                </h2>
                <p className="text-slate-500 mt-0.5">
                  Pembacaan metrik runtime server nyata (memori Node.js, ukuran file SQLite WAL/SHM, direktori penyimpanan) serta uji ping &amp; latensi jaringan manual.
                </p>
              </div>
              <button
                type="button"
                onClick={() => void loadDeepStatus()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${deepStatusLoading ? 'animate-spin' : ''}`} /> Segarkan Diagnostik
              </button>
            </div>

            {deepStatus && (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 space-y-1">
                  <p className="font-bold text-slate-900 dark:text-white">Runtime Node.js</p>
                  <p className="font-mono text-[11px] text-[#0284C7]">{deepStatus.runtime?.nodeVersion} · {deepStatus.runtime?.platform}/{deepStatus.runtime?.arch}</p>
                  <p className="text-slate-500 tabular-nums">
                    RSS: {((deepStatus.runtime?.memoryRssBytes || 0) / (1024 * 1024)).toFixed(1)} MB · Heap: {((deepStatus.runtime?.memoryHeapUsedBytes || 0) / (1024 * 1024)).toFixed(1)} MB
                  </p>
                  <p className="text-slate-500 tabular-nums">CPU Cores: {deepStatus.runtime?.cpuCount} · Load 1m: {deepStatus.runtime?.loadAvg1m}</p>
                </div>

                <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 space-y-1">
                  <p className="font-bold text-slate-900 dark:text-white">SQLite WAL &amp; Integritas</p>
                  <p className="font-mono text-[11px] text-emerald-600">
                    integrity: {deepStatus.database?.integrityOk ? 'ok' : 'periksa'} · FK pelanggaran: {deepStatus.database?.fkViolations ?? 0}
                  </p>
                  <p className="text-slate-500 font-mono text-[11px] tabular-nums">
                    DB: {((deepStatus.database?.dbMainBytes || 0) / (1024 * 1024)).toFixed(2)} MB · WAL: {((deepStatus.database?.dbWalBytes || 0) / 1024).toFixed(1)} KB · Tabel: {deepStatus.database?.tableCount}
                  </p>
                  {deepStatus.database?.latestMigration && (
                    <p className="text-[11px] text-slate-400">
                      Migrasi terakhir: #{deepStatus.database.latestMigration.version} ({deepStatus.database.latestMigration.name})
                    </p>
                  )}
                </div>

                <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 space-y-1">
                  <p className="font-bold text-slate-900 dark:text-white">Rincian Direktori Berkas</p>
                  <p className="text-slate-500 tabular-nums">
                    Private: {deepStatus.storage?.privateDir?.fileCount ?? 0} file ({((deepStatus.storage?.privateDir?.bytes || 0) / (1024 * 1024)).toFixed(2)} MB)
                  </p>
                  <p className="text-slate-500 tabular-nums">
                    Backup: {deepStatus.storage?.backupsDir?.fileCount ?? 0} file ({((deepStatus.storage?.backupsDir?.bytes || 0) / (1024 * 1024)).toFixed(2)} MB)
                  </p>
                  <p className="text-slate-500 tabular-nums">
                    Uploads &amp; Banners: {(deepStatus.storage?.uploadsDir?.fileCount ?? 0) + (deepStatus.storage?.bannersDir?.fileCount ?? 0)} file
                  </p>
                </div>
              </div>
            )}

            <form onSubmit={handleRunNetworkProbe} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-3.5 flex flex-col sm:flex-row sm:items-end gap-3">
              <div className="flex-1">
                <label className="block font-semibold mb-1">Target Probe Eksternal Opsional (HTTPS Publik, Anti-SSRF Aktif)</label>
                <input
                  value={probeTargetUrl}
                  onChange={(e) => setProbeTargetUrl(e.target.value)}
                  placeholder="Kosongkan untuk uji DB + /api/health, atau isi mis. https://satu.dutapelajarberbudaya.web.id"
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono"
                />
              </div>
              <button
                type="submit"
                disabled={probingNetwork}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white font-semibold disabled:opacity-50 shrink-0"
              >
                <Play className="w-3.5 h-3.5" /> {probingNetwork ? 'Menguji Koneksi...' : 'Uji Konektivitas Jaringan'}
              </button>
            </form>

            {networkProbeResult && (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div className="rounded-xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50/60 dark:bg-emerald-950/20 p-3">
                  <p className="font-bold">Ping SQLite Database</p>
                  <p className="font-mono text-sm font-bold text-emerald-700 dark:text-emerald-300 tabular-nums mt-0.5">
                    {networkProbeResult.dbPing.ok ? 'OK' : 'GAGAL'} · {networkProbeResult.dbPing.latencyMs} ms
                  </p>
                </div>
                <div className="rounded-xl border border-sky-200 dark:border-sky-900 bg-sky-50/60 dark:bg-sky-950/20 p-3">
                  <p className="font-bold">Probe API /api/health</p>
                  <p className="font-mono text-sm font-bold text-[#0284C7] tabular-nums mt-0.5">
                    HTTP {networkProbeResult.localHealth.statusCode} · {networkProbeResult.localHealth.latencyMs} ms
                  </p>
                </div>
                {networkProbeResult.externalProbe && (
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3">
                    <p className="font-bold">Probe Eksternal</p>
                    <p className="font-mono text-xs font-bold mt-0.5 tabular-nums">
                      {networkProbeResult.externalProbe.ok ? `HTTP ${networkProbeResult.externalProbe.statusCode}` : 'Gagal'} · {networkProbeResult.externalProbe.latencyMs} ms
                    </p>
                    <p className="text-[11px] text-slate-500 truncate">{networkProbeResult.externalProbe.note}</p>
                  </div>
                )}
              </div>
            )}
          </GlassCard>

          {can('sistem', 'configure') && (
            <GlassCard className="p-5 space-y-4 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                    Kendali Mode Pemeliharaan Terdedikasi (HTTP 503 Service Unavailable)
                  </h2>
                  <p className="text-slate-500 mt-0.5">
                    Saat aktif, pengguna non-Super Admin menerima status resmi HTTP 503 Service Unavailable dan halaman pemeliharaan SATU DPBI. Hanya akun Super Admin yang memiliki izin kelola sistem selama periode pemeliharaan.
                  </p>
                </div>
                <StatusIndicator
                  status={data.maintenanceMode ? 'peringatan' : 'aktif'}
                  customLabel={data.maintenanceMode ? 'Pemeliharaan Aktif (HTTP 503)' : 'Operasional Normal'}
                />
              </div>

              {(data.maintenanceStartedAt || data.maintenanceStartedBy) && data.maintenanceMode && (
                <div className="rounded-xl bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-amber-900 dark:text-amber-200">
                  <span>
                    Diaktifkan oleh <strong>{data.maintenanceStartedBy || 'Super Admin'}</strong> ·{' '}
                    <span className="tabular-nums">
                      {data.maintenanceStartedAt ? formatTanggalIndonesia(data.maintenanceStartedAt, true) : 'Baru saja'}
                    </span>
                  </span>
                  <span className="font-semibold">Akses Terbatas Super Admin</span>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="maint-title" className="block font-semibold mb-1">
                    Judul Catatan Internal Pemeliharaan
                  </label>
                  <input
                    id="maint-title"
                    value={maintTitleDraft}
                    onChange={(e) => setMaintTitleDraft(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label htmlFor="maint-eta" className="block font-semibold mb-1">
                    Estimasi Waktu Selesai (Opsional)
                  </label>
                  <input
                    id="maint-eta"
                    value={maintEtaDraft}
                    onChange={(e) => setMaintEtaDraft(e.target.value)}
                    placeholder="Kosongkan jika belum ada estimasi pasti (mis. 22.00 WIB)"
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="maint-msg" className="block font-semibold mb-1">
                    Pesan Pemeliharaan untuk Pengguna
                  </label>
                  <input
                    id="maint-msg"
                    value={maintMsgDraft}
                    onChange={(e) => setMaintMsgDraft(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label htmlFor="maint-contact" className="block font-semibold mb-1">
                    Kontak Resmi Pengelola
                  </label>
                  <input
                    id="maint-contact"
                    value={maintContactDraft}
                    onChange={(e) => setMaintContactDraft(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="maint-desc" className="block font-semibold mb-1">
                  Deskripsi / Penjelasan Tambahan Pemeliharaan (Opsional)
                </label>
                <textarea
                  id="maint-desc"
                  rows={2}
                  value={maintDescriptionDraft}
                  onChange={(e) => setMaintDescriptionDraft(e.target.value)}
                  placeholder="Mis. Pembaruan keamanan basis data dan optimasi portal verifikasi dokumen..."
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                <div>
                  <label htmlFor="maint-phone" className="block font-semibold mb-1">
                    Telepon / WhatsApp Resmi (Opsional)
                  </label>
                  <input
                    id="maint-phone"
                    value={maintPhoneDraft}
                    onChange={(e) => setMaintPhoneDraft(e.target.value)}
                    placeholder="Mis. +62 811-xxxx-xxxx"
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label htmlFor="maint-info-url" className="block font-semibold mb-1">
                    Tautan Informasi Resmi (Opsional)
                  </label>
                  <input
                    id="maint-info-url"
                    value={maintInfoUrlDraft}
                    onChange={(e) => setMaintInfoUrlDraft(e.target.value)}
                    placeholder="https://... atau /bantuan"
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono"
                  />
                </div>
                <div>
                  <label htmlFor="maint-theme" className="block font-semibold mb-1">
                    Tema Tampilan Halaman 503
                  </label>
                  <select
                    id="maint-theme"
                    value={maintThemeDraft}
                    onChange={(e) => setMaintThemeDraft(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                  >
                    <option value="navy_official">Navy Resmi Pemerintah (Default)</option>
                    <option value="teal">Biru Nusantara (Teal/Sky)</option>
                    <option value="slate">Formal Minimalis (Slate)</option>
                    <option value="amber">Peringatan Jadwal (Amber)</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div>
                  <label htmlFor="maint-illustration" className="block font-semibold mb-1">
                    Ilustrasi Halaman 503
                  </label>
                  <select
                    id="maint-illustration"
                    value={maintIllustrationDraft}
                    onChange={(e) => setMaintIllustrationDraft(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                  >
                    <option value="default">Ilustrasi Resmi Pemeliharaan</option>
                    <option value="maintenance_alt">Ilustrasi Teknis Alternatif</option>
                    <option value="minimal">Tanpa Ilustrasi (Minimalis)</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="maint-logo-url" className="block font-semibold mb-1">
                    URL Logo Header 503
                  </label>
                  <input
                    id="maint-logo-url"
                    value={maintLogoUrlDraft}
                    onChange={(e) => setMaintLogoUrlDraft(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono"
                  />
                </div>
                <div>
                  <label htmlFor="maint-sched-start" className="block font-semibold mb-1">
                    Jadwal Mulai (ISO / Opsional)
                  </label>
                  <input
                    id="maint-sched-start"
                    value={maintScheduleStartDraft}
                    onChange={(e) => setMaintScheduleStartDraft(e.target.value)}
                    placeholder="2026-12-10T22:00:00+07:00"
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono"
                  />
                </div>
                <div>
                  <label htmlFor="maint-sched-end" className="block font-semibold mb-1">
                    Jadwal Selesai (ISO / Opsional)
                  </label>
                  <input
                    id="maint-sched-end"
                    value={maintScheduleEndDraft}
                    onChange={(e) => setMaintScheduleEndDraft(e.target.value)}
                    placeholder="2026-12-11T01:00:00+07:00"
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="maint-scope" className="block font-semibold mb-1">
                    Cakupan Penghentian Layanan
                  </label>
                  <select
                    id="maint-scope"
                    value={maintScopeModeDraft}
                    onChange={(e) =>
                      setMaintScopeModeDraft(
                        e.target.value as 'all_app' | 'public_only' | 'specific_pages' | 'specific_modules'
                      )
                    }
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                  >
                    <option value="all_app">Seluruh Portal Internal (Semua Role non-Super Admin)</option>
                    <option value="public_only">Hanya Halaman Portal Publik</option>
                    <option value="specific_pages">Halaman Spesifik Saja</option>
                    <option value="specific_modules">Modul Spesifik Saja</option>
                  </select>
                </div>
                {(maintScopeModeDraft === 'specific_pages' || maintScopeModeDraft === 'specific_modules') && (
                  <div>
                    <label htmlFor="maint-targets" className="block font-semibold mb-1">
                      Target Rute / Modul Diblokir (pisahkan koma)
                    </label>
                    <input
                      id="maint-targets"
                      value={maintBlockedTargetsDraft}
                      onChange={(e) => setMaintBlockedTargetsDraft(e.target.value)}
                      placeholder="Mis. proposal, laporan-kegiatan, verify"
                      className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono"
                    />
                  </div>
                )}
              </div>

              <label className="flex items-center gap-2 cursor-pointer text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={maintBlockPublicDraft}
                  onChange={(e) => setMaintBlockPublicDraft(e.target.checked)}
                />
                <span>Blokir juga halaman informasi publik (/ , /tentang, /program, /bantuan) dengan HTTP 503 saat pemeliharaan</span>
              </label>

              <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setMaintPreviewOpen((prev) => !prev)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 hover:border-[#0284C7] font-semibold"
                >
                  <Eye className="w-3.5 h-3.5 text-[#0284C7]" />
                  <span>{maintPreviewOpen ? 'Tutup Pratinjau 503' : 'Pratinjau Halaman 503'}</span>
                </button>
                <button
                  type="button"
                  disabled={togglingMaint}
                  onClick={() => handleToggleMaintenance(Boolean(data.maintenanceMode), true, true)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 hover:border-[#0284C7] font-semibold disabled:opacity-50"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>Simpan Teks</span>
                </button>
                <button
                  type="button"
                  disabled={togglingMaint}
                  onClick={() => {
                    if (data.maintenanceMode) {
                      handleToggleMaintenance(false, false, true);
                    } else {
                      setMaintConfirmOpen(true);
                    }
                  }}
                  className={`px-4 py-2 rounded-xl font-semibold text-white disabled:opacity-50 ${
                    data.maintenanceMode
                      ? 'bg-emerald-600 hover:bg-emerald-700'
                      : 'bg-amber-600 hover:bg-amber-700'
                  }`}
                >
                  {data.maintenanceMode ? 'Nonaktifkan Mode Pemeliharaan' : 'Aktifkan Mode Pemeliharaan (503)'}
                </button>
              </div>
            </GlassCard>
          )}

          {maintPreviewOpen && (
            <GlassCard className="p-5 border border-sky-200 dark:border-sky-800 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <p className="text-sm font-bold text-slate-900 dark:text-white">
                  Pratinjau Langsung Halaman Pemeliharaan Resmi (HTTP 503)
                </p>
                <button
                  type="button"
                  onClick={() => setMaintPreviewOpen(false)}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold"
                >
                  Tutup Pratinjau
                </button>
              </div>
              <ErrorView
                code={503}
                title={maintTitleDraft || 'Portal Sedang Dalam Pemeliharaan Terjadwal'}
                message={
                  maintMsgDraft ||
                  'Portal sedang menjalani pemeliharaan sistem terjadwal oleh Super Admin. Layanan pengguna sementara tidak tersedia.'
                }
                description={maintDescriptionDraft.trim() || undefined}
                eta={maintEtaDraft.trim() || undefined}
                contact={maintContactDraft.trim() || undefined}
                phone={maintPhoneDraft.trim() || undefined}
                infoUrl={maintInfoUrlDraft.trim() || undefined}
                logoUrl={maintLogoUrlDraft.trim() || undefined}
                illustration={maintIllustrationDraft || undefined}
                maintenanceTheme={maintThemeDraft || undefined}
                scheduleWindow={
                  maintScheduleStartDraft || maintScheduleEndDraft
                    ? `${maintScheduleStartDraft || 'Sekarang'} — ${maintScheduleEndDraft || 'Hingga selesai'}`
                    : undefined
                }
                hideRecoveryHint
              />
            </GlassCard>
          )}

          <GlassCard className="p-5 space-y-3 text-xs">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              Riwayat Aktivitas Mode Pemeliharaan ({Array.isArray(data.maintenanceHistory) ? data.maintenanceHistory.length : 0})
            </h2>
            {!Array.isArray(data.maintenanceHistory) || data.maintenanceHistory.length === 0 ? (
              <p className="text-slate-500">Belum ada riwayat perubahan Mode Pemeliharaan.</p>
            ) : (
              <div className="divide-y divide-slate-200/60 dark:divide-slate-800">
                {data.maintenanceHistory.map((mh: any) => (
                  <div key={mh.id} className="py-2 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="font-semibold text-slate-900 dark:text-white">
                        {mh.actor_name} ({mh.actor_role})
                      </p>
                      <p className="text-slate-600 dark:text-slate-300">{mh.context_note || mh.outcome}</p>
                    </div>
                    <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                      {formatTanggalIndonesia(mh.created_at, true)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </GlassCard>

          <GlassCard className="p-5 space-y-3 text-xs">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              Catatan Error Sistem Terakhir ({Array.isArray(data.systemErrors) ? data.systemErrors.length : 0})
            </h2>
            {!Array.isArray(data.systemErrors) || data.systemErrors.length === 0 ? (
              <p className="text-emerald-600 dark:text-emerald-400 font-medium">
                Tidak ada error internal HTTP 500 yang tercatat saat ini.
              </p>
            ) : (
              <div className="divide-y divide-slate-200/60 dark:divide-slate-800">
                {data.systemErrors.map((er: any) => (
                  <div key={er.id} className="py-2 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="font-mono font-semibold text-rose-600">{er.reference_code} · HTTP {er.http_status}</p>
                      <p className="text-slate-600 dark:text-slate-300">{er.route} — {er.error_message}</p>
                    </div>
                    <span className="text-[11px] text-slate-400 tabular-nums">{formatTanggalIndonesia(er.created_at, true)}</span>
                  </div>
                ))}
              </div>
            )}
          </GlassCard>
        </div>
      )}

      {tab === 'kesiapan' && (() => {
        const rd = readinessData;
        const filteredChecks = (rd?.checks || []).filter((c) => {
          const matchRisk = riskFilter === 'SEMUA' || c.riskLevel === riskFilter;
          const matchResult = resultFilter === 'SEMUA' || c.result === resultFilter;
          return matchRisk && matchResult;
        });
        const goTone: 'success' | 'warning' | 'danger' =
          rd?.goNoGo === 'SIAP' ? 'success' : rd?.goNoGo === 'TIDAK_SIAP' ? 'danger' : 'warning';
        const goTitle =
          rd?.goNoGo === 'SIAP'
            ? 'STATUS PELUNCURAN: SIAP DILUNCURKAN'
            : rd?.goNoGo === 'TIDAK_SIAP'
            ? 'STATUS PELUNCURAN: BELUM SIAP (ADA BLOCKER GAGAL)'
            : 'STATUS PELUNCURAN: SIAP BERSYARAT (PERLU KONFIGURASI EKSTERNAL / PRODUKSI)';

        return (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <ClipboardCheck className="w-4 h-4 text-[#0284C7]" /> Audit Kesiapan Peluncuran Nasional (Live Server Probe)
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Evaluasi objektif berdasarkan pemeriksaan langsung basis data, registry verifikasi, penyimpanan privat, backup, RBAC, runtime DEMO_MODE, dan dependensi eksternal.
                </p>
              </div>
              <button
                type="button"
                disabled={readinessLoading}
                onClick={loadReadiness}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#0284C7] hover:bg-[#0369A1] text-white text-xs font-semibold disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${readinessLoading ? 'animate-spin' : ''}`} />
                <span>{readinessLoading ? 'Memeriksa...' : 'Jalankan Ulang Audit Live'}</span>
              </button>
            </div>

            {!rd ? (
              <GlassCard className="p-6 text-xs text-slate-500">
                {readinessLoading ? 'Menjalankan pemeriksaan kesiapan peluncuran...' : 'Klik "Jalankan Ulang Audit Live" untuk memuat hasil audit.'}
              </GlassCard>
            ) : (
              <>
                <AlertBanner tone={goTone} title={goTitle}>
                  <p>
                    Versi portal <strong className="font-mono">v{rd.version}</strong> · Lingkungan{' '}
                    <strong className="font-mono uppercase">{rd.environment}</strong> ·{' '}
                    {rd.isDemoMode
                      ? 'DEMO_MODE sedang aktif (harus disetel DEMO_MODE=false saat peluncuran produksi).'
                      : 'DEMO_MODE nonaktif (mode produksi).'}{' '}
                    Diperiksa pada <span className="font-mono tabular-nums">{formatTanggalIndonesia(rd.checkedAt, true)}</span>.
                  </p>
                </AlertBanner>

                <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                  <GlassCard className="p-4">
                    <p className="text-slate-500">Pemeriksaan Lulus</p>
                    <p className="font-mono text-2xl font-bold text-emerald-600 dark:text-emerald-400 tabular-nums mt-1">
                      {rd.summary.passed} / {rd.summary.total}
                    </p>
                  </GlassCard>
                  <GlassCard className="p-4">
                    <p className="text-slate-500">Perlu Perbaikan</p>
                    <p className="font-mono text-2xl font-bold text-amber-600 dark:text-amber-400 tabular-nums mt-1">
                      {rd.summary.needsFix}
                    </p>
                  </GlassCard>
                  <GlassCard className="p-4">
                    <p className="text-slate-500">Gagal / Blocker Gagal</p>
                    <p className="font-mono text-2xl font-bold text-rose-600 dark:text-rose-400 tabular-nums mt-1">
                      {rd.summary.failed} ({rd.summary.blockersFailed} Blocker)
                    </p>
                  </GlassCard>
                  <GlassCard className="p-4">
                    <p className="text-slate-500">Konfigurasi Eksternal / Belum Diuji</p>
                    <p className="font-mono text-2xl font-bold text-[#0284C7] dark:text-sky-400 tabular-nums mt-1">
                      {rd.summary.externalDependent + rd.summary.untested}
                    </p>
                  </GlassCard>
                </div>

                <GlassCard className="p-5 space-y-4 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="inline-flex flex-wrap p-1 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 gap-1">
                      {(['SEMUA', 'BLOCKER', 'HIGH', 'MEDIUM', 'LOW'] as const).map((rk) => (
                        <button
                          key={rk}
                          type="button"
                          onClick={() => setRiskFilter(rk)}
                          className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-colors ${
                            riskFilter === rk
                              ? 'bg-[#0284C7] text-white'
                              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                          }`}
                        >
                          {rk === 'SEMUA' ? 'Semua Risiko' : rk}
                        </button>
                      ))}
                    </div>

                    <select
                      aria-label="Filter hasil uji kesiapan"
                      value={resultFilter}
                      onChange={(e) => setResultFilter(e.target.value as typeof resultFilter)}
                      className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs font-semibold"
                    >
                      <option value="SEMUA">Semua Hasil Uji ({rd.checks.length})</option>
                      <option value="Lulus">Lulus</option>
                      <option value="Perlu perbaikan">Perlu perbaikan</option>
                      <option value="Gagal">Gagal</option>
                      <option value="Belum diuji">Belum diuji</option>
                      <option value="Bergantung pada konfigurasi eksternal">Bergantung pada konfigurasi eksternal</option>
                    </select>
                  </div>

                  <div className="hidden lg:block overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                        <tr>
                          <th className="py-2 pr-3">Modul &amp; Fitur</th>
                          <th className="py-2 pr-3">Risiko</th>
                          <th className="py-2 pr-3">Hasil Uji</th>
                          <th className="py-2 pr-3">Temuan Fakta</th>
                          <th className="py-2 pr-3">Rekomendasi</th>
                          <th className="py-2">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800 align-top">
                        {filteredChecks.map((item) => {
                          const auditBadge = resolveAuditBadge(item.result, item.auditStatus);
                          return (
                            <tr key={item.id}>
                              <td className="py-3 pr-3 min-w-[190px]">
                                <p className="font-bold text-slate-900 dark:text-white">{item.moduleName}</p>
                                <p className="text-slate-500 mt-0.5">{item.featureName}</p>
                              </td>
                              <td className="py-3 pr-3 whitespace-nowrap">
                                <Badge
                                  tone={
                                    item.riskLevel === 'BLOCKER'
                                      ? 'rose'
                                      : item.riskLevel === 'HIGH'
                                      ? 'amber'
                                      : item.riskLevel === 'MEDIUM'
                                      ? 'sky'
                                      : 'neutral'
                                  }
                                >
                                  {item.riskLevel}
                                </Badge>
                              </td>
                              <td className="py-3 pr-3 whitespace-nowrap space-y-1">
                                <div>
                                  <Badge tone={auditBadge.tone}>{auditBadge.code}</Badge>
                                </div>
                                <StatusIndicator status={mapReadinessStatusKey(item.result)} customLabel={item.result} />
                              </td>
                              <td className="py-3 pr-3 text-slate-700 dark:text-slate-300 leading-relaxed max-w-xs">
                                {item.findings}
                              </td>
                              <td className="py-3 pr-3 text-slate-600 dark:text-slate-400 leading-relaxed max-w-xs">
                                {item.recommendation}
                              </td>
                              <td className="py-3 whitespace-nowrap font-semibold text-slate-800 dark:text-slate-200">
                                {item.fixStatus}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  <div className="lg:hidden divide-y divide-slate-200/70 dark:divide-slate-800">
                    {filteredChecks.map((item) => {
                      const auditBadge = resolveAuditBadge(item.result, item.auditStatus);
                      return (
                        <div key={item.id} className="py-3 space-y-2">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div>
                              <p className="font-bold text-slate-900 dark:text-white">{item.moduleName}</p>
                              <p className="text-slate-500">{item.featureName}</p>
                            </div>
                            <div className="flex flex-wrap items-center gap-2">
                              <Badge
                                tone={
                                  item.riskLevel === 'BLOCKER'
                                    ? 'rose'
                                    : item.riskLevel === 'HIGH'
                                    ? 'amber'
                                    : item.riskLevel === 'MEDIUM'
                                    ? 'sky'
                                    : 'neutral'
                                }
                              >
                                {item.riskLevel}
                              </Badge>
                              <Badge tone={auditBadge.tone}>{auditBadge.code}</Badge>
                              <StatusIndicator status={mapReadinessStatusKey(item.result)} customLabel={item.result} />
                            </div>
                          </div>
                          <p className="text-slate-700 dark:text-slate-300 leading-relaxed">{item.findings}</p>
                          <p className="text-[11px] text-slate-500">
                            <strong>Rekomendasi:</strong> {item.recommendation} ({item.fixStatus})
                          </p>
                        </div>
                      );
                    })}
                  </div>

                  {filteredChecks.length === 0 && (
                    <p className="py-4 text-center text-slate-500">Tidak ada item audit pada filter risiko/hasil ini.</p>
                  )}
                </GlassCard>
              </>
            )}
          </div>
        );
      })()}

      {tab === 'otomatisasi' && (
        <div className="space-y-4">
          <GlassCard className="p-5 space-y-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <Clock className="w-4 h-4 text-[#0284C7]" /> Penjadwal Terpusat Persisten (Zona Waktu WIB / Asia/Jakarta)
                </h2>
                <p className="text-slate-500 mt-0.5 tabular-nums">
                  Waktu Server WIB: <strong>{automationOverview?.nowWib || formatTanggalIndonesia(new Date().toISOString(), true)}</strong>
                  {automationOverview?.lastTickAt ? ` · Tick terakhir: ${formatTanggalIndonesia(automationOverview.lastTickAt, true)} (${automationOverview.lastTickSource || 'sistem'})` : ''}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={automationOverview?.cronConfigured ? 'emerald' : 'amber'}>
                  {automationOverview?.cronConfigured ? 'CRON_SECRET Aktif (/api/cron/tick)' : 'Mode Background Interval'}
                </Badge>
                <button
                  type="button"
                  disabled={automationBusy}
                  onClick={handleRunCentralTick}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white font-semibold disabled:opacity-50"
                >
                  <Play className="w-3.5 h-3.5" /> {automationBusy ? 'Menjalankan...' : 'Jalankan Tick Scheduler'}
                </button>
              </div>
            </div>

            {Array.isArray(automationOverview?.digestQueue) && automationOverview.digestQueue.length > 0 && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-2 border-t border-slate-200/70 dark:border-slate-800">
                {automationOverview.digestQueue.map((dq: any, idx: number) => (
                  <div key={idx} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-3">
                    <p className="text-[11px] text-slate-500">Digest {dq.digest_mode} · {dq.status}</p>
                    <p className="font-mono text-lg font-bold text-slate-900 dark:text-white tabular-nums">{dq.count}</p>
                  </div>
                ))}
              </div>
            )}
          </GlassCard>

          <GlassCard className="p-5 space-y-3 text-xs">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Daftar Domain Pekerjaan Otomatis ({(automationOverview?.jobs || data.automationJobs || []).length})
            </h3>
            <div className="divide-y divide-slate-200/60 dark:divide-slate-800">
              {(automationOverview?.jobs || data.automationJobs || []).map((j: any) => (
                <div key={j.id} className="py-3 flex flex-wrap items-center justify-between gap-4">
                  <div className="min-w-0">
                    <p className="font-bold text-sm text-slate-900 dark:text-white">{j.name}</p>
                    <p className="text-slate-500 tabular-nums">
                      Jadwal: {j.schedule_label} · Status terakhir: {j.last_message || 'Belum ada eksekusi'}
                      {j.last_run_at ? ` (${formatTanggalIndonesia(j.last_run_at, true)})` : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => toggleJob(j.id)}
                      className={`px-3 py-1.5 rounded-lg font-semibold ${j.enabled ? 'bg-emerald-600 text-white' : 'bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300'}`}
                    >
                      {j.enabled ? 'Aktif' : 'Nonaktif'}
                    </button>
                    <button
                      type="button"
                      disabled={automationBusy}
                      onClick={() => runJob(j.job_key || j.id)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold hover:border-[#0284C7]"
                    >
                      <Play className="w-3.5 h-3.5 text-[#0284C7]" /> Jalankan
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </GlassCard>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
            <GlassCard className="p-5 space-y-3">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">Antrean Tugas Terjadwal</h3>
              {(!automationOverview?.scheduledJobs || automationOverview.scheduledJobs.length === 0) ? (
                <p className="text-slate-500 py-3">Belum ada antrean job terjadwal spesifik.</p>
              ) : (
                <div className="divide-y divide-slate-200/60 dark:divide-slate-800 max-h-72 overflow-y-auto">
                  {automationOverview.scheduledJobs.map((sj: any) => (
                    <div key={sj.id} className="py-2.5 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-semibold truncate">{sj.job_key} · {sj.target_id || sj.id}</p>
                        <p className="text-[11px] text-slate-500 tabular-nums">
                          Status: {sj.status} · Eksekusi: {sj.next_run_at ? formatTanggalIndonesia(sj.next_run_at, true) : '-'}
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {['failed', 'pending'].includes(sj.status) && (
                          <>
                            <button type="button" onClick={() => handleRetryScheduledJob(sj.id)} className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 font-semibold">
                              Retry
                            </button>
                            <button type="button" onClick={() => handleCancelScheduledJob(sj.id)} className="px-2 py-1 rounded border border-rose-300 text-rose-600 font-semibold">
                              Batal
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </GlassCard>

            <GlassCard className="p-5 space-y-3">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">Riwayat Tick Scheduler Terbaru</h3>
              {(!automationOverview?.recentRuns || automationOverview.recentRuns.length === 0) ? (
                <p className="text-slate-500 py-3">Belum ada riwayat tick scheduler tercatat.</p>
              ) : (
                <div className="divide-y divide-slate-200/60 dark:divide-slate-800 max-h-72 overflow-y-auto">
                  {automationOverview.recentRuns.map((run: any) => (
                    <div key={run.id} className="py-2.5 flex items-center justify-between gap-2 tabular-nums">
                      <div>
                        <p className="font-semibold text-slate-900 dark:text-white">{run.trigger_source}</p>
                        <p className="text-[11px] text-slate-500">{formatTanggalIndonesia(run.started_at, true)}</p>
                      </div>
                      <Badge tone={Number(run.failed_count || 0) > 0 ? 'amber' : 'emerald'}>
                        {run.executed_count} ok / {run.failed_count} gagal
                      </Badge>
                    </div>
                  ))}
                </div>
              )}
            </GlassCard>
          </div>

          <GlassCard className="p-5 space-y-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Aturan Event Lintas Modul ({automationRules.length})
                </h3>
                <p className="text-slate-500">
                  Otomatisasi berbasis peristiwa nyata (onboarding personalia, verifikasi dokumen, disetujuinya proposal, publikasi konten).
                </p>
              </div>
              <button
                type="button"
                onClick={loadAutomationOverview}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 font-semibold"
              >
                <RefreshCw className="w-3.5 h-3.5" /> Segarkan Aturan
              </button>
            </div>
            {automationRules.length === 0 ? (
              <p className="text-slate-500 py-3">Belum ada aturan event terdaftar.</p>
            ) : (
              <div className="divide-y divide-slate-200/60 dark:divide-slate-800">
                {automationRules.map((rule) => (
                  <div key={rule.ruleKey} className="py-3 flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0 max-w-2xl space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-bold text-sm text-slate-900 dark:text-white">{rule.name}</span>
                        <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-sky-50 dark:bg-sky-950/50 text-[#0284C7]">
                          {rule.triggerEvent}
                        </span>
                        <Badge tone={rule.failedExecutions > 0 ? 'amber' : 'neutral'}>
                          {rule.totalExecutions} eksekusi{rule.failedExecutions > 0 ? ` · ${rule.failedExecutions} gagal` : ''}
                        </Badge>
                      </div>
                      <p className="text-slate-500">{rule.description}</p>
                      <p className="text-[11px] text-slate-400 tabular-nums">
                        Aksi: {rule.actionType} · Terakhir dipicu:{' '}
                        {rule.lastTriggeredAt ? formatTanggalIndonesia(rule.lastTriggeredAt, true) : 'Belum pernah'}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={automationBusy}
                        onClick={() => handleToggleAutomationRule(rule.ruleKey, rule.isEnabled)}
                        className={`px-3 py-1.5 rounded-lg font-semibold ${
                          rule.isEnabled
                            ? 'bg-emerald-600 text-white'
                            : 'bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        {rule.isEnabled ? 'Aktif' : 'Nonaktif'}
                      </button>
                      <button
                        type="button"
                        disabled={automationBusy}
                        onClick={() => handleTriggerAutomationRule(rule.ruleKey)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold hover:border-[#0284C7] disabled:opacity-50"
                      >
                        <Play className="w-3.5 h-3.5 text-[#0284C7]" /> Jalankan Uji
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </GlassCard>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
            <GlassCard className="p-5 space-y-3">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Log Eksekusi Aturan Otomatis ({automationExecutions.length})
              </h3>
              {automationExecutions.length === 0 ? (
                <p className="text-slate-500 py-3">Belum ada riwayat eksekusi aturan event.</p>
              ) : (
                <div className="divide-y divide-slate-200/60 dark:divide-slate-800 max-h-72 overflow-y-auto">
                  {automationExecutions.map((ex) => (
                    <div key={ex.id} className="py-2.5 space-y-0.5 tabular-nums">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-semibold text-[#0284C7]">{ex.ruleKey}</span>
                        <Badge tone={ex.status === 'berhasil' ? 'emerald' : 'rose'}>
                          {ex.status} (#{ex.attemptCount})
                        </Badge>
                      </div>
                      <p className="text-slate-700 dark:text-slate-300">{ex.summary || ex.errorMessage || ex.triggerEvent}</p>
                      <p className="text-[11px] text-slate-400">
                        {formatTanggalIndonesia(ex.createdAt, true)} · Target: {ex.targetId || '-'}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </GlassCard>

            <GlassCard className="p-5 space-y-3">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Diagnostik Kesiapan Hosting &amp; Lingkungan Nyata
              </h3>
              {!hostingReadiness ? (
                <p className="text-slate-500 py-3">Memuat informasi lingkungan server...</p>
              ) : (
                <div className="space-y-2.5">
                  <div className="grid grid-cols-2 gap-2">
                    <div className="p-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50">
                      <p className="text-[11px] text-slate-500">Mode Node</p>
                      <p className="font-mono font-bold text-slate-900 dark:text-white">{hostingReadiness.mode}</p>
                    </div>
                    <div className="p-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50">
                      <p className="text-[11px] text-slate-500">Zona Waktu Proses</p>
                      <p className="font-mono font-bold text-slate-900 dark:text-white">{hostingReadiness.timezone}</p>
                    </div>
                  </div>
                  <div className="divide-y divide-slate-200/60 dark:divide-slate-800">
                    <div className="py-2 flex items-center justify-between">
                      <span>Phusion Passenger (cPanel)</span>
                      <Badge tone={hostingReadiness.passengerDetected ? 'emerald' : 'neutral'}>
                        {hostingReadiness.passengerDetected ? 'Terdeteksi' : 'Standalone Node'}
                      </Badge>
                    </div>
                    <div className="py-2 flex items-center justify-between">
                      <span>Secret Cron Eksternal (CRON_SECRET)</span>
                      <Badge tone={hostingReadiness.cronSecretConfigured ? 'emerald' : 'amber'}>
                        {hostingReadiness.cronSecretConfigured ? 'Terkonfigurasi' : 'Belum Diatur (Fallback Interval)'}
                      </Badge>
                    </div>
                    <div className="py-2 flex items-center justify-between">
                      <span>Relay SMTP Eksternal</span>
                      <Badge tone={hostingReadiness.smtpConfigured ? 'emerald' : 'amber'}>
                        {hostingReadiness.smtpConfigured
                          ? 'SMTP Aktif'
                          : 'Outbox Internal (SMTP Belum Diatur)'}
                      </Badge>
                    </div>
                    <div className="py-2 flex items-center justify-between">
                      <span>Utilitas Ekstraksi PDF (pdftotext / gs)</span>
                      <span className="font-mono text-[11px] text-slate-600 dark:text-slate-300">
                        pdftotext: {hostingReadiness.binaries?.pdftotext ? 'ada' : 'tidak ada'} · gs:{' '}
                        {hostingReadiness.binaries?.ghostscript ? 'ada' : 'tidak ada'}
                      </span>
                    </div>
                  </div>
                </div>
              )}
            </GlassCard>
          </div>
        </div>
      )}

      {tab === 'sampah' && (() => {
        const filteredTrash = trashData.items.filter((it) => {
          if (trashCategoryFilter && it.entityType !== trashCategoryFilter) return false;
          if (trashQuery.trim()) {
            const q = trashQuery.trim().toLowerCase();
            if (
              !it.title.toLowerCase().includes(q) &&
              !it.reference.toLowerCase().includes(q) &&
              !it.softDeletedBy.toLowerCase().includes(q)
            ) {
              return false;
            }
          }
          if (trashDateFrom && it.softDeletedAt.slice(0, 10) < trashDateFrom) return false;
          if (trashDateTo && it.softDeletedAt.slice(0, 10) > trashDateTo) return false;
          return true;
        });
        return (
          <div className="space-y-5 text-xs">
            <GlassCard className="p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                    <Trash2 className="w-4 h-4 text-[#0284C7]" /> Pusat Sampah (Soft Delete &amp; Pemulihan Data)
                  </h2>
                  <p className="text-slate-500 mt-0.5">
                    Data terhapus sementara masih terlindungi dan dapat dipulihkan. Hapus permanen hanya diizinkan bagi Super Admin dengan pencadangan otomatis WAL &amp; audit log tetap utuh.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => loadTrashData()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 font-semibold"
                >
                  <RefreshCw className="w-3.5 h-3.5" /> Muat Ulang Sampah
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
                <input
                  value={trashQuery}
                  onChange={(e) => setTrashQuery(e.target.value)}
                  placeholder="Cari judul, nomor referensi, atau aktor..."
                  className="lg:col-span-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                />
                <select
                  value={trashCategoryFilter}
                  onChange={(e) => {
                    const val = e.target.value;
                    setTrashCategoryFilter(val);
                    loadTrashData({ entityType: val });
                  }}
                  aria-label="Filter kategori sampah"
                  className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                >
                  <option value="">Semua Kategori ({trashData.items.length})</option>
                  {trashData.categories.map((c) => (
                    <option key={c.key} value={c.key}>{c.label}</option>
                  ))}
                </select>
                <input
                  type="date"
                  aria-label="Tanggal hapus dari"
                  value={trashDateFrom}
                  onChange={(e) => {
                    const val = e.target.value;
                    setTrashDateFrom(val);
                    loadTrashData({ dateFrom: val });
                  }}
                  className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                />
                <div className="flex items-center gap-2">
                  <input
                    type="date"
                    aria-label="Tanggal hapus sampai"
                    value={trashDateTo}
                    onChange={(e) => {
                      const val = e.target.value;
                      setTrashDateTo(val);
                      loadTrashData({ dateTo: val });
                    }}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                  />
                  {(trashDateFrom || trashDateTo || trashCategoryFilter || trashQuery) && (
                    <button
                      type="button"
                      onClick={() => {
                        setTrashQuery('');
                        setTrashCategoryFilter('');
                        setTrashDateFrom('');
                        setTrashDateTo('');
                        loadTrashData({ entityType: '', q: '', dateFrom: '', dateTo: '' });
                      }}
                      className="px-2.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 font-semibold shrink-0"
                    >
                      Reset
                    </button>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {[
                  { key: '', label: 'Semua Kategori' },
                  { key: 'galeri', label: 'Galeri Terkurasi' },
                  { key: 'media', label: 'Pustaka Media' },
                  { key: 'berita', label: 'Berita & Artikel' },
                  { key: 'pengumuman', label: 'Pengumuman' },
                  { key: 'dokumen', label: 'Dokumen & SK' },
                ].map((chip) => (
                  <button
                    key={chip.key || 'all'}
                    type="button"
                    onClick={() => {
                      setTrashCategoryFilter(chip.key);
                      void loadTrashData({ entityType: chip.key });
                    }}
                    className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold transition-colors ${
                      trashCategoryFilter === chip.key
                        ? 'border-[#0284C7] bg-sky-50 dark:bg-sky-950/40 text-[#0284C7]'
                        : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {chip.label}
                  </button>
                ))}
              </div>

              {trashLoading ? (
                <LoadingSkeleton rows={4} />
              ) : filteredTrash.length === 0 ? (
                <EmptyState
                  title="Tempat sampah kosong"
                  description="Tidak ada data terhapus sementara yang sesuai filter saat ini."
                />
              ) : (
                <div className="divide-y divide-slate-200/70 dark:divide-slate-800">
                  {filteredTrash.map((it) => (
                    <div key={`${it.entityType}-${it.id}`} className="py-3 flex flex-wrap items-center justify-between gap-3">
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge tone="neutral">{it.entityLabel}</Badge>
                          <span className="font-mono text-[#0284C7]">{it.reference}</span>
                          <Badge tone="amber">{it.status}</Badge>
                        </div>
                        <p className="font-bold text-slate-900 dark:text-white truncate">{it.title}</p>
                        <p className="text-[11px] text-slate-500">
                          Dihapus oleh {it.softDeletedBy} pada {formatTanggalIndonesia(it.softDeletedAt, true)}
                          {it.softDeletedReason ? ` · Alasan: ${it.softDeletedReason}` : ''}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <button
                          type="button"
                          disabled={trashPreviewBusy}
                          onClick={() => handlePreviewTrashItem(it.entityType, it.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold hover:border-[#0284C7]"
                        >
                          <Eye className="w-3.5 h-3.5 text-[#0284C7]" /> Pratinjau
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRestoreTrashItem(it.entityType, it.id)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold"
                        >
                          <RotateCcw className="w-3.5 h-3.5" /> Pulihkan
                        </button>
                        {user?.role === 'super_admin' && (
                          <button
                            type="button"
                            onClick={() => setPurgeTarget({ entityType: it.entityType, id: it.id, title: it.title })}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-rose-300 dark:border-rose-800 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 font-semibold"
                          >
                            <Trash2 className="w-3.5 h-3.5" /> Hapus Permanen
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </GlassCard>

            {/* Aksi Massal Terfilter dengan Pratinjau Wajib */}
            <GlassCard className="p-5 space-y-4">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <Filter className="w-4 h-4 text-amber-500" /> Aksi Massal Terfilter (Pratinjau Dampak Wajib)
                </h3>
                <p className="text-slate-500 mt-0.5">
                  Terapkan pindah ke sampah, arsip massal, pemulihan massal, atau pembersihan permanen (khusus Super Admin) secara terkontrol.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
                <select
                  value={bulkMode}
                  onChange={(e) => {
                    setBulkMode(e.target.value as any);
                    setBulkPreview(null);
                  }}
                  aria-label="Mode aksi massal"
                  className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-semibold"
                >
                  <option value="soft_delete">Pindah ke Sampah (Soft Delete)</option>
                  <option value="archive">Arsipkan Massal</option>
                  <option value="restore">Pulihkan Massal dari Sampah</option>
                  {user?.role === 'super_admin' && (
                    <option value="permanent_purge">Hapus Permanen Massal (Super Admin)</option>
                  )}
                </select>
                <input
                  value={bulkFilter.status}
                  onChange={(e) => setBulkFilter((p) => ({ ...p, status: e.target.value }))}
                  placeholder="Filter status (mis. draf)"
                  className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                />
                <select
                  value={bulkFilter.provinceCode}
                  onChange={(e) => setBulkFilter((p) => ({ ...p, provinceCode: e.target.value }))}
                  aria-label="Filter provinsi"
                  className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                >
                  <option value="">Semua Provinsi</option>
                  {INDONESIA_PROVINCES.map((p) => (
                    <option key={p.code} value={p.code}>{p.name}</option>
                  ))}
                </select>
                <input
                  type="number"
                  min={1}
                  value={bulkFilter.olderThanDays}
                  onChange={(e) => setBulkFilter((p) => ({ ...p, olderThanDays: e.target.value }))}
                  placeholder="Lebih tua dari (hari)"
                  className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                />
                <input
                  value={bulkFilter.q}
                  onChange={(e) => setBulkFilter((p) => ({ ...p, q: e.target.value }))}
                  placeholder="Kata kunci judul/ref..."
                  className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                />
              </div>

              <div className="flex flex-wrap gap-2">
                {trashData.categories.map((cat) => {
                  const checked = bulkEntities.includes(cat.key);
                  return (
                    <label
                      key={cat.key}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border cursor-pointer font-medium ${
                        checked
                          ? 'border-[#0284C7] bg-sky-50 dark:bg-sky-950/40 text-[#0284C7]'
                          : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) =>
                          setBulkEntities((prev) =>
                            e.target.checked ? [...prev, cat.key] : prev.filter((k) => k !== cat.key)
                          )
                        }
                      />
                      <span>{cat.label}</span>
                    </label>
                  );
                })}
              </div>

              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={bulkBusy || bulkEntities.length === 0}
                  onClick={handleBulkPreview}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white font-semibold disabled:opacity-50"
                >
                  <Eye className="w-3.5 h-3.5" /> {bulkBusy ? 'Memindai...' : 'Pratinjau Dampak Massal'}
                </button>
              </div>

              {bulkPreview && (
                <form onSubmit={handleBulkExecute} className="rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50/60 dark:bg-amber-950/30 p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <p className="font-bold text-sm text-amber-900 dark:text-amber-200 flex items-center gap-2">
                      <AlertTriangle className="w-4 h-4 text-amber-600" />
                      Pratinjau Dampak: {bulkPreview.totalCount} data terdampak ({bulkPreview.mode})
                    </p>
                  </div>

                  {bulkPreview.totalCount === 0 ? (
                    <p className="text-slate-600 dark:text-slate-300">Tidak ada data yang cocok dengan filter aksi massal saat ini.</p>
                  ) : (
                    <>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        {bulkPreview.breakdown.map((b) => (
                          <div key={b.entityType} className="rounded-lg bg-white/80 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 p-3 space-y-1.5">
                            <div className="flex items-center justify-between">
                              <span className="font-bold">{b.label}</span>
                              <Badge tone="amber">{b.count} item</Badge>
                            </div>
                            {b.relationWarning && (
                              <p className="text-[11px] text-amber-700 dark:text-amber-300">{b.relationWarning}</p>
                            )}
                            <ul className="text-[11px] text-slate-600 dark:text-slate-300 space-y-0.5">
                              {b.samples.map((s) => (
                                <li key={s.id} className="truncate">• {s.reference} — {s.title} ({s.status})</li>
                              ))}
                            </ul>
                          </div>
                        ))}
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <input
                          required
                          minLength={6}
                          value={bulkReason}
                          onChange={(e) => setBulkReason(e.target.value)}
                          placeholder="Alasan aksi massal (minimal 6 karakter) *"
                          className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                        />
                        {bulkMode === 'permanent_purge' && (
                          <input
                            required
                            value={bulkPhrase}
                            onChange={(e) => setBulkPhrase(e.target.value)}
                            placeholder='Ketik persis "HAPUS PERMANEN" *'
                            className="rounded-xl border border-rose-300 dark:border-rose-800 bg-white dark:bg-slate-950 px-3 py-2 font-mono"
                          />
                        )}
                      </div>

                      <label className="flex items-center gap-2 font-semibold text-amber-950 dark:text-amber-100 cursor-pointer">
                        <input type="checkbox" checked={bulkConfirmed} onChange={(e) => setBulkConfirmed(e.target.checked)} />
                        <span>Saya telah memeriksa pratinjau dampak dan menyetujui eksekusi aksi massal ini.</span>
                      </label>

                      <div className="flex justify-end gap-2">
                        <button type="button" onClick={() => setBulkPreview(null)} className="px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 font-semibold">
                          Batalkan Pratinjau
                        </button>
                        <button
                          type="submit"
                          disabled={bulkBusy || !bulkConfirmed}
                          className={`px-4 py-2 rounded-xl text-white font-semibold disabled:opacity-50 ${
                            bulkMode === 'permanent_purge' ? 'bg-rose-600 hover:bg-rose-700' : 'bg-[#0284C7] hover:bg-[#0369A1]'
                          }`}
                        >
                          {bulkBusy ? 'Memproses...' : 'Eksekusi Aksi Massal'}
                        </button>
                      </div>
                    </>
                  )}
                </form>
              )}
            </GlassCard>

            <Modal
              open={Boolean(trashPreviewItem)}
              onClose={() => setTrashPreviewItem(null)}
              title="Pratinjau Dampak & Relasi Data Sampah"
            >
              {trashPreviewItem && (
                <div className="space-y-3 text-xs">
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 p-3 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge tone="neutral">{trashPreviewItem.entityLabel}</Badge>
                      <span className="font-mono text-[#0284C7]">{trashPreviewItem.reference}</span>
                      <Badge tone="amber">{trashPreviewItem.status}</Badge>
                    </div>
                    <p className="font-bold text-sm text-slate-900 dark:text-white">{trashPreviewItem.title}</p>
                    <p className="text-[11px] text-slate-500">
                      Dihapus oleh {trashPreviewItem.softDeletedBy}
                      {trashPreviewItem.softDeletedAt ? ` pada ${formatTanggalIndonesia(trashPreviewItem.softDeletedAt, true)}` : ''}
                      {trashPreviewItem.softDeletedReason ? ` · Alasan: ${trashPreviewItem.softDeletedReason}` : ''}
                    </p>
                  </div>

                  {trashPreviewItem.relationWarning && (
                    <div className="rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30 p-3 text-amber-900 dark:text-amber-200">
                      <p className="font-bold mb-0.5">Peringatan Relasi Data</p>
                      <p>{trashPreviewItem.relationWarning}</p>
                    </div>
                  )}

                  {Object.keys(trashPreviewItem.relatedCounts || {}).length > 0 && (
                    <div className="grid grid-cols-2 gap-2">
                      {Object.entries(trashPreviewItem.relatedCounts).map(([k, v]) => (
                        <div key={k} className="rounded-xl border border-slate-200 dark:border-slate-800 p-2.5">
                          <p className="text-[11px] text-slate-500">
                            {k === 'kirimanResponden' ? 'Kiriman Responden Terkait' : k === 'pesanObrolan' ? 'Pesan Obrolan Terkait' : k}
                          </p>
                          <p className="font-mono text-base font-bold text-slate-900 dark:text-white tabular-nums">{v}</p>
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/60 dark:bg-emerald-950/20 p-2.5 text-emerald-800 dark:text-emerald-200">
                    Jejak Audit Log &amp; Riwayat Persetujuan: {trashPreviewItem.auditLogsPreserved ? 'Tetap Dipertahankan Permanen' : 'Terkelola'}
                  </div>

                  <div className="flex justify-end gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => setTrashPreviewItem(null)}
                      className="px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 font-semibold"
                    >
                      Tutup
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRestoreTrashItem(trashPreviewItem.entityType, trashPreviewItem.id)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold"
                    >
                      <RotateCcw className="w-3.5 h-3.5" /> Pulihkan Sekarang
                    </button>
                    {user?.role === 'super_admin' && (
                      <button
                        type="button"
                        onClick={() => {
                          const t = trashPreviewItem;
                          setTrashPreviewItem(null);
                          setPurgeTarget({ entityType: t.entityType, id: t.id, title: t.title });
                        }}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border border-rose-300 dark:border-rose-800 text-rose-600 dark:text-rose-400 font-semibold"
                      >
                        <Trash2 className="w-3.5 h-3.5" /> Hapus Permanen
                      </button>
                    )}
                  </div>
                </div>
              )}
            </Modal>

            <Modal
              open={Boolean(purgeTarget)}
              onClose={() => {
                setPurgeTarget(null);
                setPurgePhrase('');
                setPurgeReason('');
              }}
              title="Konfirmasi Hapus Permanen (Super Admin)"
            >
              {purgeTarget && (
                <form onSubmit={handlePurgeTrashItem} className="space-y-3 text-xs">
                  <div className="rounded-xl border border-rose-300 bg-rose-50 dark:bg-rose-950/40 p-3 text-rose-800 dark:text-rose-200 space-y-1">
                    <p className="font-bold">Anda akan menghapus permanen: {purgeTarget.title}</p>
                    <p>Sistem akan otomatis membuat arsip backup WAL SQLite sebelum penghapusan dan tetap mempertahankan catatan Audit Log serta Riwayat Persetujuan.</p>
                  </div>
                  <input
                    required
                    minLength={6}
                    value={purgeReason}
                    onChange={(e) => setPurgeReason(e.target.value)}
                    placeholder="Alasan penghapusan permanen (min. 6 karakter) *"
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                  />
                  <input
                    required
                    value={purgePhrase}
                    onChange={(e) => setPurgePhrase(e.target.value)}
                    placeholder='Ketik persis: HAPUS PERMANEN'
                    className="w-full rounded-xl border border-rose-300 dark:border-rose-800 bg-white dark:bg-slate-950 px-3 py-2 font-mono"
                  />
                  <div className="flex justify-end gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => setPurgeTarget(null)}
                      className="px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 font-semibold"
                    >
                      Batal
                    </button>
                    <button
                      type="submit"
                      disabled={purgeBusy || purgePhrase !== 'HAPUS PERMANEN' || purgeReason.trim().length < 6}
                      className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-semibold disabled:opacity-50"
                    >
                      {purgeBusy ? 'Mencadangkan & Menghapus...' : 'Hapus Permanen Sekarang'}
                    </button>
                  </div>
                </form>
              )}
            </Modal>

            {/* Storage Orphan Scanner & Safe Cleaner (v5.0.0) */}
            <GlassCard className="p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                    <HardDrive className="w-4 h-4 text-[#0284C7]" /> Pemindai Berkas Yatim (Storage Orphans)
                  </h3>
                  <p className="text-slate-500 mt-0.5">
                    Mendeteksi berkas fisik di direktori penyimpanan privat yang tidak lagi tercatat pada basis data aktif maupun lampiran multi-tenant.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void loadStorageOrphans()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 font-semibold"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${orphansLoading ? 'animate-spin' : ''}`} /> Pindai Ulang
                </button>
              </div>

              {orphansLoading ? (
                <LoadingSkeleton rows={3} />
              ) : !orphansData || orphansData.totalCount === 0 ? (
                <p className="text-emerald-600 dark:text-emerald-400 font-semibold">
                  Penyimpanan bersih: tidak ada berkas yatim ditemukan di direktori privat.
                </p>
              ) : (
                <div className="space-y-3">
                  <div className="rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30 p-3 flex flex-wrap items-center justify-between gap-2 text-amber-900 dark:text-amber-200">
                    <span className="font-bold tabular-nums">
                      Ditemukan {orphansData.totalCount} berkas yatim ({(orphansData.totalBytes / 1024).toFixed(1)} KB)
                    </span>
                  </div>
                  <div className="max-h-48 overflow-y-auto divide-y divide-slate-200 dark:divide-slate-800 rounded-xl border border-slate-200 dark:border-slate-800 px-3">
                    {orphansData.orphans.map((o) => (
                      <div key={o.fileName} className="py-2 flex items-center justify-between gap-2 text-[11px]">
                        <span className="font-mono truncate">{o.fileName}</span>
                        <span className="font-mono text-slate-500 tabular-nums shrink-0">{(o.sizeBytes / 1024).toFixed(1)} KB</span>
                      </div>
                    ))}
                  </div>
                  {user?.role === 'super_admin' && (
                    <div className="space-y-2.5 pt-1">
                      <label className="flex items-center gap-2 font-semibold cursor-pointer">
                        <input type="checkbox" checked={orphansConfirm} onChange={(e) => setOrphansConfirm(e.target.checked)} />
                        <span>Saya mengonfirmasi penghapusan permanen {orphansData.totalCount} berkas yatim ini.</span>
                      </label>
                      <div className="flex justify-end">
                        <button
                          type="button"
                          disabled={orphansBusy || !orphansConfirm}
                          onClick={() => void handleCleanupStorageOrphans()}
                          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-semibold disabled:opacity-50"
                        >
                          <Trash2 className="w-3.5 h-3.5" /> {orphansBusy ? 'Membersihkan...' : 'Bersihkan Berkas Yatim'}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </GlassCard>
          </div>
        );
      })()}

      {tab === 'audit' && (() => {
        const displayLogs: Array<{
          id: string;
          actorUserId: string;
          actorName: string;
          actorRole: string;
          action: string;
          targetType: string;
          targetId: string;
          outcome: string;
          contextNote: string;
          beforeJson: unknown;
          afterJson: unknown;
          reason: string;
          provinceCode: string | null;
          riskLevel: 'low' | 'medium' | 'high';
          createdAt: string;
        }> =
          auditLogs.length > 0
            ? auditLogs
            : (data.auditLogs || []).map((a: any) => ({
                id: String(a.id),
                actorUserId: String(a.actor_user_id || ''),
                actorName: String(a.actor_name || ''),
                actorRole: String(a.actor_role || ''),
                action: String(a.action || ''),
                targetType: String(a.target_type || ''),
                targetId: String(a.target_id || ''),
                outcome: String(a.outcome || 'berhasil'),
                contextNote: String(a.context_note || ''),
                beforeJson: null,
                afterJson: null,
                reason: String(a.reason || ''),
                provinceCode: a.province_code ? String(a.province_code) : null,
                riskLevel: (['low', 'medium', 'high'].includes(String(a.risk_level)) ? String(a.risk_level) : 'low') as
                  | 'low'
                  | 'medium'
                  | 'high',
                createdAt: String(a.created_at || ''),
              }));
        return (
          <GlassCard className="p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                  Audit Log Keamanan &amp; Jejak Perubahan ({auditTotal || displayLogs.length})
                </h2>
                <p className="text-xs text-slate-500">
                  Menampilkan pencatatan tindakan sensitif lengkap dengan tingkat risiko, alasan, dan pembanding perubahan sebelum/sesudah.
                </p>
              </div>
              {['super_admin', 'wakil_super_admin', 'penanggung_jawab', 'sekretariat_nasional'].includes(user?.role || '') && (
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <a
                    href={apiUrl('/api/audit-logs/export?format=csv')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold hover:border-[#0284C7]"
                  >
                    <Download className="w-3.5 h-3.5 text-[#0284C7]" /> Ekspor CSV
                  </a>
                  <a
                    href={apiUrl('/api/audit-logs/export?format=json')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold hover:border-[#0284C7]"
                  >
                    <Download className="w-3.5 h-3.5 text-[#0284C7]" /> Ekspor JSON
                  </a>
                </div>
              )}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                loadAuditLogs();
              }}
              className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 text-xs"
            >
              <div className="relative lg:col-span-2">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  value={auditFilters.q}
                  onChange={(e) => setAuditFilters((prev) => ({ ...prev, q: e.target.value }))}
                  placeholder="Cari aktor, aksi, target ID, atau keterangan..."
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 pl-8 pr-3 py-2"
                />
              </div>
              <select
                value={auditFilters.riskLevel}
                onChange={(e) => {
                  const next = { ...auditFilters, riskLevel: e.target.value as '' | 'low' | 'medium' | 'high' };
                  setAuditFilters(next);
                  loadAuditLogs(next);
                }}
                aria-label="Filter risiko audit"
                className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
              >
                <option value="">Semua Tingkat Risiko</option>
                <option value="high">Risiko Tinggi (High)</option>
                <option value="medium">Risiko Sedang (Medium)</option>
                <option value="low">Risiko Rendah (Low)</option>
              </select>
              <input
                value={auditFilters.targetType}
                onChange={(e) => setAuditFilters((prev) => ({ ...prev, targetType: e.target.value }))}
                placeholder="Tipe target (mis. user)"
                className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
              />
              <button
                type="submit"
                disabled={auditLoading}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-[#0284C7] text-white font-semibold disabled:opacity-50"
              >
                <Filter className="w-3.5 h-3.5" /> {auditLoading ? 'Memuat...' : 'Filter Log'}
              </button>
            </form>

            {auditLoading ? (
              <LoadingSkeleton rows={4} />
            ) : displayLogs.length === 0 ? (
              <EmptyState title="Belum ada entri audit" description="Tidak ada catatan log audit yang sesuai filter pencarian." />
            ) : (
              <>
                <div className="hidden md:block overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                      <tr>
                        <th className="py-2 pr-3">Waktu</th>
                        <th className="py-2 pr-3">Aktor</th>
                        <th className="py-2 pr-3">Aksi &amp; Risiko</th>
                        <th className="py-2 pr-3">Objek</th>
                        <th className="py-2 pr-3">Keterangan / Alasan</th>
                        <th className="py-2 text-right">Diff</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200/60 dark:divide-slate-800 tabular-nums align-top">
                      {displayLogs.map((a) => {
                        const hasDiff = Boolean(a.beforeJson || a.afterJson);
                        const isExpanded = expandedAuditId === a.id;
                        return (
                          <React.Fragment key={a.id}>
                            <tr>
                              <td className="py-2.5 pr-3 font-mono whitespace-nowrap">{formatTanggalIndonesia(a.createdAt, true)}</td>
                              <td className="py-2.5 pr-3">
                                <p className="font-semibold text-slate-900 dark:text-white">{a.actorName}</p>
                                <p className="text-[11px] text-slate-500">{a.actorRole}{a.provinceCode ? ` · Prov ${a.provinceCode}` : ''}</p>
                              </td>
                              <td className="py-2.5 pr-3 space-y-1">
                                <p className="font-mono font-semibold text-[#0284C7]">{a.action}</p>
                                <div className="flex items-center gap-1.5">
                                  <Badge tone={a.riskLevel === 'high' ? 'rose' : a.riskLevel === 'medium' ? 'amber' : 'neutral'}>
                                    {a.riskLevel.toUpperCase()}
                                  </Badge>
                                  <Badge tone={a.outcome === 'berhasil' ? 'emerald' : 'amber'}>{a.outcome}</Badge>
                                </div>
                              </td>
                              <td className="py-2.5 pr-3 font-mono text-[11px]">{a.targetType}:{a.targetId}</td>
                              <td className="py-2.5 pr-3 text-slate-600 dark:text-slate-300 max-w-xs">
                                {a.contextNote && <p>{a.contextNote}</p>}
                                {a.reason && <p className="text-[11px] text-slate-500 mt-0.5">Alasan: {a.reason}</p>}
                              </td>
                              <td className="py-2.5 text-right whitespace-nowrap">
                                {hasDiff ? (
                                  <button
                                    type="button"
                                    onClick={() => setExpandedAuditId(isExpanded ? null : a.id)}
                                    className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold hover:border-[#0284C7]"
                                  >
                                    {isExpanded ? 'Tutup Diff' : 'Lihat Diff'}
                                  </button>
                                ) : (
                                  <span className="text-slate-400">—</span>
                                )}
                              </td>
                            </tr>
                            {isExpanded && hasDiff && (
                              <tr>
                                <td colSpan={6} className="pb-3 pt-1">
                                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 p-3 font-mono text-[11px]">
                                    <div>
                                      <p className="font-bold text-rose-700 dark:text-rose-300 mb-1">Sebelum (Before)</p>
                                      <pre className="whitespace-pre-wrap break-all text-slate-700 dark:text-slate-300">
                                        {a.beforeJson ? JSON.stringify(a.beforeJson, null, 2) : '—'}
                                      </pre>
                                    </div>
                                    <div>
                                      <p className="font-bold text-emerald-700 dark:text-emerald-300 mb-1">Sesudah (After)</p>
                                      <pre className="whitespace-pre-wrap break-all text-slate-700 dark:text-slate-300">
                                        {a.afterJson ? JSON.stringify(a.afterJson, null, 2) : '—'}
                                      </pre>
                                    </div>
                                  </div>
                                </td>
                              </tr>
                            )}
                          </React.Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                <div className="md:hidden divide-y divide-slate-200/70 dark:divide-slate-800 text-xs tabular-nums">
                  {displayLogs.map((a) => (
                    <div key={a.id} className="py-3 space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <p className="font-mono font-semibold text-[#0284C7]">{a.action}</p>
                        <Badge tone={a.riskLevel === 'high' ? 'rose' : a.riskLevel === 'medium' ? 'amber' : 'neutral'}>
                          {a.riskLevel}
                        </Badge>
                      </div>
                      <p className="font-semibold text-slate-900 dark:text-white">{a.actorName} ({a.actorRole})</p>
                      <p className="text-[11px] text-slate-500">{formatTanggalIndonesia(a.createdAt, true)} · {a.targetType}:{a.targetId}</p>
                      {(a.contextNote || a.reason) && <p className="text-slate-600 dark:text-slate-400">{a.contextNote || a.reason}</p>}
                    </div>
                  ))}
                </div>
              </>
            )}
          </GlassCard>
        );
      })()}

      {tab === 'timeline' && (
        <GlassCard className="p-5 divide-y divide-slate-200/60 dark:divide-slate-800 text-xs">
          {data.timeline.map((t: any) => (
            <div key={t.id} className="py-3">
              <p className="font-bold text-slate-900 dark:text-white">{t.title}</p>
              <p className="text-slate-600 dark:text-slate-300 mt-0.5">{t.description}</p>
              <p className="text-[11px] text-slate-400 mt-1 tabular-nums">
                {t.category} · {t.actor_name} · {formatTanggalIndonesia(t.created_at, true)}
              </p>
            </div>
          ))}
        </GlassCard>
      )}

      <ConfirmDialog
        open={maintConfirmOpen}
        title="Aktifkan Mode Pemeliharaan (HTTP 503)?"
        message="Pengguna non-Super Admin dan formulir masuk standar (/login) akan dialihkan ke halaman pemeliharaan resmi HTTP 503. Pastikan Anda mempertahankan sesi Super Admin aktif sebelum mengaktifkan lockdown."
        danger
        confirmLabel="Ya, Aktifkan Mode 503"
        onConfirm={() => handleToggleMaintenance(true, false, true)}
        onCancel={() => setMaintConfirmOpen(false)}
      />
    </div>
  );
}

const MODULE_LABELS: Record<ModuleCode, string> = {
  dashboard: 'Dashboard',
  command_center: 'Executive View',
  organisasi: 'Struktur & Delegasi',
  personalia: 'Personalia Duta',
  wilayah: 'Wilayah (38 Prov)',
  angkatan: 'Angkatan',
  proposal: 'Proposal',
  persetujuan: 'Pusat Persetujuan',
  lkl: 'LKL Kegiatan',
  laporan_koordinator: 'Lap. Koordinator',
  tugas: 'Tugas',
  dokumen: 'Dokumen & SOP',
  pengumuman: 'Pengumuman',
  kalender: 'Kalender',
  perlindungan: 'Safeguarding',
  evaluasi: 'Evaluasi Kinerja',
  email: 'Pusat Email',
  program: 'Program Unggulan',
  persuratan: 'Persuratan & Disposisi',
  arsip: 'Arsip & Ekspor',
  sistem: 'Pusat Kendali Sistem',
  pengaturan: 'Pengaturan',
};

export function SettingsPage({
  initialTab = 'profil',
  createUser = false,
}: {
  initialTab?: 'profil' | 'keamanan' | 'sesi' | 'tampilan' | 'notifikasi' | 'pengguna' | 'rbac' | 'sistem' | 'cms' | 'integrasi' | 'preferensi' | 'hak_akses' | 'organisasi';
  createUser?: boolean;
}) {
  const mapTab = (t: typeof initialTab): 'profil' | 'keamanan' | 'sesi' | 'tampilan' | 'notifikasi' | 'pengguna' | 'rbac' | 'sistem' | 'cms' | 'integrasi' => {
    if (t === 'preferensi') return 'tampilan';
    if (t === 'hak_akses') return 'rbac';
    if (t === 'organisasi') return 'sistem';
    return t;
  };
  const {
    user,
    can,
    theme,
    themePreference,
    setThemePreference,
    densityMode,
    setDensityMode,
    notify,
    logout,
    refreshUser,
    navigate,
    preferences,
    updatePreferences,
    toggleFavoritePath,
    setTourOpen,
  } = useAuth();
  const [tab, setTab] = useState<'profil' | 'keamanan' | 'sesi' | 'tampilan' | 'notifikasi' | 'pengguna' | 'rbac' | 'sistem' | 'cms' | 'integrasi'>(
    mapTab(initialTab)
  );
  const canManageCms =
    ['super_admin', 'wakil_super_admin', 'sekretariat_nasional'].includes(user?.role || '') ||
    (user?.role === 'pengurus_nasional' && (user?.bidang || '').toLowerCase().includes('media'));

  useEffect(() => {
    setTab(mapTab(initialTab));
  }, [initialTab]);

  const [sessions, setSessions] = useState<any[]>([]);
  const [trustedDevices, setTrustedDevices] = useState<any[]>([]);
  const [confirmRevokeAllTrusted, setConfirmRevokeAllTrusted] = useState(false);
  const [loginLogs, setLoginLogs] = useState<any[]>([]);
  const [users, setUsers] = useState<any[]>([]);
  const [config, setConfig] = useState<{ settings: Record<string, string>; sequences: any[] }>({
    settings: {},
    sequences: [],
  });
  const [cmsContents, setCmsContents] = useState<CmsSectionContent[]>([]);
  const [helpArticles, setHelpArticles] = useState<any[]>([]);
  const [cmsSavingKey, setCmsSavingKey] = useState<string | null>(null);
  const [confirmPublishCms, setConfirmPublishCms] = useState<CmsSectionContent | null>(null);
  const [cmsHistoryTarget, setCmsHistoryTarget] = useState<CmsSectionContent | null>(null);
  const [cmsHistoryItems, setCmsHistoryItems] = useState<CmsContentHistoryRecord[]>([]);
  const [cmsHistoryLoading, setCmsHistoryLoading] = useState(false);
  const [restoringHistoryId, setRestoringHistoryId] = useState<string | null>(null);
  const [articleModalOpen, setArticleModalOpen] = useState(false);
  const [editingArticleId, setEditingArticleId] = useState<string | null>(null);
  const [articleForm, setArticleForm] = useState({
    title: '',
    category: 'Umum & Publik',
    roleTarget: 'umum',
    summary: '',
    content: '',
    sortOrder: 10,
    isPublished: true,
  });
  const [loading, setLoading] = useState(true);

  // Notification & Digest Prefs (v4.7)
  const [v47Notif, setV47Notif] = useState({
    inAppEnabled: true,
    emailEnabled: true,
    digestMode: 'daily_wib' as 'instant' | 'daily_wib' | 'weekly_wib',
    quietHoursEnabled: false,
    quietHoursStartWib: '22:00',
    quietHoursEndWib: '06:00',
    mutedModules: [] as string[],
  });
  const [deliveryStats, setDeliveryStats] = useState<{ status: string; count: number }[]>([]);
  const [savingNotifPrefs, setSavingNotifPrefs] = useState(false);
  const [digestPreview, setDigestPreview] = useState<{ subject: string; html: string; unreadCount: number } | null>(null);
  const [loadingDigestPreview, setLoadingDigestPreview] = useState(false);

  // Governance Access Review & Temp Permissions (v4.7)
  const [accessReviewData, setAccessReviewData] = useState<any>(null);
  const [accessReviewLoading, setAccessReviewLoading] = useState(false);
  const [tempPermForm, setTempPermForm] = useState({
    userId: '',
    module: 'persetujuan',
    action: 'review',
    provinceCode: '',
    durationHours: 24,
    reason: '',
  });
  const [submittingTempPerm, setSubmittingTempPerm] = useState(false);
  const [suspendTarget, setSuspendTarget] = useState<{ id: string; fullName: string; email: string } | null>(null);
  const [suspendReason, setSuspendReason] = useState('');
  const [submittingSuspend, setSubmittingSuspend] = useState(false);

  // CMS Studio v4.8 list counts & panels
  const [blogPosts, setBlogPosts] = useState<any[]>([]);
  const [galleryItems, setGalleryItems] = useState<any[]>([]);
  const [dynamicForms, setDynamicForms] = useState<any[]>([]);
  const [partnerProposals, setPartnerProposals] = useState<any[]>([]);
  const [faqCandidates, setFaqCandidates] = useState<any[]>([]);

  // Profile & notification prefs
  const [fullName, setFullName] = useState(user?.fullName || '');
  const [notifPrefs, setNotifPrefs] = useState({
    emailDokumen: preferences.notificationPrefs?.emailDokumen ?? true,
    emailProposal: preferences.notificationPrefs?.emailProposal ?? true,
    emailTugas: preferences.notificationPrefs?.emailTugas ?? true,
    emailKegiatan: preferences.notificationPrefs?.emailKegiatan ?? true,
    emailPengingatAktif: preferences.notificationPrefs?.emailPengingatAktif ?? true,
    pengingatSesi: preferences.notificationPrefs?.pengingatSesi ?? true,
  });
  const [correctionOpen, setCorrectionOpen] = useState(false);
  const [correctionForm, setCorrectionForm] = useState({
    fieldName: 'full_name' as 'full_name' | 'email' | 'province_code' | 'position_title' | 'school_name',
    requestedValue: '',
    reason: '',
  });
  const [myCorrections, setMyCorrections] = useState<any[]>([]);
  const [submittingCorrection, setSubmittingCorrection] = useState(false);

  // Change password
  const [pwdForm, setPwdForm] = useState({ currentPassword: '', newPassword: '', confirmPassword: '' });

  // User modal & confirmation
  const [createUserOpen, setCreateUserOpen] = useState(createUser);
  useEffect(() => {
    if (createUser) {
      setTab('pengguna');
      setCreateUserOpen(true);
    }
  }, [createUser]);
  const [personnelList, setPersonnelList] = useState<PersonnelRecord[]>([]);
  const [userForm, setUserForm] = useState({
    linkMode: 'create_both' as 'create_both' | 'link_existing' | 'operational_only',
    personnelId: '',
    allowMultipleAccounts: false,
    fullName: '',
    email: '',
    password: '',
    role: 'duta' as RoleCode,
    provinceCode: '32',
    bidang: 'Umum',
  });
  const [confirmToggleUser, setConfirmToggleUser] = useState<{ id: string; name: string; next: string } | null>(null);
  const [confirmRevokeAll, setConfirmRevokeAll] = useState(false);
  const [userSessionsModal, setUserSessionsModal] = useState<{
    user: { id: string; full_name: string; email: string };
    sessions: { id: string; device_label: string; ip_address: string; last_seen_at: string; expires_at: string }[];
  } | null>(null);
  const [confirmForceLogoutUser, setConfirmForceLogoutUser] = useState<{ id: string; name: string } | null>(null);
  const [confirmDeleteArticle, setConfirmDeleteArticle] = useState<{ id: string; title: string } | null>(null);
  const [cmsPreviewOpen, setCmsPreviewOpen] = useState(false);
  const [cmsSubTab, setCmsSubTab] = useState<'banner' | 'konten' | 'bantuan' | 'berita' | 'galeri' | 'formulir' | 'mitra' | 'faq'>('banner');
  const [roleTpaTarget, setRoleTpaTarget] = useState<{
    id: string;
    fullName: string;
    email: string;
    currentRole: RoleCode;
  } | null>(null);
  const [roleTpaNextRole, setRoleTpaNextRole] = useState<RoleCode>('duta');
  const [roleTpaReason, setRoleTpaReason] = useState('');
  const [submittingRoleTpa, setSubmittingRoleTpa] = useState(false);

  const loadAccessReview = async () => {
    if (!['super_admin', 'wakil_super_admin', 'penanggung_jawab'].includes(user?.role || '')) return;
    setAccessReviewLoading(true);
    try {
      const res = await apiGet<any>('/api/governance/access-review');
      setAccessReviewData(res);
    } catch {
      // ignore if restricted
    } finally {
      setAccessReviewLoading(false);
    }
  };

  const loadCmsStudioExtras = async () => {
    if (!canManageCms) return;
    try {
      const [bRes, gRes, fRes, pRes, fqRes] = await Promise.all([
        apiGet<{ posts: any[] }>('/api/v47/blog').catch(() => ({ posts: [] })),
        apiGet<{ items: any[] }>('/api/v47/gallery').catch(() => ({ items: [] })),
        apiGet<{ forms: any[] }>('/api/v47/forms').catch(() => ({ forms: [] })),
        apiGet<{ partners: any[] }>('/api/v47/partners').catch(() => ({ partners: [] })),
        apiGet<{ faqs: any[] }>('/api/v47/faq').catch(() => ({ faqs: [] })),
      ]);
      setBlogPosts(bRes.posts || []);
      setGalleryItems(gRes.items || []);
      setDynamicForms(fRes.forms || []);
      setPartnerProposals(pRes.partners || []);
      setFaqCandidates(fqRes.faqs || []);
    } catch {
      // ignore
    }
  };

  const load = async () => {
    setLoading(true);
    try {
      const [sRes, hRes, cRes, npRes] = await Promise.all([
        apiGet<{ sessions: any[] }>('/api/auth/sessions'),
        apiGet<{ logs: any[] }>('/api/auth/login-history'),
        apiGet<{ settings: Record<string, string>; sequences: any[] }>('/api/settings/config'),
        apiGet<{ prefs: any; deliveryStats: { status: string; count: number }[] }>('/api/v47/notification-prefs').catch(() => null),
      ]);
      setSessions(sRes.sessions);
      setLoginLogs(hRes.logs);
      setConfig(cRes);
      if (npRes?.prefs) {
        setV47Notif({
          inAppEnabled: npRes.prefs.inAppEnabled !== false,
          emailEnabled: npRes.prefs.emailEnabled !== false,
          digestMode: npRes.prefs.digestMode || 'daily_wib',
          quietHoursEnabled: Boolean(npRes.prefs.quietHoursEnabled),
          quietHoursStartWib: npRes.prefs.quietHoursStartWib || '22:00',
          quietHoursEndWib: npRes.prefs.quietHoursEndWib || '06:00',
          mutedModules: Array.isArray(npRes.prefs.mutedModules) ? npRes.prefs.mutedModules : [],
        });
        setDeliveryStats(npRes.deliveryStats || []);
      }
      if (user?.role === 'super_admin') {
        const tdRes = await apiGet<{ devices: any[] }>('/api/auth/trusted-devices').catch(() => ({ devices: [] }));
        setTrustedDevices(tdRes.devices || []);
      }
      if (can('pengaturan', 'manage')) {
        const uRes = await apiGet<{ users: any[] }>('/api/settings/users');
        setUsers(uRes.users);
        if (can('personalia', 'view')) {
          const pRes = await apiGet<{ personnel: PersonnelRecord[] }>('/api/personnel').catch(() => ({ personnel: [] }));
          setPersonnelList(pRes.personnel || []);
        }
      }
      if (canManageCms) {
        const cmsRes = await apiGet<{ contents: any[]; helpArticles: any[] }>('/api/cms');
        setCmsContents(cmsRes.contents || []);
        setHelpArticles(cmsRes.helpArticles || []);
        loadCmsStudioExtras();
      }
      loadAccessReview();
      const corrRes = await apiGet<{ requests: any[] }>('/api/data-correction-requests').catch(() => ({ requests: [] }));
      setMyCorrections(corrRes.requests || []);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memuat pengaturan.', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [canManageCms]);

  useEffect(() => {
    if (user?.fullName) setFullName(user.fullName);
  }, [user?.fullName]);

  useEffect(() => {
    if (preferences.notificationPrefs) {
      setNotifPrefs({
        emailDokumen: preferences.notificationPrefs.emailDokumen ?? true,
        emailProposal: preferences.notificationPrefs.emailProposal ?? true,
        emailTugas: preferences.notificationPrefs.emailTugas ?? true,
        emailKegiatan: preferences.notificationPrefs.emailKegiatan ?? true,
        emailPengingatAktif: preferences.notificationPrefs.emailPengingatAktif ?? true,
        pengingatSesi: preferences.notificationPrefs.pengingatSesi ?? true,
      });
    }
  }, [preferences.notificationPrefs]);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiPatch('/api/auth/profile', { fullName, notificationPrefs: notifPrefs });
      await updatePreferences({ notificationPrefs: notifPrefs });
      await refreshUser();
      notify('Profil dan preferensi notifikasi disimpan.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menyimpan profil.', 'error');
    }
  };

  const handleSubmitCorrection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user?.personnelId) {
      notify('Akun ini bertipe operasional tanpa tautan data personel inti. Hubungi Sekretariat Nasional untuk pembaruan data.', 'warning');
      return;
    }
    if (!correctionForm.requestedValue.trim() || correctionForm.reason.trim().length < 6) {
      notify('Nilai usulan baru dan alasan pengajuan minimal 6 karakter wajib diisi.', 'error');
      return;
    }
    setSubmittingCorrection(true);
    try {
      await apiPost('/api/data-correction-requests', {
        personnelId: user.personnelId,
        fieldName: correctionForm.fieldName,
        requestedValue: correctionForm.requestedValue.trim(),
        reason: correctionForm.reason.trim(),
      });
      notify('Permintaan perubahan data profil dikirim ke Sekretariat Nasional / Super Admin.', 'success');
      setCorrectionForm({ fieldName: 'full_name', requestedValue: '', reason: '' });
      setCorrectionOpen(false);
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mengirim permintaan koreksi data.', 'error');
    } finally {
      setSubmittingCorrection(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (pwdForm.newPassword !== pwdForm.confirmPassword) {
      notify('Konfirmasi kata sandi baru tidak cocok.', 'error');
      return;
    }
    try {
      const res = await apiPost<{ message: string }>('/api/auth/change-password', {
        currentPassword: pwdForm.currentPassword,
        newPassword: pwdForm.newPassword,
      });
      notify(res.message || 'Kata sandi diperbarui.', 'success');
      setPwdForm({ currentPassword: '', newPassword: '', confirmPassword: '' });
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memperbarui kata sandi.', 'error');
    }
  };

  const revokeSingleSession = async (sessionId: string) => {
    try {
      const res = await apiDelete<{ revokedCurrent: boolean }>(`/api/auth/sessions/${sessionId}`);
      if (res.revokedCurrent) {
        await logout();
        return;
      }
      notify('Sesi perangkat dihentikan.', 'success');
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menghentikan sesi.', 'error');
    }
  };

  const revokeAll = async () => {
    await apiPost('/api/auth/sessions/revoke-all');
    setConfirmRevokeAll(false);
    await logout();
  };

  const revokeTrustedDevice = async (deviceId: string) => {
    try {
      await apiDelete(`/api/auth/trusted-devices/${deviceId}`);
      notify('Perangkat tepercaya dicabut. Login berikutnya dari browser tersebut wajib OTP.', 'success');
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mencabut perangkat tepercaya.', 'error');
    }
  };

  const revokeAllTrusted = async () => {
    try {
      await apiPost('/api/auth/trusted-devices/revoke-all');
      setConfirmRevokeAllTrusted(false);
      notify('Seluruh perangkat tepercaya dicabut. Semua browser wajib verifikasi OTP saat masuk kembali.', 'success');
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mencabut semua perangkat tepercaya.', 'error');
    }
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiPost('/api/settings/users', {
        ...userForm,
        personnelId: userForm.linkMode === 'link_existing' ? userForm.personnelId : undefined,
      });
      notify('Akun pengguna baru berhasil dibuat.', 'success');
      setCreateUserOpen(false);
      setUserForm({
        linkMode: 'create_both',
        personnelId: '',
        allowMultipleAccounts: false,
        fullName: '',
        email: '',
        password: '',
        role: 'duta',
        provinceCode: '32',
        bidang: 'Umum',
      });
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal membuat akun.', 'error');
    }
  };

  const confirmStatusChange = async () => {
    if (!confirmToggleUser) return;
    try {
      await apiPatch(`/api/settings/users/${confirmToggleUser.id}/status`, {
        accountStatus: confirmToggleUser.next,
      });
      notify(`Status akun ${confirmToggleUser.name} diubah menjadi ${confirmToggleUser.next} & seluruh sesinya dicabut.`, 'info');
      setConfirmToggleUser(null);
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mengubah status akun.', 'error');
    }
  };

  const handleDirectRoleChange = async (targetUser: { id: string; fullName: string; role: string }, nextRole: RoleCode) => {
    if (nextRole === targetUser.role) return;
    try {
      await apiPatch(`/api/settings/users/${targetUser.id}/status`, { role: nextRole });
      notify(
        `Peran ${targetUser.fullName} langsung diubah ke ${ROLE_LABELS[nextRole] || nextRole}. Sesi pengguna direset demi keamanan.`,
        'success'
      );
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mengubah peran pengguna.', 'error');
    }
  };

  const handleOpenUserSessions = async (targetUserId: string) => {
    try {
      const res = await apiGet<{
        user: { id: string; full_name: string; email: string };
        sessions: { id: string; device_label: string; ip_address: string; last_seen_at: string; expires_at: string }[];
      }>(`/api/settings/users/${targetUserId}/sessions`);
      setUserSessionsModal(res);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memuat daftar sesi aktif pengguna.', 'error');
    }
  };

  const handleForceLogoutUser = async () => {
    if (!confirmForceLogoutUser) return;
    try {
      const res = await apiDelete<{ revokedCount: number }>(`/api/settings/users/${confirmForceLogoutUser.id}/sessions`);
      notify(`${res.revokedCount} sesi aktif milik ${confirmForceLogoutUser.name} berhasil diputus paksa.`, 'success');
      setConfirmForceLogoutUser(null);
      if (userSessionsModal?.user.id === confirmForceLogoutUser.id) {
        setUserSessionsModal((prev) => (prev ? { ...prev, sessions: [] } : null));
      }
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memutus sesi pengguna.', 'error');
    }
  };

  const handleSubmitRoleTpa = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!roleTpaTarget) return;
    if (roleTpaNextRole === roleTpaTarget.currentRole) {
      notify('Pilih peran target yang berbeda dari peran saat ini.', 'error');
      return;
    }
    if (roleTpaReason.trim().length < 8) {
      notify('Alasan perubahan peran minimal 8 karakter wajib diisi.', 'error');
      return;
    }
    setSubmittingRoleTpa(true);
    try {
      const res = await apiPost<{ id: string }>('/api/two-person-approvals', {
        actionType: 'role_elevation',
        targetType: 'user',
        targetId: roleTpaTarget.id,
        targetLabel: `${roleTpaTarget.fullName} (${roleTpaTarget.email}) → ${ROLE_LABELS[roleTpaNextRole] || roleTpaNextRole}`,
        payload: { role: roleTpaNextRole },
        reason: roleTpaReason.trim(),
      });
      notify(
        `Pengajuan perubahan peran (${res.id}) berhasil dikirim ke Pusat Persetujuan untuk disahkan oleh pimpinan kedua.`,
        'success'
      );
      setRoleTpaTarget(null);
      setRoleTpaReason('');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mengajukan perubahan peran 2 orang.', 'error');
    } finally {
      setSubmittingRoleTpa(false);
    }
  };

  const handleSaveSystemConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    const ttl = Number(config.settings.session_ttl_hours || 12);
    if (!Number.isFinite(ttl) || ttl < 1 || ttl > 24) {
      notify('Masa berlaku sesi wajib berada di antara 1 hingga maksimal 24 jam.', 'error');
      return;
    }
    const idleMin = Number(config.settings.idle_timeout_minutes || 45);
    if (!Number.isFinite(idleMin) || idleMin < 5 || idleMin > 480) {
      notify('Batas tidak aktif (idle) wajib berada di antara 5 hingga 480 menit.', 'error');
      return;
    }
    const inviteExpiry = Number(config.settings.invite_expiry_hours || 72);
    if (!Number.isFinite(inviteExpiry) || inviteExpiry < 12 || inviteExpiry > 336) {
      notify('Masa berlaku tautan undangan wajib berada di antara 12 hingga 336 jam.', 'error');
      return;
    }
    try {
      await apiPatch('/api/system/settings', {
        settings: {
          session_ttl_hours: String(Math.round(ttl)),
          idle_timeout_minutes: String(Math.round(idleMin)),
          invite_expiry_hours: String(Math.round(inviteExpiry)),
          duta_auto_approve: config.settings.duta_auto_approve === 'true' ? 'true' : 'false',
          require_sekretariat_duta_review:
            config.settings.require_sekretariat_duta_review === 'false' ? 'false' : 'true',
          public_stats_approved: config.settings.public_stats_approved || 'true',
          ...(config.settings.map_category_colors !== undefined
            ? { map_category_colors: config.settings.map_category_colors }
            : {}),
          ...(config.settings.public_show_duta_count !== undefined
            ? { public_show_duta_count: config.settings.public_show_duta_count }
            : {}),
        },
      });
      notify('Konfigurasi organisasi, warna peta wilayah, onboarding, dan kebijakan sesi disimpan.', 'success');
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menyimpan konfigurasi.', 'error');
    }
  };

  const handleSaveCmsSection = async (sec: CmsSectionContent) => {
    const status = (sec.status || 'terbit') as CmsContentStatus;
    if (status === 'terjadwal' && !sec.scheduledAt) {
      notify('Pilih tanggal & jam jadwal tayang untuk status Terjadwal.', 'error');
      return;
    }
    setCmsSavingKey(sec.key);
    try {
      await apiPut(`/api/cms/${sec.key}`, {
        title: sec.title,
        body: sec.body,
        status,
        scheduledAt: status === 'terjadwal' ? sec.scheduledAt : null,
      });
      notify(
        status === 'terbit'
          ? `Konten CMS "${sec.title}" diterbitkan ke Website Publik.`
          : `Konten CMS "${sec.title}" disimpan dengan status ${status.toUpperCase()}.`,
        'success'
      );
      setConfirmPublishCms(null);
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menyimpan konten CMS.', 'error');
    } finally {
      setCmsSavingKey(null);
    }
  };

  const openCmsHistory = async (sec: CmsSectionContent) => {
    setCmsHistoryTarget(sec);
    setCmsHistoryLoading(true);
    try {
      const res = await apiGet<{ history: CmsContentHistoryRecord[] }>(`/api/cms/${sec.key}/history`);
      setCmsHistoryItems(res.history || []);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memuat riwayat versi CMS.', 'error');
    } finally {
      setCmsHistoryLoading(false);
    }
  };

  const handleRestoreCmsVersion = async (historyId: string) => {
    if (!cmsHistoryTarget) return;
    setRestoringHistoryId(historyId);
    try {
      await apiPost(`/api/cms/${cmsHistoryTarget.key}/restore/${historyId}`);
      notify(`Versi riwayat "${cmsHistoryTarget.key}" berhasil dipulihkan.`, 'success');
      setCmsHistoryTarget(null);
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memulihkan versi CMS.', 'error');
    } finally {
      setRestoringHistoryId(null);
    }
  };

  const handleTogglePublicDutaCount = async (nextVal: string) => {
    try {
      setConfig((prev) => ({ ...prev, settings: { ...prev.settings, public_show_duta_count: nextVal } }));
      await apiPatch('/api/system/settings', { settings: { public_show_duta_count: nextVal } });
      notify(
        nextVal === 'true'
          ? 'Jumlah Duta aktif diizinkan tampil di ringkasan Website Publik.'
          : 'Jumlah Duta aktif disembunyikan dari Website Publik.',
        'success'
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mengubah visibilitas jumlah Duta.', 'error');
    }
  };

  const handleSaveArticle = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      if (editingArticleId) {
        await apiPatch(`/api/help-articles/${editingArticleId}`, articleForm);
        notify('Artikel Pusat Bantuan diperbarui.', 'success');
      } else {
        await apiPost('/api/help-articles', articleForm);
        notify('Artikel Pusat Bantuan baru diterbitkan.', 'success');
      }
      setArticleModalOpen(false);
      setEditingArticleId(null);
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menyimpan artikel bantuan.', 'error');
    }
  };

  const handleDeleteArticle = async (id: string) => {
    try {
      await apiDelete(`/api/help-articles/${id}`);
      notify('Artikel Pusat Bantuan dihapus.', 'info');
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menghapus artikel.', 'error');
    }
  };

  const handleSaveV47NotifPrefs = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingNotifPrefs(true);
    try {
      await apiPut('/api/v47/notification-prefs', { ...v47Notif, preferredDensity: densityMode });
      notify('Preferensi notifikasi, jam tenang WIB, dan ringkasan digest diperbarui.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menyimpan preferensi notifikasi.', 'error');
    } finally {
      setSavingNotifPrefs(false);
    }
  };

  const handleLoadDigestPreview = async () => {
    setLoadingDigestPreview(true);
    try {
      const res = await apiPost<{ subject: string; html: string; unreadCount: number }>('/api/v47/notifications/digest-preview', {});
      setDigestPreview(res);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal membuat pratinjau digest email.', 'error');
    } finally {
      setLoadingDigestPreview(false);
    }
  };

  const handleAckAccessReview = async (userId: string, name: string) => {
    try {
      await apiPost(`/api/governance/access-review/${userId}/ack`, { note: `Diverifikasi oleh ${user?.fullName}` });
      notify(`Tinjauan hak akses untuk ${name} dicatat dalam Audit Log.`, 'success');
      loadAccessReview();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mencatat tinjauan hak akses.', 'error');
    }
  };

  const handleGrantTempPerm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tempPermForm.userId || tempPermForm.reason.trim().length < 6) {
      notify('Pilih pengguna dan isi alasan minimal 6 karakter.', 'error');
      return;
    }
    setSubmittingTempPerm(true);
    try {
      await apiPost('/api/governance/temporary-permissions', {
        ...tempPermForm,
        provinceCode: tempPermForm.provinceCode || undefined,
      });
      notify('Otoritas sementara (time-boxed) berhasil diberikan & dicatat di Audit Log.', 'success');
      setTempPermForm({ userId: '', module: 'persetujuan', action: 'review', provinceCode: '', durationHours: 24, reason: '' });
      loadAccessReview();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memberikan izin sementara.', 'error');
    } finally {
      setSubmittingTempPerm(false);
    }
  };

  const handleRevokeTempPerm = async (id: string) => {
    try {
      await apiDelete(`/api/governance/temporary-permissions/${id}`);
      notify('Otoritas sementara berhasil dicabut.', 'info');
      loadAccessReview();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mencabut izin sementara.', 'error');
    }
  };

  const handleEmergencySuspend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!suspendTarget || suspendReason.trim().length < 6) {
      notify('Alasan penangguhan darurat minimal 6 karakter.', 'error');
      return;
    }
    setSubmittingSuspend(true);
    try {
      const res = await apiPost<{ revokedSessions: number }>(`/api/governance/users/${suspendTarget.id}/emergency-suspend`, {
        reason: suspendReason.trim(),
      });
      notify(`Akun ${suspendTarget.fullName} ditangguhkan darurat (${res.revokedSessions} sesi diputus).`, 'warning');
      setSuspendTarget(null);
      setSuspendReason('');
      loadAccessReview();
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menjalankan penangguhan darurat.', 'error');
    } finally {
      setSubmittingSuspend(false);
    }
  };

  if (loading) return <LoadingSkeleton rows={5} />;

  const settingsTabs = [
    { key: 'profil', label: 'Profil & Notifikasi', icon: UserCheck },
    { key: 'keamanan', label: 'Kata Sandi', icon: KeyRound },
    { key: 'sesi', label: `Sesi Aktif (${sessions.length})`, icon: Laptop },
    { key: 'tampilan', label: 'Tampilan & Preferensi', icon: SlidersHorizontal },
    { key: 'notifikasi', label: 'Preferensi Digest & Jam Tenang', icon: Bell },
    ...(can('pengaturan', 'manage') ? [{ key: 'pengguna', label: `Pengguna (${users.length})`, icon: Users }] : []),
    ...(canManageCms ? [{ key: 'cms', label: 'CMS Publik', icon: Globe }] : []),
    ...(user?.role === 'super_admin' ? [{ key: 'integrasi', label: 'API Integration Center', icon: KeyRound }] : []),
    { key: 'rbac', label: 'Hak Akses', icon: Shield },
    { key: 'sistem', label: 'Organisasi & Sistem', icon: Building2 },
  ] as const;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
          Pengaturan Akun, Keamanan Sesi & Konfigurasi
        </h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Kelola profil pribadi, kata sandi, perangkat aktif, preferensi notifikasi, peran RBAC, dan penomoran dokumen nasional.
        </p>
      </div>

      {/* Tab Bar */}
      <div className="flex flex-wrap items-center p-1.5 rounded-xl border border-slate-900/[0.08] dark:border-white/[0.10] bg-[#F8FAFC]/85 dark:bg-white/[0.04] backdrop-blur-sm gap-1">
        {settingsTabs.map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.key}
              type="button"
              onClick={() => setTab(t.key as typeof tab)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                tab === t.key
                  ? 'bg-[#0284C7] text-white shadow-xs'
                  : 'text-[#475569] dark:text-[#94A3B8] hover:text-[#0F172A] dark:hover:text-[#F8FAFC]'
              }`}
            >
              <Icon className={`w-3.5 h-3.5 ${tab === t.key ? 'text-white' : 'text-[#0284C7] dark:text-sky-400'}`} /> {t.label}
            </button>
          );
        })}
      </div>

      {tab === 'profil' && (
        <div className="space-y-4 max-w-2xl">
          <GlassCard className="p-6">
            <form onSubmit={handleSaveProfile} className="space-y-4 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-base font-bold text-slate-900 dark:text-white">Profil Pribadi & Preferensi Notifikasi</h2>
                <button
                  type="button"
                  onClick={() => setCorrectionOpen((prev) => !prev)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-sky-300 dark:border-sky-800 bg-sky-50 dark:bg-sky-950/30 text-sky-700 dark:text-sky-300 font-semibold hover:bg-sky-100"
                >
                  <Edit3 className="w-3.5 h-3.5" />
                  {correctionOpen ? 'Tutup Formulir Koreksi' : 'Ajukan Perubahan Data Profil'}
                </button>
              </div>
              <div className="rounded-xl border border-amber-200 dark:border-amber-900/50 bg-amber-50/70 dark:bg-amber-950/20 px-3 py-2 text-[11px] text-amber-800 dark:text-amber-300">
                Kolom bertanda terkunci (Email Resmi, Peran Sistem, dan Wilayah Penugasan) hanya dapat diubah melalui alur persetujuan Sekretariat Nasional / Super Admin demi integritas tata kelola.
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block font-semibold mb-1">Nama Lengkap *</label>
                  <input
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Email Resmi (Terkunci)</label>
                  <input
                    disabled
                    value={user?.email || ''}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-800/60 px-3 py-2 text-sm text-slate-500"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Peran Sistem (Terkunci)</label>
                  <input
                    disabled
                    value={user?.roleLabel || ''}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-800/60 px-3 py-2 text-slate-500"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Wilayah Penugasan (Terkunci)</label>
                  <input
                    disabled
                    value={user?.provinceName || 'Nasional'}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-800/60 px-3 py-2 text-slate-500"
                  />
                </div>
              </div>

              <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
                <p className="font-bold text-slate-800 dark:text-slate-200">Preferensi Notifikasi Portal & Email</p>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={notifPrefs.emailDokumen}
                    onChange={(e) => setNotifPrefs({ ...notifPrefs, emailDokumen: e.target.checked })}
                  />
                  <span>Pemberitahuan penerbitan, permintaan perbaikan, dan persetujuan Dokumen Resmi & TTE</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={notifPrefs.emailProposal}
                    onChange={(e) => setNotifPrefs({ ...notifPrefs, emailProposal: e.target.checked })}
                  />
                  <span>Pemberitahuan keputusan Proposal & revisi LKL</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={notifPrefs.emailTugas}
                    onChange={(e) => setNotifPrefs({ ...notifPrefs, emailTugas: e.target.checked })}
                  />
                  <span>Pengingat tugas baru & tenggat H-3</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={notifPrefs.emailKegiatan}
                    onChange={(e) => setNotifPrefs({ ...notifPrefs, emailKegiatan: e.target.checked })}
                  />
                  <span>Undangan kegiatan nasional, kalender koordinasi, & penerbitan sertifikat</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={notifPrefs.emailPengingatAktif}
                    onChange={(e) => setNotifPrefs({ ...notifPrefs, emailPengingatAktif: e.target.checked })}
                  />
                  <span>Pengingat akun tidak aktif berkala (7 / 14 / 30 hari tanpa masuk portal)</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={notifPrefs.pengingatSesi}
                    onChange={(e) => setNotifPrefs({ ...notifPrefs, pengingatSesi: e.target.checked })}
                  />
                  <span>Tampilkan peringatan sebelum sesi kedaluwarsa karena tidak aktif</span>
                </label>

                <div className="mt-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/90 dark:bg-slate-800/50 p-3 flex items-start gap-2.5 text-[11px] text-slate-600 dark:text-slate-300">
                  <Lock className="w-4 h-4 text-slate-500 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-bold text-slate-800 dark:text-slate-100">
                      Notifikasi Keamanan Wajib (Selalu Aktif & Tidak Dapat Dinonaktifkan)
                    </p>
                    <p className="mt-0.5 leading-relaxed">
                      Email kode OTP masuk, reset kata sandi, aktivasi akun, peringatan keamanan sesi, serta pemberitahuan pencabutan dokumen resmi selalu dikirim demi menjaga integritas akun dan keabsahan organisasi.
                    </p>
                  </div>
                </div>
              </div>

              <div className="pt-2 flex justify-end">
                <button type="submit" className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white font-semibold">
                  <Save className="w-4 h-4" /> Simpan Profil & Preferensi
                </button>
              </div>
            </form>
          </GlassCard>

          {correctionOpen && (
            <GlassCard className="p-6 border border-sky-200 dark:border-sky-900/60">
              <form onSubmit={handleSubmitCorrection} className="space-y-3 text-xs">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">Ajukan Perubahan Data Profil Resmi</h3>
                  <Badge tone="sky">Verifikasi Sekretariat</Badge>
                </div>
                {!user?.personnelId ? (
                  <p className="text-slate-500">
                    Akun ini tidak terhubung ke profil personel inti. Silakan hubungi Sekretariat Nasional atau Super Admin bila memerlukan pembaruan data akun operasional.
                  </p>
                ) : (
                  <>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block font-semibold mb-1">Kolom Data yang Diajukan *</label>
                        <select
                          value={correctionForm.fieldName}
                          onChange={(e) =>
                            setCorrectionForm({
                              ...correctionForm,
                              fieldName: e.target.value as typeof correctionForm.fieldName,
                            })
                          }
                          className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                        >
                          <option value="full_name">Nama Lengkap Resmi</option>
                          <option value="email">Email Resmi</option>
                          <option value="province_code">Kode Provinsi Penugasan</option>
                          <option value="position_title">Jabatan / Amanah</option>
                          <option value="school_name">Asal Sekolah / Perguruan Tinggi</option>
                        </select>
                      </div>
                      <div>
                        <label className="block font-semibold mb-1">Nilai Baru yang Diusulkan *</label>
                        <input
                          required
                          value={correctionForm.requestedValue}
                          onChange={(e) => setCorrectionForm({ ...correctionForm, requestedValue: e.target.value })}
                          placeholder="Contoh: SMAN 1 Bandung / kode provinsi"
                          className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                        />
                      </div>
                    </div>
                    <div>
                      <label className="block font-semibold mb-1">Alasan / Dasar Perubahan (min. 6 karakter) *</label>
                      <textarea
                        rows={2}
                        required
                        minLength={6}
                        value={correctionForm.reason}
                        onChange={(e) => setCorrectionForm({ ...correctionForm, reason: e.target.value })}
                        placeholder="Jelaskan dasar pembaruan data atau nomor SK pendukung..."
                        className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                      />
                    </div>
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setCorrectionOpen(false)}
                        className="px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 font-semibold"
                      >
                        Batal
                      </button>
                      <button
                        type="submit"
                        disabled={submittingCorrection}
                        className="px-4 py-2 rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white font-semibold disabled:opacity-50"
                      >
                        {submittingCorrection ? 'Mengirim...' : 'Kirim Permintaan Perubahan'}
                      </button>
                    </div>
                  </>
                )}
              </form>
            </GlassCard>
          )}

          {myCorrections.length > 0 && (
            <GlassCard className="p-5 text-xs space-y-2.5">
              <p className="font-bold text-slate-900 dark:text-white">Riwayat Pengajuan Koreksi Data Profil ({myCorrections.length})</p>
              <div className="space-y-2 max-h-56 overflow-y-auto">
                {myCorrections.slice(0, 8).map((c) => (
                  <div key={c.id} className="rounded-xl border border-slate-200 dark:border-slate-800 p-3 flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <p className="font-semibold text-slate-900 dark:text-white">
                        {c.fieldName} → <span className="text-sky-600 dark:text-sky-400">{c.requestedValue}</span>
                      </p>
                      <p className="text-slate-500 mt-0.5">{c.reason}</p>
                      {c.decisionNote && <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-1">Catatan pemeriksa: {c.decisionNote}</p>}
                    </div>
                    <Badge tone={c.status === 'disetujui' ? 'emerald' : c.status === 'ditolak' ? 'rose' : 'amber'}>
                      {c.status}
                    </Badge>
                  </div>
                ))}
              </div>
            </GlassCard>
          )}
        </div>
      )}

      {tab === 'keamanan' && (
        <GlassCard className="p-6 max-w-xl">
          <form onSubmit={handleChangePassword} className="space-y-4 text-xs">
            <h2 className="text-base font-bold text-slate-900 dark:text-white">Ubah Kata Sandi & Rotasi Sesi</h2>
            <p className="text-slate-500">
              Demi keamanan organisasi, perubahan kata sandi akan langsung merotasi ID sesi aktif Anda dan mengakhiri sesi di seluruh perangkat lain.
            </p>
            <div>
              <label className="block font-semibold mb-1">Kata Sandi Saat Ini *</label>
              <input
                type="password"
                required
                value={pwdForm.currentPassword}
                onChange={(e) => setPwdForm({ ...pwdForm, currentPassword: e.target.value })}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Kata Sandi Baru (Minimal 8 karakter) *</label>
              <input
                type="password"
                required
                minLength={8}
                value={pwdForm.newPassword}
                onChange={(e) => setPwdForm({ ...pwdForm, newPassword: e.target.value })}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Konfirmasi Kata Sandi Baru *</label>
              <input
                type="password"
                required
                minLength={8}
                value={pwdForm.confirmPassword}
                onChange={(e) => setPwdForm({ ...pwdForm, confirmPassword: e.target.value })}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
            </div>
            <div className="pt-2 flex justify-end">
              <button type="submit" className="px-4 py-2.5 rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white font-semibold">
                Perbarui Kata Sandi
              </button>
            </div>
          </form>
        </GlassCard>
      )}

      {tab === 'sesi' && (
        <div className="space-y-6">
          <GlassCard className="p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold flex items-center gap-2 text-slate-900 dark:text-white">
                  <Laptop className="w-4 h-4 text-[#0284C7]" /> Perangkat & Sesi Aktif ({sessions.length})
                </h2>
                <p className="text-xs text-slate-500">Login sebagai {user?.email} ({user?.roleLabel})</p>
              </div>
              <button
                type="button"
                onClick={() => setConfirmRevokeAll(true)}
                className="px-3.5 py-2 rounded-xl border border-rose-200 dark:border-rose-900 text-rose-600 dark:text-rose-400 text-xs font-semibold hover:bg-rose-50 dark:hover:bg-rose-950/30"
              >
                Keluar dari Seluruh Perangkat
              </button>
            </div>
            <div className="divide-y divide-slate-200/60 dark:divide-slate-800 text-xs">
              {sessions.map((s) => (
                <div key={s.id} className="py-3 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="font-semibold text-slate-900 dark:text-white">
                      {s.deviceLabel} {s.isCurrent ? '— Sesi Perangkat Ini' : ''}
                    </p>
                    <p className="text-slate-500 font-mono text-[11px] tabular-nums">
                      IP: {s.ipAddress} · Terakhir aktif: {formatTanggalIndonesia(s.lastSeenAt, true)} · Kedaluwarsa: {formatTanggalIndonesia(s.expiresAt, true)}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <StatusIndicator status="aktif" />
                    <button
                      type="button"
                      onClick={() => revokeSingleSession(s.id)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-rose-600 dark:text-rose-400 font-semibold hover:bg-rose-50 dark:hover:bg-rose-950/30"
                    >
                      <Trash2 className="w-3.5 h-3.5" /> Akhiri
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </GlassCard>

          {user?.role === 'super_admin' && (
            <GlassCard className="p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-sm font-bold flex items-center gap-2 text-slate-900 dark:text-white">
                    <Shield className="w-4 h-4 text-[#0284C7]" /> Perangkat Tepercaya Super Admin (Lewati OTP 30 Hari)
                  </h2>
                  <p className="text-xs text-slate-500">
                    Browser yang ditandai sebagai perangkat tepercaya saat verifikasi OTP dapat masuk tanpa OTP ulang hingga 30 hari atau hingga dicabut.
                  </p>
                </div>
                {trustedDevices.some((d) => !d.revokedAt) && (
                  <button
                    type="button"
                    onClick={() => setConfirmRevokeAllTrusted(true)}
                    className="px-3.5 py-2 rounded-xl border border-rose-200 dark:border-rose-900 text-rose-600 dark:text-rose-400 text-xs font-semibold hover:bg-rose-50 dark:hover:bg-rose-950/30"
                  >
                    Cabut Semua Perangkat Tepercaya
                  </button>
                )}
              </div>
              {trustedDevices.length === 0 ? (
                <p className="text-xs text-slate-500">
                  Belum ada perangkat tepercaya terdaftar. Centang opsi "Percayai perangkat ini selama 30 hari" saat memasukkan OTP untuk mendaftarkan browser ini.
                </p>
              ) : (
                <div className="divide-y divide-slate-200/60 dark:divide-slate-800 text-xs">
                  {trustedDevices.map((td) => (
                    <div key={td.id} className="py-3 flex flex-wrap items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="font-semibold text-slate-900 dark:text-white">
                          {td.deviceLabel} {td.isCurrent ? '— Browser Ini' : ''}
                        </p>
                        <p className="text-slate-500 font-mono text-[11px] tabular-nums">
                          IP: {td.ipAddress} · Terakhir dipakai: {formatTanggalIndonesia(td.lastUsedAt, true)} · Berlaku hingga: {formatTanggalIndonesia(td.expiresAt, true)}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <StatusIndicator
                          status={td.revokedAt ? 'nonaktif' : 'aktif'}
                          customLabel={td.revokedAt ? 'Dicabut' : 'Tepercaya'}
                        />
                        {!td.revokedAt && (
                          <button
                            type="button"
                            onClick={() => revokeTrustedDevice(td.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-rose-600 dark:text-rose-400 font-semibold hover:bg-rose-50 dark:hover:bg-rose-950/30"
                          >
                            <Trash2 className="w-3.5 h-3.5" /> Cabut
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </GlassCard>
          )}

          <GlassCard className="p-5 space-y-3">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">Riwayat Aktivitas Autentikasi</h2>
            {loginLogs.length === 0 ? (
              <EmptyState title="Belum ada riwayat login" description="Catatan login, perubahan sandi, dan penghentian sesi akan direkam di sini." />
            ) : (
              <div className="divide-y divide-slate-200/60 dark:divide-slate-800 text-xs tabular-nums">
                {loginLogs.map((l) => (
                  <div key={l.id} className="py-2.5 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <p className="font-mono font-semibold text-[#0284C7]">{l.action}</p>
                      <p className="text-slate-500">{l.context_note || l.outcome}</p>
                    </div>
                    <span className="font-mono text-slate-500">{formatTanggalIndonesia(l.created_at, true)}</span>
                  </div>
                ))}
              </div>
            )}
          </GlassCard>
        </div>
      )}

      {tab === 'tampilan' && (
        <div className="space-y-5 max-w-3xl text-xs">
          <GlassCard className="p-6 space-y-4">
            <h2 className="text-base font-bold text-[#0F172A] dark:text-[#F8FAFC]">Tema Antarmuka (Light, Dark, System)</h2>
            <p className="text-[#475569] dark:text-[#94A3B8]">
              Pilih tema yang paling nyaman digunakan. Preferensi tersimpan lokal dan diterapkan konsisten tanpa jeda di seluruh portal.
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <button
                type="button"
                onClick={() => {
                  setThemePreference('light');
                  notify('Tema diubah ke Mode Terang (Putih).', 'success');
                }}
                className={`p-4 rounded-xl border text-left transition-all cursor-pointer ${
                  themePreference === 'light'
                    ? 'border-[#0284C7] bg-sky-50/70 dark:bg-sky-950/30'
                    : 'border-slate-900/[0.10] dark:border-white/[0.10] hover:border-[#0284C7]/50'
                }`}
              >
                <p className="font-bold text-sm text-[#0F172A] dark:text-[#F8FAFC]">Mode Terang (Putih)</p>
                <p className="text-[#64748B] dark:text-[#94A3B8] mt-1">
                  Kanvas putih bersih (#FFFFFF) dengan panel kaca frosted untuk kecerahan siang hari.
                </p>
              </button>
              <button
                type="button"
                onClick={() => {
                  setThemePreference('dark');
                  notify('Tema diubah ke Mode Gelap (Hitam).', 'success');
                }}
                className={`p-4 rounded-xl border text-left transition-all cursor-pointer ${
                  themePreference === 'dark'
                    ? 'border-[#0284C7] bg-sky-50/70 dark:bg-sky-950/30'
                    : 'border-slate-900/[0.10] dark:border-white/[0.10] hover:border-[#0284C7]/50'
                }`}
              >
                <p className="font-bold text-sm text-[#0F172A] dark:text-[#F8FAFC]">Mode Gelap (Hitam)</p>
                <p className="text-[#64748B] dark:text-[#94A3B8] mt-1">
                  Hitam karbon bersih (#09090B) dengan kartu kaca gelap kontras tinggi untuk ruang redup.
                </p>
              </button>
              <button
                type="button"
                onClick={() => {
                  setThemePreference('system');
                  notify(`Tema mengikuti perangkat sistem (${theme === 'dark' ? 'Gelap' : 'Terang'}).`, 'success');
                }}
                className={`p-4 rounded-xl border text-left transition-all cursor-pointer ${
                  themePreference === 'system'
                    ? 'border-[#0284C7] bg-sky-50/70 dark:bg-sky-950/30'
                    : 'border-slate-900/[0.10] dark:border-white/[0.10] hover:border-[#0284C7]/50'
                }`}
              >
                <p className="font-bold text-sm text-[#0F172A] dark:text-[#F8FAFC]">Ikuti Sistem (System)</p>
                <p className="text-[#64748B] dark:text-[#94A3B8] mt-1">
                  Menyesuaikan otomatis terhadap preferensi tampilan perangkat Anda.
                </p>
              </button>
            </div>
          </GlassCard>

          <GlassCard className="p-6 space-y-4">
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-white">Skala Tampilan &amp; Keterbacaan</h2>
              <p className="text-slate-500 mt-0.5">
                Sesuaikan ukuran teks dasar di seluruh portal untuk kenyamanan membaca.
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {(
                [
                  ['ringkas', 'Ringkas (14px)', 'Padat untuk tampilan tabel dan daftar data banyak.'],
                  ['nyaman', 'Nyaman (15px)', 'Standar seimbang untuk operasional harian.'],
                  ['besar', 'Besar (16.5px)', 'Teks lebih besar dan mudah dibaca di segala layar.'],
                ] as const
              ).map(([scaleVal, lbl, desc]) => (
                <button
                  key={scaleVal}
                  type="button"
                  onClick={async () => {
                    await updatePreferences({ displayScale: scaleVal });
                    notify(`Skala tampilan diubah ke "${lbl}".`, 'success');
                  }}
                  className={`p-3.5 rounded-xl border text-left transition-all ${
                    preferences.displayScale === scaleVal
                      ? 'border-[#0284C7] bg-sky-50/60 dark:bg-sky-950/30'
                      : 'border-slate-200 dark:border-slate-700'
                  }`}
                >
                  <p className="font-bold text-sm text-slate-900 dark:text-white">{lbl}</p>
                  <p className="text-slate-500 mt-1">{desc}</p>
                </button>
              ))}
            </div>
          </GlassCard>

          <GlassCard className="p-6 space-y-4">
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-white">Mode Kepadatan Antarmuka (Density Mode)</h2>
              <p className="text-slate-500 mt-0.5">
                Pilih kerapatan ruang kartu, baris tabel, dan tata letak siap cetak sesuai kebutuhan kerja Anda.
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {(
                [
                  ['nyaman', 'Nyaman (Standar)', 'Jarak lapang & nyaman untuk navigasi harian.'],
                  ['kompak', 'Kompak (Data Padat)', 'Padding lebih rapat agar lebih banyak baris terlihat tanpa scroll.'],
                  ['cetak', 'Siap Cetak / Formal', 'Kontras tinggi dan spasi bersih untuk dokumen & ekspor cetak.'],
                ] as const
              ).map(([modeVal, lbl, desc]) => (
                <button
                  key={modeVal}
                  type="button"
                  onClick={async () => {
                    setDensityMode(modeVal);
                    await apiPut('/api/v47/notification-prefs', { preferredDensity: modeVal }).catch(() => null);
                    notify(`Mode kepadatan antarmuka diubah ke "${lbl}".`, 'success');
                  }}
                  className={`p-3.5 rounded-xl border text-left transition-all ${
                    densityMode === modeVal
                      ? 'border-[#0284C7] bg-sky-50/60 dark:bg-sky-950/30'
                      : 'border-slate-200 dark:border-slate-700'
                  }`}
                >
                  <p className="font-bold text-sm text-slate-900 dark:text-white">{lbl}</p>
                  <p className="text-slate-500 mt-1">{desc}</p>
                </button>
              ))}
            </div>
          </GlassCard>

          <GlassCard className="p-6 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="pref-start-page" className="block text-sm font-bold text-slate-900 dark:text-white mb-1">
                  Halaman Awal Setelah Masuk
                </label>
                <p className="text-slate-500 mb-2">Halaman utama yang dibuka otomatis setelah Anda login.</p>
                <select
                  id="pref-start-page"
                  value={preferences.startPage || '/beranda'}
                  onChange={async (e) => {
                    await updatePreferences({ startPage: e.target.value });
                    notify('Halaman awal setelah login berhasil diperbarui.', 'success');
                  }}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                >
                  <option value="/beranda">Beranda Saya (Ringkasan Peran)</option>
                  <option value="/dashboard">Dashboard Utama</option>
                  <option value="/aktivitas-saya">Aktivitas Saya</option>
                  <option value="/tugas-saya">Tugas Saya</option>
                  <option value="/proposal">Proposal Kegiatan</option>
                  <option value="/laporan-kegiatan">Laporan Kegiatan (LKL)</option>
                  {can('persetujuan', 'view') && <option value="/persetujuan">Pusat Persetujuan</option>}
                  {can('persuratan', 'view') && <option value="/persuratan">Persuratan &amp; Disposisi</option>}
                </select>
              </div>
              <div>
                <p className="text-sm font-bold text-slate-900 dark:text-white mb-1">Tur Panduan Interaktif</p>
                <p className="text-slate-500 mb-2">
                  Status untuk peran Anda:{' '}
                  <strong>
                    {user && preferences.tourCompletedRoles.includes(user.role) ? 'Sudah Selesai' : 'Belum Selesai'}
                  </strong>
                </p>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => setTourOpen(true)}
                    className="px-3.5 py-2 rounded-xl bg-[#0284C7] text-white font-semibold"
                  >
                    Mulai Ulang Tur Peran
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await updatePreferences({ tourCompletedRoles: [] });
                      notify('Riwayat penyelesaian tur berhasil direset.', 'info');
                    }}
                    className="px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 font-semibold"
                  >
                    Reset Status Tur
                  </button>
                </div>
              </div>
            </div>

            <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
              <div>
                <p className="text-sm font-bold text-slate-900 dark:text-white">Menu Favorit Bilah Samping (Maks. 8)</p>
                <p className="text-slate-500">Pilih halaman yang paling sering Anda akses agar selalu muncul di bagian atas navigasi.</p>
              </div>
              <div className="flex flex-wrap gap-2">
                {[
                  { path: '/beranda', label: 'Beranda Saya' },
                  { path: '/dashboard', label: 'Dashboard' },
                  { path: '/proposal', label: 'Proposal' },
                  { path: '/laporan-kegiatan', label: 'LKL Kegiatan' },
                  { path: '/tugas-saya', label: 'Tugas Saya' },
                  ...(can('persetujuan', 'view') ? [{ path: '/persetujuan', label: 'Pusat Persetujuan' }] : []),
                  ...(can('persuratan', 'view') ? [{ path: '/persuratan', label: 'Persuratan' }] : []),
                  { path: '/kendala', label: 'Pusat Kendala' },
                  { path: '/bantuan', label: 'Pusat Bantuan' },
                ].map((item) => {
                  const active = preferences.favoritePaths.includes(item.path);
                  return (
                    <button
                      key={item.path}
                      type="button"
                      onClick={() => toggleFavoritePath(item.path)}
                      className={`px-3 py-1.5 rounded-lg border text-xs font-semibold transition-colors ${
                        active
                          ? 'bg-[#0284C7] border-[#0284C7] text-white'
                          : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:border-[#0284C7]'
                      }`}
                    >
                      {active ? '★ ' : '+ '}
                      {item.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </GlassCard>
        </div>
      )}

      {tab === 'notifikasi' && (
        <div className="space-y-5 max-w-3xl text-xs">
          <GlassCard className="p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <Bell className="w-4 h-4 text-[#0284C7]" /> Kontrol Kanal Notifikasi, Digest &amp; Jam Tenang (WIB)
                </h2>
                <p className="text-slate-500 mt-0.5">
                  Atur frekuensi ringkasan email dan jendela waktu senyap agar koordinasi tetap fokus tanpa notifikasi berlebih.
                </p>
              </div>
              <button
                type="button"
                disabled={loadingDigestPreview}
                onClick={handleLoadDigestPreview}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 font-semibold hover:border-[#0284C7] disabled:opacity-50"
              >
                <Eye className="w-3.5 h-3.5 text-[#0284C7]" />
                {loadingDigestPreview ? 'Menyusun Digest...' : 'Pratinjau Email Digest'}
              </button>
            </div>

            <form onSubmit={handleSaveV47NotifPrefs} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="flex items-start gap-2.5 p-3 rounded-xl border border-slate-200 dark:border-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={v47Notif.inAppEnabled}
                    onChange={(e) => setV47Notif({ ...v47Notif, inAppEnabled: e.target.checked })}
                    className="mt-0.5"
                  />
                  <div>
                    <p className="font-bold text-slate-900 dark:text-white">Notifikasi Lonceng Dalam Portal</p>
                    <p className="text-slate-500">Tampilkan pengingat tindak lanjut di pusat notifikasi SATU DPBI.</p>
                  </div>
                </label>
                <label className="flex items-start gap-2.5 p-3 rounded-xl border border-slate-200 dark:border-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={v47Notif.emailEnabled}
                    onChange={(e) => setV47Notif({ ...v47Notif, emailEnabled: e.target.checked })}
                    className="mt-0.5"
                  />
                  <div>
                    <p className="font-bold text-slate-900 dark:text-white">Ringkasan Email Operasional</p>
                    <p className="text-slate-500">Kirim pemberitahuan non-OTP ke email terdaftar sesuai jadwal digest.</p>
                  </div>
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-semibold mb-1">Mode Digest Email</label>
                  <select
                    value={v47Notif.digestMode}
                    onChange={(e) => setV47Notif({ ...v47Notif, digestMode: e.target.value as 'instant' | 'daily_wib' | 'weekly_wib' })}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                  >
                    <option value="instant">Seketika (Real-time)</option>
                    <option value="daily_wib">Ringkasan Harian (07.30 WIB)</option>
                    <option value="weekly_wib">Ringkasan Mingguan (Senin WIB)</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold mb-1">Jam Tenang Mulai (WIB)</label>
                  <input
                    type="time"
                    disabled={!v47Notif.quietHoursEnabled}
                    value={v47Notif.quietHoursStartWib}
                    onChange={(e) => setV47Notif({ ...v47Notif, quietHoursStartWib: e.target.value })}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 disabled:opacity-50"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Jam Tenang Selesai (WIB)</label>
                  <input
                    type="time"
                    disabled={!v47Notif.quietHoursEnabled}
                    value={v47Notif.quietHoursEndWib}
                    onChange={(e) => setV47Notif({ ...v47Notif, quietHoursEndWib: e.target.value })}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 disabled:opacity-50"
                  />
                </div>
              </div>

              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={v47Notif.quietHoursEnabled}
                  onChange={(e) => setV47Notif({ ...v47Notif, quietHoursEnabled: e.target.checked })}
                />
                <span>Aktifkan Jam Tenang (tahan email non-darurat selama rentang jam malam WIB)</span>
              </label>

              <div>
                <p className="font-semibold text-slate-900 dark:text-white mb-2">Senyapkan Modul Tertentu (Opsional)</p>
                <div className="flex flex-wrap gap-2">
                  {(['proposal', 'lkl', 'tugas', 'pengumuman', 'kalender', 'persuratan'] as const).map((mod) => {
                    const muted = v47Notif.mutedModules.includes(mod);
                    return (
                      <button
                        key={mod}
                        type="button"
                        onClick={() =>
                          setV47Notif((prev) => ({
                            ...prev,
                            mutedModules: muted ? prev.mutedModules.filter((m) => m !== mod) : [...prev.mutedModules, mod],
                          }))
                        }
                        className={`px-3 py-1.5 rounded-lg border font-semibold capitalize transition-colors ${
                          muted
                            ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-300 dark:border-amber-800 text-amber-800 dark:text-amber-200'
                            : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {muted ? `Disenyapkan: ${mod}` : mod}
                      </button>
                    );
                  })}
                </div>
              </div>

              {deliveryStats.length > 0 && (
                <div className="rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 p-3 flex flex-wrap items-center gap-3">
                  <span className="font-semibold text-slate-700 dark:text-slate-300">Statistik Pengiriman Email Akun Ini:</span>
                  {deliveryStats.map((st) => (
                    <Badge key={st.status} tone={st.status === 'gagal' ? 'rose' : st.status === 'terkirim' ? 'emerald' : 'sky'}>
                      {st.status}: {st.count}
                    </Badge>
                  ))}
                </div>
              )}

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={savingNotifPrefs}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white font-semibold disabled:opacity-50"
                >
                  <Save className="w-4 h-4" /> {savingNotifPrefs ? 'Menyimpan...' : 'Simpan Preferensi Notifikasi'}
                </button>
              </div>
            </form>
          </GlassCard>

          {digestPreview && (
            <GlassCard className="p-5 border border-sky-200 dark:border-sky-800 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="font-bold text-sm text-slate-900 dark:text-white">{digestPreview.subject}</p>
                  <p className="text-slate-500">Mencakup {digestPreview.unreadCount} butir antrean notifikasi belum dibaca.</p>
                </div>
                <button
                  type="button"
                  onClick={() => setDigestPreview(null)}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold"
                >
                  Tutup Pratinjau
                </button>
              </div>
              <iframe
                title="Pratinjau Email Digest SATU DPBI"
                srcDoc={digestPreview.html}
                sandbox=""
                className="w-full h-72 rounded-xl border border-slate-200 dark:border-slate-700 bg-white"
              />
            </GlassCard>
          )}
        </div>
      )}

      {tab === 'pengguna' && can('pengaturan', 'manage') && (
        <div className="space-y-4">
          {createUserOpen && (
            <GlassCard className="p-5 border border-sky-200 dark:border-sky-800 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <UserPlus className="w-4 h-4 text-[#0284C7]" />
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">Buat Akun Pengguna Langsung (Super Admin)</h3>
                </div>
                <button
                  type="button"
                  onClick={() => setCreateUserOpen(false)}
                  aria-label="Tutup form buat akun"
                  className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <form onSubmit={handleCreateUser} className="space-y-3 text-xs">
                <div>
                  <label className="block font-semibold mb-1">Mode Pembuatan &amp; Penautan Personel</label>
                  <select
                    value={userForm.linkMode}
                    onChange={(e) =>
                      setUserForm({
                        ...userForm,
                        linkMode: e.target.value as 'create_both' | 'link_existing' | 'operational_only',
                      })
                    }
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                  >
                    <option value="create_both">Buat Akun + Profil Personel Baru Sekaligus</option>
                    <option value="link_existing">Tautkan ke Data Personel yang Sudah Ada</option>
                    <option value="operational_only">Akun Operasional Saja (Tanpa Data Personel)</option>
                  </select>
                </div>

                {userForm.linkMode === 'link_existing' && (
                  <div className="space-y-2 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 p-3">
                    <div>
                      <label className="block font-semibold mb-1">Pilih Personel *</label>
                      <select
                        required
                        value={userForm.personnelId}
                        onChange={(e) => {
                          const pid = e.target.value;
                          const match = personnelList.find((p) => p.id === pid);
                          setUserForm({
                            ...userForm,
                            personnelId: pid,
                            fullName: match?.fullName || userForm.fullName,
                            provinceCode: match?.provinceCode || userForm.provinceCode,
                          });
                        }}
                        className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                      >
                        <option value="">Pilih personel...</option>
                        {personnelList.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.memberNumber ? `${p.memberNumber} — ` : ''}{p.fullName} ({p.provinceName})
                          </option>
                        ))}
                      </select>
                    </div>
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={userForm.allowMultipleAccounts}
                        onChange={(e) => setUserForm({ ...userForm, allowMultipleAccounts: e.target.checked })}
                      />
                      <span>Izinkan multi-akun aktif untuk personel ini (tercatat di Audit Log)</span>
                    </label>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-semibold mb-1">
                      Nama Lengkap {userForm.linkMode === 'link_existing' ? '(Opsional, default nama personel)' : '*'}
                    </label>
                    <input
                      required={userForm.linkMode !== 'link_existing'}
                      value={userForm.fullName}
                      onChange={(e) => setUserForm({ ...userForm, fullName: e.target.value })}
                      className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Email *</label>
                    <input
                      type="email"
                      required
                      value={userForm.email}
                      onChange={(e) => setUserForm({ ...userForm, email: e.target.value })}
                      className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block font-semibold mb-1">Kata Sandi Awal *</label>
                    <input
                      type="password"
                      required
                      minLength={8}
                      value={userForm.password}
                      onChange={(e) => setUserForm({ ...userForm, password: e.target.value })}
                      className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Role</label>
                    <select
                      value={userForm.role}
                      onChange={(e) => setUserForm({ ...userForm, role: e.target.value as RoleCode })}
                      className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                    >
                      {Object.entries(ROLE_LABELS)
                        .filter(([k]) => user?.role === 'super_admin' || k !== 'super_admin')
                        .map(([k, lbl]) => (
                          <option key={k} value={k}>{lbl}</option>
                        ))}
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Provinsi</label>
                    <select
                      value={userForm.provinceCode}
                      onChange={(e) => setUserForm({ ...userForm, provinceCode: e.target.value })}
                      className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                    >
                      {INDONESIA_PROVINCES.map((p) => (
                        <option key={p.code} value={p.code}>{p.name}</option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block font-semibold mb-1">Bidang Tugas (6 Bidang Resmi Nasional)</label>
                  <select
                    value={userForm.bidang}
                    onChange={(e) => setUserForm({ ...userForm, bidang: e.target.value })}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                  >
                    <option value="Umum">Umum / Lintas Bidang</option>
                    {OFFICIAL_BIDANGS.map((b) => (
                      <option key={b.code} value={b.id}>{b.number}. {b.id}</option>
                    ))}
                  </select>
                </div>

                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setCreateUserOpen(false)}
                    className="px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 font-semibold"
                  >
                    Batal
                  </button>
                  <button type="submit" className="px-4 py-2 rounded-xl bg-[#0284C7] text-white font-semibold">
                    Buat Akun
                  </button>
                </div>
              </form>
            </GlassCard>
          )}

          {userSessionsModal && (
            <GlassCard className="p-5 border border-sky-200 dark:border-sky-800 space-y-3 text-xs">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                    Sesi Aktif: {userSessionsModal.user.full_name}
                  </h3>
                  <p className="text-slate-500">{userSessionsModal.user.email}</p>
                </div>
                <button
                  type="button"
                  onClick={() => setUserSessionsModal(null)}
                  className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700"
                  aria-label="Tutup daftar sesi pengguna"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              {userSessionsModal.sessions.length === 0 ? (
                <p className="text-slate-500 py-2">Pengguna ini tidak memiliki sesi login aktif saat ini.</p>
              ) : (
                <div className="divide-y divide-slate-200/70 dark:divide-slate-800">
                  {userSessionsModal.sessions.map((s) => (
                    <div key={s.id} className="py-2 space-y-0.5">
                      <p className="font-semibold text-slate-900 dark:text-white">{s.device_label}</p>
                      <p className="font-mono text-[11px] text-slate-500 tabular-nums">
                        IP: {s.ip_address} · Terakhir aktif: {formatTanggalIndonesia(s.last_seen_at, true)} · Kedaluwarsa: {formatTanggalIndonesia(s.expires_at, true)}
                      </p>
                    </div>
                  ))}
                </div>
              )}
              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setUserSessionsModal(null)}
                  className="px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 font-semibold"
                >
                  Tutup
                </button>
                {userSessionsModal.sessions.length > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      setConfirmForceLogoutUser({
                        id: userSessionsModal.user.id,
                        name: userSessionsModal.user.full_name,
                      })
                    }
                    className="px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-semibold"
                  >
                    Putus Semua Sesi
                  </button>
                )}
              </div>
            </GlassCard>
          )}

          {roleTpaTarget && (
            <GlassCard className="p-5 border border-sky-200 dark:border-sky-800 space-y-3 text-xs">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                    Ajukan Perubahan / Elevasi Peran (Persetujuan 2 Orang)
                  </h3>
                  <p className="text-slate-500 mt-0.5">
                    {roleTpaTarget.fullName} ({roleTpaTarget.email}) · Peran saat ini:{' '}
                    <strong>{ROLE_LABELS[roleTpaTarget.currentRole]}</strong>
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setRoleTpaTarget(null)}
                  className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700"
                  aria-label="Tutup form perubahan peran 2 orang"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <form onSubmit={handleSubmitRoleTpa} className="space-y-3">
                <div>
                  <label className="block font-semibold mb-1">Target Peran Baru *</label>
                  <select
                    value={roleTpaNextRole}
                    onChange={(e) => setRoleTpaNextRole(e.target.value as RoleCode)}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                  >
                    {Object.entries(ROLE_LABELS)
                      .filter(([k]) => user?.role === 'super_admin' || k !== 'super_admin')
                      .map(([k, lbl]) => (
                        <option key={k} value={k}>
                          {lbl}
                        </option>
                      ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold mb-1">Alasan / Dasar SK Perubahan Peran (min. 8 karakter) *</label>
                  <textarea
                    rows={3}
                    required
                    minLength={8}
                    value={roleTpaReason}
                    onChange={(e) => setRoleTpaReason(e.target.value)}
                    placeholder="Contoh: Penetapan SK koordinator wilayah / rotasi amanah periode berjalan..."
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                  />
                </div>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setRoleTpaTarget(null)}
                    className="px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 font-semibold"
                  >
                    Batal
                  </button>
                  <button
                    type="submit"
                    disabled={submittingRoleTpa}
                    className="px-4 py-2 rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white font-semibold disabled:opacity-50"
                  >
                    {submittingRoleTpa ? 'Mengajukan...' : 'Ajukan ke Pimpinan Kedua'}
                  </button>
                </div>
              </form>
            </GlassCard>
          )}

          <GlassCard className="p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-sm font-bold">Pengelolaan Akun & Role Sistem ({users.length})</h2>
              <button
                type="button"
                onClick={() => setCreateUserOpen((prev) => !prev)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#0284C7] text-white text-xs font-semibold"
              >
                <Plus className="w-4 h-4" /> {createUserOpen ? 'Tutup Form Akun' : 'Buat Akun Langsung'}
              </button>
            </div>

          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                <tr>
                  <th className="py-2 pr-4">Nama & Email</th>
                  <th className="py-2 pr-4">Role</th>
                  <th className="py-2 pr-4">Wilayah</th>
                  <th className="py-2 pr-4">Status</th>
                  <th className="py-2 text-right">Kontrol</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/60 dark:divide-slate-800">
                {users.map((u) => (
                  <tr key={u.id}>
                    <td className="py-2.5 pr-4">
                      <p className="font-semibold text-slate-900 dark:text-white">{u.fullName}</p>
                      <p className="text-[11px] text-slate-500">{u.email}</p>
                    </td>
                    <td className="py-2.5 pr-4">{u.roleLabel}</td>
                    <td className="py-2.5 pr-4">{u.provinceName || 'Nasional'}</td>
                    <td className="py-2.5 pr-4"><StatusIndicator status={u.accountStatus} /></td>
                    <td className="py-2.5 text-right space-x-1.5 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => handleOpenUserSessions(u.id)}
                        className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold hover:border-[#0284C7]"
                      >
                        Sesi Aktif
                      </button>
                      {u.role === 'super_admin' && u.id !== user?.id && (
                        <span className="inline-flex items-center px-2.5 py-1 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-amber-700 dark:text-amber-300 text-[11px] font-semibold">
                          Dilindungi Sistem
                        </span>
                      )}
                      {u.id !== user?.id && u.role !== 'super_admin' && user?.role === 'super_admin' && (
                        <select
                          aria-label={`Ubah peran langsung ${u.fullName}`}
                          value={u.role}
                          onChange={(e) => handleDirectRoleChange(u, e.target.value as RoleCode)}
                          className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 text-[11px] font-semibold text-slate-800 dark:text-slate-100"
                        >
                          {(Object.keys(ROLE_LABELS) as RoleCode[]).map((rc) => (
                            <option key={rc} value={rc}>
                              {ROLE_LABELS[rc]}
                            </option>
                          ))}
                        </select>
                      )}
                      {u.id !== user?.id && u.role !== 'super_admin' && user?.role === 'wakil_super_admin' && (
                        <button
                          type="button"
                          onClick={() => {
                            setRoleTpaTarget({
                              id: u.id,
                              fullName: u.fullName,
                              email: u.email,
                              currentRole: u.role as RoleCode,
                            });
                            setRoleTpaNextRole(u.role as RoleCode);
                            setRoleTpaReason('');
                          }}
                          className="px-2.5 py-1 rounded-lg border border-sky-200 dark:border-sky-800 text-[#0284C7] dark:text-sky-300 font-semibold hover:bg-sky-50 dark:hover:bg-sky-950/30"
                        >
                          Ubah Peran (2 Orang)
                        </button>
                      )}
                      {u.id !== user?.id && u.role !== 'super_admin' && (
                        <button
                          type="button"
                          onClick={() =>
                            setConfirmToggleUser({
                              id: u.id,
                              name: u.fullName,
                              next: u.accountStatus === 'aktif' ? 'nonaktif' : 'aktif',
                            })
                          }
                          className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold hover:border-[#0284C7]"
                        >
                          {u.accountStatus === 'aktif' ? 'Nonaktifkan' : 'Aktifkan'}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="md:hidden divide-y divide-slate-200/70 dark:divide-slate-800 text-xs">
            {users.map((u) => (
              <div key={u.id} className="py-3 space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="font-bold text-slate-900 dark:text-white">{u.fullName}</p>
                    <p className="text-[11px] text-slate-500">{u.email}</p>
                    <p className="text-[11px] text-slate-500">{u.roleLabel} · {u.provinceName || 'Nasional'}</p>
                  </div>
                  <StatusIndicator status={u.accountStatus} />
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => handleOpenUserSessions(u.id)}
                    className="flex-1 min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 font-semibold"
                  >
                    Sesi Aktif
                  </button>
                  {u.role === 'super_admin' && u.id !== user?.id && (
                    <span className="inline-flex items-center justify-center min-h-[40px] px-3 py-2 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-amber-700 dark:text-amber-300 font-semibold">
                      Dilindungi Sistem
                    </span>
                  )}
                  {u.id !== user?.id && u.role !== 'super_admin' && user?.role === 'super_admin' && (
                    <select
                      aria-label={`Ubah peran langsung ${u.fullName}`}
                      value={u.role}
                      onChange={(e) => handleDirectRoleChange(u, e.target.value as RoleCode)}
                      className="w-full min-h-[40px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-semibold"
                    >
                      {(Object.keys(ROLE_LABELS) as RoleCode[]).map((rc) => (
                        <option key={rc} value={rc}>
                          Peran: {ROLE_LABELS[rc]}
                        </option>
                      ))}
                    </select>
                  )}
                  {u.id !== user?.id && u.role !== 'super_admin' && user?.role === 'wakil_super_admin' && (
                    <button
                      type="button"
                      onClick={() => {
                        setRoleTpaTarget({
                          id: u.id,
                          fullName: u.fullName,
                          email: u.email,
                          currentRole: u.role as RoleCode,
                        });
                        setRoleTpaNextRole(u.role as RoleCode);
                        setRoleTpaReason('');
                      }}
                      className="flex-1 min-h-[40px] px-3 py-2 rounded-xl border border-sky-200 dark:border-sky-800 text-[#0284C7] dark:text-sky-300 font-semibold"
                    >
                      Ubah Peran (2 Orang)
                    </button>
                  )}
                  {u.id !== user?.id && u.role !== 'super_admin' && (
                    <button
                      type="button"
                      onClick={() =>
                        setConfirmToggleUser({
                          id: u.id,
                          name: u.fullName,
                          next: u.accountStatus === 'aktif' ? 'nonaktif' : 'aktif',
                        })
                      }
                      className="flex-1 min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 font-semibold"
                    >
                      {u.accountStatus === 'aktif' ? 'Nonaktifkan' : 'Aktifkan'}
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </GlassCard>
        </div>
      )}

      {tab === 'rbac' && (
        <div className="space-y-6">
          {['super_admin', 'wakil_super_admin', 'penanggung_jawab'].includes(user?.role || '') && (
            <div className="space-y-4">
              <GlassCard className="p-5 space-y-4 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                      <ShieldAlert className="w-4 h-4 text-[#0284C7]" /> Tinjauan Hak Akses Berkala (Access Review) &amp; Retensi Alumni
                    </h2>
                    <p className="text-slate-500 mt-0.5">
                      Pantau akun hak istimewa tinggi, akun pasif lebih dari 30 hari, jendela retensi alumni 30 hari, serta penangguhan darurat.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={loadAccessReview}
                    disabled={accessReviewLoading}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold hover:border-[#0284C7]"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${accessReviewLoading ? 'animate-spin' : ''}`} /> Muat Ulang
                  </button>
                </div>

                {accessReviewData?.summary && (
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 tabular-nums">
                    <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3">
                      <p className="text-slate-500">Total Akun</p>
                      <p className="text-lg font-bold font-mono">{accessReviewData.summary.totalUsers}</p>
                    </div>
                    <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3">
                      <p className="text-slate-500">Hak Istimewa Tinggi</p>
                      <p className="text-lg font-bold font-mono text-[#0284C7]">{accessReviewData.summary.highPrivilegeCount}</p>
                    </div>
                    <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3">
                      <p className="text-slate-500">Pasif &gt; 30 Hari</p>
                      <p className="text-lg font-bold font-mono text-amber-600">{accessReviewData.summary.inactive30dCount}</p>
                    </div>
                    <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3">
                      <p className="text-slate-500">Izin Sementara Aktif</p>
                      <p className="text-lg font-bold font-mono text-emerald-600">{accessReviewData.summary.activeTemporaryPermissions}</p>
                    </div>
                    <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3">
                      <p className="text-slate-500">Retensi Alumni</p>
                      <p className="text-lg font-bold font-mono">{accessReviewData.summary.alumniRetentionDays} Hari</p>
                    </div>
                  </div>
                )}

                {suspendTarget && (
                  <form onSubmit={handleEmergencySuspend} className="rounded-xl border border-rose-300 dark:border-rose-800 bg-rose-50/70 dark:bg-rose-950/30 p-4 space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="font-bold text-rose-900 dark:text-rose-200">
                          Penangguhan Darurat (Emergency Suspend): {suspendTarget.fullName} ({suspendTarget.email})
                        </p>
                        <p className="text-rose-800 dark:text-rose-300">Seluruh sesi aktif pengguna akan langsung dihentikan seketika.</p>
                      </div>
                      <button type="button" onClick={() => setSuspendTarget(null)} className="p-1 rounded-lg border border-rose-300">
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                    <textarea
                      rows={2}
                      required
                      minLength={6}
                      value={suspendReason}
                      onChange={(e) => setSuspendReason(e.target.value)}
                      placeholder="Tuliskan alasan darurat keamanan/tata kelola (minimal 6 karakter)..."
                      className="w-full rounded-xl border border-rose-300 dark:border-rose-800 bg-white dark:bg-slate-950 px-3 py-2"
                    />
                    <div className="flex justify-end gap-2">
                      <button type="button" onClick={() => setSuspendTarget(null)} className="px-3 py-1.5 rounded-lg border border-slate-300 font-semibold">
                        Batal
                      </button>
                      <button type="submit" disabled={submittingSuspend} className="px-4 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-semibold disabled:opacity-50">
                        {submittingSuspend ? 'Memproses...' : 'Tangguhkan Darurat'}
                      </button>
                    </div>
                  </form>
                )}

                {Array.isArray(accessReviewData?.users) && (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                        <tr>
                          <th className="py-2 pr-3">Pengguna</th>
                          <th className="py-2 pr-3">Peran &amp; Wilayah</th>
                          <th className="py-2 pr-3">Status &amp; Tinjauan Terakhir</th>
                          <th className="py-2 text-right">Aksi Tata Kelola</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200/60 dark:divide-slate-800">
                        {accessReviewData.users
                          .filter((u: any) => u.isHighPrivilege || u.isInactive30d || u.role === 'alumni')
                          .slice(0, 15)
                          .map((u: any) => (
                            <tr key={u.id}>
                              <td className="py-2.5 pr-3">
                                <p className="font-semibold text-slate-900 dark:text-white">{u.fullName}</p>
                                <p className="text-[11px] text-slate-500">{u.email}</p>
                              </td>
                              <td className="py-2.5 pr-3">
                                <p>{u.roleLabel}</p>
                                <p className="text-[11px] text-slate-500">{u.provinceName || 'Nasional'}</p>
                              </td>
                              <td className="py-2.5 pr-3 space-y-1">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <StatusIndicator status={u.accountStatus} />
                                  {u.isInactive30d && <Badge tone="amber">Pasif &gt;30h</Badge>}
                                </div>
                                <p className="text-[11px] text-slate-500 tabular-nums">
                                  Review: {u.lastAccessReviewAt ? formatTanggalIndonesia(u.lastAccessReviewAt) : 'Belum pernah'}
                                </p>
                              </td>
                              <td className="py-2.5 text-right space-x-1.5 whitespace-nowrap">
                                {user?.role === 'super_admin' && (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() => handleAckAccessReview(u.id, u.fullName)}
                                      className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold hover:border-[#0284C7]"
                                    >
                                      Konfirmasi Tinjauan
                                    </button>
                                    {u.id !== user.id && u.role !== 'super_admin' && u.accountStatus === 'aktif' && (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setSuspendTarget({ id: u.id, fullName: u.fullName, email: u.email });
                                          setSuspendReason('');
                                        }}
                                        className="px-2.5 py-1 rounded-lg border border-rose-200 dark:border-rose-900 text-rose-600 font-semibold hover:bg-rose-50"
                                      >
                                        Suspend Darurat
                                      </button>
                                    )}
                                  </>
                                )}
                              </td>
                            </tr>
                          ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </GlassCard>

              <GlassCard className="p-5 space-y-4 text-xs">
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                    Otoritas Sementara Berjangka Waktu (Temporary Permissions)
                  </h3>
                  <p className="text-slate-500 mt-0.5">
                    Berikan izin granular sementara dengan batas jam otomatis dan alasan wajib tanpa mengubah peran permanen.
                  </p>
                </div>

                {user?.role === 'super_admin' && (
                  <form onSubmit={handleGrantTempPerm} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 p-3.5">
                    <select
                      required
                      value={tempPermForm.userId}
                      onChange={(e) => setTempPermForm({ ...tempPermForm, userId: e.target.value })}
                      className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                    >
                      <option value="">Pilih Pengguna...</option>
                      {(accessReviewData?.users || []).map((u: any) => (
                        <option key={u.id} value={u.id}>
                          {u.fullName} ({u.roleLabel})
                        </option>
                      ))}
                    </select>
                    <select
                      value={tempPermForm.module}
                      onChange={(e) => setTempPermForm({ ...tempPermForm, module: e.target.value })}
                      className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                    >
                      {(Object.keys(MODULE_LABELS) as ModuleCode[]).map((m) => (
                        <option key={m} value={m}>{MODULE_LABELS[m]}</option>
                      ))}
                    </select>
                    <select
                      value={tempPermForm.action}
                      onChange={(e) => setTempPermForm({ ...tempPermForm, action: e.target.value })}
                      className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                    >
                      {['view', 'review', 'approve', 'create', 'edit', 'publish', 'export', 'manage'].map((a) => (
                        <option key={a} value={a}>{a}</option>
                      ))}
                    </select>
                    <input
                      type="number"
                      min={1}
                      max={720}
                      value={tempPermForm.durationHours}
                      onChange={(e) => setTempPermForm({ ...tempPermForm, durationHours: Number(e.target.value) })}
                      placeholder="Durasi (jam)"
                      className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 tabular-nums"
                    />
                    <button
                      type="submit"
                      disabled={submittingTempPerm}
                      className="px-3 py-2 rounded-xl bg-[#0284C7] text-white font-semibold disabled:opacity-50"
                    >
                      {submittingTempPerm ? 'Menyimpan...' : 'Berikan Izin Sementara'}
                    </button>
                    <input
                      required
                      minLength={6}
                      value={tempPermForm.reason}
                      onChange={(e) => setTempPermForm({ ...tempPermForm, reason: e.target.value })}
                      placeholder="Alasan / dasar pemberian otoritas sementara (min. 6 karakter)..."
                      className="sm:col-span-2 lg:col-span-5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                    />
                  </form>
                )}

                {Array.isArray(accessReviewData?.temporaryPermissions) && accessReviewData.temporaryPermissions.length > 0 && (
                  <div className="divide-y divide-slate-200/60 dark:divide-slate-800">
                    {accessReviewData.temporaryPermissions.map((tp: any) => (
                      <div key={tp.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <p className="font-semibold text-slate-900 dark:text-white">
                            {tp.userName} · <code className="font-mono text-[#0284C7]">{tp.module}.{tp.action}</code>
                          </p>
                          <p className="text-slate-500">
                            {tp.reason} · Berlaku s.d. {formatTanggalIndonesia(tp.expiresAt, true)} · Oleh {tp.grantedByName}
                          </p>
                        </div>
                        <div className="flex items-center gap-2">
                          <Badge tone={tp.isActive ? 'emerald' : 'neutral'}>{tp.isActive ? 'Aktif' : 'Berakhir/Dicabut'}</Badge>
                          {tp.isActive && user?.role === 'super_admin' && (
                            <button
                              type="button"
                              onClick={() => handleRevokeTempPerm(tp.id)}
                              className="px-2.5 py-1 rounded-lg border border-rose-200 text-rose-600 font-semibold"
                            >
                              Cabut
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </GlassCard>
            </div>
          )}

          <GlassCard className="p-5 space-y-3">
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">Matriks Peran & Hak Akses RBAC Nasional</h2>
              <p className="text-xs text-slate-500">
                Menampilkan hak akses dasar setiap peran pada 22 modul SATU DPBI. Perubahan otoritas sementara dapat diberikan melalui Delegasi di halaman Organisasi.
              </p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-[11px]">
                <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <tr>
                    <th className="py-2 pr-3">Modul</th>
                    {(Object.keys(ROLE_LABELS) as RoleCode[]).map((rc) => (
                      <th key={rc} className="py-2 px-2 whitespace-nowrap">{ROLE_LABELS[rc].split(' ')[0]}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/60 dark:divide-slate-800">
                  {(Object.keys(MODULE_LABELS) as ModuleCode[]).map((mod) => (
                    <tr key={mod}>
                      <td className="py-2 pr-3 font-semibold text-slate-800 dark:text-slate-200 whitespace-nowrap">{MODULE_LABELS[mod]}</td>
                      {(Object.keys(ROLE_LABELS) as RoleCode[]).map((rc) => {
                        const acts = BASE_ROLE_PERMISSIONS[rc]?.[mod] || [];
                        return (
                          <td key={rc} className="py-2 px-2 font-mono text-slate-600 dark:text-slate-400">
                            {acts.length > 0 ? acts.slice(0, 3).join(', ') + (acts.length > 3 ? `+${acts.length - 3}` : '') : '—'}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </GlassCard>
        </div>
      )}

      {tab === 'sistem' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <GlassCard className="p-5 space-y-4 text-xs">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Building2 className="w-4 h-4 text-[#0284C7]" /> Pengaturan Organisasi & Kebijakan Sesi
            </h2>
            <form onSubmit={handleSaveSystemConfig} className="space-y-3">
              <div>
                <label className="block font-semibold mb-1">Nama Organisasi Resmi</label>
                <input
                  disabled
                  readOnly
                  value="Duta Pelajar Berbudaya Indonesia (DPBI)"
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-800/60 px-3 py-2 text-slate-500"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold mb-1">Masa Berlaku Sesi (Jam)</label>
                  <input
                    type="number"
                    min={1}
                    max={24}
                    disabled={!can('sistem', 'configure')}
                    value={config.settings.session_ttl_hours || '12'}
                    onChange={(e) => setConfig({ ...config, settings: { ...config.settings, session_ttl_hours: e.target.value } })}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 tabular-nums"
                  />
                  <p className="text-[11px] text-slate-500 mt-1">Maksimal 24 jam (batas keamanan organisasi).</p>
                </div>
                <div>
                  <label className="block font-semibold mb-1">Batas Tidak Aktif / Idle (Menit)</label>
                  <input
                    type="number"
                    min={5}
                    max={480}
                    disabled={!can('sistem', 'configure')}
                    value={config.settings.idle_timeout_minutes || '45'}
                    onChange={(e) => setConfig({ ...config, settings: { ...config.settings, idle_timeout_minutes: e.target.value } })}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 tabular-nums"
                  />
                </div>
              </div>
              <div>
                <label className="block font-semibold mb-1">Statistik Ringkas Portal Publik</label>
                <select
                  disabled={!can('sistem', 'configure')}
                  value={config.settings.public_stats_approved || 'true'}
                  onChange={(e) => setConfig({ ...config, settings: { ...config.settings, public_stats_approved: e.target.value } })}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                >
                  <option value="true">Disetujui Tampil di Halaman Publik</option>
                  <option value="false">Disembunyikan (Khusus Internal)</option>
                </select>
              </div>
              <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-3">
                <p className="font-bold text-slate-900 dark:text-white">Kebijakan Onboarding &amp; Undangan Duta</p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-semibold mb-1">Masa Berlaku Undangan (Jam)</label>
                    <input
                      type="number"
                      min={12}
                      max={336}
                      disabled={!can('sistem', 'configure')}
                      value={config.settings.invite_expiry_hours || '72'}
                      onChange={(e) => setConfig({ ...config, settings: { ...config.settings, invite_expiry_hours: e.target.value } })}
                      className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 tabular-nums"
                    />
                    <p className="text-[11px] text-slate-500 mt-1">Rentang 12–336 jam (default 72 jam).</p>
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Persetujuan Otomatis Duta</label>
                    <select
                      disabled={!can('sistem', 'configure')}
                      value={config.settings.duta_auto_approve || 'false'}
                      onChange={(e) => setConfig({ ...config, settings: { ...config.settings, duta_auto_approve: e.target.value } })}
                      className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                    >
                      <option value="false">Nonaktif (Verifikasi Manual)</option>
                      <option value="true">Aktif Jika Berkas Lengkap</option>
                    </select>
                  </div>
                </div>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    disabled={!can('sistem', 'configure')}
                    checked={(config.settings.require_sekretariat_duta_review ?? 'true') === 'true'}
                    onChange={(e) =>
                      setConfig({
                        ...config,
                        settings: { ...config.settings, require_sekretariat_duta_review: e.target.checked ? 'true' : 'false' },
                      })
                    }
                  />
                  <span>Wajib verifikasi Sekretariat Nasional sebelum undangan Duta diterbitkan</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer pt-1">
                  <input
                    type="checkbox"
                    disabled={!can('sistem', 'configure')}
                    checked={(config.settings.otp_required ?? 'true') !== 'false'}
                    onChange={(e) =>
                      setConfig({
                        ...config,
                        settings: { ...config.settings, otp_required: e.target.checked ? 'true' : 'false' },
                      })
                    }
                  />
                  <span>Wajibkan verifikasi OTP Email 2-Langkah setiap pengguna masuk ke portal</span>
                </label>
              </div>
              {(() => {
                const defaultMapColors = { aktif: '#0284C7', dalam_pembinaan: '#F59E0B', belum_terbentuk: '#CBD5E1' };
                let parsedMapColors = defaultMapColors;
                try {
                  if (config.settings.map_category_colors) {
                    const obj = JSON.parse(config.settings.map_category_colors);
                    parsedMapColors = {
                      aktif: /^#[0-9A-Fa-f]{6}$/.test(String(obj?.aktif || '')) ? obj.aktif : defaultMapColors.aktif,
                      dalam_pembinaan: /^#[0-9A-Fa-f]{6}$/.test(String(obj?.dalam_pembinaan || '')) ? obj.dalam_pembinaan : defaultMapColors.dalam_pembinaan,
                      belum_terbentuk: /^#[0-9A-Fa-f]{6}$/.test(String(obj?.belum_terbentuk || '')) ? obj.belum_terbentuk : defaultMapColors.belum_terbentuk,
                    };
                  }
                } catch {
                  parsedMapColors = defaultMapColors;
                }
                const setColor = (key: keyof typeof defaultMapColors, hex: string) => {
                  const next = { ...parsedMapColors, [key]: hex };
                  setConfig({
                    ...config,
                    settings: { ...config.settings, map_category_colors: JSON.stringify(next) },
                  });
                };
                return (
                  <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <p className="font-bold text-slate-900 dark:text-white">Warna Kategori Peta Provinsi (Portal Publik)</p>
                      {can('sistem', 'configure') && (
                        <button
                          type="button"
                          onClick={() =>
                            setConfig({
                              ...config,
                              settings: { ...config.settings, map_category_colors: JSON.stringify(defaultMapColors) },
                            })
                          }
                          className="text-[11px] text-[#0284C7] font-semibold hover:underline"
                        >
                          Reset Default
                        </button>
                      )}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                      {[
                        { key: 'aktif' as const, label: 'Chapter Aktif' },
                        { key: 'dalam_pembinaan' as const, label: 'Dalam Pembinaan' },
                        { key: 'belum_terbentuk' as const, label: 'Belum Terbentuk' },
                      ].map((item) => (
                        <div key={item.key} className="rounded-xl border border-slate-200 dark:border-slate-800 p-2.5 flex items-center gap-2.5">
                          <input
                            type="color"
                            aria-label={`Warna ${item.label}`}
                            disabled={!can('sistem', 'configure')}
                            value={parsedMapColors[item.key]}
                            onChange={(e) => setColor(item.key, e.target.value)}
                            className="w-8 h-8 rounded border-0 bg-transparent cursor-pointer shrink-0"
                          />
                          <div className="min-w-0">
                            <p className="font-semibold text-slate-800 dark:text-slate-200">{item.label}</p>
                            <p className="font-mono text-[10px] text-slate-500 uppercase">{parsedMapColors[item.key]}</p>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })()}
              {can('sistem', 'configure') && (
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => navigate('/sistem')}
                    className="text-[#0284C7] font-semibold hover:underline"
                  >
                    Buka Pusat Kendali Sistem & Backup
                  </button>
                  <button type="submit" className="px-4 py-2 rounded-xl bg-[#0284C7] text-white font-semibold">
                    Simpan Konfigurasi
                  </button>
                </div>
              )}
            </form>
          </GlassCard>

          <GlassCard className="p-5 space-y-3 text-xs">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Hash className="w-4 h-4 text-[#0284C7]" /> Penomoran Dokumen Atomik Berjalan
            </h2>
            <p className="text-slate-500">
              Format standar nasional: <code className="font-mono text-[#0284C7]">DPBI/[KATEGORI]/[TAHUN]/[URUTAN]</code>. Urutan dijamin unik secara transaksional di database.
            </p>
            <div className="divide-y divide-slate-200/60 dark:divide-slate-800 tabular-nums">
              {config.sequences.map((seq, idx) => (
                <div key={`${seq.category}-${seq.year}-${idx}`} className="py-2 flex items-center justify-between">
                  <span className="font-mono font-semibold text-slate-800 dark:text-slate-200">
                    DPBI/{seq.category}/{seq.year}/XXXX
                  </span>
                  <span className="font-mono text-[#0284C7]">Urutan Terakhir: {String(seq.last_seq).padStart(4, '0')}</span>
                </div>
              ))}
            </div>
          </GlassCard>
        </div>
      )}

      {tab === 'cms' && canManageCms && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
            {[
              { id: 'banner' as const, label: 'Banner Header 4:1' },
              { id: 'konten' as const, label: `Konten Website (${cmsContents.length})` },
              { id: 'bantuan' as const, label: `Pusat Bantuan (${helpArticles.length})` },
              { id: 'berita' as const, label: `Berita & Kabar (${blogPosts.length})` },
              { id: 'galeri' as const, label: `Galeri Terkurasi (${galleryItems.length})` },
              { id: 'formulir' as const, label: `Formulir Dinamis (${dynamicForms.length})` },
              { id: 'mitra' as const, label: `Kemitraan (${partnerProposals.length})` },
              { id: 'faq' as const, label: `Kandidat FAQ (${faqCandidates.length})` },
            ].map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setCmsSubTab(item.id)}
                className={`motion-cta px-3.5 py-2 rounded-xl text-xs font-semibold transition-colors ${
                  cmsSubTab === item.id
                    ? 'bg-[#0284C7] text-white shadow-xs'
                    : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:border-[#0284C7]'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          {cmsSubTab === 'banner' && <BannerManager />}

          {cmsSubTab === 'konten' && (
            <div className="space-y-4">
              {cmsPreviewOpen && (() => {
                const getSec = (k: string) => cmsContents.find((item) => item.key === k);
                const heroHeadline = getSec('hero_headline');
                const heroSub = getSec('hero_subtitle');
                const servicesOverview = getSec('services_overview');
                const accessGuide = getSec('access_guide');
                const about = getSec('about_dpbi');
                const footerCp = getSec('footer_copyright');
                const seoMeta = getSec('seo_meta');
                const faqPub = getSec('faq_public');
                return (
                  <GlassCard className="p-5 border border-sky-200 dark:border-sky-800 space-y-4 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                        Pratinjau Langsung Konten Website Publik (Draf CMS)
                      </h3>
                      <button
                        type="button"
                        onClick={() => setCmsPreviewOpen(false)}
                        className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold"
                      >
                        Tutup Pratinjau
                      </button>
                    </div>
                    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/70 p-4 space-y-2">
                      <p className="text-[11px] font-semibold uppercase tracking-wider text-[#0284C7]">Hero Halaman Depan (/)</p>
                      <h4 className="font-display text-xl font-bold text-slate-900 dark:text-white">
                        {heroHeadline?.title || 'Berbudaya, Bergerak, dan Berdampak Untuk Negeri.'}
                      </h4>
                      <p className="text-slate-600 dark:text-slate-300 leading-relaxed">{heroSub?.body || '—'}</p>
                      <span className="inline-block px-3.5 py-2 rounded-xl bg-[#0284C7] text-white font-semibold">
                        {heroHeadline?.body || 'Lihat Persebaran Wilayah'}
                      </span>
                    </div>
                    {servicesOverview && (
                      <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-1.5">
                        <p className="font-bold text-slate-900 dark:text-white">{servicesOverview.title}</p>
                        <p className="text-slate-600 dark:text-slate-300 whitespace-pre-line">{servicesOverview.body}</p>
                      </div>
                    )}
                    {accessGuide && (
                      <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-1.5">
                        <p className="font-bold text-slate-900 dark:text-white">{accessGuide.title}</p>
                        <p className="text-slate-600 dark:text-slate-300 whitespace-pre-line">{accessGuide.body}</p>
                      </div>
                    )}
                    <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-1.5">
                      <p className="font-bold text-slate-900 dark:text-white">{about?.title || 'Tentang DPBI'}</p>
                      <p className="text-slate-600 dark:text-slate-300 whitespace-pre-line">{about?.body || '—'}</p>
                    </div>
                    {faqPub && (
                      <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-1.5">
                        <p className="font-bold text-slate-900 dark:text-white">{faqPub.title}</p>
                        <p className="text-slate-600 dark:text-slate-300 whitespace-pre-line">{faqPub.body}</p>
                      </div>
                    )}
                    <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-1">
                      <p className="font-semibold text-slate-900 dark:text-white">SEO Meta Title &amp; Description</p>
                      <p className="font-mono text-[11px] text-[#0284C7]">{seoMeta?.title || '—'}</p>
                      <p className="text-slate-600 dark:text-slate-300">{seoMeta?.body || '—'}</p>
                    </div>
                    <div className="text-[11px] text-slate-500">
                      <p className="font-semibold text-slate-800 dark:text-slate-200">{footerCp?.title || 'Duta Pelajar Berbudaya Indonesia (DPBI)'}</p>
                      <p>{footerCp?.body || 'Portal resmi administrasi dan koordinasi program.'}</p>
                    </div>
                  </GlassCard>
                );
              })()}

              {cmsHistoryTarget && (
                <GlassCard className="p-5 border border-sky-200 dark:border-sky-800 space-y-3 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                        Riwayat Versi Konten — {cmsHistoryTarget.key}
                      </h3>
                      <p className="text-slate-500">Pulihkan revisi sebelumnya tanpa kehilangan jejak audit.</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setCmsHistoryTarget(null)}
                      className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700"
                      aria-label="Tutup riwayat versi CMS"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                  {cmsHistoryLoading ? (
                    <LoadingSkeleton rows={3} />
                  ) : cmsHistoryItems.length === 0 ? (
                    <p className="text-slate-500 py-3">Belum ada riwayat perubahan tersimpan untuk bagian ini.</p>
                  ) : (
                    <div className="space-y-2.5 max-h-80 overflow-y-auto pr-1">
                      {cmsHistoryItems.map((rev) => (
                        <div key={rev.id} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-3.5 space-y-2">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <span className="font-bold text-slate-900 dark:text-white">{rev.title}</span>
                              <Badge tone="neutral">{rev.status}</Badge>
                            </div>
                            <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                              {formatTanggalIndonesia(rev.createdAt, true)} · {rev.changedBy}
                            </span>
                          </div>
                          <p className="text-slate-600 dark:text-slate-300 whitespace-pre-line line-clamp-3">{rev.body}</p>
                          <div className="flex justify-end">
                            <button
                              type="button"
                              disabled={restoringHistoryId === rev.id}
                              onClick={() => handleRestoreCmsVersion(rev.id)}
                              className="px-3 py-1.5 rounded-lg border border-[#0284C7] text-[#0284C7] font-semibold hover:bg-sky-50 disabled:opacity-50"
                            >
                              {restoringHistoryId === rev.id ? 'Memulihkan...' : 'Pulihkan Versi Ini'}
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </GlassCard>
              )}

              <GlassCard className="p-5 space-y-4 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                      <Globe className="w-4 h-4 text-[#0284C7]" /> Konten Website Publik SATU DPBI
                    </h2>
                    <p className="text-slate-500 mt-0.5">
                      Perubahan pada bagian ini langsung tampil pada halaman depan (/), Tentang (/tentang), SEO meta, FAQ, dan footer Website Publik.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setCmsPreviewOpen((prev) => !prev)}
                      className="motion-cta inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold hover:border-[#0284C7]"
                    >
                      <Eye className="w-3.5 h-3.5 text-[#0284C7]" /> {cmsPreviewOpen ? 'Tutup Pratinjau' : 'Pratinjau Langsung'}
                    </button>
                    <a
                      href="/"
                      className="motion-cta px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold hover:border-[#0284C7]"
                    >
                      Lihat Halaman Depan
                    </a>
                  </div>
                </div>

                {can('sistem', 'configure') && (
                  <div className="rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 p-3.5 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <p className="font-semibold text-slate-900 dark:text-white">Visibilitas Jumlah Duta Aktif di Portal Publik</p>
                      <p className="text-slate-500">Secara default disembunyikan (nonaktif) untuk menjaga privasi dan memprioritaskan indikator cakupan wilayah.</p>
                    </div>
                    <select
                      value={config.settings.public_show_duta_count || 'false'}
                      onChange={(e) => handleTogglePublicDutaCount(e.target.value)}
                      aria-label="Visibilitas jumlah Duta di website publik"
                      className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 pl-3 pr-8 py-2 min-w-[235px] font-semibold"
                    >
                      <option value="false">Disembunyikan (Privasi Ketat)</option>
                      <option value="true">Tampilkan Jumlah Agregat Duta</option>
                    </select>
                  </div>
                )}

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  {cmsContents.map((sec) => {
                    const secStatus = (sec.status || 'terbit') as CmsContentStatus;
                    const CMS_KEY_NAMES: Record<string, string> = {
                      hero_headline: 'Hero Utama Beranda (/)',
                      hero_subtitle: 'Subjudul Beranda (/)',
                      services_overview: 'Ringkasan Layanan (/)',
                      access_guide: 'Panduan Akses Portal',
                      about_dpbi: 'Tentang DPBI (/tentang)',
                      vision_mission: 'Visi & Misi (/tentang)',
                      official_contact: 'Kontak Resmi (/tentang & Footer)',
                      social_links: 'Tautan Media Sosial',
                      footer_copyright: 'Hak Cipta & Footer Global',
                      seo_meta: 'Meta Title & Description Global',
                      faq_public: 'FAQ Publik Beranda',
                      org_profile: 'Profil Organisasi (/tentang)',
                      programs_intro: 'Pengantar Program (/program)',
                      activities_intro: 'Pengantar Kegiatan Publik',
                      regions_intro: 'Pengantar Wilayah (/wilayah)',
                      legal_privacy: 'Kebijakan Privasi (/privasi)',
                      legal_terms: 'Ketentuan Penggunaan (/ketentuan)',
                      help_contact: 'Kontak Pusat Bantuan (/bantuan)',
                    };
                    const schedLocal = sec.scheduledAt
                      ? (() => {
                          const d = new Date(sec.scheduledAt);
                          if (Number.isNaN(d.getTime())) return '';
                          const pad = (n: number) => String(n).padStart(2, '0');
                          return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
                        })()
                      : '';
                    return (
                      <div
                        key={sec.key}
                        className="motion-card rounded-xl border border-slate-200 dark:border-slate-800 bg-white/70 dark:bg-slate-900/60 p-4 space-y-2.5"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-bold text-slate-800 dark:text-slate-100">{CMS_KEY_NAMES[sec.key] || sec.key}</span>
                            <span className="font-mono text-[10px] font-semibold text-[#0284C7] bg-sky-50 dark:bg-sky-950/50 px-1.5 py-0.5 rounded">{sec.key}</span>
                            <StatusIndicator
                              status={
                                secStatus === 'terbit'
                                  ? 'aktif'
                                  : secStatus === 'terjadwal'
                                  ? 'peringatan'
                                  : secStatus === 'arsip'
                                  ? 'nonaktif'
                                  : 'draft'
                              }
                              customLabel={
                                secStatus === 'terbit'
                                  ? 'Terbit'
                                  : secStatus === 'terjadwal'
                                  ? 'Terjadwal'
                                  : secStatus === 'arsip'
                                  ? 'Diarsipkan'
                                  : 'Draft'
                              }
                            />
                          </div>
                          {sec.updatedBy && <span className="text-[11px] text-slate-400">Diperbarui: {sec.updatedBy}</span>}
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                          <div>
                            <label className="block font-semibold mb-1">Status Publikasi</label>
                            <select
                              value={secStatus}
                              onChange={(e) => {
                                const nextSt = e.target.value as CmsContentStatus;
                                setCmsContents((prev) =>
                                  prev.map((item) => (item.key === sec.key ? { ...item, status: nextSt } : item))
                                );
                              }}
                              className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                            >
                              <option value="draft">Draft (Belum Tayang)</option>
                              <option value="terbit">Terbit (Publikasi Langsung)</option>
                              <option value="terjadwal">Terjadwal</option>
                              <option value="arsip">Arsipkan</option>
                            </select>
                          </div>
                          {secStatus === 'terjadwal' && (
                            <div>
                              <label className="block font-semibold mb-1">Jadwal Tayang *</label>
                              <input
                                type="datetime-local"
                                value={schedLocal}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  const iso = val ? new Date(val).toISOString() : null;
                                  setCmsContents((prev) =>
                                    prev.map((item) => (item.key === sec.key ? { ...item, scheduledAt: iso } : item))
                                  );
                                }}
                                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 tabular-nums"
                              />
                            </div>
                          )}
                        </div>
                        <div>
                          <label className="block font-semibold mb-1">Judul Bagian</label>
                          <input
                            value={sec.title}
                            onChange={(e) =>
                              setCmsContents((prev) =>
                                prev.map((item) => (item.key === sec.key ? { ...item, title: e.target.value } : item))
                              )
                            }
                            className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                          />
                        </div>
                        <div>
                          <label className="block font-semibold mb-1">Isi Konten</label>
                          <textarea
                            rows={5}
                            value={sec.body}
                            onChange={(e) =>
                              setCmsContents((prev) =>
                                prev.map((item) => (item.key === sec.key ? { ...item, body: e.target.value } : item))
                              )
                            }
                            className="w-full min-h-[116px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 leading-relaxed"
                          />
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                          <button
                            type="button"
                            onClick={() => openCmsHistory(sec)}
                            className="motion-cta inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 font-semibold hover:border-[#0284C7]"
                          >
                            <RefreshCw className="w-3.5 h-3.5 text-[#0284C7]" /> Riwayat Versi
                          </button>
                          <button
                            type="button"
                            disabled={cmsSavingKey === sec.key}
                            onClick={() => {
                              if (secStatus === 'terbit') {
                                setConfirmPublishCms(sec);
                              } else {
                                handleSaveCmsSection(sec);
                              }
                            }}
                            className="motion-cta inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white font-semibold disabled:opacity-50"
                          >
                            <Save className="w-3.5 h-3.5" />{' '}
                            {cmsSavingKey === sec.key ? 'Menyimpan...' : secStatus === 'terbit' ? 'Publikasikan Konten' : 'Simpan Draf / Status'}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </GlassCard>
            </div>
          )}

          {cmsSubTab === 'bantuan' && (
            <div className="space-y-4">
              {articleModalOpen && (
                <GlassCard className="p-5 border border-sky-200 dark:border-sky-800 space-y-3 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                      {editingArticleId ? 'Ubah Artikel Pusat Bantuan' : 'Tambah Artikel Pusat Bantuan'}
                    </h3>
                    <button
                      type="button"
                      onClick={() => setArticleModalOpen(false)}
                      className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700"
                      aria-label="Tutup form artikel bantuan"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                  <form onSubmit={handleSaveArticle} className="space-y-3">
                    <div>
                      <label className="block font-semibold mb-1">Judul Artikel *</label>
                      <input
                        required
                        value={articleForm.title}
                        onChange={(e) => setArticleForm({ ...articleForm, title: e.target.value })}
                        className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                      />
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div>
                        <label className="block font-semibold mb-1">Kategori</label>
                        <input
                          required
                          value={articleForm.category}
                          onChange={(e) => setArticleForm({ ...articleForm, category: e.target.value })}
                          className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                        />
                      </div>
                      <div>
                        <label className="block font-semibold mb-1">Sasaran Peran</label>
                        <select
                          value={articleForm.roleTarget}
                          onChange={(e) => setArticleForm({ ...articleForm, roleTarget: e.target.value })}
                          className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                        >
                          <option value="umum">Umum & Publik</option>
                          <option value="duta">Duta</option>
                          <option value="koordinator_wilayah">Koordinator Wilayah</option>
                          <option value="pengurus_nasional">Pengurus Nasional</option>
                          <option value="alumni">Alumni</option>
                        </select>
                      </div>
                      <div>
                        <label className="block font-semibold mb-1">Urutan Tampil</label>
                        <input
                          type="number"
                          value={articleForm.sortOrder}
                          onChange={(e) => setArticleForm({ ...articleForm, sortOrder: Number(e.target.value) })}
                          className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                        />
                      </div>
                    </div>
                    <div>
                      <label className="block font-semibold mb-1">Ringkasan Singkat</label>
                      <input
                        value={articleForm.summary}
                        onChange={(e) => setArticleForm({ ...articleForm, summary: e.target.value })}
                        className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold mb-1">Isi Panduan *</label>
                      <textarea
                        rows={5}
                        required
                        value={articleForm.content}
                        onChange={(e) => setArticleForm({ ...articleForm, content: e.target.value })}
                        className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                      />
                    </div>
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={articleForm.isPublished}
                        onChange={(e) => setArticleForm({ ...articleForm, isPublished: e.target.checked })}
                      />
                      <span>Publikasikan pada halaman Pusat Bantuan (/bantuan)</span>
                    </label>
                    <div className="flex justify-end gap-2 pt-2">
                      <button
                        type="button"
                        onClick={() => setArticleModalOpen(false)}
                        className="px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 font-semibold"
                      >
                        Batal
                      </button>
                      <button type="submit" className="px-4 py-2 rounded-xl bg-[#0284C7] text-white font-semibold">
                        Simpan Artikel
                      </button>
                    </div>
                  </form>
                </GlassCard>
              )}

              <GlassCard className="p-5 space-y-4 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                      Artikel Pusat Bantuan & Panduan (/bantuan) ({helpArticles.length})
                    </h2>
                    <p className="text-slate-500">Artikel bertanda terbit akan otomatis dapat dicari oleh publik maupun pengguna portal internal.</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setEditingArticleId(null);
                      setArticleForm({
                        title: '',
                        category: 'Umum & Publik',
                        roleTarget: 'umum',
                        summary: '',
                        content: '',
                        sortOrder: (helpArticles.length + 1) * 10,
                        isPublished: true,
                      });
                      setArticleModalOpen(true);
                    }}
                    className="motion-cta inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#0284C7] text-white font-semibold"
                  >
                    <Plus className="w-4 h-4" /> Tambah Artikel Bantuan
                  </button>
                </div>

                <div className="divide-y divide-slate-200/60 dark:divide-slate-800">
                  {helpArticles.map((art) => (
                    <div key={String(art.id)} className="py-3 flex flex-wrap items-center justify-between gap-3">
                      <div className="min-w-0 max-w-2xl">
                        <p className="font-bold text-slate-900 dark:text-white">{String(art.title)}</p>
                        <p className="text-slate-500 mt-0.5">
                          {String(art.category)} · Sasaran: {String(art.role_target)} · {art.is_published ? 'Terbit' : 'Draft'}
                        </p>
                        <p className="text-slate-600 dark:text-slate-300 mt-0.5 line-clamp-1">{String(art.summary)}</p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingArticleId(String(art.id));
                            setArticleForm({
                              title: String(art.title),
                              category: String(art.category),
                              roleTarget: String(art.role_target || 'umum'),
                              summary: String(art.summary || ''),
                              content: String(art.content || ''),
                              sortOrder: Number(art.sort_order || 10),
                              isPublished: Boolean(art.is_published),
                            });
                            setArticleModalOpen(true);
                          }}
                          className="motion-cta inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold hover:border-[#0284C7]"
                        >
                          <Edit3 className="w-3.5 h-3.5" /> Ubah
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteArticle({ id: String(art.id), title: String(art.title) })}
                          className="motion-cta inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-rose-200 dark:border-rose-900 text-rose-600 dark:text-rose-400 font-semibold"
                        >
                          <Trash2 className="w-3.5 h-3.5" /> Hapus
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </GlassCard>
            </div>
          )}

          {cmsSubTab === 'berita' && <BeritaPanel posts={blogPosts} onReload={loadCmsStudioExtras} />}
          {cmsSubTab === 'galeri' && <GaleriPanel items={galleryItems} onReload={loadCmsStudioExtras} />}
          {cmsSubTab === 'formulir' && <FormulirPanel forms={dynamicForms} onReload={loadCmsStudioExtras} />}
          {cmsSubTab === 'mitra' && <MitraPanel partners={partnerProposals} onReload={loadCmsStudioExtras} />}
          {cmsSubTab === 'faq' && <FaqPanel faqs={faqCandidates} onReload={loadCmsStudioExtras} />}
        </div>
      )}

      {tab === 'integrasi' && user?.role === 'super_admin' && <ApiIntegrationCenterPage embedded />}

      <ConfirmDialog
        open={Boolean(confirmToggleUser)}
        title="Konfirmasi Perubahan Status Akun"
        message={
          confirmToggleUser
            ? `Ubah status akun ${confirmToggleUser.name} menjadi "${confirmToggleUser.next}"? Seluruh sesi aktif milik akun ini akan langsung dicabut.`
            : ''
        }
        danger={confirmToggleUser?.next === 'nonaktif'}
        confirmLabel="Ya, Terapkan"
        onConfirm={confirmStatusChange}
        onCancel={() => setConfirmToggleUser(null)}
      />

      <ConfirmDialog
        open={Boolean(confirmForceLogoutUser)}
        title="Putus Paksa Seluruh Sesi Pengguna?"
        message={
          confirmForceLogoutUser
            ? `Semua sesi login aktif milik ${confirmForceLogoutUser.name} akan langsung diakhiri di semua perangkat dan tercatat di Audit Log.`
            : ''
        }
        danger
        confirmLabel="Ya, Putus Semua Sesi"
        onConfirm={handleForceLogoutUser}
        onCancel={() => setConfirmForceLogoutUser(null)}
      />

      <ConfirmDialog
        open={Boolean(confirmDeleteArticle)}
        title="Hapus Artikel Pusat Bantuan?"
        message={
          confirmDeleteArticle
            ? `Artikel "${confirmDeleteArticle.title}" akan dihapus dari Pusat Bantuan (/bantuan).`
            : ''
        }
        danger
        confirmLabel="Ya, Hapus Artikel"
        onConfirm={() => {
          const target = confirmDeleteArticle;
          setConfirmDeleteArticle(null);
          if (target) handleDeleteArticle(target.id);
        }}
        onCancel={() => setConfirmDeleteArticle(null)}
      />

      <ConfirmDialog
        open={confirmRevokeAll}
        title="Keluar dari Seluruh Perangkat?"
        message="Tindakan ini akan menghentikan seluruh sesi aktif Anda termasuk sesi perangkat ini, dan Anda akan diminta masuk kembali."
        danger
        confirmLabel="Keluar Semua Perangkat"
        onConfirm={revokeAll}
        onCancel={() => setConfirmRevokeAll(false)}
      />

      <ConfirmDialog
        open={confirmRevokeAllTrusted}
        title="Cabut Semua Perangkat Tepercaya?"
        message="Semua browser yang sebelumnya ditandai tepercaya untuk melewati OTP Super Admin akan dicabut. Login berikutnya akan kembali meminta kode OTP 6 digit."
        danger
        confirmLabel="Ya, Cabut Semua"
        onConfirm={revokeAllTrusted}
        onCancel={() => setConfirmRevokeAllTrusted(false)}
      />

      <ConfirmDialog
        open={Boolean(confirmPublishCms)}
        title="Publikasikan Konten ke Website Publik?"
        message={
          confirmPublishCms
            ? `Konten "${confirmPublishCms.title}" (${confirmPublishCms.key}) akan langsung tayang dan terlihat oleh pengunjung portal publik SATU DPBI.`
            : ''
        }
        confirmLabel="Ya, Publikasikan"
        loading={Boolean(cmsSavingKey)}
        onConfirm={() => confirmPublishCms && handleSaveCmsSection(confirmPublishCms)}
        onCancel={() => setConfirmPublishCms(null)}
      />
    </div>
  );
}
