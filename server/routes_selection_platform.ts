import crypto from 'node:crypto';
import type { Express, Request, Response } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { assignPersonnelMemberCode, getDb, nextReferenceNumber } from './db';
import {
  authenticatePlatformGateway,
  type PlatformGatewayReq,
  recordPlatformAudit,
  requireSuperAdminOnly,
  sendPlatformEnvelope,
} from './routes_platform_core';
import { type AuthenticatedRequest, requireAuth, writeAuditLog } from './security';
import { PROVINCE_BY_CODE } from '../src/lib/provinces';
import {
  clampStageScore,
  computeJakartaPeriodState,
  computeWeightedSelectionScore,
  DEFAULT_SELECTION_RUBRIC,
  detectScheduleConflicts,
  formatIsoToJakartaWib,
  normalizeRubricWeights,
  rankSelectionCandidates,
  SELECTION_STAGES,
  type SelectionStageKey,
  type StageScoreEntry,
  validateSelectionRubric,
} from './selectionScoring';

function safeJsonParse<T>(raw: unknown, fallback: T): T {
  try {
    return JSON.parse(String(raw ?? '')) as T;
  } catch {
    return fallback;
  }
}

function getLatestStageMapForParticipant(
  db: DatabaseSync,
  participantId: string
): Partial<Record<SelectionStageKey, StageScoreEntry & { resultVersion: number; notes: string; evaluatorName: string; evidenceRef: string; processedAt: string }>> {
  const rows = db
    .prepare(
      `SELECT stage_key, stage_status, score, notes, evaluator_name, evidence_ref, result_version, processed_at
       FROM selection_stage_results
       WHERE participant_id = ?
       ORDER BY result_version DESC`
    )
    .all(participantId) as Array<Record<string, unknown>>;

  const out: Partial<Record<SelectionStageKey, StageScoreEntry & { resultVersion: number; notes: string; evaluatorName: string; evidenceRef: string; processedAt: string }>> = {};
  for (const r of rows) {
    const sk = String(r.stage_key) as SelectionStageKey;
    if (!(SELECTION_STAGES as readonly string[]).includes(sk)) continue;
    if (out[sk]) continue; // already got highest version
    out[sk] = {
      stageKey: sk,
      score: Number(r.score ?? 0),
      stageStatus: String(r.stage_status || 'belum_dinilai') as StageScoreEntry['stageStatus'],
      resultVersion: Number(r.result_version || 1),
      notes: String(r.notes || ''),
      evaluatorName: String(r.evaluator_name || ''),
      evidenceRef: String(r.evidence_ref || ''),
      processedAt: String(r.processed_at || ''),
    };
  }
  return out;
}

export function recalculateSelectionBatchScores(
  db: DatabaseSync,
  selectionBatchId: string
): { evaluatedCount: number; qualifiedCount: number; rejectedCount: number; pendingCount: number } {
  const batch = db.prepare('SELECT * FROM selection_batches WHERE id = ? LIMIT 1').get(selectionBatchId) as Record<string, unknown> | undefined;
  if (!batch) {
    return { evaluatedCount: 0, qualifiedCount: 0, rejectedCount: 0, pendingCount: 0 };
  }
  const rubric = normalizeRubricWeights(safeJsonParse(batch.rubric_json, DEFAULT_SELECTION_RUBRIC));
  const passingGrade = Number(batch.passing_grade ?? 75) || 75;

  const participants = db
    .prepare('SELECT id, registration_number, current_stage FROM selection_participants WHERE selection_batch_id = ?')
    .all(selectionBatchId) as Array<{ id: string; registration_number: string; current_stage: string }>;

  const computedList: Array<{
    id: string;
    registrationNumber: string;
    finalScore: number | null;
    administrasiScore: number | null;
    cbtScore: number | null;
    videoScore: number | null;
    suggestedStatus: 'lulus' | 'tidak_lulus' | 'proses';
    highestStage: string;
  }> = [];

  for (const p of participants) {
    const stageMap = getLatestStageMapForParticipant(db, p.id);
    const evalRes = computeWeightedSelectionScore(stageMap, rubric, passingGrade);
    const highestStage = stageMap.video_profil
      ? 'video_profil'
      : stageMap.cbt
      ? 'cbt'
      : stageMap.administrasi
      ? 'administrasi'
      : p.current_stage || 'administrasi';
    computedList.push({
      id: p.id,
      registrationNumber: p.registration_number,
      finalScore: evalRes.finalScore,
      administrasiScore: stageMap.administrasi?.score ?? null,
      cbtScore: stageMap.cbt?.score ?? null,
      videoScore: stageMap.video_profil?.score ?? null,
      suggestedStatus: evalRes.suggestedStatus,
      highestStage,
    });
  }

  const ranked = rankSelectionCandidates(computedList);
  const now = new Date().toISOString();
  const upd = db.prepare(
    `UPDATE selection_participants
     SET final_score = ?, rank_position = ?, final_status = ?, current_stage = ?, updated_at = ?
     WHERE id = ?`
  );

  let qualifiedCount = 0;
  let rejectedCount = 0;
  let pendingCount = 0;
  for (const r of ranked) {
    upd.run(r.finalScore, r.rankPosition, r.suggestedStatus, r.highestStage, now, r.id);
    if (r.suggestedStatus === 'lulus') qualifiedCount += 1;
    else if (r.suggestedStatus === 'tidak_lulus') rejectedCount += 1;
    else pendingCount += 1;
  }

  return {
    evaluatedCount: ranked.length,
    qualifiedCount,
    rejectedCount,
    pendingCount,
  };
}

function hydrateSelectionBatch(db: DatabaseSync, batch: Record<string, unknown>) {
  const id = String(batch.id);
  const schedules = db
    .prepare('SELECT * FROM selection_schedules WHERE selection_batch_id = ? ORDER BY starts_at ASC')
    .all(id) as Array<Record<string, unknown>>;

  const scheduleModels = schedules.map((s) => ({
    id: String(s.id),
    stageKey: String(s.stage_key),
    stageLabel: String(s.stage_label),
    startsAt: String(s.starts_at),
    endsAt: String(s.ends_at),
    announcementAt: s.announcement_at ? String(s.announcement_at) : null,
    startsAtWib: formatIsoToJakartaWib(String(s.starts_at)),
    endsAtWib: formatIsoToJakartaWib(String(s.ends_at)),
    announcementAtWib: formatIsoToJakartaWib(s.announcement_at ? String(s.announcement_at) : null),
    extensionNote: String(s.extension_note || ''),
    status: String(s.status || 'terjadwal'),
    revisionNo: Number(s.revision_no || 1),
    updatedAt: String(s.updated_at),
  }));

  const periodState = computeJakartaPeriodState(scheduleModels, {
    overrideState: String(batch.registration_state || 'auto'),
    isPublished: Number(batch.is_published || 0) === 1,
  });

  const stats = db
    .prepare(
      `SELECT
         COUNT(*) AS total,
         SUM(CASE WHEN final_status = 'lulus' THEN 1 ELSE 0 END) AS passed,
         SUM(CASE WHEN approval_status = 'disetujui' THEN 1 ELSE 0 END) AS approved,
         SUM(CASE WHEN synced_personnel_id IS NOT NULL THEN 1 ELSE 0 END) AS synced,
         SUM(CASE WHEN conflict_flag = 1 THEN 1 ELSE 0 END) AS conflicts
       FROM selection_participants WHERE selection_batch_id = ?`
    )
    .get(id) as Record<string, unknown>;

  return {
    id,
    batchId: batch.batch_id ? String(batch.batch_id) : null,
    code: String(batch.code),
    title: String(batch.title),
    year: Number(batch.year),
    registrationState: String(batch.registration_state || 'upcoming'),
    derivedPeriodState: periodState.derivedState,
    activeStageKey: periodState.activeStageKey,
    nextStageKey: periodState.nextStageKey,
    nowWib: periodState.nowWib,
    currentStage: String(batch.current_stage || 'pendaftaran'),
    timezone: String(batch.timezone || 'Asia/Jakarta'),
    rubric: normalizeRubricWeights(safeJsonParse(batch.rubric_json, DEFAULT_SELECTION_RUBRIC)),
    passingGrade: Number(batch.passing_grade ?? 75),
    closedReason: String(batch.closed_reason || ''),
    publicBannerNote: String(batch.public_banner_note || ''),
    isPublished: Number(batch.is_published || 0) === 1,
    schedules: scheduleModels,
    scheduleConflicts: detectScheduleConflicts(scheduleModels),
    stats: {
      total: Number(stats?.total || 0),
      passed: Number(stats?.passed || 0),
      approved: Number(stats?.approved || 0),
      synced: Number(stats?.synced || 0),
      conflicts: Number(stats?.conflicts || 0),
    },
    createdAt: String(batch.created_at),
    updatedAt: String(batch.updated_at),
  };
}

export function registerSelectionPlatformRoutes(app: Express): void {
  // ==================== PUBLIC PERIOD STATUS API ====================

  app.get('/api/v1/public/selection-status', (req: Request, res: Response) => {
    const db = getDb();
    const batches = db
      .prepare('SELECT * FROM selection_batches WHERE is_published = 1 ORDER BY year DESC, created_at DESC LIMIT 6')
      .all() as Array<Record<string, unknown>>;

    const hydrated = batches.map((b) => hydrateSelectionBatch(db, b));
    const activeBatch = hydrated[0] || null;
    const publicAnnouncements = db
      .prepare(
        `SELECT id, selection_batch_id, category, stage_key, title, summary, body, is_pinned, published_at, expires_at
         FROM selection_announcements
         WHERE category = 'publik' AND status = 'terbit'
           AND (expires_at IS NULL OR expires_at = '' OR expires_at > ?)
         ORDER BY is_pinned DESC, published_at DESC LIMIT 12`
      )
      .all(new Date().toISOString());

    res.setHeader('Cache-Control', 'public, max-age=30');
    res.json({
      success: true,
      timezone: 'Asia/Jakarta',
      serverTimeWib: formatIsoToJakartaWib(new Date().toISOString()),
      activeBatch,
      batches: hydrated,
      announcements: publicAnnouncements,
      requestedAt: new Date().toISOString(),
      path: req.originalUrl,
    });
  });

  // ==================== SUPER ADMIN CMS & SELECTION SYNC (/api/admin/api/selection/*) ====================

  app.get('/api/admin/api/selection/batches', requireAuth, requireSuperAdminOnly, (_req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const rows = db.prepare('SELECT * FROM selection_batches ORDER BY year DESC, created_at DESC').all() as Array<Record<string, unknown>>;
    const orgBatches = db.prepare('SELECT id, batch_number, name, status FROM batches ORDER BY batch_number DESC').all();
    res.json({
      batches: rows.map((b) => hydrateSelectionBatch(db, b)),
      orgBatches,
      defaultRubric: DEFAULT_SELECTION_RUBRIC,
    });
  });

  app.post('/api/admin/api/selection/batches', requireAuth, requireSuperAdminOnly, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const b = req.body ?? {};
    const code = String(b.code || '')
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9_-]/g, '');
    const title = String(b.title || '').trim();
    const year = Number(b.year || new Date().getFullYear());
    if (!code || !title || !Number.isInteger(year)) {
      res.status(422).json({ error: 'Kode periode seleksi, judul, dan tahun wajib diisi valid.' });
      return;
    }

    const rubric = normalizeRubricWeights(b.rubric || DEFAULT_SELECTION_RUBRIC);
    const rubricCheck = validateSelectionRubric(rubric);
    if (!rubricCheck.valid) {
      res.status(422).json({ error: rubricCheck.reason });
      return;
    }
    const passingGrade = Math.max(0, Math.min(100, Number(b.passingGrade ?? 75)));
    const id = b.id ? String(b.id) : `selb-${crypto.randomUUID().slice(0, 10)}`;
    const now = new Date().toISOString();

    const dupCode = db.prepare('SELECT id FROM selection_batches WHERE code = ? AND id != ? LIMIT 1').get(code, id) as { id: string } | undefined;
    if (dupCode) {
      res.status(409).json({ error: `Kode batch seleksi '${code}' sudah terdaftar.` });
      return;
    }

    db.prepare(
      `INSERT INTO selection_batches (id, batch_id, code, title, year, registration_state, current_stage, timezone, rubric_json, passing_grade, closed_reason, public_banner_note, is_published, updated_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'Asia/Jakarta', ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      b.batchId ? String(b.batchId) : null,
      code,
      title,
      year,
      String(b.registrationState || 'upcoming'),
      String(b.currentStage || 'pendaftaran'),
      JSON.stringify(rubric),
      passingGrade,
      String(b.closedReason || ''),
      String(b.publicBannerNote || ''),
      b.isPublished === false ? 0 : 1,
      req.authUser!.fullName,
      now,
      now
    );

    writeAuditLog(db, req.authUser!, 'CREATE_SELECTION_BATCH', 'selection_batch', code, 'berhasil', title);
    const created = db.prepare('SELECT * FROM selection_batches WHERE id = ?').get(id) as Record<string, unknown>;
    res.status(201).json({ ok: true, batch: hydrateSelectionBatch(db, created) });
  });

  app.patch('/api/admin/api/selection/batches/:id', requireAuth, requireSuperAdminOnly, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const id = String(req.params.id || '').trim();
    const existing = db.prepare('SELECT * FROM selection_batches WHERE id = ? LIMIT 1').get(id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Batch seleksi tidak ditemukan.' });
      return;
    }
    const b = req.body ?? {};
    const rubric = b.rubric
      ? normalizeRubricWeights(b.rubric)
      : normalizeRubricWeights(safeJsonParse(existing.rubric_json, DEFAULT_SELECTION_RUBRIC));
    const check = validateSelectionRubric(rubric);
    if (!check.valid) {
      res.status(422).json({ error: check.reason });
      return;
    }

    const passingGrade =
      b.passingGrade !== undefined ? Math.max(0, Math.min(100, Number(b.passingGrade))) : Number(existing.passing_grade ?? 75);
    const now = new Date().toISOString();
    db.prepare(
      `UPDATE selection_batches
       SET batch_id = ?, title = ?, registration_state = ?, current_stage = ?, rubric_json = ?, passing_grade = ?, closed_reason = ?, public_banner_note = ?, is_published = ?, updated_by = ?, updated_at = ?
       WHERE id = ?`
    ).run(
      b.batchId !== undefined ? (b.batchId ? String(b.batchId) : null) : existing.batch_id ? String(existing.batch_id) : null,
      b.title !== undefined ? String(b.title).trim() : String(existing.title),
      b.registrationState !== undefined ? String(b.registrationState) : String(existing.registration_state),
      b.currentStage !== undefined ? String(b.currentStage) : String(existing.current_stage),
      JSON.stringify(rubric),
      passingGrade,
      b.closedReason !== undefined ? String(b.closedReason) : String(existing.closed_reason || ''),
      b.publicBannerNote !== undefined ? String(b.publicBannerNote) : String(existing.public_banner_note || ''),
      b.isPublished !== undefined ? (b.isPublished ? 1 : 0) : Number(existing.is_published || 0),
      req.authUser!.fullName,
      now,
      id
    );

    if (b.recalculate !== false) {
      recalculateSelectionBatchScores(db, id);
    }
    writeAuditLog(db, req.authUser!, 'UPDATE_SELECTION_BATCH', 'selection_batch', String(existing.code), 'berhasil');
    const updated = db.prepare('SELECT * FROM selection_batches WHERE id = ?').get(id) as Record<string, unknown>;
    res.json({ ok: true, batch: hydrateSelectionBatch(db, updated) });
  });

  app.post('/api/admin/api/selection/batches/:id/schedules', requireAuth, requireSuperAdminOnly, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const batchId = String(req.params.id || '').trim();
    const batch = db.prepare('SELECT * FROM selection_batches WHERE id = ? LIMIT 1').get(batchId) as Record<string, unknown> | undefined;
    if (!batch) {
      res.status(404).json({ error: 'Batch seleksi tidak ditemukan.' });
      return;
    }

    const b = req.body ?? {};
    const stageKey = String(b.stageKey || '').trim().toLowerCase();
    const stageLabel = String(b.stageLabel || stageKey).trim();
    const startsAt = String(b.startsAt || '').trim();
    const endsAt = String(b.endsAt || '').trim();
    if (!stageKey || !Date.parse(startsAt) || !Date.parse(endsAt)) {
      res.status(422).json({ error: 'stageKey, startsAt, dan endsAt dengan format tanggal ISO valid wajib diisi.' });
      return;
    }
    if (Date.parse(startsAt) >= Date.parse(endsAt)) {
      res.status(422).json({ error: 'Waktu mulai (startsAt) harus lebih awal daripada waktu selesai (endsAt).' });
      return;
    }

    const now = new Date().toISOString();
    const existing = db
      .prepare('SELECT * FROM selection_schedules WHERE selection_batch_id = ? AND stage_key = ? LIMIT 1')
      .get(batchId, stageKey) as Record<string, unknown> | undefined;

    if (existing) {
      db.prepare(
        `UPDATE selection_schedules
         SET stage_label = ?, starts_at = ?, ends_at = ?, announcement_at = ?, extension_note = ?, status = ?, revision_no = revision_no + 1, updated_by = ?, updated_at = ?
         WHERE id = ?`
      ).run(
        stageLabel,
        startsAt,
        endsAt,
        b.announcementAt ? String(b.announcementAt) : null,
        String(b.extensionNote || ''),
        String(b.status || existing.status || 'terjadwal'),
        req.authUser!.fullName,
        now,
        String(existing.id)
      );
    } else {
      db.prepare(
        `INSERT INTO selection_schedules (id, selection_batch_id, stage_key, stage_label, starts_at, ends_at, announcement_at, extension_note, status, revision_no, updated_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`
      ).run(
        `selsch-${crypto.randomUUID().slice(0, 10)}`,
        batchId,
        stageKey,
        stageLabel,
        startsAt,
        endsAt,
        b.announcementAt ? String(b.announcementAt) : null,
        String(b.extensionNote || ''),
        String(b.status || 'terjadwal'),
        req.authUser!.fullName,
        now,
        now
      );
    }

    writeAuditLog(db, req.authUser!, 'UPSERT_SELECTION_SCHEDULE', 'selection_schedule', `${String(batch.code)}:${stageKey}`, 'berhasil');
    const fresh = db.prepare('SELECT * FROM selection_batches WHERE id = ?').get(batchId) as Record<string, unknown>;
    const hydrated = hydrateSelectionBatch(db, fresh);
    res.json({ ok: true, batch: hydrated, conflicts: hydrated.scheduleConflicts });
  });

  app.get('/api/admin/api/selection/batches/:id/participants', requireAuth, requireSuperAdminOnly, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const batchId = String(req.params.id || '').trim();
    const rows = db
      .prepare('SELECT * FROM selection_participants WHERE selection_batch_id = ? ORDER BY COALESCE(rank_position, 999999) ASC, created_at DESC')
      .all(batchId) as Array<Record<string, unknown>>;

    const participants = rows.map((p) => ({
      ...p,
      conflictFlag: Number(p.conflict_flag || 0) === 1,
      stageResults: getLatestStageMapForParticipant(db, String(p.id)),
      metadata: safeJsonParse(p.metadata_json, {}),
    }));
    const syncLogs = db
      .prepare('SELECT * FROM selection_sync_logs WHERE selection_batch_id = ? ORDER BY created_at DESC LIMIT 80')
      .all(batchId);
    res.json({ participants, syncLogs });
  });

  app.post('/api/admin/api/selection/batches/:id/evaluate', requireAuth, requireSuperAdminOnly, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const batchId = String(req.params.id || '').trim();
    const summary = recalculateSelectionBatchScores(db, batchId);
    writeAuditLog(db, req.authUser!, 'EVALUATE_SELECTION_BATCH', 'selection_batch', batchId, 'berhasil', JSON.stringify(summary));
    res.json({ ok: true, ...summary });
  });

  app.post('/api/admin/api/selection/participants/:participantId/approve', requireAuth, requireSuperAdminOnly, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const participantId = String(req.params.participantId || '').trim();
    const part = db.prepare('SELECT * FROM selection_participants WHERE id = ? LIMIT 1').get(participantId) as Record<string, unknown> | undefined;
    if (!part) {
      res.status(404).json({ error: 'Peserta seleksi tidak ditemukan.' });
      return;
    }

    const decision = String(req.body?.decision || 'disetujui').trim();
    if (!['disetujui', 'ditolak', 'menunggu'].includes(decision)) {
      res.status(422).json({ error: 'Decision harus disetujui, ditolak, atau menunggu.' });
      return;
    }
    const resolveConflict = req.body?.resolveConflict === true;
    const overrideProvinceCode = req.body?.overrideProvinceCode ? String(req.body.overrideProvinceCode).trim().toUpperCase() : null;
    if (overrideProvinceCode && !PROVINCE_BY_CODE.has(overrideProvinceCode)) {
      res.status(422).json({ error: `Kode provinsi '${overrideProvinceCode}' tidak dikenal.` });
      return;
    }
    const now = new Date().toISOString();
    db.prepare(
      `UPDATE selection_participants
       SET approval_status = ?, approved_by = ?, approved_at = ?,
           province_code = COALESCE(?, province_code),
           conflict_flag = CASE WHEN ? = 1 THEN 0 ELSE conflict_flag END,
           conflict_reason = CASE WHEN ? = 1 THEN '' ELSE conflict_reason END,
           updated_at = ?
       WHERE id = ?`
    ).run(
      decision,
      req.authUser!.fullName,
      decision === 'disetujui' ? now : null,
      overrideProvinceCode,
      resolveConflict ? 1 : 0,
      resolveConflict ? 1 : 0,
      now,
      participantId
    );
    writeAuditLog(db, req.authUser!, 'REVIEW_SELECTION_PARTICIPANT', 'selection_participant', participantId, 'berhasil', `decision=${decision}`);
    res.json({ ok: true, participantId, approvalStatus: decision });
  });

  app.post('/api/admin/api/selection-sync', requireAuth, requireSuperAdminOnly, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const b = req.body ?? {};
    const selectionBatchId = String(b.selectionBatchId || '').trim();
    const mode = b.mode === 'execute' ? 'execute' : 'preview';
    const retryFailedOnly = b.retryFailedOnly === true;
    const participantIds = Array.isArray(b.participantIds) ? b.participantIds.map(String) : [];

    const batch = db.prepare('SELECT * FROM selection_batches WHERE id = ? LIMIT 1').get(selectionBatchId) as Record<string, unknown> | undefined;
    if (!batch) {
      res.status(404).json({ error: 'Batch seleksi tidak ditemukan.' });
      return;
    }

    let candidates = db
      .prepare('SELECT * FROM selection_participants WHERE selection_batch_id = ? ORDER BY COALESCE(rank_position, 999999) ASC')
      .all(selectionBatchId) as Array<Record<string, unknown>>;

    if (participantIds.length > 0) {
      const idSet = new Set(participantIds);
      candidates = candidates.filter((c) => idSet.has(String(c.id)));
    } else if (retryFailedOnly) {
      const failedIds = new Set(
        (
          db
            .prepare("SELECT DISTINCT participant_id FROM selection_sync_logs WHERE selection_batch_id = ? AND sync_status = 'failed'")
            .all(selectionBatchId) as Array<{ participant_id: string }>
        ).map((r) => r.participant_id)
      );
      candidates = candidates.filter((c) => failedIds.has(String(c.id)) && !c.synced_personnel_id);
    }

    const previewItems = candidates.map((c) => {
      const email = String(c.email || '').trim().toLowerCase();
      const provCode = c.province_code ? String(c.province_code).trim().toUpperCase() : null;
      const existingPers = db.prepare('SELECT id, member_number FROM personnel WHERE LOWER(email) = LOWER(?) LIMIT 1').get(email) as
        | { id: string; member_number: string }
        | undefined;
      const blockers: string[] = [];
      if (String(c.final_status) !== 'lulus') blockers.push(`Status hasil '${String(c.final_status)}' (harus lulus)`);
      if (String(c.approval_status) !== 'disetujui') blockers.push('Belum mendapat persetujuan Super Admin');
      if (Number(c.conflict_flag || 0) === 1) blockers.push(`Konflik: ${String(c.conflict_reason || 'perlu resolusi')}`);
      if (!provCode || !PROVINCE_BY_CODE.has(provCode)) blockers.push('Kode provinsi belum valid');
      if (existingPers) blockers.push(`Duplikat email pada personalia (${existingPers.member_number})`);
      if (c.synced_personnel_id) blockers.push('Sudah tersinkronisasi sebelumnya');

      return {
        participantId: String(c.id),
        registrationNumber: String(c.registration_number),
        fullName: String(c.full_name),
        email,
        provinceCode: provCode,
        finalScore: c.final_score !== null ? Number(c.final_score) : null,
        rankPosition: c.rank_position !== null ? Number(c.rank_position) : null,
        finalStatus: String(c.final_status),
        approvalStatus: String(c.approval_status),
        readyToSync: blockers.length === 0,
        blockers,
      };
    });

    if (mode === 'preview') {
      res.json({
        mode: 'preview',
        selectionBatchId,
        totalCandidates: previewItems.length,
        readyCount: previewItems.filter((i) => i.readyToSync).length,
        blockedCount: previewItems.filter((i) => !i.readyToSync).length,
        items: previewItems,
      });
      return;
    }

    const now = new Date().toISOString();
    const fallbackBatchRow = db.prepare("SELECT id FROM batches WHERE status = 'aktif' ORDER BY batch_number DESC LIMIT 1").get() as { id: string } | undefined;
    const anyBatchRow = fallbackBatchRow || (db.prepare('SELECT id FROM batches ORDER BY batch_number DESC LIMIT 1').get() as { id: string } | undefined);
    const targetBatchId = batch.batch_id ? String(batch.batch_id) : anyBatchRow?.id || 'batch-1';
    const synced: Array<{ participantId: string; personnelId: string; memberNumber: string }> = [];
    const failed: Array<{ participantId: string; reason: string }> = [];

    for (const item of previewItems) {
      if (!item.readyToSync) {
        const errReason = item.blockers.join('; ');
        db.prepare(
          `INSERT INTO selection_sync_logs (id, selection_batch_id, participant_id, personnel_id, sync_status, error_message, synced_by, created_at)
           VALUES (?, ?, ?, NULL, 'failed', ?, ?, ?)`
        ).run(`ssync-${crypto.randomUUID().slice(0, 10)}`, selectionBatchId, item.participantId, errReason, req.authUser!.fullName, now);
        failed.push({ participantId: item.participantId, reason: errReason });
        continue;
      }

      const raw = candidates.find((c) => String(c.id) === item.participantId)!;
      try {
        db.exec('BEGIN IMMEDIATE');
        const personnelId = `pers-sel-${crypto.randomUUID().slice(0, 10)}`;
        const memberNo = assignPersonnelMemberCode(db, 'duta', item.registrationNumber || 'SEL', Number(batch.year) || new Date().getFullYear());
        const refNo = nextReferenceNumber(db, 'PERS');
        db.prepare(
          `INSERT INTO personnel (id, member_number, reference_number, full_name, email, phone, province_code, regency, school_name, batch_id, position_title, bidang, role_code, docs_checklist_json, personnel_status, verification_status, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, '', ?, ?, ?, ?, 'Duta Pelajar Berbudaya', 'Bidang Pendidikan & Kebudayaan', 'duta', '{}', 'aktif', 'terverifikasi', ?, ?)`
        ).run(
          personnelId,
          memberNo,
          refNo,
          item.fullName,
          item.email,
          item.provinceCode,
          String(raw.regency || ''),
          String(raw.school_name || ''),
          targetBatchId,
          now,
          now
        );
        db.prepare(
          `INSERT INTO personnel_batch_history (id, personnel_id, from_batch_id, to_batch_id, role_in_batch, action, reason, actor_name, started_at, created_at)
           VALUES (?, ?, NULL, ?, 'duta', 'SINKRON_SELEKSI', ?, ?, ?, ?)`
        ).run(
          crypto.randomUUID(),
          personnelId,
          targetBatchId,
          `Disinkronisasi dari Seleksi ${String(batch.code)} (Skor ${item.finalScore ?? '-'}, Peringkat #${item.rankPosition ?? '-'})`,
          req.authUser!.fullName,
          now,
          now
        );
        db.prepare('UPDATE selection_participants SET synced_personnel_id = ?, synced_at = ?, updated_at = ? WHERE id = ?').run(
          personnelId,
          now,
          now,
          item.participantId
        );
        db.prepare(
          `INSERT INTO selection_sync_logs (id, selection_batch_id, participant_id, personnel_id, sync_status, error_message, synced_by, created_at)
           VALUES (?, ?, ?, ?, 'success', NULL, ?, ?)`
        ).run(`ssync-${crypto.randomUUID().slice(0, 10)}`, selectionBatchId, item.participantId, personnelId, req.authUser!.fullName, now);
        db.exec('COMMIT');
        synced.push({ participantId: item.participantId, personnelId, memberNumber: memberNo });
      } catch (err) {
        try {
          db.exec('ROLLBACK');
        } catch {
          // ignore rollback
        }
        const msg = err instanceof Error ? err.message : 'Gagal menyinkronkan ke personalia.';
        db.prepare(
          `INSERT INTO selection_sync_logs (id, selection_batch_id, participant_id, personnel_id, sync_status, error_message, synced_by, created_at)
           VALUES (?, ?, ?, NULL, 'failed', ?, ?, ?)`
        ).run(`ssync-${crypto.randomUUID().slice(0, 10)}`, selectionBatchId, item.participantId, msg, req.authUser!.fullName, now);
        failed.push({ participantId: item.participantId, reason: msg });
      }
    }

    writeAuditLog(
      db,
      req.authUser!,
      'EXECUTE_SELECTION_SYNC',
      'selection_batch',
      selectionBatchId,
      failed.length === 0 ? 'berhasil' : 'gagal',
      `synced=${synced.length}, failed=${failed.length}`
    );

    res.json({
      ok: true,
      mode: 'execute',
      syncedCount: synced.length,
      failedCount: failed.length,
      synced,
      failed,
    });
  });

  app.get('/api/admin/api/selection/announcements', requireAuth, requireSuperAdminOnly, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const batchId = req.query.batchId ? String(req.query.batchId).trim() : '';
    const rows = db
      .prepare(
        `SELECT * FROM selection_announcements
         ${batchId ? 'WHERE selection_batch_id = ?' : ''}
         ORDER BY is_pinned DESC, created_at DESC LIMIT 80`
      )
      .all(...(batchId ? [batchId] : []));
    res.json({ announcements: rows });
  });

  app.post('/api/admin/api/selection/announcements', requireAuth, requireSuperAdminOnly, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const b = req.body ?? {};
    const title = String(b.title || '').trim();
    const category = ['publik', 'batch', 'tahap', 'personal', 'internal'].includes(String(b.category))
      ? String(b.category)
      : 'publik';
    if (title.length < 4) {
      res.status(422).json({ error: 'Judul pengumuman minimal 4 karakter.' });
      return;
    }
    const status = ['draft', 'terjadwal', 'terbit', 'diarsipkan'].includes(String(b.status)) ? String(b.status) : 'terbit';
    const now = new Date().toISOString();
    const id = `selann-${crypto.randomUUID().slice(0, 10)}`;
    db.prepare(
      `INSERT INTO selection_announcements (id, selection_batch_id, category, stage_key, target_participant_id, title, summary, body, status, is_pinned, scheduled_at, published_at, expires_at, revision_no, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`
    ).run(
      id,
      b.selectionBatchId ? String(b.selectionBatchId) : null,
      category,
      b.stageKey ? String(b.stageKey) : null,
      b.targetParticipantId ? String(b.targetParticipantId) : null,
      title,
      String(b.summary || ''),
      String(b.body || ''),
      status,
      b.isPinned ? 1 : 0,
      b.scheduledAt ? String(b.scheduledAt) : null,
      status === 'terbit' ? now : null,
      b.expiresAt ? String(b.expiresAt) : null,
      req.authUser!.fullName,
      now,
      now
    );

    if (b.mirrorToSatuAnnouncements === true && category === 'publik' && status === 'terbit') {
      const slug = `seleksi-${title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 50)}-${id.slice(-4)}`;
      db.prepare(
        `INSERT INTO announcements (id, title, slug, body, scope, category, status, is_pinned, published_at, author_name, updated_at)
         VALUES (?, ?, ?, ?, 'nasional', 'Seleksi', 'terbit', ?, ?, ?, ?)`
      ).run(`ann-${id}`, title, slug, String(b.body || b.summary || ''), b.isPinned ? 1 : 0, now, req.authUser!.fullName, now);
    }

    writeAuditLog(db, req.authUser!, 'CREATE_SELECTION_ANNOUNCEMENT', 'selection_announcement', id, 'berhasil', category);
    res.status(201).json({ ok: true, id, category, status });
  });

  app.patch('/api/admin/api/selection/announcements/:id', requireAuth, requireSuperAdminOnly, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const id = String(req.params.id || '').trim();
    const existing = db.prepare('SELECT * FROM selection_announcements WHERE id = ? LIMIT 1').get(id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Pengumuman seleksi tidak ditemukan.' });
      return;
    }
    const b = req.body ?? {};
    const nextStatus = b.status !== undefined ? String(b.status) : String(existing.status);
    const now = new Date().toISOString();
    db.prepare(
      `UPDATE selection_announcements
       SET title = ?, summary = ?, body = ?, status = ?, is_pinned = ?, scheduled_at = ?, expires_at = ?,
           published_at = CASE WHEN ? = 'terbit' AND published_at IS NULL THEN ? ELSE published_at END,
           revision_no = revision_no + 1, updated_at = ?
       WHERE id = ?`
    ).run(
      b.title !== undefined ? String(b.title) : String(existing.title),
      b.summary !== undefined ? String(b.summary) : String(existing.summary || ''),
      b.body !== undefined ? String(b.body) : String(existing.body || ''),
      nextStatus,
      b.isPinned !== undefined ? (b.isPinned ? 1 : 0) : Number(existing.is_pinned || 0),
      b.scheduledAt !== undefined ? b.scheduledAt : existing.scheduled_at,
      b.expiresAt !== undefined ? b.expiresAt : existing.expires_at,
      nextStatus,
      now,
      now,
      id
    );
    writeAuditLog(db, req.authUser!, 'UPDATE_SELECTION_ANNOUNCEMENT', 'selection_announcement', id, 'berhasil');
    res.json({ ok: true, id, status: nextStatus });
  });

  // ==================== EXTERNAL SELECTION PLATFORM APIs (/api/v1/platform/selection/*) ====================

  app.get('/api/v1/platform/selection/batches', authenticatePlatformGateway('selection:read'), (req, res) => {
    const ctx = (req as PlatformGatewayReq).platformContext!;
    const db = getDb();
    const rows = db.prepare('SELECT * FROM selection_batches ORDER BY year DESC, created_at DESC').all() as Array<Record<string, unknown>>;
    sendPlatformEnvelope(req, res, { batches: rows.map((b) => hydrateSelectionBatch(db, b)) }, { tenant: ctx.tenantSlug });
  });

  app.get('/api/v1/platform/selection/participants', authenticatePlatformGateway('selection:read'), (req, res) => {
    const ctx = (req as PlatformGatewayReq).platformContext!;
    const db = getDb();
    const batchId = req.query.batchId ? String(req.query.batchId).trim() : '';
    const rows = db
      .prepare(
        `SELECT * FROM selection_participants
         ${batchId ? 'WHERE selection_batch_id = ?' : ''}
         ORDER BY COALESCE(rank_position, 999999) ASC, created_at DESC LIMIT 200`
      )
      .all(...(batchId ? [batchId] : [])) as Array<Record<string, unknown>>;
    const items = rows.map((r) => ({
      id: r.id,
      selectionBatchId: r.selection_batch_id,
      externalApplicationId: r.external_application_id,
      externalParticipantId: r.external_participant_id,
      registrationNumber: r.registration_number,
      fullName: r.full_name,
      provinceCode: r.province_code,
      currentStage: r.current_stage,
      finalScore: r.final_score,
      rankPosition: r.rank_position,
      finalStatus: r.final_status,
      approvalStatus: r.approval_status,
      stageResults: getLatestStageMapForParticipant(db, String(r.id)),
    }));
    sendPlatformEnvelope(req, res, { participants: items, total: items.length }, { tenant: ctx.tenantSlug });
  });

  app.post('/api/v1/platform/selection/participants', authenticatePlatformGateway('selection:write'), (req, res) => {
    const ctx = (req as PlatformGatewayReq).platformContext!;
    const db = getDb();
    const b = req.body ?? {};
    const selectionBatchId = String(b.selectionBatchId || '').trim();
    const externalApplicationId = String(b.externalApplicationId || '').trim();
    const externalParticipantId = String(b.externalParticipantId || externalApplicationId).trim();
    const registrationNumber = String(b.registrationNumber || `REG-${externalApplicationId.slice(0, 8).toUpperCase()}`).trim();
    const fullName = String(b.fullName || '').trim();
    const email = String(b.email || '').trim().toLowerCase();
    const provinceCode = b.provinceCode ? String(b.provinceCode).trim().toUpperCase() : null;

    if (!selectionBatchId || !externalApplicationId || !fullName || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      res.status(422).json({
        success: false,
        error: { code: 'VALIDATION_ERROR', message: 'selectionBatchId, externalApplicationId, fullName, dan email valid wajib diisi.' },
      });
      return;
    }

    const batch = db.prepare('SELECT id FROM selection_batches WHERE id = ? OR code = ? LIMIT 1').get(selectionBatchId, selectionBatchId) as
      | { id: string }
      | undefined;
    if (!batch) {
      res.status(404).json({ success: false, error: { code: 'BATCH_NOT_FOUND', message: 'Batch seleksi tidak ditemukan.' } });
      return;
    }

    const conflicts: string[] = [];
    if (provinceCode && !PROVINCE_BY_CODE.has(provinceCode)) {
      conflicts.push(`Kode provinsi '${provinceCode}' tidak valid.`);
    }
    const existingPers = db.prepare('SELECT member_number FROM personnel WHERE LOWER(email) = LOWER(?) LIMIT 1').get(email) as
      | { member_number: string }
      | undefined;
    if (existingPers) {
      conflicts.push(`Email sudah terdaftar di personalia (${existingPers.member_number}).`);
    }

    const now = new Date().toISOString();
    const existingPart = db
      .prepare('SELECT id FROM selection_participants WHERE selection_batch_id = ? AND external_application_id = ? LIMIT 1')
      .get(batch.id, externalApplicationId) as { id: string } | undefined;

    const participantId = existingPart?.id || `selp-${crypto.randomUUID().slice(0, 12)}`;
    if (existingPart) {
      db.prepare(
        `UPDATE selection_participants
         SET external_participant_id = ?, registration_number = ?, full_name = ?, email = ?, province_code = ?, regency = ?, school_name = ?, conflict_flag = ?, conflict_reason = ?, metadata_json = ?, updated_at = ?
         WHERE id = ?`
      ).run(
        externalParticipantId,
        registrationNumber,
        fullName,
        email,
        provinceCode,
        String(b.regency || ''),
        String(b.schoolName || ''),
        conflicts.length > 0 ? 1 : 0,
        conflicts.join('; '),
        JSON.stringify(b.metadata || {}),
        now,
        participantId
      );
    } else {
      db.prepare(
        `INSERT INTO selection_participants (id, selection_batch_id, external_application_id, external_participant_id, registration_number, full_name, email, province_code, regency, school_name, current_stage, final_status, conflict_flag, conflict_reason, approval_status, source_tenant_id, metadata_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'administrasi', 'proses', ?, ?, 'menunggu', ?, ?, ?, ?)`
      ).run(
        participantId,
        batch.id,
        externalApplicationId,
        externalParticipantId,
        registrationNumber,
        fullName,
        email,
        provinceCode,
        String(b.regency || ''),
        String(b.schoolName || ''),
        conflicts.length > 0 ? 1 : 0,
        conflicts.join('; '),
        ctx.tenantId,
        JSON.stringify(b.metadata || {}),
        now,
        now
      );
    }

    recordPlatformAudit(db, `key:${ctx.keyPrefix}`, 'UPSERT_SELECTION_PARTICIPANT', 'selection_participants', participantId, `batch=${batch.id}`, ctx.integrationId);
    sendPlatformEnvelope(
      req,
      res,
      {
        participantId,
        selectionBatchId: batch.id,
        registrationNumber,
        conflictFlag: conflicts.length > 0,
        conflictReason: conflicts.join('; '),
      },
      { tenant: ctx.tenantSlug },
      existingPart ? 200 : 201
    );
  });

  app.post('/api/v1/platform/selection/stages/:stageKey/results', authenticatePlatformGateway('selection:write'), (req, res) => {
    const ctx = (req as PlatformGatewayReq).platformContext!;
    const db = getDb();
    const stageKey = String(req.params.stageKey || '').trim().toLowerCase() as SelectionStageKey;
    if (!(SELECTION_STAGES as readonly string[]).includes(stageKey)) {
      res.status(422).json({
        success: false,
        error: { code: 'INVALID_STAGE', message: `Tahap harus salah satu dari: ${SELECTION_STAGES.join(', ')}.` },
      });
      return;
    }

    const b = req.body ?? {};
    const participantId = String(b.participantId || '').trim();
    const externalApplicationId = String(b.externalApplicationId || '').trim();
    const selectionBatchId = String(b.selectionBatchId || '').trim();

    const part = participantId
      ? (db.prepare('SELECT * FROM selection_participants WHERE id = ? LIMIT 1').get(participantId) as Record<string, unknown> | undefined)
      : externalApplicationId && selectionBatchId
      ? (db
          .prepare('SELECT * FROM selection_participants WHERE selection_batch_id = ? AND external_application_id = ? LIMIT 1')
          .get(selectionBatchId, externalApplicationId) as Record<string, unknown> | undefined)
      : undefined;

    if (!part) {
      res.status(404).json({ success: false, error: { code: 'PARTICIPANT_NOT_FOUND', message: 'Peserta seleksi tidak ditemukan.' } });
      return;
    }

    const score = clampStageScore(b.score);
    if (score === null) {
      res.status(422).json({ success: false, error: { code: 'INVALID_SCORE', message: 'score harus angka 0 sampai 100.' } });
      return;
    }
    const stageStatus = ['lulus', 'tidak_lulus', 'cadangan', 'revisi', 'belum_dinilai'].includes(String(b.stageStatus))
      ? String(b.stageStatus)
      : score >= 75
      ? 'lulus'
      : 'tidak_lulus';

    const prevVer = db
      .prepare('SELECT COALESCE(MAX(result_version), 0) AS m FROM selection_stage_results WHERE participant_id = ? AND stage_key = ?')
      .get(String(part.id), stageKey) as { m: number };
    const nextVersion = Number(prevVer?.m || 0) + 1;
    const now = new Date().toISOString();
    const resId = `selres-${crypto.randomUUID().slice(0, 12)}`;

    db.prepare(
      `INSERT INTO selection_stage_results (id, selection_batch_id, participant_id, stage_key, stage_status, score, rubric_breakdown_json, notes, evaluator_name, source_system, evidence_ref, result_version, processed_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      resId,
      String(part.selection_batch_id),
      String(part.id),
      stageKey,
      stageStatus,
      score,
      JSON.stringify(b.rubricBreakdown || {}),
      String(b.notes || ''),
      String(b.evaluatorName || `API:${ctx.tenantSlug}`),
      String(b.sourceSystem || ctx.tenantSlug),
      String(b.evidenceRef || ''),
      nextVersion,
      String(b.processedAt || now),
      now,
      now
    );

    const summary = recalculateSelectionBatchScores(db, String(part.selection_batch_id));
    const updatedPart = db.prepare('SELECT final_score, rank_position, final_status FROM selection_participants WHERE id = ?').get(String(part.id)) as Record<string, unknown>;

    recordPlatformAudit(
      db,
      `key:${ctx.keyPrefix}`,
      'SUBMIT_SELECTION_STAGE_RESULT',
      'selection_stage_results',
      resId,
      `stage=${stageKey}; v=${nextVersion}; score=${score}`,
      ctx.integrationId
    );
    sendPlatformEnvelope(
      req,
      res,
      {
        resultId: resId,
        participantId: String(part.id),
        stageKey,
        stageStatus,
        score,
        resultVersion: nextVersion,
        finalScore: updatedPart?.final_score ?? null,
        rankPosition: updatedPart?.rank_position ?? null,
        finalStatus: updatedPart?.final_status ?? 'proses',
        batchSummary: summary,
      },
      { tenant: ctx.tenantSlug },
      201
    );
  });

  app.get('/api/v1/platform/selection/announcements', authenticatePlatformGateway('selection:read'), (req, res) => {
    const ctx = (req as PlatformGatewayReq).platformContext!;
    const db = getDb();
    const rows = db
      .prepare("SELECT * FROM selection_announcements WHERE status = 'terbit' ORDER BY is_pinned DESC, published_at DESC LIMIT 50")
      .all();
    sendPlatformEnvelope(req, res, { announcements: rows }, { tenant: ctx.tenantSlug });
  });

  app.post('/api/v1/platform/selection/announcements', authenticatePlatformGateway('selection:write'), (req, res) => {
    const ctx = (req as PlatformGatewayReq).platformContext!;
    const db = getDb();
    const b = req.body ?? {};
    const title = String(b.title || '').trim();
    if (title.length < 4) {
      res.status(422).json({ success: false, error: { code: 'INVALID_TITLE', message: 'Judul minimal 4 karakter.' } });
      return;
    }
    const category = ['publik', 'batch', 'tahap', 'personal', 'internal'].includes(String(b.category)) ? String(b.category) : 'batch';
    const status = b.publishNow === true ? 'terbit' : 'draft';
    const now = new Date().toISOString();
    const id = `selann-${crypto.randomUUID().slice(0, 10)}`;
    db.prepare(
      `INSERT INTO selection_announcements (id, selection_batch_id, category, stage_key, target_participant_id, title, summary, body, status, is_pinned, published_at, revision_no, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`
    ).run(
      id,
      b.selectionBatchId ? String(b.selectionBatchId) : null,
      category,
      b.stageKey ? String(b.stageKey) : null,
      b.targetParticipantId ? String(b.targetParticipantId) : null,
      title,
      String(b.summary || ''),
      String(b.body || ''),
      status,
      b.isPinned ? 1 : 0,
      status === 'terbit' ? now : null,
      `API:${ctx.tenantSlug}`,
      now,
      now
    );
    sendPlatformEnvelope(req, res, { id, title, category, status }, { tenant: ctx.tenantSlug }, 201);
  });
}
