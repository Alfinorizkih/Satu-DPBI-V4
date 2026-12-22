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
