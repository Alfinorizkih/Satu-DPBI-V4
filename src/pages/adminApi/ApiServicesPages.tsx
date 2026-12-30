import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Download,
  FileDown,
  FileUp,
  ListChecks,
  Mail,
  Play,
  RefreshCw,
  RotateCcw,
  Trash2,
  Upload,
} from 'lucide-react';
import { apiDelete, apiGet, apiPost, apiPostFormData } from '../../lib/api';
import { formatTanggalIndonesia } from '../../lib/rbac';
import { EmptyState, LoadingSkeleton } from '../../components/ui';
import { AdminApiShell, approvalStateKind, DotStatus } from './AdminApiShell';

export function ApiEmailServicePage() {
  const [data, setData] = useState<{
    runtime: { configured: boolean; deliveryMode: string; fromAddress?: string; host?: string };
    dispatches: Array<Record<string, any>>;
    suppressions: Array<Record<string, any>>;
    templates: Array<Record<string, any>>;
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [supEmail, setSupEmail] = useState('');
  const [supReason, setSupReason] = useState('bounced');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await apiGet<any>('/api/admin/api/email');
      setData(res);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Gagal memuat layanan email terpusat.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleAddSuppression = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      await apiPost('/api/admin/api/email/suppressions', { email: supEmail.trim(), reason: supReason });
      setNotice(`Alamat '${supEmail.trim()}' ditambahkan ke suppression list.`);
      setSupEmail('');
      await load();
    } catch (e2) {
      setError(e2 instanceof Error ? e2.message : 'Gagal menambah suppression.');
    }
  };

  const handleRemoveSuppression = async (email: string) => {
    try {
      await apiDelete(`/api/admin/api/email/suppressions/${encodeURIComponent(email)}`);
      setNotice(`Alamat '${email}' dihapus dari suppression list.`);
      await load();
    } catch (e2) {
      setError(e2 instanceof Error ? e2.message : 'Gagal menghapus suppression.');
    }
  };

  return (
    <AdminApiShell
      activeSection="email"
      title="Email Service Terpusat"
      subtitle="Mesin pengiriman transaksional & massal terpadu lintas aplikasi dengan rendering variabel ketat, antrean retry, dan suppression list."
      actions={
        <button
          type="button"
          onClick={() => void load()}
          className="px-3 py-2 text-xs font-medium bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 rounded-lg inline-flex items-center gap-1.5"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>Muat Ulang</span>
        </button>
      }
    >
      {error ? (
        <div className="p-3.5 rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 text-sm text-red-700 dark:text-red-300">
          {error}
        </div>
      ) : null}
      {notice ? (
        <div className="p-3.5 rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/30 text-sm text-emerald-700 dark:text-emerald-300">
          {notice}
        </div>
      ) : null}

      {loading || !data ? (
        <LoadingSkeleton rows={4} />
      ) : (
        <div className="space-y-5">
          <div className="bg-white dark:bg-[#111318] border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Status Runtime SMTP Terpusat</h2>
              <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
                Mode: <span className="font-mono font-medium">{data.runtime.deliveryMode}</span>
                {data.runtime.host ? ` · Host: ${data.runtime.host}` : ' · Kredensial SMTP produksi belum diisi (antrean tercatat jujur sebagai mode antrean/non-eksternal).'}
              </p>
            </div>
            <DotStatus state={data.runtime.configured ? 'ok' : 'warn'} label={data.runtime.configured ? 'SMTP Terkonfigurasi' : 'Mode Antrean Lokal'} />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            {/* Dispatches */}
            <div className="lg:col-span-7 bg-white dark:bg-[#111318] border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Log Pengiriman ({data.dispatches.length})</h2>
                <Mail className="w-4 h-4 text-slate-400" />
              </div>
              {data.dispatches.length === 0 ? (
                <EmptyState title="Belum Ada Pengiriman Email" description="Permintaan dari /api/v1/platform/email/send dan /send-bulk akan muncul di sini." />
              ) : (
                <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-lg">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-slate-50 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300">
                      <tr>
                        <th className="py-2 px-3 font-medium">Penerima</th>
                        <th className="py-2 px-3 font-medium">Subjek</th>
                        <th className="py-2 px-3 font-medium">Status</th>
                        <th className="py-2 px-3 font-medium">Waktu</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                      {data.dispatches.slice(0, 30).map((d) => (
                        <tr key={d.id}>
                          <td className="py-2 px-3 font-mono text-slate-800 dark:text-slate-200">{d.recipient_email}</td>
                          <td className="py-2 px-3 text-slate-700 dark:text-slate-300 max-w-xs truncate">{d.subject}</td>
                          <td className="py-2 px-3">
                            <DotStatus state={approvalStateKind(d.status)} label={d.status} />
                          </td>
                          <td className="py-2 px-3 text-slate-500 dark:text-slate-400 whitespace-nowrap">
                            {formatTanggalIndonesia(d.created_at)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Suppression List */}
            <div className="lg:col-span-5 space-y-4">
              <div className="bg-white dark:bg-[#111318] border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Suppression & Bounce List ({data.suppressions.length})</h2>
                <form onSubmit={handleAddSuppression} className="flex flex-col gap-2">
                  <input
                    type="email"
                    required
                    value={supEmail}
                    onChange={(e) => setSupEmail(e.target.value)}
                    placeholder="email@domain.com"
                    className="px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                  />
                  <div className="flex gap-2">
                    <select
                      value={supReason}
                      onChange={(e) => setSupReason(e.target.value)}
                      className="flex-1 px-2.5 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                    >
                      <option value="bounced">Hard Bounce</option>
                      <option value="unsubscribed">Unsubscribed</option>
                      <option value="admin_suppressed">Blokir Admin</option>
                    </select>
                    <button type="submit" className="px-3 py-2 text-xs font-medium bg-sky-600 text-white rounded-lg shrink-0">
                      Tambah
                    </button>
                  </div>
                </form>

                <div className="divide-y divide-slate-100 dark:divide-slate-800/80 max-h-64 overflow-y-auto">
                  {data.suppressions.map((s) => (
                    <div key={s.id} className="py-2 flex items-center justify-between gap-2 text-xs">
                      <div className="min-w-0">
                        <div className="font-mono text-slate-800 dark:text-slate-200 truncate">{s.email}</div>
                        <div className="text-[11px] text-slate-500">{s.reason}</div>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleRemoveSuppression(s.email)}
                        className="text-red-600 dark:text-red-400 hover:underline shrink-0"
                      >
                        Hapus
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              <div className="bg-white dark:bg-[#111318] border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-2">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Template Email Tersedia ({data.templates.length})</h2>
                <div className="space-y-1.5 text-xs">
                  {data.templates.slice(0, 8).map((t) => (
                    <div key={t.id} className="flex items-center justify-between py-1 border-b border-slate-100 dark:border-slate-800/70 last:border-0">
                      <span className="font-medium text-slate-800 dark:text-slate-200 truncate">{t.name}</span>
                      <span className="text-slate-500 font-mono">{t.category}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </AdminApiShell>
  );
}

export function ApiImportEnginePage() {
  const [jobs, setJobs] = useState<Array<Record<string, any>>>([]);
  const [tenants, setTenants] = useState<Array<{ id: string; name: string; slug: string }>>([]);
  const [selectedTenant, setSelectedTenant] = useState('');
  const [targetTable, setTargetTable] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [staging, setStaging] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [imp, appRes] = await Promise.all([
        apiGet<{ jobs: Array<Record<string, any>> }>('/api/admin/api/import'),
        apiGet<{ applications: Array<{ id: string; name: string; slug: string }> }>('/api/admin/api/applications'),
      ]);
      setJobs(imp.jobs || []);
      setTenants(appRes.applications || []);
      if (appRes.applications?.length && !selectedTenant) {
        setSelectedTenant(appRes.applications[0].id);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Gagal memuat Import Engine.');
    } finally {
      setLoading(false);
    }
  }, [selectedTenant]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleStage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!file || !selectedTenant || !targetTable.trim()) return;
    setStaging(true);
    setError('');
    setNotice('');
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('tenantId', selectedTenant);
      fd.append('targetKind', 'dbaas_table');
      fd.append('targetTable', targetTable.trim().toLowerCase());
      const res = await apiPostFormData<{ importJobId: string; totalRows: number; validRows: number; duplicateRows: number; errorRows: number }>(
        '/api/admin/api/import/stage',
        fd
      );
      setNotice(
        `Dry-run selesai (${res.importJobId}): ${res.totalRows} baris terbaca (${res.validRows} valid, ${res.duplicateRows} duplikat, ${res.errorRows} galat).`
      );
      setFile(null);
      await load();
    } catch (e2) {
      setError(e2 instanceof Error ? e2.message : 'Gagal staging impor berkas.');
    } finally {
      setStaging(false);
    }
  };

  const handleAction = async (id: string, action: 'commit' | 'rollback') => {
    setError('');
    setNotice('');
    try {
      const res = await apiPost<Record<string, any>>(`/api/admin/api/import/${encodeURIComponent(id)}/${action}`, {});
      setNotice(
        action === 'commit'
          ? `Commit impor selesai (${res.committedRows} baris masuk ke DBaaS).`
          : `Rollback selesai (${res.rolledBackRows} baris dibatalkan).`
      );
      await load();
    } catch (e2) {
      setError(e2 instanceof Error ? e2.message : `Gagal ${action} impor.`);
    }
  };

  return (
    <AdminApiShell
      activeSection="import"
      title="Central Import Engine (Dry-Run, Commit & Rollback)"
      subtitle="Unggah CSV, XLSX, JSON, atau arsip ZIP untuk validasi pra-tulis (dry-run). Impor tabular PDF ditolak secara eksplisit agar integritas data terjaga."
    >
      {error ? (
        <div className="p-3.5 rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 text-sm text-red-700 dark:text-red-300">
          {error}
        </div>
      ) : null}
      {notice ? (
        <div className="p-3.5 rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/30 text-sm text-emerald-700 dark:text-emerald-300">
          {notice}
        </div>
      ) : null}

      <form onSubmit={handleStage} className="bg-white dark:bg-[#111318] border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
        <div className="flex items-center gap-2">
          <FileUp className="w-4 h-4 text-sky-600" />
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Stage Berkas Impor Baru</h2>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Aplikasi Tujuan</label>
            <select
              value={selectedTenant}
              onChange={(e) => setSelectedTenant(e.target.value)}
              className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
            >
              {tenants.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name} ({t.slug})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Nama Tabel DBaaS Tujuan</label>
            <input
              type="text"
              required
              value={targetTable}
              onChange={(e) => setTargetTable(e.target.value)}
              placeholder="mis. pendaftar_lomba"
              className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Berkas (.csv / .xlsx / .json / .zip)</label>
            <input type="file" onChange={(e) => setFile(e.target.files?.[0] || null)} className="w-full text-xs text-slate-600 dark:text-slate-300" />
          </div>
        </div>
        <div className="flex justify-end">
          <button
            type="submit"
            disabled={!file || !selectedTenant || !targetTable.trim() || staging}
            className="px-4 py-2 text-xs font-medium bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white rounded-lg inline-flex items-center gap-1.5"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>{staging ? 'Memproses Dry-Run...' : 'Jalankan Dry-Run'}</span>
          </button>
        </div>
      </form>

      {loading ? (
        <LoadingSkeleton rows={4} />
      ) : jobs.length === 0 ? (
        <EmptyState title="Belum Ada Job Impor" description="Unggah berkas melalui formulir di atas atau /api/v1/platform/import/stage." />
      ) : (
        <div className="bg-white dark:bg-[#111318] border border-slate-200 dark:border-slate-800 rounded-xl overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300">
              <tr>
                <th className="py-2.5 px-3 font-medium">Berkas & Tujuan</th>
                <th className="py-2.5 px-3 font-medium">Ringkasan Baris</th>
                <th className="py-2.5 px-3 font-medium">Status</th>
                <th className="py-2.5 px-3 font-medium">Waktu</th>
                <th className="py-2.5 px-3 text-right font-medium">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {jobs.map((j) => (
                <tr key={j.id}>
                  <td className="py-2.5 px-3">
                    <div className="font-medium text-slate-900 dark:text-slate-100">{j.file_name}</div>
                    <div className="text-[11px] font-mono text-slate-500">
                      {j.source_format} → {j.target_table || j.target_kind}
                    </div>
                  </td>
                  <td className="py-2.5 px-3 tabular-nums text-slate-700 dark:text-slate-300">
                    Total {j.total_rows} · Valid {j.valid_rows} · Duplikat {j.duplicate_rows} · Galat {j.error_rows}
                  </td>
                  <td className="py-2.5 px-3">
                    <DotStatus
                      state={j.status === 'committed' ? 'ok' : j.status === 'dry_run_ready' ? 'warn' : 'muted'}
                      label={j.status}
                    />
                  </td>
                  <td className="py-2.5 px-3 text-slate-500 whitespace-nowrap">{formatTanggalIndonesia(j.created_at)}</td>
                  <td className="py-2.5 px-3 text-right space-x-2 whitespace-nowrap">
                    {j.status === 'dry_run_ready' ? (
                      <button
                        type="button"
                        onClick={() => void handleAction(j.id, 'commit')}
                        className="px-2.5 py-1 bg-emerald-600 text-white rounded inline-flex items-center gap-1"
                      >
                        <CheckCircle2 className="w-3 h-3" />
                        <span>Commit</span>
                      </button>
                    ) : null}
                    {j.status === 'committed' ? (
                      <button
                        type="button"
                        onClick={() => void handleAction(j.id, 'rollback')}
                        className="px-2.5 py-1 border border-amber-300 dark:border-amber-800 text-amber-700 dark:text-amber-300 rounded inline-flex items-center gap-1"
                      >
                        <RotateCcw className="w-3 h-3" />
                        <span>Rollback</span>
                      </button>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </AdminApiShell>
  );
}

export function ApiExportEnginePage() {
  const [jobs, setJobs] = useState<Array<Record<string, any>>>([]);
  const [sourceKind, setSourceKind] = useState('satu_directory');
  const [format, setFormat] = useState<'csv' | 'xlsx' | 'json' | 'pdf' | 'zip'>('csv');
  const [tenantId, setTenantId] = useState('');
  const [tableName, setTableName] = useState('');
  const [creating, setCreating] = useState(false);
  const [lastDownloadUrl, setLastDownloadUrl] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiGet<{ jobs: Array<Record<string, any>> }>('/api/admin/api/export');
      setJobs(res.jobs || []);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Gagal memuat riwayat ekspor.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleExport = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    setError('');
    try {
      const res = await apiPost<{ downloadUrl: string; rowCount: number; format: string }>('/api/admin/api/export/create', {
        sourceKind,
        format,
        tenantId: tenantId.trim() || undefined,
        tableName: tableName.trim() || undefined,
      });
      setLastDownloadUrl(res.downloadUrl);
      await load();
    } catch (e2) {
      setError(e2 instanceof Error ? e2.message : 'Gagal membuat berkas ekspor.');
    } finally {
      setCreating(false);
    }
  };

  return (
    <AdminApiShell
      activeSection="export"
      title="Central Export Engine (CSV, XLSX, JSON, PDF, ZIP)"
      subtitle="Ekspor lintas sumber data dengan tautan unduhan bertoken kedaluwarsa 24 jam."
    >
      {error ? (
        <div className="p-3.5 rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 text-sm text-red-700 dark:text-red-300">
          {error}
        </div>
      ) : null}

      <form onSubmit={handleExport} className="bg-white dark:bg-[#111318] border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
        <div className="flex items-center gap-2">
          <FileDown className="w-4 h-4 text-sky-600" />
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Buat Paket Ekspor Resmi</h2>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Sumber Data</label>
            <select
              value={sourceKind}
              onChange={(e) => setSourceKind(e.target.value)}
              className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
            >
              <option value="satu_directory">Direktori Personalia Aktif</option>
              <option value="selection_participants">Peserta Seleksi</option>
              <option value="platform_email_logs">Log Email Platform</option>
              <option value="database_table">Tabel DBaaS Aplikasi</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Format Berkas</label>
            <select
              value={format}
              onChange={(e) => setFormat(e.target.value as any)}
              className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
            >
              <option value="csv">CSV</option>
              <option value="xlsx">Excel (XLSX)</option>
              <option value="json">JSON</option>
              <option value="pdf">PDF Ringkas</option>
              <option value="zip">ZIP Bundel (JSON + CSV)</option>
            </select>
          </div>
          {sourceKind === 'database_table' ? (
            <>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Tenant ID</label>
                <input
                  type="text"
                  value={tenantId}
                  onChange={(e) => setTenantId(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Nama Tabel</label>
                <input
                  type="text"
                  value={tableName}
                  onChange={(e) => setTableName(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                />
              </div>
            </>
          ) : null}
        </div>
        <div className="flex items-center justify-between gap-3">
          {lastDownloadUrl ? (
            <a
              href={lastDownloadUrl}
              target="_blank"
              rel="noreferrer"
              className="text-xs font-medium text-emerald-700 dark:text-emerald-300 underline inline-flex items-center gap-1"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Unduh Hasil Ekspor Terbaru</span>
            </a>
          ) : (
            <span />
          )}
          <button
            type="submit"
            disabled={creating}
            className="px-4 py-2 text-xs font-medium bg-sky-600 text-white rounded-lg"
          >
            {creating ? 'Menyiapkan...' : 'Hasilkan Ekspor'}
          </button>
        </div>
      </form>

      {loading ? (
        <LoadingSkeleton rows={3} />
      ) : (
        <div className="bg-white dark:bg-[#111318] border border-slate-200 dark:border-slate-800 rounded-xl overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300">
              <tr>
                <th className="py-2.5 px-3 font-medium">Sumber</th>
                <th className="py-2.5 px-3 font-medium">Format</th>
                <th className="py-2.5 px-3 font-medium">Baris</th>
                <th className="py-2.5 px-3 font-medium">Status</th>
                <th className="py-2.5 px-3 font-medium">Dibuat</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {jobs.map((j) => (
                <tr key={j.id}>
                  <td className="py-2.5 px-3 font-mono">{j.source_kind}</td>
                  <td className="py-2.5 px-3 uppercase font-medium">{j.export_format}</td>
                  <td className="py-2.5 px-3 tabular-nums">{j.row_count}</td>
                  <td className="py-2.5 px-3">
                    <DotStatus state="ok" label={j.status} />
                  </td>
                  <td className="py-2.5 px-3 text-slate-500">{formatTanggalIndonesia(j.created_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </AdminApiShell>
  );
}

export function ApiWebhooksPage() {
  const [data, setData] = useState<{
    endpoints: Array<Record<string, any>>;
    outboundLogs: Array<Record<string, any>>;
    inboundLogs: Array<Record<string, any>>;
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiGet<any>('/api/admin/api/webhooks');
      setData(res);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Gagal memuat konsol webhook 2-arah.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleReplay = async (logId: string) => {
    setError('');
    try {
      const res = await apiPost<{ ok: boolean; result: { statusCode: number } }>(`/api/admin/api/webhooks/${encodeURIComponent(logId)}/replay`, {});
      setNotice(`Replay webhook selesai (HTTP ${res.result?.statusCode || 0}).`);
      await load();
    } catch (e2) {
      setError(e2 instanceof Error ? e2.message : 'Gagal melakukan replay webhook.');
    }
  };

  return (
    <AdminApiShell
      activeSection="webhooks"
      title="Webhooks 2-Arah (Outbound HMAC & Inbound Verifier)"
      subtitle="Distribusi event bertanda tangan HMAC-SHA256 keluar beserta penerima inbound anti-replay (timestamp window 5 menit + idempotency Delivery-Id)."
      actions={
        <button
          type="button"
          onClick={() => void load()}
          className="px-3 py-2 text-xs font-medium bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 rounded-lg inline-flex items-center gap-1.5"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>Muat Ulang</span>
        </button>
      }
    >
      {error ? (
        <div className="p-3.5 rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 text-sm text-red-700 dark:text-red-300">
          {error}
        </div>
      ) : null}
      {notice ? (
        <div className="p-3.5 rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/30 text-sm text-emerald-700 dark:text-emerald-300">
          {notice}
        </div>
      ) : null}

      {loading || !data ? (
        <LoadingSkeleton rows={4} />
      ) : (
        <div className="space-y-5">
          <div className="bg-white dark:bg-[#111318] border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Endpoint Webhook Terdaftar ({data.endpoints.length})</h2>
            {data.endpoints.length === 0 ? (
              <p className="text-xs text-slate-500">Belum ada endpoint webhook keluar yang dikonfigurasi.</p>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {data.endpoints.map((ep) => (
                  <div key={ep.id} className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 text-xs space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-slate-900 dark:text-slate-100">{ep.name}</span>
                      <DotStatus state={ep.is_active ? 'ok' : 'muted'} label={ep.is_active ? 'Aktif' : 'Nonaktif'} />
                    </div>
                    <div className="font-mono text-slate-600 dark:text-slate-400 truncate">{ep.target_url}</div>
                    <div className="text-[11px] text-slate-500">Aplikasi: {ep.app_name || ep.tenant_id}</div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="bg-white dark:bg-[#111318] border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Log Outbound & Replay</h2>
              <div className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs max-h-96 overflow-y-auto">
                {data.outboundLogs.map((l) => (
                  <div key={l.id} className="py-2.5 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-mono font-medium text-slate-900 dark:text-slate-100 truncate">
                        {l.event_name} · HTTP {l.status_code}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        Percobaan {l.attempt_count} · {formatTanggalIndonesia(l.created_at)}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleReplay(l.id)}
                      className="px-2.5 py-1 border border-slate-200 dark:border-slate-700 rounded hover:bg-slate-50 dark:hover:bg-slate-800 shrink-0"
                    >
                      Replay
                    </button>
                  </div>
                ))}
              </div>
            </div>

            <div className="bg-white dark:bg-[#111318] border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Log Inbound (Dari Aplikasi Eksternal)</h2>
              <div className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs max-h-96 overflow-y-auto">
                {data.inboundLogs.map((l) => (
                  <div key={l.id} className="py-2.5 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-mono text-slate-900 dark:text-slate-100 truncate">
                        {l.tenant_slug} · {l.event_name}
                      </div>
                      <div className="text-[11px] text-slate-500 truncate">
                        Delivery: {l.delivery_id} · {formatTanggalIndonesia(l.created_at)}
                      </div>
                    </div>
                    <DotStatus state={l.signature_valid ? 'ok' : 'bad'} label={l.processing_status} />
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </AdminApiShell>
  );
}

export function ApiQueuesPage() {
  const [jobs, setJobs] = useState<Array<Record<string, any>>>([]);
  const [counts, setCounts] = useState<Array<{ status: string; c: number }>>([]);
  const [statusFilter, setStatusFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = statusFilter ? `?status=${encodeURIComponent(statusFilter)}` : '';
      const res = await apiGet<{ jobs: Array<Record<string, any>>; counts: Array<{ status: string; c: number }> }>(
        `/api/admin/api/queues${qs}`
      );
      setJobs(res.jobs || []);
      setCounts(res.counts || []);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Gagal memuat antrean worker.');
    } finally {
      setLoading(false);
    }
  }, [statusFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleTick = async () => {
    try {
      const res = await apiPost<{ processed: number; succeeded: number; failed: number }>('/api/admin/api/queues/tick', {});
      setNotice(`Worker memproses ${res.processed} tugas (berhasil ${res.succeeded}, gagal ${res.failed}).`);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Gagal memicu worker antrean.');
    }
  };

  const handleJobAction = async (jobId: string, action: 'retry' | 'cancel') => {
    try {
      await apiPost(`/api/admin/api/queues/${encodeURIComponent(jobId)}/${action}`, {});
      setNotice(`Tugas ${jobId} berhasil di-${action}.`);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : `Gagal ${action} tugas.`);
    }
  };

  return (
    <AdminApiShell
      activeSection="queues"
      title="Antrean Latar Belakang & Dead-Letter Queue"
      subtitle="Eksekusi job persisten di SQLite (pengiriman email, inbound webhook, sinkronisasi) dengan retry backoff dan dead-letter recovery."
      actions={
        <button
          type="button"
          onClick={() => void handleTick()}
          className="px-3.5 py-2 text-xs font-medium bg-sky-600 hover:bg-sky-700 text-white rounded-lg inline-flex items-center gap-1.5"
        >
          <Play className="w-3.5 h-3.5" />
          <span>Proses Antrean Sekarang</span>
        </button>
      }
    >
      {error ? (
        <div className="p-3.5 rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 text-sm text-red-700 dark:text-red-300">
          {error}
        </div>
      ) : null}
      {notice ? (
        <div className="p-3.5 rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/30 text-sm text-emerald-700 dark:text-emerald-300">
          {notice}
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setStatusFilter('')}
          className={`px-3 py-1.5 text-xs font-medium rounded-lg border ${
            statusFilter === '' ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 border-transparent' : 'border-slate-200 dark:border-slate-700'
          }`}
        >
          Semua Status
        </button>
        {counts.map((c) => (
          <button
            key={c.status}
            type="button"
            onClick={() => setStatusFilter(c.status)}
            className={`px-3 py-1.5 text-xs font-medium rounded-lg border ${
              statusFilter === c.status
                ? 'bg-sky-600 text-white border-transparent'
                : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
            }`}
          >
            {c.status}: {c.c}
          </button>
        ))}
      </div>

      {loading ? (
        <LoadingSkeleton rows={4} />
      ) : jobs.length === 0 ? (
        <EmptyState title="Antrean Kosong" description="Tidak ada background job pada filter status yang dipilih." />
      ) : (
        <div className="bg-white dark:bg-[#111318] border border-slate-200 dark:border-slate-800 rounded-xl overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300">
              <tr>
                <th className="py-2.5 px-3 font-medium">Jenis Job</th>
                <th className="py-2.5 px-3 font-medium">Percobaan</th>
                <th className="py-2.5 px-3 font-medium">Status</th>
                <th className="py-2.5 px-3 font-medium">Error Terakhir</th>
                <th className="py-2.5 px-3 text-right font-medium">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {jobs.map((j) => (
                <tr key={j.id}>
                  <td className="py-2.5 px-3">
                    <div className="font-mono font-medium text-slate-900 dark:text-slate-100">{j.job_type}</div>
                    <div className="text-[11px] text-slate-500">{j.id}</div>
                  </td>
                  <td className="py-2.5 px-3 tabular-nums">
                    {j.attempts} / {j.max_attempts}
                  </td>
                  <td className="py-2.5 px-3">
                    <DotStatus state={approvalStateKind(j.status)} label={j.status} />
                  </td>
                  <td className="py-2.5 px-3 text-red-600 dark:text-red-400 max-w-xs truncate">{j.last_error || '—'}</td>
                  <td className="py-2.5 px-3 text-right space-x-2 whitespace-nowrap">
                    {['dead_lettered', 'retry_waiting', 'failed'].includes(j.status) ? (
                      <button
                        type="button"
                        onClick={() => void handleJobAction(j.id, 'retry')}
                        className="px-2.5 py-1 bg-sky-600 text-white rounded"
                      >
                        Retry
                      </button>
                    ) : null}
                    {['pending', 'retry_waiting'].includes(j.status) ? (
                      <button
                        type="button"
                        onClick={() => void handleJobAction(j.id, 'cancel')}
                        className="px-2.5 py-1 border border-slate-200 dark:border-slate-700 rounded inline-flex items-center gap-1"
                      >
                        <Trash2 className="w-3 h-3" />
                        <span>Batal</span>
                      </button>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </AdminApiShell>
  );
}
