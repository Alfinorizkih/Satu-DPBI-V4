import React, { useCallback, useEffect, useState } from 'react';
import {
  Check,
  Copy,
  KeyRound,
  Plus,
  RefreshCw,
  RotateCw,
  Search,
  Server,
  ShieldAlert,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { apiGet, apiPatch, apiPost } from '../../lib/api';
import { useAuth } from '../../context/AuthContext';
import { formatTanggalIndonesia } from '../../lib/rbac';
import { EmptyState, LoadingSkeleton, Modal } from '../../components/ui';
import { AdminApiShell, approvalStateKind, DotStatus, formatBytes } from './AdminApiShell';

interface AppRow {
  id: string;
  slug: string;
  name: string;
  description: string;
  organizationName: string;
  ownerName: string;
  orgUnit: string;
  primaryDomain: string;
  allowedDomains: string;
  frontendUrl: string;
  callbackUrl: string;
  approvalStatus: string;
  approvalNotes: string;
  status: string;
  environment: string;
  integrationVersion: string;
  dataClassification: string;
  quotaDailyRequests: number;
  quotaStorageMb: number;
  activeKeysCount: number;
  tablesCount: number;
  objectsCount: number;
  storageUsedBytes: number;
  requestsToday: number;
  updatedAt: string;
}

export function ApiOverviewPage() {
  const { navigate } = useAuth();
  const [windowFilter, setWindowFilter] = useState<'24h' | '7d' | '30d' | 'all'>('24h');
  const [tenantFilter, setTenantFilter] = useState('');
  const [apps, setApps] = useState<AppRow[]>([]);
  const [data, setData] = useState<{
    summary: Record<string, any>;
    hourlySeries: Array<{ bucket: string; total: number; failed: number; avg_latency: number }>;
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const qs = new URLSearchParams({ window: windowFilter });
      if (tenantFilter) qs.set('tenantId', tenantFilter);
      const [ov, appRes] = await Promise.all([
        apiGet<{ summary: Record<string, any>; hourlySeries: Array<any> }>(`/api/admin/api/overview?${qs.toString()}`),
        apiGet<{ applications: AppRow[] }>('/api/admin/api/applications'),
      ]);
      setData(ov);
      setApps(appRes.applications || []);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Gagal memuat ringkasan infrastruktur API.');
    } finally {
      setLoading(false);
    }
  }, [windowFilter, tenantFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  const s = data?.summary;

  return (
    <AdminApiShell
      activeSection="overview"
      title="Infrastruktur API & Platform Terpusat"
      subtitle="Satu infrastruktur backend SATU DPBI untuk aplikasi independen (Model A aktif: DBaaS, Storage, Email, Impor/Ekspor, Webhook, dan Seleksi)."
      actions={
        <button
          type="button"
          onClick={() => navigate('/admin/api/applications')}
          className="px-3.5 py-2 text-xs font-medium bg-sky-600 hover:bg-sky-700 text-white rounded-lg transition-colors whitespace-nowrap shrink-0 inline-flex items-center gap-1.5"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>Daftarkan Aplikasi</span>
        </button>
      }
    >
      {/* Filter Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-[#111318] border border-slate-200 dark:border-slate-800 rounded-xl p-3">
        <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-900 rounded-lg">
          {(['24h', '7d', '30d', 'all'] as const).map((w) => (
            <button
              key={w}
              type="button"
              onClick={() => setWindowFilter(w)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                windowFilter === w
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {w === 'all' ? 'Semua' : w.toUpperCase()}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2">
          <select
            aria-label="Filter Aplikasi"
            value={tenantFilter}
            onChange={(e) => setTenantFilter(e.target.value)}
            className="px-3 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
          >
            <option value="">Semua Aplikasi Terdaftar</option>
            {apps.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name} ({a.slug})
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => void load()}
            className="p-2 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
            aria-label="Muat ulang metrik"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {loading ? (
        <LoadingSkeleton rows={5} />
      ) : error ? (
        <div className="p-4 border border-red-200 dark:border-red-900/50 bg-red-50 dark:bg-red-950/30 rounded-xl text-sm text-red-700 dark:text-red-300">
          {error}
        </div>
      ) : s ? (
        <>
          {/* Primary Metric Grid */}
          <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-3">
            {[
              { label: 'Aplikasi Aktif', val: `${s.activeApps} / ${s.totalApps}`, sub: `${s.pendingApprovalApps} menunggu` },
              { label: 'API Key Aktif', val: String(s.activeKeys), sub: 'Token aktif & terenkripsi' },
              { label: 'Permintaan Hari Ini', val: String(s.requestsToday), sub: `${s.requestsWindowTotal} pada jendela` },
              { label: 'Error Rate / P95', val: `${s.errorRatePct}%`, sub: `P95 ${s.p95LatencyMs} ms` },
              { label: 'DBaaS & Storage', val: String(s.databaseRowsCount), sub: formatBytes(s.storageUsedBytes) },
              { label: 'Antrean & Insiden', val: String(s.queuePending), sub: `${s.openIncidents} insiden terbuka` },
            ].map((k) => (
              <div
                key={k.label}
                className="bg-white dark:bg-[#111318] border border-slate-200 dark:border-slate-800 rounded-xl p-3.5"
              >
                <p className="text-xs text-slate-500 dark:text-slate-400">{k.label}</p>
                <p className="text-xl font-semibold text-slate-900 dark:text-slate-50 font-mono tabular-nums mt-1">
                  {k.val}
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 truncate">{k.sub}</p>
              </div>
            ))}
          </div>

          {/* Traffic Chart + Runtime Governance */}
          <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
            <div className="xl:col-span-2 bg-white dark:bg-[#111318] border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="flex items-center justify-between mb-3">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Lalu Lintas Permintaan API Per Jam
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Total permintaan berhasil dan gagal berdasarkan log telemetri nyata gateway.
                  </p>
                </div>
                <DotStatus
                  state={s.serviceHealth === 'operational' ? 'ok' : 'warn'}
                  label={s.serviceHealth === 'operational' ? 'Operasional' : 'Ada Insiden Aktif'}
                />
              </div>
              <div className="h-56 w-full">
                {data && data.hourlySeries.length > 0 ? (
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={data.hourlySeries}>
                      <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.2)" />
                      <XAxis dataKey="bucket" tick={{ fontSize: 11 }} tickFormatter={(v) => String(v).slice(11) + ':00'} />
                      <YAxis tick={{ fontSize: 11 }} />
                      <Tooltip />
                      <Area type="monotone" dataKey="total" name="Total Request" stroke="#0284C7" fill="#0284C7" fillOpacity={0.14} />
                      <Area type="monotone" dataKey="failed" name="Gagal (4xx/5xx)" stroke="#DC2626" fill="#DC2626" fillOpacity={0.12} />
                    </AreaChart>
                  </ResponsiveContainer>
                ) : (
                  <div className="h-full flex items-center justify-center text-xs text-slate-500 dark:text-slate-400 border border-dashed border-slate-200 dark:border-slate-800 rounded-lg">
                    Belum ada rekaman trafik API pada rentang waktu yang dipilih.
                  </div>
                )}
              </div>
            </div>

            <div className="bg-white dark:bg-[#111318] border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Status Layanan & Model Hosting
              </h2>
              <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                <div className="py-2 flex items-center justify-between gap-2">
                  <span className="text-slate-600 dark:text-slate-400">Model Aktif</span>
                  <span className="font-medium text-slate-900 dark:text-slate-100 text-right">Model A (Central API)</span>
                </div>
                <div className="py-2 flex items-center justify-between gap-2">
                  <span className="text-slate-600 dark:text-slate-400">Model B (Container)</span>
                  <span className="text-amber-700 dark:text-amber-300 text-right">Tahap Arsitektur Berikutnya</span>
                </div>
                <div className="py-2 flex items-center justify-between gap-2">
                  <span className="text-slate-600 dark:text-slate-400">Email Runtime</span>
                  <span className="font-mono text-slate-900 dark:text-slate-100">
                    {s.emailRuntime?.mode || 'sandbox_outbox'} ({s.emailsDeliveredOrAccepted} terkirim)
                  </span>
                </div>
                <div className="py-2 flex items-center justify-between gap-2">
                  <span className="text-slate-600 dark:text-slate-400">Webhook Sukses</span>
                  <span className="font-mono tabular-nums text-slate-900 dark:text-slate-100">{s.webhooksSucceeded}</span>
                </div>
                <div className="py-2 flex items-center justify-between gap-2">
                  <span className="text-slate-600 dark:text-slate-400">Ukuran SQLite + WAL</span>
                  <span className="font-mono tabular-nums text-slate-900 dark:text-slate-100">{formatBytes(s.databaseFileBytes)}</span>
                </div>
                <div className="py-2 flex items-center justify-between gap-2">
                  <span className="text-slate-600 dark:text-slate-400">Backup Terakhir</span>
                  <span className="font-mono text-slate-900 dark:text-slate-100 truncate max-w-[165px]">
                    {s.latestBackup?.backup_name || 'Belum ada'}
                  </span>
                </div>
              </div>
              <div className="pt-1 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => navigate('/admin/api/monitoring')}
                  className="px-3 py-1.5 text-xs font-medium border border-slate-200 dark:border-slate-700 rounded-lg text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  Monitoring Server
                </button>
                <button
                  type="button"
                  onClick={() => navigate('/admin/api/backups')}
                  className="px-3 py-1.5 text-xs font-medium border border-slate-200 dark:border-slate-700 rounded-lg text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  Backup & Restore
                </button>
              </div>
            </div>
          </div>

          {/* Quick Application Directory */}
          <div className="bg-white dark:bg-[#111318] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Aplikasi Terhubung dalam Registry
              </h2>
              <button
                type="button"
                onClick={() => navigate('/admin/api/applications')}
                className="text-xs font-medium text-sky-600 dark:text-sky-400 hover:underline"
              >
                Kelola Semua ({apps.length})
              </button>
            </div>
            {apps.length === 0 ? (
              <div className="p-6">
                <EmptyState
                  title="Belum ada aplikasi terdaftar"
                  description="Daftarkan aplikasi eksternal seperti Portal Seleksi atau Portal Alumni untuk mengaktifkan DBaaS, Storage, dan API Key."
                />
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-900/60 text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                    <tr>
                      <th className="py-2.5 px-4 font-medium">Aplikasi</th>
                      <th className="py-2.5 px-3 font-medium">Lingkungan</th>
                      <th className="py-2.5 px-3 font-medium">Siklus Persetujuan</th>
                      <th className="py-2.5 px-3 font-medium text-right">Key Aktif</th>
                      <th className="py-2.5 px-3 font-medium text-right">Tabel / Objek</th>
                      <th className="py-2.5 px-4 font-medium text-right">Aksi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {apps.slice(0, 8).map((a) => (
                      <tr key={a.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-900/40">
                        <td className="py-2.5 px-4">
                          <p className="font-medium text-slate-900 dark:text-slate-100">{a.name}</p>
                          <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                            {a.slug} · {a.ownerName}
                          </p>
                        </td>
                        <td className="py-2.5 px-3 font-mono text-slate-700 dark:text-slate-300">{a.environment}</td>
                        <td className="py-2.5 px-3">
                          <DotStatus state={approvalStateKind(a.approvalStatus)} label={a.approvalStatus} />
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums">{a.activeKeysCount}</td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                          {a.tablesCount} tbl · {a.objectsCount} obj
                        </td>
                        <td className="py-2.5 px-4 text-right">
                          <button
                            type="button"
                            onClick={() => navigate(`/admin/api/applications/${a.id}`)}
                            className="text-sky-600 dark:text-sky-400 font-medium hover:underline"
                          >
                            Buka Ruang Aplikasi
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      ) : null}
    </AdminApiShell>
  );
}

const APP_LIFECYCLE_STATES = [
  'draft',
  'menunggu_persetujuan',
  'disetujui',
  'aktif',
  'ditangguhkan',
  'dinonaktifkan',
  'diarsipkan',
] as const;

export function ApiApplicationsPage() {
  const { navigate } = useAuth();
  const [apps, setApps] = useState<AppRow[]>([]);
  const [statusFilter, setStatusFilter] = useState('');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [createOpen, setCreateOpen] = useState(false);
  const [form, setForm] = useState({
    name: '',
    slug: '',
    ownerName: '',
    orgUnit: 'Sekretariat Nasional',
    primaryDomain: '',
    allowedDomains: '',
    frontendUrl: '',
    callbackUrl: '',
    environment: 'production' as 'production' | 'development',
    approvalStatus: 'menunggu_persetujuan',
    quotaDailyRequests: 10000,
    quotaStorageMb: 250,
    description: '',
  });
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = statusFilter ? `?status=${encodeURIComponent(statusFilter)}` : '';
      const res = await apiGet<{ applications: AppRow[] }>(`/api/admin/api/applications${qs}`);
      setApps(res.applications || []);
    } finally {
      setLoading(false);
    }
  }, [statusFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFeedback('');
    try {
      const res = await apiPost<{ ok: boolean; application: AppRow }>('/api/admin/api/applications', form);
      setCreateOpen(false);
      setForm({
        name: '',
        slug: '',
        ownerName: '',
        orgUnit: 'Sekretariat Nasional',
        primaryDomain: '',
        allowedDomains: '',
        frontendUrl: '',
        callbackUrl: '',
        environment: 'production',
        approvalStatus: 'menunggu_persetujuan',
        quotaDailyRequests: 10000,
        quotaStorageMb: 250,
        description: '',
      });
      await load();
      navigate(`/admin/api/applications/${res.application.id}`);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Gagal mendaftarkan aplikasi.');
    } finally {
      setSaving(false);
    }
  };

  const filtered = apps.filter((a) => {
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return a.name.toLowerCase().includes(q) || a.slug.toLowerCase().includes(q) || a.ownerName.toLowerCase().includes(q);
  });

  return (
    <AdminApiShell
      activeSection="applications"
      title="Registry Aplikasi Terdaftar"
      subtitle="Gerbang kontrol siklus hidup 7 tahap: aplikasi harus berstatus disetujui/aktif sebelum key produksinya diizinkan mengakses gateway live."
      actions={
        <button
          type="button"
          onClick={() => setCreateOpen(true)}
          className="px-3.5 py-2 text-xs font-medium bg-sky-600 hover:bg-sky-700 text-white rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>Aplikasi Baru</span>
        </button>
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-[#111318] border border-slate-200 dark:border-slate-800 rounded-xl p-3">
        <div className="relative flex-1 min-w-[200px] max-w-sm">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Cari nama, slug, pemilik..."
            className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
          />
        </div>
        <select
          aria-label="Filter status aplikasi"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="px-3 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
        >
          <option value="">Semua Status Siklus</option>
          {APP_LIFECYCLE_STATES.map((st) => (
            <option key={st} value={st}>
              {st}
            </option>
          ))}
        </select>
      </div>

      {loading ? (
        <LoadingSkeleton rows={5} />
      ) : filtered.length === 0 ? (
        <EmptyState title="Tidak ada aplikasi ditemukan" description="Buat aplikasi baru atau ubah filter pencarian." />
      ) : (
        <div className="bg-white dark:bg-[#111318] border border-slate-200 dark:border-slate-800 rounded-xl overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 dark:bg-slate-900/60 text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
              <tr>
                <th className="py-2.5 px-4 font-medium">Aplikasi & Pemilik</th>
                <th className="py-2.5 px-3 font-medium">Domain / Callback</th>
                <th className="py-2.5 px-3 font-medium">Approval Status</th>
                <th className="py-2.5 px-3 font-medium text-right">Kuota Req/Hari</th>
                <th className="py-2.5 px-3 font-medium text-right">Storage</th>
                <th className="py-2.5 px-4 font-medium text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {filtered.map((a) => (
                <tr key={a.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-900/40">
                  <td className="py-3 px-4">
                    <p className="font-semibold text-slate-900 dark:text-slate-100">{a.name}</p>
                    <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                      {a.slug} · {a.ownerName} ({a.orgUnit})
                    </p>
                  </td>
                  <td className="py-3 px-3 text-slate-600 dark:text-slate-300 max-w-[210px] truncate">
                    {a.primaryDomain || a.allowedDomains || 'Belum diisi'}
                  </td>
                  <td className="py-3 px-3">
                    <DotStatus state={approvalStateKind(a.approvalStatus)} label={a.approvalStatus} />
                  </td>
                  <td className="py-3 px-3 text-right font-mono tabular-nums">
                    {a.requestsToday} / {a.quotaDailyRequests}
                  </td>
                  <td className="py-3 px-3 text-right font-mono tabular-nums">
                    {formatBytes(a.storageUsedBytes)} / {a.quotaStorageMb} MB
                  </td>
                  <td className="py-3 px-4 text-right space-x-3 whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => navigate(`/admin/api/database/${a.id}`)}
                      className="text-slate-600 dark:text-slate-300 hover:text-sky-600"
                    >
                      DBaaS
                    </button>
                    <button
                      type="button"
                      onClick={() => navigate(`/admin/api/storage/${a.id}`)}
                      className="text-slate-600 dark:text-slate-300 hover:text-sky-600"
                    >
                      Storage
                    </button>
                    <button
                      type="button"
                      onClick={() => navigate(`/admin/api/applications/${a.id}`)}
                      className="text-sky-600 dark:text-sky-400 font-medium hover:underline"
                    >
                      Detail & Persetujuan
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Modal open={createOpen} onClose={() => setCreateOpen(false)} title="Daftarkan Aplikasi Independen Baru">
        <form onSubmit={handleCreate} className="space-y-3 text-xs">
          {feedback ? (
            <p className="p-2.5 rounded-lg bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300">{feedback}</p>
          ) : null}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="block space-y-1">
              <span className="font-medium text-slate-700 dark:text-slate-300">Nama Aplikasi *</span>
              <input
                required
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder="Portal Seleksi DPBI"
                className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-900"
              />
            </label>
            <label className="block space-y-1">
              <span className="font-medium text-slate-700 dark:text-slate-300">Slug Unik</span>
              <input
                value={form.slug}
                onChange={(e) => setForm({ ...form, slug: e.target.value })}
                placeholder="portal-seleksi-dpbi"
                className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-900 font-mono"
              />
            </label>
            <label className="block space-y-1">
              <span className="font-medium text-slate-700 dark:text-slate-300">Pemilik / PIC</span>
              <input
                value={form.ownerName}
                onChange={(e) => setForm({ ...form, ownerName: e.target.value })}
                placeholder="Tim Teknologi DPBI"
                className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-900"
              />
            </label>
            <label className="block space-y-1">
              <span className="font-medium text-slate-700 dark:text-slate-300">Status Awal</span>
              <select
                value={form.approvalStatus}
                onChange={(e) => setForm({ ...form, approvalStatus: e.target.value })}
                className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-900"
              >
                <option value="draft">draft</option>
                <option value="menunggu_persetujuan">menunggu_persetujuan</option>
                <option value="disetujui">disetujui</option>
                <option value="aktif">aktif</option>
              </select>
            </label>
            <label className="block space-y-1">
              <span className="font-medium text-slate-700 dark:text-slate-300">Domain Utama / Allowed CORS</span>
              <input
                value={form.allowedDomains}
                onChange={(e) => setForm({ ...form, allowedDomains: e.target.value, primaryDomain: e.target.value })}
                placeholder="https://seleksi.dutapelajarberbudaya.web.id"
                className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-900"
              />
            </label>
            <label className="block space-y-1">
              <span className="font-medium text-slate-700 dark:text-slate-300">Lingkungan</span>
              <select
                value={form.environment}
                onChange={(e) => setForm({ ...form, environment: e.target.value as 'production' | 'development' })}
                className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-900"
              >
                <option value="production">production</option>
                <option value="development">development (sandbox)</option>
              </select>
            </label>
            <label className="block space-y-1">
              <span className="font-medium text-slate-700 dark:text-slate-300">Kuota Request / Hari</span>
              <input
                type="number"
                min={10}
                value={form.quotaDailyRequests}
                onChange={(e) => setForm({ ...form, quotaDailyRequests: Number(e.target.value) })}
                className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-900 font-mono"
              />
            </label>
            <label className="block space-y-1">
              <span className="font-medium text-slate-700 dark:text-slate-300">Kuota Storage (MB)</span>
              <input
                type="number"
                min={1}
                value={form.quotaStorageMb}
                onChange={(e) => setForm({ ...form, quotaStorageMb: Number(e.target.value) })}
                className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-900 font-mono"
              />
            </label>
          </div>
          <label className="block space-y-1">
            <span className="font-medium text-slate-700 dark:text-slate-300">Deskripsi Singkat</span>
            <textarea
              rows={2}
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
              className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-900"
            />
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setCreateOpen(false)}
              className="px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-700 dark:text-slate-200"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 bg-sky-600 hover:bg-sky-700 text-white font-medium rounded-lg disabled:opacity-50"
            >
              {saving ? 'Menyimpan...' : 'Daftarkan Aplikasi'}
            </button>
          </div>
        </form>
      </Modal>
    </AdminApiShell>
  );
}

export function ApiApplicationDetailPage({ applicationId }: { applicationId: string }) {
  const { navigate } = useAuth();
  const [detail, setDetail] = useState<{
    application: AppRow;
    keys: Array<Record<string, any>>;
    tables: Array<Record<string, any>>;
    buckets: Array<Record<string, any>>;
    webhooks: Array<Record<string, any>>;
    recentLogs: Array<Record<string, any>>;
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [transitionNote, setTransitionNote] = useState('');
  const [msg, setMsg] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiGet<any>(`/api/admin/api/applications/${encodeURIComponent(applicationId)}`);
      setDetail(res);
    } finally {
      setLoading(false);
    }
  }, [applicationId]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleTransition = async (targetStatus: string) => {
    setMsg('');
    try {
      await apiPost(`/api/admin/api/applications/${encodeURIComponent(applicationId)}/transition`, {
        targetStatus,
        notes: transitionNote || `Perubahan status ke ${targetStatus}`,
      });
      setMsg(`Status aplikasi berhasil diubah ke '${targetStatus}'.`);
      setTransitionNote('');
      await load();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'Gagal mengubah status aplikasi.');
    }
  };

  const handleUpdateQuotas = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!detail) return;
    const fd = new FormData(e.currentTarget);
    await apiPatch(`/api/admin/api/applications/${detail.application.id}`, {
      quotaDailyRequests: Number(fd.get('quotaDailyRequests')),
      quotaStorageMb: Number(fd.get('quotaStorageMb')),
      allowedDomains: String(fd.get('allowedDomains') || ''),
    });
    setMsg('Konfigurasi kuota & domain berhasil diperbarui.');
    await load();
  };

  return (
    <AdminApiShell
      activeSection="application_detail"
      title={detail?.application.name || 'Detail Aplikasi'}
      subtitle={detail ? `Slug: ${detail.application.slug} · Pemilik: ${detail.application.ownerName}` : 'Memuat detail registry aplikasi...'}
      actions={
        detail ? (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => navigate(`/admin/api/database/${detail.application.id}`)}
              className="px-3 py-2 text-xs font-medium border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              Kelola DBaaS ({detail.tables.length})
            </button>
            <button
              type="button"
              onClick={() => navigate(`/admin/api/storage/${detail.application.id}`)}
              className="px-3 py-2 text-xs font-medium border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              Kelola Storage ({detail.buckets.length})
            </button>
          </div>
        ) : null
      }
    >
      {loading ? (
        <LoadingSkeleton rows={5} />
      ) : !detail ? (
        <EmptyState title="Aplikasi tidak ditemukan" description="Kembali ke daftar registry aplikasi." />
      ) : (
        <div className="space-y-5">
          {msg ? (
            <div className="p-3 text-xs rounded-lg bg-sky-50 dark:bg-sky-950/50 border border-sky-200 dark:border-sky-800 text-sky-800 dark:text-sky-200">
              {msg}
            </div>
          ) : null}

          {/* Lifecycle Gate Control */}
          <div className="bg-white dark:bg-[#111318] border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Gerbang Siklus Hidup & Persetujuan Produksi
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Hanya aplikasi berstatus <span className="font-mono">disetujui</span> atau <span className="font-mono">aktif</span> yang dapat mengakses API produksi.
                </p>
              </div>
              <DotStatus state={approvalStateKind(detail.application.approvalStatus)} label={detail.application.approvalStatus} />
            </div>

            <input
              type="text"
              value={transitionNote}
              onChange={(e) => setTransitionNote(e.target.value)}
              placeholder="Catatan keputusan persetujuan / penangguhan (opsional)..."
              className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
            />
            <div className="flex flex-wrap gap-2">
              {APP_LIFECYCLE_STATES.map((st) => (
                <button
                  key={st}
                  type="button"
                  disabled={detail.application.approvalStatus === st}
                  onClick={() => void handleTransition(st)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
                    detail.application.approvalStatus === st
                      ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900 border-transparent'
                      : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                  }`}
                >
                  Set {st}
                </button>
              ))}
            </div>
          </div>

          {/* Quotas & Keys Summary */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <form
              onSubmit={handleUpdateQuotas}
              className="bg-white dark:bg-[#111318] border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3 text-xs"
            >
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Kuota & Kebijakan Domain</h2>
              <label className="block space-y-1">
                <span className="text-slate-600 dark:text-slate-400">Domain CORS Diizinkan (pisah koma)</span>
                <input
                  name="allowedDomains"
                  defaultValue={detail.application.allowedDomains}
                  className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-900 font-mono"
                />
              </label>
              <div className="grid grid-cols-2 gap-3">
                <label className="block space-y-1">
                  <span className="text-slate-600 dark:text-slate-400">Kuota Request / Hari</span>
                  <input
                    name="quotaDailyRequests"
                    type="number"
                    defaultValue={detail.application.quotaDailyRequests}
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-900 font-mono"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-slate-600 dark:text-slate-400">Kuota Storage (MB)</span>
                  <input
                    name="quotaStorageMb"
                    type="number"
                    defaultValue={detail.application.quotaStorageMb}
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-900 font-mono"
                  />
                </label>
              </div>
              <button
                type="submit"
                className="px-3.5 py-2 bg-sky-600 hover:bg-sky-700 text-white font-medium rounded-lg"
              >
                Simpan Konfigurasi
              </button>
            </form>

            <div className="bg-white dark:bg-[#111318] border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3 text-xs">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  API Keys Aplikasi ({detail.keys.length})
                </h2>
                <button
                  type="button"
                  onClick={() => navigate('/admin/api/keys')}
                  className="text-sky-600 dark:text-sky-400 font-medium hover:underline"
                >
                  Kelola / Terbitkan Key
                </button>
              </div>
              {detail.keys.length === 0 ? (
                <p className="text-slate-500 dark:text-slate-400">Belum ada API Key diterbitkan untuk aplikasi ini.</p>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {detail.keys.map((k) => (
                    <div key={String(k.id)} className="py-2 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-mono font-medium text-slate-900 dark:text-slate-100 truncate">
                          {String(k.key_prefix)} · {String(k.key_type)}
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          {(k.scopes as string[]).slice(0, 3).join(', ')}
                          {(k.scopes as string[]).length > 3 ? ` +${(k.scopes as string[]).length - 3}` : ''}
                        </p>
                      </div>
                      <DotStatus state={approvalStateKind(String(k.status))} label={String(k.status)} />
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Recent Logs */}
          <div className="bg-white dark:bg-[#111318] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Log Permintaan API Terbaru</h2>
            </div>
            {detail.recentLogs.length === 0 ? (
              <p className="p-4 text-xs text-slate-500 dark:text-slate-400">Belum ada log akses API dari aplikasi ini.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-900/60 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                    <tr>
                      <th className="py-2 px-4">Waktu</th>
                      <th className="py-2 px-3">Method & Endpoint</th>
                      <th className="py-2 px-3">Status</th>
                      <th className="py-2 px-3 text-right">Latency</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono">
                    {detail.recentLogs.slice(0, 20).map((lg) => (
                      <tr key={String(lg.id)}>
                        <td className="py-2 px-4 text-[11px] text-slate-500">{formatTanggalIndonesia(String(lg.created_at), true)}</td>
                        <td className="py-2 px-3">{String(lg.method)} {String(lg.endpoint)}</td>
                        <td className="py-2 px-3">{String(lg.status_code)}</td>
                        <td className="py-2 px-3 text-right tabular-nums">{String(lg.latency_ms)} ms</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
    </AdminApiShell>
  );
}

export function ApiKeysManagementPage() {
  const [keys, setKeys] = useState<Array<Record<string, any>>>([]);
  const [apps, setApps] = useState<AppRow[]>([]);
  const [scopesCatalog, setScopesCatalog] = useState<Array<{ scope: string; label: string; group: string }>>([]);
  const [loading, setLoading] = useState(true);
  const [createOpen, setCreateOpen] = useState(false);
  const [secretReveal, setSecretReveal] = useState<{ title: string; secret: string; prefix: string } | null>(null);
  const [copied, setCopied] = useState(false);

  const [form, setForm] = useState({
    tenantId: '',
    keyType: 'server_secret' as 'server_secret' | 'public_client' | 'webhook_secret',
    environment: 'production' as 'production' | 'development',
    validityDays: 90,
    rateLimitPerMin: 120,
    ipAllowlist: '',
    description: '',
    scopes: ['database:read', 'storage:read', 'satu:organization:read'] as string[],
  });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [kRes, aRes, sRes] = await Promise.all([
        apiGet<{ keys: Array<Record<string, any>> }>('/api/admin/api/keys'),
        apiGet<{ applications: AppRow[] }>('/api/admin/api/applications'),
        apiGet<{ scopes: Array<{ scope: string; label: string; group: string }> }>('/api/admin/api/scopes'),
      ]);
      setKeys(kRes.keys || []);
      const appList = aRes.applications || [];
      setApps(appList);
      setScopesCatalog(sRes.scopes || []);
      if (!form.tenantId && appList.length > 0) {
        setForm((prev) => ({ ...prev, tenantId: appList[0].id }));
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const toggleScope = (sc: string) => {
    setForm((prev) => ({
      ...prev,
      scopes: prev.scopes.includes(sc) ? prev.scopes.filter((x) => x !== sc) : [...prev.scopes, sc],
    }));
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await apiPost<{ ok: boolean; key: any; secretOnce: string }>('/api/admin/api/keys', form);
    setCreateOpen(false);
    setSecretReveal({
      title: `API Key Baru (${res.key.keyType})`,
      secret: res.secretOnce,
      prefix: res.key.keyPrefix,
    });
    await load();
  };

  const handleRotate = async (keyId: string) => {
    const res = await apiPost<{ ok: boolean; keyPrefix: string; secretOnce: string }>(`/api/admin/api/keys/${keyId}/rotate`, {});
    setSecretReveal({
      title: 'Kunci Berhasil Dirotasi (Secret Lama Langsung Tidak Berlaku)',
      secret: res.secretOnce,
      prefix: res.keyPrefix,
    });
    await load();
  };

  const handleRevoke = async (keyId: string) => {
    await apiPost(`/api/admin/api/keys/${keyId}/revoke`, { reason: 'Dicabut dari Konsol API Keys Super Admin' });
    await load();
  };

  return (
    <AdminApiShell
      activeSection="keys"
      title="API Key, Secret & IP Allowlist"
      subtitle="Pemisahan tegas antara Server Secret Key, Public Client Key (hanya baca non-transaksional), dan Webhook Signing Secret. Secret hanya ditampilkan sekali."
      actions={
        <button
          type="button"
          onClick={() => setCreateOpen(true)}
          className="px-3.5 py-2 text-xs font-medium bg-sky-600 hover:bg-sky-700 text-white rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>Terbitkan Key Baru</span>
        </button>
      }
    >
      {loading ? (
        <LoadingSkeleton rows={5} />
      ) : keys.length === 0 ? (
        <EmptyState title="Belum ada API Key" description="Terbitkan kunci pertama untuk aplikasi terdaftar." />
      ) : (
        <div className="bg-white dark:bg-[#111318] border border-slate-200 dark:border-slate-800 rounded-xl overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 dark:bg-slate-900/60 text-slate-500 border-b border-slate-200 dark:border-slate-800">
              <tr>
                <th className="py-2.5 px-4 font-medium">Prefix & Jenis</th>
                <th className="py-2.5 px-3 font-medium">Aplikasi</th>
                <th className="py-2.5 px-3 font-medium">Scopes & IP</th>
                <th className="py-2.5 px-3 font-medium">Status</th>
                <th className="py-2.5 px-3 font-medium">Kedaluwarsa</th>
                <th className="py-2.5 px-4 font-medium text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {keys.map((k) => (
                <tr key={String(k.id)} className="hover:bg-slate-50/70 dark:hover:bg-slate-900/40">
                  <td className="py-3 px-4">
                    <p className="font-mono font-semibold text-slate-900 dark:text-slate-100">{String(k.key_prefix)}...</p>
                    <p className="text-[11px] text-slate-500">
                      {String(k.key_type || 'server_secret')} · {String(k.integration_environment || 'production')}
                    </p>
                  </td>
                  <td className="py-3 px-3">
                    <p className="font-medium text-slate-900 dark:text-slate-100">{String(k.application_name || '-')}</p>
                    <p className="text-[11px] font-mono text-slate-500">{String(k.application_approval_status || '-')}</p>
                  </td>
                  <td className="py-3 px-3 max-w-[240px]">
                    <p className="truncate text-slate-700 dark:text-slate-300">
                      {(k.scopes as string[]).join(', ') || '(webhook secret)'}
                    </p>
                    <p className="text-[11px] font-mono text-slate-500 truncate">
                      IP: {(k.ipAllowlist as string[]).length > 0 ? (k.ipAllowlist as string[]).join(', ') : 'Semua IP'}
                    </p>
                  </td>
                  <td className="py-3 px-3">
                    <DotStatus state={approvalStateKind(String(k.status))} label={String(k.status)} />
                  </td>
                  <td className="py-3 px-3 font-mono text-[11px] text-slate-500">
                    {k.expires_at ? formatTanggalIndonesia(String(k.expires_at), false) : 'Tanpa batas'}
                  </td>
                  <td className="py-3 px-4 text-right space-x-2 whitespace-nowrap">
                    {k.status === 'aktif' ? (
                      <>
                        <button
                          type="button"
                          onClick={() => void handleRotate(String(k.id))}
                          className="px-2.5 py-1 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1"
                        >
                          <RotateCw className="w-3 h-3" />
                          <span>Rotasi</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleRevoke(String(k.id))}
                          className="px-2.5 py-1 border border-red-200 dark:border-red-900 text-red-700 dark:text-red-300 rounded-md hover:bg-red-50 dark:hover:bg-red-950/30 inline-flex items-center gap-1"
                        >
                          <ShieldAlert className="w-3 h-3" />
                          <span>Cabut</span>
                        </button>
                      </>
                    ) : (
                      <span className="text-[11px] text-slate-400">Dicabut</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Modal open={createOpen} onClose={() => setCreateOpen(false)} title="Terbitkan API Key Terisolasi">
        <form onSubmit={handleCreate} className="space-y-3 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="block space-y-1">
              <span className="font-medium">Aplikasi Tujuan *</span>
              <select
                required
                value={form.tenantId}
                onChange={(e) => setForm({ ...form, tenantId: e.target.value })}
                className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-900"
              >
                {apps.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} ({a.approvalStatus})
                  </option>
                ))}
              </select>
            </label>
            <label className="block space-y-1">
              <span className="font-medium">Tipe Kunci</span>
              <select
                value={form.keyType}
                onChange={(e) => setForm({ ...form, keyType: e.target.value as any })}
                className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-900"
              >
                <option value="server_secret">server_secret (Backend Eksternal)</option>
                <option value="public_client">public_client (Read-Only Publik/Seleksi)</option>
                <option value="webhook_secret">webhook_secret (Signing Secret)</option>
              </select>
            </label>
            <label className="block space-y-1">
              <span className="font-medium">IP Allowlist (CIDR / IPv4 pisah koma)</span>
              <input
                value={form.ipAllowlist}
                onChange={(e) => setForm({ ...form, ipAllowlist: e.target.value })}
                placeholder="Kosongkan untuk semua IP, mis. 203.0.113.10, 10.0.0.0/24"
                className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-900 font-mono"
              />
            </label>
            <label className="block space-y-1">
              <span className="font-medium">Rate Limit (req / menit)</span>
              <input
                type="number"
                min={5}
                max={5000}
                value={form.rateLimitPerMin}
                onChange={(e) => setForm({ ...form, rateLimitPerMin: Number(e.target.value) })}
                className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-900 font-mono"
              />
            </label>
          </div>
          {form.keyType !== 'webhook_secret' ? (
            <div className="space-y-1.5">
              <span className="font-medium block">Granular Permission Scopes</span>
              <div className="max-h-48 overflow-y-auto border border-slate-200 dark:border-slate-800 rounded-lg p-2.5 grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                {scopesCatalog.map((sc) => (
                  <label key={sc.scope} className="flex items-start gap-2 cursor-pointer p-1 rounded hover:bg-slate-50 dark:hover:bg-slate-900">
                    <input
                      type="checkbox"
                      checked={form.scopes.includes(sc.scope)}
                      onChange={() => toggleScope(sc.scope)}
                      className="mt-0.5"
                    />
                    <span className="min-w-0">
                      <span className="font-mono font-medium block truncate">{sc.scope}</span>
                      <span className="text-[11px] text-slate-500">{sc.label}</span>
                    </span>
                  </label>
                ))}
              </div>
            </div>
          ) : null}
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setCreateOpen(false)} className="px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg">
              Batal
            </button>
            <button type="submit" className="px-4 py-2 bg-sky-600 hover:bg-sky-700 text-white font-medium rounded-lg">
              Terbitkan Key
            </button>
          </div>
        </form>
      </Modal>

      <Modal open={Boolean(secretReveal)} onClose={() => setSecretReveal(null)} title={secretReveal?.title || 'Secret Kunci'}>
        {secretReveal ? (
          <div className="space-y-3 text-xs">
            <p className="text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 p-3 rounded-lg border border-amber-200 dark:border-amber-900">
              Simpan token rahasia ini sekarang. Server hanya menyimpan hash SHA-256 dan tidak dapat menampilkan kembali secret ini setelah dialog ditutup.
            </p>
            <div className="p-3 bg-slate-950 text-slate-100 rounded-lg font-mono break-all flex items-center justify-between gap-3">
              <span>{secretReveal.secret}</span>
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard?.writeText(secretReveal.secret);
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1800);
                }}
                className="px-2.5 py-1.5 bg-slate-800 hover:bg-slate-700 rounded text-white shrink-0 inline-flex items-center gap-1"
              >
                {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copied ? 'Tersalin' : 'Salin'}</span>
              </button>
            </div>
            <div className="flex justify-end">
              <button type="button" onClick={() => setSecretReveal(null)} className="px-4 py-2 bg-sky-600 text-white rounded-lg font-medium">
                Sudah Saya Simpan
              </button>
            </div>
          </div>
        ) : null}
      </Modal>
    </AdminApiShell>
  );
}

export function ApiScopesCatalogPage() {
  const [scopes, setScopes] = useState<Array<{ scope: string; label: string; description: string; group: string }>>([]);
  const [query, setQuery] = useState('');
  const [group, setGroup] = useState('all');

  useEffect(() => {
    void apiGet<{ scopes: any[] }>('/api/admin/api/scopes').then((r) => setScopes(r.scopes || []));
  }, []);

  const filtered = scopes.filter((s) => {
    if (group !== 'all' && s.group !== group) return false;
    if (!query.trim()) return true;
    const q = query.toLowerCase();
    return s.scope.toLowerCase().includes(q) || s.label.toLowerCase().includes(q) || s.description.toLowerCase().includes(q);
  });

  return (
    <AdminApiShell
      activeSection="scopes"
      title="Katalog Scope & Izin Akses API"
      subtitle="Daftar seluruh permission scope terperinci yang diterapkan pada middleware autentikasi Bearer API Key."
    >
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-[#111318] border border-slate-200 dark:border-slate-800 rounded-xl p-3">
        <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-900 rounded-lg">
          {['all', 'platform', 'public', 'integration', 'tenant'].map((g) => (
            <button
              key={g}
              type="button"
              onClick={() => setGroup(g)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md ${
                group === g ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm' : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              {g === 'all' ? 'Semua' : g}
            </button>
          ))}
        </div>
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Cari nama scope atau fungsi..."
          className="px-3 py-1.5 text-xs bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg min-w-[220px]"
        />
      </div>

      <div className="bg-white dark:bg-[#111318] border border-slate-200 dark:border-slate-800 rounded-xl overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="bg-slate-50 dark:bg-slate-900/60 text-slate-500 border-b border-slate-200 dark:border-slate-800">
            <tr>
              <th className="py-2.5 px-4 font-medium">Scope Identifier</th>
              <th className="py-2.5 px-3 font-medium">Grup</th>
              <th className="py-2.5 px-3 font-medium">Label</th>
              <th className="py-2.5 px-4 font-medium">Keterangan</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {filtered.map((s) => (
              <tr key={s.scope}>
                <td className="py-2.5 px-4 font-mono font-medium text-slate-900 dark:text-slate-100">{s.scope}</td>
                <td className="py-2.5 px-3 text-slate-500">{s.group}</td>
                <td className="py-2.5 px-3 font-medium text-slate-800 dark:text-slate-200">{s.label}</td>
                <td className="py-2.5 px-4 text-slate-600 dark:text-slate-400">{s.description}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </AdminApiShell>
  );
}
