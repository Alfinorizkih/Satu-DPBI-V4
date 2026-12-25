import React, { useEffect, useState } from 'react';
import { ArrowLeftRight, History, List, Map as MapIcon, MapPin, Plus, Printer, ShieldAlert } from 'lucide-react';
import { apiGet, apiPatch, apiPost } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { IndonesiaMap } from '../components/IndonesiaMap';
import { LocationVerifyModal } from '../components/LocationVerifyModal';
import { A4PrintModal, type PrintDocumentConfig } from '../components/print/A4PrintEngine';
import { FileDropzone, GlassCard, LoadingSkeleton, PageShellHeader, StatusIndicator } from '../components/ui';
import { formatTanggalIndonesia } from '../lib/rbac';
import { getProvinceLogoUrl } from '../lib/provinces';
import type { ProvinceRecord, ProvinceStatus, RegencyRecord } from '../lib/types';

interface RegionHistoryEntry {
  id: string;
  region_type: string;
  region_code: string;
  action: string;
  summary: string;
  actor_name: string;
  created_at: string;
}

interface KorwilHubData {
  provinceCode: string;
  provinceName: string;
  ringkasanWilayah: {
    code: string;
    name: string;
    island: string;
    status: string;
    totalPersonnel: number;
    activeDuta: number;
    regenciesTotal: number;
    regenciesActive: number;
    pendingProposals: number;
    pendingLkl: number;
    overdueTasks: number;
    openTicketsCount: number;
  };
  pusatPemeriksaan: {
    proposals: {
      id: string;
      referenceNumber: string;
      title: string;
      applicantName: string;
      status: string;
      proposedDate: string;
    }[];
    lklReports: {
      id: string;
      referenceNumber: string;
      activityName: string;
      submitterName: string;
      eventDate: string;
      participantCount: number;
      status: string;
    }[];
  };
  pusatKoordinasi: {
    tasks: {
      id: string;
      referenceNumber: string;
      title: string;
      priority: string;
      status: string;
      deadline: string;
      assigneeName: string;
      category: string;
    }[];
    openTickets: {
      id: string;
      ticketNumber: string;
      title: string;
      category: string;
      priority: string;
      status: string;
      reporterName: string;
    }[];
  };
  pemantauanWilayah: {
    regencies: {
      code: string;
      name: string;
      kind: string;
      status: string;
      coordinatorName: string | null;
    }[];
    personnel: {
      id: string;
      memberNumber: string;
      fullName: string;
      roleCode: string;
      positionTitle: string;
      regency: string;
      personnelStatus: string;
    }[];
  };
  agendaRapat: {
    events: {
      id: string;
      title: string;
      category: string;
      startAt: string;
      location: string;
      visibility: string;
      status: string;
    }[];
    lkwReports: {
      id: string;
      referenceNumber: string;
      periodLabel: string;
      title: string;
      status: string;
      updatedAt: string;
    }[];
  };
}

export function RegionsPage({ initialId }: { initialId?: string }) {
  const { user, can, notify, navigate } = useAuth();
  const [tab, setTab] = useState<'peta' | 'korwil_hub' | 'war_room' | 'handover' | 'lokasi' | 'riwayat'>('peta');
  const canViewKorwilHub = ['koordinator_wilayah', 'super_admin', 'wakil_super_admin', 'penanggung_jawab', 'pengurus_nasional', 'sekretariat_nasional'].includes(
    user?.role || ''
  );
  const [korwilProvCode, setKorwilProvCode] = useState<string>(user?.provinceCode || '32');
  const [korwilHub, setKorwilHub] = useState<KorwilHubData | null>(null);
  const [korwilLoading, setKorwilLoading] = useState(false);
  const [viewMode, setViewMode] = useState<'gabungan' | 'daftar'>('gabungan');
  const [provinces, setProvinces] = useState<ProvinceRecord[]>([]);
  const [selected, setSelected] = useState<ProvinceRecord | null>(null);
  const [drillProvinceCode, setDrillProvinceCode] = useState<string | null>(null);
  const [regencies, setRegencies] = useState<RegencyRecord[]>([]);
  const [selectedRegency, setSelectedRegency] = useState<RegencyRecord | null>(null);
  const [regenciesLoading, setRegenciesLoading] = useState(false);

  const [handovers, setHandovers] = useState<Record<string, unknown>[]>([]);
  const [locLogs, setLocLogs] = useState<Record<string, unknown>[]>([]);
  const [locExceptions, setLocExceptions] = useState<Record<string, unknown>[]>([]);
  const [historyList, setHistoryList] = useState<RegionHistoryEntry[]>([]);
  const [warRoomData, setWarRoomData] = useState<{
    briefs: {
      id: string;
      provinceCode: string | null;
      provinceName: string;
      title: string;
      agenda: string;
      notes: string;
      decisionSummary: string;
      picName: string;
      dueDate: string | null;
      priority: string;
      status: string;
      createdByName: string;
      updatedAt: string;
    }[];
    overdueProposals: Record<string, unknown>[];
    pendingLkls: Record<string, unknown>[];
    openTickets: Record<string, unknown>[];
  }>({ briefs: [], overdueProposals: [], pendingLkls: [], openTickets: [] });
  const [warRoomBriefForm, setWarRoomBriefForm] = useState({
    provinceCode: '',
    title: '',
    agenda: '',
    notes: '',
    priority: 'sedang',
    dueDate: '',
  });
  const [savingBrief, setSavingBrief] = useState(false);

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [locModalOpen, setLocModalOpen] = useState(false);
  const [handoverOpen, setHandoverOpen] = useState(false);
  const [addRegencyOpen, setAddRegencyOpen] = useState(false);
  const [printConfig, setPrintConfig] = useState<PrintDocumentConfig | null>(null);

  const [descDraft, setDescDraft] = useState('');
  const [coachingDraft, setCoachingDraft] = useState('');
  const [hForm, setHForm] = useState({ provinceCode: '32', outgoingCoordinatorName: '', incomingCoordinatorName: '', notes: '' });
  const [regForm, setRegForm] = useState({
    code: '',
    name: '',
    kind: 'kabupaten' as 'kabupaten' | 'kota',
    status: 'dalam_pengembangan' as ProvinceStatus,
    coordinatorName: '',
    coachingNote: '',
  });

  const loadRegencies = async (provinceCode: string) => {
    setRegenciesLoading(true);
    try {
      const res = await apiGet<{ regencies: RegencyRecord[] }>(`/api/provinces/${provinceCode}/regencies`);
      setRegencies(res.regencies || []);
    } catch {
      setRegencies([]);
    } finally {
      setRegenciesLoading(false);
    }
  };

  const loadWarRoom = async (provinceCode?: string) => {
    try {
      const qs = provinceCode ? `?provinceCode=${encodeURIComponent(provinceCode)}` : '';
      const wr = await apiGet<typeof warRoomData>(`/api/v47/war-room${qs}`);
      setWarRoomData({
        briefs: wr.briefs || [],
        overdueProposals: wr.overdueProposals || [],
        pendingLkls: wr.pendingLkls || [],
        openTickets: wr.openTickets || [],
      });
    } catch {
      // ignore if user lacks war room view
    }
  };

  const loadKorwilHub = async (provCode?: string) => {
    if (!canViewKorwilHub) return;
    const target = provCode || korwilProvCode || user?.provinceCode || '32';
    setKorwilLoading(true);
    try {
      const res = await apiGet<KorwilHubData>(`/api/v47/korwil-hub?provinceCode=${encodeURIComponent(target)}`);
      setKorwilHub(res);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memuat Pusat Koordinasi Korwil.', 'error');
    } finally {
      setKorwilLoading(false);
    }
  };

  const load = async () => {
    setLoading(true);
    try {
      const [pRes, hRes, lRes, histRes] = await Promise.all([
        apiGet<{ provinces: ProvinceRecord[] }>('/api/provinces'),
        apiGet<{ handovers: Record<string, unknown>[] }>('/api/handovers'),
        apiGet<{ logs: Record<string, unknown>[]; exceptions: Record<string, unknown>[] }>('/api/location/logs'),
        apiGet<{ history: RegionHistoryEntry[] }>('/api/regions/history').catch(() => ({ history: [] })),
      ]);
      setProvinces(pRes.provinces);
      setHandovers(hRes.handovers);
      setLocLogs(lRes.logs);
      setLocExceptions(lRes.exceptions);
      setHistoryList(histRes.history || []);
      void loadWarRoom(initialId);
      if (pRes.provinces.length > 0) {
        const requested = initialId
          ? pRes.provinces.find(
              (p) => p.code === initialId || p.name.toLowerCase().replace(/\s+/g, '-') === initialId.toLowerCase()
            )
          : undefined;
        setSelected((prev) => {
          if (requested) return requested;
          if (prev) return pRes.provinces.find((p) => p.code === prev.code) || prev;
          return pRes.provinces.find((p) => p.code === (user?.provinceCode || '32')) || pRes.provinces[0];
        });
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [initialId]);

  useEffect(() => {
    if (!selected) return;
    setDescDraft(selected.description || '');
    setCoachingDraft(selected.coachingNote || '');
    setSelectedRegency(null);
    loadRegencies(selected.code);
  }, [selected?.code]);

  const canEditSelectedProvince =
    can('wilayah', 'edit') && (user?.role !== 'koordinator_wilayah' || user.provinceCode === selected?.code);

  const handleUpdateProvince = async (
    code: string,
    payload: {
      status?: ProvinceStatus;
      coachingNote?: string;
      description?: string;
      logoFileId?: string;
    }
  ) => {
    try {
      await apiPatch(`/api/provinces/${code}`, payload);
      notify('Data wilayah provinsi berhasil diperbarui.', 'success');
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memperbarui wilayah.', 'error');
    }
  };

  const handleUpdateRegencyStatus = async (code: string, status: ProvinceStatus) => {
    try {
      await apiPatch(`/api/regencies/${code}`, { status });
      notify('Status Kabupaten/Kota berhasil diperbarui.', 'success');
      if (selected) loadRegencies(selected.code);
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memperbarui Kabupaten/Kota.', 'error');
    }
  };

  const handleAddRegency = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selected) return;
    try {
      await apiPost('/api/regencies', {
        ...regForm,
        provinceCode: selected.code,
      });
      notify(`Daerah ${regForm.name} berhasil ditambahkan ke ${selected.name}.`, 'success');
      setAddRegencyOpen(false);
      setRegForm({
        code: '',
        name: '',
        kind: 'kabupaten',
        status: 'dalam_pengembangan',
        coordinatorName: '',
        coachingNote: '',
      });
      loadRegencies(selected.code);
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menambahkan daerah pemekaran.', 'error');
    }
  };

  const handleCreateHandover = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiPost('/api/handovers', hForm);
      notify('Berita acara serah terima diajukan ke pihak Nasional.', 'success');
      setHandoverOpen(false);
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal membuat serah terima.', 'error');
    }
  };

  const handleApproveHandover = async (id: string) => {
    try {
      await apiPost(`/api/handovers/${id}/approve`);
      notify('Serah terima disetujui & kewenangan wilayah dialihkan.', 'success');
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menyetujui serah terima.', 'error');
    }
  };

  const handleDecideException = async (id: string, decision: 'disetujui' | 'ditolak') => {
    try {
      await apiPost(`/api/location/exceptions/${id}/decide`, { decision });
      notify(`Pengecualian lokasi ${decision}.`, 'success');
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memutuskan pengecualian.', 'error');
    }
  };

  const handleCreateBrief = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingBrief) return;
    setSavingBrief(true);
    try {
      await apiPost('/api/v47/war-room/briefs', {
        provinceCode:
          user?.role === 'koordinator_wilayah'
            ? user.provinceCode
            : warRoomBriefForm.provinceCode || selected?.code || null,
        title: warRoomBriefForm.title,
        agenda: warRoomBriefForm.agenda,
        notes: warRoomBriefForm.notes,
        priority: warRoomBriefForm.priority,
        dueDate: warRoomBriefForm.dueDate || null,
      });
      notify('Brief koordinasi War Room diterbitkan.', 'success');
      setWarRoomBriefForm({ provinceCode: '', title: '', agenda: '', notes: '', priority: 'sedang', dueDate: '' });
      await loadWarRoom(selected?.code);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal membuat brief koordinasi.', 'error');
    } finally {
      setSavingBrief(false);
    }
  };

  const handleUpdateBriefStatus = async (id: string, status: string) => {
    try {
      await apiPatch(`/api/v47/war-room/briefs/${id}`, { status });
      notify(`Status brief diperbarui menjadi ${status}.`, 'success');
      await loadWarRoom(selected?.code);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memperbarui brief War Room.', 'error');
    }
  };

  const openRecapPrint = () => {
    setPrintConfig({
      template: 'rekap_tabel',
      documentNumber: `DPBI/WIL/${new Date().getFullYear()}/REKAP-38`,
      title: 'Rekapitulasi Status Wilayah 38 Provinsi Indonesia',
      subtitle: 'Ringkasan status koordinasi, domisili vs penugasan Duta, cakupan Kabupaten/Kota, dan LKL resmi.',
      issuedDate: new Date().toISOString().slice(0, 10),
      defaultOrientation: 'landscape',
      metadata: [
        { label: 'Total Provinsi', value: `${provinces.length} Provinsi` },
        { label: 'Provinsi Aktif', value: `${provinces.filter((p) => p.status === 'aktif').length} Provinsi` },
        { label: 'Dicetak Oleh', value: user?.fullName || 'Pengurus DPBI' },
      ],
      table: {
        headers: ['Kode', 'Provinsi', 'Status', 'Koordinator', 'Domisili', 'Penugasan', 'Kab/Kota Aktif', 'LKL'],
        rows: provinces.map((p) => [
          p.code,
          p.name,
          p.status.replace(/_/g, ' '),
          p.coordinatorName || 'Belum ditetapkan',
          p.domicileDutaCount ?? p.activeDutaCount,
          p.assignmentDutaCount ?? 0,
          `${p.activeRegencyCount ?? 0}/${p.regencyCount ?? 0}`,
          p.lklCount,
        ]),
      },
      signatoryName: user?.fullName || 'Sekretariat Nasional DPBI',
      signatoryRole: user?.roleLabel || 'Pengelola Wilayah DPBI',
    });
  };

  if (loading) return <LoadingSkeleton rows={6} />;

  const filteredProvinces = provinces.filter((p) => {
    const matchText =
      !search.trim() ||
      p.name.toLowerCase().includes(search.toLowerCase()) ||
      p.island.toLowerCase().includes(search.toLowerCase()) ||
      (p.coordinatorName || '').toLowerCase().includes(search.toLowerCase());
    const matchStatus = !statusFilter || p.status === statusFilter;
    return matchText && matchStatus;
  });

  if (addRegencyOpen) {
    return (
      <div className="space-y-6">
        <PageShellHeader
          breadcrumbs={[
            { label: 'Wilayah 38 Provinsi', onClick: () => setAddRegencyOpen(false) },
            { label: `Tambah Kab/Kota — ${selected?.name || ''}` },
          ]}
          title={`Tambah Daerah / Pemekaran — ${selected?.name || ''}`}
          description="Daftarkan kabupaten atau kota baru berdasarkan kode wilayah resmi Kemendagri/BPS."
          backLabel="Kembali ke Wilayah"
          onBack={() => setAddRegencyOpen(false)}
        />
        <GlassCard className="p-5 sm:p-6 max-w-2xl">
          <form onSubmit={handleAddRegency} className="space-y-4 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold mb-1">Kode Wilayah Kemendagri/BPS *</label>
                <input
                  required
                  placeholder="Misal: 32.79"
                  value={regForm.code}
                  onChange={(e) => setRegForm({ ...regForm, code: e.target.value })}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono text-sm"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Jenis Administratif</label>
                <select
                  value={regForm.kind}
                  onChange={(e) => setRegForm({ ...regForm, kind: e.target.value as 'kabupaten' | 'kota' })}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                >
                  <option value="kabupaten">Kabupaten</option>
                  <option value="kota">Kota</option>
                </select>
              </div>
            </div>
            <div>
              <label className="block font-semibold mb-1">Nama Kabupaten / Kota *</label>
              <input
                required
                placeholder="Misal: Kabupaten Pangandaran"
                value={regForm.name}
                onChange={(e) => setRegForm({ ...regForm, name: e.target.value })}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold mb-1">Status Awal</label>
                <select
                  value={regForm.status}
                  onChange={(e) => setRegForm({ ...regForm, status: e.target.value as ProvinceStatus })}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                >
                  <option value="aktif">Aktif</option>
                  <option value="dalam_pengembangan">Dalam Pengembangan</option>
                  <option value="dalam_pembinaan">Dalam Pembinaan</option>
                  <option value="belum_terbentuk">Belum Terbentuk</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">Koordinator Daerah (Opsional)</label>
                <input
                  value={regForm.coordinatorName}
                  onChange={(e) => setRegForm({ ...regForm, coordinatorName: e.target.value })}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                />
              </div>
            </div>
            <div>
              <label className="block font-semibold mb-1">Catatan Pemekaran / Pembinaan</label>
              <input
                value={regForm.coachingNote}
                onChange={(e) => setRegForm({ ...regForm, coachingNote: e.target.value })}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
            </div>
            <div className="flex flex-wrap gap-2 pt-2">
              <button type="submit" className="px-4 py-2 rounded-xl bg-[#0284C7] text-white text-sm font-semibold">
                Simpan Daerah Baru
              </button>
              <button type="button" onClick={() => setAddRegencyOpen(false)} className="px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-sm font-semibold">
                Batal
              </button>
            </div>
          </form>
        </GlassCard>
      </div>
    );
  }

  if (handoverOpen) {
    return (
      <div className="space-y-6">
        <PageShellHeader
          breadcrumbs={[
            { label: 'Wilayah 38 Provinsi', onClick: () => setHandoverOpen(false) },
            { label: 'Ajukan Serah Terima Koordinator' },
          ]}
          title="Ajukan Serah Terima Koordinator Wilayah"
          description="Menyiapkan paket pengalihan tugas aktif, proposal terbuka, dan berita acara alih kewenangan."
          backLabel="Kembali ke Wilayah"
          onBack={() => setHandoverOpen(false)}
        />
        <GlassCard className="p-5 sm:p-6 max-w-2xl">
          <form onSubmit={handleCreateHandover} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold mb-1">Provinsi</label>
              <select
                value={hForm.provinceCode}
                onChange={(e) => setHForm({ ...hForm, provinceCode: e.target.value })}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              >
                {provinces.map((p) => (
                  <option key={p.code} value={p.code}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Koordinator Lama</label>
              <input
                required
                value={hForm.outgoingCoordinatorName}
                onChange={(e) => setHForm({ ...hForm, outgoingCoordinatorName: e.target.value })}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Calon Koordinator Pengganti</label>
              <input
                required
                value={hForm.incomingCoordinatorName}
                onChange={(e) => setHForm({ ...hForm, incomingCoordinatorName: e.target.value })}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Catatan Aset &amp; Dokumen Serah Terima</label>
              <textarea
                rows={3}
                required
                value={hForm.notes}
                onChange={(e) => setHForm({ ...hForm, notes: e.target.value })}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
            </div>
            <div className="flex flex-wrap gap-2 pt-2">
              <button type="submit" className="px-4 py-2 rounded-xl bg-[#0284C7] text-white text-sm font-semibold">
                Ajukan Berita Acara
              </button>
              <button type="button" onClick={() => setHandoverOpen(false)} className="px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-sm font-semibold">
                Batal
              </button>
            </div>
          </form>
        </GlassCard>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
            Wilayah 38 Provinsi, Kab/Kota &amp; Handover Center
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Pemetaan wilayah resmi 38 provinsi dan Kabupaten/Kota, pemisahan Duta domisili vs penugasan, serta serah terima koordinator.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={openRecapPrint}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-900/[0.10] dark:border-white/[0.12] bg-white/85 dark:bg-white/[0.06] text-[#0F172A] dark:text-[#F8FAFC] text-xs font-semibold hover:border-[#0284C7] whitespace-nowrap shrink-0"
          >
            <Printer className="w-4 h-4 text-[#0284C7] dark:text-sky-400" /> Cetak Rekap A4
          </button>
          <button
            type="button"
            onClick={() => setLocModalOpen(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-900/[0.10] dark:border-white/[0.12] bg-white/85 dark:bg-white/[0.06] text-[#0F172A] dark:text-[#F8FAFC] text-xs font-semibold hover:border-[#0284C7] whitespace-nowrap shrink-0"
          >
            <MapPin className="w-4 h-4 text-[#0284C7] dark:text-sky-400" /> Uji Verifikasi Lokasi
          </button>
          {can('wilayah', 'edit') && (
            <button
              type="button"
              onClick={() => setHandoverOpen(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white text-xs font-semibold whitespace-nowrap shrink-0"
            >
              <ArrowLeftRight className="w-4 h-4" /> Ajukan Serah Terima
            </button>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex flex-wrap p-1 rounded-xl border border-slate-900/[0.08] dark:border-white/[0.10] bg-[#F8FAFC]/85 dark:bg-white/[0.04] backdrop-blur-sm gap-1">
          <button
            type="button"
            onClick={() => setTab('peta')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 ${
              tab === 'peta' ? 'bg-white dark:bg-white/[0.12] text-[#0F172A] dark:text-white shadow-xs' : 'text-[#475569] dark:text-[#94A3B8]'
            }`}
          >
            Peta &amp; Daftar 38 Provinsi
          </button>
          <button
            type="button"
            onClick={() => setTab('handover')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 ${
              tab === 'handover' ? 'bg-white dark:bg-white/[0.12] text-[#0F172A] dark:text-white shadow-xs' : 'text-[#475569] dark:text-[#94A3B8]'
            }`}
          >
            Handover Center ({handovers.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('lokasi')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 ${
              tab === 'lokasi' ? 'bg-white dark:bg-white/[0.12] text-[#0F172A] dark:text-white shadow-xs' : 'text-[#475569] dark:text-[#94A3B8]'
            }`}
          >
            Verifikasi Lokasi
          </button>
          <button
            type="button"
            onClick={() => setTab('riwayat')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 ${
              tab === 'riwayat' ? 'bg-white dark:bg-white/[0.12] text-[#0F172A] dark:text-white shadow-xs' : 'text-[#475569] dark:text-[#94A3B8]'
            }`}
          >
            <History className="w-3.5 h-3.5" /> Riwayat Wilayah ({historyList.length})
          </button>
          <button
            type="button"
            onClick={() => {
              setTab('war_room');
              void loadWarRoom(selected?.code);
            }}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 ${
              tab === 'war_room' ? 'bg-white dark:bg-white/[0.12] shadow-xs text-[#0284C7] dark:text-sky-400' : 'text-[#475569] dark:text-[#94A3B8]'
            }`}
          >
            <ShieldAlert className="w-3.5 h-3.5" /> War Room Koordinasi ({warRoomData.briefs.length})
          </button>
          {canViewKorwilHub && (
            <button
              type="button"
              onClick={() => {
                const targetProv = user?.role === 'koordinator_wilayah' ? user.provinceCode || '32' : selected?.code || korwilProvCode || '32';
                setKorwilProvCode(targetProv);
                setTab('korwil_hub');
                void loadKorwilHub(targetProv);
              }}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 ${
                tab === 'korwil_hub' ? 'bg-white dark:bg-white/[0.12] shadow-xs text-[#0284C7] dark:text-sky-400' : 'text-[#475569] dark:text-[#94A3B8]'
              }`}
            >
              <MapPin className="w-3.5 h-3.5" /> Pusat Koordinasi Korwil
            </button>
          )}
        </div>

        {tab === 'peta' && (
          <div className="inline-flex p-1 rounded-xl border border-slate-900/[0.08] dark:border-white/[0.10] bg-[#F8FAFC]/85 dark:bg-white/[0.04] backdrop-blur-sm gap-1">
            <button
              type="button"
              onClick={() => setViewMode('gabungan')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 ${
                viewMode === 'gabungan' ? 'bg-white dark:bg-white/[0.12] text-[#0F172A] dark:text-white shadow-xs' : 'text-[#475569] dark:text-[#94A3B8]'
              }`}
            >
              <MapIcon className="w-3.5 h-3.5" /> Peta + Daftar
            </button>
            <button
              type="button"
              onClick={() => setViewMode('daftar')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 ${
                viewMode === 'daftar' ? 'bg-white dark:bg-white/[0.12] text-[#0F172A] dark:text-white shadow-xs' : 'text-[#475569] dark:text-[#94A3B8]'
              }`}
            >
              <List className="w-3.5 h-3.5" /> Fokus Daftar
            </button>
          </div>
        )}
      </div>

      {tab === 'peta' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <GlassCard className="lg:col-span-8 p-5 space-y-5">
            {viewMode === 'gabungan' && (
              <IndonesiaMap
                provinces={provinces}
                selectedCode={selected?.code ?? null}
                onSelect={(prov) => {
                  setSelected(prov);
                  if (drillProvinceCode && drillProvinceCode !== prov.code) {
                    setDrillProvinceCode(prov.code);
                  }
                }}
                drillProvinceCode={drillProvinceCode}
                onChangeDrillProvince={setDrillProvinceCode}
                regencies={regencies}
                selectedRegencyCode={selectedRegency?.code ?? null}
                onSelectRegency={(reg) => setSelectedRegency(reg)}
              />
            )}

            <div className="space-y-3">
              <div className="flex flex-wrap gap-2.5">
                <input
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Cari provinsi, pulau, atau nama koordinator..."
                  className="flex-1 min-w-[200px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2 text-sm"
                />
                <select
                  aria-label="Filter status wilayah"
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                  className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 pl-3 pr-8 py-2 min-w-[165px] text-sm text-slate-900 dark:text-slate-100"
                >
                  <option value="">Semua Status</option>
                  <option value="aktif">Aktif</option>
                  <option value="dalam_pengembangan">Dalam Pengembangan</option>
                  <option value="dalam_pembinaan">Dalam Pembinaan</option>
                  <option value="belum_terbentuk">Belum Terbentuk</option>
                </select>
              </div>

              {/* Desktop Table */}
              <div className="hidden md:block overflow-x-auto max-h-96 overflow-y-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500 sticky top-0 bg-white dark:bg-slate-900">
                    <tr>
                      <th className="py-2 pr-3">Kode</th>
                      <th className="py-2 pr-3">Provinsi</th>
                      <th className="py-2 pr-3">Koordinator</th>
                      <th className="py-2 pr-3 text-right">Domisili</th>
                      <th className="py-2 pr-3 text-right">Penugasan</th>
                      <th className="py-2 pr-3 text-right">Kab/Kota</th>
                      <th className="py-2">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200/60 dark:divide-slate-800 tabular-nums">
                    {filteredProvinces.map((p) => (
                      <tr
                        key={p.code}
                        onClick={() => setSelected(p)}
                        className={`cursor-pointer hover:bg-sky-50/50 dark:hover:bg-slate-800/40 ${
                          selected?.code === p.code ? 'bg-sky-50/80 dark:bg-slate-800/60' : ''
                        }`}
                      >
                        <td className="py-2 pr-3 font-mono">{p.code}</td>
                        <td className="py-2 pr-3 font-semibold text-slate-900 dark:text-white">
                          <span className="inline-flex items-center gap-2">
                            <img
                              src={getProvinceLogoUrl(p.code, p.logoFileId)}
                              alt=""
                              aria-hidden="true"
                              width={22}
                              height={22}
                              loading="lazy"
                              decoding="async"
                              className="w-5.5 h-5.5 rounded bg-white dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700 p-0.5 object-contain shrink-0"
                            />
                            <span>{p.name}</span>
                          </span>
                        </td>
                        <td className="py-2 pr-3">{p.coordinatorName || '—'}</td>
                        <td className="py-2 pr-3 text-right">{p.domicileDutaCount ?? p.activeDutaCount}</td>
                        <td className="py-2 pr-3 text-right">{p.assignmentDutaCount ?? 0}</td>
                        <td className="py-2 pr-3 text-right">
                          {p.activeRegencyCount ?? 0}/{p.regencyCount ?? 0}
                        </td>
                        <td className="py-2">
                          <StatusIndicator status={p.status} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Mobile Cards */}
              <div className="md:hidden divide-y divide-slate-200/70 dark:divide-slate-800 max-h-96 overflow-y-auto">
                {filteredProvinces.map((p) => (
                  <button
                    key={p.code}
                    type="button"
                    onClick={() => setSelected(p)}
                    className={`w-full text-left py-3 px-2 rounded-xl space-y-1 text-xs transition-colors ${
                      selected?.code === p.code ? 'bg-sky-50/80 dark:bg-slate-800/60' : ''
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-slate-900 dark:text-white">
                        {p.code} · {p.name}
                      </span>
                      <StatusIndicator status={p.status} />
                    </div>
                    <p className="text-slate-500 tabular-nums">
                      {p.coordinatorName || 'Belum ada koordinator'} · Domisili {p.domicileDutaCount ?? p.activeDutaCount} · Penugasan{' '}
                      {p.assignmentDutaCount ?? 0}
                    </p>
                  </button>
                ))}
              </div>
            </div>
          </GlassCard>

          <GlassCard className="lg:col-span-4 p-5 space-y-4 h-fit">
            {selected ? (
              <>
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="font-mono text-xs text-[#0284C7]">Kode Wilayah {selected.code}</p>
                    <h2 className="text-lg font-bold text-slate-900 dark:text-white">{selected.name}</h2>
                    <p className="text-xs text-slate-500">{selected.island}</p>
                  </div>
                  <img
                    src={getProvinceLogoUrl(selected.code, selected.logoFileId)}
                    alt={`Lambang Provinsi ${selected.name}`}
                    width={52}
                    height={52}
                    decoding="async"
                    className="w-13 h-13 rounded-xl bg-white dark:bg-slate-800 object-contain p-1 border border-slate-200 dark:border-slate-700 shrink-0"
                  />
                </div>

                <StatusIndicator status={selected.status} />

                <div className="grid grid-cols-2 gap-3 text-xs pt-2 border-t border-slate-200 dark:border-slate-800 tabular-nums">
                  <div>
                    <p className="text-slate-500">Duta Domisili</p>
                    <p className="font-mono text-lg font-bold">{selected.domicileDutaCount ?? selected.activeDutaCount}</p>
                  </div>
                  <div>
                    <p className="text-slate-500">Duta Penugasan</p>
                    <p className="font-mono text-lg font-bold">{selected.assignmentDutaCount ?? 0}</p>
                  </div>
                  <div>
                    <p className="text-slate-500">Proposal / LKL</p>
                    <p className="font-mono text-lg font-bold">
                      {selected.proposalCount} / {selected.lklCount}
                    </p>
                  </div>
                  <div>
                    <p className="text-slate-500">Kab/Kota Terjangkau</p>
                    <p className="font-mono text-lg font-bold">
                      {selected.activeRegencyCount ?? 0}/{selected.regencyCount ?? 0}
                    </p>
                  </div>
                </div>

                <div className="text-xs space-y-1.5 pt-2 border-t border-slate-200 dark:border-slate-800">
                  <p className="font-semibold">Koordinator Wilayah</p>
                  <p className="text-slate-600 dark:text-slate-300">{selected.coordinatorName || 'Belum ditetapkan'}</p>
                  <p className="font-semibold pt-1.5">Deskripsi Publik Provinsi</p>
                  <p className="text-slate-600 dark:text-slate-300">
                    {selected.description || 'Belum ada deskripsi khusus provinsi.'}
                  </p>
                  <p className="font-semibold pt-1.5">Catatan Pembinaan</p>
                  <p className="text-slate-600 dark:text-slate-300">{selected.coachingNote || 'Tidak ada catatan khusus.'}</p>
                </div>

                {/* Regency Drilldown List inside Detail Card */}
                <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <p className="font-bold text-slate-900 dark:text-white">
                      Kabupaten/Kota ({regencies.length})
                    </p>
                    {canEditSelectedProvince && (
                      <button
                        type="button"
                        onClick={() => setAddRegencyOpen(true)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#0284C7] text-white font-semibold text-[11px] whitespace-nowrap shrink-0"
                      >
                        <Plus className="w-3 h-3" /> Tambah Daerah
                      </button>
                    )}
                  </div>

                  {regenciesLoading ? (
                    <p className="text-slate-500">Memuat daftar Kabupaten/Kota...</p>
                  ) : regencies.length === 0 ? (
                    <p className="text-slate-500">Belum ada data Kabupaten/Kota tersimpan untuk provinsi ini.</p>
                  ) : (
                    <div className="max-h-56 overflow-y-auto divide-y divide-slate-200/60 dark:divide-slate-800 pr-1">
                      {regencies.map((r) => (
                        <div key={r.code} className="py-2 flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <p className="font-semibold text-slate-900 dark:text-white truncate">{r.name}</p>
                            <p className="text-[11px] text-slate-500 font-mono">
                              {r.code} · {r.kind}
                            </p>
                          </div>
                          {canEditSelectedProvince ? (
                            <select
                              aria-label={`Status ${r.name}`}
                              value={r.status}
                              onChange={(e) => handleUpdateRegencyStatus(r.code, e.target.value as ProvinceStatus)}
                              className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 text-[11px] shrink-0"
                            >
                              <option value="aktif">Aktif</option>
                              <option value="dalam_pengembangan">Pengembangan</option>
                              <option value="dalam_pembinaan">Pembinaan</option>
                              <option value="belum_terbentuk">Belum Terbentuk</option>
                            </select>
                          ) : (
                            <StatusIndicator status={r.status} />
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {canEditSelectedProvince && (
                  <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-3 text-xs">
                    <div>
                      <label className="block font-semibold mb-1">Perbarui Status Wilayah</label>
                      <select
                        value={selected.status}
                        onChange={(e) =>
                          handleUpdateProvince(selected.code, {
                            status: e.target.value as ProvinceStatus,
                          })
                        }
                        className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                      >
                        <option value="aktif">Aktif</option>
                        <option value="dalam_pengembangan">Dalam Pengembangan</option>
                        <option value="dalam_pembinaan">Dalam Pembinaan</option>
                        <option value="belum_terbentuk">Belum Terbentuk</option>
                        <option value="tidak_aktif">Tidak Aktif</option>
                      </select>
                    </div>

                    <div>
                      <label className="block font-semibold mb-1">Deskripsi Publik &amp; Catatan Pembinaan</label>
                      <textarea
                        rows={2}
                        value={descDraft}
                        onChange={(e) => setDescDraft(e.target.value)}
                        placeholder="Deskripsi ringkas provinsi untuk halaman wilayah publik..."
                        className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 mb-2"
                      />
                      <input
                        value={coachingDraft}
                        onChange={(e) => setCoachingDraft(e.target.value)}
                        placeholder="Catatan pembinaan internal..."
                        className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 mb-2"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          handleUpdateProvince(selected.code, {
                            description: descDraft,
                            coachingNote: coachingDraft,
                          })
                        }
                        className="px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 font-semibold"
                      >
                        Simpan Deskripsi &amp; Catatan
                      </button>
                    </div>

                    <FileDropzone
                      label="Logo / Lambang Wilayah Provinsi (JPG / PNG / WebP)"
                      accept="image/png,image/jpeg,image/webp"
                      moduleName="province_logo"
                      uploadedFileName={selected.logoFileId ? `Logo tersimpan (${selected.logoFileId.slice(0, 8)})` : null}
                      onUploaded={(f) => handleUpdateProvince(selected.code, { logoFileId: f.fileId })}
                    />
                  </div>
                )}
              </>
            ) : (
              <p className="text-xs text-slate-500">Pilih provinsi untuk melihat detail.</p>
            )}
          </GlassCard>
        </div>
      )}

      {tab === 'handover' && (
        <GlassCard className="p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold">Berita Acara Serah Terima Koordinator Wilayah</h2>
              <p className="text-xs text-slate-500">
                Pengesahan serah terima otomatis mencabut seluruh sesi login aktif koordinator lama dan mencatat riwayat jabatan organisasi.
              </p>
            </div>
          </div>
          <div className="divide-y divide-slate-200/60 dark:divide-slate-800">
            {handovers.map((h) => {
              const snap = (h.packageSnapshot || null) as {
                generatedAt?: string;
                activeTasks?: { id: string; ref: string; title: string; deadline: string }[];
                openProposals?: { id: string; ref: string; title: string; status: string }[];
                pendingReportsCount?: number;
                upcomingEventsCount?: number;
              } | null;
              return (
                <div key={String(h.id)} className="py-4 space-y-3 text-xs">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="space-y-1">
                      <p className="font-mono text-[11px] text-[#0284C7]">{String(h.referenceNumber)}</p>
                      <p className="font-bold text-sm text-slate-900 dark:text-white">
                        {String(h.provinceName)}: {String(h.outgoingCoordinatorName)} → {String(h.incomingCoordinatorName)}
                      </p>
                      <p className="text-slate-500 tabular-nums">
                        Tugas aktif dialihkan: {Number(h.activeTasksCount)} · Proposal terbuka: {Number(h.openProposalsCount)}
                        {snap ? ` · Laporan tertunda: ${snap.pendingReportsCount ?? 0} · Agenda wilayah: ${snap.upcomingEventsCount ?? 0}` : ''}
                      </p>
                      <p className="text-slate-600 dark:text-slate-400">{String(h.notes)}</p>
                    </div>
                    <div className="flex flex-col items-end gap-2">
                      <div className="flex items-center gap-2">
                        <StatusIndicator status={String(h.status)} />
                        {String(h.status) === 'menunggu_persetujuan' && can('organisasi', 'assign') && (
                          <button
                            type="button"
                            onClick={() => handleApproveHandover(String(h.id))}
                            className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold"
                          >
                            Sahkan Serah Terima
                          </button>
                        )}
                      </div>
                      {String(h.status) === 'menunggu_persetujuan' && can('organisasi', 'assign') && (
                        <p className="text-[11px] text-amber-700 dark:text-amber-300">
                          Pengesahan akan mencabut sesi aktif koordinator lama &amp; memperbarui riwayat jabatan.
                        </p>
                      )}
                    </div>
                  </div>

                  {snap && ((snap.activeTasks && snap.activeTasks.length > 0) || (snap.openProposals && snap.openProposals.length > 0)) && (
                    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 p-3 grid grid-cols-1 md:grid-cols-2 gap-3">
                      <div>
                        <p className="font-semibold text-slate-800 dark:text-slate-200 mb-1">
                          Daftar Tugas Aktif ({snap.activeTasks?.length || 0})
                        </p>
                        {snap.activeTasks && snap.activeTasks.length > 0 ? (
                          <ul className="space-y-1 text-[11px] text-slate-600 dark:text-slate-300">
                            {snap.activeTasks.slice(0, 5).map((t) => (
                              <li key={t.id} className="truncate">
                                <span className="font-mono text-[#0284C7]">{t.ref}</span> · {t.title} ({formatTanggalIndonesia(t.deadline)})
                              </li>
                            ))}
                          </ul>
                        ) : (
                          <p className="text-[11px] text-slate-400">Tidak ada tugas aktif.</p>
                        )}
                      </div>
                      <div>
                        <p className="font-semibold text-slate-800 dark:text-slate-200 mb-1">
                          Daftar Proposal Terbuka ({snap.openProposals?.length || 0})
                        </p>
                        {snap.openProposals && snap.openProposals.length > 0 ? (
                          <ul className="space-y-1 text-[11px] text-slate-600 dark:text-slate-300">
                            {snap.openProposals.slice(0, 5).map((p) => (
                              <li key={p.id} className="truncate">
                                <span className="font-mono text-[#0284C7]">{p.ref}</span> · {p.title} ({p.status.replace(/_/g, ' ')})
                              </li>
                            ))}
                          </ul>
                        ) : (
                          <p className="text-[11px] text-slate-400">Tidak ada proposal terbuka.</p>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </GlassCard>
      )}

      {tab === 'lokasi' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <GlassCard className="p-5 space-y-3">
            <h2 className="text-sm font-bold">Riwayat Verifikasi Lokasi On-Demand</h2>
            <div className="divide-y divide-slate-200/60 dark:divide-slate-800 text-xs">
              {locLogs.map((l) => (
                <div key={String(l.id)} className="py-3 space-y-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-semibold text-slate-900 dark:text-white">
                      {String(l.user_name)} · {String(l.action_type).replace(/_/g, ' ')}
                    </p>
                    <StatusIndicator
                      status={l.matched ? 'terverifikasi' : 'ditolak'}
                      customLabel={l.matched ? 'Sesuai Wilayah' : 'Luar Wilayah'}
                    />
                  </div>
                  <p className="text-slate-600 dark:text-slate-300">{String(l.reason)}</p>
                  <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-slate-500">
                    {l.reported_location_text ? (
                      <span>Dilaporkan: <strong>{String(l.reported_location_text)}</strong></span>
                    ) : null}
                    {l.verified_location_proof ? (
                      <span>Bukti: <span className="font-mono">{String(l.verified_location_proof)}</span></span>
                    ) : null}
                    {l.created_at ? (
                      <span className="tabular-nums">{formatTanggalIndonesia(String(l.created_at), true)}</span>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>
          </GlassCard>

          <GlassCard className="p-5 space-y-3">
            <h2 className="text-sm font-bold">Permintaan Pengecualian Lokasi</h2>
            <div className="divide-y divide-slate-200/60 dark:divide-slate-800 text-xs">
              {locExceptions.length === 0 ? (
                <p className="text-slate-500 py-4">Belum ada permintaan pengecualian lokasi.</p>
              ) : (
                locExceptions.map((ex) => (
                  <div key={String(ex.id)} className="py-3 flex items-center justify-between gap-3">
                    <div>
                      <p className="font-semibold">
                        {String(ex.user_name)} (Prov {String(ex.province_code)})
                      </p>
                      <p className="text-slate-500">
                        {String(ex.reason)} · Berlaku s/d {String(ex.valid_until)}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <StatusIndicator status={String(ex.status)} />
                      {String(ex.status) === 'menunggu' && can('wilayah', 'manage') && (
                        <>
                          <button
                            type="button"
                            onClick={() => handleDecideException(String(ex.id), 'disetujui')}
                            className="px-2 py-1 rounded bg-emerald-600 text-white font-semibold"
                          >
                            Setujui
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDecideException(String(ex.id), 'ditolak')}
                            className="px-2 py-1 rounded bg-rose-600 text-white font-semibold"
                          >
                            Tolak
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          </GlassCard>
        </div>
      )}

      {tab === 'riwayat' && (
        <GlassCard className="p-5 space-y-3">
          <h2 className="text-sm font-bold flex items-center gap-2">
            <History className="w-4 h-4 text-[#0284C7]" /> Riwayat Pemekaran &amp; Perubahan Data Wilayah
          </h2>
          {historyList.length === 0 ? (
            <p className="text-xs text-slate-500 py-4">Belum ada catatan perubahan wilayah.</p>
          ) : (
            <div className="divide-y divide-slate-200/60 dark:divide-slate-800 text-xs">
              {historyList.map((h) => (
                <div key={h.id} className="py-3 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="font-semibold text-slate-900 dark:text-white">{h.summary}</p>
                    <p className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
                      {h.region_type} · Kode {h.region_code} · Aksi {h.action} · Oleh {h.actor_name}
                    </p>
                  </div>
                  <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                    {formatTanggalIndonesia(h.created_at, true)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </GlassCard>
      )}

      {tab === 'war_room' && (
        <div className="space-y-6 text-xs">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <GlassCard className="p-4 space-y-2">
              <p className="font-bold text-rose-700 dark:text-rose-300">Proposal Terlambat SLA ({warRoomData.overdueProposals.length})</p>
              {warRoomData.overdueProposals.length === 0 ? (
                <p className="text-slate-500">Tidak ada antrean proposal yang melewati batas SLA.</p>
              ) : (
                <ul className="space-y-1.5">
                  {warRoomData.overdueProposals.slice(0, 5).map((p) => (
                    <li key={String(p.id)} className="flex items-center justify-between gap-2">
                      <button type="button" onClick={() => navigate(`/proposal/${String(p.id)}`)} className="text-left hover:underline font-medium truncate">
                        {String(p.reference_number)} · {String(p.title)}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </GlassCard>

            <GlassCard className="p-4 space-y-2">
              <p className="font-bold text-amber-700 dark:text-amber-300">LKL Menunggu Pemeriksaan ({warRoomData.pendingLkls.length})</p>
              {warRoomData.pendingLkls.length === 0 ? (
                <p className="text-slate-500">Semua laporan kegiatan telah diverifikasi.</p>
              ) : (
                <ul className="space-y-1.5">
                  {warRoomData.pendingLkls.slice(0, 5).map((l) => (
                    <li key={String(l.id)}>
                      <button type="button" onClick={() => navigate(`/laporan-kegiatan/${String(l.id)}`)} className="text-left hover:underline font-medium truncate w-full">
                        {String(l.reference_number)} · {String(l.activity_name)}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </GlassCard>

            <GlassCard className="p-4 space-y-2">
              <p className="font-bold text-[#0284C7]">Tiket Kendala Terbuka ({warRoomData.openTickets.length})</p>
              {warRoomData.openTickets.length === 0 ? (
                <p className="text-slate-500">Tidak ada tiket kendala terbuka saat ini.</p>
              ) : (
                <ul className="space-y-1.5">
                  {warRoomData.openTickets.slice(0, 5).map((t) => (
                    <li key={String(t.id)}>
                      <button type="button" onClick={() => navigate(`/kendala/${String(t.id)}`)} className="text-left hover:underline font-medium truncate w-full">
                        {String(t.reference_code)} · {String(t.title)}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </GlassCard>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <GlassCard className="lg:col-span-5 p-5 space-y-3">
              <h2 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                Buat Arahan &amp; Brief Koordinasi War Room
              </h2>
              <form onSubmit={handleCreateBrief} className="space-y-3">
                {user?.role !== 'koordinator_wilayah' && (
                  <div>
                    <label className="block font-semibold mb-1">Cakupan Provinsi</label>
                    <select
                      value={warRoomBriefForm.provinceCode}
                      onChange={(e) => setWarRoomBriefForm({ ...warRoomBriefForm, provinceCode: e.target.value })}
                      className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                    >
                      <option value="">Nasional (Semua Wilayah)</option>
                      {provinces.map((p) => (
                        <option key={p.code} value={p.code}>{p.name}</option>
                      ))}
                    </select>
                  </div>
                )}
                <div>
                  <label className="block font-semibold mb-1">Judul Brief *</label>
                  <input
                    required
                    value={warRoomBriefForm.title}
                    onChange={(e) => setWarRoomBriefForm({ ...warRoomBriefForm, title: e.target.value })}
                    placeholder="Contoh: Percepatan Verifikasi LKL Triwulan III"
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Agenda &amp; Sasaran Tindak Lanjut *</label>
                  <textarea
                    required
                    rows={3}
                    value={warRoomBriefForm.agenda}
                    onChange={(e) => setWarRoomBriefForm({ ...warRoomBriefForm, agenda: e.target.value })}
                    placeholder="Uraikan pokok bahasan rapat koordinasi..."
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block font-semibold mb-1">Prioritas</label>
                    <select
                      value={warRoomBriefForm.priority}
                      onChange={(e) => setWarRoomBriefForm({ ...warRoomBriefForm, priority: e.target.value })}
                      className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                    >
                      <option value="rendah">Rendah</option>
                      <option value="sedang">Sedang</option>
                      <option value="tinggi">Tinggi</option>
                      <option value="kritis">Kritis</option>
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Batas Waktu</label>
                    <input
                      type="date"
                      value={warRoomBriefForm.dueDate}
                      onChange={(e) => setWarRoomBriefForm({ ...warRoomBriefForm, dueDate: e.target.value })}
                      className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                    />
                  </div>
                </div>
                <button
                  type="submit"
                  disabled={savingBrief}
                  className="px-4 py-2 rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white font-semibold disabled:opacity-60"
                >
                  {savingBrief ? 'Menyimpan...' : 'Terbitkan Brief War Room'}
                </button>
              </form>
            </GlassCard>

            <GlassCard className="lg:col-span-7 p-5 space-y-3">
              <h2 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                Daftar Brief &amp; Keputusan Koordinasi ({warRoomData.briefs.length})
              </h2>
              {warRoomData.briefs.length === 0 ? (
                <p className="text-slate-500 py-4">Belum ada brief koordinasi War Room.</p>
              ) : (
                <div className="divide-y divide-slate-200/70 dark:divide-slate-800">
                  {warRoomData.briefs.map((b) => (
                    <div key={b.id} className="py-3 space-y-2">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <p className="font-bold text-slate-900 dark:text-white">{b.title}</p>
                          <p className="text-[11px] text-slate-500">
                            {b.provinceName} · Prioritas {b.priority} · PIC {b.picName} {b.dueDate ? `· Batas ${formatTanggalIndonesia(b.dueDate)}` : ''}
                          </p>
                        </div>
                        <StatusIndicator status={b.status} />
                      </div>
                      <p className="text-slate-600 dark:text-slate-300">{b.agenda}</p>
                      <div className="flex flex-wrap gap-1.5">
                        {(['terbuka', 'ditindaklanjuti', 'selesai'] as const).map((st) => (
                          <button
                            key={st}
                            type="button"
                            disabled={b.status === st}
                            onClick={() => void handleUpdateBriefStatus(b.id, st)}
                            className={`px-2.5 py-1 rounded-lg border font-semibold ${
                              b.status === st
                                ? 'border-[#0284C7] bg-sky-50 dark:bg-sky-950/40 text-[#0284C7]'
                                : 'border-slate-200 dark:border-slate-700 hover:border-[#0284C7]'
                            }`}
                          >
                            {st.replace(/_/g, ' ')}
                          </button>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </GlassCard>
          </div>
        </div>
      )}

      {tab === 'korwil_hub' && canViewKorwilHub && (
        <div className="space-y-6 text-xs">
          <GlassCard className="p-5 flex flex-wrap items-center justify-between gap-4">
            <div>
              <p className="font-mono text-[11px] uppercase tracking-wider text-[#0284C7] font-semibold">
                Pusat Koordinasi Koordinator Wilayah
              </p>
              <h2 className="text-base font-bold text-slate-900 dark:text-white mt-0.5">
                {korwilHub ? `${korwilHub.provinceName} (Kode ${korwilHub.provinceCode})` : 'Memuat Ringkasan Wilayah...'}
              </h2>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {user?.role !== 'koordinator_wilayah' && (
                <select
                  aria-label="Pilih provinsi Pusat Koordinasi Korwil"
                  value={korwilProvCode}
                  onChange={(e) => {
                    const nextCode = e.target.value;
                    setKorwilProvCode(nextCode);
                    void loadKorwilHub(nextCode);
                  }}
                  className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-semibold"
                >
                  {provinces.map((p) => (
                    <option key={p.code} value={p.code}>{p.name}</option>
                  ))}
                </select>
              )}
              <button
                type="button"
                onClick={() => void loadKorwilHub(korwilProvCode)}
                className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 font-semibold hover:border-[#0284C7]"
              >
                Segarkan Hub
              </button>
            </div>
          </GlassCard>

          {korwilLoading || !korwilHub ? (
            <LoadingSkeleton rows={4} />
          ) : (
            <>
              {/* 1. Ringkasan Wilayah */}
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 tabular-nums">
                <GlassCard className="p-4">
                  <p className="text-slate-500">Personel / Duta Aktif</p>
                  <p className="font-mono text-xl font-bold text-slate-900 dark:text-white mt-1">
                    {korwilHub.ringkasanWilayah.totalPersonnel} / {korwilHub.ringkasanWilayah.activeDuta}
                  </p>
                </GlassCard>
                <GlassCard className="p-4">
                  <p className="text-slate-500">Kab/Kota Aktif</p>
                  <p className="font-mono text-xl font-bold text-slate-900 dark:text-white mt-1">
                    {korwilHub.ringkasanWilayah.regenciesActive}/{korwilHub.ringkasanWilayah.regenciesTotal}
                  </p>
                </GlassCard>
                <GlassCard className="p-4">
                  <p className="text-slate-500">Antrean Proposal / LKL</p>
                  <p className="font-mono text-xl font-bold text-[#0284C7] mt-1">
                    {korwilHub.ringkasanWilayah.pendingProposals} / {korwilHub.ringkasanWilayah.pendingLkl}
                  </p>
                </GlassCard>
                <GlassCard className="p-4">
                  <p className="text-slate-500">Tugas Terlambat</p>
                  <p className="font-mono text-xl font-bold text-amber-600 mt-1">
                    {korwilHub.ringkasanWilayah.overdueTasks}
                  </p>
                </GlassCard>
                <GlassCard className="p-4">
                  <p className="text-slate-500">Tiket Kendala Terbuka</p>
                  <p className="font-mono text-xl font-bold text-rose-600 mt-1">
                    {korwilHub.ringkasanWilayah.openTicketsCount}
                  </p>
                </GlassCard>
              </div>

              {/* 2. Pusat Pemeriksaan (Proposal & LKL) */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <GlassCard className="p-5 space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                      Pusat Pemeriksaan Proposal ({korwilHub.pusatPemeriksaan.proposals.length})
                    </h3>
                    <button type="button" onClick={() => navigate('/proposal')} className="text-[#0284C7] font-semibold hover:underline">
                      Semua Proposal
                    </button>
                  </div>
                  {korwilHub.pusatPemeriksaan.proposals.length === 0 ? (
                    <p className="text-slate-500 py-2">Belum ada proposal di wilayah ini.</p>
                  ) : (
                    <div className="divide-y divide-slate-200/70 dark:divide-slate-800 max-h-64 overflow-y-auto">
                      {korwilHub.pusatPemeriksaan.proposals.map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => navigate(`/proposal/${p.id}`)}
                          className="w-full text-left py-2.5 flex items-center justify-between gap-2 hover:bg-slate-50/70 dark:hover:bg-slate-800/40 rounded-lg px-1"
                        >
                          <div className="min-w-0">
                            <p className="font-semibold text-slate-900 dark:text-white truncate">{p.title}</p>
                            <p className="text-[11px] text-slate-500 font-mono">
                              {p.referenceNumber} · {p.applicantName}
                            </p>
                          </div>
                          <StatusIndicator status={p.status} />
                        </button>
                      ))}
                    </div>
                  )}
                </GlassCard>

                <GlassCard className="p-5 space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                      Pusat Pemeriksaan LKL ({korwilHub.pusatPemeriksaan.lklReports.length})
                    </h3>
                    <button type="button" onClick={() => navigate('/laporan-kegiatan')} className="text-[#0284C7] font-semibold hover:underline">
                      Semua LKL
                    </button>
                  </div>
                  {korwilHub.pusatPemeriksaan.lklReports.length === 0 ? (
                    <p className="text-slate-500 py-2">Belum ada LKL di wilayah ini.</p>
                  ) : (
                    <div className="divide-y divide-slate-200/70 dark:divide-slate-800 max-h-64 overflow-y-auto">
                      {korwilHub.pusatPemeriksaan.lklReports.map((l) => (
                        <button
                          key={l.id}
                          type="button"
                          onClick={() => navigate(`/laporan-kegiatan/${l.id}`)}
                          className="w-full text-left py-2.5 flex items-center justify-between gap-2 hover:bg-slate-50/70 dark:hover:bg-slate-800/40 rounded-lg px-1"
                        >
                          <div className="min-w-0">
                            <p className="font-semibold text-slate-900 dark:text-white truncate">{l.activityName}</p>
                            <p className="text-[11px] text-slate-500 font-mono tabular-nums">
                              {l.referenceNumber} · {l.submitterName} · {l.participantCount} peserta
                            </p>
                          </div>
                          <StatusIndicator status={l.status} />
                        </button>
                      ))}
                    </div>
                  )}
                </GlassCard>
              </div>

              {/* 3. Pusat Koordinasi (Tugas & Tiket Kendala) */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <GlassCard className="p-5 space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                      Pusat Koordinasi Tugas Wilayah ({korwilHub.pusatKoordinasi.tasks.length})
                    </h3>
                    <button type="button" onClick={() => navigate('/tugas')} className="text-[#0284C7] font-semibold hover:underline">
                      Kelola Tugas
                    </button>
                  </div>
                  {korwilHub.pusatKoordinasi.tasks.length === 0 ? (
                    <p className="text-slate-500 py-2">Belum ada tugas operasional di wilayah ini.</p>
                  ) : (
                    <div className="divide-y divide-slate-200/70 dark:divide-slate-800 max-h-64 overflow-y-auto">
                      {korwilHub.pusatKoordinasi.tasks.map((t) => (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => navigate(`/tugas/${t.id}`)}
                          className="w-full text-left py-2.5 flex items-center justify-between gap-2 hover:bg-slate-50/70 dark:hover:bg-slate-800/40 rounded-lg px-1"
                        >
                          <div className="min-w-0">
                            <p className="font-semibold text-slate-900 dark:text-white truncate">{t.title}</p>
                            <p className="text-[11px] text-slate-500 tabular-nums">
                              {t.referenceNumber} · {t.assigneeName} · Tenggat {formatTanggalIndonesia(t.deadline)}
                            </p>
                          </div>
                          <StatusIndicator status={t.status} />
                        </button>
                      ))}
                    </div>
                  )}
                </GlassCard>

                <GlassCard className="p-5 space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                      Tiket Kendala Terbuka ({korwilHub.pusatKoordinasi.openTickets.length})
                    </h3>
                    <button type="button" onClick={() => navigate('/kendala')} className="text-[#0284C7] font-semibold hover:underline">
                      Pusat Kendala
                    </button>
                  </div>
                  {korwilHub.pusatKoordinasi.openTickets.length === 0 ? (
                    <p className="text-slate-500 py-2">Tidak ada tiket kendala terbuka untuk wilayah ini.</p>
                  ) : (
                    <div className="divide-y divide-slate-200/70 dark:divide-slate-800 max-h-64 overflow-y-auto">
                      {korwilHub.pusatKoordinasi.openTickets.map((tk) => (
                        <button
                          key={tk.id}
                          type="button"
                          onClick={() => navigate(`/kendala/${tk.id}`)}
                          className="w-full text-left py-2.5 flex items-center justify-between gap-2 hover:bg-slate-50/70 dark:hover:bg-slate-800/40 rounded-lg px-1"
                        >
                          <div className="min-w-0">
                            <p className="font-semibold text-slate-900 dark:text-white truncate">{tk.title}</p>
                            <p className="text-[11px] text-slate-500 font-mono">
                              {tk.ticketNumber} · {tk.priority} · {tk.reporterName || 'Pelapor'}
                            </p>
                          </div>
                          <StatusIndicator status={tk.status} />
                        </button>
                      ))}
                    </div>
                  )}
                </GlassCard>
              </div>

              {/* 4. Pemantauan Wilayah (Kab/Kota & Personel) */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <GlassCard className="p-5 space-y-3">
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                    Pemantauan Kab/Kota ({korwilHub.pemantauanWilayah.regencies.length})
                  </h3>
                  {korwilHub.pemantauanWilayah.regencies.length === 0 ? (
                    <p className="text-slate-500 py-2">Belum ada data Kab/Kota.</p>
                  ) : (
                    <div className="divide-y divide-slate-200/70 dark:divide-slate-800 max-h-64 overflow-y-auto">
                      {korwilHub.pemantauanWilayah.regencies.map((r) => (
                        <div key={r.code} className="py-2 flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <p className="font-semibold text-slate-900 dark:text-white truncate">{r.name}</p>
                            <p className="text-[11px] text-slate-500 font-mono">
                              {r.code} · {r.kind} {r.coordinatorName ? `· Koord: ${r.coordinatorName}` : ''}
                            </p>
                          </div>
                          <StatusIndicator status={r.status} />
                        </div>
                      ))}
                    </div>
                  )}
                </GlassCard>

                <GlassCard className="p-5 space-y-3">
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                    Personel Wilayah Terdaftar ({korwilHub.pemantauanWilayah.personnel.length})
                  </h3>
                  {korwilHub.pemantauanWilayah.personnel.length === 0 ? (
                    <p className="text-slate-500 py-2">Belum ada personel tercatat di provinsi ini.</p>
                  ) : (
                    <div className="divide-y divide-slate-200/70 dark:divide-slate-800 max-h-64 overflow-y-auto">
                      {korwilHub.pemantauanWilayah.personnel.map((per) => (
                        <button
                          key={per.id}
                          type="button"
                          onClick={() => navigate(`/personalia/${per.id}`)}
                          className="w-full text-left py-2 flex items-center justify-between gap-2 hover:bg-slate-50/70 dark:hover:bg-slate-800/40 rounded-lg px-1"
                        >
                          <div className="min-w-0">
                            <p className="font-semibold text-slate-900 dark:text-white truncate">{per.fullName}</p>
                            <p className="text-[11px] text-slate-500 font-mono">
                              {per.memberNumber} · {per.positionTitle} {per.regency ? `· ${per.regency}` : ''}
                            </p>
                          </div>
                          <StatusIndicator status={per.personnelStatus} />
                        </button>
                      ))}
                    </div>
                  )}
                </GlassCard>
              </div>

              {/* 5. Agenda & Laporan Koordinator Wilayah (LKW) */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <GlassCard className="p-5 space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                      Agenda &amp; Rapat Wilayah ({korwilHub.agendaRapat.events.length})
                    </h3>
                    <button type="button" onClick={() => navigate('/kalender')} className="text-[#0284C7] font-semibold hover:underline">
                      Kalender Kerja
                    </button>
                  </div>
                  {korwilHub.agendaRapat.events.length === 0 ? (
                    <p className="text-slate-500 py-2">Belum ada agenda wilayah terjadwal.</p>
                  ) : (
                    <div className="divide-y divide-slate-200/70 dark:divide-slate-800">
                      {korwilHub.agendaRapat.events.map((ev) => (
                        <div key={ev.id} className="py-2.5 flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <p className="font-semibold text-slate-900 dark:text-white truncate">{ev.title}</p>
                            <p className="text-[11px] text-slate-500 tabular-nums">
                              {ev.category} · {ev.location} · {formatTanggalIndonesia(ev.startAt, true)}
                            </p>
                          </div>
                          <StatusIndicator status={ev.visibility === 'publik' ? 'terbit' : ev.status} customLabel={ev.visibility === 'publik' ? 'Publik' : 'Internal'} />
                        </div>
                      ))}
                    </div>
                  )}
                </GlassCard>

                <GlassCard className="p-5 space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                      Laporan Koordinator Wilayah (LKW) ({korwilHub.agendaRapat.lkwReports.length})
                    </h3>
                    <button type="button" onClick={() => navigate('/laporan-koordinator')} className="text-[#0284C7] font-semibold hover:underline">
                      Kelola LKW
                    </button>
                  </div>
                  {korwilHub.agendaRapat.lkwReports.length === 0 ? (
                    <p className="text-slate-500 py-2">Belum ada LKW tersimpan untuk provinsi ini.</p>
                  ) : (
                    <div className="divide-y divide-slate-200/70 dark:divide-slate-800">
                      {korwilHub.agendaRapat.lkwReports.map((w) => (
                        <div key={w.id} className="py-2.5 flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <p className="font-semibold text-slate-900 dark:text-white truncate">{w.title}</p>
                            <p className="text-[11px] text-slate-500 font-mono">
                              {w.referenceNumber} · Periode {w.periodLabel}
                            </p>
                          </div>
                          <StatusIndicator status={w.status} />
                        </div>
                      ))}
                    </div>
                  )}
                </GlassCard>
              </div>
            </>
          )}
        </div>
      )}

      <LocationVerifyModal
        open={locModalOpen}
        onClose={() => setLocModalOpen(false)}
        provinceCode={selected?.code || user?.provinceCode || '32'}
        provinceName={selected?.name || user?.provinceName || 'Jawa Barat'}
        actionType="uji_verifikasi_wilayah"
        onVerified={() => {
          setLocModalOpen(false);
          load();
        }}
      />

      <A4PrintModal open={Boolean(printConfig)} config={printConfig} onClose={() => setPrintConfig(null)} />
    </div>
  );
}
