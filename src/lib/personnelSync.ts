export type AccountLifecycleStatus =
  | 'belum_ada_akun'
  | 'siap_diundang'
  | 'undangan_terkirim'
  | 'aktivasi_dibuka'
  | 'menunggu_persetujuan'
  | 'aktif'
  | 'kedaluwarsa'
  | 'dibatalkan'
  | 'alumni_terbatas'
  | 'nonaktif';

export type PersonnelLifecycleStatus = 'aktif' | 'alumni' | 'nonaktif' | 'diarsipkan';

export type DocumentVerificationStatus =
  | 'belum_lengkap'
  | 'menunggu_verifikasi'
  | 'terverifikasi'
  | 'perlu_perbaikan'
  | 'tidak_valid';

export const ACCOUNT_STATUS_LABELS: Record<AccountLifecycleStatus, string> = {
  belum_ada_akun: 'Belum Ada Akun',
  siap_diundang: 'Siap Diundang',
  undangan_terkirim: 'Undangan Terkirim',
  aktivasi_dibuka: 'Aktivasi Dibuka',
  menunggu_persetujuan: 'Menunggu Persetujuan',
  aktif: 'Akun Aktif',
  kedaluwarsa: 'Undangan Kedaluwarsa',
  dibatalkan: 'Undangan Dibatalkan',
  alumni_terbatas: 'Alumni (Akses Terbatas)',
  nonaktif: 'Akun Nonaktif',
};

export const PERSONNEL_STATUS_LABELS: Record<PersonnelLifecycleStatus, string> = {
  aktif: 'Personel Aktif',
  alumni: 'Alumni',
  nonaktif: 'Nonaktif',
  diarsipkan: 'Diarsipkan',
};

export const VERIFICATION_STATUS_LABELS: Record<DocumentVerificationStatus, string> = {
  belum_lengkap: 'Dokumen Belum Lengkap',
  menunggu_verifikasi: 'Menunggu Verifikasi Dokumen',
  terverifikasi: 'Dokumen Terverifikasi',
  perlu_perbaikan: 'Perlu Perbaikan Dokumen',
  tidak_valid: 'Dokumen Tidak Valid',
};

export interface AccountSyncInput {
  user?: {
    id: string;
    account_status?: string | null;
    is_active?: number | boolean | null;
    role?: string | null;
  } | null;
  latestInvitation?: {
    status?: string | null;
    expires_at?: string | null;
    opened_at?: string | null;
    accepted_at?: string | null;
  } | null;
  latestAccountRequest?: {
    status?: string | null;
  } | null;
  nowMs?: number;
}

export function deriveCanonicalAccountStatus(input: AccountSyncInput): {
  accountStatus: AccountLifecycleStatus;
  invitationStatus: string | null;
  hasAccount: boolean;
  needsSyncWithUser: boolean;
} {
  const nowMs = input.nowMs ?? Date.now();
  const invStatusRaw = input.latestInvitation?.status ? String(input.latestInvitation.status).toLowerCase() : null;
  const invExpiresMs = input.latestInvitation?.expires_at ? Date.parse(String(input.latestInvitation.expires_at)) : NaN;
  const isInvExpired =
    invStatusRaw === 'kedaluwarsa' ||
    ((invStatusRaw === 'terkirim' || invStatusRaw === 'dibuka' || invStatusRaw === 'siap_diundang') &&
      Number.isFinite(invExpiresMs) &&
      invExpiresMs < nowMs);

  const normalizedInvStatus = isInvExpired ? 'kedaluwarsa' : invStatusRaw;

  if (input.user && input.user.id) {
    const rawUserStatus = String(input.user.account_status || '').toLowerCase();
    const isActiveFlag = input.user.is_active === undefined || input.user.is_active === null ? true : Number(input.user.is_active) === 1 || input.user.is_active === true;

    if (!isActiveFlag || rawUserStatus === 'nonaktif' || rawUserStatus === 'ditangguhkan') {
      return {
        accountStatus: 'nonaktif',
        invitationStatus: normalizedInvStatus,
        hasAccount: true,
        needsSyncWithUser: false,
      };
    }
    if (rawUserStatus === 'alumni_terbatas' || String(input.user.role || '').toLowerCase() === 'alumni') {
      return {
        accountStatus: 'alumni_terbatas',
        invitationStatus: normalizedInvStatus,
        hasAccount: true,
        needsSyncWithUser: false,
      };
    }
    if (rawUserStatus === 'menunggu_aktivasi' || rawUserStatus === 'menunggu_persetujuan') {
      return {
        accountStatus: 'menunggu_persetujuan',
        invitationStatus: normalizedInvStatus,
        hasAccount: true,
        needsSyncWithUser: false,
      };
    }
    return {
      accountStatus: 'aktif',
      invitationStatus:
        normalizedInvStatus === 'terkirim' ||
        normalizedInvStatus === 'dibuka' ||
        normalizedInvStatus === 'aktif' ||
        normalizedInvStatus === 'diterima' ||
        input.latestInvitation?.accepted_at
          ? 'selesai'
          : normalizedInvStatus,
      hasAccount: true,
      needsSyncWithUser: rawUserStatus !== 'aktif',
    };
  }

  const reqStatus = input.latestAccountRequest?.status ? String(input.latestAccountRequest.status).toLowerCase() : null;
  if (reqStatus === 'menunggu' || reqStatus === 'menunggu_persetujuan') {
    return {
      accountStatus: 'menunggu_persetujuan',
      invitationStatus: normalizedInvStatus,
      hasAccount: false,
      needsSyncWithUser: false,
    };
  }

  if (normalizedInvStatus) {
    if (normalizedInvStatus === 'dibatalkan') {
      return { accountStatus: 'dibatalkan', invitationStatus: normalizedInvStatus, hasAccount: false, needsSyncWithUser: false };
    }
    if (normalizedInvStatus === 'kedaluwarsa') {
      return { accountStatus: 'kedaluwarsa', invitationStatus: normalizedInvStatus, hasAccount: false, needsSyncWithUser: false };
    }
    if (normalizedInvStatus === 'dibuka' || input.latestInvitation?.opened_at) {
      return { accountStatus: 'aktivasi_dibuka', invitationStatus: 'dibuka', hasAccount: false, needsSyncWithUser: false };
    }
    if (normalizedInvStatus === 'siap_diundang') {
      return { accountStatus: 'siap_diundang', invitationStatus: normalizedInvStatus, hasAccount: false, needsSyncWithUser: false };
    }
    if (normalizedInvStatus === 'terkirim') {
      return { accountStatus: 'undangan_terkirim', invitationStatus: normalizedInvStatus, hasAccount: false, needsSyncWithUser: false };
    }
  }

  return {
    accountStatus: 'belum_ada_akun',
    invitationStatus: normalizedInvStatus,
    hasAccount: false,
    needsSyncWithUser: false,
  };
}

export interface RoleDocRequirementEval {
  docKey: string;
  label: string;
  isRequired: boolean;
}

export interface UploadedPersonnelDocEval {
  docKey: string;
  status: string;
  fileId?: string | null;
  driveUrl?: string | null;
  expiresAt?: string | null;
}

export function evaluatePersonnelVerificationStatus(
  requirements: RoleDocRequirementEval[],
  uploadedDocs: UploadedPersonnelDocEval[],
  legacyChecklist?: Record<string, boolean>,
  nowMs = Date.now()
): {
  canVerify: boolean;
  recommendedStatus: DocumentVerificationStatus;
  missingRequiredKeys: string[];
  unverifiedRequiredKeys: string[];
  expiredKeys: string[];
  summary: string;
} {
  const required = requirements.filter((r) => r.isRequired);
  const byKey = new Map<string, UploadedPersonnelDocEval>();
  for (const d of uploadedDocs) {
    byKey.set(d.docKey, d);
  }

  const missingRequiredKeys: string[] = [];
  const unverifiedRequiredKeys: string[] = [];
  const expiredKeys: string[] = [];

  for (const req of required) {
    const doc = byKey.get(req.docKey);
    const hasLegacyBool = Boolean(legacyChecklist?.[req.docKey]);
    if (!doc && !hasLegacyBool) {
      missingRequiredKeys.push(req.docKey);
      continue;
    }
    if (doc) {
      const expMs = doc.expiresAt ? Date.parse(doc.expiresAt) : NaN;
      if (Number.isFinite(expMs) && expMs < nowMs) {
        expiredKeys.push(req.docKey);
        continue;
      }
      const st = String(doc.status || '').toLowerCase();
      if (st === 'ditolak' || st === 'perlu_revisi' || st === 'tidak_valid') {
        unverifiedRequiredKeys.push(req.docKey);
      } else if (st === 'menunggu_verifikasi') {
        unverifiedRequiredKeys.push(req.docKey);
      } else if (st !== 'terverifikasi' && !hasLegacyBool) {
        missingRequiredKeys.push(req.docKey);
      }
    }
  }

  if (missingRequiredKeys.length > 0 || expiredKeys.length > 0) {
    const parts: string[] = [];
    if (missingRequiredKeys.length > 0) parts.push(`${missingRequiredKeys.length} dokumen wajib belum diunggah`);
    if (expiredKeys.length > 0) parts.push(`${expiredKeys.length} dokumen kedaluwarsa`);
    return {
      canVerify: false,
      recommendedStatus: 'belum_lengkap',
      missingRequiredKeys,
      unverifiedRequiredKeys,
      expiredKeys,
      summary: parts.join('; '),
    };
  }

  if (unverifiedRequiredKeys.length > 0) {
    const hasRejected = uploadedDocs.some(
      (d) =>
        unverifiedRequiredKeys.includes(d.docKey) &&
        ['ditolak', 'perlu_revisi', 'tidak_valid'].includes(String(d.status || '').toLowerCase())
    );
    return {
      canVerify: false,
      recommendedStatus: hasRejected ? 'perlu_perbaikan' : 'menunggu_verifikasi',
      missingRequiredKeys,
      unverifiedRequiredKeys,
      expiredKeys,
      summary: hasRejected
        ? `${unverifiedRequiredKeys.length} dokumen wajib memerlukan perbaikan`
        : `${unverifiedRequiredKeys.length} dokumen wajib menunggu verifikasi`,
    };
  }

  return {
    canVerify: true,
    recommendedStatus: 'terverifikasi',
    missingRequiredKeys: [],
    unverifiedRequiredKeys: [],
    expiredKeys: [],
    summary: 'Seluruh persyaratan dokumen wajib terpenuhi.',
  };
}
