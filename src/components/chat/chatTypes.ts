export type RoomKind = 'dm' | 'group' | 'channel';

export interface DmPeerSummary {
  id: string;
  fullName: string;
  role: string;
  roleLabel: string;
  provinceCode: string | null;
  avatarFileId: string | null;
  blockedByMe: boolean;
  blockedMe: boolean;
}

export interface ChatRoomSummary {
  id: string;
  slug: string;
  name: string;
  rawName: string;
  description: string;
  roomType: string;
  roomKind: RoomKind;
  isPrivate: boolean;
  isVerified: boolean;
  verifiedBy: string | null;
  verifiedAt: string | null;
  verificationNote?: string | null;
  communityId: string | null;
  rulesText: string;
  whoCanPost: 'all' | 'admins';
  whoCanEditInfo: 'all' | 'admins';
  whoCanInvite: 'all' | 'admins';
  joinApprovalRequired: boolean;
  followerCount: number;
  memberCount: number;
  isMember: boolean;
  memberStatus?: 'active' | 'kicked' | 'left' | null;
  kickedAt?: string | null;
  memberRole: string | null;
  isOwner: boolean;
  avatarFileId?: string | null;
  scopeProvinceCode: string | null;
  scopeBidang: string | null;
  isReadOnlyForMembers: boolean;
  archivedAt: string | null;
  suspendedAt: string | null;
  suspendedReason?: string | null;
  unreadCount: number;
  markedUnread: boolean;
  isPinnedByUser: boolean;
  isArchivedByUser: boolean;
  isMuted: boolean;
  notificationMode?: 'all' | 'mentions_only' | 'muted';
  hidePreview?: boolean;
  readReceiptOverride?: 'inherit' | 'always_on' | 'always_off';
  disappearingTtlHours?: number | null;
  pinnedCount: number;
  canPost: boolean;
  canModerate: boolean;
  dmPeer: DmPeerSummary | null;
  lastMessage: {
    id: string;
    senderName: string;
    messageType: string;
    body: string;
    createdAt: string;
  } | null;
  updatedAt: string;
}

export interface ChatCommunityItem {
  id: string;
  slug: string;
  name: string;
  description: string;
  announcementRoomId: string | null;
  roomCount?: number;
  rooms: Array<{
    id: string;
    name: string;
    roomKind: RoomKind;
    isPrivate: boolean;
    isVerified: boolean;
    unreadCount: number;
  }>;
}

export interface ChatPollOption {
  index: number;
  label: string;
  votes: number;
}

export interface ChatPollData {
  question: string;
  options: ChatPollOption[];
  myVote: number | null;
  totalVotes: number;
}

export interface ChatReactionItem {
  emoji: string;
  count: number;
  mine: boolean;
}

export interface ChatMessageItem {
  id: string;
  roomId: string;
  senderUserId: string;
  senderName: string;
  senderRole: string;
  senderRoleLabel: string;
  replyTo: { id: string; senderName: string; body: string } | null;
  messageType: string;
  body: string;
  attachmentFileId: string | null;
  attachmentName: string | null;
  attachmentMime: string | null;
  mediaDurationSec: number | null;
  isPinned: boolean;
  pinnedBy: string | null;
  isEdited: boolean;
  editedAt: string | null;
  forwardedFromName: string | null;
  sharedEntityType: string | null;
  sharedEntityId: string | null;
  sharedAccessRestricted: boolean;
  publishStatus: string;
  scheduledFor: string | null;
  isStarred: boolean;
  deliveryStatus: 'sent' | 'delivered' | 'read';
  poll: ChatPollData | null;
  locationLat?: number | null;
  locationLng?: number | null;
  locationLabel?: string | null;
  locationConsent?: boolean;
  locationExpiresAt?: string | null;
  locationExpired?: boolean;
  expiresAt?: string | null;
  evidenceHold?: boolean;
  evidenceHoldReason?: string | null;
  createdAt: string;
  reactions: ChatReactionItem[];
}

export interface ChatMemberItem {
  userId: string;
  fullName: string;
  role: string;
  roleLabel: string;
  memberRole: string;
  avatarFileId: string | null;
  lastReadAt: string | null;
}

export interface ChatDirectoryUser {
  id: string;
  fullName: string;
  role: string;
  roleLabel: string;
  provinceCode: string | null;
  provinceName: string | null;
  bidang: string | null;
  avatarFileId: string | null;
  blockedByMe: boolean;
  canStartDm: boolean;
}

export interface ChatPrivacySettings {
  allowDmFrom: 'all' | 'same_province' | 'admins_only' | 'none';
  showReadReceipts: boolean;
  blockedUserIds: string[];
}

export interface RoomInviteItem {
  id: string;
  room_id: string;
  token_preview: string;
  created_by_name: string;
  expires_at: string | null;
  max_uses: number | null;
  use_count: number;
  require_approval: number;
  revoked_at: string | null;
  created_at: string;
}

export interface JoinRequestItem {
  id: string;
  room_id: string;
  user_id: string;
  user_name: string;
  note: string;
  status: string;
  created_at: string;
}

export interface RoomMediaGalleryData {
  media: Array<{
    messageId: string;
    fileId: string;
    fileName: string;
    mimeType: string;
    senderName: string;
    createdAt: string;
  }>;
  files: Array<{
    messageId: string;
    fileId: string;
    fileName: string;
    mimeType: string;
    senderName: string;
    createdAt: string;
  }>;
  links: Array<{
    messageId: string;
    url: string;
    senderName: string;
    createdAt: string;
  }>;
}

export interface StarredMessageItem {
  messageId: string;
  roomId: string;
  roomName: string;
  roomKind: string;
  senderName: string;
  body: string;
  createdAt: string;
  starredAt: string;
}

export interface ChatReportItem {
  id: string;
  message_id: string;
  room_id: string;
  room_name?: string;
  message_body?: string;
  sender_name?: string;
  reporter_name: string;
  reason: string;
  status: string;
  created_at: string;
}

export interface AdminCommsOverview {
  stats: {
    totalGroups: number;
    totalChannels: number;
    verifiedChannels: number;
    totalCommunities: number;
    openReports: number;
    activeDmCountAggregateOnly: number;
  };
  channels: ChatRoomSummary[];
  groups: ChatRoomSummary[];
}

export interface RoomPreferencesData {
  notificationMode: 'all' | 'mentions_only' | 'muted';
  hidePreview: boolean;
  readReceiptOverride: 'inherit' | 'always_on' | 'always_off';
  disappearingTtlHours: number | null;
}

export interface ChatStatusItem {
  id: string;
  userId: string;
  userName: string;
  userRole: string;
  userRoleLabel: string;
  provinceCode: string | null;
  batchId: string | null;
  textBody: string;
  bgTone: 'sky' | 'emerald' | 'amber' | 'slate';
  audienceScope: 'all' | 'same_province' | 'same_batch' | 'admins_only' | 'custom_users';
  expiresAt: string;
  createdAt: string;
  viewCount: number;
  myViewed: boolean;
  viewers?: Array<{ userName: string; viewedAt: string }>;
}

export interface CallCapabilitiesInfo {
  signalingReady: boolean;
  signalingTransport: string;
  mediaStorageReady: boolean;
  mediaStorageMode: string;
  stunConfigured: boolean;
  turnConfigured: boolean;
  turnServerLabel: string | null;
  sfuConfigured: boolean;
  sfuProvider: string | null;
  p2pAudioVideoStatus: 'siap_penuh_turn' | 'terbatas_stun_p2p';
  p2pAudioVideoLabel: string;
  groupCallStatus: 'siap_sfu' | 'memerlukan_sfu';
  groupCallLabel: string;
  iceServers: Array<{ urls: string | string[]; username?: string; credential?: string }>;
}

export interface ChatCallSessionItem {
  id: string;
  roomId: string;
  roomName?: string;
  callType: 'audio' | 'video';
  topology: 'p2p' | 'sfu_group';
  initiatorUserId: string;
  initiatorName: string;
  status: 'ringing' | 'active' | 'declined' | 'ended';
  turnConfigured?: boolean;
  sfuConfigured?: boolean;
  startedAt: string;
  answeredAt?: string | null;
  endedAt?: string | null;
  endReason?: string | null;
}
