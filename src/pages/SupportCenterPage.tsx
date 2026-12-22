import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  Clock,
  FileText,
  Film,
  History,
  LifeBuoy,
  MessageSquare,
  Paperclip,
  Reply,
  Route,
  Send,
  ShieldCheck,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import {
  apiGet,
  apiPatch,
  apiPost,
  apiPut,
  apiUploadFile,
  apiUrl,
  generateIdempotencyKey,
} from '../lib/api';
import { formatTanggalIndonesia } from '../lib/rbac';
import type {
  SupportTicketCategory,
  SupportTicketEtaSummary,
  SupportTicketMessageRecord,
  SupportTicketPriority,
  SupportTicketRecord,
  SupportTicketRoutingHistoryRecord,
  SupportTicketRoutingRecord,
  SupportTicketStatus,
  SupportTicketTypingUser,
} from '../lib/types';
import {
  EmptyState,
  GlassCard,
  PageContainer,
  PageHeader,
  Skeleton,
  StatusIndicator,
} from '../components/ui';
import { PdfExtractHelper } from '../components/PdfExtractHelper';
import { AutosaveBadge, DraftRecoveryAndConflictBanner, useWorkDraft } from '../components/AutosaveStatus';

const CATEGORY_LABELS: Record<SupportTicketCategory, string> = {
  bug_fungsional: 'Gangguan Fitur / Error Sistem',
  kesalahan_akses: 'Masalah Hak Akses / RBAC',
  data_tidak_sesuai: 'Data Tidak Sesuai / Sinkronisasi',
  kendala_unggah: 'Kendala Unggah Dokumen / Foto',
  kinerja_lambat: 'Halaman Lambat / Time Out',
  saran_perbaikan: 'Saran Peningkatan Layanan',
};

const PRIORITY_LABELS: Record<SupportTicketPriority, string> = {
  rendah: 'Rendah',
  sedang: 'Sedang',
  tinggi: 'Tinggi',
  kritis: 'Kritis (Menghambat Kerja)',
};

const STATUS_LABELS: Record<string, string> = {
  baru: 'Baru',
  menunggu_penugasan: 'Menunggu Penugasan',
  ditangani: 'Sedang Ditangani',
  menunggu_informasi_pengguna: 'Menunggu Info Pelapor',
  menunggu_tindak_lanjut: 'Menunggu Tindak Lanjut',
  selesai: 'Selesai',
  ditutup: 'Ditutup',
  ditinjau: 'Ditinjau',
  diproses: 'Diproses',
  ditolak: 'Ditolak',
};

const CANONICAL_STATUSES: SupportTicketStatus[] = [
  'baru',
  'menunggu_penugasan',
  'ditangani',
  'menunggu_informasi_pengguna',
  'menunggu_tindak_lanjut',
  'selesai',
  'ditutup',
];

export function SupportCenterPage({ initialTicketId }: { initialTicketId?: string } = {}) {
  const { user, notify, navigate } = useAuth();
  const [tickets, setTickets] = useState<SupportTicketRecord[]>([]);
  const [canManageAll, setCanManageAll] = useState(false);
  const [systemErrors, setSystemErrors] = useState<
    { reference_code: string; http_status: number; route: string; created_at: string }[]
  >([]);
  const [handlers, setHandlers] = useState<{ id: string; full_name: string; role: string }[]>([]);
  const [routingRules, setRoutingRules] = useState<SupportTicketRoutingRecord[]>([]);
  const [routingHistory, setRoutingHistory] = useState<SupportTicketRoutingHistoryRecord[]>([]);
  const [routingOpen, setRoutingOpen] = useState(false);
  const [routingHistoryOpen, setRoutingHistoryOpen] = useState(false);
  const [savingRouting, setSavingRouting] = useState(false);

  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState<string>('semua');
  const [scopeFilter, setScopeFilter] = useState<'all' | 'mine'>('all');
  const [responseEta, setResponseEta] = useState<SupportTicketEtaSummary | null>(null);

  // Create Ticket State
  const initialQuery = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<SupportTicketCategory>('bug_fungsional');
  const [priority, setPriority] = useState<SupportTicketPriority>('sedang');
  const [pagePath, setPagePath] = useState(initialQuery?.get('from') || '/beranda');
  const [errorRefCode, setErrorRefCode] = useState(initialQuery?.get('ref') || '');
  const [description, setDescription] = useState('');
  const [screenshotFileId, setScreenshotFileId] = useState<string | null>(null);
  const [screenshotFileName, setScreenshotFileName] = useState<string | null>(null);
  const [videoFileId, setVideoFileId] = useState<string | null>(null);
  const [videoFileName, setVideoFileName] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadingVideo, setUploadingVideo] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitIdempotencyKey, setSubmitIdempotencyKey] = useState(() => generateIdempotencyKey('tiket'));

  const ticketDraftPayload = {
    title,
    category,
    priority,
    pagePath,
    errorRefCode,
    description,
    screenshotFileId,
    screenshotFileName,
    videoFileId,
    videoFileName,
  };
  const ticketDirty = Boolean(
    title.trim() ||
      description.trim() ||
      errorRefCode.trim() ||
      screenshotFileId ||
      videoFileId
  );
  const ticketWorkDraft = useWorkDraft('support_ticket', 'new', ticketDraftPayload, {
    enabled: Boolean(user),
    dirty: ticketDirty,
    onApplyServerDraft: (p) => {
      if (p.title !== undefined) setTitle(p.title);
      if (p.category) setCategory(p.category);
      if (p.priority) setPriority(p.priority);
      if (p.pagePath !== undefined) setPagePath(p.pagePath);
      if (p.errorRefCode !== undefined) setErrorRefCode(p.errorRefCode);
      if (p.description !== undefined) setDescription(p.description);
      if (p.screenshotFileId !== undefined) setScreenshotFileId(p.screenshotFileId);
      if (p.screenshotFileName !== undefined) setScreenshotFileName(p.screenshotFileName);
      if (p.videoFileId !== undefined) setVideoFileId(p.videoFileId);
      if (p.videoFileName !== undefined) setVideoFileName(p.videoFileName);
      notify('Draf laporan kendala diterapkan.', 'info');
    },
  });

  // Dedicated Chat Room State
  const [selectedTicket, setSelectedTicket] = useState<SupportTicketRecord | null>(null);
  const [loadingSelectedTicket, setLoadingSelectedTicket] = useState(false);
  const [ticketDetailOpen, setTicketDetailOpen] = useState(false);
  const [triageOpen, setTriageOpen] = useState(false);
  const [messages, setMessages] = useState<SupportTicketMessageRecord[]>([]);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [replyText, setReplyText] = useState('');
  const [replyIsInternal, setReplyIsInternal] = useState(false);
  const [replyToMessage, setReplyToMessage] = useState<SupportTicketMessageRecord | null>(null);
  const [replyFile, setReplyFile] = useState<{ fileId: string; fileName: string; mimeType: string } | null>(null);
  const [uploadingReplyFile, setUploadingReplyFile] = useState(false);
  const [sendingReply, setSendingReply] = useState(false);
  const [activeTypers, setActiveTypers] = useState<SupportTicketTypingUser[]>([]);
  const lastTypingEmitRef = React.useRef<number>(0);

  // Admin Triage Controls
  const [triageStatus, setTriageStatus] = useState<SupportTicketStatus>('ditangani');
  const [triagePriority, setTriagePriority] = useState<SupportTicketPriority>('sedang');
  const [triagePicId, setTriagePicId] = useState<string>('');
  const [triageAdminNote, setTriageAdminNote] = useState('');
  const [triageResolution, setTriageResolution] = useState('');
  const [updatingTriage, setUpdatingTriage] = useState(false);
  const [governanceBusy, setGovernanceBusy] = useState(false);
  const [showRejectCloseForm, setShowRejectCloseForm] = useState(false);
  const [rejectCloseReason, setRejectCloseReason] = useState('');
  const [faqOpen, setFaqOpen] = useState(false);
  const [faqQuestion, setFaqQuestion] = useState('');
  const [faqAnswer, setFaqAnswer] = useState('');
  const [faqCategory, setFaqCategory] = useState('Umum');
  const [faqApproveNow, setFaqApproveNow] = useState(false);
  const [promotingFaq, setPromotingFaq] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  const canEditRouting = user?.role === 'super_admin';

  const loadTickets = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (scopeFilter === 'mine') qs.set('mine', '1');
      if (statusFilter !== 'semua') qs.set('status', statusFilter);
      const res = await apiGet<{
        tickets: SupportTicketRecord[];
        canManageAll: boolean;
        systemErrors: { reference_code: string; http_status: number; route: string; created_at: string }[];
        handlers: { id: string; full_name: string; role: string }[];
        routingRules?: SupportTicketRoutingRecord[];
        routingHistory?: SupportTicketRoutingHistoryRecord[];
        responseEta?: SupportTicketEtaSummary;
      }>(`/api/support-tickets${qs.toString() ? `?${qs.toString()}` : ''}`);
      setTickets(res.tickets);
      setCanManageAll(res.canManageAll);
      setSystemErrors(res.systemErrors || []);
      setHandlers(res.handlers || []);
      if (res.routingRules) setRoutingRules(res.routingRules);
      if (res.routingHistory) setRoutingHistory(res.routingHistory);
      if (res.responseEta) setResponseEta(res.responseEta);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memuat tiket kendala.', 'error');
    } finally {
      setLoading(false);
    }
  }, [scopeFilter, statusFilter, notify]);

  useEffect(() => {
    loadTickets();
  }, [loadTickets]);

  const loadTicketMessages = useCallback(async (ticketId: string, silent = false) => {
    if (!silent) setLoadingMessages(true);
    try {
      const res = await apiGet<{ messages: SupportTicketMessageRecord[] }>(
        `/api/support-tickets/${ticketId}/messages`
      );
      setMessages(res.messages || []);
    } catch (err) {
      if (!silent) {
        notify(err instanceof Error ? err.message : 'Gagal memuat percakapan tiket.', 'error');
      }
    } finally {
      if (!silent) setLoadingMessages(false);
    }
  }, [notify]);

  const loadTypingStatus = useCallback(async (ticketId: string) => {
    try {
      const res = await apiGet<{ activeTypers: SupportTicketTypingUser[] }>(
        `/api/support-tickets/${ticketId}/typing`
      );
      setActiveTypers(res.activeTypers || []);
    } catch {
      // silent polling
    }
  }, []);

  useEffect(() => {
    if (!selectedTicket) {
      setActiveTypers([]);
      return;
    }
    loadTicketMessages(selectedTicket.id);
    loadTypingStatus(selectedTicket.id);
    const msgTimer = window.setInterval(() => {
      loadTicketMessages(selectedTicket.id, true);
    }, 5000);
    const typingTimer = window.setInterval(() => {
      loadTypingStatus(selectedTicket.id);
    }, 3000);
    return () => {
      window.clearInterval(msgTimer);
      window.clearInterval(typingTimer);
    };
  }, [selectedTicket?.id, loadTicketMessages, loadTypingStatus]);

  useEffect(() => {
    if (!selectedTicket) return;
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [selectedTicket?.id, messages.length]);

  const handleUploadScreenshot = async (file: File) => {
    setUploading(true);
    try {
      const up = await apiUploadFile(file, 'support_ticket');
      setScreenshotFileId(up.fileId);
      setScreenshotFileName(up.fileName);
      notify('Lampiran tangkapan layar berhasil diunggah.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mengunggah lampiran.', 'error');
    } finally {
      setUploading(false);
    }
  };

  const handleUploadVideo = async (file: File) => {
    if (!['video/mp4', 'video/webm'].includes(file.type)) {
      notify('Format video harus MP4 atau WebM.', 'error');
      return;
    }
    if (file.size > 15 * 1024 * 1024) {
      notify('Ukuran video rekaman kendala maksimal 15 MB.', 'error');
      return;
    }
    setUploadingVideo(true);
    try {
      const up = await apiUploadFile(file, 'support_ticket');
      setVideoFileId(up.fileId);
      setVideoFileName(up.fileName);
      notify('Video rekaman kendala berhasil diunggah.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mengunggah video kendala.', 'error');
    } finally {
      setUploadingVideo(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (title.trim().length < 4 || description.trim().length < 10) {
      notify('Judul (minimal 4 karakter) dan uraian kendala (minimal 10 karakter) wajib diisi.', 'warning');
      return;
    }
    setSubmitting(true);
    try {
      const created = await apiPost<{ ok: boolean; ticketNumber: string }>(
        '/api/support-tickets',
        {
          title: title.trim(),
          category,
          priority,
          pagePath: pagePath.trim() || '/beranda',
          moduleName: pagePath.replace(/^\//, '').split('/')[0] || 'umum',
          errorRefCode: errorRefCode.trim() || null,
          description: description.trim(),
          screenshotFileId,
          screenshotFileName,
          videoFileId,
          videoFileName,
        },
        false,
        { idempotencyKey: submitIdempotencyKey }
      );
      notify(`Laporan kendala ${created.ticketNumber} berhasil dikirim.`, 'success');
      setTitle('');
      setDescription('');
      setErrorRefCode('');
      setScreenshotFileId(null);
      setScreenshotFileName(null);
      setVideoFileId(null);
      setVideoFileName(null);
      setSubmitIdempotencyKey(generateIdempotencyKey('tiket'));
      await ticketWorkDraft.clearServerDraft().catch(() => {});
      await loadTickets();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mengirim tiket kendala.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const applyTicketToRoom = useCallback((t: SupportTicketRecord) => {
    setSelectedTicket(t);
    setMessages([]);
    setReplyText('');
    setReplyIsInternal(false);
    setReplyToMessage(null);
    setReplyFile(null);
    setActiveTypers([]);
    setShowRejectCloseForm(false);
    setRejectCloseReason('');
    setTicketDetailOpen(false);
    setFaqOpen(false);
    setFaqQuestion(t.title || '');
    setFaqAnswer(t.resolutionNote || t.description || '');
    setFaqCategory(CATEGORY_LABELS[t.category] || t.category || 'Umum');
    setFaqApproveNow(false);
    setTriageStatus(t.status);
    setTriagePriority(t.priority);
    setTriagePicId(t.assignedToId || '');
    setTriageAdminNote(t.adminNote || '');
    setTriageResolution(t.resolutionNote || '');
  }, []);

  const openTicketRoom = useCallback(
    (t: SupportTicketRecord) => {
      applyTicketToRoom(t);
      navigate(`/kendala/${encodeURIComponent(t.id)}`);
    },
    [applyTicketToRoom, navigate]
  );

  const leaveChatRoom = useCallback(() => {
    setSelectedTicket(null);
    setReplyToMessage(null);
    navigate('/kendala');
  }, [navigate]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const qsTiket = new URLSearchParams(window.location.search).get('tiket');
    const targetId = initialTicketId || qsTiket;
    if (!targetId) {
      if (selectedTicket) setSelectedTicket(null);
      return;
    }
    if (selectedTicket && (selectedTicket.id === targetId || selectedTicket.ticketNumber === targetId)) {
      return;
    }
    const existing = tickets.find((t) => t.id === targetId || t.ticketNumber === targetId);
    if (existing) {
      applyTicketToRoom(existing);
      if (!initialTicketId && qsTiket) {
        navigate(`/kendala/${encodeURIComponent(existing.id)}`);
      }
      return;
    }
    let cancelled = false;
    setLoadingSelectedTicket(true);
    apiGet<{
      ticket: SupportTicketRecord;
      canManageAll?: boolean;
      handlers?: { id: string; full_name: string; role: string }[];
      responseEta?: SupportTicketEtaSummary;
    }>(`/api/support-tickets/${encodeURIComponent(targetId)}`)
      .then((res) => {
        if (cancelled) return;
        if (res.canManageAll !== undefined) setCanManageAll(res.canManageAll);
        if (res.handlers) setHandlers(res.handlers);
        if (res.responseEta) setResponseEta(res.responseEta);
        applyTicketToRoom(res.ticket);
      })
      .catch((err) => {
        if (cancelled) return;
        notify(err instanceof Error ? err.message : 'Ruang percakapan tiket tidak ditemukan.', 'error');
        navigate('/kendala');
      })
      .finally(() => {
        if (!cancelled) setLoadingSelectedTicket(false);
      });
    return () => {
      cancelled = true;
    };
  }, [initialTicketId, tickets, selectedTicket, applyTicketToRoom, navigate, notify]);

  const emitTypingPing = (ticketId: string, active: boolean) => {
    const now = Date.now();
    if (active && now - lastTypingEmitRef.current < 2400) return;
    lastTypingEmitRef.current = now;
    apiPost(`/api/support-tickets/${ticketId}/typing`, { isTyping: active }).catch(() => {});
  };

  const handleSendReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTicket) return;
    if (!replyText.trim() && !replyFile) {
      notify('Tulis pesan balasan atau pilih lampiran bukti terlebih dahulu.', 'warning');
      return;
    }
    setSendingReply(true);
    try {
      const res = await apiPost<{ ok: boolean; nextStatus: SupportTicketStatus }>(
        `/api/support-tickets/${selectedTicket.id}/messages`,
        {
          message: replyText.trim(),
          isInternal: canManageAll && replyIsInternal,
          replyToMessageId: replyToMessage?.id || null,
          attachmentFileId: replyFile?.fileId || null,
          attachmentFileName: replyFile?.fileName || null,
          attachmentMimeType: replyFile?.mimeType || null,
        }
      );
      setReplyText('');
      setReplyIsInternal(false);
      setReplyToMessage(null);
      setReplyFile(null);
      setTriageStatus(res.nextStatus);
      setSelectedTicket((prev) => (prev ? { ...prev, status: res.nextStatus } : prev));
      await loadTicketMessages(selectedTicket.id, true);
      await loadTickets();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mengirim balasan tiket.', 'error');
    } finally {
      setSendingReply(false);
    }
  };

  const handleRequestCloseTicket = async () => {
    if (!selectedTicket) return;
    const isStaffInitiated = canManageAll && selectedTicket.userId !== user?.id;
    const effectiveNote = isStaffInitiated
      ? triageResolution.trim()
      : triageResolution.trim() || 'Pelapor mengonfirmasi kendala telah teratasi dan mengajukan penutupan tiket.';
    if (isStaffInitiated && effectiveNote.length < 5) {
      notify('Isi catatan penyelesaian minimal 5 karakter sebelum mengajukan penutupan tiket.', 'warning');
      return;
    }
    setGovernanceBusy(true);
    try {
      const res = await apiPost<{ status: SupportTicketStatus; closeRequestedAt: string; closeRequestedBy: string }>(
        `/api/support-tickets/${selectedTicket.id}/request-close`,
        { resolutionNote: effectiveNote }
      );
      notify(
        isStaffInitiated
          ? 'Permintaan konfirmasi penutupan tiket dikirim ke pelapor.'
          : 'Permintaan penutupan tiket dikirim ke pengelola untuk dikonfirmasi.',
        'success'
      );
      setSelectedTicket((prev) =>
        prev
          ? {
              ...prev,
              status: res.status || (isStaffInitiated ? 'menunggu_informasi_pengguna' : 'menunggu_tindak_lanjut'),
              resolutionNote: effectiveNote,
              closeRequestedAt: res.closeRequestedAt,
              closeRequestedBy: res.closeRequestedBy,
            }
          : prev
      );
      await loadTicketMessages(selectedTicket.id, true);
      await loadTickets();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mengajukan penutupan tiket.', 'error');
    } finally {
      setGovernanceBusy(false);
    }
  };

  const handleRejectCloseTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTicket) return;
    const cleanReason = rejectCloseReason.trim();
    if (cleanReason.length < 5) {
      notify('Alasan penolakan penutupan tiket minimal 5 karakter wajib diisi.', 'warning');
      return;
    }
    setGovernanceBusy(true);
    try {
      await apiPost(`/api/support-tickets/${selectedTicket.id}/reject-close`, {
        reason: cleanReason,
      });
      notify(`Penutupan tiket ${selectedTicket.ticketNumber} ditolak dan dikembalikan untuk ditangani.`, 'info');
      setShowRejectCloseForm(false);
      setRejectCloseReason('');
      setTriageStatus('ditangani');
      setSelectedTicket((prev) =>
        prev
          ? {
              ...prev,
              status: 'ditangani',
              closeRequestedAt: null,
              closeRequestedBy: null,
            }
          : prev
      );
      await loadTicketMessages(selectedTicket.id, true);
      await loadTickets();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menolak penutupan tiket.', 'error');
    } finally {
      setGovernanceBusy(false);
    }
  };

  const handleApproveCloseTicket = async () => {
    if (!selectedTicket) return;
    setGovernanceBusy(true);
    try {
      const res = await apiPost<{ closeApprovedAt: string }>(
        `/api/support-tickets/${selectedTicket.id}/approve-close`,
        { resolutionNote: triageResolution.trim() || selectedTicket.resolutionNote }
      );
      notify(`Tiket ${selectedTicket.ticketNumber} resmi ditutup.`, 'success');
      setShowRejectCloseForm(false);
      setSelectedTicket((prev) =>
        prev ? { ...prev, status: 'ditutup', closeApprovedAt: res.closeApprovedAt } : prev
      );
      await loadTicketMessages(selectedTicket.id, true);
      await loadTickets();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menyetujui penutupan tiket.', 'error');
    } finally {
      setGovernanceBusy(false);
    }
  };

  const handleReopenTicket = async () => {
    if (!selectedTicket) return;
    setGovernanceBusy(true);
    try {
      const res = await apiPost<{ reopenedAt: string }>(
        `/api/support-tickets/${selectedTicket.id}/reopen`,
        { reason: replyText.trim() || 'Pelapor/Pengelola membuka kembali tiket untuk tindak lanjut lanjutan.' }
      );
      notify(`Tiket ${selectedTicket.ticketNumber} dibuka kembali.`, 'info');
      setSelectedTicket((prev) =>
        prev
          ? {
              ...prev,
              status: 'ditangani',
              closeRequestedAt: null,
              closeRequestedBy: null,
              closeApprovedAt: null,
              reopenedAt: res.reopenedAt,
            }
          : prev
      );
      await loadTicketMessages(selectedTicket.id, true);
      await loadTickets();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal membuka kembali tiket.', 'error');
    } finally {
      setGovernanceBusy(false);
    }
  };

  const handleSaveTriage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTicket) return;
    if (['selesai', 'ditutup', 'ditolak'].includes(triageStatus) && triageResolution.trim().length < 5) {
      notify('Catatan penyelesaian (min. 5 karakter) wajib diisi sebelum menutup/menyelesaikan tiket.', 'warning');
      return;
    }
    setUpdatingTriage(true);
    try {
      await apiPatch(`/api/support-tickets/${selectedTicket.id}`, {
        status: triageStatus,
        priority: triagePriority,
        assignedToId: triagePicId || null,
        adminNote: triageAdminNote,
        resolutionNote: triageResolution,
      });
      const assignedHandler = handlers.find((h) => h.id === triagePicId);
      setSelectedTicket((prev) =>
        prev
          ? {
              ...prev,
              status: triageStatus,
              priority: triagePriority,
              assignedToId: triagePicId || null,
              assignedToName: assignedHandler?.full_name || null,
              adminNote: triageAdminNote,
              resolutionNote: triageResolution,
            }
          : prev
      );
      notify(`Tiket ${selectedTicket.ticketNumber} diperbarui.`, 'success');
      await loadTickets();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memperbarui tiket.', 'error');
    } finally {
      setUpdatingTriage(false);
    }
  };

  const handlePromoteFaq = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTicket) return;
    if (!faqQuestion.trim() || !faqAnswer.trim()) {
      notify('Pertanyaan dan jawaban bebas PII wajib diisi.', 'warning');
      return;
    }
    setPromotingFaq(true);
    try {
      const res = await apiPost<{ ok: boolean; id: string; status: string }>(
        `/api/v47/tickets/${selectedTicket.id}/promote-faq`,
        {
          question: faqQuestion.trim(),
          answer: faqAnswer.trim(),
          category: faqCategory.trim() || 'Umum',
          approveNow: user?.role === 'super_admin' && faqApproveNow,
        }
      );
      notify(
        res.status === 'disetujui'
          ? 'Tiket berhasil dipromosikan dan langsung terbit ke FAQ Publik.'
          : 'Kandidat FAQ bebas PII berhasil disimpan dan menunggu persetujuan Super Admin.',
        'success'
      );
      setFaqOpen(false);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mempromosikan tiket ke FAQ.', 'error');
    } finally {
      setPromotingFaq(false);
    }
  };

  const handleSaveRouting = async () => {
    setSavingRouting(true);
    try {
      await apiPut('/api/support-tickets/routing', { rules: routingRules });
      notify('Aturan routing kategori -> PIC berhasil disimpan.', 'success');
      await loadTickets();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menyimpan aturan routing.', 'error');
    } finally {
      setSavingRouting(false);
    }
  };

  if (loadingSelectedTicket && !selectedTicket) {
    return (
      <PageContainer>
        <GlassCard className="p-6">
          <Skeleton rows={6} />
        </GlassCard>
      </PageContainer>
    );
  }

  if (selectedTicket) {
    return (
      <PageContainer>
        <div className="space-y-4">
          {/* Chat Room Top Bar */}
          <GlassCard className="p-4 sm:p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex items-start gap-3 min-w-0">
                <button
                  type="button"
                  onClick={leaveChatRoom}
                  className="inline-flex items-center gap-1.5 min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 hover:border-[#0284C7] text-xs font-semibold text-slate-700 dark:text-slate-200 shrink-0"
                >
                  <ArrowLeft className="w-4 h-4" />
                  <span>Kembali</span>
                </button>
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-[11px] font-bold px-2 py-0.5 rounded-lg bg-sky-50 dark:bg-sky-950/50 text-[#0284C7] border border-sky-200 dark:border-sky-800">
                      {selectedTicket.ticketNumber}
                    </span>
                    <StatusIndicator
                      status={selectedTicket.status}
                      customLabel={STATUS_LABELS[selectedTicket.status] || selectedTicket.status}
                    />
                    <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                      Dampak {PRIORITY_LABELS[selectedTicket.priority] || selectedTicket.priority}
                    </span>
                  </div>
                  <h1 className="font-display text-base sm:text-lg font-bold text-slate-900 dark:text-white leading-snug">
                    {selectedTicket.title}
                  </h1>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500 dark:text-slate-400">
                    <span>Pelapor: <strong className="text-slate-700 dark:text-slate-200">{selectedTicket.userName}</strong></span>
                    <span>PIC: <strong className="text-slate-700 dark:text-slate-200">{selectedTicket.assignedToName || 'Antrean Sekretariat'}</strong></span>
                    {activeTypers.length > 0 ? (
                      <span className="text-[#0284C7] dark:text-sky-400 font-semibold italic">
                        {activeTypers.map((t) => t.userName).join(', ')} sedang mengetik...
                      </span>
                    ) : responseEta ? (
                      <span className="inline-flex items-center gap-1">
                        <Clock className="w-3 h-3 text-[#0284C7]" /> {responseEta.label}
                      </span>
                    ) : null}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setTicketDetailOpen((v) => !v)}
                  className="inline-flex items-center gap-1.5 min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 hover:border-[#0284C7] text-xs font-semibold text-slate-700 dark:text-slate-200"
                >
                  <FileText className="w-4 h-4 text-[#0284C7]" />
                  <span>{ticketDetailOpen ? 'Sembunyikan Detail' : 'Detail Laporan'}</span>
                </button>
                {selectedTicket.status !== 'ditutup' &&
                  !selectedTicket.closeRequestedAt &&
                  (selectedTicket.userId === user?.id || canManageAll) && (
                    <button
                      type="button"
                      disabled={governanceBusy}
                      onClick={handleRequestCloseTicket}
                      className="inline-flex items-center gap-1.5 min-h-[44px] px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold disabled:opacity-50"
                    >
                      Ajukan Penutupan Tiket
                    </button>
                  )}
              </div>
            </div>

            {ticketDetailOpen && (
              <div className="mt-4 pt-4 border-t border-slate-200/80 dark:border-slate-800 space-y-2.5 text-xs">
                <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                  <span className="font-semibold text-slate-700 dark:text-slate-200">
                    {CATEGORY_LABELS[selectedTicket.category] || selectedTicket.category}
                  </span>
                  <span>· Rute: <span className="font-mono">{selectedTicket.pagePath}</span></span>
                  {selectedTicket.errorRefCode && <span>· Kode Error: <span className="font-mono">{selectedTicket.errorRefCode}</span></span>}
                  <span>· Dibuat: <span className="font-mono">{formatTanggalIndonesia(selectedTicket.createdAt, true)}</span></span>
                </div>
                <p className="text-slate-700 dark:text-slate-200 whitespace-pre-wrap leading-relaxed bg-slate-50 dark:bg-slate-900/60 p-3 rounded-xl border border-slate-200/70 dark:border-slate-800">
                  {selectedTicket.description}
                </p>
                {(selectedTicket.screenshotFileId || selectedTicket.videoFileId) && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                    {selectedTicket.screenshotFileId && (
                      <div>
                        <p className="text-[11px] font-semibold text-slate-500 mb-1">Lampiran Awal ({selectedTicket.screenshotFileName})</p>
                        {selectedTicket.screenshotFileName?.toLowerCase().endsWith('.pdf') ? (
                          <a
                            href={apiUrl(`/api/files/${selectedTicket.screenshotFileId}`)}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-[#0284C7] font-semibold hover:underline"
                          >
                            <Paperclip className="w-3.5 h-3.5" /> Buka PDF Lampiran
                          </a>
                        ) : (
                          <img
                            src={apiUrl(`/api/files/${selectedTicket.screenshotFileId}`)}
                            alt={selectedTicket.screenshotFileName || 'Tangkapan layar kendala'}
                            className="max-h-56 rounded-xl border border-slate-200 dark:border-slate-700 object-contain"
                          />
                        )}
                      </div>
                    )}
                    {selectedTicket.videoFileId && (
                      <div>
                        <p className="text-[11px] font-semibold text-slate-500 mb-1">Video Rekaman ({selectedTicket.videoFileName})</p>
                        <video
                          controls
                          preload="metadata"
                          src={apiUrl(`/api/files/${selectedTicket.videoFileId}`)}
                          className="w-full max-h-56 rounded-xl border border-slate-200 dark:border-slate-700 bg-black"
                        />
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </GlassCard>

          {/* Closure Request / Reopen Governance Banner */}
          {(selectedTicket.closeRequestedAt || ['selesai', 'ditutup', 'ditolak'].includes(selectedTicket.status)) && (
            <div className="rounded-2xl border border-amber-200 dark:border-amber-800 bg-amber-50/90 dark:bg-amber-950/40 p-4 space-y-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="space-y-0.5">
                  <p className="font-bold text-amber-900 dark:text-amber-200">
                    {selectedTicket.status === 'ditutup'
                      ? 'Tiket Resmi Ditutup'
                      : selectedTicket.closeRequestedAt
                      ? `Konfirmasi Penutupan Diajukan oleh ${selectedTicket.closeRequestedBy || 'Pengelola'}`
                      : 'Tiket Berstatus Selesai'}
                  </p>
                  {selectedTicket.resolutionNote && (
                    <p className="text-[11px] text-amber-800 dark:text-amber-300">
                      Solusi: {selectedTicket.resolutionNote}
                    </p>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {selectedTicket.closeRequestedAt &&
                    selectedTicket.status !== 'ditutup' &&
                    (selectedTicket.userId === user?.id ||
                      ['super_admin', 'wakil_super_admin'].includes(user?.role || '') ||
                      (canManageAll && selectedTicket.status === 'menunggu_tindak_lanjut')) && (
                      <>
                        <button
                          type="button"
                          disabled={governanceBusy}
                          onClick={handleApproveCloseTicket}
                          className="min-h-[40px] px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold disabled:opacity-50"
                        >
                          Konfirmasi &amp; Tutup Tiket
                        </button>
                        <button
                          type="button"
                          disabled={governanceBusy}
                          onClick={() => setShowRejectCloseForm((v) => !v)}
                          className="min-h-[40px] px-3.5 py-2 rounded-xl border border-rose-300 dark:border-rose-700 bg-white dark:bg-slate-900 text-rose-700 dark:text-rose-300 font-semibold disabled:opacity-50"
                        >
                          Tolak Penutupan
                        </button>
                      </>
                    )}
                  {(selectedTicket.closeRequestedAt || ['selesai', 'ditutup', 'ditolak'].includes(selectedTicket.status)) && (
                    <button
                      type="button"
                      disabled={governanceBusy}
                      onClick={handleReopenTicket}
                      className="min-h-[40px] px-3.5 py-2 rounded-xl border border-amber-400 dark:border-amber-700 bg-white dark:bg-slate-900 text-amber-900 dark:text-amber-200 font-semibold disabled:opacity-50"
                    >
                      Buka Kembali Tiket
                    </button>
                  )}
                </div>
              </div>

              {showRejectCloseForm && selectedTicket.closeRequestedAt && selectedTicket.status !== 'ditutup' && (
                <form onSubmit={handleRejectCloseTicket} className="pt-2 border-t border-amber-200/80 dark:border-amber-800/80 flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    required
                    minLength={5}
                    value={rejectCloseReason}
                    onChange={(e) => setRejectCloseReason(e.target.value)}
                    placeholder="Tuliskan alasan penolakan penutupan (min. 5 karakter)..."
                    className="flex-1 rounded-xl border border-rose-300 dark:border-rose-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                  />
                  <div className="flex items-center gap-1.5">
                    <button
                      type="submit"
                      disabled={governanceBusy}
                      className="min-h-[40px] px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-semibold disabled:opacity-50"
                    >
                      Kirim Penolakan
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShowRejectCloseForm(false);
                        setRejectCloseReason('');
                      }}
                      className="min-h-[40px] px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 font-semibold"
                    >
                      Batal
                    </button>
                  </div>
                </form>
              )}
            </div>
          )}

          {/* Dedicated WhatsApp-Style Chat Room Canvas */}
          <GlassCard className="p-0 overflow-hidden flex flex-col">
            <div className="min-h-[360px] max-h-[60dvh] overflow-y-auto p-4 sm:p-5 space-y-3 bg-slate-50/90 dark:bg-slate-950/70">
              {loadingMessages ? (
                <div className="py-8">
                  <Skeleton rows={4} />
                </div>
              ) : messages.length === 0 ? (
                <p className="text-xs text-slate-500 text-center py-8">
                  Belum ada balasan lanjutan. Kirim pesan di bawah untuk memulai percakapan dengan pengelola.
                </p>
              ) : (
                messages.map((m, idx) => {
                  const msgDay = String(m.createdAt || '').slice(0, 10);
                  const prevDay = idx > 0 ? String(messages[idx - 1]?.createdAt || '').slice(0, 10) : '';
                  const showDateDivider = idx === 0 || (msgDay && msgDay !== prevDay);
                  const isSystem = m.senderUserId === 'system-helpdesk';
                  const isOwn = !isSystem && m.senderUserId === user?.id;
                  const isImg = Boolean(m.attachmentMimeType?.startsWith('image/'));
                  const isVid = Boolean(m.attachmentMimeType?.startsWith('video/'));

                  return (
                    <React.Fragment key={m.id}>
                      {showDateDivider && m.createdAt && (
                        <div className="flex items-center justify-center py-1">
                          <span className="px-3 py-1 rounded-full bg-slate-200/80 dark:bg-slate-800 text-[11px] font-medium text-slate-600 dark:text-slate-300">
                            {formatTanggalIndonesia(m.createdAt)}
                          </span>
                        </div>
                      )}

                      {isSystem ? (
                        <div className="mx-auto max-w-2xl rounded-2xl bg-sky-50/95 dark:bg-sky-950/50 border border-sky-200 dark:border-sky-800/80 px-4 py-3 text-xs text-slate-700 dark:text-slate-200 shadow-xs">
                          <div className="flex items-center justify-between gap-2 text-[11px] mb-1">
                            <span className="font-bold text-[#0284C7] dark:text-sky-300">{m.senderName}</span>
                            <span className="font-mono text-slate-400 tabular-nums">{formatTanggalIndonesia(m.createdAt, true)}</span>
                          </div>
                          <p className="leading-relaxed whitespace-pre-wrap">{m.message}</p>
                        </div>
                      ) : (
                        <div className={`flex ${isOwn ? 'justify-end' : 'justify-start'}`}>
                          <div
                            className={`group max-w-[88%] sm:max-w-[74%] rounded-2xl px-3.5 py-2.5 text-xs shadow-xs ${
                              m.isInternal
                                ? 'bg-amber-50 dark:bg-amber-950/50 border border-amber-300 dark:border-amber-700 text-amber-950 dark:text-amber-100'
                                : isOwn
                                ? 'bg-[#0284C7] text-white rounded-br-md'
                                : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-800 dark:text-slate-100 rounded-bl-md'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-3 text-[11px] mb-1">
                              <span className={`font-bold inline-flex items-center gap-1.5 ${isOwn && !m.isInternal ? 'text-white' : 'text-slate-900 dark:text-white'}`}>
                                {m.senderName}
                                <span className={`font-normal ${isOwn && !m.isInternal ? 'text-sky-100' : 'text-slate-500'}`}>
                                  ({m.senderRole})
                                </span>
                                {m.isInternal && (
                                  <span className="px-1.5 py-0.5 rounded bg-amber-200 dark:bg-amber-900 text-amber-950 dark:text-amber-200 text-[10px] font-semibold">
                                    Internal Staf
                                  </span>
                                )}
                              </span>
                              <button
                                type="button"
                                aria-label={`Balas kutip pesan dari ${m.senderName}`}
                                onClick={() => setReplyToMessage(m)}
                                className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold transition-colors ${
                                  isOwn && !m.isInternal
                                    ? 'text-sky-100 hover:bg-white/15'
                                    : 'text-slate-500 hover:text-[#0284C7] hover:bg-slate-100 dark:hover:bg-slate-800'
                                }`}
                              >
                                <Reply className="w-3 h-3" /> Balas
                              </button>
                            </div>

                            {m.replyToMessageId && (
                              <div
                                className={`mb-2 rounded-lg border px-2.5 py-1.5 text-[11px] ${
                                  isOwn && !m.isInternal
                                    ? 'bg-sky-700/60 border-sky-300/60 text-sky-50'
                                    : 'bg-slate-100 dark:bg-slate-800 border-sky-300/80 dark:border-sky-700 text-slate-600 dark:text-slate-300'
                                }`}
                              >
                                <p className="font-bold truncate">{m.replyToSenderName || 'Pesan sebelumnya'}</p>
                                <p className="truncate opacity-90">{m.replyToSnippet || 'Lampiran pesan'}</p>
                              </div>
                            )}

                            {m.message && <p className="whitespace-pre-wrap leading-relaxed">{m.message}</p>}

                            {m.attachmentFileId && (
                              <div className="mt-2">
                                {isVid ? (
                                  <video
                                    controls
                                    preload="metadata"
                                    src={apiUrl(`/api/files/${m.attachmentFileId}`)}
                                    className="w-full max-h-52 rounded-xl bg-black"
                                  />
                                ) : isImg ? (
                                  <a href={apiUrl(`/api/files/${m.attachmentFileId}`)} target="_blank" rel="noreferrer" className="block">
                                    <img
                                      src={apiUrl(`/api/files/${m.attachmentFileId}`)}
                                      alt={m.attachmentFileName || 'Lampiran gambar'}
                                      className="max-h-56 rounded-xl border border-slate-200/40 object-contain bg-white/10"
                                    />
                                  </a>
                                ) : (
                                  <a
                                    href={apiUrl(`/api/files/${m.attachmentFileId}`)}
                                    target="_blank"
                                    rel="noreferrer"
                                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl font-semibold ${
                                      isOwn && !m.isInternal
                                        ? 'bg-white/15 text-white hover:bg-white/25'
                                        : 'bg-slate-100 dark:bg-slate-800 text-[#0284C7] hover:underline'
                                    }`}
                                  >
                                    <Paperclip className="w-3.5 h-3.5" /> {m.attachmentFileName || 'Unduh Lampiran'}
                                  </a>
                                )}
                              </div>
                            )}

                            <div className={`mt-1 text-right font-mono text-[10px] tabular-nums ${isOwn && !m.isInternal ? 'text-sky-100' : 'text-slate-400'}`}>
                              {formatTanggalIndonesia(m.createdAt, true)}
                            </div>
                          </div>
                        </div>
                      )}
                    </React.Fragment>
                  );
                })
              )}
              <div ref={messagesEndRef} />
            </div>

            {/* Composer Area */}
            <form onSubmit={handleSendReply} className="p-3.5 sm:p-4 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-2.5 text-xs">
              {replyToMessage && (
                <div className="flex items-center justify-between gap-2 rounded-xl bg-sky-50 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-800 px-3 py-2">
                  <div className="min-w-0">
                    <p className="font-bold text-[#0284C7] dark:text-sky-300 truncate">
                      Membalas {replyToMessage.senderName}
                    </p>
                    <p className="text-[11px] text-slate-600 dark:text-slate-300 truncate">
                      {replyToMessage.message || replyToMessage.attachmentFileName || 'Lampiran'}
                    </p>
                  </div>
                  <button
                    type="button"
                    aria-label="Batal balas kutipan"
                    onClick={() => setReplyToMessage(null)}
                    className="p-1.5 rounded-lg hover:bg-slate-200/70 dark:hover:bg-slate-800 text-slate-500"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              )}

              {replyFile && (
                <div className="inline-flex items-center gap-2 rounded-xl bg-slate-100 dark:bg-slate-800 px-3 py-1.5 font-medium">
                  <Paperclip className="w-3.5 h-3.5 text-[#0284C7]" />
                  <span className="truncate max-w-[240px]">{replyFile.fileName}</span>
                  <button
                    type="button"
                    aria-label="Hapus lampiran"
                    onClick={() => setReplyFile(null)}
                    className="text-slate-500 hover:text-rose-600"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              <textarea
                rows={2}
                value={replyText}
                onChange={(e) => {
                  const val = e.target.value;
                  setReplyText(val);
                  if (selectedTicket) {
                    emitTypingPing(selectedTicket.id, val.trim().length > 0);
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    if (!sendingReply && !uploadingReplyFile && (replyText.trim() || replyFile)) {
                      handleSendReply(e as unknown as React.FormEvent);
                    }
                  }
                }}
                placeholder={replyIsInternal ? 'Tulis catatan internal tim dukungan (tidak terlihat pelapor)...' : 'Ketik balasan (Enter kirim, Shift+Enter baris baru)...'}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-xs sm:text-sm"
              />

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-3">
                  <label className="inline-flex items-center gap-1.5 min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 cursor-pointer hover:border-[#0284C7] font-semibold">
                    <Paperclip className="w-4 h-4 text-[#0284C7]" />
                    <span>{uploadingReplyFile ? 'Mengunggah...' : 'Lampirkan (Gambar/PDF/DOCX/XLSX/Video)'}</span>
                    <input
                      type="file"
                      accept="image/*,application/pdf,.docx,.xlsx,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,video/mp4,video/webm"
                      className="sr-only"
                      onChange={async (e) => {
                        const f = e.target.files?.[0];
                        if (!f) return;
                        setUploadingReplyFile(true);
                        try {
                          const up = await apiUploadFile(f, 'support_ticket');
                          setReplyFile({ fileId: up.fileId, fileName: up.fileName, mimeType: up.mimeType });
                        } catch (err) {
                          notify(err instanceof Error ? err.message : 'Gagal mengunggah lampiran.', 'error');
                        } finally {
                          setUploadingReplyFile(false);
                        }
                      }}
                    />
                  </label>
                  {canManageAll && (
                    <label className="inline-flex items-center gap-2 text-[11px] font-semibold text-amber-800 dark:text-amber-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={replyIsInternal}
                        onChange={(e) => setReplyIsInternal(e.target.checked)}
                        className="rounded border-amber-400 text-amber-600"
                      />
                      <span>Catatan Internal Staf</span>
                    </label>
                  )}
                </div>
                <button
                  type="submit"
                  disabled={sendingReply || uploadingReplyFile}
                  className="inline-flex items-center gap-2 min-h-[42px] px-4 py-2 rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white font-semibold disabled:opacity-50"
                >
                  <Send className="w-4 h-4" />
                  <span>{sendingReply ? 'Mengirim...' : replyIsInternal ? 'Simpan Catatan Internal' : 'Kirim Balasan'}</span>
                </button>
              </div>
            </form>
          </GlassCard>

          {/* Collapsible Staff Triage Card */}
          {canManageAll && (
            <GlassCard className="p-4 sm:p-5 text-xs space-y-3">
              <button
                type="button"
                onClick={() => setTriageOpen((v) => !v)}
                className="w-full flex items-center justify-between gap-2 text-left font-bold text-slate-900 dark:text-white"
              >
                <span className="inline-flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-[#0284C7]" />
                  Panel Triage &amp; Keputusan Pengelola
                </span>
                {triageOpen ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
              </button>
              {triageOpen && (
                <form onSubmit={handleSaveTriage} className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label htmlFor="triage-status" className="block font-semibold mb-1">Status Penanganan</label>
                      <select
                        id="triage-status"
                        value={triageStatus}
                        onChange={(e) => setTriageStatus(e.target.value as SupportTicketStatus)}
                        className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                      >
                        {CANONICAL_STATUSES.map((st) => (
                          <option key={st} value={st}>
                            {STATUS_LABELS[st]}
                          </option>
                        ))}
                        <option value="ditolak">Ditolak</option>
                      </select>
                    </div>
                    <div>
                      <label htmlFor="triage-prio" className="block font-semibold mb-1">Prioritas</label>
                      <select
                        id="triage-prio"
                        value={triagePriority}
                        onChange={(e) => setTriagePriority(e.target.value as SupportTicketPriority)}
                        className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                      >
                        <option value="rendah">Rendah</option>
                        <option value="sedang">Sedang</option>
                        <option value="tinggi">Tinggi</option>
                        <option value="kritis">Kritis</option>
                      </select>
                    </div>
                    <div>
                      <label htmlFor="triage-pic" className="block font-semibold mb-1">Penanggung Jawab (PIC)</label>
                      <select
                        id="triage-pic"
                        value={triagePicId}
                        onChange={(e) => setTriagePicId(e.target.value)}
                        className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                      >
                        <option value="">— Belum Ditugaskan —</option>
                        {handlers.map((h) => (
                          <option key={h.id} value={h.id}>
                            {h.full_name} ({h.role})
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="triage-admin" className="block font-semibold mb-1">Catatan Internal Pengelola</label>
                      <textarea
                        id="triage-admin"
                        rows={2}
                        value={triageAdminNote}
                        onChange={(e) => setTriageAdminNote(e.target.value)}
                        className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                      />
                    </div>
                    <div>
                      <label htmlFor="triage-res" className="block font-semibold mb-1">
                        Catatan Penyelesaian (Min. 5 karakter untuk Selesai/Ditutup)
                      </label>
                      <textarea
                        id="triage-res"
                        rows={2}
                        value={triageResolution}
                        onChange={(e) => setTriageResolution(e.target.value)}
                        placeholder="Jelaskan tindakan pemulihan atau solusi bagi pelapor..."
                        className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                      />
                    </div>
                  </div>
                  <div className="flex justify-end">
                    <button
                      type="submit"
                      disabled={updatingTriage}
                      className="min-h-[40px] px-4 py-2 rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white font-semibold disabled:opacity-50"
                    >
                      {updatingTriage ? 'Menyimpan...' : 'Simpan Pembaruan Triage'}
                    </button>
                  </div>
                </form>
              )}
            </GlassCard>
          )}

          {/* Promote Resolved Ticket to Public FAQ (PII-scrubbed) */}
          {['super_admin', 'wakil_super_admin', 'sekretariat_nasional'].includes(user?.role || '') &&
            ['selesai', 'ditutup'].includes(selectedTicket.status) && (
              <GlassCard className="p-4 sm:p-5 text-xs space-y-3">
                <button
                  type="button"
                  onClick={() => setFaqOpen((v) => !v)}
                  className="w-full flex items-center justify-between gap-2 text-left font-bold text-slate-900 dark:text-white"
                >
                  <span className="inline-flex items-center gap-2">
                    <LifeBuoy className="w-4 h-4 text-[#0284C7]" />
                    Promosikan Tiket ke FAQ Publik (Bebas PII)
                  </span>
                  {faqOpen ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                </button>
                {faqOpen && (
                  <form onSubmit={handlePromoteFaq} className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-3">
                    <div className="rounded-xl bg-sky-50/80 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-800/70 p-3 text-[11px] text-sky-900 dark:text-sky-200">
                      Seluruh email, nomor telepon, NIK/NIP, atau identitas pribadi disaring otomatis di server sebelum masuk ke halaman Bantuan Publik.
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div className="sm:col-span-2">
                        <label htmlFor="faq-q" className="block font-semibold mb-1">Pertanyaan Umum (Publik)</label>
                        <input
                          id="faq-q"
                          required
                          value={faqQuestion}
                          onChange={(e) => setFaqQuestion(e.target.value)}
                          className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                        />
                      </div>
                      <div>
                        <label htmlFor="faq-cat" className="block font-semibold mb-1">Kategori FAQ</label>
                        <input
                          id="faq-cat"
                          value={faqCategory}
                          onChange={(e) => setFaqCategory(e.target.value)}
                          className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                        />
                      </div>
                    </div>
                    <div>
                      <label htmlFor="faq-a" className="block font-semibold mb-1">Jawaban Solusi (Bebas Identitas Pelapor)</label>
                      <textarea
                        id="faq-a"
                        rows={3}
                        required
                        value={faqAnswer}
                        onChange={(e) => setFaqAnswer(e.target.value)}
                        className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                      />
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      {user?.role === 'super_admin' ? (
                        <label className="inline-flex items-center gap-2 font-semibold text-emerald-700 dark:text-emerald-300 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={faqApproveNow}
                            onChange={(e) => setFaqApproveNow(e.target.checked)}
                            className="rounded border-emerald-400 text-emerald-600"
                          />
                          <span>Setujui &amp; Terbitkan Langsung ke Bantuan Publik</span>
                        </label>
                      ) : (
                        <span className="text-[11px] text-slate-500">Status awal: Menunggu Persetujuan Super Admin</span>
                      )}
                      <button
                        type="submit"
                        disabled={promotingFaq}
                        className="min-h-[40px] px-4 py-2 rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white font-semibold disabled:opacity-50"
                      >
                        {promotingFaq ? 'Menyimpan...' : 'Kirim ke Antrean FAQ'}
                      </button>
                    </div>
                  </form>
                )}
              </GlassCard>
            )}
        </div>
      </PageContainer>
    );
  }

  return (
    <PageContainer>
      <PageHeader
        title="Pusat Kendala & Pemulihan Operasional"
        description="Laporkan gangguan aplikasi, kendala akses, atau perbedaan data secara terstruktur tanpa memaparkan informasi teknis sensitif."
        actions={
          responseEta ? (
            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200">
              {responseEta.label}
            </span>
          ) : undefined
        }
      />

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Form Kirim Laporan Kendala */}
        <GlassCard className="lg:col-span-5 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <LifeBuoy className="w-4 h-4 text-[#0284C7]" aria-hidden="true" />
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">Kirim Laporan Kendala</h2>
            </div>
            <AutosaveBadge
              status={ticketWorkDraft.status}
              lastSavedAt={ticketWorkDraft.lastSavedAt}
            />
          </div>

          <DraftRecoveryAndConflictBanner
            serverDraft={ticketWorkDraft.serverDraft}
            conflictInfo={ticketWorkDraft.conflictInfo}
            onRecover={ticketWorkDraft.recoverServerDraft}
            onDismiss={ticketWorkDraft.dismissServerDraft}
            onReloadLatest={() => void ticketWorkDraft.reloadLatestAfterConflict()}
            onForceOverwrite={() => void ticketWorkDraft.forceSaveDraft()}
          />

          <PdfExtractHelper
            existingValues={{
              title,
              summary: description,
            }}
            onApplyFields={(fields) => {
              if (fields.title) setTitle(fields.title);
              if (fields.summary) setDescription(fields.summary);
              notify('Uraian dari PDF diterapkan ke laporan kendala.', 'success');
            }}
          />

          <form onSubmit={handleSubmit} className="space-y-3.5 text-xs">
            <div>
              <label htmlFor="tiket-title" className="block font-semibold text-slate-700 dark:text-slate-200 mb-1">
                Ringkasan Masalah
              </label>
              <input
                id="tiket-title"
                type="text"
                required
                minLength={4}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Contoh: Tombol simpan LKL tidak merespons setelah unggah foto"
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs sm:text-sm"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="tiket-cat" className="block font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Kategori Kendala
                </label>
                <select
                  id="tiket-cat"
                  value={category}
                  onChange={(e) => setCategory(e.target.value as SupportTicketCategory)}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                >
                  {(Object.keys(CATEGORY_LABELS) as SupportTicketCategory[]).map((k) => (
                    <option key={k} value={k}>
                      {CATEGORY_LABELS[k]}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="tiket-prio" className="block font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Tingkat Dampak
                </label>
                <select
                  id="tiket-prio"
                  value={priority}
                  onChange={(e) => setPriority(e.target.value as SupportTicketPriority)}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                >
                  {(Object.keys(PRIORITY_LABELS) as SupportTicketPriority[]).map((k) => (
                    <option key={k} value={k}>
                      {PRIORITY_LABELS[k]}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="tiket-path" className="block font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Halaman Kejadian
                </label>
                <input
                  id="tiket-path"
                  type="text"
                  value={pagePath}
                  onChange={(e) => setPagePath(e.target.value)}
                  placeholder="/proposal/baru"
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono"
                />
              </div>
              <div>
                <label htmlFor="tiket-ref" className="block font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Kode Error (Opsional)
                </label>
                <input
                  id="tiket-ref"
                  type="text"
                  value={errorRefCode}
                  onChange={(e) => setErrorRefCode(e.target.value)}
                  placeholder="ERR-..."
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono"
                />
              </div>
            </div>

            <div>
              <label htmlFor="tiket-desc" className="block font-semibold text-slate-700 dark:text-slate-200 mb-1">
                Uraian Langkah &amp; Kejadian
              </label>
              <textarea
                id="tiket-desc"
                rows={4}
                required
                minLength={10}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Jelaskan apa yang Anda klik dan pesan apa yang muncul. Jangan sertakan kata sandi."
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs sm:text-sm"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="tiket-file" className="block font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Tangkapan Layar (Opsional)
                </label>
                <label
                  htmlFor="tiket-file"
                  className="inline-flex w-full items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 hover:border-[#0284C7] cursor-pointer font-medium truncate"
                >
                  <Paperclip className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{uploading ? 'Mengunggah...' : screenshotFileName || 'Pilih Gambar / PDF'}</span>
                </label>
                <input
                  id="tiket-file"
                  type="file"
                  accept="image/*,application/pdf"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) handleUploadScreenshot(f);
                  }}
                  className="sr-only"
                />
              </div>

              <div>
                <label htmlFor="tiket-video" className="block font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Video Rekaman (Maks. 15 MB)
                </label>
                <label
                  htmlFor="tiket-video"
                  className="inline-flex w-full items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 hover:border-[#0284C7] cursor-pointer font-medium truncate"
                >
                  <Film className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{uploadingVideo ? 'Mengunggah...' : videoFileName || 'Pilih MP4 / WebM'}</span>
                </label>
                <input
                  id="tiket-video"
                  type="file"
                  accept="video/mp4,video/webm"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) handleUploadVideo(f);
                  }}
                  className="sr-only"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={submitting || uploading || uploadingVideo}
              className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white text-xs sm:text-sm font-semibold disabled:opacity-50"
            >
              <Send className="w-4 h-4" />
              <span>{submitting ? 'Mengirim Tiket...' : 'Kirim Laporan Kendala'}</span>
            </button>
          </form>
        </GlassCard>

        {/* Daftar Tiket & Panel Triage */}
        <div className="lg:col-span-7 space-y-4">
          <GlassCard className="p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                  {canManageAll ? 'Antrean Tiket Kendala Pengguna' : 'Riwayat Laporan Kendala Saya'}
                </h2>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Setiap tiket memiliki percakapan dua arah dan pembaruan status penanganan resmi.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {canManageAll && (
                  <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-800 text-[11px]">
                    <button
                      type="button"
                      onClick={() => setScopeFilter('all')}
                      className={`px-2.5 py-1 rounded-lg font-semibold ${
                        scopeFilter === 'all' ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs' : 'text-slate-500'
                      }`}
                    >
                      Semua Tiket
                    </button>
                    <button
                      type="button"
                      onClick={() => setScopeFilter('mine')}
                      className={`px-2.5 py-1 rounded-lg font-semibold ${
                        scopeFilter === 'mine' ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs' : 'text-slate-500'
                      }`}
                    >
                      Tiket Saya
                    </button>
                  </div>
                )}
                <select
                  aria-label="Filter status tiket"
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                  className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs"
                >
                  <option value="semua">Semua Status</option>
                  {CANONICAL_STATUSES.map((st) => (
                    <option key={st} value={st}>
                      {STATUS_LABELS[st]}
                    </option>
                  ))}
                  <option value="ditinjau">Ditinjau (Arsip Lama)</option>
                  <option value="diproses">Diproses (Arsip Lama)</option>
                  <option value="ditolak">Ditolak</option>
                </select>
              </div>
            </div>

            {loading ? (
              <Skeleton rows={4} />
            ) : tickets.length === 0 ? (
              <EmptyState
                title="Belum ada laporan kendala"
                description="Semua layanan berjalan lancar. Gunakan formulir di samping bila Anda menemui kendala."
              />
            ) : (
              <div className="divide-y divide-slate-200/80 dark:divide-slate-800">
                {tickets.map((t) => (
                  <div key={t.id} className="py-3.5 first:pt-0 last:pb-0 space-y-2 text-xs">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                          {t.ticketNumber} · {CATEGORY_LABELS[t.category] || t.category} · Dampak {PRIORITY_LABELS[t.priority] || t.priority}
                        </p>
                        <h3 className="text-sm font-bold text-slate-900 dark:text-white mt-0.5">{t.title}</h3>
                      </div>
                      <StatusIndicator status={t.status} customLabel={STATUS_LABELS[t.status] || t.status} />
                    </div>
                    <p className="text-slate-600 dark:text-slate-300 leading-relaxed">{t.description}</p>

                    {(t.screenshotFileId || t.videoFileId) && (
                      <div className="flex flex-wrap items-center gap-2 text-[11px]">
                        {t.screenshotFileId && (
                          <a
                            href={apiUrl(`/api/files/${t.screenshotFileId}`)}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-[#0284C7] font-medium hover:underline"
                          >
                            <Paperclip className="w-3 h-3" /> {t.screenshotFileName || 'Tangkapan Layar'}
                          </a>
                        )}
                        {t.videoFileId && (
                          <a
                            href={apiUrl(`/api/files/${t.videoFileId}`)}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-[#0284C7] font-medium hover:underline"
                          >
                            <Film className="w-3 h-3" /> {t.videoFileName || 'Video Rekaman'}
                          </a>
                        )}
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                      <span>
                        Pelapor: <span className="font-medium text-slate-700 dark:text-slate-300">{t.userName}</span> · Rute{' '}
                        <span className="font-mono">{t.pagePath}</span>
                        {t.errorRefCode ? ` · Ref ${t.errorRefCode}` : ''}
                      </span>
                      <span className="font-mono tabular-nums">{formatTanggalIndonesia(t.createdAt, true)}</span>
                    </div>
                    {t.resolutionNote && (
                      <div className="rounded-xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/70 p-2.5 text-xs text-emerald-900 dark:text-emerald-200">
                        <strong>Tindak Lanjut Tim:</strong> {t.resolutionNote}
                      </div>
                    )}
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <span className="text-[11px] text-slate-500">
                        PIC: <span className="font-semibold text-slate-700 dark:text-slate-200">{t.assignedToName || 'Belum ditugaskan'}</span>
                        {typeof t.messageCount === 'number' && ` · ${t.messageCount} pesan`}
                      </span>
                      <button
                        type="button"
                        onClick={() => openTicketRoom(t)}
                        className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 hover:border-[#0284C7] font-semibold text-slate-700 dark:text-slate-200"
                      >
                        <MessageSquare className="w-3.5 h-3.5 text-[#0284C7]" />
                        {canManageAll ? 'Buka Chat Room & Kelola' : 'Buka Chat Room'}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </GlassCard>

          {canEditRouting && routingRules.length > 0 && (
            <GlassCard className="p-5 space-y-3 text-xs">
              <button
                type="button"
                onClick={() => setRoutingOpen((v) => !v)}
                className="w-full flex items-center justify-between gap-2 text-left font-bold text-slate-900 dark:text-white"
              >
                <span className="inline-flex items-center gap-2">
                  <Route className="w-4 h-4 text-[#0284C7]" aria-hidden="true" />
                  Routing Otomatis Kategori Kendala → PIC Penanggung Jawab (Khusus Super Admin)
                </span>
                {routingOpen ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
              </button>
              {routingOpen && (
                <div className="space-y-4 pt-3 border-t border-slate-200/70 dark:border-slate-800">
                  <div className="space-y-3">
                    {routingRules.map((rule) => (
                      <div key={rule.category} className="rounded-xl border border-slate-200/80 dark:border-slate-800 p-3 space-y-2 bg-slate-50/70 dark:bg-slate-900/40">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-bold text-slate-800 dark:text-slate-100">
                            {CATEGORY_LABELS[rule.category] || rule.category}
                          </span>
                          <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold cursor-pointer">
                            <input
                              type="checkbox"
                              checked={rule.isActive !== false}
                              onChange={(e) => {
                                const active = e.target.checked;
                                setRoutingRules((prev) =>
                                  prev.map((r) => (r.category === rule.category ? { ...r, isActive: active } : r))
                                );
                              }}
                            />
                            <span>Aturan Aktif</span>
                          </label>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
                          <div className="sm:col-span-5">
                            <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">PIC Utama</label>
                            <select
                              aria-label={`PIC utama ${rule.category}`}
                              value={rule.assigneeUserId || ''}
                              onChange={(e) => {
                                const uid = e.target.value || null;
                                const found = handlers.find((h) => h.id === uid);
                                setRoutingRules((prev) =>
                                  prev.map((r) =>
                                    r.category === rule.category
                                      ? { ...r, assigneeUserId: uid, assigneeName: found?.full_name || null }
                                      : r
                                  )
                                );
                              }}
                              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5"
                            >
                              <option value="">— Antrean Umum Sekretariat —</option>
                              {handlers.map((h) => (
                                <option key={h.id} value={h.id}>
                                  {h.full_name}
                                </option>
                              ))}
                            </select>
                          </div>
                          <div className="sm:col-span-4">
                            <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">PIC Cadangan (Fallback)</label>
                            <select
                              aria-label={`PIC cadangan ${rule.category}`}
                              value={rule.backupAssigneeUserId || ''}
                              onChange={(e) => {
                                const uid = e.target.value || null;
                                const found = handlers.find((h) => h.id === uid);
                                setRoutingRules((prev) =>
                                  prev.map((r) =>
                                    r.category === rule.category
                                      ? { ...r, backupAssigneeUserId: uid, backupAssigneeName: found?.full_name || null }
                                      : r
                                  )
                                );
                              }}
                              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5"
                            >
                              <option value="">— Tidak ada cadangan —</option>
                              {handlers.map((h) => (
                                <option key={h.id} value={h.id}>
                                  {h.full_name}
                                </option>
                              ))}
                            </select>
                          </div>
                          <div className="sm:col-span-3 flex items-end gap-2">
                            <div className="flex-1">
                              <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">Prioritas</label>
                              <select
                                aria-label={`Prioritas default ${rule.category}`}
                                value={rule.priority || 'sedang'}
                                onChange={(e) => {
                                  const pr = e.target.value as SupportTicketPriority;
                                  setRoutingRules((prev) =>
                                    prev.map((r) => (r.category === rule.category ? { ...r, priority: pr } : r))
                                  );
                                }}
                                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1.5"
                              >
                                <option value="rendah">Rendah</option>
                                <option value="sedang">Sedang</option>
                                <option value="tinggi">Tinggi</option>
                                <option value="kritis">Kritis</option>
                              </select>
                            </div>
                            <div>
                              <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">SLA</label>
                              <input
                                type="number"
                                min={1}
                                max={168}
                                aria-label={`SLA jam untuk ${rule.category}`}
                                value={rule.slaHours}
                                onChange={(e) => {
                                  const hrs = Number(e.target.value) || 24;
                                  setRoutingRules((prev) =>
                                    prev.map((r) => (r.category === rule.category ? { ...r, slaHours: hrs } : r))
                                  );
                                }}
                                className="w-14 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1.5 text-center font-mono"
                              />
                            </div>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => setRoutingHistoryOpen((v) => !v)}
                      className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-600 dark:text-slate-300 hover:text-[#0284C7]"
                    >
                      <History className="w-3.5 h-3.5" />
                      {routingHistoryOpen ? 'Sembunyikan Riwayat Perubahan' : `Riwayat Perubahan Routing (${routingHistory.length})`}
                    </button>
                    <button
                      type="button"
                      disabled={savingRouting}
                      onClick={handleSaveRouting}
                      className="min-h-[40px] px-4 py-2 rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white font-semibold disabled:opacity-50"
                    >
                      {savingRouting ? 'Menyimpan...' : 'Simpan Aturan Routing'}
                    </button>
                  </div>
                  {routingHistoryOpen && routingHistory.length > 0 && (
                    <div className="rounded-xl border border-slate-200 dark:border-slate-800 divide-y divide-slate-200/70 dark:divide-slate-800 max-h-48 overflow-y-auto">
                      {routingHistory.map((h) => (
                        <div key={h.id} className="px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                          <span>
                            <strong>{CATEGORY_LABELS[h.category] || h.category}</strong> → {h.assigneeName || 'Umum'}
                            {h.backupAssigneeName ? ` (Cadangan: ${h.backupAssigneeName})` : ''} · SLA {h.slaHours}j · {h.actorName}
                          </span>
                          <span className="font-mono text-slate-400">{formatTanggalIndonesia(h.createdAt, true)}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </GlassCard>
          )}

          {canManageAll && systemErrors.length > 0 && (
            <GlassCard className="p-5 space-y-3">
              <div className="flex items-center gap-2 text-xs font-bold text-slate-900 dark:text-white">
                <ShieldCheck className="w-4 h-4 text-[#0284C7]" aria-hidden="true" />
                <span>Log Error Sistem Terbaru (Tersanitasi untuk Triage)</span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 dark:border-slate-800 text-[11px] uppercase text-slate-500">
                    <tr>
                      <th className="py-2 pr-3">Kode Referensi</th>
                      <th className="py-2 pr-3">Status</th>
                      <th className="py-2 pr-3">Rute</th>
                      <th className="py-2">Waktu</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {systemErrors.slice(0, 6).map((err) => (
                      <tr key={err.reference_code}>
                        <td className="py-2 pr-3 font-mono font-semibold text-slate-800 dark:text-slate-200">{err.reference_code}</td>
                        <td className="py-2 pr-3 font-mono tabular-nums">{err.http_status}</td>
                        <td className="py-2 pr-3 font-mono text-slate-500 truncate max-w-[200px]">{err.route}</td>
                        <td className="py-2 font-mono text-[11px] text-slate-500 tabular-nums">
                          {formatTanggalIndonesia(err.created_at, true)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </GlassCard>
          )}
        </div>
      </div>
    </PageContainer>
  );
}
