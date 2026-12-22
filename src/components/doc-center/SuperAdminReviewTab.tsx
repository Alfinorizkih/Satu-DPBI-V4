import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Ban,
  CheckCircle2,
  Download,
  ExternalLink,
  FileSearch,
  Hash,
  Lock,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Trash2,
  Users,
  XCircle,
} from 'lucide-react';
import { apiDelete, apiGet, apiPatch, apiPost, apiPut, apiUrl } from '../../lib/api';
import { formatTanggalIndonesia } from '../../lib/rbac';
import type {
  DocumentStampMode,
  NumberingSummaryCategory,
  OfficialDocumentRecord,
  SignaturePlacementDto,
  SignatureTrustLevelDto,
} from '../../lib/types';
import { Button, Card, EmptyState, Input, StatusIndicator, Textarea } from '../ui';

interface SignerCandidateItem {
  userId: string;
  fullName: string;
  role: string;
  positionTitle: string;
}

interface DraftSignerItem {
  signerOrder: number;
  signerUserId: string;
  signerName: string;
  signerTitle: string;
  page: number;
  sigX: number;
  sigY: number;
  stampMode: DocumentStampMode;
  trustLevel: SignatureTrustLevelDto;
}

interface SuperAdminReviewTabProps {
  documents: OfficialDocumentRecord[];
  canApprove: boolean;
  canRevoke?: boolean;
  canManageNumbering?: boolean;
  approvalScope?: string | null;
  signerCandidates?: SignerCandidateItem[];
  onRefresh: () => Promise<void>;
  notify: (msg: string, type?: 'success' | 'error' | 'info' | 'warning') => string;
  onOpenVerify: (verificationId: string) => void;
}

export function SuperAdminReviewTab({
  documents,
  canApprove,
  canRevoke = false,
  canManageNumbering = false,
  approvalScope,
  signerCandidates = [],
  onRefresh,
  notify,
  onOpenVerify,
}: SuperAdminReviewTabProps) {
  const [filterMode, setFilterMode] = useState<'pending' | 'issued' | 'all'>('pending');
  const [selectedId, setSelectedId] = useState<string>('');
  const [placement, setPlacement] = useState<SignaturePlacementDto>({
    page: 1,
    sigX: 340,
    sigY: 96,
    sigWidth: 215,
    sigHeight: 86,
    qrX: 48,
    qrY: 96,
    qrSize: 82,
  });
  const [stampMode, setStampMode] = useState<DocumentStampMode>('qr_and_tte');
  const [trustLevel, setTrustLevel] = useState<SignatureTrustLevelDto>('satu_dpbi_internal_tte');
  const [signerName, setSignerName] = useState('');
  const [signerTitle, setSignerTitle] = useState('');
  const [decisionNote, setDecisionNote] = useState('');
  const [reauthPassword, setReauthPassword] = useState('');
  const [inspectedPreview, setInspectedPreview] = useState(false);
  const [publicRevokeReason, setPublicRevokeReason] = useState('');
  const [internalRevokeReason, setInternalRevokeReason] = useState('');
  const [confirmRevokeStep, setConfirmRevokeStep] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [previewMode, setPreviewMode] = useState<'real_page' | 'canvas' | 'pdf'>('real_page');
  const [pageMeta, setPageMeta] = useState<{
    pageCount: number;
    pages: { page: number; widthPt: number; heightPt: number }[];
  }>({ pageCount: 1, pages: [{ page: 1, widthPt: 595, heightPt: 842 }] });
  const [placeTarget, setPlaceTarget] = useState<'qr' | 'sig' | null>('qr');
  const [pagePreviewNonce, setPagePreviewNonce] = useState(0);
  const [auditItems, setAuditItems] = useState<
    { id: string; action: string; actorName: string; note: string; createdAt: string }[]
  >([]);

  // Penomoran Telemetry & Review state
  const [showNumberSummary, setShowNumberSummary] = useState(false);
  const [numberingSummary, setNumberingSummary] = useState<{
    timezone: string;
    dateIso: string;
    year: string;
    categories: NumberingSummaryCategory[];
  } | null>(null);
  const [numberReviewNote, setNumberReviewNote] = useState('');
  const [cancelNumberOpen, setCancelNumberOpen] = useState(false);
  const [cancelNumberReason, setCancelNumberReason] = useState('');
  const [softDeleteOpen, setSoftDeleteOpen] = useState(false);
  const [softDeleteReason, setSoftDeleteReason] = useState('');

  // Multi-Signer TTE state
  const [multiSignerEditorOpen, setMultiSignerEditorOpen] = useState(false);
  const [signingMode, setSigningMode] = useState<'sequential' | 'parallel'>('sequential');
  const [draftSigners, setDraftSigners] = useState<DraftSignerItem[]>([]);

  const filteredDocs = documents.filter((d) => {
    if (filterMode === 'pending') return d.status === 'menunggu_persetujuan_super_admin';
    if (filterMode === 'issued') return d.status === 'diterbitkan';
    return true;
  });

  useEffect(() => {
    if (filteredDocs.length > 0 && !filteredDocs.some((d) => d.id === selectedId)) {
      setSelectedId(filteredDocs[0].id);
    }
  }, [filteredDocs, selectedId]);

  const selectedDoc = filteredDocs.find((d) => d.id === selectedId) || null;

  const loadNumberingSummary = () => {
    apiGet<{
      timezone: string;
      dateIso: string;
      year: string;
      categories: NumberingSummaryCategory[];
    }>('/api/doc-center/numbering-summary', true)
      .then((res) => {
        if (res?.categories) setNumberingSummary(res);
      })
      .catch(() => {});
  };

  useEffect(() => {
    loadNumberingSummary();
  }, []);

  useEffect(() => {
    if (!selectedDoc) return;
    setPlacement(selectedDoc.placement);
    setStampMode(selectedDoc.stampMode || selectedDoc.placement?.stampMode || 'qr_and_tte');
    setTrustLevel(selectedDoc.signatureTrustLevel || 'satu_dpbi_internal_tte');
    setSignerName(selectedDoc.signerName || '');
    setSignerTitle(selectedDoc.signerTitle || '');
    setDecisionNote('');
    setReauthPassword('');
    setInspectedPreview(false);
    setPublicRevokeReason('');
    setInternalRevokeReason('');
    setConfirmRevokeStep(false);
    setNumberReviewNote('');
    setCancelNumberOpen(false);
    setCancelNumberReason('');
    setSoftDeleteOpen(false);
    setSoftDeleteReason('');
    setSigningMode(selectedDoc.signingMode === 'parallel' ? 'parallel' : 'sequential');
    if (selectedDoc.signers && selectedDoc.signers.length > 0) {
      setDraftSigners(
        selectedDoc.signers.map((s) => ({
          signerOrder: s.signerOrder,
          signerUserId: s.signerUserId || '',
          signerName: s.signerName,
          signerTitle: s.signerTitle,
          page: s.placement?.page || selectedDoc.placement?.page || 1,
          sigX: s.placement?.sigX ?? 340,
          sigY: s.placement?.sigY ?? 96,
          stampMode: s.stampMode || 'qr_and_tte',
          trustLevel: s.trustLevel || 'satu_dpbi_internal_tte',
        }))
      );
      setMultiSignerEditorOpen(true);
    } else {
      const firstCand = signerCandidates[0];
      const secondCand = signerCandidates[1];
      setDraftSigners([
        {
          signerOrder: 1,
          signerUserId: selectedDoc.signerUserId || firstCand?.userId || '',
          signerName: selectedDoc.signerName || firstCand?.fullName || 'Super Admin SATU DPBI',
          signerTitle: selectedDoc.signerTitle || firstCand?.positionTitle || 'Ketua Umum DPBI',
          page: selectedDoc.placement?.page || 1,
          sigX: 60,
          sigY: 96,
          stampMode: 'qr_and_tte',
          trustLevel: 'satu_dpbi_internal_tte',
        },
        {
          signerOrder: 2,
          signerUserId: secondCand?.userId || '',
          signerName: secondCand?.fullName || 'Sekretaris Jenderal DPBI',
          signerTitle: secondCand?.positionTitle || 'Sekretaris Jenderal',
          page: selectedDoc.placement?.page || 1,
          sigX: 320,
          sigY: 96,
          stampMode: 'qr_and_tte',
          trustLevel: 'satu_dpbi_internal_tte',
        },
      ]);
      setMultiSignerEditorOpen(false);
    }
    setPagePreviewNonce((n) => n + 1);
    apiGet<{
      pageCount: number;
      pages: { page: number; widthPt: number; heightPt: number }[];
      stampMode?: DocumentStampMode;
    }>(`/api/doc-center/documents/${selectedDoc.id}/page-meta`, true)
      .then((meta) => {
        if (meta?.pageCount) {
          setPageMeta({ pageCount: meta.pageCount, pages: meta.pages || [] });
        }
        if (meta?.stampMode) {
          setStampMode(meta.stampMode);
        }
      })
      .catch(() => {
        const isLand =
          selectedDoc.inspectionReport?.orientationDetected === 'landscape' ||
          selectedDoc.documentKind === 'sertifikat';
        setPageMeta({
          pageCount: selectedDoc.inspectionReport?.pageCount || 1,
          pages: [{ page: 1, widthPt: isLand ? 842 : 595, heightPt: isLand ? 595 : 842 }],
        });
      });
    apiGet<{ logs: Record<string, unknown>[] }>(`/api/doc-center/documents/${selectedDoc.id}/audit`)
      .then((res) => {
        setAuditItems(
          (res.logs || []).slice(0, 8).map((l) => ({
            id: String(l.id),
            action: String(l.action),
            actorName: String(l.actor_name || ''),
            note: String(l.note || ''),
            createdAt: String(l.created_at),
          }))
        );
      })
      .catch(() => setAuditItems([]));
  }, [selectedDoc?.id]);

  const handleSavePlacement = async () => {
    if (!selectedDoc) return;
    setBusyAction('placement');
    try {
      await apiPatch(`/api/doc-center/documents/${selectedDoc.id}/placement`, {
        ...placement,
        stampMode,
      });
      notify('Koordinat & mode cap TTE/QR berhasil disimpan.', 'success');
      await onRefresh();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menyimpan koordinat tanda tangan.', 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const handleReinspect = async () => {
    if (!selectedDoc) return;
    setBusyAction('inspect');
    try {
      const res = await apiPost<{ inspection: { status: string; summary: string } }>(
        `/api/doc-center/documents/${selectedDoc.id}/inspect`,
        {}
      );
      notify(`Pemeriksaan awal PDF selesai: ${res.inspection.status}`, 'info');
      await onRefresh();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memeriksa PDF.', 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const handleApproveAndSign = async () => {
    if (!selectedDoc) return;
    if (!inspectedPreview) {
      notify('Centang konfirmasi pemeriksaan pratinjau PDF & posisi TTE terlebih dahulu.', 'error');
      return;
    }
    setBusyAction('approve');
    try {
      const res = await apiPost<{
        documentNumber: string;
        verificationId?: string;
        document?: { verificationId?: string };
      }>(
        `/api/doc-center/documents/${selectedDoc.id}/approve`,
        {
          inspectedPreview: true,
          trustLevel,
          stampMode,
          signerName,
          signerTitle,
          placement: { ...placement, stampMode },
          note: decisionNote || undefined,
          requireReauth: Boolean(reauthPassword.trim()),
          reauthPassword: reauthPassword.trim() || undefined,
        },
        false,
        { idempotencyKey: `approve-${selectedDoc.id}-v${selectedDoc.currentVersion}-${Date.now()}` }
      );
      const mintedVerId = res.verificationId || res.document?.verificationId || selectedDoc.verificationId;
      notify(
        `Dokumen disahkan (${res.documentNumber}) dengan TTE Internal & QR Verifikasi ${mintedVerId}.`,
        'success'
      );
      await onRefresh();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menyetujui dan menandatangani dokumen.', 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const handleRevisionOrReject = async (action: 'request-revision' | 'reject') => {
    if (!selectedDoc) return;
    if (decisionNote.trim().length < 5) {
      notify('Isi catatan keputusan minimal 5 karakter sebelum mengembalikan atau menolak dokumen.', 'error');
      return;
    }
    setBusyAction(action);
    try {
      await apiPost(`/api/doc-center/documents/${selectedDoc.id}/${action}`, { note: decisionNote.trim() });
      notify(
        action === 'request-revision'
          ? 'Dokumen dikembalikan ke pengaju untuk revisi.'
          : 'Pengajuan dokumen ditolak dan dicatat ke audit log.',
        'info'
      );
      await onRefresh();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memproses keputusan dokumen.', 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const handleRevoke = async () => {
    if (!selectedDoc) return;
    if (publicRevokeReason.trim().length < 5) {
      notify('Alasan pencabutan untuk publik wajib diisi minimal 5 karakter.', 'error');
      return;
    }
    setBusyAction('revoke');
    try {
      await apiPost(`/api/doc-center/documents/${selectedDoc.id}/revoke`, {
        publicReason: publicRevokeReason.trim(),
        internalReason: internalRevokeReason.trim() || publicRevokeReason.trim(),
      });
      notify(`Dokumen ${selectedDoc.documentNumber || selectedDoc.verificationId} telah dicabut.`, 'warning');
      setConfirmRevokeStep(false);
      await onRefresh();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mencabut dokumen resmi.', 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const handleReviewNumber = async (decision: 'disetujui' | 'perlu_revisi') => {
    if (!selectedDoc) return;
    if (decision === 'perlu_revisi' && numberReviewNote.trim().length < 5) {
      notify('Isi catatan revisi penomoran minimal 5 karakter.', 'error');
      return;
    }
    setBusyAction(`num-${decision}`);
    try {
      const res = await apiPost<{ previewNumber: string; numberReviewStatus: string }>(
        `/api/doc-center/documents/${selectedDoc.id}/review-number`,
        { decision, note: numberReviewNote.trim() || undefined }
      );
      notify(
        decision === 'disetujui'
          ? `Nomor kandidat (${res.previewNumber}) disetujui dan bebas bentrokan.`
          : 'Penomoran dokumen dikembalikan untuk revisi pengaju.',
        decision === 'disetujui' ? 'success' : 'info'
      );
      loadNumberingSummary();
      await onRefresh();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memproses peninjauan nomor.', 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const handleCancelNumber = async () => {
    if (!selectedDoc) return;
    if (cancelNumberReason.trim().length < 5) {
      notify('Alasan pembatalan nomor wajib diisi minimal 5 karakter.', 'error');
      return;
    }
    setBusyAction('cancel-number');
    try {
      const res = await apiPost<{ cancelledNumber: string }>(
        `/api/doc-center/documents/${selectedDoc.id}/cancel-number`,
        { reason: cancelNumberReason.trim() }
      );
      notify(
        `Nomor ${res.cancelledNumber} dicatat batal permanen dan tidak akan pernah digunakan ulang.`,
        'warning'
      );
      setCancelNumberOpen(false);
      setCancelNumberReason('');
      loadNumberingSummary();
      await onRefresh();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal membatalkan nomor dokumen.', 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const handleSaveMultiSigners = async () => {
    if (!selectedDoc) return;
    if (draftSigners.some((s) => !s.signerName.trim())) {
      notify('Setiap penandatangan wajib memiliki nama.', 'error');
      return;
    }
    setBusyAction('save-signers');
    try {
      await apiPut(`/api/doc-center/documents/${selectedDoc.id}/signers`, {
        signingMode,
        signers: draftSigners.map((s, idx) => ({
          signerOrder: idx + 1,
          signerUserId: s.signerUserId || null,
          signerName: s.signerName.trim(),
          signerTitle: s.signerTitle.trim() || 'Pejabat DPBI',
          stampMode: s.stampMode,
          trustLevel: s.trustLevel,
          placement: {
            ...placement,
            page: Math.max(1, s.page || 1),
            sigX: Number(s.sigX) || 60,
            sigY: Number(s.sigY) || 96,
          },
        })),
      });
      notify(
        `Konfigurasi ${draftSigners.length} penandatangan (${signingMode === 'parallel' ? 'Paralel' : 'Berurutan'}) disimpan.`,
        'success'
      );
      await onRefresh();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menyimpan daftar multi-penandatangan.', 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const handleExecuteSignStep = async (signerId: string) => {
    if (!selectedDoc) return;
    setBusyAction(`sign-step-${signerId}`);
    try {
      const res = await apiPost<{ completed: boolean; documentNumber?: string }>(
        `/api/doc-center/documents/${selectedDoc.id}/sign-step`,
        { signerId, note: decisionNote.trim() || undefined }
      );
      notify(
        res.completed
          ? `Seluruh TTE selesai! Dokumen terbit dengan nomor ${res.documentNumber || selectedDoc.documentNumber}.`
          : 'Langkah TTE Anda berhasil dibubuhkan. Penandatangan berikutnya telah diberi notifikasi.',
        'success'
      );
      loadNumberingSummary();
      await onRefresh();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mengeksekusi langkah TTE.', 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const handleSoftDeleteDraft = async () => {
    if (!selectedDoc) return;
    if (softDeleteReason.trim().length < 5) {
      notify('Alasan penghapusan draf wajib diisi minimal 5 karakter.', 'error');
      return;
    }
    setBusyAction('soft-delete');
    try {
      await apiDelete(`/api/doc-center/documents/${selectedDoc.id}`, {
        reason: softDeleteReason.trim(),
      });
      notify(`Draf "${selectedDoc.title}" dipindahkan ke arsip terhapus (audit trail terjaga).`, 'info');
      setSoftDeleteOpen(false);
      setSoftDeleteReason('');
      await onRefresh();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menghapus draf dokumen.', 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const moveDraftSigner = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= draftSigners.length) return;
    setDraftSigners((prev) => {
      const next = [...prev];
      const temp = next[index];
      next[index] = next[target];
      next[target] = temp;
      return next.map((item, idx) => ({ ...item, signerOrder: idx + 1 }));
    });
  };

  const isIssuedOrFinal = selectedDoc ? ['diterbitkan', 'dicabut', 'ditolak'].includes(selectedDoc.status) : false;
  const canDecideSelected = Boolean(selectedDoc ? (selectedDoc.canApprove ?? canApprove) : canApprove);
  const canRevokeSelected = Boolean(canRevoke);

  const applyPlacementPreset = (preset: 'kanan_bawah' | 'kiri_bawah' | 'area_ttd') => {
    const isLandscape =
      selectedDoc?.inspectionReport?.orientationDetected === 'landscape' ||
      selectedDoc?.documentKind === 'sertifikat';
    const pageW = isLandscape ? 842 : 595;
    if (preset === 'kanan_bawah') {
      setPlacement((prev) => ({
        ...prev,
        qrX: Math.round(pageW - 134),
        qrY: 88,
        sigX: Math.round(pageW - 365),
        sigY: 88,
      }));
    } else if (preset === 'kiri_bawah') {
      setPlacement((prev) => ({
        ...prev,
        qrX: 48,
        qrY: 88,
        sigX: 142,
        sigY: 88,
      }));
    } else {
      setPlacement((prev) => ({
        ...prev,
        qrX: Math.round(pageW - 150),
        qrY: 120,
        sigX: Math.round(pageW - 385),
        sigY: 118,
      }));
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex p-0.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 gap-0.5">
          {[
            { id: 'pending' as const, label: 'Antrean Persetujuan' },
            { id: 'issued' as const, label: 'Terbit & Arsip Pengesahan' },
            { id: 'all' as const, label: 'Semua Dokumen' },
          ].map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setFilterMode(item.id)}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                filterMode === item.id
                  ? 'bg-[#0284C7] text-white'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              setShowNumberSummary((v) => !v);
              if (!numberingSummary) loadNumberingSummary();
            }}
          >
            <Hash className="w-3.5 h-3.5" />
            {showNumberSummary ? 'Tutup Ringkasan Nomor (WIB)' : 'Ringkasan Nomor Aktif (WIB)'}
          </Button>
          {!canApprove ? (
            <p className="text-xs text-amber-700 dark:text-amber-400 font-medium">
              Mode Baca: pengesahan penomoran dan Pengesahan Digital hanya dilakukan pejabat berwenang.
            </p>
          ) : approvalScope && approvalScope !== 'nasional' ? (
            <p className="text-xs text-sky-700 dark:text-sky-300 font-medium">
              Kewenangan Korwil ({approvalScope}): menyetujui/merevisi dokumen wilayah ini. Dokumen nasional ditangani Super Admin.
            </p>
          ) : null}
        </div>
      </div>

      {showNumberSummary && numberingSummary && (
        <Card className="p-4 space-y-3 border-sky-200 dark:border-sky-900/70 bg-sky-50/30 dark:bg-sky-950/20">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div>
              <p className="font-bold text-slate-900 dark:text-white">
                Telemetri Penomoran Tahunan ({numberingSummary.timezone} · Tahun {numberingSummary.year})
              </p>
              <p className="text-[11px] text-slate-600 dark:text-slate-300">
                Penomoran berjalan berurutan berkelanjutan tanpa batas kuota tetap per tahun; nomor terbit atau dibatalkan tidak pernah dipakai ulang.
              </p>
            </div>
            <span className="font-mono text-[11px] text-[#0284C7] tabular-nums">{numberingSummary.dateIso} WIB</span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs tabular-nums">
            {numberingSummary.categories.map((cat) => (
              <div
                key={cat.categoryKey}
                className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 space-y-1.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-slate-900 dark:text-white">{cat.label}</span>
                  <span className="font-mono text-[11px] font-bold text-[#0284C7]">{cat.categoryKey}</span>
                </div>
                <p className="text-[11px] text-slate-500">
                  Terpakai tahun ini: <strong className="text-slate-900 dark:text-white">{cat.usedCount}</strong> · Batal:{' '}
                  <strong>{cat.cancellations.length}</strong>
                </p>
                <p className="text-[11px] text-slate-600 dark:text-slate-300 truncate">
                  Terakhir: <span className="font-mono">{cat.lastUsedNumber || 'Belum ada terbitan'}</span>
                </p>
                <p className="text-[11px] text-emerald-700 dark:text-emerald-300 truncate">
                  Berikutnya: <span className="font-mono font-semibold">{cat.nextAvailableNumber}</span>
                </p>
              </div>
            ))}
          </div>
        </Card>
      )}

      {filteredDocs.length === 0 ? (
        <EmptyState
          variant="document"
          title="Tidak ada dokumen pada antrean ini"
          description="Dokumen baru yang diajukan akan muncul di sini untuk pemeriksaan pratinjau PDF, penomoran, dan pembubuhan TTE Internal."
        />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Left Queue List */}
          <Card className="lg:col-span-4 p-3 divide-y divide-slate-200/70 dark:divide-slate-800 max-h-[820px] overflow-y-auto">
            {filteredDocs.map((doc) => {
              const active = doc.id === selectedDoc?.id;
              return (
                <button
                  key={doc.id}
                  type="button"
                  onClick={() => setSelectedId(doc.id)}
                  className={`w-full text-left p-3 rounded-xl transition-colors space-y-1.5 ${
                    active ? 'bg-sky-50 dark:bg-sky-950/45' : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[11px] font-bold tabular-nums text-[#0284C7]">
                      {doc.documentNumber || doc.verificationId}
                    </span>
                    <StatusIndicator status={doc.status} />
                  </div>
                  <p className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white line-clamp-2">
                    {doc.title}
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    {doc.documentKindLabel} · Pengaju: {doc.issuerName} · v{doc.currentVersion}
                  </p>
                </button>
              );
            })}
          </Card>

          {/* Right Inspection & Signing Panel */}
          {selectedDoc && (
            <div className="lg:col-span-8 space-y-4">
              <Card className="p-5 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-mono font-bold tabular-nums text-[#0284C7]">
                        {selectedDoc.verificationId}
                      </span>
                      <span className="text-slate-400">·</span>
                      <span className="font-mono text-slate-600 dark:text-slate-300">
                        {selectedDoc.documentNumber || 'Nomor akan dialokasikan saat pengesahan'}
                      </span>
                    </div>
                    <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                      {selectedDoc.title}
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {selectedDoc.documentKindLabel} · Pengaju: {selectedDoc.issuerName} · Unit:{' '}
                      {selectedDoc.unitOrRegion} · Versi v{selectedDoc.currentVersion}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusIndicator status={selectedDoc.status} />
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => onOpenVerify(selectedDoc.verificationId)}
                    >
                      <ExternalLink className="w-3.5 h-3.5" /> Halaman Verifikasi
                    </Button>
                  </div>
                </div>

                {/* Automated Inspection Banner (Strictly Advisory) */}
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 p-4 space-y-2 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                      <FileSearch className="w-4 h-4 text-[#0284C7]" />
                      Indikator Pemeriksaan Awal (Bukan Persetujuan Otomatis):{' '}
                      <span className="text-[#0284C7]">{selectedDoc.inspectionStatus}</span>
                    </p>
                    <Button
                      size="sm"
                      variant="outline"
                      loading={busyAction === 'inspect'}
                      onClick={handleReinspect}
                    >
                      <RefreshCw className="w-3.5 h-3.5" /> Periksa Ulang PDF
                    </Button>
                  </div>
                  <p className="text-slate-600 dark:text-slate-300">
                    {selectedDoc.inspectionReport?.summary ||
                      'Halaman, orientasi, dan keberadaan ruang tanda tangan diperiksa otomatis sebelum peninjauan manusia.'}
                  </p>
                  {selectedDoc.inspectionReport?.warnings && selectedDoc.inspectionReport.warnings.length > 0 && (
                    <ul className="space-y-1 text-amber-700 dark:text-amber-300 pt-1">
                      {selectedDoc.inspectionReport.warnings.map((w, idx) => (
                        <li key={idx} className="flex items-start gap-1.5">
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                          <span>{w}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                {/* Live PDF / Ghostscript Real Page PNG / Visual TTE Placement Preview */}
                {(() => {
                  const targetPageInfo =
                    pageMeta.pages.find((pg) => pg.page === placement.page) || pageMeta.pages[0];
                  const isLandscape = targetPageInfo
                    ? targetPageInfo.widthPt > targetPageInfo.heightPt
                    : selectedDoc.inspectionReport?.orientationDetected === 'landscape' ||
                      selectedDoc.documentKind === 'sertifikat';
                  const pageW = targetPageInfo?.widthPt || (isLandscape ? 842 : 595);
                  const pageH = targetPageInfo?.heightPt || (isLandscape ? 595 : 842);
                  const qrLeftPct = Math.max(0, Math.min(92, (placement.qrX / pageW) * 100));
                  const qrBottomPct = Math.max(0, Math.min(90, (placement.qrY / pageH) * 100));
                  const qrWPct = Math.max(6, Math.min(28, (placement.qrSize / pageW) * 100));
                  const qrHPct = Math.max(6, Math.min(28, (placement.qrSize / pageH) * 100));

                  const sigLeftPct = Math.max(0, Math.min(90, (placement.sigX / pageW) * 100));
                  const sigBottomPct = Math.max(0, Math.min(90, (placement.sigY / pageH) * 100));
                  const sigWPct = Math.max(15, Math.min(55, (placement.sigWidth / pageW) * 100));
                  const sigHPct = Math.max(6, Math.min(25, (placement.sigHeight / pageH) * 100));

                  const handleClickToPlace = (e: React.MouseEvent<HTMLDivElement>) => {
                    if (isIssuedOrFinal || !placeTarget) return;
                    const rect = e.currentTarget.getBoundingClientRect();
                    if (!rect.width || !rect.height) return;
                    const xRatio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
                    const yRatio = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
                    const pdfX = Math.round(xRatio * pageW);
                    const pdfYFromBottom = Math.round((1 - yRatio) * pageH);
                    if (placeTarget === 'qr') {
                      const nextX = Math.max(20, Math.min(Math.round(pageW - placement.qrSize - 16), Math.round(pdfX - placement.qrSize / 2)));
                      const nextY = Math.max(20, Math.min(Math.round(pageH - placement.qrSize - 16), Math.round(pdfYFromBottom - placement.qrSize / 2)));
                      setPlacement((prev) => ({ ...prev, qrX: nextX, qrY: nextY }));
                    } else {
                      const nextX = Math.max(20, Math.min(Math.round(pageW - placement.sigWidth - 16), Math.round(pdfX - placement.sigWidth / 2)));
                      const nextY = Math.max(20, Math.min(Math.round(pageH - placement.sigHeight - 16), Math.round(pdfYFromBottom - placement.sigHeight / 2)));
                      setPlacement((prev) => ({ ...prev, sigX: nextX, sigY: nextY }));
                    }
                  };

                  return (
                    <div className="space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="inline-flex flex-wrap p-0.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 gap-0.5">
                          <button
                            type="button"
                            onClick={() => setPreviewMode('real_page')}
                            className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors ${
                              previewMode === 'real_page'
                                ? 'bg-[#0284C7] text-white'
                                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                            }`}
                          >
                            Halaman PDF Asli (Klik-Posisi)
                          </button>
                          <button
                            type="button"
                            onClick={() => setPreviewMode('canvas')}
                            className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors ${
                              previewMode === 'canvas'
                                ? 'bg-[#0284C7] text-white'
                                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                            }`}
                          >
                            Kanvas Simulasi
                          </button>
                          <button
                            type="button"
                            onClick={() => setPreviewMode('pdf')}
                            className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors ${
                              previewMode === 'pdf'
                                ? 'bg-[#0284C7] text-white'
                                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                            }`}
                          >
                            Penampil PDF Browser
                          </button>
                        </div>
                        <div className="flex flex-wrap items-center gap-3">
                          <a
                            href={apiUrl(`/api/public/verify/${encodeURIComponent(selectedDoc.verificationId)}/qr.png?download=1`)}
                            className="inline-flex items-center gap-1 text-[#0284C7] font-semibold hover:underline"
                          >
                            <Download className="w-3.5 h-3.5" /> QR PNG
                          </a>
                          <a
                            href={apiUrl(`/api/public/verify/${encodeURIComponent(selectedDoc.verificationId)}/qr.svg?download=1`)}
                            className="inline-flex items-center gap-1 text-[#0284C7] font-semibold hover:underline"
                          >
                            <Download className="w-3.5 h-3.5" /> QR SVG
                          </a>
                          <a
                            href={apiUrl(`/api/doc-center/documents/${selectedDoc.id}/pdf?download=1`)}
                            download={`${(selectedDoc.documentNumber || selectedDoc.verificationId).replace(/[^a-zA-Z0-9._-]+/g, '_')}.pdf`}
                            className="inline-flex items-center gap-1 text-[#0284C7] font-semibold hover:underline"
                          >
                            <Download className="w-3.5 h-3.5" /> Unduh PDF
                          </a>
                        </div>
                      </div>

                      {previewMode === 'real_page' ? (
                        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-100/80 dark:bg-slate-950 p-3 sm:p-4 space-y-3">
                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                            <div className="flex items-center gap-1.5">
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={placement.page <= 1}
                                onClick={() => setPlacement((p) => ({ ...p, page: Math.max(1, p.page - 1) }))}
                              >
                                Sebelumnya
                              </Button>
                              <span className="px-2.5 py-1 rounded-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-mono text-[11px] tabular-nums">
                                Hal {placement.page} / {Math.max(1, pageMeta.pageCount)}
                              </span>
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={placement.page >= Math.max(1, pageMeta.pageCount)}
                                onClick={() =>
                                  setPlacement((p) => ({
                                    ...p,
                                    page: Math.min(Math.max(1, pageMeta.pageCount), p.page + 1),
                                  }))
                                }
                              >
                                Berikutnya
                              </Button>
                            </div>
                            {!isIssuedOrFinal && (
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="text-[11px] text-slate-500">Klik pada halaman untuk letakkan:</span>
                                <button
                                  type="button"
                                  onClick={() => setPlaceTarget(placeTarget === 'qr' ? null : 'qr')}
                                  className={`px-2.5 py-1 rounded-md text-[11px] font-semibold border transition-colors ${
                                    placeTarget === 'qr'
                                      ? 'border-[#0284C7] bg-[#0284C7] text-white'
                                      : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300'
                                  }`}
                                >
                                  QR Verifikasi
                                </button>
                                {stampMode !== 'qr_only' && (
                                  <button
                                    type="button"
                                    onClick={() => setPlaceTarget(placeTarget === 'sig' ? null : 'sig')}
                                    className={`px-2.5 py-1 rounded-md text-[11px] font-semibold border transition-colors ${
                                      placeTarget === 'sig'
                                        ? 'border-emerald-600 bg-emerald-600 text-white'
                                        : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300'
                                    }`}
                                  >
                                    Blok TTE
                                  </button>
                                )}
                              </div>
                            )}
                          </div>

                          <div className="flex justify-center">
                            <div
                              onClick={handleClickToPlace}
                              className={`relative w-full bg-white rounded-lg border border-slate-300 shadow-sm overflow-hidden select-none ${
                                !isIssuedOrFinal && placeTarget ? 'cursor-crosshair' : ''
                              } ${isLandscape ? 'aspect-[842/595] max-w-[680px]' : 'aspect-[595/842] max-w-[460px]'}`}
                            >
                              <img
                                key={`${selectedDoc.id}-${placement.page}-${pagePreviewNonce}`}
                                src={apiUrl(
                                  `/api/doc-center/documents/${selectedDoc.id}/page-preview?page=${placement.page}&version=${
                                    isIssuedOrFinal ? 'final' : 'current'
                                  }&r=${pagePreviewNonce}`
                                )}
                                alt={`Pratinjau Halaman ${placement.page} Dokumen PDF`}
                                className="w-full h-full object-contain pointer-events-none"
                              />
                              {!isIssuedOrFinal && (
                                <>
                                  <div
                                    style={{
                                      left: `${qrLeftPct}%`,
                                      bottom: `${qrBottomPct}%`,
                                      width: `${qrWPct}%`,
                                      height: `${qrHPct}%`,
                                    }}
                                    className="absolute border-2 border-dashed border-sky-500 bg-white/90 rounded p-0.5 flex items-center justify-center shadow-xs pointer-events-none"
                                    title={`QR Verifikasi (${placement.qrX}, ${placement.qrY})`}
                                  >
                                    <img
                                      src={apiUrl(`/api/public/verify/${encodeURIComponent(selectedDoc.verificationId)}/qr.svg`)}
                                      alt="QR Preview"
                                      className="w-full h-full object-contain"
                                    />
                                  </div>
                                  {stampMode !== 'qr_only' && (
                                    <div
                                      style={{
                                        left: `${sigLeftPct}%`,
                                        bottom: `${sigBottomPct}%`,
                                        width: `${sigWPct}%`,
                                        height: `${sigHPct}%`,
                                      }}
                                      className="absolute border-2 border-dashed border-emerald-600 bg-sky-50/90 rounded px-2 py-1 flex flex-col justify-center overflow-hidden shadow-xs pointer-events-none"
                                      title={`Blok TTE (${placement.sigX}, ${placement.sigY})`}
                                    >
                                      <p className="text-[8px] font-bold uppercase tracking-wider text-sky-700 truncate">
                                        {stampMode === 'qr_with_caption'
                                          ? 'Keterangan Verifikasi QR'
                                          : trustLevel === 'internal_approval'
                                          ? 'Persetujuan Internal'
                                          : 'TTE Internal SATU DPBI'}
                                      </p>
                                      <p className="text-[10px] font-bold text-slate-900 truncate">
                                        {signerName || selectedDoc.signerName || 'Super Admin SATU DPBI'}
                                      </p>
                                      <p className="text-[8px] text-slate-600 truncate">
                                        {signerTitle || selectedDoc.signerTitle || 'Ketua Umum DPBI'}
                                      </p>
                                    </div>
                                  )}
                                </>
                              )}
                            </div>
                          </div>
                          <p className="text-[11px] text-slate-500 text-center">
                            Pratinjau halaman PDF aktual ({pageW}×{pageH} pt) — klik pada pratinjau halaman untuk memindahkan posisi{' '}
                            <strong>{placeTarget === 'sig' ? 'Blok TTE' : 'QR Verifikasi'}</strong> sebelum disimpan atau disahkan.
                          </p>
                        </div>
                      ) : previewMode === 'canvas' ? (
                        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-100/80 dark:bg-slate-950 p-3 sm:p-4 flex flex-col items-center">
                          <div
                            className={`relative w-full bg-white text-slate-900 rounded-lg border border-slate-300 shadow-sm overflow-hidden ${
                              isLandscape ? 'aspect-[842/595] max-w-[640px]' : 'aspect-[595/842] max-w-[440px]'
                            }`}
                          >
                            <div className="p-4 sm:p-6 space-y-3 text-[11px]">
                              <div className="flex items-center gap-2.5 pb-2.5 border-b-2 border-slate-800">
                                <img
                                  src="/assets/optimized/logotp_bf31c116.webp"
                                  alt="Logo DPBI"
                                  width={32}
                                  height={32}
                                  loading="lazy"
                                  decoding="async"
                                  className="w-8 h-8 object-contain shrink-0"
                                />
                                <div className="min-w-0">
                                  <p className="text-[9px] font-bold uppercase tracking-wider text-sky-700">
                                    Duta Pelajar Berbudaya Indonesia · {selectedDoc.unitOrRegion}
                                  </p>
                                  <p className="font-display font-bold text-xs text-slate-900 truncate">
                                    {selectedDoc.documentKindLabel}
                                  </p>
                                  <p className="font-mono text-[9px] text-slate-600 tabular-nums truncate">
                                    No: {selectedDoc.documentNumber || '[Nomor dialokasikan saat pengesahan]'}
                                  </p>
                                </div>
                              </div>

                              <div className="space-y-1.5">
                                <p className="font-bold text-xs sm:text-sm text-slate-900 leading-snug">
                                  {selectedDoc.title}
                                </p>
                                {selectedDoc.subject && (
                                  <p className="text-[10px] text-slate-600">
                                    <span className="font-semibold">Perihal:</span> {selectedDoc.subject}
                                  </p>
                                )}
                                {selectedDoc.recipientName && (
                                  <p className="text-[10px] text-slate-600">
                                    <span className="font-semibold">Penerima:</span> {selectedDoc.recipientName}
                                  </p>
                                )}
                                {selectedDoc.description && (
                                  <p className="text-[10px] text-slate-700 leading-relaxed whitespace-pre-line line-clamp-6 pt-1">
                                    {selectedDoc.description}
                                  </p>
                                )}
                              </div>
                            </div>

                            {/* Live QR Placement Preview Box */}
                            <div
                              style={{
                                left: `${qrLeftPct}%`,
                                bottom: `${qrBottomPct}%`,
                                width: `${qrWPct}%`,
                                height: `${qrHPct}%`,
                              }}
                              className="absolute border-2 border-dashed border-sky-500 bg-white/95 rounded p-0.5 flex flex-col items-center justify-center shadow-xs pointer-events-none"
                              title={`QR Verifikasi Hal ${placement.page}`}
                            >
                              <img
                                src={apiUrl(`/api/public/verify/${encodeURIComponent(selectedDoc.verificationId)}/qr.svg`)}
                                alt="QR Preview"
                                className="w-full h-full object-contain"
                              />
                            </div>

                            {/* Live TTE Signature Placement Preview Box */}
                            {stampMode !== 'qr_only' && (
                              <div
                                style={{
                                  left: `${sigLeftPct}%`,
                                  bottom: `${sigBottomPct}%`,
                                  width: `${sigWPct}%`,
                                  height: `${sigHPct}%`,
                                }}
                                className="absolute border-2 border-dashed border-emerald-600 bg-sky-50/90 rounded px-2 py-1 flex flex-col justify-center overflow-hidden shadow-xs pointer-events-none"
                                title={`Blok TTE Hal ${placement.page}`}
                              >
                                <p className="text-[8px] font-bold uppercase tracking-wider text-sky-700 truncate">
                                  {stampMode === 'qr_with_caption'
                                    ? 'Keterangan Verifikasi QR'
                                    : trustLevel === 'internal_approval'
                                    ? 'Persetujuan Internal'
                                    : 'TTE Internal SATU DPBI'}
                                </p>
                                <p className="text-[10px] font-bold text-slate-900 truncate">
                                  {signerName || selectedDoc.signerName || 'Super Admin SATU DPBI'}
                                </p>
                                <p className="text-[8px] text-slate-600 truncate">
                                  {signerTitle || selectedDoc.signerTitle || 'Ketua Umum DPBI'}
                                </p>
                              </div>
                            )}
                          </div>
                          <p className="text-[10px] text-slate-500 mt-2 text-center">
                            Simulasi tata letak halaman {placement.page} ({pageW}×{pageH}pt ·{' '}
                            {pageMeta.pageCount || selectedDoc.inspectionReport?.pageCount || 1} halaman PDF terdeteksi)
                          </p>
                        </div>
                      ) : (
                        <div className="rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-950 h-[380px]">
                          <iframe
                            key={`${selectedDoc.id}-${selectedDoc.currentVersion}-${selectedDoc.status}`}
                            title={`Pratinjau PDF ${selectedDoc.title}`}
                            src={apiUrl(`/api/doc-center/documents/${selectedDoc.id}/pdf`)}
                            className="w-full h-full border-0"
                          />
                        </div>
                      )}
                    </div>
                  );
                })()}

                {/* Coordinates Placement (editable before issued) */}
                {!isIssuedOrFinal && (
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="font-bold text-slate-900 dark:text-white">
                          Penempatan Blok TTE &amp; QR Verifikasi pada Halaman PDF
                        </p>
                        <p className="text-[11px] text-slate-500">
                          Satuan poin PDF (A4 portrait 595×842pt, landscape 842×595pt). Sesuaikan bila area tanda tangan
                          berbeda.
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <div className="flex flex-wrap items-center gap-1">
                          <Button size="sm" variant="outline" onClick={() => applyPlacementPreset('kanan_bawah')}>
                            Kanan Bawah
                          </Button>
                          <Button size="sm" variant="outline" onClick={() => applyPlacementPreset('kiri_bawah')}>
                            Kiri Bawah
                          </Button>
                          <Button size="sm" variant="outline" onClick={() => applyPlacementPreset('area_ttd')}>
                            Area Tanda Tangan
                          </Button>
                        </div>
                        <Button
                          size="sm"
                          variant="outline"
                          loading={busyAction === 'placement'}
                          onClick={handleSavePlacement}
                        >
                          Simpan Koordinat
                        </Button>
                      </div>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                      <Input
                        label="Halaman Target"
                        type="number"
                        min={1}
                        value={placement.page}
                        onChange={(e) => setPlacement({ ...placement, page: Number(e.target.value) || 1 })}
                      />
                      <Input
                        label="Posisi X TTE"
                        type="number"
                        value={placement.sigX}
                        onChange={(e) => setPlacement({ ...placement, sigX: Number(e.target.value) || 0 })}
                      />
                      <Input
                        label="Posisi Y TTE"
                        type="number"
                        value={placement.sigY}
                        onChange={(e) => setPlacement({ ...placement, sigY: Number(e.target.value) || 0 })}
                      />
                      <Input
                        label="Ukuran QR (pt)"
                        type="number"
                        min={60}
                        max={130}
                        value={placement.qrSize}
                        onChange={(e) => setPlacement({ ...placement, qrSize: Number(e.target.value) || 80 })}
                      />
                      <Input
                        label="Posisi X QR"
                        type="number"
                        value={placement.qrX}
                        onChange={(e) => setPlacement({ ...placement, qrX: Number(e.target.value) || 0 })}
                      />
                      <Input
                        label="Posisi Y QR"
                        type="number"
                        value={placement.qrY}
                        onChange={(e) => setPlacement({ ...placement, qrY: Number(e.target.value) || 0 })}
                      />
                      <Input
                        label="Lebar Blok TTE"
                        type="number"
                        value={placement.sigWidth}
                        onChange={(e) => setPlacement({ ...placement, sigWidth: Number(e.target.value) || 215 })}
                      />
                      <Input
                        label="Tinggi Blok TTE"
                        type="number"
                        value={placement.sigHeight}
                        onChange={(e) => setPlacement({ ...placement, sigHeight: Number(e.target.value) || 86 })}
                      />
                    </div>
                  </div>
                )}

                {/* Peninjauan Nomor & Multi-Signer TTE + Keputusan Pengesahan */}
                {!isIssuedOrFinal && (
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-4 space-y-3 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                          <Hash className="w-4 h-4 text-[#0284C7]" />
                          Peninjauan Penomoran Dokumen
                        </p>
                        <p className="text-[11px] text-slate-500">
                          Status review nomor:{' '}
                          <strong className="text-slate-900 dark:text-white">
                            {selectedDoc.numberReviewStatus === 'disetujui'
                              ? 'Disetujui'
                              : selectedDoc.numberReviewStatus === 'perlu_revisi'
                              ? 'Perlu Revisi'
                              : selectedDoc.numberReviewStatus === 'dibatalkan'
                              ? 'Nomor Dibatalkan Permanen'
                              : 'Belum Direview'}
                          </strong>
                          {selectedDoc.numberReviewedBy ? ` · oleh ${selectedDoc.numberReviewedBy}` : ''}
                        </p>
                      </div>
                      {(canDecideSelected || canManageNumbering) && (
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Button
                            size="sm"
                            variant="outline"
                            loading={busyAction === 'num-disetujui'}
                            onClick={() => handleReviewNumber('disetujui')}
                          >
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" /> Setujui Nomor
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            loading={busyAction === 'num-perlu_revisi'}
                            onClick={() => handleReviewNumber('perlu_revisi')}
                          >
                            <RotateCcw className="w-3.5 h-3.5 text-amber-600" /> Revisi Nomor
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => setCancelNumberOpen((v) => !v)}
                          >
                            <Ban className="w-3.5 h-3.5 text-rose-600" /> Batalkan Nomor
                          </Button>
                        </div>
                      )}
                    </div>
                    {(canDecideSelected || canManageNumbering) && (
                      <Input
                        label="Catatan Peninjauan Penomoran (Wajib min. 5 karakter bila Revisi)"
                        value={numberReviewNote}
                        onChange={(e) => setNumberReviewNote(e.target.value)}
                        placeholder="Mis. Kode surat disesuaikan menjadi SK sebelum diterbitkan..."
                      />
                    )}
                    {cancelNumberOpen && (
                      <div className="rounded-lg border border-rose-200 dark:border-rose-800 bg-rose-50/70 dark:bg-rose-950/30 p-3 space-y-2">
                        <p className="font-semibold text-rose-800 dark:text-rose-200">
                          Pembatalan Nomor Permanen: nomor yang dibatalkan dicatat ke registri permanen dan tidak akan pernah dipakai ulang.
                        </p>
                        <Input
                          label="Alasan Pembatalan Nomor *"
                          value={cancelNumberReason}
                          onChange={(e) => setCancelNumberReason(e.target.value)}
                          placeholder="Minimal 5 karakter alasan pembatalan nomor..."
                        />
                        <div className="flex flex-wrap gap-2">
                          <Button
                            size="sm"
                            variant="danger"
                            loading={busyAction === 'cancel-number'}
                            onClick={handleCancelNumber}
                          >
                            Konfirmasi Batalkan Nomor Permanen
                          </Button>
                          <Button size="sm" variant="outline" onClick={() => setCancelNumberOpen(false)}>
                            Batal
                          </Button>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* Multi-Signer TTE Configuration & Step Signing */}
                {!isIssuedOrFinal && (
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                          <Users className="w-4 h-4 text-[#0284C7]" />
                          Multi-Penandatangan TTE Internal ({selectedDoc.signers?.length || 0} Penandatangan Aktif)
                        </p>
                        <p className="text-[11px] text-slate-500">
                          Gunakan mode ini bila dokumen ditandatangani &ge; 2 pejabat (Berurutan atau Paralel) dengan koordinat halaman masing-masing.
                        </p>
                      </div>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setMultiSignerEditorOpen((v) => !v)}
                      >
                        {multiSignerEditorOpen ? 'Sembunyikan Multi-Signer' : 'Atur Multi-Signer (>= 2)'}
                      </Button>
                    </div>

                    {selectedDoc.signers && selectedDoc.signers.length > 0 && (
                      <div className="space-y-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 p-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-semibold text-slate-800 dark:text-slate-200">
                            Alur Aktif: {selectedDoc.signingMode === 'parallel' ? 'Paralel (Bebas Urutan)' : 'Berurutan (#1 → Berikutnya)'}
                          </span>
                          <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                            {selectedDoc.signers.filter((s) => s.signingStatus === 'sudah_ttd').length} / {selectedDoc.signers.length} Selesai TTE
                          </span>
                        </div>
                        <div className="divide-y divide-slate-200/70 dark:divide-slate-800">
                          {selectedDoc.signers.map((s) => (
                            <div key={s.id} className="py-2 flex flex-wrap items-center justify-between gap-2">
                              <div className="min-w-0">
                                <p className="font-bold text-slate-900 dark:text-white">
                                  #{s.signerOrder} · {s.signerName}
                                </p>
                                <p className="text-[11px] text-slate-500">
                                  {s.signerTitle} · Hal {s.placement?.page || 1} ({s.placement?.sigX ?? 0}, {s.placement?.sigY ?? 0} pt)
                                </p>
                              </div>
                              <div className="flex items-center gap-2 shrink-0">
                                {s.signingStatus === 'sudah_ttd' ? (
                                  <span className="px-2 py-1 rounded-md bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 font-semibold text-[11px]">
                                    Sudah TTE {s.signedAt ? `· ${formatTanggalIndonesia(s.signedAt, true)}` : ''}
                                  </span>
                                ) : (
                                  <Button
                                    size="sm"
                                    loading={busyAction === `sign-step-${s.id}`}
                                    onClick={() => handleExecuteSignStep(s.id)}
                                  >
                                    <CheckCircle2 className="w-3.5 h-3.5" /> Tanda Tangani Langkah #{s.signerOrder}
                                  </Button>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {multiSignerEditorOpen && (
                      <div className="space-y-3 pt-1">
                        <div className="flex flex-wrap items-center gap-3">
                          <label className="inline-flex items-center gap-1.5 cursor-pointer font-semibold">
                            <input
                              type="radio"
                              name={`signingMode-${selectedDoc.id}`}
                              checked={signingMode === 'sequential'}
                              onChange={() => setSigningMode('sequential')}
                            />
                            Berurutan (Sequential #1 → #2)
                          </label>
                          <label className="inline-flex items-center gap-1.5 cursor-pointer font-semibold">
                            <input
                              type="radio"
                              name={`signingMode-${selectedDoc.id}`}
                              checked={signingMode === 'parallel'}
                              onChange={() => setSigningMode('parallel')}
                            />
                            Paralel (Siapa saja lebih dulu)
                          </label>
                        </div>

                        <div className="space-y-2">
                          {draftSigners.map((ds, idx) => (
                            <div
                              key={idx}
                              className="rounded-lg border border-slate-200 dark:border-slate-800 p-3 space-y-2 bg-white dark:bg-slate-950/50"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-bold text-[#0284C7]">Penandatangan #{idx + 1}</span>
                                <div className="flex items-center gap-1">
                                  <button
                                    type="button"
                                    disabled={idx === 0}
                                    onClick={() => moveDraftSigner(idx, -1)}
                                    className="p-1 rounded border border-slate-200 dark:border-slate-700 disabled:opacity-40"
                                    title="Naikkan Urutan"
                                  >
                                    <ArrowUp className="w-3 h-3" />
                                  </button>
                                  <button
                                    type="button"
                                    disabled={idx === draftSigners.length - 1}
                                    onClick={() => moveDraftSigner(idx, 1)}
                                    className="p-1 rounded border border-slate-200 dark:border-slate-700 disabled:opacity-40"
                                    title="Turunkan Urutan"
                                  >
                                    <ArrowDown className="w-3 h-3" />
                                  </button>
                                  {draftSigners.length > 1 && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setDraftSigners((prev) =>
                                          prev.filter((_, i) => i !== idx).map((x, n) => ({ ...x, signerOrder: n + 1 }))
                                        )
                                      }
                                      className="p-1 rounded border border-rose-200 text-rose-600"
                                      title="Hapus Baris Penandatangan"
                                    >
                                      <Trash2 className="w-3 h-3" />
                                    </button>
                                  )}
                                </div>
                              </div>
                              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                                {signerCandidates.length > 0 && (
                                  <div className="space-y-1">
                                    <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300">
                                      Pilih Akun Pejabat
                                    </label>
                                    <select
                                      value={ds.signerUserId}
                                      onChange={(e) => {
                                        const found = signerCandidates.find((c) => c.userId === e.target.value);
                                        setDraftSigners((prev) =>
                                          prev.map((row, i) =>
                                            i === idx
                                              ? {
                                                  ...row,
                                                  signerUserId: e.target.value,
                                                  signerName: found ? found.fullName : row.signerName,
                                                  signerTitle: found ? found.positionTitle : row.signerTitle,
                                                }
                                              : row
                                          )
                                        );
                                      }}
                                      className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-2 text-xs"
                                    >
                                      <option value="">-- Kustom / Manual --</option>
                                      {signerCandidates.map((c) => (
                                        <option key={c.userId} value={c.userId}>
                                          {c.fullName} ({c.positionTitle})
                                        </option>
                                      ))}
                                    </select>
                                  </div>
                                )}
                                <Input
                                  label="Nama Penandatangan *"
                                  value={ds.signerName}
                                  onChange={(e) =>
                                    setDraftSigners((prev) =>
                                      prev.map((row, i) => (i === idx ? { ...row, signerName: e.target.value } : row))
                                    )
                                  }
                                />
                                <Input
                                  label="Jabatan *"
                                  value={ds.signerTitle}
                                  onChange={(e) =>
                                    setDraftSigners((prev) =>
                                      prev.map((row, i) => (i === idx ? { ...row, signerTitle: e.target.value } : row))
                                    )
                                  }
                                />
                              </div>
                              <div className="grid grid-cols-3 gap-2">
                                <Input
                                  label="Halaman"
                                  type="number"
                                  min={1}
                                  value={ds.page}
                                  onChange={(e) =>
                                    setDraftSigners((prev) =>
                                      prev.map((row, i) => (i === idx ? { ...row, page: Number(e.target.value) || 1 } : row))
                                    )
                                  }
                                />
                                <Input
                                  label="Koordinat X (pt)"
                                  type="number"
                                  value={ds.sigX}
                                  onChange={(e) =>
                                    setDraftSigners((prev) =>
                                      prev.map((row, i) => (i === idx ? { ...row, sigX: Number(e.target.value) || 0 } : row))
                                    )
                                  }
                                />
                                <Input
                                  label="Koordinat Y (pt)"
                                  type="number"
                                  value={ds.sigY}
                                  onChange={(e) =>
                                    setDraftSigners((prev) =>
                                      prev.map((row, i) => (i === idx ? { ...row, sigY: Number(e.target.value) || 0 } : row))
                                    )
                                  }
                                />
                              </div>
                            </div>
                          ))}
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() =>
                              setDraftSigners((prev) => [
                                ...prev,
                                {
                                  signerOrder: prev.length + 1,
                                  signerUserId: '',
                                  signerName: '',
                                  signerTitle: 'Pejabat DPBI',
                                  page: placement.page || 1,
                                  sigX: Math.max(40, 60 + prev.length * 160),
                                  sigY: 96,
                                  stampMode: 'qr_and_tte',
                                  trustLevel: 'satu_dpbi_internal_tte',
                                },
                              ])
                            }
                          >
                            <Plus className="w-3.5 h-3.5" /> Tambah Penandatangan
                          </Button>
                          <Button
                            size="sm"
                            loading={busyAction === 'save-signers'}
                            onClick={handleSaveMultiSigners}
                          >
                            Simpan Konfigurasi Multi-Signer
                          </Button>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* Approval & Pengesahan Digital Controls (Super Admin nasional / Korwil wilayah) */}
                {!canDecideSelected && !isIssuedOrFinal && canApprove && (
                  <div className="rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30 p-3.5 text-xs text-amber-800 dark:text-amber-300">
                    Dokumen ini berskala nasional atau milik wilayah lain sehingga hanya dapat diputuskan oleh Super Admin.
                  </div>
                )}

                {canDecideSelected && !isIssuedOrFinal && (
                  <div className="rounded-xl border border-sky-200 dark:border-sky-900/70 bg-sky-50/40 dark:bg-sky-950/20 p-4 space-y-4 text-xs">
                    <div className="space-y-1">
                      <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                        <ShieldCheck className="w-4 h-4 text-[#0284C7]" />
                        Keputusan Pengesahan Digital DPBI (TTE Internal SATU DPBI)
                      </h3>
                      <p className="text-slate-600 dark:text-slate-300">
                        Pengesahan menerbitkan nomor resmi DPBI, segel QR verifikasi berlogo DPBI, serta sidik jari integritas SHA-256 pada PDF final.
                      </p>
                      <p className="text-[11px] font-medium text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 rounded-lg px-2.5 py-1.5">
                        Catatan hukum: TTE Internal SATU DPBI merupakan pengesahan administratif dan verifikasi integritas internal organisasi DPBI (bukan TTE tersertifikasi PSrE Komdigi/UU ITE).
                      </p>
                    </div>

                    <div className="space-y-1.5">
                      <p className="font-semibold text-slate-800 dark:text-slate-200">Mode Cap &amp; QR pada Dokumen PDF</p>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        {[
                          {
                            id: 'qr_and_tte' as const,
                            label: 'QR + Blok TTE Lengkap',
                            desc: 'Menampilkan QR Verifikasi beserta blok tanda tangan pengesah.',
                          },
                          {
                            id: 'qr_with_caption' as const,
                            label: 'QR + Keterangan Verifikasi',
                            desc: 'QR Verifikasi disertai ringkasan nomor & pejabat pengesah.',
                          },
                          {
                            id: 'qr_only' as const,
                            label: 'QR Verifikasi Saja',
                            desc: 'Hanya menempelkan QR Verifikasi bila tanda tangan sudah tercetak di PDF.',
                          },
                        ].map((mode) => (
                          <label
                            key={mode.id}
                            className={`p-2.5 rounded-xl border cursor-pointer transition-colors ${
                              stampMode === mode.id
                                ? 'border-[#0284C7] bg-white dark:bg-slate-900'
                                : 'border-slate-200 dark:border-slate-800 bg-white/60 dark:bg-slate-900/40'
                            }`}
                          >
                            <input
                              type="radio"
                              name="stampMode"
                              checked={stampMode === mode.id}
                              onChange={() => setStampMode(mode.id)}
                              className="mr-1.5"
                            />
                            <span className="font-bold text-slate-900 dark:text-white">{mode.label}</span>
                            <span className="block text-[10px] text-slate-500 mt-0.5">{mode.desc}</span>
                          </label>
                        ))}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <label
                        className={`p-3 rounded-xl border cursor-pointer transition-colors ${
                          trustLevel === 'satu_dpbi_internal_tte'
                            ? 'border-[#0284C7] bg-white dark:bg-slate-900'
                            : 'border-slate-200 dark:border-slate-800 bg-white/60 dark:bg-slate-900/40'
                        }`}
                      >
                        <input
                          type="radio"
                          name="trustLevel"
                          checked={trustLevel === 'satu_dpbi_internal_tte'}
                          onChange={() => setTrustLevel('satu_dpbi_internal_tte')}
                          className="mr-2"
                        />
                        <span className="font-bold text-slate-900 dark:text-white">TTE Internal SATU DPBI</span>
                        <span className="block text-[11px] text-slate-500 mt-1">
                          Stempel blok TTE visual + QR verifikasi berlogo DPBI + integritas hash SHA-256 PDF.
                        </span>
                      </label>
                      <label
                        className={`p-3 rounded-xl border cursor-pointer transition-colors ${
                          trustLevel === 'internal_approval'
                            ? 'border-[#0284C7] bg-white dark:bg-slate-900'
                            : 'border-slate-200 dark:border-slate-800 bg-white/60 dark:bg-slate-900/40'
                        }`}
                      >
                        <input
                          type="radio"
                          name="trustLevel"
                          checked={trustLevel === 'internal_approval'}
                          onChange={() => setTrustLevel('internal_approval')}
                          className="mr-2"
                        />
                        <span className="font-bold text-slate-900 dark:text-white">Persetujuan Internal</span>
                        <span className="block text-[11px] text-slate-500 mt-1">
                          Penomoran resmi dan catatan pengesahan portal tanpa stempel blok TTE penuh.
                        </span>
                      </label>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <Input
                        label="Nama Penandatangan pada PDF"
                        value={signerName}
                        onChange={(e) => setSignerName(e.target.value)}
                      />
                      <Input
                        label="Jabatan Penandatangan"
                        value={signerTitle}
                        onChange={(e) => setSignerTitle(e.target.value)}
                      />
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <Textarea
                        label="Catatan Persetujuan / Alasan Revisi atau Penolakan"
                        rows={2}
                        value={decisionNote}
                        onChange={(e) => setDecisionNote(e.target.value)}
                        placeholder="Wajib minimal 5 karakter jika meminta revisi atau menolak..."
                      />
                      <Input
                        type="password"
                        label="Konfirmasi Kata Sandi Penandatangan (Opsional — Re-auth)"
                        value={reauthPassword}
                        onChange={(e) => setReauthPassword(e.target.value)}
                        placeholder="Kosongkan jika tidak memerlukan verifikasi sandi ulang"
                      />
                    </div>

                    <label className="flex items-start gap-2.5 p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={inspectedPreview}
                        onChange={(e) => setInspectedPreview(e.target.checked)}
                        className="mt-0.5 w-4 h-4 rounded text-[#0284C7]"
                      />
                      <span className="font-semibold text-slate-900 dark:text-white">
                        Saya telah memeriksa pratinjau PDF, isi naskah, dan posisi TTE/QR serta memastikan dokumen layak
                        diberi nomor resmi dan disahkan.
                      </span>
                    </label>

                    <div className="flex flex-wrap items-center gap-2.5">
                      <Button
                        variant="primary"
                        loading={busyAction === 'approve'}
                        disabled={!inspectedPreview}
                        onClick={handleApproveAndSign}
                      >
                        <CheckCircle2 className="w-4 h-4" /> Setujui, Beri Nomor &amp; Bubuhkan TTE
                      </Button>
                      <Button
                        variant="outline"
                        loading={busyAction === 'request-revision'}
                        onClick={() => handleRevisionOrReject('request-revision')}
                      >
                        <RotateCcw className="w-4 h-4" /> Minta Revisi
                      </Button>
                      <Button
                        variant="danger"
                        loading={busyAction === 'reject'}
                        onClick={() => handleRevisionOrReject('reject')}
                      >
                        <XCircle className="w-4 h-4" /> Tolak Pengajuan
                      </Button>
                    </div>
                  </div>
                )}

                {/* Controlled Soft Delete (Hanya untuk draf/revisi/ditolak tanpa nomor resmi) */}
                {!['diterbitkan', 'dicabut'].includes(selectedDoc.status) && !selectedDoc.documentNumber && (
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-2.5 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="font-bold text-slate-900 dark:text-white">Penghapusan Terbatas Draf</p>
                        <p className="text-[11px] text-slate-500">
                          Hanya draf/pengajuan yang belum diterbitkan dan belum bernomor resmi yang dapat dihapus (soft-delete dengan jejak audit).
                        </p>
                      </div>
                      <Button size="sm" variant="outline" onClick={() => setSoftDeleteOpen((v) => !v)}>
                        <Trash2 className="w-3.5 h-3.5 text-rose-600" /> Hapus Draf
                      </Button>
                    </div>
                    {softDeleteOpen && (
                      <div className="rounded-lg border border-rose-200 dark:border-rose-800 bg-rose-50/60 dark:bg-rose-950/30 p-3 space-y-2">
                        <Input
                          label="Alasan Penghapusan Draf *"
                          value={softDeleteReason}
                          onChange={(e) => setSoftDeleteReason(e.target.value)}
                          placeholder="Minimal 5 karakter alasan penghapusan draf..."
                        />
                        <div className="flex flex-wrap gap-2">
                          <Button
                            size="sm"
                            variant="danger"
                            loading={busyAction === 'soft-delete'}
                            onClick={handleSoftDeleteDraft}
                          >
                            Konfirmasi Hapus Draf
                          </Button>
                          <Button size="sm" variant="outline" onClick={() => setSoftDeleteOpen(false)}>
                            Batal
                          </Button>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* Super Admin Revoke Control for Published Docs */}
                {canRevokeSelected && selectedDoc.status === 'diterbitkan' && (
                  <div className="rounded-xl border border-rose-200 dark:border-rose-900/60 bg-rose-50/40 dark:bg-rose-950/20 p-4 space-y-3 text-xs">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <h3 className="text-sm font-bold text-rose-700 dark:text-rose-300 flex items-center gap-1.5">
                          <Ban className="w-4 h-4" /> Pencabutan Keabsahan Dokumen Terbit
                        </h3>
                        <p className="text-slate-600 dark:text-slate-300 mt-0.5">
                          Mencabut dokumen akan langsung menandai status verifikasi publik menjadi <strong>Dicabut</strong>. Nomor dokumen ({selectedDoc.documentNumber}) tetap tercatat permanen dan tidak pernah dipakai ulang.
                        </p>
                      </div>
                      {selectedDoc.finalPdfSha256 && (
                        <span className="font-mono text-[10px] text-slate-500 flex items-center gap-1 shrink-0">
                          <Lock className="w-3 h-3" /> {selectedDoc.finalPdfSha256.slice(0, 12)}…
                        </span>
                      )}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <Input
                        label="Alasan Pencabutan untuk Publik *"
                        value={publicRevokeReason}
                        onChange={(e) => setPublicRevokeReason(e.target.value)}
                        placeholder="Ditampilkan pada halaman verifikasi publik"
                      />
                      <Input
                        label="Catatan Internal Pencabutan (Opsional)"
                        value={internalRevokeReason}
                        onChange={(e) => setInternalRevokeReason(e.target.value)}
                        placeholder="Hanya terlihat pada audit log internal"
                      />
                    </div>
                    {!confirmRevokeStep ? (
                      <Button
                        variant="danger"
                        size="sm"
                        onClick={() => {
                          if (publicRevokeReason.trim().length < 5) {
                            notify('Alasan pencabutan untuk publik wajib diisi minimal 5 karakter.', 'error');
                            return;
                          }
                          setConfirmRevokeStep(true);
                        }}
                      >
                        <Ban className="w-3.5 h-3.5" /> Cabut Dokumen Resmi
                      </Button>
                    ) : (
                      <div className="rounded-lg border border-rose-300 dark:border-rose-700 bg-white dark:bg-slate-900 p-3 space-y-2">
                        <p className="font-bold text-rose-700 dark:text-rose-300">
                          Konfirmasi Akhir: Dokumen {selectedDoc.documentNumber || selectedDoc.verificationId} akan ditandai DICABUT di halaman verifikasi publik.
                        </p>
                        <div className="flex flex-wrap gap-2">
                          <Button variant="danger" size="sm" loading={busyAction === 'revoke'} onClick={handleRevoke}>
                            Ya, Cabut Permanen Sekarang
                          </Button>
                          <Button variant="outline" size="sm" onClick={() => setConfirmRevokeStep(false)}>
                            Batal
                          </Button>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {auditItems.length > 0 && (
                  <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-2 text-xs">
                    <p className="font-bold text-slate-700 dark:text-slate-200">Jejak Audit Dokumen Terkini</p>
                    <div className="divide-y divide-slate-100 dark:divide-slate-800">
                      {auditItems.map((a) => (
                        <div key={a.id} className="py-2 flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <span className="font-mono font-semibold text-[#0284C7]">{a.action}</span>
                            <span className="text-slate-500 ml-2">oleh {a.actorName}</span>
                            {a.note && <p className="text-slate-600 dark:text-slate-300 mt-0.5">{a.note}</p>}
                          </div>
                          <span className="font-mono text-[11px] tabular-nums text-slate-400">
                            {formatTanggalIndonesia(a.createdAt, true)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </Card>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
