import React, { useEffect, useState } from 'react';
import { AlertTriangle, Calendar, CheckSquare, Download, Edit3, Eye, FileText, History, Info, Plus, Printer, RefreshCw, RotateCcw, Send, Trash2 } from 'lucide-react';
import { ApiError, apiGet, apiPatch, apiPost, apiUrl, generateIdempotencyKey } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { useUnsavedChanges } from '../hooks/useUnsavedChanges';
import {
  ConfirmDialog,
  EmptyState,
  FileDropzone,
  GlassCard,
  LoadingSkeleton,
  PageShellHeader,
  Pagination,
  StatusIndicator,
} from '../components/ui';
import { GuidedFieldHint, GuidedStepperForm } from '../components/GuidedStepperForm';
import { ProcessTracker } from '../components/ProcessTracker';
import { A4PrintModal, type PrintDocumentConfig } from '../components/print/A4PrintEngine';
import type { FlagshipProgramRecord, ProposalRecord } from '../lib/types';
import { formatTanggalIndonesia, OFFICIAL_BIDANGS, ROLE_LABELS } from '../lib/rbac';
import { clearOfflineDraft, loadOfflineDraft, saveOfflineDraft } from '../lib/offlineDraft';
import { validateProposalFull } from '../lib/workflowValidation';
import { PdfExtractHelper } from '../components/PdfExtractHelper';
import { AutosaveBadge, DraftRecoveryAndConflictBanner, useWorkDraft } from '../components/AutosaveStatus';

const PAGE_SIZE = 10;

function getNextActionSummary(p: ProposalRecord): string {
  switch (p.status) {
    case 'draft':
      return 'Langkah Berikutnya: Lengkapi rincian kegiatan dan klik "Kirim Pengajuan" agar dapat diperiksa peninjau.';
    case 'diajukan':
    case 'pemeriksaan_administrasi':
    case 'pemeriksaan_wilayah':
    case 'menunggu_persetujuan_nasional':
      return `Langkah Berikutnya: Menunggu pemeriksaan & keputusan dari ${ROLE_LABELS[p.assignedApproverRole] || p.assignedApproverRole.replace(/_/g, ' ')}.`;
    case 'perlu_revisi':
      return 'Langkah Berikutnya: Pengaju wajib mengunggah revisi PDF sesuai catatan pemeriksaan di bawah.';
    case 'disetujui':
      return 'Langkah Berikutnya: Proposal telah disetujui. Laksanakan kegiatan lalu kirim Laporan Kegiatan Lapangan (LKL).';
    case 'ditolak':
      return 'Status Final: Proposal ditolak. Periksa catatan keputusan bila ingin mengajukan proposal baru.';
    default:
      return 'Proposal diarsipkan dalam catatan organisasi.';
  }
}

export function ProposalsPage({
  initialMode = 'list',
  initialId,
}: {
  initialMode?: 'list' | 'create' | 'detail';
  initialId?: string;
}) {
  const { user, can, notify, navigate } = useAuth();
  const [proposals, setProposals] = useState<(ProposalRecord & { bidangRelevant?: boolean })[]>([]);
  const [matrixRules, setMatrixRules] = useState<Record<string, unknown>[]>([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [formDirty, setFormDirty] = useState(false);
  const { showConfirmDialog, guardAction, confirmLeave, cancelLeave } = useUnsavedChanges(formDirty);
  const [statusFilter, setStatusFilter] = useState('');
  const [bidangOnly, setBidangOnly] = useState(false);
  const [includeTrash, setIncludeTrash] = useState(false);
  const [page, setPage] = useState(1);

  const [createOpen, setCreateOpen] = useState(false);
  const [formStep, setFormStep] = useState(0);
  const [formErrors, setFormErrors] = useState<string[]>([]);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [incompleteSummary, setIncompleteSummary] = useState('');
  const [touchedSections, setTouchedSections] = useState<number[]>([0]);
  const [submittedAttempt, setSubmittedAttempt] = useState(false);
  const [pdfUploadFailed, setPdfUploadFailed] = useState(false);
  const [autosavedAt, setAutosavedAt] = useState<string | null>(null);
  const [editingDraftId, setEditingDraftId] = useState<string | null>(null);
  const [editingUpdatedAt, setEditingUpdatedAt] = useState<string | null>(null);
  const [conflictLatest, setConflictLatest] = useState<Record<string, unknown> | null>(null);
  const [confirmTrashProposal, setConfirmTrashProposal] = useState<ProposalRecord | null>(null);
  const [selected, setSelected] = useState<ProposalRecord | null>(null);
  const [versions, setVersions] = useState<Record<string, unknown>[]>([]);
  const [decisionNote, setDecisionNote] = useState('');
  const [reviseNote, setReviseNote] = useState('');
  const [reviseFile, setReviseFile] = useState<{ fileId: string; fileName: string } | null>(null);
  const [showMatrix, setShowMatrix] = useState(false);
  const [previewPdfId, setPreviewPdfId] = useState<string | null>(null);
  const [printConfig, setPrintConfig] = useState<PrintDocumentConfig | null>(null);
  const [duplicateMatches, setDuplicateMatches] = useState<
    { id: string; referenceNumber: string; title: string; eventDate: string; provinceName: string; status: string }[]
  >([]);
  const [pendingDecision, setPendingDecision] = useState<'disetujui' | 'ditolak' | null>(null);
  const [changeRequests, setChangeRequests] = useState<
    {
      id: string;
      requestType: string;
      requestedEventDate: string | null;
      requestedLocation: string | null;
      requestedBudgetNotes: string;
      reason: string;
      status: string;
      requesterUserId: string;
      requesterName: string;
      decisionNote: string | null;
      createdAt: string;
    }[]
  >([]);
  const [crForm, setCrForm] = useState({
    requestType: 'jadwal_dan_anggaran',
    requestedEventDate: '',
    requestedLocation: '',
    requestedBudgetNotes: '',
    reason: '',
  });
  const [realizationForm, setRealizationForm] = useState({
    realizationBudgetPlanned: 0,
    realizationBudgetActual: 0,
    realizationSummary: '',
    realizationOutcomes: '',
  });
  const [savingExtra, setSavingExtra] = useState(false);
  const [completingProposal, setCompletingProposal] = useState(false);
  const [proposalObligations, setProposalObligations] = useState<
    Record<
      string,
      {
        id: string;
        proposalId: string;
        status: string;
        dueAt: string;
        remainingLabel: string;
        activityCompletedAt: string;
      }
    >
  >({});

  const [programs, setPrograms] = useState<FlagshipProgramRecord[]>([]);
  const [offlineDraftBanner, setOfflineDraftBanner] = useState<{ savedAt: string; data: typeof defaultForm } | null>(null);

  const defaultForm = {
    title: '',
    bidang: OFFICIAL_BIDANGS[3].id as string,
    programId: '',
    category: 'Lokakarya / Literasi Pelajar',
    riskLevel: 'sedang' as 'rendah' | 'sedang' | 'tinggi',
    usesDpbiIdentity: true,
    externalPermitNeeded: false,
    objective: '',
    targetAudience: 'Pelajar SMA/SMK/MA',
    eventDate: '2026-12-10',
    eventTime: '09:00 - 13:00 WIB',
    location: '',
    estimatedParticipants: 50,
    activityMode: 'luring' as 'luring' | 'daring' | 'hibrida',
    pdfFileId: null as string | null,
    pdfFileName: null as string | null,
  };

  const [form, setForm] = useState(defaultForm);

  const proposalWorkDraft = useWorkDraft('proposal', editingDraftId || 'new', form, {
    enabled: createOpen,
    dirty: formDirty,
    onApplyServerDraft: (payload) => {
      setForm({ ...defaultForm, ...payload });
      setFormDirty(true);
      notify('Draf proposal dari server diterapkan.', 'info');
    },
  });

  const loadObligations = async () => {
    try {
      const res = await apiGet<{
        obligations: {
          id: string;
          proposalId: string;
          status: string;
          dueAt: string;
          remainingLabel: string;
          activityCompletedAt: string;
        }[];
      }>('/api/lkl/obligations');
      const map: typeof proposalObligations = {};
      for (const ob of res.obligations || []) {
        map[ob.proposalId] = ob;
      }
      setProposalObligations(map);
    } catch {
      // Optional enrichment
    }
  };

  useEffect(() => {
    apiGet<{ programs: FlagshipProgramRecord[] }>('/api/programs')
      .then((res) => setPrograms(res.programs || []))
      .catch(() => setPrograms([]));
    if (can('lkl', 'view')) {
      void loadObligations();
    }
  }, []);

  const load = (onlyMyBidang = bidangOnly, withTrash = includeTrash) => {
    setLoading(true);
    const qs = new URLSearchParams();
    if (onlyMyBidang) qs.set('bidangOnly', '1');
    if (withTrash) qs.set('includeDeleted', '1');
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    apiGet<{ proposals: (ProposalRecord & { bidangRelevant?: boolean })[]; matrixRules: Record<string, unknown>[] }>(
      `/api/proposals${suffix}`
    )
      .then((res) => {
        setProposals(res.proposals);
        setMatrixRules(res.matrixRules);
      })
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load(bidangOnly, includeTrash);
  }, [bidangOnly, includeTrash]);
  useEffect(() => {
    setPage(1);
  }, [statusFilter, bidangOnly, includeTrash]);

  useEffect(() => {
    if (initialMode === 'create' && can('proposal', 'create')) {
      setEditingDraftId(null);
      setEditingUpdatedAt(null);
      setConflictLatest(null);
      setFormStep(0);
      setFormErrors([]);
      setForm(defaultForm);
      setFormDirty(false);
      setSelected(null);
      const saved = loadOfflineDraft<typeof defaultForm>(user?.id, 'proposal_form');
      setOfflineDraftBanner(saved ? { savedAt: saved.savedAt, data: saved.data } : null);
      setCreateOpen(true);
    } else if (initialMode === 'list') {
      setCreateOpen(false);
      setSelected(null);
    }
  }, [initialMode]);

  const loadChangeRequests = async (proposalId: string) => {
    try {
      const crRes = await apiGet<{ changeRequests: typeof changeRequests }>(`/api/proposals/${proposalId}/change-requests`);
      setChangeRequests(crRes.changeRequests || []);
    } catch {
      setChangeRequests([]);
    }
  };

  const openDetail = async (p: ProposalRecord, updateUrl = true) => {
    setSelected(p);
    setDecisionNote('');
    setReviseNote('');
    setReviseFile(null);
    setPreviewPdfId(null);
    const pAny = p as unknown as Record<string, unknown>;
    setRealizationForm({
      realizationBudgetPlanned: Number(pAny.realizationBudgetPlanned ?? pAny.realization_budget_planned ?? 0),
      realizationBudgetActual: Number(pAny.realizationBudgetActual ?? pAny.realization_budget_actual ?? 0),
      realizationSummary: String(pAny.realizationSummary ?? pAny.realization_summary ?? ''),
      realizationOutcomes: String(pAny.realizationOutcomes ?? pAny.realization_outcomes ?? ''),
    });
    if (updateUrl) navigate(`/proposal/${p.id}`);
    try {
      const vRes = await apiGet<{ versions: Record<string, unknown>[] }>(`/api/proposals/${p.id}/versions`);
      setVersions(vRes.versions);
    } catch {
      setVersions([]);
    }
    await loadChangeRequests(p.id);
  };

  useEffect(() => {
    if (!loading && initialMode === 'detail' && initialId && proposals.length > 0) {
      const target = proposals.find((p) => p.id === initialId || p.referenceNumber === initialId);
      if (target && selected?.id !== target.id) {
        openDetail(target, false);
      }
    }
  }, [loading, initialMode, initialId, proposals]);

  const openEditDraft = (p: ProposalRecord) => {
    setEditingDraftId(p.id);
    setEditingUpdatedAt(p.updatedAt);
    setConflictLatest(null);
    setFormStep(0);
    setFormErrors([]);
    setFieldErrors({});
    setIncompleteSummary('');
    setTouchedSections([0]);
    setSubmittedAttempt(false);
    setPdfUploadFailed(false);
    setOfflineDraftBanner(null);
    setForm({
      title: p.title,
      bidang: p.bidang,
      programId: p.programId || '',
      category: p.category,
      riskLevel: p.riskLevel,
      usesDpbiIdentity: p.usesDpbiIdentity,
      externalPermitNeeded: p.externalPermitNeeded,
      objective: p.objective,
      targetAudience: p.targetAudience,
      eventDate: p.eventDate,
      eventTime: p.eventTime,
      location: p.location,
      estimatedParticipants: p.estimatedParticipants,
      activityMode: p.activityMode,
      pdfFileId: p.pdfFileId,
      pdfFileName: p.pdfFileName,
    });
    setFormDirty(false);
    setCreateOpen(true);
  };

  const updateProposalForm = (patch: Partial<typeof defaultForm>) => {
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

  useEffect(() => {
    if (!createOpen || editingDraftId || !formDirty) return;
    const t = window.setTimeout(() => {
      const savedIso = saveOfflineDraft(user?.id, 'proposal_form', form);
      if (savedIso) {
        setAutosavedAt(new Date(savedIso).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }));
      }
    }, 500);
    return () => window.clearTimeout(t);
  }, [createOpen, editingDraftId, formDirty, form, user?.id]);

  useEffect(() => {
    if (!createOpen) {
      setDuplicateMatches([]);
      return;
    }
    const cleanTitle = form.title.trim();
    if (cleanTitle.length < 4) {
      setDuplicateMatches([]);
      return;
    }
    const timer = window.setTimeout(() => {
      const qs = new URLSearchParams({
        title: cleanTitle,
        eventDate: form.eventDate || '',
      });
      if (editingDraftId) qs.set('excludeId', editingDraftId);
      apiGet<{
        duplicates: { id: string; referenceNumber: string; title: string; eventDate: string; provinceName: string; status: string }[];
      }>(`/api/proposals/check-duplicate?${qs.toString()}`)
        .then((res) => setDuplicateMatches(res.duplicates || []))
        .catch(() => setDuplicateMatches([]));
    }, 350);
    return () => window.clearTimeout(timer);
  }, [createOpen, form.title, form.eventDate, editingDraftId]);

  const closeCreateModal = () => {
    guardAction(() => {
      setFormDirty(false);
      setCreateOpen(false);
      navigate('/proposal');
    });
  };

  const submitProposal = async (saveAsDraft: boolean) => {
    if (submitting) return;
    setSubmittedAttempt(!saveAsDraft);
    const resVal = validateProposalFull(
      { ...form, pdfUploadFailed },
      { saveAsDraft, submittedAttempt: !saveAsDraft, touchedSections }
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
    setConflictLatest(null);
    setSubmitting(true);
    try {
      if (editingDraftId) {
        await apiPatch(`/api/proposals/${editingDraftId}`, {
          ...form,
          programId: form.programId || null,
          submitNow: !saveAsDraft,
          expectedUpdatedAt: editingUpdatedAt || undefined,
        });
        notify(
          saveAsDraft ? 'Draft proposal diperbarui.' : 'Draft proposal berhasil dikirim untuk pemeriksaan.',
          'success'
        );
      } else {
        const res = await apiPost<{ referenceNumber: string; assignedApproverRole: string }>(
          '/api/proposals',
          {
            ...form,
            programId: form.programId || null,
            saveAsDraft,
          },
          false,
          { idempotencyKey: generateIdempotencyKey('prop') }
        );
        clearOfflineDraft(user?.id, 'proposal_form');
        setOfflineDraftBanner(null);
        notify(
          saveAsDraft
            ? `Draft ${res.referenceNumber} tersimpan. Anda dapat melengkapinya kapan saja.`
            : `Proposal ${res.referenceNumber} diajukan. Peninjau: ${res.assignedApproverRole.replace(/_/g, ' ')}.`,
          'success'
        );
      }
      setFormDirty(false);
      await proposalWorkDraft.clearServerDraft().catch(() => {});
      setCreateOpen(false);
      setEditingDraftId(null);
      setEditingUpdatedAt(null);
      setForm(defaultForm);
      navigate('/proposal');
      load();
    } catch (err) {
      if (err instanceof ApiError && err.status === 409 && err.conflict) {
        setConflictLatest(err.latestRecord || { status: 'diperbarui' });
      }
      if (err instanceof ApiError && err.status === 422 && err.payload?.fieldErrors) {
        const srvFields = err.payload.fieldErrors as Record<string, string>;
        setFieldErrors(srvFields);
        setFormErrors(Object.values(srvFields));
        if (typeof err.payload.firstInvalidSectionIndex === 'number' && err.payload.firstInvalidSectionIndex >= 0) {
          setFormStep(err.payload.firstInvalidSectionIndex);
        }
      }
      notify(err instanceof Error ? err.message : 'Gagal menyimpan proposal.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSoftDeleteDraft = async (p: ProposalRecord) => {
    try {
      await apiPost(`/api/proposals/${p.id}/soft-delete`, {});
      notify(`Draft ${p.referenceNumber} dipindahkan ke Tempat Sampah Draft.`, 'info');
      setConfirmTrashProposal(null);
      if (selected?.id === p.id) setSelected(null);
      load(bidangOnly, includeTrash);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menghapus draft proposal.', 'error');
    }
  };

  const handleRestoreDraft = async (p: ProposalRecord) => {
    try {
      await apiPost(`/api/proposals/${p.id}/restore`, {});
      notify(`Draft ${p.referenceNumber} berhasil dipulihkan.`, 'success');
      load(bidangOnly, includeTrash);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memulihkan draft proposal.', 'error');
    }
  };

  const handleDecide = async (decision: 'disetujui' | 'perlu_revisi' | 'ditolak') => {
    if (!selected) return;
    try {
      await apiPost(`/api/proposals/${selected.id}/decide`, { decision, note: decisionNote });
      notify(`Keputusan proposal: ${decision.replace(/_/g, ' ')}.`, 'success');
      setSelected(null);
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memproses keputusan.', 'error');
    }
  };

  const handleRevise = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selected) return;
    try {
      const res = await apiPost<{ version: number }>(`/api/proposals/${selected.id}/revise`, {
        pdfFileId: reviseFile?.fileId,
        pdfFileName: reviseFile?.fileName,
        changeNote: reviseNote,
      });
      notify(`Revisi versi ${res.version} berhasil diunggah. Versi lama tetap tersimpan.`, 'success');
      setSelected(null);
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mengunggah revisi.', 'error');
    }
  };

  if (loading) return <LoadingSkeleton rows={5} />;

  const filtered = proposals.filter((p) => !statusFilter || p.status === statusFilter);
  const paged = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  if (createOpen) {
    return (
      <div className="space-y-6">
        <PageShellHeader
          breadcrumbs={[
            { label: 'Proposal Kegiatan', onClick: closeCreateModal },
            { label: editingDraftId ? 'Lanjutkan Draft Proposal' : 'Ajukan Proposal Baru' },
          ]}
          title={editingDraftId ? 'Lanjutkan Draft Proposal' : 'Ajukan Proposal Kegiatan Baru'}
          description="Ikuti 4 langkah terstruktur di bawah agar proposal lengkap, bebas duplikasi, dan cepat ditinjau."
          backLabel="Daftar Proposal"
          onBack={closeCreateModal}
          hasUnsavedChanges={formDirty}
          actions={
            <AutosaveBadge
              status={proposalWorkDraft.status}
              lastSavedAt={proposalWorkDraft.lastSavedAt}
            />
          }
        />

        <GlassCard className="p-5 sm:p-6 space-y-4 text-xs">
          <DraftRecoveryAndConflictBanner
            serverDraft={proposalWorkDraft.serverDraft}
            conflictInfo={proposalWorkDraft.conflictInfo}
            onRecover={proposalWorkDraft.recoverServerDraft}
            onDismiss={proposalWorkDraft.dismissServerDraft}
            onReloadLatest={() => void proposalWorkDraft.reloadLatestAfterConflict()}
            onForceOverwrite={() => void proposalWorkDraft.forceSaveDraft()}
          />

          <PdfExtractHelper
            existingValues={{
              title: form.title,
              location: form.location,
              eventDate: form.eventDate,
              summary: form.objective,
            }}
            onApplyFields={(fields) => {
              updateProposalForm({
                title: fields.title ?? form.title,
                location: fields.location ?? form.location,
                eventDate: fields.eventDate ?? form.eventDate,
                objective: fields.summary ?? form.objective,
              });
              notify('Data proposal dari PDF diterapkan ke formulir.', 'success');
            }}
          />
          {conflictLatest && (
            <div
              role="alert"
              className="rounded-xl border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 p-3 flex flex-wrap items-center justify-between gap-2 text-rose-900 dark:text-rose-200"
            >
              <div>
                <p className="font-bold">Konflik Versi Terdeteksi (409)</p>
                <p className="text-[11px]">
                  Proposal ini baru saja diperbarui di sesi lain. Muat ulang versi terbaru agar tidak menimpa data terbaru.
                </p>
              </div>
              <button
                type="button"
                onClick={async () => {
                  const fresh = await apiGet<{ proposals: ProposalRecord[] }>('/api/proposals');
                  const match = fresh.proposals.find((x) => x.id === editingDraftId);
                  setProposals(fresh.proposals);
                  if (match) {
                    openEditDraft(match);
                    notify('Versi proposal terbaru berhasil dimuat ulang.', 'info');
                  } else {
                    setConflictLatest(null);
                  }
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-600 text-white font-semibold"
              >
                <RefreshCw className="w-3.5 h-3.5" /> Muat Versi Terbaru
              </button>
            </div>
          )}

          {duplicateMatches.length > 0 && (
            <div
              role="alert"
              className="rounded-xl border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/50 p-3 space-y-1 text-amber-900 dark:text-amber-200"
            >
              <p className="font-bold flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4 shrink-0" /> Proposal Serupa Ditemukan di Tanggal / Judul Terdekat
              </p>
              {duplicateMatches.map((d) => (
                <p key={d.id} className="text-[11px]">
                  <span className="font-mono font-semibold">{d.referenceNumber}</span> · {d.title} ({d.provinceName} · {d.eventDate} · {d.status.replace(/_/g, ' ')})
                </p>
              ))}
            </div>
          )}

          <GuidedStepperForm
            steps={[
              { id: 'identitas', title: 'Identitas & Program', description: 'Judul, bidang, kategori & risiko' },
              { id: 'jadwal', title: 'Jadwal & Lokasi', description: 'Tanggal, moda & estimasi peserta' },
              { id: 'tujuan', title: 'Tujuan & Berkas PDF', description: 'Sasaran, kepatuhan & lampiran' },
              { id: 'konfirmasi', title: 'Ringkasan & Kirim', description: 'Periksa akhir sebelum pengajuan' },
            ]}
            currentStep={formStep}
            onStepChange={(next) => {
              setTouchedSections((prev) => Array.from(new Set([...prev, formStep, next])));
              setFormStep(next);
            }}
            sectionStatuses={
              validateProposalFull(
                { ...form, pdfUploadFailed },
                { saveAsDraft: false, submittedAttempt, touchedSections }
              ).sectionStatuses
            }
            incompleteSummary={incompleteSummary}
            checklist={[
              { label: 'Judul kegiatan (min. 4 huruf)', ok: form.title.trim().length >= 4 },
              { label: 'Jadwal & lokasi terisi', ok: Boolean(form.eventDate && form.location.trim().length >= 3 && form.estimatedParticipants >= 1) },
              { label: 'Tujuan kegiatan (min. 10 huruf)', ok: form.objective.trim().length >= 10 && form.targetAudience.trim().length >= 2 },
              { label: 'Dokumen PDF terunggah (opsional)', ok: Boolean(form.pdfFileId) && !pdfUploadFailed },
            ]}
            autosavedAt={!editingDraftId ? autosavedAt : null}
            hasDraftRecovery={Boolean(offlineDraftBanner && !editingDraftId)}
            draftSavedAtLabel={offlineDraftBanner ? formatTanggalIndonesia(offlineDraftBanner.savedAt, true) : undefined}
            onRecoverDraft={() => {
              if (!offlineDraftBanner) return;
              setForm({ ...defaultForm, ...offlineDraftBanner.data });
              setFormDirty(true);
              setOfflineDraftBanner(null);
              notify('Draf proposal lokal dipulihkan.', 'info');
            }}
            onDiscardDraft={() => {
              clearOfflineDraft(user?.id, 'proposal_form');
              setOfflineDraftBanner(null);
            }}
            errors={formErrors}
            submitting={submitting}
            submitLabel={editingDraftId ? 'Kirim Pengajuan dari Draft' : 'Konfirmasi & Kirim Proposal'}
            saveDraftLabel={editingDraftId ? 'Perbarui Draft' : 'Simpan Draft'}
            onSaveDraft={() => submitProposal(true)}
            onSubmit={() => submitProposal(false)}
          >
            {formStep === 0 && (
              <div className="space-y-3">
                <div>
                  <label htmlFor="prop-title" className="block font-semibold mb-1">Judul Kegiatan *</label>
                  <input
                    id="prop-title"
                    type="text"
                    required
                    aria-invalid={Boolean(fieldErrors.title)}
                    value={form.title}
                    onChange={(e) => updateProposalForm({ title: e.target.value })}
                    placeholder="Contoh: Gelar Sastra & Aksara Daerah Pelajar"
                    className={`w-full rounded-xl border bg-white dark:bg-slate-950 px-3 py-2 text-sm ${
                      fieldErrors.title ? 'border-rose-500 ring-1 ring-rose-500/40' : 'border-slate-300 dark:border-slate-700'
                    }`}
                  />
                  {fieldErrors.title && <p className="text-[11px] font-medium text-rose-600 dark:text-rose-400 mt-1">{fieldErrors.title}</p>}
                  <GuidedFieldHint
                    hint="Gunakan nama kegiatan yang spesifik agar mudah ditelusuri di pusat persetujuan."
                    example="Lokakarya Aksara Nusantara SMA Se-Jawa Barat"
                  />
                </div>
                <div>
                  <label htmlFor="prop-prog" className="block font-semibold mb-1">Program Unggulan Terkait (Opsional)</label>
                  <select
                    id="prop-prog"
                    value={form.programId}
                    onChange={(e) => updateProposalForm({ programId: e.target.value })}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                  >
                    <option value="">-- Tidak Terkait Program Khusus / Reguler --</option>
                    {programs.map((prog) => (
                      <option key={prog.id} value={prog.id}>
                        {prog.name} ({prog.periodLabel})
                      </option>
                    ))}
                  </select>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label htmlFor="prop-bidang" className="block font-semibold mb-1">Bidang</label>
                    <select id="prop-bidang" value={form.bidang} onChange={(e) => updateProposalForm({ bidang: e.target.value })} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2">
                      {!OFFICIAL_BIDANGS.some((b) => b.id === form.bidang) && form.bidang && (
                        <option value={form.bidang}>{form.bidang}</option>
                      )}
                      {OFFICIAL_BIDANGS.map((b) => (
                        <option key={b.code} value={b.id}>
                          {b.number}. {b.id}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="prop-cat" className="block font-semibold mb-1">Kategori</label>
                    <input id="prop-cat" type="text" required value={form.category} onChange={(e) => updateProposalForm({ category: e.target.value })} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2" />
                  </div>
                  <div>
                    <label htmlFor="prop-risk" className="block font-semibold mb-1">Tingkat Risiko</label>
                    <select id="prop-risk" value={form.riskLevel} onChange={(e) => updateProposalForm({ riskLevel: e.target.value as 'rendah' | 'sedang' | 'tinggi' })} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2">
                      <option value="rendah">Rendah (Internal / Kecil)</option>
                      <option value="sedang">Sedang (Lintas Sekolah)</option>
                      <option value="tinggi">Tinggi (Publik / Mitra Besar)</option>
                    </select>
                  </div>
                </div>
              </div>
            )}

            {formStep === 1 && (
              <div className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label htmlFor="prop-date" className="block font-semibold mb-1">Tanggal Kegiatan *</label>
                    <input id="prop-date" type="date" required aria-invalid={Boolean(fieldErrors.eventDate)} value={form.eventDate} onChange={(e) => updateProposalForm({ eventDate: e.target.value })} className={`w-full rounded-xl border bg-white dark:bg-slate-950 px-3 py-2 ${fieldErrors.eventDate ? 'border-rose-500 ring-1 ring-rose-500/40' : 'border-slate-300 dark:border-slate-700'}`} />
                    {fieldErrors.eventDate && <p className="text-[11px] text-rose-600 dark:text-rose-400 mt-1">{fieldErrors.eventDate}</p>}
                  </div>
                  <div>
                    <label htmlFor="prop-time" className="block font-semibold mb-1">Waktu Pelaksanaan</label>
                    <input id="prop-time" type="text" value={form.eventTime} onChange={(e) => updateProposalForm({ eventTime: e.target.value })} placeholder="09:00 - 13:00 WIB" className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2" />
                  </div>
                  <div>
                    <label htmlFor="prop-mode" className="block font-semibold mb-1">Moda Pelaksanaan</label>
                    <select id="prop-mode" value={form.activityMode} onChange={(e) => updateProposalForm({ activityMode: e.target.value as 'luring' | 'daring' | 'hibrida' })} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2">
                      <option value="luring">Luring (Tatap Muka)</option>
                      <option value="daring">Daring (Online)</option>
                      <option value="hibrida">Hibrida</option>
                    </select>
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="sm:col-span-2">
                    <label htmlFor="prop-loc" className="block font-semibold mb-1">Lokasi / Platform Kegiatan *</label>
                    <input id="prop-loc" type="text" aria-invalid={Boolean(fieldErrors.location)} value={form.location} onChange={(e) => updateProposalForm({ location: e.target.value })} placeholder="Nama gedung/sekolah atau platform daring" className={`w-full rounded-xl border bg-white dark:bg-slate-950 px-3 py-2 ${fieldErrors.location ? 'border-rose-500 ring-1 ring-rose-500/40' : 'border-slate-300 dark:border-slate-700'}`} />
                    {fieldErrors.location && <p className="text-[11px] text-rose-600 dark:text-rose-400 mt-1">{fieldErrors.location}</p>}
                    <GuidedFieldHint
                      hint="Cantumkan nama sekolah/gedung beserta kota atau nama platform siaran."
                      example="Aula SMAN 3 Bandung / Zoom Meeting Nasional"
                    />
                  </div>
                  <div>
                    <label htmlFor="prop-part" className="block font-semibold mb-1">Estimasi Peserta *</label>
                    <input id="prop-part" type="number" min={1} required aria-invalid={Boolean(fieldErrors.estimatedParticipants)} value={form.estimatedParticipants} onChange={(e) => updateProposalForm({ estimatedParticipants: Number(e.target.value) })} className={`w-full rounded-xl border bg-white dark:bg-slate-950 px-3 py-2 ${fieldErrors.estimatedParticipants ? 'border-rose-500 ring-1 ring-rose-500/40' : 'border-slate-300 dark:border-slate-700'}`} />
                    {fieldErrors.estimatedParticipants && <p className="text-[11px] text-rose-600 dark:text-rose-400 mt-1">{fieldErrors.estimatedParticipants}</p>}
                  </div>
                </div>
              </div>
            )}

            {formStep === 2 && (
              <div className="space-y-3">
                <div>
                  <label htmlFor="prop-target" className="block font-semibold mb-1">Sasaran Peserta *</label>
                  <input id="prop-target" type="text" aria-invalid={Boolean(fieldErrors.targetAudience)} value={form.targetAudience} onChange={(e) => updateProposalForm({ targetAudience: e.target.value })} className={`w-full rounded-xl border bg-white dark:bg-slate-950 px-3 py-2 ${fieldErrors.targetAudience ? 'border-rose-500 ring-1 ring-rose-500/40' : 'border-slate-300 dark:border-slate-700'}`} />
                  {fieldErrors.targetAudience && <p className="text-[11px] text-rose-600 dark:text-rose-400 mt-1">{fieldErrors.targetAudience}</p>}
                </div>
                <div>
                  <label htmlFor="prop-obj" className="block font-semibold mb-1">Tujuan &amp; Sasaran Kegiatan *</label>
                  <textarea id="prop-obj" rows={3} required aria-invalid={Boolean(fieldErrors.objective)} value={form.objective} onChange={(e) => updateProposalForm({ objective: e.target.value })} placeholder="Jelaskan tujuan, manfaat budaya bagi pelajar, dan keluaran terukur..." className={`w-full rounded-xl border bg-white dark:bg-slate-950 px-3 py-2 ${fieldErrors.objective ? 'border-rose-500 ring-1 ring-rose-500/40' : 'border-slate-300 dark:border-slate-700'}`} />
                  {fieldErrors.objective && <p className="text-[11px] text-rose-600 dark:text-rose-400 mt-1">{fieldErrors.objective}</p>}
                </div>
                <div className="flex flex-wrap gap-4 py-1">
                  <label className="inline-flex items-center gap-2">
                    <input type="checkbox" checked={form.usesDpbiIdentity} onChange={(e) => updateProposalForm({ usesDpbiIdentity: e.target.checked })} />
                    <span>Menggunakan Identitas Resmi DPBI</span>
                  </label>
                  <label className="inline-flex items-center gap-2">
                    <input type="checkbox" checked={form.externalPermitNeeded} onChange={(e) => updateProposalForm({ externalPermitNeeded: e.target.checked })} />
                    <span>Memerlukan Izin Eksternal / Mitra</span>
                  </label>
                </div>
                <FileDropzone
                  label="Unggah Dokumen Proposal Utama (PDF)"
                  accept=".pdf,application/pdf"
                  moduleName="proposal"
                  uploadedFileName={form.pdfFileName}
                  onUploadStateChange={(st) => {
                    if (st === 'error') {
                      setPdfUploadFailed(true);
                      updateProposalForm({ pdfFileId: null, pdfFileName: null });
                    } else if (st === 'success' || st === 'idle') {
                      setPdfUploadFailed(false);
                    }
                  }}
                  onUploaded={(res) => {
                    setPdfUploadFailed(false);
                    updateProposalForm({ pdfFileId: res.fileId, pdfFileName: res.fileName });
                  }}
                />
              </div>
            )}

            {formStep === 3 && (
              <div className="space-y-3">
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 p-4 space-y-2.5">
                  <p className="text-xs font-bold text-slate-900 dark:text-white">Ringkasan Akhir Sebelum Dikirim</p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                    <p><strong>Judul:</strong> {form.title || '—'}</p>
                    <p><strong>Bidang:</strong> {form.bidang}</p>
                    <p><strong>Kategori &amp; Risiko:</strong> {form.category} ({form.riskLevel})</p>
                    <p><strong>Jadwal:</strong> {form.eventDate ? formatTanggalIndonesia(form.eventDate) : '—'} ({form.eventTime})</p>
                    <p><strong>Moda &amp; Lokasi:</strong> {form.activityMode} · {form.location || '—'}</p>
                    <p><strong>Estimasi Peserta:</strong> {form.estimatedParticipants} orang</p>
                    <p className="sm:col-span-2"><strong>Berkas PDF:</strong> {form.pdfFileName || 'Belum diunggah (dapat menyusul jika draft)'}</p>
                    <p className="sm:col-span-2"><strong>Tujuan:</strong> {form.objective || '—'}</p>
                  </div>
                </div>
                <div className="rounded-xl bg-sky-50/80 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-800 p-3 text-xs text-slate-700 dark:text-slate-200 leading-relaxed">
                  <strong>Apa yang terjadi setelah dikirim?</strong> Sistem menerbitkan nomor referensi otomatis, menetapkan batas SLA 72 jam kepada peninjau ({form.riskLevel === 'tinggi' || form.externalPermitNeeded ? 'Pengurus Nasional' : 'Koordinator Wilayah'}), dan mencatat setiap tahap pada Pelacak Proses.
                </div>
              </div>
            )}
          </GuidedStepperForm>
        </GlassCard>

        <ConfirmDialog
          open={showConfirmDialog}
          title="Batalkan Perubahan Proposal?"
          message="Anda memiliki perubahan formulir proposal yang belum disimpan. Yakin ingin keluar dan membuang perubahan?"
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
            { label: 'Proposal Kegiatan', onClick: () => { setSelected(null); navigate('/proposal'); } },
            { label: selected.referenceNumber },
          ]}
          title={selected.title}
          description={`${selected.referenceNumber} · Versi ${selected.version} · Peninjau: ${ROLE_LABELS[selected.assignedApproverRole] || selected.assignedApproverRole.replace(/_/g, ' ')}`}
          backLabel="Daftar Proposal"
          onBack={() => { setSelected(null); navigate('/proposal'); }}
          actions={<StatusIndicator status={selected.status} />}
        />

        <GlassCard className="p-5 sm:p-6 space-y-5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
            <span className="text-slate-500">Diajukan oleh <strong className="text-slate-800 dark:text-slate-200">{selected.applicantName}</strong> ({selected.provinceName})</span>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  setPrintConfig({
                    template: 'proposal',
                    documentNumber: selected.referenceNumber,
                    title: selected.title,
                    subtitle: `${selected.bidang} · ${selected.category}`,
                    issuedDate: selected.createdAt,
                    metadata: [
                      { label: 'Pengaju', value: selected.applicantName },
                      { label: 'Wilayah', value: selected.provinceName },
                      { label: 'Angkatan', value: selected.batchName },
                      { label: 'Jadwal', value: `${formatTanggalIndonesia(selected.eventDate)} (${selected.eventTime})` },
                      { label: 'Moda & Peserta', value: `${selected.activityMode} · ${selected.estimatedParticipants} orang` },
                      { label: 'Status', value: selected.status.replace(/_/g, ' ') },
                    ],
                    sections: [
                      { heading: 'Tujuan & Sasaran Kegiatan', body: selected.objective },
                      { heading: 'Lokasi / Platform & Target Audiens', body: `${selected.location || '—'} · Target: ${selected.targetAudience}` },
                      ...(selected.decisionNote
                        ? [{ heading: `Catatan Keputusan (${selected.decidedBy || 'Peninjau'})`, body: selected.decisionNote }]
                        : []),
                    ],
                    signatoryName: selected.decidedBy || selected.applicantName,
                    signatoryRole: selected.decidedBy ? 'Pejabat Penyetuju Proposal DPBI' : 'Pengaju Proposal',
                    signatoryLocation: selected.provinceName,
                  })
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold hover:border-[#0284C7]"
              >
                <Printer className="w-3.5 h-3.5 text-[#0284C7]" /> Cetak Ringkasan A4
              </button>
              {selected.pdfFileId && (
                <>
                  <button
                    type="button"
                    onClick={() => setPreviewPdfId((prev) => (prev ? null : selected.pdfFileId))}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold hover:border-[#0284C7]"
                  >
                    <FileText className="w-3.5 h-3.5 text-[#0284C7]" /> {previewPdfId ? 'Tutup Pratinjau' : 'Pratinjau PDF'}
                  </button>
                  <a
                    href={apiUrl(`/api/files/${selected.pdfFileId}`)}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-50 dark:bg-sky-950 text-[#0284C7] font-semibold"
                  >
                    <Download className="w-3.5 h-3.5" /> Unduh ({selected.pdfFileName})
                  </a>
                </>
              )}
            </div>
          </div>

          <ProcessTracker entityType="proposal" entityId={selected.id} />

          <div className="rounded-xl bg-sky-50/70 dark:bg-sky-950/30 border border-sky-200/80 dark:border-sky-800/60 p-3 space-y-2">
            <div className="flex items-start gap-2.5">
              <Info className="w-4 h-4 text-[#0284C7] shrink-0 mt-0.5" />
              <p className="text-slate-700 dark:text-slate-200 leading-relaxed">{getNextActionSummary(selected)}</p>
            </div>
            {selected.status === 'disetujui' && (
              <div className="space-y-2.5 pl-6">
                {proposalObligations[selected.id] && (
                  <div
                    className={`rounded-lg border px-3 py-2 text-[11px] flex flex-wrap items-center justify-between gap-2 ${
                      proposalObligations[selected.id].status === 'terpenuhi'
                        ? 'border-emerald-300 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-200'
                        : proposalObligations[selected.id].status === 'terlambat'
                        ? 'border-rose-300 bg-rose-50/80 dark:bg-rose-950/40 text-rose-800 dark:text-rose-200'
                        : 'border-amber-300 bg-amber-50/80 dark:bg-amber-950/40 text-amber-800 dark:text-amber-200'
                    }`}
                  >
                    <span>
                      <strong>Kewajiban LKL 7 Hari:</strong>{' '}
                      {proposalObligations[selected.id].status === 'terpenuhi'
                        ? 'Sudah Terpenuhi'
                        : `Batas ${formatTanggalIndonesia(proposalObligations[selected.id].dueAt)} (${proposalObligations[selected.id].remainingLabel})`}
                    </span>
                    <span className="font-mono uppercase font-semibold">{proposalObligations[selected.id].status}</span>
                  </div>
                )}
                <div className="flex flex-wrap gap-2">
                  {!proposalObligations[selected.id] && can('proposal', 'edit') && (
                    <button
                      type="button"
                      disabled={completingProposal}
                      onClick={async () => {
                        setCompletingProposal(true);
                        try {
                          await apiPost(`/api/proposals/${encodeURIComponent(selected.id)}/complete`, {});
                          notify('Kegiatan ditandai selesai. Batas pengumpulan LKL 7 hari telah dibuka.', 'success');
                          await loadObligations();
                        } catch (err) {
                          notify(err instanceof Error ? err.message : 'Gagal menandai penyelesaian kegiatan.', 'error');
                        } finally {
                          setCompletingProposal(false);
                        }
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold disabled:opacity-60"
                    >
                      {completingProposal ? 'Memproses...' : 'Tandai Kegiatan Selesai'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setSelected(null);
                      navigate('/kalender');
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-sky-200 dark:border-sky-800 text-[#0284C7] font-semibold"
                  >
                    <Calendar className="w-3.5 h-3.5" /> Lihat Agenda di Kalender
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSelected(null);
                      navigate('/tugas');
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-sky-200 dark:border-sky-800 text-[#0284C7] font-semibold"
                  >
                    <CheckSquare className="w-3.5 h-3.5" /> Buka 4 Checklist Tugas
                  </button>
                  {can('lkl', 'create') && (
                    <button
                      type="button"
                      onClick={() => {
                        const targetProposalId = selected.id;
                        setSelected(null);
                        navigate(`/laporan-kegiatan/baru?proposalId=${encodeURIComponent(targetProposalId)}`);
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#0284C7] text-white font-semibold"
                    >
                      Buat LKL Terkait
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>

          {previewPdfId && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-700 overflow-hidden bg-slate-100 dark:bg-slate-950">
              <iframe
                title="Pratinjau Dokumen Proposal PDF"
                src={apiUrl(`/api/files/${previewPdfId}/preview`)}
                className="w-full h-[55vh]"
              />
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <p><strong>Pengaju:</strong> {selected.applicantName}</p>
            <p><strong>Wilayah:</strong> {selected.provinceName}</p>
            <p><strong>Bidang:</strong> {selected.bidang}</p>
            <p><strong>Jadwal:</strong> {formatTanggalIndonesia(selected.eventDate)} ({selected.eventTime})</p>
            <p><strong>Lokasi:</strong> {selected.location || '—'}</p>
            <p><strong>Estimasi Peserta:</strong> {selected.estimatedParticipants} ({selected.activityMode})</p>
            {selected.programId && (
              <p className="sm:col-span-2">
                <strong>Program Unggulan:</strong>{' '}
                <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-sky-50 dark:bg-sky-950/60 text-[#0284C7] font-semibold">
                  {programs.find((pr) => pr.id === selected.programId)?.name || selected.programId}
                </span>
              </p>
            )}
          </div>

          <div>
            <p className="font-semibold mb-1">Tujuan Kegiatan:</p>
            <p className="text-slate-600 dark:text-slate-300 leading-relaxed">{selected.objective}</p>
          </div>

          {selected.decisionNote && (
            <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 p-3 border border-slate-200 dark:border-slate-700">
              <p className="font-semibold">Catatan Keputusan ({selected.decidedBy}):</p>
              <p className="mt-1">{selected.decisionNote}</p>
            </div>
          )}

          {selected.status === 'draft' && can('proposal', 'edit') && (
            <div className="pt-2">
              <button
                type="button"
                onClick={() => {
                  const target = selected;
                  setSelected(null);
                  openEditDraft(target);
                }}
                className="px-4 py-2 rounded-xl bg-[#0284C7] text-white font-semibold"
              >
                Lanjutkan & Kirim Draft Ini
              </button>
            </div>
          )}

          {(selected.status === 'disetujui' || String(selected.status) === 'selesai') && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 pt-3 border-t border-slate-200 dark:border-slate-800">
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3 bg-slate-50/60 dark:bg-slate-900/40">
                <div>
                  <p className="font-bold text-slate-900 dark:text-white">Permohonan Perubahan Resmi Jadwal / Anggaran</p>
                  <p className="text-[11px] text-slate-500">
                    Proposal yang sudah disetujui hanya dapat diubah jadwal/lokasi/RAB-nya melalui permohonan resmi yang disetujui peninjau.
                  </p>
                </div>
                {changeRequests.length > 0 && (
                  <div className="space-y-2 max-h-56 overflow-y-auto">
                    {changeRequests.map((cr) => (
                      <div key={cr.id} className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-2.5 space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-slate-900 dark:text-white">{cr.requesterName}</span>
                          <StatusIndicator status={cr.status} />
                        </div>
                        <p className="text-slate-600 dark:text-slate-300">{cr.reason}</p>
                        {(cr.requestedEventDate || cr.requestedLocation || cr.requestedBudgetNotes) && (
                          <p className="text-[11px] text-slate-500">
                            {cr.requestedEventDate ? `Usul Jadwal: ${cr.requestedEventDate} · ` : ''}
                            {cr.requestedLocation ? `Lokasi: ${cr.requestedLocation} · ` : ''}
                            {cr.requestedBudgetNotes ? `Anggaran: ${cr.requestedBudgetNotes}` : ''}
                          </p>
                        )}
                        {cr.decisionNote && <p className="text-[11px] text-[#0284C7]">Catatan Peninjau: {cr.decisionNote}</p>}
                        {cr.status === 'menunggu' && can('proposal', 'review') && user?.role !== 'duta' && (
                          <div className="flex gap-2 pt-1">
                            <button
                              type="button"
                              disabled={savingExtra}
                              onClick={async () => {
                                setSavingExtra(true);
                                try {
                                  await apiPost(`/api/proposals/change-requests/${cr.id}/decide`, {
                                    decision: 'disetujui',
                                    note: 'Perubahan jadwal/anggaran disetujui peninjau.',
                                  });
                                  notify('Permohonan perubahan proposal disetujui.', 'success');
                                  await loadChangeRequests(selected.id);
                                  load();
                                } catch (err) {
                                  notify(err instanceof Error ? err.message : 'Gagal memutuskan permohonan.', 'error');
                                } finally {
                                  setSavingExtra(false);
                                }
                              }}
                              className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white text-[11px] font-semibold"
                            >
                              Setujui Perubahan
                            </button>
                            <button
                              type="button"
                              disabled={savingExtra}
                              onClick={async () => {
                                setSavingExtra(true);
                                try {
                                  await apiPost(`/api/proposals/change-requests/${cr.id}/decide`, {
                                    decision: 'ditolak',
                                    note: 'Perubahan belum dapat disetujui.',
                                  });
                                  notify('Permohonan perubahan ditolak.', 'info');
                                  await loadChangeRequests(selected.id);
                                } catch (err) {
                                  notify(err instanceof Error ? err.message : 'Gagal menolak permohonan.', 'error');
                                } finally {
                                  setSavingExtra(false);
                                }
                              }}
                              className="px-2.5 py-1 rounded-lg bg-rose-600 text-white text-[11px] font-semibold"
                            >
                              Tolak
                            </button>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
                {selected.status === 'disetujui' && can('proposal', 'edit') && (
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      setSavingExtra(true);
                      try {
                        await apiPost(`/api/proposals/${selected.id}/change-requests`, crForm);
                        notify('Permohonan perubahan resmi dikirim ke peninjau.', 'success');
                        setCrForm({
                          requestType: 'jadwal_dan_anggaran',
                          requestedEventDate: '',
                          requestedLocation: '',
                          requestedBudgetNotes: '',
                          reason: '',
                        });
                        await loadChangeRequests(selected.id);
                      } catch (err) {
                        notify(err instanceof Error ? err.message : 'Gagal mengajukan permohonan perubahan.', 'error');
                      } finally {
                        setSavingExtra(false);
                      }
                    }}
                    className="space-y-2 pt-1"
                  >
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <input
                        type="date"
                        value={crForm.requestedEventDate}
                        onChange={(e) => setCrForm({ ...crForm, requestedEventDate: e.target.value })}
                        placeholder="Usul tanggal baru"
                        className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5"
                      />
                      <input
                        value={crForm.requestedLocation}
                        onChange={(e) => setCrForm({ ...crForm, requestedLocation: e.target.value })}
                        placeholder="Usul lokasi baru (opsional)"
                        className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5"
                      />
                    </div>
                    <input
                      value={crForm.requestedBudgetNotes}
                      onChange={(e) => setCrForm({ ...crForm, requestedBudgetNotes: e.target.value })}
                      placeholder="Catatan penyesuaian anggaran/RAB (opsional)"
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5"
                    />
                    <textarea
                      rows={2}
                      required
                      minLength={10}
                      value={crForm.reason}
                      onChange={(e) => setCrForm({ ...crForm, reason: e.target.value })}
                      placeholder="Alasan resmi perubahan jadwal/lokasi/anggaran (minimal 10 karakter)..."
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5"
                    />
                    <button
                      type="submit"
                      disabled={savingExtra}
                      className="px-3 py-1.5 rounded-lg bg-[#0284C7] text-white font-semibold disabled:opacity-60"
                    >
                      Ajukan Permohonan Perubahan
                    </button>
                  </form>
                )}
              </div>

              <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3 bg-slate-50/60 dark:bg-slate-900/40">
                <div>
                  <p className="font-bold text-slate-900 dark:text-white">Laporan Realisasi Anggaran &amp; Capaian</p>
                  <p className="text-[11px] text-slate-500">
                    Catat realisasi anggaran terencana vs aktual serta capaian akhir pascakegiatan.
                  </p>
                </div>
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    setSavingExtra(true);
                    try {
                      await apiPost(`/api/proposals/${selected.id}/realization`, realizationForm);
                      notify('Laporan realisasi proposal tersimpan.', 'success');
                      load();
                    } catch (err) {
                      notify(err instanceof Error ? err.message : 'Gagal menyimpan laporan realisasi.', 'error');
                    } finally {
                      setSavingExtra(false);
                    }
                  }}
                  className="space-y-2"
                >
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[11px] text-slate-500 mb-0.5">Anggaran Rencana (Rp)</label>
                      <input
                        type="number"
                        min={0}
                        value={realizationForm.realizationBudgetPlanned}
                        onChange={(e) =>
                          setRealizationForm({ ...realizationForm, realizationBudgetPlanned: Number(e.target.value) || 0 })
                        }
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-slate-500 mb-0.5">Anggaran Aktual (Rp)</label>
                      <input
                        type="number"
                        min={0}
                        value={realizationForm.realizationBudgetActual}
                        onChange={(e) =>
                          setRealizationForm({ ...realizationForm, realizationBudgetActual: Number(e.target.value) || 0 })
                        }
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5"
                      />
                    </div>
                  </div>
                  <textarea
                    rows={2}
                    required
                    minLength={15}
                    value={realizationForm.realizationSummary}
                    onChange={(e) => setRealizationForm({ ...realizationForm, realizationSummary: e.target.value })}
                    placeholder="Ringkasan realisasi kegiatan & penggunaan anggaran (min. 15 karakter)..."
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5"
                  />
                  <input
                    value={realizationForm.realizationOutcomes}
                    onChange={(e) => setRealizationForm({ ...realizationForm, realizationOutcomes: e.target.value })}
                    placeholder="Capaian terukur / luaran utama..."
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5"
                  />
                  {can('proposal', 'edit') && (
                    <button
                      type="submit"
                      disabled={savingExtra}
                      className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white font-semibold disabled:opacity-60"
                    >
                      Simpan Laporan Realisasi
                    </button>
                  )}
                </form>
              </div>
            </div>
          )}

          <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-slate-800">
            <p className="font-semibold flex items-center gap-1.5"><History className="w-3.5 h-3.5 text-[#0284C7]" /> Riwayat Versi Dokumen</p>
            {versions.length === 0 ? (
              <p className="text-slate-500">Belum ada riwayat versi tambahan.</p>
            ) : (
              versions.map((v) => (
                <div key={String(v.id)} className="flex items-center justify-between py-1.5 border-b border-slate-100 dark:border-slate-800/60">
                  <span>Versi {Number(v.version)} · {String(v.change_note)} ({String(v.uploaded_by)})</span>
                  {v.pdf_file_id ? (
                    <a href={apiUrl(`/api/files/${v.pdf_file_id}`)} target="_blank" rel="noreferrer" className="text-[#0284C7] font-semibold">PDF</a>
                  ) : null}
                </div>
              ))
            )}
          </div>

          {selected.status === 'perlu_revisi' && can('proposal', 'edit') && (
            <form onSubmit={handleRevise} className="space-y-3 pt-3 border-t border-slate-200 dark:border-slate-800">
              <p className="font-bold">Unggah Revisi Versi {selected.version + 1}</p>
              <input required value={reviseNote} onChange={(e) => setReviseNote(e.target.value)} placeholder="Ringkasan perbaikan yang dilakukan..." className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2" />
              <FileDropzone
                label="Unggah PDF Revisi Baru"
                accept=".pdf,application/pdf"
                moduleName="proposal"
                uploadedFileName={reviseFile?.fileName}
                onUploaded={(res) => setReviseFile({ fileId: res.fileId, fileName: res.fileName })}
              />
              <button type="submit" className="px-4 py-2 rounded-xl bg-[#0284C7] text-white font-semibold">Kirim Revisi</button>
            </form>
          )}

          {can('proposal', 'review') && user?.role !== 'duta' && selected.status !== 'draft' && (
            <div className="space-y-3 pt-3 border-t border-slate-200 dark:border-slate-800">
              <p className="font-bold">Keputusan Peninjau / Persetujuan</p>
              <input
                value={decisionNote}
                onChange={(e) => setDecisionNote(e.target.value)}
                placeholder="Catatan persetujuan atau alasan wajib untuk revisi/penolakan..."
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
              />
              <div className="flex flex-wrap gap-2">
                <button type="button" onClick={() => setPendingDecision('disetujui')} className="px-3.5 py-2 rounded-xl bg-emerald-600 text-white font-semibold">
                  Setujui Proposal
                </button>
                <button type="button" onClick={() => handleDecide('perlu_revisi')} className="px-3.5 py-2 rounded-xl bg-amber-500 text-white font-semibold">
                  Minta Revisi
                </button>
                <button type="button" onClick={() => setPendingDecision('ditolak')} className="px-3.5 py-2 rounded-xl bg-rose-600 text-white font-semibold">
                  Tolak
                </button>
              </div>
            </div>
          )}
        </GlassCard>

        <ConfirmDialog
          open={Boolean(pendingDecision)}
          title={pendingDecision === 'disetujui' ? 'Setujui Proposal & Buat Agenda Tugas?' : 'Konfirmasi Penolakan Proposal'}
          message={
            pendingDecision === 'disetujui'
              ? 'Menyetujui proposal ini akan otomatis membuat agenda di Kalender Kerja serta 4 tugas pelaksanaan/pelaporan bertahap.'
              : 'Proposal yang ditolak akan berstatus final dan tidak dapat dilanjutkan lagi. Pastikan alasan penolakan telah tertulis dengan jelas.'
          }
          confirmLabel={pendingDecision === 'disetujui' ? 'Ya, Setujui Proposal' : 'Ya, Tolak Proposal'}
          danger={pendingDecision === 'ditolak'}
          onConfirm={() => {
            const dec = pendingDecision;
            setPendingDecision(null);
            if (dec) handleDecide(dec);
          }}
          onCancel={() => setPendingDecision(null)}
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
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">Manajemen Proposal Kegiatan</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Simpan draft atau ajukan proposal terstruktur + PDF, lihat tindakan berikutnya dengan jelas, dan kelola riwayat versi.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setShowMatrix((prev) => !prev)}
            className={`px-3.5 py-2 rounded-xl border text-xs font-semibold transition-colors ${
              showMatrix
                ? 'border-[#0284C7] bg-sky-50 dark:bg-sky-950/40 text-[#0284C7]'
                : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900'
            }`}
          >
            {showMatrix ? 'Tutup Approval Matrix' : 'Approval Matrix'}
          </button>
          {can('proposal', 'create') && (
            <button
              type="button"
              onClick={() => {
                setEditingDraftId(null);
                setEditingUpdatedAt(null);
                setConflictLatest(null);
                setFormStep(0);
                setFormErrors([]);
                setForm(defaultForm);
                setFormDirty(false);
                const saved = loadOfflineDraft<typeof defaultForm>(user?.id, 'proposal_form');
                setOfflineDraftBanner(saved ? { savedAt: saved.savedAt, data: saved.data } : null);
                setCreateOpen(true);
                navigate('/proposal/baru');
              }}
              className="motion-cta inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white text-xs font-semibold"
            >
              <Plus className="w-4 h-4" /> Ajukan Proposal Baru
            </button>
          )}
        </div>
      </div>

      {showMatrix && (
        <GlassCard className="p-5 space-y-3 text-xs">
          <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-200 dark:border-slate-800">
            <div>
              <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">Approval Matrix Proposal SATU DPBI</h2>
              <p className="text-slate-500">Aturan persetujuan menentukan peninjau akhir otomatis berdasarkan bidang, risiko, penggunaan identitas DPBI, dan izin eksternal.</p>
            </div>
            <button type="button" onClick={() => setShowMatrix(false)} className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold">
              Tutup
            </button>
          </div>
          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {matrixRules.map((r) => (
              <div key={String(r.id)} className="py-2.5">
                <p className="font-bold">{String(r.bidang)} — {String(r.category)} (Risiko {String(r.risk_level)})</p>
                <p className="text-[#0284C7] font-semibold mt-0.5">Penyetuju Akhir: {String(r.approver_role).replace(/_/g, ' ')}</p>
                <p className="text-slate-500 mt-0.5">{String(r.notes)}</p>
              </div>
            ))}
          </div>
        </GlassCard>
      )}

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5 p-1 border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 rounded-lg w-fit max-w-full overflow-x-auto">
          {[
            ['', 'Semua'],
            ['draft', 'Draft'],
            ['diajukan', 'Diajukan'],
            ['menunggu_persetujuan_nasional', 'Menunggu Nasional'],
            ['perlu_revisi', 'Perlu Revisi'],
            ['disetujui', 'Disetujui'],
            ['ditolak', 'Ditolak'],
          ].map(([val, label]) => (
            <button
              key={val}
              type="button"
              onClick={() => setStatusFilter(val)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                statusFilter === val ? 'bg-white dark:bg-slate-900 shadow-xs text-slate-900 dark:text-white' : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setIncludeTrash((prev) => !prev)}
            className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border text-xs font-semibold transition-colors ${
              includeTrash
                ? 'border-[#0284C7] bg-sky-50 dark:bg-sky-950/40 text-[#0284C7]'
                : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300'
            }`}
          >
            <Trash2 className="w-3.5 h-3.5" /> {includeTrash ? 'Sembunyikan Draft Terhapus' : 'Lihat Sampah Draft'}
          </button>

          {user?.role === 'pengurus_nasional' && user.bidang && (
            <div className="inline-flex p-1 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 gap-1">
              <button
                type="button"
                onClick={() => setBidangOnly(false)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap ${
                  !bidangOnly ? 'bg-white dark:bg-slate-900 shadow-xs text-slate-900 dark:text-white' : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Semua Bidang
              </button>
              <button
                type="button"
                onClick={() => setBidangOnly(true)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap ${
                  bidangOnly ? 'bg-white dark:bg-slate-900 shadow-xs text-[#0284C7]' : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Hanya Bidang Saya ({user.bidang.replace(/^Bidang\s+/i, '')})
              </button>
            </div>
          )}
        </div>
      </div>

      <GlassCard className="p-5 space-y-4">
        {filtered.length === 0 ? (
          <EmptyState
            title="Belum ada proposal pada filter ini"
            description="Simpan sebagai draft atau ajukan proposal kegiatan terstruktur dengan dokumen PDF pendukung."
            actionLabel={can('proposal', 'create') ? 'Buat Proposal Pertama' : undefined}
            onAction={can('proposal', 'create') ? () => setCreateOpen(true) : undefined}
          />
        ) : (
          <>
            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <tr>
                    <th className="py-2.5 pr-4">Nomor Referensi</th>
                    <th className="py-2.5 pr-4">Judul Kegiatan</th>
                    <th className="py-2.5 pr-4">Pengaju & Wilayah</th>
                    <th className="py-2.5 pr-4">Jadwal</th>
                    <th className="py-2.5 pr-4">Status</th>
                    <th className="py-2.5 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/60 dark:divide-slate-800">
                  {paged.map((p) => (
                    <tr key={p.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                      <td className="py-3 pr-4 font-mono tabular-nums">
                        <p className="font-semibold text-[#0284C7]">{p.referenceNumber}</p>
                        <p className="text-[11px] text-slate-400">Versi {p.version}</p>
                      </td>
                      <td className="py-3 pr-4">
                        <p className="font-semibold text-slate-900 dark:text-white">{p.title}</p>
                        <p className="text-[11px] text-slate-500">{p.bidang} · Risiko {p.riskLevel} · {p.activityMode}</p>
                      </td>
                      <td className="py-3 pr-4">
                        <p>{p.applicantName}</p>
                        <p className="text-[11px] text-slate-500">{p.provinceName}</p>
                      </td>
                      <td className="py-3 pr-4 tabular-nums">
                        <p>{formatTanggalIndonesia(p.eventDate)}</p>
                        <p className="text-[11px] text-slate-500">{p.estimatedParticipants} peserta</p>
                      </td>
                      <td className="py-3 pr-4">
                        <StatusIndicator status={p.softDeletedAt ? 'diarsipkan' : p.status} />
                        {p.softDeletedAt && (
                          <p className="text-[10px] text-amber-600 dark:text-amber-400 mt-0.5">Di Tempat Sampah Draft</p>
                        )}
                      </td>
                      <td className="py-3 text-right space-x-1.5 whitespace-nowrap">
                        {p.softDeletedAt ? (
                          can('proposal', 'edit') && (
                            <button
                              type="button"
                              onClick={() => handleRestoreDraft(p)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 font-semibold"
                            >
                              <RotateCcw className="w-3.5 h-3.5" /> Pulihkan
                            </button>
                          )
                        ) : (
                          <>
                            {p.status === 'draft' && can('proposal', 'edit') && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => openEditDraft(p)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:border-[#0284C7] font-semibold"
                                >
                                  <Edit3 className="w-3.5 h-3.5" /> Lanjutkan Draft
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmTrashProposal(p)}
                                  aria-label={`Hapus draft ${p.referenceNumber}`}
                                  className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg border border-rose-200 dark:border-rose-800/70 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 font-semibold"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </>
                            )}
                            <button
                              type="button"
                              onClick={() => openDetail(p)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-[#0284C7] hover:text-white font-semibold transition-colors"
                            >
                              <Eye className="w-3.5 h-3.5" /> Detail
                            </button>
                          </>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Mobile Cards */}
            <div className="md:hidden divide-y divide-slate-200/70 dark:divide-slate-800 text-xs">
              {paged.map((p) => (
                <div key={p.id} className="py-3.5 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="font-mono text-[11px] text-[#0284C7]">{p.referenceNumber} · v{p.version}</p>
                      <p className="text-sm font-bold text-slate-900 dark:text-white">{p.title}</p>
                      <p className="text-[11px] text-slate-500">{p.applicantName} · {p.provinceName}</p>
                    </div>
                    <StatusIndicator status={p.softDeletedAt ? 'diarsipkan' : p.status} />
                  </div>
                  <div className="flex items-center gap-2 pt-1">
                    {p.softDeletedAt ? (
                      can('proposal', 'edit') && (
                        <button
                          type="button"
                          onClick={() => handleRestoreDraft(p)}
                          className="flex-1 min-h-[40px] inline-flex items-center justify-center gap-1 px-3 py-2 rounded-xl border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 font-semibold"
                        >
                          <RotateCcw className="w-3.5 h-3.5" /> Pulihkan Draft
                        </button>
                      )
                    ) : (
                      <>
                        {p.status === 'draft' && can('proposal', 'edit') && (
                          <button
                            type="button"
                            onClick={() => openEditDraft(p)}
                            className="flex-1 min-h-[40px] inline-flex items-center justify-center gap-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 font-semibold"
                          >
                            <Edit3 className="w-3.5 h-3.5" /> Lanjutkan Draft
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => openDetail(p)}
                          className="flex-1 min-h-[40px] inline-flex items-center justify-center gap-1 px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 font-semibold"
                        >
                          <Eye className="w-3.5 h-3.5" /> Tinjau Proposal
                        </button>
                      </>
                    )}
                  </div>
                </div>
              ))}
            </div>

            <Pagination page={page} totalItems={filtered.length} pageSize={PAGE_SIZE} onPageChange={setPage} />
          </>
        )}
      </GlassCard>

      <ConfirmDialog
        open={Boolean(confirmTrashProposal)}
        title="Pindahkan Draft Proposal ke Tempat Sampah?"
        message={`Draft "${confirmTrashProposal?.title || ''}" akan dipindahkan ke Tempat Sampah Draft dan masih dapat dipulihkan kapan saja.`}
        confirmLabel="Pindahkan ke Sampah"
        cancelLabel="Batal"
        danger
        onConfirm={() => {
          if (confirmTrashProposal) handleSoftDeleteDraft(confirmTrashProposal);
        }}
        onCancel={() => setConfirmTrashProposal(null)}
      />

      <A4PrintModal
        open={Boolean(printConfig)}
        config={printConfig}
        onClose={() => setPrintConfig(null)}
      />
    </div>
  );
}
