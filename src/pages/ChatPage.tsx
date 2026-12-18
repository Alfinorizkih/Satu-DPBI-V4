import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Download,
  FileText,
  Flag,
  Lock,
  Megaphone,
  MessageCircle,
  Paperclip,
  Pin,
  PinOff,
  Plus,
  Reply,
  Search,
  Send,
  ShieldAlert,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { apiDelete, apiGet, apiPost, apiUrl } from '../lib/api';
import { formatTanggalIndonesia } from '../lib/rbac';
import { INDONESIA_PROVINCES } from '../lib/provinces';
import {
  Badge,
  Button,
  EmptyState,
  GlassCard,
  Modal,
  PageContainer,
  PageHeader,
  Skeleton,
} from '../components/ui';

interface ChatRoomSummary {
  id: string;
  slug: string;
  name: string;
  description: string;
  roomType: 'organisasi' | 'wilayah' | 'bidang' | 'program' | 'kegiatan' | 'pengumuman_resmi';
  scopeProvinceCode: string | null;
  scopeBidang: string | null;
  isReadOnlyForMembers: boolean;
  archivedAt: string | null;
  unreadCount: number;
  pinnedCount: number;
  canPost: boolean;
  canModerate: boolean;
  lastMessage: {
    id: string;
    body: string;
    senderName: string;
    createdAt: string;
  } | null;
  updatedAt: string;
}

interface ChatMessageItem {
  id: string;
  roomId: string;
  senderUserId: string;
  senderName: string;
  senderRole: string;
  senderRoleLabel: string;
  replyTo: { id: string; senderName: string; body: string } | null;
  messageType: 'text' | 'announcement' | 'attachment';
  body: string;
  attachmentFileId: string | null;
  attachmentName: string | null;
  attachmentMime: string | null;
  isPinned: boolean;
  pinnedBy: string | null;
  editedAt: string | null;
  createdAt: string;
  reactions: { emoji: string; count: number; mine: boolean }[];
}

interface ChatMemberItem {
  userId: string;
  fullName: string;
  role: string;
  roleLabel: string;
  memberRole: string;
  lastReadAt: string | null;
}

interface ChatReportItem {
  id: string;
  message_id: string;
  room_id: string;
  reporter_name: string;
  reason: string;
  status: string;
  message_body: string;
  sender_name: string;
  room_name: string;
  created_at: string;
  reviewed_by: string | null;
  resolution_note: string | null;
}

const ROOM_TYPE_LABELS: Record<string, string> = {
  organisasi: 'Organisasi',
  wilayah: 'Wilayah',
  bidang: 'Bidang',
  program: 'Program',
  kegiatan: 'Kegiatan',
  pengumuman_resmi: 'Pengumuman Resmi',
};

const QUICK_REACTIONS = ['👍', '❤️', '🎉', '🙏', '📌'];

const ELEVATED_MODERATORS = ['super_admin', 'wakil_super_admin', 'sekretariat_nasional', 'penanggung_jawab'];
const ROOM_CREATORS = ['super_admin', 'wakil_super_admin', 'sekretariat_nasional', 'pengurus_nasional', 'koordinator_wilayah'];

function getWibTime(iso: string): string {
  try {
    return new Intl.DateTimeFormat('id-ID', {
      timeZone: 'Asia/Jakarta',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(iso));
  } catch {
    return '';
  }
}

function getWibDateKey(iso: string): string {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(new Date(iso));
  } catch {
    return String(iso || '').slice(0, 10);
  }
}

export function ChatPage({ initialRoomId }: { initialRoomId?: string }) {
  const { user, notify, navigate } = useAuth();
  const [rooms, setRooms] = useState<ChatRoomSummary[]>([]);
  const [loadingRooms, setLoadingRooms] = useState(true);
  const [roomSearch, setRoomSearch] = useState('');
  const [activeRoomId, setActiveRoomId] = useState<string | null>(initialRoomId || null);

  const [roomDetail, setRoomDetail] = useState<{
    id: string;
    name: string;
    description: string;
    roomType: string;
    isReadOnlyForMembers: boolean;
    canPost: boolean;
    canModerate: boolean;
  } | null>(null);
  const [messages, setMessages] = useState<ChatMessageItem[]>([]);
  const [pinnedMessages, setPinnedMessages] = useState<ChatMessageItem[]>([]);
  const [members, setMembers] = useState<ChatMemberItem[]>([]);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [msgQuery, setMsgQuery] = useState('');

  // Composer state
  const [composerBody, setComposerBody] = useState('');
  const [replyTo, setReplyTo] = useState<ChatMessageItem | null>(null);
  const [isAnnouncement, setIsAnnouncement] = useState(false);
  const [pendingAttachment, setPendingAttachment] = useState<{
    fileId: string;
    fileName: string;
    mimeType: string;
  } | null>(null);
  const [uploadingFile, setUploadingFile] = useState(false);
  const [sendingMsg, setSendingMsg] = useState(false);

  // Modals
  const [membersModalOpen, setMembersModalOpen] = useState(false);
  const [createRoomOpen, setCreateRoomOpen] = useState(false);
  const [creatingRoom, setCreatingRoom] = useState(false);
  const [newRoomForm, setNewRoomForm] = useState({
    name: '',
    description: '',
    roomType: 'organisasi' as ChatRoomSummary['roomType'],
    scopeProvinceCode: user?.provinceCode || '',
    scopeBidang: '',
    isReadOnlyForMembers: false,
  });

  const [reportTarget, setReportTarget] = useState<ChatMessageItem | null>(null);
  const [reportReason, setReportReason] = useState('');
  const [submittingReport, setSubmittingReport] = useState(false);

  const [reportQueueOpen, setReportQueueOpen] = useState(false);
  const [reports, setReports] = useState<ChatReportItem[]>([]);
  const [loadingReports, setLoadingReports] = useState(false);
  const [resolvingReportId, setResolvingReportId] = useState<string | null>(null);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const lastMarkedMsgRef = useRef<string | null>(null);

  const canCreateRoom = ROOM_CREATORS.includes(user?.role || '');
  const isElevatedMod = ELEVATED_MODERATORS.includes(user?.role || '');

  const loadRooms = useCallback(async (silent = false) => {
    if (!silent) setLoadingRooms(true);
    try {
      const res = await apiGet<{ rooms: ChatRoomSummary[] }>('/api/chat/rooms');
      const list = res.rooms || [];
      setRooms(list);
      setActiveRoomId((prev) => {
        if (prev && list.some((r) => r.id === prev || r.slug === prev)) {
          const found = list.find((r) => r.id === prev || r.slug === prev);
          return found ? found.id : prev;
        }
        if (initialRoomId) {
          const found = list.find((r) => r.id === initialRoomId || r.slug === initialRoomId);
          if (found) return found.id;
        }
        return list[0]?.id || null;
      });
    } catch (err) {
      if (!silent) {
        notify(err instanceof Error ? err.message : 'Gagal memuat daftar ruang obrolan.', 'error');
      }
    } finally {
      if (!silent) setLoadingRooms(false);
    }
  }, [initialRoomId, notify]);

  const loadActiveRoomMessages = useCallback(
    async (roomId: string, queryText: string, silent = false) => {
      if (!silent) setLoadingMessages(true);
      try {
        const qs = new URLSearchParams({ limit: '80' });
        if (queryText.trim()) qs.set('q', queryText.trim());
        const res = await apiGet<{
          room: typeof roomDetail;
          messages: ChatMessageItem[];
          pinnedMessages: ChatMessageItem[];
          members: ChatMemberItem[];
        }>(`/api/chat/rooms/${encodeURIComponent(roomId)}/messages?${qs.toString()}`);

        setRoomDetail(res.room);
        const list = res.messages || [];
        setMessages(list);
        setPinnedMessages(res.pinnedMessages || []);
        setMembers(res.members || []);

        const lastMsg = list[list.length - 1];
        if (lastMsg && lastMarkedMsgRef.current !== `${roomId}:${lastMsg.id}`) {
          lastMarkedMsgRef.current = `${roomId}:${lastMsg.id}`;
          apiPost(`/api/chat/rooms/${encodeURIComponent(roomId)}/read`, { lastMessageId: lastMsg.id })
            .then(() => {
              setRooms((prev) => prev.map((r) => (r.id === roomId ? { ...r, unreadCount: 0 } : r)));
            })
            .catch(() => {});
        } else if (!lastMsg) {
          apiPost(`/api/chat/rooms/${encodeURIComponent(roomId)}/read`, {}).catch(() => {});
        }
      } catch (err) {
        if (!silent) {
          notify(err instanceof Error ? err.message : 'Gagal memuat percakapan ruang.', 'error');
        }
      } finally {
        if (!silent) setLoadingMessages(false);
      }
    },
    [notify]
  );

  useEffect(() => {
    void loadRooms();
  }, [loadRooms]);

  useEffect(() => {
    if (!activeRoomId) return;
    void loadActiveRoomMessages(activeRoomId, msgQuery);
  }, [activeRoomId, msgQuery, loadActiveRoomMessages]);

  // Real-time friendly polling while visible
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
      void loadRooms(true);
      if (activeRoomId) {
        void loadActiveRoomMessages(activeRoomId, msgQuery, true);
      }
    }, 5000);
    return () => window.clearInterval(timer);
  }, [activeRoomId, msgQuery, loadRooms, loadActiveRoomMessages]);

  useEffect(() => {
    if (!loadingMessages && messages.length > 0 && !msgQuery) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [activeRoomId, messages.length, loadingMessages, msgQuery]);

  const handleSelectRoom = (room: ChatRoomSummary) => {
    setActiveRoomId(room.id);
    setReplyTo(null);
    setPendingAttachment(null);
    setMsgQuery('');
    navigate(`/obrolan/${room.id}`);
  };

  const handleUploadAttachment = async (file: File) => {
    if (!activeRoomId) return;
    if (file.size > 10 * 1024 * 1024) {
      notify('Ukuran berkas lampiran maksimal 10 MB.', 'error');
      return;
    }
    setUploadingFile(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await fetch(apiUrl(`/api/chat/rooms/${encodeURIComponent(activeRoomId)}/upload`), {
        method: 'POST',
        credentials: 'include',
        headers: { 'X-Requested-With': 'SATU-DPBI' },
        body: fd,
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Gagal mengunggah lampiran.');
      setPendingAttachment({
        fileId: json.fileId,
        fileName: json.fileName,
        mimeType: json.mimeType,
      });
      notify(`Lampiran "${json.fileName}" siap dikirim.`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mengunggah berkas.', 'error');
    } finally {
      setUploadingFile(false);
    }
  };

  const handleSendMessage = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!activeRoomId || !roomDetail?.canPost) return;
    const text = composerBody.trim();
    if (!text && !pendingAttachment) return;

    setSendingMsg(true);
    try {
      await apiPost(`/api/chat/rooms/${encodeURIComponent(activeRoomId)}/messages`, {
        body: text || `Mengirim lampiran: ${pendingAttachment?.fileName || 'Berkas'}`,
        messageType: isAnnouncement
          ? 'announcement'
          : pendingAttachment
          ? 'attachment'
          : 'text',
        replyToMessageId: replyTo?.id || undefined,
        attachmentFileId: pendingAttachment?.fileId || undefined,
        attachmentName: pendingAttachment?.fileName || undefined,
        attachmentMime: pendingAttachment?.mimeType || undefined,
      });
      setComposerBody('');
      setReplyTo(null);
      setPendingAttachment(null);
      setIsAnnouncement(false);
      await Promise.all([
        loadActiveRoomMessages(activeRoomId, msgQuery, true),
        loadRooms(true),
      ]);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mengirim pesan.', 'error');
    } finally {
      setSendingMsg(false);
    }
  };

  const handleReaction = async (messageId: string, emoji: string) => {
    if (!activeRoomId) return;
    try {
      await apiPost(`/api/chat/messages/${encodeURIComponent(messageId)}/react`, { emoji });
      await loadActiveRoomMessages(activeRoomId, msgQuery, true);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memberi reaksi.', 'error');
    }
  };

  const handlePinToggle = async (messageId: string) => {
    if (!activeRoomId) return;
    try {
      const res = await apiPost<{ ok: boolean; isPinned: boolean }>(
        `/api/chat/messages/${encodeURIComponent(messageId)}/pin`
      );
      notify(res.isPinned ? 'Pesan disematkan di ruang.' : 'Semat pesan dilepas.', 'info');
      await loadActiveRoomMessages(activeRoomId, msgQuery, true);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mengubah sematan pesan.', 'error');
    }
  };

  const handleDeleteMessage = async (messageId: string) => {
    if (!activeRoomId) return;
    try {
      await apiDelete(`/api/chat/messages/${encodeURIComponent(messageId)}`);
      notify('Pesan dihapus.', 'info');
      await Promise.all([loadActiveRoomMessages(activeRoomId, msgQuery, true), loadRooms(true)]);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menghapus pesan.', 'error');
    }
  };

  const handleCreateRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newRoomForm.name.trim().length < 3) {
      notify('Nama ruang minimal 3 karakter.', 'error');
      return;
    }
    setCreatingRoom(true);
    try {
      const res = await apiPost<{ ok: boolean; id: string }>('/api/chat/rooms', {
        name: newRoomForm.name.trim(),
        description: newRoomForm.description.trim(),
        roomType: newRoomForm.roomType,
        scopeProvinceCode:
          newRoomForm.roomType === 'wilayah' ? newRoomForm.scopeProvinceCode || null : null,
        scopeBidang: newRoomForm.roomType === 'bidang' ? newRoomForm.scopeBidang.trim() || null : null,
        isReadOnlyForMembers: newRoomForm.isReadOnlyForMembers,
      });
      notify('Ruang obrolan resmi berhasil dibuat.', 'success');
      setCreateRoomOpen(false);
      setNewRoomForm({
        name: '',
        description: '',
        roomType: 'organisasi',
        scopeProvinceCode: user?.provinceCode || '',
        scopeBidang: '',
        isReadOnlyForMembers: false,
      });
      await loadRooms();
      setActiveRoomId(res.id);
      navigate(`/obrolan/${res.id}`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal membuat ruang obrolan.', 'error');
    } finally {
      setCreatingRoom(false);
    }
  };

  const handleSubmitReport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reportTarget) return;
    if (reportReason.trim().length < 5) {
      notify('Alasan pelaporan minimal 5 karakter.', 'error');
      return;
    }
    setSubmittingReport(true);
    try {
      await apiPost(`/api/chat/messages/${encodeURIComponent(reportTarget.id)}/report`, {
        reason: reportReason.trim(),
      });
      notify('Laporan pesan terkirim ke moderator organisasi.', 'success');
      setReportTarget(null);
      setReportReason('');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal melaporkan pesan.', 'error');
    } finally {
      setSubmittingReport(false);
    }
  };

  const loadReportsQueue = async () => {
    setLoadingReports(true);
    try {
      const res = await apiGet<{ reports: ChatReportItem[] }>('/api/chat/reports');
      setReports(res.reports || []);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memuat antrean laporan chat.', 'error');
    } finally {
      setLoadingReports(false);
    }
  };

  const handleResolveReport = async (reportId: string, action: 'delete_message' | 'dismiss') => {
    setResolvingReportId(reportId);
    try {
      await apiPost(`/api/chat/reports/${encodeURIComponent(reportId)}/resolve`, {
        action,
        note: action === 'delete_message' ? 'Pesan melanggar ketentuan telah dihapus moderator.' : 'Laporan ditinjau dan diabaikan.',
      });
      notify(
        action === 'delete_message' ? 'Pesan dihapus & laporan diselesaikan.' : 'Laporan ditutup.',
        'success'
      );
      await loadReportsQueue();
      if (activeRoomId) {
        await loadActiveRoomMessages(activeRoomId, msgQuery, true);
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menyelesaikan laporan.', 'error');
    } finally {
      setResolvingReportId(null);
    }
  };

  const filteredRooms = useMemo(() => {
    const q = roomSearch.trim().toLowerCase();
    if (!q) return rooms;
    return rooms.filter(
      (r) =>
        r.name.toLowerCase().includes(q) ||
        (r.description || '').toLowerCase().includes(q) ||
        (ROOM_TYPE_LABELS[r.roomType] || r.roomType).toLowerCase().includes(q)
    );
  }, [rooms, roomSearch]);

  const activeRoomSummary = useMemo(
    () => rooms.find((r) => r.id === activeRoomId) || null,
    [rooms, activeRoomId]
  );

  return (
    <PageContainer>
      <PageHeader
        title="Ruang Obrolan Resmi DPBI"
        description="Komunikasi terstruktur antar pengurus nasional, koordinator wilayah, dan duta sesuai ruang kerja dan hak akses."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {isElevatedMod && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setReportQueueOpen(true);
                  void loadReportsQueue();
                }}
              >
                <ShieldAlert className="w-3.5 h-3.5 text-amber-600" /> Antrean Laporan
              </Button>
            )}
            {canCreateRoom && (
              <Button size="sm" onClick={() => setCreateRoomOpen(true)}>
                <Plus className="w-3.5 h-3.5" /> Buat Ruang
              </Button>
            )}
          </div>
        }
      />

      {loadingRooms ? (
        <GlassCard className="p-6">
          <Skeleton rows={6} />
        </GlassCard>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch min-h-[560px]">
          {/* LEFT PANEL: ROOM LIST */}
          <GlassCard
            className={`lg:col-span-4 p-3 flex flex-col gap-3 max-h-[75vh] ${
              activeRoomId ? 'hidden lg:flex' : 'flex'
            }`}
          >
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                aria-label="Cari ruang obrolan"
                value={roomSearch}
                onChange={(e) => setRoomSearch(e.target.value)}
                placeholder="Cari ruang obrolan..."
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 pl-9 pr-3 py-2 text-xs"
              />
            </div>

            <div className="flex-1 overflow-y-auto space-y-1.5 pr-1">
              {filteredRooms.length === 0 ? (
                <EmptyState
                  title="Belum ada ruang obrolan"
                  description="Ruang sesuai peran atau wilayah Anda akan tampil di daftar ini."
                />
              ) : (
                filteredRooms.map((r) => {
                  const isActive = r.id === activeRoomId;
                  return (
                    <button
                      key={r.id}
                      type="button"
                      onClick={() => handleSelectRoom(r)}
                      className={`w-full text-left rounded-xl p-3 border transition-colors ${
                        isActive
                          ? 'bg-sky-50/90 dark:bg-sky-950/50 border-[#0284C7] shadow-xs'
                          : 'bg-white/60 dark:bg-slate-900/40 border-slate-200/70 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="font-bold text-xs text-slate-900 dark:text-white truncate">
                              {r.name}
                            </span>
                            {r.isReadOnlyForMembers && (
                              <Lock className="w-3 h-3 text-amber-600 shrink-0" aria-label="Saluran Pengumuman" />
                            )}
                          </div>
                          <p className="text-[10px] font-semibold uppercase tracking-wider text-[#0284C7] mt-0.5">
                            {ROOM_TYPE_LABELS[r.roomType] || r.roomType}
                            {r.scopeProvinceCode ? ` · ${r.scopeProvinceCode}` : ''}
                          </p>
                        </div>
                        {r.unreadCount > 0 && (
                          <span className="inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-full bg-[#0284C7] text-white text-[10px] font-bold tabular-nums shrink-0">
                            {r.unreadCount > 99 ? '99+' : r.unreadCount}
                          </span>
                        )}
                      </div>
                      {r.lastMessage ? (
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-1.5">
                          <strong className="text-slate-700 dark:text-slate-300">
                            {r.lastMessage.senderName.split(' ')[0]}:
                          </strong>{' '}
                          {r.lastMessage.body}
                        </p>
                      ) : (
                        <p className="text-[11px] text-slate-400 italic mt-1.5">Belum ada pesan</p>
                      )}
                    </button>
                  );
                })
              )}
            </div>
          </GlassCard>

          {/* RIGHT PANEL: ACTIVE CONVERSATION */}
          <GlassCard
            className={`lg:col-span-8 flex flex-col max-h-[75vh] overflow-hidden ${
              activeRoomId ? 'flex' : 'hidden lg:flex'
            }`}
          >
            {!activeRoomId || !roomDetail ? (
              <div className="flex-1 flex items-center justify-center p-8">
                <EmptyState
                  title="Pilih Ruang Obrolan"
                  description="Pilih salah satu ruang di sebelah kiri untuk mulai berkomunikasi dengan pengurus atau rekan sejawat."
                />
              </div>
            ) : (
              <>
                {/* Room Top Header */}
                <div className="p-3.5 sm:p-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 bg-white/70 dark:bg-slate-900/60">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <button
                      type="button"
                      onClick={() => setActiveRoomId(null)}
                      aria-label="Kembali ke daftar ruang"
                      className="lg:hidden p-2 rounded-xl border border-slate-200 dark:border-slate-700"
                    >
                      <ArrowLeft className="w-4 h-4" />
                    </button>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <h2 className="font-bold text-sm text-slate-900 dark:text-white truncate">
                          {roomDetail.name}
                        </h2>
                        <Badge tone={roomDetail.isReadOnlyForMembers ? 'amber' : 'sky'}>
                          {ROOM_TYPE_LABELS[roomDetail.roomType] || roomDetail.roomType}
                        </Badge>
                      </div>
                      {roomDetail.description && (
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          {roomDetail.description}
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                      <input
                        type="search"
                        aria-label="Cari pesan dalam ruang"
                        value={msgQuery}
                        onChange={(e) => setMsgQuery(e.target.value)}
                        placeholder="Cari pesan..."
                        className="w-36 sm:w-44 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 pl-8 pr-2.5 py-1.5 text-xs"
                      />
                    </div>
                    <Button size="sm" variant="outline" onClick={() => setMembersModalOpen(true)}>
                      <Users className="w-3.5 h-3.5" /> {members.length} Anggota
                    </Button>
                  </div>
                </div>

                {/* Pinned Messages Banner */}
                {pinnedMessages.length > 0 && (
                  <div className="px-4 py-2 bg-amber-50/80 dark:bg-amber-950/30 border-b border-amber-200/80 dark:border-amber-800/60 text-xs flex items-start gap-2">
                    <Pin className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <p className="font-bold text-amber-900 dark:text-amber-200 text-[11px]">
                        Pesan Disematkan ({pinnedMessages.length})
                      </p>
                      <p className="text-[11px] text-amber-800 dark:text-amber-300 truncate">
                        <strong>{pinnedMessages[0].senderName}:</strong> {pinnedMessages[0].body}
                      </p>
                    </div>
                  </div>
                )}

                {/* Messages Feed */}
                <div className="flex-1 overflow-y-auto p-4 space-y-3 bg-slate-50/50 dark:bg-slate-950/30">
                  {loadingMessages ? (
                    <Skeleton rows={4} />
                  ) : messages.length === 0 ? (
                    <EmptyState
                      title={msgQuery ? 'Pesan tidak ditemukan' : 'Belum ada percakapan'}
                      description={
                        msgQuery
                          ? 'Coba kata kunci lain untuk mencari pesan di ruang ini.'
                          : 'Kirim pesan pertama untuk memulai koordinasi.'
                      }
                    />
                  ) : (
                    messages.map((m, idx) => {
                      const mine = m.senderUserId === user?.id;
                      const prevDate = idx > 0 ? getWibDateKey(messages[idx - 1].createdAt) : null;
                      const currDate = getWibDateKey(m.createdAt);
                      const showDateDivider = currDate !== prevDate;
                      const isAnn = m.messageType === 'announcement';
                      const isImageAtt = Boolean(
                        m.attachmentFileId && m.attachmentMime?.startsWith('image/')
                      );

                      return (
                        <React.Fragment key={m.id}>
                          {showDateDivider && (
                            <div className="flex items-center justify-center my-2">
                              <span className="px-3 py-0.5 rounded-full bg-slate-200/80 dark:bg-slate-800 text-[10px] font-semibold text-slate-600 dark:text-slate-300">
                                {formatTanggalIndonesia(m.createdAt)}
                              </span>
                            </div>
                          )}

                          <div className={`flex flex-col ${mine ? 'items-end' : 'items-start'}`}>
                            <div
                              className={`max-w-[88%] sm:max-w-[75%] rounded-2xl px-3.5 py-2.5 text-xs space-y-1.5 shadow-xs ${
                                isAnn
                                  ? 'bg-amber-50 dark:bg-amber-950/50 border border-amber-300 dark:border-amber-700 text-slate-900 dark:text-amber-50'
                                  : mine
                                  ? 'bg-[#0284C7] text-white'
                                  : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-800 dark:text-slate-100'
                              }`}
                            >
                              {/* Sender & Badge */}
                              <div className="flex items-center justify-between gap-3">
                                <span
                                  className={`font-bold text-[11px] ${
                                    mine && !isAnn
                                      ? 'text-sky-100'
                                      : 'text-[#0284C7] dark:text-sky-300'
                                  }`}
                                >
                                  {m.senderName} ·{' '}
                                  <span className="font-normal opacity-85">{m.senderRoleLabel}</span>
                                </span>
                                {isAnn && (
                                  <span className="inline-flex items-center gap-1 text-[10px] font-bold text-amber-700 dark:text-amber-300">
                                    <Megaphone className="w-3 h-3" /> Pengumuman
                                  </span>
                                )}
                              </div>

                              {/* Reply Quote */}
                              {m.replyTo && (
                                <div
                                  className={`rounded-lg px-2.5 py-1.5 text-[11px] border-l-2 ${
                                    mine && !isAnn
                                      ? 'bg-white/15 border-white/70 text-white/95'
                                      : 'bg-slate-100 dark:bg-slate-800 border-[#0284C7] text-slate-600 dark:text-slate-300'
                                  }`}
                                >
                                  <p className="font-bold">{m.replyTo.senderName}</p>
                                  <p className="truncate">{m.replyTo.body}</p>
                                </div>
                              )}

                              {/* Attachment */}
                              {m.attachmentFileId && (
                                <div className="space-y-1.5">
                                  {isImageAtt && (
                                    <img
                                      src={apiUrl(`/api/files/${encodeURIComponent(m.attachmentFileId)}/preview`)}
                                      alt={m.attachmentName || 'Lampiran gambar'}
                                      className="max-h-52 rounded-xl object-contain bg-black/5"
                                    />
                                  )}
                                  <a
                                    href={apiUrl(`/api/files/${encodeURIComponent(m.attachmentFileId)}?download=1`)}
                                    target="_blank"
                                    rel="noreferrer"
                                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold ${
                                      mine && !isAnn
                                        ? 'bg-white/20 text-white hover:bg-white/30'
                                        : 'bg-slate-100 dark:bg-slate-800 text-[#0284C7] hover:underline'
                                    }`}
                                  >
                                    <FileText className="w-3.5 h-3.5" />
                                    <span className="truncate max-w-[200px]">
                                      {m.attachmentName || 'Unduh Lampiran'}
                                    </span>
                                    <Download className="w-3 h-3" />
                                  </a>
                                </div>
                              )}

                              {/* Body */}
                              <p className="whitespace-pre-wrap leading-relaxed break-words">{m.body}</p>

                              {/* Footer: Time + Pin + Actions */}
                              <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5 text-[10px] opacity-85">
                                <span className="font-mono tabular-nums">
                                  {getWibTime(m.createdAt)} WIB {m.isPinned ? '· Disematkan' : ''}
                                </span>
                                <div className="flex items-center gap-1">
                                  {roomDetail.canPost && (
                                    <button
                                      type="button"
                                      onClick={() => setReplyTo(m)}
                                      title="Balas pesan"
                                      className="p-1 rounded hover:bg-black/10"
                                    >
                                      <Reply className="w-3 h-3" />
                                    </button>
                                  )}
                                  {roomDetail.canModerate && (
                                    <button
                                      type="button"
                                      onClick={() => handlePinToggle(m.id)}
                                      title={m.isPinned ? 'Lepas semat' : 'Sematkan pesan'}
                                      className="p-1 rounded hover:bg-black/10"
                                    >
                                      {m.isPinned ? <PinOff className="w-3 h-3" /> : <Pin className="w-3 h-3" />}
                                    </button>
                                  )}
                                  {(mine || roomDetail.canModerate) && (
                                    <button
                                      type="button"
                                      onClick={() => handleDeleteMessage(m.id)}
                                      title="Hapus pesan"
                                      className="p-1 rounded hover:bg-black/10"
                                    >
                                      <Trash2 className="w-3 h-3" />
                                    </button>
                                  )}
                                  {!mine && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setReportTarget(m);
                                        setReportReason('');
                                      }}
                                      title="Laporkan pesan"
                                      className="p-1 rounded hover:bg-black/10"
                                    >
                                      <Flag className="w-3 h-3" />
                                    </button>
                                  )}
                                </div>
                              </div>
                            </div>

                            {/* Reactions Row */}
                            <div className="flex flex-wrap items-center gap-1 mt-1 px-1">
                              {m.reactions.map((rx) => (
                                <button
                                  key={rx.emoji}
                                  type="button"
                                  onClick={() => handleReaction(m.id, rx.emoji)}
                                  className={`px-2 py-0.5 rounded-full text-[11px] border ${
                                    rx.mine
                                      ? 'bg-sky-50 dark:bg-sky-950/60 border-[#0284C7] text-[#0284C7] font-bold'
                                      : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                                  }`}
                                >
                                  {rx.emoji} {rx.count}
                                </button>
                              ))}
                              <div className="inline-flex items-center gap-0.5 opacity-60 hover:opacity-100">
                                {QUICK_REACTIONS.map((emoji) => (
                                  <button
                                    key={emoji}
                                    type="button"
                                    onClick={() => handleReaction(m.id, emoji)}
                                    aria-label={`Beri reaksi ${emoji}`}
                                    className="px-1 py-0.5 rounded text-[11px] hover:bg-slate-200/70 dark:hover:bg-slate-800"
                                  >
                                    {emoji}
                                  </button>
                                ))}
                              </div>
                            </div>
                          </div>
                        </React.Fragment>
                      );
                    })
                  )}
                  <div ref={messagesEndRef} />
                </div>

                {/* Composer */}
                {roomDetail.canPost ? (
                  <form
                    onSubmit={handleSendMessage}
                    className="p-3 sm:p-4 border-t border-slate-200 dark:border-slate-800 bg-white/80 dark:bg-slate-900/70 space-y-2.5 text-xs"
                  >
                    {replyTo && (
                      <div className="flex items-center justify-between gap-2 rounded-xl bg-sky-50 dark:bg-sky-950/40 border-l-4 border-[#0284C7] px-3 py-1.5">
                        <div className="min-w-0">
                          <p className="font-bold text-[#0284C7]">Membalas {replyTo.senderName}</p>
                          <p className="text-[11px] text-slate-600 dark:text-slate-300 truncate">{replyTo.body}</p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setReplyTo(null)}
                          aria-label="Batal balas"
                          className="p-1 rounded-lg hover:bg-slate-200/60 dark:hover:bg-slate-800"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                    )}

                    {pendingAttachment && (
                      <div className="inline-flex items-center gap-2 rounded-xl bg-slate-100 dark:bg-slate-800 px-3 py-1.5">
                        <Paperclip className="w-3.5 h-3.5 text-[#0284C7]" />
                        <span className="font-medium truncate max-w-[220px]">{pendingAttachment.fileName}</span>
                        <button
                          type="button"
                          onClick={() => setPendingAttachment(null)}
                          aria-label="Hapus lampiran"
                          className="text-slate-500 hover:text-rose-600"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}

                    <div className="flex items-end gap-2">
                      <label
                        title="Lampirkan Gambar / PDF / DOCX"
                        className="inline-flex items-center justify-center min-h-[42px] min-w-[42px] rounded-xl border border-slate-300 dark:border-slate-700 hover:border-[#0284C7] cursor-pointer shrink-0"
                      >
                        <Paperclip className="w-4 h-4 text-[#0284C7]" />
                        <input
                          type="file"
                          className="sr-only"
                          accept="image/*,application/pdf,.docx,.xlsx"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            e.target.value = '';
                            if (f) void handleUploadAttachment(f);
                          }}
                        />
                      </label>

                      <textarea
                        rows={1}
                        value={composerBody}
                        onChange={(e) => setComposerBody(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && !e.shiftKey) {
                            e.preventDefault();
                            if (!sendingMsg && !uploadingFile && (composerBody.trim() || pendingAttachment)) {
                              void handleSendMessage();
                            }
                          }
                        }}
                        placeholder={
                          uploadingFile
                            ? 'Mengunggah lampiran...'
                            : 'Tulis pesan resmi organisasi...'
                        }
                        className="flex-1 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-xs sm:text-sm"
                      />

                      <Button
                        type="submit"
                        loading={sendingMsg}
                        disabled={uploadingFile || (!composerBody.trim() && !pendingAttachment)}
                      >
                        <Send className="w-4 h-4" />
                        <span className="hidden sm:inline">Kirim</span>
                      </Button>
                    </div>

                    {roomDetail.canModerate && (
                      <label className="inline-flex items-center gap-2 text-[11px] font-semibold text-amber-700 dark:text-amber-300 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={isAnnouncement}
                          onChange={(e) => setIsAnnouncement(e.target.checked)}
                        />
                        <span>Tandai pesan sebagai Pengumuman Penting</span>
                      </label>
                    )}
                  </form>
                ) : (
                  <div className="p-3.5 border-t border-slate-200 dark:border-slate-800 bg-amber-50/70 dark:bg-amber-950/30 text-xs text-amber-800 dark:text-amber-200 flex items-center gap-2">
                    <Lock className="w-4 h-4 shrink-0" />
                    <span>
                      Ruang ini merupakan saluran pengumuman resmi satu arah. Hanya pengurus berwenang yang dapat mengirim pesan.
                    </span>
                  </div>
                )}
              </>
            )}
          </GlassCard>
        </div>
      )}

      {/* Create Room Modal */}
      <Modal
        open={createRoomOpen}
        onClose={() => setCreateRoomOpen(false)}
        title="Buat Ruang Obrolan Resmi Baru"
      >
        <form onSubmit={handleCreateRoom} className="space-y-3.5 text-xs">
          <div>
            <label className="block font-semibold mb-1">Nama Ruang *</label>
            <input
              required
              minLength={3}
              value={newRoomForm.name}
              onChange={(e) => setNewRoomForm({ ...newRoomForm, name: e.target.value })}
              placeholder="Mis. Koordinasi Pelantikan Angkatan V"
              className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block font-semibold mb-1">Tipe Ruang</label>
            <select
              value={newRoomForm.roomType}
              onChange={(e) =>
                setNewRoomForm({ ...newRoomForm, roomType: e.target.value as ChatRoomSummary['roomType'] })
              }
              className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
            >
              <option value="organisasi">Organisasi</option>
              <option value="wilayah">Wilayah Provinsi</option>
              <option value="bidang">Bidang</option>
              <option value="program">Program Unggulan</option>
              <option value="kegiatan">Kegiatan</option>
              <option value="pengumuman_resmi">Saluran Pengumuman Resmi</option>
            </select>
          </div>

          {newRoomForm.roomType === 'wilayah' && (
            <div>
              <label className="block font-semibold mb-1">Cakupan Provinsi</label>
              <select
                value={newRoomForm.scopeProvinceCode}
                onChange={(e) => setNewRoomForm({ ...newRoomForm, scopeProvinceCode: e.target.value })}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
              >
                <option value="">Semua Provinsi</option>
                {INDONESIA_PROVINCES.map((p) => (
                  <option key={p.code} value={p.code}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          {newRoomForm.roomType === 'bidang' && (
            <div>
              <label className="block font-semibold mb-1">Nama Bidang</label>
              <input
                value={newRoomForm.scopeBidang}
                onChange={(e) => setNewRoomForm({ ...newRoomForm, scopeBidang: e.target.value })}
                placeholder="Mis. Media & Publikasi"
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
              />
            </div>
          )}

          <div>
            <label className="block font-semibold mb-1">Deskripsi Singkat</label>
            <textarea
              rows={2}
              value={newRoomForm.description}
              onChange={(e) => setNewRoomForm({ ...newRoomForm, description: e.target.value })}
              className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
            />
          </div>

          <label className="inline-flex items-center gap-2 font-semibold cursor-pointer">
            <input
              type="checkbox"
              checked={newRoomForm.isReadOnlyForMembers}
              onChange={(e) => setNewRoomForm({ ...newRoomForm, isReadOnlyForMembers: e.target.checked })}
            />
            <span>Hanya Pengurus / Moderator yang dapat mengirim pesan (Saluran Pengumuman)</span>
          </label>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setCreateRoomOpen(false)}>
              Batal
            </Button>
            <Button type="submit" loading={creatingRoom}>
              Buat Ruang Obrolan
            </Button>
          </div>
        </form>
      </Modal>

      {/* Members List Modal */}
      <Modal
        open={membersModalOpen}
        onClose={() => setMembersModalOpen(false)}
        title={`Anggota Ruang: ${activeRoomSummary?.name || roomDetail?.name || ''}`}
      >
        <div className="space-y-2 max-h-[60vh] overflow-y-auto text-xs">
          {members.length === 0 ? (
            <p className="text-slate-500">Daftar anggota ruang otomatis tersinkron dengan hak akses.</p>
          ) : (
            members.map((m) => (
              <div
                key={m.userId}
                className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200/70 dark:border-slate-800"
              >
                <div>
                  <p className="font-bold text-slate-900 dark:text-white">{m.fullName}</p>
                  <p className="text-[11px] text-slate-500">{m.roleLabel}</p>
                </div>
                <div className="text-right text-[10px] text-slate-500">
                  {m.memberRole === 'moderator' && <Badge tone="amber">Moderator</Badge>}
                  {m.lastReadAt && <p className="mt-1">Terakhir aktif: {formatTanggalIndonesia(m.lastReadAt, true)}</p>}
                </div>
              </div>
            ))
          )}
        </div>
      </Modal>

      {/* Report Message Modal */}
      <Modal
        open={Boolean(reportTarget)}
        onClose={() => setReportTarget(null)}
        title="Laporkan Pesan ke Moderator"
      >
        <form onSubmit={handleSubmitReport} className="space-y-3 text-xs">
          {reportTarget && (
            <div className="rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-3">
              <p className="font-bold text-slate-700 dark:text-slate-200">{reportTarget.senderName}</p>
              <p className="text-slate-600 dark:text-slate-300 mt-1">{reportTarget.body}</p>
            </div>
          )}
          <div>
            <label className="block font-semibold mb-1">Alasan Pelaporan (min. 5 karakter) *</label>
            <textarea
              rows={3}
              required
              minLength={5}
              value={reportReason}
              onChange={(e) => setReportReason(e.target.value)}
              placeholder="Jelaskan pelanggaran etika, spam, atau informasi keliru..."
              className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setReportTarget(null)}>
              Batal
            </Button>
            <Button type="submit" loading={submittingReport}>
              Kirim Laporan
            </Button>
          </div>
        </form>
      </Modal>

      {/* Moderator Reports Queue Modal */}
      <Modal
        open={reportQueueOpen}
        onClose={() => setReportQueueOpen(false)}
        title="Antrean Moderasi Laporan Pesan"
        maxWidth="max-w-2xl"
      >
        <div className="space-y-3 text-xs max-h-[65vh] overflow-y-auto">
          {loadingReports ? (
            <Skeleton rows={3} />
          ) : reports.length === 0 ? (
            <EmptyState title="Tidak ada laporan pesan" description="Semua percakapan ruang obrolan berjalan tertib." />
          ) : (
            reports.map((rep) => (
              <div
                key={rep.id}
                className="rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 space-y-2 bg-slate-50/70 dark:bg-slate-900/50"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-bold text-slate-900 dark:text-white">
                    {rep.room_name} · Pengirim: {rep.sender_name}
                  </span>
                  <Badge tone={rep.status === 'menunggu' ? 'amber' : 'emerald'}>{rep.status}</Badge>
                </div>
                <p className="p-2 rounded-lg bg-white dark:bg-slate-950 border border-slate-200/70 dark:border-slate-800 text-slate-700 dark:text-slate-300">
                  "{rep.message_body}"
                </p>
                <p className="text-slate-600 dark:text-slate-400">
                  <strong>Pelapor ({rep.reporter_name}):</strong> {rep.reason}
                </p>
                {rep.status === 'menunggu' ? (
                  <div className="flex flex-wrap justify-end gap-2 pt-1">
                    <Button
                      size="sm"
                      variant="outline"
                      loading={resolvingReportId === rep.id}
                      onClick={() => handleResolveReport(rep.id, 'dismiss')}
                    >
                      Abaikan Laporan
                    </Button>
                    <Button
                      size="sm"
                      loading={resolvingReportId === rep.id}
                      onClick={() => handleResolveReport(rep.id, 'delete_message')}
                    >
                      <AlertTriangle className="w-3.5 h-3.5" /> Hapus Pesan Terlapor
                    </Button>
                  </div>
                ) : (
                  <p className="text-[11px] text-emerald-700 dark:text-emerald-300 flex items-center gap-1">
                    <CheckCircle2 className="w-3.5 h-3.5" /> {rep.resolution_note || 'Diselesaikan'}
                  </p>
                )}
              </div>
            ))
          )}
        </div>
      </Modal>
    </PageContainer>
  );
}
