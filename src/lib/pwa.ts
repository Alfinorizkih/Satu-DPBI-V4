import { useCallback, useEffect, useState } from 'react';
import { apiPost } from './api';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

let deferredPromptEvent: BeforeInstallPromptEvent | null = null;
let swInitialized = false;
const listeners = new Set<() => void>();

function notifyListeners() {
  listeners.forEach((fn) => fn());
}

export function initPwaRuntime(): void {
  if (swInitialized || typeof window === 'undefined') return;
  swInitialized = true;

  window.addEventListener('beforeinstallprompt', (e: Event) => {
    e.preventDefault();
    deferredPromptEvent = e as BeforeInstallPromptEvent;
    notifyListeners();
  });

  window.addEventListener('appinstalled', () => {
    deferredPromptEvent = null;
    notifyListeners();
  });

  if ('serviceWorker' in navigator && window.location.protocol !== 'file:') {
    navigator.serviceWorker
      .register('/sw.js', { scope: '/' })
      .catch(() => {
        // Ignore registration error in restricted preview frames
      });
  }
}

export function clearPwaUserCache(): void {
  if (typeof navigator !== 'undefined' && navigator.serviceWorker?.controller) {
    navigator.serviceWorker.controller.postMessage({ type: 'CLEAR_USER_CACHE' });
  }
}

export function isIosSafariWithoutStandalone(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  const isIos = /iPad|iPhone|iPod/.test(ua) && !('MSStream' in window);
  const isStandalone =
    window.matchMedia?.('(display-mode: standalone)').matches ||
    Boolean((navigator as { standalone?: boolean }).standalone);
  return isIos && !isStandalone;
}

export function isAppInstalledStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  return Boolean(
    window.matchMedia?.('(display-mode: standalone)').matches ||
      (navigator as { standalone?: boolean }).standalone
  );
}

export function usePwaInstall() {
  const [, setTick] = useState(0);
  const [online, setOnline] = useState(() => (typeof navigator !== 'undefined' ? navigator.onLine : true));

  useEffect(() => {
    initPwaRuntime();
    const cb = () => setTick((t) => t + 1);
    listeners.add(cb);
    const onOnline = () => setOnline(true);
    const onOffline = () => setOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      listeners.delete(cb);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  const promptInstall = useCallback(async (): Promise<boolean> => {
    if (!deferredPromptEvent) return false;
    await deferredPromptEvent.prompt();
    const choice = await deferredPromptEvent.userChoice;
    if (choice.outcome === 'accepted') {
      deferredPromptEvent = null;
      notifyListeners();
      return true;
    }
    return false;
  }, []);

  return {
    canInstall: Boolean(deferredPromptEvent) && !isAppInstalledStandalone(),
    isInstalled: isAppInstalledStandalone(),
    isIosHintEligible: isIosSafariWithoutStandalone(),
    online,
    promptInstall,
  };
}

// ==================== OFFLINE LKL QUEUE (FALLBACK TANPA ASUMSI BACKGROUND SYNC) ====================
export interface QueuedLklSyncItem {
  offlineClientId: string;
  userId: string;
  id?: string;
  title: string;
  provinceCode: string;
  eventDate: string;
  locationText: string;
  participantCount: number;
  summary: string;
  impactNotes: string;
  checklist: { label: string; done: boolean }[];
  submitToReview: boolean;
  expectedSyncVersion?: number;
  queuedAt: string;
  syncState: 'menunggu_sinkronisasi' | 'gagal_sinkronisasi' | 'konflik';
  lastError?: string | null;
  serverSnapshot?: { id: string; title: string; status: string; syncVersion: number } | null;
}

const LKL_QUEUE_PREFIX = 'satu_dpbi_lkl_queue:';

function getQueueKey(userId: string | undefined | null): string | null {
  if (!userId) return null;
  return `${LKL_QUEUE_PREFIX}${userId}`;
}

export function loadLklSyncQueue(userId: string | undefined | null): QueuedLklSyncItem[] {
  const key = getQueueKey(userId);
  if (!key || typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveLklSyncQueue(userId: string | undefined | null, items: QueuedLklSyncItem[]): void {
  const key = getQueueKey(userId);
  if (!key || typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(key, JSON.stringify(items.slice(0, 30)));
  } catch {
    // ignore storage quota errors
  }
}

export function enqueueLklOfflineDraft(
  userId: string,
  item: Omit<QueuedLklSyncItem, 'userId' | 'queuedAt' | 'syncState'>
): QueuedLklSyncItem[] {
  const current = loadLklSyncQueue(userId).filter((x) => x.offlineClientId !== item.offlineClientId);
  const next: QueuedLklSyncItem[] = [
    {
      ...item,
      userId,
      queuedAt: new Date().toISOString(),
      syncState: 'menunggu_sinkronisasi',
      lastError: null,
    },
    ...current,
  ];
  saveLklSyncQueue(userId, next);
  return next;
}

export function removeLklQueueItem(userId: string, offlineClientId: string): QueuedLklSyncItem[] {
  const next = loadLklSyncQueue(userId).filter((x) => x.offlineClientId !== offlineClientId);
  saveLklSyncQueue(userId, next);
  return next;
}

export function clearUserLklQueue(userId: string | undefined | null): void {
  const key = getQueueKey(userId);
  if (!key || typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(key);
  } catch {
    // ignore
  }
}

export interface LklSyncBatchResult {
  syncedCount: number;
  conflictCount: number;
  failedCount: number;
  remainingQueue: QueuedLklSyncItem[];
}

export async function flushLklSyncQueue(
  userId: string,
  options?: { forceOverwriteId?: string }
): Promise<LklSyncBatchResult> {
  const queue = loadLklSyncQueue(userId);
  if (queue.length === 0) {
    return { syncedCount: 0, conflictCount: 0, failedCount: 0, remainingQueue: [] };
  }
  let syncedCount = 0;
  let conflictCount = 0;
  let failedCount = 0;
  const remaining: QueuedLklSyncItem[] = [];

  for (const item of queue) {
    if (item.syncState === 'konflik' && options?.forceOverwriteId !== item.offlineClientId) {
      remaining.push(item);
      conflictCount += 1;
      continue;
    }
    try {
      const payload = {
        items: [
          {
            offlineClientId: item.offlineClientId,
            id: item.id,
            activityName: item.title,
            title: item.title,
            provinceCode: item.provinceCode,
            eventDate: item.eventDate,
            venueName: item.locationText,
            participantCount: item.participantCount,
            summary: item.summary,
            outcomes: item.impactNotes,
            checklist: item.checklist,
            submitNow: item.submitToReview,
            syncVersion:
              options?.forceOverwriteId === item.offlineClientId ? undefined : item.expectedSyncVersion,
          },
        ],
      };
      const res = await apiPost<{
        ok: boolean;
        results?: { status: 'synced' | 'conflict' | 'error'; error?: string }[];
      }>('/api/v47/lkl/sync', payload);
      const first = res.results?.[0];
      if (first?.status === 'conflict') {
        conflictCount += 1;
        remaining.push({
          ...item,
          syncState: 'konflik',
          lastError: first.error || 'Konflik versi sinkronisasi (409).',
        });
      } else if (first?.status === 'error') {
        failedCount += 1;
        remaining.push({
          ...item,
          syncState: 'gagal_sinkronisasi',
          lastError: first.error || 'Gagal menyinkronkan draf LKL.',
        });
      } else {
        syncedCount += 1;
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal mengirim sinkronisasi ke server.';
      const isConflict = msg.toLowerCase().includes('konflik') || msg.includes('409');
      if (isConflict) {
        conflictCount += 1;
        remaining.push({
          ...item,
          syncState: 'konflik',
          lastError: msg,
        });
      } else {
        failedCount += 1;
        remaining.push({
          ...item,
          syncState: 'gagal_sinkronisasi',
          lastError: msg,
        });
      }
    }
  }

  saveLklSyncQueue(userId, remaining);
  return { syncedCount, conflictCount, failedCount, remainingQueue: remaining };
}
