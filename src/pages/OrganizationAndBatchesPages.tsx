import React, { useEffect, useState } from 'react';
import { Award, Building2, Download, Eye, FileSpreadsheet, GitBranch, Info, Megaphone, Plus, Printer, ShieldCheck, Table2, Upload, UserCog, UserPlus } from 'lucide-react';
import { apiGet, apiPatch, apiPost, apiPostFormData, apiUrl } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { ConfirmDialog, Modal } from '../components/ui';
import { GlassCard, LoadingSkeleton, StatusIndicator } from '../components/ui/Primitives';
import { FormalPhotoCropper } from '../components/FormalPhotoCropper';
import { PageShellHeader } from '../components/ui/PageScaffold';
import type { BatchRecord, BatchStatus, ModuleCode, PermissionAction, PersonnelRecord } from '../lib/types';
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
  const [profileTarget, setProfileTarget] = useState<Record<string, unknown> | null>(null);
  const [profileForm, setProfileForm] = useState({
    photoFileId: '',
    photoPreviewUrl: '',
    tier: 'pengurus_nasional',
    termLabel: '2026–2027',
    bioShort: '',
    isPublic: true,
  });
  const [savingProfile, setSavingProfile] = useState(false);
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

  const canEditNationalProfiles = ['super_admin', 'wakil_super_admin', 'pengurus_nasional', 'sekretariat_nasional'].includes(
    user?.role || ''
  );

  const openProfileModal = (p: Record<string, unknown>) => {
    const fileId = p.photo_file_id ? String(p.photo_file_id) : '';
    setProfileTarget(p);
    setProfileForm({
      photoFileId: fileId,
      photoPreviewUrl: fileId ? `/api/org-board/photo/preview/${encodeURIComponent(fileId)}` : '',
      tier: String(p.tier || 'pengurus_nasional'),
      termLabel: String(p.term_label || '2026–2027'),
      bioShort: String(p.bio_short || ''),
      isPublic: p.is_public === undefined ? true : Boolean(p.is_public),
    });
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profileTarget) return;
    setSavingProfile(true);
    try {
      await apiPatch(`/api/organization/positions/${encodeURIComponent(String(profileTarget.id))}/profile`, {
        photoFileId: profileForm.photoFileId || null,
        bioShort: profileForm.bioShort.trim(),
        termLabel: profileForm.termLabel.trim(),
        tier: profileForm.tier,
        isPublic: profileForm.isPublic,
      });
      notify('Profil & pas-foto resmi untuk Direktori Publik berhasil disimpan.', 'success');
      setProfileTarget(null);
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menyimpan profil publik posisi nasional.', 'error');
    } finally {
      setSavingProfile(false);
    }
  };

  if (loading) return <LoadingSkeleton rows={5} />;

  const filteredPositions = vacantOnly
    ? positions.filter((p) => Boolean(p.is_vacant) || !String(p.holder_name || '').trim())
    : positions;
  const vacantCount = positions.filter((p) => Boolean(p.is_vacant) || !String(p.holder_name || '').trim()).length;

  const isPembinaLayer = (p: Record<string, unknown>) =>
    String(p.governance_layer || '').toLowerCase() === 'yayasan_pembina' ||
    String(p.category || '').toLowerCase() === 'pembina' ||
    String(p.id || '') === 'pos-root-pembina';

  const naunganPositions = filteredPositions.filter(isPembinaLayer);
  const operasionalPositions = filteredPositions.filter((p) => !isPembinaLayer(p));

  const groupedByLevel = [
    {
      label: 'Pimpinan & Pengurus Inti Nasional',
      items: operasionalPositions.filter((p) => !p.parent_id || String(p.category) === 'Pimpinan' || String(p.level) === 'Pimpinan'),
    },
    {
      label: 'Sekretariat & Bidang Operasional Nasional',
      items: operasionalPositions.filter((p) => p.parent_id && String(p.category) !== 'Pimpinan' && String(p.level) !== 'Pimpinan'),
    },
  ].filter((grp) => grp.items.length > 0);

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
            {naunganPositions.length > 0 && (
              <div className="rounded-2xl border border-amber-200/80 dark:border-amber-900/60 bg-amber-50/40 dark:bg-amber-950/15 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-[11px] font-bold uppercase tracking-wider text-amber-800 dark:text-amber-300">
                      Lapisan Naungan Yayasan &amp; Dewan Pembina
                    </p>
                    <p className="text-[11px] text-slate-600 dark:text-slate-400">
                      Berperan sebagai badan pembina &amp; pengayom kelembagaan DPBI — tidak terlibat dalam rantai persetujuan operasional harian.
                    </p>
                  </div>
                  <span className="px-2.5 py-0.5 rounded-md border border-amber-300 dark:border-amber-800 bg-white/80 dark:bg-zinc-900 text-[10px] font-semibold text-amber-800 dark:text-amber-300">
                    Non-Operasional Harian
                  </span>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                  {naunganPositions.map((p) => {
                    const vacant = Boolean(p.is_vacant) || !String(p.holder_name || '').trim();
                    return (
                      <div
                        key={String(p.id)}
                        className="p-4 rounded-xl border border-amber-200/90 dark:border-amber-800/70 bg-white/90 dark:bg-zinc-950/80 text-xs space-y-2"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <p className="text-[10px] font-semibold text-amber-700 dark:text-amber-400 uppercase">
                              {String(p.category || 'Pembina')}
                            </p>
                            <h3 className="text-sm font-bold text-slate-900 dark:text-white">{String(p.title)}</h3>
                          </div>
                          <span className={`px-2 py-0.5 rounded text-[10px] font-semibold ${vacant ? 'bg-amber-100 text-amber-800' : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200'}`}>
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
                          <div className="flex flex-wrap items-center gap-1.5 shrink-0 no-print">
                            {canEditNationalProfiles && (
                              <button
                                type="button"
                                onClick={() => openProfileModal(p)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-sky-200 dark:border-sky-800 text-[#0284C7] hover:bg-sky-50 font-semibold"
                              >
                                <Eye className="w-3 h-3" /> Foto &amp; Direktori
                              </button>
                            )}
                            {can('organisasi', 'assign') && (
                              <button
                                type="button"
                                onClick={() => {
                                  setAssignTarget(p);
                                  setAssignForm({
                                    holderName: String(p.holder_name || ''),
                                    skNumber: String(p.sk_number || ''),
                                    isVacant: vacant,
                                    changeReason: 'Penetapan / pembaruan Dewan Pembina',
                                  });
                                }}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 hover:border-[#0284C7] font-semibold"
                              >
                                <UserCog className="w-3 h-3" /> Kelola
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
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
                          <div className="flex flex-wrap items-center gap-1.5 shrink-0 no-print">
                            {canEditNationalProfiles && (
                              <button
                                type="button"
                                onClick={() => openProfileModal(p)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-sky-200 dark:border-sky-800 text-[#0284C7] hover:bg-sky-50 font-semibold"
                              >
                                <Eye className="w-3 h-3" /> Foto &amp; Direktori
                              </button>
                            )}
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
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 hover:border-[#0284C7] font-semibold"
                              >
                                <UserCog className="w-3 h-3" /> Kelola
                              </button>
                            )}
                          </div>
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

      <Modal
        open={Boolean(profileTarget)}
        onClose={() => setProfileTarget(null)}
        title={`Profil & Foto Resmi Direktori Publik — ${String(profileTarget?.title || '')}`}
        maxWidth="max-w-4xl"
      >
        {profileTarget && (
          <form onSubmit={handleSaveProfile} className="space-y-4 text-xs">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div>
                <label className="block font-semibold mb-1">Tingkatan Publikasi</label>
                <select
                  value={profileForm.tier}
                  onChange={(e) => setProfileForm({ ...profileForm, tier: e.target.value })}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                >
                  <option value="founder">Pendiri (Founder)</option>
                  <option value="co_founder">Wakil Pendiri (Co-Founder)</option>
                  <option value="pengurus_nasional">Pengurus Nasional</option>
                  <option value="sekretariat_nasional">Sekretariat Nasional</option>
                  <option value="bidang">Pimpinan Bidang</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">Periode Kepengurusan</label>
                <input
                  value={profileForm.termLabel}
                  onChange={(e) => setProfileForm({ ...profileForm, termLabel: e.target.value })}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                />
              </div>
              <div className="flex items-end pb-1">
                <label className="flex items-center gap-2 font-semibold cursor-pointer">
                  <input
                    type="checkbox"
                    checked={profileForm.isPublic}
                    onChange={(e) => setProfileForm({ ...profileForm, isPublic: e.target.checked })}
                  />
                  <span>Tampilkan di Direktori Publik (/direktori)</span>
                </label>
              </div>
            </div>

            <div>
              <label className="block font-semibold mb-1">Biografi Singkat Resmi (Maks 400 karakter)</label>
              <textarea
                rows={2}
                maxLength={400}
                value={profileForm.bioShort}
                onChange={(e) => setProfileForm({ ...profileForm, bioShort: e.target.value })}
                placeholder="Mandat utama dan fokus pengabdian di tingkat nasional..."
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
              />
            </div>

            <FormalPhotoCropper
              currentPreviewUrl={profileForm.photoPreviewUrl}
              subjectName={String(profileTarget.holder_name || profileTarget.title || '')}
              subjectRoleTitle={String(profileTarget.title || '')}
              subjectProvince="Nasional DPBI"
              onUploaded={(res) => {
                setProfileForm((prev) => ({
                  ...prev,
                  photoFileId: res.fileId,
                  photoPreviewUrl: res.previewUrl,
                }));
                notify('Pas-foto resmi posisi nasional berhasil diunggah. Klik Simpan Profil Publik untuk menerapkannya.', 'success');
              }}
            />

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
              <button type="button" onClick={() => setProfileTarget(null)} className="px-4 py-2 rounded-xl border font-semibold">
                Batal
              </button>
              <button
                type="submit"
                disabled={savingProfile}
                className="px-4 py-2 rounded-xl bg-[#0284C7] text-white font-semibold disabled:opacity-50"
              >
                {savingProfile ? 'Menyimpan...' : 'Simpan Profil Publik'}
              </button>
            </div>
          </form>
        )}
      </Modal>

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
  const computeCohortEndDate = (startDateStr: string, months: number): string => {
    const m = Math.max(1, Math.min(24, Number(months) || 3));
    const parsed = new Date(`${startDateStr}T00:00:00Z`);
    if (Number.isNaN(parsed.getTime())) return '2027-04-30';
    const end = new Date(Date.UTC(parsed.getUTCFullYear(), parsed.getUTCMonth() + m, parsed.getUTCDate()));
    end.setUTCDate(end.getUTCDate() - 1);
    return end.toISOString().slice(0, 10);
  };

  const [form, setForm] = useState({
    batchNumber: 4,
    name: 'Angkatan IV — Harmoni Nusantara',
    termStartsAt: '2027-02-01',
    termEndsAt: computeCohortEndDate('2027-02-01', 3),
    durationMonths: 3,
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
      <BatchDetailWorkspace
        batchSummary={activeDetailBatch}
        onBack={() => {
          setSelectedBatch(null);
          navigate('/angkatan');
        }}
        onRefreshBatches={load}
      />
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
                <label className="block text-xs font-semibold mb-1">Durasi Masa Tugas (Bulan · Default 3)</label>
                <input
                  type="number"
                  min={1}
                  max={24}
                  required
                  value={form.durationMonths}
                  onChange={(e) => {
                    const nextMonths = Math.max(1, Math.min(24, Number(e.target.value) || 3));
                    setForm({
                      ...form,
                      durationMonths: nextMonths,
                      termEndsAt: computeCohortEndDate(form.termStartsAt, nextMonths),
                    });
                  }}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Nama Batch</label>
                <input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm" />
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Mulai Masa Tugas</label>
                <input
                  type="date"
                  required
                  value={form.termStartsAt}
                  onChange={(e) => {
                    const nextStart = e.target.value;
                    setForm({
                      ...form,
                      termStartsAt: nextStart,
                      termEndsAt: computeCohortEndDate(nextStart, form.durationMonths),
                    });
                  }}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Akhir Masa Tugas (Otomatis {form.durationMonths} Bulan)</label>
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
                {['wakil_super_admin', 'sekretariat_nasional'].includes(user?.role || '') &&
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

interface BatchWorkspaceMember {
  id: string;
  fullName: string;
  email: string;
  displayCode: string;
  memberNumber: string;
  staffCode: string;
  codeKind: string;
  referenceNumber: string;
  roleCode: string;
  roleLabel: string;
  positionTitle: string;
  bidang: string;
  provinceCode: string;
  provinceName: string;
  regency: string;
  schoolName: string;
  personnelStatus: string;
  verificationStatus: string;
  accountStatus: string;
  hasAccount: boolean;
  appointedAt: string;
  archivedAt: string | null;
}

interface BatchWorkspacePayload {
  batch: BatchRecord;
  stats: {
    totalMembers: number;
    activeCount: number;
    alumniCount: number;
    nonaktifCount: number;
    eksPengurusCount: number;
    verifiedDocsCount: number;
    activeAccountCount: number;
    proposalCount: number;
    lklCount: number;
    provinceCount: number;
  };
  segments: {
    aktif: BatchWorkspaceMember[];
    alumni: BatchWorkspaceMember[];
    nonaktif: BatchWorkspaceMember[];
    eksPengurus: Array<{
      id: string;
      fullName: string;
      email: string;
      displayCode: string;
      roleCode: string;
      roleLabel: string;
      positionTitle: string;
      provinceName: string;
      personnelStatus: string;
      note: string;
    }>;
  };
  orgStructure: {
    byBidang: Array<{ name: string; count: number }>;
    byRole: Array<{ name: string; count: number }>;
  };
  provinceDistribution: Array<{ provinceCode: string; provinceName: string; total: number; active: number; verified: number }>;
  activities: {
    proposals: Array<{ id: string; referenceNumber: string; title: string; status: string; provinceName: string; startDate: string }>;
    lkls: Array<{ id: string; referenceNumber: string; title: string; status: string; provinceName: string; activityDate: string; participantsCount: number }>;
    events: Array<{ id: string; title: string; category: string; startAt: string; location: string }>;
  };
  documents: Array<{ id: string; personnelId: string; fullName: string; docKey: string; label: string; verificationStatus: string; fileName: string | null; updatedAt: string }>;
  announcements: Array<{ id: string; title: string; body: string; priority: string; authorName: string; publishedAt: string; status: string }>;
  history: Array<{ id: string; personnelId: string; fullName: string; displayCode: string; fromBatchId: string | null; toBatchId: string; roleInBatch: string; action: string; reason: string; actorName: string; startedAt: string; endedAt: string | null; createdAt: string }>;
}

type BatchTabId =
  | 'ringkasan'
  | 'aktif'
  | 'alumni'
  | 'nonaktif'
  | 'eks_pengurus'
  | 'struktur'
  | 'kegiatan'
  | 'dokumen'
  | 'pengumuman'
  | 'riwayat';

function BatchDetailWorkspace({
  batchSummary,
  onBack,
  onRefreshBatches,
}: {
  batchSummary: BatchRecord;
  onBack: () => void;
  onRefreshBatches: () => void;
}) {
  const { can, notify, navigate } = useAuth();
  const [tab, setTab] = useState<BatchTabId>('ringkasan');
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<BatchWorkspacePayload | null>(null);

  const [linkOpen, setLinkOpen] = useState(false);
  const [allPersonnel, setAllPersonnel] = useState<PersonnelRecord[]>([]);
  const [linkQuery, setLinkQuery] = useState('');
  const [selectedLinkIds, setSelectedLinkIds] = useState<string[]>([]);
  const [linkRoleInBatch, setLinkRoleInBatch] = useState('');
  const [linkReason, setLinkReason] = useState('');
  const [linking, setLinking] = useState(false);

  const [importOpen, setImportOpen] = useState(false);
  const [importFile, setImportFile] = useState<File | null>(null);
  const [linkExistingIfDuplicate, setLinkExistingIfDuplicate] = useState(true);
  const [importing, setImporting] = useState(false);
  const [importResult, setImportResult] = useState<{
    successCount: number;
    linkedCount?: number;
    errorCount: number;
    errors: Array<{ rowNumber: number; message: string }>;
    failedRowsData?: Array<Record<string, string>>;
    errorCsv?: string;
  } | null>(null);

  const [annOpen, setAnnOpen] = useState(false);
  const [annForm, setAnnForm] = useState({ title: '', body: '', priority: 'normal' });
  const [savingAnn, setSavingAnn] = useState(false);

  const loadDetail = async () => {
    setLoading(true);
    try {
      const res = await apiGet<BatchWorkspacePayload>(`/api/batches/${encodeURIComponent(batchSummary.id)}`);
      setData(res);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memuat detail angkatan.', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadDetail();
  }, [batchSummary.id]);

  const openLinkModal = async () => {
    setLinkOpen(true);
    setSelectedLinkIds([]);
    setLinkReason(`Penempatan / transfer ke ${batchSummary.name}`);
    try {
      const res = await apiGet<{ personnel: PersonnelRecord[] }>('/api/personnel');
      setAllPersonnel(res.personnel || []);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memuat daftar personel.', 'error');
    }
  };

  const handleLinkSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (selectedLinkIds.length === 0) {
      notify('Pilih minimal satu personel terlebih dahulu.', 'warning');
      return;
    }
    setLinking(true);
    try {
      const res = await apiPost<{ ok: boolean; transferredCount: number }>(
        `/api/batches/${encodeURIComponent(batchSummary.id)}/members`,
        {
          personnelIds: selectedLinkIds,
          roleInBatch: linkRoleInBatch || undefined,
          reason: linkReason.trim() || `Transfer ke ${batchSummary.name}`,
        }
      );
      notify(`${res.transferredCount} personel berhasil ditautkan ke ${batchSummary.name} tanpa mengubah ID anggota mereka.`, 'success');
      setLinkOpen(false);
      await loadDetail();
      onRefreshBatches();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menautkan personel.', 'error');
    } finally {
      setLinking(false);
    }
  };

  const handleBatchImport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!importFile) {
      notify('Pilih berkas CSV atau XLSX terlebih dahulu.', 'warning');
      return;
    }
    setImporting(true);
    setImportResult(null);
    try {
      const fd = new FormData();
      fd.append('file', importFile);
      fd.append('linkExistingIfDuplicate', String(linkExistingIfDuplicate));
      const res = await apiPostFormData<{
        ok: boolean;
        successCount: number;
        linkedCount?: number;
        errorCount: number;
        errors: Array<{ rowNumber: number; message: string }>;
        failedRowsData?: Array<Record<string, string>>;
        errorCsv?: string;
      }>(`/api/batches/${encodeURIComponent(batchSummary.id)}/import`, fd);
      setImportResult(res);
      notify(
        `Impor angkatan selesai: ${res.successCount} masuk${res.linkedCount ? ` (${res.linkedCount} ditautkan)` : ''}, ${res.errorCount} gagal.`,
        res.errorCount > 0 ? 'warning' : 'success'
      );
      await loadDetail();
      onRefreshBatches();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mengimpor anggota angkatan.', 'error');
    } finally {
      setImporting(false);
    }
  };

  const handleRetryFailedBatchRows = async () => {
    if (!importResult?.failedRowsData?.length) return;
    setImporting(true);
    try {
      const res = await apiPost<{
        ok: boolean;
        successCount: number;
        linkedCount?: number;
        errorCount: number;
        errors: Array<{ rowNumber: number; message: string }>;
        failedRowsData?: Array<Record<string, string>>;
        errorCsv?: string;
      }>(`/api/batches/${encodeURIComponent(batchSummary.id)}/import`, {
        rows: importResult.failedRowsData,
        linkExistingIfDuplicate,
      });
      setImportResult(res);
      notify(
        `Ulangi baris gagal selesai: ${res.successCount} masuk, ${res.errorCount} masih gagal.`,
        res.errorCount > 0 ? 'warning' : 'success'
      );
      await loadDetail();
      onRefreshBatches();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mengulangi baris gagal.', 'error');
    } finally {
      setImporting(false);
    }
  };

  const handleDownloadErrorCsv = () => {
    if (!importResult?.errorCsv) return;
    const blob = new Blob([importResult.errorCsv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `error-import-${batchSummary.id}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleCreateAnnouncement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (annForm.title.trim().length < 3 || annForm.body.trim().length < 5) {
      notify('Judul dan isi pengumuman angkatan wajib diisi.', 'warning');
      return;
    }
    setSavingAnn(true);
    try {
      await apiPost(`/api/batches/${encodeURIComponent(batchSummary.id)}/announcements`, annForm);
      notify('Pengumuman khusus angkatan berhasil diterbitkan.', 'success');
      setAnnOpen(false);
      setAnnForm({ title: '', body: '', priority: 'normal' });
      await loadDetail();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menerbitkan pengumuman.', 'error');
    } finally {
      setSavingAnn(false);
    }
  };

  const tabs: Array<{ id: BatchTabId; label: string; badge?: number }> = [
    { id: 'ringkasan', label: 'Ringkasan' },
    { id: 'aktif', label: 'Anggota Aktif', badge: data?.stats.activeCount },
    { id: 'alumni', label: 'Alumni', badge: data?.stats.alumniCount },
    { id: 'nonaktif', label: 'Nonaktif', badge: data?.stats.nonaktifCount },
    { id: 'eks_pengurus', label: 'Eks Pengurus', badge: data?.stats.eksPengurusCount },
    { id: 'struktur', label: 'Struktur & Provinsi', badge: data?.stats.provinceCount },
    { id: 'kegiatan', label: 'Kegiatan & Program', badge: (data?.stats.proposalCount || 0) + (data?.stats.lklCount || 0) },
    { id: 'dokumen', label: 'Dokumen', badge: data?.documents.length },
    { id: 'pengumuman', label: 'Pengumuman Angkatan', badge: data?.announcements.length },
    { id: 'riwayat', label: 'Riwayat & Transfer', badge: data?.history.length },
  ];

  const renderMemberTable = (rows: BatchWorkspaceMember[], emptyLabel: string) => (
    <GlassCard className="p-4">
      {rows.length === 0 ? (
        <p className="text-xs text-slate-500 py-6 text-center">{emptyLabel}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
              <tr>
                <th className="py-2 pr-3">Nama &amp; Email</th>
                <th className="py-2 pr-3">Kode ID</th>
                <th className="py-2 pr-3">Peran &amp; Bidang</th>
                <th className="py-2 pr-3">Provinsi</th>
                <th className="py-2 pr-3">Status Akun</th>
                <th className="py-2 pr-3">Dokumen</th>
                <th className="py-2">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200/60 dark:divide-slate-800">
              {rows.map((m) => (
                <tr key={m.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                  <td className="py-2.5 pr-3">
                    <p className="font-semibold text-slate-900 dark:text-white">{m.fullName}</p>
                    <p className="text-[11px] text-slate-500">{m.email}</p>
                  </td>
                  <td className="py-2.5 pr-3 font-mono text-[11px]">
                    <span className="inline-flex px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200">
                      {m.displayCode || '-'}
                    </span>
                  </td>
                  <td className="py-2.5 pr-3">
                    <p className="font-medium">{m.roleLabel}</p>
                    {m.bidang && <p className="text-[11px] text-slate-500">{m.bidang}</p>}
                  </td>
                  <td className="py-2.5 pr-3">{m.provinceName}</td>
                  <td className="py-2.5 pr-3">
                    <StatusIndicator status={m.accountStatus} />
                  </td>
                  <td className="py-2.5 pr-3">
                    <StatusIndicator status={m.verificationStatus} />
                  </td>
                  <td className="py-2.5">
                    <button
                      type="button"
                      onClick={() => navigate(`/personalia/${m.id}`)}
                      className="text-[#0284C7] font-semibold hover:underline"
                    >
                      Profil
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </GlassCard>
  );

  return (
    <div className="space-y-5">
      <PageShellHeader
        breadcrumbs={[
          { label: 'Angkatan & Siklus', onClick: onBack },
          { label: batchSummary.name },
        ]}
        title={batchSummary.name}
        description={`Angkatan #${batchSummary.batchNumber} · Durasi ${batchSummary.durationMonths} Bulan · ${formatTanggalIndonesia(batchSummary.termStartsAt)} – ${formatTanggalIndonesia(batchSummary.termEndsAt)}`}
        backLabel="Kembali ke Daftar Angkatan"
        onBack={onBack}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <StatusIndicator status={batchSummary.status} />
            {can('angkatan', 'edit') && (
              <>
                <button
                  type="button"
                  onClick={openLinkModal}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#0284C7] text-white text-xs font-semibold hover:bg-[#0369A1]"
                >
                  <UserPlus className="w-3.5 h-3.5" /> Tautkan / Transfer
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setImportResult(null);
                    setImportFile(null);
                    setImportOpen(true);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:border-[#0284C7]"
                >
                  <Upload className="w-3.5 h-3.5" /> Impor CSV/XLSX
                </button>
              </>
            )}
            <a
              href={apiUrl(`/api/batches/${encodeURIComponent(batchSummary.id)}/export?format=xlsx`)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:border-[#0284C7]"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" /> Ekspor XLSX
            </a>
            <a
              href={apiUrl(`/api/batches/${encodeURIComponent(batchSummary.id)}/export?format=csv`)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:border-[#0284C7]"
            >
              <Download className="w-3.5 h-3.5" /> CSV
            </a>
          </div>
        }
      />

      <div className="flex flex-wrap gap-1.5 border-b border-slate-200 dark:border-slate-800 pb-2">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-colors inline-flex items-center gap-1.5 ${
              tab === t.id
                ? 'bg-[#0284C7] text-white'
                : 'bg-slate-100 dark:bg-slate-800/70 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-800'
            }`}
          >
            <span>{t.label}</span>
            {t.badge !== undefined && (
              <span
                className={`px-1.5 py-0.2 rounded-md text-[10px] tabular-nums ${
                  tab === t.id ? 'bg-white/20 text-white' : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300'
                }`}
              >
                {t.badge}
              </span>
            )}
          </button>
        ))}
      </div>

      {loading || !data ? (
        <LoadingSkeleton rows={5} />
      ) : (
        <>
          {tab === 'ringkasan' && (
            <GlassCard className="p-6 space-y-5 text-xs">
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 tabular-nums">
                <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60">
                  <p className="text-slate-500">Total Anggota</p>
                  <p className="font-mono text-2xl font-bold mt-0.5">{data.stats.totalMembers}</p>
                </div>
                <div className="p-3.5 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/30">
                  <p className="text-emerald-700 dark:text-emerald-300">Aktif</p>
                  <p className="font-mono text-2xl font-bold mt-0.5">{data.stats.activeCount}</p>
                </div>
                <div className="p-3.5 rounded-xl bg-sky-50/70 dark:bg-sky-950/30">
                  <p className="text-sky-700 dark:text-sky-300">Akun Aktif</p>
                  <p className="font-mono text-2xl font-bold mt-0.5">{data.stats.activeAccountCount}</p>
                </div>
                <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60">
                  <p className="text-slate-500">Proposal / LKL</p>
                  <p className="font-mono text-2xl font-bold mt-0.5">
                    {data.stats.proposalCount} / {data.stats.lklCount}
                  </p>
                </div>
                <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60">
                  <p className="text-slate-500">Sebaran Provinsi</p>
                  <p className="font-mono text-2xl font-bold mt-0.5">{data.stats.provinceCount}</p>
                </div>
              </div>
              <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
                Ruang kerja angkatan ini terhubung langsung dengan Personalia, dokumen persyaratan, struktur organisasi, laporan kegiatan (Proposal &amp; LKL), serta pengumuman khusus angkatan. Seluruh pemindahan anggota melestarikan kode ID permanen mereka dan mencatat histori perpindahan di <span className="font-mono">personnel_batch_history</span>.
              </p>
              <div className="flex flex-wrap gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => navigate(`/personalia?batchId=${encodeURIComponent(batchSummary.id)}`)}
                  className="px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 font-semibold hover:border-[#0284C7]"
                >
                  Buka Filter Personalia Angkatan Ini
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
          )}

          {tab === 'aktif' && renderMemberTable(data.segments.aktif, 'Belum ada anggota berstatus aktif pada angkatan ini.')}
          {tab === 'alumni' && renderMemberTable(data.segments.alumni, 'Belum ada anggota berstatus alumni pada angkatan ini.')}
          {tab === 'nonaktif' && renderMemberTable(data.segments.nonaktif, 'Tidak ada anggota nonaktif / diarsipkan pada angkatan ini.')}

          {tab === 'eks_pengurus' && (
            <GlassCard className="p-4 text-xs">
              {data.segments.eksPengurus.length === 0 ? (
                <p className="text-slate-500 py-6 text-center">Belum ada catatan eks pengurus pada angkatan ini.</p>
              ) : (
                <div className="divide-y divide-slate-200/70 dark:divide-slate-800">
                  {data.segments.eksPengurus.map((ex) => (
                    <div key={ex.id} className="py-3 flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <p className="font-semibold text-slate-900 dark:text-white">
                          {ex.fullName} <span className="font-mono text-[11px] text-slate-400">({ex.displayCode})</span>
                        </p>
                        <p className="text-slate-500">
                          {ex.roleLabel} · {ex.positionTitle} · {ex.provinceName}
                        </p>
                        <p className="text-[11px] text-slate-400">{ex.note}</p>
                      </div>
                      <StatusIndicator status={ex.personnelStatus} />
                    </div>
                  ))}
                </div>
              )}
            </GlassCard>
          )}

          {tab === 'struktur' && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
              <GlassCard className="p-5 space-y-3">
                <h3 className="text-sm font-bold">Distribusi Peran &amp; Bidang</h3>
                <div className="space-y-2">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Berdasarkan Peran</p>
                  {data.orgStructure.byRole.map((r) => (
                    <div key={r.name} className="flex items-center justify-between py-1 border-b border-slate-100 dark:border-slate-800">
                      <span>{r.name}</span>
                      <span className="font-mono font-bold">{r.count}</span>
                    </div>
                  ))}
                </div>
                <div className="space-y-2 pt-2">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Berdasarkan Bidang</p>
                  {data.orgStructure.byBidang.map((b) => (
                    <div key={b.name} className="flex items-center justify-between py-1 border-b border-slate-100 dark:border-slate-800">
                      <span>{b.name}</span>
                      <span className="font-mono font-bold">{b.count}</span>
                    </div>
                  ))}
                </div>
              </GlassCard>

              <GlassCard className="p-5 space-y-3">
                <h3 className="text-sm font-bold">Sebaran Provinsi</h3>
                {data.provinceDistribution.length === 0 ? (
                  <p className="text-slate-500">Belum ada sebaran provinsi tercatat.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                        <tr>
                          <th className="py-1.5 pr-3">Provinsi</th>
                          <th className="py-1.5 pr-3 text-right">Total</th>
                          <th className="py-1.5 pr-3 text-right">Aktif</th>
                          <th className="py-1.5 text-right">Dokumen Sah</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200/60 dark:divide-slate-800 tabular-nums">
                        {data.provinceDistribution.map((p) => (
                          <tr key={p.provinceCode}>
                            <td className="py-2 pr-3 font-medium">{p.provinceName}</td>
                            <td className="py-2 pr-3 text-right font-mono">{p.total}</td>
                            <td className="py-2 pr-3 text-right font-mono">{p.active}</td>
                            <td className="py-2 text-right font-mono">{p.verified}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </GlassCard>
            </div>
          )}

          {tab === 'kegiatan' && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
              <GlassCard className="p-5 space-y-3">
                <h3 className="text-sm font-bold">Proposal Kegiatan ({data.activities.proposals.length})</h3>
                {data.activities.proposals.length === 0 ? (
                  <p className="text-slate-500">Belum ada proposal terkait angkatan ini.</p>
                ) : (
                  <div className="divide-y divide-slate-200/60 dark:divide-slate-800 max-h-96 overflow-y-auto">
                    {data.activities.proposals.map((p) => (
                      <div key={p.id} className="py-2.5 flex items-center justify-between gap-2">
                        <div>
                          <p className="font-semibold">{p.title}</p>
                          <p className="text-[11px] text-slate-500">
                            {p.referenceNumber} · {p.provinceName}
                          </p>
                        </div>
                        <StatusIndicator status={p.status} />
                      </div>
                    ))}
                  </div>
                )}
              </GlassCard>
              <GlassCard className="p-5 space-y-3">
                <h3 className="text-sm font-bold">Laporan Kegiatan Lapangan / LKL ({data.activities.lkls.length})</h3>
                {data.activities.lkls.length === 0 ? (
                  <p className="text-slate-500">Belum ada LKL terkait angkatan ini.</p>
                ) : (
                  <div className="divide-y divide-slate-200/60 dark:divide-slate-800 max-h-96 overflow-y-auto">
                    {data.activities.lkls.map((l) => (
                      <div key={l.id} className="py-2.5 flex items-center justify-between gap-2">
                        <div>
                          <p className="font-semibold">{l.title}</p>
                          <p className="text-[11px] text-slate-500">
                            {l.referenceNumber} · {l.provinceName} · {l.participantsCount} peserta
                          </p>
                        </div>
                        <StatusIndicator status={l.status} />
                      </div>
                    ))}
                  </div>
                )}
              </GlassCard>
            </div>
          )}

          {tab === 'dokumen' && (
            <GlassCard className="p-4 text-xs">
              {data.documents.length === 0 ? (
                <p className="text-slate-500 py-6 text-center">Belum ada dokumen personel yang terunggah di angkatan ini.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left">
                    <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                      <tr>
                        <th className="py-2 pr-3">Personel</th>
                        <th className="py-2 pr-3">Jenis Dokumen</th>
                        <th className="py-2 pr-3">Nama Berkas</th>
                        <th className="py-2 pr-3">Status</th>
                        <th className="py-2">Diperbarui</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200/60 dark:divide-slate-800">
                      {data.documents.map((d) => (
                        <tr key={d.id}>
                          <td className="py-2 pr-3 font-semibold">{d.fullName}</td>
                          <td className="py-2 pr-3">{d.label}</td>
                          <td className="py-2 pr-3 font-mono text-[11px]">{d.fileName || d.docKey}</td>
                          <td className="py-2 pr-3">
                            <StatusIndicator status={d.verificationStatus} />
                          </td>
                          <td className="py-2 text-slate-500 tabular-nums">{formatTanggalIndonesia(d.updatedAt)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </GlassCard>
          )}

          {tab === 'pengumuman' && (
            <div className="space-y-4 text-xs">
              <div className="flex justify-between items-center">
                <p className="text-slate-500">Pengumuman resmi yang ditujukan khusus untuk anggota {batchSummary.name}.</p>
                {can('pengumuman', 'create') && (
                  <button
                    type="button"
                    onClick={() => setAnnOpen((v) => !v)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#0284C7] text-white font-semibold"
                  >
                    <Megaphone className="w-3.5 h-3.5" /> Buat Pengumuman Angkatan
                  </button>
                )}
              </div>

              {annOpen && (
                <GlassCard className="p-4 border border-[#0284C7]/40 space-y-3">
                  <form onSubmit={handleCreateAnnouncement} className="space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div className="sm:col-span-2">
                        <label className="block font-semibold mb-1">Judul Pengumuman</label>
                        <input
                          required
                          value={annForm.title}
                          onChange={(e) => setAnnForm({ ...annForm, title: e.target.value })}
                          placeholder={`Contoh: Jadwal Pembekalan ${batchSummary.name}`}
                          className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                        />
                      </div>
                      <div>
                        <label className="block font-semibold mb-1">Prioritas</label>
                        <select
                          value={annForm.priority}
                          onChange={(e) => setAnnForm({ ...annForm, priority: e.target.value })}
                          className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                        >
                          <option value="normal">Normal</option>
                          <option value="penting">Penting</option>
                          <option value="mendesak">Mendesak</option>
                        </select>
                      </div>
                    </div>
                    <div>
                      <label className="block font-semibold mb-1">Isi Pengumuman</label>
                      <textarea
                        rows={3}
                        required
                        value={annForm.body}
                        onChange={(e) => setAnnForm({ ...annForm, body: e.target.value })}
                        className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                      />
                    </div>
                    <div className="flex justify-end gap-2">
                      <button type="button" onClick={() => setAnnOpen(false)} className="px-3 py-1.5 rounded-xl border font-semibold">
                        Batal
                      </button>
                      <button type="submit" disabled={savingAnn} className="px-4 py-1.5 rounded-xl bg-[#0284C7] text-white font-semibold disabled:opacity-50">
                        {savingAnn ? 'Menerbitkan...' : 'Terbitkan Pengumuman'}
                      </button>
                    </div>
                  </form>
                </GlassCard>
              )}

              <GlassCard className="p-4">
                {data.announcements.length === 0 ? (
                  <p className="text-slate-500 py-6 text-center">Belum ada pengumuman khusus untuk angkatan ini.</p>
                ) : (
                  <div className="divide-y divide-slate-200/60 dark:divide-slate-800">
                    {data.announcements.map((a) => (
                      <div key={a.id} className="py-3 space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <h4 className="font-bold text-sm text-slate-900 dark:text-white">{a.title}</h4>
                          <StatusIndicator status={a.priority === 'mendesak' ? 'penting' : 'aktif'} customLabel={a.priority} />
                        </div>
                        <p className="text-slate-600 dark:text-slate-300 whitespace-pre-wrap">{a.body}</p>
                        <p className="text-[11px] text-slate-400">
                          Oleh {a.authorName} · {formatTanggalIndonesia(a.publishedAt)}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </GlassCard>
            </div>
          )}

          {tab === 'riwayat' && (
            <GlassCard className="p-4 text-xs">
              {data.history.length === 0 ? (
                <p className="text-slate-500 py-6 text-center">Belum ada log penempatan atau transfer angkatan.</p>
              ) : (
                <div className="divide-y divide-slate-200/60 dark:divide-slate-800">
                  {data.history.map((h) => (
                    <div key={h.id} className="py-2.5 flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <p className="font-semibold text-slate-900 dark:text-white">
                          {h.fullName} <span className="font-mono text-[11px] text-slate-400">({h.displayCode || '-'})</span>
                        </p>
                        <p className="text-slate-500">
                          Aksi: <span className="font-semibold">{h.action}</span> · Peran: {h.roleInBatch} · {h.reason}
                        </p>
                        <p className="text-[11px] text-slate-400">Diproses oleh {h.actorName}</p>
                      </div>
                      <span className="text-[11px] text-slate-400 tabular-nums">{formatTanggalIndonesia(h.startedAt)}</span>
                    </div>
                  ))}
                </div>
              )}
            </GlassCard>
          )}
        </>
      )}

      <Modal open={linkOpen} onClose={() => setLinkOpen(false)} title={`Tautkan / Transfer Personel ke ${batchSummary.name}`}>
        <form onSubmit={handleLinkSubmit} className="space-y-3 text-xs">
          <p className="text-slate-500">
            Pemindahan angkatan menjaga nomor induk (<span className="font-mono">DPBI-... / STAF-...</span>) tetap permanen dan mencatat histori transfer resmi.
          </p>
          <input
            value={linkQuery}
            onChange={(e) => setLinkQuery(e.target.value)}
            placeholder="Cari nama, email, atau kode ID personel..."
            className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
          />
          <div className="max-h-56 overflow-y-auto border border-slate-200 dark:border-slate-800 rounded-xl divide-y divide-slate-100 dark:divide-slate-800">
            {allPersonnel
              .filter((p) => {
                const q = linkQuery.trim().toLowerCase();
                if (!q) return true;
                return (
                  p.fullName.toLowerCase().includes(q) ||
                  p.email.toLowerCase().includes(q) ||
                  (p.displayCode || p.memberNumber || '').toLowerCase().includes(q)
                );
              })
              .slice(0, 60)
              .map((p) => {
                const checked = selectedLinkIds.includes(p.id);
                return (
                  <label key={p.id} className="flex items-center gap-2.5 p-2.5 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) =>
                        setSelectedLinkIds((prev) =>
                          e.target.checked ? [...prev, p.id] : prev.filter((x) => x !== p.id)
                        )
                      }
                    />
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold truncate">{p.fullName}</p>
                      <p className="text-[11px] text-slate-500 truncate">
                        {p.displayCode || p.memberNumber || '-'} · {p.batchName || p.batchId} · {p.provinceName}
                      </p>
                    </div>
                  </label>
                );
              })}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold mb-1">Peran di Angkatan (Opsional)</label>
              <select
                value={linkRoleInBatch}
                onChange={(e) => setLinkRoleInBatch(e.target.value)}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
              >
                <option value="">Pertahankan peran saat ini</option>
                <option value="duta">Duta</option>
                <option value="koordinator_wilayah">Koordinator Wilayah</option>
                <option value="pengurus_nasional">Pengurus Nasional</option>
                <option value="sekretariat_nasional">Sekretariat Nasional</option>
                <option value="alumni">Alumni</option>
              </select>
            </div>
            <div>
              <label className="block font-semibold mb-1">Alasan Penempatan / Transfer</label>
              <input
                required
                value={linkReason}
                onChange={(e) => setLinkReason(e.target.value)}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setLinkOpen(false)} className="px-3.5 py-2 rounded-xl border font-semibold">
              Batal
            </button>
            <button type="submit" disabled={linking} className="px-4 py-2 rounded-xl bg-[#0284C7] text-white font-semibold disabled:opacity-50">
              {linking ? 'Memproses...' : `Tautkan (${selectedLinkIds.length}) Personel`}
            </button>
          </div>
        </form>
      </Modal>

      <Modal open={importOpen} onClose={() => setImportOpen(false)} title={`Impor CSV / XLSX ke ${batchSummary.name}`}>
        <form onSubmit={handleBatchImport} className="space-y-4 text-xs">
          <p className="text-slate-600 dark:text-slate-300">
            Unggah berkas <span className="font-mono">.xlsx</span> atau <span className="font-mono">.csv</span> dari template Personalia resmi. Baris valid akan otomatis ditempatkan pada <strong>{batchSummary.name}</strong> dan memperoleh ID permanen sesuai perannya.
          </p>
          <div className="flex flex-wrap gap-2">
            <a
              href={apiUrl('/api/personnel/import-template?format=xlsx')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 font-semibold"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" /> Unduh Template XLSX
            </a>
            <a
              href={apiUrl('/api/personnel/import-template?format=csv')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 font-semibold"
            >
              <Download className="w-3.5 h-3.5" /> Unduh Template CSV
            </a>
          </div>
          <input
            type="file"
            accept=".csv,.xlsx"
            onChange={(e) => setImportFile(e.target.files?.[0] || null)}
            className="w-full text-xs"
          />
          <label className="flex items-start gap-2 cursor-pointer text-slate-700 dark:text-slate-300">
            <input
              type="checkbox"
              checked={linkExistingIfDuplicate}
              onChange={(e) => setLinkExistingIfDuplicate(e.target.checked)}
              className="mt-0.5"
            />
            <span>
              Tautkan otomatis personel yang sudah terdaftar (email/NISN sama) ke <strong>{batchSummary.name}</strong> tanpa menduplikasi data atau mengubah Nomor Anggota permanen.
            </span>
          </label>
          {importResult && (
            <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-semibold">
                  Hasil: {importResult.successCount} berhasil
                  {typeof importResult.linkedCount === 'number' && importResult.linkedCount > 0
                    ? ` (${importResult.linkedCount} ditautkan dari data yang ada)`
                    : ''}, {importResult.errorCount} gagal.
                </p>
                {importResult.failedRowsData && importResult.failedRowsData.length > 0 && (
                  <button
                    type="button"
                    disabled={importing}
                    onClick={handleRetryFailedBatchRows}
                    className="px-2.5 py-1 rounded-lg bg-[#0284C7] text-white font-semibold hover:bg-[#0369A1] disabled:opacity-50"
                  >
                    Ulangi Hanya Baris Gagal ({importResult.failedRowsData.length})
                  </button>
                )}
              </div>
              {importResult.errors.slice(0, 5).map((err, i) => (
                <p key={i} className="text-rose-600 text-[11px]">
                  Baris {err.rowNumber}: {err.message}
                </p>
              ))}
              {importResult.errorCsv && (
                <button type="button" onClick={handleDownloadErrorCsv} className="text-[#0284C7] font-semibold underline">
                  Unduh Laporan Error (.csv)
                </button>
              )}
            </div>
          )}
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setImportOpen(false)} className="px-3.5 py-2 rounded-xl border font-semibold">
              Tutup
            </button>
            <button type="submit" disabled={importing} className="px-4 py-2 rounded-xl bg-[#0284C7] text-white font-semibold disabled:opacity-50">
              {importing ? 'Mengimpor...' : 'Jalankan Impor Angkatan'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
