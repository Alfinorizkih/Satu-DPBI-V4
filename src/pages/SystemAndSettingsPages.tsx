import React, { useEffect, useState } from 'react';
import {
  Activity,
  Building2,
  CheckCircle2,
  DatabaseBackup,
  Download,
  Edit3,
  Eye,
  Globe,
  HardDrive,
  Hash,
  KeyRound,
  Laptop,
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
import type { ModuleCode, PersonnelRecord, RoleCode } from '../lib/types';

export function SystemAdminPage({
  initialTab = 'storage',
}: {
  initialTab?: 'storage' | 'backup' | 'kualitas' | 'kesehatan' | 'otomatisasi' | 'kemendikdasmen' | 'audit' | 'timeline';
}) {
  const { can, notify, navigate, refreshSystemMeta } = useAuth();
  const [tab, setTab] = useState<
    'storage' | 'backup' | 'kualitas' | 'kesehatan' | 'otomatisasi' | 'kemendikdasmen' | 'audit' | 'timeline'
  >(initialTab);
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [restoreConfirmOpen, setRestoreConfirmOpen] = useState<string | null>(null);
  const [restoreChecked, setRestoreChecked] = useState(false);
  const [severityFilter, setSeverityFilter] = useState<'semua' | 'tinggi' | 'sedang' | 'rendah'>('semua');
  const [maintTitleDraft, setMaintTitleDraft] = useState('Portal Sedang Dalam Pemeliharaan Terjadwal');
  const [maintMsgDraft, setMaintMsgDraft] = useState('');
  const [maintEtaDraft, setMaintEtaDraft] = useState('Segera selesai sesuai jadwal pemeliharaan');
  const [maintContactDraft, setMaintContactDraft] = useState('sekretariat@dpbi.or.id');
  const [maintBlockPublicDraft, setMaintBlockPublicDraft] = useState(false);
  const [maintPreviewOpen, setMaintPreviewOpen] = useState(false);
  const [maintConfirmOpen, setMaintConfirmOpen] = useState(false);
  const [togglingMaint, setTogglingMaint] = useState(false);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  const load = () => {
    setLoading(true);
    apiGet<any>('/api/system/overview')
      .then((res) => {
        setData(res);
        setMaintTitleDraft(
          res?.maintenanceTitle || 'Portal Sedang Dalam Pemeliharaan Terjadwal'
        );
        setMaintMsgDraft(
          res?.maintenanceMessage ||
            'Portal sedang menjalani pemeliharaan sistem terjadwal oleh Super Admin. Operasi tulis sementara ditangguhkan.'
        );
        setMaintEtaDraft(
          res?.maintenanceEta || 'Segera selesai sesuai jadwal pemeliharaan'
        );
        setMaintContactDraft(
          res?.maintenanceContact || 'sekretariat@dpbi.or.id'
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
      const res = await apiPost<{
        maintenanceMode: boolean;
        maintenanceTitle: string;
        maintenanceMessage: string;
      }>('/api/system/maintenance', {
        enabled: targetEnabled,
        confirmed: confirmed || !targetEnabled || keepCurrentMode,
        title: maintTitleDraft,
        message: maintMsgDraft,
        eta: maintEtaDraft,
        contact: maintContactDraft,
        blockPublic: targetEnabled ? true : maintBlockPublicDraft,
      });
      await refreshSystemMeta();
      setMaintConfirmOpen(false);
      notify(
        keepCurrentMode
          ? 'Konfigurasi informasi Mode Pemeliharaan disimpan.'
          : res.maintenanceMode
          ? 'Mode Pemeliharaan DIAKTIFKAN (HTTP 404 Lockdown). Akses masuk khusus tersedia melalui /admin-access.'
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
            <span className="px-2.5 py-0.5 rounded-lg bg-sky-50 dark:bg-sky-950/60 border border-sky-200 dark:border-sky-800 font-mono text-xs font-semibold text-[#0EA5E9]">
              v{data.version || '4.1.0'}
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
              Mode Pemeliharaan Aktif (HTTP 404 Lockdown — Publik &amp; Non-Super Admin Diblokir)
            </p>
            <p className="text-amber-800 dark:text-amber-300">{data.maintenanceMessage}</p>
            {(data.maintenanceStartedAt || data.maintenanceStartedBy) && (
              <p className="text-[11px] text-amber-800/90 dark:text-amber-300/90 tabular-nums">
                Diaktifkan{data.maintenanceStartedBy ? ` oleh ${data.maintenanceStartedBy}` : ''}
                {data.maintenanceStartedAt ? ` pada ${formatTanggalIndonesia(data.maintenanceStartedAt, true)}` : ''} · Portal masuk khusus: <code className="font-mono font-bold">/admin-access</code>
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

      <div className="flex flex-wrap p-1 rounded-xl bg-slate-200/70 dark:bg-slate-800/80 gap-1">
        {[
          ['storage', 'Storage Control'],
          ['backup', 'Backup & Restore'],
          ['kualitas', `Data Quality (${data.findings?.length || 0})`],
          ['kesehatan', 'System Health & Pemeliharaan'],
          ['otomatisasi', 'Automation Center'],
          ['kemendikdasmen', 'Integrasi Kemendikdasmen'],
          ['audit', 'Audit Log'],
          ['timeline', 'Activity Timeline'],
        ].map(([k, lbl]) => (
          <button
            key={k}
            type="button"
            onClick={() => setTab(k as typeof tab)}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap ${
              tab === k ? 'bg-white dark:bg-slate-900 shadow-xs text-slate-900 dark:text-white' : 'text-slate-600 dark:text-slate-400'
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
                <HardDrive className="w-5 h-5 text-[#0EA5E9]" />
                <h2 className="text-base font-bold">Kapasitas Penyimpanan Privat & Database</h2>
              </div>
              <StatusIndicator status={alertLevel} customLabel={`${pct}% Terpakai`} />
            </div>
            <div className="w-full h-3 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
              <div className="h-full bg-[#0EA5E9] transition-all" style={{ width: `${Math.min(100, Math.max(2, pct))}%` }} />
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs tabular-nums">
              <div><p className="text-slate-500">Kuota Total</p><p className="font-mono font-bold text-base">{(data.storage.quotaBytes / (1024 * 1024 * 1024)).toFixed(1)} GB</p></div>
              <div><p className="text-slate-500">Total Berkas Privat</p><p className="font-mono font-bold text-base">{(data.storage.usedFilesBytes / 1024).toFixed(1)} KB ({data.storage.fileCount} file)</p></div>
              <div><p className="text-slate-500">Ukuran Database</p><p className="font-mono font-bold text-base">{(data.storage.dbSizeBytes / 1024).toFixed(1)} KB</p></div>
              <div><p className="text-slate-500">Ambang Peringatan</p><p className="font-mono font-bold text-base">70% / 85% / 95%</p></div>
            </div>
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
                <DatabaseBackup className="w-4 h-4 text-[#0EA5E9]" /> Manajemen Backup &amp; Pemulihan WAL-Safe
              </h2>
              <p className="text-xs text-slate-500">
                Snapshot database menggunakan <code className="font-mono text-[#0EA5E9]">VACUUM INTO</code> (WAL-safe), pembersihan sidecar <code className="font-mono">-wal/-shm</code> saat restore, dan arsip ZIP tervalidasi checksum SHA-256.
              </p>
            </div>
            {can('sistem', 'manage') && (
              <button type="button" onClick={handleBackup} className="px-4 py-2 rounded-xl bg-[#0EA5E9] text-white text-xs font-semibold">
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
                    <a href={apiUrl(`/api/system/backup/${b.id}/download`)} className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-sky-50 dark:bg-sky-950 text-[#0EA5E9] font-semibold">
                      <Download className="w-3.5 h-3.5" /> Unduh ZIP
                    </a>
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
              <div className="inline-flex p-1 rounded-xl bg-slate-200/70 dark:bg-slate-800/80 gap-1">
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
                        className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold hover:border-[#0EA5E9] shrink-0"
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
                Latensi: {data.health.dbLatencyMs ?? '—'} ms · Pembaruan Skema: {data.health.migrationsApplied ?? 0}
              </p>
              {data.health.latestMigration && (
                <p className="text-[11px] text-slate-400 truncate" title={data.health.latestMigration.name}>
                  Terakhir: #{data.health.latestMigration.version} {data.health.latestMigration.name}
                </p>
              )}
            </GlassCard>

            <GlassCard className="p-5 space-y-1.5">
              <HardDrive className="w-5 h-5 text-[#0EA5E9]" />
              <p className="font-bold text-sm mt-1">Penyimpanan &amp; Backup</p>
              <StatusIndicator status={data.health.storage || 'sehat'} />
              <p className="text-slate-500 font-mono tabular-nums">
                Terpakai: {data.storage?.percentUsed ?? 0}% ({data.storage?.fileCount ?? 0} file)
              </p>
              <p className="text-[11px] text-slate-400 tabular-nums">
                Backup terakhir: {data.health.lastBackupAt ? formatTanggalIndonesia(data.health.lastBackupAt, true) : 'Belum ada'}
                {data.health.lastBackupStatus ? ` (${data.health.lastBackupStatus})` : ''}
              </p>
            </GlassCard>

            <GlassCard className="p-5 space-y-1.5">
              <Shield className="w-5 h-5 text-emerald-500" />
              <p className="font-bold text-sm mt-1">Antrean Email &amp; Kendala</p>
              <StatusIndicator
                status={data.health.authSessionEngine}
                customLabel={data.health.emailQueue?.mode === 'smtp_live' ? 'SMTP Aktif' : 'Mode Simulasi'}
              />
              <p className="text-slate-500 font-mono tabular-nums">
                Antre: {data.health.emailQueue?.pending ?? 0} · Terkirim: {data.health.emailQueue?.sent ?? 0} · Gagal: {data.health.emailQueue?.failed ?? 0}
              </p>
              <p className="text-[11px] text-slate-400 tabular-nums">
                Tiket kendala terbuka: {data.health.openSupportTickets ?? 0}
              </p>
            </GlassCard>

            <GlassCard className="p-5 space-y-1.5">
              <CheckCircle2 className="w-5 h-5 text-[#0EA5E9]" />
              <p className="font-bold text-sm mt-1">Layanan API (v{data.version || '4.1.0'})</p>
              <p className="font-mono text-lg font-bold tabular-nums">{data.health.uptimeSeconds} detik</p>
              <p className="text-slate-500 font-mono tabular-nums">
                Permintaan: {data.health.apiMetrics?.totalRequests ?? 0} · Rata-rata: {data.health.apiMetrics?.avgLatencyMs ?? 0} ms
              </p>
              <p className="text-[11px] text-slate-400 font-mono tabular-nums">
                HTTP 5xx: {data.health.apiMetrics?.error5xxCount ?? 0} · Error log: {data.health.recentSystemErrorsCount ?? 0}
              </p>
            </GlassCard>
          </div>

          {can('sistem', 'configure') && (
            <GlassCard className="p-5 space-y-4 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                    Kendali Mode Pemeliharaan Ketat (HTTP 404 Lockdown)
                  </h2>
                  <p className="text-slate-500 mt-0.5">
                    Saat aktif, seluruh halaman publik, rute masuk standar, dan API non-Super Admin mengembalikan HTTP 404 tanpa menampilkan pesan pemeliharaan kepada publik. Hanya Super Admin via{' '}
                    <code className="font-mono text-[#0EA5E9] font-semibold">/admin-access</code> yang dapat masuk dan mengelola sistem.
                  </p>
                </div>
                <StatusIndicator
                  status={data.maintenanceMode ? 'peringatan' : 'aktif'}
                  customLabel={data.maintenanceMode ? 'Pemeliharaan Aktif (404)' : 'Operasional Normal'}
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
                  <span className="font-mono font-semibold">/admin-access</span>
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
                    Estimasi Waktu Selesai
                  </label>
                  <input
                    id="maint-eta"
                    value={maintEtaDraft}
                    onChange={(e) => setMaintEtaDraft(e.target.value)}
                    placeholder="Contoh: Pukul 22.00 WIB"
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="maint-msg" className="block font-semibold mb-1">
                    Catatan Internal Pemeliharaan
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
                    Kontak Internal Pengelola
                  </label>
                  <input
                    id="maint-contact"
                    value={maintContactDraft}
                    onChange={(e) => setMaintContactDraft(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                  />
                </div>
              </div>

              <label className="flex items-center gap-2 cursor-pointer text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={maintBlockPublicDraft || Boolean(data.maintenanceMode)}
                  onChange={(e) => setMaintBlockPublicDraft(e.target.checked)}
                />
                <span>Kunci total seluruh rute publik &amp; non-Super Admin dengan HTTP 404 (hanya /admin-access yang aktif)</span>
              </label>

              <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setMaintPreviewOpen(true)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 hover:border-[#0EA5E9] font-semibold"
                >
                  <Eye className="w-3.5 h-3.5 text-[#0EA5E9]" />
                  <span>Pratinjau Tampilan 404</span>
                </button>
                <button
                  type="button"
                  disabled={togglingMaint}
                  onClick={() => handleToggleMaintenance(Boolean(data.maintenanceMode), true, true)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 hover:border-[#0EA5E9] font-semibold disabled:opacity-50"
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
                  {data.maintenanceMode ? 'Nonaktifkan Mode Pemeliharaan' : 'Aktifkan Mode Pemeliharaan (404)'}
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

      {tab === 'kemendikdasmen' && (
        <GlassCard className="p-6 space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              Modul Integrasi Data Pendidikan Kemendikdasmen
            </h2>
            <StatusIndicator status="nonaktif" customLabel="Nonaktif (Menunggu Akses Resmi)" />
          </div>
          <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
            Sesuai kebijakan tata kelola dan kepatuhan hukum data pribadi peserta didik, modul integrasi Kemendikdasmen sengaja berada dalam status <strong>Nonaktif</strong> hingga terdapat perjanjian kerja sama resmi, surat permohonan yang disetujui, dan kredensial API resmi.
          </p>
          <p className="text-slate-500">
            <strong>Fallback Aktif Saat Ini:</strong> Pengisian data sekolah dan pencocokan NPSN dilakukan secara manual serta diverifikasi oleh Sekretariat Nasional tanpa melakukan scraping tidak sah maupun pengambilan data siswa massal.
          </p>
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
                    <td className="py-2.5 pr-4 font-mono font-semibold text-[#0EA5E9]">{a.action}</td>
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
                <p className="font-mono font-semibold text-[#0EA5E9]">{a.action}</p>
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
        title="Aktifkan Mode Pemeliharaan (HTTP 404 Lockdown)?"
        message="Seluruh halaman publik, formulir masuk standar (/login), dan akun non-Super Admin akan diblokir dengan HTTP 404 tanpa petunjuk pemeliharaan. Untuk masuk kembali sebagai Super Admin saat pemeliharaan aktif, gunakan jalur khusus /admin-access."
        danger
        confirmLabel="Ya, Aktifkan Penguncian 404"
        onConfirm={() => handleToggleMaintenance(true, false, true)}
        onCancel={() => setMaintConfirmOpen(false)}
      />
      <Modal
        open={maintPreviewOpen}
        onClose={() => setMaintPreviewOpen(false)}
        title="Pratinjau Tampilan Pengunjung Saat Pemeliharaan (HTTP 404)"
        maxWidth="max-w-2xl"
      >
        <ErrorView
          code={404}
          title="404 — Halaman Tidak Ditemukan"
          message="Halaman atau sumber daya yang Anda minta tidak tersedia."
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
  const [cmsContents, setCmsContents] = useState<{ key: string; title: string; body: string; updated_by?: string; updated_at?: string }[]>([]);
  const [helpArticles, setHelpArticles] = useState<any[]>([]);
  const [cmsSavingKey, setCmsSavingKey] = useState<string | null>(null);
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
    emailProposal: true,
    emailTugas: true,
    pengingatSesi: true,
  });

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

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiPatch('/api/auth/profile', { fullName, notificationPrefs: notifPrefs });
      await refreshUser();
      notify('Profil dan preferensi notifikasi disimpan.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menyimpan profil.', 'error');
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

  const handleSaveCmsSection = async (key: string, title: string, body: string) => {
    setCmsSavingKey(key);
    try {
      await apiPut(`/api/cms/${key}`, { title, body });
      notify(`Konten CMS "${title}" berhasil diperbarui dan tayang di Website Publik.`, 'success');
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menyimpan konten CMS.', 'error');
    } finally {
      setCmsSavingKey(null);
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
      <div className="flex items-center overflow-x-auto p-1 rounded-xl bg-slate-200/70 dark:bg-slate-800/80 gap-1">
        {settingsTabs.map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.key}
              type="button"
              onClick={() => setTab(t.key as typeof tab)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 ${
                tab === t.key
                  ? 'bg-white dark:bg-slate-900 shadow-xs text-slate-900 dark:text-white'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Icon className="w-3.5 h-3.5 text-[#0EA5E9]" /> {t.label}
            </button>
          );
        })}
      </div>

      {tab === 'profil' && (
        <GlassCard className="p-6 max-w-2xl">
          <form onSubmit={handleSaveProfile} className="space-y-4 text-xs">
            <h2 className="text-base font-bold text-slate-900 dark:text-white">Profil Pribadi & Preferensi Notifikasi</h2>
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
                <label className="block font-semibold mb-1">Email Resmi</label>
                <input
                  disabled
                  value={user?.email || ''}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-800/60 px-3 py-2 text-sm text-slate-500"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Peran Sistem</label>
                <input
                  disabled
                  value={user?.roleLabel || ''}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-800/60 px-3 py-2 text-slate-500"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Wilayah Penugasan</label>
                <input
                  disabled
                  value={user?.provinceName || 'Nasional'}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-800/60 px-3 py-2 text-slate-500"
                />
              </div>
            </div>

            <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
              <p className="font-bold text-slate-800 dark:text-slate-200">Preferensi Notifikasi Portal</p>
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
                  checked={notifPrefs.pengingatSesi}
                  onChange={(e) => setNotifPrefs({ ...notifPrefs, pengingatSesi: e.target.checked })}
                />
                <span>Tampilkan peringatan sebelum sesi kedaluwarsa karena tidak aktif</span>
              </label>
            </div>

            <div className="pt-2 flex justify-end">
              <button type="submit" className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#0EA5E9] hover:bg-sky-600 text-white font-semibold">
                <Save className="w-4 h-4" /> Simpan Profil & Preferensi
              </button>
            </div>
          </form>
        </GlassCard>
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
              <button type="submit" className="px-4 py-2.5 rounded-xl bg-[#0EA5E9] hover:bg-sky-600 text-white font-semibold">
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
                  <Laptop className="w-4 h-4 text-[#0EA5E9]" /> Perangkat & Sesi Aktif ({sessions.length})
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
                    <Shield className="w-4 h-4 text-[#0EA5E9]" /> Perangkat Tepercaya Super Admin (Lewati OTP 30 Hari)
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
                      <p className="font-mono font-semibold text-[#0EA5E9]">{l.action}</p>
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
                    ? 'border-[#0EA5E9] bg-sky-50/60 dark:bg-sky-950/30'
                    : 'border-slate-200 dark:border-slate-700'
                }`}
              >
                <p className="font-bold text-sm text-slate-900 dark:text-white">Mode Terang (Light)</p>
                <p className="text-slate-500 mt-1">Latar bersih #F1F5F9 dengan permukaan putih lembut untuk pencahayaan siang hari.</p>
              </button>
              <button
                type="button"
                onClick={() => theme === 'light' && toggleTheme()}
                className={`p-4 rounded-xl border text-left transition-all ${
                  theme === 'dark'
                    ? 'border-[#0EA5E9] bg-sky-50/60 dark:bg-sky-950/30'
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
                      ? 'border-[#0EA5E9] bg-sky-50/60 dark:bg-sky-950/30'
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
                    className="px-3.5 py-2 rounded-xl bg-[#0EA5E9] text-white font-semibold"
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
                          ? 'bg-[#0EA5E9] border-[#0EA5E9] text-white'
                          : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:border-[#0EA5E9]'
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
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#0EA5E9] text-white text-xs font-semibold"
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
                        className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold hover:border-[#0EA5E9]"
                      >
                        Sesi Aktif
                      </button>
                      {u.id !== user?.id && (
                        <button
                          type="button"
                          onClick={() =>
                            setConfirmToggleUser({
                              id: u.id,
                              name: u.fullName,
                              next: u.accountStatus === 'aktif' ? 'nonaktif' : 'aktif',
                            })
                          }
                          className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold hover:border-[#0EA5E9]"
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
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => handleOpenUserSessions(u.id)}
                    className="flex-1 min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 font-semibold"
                  >
                    Sesi Aktif
                  </button>
                  {u.id !== user?.id && (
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
              <Building2 className="w-4 h-4 text-[#0EA5E9]" /> Pengaturan Organisasi & Kebijakan Sesi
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
                    className="text-[#0EA5E9] font-semibold hover:underline"
                  >
                    Buka Pusat Kendali Sistem & Backup
                  </button>
                  <button type="submit" className="px-4 py-2 rounded-xl bg-[#0EA5E9] text-white font-semibold">
                    Simpan Konfigurasi
                  </button>
                </div>
              )}
            </form>
          </GlassCard>

          <GlassCard className="p-5 space-y-3 text-xs">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Hash className="w-4 h-4 text-[#0EA5E9]" /> Penomoran Dokumen Atomik Berjalan
            </h2>
            <p className="text-slate-500">
              Format standar nasional: <code className="font-mono text-[#0EA5E9]">DPBI/[KATEGORI]/[TAHUN]/[URUTAN]</code>. Urutan dijamin unik secara transaksional di database.
            </p>
            <div className="divide-y divide-slate-200/60 dark:divide-slate-800 tabular-nums">
              {config.sequences.map((seq, idx) => (
                <div key={`${seq.category}-${seq.year}-${idx}`} className="py-2 flex items-center justify-between">
                  <span className="font-mono font-semibold text-slate-800 dark:text-slate-200">
                    DPBI/{seq.category}/{seq.year}/XXXX
                  </span>
                  <span className="font-mono text-[#0EA5E9]">Urutan Terakhir: {String(seq.last_seq).padStart(4, '0')}</span>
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
                    ? 'bg-[#0EA5E9] text-white shadow-xs'
                    : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:border-[#0EA5E9]'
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
                    <Globe className="w-4 h-4 text-[#0EA5E9]" /> Konten Website Publik SATU DPBI
                  </h2>
                  <p className="text-slate-500 mt-0.5">
                    Perubahan pada bagian ini langsung tampil pada halaman depan (/), Tentang (/tentang), SEO meta, FAQ, dan footer Website Publik.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setCmsPreviewOpen(true)}
                    className="motion-cta inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold hover:border-[#0EA5E9]"
                  >
                    <Eye className="w-3.5 h-3.5 text-[#0EA5E9]" /> Pratinjau Langsung
                  </button>
                  <a
                    href="/"
                    className="motion-cta px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold hover:border-[#0EA5E9]"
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
                {cmsContents.map((sec) => (
                  <div
                    key={sec.key}
                    className="motion-card rounded-xl border border-slate-200 dark:border-slate-800 bg-white/70 dark:bg-slate-900/60 p-4 space-y-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[11px] font-semibold text-[#0EA5E9]">{sec.key}</span>
                      {sec.updated_by && (
                        <span className="text-[11px] text-slate-400">Diperbarui: {sec.updated_by}</span>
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
                    <div className="flex justify-end">
                      <button
                        type="button"
                        disabled={cmsSavingKey === sec.key}
                        onClick={() => handleSaveCmsSection(sec.key, sec.title, sec.body)}
                        className="motion-cta inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#0EA5E9] hover:bg-sky-600 text-white font-semibold disabled:opacity-50"
                      >
                        <Save className="w-3.5 h-3.5" /> {cmsSavingKey === sec.key ? 'Menyimpan...' : 'Simpan Konten'}
                      </button>
                    </div>
                  </div>
                ))}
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
                  className="motion-cta inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#0EA5E9] text-white font-semibold"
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
                        className="motion-cta inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold hover:border-[#0EA5E9]"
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
            <button type="submit" className="px-4 py-2 rounded-xl bg-[#0EA5E9] text-white font-semibold">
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
                {Object.entries(ROLE_LABELS).map(([k, lbl]) => (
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
            <button type="submit" className="px-4 py-2 rounded-xl bg-[#0EA5E9] text-white font-semibold">Buat Akun</button>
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
                <p className="text-[11px] font-semibold uppercase tracking-wider text-[#0EA5E9]">
                  Hero Halaman Depan (/)
                </p>
                <h3 className="font-display text-xl font-bold text-slate-900 dark:text-white">
                  {heroHeadline?.title || 'Berbudaya, Bergerak, dan Berdampak Untuk Negeri.'}
                </h3>
                <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
                  {heroSub?.body || '—'}
                </p>
                <span className="inline-block px-3.5 py-2 rounded-xl bg-[#0EA5E9] text-white font-semibold">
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
                <p className="font-mono text-[11px] text-[#0EA5E9]">{seoMeta?.title || '—'}</p>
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
    </div>
  );
}
