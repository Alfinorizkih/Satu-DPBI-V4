import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  Archive,
  CheckCircle2,
  Clock,
  Edit3,
  Eye,
  FileCheck2,
  History,
  MapPin,
  Plus,
  Search,
  Send,
  ShieldCheck,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { apiGet, apiPatch, apiPost, apiUrl } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { formatTanggalIndonesia, OFFICIAL_BIDANGS } from '../lib/rbac';
import { FormalPhotoCropper } from '../components/FormalPhotoCropper';
import { EmptyState, GlassCard, LoadingSkeleton, Modal, StatusIndicator } from '../components/ui';

interface ChapterSummary {
  province_code: string;
  slug: string;
  province_name: string;
  island: string;
  status: string;
  term_label: string;
  coordinator_name: string | null;
  published_members_count: number;
}

interface BoardMemberItem {
  id: string;
  provinceCode: string;
  provinceName: string;
  provinceSlug: string;
  chapterStatus: string;
  personnelId: string | null;
  linkedMemberNumber: string | null;
  fullName: string;
  positionTitle: string;
  positionRole: string;
  bidang: string;
  sortOrder: number;
  termLabel: string;
  shortBio: string;
  photoFileId: string | null;
  photoPreviewUrl: string | null;
  photoWidth: number;
  photoHeight: number;
  approvalStatus: string;
  isPublished: boolean;
  hasPendingRevision: boolean;
  pendingChanges: Record<string, unknown> | null;
  submittedByName: string | null;
  submittedAt: string | null;
  reviewedByName: string | null;
  reviewedAt: string | null;
  reviewNote: string | null;
  revisionReason: string | null;
  approvedAt: string | null;
  publishedAt: string | null;
  archivedAt: string | null;
  updatedAt: string;
}

interface PersonnelLookupRow {
  id: string;
  memberNumber: string;
  fullName: string;
  provinceCode: string;
  schoolName: string;
  roleCode: string;
  positionTitle: string;
  verificationStatus: string;
}

const STATUS_FILTERS = [
  { key: 'semua', label: 'Semua Status' },
  { key: 'draf', label: 'Draf' },
  { key: 'diajukan_korwil', label: 'Diajukan Korwil' },
  { key: 'ditinjau_nasional', label: 'Ditinjau Nasional' },
  { key: 'revisi', label: 'Perlu Revisi' },
  { key: 'disetujui', label: 'Disetujui' },
  { key: 'dipublikasikan', label: 'Dipublikasikan' },
  { key: 'diajukan_ulang', label: 'Diajukan Ulang' },
  { key: 'diarsipkan', label: 'Diarsipkan' },
];

const POSITION_ROLE_OPTIONS = [
  { value: 'korwil', label: 'Koordinator Wilayah' },
  { value: 'wakil_korwil', label: 'Wakil Koordinator Wilayah' },
  { value: 'sekretaris', label: 'Sekretaris Wilayah' },
  { value: 'bendahara', label: 'Bendahara Wilayah' },
  { value: 'bidang', label: 'Koordinator / Anggota Bidang' },
  { value: 'anggota', label: 'Pengurus / Duta Wilayah' },
];

function mapApprovalToIndicator(status: string): { status: string; label: string } {
  switch (status) {
    case 'dipublikasikan':
      return { status: 'aktif', label: 'Dipublikasikan' };
    case 'disetujui':
      return { status: 'aktif', label: 'Disetujui Nasional' };
    case 'diajukan_korwil':
      return { status: 'menunggu', label: 'Diajukan Korwil' };
    case 'diajukan_ulang':
      return { status: 'menunggu', label: 'Diajukan Ulang' };
    case 'ditinjau_nasional':
      return { status: 'perlu_perhatian', label: 'Ditinjau Nasional' };
    case 'revisi':
      return { status: 'revisi', label: 'Perlu Revisi' };
    case 'diarsipkan':
      return { status: 'nonaktif', label: 'Diarsipkan' };
    default:
      return { status: 'draft', label: 'Draf' };
  }
}

export function RegionalBoardManagementPage() {
  const { user, notify } = useAuth();
  const [loading, setLoading] = useState(true);
  const [scopeProvinceCode, setScopeProvinceCode] = useState<string | null>(null);
  const [isNationalReviewer, setIsNationalReviewer] = useState(false);
  const [chapters, setChapters] = useState<ChapterSummary[]>([]);
  const [members, setMembers] = useState<BoardMemberItem[]>([]);

  const [selectedProvince, setSelectedProvince] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<string>('semua');
  const [searchQuery, setSearchQuery] = useState<string>('');

  // Form state (create or edit)
  const [formOpen, setFormOpen] = useState(false);
  const [editingMember, setEditingMember] = useState<BoardMemberItem | null>(null);
  const [savingForm, setSavingForm] = useState(false);
  const [personnelQuery, setPersonnelQuery] = useState('');
  const [personnelOptions, setPersonnelOptions] = useState<PersonnelLookupRow[]>([]);
  const [form, setForm] = useState({
    provinceCode: '',
    personnelId: '',
    fullName: '',
    positionRole: 'korwil',
    positionTitle: 'Koordinator Wilayah',
    bidang: 'Bidang Pengembangan Wilayah',
    termLabel: '2026–2027',
    sortOrder: 10,
    shortBio: '',
    photoFileId: '',
    photoWidth: 0,
    photoHeight: 0,
    photoPreviewUrl: '',
    photoCropMeta: null as Record<string, unknown> | null,
  });

  // Review modal state
  const [reviewTarget, setReviewTarget] = useState<BoardMemberItem | null>(null);
  const [reviewAction, setReviewAction] = useState<'review_start' | 'revision' | 'approve' | 'publish' | 'archive'>('publish');
  const [reviewNote, setReviewNote] = useState('');
  const [reviewReason, setReviewReason] = useState('');
  const [submittingReview, setSubmittingReview] = useState(false);

  // History / Revision modal state
  const [historyTarget, setHistoryTarget] = useState<BoardMemberItem | null>(null);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [revisions, setRevisions] = useState<Record<string, unknown>[]>([]);
  const [submissions, setSubmissions] = useState<Record<string, unknown>[]>([]);

  const loadMembers = async (provOverride?: string, statusOverride?: string) => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      const effProv = provOverride !== undefined ? provOverride : selectedProvince;
      const effStatus = statusOverride !== undefined ? statusOverride : statusFilter;
      if (effProv) qs.set('provinceCode', effProv);
      if (effStatus && effStatus !== 'semua') qs.set('status', effStatus);

      const res = await apiGet<{
        scopeProvinceCode: string | null;
        isNationalReviewer: boolean;
        chapters: ChapterSummary[];
        members: BoardMemberItem[];
      }>(`/api/org-board/members${qs.toString() ? `?${qs.toString()}` : ''}`);

      setScopeProvinceCode(res.scopeProvinceCode);
      setIsNationalReviewer(res.isNationalReviewer);
      setChapters(res.chapters || []);
      setMembers(res.members || []);

      if (res.scopeProvinceCode && !selectedProvince) {
        setSelectedProvince(res.scopeProvinceCode);
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memuat daftar pengurus wilayah.', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadMembers();
  }, [selectedProvince, statusFilter]);

  useEffect(() => {
    if (!formOpen) return;
    const prov = scopeProvinceCode || form.provinceCode || selectedProvince;
    const timer = setTimeout(async () => {
      try {
        const qs = new URLSearchParams();
        if (prov) qs.set('provinceCode', prov);
        if (personnelQuery.trim()) qs.set('q', personnelQuery.trim());
        const res = await apiGet<{ personnel: PersonnelLookupRow[] }>(`/api/org-board/personnel-lookup?${qs.toString()}`);
        setPersonnelOptions(res.personnel || []);
      } catch {
        setPersonnelOptions([]);
      }
    }, 200);
    return () => clearTimeout(timer);
  }, [formOpen, personnelQuery, form.provinceCode, scopeProvinceCode, selectedProvince]);

  const openCreateForm = () => {
    setEditingMember(null);
    const defaultProv = scopeProvinceCode || selectedProvince || chapters[0]?.province_code || user?.provinceCode || '';
    setForm({
      provinceCode: defaultProv,
      personnelId: '',
      fullName: '',
      positionRole: 'korwil',
      positionTitle: 'Koordinator Wilayah',
      bidang: 'Bidang Pengembangan Wilayah',
      termLabel: '2026–2027',
      sortOrder: 10,
      shortBio: '',
      photoFileId: '',
      photoWidth: 0,
      photoHeight: 0,
      photoPreviewUrl: '',
      photoCropMeta: null,
    });
    setPersonnelQuery('');
    setFormOpen(true);
  };

  const openEditForm = (m: BoardMemberItem) => {
    const src = m.pendingChanges || {};
    setEditingMember(m);
    setForm({
      provinceCode: m.provinceCode,
      personnelId: String(src.personnelId ?? m.personnelId ?? ''),
      fullName: String(src.fullName ?? m.fullName),
      positionRole: String(src.positionRole ?? m.positionRole ?? 'bidang'),
      positionTitle: String(src.positionTitle ?? m.positionTitle),
      bidang: String(src.bidang ?? m.bidang),
      termLabel: String(src.termLabel ?? m.termLabel),
      sortOrder: Number(src.sortOrder ?? m.sortOrder ?? 50),
      shortBio: String(src.shortBio ?? m.shortBio ?? ''),
      photoFileId: String(src.photoFileId ?? m.photoFileId ?? ''),
      photoWidth: Number(src.photoWidth ?? m.photoWidth ?? 0),
      photoHeight: Number(src.photoHeight ?? m.photoHeight ?? 0),
      photoPreviewUrl: src.photoFileId
        ? `/api/org-board/photo/preview/${encodeURIComponent(String(src.photoFileId))}`
        : m.photoPreviewUrl || '',
      photoCropMeta: null,
    });
    setPersonnelQuery('');
    setFormOpen(true);
  };

  const handleSaveForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.provinceCode) {
      notify('Pilih provinsi wilayah kepengurusan terlebih dahulu.', 'error');
      return;
    }
    setSavingForm(true);
    try {
      const payload = {
        provinceCode: form.provinceCode,
        personnelId: form.personnelId || null,
        fullName: form.fullName.trim(),
        positionRole: form.positionRole,
        positionTitle: form.positionTitle.trim(),
        bidang: form.bidang.trim(),
        termLabel: form.termLabel.trim(),
        sortOrder: Number(form.sortOrder) || 50,
        shortBio: form.shortBio.trim(),
        photoFileId: form.photoFileId || null,
        photoWidth: form.photoWidth,
        photoHeight: form.photoHeight,
        photoCropMeta: form.photoCropMeta,
      };
      if (editingMember) {
        const res = await apiPatch<{ staged?: boolean }>(`/api/org-board/members/${encodeURIComponent(editingMember.id)}`, payload);
        notify(
          res.staged
            ? 'Rancangan perubahan disimpan. Data yang sudah terbit tetap tampil di publik sampai pengajuan perubahan disetujui Nasional.'
            : 'Draf data pengurus wilayah berhasil diperbarui.',
          'success'
        );
      } else {
        await apiPost('/api/org-board/members', payload);
        notify('Draf pengurus wilayah baru berhasil ditambahkan.', 'success');
      }
      setFormOpen(false);
      await loadMembers();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menyimpan data pengurus wilayah.', 'error');
    } finally {
      setSavingForm(false);
    }
  };

  const handleSubmitToNational = async (m: BoardMemberItem) => {
    try {
      await apiPost(`/api/org-board/members/${encodeURIComponent(m.id)}/submit`, {
        note: m.hasPendingRevision ? 'Mengajukan pembaruan data pengurus wilayah untuk persetujuan Nasional' : 'Mengajukan pengesahan pengurus wilayah ke Nasional',
      });
      notify(`Pengajuan ${m.fullName} berhasil dikirim ke tim Nasional untuk peninjauan.`, 'success');
      await loadMembers();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mengajukan pengurus ke Nasional.', 'error');
    }
  };

  const handleReviewSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reviewTarget) return;
    if (reviewAction === 'revision' && !reviewReason.trim()) {
      notify('Alasan revisi wajib diisi saat mengembalikan pengajuan ke Korwil.', 'error');
      return;
    }
    setSubmittingReview(true);
    try {
      await apiPost(`/api/org-board/members/${encodeURIComponent(reviewTarget.id)}/review`, {
        action: reviewAction,
        note: reviewNote.trim(),
        revisionReason: reviewAction === 'revision' ? reviewReason.trim() : undefined,
      });
      notify(`Status pengajuan ${reviewTarget.fullName} berhasil diperbarui.`, 'success');
      setReviewTarget(null);
      setReviewNote('');
      setReviewReason('');
      await loadMembers();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memproses tinjauan Nasional.', 'error');
    } finally {
      setSubmittingReview(false);
    }
  };

  const openHistoryModal = async (m: BoardMemberItem) => {
    setHistoryTarget(m);
    setHistoryLoading(true);
    try {
      const res = await apiGet<{ revisions: Record<string, unknown>[]; submissions: Record<string, unknown>[] }>(
        `/api/org-board/members/${encodeURIComponent(m.id)}/revisions`
      );
      setRevisions(res.revisions || []);
      setSubmissions(res.submissions || []);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memuat riwayat revisi.', 'error');
    } finally {
      setHistoryLoading(false);
    }
  };

  const activeChapter = chapters.find((c) => c.province_code === (scopeProvinceCode || selectedProvince));

  const visibleMembers = members.filter((m) => {
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase();
    return (
      m.fullName.toLowerCase().includes(q) ||
      m.positionTitle.toLowerCase().includes(q) ||
      m.provinceName.toLowerCase().includes(q) ||
      m.bidang.toLowerCase().includes(q)
    );
  });

  const stats = {
    total: members.length,
    published: members.filter((m) => m.isPublished).length,
    pendingReview: members.filter((m) => ['diajukan_korwil', 'diajukan_ulang', 'ditinjau_nasional'].includes(m.approvalStatus) || m.hasPendingRevision).length,
    needsRevision: members.filter((m) => m.approvalStatus === 'revisi').length,
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <Users className="w-6 h-6 text-[#0284C7]" /> Tata Kelola Pengurus Wilayah &amp; Korwil
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Pengajuan pengurus provinsi berbasis foto resmi 3:4 dengan pengesahan berjenjang oleh Pengurus Nasional &amp; Super Admin.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={openCreateForm}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white text-xs font-semibold"
          >
            <Plus className="w-4 h-4" /> Tambah Pengurus Wilayah
          </button>
        </div>
      </div>

      {/* Province Scope Banner for Korwil */}
      {scopeProvinceCode && (
        <div className="rounded-2xl border border-sky-200 dark:border-sky-800 bg-sky-50/80 dark:bg-sky-950/30 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2.5 text-slate-800 dark:text-slate-100">
            <MapPin className="w-4 h-4 text-[#0284C7] shrink-0" />
            <div>
              <p className="font-bold">
                Ruang Kerja Provinsi {activeChapter?.province_name || scopeProvinceCode}
              </p>
              <p className="text-[11px] text-slate-600 dark:text-slate-300">
                Akses Koordinator Wilayah dikunci ke wilayah penugasan Anda. Perubahan pada pengurus yang sudah tayang disimpan sebagai draf hingga disahkan Nasional.
              </p>
            </div>
          </div>
          <span className="font-mono text-[11px] font-semibold text-[#0284C7] tabular-nums">
            Kode Provinsi: {scopeProvinceCode}
          </span>
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <GlassCard className="p-4">
          <p className="text-[11px] font-semibold text-slate-500">Total Entri Terdata</p>
          <p className="font-display text-2xl font-bold text-slate-900 dark:text-white tabular-nums mt-1">{stats.total}</p>
        </GlassCard>
        <GlassCard className="p-4">
          <p className="text-[11px] font-semibold text-slate-500">Tayang di Direktori Publik</p>
          <p className="font-display text-2xl font-bold text-emerald-600 dark:text-emerald-400 tabular-nums mt-1">{stats.published}</p>
        </GlassCard>
        <GlassCard className="p-4">
          <p className="text-[11px] font-semibold text-slate-500">Menunggu Tinjauan Nasional</p>
          <p className="font-display text-2xl font-bold text-[#0284C7] tabular-nums mt-1">{stats.pendingReview}</p>
        </GlassCard>
        <GlassCard className="p-4">
          <p className="text-[11px] font-semibold text-slate-500">Dikembalikan untuk Revisi</p>
          <p className="font-display text-2xl font-bold text-amber-600 dark:text-amber-400 tabular-nums mt-1">{stats.needsRevision}</p>
        </GlassCard>
      </div>

      {/* Filters */}
      <GlassCard className="p-4 space-y-3">
        <div className="flex flex-wrap items-center gap-3">
          {!scopeProvinceCode && (
            <div className="min-w-[230px]">
              <label className="block text-[11px] font-semibold text-slate-500 mb-1">Filter Provinsi (38 Provinsi)</label>
              <select
                value={selectedProvince}
                onChange={(e) => setSelectedProvince(e.target.value)}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-semibold"
              >
                <option value="">Semua Provinsi Nasional</option>
                {chapters.map((c) => (
                  <option key={c.province_code} value={c.province_code}>
                    {c.province_code} — {c.province_name} ({c.published_members_count} tayang)
                  </option>
                ))}
              </select>
            </div>
          )}
          <div className="flex-1 min-w-[220px]">
            <label className="block text-[11px] font-semibold text-slate-500 mb-1">Cari Nama / Jabatan / Bidang</label>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Cari pengurus wilayah..."
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 pl-9 pr-3 py-2 text-xs"
              />
            </div>
          </div>
        </div>

        {/* Status Underline Tabs */}
        <div className="flex items-center overflow-x-auto border-b border-slate-200 dark:border-slate-800 gap-4 pt-1">
          {STATUS_FILTERS.map((st) => (
            <button
              key={st.key}
              type="button"
              onClick={() => setStatusFilter(st.key)}
              className={`pb-2.5 text-xs font-semibold whitespace-nowrap border-b-2 transition-colors ${
                statusFilter === st.key
                  ? 'border-[#0284C7] text-[#0284C7]'
                  : 'border-transparent text-slate-500 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              {st.label}
            </button>
          ))}
        </div>
      </GlassCard>

      {/* Inline Create / Edit Drawer Form */}
      {formOpen && (
        <GlassCard className="p-5 border-2 border-[#0284C7]/40 space-y-4">
          <div className="flex items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                {editingMember ? `Ubah Data Pengurus — ${editingMember.fullName}` : 'Tambah Pengurus Wilayah Baru'}
              </h2>
              {editingMember?.isPublished && (
                <p className="text-[11px] text-amber-700 dark:text-amber-300 font-semibold mt-0.5">
                  Perhatian: Pengurus ini sedang tayang di Direktori Publik. Perubahan akan disimpan sebagai usulan perubahan bertahap hingga disetujui Nasional.
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={() => setFormOpen(false)}
              className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700"
              aria-label="Tutup formulir pengurus wilayah"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <form onSubmit={handleSaveForm} className="space-y-4 text-xs">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {!scopeProvinceCode && (
                <div>
                  <label className="block font-semibold mb-1">Provinsi Wilayah *</label>
                  <select
                    required
                    disabled={Boolean(editingMember)}
                    value={form.provinceCode}
                    onChange={(e) => setForm({ ...form, provinceCode: e.target.value })}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm disabled:opacity-60"
                  >
                    <option value="">Pilih provinsi...</option>
                    {chapters.map((c) => (
                      <option key={c.province_code} value={c.province_code}>
                        {c.province_code} — {c.province_name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <label className="block font-semibold mb-1">Tautkan Personel Terdaftar (Opsional)</label>
                <input
                  value={personnelQuery}
                  onChange={(e) => setPersonnelQuery(e.target.value)}
                  placeholder="Cari nama atau NIA personel untuk mengisi otomatis..."
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs mb-1.5"
                />
                <select
                  value={form.personnelId}
                  onChange={(e) => {
                    const p = personnelOptions.find((item) => item.id === e.target.value);
                    setForm({
                      ...form,
                      personnelId: e.target.value,
                      fullName: p ? p.fullName : form.fullName,
                      positionTitle: p?.positionTitle ? p.positionTitle : form.positionTitle,
                    });
                  }}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                >
                  <option value="">— Entri Manual / Tanpa Tautan Personel —</option>
                  {personnelOptions.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.memberNumber} — {p.fullName} ({p.schoolName || p.roleCode})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div>
                <label className="block font-semibold mb-1">Nama Lengkap Resmi *</label>
                <input
                  required
                  minLength={3}
                  value={form.fullName}
                  onChange={(e) => setForm({ ...form, fullName: e.target.value })}
                  placeholder="Contoh: Nadia Larasati"
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Tingkat Peran Struktural *</label>
                <select
                  value={form.positionRole}
                  onChange={(e) => setForm({ ...form, positionRole: e.target.value })}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                >
                  {POSITION_ROLE_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">Nama Jabatan Spesifik *</label>
                <input
                  required
                  minLength={3}
                  value={form.positionTitle}
                  onChange={(e) => setForm({ ...form, positionTitle: e.target.value })}
                  placeholder="Koordinator Wilayah Provinsi..."
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div>
                <label className="block font-semibold mb-1">Bidang *</label>
                <select
                  value={form.bidang}
                  onChange={(e) => setForm({ ...form, bidang: e.target.value })}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                >
                  {OFFICIAL_BIDANGS.map((b) => (
                    <option key={b.code} value={b.id}>
                      {b.id}
                    </option>
                  ))}
                  <option value="Pimpinan Wilayah">Pimpinan Wilayah</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">Periode Kepengurusan</label>
                <input
                  value={form.termLabel}
                  onChange={(e) => setForm({ ...form, termLabel: e.target.value })}
                  placeholder="2026–2027"
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Urutan Tampil (1 = Teratas)</label>
                <input
                  type="number"
                  min={1}
                  max={999}
                  value={form.sortOrder}
                  onChange={(e) => setForm({ ...form, sortOrder: Number(e.target.value) || 50 })}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm tabular-nums"
                />
              </div>
            </div>

            <div>
              <label className="block font-semibold mb-1">Profil Singkat Publik (Maks 400 karakter, tanpa data pribadi sensitif)</label>
              <textarea
                rows={2}
                maxLength={400}
                value={form.shortBio}
                onChange={(e) => setForm({ ...form, shortBio: e.target.value })}
                placeholder="Ringkasan mandat kerja sama budaya, pendidikan, atau pengabdian pelajar di provinsi..."
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
              />
            </div>

            {/* Embedded 3:4 Portrait Cropper */}
            <FormalPhotoCropper
              currentPreviewUrl={form.photoPreviewUrl}
              subjectName={form.fullName}
              subjectRoleTitle={form.positionTitle}
              subjectProvince={chapters.find((c) => c.province_code === form.provinceCode)?.province_name || ''}
              onUploaded={(res) => {
                setForm((prev) => ({
                  ...prev,
                  photoFileId: res.fileId,
                  photoWidth: res.width,
                  photoHeight: res.height,
                  photoPreviewUrl: res.previewUrl,
                  photoCropMeta: res.meta,
                }));
                notify('Pas-foto 3:4 berhasil disimpan pada draf pengurus.', 'success');
              }}
            />

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-200 dark:border-slate-800">
              <p className="text-[11px] text-slate-500">
                {form.photoFileId ? (
                  <span className="text-emerald-600 dark:text-emerald-400 font-semibold">
                    Foto resmi 3:4 terlampir ({form.photoWidth}×{form.photoHeight} px) — siap diajukan ke Nasional.
                  </span>
                ) : (
                  <span className="text-amber-600 dark:text-amber-400 font-semibold">
                    Catatan: Draf boleh disimpan tanpa foto, tetapi unggah pas-foto 3:4 wajib dilakukan sebelum mengajukan ke Nasional.
                  </span>
                )}
              </p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setFormOpen(false)}
                  className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 font-semibold"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={savingForm}
                  className="px-5 py-2 rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white font-semibold disabled:opacity-50"
                >
                  {savingForm ? 'Menyimpan...' : editingMember ? 'Simpan Perubahan' : 'Simpan sebagai Draf'}
                </button>
              </div>
            </div>
          </form>
        </GlassCard>
      )}

      {/* Board Members List */}
      {loading ? (
        <LoadingSkeleton rows={5} />
      ) : visibleMembers.length === 0 ? (
        <EmptyState
          title="Belum ada data pengurus wilayah pada filter ini"
          description="Tambahkan susunan Koordinator Wilayah dan pengurus bidang untuk diverifikasi Nasional sebelum tayang di Direktori Publik."
          actionLabel="+ Tambah Pengurus Wilayah"
          onAction={openCreateForm}
        />
      ) : (
        <div className="space-y-3">
          {visibleMembers.map((m) => {
            const ind = mapApprovalToIndicator(m.approvalStatus);
            const canSubmit = !m.isPublished
              ? ['draf', 'revisi'].includes(m.approvalStatus)
              : m.hasPendingRevision;

            return (
              <GlassCard key={m.id} className="p-4 sm:p-5 space-y-3">
                <div className="flex flex-col md:flex-row md:items-start justify-between gap-4">
                  <div className="flex items-start gap-4 min-w-0">
                    <div className="w-[66px] h-[88px] rounded-xl overflow-hidden border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 shrink-0">
                      {m.photoPreviewUrl ? (
                        <img
                          src={apiUrl(m.photoPreviewUrl)}
                          alt={m.fullName}
                          className="w-full h-full object-cover object-top"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center text-[10px] text-slate-400 text-center p-1">
                          Tanpa Foto
                        </div>
                      )}
                    </div>

                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-base font-bold text-slate-900 dark:text-white">{m.fullName}</h3>
                        <StatusIndicator status={ind.status} customLabel={ind.label} />
                        {m.hasPendingRevision && (
                          <span className="px-2 py-0.5 rounded bg-amber-100 dark:bg-amber-900/40 text-amber-800 dark:text-amber-300 text-[11px] font-semibold">
                            Ada Usulan Perubahan Tertunda
                          </span>
                        )}
                      </div>
                      <p className="text-xs font-semibold text-[#0284C7]">
                        {m.positionTitle} · {m.bidang}
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        Provinsi {m.provinceName} ({m.provinceCode}) · Periode {m.termLabel} · Urutan #{m.sortOrder}
                        {m.linkedMemberNumber ? ` · NIA ${m.linkedMemberNumber}` : ''}
                      </p>
                      {m.shortBio && (
                        <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-2 pt-0.5">{m.shortBio}</p>
                      )}
                    </div>
                  </div>

                  {/* Actions */}
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => openEditForm(m)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:border-[#0284C7]"
                    >
                      <Edit3 className="w-3.5 h-3.5" /> Ubah
                    </button>

                    {canSubmit && (
                      <button
                        type="button"
                        onClick={() => handleSubmitToNational(m)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#0284C7] hover:bg-[#0369A1] text-white text-xs font-semibold"
                      >
                        <Send className="w-3.5 h-3.5" /> Ajukan ke Nasional
                      </button>
                    )}

                    {isNationalReviewer && (
                      <button
                        type="button"
                        onClick={() => {
                          setReviewTarget(m);
                          setReviewAction(m.hasPendingRevision || ['diajukan_korwil', 'diajukan_ulang', 'ditinjau_nasional', 'disetujui'].includes(m.approvalStatus) ? 'publish' : 'review_start');
                          setReviewNote('');
                          setReviewReason('');
                        }}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#0B1F3A] dark:bg-emerald-600 text-white text-xs font-semibold"
                      >
                        <ShieldCheck className="w-3.5 h-3.5" /> Tinjau &amp; Sahkan
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => openHistoryModal(m)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold"
                    >
                      <History className="w-3.5 h-3.5 text-slate-500" /> Riwayat
                    </button>
                  </div>
                </div>

                {/* Revision Note Alert */}
                {m.revisionReason && (
                  <div className="rounded-xl border border-rose-200 dark:border-rose-900 bg-rose-50/70 dark:bg-rose-950/30 p-3 flex items-start gap-2 text-xs text-rose-800 dark:text-rose-200">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <div>
                      <p className="font-bold">Catatan Revisi Nasional ({m.reviewedByName || 'Tim Nasional'}):</p>
                      <p>{m.revisionReason}</p>
                    </div>
                  </div>
                )}

                {/* Staged Diff Comparison Panel (shown whenever hasPendingRevision is true) */}
                {m.hasPendingRevision && m.pendingChanges && (
                  <div className="rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50/60 dark:bg-amber-950/20 p-3.5 space-y-2 text-xs">
                    <p className="font-bold text-amber-900 dark:text-amber-200 flex items-center gap-1.5">
                      <Clock className="w-3.5 h-3.5" /> Perbandingan Data Publik Aktif vs Usulan Perubahan
                    </p>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-[11px]">
                      <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-2.5 space-y-1">
                        <p className="font-bold text-slate-500 uppercase tracking-wider text-[10px]">Versi Publik Saat Ini</p>
                        <p><strong>Nama:</strong> {m.fullName}</p>
                        <p><strong>Jabatan:</strong> {m.positionTitle}</p>
                        <p><strong>Bidang:</strong> {m.bidang}</p>
                        <p><strong>Periode:</strong> {m.termLabel}</p>
                      </div>
                      <div className="rounded-lg border border-amber-300 dark:border-amber-800 bg-white dark:bg-slate-900 p-2.5 space-y-1">
                        <p className="font-bold text-amber-700 dark:text-amber-300 uppercase tracking-wider text-[10px]">Usulan Perubahan Menunggu Pengesahan</p>
                        <p><strong>Nama:</strong> {String(m.pendingChanges.fullName || m.fullName)}</p>
                        <p><strong>Jabatan:</strong> {String(m.pendingChanges.positionTitle || m.positionTitle)}</p>
                        <p><strong>Bidang:</strong> {String(m.pendingChanges.bidang || m.bidang)}</p>
                        <p><strong>Periode:</strong> {String(m.pendingChanges.termLabel || m.termLabel)}</p>
                      </div>
                    </div>
                  </div>
                )}
              </GlassCard>
            );
          })}
        </div>
      )}

      {/* National Review Modal */}
      <Modal
        open={Boolean(reviewTarget)}
        onClose={() => setReviewTarget(null)}
        title={`Tinjauan & Pengesahan Nasional — ${reviewTarget?.fullName || ''}`}
        maxWidth="max-w-lg"
      >
        {reviewTarget && (
          <form onSubmit={handleReviewSubmit} className="space-y-4 text-xs">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 p-3 space-y-1">
              <p className="font-bold text-slate-900 dark:text-white">{reviewTarget.positionTitle}</p>
              <p className="text-slate-500">
                Provinsi {reviewTarget.provinceName} · Status saat ini: <strong>{reviewTarget.approvalStatus}</strong>
              </p>
            </div>

            <div>
              <label className="block font-semibold mb-1.5">Keputusan Tinjauan Nasional *</label>
              <div className="grid grid-cols-1 gap-2">
                {[
                  { id: 'review_start' as const, label: 'Mulai Tinjau (Tandai Ditinjau Nasional)', desc: 'Pengajuan sedang diperiksa tim Nasional.' },
                  { id: 'approve' as const, label: 'Setujui Administratif (Belum Tayang)', desc: 'Data disetujui dan siap dipublikasikan kapan saja.' },
                  { id: 'publish' as const, label: 'Sahkan & Publikasikan ke Direktori Publik', desc: 'Langsung tayang pada /direktori & API Publik (menggabungkan usulan revisi tertunda).' },
                  { id: 'revision' as const, label: 'Kembalikan ke Korwil untuk Revisi', desc: 'Meminta Korwil memperbaiki data atau foto resmi.' },
                  { id: 'archive' as const, label: 'Arsipkan & Turunkan dari Direktori Publik', desc: 'Menghapus entri dari direktori publik aktif dengan tetap menyimpan audit.' },
                ].map((opt) => (
                  <label
                    key={opt.id}
                    className={`flex items-start gap-2.5 rounded-xl border p-3 cursor-pointer ${
                      reviewAction === opt.id
                        ? 'border-[#0284C7] bg-sky-50/70 dark:bg-sky-950/30'
                        : 'border-slate-200 dark:border-slate-800'
                    }`}
                  >
                    <input
                      type="radio"
                      name="reviewAction"
                      checked={reviewAction === opt.id}
                      onChange={() => setReviewAction(opt.id)}
                      className="mt-0.5"
                    />
                    <div>
                      <p className="font-bold text-slate-900 dark:text-white">{opt.label}</p>
                      <p className="text-[11px] text-slate-500">{opt.desc}</p>
                    </div>
                  </label>
                ))}
              </div>
            </div>

            {reviewAction === 'revision' && (
              <div>
                <label className="block font-semibold mb-1 text-rose-600">Alasan Revisi (Wajib Dikirim ke Korwil) *</label>
                <textarea
                  required
                  rows={3}
                  value={reviewReason}
                  onChange={(e) => setReviewReason(e.target.value)}
                  placeholder="Contoh: Mohon unggah ulang pas-foto dengan pencahayaan wajah lebih jelas dan lengkapi jabatan bidang..."
                  className="w-full rounded-xl border border-rose-300 dark:border-rose-800 bg-white dark:bg-slate-950 px-3 py-2"
                />
              </div>
            )}

            <div>
              <label className="block font-semibold mb-1">Catatan Audit Tinjauan (Opsional)</label>
              <input
                value={reviewNote}
                onChange={(e) => setReviewNote(e.target.value)}
                placeholder="Catatan internal pengesahan..."
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setReviewTarget(null)}
                className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 font-semibold"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={submittingReview}
                className="px-4 py-2 rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white font-semibold disabled:opacity-50"
              >
                {submittingReview ? 'Memproses...' : 'Terapkan Keputusan'}
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* Revisions & Submissions History Modal */}
      <Modal
        open={Boolean(historyTarget)}
        onClose={() => setHistoryTarget(null)}
        title={`Riwayat Pengajuan & Audit — ${historyTarget?.fullName || ''}`}
        maxWidth="max-w-2xl"
      >
        {historyLoading ? (
          <LoadingSkeleton rows={4} />
        ) : (
          <div className="space-y-4 text-xs">
            <div className="space-y-2">
              <p className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                <FileCheck2 className="w-4 h-4 text-[#0284C7]" /> Log Pengajuan ({submissions.length})
              </p>
              {submissions.length === 0 ? (
                <p className="text-slate-500">Belum ada pengajuan ke Nasional.</p>
              ) : (
                <div className="divide-y divide-slate-200 dark:divide-slate-800 rounded-xl border border-slate-200 dark:border-slate-800 px-3">
                  {submissions.map((s) => (
                    <div key={String(s.id)} className="py-2.5 flex items-start justify-between gap-3">
                      <div>
                        <p className="font-bold text-slate-900 dark:text-white">
                          {String(s.submission_type).replace(/_/g, ' ').toUpperCase()} · Status: {String(s.status)}
                        </p>
                        <p className="text-slate-500">
                          Pengaju: {String(s.submitted_by_name)} {s.note ? `· ${String(s.note)}` : ''}
                        </p>
                        {Boolean(s.revision_reason) && (
                          <p className="text-rose-600 mt-0.5">Alasan Revisi: {String(s.revision_reason)}</p>
                        )}
                      </div>
                      <span className="font-mono text-[11px] text-slate-400 tabular-nums shrink-0">
                        {formatTanggalIndonesia(String(s.created_at), true)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="space-y-2">
              <p className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                <History className="w-4 h-4 text-[#0284C7]" /> Jejak Perubahan Status &amp; Data ({revisions.length})
              </p>
              {revisions.length === 0 ? (
                <p className="text-slate-500">Belum ada riwayat perubahan.</p>
              ) : (
                <div className="divide-y divide-slate-200 dark:divide-slate-800 max-h-64 overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-800 px-3">
                  {revisions.map((r) => (
                    <div key={String(r.id)} className="py-2.5 flex items-start justify-between gap-3">
                      <div>
                        <p className="font-semibold text-slate-900 dark:text-white">
                          {String(r.from_status)} → {String(r.to_status)}
                        </p>
                        <p className="text-slate-500">
                          Oleh {String(r.actor_name)} ({String(r.actor_role)}) {r.note ? `· ${String(r.note)}` : ''}
                        </p>
                      </div>
                      <span className="font-mono text-[11px] text-slate-400 tabular-nums shrink-0">
                        {formatTanggalIndonesia(String(r.created_at), true)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
