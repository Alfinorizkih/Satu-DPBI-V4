import React, { useEffect, useState } from 'react';
import { Award, Building2, Eye, GitBranch, Info, Plus, Printer, ShieldCheck, Table2, UserCog } from 'lucide-react';
import { apiGet, apiPatch, apiPost } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { ConfirmDialog } from '../components/ui';
import { GlassCard, LoadingSkeleton, StatusIndicator } from '../components/ui/Primitives';
import { PageShellHeader } from '../components/ui/PageScaffold';
import type { BatchRecord, BatchStatus, ModuleCode, OrgPositionHistoryRecord, PermissionAction } from '../lib/types';
import { formatTanggalIndonesia, isRecordRelevantToBidang, OFFICIAL_BIDANGS } from '../lib/rbac';

export function OrganizationPage() {
  const { user, can, notify } = useAuth();
  const [positions, setPositions] = useState<Record<string, unknown>[]>([]);
  const [delegations, setDelegations] = useState<Record<string, unknown>[]>([]);
  const [positionHistory, setPositionHistory] = useState<Record<string, unknown>[]>([]);
  const [users, setUsers] = useState<{ id: string; fullName: string; roleLabel: string }[]>([]);
  const [loading, setLoading] = useState(true);
  const [viewMode, setViewMode] = useState<'chart' | 'table'>('chart');
  const [vacantOnly, setVacantOnly] = useState(false);
  const [posOpen, setPosOpen] = useState(false);
  const [delOpen, setDelOpen] = useState(false);
  const [assignTarget, setAssignTarget] = useState<Record<string, unknown> | null>(null);
  const [assignForm, setAssignForm] = useState({ holderName: '', skNumber: '', isVacant: false, changeReason: 'Penetapan pejabat posisi organisasi' });
  const [confirmRevokeDel, setConfirmRevokeDel] = useState<{ id: string; name: string } | null>(null);

  const [posForm, setPosForm] = useState<{ title: string; bidang: string; level: string; holderName: string; skNumber: string }>({
    title: '',
    bidang: OFFICIAL_BIDANGS[0].id,
    level: 'Nasional',
    holderName: '',
    skNumber: '',
  });
  const [delForm, setDelForm] = useState({
    delegateUserId: '',
    module: 'wilayah' as ModuleCode,
    action: 'manage' as PermissionAction,
    startsAt: new Date().toISOString().slice(0, 10),
    endsAt: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10),
    reason: '',
  });

  const load = async () => {
    setLoading(true);
    try {
      const res = await apiGet<{
        positions: Record<string, unknown>[];
        delegations: Record<string, unknown>[];
        positionHistory?: Record<string, unknown>[];
      }>('/api/organization');
      setPositions(res.positions);
      setDelegations(res.delegations);
      setPositionHistory(res.positionHistory || []);
      if (can('pengaturan', 'manage')) {
        const uRes = await apiGet<{ users: { id: string; fullName: string; roleLabel: string }[] }>('/api/settings/users');
        setUsers(uRes.users);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, []);

  const handleCreatePos = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiPost('/api/organization/positions', posForm);
      notify('Jabatan organisasi berhasil ditambahkan.', 'success');
      setPosOpen(false);
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menambah jabatan.', 'error');
    }
  };

  const handleCreateDel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (delForm.startsAt >= delForm.endsAt) {
      notify('Tanggal berakhir delegasi harus lebih lambat dari tanggal mulai.', 'error');
      return;
    }
    try {
      await apiPost('/api/organization/delegations', {
        ...delForm,
        provinceCode: user?.role === 'koordinator_wilayah' ? user.provinceCode : undefined,
        startsAt: `${delForm.startsAt}T00:00:00Z`,
        endsAt: `${delForm.endsAt}T23:59:59Z`,
      });
      notify('Delegasi kewenangan aktif diterbitkan.', 'success');
      setDelOpen(false);
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menerbitkan delegasi.', 'error');
    }
  };

  const handleRevoke = async (id: string) => {
    try {
      await apiPost(`/api/organization/delegations/${id}/revoke`);
      notify('Delegasi berhasil dicabut.', 'info');
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mencabut delegasi.', 'error');
    }
  };

  const handleAssignPosition = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!assignTarget) return;
    try {
      await apiPatch(`/api/organization/positions/${String(assignTarget.id)}`, assignForm);
      notify(assignForm.isVacant ? 'Posisi jabatan dikosongkan.' : 'Pejabat posisi organisasi diperbarui.', 'success');
      setAssignTarget(null);
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memperbarui jabatan.', 'error');
    }
  };

  if (loading) return <LoadingSkeleton rows={5} />;

  const filteredPositions = vacantOnly
    ? positions.filter((p) => Boolean(p.is_vacant) || !String(p.holder_name || '').trim())
    : positions;
  const vacantCount = positions.filter((p) => Boolean(p.is_vacant) || !String(p.holder_name || '').trim()).length;

  const groupedByLevel = [
    { label: 'Dewan Pembina & Penanggung Jawab', items: filteredPositions.filter((p) => !p.parent_id || String(p.category) === 'Pembina' || String(p.category) === 'Pimpinan') },
    { label: 'Sekretariat & Bidang Nasional', items: filteredPositions.filter((p) => p.parent_id && String(p.category) !== 'Pembina' && String(p.category) !== 'Pimpinan') },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">Struktur Organisasi &amp; Delegasi</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Pemisahan tegas antara jabatan organisasi dengan hak akses sistem (RBAC + Delegasi Terbatas Waktu).
          </p>
        </div>
        <div className="flex flex-wrap gap-2 no-print">
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold"
          >
            <Printer className="w-3.5 h-3.5 text-[#0284C7]" /> Cetak A4
          </button>
          {can('organisasi', 'edit') && (
            <button type="button" onClick={() => setPosOpen(true)} className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#0284C7] text-white text-xs font-semibold">
              <Plus className="w-4 h-4" /> Tambah Jabatan
            </button>
          )}
          {can('organisasi', 'assign') && users.length > 0 && (
            <button type="button" onClick={() => setDelOpen(true)} className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold">
              <ShieldCheck className="w-4 h-4 text-[#0284C7]" /> Beri Delegasi
            </button>
          )}
        </div>
      </div>

      {assignTarget && (
        <GlassCard className="p-5 space-y-3 border-2 border-[#0284C7]/40 no-print">
          <div className="flex items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 pb-2.5">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              Kelola Pejabat — {String(assignTarget.title || '')}
            </h2>
            <button type="button" onClick={() => setAssignTarget(null)} className="text-xs font-semibold text-slate-500 hover:text-slate-900">
              Tutup
            </button>
          </div>
          <form onSubmit={handleAssignPosition} className="space-y-3 text-xs">
            <label className="flex items-center gap-2 font-semibold text-amber-700 dark:text-amber-300">
              <input
                type="checkbox"
                checked={assignForm.isVacant}
                onChange={(e) => setAssignForm((f) => ({ ...f, isVacant: e.target.checked }))}
              />
              Kosongkan posisi jabatan ini (tandai Lowong)
            </label>
            {!assignForm.isVacant && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold mb-1">Nama Pemegang Jabatan *</label>
                  <input
                    required={!assignForm.isVacant}
                    value={assignForm.holderName}
                    onChange={(e) => setAssignForm((f) => ({ ...f, holderName: e.target.value }))}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Nomor SK Penetapan</label>
                  <input
                    value={assignForm.skNumber}
                    onChange={(e) => setAssignForm((f) => ({ ...f, skNumber: e.target.value }))}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono"
                  />
                </div>
              </div>
            )}
            <div>
              <label className="block font-semibold mb-1">Alasan Perubahan / Catatan Riwayat</label>
              <input
                required
                value={assignForm.changeReason}
                onChange={(e) => setAssignForm((f) => ({ ...f, changeReason: e.target.value }))}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <button type="button" onClick={() => setAssignTarget(null)} className="px-4 py-2 rounded-xl border font-semibold">Batal</button>
              <button type="submit" className="px-4 py-2 rounded-xl bg-[#0284C7] text-white font-semibold">Simpan Perubahan Posisi</button>
            </div>
          </form>
        </GlassCard>
      )}

      {posOpen && (
        <GlassCard className="p-5 space-y-3 border-2 border-[#0284C7]/40 no-print">
          <div className="flex items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 pb-2.5">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">Tambah Jabatan Organisasi</h2>
            <button type="button" onClick={() => setPosOpen(false)} className="text-xs font-semibold text-slate-500 hover:text-slate-900">
              Tutup
            </button>
          </div>
          <form onSubmit={handleCreatePos} className="space-y-3 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold mb-1">Nama Jabatan *</label>
                <input required value={posForm.title} onChange={(e) => setPosForm({ ...posForm, title: e.target.value })} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm" />
              </div>
              <div>
                <label className="block font-semibold mb-1">Bidang Resmi *</label>
                <select
                  required
                  value={posForm.bidang}
                  onChange={(e) => setPosForm({ ...posForm, bidang: e.target.value })}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                >
                  {OFFICIAL_BIDANGS.map((b) => (
                    <option key={b.code} value={b.id}>
                      {b.number}. {b.id}
                    </option>
                  ))}
                  <option value="Pimpinan & Tata Kelola Nasional">Pimpinan &amp; Tata Kelola Nasional</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">Pemegang Jabatan</label>
                <input value={posForm.holderName} onChange={(e) => setPosForm({ ...posForm, holderName: e.target.value })} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm" />
              </div>
              <div>
                <label className="block font-semibold mb-1">Nomor SK Penetapan</label>
                <input value={posForm.skNumber} onChange={(e) => setPosForm({ ...posForm, skNumber: e.target.value })} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono" />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setPosOpen(false)} className="px-4 py-2 rounded-xl border font-semibold">Batal</button>
              <button type="submit" className="px-4 py-2 rounded-xl bg-[#0284C7] text-white font-semibold">Simpan Jabatan</button>
            </div>
          </form>
        </GlassCard>
      )}

      {delOpen && (
        <GlassCard className="p-5 space-y-3 border-2 border-[#0284C7]/40 no-print">
          <div className="flex items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 pb-2.5">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">Terbitkan Delegasi Kewenangan Terbatas</h2>
            <button type="button" onClick={() => setDelOpen(false)} className="text-xs font-semibold text-slate-500 hover:text-slate-900">
              Tutup
            </button>
          </div>
          <form onSubmit={handleCreateDel} className="space-y-3 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block font-semibold mb-1">Penerima Delegasi</label>
                <select required value={delForm.delegateUserId} onChange={(e) => setDelForm({ ...delForm, delegateUserId: e.target.value })} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm">
                  <option value="">Pilih pengguna...</option>
                  {users.map((u) => <option key={u.id} value={u.id}>{u.fullName} ({u.roleLabel})</option>)}
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">Modul</label>
                <select value={delForm.module} onChange={(e) => setDelForm({ ...delForm, module: e.target.value as ModuleCode })} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm">
                  <option value="wilayah">wilayah</option>
                  <option value="proposal">proposal</option>
                  <option value="personalia">personalia</option>
                  <option value="dokumen">dokumen</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">Aksi</label>
                <select value={delForm.action} onChange={(e) => setDelForm({ ...delForm, action: e.target.value as PermissionAction })} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm">
                  <option value="manage">manage</option>
                  <option value="approve">approve</option>
                  <option value="review">review</option>
                  <option value="edit">edit</option>
                </select>
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block font-semibold mb-1">Tanggal Mulai</label>
                <input type="date" required value={delForm.startsAt} onChange={(e) => setDelForm({ ...delForm, startsAt: e.target.value })} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm" />
              </div>
              <div>
                <label className="block font-semibold mb-1">Tanggal Berakhir</label>
                <input type="date" required value={delForm.endsAt} onChange={(e) => setDelForm({ ...delForm, endsAt: e.target.value })} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm" />
              </div>
              <div>
                <label className="block font-semibold mb-1">Alasan Delegasi</label>
                <input required value={delForm.reason} onChange={(e) => setDelForm({ ...delForm, reason: e.target.value })} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm" />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setDelOpen(false)} className="px-4 py-2 rounded-xl border font-semibold">Batal</button>
              <button type="submit" className="px-4 py-2 rounded-xl bg-[#0284C7] text-white font-semibold">Terbitkan Delegasi</button>
            </div>
          </form>
        </GlassCard>
      )}

      {/* Role Sistem vs Jabatan Organisasi Banner */}
      <div className="rounded-2xl border border-sky-200 dark:border-sky-800 bg-sky-50/80 dark:bg-sky-950/40 p-4 flex items-start gap-3 text-xs text-slate-700 dark:text-slate-300">
        <Info className="w-4 h-4 text-[#0284C7] shrink-0 mt-0.5" />
        <div>
          <p className="font-bold text-slate-900 dark:text-white">Pemisahan Role Sistem (RBAC) vs Jabatan Organisasi</p>
          <p className="mt-0.5 leading-relaxed">
            <strong>Jabatan Organisasi</strong> menunjukkan posisi struktural pada bagan DPBI (dapat lowong/kosong dan berpindah SK), sedangkan <strong>Role Sistem</strong> menentukan hak akses teknis pengguna di portal. Pergantian pejabat di bagan tidak otomatis mengubah role admin kecuali didelegasikan atau diperbarui resmi.
          </p>
        </div>
      </div>

      <GlassCard className="p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              6 Bidang Pengurus Nasional Resmi
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Struktur enam bidang resmi tingkat nasional sesuai tata kelola DPBI.
            </p>
          </div>
          <span className="font-mono text-xs text-slate-500 tabular-nums">
            {OFFICIAL_BIDANGS.length} Bidang Resmi
          </span>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {OFFICIAL_BIDANGS.map((b) => {
            const matchedPositions = positions.filter((p) =>
              isRecordRelevantToBidang(b.id, String(p.bidang || ''), String(p.title || ''))
            );
            const activeHolders = matchedPositions.filter((p) => String(p.holder_name || '').trim()).length;
            return (
              <div
                key={b.code}
                className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-4 space-y-2"
              >
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-mono font-bold text-[#0284C7] tabular-nums">{b.number}.</span>
                  <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                    {activeHolders} pemegang aktif
                  </span>
                </div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">{b.id}</h3>
                <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">{b.summary}</p>
              </div>
            );
          })}
        </div>
      </GlassCard>

      <GlassCard className="p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-sm font-bold flex items-center gap-2">
            <Building2 className="w-4 h-4 text-[#0284C7]" /> Bagan &amp; Daftar Jabatan Nasional ({vacantCount} Posisi Kosong)
          </h2>
          <div className="flex flex-wrap items-center gap-2 no-print">
            <label className="inline-flex items-center gap-1.5 text-xs font-medium cursor-pointer px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700">
              <input type="checkbox" checked={vacantOnly} onChange={(e) => setVacantOnly(e.target.checked)} />
              <span>Hanya Posisi Lowong ({vacantCount})</span>
            </label>
            <div className="inline-flex p-0.5 rounded-xl bg-slate-100 dark:bg-slate-800">
              <button
                type="button"
                onClick={() => setViewMode('chart')}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold ${viewMode === 'chart' ? 'bg-white dark:bg-slate-900 shadow-xs' : 'text-slate-500'}`}
              >
                <GitBranch className="w-3.5 h-3.5" /> Bagan Hierarkis
              </button>
              <button
                type="button"
                onClick={() => setViewMode('table')}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold ${viewMode === 'table' ? 'bg-white dark:bg-slate-900 shadow-xs' : 'text-slate-500'}`}
              >
                <Table2 className="w-3.5 h-3.5" /> Tabel
              </button>
            </div>
          </div>
        </div>

        {viewMode === 'chart' ? (
          <div className="space-y-5">
            {groupedByLevel.map((grp) => (
              <div key={grp.label} className="space-y-2.5">
                <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">{grp.label}</p>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                  {grp.items.map((p) => {
                    const vacant = Boolean(p.is_vacant) || !String(p.holder_name || '').trim();
                    return (
                      <div
                        key={String(p.id)}
                        className={`p-4 rounded-xl border text-xs space-y-2 ${
                          vacant
                            ? 'border-dashed border-amber-300 dark:border-amber-700 bg-amber-50/40 dark:bg-amber-950/20'
                            : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <p className="text-[10px] font-semibold text-[#0284C7] uppercase">{String(p.category || p.level)}</p>
                            <h3 className="text-sm font-bold text-slate-900 dark:text-white">{String(p.title)}</h3>
                          </div>
                          <span className={`px-2 py-0.5 rounded text-[10px] font-semibold ${vacant ? 'bg-amber-100 text-amber-800 dark:bg-amber-900/60 dark:text-amber-200' : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/60 dark:text-emerald-200'}`}>
                            {vacant ? 'Lowong' : 'Terisi'}
                          </span>
                        </div>
                        <p className="text-slate-600 dark:text-slate-300">{String(p.bidang)}</p>
                        <div className="pt-2 border-t border-slate-200/60 dark:border-slate-800 flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <p className="font-semibold text-slate-900 dark:text-white truncate">
                              {vacant ? 'Belum ada pejabat' : String(p.holder_name)}
                            </p>
                            {Boolean(p.sk_number) && <p className="font-mono text-[10px] text-slate-400">SK: {String(p.sk_number)}</p>}
                          </div>
                          {can('organisasi', 'assign') && (
                            <button
                              type="button"
                              onClick={() => {
                                setAssignTarget(p);
                                setAssignForm({
                                  holderName: String(p.holder_name || ''),
                                  skNumber: String(p.sk_number || ''),
                                  isVacant: vacant,
                                  changeReason: 'Penetapan / rotasi pejabat organisasi',
                                });
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 hover:border-[#0284C7] font-semibold shrink-0 no-print"
                            >
                              <UserCog className="w-3 h-3" /> Kelola
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                <tr>
                  <th className="py-2.5 pr-4">Jabatan</th>
                  <th className="py-2.5 pr-4">Bidang</th>
                  <th className="py-2.5 pr-4">Pemegang Jabatan</th>
                  <th className="py-2.5 pr-4">Nomor SK</th>
                  <th className="py-2.5 pr-4">Status</th>
                  {can('organisasi', 'assign') && <th className="py-2.5 text-right no-print">Aksi</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/60 dark:divide-slate-800">
                {filteredPositions.map((p) => {
                  const vacant = Boolean(p.is_vacant) || !String(p.holder_name || '').trim();
                  return (
                    <tr key={String(p.id)}>
                      <td className="py-3 pr-4 font-semibold text-slate-900 dark:text-white">{String(p.title)}</td>
                      <td className="py-3 pr-4 text-slate-600 dark:text-slate-300">{String(p.bidang)}</td>
                      <td className="py-3 pr-4">{vacant ? <span className="text-amber-600 font-semibold">Lowong / Kosong</span> : String(p.holder_name)}</td>
                      <td className="py-3 pr-4 font-mono tabular-nums">{String(p.sk_number || '—')}</td>
                      <td className="py-3"><StatusIndicator status={vacant ? 'perlu_perhatian' : String(p.status)} customLabel={vacant ? 'Lowong' : 'Aktif'} /></td>
                      {can('organisasi', 'assign') && (
                        <td className="py-3 text-right no-print">
                          <button
                            type="button"
                            onClick={() => {
                              setAssignTarget(p);
                              setAssignForm({
                                holderName: String(p.holder_name || ''),
                                skNumber: String(p.sk_number || ''),
                                isVacant: vacant,
                                changeReason: 'Penetapan / rotasi pejabat organisasi',
                              });
                            }}
                            className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 hover:border-[#0284C7] font-semibold"
                          >
                            Atur Pejabat
                          </button>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </GlassCard>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <GlassCard className="p-5 space-y-4">
          <h2 className="text-sm font-bold">Riwayat Jabatan &amp; Pergantian Pejabat</h2>
          {positionHistory.length === 0 ? (
            <p className="text-xs text-slate-500">Belum ada catatan pergantian jabatan.</p>
          ) : (
            <div className="divide-y divide-slate-200/60 dark:divide-slate-800 max-h-80 overflow-y-auto text-xs">
              {positionHistory.map((h) => (
                <div key={String(h.id)} className="py-2.5 flex items-start justify-between gap-3">
                  <div>
                    <p className="font-semibold text-slate-900 dark:text-white">
                      {String(h.position_title)} — {String(h.holder_name)}
                    </p>
                    <p className="text-slate-500">
                      {String(h.change_reason)} {h.sk_number ? `· SK ${String(h.sk_number)}` : ''} · oleh {String(h.actor_name)}
                    </p>
                  </div>
                  <span className="text-[11px] text-slate-400 tabular-nums shrink-0">
                    {formatTanggalIndonesia(String(h.started_at))} – {h.ended_at ? formatTanggalIndonesia(String(h.ended_at)) : 'Aktif'}
                  </span>
                </div>
              ))}
            </div>
          )}
        </GlassCard>

        <GlassCard className="p-5 space-y-4">
          <h2 className="text-sm font-bold">Riwayat Delegasi Kewenangan</h2>
          <div className="divide-y divide-slate-200/60 dark:divide-slate-800 max-h-80 overflow-y-auto">
            {delegations.map((d) => (
              <div key={String(d.id)} className="py-3 flex flex-wrap items-center justify-between gap-4 text-xs">
                <div className="space-y-1">
                  <p className="font-semibold text-slate-900 dark:text-white">
                    {String(d.delegate_name)} · Izin: <span className="font-mono">{String(d.module)}:{String(d.action)}</span>
                  </p>
                  <p className="text-slate-500 dark:text-slate-400">
                    Pemberi: {String(d.grantor_name)} · Alasan: {String(d.reason)}
                  </p>
                  <p className="text-[11px] text-slate-400 tabular-nums">
                    Berlaku: {formatTanggalIndonesia(String(d.starts_at))} s/d {formatTanggalIndonesia(String(d.ends_at))}
                  </p>
                </div>
                <div className="flex items-center gap-3">
                  <StatusIndicator status={String(d.status) === 'aktif' ? 'aktif' : 'nonaktif'} customLabel={String(d.status)} />
                  {String(d.status) === 'aktif' && can('organisasi', 'assign') && (
                    <button
                      type="button"
                      onClick={() => setConfirmRevokeDel({ id: String(d.id), name: String(d.delegate_name) })}
                      className="px-2.5 py-1 rounded-lg border border-rose-200 text-rose-600 text-[11px] font-semibold"
                    >
                      Cabut
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </GlassCard>
      </div>

      <ConfirmDialog
        open={Boolean(confirmRevokeDel)}
        title="Cabut Delegasi Kewenangan?"
        message={
          confirmRevokeDel
            ? `Yakin ingin mencabut delegasi sementara milik ${confirmRevokeDel.name}? Hak akses delegasi akan langsung berhenti.`
            : ''
        }
        confirmLabel="Ya, Cabut Delegasi"
        danger
        onConfirm={() => {
          const target = confirmRevokeDel;
          setConfirmRevokeDel(null);
          if (target) handleRevoke(target.id);
        }}
        onCancel={() => setConfirmRevokeDel(null)}
      />
    </div>
  );
}

export function BatchesPage({ initialId }: { initialId?: string }) {
  const { user, can, notify, navigate } = useAuth();
  const [batches, setBatches] = useState<BatchRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(false);
  const [selectedBatch, setSelectedBatch] = useState<BatchRecord | null>(null);
  const [closureTpaTarget, setClosureTpaTarget] = useState<BatchRecord | null>(null);
  const [closureTpaReason, setClosureTpaReason] = useState('');
  const [submittingClosureTpa, setSubmittingClosureTpa] = useState(false);
  const [directCompleteTarget, setDirectCompleteTarget] = useState<BatchRecord | null>(null);
  const [directTransitionAlumni, setDirectTransitionAlumni] = useState(true);
  const [submittingDirectComplete, setSubmittingDirectComplete] = useState(false);
  const [form, setForm] = useState({
    batchNumber: 4,
    name: 'Angkatan IV — Harmoni Nusantara',
    termStartsAt: '2027-02-01',
    termEndsAt: '2027-06-01',
    durationMonths: 4,
    status: 'perencanaan' as BatchStatus,
  });

  const load = () => {
    setLoading(true);
    apiGet<{ batches: BatchRecord[] }>('/api/batches')
      .then((res) => {
        setBatches(res.batches);
        if (initialId) {
          const match = res.batches.find((b) => b.id === initialId || String(b.batchNumber) === initialId);
          if (match) setSelectedBatch(match);
        }
      })
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, [initialId]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiPost('/api/batches', form);
      notify('Angkatan baru berhasil dibuat tanpa menimpa data historis sebelumnya.', 'success');
      setOpen(false);
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal membuat angkatan.', 'error');
    }
  };

  const handleStatusChange = async (id: string, status: string) => {
    try {
      await apiPatch(`/api/batches/${id}`, { status });
      notify('Status angkatan diperbarui.', 'success');
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memperbarui status.', 'error');
    }
  };

  const handleSubmitBatchClosureTpa = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!closureTpaTarget) return;
    if (closureTpaReason.trim().length < 8) {
      notify('Alasan penutupan resmi angkatan minimal 8 karakter.', 'error');
      return;
    }
    setSubmittingClosureTpa(true);
    try {
      const res = await apiPost<{ id: string }>('/api/two-person-approvals', {
        actionType: 'batch_closure',
        targetType: 'batch',
        targetId: closureTpaTarget.id,
        targetLabel: `Penutupan Resmi ${closureTpaTarget.name} (Angkatan #${closureTpaTarget.batchNumber})`,
        reason: closureTpaReason.trim(),
      });
      notify(`Pengajuan penutupan angkatan (${res.id}) dikirim ke Pusat Persetujuan untuk pengesahan pimpinan kedua.`, 'success');
      setClosureTpaTarget(null);
      setClosureTpaReason('');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mengajukan penutupan angkatan.', 'error');
    } finally {
      setSubmittingClosureTpa(false);
    }
  };

  const handleDirectCompleteBatch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!directCompleteTarget) return;
    setSubmittingDirectComplete(true);
    try {
      const res = await apiPost<{ ok: boolean; transitionedAlumniCount?: number }>(
        `/api/batches/${directCompleteTarget.id}/complete`,
        { transitionToAlumni: directTransitionAlumni }
      );
      notify(
        `Angkatan ${directCompleteTarget.name} resmi diselesaikan langsung.${
          res.transitionedAlumniCount
            ? ` ${res.transitionedAlumniCount} personel beralih ke status Alumni (akses arsip penuh 30 hari).`
            : ''
        }`,
        'success'
      );
      setDirectCompleteTarget(null);
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menyelesaikan angkatan.', 'error');
    } finally {
      setSubmittingDirectComplete(false);
    }
  };

  if (loading) return <LoadingSkeleton rows={4} />;

  const activeDetailBatch =
    selectedBatch || (initialId ? batches.find((b) => b.id === initialId || String(b.batchNumber) === initialId) || null : null);

  if (activeDetailBatch) {
    return (
      <div className="space-y-6">
        <PageShellHeader
          breadcrumbs={[
            { label: 'Angkatan & Siklus', onClick: () => { setSelectedBatch(null); navigate('/angkatan'); } },
            { label: activeDetailBatch.name },
          ]}
          title={activeDetailBatch.name}
          description={`Angkatan #${activeDetailBatch.batchNumber} · Durasi ${activeDetailBatch.durationMonths} Bulan · ${formatTanggalIndonesia(activeDetailBatch.termStartsAt)} – ${formatTanggalIndonesia(activeDetailBatch.termEndsAt)}`}
          backLabel="Kembali ke Daftar Angkatan"
          onBack={() => {
            setSelectedBatch(null);
            navigate('/angkatan');
          }}
          actions={<StatusIndicator status={activeDetailBatch.status} />}
        />

        <GlassCard className="p-6 space-y-5 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 tabular-nums">
            <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60">
              <p className="text-slate-500">Personel Tercatat</p>
              <p className="font-mono text-2xl font-bold mt-0.5">{activeDetailBatch.activePersonnelCount}</p>
            </div>
            <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60">
              <p className="text-slate-500">Total Proposal</p>
              <p className="font-mono text-2xl font-bold mt-0.5">{activeDetailBatch.proposalCount}</p>
            </div>
            <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60">
              <p className="text-slate-500">Total LKL</p>
              <p className="font-mono text-2xl font-bold mt-0.5">{activeDetailBatch.lklCount}</p>
            </div>
          </div>

          <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
            Seluruh riwayat kegiatan, proposal, LKL, dan keanggotaan angkatan ini tetap tersimpan utuh di database dan tidak pernah ditimpa ketika angkatan baru diterbitkan.
          </p>

          <div className="flex flex-wrap gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={() => navigate('/personalia')}
              className="px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 font-semibold hover:border-[#0284C7]"
            >
              Lihat Daftar Personel
            </button>
            <button
              type="button"
              onClick={() => navigate('/arsip')}
              className="px-3.5 py-2 rounded-xl bg-[#0284C7] text-white font-semibold hover:bg-[#0369A1]"
            >
              Buka Arsip &amp; Alumni
            </button>
          </div>
        </GlassCard>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">Manajemen Batch &amp; Angkatan</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Siklus masa tugas dapat dikonfigurasi dengan pelestarian penuh riwayat kegiatan dan personel antarangkatan.
          </p>
        </div>
        {can('angkatan', 'create') && (
          <button type="button" onClick={() => setOpen((v) => !v)} className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#0284C7] text-white text-xs font-semibold">
            <Plus className="w-4 h-4" /> {open ? 'Tutup Form Angkatan' : 'Buat Angkatan Baru'}
          </button>
        )}
      </div>

      {open && (
        <GlassCard className="p-5 space-y-3 border-2 border-[#0284C7]/40">
          <div className="flex items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 pb-2.5">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">Buat Batch / Angkatan Baru</h2>
            <button type="button" onClick={() => setOpen(false)} className="text-xs font-semibold text-slate-500">Tutup</button>
          </div>
          <form onSubmit={handleCreate} className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Nomor Angkatan</label>
                <input type="number" required value={form.batchNumber} onChange={(e) => setForm({ ...form, batchNumber: Number(e.target.value) })} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm" />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Durasi Masa Tugas (Bulan)</label>
                <input type="number" min={1} max={24} required value={form.durationMonths} onChange={(e) => setForm({ ...form, durationMonths: Number(e.target.value) })} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm" />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Nama Batch</label>
                <input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm" />
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Mulai Masa Tugas</label>
                <input type="date" required value={form.termStartsAt} onChange={(e) => setForm({ ...form, termStartsAt: e.target.value })} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm" />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Akhir Masa Tugas</label>
                <input type="date" required value={form.termEndsAt} onChange={(e) => setForm({ ...form, termEndsAt: e.target.value })} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm" />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setOpen(false)} className="px-4 py-2 rounded-xl border text-xs font-semibold">Batal</button>
              <button type="submit" className="px-4 py-2 rounded-xl bg-[#0284C7] text-white text-xs font-semibold">Simpan Angkatan</button>
            </div>
          </form>
        </GlassCard>
      )}

      {closureTpaTarget && (
        <GlassCard className="p-5 space-y-4 border-2 border-amber-400/60 text-xs">
          <div className="flex items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 pb-2.5">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              Ajukan Penutupan Angkatan Resmi (Persetujuan 2 Orang)
            </h2>
            <button type="button" onClick={() => setClosureTpaTarget(null)} className="font-semibold text-slate-500">Tutup</button>
          </div>
          <form onSubmit={handleSubmitBatchClosureTpa} className="space-y-4">
            <div className="rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 p-3 text-amber-800 dark:text-amber-200">
              <p className="font-bold">
                {closureTpaTarget.name} (Angkatan #{closureTpaTarget.batchNumber})
              </p>
              <p className="mt-0.5">
                Penutupan resmi akan mengubah status angkatan menjadi &quot;Selesai&quot; dengan tetap melestarikan seluruh data historis personel, proposal, dan LKL. Pengesahan memerlukan persetujuan pimpinan kedua di Pusat Persetujuan.
              </p>
            </div>
            <div>
              <label className="block font-semibold mb-1">Alasan / Berita Acara Penutupan Angkatan (min. 8 karakter) *</label>
              <textarea
                rows={3}
                required
                minLength={8}
                value={closureTpaReason}
                onChange={(e) => setClosureTpaReason(e.target.value)}
                placeholder="Contoh: Seluruh LKL dan evaluasi akhir masa bakti angkatan telah selesai diverifikasi..."
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setClosureTpaTarget(null)}
                className="px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 font-semibold"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={submittingClosureTpa}
                className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-semibold disabled:opacity-50"
              >
                {submittingClosureTpa ? 'Mengajukan...' : 'Kirim Permohonan 2 Orang'}
              </button>
            </div>
          </form>
        </GlassCard>
      )}

      {directCompleteTarget && (
        <GlassCard className="p-5 space-y-4 border-2 border-[#0284C7]/50 text-xs">
          <div className="flex items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 pb-2.5">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              Selesaikan Angkatan Langsung (Super Admin)
            </h2>
            <button type="button" onClick={() => setDirectCompleteTarget(null)} className="font-semibold text-slate-500">Tutup</button>
          </div>
          <form onSubmit={handleDirectCompleteBatch} className="space-y-4">
            <div className="rounded-xl bg-sky-50 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-800 p-3 text-sky-900 dark:text-sky-200">
              <p className="font-bold">
                {directCompleteTarget.name} (Angkatan #{directCompleteTarget.batchNumber})
              </p>
              <p className="mt-1">
                Status angkatan akan langsung diubah menjadi <strong>Selesai</strong> dengan seluruh data historis tetap utuh tersimpan di database.
              </p>
            </div>
            <label className="flex items-start gap-2.5 rounded-xl border border-slate-200 dark:border-slate-700 p-3 cursor-pointer">
              <input
                type="checkbox"
                checked={directTransitionAlumni}
                onChange={(e) => setDirectTransitionAlumni(e.target.checked)}
                className="mt-0.5 rounded border-slate-300 text-[#0284C7]"
              />
              <span>
                <strong className="block font-semibold text-slate-900 dark:text-white">
                  Transisikan Duta angkatan ini menjadi Alumni (masa tenggang 30 hari)
                </strong>
                <span className="text-slate-500">
                  Akun Duta aktif dalam angkatan ini akan berpindah ke peran Alumni Terbatas tanpa menghapus riwayat proposal atau LKL mereka.
                </span>
              </span>
            </label>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDirectCompleteTarget(null)}
                className="px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 font-semibold"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={submittingDirectComplete}
                className="px-4 py-2 rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white font-semibold disabled:opacity-50"
              >
                {submittingDirectComplete ? 'Menyelesaikan...' : 'Ya, Selesaikan Angkatan'}
              </button>
            </div>
          </form>
        </GlassCard>
      )}

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {batches.map((b) => (
          <GlassCard key={b.id} className="p-5 space-y-3">
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="font-mono text-xs text-[#0284C7] font-semibold">Angkatan #{b.batchNumber}</p>
                <h2 className="text-base font-bold text-slate-900 dark:text-white mt-0.5">{b.name}</h2>
              </div>
              <StatusIndicator status={b.status} />
            </div>

            <div className="text-xs text-slate-600 dark:text-slate-400 space-y-1 tabular-nums">
              <p>Masa Tugas: {formatTanggalIndonesia(b.termStartsAt)} – {formatTanggalIndonesia(b.termEndsAt)} ({b.durationMonths} bulan)</p>
              <p>Personel: {b.activePersonnelCount} · Proposal: {b.proposalCount} · LKL: {b.lklCount}</p>
            </div>

            <div className="pt-2 border-t border-slate-200/70 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => {
                  setSelectedBatch(b);
                  navigate(`/angkatan/${b.id}`);
                }}
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#0284C7] hover:underline"
              >
                <Eye className="w-3.5 h-3.5" /> Detail Angkatan
              </button>
              <div className="flex flex-wrap items-center gap-2">
                {user?.role === 'super_admin' &&
                  b.status !== 'selesai' &&
                  b.status !== 'diarsipkan' && (
                    <button
                      type="button"
                      onClick={() => {
                        setDirectCompleteTarget(b);
                        setDirectTransitionAlumni(true);
                      }}
                      className="px-2.5 py-1 rounded-lg bg-[#0284C7] hover:bg-[#0369A1] text-white text-[11px] font-semibold"
                    >
                      Selesaikan Langsung
                    </button>
                  )}
                {['super_admin', 'wakil_super_admin', 'sekretariat_nasional'].includes(user?.role || '') &&
                  b.status !== 'selesai' &&
                  b.status !== 'diarsipkan' && (
                    <button
                      type="button"
                      onClick={() => {
                        setClosureTpaTarget(b);
                        setClosureTpaReason('');
                      }}
                      className="px-2.5 py-1 rounded-lg border border-amber-300 dark:border-amber-800 text-amber-700 dark:text-amber-300 text-[11px] font-semibold hover:bg-amber-50 dark:hover:bg-amber-950/30"
                    >
                      {user?.role === 'sekretariat_nasional' ? 'Ajukan Tutup Resmi' : 'Tutup Resmi (2 Orang)'}
                    </button>
                  )}
                {can('angkatan', 'edit') && (
                  <select
                    aria-label={`Ubah status ${b.name}`}
                    value={b.status}
                    onChange={(e) => handleStatusChange(b.id, e.target.value)}
                    className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 text-xs"
                  >
                    <option value="perencanaan">Perencanaan</option>
                    <option value="pendaftaran">Pendaftaran</option>
                    <option value="seleksi">Seleksi</option>
                    <option value="pembekalan">Pembekalan</option>
                    <option value="aktif">Aktif</option>
                    <option value="evaluasi">Evaluasi</option>
                    <option value="selesai">Selesai</option>
                    <option value="diarsipkan">Diarsipkan</option>
                  </select>
                )}
              </div>
            </div>
          </GlassCard>
        ))}
      </div>

      {/* Batch Comparison Table */}
      <GlassCard className="p-5 space-y-3">
        <h2 className="text-sm font-bold flex items-center gap-2">
          <Award className="w-4 h-4 text-[#0284C7]" /> Perbandingan Capaian Antarangkatan (Arsip Terjaga)
        </h2>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
              <tr>
                <th className="py-2 pr-4">Angkatan</th>
                <th className="py-2 pr-4">Durasi</th>
                <th className="py-2 pr-4 text-right">Personel</th>
                <th className="py-2 pr-4 text-right">Proposal</th>
                <th className="py-2 pr-4 text-right">LKL</th>
                <th className="py-2">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200/60 dark:divide-slate-800 tabular-nums">
              {batches.map((b) => (
                <tr
                  key={b.id}
                  onClick={() => {
                    setSelectedBatch(b);
                    navigate(`/angkatan/${b.id}`);
                  }}
                  className="cursor-pointer hover:bg-slate-50/70 dark:hover:bg-slate-800/40"
                >
                  <td className="py-2.5 pr-4 font-semibold">{b.name}</td>
                  <td className="py-2.5 pr-4">{b.durationMonths} bulan</td>
                  <td className="py-2.5 pr-4 text-right">{b.activePersonnelCount}</td>
                  <td className="py-2.5 pr-4 text-right">{b.proposalCount}</td>
                  <td className="py-2.5 pr-4 text-right">{b.lklCount}</td>
                  <td className="py-2.5"><StatusIndicator status={b.status} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </GlassCard>
    </div>
  );
}
