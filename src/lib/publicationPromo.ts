export type PromoContentType =
  | 'berita'
  | 'artikel'
  | 'opini'
  | 'analisis'
  | 'edukasi'
  | 'ulasan'
  | 'pengumuman'
  | 'dokumentasi'
  | 'program';

export function normalizePromoContentType(raw: string): PromoContentType {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'pengumuman_publik' || s === 'pengumuman') return 'pengumuman';
  if (s === 'program_kegiatan' || s === 'program') return 'program';
  if (s === 'dokumentasi' || s === 'galeri') return 'dokumentasi';
  if (s === 'analisis') return 'analisis';
  if (s === 'edukasi') return 'edukasi';
  if (s === 'ulasan') return 'ulasan';
  if (s === 'opini') return 'opini';
  if (s === 'artikel') return 'artikel';
  return 'berita';
}

export interface PromoEligibilityInput {
  contentType: PromoContentType | string;
  status?: string | null;
  approvalStatus?: string | null;
  approvalStage?: string | null;
  softDeletedAt?: string | null;
}

export function isEligibleForAutoPromo(input: PromoEligibilityInput): {
  eligible: boolean;
  reason?: string;
} {
  if (input.softDeletedAt) {
    return { eligible: false, reason: 'Konten berada di Pusat Sampah dan tidak dapat dipromosikan.' };
  }
  const st = String(input.status || '').trim().toLowerCase();
  const stage = String(input.approvalStage || '').trim().toLowerCase();
  const appSt = String(input.approvalStatus || '').trim().toLowerCase();

  const publishedStatuses = new Set(['diterbitkan', 'dikoreksi', 'terbit', 'aktif', 'published']);
  if (!publishedStatuses.has(st)) {
    return {
      eligible: false,
      reason: `Konten berstatus "${st || 'draft'}". Hanya konten yang sudah diterbitkan dan disetujui resmi yang boleh dipromosikan.`,
    };
  }

  const unapprovedStages = new Set(['menunggu_korwil', 'menunggu_nasional', 'revisi', 'ditolak']);
  if (stage && unapprovedStages.has(stage)) {
    return {
      eligible: false,
      reason: `Konten masih berada pada tahap persetujuan "${stage}". Selesaikan persetujuan redaksi terlebih dahulu.`,
    };
  }

  if (appSt && !['disetujui', 'selesai', 'approved', ''].includes(appSt)) {
    return {
      eligible: false,
      reason: `Status persetujuan "${appSt}" belum disetujui penuh.`,
    };
  }

  return { eligible: true };
}

export interface PromoCopyInput {
  contentType: PromoContentType | string;
  title: string;
  subtitle?: string | null;
  excerpt?: string | null;
  bodyMarkdown?: string | null;
  category?: string | null;
  authorName?: string | null;
  slug?: string | null;
  id: string;
}

function stripMarkdown(raw: string): string {
  return String(raw || '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[#>*_`~-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function generatePromoCopy(input: PromoCopyInput): {
  promoTitle: string;
  promoSummary: string;
  shortDescription: string;
  publicPath: string;
  channelMessageBody: string;
} {
  const ct = normalizePromoContentType(String(input.contentType || 'berita'));
  const prefixLabel: Record<PromoContentType, string> = {
    berita: 'Warta DPBI',
    artikel: 'Artikel Kajian DPBI',
    opini: 'Kolom Opini DPBI',
    analisis: 'Analisis DPBI',
    edukasi: 'Edukasi Budaya DPBI',
    ulasan: 'Ulasan Program DPBI',
    pengumuman: 'Pengumuman Resmi',
    dokumentasi: 'Dokumentasi Budaya',
    program: 'Program Kerja DPBI',
  };

  const label = prefixLabel[ct] || 'Publikasi Resmi';
  const cleanTitle = String(input.title || '').trim();
  const cleanSub = String(input.subtitle || '').trim();
  const cleanExcerpt = stripMarkdown(String(input.excerpt || ''));
  const cleanBody = stripMarkdown(String(input.bodyMarkdown || ''));

  const summarySource = cleanExcerpt || cleanSub || cleanBody;
  const promoSummary =
    summarySource.length > 220 ? `${summarySource.slice(0, 217).trimEnd()}...` : summarySource || cleanTitle;

  const shortDescription =
    summarySource.length > 110 ? `${summarySource.slice(0, 107).trimEnd()}...` : summarySource || cleanTitle;

  let publicPath = `/berita/${encodeURIComponent(input.slug || input.id)}`;
  if (ct === 'artikel' || ct === 'analisis' || ct === 'edukasi' || ct === 'ulasan') {
    publicPath = `/artikel/${encodeURIComponent(input.slug || input.id)}`;
  } else if (ct === 'opini') publicPath = `/opini/${encodeURIComponent(input.slug || input.id)}`;
  else if (ct === 'pengumuman') publicPath = `/pengumuman/detail/${encodeURIComponent(input.id)}`;
  else if (ct === 'dokumentasi') publicPath = '/galeri';
  else if (ct === 'program') publicPath = `/program/${encodeURIComponent(input.slug || input.id)}`;

  const promoTitle = `[${label}] ${cleanTitle}`;
  const authorLine = input.authorName ? `\nOleh: ${input.authorName}` : '';
  const categoryLine = input.category ? ` (${input.category})` : '';

  const channelMessageBody = `${promoTitle}${categoryLine}\n${promoSummary}${authorLine}\n\nBaca selengkapnya: ${publicPath}`;

  return {
    promoTitle,
    promoSummary,
    shortDescription,
    publicPath,
    channelMessageBody,
  };
}

export function buildDistributionDedupeKey(
  contentType: string,
  contentId: string,
  targetChannels: string[],
  sendEmail: boolean,
  dateStamp = new Date().toISOString().slice(0, 10)
): string {
  const sortedChannels = [...targetChannels].sort().join(',');
  return `${contentType}:${contentId}:ch[${sortedChannels}]:mail[${sendEmail ? '1' : '0'}]:${dateStamp}`;
}
