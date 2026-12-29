export type RoleCode =
  | 'super_admin'
  | 'wakil_super_admin'
  | 'penanggung_jawab'
  | 'pengurus_nasional'
  | 'sekretariat_nasional'
  | 'koordinator_wilayah'
  | 'duta'
  | 'alumni';

export type OfficialBidang =
  | 'Bidang Administrasi & Organisasi'
  | 'Bidang Program & Operasional'
  | 'Bidang Pengembangan Wilayah'
  | 'Bidang Pendidikan & Kebudayaan'
  | 'Bidang Hubungan & Kemitraan'
  | 'Bidang Media, Publikasi & Teknologi';

export type PermissionAction =
  | 'view'
  | 'create'
  | 'edit'
  | 'delete'
  | 'approve'
  | 'reject'
  | 'review'
  | 'download'
  | 'export'
  | 'assign'
  | 'manage'
  | 'publish'
  | 'archive'
  | 'restore'
  | 'configure';

export type ModuleCode =
  | 'dashboard'
  | 'command_center'
  | 'organisasi'
  | 'personalia'
  | 'wilayah'
  | 'angkatan'
  | 'proposal'
  | 'lkl'
  | 'laporan_koordinator'
  | 'tugas'
  | 'dokumen'
  | 'pengumuman'
  | 'kalender'
  | 'perlindungan'
  | 'evaluasi'
  | 'arsip'
  | 'persetujuan'
  | 'email'
  | 'program'
  | 'persuratan'
  | 'sistem'
  | 'pengaturan';

export type ProvinceStatus =
  | 'aktif'
  | 'dalam_pengembangan'
  | 'dalam_pembinaan'
  | 'belum_terbentuk'
  | 'tidak_aktif';

export type BatchStatus =
  | 'perencanaan'
  | 'pendaftaran'
  | 'seleksi'
  | 'pembekalan'
  | 'aktif'
  | 'evaluasi'
  | 'selesai'
  | 'diarsipkan';

export type ProfileVerificationStatus =
  | 'belum_lengkap'
  | 'menunggu_verifikasi'
  | 'terverifikasi'
  | 'perlu_perbaikan'
  | 'tidak_valid'
  | 'diarsipkan';

export type ProposalStatus =
  | 'draft'
  | 'diajukan'
  | 'pemeriksaan_administrasi'
  | 'pemeriksaan_wilayah'
  | 'menunggu_persetujuan_nasional'
  | 'perlu_revisi'
  | 'disetujui'
  | 'ditolak'
  | 'dibatalkan'
  | 'diarsipkan';

export type LklStatus =
  | 'draft'
  | 'diajukan'
  | 'menunggu_pemeriksaan'
  | 'perlu_revisi'
  | 'diterima'
  | 'ditolak'
  | 'diarsipkan';

export type TaskStatus =
  | 'draf'
  | 'diterbitkan'
  | 'diterima'
  | 'belum_dimulai'
  | 'dikerjakan'
  | 'menunggu'
  | 'menunggu_pemeriksaan'
  | 'perlu_revisi'
  | 'perlu_perhatian'
  | 'selesai'
  | 'diarsipkan'
  | 'dibatalkan';

export interface TemporaryPermissionRecord {
  id: string;
  userId: string;
  userName?: string;
  module: ModuleCode;
  action: PermissionAction;
  provinceCode: string | null;
  reason: string;
  grantedById: string;
  grantedByName: string;
  startsAt: string;
  expiresAt: string;
  revokedAt: string | null;
}

export interface AuthUser {
  id: string;
  email: string;
  fullName: string;
  role: RoleCode;
  roleLabel: string;
  bidang: string | null;
  provinceCode: string | null;
  provinceName: string | null;
  batchId: string | null;
  personnelId: string | null;
  avatarFileId?: string | null;
  accountStatus: 'aktif' | 'nonaktif' | 'terkunci' | 'ditangguhkan' | 'dibatalkan' | 'menunggu_aktivasi' | 'menunggu_persetujuan' | 'alumni_terbatas';
  alumniAccessExpiresAt: string | null;
  preferredDensity?: 'nyaman' | 'kompak' | 'cetak';
  permissions: Record<ModuleCode, PermissionAction[]>;
  activeDelegations: DelegationRecord[];
  temporaryPermissions?: TemporaryPermissionRecord[];
}

export type HttpErrorCode = 400 | 401 | 403 | 404 | 410 | 419 | 422 | 429 | 500 | 502 | 503;

export interface RegencyRecord {
  code: string;
  provinceCode: string;
  name: string;
  kind: 'kabupaten' | 'kota';
  status: ProvinceStatus;
  coordinatorName: string | null;
  coachingNote: string | null;
  domicileDutaCount: number;
  assignmentDutaCount: number;
  lklCount: number;
  proposalCount: number;
}

export interface ProvinceRecord {
  code: string;
  name: string;
  island: string;
  status: ProvinceStatus;
  coordinatorId: string | null;
  coordinatorName: string | null;
  logoFileId?: string | null;
  description?: string | null;
  activeDutaCount: number;
  domicileDutaCount?: number;
  assignmentDutaCount?: number;
  alumniCount: number;
  proposalCount: number;
  lklCount: number;
  regencyCount?: number;
  activeRegencyCount?: number;
  monthlyReportSubmitted: boolean;
  finalReportSubmitted: boolean;
  coachingNote: string | null;
  minLat: number;
  maxLat: number;
  minLng: number;
  maxLng: number;
  centerLat: number;
  centerLng: number;
}

export interface DelegationRecord {
  id: string;
  delegateUserId: string;
  delegateName: string;
  grantorUserId: string;
  grantorName: string;
  module: ModuleCode;
  action: PermissionAction;
  provinceCode: string | null;
  startsAt: string;
  endsAt: string;
  reason: string;
  status: 'aktif' | 'dicabut' | 'kedaluwarsa';
}

export interface PersonnelRecord {
  id: string;
  memberNumber: string;
  referenceNumber: string;
  userId: string | null;
  fullName: string;
  nickname: string;
  birthPlace: string;
  birthDate: string;
  gender: string;
  email: string;
  phone: string;
  altContact?: string;
  altPhone?: string;
  nik?: string;
  provinceCode: string;
  provinceName: string;
  assignmentProvinceCode?: string;
  assignmentProvinceName?: string;
  regency: string;
  regencyCode?: string;
  district: string;
  village: string;
  postalCode: string;
  fullAddress: string;
  schoolName: string;
  educationLevel: string;
  gradeClass: string;
  major: string;
  npsn: string;
  nisn: string;
  entryYear: number;
  expectedGradYear: number;
  schoolAddress: string;
  schoolRegency: string;
  schoolProvince: string;
  batchId: string;
  batchName: string;
  positionTitle: string;
  bidang: string;
  roleCode: RoleCode;
  appointedAt: string;
  termStartsAt: string;
  termEndsAt: string;
  personnelStatus: 'aktif' | 'menunggu_verifikasi' | 'menunggu_penetapan' | 'selesai_masa_jabatan' | 'menyelesaikan_masa_jabatan' | 'alumni' | 'mengundurkan_diri' | 'diberhentikan' | 'diarsipkan';
  verificationStatus: ProfileVerificationStatus;
  verificationNote: string | null;
  culturalInterests: string;
  activityInterests: string;
  orgExperience: string;
  skills: string;
  guardianName: string;
  guardianRelation: string;
  guardianPhone: string;
  docsChecklist: {
    pasFoto: boolean;
    kartuPelajar: boolean;
    suratSekolah: boolean;
    izinWali: boolean;
    suratKesediaan: boolean;
  };
  avatarFileId?: string | null;
  archivedAt?: string | null;
  archivedReason?: string | null;
  completenessScore: number;
  restrictedFieldsMasked?: boolean;
  hasAccount?: boolean;
  accountStatus?: string | null;
  invitationStatus?: string | null;
  acceptedAt?: string | null;
  documentCompletenessStatus?: 'belum_lengkap' | 'lengkap' | 'terverifikasi' | 'perlu_perbaikan' | null;
  uploadedDocsCount?: number;
  requiredDocsCount?: number;
  verifiedDocsCount?: number;
  staffCode?: string;
  displayCode?: string;
  codeKind?: 'duta' | 'staff';
  codeKindLabel?: string;
  codeIsLegacy?: boolean;
}

export interface RoleDocumentRequirement {
  id: string;
  roleCode: RoleCode;
  docKey: string;
  label: string;
  description: string;
  category?: string;
  isRequired: boolean;
  allowedFormats: string;
  allowedExtensions?: string;
  maxSizeMb?: number;
  hasExpiry?: boolean;
  expiresDays?: number | null;
  allowDriveLink: boolean;
  sortOrder: number;
}

export interface PersonnelDocumentRecord {
  id: string;
  personnelId: string;
  personnelName?: string;
  memberNumber?: string;
  displayCode?: string;
  provinceCode?: string | null;
  provinceName?: string | null;
  batchId?: string | null;
  batchName?: string | null;
  roleCode: RoleCode;
  docKey: string;
  label: string;
  category?: string;
  sourceType: 'file' | 'drive';
  fileId: string | null;
  fileName: string | null;
  mimeType: string | null;
  driveUrl: string | null;
  driveAccessConfirmed: boolean;
  verificationStatus: 'menunggu_verifikasi' | 'terverifikasi' | 'perlu_perbaikan' | 'tidak_valid';
  verificationNote: string | null;
  verifiedBy: string | null;
  verifiedAt: string | null;
  expiresAt?: string | null;
  currentVersion?: number;
  uploadedBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface BatchRecord {
  id: string;
  batchNumber: number;
  name: string;
  openedAt: string;
  closedAt: string;
  briefingAt: string;
  termStartsAt: string;
  termEndsAt: string;
  durationMonths: number;
  status: BatchStatus;
  activePersonnelCount: number;
  proposalCount: number;
  lklCount: number;
}

export interface ProposalRecord {
  id: string;
  referenceNumber: string;
  version: number;
  title: string;
  applicantPersonnelId: string;
  applicantName: string;
  provinceCode: string;
  provinceName: string;
  batchId: string;
  batchName: string;
  bidang: string;
  category: string;
  riskLevel: 'rendah' | 'sedang' | 'tinggi';
  usesDpbiIdentity: boolean;
  externalPermitNeeded: boolean;
  assignedApproverRole: RoleCode;
  objective: string;
  targetAudience: string;
  eventDate: string;
  eventTime: string;
  location: string;
  picName: string;
  estimatedParticipants: number;
  activityMode: 'luring' | 'daring' | 'hibrida';
  pdfFileId: string | null;
  pdfFileName: string | null;
  status: ProposalStatus;
  decisionNote: string | null;
  decidedBy: string | null;
  decidedAt: string | null;
  slaDueAt?: string | null;
  escalatedTo?: string | null;
  escalatedAt?: string | null;
  cancelledReason?: string | null;
  programId?: string | null;
  softDeletedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface LklRecord {
  id: string;
  referenceNumber: string;
  version: number;
  activityName: string;
  proposalId: string | null;
  proposalRef: string | null;
  submitterPersonnelId: string;
  submitterName: string;
  provinceCode: string;
  provinceName: string;
  regency: string;
  district: string;
  village: string;
  venueName: string;
  venueAddress: string;
  eventDate: string;
  startTime: string;
  endTime: string;
  category: string;
  activityMode: 'luring' | 'daring';
  platformName: string | null;
  platformLink: string | null;
  picName: string;
  participantCount: number;
  summary: string;
  outcomes: string;
  obstacles: string;
  followUp: string;
  pdfFileId: string | null;
  pdfFileName: string | null;
  photoFileIds: string[];
  status: LklStatus;
  reviewNote: string | null;
  reviewedBy: string | null;
  reviewedAt: string | null;
  programId?: string | null;
  createdAt: string;
}

export interface TaskRecord {
  id: string;
  referenceNumber: string;
  title: string;
  description: string;
  priority: 'rendah' | 'sedang' | 'tinggi' | 'mendesak';
  status: TaskStatus;
  deadline: string;
  provinceCode: string | null;
  provinceName: string | null;
  batchId: string | null;
  assigneeId: string;
  assigneeName: string;
  creatorName: string;
  checklist: { id: string; text: string; done: boolean }[];
  attachmentFileId?: string | null;
  attachmentFileName?: string | null;
  proposalId?: string | null;
  lklId?: string | null;
  eventId?: string | null;
  programId?: string | null;
  dependsOnTaskId?: string | null;
  category?: string | null;
  instructions?: string;
  completionIndicator?: string;
  evidenceFileId?: string | null;
  evidenceNote?: string;
  acceptedAt?: string | null;
  submittedReviewAt?: string | null;
  archivedAt?: string | null;
  lastRemindedAt?: string | null;
  isTemplate: boolean;
  recurrence: 'tidak' | 'bulanan' | 'mingguan';
  version?: number;
  updatedAt?: string;
  commentCount: number;
  createdAt: string;
}

export interface DocumentRecord {
  id: string;
  documentNumber: string;
  title: string;
  category:
    | 'SK'
    | 'Surat Tugas'
    | 'Surat Masuk'
    | 'Surat Keluar'
    | 'Rekomendasi'
    | 'Sertifikat'
    | 'Proposal'
    | 'LKL'
    | 'Laporan'
    | 'SOP'
    | 'Pedoman'
    | 'Pedoman Program'
    | 'Juknis'
    | 'AD/ART'
    | 'Identitas Visual'
    | 'Logo'
    | 'Template Resmi'
    | 'Materi Pembekalan'
    | 'Formulir'
    | 'Arsip';
  ownerName: string;
  issuerName: string;
  issuedDate: string;
  status: 'berlaku' | 'revisi' | 'diarsipkan';
  version: string;
  accessLevel: 'internal_semua' | 'koordinator_ke_atas' | 'nasional_saja' | 'pribadi';
  fileId: string | null;
  fileName: string | null;
  fileSizeBytes: number;
  notes: string;
  expiresAt: string | null;
  parentDocumentId?: string | null;
  replacedById?: string | null;
  programId?: string | null;
  sourceType?: 'file' | 'gdrive_link';
  externalUrl?: string | null;
  verificationStatus?: string;
  verifiedBy?: string | null;
  verifiedAt?: string | null;
  classification?: 'publik' | 'internal' | 'terbatas' | 'rahasia';
  documentOrigin?: 'internal' | 'eksternal';
  fileKind?: string;
  slug?: string | null;
  sopVersion?: string | null;
  effectiveDate?: string | null;
  unitBidang?: string | null;
  isPublicPortal?: boolean;
  softDeletedAt?: string | null;
}

export interface NotificationRecord {
  id: string;
  userId: string;
  title: string;
  message: string;
  category: string;
  targetPath: string;
  isRead: boolean;
  createdAt: string;
}

export type CmsContentStatus = 'draft' | 'terbit' | 'terjadwal' | 'arsip';

export interface CmsSectionContent {
  key: string;
  title: string;
  body: string;
  status?: CmsContentStatus;
  publishedAt?: string | null;
  scheduledAt?: string | null;
  updatedBy?: string | null;
  updatedAt?: string;
}

export interface CmsContentHistoryRecord {
  id: string;
  contentKey: string;
  title: string;
  body: string;
  status: CmsContentStatus;
  changedBy: string;
  createdAt: string;
}

export interface LetterheadConfigRecord {
  id: string;
  name: string;
  scope: 'nasional' | 'sekretariat' | 'korwil' | 'wilayah' | 'khusus';
  provinceCode: string | null;
  orgLine1: string;
  orgLine2: string;
  unitName: string;
  addressLine: string;
  phoneLine: string;
  emailLine: string;
  websiteLine: string;
  logoUrl: string;
  borderStyle: 'double_black' | 'single_navy' | 'custom_image';
  fontFamily: 'TimesRoman' | 'Helvetica';
  fontSize: number;
  spacingPx: number;
  textAlign: 'center' | 'left';
  dividerThickness: number;
  headerImageFileId: string | null;
  watermarkEnabled: boolean;
  watermarkText: string;
  watermarkOpacity: number;
  watermarkSize: number;
  watermarkPosition: 'diagonal' | 'center' | 'tile';
  watermarkSpacing: number;
  watermarkRepeat: boolean;
  watermarkSource?: 'pattern' | 'logo';
  watermarkRotation?: number;
  isDefault: boolean;
  updatedBy: string;
  updatedAt: string;
}

export interface BeritaAcaraDataPayload {
  hariTanggalWaktu?: string;
  tempat?: string;
  agenda?: string;
  pimpinan?: string;
  pesertaList?: string[] | string;
  hasilKeputusan?: string;
  catatan?: string;
}

export interface HelpArticleRecord {
  id: string;
  slug: string;
  category: string;
  roleTarget: string;
  title: string;
  summary: string;
  content: string;
  sortOrder: number;
  isPublished: boolean;
  version?: number;
  status?: 'aktif' | 'diarsipkan' | 'kedaluwarsa';
  isOutdated?: boolean;
  updatedByName?: string;
  updatedAt: string;
}

export type ToastVariant = 'success' | 'error' | 'warning' | 'info' | 'loading';

export interface ApprovalQueueItem {
  id: string;
  itemType: 'proposal' | 'lkl' | 'coordinator_report' | 'account_request' | 'handover';
  referenceNumber: string;
  title: string;
  applicantName: string;
  provinceCode: string | null;
  provinceName: string | null;
  status: string;
  priority: 'rendah' | 'sedang' | 'tinggi';
  assignedReviewerName: string | null;
  escalatedTo: string | null;
  submittedAt: string;
  slaDueAt: string | null;
  isOverdue: boolean;
  targetPath: string;
  summary: string;
}

export interface EmailAttachmentRecord {
  id: string;
  ownerType: 'template' | 'campaign';
  ownerId: string;
  fileId: string;
  fileName: string;
  sizeBytes: number;
  mimeType: string;
  createdAt: string;
}

export interface EmailTemplateRecord {
  id: string;
  code: string;
  name: string;
  category: string;
  notificationClassification?: 'security_mandatory' | 'transactional' | 'operational';
  subject: string;
  bodyText: string;
  bodyHtml?: string | null;
  version?: number;
  isActive: boolean;
  attachments?: EmailAttachmentRecord[];
  updatedAt: string;
}

export interface EmailCampaignRecord {
  id: string;
  title: string;
  templateId: string | null;
  subject: string;
  bodyText: string;
  bodyHtml?: string | null;
  audienceFilter: {
    mode: 'single' | 'bulk';
    allActive?: boolean;
    roles?: string[];
    bidang?: string;
    provinceCode?: string;
    batchId?: string;
    manualEmails?: string[];
  };
  deliveryMode: 'smtp_live' | 'sandbox_outbox';
  status:
    | 'draft'
    | 'terjadwal'
    | 'dalam_antrean'
    | 'sedang_dikirim'
    | 'menunggu_percobaan_ulang'
    | 'terkirim'
    | 'sebagian_gagal'
    | 'gagal'
    | 'dibatalkan';
  paused?: boolean;
  queuedCount?: number;
  totalRecipients: number;
  sentCount: number;
  failedCount: number;
  attempts?: number;
  maxAttempts?: number;
  nextRetryAt?: string | null;
  lastError?: string | null;
  timezone?: string;
  attachments?: EmailAttachmentRecord[];
  scheduledAt: string | null;
  sentAt: string | null;
  campaignType?: string;
  clickCount?: number;
  createdByName: string;
  createdAt: string;
}

export interface EmailLogRecord {
  id: string;
  campaignId: string;
  recipientEmail: string;
  recipientName: string;
  subjectRendered: string;
  status:
    | 'dalam_antrean'
    | 'sedang_diproses'
    | 'diterima_server_email'
    | 'terantre_outbox'
    | 'menunggu_percobaan_ulang'
    | 'terkirim'
    | 'gagal'
    | 'tidak_dapat_dipastikan'
    | 'dibatalkan';
  deliveryMode: 'smtp_live' | 'sandbox_outbox';
  deliveryChannel?: string;
  errorMessage: string | null;
  providerMessageId: string | null;
  sentAt: string | null;
  createdAt: string;
}

export type InvitationStatus =
  | 'draft'
  | 'menunggu_persetujuan'
  | 'siap_diundang'
  | 'belum_diaktivasi'
  | 'undangan_terkirim'
  | 'aktivasi_dibuka'
  | 'sedang_mendaftar'
  | 'terkendala'
  | 'gagal_kirim'
  | 'aktif'
  | 'selesai'
  | 'kedaluwarsa'
  | 'dibatalkan'
  | 'ditolak';

export interface InvitationRecord {
  id: string;
  email: string;
  fullName: string;
  role: RoleCode;
  roleLabel?: string;
  provinceCode: string | null;
  provinceName?: string;
  batchId: string | null;
  personnelId: string | null;
  status: InvitationStatus;
  resendCount: number;
  extendedCount?: number;
  deliveryStatus?: string;
  lastError?: string | null;
  lastSentAt: string | null;
  openedAt: string | null;
  expiresAt: string;
  usedAt: string | null;
  cancelledAt: string | null;
  cancelledBy: string | null;
  createdBy?: string;
  invitedBy?: string | null;
  invitedByName?: string | null;
  createdAt: string;
}

export interface ImportBatchRecord {
  id: string;
  fileName: string;
  fileChecksum?: string | null;
  invitationsCreatedCount?: number;
  totalRows: number;
  successCount: number;
  skippedCount: number;
  errorCount: number;
  status: 'selesai' | 'sebagian' | 'dibatalkan_rollback';
  importedByName: string;
  notes: string;
  createdAt: string;
  rolledBackAt?: string | null;
}

export interface OrgPositionHistoryRecord {
  id: string;
  positionId: string;
  positionTitle: string;
  personnelId: string | null;
  holderName: string;
  bidang: string;
  provinceCode: string | null;
  skNumber: string | null;
  startedAt: string;
  endedAt: string | null;
  changeReason: string;
  actorName: string;
  createdAt: string;
}

export interface FlagshipProgramRecord {
  id: string;
  slug: string;
  name: string;
  tagline: string;
  description: string;
  objectives: string;
  bidang: string;
  leadName: string;
  status: 'aktif' | 'perencanaan' | 'evaluasi' | 'diarsipkan';
  targetProvinces: number;
  targetParticipants: number;
  periodLabel: string;
  isPublic: boolean;
  logoFileId?: string | null;
  logoUrl?: string | null;
  isArchived?: boolean;
  metrics?: {
    proposalsCount: number;
    approvedProposalsCount: number;
    lklCount: number;
    approvedLklCount: number;
    participantsTotal: number;
    provincesCovered: number;
    tasksCount: number;
    evaluationsCount: number;
  };
  updatedAt: string;
}

export interface ApprovalHistoryRecord {
  id: string;
  entityType: 'proposal' | 'lkl' | 'coordinator_report' | 'account_request' | 'handover';
  entityId: string;
  action: string;
  fromStatus: string | null;
  toStatus: string;
  stageLabel: string;
  actorUserId: string;
  actorName: string;
  actorRole: string;
  note: string;
  diffJson?: string | null;
  createdAt: string;
}

export interface CorrespondenceRecord {
  id: string;
  referenceNumber: string;
  direction: 'masuk' | 'keluar';
  letterType: string;
  subject: string;
  senderName: string;
  recipientName: string;
  letterDate: string;
  receivedDate: string | null;
  provinceCode: string | null;
  programId: string | null;
  urgency: 'biasa' | 'penting' | 'segera' | 'sangat_segera';
  status: 'baru' | 'terkirim' | 'didisposisikan' | 'diteruskan' | 'ditindaklanjuti' | 'selesai' | 'diarsipkan';
  fileId: string | null;
  fileName: string | null;
  summary: string;
  createdByName: string;
  createdAt: string;
}

export interface CorrespondenceDispositionRecord {
  id: string;
  correspondenceId: string;
  fromUserName: string;
  toUserId: string | null;
  toUserName: string;
  instruction: string;
  dueDate: string | null;
  status: 'belum_dibaca' | 'dibaca' | 'diproses' | 'ditindaklanjuti' | 'selesai';
  responseNote: string | null;
  createdAt: string;
  completedAt: string | null;
}

export type DisplayScale = 'ringkas' | 'nyaman' | 'besar';

export interface NotificationPreferenceSettings {
  emailDokumen: boolean;
  emailProposal: boolean;
  emailTugas: boolean;
  emailKegiatan: boolean;
  emailPengingatAktif: boolean;
  pengingatSesi: boolean;
}

export interface UserPreferences {
  startPage: string;
  displayScale: DisplayScale;
  favoritePaths: string[];
  notificationPrefs: NotificationPreferenceSettings;
  tourCompletedRoles: string[];
  updatedAt?: string;
}

export type SupportTicketCategory =
  | 'bug_fungsional'
  | 'kesalahan_akses'
  | 'data_tidak_sesuai'
  | 'kendala_unggah'
  | 'kinerja_lambat'
  | 'saran_perbaikan';

export type SupportTicketPriority = 'rendah' | 'sedang' | 'tinggi' | 'kritis';
export type SupportTicketStatus =
  | 'baru'
  | 'menunggu_penugasan'
  | 'ditangani'
  | 'menunggu_informasi_pengguna'
  | 'menunggu_tindak_lanjut'
  | 'selesai'
  | 'ditutup'
  | 'ditinjau'
  | 'diproses'
  | 'ditolak';

export interface SupportTicketRecord {
  id: string;
  ticketNumber: string;
  userId: string;
  userName: string;
  userRole: RoleCode | string;
  provinceCode: string | null;
  provinceName?: string | null;
  pagePath: string;
  moduleName: string;
  category: SupportTicketCategory;
  title: string;
  description: string;
  screenshotFileId: string | null;
  screenshotFileName: string | null;
  videoFileId?: string | null;
  videoFileName?: string | null;
  errorRefCode: string | null;
  priority: SupportTicketPriority;
  status: SupportTicketStatus;
  assignedToId: string | null;
  assignedToName: string | null;
  adminNote: string;
  resolutionNote: string;
  closedReason?: string | null;
  closeRequestedAt?: string | null;
  closeRequestedBy?: string | null;
  closeApprovedAt?: string | null;
  firstStaffReplyAt?: string | null;
  reopenedAt?: string | null;
  lastMessageAt?: string | null;
  messageCount?: number;
  createdAt: string;
  updatedAt: string;
  resolvedAt: string | null;
}

export interface SupportTicketMessageRecord {
  id: string;
  ticketId: string;
  senderUserId: string;
  senderName: string;
  senderRole: string;
  isStaff: boolean;
  isInternal?: boolean;
  replyToMessageId?: string | null;
  replyToSenderName?: string | null;
  replyToSnippet?: string | null;
  message: string;
  attachmentFileId: string | null;
  attachmentFileName: string | null;
  attachmentMimeType: string | null;
  createdAt: string;
}

export interface SupportTicketEtaSummary {
  sampleCount: number;
  medianMinutes: number | null;
  avgMinutes: number | null;
  label: string;
}

export interface SupportTicketTypingUser {
  userId: string;
  userName: string;
  userRole: string;
  updatedAt: string;
}

export interface ProfileDataPayload {
  user: {
    id: string;
    email: string;
    pendingEmail: string | null;
    emailChangeExpiresAt: string | null;
    fullName: string;
    role: RoleCode;
    roleLabel: string;
    bidang: string | null;
    provinceCode: string | null;
    provinceName: string | null;
    batchId: string | null;
    batchName: string | null;
    personnelId: string | null;
    accountStatus: string;
    avatarFileId: string | null;
    avatarUrl: string | null;
    lastLoginAt: string | null;
    createdAt: string;
  };
  personnel: {
    id: string;
    memberNumber: string;
    referenceNumber: string;
    fullName: string;
    nickname: string;
    email: string;
    phone: string;
    altContact: string;
    nik: string;
    provinceCode: string;
    provinceName: string;
    regency: string;
    district: string;
    schoolName: string;
    batchId: string;
    batchName: string | null;
    positionTitle: string;
    bidang: string;
    roleCode: RoleCode;
    verificationStatus: string;
    culturalInterests: string;
    activityInterests: string;
    orgExperience: string;
    skills: string;
    identityLocked: boolean;
  } | null;
  selfEditableFields: string[];
  lockedIdentityFields: string[];
  notificationPrefs: NotificationPreferenceSettings;
  correctionRequests: DataCorrectionRequestRecord[];
  certificates?: Array<{
    id: string;
    verificationId: string;
    documentNumber: string | null;
    documentKind: string;
    title: string;
    subject: string;
    issuedDate: string;
    batchCode: string;
    status: string;
    revocationReasonPublic: string | null;
    verifyUrl: string;
    pdfAvailable: boolean;
  }>;
}

export interface SupportTicketRoutingRecord {
  category: SupportTicketCategory;
  assigneeUserId: string | null;
  assigneeName: string | null;
  backupAssigneeUserId?: string | null;
  backupAssigneeName?: string | null;
  targetRole: string;
  slaHours: number;
  priority?: SupportTicketPriority;
  isActive?: boolean;
  updatedBy: string | null;
  updatedAt: string;
}

export interface SupportTicketRoutingHistoryRecord {
  id: string;
  category: SupportTicketCategory;
  assigneeUserId: string | null;
  assigneeName: string | null;
  backupAssigneeUserId: string | null;
  backupAssigneeName: string | null;
  slaHours: number;
  priority: string;
  isActive: boolean;
  actorName: string;
  createdAt: string;
}

export interface EmergencyContactRecord {
  id: string;
  provinceCode: string;
  provinceName: string;
  agencyName: string;
  serviceType: string;
  phone: string;
  publicAddress: string;
  serviceHours: string;
  notes: string;
  isVerified: boolean;
  verifiedBy: string | null;
  verifiedAt: string | null;
  createdBy: string;
  updatedAt: string;
}

export interface TwoPersonApprovalRecord {
  id: string;
  actionType: 'role_elevation' | 'batch_closure' | 'permanent_delete_personnel' | 'backup_restore';
  targetType: string;
  targetId: string;
  targetLabel: string;
  payload: Record<string, unknown>;
  reason: string;
  requestedById: string;
  requestedByName: string;
  requestedByRole: string;
  approvedById: string | null;
  approvedByName: string | null;
  decisionNote: string | null;
  status: 'menunggu' | 'disetujui' | 'ditolak';
  createdAt: string;
  decidedAt: string | null;
}

export interface ProcessTrackerStep {
  key: string;
  label: string;
  description: string;
  state: 'selesai' | 'aktif' | 'menunggu' | 'revisi' | 'ditolak';
  ownerRoleLabel?: string;
}

export interface ProcessTrackerPayload {
  entityType: 'proposal' | 'lkl' | 'persuratan';
  entityId: string;
  referenceNumber: string;
  title: string;
  status: string;
  currentStageLabel: string;
  previousStageLabel: string | null;
  currentReviewerLabel: string;
  actionRequired: string;
  actionOwner: string;
  reviewerNote: string | null;
  slaDueAt: string | null;
  nextStageLabel: string | null;
  steps: ProcessTrackerStep[];
  history: {
    id: string;
    action: string;
    fromStatus: string | null;
    toStatus: string;
    stageLabel: string;
    actorName: string;
    actorRole: string;
    note: string;
    createdAt: string;
  }[];
}

export interface PersonalWorkspacePayload {
  identity: {
    fullName: string;
    role: RoleCode;
    roleLabel: string;
    bidang: string | null;
    provinceCode: string | null;
    provinceName: string | null;
    positionTitle: string;
    memberNumber: string | null;
    batchName: string | null;
  };
  tasksToDo: {
    id: string;
    referenceNumber: string;
    title: string;
    priority: string;
    status: string;
    deadline: string;
  }[];
  submissionsNeedingAction: {
    id: string;
    type: 'proposal' | 'lkl';
    referenceNumber: string;
    title: string;
    status: string;
    updatedAt: string;
    targetPath: string;
  }[];
  pendingApprovals: {
    id: string;
    itemType: string;
    referenceNumber: string;
    title: string;
    applicantName: string;
    provinceName: string | null;
    status: string;
    slaDueAt: string | null;
    isOverdue: boolean;
    targetPath: string;
  }[];
  revisionsRequired: {
    id: string;
    type: 'proposal' | 'lkl';
    referenceNumber: string;
    title: string;
    note: string;
    updatedAt: string;
    targetPath: string;
  }[];
  nearestDeadlines: {
    id: string;
    kind: string;
    title: string;
    dueAt: string;
    targetPath: string;
  }[];
  upcomingEvents: {
    id: string;
    title: string;
    category: string;
    startAt: string;
    location: string;
  }[];
  importantNotifications: {
    id: string;
    title: string;
    message: string;
    category: string;
    targetPath: string;
    isRead: boolean;
    createdAt: string;
  }[];
  recentActivity: {
    id: string;
    action: string;
    targetType: string;
    targetId: string;
    contextNote: string;
    createdAt: string;
  }[];
  quickActions: {
    label: string;
    description: string;
    path: string;
    primary?: boolean;
  }[];
}

export interface OtpChallengeResponse {
  ok?: boolean;
  requiresOtp: boolean;
  challengeId: string;
  maskedEmail: string;
  expiresAt: string;
  resendCooldownSec: number;
  deliveryStatus: string;
  deliveryMode: 'smtp_live' | 'sandbox_outbox';
  sandboxOtpPreview?: string;
}

export interface DataCorrectionRequestRecord {
  id: string;
  personnelId: string;
  personnelName?: string;
  requesterUserId: string;
  requesterName: string;
  fieldName: string;
  currentValue: string;
  requestedValue: string;
  reason: string;
  evidenceFileId: string | null;
  status: 'menunggu' | 'disetujui' | 'ditolak';
  decidedBy: string | null;
  decisionNote: string | null;
  decidedAt: string | null;
  createdAt: string;
}

export type { BannerLinkType, BannerStatus, PublicBannerRecord } from './banners';

export type OfficialDocKind =
  | 'surat_keputusan'
  | 'surat_tugas'
  | 'surat_undangan'
  | 'surat_keterangan'
  | 'surat_resmi'
  | 'surat_mandat'
  | 'nota_dinas'
  | 'berita_acara'
  | 'proposal_program'
  | 'proposal_kegiatan'
  | 'sertifikat'
  | 'piagam_penghargaan'
  | 'laporan_resmi';

export type OfficialDocStatus =
  | 'draft'
  | 'siap_diajukan'
  | 'menunggu_persetujuan_super_admin'
  | 'perlu_perbaikan'
  | 'disetujui'
  | 'diterbitkan'
  | 'ditolak'
  | 'dicabut'
  | 'kedaluwarsa';

export type SignatureTrustLevelDto =
  | 'internal_approval'
  | 'satu_dpbi_internal_tte'
  | 'psre_certified';

export type DocumentStampMode = 'qr_and_tte' | 'qr_with_caption' | 'qr_only';

export interface SignaturePlacementDto {
  page: number;
  sigX: number;
  sigY: number;
  sigWidth: number;
  sigHeight: number;
  qrX: number;
  qrY: number;
  qrSize: number;
  stampMode?: DocumentStampMode;
}

export interface OfficialDocumentRecord {
  id: string;
  verificationId: string;
  documentNumber: string | null;
  legacyDocumentId: string | null;
  documentKind: OfficialDocKind;
  documentKindLabel: string;
  typeCode: string;
  activityCode: string | null;
  title: string;
  subject: string;
  description: string;
  issuedDate: string;
  expiresAt: string | null;
  issuerUserId: string;
  issuerName: string;
  signerUserId: string | null;
  signerName: string;
  signerTitle: string;
  unitOrRegion: string;
  provinceCode: string | null;
  recipientName: string;
  batchCode: string;
  templateId: string | null;
  templateVersion: number | null;
  batchId: string | null;
  status: OfficialDocStatus;
  currentVersion: number;
  activeFileId: string | null;
  activeFileName: string | null;
  activeFileSha256: string | null;
  finalFileId: string | null;
  finalFileName: string | null;
  finalPdfSha256: string | null;
  signatureTrustLevel: SignatureTrustLevelDto;
  stampMode?: DocumentStampMode;
  placement: SignaturePlacementDto;
  inspectionStatus: string;
  inspectionReport: {
    status?: string;
    pageCount?: number;
    hasBlankPage?: boolean;
    orientationDetected?: 'portrait' | 'landscape' | 'campuran';
    orientationMatchesExpected?: boolean;
    numberPresentInPdf?: boolean;
    qrZoneClear?: boolean;
    warnings?: string[];
    summary?: string;
  };
  publicPreviewAllowed: boolean;
  privateScope: string;
  classification?: 'publik' | 'internal' | 'terbatas' | 'rahasia';
  documentOrigin?: 'internal' | 'eksternal';
  fileKind?: string;
  watermarkEnabled?: boolean;
  letterheadId?: string | null;
  beritaAcaraData?: BeritaAcaraDataPayload;
  ownerUserId: string | null;
  submittedAt: string | null;
  approvedById: string | null;
  approvedByName: string | null;
  approvedAt: string | null;
  signedAt: string | null;
  issuedAt: string | null;
  revokedById: string | null;
  revokedByName: string | null;
  revokedAt: string | null;
  revocationReasonPublic: string | null;
  verificationUrl: string;
  submissionNumber?: string;
  canApprove?: boolean;
  signingMode?: 'sequential' | 'parallel';
  numberReviewStatus?: 'belum_direview' | 'disetujui' | 'perlu_revisi' | 'dibatalkan';
  numberReviewedBy?: string | null;
  numberReviewedAt?: string | null;
  numberReviewNote?: string | null;
  deletedAt?: string | null;
  deletedBy?: string | null;
  deletedByName?: string | null;
  deletedReason?: string | null;
  deletedRetentionUntil?: string | null;
  reissuedFromId?: string | null;
  reissuedFromNumber?: string | null;
  replacedById?: string | null;
  replacedByNumber?: string | null;
  replacedByVerificationId?: string | null;
  slug?: string | null;
  sopVersion?: string | null;
  effectiveDate?: string | null;
  isPublicPortal?: boolean;
  publicCategory?: string | null;
  signers?: OfficialDocumentSignerRecord[];
  createdAt: string;
  updatedAt: string;
}

export interface OfficialDocumentSignerRecord {
  id: string;
  documentId: string;
  signerOrder: number;
  signerUserId: string | null;
  signerName: string;
  signerTitle: string;
  approvalStatus: 'menunggu' | 'disetujui' | 'revisi' | 'ditolak';
  signingStatus: 'belum_ttd' | 'sudah_ttd' | 'dilewati';
  placement: SignaturePlacementDto;
  stampMode: DocumentStampMode;
  trustLevel: SignatureTrustLevelDto;
  signedAt: string | null;
  note: string | null;
  notifiedAt: string | null;
}

export interface NumberingSummaryCategory {
  categoryKey: string;
  label: string;
  year: string;
  lastUsedSeq: number;
  lastUsedNumber: string | null;
  nextAvailableSeq: number;
  nextAvailableNumber: string;
  usedCount: number;
  quotaLimit: number | null;
  isContinuousSequence: boolean;
  sequenceNote: string;
  ruleDescription: string;
  recentHistory: {
    documentId: string;
    documentNumber: string;
    title: string;
    status: string;
    timestamp: string;
  }[];
  cancellations: {
    id: string;
    documentId: string | null;
    cancelledNumber: string;
    reason: string;
    cancelledByName: string;
    cancelledAt: string;
  }[];
}

export interface PublicDocumentSopItem {
  id: string;
  source: 'documents' | 'official_documents';
  slug: string;
  title: string;
  documentNumber: string | null;
  category: string;
  isSop: boolean;
  sopVersion: string | null;
  effectiveDate: string | null;
  unitBidang: string;
  summary: string;
  status: string;
  isRevoked: boolean;
  revocationReasonPublic: string | null;
  verificationId: string | null;
  fileAvailable: boolean;
  directPath: string;
  pdfUrl: string | null;
  publishedAt: string | null;
}

export interface BulkPdfUploadInspectItem {
  itemKey: string;
  stagedFileId?: string;
  fileSha256?: string;
  fileName: string;
  recipientName: string;
  matchedPersonnelId: string | null;
  matchedMemberNumber: string | null;
  certificateNumber: string | null;
  category: string;
  issuedDate: string;
  confidenceScore: number;
  matchMethod: 'member_number' | 'name' | 'certificate_number' | 'unmapped';
  verificationStatus: 'siap_diterbitkan' | 'perlu_pemeriksaan' | 'tidak_valid';
  mappingStatus: 'mapped' | 'unmapped' | 'duplicate' | 'needs_review' | 'invalid_file';
  isScanned?: boolean;
  errorReason: string | null;
}

export interface DocumentCertificateTypeRecord {
  code: string;
  label: string;
  description: string;
  isSystem: boolean;
  isActive: boolean;
  sortOrder: number;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface DocumentTemplateRecord {
  id: string;
  code: string;
  documentKind: OfficialDocKind;
  name: string;
  version: number;
  orientation: 'portrait' | 'landscape';
  pageSize: string;
  letterheadTitle: string;
  letterheadSubtitle: string;
  bodyTemplate: string;
  footerText: string;
  placeholders: string[];
  defaultPlacement: SignaturePlacementDto;
  numberingRule: string;
  isActive: boolean;
  createdBy: string;
  createdAt: string;
}

export interface DocumentBatchRecord {
  id: string;
  title: string;
  documentKind: string;
  templateId: string;
  certTypeCode: string;
  batchCode: string;
  year: number;
  signerName: string;
  signerTitle: string;
  unitOrRegion: string;
  sourceFileName: string;
  totalRows: number;
  validRows: number;
  duplicateRows: number;
  invalidRows: number;
  issuedCount: number;
  failedCount: number;
  status: string;
  zipFileId: string | null;
  zipFileName: string | null;
  createdByName: string;
  approvedByName: string | null;
  approvedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface DocumentBatchItemRecord {
  id: string;
  rowIndex: number;
  recipientName: string;
  certTypeCode: string;
  batchCode: string;
  year: number;
  activityName: string;
  issuedDate: string;
  signerTitle: string;
  notes: string;
  status: string;
  errorMessage: string | null;
  assignedDocumentId: string | null;
  assignedDocumentNumber: string | null;
  assignedVerificationId: string | null;
}

export interface PublicVerifyApiResponse {
  status: 'valid' | 'dicabut' | 'kedaluwarsa' | 'belum_resmi' | 'tidak_ditemukan' | 'dihapus' | 'hash_mismatch';
  verificationStatus?:
    | 'valid'
    | 'tidak_ditemukan'
    | 'dihapus'
    | 'belum_diterbitkan'
    | 'menunggu_persetujuan'
    | 'perlu_revisi'
    | 'ditolak'
    | 'dicabut'
    | 'kedaluwarsa'
    | 'token_qr_tidak_valid'
    | 'perlu_pemeriksaan_manual'
    | 'file_tidak_dapat_diverifikasi'
    | 'hash_tidak_cocok';
  valid: boolean;
  found?: boolean;
  title: string;
  statusDescription: string;
  verificationId: string | null;
  verifyUrl: string | null;
  canonicalSlug?: string | null;
  suggestedRoute?: string | null;
  checkedInput?: string | null;
  checkedAt?: string | null;
  documentNumber: string | null;
  documentKindLabel: string | null;
  administrativeCategory?: string | null;
  documentVersion?: number | null;
  documentTitle: string | null;
  notesPublic?: string | null;
  issuedAt: string | null;
  approvedAt?: string | null;
  signedAt: string | null;
  revokedAt: string | null;
  revocationReasonPublic: string | null;
  expiresAt: string | null;
  signerName: string | null;
  signerTitle: string | null;
  signatureTrustLevel: SignatureTrustLevelDto | null;
  signatureMethodLabel: string | null;
  signingMode?: 'sequential' | 'parallel' | null;
  signers?: {
    signerOrder: number;
    signerName: string;
    signerTitle: string;
    signingStatus: string;
    signedAt: string | null;
    trustLevel: string;
  }[];
  psreDisclaimer?: string;
  unitOrRegion: string | null;
  integrityHashSha256: string | null;
  hashMatchesUploadedFile?: boolean;
  matchedArtifactType?: 'final_pdf' | 'source_docx' | 'metadata_only' | null;
  computedSha256?: string;
  publicPdfAvailable: boolean;
  issuerOrganization: string;
  qrSvgUrl?: string;
  qrPngUrl?: string;
  pdfPreviewUrl?: string | null;
  reissuedFromVerificationId?: string | null;
  replacedByVerificationId?: string | null;
  replacedByNumber?: string | null;
  isDeletedTombstone?: boolean;
  statusHistory?: {
    label: string;
    status: string | null;
    occurredAt: string;
  }[];
}

export interface DocumentDependencyItem {
  module: string;
  label: string;
  severity: 'blocking' | 'warning';
  count: number;
  detail: string;
}

export interface DocumentDependencyCheckResult {
  ok: boolean;
  documentId: string;
  canSoftDelete: boolean;
  canPermanentDelete: boolean;
  blockers: DocumentDependencyItem[];
  warnings: DocumentDependencyItem[];
  dependencies: DocumentDependencyItem[];
  sharedFileCount: number;
}

export interface DocumentLifecycleHistoryItem {
  id: string;
  documentId: string;
  verificationId: string;
  documentNumber: string | null;
  documentKind: string;
  documentKindLabel: string;
  title: string;
  status: string;
  lifecycleStage: 'aktif' | 'dicabut' | 'sampah' | 'dihapus_permanen';
  issuerName: string;
  unitOrRegion: string;
  actorName: string | null;
  eventAt: string;
  reason: string | null;
  retentionUntil: string | null;
  reissuedFromId: string | null;
  reissuedFromNumber: string | null;
  replacedById: string | null;
  replacedByNumber: string | null;
  replacedByVerificationId: string | null;
  canRevoke: boolean;
  canReissue: boolean;
  canSoftDelete: boolean;
  canRestoreFromTrash: boolean;
  canPermanentDelete: boolean;
}

export interface InactiveReminderOverview {
  config: { enabled: boolean; dailyLimit: number };
  sentToday: number;
  remainingToday: number;
  candidates: {
    userId: string;
    email: string;
    fullName: string;
    role: string;
    lastLoginAt: string | null;
    inactiveDays: number | null;
    eligibleStage: number | null;
    sentStages: number[];
    isExcluded: boolean;
    optedOutByUser: boolean;
  }[];
  exclusions: {
    userId: string;
    email: string;
    fullName: string;
    role: string;
    reason: string;
    excludedByName: string;
    createdAt: string;
  }[];
  logs: {
    id: string;
    userId: string;
    email: string;
    fullName: string;
    role: string;
    stageDays: number;
    loginAnchorAt: string;
    status: string;
    deliveryMode: string;
    errorMessage: string | null;
    campaignId: string | null;
    sentAt: string;
  }[];
}

export interface AuditLogRecord {
  id: string;
  actorUserId: string;
  actorName: string;
  actorRole: string;
  action: string;
  targetType: string;
  targetId: string;
  outcome: string;
  contextNote: string;
  beforeJson: Record<string, unknown> | null;
  afterJson: Record<string, unknown> | null;
  reason: string;
  provinceCode: string | null;
  riskLevel: 'low' | 'medium' | 'high';
  createdAt: string;
}

export interface WarRoomBriefRecord {
  id: string;
  provinceCode: string;
  title: string;
  summary: string;
  actionRequired: string;
  priority: 'rendah' | 'sedang' | 'tinggi' | 'kritis';
  status: 'terbuka' | 'ditindaklanjuti' | 'selesai';
  linkedEntityType: string | null;
  linkedEntityId: string | null;
  createdById: string;
  createdByName: string;
  createdAt: string;
  updatedAt: string;
}

export interface DynamicFormField {
  key: string;
  label: string;
  type: 'text' | 'textarea' | 'email' | 'tel' | 'select' | 'date' | 'number' | 'checkbox';
  required?: boolean;
  options?: string[];
  placeholder?: string;
}

export interface DynamicFormRecord {
  id: string;
  slug: string;
  title: string;
  description: string;
  category: string;
  fields: DynamicFormField[];
  status: 'draft' | 'aktif' | 'ditutup';
  requiresReview: boolean;
  provinceScope: string | null;
  submissionCount?: number;
  createdByName: string;
  createdAt: string;
  updatedAt: string;
}

export interface DynamicFormSubmissionRecord {
  id: string;
  formId: string;
  referenceCode: string;
  submitterName: string;
  submitterEmail: string;
  provinceCode: string | null;
  answers: Record<string, unknown>;
  status: 'masuk' | 'ditinjau' | 'disetujui' | 'ditolak';
  reviewNote: string;
  createdAt: string;
}

export interface PartnerProposalRecord {
  id: string;
  trackingCode: string;
  organizationName: string;
  contactName: string;
  contactEmail: string;
  contactPhone: string;
  partnershipType: string;
  provinceCode: string | null;
  title: string;
  summary: string;
  proposedStartDate: string | null;
  status: 'diterima' | 'ditinjau' | 'disetujui' | 'ditolak' | 'arsip';
  picName: string | null;
  decisionNote: string;
  createdAt: string;
  updatedAt: string;
}

export interface DutaPortfolioRecord {
  id: string;
  personnelId: string | null;
  slug: string;
  displayName: string;
  provinceCode: string | null;
  provinceName?: string | null;
  batchLabel: string;
  title: string;
  headline: string;
  bio: string;
  achievements: string[];
  coverUrl: string | null;
  consentVerified: boolean;
  status: 'draft' | 'diterbitkan' | 'arsip';
  createdAt: string;
  updatedAt: string;
}

export interface BlogPostRecord {
  id: string;
  slug: string;
  title: string;
  excerpt: string;
  content: string;
  category: string;
  coverImageUrl: string | null;
  provinceCode: string | null;
  authorName: string;
  status: 'draft' | 'ditinjau' | 'diterbitkan' | 'arsip';
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CuratedGalleryRecord {
  id: string;
  title: string;
  caption: string;
  imageUrl: string;
  category: string;
  provinceCode: string | null;
  provinceName?: string | null;
  eventDate: string | null;
  attribution: string;
  status: 'draft' | 'diterbitkan' | 'arsip';
  createdAt: string;
}

export interface FaqCandidateRecord {
  id: string;
  question: string;
  answer: string;
  category: string;
  sourceTicketId: string | null;
  isPublic: boolean;
  helpfulCount: number;
  createdByName: string;
  createdAt: string;
}
