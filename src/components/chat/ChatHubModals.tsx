import React, { useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import {
  AlertTriangle,
  Archive,
  BadgeCheck,
  Ban,
  Bell,
  BellOff,
  Building2,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  ExternalLink,
  Eye,
  FileText,
  Globe,
  History,
  Image as ImageIcon,
  Layers,
  Link2,
  Lock,
  LogOut,
  MapPin,
  Mic,
  MicOff,
  Phone,
  PhoneOff,
  Pin,
  Plus,
  QrCode,
  Radio,
  RotateCcw,
  Server,
  Settings,
  Share2,
  ShieldAlert,
  ShieldCheck,
  Star,
  Trash2,
  UserCheck,
  UserMinus,
  UserPlus,
  Users,
  Video,
  VideoOff,
  X,
} from 'lucide-react';
import { apiDelete, apiGet, apiPatch, apiPost, apiPostFormData, apiUrl } from '../../lib/api';
import { formatTanggalIndonesia, OFFICIAL_BIDANGS, ROLE_LABELS } from '../../lib/rbac';
import { INDONESIA_PROVINCES } from '../../lib/provinces';
import { Badge, Modal } from '../ui';
import { Button } from '../ui/Button';
import type {
  AdminCommsOverview,
  CallCapabilitiesInfo,
  ChatCallSessionItem,
  ChatCommunityItem,
  ChatDirectoryUser,
  ChatMemberItem,
  ChatPrivacySettings,
  ChatReportItem,
  ChatRoomSummary,
  ChatStatusItem,
  JoinRequestItem,
  RoomInviteItem,
  RoomMediaGalleryData,
  RoomPreferencesData,
  StarredMessageItem,
} from './chatTypes';

function formatShortWib(iso?: string | null): string {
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
    return formatTanggalIndonesia(iso);
  }
}

export function RoomInfoDrawer({
  room,
  members,
  currentUserId,
  directoryUsers,
  communities = [],
  onClose,
  onRoomUpdated,
  onToast,
  onLeaveRoom,
  onRoomDeleted,
}: {
  room: ChatRoomSummary;
  members: ChatMemberItem[];
  currentUserId: string;
  directoryUsers: ChatDirectoryUser[];
  communities?: ChatCommunityItem[];
  onClose: () => void;
  onRoomUpdated: () => Promise<void> | void;
  onToast: (msg: string, isErr?: boolean) => void;
  onLeaveRoom: () => Promise<void> | void;
  onRoomDeleted?: () => Promise<void> | void;
}) {
  const [tab, setTab] = useState<'info' | 'anggota' | 'undangan' | 'media'>('info');
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(room.rawName || room.name);
  const [desc, setDesc] = useState(room.description || '');
  const [rulesText, setRulesText] = useState(room.rulesText || '');
  const [whoCanPost, setWhoCanPost] = useState<'all' | 'admins'>(room.whoCanPost);
  const [whoCanEditInfo, setWhoCanEditInfo] = useState<'all' | 'admins'>(room.whoCanEditInfo);
  const [whoCanInvite, setWhoCanInvite] = useState<'all' | 'admins'>(room.whoCanInvite);
  const [joinApprovalRequired, setJoinApprovalRequired] = useState(room.joinApprovalRequired);
  const [isPrivate, setIsPrivate] = useState(room.isPrivate);
  const [communityId, setCommunityId] = useState(room.communityId || '');
  const [savingInfo, setSavingInfo] = useState(false);

  const [prefNotif, setPrefNotif] = useState<'all' | 'mentions_only' | 'muted'>(room.notificationMode || (room.isMuted ? 'muted' : 'all'));
  const [prefHidePreview, setPrefHidePreview] = useState(Boolean(room.hidePreview));
  const [prefReadReceipt, setPrefReadReceipt] = useState<'inherit' | 'always_on' | 'always_off'>(room.readReceiptOverride || 'inherit');
  const [prefDisappearingHours, setPrefDisappearingHours] = useState<string>(room.disappearingTtlHours ? String(room.disappearingTtlHours) : '0');
  const [savingPrefs, setSavingPrefs] = useState(false);

  const [invites, setInvites] = useState<RoomInviteItem[]>([]);
  const [joinReqs, setJoinReqs] = useState<JoinRequestItem[]>([]);
  const [newInviteExpiry, setNewInviteExpiry] = useState('168');
  const [newInviteMaxUses, setNewInviteMaxUses] = useState('');
  const [newInviteApproval, setNewInviteApproval] = useState(room.joinApprovalRequired);
  const [generatedLink, setGeneratedLink] = useState<string>('');
  const [generatedQr, setGeneratedQr] = useState<string>('');

  const [mediaData, setMediaData] = useState<RoomMediaGalleryData>({ media: [], files: [], links: [] });
  const [mediaSubTab, setMediaSubTab] = useState<'media' | 'files' | 'links'>('media');
  const [addMemberId, setAddMemberId] = useState('');
  const [pickerQ, setPickerQ] = useState('');
  const [pickerProv, setPickerProv] = useState('');
  const [pickerRole, setPickerRole] = useState('');
  const [pickerList, setPickerList] = useState<
    Array<{
      personnelId: string;
      userId: string | null;
      hasAccount: boolean;
      fullName: string;
      displayCode: string;
      roleLabel: string;
      provinceName: string;
      batchName: string;
    }>
  >([]);
  const [confirmDeleteRoom, setConfirmDeleteRoom] = useState(false);
  const [confirmDeleteDm, setConfirmDeleteDm] = useState(false);
  const [avatarUploading, setAvatarUploading] = useState(false);

  useEffect(() => {
    setName(room.rawName || room.name);
    setDesc(room.description || '');
    setRulesText(room.rulesText || '');
    setWhoCanPost(room.whoCanPost);
    setWhoCanEditInfo(room.whoCanEditInfo);
    setWhoCanInvite(room.whoCanInvite);
    setJoinApprovalRequired(room.joinApprovalRequired);
    setIsPrivate(room.isPrivate);
    setCommunityId(room.communityId || '');
    setPrefNotif(room.notificationMode || (room.isMuted ? 'muted' : 'all'));
    setPrefHidePreview(Boolean(room.hidePreview));
    setPrefReadReceipt(room.readReceiptOverride || 'inherit');
    setPrefDisappearingHours(room.disappearingTtlHours ? String(room.disappearingTtlHours) : '0');
    setEditing(false);
    setGeneratedLink('');
    setGeneratedQr('');
    setConfirmDeleteRoom(false);
    apiGet<{ preferences: RoomPreferencesData }>(`/api/chat/rooms/${room.id}/preferences`)
      .then((res) => {
        if (!res.preferences) return;
        setPrefNotif(res.preferences.notificationMode);
        setPrefHidePreview(Boolean(res.preferences.hidePreview));
        setPrefReadReceipt(res.preferences.readReceiptOverride);
        setPrefDisappearingHours(res.preferences.disappearingTtlHours ? String(res.preferences.disappearingTtlHours) : '0');
      })
      .catch(() => {});
  }, [room.id, room.rawName, room.name, room.description, room.rulesText, room.whoCanPost, room.whoCanEditInfo, room.whoCanInvite, room.joinApprovalRequired, room.isPrivate, room.communityId, room.notificationMode, room.isMuted, room.hidePreview, room.readReceiptOverride, room.disappearingTtlHours]);

  useEffect(() => {
    if (tab === 'media') {
      apiGet<RoomMediaGalleryData>(`/api/chat/rooms/${room.id}/media`)
        .then(setMediaData)
        .catch(() => {});
    } else if (tab === 'undangan' && room.canModerate && room.roomKind !== 'dm') {
      apiGet<{ invites: RoomInviteItem[] }>(`/api/chat/rooms/${room.id}/invites`)
        .then((d) => setInvites(d.invites || []))
        .catch(() => {});
      apiGet<{ requests: JoinRequestItem[] }>(`/api/chat/rooms/${room.id}/join-requests`)
        .then((d) => setJoinReqs(d.requests || []))
        .catch(() => {});
    } else if (tab === 'anggota' && room.roomKind !== 'dm') {
      const qs = new URLSearchParams();
      if (pickerQ.trim()) qs.set('q', pickerQ.trim());
      if (pickerProv) qs.set('provinceCode', pickerProv);
      if (pickerRole) qs.set('roleCode', pickerRole);
      apiGet<{ personnel: typeof pickerList }>(`/api/chat/personnel-picker?${qs.toString()}`)
        .then((d) => setPickerList(d.personnel || []))
        .catch(() => setPickerList([]));
    }
  }, [tab, room.id, room.canModerate, room.roomKind, pickerQ, pickerProv, pickerRole]);

  const canEditBasic = room.roomKind !== 'dm' && (room.canModerate || (room.whoCanEditInfo === 'all' && room.isMember));

  const saveRoomSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingInfo(true);
    try {
      await apiPatch(`/api/chat/rooms/${room.id}`, {
        name,
        description: desc,
        rulesText,
        whoCanPost,
        whoCanEditInfo,
        whoCanInvite,
        joinApprovalRequired,
        isPrivate,
        communityId: communityId || null,
      });
      setEditing(false);
      onToast('Pengaturan ruang komunikasi diperbarui.');
      await onRoomUpdated();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal memperbarui pengaturan.', true);
    } finally {
      setSavingInfo(false);
    }
  };

  const handleSaveConversationPrefs = async () => {
    setSavingPrefs(true);
    try {
      await apiPatch(`/api/chat/rooms/${room.id}/preferences`, {
        notificationMode: prefNotif,
        hidePreview: prefHidePreview,
        readReceiptOverride: prefReadReceipt,
        ...(room.canModerate && room.roomKind !== 'dm'
          ? { disappearingTtlHours: Number(prefDisappearingHours) > 0 ? Number(prefDisappearingHours) : null }
          : {}),
      });
      onToast('Preferensi privasi & notifikasi percakapan disimpan.');
      await onRoomUpdated();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal menyimpan preferensi percakapan.', true);
    } finally {
      setSavingPrefs(false);
    }
  };

  const handleGenerateInvite = async () => {
    try {
      const res = await apiPost<{ invitePath: string; token: string }>(`/api/chat/rooms/${room.id}/invites`, {
        expiresInHours: Number(newInviteExpiry || 0) || 0,
        maxUses: Number(newInviteMaxUses || 0) || 0,
        requireApproval: newInviteApproval,
      });
      const fullUrl = `${window.location.origin}${res.invitePath}`;
      setGeneratedLink(fullUrl);
      const qr = await QRCode.toDataURL(fullUrl, { width: 220, margin: 1 });
      setGeneratedQr(qr);
      onToast('Tautan undangan baru dibuat.');
      const list = await apiGet<{ invites: RoomInviteItem[] }>(`/api/chat/rooms/${room.id}/invites`);
      setInvites(list.invites || []);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal membuat tautan undangan.', true);
    }
  };

  const handleRevokeInvite = async (inviteId: string) => {
    try {
      await apiDelete(`/api/chat/rooms/${room.id}/invites/${inviteId}`);
      onToast('Tautan undangan dicabut.');
      const list = await apiGet<{ invites: RoomInviteItem[] }>(`/api/chat/rooms/${room.id}/invites`);
      setInvites(list.invites || []);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal mencabut undangan.', true);
    }
  };

  const handleDecideRequest = async (reqId: string, decision: 'approve' | 'reject') => {
    try {
      await apiPost(`/api/chat/rooms/${room.id}/join-requests/${reqId}/decide`, { decision });
      onToast(decision === 'approve' ? 'Anggota disetujui bergabung.' : 'Permintaan bergabung ditolak.');
      const [reqs] = await Promise.all([
        apiGet<{ requests: JoinRequestItem[] }>(`/api/chat/rooms/${room.id}/join-requests`),
        onRoomUpdated(),
      ]);
      setJoinReqs(reqs.requests || []);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal memproses permintaan.', true);
    }
  };

  const handleMemberRole = async (targetUserId: string, memberRole: 'admin' | 'moderator' | 'anggota') => {
    try {
      await apiPatch(`/api/chat/rooms/${room.id}/members/${targetUserId}`, { memberRole });
      onToast(`Peran anggota diubah menjadi ${memberRole}.`);
      await onRoomUpdated();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal mengubah peran anggota.', true);
    }
  };

  const handleKickMember = async (targetUserId: string, label: string) => {
    try {
      await apiDelete(`/api/chat/rooms/${room.id}/members/${targetUserId}`);
      onToast(`${label} dikeluarkan dari ruang.`);
      await onRoomUpdated();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal mengeluarkan anggota.', true);
    }
  };

  const handleTransferOwner = async (targetUserId: string, fullName: string) => {
    try {
      await apiPost(`/api/chat/rooms/${room.id}/transfer-owner`, { targetUserId });
      onToast(`Kepemilikan grup dialihkan ke ${fullName}.`);
      await onRoomUpdated();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal mengalihkan kepemilikan.', true);
    }
  };

  const handleAddMember = async () => {
    if (!addMemberId) return;
    try {
      await apiPost(`/api/chat/rooms/${room.id}/members`, { userIds: [addMemberId] });
      setAddMemberId('');
      onToast('Anggota berhasil ditambahkan.');
      await onRoomUpdated();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal menambahkan anggota.', true);
    }
  };

  const handleToggleBlockPeer = async () => {
    if (!room.dmPeer) return;
    try {
      const res = await apiPost<{ blocked: boolean }>(`/api/chat/users/${room.dmPeer.id}/block`, {});
      onToast(res.blocked ? `${room.dmPeer.fullName} diblokir.` : `Blokir ${room.dmPeer.fullName} dibuka.`);
      await onRoomUpdated();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal memperbarui status blokir.', true);
    }
  };

  const existingIds = new Set(members.map((m) => m.userId));
  const addableUsers = directoryUsers.filter((u) => !existingIds.has(u.id));

  return (
    <aside
      aria-label="Informasi Ruang Komunikasi"
      className="flex flex-col h-full bg-white/95 dark:bg-slate-900/95 border-l border-slate-200 dark:border-slate-800"
    >
      <div className="px-3.5 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 shrink-0">
        <div className="min-w-0">
          <p className="text-xs font-bold text-slate-900 dark:text-white truncate">
            {room.roomKind === 'dm' ? 'Info Kontak DM' : room.roomKind === 'channel' ? 'Info Channel' : 'Info Grup'}
          </p>
          <p className="text-[11px] text-slate-500 truncate">{room.name}</p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Tutup panel info"
          className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Sub-navigation inside drawer */}
      <div className="px-3 py-2 border-b border-slate-200 dark:border-slate-800 flex flex-wrap gap-1 shrink-0">
        <button
          type="button"
          onClick={() => setTab('info')}
          className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold ${tab === 'info' ? 'bg-[#0284C7] text-white' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'}`}
        >
          Ringkasan
        </button>
        {room.roomKind !== 'dm' && (
          <button
            type="button"
            onClick={() => setTab('anggota')}
            className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold ${tab === 'anggota' ? 'bg-[#0284C7] text-white' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'}`}
          >
            {room.roomKind === 'channel' ? `Pengikut (${room.followerCount})` : `Anggota (${members.length})`}
          </button>
        )}
        {room.roomKind !== 'dm' && room.canModerate && (
          <button
            type="button"
            onClick={() => setTab('undangan')}
            className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold ${tab === 'undangan' ? 'bg-[#0284C7] text-white' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'}`}
          >
            Undangan & QR
          </button>
        )}
        <button
          type="button"
          onClick={() => setTab('media')}
          className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold ${tab === 'media' ? 'bg-[#0284C7] text-white' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'}`}
        >
          Media & Berkas
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-3.5 space-y-4">
        {tab === 'info' && (
          <div className="space-y-3">
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700 space-y-2">
              <div className="flex items-center gap-2.5">
                {room.roomKind === 'dm' && room.dmPeer?.avatarFileId ? (
                  <img
                    src={apiUrl(`/api/files/${room.dmPeer.avatarFileId}/preview`)}
                    alt={room.name}
                    className="w-11 h-11 rounded-xl object-cover border border-slate-200 dark:border-slate-700 shrink-0"
                  />
                ) : room.roomKind !== 'dm' && room.avatarFileId ? (
                  <img
                    src={apiUrl(`/api/files/${room.avatarFileId}/preview`)}
                    alt={room.name}
                    className="w-11 h-11 rounded-xl object-cover border border-slate-200 dark:border-slate-700 shrink-0"
                  />
                ) : (
                  <div className="w-11 h-11 rounded-xl bg-[#0284C7]/10 text-[#0284C7] font-bold text-sm flex items-center justify-center shrink-0">
                    {room.roomKind === 'channel' ? <Radio className="w-5 h-5" /> : <Users className="w-5 h-5" />}
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="text-sm font-bold text-slate-900 dark:text-white">{room.name}</span>
                    {room.isVerified && (
                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-sky-100 dark:bg-sky-900/50 text-[#0284C7] text-[10px] font-bold">
                        <BadgeCheck className="w-3 h-3" /> Resmi Terverifikasi
                      </span>
                    )}
                    {room.isPrivate && (
                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-900/40 text-amber-800 dark:text-amber-300 text-[10px] font-semibold">
                        <Lock className="w-3 h-3" /> Privat
                      </span>
                    )}
                  </div>
                  {canEditBasic && (
                    <label className="inline-flex items-center gap-1 mt-1 text-[11px] font-semibold text-[#0284C7] cursor-pointer hover:underline">
                      <ImageIcon className="w-3 h-3" />
                      <span>{avatarUploading ? 'Mengunggah foto...' : 'Ubah Foto Profil Ruang'}</span>
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        disabled={avatarUploading}
                        className="hidden"
                        onChange={async (e) => {
                          const file = e.target.files?.[0];
                          e.target.value = '';
                          if (!file) return;
                          setAvatarUploading(true);
                          try {
                            const fd = new FormData();
                            fd.append('file', file);
                            const up = await apiPostFormData<{ fileId: string }>(`/api/chat/rooms/${room.id}/upload`, fd);
                            await apiPatch(`/api/chat/rooms/${room.id}`, { avatarFileId: up.fileId });
                            onToast('Foto profil ruang diperbarui.');
                            await onRoomUpdated();
                          } catch (err) {
                            onToast(err instanceof Error ? err.message : 'Gagal memperbarui foto ruang.', true);
                          } finally {
                            setAvatarUploading(false);
                          }
                        }}
                      />
                    </label>
                  )}
                </div>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-300">
                {room.description || 'Belum ada deskripsi ruang.'}
              </p>
              {room.roomKind === 'channel' && room.slug && (
                <div className="pt-1 flex items-center gap-2 text-[11px] text-[#0284C7]">
                  <span className="font-mono truncate">/saluran/{room.slug}</span>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(`${window.location.origin}/saluran/${room.slug}`).catch(() => {});
                      onToast('Tautan saluran disalin.');
                    }}
                    className="p-1 rounded hover:bg-sky-50 dark:hover:bg-slate-700"
                    title="Salin tautan saluran"
                  >
                    <Copy className="w-3 h-3" />
                  </button>
                </div>
              )}
              {room.dmPeer && (
                <div className="pt-1.5 text-[11px] text-slate-500 space-y-0.5">
                  <p>Peran: <strong className="text-slate-700 dark:text-slate-200">{room.dmPeer.roleLabel}</strong></p>
                  {room.dmPeer.provinceCode && <p>Kode Provinsi: {room.dmPeer.provinceCode}</p>}
                </div>
              )}
            </div>

            {room.rulesText && (
              <div className="p-3 rounded-xl bg-amber-50/70 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-900/50 space-y-1">
                <p className="text-[11px] font-bold text-amber-900 dark:text-amber-300">Tata Tertib Ruang</p>
                <p className="text-xs text-slate-700 dark:text-slate-300 whitespace-pre-wrap">{room.rulesText}</p>
              </div>
            )}

            {room.roomKind !== 'dm' && (
              <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 space-y-1 text-[11px] text-slate-600 dark:text-slate-300">
                <p className="font-bold text-slate-900 dark:text-white mb-1">Izin Tata Kelola</p>
                <p>Kirim Pesan: <strong>{room.whoCanPost === 'admins' ? 'Hanya Admin' : 'Semua Anggota'}</strong></p>
                <p>Ubah Info Ruang: <strong>{room.whoCanEditInfo === 'admins' ? 'Hanya Admin' : 'Semua Anggota'}</strong></p>
                <p>Undang Anggota: <strong>{room.whoCanInvite === 'admins' ? 'Hanya Admin' : 'Semua Anggota'}</strong></p>
                <p>Persetujuan Gabung: <strong>{room.joinApprovalRequired ? 'Wajib Disetujui Admin' : 'Otomatis'}</strong></p>
              </div>
            )}

            {canEditBasic && !editing && (
              <Button size="sm" variant="secondary" onClick={() => setEditing(true)} className="w-full">
                <Settings className="w-3.5 h-3.5" />
                Ubah Info & Izin Ruang
              </Button>
            )}

            {editing && (
              <form onSubmit={saveRoomSettings} className="space-y-2.5 p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/80 dark:bg-slate-800/40">
                <label className="block text-[11px] font-semibold">
                  Nama Ruang
                  <input value={name} onChange={(e) => setName(e.target.value)} required className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" />
                </label>
                <label className="block text-[11px] font-semibold">
                  Deskripsi
                  <textarea rows={2} value={desc} onChange={(e) => setDesc(e.target.value)} className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" />
                </label>
                <label className="block text-[11px] font-semibold">
                  Tata Tertib
                  <textarea rows={2} value={rulesText} onChange={(e) => setRulesText(e.target.value)} className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" />
                </label>
                {room.canModerate && (
                  <>
                    {room.roomKind !== 'channel' && (
                      <label className="block text-[11px] font-semibold">
                        Siapa yang dapat mengirim pesan
                        <select value={whoCanPost} onChange={(e) => setWhoCanPost(e.target.value as 'all' | 'admins')} className="mt-1 w-full px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs">
                          <option value="all">Semua Anggota</option>
                          <option value="admins">Hanya Admin & Moderator</option>
                        </select>
                      </label>
                    )}
                    <label className="block text-[11px] font-semibold">
                      Siapa yang dapat mengubah info
                      <select value={whoCanEditInfo} onChange={(e) => setWhoCanEditInfo(e.target.value as 'all' | 'admins')} className="mt-1 w-full px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs">
                        <option value="admins">Hanya Admin</option>
                        <option value="all">Semua Anggota</option>
                      </select>
                    </label>
                    <label className="block text-[11px] font-semibold">
                      Siapa yang dapat mengundang anggota
                      <select value={whoCanInvite} onChange={(e) => setWhoCanInvite(e.target.value as 'all' | 'admins')} className="mt-1 w-full px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs">
                        <option value="admins">Hanya Admin</option>
                        <option value="all">Semua Anggota</option>
                      </select>
                    </label>
                    <label className="flex items-center gap-2 text-xs">
                      <input type="checkbox" checked={joinApprovalRequired} onChange={(e) => setJoinApprovalRequired(e.target.checked)} />
                      Wajib persetujuan admin saat bergabung via tautan
                    </label>
                    <label className="flex items-center gap-2 text-xs">
                      <input type="checkbox" checked={isPrivate} onChange={(e) => setIsPrivate(e.target.checked)} />
                      Jadikan ruang privat (tertutup)
                    </label>
                    {communities.length > 0 && (
                      <label className="block text-[11px] font-semibold">
                        Tautkan ke Komunitas Organisasi
                        <select
                          value={communityId}
                          onChange={(e) => setCommunityId(e.target.value)}
                          className="mt-1 w-full px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                        >
                          <option value="">Tidak terhubung ke komunitas</option>
                          {communities.map((c) => (
                            <option key={c.id} value={c.id}>{c.name}</option>
                          ))}
                        </select>
                      </label>
                    )}
                  </>
                )}
                <div className="flex gap-2 pt-1">
                  <Button type="submit" size="sm" loading={savingInfo} className="flex-1">Simpan</Button>
                  <Button type="button" size="sm" variant="ghost" onClick={() => setEditing(false)}>Batal</Button>
                </div>
              </form>
            )}

            {/* Per-conversation privacy, notification & retention policy */}
            <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 space-y-2.5 text-[11px]">
              <p className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                <Bell className="w-3.5 h-3.5 text-[#0284C7]" /> Privasi, Notifikasi &amp; Retensi Ruang
              </p>
              <label className="block font-semibold">
                Mode Notifikasi Percakapan
                <select
                  value={prefNotif}
                  onChange={(e) => setPrefNotif(e.target.value as 'all' | 'mentions_only' | 'muted')}
                  className="mt-1 w-full px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                >
                  <option value="all">Semua Pesan Masuk</option>
                  <option value="mentions_only">Hanya @Sebutan &amp; Pengumuman</option>
                  <option value="muted">Bisukan Notifikasi</option>
                </select>
              </label>
              <label className="block font-semibold">
                Tanda Baca (Read Receipts) di Ruang Ini
                <select
                  value={prefReadReceipt}
                  onChange={(e) => setPrefReadReceipt(e.target.value as 'inherit' | 'always_on' | 'always_off')}
                  className="mt-1 w-full px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                >
                  <option value="inherit">Ikuti Pengaturan Privasi Global</option>
                  <option value="always_on">Selalu Tampilkan Centang Biru</option>
                  <option value="always_off">Sembunyikan Status Terbaca</option>
                </select>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={prefHidePreview}
                  onChange={(e) => setPrefHidePreview(e.target.checked)}
                />
                <span>Sembunyikan pratinjau isi pesan di daftar obrolan</span>
              </label>
              {room.canModerate && room.roomKind !== 'dm' && (
                <div className="pt-1 border-t border-slate-200/70 dark:border-slate-700/70 space-y-1">
                  <label className="block font-semibold">
                    Pesan Sementara / Masa Tayang Otomatis
                    <select
                      value={prefDisappearingHours}
                      onChange={(e) => setPrefDisappearingHours(e.target.value)}
                      className="mt-1 w-full px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                    >
                      <option value="0">Nonaktif (Arsip Permanen Organisasi)</option>
                      <option value="24">24 Jam</option>
                      <option value="168">7 Hari (168 Jam)</option>
                      <option value="720">30 Hari (720 Jam)</option>
                    </select>
                  </label>
                  <p className="text-[10px] text-amber-700 dark:text-amber-300">
                    Catatan tata kelola: pesan yang sedang dilaporkan atau ditahan sebagai bukti pemeriksaan resmi tidak pernah dihapus oleh timer sementara.
                  </p>
                </div>
              )}
              <Button size="sm" variant="secondary" loading={savingPrefs} onClick={handleSaveConversationPrefs} className="w-full">
                Simpan Preferensi Percakapan
              </Button>
            </div>

            {/* Quick user actions */}
            <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-2">
              <div className="grid grid-cols-2 gap-1.5">
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={async () => {
                    await apiPost(`/api/chat/rooms/${room.id}/pin-room`, {});
                    await onRoomUpdated();
                  }}
                >
                  <Pin className="w-3.5 h-3.5" />
                  {room.isPinnedByUser ? 'Lepas Semat' : 'Sematkan'}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={async () => {
                    await apiPost(`/api/chat/rooms/${room.id}/archive-room`, {});
                    await onRoomUpdated();
                  }}
                >
                  <Archive className="w-3.5 h-3.5" />
                  {room.isArchivedByUser ? 'Keluarkan Arsip' : 'Arsipkan'}
                </Button>
              </div>
              <Button
                size="sm"
                variant="ghost"
                className="w-full"
                onClick={async () => {
                  await apiPost(`/api/chat/rooms/${room.id}/unread`, { unread: !room.markedUnread });
                  await onRoomUpdated();
                }}
              >
                {room.markedUnread ? 'Tandai Sudah Dibaca' : 'Tandai Belum Dibaca'}
              </Button>
              {room.dmPeer && (
                <>
                  <Button
                    size="sm"
                    variant={room.dmPeer.blockedByMe ? 'secondary' : 'danger'}
                    onClick={handleToggleBlockPeer}
                    className="w-full"
                  >
                    <Ban className="w-3.5 h-3.5" />
                    {room.dmPeer.blockedByMe ? `Buka Blokir ${room.dmPeer.fullName}` : `Blokir ${room.dmPeer.fullName}`}
                  </Button>
                  {confirmDeleteDm ? (
                    <div className="p-2.5 rounded-xl border border-rose-200 bg-rose-50/70 dark:bg-rose-950/30 space-y-2 text-[11px]">
                      <p className="font-semibold text-rose-700 dark:text-rose-300">
                        Hapus riwayat percakapan ini untuk akun Anda saja? Riwayat lawan bicara tetap utuh.
                      </p>
                      <div className="flex gap-1.5">
                        <Button
                          size="sm"
                          variant="danger"
                          onClick={async () => {
                            try {
                              await apiDelete(`/api/chat/rooms/${room.id}`);
                              onToast('Percakapan dihapus dari daftar Anda.');
                              if (onRoomDeleted) await onRoomDeleted();
                            } catch (err) {
                              onToast(err instanceof Error ? err.message : 'Gagal menghapus percakapan.', true);
                            }
                          }}
                        >
                          Ya, Hapus (Saya Saja)
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => setConfirmDeleteDm(false)}>
                          Batal
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <Button size="sm" variant="ghost" onClick={() => setConfirmDeleteDm(true)} className="w-full text-rose-600">
                      <Trash2 className="w-3.5 h-3.5" />
                      Hapus Percakapan (Saya Saja)
                    </Button>
                  )}
                </>
              )}
              {room.roomKind === 'group' && room.isMember && room.memberStatus !== 'kicked' && (
                <Button size="sm" variant="danger" onClick={onLeaveRoom} className="w-full">
                  <LogOut className="w-3.5 h-3.5" />
                  Keluar dari Grup
                </Button>
              )}
              {room.roomKind !== 'dm' && (room.canModerate || room.isOwner) && (
                confirmDeleteRoom ? (
                  <div className="p-2.5 rounded-xl border border-rose-200 bg-rose-50/70 dark:bg-rose-950/30 space-y-2 text-[11px]">
                    <p className="font-semibold text-rose-700 dark:text-rose-300">
                      Pindahkan ruang ini ke Pusat Sampah? Riwayat tetap aman &amp; dapat dipulihkan.
                    </p>
                    <div className="flex gap-1.5">
                      <Button
                        size="sm"
                        variant="danger"
                        onClick={async () => {
                          try {
                            await apiDelete(`/api/chat/rooms/${room.id}`);
                            onToast('Ruang dipindahkan ke Pusat Sampah.');
                            if (onRoomDeleted) await onRoomDeleted();
                          } catch (err) {
                            onToast(err instanceof Error ? err.message : 'Gagal menghapus ruang.', true);
                          }
                        }}
                      >
                        Ya, Hapus Ruang
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => setConfirmDeleteRoom(false)}>
                        Batal
                      </Button>
                    </div>
                  </div>
                ) : (
                  <Button size="sm" variant="ghost" onClick={() => setConfirmDeleteRoom(true)} className="w-full text-rose-600">
                    <Trash2 className="w-3.5 h-3.5" />
                    Hapus Ruang (Soft-Delete)
                  </Button>
                )
              )}
            </div>
          </div>
        )}

        {tab === 'anggota' && room.roomKind !== 'dm' && (
          <div className="space-y-3">
            {(room.canModerate || (room.whoCanInvite === 'all' && room.isMember)) && (
              <div className="p-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 space-y-2">
                <p className="text-[11px] font-bold text-slate-700 dark:text-slate-200">Pemilih Personalia Terfilter</p>
                <input
                  value={pickerQ}
                  onChange={(e) => setPickerQ(e.target.value)}
                  placeholder="Cari nama, email, kode ID..."
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                />
                <div className="grid grid-cols-2 gap-1.5">
                  <select
                    value={pickerProv}
                    onChange={(e) => setPickerProv(e.target.value)}
                    className="px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px]"
                  >
                    <option value="">Semua Provinsi</option>
                    {INDONESIA_PROVINCES.map((p) => (
                      <option key={p.code} value={p.code}>{p.name}</option>
                    ))}
                  </select>
                  <select
                    value={pickerRole}
                    onChange={(e) => setPickerRole(e.target.value)}
                    className="px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px]"
                  >
                    <option value="">Semua Peran</option>
                    <option value="duta">Duta</option>
                    <option value="koordinator_wilayah">Koordinator Wilayah</option>
                    <option value="pengurus_nasional">Pengurus Nasional</option>
                    <option value="sekretariat_nasional">Sekretariat Nasional</option>
                  </select>
                </div>
                <div className="flex gap-1.5">
                  <select
                    value={addMemberId}
                    onChange={(e) => setAddMemberId(e.target.value)}
                    className="flex-1 min-w-0 px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                  >
                    <option value="">Pilih personel berakun aktif...</option>
                    {(pickerList.length > 0
                      ? pickerList
                          .filter((p) => p.hasAccount && p.userId && !existingIds.has(p.userId))
                          .map((p) => ({ id: p.userId!, label: `${p.fullName} · ${p.roleLabel} (${p.provinceName})` }))
                      : addableUsers.map((u) => ({ id: u.id, label: `${u.fullName} (${u.roleLabel})` }))
                    )
                      .slice(0, 80)
                      .map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.label}
                        </option>
                      ))}
                  </select>
                  <Button size="sm" onClick={handleAddMember} disabled={!addMemberId}>
                    <UserPlus className="w-3.5 h-3.5" />
                    Tambah
                  </Button>
                </div>
              </div>
            )}

            <div className="space-y-1.5">
              {members.map((m) => (
                <div key={m.userId} className="p-2 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                      {m.fullName} {m.userId === currentUserId ? '(Anda)' : ''}
                    </p>
                    <p className="text-[10px] text-slate-500 truncate">
                      {m.roleLabel} · <span className="font-semibold text-[#0284C7]">{m.memberRole}</span>
                    </p>
                  </div>
                  {room.canModerate && m.userId !== currentUserId && (
                    <div className="flex items-center gap-1 shrink-0">
                      <select
                        aria-label={`Ubah peran ${m.fullName}`}
                        value={m.memberRole}
                        onChange={(e) => handleMemberRole(m.userId, e.target.value as 'admin' | 'moderator' | 'anggota')}
                        className="px-1.5 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[10px]"
                      >
                        <option value="anggota">Anggota</option>
                        <option value="moderator">Moderator</option>
                        <option value="admin">Admin</option>
                      </select>
                      {room.isOwner && (
                        <button
                          type="button"
                          title="Alihkan kepemilikan grup"
                          onClick={() => handleTransferOwner(m.userId, m.fullName)}
                          className="p-1 rounded text-amber-600 hover:bg-amber-50 dark:hover:bg-amber-950/40"
                        >
                          <ShieldCheck className="w-3.5 h-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        title="Keluarkan dari ruang"
                        onClick={() => handleKickMember(m.userId, m.fullName)}
                        className="p-1 rounded text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                      >
                        <UserMinus className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {tab === 'undangan' && room.canModerate && room.roomKind !== 'dm' && (
          <div className="space-y-4">
            <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/40 space-y-2.5">
              <p className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                <QrCode className="w-4 h-4 text-[#0284C7]" /> Buat Tautan Undangan & QR
              </p>
              <div className="grid grid-cols-2 gap-2">
                <label className="text-[11px] font-medium">
                  Masa Berlaku
                  <select value={newInviteExpiry} onChange={(e) => setNewInviteExpiry(e.target.value)} className="mt-1 w-full px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs">
                    <option value="24">24 Jam</option>
                    <option value="168">7 Hari</option>
                    <option value="720">30 Hari</option>
                    <option value="0">Tanpa Batas Waktu</option>
                  </select>
                </label>
                <label className="text-[11px] font-medium">
                  Maks. Pemakaian
                  <input type="number" min="1" max="500" placeholder="Tanpa batas" value={newInviteMaxUses} onChange={(e) => setNewInviteMaxUses(e.target.value)} className="mt-1 w-full px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" />
                </label>
              </div>
              <label className="flex items-center gap-2 text-xs">
                <input type="checkbox" checked={newInviteApproval} onChange={(e) => setNewInviteApproval(e.target.checked)} />
                Minta persetujuan admin sebelum masuk
              </label>
              <Button size="sm" onClick={handleGenerateInvite} className="w-full">
                <Link2 className="w-3.5 h-3.5" />
                Buat Tautan & Kode QR Baru
              </Button>
            </div>

            {generatedLink && (
              <div className="p-3 rounded-xl border border-sky-200 dark:border-sky-800 bg-sky-50/70 dark:bg-sky-950/30 space-y-2 text-center">
                {generatedQr && (
                  <img src={generatedQr} alt="Kode QR Undangan Grup" className="w-36 h-36 mx-auto rounded-lg bg-white p-1.5 border border-slate-200" />
                )}
                <p className="text-[11px] font-mono text-slate-700 dark:text-slate-200 break-all">{generatedLink}</p>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    navigator.clipboard?.writeText(generatedLink).catch(() => {});
                    onToast('Tautan undangan disalin ke clipboard.');
                  }}
                >
                  <Copy className="w-3.5 h-3.5" />
                  Salin Tautan Undangan
                </Button>
              </div>
            )}

            {/* Join Approval Queue */}
            <div className="space-y-2">
              <p className="text-xs font-bold text-slate-900 dark:text-white">
                Antrean Permintaan Bergabung ({joinReqs.length})
              </p>
              {joinReqs.length === 0 ? (
                <p className="text-[11px] text-slate-500">Tidak ada permintaan menunggu persetujuan.</p>
              ) : (
                joinReqs.map((jr) => (
                  <div key={jr.id} className="p-2.5 rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/60 dark:bg-amber-950/20 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-900 dark:text-white">{jr.user_name}</span>
                      <span className="text-[10px] text-slate-500">{formatShortWib(jr.created_at)}</span>
                    </div>
                    {jr.note && <p className="text-[11px] text-slate-600 dark:text-slate-300">{jr.note}</p>}
                    <div className="flex gap-1.5">
                      <Button size="sm" onClick={() => handleDecideRequest(jr.id, 'approve')}>
                        <Check className="w-3 h-3" /> Setujui
                      </Button>
                      <Button size="sm" variant="danger" onClick={() => handleDecideRequest(jr.id, 'reject')}>
                        <X className="w-3 h-3" /> Tolak
                      </Button>
                    </div>
                  </div>
                ))
              )}
            </div>

            {/* Active Invites History */}
            <div className="space-y-1.5">
              <p className="text-xs font-bold text-slate-900 dark:text-white">Riwayat Tautan Undangan</p>
              {invites.length === 0 ? (
                <p className="text-[11px] text-slate-500">Belum ada tautan undangan dibuat.</p>
              ) : (
                invites.map((inv) => (
                  <div key={inv.id} className="p-2 rounded-lg border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 text-[11px]">
                    <div className="min-w-0">
                      <p className="font-mono font-semibold truncate">{inv.token_preview}</p>
                      <p className="text-[10px] text-slate-500">
                        Dipakai {inv.use_count}{inv.max_uses ? `/${inv.max_uses}` : 'x'} · {inv.revoked_at ? 'Dicabut' : 'Aktif'}
                      </p>
                    </div>
                    {!inv.revoked_at && (
                      <Button size="sm" variant="danger" onClick={() => handleRevokeInvite(inv.id)}>
                        Cabut
                      </Button>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {tab === 'media' && (
          <div className="space-y-3">
            <div className="flex gap-1">
              <button type="button" onClick={() => setMediaSubTab('media')} className={`flex-1 py-1.5 rounded-lg text-[11px] font-semibold ${mediaSubTab === 'media' ? 'bg-slate-900 text-white dark:bg-sky-600' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'}`}>
                Media ({mediaData.media.length})
              </button>
              <button type="button" onClick={() => setMediaSubTab('files')} className={`flex-1 py-1.5 rounded-lg text-[11px] font-semibold ${mediaSubTab === 'files' ? 'bg-slate-900 text-white dark:bg-sky-600' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'}`}>
                Dokumen ({mediaData.files.length})
              </button>
              <button type="button" onClick={() => setMediaSubTab('links')} className={`flex-1 py-1.5 rounded-lg text-[11px] font-semibold ${mediaSubTab === 'links' ? 'bg-slate-900 text-white dark:bg-sky-600' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'}`}>
                Tautan ({mediaData.links.length})
              </button>
            </div>

            {mediaSubTab === 'media' && (
              mediaData.media.length === 0 ? (
                <p className="text-xs text-slate-500 text-center py-6">Belum ada foto, video, atau catatan suara.</p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {mediaData.media.map((m) =>
                    m.mimeType.startsWith('audio/') ? (
                      <div
                        key={m.messageId}
                        className="sm:col-span-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 p-2 space-y-1.5"
                      >
                        <div className="flex items-center justify-between gap-2 text-[10px]">
                          <span className="font-semibold truncate flex items-center gap-1">
                            <Mic className="w-3 h-3 text-[#0284C7] shrink-0" />
                            {m.fileName}
                          </span>
                          <span className="text-slate-400 shrink-0">{m.senderName.split(' ')[0]}</span>
                        </div>
                        <audio controls preload="metadata" src={apiUrl(`/api/files/${m.fileId}/preview`)} className="w-full h-8" />
                      </div>
                    ) : m.mimeType.startsWith('video/') ? (
                      <div
                        key={m.messageId}
                        className="sm:col-span-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 p-1.5 space-y-1"
                      >
                        <video
                          controls
                          preload="metadata"
                          src={apiUrl(`/api/files/${m.fileId}/preview`)}
                          className="w-full max-h-36 rounded bg-black"
                        />
                        <p className="text-[10px] font-medium truncate">{m.fileName}</p>
                      </div>
                    ) : (
                      <a
                        key={m.messageId}
                        href={apiUrl(`/api/files/${m.fileId}/preview`)}
                        target="_blank"
                        rel="noreferrer"
                        className="rounded-lg border border-slate-200 dark:border-slate-700 overflow-hidden bg-slate-50 dark:bg-slate-800 hover:border-[#0284C7] p-1.5 space-y-1"
                      >
                        {m.mimeType.startsWith('image/') ? (
                          <img src={apiUrl(`/api/files/${m.fileId}/preview`)} alt={m.fileName} className="w-full h-20 object-cover rounded" />
                        ) : (
                          <div className="w-full h-20 rounded bg-slate-200 dark:bg-slate-700 flex items-center justify-center">
                            <ImageIcon className="w-5 h-5 text-slate-500" />
                          </div>
                        )}
                        <p className="text-[10px] font-medium truncate">{m.fileName}</p>
                      </a>
                    )
                  )}
                </div>
              )
            )}

            {mediaSubTab === 'files' && (
              mediaData.files.length === 0 ? (
                <p className="text-xs text-slate-500 text-center py-6">Belum ada dokumen terlampir.</p>
              ) : (
                <div className="space-y-1.5">
                  {mediaData.files.map((f) => (
                    <a
                      key={f.messageId}
                      href={apiUrl(`/api/files/${f.fileId}/download`)}
                      className="flex items-center justify-between gap-2 p-2 rounded-lg border border-slate-200 dark:border-slate-800 hover:border-[#0284C7] text-xs"
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <FileText className="w-4 h-4 text-[#0284C7] shrink-0" />
                        <span className="truncate font-medium">{f.fileName}</span>
                      </span>
                      <Download className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    </a>
                  ))}
                </div>
              )
            )}

            {mediaSubTab === 'links' && (
              mediaData.links.length === 0 ? (
                <p className="text-xs text-slate-500 text-center py-6">Belum ada tautan yang dibagikan.</p>
              ) : (
                <div className="space-y-1.5">
                  {mediaData.links.map((lk, idx) => (
                    <a
                      key={`${lk.messageId}-${idx}`}
                      href={lk.url}
                      target="_blank"
                      rel="noreferrer"
                      className="flex items-center justify-between gap-2 p-2 rounded-lg border border-slate-200 dark:border-slate-800 hover:border-[#0284C7] text-xs"
                    >
                      <span className="truncate text-[#0284C7] underline">{lk.url}</span>
                      <ExternalLink className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    </a>
                  ))}
                </div>
              )
            )}
          </div>
        )}
      </div>
    </aside>
  );
}

export function NewDmModal({
  open,
  onClose,
  users,
  onSelectUser,
}: {
  open: boolean;
  onClose: () => void;
  users: ChatDirectoryUser[];
  onSelectUser: (targetUserId: string) => Promise<void>;
}) {
  const [q, setQ] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const filtered = users.filter((u) => {
    const s = q.trim().toLowerCase();
    if (!s) return true;
    return `${u.fullName} ${u.roleLabel} ${u.provinceName || ''} ${u.bidang || ''}`.toLowerCase().includes(s);
  });

  return (
    <Modal open={open} onClose={onClose} title="Mulai Obrolan Pribadi (DM 1-on-1)" maxWidth="max-w-lg">
      <div className="space-y-3">
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Cari nama personel, peran, atau provinsi..."
          className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
        />
        <div className="max-h-80 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
          {filtered.length === 0 ? (
            <p className="py-6 text-center text-xs text-slate-500">Tidak ada personel yang cocok.</p>
          ) : (
            filtered.map((u) => (
              <div key={u.id} className="py-2.5 px-1 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">{u.fullName}</p>
                  <p className="text-[11px] text-slate-500 truncate">
                    {u.roleLabel}{u.provinceName ? ` · ${u.provinceName}` : ''}
                  </p>
                </div>
                <Button
                  size="sm"
                  disabled={!u.canStartDm || busyId === u.id}
                  loading={busyId === u.id}
                  onClick={async () => {
                    setBusyId(u.id);
                    try {
                      await onSelectUser(u.id);
                    } finally {
                      setBusyId(null);
                    }
                  }}
                >
                  {u.blockedByMe ? 'Diblokir' : u.canStartDm ? 'Mulai Chat' : 'Terbatas'}
                </Button>
              </div>
            ))
          )}
        </div>
      </div>
    </Modal>
  );
}

export function DiscoverChannelsModal({
  open,
  onClose,
  channels,
  onOpenChannel,
  onFollowToggle,
}: {
  open: boolean;
  onClose: () => void;
  channels: ChatRoomSummary[];
  onOpenChannel: (ch: ChatRoomSummary) => void;
  onFollowToggle: (ch: ChatRoomSummary) => Promise<void>;
}) {
  return (
    <Modal open={open} onClose={onClose} title="Jelajah Saluran Resmi (Channels) SATU DPBI" maxWidth="max-w-2xl">
      <div className="space-y-2.5 max-h-[65vh] overflow-y-auto">
        {channels.length === 0 ? (
          <p className="py-6 text-center text-xs text-slate-500">Belum ada channel publik yang tersedia.</p>
        ) : (
          channels.map((ch) => (
            <div key={ch.id} className="p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/40 flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <Radio className="w-3.5 h-3.5 text-[#0284C7]" />
                  <p className="text-xs font-bold text-slate-900 dark:text-white">{ch.name}</p>
                  {ch.isVerified && (
                    <span className="inline-flex items-center gap-0.5 text-[10px] font-bold text-[#0284C7]">
                      <BadgeCheck className="w-3.5 h-3.5" /> Resmi
                    </span>
                  )}
                  {ch.isPrivate && <Badge tone="amber">Privat</Badge>}
                </div>
                <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5">{ch.description}</p>
                <p className="text-[10px] text-slate-500 mt-1 tabular-nums">{ch.followerCount} pengikut · /saluran/{ch.slug}</p>
              </div>
              <div className="flex items-center gap-1.5">
                <Button size="sm" variant={ch.isMember ? 'secondary' : 'primary'} onClick={() => onFollowToggle(ch)}>
                  {ch.isMember ? 'Mengikuti' : 'Ikuti Channel'}
                </Button>
                <Button size="sm" variant="ghost" onClick={() => onOpenChannel(ch)}>
                  Buka
                </Button>
              </div>
            </div>
          ))
        )}
      </div>
    </Modal>
  );
}

export function PrivacySettingsModal({
  open,
  onClose,
  onSaved,
  onToast,
}: {
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
  onToast: (msg: string, isErr?: boolean) => void;
}) {
  const [allowDmFrom, setAllowDmFrom] = useState<ChatPrivacySettings['allowDmFrom']>('all');
  const [showReadReceipts, setShowReadReceipts] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    apiGet<ChatPrivacySettings>('/api/chat/privacy')
      .then((d) => {
        setAllowDmFrom(d.allowDmFrom || 'all');
        setShowReadReceipts(d.showReadReceipts !== false);
      })
      .catch(() => {});
  }, [open]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await apiPatch('/api/chat/privacy', { allowDmFrom, showReadReceipts });
      onToast('Pengaturan privasi komunikasi disimpan.');
      onSaved();
      onClose();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal menyimpan privasi.', true);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="Privasi Obrolan Pribadi & Tanda Baca" maxWidth="max-w-md">
      <form onSubmit={handleSave} className="space-y-3">
        <label className="block text-xs font-semibold">
          Siapa yang boleh memulai DM dengan Anda
          <select value={allowDmFrom} onChange={(e) => setAllowDmFrom(e.target.value as ChatPrivacySettings['allowDmFrom'])} className="mt-1 w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs">
            <option value="all">Semua Personel Aktif DPBI</option>
            <option value="same_province">Sesama Provinsi & Pengurus/Admin</option>
            <option value="admins_only">Hanya Pengurus & Admin</option>
            <option value="none">Jangan Terima Permintaan DM Baru</option>
          </select>
        </label>
        <label className="flex items-start gap-2.5 text-xs p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
          <input type="checkbox" checked={showReadReceipts} onChange={(e) => setShowReadReceipts(e.target.checked)} className="mt-0.5" />
          <span>
            <strong className="block text-slate-900 dark:text-white">Tampilkan Centang Biru (Laporan Dibaca)</strong>
            <span className="text-[11px] text-slate-500">Jika dinonaktifkan, Anda juga tidak melihat tanda dibaca milik orang lain.</span>
          </span>
        </label>
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="ghost" onClick={onClose}>Batal</Button>
          <Button type="submit" loading={saving}>Simpan Privasi</Button>
        </div>
      </form>
    </Modal>
  );
}

export function StarredMessagesModal({
  open,
  onClose,
  onJumpRoom,
}: {
  open: boolean;
  onClose: () => void;
  onJumpRoom: (roomId: string) => void;
}) {
  const [items, setItems] = useState<StarredMessageItem[]>([]);
  useEffect(() => {
    if (!open) return;
    apiGet<{ starred: StarredMessageItem[] }>('/api/chat/starred')
      .then((d) => setItems(d.starred || []))
      .catch(() => {});
  }, [open]);

  return (
    <Modal open={open} onClose={onClose} title="Pesan Berbintang (Tersimpan)" maxWidth="max-w-lg">
      <div className="space-y-2 max-h-[60vh] overflow-y-auto">
        {items.length === 0 ? (
          <p className="py-6 text-center text-xs text-slate-500">Belum ada pesan yang diberi bintang.</p>
        ) : (
          items.map((it) => (
            <div key={it.messageId} className="p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/40 space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-bold text-[#0284C7]">{it.roomName}</span>
                <span className="text-[10px] text-slate-400">{formatShortWib(it.createdAt)}</span>
              </div>
              <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">{it.senderName}</p>
              <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-3">{it.body}</p>
              <div className="pt-1">
                <Button size="sm" variant="ghost" onClick={() => { onJumpRoom(it.roomId); onClose(); }}>
                  Buka Ruang
                </Button>
              </div>
            </div>
          ))
        )}
      </div>
    </Modal>
  );
}

export function AdminCommsGovernanceModal({
  open,
  onClose,
  isSuperAdmin,
  onRefreshRooms,
  onToast,
}: {
  open: boolean;
  onClose: () => void;
  isSuperAdmin: boolean;
  onRefreshRooms: () => Promise<void> | void;
  onToast: (msg: string, isErr?: boolean) => void;
}) {
  const [data, setData] = useState<AdminCommsOverview | null>(null);
  const [reports, setReports] = useState<ChatReportItem[]>([]);
  const [subTab, setSubTab] = useState<'channels' | 'groups' | 'reports'>('channels');

  const loadAll = async () => {
    try {
      const [ov, rep] = await Promise.all([
        apiGet<AdminCommsOverview>('/api/chat/admin/overview'),
        apiGet<{ reports: ChatReportItem[] }>('/api/chat/reports'),
      ]);
      setData(ov);
      setReports(rep.reports || []);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    if (open) void loadAll();
  }, [open]);

  const handleVerifyChannel = async (roomId: string, verified: boolean) => {
    try {
      await apiPost(`/api/chat/admin/channels/${roomId}/verify`, {
        verified,
        note: verified ? 'Terverifikasi oleh Super Admin SATU DPBI' : 'Verifikasi dicabut oleh Super Admin',
      });
      onToast(verified ? 'Lencana Verifikasi Resmi Channel diaktifkan.' : 'Lencana Verifikasi Channel dicabut.');
      await Promise.all([loadAll(), onRefreshRooms()]);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal memperbarui verifikasi channel.', true);
    }
  };

  const handleModerateRoom = async (roomId: string, action: 'suspend' | 'unsuspend' | 'archive' | 'restore') => {
    try {
      await apiPost(`/api/chat/admin/rooms/${roomId}/moderate`, { action });
      onToast(`Status ruang berhasil diperbarui (${action}).`);
      await Promise.all([loadAll(), onRefreshRooms()]);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal memoderasi ruang.', true);
    }
  };

  const handleResolveReport = async (reportId: string, action: 'delete_message' | 'dismiss') => {
    try {
      await apiPost(`/api/chat/reports/${reportId}/resolve`, { action });
      onToast(action === 'delete_message' ? 'Pesan dihapus & laporan ditindak.' : 'Laporan diabaikan.');
      await loadAll();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal memproses laporan.', true);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="Tata Kelola Komunikasi & Moderasi Organisasi" maxWidth="max-w-3xl">
      <div className="space-y-4">
        <p className="text-[11px] text-slate-500 dark:text-slate-400">
          Sesuai kebijakan privasi internal, panel tata kelola hanya menampilkan statistik agregat dan pengelolaan grup/saluran organisasi — percakapan DM pribadi tetap terisolasi.
        </p>
        {data && (
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
            <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
              <p className="text-[10px] text-slate-500">Grup</p>
              <p className="text-base font-bold tabular-nums">{data.stats.totalGroups}</p>
            </div>
            <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
              <p className="text-[10px] text-slate-500">Channel</p>
              <p className="text-base font-bold tabular-nums">{data.stats.totalChannels}</p>
            </div>
            <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
              <p className="text-[10px] text-slate-500">Channel Resmi</p>
              <p className="text-base font-bold tabular-nums text-[#0284C7]">{data.stats.verifiedChannels}</p>
            </div>
            <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
              <p className="text-[10px] text-slate-500">DM Aktif (Agregat)</p>
              <p className="text-base font-bold tabular-nums">{data.stats.activeDmCountAggregateOnly}</p>
            </div>
            <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
              <p className="text-[10px] text-slate-500">Laporan Masuk</p>
              <p className="text-base font-bold tabular-nums text-amber-600">{data.stats.openReports}</p>
            </div>
          </div>
        )}

        <div className="flex gap-1.5">
          <Button size="sm" variant={subTab === 'channels' ? 'primary' : 'ghost'} onClick={() => setSubTab('channels')}>
            Saluran / Channels
          </Button>
          <Button size="sm" variant={subTab === 'groups' ? 'primary' : 'ghost'} onClick={() => setSubTab('groups')}>
            Grup Organisasi
          </Button>
          <Button size="sm" variant={subTab === 'reports' ? 'primary' : 'ghost'} onClick={() => setSubTab('reports')}>
            Laporan Moderasi ({reports.filter((r) => r.status === 'menunggu').length})
          </Button>
        </div>

        <div className="max-h-[45vh] overflow-y-auto space-y-2">
          {subTab === 'channels' && data?.channels.map((ch) => (
            <div key={ch.id} className="p-3 rounded-xl border border-slate-200 dark:border-slate-700 flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-xs font-bold flex items-center gap-1.5">
                  {ch.name}
                  {ch.isVerified && <BadgeCheck className="w-3.5 h-3.5 text-[#0284C7]" />}
                  {ch.suspendedAt && <Badge tone="rose">Ditangguhkan</Badge>}
                </p>
                <p className="text-[11px] text-slate-500">/saluran/{ch.slug} · {ch.followerCount} pengikut</p>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {isSuperAdmin && (
                  <Button
                    size="sm"
                    variant={ch.isVerified ? 'secondary' : 'primary'}
                    onClick={() => handleVerifyChannel(ch.id, !ch.isVerified)}
                  >
                    {ch.isVerified ? 'Cabut Verifikasi' : 'Verifikasi Resmi'}
                  </Button>
                )}
                <Button
                  size="sm"
                  variant={ch.suspendedAt ? 'secondary' : 'danger'}
                  onClick={() => handleModerateRoom(ch.id, ch.suspendedAt ? 'unsuspend' : 'suspend')}
                >
                  {ch.suspendedAt ? 'Aktifkan' : 'Tangguhkan'}
                </Button>
              </div>
            </div>
          ))}

          {subTab === 'groups' && data?.groups.map((gr) => (
            <div key={gr.id} className="p-3 rounded-xl border border-slate-200 dark:border-slate-700 flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-xs font-bold flex items-center gap-1.5">
                  {gr.name}
                  {gr.isPrivate && <Lock className="w-3 h-3 text-amber-600" />}
                  {gr.suspendedAt && <Badge tone="rose">Ditangguhkan</Badge>}
                  {gr.archivedAt && <Badge tone="neutral">Diarsipkan</Badge>}
                </p>
                <p className="text-[11px] text-slate-500">{gr.memberCount} anggota · {gr.roomType}</p>
              </div>
              <div className="flex gap-1.5">
                <Button size="sm" variant="secondary" onClick={() => handleModerateRoom(gr.id, gr.suspendedAt ? 'unsuspend' : 'suspend')}>
                  {gr.suspendedAt ? 'Buka Tangguh' : 'Tangguhkan'}
                </Button>
                <Button size="sm" variant="ghost" onClick={() => handleModerateRoom(gr.id, gr.archivedAt ? 'restore' : 'archive')}>
                  {gr.archivedAt ? 'Pulihkan' : 'Arsipkan'}
                </Button>
              </div>
            </div>
          ))}

          {subTab === 'reports' && (
            reports.length === 0 ? (
              <p className="text-xs text-slate-500 text-center py-6">Tidak ada laporan moderasi pesan.</p>
            ) : (
              reports.map((rep) => (
                <div key={rep.id} className="p-3 rounded-xl border border-slate-200 dark:border-slate-700 space-y-1.5">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-semibold text-slate-900 dark:text-white">{rep.room_name || 'Ruang Obrolan'}</span>
                    <Badge tone={rep.status === 'menunggu' ? 'amber' : 'neutral'}>{rep.status}</Badge>
                  </div>
                  <p className="text-xs text-slate-700 dark:text-slate-300">Pesan ({rep.sender_name}): "{rep.message_body || '(dihapus)'}"</p>
                  <p className="text-[11px] text-amber-700 dark:text-amber-300">Alasan oleh {rep.reporter_name}: {rep.reason}</p>
                  {rep.status === 'menunggu' && (
                    <div className="flex gap-1.5 pt-1">
                      <Button size="sm" variant="danger" onClick={() => handleResolveReport(rep.id, 'delete_message')}>
                        Hapus Pesan
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => handleResolveReport(rep.id, 'dismiss')}>
                        Abaikan
                      </Button>
                    </div>
                  )}
                </div>
              ))
            )
          )}
        </div>
      </div>
    </Modal>
  );
}

export function OrgGroupCreatorModal({
  open,
  onClose,
  onCreated,
  onToast,
}: {
  open: boolean;
  onClose: () => void;
  onCreated: (roomId: string) => Promise<void> | void;
  onToast: (msg: string, isErr?: boolean) => void;
}) {
  const [batches, setBatches] = useState<Array<{ id: string; name: string }>>([]);
  const [scopeType, setScopeType] = useState('angkatan');
  const [batchId, setBatchId] = useState('');
  const [provinceCode, setProvinceCode] = useState('');
  const [bidang, setBidang] = useState('');
  const [roleCode, setRoleCode] = useState('');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [isPrivate, setIsPrivate] = useState(true);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [creating, setCreating] = useState(false);
  const [preview, setPreview] = useState<{
    suggestedName: string;
    totalPersonnelMatched: number;
    eligibleAccountCount: number;
    withoutAccountCount: number;
    sampleMembers: Array<{ personnelId: string; fullName: string; roleLabel: string; provinceName: string; hasAccount: boolean }>;
  } | null>(null);

  useEffect(() => {
    if (!open) return;
    setPreview(null);
    apiGet<{ batches: Array<{ id: string; name: string }> }>('/api/batches')
      .then((res) => {
        setBatches(res.batches || []);
        if (!batchId && res.batches?.[0]) setBatchId(res.batches[0].id);
      })
      .catch(() => {});
  }, [open]);

  const handlePreview = async () => {
    setLoadingPreview(true);
    try {
      const res = await apiPost<{ preview: NonNullable<typeof preview> }>('/api/chat/rooms/org-preview', {
        scopeType,
        batchId: batchId || undefined,
        provinceCode: provinceCode || undefined,
        bidang: bidang || undefined,
        roleCode: roleCode || undefined,
        name: name.trim() || undefined,
      });
      setPreview(res.preview);
      if (!name.trim() && res.preview.suggestedName) {
        setName(res.preview.suggestedName);
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal menghitung pratinjau anggota grup.', true);
    } finally {
      setLoadingPreview(false);
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    try {
      const res = await apiPost<{ ok: boolean; roomId: string }>('/api/chat/rooms/org-create', {
        scopeType,
        batchId: batchId || undefined,
        provinceCode: provinceCode || undefined,
        bidang: bidang || undefined,
        roleCode: roleCode || undefined,
        name: name.trim() || undefined,
        description: description.trim() || undefined,
        isPrivate,
      });
      onToast('Grup organisasi berhasil dibuat dengan anggota tersinkronisasi.');
      onClose();
      await onCreated(res.roomId);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal membuat grup organisasi.', true);
    } finally {
      setCreating(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="Buat Grup Terhubung Struktur Organisasi / Angkatan" maxWidth="max-w-xl">
      <form onSubmit={handleCreate} className="space-y-3 text-xs">
        <p className="text-slate-500">
          Pratinjau target anggota secara real-time sebelum grup dibuat agar hanya personel berakun aktif yang masuk tanpa duplikasi.
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <label className="block font-semibold">
            Jenis Cakupan Organisasi
            <select
              value={scopeType}
              onChange={(e) => {
                setScopeType(e.target.value);
                setPreview(null);
              }}
              className="mt-1 w-full px-2.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
            >
              <option value="angkatan">Grup Angkatan</option>
              <option value="provinsi">Grup Provinsi</option>
              <option value="bidang">Grup Bidang</option>
              <option value="kepengurusan">Grup Kepengurusan Resmi</option>
              <option value="panitia">Grup Panitia Kegiatan</option>
            </select>
          </label>
          <label className="block font-semibold">
            Filter Angkatan (Opsional)
            <select
              value={batchId}
              onChange={(e) => {
                setBatchId(e.target.value);
                setPreview(null);
              }}
              className="mt-1 w-full px-2.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
            >
              <option value="">Semua Angkatan</option>
              {batches.map((b) => (
                <option key={b.id} value={b.id}>{b.name}</option>
              ))}
            </select>
          </label>
          <label className="block font-semibold">
            Filter Provinsi (Opsional)
            <select
              value={provinceCode}
              onChange={(e) => {
                setProvinceCode(e.target.value);
                setPreview(null);
              }}
              className="mt-1 w-full px-2.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
            >
              <option value="">Semua Provinsi / Nasional</option>
              {INDONESIA_PROVINCES.map((p) => (
                <option key={p.code} value={p.code}>{p.name}</option>
              ))}
            </select>
          </label>
          <label className="block font-semibold">
            Filter Bidang (Opsional)
            <select
              value={bidang}
              onChange={(e) => {
                setBidang(e.target.value);
                setPreview(null);
              }}
              className="mt-1 w-full px-2.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
            >
              <option value="">Semua Bidang</option>
              {OFFICIAL_BIDANGS.map((b) => (
                <option key={b.id} value={b.id}>{b.label}</option>
              ))}
            </select>
          </label>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <label className="block font-semibold">
            Nama Grup *
            <input
              required
              minLength={3}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Contoh: Koordinasi Angkatan III"
              className="mt-1 w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
            />
          </label>
          <label className="block font-semibold">
            Filter Peran (Opsional)
            <select
              value={roleCode}
              onChange={(e) => {
                setRoleCode(e.target.value);
                setPreview(null);
              }}
              className="mt-1 w-full px-2.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
            >
              <option value="">Semua Peran</option>
              {(['duta', 'koordinator_wilayah', 'pengurus_nasional', 'sekretariat_nasional'] as const).map((rc) => (
                <option key={rc} value={rc}>{ROLE_LABELS[rc]}</option>
              ))}
            </select>
          </label>
        </div>

        <label className="flex items-center gap-2">
          <input type="checkbox" checked={isPrivate} onChange={(e) => setIsPrivate(e.target.checked)} />
          <span>Jadikan grup tertutup (hanya anggota struktur terpilih)</span>
        </label>

        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" size="sm" variant="secondary" loading={loadingPreview} onClick={handlePreview}>
            <Building2 className="w-3.5 h-3.5" /> Pratinjau Target Anggota (Dry-Run)
          </Button>
        </div>

        {preview && (
          <div className="p-3 rounded-xl border border-sky-200 dark:border-sky-800 bg-sky-50/70 dark:bg-sky-950/30 space-y-2">
            <p className="font-bold text-slate-900 dark:text-white">
              Pratinjau: {preview.totalPersonnelMatched} personel cocok · {preview.eligibleAccountCount} siap ditambahkan ke grup ({preview.withoutAccountCount} belum punya akun aktif)
            </p>
            <div className="max-h-36 overflow-y-auto divide-y divide-sky-200/60 dark:divide-sky-900">
              {preview.sampleMembers.map((m) => (
                <div key={m.personnelId} className="py-1 flex items-center justify-between gap-2 text-[11px]">
                  <span>{m.fullName} ({m.roleLabel} · {m.provinceName})</span>
                  <Badge tone={m.hasAccount ? 'emerald' : 'amber'}>{m.hasAccount ? 'Akun Aktif' : 'Belum Aktif'}</Badge>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="ghost" onClick={onClose}>Batal</Button>
          <Button type="submit" loading={creating}>Buat Grup Terhubung</Button>
        </div>
      </form>
    </Modal>
  );
}

export function MessageEditHistoryModal({
  messageId,
  onClose,
}: {
  messageId: string | null;
  onClose: () => void;
}) {
  const [loading, setLoading] = useState(false);
  const [edits, setEdits] = useState<
    Array<{ id: string; versionNumber: number; previousBody: string; newBody: string; editedByName: string; createdAt: string }>
  >([]);

  useEffect(() => {
    if (!messageId) return;
    setLoading(true);
    apiGet<{ edits: typeof edits }>(`/api/chat/messages/${encodeURIComponent(messageId)}/edits`)
      .then((res) => setEdits(res.edits || []))
      .catch(() => setEdits([]))
      .finally(() => setLoading(false));
  }, [messageId]);

  return (
    <Modal open={Boolean(messageId)} onClose={onClose} title="Riwayat Suntingan Pesan" maxWidth="max-w-lg">
      {loading ? (
        <p className="text-xs text-slate-500 py-4">Memuat riwayat suntingan...</p>
      ) : edits.length === 0 ? (
        <p className="text-xs text-slate-500 py-4">Belum ada catatan suntingan sebelumnya untuk pesan ini.</p>
      ) : (
        <div className="space-y-3 max-h-[60vh] overflow-y-auto text-xs">
          {edits.map((ed) => (
            <div key={ed.id} className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 space-y-1.5">
              <div className="flex items-center justify-between text-[11px] text-slate-500">
                <span className="font-bold text-slate-700 dark:text-slate-200">Versi #{ed.versionNumber} · {ed.editedByName}</span>
                <span>{formatShortWib(ed.createdAt)}</span>
              </div>
              <p className="text-[11px] text-rose-600 line-through">{ed.previousBody}</p>
              <p className="text-slate-800 dark:text-slate-100">{ed.newBody}</p>
            </div>
          ))}
        </div>
      )}
    </Modal>
  );
}

export function LocationShareModal({
  open,
  onClose,
  onSendLocation,
  onToast,
}: {
  open: boolean;
  onClose: () => void;
  onSendLocation: (payload: {
    locationLat: number;
    locationLng: number;
    locationLabel: string;
    locationConsent: true;
    locationDurationMinutes: number;
  }) => Promise<void>;
  onToast: (msg: string, isErr?: boolean) => void;
}) {
  const [lat, setLat] = useState('-6.175392');
  const [lng, setLng] = useState('106.827153');
  const [label, setLabel] = useState('Lokasi Kegiatan Lapangan');
  const [durationMinutes, setDurationMinutes] = useState('60');
  const [consent, setConsent] = useState(false);
  const [sending, setSending] = useState(false);

  const handleUseBrowserGps = () => {
    if (!navigator.geolocation) {
      onToast('Perangkat/browser tidak mendukung pembacaan lokasi GPS otomatis.', true);
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLat(pos.coords.latitude.toFixed(6));
        setLng(pos.coords.longitude.toFixed(6));
        onToast('Koordinat GPS perangkat berhasil diambil.');
      },
      () => onToast('Izin lokasi ditolak atau gagal membaca koordinat GPS.', true)
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!consent) {
      onToast('Centang persetujuan eksplisit sebelum membagikan lokasi.', true);
      return;
    }
    const latNum = Number(lat);
    const lngNum = Number(lng);
    if (!Number.isFinite(latNum) || !Number.isFinite(lngNum)) {
      onToast('Koordinat lintang dan bujur harus berupa angka valid.', true);
      return;
    }
    setSending(true);
    try {
      await onSendLocation({
        locationLat: latNum,
        locationLng: lngNum,
        locationLabel: label.trim() || 'Titik Lokasi Terbagi',
        locationConsent: true,
        locationDurationMinutes: Number(durationMinutes) || 60,
      });
      setConsent(false);
      onClose();
    } finally {
      setSending(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="Bagikan Lokasi (Dengan Persetujuan & Batas Waktu)" maxWidth="max-w-md">
      <form onSubmit={handleSubmit} className="space-y-3 text-xs">
        <p className="text-slate-500">
          Koordinat hanya dibagikan ke ruang ini setelah Anda memberikan persetujuan eksplisit dan otomatis berakhir saat batas waktu habis (atau kapan saja Anda hentikan).
        </p>
        <Button type="button" size="sm" variant="secondary" onClick={handleUseBrowserGps}>
          <MapPin className="w-3.5 h-3.5" /> Ambil Koordinat Perangkat Saat Ini
        </Button>
        <div className="grid grid-cols-2 gap-2">
          <label className="block font-semibold">
            Latitude (Lintang)
            <input required value={lat} onChange={(e) => setLat(e.target.value)} className="mt-1 w-full px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono" />
          </label>
          <label className="block font-semibold">
            Longitude (Bujur)
            <input required value={lng} onChange={(e) => setLng(e.target.value)} className="mt-1 w-full px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono" />
          </label>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <label className="block font-semibold">
            Keterangan Lokasi
            <input required value={label} onChange={(e) => setLabel(e.target.value)} className="mt-1 w-full px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900" />
          </label>
          <label className="block font-semibold">
            Batas Waktu Berbagi
            <select value={durationMinutes} onChange={(e) => setDurationMinutes(e.target.value)} className="mt-1 w-full px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900">
              <option value="15">15 Menit</option>
              <option value="60">1 Jam (60 Menit)</option>
              <option value="240">4 Jam</option>
              <option value="480">8 Jam</option>
            </select>
          </label>
        </div>
        <label className="flex items-start gap-2 p-2.5 rounded-xl bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 cursor-pointer">
          <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} className="mt-0.5" />
          <span>Saya menyetujui secara sadar dan sukarela untuk membagikan koordinat lokasi ini selama {durationMinutes} menit.</span>
        </label>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>Batal</Button>
          <Button type="submit" loading={sending} disabled={!consent}>Bagikan Lokasi</Button>
        </div>
      </form>
    </Modal>
  );
}

export function StatusComposerModal({
  open,
  onClose,
  directoryUsers,
  onCreated,
  onToast,
}: {
  open: boolean;
  onClose: () => void;
  directoryUsers: ChatDirectoryUser[];
  onCreated: () => Promise<void> | void;
  onToast: (msg: string, isErr?: boolean) => void;
}) {
  const [textBody, setTextBody] = useState('');
  const [audienceScope, setAudienceScope] = useState<'all' | 'same_province' | 'same_batch' | 'admins_only' | 'custom_users'>('all');
  const [bgTone, setBgTone] = useState<'sky' | 'emerald' | 'amber' | 'slate'>('sky');
  const [durationHours, setDurationHours] = useState('24');
  const [customIds, setCustomIds] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await apiPost('/api/chat/statuses', {
        textBody: textBody.trim(),
        audienceScope,
        bgTone,
        durationHours: Number(durationHours) || 24,
        audienceUserIds: audienceScope === 'custom_users' ? customIds : [],
      });
      setTextBody('');
      setCustomIds([]);
      onToast('Pembaruan status singkat diterbitkan.');
      onClose();
      await onCreated();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal menerbitkan status.', true);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="Buat Status / Pembaruan Singkat" maxWidth="max-w-lg">
      <form onSubmit={handleSubmit} className="space-y-3 text-xs">
        <label className="block font-semibold">
          Isi Pembaruan Singkat (maks. 500 karakter) *
          <textarea
            required
            minLength={2}
            maxLength={500}
            rows={3}
            value={textBody}
            onChange={(e) => setTextBody(e.target.value)}
            placeholder="Contoh: Sedang bertugas peliputan sosialisasi DPBI di Bandung hingga pukul 16.00 WIB."
            className="mt-1 w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
          />
        </label>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          <label className="block font-semibold">
            Batasan Audiens
            <select
              value={audienceScope}
              onChange={(e) => setAudienceScope(e.target.value as typeof audienceScope)}
              className="mt-1 w-full px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
            >
              <option value="all">Semua Anggota Aktif</option>
              <option value="same_province">Hanya Provinsi Saya</option>
              <option value="same_batch">Hanya Angkatan Saya</option>
              <option value="admins_only">Hanya Pengurus &amp; Korwil</option>
              <option value="custom_users">Pilih Kontak Tertentu</option>
            </select>
          </label>
          <label className="block font-semibold">
            Masa Tayang
            <select
              value={durationHours}
              onChange={(e) => setDurationHours(e.target.value)}
              className="mt-1 w-full px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
            >
              <option value="6">6 Jam</option>
              <option value="12">12 Jam</option>
              <option value="24">24 Jam</option>
              <option value="48">48 Jam</option>
            </select>
          </label>
          <label className="block font-semibold">
            Warna Kartu
            <select
              value={bgTone}
              onChange={(e) => setBgTone(e.target.value as typeof bgTone)}
              className="mt-1 w-full px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
            >
              <option value="sky">Biru DPBI</option>
              <option value="emerald">Hijau Lapangan</option>
              <option value="amber">Kuning Sorotan</option>
              <option value="slate">Netral Gelap</option>
            </select>
          </label>
        </div>

        {audienceScope === 'custom_users' && (
          <div className="p-2.5 rounded-xl border border-slate-200 dark:border-slate-700 space-y-1.5 max-h-44 overflow-y-auto">
            <p className="font-bold text-slate-700 dark:text-slate-200">Pilih Penerima Audiens Khusus ({customIds.length} dipilih)</p>
            {directoryUsers.map((u) => {
              const checked = customIds.includes(u.id);
              return (
                <label key={u.id} className="flex items-center gap-2 py-0.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={(e) =>
                      setCustomIds((prev) => (e.target.checked ? [...prev, u.id] : prev.filter((x) => x !== u.id)))
                    }
                  />
                  <span>{u.fullName}</span>
                  <span className="text-[10px] text-slate-500">({u.roleLabel})</span>
                </label>
              );
            })}
          </div>
        )}

        <div className="flex justify-end gap-2 pt-1">
          <Button type="button" variant="ghost" onClick={onClose}>Batal</Button>
          <Button type="submit" loading={saving}>Terbitkan Status</Button>
        </div>
      </form>
    </Modal>
  );
}

const AUDIENCE_LABELS: Record<string, string> = {
  all: 'Semua Anggota',
  same_province: 'Provinsi yang Sama',
  same_batch: 'Angkatan yang Sama',
  admins_only: 'Khusus Pengurus & Korwil',
  custom_users: 'Kontak Tertentu',
};

const TONE_CLASSES: Record<string, string> = {
  sky: 'bg-[#0284C7] text-white',
  emerald: 'bg-emerald-700 text-white',
  amber: 'bg-amber-600 text-white',
  slate: 'bg-slate-800 text-white',
};

export function StatusViewerModal({
  status,
  currentUserId,
  canModerate,
  onClose,
  onChanged,
  onToast,
}: {
  status: ChatStatusItem | null;
  currentUserId: string;
  canModerate: boolean;
  onClose: () => void;
  onChanged: () => Promise<void> | void;
  onToast: (msg: string, isErr?: boolean) => void;
}) {
  useEffect(() => {
    if (!status) return;
    if (!status.myViewed && status.userId !== currentUserId) {
      apiPost(`/api/chat/statuses/${status.id}/view`, {})
        .then(() => onChanged())
        .catch(() => {});
    }
  }, [status?.id]);

  if (!status) return null;
  const canDelete = status.userId === currentUserId || canModerate;

  return (
    <Modal open={Boolean(status)} onClose={onClose} title={`Status dari ${status.userName}`} maxWidth="max-w-md">
      <div className="space-y-3 text-xs">
        <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500">
          <span>{status.userRoleLabel}</span>
          <Badge tone="sky">{AUDIENCE_LABELS[status.audienceScope] || status.audienceScope}</Badge>
        </div>

        <div className={`p-5 rounded-2xl shadow-sm ${TONE_CLASSES[status.bgTone] || TONE_CLASSES.sky}`}>
          <p className="text-sm font-medium whitespace-pre-wrap leading-relaxed">{status.textBody}</p>
        </div>

        <div className="flex items-center justify-between text-[11px] text-slate-500">
          <span>Tayang s.d. {formatShortWib(status.expiresAt)}</span>
          <span className="inline-flex items-center gap-1 font-semibold">
            <Eye className="w-3.5 h-3.5" /> {status.viewCount} dilihat
          </span>
        </div>

        {status.viewers && status.viewers.length > 0 && (
          <div className="p-2.5 rounded-xl border border-slate-200 dark:border-slate-700 max-h-36 overflow-y-auto space-y-1">
            <p className="font-bold text-[11px] text-slate-700 dark:text-slate-200">Daftar Pembaca Status</p>
            {status.viewers.map((v, idx) => (
              <div key={idx} className="flex items-center justify-between text-[11px]">
                <span>{v.userName}</span>
                <span className="text-slate-400">{formatShortWib(v.viewedAt)}</span>
              </div>
            ))}
          </div>
        )}

        <div className="flex justify-end gap-2">
          {canDelete && (
            <Button
              size="sm"
              variant="danger"
              onClick={async () => {
                try {
                  await apiDelete(`/api/chat/statuses/${status.id}`);
                  onToast('Status dihapus.');
                  onClose();
                  await onChanged();
                } catch (err) {
                  onToast(err instanceof Error ? err.message : 'Gagal menghapus status.', true);
                }
              }}
            >
              <Trash2 className="w-3.5 h-3.5" /> Hapus Status
            </Button>
          )}
          <Button size="sm" variant="ghost" onClick={onClose}>Tutup</Button>
        </div>
      </div>
    </Modal>
  );
}

export function WebRtcCallModal({
  open,
  room,
  currentUserId,
  capabilities,
  activeCall,
  incomingSignals,
  onClearSignals,
  onCallUpdated,
  onClose,
  onToast,
}: {
  open: boolean;
  room: ChatRoomSummary | null;
  currentUserId: string;
  capabilities: CallCapabilitiesInfo | null;
  activeCall: ChatCallSessionItem | null;
  incomingSignals: Array<{ id?: string; callId: string; fromUserId: string; signalType: 'offer' | 'answer' | 'ice_candidate'; payload: unknown }>;
  onClearSignals: (callId: string) => void;
  onCallUpdated: (call: ChatCallSessionItem | null) => void;
  onClose: () => void;
  onToast: (msg: string, isErr?: boolean) => void;
}) {
  const [recentCalls, setRecentCalls] = useState<ChatCallSessionItem[]>([]);
  const [starting, setStarting] = useState(false);
  const [micMuted, setMicMuted] = useState(false);
  const [camOff, setCamOff] = useState(false);
  const [rtcState, setRtcState] = useState<string>('siap');
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteMediaRef = useRef<HTMLVideoElement | null>(null);
  const processedSignalsRef = useRef<Set<string>>(new Set());

  const cleanupPeer = () => {
    if (pcRef.current) {
      pcRef.current.onicecandidate = null;
      pcRef.current.ontrack = null;
      pcRef.current.close();
      pcRef.current = null;
    }
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((t) => t.stop());
      localStreamRef.current = null;
    }
    processedSignalsRef.current.clear();
    setMicMuted(false);
    setCamOff(false);
    setRtcState('siap');
  };

  useEffect(() => {
    if (!open || !room) return;
    apiGet<{ calls: ChatCallSessionItem[] }>(`/api/chat/rooms/${room.id}/calls`)
      .then((res) => setRecentCalls(res.calls || []))
      .catch(() => {});
  }, [open, room?.id, activeCall?.id, activeCall?.status]);

  useEffect(() => {
    if (!activeCall || activeCall.status === 'ended' || activeCall.status === 'declined') {
      cleanupPeer();
    }
    return () => {
      if (!open) cleanupPeer();
    };
  }, [activeCall?.id, activeCall?.status, open]);

  const applySignals = async (
    pc: RTCPeerConnection,
    callId: string,
    sigs: Array<{ id?: string; fromUserId: string; signalType: 'offer' | 'answer' | 'ice_candidate'; payload: unknown }>
  ) => {
    const ordered = [...sigs].sort((a, b) => {
      const rank = (t: string) => (t === 'offer' || t === 'answer' ? 0 : 1);
      return rank(a.signalType) - rank(b.signalType);
    });
    for (const sig of ordered) {
      const sigKey = sig.id || `${sig.fromUserId}:${sig.signalType}:${JSON.stringify(sig.payload)}`;
      if (processedSignalsRef.current.has(sigKey)) continue;
      processedSignalsRef.current.add(sigKey);
      try {
        if (sig.signalType === 'offer') {
          await pc.setRemoteDescription(new RTCSessionDescription(sig.payload as RTCSessionDescriptionInit));
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          await apiPost(`/api/chat/calls/${callId}/signal`, {
            signalType: 'answer',
            payload: answer,
          });
          setRtcState('terhubung');
        } else if (sig.signalType === 'answer') {
          await pc.setRemoteDescription(new RTCSessionDescription(sig.payload as RTCSessionDescriptionInit));
          setRtcState('terhubung');
        } else if (sig.signalType === 'ice_candidate') {
          await pc.addIceCandidate(new RTCIceCandidate(sig.payload as RTCIceCandidateInit));
        }
      } catch {
        // ignore stale candidate ordering
      }
    }
  };

  const setupPeerConnection = async (call: ChatCallSessionItem, isInitiator: boolean) => {
    if (typeof RTCPeerConnection === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      onToast('Browser Anda belum mendukung WebRTC atau izin perangkat media tidak tersedia.', true);
      return null;
    }
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: true,
      video: call.callType === 'video',
    });
    localStreamRef.current = stream;
    if (localVideoRef.current) {
      localVideoRef.current.srcObject = stream;
    }

    const pc = new RTCPeerConnection({
      iceServers: capabilities?.iceServers?.length ? capabilities.iceServers : [{ urls: 'stun:stun.l.google.com:19302' }],
    });
    pcRef.current = pc;
    stream.getTracks().forEach((track) => pc.addTrack(track, stream));

    pc.onicecandidate = (ev) => {
      if (ev.candidate) {
        apiPost(`/api/chat/calls/${call.id}/signal`, {
          signalType: 'ice_candidate',
          payload: ev.candidate.toJSON(),
        }).catch(() => {});
      }
    };
    pc.ontrack = (ev) => {
      if (remoteMediaRef.current && ev.streams[0]) {
        remoteMediaRef.current.srcObject = ev.streams[0];
      }
    };
    pc.onconnectionstatechange = () => {
      setRtcState(pc.connectionState);
    };

    if (isInitiator) {
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      await apiPost(`/api/chat/calls/${call.id}/signal`, {
        signalType: 'offer',
        payload: offer,
      });
      setRtcState('menghubungi');
    }
    return pc;
  };

  useEffect(() => {
    if (!activeCall || !pcRef.current || incomingSignals.length === 0) return;
    const relevant = incomingSignals.filter((s) => s.callId === activeCall.id && s.fromUserId !== currentUserId);
    if (relevant.length === 0) return;

    const pc = pcRef.current;
    const process = async () => {
      await applySignals(pc, activeCall.id, relevant);
      onClearSignals(activeCall.id);
    };
    void process();
  }, [incomingSignals, activeCall?.id, rtcState, currentUserId]);

  if (!room) return null;
  const isDm = room.roomKind === 'dm';
  const groupCallBlocked = !isDm && !capabilities?.sfuConfigured;

  const handleStartCall = async (callType: 'audio' | 'video') => {
    setStarting(true);
    try {
      const res = await apiPost<{ ok: boolean; call: ChatCallSessionItem }>(`/api/chat/rooms/${room.id}/calls`, { callType });
      onCallUpdated(res.call);
      await setupPeerConnection(res.call, true);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal memulai panggilan.', true);
    } finally {
      setStarting(false);
    }
  };

  const handleAcceptCall = async () => {
    if (!activeCall) return;
    try {
      await apiPost(`/api/chat/calls/${activeCall.id}/respond`, { action: 'accept' });
      onCallUpdated({ ...activeCall, status: 'active' });
      const pc = await setupPeerConnection(activeCall, false);
      if (pc) {
        const queued = incomingSignals.filter((s) => s.callId === activeCall.id && s.fromUserId !== currentUserId);
        const replayed = await apiGet<{
          signals: Array<{ id?: string; fromUserId: string; signalType: 'offer' | 'answer' | 'ice_candidate'; payload: unknown }>;
        }>(`/api/chat/calls/${activeCall.id}/signals`).catch(() => ({ signals: [] }));
        const combined = [...(replayed.signals || []), ...queued];
        if (combined.length > 0) {
          await applySignals(pc, activeCall.id, combined);
          onClearSignals(activeCall.id);
        }
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal menjawab panggilan.', true);
    }
  };

  const handleRespondEnd = async (action: 'decline' | 'end') => {
    if (!activeCall) return;
    try {
      await apiPost(`/api/chat/calls/${activeCall.id}/respond`, { action });
    } catch {
      // ignore
    }
    cleanupPeer();
    onCallUpdated(null);
  };

  return (
    <Modal open={open} onClose={onClose} title={`Panggilan Suara & Video · ${room.name}`} maxWidth="max-w-xl">
      <div className="space-y-3 text-xs">
        {/* Honest Infrastructure Diagnostics */}
        {capabilities && (
          <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/80 dark:bg-slate-800/40 space-y-1.5">
            <p className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
              <Server className="w-3.5 h-3.5 text-[#0284C7]" /> Status Infrastruktur WebRTC &amp; Media Server
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[11px]">
              <div className="p-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-700">
                <p className="font-semibold text-slate-500">Panggilan 1-on-1 (WebRTC P2P)</p>
                <p className={`font-bold ${capabilities.turnConfigured ? 'text-emerald-700 dark:text-emerald-300' : 'text-amber-700 dark:text-amber-300'}`}>
                  {capabilities.p2pAudioVideoLabel}
                </p>
              </div>
              <div className="p-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-700">
                <p className="font-semibold text-slate-500">Panggilan Grup (&gt;2 Peserta)</p>
                <p className={`font-bold ${capabilities.sfuConfigured ? 'text-emerald-700 dark:text-emerald-300' : 'text-rose-700 dark:text-rose-300'}`}>
                  {capabilities.groupCallLabel}
                </p>
              </div>
            </div>
            {!capabilities.turnConfigured && (
              <p className="text-[10px] text-amber-700 dark:text-amber-300 flex items-center gap-1">
                <AlertTriangle className="w-3 h-3 shrink-0" />
                <span>
                  TURN Server belum diset (<code className="font-mono">TURN_SERVER_URL</code>) — panggilan P2P berjalan langsung via STUN pada jaringan yang kompatibel.
                </span>
              </p>
            )}
          </div>
        )}

        {/* Active Call Canvas or Start Call Actions */}
        {activeCall && activeCall.roomId === room.id ? (
          <div className="p-4 rounded-2xl border border-sky-200 dark:border-sky-800 bg-sky-50/70 dark:bg-sky-950/30 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <p className="font-bold text-sm text-slate-900 dark:text-white">
                  {activeCall.callType === 'video' ? 'Panggilan Video' : 'Panggilan Suara'} ({activeCall.status.toUpperCase()})
                </p>
                <p className="text-[11px] text-slate-500">
                  Pemrakarsa: {activeCall.initiatorName} · Koneksi ICE: <span className="font-mono font-semibold">{rtcState}</span>
                </p>
              </div>
              <Badge tone={activeCall.status === 'active' ? 'emerald' : 'amber'}>{activeCall.status}</Badge>
            </div>

            <div className={`grid gap-2 ${activeCall.callType === 'video' ? 'grid-cols-2' : 'grid-cols-1'}`}>
              <video
                ref={remoteMediaRef}
                autoPlay
                playsInline
                className={`w-full rounded-xl bg-slate-900 object-cover ${activeCall.callType === 'video' ? 'h-40' : 'h-10'}`}
              />
              {activeCall.callType === 'video' && (
                <video
                  ref={localVideoRef}
                  autoPlay
                  muted
                  playsInline
                  className="w-full h-40 rounded-xl bg-slate-800 object-cover border border-slate-700"
                />
              )}
            </div>

            <div className="flex flex-wrap items-center justify-center gap-2">
              {activeCall.status === 'ringing' && activeCall.initiatorUserId !== currentUserId && (
                <>
                  <Button size="sm" onClick={handleAcceptCall}>
                    <Phone className="w-3.5 h-3.5" /> Terima Panggilan
                  </Button>
                  <Button size="sm" variant="danger" onClick={() => handleRespondEnd('decline')}>
                    <PhoneOff className="w-3.5 h-3.5" /> Tolak
                  </Button>
                </>
              )}
              {(activeCall.status === 'active' || activeCall.initiatorUserId === currentUserId) && (
                <>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      const next = !micMuted;
                      setMicMuted(next);
                      localStreamRef.current?.getAudioTracks().forEach((t) => { t.enabled = !next; });
                    }}
                  >
                    {micMuted ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
                    {micMuted ? 'Nyalakan Mikrofon' : 'Bisukan Mikrofon'}
                  </Button>
                  {activeCall.callType === 'video' && (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        const next = !camOff;
                        setCamOff(next);
                        localStreamRef.current?.getVideoTracks().forEach((t) => { t.enabled = !next; });
                      }}
                    >
                      {camOff ? <VideoOff className="w-3.5 h-3.5" /> : <Video className="w-3.5 h-3.5" />}
                      {camOff ? 'Nyalakan Kamera' : 'Matikan Kamera'}
                    </Button>
                  )}
                  <Button size="sm" variant="danger" onClick={() => handleRespondEnd('end')}>
                    <PhoneOff className="w-3.5 h-3.5" /> Akhiri Panggilan
                  </Button>
                </>
              )}
            </div>
          </div>
        ) : groupCallBlocked ? (
          <div className="p-3.5 rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30 space-y-1.5">
            <p className="font-bold text-amber-900 dark:text-amber-200">
              Panggilan Grup Memerlukan Konfigurasi Server SFU
            </p>
            <p className="text-[11px] text-amber-800 dark:text-amber-300 leading-relaxed">
              Demi kejujuran kapasitas infrastruktur, panggilan suara/video grup (&gt;2 peserta) dinonaktifkan sampai server SFU eksternal dikonfigurasi pada variabel lingkungan server (<code className="font-mono">SFU_WS_URL</code> atau <code className="font-mono">SFU_API_URL</code>). Panggilan suara &amp; video P2P 1-on-1 tetap tersedia pada ruang Obrolan Pribadi (DM).
            </p>
          </div>
        ) : (
          <div className="flex flex-wrap gap-2">
            <Button size="sm" loading={starting} disabled={!room.canPost} onClick={() => handleStartCall('audio')} className="flex-1">
              <Phone className="w-3.5 h-3.5" /> Mulai Panggilan Suara
            </Button>
            <Button size="sm" variant="secondary" loading={starting} disabled={!room.canPost} onClick={() => handleStartCall('video')} className="flex-1">
              <Video className="w-3.5 h-3.5" /> Mulai Panggilan Video
            </Button>
          </div>
        )}

        {/* Recent Call Sessions */}
        <div className="space-y-1.5 pt-2 border-t border-slate-200 dark:border-slate-800">
          <p className="font-bold text-slate-800 dark:text-slate-200">Riwayat Sesi Panggilan Ruang</p>
          {recentCalls.length === 0 ? (
            <p className="text-[11px] text-slate-500">Belum ada sesi panggilan di ruang ini.</p>
          ) : (
            <div className="max-h-36 overflow-y-auto space-y-1">
              {recentCalls.map((c) => (
                <div key={c.id} className="p-2 rounded-lg border border-slate-200 dark:border-slate-800 flex items-center justify-between text-[11px]">
                  <span>
                    {c.callType === 'video' ? 'Video' : 'Suara'} · {c.initiatorName} ({c.topology})
                  </span>
                  <span className="text-slate-500">{c.status} · {formatShortWib(c.startedAt)}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
}
