import crypto from 'node:crypto';
import type { Express, Response } from 'express';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { getDb } from './db';
import {
  type AuthenticatedRequest,
  createNotificationIdempotent,
  hasScopedUserPermission,
  requireAuth,
  requirePermission,
  writeActivityTimeline,
  writeAuditLog,
} from './security';
import { onProposalScheduleUpdated, recordApprovalHistory } from './workflow';
import { sanitizeWinAnsiText } from './docPdfService';
import { PROVINCE_BY_CODE } from '../src/lib/provinces';

export function registerWorkflowAdminRoutes(app: Express): void {
  // ==================== PROPOSAL POST-APPROVAL CHANGE REQUESTS & REALIZATION ====================
  app.get('/api/proposals/:id/change-requests', requireAuth, requirePermission('proposal', 'view'), (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const propId = String(req.params.id);
    const prop = db.prepare('SELECT id, applicant_personnel_id, province_code FROM proposals WHERE id = ?').get(propId) as Record<string, unknown> | undefined;
    if (!prop) {
      res.status(404).json({ error: 'Proposal tidak ditemukan.' });
      return;
    }
    if (user.role === 'duta' && prop.applicant_personnel_id !== user.personnelId && prop.applicant_personnel_id !== user.id) {
      res.status(403).json({ error: 'Akses ditolak.' });
      return;
    }
    if (user.role === 'koordinator_wilayah' && user.provinceCode !== prop.province_code) {
      res.status(403).json({ error: 'Proposal berada di luar provinsi Anda.' });
      return;
    }
    const items = db
      .prepare('SELECT * FROM proposal_change_requests WHERE proposal_id = ? ORDER BY created_at DESC')
      .all(propId) as Record<string, unknown>[];
    res.json({
      changeRequests: items.map((r) => ({
        id: String(r.id),
        proposalId: String(r.proposal_id),
        requestType: String(r.request_type),
        requestedEventDate: r.requested_event_date ? String(r.requested_event_date) : null,
        requestedLocation: r.requested_location ? String(r.requested_location) : null,
        requestedBudgetNotes: String(r.requested_budget_notes || ''),
        reason: String(r.reason),
        supportingFileId: r.supporting_file_id ? String(r.supporting_file_id) : null,
        status: String(r.status),
        requesterUserId: String(r.requester_user_id),
        requesterName: String(r.requester_name),
        decidedBy: r.decided_by ? String(r.decided_by) : null,
        decisionNote: r.decision_note ? String(r.decision_note) : null,
        decidedAt: r.decided_at ? String(r.decided_at) : null,
        createdAt: String(r.created_at),
      })),
    });
  });

  app.post('/api/proposals/:id/change-requests', requireAuth, requirePermission('proposal', 'edit'), (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const propId = String(req.params.id);
    const prop = db.prepare('SELECT * FROM proposals WHERE id = ?').get(propId) as Record<string, unknown> | undefined;
    if (!prop) {
      res.status(404).json({ error: 'Proposal tidak ditemukan.' });
      return;
    }
    if (user.role === 'duta' && prop.applicant_personnel_id !== user.personnelId && prop.applicant_personnel_id !== user.id) {
      res.status(403).json({ error: 'Anda hanya dapat mengajukan perubahan untuk proposal milik sendiri.' });
      return;
    }
    if (String(prop.status) !== 'disetujui') {
      res.status(409).json({ error: 'Mekanisme permohonan perubahan resmi berlaku untuk proposal yang sudah disetujui.' });
      return;
    }
    const b = req.body ?? {};
    const reason = String(b.reason || '').trim();
    if (reason.length < 10) {
      res.status(422).json({ error: 'Alasan permohonan perubahan jadwal/anggaran minimal 10 karakter.' });
      return;
    }
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO proposal_change_requests
       (id, proposal_id, request_type, requested_event_date, requested_location, requested_budget_notes, reason, supporting_file_id, status, requester_user_id, requester_name, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'menunggu', ?, ?, ?)`
    ).run(
      id,
      propId,
      String(b.requestType || 'jadwal_dan_anggaran'),
      b.requestedEventDate ? String(b.requestedEventDate).trim() : null,
      b.requestedLocation ? String(b.requestedLocation).trim() : null,
      String(b.requestedBudgetNotes || '').trim(),
      reason,
      b.supportingFileId ? String(b.supportingFileId) : null,
      user.id,
      user.fullName,
      now
    );

    recordApprovalHistory(db, {
      entityType: 'proposal',
      entityId: propId,
      action: 'change_request',
      fromStatus: String(prop.status),
      toStatus: String(prop.status),
      stageLabel: 'Permohonan Resmi Perubahan Jadwal/Anggaran',
      actor: user,
      note: reason,
    });
    writeAuditLog(db, user, 'CREATE_PROPOSAL_CHANGE_REQUEST', 'proposal', String(prop.reference_number), 'berhasil', reason);
    res.status(201).json({ ok: true, id, status: 'menunggu' });
  });

  app.post('/api/proposals/change-requests/:reqId/decide', requireAuth, requirePermission('proposal', 'review'), (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const reqId = String(req.params.reqId);
    const cr = db.prepare('SELECT * FROM proposal_change_requests WHERE id = ?').get(reqId) as Record<string, unknown> | undefined;
    if (!cr) {
      res.status(404).json({ error: 'Permohonan perubahan tidak ditemukan.' });
      return;
    }
    const prop = db.prepare('SELECT * FROM proposals WHERE id = ?').get(String(cr.proposal_id)) as Record<string, unknown> | undefined;
    if (!prop) {
      res.status(404).json({ error: 'Proposal induk tidak ditemukan.' });
      return;
    }
    if (user.role === 'koordinator_wilayah' && user.provinceCode !== prop.province_code) {
      res.status(403).json({ error: 'Permohonan perubahan berada di luar provinsi Anda.' });
      return;
    }
    if (String(cr.requester_user_id) === user.id && user.role !== 'super_admin') {
      res.status(403).json({ error: 'Pemohon tidak dapat menyetujui permohonan perubahannya sendiri.' });
      return;
    }
    const { decision, note } = req.body ?? {};
    if (!['disetujui', 'ditolak'].includes(String(decision))) {
      res.status(422).json({ error: 'Keputusan harus disetujui atau ditolak.' });
      return;
    }
    const now = new Date().toISOString();
    db.prepare(
      'UPDATE proposal_change_requests SET status = ?, decided_by = ?, decision_note = ?, decided_at = ? WHERE id = ?'
    ).run(String(decision), user.fullName, String(note || ''), now, reqId);

    if (decision === 'disetujui') {
      db.prepare(
        `UPDATE proposals SET
           event_date = COALESCE(?, event_date),
           location = COALESCE(?, location),
           rab_summary = CASE WHEN ? != '' THEN ? ELSE rab_summary END,
           updated_at = ?
         WHERE id = ?`
      ).run(
        cr.requested_event_date ? String(cr.requested_event_date) : null,
        cr.requested_location ? String(cr.requested_location) : null,
        String(cr.requested_budget_notes || ''),
        String(cr.requested_budget_notes || ''),
        now,
        String(prop.id)
      );
      const updated = db.prepare('SELECT * FROM proposals WHERE id = ?').get(String(prop.id)) as Record<string, unknown> | undefined;
      if (updated) onProposalScheduleUpdated(db, updated);
    }

    createNotificationIdempotent(db, {
      userId: String(cr.requester_user_id),
      title: `Permohonan Perubahan Proposal ${String(prop.reference_number)}: ${String(decision)}`,
      message: String(note || cr.reason),
      category: 'proposal',
      targetPath: '/proposal',
      eventKey: `prop_cr:${reqId}:${decision}`,
    });

    writeAuditLog(db, user, 'DECIDE_PROPOSAL_CHANGE_REQUEST', 'proposal', String(prop.reference_number), 'berhasil', `${String(decision)}: ${String(note || '')}`);
    res.json({ ok: true, status: String(decision) });
  });

  app.post('/api/proposals/:id/realization', requireAuth, requirePermission('proposal', 'edit'), (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const propId = String(req.params.id);
    const prop = db.prepare('SELECT * FROM proposals WHERE id = ?').get(propId) as Record<string, unknown> | undefined;
    if (!prop) {
      res.status(404).json({ error: 'Proposal tidak ditemukan.' });
      return;
    }
    if (user.role === 'duta' && prop.applicant_personnel_id !== user.personnelId && prop.applicant_personnel_id !== user.id) {
      res.status(403).json({ error: 'Anda hanya dapat mengisi laporan realisasi untuk proposal milik sendiri.' });
      return;
    }
    if (!['disetujui', 'selesai'].includes(String(prop.status))) {
      res.status(409).json({ error: 'Laporan realisasi hanya tersedia setelah proposal disetujui.' });
      return;
    }
    const b = req.body ?? {};
    const summary = String(b.realizationSummary || '').trim();
    if (summary.length < 15) {
      res.status(422).json({ error: 'Ringkasan realisasi kegiatan wajib diisi minimal 15 karakter.' });
      return;
    }
    const now = new Date().toISOString();
    db.prepare(
      `UPDATE proposals SET
         realization_summary = ?,
         realization_budget_planned = ?,
         realization_budget_actual = ?,
         realization_proof_file_id = COALESCE(?, realization_proof_file_id),
         realization_outcomes = ?,
         realization_submitted_at = ?,
         updated_at = ?
       WHERE id = ?`
    ).run(
      summary,
      Number(b.realizationBudgetPlanned || prop.realization_budget_planned || 0),
      Number(b.realizationBudgetActual || 0),
      b.realizationProofFileId ? String(b.realizationProofFileId) : null,
      String(b.realizationOutcomes || '').trim(),
      now,
      now,
      propId
    );
    writeAuditLog(db, user, 'SUBMIT_PROPOSAL_REALIZATION', 'proposal', String(prop.reference_number), 'berhasil', summary.slice(0, 120));
    res.json({ ok: true, submittedAt: now });
  });

  // ==================== LKL ENHANCEMENTS: RECAP, DRAFT PATCH, COMMENTS, REVISIONS, PDF ====================
  app.get('/api/lkl/recap', requireAuth, requirePermission('lkl', 'view'), (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const provFilter = user.role === 'koordinator_wilayah' && user.provinceCode
      ? user.provinceCode
      : (req.query.provinceCode ? String(req.query.provinceCode) : '');

    const where = provFilter
      ? 'WHERE soft_deleted_at IS NULL AND province_code = ?'
      : 'WHERE soft_deleted_at IS NULL';
    const params = provFilter ? [provFilter] : [];

    const rows = db.prepare(`SELECT province_code, status, participant_count FROM lkl_reports ${where}`).all(...params) as Array<{
      province_code: string;
      status: string;
      participant_count: number;
    }>;

    const byProv = new Map<string, {
      provinceCode: string;
      provinceName: string;
      total: number;
      draft: number;
      inReview: number;
      revisi: number;
      approved: number;
      archived: number;
      rejected: number;
      participants: number;
    }>();

    let totalApproved = 0;
    let totalParticipants = 0;
    for (const r of rows) {
      const code = String(r.province_code || '31');
      if (!byProv.has(code)) {
        byProv.set(code, {
          provinceCode: code,
          provinceName: PROVINCE_BY_CODE.get(code)?.name ?? code,
          total: 0,
          draft: 0,
          inReview: 0,
          revisi: 0,
          approved: 0,
          archived: 0,
          rejected: 0,
          participants: 0,
        });
      }
      const entry = byProv.get(code)!;
      entry.total += 1;
      const st = String(r.status);
      if (st === 'draft') entry.draft += 1;
      else if (st === 'perlu_revisi') entry.revisi += 1;
      else if (st === 'diterima' || st === 'disetujui') {
        entry.approved += 1;
        entry.participants += Number(r.participant_count || 0);
        totalApproved += 1;
        totalParticipants += Number(r.participant_count || 0);
      } else if (st === 'diarsipkan') {
        entry.archived += 1;
        entry.participants += Number(r.participant_count || 0);
        totalParticipants += Number(r.participant_count || 0);
      } else if (st === 'ditolak') entry.rejected += 1;
      else entry.inReview += 1;
    }

    res.json({
      national: {
        totalReports: rows.length,
        approvedReports: totalApproved,
        totalParticipants,
        provincesReporting: byProv.size,
      },
      provinces: [...byProv.values()].sort((a, b) => b.total - a.total),
    });
  });

  app.patch('/api/lkl/:id', requireAuth, requirePermission('lkl', 'edit'), (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const user = req.authUser!;
    const id = String(req.params.id);
    const lkl = db.prepare('SELECT * FROM lkl_reports WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!lkl) {
      res.status(404).json({ error: 'LKL tidak ditemukan.' });
      return;
    }
    if (user.role === 'duta' && lkl.submitter_personnel_id !== user.personnelId && lkl.submitter_personnel_id !== user.id) {
      res.status(403).json({ error: 'Anda hanya dapat mengubah LKL milik sendiri.' });
      return;
    }
    if (user.role === 'koordinator_wilayah' && user.provinceCode !== lkl.province_code) {
      res.status(403).json({ error: 'LKL berada di luar wilayah provinsi Anda.' });
      return;
    }
    if (!['draft', 'perlu_revisi'].includes(String(lkl.status))) {
      res.status(409).json({ error: 'Hanya LKL berstatus draft atau perlu revisi yang dapat diperbarui.' });
      return;
    }
    const b = req.body ?? {};
    const submitNow = Boolean(b.submitNow);
    const nextTitle = String(b.activityName !== undefined ? b.activityName : lkl.activity_name || '').trim();
    const nextSummary = String(b.summary !== undefined ? b.summary : lkl.summary || '').trim();
    if (submitNow && (!nextTitle || !nextSummary)) {
      res.status(422).json({ error: 'Nama kegiatan dan ringkasan wajib diisi sebelum LKL diajukan.' });
      return;
    }
    const now = new Date().toISOString();
    const nextStatus = submitNow
      ? (String(lkl.status) === 'perlu_revisi' ? 'diajukan_kembali' : 'diajukan')
      : String(lkl.status);
    const nextStage = submitNow ? 'pemeriksaan_korwil' : String(lkl.approval_stage || 'draft');

    db.prepare(
      `UPDATE lkl_reports SET
         activity_name = COALESCE(?, activity_name),
         regency = COALESCE(?, regency),
         district = COALESCE(?, district),
         village = COALESCE(?, village),
         venue_name = COALESCE(?, venue_name),
         venue_address = COALESCE(?, venue_address),
         event_date = COALESCE(?, event_date),
         start_time = COALESCE(?, start_time),
         end_time = COALESCE(?, end_time),
         category = COALESCE(?, category),
         participant_count = COALESCE(?, participant_count),
         summary = COALESCE(?, summary),
         outcomes = COALESCE(?, outcomes),
         obstacles = COALESCE(?, obstacles),
         follow_up = COALESCE(?, follow_up),
         impact_summary = COALESCE(?, impact_summary),
         partner_org = COALESCE(?, partner_org),
         achievement_indicators = COALESCE(?, achievement_indicators),
         completeness_checklist_json = COALESCE(?, completeness_checklist_json),
         pdf_file_id = COALESCE(?, pdf_file_id),
         pdf_file_name = COALESCE(?, pdf_file_name),
         photo_file_ids_json = COALESCE(?, photo_file_ids_json),
         status = ?,
         approval_stage = ?,
         updated_at = ?
       WHERE id = ?`
    ).run(
      b.activityName ?? null,
      b.regency ?? null,
      b.district ?? null,
      b.village ?? null,
      b.venueName ?? null,
      b.venueAddress ?? null,
      b.eventDate ?? null,
      b.startTime ?? null,
      b.endTime ?? null,
      b.category ?? null,
      b.participantCount !== undefined ? Number(b.participantCount) : null,
      b.summary ?? null,
      b.outcomes ?? null,
      b.obstacles ?? null,
      b.followUp ?? null,
      b.impactSummary ?? null,
      b.partnerOrg ?? null,
      b.achievementIndicators ?? null,
      b.completenessChecklist ? JSON.stringify(b.completenessChecklist) : null,
      b.pdfFileId ?? null,
      b.pdfFileName ?? null,
      Array.isArray(b.photoFileIds) ? JSON.stringify(b.photoFileIds) : null,
      nextStatus,
      nextStage,
      now,
      id
    );

    if (submitNow) {
      recordApprovalHistory(db, {
        entityType: 'lkl',
        entityId: id,
        action: 'submit',
        fromStatus: String(lkl.status),
        toStatus: nextStatus,
        stageLabel: 'Pengiriman LKL dari Draft',
        actor: user,
        note: nextTitle,
      });
    }

    writeAuditLog(db, user, submitNow ? 'SUBMIT_LKL_FROM_DRAFT' : 'SAVE_LKL_DRAFT', 'lkl', String(lkl.reference_number));
    res.json({ ok: true, status: nextStatus, approvalStage: nextStage });
  });

  app.get('/api/lkl/:id/comments', requireAuth, requirePermission('lkl', 'view'), (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const id = String(req.params.id);
    const lkl = db.prepare('SELECT id, submitter_personnel_id, province_code FROM lkl_reports WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!lkl) {
      res.status(404).json({ error: 'LKL tidak ditemukan.' });
      return;
    }
    const user = req.authUser!;
    if (user.role === 'duta' && lkl.submitter_personnel_id !== user.personnelId && lkl.submitter_personnel_id !== user.id) {
      res.status(403).json({ error: 'Akses ditolak.' });
      return;
    }
    if (user.role === 'koordinator_wilayah' && user.provinceCode !== lkl.province_code) {
      res.status(403).json({ error: 'LKL berada di luar wilayah provinsi Anda.' });
      return;
    }
    const comments = db.prepare('SELECT * FROM lkl_comments WHERE lkl_id = ? ORDER BY created_at ASC').all(id);
    res.json({ comments });
  });

  app.post('/api/lkl/:id/comments', requireAuth, requirePermission('lkl', 'view'), (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const id = String(req.params.id);
    const lkl = db.prepare('SELECT id, reference_number, submitter_personnel_id, province_code FROM lkl_reports WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!lkl) {
      res.status(404).json({ error: 'LKL tidak ditemukan.' });
      return;
    }
    const user = req.authUser!;
    if (user.role === 'duta' && lkl.submitter_personnel_id !== user.personnelId && lkl.submitter_personnel_id !== user.id) {
      res.status(403).json({ error: 'Akses ditolak.' });
      return;
    }
    if (user.role === 'koordinator_wilayah' && user.provinceCode !== lkl.province_code) {
      res.status(403).json({ error: 'LKL berada di luar wilayah provinsi Anda.' });
      return;
    }
    const comment = String(req.body?.comment || '').trim();
    const sectionKey = String(req.body?.sectionKey || 'umum').trim();
    if (!comment) {
      res.status(422).json({ error: 'Isi komentar pemeriksaan wajib diisi.' });
      return;
    }
    const cid = crypto.randomUUID();
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO lkl_comments (id, lkl_id, section_key, author_user_id, author_name, author_role, comment, is_resolved, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)`
    ).run(cid, id, sectionKey, user.id, user.fullName, user.role, comment, now);
    writeAuditLog(db, user, 'ADD_LKL_COMMENT', 'lkl', String(lkl.reference_number), 'berhasil', `[${sectionKey}] ${comment.slice(0, 80)}`);
    res.status(201).json({ ok: true, id: cid });
  });

  app.get('/api/lkl/:id/revisions', requireAuth, requirePermission('lkl', 'view'), (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const id = String(req.params.id);
    const lkl = db.prepare('SELECT id, submitter_personnel_id, province_code FROM lkl_reports WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!lkl) {
      res.status(404).json({ error: 'LKL tidak ditemukan.' });
      return;
    }
    const user = req.authUser!;
    if (user.role === 'duta' && lkl.submitter_personnel_id !== user.personnelId && lkl.submitter_personnel_id !== user.id) {
      res.status(403).json({ error: 'Akses ditolak.' });
      return;
    }
    if (user.role === 'koordinator_wilayah' && user.provinceCode !== lkl.province_code) {
      res.status(403).json({ error: 'Akses ditolak.' });
      return;
    }
    const revisions = db.prepare('SELECT * FROM lkl_revisions WHERE lkl_id = ? ORDER BY version_number DESC').all(id);
    res.json({ revisions });
  });

  app.get('/api/lkl/:id/pdf', requireAuth, requirePermission('lkl', 'view'), async (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const id = String(req.params.id);
    const lkl = db.prepare('SELECT * FROM lkl_reports WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!lkl) {
      res.status(404).json({ error: 'LKL tidak ditemukan.' });
      return;
    }
    const user = req.authUser!;
    if (user.role === 'duta' && lkl.submitter_personnel_id !== user.personnelId && lkl.submitter_personnel_id !== user.id) {
      res.status(403).json({ error: 'Akses ditolak.' });
      return;
    }
    if (user.role === 'koordinator_wilayah' && user.provinceCode !== lkl.province_code) {
      res.status(403).json({ error: 'LKL berada di luar provinsi Anda.' });
      return;
    }

    const pdfDoc = await PDFDocument.create();
    const page = pdfDoc.addPage([595.28, 841.89]);
    const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
    const fontReg = await pdfDoc.embedFont(StandardFonts.Helvetica);
    const navy = rgb(0.04, 0.12, 0.23);

    page.drawRectangle({ x: 0, y: 785, width: 595.28, height: 57, color: navy });
    page.drawText('SATU DPBI — LAPORAN KEGIATAN LAPANGAN (LKL)', { x: 40, y: 814, size: 13, font: fontBold, color: rgb(1, 1, 1) });
    page.drawText(sanitizeWinAnsiText(`Ref: ${String(lkl.reference_number)} · Status: ${String(lkl.status).toUpperCase()}`), {
      x: 40, y: 797, size: 9, font: fontReg, color: rgb(0.92, 0.8, 0.45),
    });

    const provName = PROVINCE_BY_CODE.get(String(lkl.province_code))?.name ?? String(lkl.province_code);
    const rows: Array<[string, string]> = [
      ['Nama Kegiatan', String(lkl.activity_name || '-')],
      ['Pelapor', String(lkl.submitter_name || '-')],
      ['Wilayah', `${provName}${lkl.regency ? ` — ${String(lkl.regency)}` : ''}`],
      ['Tanggal & Jam', `${String(lkl.event_date)} (${String(lkl.start_time)}–${String(lkl.end_time)})`],
      ['Moda & Lokasi', `${String(lkl.activity_mode).toUpperCase()} — ${String(lkl.venue_name || lkl.platform_name || '-')}`],
      ['Jumlah Peserta', `${Number(lkl.participant_count || 0)} orang`],
      ['Mitra Terlibat', String(lkl.partner_org || '-')],
      ['Ringkasan', String(lkl.summary || '-')],
      ['Hasil & Capaian', String(lkl.outcomes || '-')],
      ['Dampak Kegiatan', String(lkl.impact_summary || '-')],
      ['Kendala & Tindak Lanjut', `${String(lkl.obstacles || '-')} | ${String(lkl.follow_up || '-')}`],
    ];

    let y = 755;
    for (const [label, value] of rows) {
      page.drawText(sanitizeWinAnsiText(`${label}:`), { x: 40, y, size: 9.5, font: fontBold, color: navy });
      const cleanVal = sanitizeWinAnsiText(value).slice(0, 260);
      const chunks = cleanVal.match(/.{1,78}(\s|$)/g) ?? [cleanVal];
      let innerY = y;
      for (const ch of chunks.slice(0, 4)) {
        page.drawText(ch.trim(), { x: 165, y: innerY, size: 9.5, font: fontReg, color: rgb(0.15, 0.18, 0.25) });
        innerY -= 13;
      }
      y = Math.min(y - 20, innerY - 6);
      if (y < 70) break;
    }

    const pdfBytes = await pdfDoc.save();
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="LKL-${String(lkl.reference_number).replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf"`);
    res.send(Buffer.from(pdfBytes));
  });
}
