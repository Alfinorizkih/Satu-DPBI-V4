const DRAFT_PREFIX = 'satu_dpbi_draft:';

export type OfflineSyncState =
  | 'tersimpan_lokal'
  | 'menunggu_sinkronisasi'
  | 'gagal_sinkronisasi'
  | 'tersinkronisasi_server'
  | 'konflik';

export const OFFLINE_SYNC_STATE_LABELS: Record<OfflineSyncState, string> = {
  tersimpan_lokal: 'Tersimpan lokal (belum dikirim)',
  menunggu_sinkronisasi: 'Menunggu sinkronisasi ke server',
  gagal_sinkronisasi: 'Gagal sinkronisasi ke server',
  tersinkronisasi_server: 'Tersinkronisasi di server',
  konflik: 'Konflik versi lokal vs server',
};

export interface StoredDraft<T> {
  data: T;
  savedAt: string;
  syncState?: OfflineSyncState;
  lastSyncError?: string | null;
}

function buildKey(userId: string | undefined | null, routeKey: string): string | null {
  if (!userId) return null;
  return `${DRAFT_PREFIX}${userId}:${routeKey}`;
}

export function getOfflineSyncLabel(state?: OfflineSyncState | null): string {
  if (!state) return OFFLINE_SYNC_STATE_LABELS.tersimpan_lokal;
  return OFFLINE_SYNC_STATE_LABELS[state] || OFFLINE_SYNC_STATE_LABELS.tersimpan_lokal;
}

export function saveOfflineDraft<T>(
  userId: string | undefined | null,
  routeKey: string,
  data: T,
  options?: { syncState?: OfflineSyncState; lastSyncError?: string | null }
): string | null {
  const key = buildKey(userId, routeKey);
  if (!key || typeof window === 'undefined') return null;
  const savedAt = new Date().toISOString();
  try {
    const payload: StoredDraft<T> = {
      data,
      savedAt,
      syncState: options?.syncState || 'tersimpan_lokal',
      lastSyncError: options?.lastSyncError ?? null,
    };
    window.localStorage.setItem(key, JSON.stringify(payload));
    return savedAt;
  } catch {
    return null;
  }
}

export function updateDraftSyncState(
  userId: string | undefined | null,
  routeKey: string,
  syncState: OfflineSyncState,
  lastSyncError?: string | null
): boolean {
  const existing = loadOfflineDraft<unknown>(userId, routeKey);
  const key = buildKey(userId, routeKey);
  if (!existing || !key || typeof window === 'undefined') return false;
  try {
    const updated: StoredDraft<unknown> = {
      ...existing,
      syncState,
      lastSyncError: lastSyncError ?? null,
    };
    window.localStorage.setItem(key, JSON.stringify(updated));
    return true;
  } catch {
    return false;
  }
}

export function loadOfflineDraft<T>(userId: string | undefined | null, routeKey: string): StoredDraft<T> | null {
  const key = buildKey(userId, routeKey);
  if (!key || typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredDraft<T>;
    if (!parsed || typeof parsed !== 'object' || !('data' in parsed)) return null;
    return {
      ...parsed,
      syncState: parsed.syncState || 'tersimpan_lokal',
      lastSyncError: parsed.lastSyncError ?? null,
    };
  } catch {
    return null;
  }
}

export function clearOfflineDraft(userId: string | undefined | null, routeKey: string): void {
  const key = buildKey(userId, routeKey);
  if (!key || typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(key);
  } catch {
    // ignore storage errors
  }
}

export function clearAllUserDrafts(userId: string | undefined | null): void {
  if (!userId || typeof window === 'undefined') return;
  const userPrefix = `${DRAFT_PREFIX}${userId}:`;
  try {
    const keysToDelete: string[] = [];
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const k = window.localStorage.key(i);
      if (k && k.startsWith(userPrefix)) {
        keysToDelete.push(k);
      }
    }
    keysToDelete.forEach((k) => window.localStorage.removeItem(k));
  } catch {
    // ignore
  }
}
