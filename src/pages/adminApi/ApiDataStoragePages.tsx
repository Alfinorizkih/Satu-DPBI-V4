import React, { useCallback, useEffect, useState } from 'react';
import {
  Copy,
  Database,
  FilePlus2,
  FolderPlus,
  HardDrive,
  Link2,
  Plus,
  RefreshCw,
  RotateCcw,
  Trash2,
  Upload,
} from 'lucide-react';
import { apiDelete, apiGet, apiPost, apiPostFormData } from '../../lib/api';
import { useAuth } from '../../context/AuthContext';
import { formatTanggalIndonesia } from '../../lib/rbac';
import { EmptyState, LoadingSkeleton, Modal } from '../../components/ui';
import { AdminApiShell, DotStatus, formatBytes } from './AdminApiShell';

interface SpaceSummary {
  tenantId: string;
  tenantSlug: string;
  tenantName: string;
  space: {
    id: string;
    space_slug: string;
    schema_version: number;
    quota_rows: number;
    status: string;
  };
  tableCount: number;
  rowCount: number;
}

export function ApiDatabaseListPage() {
  const { navigate } = useAuth();
  const [spaces, setSpaces] = useState<SpaceSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await apiGet<{ spaces: SpaceSummary[] }>('/api/admin/api/database');
      setSpaces(res.spaces || []);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Gagal memuat daftar space database aplikasi.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <AdminApiShell
      activeSection="database"
      title="Database as a Service (DBaaS) Terisolasi"
      subtitle="Setiap aplikasi independen memiliki ruang tabel terisolasi secara logis lengkap dengan validasi skema kolom, relasi, dan batas kuota baris."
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
        <div className="p-4 rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 text-sm text-red-700 dark:text-red-300">
          {error}
        </div>
      ) : null}

      {loading ? (
        <LoadingSkeleton rows={4} />
      ) : spaces.length === 0 ? (
        <EmptyState
          title="Belum Ada Aplikasi Terdaftar"
          description="Daftarkan aplikasi terlebih dahulu melalui menu Aplikasi Terdaftar untuk memprovision space DBaaS."
          actionLabel="Kelola Aplikasi"
          onAction={() => navigate('/admin/api/applications')}
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {spaces.map((sp) => {
            const pct = sp.space.quota_rows > 0 ? Math.min(100, Math.round((sp.rowCount / sp.space.quota_rows) * 100)) : 0;
            return (
              <div
                key={sp.tenantId}
                className="bg-white dark:bg-[#111318] border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h2 className="text-base font-semibold text-slate-900 dark:text-slate-50 truncate">{sp.tenantName}</h2>
                    <p className="text-xs font-mono text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                      {sp.tenantSlug} · space/{sp.space.space_slug}
                    </p>
                  </div>
                  <DotStatus state={sp.space.status === 'aktif' ? 'ok' : 'muted'} label={sp.space.status} />
                </div>

                <div className="grid grid-cols-3 gap-3 text-xs border-y border-slate-100 dark:border-slate-800/80 py-3">
                  <div>
                    <span className="text-slate-500 dark:text-slate-400 block">Tabel</span>
                    <span className="text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100">{sp.tableCount}</span>
                  </div>
                  <div>
                    <span className="text-slate-500 dark:text-slate-400 block">Baris Aktif</span>
                    <span className="text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100">{sp.rowCount}</span>
                  </div>
                  <div>
                    <span className="text-slate-500 dark:text-slate-400 block">Versi Skema</span>
                    <span className="text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                      v{sp.space.schema_version}
                    </span>
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-400 mb-1.5">
                    <span>Utilisasi Kuota Baris</span>
                    <span className="tabular-nums font-medium">
                      {sp.rowCount.toLocaleString('id-ID')} / {Number(sp.space.quota_rows || 0).toLocaleString('id-ID')} ({pct}%)
                    </span>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                    <div className="h-full bg-sky-600 dark:bg-sky-500 rounded-full" style={{ width: `${pct}%` }} />
                  </div>
                </div>

                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => navigate(`/admin/api/database/${sp.tenantId}`)}
                    className="px-3.5 py-2 text-xs font-medium bg-sky-600 hover:bg-sky-700 text-white rounded-lg inline-flex items-center gap-1.5 transition-colors"
                  >
                    <Database className="w-3.5 h-3.5" />
                    <span>Buka Workspace Tabel</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </AdminApiShell>
  );
}

interface TableColumnDef {
  name: string;
  type: 'text' | 'number' | 'boolean' | 'date' | 'json';
  required: boolean;
}

interface DbaasTable {
  id: string;
  table_name: string;
  display_name: string;
  description: string;
  row_level_policy: string;
  rowCount: number;
  columns: TableColumnDef[];
  updated_at: string;
}

interface DbaasRow {
  id: string;
  externalRef: string | null;
  version: number;
  status: string;
  data: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export function ApiDatabaseWorkspacePage({ applicationId }: { applicationId: string }) {
  const { navigate } = useAuth();
  const [data, setData] = useState<{
    application: { id: string; name: string; slug: string };
    space: { space_slug: string; quota_rows: number };
    tables: DbaasTable[];
  } | null>(null);
  const [selectedTable, setSelectedTable] = useState<string>('');
  const [rows, setRows] = useState<DbaasRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [rowsLoading, setRowsLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Create table modal
  const [createTableOpen, setCreateTableOpen] = useState(false);
  const [tableName, setTableName] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [description, setDescription] = useState('');
  const [columns, setColumns] = useState<TableColumnDef[]>([
    { name: 'judul', type: 'text', required: true },
    { name: 'skor', type: 'number', required: false },
  ]);

  // Insert row modal
  const [insertRowOpen, setInsertRowOpen] = useState(false);
  const [rowForm, setRowForm] = useState<Record<string, string>>({});
  const [rowExternalRef, setRowExternalRef] = useState('');

  const loadWorkspace = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await apiGet<{
        application: { id: string; name: string; slug: string };
        space: { space_slug: string; quota_rows: number };
        tables: DbaasTable[];
      }>(`/api/admin/api/database/${encodeURIComponent(applicationId)}`);
      setData(res);
      if (res.tables.length > 0 && !res.tables.some((t) => t.table_name === selectedTable)) {
        setSelectedTable(res.tables[0].table_name);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Gagal memuat workspace DBaaS.');
    } finally {
      setLoading(false);
    }
  }, [applicationId, selectedTable]);

  const loadRows = useCallback(
    async (tblName: string) => {
      if (!tblName || !data?.application?.id) return;
      setRowsLoading(true);
      try {
        const res = await apiGet<{ rows: DbaasRow[] }>(
          `/api/admin/api/database/${encodeURIComponent(data.application.id)}/tables/${encodeURIComponent(tblName)}/rows`
        );
        setRows(res.rows || []);
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Gagal memuat baris tabel.');
      } finally {
        setRowsLoading(false);
      }
    },
    [data?.application?.id]
  );

  useEffect(() => {
    void loadWorkspace();
  }, [loadWorkspace]);

  useEffect(() => {
    if (selectedTable && data?.application?.id) {
      void loadRows(selectedTable);
    } else {
      setRows([]);
    }
  }, [selectedTable, data?.application?.id, loadRows]);

  const activeTable = data?.tables.find((t) => t.table_name === selectedTable) || null;

  const handleCreateTable = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!data?.application?.id) return;
    setError('');
    try {
      await apiPost(`/api/admin/api/database/${encodeURIComponent(data.application.id)}/tables`, {
        tableName: tableName.trim().toLowerCase(),
        displayName: displayName.trim() || tableName.trim(),
        description: description.trim(),
        columns,
      });
      setNotice(`Tabel '${tableName.trim().toLowerCase()}' berhasil dibuat.`);
      setSelectedTable(tableName.trim().toLowerCase());
      setCreateTableOpen(false);
      setTableName('');
      setDisplayName('');
      setDescription('');
      await loadWorkspace();
    } catch (e2) {
      setError(e2 instanceof Error ? e2.message : 'Gagal membuat tabel.');
    }
  };

  const handleInsertRow = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!data?.application?.id || !activeTable) return;
    setError('');
    const payload: Record<string, unknown> = {};
    for (const col of activeTable.columns) {
      const raw = rowForm[col.name];
      if (raw === undefined || raw === '') continue;
      if (col.type === 'number') payload[col.name] = Number(raw);
      else if (col.type === 'boolean') payload[col.name] = raw === 'true' || raw === '1';
      else if (col.type === 'json') {
        try {
          payload[col.name] = JSON.parse(raw);
        } catch {
          setError(`Kolom JSON '${col.name}' bukan format JSON valid.`);
          return;
        }
      } else {
        payload[col.name] = raw;
      }
    }
    try {
      await apiPost(
        `/api/admin/api/database/${encodeURIComponent(data.application.id)}/tables/${encodeURIComponent(activeTable.table_name)}/rows`,
        {
          externalRef: rowExternalRef.trim() || undefined,
          data: payload,
        }
      );
      setInsertRowOpen(false);
      setRowForm({});
      setRowExternalRef('');
      setNotice('Baris data berhasil disimpan dengan validasi skema.');
      await loadRows(activeTable.table_name);
      await loadWorkspace();
    } catch (e2) {
      setError(e2 instanceof Error ? e2.message : 'Gagal menyisipkan baris data.');
    }
  };

  const handleDeleteRow = async (rowId: string) => {
    if (!data?.application?.id || !activeTable) return;
    try {
      await apiDelete(
        `/api/admin/api/database/${encodeURIComponent(data.application.id)}/tables/${encodeURIComponent(activeTable.table_name)}/rows/${encodeURIComponent(rowId)}`
      );
      setNotice(`Baris ${rowId} dihapus (soft-delete).`);
      await loadRows(activeTable.table_name);
      await loadWorkspace();
    } catch (e2) {
      setError(e2 instanceof Error ? e2.message : 'Gagal menghapus baris.');
    }
  };

  return (
    <AdminApiShell
      activeSection="database_app"
      title={data ? `DBaaS · ${data.application.name}` : 'Workspace DBaaS Aplikasi'}
      subtitle={data ? `Space terisolasi '${data.space.space_slug}' (${data.application.slug})` : 'Kelola skema tabel dan baris data tenant.'}
      actions={
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => navigate('/admin/api/database')}
            className="px-3 py-2 text-xs font-medium border border-slate-200 dark:border-slate-700 rounded-lg text-slate-700 dark:text-slate-200"
          >
            Semua Space
          </button>
          <button
            type="button"
            onClick={() => setCreateTableOpen(true)}
            className="px-3 py-2 text-xs font-medium bg-sky-600 hover:bg-sky-700 text-white rounded-lg inline-flex items-center gap-1.5"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Buat Tabel Baru</span>
          </button>
        </div>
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

      {loading ? (
        <LoadingSkeleton rows={4} />
      ) : !data ? null : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Table List */}
          <div className="lg:col-span-4 bg-white dark:bg-[#111318] border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-2">
            <h2 className="text-xs font-semibold text-slate-500 dark:text-slate-400 px-1">
              Daftar Tabel ({data.tables.length})
            </h2>
            {data.tables.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400 p-2">Belum ada tabel pada space ini.</p>
            ) : (
              data.tables.map((tbl) => (
                <button
                  key={tbl.id}
                  type="button"
                  onClick={() => setSelectedTable(tbl.table_name)}
                  className={`w-full text-left p-3 rounded-lg border transition-colors ${
                    selectedTable === tbl.table_name
                      ? 'border-sky-500 bg-sky-50 dark:bg-sky-950/40'
                      : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold font-mono text-slate-900 dark:text-slate-100 truncate">
                      {tbl.table_name}
                    </span>
                    <span className="text-xs tabular-nums text-slate-500 dark:text-slate-400">{tbl.rowCount} baris</span>
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5 truncate">{tbl.display_name}</p>
                </button>
              ))
            )}
          </div>

          {/* Active Table Explorer */}
          <div className="lg:col-span-8 bg-white dark:bg-[#111318] border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
            {!activeTable ? (
              <EmptyState title="Pilih Tabel" description="Pilih tabel dari daftar kiri atau buat tabel skema baru untuk mulai menyimpan data." />
            ) : (
              <>
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-4">
                  <div>
                    <h3 className="text-base font-semibold text-slate-900 dark:text-slate-50 font-mono">
                      {activeTable.table_name}
                    </h3>
                    <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                      {activeTable.description || activeTable.display_name} · Kebijakan: {activeTable.row_level_policy}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setRowForm({});
                      setInsertRowOpen(true);
                    }}
                    className="px-3.5 py-2 text-xs font-medium bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg inline-flex items-center gap-1.5 shrink-0"
                  >
                    <FilePlus2 className="w-3.5 h-3.5" />
                    <span>Tambah Baris</span>
                  </button>
                </div>

                <div className="text-xs text-slate-600 dark:text-slate-400 flex flex-wrap gap-x-4 gap-y-1">
                  <span className="font-medium text-slate-700 dark:text-slate-300">Skema Kolom:</span>
                  {activeTable.columns.map((c) => (
                    <span key={c.name} className="font-mono">
                      {c.name}: {c.type}
                      {c.required ? '*' : ''}
                    </span>
                  ))}
                </div>

                {rowsLoading ? (
                  <LoadingSkeleton rows={3} />
                ) : rows.length === 0 ? (
                  <p className="text-sm text-slate-500 dark:text-slate-400 py-6 text-center">Belum ada baris data pada tabel ini.</p>
                ) : (
                  <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-lg">
                    <table className="w-full text-xs text-left">
                      <thead className="bg-slate-50 dark:bg-slate-900/60 text-slate-600 dark:text-slate-300 border-b border-slate-200 dark:border-slate-800">
                        <tr>
                          <th className="py-2.5 px-3 font-medium">ID / Ref</th>
                          {activeTable.columns.map((c) => (
                            <th key={c.name} className="py-2.5 px-3 font-medium font-mono">
                              {c.name}
                            </th>
                          ))}
                          <th className="py-2.5 px-3 font-medium">Diperbarui</th>
                          <th className="py-2.5 px-3 text-right font-medium">Aksi</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                        {rows.map((r) => (
                          <tr key={r.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                            <td className="py-2.5 px-3 font-mono text-slate-700 dark:text-slate-300">
                              <div>{r.id}</div>
                              {r.externalRef ? <div className="text-[11px] text-slate-500">{r.externalRef}</div> : null}
                            </td>
                            {activeTable.columns.map((c) => (
                              <td key={c.name} className="py-2.5 px-3 text-slate-800 dark:text-slate-200 max-w-xs truncate">
                                {typeof r.data[c.name] === 'object' && r.data[c.name] !== null
                                  ? JSON.stringify(r.data[c.name])
                                  : String(r.data[c.name] ?? '—')}
                              </td>
                            ))}
                            <td className="py-2.5 px-3 text-slate-500 dark:text-slate-400 whitespace-nowrap">
                              {formatTanggalIndonesia(r.updatedAt)}
                            </td>
                            <td className="py-2.5 px-3 text-right">
                              <button
                                type="button"
                                onClick={() => void handleDeleteRow(r.id)}
                                className="text-red-600 dark:text-red-400 hover:underline font-medium"
                              >
                                Hapus
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}

      <Modal open={createTableOpen} onClose={() => setCreateTableOpen(false)} title="Buat Tabel DBaaS Baru">
        <form onSubmit={handleCreateTable} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Nama Tabel (snake_case)</label>
              <input
                type="text"
                required
                value={tableName}
                onChange={(e) => setTableName(e.target.value)}
                placeholder="mis. pendaftar_lomba"
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Nama Tampilan</label>
              <input
                type="text"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="Pendaftar Lomba Daerah"
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Deskripsi</label>
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
            />
          </div>
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-slate-700 dark:text-slate-300">Definisi Kolom</span>
              <button
                type="button"
                onClick={() => setColumns((prev) => [...prev, { name: `kolom_${prev.length + 1}`, type: 'text', required: false }])}
                className="text-xs font-medium text-sky-600 dark:text-sky-400 hover:underline"
              >
                + Tambah Kolom
              </button>
            </div>
            {columns.map((col, idx) => (
              <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                <input
                  type="text"
                  value={col.name}
                  onChange={(e) => {
                    const next = [...columns];
                    next[idx] = { ...col, name: e.target.value };
                    setColumns(next);
                  }}
                  placeholder="nama_kolom"
                  className="col-span-5 px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                />
                <select
                  value={col.type}
                  onChange={(e) => {
                    const next = [...columns];
                    next[idx] = { ...col, type: e.target.value as TableColumnDef['type'] };
                    setColumns(next);
                  }}
                  className="col-span-4 px-2 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                >
                  <option value="text">text</option>
                  <option value="number">number</option>
                  <option value="boolean">boolean</option>
                  <option value="date">date</option>
                  <option value="json">json</option>
                </select>
                <label className="col-span-2 flex items-center gap-1 text-xs text-slate-600 dark:text-slate-400">
                  <input
                    type="checkbox"
                    checked={col.required}
                    onChange={(e) => {
                      const next = [...columns];
                      next[idx] = { ...col, required: e.target.checked };
                      setColumns(next);
                    }}
                  />
                  Wajib
                </label>
                {columns.length > 1 ? (
                  <button
                    type="button"
                    onClick={() => setColumns((prev) => prev.filter((_, i) => i !== idx))}
                    className="col-span-1 text-red-500 text-xs"
                    aria-label="Hapus kolom"
                  >
                    ×
                  </button>
                ) : null}
              </div>
            ))}
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setCreateTableOpen(false)} className="px-4 py-2 text-xs border border-slate-200 dark:border-slate-700 rounded-lg">
              Batal
            </button>
            <button type="submit" className="px-4 py-2 text-xs font-medium bg-sky-600 text-white rounded-lg">
              Simpan Tabel
            </button>
          </div>
        </form>
      </Modal>

      <Modal open={insertRowOpen} onClose={() => setInsertRowOpen(false)} title={`Tambah Baris · ${activeTable?.table_name || ''}`}>
        <form onSubmit={handleInsertRow} className="space-y-3">
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">External Reference (Opsional)</label>
            <input
              type="text"
              value={rowExternalRef}
              onChange={(e) => setRowExternalRef(e.target.value)}
              placeholder="ext-id-001"
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
            />
          </div>
          {activeTable?.columns.map((c) => (
            <div key={c.name}>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1 font-mono">
                {c.name} ({c.type}) {c.required ? '*' : ''}
              </label>
              <input
                type="text"
                required={c.required}
                value={rowForm[c.name] || ''}
                onChange={(e) => setRowForm((prev) => ({ ...prev, [c.name]: e.target.value }))}
                placeholder={c.type === 'json' ? '{"kunci":"nilai"}' : ''}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
            </div>
          ))}
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setInsertRowOpen(false)} className="px-4 py-2 text-xs border border-slate-200 dark:border-slate-700 rounded-lg">
              Batal
            </button>
            <button type="submit" className="px-4 py-2 text-xs font-medium bg-emerald-600 text-white rounded-lg">
              Simpan Baris
            </button>
          </div>
        </form>
      </Modal>
    </AdminApiShell>
  );
}

interface StorageSummaryRow {
  tenantId: string;
  tenantSlug: string;
  tenantName: string;
  quotaStorageMb: number;
  bucketCount: number;
  objectCount: number;
  usedBytes: number;
  trashCount: number;
  trashBytes: number;
}

interface StorageAdapterInfo {
  id: string;
  label: string;
  active: boolean;
  configured: boolean;
  note: string;
}

export function ApiStorageListPage() {
  const { navigate } = useAuth();
  const [adapters, setAdapters] = useState<StorageAdapterInfo[]>([]);
  const [summary, setSummary] = useState<StorageSummaryRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await apiGet<{ adapters: StorageAdapterInfo[]; summary: StorageSummaryRow[] }>('/api/admin/api/storage');
      setAdapters(res.adapters || []);
      setSummary(res.summary || []);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Gagal memuat ringkasan Object Storage.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <AdminApiShell
      activeSection="storage"
      title="Storage as a Service (File & Media Terisolasi)"
      subtitle="Penyimpanan berkas lintas aplikasi dengan isolasi bucket, signed URL bertanda tangan waktu/kuota akses, dan pencegahan hapus berkas yang masih direferensikan."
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
        <div className="p-4 rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 text-sm text-red-700 dark:text-red-300">
          {error}
        </div>
      ) : null}

      {adapters.length > 0 ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {adapters.map((ad) => (
            <div key={ad.id} className="bg-white dark:bg-[#111318] border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">{ad.label}</span>
                <DotStatus state={ad.active ? 'ok' : 'warn'} label={ad.active ? 'Aktif Digunakan' : 'Belum Dikonfigurasi'} />
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-400 mt-1.5">{ad.note}</p>
            </div>
          ))}
        </div>
      ) : null}

      {loading ? (
        <LoadingSkeleton rows={4} />
      ) : summary.length === 0 ? (
        <EmptyState title="Belum Ada Ruang Storage" description="Aplikasi yang terdaftar akan otomatis dapat mengelola bucket dan objek di sini." />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {summary.map((row) => {
            const quotaBytes = row.quotaStorageMb * 1024 * 1024;
            const pct = quotaBytes > 0 ? Math.min(100, Math.round((row.usedBytes / quotaBytes) * 100)) : 0;
            return (
              <div key={row.tenantId} className="bg-white dark:bg-[#111318] border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h2 className="text-base font-semibold text-slate-900 dark:text-slate-50 truncate">{row.tenantName}</h2>
                    <p className="text-xs font-mono text-slate-500 dark:text-slate-400 mt-0.5">{row.tenantSlug}</p>
                  </div>
                  <span className="text-xs font-medium text-slate-700 dark:text-slate-300 tabular-nums">
                    {row.bucketCount} bucket · {row.objectCount} objek
                  </span>
                </div>

                <div>
                  <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-400 mb-1.5">
                    <span>Terpakai vs Kuota</span>
                    <span className="tabular-nums font-medium">
                      {formatBytes(row.usedBytes)} / {row.quotaStorageMb} MB ({pct}%)
                    </span>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                    <div className="h-full bg-indigo-600 dark:bg-indigo-500 rounded-full" style={{ width: `${pct}%` }} />
                  </div>
                </div>

                <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                  <span>
                    Sampah: {row.trashCount} objek ({formatBytes(row.trashBytes)})
                  </span>
                  <button
                    type="button"
                    onClick={() => navigate(`/admin/api/storage/${row.tenantId}`)}
                    className="px-3.5 py-2 text-xs font-medium bg-sky-600 hover:bg-sky-700 text-white rounded-lg inline-flex items-center gap-1.5"
                  >
                    <HardDrive className="w-3.5 h-3.5" />
                    <span>Kelola Bucket & Berkas</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </AdminApiShell>
  );
}

interface StorageBucketRow {
  id: string;
  bucket_slug: string;
  display_name: string;
  visibility: string;
  adapter_mode: string;
}

interface StorageObjectRow {
  id: string;
  bucket_slug: string;
  folder_path: string;
  object_key: string;
  file_name: string;
  mime_type: string;
  size_bytes: number;
  checksum_sha256: string;
  visibility: string;
  current_version: number;
  soft_deleted_at: string | null;
  updated_at: string;
  references: Array<{ source: string; detail: string }>;
}

export function ApiStorageWorkspacePage({ applicationId }: { applicationId: string }) {
  const { navigate } = useAuth();
  const [appInfo, setAppInfo] = useState<{ id: string; name: string; slug: string } | null>(null);
  const [buckets, setBuckets] = useState<StorageBucketRow[]>([]);
  const [objects, setObjects] = useState<StorageObjectRow[]>([]);
  const [duplicates, setDuplicates] = useState<Array<{ checksum_sha256: string; cnt: number; total_bytes: number }>>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [lastSignedUrl, setLastSignedUrl] = useState('');

  // Create bucket modal
  const [bucketModal, setBucketModal] = useState(false);
  const [bucketName, setBucketName] = useState('');
  const [bucketVisibility, setBucketVisibility] = useState<'private' | 'public'>('private');

  // Upload state
  const [uploadBucket, setUploadBucket] = useState('');
  const [uploadFolder, setUploadFolder] = useState('/');
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await apiGet<{
        application: { id: string; name: string; slug: string };
        buckets: StorageBucketRow[];
        objects: StorageObjectRow[];
        analysis: { duplicates: Array<{ checksum_sha256: string; cnt: number; total_bytes: number }> };
      }>(`/api/admin/api/storage/${encodeURIComponent(applicationId)}`);
      setAppInfo(res.application);
      setBuckets(res.buckets || []);
      setObjects(res.objects || []);
      setDuplicates(res.analysis?.duplicates || []);
      if (res.buckets.length > 0 && !uploadBucket) {
        setUploadBucket(res.buckets[0].bucket_slug);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Gagal memuat workspace storage aplikasi.');
    } finally {
      setLoading(false);
    }
  }, [applicationId, uploadBucket]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleCreateBucket = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!appInfo) return;
    setError('');
    try {
      const res = await apiPost<{ bucketSlug: string }>(`/api/admin/api/storage/${encodeURIComponent(appInfo.id)}/buckets`, {
        displayName: bucketName.trim(),
        bucketSlug: bucketName.trim().toLowerCase(),
        visibility: bucketVisibility,
      });
      setBucketModal(false);
      setBucketName('');
      setUploadBucket(res.bucketSlug);
      setNotice(`Bucket '${res.bucketSlug}' (${bucketVisibility}) berhasil dibuat.`);
      await load();
    } catch (e2) {
      setError(e2 instanceof Error ? e2.message : 'Gagal membuat bucket.');
    }
  };

  const handleUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!appInfo || !uploadBucket || !uploadFile) return;
    setUploading(true);
    setError('');
    try {
      const fd = new FormData();
      fd.append('file', uploadFile);
      fd.append('folder', uploadFolder.trim() || '/');
      await apiPostFormData(
        `/api/admin/api/storage/${encodeURIComponent(appInfo.id)}/buckets/${encodeURIComponent(uploadBucket)}/upload`,
        fd
      );
      setNotice(`Berkas '${uploadFile.name}' berhasil diunggah ke bucket '${uploadBucket}'.`);
      setUploadFile(null);
      await load();
    } catch (e2) {
      setError(e2 instanceof Error ? e2.message : 'Gagal mengunggah berkas.');
    } finally {
      setUploading(false);
    }
  };

  const runObjectAction = async (objectId: string, action: 'signed_url' | 'soft_delete' | 'restore' | 'permanent_delete') => {
    if (!appInfo) return;
    setError('');
    setNotice('');
    try {
      const res = await apiPost<{ signedUrl?: string; expiresAt?: string }>(
        `/api/admin/api/storage/${encodeURIComponent(appInfo.id)}/objects/${encodeURIComponent(objectId)}/actions`,
        action === 'signed_url' ? { action, expiresInMinutes: 30, maxUses: 5 } : { action }
      );
      if (action === 'signed_url' && res.signedUrl) {
        setLastSignedUrl(res.signedUrl);
        setNotice(`Signed URL dibuat (maks 5 kali unduh, kedaluwarsa ${formatTanggalIndonesia(res.expiresAt || '')}).`);
      } else {
        setNotice(`Aksi '${action}' berhasil dijalankan.`);
        await load();
      }
    } catch (e2) {
      setError(e2 instanceof Error ? e2.message : `Gagal menjalankan aksi '${action}'.`);
    }
  };

  return (
    <AdminApiShell
      activeSection="storage_app"
      title={appInfo ? `Storage · ${appInfo.name}` : 'Workspace Storage Aplikasi'}
      subtitle="Kelola bucket privat/publik, signed URL terbatas, tempat sampah retensi, dan inspeksi referensi lintas modul."
      actions={
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => navigate('/admin/api/storage')}
            className="px-3 py-2 text-xs font-medium border border-slate-200 dark:border-slate-700 rounded-lg text-slate-700 dark:text-slate-200"
          >
            Semua Storage
          </button>
          <button
            type="button"
            onClick={() => setBucketModal(true)}
            className="px-3 py-2 text-xs font-medium bg-sky-600 hover:bg-sky-700 text-white rounded-lg inline-flex items-center gap-1.5"
          >
            <FolderPlus className="w-3.5 h-3.5" />
            <span>Buat Bucket</span>
          </button>
        </div>
      }
    >
      {error ? (
        <div className="p-3.5 rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 text-sm text-red-700 dark:text-red-300">
          {error}
        </div>
      ) : null}
      {notice ? (
        <div className="p-3.5 rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/30 text-sm text-emerald-700 dark:text-emerald-300 space-y-2">
          <p>{notice}</p>
          {lastSignedUrl ? (
            <div className="flex items-center gap-2 bg-white dark:bg-slate-900 p-2 rounded-lg border border-emerald-200 dark:border-emerald-800">
              <code className="text-xs font-mono truncate flex-1">{lastSignedUrl}</code>
              <button
                type="button"
                onClick={() => void navigator.clipboard?.writeText(window.location.origin + lastSignedUrl)}
                className="px-2.5 py-1 text-xs font-medium bg-emerald-600 text-white rounded inline-flex items-center gap-1 shrink-0"
              >
                <Copy className="w-3 h-3" />
                <span>Salin</span>
              </button>
            </div>
          ) : null}
        </div>
      ) : null}

      {loading ? (
        <LoadingSkeleton rows={4} />
      ) : (
        <>
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            {/* Buckets & Upload Form */}
            <div className="lg:col-span-5 space-y-4">
              <div className="bg-white dark:bg-[#111318] border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Bucket Terdaftar ({buckets.length})</h2>
                {buckets.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400">Belum ada bucket. Klik "Buat Bucket" untuk memulai.</p>
                ) : (
                  <div className="space-y-2">
                    {buckets.map((b) => (
                      <div key={b.id} className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 flex items-center justify-between">
                        <div>
                          <div className="text-xs font-semibold font-mono text-slate-900 dark:text-slate-100">{b.bucket_slug}</div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            {b.display_name} · {b.adapter_mode}
                          </div>
                        </div>
                        <DotStatus state={b.visibility === 'public' ? 'warn' : 'ok'} label={b.visibility} />
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <form onSubmit={handleUpload} className="bg-white dark:bg-[#111318] border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Unggah Berkas ke Bucket</h2>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Bucket Tujuan</label>
                  <select
                    value={uploadBucket}
                    onChange={(e) => setUploadBucket(e.target.value)}
                    disabled={buckets.length === 0}
                    className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                  >
                    {buckets.map((b) => (
                      <option key={b.id} value={b.bucket_slug}>
                        {b.bucket_slug} ({b.visibility})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Subfolder Virtual</label>
                  <input
                    type="text"
                    value={uploadFolder}
                    onChange={(e) => setUploadFolder(e.target.value)}
                    placeholder="/dokumen/2026"
                    className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Pilih Berkas (PDF/Gambar/Office)</label>
                  <input
                    type="file"
                    onChange={(e) => setUploadFile(e.target.files?.[0] || null)}
                    className="w-full text-xs text-slate-600 dark:text-slate-300"
                  />
                </div>
                <button
                  type="submit"
                  disabled={!uploadBucket || !uploadFile || uploading}
                  className="w-full px-3.5 py-2 text-xs font-medium bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white rounded-lg inline-flex items-center justify-center gap-1.5"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>{uploading ? 'Mengunggah...' : 'Unggah Berkas'}</span>
                </button>
              </form>

              {duplicates.length > 0 ? (
                <div className="bg-white dark:bg-[#111318] border border-amber-200 dark:border-amber-900/60 rounded-xl p-4 space-y-2">
                  <h3 className="text-xs font-semibold text-amber-800 dark:text-amber-300">
                    Deteksi Duplikat SHA-256 ({duplicates.length} hash)
                  </h3>
                  {duplicates.map((d) => (
                    <div key={d.checksum_sha256} className="text-xs text-slate-600 dark:text-slate-400 flex justify-between font-mono">
                      <span className="truncate max-w-[180px]">{d.checksum_sha256}</span>
                      <span>
                        {d.cnt} file · {formatBytes(d.total_bytes)}
                      </span>
                    </div>
                  ))}
                </div>
              ) : null}
            </div>

            {/* Objects Table */}
            <div className="lg:col-span-7 bg-white dark:bg-[#111318] border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Objek Tersimpan ({objects.length})</h2>
              {objects.length === 0 ? (
                <EmptyState title="Belum Ada Berkas" description="Unggah berkas ke bucket untuk mengelola versi dan signed URL." />
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
                  {objects.map((obj) => (
                    <div key={obj.id} className="py-3 flex flex-col gap-2">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                            {obj.file_name}
                            <span className="ml-2 text-xs text-slate-500 font-mono">v{obj.current_version}</span>
                          </div>
                          <div className="text-xs text-slate-500 dark:text-slate-400 font-mono truncate">
                            {obj.bucket_slug}/{obj.object_key} · {formatBytes(obj.size_bytes)} · {obj.visibility}
                          </div>
                          {obj.references.length > 0 ? (
                            <div className="text-[11px] text-amber-700 dark:text-amber-300 mt-1">
                              Direferensikan: {obj.references.map((r) => r.detail).join(', ')}
                            </div>
                          ) : null}
                        </div>
                        <DotStatus state={obj.soft_deleted_at ? 'bad' : 'ok'} label={obj.soft_deleted_at ? 'Di Sampah' : 'Aktif'} />
                      </div>
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        {!obj.soft_deleted_at ? (
                          <>
                            <button
                              type="button"
                              onClick={() => void runObjectAction(obj.id, 'signed_url')}
                              className="px-2.5 py-1 border border-slate-200 dark:border-slate-700 rounded hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1"
                            >
                              <Link2 className="w-3 h-3" />
                              <span>Buat Signed URL</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => void runObjectAction(obj.id, 'soft_delete')}
                              className="px-2.5 py-1 border border-slate-200 dark:border-slate-700 text-amber-700 dark:text-amber-300 rounded hover:bg-amber-50 dark:hover:bg-amber-950/30 inline-flex items-center gap-1"
                            >
                              <Trash2 className="w-3 h-3" />
                              <span>Pindah ke Sampah</span>
                            </button>
                          </>
                        ) : (
                          <>
                            <button
                              type="button"
                              onClick={() => void runObjectAction(obj.id, 'restore')}
                              className="px-2.5 py-1 border border-slate-200 dark:border-slate-700 text-emerald-700 dark:text-emerald-300 rounded inline-flex items-center gap-1"
                            >
                              <RotateCcw className="w-3 h-3" />
                              <span>Pulihkan</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => void runObjectAction(obj.id, 'permanent_delete')}
                              className="px-2.5 py-1 bg-red-600 text-white rounded inline-flex items-center gap-1"
                            >
                              <Trash2 className="w-3 h-3" />
                              <span>Hapus Permanen</span>
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </>
      )}

      <Modal open={bucketModal} onClose={() => setBucketModal(false)} title="Buat Bucket Storage Baru">
        <form onSubmit={handleCreateBucket} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Nama Bucket</label>
            <input
              type="text"
              required
              value={bucketName}
              onChange={(e) => setBucketName(e.target.value)}
              placeholder="berkas-peserta"
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Visibilitas Akses</label>
            <select
              value={bucketVisibility}
              onChange={(e) => setBucketVisibility(e.target.value as 'private' | 'public')}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
            >
              <option value="private">Private (Wajib API Key / Signed URL)</option>
              <option value="public">Public (Aset CDN/Publik Terbatas)</option>
            </select>
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setBucketModal(false)} className="px-4 py-2 text-xs border border-slate-200 dark:border-slate-700 rounded-lg">
              Batal
            </button>
            <button type="submit" className="px-4 py-2 text-xs font-medium bg-sky-600 text-white rounded-lg">
              Simpan Bucket
            </button>
          </div>
        </form>
      </Modal>
    </AdminApiShell>
  );
}
