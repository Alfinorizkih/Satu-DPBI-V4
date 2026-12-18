import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Cloud, Loader2, RefreshCw, RotateCcw, Trash2 } from 'lucide-react';
import { apiDelete, apiGet, apiPut } from '../lib/api';
import { formatTanggalIndonesia } from '../lib/rbac';

export type DraftSaveStatus = 'idle' | 'saving' | 'saved' | 'error' | 'conflict';

export interface ServerDraftSnapshot<T> {
  payload: T;
  version: number;
  updatedAt: string;
}

export function useWorkDraft<T extends Record<string, unknown>>(
  entityType: string,
  entityId: string,
  payload: T,
  options?: {
    enabled?: boolean;
    dirty?: boolean;
    debounceMs?: number;
    onApplyServerDraft?: (draftPayload: T) => void;
  }
) {
  const enabled = options?.enabled !== false;
  const dirty = Boolean(options?.dirty);
  const debounceMs = options?.debounceMs ?? 1200;

  const [version, setVersion] = useState<number>(0);
  const [status, setStatus] = useState<DraftSaveStatus>('idle');
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(null);
  const [serverDraft, setServerDraft] = useState<ServerDraftSnapshot<T> | null>(null);
  const [conflictInfo, setConflictInfo] = useState<{ serverVersion: number; updatedAt: string; message: string } | null>(null);

  const payloadRef = useRef(payload);
  payloadRef.current = payload;
  const versionRef = useRef(version);
  versionRef.current = version;

  // Initial check for existing server draft (never silently clobbers local form)
  useEffect(() => {
    if (!enabled || !entityType || !entityId) return;
    let cancelled = false;
    apiGet<{ draft: { payload: T; version: number; updatedAt: string } | null }>(
      `/api/work-drafts/${encodeURIComponent(entityType)}/${encodeURIComponent(entityId)}`,
      true
    )
      .then((res) => {
        if (cancelled) return;
        if (res.draft && res.draft.payload) {
          setVersion(Number(res.draft.version || 1));
          setServerDraft({
            payload: res.draft.payload,
            version: Number(res.draft.version || 1),
            updatedAt: res.draft.updatedAt,
          });
        } else {
          setServerDraft(null);
        }
      })
      .catch(() => {
        // Silent when unauthenticated or draft empty
      });
    return () => {
      cancelled = true;
    };
  }, [enabled, entityType, entityId]);

  const saveNow = useCallback(
    async (forceOverwrite = false) => {
      if (!enabled || !entityType || !entityId) return;
      setStatus('saving');
      try {
        const res = await apiPut<{
          ok?: boolean;
          version?: number;
          updatedAt?: string;
          conflict?: boolean;
          serverVersion?: number;
          error?: string;
        }>(`/api/work-drafts/${encodeURIComponent(entityType)}/${encodeURIComponent(entityId)}`, {
          payload: payloadRef.current,
          ...(forceOverwrite || versionRef.current <= 0 ? {} : { expectedVersion: versionRef.current }),
        });
        if (res.version) {
          setVersion(res.version);
          versionRef.current = res.version;
        }
        setLastSavedAt(res.updatedAt || new Date().toISOString());
        setConflictInfo(null);
        setStatus('saved');
      } catch (err: any) {
        if (err?.status === 409) {
          setStatus('conflict');
          setConflictInfo({
            serverVersion: Number(err?.serverVersion || versionRef.current + 1),
            updatedAt: String(err?.updatedAt || new Date().toISOString()),
            message: err?.message || 'Konflik versi draf server. Isian lokal Anda tetap dipertahankan.',
          });
        } else {
          setStatus('error');
        }
      }
    },
    [enabled, entityType, entityId]
  );

  // Debounced autosave when dirty & no unresolved conflict
  useEffect(() => {
    if (!enabled || !dirty || status === 'conflict') return;
    const t = window.setTimeout(() => {
      void saveNow(false);
    }, debounceMs);
    return () => window.clearTimeout(t);
  }, [enabled, dirty, payload, debounceMs, saveNow, status]);

  // Warn before tab unload while dirty or saving
  useEffect(() => {
    if (!enabled || (!dirty && status !== 'saving')) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [enabled, dirty, status]);

  const recoverServerDraft = useCallback(() => {
    if (!serverDraft) return;
    setVersion(serverDraft.version);
    versionRef.current = serverDraft.version;
    options?.onApplyServerDraft?.(serverDraft.payload);
    setServerDraft(null);
    setConflictInfo(null);
    setStatus('saved');
    setLastSavedAt(serverDraft.updatedAt);
  }, [serverDraft, options]);

  const reloadLatestAfterConflict = useCallback(async () => {
    const res = await apiGet<{ draft: { payload: T; version: number; updatedAt: string } | null }>(
      `/api/work-drafts/${encodeURIComponent(entityType)}/${encodeURIComponent(entityId)}`,
      true
    );
    if (res.draft) {
      setVersion(res.draft.version);
      versionRef.current = res.draft.version;
      options?.onApplyServerDraft?.(res.draft.payload);
      setLastSavedAt(res.draft.updatedAt);
      setConflictInfo(null);
      setServerDraft(null);
      setStatus('saved');
    }
  }, [entityType, entityId, options]);

  const clearServerDraft = useCallback(async () => {
    setServerDraft(null);
    setConflictInfo(null);
    setVersion(0);
    versionRef.current = 0;
    setStatus('idle');
    await apiDelete(`/api/work-drafts/${encodeURIComponent(entityType)}/${encodeURIComponent(entityId)}`).catch(() => {});
  }, [entityType, entityId]);

  return {
    status,
    lastSavedAt,
    version,
    serverDraft,
    conflictInfo,
    recoverServerDraft,
    dismissServerDraft: () => setServerDraft(null),
    reloadLatestAfterConflict,
    forceSaveDraft: () => saveNow(true),
    clearServerDraft,
  };
}

export function AutosaveBadge({
  status,
  lastSavedAt,
}: {
  status: DraftSaveStatus;
  lastSavedAt: string | null;
}) {
  if (status === 'idle' && !lastSavedAt) return null;
  if (status === 'saving') {
    return (
      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-sky-50 dark:bg-sky-950/50 border border-sky-200 dark:border-sky-800 text-[11px] font-medium text-[#0284C7]">
        <Loader2 className="w-3 h-3 animate-spin" /> Menyimpan draf...
      </span>
    );
  }
  if (status === 'conflict') {
    return (
      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-[11px] font-semibold text-rose-700 dark:text-rose-300">
        <AlertTriangle className="w-3 h-3" /> Konflik Versi Draf (409)
      </span>
    );
  }
  if (status === 'error') {
    return (
      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 text-[11px] font-medium text-amber-800 dark:text-amber-300">
        <Cloud className="w-3 h-3" /> Tersimpan lokal (sinkron tertunda)
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
      <CheckCircle2 className="w-3 h-3" />
      {lastSavedAt
        ? `Tersimpan otomatis ${new Date(lastSavedAt).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit' })} WIB`
        : 'Draf tersinkron'}
    </span>
  );
}

export function DraftRecoveryAndConflictBanner<T>({
  serverDraft,
  conflictInfo,
  onRecover,
  onDismiss,
  onReloadLatest,
  onForceOverwrite,
}: {
  serverDraft: ServerDraftSnapshot<T> | null;
  conflictInfo: { serverVersion: number; updatedAt: string; message: string } | null;
  onRecover: () => void;
  onDismiss: () => void;
  onReloadLatest: () => void;
  onForceOverwrite: () => void;
}) {
  return (
    <>
      {serverDraft && (
        <div className="rounded-xl border border-sky-200 dark:border-sky-800 bg-sky-50/80 dark:bg-sky-950/40 p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div>
            <p className="font-bold text-slate-900 dark:text-white">Draf Tersimpan Ditemukan di Server (v{serverDraft.version})</p>
            <p className="text-[11px] text-slate-600 dark:text-slate-300">
              Diperbarui pada {formatTanggalIndonesia(serverDraft.updatedAt, true)}. Pulihkan agar pekerjaan terakhir tidak hilang.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onRecover}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#0284C7] hover:bg-[#0369A1] text-white font-semibold"
            >
              <RotateCcw className="w-3.5 h-3.5" /> Pulihkan Draf Server
            </button>
            <button
              type="button"
              onClick={onDismiss}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 font-semibold"
            >
              <Trash2 className="w-3.5 h-3.5" /> Abaikan
            </button>
          </div>
        </div>
      )}

      {conflictInfo && (
        <div
          role="alert"
          className="rounded-xl border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 p-3 flex flex-wrap items-center justify-between gap-2 text-xs text-rose-900 dark:text-rose-200"
        >
          <div>
            <p className="font-bold">Konflik Penyimpanan Draf (Versi Server v{conflictInfo.serverVersion})</p>
            <p className="text-[11px]">
              Draf ini telah diperbarui di tab/perangkat lain pada {formatTanggalIndonesia(conflictInfo.updatedAt, true)}. Perubahan Anda tetap aman di layar ini.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onReloadLatest}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-rose-300 dark:border-rose-700 bg-white dark:bg-slate-900 font-semibold"
            >
              <RefreshCw className="w-3.5 h-3.5" /> Muat Versi Server
            </button>
            <button
              type="button"
              onClick={onForceOverwrite}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-semibold"
            >
              Timpa dengan Isian Ini
            </button>
          </div>
        </div>
      )}
    </>
  );
}
