import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  ArrowLeft,
  BadgeCheck,
  BarChart2,
  BellOff,
  Building2,
  Check,
  CheckCheck,
  Clock,
  Compass,
  Copy,
  Download,
  Edit3,
  FileText,
  Flag,
  Forward,
  History,
  Info,
  Layers,
  Lock,
  MapPin,
  Megaphone,
  MessageSquare,
  Mic,
  Paperclip,
  Phone,
  Pin,
  Plus,
  Radio,
  Reply,
  Search,
  Send,
  Share2,
  Shield,
  ShieldAlert,
  SlidersHorizontal,
  Smile,
  Square,
  Star,
  Trash2,
  Users,
  Video,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { apiDelete, apiGet, apiPatch, apiPost, apiPostFormData, apiUrl } from '../lib/api';
import { INDONESIA_PROVINCES } from '../lib/provinces';
import { Badge, EmptyState, ErrorView, GlassCard, LoadingSkeleton, Modal, PageHeader } from '../components/ui';
import { Button } from '../components/ui/Button';
import {
  AdminCommsGovernanceModal,
  DiscoverChannelsModal,
  LocationShareModal,
  MessageEditHistoryModal,
  NewDmModal,
  OrgGroupCreatorModal,
  PrivacySettingsModal,
  RoomInfoDrawer,
  StarredMessagesModal,
  StatusComposerModal,
  StatusViewerModal,
  WebRtcCallModal,
} from '../components/chat/ChatHubModals';
import type {
  CallCapabilitiesInfo,
  ChatCallSessionItem,
  ChatCommunityItem,
  ChatDirectoryUser,
  ChatMemberItem,
  ChatMessageItem,
  ChatRoomSummary,
  ChatStatusItem,
} from '../components/chat/chatTypes';

const QUICK_EMOJIS = ['👍', '❤️', '🙏', '🔥', '👏', '🎉'];
const ELEVATED_MODS = new Set(['super_admin', 'wakil_super_admin', 'penanggung_jawab', 'sekretariat_nasional', 'pengurus_nasional']);

function formatWibClock(iso?: string | null): string {
  if (!iso) return '';
  try {
    return `${new Intl.DateTimeFormat('id-ID', {
      timeZone: 'Asia/Jakarta',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(new Date(iso))}`;
  } catch {
    return '';
  }
}

function formatWibDayTime(iso?: string | null): string {
  if (!iso) return '-';
  try {
    return `${new Intl.DateTimeFormat('id-ID', {
      timeZone: 'Asia/Jakarta',
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(new Date(iso))} WIB`;
  } catch {
    return String(iso);
  }
}

export function ChatInviteJoinPage({ token }: { token: string }) {
  const { navigate } = useAuth();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<{
    valid: boolean;
    roomId: string;
    groupName: string;
    description: string;
    rulesText: string;
    roomKind: string;
    isPrivate: boolean;
    isVerified: boolean;
    memberCount: number;
    requireApproval: boolean;
    alreadyMember: boolean;
    pendingRequest: boolean;
  } | null>(null);
  const [note, setNote] = useState('');
  const [joining, setJoining] = useState(false);
  const [joinResult, setJoinResult] = useState<string | null>(null);

  useEffect(() => {
    setLoading(true);
    setError(null);
    apiGet<NonNullable<typeof preview>>(`/api/chat/invites/${encodeURIComponent(token)}/preview`)
      .then((d) => setPreview(d))
      .catch((err) => setError(err instanceof Error ? err.message : 'Tautan undangan tidak valid atau kedaluwarsa.'))
      .finally(() => setLoading(false));
  }, [token]);

  const handleJoin = async () => {
    setJoining(true);
    try {
      const res = await apiPost<{ ok: boolean; status: 'already_member' | 'pending_approval' | 'joined'; roomId: string }>(
        `/api/chat/invites/${encodeURIComponent(token)}/join`,
        { note }
      );
      if (res.status === 'pending_approval') {
        setJoinResult('Permintaan bergabung Anda telah dikirim ke admin ruang dan menunggu persetujuan.');
      } else {
        navigate(`/obrolan/${res.roomId}`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memproses undangan.');
    } finally {
      setJoining(false);
    }
  };

  if (loading) {
    return (
      <div className="max-w-lg mx-auto py-8">
        <LoadingSkeleton rows={4} />
      </div>
    );
  }

  if (error || !preview) {
    return (
      <div className="max-w-lg mx-auto py-8">
        <ErrorView code={404} message={error || 'Tautan undangan tidak valid.'} onBack={() => navigate('/obrolan')} />
      </div>
    );
  }

  return (
    <div className="max-w-xl mx-auto py-6 space-y-4">
      <GlassCard className="p-6 space-y-4">
        <div className="flex items-start gap-3">
          <div className="w-12 h-12 rounded-2xl bg-[#0284C7]/10 text-[#0284C7] flex items-center justify-center shrink-0">
            {preview.roomKind === 'channel' ? <Radio className="w-6 h-6" /> : <Users className="w-6 h-6" />}
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              {preview.roomKind === 'channel' ? 'Undangan Saluran Resmi' : 'Undangan Grup Komunikasi'}
            </p>
            <h1 className="text-lg font-extrabold text-slate-900 dark:text-white flex items-center gap-1.5 flex-wrap">
              {preview.groupName}
              {preview.isVerified && <BadgeCheck className="w-4 h-4 text-[#0284C7]" />}
            </h1>
            <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
              {preview.memberCount} anggota aktif · {preview.isPrivate ? 'Ruang Privat' : 'Ruang Terbuka'}
            </p>
          </div>
        </div>

        {preview.description && (
          <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">{preview.description}</p>
        )}

        {preview.rulesText && (
          <div className="p-3 rounded-xl bg-amber-50/70 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-900/50 space-y-1">
            <p className="text-[11px] font-bold text-amber-900 dark:text-amber-300">Tata Tertib Ruang</p>
            <p className="text-xs text-slate-700 dark:text-slate-300 whitespace-pre-wrap">{preview.rulesText}</p>
          </div>
        )}

        {joinResult ? (
          <div className="p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-800 dark:text-emerald-200 space-y-2">
            <p className="font-semibold">{joinResult}</p>
            <Button size="sm" onClick={() => navigate('/obrolan')}>
              Kembali ke Pusat Komunikasi
            </Button>
          </div>
        ) : preview.alreadyMember ? (
          <Button onClick={() => navigate(`/obrolan/${preview.roomId}`)} className="w-full">
            Anda Sudah Bergabung — Buka Ruang Sekarang
          </Button>
        ) : preview.pendingRequest ? (
          <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 text-xs text-amber-800 dark:text-amber-200">
            Permintaan bergabung Anda sedang menunggu peninjauan admin ruang.
          </div>
        ) : (
          <div className="space-y-3 pt-1">
            {preview.requireApproval && (
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Catatan singkat untuk admin (opsional)
                <textarea
                  rows={2}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="Contoh: Saya Duta dari Provinsi Jawa Barat yang bertugas di program ini."
                  className="mt-1 w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                />
              </label>
            )}
            <div className="flex gap-2">
              <Button onClick={handleJoin} loading={joining} className="flex-1">
                {preview.requireApproval ? 'Ajukan Bergabung' : 'Gabung Ruang Sekarang'}
              </Button>
              <Button variant="ghost" onClick={() => navigate('/obrolan')}>
                Batal
              </Button>
            </div>
          </div>
        )}
      </GlassCard>
    </div>
  );
}

export function ChatPage({
  initialRoomId,
  initialChannelSlug,
}: {
  initialRoomId?: string;
  initialChannelSlug?: string;
}) {
  const { user, navigate } = useAuth();
  const [rooms, setRooms] = useState<ChatRoomSummary[]>([]);
  const [communities, setCommunities] = useState<ChatCommunityItem[]>([]);
  const [directoryUsers, setDirectoryUsers] = useState<ChatDirectoryUser[]>([]);
  const [selectedRoomId, setSelectedRoomId] = useState<string>(initialRoomId || '');
  const [activeRoom, setActiveRoom] = useState<ChatRoomSummary | null>(null);
  const [messages, setMessages] = useState<ChatMessageItem[]>([]);
  const [pinnedMessages, setPinnedMessages] = useState<ChatMessageItem[]>([]);
  const [members, setMembers] = useState<ChatMemberItem[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [oldestCursor, setOldestCursor] = useState<string | null>(null);
  const [loadingRooms, setLoadingRooms] = useState(true);
  const [loadingMsgs, setLoadingMsgs] = useState(false);

  // Mobile stack & 3-pane controls
  const [mobileShowThread, setMobileShowThread] = useState(Boolean(initialRoomId || initialChannelSlug));
  const [infoDrawerOpen, setInfoDrawerOpen] = useState(false);

  // Filters & search
  const [listFilter, setListFilter] = useState<'all' | 'dm' | 'group' | 'channel' | 'communities' | 'unread' | 'pinned' | 'archived'>('all');
  const [roomQuery, setRoomQuery] = useState('');
  const [inChatSearchOpen, setInChatSearchOpen] = useState(false);
  const [inChatQuery, setInChatQuery] = useState('');
  const [showScheduledUpdates, setShowScheduledUpdates] = useState(false);

  // Typing & live toast
  const [typingUser, setTypingUser] = useState<string | null>(null);
  const typingClearTimer = useRef<number | null>(null);
  const lastTypingSentAt = useRef<number>(0);
  const [toast, setToast] = useState<{ msg: string; isErr?: boolean } | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  // Composer state
  const [draftBody, setDraftBody] = useState('');
  const [replyTo, setReplyTo] = useState<ChatMessageItem | null>(null);
  const [editingMsgId, setEditingMsgId] = useState<string | null>(null);
  const [editingBody, setEditingBody] = useState('');
  const [asAnnouncement, setAsAnnouncement] = useState(false);
  const [publishStatus, setPublishStatus] = useState<'published' | 'draft' | 'scheduled'>('published');
  const [scheduledFor, setScheduledFor] = useState('');
  const [pendingAttachment, setPendingAttachment] = useState<{
    fileId: string;
    fileName: string;
    mimeType: string;
    isVoiceNote?: boolean;
    durationSec?: number;
  } | null>(null);
  const [uploading, setUploading] = useState(false);
  const [sending, setSending] = useState(false);
  const [failedMessages, setFailedMessages] = useState<
    Array<{
      localId: string;
      roomId: string;
      body: string;
      messageType: 'text' | 'announcement' | 'attachment' | 'voice_note' | 'poll';
      replyToMessageId: string | null;
      attachmentFileId: string | null;
      attachmentName: string | null;
      attachmentMime: string | null;
      mediaDurationSec: number | null;
      publishStatus: 'published' | 'draft' | 'scheduled';
      scheduledFor: string | null;
      poll?: { question: string; options: string[] } | null;
      errorMsg: string;
      createdAt: string;
      retrying?: boolean;
    }>
  >([]);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // @mention autocomplete
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);

  // Voice Note MediaRecorder
  const [isRecording, setIsRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordChunksRef = useRef<Blob[]>([]);
  const recordTimerRef = useRef<number | null>(null);
  const recordStartRef = useRef<number>(0);
  const recordCancelledRef = useRef<boolean>(false);

  // Poll composer modal
  const [pollOpen, setPollOpen] = useState(false);
  const [pollQuestion, setPollQuestion] = useState('');
  const [pollOptions, setPollOptions] = useState(['', '']);

  // Popover / Action Modals
  const [newDmOpen, setNewDmOpen] = useState(false);
  const [createRoomOpen, setCreateRoomOpen] = useState(false);
  const [newRoomKind, setNewRoomKind] = useState<'group' | 'channel'>('group');
  const [newRoomName, setNewRoomName] = useState('');
  const [newRoomDesc, setNewRoomDesc] = useState('');
  const [newRoomType, setNewRoomType] = useState('kegiatan');
  const [newRoomPrivate, setNewRoomPrivate] = useState(false);
  const [newRoomPostAdminsOnly, setNewRoomPostAdminsOnly] = useState(false);
  const [newRoomApproval, setNewRoomApproval] = useState(false);
  const [newRoomProvince, setNewRoomProvince] = useState('');
  const [newRoomCommunityId, setNewRoomCommunityId] = useState('');
  const [creatingRoom, setCreatingRoom] = useState(false);

  const [createCommOpen, setCreateCommOpen] = useState(false);
  const [commName, setCommName] = useState('');
  const [commDesc, setCommDesc] = useState('');

  const [discoverOpen, setDiscoverOpen] = useState(false);
  const [discoverChannels, setDiscoverChannels] = useState<ChatRoomSummary[]>([]);
  const [privacyOpen, setPrivacyOpen] = useState(false);
  const [starredOpen, setStarredOpen] = useState(false);
  const [adminGovOpen, setAdminGovOpen] = useState(false);

  const [forwardMsg, setForwardMsg] = useState<ChatMessageItem | null>(null);
  const [shareChannelSource, setShareChannelSource] = useState<{ channelId: string; messageId?: string } | null>(null);
  const [forwardTargets, setForwardTargets] = useState<string[]>([]);
  const [shareNote, setShareNote] = useState('');

  const [reportTargetMsg, setReportTargetMsg] = useState<ChatMessageItem | null>(null);
  const [reportReason, setReportReason] = useState('');
  const [orgGroupOpen, setOrgGroupOpen] = useState(false);
  const [editHistoryMsgId, setEditHistoryMsgId] = useState<string | null>(null);
  const [locationModalOpen, setLocationModalOpen] = useState(false);

  // Audience-scoped Statuses & WebRTC Calls
  const [statuses, setStatuses] = useState<ChatStatusItem[]>([]);
  const [statusComposerOpen, setStatusComposerOpen] = useState(false);
  const [activeStatus, setActiveStatus] = useState<ChatStatusItem | null>(null);
  const [callCapabilities, setCallCapabilities] = useState<CallCapabilitiesInfo | null>(null);
  const [callModalOpen, setCallModalOpen] = useState(false);
  const [activeCall, setActiveCall] = useState<ChatCallSessionItem | null>(null);
  const [incomingSignals, setIncomingSignals] = useState<
    Array<{ id?: string; callId: string; fromUserId: string; signalType: 'offer' | 'answer' | 'ice_candidate'; payload: unknown }>
  >([]);

  const showToast = useCallback((msg: string, isErr = false) => {
    setToast({ msg, isErr });
    window.setTimeout(() => setToast(null), 4000);
  }, []);

  const canCreateGroup = Boolean(
    user && ['super_admin', 'wakil_super_admin', 'penanggung_jawab', 'pengurus_nasional', 'sekretariat_nasional', 'koordinator_wilayah', 'duta'].includes(user.role)
  );
  const canCreateChannel = Boolean(
    user && ['super_admin', 'wakil_super_admin', 'penanggung_jawab', 'pengurus_nasional', 'sekretariat_nasional', 'koordinator_wilayah'].includes(user.role)
  );
  const isElevatedMod = Boolean(user && ELEVATED_MODS.has(user.role));

  const fetchStatuses = useCallback(async () => {
    try {
      const res = await apiGet<{ statuses: ChatStatusItem[] }>('/api/chat/statuses');
      setStatuses(res.statuses || []);
    } catch {
      // non-fatal
    }
  }, []);

  const fetchRoomsAndDir = useCallback(async () => {
    try {
      const [roomRes, userRes, statusRes, capsRes] = await Promise.all([
        apiGet<{ rooms: ChatRoomSummary[]; communities: ChatCommunityItem[] }>('/api/chat/rooms'),
        apiGet<{ users: ChatDirectoryUser[] }>('/api/chat/users').catch(() => ({ users: [] })),
        apiGet<{ statuses: ChatStatusItem[] }>('/api/chat/statuses').catch(() => ({ statuses: [] })),
        apiGet<{ capabilities: CallCapabilitiesInfo }>('/api/chat/call-capabilities').catch(() => ({ capabilities: null })),
      ]);
      const list = roomRes.rooms || [];
      setRooms(list);
      setCommunities(roomRes.communities || []);
      setDirectoryUsers(userRes.users || []);
      setStatuses(statusRes.statuses || []);
      if (capsRes.capabilities) setCallCapabilities(capsRes.capabilities);

      if (initialChannelSlug) {
        try {
          const chRes = await apiGet<{ channel: ChatRoomSummary }>(`/api/chat/channels/by-slug/${encodeURIComponent(initialChannelSlug)}`);
          if (chRes.channel) {
            setSelectedRoomId(chRes.channel.id);
            setMobileShowThread(true);
            return;
          }
        } catch (err) {
          showToast(err instanceof Error ? err.message : 'Channel tidak dapat diakses.', true);
        }
      }

      setSelectedRoomId((prev) => {
        if (initialRoomId && list.some((r) => r.id === initialRoomId)) return initialRoomId;
        if (prev && list.some((r) => r.id === prev)) return prev;
        return list[0]?.id || '';
      });
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Gagal memuat daftar ruang komunikasi.', true);
    } finally {
      setLoadingRooms(false);
    }
  }, [initialRoomId, initialChannelSlug, showToast]);

  const fetchRoomMessages = useCallback(
    async (roomId: string, opts?: { before?: string; appendOlder?: boolean }) => {
      if (!roomId) return;
      if (!opts?.appendOlder) setLoadingMsgs(true);
      try {
        const params = new URLSearchParams({ limit: '50' });
        if (inChatQuery.trim()) params.set('q', inChatQuery.trim());
        if (opts?.before) params.set('before', opts.before);
        if (showScheduledUpdates) params.set('includeScheduled', '1');
        const res = await apiGet<{
          room: ChatRoomSummary;
          messages: ChatMessageItem[];
          pinnedMessages: ChatMessageItem[];
          hasMore: boolean;
          oldestCursor: string | null;
          members: ChatMemberItem[];
        }>(`/api/chat/rooms/${roomId}/messages?${params.toString()}`);

        setActiveRoom(res.room);
        setPinnedMessages(res.pinnedMessages || []);
        setMembers(res.members || []);
        setHasMore(Boolean(res.hasMore));
        setOldestCursor(res.oldestCursor);

        if (opts?.appendOlder) {
          setMessages((prev) => [...res.messages, ...prev]);
        } else {
          setMessages(res.messages);
          const newest = res.messages[res.messages.length - 1];
          if (res.room.isMember) {
            apiPost(`/api/chat/rooms/${roomId}/read`, { lastMessageId: newest?.id || null })
              .then(() => {
                window.dispatchEvent(new Event('dpbi:chat-unread-refresh'));
              })
              .catch(() => {});
          }
        }
      } catch (err) {
        if (!opts?.appendOlder) {
          setMessages([]);
          showToast(err instanceof Error ? err.message : 'Gagal memuat pesan ruang.', true);
        }
      } finally {
        setLoadingMsgs(false);
      }
    },
    [inChatQuery, showScheduledUpdates, showToast]
  );

  useEffect(() => {
    void fetchRoomsAndDir();
  }, [fetchRoomsAndDir]);

  useEffect(() => {
    if (!selectedRoomId) return;
    setTypingUser(null);
    void fetchRoomMessages(selectedRoomId);
  }, [selectedRoomId, fetchRoomMessages]);

  // Real-time SSE subscription + fallback periodic sync
  const selectedRoomIdRef = useRef(selectedRoomId);
  selectedRoomIdRef.current = selectedRoomId;

  useEffect(() => {
    if (!user) return;
    let es: EventSource | null = null;
    try {
      es = new EventSource(apiUrl('/api/chat/stream'), { withCredentials: true });
      const refreshRoomOrList = (evData?: string) => {
        let parsed: { roomId?: string; userId?: string; fullName?: string; isTyping?: boolean } = {};
        try {
          if (evData) parsed = JSON.parse(evData);
        } catch {
          parsed = {};
        }
        void fetchRoomsAndDir();
        window.dispatchEvent(new Event('dpbi:chat-unread-refresh'));
        if (parsed.roomId && parsed.roomId === selectedRoomIdRef.current) {
          void fetchRoomMessages(parsed.roomId);
        }
      };

      es.addEventListener('message', (e) => refreshRoomOrList((e as MessageEvent).data));
      es.addEventListener('message_edit', (e) => refreshRoomOrList((e as MessageEvent).data));
      es.addEventListener('message_delete', (e) => refreshRoomOrList((e as MessageEvent).data));
      es.addEventListener('reaction', (e) => refreshRoomOrList((e as MessageEvent).data));
      es.addEventListener('poll_vote', (e) => refreshRoomOrList((e as MessageEvent).data));
      es.addEventListener('read_receipt', (e) => refreshRoomOrList((e as MessageEvent).data));
      es.addEventListener('room_update', (e) => refreshRoomOrList((e as MessageEvent).data));
      es.addEventListener('status_update', () => {
        void fetchStatuses();
      });
      es.addEventListener('call_invite', (e) => {
        try {
          const payload = JSON.parse((e as MessageEvent).data || '{}') as {
            callId: string;
            roomId: string;
            roomName?: string;
            callType: 'audio' | 'video';
            topology: 'p2p' | 'sfu_group';
            initiatorUserId: string;
            initiatorName: string;
            startedAt: string;
          };
          if (payload.callId && payload.initiatorUserId !== user.id) {
            setActiveCall({
              id: payload.callId,
              roomId: payload.roomId,
              roomName: payload.roomName,
              callType: payload.callType,
              topology: payload.topology,
              initiatorUserId: payload.initiatorUserId,
              initiatorName: payload.initiatorName,
              status: 'ringing',
              startedAt: payload.startedAt,
            });
            showToast(`Panggilan ${payload.callType === 'video' ? 'Video' : 'Suara'} masuk dari ${payload.initiatorName}`);
          }
        } catch {
          // ignore
        }
      });
      es.addEventListener('call_signal', (e) => {
        try {
          const payload = JSON.parse((e as MessageEvent).data || '{}') as {
            id?: string;
            callId: string;
            fromUserId: string;
            signalType: 'offer' | 'answer' | 'ice_candidate';
            payload: unknown;
          };
          if (payload.callId && payload.fromUserId !== user.id) {
            setIncomingSignals((prev) => [...prev, payload]);
          }
        } catch {
          // ignore
        }
      });
      es.addEventListener('call_state', (e) => {
        try {
          const payload = JSON.parse((e as MessageEvent).data || '{}') as {
            callId: string;
            status: 'ringing' | 'active' | 'declined' | 'ended';
            actorName?: string;
          };
          setActiveCall((prev) => {
            if (!prev || prev.id !== payload.callId) return prev;
            if (payload.status === 'ended' || payload.status === 'declined') {
              showToast(payload.status === 'declined' ? `Panggilan ditolak (${payload.actorName || ''}).` : 'Panggilan berakhir.');
              return null;
            }
            return { ...prev, status: payload.status };
          });
        } catch {
          // ignore
        }
      });
      es.addEventListener('typing', (e) => {
        try {
          const payload = JSON.parse((e as MessageEvent).data || '{}') as {
            roomId?: string;
            userId?: string;
            fullName?: string;
            isTyping?: boolean;
          };
          if (payload.roomId === selectedRoomIdRef.current && payload.userId !== user.id) {
            if (payload.isTyping) {
              setTypingUser(payload.fullName || 'Seseorang');
              if (typingClearTimer.current) window.clearTimeout(typingClearTimer.current);
              typingClearTimer.current = window.setTimeout(() => setTypingUser(null), 4000);
            } else {
              setTypingUser(null);
            }
          }
        } catch {
          // ignore
        }
      });
    } catch {
      // ignore SSE setup errors
    }

    const fallback = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void fetchRoomsAndDir();
      }
    }, 20_000);

    return () => {
      if (es) es.close();
      window.clearInterval(fallback);
      if (typingClearTimer.current) window.clearTimeout(typingClearTimer.current);
    };
  }, [user, fetchRoomsAndDir, fetchRoomMessages, fetchStatuses, showToast]);

  const filteredRooms = useMemo(() => {
    const q = roomQuery.trim().toLowerCase();
    return rooms.filter((r) => {
      if (listFilter === 'archived') {
        if (!r.isArchivedByUser) return false;
      } else if (r.isArchivedByUser) {
        return false;
      }
      if (listFilter === 'dm' && r.roomKind !== 'dm') return false;
      if (listFilter === 'group' && r.roomKind !== 'group') return false;
      if (listFilter === 'channel' && r.roomKind !== 'channel') return false;
      if (listFilter === 'unread' && r.unreadCount === 0 && !r.markedUnread) return false;
      if (listFilter === 'pinned' && !r.isPinnedByUser) return false;
      if (q) {
        const hay = `${r.name} ${r.description} ${r.lastMessage?.body || ''} ${r.lastMessage?.senderName || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [rooms, listFilter, roomQuery]);

  // Mention candidates
  const mentionCandidates = useMemo(() => {
    if (mentionQuery === null) return [];
    const q = mentionQuery.toLowerCase();
    return members.filter((m) => m.userId !== user?.id && m.fullName.toLowerCase().includes(q)).slice(0, 6);
  }, [mentionQuery, members, user?.id]);

  const handleDraftChange = (val: string) => {
    setDraftBody(val);
    const match = /(?:^|\s)@([^\s@]{0,24})$/.exec(val);
    if (match) {
      setMentionQuery(match[1]);
    } else {
      setMentionQuery(null);
    }

    if (activeRoom?.canPost && Date.now() - lastTypingSentAt.current > 2500) {
      lastTypingSentAt.current = Date.now();
      apiPost(`/api/chat/rooms/${activeRoom.id}/typing`, { isTyping: Boolean(val.trim()) }).catch(() => {});
    }
  };

  const insertMention = (fullName: string) => {
    setDraftBody((prev) => prev.replace(/(?:^|\s)@([^\s@]{0,24})$/, (full) => `${full.startsWith(' ') ? ' ' : ''}@${fullName} `));
    setMentionQuery(null);
  };

  const handleFilePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !selectedRoomId) return;
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await apiPostFormData<{ fileId: string; fileName: string; mimeType: string }>(
        `/api/chat/rooms/${selectedRoomId}/upload`,
        fd
      );
      setPendingAttachment({ fileId: res.fileId, fileName: res.fileName, mimeType: res.mimeType });
      showToast(`Berkas "${res.fileName}" siap dikirim.`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Gagal mengunggah berkas.', true);
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const startVoiceRecording = async () => {
    if (!selectedRoomId || isRecording) return;
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      showToast('Perangkat atau browser Anda belum mendukung perekaman suara.', true);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const preferredTypes = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/webm', 'audio/mp4'];
      const mimeType = preferredTypes.find((t) => MediaRecorder.isTypeSupported(t)) || '';
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      recordChunksRef.current = [];
      recordCancelledRef.current = false;
      recordStartRef.current = Date.now();
      setRecordSeconds(0);

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) recordChunksRef.current.push(ev.data);
      };

      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        if (recordTimerRef.current) window.clearInterval(recordTimerRef.current);
        setIsRecording(false);
        if (recordCancelledRef.current || recordChunksRef.current.length === 0) return;

        const durationSec = Math.max(1, Math.round((Date.now() - recordStartRef.current) / 1000));
        const finalMime = recorder.mimeType || mimeType || 'audio/webm';
        const ext = finalMime.includes('ogg') ? 'ogg' : finalMime.includes('mp4') ? 'm4a' : 'webm';
        const blob = new Blob(recordChunksRef.current, { type: finalMime });
        const file = new File([blob], `pesan-suara-${Date.now()}.${ext}`, { type: finalMime.split(';')[0] });
        setUploading(true);
        try {
          const fd = new FormData();
          fd.append('file', file);
          const up = await apiPostFormData<{ fileId: string; fileName: string; mimeType: string }>(
            `/api/chat/rooms/${selectedRoomId}/upload`,
            fd
          );
          setPendingAttachment({
            fileId: up.fileId,
            fileName: up.fileName,
            mimeType: up.mimeType,
            isVoiceNote: true,
            durationSec,
          });
          showToast(`Pesan suara (${durationSec} detik) siap dikirim.`);
        } catch (err) {
          showToast(err instanceof Error ? err.message : 'Gagal mengunggah rekaman suara.', true);
        } finally {
          setUploading(false);
        }
      };

      mediaRecorderRef.current = recorder;
      recorder.start();
      setIsRecording(true);
      recordTimerRef.current = window.setInterval(() => {
        setRecordSeconds(Math.round((Date.now() - recordStartRef.current) / 1000));
      }, 400);
    } catch {
      showToast('Izin mikrofon ditolak atau tidak tersedia.', true);
    }
  };

  const stopVoiceRecording = (cancel = false) => {
    recordCancelledRef.current = cancel;
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
  };

  const handleSendMessage = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!activeRoom || (!draftBody.trim() && !pendingAttachment)) return;
    if (publishStatus === 'scheduled' && !scheduledFor) {
      showToast('Tentukan tanggal dan waktu terbit terjadwal (WIB).', true);
      return;
    }
    const msgType: 'text' | 'announcement' | 'attachment' | 'voice_note' = pendingAttachment?.isVoiceNote
      ? 'voice_note'
      : pendingAttachment
      ? 'attachment'
      : asAnnouncement
      ? 'announcement'
      : 'text';
    const bodyText =
      draftBody.trim() ||
      (pendingAttachment?.isVoiceNote
        ? `Pesan Suara (${pendingAttachment.durationSec || 1} detik)`
        : pendingAttachment?.fileName || 'Lampiran');
    const resolvedStatus: 'published' | 'draft' | 'scheduled' =
      activeRoom.roomKind === 'channel' ? publishStatus : publishStatus === 'scheduled' ? 'scheduled' : 'published';
    const payload = {
      body: bodyText,
      messageType: msgType,
      replyToMessageId: replyTo?.id || null,
      attachmentFileId: pendingAttachment?.fileId || null,
      attachmentName: pendingAttachment?.fileName || null,
      attachmentMime: pendingAttachment?.mimeType || null,
      mediaDurationSec: pendingAttachment?.durationSec || null,
      publishStatus: resolvedStatus,
      scheduledFor: resolvedStatus === 'scheduled' ? new Date(scheduledFor).toISOString() : null,
    };

    setSending(true);
    try {
      await apiPost(`/api/chat/rooms/${activeRoom.id}/messages`, payload);

      setDraftBody('');
      setReplyTo(null);
      setPendingAttachment(null);
      setAsAnnouncement(false);
      setPublishStatus('published');
      setScheduledFor('');
      setMentionQuery(null);
      await Promise.all([fetchRoomMessages(activeRoom.id), fetchRoomsAndDir()]);
      window.setTimeout(() => messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' }), 60);
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'Gagal mengirim pesan.';
      setFailedMessages((prev) => [
        ...prev,
        {
          localId: `fail-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          roomId: activeRoom.id,
          ...payload,
          errorMsg: errMsg,
          createdAt: new Date().toISOString(),
        },
      ]);
      setDraftBody('');
      setReplyTo(null);
      setPendingAttachment(null);
      setAsAnnouncement(false);
      setPublishStatus('published');
      setScheduledFor('');
      setMentionQuery(null);
      showToast(`${errMsg} Anda dapat mencoba Kirim Ulang dari gelembung pesan.`, true);
    } finally {
      setSending(false);
    }
  };

  const handleRetryFailedMessage = async (localId: string) => {
    const item = failedMessages.find((m) => m.localId === localId);
    if (!item) return;
    setFailedMessages((prev) => prev.map((m) => (m.localId === localId ? { ...m, retrying: true } : m)));
    try {
      await apiPost(`/api/chat/rooms/${item.roomId}/messages`, {
        body: item.body,
        messageType: item.messageType,
        replyToMessageId: item.replyToMessageId,
        attachmentFileId: item.attachmentFileId,
        attachmentName: item.attachmentName,
        attachmentMime: item.attachmentMime,
        mediaDurationSec: item.mediaDurationSec,
        publishStatus: item.publishStatus,
        scheduledFor: item.scheduledFor,
        ...(item.poll ? { poll: item.poll } : {}),
      });
      setFailedMessages((prev) => prev.filter((m) => m.localId !== localId));
      if (activeRoom?.id === item.roomId) {
        await Promise.all([fetchRoomMessages(item.roomId), fetchRoomsAndDir()]);
      }
      showToast('Pesan berhasil dikirim ulang.');
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'Masih gagal mengirim ulang pesan.';
      setFailedMessages((prev) =>
        prev.map((m) => (m.localId === localId ? { ...m, retrying: false, errorMsg: errMsg } : m))
      );
      showToast(errMsg, true);
    }
  };

  const handleSendPoll = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeRoom) return;
    const opts = pollOptions.map((o) => o.trim()).filter(Boolean);
    if (!pollQuestion.trim() || opts.length < 2) {
      showToast('Tulis pertanyaan dan minimal 2 pilihan jajak pendapat.', true);
      return;
    }
    const qText = pollQuestion.trim();
    try {
      await apiPost(`/api/chat/rooms/${activeRoom.id}/messages`, {
        messageType: 'poll',
        body: qText,
        poll: { question: qText, options: opts },
      });
      setPollOpen(false);
      setPollQuestion('');
      setPollOptions(['', '']);
      await Promise.all([fetchRoomMessages(activeRoom.id), fetchRoomsAndDir()]);
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'Gagal membuat jajak pendapat.';
      setFailedMessages((prev) => [
        ...prev,
        {
          localId: `fail-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          roomId: activeRoom.id,
          body: qText,
          messageType: 'poll',
          replyToMessageId: null,
          attachmentFileId: null,
          attachmentName: null,
          attachmentMime: null,
          mediaDurationSec: null,
          publishStatus: 'published',
          scheduledFor: null,
          poll: { question: qText, options: opts },
          errorMsg: errMsg,
          createdAt: new Date().toISOString(),
        },
      ]);
      setPollOpen(false);
      setPollQuestion('');
      setPollOptions(['', '']);
      showToast(`${errMsg} Anda dapat mengirim ulang dari antrean pesan gagal.`, true);
    }
  };

  const handleCreateRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreatingRoom(true);
    try {
      const res = await apiPost<{ ok: boolean; id: string }>('/api/chat/rooms', {
        name: newRoomName.trim(),
        description: newRoomDesc.trim(),
        roomKind: newRoomKind,
        roomType: newRoomType,
        isPrivate: newRoomPrivate,
        whoCanPost: newRoomKind === 'channel' || newRoomPostAdminsOnly ? 'admins' : 'all',
        joinApprovalRequired: newRoomApproval,
        scopeProvinceCode: newRoomProvince || null,
        communityId: newRoomCommunityId || null,
      });
      setCreateRoomOpen(false);
      setNewRoomName('');
      setNewRoomDesc('');
      await fetchRoomsAndDir();
      setSelectedRoomId(res.id);
      setMobileShowThread(true);
      showToast(newRoomKind === 'channel' ? 'Channel baru berhasil dibuat.' : 'Grup obrolan baru berhasil dibuat.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Gagal membuat ruang baru.', true);
    } finally {
      setCreatingRoom(false);
    }
  };

  const handleCreateCommunity = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiPost('/api/chat/communities', { name: commName.trim(), description: commDesc.trim() });
      setCreateCommOpen(false);
      setCommName('');
      setCommDesc('');
      await fetchRoomsAndDir();
      showToast('Komunitas baru dibuat.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Gagal membuat komunitas.', true);
    }
  };

  const handleStartDm = async (targetUserId: string) => {
    try {
      const res = await apiPost<{ room: ChatRoomSummary }>('/api/chat/dm', { targetUserId });
      setNewDmOpen(false);
      await fetchRoomsAndDir();
      setSelectedRoomId(res.room.id);
      setMobileShowThread(true);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Tidak dapat memulai obrolan pribadi.', true);
    }
  };

  const handleOpenDiscover = async () => {
    setDiscoverOpen(true);
    try {
      const res = await apiGet<{ channels: ChatRoomSummary[] }>('/api/chat/channels/discover');
      setDiscoverChannels(res.channels || []);
    } catch {
      // ignore
    }
  };

  const handleToggleFollow = async (ch: ChatRoomSummary) => {
    try {
      if (ch.isMember) {
        await apiDelete(`/api/chat/channels/${ch.id}/follow`);
        showToast(`Berhenti mengikuti ${ch.name}.`);
      } else {
        await apiPost(`/api/chat/channels/${ch.id}/follow`, {});
        showToast(`Berhasil mengikuti ${ch.name}.`);
      }
      await Promise.all([
        fetchRoomsAndDir(),
        apiGet<{ channels: ChatRoomSummary[] }>('/api/chat/channels/discover').then((d) => setDiscoverChannels(d.channels || [])).catch(() => {}),
      ]);
      if (activeRoom?.id === ch.id) await fetchRoomMessages(ch.id);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Gagal memperbarui status ikuti channel.', true);
    }
  };

  const handleSubmitForwardOrShare = async (e: React.FormEvent) => {
    e.preventDefault();
    if (forwardTargets.length === 0) return;
    try {
      if (shareChannelSource) {
        for (const trid of forwardTargets) {
          await apiPost(`/api/chat/channels/${shareChannelSource.channelId}/share`, {
            targetRoomId: trid,
            messageId: shareChannelSource.messageId || null,
            note: shareNote.trim(),
          });
        }
        showToast('Saluran / pembaruan berhasil dibagikan.');
      } else if (forwardMsg) {
        await apiPost(`/api/chat/messages/${forwardMsg.id}/forward`, {
          targetRoomIds: forwardTargets,
        });
        showToast(`Pesan diteruskan ke ${forwardTargets.length} ruang.`);
      }
      setForwardMsg(null);
      setShareChannelSource(null);
      setForwardTargets([]);
      setShareNote('');
      await fetchRoomsAndDir();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Gagal meneruskan atau membagikan konten.', true);
    }
  };

  const handleSaveEditMessage = async (msgId: string) => {
    if (!editingBody.trim()) return;
    try {
      await apiPatch(`/api/chat/messages/${msgId}`, { body: editingBody.trim() });
      setEditingMsgId(null);
      setEditingBody('');
      if (selectedRoomId) await fetchRoomMessages(selectedRoomId);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Gagal mengedit pesan.', true);
    }
  };

  return (
    <div className="space-y-3">
      <div className={mobileShowThread ? 'hidden lg:block' : ''}>
        <PageHeader
          title="Pusat Komunikasi & Obrolan Organisasi"
          description="Pesan pribadi (DM), grup koordinasi, komunitas, saluran resmi terverifikasi, catatan suara, jajak pendapat & tautan undangan."
          actions={
            <div className="flex flex-wrap items-center gap-1.5">
              <Button size="sm" variant="secondary" onClick={handleOpenDiscover}>
                <Compass className="w-3.5 h-3.5" />
                Jelajah Channel
              </Button>
              <Button size="sm" variant="secondary" onClick={() => setStarredOpen(true)}>
                <Star className="w-3.5 h-3.5" />
                Berbintang
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setPrivacyOpen(true)}>
                <SlidersHorizontal className="w-3.5 h-3.5" />
                Privasi DM
              </Button>
              {isElevatedMod && (
                <Button size="sm" variant="secondary" onClick={() => setAdminGovOpen(true)}>
                  <Shield className="w-3.5 h-3.5" />
                  Tata Kelola & Laporan
                </Button>
              )}
            </div>
          }
        />
      </div>

      {toast && (
        <div
          role="status"
          className={`px-3.5 py-2 rounded-xl border text-xs font-medium flex items-center justify-between gap-2 ${
            toast.isErr
              ? 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200'
              : 'bg-sky-50 dark:bg-sky-950/40 border-sky-200 dark:border-sky-800 text-[#0369A1] dark:text-sky-200'
          }`}
        >
          <span>{toast.msg}</span>
          <button type="button" onClick={() => setToast(null)} className="p-0.5">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Incoming Call Banner */}
      {activeCall && activeCall.status === 'ringing' && activeCall.initiatorUserId !== user?.id && (
        <div className="px-4 py-2.5 rounded-2xl border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2 font-semibold text-emerald-900 dark:text-emerald-200">
            <Phone className="w-4 h-4 animate-pulse" />
            <span>
              Panggilan {activeCall.callType === 'video' ? 'Video' : 'Suara'} masuk dari {activeCall.initiatorName} ({activeCall.roomName || 'Ruang'})
            </span>
          </div>
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              onClick={() => {
                setSelectedRoomId(activeCall.roomId);
                setMobileShowThread(true);
                setCallModalOpen(true);
              }}
            >
              Buka &amp; Jawab
            </Button>
            <Button
              size="sm"
              variant="danger"
              onClick={async () => {
                await apiPost(`/api/chat/calls/${activeCall.id}/respond`, { action: 'decline' }).catch(() => {});
                setActiveCall(null);
              }}
            >
              Tolak
            </Button>
          </div>
        </div>
      )}

      {/* Audience-Scoped Short Statuses & Call Readiness Bar */}
      <div className={`${mobileShowThread ? 'hidden lg:flex' : 'flex'} items-center justify-between gap-2 px-3 py-2 rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white/85 dark:bg-slate-900/85 overflow-x-auto`}>
        <div className="flex items-center gap-2 min-w-0">
          <Button size="sm" variant="secondary" onClick={() => setStatusComposerOpen(true)} className="shrink-0">
            <Plus className="w-3.5 h-3.5" />
            Status Singkat
          </Button>
          {statuses.length === 0 ? (
            <span className="text-[11px] text-slate-500 whitespace-nowrap">Belum ada pembaruan status singkat aktif.</span>
          ) : (
            <div className="flex items-center gap-1.5 overflow-x-auto">
              {statuses.map((st) => (
                <button
                  key={st.id}
                  type="button"
                  onClick={() => setActiveStatus(st)}
                  className={`px-2.5 py-1 rounded-xl border text-[11px] font-medium flex items-center gap-1.5 whitespace-nowrap transition-colors ${
                    !st.myViewed && st.userId !== user?.id
                      ? 'border-[#0284C7] bg-sky-50 dark:bg-sky-950/40 text-[#0369A1] dark:text-sky-200'
                      : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 text-slate-700 dark:text-slate-200'
                  }`}
                >
                  <span className="font-bold">{st.userName.split(' ')[0]}</span>
                  <span className="opacity-75 truncate max-w-[140px]">{st.textBody}</span>
                </button>
              ))}
            </div>
          )}
        </div>
        {callCapabilities && (
          <span
            className="hidden xl:inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 shrink-0"
            title={`${callCapabilities.p2pAudioVideoLabel} · ${callCapabilities.groupCallLabel}`}
          >
            <Phone className="w-3 h-3 text-[#0284C7]" />
            {callCapabilities.turnConfigured ? 'WebRTC TURN Aktif' : 'WebRTC P2P STUN'} · {callCapabilities.sfuConfigured ? 'SFU Grup Aktif' : 'SFU Grup Belum Diset'}
          </span>
        )}
      </div>

      {/* 3-Pane WhatsApp-inspired Shell */}
      <GlassCard
        className={`p-0 overflow-hidden border border-slate-200/90 dark:border-slate-800 flex ${
          mobileShowThread
            ? 'h-[calc(100dvh-10.5rem)] min-h-[420px] lg:h-[calc(100dvh-18.25rem)] lg:min-h-[430px]'
            : 'h-[calc(100dvh-13.5rem)] min-h-[460px] lg:h-[calc(100dvh-18.25rem)] lg:min-h-[430px]'
        }`}
      >
        {/* LEFT PANE: Conversations, Groups, Channels, Communities */}
        <section
          aria-label="Daftar Obrolan dan Saluran"
          className={`${mobileShowThread ? 'hidden lg:flex' : 'flex'} w-full lg:w-[290px] xl:w-[310px] shrink-0 flex-col border-r border-slate-200 dark:border-slate-800 bg-white/80 dark:bg-slate-900/80`}
        >
          <div className="p-3 border-b border-slate-200 dark:border-slate-800 space-y-2.5 shrink-0">
            <div className="flex items-center gap-1.5">
              <div className="relative flex-1 min-w-0">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  value={roomQuery}
                  onChange={(e) => setRoomQuery(e.target.value)}
                  placeholder="Cari obrolan, grup, channel..."
                  className="w-full pl-8 pr-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                />
              </div>
              <button
                type="button"
                onClick={() => setNewDmOpen(true)}
                title="Mulai DM 1-on-1 Baru"
                aria-label="Mulai DM Baru"
                className="p-2 rounded-xl bg-[#0284C7] text-white hover:bg-[#0369A1] shrink-0"
              >
                <MessageSquare className="w-3.5 h-3.5" />
              </button>
              {canCreateChannel && (
                <button
                  type="button"
                  onClick={() => setOrgGroupOpen(true)}
                  title="Buat Grup Organisasi / Angkatan"
                  aria-label="Buat Grup Organisasi / Angkatan"
                  className="p-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[#0284C7] hover:border-[#0284C7] shrink-0"
                >
                  <Building2 className="w-3.5 h-3.5" />
                </button>
              )}
              {canCreateGroup && (
                <button
                  type="button"
                  onClick={() => {
                    setNewRoomKind('group');
                    setCreateRoomOpen(true);
                  }}
                  title="Buat Grup atau Channel"
                  aria-label="Buat Grup atau Channel"
                  className="p-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:border-[#0284C7] shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1">
              {(
                [
                  ['all', 'Semua'],
                  ['dm', 'Pribadi'],
                  ['group', 'Grup'],
                  ['channel', 'Channel'],
                  ['communities', 'Komunitas'],
                  ['unread', 'Belum Dibaca'],
                  ['pinned', 'Disematkan'],
                  ['archived', 'Arsip'],
                ] as const
              ).map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setListFilter(k)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold whitespace-nowrap transition-colors ${
                    listFilter === k
                      ? 'bg-[#0284C7] text-white'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/70">
            {loadingRooms ? (
              <div className="p-4">
                <LoadingSkeleton rows={5} />
              </div>
            ) : listFilter === 'communities' ? (
              <div className="p-3 space-y-2.5">
                {canCreateChannel && (
                  <Button size="sm" variant="secondary" onClick={() => setCreateCommOpen(true)} className="w-full">
                    <Layers className="w-3.5 h-3.5" />
                    Buat Komunitas Baru
                  </Button>
                )}
                {communities.length === 0 ? (
                  <p className="text-xs text-slate-500 text-center py-6">Belum ada komunitas terbentuk.</p>
                ) : (
                  communities.map((comm) => (
                    <div key={comm.id} className="p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/40 space-y-2">
                      <div>
                        <p className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                          <Layers className="w-3.5 h-3.5 text-[#0284C7]" />
                          {comm.name}
                        </p>
                        {comm.description && <p className="text-[11px] text-slate-500 mt-0.5">{comm.description}</p>}
                      </div>
                      <div className="space-y-1 pl-2 border-l-2 border-sky-200 dark:border-sky-800">
                        {comm.rooms.map((sub) => (
                          <button
                            key={sub.id}
                            type="button"
                            onClick={() => {
                              setSelectedRoomId(sub.id);
                              setMobileShowThread(true);
                            }}
                            className="w-full text-left px-2 py-1.5 rounded-lg hover:bg-white dark:hover:bg-slate-800 flex items-center justify-between text-xs"
                          >
                            <span className="truncate font-medium flex items-center gap-1">
                              {sub.name}
                              {sub.isVerified && <BadgeCheck className="w-3 h-3 text-[#0284C7]" />}
                            </span>
                            {sub.unreadCount > 0 && (
                              <span className="px-1.5 py-0.5 rounded bg-[#0284C7] text-white text-[10px] font-bold tabular-nums">
                                {sub.unreadCount}
                              </span>
                            )}
                          </button>
                        ))}
                      </div>
                    </div>
                  ))
                )}
              </div>
            ) : filteredRooms.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">
                Tidak ada ruang komunikasi pada filter ini.
              </div>
            ) : (
              filteredRooms.map((r) => {
                const selected = r.id === selectedRoomId;
                return (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => {
                      setSelectedRoomId(r.id);
                      setMobileShowThread(true);
                    }}
                    className={`w-full text-left px-3.5 py-2.5 flex items-start gap-2.5 transition-colors ${
                      selected
                        ? 'bg-sky-50/90 dark:bg-sky-950/35 border-l-4 border-[#0284C7]'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                    }`}
                  >
                    <div className="w-10 h-10 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 flex items-center justify-center shrink-0 font-bold text-xs relative overflow-hidden">
                      {r.roomKind === 'dm' && r.dmPeer?.avatarFileId ? (
                        <img src={apiUrl(`/api/files/${r.dmPeer.avatarFileId}/preview`)} alt={r.name} className="w-full h-full object-cover" />
                      ) : r.roomKind !== 'dm' && r.avatarFileId ? (
                        <img src={apiUrl(`/api/files/${r.avatarFileId}/preview`)} alt={r.name} className="w-full h-full object-cover" />
                      ) : r.roomKind === 'channel' ? (
                        <Radio className="w-4 h-4 text-[#0284C7]" />
                      ) : r.roomKind === 'group' ? (
                        <Users className="w-4 h-4 text-slate-600 dark:text-slate-300" />
                      ) : (
                        (r.name || 'DM').slice(0, 2).toUpperCase()
                      )}
                      {r.isPrivate && (
                        <span className="absolute -bottom-0.5 -right-0.5 w-3.5 h-3.5 rounded-full bg-amber-500 text-white flex items-center justify-center">
                          <Lock className="w-2 h-2" />
                        </span>
                      )}
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-1.5">
                        <span className="text-xs font-bold text-slate-900 dark:text-white truncate flex items-center gap-1">
                          {r.name}
                          {r.isVerified && <BadgeCheck className="w-3.5 h-3.5 text-[#0284C7] shrink-0" />}
                        </span>
                        <span className="text-[10px] text-slate-400 shrink-0 tabular-nums">
                          {formatWibClock(r.lastMessage?.createdAt || r.updatedAt)}
                        </span>
                      </div>

                      <div className="flex items-center justify-between gap-2 mt-0.5">
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          {r.hidePreview && r.lastMessage
                            ? 'Pratinjau isi pesan disembunyikan'
                            : r.lastMessage
                            ? `${r.roomKind === 'dm' ? '' : `${r.lastMessage.senderName.split(' ')[0]}: `}${r.lastMessage.body}`
                            : r.description || 'Belum ada pesan'}
                        </p>
                        <div className="flex items-center gap-1 shrink-0">
                          {r.isPinnedByUser && <Pin className="w-3 h-3 text-slate-400" />}
                          {r.isMuted && <BellOff className="w-3 h-3 text-slate-400" />}
                          {(r.unreadCount > 0 || r.markedUnread) && (
                            <span className="min-w-[18px] h-[18px] px-1 rounded-md bg-[#0284C7] text-white text-[10px] font-bold flex items-center justify-center tabular-nums">
                              {r.unreadCount > 0 ? r.unreadCount : '•'}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </section>

        {/* CENTER PANE: Active Conversation Thread */}
        <section
          aria-label="Utas Percakapan Aktif"
          className={`${mobileShowThread ? 'flex' : 'hidden lg:flex'} flex-1 min-w-0 flex-col bg-slate-50/40 dark:bg-slate-950/30`}
        >
          {!activeRoom ? (
            <div className="flex-1 flex items-center justify-center p-8">
              <EmptyState
                title="Pilih Ruang atau Obrolan"
                description="Pilih percakapan pribadi, grup koordinasi, atau saluran resmi DPBI di panel kiri, atau mulai DM baru."
              />
            </div>
          ) : (
            <>
              {/* Conversation Header */}
              <header className="px-3.5 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-white/90 dark:bg-slate-900/90 flex items-center justify-between gap-2 shrink-0">
                <div className="flex items-center gap-2.5 min-w-0">
                  <button
                    type="button"
                    onClick={() => setMobileShowThread(false)}
                    aria-label="Kembali ke daftar obrolan"
                    className="lg:hidden p-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    <ArrowLeft className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setInfoDrawerOpen((v) => !v)}
                    className="flex items-center gap-2.5 min-w-0 text-left"
                  >
                    {(activeRoom.roomKind === 'dm' && activeRoom.dmPeer?.avatarFileId) || (activeRoom.roomKind !== 'dm' && activeRoom.avatarFileId) ? (
                      <img
                        src={apiUrl(`/api/files/${activeRoom.roomKind === 'dm' ? activeRoom.dmPeer?.avatarFileId : activeRoom.avatarFileId}/preview`)}
                        alt={activeRoom.name}
                        className="w-8 h-8 rounded-xl object-cover border border-slate-200 dark:border-slate-700 shrink-0"
                      />
                    ) : null}
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <h2 className="text-sm font-bold text-slate-900 dark:text-white truncate">{activeRoom.name}</h2>
                        {activeRoom.isVerified && (
                          <span className="inline-flex items-center gap-0.5 text-[10px] font-bold text-[#0284C7] shrink-0" title="Saluran Resmi Terverifikasi">
                            <BadgeCheck className="w-4 h-4" />
                          </span>
                        )}
                        {activeRoom.isPrivate && <Lock className="w-3.5 h-3.5 text-amber-600 shrink-0" />}
                      </div>
                      <p className="text-[11px] text-slate-500 truncate">
                        {typingUser ? (
                          <span className="text-[#0284C7] font-semibold">{typingUser} sedang mengetik...</span>
                        ) : activeRoom.roomKind === 'dm' ? (
                          activeRoom.dmPeer?.roleLabel || 'Obrolan Pribadi 1-on-1'
                        ) : activeRoom.roomKind === 'channel' ? (
                          `${activeRoom.followerCount} pengikut · /saluran/${activeRoom.slug}`
                        ) : (
                          `${activeRoom.memberCount > 0 ? `${activeRoom.memberCount} anggota` : 'Ruang terbuka'} · ${activeRoom.whoCanPost === 'admins' ? 'Hanya admin mengirim pesan' : 'Diskusi terbuka'}`
                        )}
                      </p>
                    </div>
                  </button>
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  {activeRoom.roomKind !== 'channel' && (
                    <>
                      <button
                        type="button"
                        onClick={() => setCallModalOpen(true)}
                        title={
                          activeRoom.roomKind === 'dm'
                            ? 'Panggilan Suara WebRTC (1-on-1)'
                            : callCapabilities?.sfuConfigured
                            ? 'Panggilan Suara Grup (SFU)'
                            : 'Info Kapasitas & Panggilan Suara Grup (Memerlukan SFU)'
                        }
                        aria-label="Panggilan Suara"
                        className="p-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        <Phone className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setCallModalOpen(true)}
                        title={
                          activeRoom.roomKind === 'dm'
                            ? 'Panggilan Video WebRTC (1-on-1)'
                            : callCapabilities?.sfuConfigured
                            ? 'Panggilan Video Grup (SFU)'
                            : 'Info Kapasitas & Panggilan Video Grup (Memerlukan SFU)'
                        }
                        aria-label="Panggilan Video"
                        className="p-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        <Video className="w-4 h-4" />
                      </button>
                    </>
                  )}
                  {activeRoom.roomKind === 'channel' && (
                    <>
                      <Button
                        size="sm"
                        variant={activeRoom.isMember ? 'secondary' : 'primary'}
                        onClick={() => handleToggleFollow(activeRoom)}
                      >
                        {activeRoom.isMember ? 'Mengikuti' : 'Ikuti'}
                      </Button>
                      <button
                        type="button"
                        onClick={() => {
                          setShareChannelSource({ channelId: activeRoom.id });
                          setForwardTargets([]);
                        }}
                        title="Bagikan Saluran ke DM / Grup"
                        aria-label="Bagikan Saluran"
                        className="p-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        <Share2 className="w-4 h-4" />
                      </button>
                    </>
                  )}
                  {(activeRoom.canPost || activeRoom.canModerate) && (
                    <button
                      type="button"
                      onClick={() => setShowScheduledUpdates((v) => !v)}
                      title="Lihat pesan terjadwal & draf"
                      aria-label="Lihat pesan terjadwal"
                      className={`p-2 rounded-lg ${showScheduledUpdates ? 'bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-200' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'}`}
                    >
                      <Clock className="w-4 h-4" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setInChatSearchOpen((v) => !v)}
                    title="Cari pesan dalam ruang"
                    aria-label="Cari pesan dalam ruang"
                    className={`p-2 rounded-lg ${inChatSearchOpen ? 'bg-sky-100 text-[#0284C7] dark:bg-sky-950/60' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'}`}
                  >
                    <Search className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await apiPost(`/api/chat/rooms/${activeRoom.id}/mute`, {});
                      await fetchRoomsAndDir();
                      await fetchRoomMessages(activeRoom.id);
                    }}
                    title={activeRoom.isMuted ? 'Bunyikan notifikasi ruang' : 'Bisukan notifikasi ruang'}
                    aria-label="Toggle bisukan ruang"
                    className={`p-2 rounded-lg ${activeRoom.isMuted ? 'text-amber-600 bg-amber-50 dark:bg-amber-950/30' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'}`}
                  >
                    <BellOff className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setInfoDrawerOpen((v) => !v)}
                    title="Info ruang, anggota, tautan undangan QR & media"
                    aria-label="Info Ruang"
                    className={`p-2 rounded-lg ${infoDrawerOpen ? 'bg-[#0284C7] text-white' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'}`}
                  >
                    <Info className="w-4 h-4" />
                  </button>
                </div>
              </header>

              {/* In-chat Search Strip */}
              {inChatSearchOpen && (
                <div className="px-3.5 py-2 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center gap-2">
                  <Search className="w-3.5 h-3.5 text-slate-400" />
                  <input
                    value={inChatQuery}
                    onChange={(e) => setInChatQuery(e.target.value)}
                    placeholder="Cari kata kunci atau pengirim di ruang ini..."
                    className="flex-1 text-xs bg-transparent outline-none"
                  />
                  {inChatQuery && (
                    <button type="button" onClick={() => setInChatQuery('')} className="text-[11px] text-[#0284C7] font-semibold">
                      Reset
                    </button>
                  )}
                </div>
              )}

              {/* Sticky Pinned Message Banner */}
              {pinnedMessages.length > 0 && (
                <div className="px-3.5 py-1.5 bg-amber-50/90 dark:bg-amber-950/40 border-b border-amber-200 dark:border-amber-900/50 flex items-center justify-between gap-2 text-xs shrink-0">
                  <div className="flex items-center gap-2 min-w-0">
                    <Pin className="w-3.5 h-3.5 text-amber-700 dark:text-amber-300 shrink-0" />
                    <span className="font-semibold text-amber-900 dark:text-amber-200 truncate">
                      {pinnedMessages[0].senderName}: {pinnedMessages[0].body}
                    </span>
                  </div>
                  {activeRoom.canModerate && (
                    <button
                      type="button"
                      onClick={async () => {
                        await apiPost(`/api/chat/messages/${pinnedMessages[0].id}/pin`, {});
                        await fetchRoomMessages(activeRoom.id);
                      }}
                      className="text-[11px] text-amber-800 dark:text-amber-300 font-semibold shrink-0 hover:underline"
                    >
                      Lepas
                    </button>
                  )}
                </div>
              )}

              {/* Suspended / Kicked Banner */}
              {activeRoom.suspendedAt && (
                <div className="px-3.5 py-2 bg-rose-50 dark:bg-rose-950/50 border-b border-rose-200 dark:border-rose-800 text-xs text-rose-800 dark:text-rose-200">
                  Ruang ini sedang ditangguhkan oleh administrator ({activeRoom.suspendedReason || 'Kebijakan tata kelola'}).
                </div>
              )}
              {activeRoom.memberStatus === 'kicked' && (
                <div className="px-3.5 py-2 bg-amber-50 dark:bg-amber-950/40 border-b border-amber-200 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200 flex items-center gap-2 shrink-0">
                  <Lock className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    Anda telah dikeluarkan dari grup ini{activeRoom.kickedAt ? ` (${formatWibDayTime(activeRoom.kickedAt)})` : ''}. Anda hanya dapat membaca riwayat pesan sebelum Anda dikeluarkan.
                  </span>
                </div>
              )}

              {/* Message Feed */}
              <div className="flex-1 overflow-y-auto px-3.5 py-4 space-y-3">
                {hasMore && oldestCursor && (
                  <div className="text-center">
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => fetchRoomMessages(activeRoom.id, { before: oldestCursor, appendOlder: true })}
                    >
                      Muat pesan lebih lama
                    </Button>
                  </div>
                )}

                {loadingMsgs && messages.length === 0 ? (
                  <LoadingSkeleton rows={4} />
                ) : messages.length === 0 ? (
                  <div className="py-12 text-center text-xs text-slate-500">
                    Belum ada percakapan di ruang ini. Mulai kirim pesan atau pengumuman.
                  </div>
                ) : (
                  messages.map((m) => {
                    if (m.messageType === 'system') {
                      return (
                        <div key={m.id} className="my-1 flex justify-center">
                          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-slate-100 dark:bg-slate-800/80 border border-slate-200/80 dark:border-slate-700 text-[11px] font-medium text-slate-600 dark:text-slate-300 text-center">
                            {m.body}
                            <span className="text-[10px] text-slate-400 tabular-nums">· {formatWibClock(m.createdAt)}</span>
                          </span>
                        </div>
                      );
                    }
                    const isMine = m.senderUserId === user?.id;
                    const isImage = m.attachmentMime?.startsWith('image/');
                    const isAudio = m.attachmentMime?.startsWith('audio/') || m.messageType === 'voice_note';
                    const isVideo = m.attachmentMime?.startsWith('video/');

                    return (
                      <div key={m.id} className={`flex flex-col ${isMine ? 'items-end' : 'items-start'}`}>
                        <div
                          className={`group max-w-[88%] sm:max-w-[74%] rounded-2xl px-3.5 py-2.5 border shadow-2xs space-y-1.5 ${
                            m.messageType === 'announcement'
                              ? 'bg-amber-50/90 dark:bg-amber-950/35 border-amber-300 dark:border-amber-800'
                              : isMine
                              ? 'bg-[#0284C7] text-white border-[#0284C7]'
                              : 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 border-slate-200 dark:border-slate-800'
                          }`}
                        >
                          {/* Sender Header */}
                          <div className="flex items-center justify-between gap-2 text-[11px]">
                            <span className={`font-bold truncate ${isMine && m.messageType !== 'announcement' ? 'text-sky-100' : 'text-[#0284C7] dark:text-sky-300'}`}>
                              {m.senderName}
                              <span className="font-normal opacity-80"> · {m.senderRoleLabel}</span>
                            </span>
                            {m.publishStatus !== 'published' && (
                              <Badge tone="amber">
                                {m.publishStatus === 'scheduled' ? `Terjadwal ${formatWibDayTime(m.scheduledFor)}` : 'Draft Channel'}
                              </Badge>
                            )}
                          </div>

                          {m.forwardedFromName && (
                            <p className={`text-[10px] italic flex items-center gap-1 ${isMine && m.messageType !== 'announcement' ? 'text-sky-100' : 'text-slate-500'}`}>
                              <Forward className="w-3 h-3" /> Diteruskan dari {m.forwardedFromName}
                            </p>
                          )}

                          {m.replyTo && (
                            <div className={`px-2.5 py-1.5 rounded-xl text-[11px] border-l-2 ${isMine && m.messageType !== 'announcement' ? 'bg-sky-700/50 border-white/70 text-sky-50' : 'bg-slate-100 dark:bg-slate-800 border-[#0284C7] text-slate-700 dark:text-slate-300'}`}>
                              <p className="font-bold">{m.replyTo.senderName}</p>
                              <p className="line-clamp-2 opacity-90">{m.replyTo.body}</p>
                            </div>
                          )}

                          {m.messageType === 'announcement' && (
                            <p className="text-[10px] font-bold uppercase tracking-wider text-amber-800 dark:text-amber-300 flex items-center gap-1">
                              <Megaphone className="w-3 h-3" /> Pengumuman Ruang
                            </p>
                          )}

                          {/* Edit inline mode or body */}
                          {editingMsgId === m.id ? (
                            <div className="space-y-1.5">
                              <textarea
                                rows={2}
                                value={editingBody}
                                onChange={(e) => setEditingBody(e.target.value)}
                                className="w-full px-2.5 py-1.5 rounded-lg bg-white text-slate-900 text-xs border border-slate-300"
                              />
                              <div className="flex gap-1.5">
                                <Button size="sm" onClick={() => handleSaveEditMessage(m.id)}>Simpan</Button>
                                <Button size="sm" variant="ghost" onClick={() => setEditingMsgId(null)}>Batal</Button>
                              </div>
                            </div>
                          ) : m.sharedAccessRestricted ? (
                            <div className="p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200 flex items-center gap-2">
                              <Lock className="w-4 h-4 shrink-0" />
                              <span>{m.body}</span>
                            </div>
                          ) : m.poll ? (
                            <div className="space-y-2 pt-0.5 min-w-[220px]">
                              <p className="text-xs font-bold">{m.poll.question}</p>
                              <div className="space-y-1.5">
                                {m.poll.options.map((opt) => {
                                  const pct = m.poll!.totalVotes > 0 ? Math.round((opt.votes / m.poll!.totalVotes) * 100) : 0;
                                  const picked = m.poll!.myVote === opt.index;
                                  return (
                                    <button
                                      key={opt.index}
                                      type="button"
                                      onClick={async () => {
                                        await apiPost(`/api/chat/messages/${m.id}/poll-vote`, { optionIdx: opt.index });
                                        await fetchRoomMessages(activeRoom.id);
                                      }}
                                      className={`w-full text-left p-2 rounded-xl border text-xs relative overflow-hidden transition-colors ${
                                        isMine
                                          ? 'bg-sky-700/40 border-white/40 text-white hover:bg-sky-700/60'
                                          : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 hover:border-[#0284C7]'
                                      }`}
                                    >
                                      <div className="flex items-center justify-between gap-2 relative z-10">
                                        <span className="font-semibold flex items-center gap-1.5">
                                          {picked && <Check className="w-3.5 h-3.5" />}
                                          {opt.label}
                                        </span>
                                        <span className="tabular-nums text-[11px] font-bold">{opt.votes} ({pct}%)</span>
                                      </div>
                                    </button>
                                  );
                                })}
                              </div>
                              <p className="text-[10px] opacity-80 tabular-nums">{m.poll.totalVotes} total suara</p>
                            </div>
                          ) : (
                            <p className="text-xs whitespace-pre-wrap break-words leading-relaxed">{m.body}</p>
                          )}

                          {m.locationLat != null && m.locationLng != null ? (
                            <div
                              className={`p-2.5 rounded-xl border text-[11px] space-y-1.5 ${
                                isMine && m.messageType !== 'announcement'
                                  ? 'bg-sky-700/40 border-white/30 text-white'
                                  : 'bg-emerald-50/70 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200'
                              }`}
                            >
                              <div className="flex items-start gap-2">
                                <MapPin className="w-4 h-4 shrink-0 mt-0.5" />
                                <div className="min-w-0 flex-1">
                                  <p className="font-bold truncate">{m.locationLabel || 'Lokasi Terbagi'}</p>
                                  <p className="font-mono text-[10px] opacity-90">
                                    {Number(m.locationLat).toFixed(6)}, {Number(m.locationLng).toFixed(6)}
                                  </p>
                                  {m.locationExpiresAt && (
                                    <p className="text-[10px] opacity-85 mt-0.5">
                                      Batas waktu berbagi: {formatWibDayTime(m.locationExpiresAt)}
                                    </p>
                                  )}
                                </div>
                              </div>
                              {isMine && (
                                <button
                                  type="button"
                                  onClick={async () => {
                                    await apiPost(`/api/chat/messages/${m.id}/stop-location`, {});
                                    await fetchRoomMessages(activeRoom.id);
                                    showToast('Berbagi lokasi dihentikan.');
                                  }}
                                  className="px-2 py-1 rounded-lg bg-white/20 hover:bg-white/30 text-[10px] font-bold"
                                >
                                  Hentikan Berbagi Lokasi
                                </button>
                              )}
                            </div>
                          ) : m.locationExpired ? (
                            <div className="p-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-100/80 dark:bg-slate-800/60 text-[11px] text-slate-500 flex items-center gap-1.5">
                              <MapPin className="w-3.5 h-3.5" /> Berbagi lokasi telah berakhir / dihentikan.
                            </div>
                          ) : null}

                          {m.evidenceHold && (
                            <div
                              title={m.evidenceHoldReason || 'Penahanan Bukti Resmi'}
                              className="px-2 py-1 rounded-lg bg-amber-100/90 dark:bg-amber-950/50 border border-amber-300 dark:border-amber-800 text-[10px] font-bold text-amber-900 dark:text-amber-200 flex items-center gap-1.5"
                            >
                              <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                              <span>Penahanan Bukti Resmi ({m.evidenceHoldReason || 'Pemeriksaan Aktif'}) — Tidak dapat dihapus timer/pengirim</span>
                            </div>
                          )}

                          {!m.evidenceHold && m.expiresAt && (
                            <p className={`text-[10px] flex items-center gap-1 ${isMine && m.messageType !== 'announcement' ? 'text-sky-100' : 'text-slate-400'}`}>
                              <Clock className="w-3 h-3" /> Pesan sementara kedaluwarsa: {formatWibDayTime(m.expiresAt)}
                            </p>
                          )}

                          {/* Attachments: Image, Video, Voice Note Audio, Document */}
                          {m.attachmentFileId && !m.sharedAccessRestricted && (
                            <div className="pt-1">
                              {isImage ? (
                                <a href={apiUrl(`/api/files/${m.attachmentFileId}/preview`)} target="_blank" rel="noreferrer">
                                  <img
                                    src={apiUrl(`/api/files/${m.attachmentFileId}/preview`)}
                                    alt={m.attachmentName || 'Lampiran Gambar'}
                                    className="max-h-60 rounded-xl border border-black/10 object-contain bg-black/5"
                                  />
                                </a>
                              ) : isVideo ? (
                                <video
                                  controls
                                  preload="metadata"
                                  src={apiUrl(`/api/files/${m.attachmentFileId}/preview`)}
                                  className="max-h-60 w-full rounded-xl border border-black/10 bg-black"
                                />
                              ) : isAudio ? (
                                <div className={`p-2 rounded-xl border ${isMine ? 'bg-sky-700/40 border-white/30' : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700'} space-y-1`}>
                                  <audio controls preload="metadata" src={apiUrl(`/api/files/${m.attachmentFileId}/preview`)} className="h-8 max-w-full" />
                                  {m.mediaDurationSec && (
                                    <p className="text-[10px] opacity-80 tabular-nums">Durasi: {m.mediaDurationSec} detik</p>
                                  )}
                                </div>
                              ) : (
                                <a
                                  href={apiUrl(`/api/files/${m.attachmentFileId}/download`)}
                                  className={`inline-flex items-center gap-2 px-3 py-2 rounded-xl border text-xs font-medium ${
                                    isMine
                                      ? 'bg-sky-700/50 border-white/30 text-white hover:bg-sky-700/70'
                                      : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100 hover:border-[#0284C7]'
                                  }`}
                                >
                                  <FileText className="w-4 h-4 shrink-0" />
                                  <span className="truncate max-w-[200px]">{m.attachmentName || 'Unduh Dokumen'}</span>
                                  <Download className="w-3.5 h-3.5 shrink-0" />
                                </a>
                              )}
                            </div>
                          )}

                          {/* Publish scheduled/draft message immediately */}
                          {m.publishStatus !== 'published' && (activeRoom.canModerate || isMine) && (
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={async () => {
                                await apiPost(`/api/chat/messages/${m.id}/publish`, {});
                                await fetchRoomMessages(activeRoom.id);
                                showToast('Pesan terjadwal berhasil diterbitkan.');
                              }}
                            >
                              Terbitkan Sekarang
                            </Button>
                          )}

                          {/* Reactions */}
                          {m.reactions.length > 0 && (
                            <div className="flex flex-wrap gap-1 pt-0.5">
                              {m.reactions.map((rx) => (
                                <button
                                  key={rx.emoji}
                                  type="button"
                                  onClick={async () => {
                                    await apiPost(`/api/chat/messages/${m.id}/react`, { emoji: rx.emoji });
                                    await fetchRoomMessages(activeRoom.id);
                                  }}
                                  className={`px-1.5 py-0.5 rounded-lg text-[11px] border tabular-nums ${
                                    rx.mine
                                      ? 'bg-amber-100 text-amber-900 border-amber-300 dark:bg-amber-900/60 dark:text-amber-200'
                                      : 'bg-white/80 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:border-slate-700'
                                  }`}
                                >
                                  {rx.emoji} {rx.count}
                                </button>
                              ))}
                            </div>
                          )}

                          {/* Timestamp + Edited + DB Checkmarks */}
                          <div className={`flex items-center justify-end gap-1.5 text-[10px] ${isMine && m.messageType !== 'announcement' ? 'text-sky-100' : 'text-slate-400'}`}>
                            {m.isStarred && <Star className="w-3 h-3 text-amber-400 fill-amber-400" />}
                            {m.isPinned && <Pin className="w-3 h-3" />}
                            {m.isEdited && (
                              <button
                                type="button"
                                onClick={() => setEditHistoryMsgId(m.id)}
                                title="Lihat riwayat suntingan pesan"
                                className="inline-flex items-center gap-0.5 underline decoration-dotted hover:opacity-100"
                              >
                                <History className="w-2.5 h-2.5" />
                                (diedit)
                              </button>
                            )}
                            <span className="tabular-nums">{formatWibClock(m.createdAt)} WIB</span>
                            {isMine && (
                              m.deliveryStatus === 'read' ? (
                                <CheckCheck className="w-3.5 h-3.5 text-sky-200" aria-label="Dibaca" />
                              ) : m.deliveryStatus === 'delivered' ? (
                                <CheckCheck className="w-3.5 h-3.5 opacity-70" aria-label="Terkirim ke perangkat" />
                              ) : (
                                <Check className="w-3.5 h-3.5 opacity-70" aria-label="Terkirim" />
                              )
                            )}
                          </div>
                        </div>

                        {/* Message Action Bar */}
                        <div className="flex flex-wrap items-center gap-1 mt-1 opacity-75 hover:opacity-100 transition-opacity px-1">
                          {QUICK_EMOJIS.slice(0, 4).map((em) => (
                            <button
                              key={em}
                              type="button"
                              onClick={async () => {
                                await apiPost(`/api/chat/messages/${m.id}/react`, { emoji: em });
                                await fetchRoomMessages(activeRoom.id);
                              }}
                              className="text-xs px-1 py-0.5 rounded hover:bg-slate-200/70 dark:hover:bg-slate-800"
                              title={`Reaksi ${em}`}
                            >
                              {em}
                            </button>
                          ))}
                          <button
                            type="button"
                            onClick={() => setReplyTo(m)}
                            title="Balas"
                            className="p-1 rounded text-slate-500 hover:text-[#0284C7] hover:bg-slate-200/60 dark:hover:bg-slate-800"
                          >
                            <Reply className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              await apiPost(`/api/chat/messages/${m.id}/star`, {});
                              await fetchRoomMessages(activeRoom.id);
                            }}
                            title={m.isStarred ? 'Hapus Bintang' : 'Beri Bintang'}
                            className={`p-1 rounded hover:bg-slate-200/60 dark:hover:bg-slate-800 ${m.isStarred ? 'text-amber-500' : 'text-slate-500'}`}
                          >
                            <Star className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              if (activeRoom.roomKind === 'channel') {
                                setShareChannelSource({ channelId: activeRoom.id, messageId: m.id });
                              } else {
                                setForwardMsg(m);
                              }
                              setForwardTargets([]);
                            }}
                            title="Teruskan / Bagikan"
                            className="p-1 rounded text-slate-500 hover:text-[#0284C7] hover:bg-slate-200/60 dark:hover:bg-slate-800"
                          >
                            <Forward className="w-3 h-3" />
                          </button>
                          {(activeRoom.canModerate || activeRoom.roomKind === 'dm') && (
                            <button
                              type="button"
                              onClick={async () => {
                                await apiPost(`/api/chat/messages/${m.id}/pin`, {});
                                await fetchRoomMessages(activeRoom.id);
                              }}
                              title={m.isPinned ? 'Lepas Semat' : 'Sematkan'}
                              className="p-1 rounded text-slate-500 hover:text-amber-600 hover:bg-slate-200/60 dark:hover:bg-slate-800"
                            >
                              <Pin className="w-3 h-3" />
                            </button>
                          )}
                          {isMine && !m.poll && (
                            <button
                              type="button"
                              onClick={() => {
                                setEditingMsgId(m.id);
                                setEditingBody(m.body);
                              }}
                              title="Edit Pesan"
                              className="p-1 rounded text-slate-500 hover:text-[#0284C7] hover:bg-slate-200/60 dark:hover:bg-slate-800"
                            >
                              <Edit3 className="w-3 h-3" />
                            </button>
                          )}
                          {(isMine || activeRoom.canModerate) && !m.evidenceHold && (
                            <button
                              type="button"
                              onClick={async () => {
                                try {
                                  await apiDelete(`/api/chat/messages/${m.id}`);
                                  await fetchRoomMessages(activeRoom.id);
                                } catch (err) {
                                  showToast(err instanceof Error ? err.message : 'Gagal menghapus pesan.', true);
                                }
                              }}
                              title="Hapus Pesan"
                              className="p-1 rounded text-slate-500 hover:text-rose-600 hover:bg-slate-200/60 dark:hover:bg-slate-800"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          )}
                          {isElevatedMod && activeRoom.roomKind !== 'dm' && (
                            <button
                              type="button"
                              onClick={async () => {
                                try {
                                  const res = await apiPost<{ evidenceHold: boolean }>(`/api/chat/messages/${m.id}/evidence-hold`, {
                                    hold: !m.evidenceHold,
                                  });
                                  await fetchRoomMessages(activeRoom.id);
                                  showToast(res.evidenceHold ? 'Penahanan bukti resmi diaktifkan pada pesan ini.' : 'Penahanan bukti resmi dilepas.');
                                } catch (err) {
                                  showToast(err instanceof Error ? err.message : 'Gagal memperbarui status bukti.', true);
                                }
                              }}
                              title={m.evidenceHold ? 'Lepas Penahanan Bukti Resmi' : 'Tahan Sebagai Bukti Resmi (Evidence Hold)'}
                              className={`p-1 rounded hover:bg-slate-200/60 dark:hover:bg-slate-800 ${m.evidenceHold ? 'text-amber-600' : 'text-slate-500 hover:text-amber-600'}`}
                            >
                              <ShieldAlert className="w-3 h-3" />
                            </button>
                          )}
                          {!isMine && (
                            <button
                              type="button"
                              onClick={() => {
                                setReportTargetMsg(m);
                                setReportReason('');
                              }}
                              title="Laporkan Pesan"
                              className="p-1 rounded text-slate-500 hover:text-rose-600 hover:bg-slate-200/60 dark:hover:bg-slate-800"
                            >
                              <Flag className="w-3 h-3" />
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
                {failedMessages
                  .filter((fm) => fm.roomId === activeRoom.id)
                  .map((fm) => (
                    <div key={fm.localId} className="flex flex-col items-end">
                      <div className="max-w-[88%] sm:max-w-[74%] rounded-2xl px-3.5 py-2.5 border border-rose-300 dark:border-rose-800 bg-rose-50/90 dark:bg-rose-950/40 text-rose-900 dark:text-rose-100 space-y-1.5 shadow-2xs">
                        <div className="flex items-center justify-between gap-2 text-[10px] font-bold text-rose-700 dark:text-rose-300">
                          <span>Gagal Terkirim · {formatWibClock(fm.createdAt)} WIB</span>
                        </div>
                        <p className="text-xs whitespace-pre-wrap break-words">{fm.body}</p>
                        <p className="text-[11px] text-rose-700 dark:text-rose-300">{fm.errorMsg}</p>
                        <div className="flex items-center justify-end gap-1.5 pt-0.5">
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={fm.retrying}
                            onClick={() => setFailedMessages((prev) => prev.filter((x) => x.localId !== fm.localId))}
                          >
                            Batalkan
                          </Button>
                          <Button
                            size="sm"
                            loading={Boolean(fm.retrying)}
                            onClick={() => void handleRetryFailedMessage(fm.localId)}
                          >
                            Kirim Ulang
                          </Button>
                        </div>
                      </div>
                    </div>
                  ))}
                <div ref={messagesEndRef} />
              </div>

              {/* Composer Area */}
              <footer className="p-3 border-t border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 space-y-2 shrink-0 relative">
                {!activeRoom.canPost ? (
                  <p className="text-xs text-center text-slate-500 py-1.5">
                    {activeRoom.memberStatus === 'kicked'
                      ? 'Anda telah dikeluarkan dari grup ini — mode baca saja (riwayat sebelum dikeluarkan).'
                      : activeRoom.dmPeer?.blockedByMe || activeRoom.dmPeer?.blockedMe
                      ? 'Percakapan pribadi ini tidak aktif karena pembatasan blokir.'
                      : activeRoom.roomKind === 'channel'
                      ? 'Saluran resmi bersifat satu arah — hanya admin saluran yang dapat menerbitkan pembaruan.'
                      : 'Hanya admin dan moderator yang dapat mengirim pesan di ruang ini.'}
                  </p>
                ) : (
                  <>
                    {/* @Mention Autocomplete */}
                    {mentionCandidates.length > 0 && (
                      <div className="absolute bottom-full left-3 mb-1 w-64 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-lg p-1.5 z-30">
                        <p className="px-2 py-1 text-[10px] font-bold uppercase text-slate-400">Sebut Anggota</p>
                        {mentionCandidates.map((mc) => (
                          <button
                            key={mc.userId}
                            type="button"
                            onClick={() => insertMention(mc.fullName)}
                            className="w-full text-left px-2 py-1.5 rounded-lg hover:bg-sky-50 dark:hover:bg-slate-800 text-xs flex items-center justify-between gap-2"
                          >
                            <span className="font-semibold truncate">{mc.fullName}</span>
                            <span className="text-[10px] text-slate-400">{mc.roleLabel}</span>
                          </button>
                        ))}
                      </div>
                    )}

                    {/* Reply Preview */}
                    {replyTo && (
                      <div className="px-3 py-1.5 rounded-xl bg-sky-50 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-800 flex items-center justify-between gap-2 text-xs">
                        <div className="min-w-0">
                          <p className="font-bold text-[#0284C7]">Membalas {replyTo.senderName}</p>
                          <p className="text-[11px] text-slate-600 dark:text-slate-300 truncate">{replyTo.body}</p>
                        </div>
                        <button type="button" onClick={() => setReplyTo(null)} className="p-1 text-slate-500">
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}

                    {/* Pending Attachment / Voice Note */}
                    {pendingAttachment && (
                      <div className="px-3 py-1.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 flex items-center justify-between gap-2 text-xs">
                        <span className="truncate font-medium text-emerald-800 dark:text-emerald-200">
                          {pendingAttachment.isVoiceNote
                            ? `Pesan Suara siap dikirim (${pendingAttachment.durationSec || 1} detik)`
                            : `Lampiran: ${pendingAttachment.fileName}`}
                        </span>
                        <button type="button" onClick={() => setPendingAttachment(null)} className="p-1 text-rose-600">
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}

                    {/* Draft / schedule options (channels + groups + DMs when scheduler active) */}
                    {activeRoom.canPost && (
                      <div className="flex flex-wrap items-center gap-2 text-[11px]">
                        <span className="font-semibold text-slate-500">Pengiriman:</span>
                        <select
                          value={publishStatus}
                          onChange={(e) => setPublishStatus(e.target.value as 'published' | 'draft' | 'scheduled')}
                          className="px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                        >
                          <option value="published">Kirim / Terbitkan Langsung</option>
                          {activeRoom.roomKind === 'channel' && <option value="draft">Simpan sebagai Draft</option>}
                          <option value="scheduled">Jadwalkan Kirim (WIB)</option>
                        </select>
                        {publishStatus === 'scheduled' && (
                          <input
                            type="datetime-local"
                            value={scheduledFor}
                            onChange={(e) => setScheduledFor(e.target.value)}
                            className="px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                          />
                        )}
                      </div>
                    )}

                    {isRecording ? (
                      <div className="flex items-center justify-between gap-3 px-3.5 py-2 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800">
                        <div className="flex items-center gap-2 text-xs font-bold text-rose-700 dark:text-rose-300">
                          <span className="w-2.5 h-2.5 rounded-full bg-rose-600 animate-pulse" />
                          Merekam Catatan Suara... <span className="tabular-nums">{recordSeconds}d</span>
                        </div>
                        <div className="flex items-center gap-2">
                          <Button size="sm" variant="ghost" onClick={() => stopVoiceRecording(true)}>
                            Batal
                          </Button>
                          <Button size="sm" variant="danger" onClick={() => stopVoiceRecording(false)}>
                            <Square className="w-3 h-3" />
                            Selesai Rekam
                          </Button>
                        </div>
                      </div>
                    ) : (
                      <form onSubmit={handleSendMessage} className="flex items-end gap-1.5">
                        <input
                          ref={fileInputRef}
                          type="file"
                          onChange={handleFilePick}
                          accept="image/*,application/pdf,.docx,.xlsx,.pptx,video/mp4,video/webm,audio/*"
                          className="hidden"
                        />
                        <button
                          type="button"
                          disabled={uploading}
                          onClick={() => fileInputRef.current?.click()}
                          title="Lampirkan foto, dokumen, atau video"
                          aria-label="Lampirkan berkas"
                          className="p-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-[#0284C7] shrink-0"
                        >
                          <Paperclip className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          disabled={uploading}
                          onClick={startVoiceRecording}
                          title="Rekam Catatan Suara"
                          aria-label="Rekam Catatan Suara"
                          className="p-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-[#0284C7] shrink-0"
                        >
                          <Mic className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setPollOpen(true)}
                          title="Buat Jajak Pendapat (Poll)"
                          aria-label="Buat Jajak Pendapat"
                          className="p-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-[#0284C7] shrink-0"
                        >
                          <BarChart2 className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setLocationModalOpen(true)}
                          title="Bagikan Lokasi (Dengan Persetujuan)"
                          aria-label="Bagikan Lokasi"
                          className="p-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-[#0284C7] shrink-0"
                        >
                          <MapPin className="w-4 h-4" />
                        </button>
                        {activeRoom.canModerate && activeRoom.roomKind === 'group' && (
                          <button
                            type="button"
                            onClick={() => setAsAnnouncement((v) => !v)}
                            title="Tandai sebagai Pengumuman Ruang"
                            aria-label="Tandai sebagai Pengumuman"
                            className={`p-2.5 rounded-xl border shrink-0 ${
                              asAnnouncement
                                ? 'bg-amber-100 border-amber-400 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200'
                                : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                            }`}
                          >
                            <Megaphone className="w-4 h-4" />
                          </button>
                        )}
                        <textarea
                          rows={1}
                          value={draftBody}
                          onChange={(e) => handleDraftChange(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && !e.shiftKey) {
                              e.preventDefault();
                              void handleSendMessage();
                            }
                          }}
                          placeholder="Ketik pesan... gunakan @ untuk menyebut anggota"
                          className="flex-1 min-w-0 px-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs resize-none max-h-28"
                        />
                        <Button type="submit" loading={sending || uploading} className="shrink-0">
                          <Send className="w-3.5 h-3.5" />
                          Kirim
                        </Button>
                      </form>
                    )}
                  </>
                )}
              </footer>
            </>
          )}
        </section>

        {/* RIGHT PANE: Contextual Info, Members, QR Invites, Join Requests, Shared Media */}
        {activeRoom && infoDrawerOpen && (
          <div className="fixed inset-0 z-40 lg:static lg:inset-auto lg:w-[290px] xl:w-[310px] shrink-0 bg-white dark:bg-slate-900 lg:bg-transparent">
            <RoomInfoDrawer
              room={activeRoom}
              members={members}
              currentUserId={user?.id || ''}
              directoryUsers={directoryUsers}
              communities={communities}
              onClose={() => setInfoDrawerOpen(false)}
              onRoomUpdated={async () => {
                await Promise.all([fetchRoomsAndDir(), fetchRoomMessages(activeRoom.id)]);
              }}
              onToast={showToast}
              onLeaveRoom={async () => {
                if (!user) return;
                await apiDelete(`/api/chat/rooms/${activeRoom.id}/members/${user.id}`);
                setInfoDrawerOpen(false);
                setSelectedRoomId('');
                await fetchRoomsAndDir();
                showToast('Anda keluar dari grup.');
              }}
              onRoomDeleted={async () => {
                setInfoDrawerOpen(false);
                setSelectedRoomId('');
                setMobileShowThread(false);
                await fetchRoomsAndDir();
              }}
            />
          </div>
        )}
      </GlassCard>

      {/* Modals */}
      <NewDmModal open={newDmOpen} onClose={() => setNewDmOpen(false)} users={directoryUsers} onSelectUser={handleStartDm} />
      <DiscoverChannelsModal
        open={discoverOpen}
        onClose={() => setDiscoverOpen(false)}
        channels={discoverChannels}
        onOpenChannel={(ch) => {
          setDiscoverOpen(false);
          setSelectedRoomId(ch.id);
          setMobileShowThread(true);
        }}
        onFollowToggle={handleToggleFollow}
      />
      <PrivacySettingsModal
        open={privacyOpen}
        onClose={() => setPrivacyOpen(false)}
        onSaved={() => void fetchRoomsAndDir()}
        onToast={showToast}
      />
      <StarredMessagesModal
        open={starredOpen}
        onClose={() => setStarredOpen(false)}
        onJumpRoom={(rid) => {
          setSelectedRoomId(rid);
          setMobileShowThread(true);
        }}
      />
      {isElevatedMod && (
        <AdminCommsGovernanceModal
          open={adminGovOpen}
          onClose={() => setAdminGovOpen(false)}
          isSuperAdmin={user?.role === 'super_admin'}
          onRefreshRooms={async () => {
            await fetchRoomsAndDir();
            if (selectedRoomId) await fetchRoomMessages(selectedRoomId);
          }}
          onToast={showToast}
        />
      )}

      {/* Create Group / Channel Modal */}
      <Modal open={createRoomOpen} onClose={() => setCreateRoomOpen(false)} title="Buat Grup atau Saluran Baru" maxWidth="max-w-lg">
        <form onSubmit={handleCreateRoom} className="space-y-3">
          {canCreateChannel && (
            <div className="flex gap-2">
              <Button type="button" size="sm" variant={newRoomKind === 'group' ? 'primary' : 'secondary'} onClick={() => setNewRoomKind('group')} className="flex-1">
                Grup Diskusi
              </Button>
              <Button type="button" size="sm" variant={newRoomKind === 'channel' ? 'primary' : 'secondary'} onClick={() => setNewRoomKind('channel')} className="flex-1">
                Saluran (Channel)
              </Button>
            </div>
          )}
          <label className="block text-xs font-semibold">
            Nama {newRoomKind === 'channel' ? 'Channel' : 'Grup'} *
            <input required minLength={3} value={newRoomName} onChange={(e) => setNewRoomName(e.target.value)} className="mt-1 w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" />
          </label>
          <label className="block text-xs font-semibold">
            Deskripsi
            <textarea rows={2} value={newRoomDesc} onChange={(e) => setNewRoomDesc(e.target.value)} className="mt-1 w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" />
          </label>
          {newRoomKind === 'group' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <label className="block text-xs font-semibold">
                Jenis Ruang
                <select value={newRoomType} onChange={(e) => setNewRoomType(e.target.value)} className="mt-1 w-full px-2.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs">
                  <option value="kegiatan">Grup Kegiatan</option>
                  <option value="program">Grup Program</option>
                  <option value="bidang">Grup Bidang</option>
                  <option value="wilayah">Grup Wilayah</option>
                </select>
              </label>
              <label className="block text-xs font-semibold">
                Cakupan Provinsi (Opsional)
                <select value={newRoomProvince} onChange={(e) => setNewRoomProvince(e.target.value)} className="mt-1 w-full px-2.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs">
                  <option value="">Lintas Wilayah / Nasional</option>
                  {INDONESIA_PROVINCES.map((p) => (
                    <option key={p.code} value={p.code}>{p.name}</option>
                  ))}
                </select>
              </label>
            </div>
          )}
          {communities.length > 0 && (
            <label className="block text-xs font-semibold">
              Hubungkan ke Komunitas (Opsional)
              <select value={newRoomCommunityId} onChange={(e) => setNewRoomCommunityId(e.target.value)} className="mt-1 w-full px-2.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs">
                <option value="">Tanpa Komunitas Induk</option>
                {communities.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </label>
          )}
          <div className="space-y-1.5 pt-1 text-xs">
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={newRoomPrivate} onChange={(e) => setNewRoomPrivate(e.target.checked)} />
              Jadikan ruang privat (tertutup, hanya via undangan/anggota)
            </label>
            {newRoomKind === 'group' && (
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={newRoomPostAdminsOnly} onChange={(e) => setNewRoomPostAdminsOnly(e.target.checked)} />
                Hanya admin grup yang boleh mengirim pesan
              </label>
            )}
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={newRoomApproval} onChange={(e) => setNewRoomApproval(e.target.checked)} />
              Wajib persetujuan admin saat bergabung via tautan undangan
            </label>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" onClick={() => setCreateRoomOpen(false)}>Batal</Button>
            <Button type="submit" loading={creatingRoom}>Buat Sekarang</Button>
          </div>
        </form>
      </Modal>

      {/* Create Community Modal */}
      <Modal open={createCommOpen} onClose={() => setCreateCommOpen(false)} title="Buat Komunitas Organisasi" maxWidth="max-w-md">
        <form onSubmit={handleCreateCommunity} className="space-y-3">
          <label className="block text-xs font-semibold">
            Nama Komunitas *
            <input required minLength={3} value={commName} onChange={(e) => setCommName(e.target.value)} className="mt-1 w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" />
          </label>
          <label className="block text-xs font-semibold">
            Deskripsi Komunitas
            <textarea rows={3} value={commDesc} onChange={(e) => setCommDesc(e.target.value)} className="mt-1 w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" />
          </label>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setCreateCommOpen(false)}>Batal</Button>
            <Button type="submit">Simpan Komunitas</Button>
          </div>
        </form>
      </Modal>

      {/* Poll Composer Modal */}
      <Modal open={pollOpen} onClose={() => setPollOpen(false)} title="Buat Jajak Pendapat (Poll)" maxWidth="max-w-md">
        <form onSubmit={handleSendPoll} className="space-y-3">
          <label className="block text-xs font-semibold">
            Pertanyaan Jajak Pendapat *
            <input required value={pollQuestion} onChange={(e) => setPollQuestion(e.target.value)} placeholder="Contoh: Kapan jadwal rapat koordinasi terbaik?" className="mt-1 w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" />
          </label>
          <div className="space-y-2">
            <p className="text-xs font-semibold">Pilihan Jawaban</p>
            {pollOptions.map((opt, idx) => (
              <div key={idx} className="flex gap-1.5">
                <input
                  required
                  value={opt}
                  onChange={(e) => setPollOptions((prev) => prev.map((x, i) => (i === idx ? e.target.value : x)))}
                  placeholder={`Pilihan ${idx + 1}`}
                  className="flex-1 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                />
                {pollOptions.length > 2 && (
                  <button
                    type="button"
                    onClick={() => setPollOptions((prev) => prev.filter((_, i) => i !== idx))}
                    className="p-1.5 text-rose-600"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            ))}
            {pollOptions.length < 6 && (
              <Button type="button" size="sm" variant="ghost" onClick={() => setPollOptions((prev) => [...prev, ''])}>
                + Tambah Pilihan
              </Button>
            )}
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setPollOpen(false)}>Batal</Button>
            <Button type="submit">Kirim Jajak Pendapat</Button>
          </div>
        </form>
      </Modal>

      {/* Forward / Share Channel Modal */}
      <Modal
        open={Boolean(forwardMsg || shareChannelSource)}
        onClose={() => {
          setForwardMsg(null);
          setShareChannelSource(null);
        }}
        title={shareChannelSource ? 'Bagikan Saluran ke DM / Grup' : 'Teruskan Pesan'}
        maxWidth="max-w-md"
      >
        <form onSubmit={handleSubmitForwardOrShare} className="space-y-3">
          {shareChannelSource && (
            <label className="block text-xs font-semibold">
              Catatan Pengantar (Opsional)
              <input value={shareNote} onChange={(e) => setShareNote(e.target.value)} className="mt-1 w-full px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" />
            </label>
          )}
          <div className="max-h-60 overflow-y-auto space-y-1">
            {rooms.filter((r) => r.canPost && r.id !== activeRoom?.id).map((r) => {
              const checked = forwardTargets.includes(r.id);
              return (
                <label key={r.id} className="flex items-center gap-2 p-2 rounded-xl border border-slate-200 dark:border-slate-800 text-xs cursor-pointer">
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={(e) =>
                      setForwardTargets((prev) => (e.target.checked ? [...prev, r.id] : prev.filter((x) => x !== r.id)))
                    }
                  />
                  <span className="truncate font-semibold">{r.name}</span>
                  {r.isPrivate && <Lock className="w-3 h-3 text-amber-600 shrink-0" />}
                </label>
              );
            })}
          </div>
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                setForwardMsg(null);
                setShareChannelSource(null);
              }}
            >
              Batal
            </Button>
            <Button type="submit" disabled={forwardTargets.length === 0}>
              Kirim Sekarang
            </Button>
          </div>
        </form>
      </Modal>

      {/* Report Message Modal */}
      <Modal open={Boolean(reportTargetMsg)} onClose={() => setReportTargetMsg(null)} title="Laporkan Pesan ke Moderator" maxWidth="max-w-md">
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!reportTargetMsg) return;
            try {
              await apiPost(`/api/chat/messages/${reportTargetMsg.id}/report`, { reason: reportReason });
              setReportTargetMsg(null);
              showToast('Laporan pesan dikirim ke moderator.');
            } catch (err) {
              showToast(err instanceof Error ? err.message : 'Gagal mengirim laporan.', true);
            }
          }}
          className="space-y-3"
        >
          <p className="text-xs text-slate-600 dark:text-slate-300">
            Pesan dari <strong>{reportTargetMsg?.senderName}</strong>: "{reportTargetMsg?.body.slice(0, 120)}"
          </p>
          <label className="block text-xs font-semibold">
            Alasan Pelaporan *
            <textarea
              required
              minLength={5}
              rows={3}
              value={reportReason}
              onChange={(e) => setReportReason(e.target.value)}
              placeholder="Jelaskan pelanggaran tata tertib atau etika komunikasi..."
              className="mt-1 w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
            />
          </label>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setReportTargetMsg(null)}>Batal</Button>
            <Button type="submit" variant="danger">Kirim Laporan</Button>
          </div>
        </form>
      </Modal>

      <OrgGroupCreatorModal
        open={orgGroupOpen}
        onClose={() => setOrgGroupOpen(false)}
        onToast={showToast}
        onCreated={async (newRoomId) => {
          await fetchRoomsAndDir();
          if (newRoomId) {
            setSelectedRoomId(newRoomId);
            setMobileShowThread(true);
          }
        }}
      />

      <MessageEditHistoryModal
        messageId={editHistoryMsgId}
        onClose={() => setEditHistoryMsgId(null)}
      />

      <LocationShareModal
        open={locationModalOpen}
        onClose={() => setLocationModalOpen(false)}
        onToast={showToast}
        onSendLocation={async (loc) => {
          if (!activeRoom) return;
          await apiPost(`/api/chat/rooms/${activeRoom.id}/messages`, {
            messageType: 'location',
            body: `Membagikan lokasi: ${loc.locationLabel} (${loc.locationLat.toFixed(6)}, ${loc.locationLng.toFixed(6)})`,
            locationLat: loc.locationLat,
            locationLng: loc.locationLng,
            locationLabel: loc.locationLabel,
            locationConsent: loc.locationConsent,
            locationDurationMinutes: loc.locationDurationMinutes,
          });
          await Promise.all([fetchRoomMessages(activeRoom.id), fetchRoomsAndDir()]);
          showToast(`Lokasi dibagikan dengan batas waktu ${loc.locationDurationMinutes} menit.`);
        }}
      />

      <StatusComposerModal
        open={statusComposerOpen}
        onClose={() => setStatusComposerOpen(false)}
        directoryUsers={directoryUsers}
        onCreated={fetchStatuses}
        onToast={showToast}
      />

      <StatusViewerModal
        status={activeStatus}
        currentUserId={user?.id || ''}
        canModerate={isElevatedMod}
        onClose={() => setActiveStatus(null)}
        onChanged={fetchStatuses}
        onToast={showToast}
      />

      <WebRtcCallModal
        open={callModalOpen}
        room={activeRoom}
        currentUserId={user?.id || ''}
        capabilities={callCapabilities}
        activeCall={activeCall}
        incomingSignals={incomingSignals}
        onClearSignals={(callId) => setIncomingSignals((prev) => prev.filter((s) => s.callId !== callId))}
        onCallUpdated={setActiveCall}
        onClose={() => setCallModalOpen(false)}
        onToast={showToast}
      />
    </div>
  );
}
