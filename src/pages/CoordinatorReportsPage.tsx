import React, { useState, useEffect } from 'react';
import {
  CheckCircle2,
  Clock,
  Download,
  FileCheck2,
  FileText,
  MapPin,
  Plus,
  Printer,
  RotateCcw,
} from 'lucide-react';
import { apiGet, apiPost, apiUrl } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { ConfirmDialog } from '../components/ui';
import {
  FormActionFooter,
  InlineLeaveGuardBanner,
  PageShellHeader,
  useUnsavedChangesGuard,
} from '../components/ui/PageScaffold';
import {
  EmptyState,
  FileDropzone,
  GlassCard,
  LoadingSkeleton,
  Pagination,
  StatusIndicator,
} from '../components/ui/Primitives';
import { LocationVerifyModal } from '../components/LocationVerifyModal';
import { A4PrintModal, type PrintDocumentConfig } from '../components/print/A4PrintEngine';
import { formatTanggalIndonesia } from '../lib/rbac';
import { clearOfflineDraft, getOfflineSyncLabel, loadOfflineDraft, saveOfflineDraft, type StoredDraft } from '../lib/offlineDraft';
import { PdfExtractHelper } from '../components/PdfExtractHelper';
import { AutosaveBadge, DraftRecoveryAndConflictBanner, useWorkDraft } from '../components/AutosaveStatus';

interface CoordReport {
  id: string;
  referenceNumber: string;
  reportType: string;
  provinceCode: string;
  provinceName: string;
  coordinatorName: string;
  periodLabel: string;
  personnelCondition: string;
  activitiesSummary: string;
  lklRecapCount: number;
  obstacles: string;
  coachingNeeds: string;
  followUpPlan: string;
  pdfFileId: string | null;
  pdfFileName: string | null;
  status: string;
  reviewNote: string | null;
  createdAt: string;
}

const PAGE_SIZE = 6;

function computeCompleteness(r: CoordReport): { score: number; completed: number; total: number } {
  const checks = [
    Boolean(r.personnelCondition.trim()),
    Boolean(r.activitiesSummary.trim()),
    Boolean(r.obstacles.trim() || r.coachingNeeds.trim() || r.followUpPlan.trim()),
    Boolean(r.pdfFileId),
  ];
  const completed = checks.filter(Boolean).length;
  return {
    completed,
    total: checks.length,
    score: Math.round((completed / checks.length) * 100),
  };
}

export function CoordinatorReportsPage({
  mode = 'list',
  id,
}: {
  mode?: 'list' | 'create' | 'detail';
  id?: string;
}) {
  const { user, can, notify, navigate } = useAuth();
  const [reports, setReports] = useState<CoordReport[]>([]);
  const [filterType, setFilterType] = useState<'semua' | 'bulanan' | 'akhir'>('semua');
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [locOpen, setLocOpen] = useState(false);
  const [locVerified, setLocVerified] = useState(false);
  const [previewPdfId, setPreviewPdfId] = useState<string | null>(null);
  const [reviewTarget, setReviewTarget] = useState<CoordReport | null>(null);
  const [reviewNote, setReviewNote] = useState('');
  const [submittingReview, setSubmittingReview] = useState(false);
  const [confirmDecision, setConfirmDecision] = useState<'diterima' | 'perlu_revisi' | null>(null);
  const [reviseTarget, setReviseTarget] = useState<CoordReport | null>(null);
  const [reviseForm, setReviseForm] = useState({
    periodLabel: '',
    personnelCondition: '',
    activitiesSummary: '',
    obstacles: '',
    coachingNeeds: '',
    followUpPlan: '',
    pdfFileId: null as string | null,
    pdfFileName: null as string | null,
  });
  const [printConfig, setPrintConfig] = useState<PrintDocumentConfig | null>(null);

  const defaultForm = {
    reportType: 'bulanan' as 'bulanan' | 'akhir',
    periodLabel: 'November 2026',
    personnelCondition: '',
    activitiesSummary: '',
    obstacles: '',
    coachingNeeds: '',
    followUpPlan: '',
    pdfFileId: null as string | null,
    pdfFileName: null as string | null,
  };

  const [form, setForm] = useState(defaultForm);
  const [formDirty, setFormDirty] = useState(false);
  const [offlineDraftBanner, setOfflineDraftBanner] = useState<StoredDraft<typeof defaultForm> | null>(null);
  const coordWorkDraft = useWorkDraft('laporan_koordinator', 'new', form, {
    enabled: mode === 'create',
    dirty: formDirty,
    onApplyServerDraft: (payload) => {
      setForm({ ...defaultForm, ...payload });
      setFormDirty(true);
      notify('Draf laporan koordinator dari server diterapkan.', 'info');
    },
  });
  const {
    confirmLeaveOpen: coordLeaveOpen,
    guardAction: guardCoordLeave,
    confirmLeave: confirmCoordLeave,
    cancelLeave: cancelCoordLeave,
  } = useUnsavedChangesGuard(mode === 'create' && formDirty);

  const updateCoordForm = (patch: Partial<typeof defaultForm>) => {
    setFormDirty(true);
    setForm((prev) => ({ ...prev, ...patch }));
  };

  useEffect(() => {
    if (mode !== 'create') return;
    setForm(defaultForm);
    setFormDirty(false);
    const saved = loadOfflineDraft<typeof defaultForm>(user?.id, 'coordinator_report_form');
    if (saved && saved.data && (saved.data.personnelCondition || saved.data.activitiesSummary || saved.data.obstacles)) {
      setOfflineDraftBanner(saved);
    } else {
      setOfflineDraftBanner(null);
    }
  }, [mode, user?.id]);

  useEffect(() => {
    if (mode !== 'create' || !formDirty) return;
    const t = window.setTimeout(() => {
      saveOfflineDraft(user?.id, 'coordinator_report_form', form);
    }, 500);
    return () => window.clearTimeout(t);
  }, [mode, formDirty, form, user?.id]);

  const load = () => {
    setLoading(true);
    apiGet<{ reports: CoordReport[] }>('/api/coordinator-reports')
      .then((res) => setReports(res.reports))
      .catch((err) => notify(err instanceof Error ? err.message : 'Gagal memuat laporan.', 'error'))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, [id]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiPost<{ referenceNumber: string }>('/api/coordinator-reports', form);
      clearOfflineDraft(user?.id, 'coordinator_report_form');
      await coordWorkDraft.clearServerDraft().catch(() => {});
      setOfflineDraftBanner(null);
      setFormDirty(false);
      notify(`Laporan Koordinator ${res.referenceNumber} berhasil dikirim.`, 'success');
      setForm(defaultForm);
      navigate('/laporan-koordinator');
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mengirim laporan koordinator.', 'error');
    }
  };

  const handleReview = async (decision: 'diterima' | 'perlu_revisi') => {
    if (!reviewTarget) return;
    if (decision === 'perlu_revisi' && !reviewNote.trim()) {
      notify('Mohon isi catatan perbaikan ketika meminta revisi laporan.', 'error');
      return;
    }
    setSubmittingReview(true);
    try {
      await apiPost(`/api/coordinator-reports/${reviewTarget.id}/review`, {
        decision,
        note: reviewNote,
      });
      notify(
        decision === 'diterima'
          ? `Laporan ${reviewTarget.referenceNumber} ditandai Diterima.`
          : `Permintaan revisi dikirim untuk ${reviewTarget.referenceNumber}.`,
        'success'
      );
      setReviewTarget(null);
      setReviewNote('');
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memproses pemeriksaan.', 'error');
    } finally {
      setSubmittingReview(false);
    }
  };

  const openReviseModal = (r: CoordReport) => {
    setReviseTarget(r);
    setReviseForm({
      periodLabel: r.periodLabel,
      personnelCondition: r.personnelCondition,
      activitiesSummary: r.activitiesSummary,
      obstacles: r.obstacles,
      coachingNeeds: r.coachingNeeds,
      followUpPlan: r.followUpPlan,
      pdfFileId: r.pdfFileId,
      pdfFileName: r.pdfFileName,
    });
  };

  const handleReviseSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reviseTarget) return;
    try {
      const res = await apiPost<{ version: number }>(`/api/coordinator-reports/${reviseTarget.id}/revise`, reviseForm);
      notify(`Revisi laporan ${reviseTarget.referenceNumber} (v${res.version}) berhasil dikirim ulang.`, 'success');
      setReviseTarget(null);
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mengirim revisi laporan.', 'error');
    }
  };

  if (loading) return <LoadingSkeleton rows={4} />;

  const canReviewNational = can('laporan_koordinator', 'review') && user?.role !== 'koordinator_wilayah';

  if (mode === 'create') {
    return (
      <div className="space-y-6">
        <PageShellHeader
          breadcrumbs={[
            { label: 'Laporan Koordinator', onClick: () => guardCoordLeave(() => navigate('/laporan-koordinator')) },
            { label: 'Kirim Laporan Wilayah' },
          ]}
          title="Kirim Laporan Koordinator Wilayah"
          description="Isian otomatis tersimpan di perangkat maupun server sebelum dikirimkan ke tingkat nasional."
          onBack={() => guardCoordLeave(() => navigate('/laporan-koordinator'))}
          hasUnsavedChanges={formDirty}
          actions={
            <AutosaveBadge
              status={coordWorkDraft.status}
              lastSavedAt={coordWorkDraft.lastSavedAt}
            />
          }
        />
        <InlineLeaveGuardBanner
          open={coordLeaveOpen}
          onContinueEditing={cancelCoordLeave}
          onDiscard={() => {
            setFormDirty(false);
            confirmCoordLeave();
          }}
        />
        <GlassCard className="p-5 sm:p-6 space-y-4">
          <DraftRecoveryAndConflictBanner
            serverDraft={coordWorkDraft.serverDraft}
            conflictInfo={coordWorkDraft.conflictInfo}
            onRecover={coordWorkDraft.recoverServerDraft}
            onDismiss={coordWorkDraft.dismissServerDraft}
            onReloadLatest={() => void coordWorkDraft.reloadLatestAfterConflict()}
            onForceOverwrite={() => void coordWorkDraft.forceSaveDraft()}
          />

          <PdfExtractHelper
            existingValues={{
              title: form.periodLabel,
              summary: form.activitiesSummary,
            }}
            onApplyFields={(fields) => {
              updateCoordForm({
                periodLabel: fields.title ?? form.periodLabel,
                activitiesSummary: fields.summary ?? form.activitiesSummary,
              });
              notify('Ringkasan PDF diterapkan ke formulir laporan.', 'success');
            }}
          />

          <form onSubmit={handleSubmit} className="space-y-4 text-xs">
            {offlineDraftBanner && (
              <div className="rounded-xl bg-sky-50 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-800 p-3 flex flex-wrap items-center justify-between gap-2">
                <p className="text-sky-900 dark:text-sky-100">
                  {getOfflineSyncLabel(offlineDraftBanner.syncState || 'tersimpan_lokal')} ({formatTanggalIndonesia(offlineDraftBanner.savedAt, true)}) — belum dikirim ke server.
                </p>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setForm({ ...defaultForm, ...offlineDraftBanner.data });
                      setOfflineDraftBanner(null);
                      setFormDirty(true);
                      notify('Draft laporan lokal dipulihkan.', 'info');
                    }}
                    className="px-2.5 py-1 rounded-lg bg-[#0284C7] text-white font-semibold"
                  >
                    Pulihkan Draft
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      clearOfflineDraft(user?.id, 'coordinator_report_form');
                      setOfflineDraftBanner(null);
                    }}
                    className="px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 font-semibold"
                  >
                    Hapus
                  </button>
                </div>
              </div>
            )}
            {user?.role === 'koordinator_wilayah' && (
              <div className="rounded-xl bg-sky-50 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-800 p-3 flex flex-wrap items-center justify-between gap-3">
                <span>
                  {locVerified
                    ? 'Lokasi wilayah telah diverifikasi untuk sesi laporan ini.'
                    : 'Verifikasi keberadaan wilayah (on-demand) sebelum pengiriman laporan.'}
                </span>
                <button
                  type="button"
                  onClick={() => setLocOpen(true)}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#0284C7] text-white font-semibold shrink-0"
                >
                  <MapPin className="w-3.5 h-3.5" /> {locVerified ? 'Terverifikasi' : 'Verifikasi Lokasi'}
                </button>
              </div>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold mb-1">Jenis Laporan</label>
                <select
                  value={form.reportType}
                  onChange={(e) => updateCoordForm({ reportType: e.target.value as 'bulanan' | 'akhir' })}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                >
                  <option value="bulanan">Laporan Bulanan (Tenggat Tgl 5)</option>
                  <option value="akhir">Laporan Akhir Wilayah (7×24 Jam)</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">Periode Laporan *</label>
                <input
                  required
                  value={form.periodLabel}
                  onChange={(e) => updateCoordForm({ periodLabel: e.target.value })}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                />
              </div>
            </div>
            <div>
              <label className="block font-semibold mb-1">Kondisi Personel Wilayah *</label>
              <textarea
                rows={3}
                required
                value={form.personnelCondition}
                onChange={(e) => updateCoordForm({ personnelCondition: e.target.value })}
                placeholder="Keaktifan Duta, keterlibatan sekolah mitra, dan kehadiran pembekalan..."
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Ringkasan Kegiatan &amp; Program Berjalan *</label>
              <textarea
                rows={3}
                required
                value={form.activitiesSummary}
                onChange={(e) => updateCoordForm({ activitiesSummary: e.target.value })}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold mb-1">Kendala Lapangan</label>
                <input
                  value={form.obstacles}
                  onChange={(e) => updateCoordForm({ obstacles: e.target.value })}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Kebutuhan Pembinaan</label>
                <input
                  value={form.coachingNeeds}
                  onChange={(e) => updateCoordForm({ coachingNeeds: e.target.value })}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                />
              </div>
            </div>
            <div>
              <label className="block font-semibold mb-1">Rencana Tindak Lanjut Bulan Berikutnya</label>
              <input
                value={form.followUpPlan}
                onChange={(e) => updateCoordForm({ followUpPlan: e.target.value })}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
              />
            </div>
            <FileDropzone
              label="Unggah PDF Laporan Resmi Wilayah"
              accept=".pdf,application/pdf"
              moduleName="laporan_koordinator"
              uploadedFileName={form.pdfFileName}
              onUploaded={(res) => updateCoordForm({ pdfFileId: res.fileId, pdfFileName: res.fileName })}
            />
            <FormActionFooter
              hasUnsavedChanges={formDirty}
              onCancel={() => guardCoordLeave(() => navigate('/laporan-koordinator'))}
              submitLabel="Kirim Laporan Wilayah"
            />
          </form>
        </GlassCard>
        <LocationVerifyModal
          open={locOpen}
          onClose={() => setLocOpen(false)}
          provinceCode={user?.provinceCode || '32'}
          provinceName={user?.provinceName || 'Jawa Barat'}
          actionType="kirim_laporan_koordinator"
          onVerified={() => {
            setLocVerified(true);
            setLocOpen(false);
          }}
        />
      </div>
    );
  }

  const baseList =
    mode === 'detail' && id
      ? reports.filter((r) => r.id === id || r.referenceNumber === id)
      : reports.filter((r) => (filterType === 'semua' ? true : r.reportType === filterType));
  const paged = mode === 'detail' ? baseList : baseList.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  return (
    <div className="space-y-6">
      {mode === 'detail' && (
        <PageShellHeader
          breadcrumbs={[
            { label: 'Laporan Koordinator', onClick: () => navigate('/laporan-koordinator') },
            { label: baseList[0]?.referenceNumber || id || 'Detail' },
          ]}
          title={baseList[0] ? `${baseList[0].provinceName} — ${baseList[0].periodLabel}` : 'Detail Laporan Koordinator'}
          onBack={() => navigate('/laporan-koordinator')}
        />
      )}

      {mode !== 'detail' && (
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
              Laporan Koordinator Wilayah
            </h1>
            <p className="text-sm text-slate-500 dark:text-slate-400">
              Laporan bulanan berkala dan laporan akhir masa tugas wilayah beserta indikator kelengkapan dan pemeriksaan nasional.
            </p>
          </div>
          {can('laporan_koordinator', 'create') && (
            <button
              type="button"
              onClick={() => navigate('/laporan-koordinator/baru')}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white text-xs font-semibold whitespace-nowrap"
            >
              <Plus className="w-4 h-4" /> Kirim Laporan Wilayah
            </button>
          )}
        </div>
      )}

      {/* Deadline Policy Banner */}
      {mode !== 'detail' && (
        <GlassCard className="p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-start gap-2.5">
            <Clock className="w-4 h-4 text-[#0284C7] shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <p className="font-semibold text-slate-900 dark:text-white">
                Ketentuan Tenggat & Kelengkapan Laporan Wilayah
              </p>
              <p className="text-slate-600 dark:text-slate-400">
                Laporan Bulanan dikirim paling lambat <strong className="tabular-nums">tanggal 5</strong> setiap bulan. Laporan Akhir Wilayah dikirim maksimal <strong className="tabular-nums">7×24 jam</strong> setelah periode angkatan selesai.
              </p>
            </div>
          </div>
          <div className="inline-flex p-1 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 gap-1">
            {[
              ['semua', `Semua (${reports.length})`],
              ['bulanan', 'Bulanan'],
              ['akhir', 'Akhir Wilayah'],
            ].map(([k, lbl]) => (
              <button
                key={k}
                type="button"
                onClick={() => {
                  setFilterType(k as typeof filterType);
                  setPage(1);
                }}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap ${
                  filterType === k
                    ? 'bg-white dark:bg-slate-900 shadow-xs text-slate-900 dark:text-white'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>
        </GlassCard>
      )}

      {reviewTarget && (
        <GlassCard className="p-5 border border-sky-200 dark:border-sky-800 space-y-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                Pemeriksaan Laporan {reviewTarget.referenceNumber} ({reviewTarget.provinceName} · {reviewTarget.periodLabel})
              </h2>
              <p className="text-slate-500 mt-0.5">
                Tinjau narasi wilayah, rekap LKL ({reviewTarget.lklRecapCount} kegiatan), dan berkas PDF resmi sebelum menetapkan keputusan.
              </p>
            </div>
            <button type="button" onClick={() => setReviewTarget(null)} className="text-xs font-semibold text-slate-500">
              Tutup
            </button>
          </div>
          <div>
            <label className="block font-semibold mb-1">Catatan Pemeriksaan / Arahan Revisi</label>
            <textarea
              rows={3}
              value={reviewNote}
              onChange={(e) => setReviewNote(e.target.value)}
              placeholder="Wajib diisi jika meminta revisi laporan koordinator..."
              className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
            />
          </div>
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" onClick={() => setReviewTarget(null)} className="px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 font-semibold">
              Batal
            </button>
            <button
              type="button"
              disabled={submittingReview}
              onClick={() => setConfirmDecision('perlu_revisi')}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-white font-semibold"
            >
              <RotateCcw className="w-3.5 h-3.5" /> Minta Revisi
            </button>
            <button
              type="button"
              disabled={submittingReview}
              onClick={() => setConfirmDecision('diterima')}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold"
            >
              <CheckCircle2 className="w-3.5 h-3.5" /> Terima Laporan
            </button>
          </div>
        </GlassCard>
      )}

      {reviseTarget && (
        <GlassCard className="p-5 border border-amber-300 dark:border-amber-800 space-y-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              Perbaiki &amp; Kirim Revisi {reviseTarget.referenceNumber}
            </h2>
            <button type="button" onClick={() => setReviseTarget(null)} className="text-xs font-semibold text-slate-500">
              Tutup
            </button>
          </div>
          <form onSubmit={handleReviseSubmit} className="space-y-3">
            {reviseTarget.reviewNote && (
              <div className="rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 p-3 text-amber-900 dark:text-amber-200">
                <strong>Arahan Revisi Nasional:</strong> {reviseTarget.reviewNote}
              </div>
            )}
            <div>
              <label className="block font-semibold mb-1">Periode Laporan *</label>
              <input
                required
                value={reviseForm.periodLabel}
                onChange={(e) => setReviseForm({ ...reviseForm, periodLabel: e.target.value })}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Kondisi Personel Wilayah *</label>
              <textarea
                rows={2}
                required
                value={reviseForm.personnelCondition}
                onChange={(e) => setReviseForm({ ...reviseForm, personnelCondition: e.target.value })}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Ringkasan Kegiatan &amp; Capaian *</label>
              <textarea
                rows={2}
                required
                value={reviseForm.activitiesSummary}
                onChange={(e) => setReviseForm({ ...reviseForm, activitiesSummary: e.target.value })}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold mb-1">Kendala Lapangan</label>
                <input
                  value={reviseForm.obstacles}
                  onChange={(e) => setReviseForm({ ...reviseForm, obstacles: e.target.value })}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Kebutuhan Pembinaan</label>
                <input
                  value={reviseForm.coachingNeeds}
                  onChange={(e) => setReviseForm({ ...reviseForm, coachingNeeds: e.target.value })}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                />
              </div>
            </div>
            <FileDropzone
              label="Unggah PDF Revisi (Opsional)"
              accept=".pdf,application/pdf"
              moduleName="laporan_koordinator"
              uploadedFileName={reviseForm.pdfFileName}
              onUploaded={(res) => setReviseForm({ ...reviseForm, pdfFileId: res.fileId, pdfFileName: res.fileName })}
            />
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setReviseTarget(null)} className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 font-semibold">
                Batal
              </button>
              <button type="submit" className="px-4 py-2 rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white font-semibold">
                Kirim Revisi Laporan
              </button>
            </div>
          </form>
        </GlassCard>
      )}

      {baseList.length === 0 ? (
        <EmptyState
          title="Belum ada laporan koordinator pada kategori ini"
          description="Kirim laporan bulanan atau laporan akhir wilayah untuk rekapitulasi dan verifikasi tingkat nasional."
          actionLabel={can('laporan_koordinator', 'create') ? 'Kirim Laporan Wilayah' : undefined}
          onAction={can('laporan_koordinator', 'create') ? () => navigate('/laporan-koordinator/baru') : undefined}
        />
      ) : (
        <div className="space-y-4">
          {paged.map((r) => {
            const comp = computeCompleteness(r);
            const isPreviewOpen = previewPdfId === r.pdfFileId && r.pdfFileId !== null;
            return (
              <GlassCard key={r.id} className="p-5 space-y-4 text-xs">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="font-mono text-[#0284C7] font-semibold tabular-nums">
                      {r.referenceNumber} · {r.reportType === 'akhir' ? 'Laporan Akhir Wilayah' : 'Laporan Bulanan'}
                    </p>
                    <h2 className="text-base font-bold text-slate-900 dark:text-white mt-0.5">
                      {r.provinceName} — Periode {r.periodLabel}
                    </h2>
                    <p className="text-slate-500 dark:text-slate-400">
                      Koordinator: {r.coordinatorName} · Dikirim {formatTanggalIndonesia(r.createdAt, true)}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusIndicator status={r.status} />
                    <button
                      type="button"
                      onClick={() =>
                        setPrintConfig({
                          template: 'laporan_koordinator',
                          documentNumber: r.referenceNumber,
                          title: `${r.reportType === 'akhir' ? 'Laporan Akhir Wilayah' : 'Laporan Bulanan Wilayah'} — ${r.provinceName}`,
                          subtitle: `Periode ${r.periodLabel}`,
                          issuedDate: r.createdAt,
                          metadata: [
                            { label: 'Provinsi', value: r.provinceName },
                            { label: 'Koordinator Wilayah', value: r.coordinatorName },
                            { label: 'Periode Laporan', value: r.periodLabel },
                            { label: 'Rekap LKL Diterima', value: `${r.lklRecapCount} kegiatan` },
                            { label: 'Kelengkapan', value: `${comp.completed}/${comp.total} (${comp.score}%)` },
                            { label: 'Status', value: r.status.replace(/_/g, ' ') },
                          ],
                          sections: [
                            { heading: 'Kondisi Personel Wilayah', body: r.personnelCondition },
                            { heading: 'Ringkasan Kegiatan & Capaian', body: r.activitiesSummary },
                            ...(r.obstacles || r.coachingNeeds
                              ? [{ heading: 'Kendala & Kebutuhan Pembinaan', body: `${r.obstacles || '—'}\nPembinaan: ${r.coachingNeeds || '—'}` }]
                              : []),
                            ...(r.followUpPlan ? [{ heading: 'Rencana Tindak Lanjut', body: r.followUpPlan }] : []),
                            ...(r.reviewNote ? [{ heading: 'Catatan Pemeriksaan Nasional', body: r.reviewNote }] : []),
                          ],
                          signatoryName: r.coordinatorName,
                          signatoryRole: `Koordinator Wilayah ${r.provinceName}`,
                          signatoryLocation: r.provinceName,
                        })
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold hover:border-[#0284C7]"
                    >
                      <Printer className="w-3.5 h-3.5 text-[#0284C7]" /> Cetak A4
                    </button>
                    {r.pdfFileId && (
                      <>
                        <button
                          type="button"
                          onClick={() => setPreviewPdfId((prev) => (prev === r.pdfFileId ? null : r.pdfFileId))}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold hover:border-[#0284C7]"
                        >
                          <FileText className="w-3.5 h-3.5 text-[#0284C7]" /> {isPreviewOpen ? 'Tutup PDF' : 'Pratinjau PDF'}
                        </button>
                        <a
                          href={apiUrl(`/api/files/${r.pdfFileId}?download=1`)}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-sky-50 dark:bg-sky-950 text-[#0284C7] font-semibold"
                        >
                          <Download className="w-3.5 h-3.5" /> Unduh
                        </a>
                      </>
                    )}
                    {r.status === 'perlu_revisi' && can('laporan_koordinator', 'edit') && (
                      <button
                        type="button"
                        onClick={() => openReviseModal(r)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-600 text-white font-semibold"
                      >
                        <RotateCcw className="w-3.5 h-3.5" /> Perbaiki &amp; Kirim Revisi
                      </button>
                    )}
                    {canReviewNational && (
                      <button
                        type="button"
                        onClick={() => {
                          setReviewTarget(r);
                          setReviewNote(r.reviewNote || '');
                        }}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#0284C7] text-white font-semibold hover:bg-[#0369A1]"
                      >
                        <FileCheck2 className="w-3.5 h-3.5" /> Periksa
                      </button>
                    )}
                  </div>
                </div>

                {/* Completeness Bar */}
                <div className="rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-800 p-3 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-slate-700 dark:text-slate-200">
                      Kelengkapan Berkas: <span className="font-mono tabular-nums text-[#0284C7]">{comp.completed}/{comp.total} ({comp.score}%)</span>
                    </span>
                    <span className="text-slate-400">·</span>
                    <span className="text-slate-600 dark:text-slate-400 tabular-nums">
                      Rekap LKL Diterima: <strong>{r.lklRecapCount} kegiatan</strong>
                    </span>
                  </div>
                  <div className="w-36 h-1.5 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
                    <div
                      className={`h-full transition-all ${comp.score === 100 ? 'bg-emerald-500' : 'bg-[#0284C7]'}`}
                      style={{ width: `${comp.score}%` }}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-1">
                  <div>
                    <p className="font-semibold text-slate-800 dark:text-slate-200">Kondisi Personel Wilayah</p>
                    <p className="text-slate-600 dark:text-slate-300 mt-1 leading-relaxed">{r.personnelCondition}</p>
                  </div>
                  <div>
                    <p className="font-semibold text-slate-800 dark:text-slate-200">Ringkasan Kegiatan & Capaian</p>
                    <p className="text-slate-600 dark:text-slate-300 mt-1 leading-relaxed">{r.activitiesSummary}</p>
                  </div>
                  {(r.obstacles || r.coachingNeeds) && (
                    <div>
                      <p className="font-semibold text-slate-800 dark:text-slate-200">Kendala & Kebutuhan Pembinaan</p>
                      <p className="text-slate-600 dark:text-slate-300 mt-1">
                        {r.obstacles || 'Tidak ada kendala signifikan'} {r.coachingNeeds ? `· Pembinaan: ${r.coachingNeeds}` : ''}
                      </p>
                    </div>
                  )}
                  {r.followUpPlan && (
                    <div>
                      <p className="font-semibold text-slate-800 dark:text-slate-200">Rencana Tindak Lanjut</p>
                      <p className="text-slate-600 dark:text-slate-300 mt-1">{r.followUpPlan}</p>
                    </div>
                  )}
                </div>

                {r.reviewNote && (
                  <div className="rounded-xl bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 p-3">
                    <p className="font-semibold text-amber-800 dark:text-amber-300">Catatan Pemeriksaan Nasional:</p>
                    <p className="text-slate-700 dark:text-slate-200 mt-0.5">{r.reviewNote}</p>
                  </div>
                )}

                {isPreviewOpen && (
                  <div className="rounded-xl border border-slate-200 dark:border-slate-700 overflow-hidden bg-slate-100 dark:bg-slate-950">
                    <iframe
                      title={`Pratinjau PDF ${r.referenceNumber}`}
                      src={apiUrl(`/api/files/${r.pdfFileId}/preview`)}
                      className="w-full h-[50vh] sm:h-[60vh]"
                    />
                  </div>
                )}
              </GlassCard>
            );
          })}
          {mode !== 'detail' && (
            <GlassCard className="px-5 pb-4">
              <Pagination page={page} totalItems={baseList.length} pageSize={PAGE_SIZE} onPageChange={setPage} />
            </GlassCard>
          )}
        </div>
      )}

      <ConfirmDialog
        open={Boolean(confirmDecision)}
        title={confirmDecision === 'diterima' ? 'Terima Laporan Koordinator?' : 'Kembalikan Laporan untuk Revisi?'}
        message={
          confirmDecision === 'diterima'
            ? 'Status laporan wilayah akan ditandai Diterima dan kepatuhan pelaporan provinsi diperbarui otomatis.'
            : 'Laporan akan dikembalikan kepada Koordinator Wilayah terkait untuk diperbaiki sesuai catatan Anda.'
        }
        confirmLabel={confirmDecision === 'diterima' ? 'Ya, Terima Laporan' : 'Ya, Minta Revisi'}
        onConfirm={() => {
          const d = confirmDecision;
          setConfirmDecision(null);
          if (d) handleReview(d);
        }}
        onCancel={() => setConfirmDecision(null)}
      />

      <LocationVerifyModal
        open={locOpen}
        onClose={() => setLocOpen(false)}
        provinceCode={user?.provinceCode || '32'}
        provinceName={user?.provinceName || 'Jawa Barat'}
        actionType="kirim_laporan_koordinator"
        onVerified={() => {
          setLocVerified(true);
          setLocOpen(false);
        }}
      />

      <A4PrintModal
        open={Boolean(printConfig)}
        config={printConfig}
        onClose={() => setPrintConfig(null)}
      />
    </div>
  );
}
