export const OFFICIAL_ORG_NAME = 'Duta Pelajar Berbudaya Indonesia (DPBI)';
export const OFFICIAL_VERIFY_DOMAIN = 'https://satu.dutapelajarberbudaya.web.id';
export const OFFICIAL_VERIFY_BASE_URL = `${OFFICIAL_VERIFY_DOMAIN}/verify`;
export const LEGACY_VERIFY_HOST = 'verify.dutapelajarberbudaya.web.id';

export const OFFICIAL_VERIFICATION_FOOTER_TEXT =
  'Untuk memastikan keaslian dokumen ini, silakan lakukan verifikasi digital melalui sistem resmi Duta Pelajar Berbudaya Indonesia dengan memindai QR Code yang tersedia kemudian masukkan nomor dokumen sesuai yang tertera. Dokumen yang terdaftar dan valid akan otomatis muncul pada sistem database resmi DPBI. Segala bentuk pemalsuan, pengubahan data, maupun penggunaan tanpa izin di luar ketentuan organisasi bukan menjadi tanggung jawab Duta Pelajar Berbudaya Indonesia.';

export const ROMAN_MONTHS = [
  'I',
  'II',
  'III',
  'IV',
  'V',
  'VI',
  'VII',
  'VIII',
  'IX',
  'X',
  'XI',
  'XII',
] as const;

export type OfficialDocumentKind =
  | 'surat_resmi'
  | 'surat_keputusan'
  | 'surat_undangan'
  | 'surat_kerja_sama'
  | 'surat_keterangan'
  | 'surat_permohonan'
  | 'surat_tugas'
  | 'berita_acara'
  | 'memorandum'
  | 'surat_edaran'
  | 'proposal'
  | 'sertifikat'
  | 'lainnya'
  | (string & {});

export type OfficialNumberingKind = 'surat' | 'proposal' | 'sertifikat';

export type OfficialDocFieldRuleMode = 'required' | 'optional' | 'hidden';

export type OfficialDocFieldKey =
  | 'documentKind'
  | 'typeCode'
  | 'title'
  | 'subject'
  | 'recipientName'
  | 'scope'
  | 'batchCode'
  | 'unitOrRegion'
  | 'issuerRegion'
  | 'issuerIdentity'
  | 'signerInfo'
  | 'documentDate'
  | 'draftFile'
  | 'supportingAttachments'
  | 'description';

export type OfficialDocFieldRules = Record<OfficialDocFieldKey, OfficialDocFieldRuleMode>;

export const OFFICIAL_DOC_FIELD_DEFINITIONS: Array<{
  key: OfficialDocFieldKey;
  label: string;
  defaultRule: OfficialDocFieldRuleMode;
}> = [
  { key: 'documentKind', label: 'Jenis Dokumen', defaultRule: 'required' },
  { key: 'typeCode', label: 'Kode Jenis Dokumen', defaultRule: 'required' },
  { key: 'title', label: 'Nama / Judul Dokumen', defaultRule: 'required' },
  { key: 'subject', label: 'Perihal Dokumen', defaultRule: 'optional' },
  { key: 'recipientName', label: 'Tujuan / Penerima', defaultRule: 'optional' },
  { key: 'scope', label: 'Cakupan Dokumen', defaultRule: 'required' },
  { key: 'batchCode', label: 'Angkatan / Batch', defaultRule: 'optional' },
  { key: 'unitOrRegion', label: 'Unit / Bidang', defaultRule: 'optional' },
  { key: 'issuerRegion', label: 'Asal Daerah Penerbit', defaultRule: 'optional' },
  { key: 'issuerIdentity', label: 'Identitas Penerbit', defaultRule: 'optional' },
  { key: 'signerInfo', label: 'Nama & Jabatan Penandatangan', defaultRule: 'required' },
  { key: 'documentDate', label: 'Tanggal Dokumen', defaultRule: 'required' },
  { key: 'draftFile', label: 'Berkas PDF / Contoh Dokumen', defaultRule: 'optional' },
  { key: 'supportingAttachments', label: 'Lampiran Pendukung', defaultRule: 'optional' },
  { key: 'description', label: 'Catatan Tambahan', defaultRule: 'optional' },
];

export interface DocumentTypeDefinition {
  kind: OfficialDocumentKind;
  label: string;
  defaultLetterCode: string;
  numberingKind: OfficialNumberingKind;
  requiresActivityCode: boolean;
  showsRecipient: boolean;
  showsUnitRegion: boolean;
  showsBatch: boolean;
  showsExpiry: boolean;
  showsSubject: boolean;
  defaultOrientation: 'portrait' | 'landscape';
}

export interface OfficialDocumentTypeRecord extends DocumentTypeDefinition {
  category: string;
  description: string;
  numberFormat: string;
  isActive: boolean;
  signerRules: string[];
  requiredDocs: string[];
  scopeLevel: 'nasional' | 'wilayah' | 'semua';
  fieldRules: OfficialDocFieldRules;
  isSystem: boolean;
  sortOrder: number;
  createdAt?: string;
  updatedAt?: string;
}

export function buildDefaultFieldRulesForType(def: DocumentTypeDefinition): OfficialDocFieldRules {
  return {
    documentKind: 'required',
    typeCode: 'required',
    title: 'required',
    subject: def.showsSubject ? 'optional' : 'hidden',
    recipientName: def.kind === 'sertifikat' ? 'required' : def.showsRecipient ? 'optional' : 'hidden',
    scope: 'required',
    batchCode: def.showsBatch ? 'optional' : 'hidden',
    unitOrRegion: def.showsUnitRegion ? 'optional' : 'hidden',
    issuerRegion: 'optional',
    issuerIdentity: 'optional',
    signerInfo: 'required',
    documentDate: 'required',
    draftFile: 'optional',
    supportingAttachments: 'optional',
    description: 'optional',
  };
}

export const OFFICIAL_DOCUMENT_TYPES: DocumentTypeDefinition[] = [
  {
    kind: 'surat_resmi',
    label: 'Surat Resmi',
    defaultLetterCode: 'INT',
    numberingKind: 'surat',
    requiresActivityCode: false,
    showsRecipient: true,
    showsUnitRegion: true,
    showsBatch: false,
    showsExpiry: false,
    showsSubject: true,
    defaultOrientation: 'portrait',
  },
  {
    kind: 'surat_keputusan',
    label: 'Surat Keputusan (SK)',
    defaultLetterCode: 'SK',
    numberingKind: 'surat',
    requiresActivityCode: false,
    showsRecipient: true,
    showsUnitRegion: true,
    showsBatch: true,
    showsExpiry: true,
    showsSubject: false,
    defaultOrientation: 'portrait',
  },
  {
    kind: 'surat_undangan',
    label: 'Surat Undangan',
    defaultLetterCode: 'UND',
    numberingKind: 'surat',
    requiresActivityCode: false,
    showsRecipient: true,
    showsUnitRegion: true,
    showsBatch: false,
    showsExpiry: false,
    showsSubject: true,
    defaultOrientation: 'portrait',
  },
  {
    kind: 'surat_kerja_sama',
    label: 'Surat Kerja Sama',
    defaultLetterCode: 'KS',
    numberingKind: 'surat',
    requiresActivityCode: false,
    showsRecipient: true,
    showsUnitRegion: true,
    showsBatch: false,
    showsExpiry: true,
    showsSubject: true,
    defaultOrientation: 'portrait',
  },
  {
    kind: 'surat_keterangan',
    label: 'Surat Keterangan',
    defaultLetterCode: 'KET',
    numberingKind: 'surat',
    requiresActivityCode: false,
    showsRecipient: true,
    showsUnitRegion: true,
    showsBatch: true,
    showsExpiry: true,
    showsSubject: false,
    defaultOrientation: 'portrait',
  },
  {
    kind: 'surat_permohonan',
    label: 'Surat Permohonan',
    defaultLetterCode: 'PM',
    numberingKind: 'surat',
    requiresActivityCode: true,
    showsRecipient: true,
    showsUnitRegion: true,
    showsBatch: false,
    showsExpiry: false,
    showsSubject: true,
    defaultOrientation: 'portrait',
  },
  {
    kind: 'surat_tugas',
    label: 'Surat Tugas',
    defaultLetterCode: 'ST',
    numberingKind: 'surat',
    requiresActivityCode: false,
    showsRecipient: true,
    showsUnitRegion: true,
    showsBatch: true,
    showsExpiry: true,
    showsSubject: false,
    defaultOrientation: 'portrait',
  },
  {
    kind: 'berita_acara',
    label: 'Berita Acara',
    defaultLetterCode: 'BA',
    numberingKind: 'surat',
    requiresActivityCode: false,
    showsRecipient: false,
    showsUnitRegion: true,
    showsBatch: true,
    showsExpiry: false,
    showsSubject: true,
    defaultOrientation: 'portrait',
  },
  {
    kind: 'memorandum',
    label: 'Memorandum',
    defaultLetterCode: 'MEMO',
    numberingKind: 'surat',
    requiresActivityCode: false,
    showsRecipient: true,
    showsUnitRegion: true,
    showsBatch: false,
    showsExpiry: false,
    showsSubject: true,
    defaultOrientation: 'portrait',
  },
  {
    kind: 'surat_edaran',
    label: 'Surat Edaran',
    defaultLetterCode: 'EDR',
    numberingKind: 'surat',
    requiresActivityCode: false,
    showsRecipient: false,
    showsUnitRegion: true,
    showsBatch: true,
    showsExpiry: true,
    showsSubject: true,
    defaultOrientation: 'portrait',
  },
  {
    kind: 'proposal',
    label: 'Proposal Kegiatan',
    defaultLetterCode: 'PRO',
    numberingKind: 'proposal',
    requiresActivityCode: true,
    showsRecipient: false,
    showsUnitRegion: true,
    showsBatch: true,
    showsExpiry: false,
    showsSubject: true,
    defaultOrientation: 'portrait',
  },
  {
    kind: 'sertifikat',
    label: 'Sertifikat Resmi',
    defaultLetterCode: 'PK',
    numberingKind: 'sertifikat',
    requiresActivityCode: false,
    showsRecipient: true,
    showsUnitRegion: true,
    showsBatch: true,
    showsExpiry: false,
    showsSubject: false,
    defaultOrientation: 'landscape',
  },
  {
    kind: 'lainnya',
    label: 'Dokumen Resmi Lainnya',
    defaultLetterCode: 'PNG',
    numberingKind: 'surat',
    requiresActivityCode: false,
    showsRecipient: true,
    showsUnitRegion: true,
    showsBatch: false,
    showsExpiry: true,
    showsSubject: true,
    defaultOrientation: 'portrait',
  },
];

export const DOC_TYPE_MAP = new Map<OfficialDocumentKind, DocumentTypeDefinition>(
  OFFICIAL_DOCUMENT_TYPES.map((d) => [d.kind, d])
);

export const LETTER_TYPE_CODES = [
  { code: 'SK', label: 'Surat Keputusan' },
  { code: 'UND', label: 'Surat Undangan' },
  { code: 'KS', label: 'Surat Kerja Sama' },
  { code: 'KET', label: 'Surat Keterangan' },
  { code: 'SP', label: 'Surat Sponsorship' },
  { code: 'PM', label: 'Surat Permohonan' },
  { code: 'PNG', label: 'Surat Pengumuman' },
  { code: 'ST', label: 'Surat Tugas' },
  { code: 'BA', label: 'Berita Acara' },
  { code: 'MEMO', label: 'Memorandum' },
  { code: 'EDR', label: 'Surat Edaran' },
  { code: 'INT', label: 'Surat Internal' },
] as const;

export const PM_ACTIVITY_CODES = [
  { code: 'PM-SOS', label: 'Surat Permohonan Sosialisasi' },
  { code: 'PM-KER', label: 'Surat Permohonan Kerja Sama' },
  { code: 'PM-NAS', label: 'Surat Permohonan Narasumber' },
  { code: 'PM-DOK', label: 'Surat Permohonan Dokumen' },
  { code: 'PM-IZN', label: 'Surat Permohonan Izin' },
] as const;

export const PROPOSAL_ACTIVITY_CODES = [
  { code: 'PRO-SOS', label: 'Proposal Sosialisasi' },
  { code: 'PRO-PPKD', label: 'Proposal Program Pengembangan Kompetensi Duta' },
  { code: 'PRO-FPBI', label: 'Proposal Festival Pelajar Berbudaya Indonesia' },
  { code: 'PRO-HUT', label: 'Proposal Hari Ulang Tahun DPBI' },
  { code: 'PRO-KER', label: 'Proposal Kerja Sama' },
  { code: 'PRO-PEL', label: 'Proposal Pelatihan' },
  { code: 'PRO-SEM', label: 'Proposal Seminar/Webinar' },
  { code: 'PRO-WRK', label: 'Proposal Workshop' },
  { code: 'PRO-LOM', label: 'Proposal Lomba' },
  { code: 'PRO-BAK', label: 'Proposal Bakti Sosial' },
  { code: 'PRO-KUN', label: 'Proposal Kunjungan' },
  { code: 'PRO-RIS', label: 'Proposal Riset/Penelitian' },
  { code: 'PRO-DOK', label: 'Proposal Dokumentasi' },
  { code: 'PRO-MED', label: 'Proposal Media/Kampanye Digital' },
  { code: 'PRO-DON', label: 'Proposal Donasi/Penggalangan Dana' },
  { code: 'PRO-EKS', label: 'Proposal Ekshibisi/Pameran' },
] as const;

export const CERTIFICATE_TYPE_CODES = [
  { code: 'PK', label: 'Sertifikat Pengukuhan / Penghargaan' },
  { code: 'PG', label: 'Sertifikat Penghargaan Khusus' },
  { code: 'PT', label: 'Sertifikat Partisipasi' },
  { code: 'KP', label: 'Sertifikat Kepanitiaan' },
] as const;

export type OfficialDocumentLifecycleStatus =
  | 'draft'
  | 'pemeriksaan_otomatis'
  | 'perlu_perbaikan'
  | 'siap_diajukan'
  | 'menunggu_persetujuan_super_admin'
  | 'disetujui'
  | 'ditolak'
  | 'diterbitkan'
  | 'dicabut'
  | 'kedaluwarsa';

export type PdfInspectionStatus =
  | 'Lolos pemeriksaan otomatis'
  | 'Memerlukan pemeriksaan manual'
  | 'Gagal pemeriksaan'
  | 'Tidak dapat diperiksa otomatis';

export type SignatureTrustLevel =
  | 'internal_approval'
  | 'satu_dpbi_internal_tte'
  | 'psre_certified';

export const SIGNATURE_TRUST_LABELS: Record<SignatureTrustLevel, { title: string; subtitle: string }> = {
  internal_approval: {
    title: 'Persetujuan Internal Organisasi',
    subtitle: 'Keputusan persetujuan administratif internal melalui alur antrean SATU DPBI.',
  },
  satu_dpbi_internal_tte: {
    title: 'Tanda Tangan Elektronik Internal SATU DPBI',
    subtitle:
      'Penandaan identitas penandatangan internal yang terikat akun terautentikasi, QR verifikasi, dan hash SHA-256 (bukan sertifikat PSrE tersertifikasi).',
  },
  psre_certified: {
    title: 'Tanda Tangan Elektronik Tersertifikasi (PSrE)',
    subtitle: 'Integrasi penyedia sertifikasi elektronik eksternal tersertifikasi (arsitektur siap pakai).',
  },
};

export type PublicVerificationStatus =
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

export type StampMode = 'qr_and_tte' | 'qr_with_caption' | 'qr_only';

export interface SignaturePlacementConfig {
  page: number;
  sigX: number;
  sigY: number;
  sigWidth: number;
  sigHeight: number;
  qrX: number;
  qrY: number;
  qrSize: number;
  stampMode?: StampMode;
}

export const DEFAULT_SIGNATURE_PLACEMENT_PORTRAIT: SignaturePlacementConfig = {
  page: 1,
  sigX: 335,
  sigY: 96,
  sigWidth: 210,
  sigHeight: 82,
  qrX: 48,
  qrY: 96,
  qrSize: 78,
};

export const DEFAULT_SIGNATURE_PLACEMENT_LANDSCAPE: SignaturePlacementConfig = {
  page: 1,
  sigX: 540,
  sigY: 84,
  sigWidth: 240,
  sigHeight: 82,
  qrX: 54,
  qrY: 84,
  qrSize: 82,
};

/**
 * Extracts year, 1-based month, and day in strict Asia/Jakarta timezone.
 */
export function getJakartaDateParts(dateInput?: string | Date | null): {
  year: number;
  month: number;
  day: number;
  romanMonth: string;
} {
  let d: Date;
  if (dateInput instanceof Date) {
    d = Number.isNaN(dateInput.getTime()) ? new Date() : dateInput;
  } else if (typeof dateInput === 'string' && dateInput.trim()) {
    const raw = dateInput.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
      const [yStr, mStr, dStr] = raw.split('-');
      const monthNum = Math.max(1, Math.min(12, Number(mStr) || 1));
      return {
        year: Number(yStr) || new Date().getFullYear(),
        month: monthNum,
        day: Math.max(1, Math.min(31, Number(dStr) || 1)),
        romanMonth: ROMAN_MONTHS[monthNum - 1],
      };
    }
    const parsed = new Date(raw);
    d = Number.isNaN(parsed.getTime()) ? new Date() : parsed;
  } else {
    d = new Date();
  }

  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const parts = fmt.formatToParts(d);
  const year = Number(parts.find((p) => p.type === 'year')?.value || new Date().getFullYear());
  const month = Math.max(1, Math.min(12, Number(parts.find((p) => p.type === 'month')?.value || 1)));
  const day = Math.max(1, Math.min(31, Number(parts.find((p) => p.type === 'day')?.value || 1)));
  return {
    year,
    month,
    day,
    romanMonth: ROMAN_MONTHS[month - 1],
  };
}

export function normalizeCodeToken(raw: string, fallback = 'GEN'): string {
  const clean = (raw || '')
    .toUpperCase()
    .replace(/[^A-Z0-9-]/g, '')
    .replace(/-{2,}/g, '-')
    .replace(/^-|-$/g, '');
  return clean || fallback;
}

export function formatOfficialLetterNumber(params: {
  seq: number;
  typeCode: string;
  activityCode?: string | null;
  issuedAt?: string | Date | null;
}): string {
  const safeSeq = Math.max(1, Math.floor(params.seq));
  const padded = String(safeSeq).padStart(3, '0');
  const { year, romanMonth } = getJakartaDateParts(params.issuedAt);
  const cleanType = normalizeCodeToken(params.typeCode, 'INT');
  const cleanAct = params.activityCode ? normalizeCodeToken(params.activityCode, '') : '';

  let segment = cleanType;
  if (cleanAct) {
    if (cleanAct.startsWith(`${cleanType}-`) || cleanAct.startsWith('PM-') || cleanAct.startsWith('PRO-')) {
      segment = cleanAct;
    } else {
      segment = `${cleanType}-${cleanAct}`;
    }
  }
  return `${padded}/DPBI/${segment}/${romanMonth}/${year}`;
}

export function formatOfficialProposalNumber(params: {
  seq: number;
  activityCode: string;
  issuedAt?: string | Date | null;
}): string {
  const safeSeq = Math.max(1, Math.floor(params.seq));
  const padded = String(safeSeq).padStart(3, '0');
  const { year, romanMonth } = getJakartaDateParts(params.issuedAt);
  const cleanAct = normalizeCodeToken(params.activityCode, 'PRO-SOS');
  const segment = cleanAct.startsWith('PRO-') ? cleanAct : `PRO-${cleanAct}`;
  return `${padded}/DPBI/${segment}/${romanMonth}/${year}`;
}

export function formatOfficialCertificateNumber(params: {
  seq: number;
  certTypeCode?: string | null;
  batchCode?: string | null;
  year?: number | null;
  issuedAt?: string | Date | null;
}): string {
  const safeSeq = Math.max(1, Math.floor(params.seq));
  const padded = String(safeSeq).padStart(3, '0');
  const jakarta = getJakartaDateParts(params.issuedAt);
  const year = params.year && params.year >= 2020 && params.year <= 2100 ? params.year : jakarta.year;
  const certType = normalizeCodeToken(params.certTypeCode || 'PK', 'PK');
  const batch = normalizeCodeToken(params.batchCode || 'A1', 'A1');
  return `DPBI/SERT/${certType}/${batch}/${year}/${padded}`;
}

export function getSequenceCategoryAndPeriod(params: {
  documentKind: OfficialDocumentKind;
  numberingKindOverride?: OfficialNumberingKind | null;
  typeCode?: string | null;
  activityCode?: string | null;
  batchCode?: string | null;
  issuedAt?: string | Date | null;
}): {
  categoryKey: string;
  periodKey: string;
  numberingKind: OfficialNumberingKind;
} {
  const def = DOC_TYPE_MAP.get(params.documentKind);
  const numberingKind: OfficialNumberingKind = params.numberingKindOverride || def?.numberingKind || 'surat';
  const { year } = getJakartaDateParts(params.issuedAt);

  if (numberingKind === 'proposal') {
    return {
      categoryKey: 'PROPOSAL',
      periodKey: String(year),
      numberingKind,
    };
  }
  if (numberingKind === 'sertifikat') {
    return {
      categoryKey: 'SERTIFIKAT',
      periodKey: String(year),
      numberingKind,
    };
  }
  return {
    categoryKey: 'SURAT',
    periodKey: String(year),
    numberingKind: 'surat',
  };
}

export function buildVerificationUrl(verificationId: string, baseUrl = OFFICIAL_VERIFY_BASE_URL): string {
  const cleanBase = baseUrl.replace(/\/+$/, '');
  return `${cleanBase}/${encodeURIComponent(verificationId.trim())}`;
}

/**
 * Normalizes an official document number or verification ID into a traversal-safe URL path slug.
 * Example: "001/DPBI/PM-SOS/VIII/2026" -> "001-DPBI-PM-SOS-VIII-2026"
 */
export function toSafeDocumentSlug(rawInput: string): string {
  const raw = String(rawInput || '').trim();
  if (!raw) return 'dokumen-tidak-diketahui';
  // Prevent traversal or scheme injection before slugging
  if (raw.includes('..') || /^(javascript|data|vbscript|file):/i.test(raw)) {
    return 'input-tidak-valid';
  }
  const slug = raw
    .replace(/\//g, '-')
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^[.-]+|[.-]+$/g, '')
    .slice(0, 140);
  return slug || 'dokumen-tidak-diketahui';
}

export function isValidVerifySlug(slug: string): boolean {
  const s = String(slug || '').trim();
  if (!s || s.length > 140) return false;
  if (s.includes('..') || s.includes('/') || s.includes('\\')) return false;
  return /^[A-Za-z0-9._-]+$/.test(s);
}

export function buildCanonicalVerifyPath(
  status: PublicVerificationStatus,
  idOrNumber: string
): string {
  const slug = toSafeDocumentSlug(idOrNumber);
  return status === 'valid'
    ? `/verify/valid/${encodeURIComponent(slug)}`
    : `/verify/invalid/${encodeURIComponent(slug)}`;
}

export function extractVerificationIdFromInput(rawInput: string): string {
  const trimmed = String(rawInput || '')
    .replace(/[\x00-\x1f\x7f]/g, '')
    .trim();
  if (!trimmed) return '';
  if (trimmed.includes('..') || /^(javascript|data|vbscript|file):/i.test(trimmed)) {
    return '';
  }
  try {
    const urlToParse = /^https?:\/\//i.test(trimmed)
      ? trimmed
      : trimmed.startsWith('/')
      ? `${OFFICIAL_VERIFY_DOMAIN}${trimmed}`
      : null;
    if (urlToParse) {
      const u = new URL(urlToParse);
      const qId = u.searchParams.get('id') || u.searchParams.get('v') || u.searchParams.get('nomor') || u.searchParams.get('q');
      if (qId && qId.trim() && !qId.includes('..')) return qId.trim();
      const parts = u.pathname.split('/').filter(Boolean);
      const vIdx = parts.findIndex((seg) => seg.toLowerCase() === 'verify' || seg.toLowerCase() === 'v');
      if (vIdx !== -1 && parts[vIdx + 1]) {
        const sub = parts[vIdx + 1].toLowerCase();
        if ((sub === 'terverifikasi' || sub === 'valid' || sub === 'invalid') && parts[vIdx + 2]) {
          return decodeURIComponent(parts[vIdx + 2]).trim();
        }
        if (sub === 'terverifikasi' || sub === 'valid' || sub === 'invalid') {
          return '';
        }
        return decodeURIComponent(parts[vIdx + 1]).trim();
      }
      if (parts.length > 0) {
        return decodeURIComponent(parts[parts.length - 1]).trim();
      }
    }
  } catch {
    // treat as plain ID or document number
  }
  return trimmed;
}

const ALLOWED_VERIFY_HOSTS = new Set([
  'satu.dutapelajarberbudaya.web.id',
  'verify.dutapelajarberbudaya.web.id',
  'localhost',
  '127.0.0.1',
]);

export function validateVerifyQrContent(
  rawQrText: string,
  currentHost?: string
): { allowed: boolean; verificationId: string; reason?: string } {
  const trimmed = String(rawQrText || '').trim();
  if (!trimmed || trimmed.length > 512) {
    return { allowed: false, verificationId: '', reason: 'Isi QR Code kosong atau melebihi batas panjang.' };
  }
  const lower = trimmed.toLowerCase();
  if (/^(javascript|data|vbscript|file):/i.test(lower)) {
    return { allowed: false, verificationId: '', reason: 'Skema QR Code tidak diizinkan demi keamanan.' };
  }
  if (trimmed.includes('..')) {
    return { allowed: false, verificationId: '', reason: 'Format jalur QR Code tidak valid.' };
  }

  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      const host = parsed.hostname.toLowerCase();
      const extraHost = currentHost ? currentHost.split(':')[0].toLowerCase() : '';
      const hostAllowed =
        ALLOWED_VERIFY_HOSTS.has(host) || (Boolean(extraHost) && host === extraHost);
      if (!hostAllowed) {
        return {
          allowed: false,
          verificationId: '',
          reason: `Domain QR (${parsed.hostname}) bukan domain verifikasi resmi SATU DPBI.`,
        };
      }
      const extracted = extractVerificationIdFromInput(trimmed);
      if (!extracted) {
        return { allowed: false, verificationId: '', reason: 'Tautan QR tidak memuat ID atau nomor dokumen.' };
      }
      return { allowed: true, verificationId: extracted };
    } catch {
      return { allowed: false, verificationId: '', reason: 'Format URL pada QR Code tidak valid.' };
    }
  }

  if (trimmed.startsWith('/')) {
    const extracted = extractVerificationIdFromInput(trimmed);
    if (!extracted || (!trimmed.toLowerCase().startsWith('/verify') && !trimmed.toLowerCase().startsWith('/v/'))) {
      return { allowed: false, verificationId: '', reason: 'Jalur verifikasi relatif pada QR tidak dikenali.' };
    }
    return { allowed: true, verificationId: extracted };
  }

  if (!/^[a-zA-Z0-9/._-]{4,140}$/.test(trimmed)) {
    return {
      allowed: false,
      verificationId: '',
      reason: 'QR Code tidak berisi ID Verifikasi atau nomor dokumen resmi SATU DPBI.',
    };
  }
  return { allowed: true, verificationId: trimmed };
}

export function formatSubmissionNumber(verificationId: string, createdAt?: string | null): string {
  const year =
    createdAt && /^\d{4}/.test(createdAt) ? createdAt.slice(0, 4) : String(getJakartaDateParts().year);
  const tail = String(verificationId || 'DRAFT')
    .replace(/^dpbi-doc-/i, '')
    .replace(/[^a-zA-Z0-9]/g, '')
    .toUpperCase()
    .slice(-8)
    .padStart(6, '0');
  return `PGJ-${year}-${tail}`;
}

export function generateVerificationId(_kind?: OfficialDocumentKind): string {
  const bytes = new Uint8Array(12);
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    throw new Error('CSPRNG crypto.getRandomValues tidak tersedia pada runtime ini.');
  }
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `dpbi-doc-${hex}`;
}

export interface RawVerificationRecordInput {
  id: string;
  verificationId: string;
  documentNumber: string | null;
  documentKind: OfficialDocumentKind;
  title: string;
  subject?: string | null;
  description?: string | null;
  status: OfficialDocumentLifecycleStatus;
  inspectionStatus?: string | null;
  currentVersion?: number | null;
  issuedAt: string | null;
  approvedAt: string | null;
  signedAt: string | null;
  revokedAt: string | null;
  revocationReasonPublic?: string | null;
  expiresAt?: string | null;
  signerName?: string | null;
  signerTitle?: string | null;
  issuerName?: string | null;
  unitOrRegion?: string | null;
  finalPdfSha256?: string | null;
  signatureTrustLevel?: SignatureTrustLevel;
  publicPreviewAllowed?: boolean;
  // Intentionally excluded sensitive properties
  nik?: string;
  nisn?: string;
  phone?: string;
  email?: string;
  address?: string;
  internalAuditNote?: string;
  internalRejectionReason?: string;
}

export type PublicVerifyRecordInput = RawVerificationRecordInput;

export interface PublicVerificationView {
  found: boolean;
  verificationStatus: PublicVerificationStatus;
  statusLabel: string;
  statusDescription: string;
  verificationId: string | null;
  documentNumber: string | null;
  canonicalSlug: string | null;
  suggestedRoute: string | null;
  documentKindLabel: string | null;
  administrativeCategory: string | null;
  documentVersion: number | null;
  title: string | null;
  notesPublic: string | null;
  issuedAt: string | null;
  approvedAt: string | null;
  signedAt: string | null;
  revokedAt: string | null;
  revocationReasonPublic: string | null;
  expiresAt: string | null;
  checkedAt: string;
  signerName: string | null;
  signerTitle: string | null;
  signatureMethodLabel: string | null;
  issuerOrganization: string;
  unitOrRegion: string | null;
  integrityHashSha256: string | null;
  hashMatchesUploadedFile: boolean | null;
  publicPdfAvailable: boolean;
  verificationUrl: string | null;
  reissuedFromVerificationId?: string | null;
  replacedByVerificationId?: string | null;
  replacedByNumber?: string | null;
  isDeletedTombstone?: boolean;
}

export function getAdministrativeCategoryLabel(kind: OfficialDocumentKind): string {
  const def = DOC_TYPE_MAP.get(kind);
  if (!def) return 'Administrasi Umum';
  if (def.numberingKind === 'proposal') return 'Program & Proposal Kegiatan';
  if (def.numberingKind === 'sertifikat') return 'Sertifikasi & Penghargaan';
  return 'Persuratan & Penetapan Resmi';
}

export function buildPublicVerificationResponse(
  record: RawVerificationRecordInput | null,
  options?: { uploadedFileSha256?: string | null; nowIso?: string; queriedInput?: string }
): PublicVerificationView {
  const checkedAt = options?.nowIso || new Date().toISOString();

  if (!record) {
    const fallbackSlug = options?.queriedInput ? toSafeDocumentSlug(options.queriedInput) : 'tidak-ditemukan';
    return {
      found: false,
      verificationStatus: 'tidak_ditemukan',
      statusLabel: 'Nomor atau Token Tidak Ditemukan',
      statusDescription:
        'Nomor dokumen atau token verifikasi yang diperiksa tidak terdaftar dalam registri dokumen resmi SATU DPBI.',
      verificationId: null,
      documentNumber: null,
      canonicalSlug: fallbackSlug,
      suggestedRoute: `/verify/invalid/${encodeURIComponent(fallbackSlug)}`,
      documentKindLabel: null,
      administrativeCategory: null,
      documentVersion: null,
      title: null,
      notesPublic: null,
      issuedAt: null,
      approvedAt: null,
      signedAt: null,
      revokedAt: null,
      revocationReasonPublic: null,
      expiresAt: null,
      checkedAt,
      signerName: null,
      signerTitle: null,
      signatureMethodLabel: null,
      issuerOrganization: OFFICIAL_ORG_NAME,
      unitOrRegion: null,
      integrityHashSha256: null,
      hashMatchesUploadedFile: null,
      publicPdfAvailable: false,
      verificationUrl: null,
    };
  }

  const nowMs = Date.parse(checkedAt) || Date.now();
  const def = DOC_TYPE_MAP.get(record.documentKind);
  const kindLabel = def?.label || 'Dokumen Resmi';
  const adminCategory = getAdministrativeCategoryLabel(record.documentKind);
  const trustInfo =
    SIGNATURE_TRUST_LABELS[record.signatureTrustLevel || 'satu_dpbi_internal_tte'] ||
    SIGNATURE_TRUST_LABELS.satu_dpbi_internal_tte;

  let verificationStatus: PublicVerificationStatus = 'belum_diterbitkan';
  let statusLabel = 'Dokumen Belum Diterbitkan';
  let statusDescription = 'Dokumen masih berada pada tahap penyusunan administratif dan belum diterbitkan secara resmi.';

  const uploadedHash = options?.uploadedFileSha256?.trim().toLowerCase() || null;
  const storedHash = record.finalPdfSha256?.trim().toLowerCase() || null;
  let hashMatchesUploadedFile: boolean | null = null;
  if (uploadedHash && storedHash) {
    hashMatchesUploadedFile = uploadedHash === storedHash;
  } else if (uploadedHash && !storedHash) {
    hashMatchesUploadedFile = false;
  }

  if (record.status === 'dicabut' || record.revokedAt) {
    verificationStatus = 'dicabut';
    statusLabel = 'Dokumen Telah Dicabut';
    statusDescription =
      'Dokumen ini pernah diterbitkan oleh organisasi, namun status berlakunya telah dicabut secara resmi sehingga tidak dapat digunakan kembali.';
  } else if (
    record.status === 'kedaluwarsa' ||
    (record.expiresAt && Number.isFinite(Date.parse(record.expiresAt)) && Date.parse(record.expiresAt) < nowMs)
  ) {
    verificationStatus = 'kedaluwarsa';
    statusLabel = 'Dokumen Kedaluwarsa';
    statusDescription = 'Masa berlaku administratif dokumen ini telah berakhir sesuai tanggal ketentuan dokumen.';
  } else if (record.status === 'perlu_perbaikan') {
    verificationStatus = 'perlu_revisi';
    statusLabel = 'Dokumen Memerlukan Revisi';
    statusDescription =
      'Naskah dokumen dikembalikan untuk perbaikan administratif sehingga belum disahkan atau diterbitkan secara resmi.';
  } else if (record.status === 'ditolak') {
    verificationStatus = 'ditolak';
    statusLabel = 'Pengajuan Dokumen Ditolak';
    statusDescription = 'Pengajuan dokumen ini ditolak pada tahap peninjauan sehingga tidak berlaku sebagai dokumen resmi DPBI.';
  } else if (record.status === 'menunggu_persetujuan_super_admin' || record.status === 'disetujui') {
    verificationStatus = 'menunggu_persetujuan';
    statusLabel = 'Menunggu Persetujuan Pejabat Berwenang';
    statusDescription =
      'Dokumen sedang berada dalam proses persetujuan berjenjang dan belum dapat dianggap sah sebelum diterbitkan.';
  } else if (
    record.status === 'pemeriksaan_otomatis' &&
    (record.inspectionStatus === 'Memerlukan pemeriksaan manual' ||
      record.inspectionStatus === 'Tidak dapat diperiksa otomatis')
  ) {
    verificationStatus = 'perlu_pemeriksaan_manual';
    statusLabel = 'Dokumen Memerlukan Pemeriksaan Manual';
    statusDescription =
      'Dokumen sedang dijadwalkan untuk peninjauan manual oleh petugas berwenang dan belum diterbitkan final.';
  } else if (record.status === 'diterbitkan') {
    if (hashMatchesUploadedFile === false) {
      verificationStatus = 'hash_tidak_cocok';
      statusLabel = 'Integritas Berkas PDF Tidak Cocok';
      statusDescription =
        'Berkas PDF yang diunggah memiliki sidik jari SHA-256 yang berbeda dari salinan arsip resmi final SATU DPBI. Kondisi ini dapat disebabkan pengubahan isi berkas maupun pemindaian/kompresi ulang.';
    } else {
      verificationStatus = 'valid';
      statusLabel = 'Dokumen Sah & Terverifikasi';
      statusDescription =
        'Dokumen resmi tercatat aktif dalam registri SATU DPBI dan telah melalui persetujuan pejabat berwenang serta penandaan integritas digital.';
    }
  }

  const isIssuedOrHistoric = ['diterbitkan', 'dicabut', 'kedaluwarsa'].includes(record.status);
  const canonicalSlug = toSafeDocumentSlug(
    (isIssuedOrHistoric && record.documentNumber) ? record.documentNumber : record.verificationId
  );
  const suggestedRoute = buildCanonicalVerifyPath(verificationStatus, canonicalSlug);

  return {
    found: true,
    verificationStatus,
    statusLabel,
    statusDescription,
    verificationId: record.verificationId,
    documentNumber: isIssuedOrHistoric ? record.documentNumber : null,
    canonicalSlug,
    suggestedRoute,
    documentKindLabel: kindLabel,
    administrativeCategory: adminCategory,
    documentVersion: record.currentVersion ?? 1,
    title: isIssuedOrHistoric ? record.title : 'Dokumen Dalam Proses Administrasi',
    notesPublic:
      isIssuedOrHistoric && record.description && record.description.trim()
        ? record.description.trim().slice(0, 320)
        : null,
    issuedAt: isIssuedOrHistoric ? record.issuedAt : null,
    approvedAt: isIssuedOrHistoric ? record.approvedAt : null,
    signedAt: isIssuedOrHistoric ? record.signedAt : null,
    revokedAt: record.revokedAt,
    revocationReasonPublic:
      verificationStatus === 'dicabut' && record.revocationReasonPublic
        ? record.revocationReasonPublic
        : null,
    expiresAt: record.expiresAt || null,
    checkedAt,
    signerName: isIssuedOrHistoric ? record.signerName || null : null,
    signerTitle: isIssuedOrHistoric ? record.signerTitle || null : null,
    signatureMethodLabel: isIssuedOrHistoric ? trustInfo.title : null,
    issuerOrganization: OFFICIAL_ORG_NAME,
    unitOrRegion: isIssuedOrHistoric ? record.unitOrRegion || 'Nasional' : null,
    integrityHashSha256: isIssuedOrHistoric ? record.finalPdfSha256 || null : null,
    hashMatchesUploadedFile,
    publicPdfAvailable: Boolean(record.publicPreviewAllowed && record.status === 'diterbitkan' && hashMatchesUploadedFile !== false),
    verificationUrl: buildVerificationUrl(record.verificationId),
  };
}

export function buildDeletedVerificationResponse(opts?: {
  verificationId?: string | null;
  documentNumber?: string | null;
  queriedInput?: string;
  isPermanent?: boolean;
  nowIso?: string;
}): PublicVerificationView {
  const checkedAt = opts?.nowIso || new Date().toISOString();
  const slugSource =
    opts?.documentNumber ||
    opts?.verificationId ||
    opts?.queriedInput ||
    'dokumen-dihapus';
  const canonicalSlug = toSafeDocumentSlug(slugSource);
  return {
    found: false,
    verificationStatus: 'dihapus',
    statusLabel: 'Dokumen Dihapus atau Tidak Tersedia',
    statusDescription: opts?.isPermanent
      ? 'Dokumen ini telah dihapus secara permanen dari arsip aktif oleh administrator berwenang dan tidak lagi tersedia untuk verifikasi maupun pratinjau publik.'
      : 'Dokumen ini sedang berada di Tempat Sampah atau telah ditarik dari peredaran sehingga tidak tersedia untuk verifikasi publik.',
    verificationId: opts?.verificationId || null,
    documentNumber: null,
    canonicalSlug,
    suggestedRoute: `/verify/invalid/${encodeURIComponent(canonicalSlug)}`,
    documentKindLabel: null,
    administrativeCategory: null,
    documentVersion: null,
    title: null,
    notesPublic: null,
    issuedAt: null,
    approvedAt: null,
    signedAt: null,
    revokedAt: null,
    revocationReasonPublic: null,
    expiresAt: null,
    checkedAt,
    signerName: null,
    signerTitle: null,
    signatureMethodLabel: null,
    issuerOrganization: OFFICIAL_ORG_NAME,
    unitOrRegion: null,
    integrityHashSha256: null,
    hashMatchesUploadedFile: null,
    publicPdfAvailable: false,
    verificationUrl: null,
    isDeletedTombstone: true,
  };
}

export interface StoredFileDeletionSafetyInput {
  targetFileIds: string[];
  activeReferencesByFileId: Record<string, number>;
  storedNameByFileId: Record<string, string | null>;
  remainingStoredNameCounts: Record<string, number>;
}

export interface StoredFileDeletionSafetyPlan {
  deletableFileIds: string[];
  keptSharedFileIds: string[];
  unlinkableStoredNames: string[];
}

/**
 * Pure reference-safety planner for deleting stored_files rows and physical blobs.
 * A stored_files row is only eligible for deletion when zero active DB references remain
 * across all tables, and a physical stored_name file on disk is only unlinked when no other
 * stored_files row points to the same stored_name.
 */
export function evaluateStoredFileDeletionSafety(
  input: StoredFileDeletionSafetyInput
): StoredFileDeletionSafetyPlan {
  const uniqueIds = Array.from(new Set(input.targetFileIds.filter((id) => Boolean(id && id.trim()))));
  const deletableFileIds: string[] = [];
  const keptSharedFileIds: string[] = [];
  const projectedStoredNameCounts: Record<string, number> = { ...input.remainingStoredNameCounts };

  for (const fileId of uniqueIds) {
    const refCount = Number(input.activeReferencesByFileId[fileId] ?? 0);
    if (refCount > 0) {
      keptSharedFileIds.push(fileId);
      continue;
    }
    deletableFileIds.push(fileId);
    const storedName = input.storedNameByFileId[fileId];
    if (storedName) {
      projectedStoredNameCounts[storedName] = Math.max(0, Number(projectedStoredNameCounts[storedName] ?? 1) - 1);
    }
  }

  const unlinkableStoredNamesSet = new Set<string>();
  for (const fileId of deletableFileIds) {
    const storedName = input.storedNameByFileId[fileId];
    if (storedName && Number(projectedStoredNameCounts[storedName] ?? 0) === 0) {
      unlinkableStoredNamesSet.add(storedName);
    }
  }

  return {
    deletableFileIds,
    keptSharedFileIds,
    unlinkableStoredNames: Array.from(unlinkableStoredNamesSet),
  };
}

export function sanitizeSpreadsheetFormulaCell(value: string): string {
  const s = String(value ?? '').replace(/\r/g, ' ').trim();
  if (/^[=+\-@\t]/.test(s)) {
    return `'${s}`;
  }
  return s;
}

export interface BulkCertificateRowInput {
  rowIndex: number;
  recipientName: string;
  certTypeCode: string;
  batchCode: string;
  year: number;
  activityName: string;
  issuedDate: string;
  signerTitle: string;
  notes?: string;
}

export interface BulkCertificateValidationResult {
  validRows: BulkCertificateRowInput[];
  invalidRows: { rowIndex: number; recipientName: string; reason: string }[];
  duplicateRows: { rowIndex: number; recipientName: string; duplicateOfRow: number }[];
  totalRows: number;
}

export function validateBulkCertificateRows(
  rows: Partial<BulkCertificateRowInput>[],
  maxRows = 500
): BulkCertificateValidationResult {
  const bounded = rows.slice(0, maxRows);
  const validRows: BulkCertificateRowInput[] = [];
  const invalidRows: { rowIndex: number; recipientName: string; reason: string }[] = [];
  const duplicateRows: { rowIndex: number; recipientName: string; duplicateOfRow: number }[] = [];
  const seenKeys = new Map<string, number>();

  bounded.forEach((raw, idx) => {
    const rowIndex = Number(raw.rowIndex || idx + 1);
    const recipientName = String(raw.recipientName ?? '').trim();
    const certTypeCode = normalizeCodeToken(String(raw.certTypeCode || 'PK'), 'PK');
    const batchCode = normalizeCodeToken(String(raw.batchCode || 'A1'), 'A1');
    const year = Number(raw.year || getJakartaDateParts().year);
    const activityName = String(raw.activityName ?? '').trim();
    const issuedDate = String(raw.issuedDate ?? '').trim() || new Date().toISOString().slice(0, 10);
    const signerTitle = String(raw.signerTitle ?? '').trim() || 'Ketua Umum DPBI';
    const notes = String(raw.notes ?? '').trim();

    if (!recipientName || recipientName.length < 2) {
      invalidRows.push({
        rowIndex,
        recipientName: recipientName || '(Kosong)',
        reason: 'Nama penerima kosong atau terlalu singkat.',
      });
      return;
    }
    if (!activityName) {
      invalidRows.push({
        rowIndex,
        recipientName,
        reason: 'Nama kegiatan sertifikat wajib diisi.',
      });
      return;
    }
    if (!Number.isFinite(year) || year < 2020 || year > 2100) {
      invalidRows.push({
        rowIndex,
        recipientName,
        reason: 'Tahun penerbitan tidak valid.',
      });
      return;
    }

    const dedupeKey = `${recipientName.toLowerCase()}|${certTypeCode}|${batchCode}|${year}|${activityName.toLowerCase()}`;
    const prevRow = seenKeys.get(dedupeKey);
    if (prevRow !== undefined) {
      duplicateRows.push({
        rowIndex,
        recipientName,
        duplicateOfRow: prevRow,
      });
      return;
    }
    seenKeys.set(dedupeKey, rowIndex);

    validRows.push({
      rowIndex,
      recipientName: sanitizeSpreadsheetFormulaCell(recipientName),
      certTypeCode,
      batchCode,
      year,
      activityName: sanitizeSpreadsheetFormulaCell(activityName),
      issuedDate,
      signerTitle: sanitizeSpreadsheetFormulaCell(signerTitle),
      notes: sanitizeSpreadsheetFormulaCell(notes),
    });
  });

  return {
    validRows,
    invalidRows,
    duplicateRows,
    totalRows: bounded.length,
  };
}

export type EmailNotificationClassification =
  | 'security_mandatory'
  | 'transactional'
  | 'operational';

export const EMAIL_PREFERENCE_CATEGORIES: {
  key: 'emailDokumen' | 'emailProposal' | 'emailTugas' | 'emailKegiatan' | 'emailPengingatAktif';
  label: string;
  description: string;
  classification: EmailNotificationClassification;
  lockedOn: boolean;
}[] = [
  {
    key: 'emailDokumen',
    label: 'Alur Dokumen Resmi & Persetujuan',
    description: 'Penerimaan pengajuan, permintaan revisi, persetujuan, penolakan, penerbitan, dan ketersediaan sertifikat.',
    classification: 'transactional',
    lockedOn: false,
  },
  {
    key: 'emailProposal',
    label: 'Proposal, LKL & Verifikasi Profil',
    description: 'Status peninjauan proposal kegiatan, LKL, koreksi data profil, dan balasan tiket helpdesk.',
    classification: 'transactional',
    lockedOn: false,
  },
  {
    key: 'emailTugas',
    label: 'Pengingat Tugas & Tenggat Operasional',
    description: 'Pengingat tenggat tugas, laporan bulanan wilayah yang belum dikirim, dan tindak lanjut.',
    classification: 'operational',
    lockedOn: false,
  },
  {
    key: 'emailKegiatan',
    label: 'Pengumuman Organisasi & Pembaruan Jadwal',
    description: 'Perubahan jadwal kegiatan kalender, pembaruan sistem, dan pengumuman resmi organisasi.',
    classification: 'operational',
    lockedOn: false,
  },
  {
    key: 'emailPengingatAktif',
    label: 'Pengingat Aktivitas Akun Berkala (7/14/30 Hari)',
    description: 'Sapaan berkala apabila akun tidak masuk portal selama 7, 14, atau 30 hari.',
    classification: 'operational',
    lockedOn: false,
  },
];

export const MANDATORY_SECURITY_EMAIL_CODES = new Set([
  'undangan_akun',
  'kirim_ulang_undangan',
  'aktivasi_berhasil',
  'reset_password',
  'konfirmasi_reset_password',
  'kode_otp_login',
  'peringatan_keamanan_login',
  'akun_ditangguhkan',
  'akun_diaktifkan_kembali',
  'perubahan_perangkat_tepercaya',
  'perubahan_role_akun',
  'dokumen_disetujui_resmi',
  'dokumen_dicabut_resmi',
  'persetujuan_menunggu_tindakan',
]);

export function shouldSendNotificationEmailForCategory(
  templateCode: string,
  userPrefs: Record<string, unknown> | null | undefined
): boolean {
  if (MANDATORY_SECURITY_EMAIL_CODES.has(templateCode)) {
    return true;
  }
  const prefs = userPrefs ?? {};
  if (templateCode.startsWith('dokumen_') || templateCode.startsWith('sertifikat_')) {
    return prefs.emailDokumen !== false;
  }
  if (
    templateCode.includes('proposal') ||
    templateCode.includes('laporan') ||
    templateCode.includes('lkl') ||
    templateCode.includes('kendala') ||
    templateCode.includes('profil')
  ) {
    return prefs.emailProposal !== false;
  }
  if (templateCode.includes('tenggat') || templateCode.includes('tugas')) {
    return prefs.emailTugas !== false;
  }
  if (templateCode.startsWith('pengingat_tidak_aktif_')) {
    return prefs.emailPengingatAktif !== false;
  }
  if (
    templateCode.includes('pengumuman') ||
    templateCode.includes('kalender') ||
    templateCode.includes('kegiatan') ||
    templateCode.includes('pembaruan')
  ) {
    return prefs.emailKegiatan !== false;
  }
  return true;
}

export const INACTIVE_REMINDER_MILESTONES = [7, 14, 30] as const;

export function determineEligibleInactiveMilestone(params: {
  accountStatus: string;
  lastLoginAt: string | null;
  sentStagesAfterLastLogin: number[];
  excluded?: boolean;
  nowMs?: number;
}): 7 | 14 | 30 | null {
  if (params.excluded) return null;
  if (params.accountStatus !== 'aktif') return null;
  if (!params.lastLoginAt) return null;
  const loginMs = Date.parse(params.lastLoginAt);
  if (!Number.isFinite(loginMs)) return null;
  const nowMs = params.nowMs ?? Date.now();
  const inactiveDays = Math.floor((nowMs - loginMs) / (24 * 60 * 60 * 1000));
  if (inactiveDays < 7) return null;

  const sentSet = new Set(params.sentStagesAfterLastLogin);
  // Pick the highest reached milestone not yet sent in this inactivity window
  if (inactiveDays >= 30 && !sentSet.has(30)) return 30;
  if (inactiveDays >= 14 && !sentSet.has(14)) return 14;
  if (inactiveDays >= 7 && !sentSet.has(7)) return 7;
  return null;
}
