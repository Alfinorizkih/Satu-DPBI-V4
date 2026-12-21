import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  ExternalLink,
  Eye,
  FileArchive,
  FileText,
  History,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Upload,
} from 'lucide-react';
import { apiDelete, apiGet, apiPatch, apiPost, apiPostFormData, apiUrl } from '../../lib/api';
import { useAuth } from '../../context/AuthContext';
import { INDONESIA_PROVINCES } from '../../lib/provinces';
import { formatTanggalIndonesia, ROLE_LABELS } from '../../lib/rbac';
import { ConfirmDialog, GlassCard, LoadingSkeleton, Modal, StatusIndicator } from '../ui';
import type { BatchRecord, PersonnelRecord, RoleCode } from '../../lib/types';

interface DocCenterItem {
  id: string;
  personnelId: string;
  fullName: string;
  email: string;
  displayCode: string;
  codeKind: string;
  referenceNumber: string;
  roleCode: string;
  provinceCode: string;
  provinceName: string;
  batchId: string;
  batchName: string;
  docKey: string;
  label: string;
  sourceType: string;
  fileId: string | null;
  fileName: string | null;
  mimeType: string | null;
  sizeBytes: number;
  driveUrl: string | null;
  verificationStatus: string;
  verificationNote: string | null;
  revisionRequestedReason: string | null;
  verifiedBy: string | null;
  verifiedAt: string | null;
  versionNumber: number;
  expiresAt: string | null;
  expiryState: 'none' | 'valid' | 'expiring_soon' | 'expired';
  createdAt: string;
  updatedAt: string;
}

interface ExtendedRequirementItem {
  id: string;
  roleCode: string;
  docKey: string;
  label: string;
  category: string;
  isRequired: boolean;
  maxSizeMb: number;
  allowedExtensions: string;
  hasExpiry: boolean;
  expiresDays: number | null;
}

interface StagedBulkItem {
  entryKey: string;
  fileName: string;
  ext: string;
  mimeType: string;
  sizeBytes: number;
  matchedPersonnelId: string | null;
  matchedPersonnelName: string | null;
  matchedRoleCode: string | null;
  docKeyHint: string;
  matchBy: string;
}

export function PersonnelDocumentCenterPanel({
  batches,
  personnel,
  onReloadParent,
}: {
  batches: BatchRecord[];
  personnel: PersonnelRecord[];
  onReloadParent: () => void;
}) {
  const { user, can, notify } = useAuth();
  const isNationalManager = ['super_admin', 'wakil_super_admin', 'sekretariat_nasional'].includes(user?.role || '');

  const [loading, setLoading] = useState(true);
  const [docs, setDocs] = useState<DocCenterItem[]>([]);
  const [summary, setSummary] = useState({ total: 0, menunggu: 0, terverifikasi: 0, revisi: 0, kedaluwarsa: 0 });
  const [requirements, setRequirements] = useState<ExtendedRequirementItem[]>([]);

  const [q, setQ] = useState('');
  const [batchFilter, setBatchFilter] = useState('');
  const [provFilter, setProvFilter] = useState('');
  const [roleFilter, setRoleFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [expiryFilter, setExpiryFilter] = useState('all');

  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkStatus, setBulkStatus] = useState<'terverifikasi' | 'perlu_revisi' | 'ditolak'>('terverifikasi');
  const [bulkNote, setBulkNote] = useState('');
  const [bulkVerifying, setBulkVerifying] = useState(false);

  const [previewDoc, setPreviewDoc] = useState<DocCenterItem | null>(null);
  const [historyTarget, setHistoryTarget] = useState<DocCenterItem | null>(null);
  const [versions, setVersions] = useState<
    Array<{
      id: string;
      versionNumber: number;
      sourceType: string;
      fileId: string | null;
      fileName: string;
      driveUrl: string;
      uploadedByName: string;
      note: string;
      createdAt: string;
    }>
  >([]);
  const [loadingVersions, setLoadingVersions] = useState(false);

  // Bulk Upload / ZIP modal
  const [uploadOpen, setUploadOpen] = useState(false);
  const [uploadingMatch, setUploadingMatch] = useState(false);
  const [committingUpload, setCommittingUpload] = useState(false);
  const [stagedBatch, setStagedBatch] = useState<{
    stagingToken: string;
    sourceMode: string;
    totalFiles: number;
    matchedCount: number;
    unmatchedCount: number;
    rejectedEntries: Array<{ fileName: string; reason: string }>;
    items: StagedBulkItem[];
  } | null>(null);
  const [mappingOverrides, setMappingOverrides] = useState<Record<string, { personnelId: string; docKey: string }>>({});

  // Unlimited Document Types Manager
  const [reqOpen, setReqOpen] = useState(false);
  const [reqForm, setReqForm] = useState({
    roleCode: 'duta' as RoleCode,
    label: '',
    docKey: '',
    description: '',
    category: 'identitas',
    maxSizeMb: 15,
    allowedExtensions: 'pdf,jpg,jpeg,png,docx',
    isRequired: true,
    allowDriveLink: true,
    hasExpiry: false,
    expiresDays: 365,
  });
  const [savingReq, setSavingReq] = useState(false);
  const [deleteImpactTarget, setDeleteImpactTarget] = useState<{
    id: string;
    label: string;
    warning: string;
    existingUploadsCount: number;
  } | null>(null);

  const loadDocs = async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (q.trim()) qs.set('q', q.trim());
      if (batchFilter) qs.set('batchId', batchFilter);
      if (provFilter) qs.set('provinceCode', provFilter);
      if (roleFilter) qs.set('roleCode', roleFilter);
      if (statusFilter) qs.set('status', statusFilter);
      if (expiryFilter !== 'all') qs.set('expiryFilter', expiryFilter);
      const res = await apiGet<{
        documents: DocCenterItem[];
        summary: typeof summary;
        requirements: ExtendedRequirementItem[];
      }>(`/api/personnel-documents?${qs.toString()}`);
      setDocs(res.documents || []);
      setSummary(res.summary || { total: 0, menunggu: 0, terverifikasi: 0, revisi: 0, kedaluwarsa: 0 });
      setRequirements(res.requirements || []);
      setSelectedIds([]);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memuat Pusat Dokumen Personalia.', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadDocs();
  }, [batchFilter, provFilter, roleFilter, statusFilter, expiryFilter]);

  const openHistory = async (doc: DocCenterItem) => {
    setHistoryTarget(doc);
    setLoadingVersions(true);
    try {
      const res = await apiGet<{ versions: typeof versions }>(`/api/personnel-documents/${encodeURIComponent(doc.id)}/history`);
      setVersions(res.versions || []);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memuat riwayat versi dokumen.', 'error');
    } finally {
      setLoadingVersions(false);
    }
  };

  const handleBulkVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    if (selectedIds.length === 0) {
      notify('Pilih minimal 1 dokumen terlebih dahulu.', 'warning');
      return;
    }
    if ((bulkStatus === 'perlu_revisi' || bulkStatus === 'ditolak') && bulkNote.trim().length < 4) {
      notify('Catatan wajib diisi minimal 4 karakter untuk status Revisi / Tolak.', 'warning');
      return;
    }
    setBulkVerifying(true);
    try {
      const res = await apiPost<{ ok: boolean; updatedCount: number; affectedPersonnelCount: number }>(
        '/api/personnel-documents/bulk-verify',
        {
          docIds: selectedIds,
          status: bulkStatus,
          note: bulkNote.trim(),
        }
      );
      notify(
        `${res.updatedCount} dokumen diperbarui (${res.affectedPersonnelCount} profil personel ikut disinkronkan).`,
        'success'
      );
      setBulkNote('');
      await loadDocs();
      onReloadParent();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal melakukan verifikasi massal.', 'error');
    } finally {
      setBulkVerifying(false);
    }
  };

  const handleBulkFilesSelected = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setUploadingMatch(true);
    try {
      const fd = new FormData();
      for (const f of Array.from(files)) {
        fd.append('files', f);
      }
      const res = await apiPostFormData<NonNullable<typeof stagedBatch>>('/api/personnel-documents/bulk-upload-match', fd);
      setStagedBatch(res);
      const initOverrides: Record<string, { personnelId: string; docKey: string }> = {};
      for (const item of res.items) {
        initOverrides[item.entryKey] = {
          personnelId: item.matchedPersonnelId || '',
          docKey: item.docKeyHint || 'dokumenPendukung',
        };
      }
      setMappingOverrides(initOverrides);
      notify(`${res.totalFiles} berkas dipindai: ${res.matchedCount} cocok otomatis, ${res.unmatchedCount} perlu pilih manual.`, 'info');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memproses berkas / arsip ZIP.', 'error');
    } finally {
      setUploadingMatch(false);
    }
  };

  const handleCommitBulkUpload = async () => {
    if (!stagedBatch) return;
    const mappings = stagedBatch.items
      .map((item) => {
        const ov = mappingOverrides[item.entryKey];
        return {
          entryKey: item.entryKey,
          personnelId: ov?.personnelId || item.matchedPersonnelId || '',
          docKey: ov?.docKey || item.docKeyHint || 'dokumenPendukung',
        };
      })
      .filter((m) => Boolean(m.personnelId));

    if (mappings.length === 0) {
      notify('Pasangkan minimal 1 berkas ke personel sebelum menyimpan.', 'warning');
      return;
    }

    setCommittingUpload(true);
    try {
      const res = await apiPost<{ ok: boolean; committedCount: number; affectedPersonnelCount: number }>(
        '/api/personnel-documents/bulk-upload-commit',
        {
          stagingToken: stagedBatch.stagingToken,
          mappings,
        }
      );
      notify(`${res.committedCount} dokumen berhasil disimpan ke ${res.affectedPersonnelCount} personel.`, 'success');
      setUploadOpen(false);
      setStagedBatch(null);
      await loadDocs();
      onReloadParent();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menyimpan berkas unggah massal.', 'error');
    } finally {
      setCommittingUpload(false);
    }
  };

  const handleCreateRequirement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (reqForm.label.trim().length < 2) {
      notify('Nama jenis dokumen minimal 2 karakter.', 'warning');
      return;
    }
    setSavingReq(true);
    try {
      await apiPost('/api/role-document-requirements', reqForm);
      notify('Jenis dokumen baru berhasil ditambahkan.', 'success');
      setReqForm({ ...reqForm, label: '', docKey: '', description: '' });
      await loadDocs();
      onReloadParent();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menambah jenis dokumen.', 'error');
    } finally {
      setSavingReq(false);
    }
  };

  const handleInspectDeleteRequirement = async (reqItem: ExtendedRequirementItem) => {
    try {
      const impact = await apiGet<{ id: string; label: string; warning: string; existingUploadsCount: number }>(
        `/api/role-document-requirements/${encodeURIComponent(reqItem.id)}/impact`
      );
      setDeleteImpactTarget(impact);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memeriksa dampak penghapusan.', 'error');
    }
  };

  const handleConfirmDeleteRequirement = async () => {
    if (!deleteImpactTarget) return;
    try {
      const res = await apiDelete<{ ok: boolean; preservedUploadedDocuments: number }>(
        `/api/role-document-requirements/${encodeURIComponent(deleteImpactTarget.id)}`
      );
      notify(
        `Aturan dokumen "${deleteImpactTarget.label}" dihapus. ${res.preservedUploadedDocuments} berkas historis tetap tersimpan aman.`,
        'success'
      );
      setDeleteImpactTarget(null);
      await loadDocs();
      onReloadParent();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menghapus aturan jenis dokumen.', 'error');
    }
  };

  return (
    <div className="space-y-4 text-xs">
      <GlassCard className="p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <FileText className="w-4 h-4 text-[#0284C7]" /> Pusat Dokumen Personalia Lintas Anggota
            </h2>
            <p className="text-slate-500 mt-0.5">
              Verifikasi dokumen lintas angkatan &amp; provinsi, unggah multi-file atau arsip ZIP otomatis, pantau masa berlaku, dan kelola jenis dokumen tanpa batas.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {can('personalia', 'edit') && (
              <button
                type="button"
                onClick={() => {
                  setStagedBatch(null);
                  setUploadOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white font-semibold"
              >
                <FileArchive className="w-3.5 h-3.5" /> Unggah Massal / ZIP
              </button>
            )}
            {isNationalManager && (
              <button
                type="button"
                onClick={() => setReqOpen((v) => !v)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 font-semibold hover:border-[#0284C7]"
              >
                <Plus className="w-3.5 h-3.5" /> Kelola Jenis Dokumen ({requirements.length})
              </button>
            )}
            <button
              type="button"
              onClick={() => void loadDocs()}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 font-semibold"
            >
              <RefreshCw className="w-3.5 h-3.5" /> Segarkan
            </button>
          </div>
        </div>

        {/* Summary KPI Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 tabular-nums">
          <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60">
            <p className="text-slate-500">Total Berkas</p>
            <p className="font-mono text-xl font-bold">{summary.total}</p>
          </div>
          <div className="p-3 rounded-xl bg-amber-50/70 dark:bg-amber-950/30">
            <p className="text-amber-700 dark:text-amber-300">Menunggu Review</p>
            <p className="font-mono text-xl font-bold">{summary.menunggu}</p>
          </div>
          <div className="p-3 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/30">
            <p className="text-emerald-700 dark:text-emerald-300">Terverifikasi Sah</p>
            <p className="font-mono text-xl font-bold">{summary.terverifikasi}</p>
          </div>
          <div className="p-3 rounded-xl bg-rose-50/70 dark:bg-rose-950/30">
            <p className="text-rose-700 dark:text-rose-300">Revisi / Ditolak</p>
            <p className="font-mono text-xl font-bold">{summary.revisi}</p>
          </div>
          <div className="p-3 rounded-xl bg-orange-50/70 dark:bg-orange-950/30">
            <p className="text-orange-700 dark:text-orange-300">Segera / Kedaluwarsa</p>
            <p className="font-mono text-xl font-bold">{summary.kedaluwarsa}</p>
          </div>
        </div>

        {/* Filter Bar */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5">
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void loadDocs();
            }}
            placeholder="Cari nama, ID, jenis, atau nama file..."
            className="lg:col-span-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
          />
          <select
            value={batchFilter}
            onChange={(e) => setBatchFilter(e.target.value)}
            className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2"
          >
            <option value="">Semua Angkatan</option>
            {batches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
          <select
            value={provFilter}
            onChange={(e) => setProvFilter(e.target.value)}
            className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2"
          >
            <option value="">Semua Provinsi</option>
            {INDONESIA_PROVINCES.map((pr) => (
              <option key={pr.code} value={pr.code}>
                {pr.name}
              </option>
            ))}
          </select>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2"
          >
            <option value="">Semua Status</option>
            <option value="menunggu_verifikasi">Menunggu Verifikasi</option>
            <option value="terverifikasi">Terverifikasi</option>
            <option value="perlu_revisi">Perlu Revisi</option>
            <option value="ditolak">Ditolak</option>
          </select>
          <select
            value={expiryFilter}
            onChange={(e) => setExpiryFilter(e.target.value)}
            className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2"
          >
            <option value="all">Semua Masa Berlaku</option>
            <option value="expiring_soon">Kedaluwarsa &le; 14 Hari</option>
            <option value="expired">Sudah Kedaluwarsa</option>
          </select>
        </div>

        {/* Bulk Verification Action Strip */}
        {can('personalia', 'edit') && selectedIds.length > 0 && (
          <form
            onSubmit={handleBulkVerify}
            className="flex flex-wrap items-center gap-2.5 p-3 rounded-xl border border-[#0284C7]/40 bg-sky-50/70 dark:bg-sky-950/30"
          >
            <span className="font-bold text-slate-900 dark:text-white">{selectedIds.length} dipilih</span>
            <select
              value={bulkStatus}
              onChange={(e) => setBulkStatus(e.target.value as typeof bulkStatus)}
              className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5"
            >
              <option value="terverifikasi">Setujui Massal (Terverifikasi)</option>
              <option value="perlu_revisi">Minta Revisi Massal</option>
              <option value="ditolak">Tolak Massal</option>
            </select>
            <input
              value={bulkNote}
              onChange={(e) => setBulkNote(e.target.value)}
              placeholder={
                bulkStatus === 'terverifikasi' ? 'Catatan pemeriksaan (opsional)' : 'Alasan revisi/tolak wajib diisi (min 4 karakter)'
              }
              className="flex-1 min-w-[200px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5"
            />
            <button
              type="submit"
              disabled={bulkVerifying}
              className="px-3.5 py-1.5 rounded-lg bg-[#0284C7] text-white font-semibold disabled:opacity-50"
            >
              {bulkVerifying ? 'Memproses...' : 'Terapkan Verifikasi Massal'}
            </button>
          </form>
        )}

        {/* Unlimited Document Types Manager */}
        {reqOpen && isNationalManager && (
          <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-sm text-slate-900 dark:text-white">
                Pengelola Jenis Dokumen Tanpa Batas (Per Peran)
              </h3>
              <button type="button" onClick={() => setReqOpen(false)} className="text-slate-500 font-semibold">
                Tutup
              </button>
            </div>
            <form onSubmit={handleCreateRequirement} className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 items-end">
              <div>
                <label className="block text-[11px] font-semibold mb-1">Peran Target</label>
                <select
                  value={reqForm.roleCode}
                  onChange={(e) => setReqForm({ ...reqForm, roleCode: e.target.value as RoleCode })}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5"
                >
                  {(['duta', 'koordinator_wilayah', 'pengurus_nasional', 'sekretariat_nasional', 'alumni'] as RoleCode[]).map((rc) => (
                    <option key={rc} value={rc}>
                      {ROLE_LABELS[rc]}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold mb-1">Nama Jenis Dokumen *</label>
                <input
                  required
                  value={reqForm.label}
                  onChange={(e) => setReqForm({ ...reqForm, label: e.target.value })}
                  placeholder="Contoh: Pakta Integritas 2026"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold mb-1">Kategori &amp; Ekstensi</label>
                <input
                  value={reqForm.allowedExtensions}
                  onChange={(e) => setReqForm({ ...reqForm, allowedExtensions: e.target.value })}
                  placeholder="pdf,jpg,png,docx"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 font-mono"
                />
              </div>
              <div className="flex items-center gap-2">
                <label className="inline-flex items-center gap-1 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={reqForm.isRequired}
                    onChange={(e) => setReqForm({ ...reqForm, isRequired: e.target.checked })}
                  />
                  <span>Wajib</span>
                </label>
                <label className="inline-flex items-center gap-1 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={reqForm.hasExpiry}
                    onChange={(e) => setReqForm({ ...reqForm, hasExpiry: e.target.checked })}
                  />
                  <span>Kadaluarsa</span>
                </label>
                <button
                  type="submit"
                  disabled={savingReq}
                  className="ml-auto px-3 py-1.5 rounded-lg bg-[#0284C7] text-white font-semibold disabled:opacity-50"
                >
                  {savingReq ? 'Menambah...' : 'Tambah'}
                </button>
              </div>
            </form>

            <div className="max-h-56 overflow-y-auto divide-y divide-slate-200 dark:divide-slate-800">
              {requirements.map((reqItem) => (
                <div key={reqItem.id} className="py-2 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="font-semibold text-slate-900 dark:text-white">
                      {reqItem.label}{' '}
                      <span className="font-mono text-[10px] text-slate-400">
                        ({ROLE_LABELS[reqItem.roleCode as RoleCode] || reqItem.roleCode} · {reqItem.docKey})
                      </span>
                    </p>
                    <p className="text-[11px] text-slate-500">
                      {reqItem.isRequired ? 'Wajib' : 'Opsional'} · Maks {reqItem.maxSizeMb} MB · {reqItem.allowedExtensions}
                      {reqItem.hasExpiry ? ` · Masa berlaku ${reqItem.expiresDays || 365} hari` : ''}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleInspectDeleteRequirement(reqItem)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-rose-200 text-rose-600 font-semibold hover:bg-rose-50 dark:hover:bg-rose-950/30"
                  >
                    <Trash2 className="w-3 h-3" /> Hapus Aturan
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Documents Registry Table */}
        {loading ? (
          <LoadingSkeleton rows={5} />
        ) : docs.length === 0 ? (
          <p className="text-center text-slate-500 py-8">Belum ada dokumen personalia yang sesuai dengan filter.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left">
              <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                <tr>
                  {can('personalia', 'edit') && (
                    <th className="py-2 pr-2 w-7">
                      <input
                        type="checkbox"
                        aria-label="Pilih semua dokumen"
                        checked={docs.length > 0 && selectedIds.length === docs.length}
                        onChange={(e) => setSelectedIds(e.target.checked ? docs.map((d) => d.id) : [])}
                      />
                    </th>
                  )}
                  <th className="py-2 pr-3">Personel &amp; Kode ID</th>
                  <th className="py-2 pr-3">Jenis &amp; Berkas</th>
                  <th className="py-2 pr-3">Wilayah / Batch</th>
                  <th className="py-2 pr-3">Versi &amp; Kadaluarsa</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/60 dark:divide-slate-800">
                {docs.map((d) => (
                  <tr key={d.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                    {can('personalia', 'edit') && (
                      <td className="py-2.5 pr-2">
                        <input
                          type="checkbox"
                          checked={selectedIds.includes(d.id)}
                          onChange={(e) =>
                            setSelectedIds((prev) =>
                              e.target.checked ? [...prev, d.id] : prev.filter((x) => x !== d.id)
                            )
                          }
                        />
                      </td>
                    )}
                    <td className="py-2.5 pr-3">
                      <p className="font-semibold text-slate-900 dark:text-white">{d.fullName}</p>
                      <p className="font-mono text-[11px] text-[#0284C7]">{d.displayCode || d.referenceNumber}</p>
                    </td>
                    <td className="py-2.5 pr-3">
                      <p className="font-semibold">{d.label}</p>
                      <p className="text-[11px] text-slate-500 truncate max-w-[220px]">
                        {d.sourceType === 'drive' ? d.driveUrl || 'Link Google Drive' : d.fileName || d.docKey}
                      </p>
                    </td>
                    <td className="py-2.5 pr-3">
                      <p>{d.provinceName}</p>
                      <p className="text-[11px] text-slate-500">{d.batchName || '-'}</p>
                    </td>
                    <td className="py-2.5 pr-3 tabular-nums">
                      <p className="font-mono">v{d.versionNumber}</p>
                      {d.expiresAt ? (
                        <p
                          className={`text-[11px] ${
                            d.expiryState === 'expired'
                              ? 'text-rose-600 font-semibold'
                              : d.expiryState === 'expiring_soon'
                              ? 'text-amber-600 font-semibold'
                              : 'text-slate-500'
                          }`}
                        >
                          s/d {formatTanggalIndonesia(d.expiresAt)}
                        </p>
                      ) : (
                        <p className="text-[11px] text-slate-400">Tidak kedaluwarsa</p>
                      )}
                    </td>
                    <td className="py-2.5 pr-3">
                      <StatusIndicator status={d.verificationStatus} />
                      {d.verificationNote && (
                        <p className="text-[10px] text-slate-500 mt-0.5 max-w-[160px] truncate" title={d.verificationNote}>
                          {d.verificationNote}
                        </p>
                      )}
                    </td>
                    <td className="py-2.5 text-right whitespace-nowrap space-x-1">
                      <button
                        type="button"
                        onClick={() => setPreviewDoc(d)}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 hover:border-[#0284C7] font-semibold"
                      >
                        <Eye className="w-3 h-3" /> Pratinjau
                      </button>
                      <button
                        type="button"
                        onClick={() => void openHistory(d)}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 hover:border-[#0284C7] font-semibold"
                      >
                        <History className="w-3 h-3" /> Versi
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </GlassCard>

      {/* Preview Modal */}
      <Modal
        open={Boolean(previewDoc)}
        onClose={() => setPreviewDoc(null)}
        title={previewDoc ? `${previewDoc.label} — ${previewDoc.fullName}` : 'Pratinjau Dokumen'}
        maxWidth="max-w-3xl"
      >
        {previewDoc && (
          <div className="space-y-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-200 dark:border-slate-800">
              <div>
                <p className="font-semibold">
                  {previewDoc.fullName} · <span className="font-mono">{previewDoc.displayCode}</span>
                </p>
                <p className="text-slate-500">
                  Versi {previewDoc.versionNumber} · Diperbarui {formatTanggalIndonesia(previewDoc.updatedAt, true)}
                </p>
              </div>
              <StatusIndicator status={previewDoc.verificationStatus} />
            </div>

            {previewDoc.sourceType === 'drive' && previewDoc.driveUrl ? (
              <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 space-y-2">
                <p className="font-semibold">Sumber Tautan Google Drive:</p>
                <a
                  href={previewDoc.driveUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 text-[#0284C7] font-semibold underline break-all"
                >
                  <ExternalLink className="w-3.5 h-3.5" /> {previewDoc.driveUrl}
                </a>
              </div>
            ) : previewDoc.fileId ? (
              previewDoc.mimeType?.startsWith('image/') ? (
                <img
                  src={apiUrl(`/api/files/${previewDoc.fileId}/preview`)}
                  alt={previewDoc.fileName || previewDoc.label}
                  className="max-h-[60vh] mx-auto rounded-xl border border-slate-200 dark:border-slate-800 object-contain"
                />
              ) : previewDoc.mimeType === 'application/pdf' ? (
                <iframe
                  title={previewDoc.fileName || previewDoc.label}
                  src={apiUrl(`/api/files/${previewDoc.fileId}/preview`)}
                  className="w-full h-[60vh] rounded-xl border border-slate-200 dark:border-slate-800"
                />
              ) : (
                <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 flex items-center justify-between">
                  <span>Berkas: {previewDoc.fileName || previewDoc.docKey}</span>
                  <a
                    href={apiUrl(`/api/files/${previewDoc.fileId}/download`)}
                    className="px-3 py-1.5 rounded-lg bg-[#0284C7] text-white font-semibold"
                  >
                    Unduh Berkas
                  </a>
                </div>
              )
            ) : (
              <p className="text-slate-500">Berkas belum tersedia untuk pratinjau langsung.</p>
            )}
          </div>
        )}
      </Modal>

      {/* Version History Modal */}
      <Modal
        open={Boolean(historyTarget)}
        onClose={() => setHistoryTarget(null)}
        title={historyTarget ? `Riwayat Versi: ${historyTarget.label}` : 'Riwayat Versi'}
      >
        {loadingVersions ? (
          <LoadingSkeleton rows={3} />
        ) : versions.length === 0 ? (
          <p className="text-xs text-slate-500 py-4">Belum ada riwayat versi tersimpan.</p>
        ) : (
          <div className="divide-y divide-slate-200/70 dark:divide-slate-800 text-xs">
            {versions.map((v) => (
              <div key={v.id} className="py-2.5 flex items-center justify-between gap-3">
                <div>
                  <p className="font-bold">
                    Versi v{v.versionNumber} · {v.fileName || v.driveUrl || v.sourceType}
                  </p>
                  <p className="text-slate-500">
                    Diunggah oleh {v.uploadedByName} · {v.note}
                  </p>
                  <p className="text-[11px] text-slate-400">{formatTanggalIndonesia(v.createdAt, true)}</p>
                </div>
                {v.fileId && (
                  <a
                    href={apiUrl(`/api/files/${v.fileId}/preview`)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-2.5 py-1 rounded-lg border font-semibold text-[#0284C7]"
                  >
                    Lihat
                  </a>
                )}
              </div>
            ))}
          </div>
        )}
      </Modal>

      {/* Bulk Upload / ZIP Auto-Match Modal */}
      <Modal
        open={uploadOpen}
        onClose={() => setUploadOpen(false)}
        title="Unggah Massal Dokumen Personalia (Multi-File / ZIP)"
        maxWidth="max-w-4xl"
      >
        <div className="space-y-4 text-xs">
          <div className="rounded-xl bg-sky-50/70 dark:bg-sky-950/30 border border-sky-200/70 dark:border-sky-800 p-3 space-y-1">
            <p className="font-bold text-slate-900 dark:text-white">Pencocokan Nama File Otomatis</p>
            <p className="text-slate-600 dark:text-slate-300">
              Beri nama berkas dengan menyertakan kode ID (contoh: <span className="font-mono">DPBI-2026-AB12CD34_ktp.pdf</span>) atau nama lengkap/email anggota, lalu pilih banyak file sekaligus atau satu arsip <span className="font-mono">.zip</span>. Anda tetap dapat meninjau &amp; mengedit pasangan sebelum disimpan.
            </p>
          </div>

          <label className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#0284C7] text-white font-semibold cursor-pointer">
            <Upload className="w-3.5 h-3.5" />
            <span>{uploadingMatch ? 'Memindai & Validasi Magic-Bytes...' : 'Pilih Banyak File atau Arsip .ZIP'}</span>
            <input
              type="file"
              multiple
              accept=".pdf,.jpg,.jpeg,.png,.docx,.zip"
              className="hidden"
              onChange={(e) => void handleBulkFilesSelected(e.target.files)}
            />
          </label>

          {stagedBatch && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60">
                <p className="font-semibold">
                  Mode: <span className="font-mono">{stagedBatch.sourceMode}</span> · {stagedBatch.totalFiles} berkas valid ({stagedBatch.matchedCount} cocok otomatis, {stagedBatch.unmatchedCount} perlu pilih manual)
                </p>
              </div>

              {stagedBatch.rejectedEntries.length > 0 && (
                <div className="p-3 rounded-xl border border-rose-200 bg-rose-50/70 dark:bg-rose-950/30 text-rose-700 dark:text-rose-300 space-y-1">
                  <p className="font-bold flex items-center gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5" /> Berkas Ditolak Demi Keamanan ({stagedBatch.rejectedEntries.length})
                  </p>
                  {stagedBatch.rejectedEntries.map((r, i) => (
                    <p key={i} className="text-[11px]">
                      {r.fileName}: {r.reason}
                    </p>
                  ))}
                </div>
              )}

              <div className="max-h-72 overflow-y-auto border border-slate-200 dark:border-slate-800 rounded-xl divide-y divide-slate-200/70 dark:divide-slate-800">
                {stagedBatch.items.map((item) => {
                  const ov = mappingOverrides[item.entryKey] || {
                    personnelId: item.matchedPersonnelId || '',
                    docKey: item.docKeyHint || 'dokumenPendukung',
                  };
                  return (
                    <div key={item.entryKey} className="p-2.5 grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
                      <div className="sm:col-span-5 min-w-0">
                        <p className="font-semibold truncate">{item.fileName}</p>
                        <p className="text-[10px] text-slate-500">
                          {Math.round(item.sizeBytes / 1024)} KB · Cocok via: {item.matchBy}
                        </p>
                      </div>
                      <div className="sm:col-span-4">
                        <select
                          value={ov.personnelId}
                          onChange={(e) =>
                            setMappingOverrides((prev) => ({
                              ...prev,
                              [item.entryKey]: { ...ov, personnelId: e.target.value },
                            }))
                          }
                          className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 text-[11px]"
                        >
                          <option value="">-- Pilih Personel --</option>
                          {personnel.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.fullName} ({p.displayCode || p.memberNumber || p.roleCode})
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="sm:col-span-3">
                        <input
                          value={ov.docKey}
                          onChange={(e) =>
                            setMappingOverrides((prev) => ({
                              ...prev,
                              [item.entryKey]: { ...ov, docKey: e.target.value },
                            }))
                          }
                          placeholder="docKey"
                          className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 font-mono text-[11px]"
                        />
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setUploadOpen(false)} className="px-3.5 py-2 rounded-xl border font-semibold">
                  Batal
                </button>
                <button
                  type="button"
                  disabled={committingUpload}
                  onClick={() => void handleCommitBulkUpload()}
                  className="px-4 py-2 rounded-xl bg-emerald-600 text-white font-semibold disabled:opacity-50"
                >
                  {committingUpload ? 'Menyimpan...' : 'Simpan Semua Dokumen Terpasang'}
                </button>
              </div>
            </div>
          )}
        </div>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteImpactTarget)}
        title={`Hapus Aturan Dokumen "${deleteImpactTarget?.label || ''}"?`}
        message={deleteImpactTarget?.warning || ''}
        confirmLabel="Ya, Hapus Aturan Saja"
        danger
        onConfirm={() => void handleConfirmDeleteRequirement()}
        onCancel={() => setDeleteImpactTarget(null)}
      />
    </div>
  );
}
