import React, { useEffect, useState } from 'react';
import {
  Activity,
  Building2,
  CheckCircle2,
  ClipboardCheck,
  DatabaseBackup,
  Download,
  Edit3,
  Eye,
  Globe,
  HardDrive,
  Hash,
  KeyRound,
  Laptop,
  Lock,
  Play,
  Plus,
  RefreshCw,
  Save,
  Shield,
  SlidersHorizontal,
  Trash2,
  UserCheck,
  Users,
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
  Modal,
  StatusIndicator,
} from '../components/ui/Primitives';
import { ErrorView } from '../components/ui/Feedback';
import { BannerManager } from '../components/BannerManager';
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
  initialTab?: 'storage' | 'backup' | 'kualitas' | 'kesehatan' | 'kesiapan' | 'otomatisasi' | 'audit' | 'timeline';
}) {
  const { user, can, notify, navigate, refreshSystemMeta } = useAuth();
  const [tab, setTab] = useState<
    'storage' | 'backup' | 'kualitas' | 'kesehatan' | 'kesiapan' | 'otomatisasi' | 'audit' | 'timeline'
  >(initialTab);
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [readinessData, setReadinessData] = useState<LaunchReadinessPayload | null>(null);
  const [readinessLoading, setReadinessLoading] = useState(false);
  const [riskFilter, setRiskFilter] = useState<'SEMUA' | 'BLOCKER' | 'HIGH' | 'MEDIUM' | 'LOW'>('SEMUA');
  const [resultFilter, setResultFilter] = useState<'SEMUA' | LaunchReadinessResult>('SEMUA');
  const [restoreConfirmOpen, setRestoreConfirmOpen] = useState<string | null>(null);
  const [restoreChecked, setRestoreChecked] = useState(false);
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

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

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
    try {
      const res = await apiPost<{ backupName: string }>('/api/system/backup');
      notify(`Backup ${res.backupName} berhasil dibuat & diverifikasi SHA-256.`, 'success');
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Backup gagal.', 'error');
    }
  };

  const handleValidateBackup = async (id: string) => {
    try {
      const res = await apiPost<{ valid: boolean }>(`/api/system/backup/${id}/validate`);
      notify(
        res.valid ? 'Integritas SHA-256 arsip backup VALID.' : 'Integritas arsip backup GAGAL!',
        res.valid ? 'success' : 'error'
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Validasi gagal.', 'error');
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

  const toggleJob = async (id: string) => {
    try {
      await apiPost(`/api/system/automation/${id}/toggle`);
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mengubah status otomatisasi.', 'error');
    }
  };

  const runJob = async (id: string) => {
    try {
      const res = await apiPost<{ message: string }>(`/api/system/automation/${id}/run`);
      notify(res.message, 'success');
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menjalankan otomatisasi.', 'error');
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
              v{data.version || '4.6.0'}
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
          ['otomatisasi', 'Automation Center'],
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
              <button type="button" onClick={handleBackup} className="px-4 py-2 rounded-xl bg-[#0284C7] text-white text-xs font-semibold">
                Buat Backup Sekarang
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
                    <button type="button" onClick={() => handleValidateBackup(b.id)} className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold">
                      Validasi SHA-256
                    </button>
                    <a href={apiUrl(`/api/system/backup/${b.id}/download`)} className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-sky-50 dark:bg-sky-950 text-[#0284C7] font-semibold">
                      <Download className="w-3.5 h-3.5" /> Unduh ZIP
                    </a>
                    {['super_admin', 'wakil_super_admin'].includes(user?.role || '') && (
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
                  </div>
                </div>
              ))
            )}
          </div>
        </GlassCard>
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
              <p className="font-bold text-sm mt-1">Layanan API &amp; Sesi Aktif (v{data.version || '4.6.0'})</p>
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
                  onClick={() => setMaintPreviewOpen(true)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 hover:border-[#0284C7] font-semibold"
                >
                  <Eye className="w-3.5 h-3.5 text-[#0284C7]" />
                  <span>Pratinjau Halaman 503</span>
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
        <GlassCard className="p-5 divide-y divide-slate-200/60 dark:divide-slate-800 text-xs">
          {data.automationJobs.map((j: any) => (
            <div key={j.id} className="py-3 flex flex-wrap items-center justify-between gap-4">
              <div>
                <p className="font-bold text-sm">{j.name}</p>
                <p className="text-slate-500">Jadwal: {j.schedule_label} · Terakhir: {j.last_message}</p>
              </div>
              <div className="flex items-center gap-2">
                <button type="button" onClick={() => toggleJob(j.id)} className={`px-3 py-1.5 rounded-lg font-semibold ${j.enabled ? 'bg-emerald-600 text-white' : 'bg-slate-200 dark:bg-slate-800'}`}>
                  {j.enabled ? 'Aktif' : 'Nonaktif'}
                </button>
                <button type="button" onClick={() => runJob(j.id)} className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold">
                  <Play className="w-3.5 h-3.5" /> Jalankan
                </button>
              </div>
            </div>
          ))}
        </GlassCard>
      )}

      {tab === 'audit' && (
        <GlassCard className="p-5">
          <h2 className="text-sm font-bold mb-3">Audit Log Keamanan (Tindakan Sensitif)</h2>
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                <tr>
                  <th className="py-2 pr-4">Waktu</th>
                  <th className="py-2 pr-4">Aktor</th>
                  <th className="py-2 pr-4">Aksi</th>
                  <th className="py-2 pr-4">Objek</th>
                  <th className="py-2">Keterangan</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/60 dark:divide-slate-800 tabular-nums">
                {data.auditLogs.map((a: any) => (
                  <tr key={a.id}>
                    <td className="py-2.5 pr-4 font-mono">{formatTanggalIndonesia(a.created_at, true)}</td>
                    <td className="py-2.5 pr-4">{a.actor_name} ({a.actor_role})</td>
                    <td className="py-2.5 pr-4 font-mono font-semibold text-[#0284C7]">{a.action}</td>
                    <td className="py-2.5 pr-4 font-mono">{a.target_type}:{a.target_id}</td>
                    <td className="py-2.5 text-slate-500">{a.context_note || a.outcome}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="md:hidden divide-y divide-slate-200/70 dark:divide-slate-800 text-xs tabular-nums">
            {data.auditLogs.map((a: any) => (
              <div key={a.id} className="py-3 space-y-1">
                <p className="font-mono font-semibold text-[#0284C7]">{a.action}</p>
                <p className="font-semibold text-slate-900 dark:text-white">{a.actor_name} ({a.actor_role})</p>
                <p className="text-[11px] text-slate-500">{formatTanggalIndonesia(a.created_at, true)} · {a.target_type}:{a.target_id}</p>
                {a.context_note && <p className="text-slate-600 dark:text-slate-400">{a.context_note}</p>}
              </div>
            ))}
          </div>
        </GlassCard>
      )}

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

      <Modal open={Boolean(restoreConfirmOpen)} onClose={() => setRestoreConfirmOpen(null)} title="Konfirmasi Pemulihan Database (Restore)">
        <div className="space-y-4 text-xs">
          <p className="text-slate-600 dark:text-slate-300">
            Pemulihan akan mengganti basis data aktif dengan salinan dari arsip backup setelah validasi SHA-256 berhasil. Pastikan Anda telah mengunduh backup terkini sebelum melanjutkan.
          </p>
          <label className="flex items-center gap-2 font-semibold">
            <input type="checkbox" checked={restoreChecked} onChange={(e) => setRestoreChecked(e.target.checked)} />
            <span>Saya memahami dan mengonfirmasi pemulihan database ini.</span>
          </label>
          <button
            type="button"
            disabled={!restoreChecked}
            onClick={handleRestore}
            className="px-4 py-2 rounded-xl bg-amber-600 text-white font-semibold disabled:opacity-50"
          >
            Jalankan Pemulihan
          </button>
        </div>
      </Modal>
      <ConfirmDialog
        open={maintConfirmOpen}
        title="Aktifkan Mode Pemeliharaan (HTTP 503)?"
        message="Pengguna non-Super Admin dan formulir masuk standar (/login) akan dialihkan ke halaman pemeliharaan resmi HTTP 503. Pastikan Anda mempertahankan sesi Super Admin aktif sebelum mengaktifkan lockdown."
        danger
        confirmLabel="Ya, Aktifkan Mode 503"
        onConfirm={() => handleToggleMaintenance(true, false, true)}
        onCancel={() => setMaintConfirmOpen(false)}
      />
      <Modal
        open={Boolean(tpaBackupTarget)}
        onClose={() => setTpaBackupTarget(null)}
        title="Ajukan Pemulihan Backup (Persetujuan 2 Orang)"
      >
        <form onSubmit={handleSubmitBackupTpa} className="space-y-4 text-xs">
          <div className="rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 p-3 text-amber-800 dark:text-amber-200">
            <p className="font-bold">Kontrol Tata Kelola 2 Pimpinan (Two-Person Approval)</p>
            <p className="mt-0.5">
              Permohonan restore untuk arsip <code className="font-mono font-bold">{tpaBackupTarget?.name}</code> akan dikirim ke Pusat Persetujuan agar ditinjau dan dieksekusi oleh pimpinan kedua yang berbeda.
            </p>
          </div>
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
      </Modal>
      <Modal
        open={maintPreviewOpen}
        onClose={() => setMaintPreviewOpen(false)}
        title="Pratinjau Halaman Pemeliharaan Resmi (HTTP 503)"
        maxWidth="max-w-2xl"
      >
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
      </Modal>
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
}: {
  initialTab?: 'profil' | 'keamanan' | 'sesi' | 'tampilan' | 'pengguna' | 'rbac' | 'sistem' | 'cms' | 'preferensi' | 'hak_akses' | 'organisasi';
}) {
  const mapTab = (t: typeof initialTab): 'profil' | 'keamanan' | 'sesi' | 'tampilan' | 'pengguna' | 'rbac' | 'sistem' | 'cms' => {
    if (t === 'preferensi') return 'tampilan';
    if (t === 'hak_akses') return 'rbac';
    if (t === 'organisasi') return 'sistem';
    return t;
  };
  const {
    user,
    can,
    theme,
    toggleTheme,
    notify,
    logout,
    refreshUser,
    navigate,
    preferences,
    updatePreferences,
    toggleFavoritePath,
    setTourOpen,
  } = useAuth();
  const [tab, setTab] = useState<'profil' | 'keamanan' | 'sesi' | 'tampilan' | 'pengguna' | 'rbac' | 'sistem' | 'cms'>(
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
  const [createUserOpen, setCreateUserOpen] = useState(false);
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
  const [cmsSubTab, setCmsSubTab] = useState<'banner' | 'konten' | 'bantuan'>('banner');
  const [roleTpaTarget, setRoleTpaTarget] = useState<{
    id: string;
    fullName: string;
    email: string;
    currentRole: RoleCode;
  } | null>(null);
  const [roleTpaNextRole, setRoleTpaNextRole] = useState<RoleCode>('duta');
  const [roleTpaReason, setRoleTpaReason] = useState('');
  const [submittingRoleTpa, setSubmittingRoleTpa] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const [sRes, hRes, cRes] = await Promise.all([
        apiGet<{ sessions: any[] }>('/api/auth/sessions'),
        apiGet<{ logs: any[] }>('/api/auth/login-history'),
        apiGet<{ settings: Record<string, string>; sequences: any[] }>('/api/settings/config'),
      ]);
      setSessions(sRes.sessions);
      setLoginLogs(hRes.logs);
      setConfig(cRes);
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
      }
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
          ...(config.settings.public_show_duta_count !== undefined
            ? { public_show_duta_count: config.settings.public_show_duta_count }
            : {}),
        },
      });
      notify('Konfigurasi organisasi, onboarding, dan kebijakan sesi disimpan.', 'success');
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

  if (loading) return <LoadingSkeleton rows={5} />;

  const settingsTabs = [
    { key: 'profil', label: 'Profil & Notifikasi', icon: UserCheck },
    { key: 'keamanan', label: 'Kata Sandi', icon: KeyRound },
    { key: 'sesi', label: `Sesi Aktif (${sessions.length})`, icon: Laptop },
    { key: 'tampilan', label: 'Tampilan & Preferensi', icon: SlidersHorizontal },
    ...(can('pengaturan', 'manage') ? [{ key: 'pengguna', label: `Pengguna (${users.length})`, icon: Users }] : []),
    ...(canManageCms ? [{ key: 'cms', label: 'CMS Publik', icon: Globe }] : []),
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
      <div className="flex items-center overflow-x-auto p-1 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 gap-1">
        {settingsTabs.map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.key}
              type="button"
              onClick={() => setTab(t.key as typeof tab)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                tab === t.key
                  ? 'bg-[#0284C7] text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Icon className={`w-3.5 h-3.5 ${tab === t.key ? 'text-white' : 'text-[#0284C7]'}`} /> {t.label}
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
            <h2 className="text-base font-bold text-slate-900 dark:text-white">Tema Antarmuka</h2>
            <p className="text-slate-500">
              Pilih tema yang paling nyaman digunakan dalam jangka waktu lama. Pengaturan diterapkan konsisten di seluruh halaman.
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => theme === 'dark' && toggleTheme()}
                className={`p-4 rounded-xl border text-left transition-all ${
                  theme === 'light'
                    ? 'border-[#0284C7] bg-sky-50/60 dark:bg-sky-950/30'
                    : 'border-slate-200 dark:border-slate-700'
                }`}
              >
                <p className="font-bold text-sm text-slate-900 dark:text-white">Mode Terang (Light)</p>
                <p className="text-slate-500 mt-1">Latar bersih #F8FAFC dengan permukaan putih profesional untuk pencahayaan siang hari.</p>
              </button>
              <button
                type="button"
                onClick={() => theme === 'light' && toggleTheme()}
                className={`p-4 rounded-xl border text-left transition-all ${
                  theme === 'dark'
                    ? 'border-[#0284C7] bg-sky-50/60 dark:bg-sky-950/30'
                    : 'border-slate-200 dark:border-slate-700'
                }`}
              >
                <p className="font-bold text-sm text-slate-900 dark:text-white">Mode Gelap (Dark)</p>
                <p className="text-slate-500 mt-1">Latar slate gelap kontras tinggi untuk mengurangi silau pada ruang redup.</p>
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

      {tab === 'pengguna' && can('pengaturan', 'manage') && (
        <GlassCard className="p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-sm font-bold">Pengelolaan Akun & Role Sistem ({users.length})</h2>
            <button
              type="button"
              onClick={() => setCreateUserOpen(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#0284C7] text-white text-xs font-semibold"
            >
              <Plus className="w-4 h-4" /> Buat Akun Langsung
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
                      {u.id !== user?.id && u.role !== 'super_admin' && ['super_admin', 'wakil_super_admin'].includes(user?.role || '') && (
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
                  {u.id !== user?.id && u.role !== 'super_admin' && ['super_admin', 'wakil_super_admin'].includes(user?.role || '') && (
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
      )}

      {tab === 'rbac' && (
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
                    onClick={() => setCmsPreviewOpen(true)}
                    className="motion-cta inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold hover:border-[#0284C7]"
                  >
                    <Eye className="w-3.5 h-3.5 text-[#0284C7]" /> Pratinjau Langsung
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
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-[11px] font-semibold text-[#0284C7]">{sec.key}</span>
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
                        {sec.updatedBy && (
                          <span className="text-[11px] text-slate-400">Diperbarui: {sec.updatedBy}</span>
                        )}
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
                          {cmsSavingKey === sec.key
                            ? 'Menyimpan...'
                            : secStatus === 'terbit'
                            ? 'Publikasikan Konten'
                            : 'Simpan Draf / Status'}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </GlassCard>
          )}

          {cmsSubTab === 'bantuan' && (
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
          )}
        </div>
      )}

      <Modal open={articleModalOpen} onClose={() => setArticleModalOpen(false)} title={editingArticleId ? 'Ubah Artikel Pusat Bantuan' : 'Tambah Artikel Pusat Bantuan'}>
        <form onSubmit={handleSaveArticle} className="space-y-3 text-xs">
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
          <div className="flex justify-end pt-2">
            <button type="submit" className="px-4 py-2 rounded-xl bg-[#0284C7] text-white font-semibold">
              Simpan Artikel
            </button>
          </div>
        </form>
      </Modal>

      <Modal open={createUserOpen} onClose={() => setCreateUserOpen(false)} title="Buat Akun Pengguna Langsung (Super Admin)">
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
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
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
          <div className="flex justify-end pt-2">
            <button type="submit" className="px-4 py-2 rounded-xl bg-[#0284C7] text-white font-semibold">Buat Akun</button>
          </div>
        </form>
      </Modal>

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

      <Modal
        open={Boolean(userSessionsModal)}
        onClose={() => setUserSessionsModal(null)}
        title={`Sesi Aktif: ${userSessionsModal?.user.full_name || ''}`}
        subtitle={userSessionsModal?.user.email || ''}
      >
        {userSessionsModal && (
          <div className="space-y-4 text-xs">
            {userSessionsModal.sessions.length === 0 ? (
              <p className="text-slate-500 py-4 text-center">Pengguna ini tidak memiliki sesi login aktif saat ini.</p>
            ) : (
              <div className="divide-y divide-slate-200/70 dark:divide-slate-800">
                {userSessionsModal.sessions.map((s) => (
                  <div key={s.id} className="py-2.5 space-y-0.5">
                    <p className="font-semibold text-slate-900 dark:text-white">{s.device_label}</p>
                    <p className="font-mono text-[11px] text-slate-500 tabular-nums">
                      IP: {s.ip_address} · Terakhir aktif: {formatTanggalIndonesia(s.last_seen_at, true)} · Kedaluwarsa: {formatTanggalIndonesia(s.expires_at, true)}
                    </p>
                  </div>
                ))}
              </div>
            )}
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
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
          </div>
        )}
      </Modal>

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

      <Modal
        open={Boolean(roleTpaTarget)}
        onClose={() => setRoleTpaTarget(null)}
        title="Ajukan Perubahan / Elevasi Peran (Persetujuan 2 Orang)"
      >
        <form onSubmit={handleSubmitRoleTpa} className="space-y-4 text-xs">
          <div className="rounded-xl bg-sky-50 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-800 p-3 text-slate-700 dark:text-slate-200">
            <p className="font-bold text-slate-900 dark:text-white">
              {roleTpaTarget?.fullName} ({roleTpaTarget?.email})
            </p>
            <p className="mt-0.5 text-[11px] text-slate-600 dark:text-slate-300">
              Peran saat ini: <strong>{roleTpaTarget ? ROLE_LABELS[roleTpaTarget.currentRole] : '—'}</strong>. Perubahan peran akan dieksekusi di Pusat Persetujuan setelah disahkan pimpinan kedua &amp; sesi pengguna dirotasi otomatis.
            </p>
          </div>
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
      </Modal>

      <Modal
        open={cmsPreviewOpen}
        onClose={() => setCmsPreviewOpen(false)}
        title="Pratinjau Langsung Konten Website Publik (Draf CMS)"
        maxWidth="max-w-3xl"
      >
        {(() => {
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
            <div className="space-y-4 text-xs">
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/70 p-4 space-y-2">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-[#0284C7]">
                  Hero Halaman Depan (/)
                </p>
                <h3 className="font-display text-xl font-bold text-slate-900 dark:text-white">
                  {heroHeadline?.title || 'Berbudaya, Bergerak, dan Berdampak Untuk Negeri.'}
                </h3>
                <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
                  {heroSub?.body || '—'}
                </p>
                <span className="inline-block px-3.5 py-2 rounded-xl bg-[#0284C7] text-white font-semibold">
                  {heroHeadline?.body || 'Lihat Persebaran Wilayah'}
                </span>
              </div>

              {servicesOverview && (
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-1.5">
                  <p className="font-bold text-slate-900 dark:text-white">{servicesOverview.title}</p>
                  <p className="text-slate-600 dark:text-slate-300 whitespace-pre-line leading-relaxed">
                    {servicesOverview.body}
                  </p>
                </div>
              )}

              {accessGuide && (
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-1.5">
                  <p className="font-bold text-slate-900 dark:text-white">{accessGuide.title}</p>
                  <p className="text-slate-600 dark:text-slate-300 whitespace-pre-line leading-relaxed">
                    {accessGuide.body}
                  </p>
                </div>
              )}

              <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-1.5">
                <p className="font-bold text-slate-900 dark:text-white">{about?.title || 'Tentang DPBI'}</p>
                <p className="text-slate-600 dark:text-slate-300 whitespace-pre-line leading-relaxed">
                  {about?.body || '—'}
                </p>
              </div>

              {faqPub && (
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-1.5">
                  <p className="font-bold text-slate-900 dark:text-white">{faqPub.title}</p>
                  <p className="text-slate-600 dark:text-slate-300 whitespace-pre-line leading-relaxed">
                    {faqPub.body}
                  </p>
                </div>
              )}

              <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-1">
                <p className="font-semibold text-slate-900 dark:text-white">SEO Meta Title &amp; Description</p>
                <p className="font-mono text-[11px] text-[#0284C7]">{seoMeta?.title || '—'}</p>
                <p className="text-slate-600 dark:text-slate-300">{seoMeta?.body || '—'}</p>
              </div>

              <div className="rounded-xl border-t border-slate-200 dark:border-slate-800 pt-3 text-[11px] text-slate-500">
                <p className="font-semibold text-slate-800 dark:text-slate-200">
                  {footerCp?.title || 'Duta Pelajar Berbudaya Indonesia (DPBI)'}
                </p>
                <p>{footerCp?.body || 'Portal resmi administrasi dan koordinasi program.'}</p>
              </div>
            </div>
          );
        })()}
      </Modal>

      <Modal
        open={Boolean(cmsHistoryTarget)}
        onClose={() => setCmsHistoryTarget(null)}
        title={`Riwayat Versi Konten — ${cmsHistoryTarget?.key || ''}`}
        subtitle="Pulihkan revisi sebelumnya tanpa kehilangan jejak audit."
        maxWidth="max-w-2xl"
      >
        {cmsHistoryLoading ? (
          <LoadingSkeleton rows={3} />
        ) : cmsHistoryItems.length === 0 ? (
          <p className="text-xs text-slate-500 py-4 text-center">Belum ada riwayat perubahan tersimpan untuk bagian ini.</p>
        ) : (
          <div className="space-y-3 text-xs max-h-[65vh] overflow-y-auto pr-1">
            {cmsHistoryItems.map((rev) => (
              <div
                key={rev.id}
                className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-3.5 space-y-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-slate-900 dark:text-white">{rev.title}</span>
                    <span className="px-2 py-0.5 rounded bg-slate-200/80 dark:bg-slate-800 text-[10px] font-semibold uppercase">
                      {rev.status}
                    </span>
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
                    className="px-3 py-1.5 rounded-lg border border-[#0284C7] text-[#0284C7] font-semibold hover:bg-sky-50 dark:hover:bg-sky-950/30 disabled:opacity-50"
                  >
                    {restoringHistoryId === rev.id ? 'Memulihkan...' : 'Pulihkan Versi Ini'}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </Modal>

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
