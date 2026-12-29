import React, { useEffect, useState } from 'react';
import { CheckCircle2, Download, Eye, FileText, MapPin, Plus, Printer, RefreshCw, RotateCcw, Trash2, UploadCloud } from 'lucide-react';
import { ApiError, apiGet, apiPost, apiUrl, generateIdempotencyKey } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { useUnsavedChanges } from '../hooks/useUnsavedChanges';
import {
  ConfirmDialog,
  EmptyState,
  FileDropzone,
  GlassCard,
  LoadingSkeleton,
  Modal,
  OfflineSyncStatusStrip,
  PageShellHeader,
  Pagination,
  StatusIndicator,
} from '../components/ui';
import { GuidedFieldHint, GuidedStepperForm } from '../components/GuidedStepperForm';
import { ProcessTracker } from '../components/ProcessTracker';
import { LocationVerifyModal } from '../components/LocationVerifyModal';
import { A4PrintModal, type PrintDocumentConfig } from '../components/print/A4PrintEngine';
import type { FlagshipProgramRecord, LklRecord, ProposalRecord } from '../lib/types';
import { formatTanggalIndonesia } from '../lib/rbac';
import { clearOfflineDraft, loadOfflineDraft, saveOfflineDraft } from '../lib/offlineDraft';
import { validateLklFull } from '../lib/workflowValidation';
import { PdfExtractHelper } from '../components/PdfExtractHelper';
import { AutosaveBadge, DraftRecoveryAndConflictBanner, useWorkDraft } from '../components/AutosaveStatus';
import {
  enqueueLklOfflineDraft,
  flushLklSyncQueue,
  loadLklSyncQueue,
  removeLklQueueItem,
  type QueuedLklSyncItem,
} from '../lib/pwa';

const PAGE_SIZE = 10;

export function LklPage({
  initialMode = 'list',
  initialId,
}: {
  initialMode?: 'list' | 'create' | 'detail';
  initialId?: string;
}) {
  const { user, can, notify, navigate } = useAuth();
  const [reports, setReports] = useState<LklRecord[]>([]);
  const [proposals, setProposals] = useState<ProposalRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [formDirty, setFormDirty] = useState(false);
  const { showConfirmDialog, guardAction, confirmLeave, cancelLeave } = useUnsavedChanges(formDirty);
  const [page, setPage] = useState(1);
  const [createOpen, setCreateOpen] = useState(false);
  const [formStep, setFormStep] = useState(0);
  const [formErrors, setFormErrors] = useState<string[]>([]);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [incompleteSummary, setIncompleteSummary] = useState('');
  const [touchedSections, setTouchedSections] = useState<number[]>([0]);
  const [submittedAttempt, setSubmittedAttempt] = useState(false);
  const [pdfUploadFailed, setPdfUploadFailed] = useState(false);
  const [photoUploadFailed, setPhotoUploadFailed] = useState(false);
  const [autosavedAt, setAutosavedAt] = useState<string | null>(null);
  const [selected, setSelected] = useState<LklRecord | null>(null);
  const [previewPdfId, setPreviewPdfId] = useState<string | null>(null);
  const [lightboxPhotoId, setLightboxPhotoId] = useState<string | null>(null);
  const [reviewNote, setReviewNote] = useState('');
  const [locModalOpen, setLocModalOpen] = useState(false);
  const [printConfig, setPrintConfig] = useState<PrintDocumentConfig | null>(null);
  const [pendingReview, setPendingReview] = useState<'diterima' | 'ditolak' | null>(null);
  const [reviseForm, setReviseForm] = useState<{
    summary: string;
    outcomes: string;
    participantCount: number;
    pdfFileId: string | null;
    pdfFileName: string | null;
  } | null>(null);

  const [programs, setPrograms] = useState<FlagshipProgramRecord[]>([]);
  const [offlineDraftBanner, setOfflineDraftBanner] = useState<{ savedAt: string; data: typeof defaultForm } | null>(null);
  const [syncQueue, setSyncQueue] = useState<QueuedLklSyncItem[]>(() => loadLklSyncQueue(user?.id));
  const [syncingQueue, setSyncingQueue] = useState(false);
  const [isOnline, setIsOnline] = useState(() => (typeof navigator !== 'undefined' ? navigator.onLine : true));
  const [recap, setRecap] = useState<{
    national: { totalReports: number; approvedReports: number; totalParticipants: number; provincesReporting: number };
  } | null>(null);
  const [lklComments, setLklComments] = useState<
    { id: string; section_key: string; author_name: string; author_role: string; comment: string; created_at: string }[]
  >([]);
  const [lklRevisions, setLklRevisions] = useState<
    { id: string; version_number: number; revision_note?: string; editor_name?: string; created_at: string }[]
  >([]);
  const [commentSectionKey, setCommentSectionKey] = useState('ringkasan');
  const [commentBody, setCommentBody] = useState('');
  const [savingComment, setSavingComment] = useState(false);
  const [obligations, setObligations] = useState<
    {
      id: string;
      proposalId: string;
      referenceNumber: string;
      activityTitle: string;
      provinceName: string;
      dueAt: string;
      status: 'menunggu' | 'terlambat' | 'terpenuhi';
      remainingLabel: string;
    }[]
  >([]);

  const defaultForm = {
    activityName: '',
    proposalId: '',
    programId: '',
    activityMode: 'luring' as 'luring' | 'daring',
    regency: '',
    district: '',
    village: '',
    venueName: '',
    venueAddress: '',
    platformName: 'Zoom Meeting',
    platformLink: '',
    eventDate: new Date().toISOString().slice(0, 10),
    startTime: '09:00',
    endTime: '12:00',
    category: 'Edukasi & Pelestarian Budaya',
    participantCount: 40,
    summary: '',
    outcomes: '',
    obstacles: '',
    followUp: '',
    pdfFileId: null as string | null,
    pdfFileName: null as string | null,
    photoFileIds: [] as string[],
    photoNames: [] as string[],
  };

  const [form, setForm] = useState(defaultForm);

  const lklWorkDraft = useWorkDraft('lkl', 'new', form, {
    enabled: createOpen,
    dirty: formDirty,
    onApplyServerDraft: (payload) => {
      setForm({ ...defaultForm, ...payload });
      setFormDirty(true);
      notify('Draf LKL dari server diterapkan.', 'info');
    },
  });

  const load = async () => {
    setLoading(true);
    try {
      const [lRes, pRes, progRes, recapRes, oblRes] = await Promise.all([
        apiGet<{ reports: LklRecord[] }>('/api/lkl'),
        can('proposal', 'view') ? apiGet<{ proposals: ProposalRecord[] }>('/api/proposals') : Promise.resolve({ proposals: [] }),
        apiGet<{ programs: FlagshipProgramRecord[] }>('/api/programs').catch(() => ({ programs: [] })),
        apiGet<{ national: { totalReports: number; approvedReports: number; totalParticipants: number; provincesReporting: number } }>(
          '/api/lkl/recap',
          true
        ).catch(() => null),
        apiGet<{ obligations: typeof obligations }>('/api/lkl/obligations').catch(() => ({ obligations: [] })),
      ]);
      setReports(lRes.reports);
      setProposals(pRes.proposals);
      setPrograms(progRes.programs || []);
      if (recapRes?.national) setRecap(recapRes);
      setObligations(oblRes.obligations || []);
    } finally {
      setLoading(false);
    }
  };

  const loadLklDetailsExtra = async (lklId: string) => {
    try {
      const [cRes, rRes] = await Promise.all([
        apiGet<{ comments: typeof lklComments }>(`/api/lkl/${lklId}/comments`, true),
        apiGet<{ revisions: typeof lklRevisions }>(`/api/lkl/${lklId}/revisions`, true),
      ]);
      setLklComments(cRes.comments || []);
      setLklRevisions(rRes.revisions || []);
    } catch {
      setLklComments([]);
      setLklRevisions([]);
    }
  };

  const openLklDetail = (r: LklRecord, updateUrl = true) => {
    setSelected(r);
    setPreviewPdfId(r.pdfFileId);
    setReviewNote('');
    setReviseForm(
      r.status === 'perlu_revisi' || r.status === 'draft'
        ? {
            summary: r.summary,
            outcomes: r.outcomes,
            participantCount: r.participantCount,
            pdfFileId: r.pdfFileId,
            pdfFileName: r.pdfFileName,
          }
        : null
    );
    if (updateUrl) navigate(`/laporan-kegiatan/${r.id}`);
    void loadLklDetailsExtra(r.id);
  };

  useEffect(() => {
    load();
    setSyncQueue(loadLklSyncQueue(user?.id));
    const onOnline = () => {
      setIsOnline(true);
      if (user?.id && loadLklSyncQueue(user.id).length > 0) {
        void handleFlushQueue();
      }
    };
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [user?.id]);

  const openCreateModal = (updateUrl = true, prefillProposalId?: string) => {
    const qs = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
    const qpProposalId = prefillProposalId || qs?.get('proposalId') || '';
    const qpProgramId = qs?.get('programId') || '';
    const matchedProp = qpProposalId ? proposals.find((p) => p.id === qpProposalId) : undefined;
    setForm({
      ...defaultForm,
      proposalId: matchedProp?.id || qpProposalId,
      programId: matchedProp?.programId || qpProgramId,
      activityName: matchedProp?.title || '',
      eventDate: matchedProp?.eventDate || defaultForm.eventDate,
      regency: matchedProp?.location || '',
      activityMode: matchedProp?.activityMode === 'daring' ? 'daring' : 'luring',
    });
    setFormStep(0);
    setFormErrors([]);
    setSelected(null);
    const saved = loadOfflineDraft<typeof defaultForm>(user?.id, 'lkl_form');
    if (!qpProposalId && !qpProgramId && saved && saved.data && (saved.data.activityName || saved.data.summary || saved.data.outcomes)) {
      setOfflineDraftBanner(saved);
    } else {
      setOfflineDraftBanner(null);
    }
    setFormDirty(false);
    setCreateOpen(true);
    if (updateUrl) {
      navigate(qpProposalId ? `/laporan-kegiatan/baru?proposalId=${encodeURIComponent(qpProposalId)}` : '/laporan-kegiatan/baru');
    }
  };

  useEffect(() => {
    if (initialMode === 'create' && can('lkl', 'create')) {
      openCreateModal(false);
    } else if (initialMode === 'list') {
      setCreateOpen(false);
      setSelected(null);
    }
  }, [initialMode, proposals.length]);

  useEffect(() => {
    if (!createOpen || !formDirty) return;
    const t = window.setTimeout(() => {
      const savedIso = saveOfflineDraft(user?.id, 'lkl_form', form);
      if (savedIso) {
        setAutosavedAt(new Date(savedIso).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }));
      }
    }, 500);
    return () => window.clearTimeout(t);
  }, [createOpen, formDirty, form, user?.id]);

  useEffect(() => {
    if (!loading && initialMode === 'detail' && initialId && reports.length > 0) {
      const target = reports.find((r) => r.id === initialId || r.referenceNumber === initialId);
      if (target && selected?.id !== target.id) {
        openLklDetail(target, false);
      }
    }
  }, [loading, initialMode, initialId, reports]);

  const updateLklForm = (patch: Partial<typeof defaultForm>) => {
    setFormDirty(true);
    setFormErrors([]);
    setIncompleteSummary('');
    setFieldErrors((prev) => {
      const next = { ...prev };
      for (const k of Object.keys(patch)) delete next[k];
      return next;
    });
    setForm((prev) => ({ ...prev, ...patch }));
  };

  const closeCreateModal = () => {
    guardAction(() => {
      setFormDirty(false);
      setCreateOpen(false);
      navigate('/laporan-kegiatan');
    });
  };

  const saveLocalDraft = () => {
    const savedAt = saveOfflineDraft(user?.id, 'lkl_form', form);
    if (savedAt) {
      setFormDirty(false);
      setAutosavedAt(new Date(savedAt).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }));
      notify('Draft LKL tersimpan di perangkat Anda dan akan dipulihkan saat formulir dibuka lagi.', 'info');
    } else {
      notify('Tidak dapat menyimpan draft lokal.', 'error');
    }
  };

  const handleFlushQueue = async (forceOverwriteId?: string) => {
    if (!user?.id || syncingQueue) return;
    setSyncingQueue(true);
    try {
      const res = await flushLklSyncQueue(user.id, forceOverwriteId ? { forceOverwriteId } : undefined);
      setSyncQueue(res.remainingQueue);
      if (res.syncedCount > 0) {
        notify(`${res.syncedCount} draf LKL offline berhasil disinkronkan ke server.`, 'success');
        load();
      }
      if (res.conflictCount > 0) {
        notify(`${res.conflictCount} LKL mengalami konflik versi (409). Silakan selesaikan di antrean.`, 'warning');
      } else if (res.failedCount > 0) {
        notify(`${res.failedCount} LKL gagal disinkronkan. Coba lagi saat koneksi stabil.`, 'error');
      }
    } finally {
      setSyncingQueue(false);
    }
  };

  const handleSubmit = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (submitting) return;
    setSubmittedAttempt(true);
    const resVal = validateLklFull(
      { ...form, pdfUploadFailed, photoUploadFailed },
      { saveAsDraft: false, submittedAttempt: true, touchedSections }
    );
    if (!resVal.valid) {
      setFormErrors(resVal.errors);
      setFieldErrors(resVal.fieldErrors);
      setIncompleteSummary(resVal.summaryMessage);
      if (resVal.firstInvalidSectionIndex >= 0 && resVal.firstInvalidSectionIndex !== formStep) {
        setFormStep(resVal.firstInvalidSectionIndex);
      }
      notify(resVal.summaryMessage || resVal.errors[0], 'error');
      return;
    }
    setFormErrors([]);
    setFieldErrors({});
    setIncompleteSummary('');
    setSubmitting(true);
    try {
      if (typeof navigator !== 'undefined' && !navigator.onLine && user?.id) {
        const nextQueue = enqueueLklOfflineDraft(user.id, {
          offlineClientId: `lkl_off_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          title: form.activityName,
          provinceCode: user.provinceCode || '32',
          eventDate: form.eventDate,
          locationText:
            form.activityMode === 'daring'
              ? `Daring · ${form.platformName}`
              : `${form.venueName}, ${form.regency}`,
          participantCount: Number(form.participantCount) || 1,
          summary: form.summary,
          impactNotes: form.outcomes,
          checklist: [
            { label: 'Ringkasan kegiatan lengkap', done: Boolean(form.summary) },
            { label: 'Capaian terisi', done: Boolean(form.outcomes) },
          ],
          submitToReview: true,
        });
        setSyncQueue(nextQueue);
        clearOfflineDraft(user.id, 'lkl_form');
        setFormDirty(false);
        setCreateOpen(false);
        setForm(defaultForm);
        notify('Mode Offline: LKL dimasukkan ke antrean sinkronisasi lokal dan siap dikirim saat online.', 'info');
        navigate('/laporan-kegiatan');
        return;
      }

      const res = await apiPost<{ referenceNumber: string }>(
        '/api/lkl',
        {
          ...form,
          programId: form.programId || null,
        },
        false,
        { idempotencyKey: generateIdempotencyKey('lkl') }
      );
      clearOfflineDraft(user?.id, 'lkl_form');
      await lklWorkDraft.clearServerDraft().catch(() => {});
      setOfflineDraftBanner(null);
      setFormDirty(false);
      notify(`LKL ${res.referenceNumber} berhasil dikirim untuk pemeriksaan Koordinator Wilayah.`, 'success');
      setCreateOpen(false);
      setForm(defaultForm);
      navigate('/laporan-kegiatan');
      load();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal mengirim LKL.';
      if (user?.id && (msg.toLowerCase().includes('failed to fetch') || msg.toLowerCase().includes('network'))) {
        const nextQueue = enqueueLklOfflineDraft(user.id, {
          offlineClientId: `lkl_off_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          title: form.activityName,
          provinceCode: user.provinceCode || '32',
          eventDate: form.eventDate,
          locationText:
            form.activityMode === 'daring'
              ? `Daring · ${form.platformName}`
              : `${form.venueName}, ${form.regency}`,
          participantCount: Number(form.participantCount) || 1,
          summary: form.summary,
          impactNotes: form.outcomes,
          checklist: [],
          submitToReview: true,
        });
        setSyncQueue(nextQueue);
        clearOfflineDraft(user.id, 'lkl_form');
        setFormDirty(false);
        setCreateOpen(false);
        navigate('/laporan-kegiatan');
        notify('Koneksi terganggu: draf LKL disimpan ke antrean sinkronisasi offline.', 'info');
      } else {
        if (err instanceof ApiError && err.status === 422 && err.payload?.fieldErrors) {
          const srvFields = err.payload.fieldErrors as Record<string, string>;
          setFieldErrors(srvFields);
          setFormErrors(Object.values(srvFields));
          if (typeof err.payload.firstInvalidSectionIndex === 'number' && err.payload.firstInvalidSectionIndex >= 0) {
            setFormStep(err.payload.firstInvalidSectionIndex);
          }
        }
        notify(msg, 'error');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleReview = async (decision: 'diterima' | 'perlu_revisi' | 'ditolak') => {
    if (!selected) return;
    try {
      await apiPost(`/api/lkl/${selected.id}/review`, { decision, note: reviewNote });
      notify(`Pemeriksaan LKL selesai: ${decision.replace(/_/g, ' ')}.`, 'success');
      setSelected(null);
      setReviewNote('');
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menyimpan pemeriksaan LKL.', 'error');
    }
  };

  const handleReviseLkl = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selected || !reviseForm) return;
    try {
      const res = await apiPost<{ version: number }>(`/api/lkl/${selected.id}/revise`, reviseForm);
      notify(`Revisi LKL versi ${res.version} berhasil dikirim ulang untuk pemeriksaan.`, 'success');
      setSelected(null);
      setReviseForm(null);
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mengirim revisi LKL.', 'error');
    }
  };

  if (loading) return <LoadingSkeleton rows={5} />;

  const approvedProposals = proposals.filter((p) => p.status === 'disetujui');

  const paged = reports.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  if (createOpen) {
    return (
      <div className="space-y-6">
        <PageShellHeader
          breadcrumbs={[
            { label: 'Laporan Kegiatan (LKL)', onClick: closeCreateModal },
            { label: 'Kirim LKL Baru' },
          ]}
          title="Kirim Laporan Kegiatan Lapangan (LKL)"
          description="Lengkapi 4 langkah pelaporan luring atau daring agar Koordinator Wilayah dapat memverifikasi capaian kegiatan Anda."
          backLabel="Daftar LKL"
          onBack={closeCreateModal}
          hasUnsavedChanges={formDirty}
          actions={
            <AutosaveBadge
              status={lklWorkDraft.status}
              lastSavedAt={lklWorkDraft.lastSavedAt}
            />
          }
        />

        <OfflineSyncStatusStrip
          offline={!isOnline}
          queueCount={syncQueue.length}
          syncing={syncingQueue}
          onSyncNow={() => void handleFlushQueue()}
        />

        <GlassCard className="p-5 sm:p-6 space-y-4 text-xs">
          <DraftRecoveryAndConflictBanner
            serverDraft={lklWorkDraft.serverDraft}
            conflictInfo={lklWorkDraft.conflictInfo}
            onRecover={lklWorkDraft.recoverServerDraft}
            onDismiss={lklWorkDraft.dismissServerDraft}
            onReloadLatest={() => void lklWorkDraft.reloadLatestAfterConflict()}
            onForceOverwrite={() => void lklWorkDraft.forceSaveDraft()}
          />

          <PdfExtractHelper
            existingValues={{
              title: form.activityName,
              location: form.venueName,
              eventDate: form.eventDate,
              summary: form.summary,
            }}
            onApplyFields={(fields) => {
              updateLklForm({
                activityName: fields.title ?? form.activityName,
                venueName: fields.location ?? form.venueName,
                eventDate: fields.eventDate ?? form.eventDate,
                summary: fields.summary ?? form.summary,
              });
              notify('Data kegiatan dari PDF diterapkan ke formulir LKL.', 'success');
            }}
          />
          <GuidedStepperForm
            steps={[
              { id: 'identitas', title: 'Identitas & Proposal', description: 'Nama kegiatan, proposal & program' },
              { id: 'moda', title: 'Moda, Jadwal & Lokasi', description: 'Tempat luring/daring & peserta' },
              { id: 'capaian', title: 'Capaian & Berkas', description: 'Ringkasan, hasil, PDF & foto' },
              { id: 'konfirmasi', title: 'Ringkasan & Kirim', description: 'Periksa kelengkapan sebelum kirim' },
            ]}
            currentStep={formStep}
            onStepChange={(next) => {
              setTouchedSections((prev) => Array.from(new Set([...prev, formStep, next])));
              setFormStep(next);
            }}
            sectionStatuses={
              validateLklFull(
                { ...form, pdfUploadFailed, photoUploadFailed },
                { saveAsDraft: false, submittedAttempt, touchedSections }
              ).sectionStatuses
            }
            incompleteSummary={incompleteSummary}
            checklist={[
              { label: 'Nama kegiatan terisi (min. 4 huruf)', ok: form.activityName.trim().length >= 4 },
              {
                label: 'Lokasi / platform terisi',
                ok: Boolean(form.eventDate && form.participantCount >= 1) && (form.activityMode === 'luring' ? Boolean(form.regency.trim().length >= 2 && form.venueName.trim().length >= 2) : Boolean(form.platformName.trim().length >= 2)),
              },
              { label: 'Ringkasan & capaian terisi', ok: form.summary.trim().length >= 10 && form.outcomes.trim().length >= 5 },
              { label: 'PDF atau foto dokumentasi (opsional)', ok: Boolean(form.pdfFileId || form.photoFileIds.length > 0) && !pdfUploadFailed && !photoUploadFailed },
            ]}
            autosavedAt={autosavedAt}
            hasDraftRecovery={Boolean(offlineDraftBanner)}
            draftSavedAtLabel={offlineDraftBanner ? formatTanggalIndonesia(offlineDraftBanner.savedAt, true) : undefined}
            onRecoverDraft={() => {
              if (!offlineDraftBanner) return;
              setForm({ ...defaultForm, ...offlineDraftBanner.data });
              setOfflineDraftBanner(null);
              setFormDirty(true);
              notify('Draft LKL lokal dipulihkan.', 'info');
            }}
            onDiscardDraft={() => {
              clearOfflineDraft(user?.id, 'lkl_form');
              setOfflineDraftBanner(null);
            }}
            errors={formErrors}
            submitting={submitting}
            submitLabel={isOnline ? 'Konfirmasi & Kirim LKL' : 'Simpan ke Antrean Offline'}
            saveDraftLabel="Simpan Draft Lokal"
            onSaveDraft={saveLocalDraft}
            onSubmit={() => handleSubmit()}
          >
            {formStep === 0 && (
              <div className="space-y-3">
                <div>
                  <label htmlFor="lkl-name" className="block font-semibold mb-1">Nama Kegiatan *</label>
                  <input
                    id="lkl-name"
                    type="text"
                    required
                    aria-invalid={Boolean(fieldErrors.activityName)}
                    value={form.activityName}
                    onChange={(e) => updateLklForm({ activityName: e.target.value })}
                    placeholder="Contoh: Sosialisasi Budaya Masuk Sekolah SMAN 1"
                    className={`w-full rounded-xl border bg-white dark:bg-slate-950 px-3 py-2 text-sm ${
                      fieldErrors.activityName ? 'border-rose-500 ring-1 ring-rose-500/40' : 'border-slate-300 dark:border-slate-700'
                    }`}
                  />
                  {fieldErrors.activityName && <p className="text-[11px] text-rose-600 dark:text-rose-400 mt-1">{fieldErrors.activityName}</p>}
                  <GuidedFieldHint
                    hint="Samakan dengan judul proposal jika kegiatan ini tindak lanjut proposal yang telah disetujui."
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="lkl-prop" className="block font-semibold mb-1">Hubungkan ke Proposal Disetujui (Opsional)</label>
                    <select
                      id="lkl-prop"
                      value={form.proposalId}
                      onChange={(e) => {
                        const chosenId = e.target.value;
                        const prop = approvedProposals.find((p) => p.id === chosenId);
                        if (prop) {
                          updateLklForm({
                            proposalId: chosenId,
                            programId: prop.programId || form.programId,
                            activityName: form.activityName || prop.title,
                            eventDate: prop.eventDate || form.eventDate,
                            category: prop.category || form.category,
                            activityMode: prop.activityMode === 'daring' ? 'daring' : 'luring',
                            participantCount: prop.estimatedParticipants || form.participantCount,
                          });
                        } else {
                          updateLklForm({ proposalId: chosenId });
                        }
                      }}
                      className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                    >
                      <option value="">Kegiatan Non-Proposal (Mandiri)</option>
                      {approvedProposals.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.referenceNumber} — {p.title}
                        </option>
                      ))}
                    </select>
                    {approvedProposals.length === 0 && (
                      <p className="text-[11px] text-slate-500 mt-1">
                        Hanya proposal berstatus <strong>Disetujui</strong> yang dapat ditautkan ke LKL.
                      </p>
                    )}
                  </div>
                  <div>
                    <label htmlFor="lkl-prog" className="block font-semibold mb-1">Program Unggulan Terkait (Opsional)</label>
                    <select
                      id="lkl-prog"
                      value={form.programId}
                      onChange={(e) => updateLklForm({ programId: e.target.value })}
                      className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                    >
                      <option value="">Kegiatan Umum / Non-Program Unggulan</option>
                      {programs.map((pr) => (
                        <option key={pr.id} value={pr.id}>
                          {pr.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>
            )}

            {formStep === 1 && (
              <div className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                  <div>
                    <label htmlFor="lkl-mode" className="block font-semibold mb-1">Moda Kegiatan</label>
                    <select id="lkl-mode" value={form.activityMode} onChange={(e) => updateLklForm({ activityMode: e.target.value as 'luring' | 'daring' })} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2">
                      <option value="luring">Luring (Lokasi Fisik)</option>
                      <option value="daring">Daring (Platform Digital)</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor="lkl-date" className="block font-semibold mb-1">Tanggal *</label>
                    <input id="lkl-date" type="date" required aria-invalid={Boolean(fieldErrors.eventDate)} value={form.eventDate} onChange={(e) => updateLklForm({ eventDate: e.target.value })} className={`w-full rounded-xl border bg-white dark:bg-slate-950 px-3 py-2 ${fieldErrors.eventDate ? 'border-rose-500 ring-1 ring-rose-500/40' : 'border-slate-300 dark:border-slate-700'}`} />
                    {fieldErrors.eventDate && <p className="text-[11px] text-rose-600 dark:text-rose-400 mt-1">{fieldErrors.eventDate}</p>}
                  </div>
                  <div>
                    <label htmlFor="lkl-time" className="block font-semibold mb-1">Waktu Mulai</label>
                    <input id="lkl-time" type="time" value={form.startTime} onChange={(e) => updateLklForm({ startTime: e.target.value })} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2" />
                  </div>
                  <div>
                    <label htmlFor="lkl-count" className="block font-semibold mb-1">Jumlah Peserta *</label>
                    <input id="lkl-count" type="number" min={1} required aria-invalid={Boolean(fieldErrors.participantCount)} value={form.participantCount} onChange={(e) => updateLklForm({ participantCount: Number(e.target.value) })} className={`w-full rounded-xl border bg-white dark:bg-slate-950 px-3 py-2 ${fieldErrors.participantCount ? 'border-rose-500 ring-1 ring-rose-500/40' : 'border-slate-300 dark:border-slate-700'}`} />
                    {fieldErrors.participantCount && <p className="text-[11px] text-rose-600 dark:text-rose-400 mt-1">{fieldErrors.participantCount}</p>}
                  </div>
                </div>

                {form.activityMode === 'luring' ? (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3 rounded-xl bg-slate-50 dark:bg-slate-800/40">
                    <div>
                      <label htmlFor="lkl-reg" className="block font-semibold mb-1">Kabupaten / Kota *</label>
                      <input id="lkl-reg" required aria-invalid={Boolean(fieldErrors.regency)} value={form.regency} onChange={(e) => updateLklForm({ regency: e.target.value })} placeholder="Contoh: Kota Bandung" className={`w-full rounded-xl border bg-white dark:bg-slate-950 px-3 py-2 ${fieldErrors.regency ? 'border-rose-500 ring-1 ring-rose-500/40' : 'border-slate-300 dark:border-slate-700'}`} />
                      {fieldErrors.regency && <p className="text-[11px] text-rose-600 dark:text-rose-400 mt-1">{fieldErrors.regency}</p>}
                    </div>
                    <div>
                      <label htmlFor="lkl-venue" className="block font-semibold mb-1">Nama Tempat *</label>
                      <input id="lkl-venue" required aria-invalid={Boolean(fieldErrors.venueName)} value={form.venueName} onChange={(e) => updateLklForm({ venueName: e.target.value })} placeholder="Contoh: Aula SMAN 3 Bandung" className={`w-full rounded-xl border bg-white dark:bg-slate-950 px-3 py-2 ${fieldErrors.venueName ? 'border-rose-500 ring-1 ring-rose-500/40' : 'border-slate-300 dark:border-slate-700'}`} />
                      {fieldErrors.venueName && <p className="text-[11px] text-rose-600 dark:text-rose-400 mt-1">{fieldErrors.venueName}</p>}
                    </div>
                    <div className="sm:col-span-2">
                      <label htmlFor="lkl-addr" className="block font-semibold mb-1">Alamat Lengkap Tempat Kegiatan</label>
                      <input id="lkl-addr" value={form.venueAddress} onChange={(e) => updateLklForm({ venueAddress: e.target.value })} placeholder="Nama jalan, kecamatan..." className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2" />
                    </div>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3 rounded-xl bg-sky-50/60 dark:bg-sky-950/30">
                    <div>
                      <label htmlFor="lkl-plat" className="block font-semibold mb-1">Platform Daring *</label>
                      <input id="lkl-plat" required aria-invalid={Boolean(fieldErrors.platformName)} value={form.platformName} onChange={(e) => updateLklForm({ platformName: e.target.value })} className={`w-full rounded-xl border bg-white dark:bg-slate-950 px-3 py-2 ${fieldErrors.platformName ? 'border-rose-500 ring-1 ring-rose-500/40' : 'border-slate-300 dark:border-slate-700'}`} />
                      {fieldErrors.platformName && <p className="text-[11px] text-rose-600 dark:text-rose-400 mt-1">{fieldErrors.platformName}</p>}
                    </div>
                    <div>
                      <label htmlFor="lkl-link" className="block font-semibold mb-1">Tautan Kegiatan (Opsional)</label>
                      <input id="lkl-link" aria-invalid={Boolean(fieldErrors.platformLink)} value={form.platformLink} onChange={(e) => updateLklForm({ platformLink: e.target.value })} className={`w-full rounded-xl border bg-white dark:bg-slate-950 px-3 py-2 ${fieldErrors.platformLink ? 'border-rose-500 ring-1 ring-rose-500/40' : 'border-slate-300 dark:border-slate-700'}`} />
                      {fieldErrors.platformLink && <p className="text-[11px] text-rose-600 dark:text-rose-400 mt-1">{fieldErrors.platformLink}</p>}
                    </div>
                  </div>
                )}
              </div>
            )}

            {formStep === 2 && (
              <div className="space-y-3">
                <div>
                  <label htmlFor="lkl-sum" className="block font-semibold mb-1">Ringkasan Pelaksanaan *</label>
                  <textarea id="lkl-sum" rows={3} required aria-invalid={Boolean(fieldErrors.summary)} value={form.summary} onChange={(e) => updateLklForm({ summary: e.target.value })} placeholder="Uraikan jalannya acara, narasumber, dan keterlibatan pelajar..." className={`w-full rounded-xl border bg-white dark:bg-slate-950 px-3 py-2 ${fieldErrors.summary ? 'border-rose-500 ring-1 ring-rose-500/40' : 'border-slate-300 dark:border-slate-700'}`} />
                  {fieldErrors.summary && <p className="text-[11px] text-rose-600 dark:text-rose-400 mt-1">{fieldErrors.summary}</p>}
                </div>
                <div>
                  <label htmlFor="lkl-out" className="block font-semibold mb-1">Hasil &amp; Capaian Kegiatan *</label>
                  <textarea id="lkl-out" rows={2} required aria-invalid={Boolean(fieldErrors.outcomes)} value={form.outcomes} onChange={(e) => updateLklForm({ outcomes: e.target.value })} placeholder="Dampak nyata, karya budaya, atau tindak lanjut peserta..." className={`w-full rounded-xl border bg-white dark:bg-slate-950 px-3 py-2 ${fieldErrors.outcomes ? 'border-rose-500 ring-1 ring-rose-500/40' : 'border-slate-300 dark:border-slate-700'}`} />
                  {fieldErrors.outcomes && <p className="text-[11px] text-rose-600 dark:text-rose-400 mt-1">{fieldErrors.outcomes}</p>}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <FileDropzone
                    label="PDF LKL Resmi"
                    accept=".pdf,application/pdf"
                    moduleName="lkl"
                    uploadedFileName={form.pdfFileName}
                    onUploadStateChange={(st) => {
                      if (st === 'error') {
                        setPdfUploadFailed(true);
                        updateLklForm({ pdfFileId: null, pdfFileName: null });
                      } else if (st === 'success' || st === 'idle') {
                        setPdfUploadFailed(false);
                      }
                    }}
                    onUploaded={(res) => {
                      setPdfUploadFailed(false);
                      updateLklForm({ pdfFileId: res.fileId, pdfFileName: res.fileName });
                    }}
                  />
                  <FileDropzone
                    label="Foto Dokumentasi (JPG/PNG/WebP)"
                    accept="image/jpeg,image/png,image/webp"
                    moduleName="lkl"
                    uploadedFileName={form.photoNames.join(', ')}
                    onUploadStateChange={(st) => {
                      if (st === 'error') {
                        setPhotoUploadFailed(true);
                      } else if (st === 'success' || st === 'idle') {
                        setPhotoUploadFailed(false);
                      }
                    }}
                    onUploaded={(res) => {
                      setPhotoUploadFailed(false);
                      updateLklForm({
                        photoFileIds: [...form.photoFileIds, res.fileId],
                        photoNames: [...form.photoNames, res.fileName],
                      });
                    }}
                  />
                </div>
              </div>
            )}

            {formStep === 3 && (
              <div className="space-y-3">
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 p-4 space-y-2">
                  <p className="font-bold text-slate-900 dark:text-white">Ringkasan Akhir LKL Sebelum Dikirim</p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                    <p><strong>Kegiatan:</strong> {form.activityName || '—'}</p>
                    <p><strong>Moda &amp; Lokasi:</strong> {form.activityMode === 'daring' ? `Daring (${form.platformName})` : `Luring (${form.venueName || '—'}, ${form.regency || '—'})`}</p>
                    <p><strong>Tanggal &amp; Peserta:</strong> {form.eventDate ? formatTanggalIndonesia(form.eventDate) : '—'} · {form.participantCount} orang</p>
                    <p><strong>Lampiran:</strong> PDF {form.pdfFileName ? '✓' : 'Belum'} · {form.photoFileIds.length} foto</p>
                    <p className="sm:col-span-2"><strong>Ringkasan:</strong> {form.summary || '—'}</p>
                    <p className="sm:col-span-2"><strong>Capaian:</strong> {form.outcomes || '—'}</p>
                  </div>
                </div>
                <div className="rounded-xl bg-sky-50/80 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-800 p-3 text-xs text-slate-700 dark:text-slate-200 leading-relaxed">
                  <strong>Alur setelah dikirim:</strong> Koordinator Wilayah memeriksa kelengkapan PDF &amp; foto dokumentasi. Bila diterima, statistik program &amp; wilayah terbarui otomatis serta tugas pelaporan terkait ditandai selesai.
                </div>
              </div>
            )}
          </GuidedStepperForm>
        </GlassCard>

        <ConfirmDialog
          open={showConfirmDialog}
          title="Batalkan Pengisian LKL?"
          message="Anda memiliki isian LKL yang belum dikirim atau disimpan sebagai draft lokal. Yakin ingin keluar?"
          confirmLabel="Buang Perubahan"
          cancelLabel="Lanjutkan Mengisi"
          danger
          onConfirm={confirmLeave}
          onCancel={cancelLeave}
        />
      </div>
    );
  }

  if (selected) {
    return (
      <div className="space-y-6">
        <PageShellHeader
          breadcrumbs={[
            { label: 'Laporan Kegiatan (LKL)', onClick: () => { setSelected(null); setPreviewPdfId(null); setLightboxPhotoId(null); navigate('/laporan-kegiatan'); } },
            { label: selected.referenceNumber },
          ]}
          title={selected.activityName}
          description={`${selected.referenceNumber} · ${selected.submitterName} · ${selected.provinceName}`}
          backLabel="Daftar LKL"
          onBack={() => { setSelected(null); setPreviewPdfId(null); setLightboxPhotoId(null); navigate('/laporan-kegiatan'); }}
          actions={<StatusIndicator status={selected.status} />}
        />

        <GlassCard className="p-5 sm:p-6 space-y-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
            <span className="text-slate-500">Tanggal kegiatan: <strong className="text-slate-800 dark:text-slate-200">{formatTanggalIndonesia(selected.eventDate)}</strong></span>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  setPrintConfig({
                    template: 'lkl',
                    documentNumber: selected.referenceNumber,
                    title: selected.activityName,
                    subtitle: `Laporan Kegiatan Lapangan · ${selected.provinceName}`,
                    issuedDate: selected.eventDate,
                    metadata: [
                      { label: 'Pelapor', value: selected.submitterName },
                      { label: 'Wilayah', value: selected.provinceName },
                      { label: 'Moda & Lokasi', value: selected.activityMode === 'daring' ? `Daring (${selected.platformName || 'Online'})` : `${selected.venueName}, ${selected.regency}` },
                      { label: 'Tanggal & Waktu', value: `${formatTanggalIndonesia(selected.eventDate)} (${selected.startTime}–${selected.endTime})` },
                      { label: 'Jumlah Peserta', value: `${selected.participantCount} orang` },
                      { label: 'Ref Proposal', value: selected.proposalRef || 'Non-Proposal' },
                    ],
                    sections: [
                      { heading: 'Ringkasan Pelaksanaan', body: selected.summary },
                      { heading: 'Hasil & Dampak Kegiatan', body: selected.outcomes },
                      ...(selected.obstacles ? [{ heading: 'Kendala Lapangan', body: selected.obstacles }] : []),
                      ...(selected.followUp ? [{ heading: 'Rencana Tindak Lanjut', body: selected.followUp }] : []),
                    ],
                    photoFileIds: selected.photoFileIds,
                    signatoryName: selected.submitterName,
                    signatoryRole: 'Pelapor Kegiatan Lapangan',
                    signatoryLocation: selected.provinceName,
                  })
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold hover:border-[#0284C7]"
              >
                <Printer className="w-3.5 h-3.5 text-[#0284C7]" /> Cetak LKL A4
              </button>
              <a
                href={apiUrl(`/api/lkl/${selected.id}/pdf`)}
                download={`LKL-${selected.referenceNumber}.pdf`}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0B1F3A] text-white font-semibold hover:bg-[#132f57]"
              >
                <Download className="w-3.5 h-3.5" /> Unduh Rekap PDF
              </a>
              {selected.pdfFileId && (
                <>
                  <button
                    type="button"
                    onClick={() => setPreviewPdfId((prev) => (prev ? null : selected.pdfFileId))}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold hover:border-[#0284C7]"
                  >
                    <FileText className="w-3.5 h-3.5 text-[#0284C7]" /> {previewPdfId ? 'Sembunyikan PDF' : 'Tampilkan Pratinjau PDF'}
                  </button>
                  <a href={apiUrl(`/api/files/${selected.pdfFileId}`)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-50 dark:bg-sky-950 text-[#0284C7] font-semibold">
                    <Download className="w-3.5 h-3.5" /> Unduh PDF LKL
                  </a>
                </>
              )}
            </div>
          </div>

          <ProcessTracker entityType="lkl" entityId={selected.id} />

          {previewPdfId && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-700 overflow-hidden bg-slate-100 dark:bg-slate-950">
              <iframe
                title="Pratinjau PDF Laporan Kegiatan Lapangan"
                src={apiUrl(`/api/files/${previewPdfId}/preview`)}
                className="w-full h-[50vh] sm:h-[60vh]"
              />
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <p><strong>Moda:</strong> {selected.activityMode === 'daring' ? `Daring (${selected.platformName})` : `Luring (${selected.venueName}, ${selected.regency})`}</p>
            <p><strong>Peserta:</strong> {selected.participantCount} orang</p>
            <p><strong>Tanggal:</strong> {formatTanggalIndonesia(selected.eventDate)} ({selected.startTime}–{selected.endTime})</p>
            <p><strong>Ref Proposal:</strong> {selected.proposalRef || 'Kegiatan Non-Proposal'}</p>
          </div>

          <div>
            <p className="font-semibold">Ringkasan Kegiatan</p>
            <p className="text-slate-600 dark:text-slate-300 mt-1">{selected.summary}</p>
          </div>
          <div>
            <p className="font-semibold">Hasil & Dampak</p>
            <p className="text-slate-600 dark:text-slate-300 mt-1">{selected.outcomes}</p>
          </div>

          {selected.photoFileIds.length > 0 && (
            <div>
              <p className="font-semibold mb-2">Foto Dokumentasi ({selected.photoFileIds.length}) — klik foto untuk memperbesar</p>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {selected.photoFileIds.map((fid) => (
                  <button
                    key={fid}
                    type="button"
                    onClick={() => setLightboxPhotoId(fid)}
                    className="rounded-xl overflow-hidden border border-slate-200 dark:border-slate-700 hover:border-[#0284C7] transition-colors"
                  >
                    <img src={apiUrl(`/api/files/${fid}/preview`)} alt="Dokumentasi kegiatan" referrerPolicy="no-referrer" className="object-cover h-28 w-full" />
                  </button>
                ))}
              </div>
            </div>
          )}

          {selected.status === 'perlu_revisi' && can('lkl', 'edit') && reviseForm && (
            <form onSubmit={handleReviseLkl} className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-3">
              <p className="font-bold flex items-center gap-1.5 text-amber-700 dark:text-amber-300">
                <RotateCcw className="w-4 h-4" /> Perbaiki &amp; Kirim Revisi LKL
              </p>
              {selected.reviewNote && (
                <p className="rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 p-2.5 text-amber-900 dark:text-amber-200">
                  Catatan Peninjau: {selected.reviewNote}
                </p>
              )}
              <div>
                <label className="block font-semibold mb-1">Ringkasan Pelaksanaan *</label>
                <textarea
                  rows={2}
                  required
                  value={reviseForm.summary}
                  onChange={(e) => setReviseForm({ ...reviseForm, summary: e.target.value })}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold mb-1">Hasil &amp; Capaian *</label>
                  <input
                    required
                    value={reviseForm.outcomes}
                    onChange={(e) => setReviseForm({ ...reviseForm, outcomes: e.target.value })}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Jumlah Peserta</label>
                  <input
                    type="number"
                    min={1}
                    required
                    value={reviseForm.participantCount}
                    onChange={(e) => setReviseForm({ ...reviseForm, participantCount: Number(e.target.value) })}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                  />
                </div>
              </div>
              <FileDropzone
                label="Unggah PDF LKL Revisi (Opsional)"
                accept=".pdf,application/pdf"
                moduleName="lkl"
                uploadedFileName={reviseForm.pdfFileName}
                onUploaded={(res) => setReviseForm({ ...reviseForm, pdfFileId: res.fileId, pdfFileName: res.fileName })}
              />
              <button type="submit" className="px-4 py-2 rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white font-semibold">
                Kirim Revisi LKL
              </button>
            </form>
          )}

          {selected.status === 'draft' && can('lkl', 'edit') && (
            <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
              <p className="text-slate-600 dark:text-slate-300">
                LKL ini masih berstatus <strong>Draft</strong> dan belum dikirim ke peninjau wilayah.
              </p>
              <button
                type="button"
                onClick={async () => {
                  try {
                    const res = await fetch(apiUrl(`/api/lkl/${selected.id}`), {
                      method: 'PATCH',
                      credentials: 'include',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ submitNow: true }),
                    });
                    if (!res.ok) {
                      const d = await res.json().catch(() => ({}));
                      throw new Error(d.error || 'Gagal mengirim draft LKL.');
                    }
                    notify('Draft LKL berhasil dikirim ke Koordinator Wilayah.', 'success');
                    await load();
                    setSelected(null);
                  } catch (err) {
                    notify(err instanceof Error ? err.message : 'Gagal mengirim draft LKL.', 'error');
                  }
                }}
                className="px-4 py-2 rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white font-semibold"
              >
                Kirim Draft LKL Sekarang
              </button>
            </div>
          )}

          {/* Section-level Reviewer Comments & Revision History */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 pt-3 border-t border-slate-200 dark:border-slate-800">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3 bg-slate-50/60 dark:bg-slate-900/40">
              <p className="font-bold text-slate-900 dark:text-white">Catatan Pemeriksaan per Bagian</p>
              {lklComments.length === 0 ? (
                <p className="text-slate-500">Belum ada komentar pemeriksaan per bagian.</p>
              ) : (
                <div className="space-y-2 max-h-52 overflow-y-auto">
                  {lklComments.map((c) => (
                    <div key={c.id} className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-2.5">
                      <div className="flex items-center justify-between gap-2 text-[11px]">
                        <span className="font-semibold text-[#0284C7] uppercase">{c.section_key}</span>
                        <span className="text-slate-400">{formatTanggalIndonesia(c.created_at, true)}</span>
                      </div>
                      <p className="font-semibold text-slate-900 dark:text-white mt-0.5">{c.author_name}</p>
                      <p className="text-slate-600 dark:text-slate-300 mt-0.5">{c.comment}</p>
                    </div>
                  ))}
                </div>
              )}
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!commentBody.trim()) return;
                  setSavingComment(true);
                  try {
                    await apiPost(`/api/lkl/${selected.id}/comments`, {
                      sectionKey: commentSectionKey,
                      comment: commentBody.trim(),
                    });
                    setCommentBody('');
                    notify('Catatan pemeriksaan bagian berhasil ditambahkan.', 'success');
                    await loadLklDetailsExtra(selected.id);
                  } catch (err) {
                    notify(err instanceof Error ? err.message : 'Gagal menambah catatan bagian.', 'error');
                  } finally {
                    setSavingComment(false);
                  }
                }}
                className="flex flex-wrap gap-2 pt-1"
              >
                <select
                  value={commentSectionKey}
                  onChange={(e) => setCommentSectionKey(e.target.value)}
                  className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5"
                >
                  <option value="ringkasan">Ringkasan</option>
                  <option value="capaian">Capaian &amp; Dampak</option>
                  <option value="peserta">Data Peserta</option>
                  <option value="dokumentasi">Foto &amp; PDF</option>
                  <option value="umum">Umum</option>
                </select>
                <input
                  value={commentBody}
                  onChange={(e) => setCommentBody(e.target.value)}
                  placeholder="Tulis catatan atau tanggapan bagian..."
                  className="flex-1 min-w-[180px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5"
                />
                <button
                  type="submit"
                  disabled={savingComment}
                  className="px-3 py-1.5 rounded-lg bg-[#0284C7] text-white font-semibold disabled:opacity-60"
                >
                  Kirim
                </button>
              </form>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3 bg-slate-50/60 dark:bg-slate-900/40">
              <p className="font-bold text-slate-900 dark:text-white">Riwayat Revisi LKL</p>
              {lklRevisions.length === 0 ? (
                <p className="text-slate-500">Belum ada riwayat revisi tercatat.</p>
              ) : (
                <div className="space-y-2 max-h-52 overflow-y-auto">
                  {lklRevisions.map((rev) => (
                    <div key={rev.id} className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-bold text-[#0284C7]">Revisi v{rev.version_number}</span>
                        <span className="text-[11px] text-slate-400">{formatTanggalIndonesia(rev.created_at, true)}</span>
                      </div>
                      {rev.revision_note && <p className="text-slate-600 dark:text-slate-300 mt-1">{rev.revision_note}</p>}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {can('lkl', 'review') && user?.role !== 'duta' && (
            <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <p className="font-bold">Pemeriksaan Koordinator Wilayah</p>
                {selected.activityMode === 'luring' && user?.role === 'koordinator_wilayah' && (
                  <button type="button" onClick={() => setLocModalOpen(true)} className="inline-flex items-center gap-1 text-[#0284C7] font-semibold hover:underline">
                    <MapPin className="w-3.5 h-3.5" /> Verifikasi Lokasi Wilayah
                  </button>
                )}
              </div>
              <input value={reviewNote} onChange={(e) => setReviewNote(e.target.value)} placeholder="Catatan pemeriksaan atau arahan revisi..." className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2" />
              <div className="flex flex-wrap gap-2">
                <button type="button" onClick={() => setPendingReview('diterima')} className="px-3.5 py-2 rounded-xl bg-emerald-600 text-white font-semibold">Terima LKL</button>
                <button type="button" onClick={() => handleReview('perlu_revisi')} className="px-3.5 py-2 rounded-xl bg-amber-500 text-white font-semibold">Minta Revisi</button>
                <button type="button" onClick={() => setPendingReview('ditolak')} className="px-3.5 py-2 rounded-xl bg-rose-600 text-white font-semibold">Tolak</button>
              </div>
            </div>
          )}
        </GlassCard>

        <Modal
          open={Boolean(lightboxPhotoId)}
          onClose={() => setLightboxPhotoId(null)}
          title="Pratinjau Dokumentasi Foto"
          maxWidth="max-w-3xl"
        >
          {lightboxPhotoId && (
            <img
              src={apiUrl(`/api/files/${lightboxPhotoId}/preview`)}
              alt="Dokumentasi kegiatan LKL"
              className="w-full max-h-[70vh] object-contain rounded-xl bg-slate-950"
            />
          )}
        </Modal>

        <LocationVerifyModal
          open={locModalOpen}
          onClose={() => setLocModalOpen(false)}
          provinceCode={user?.provinceCode || '32'}
          provinceName={user?.provinceName || 'Jawa Barat'}
          actionType="verifikasi_lkl_luring"
          onVerified={() => setLocModalOpen(false)}
        />

        <ConfirmDialog
          open={Boolean(pendingReview)}
          title={pendingReview === 'diterima' ? 'Terima LKL & Selesaikan Tugas Pelaporan?' : 'Konfirmasi Penolakan LKL'}
          message={
            pendingReview === 'diterima'
              ? 'Menerima LKL ini akan otomatis menyelesaikan tugas dokumentasi & pelaporan terkait pada proposal yang terhubung.'
              : 'LKL yang ditolak tidak dapat diajukan ulang pada laporan yang sama. Pastikan catatan alasan sudah lengkap.'
          }
          confirmLabel={pendingReview === 'diterima' ? 'Ya, Terima LKL' : 'Ya, Tolak LKL'}
          danger={pendingReview === 'ditolak'}
          onConfirm={() => {
            const d = pendingReview;
            setPendingReview(null);
            if (d) handleReview(d);
          }}
          onCancel={() => setPendingReview(null)}
        />

        <A4PrintModal
          open={Boolean(printConfig)}
          config={printConfig}
          onClose={() => setPrintConfig(null)}
        />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">Laporan Kegiatan Lapangan (LKL)</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Pelaporan digital luring & daring terhubung dengan proposal, pratinjau PDF nyaman di desktop & mobile, serta galeri dokumentasi.
          </p>
        </div>
        {can('lkl', 'create') && (
          <button
            type="button"
            onClick={() => openCreateModal(true)}
            className="motion-cta inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white text-xs font-semibold"
          >
            <Plus className="w-4 h-4" /> Kirim LKL Baru
          </button>
        )}
      </div>

      <OfflineSyncStatusStrip
        offline={!isOnline}
        queueCount={syncQueue.length}
        syncing={syncingQueue}
        onSyncNow={() => void handleFlushQueue()}
      />

      {recap && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <GlassCard className="p-4">
            <p className="text-[11px] font-semibold text-slate-500 uppercase">Total LKL Terdata</p>
            <p className="font-display text-2xl font-bold text-slate-900 dark:text-white mt-1 tabular-nums">
              {recap.national.totalReports}
            </p>
          </GlassCard>
          <GlassCard className="p-4">
            <p className="text-[11px] font-semibold text-slate-500 uppercase">LKL Diterima</p>
            <p className="font-display text-2xl font-bold text-emerald-600 mt-1 tabular-nums">
              {recap.national.approvedReports}
            </p>
          </GlassCard>
          <GlassCard className="p-4">
            <p className="text-[11px] font-semibold text-slate-500 uppercase">Total Penerima Manfaat</p>
            <p className="font-display text-2xl font-bold text-[#0284C7] mt-1 tabular-nums">
              {recap.national.totalParticipants.toLocaleString('id-ID')}
            </p>
          </GlassCard>
          <GlassCard className="p-4">
            <p className="text-[11px] font-semibold text-slate-500 uppercase">Provinsi Melapor</p>
            <p className="font-display text-2xl font-bold text-slate-900 dark:text-white mt-1 tabular-nums">
              {recap.national.provincesReporting} / 38
            </p>
          </GlassCard>
        </div>
      )}

      {(() => {
        const activeObs = obligations.filter((o) => o.status !== 'terpenuhi');
        if (activeObs.length === 0) return null;
        return (
          <GlassCard className="p-4 sm:p-5 space-y-3 border-amber-300/80 dark:border-amber-800/80 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                  Kewajiban LKL Pascakegiatan — Batas 7 Hari ({activeObs.length})
                </h2>
                <p className="text-[11px] text-slate-500">
                  Kegiatan proposal yang telah selesai dilaksanakan wajib segera dilaporkan melalui LKL sebelum batas 7 hari berakhir.
                </p>
              </div>
            </div>
            <div className="divide-y divide-slate-200/70 dark:divide-zinc-800">
              {activeObs.slice(0, 6).map((ob) => (
                <div key={ob.id} className="py-2.5 flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-mono font-bold text-[#0284C7]">{ob.referenceNumber}</span>
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-semibold uppercase ${
                          ob.status === 'terlambat'
                            ? 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-200'
                            : 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-200'
                        }`}
                      >
                        {ob.status} · {ob.remainingLabel}
                      </span>
                    </div>
                    <p className="font-semibold text-slate-900 dark:text-white mt-0.5">{ob.activityTitle}</p>
                    <p className="text-[11px] text-slate-500">
                      {ob.provinceName} · Batas kumpul: {formatTanggalIndonesia(ob.dueAt, true)}
                    </p>
                  </div>
                  {can('lkl', 'create') && (
                    <button
                      type="button"
                      onClick={() => openCreateModal(true, ob.proposalId)}
                      className="px-3 py-1.5 rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white font-semibold shrink-0"
                    >
                      Buat LKL
                    </button>
                  )}
                </div>
              ))}
            </div>
          </GlassCard>
        );
      })()}

      {syncQueue.length > 0 && (
        <GlassCard className="p-4 sm:p-5 space-y-3 text-xs border-amber-200 dark:border-amber-800/80">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                <UploadCloud className="w-4 h-4 text-[#0284C7]" /> Antrean Sinkronisasi LKL Lokal ({syncQueue.length})
              </h2>
              <p className="text-[11px] text-slate-500">
                Menyimpan draf offline secara aman dan mendeteksi konflik versi (409) saat sinkronisasi.
              </p>
            </div>
            {isOnline && (
              <button
                type="button"
                disabled={syncingQueue}
                onClick={() => void handleFlushQueue()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0284C7] text-white font-semibold disabled:opacity-60"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncingQueue ? 'animate-spin' : ''}`} /> Sinkronkan Semua
              </button>
            )}
          </div>
          <div className="divide-y divide-slate-200/70 dark:divide-slate-800">
            {syncQueue.map((item) => (
              <div key={item.offlineClientId} className="py-2.5 flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-semibold text-slate-900 dark:text-white">{item.title}</p>
                  <p className="text-[11px] text-slate-500">
                    {item.locationText} · {item.participantCount} peserta ·{' '}
                    <span className={item.syncState === 'konflik' ? 'text-rose-600 font-bold' : 'text-[#0284C7] font-semibold'}>
                      {item.syncState.replace(/_/g, ' ')}
                    </span>
                  </p>
                  {item.lastError && <p className="text-[11px] text-rose-600 dark:text-rose-400 mt-0.5">{item.lastError}</p>}
                </div>
                <div className="flex flex-wrap gap-2">
                  {item.syncState === 'konflik' && isOnline && (
                    <button
                      type="button"
                      onClick={() => void handleFlushQueue(item.offlineClientId)}
                      className="px-2.5 py-1.5 rounded-lg bg-amber-600 text-white font-semibold"
                    >
                      Timpa Versi Server
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      if (user?.id) {
                        setSyncQueue(removeLklQueueItem(user.id, item.offlineClientId));
                        notify('Item antrean lokal dihapus.', 'info');
                      }
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 font-semibold"
                  >
                    <Trash2 className="w-3 h-3" /> Buang Draf Lokal
                  </button>
                </div>
              </div>
            ))}
          </div>
        </GlassCard>
      )}

      <GlassCard className="p-5 space-y-4">
        {reports.length === 0 ? (
          <EmptyState
            title="Belum ada LKL terkirim"
            description="Setelah melaksanakan kegiatan, kirimkan LKL beserta PDF laporan dan foto dokumentasi."
            actionLabel={can('lkl', 'create') ? 'Buat LKL Pertama' : undefined}
            onAction={can('lkl', 'create') ? () => openCreateModal(true) : undefined}
          />
        ) : (
          <>
            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <tr>
                    <th className="py-2.5 pr-4">Nomor LKL</th>
                    <th className="py-2.5 pr-4">Nama Kegiatan & Moda</th>
                    <th className="py-2.5 pr-4">Pelapor & Wilayah</th>
                    <th className="py-2.5 pr-4 text-right">Peserta</th>
                    <th className="py-2.5 pr-4">Status</th>
                    <th className="py-2.5 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/60 dark:divide-slate-800">
                  {paged.map((r) => (
                    <tr key={r.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                      <td className="py-3 pr-4 font-mono tabular-nums">
                        <p className="font-semibold text-[#0284C7]">{r.referenceNumber}</p>
                        {r.proposalRef && <p className="text-[11px] text-slate-400">Ref: {r.proposalRef}</p>}
                      </td>
                      <td className="py-3 pr-4">
                        <p className="font-semibold text-slate-900 dark:text-white">{r.activityName}</p>
                        <p className="text-[11px] text-slate-500">
                          {r.activityMode === 'daring' ? `Daring · ${r.platformName}` : `Luring · ${r.venueName || r.regency}`}
                        </p>
                      </td>
                      <td className="py-3 pr-4">
                        <p>{r.submitterName}</p>
                        <p className="text-[11px] text-slate-500">{r.provinceName} · {formatTanggalIndonesia(r.eventDate)}</p>
                      </td>
                      <td className="py-3 pr-4 text-right font-mono tabular-nums">{r.participantCount}</td>
                      <td className="py-3 pr-4"><StatusIndicator status={r.status} /></td>
                      <td className="py-3 text-right">
                        <button
                          type="button"
                          onClick={() => openLklDetail(r, true)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-[#0284C7] hover:text-white font-semibold"
                        >
                          <Eye className="w-3.5 h-3.5" /> Periksa
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Mobile Cards */}
            <div className="md:hidden divide-y divide-slate-200/70 dark:divide-slate-800 text-xs">
              {paged.map((r) => (
                <div key={r.id} className="py-3.5 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="font-mono text-[11px] text-[#0284C7]">{r.referenceNumber}</p>
                      <p className="text-sm font-bold text-slate-900 dark:text-white">{r.activityName}</p>
                      <p className="text-[11px] text-slate-500">
                        {r.submitterName} · {r.provinceName} · {r.participantCount} peserta
                      </p>
                    </div>
                    <StatusIndicator status={r.status} />
                  </div>
                  <button
                    type="button"
                    onClick={() => openLklDetail(r, true)}
                    className="w-full min-h-[40px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 font-semibold"
                  >
                    <Eye className="w-3.5 h-3.5" /> Buka Laporan & Pratinjau PDF
                  </button>
                </div>
              ))}
            </div>

            <Pagination page={page} totalItems={reports.length} pageSize={PAGE_SIZE} onPageChange={setPage} />
          </>
        )}
      </GlassCard>
    </div>
  );
}
