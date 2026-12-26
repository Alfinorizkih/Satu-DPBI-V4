export type CanonicalImportField =
  | 'fullName'
  | 'email'
  | 'provinceCode'
  | 'regency'
  | 'roleCode'
  | 'positionTitle'
  | 'bidang'
  | 'batchId'
  | 'schoolName'
  | 'educationLevel'
  | 'gradeClass'
  | 'phone'
  | 'gender'
  | 'nik'
  | 'nisn'
  | 'memberNumber'
  | 'personnelStatus'
  | 'driveLinkCv'
  | 'driveLinkRekomendasi'
  | 'driveLinkSuratPernyataan'
  | 'driveLinkPendukung';

export const IMPORT_FIELD_LABELS: Record<CanonicalImportField, string> = {
  fullName: 'Nama Lengkap *',
  email: 'Email *',
  provinceCode: 'Provinsi *',
  regency: 'Kabupaten / Kota',
  roleCode: 'Peran / Role',
  positionTitle: 'Jabatan / Posisi',
  bidang: 'Bidang',
  batchId: 'Angkatan / Batch',
  schoolName: 'Asal Sekolah',
  educationLevel: 'Jenjang Pendidikan',
  gradeClass: 'Kelas / Tingkat',
  phone: 'Nomor Telepon / WA',
  gender: 'Jenis Kelamin',
  nik: 'NIK',
  nisn: 'NISN',
  memberNumber: 'Nomor Anggota (Opsional / Legacy)',
  personnelStatus: 'Status Personel',
  driveLinkCv: 'Link Google Drive CV',
  driveLinkRekomendasi: 'Link Google Drive Rekomendasi',
  driveLinkSuratPernyataan: 'Link Google Drive Surat Pernyataan',
  driveLinkPendukung: 'Link Google Drive Pendukung',
};

const ALIAS_TO_FIELD: Record<string, CanonicalImportField> = {
  nama: 'fullName',
  nama_lengkap: 'fullName',
  fullname: 'fullName',
  full_name: 'fullName',
  name: 'fullName',
  email: 'email',
  surel: 'email',
  provinsi: 'provinceCode',
  province: 'provinceCode',
  provincecode: 'provinceCode',
  province_code: 'provinceCode',
  kode_provinsi: 'provinceCode',
  kabupaten: 'regency',
  kota: 'regency',
  kabupaten_kota: 'regency',
  regency: 'regency',
  peran: 'roleCode',
  role: 'roleCode',
  rolecode: 'roleCode',
  role_code: 'roleCode',
  jabatan: 'positionTitle',
  posisi: 'positionTitle',
  positiontitle: 'positionTitle',
  position_title: 'positionTitle',
  bidang: 'bidang',
  divisi: 'bidang',
  angkatan: 'batchId',
  batch: 'batchId',
  batchid: 'batchId',
  batch_id: 'batchId',
  sekolah: 'schoolName',
  asal_sekolah: 'schoolName',
  school: 'schoolName',
  schoolname: 'schoolName',
  school_name: 'schoolName',
  jenjang: 'educationLevel',
  educationlevel: 'educationLevel',
  education_level: 'educationLevel',
  kelas: 'gradeClass',
  gradeclass: 'gradeClass',
  grade_class: 'gradeClass',
  telepon: 'phone',
  no_hp: 'phone',
  whatsapp: 'phone',
  phone: 'phone',
  jenis_kelamin: 'gender',
  gender: 'gender',
  nik: 'nik',
  nisn: 'nisn',
  nomor_anggota: 'memberNumber',
  membernumber: 'memberNumber',
  member_number: 'memberNumber',
  status: 'personnelStatus',
  status_personel: 'personnelStatus',
  personnelstatus: 'personnelStatus',
  personnel_status: 'personnelStatus',
  drivelinkcv: 'driveLinkCv',
  drive_link_cv: 'driveLinkCv',
  link_cv: 'driveLinkCv',
  cv_drive: 'driveLinkCv',
  link_google_drive_cv: 'driveLinkCv',
  drivelinkrekomendasi: 'driveLinkRekomendasi',
  drive_link_rekomendasi: 'driveLinkRekomendasi',
  link_rekomendasi: 'driveLinkRekomendasi',
  surat_rekomendasi: 'driveLinkRekomendasi',
  drivelinksuratpernyataan: 'driveLinkSuratPernyataan',
  drive_link_surat_pernyataan: 'driveLinkSuratPernyataan',
  link_surat_pernyataan: 'driveLinkSuratPernyataan',
  surat_pernyataan: 'driveLinkSuratPernyataan',
  pakta_integritas: 'driveLinkSuratPernyataan',
  drivelinkpendukung: 'driveLinkPendukung',
  drive_link_pendukung: 'driveLinkPendukung',
  link_pendukung: 'driveLinkPendukung',
  dokumen_pendukung: 'driveLinkPendukung',
};

function normalizeHeaderToken(raw: string): string {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[*()]/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

export function autoMapImportHeaders(
  headers: string[],
  customMapping?: Partial<Record<string, CanonicalImportField | ''>>
): Record<string, CanonicalImportField | ''> {
  const result: Record<string, CanonicalImportField | ''> = {};
  for (const h of headers) {
    if (customMapping && h in customMapping) {
      result[h] = customMapping[h] || '';
      continue;
    }
    const norm = normalizeHeaderToken(h);
    result[h] = ALIAS_TO_FIELD[norm] || '';
  }
  return result;
}

export interface ProvinceRef {
  code: string;
  name: string;
}

export interface NormalizedImportRow {
  rowNumber: number;
  fullName: string;
  email: string;
  provinceCode: string;
  regency: string;
  roleCode: string;
  positionTitle: string;
  bidang: string;
  batchId: string;
  schoolName: string;
  educationLevel: string;
  gradeClass: string;
  phone: string;
  gender: string;
  nik: string;
  nisn: string;
  memberNumber: string;
  personnelStatus: string;
  driveLinkCv: string;
  driveLinkRekomendasi: string;
  driveLinkSuratPernyataan: string;
  driveLinkPendukung: string;
}

export interface ImportRowIssue {
  rowNumber: number;
  fullName: string;
  email: string;
  code:
    | 'missing_required'
    | 'invalid_email'
    | 'invalid_province'
    | 'invalid_drive_link'
    | 'forbidden_province'
    | 'duplicate_in_file'
    | 'duplicate_in_db'
    | 'duplicate_in_same_batch'
    | (string & {});
  message: string;
}

export function isValidGoogleDriveDocLink(rawUrl: string): boolean {
  const clean = String(rawUrl || '').trim();
  if (!clean) return true;
  try {
    const parsed = new URL(clean);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (host !== 'drive.google.com' && host !== 'docs.google.com') return false;
    const pathname = parsed.pathname || '';
    const hasPathId = /\/(?:file\/d|document\/d|spreadsheets\/d|presentation\/d|folders)\/[a-zA-Z0-9_-]{8,}/i.test(pathname);
    const hasQueryId = /^[a-zA-Z0-9_-]{8,}$/.test(parsed.searchParams.get('id') || '');
    return hasPathId || hasQueryId;
  } catch {
    return false;
  }
}

const VALID_ROLES = new Set([
  'super_admin',
  'wakil_super_admin',
  'penanggung_jawab',
  'sekretariat_nasional',
  'pengurus_nasional',
  'koordinator_wilayah',
  'duta',
  'alumni',
]);

export function validateAndNormalizeImportRows(params: {
  rawRows: Record<string, unknown>[];
  headerMapping: Record<string, CanonicalImportField | ''>;
  existingEmails: Set<string>;
  provinces: ProvinceRef[];
  defaultBatchId: string;
}): {
  validRows: NormalizedImportRow[];
  errorRows: ImportRowIssue[];
} {
  const provinceByCode = new Map(params.provinces.map((p) => [p.code, p.code]));
  const provinceByName = new Map(params.provinces.map((p) => [p.name.toLowerCase().trim(), p.code]));
  const seenEmailsInFile = new Set<string>();
  const validRows: NormalizedImportRow[] = [];
  const errorRows: ImportRowIssue[] = [];

  params.rawRows.forEach((raw, idx) => {
    const rowNumber = idx + 2; // 1-indexed header at line 1
    const mapped: Partial<Record<CanonicalImportField, string>> = {};
    for (const [col, target] of Object.entries(params.headerMapping)) {
      if (!target) continue;
      const val = raw[col];
      if (val !== undefined && val !== null && String(val).trim() !== '') {
        mapped[target] = String(val).trim();
      }
    }

    const fullName = String(mapped.fullName || '').trim();
    const email = String(mapped.email || '').trim().toLowerCase();
    const rawProv = String(mapped.provinceCode || '31').trim();

    if (!fullName || !email) {
      errorRows.push({
        rowNumber,
        fullName,
        email,
        code: 'missing_required',
        message: 'Nama Lengkap dan Email wajib diisi.',
      });
      return;
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      errorRows.push({
        rowNumber,
        fullName,
        email,
        code: 'invalid_email',
        message: `Format email tidak valid: ${email}`,
      });
      return;
    }

    if (seenEmailsInFile.has(email)) {
      errorRows.push({
        rowNumber,
        fullName,
        email,
        code: 'duplicate_in_file',
        message: `Duplikat email di dalam berkas impor: ${email}`,
      });
      return;
    }
    seenEmailsInFile.add(email);

    if (params.existingEmails.has(email)) {
      errorRows.push({
        rowNumber,
        fullName,
        email,
        code: 'duplicate_in_db',
        message: `Email sudah terdaftar di database personalia: ${email}`,
      });
      return;
    }

    let resolvedProv = provinceByCode.get(rawProv) || provinceByName.get(rawProv.toLowerCase()) || '';
    if (!resolvedProv && /^\d{1,2}$/.test(rawProv)) {
      resolvedProv = provinceByCode.get(rawProv.padStart(2, '0')) || '';
    }
    if (!resolvedProv) {
      errorRows.push({
        rowNumber,
        fullName,
        email,
        code: 'invalid_province',
        message: `Provinsi tidak dikenali: ${rawProv}`,
      });
      return;
    }

    const driveLinkCv = String(mapped.driveLinkCv || '').trim();
    const driveLinkRekomendasi = String(mapped.driveLinkRekomendasi || '').trim();
    const driveLinkSuratPernyataan = String(mapped.driveLinkSuratPernyataan || '').trim();
    const driveLinkPendukung = String(mapped.driveLinkPendukung || '').trim();

    for (const [docLabel, linkVal] of [
      ['CV', driveLinkCv],
      ['Rekomendasi', driveLinkRekomendasi],
      ['Surat Pernyataan', driveLinkSuratPernyataan],
      ['Dokumen Pendukung', driveLinkPendukung],
    ]) {
      if (linkVal && !isValidGoogleDriveDocLink(linkVal)) {
        errorRows.push({
          rowNumber,
          fullName,
          email,
          code: 'invalid_drive_link',
          message: `Tautan Google Drive ${docLabel} tidak valid (wajib HTTPS drive.google.com / docs.google.com dengan ID berkas/folder).`,
        });
        return;
      }
    }

    const rawRole = String(mapped.roleCode || 'duta')
      .trim()
      .toLowerCase()
      .replace(/\s+/g, '_');
    const roleCode = VALID_ROLES.has(rawRole) ? rawRole : 'duta';
    const rawStatus = String(mapped.personnelStatus || 'aktif').trim().toLowerCase();
    const personnelStatus = ['aktif', 'alumni', 'nonaktif', 'diarsipkan'].includes(rawStatus) ? rawStatus : 'aktif';
    const isDutaCohort = roleCode === 'duta' || roleCode === 'alumni';

    validRows.push({
      rowNumber,
      fullName,
      email,
      provinceCode: resolvedProv,
      regency: String(mapped.regency || ''),
      roleCode,
      positionTitle: String(mapped.positionTitle || (roleCode === 'duta' ? 'Duta Pelajar Berbudaya' : 'Pengurus')),
      bidang: String(mapped.bidang || 'Kajian Budaya & Literasi'),
      batchId: isDutaCohort ? String(mapped.batchId || params.defaultBatchId || 'batch-3') : '',
      schoolName: String(mapped.schoolName || ''),
      educationLevel: String(mapped.educationLevel || 'SMA'),
      gradeClass: String(mapped.gradeClass || 'XI'),
      phone: String(mapped.phone || ''),
      gender: String(mapped.gender || ''),
      nik: String(mapped.nik || ''),
      nisn: String(mapped.nisn || ''),
      memberNumber: String(mapped.memberNumber || ''),
      personnelStatus,
      driveLinkCv,
      driveLinkRekomendasi,
      driveLinkSuratPernyataan,
      driveLinkPendukung,
    });
  });

  return { validRows, errorRows };
}

export function buildImportErrorCsv(issues: ImportRowIssue[]): string {
  const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = ['Baris,Nama,Email,Kode Kesalahan,Keterangan'];
  for (const issue of issues) {
    lines.push([issue.rowNumber, esc(issue.fullName), esc(issue.email), issue.code, esc(issue.message)].join(','));
  }
  return lines.join('\n');
}

export interface PersonnelMatchRef {
  id: string;
  memberNumber?: string | null;
  referenceNumber?: string | null;
  email: string;
  fullName: string;
  roleCode: string;
}

export function isUnsafeArchiveEntryPath(entryPath: string): boolean {
  const raw = String(entryPath || '');
  if (!raw || raw.includes('\0')) return true;
  if (raw.startsWith('/') || raw.startsWith('\\') || /^[a-zA-Z]:/.test(raw)) return true;
  const segments = raw.replace(/\\/g, '/').split('/');
  return segments.some((seg) => seg === '..' || seg === '.');
}

export function matchBulkDocumentFilename(
  rawEntryPath: string,
  personnel: PersonnelMatchRef[],
  knownDocKeys: string[]
): {
  safeFileName: string;
  matchedPersonnel: PersonnelMatchRef | null;
  docKeyHint: string | null;
  matchBy: 'member_number' | 'reference_number' | 'email' | 'name' | null;
} {
  const normalizedPath = String(rawEntryPath || '').replace(/\\/g, '/');
  const baseName = normalizedPath.split('/').pop() || normalizedPath;
  const upperBase = baseName.toUpperCase();
  const lowerBase = baseName.toLowerCase();

  let docKeyHint: string | null = null;
  for (const key of knownDocKeys) {
    if (lowerBase.includes(key.toLowerCase()) || lowerBase.includes(key.replace(/([A-Z])/g, '_$1').toLowerCase())) {
      docKeyHint = key;
      break;
    }
  }
  if (!docKeyHint) {
    if (lowerBase.includes('pas_foto') || lowerBase.includes('pasfoto') || lowerBase.includes('foto')) docKeyHint = 'pasFoto';
    else if (lowerBase.includes('kartu_pelajar') || lowerBase.includes('ktp') || lowerBase.includes('identitas')) docKeyHint = 'kartuPelajar';
    else if (lowerBase.includes('pakta') || lowerBase.includes('integritas')) docKeyHint = 'paktaIntegritas';
    else if (lowerBase.includes('izin') || lowerBase.includes('orang_tua')) docKeyHint = 'izinOrangTua';
    else if (lowerBase.includes('sk') || lowerBase.includes('tugas')) docKeyHint = 'skPengangkatan';
    else if (lowerBase.includes('sertifikat') || lowerBase.includes('piagam')) docKeyHint = 'sertifikatKelulusan';
  }

  for (const p of personnel) {
    const mn = String(p.memberNumber || '').trim().toUpperCase();
    if (mn && upperBase.includes(mn)) {
      return { safeFileName: baseName, matchedPersonnel: p, docKeyHint, matchBy: 'member_number' };
    }
  }

  for (const p of personnel) {
    const ref = String(p.referenceNumber || '').trim().toUpperCase();
    if (ref && upperBase.includes(ref.replace(/\//g, '-'))) {
      return { safeFileName: baseName, matchedPersonnel: p, docKeyHint, matchBy: 'reference_number' };
    }
  }

  for (const p of personnel) {
    const em = String(p.email || '').trim().toLowerCase();
    if (em && lowerBase.includes(em.split('@')[0])) {
      return { safeFileName: baseName, matchedPersonnel: p, docKeyHint, matchBy: 'email' };
    }
  }

  const cleanFileSlug = lowerBase.replace(/[^a-z0-9]+/g, ' ').trim();
  for (const p of personnel) {
    const cleanName = p.fullName.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    if (cleanName.length >= 5 && cleanFileSlug.includes(cleanName)) {
      return { safeFileName: baseName, matchedPersonnel: p, docKeyHint, matchBy: 'name' };
    }
  }

  return { safeFileName: baseName, matchedPersonnel: null, docKeyHint, matchBy: null };
}
