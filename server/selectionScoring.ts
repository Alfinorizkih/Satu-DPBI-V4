export const SELECTION_STAGES = ['administrasi', 'cbt', 'video_profil'] as const;
export type SelectionStageKey = (typeof SELECTION_STAGES)[number];

export interface SelectionRubricWeights {
  administrasi: number;
  cbt: number;
  video_profil: number;
}

export const DEFAULT_SELECTION_RUBRIC: SelectionRubricWeights = {
  administrasi: 25,
  cbt: 45,
  video_profil: 30,
};

export interface StageScoreEntry {
  stageKey: SelectionStageKey;
  score: number | null;
  stageStatus: 'belum_dinilai' | 'lulus' | 'tidak_lulus' | 'cadangan' | 'revisi';
}

export interface ScheduleWindowInput {
  stageKey: string;
  stageLabel: string;
  startsAt: string;
  endsAt: string;
  announcementAt?: string | null;
  status?: string;
}

export interface ScheduleConflict {
  code: 'INVALID_RANGE' | 'OVERLAP' | 'OUT_OF_ORDER';
  stageKeys: string[];
  message: string;
}

export function normalizeRubricWeights(raw: unknown): SelectionRubricWeights {
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const adm = Number(obj.administrasi ?? DEFAULT_SELECTION_RUBRIC.administrasi);
  const cbt = Number(obj.cbt ?? DEFAULT_SELECTION_RUBRIC.cbt);
  const vid = Number(obj.video_profil ?? DEFAULT_SELECTION_RUBRIC.video_profil);
  return {
    administrasi: Number.isFinite(adm) ? adm : DEFAULT_SELECTION_RUBRIC.administrasi,
    cbt: Number.isFinite(cbt) ? cbt : DEFAULT_SELECTION_RUBRIC.cbt,
    video_profil: Number.isFinite(vid) ? vid : DEFAULT_SELECTION_RUBRIC.video_profil,
  };
}

export function validateSelectionRubric(weights: SelectionRubricWeights): { valid: boolean; reason?: string; totalWeight: number } {
  const vals = [weights.administrasi, weights.cbt, weights.video_profil];
  if (vals.some((v) => !Number.isFinite(v) || v <= 0 || v >= 100)) {
    return {
      valid: false,
      reason: 'Setiap bobot tahap (administrasi, cbt, video_profil) harus lebih dari 0 dan kurang dari 100.',
      totalWeight: vals.reduce((a, b) => a + (Number.isFinite(b) ? b : 0), 0),
    };
  }
  const sum = Math.round((weights.administrasi + weights.cbt + weights.video_profil) * 100) / 100;
  if (Math.abs(sum - 100) > 0.01) {
    return {
      valid: false,
      reason: `Total bobot ketiga tahap harus tepat 100% (saat ini ${sum}%).`,
      totalWeight: sum,
    };
  }
  return { valid: true, totalWeight: sum };
}

export function clampStageScore(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === '') return null;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0 || n > 100) return null;
  return Math.round(n * 100) / 100;
}

export function computeWeightedSelectionScore(
  stageEntries: Partial<Record<SelectionStageKey, StageScoreEntry>>,
  rubric: SelectionRubricWeights,
  passingGrade = 75
): {
  finalScore: number | null;
  weightedBreakdown: Record<SelectionStageKey, number | null>;
  completedStages: number;
  allStagesScored: boolean;
  anyStageFailed: boolean;
  qualifiedForPassingGrade: boolean;
  suggestedStatus: 'lulus' | 'tidak_lulus' | 'proses';
} {
  const adm = stageEntries.administrasi?.score ?? null;
  const cbt = stageEntries.cbt?.score ?? null;
  const vid = stageEntries.video_profil?.score ?? null;

  const scores = [adm, cbt, vid];
  const completedStages = scores.filter((s) => s !== null && Number.isFinite(s)).length;
  const allStagesScored = completedStages === 3;

  const statuses = [
    stageEntries.administrasi?.stageStatus,
    stageEntries.cbt?.stageStatus,
    stageEntries.video_profil?.stageStatus,
  ];
  const anyStageFailed = statuses.some((st) => st === 'tidak_lulus');

  const weightedBreakdown: Record<SelectionStageKey, number | null> = {
    administrasi: adm !== null ? Math.round(((adm * rubric.administrasi) / 100) * 100) / 100 : null,
    cbt: cbt !== null ? Math.round(((cbt * rubric.cbt) / 100) * 100) / 100 : null,
    video_profil: vid !== null ? Math.round(((vid * rubric.video_profil) / 100) * 100) / 100 : null,
  };

  let finalScore: number | null = null;
  if (completedStages > 0) {
    const rawTotal =
      ((adm ?? 0) * rubric.administrasi +
        (cbt ?? 0) * rubric.cbt +
        (vid ?? 0) * rubric.video_profil) /
      100;
    finalScore = Math.round(rawTotal * 100) / 100;
  }

  const qualifiedForPassingGrade =
    allStagesScored && !anyStageFailed && finalScore !== null && finalScore >= passingGrade;

  let suggestedStatus: 'lulus' | 'tidak_lulus' | 'proses' = 'proses';
  if (anyStageFailed) {
    suggestedStatus = 'tidak_lulus';
  } else if (allStagesScored && finalScore !== null) {
    suggestedStatus = finalScore >= passingGrade ? 'lulus' : 'tidak_lulus';
  }

  return {
    finalScore,
    weightedBreakdown,
    completedStages,
    allStagesScored,
    anyStageFailed,
    qualifiedForPassingGrade,
    suggestedStatus,
  };
}

export interface RankableCandidate {
  id: string;
  registrationNumber: string;
  finalScore: number | null;
  administrasiScore?: number | null;
  cbtScore?: number | null;
  videoScore?: number | null;
}

export function rankSelectionCandidates<T extends RankableCandidate>(
  candidates: T[]
): Array<T & { rankPosition: number | null }> {
  const scored = candidates.filter((c) => c.finalScore !== null && Number.isFinite(c.finalScore));
  const unscored = candidates.filter((c) => c.finalScore === null || !Number.isFinite(c.finalScore));

  scored.sort((a, b) => {
    const diff = (b.finalScore ?? 0) - (a.finalScore ?? 0);
    if (Math.abs(diff) > 0.0001) return diff;
    const cbtDiff = (b.cbtScore ?? 0) - (a.cbtScore ?? 0);
    if (Math.abs(cbtDiff) > 0.0001) return cbtDiff;
    const vidDiff = (b.videoScore ?? 0) - (a.videoScore ?? 0);
    if (Math.abs(vidDiff) > 0.0001) return vidDiff;
    const admDiff = (b.administrasiScore ?? 0) - (a.administrasiScore ?? 0);
    if (Math.abs(admDiff) > 0.0001) return admDiff;
    return String(a.registrationNumber || '').localeCompare(String(b.registrationNumber || ''));
  });

  return [
    ...scored.map((c, idx) => ({ ...c, rankPosition: idx + 1 })),
    ...unscored.map((c) => ({ ...c, rankPosition: null })),
  ];
}

export function detectScheduleConflicts(schedules: ScheduleWindowInput[]): ScheduleConflict[] {
  const conflicts: ScheduleConflict[] = [];
  const parsed = schedules
    .map((s) => ({
      ...s,
      startMs: Date.parse(s.startsAt),
      endMs: Date.parse(s.endsAt),
    }))
    .filter((s) => Number.isFinite(s.startMs) && Number.isFinite(s.endMs));

  for (const s of parsed) {
    if (s.startMs >= s.endMs) {
      conflicts.push({
        code: 'INVALID_RANGE',
        stageKeys: [s.stageKey],
        message: `Jadwal tahap '${s.stageLabel || s.stageKey}' memiliki waktu mulai >= waktu selesai.`,
      });
    }
  }

  const ordered = [...parsed].sort((a, b) => a.startMs - b.startMs);
  for (let i = 0; i < ordered.length - 1; i += 1) {
    const cur = ordered[i];
    const nxt = ordered[i + 1];
    if (cur.endMs > nxt.startMs) {
      conflicts.push({
        code: 'OVERLAP',
        stageKeys: [cur.stageKey, nxt.stageKey],
        message: `Jadwal '${cur.stageLabel || cur.stageKey}' bertumpukan dengan '${nxt.stageLabel || nxt.stageKey}'.`,
      });
    }
  }

  const stageRank = new Map<string, number>([
    ['pendaftaran', 1],
    ['administrasi', 2],
    ['cbt', 3],
    ['video_profil', 4],
    ['pengumuman', 5],
  ]);
  for (let i = 0; i < parsed.length; i += 1) {
    for (let j = i + 1; j < parsed.length; j += 1) {
      const a = parsed[i];
      const b = parsed[j];
      const ra = stageRank.get(a.stageKey);
      const rb = stageRank.get(b.stageKey);
      if (ra !== undefined && rb !== undefined && ra < rb && a.startMs > b.startMs) {
        conflicts.push({
          code: 'OUT_OF_ORDER',
          stageKeys: [a.stageKey, b.stageKey],
          message: `Tahap '${a.stageLabel || a.stageKey}' seharusnya dimulai sebelum '${b.stageLabel || b.stageKey}'.`,
        });
      }
    }
  }

  return conflicts;
}

export function formatIsoToJakartaWib(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  const parts = fmt.formatToParts(new Date(ms));
  const get = (t: string) => parts.find((p) => p.type === t)?.value || '00';
  return `${get('year')}-${get('month')}-${get('day')} ${get('hour')}:${get('minute')} WIB`;
}

export function computeJakartaPeriodState(
  schedules: ScheduleWindowInput[],
  options?: { nowMs?: number; overrideState?: string | null; isPublished?: boolean }
): {
  derivedState: 'upcoming' | 'open' | 'closed' | 'selection_ongoing' | 'announced' | 'completed';
  activeStageKey: string | null;
  nextStageKey: string | null;
  nowWib: string;
} {
  const nowMs = options?.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const nowWib = formatIsoToJakartaWib(nowIso) || '';

  const validOverrides = ['upcoming', 'open', 'closed', 'selection_ongoing', 'announced', 'completed'] as const;
  const override = String(options?.overrideState || '').trim().toLowerCase();
  const parsed = schedules
    .map((s) => ({
      ...s,
      startMs: Date.parse(s.startsAt),
      endMs: Date.parse(s.endsAt),
    }))
    .filter((s) => Number.isFinite(s.startMs) && Number.isFinite(s.endMs))
    .sort((a, b) => a.startMs - b.startMs);

  const active = parsed.find((s) => nowMs >= s.startMs && nowMs <= s.endMs) || null;
  const upcoming = parsed.find((s) => nowMs < s.startMs) || null;

  if (override && (validOverrides as readonly string[]).includes(override) && override !== 'auto') {
    return {
      derivedState: override as (typeof validOverrides)[number],
      activeStageKey: active?.stageKey ?? null,
      nextStageKey: upcoming?.stageKey ?? null,
      nowWib,
    };
  }

  if (parsed.length === 0) {
    return { derivedState: 'upcoming', activeStageKey: null, nextStageKey: null, nowWib };
  }

  if (nowMs < parsed[0].startMs) {
    return { derivedState: 'upcoming', activeStageKey: null, nextStageKey: parsed[0].stageKey, nowWib };
  }

  if (active) {
    if (active.stageKey === 'pendaftaran') {
      return { derivedState: 'open', activeStageKey: 'pendaftaran', nextStageKey: upcoming?.stageKey ?? null, nowWib };
    }
    if (active.stageKey === 'pengumuman') {
      return { derivedState: 'announced', activeStageKey: 'pengumuman', nextStageKey: upcoming?.stageKey ?? null, nowWib };
    }
    return { derivedState: 'selection_ongoing', activeStageKey: active.stageKey, nextStageKey: upcoming?.stageKey ?? null, nowWib };
  }

  const last = parsed[parsed.length - 1];
  if (nowMs > last.endMs) {
    return { derivedState: 'completed', activeStageKey: null, nextStageKey: null, nowWib };
  }

  const reg = parsed.find((s) => s.stageKey === 'pendaftaran');
  if (reg && nowMs > reg.endMs) {
    return { derivedState: 'closed', activeStageKey: null, nextStageKey: upcoming?.stageKey ?? null, nowWib };
  }

  return { derivedState: 'selection_ongoing', activeStageKey: null, nextStageKey: upcoming?.stageKey ?? null, nowWib };
}
