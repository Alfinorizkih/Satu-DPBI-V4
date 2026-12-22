export type EditorialContentType = 'berita' | 'artikel' | 'opini';

export type EditorialStatus =
  | 'draft'
  | 'diajukan'
  | 'pemeriksaan_wilayah'
  | 'pemeriksaan_nasional'
  | 'revisi'
  | 'disetujui'
  | 'terjadwal'
  | 'diterbitkan'
  | 'dikoreksi'
  | 'diarsipkan';

export type ArticleKind = 'opini' | 'analisis' | 'edukasi' | 'esai' | 'ulasan';

export const EDITORIAL_STATUS_LABELS: Record<EditorialStatus, string> = {
  draft: 'Draft',
  diajukan: 'Diajukan',
  pemeriksaan_wilayah: 'Pemeriksaan Wilayah (Korwil)',
  pemeriksaan_nasional: 'Pemeriksaan Nasional (Super Admin & Seknas)',
  revisi: 'Perlu Revisi',
  disetujui: 'Disetujui',
  terjadwal: 'Terjadwal Tayang',
  diterbitkan: 'Diterbitkan',
  dikoreksi: 'Dikoreksi',
  diarsipkan: 'Diarsipkan',
};

export const ARTICLE_KIND_LABELS: Record<ArticleKind, string> = {
  opini: 'Opini',
  analisis: 'Analisis',
  edukasi: 'Edukasi',
  esai: 'Esai',
  ulasan: 'Ulasan',
};

export const NEWS_CATEGORIES = [
  'Kegiatan Nasional',
  'Kegiatan Wilayah',
  'Budaya & Literasi',
  'Pendidikan & Sekolah',
  'Kemitraan & Kolaborasi',
  'Kebijakan Organisasi',
] as const;

export const ARTICLE_CATEGORIES = [
  'Edukasi & Tata Kelola',
  'Budaya Nusantara',
  'Kepemimpinan Pelajar',
  'Opini & Analisis',
  'Ulasan Program',
  'Esai Literasi',
] as const;

export const OPINI_CATEGORIES = [
  'Opini Pelajar',
  'Refleksi Kebudayaan',
  'Gagasan Kepemimpinan',
  'Perspektif Pendidikan',
] as const;

export function normalizeEditorialStatus(rawStatus: unknown, approvalStage?: unknown): EditorialStatus {
  const s = String(rawStatus || '').trim().toLowerCase();
  const stage = String(approvalStage || '').trim().toLowerCase();
  if (s === 'arsip' || s === 'diarsipkan') return 'diarsipkan';
  if (s === 'ditinjau') {
    if (stage === 'menunggu_korwil') return 'pemeriksaan_wilayah';
    return 'pemeriksaan_nasional';
  }
  if (
    [
      'draft',
      'diajukan',
      'pemeriksaan_wilayah',
      'pemeriksaan_nasional',
      'revisi',
      'disetujui',
      'terjadwal',
      'diterbitkan',
      'dikoreksi',
      'diarsipkan',
    ].includes(s)
  ) {
    return s as EditorialStatus;
  }
  return 'draft';
}

export function isPubliclyVisibleEditorialStatus(status: unknown): boolean {
  const s = String(status || '').trim().toLowerCase();
  return s === 'diterbitkan' || s === 'dikoreksi';
}

export function calculateReadingMinutes(markdownText: string): number {
  const stripped = String(markdownText || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[#>*_~`-]/g, ' ')
    .trim();
  if (!stripped) return 1;
  const words = stripped.split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.ceil(words / 200));
}

export function validateNewsFiveWOneH(input: {
  whoText?: string;
  whatText?: string;
  whenText?: string;
  whereText?: string;
  whyText?: string;
  howText?: string;
  sourceReferences?: string;
}): { complete: boolean; missing: string[]; score: number } {
  const checks: Array<[string, string | undefined]> = [
    ['Siapa (Who)', input.whoText],
    ['Apa (What)', input.whatText],
    ['Kapan (When)', input.whenText],
    ['Di mana (Where)', input.whereText],
    ['Mengapa (Why)', input.whyText],
    ['Bagaimana (How)', input.howText],
    ['Sumber Informasi', input.sourceReferences],
  ];
  const missing = checks.filter(([, v]) => !String(v || '').trim()).map(([label]) => label);
  const score = Math.round(((checks.length - missing.length) / checks.length) * 100);
  return {
    complete: missing.length === 0,
    missing,
    score,
  };
}

export interface EditorialDraftFactualHints {
  wordCount: number;
  readingMinutes: number;
  suggestedSlug: string;
  suggestedExcerpt: string;
  suggestedSeoTitle: string;
  suggestedSeoDescription: string;
  detectedDates: string[];
  detectedQuotes: string[];
  detectedHeadings: string[];
  suggestedTags: string[];
  consistencyNotes: string[];
}

/**
 * Menganalisis draf tulisan secara lokal untuk membantu penulis tanpa mengarang fakta, tanggal, entitas, atau kutipan baru.
 * Seluruh keluaran semata-mata bersumber dari teks judul dan isi yang benar-benar ditulis oleh pengguna.
 */
export function analyzeEditorialDraftFactualHints(
  titleRaw: string,
  bodyMarkdownRaw: string
): EditorialDraftFactualHints {
  const title = String(titleRaw || '').trim();
  const body = String(bodyMarkdownRaw || '').trim();
  const plain = body
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[#>*_~`-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const words = plain ? plain.split(/\s+/).filter(Boolean) : [];
  const wordCount = words.length;
  const readingMinutes = calculateReadingMinutes(body);

  const suggestedSlug = title
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 72);

  const firstSentence = plain.split(/(?<=[.!?])\s+/)[0] || plain;
  const suggestedExcerpt = firstSentence.slice(0, 180).trim();
  const suggestedSeoTitle = title.slice(0, 70);
  const suggestedSeoDescription = (suggestedExcerpt || plain).slice(0, 158).trim();

  const dateMatches = body.match(
    /\b(?:\d{1,2}\s+(?:Januari|Februari|Maret|April|Mei|Juni|Juli|Agustus|September|Oktober|November|Desember)\s+\d{4}|\d{4}-\d{2}-\d{2})\b/gi
  );
  const detectedDates = Array.from(new Set(dateMatches || [])).slice(0, 5);

  const quoteMatches = body.match(/"([^"\n]{10,180})"/g) || [];
  const detectedQuotes = Array.from(new Set(quoteMatches.map((q) => q.slice(1, -1).trim()))).slice(0, 4);

  const detectedHeadings = body
    .split(/\r?\n/)
    .filter((l) => /^#{1,3}\s+/.test(l.trim()))
    .map((l) => l.trim().replace(/^#{1,3}\s+/, ''))
    .slice(0, 8);

  const stopWords = new Set([
    'yang', 'dan', 'di', 'ke', 'dari', 'pada', 'untuk', 'dengan', 'dalam', 'atas',
    'oleh', 'adalah', 'sebagai', 'atau', 'ini', 'itu', 'para', 'satu', 'dpbi',
    'dapat', 'akan', 'telah', 'juga', 'serta', 'secara', 'agar', 'saat', 'hari',
  ]);
  const freq = new Map<string, number>();
  for (const w of `${title} ${plain}`.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/)) {
    if (w.length < 4 || stopWords.has(w)) continue;
    freq.set(w, (freq.get(w) || 0) + 1);
  }
  const suggestedTags = [...freq.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([word]) => word);

  const consistencyNotes: string[] = [];
  if (!title) consistencyNotes.push('Judul tulisan belum diisi.');
  if (wordCount < 40) consistencyNotes.push('Draf masih sangat ringkas (< 40 kata); pertimbangkan melengkapi konteks bila diperlukan.');
  if (detectedHeadings.length === 0 && wordCount > 180) {
    consistencyNotes.push('Artikel panjang akan lebih nyaman dibaca dengan subjudul (##).');
  }
  if (!plain.includes('.') && wordCount > 25) {
    consistencyNotes.push('Paragraf panjang belum memiliki pemisahan titik kalimat yang jelas.');
  }

  return {
    wordCount,
    readingMinutes,
    suggestedSlug,
    suggestedExcerpt,
    suggestedSeoTitle,
    suggestedSeoDescription,
    detectedDates,
    detectedQuotes,
    detectedHeadings,
    suggestedTags,
    consistencyNotes,
  };
}

const COMMENT_ABUSE_PATTERNS: RegExp[] = [
  /\b(judi\s*online|slot\s*gacor|judol|togel|sbobet|maxwin|casino|porn|bokep|bangsat|anjing|kontol|memek|ngentot|goblok|tolol|babi)\b/i,
  /(.)\1{9,}/,
];

export function screenCommentText(rawText: string): {
  ok: boolean;
  reason?: string;
  cleanText: string;
} {
  const cleanText = String(rawText || '').replace(/\r\n/g, '\n').trim();
  if (cleanText.length < 3) {
    return { ok: false, reason: 'Komentar minimal 3 karakter.', cleanText };
  }
  if (cleanText.length > 1500) {
    return { ok: false, reason: 'Komentar maksimal 1.500 karakter.', cleanText };
  }
  const urlMatches = cleanText.match(/(https?:\/\/|www\.)\S+/gi) || [];
  if (urlMatches.length > 0) {
    return {
      ok: false,
      reason: 'Tautan eksternal tidak diizinkan pada kolom komentar demi keamanan pembaca.',
      cleanText,
    };
  }
  for (const pat of COMMENT_ABUSE_PATTERNS) {
    if (pat.test(cleanText)) {
      return {
        ok: false,
        reason: 'Komentar terdeteksi mengandung kata terlarang atau pola spam.',
        cleanText,
      };
    }
  }
  return { ok: true, cleanText };
}

export interface DiffLine {
  type: 'same' | 'added' | 'removed';
  text: string;
}

export function computeSimpleTextDiff(beforeText: string, afterText: string): DiffLine[] {
  const aLines = String(beforeText || '').replace(/\r\n/g, '\n').split('\n');
  const bLines = String(afterText || '').replace(/\r\n/g, '\n').split('\n');
  const maxLines = 180;
  const a = aLines.slice(0, maxLines);
  const b = bLines.slice(0, maxLines);
  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      out.push({ type: 'same', text: a[i] });
      i += 1;
      j += 1;
    } else {
      const lookAheadB = b.slice(j + 1, j + 5).indexOf(a[i] ?? '');
      const lookAheadA = a.slice(i + 1, i + 5).indexOf(b[j] ?? '');
      if (j < b.length && lookAheadB !== -1) {
        for (let k = 0; k <= lookAheadB; k += 1) {
          out.push({ type: 'added', text: b[j + k] });
        }
        j += lookAheadB + 1;
      } else if (i < a.length && lookAheadA !== -1) {
        for (let k = 0; k <= lookAheadA; k += 1) {
          out.push({ type: 'removed', text: a[i + k] });
        }
        i += lookAheadA + 1;
      } else {
        if (i < a.length) {
          out.push({ type: 'removed', text: a[i] });
          i += 1;
        }
        if (j < b.length) {
          out.push({ type: 'added', text: b[j] });
          j += 1;
        }
      }
    }
  }
  return out;
}

export function formatEditorialWib(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  try {
    const formatted = new Intl.DateTimeFormat('id-ID', {
      timeZone: 'Asia/Jakarta',
      day: '2-digit',
      month: 'long',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(d);
    return `${formatted} WIB`;
  } catch {
    return String(iso);
  }
}

export type FormFieldType =
  | 'text'
  | 'textarea'
  | 'radio'
  | 'checkbox'
  | 'select'
  | 'email'
  | 'tel'
  | 'number'
  | 'date'
  | 'time'
  | 'linear_scale'
  | 'rating'
  | 'url'
  | 'file'
  | 'section'
  | 'description'
  | 'consent'
  | 'signature';

export interface FormFieldBranchCondition {
  fieldKey: string;
  operator: 'equals' | 'not_equals' | 'contains' | 'not_empty';
  value?: string;
}

export interface ExtendedFormField {
  key: string;
  label: string;
  type: FormFieldType;
  required?: boolean;
  description?: string;
  placeholder?: string;
  options?: string[];
  shuffleOptions?: boolean;
  scaleMin?: number;
  scaleMax?: number;
  scaleMinLabel?: string;
  scaleMaxLabel?: string;
  minLength?: number;
  maxLength?: number;
  minNumber?: number;
  maxNumber?: number;
  allowedFileExts?: string[];
  maxFileSizeMb?: number;
  showIf?: FormFieldBranchCondition | null;
}

export const FORM_FIELD_CATALOG: Array<{
  type: FormFieldType;
  label: string;
  group: 'Teks & Identitas' | 'Pilihan & Skala' | 'Tanggal, Tautan & Berkas' | 'Struktur & Persetujuan';
}> = [
  { type: 'text', label: 'Jawaban Singkat', group: 'Teks & Identitas' },
  { type: 'textarea', label: 'Paragraf / Teks Panjang', group: 'Teks & Identitas' },
  { type: 'email', label: 'Email', group: 'Teks & Identitas' },
  { type: 'tel', label: 'Nomor Telepon', group: 'Teks & Identitas' },
  { type: 'number', label: 'Angka / Numerik', group: 'Teks & Identitas' },
  { type: 'radio', label: 'Pilihan Ganda (Satu Jawaban)', group: 'Pilihan & Skala' },
  { type: 'checkbox', label: 'Kotak Centang (Banyak Jawaban)', group: 'Pilihan & Skala' },
  { type: 'select', label: 'Dropdown', group: 'Pilihan & Skala' },
  { type: 'linear_scale', label: 'Skala Linier', group: 'Pilihan & Skala' },
  { type: 'rating', label: 'Rating Bintang', group: 'Pilihan & Skala' },
  { type: 'date', label: 'Tanggal', group: 'Tanggal, Tautan & Berkas' },
  { type: 'time', label: 'Waktu', group: 'Tanggal, Tautan & Berkas' },
  { type: 'url', label: 'Tautan URL', group: 'Tanggal, Tautan & Berkas' },
  { type: 'file', label: 'Upload Berkas', group: 'Tanggal, Tautan & Berkas' },
  { type: 'section', label: 'Bagian / Halaman Baru', group: 'Struktur & Persetujuan' },
  { type: 'description', label: 'Judul & Penjelasan Teks', group: 'Struktur & Persetujuan' },
  { type: 'consent', label: 'Checkbox Persetujuan', group: 'Struktur & Persetujuan' },
  { type: 'signature', label: 'Pernyataan / Tanda Tangan', group: 'Struktur & Persetujuan' },
];

export const FORM_VISIBILITY_LABELS: Record<
  'publik' | 'privat_tautan' | 'privat_email' | 'terbatas',
  string
> = {
  publik: 'Publik',
  privat_tautan: 'Privat via Tautan Khusus',
  privat_email: 'Privat via Undangan Email',
  terbatas: 'Terbatas Role / Wilayah / Angkatan',
};

export function isFieldVisibleByBranching(
  field: ExtendedFormField,
  answers: Record<string, unknown>
): boolean {
  const cond = field.showIf;
  if (!cond || !cond.fieldKey) return true;
  const raw = answers[cond.fieldKey];
  const valStr = Array.isArray(raw)
    ? raw.map(String).join(', ')
    : raw === undefined || raw === null
    ? ''
    : String(raw);
  const expected = String(cond.value ?? '');
  if (cond.operator === 'not_empty') {
    return Array.isArray(raw) ? raw.length > 0 : valStr.trim().length > 0;
  }
  if (cond.operator === 'equals') {
    if (Array.isArray(raw)) return raw.map(String).includes(expected);
    return valStr.trim().toLowerCase() === expected.trim().toLowerCase();
  }
  if (cond.operator === 'not_equals') {
    if (Array.isArray(raw)) return !raw.map(String).includes(expected);
    return valStr.trim().toLowerCase() !== expected.trim().toLowerCase();
  }
  if (cond.operator === 'contains') {
    return valStr.toLowerCase().includes(expected.trim().toLowerCase());
  }
  return true;
}

export function validateDynamicFormAnswers(
  fields: ExtendedFormField[],
  answers: Record<string, unknown>
): { valid: boolean; error?: string } {
  for (const f of fields) {
    if (f.type === 'section' || f.type === 'description') continue;
    if (!isFieldVisibleByBranching(f, answers)) continue;

    const val = answers[f.key];
    const isEmpty =
      val === undefined ||
      val === null ||
      (typeof val === 'boolean' && !val) ||
      (Array.isArray(val) && val.length === 0) ||
      (typeof val === 'string' && !val.trim()) ||
      (typeof val === 'object' && !Array.isArray(val) && !String((val as { fileId?: string }).fileId || '').trim());

    if (f.required && isEmpty) {
      return { valid: false, error: `Isian "${f.label}" wajib dilengkapi.` };
    }
    if (isEmpty) continue;

    if (f.type === 'email' && typeof val === 'string' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val.trim())) {
      return { valid: false, error: `Format email pada "${f.label}" tidak valid.` };
    }
    if (f.type === 'url' && typeof val === 'string') {
      try {
        const parsed = new URL(val.trim());
        if (!['http:', 'https:'].includes(parsed.protocol)) {
          return { valid: false, error: `URL pada "${f.label}" harus diawali http:// atau https://.` };
        }
      } catch {
        return { valid: false, error: `Format tautan URL pada "${f.label}" tidak valid.` };
      }
    }
    if (f.type === 'number' || f.type === 'linear_scale' || f.type === 'rating') {
      const num = Number(val);
      if (!Number.isFinite(num)) {
        return { valid: false, error: `Nilai pada "${f.label}" harus berupa angka yang sah.` };
      }
      if (f.type === 'linear_scale') {
        const min = f.scaleMin ?? 1;
        const max = f.scaleMax ?? 5;
        if (num < min || num > max) {
          return { valid: false, error: `Skala pada "${f.label}" harus berada di antara ${min} hingga ${max}.` };
        }
      }
      if (f.type === 'rating' && (num < 1 || num > 5)) {
        return { valid: false, error: `Rating pada "${f.label}" harus 1 sampai 5.` };
      }
      if (f.minNumber !== undefined && num < f.minNumber) {
        return { valid: false, error: `Angka pada "${f.label}" minimal ${f.minNumber}.` };
      }
      if (f.maxNumber !== undefined && num > f.maxNumber) {
        return { valid: false, error: `Angka pada "${f.label}" maksimal ${f.maxNumber}.` };
      }
    }
    if ((f.type === 'text' || f.type === 'textarea') && typeof val === 'string') {
      if (f.minLength && val.trim().length < f.minLength) {
        return { valid: false, error: `"${f.label}" minimal ${f.minLength} karakter.` };
      }
      if (f.maxLength && val.trim().length > f.maxLength) {
        return { valid: false, error: `"${f.label}" maksimal ${f.maxLength} karakter.` };
      }
    }
  }
  return { valid: true };
}
