import assert from 'node:assert/strict';
import test from 'node:test';
import {
  clampStageScore,
  computeJakartaPeriodState,
  computeWeightedSelectionScore,
  DEFAULT_SELECTION_RUBRIC,
  detectScheduleConflicts,
  rankSelectionCandidates,
  validateSelectionRubric,
} from './selectionScoring';

test('validateSelectionRubric rejects invalid weights and accepts sum = 100', () => {
  assert.equal(validateSelectionRubric(DEFAULT_SELECTION_RUBRIC).valid, true);
  assert.equal(validateSelectionRubric({ administrasi: 30, cbt: 50, video_profil: 10 }).valid, false);
  assert.equal(validateSelectionRubric({ administrasi: 0, cbt: 50, video_profil: 50 }).valid, false);
});

test('computeWeightedSelectionScore applies weighted rubric & passing grade rules', () => {
  const resPass = computeWeightedSelectionScore(
    {
      administrasi: { stageKey: 'administrasi', score: 80, stageStatus: 'lulus' },
      cbt: { stageKey: 'cbt', score: 84, stageStatus: 'lulus' },
      video_profil: { stageKey: 'video_profil', score: 90, stageStatus: 'lulus' },
    },
    { administrasi: 25, cbt: 45, video_profil: 30 },
    75
  );
  // 80*0.25 + 84*0.45 + 90*0.30 = 20 + 37.8 + 27 = 84.8
  assert.equal(resPass.finalScore, 84.8);
  assert.equal(resPass.allStagesScored, true);
  assert.equal(resPass.qualifiedForPassingGrade, true);
  assert.equal(resPass.suggestedStatus, 'lulus');

  const resFailStage = computeWeightedSelectionScore(
    {
      administrasi: { stageKey: 'administrasi', score: 90, stageStatus: 'tidak_lulus' },
      cbt: { stageKey: 'cbt', score: 90, stageStatus: 'lulus' },
      video_profil: { stageKey: 'video_profil', score: 90, stageStatus: 'lulus' },
    },
    DEFAULT_SELECTION_RUBRIC,
    75
  );
  assert.equal(resFailStage.qualifiedForPassingGrade, false);
  assert.equal(resFailStage.suggestedStatus, 'tidak_lulus');

  const resIncomplete = computeWeightedSelectionScore(
    {
      administrasi: { stageKey: 'administrasi', score: 88, stageStatus: 'lulus' },
    },
    DEFAULT_SELECTION_RUBRIC,
    75
  );
  assert.equal(resIncomplete.allStagesScored, false);
  assert.equal(resIncomplete.suggestedStatus, 'proses');
  assert.equal(clampStageScore(105), null);
  assert.equal(clampStageScore(87.345), 87.35);
});

test('rankSelectionCandidates sorts deterministically using CBT, Video, Administrasi, RegistrationNumber tie-breakers', () => {
  const ranked = rankSelectionCandidates([
    { id: 'c', registrationNumber: 'SEL-003', finalScore: 85, cbtScore: 82, videoScore: 90, administrasiScore: 80 },
    { id: 'a', registrationNumber: 'SEL-001', finalScore: 85, cbtScore: 90, videoScore: 80, administrasiScore: 85 },
    { id: 'b', registrationNumber: 'SEL-002', finalScore: 91, cbtScore: 92, videoScore: 90, administrasiScore: 90 },
    { id: 'd', registrationNumber: 'SEL-004', finalScore: null },
  ]);
  assert.deepEqual(
    ranked.map((r) => [r.id, r.rankPosition]),
    [
      ['b', 1],
      ['a', 2],
      ['c', 3],
      ['d', null],
    ]
  );
});

test('detectScheduleConflicts catches invalid range, overlap, and out-of-order stages', () => {
  const conflicts = detectScheduleConflicts([
    { stageKey: 'pendaftaran', stageLabel: 'Pendaftaran', startsAt: '2026-06-01T00:00:00+07:00', endsAt: '2026-06-15T23:59:00+07:00' },
    { stageKey: 'administrasi', stageLabel: 'Administrasi', startsAt: '2026-06-10T00:00:00+07:00', endsAt: '2026-06-20T23:59:00+07:00' },
    { stageKey: 'cbt', stageLabel: 'CBT', startsAt: '2026-06-25T10:00:00+07:00', endsAt: '2026-06-25T09:00:00+07:00' },
  ]);
  assert.ok(conflicts.some((c) => c.code === 'OVERLAP'));
  assert.ok(conflicts.some((c) => c.code === 'INVALID_RANGE'));
});

test('computeJakartaPeriodState evaluates WIB windows accurately', () => {
  const schedules = [
    { stageKey: 'pendaftaran', stageLabel: 'Pendaftaran', startsAt: '2026-06-01T00:00:00+07:00', endsAt: '2026-06-10T23:59:59+07:00' },
    { stageKey: 'cbt', stageLabel: 'CBT', startsAt: '2026-06-12T08:00:00+07:00', endsAt: '2026-06-14T17:00:00+07:00' },
    { stageKey: 'pengumuman', stageLabel: 'Pengumuman', startsAt: '2026-06-20T10:00:00+07:00', endsAt: '2026-06-25T23:59:59+07:00' },
  ];
  assert.equal(computeJakartaPeriodState(schedules, { nowMs: Date.parse('2026-05-30T10:00:00+07:00') }).derivedState, 'upcoming');
  assert.equal(computeJakartaPeriodState(schedules, { nowMs: Date.parse('2026-06-05T12:00:00+07:00') }).derivedState, 'open');
  assert.equal(computeJakartaPeriodState(schedules, { nowMs: Date.parse('2026-06-11T12:00:00+07:00') }).derivedState, 'closed');
  assert.equal(computeJakartaPeriodState(schedules, { nowMs: Date.parse('2026-06-13T10:00:00+07:00') }).derivedState, 'selection_ongoing');
  assert.equal(computeJakartaPeriodState(schedules, { nowMs: Date.parse('2026-06-21T10:00:00+07:00') }).derivedState, 'announced');
  assert.equal(computeJakartaPeriodState(schedules, { nowMs: Date.parse('2026-07-01T10:00:00+07:00') }).derivedState, 'completed');
});
