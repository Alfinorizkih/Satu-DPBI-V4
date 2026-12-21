import crypto from 'node:crypto';

export function isDutaRoleCode(roleCode: string | null | undefined): boolean {
  const normalized = String(roleCode || '').trim().toLowerCase();
  return normalized === 'duta' || normalized === 'alumni';
}

export function isLegacyMemberCode(code: string | null | undefined): boolean {
  const c = String(code || '').trim().toUpperCase();
  return /^DPBI-\d{4}-\d{4}$/.test(c) || /^STAF-\d{4}-\d{1,6}$/.test(c) || /^STAF-DPBI\//.test(c);
}

export function isValidMemberCodeFormat(code: string | null | undefined): boolean {
  const c = String(code || '').trim().toUpperCase();
  if (!c) return false;
  return (
    /^DPBI-\d{4}-[A-F0-9]{8}$/.test(c) ||
    /^STAF-\d{4}-[A-F0-9]{8}$/.test(c) ||
    isLegacyMemberCode(c)
  );
}

export function generateCsprngMemberCode(
  roleCode: string | null | undefined,
  year = new Date().getFullYear(),
  isTaken: (candidate: string) => boolean = () => false
): string {
  const prefix = isDutaRoleCode(roleCode) ? 'DPBI' : 'STAF';
  for (let attempt = 0; attempt < 24; attempt++) {
    const token = crypto.randomBytes(4).toString('hex').toUpperCase();
    const candidate = `${prefix}-${year}-${token}`;
    if (!isTaken(candidate)) {
      return candidate;
    }
  }
  const fallbackToken = crypto.randomBytes(6).toString('hex').toUpperCase();
  return `${prefix}-${year}-${fallbackToken}`;
}

export function describeMemberCodeKind(code: string | null | undefined): {
  kind: 'duta' | 'staf' | 'belum_ada';
  isLegacy: boolean;
  label: string;
} {
  const c = String(code || '').trim().toUpperCase();
  if (!c) {
    return { kind: 'belum_ada', isLegacy: false, label: 'Belum Diterbitkan' };
  }
  const legacy = isLegacyMemberCode(c);
  if (c.startsWith('STAF-')) {
    return {
      kind: 'staf',
      isLegacy: legacy,
      label: legacy ? 'ID Pengurus/Staf (Legacy)' : 'ID Pengurus/Staf',
    };
  }
  return {
    kind: 'duta',
    isLegacy: legacy,
    label: legacy ? 'Nomor Anggota Duta (Legacy)' : 'Nomor Anggota Duta',
  };
}
