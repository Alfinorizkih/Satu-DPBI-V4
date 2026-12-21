import crypto from 'node:crypto';
import type { Express, Response } from 'express';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { getDb, nextReferenceNumber } from './db';
import {
  type AuthenticatedRequest,
  createNotificationIdempotent,
  requireAuth,
  requirePermission,
  writeActivityTimeline,
  writeAuditLog,
} from './security';
import { sanitizeWinAnsiText } from './docPdfService';
import { PROVINCE_BY_CODE } from '../src/lib/provinces';

export function registerProgramAndCorrespondenceRoutes(app: Express): void {
  // ==================== PUBLIC SHOWCASE: PROGRAMS & ORG STRUCTURE ====================
  app.get('/api/public/programs', (_req, res: Response) => {
    const db = getDb();
    const rows = db
      .prepare('SELECT * FROM flagship_programs WHERE is_public = 1 AND soft_deleted_at IS NULL ORDER BY id ASC')
      .all() as Record<string, unknown>[];

    const programs = rows.map((p) => {
      const pid = String(p.id);
      const lklAgg = db
        .prepare(
          `SELECT COUNT(*) AS lkl_count,
                  COALESCE(SUM(participant_count), 0) AS total_participants,
                  COUNT(DISTINCT province_code) AS prov_count
           FROM lkl_reports
           WHERE program_id = ? AND status = 'diterima'`
        )
        .get(pid) as { lkl_count: number; total_participants: number; prov_count: number };
      const propAgg = db
        .prepare("SELECT COUNT(*) AS prop_count FROM proposals WHERE program_id = ? AND status = 'disetujui'")
        .get(pid) as { prop_count: number };

      return {
        id: pid,
        slug: String(p.slug),
        name: String(p.name),
        tagline: String(p.tagline),
        description: String(p.description),
        objectives: String(p.objectives),
        bidang: String(p.bidang),
        leadName: String(p.lead_name),
        status: String(p.status),
        targetProvinces: Number(p.target_provinces || 38),
        targetParticipants: Number(p.target_participants || 0),
        periodLabel: String(p.period_label || '2026–2027'),
        metrics: {
          approvedProposalsCount: Number(propAgg?.prop_count || 0),
          approvedLklCount: Number(lklAgg?.lkl_count || 0),
          totalParticipants: Number(lklAgg?.total_participants || 0),
          provincesReached: Number(lklAgg?.prov_count || 0),
        },
      };
    });

    res.json({ programs });
  });

  app.get('/api/public/organization', (_req, res: Response) => {
    const db = getDb();
    const rows = db
      .prepare(
        `SELECT id, title, bidang, level, parent_id, category, sort_order, is_vacant, holder_name, status
         FROM organization_positions
         WHERE status = 'aktif'
         ORDER BY sort_order ASC, level ASC, title ASC`
      )
      .all() as Record<string, unknown>[];

    const positions = rows.map((r) => ({
      id: String(r.id),
      title: String(r.title),
      bidang: String(r.bidang),
      level: String(r.level),
      parentId: r.parent_id ? String(r.parent_id) : null,
      category: String(r.category || 'Bidang'),
      sortOrder: Number(r.sort_order || 10),
      isVacant: Boolean(r.is_vacant) || !r.holder_name,
      holderName: r.holder_name ? String(r.holder_name).replace(/\s*\(Simulasi\)\s*$/i, '') : null,
    }));

    res.json({ positions });
  });

  // ==================== FLAGSHIP PROGRAMS COMMAND CENTER ====================
  app.get('/api/programs', requireAuth, requirePermission('program', 'view'), (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const provinceCode = req.query.provinceCode ? String(req.query.provinceCode) : '';
    const batchId = req.query.batchId ? String(req.query.batchId) : '';
    const regency = req.query.regency ? String(req.query.regency).trim() : '';

    const rows = db.prepare('SELECT * FROM flagship_programs WHERE soft_deleted_at IS NULL ORDER BY id ASC').all() as Record<string, unknown>[];
    const programs = rows.map((p) => {
      const pid = String(p.id);
      const pConds = ['program_id = ?'];
      const pParams: string[] = [pid];
      if (provinceCode) {
        pConds.push('province_code = ?');
        pParams.push(provinceCode);
      }
      if (batchId) {
        pConds.push('batch_id = ?');
        pParams.push(batchId);
      }

      const lConds = ['program_id = ?'];
      const lParams: string[] = [pid];
      if (provinceCode) {
        lConds.push('province_code = ?');
        lParams.push(provinceCode);
      }
      if (regency) {
        lConds.push('LOWER(regency) LIKE ?');
        lParams.push(`%${regency.toLowerCase()}%`);
      }

      const propStats = db
        .prepare(
          `SELECT COUNT(*) AS total_c,
                  SUM(CASE WHEN status = 'disetujui' THEN 1 ELSE 0 END) AS ok_c
           FROM proposals WHERE ${pConds.join(' AND ')}`
        )
        .get(...pParams) as { total_c: number; ok_c: number | null };

      const lklStats = db
        .prepare(
          `SELECT COUNT(*) AS total_c,
                  SUM(CASE WHEN status = 'diterima' THEN 1 ELSE 0 END) AS ok_c,
                  COALESCE(SUM(CASE WHEN status = 'diterima' THEN participant_count ELSE 0 END), 0) AS part_c,
                  COUNT(DISTINCT province_code) AS prov_c
           FROM lkl_reports WHERE ${lConds.join(' AND ')}`
        )
        .get(...lParams) as { total_c: number; ok_c: number | null; part_c: number; prov_c: number };

      const tConds = ['program_id = ?'];
      const tParams: string[] = [pid];
      if (provinceCode) {
        tConds.push('province_code = ?');
        tParams.push(provinceCode);
      }
      if (batchId) {
        tConds.push('batch_id = ?');
        tParams.push(batchId);
      }
      const taskStats = db
        .prepare(
          `SELECT COUNT(*) AS total_c,
                  SUM(CASE WHEN status = 'selesai' THEN 1 ELSE 0 END) AS done_c
           FROM tasks WHERE ${tConds.join(' AND ')}`
        )
        .get(...tParams) as { total_c: number; done_c: number | null };

      const evalStats = db
        .prepare('SELECT COUNT(*) AS eval_c, AVG(total_score) AS avg_score FROM evaluations WHERE program_id = ?')
        .get(pid) as { eval_c: number; avg_score: number | null };

      return {
        id: pid,
        slug: String(p.slug),
        name: String(p.name),
        tagline: String(p.tagline),
        description: String(p.description),
        objectives: String(p.objectives),
        bidang: String(p.bidang),
        leadName: String(p.lead_name),
        status: String(p.status),
        targetProvinces: Number(p.target_provinces || 38),
        targetParticipants: Number(p.target_participants || 0),
        periodLabel: String(p.period_label || '2026–2027'),
        isPublic: Boolean(p.is_public),
        progressPercent: Number(p.progress_percent || 0),
        realizationNotes: String(p.realization_notes || ''),
        evaluationReport: String(p.evaluation_report || ''),
        budgetAmount: Number(p.budget_amount || 0),
        resourceNeeds: String(p.resource_needs || ''),
        riskNotes: String(p.risk_notes || ''),
        partnerOrg: String(p.partner_org || ''),
        provinceCode: p.province_code ? String(p.province_code) : null,
        updatedAt: String(p.updated_at),
        metrics: {
          proposalsTotal: Number(propStats?.total_c || 0),
          proposalsApproved: Number(propStats?.ok_c || 0),
          lklTotal: Number(lklStats?.total_c || 0),
          lklApproved: Number(lklStats?.ok_c || 0),
          participantsReached: Number(lklStats?.part_c || 0),
          provincesReached: Number(lklStats?.prov_c || 0),
          tasksTotal: Number(taskStats?.total_c || 0),
          tasksCompleted: Number(taskStats?.done_c || 0),
          evaluationsCount: Number(evalStats?.eval_c || 0),
          avgEvaluationScore: evalStats?.avg_score !== null && evalStats?.avg_score !== undefined ? Math.round(evalStats.avg_score * 10) / 10 : null,
        },
      };
    });

    res.json({ programs });
  });

  app.get('/api/programs/:slug', requireAuth, requirePermission('program', 'view'), (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const slug = String(req.params.slug);
    const p = db.prepare('SELECT * FROM flagship_programs WHERE (slug = ? OR id = ?) AND soft_deleted_at IS NULL').get(slug, slug) as Record<string, unknown> | undefined;
    if (!p) {
      res.status(404).json({ error: 'Program unggulan tidak ditemukan.', code: 404 });
      return;
    }
    const pid = String(p.id);
    const proposals = db
      .prepare('SELECT id, reference_number, title, applicant_name, province_code, event_date, status, estimated_participants FROM proposals WHERE program_id = ? ORDER BY created_at DESC LIMIT 50')
      .all(pid) as Record<string, unknown>[];
    const lklReports = db
      .prepare('SELECT id, reference_number, activity_name, submitter_name, province_code, regency, event_date, participant_count, status FROM lkl_reports WHERE program_id = ? ORDER BY created_at DESC LIMIT 50')
      .all(pid) as Record<string, unknown>[];
    const tasks = db
      .prepare('SELECT id, reference_number, title, priority, status, deadline, assignee_name, province_code FROM tasks WHERE program_id = ? ORDER BY deadline ASC LIMIT 50')
      .all(pid) as Record<string, unknown>[];
    const documents = db
      .prepare('SELECT id, document_number, title, category, version, status, issued_date, file_id FROM documents WHERE program_id = ? ORDER BY issued_date DESC LIMIT 30')
      .all(pid) as Record<string, unknown>[];
    const correspondence = db
      .prepare('SELECT id, reference_number, direction, letter_type, subject, letter_date, status FROM correspondence WHERE program_id = ? ORDER BY created_at DESC LIMIT 30')
      .all(pid) as Record<string, unknown>[];
    const evaluations = db
      .prepare('SELECT id, personnel_name, province_code, evaluator_name, evaluator_type, total_score, coaching_recommendation, created_at FROM evaluations WHERE program_id = ? ORDER BY created_at DESC LIMIT 30')
      .all(pid) as Record<string, unknown>[];

    res.json({
      program: {
        id: pid,
        slug: String(p.slug),
        name: String(p.name),
        tagline: String(p.tagline),
        description: String(p.description),
        objectives: String(p.objectives),
        bidang: String(p.bidang),
        leadName: String(p.lead_name),
        status: String(p.status),
        targetProvinces: Number(p.target_provinces || 38),
        targetParticipants: Number(p.target_participants || 0),
        periodLabel: String(p.period_label || '2026–2027'),
        isPublic: Boolean(p.is_public),
        updatedAt: String(p.updated_at),
      },
      proposals: proposals.map((x) => ({
        ...x,
        provinceName: PROVINCE_BY_CODE.get(String(x.province_code))?.name ?? String(x.province_code),
      })),
      lklReports: lklReports.map((x) => ({
        ...x,
        provinceName: PROVINCE_BY_CODE.get(String(x.province_code))?.name ?? String(x.province_code),
      })),
      tasks,
      documents,
      correspondence,
      evaluations,
    });
  });

  app.patch('/api/programs/:id', requireAuth, requirePermission('program', 'edit'), (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const id = String(req.params.id);
    const existing = db.prepare('SELECT * FROM flagship_programs WHERE id = ? OR slug = ?').get(id, id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Program unggulan tidak ditemukan.', code: 404 });
      return;
    }
    const b = req.body ?? {};
    const now = new Date().toISOString();
    db.prepare(
      `UPDATE flagship_programs SET
        name = COALESCE(?, name),
        tagline = COALESCE(?, tagline),
        description = COALESCE(?, description),
        objectives = COALESCE(?, objectives),
        bidang = COALESCE(?, bidang),
        lead_name = COALESCE(?, lead_name),
        status = COALESCE(?, status),
        target_provinces = COALESCE(?, target_provinces),
        target_participants = COALESCE(?, target_participants),
        period_label = COALESCE(?, period_label),
        is_public = COALESCE(?, is_public),
        updated_at = ?
       WHERE id = ?`
    ).run(
      b.name ?? null,
      b.tagline ?? null,
      b.description ?? null,
      b.objectives ?? null,
      b.bidang ?? null,
      b.leadName ?? null,
      b.status ?? null,
      b.targetProvinces !== undefined ? Number(b.targetProvinces) : null,
      b.targetParticipants !== undefined ? Number(b.targetParticipants) : null,
      b.periodLabel ?? null,
      b.isPublic !== undefined ? (b.isPublic ? 1 : 0) : null,
      now,
      String(existing.id)
    );
    writeAuditLog(db, req.authUser!, 'UPDATE_FLAGSHIP_PROGRAM', 'flagship_program', String(existing.id), 'berhasil', String(b.name || existing.name));
    res.json({ ok: true });
  });

  app.post('/api/programs', requireAuth, requirePermission('program', 'create'), (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const b = req.body ?? {};
    const name = String(b.name || '').trim();
    const description = String(b.description || '').trim();
    if (!name || !description) {
      res.status(422).json({ error: 'Nama program kerja dan latar belakang/deskripsi wajib diisi.' });
      return;
    }
    const id = `prg-${crypto.randomUUID().slice(0, 8)}`;
    const baseSlug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64) || id;
    const slug = db.prepare('SELECT id FROM flagship_programs WHERE slug = ?').get(baseSlug) ? `${baseSlug}-${id.slice(-4)}` : baseSlug;
    const now = new Date().toISOString();
    const initialStatus = ['super_admin', 'wakil_super_admin'].includes(user.role) && b.publishDirect
      ? 'disetujui'
      : (b.saveAsDraft ? 'draft' : 'diajukan');

    db.prepare(
      `INSERT INTO flagship_programs (
         id, slug, name, tagline, description, objectives, bidang, lead_name, status,
         target_provinces, target_participants, period_label, is_public,
         progress_percent, realization_notes, evaluation_report, evidence_file_ids_json,
         budget_amount, resource_needs, risk_notes, partner_org, province_code, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, '', '', '[]', ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      slug,
      name,
      String(b.tagline || name).trim(),
      description,
      String(b.objectives || '').trim(),
      String(b.bidang || 'Bidang Program & Operasional'),
      String(b.leadName || user.fullName),
      initialStatus,
      Number(b.targetProvinces || (user.role === 'koordinator_wilayah' ? 1 : 38)),
      Number(b.targetParticipants || 100),
      String(b.periodLabel || '2026–2027'),
      Boolean(b.isPublic) && ['super_admin', 'wakil_super_admin', 'sekretariat_nasional'].includes(user.role) ? 1 : 0,
      Number(b.budgetAmount || 0),
      String(b.resourceNeeds || ''),
      String(b.riskNotes || ''),
      String(b.partnerOrg || ''),
      user.role === 'koordinator_wilayah' ? (user.provinceCode || null) : (b.provinceCode ? String(b.provinceCode) : null),
      now
    );

    writeAuditLog(db, user, 'CREATE_PROGRAM', 'flagship_program', id, 'berhasil', `${name} (${initialStatus})`);
    res.status(201).json({ ok: true, id, slug, status: initialStatus });
  });

  app.patch('/api/programs/:id/evaluation', requireAuth, requirePermission('program', 'edit'), (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const id = String(req.params.id);
    const existing = db.prepare('SELECT * FROM flagship_programs WHERE id = ? OR slug = ?').get(id, id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Program kerja tidak ditemukan.' });
      return;
    }
    const b = req.body ?? {};
    const nextProgress = b.progressPercent !== undefined ? Math.max(0, Math.min(100, Number(b.progressPercent))) : null;
    const allowedStatuses = ['draft', 'diajukan', 'ditinjau', 'revisi', 'disetujui', 'berjalan', 'aktif', 'selesai'];
    const nextStatus = b.status && allowedStatuses.includes(String(b.status)) ? String(b.status) : null;
    const now = new Date().toISOString();

    db.prepare(
      `UPDATE flagship_programs SET
         progress_percent = COALESCE(?, progress_percent),
         realization_notes = COALESCE(?, realization_notes),
         evaluation_report = COALESCE(?, evaluation_report),
         evidence_file_ids_json = COALESCE(?, evidence_file_ids_json),
         status = COALESCE(?, status),
         updated_at = ?
       WHERE id = ?`
    ).run(
      nextProgress,
      b.realizationNotes !== undefined ? String(b.realizationNotes) : null,
      b.evaluationReport !== undefined ? String(b.evaluationReport) : null,
      Array.isArray(b.evidenceFileIds) ? JSON.stringify(b.evidenceFileIds) : null,
      nextStatus,
      now,
      String(existing.id)
    );

    writeAuditLog(db, user, 'UPDATE_PROGRAM_EVALUATION', 'flagship_program', String(existing.id), 'berhasil', `Progress: ${nextProgress ?? existing.progress_percent}% · Status: ${nextStatus || existing.status}`);
    res.json({ ok: true, id: String(existing.id), status: nextStatus || String(existing.status), progressPercent: nextProgress ?? Number(existing.progress_percent || 0) });
  });

  app.delete('/api/programs/:id', requireAuth, requirePermission('program', 'edit'), (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (!['super_admin', 'wakil_super_admin', 'sekretariat_nasional', 'pengurus_nasional'].includes(user.role)) {
      res.status(403).json({ error: 'Anda tidak memiliki izin menghapus program kerja.', code: 403 });
      return;
    }
    const db = getDb();
    const id = String(req.params.id);
    const existing = db
      .prepare('SELECT id, name, soft_deleted_at FROM flagship_programs WHERE (id = ? OR slug = ?) LIMIT 1')
      .get(id, id) as { id: string; name: string; soft_deleted_at: string | null } | undefined;
    if (!existing || existing.soft_deleted_at) {
      res.status(404).json({ error: 'Program kerja tidak ditemukan.' });
      return;
    }
    const now = new Date().toISOString();
    const reason = String((req.body ?? {}).reason || 'Dipindahkan ke Pusat Sampah oleh pengelola program.').trim();
    db.prepare(
      'UPDATE flagship_programs SET soft_deleted_at = ?, soft_deleted_by = ?, soft_deleted_reason = ?, updated_at = ? WHERE id = ?'
    ).run(now, user.fullName, reason.slice(0, 240), now, existing.id);
    writeAuditLog(db, user, 'SOFT_DELETE_PROGRAM', 'program_kerja', existing.id, 'berhasil', `${existing.name} (${reason})`);
    res.json({ ok: true, softDeletedAt: now });
  });

  // ==================== PERSURATAN & DISPOSISI DIGITAL ====================
  app.get('/api/correspondence', requireAuth, requirePermission('persuratan', 'view'), (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const direction = req.query.direction ? String(req.query.direction) : '';
    const status = req.query.status ? String(req.query.status) : '';
    const provinceCode = req.query.provinceCode ? String(req.query.provinceCode) : '';

    const conds: string[] = ['soft_deleted_at IS NULL'];
    const params: string[] = [];
    if (direction) {
      conds.push('direction = ?');
      params.push(direction);
    }
    if (status) {
      conds.push('status = ?');
      params.push(status);
    }
    if (user.role === 'koordinator_wilayah' && user.provinceCode) {
      conds.push('(province_code = ? OR province_code IS NULL OR id IN (SELECT correspondence_id FROM correspondence_dispositions WHERE to_user_id = ?))');
      params.push(user.provinceCode, user.id);
    } else if (user.role === 'duta' || user.role === 'alumni') {
      conds.push('(created_by = ? OR id IN (SELECT correspondence_id FROM correspondence_dispositions WHERE to_user_id = ?))');
      params.push(user.id, user.id);
    } else if (provinceCode) {
      conds.push('province_code = ?');
      params.push(provinceCode);
    }

    const whereSql = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
    const rows = db
      .prepare(`SELECT * FROM correspondence ${whereSql} ORDER BY created_at DESC LIMIT 120`)
      .all(...params) as Record<string, unknown>[];

    const letters = rows.map((r) => {
      const disps = db
        .prepare('SELECT * FROM correspondence_dispositions WHERE correspondence_id = ? ORDER BY created_at DESC')
        .all(String(r.id)) as Record<string, unknown>[];
      const provCode = r.province_code ? String(r.province_code) : null;
      return {
        id: String(r.id),
        referenceNumber: String(r.reference_number),
        direction: String(r.direction) as 'masuk' | 'keluar',
        letterType: String(r.letter_type),
        subject: String(r.subject),
        senderName: String(r.sender_name),
        recipientName: String(r.recipient_name),
        letterDate: String(r.letter_date),
        receivedDate: r.received_date ? String(r.received_date) : null,
        provinceCode: provCode,
        provinceName: provCode ? PROVINCE_BY_CODE.get(provCode)?.name ?? provCode : 'Nasional',
        programId: r.program_id ? String(r.program_id) : null,
        urgency: String(r.urgency),
        status: String(r.status),
        fileId: r.file_id ? String(r.file_id) : null,
        fileName: r.file_name ? String(r.file_name) : null,
        summary: String(r.summary || ''),
        createdBy: String(r.created_by),
        createdByName: String(r.created_by_name),
        createdAt: String(r.created_at),
        dispositions: disps.map((d) => ({
          id: String(d.id),
          correspondenceId: String(d.correspondence_id),
          fromUserId: String(d.from_user_id),
          fromUserName: String(d.from_user_name),
          toUserId: d.to_user_id ? String(d.to_user_id) : null,
          toUserName: String(d.to_user_name),
          instruction: String(d.instruction),
          dueDate: d.due_date ? String(d.due_date) : null,
          status: String(d.status),
          responseNote: d.response_note ? String(d.response_note) : null,
          createdAt: String(d.created_at),
          completedAt: d.completed_at ? String(d.completed_at) : null,
        })),
      };
    });

    const users = db
      .prepare("SELECT id, full_name, role, province_code FROM users WHERE account_status = 'aktif' ORDER BY full_name ASC")
      .all() as Record<string, unknown>[];
    const programs = db.prepare('SELECT id, name, slug FROM flagship_programs ORDER BY id ASC').all();

    res.json({
      letters,
      recipients: users.map((u) => ({
        id: String(u.id),
        fullName: String(u.full_name),
        role: String(u.role),
        provinceCode: u.province_code ? String(u.province_code) : null,
      })),
      programs,
    });
  });

  app.post('/api/correspondence', requireAuth, requirePermission('persuratan', 'create'), (req: AuthenticatedRequest, res: Response) => {
    const b = req.body ?? {};
    if (!b.subject || !b.senderName || !b.recipientName || !b.letterType) {
      res.status(422).json({ error: 'Jenis surat, perihal, pengirim, dan penerima wajib diisi.' });
      return;
    }
    const db = getDb();
    const user = req.authUser!;
    const provCode = b.provinceCode ? String(b.provinceCode) : user.role === 'koordinator_wilayah' ? user.provinceCode : null;
    if (user.role === 'koordinator_wilayah' && user.provinceCode && provCode && provCode !== user.provinceCode) {
      res.status(403).json({ error: 'Koordinator hanya dapat mencatat surat pada provinsinya sendiri atau surat nasional.' });
      return;
    }
    const id = crypto.randomUUID();
    const refNo = nextReferenceNumber(db, 'SURAT');
    const now = new Date().toISOString();
    const direction = b.direction === 'masuk' ? 'masuk' : 'keluar';

    db.prepare(
      `INSERT INTO correspondence
       (id, reference_number, direction, letter_type, subject, sender_name, recipient_name, letter_date, received_date, province_code, program_id, urgency, status, file_id, file_name, summary, created_by, created_by_name, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      refNo,
      direction,
      String(b.letterType),
      String(b.subject).trim(),
      String(b.senderName).trim(),
      String(b.recipientName).trim(),
      String(b.letterDate || now.slice(0, 10)),
      b.receivedDate ? String(b.receivedDate) : direction === 'masuk' ? now.slice(0, 10) : null,
      provCode,
      b.programId ? String(b.programId) : null,
      ['biasa', 'segera', 'sangat_segera'].includes(String(b.urgency)) ? String(b.urgency) : 'biasa',
      direction === 'masuk' ? 'baru' : 'terkirim',
      b.fileId ? String(b.fileId) : null,
      b.fileName ? String(b.fileName) : null,
      String(b.summary || ''),
      user.id,
      user.fullName,
      now
    );

    writeAuditLog(db, user, 'CREATE_CORRESPONDENCE', 'correspondence', refNo, 'berhasil', `${direction}: ${String(b.subject)}`);
    writeActivityTimeline(
      db,
      'Persuratan',
      `Surat ${direction === 'masuk' ? 'Masuk' : 'Keluar'} ${refNo}`,
      `${String(b.subject)} (${String(b.letterType)}) dicatat oleh ${user.fullName}.`,
      user.fullName,
      provCode,
      null,
      '/persuratan'
    );

    res.status(201).json({ ok: true, id, referenceNumber: refNo });
  });

  app.get('/api/correspondence/:id', requireAuth, requirePermission('persuratan', 'view'), (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const id = String(req.params.id);
    const r = db.prepare('SELECT * FROM correspondence WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!r) {
      res.status(404).json({ error: 'Data surat tidak ditemukan.', code: 404 });
      return;
    }
    const dispositions = db
      .prepare('SELECT * FROM correspondence_dispositions WHERE correspondence_id = ? ORDER BY created_at DESC')
      .all(id);
    res.json({ letter: r, dispositions });
  });

  app.post('/api/correspondence/:id/dispose', requireAuth, requirePermission('persuratan', 'edit'), (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const corrId = String(req.params.id);
    const letter = db.prepare('SELECT * FROM correspondence WHERE id = ?').get(corrId) as Record<string, unknown> | undefined;
    if (!letter) {
      res.status(404).json({ error: 'Surat tidak ditemukan.', code: 404 });
      return;
    }
    const { toUserId, toUserName, instruction, dueDate } = req.body ?? {};
    if (!String(instruction || '').trim() || (!toUserId && !String(toUserName || '').trim())) {
      res.status(422).json({ error: 'Penerima disposisi dan instruksi tindak lanjut wajib diisi.' });
      return;
    }
    let targetName = String(toUserName || '').trim();
    if (toUserId) {
      const u = db.prepare('SELECT full_name FROM users WHERE id = ?').get(String(toUserId)) as { full_name: string } | undefined;
      if (u) targetName = u.full_name;
    }
    const dispId = crypto.randomUUID();
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO correspondence_dispositions
       (id, correspondence_id, from_user_id, from_user_name, to_user_id, to_user_name, instruction, due_date, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'belum_dibaca', ?)`
    ).run(
      dispId,
      corrId,
      user.id,
      user.fullName,
      toUserId ? String(toUserId) : null,
      targetName,
      String(instruction).trim(),
      dueDate ? String(dueDate) : null,
      now
    );

    db.prepare("UPDATE correspondence SET status = 'didisposisikan' WHERE id = ?").run(corrId);

    if (toUserId) {
      createNotificationIdempotent(db, {
        userId: String(toUserId),
        title: `Disposisi Surat ${String(letter.reference_number)}`,
        message: `${String(letter.subject)} — Instruksi: ${String(instruction).trim()}`,
        category: 'persuratan',
        targetPath: '/persuratan',
        eventKey: `corr_disp_${dispId}`,
      });
    }

    writeAuditLog(db, user, 'DISPOSE_CORRESPONDENCE', 'correspondence', String(letter.reference_number), 'berhasil', `Ke: ${targetName}`);
    res.status(201).json({ ok: true, id: dispId });
  });

  app.patch('/api/correspondence/dispositions/:dispId', requireAuth, requirePermission('persuratan', 'view'), (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const dispId = String(req.params.dispId);
    const disp = db.prepare('SELECT * FROM correspondence_dispositions WHERE id = ?').get(dispId) as Record<string, unknown> | undefined;
    if (!disp) {
      res.status(404).json({ error: 'Disposisi tidak ditemukan.', code: 404 });
      return;
    }
    const isAdminOrSek = ['super_admin', 'wakil_super_admin', 'sekretariat_nasional', 'penanggung_jawab'].includes(user.role);
    if (!isAdminOrSek && disp.to_user_id !== user.id && disp.from_user_id !== user.id) {
      res.status(403).json({ error: 'Anda tidak berwenang memperbarui status disposisi ini.', code: 403 });
      return;
    }
    const { status, responseNote } = req.body ?? {};
    if (!['belum_dibaca', 'dibaca', 'ditindaklanjuti', 'selesai'].includes(String(status))) {
      res.status(422).json({ error: 'Status disposisi tidak valid.' });
      return;
    }
    const now = new Date().toISOString();
    db.prepare(
      `UPDATE correspondence_dispositions
       SET status = ?, response_note = COALESCE(?, response_note), completed_at = ?
       WHERE id = ?`
    ).run(String(status), responseNote ? String(responseNote) : null, status === 'selesai' ? now : null, dispId);

    if (status === 'selesai') {
      const pending = db
        .prepare("SELECT COUNT(*) AS c FROM correspondence_dispositions WHERE correspondence_id = ? AND status != 'selesai'")
        .get(String(disp.correspondence_id)) as { c: number };
      if (Number(pending.c) === 0) {
        db.prepare("UPDATE correspondence SET status = 'selesai' WHERE id = ?").run(String(disp.correspondence_id));
      }
    }

    writeAuditLog(db, user, 'UPDATE_DISPOSITION', 'correspondence_disposition', dispId, 'berhasil', String(status));
    res.json({ ok: true });
  });

  app.get('/api/correspondence/:id/pdf', requireAuth, requirePermission('persuratan', 'download'), async (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const id = String(req.params.id);
    const letter = db.prepare('SELECT * FROM correspondence WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!letter) {
      res.status(404).json({ error: 'Surat tidak ditemukan.' });
      return;
    }
    const pdfDoc = await PDFDocument.create();
    const page = pdfDoc.addPage([595.28, 841.89]);
    const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
    const fontReg = await pdfDoc.embedFont(StandardFonts.Helvetica);
    const navy = rgb(0.04, 0.12, 0.23);

    page.drawRectangle({ x: 0, y: 785, width: 595.28, height: 57, color: navy });
    page.drawText('DUTA PELAJAR BERBUDAYA INDONESIA (SATU DPBI)', { x: 40, y: 814, size: 13, font: fontBold, color: rgb(1, 1, 1) });
    page.drawText(sanitizeWinAnsiText(`Naskah Persuratan Resmi · Nomor: ${String(letter.reference_number)}`), {
      x: 40, y: 797, size: 9, font: fontReg, color: rgb(0.92, 0.8, 0.45),
    });

    const lines: Array<[string, string]> = [
      ['Nomor Surat', String(letter.reference_number)],
      ['Jenis Surat', String(letter.letter_type)],
      ['Arah', String(letter.direction).toUpperCase()],
      ['Tanggal Surat', String(letter.letter_date)],
      ['Pengirim', String(letter.sender_name)],
      ['Penerima', String(letter.recipient_name)],
      ['Perihal', String(letter.subject)],
      ['Status', String(letter.status).toUpperCase()],
    ];
    let y = 748;
    for (const [k, v] of lines) {
      page.drawText(sanitizeWinAnsiText(`${k}:`), { x: 42, y, size: 10, font: fontBold, color: navy });
      page.drawText(sanitizeWinAnsiText(v).slice(0, 82), { x: 155, y, size: 10, font: fontReg, color: rgb(0.15, 0.2, 0.28) });
      y -= 20;
    }

    page.drawLine({ start: { x: 42, y: y - 4 }, end: { x: 553, y: y - 4 }, thickness: 0.7, color: rgb(0.8, 0.84, 0.9) });
    y -= 24;
    const summaryText = sanitizeWinAnsiText(String(letter.summary || 'Naskah surat tercatat secara sah di dalam arsip persuratan SATU DPBI.'));
    for (const chunk of summaryText.match(/.{1,82}(\s|$)/g) ?? [summaryText]) {
      if (y < 90) break;
      page.drawText(chunk.trim(), { x: 42, y, size: 10, font: fontReg, color: rgb(0.15, 0.18, 0.25) });
      y -= 15;
    }

    const pdfBytes = await pdfDoc.save();
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="Surat-${String(letter.reference_number).replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf"`);
    res.send(Buffer.from(pdfBytes));
  });

  app.post('/api/correspondence/:id/archive', requireAuth, requirePermission('persuratan', 'edit'), (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const id = String(req.params.id);
    const letter = db.prepare('SELECT * FROM correspondence WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!letter) {
      res.status(404).json({ error: 'Surat tidak ditemukan.' });
      return;
    }
    const now = new Date().toISOString();
    db.prepare("UPDATE correspondence SET status = 'diarsipkan', archived_at = ?, archived_by = ? WHERE id = ?").run(now, user.fullName, id);
    db.prepare(
      `INSERT OR IGNORE INTO archive_records (id, title, doc_type, category, province_code, batch_id, status, issued_date, reference_code, archived_by, archived_at)
       VALUES (?, ?, 'Persuratan Resmi', ?, ?, NULL, 'diarsipkan', ?, ?, ?, ?)`
    ).run(
      `arc-corr-${id}`,
      String(letter.subject),
      String(letter.letter_type),
      letter.province_code ? String(letter.province_code) : null,
      String(letter.letter_date),
      String(letter.reference_number),
      user.fullName,
      now
    );
    writeAuditLog(db, user, 'ARCHIVE_CORRESPONDENCE', 'correspondence', String(letter.reference_number), 'berhasil', String(letter.subject));
    res.json({ ok: true, status: 'diarsipkan', archivedAt: now });
  });
}
