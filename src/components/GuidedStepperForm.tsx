import React from 'react';
import { AlertCircle, ArrowLeft, ArrowRight, CheckCircle2, Info, RotateCcw, Save } from 'lucide-react';
import { Button, FormErrorSummary } from './ui';
import { getOfflineSyncLabel, type OfflineSyncState } from '../lib/offlineDraft';
import type { FormSectionStatus } from '../lib/editorial';

export interface GuidedStepDef {
  id: string;
  title: string;
  description: string;
}

export interface ChecklistItem {
  label: string;
  ok: boolean;
}

const SECTION_STATUS_LABELS: Record<FormSectionStatus, string> = {
  belum_dimulai: 'Belum dimulai',
  sedang_dikerjakan: 'Sedang diisi',
  belum_lengkap: 'Belum lengkap',
  lengkap: 'Lengkap',
  memiliki_kesalahan: 'Perlu diperbaiki',
};

export function GuidedFieldHint({
  hint,
  example,
}: {
  hint: string;
  example?: string;
}) {
  return (
    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
      {hint}
      {example ? (
        <>
          {' '}
          <span className="text-slate-600 dark:text-slate-300 font-medium">Contoh: {example}</span>
        </>
      ) : null}
    </p>
  );
}

export function GuidedStepperForm({
  steps,
  currentStep,
  onStepChange,
  checklist,
  sectionStatuses,
  incompleteSummary,
  autosavedAt,
  hasDraftRecovery,
  draftSavedAtLabel,
  onRecoverDraft,
  onDiscardDraft,
  errors,
  submitting,
  submitLabel,
  onSaveDraft,
  onSubmit,
  saveDraftLabel = 'Simpan Draft',
  offlineSyncState = 'tersimpan_lokal',
  children,
}: {
  steps: GuidedStepDef[];
  currentStep: number;
  onStepChange: (nextStep: number) => void;
  checklist: ChecklistItem[];
  sectionStatuses?: FormSectionStatus[];
  incompleteSummary?: string;
  autosavedAt?: string | null;
  hasDraftRecovery?: boolean;
  draftSavedAtLabel?: string;
  onRecoverDraft?: () => void;
  onDiscardDraft?: () => void;
  errors: string[];
  submitting: boolean;
  submitLabel: string;
  onSaveDraft?: () => void;
  onSubmit: () => void;
  saveDraftLabel?: string;
  offlineSyncState?: OfflineSyncState;
  children: React.ReactNode;
}) {
  const completedCount = checklist.filter((c) => c.ok).length;
  const percent = checklist.length > 0 ? Math.round((completedCount / checklist.length) * 100) : 100;
  const isLastStep = currentStep >= steps.length - 1;

  return (
    <div className="space-y-4">
      {hasDraftRecovery && onRecoverDraft && (
        <div
          role="region"
          aria-label="Pemulihan draf lokal"
          className="rounded-xl bg-sky-50/90 dark:bg-sky-950/50 border border-sky-200 dark:border-sky-800 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs"
        >
          <div className="flex items-start gap-2.5 min-w-0">
            <RotateCcw className="w-4 h-4 text-[#0284C7] shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <p className="font-semibold text-slate-900 dark:text-white">
                Draf Lokal Tersedia ({getOfflineSyncLabel(offlineSyncState)})
              </p>
              <p className="text-slate-600 dark:text-slate-300">
                Terakhir tersimpan di penyimpanan perangkat pada {draftSavedAtLabel || 'sesi sebelumnya'} (belum dikirim ke server).
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {onDiscardDraft && (
              <button
                type="button"
                onClick={onDiscardDraft}
                className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-semibold hover:bg-white dark:hover:bg-slate-800"
              >
                Abaikan
              </button>
            )}
            <button
              type="button"
              onClick={onRecoverDraft}
              className="px-3.5 py-1.5 rounded-lg bg-[#0284C7] hover:bg-[#0369A1] text-white font-semibold"
            >
              Pulihkan Draf
            </button>
          </div>
        </div>
      )}

      {/* Completeness Bar based strictly on valid field completion */}
      <div className="glass-surface rounded-xl p-3.5 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2">
            <span className="font-semibold text-slate-800 dark:text-slate-100">
              Kelengkapan Pengisian: <span className="font-mono tabular-nums text-[#0284C7]">{percent}%</span>
            </span>
            <span className="text-slate-500 dark:text-slate-400 font-mono tabular-nums">
              ({completedCount}/{checklist.length} syarat terpenuhi)
            </span>
          </div>
          {autosavedAt && (
            <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
              {getOfflineSyncLabel(offlineSyncState)} · {autosavedAt}
            </span>
          )}
        </div>
        <div className="h-1.5 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
          <div
            className="h-full bg-[#0284C7] transition-all duration-200"
            style={{ width: `${percent}%` }}
          />
        </div>
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px]">
          {checklist.map((c) => (
            <span
              key={c.label}
              className={`inline-flex items-center gap-1 ${
                c.ok ? 'text-emerald-700 dark:text-emerald-400 font-medium' : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              {c.ok ? (
                <CheckCircle2 className="w-3 h-3 shrink-0" aria-hidden="true" />
              ) : (
                <Info className="w-3 h-3 shrink-0" aria-hidden="true" />
              )}
              <span>{c.label}</span>
            </span>
          ))}
        </div>
      </div>

      {/* Interactive Stepper Navigation — status derives ONLY from real data validation */}
      <nav aria-label="Tahapan pengisian formulir">
        <ol className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
          {steps.map((step, idx) => {
            const active = idx === currentStep;
            const status: FormSectionStatus = sectionStatuses?.[idx] ?? 'belum_dimulai';
            const isComplete = status === 'lengkap';
            const hasError = status === 'memiliki_kesalahan';
            const isIncomplete = status === 'belum_lengkap' || status === 'sedang_dikerjakan';
            return (
              <li key={step.id}>
                <button
                  type="button"
                  onClick={() => onStepChange(idx)}
                  aria-current={active ? 'step' : undefined}
                  className={`w-full text-left px-3 py-2.5 rounded-xl border transition-colors ${
                    hasError
                      ? 'border-rose-400 dark:border-rose-700 bg-rose-50/70 dark:bg-rose-950/30'
                      : active
                      ? 'border-[#0284C7] bg-sky-50/75 dark:bg-sky-950/40'
                      : isComplete
                      ? 'border-emerald-300 dark:border-emerald-800/70 bg-emerald-50/50 dark:bg-emerald-950/25'
                      : isIncomplete
                      ? 'border-amber-300/80 dark:border-amber-800/70 bg-amber-50/40 dark:bg-amber-950/20'
                      : 'border-slate-900/[0.10] dark:border-white/[0.12] hover:border-slate-400 dark:hover:border-white/25'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span
                      className={`font-semibold truncate ${
                        hasError
                          ? 'text-rose-700 dark:text-rose-300'
                          : active
                          ? 'text-[#0284C7]'
                          : isComplete
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-slate-800 dark:text-slate-200'
                      }`}
                    >
                      {idx + 1}. {step.title}
                    </span>
                    {isComplete ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" aria-label="Lengkap" />
                    ) : hasError ? (
                      <AlertCircle className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400 shrink-0" aria-label="Memiliki kesalahan" />
                    ) : null}
                  </div>
                  <div className="flex items-center justify-between gap-1 mt-0.5">
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-1">{step.description}</p>
                  </div>
                  <p
                    className={`text-[10px] font-semibold mt-1 ${
                      hasError
                        ? 'text-rose-600 dark:text-rose-400'
                        : isComplete
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : isIncomplete
                        ? 'text-amber-700 dark:text-amber-300'
                        : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {SECTION_STATUS_LABELS[status]}
                  </p>
                </button>
              </li>
            );
          })}
        </ol>
      </nav>

      {incompleteSummary && errors.length > 0 && (
        <div
          role="status"
          className="rounded-xl border border-rose-300 dark:border-rose-800/80 bg-rose-50/80 dark:bg-rose-950/35 px-4 py-2.5 text-xs font-semibold text-rose-800 dark:text-rose-200"
        >
          {incompleteSummary}
        </div>
      )}

      <FormErrorSummary errors={errors} />

      {/* Current Step Form Body */}
      <div className="pt-1">{children}</div>

      {/* Footer Actions */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={currentStep === 0 || submitting}
            onClick={() => onStepChange(Math.max(0, currentStep - 1))}
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Langkah Sebelumnya</span>
          </Button>
          {onSaveDraft && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={submitting}
              onClick={onSaveDraft}
            >
              <Save className="w-3.5 h-3.5" />
              <span>{saveDraftLabel}</span>
            </Button>
          )}
        </div>

        <div>
          {!isLastStep ? (
            <Button
              type="button"
              size="sm"
              disabled={submitting}
              onClick={() => onStepChange(Math.min(steps.length - 1, currentStep + 1))}
            >
              <span>Lanjut ke {steps[currentStep + 1]?.title}</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </Button>
          ) : (
            <Button
              type="button"
              size="sm"
              loading={submitting}
              loadingText="Memproses..."
              onClick={onSubmit}
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>{submitLabel}</span>
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
