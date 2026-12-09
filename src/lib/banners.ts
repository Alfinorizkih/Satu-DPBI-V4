export type BannerLinkType = 'none' | 'internal' | 'program' | 'external';
export type BannerStatus = 'draft' | 'aktif' | 'terjadwal' | 'kedaluwarsa' | 'nonaktif';

export interface PublicBannerRecord {
  id: string;
  internalTitle: string;
  altText: string;
  desktopImageUrl: string;
  mobileImageUrl: string | null;
  linkType: BannerLinkType;
  linkTarget: string | null;
  status: BannerStatus;
  effectiveStatus?: BannerStatus;
  sortOrder: number;
  startsAt: string | null;
  endsAt: string | null;
  objectFit?: 'cover' | 'contain';
  objectPosition?: 'center' | 'top' | 'bottom';
  transitionStyle?: 'slide' | 'fade';
  intervalMs?: number;
  fallbackUrl?: string | null;
  createdBy: string | null;
  updatedBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export function sanitizeBannerImageUrl(raw: unknown): {
  valid: boolean;
  normalizedUrl: string | null;
  reason?: string;
} {
  if (typeof raw !== 'string') {
    return { valid: false, normalizedUrl: null, reason: 'URL gambar banner wajib berupa teks.' };
  }
  const val = raw.trim();
  if (!val) {
    return { valid: false, normalizedUrl: null, reason: 'URL gambar banner wajib diisi.' };
  }
  if (/[\r\n<>"'`]/.test(val)) {
    return { valid: false, normalizedUrl: null, reason: 'URL gambar mengandung karakter tidak valid.' };
  }
  if (val.startsWith('/assets/') || val.startsWith('/api/public/banners/assets/')) {
    if (val.includes('..') || val.startsWith('//')) {
      return { valid: false, normalizedUrl: null, reason: 'Path gambar lokal tidak valid.' };
    }
    return { valid: true, normalizedUrl: val };
  }
  try {
    const parsed = new URL(val);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return { valid: true, normalizedUrl: parsed.toString() };
    }
  } catch {
    // invalid URL
  }
  return {
    valid: false,
    normalizedUrl: null,
    reason: 'Gambar banner harus berupa berkas yang diunggah atau tautan HTTPS/HTTP yang sah.',
  };
}

export function sanitizeBannerLink(
  linkType: BannerLinkType,
  rawTarget: unknown
): { valid: boolean; normalizedTarget: string | null; reason?: string } {
  if (linkType === 'none') {
    return { valid: true, normalizedTarget: null };
  }
  const val = typeof rawTarget === 'string' ? rawTarget.trim() : '';
  if (!val) {
    return { valid: false, normalizedTarget: null, reason: 'Target tautan wajib diisi saat tipe tautan aktif.' };
  }
  if (/[\r\n<>"'`\s]/.test(val)) {
    return { valid: false, normalizedTarget: null, reason: 'Tautan tidak boleh mengandung spasi atau karakter berbahaya.' };
  }

  if (linkType === 'internal') {
    if (!val.startsWith('/') || val.startsWith('//')) {
      return {
        valid: false,
        normalizedTarget: null,
        reason: 'Rute internal harus diawali garis miring tunggal "/" (mis. /program atau /wilayah).',
      };
    }
    return { valid: true, normalizedTarget: val };
  }

  if (linkType === 'program') {
    const slug = val.startsWith('/program/') ? val.slice('/program/'.length) : val.replace(/^\/+/, '');
    if (!/^[a-z0-9-]+$/i.test(slug)) {
      return {
        valid: false,
        normalizedTarget: null,
        reason: 'Slug program unggulan hanya boleh berisi huruf, angka, dan tanda hubung.',
      };
    }
    return { valid: true, normalizedTarget: `/program/${slug.toLowerCase()}` };
  }

  if (linkType === 'external') {
    try {
      const parsed = new URL(val);
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
        return {
          valid: false,
          normalizedTarget: null,
          reason: 'Tautan eksternal hanya mengizinkan protokol https:// atau http://.',
        };
      }
      return { valid: true, normalizedTarget: parsed.toString() };
    } catch {
      return {
        valid: false,
        normalizedTarget: null,
        reason: 'Format URL eksternal tidak valid (gunakan https://...).',
      };
    }
  }

  return { valid: false, normalizedTarget: null, reason: 'Tipe tautan tidak dikenali.' };
}

export function computeEffectiveBannerStatus(
  banner: Pick<PublicBannerRecord, 'status' | 'startsAt' | 'endsAt'>,
  nowIso: string = new Date().toISOString()
): BannerStatus {
  if (banner.status === 'draft') return 'draft';
  if (banner.status === 'nonaktif') return 'nonaktif';
  if (banner.status === 'kedaluwarsa') return 'kedaluwarsa';

  const nowMs = Date.parse(nowIso);
  const startMs = banner.startsAt ? Date.parse(banner.startsAt) : Number.NaN;
  const endMs = banner.endsAt ? Date.parse(banner.endsAt) : Number.NaN;

  if (Number.isFinite(startMs) && nowMs < startMs) {
    return 'terjadwal';
  }
  if (Number.isFinite(endMs) && nowMs > endMs) {
    return 'kedaluwarsa';
  }
  return 'aktif';
}

export function filterActivePublicBanners(
  banners: PublicBannerRecord[],
  nowIso: string = new Date().toISOString()
): PublicBannerRecord[] {
  return banners
    .filter((b) => computeEffectiveBannerStatus(b, nowIso) === 'aktif')
    .sort((a, b) => {
      if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
      return b.updatedAt.localeCompare(a.updatedAt);
    });
}

export function resolveBannerHref(
  linkType: BannerLinkType,
  linkTarget: string | null | undefined
): { href: string; external: boolean } | null {
  const checked = sanitizeBannerLink(linkType, linkTarget);
  if (!checked.valid || !checked.normalizedTarget) return null;
  return {
    href: checked.normalizedTarget,
    external: linkType === 'external',
  };
}
