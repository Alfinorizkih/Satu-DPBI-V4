import React, { useEffect, useState } from 'react';
import { AlertTriangle, ArrowLeft, ChevronRight, WifiOff } from 'lucide-react';
import { Button } from './Button';

export interface BreadcrumbSegment {
  label: string;
  onClick?: () => void;
}

export function PageShellHeader({
  breadcrumbs,
  title,
  description,
  backLabel = 'Kembali',
  onBack,
  actions,
  hasUnsavedChanges = false,
}: {
  breadcrumbs?: BreadcrumbSegment[];
  title: string;
  description?: string;
  backLabel?: string;
  onBack?: () => void;
  actions?: React.ReactNode;
  hasUnsavedChanges?: boolean;
}) {
  return (
    <div className="space-y-3 pb-4 border-b border-slate-200 dark:border-slate-800">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          {onBack && (
            <Button variant="outline" size="sm" onClick={onBack}>
              <ArrowLeft className="w-3.5 h-3.5" /> {backLabel}
            </Button>
          )}
          {breadcrumbs && breadcrumbs.length > 0 && (
            <nav aria-label="Breadcrumb Halaman" className="flex flex-wrap items-center gap-1 text-xs text-slate-500 dark:text-slate-400">
              {breadcrumbs.map((bc, idx) => (
                <React.Fragment key={`${bc.label}-${idx}`}>
                  {idx > 0 && <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />}
                  {bc.onClick ? (
                    <button
                      type="button"
                      onClick={bc.onClick}
                      className="hover:text-[#0284C7] font-medium transition-colors"
                    >
                      {bc.label}
                    </button>
                  ) : (
                    <span className="font-semibold text-slate-700 dark:text-slate-200">{bc.label}</span>
                  )}
                </React.Fragment>
              ))}
            </nav>
          )}
        </div>
        {hasUnsavedChanges && (
          <span
            role="status"
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 text-[11px] font-semibold text-amber-800 dark:text-amber-200"
          >
            <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
            Perubahan belum disimpan
          </span>
        )}
      </div>

      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <h1 className="font-display text-xl sm:text-2xl font-bold text-slate-900 dark:text-white tracking-tight">
            {title}
          </h1>
          {description && (
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed max-w-3xl">
              {description}
            </p>
          )}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2 shrink-0">{actions}</div>}
      </div>
    </div>
  );
}

export function FormActionFooter({
  hasUnsavedChanges,
  onCancel,
  cancelLabel = 'Batal',
  submitLabel = 'Simpan Perubahan',
  loading = false,
  disabled = false,
  onSubmit,
  extraActions,
}: {
  hasUnsavedChanges?: boolean;
  onCancel: () => void;
  cancelLabel?: string;
  submitLabel?: string;
  loading?: boolean;
  disabled?: boolean;
  onSubmit?: () => void;
  extraActions?: React.ReactNode;
}) {
  return (
    <div className="sticky bottom-16 lg:bottom-0 z-20 -mx-4 sm:mx-0 px-4 sm:px-5 py-3 bg-white/90 dark:bg-[#111318]/92 backdrop-blur-xl border-t sm:border border-slate-900/[0.08] dark:border-white/[0.10] sm:rounded-xl flex flex-wrap items-center justify-between gap-3 shadow-xs no-print">
      <div className="text-xs text-slate-500 dark:text-slate-400">
        {hasUnsavedChanges ? (
          <span className="font-semibold text-amber-700 dark:text-amber-300 inline-flex items-center gap-1.5">
            <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
            Ada perubahan belum disimpan
          </span>
        ) : (
          <span>Formulir siap dikirim</span>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {extraActions}
        <Button type="button" variant="outline" size="sm" onClick={onCancel} disabled={loading}>
          {cancelLabel}
        </Button>
        {onSubmit ? (
          <Button type="button" size="sm" onClick={onSubmit} loading={loading} disabled={disabled}>
            {submitLabel}
          </Button>
        ) : (
          <Button type="submit" size="sm" loading={loading} disabled={disabled}>
            {submitLabel}
          </Button>
        )}
      </div>
    </div>
  );
}

export function useUnsavedChangesGuard(dirty: boolean) {
  const [confirmLeaveOpen, setConfirmLeaveOpen] = useState(false);
  const [pendingAction, setPendingAction] = useState<(() => void) | null>(null);

  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [dirty]);

  const guardAction = (proceed: () => void) => {
    if (!dirty) {
      proceed();
      return;
    }
    setPendingAction(() => proceed);
    setConfirmLeaveOpen(true);
  };

  const confirmLeave = () => {
    setConfirmLeaveOpen(false);
    const fn = pendingAction;
    setPendingAction(null);
    fn?.();
  };

  const cancelLeave = () => {
    setConfirmLeaveOpen(false);
    setPendingAction(null);
  };

  return {
    confirmLeaveOpen,
    guardAction,
    confirmLeave,
    cancelLeave,
  };
}

export function InlineLeaveGuardBanner({
  open,
  onContinueEditing,
  onDiscard,
}: {
  open: boolean;
  onContinueEditing: () => void;
  onDiscard: () => void;
}) {
  if (!open) return null;
  return (
    <div
      role="alert"
      className="rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
    >
      <div className="space-y-0.5 text-xs">
        <p className="font-bold text-amber-900 dark:text-amber-200">
          Perubahan Formulir Belum Disimpan
        </p>
        <p className="text-amber-800 dark:text-amber-300">
          Jika Anda meninggalkan halaman ini sekarang, isian yang belum disimpan akan hilang.
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2 shrink-0">
        <Button size="sm" variant="outline" onClick={onContinueEditing}>
          Lanjutkan Mengedit
        </Button>
        <Button size="sm" variant="danger" onClick={onDiscard}>
          Tinggalkan Halaman
        </Button>
      </div>
    </div>
  );
}

export function OfflineSyncStatusStrip({
  offline,
  queueCount,
  syncing,
  onSyncNow,
}: {
  offline: boolean;
  queueCount: number;
  syncing?: boolean;
  onSyncNow?: () => void;
}) {
  if (!offline && queueCount === 0) return null;
  return (
    <div
      role="status"
      className={`rounded-xl border px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs ${
        offline
          ? 'border-amber-300 dark:border-amber-800 bg-amber-50/90 dark:bg-amber-950/40 text-amber-900 dark:text-amber-200'
          : 'border-sky-200 dark:border-sky-800 bg-sky-50/90 dark:bg-sky-950/40 text-sky-900 dark:text-sky-100'
      }`}
    >
      <span className="inline-flex items-center gap-2 font-medium">
        <WifiOff className="w-4 h-4 shrink-0" aria-hidden="true" />
        {offline
          ? `Mode Offline aktif. ${queueCount > 0 ? `${queueCount} draf tersimpan aman secara lokal.` : 'Draf akan disimpan lokal hingga koneksi pulih.'}`
          : `${queueCount} draf LKL lokal siap disinkronkan ke server.`}
      </span>
      {!offline && queueCount > 0 && onSyncNow && (
        <Button size="sm" onClick={onSyncNow} loading={syncing}>
          Sinkronkan Sekarang
        </Button>
      )}
    </div>
  );
}
