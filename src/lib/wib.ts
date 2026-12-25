/**
 * Authoritative WIB (Asia/Jakarta, UTC+7) timestamp & friendly relative formatter.
 * Separates document/event date displays from audit/input/publish timestamps cleanly.
 */

export const WIB_TIMEZONE = 'Asia/Jakarta';

export function getWibDateKey(input: string | Date = new Date()): string {
  const d = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: WIB_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
}

export function getWibYear(input: string | Date = new Date()): number {
  const key = getWibDateKey(input);
  const parsed = Number(key.slice(0, 4));
  return Number.isFinite(parsed) && parsed >= 2000 ? parsed : new Date().getFullYear();
}

export function formatWibTimeOnly(iso: string | Date | null | undefined): string {
  if (!iso) return '—';
  const d = iso instanceof Date ? iso : new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  const hm = new Intl.DateTimeFormat('id-ID', {
    timeZone: WIB_TIMEZONE,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
    .format(d)
    .replace(':', '.');
  return `${hm} WIB`;
}

export function formatWibDateOnly(iso: string | Date | null | undefined, shortMonth = true): string {
  if (!iso) return '—';
  const raw = typeof iso === 'string' ? iso.trim() : '';
  if (raw && /^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    const [y, m, day] = raw.split('-').map(Number);
    const utcDate = new Date(Date.UTC(y, m - 1, day, 5, 0, 0));
    return new Intl.DateTimeFormat('id-ID', {
      timeZone: WIB_TIMEZONE,
      day: '2-digit',
      month: shortMonth ? 'short' : 'long',
      year: 'numeric',
    }).format(utcDate);
  }
  const d = iso instanceof Date ? iso : new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return new Intl.DateTimeFormat('id-ID', {
    timeZone: WIB_TIMEZONE,
    day: '2-digit',
    month: shortMonth ? 'short' : 'long',
    year: 'numeric',
  }).format(d);
}

export function formatWibDateTime(iso: string | Date | null | undefined, shortMonth = true): string {
  if (!iso) return '—';
  const d = iso instanceof Date ? iso : new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return `${formatWibDateOnly(d, shortMonth)} · ${formatWibTimeOnly(d)}`;
}

export function formatWibRelative(iso: string | Date | null | undefined, nowInput: Date = new Date()): string {
  if (!iso) return '—';
  const d = iso instanceof Date ? iso : new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);

  const todayKey = getWibDateKey(nowInput);
  const targetKey = getWibDateKey(d);
  if (!todayKey || !targetKey) return formatWibDateTime(d);

  const [ty, tm, td] = todayKey.split('-').map(Number);
  const [dy, dm, dd] = targetKey.split('-').map(Number);
  const todayUtc = Date.UTC(ty, tm - 1, td);
  const targetUtc = Date.UTC(dy, dm - 1, dd);
  const diffDays = Math.round((todayUtc - targetUtc) / 86_400_000);
  const timeStr = formatWibTimeOnly(d);

  if (diffDays === 0) return `Hari ini, ${timeStr}`;
  if (diffDays === 1) return `Kemarin, ${timeStr}`;
  if (diffDays > 1 && diffDays <= 7) return `${diffDays} hari lalu (${timeStr})`;
  return `${formatWibDateOnly(d, true)} (${timeStr})`;
}

export type WibGreetingPeriod = 'pagi' | 'siang' | 'sore' | 'malam';

export interface WibTimeGreeting {
  period: WibGreetingPeriod;
  salutation: string;
  sentence: string;
  fullText: string;
  hour: number;
}

export function getWibHour(input: string | Date = new Date()): number {
  const raw = input instanceof Date ? input : new Date(input);
  const d = Number.isNaN(raw.getTime()) ? new Date() : raw;
  const formatted = new Intl.DateTimeFormat('en-GB', {
    timeZone: WIB_TIMEZONE,
    hour: '2-digit',
    hourCycle: 'h23',
  }).format(d);
  const parsed = Number(formatted);
  return Number.isFinite(parsed) ? parsed % 24 : 0;
}

export function getWibTimeGreeting(input: string | Date = new Date()): WibTimeGreeting {
  const hour = getWibHour(input);
  if (hour >= 4 && hour <= 10) {
    return {
      period: 'pagi',
      salutation: 'Selamat pagi',
      sentence: 'Semoga harimu menyenangkan.',
      fullText: 'Selamat pagi! Semoga harimu menyenangkan.',
      hour,
    };
  }
  if (hour >= 11 && hour <= 14) {
    return {
      period: 'siang',
      salutation: 'Selamat siang',
      sentence: 'Tetap semangat menjalankan aktivitas.',
      fullText: 'Selamat siang! Tetap semangat menjalankan aktivitas.',
      hour,
    };
  }
  if (hour >= 15 && hour <= 17) {
    return {
      period: 'sore',
      salutation: 'Selamat sore',
      sentence: 'Bagaimana aktivitasmu hari ini?',
      fullText: 'Selamat sore! Bagaimana aktivitasmu hari ini?',
      hour,
    };
  }
  return {
    period: 'malam',
    salutation: 'Selamat malam',
    sentence: 'Terima kasih sudah menyempatkan waktu.',
    fullText: 'Selamat malam! Terima kasih sudah menyempatkan waktu.',
    hour,
  };
}

export function formatPersonalizedGreeting(
  fullName?: string | null,
  input: string | Date = new Date()
): {
  headline: string;
  greetingText: string;
  hasName: boolean;
  period: WibGreetingPeriod;
} {
  const greeting = getWibTimeGreeting(input);
  const cleanName = (fullName || '').trim().replace(/\s+/g, ' ');
  if (!cleanName) {
    return {
      headline: greeting.fullText,
      greetingText: '',
      hasName: false,
      period: greeting.period,
    };
  }
  return {
    headline: `Halo, ${cleanName}`,
    greetingText: greeting.fullText,
    hasName: true,
    period: greeting.period,
  };
}

export function getRoleCompanionMessage(
  role?: string | null,
  context?: { provinceName?: string | null; bidang?: string | null; organizationName?: string | null }
): string {
  const cleanProvince = context?.provinceName?.trim();
  const cleanBidang = context?.bidang?.trim();
  const cleanOrg = context?.organizationName?.trim();

  switch ((role || '').trim()) {
    case 'duta':
      return cleanProvince
        ? `Terus berkarya dan membawa dampak budaya positif di wilayah ${cleanProvince}.`
        : 'Terus berkarya dan membawa dampak positif bagi pelajar dan budaya Indonesia.';
    case 'koordinator_wilayah':
      return cleanProvince
        ? `Pendampingan Anda menjaga sinergi duta dan program di wilayah ${cleanProvince} tetap selaras.`
        : 'Pendampingan Anda menjaga sinergi duta dan program wilayah tetap selaras.';
    case 'pengurus_nasional':
      return cleanBidang && cleanBidang !== 'Umum'
        ? `Kolaborasi lintas wilayah bersama ${cleanBidang} membantu setiap inisiatif berjalan terarah.`
        : 'Kolaborasi Anda membantu setiap program dan koordinasi nasional berjalan terarah.';
    case 'mitra':
      return cleanOrg
        ? `Terima kasih atas kolaborasi strategis bersama ${cleanOrg} untuk ekosistem pelajar berbudaya.`
        : 'Terima kasih atas kolaborasi strategis Anda bersama DPBI untuk ekosistem pelajar berbudaya.';
    case 'sekretariat_nasional':
      return 'Ketelitian Anda memastikan layanan administrasi, persuratan, dan dokumentasi berjalan tertib dan lancar.';
    case 'super_admin':
      return 'Semoga kendali sistem, keamanan data, dan kelancaran operasional nasional hari ini berjalan optimal.';
    case 'wakil_super_admin':
      return 'Dukungan tata kelola Anda menjaga keputusan strategis dan pengawasan operasional tetap presisi.';
    case 'penanggung_jawab':
      return 'Arahan dan persetujuan Anda menjaga mutu program serta perlindungan peserta tetap terjaga.';
    case 'alumni':
      return 'Terima kasih atas jejak kontribusi Anda; arsip dan riwayat pengabdian resmi tetap tersedia untuk diakses.';
    default:
      return 'Ruang kerja terpadu siap membantu seluruh aktivitas, koordinasi, dan pelaporan Anda hari ini.';
  }
}

