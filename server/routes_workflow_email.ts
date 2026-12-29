import crypto from 'node:crypto';
import path from 'node:path';
import type { Express } from 'express';
import { assignPersonnelMemberCode, getDb, IS_DEMO_MODE, nextReferenceNumber } from './db';
import {
  AuthenticatedRequest,
  canAccessStoredFile,
  checkGenericThrottle,
  createNotificationIdempotent,
  hasScopedUserPermission,
  requireAuth,
  requirePermission,
  sha256,
  writeActivityTimeline,
  writeAuditLog,
} from './security';
import { computeObjectDiff, onLklApproved, onProposalApproved, recordApprovalHistory } from './workflow';
import {
  deleteEmailCampaign,
  executeEmailCampaign,
  exportCampaignLogsCsv,
  getEmailRuntimeStatus,
  getEmailSchedulerStatus,
  getInactiveReminderOverview,
  processQueuedCampaignChunk,
  rescheduleEmailCampaign,
  resolveEmailAttachmentsForOwner,
  resolveEmailAudience,
  resolvePromoAudienceWithOptOut,
  retryCampaignFailedLogs,
  runEmailSchedulerTick,
  runInactiveLoginReminderSweep,
  sanitizeEmailHtmlFragment,
  scheduleCampaignQueueTick,
  sendTransactionalEmail,
  updateScheduledCampaign,
  verifySmtpConnection,
} from './email';
import { buildCsvErrorReport, parseEmailRecipientsCsv } from '../src/lib/csvParser';
import { MANDATORY_SECURITY_EMAIL_CODES } from '../src/lib/documentVerify';
import { PROVINCE_BY_CODE } from '../src/lib/provinces';
import { ROLE_LABELS, validateEmailTemplatePlaceholders } from '../src/lib/rbac';
import { SUPPORTED_EMAIL_VARIABLES, validateEmailComposerDraft } from './v500Helpers';
import type { ApprovalQueueItem, RoleCode } from '../src/lib/types';

const BLOCKED_ATTACHMENT_EXTS = new Set([
  '.exe', '.bat', '.cmd', '.sh', '.msi', '.dll', '.js', '.mjs', '.cjs', '.vbs', '.ps1', '.php', '.py', '.rb', '.jar',
]);

function computeDefaultSla(createdAt: string, hours: number): string {
  const base = Date.parse(createdAt);
  if (Number.isNaN(base)) return new Date(Date.now() + hours * 3600000).toISOString();
  return new Date(base + hours * 3600000).toISOString();
}

export function registerWorkflowAndEmailRoutes(app: Express): void {
  // ---------------------------------------------------------------------------
  // PUSAT PERSETUJUAN NASIONAL (NATIONAL APPROVAL CENTER)
  // ---------------------------------------------------------------------------
  app.get(
    '/api/approval-center',
    requireAuth,
    requirePermission('persetujuan', 'view'),
    (req: AuthenticatedRequest, res) => {
      const db = getDb();
      const user = req.authUser!;
      const filterType = String(req.query.type || 'semua');
      const filterStatus = String(req.query.status || 'pending');
      const filterProv = String(req.query.provinceCode || '');
      const nowMs = Date.now();
      const isKorwil = user.role === 'koordinator_wilayah';

      const items: ApprovalQueueItem[] = [];

      // 1. Proposals
      if (filterType === 'semua' || filterType === 'proposal') {
        const pConds: string[] = [];
        const pParams: string[] = [];
        if (filterStatus === 'pending' || filterStatus === 'overdue') {
          pConds.push("status IN ('diajukan', 'pemeriksaan_administrasi', 'pemeriksaan_wilayah', 'menunggu_persetujuan_nasional', 'perlu_revisi')");
        } else if (filterStatus === 'revisi') {
          pConds.push("status IN ('perlu_revisi', 'perlu_kelengkapan')");
        }
        if (isKorwil && user.provinceCode) {
          pConds.push('province_code = ?');
          pParams.push(user.provinceCode);
        } else if (filterProv) {
          pConds.push('province_code = ?');
          pParams.push(filterProv);
        }
        const whereSql = pConds.length ? `WHERE ${pConds.join(' AND ')}` : '';
        const props = db
          .prepare(`SELECT * FROM proposals ${whereSql} ORDER BY created_at DESC LIMIT 100`)
          .all(...pParams) as Record<string, unknown>[];

        for (const p of props) {
          const slaDueAt = p.sla_due_at ? String(p.sla_due_at) : computeDefaultSla(String(p.created_at), 72);
          const isOverdue =
            ['diajukan', 'pemeriksaan_administrasi', 'pemeriksaan_wilayah', 'menunggu_persetujuan_nasional'].includes(
              String(p.status)
            ) && Date.parse(slaDueAt) < nowMs;
          if (filterStatus === 'overdue' && !isOverdue) continue;
          const pCode = String(p.province_code);
          items.push({
            id: String(p.id),
            itemType: 'proposal',
            referenceNumber: String(p.reference_number),
            title: String(p.title),
            applicantName: String(p.applicant_name),
            provinceCode: pCode,
            provinceName: PROVINCE_BY_CODE.get(pCode)?.name ?? pCode,
            status: String(p.status),
            priority: (p.risk_level as 'rendah' | 'sedang' | 'tinggi') || 'sedang',
            assignedReviewerName: p.assigned_approver_role ? String(p.assigned_approver_role) : null,
            escalatedTo: p.escalated_to ? String(p.escalated_to) : null,
            submittedAt: String(p.created_at),
            slaDueAt,
            isOverdue,
            targetPath: `/proposal/${String(p.id)}`,
            summary: `${String(p.category)} • ${String(p.event_date)} • ${String(p.location)}`,
          });
        }
      }

      // 2. LKL Reports
      if (filterType === 'semua' || filterType === 'lkl') {
        const lConds: string[] = [];
        const lParams: string[] = [];
        if (filterStatus === 'pending' || filterStatus === 'overdue') {
          lConds.push("status IN ('diajukan', 'menunggu_pemeriksaan', 'perlu_revisi')");
        } else if (filterStatus === 'revisi') {
          lConds.push("status = 'perlu_revisi'");
        }
        if (isKorwil && user.provinceCode) {
          lConds.push('province_code = ?');
          lParams.push(user.provinceCode);
        } else if (filterProv) {
          lConds.push('province_code = ?');
          lParams.push(filterProv);
        }
        const whereSql = lConds.length ? `WHERE ${lConds.join(' AND ')}` : '';
        const lkls = db
          .prepare(`SELECT * FROM lkl_reports ${whereSql} ORDER BY created_at DESC LIMIT 100`)
          .all(...lParams) as Record<string, unknown>[];

        for (const l of lkls) {
          const slaDueAt = computeDefaultSla(String(l.created_at), 48);
          const isOverdue =
            ['diajukan', 'menunggu_pemeriksaan'].includes(String(l.status)) && Date.parse(slaDueAt) < nowMs;
          if (filterStatus === 'overdue' && !isOverdue) continue;
          const pCode = String(l.province_code);
          items.push({
            id: String(l.id),
            itemType: 'lkl',
            referenceNumber: String(l.reference_number),
            title: String(l.activity_name),
            applicantName: String(l.submitter_name),
            provinceCode: pCode,
            provinceName: PROVINCE_BY_CODE.get(pCode)?.name ?? pCode,
            status: String(l.status),
            priority: 'sedang',
            assignedReviewerName: 'Koordinator Wilayah',
            escalatedTo: null,
            submittedAt: String(l.created_at),
            slaDueAt,
            isOverdue,
            targetPath: `/laporan-kegiatan/${String(l.id)}`,
            summary: [
              String(l.regency || l.platform_name || (l.activity_mode === 'daring' ? 'Daring' : '')).trim(),
              `${Number(l.participant_count)} peserta`,
              String(l.event_date),
            ]
              .filter(Boolean)
              .join(' • '),
          });
        }
      }

      // 3. Coordinator Reports
      if (filterType === 'semua' || filterType === 'coordinator_report') {
        const cConds: string[] = [];
        const cParams: string[] = [];
        if (filterStatus === 'pending' || filterStatus === 'overdue') {
          cConds.push("status IN ('dikirim', 'perlu_revisi')");
        } else if (filterStatus === 'revisi') {
          cConds.push("status = 'perlu_revisi'");
        }
        if (isKorwil && user.provinceCode) {
          cConds.push('province_code = ?');
          cParams.push(user.provinceCode);
        } else if (filterProv) {
          cConds.push('province_code = ?');
          pParamsGuard(cParams, filterProv);
        }
        const whereSql = cConds.length ? `WHERE ${cConds.join(' AND ')}` : '';
        const coords = db
          .prepare(`SELECT * FROM coordinator_reports ${whereSql} ORDER BY created_at DESC LIMIT 100`)
          .all(...cParams) as Record<string, unknown>[];

        for (const c of coords) {
          const createdAt = String(c.created_at);
          const slaDueAt = computeDefaultSla(createdAt, 72);
          const isOverdue = String(c.status) === 'dikirim' && Date.parse(slaDueAt) < nowMs;
          if (filterStatus === 'overdue' && !isOverdue) continue;
          const pCode = String(c.province_code);
          items.push({
            id: String(c.id),
            itemType: 'coordinator_report',
            referenceNumber: String(c.reference_number),
            title: `${String(c.report_type).toUpperCase()} — ${String(c.period_label)}`,
            applicantName: String(c.coordinator_name),
            provinceCode: pCode,
            provinceName: PROVINCE_BY_CODE.get(pCode)?.name ?? pCode,
            status: String(c.status),
            priority: 'sedang',
            assignedReviewerName: 'Sekretariat Nasional',
            escalatedTo: null,
            submittedAt: createdAt,
            slaDueAt,
            isOverdue,
            targetPath: '/laporan-koordinator',
            summary: `${Number(c.lkl_recap_count)} rekap LKL • ${String(c.activities_summary || '').slice(0, 90)}`,
          });
        }
      }

      // 4. Account Requests (National Secretariat / Super Admin / Korwil own province view)
      if (filterType === 'semua' || filterType === 'account_request') {
        const aConds: string[] = [];
        const aParams: string[] = [];
        if (filterStatus === 'pending' || filterStatus === 'overdue') {
          aConds.push("status = 'menunggu'");
        } else if (filterStatus === 'revisi') {
          aConds.push("status = 'perlu_revisi'");
        }
        if (isKorwil && user.provinceCode) {
          aConds.push('province_code = ?');
          aParams.push(user.provinceCode);
        } else if (filterProv) {
          aConds.push('province_code = ?');
          aParams.push(filterProv);
        }
        const whereSql = aConds.length ? `WHERE ${aConds.join(' AND ')}` : '';
        const reqs = db
          .prepare(`SELECT * FROM account_requests ${whereSql} ORDER BY created_at DESC LIMIT 100`)
          .all(...aParams) as Record<string, unknown>[];

        for (const a of reqs) {
          const slaDueAt = computeDefaultSla(String(a.created_at), 48);
          const isOverdue = String(a.status) === 'menunggu' && Date.parse(slaDueAt) < nowMs;
          if (filterStatus === 'overdue' && !isOverdue) continue;
          const pCode = a.province_code ? String(a.province_code) : null;
          items.push({
            id: String(a.id),
            itemType: 'account_request',
            referenceNumber: String(a.reference_number),
            title: `Permintaan Akun: ${String(a.full_name)}`,
            applicantName: String(a.requested_by_name),
            provinceCode: pCode,
            provinceName: pCode ? PROVINCE_BY_CODE.get(pCode)?.name ?? pCode : 'Nasional',
            status: String(a.status),
            priority: 'tinggi',
            assignedReviewerName: 'Sekretariat Nasional / Super Admin',
            escalatedTo: null,
            submittedAt: String(a.created_at),
            slaDueAt,
            isOverdue,
            targetPath: '/personalia',
            summary: `${String(a.email)} • ${String(a.school_name || '')} (${String(a.batch_id || '')})`,
          });
        }
      }

      // 5. Handovers
      if (filterType === 'semua' || filterType === 'handover') {
        const hConds: string[] = [];
        const hParams: string[] = [];
        if (filterStatus === 'pending' || filterStatus === 'overdue') {
          hConds.push("status = 'menunggu_persetujuan'");
        } else if (filterStatus === 'revisi') {
          hConds.push('1 = 0');
        }
        if (isKorwil && user.provinceCode) {
          hConds.push('province_code = ?');
          hParams.push(user.provinceCode);
        } else if (filterProv) {
          hConds.push('province_code = ?');
          hParams.push(filterProv);
        }
        const whereSql = hConds.length ? `WHERE ${hConds.join(' AND ')}` : '';
        const hnds = db
          .prepare(`SELECT * FROM handovers ${whereSql} ORDER BY created_at DESC LIMIT 100`)
          .all(...hParams) as Record<string, unknown>[];

        for (const h of hnds) {
          const slaDueAt = computeDefaultSla(String(h.created_at), 72);
          const isOverdue = String(h.status) === 'menunggu_persetujuan' && Date.parse(slaDueAt) < nowMs;
          if (filterStatus === 'overdue' && !isOverdue) continue;
          const pCode = String(h.province_code);
          items.push({
            id: String(h.id),
            itemType: 'handover',
            referenceNumber: String(h.reference_number),
            title: `Serah Terima Wilayah ${PROVINCE_BY_CODE.get(pCode)?.name ?? pCode}`,
            applicantName: `${String(h.outgoing_coordinator_name)} -> ${String(h.incoming_coordinator_name)}`,
            provinceCode: pCode,
            provinceName: PROVINCE_BY_CODE.get(pCode)?.name ?? pCode,
            status: String(h.status),
            priority: 'tinggi',
            assignedReviewerName: 'Super Admin / Wakil Super Admin',
            escalatedTo: null,
            submittedAt: String(h.created_at),
            slaDueAt,
            isOverdue,
            targetPath: `/wilayah/${pCode}`,
            summary: String(h.notes || 'Berita acara serah terima koordinator wilayah.'),
          });
        }
      }

      items.sort((a, b) => {
        if (a.isOverdue !== b.isOverdue) return a.isOverdue ? -1 : 1;
        return Date.parse(b.submittedAt) - Date.parse(a.submittedAt);
      });

      const summary = {
        totalCount: items.length,
        overdueCount: items.filter((i) => i.isOverdue).length,
        revisionCount: items.filter((i) => i.status === 'perlu_revisi' || i.status === 'perlu_kelengkapan').length,
        byType: {
          proposal: items.filter((i) => i.itemType === 'proposal').length,
          lkl: items.filter((i) => i.itemType === 'lkl').length,
          coordinator_report: items.filter((i) => i.itemType === 'coordinator_report').length,
          account_request: items.filter((i) => i.itemType === 'account_request').length,
          handover: items.filter((i) => i.itemType === 'handover').length,
        },
      };

      const reviewers = db
        .prepare(
          `SELECT id, full_name, role, province_code FROM users
           WHERE account_status = 'aktif'
             AND role IN ('super_admin', 'wakil_super_admin', 'penanggung_jawab', 'pengurus_nasional', 'sekretariat_nasional', 'koordinator_wilayah')
           ORDER BY full_name ASC`
        )
        .all() as Record<string, unknown>[];

      res.json({ items, summary, reviewers });
    }
  );

  app.get(
    '/api/approval-center/:type/:id/history',
    requireAuth,
    requirePermission('persetujuan', 'view'),
    (req: AuthenticatedRequest, res) => {
      const db = getDb();
      const itemType = String(req.params.type);
      const itemId = String(req.params.id);
      const rows = db
        .prepare('SELECT * FROM approval_history WHERE entity_type = ? AND entity_id = ? ORDER BY created_at DESC')
        .all(itemType, itemId) as Record<string, unknown>[];
      res.json({
        history: rows.map((r) => ({
          id: String(r.id),
          entityType: String(r.entity_type),
          entityId: String(r.entity_id),
          action: String(r.action),
          fromStatus: r.from_status ? String(r.from_status) : null,
          toStatus: String(r.to_status),
          stageLabel: String(r.stage_label || ''),
          actorUserId: String(r.actor_user_id),
          actorName: String(r.actor_name),
          actorRole: String(r.actor_role),
          note: String(r.note || ''),
          diff: r.diff_json ? (() => { try { return JSON.parse(String(r.diff_json)); } catch { return null; } })() : null,
          createdAt: String(r.created_at),
        })),
      });
    }
  );

  app.post(
    '/api/approval-center/:type/:id/action',
    requireAuth,
    requirePermission('persetujuan', 'review'),
    async (req: AuthenticatedRequest, res) => {
      const db = getDb();
      const user = req.authUser!;
      const itemType = String(req.params.type);
      const itemId = String(req.params.id);
      const action = String(req.body?.action || '');
      const reason = String(req.body?.reason || '').trim();
      const targetRole = req.body?.targetRole ? (String(req.body.targetRole) as RoleCode) : undefined;
      const escalateTarget = String(req.body?.escalateTo || 'Super Admin & Penanggung Jawab').trim();
      const now = new Date().toISOString();

      const allowedActions = [
        'approve',
        'advance_stage',
        'reject',
        'request_revision',
        'request_completeness',
        'reassign',
        'escalate',
        'cancel',
      ];
      if (!allowedActions.includes(action)) {
        res.status(400).json({ error: 'Aksi persetujuan tidak dikenali.', code: 400 });
        return;
      }

      if (['reject', 'request_revision', 'request_completeness', 'cancel', 'escalate'].includes(action) && reason.length < 5) {
        res.status(400).json({ error: 'Alasan atau catatan wajib diisi minimal 5 karakter untuk tindakan ini.', code: 400 });
        return;
      }

      if (action === 'approve' && !hasScopedUserPermission(user, 'persetujuan', 'approve')) {
        res.status(403).json({ error: 'Peran Anda tidak memiliki kewenangan menyetujui dari Pusat Persetujuan.', code: 403 });
        return;
      }
      if (action === 'reject' && !hasScopedUserPermission(user, 'persetujuan', 'reject')) {
        res.status(403).json({ error: 'Peran Anda tidak memiliki kewenangan menolak dari Pusat Persetujuan.', code: 403 });
        return;
      }

      if (itemType === 'proposal') {
        const prop = db.prepare('SELECT * FROM proposals WHERE id = ?').get(itemId) as Record<string, unknown> | undefined;
        if (!prop) {
          res.status(404).json({ error: 'Proposal tidak ditemukan.', code: 404 });
          return;
        }
        const provCode = String(prop.province_code);
        if (!hasScopedUserPermission(user, 'persetujuan', 'review', provCode)) {
          writeAuditLog(db, user, 'ACCESS_DENIED_IDOR', 'proposal', itemId, 'ditolak', 'Akses pusat persetujuan lintas provinsi.');
          res.status(403).json({ error: 'Akses ditolak: proposal berada di luar cakupan wilayah Anda.', code: 403 });
          return;
        }
        if (['approve', 'reject', 'advance_stage'].includes(action) && (prop.applicant_personnel_id === user.personnelId || prop.applicant_personnel_id === user.id)) {
          res.status(403).json({ error: 'Self-approval dilarang: pengaju tidak boleh menyetujui proposalnya sendiri.', code: 403 });
          return;
        }
        if (['disetujui', 'ditolak', 'dibatalkan', 'diarsipkan'].includes(String(prop.status))) {
          res.status(409).json({ error: `Proposal sudah berada pada status final (${String(prop.status)}).`, code: 409 });
          return;
        }

        if (action === 'reassign') {
          if (reason.length < 3) {
            res.status(400).json({ error: 'Alasan pengalihan peninjau wajib diisi minimal 3 karakter.', code: 400 });
            return;
          }
          const validRoles: RoleCode[] = ['super_admin', 'wakil_super_admin', 'penanggung_jawab', 'pengurus_nasional', 'sekretariat_nasional', 'koordinator_wilayah'];
          const nextRole = targetRole && validRoles.includes(targetRole) ? targetRole : 'pengurus_nasional';
          const prevRole = prop.assigned_approver_role ? String(prop.assigned_approver_role) : null;
          db.prepare('UPDATE proposals SET assigned_approver_role = ?, updated_at = ? WHERE id = ?').run(nextRole, now, itemId);
          recordApprovalHistory(db, {
            entityType: 'proposal',
            entityId: itemId,
            action: 'reassign',
            fromStatus: String(prop.status),
            toStatus: String(prop.status),
            stageLabel: `Alih Peninjau -> ${nextRole}`,
            actor: user,
            note: reason,
            diff: { assigned_approver_role: { before: prevRole, after: nextRole } },
          });
          writeAuditLog(db, user, 'REASSIGN_REVIEWER', 'proposal', String(prop.reference_number), 'berhasil', `Dialihkan ke ${nextRole}: ${reason}`);
          res.json({ ok: true, message: `Peninjau proposal dialihkan ke ${nextRole}.` });
          return;
        }

        if (action === 'escalate') {
          db.prepare('UPDATE proposals SET escalated_to = ?, escalated_at = ?, updated_at = ? WHERE id = ?').run(
            escalateTarget,
            now,
            now,
            itemId
          );
          recordApprovalHistory(db, {
            entityType: 'proposal',
            entityId: itemId,
            action: 'escalate',
            fromStatus: String(prop.status),
            toStatus: String(prop.status),
            stageLabel: `Eskalasi -> ${escalateTarget}`,
            actor: user,
            note: reason,
          });
          const admins = db
            .prepare("SELECT id FROM users WHERE role IN ('super_admin', 'penanggung_jawab') AND account_status = 'aktif'")
            .all() as { id: string }[];
          for (const adm of admins) {
            createNotificationIdempotent(db, {
              userId: adm.id,
              title: `Eskalasi Persetujuan: ${String(prop.reference_number)}`,
              message: `Dieskalasi oleh ${user.fullName}: ${reason}`,
              category: 'proposal',
              targetPath: `/proposal/${itemId}`,
              eventKey: `prop_escalate_${itemId}_${adm.id}_${now.slice(0, 13)}`,
            });
          }
          writeAuditLog(db, user, 'ESCALATE_PROPOSAL', 'proposal', String(prop.reference_number), 'berhasil', `${escalateTarget}: ${reason}`);
          res.json({ ok: true, message: 'Proposal berhasil dieskalasi ke tingkat pimpinan.' });
          return;
        }

        if (action === 'advance_stage') {
          const prevStatus = String(prop.status);
          const nextStageStatus = 'menunggu_persetujuan_nasional';
          db.prepare('UPDATE proposals SET status = ?, decision_note = ?, updated_at = ? WHERE id = ?').run(
            nextStageStatus,
            reason || `Diteruskan oleh ${user.fullName} ke tahap persetujuan nasional.`,
            now,
            itemId
          );
          recordApprovalHistory(db, {
            entityType: 'proposal',
            entityId: itemId,
            action: 'advance_stage',
            fromStatus: prevStatus,
            toStatus: nextStageStatus,
            stageLabel: 'Verifikasi Wilayah -> Persetujuan Nasional',
            actor: user,
            note: reason || 'Memenuhi verifikasi tahap wilayah',
          });
          writeAuditLog(db, user, 'ADVANCE_PROPOSAL_STAGE', 'proposal', String(prop.reference_number), 'berhasil', `${prevStatus} -> ${nextStageStatus}`);
          res.json({ ok: true, status: nextStageStatus, message: 'Proposal diteruskan ke tahap Persetujuan Nasional.' });
          return;
        }

        if (action === 'cancel') {
          db.prepare("UPDATE proposals SET status = 'dibatalkan', cancelled_reason = ?, decision_note = ?, decided_by = ?, decided_at = ?, updated_at = ? WHERE id = ?").run(
            reason,
            reason,
            user.fullName,
            now,
            now,
            itemId
          );
          recordApprovalHistory(db, {
            entityType: 'proposal',
            entityId: itemId,
            action: 'cancel',
            fromStatus: String(prop.status),
            toStatus: 'dibatalkan',
            stageLabel: 'Pembatalan Proposal',
            actor: user,
            note: reason,
          });
          writeAuditLog(db, user, 'CANCEL_PROPOSAL', 'proposal', String(prop.reference_number), 'berhasil', reason);
          res.json({ ok: true, message: 'Proposal dibatalkan dengan alasan tercatat.' });
          return;
        }

        const nextStatus =
          action === 'approve'
            ? 'disetujui'
            : action === 'reject'
            ? 'ditolak'
            : 'perlu_revisi';

        if (nextStatus === 'disetujui' && user.role === 'koordinator_wilayah' && prop.assigned_approver_role !== 'koordinator_wilayah') {
          res.status(403).json({ error: 'Proposal risiko sedang/tinggi/nasional hanya boleh disetujui oleh Pengurus Nasional atau Super Admin.', code: 403 });
          return;
        }

        const prevStatus = String(prop.status);
        db.prepare('UPDATE proposals SET status = ?, decision_note = ?, decided_by = ?, decided_at = ?, updated_at = ? WHERE id = ?').run(
          nextStatus,
          reason || (action === 'approve' ? 'Disetujui melalui Pusat Persetujuan Nasional.' : ''),
          user.fullName,
          now,
          now,
          itemId
        );

        recordApprovalHistory(db, {
          entityType: 'proposal',
          entityId: itemId,
          action,
          fromStatus: prevStatus,
          toStatus: nextStatus,
          stageLabel: nextStatus === 'disetujui' ? 'Keputusan Akhir (Disetujui)' : nextStatus === 'ditolak' ? 'Keputusan Akhir (Ditolak)' : 'Pengembalian Revisi',
          actor: user,
          note: reason || (action === 'approve' ? 'Disetujui melalui Pusat Persetujuan Nasional.' : ''),
          diff: computeObjectDiff(prop, { ...prop, status: nextStatus }, ['status']),
        });

        let workflowInfo = null;
        if (nextStatus === 'disetujui') {
          workflowInfo = onProposalApproved(db, prop, user);
        } else {
          const applicantUser = db
            .prepare('SELECT id FROM users WHERE personnel_id = ? LIMIT 1')
            .get(String(prop.applicant_personnel_id)) as { id: string } | undefined;
          if (applicantUser) {
            createNotificationIdempotent(db, {
              userId: applicantUser.id,
              title: `Proposal ${String(prop.reference_number)}: ${nextStatus === 'ditolak' ? 'Ditolak' : 'Perlu Revisi / Kelengkapan'}`,
              message: reason,
              category: 'proposal',
              targetPath: `/proposal/${itemId}`,
            });
          }
        }

        writeAuditLog(db, user, `APPROVAL_CENTER_${action.toUpperCase()}`, 'proposal', String(prop.reference_number), 'berhasil', reason || nextStatus);
        res.json({ ok: true, status: nextStatus, workflowInfo });
        return;
      }

      if (itemType === 'lkl') {
        const lkl = db.prepare('SELECT * FROM lkl_reports WHERE id = ?').get(itemId) as Record<string, unknown> | undefined;
        if (!lkl) {
          res.status(404).json({ error: 'LKL tidak ditemukan.', code: 404 });
          return;
        }
        const provCode = String(lkl.province_code);
        if (!hasScopedUserPermission(user, 'persetujuan', 'review', provCode)) {
          writeAuditLog(db, user, 'ACCESS_DENIED_IDOR', 'lkl', itemId, 'ditolak', 'Review LKL lintas provinsi.');
          res.status(403).json({ error: 'Akses ditolak: LKL berada di luar wilayah Anda.', code: 403 });
          return;
        }
        if (['approve', 'reject'].includes(action) && (lkl.submitter_personnel_id === user.personnelId || lkl.submitter_personnel_id === user.id)) {
          res.status(403).json({ error: 'Self-approval dilarang: pengirim LKL tidak boleh menyetujui laporannya sendiri.', code: 403 });
          return;
        }
        const prevStatus = String(lkl.status);
        const nextStatus = action === 'approve' ? 'diterima' : action === 'reject' ? 'ditolak' : 'perlu_revisi';
        db.prepare('UPDATE lkl_reports SET status = ?, review_note = ?, reviewed_by = ?, reviewed_at = ? WHERE id = ?').run(
          nextStatus,
          reason || 'Diterima melalui Pusat Persetujuan.',
          user.fullName,
          now,
          itemId
        );
        recordApprovalHistory(db, {
          entityType: 'lkl',
          entityId: itemId,
          action,
          fromStatus: prevStatus,
          toStatus: nextStatus,
          stageLabel: nextStatus === 'diterima' ? 'Verifikasi LKL Selesai' : 'Pengembalian / Penolakan LKL',
          actor: user,
          note: reason || 'Diterima melalui Pusat Persetujuan.',
        });
        if (nextStatus === 'diterima') {
          onLklApproved(db, lkl, user);
        }
        writeAuditLog(db, user, `APPROVAL_CENTER_${action.toUpperCase()}`, 'lkl', String(lkl.reference_number), 'berhasil', reason || nextStatus);
        res.json({ ok: true, status: nextStatus });
        return;
      }

      if (itemType === 'coordinator_report') {
        const rep = db.prepare('SELECT * FROM coordinator_reports WHERE id = ?').get(itemId) as Record<string, unknown> | undefined;
        if (!rep) {
          res.status(404).json({ error: 'Laporan Koordinator tidak ditemukan.', code: 404 });
          return;
        }
        if (user.role === 'koordinator_wilayah') {
          res.status(403).json({ error: 'Laporan Koordinator Wilayah hanya dapat diputuskan oleh tingkat nasional.', code: 403 });
          return;
        }
        const nextStatus = action === 'approve' ? 'diterima' : 'perlu_revisi';
        db.prepare('UPDATE coordinator_reports SET status = ?, review_note = ?, reviewed_by = ?, reviewed_at = ? WHERE id = ?').run(
          nextStatus,
          reason || 'Diterima oleh tim nasional.',
          user.fullName,
          now,
          itemId
        );
        if (nextStatus === 'diterima') {
          if (String(rep.report_type) === 'akhir') {
            db.prepare('UPDATE provinces SET final_report_submitted = 1 WHERE code = ?').run(String(rep.province_code));
          } else {
            db.prepare('UPDATE provinces SET monthly_report_submitted = 1 WHERE code = ?').run(String(rep.province_code));
          }
        }
        createNotificationIdempotent(db, {
          userId: String(rep.coordinator_id),
          title: `Laporan Koordinator ${String(rep.reference_number)} ${nextStatus === 'diterima' ? 'Diterima' : 'Perlu Revisi'}`,
          message: reason || 'Status laporan wilayah Anda telah diperbarui.',
          category: 'laporan_koordinator',
          targetPath: '/laporan-koordinator',
        });
        writeAuditLog(db, user, `APPROVAL_CENTER_${action.toUpperCase()}`, 'coordinator_report', String(rep.reference_number), 'berhasil', reason || nextStatus);
        res.json({ ok: true, status: nextStatus });
        return;
      }

      if (itemType === 'account_request') {
        if (!['super_admin', 'wakil_super_admin', 'sekretariat_nasional'].includes(user.role)) {
          res.status(403).json({ error: 'Hanya Super Admin, Wakil, atau Sekretariat Nasional yang dapat memutus permintaan akun.', code: 403 });
          return;
        }
        const reqRow = db.prepare('SELECT * FROM account_requests WHERE id = ?').get(itemId) as Record<string, unknown> | undefined;
        if (!reqRow) {
          res.status(404).json({ error: 'Permintaan akun tidak ditemukan.', code: 404 });
          return;
        }
        if (!['menunggu', 'perlu_revisi'].includes(String(reqRow.status))) {
          res.status(409).json({ error: 'Permintaan akun ini sudah diproses sebelumnya.', code: 409 });
          return;
        }
        const nextStatus =
          action === 'approve'
            ? 'disetujui'
            : action === 'revise' || action === 'request_revision'
            ? 'perlu_revisi'
            : 'ditolak';
        if ((nextStatus === 'ditolak' || nextStatus === 'perlu_revisi') && !reason) {
          res.status(422).json({ error: 'Catatan alasan wajib diisi saat menolak atau meminta revisi permohonan akun.', code: 422 });
          return;
        }
        db.prepare('UPDATE account_requests SET status = ?, decided_by = ?, decision_note = ?, decided_at = ? WHERE id = ?').run(
          nextStatus,
          user.fullName,
          reason || (action === 'approve' ? 'Disetujui melalui Pusat Persetujuan.' : 'Ditolak'),
          now,
          itemId
        );
        let inviteToken: string | null = null;
        const cleanEmail = String(reqRow.email).trim().toLowerCase();
        const provCode = String(reqRow.province_code);
        const provName = PROVINCE_BY_CODE.get(provCode)?.name ?? provCode;

        if (nextStatus === 'disetujui') {
          let linkedPers = db.prepare('SELECT id FROM personnel WHERE LOWER(email) = ? LIMIT 1').get(cleanEmail) as { id: string } | undefined;
          let personnelId = linkedPers?.id ?? null;
          if (!personnelId) {
            personnelId = crypto.randomUUID();
            const persRef = nextReferenceNumber(db, 'PERS');
            const memberNo = assignPersonnelMemberCode(db, 'duta', persRef);
            db.prepare(
              `INSERT INTO personnel (id, member_number, reference_number, full_name, email, phone, province_code, school_name, npsn, batch_id, position_title, bidang, role_code, guardian_name, docs_checklist_json, personnel_status, verification_status, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Duta Pelajar Berbudaya', 'Bidang Pendidikan & Kebudayaan', 'duta', ?, ?, 'aktif', 'terverifikasi', ?, ?)`
            ).run(
              personnelId,
              memberNo,
              persRef,
              String(reqRow.full_name),
              cleanEmail,
              String(reqRow.phone || ''),
              provCode,
              String(reqRow.school_name || ''),
              String(reqRow.school_npsn || ''),
              String(reqRow.batch_id || 'batch-3'),
              String(reqRow.guardian_name || ''),
              String(reqRow.docs_checklist_json || '{}'),
              now,
              now
            );
          }

          const ttlSetting = db.prepare("SELECT value FROM system_settings WHERE key = 'invite_expiry_hours'").get() as { value: string } | undefined;
          const ttlHours = Math.max(12, Math.min(336, Number(ttlSetting?.value || 72) || 72));
          inviteToken = crypto.randomBytes(20).toString('hex');
          const exp = new Date(Date.now() + ttlHours * 60 * 60 * 1000).toISOString();
          db.prepare(
            `INSERT INTO invitations (id, email, full_name, role, province_code, batch_id, personnel_id, token_hash, status, resend_count, last_sent_at, expires_at, created_by, created_at)
             VALUES (?, ?, ?, 'duta', ?, ?, ?, ?, 'undangan_terkirim', 0, ?, ?, ?, ?)`
          ).run(
            crypto.randomUUID(),
            cleanEmail,
            String(reqRow.full_name),
            provCode,
            String(reqRow.batch_id || 'batch-3'),
            personnelId,
            sha256(inviteToken),
            now,
            exp,
            user.id,
            now
          );

          const appUrl = (process.env.APP_URL || 'https://satu.dutapelajarberbudaya.web.id').replace(/\/$/, '');
          await sendTransactionalEmail(db, {
            templateCode: 'undangan_akun',
            toEmail: cleanEmail,
            toName: String(reqRow.full_name),
            role: ROLE_LABELS.duta,
            provinsi: provName,
            referenceCode: String(reqRow.reference_number),
            tenggat: new Intl.DateTimeFormat('id-ID', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Jakarta' }).format(new Date(exp)),
            tautan: `${appUrl}/aktivasi-undangan?token=${inviteToken}`,
            tautanAktivasi: `${appUrl}/aktivasi-undangan?token=${inviteToken}`,
            fallbackSubject: `[SATU DPBI] Undangan Aktivasi Akun Duta Pelajar — ${provName}`,
            fallbackBody: `Yth. ${String(reqRow.full_name)},\n\nPengajuan akun Duta (${String(reqRow.reference_number)}) telah disetujui. Silakan aktivasi akun Anda melalui tautan: ${appUrl}/aktivasi-undangan?token=${inviteToken}`,
            actorId: user.id,
            actorName: user.fullName,
          });
        } else {
          await sendTransactionalEmail(db, {
            templateCode: nextStatus === 'perlu_revisi' ? 'permohonan_akun_revisi' : 'permohonan_akun_ditolak',
            toEmail: cleanEmail,
            toName: String(reqRow.full_name),
            role: ROLE_LABELS.duta,
            provinsi: provName,
            referenceCode: String(reqRow.reference_number),
            catatanPemeriksa: reason || 'Tidak memenuhi syarat administrasi.',
            namaPemeriksa: user.fullName,
            fallbackSubject: `[SATU DPBI] Status Permohonan Akun ${String(reqRow.reference_number)}`,
            fallbackBody: `Yth. ${String(reqRow.full_name)},\n\nStatus permohonan akun ${String(reqRow.reference_number)}: ${nextStatus}. Catatan: ${reason || '-'}`,
            actorId: user.id,
            actorName: user.fullName,
          });
        }

        writeAuditLog(db, user, `APPROVAL_CENTER_${action.toUpperCase()}`, 'account_request', String(reqRow.reference_number), 'berhasil', reason || nextStatus);
        res.json({ ok: true, status: nextStatus, inviteToken: IS_DEMO_MODE ? inviteToken : undefined });
        return;
      }

      if (itemType === 'handover') {
        if (!['super_admin', 'wakil_super_admin', 'penanggung_jawab'].includes(user.role)) {
          res.status(403).json({ error: 'Hanya pimpinan nasional yang dapat menyetujui serah terima koordinator.', code: 403 });
          return;
        }
        const hnd = db.prepare('SELECT * FROM handovers WHERE id = ?').get(itemId) as Record<string, unknown> | undefined;
        if (!hnd) {
          res.status(404).json({ error: 'Serah terima tidak ditemukan.', code: 404 });
          return;
        }
        if (String(hnd.status) !== 'menunggu_persetujuan') {
          res.status(409).json({ error: 'Serah terima ini sudah diputuskan sebelumnya.', code: 409 });
          return;
        }
        const nextStatus = action === 'approve' ? 'disetujui' : 'ditolak';
        db.prepare('UPDATE handovers SET status = ?, approved_by = ?, approved_at = ? WHERE id = ?').run(
          nextStatus,
          user.fullName,
          now,
          itemId
        );
        if (nextStatus === 'disetujui') {
          db.prepare('UPDATE provinces SET coordinator_name = ? WHERE code = ?').run(
            String(hnd.incoming_coordinator_name),
            String(hnd.province_code)
          );
          writeActivityTimeline(
            db,
            'Wilayah',
            `Serah Terima Koordinator ${PROVINCE_BY_CODE.get(String(hnd.province_code))?.name ?? ''}`,
            `${String(hnd.outgoing_coordinator_name)} menyerahkan tugas kepada ${String(hnd.incoming_coordinator_name)}.`,
            user.fullName,
            String(hnd.province_code),
            null,
            `/wilayah/${String(hnd.province_code)}`
          );
        }
        writeAuditLog(db, user, `APPROVAL_CENTER_${action.toUpperCase()}`, 'handover', String(hnd.reference_number), 'berhasil', reason || nextStatus);
        res.json({ ok: true, status: nextStatus });
        return;
      }

      res.status(400).json({ error: 'Tipe item persetujuan tidak didukung.', code: 400 });
    }
  );

  // ---------------------------------------------------------------------------
  // PUSAT EMAIL & PENGIRIMAN MASSAL (INTEGRATED EMAIL CENTER)
  // ---------------------------------------------------------------------------
  app.get('/api/email/overview', requireAuth, requirePermission('email', 'view'), (_req, res) => {
    const db = getDb();
    const templates = db.prepare('SELECT * FROM email_templates ORDER BY category ASC, name ASC').all() as Record<string, unknown>[];
    const campaigns = db
      .prepare('SELECT * FROM email_campaigns ORDER BY created_at DESC LIMIT 50')
      .all() as Record<string, unknown>[];
    const logs = db
      .prepare('SELECT * FROM email_logs ORDER BY created_at DESC LIMIT 120')
      .all() as Record<string, unknown>[];

    res.json({
      runtime: getEmailRuntimeStatus(),
      scheduler: getEmailSchedulerStatus(db),
      templates: templates.map((t) => {
        const id = String(t.id);
        const code = String(t.code);
        const notificationClassification = MANDATORY_SECURITY_EMAIL_CODES.has(code)
          ? 'security_mandatory'
          : code.startsWith('dokumen_') ||
            code.startsWith('sertifikat_') ||
            code.includes('proposal') ||
            code.includes('laporan')
          ? 'transactional'
          : 'operational';
        return {
          id,
          code,
          name: String(t.name),
          category: String(t.category),
          notificationClassification,
          subject: String(t.subject),
          bodyText: String(t.body_text),
          bodyHtml: t.body_html ? String(t.body_html) : null,
          version: Number(t.version || 1),
          isActive: Boolean(t.is_active),
          attachments: resolveEmailAttachmentsForOwner(db, 'template', id).records,
          updatedAt: String(t.updated_at),
        };
      }),
      campaigns: campaigns.map((c) => {
        const id = String(c.id);
        return {
          id,
          title: String(c.title),
          templateId: c.template_id ? String(c.template_id) : null,
          subject: String(c.subject),
          bodyText: String(c.body_text),
          bodyHtml: c.body_html ? String(c.body_html) : null,
          audienceFilter: (() => {
            try {
              return JSON.parse(String(c.audience_filter_json || '{}'));
            } catch {
              return { mode: 'single' };
            }
          })(),
          deliveryMode: c.delivery_mode,
          status: c.status,
          totalRecipients: Number(c.total_recipients || 0),
          sentCount: Number(c.sent_count || 0),
          failedCount: Number(c.failed_count || 0),
          queuedCount: Number(c.queued_count || 0),
          attempts: Number(c.attempts || 0),
          maxAttempts: Number(c.max_attempts || 3),
          nextRetryAt: c.next_retry_at ? String(c.next_retry_at) : null,
          lastError: c.last_error ? String(c.last_error) : null,
          timezone: c.timezone ? String(c.timezone) : 'Asia/Jakarta',
          processingDurationMs: c.processing_duration_ms !== null && c.processing_duration_ms !== undefined ? Number(c.processing_duration_ms) : null,
          paused: Boolean(c.paused),
          scheduledAt: c.scheduled_at ? String(c.scheduled_at) : null,
          sentAt: c.sent_at ? String(c.sent_at) : null,
          campaignType: c.campaign_type ? String(c.campaign_type) : 'operasional',
          sourceContentType: c.source_content_type ? String(c.source_content_type) : null,
          sourceContentId: c.source_content_id ? String(c.source_content_id) : null,
          clickCount: Number(c.click_count || 0),
          createdByName: String(c.created_by_name),
          attachments: resolveEmailAttachmentsForOwner(db, 'campaign', id).records,
          createdAt: String(c.created_at),
        };
      }),
      logs: logs.map((l) => ({
        id: String(l.id),
        campaignId: String(l.campaign_id),
        recipientEmail: String(l.recipient_email),
        recipientName: String(l.recipient_name),
        subjectRendered: String(l.subject_rendered),
        status: l.status,
        deliveryMode: l.delivery_mode,
        deliveryChannel: l.delivery_channel ? String(l.delivery_channel) : String(l.delivery_mode),
        errorMessage: l.error_message ? String(l.error_message) : null,
        providerMessageId: l.provider_message_id ? String(l.provider_message_id) : null,
        sentAt: l.sent_at ? String(l.sent_at) : null,
        createdAt: String(l.created_at),
      })),
    });
  });

  app.get('/api/email/scheduler/status', requireAuth, requirePermission('email', 'view'), (_req, res) => {
    const db = getDb();
    res.json({ ok: true, scheduler: getEmailSchedulerStatus(db) });
  });

  app.post('/api/email/scheduler/tick', requireAuth, requirePermission('email', 'create'), async (req: AuthenticatedRequest, res) => {
    const db = getDb();
    const user = req.authUser!;
    const summary = await runEmailSchedulerTick(db, { workerId: `manual-${user.id.slice(0, 8)}` });
    writeAuditLog(
      db,
      user,
      'EMAIL_SCHEDULER_TICK',
      'email_scheduler',
      'manual_tick',
      'berhasil',
      `Diperiksa: ${summary.checked}, Dimulai: ${summary.started}, Diproses: ${summary.processed}`
    );
    res.json({ ok: true, summary, scheduler: getEmailSchedulerStatus(db) });
  });

  app.post('/api/email/smtp/verify', requireAuth, async (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    if (!hasScopedUserPermission(user, 'email', 'view') && !hasScopedUserPermission(user, 'sistem', 'view')) {
      res.status(403).json({ error: 'Anda tidak memiliki izin untuk menguji koneksi SMTP.', code: 403 });
      return;
    }
    const throttle = checkGenericThrottle(`smtp-verify:${user.id}`, 10, 60_000);
    if (!throttle.allowed) {
      res.status(429).json({
        error: `Batas uji koneksi SMTP tercapai. Tunggu ${throttle.retryAfterSec} detik.`,
        code: 429,
      });
      return;
    }
    const db = getDb();
    const verification = await verifySmtpConnection();
    writeAuditLog(
      db,
      user,
      'EMAIL_SMTP_VERIFY',
      'email_smtp',
      verification.host || 'unconfigured',
      verification.ok ? 'berhasil' : 'gagal',
      verification.ok
        ? `SMTP ${verification.host}:${verification.port} terhubung (${verification.latencyMs}ms)`
        : verification.error || 'SMTP belum terhubung'
    );
    res.json({ ok: verification.ok, verification });
  });

  app.get('/api/email/campaigns/:id/progress', requireAuth, requirePermission('email', 'view'), (req: AuthenticatedRequest, res) => {
    const db = getDb();
    const id = String(req.params.id);
    const cmp = db.prepare('SELECT * FROM email_campaigns WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!cmp) {
      res.status(404).json({ error: 'Kampanye tidak ditemukan.', code: 404 });
      return;
    }
    const queueCounts = db
      .prepare(
        `SELECT
           SUM(CASE WHEN queue_status = 'dalam_antrean' THEN 1 ELSE 0 END) AS queued_c,
           SUM(CASE WHEN queue_status = 'sedang_diproses' THEN 1 ELSE 0 END) AS processing_c,
           SUM(CASE WHEN queue_status = 'dibatalkan' THEN 1 ELSE 0 END) AS cancelled_c
         FROM email_queue WHERE campaign_id = ?`
      )
      .get(id) as { queued_c: number | null; processing_c: number | null; cancelled_c: number | null };

    const total = Number(cmp.total_recipients || 0);
    const sent = Number(cmp.sent_count || 0);
    const failed = Number(cmp.failed_count || 0);
    const queued = Number(queueCounts?.queued_c ?? cmp.queued_count ?? 0);
    const processing = Number(queueCounts?.processing_c ?? 0);
    const cancelled = Number(queueCounts?.cancelled_c ?? 0);
    const done = sent + failed + cancelled;
    const progressPercent = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 100;

    res.json({
      campaignId: id,
      status: String(cmp.status),
      deliveryMode: String(cmp.delivery_mode),
      paused: Boolean(cmp.paused),
      totalRecipients: total,
      sentCount: sent,
      failedCount: failed,
      queuedCount: queued,
      processingCount: processing,
      cancelledCount: cancelled,
      progressPercent,
      processingDurationMs: cmp.processing_duration_ms !== null && cmp.processing_duration_ms !== undefined ? Number(cmp.processing_duration_ms) : null,
    });
  });

  app.post('/api/email/templates', requireAuth, requirePermission('email', 'create'), (req: AuthenticatedRequest, res) => {
    const db = getDb();
    const user = req.authUser!;
    const name = String(req.body?.name || '').trim();
    const code = String(req.body?.code || name.toLowerCase().replace(/[^a-z0-9]+/g, '_')).trim();
    const category = String(req.body?.category || 'Umum').trim();
    const subject = String(req.body?.subject || '').trim();
    const bodyText = String(req.body?.bodyText || '').trim();
    const bodyHtml = req.body?.bodyHtml ? sanitizeEmailHtmlFragment(String(req.body.bodyHtml)) : null;

    if (!name || !subject || !bodyText) {
      res.status(400).json({ error: 'Nama templat, subjek, dan isi email wajib diisi.', code: 400 });
      return;
    }

    const subVal = validateEmailTemplatePlaceholders(subject);
    const bodyVal = validateEmailTemplatePlaceholders(bodyText);
    const htmlVal = bodyHtml ? validateEmailTemplatePlaceholders(bodyHtml) : { valid: true, invalidVariables: [], unclosedBraces: false };
    if (!subVal.valid || !bodyVal.valid || !htmlVal.valid) {
      res.status(400).json({
        error: 'Templat mengandung variabel tidak dikenal atau tanda kurung {{...}} yang belum tertutup.',
        invalidVariables: [...subVal.invalidVariables, ...bodyVal.invalidVariables, ...htmlVal.invalidVariables],
        code: 400,
      });
      return;
    }

    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    try {
      db.prepare(
        `INSERT INTO email_templates (id, code, name, category, subject, body_text, body_html, version, is_active, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 1, 1, ?)`
      ).run(id, code, name, category, subject, bodyText, bodyHtml, now);
    } catch {
      res.status(409).json({ error: 'Kode templat sudah digunakan. Gunakan nama/kode berbeda.', code: 409 });
      return;
    }

    writeAuditLog(db, user, 'CREATE_EMAIL_TEMPLATE', 'email_template', id, 'berhasil', name);
    res.status(201).json({ ok: true, id });
  });

  app.put('/api/email/templates/:id', requireAuth, requirePermission('email', 'edit'), (req: AuthenticatedRequest, res) => {
    const db = getDb();
    const user = req.authUser!;
    const id = String(req.params.id);
    const existing = db.prepare('SELECT * FROM email_templates WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Templat email tidak ditemukan.', code: 404 });
      return;
    }
    const subject = String(req.body?.subject ?? existing.subject).trim();
    const bodyText = String(req.body?.bodyText ?? existing.body_text).trim();
    const bodyHtml =
      req.body?.bodyHtml !== undefined
        ? req.body.bodyHtml
          ? sanitizeEmailHtmlFragment(String(req.body.bodyHtml))
          : null
        : existing.body_html
        ? String(existing.body_html)
        : null;
    const name = String(req.body?.name ?? existing.name).trim();
    const category = String(req.body?.category ?? existing.category).trim();

    const subVal = validateEmailTemplatePlaceholders(subject);
    const bodyVal = validateEmailTemplatePlaceholders(bodyText);
    const htmlVal = bodyHtml ? validateEmailTemplatePlaceholders(bodyHtml) : { valid: true, invalidVariables: [], unclosedBraces: false };
    if (!subVal.valid || !bodyVal.valid || !htmlVal.valid) {
      res.status(400).json({
        error: 'Templat mengandung variabel tidak dikenal atau tanda kurung {{...}} yang belum tertutup.',
        invalidVariables: [...subVal.invalidVariables, ...bodyVal.invalidVariables, ...htmlVal.invalidVariables],
        code: 400,
      });
      return;
    }

    const prevVersion = Number(existing.version || 1);
    const nextVersion = prevVersion + 1;
    const now = new Date().toISOString();

    db.prepare(
      `INSERT INTO email_template_history (id, template_id, version, subject, body_text, body_html, updated_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      crypto.randomUUID(),
      id,
      prevVersion,
      String(existing.subject),
      String(existing.body_text),
      existing.body_html ? String(existing.body_html) : null,
      user.fullName,
      now
    );

    db.prepare(
      'UPDATE email_templates SET name = ?, category = ?, subject = ?, body_text = ?, body_html = ?, version = ?, updated_at = ? WHERE id = ?'
    ).run(name, category, subject, bodyText, bodyHtml, nextVersion, now, id);

    writeAuditLog(db, user, 'UPDATE_EMAIL_TEMPLATE', 'email_template', id, 'berhasil', `v${prevVersion} -> v${nextVersion}`);
    res.json({ ok: true, version: nextVersion });
  });

  app.get('/api/email/templates/:id/history', requireAuth, requirePermission('email', 'view'), (req, res) => {
    const db = getDb();
    const id = String(req.params.id);
    const history = db
      .prepare('SELECT * FROM email_template_history WHERE template_id = ? ORDER BY version DESC')
      .all(id);
    res.json({ history });
  });

  app.patch('/api/email/templates/:id/status', requireAuth, requirePermission('email', 'edit'), (req: AuthenticatedRequest, res) => {
    const db = getDb();
    const user = req.authUser!;
    const id = String(req.params.id);
    const isActive = Boolean(req.body?.isActive);
    const existing = db.prepare('SELECT id, name FROM email_templates WHERE id = ?').get(id) as { id: string; name: string } | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Templat email tidak ditemukan.', code: 404 });
      return;
    }
    db.prepare('UPDATE email_templates SET is_active = ?, updated_at = ? WHERE id = ?').run(isActive ? 1 : 0, new Date().toISOString(), id);
    writeAuditLog(db, user, 'TOGGLE_EMAIL_TEMPLATE_STATUS', 'email_template', id, 'berhasil', `${existing.name}: ${isActive ? 'aktif' : 'nonaktif'}`);
    res.json({ ok: true, isActive });
  });

  app.post('/api/email/templates/:id/attachments', requireAuth, requirePermission('email', 'edit'), (req: AuthenticatedRequest, res) => {
    const db = getDb();
    const user = req.authUser!;
    const templateId = String(req.params.id);
    const fileId = String(req.body?.fileId || '').trim();
    if (!fileId) {
      res.status(422).json({ error: 'Pilih berkas lampiran yang valid.', code: 422 });
      return;
    }
    const tpl = db.prepare('SELECT id FROM email_templates WHERE id = ?').get(templateId);
    if (!tpl) {
      res.status(404).json({ error: 'Templat email tidak ditemukan.', code: 404 });
      return;
    }
    const fileRow = db.prepare('SELECT * FROM stored_files WHERE id = ?').get(fileId) as Record<string, unknown> | undefined;
    if (!fileRow || Number(fileRow.is_archived || 0) === 1) {
      res.status(404).json({ error: 'Berkas tidak ditemukan atau sudah diarsipkan.', code: 404 });
      return;
    }
    if (!canAccessStoredFile(db, user, fileId).allowed) {
      res.status(403).json({ error: 'Anda tidak memiliki izin menggunakan berkas ini.', code: 403 });
      return;
    }
    const fileName = String(fileRow.original_name || 'lampiran');
    if (BLOCKED_ATTACHMENT_EXTS.has(path.extname(fileName).toLowerCase())) {
      res.status(422).json({ error: 'Jenis berkas eksekusi tidak diizinkan sebagai lampiran email.', code: 422 });
      return;
    }
    const dup = db
      .prepare("SELECT id FROM email_attachments WHERE owner_type = 'template' AND owner_id = ? AND file_id = ?")
      .get(templateId, fileId);
    if (dup) {
      res.status(409).json({ error: 'Berkas ini sudah terpasang pada templat tersebut.', code: 409 });
      return;
    }
    const attachmentId = crypto.randomUUID();
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO email_attachments (id, owner_type, owner_id, file_id, file_name, mime_type, size_bytes, uploaded_by, created_at)
       VALUES (?, 'template', ?, ?, ?, ?, ?, ?, ?)`
    ).run(attachmentId, templateId, fileId, fileName, String(fileRow.mime_type || 'application/octet-stream'), Number(fileRow.size_bytes || 0), user.id, now);
    writeAuditLog(db, user, 'ATTACH_EMAIL_TEMPLATE_FILE', 'email_template', templateId, 'berhasil', fileName);
    res.status(201).json({ ok: true, attachmentId });
  });

  app.delete('/api/email/templates/:id/attachments/:attachmentId', requireAuth, requirePermission('email', 'edit'), (req: AuthenticatedRequest, res) => {
    const db = getDb();
    const user = req.authUser!;
    const templateId = String(req.params.id);
    const attachmentId = String(req.params.attachmentId);
    const result = db
      .prepare("DELETE FROM email_attachments WHERE id = ? AND owner_type = 'template' AND owner_id = ?")
      .run(attachmentId, templateId);
    if (Number(result.changes ?? 0) === 0) {
      res.status(404).json({ error: 'Lampiran templat tidak ditemukan.', code: 404 });
      return;
    }
    writeAuditLog(db, user, 'REMOVE_EMAIL_TEMPLATE_FILE', 'email_template', templateId, 'berhasil', attachmentId);
    res.json({ ok: true });
  });

  app.post('/api/email/parse-csv', requireAuth, requirePermission('email', 'create'), (req, res) => {
    const csvText = String(req.body?.csvText || '').trim();
    const emailColumn = req.body?.emailColumn ? String(req.body.emailColumn) : undefined;
    if (!csvText) {
      res.status(400).json({ error: 'Konten CSV penerima kosong.', code: 400 });
      return;
    }
    const parsed = parseEmailRecipientsCsv(csvText, {
      maxRows: 500,
      columnMap: emailColumn ? { email: emailColumn } : undefined,
    });
    const db = getDb();
    let matchedInSystem = 0;
    const matchedEmails: string[] = [];
    for (const r of parsed.validRecipients) {
      const hit = db
        .prepare('SELECT 1 FROM users WHERE LOWER(email) = ? UNION SELECT 1 FROM personnel WHERE LOWER(email) = ? LIMIT 1')
        .get(r.email, r.email);
      if (hit) {
        matchedInSystem += 1;
        matchedEmails.push(r.email);
      }
    }
    const errorCsv = parsed.invalidRows.length > 0 ? buildCsvErrorReport(parsed.invalidRows) : '';
    res.json({
      emails: parsed.validRecipients.map((r) => r.email),
      totalValid: parsed.validRecipients.length,
      ignoredCount: parsed.invalidRows.length + parsed.duplicateEmails.length,
      delimiter: parsed.delimiter,
      headers: parsed.headers,
      detectedEmailColumn: parsed.detectedEmailColumn,
      totalDataRows: parsed.totalDataRows,
      validRecipients: parsed.validRecipients,
      duplicateEmails: parsed.duplicateEmails,
      invalidRows: parsed.invalidRows,
      matchedInSystem,
      matchedEmails,
      errorCsv,
      truncated: parsed.truncated,
    });
  });

  app.post('/api/email/audience-preview', requireAuth, requirePermission('email', 'view'), (req, res) => {
    const db = getDb();
    const filter = (req.body?.filter || {}) as Record<string, unknown>;
    const preview = resolveEmailAudience(db, {
      mode: filter.mode === 'bulk' ? 'bulk' : 'single',
      allActive: Boolean(filter.allActive),
      roles: Array.isArray(filter.roles) ? filter.roles.map(String) : undefined,
      bidang: filter.bidang ? String(filter.bidang) : undefined,
      provinceCode: filter.provinceCode ? String(filter.provinceCode) : undefined,
      batchId: filter.batchId ? String(filter.batchId) : undefined,
      manualEmails: Array.isArray(filter.manualEmails) ? filter.manualEmails.map(String) : undefined,
    });
    res.json({
      totalMatched: preview.totalMatched,
      selectedCount: preview.recipients.length,
      truncatedByLimit: preview.truncatedByLimit,
      batchLimit: preview.batchLimit,
      sample: preview.recipients.slice(0, 15).map((r) => ({
        email: r.email,
        fullName: r.fullName,
        jabatan: r.jabatan,
        provinsi: r.provinsi,
      })),
    });
  });

  app.post('/api/email/validate', requireAuth, requirePermission('email', 'view'), (req: AuthenticatedRequest, res) => {
    const db = getDb();
    const user = req.authUser!;
    const b = req.body ?? {};
    const filter = (b.audienceFilter || {}) as Record<string, unknown>;
    const preview = b.actionMode === 'test_self'
      ? {
          recipients: [
            {
              email: user.email,
              fullName: user.fullName,
              role: user.roleLabel,
              provinceName: user.provinceName || 'Nasional',
              batchName: 'Nasional',
            },
          ],
          totalMatched: 1,
        }
      : resolveEmailAudience(db, {
          mode: filter.mode === 'bulk' ? 'bulk' : 'single',
          allActive: Boolean(filter.allActive),
          roles: Array.isArray(filter.roles) ? filter.roles.map(String) : undefined,
          bidang: filter.bidang ? String(filter.bidang) : undefined,
          provinceCode: filter.provinceCode ? String(filter.provinceCode) : undefined,
          batchId: filter.batchId ? String(filter.batchId) : undefined,
          manualEmails: Array.isArray(filter.manualEmails) ? filter.manualEmails.map(String) : undefined,
        });
    const recipientsForValidation = preview.recipients.map((r) => ({
      email: String(r.email || ''),
      fullName: String(r.fullName || ''),
      role: String(('jabatan' in r ? r.jabatan : 'role' in r ? r.role : '') || ''),
      provinceName: String(('provinsi' in r ? r.provinsi : 'provinceName' in r ? r.provinceName : '') || ''),
      memberNumber: String(('nomorAnggota' in r ? r.nomorAnggota : '') || ''),
      batchName: String(('angkatan' in r ? r.angkatan : 'batchName' in r ? r.batchName : '') || ''),
    }));
    const validation = validateEmailComposerDraft({
      subject: String(b.subject || ''),
      body: String(b.bodyText || b.bodyHtml || ''),
      recipients: recipientsForValidation,
    });
    res.json({
      ...validation,
      errors: validation.blockers,
      recipientsCount: preview.recipients.length,
      supportedVariables: SUPPORTED_EMAIL_VARIABLES,
    });
  });

  app.post(
    '/api/email/send',
    requireAuth,
    requirePermission('email', 'create'),
    async (req: AuthenticatedRequest, res) => {
      const db = getDb();
      const user = req.authUser!;
      const throttle = checkGenericThrottle(`email-send:${user.id}`, 10, 60_000);
      if (!throttle.allowed) {
        res.status(429).json({
          error: `Batas laju pengiriman tercapai. Tunggu ${throttle.retryAfterSec} detik sebelum mengirim lagi.`,
          code: 429,
        });
        return;
      }

      const title = String(req.body?.title || '').trim();
      const templateId = req.body?.templateId ? String(req.body.templateId) : null;
      const subject = String(req.body?.subject || '').trim();
      const bodyText = String(req.body?.bodyText || '').trim();
      const actionMode = String(req.body?.actionMode || 'send_now') as
        | 'send_now'
        | 'save_draft'
        | 'schedule'
        | 'test_self';
      const scheduledAt = req.body?.scheduledAt ? String(req.body.scheduledAt) : null;
      const filter = (req.body?.audienceFilter || {}) as Record<string, unknown>;

      if (!subject || !bodyText) {
        res.status(400).json({ error: 'Subjek dan isi email wajib diisi.', code: 400 });
        return;
      }
      if (actionMode === 'schedule' && (!scheduledAt || Number.isNaN(Date.parse(scheduledAt)))) {
        res.status(400).json({ error: 'Tanggal & waktu penjadwalan tidak valid.', code: 400 });
        return;
      }

      const resolved =
        actionMode === 'test_self'
          ? {
              recipients: [
                {
                  userId: user.id,
                  email: user.email,
                  fullName: user.fullName,
                  jabatan: user.roleLabel,
                  provinsi: user.provinceName || 'Nasional',
                  angkatan: 'Nasional',
                  nomorAnggota: '',
                },
              ],
              totalMatched: 1,
              truncatedByLimit: false,
              batchLimit: 100,
            }
          : resolveEmailAudience(db, {
              mode: filter.mode === 'bulk' ? 'bulk' : 'single',
              allActive: Boolean(filter.allActive),
              roles: Array.isArray(filter.roles) ? filter.roles.map(String) : undefined,
              bidang: filter.bidang ? String(filter.bidang) : undefined,
              provinceCode: filter.provinceCode ? String(filter.provinceCode) : undefined,
              batchId: filter.batchId ? String(filter.batchId) : undefined,
              manualEmails: Array.isArray(filter.manualEmails) ? filter.manualEmails.map(String) : undefined,
            });

      if (resolved.recipients.length === 0) {
        res.status(400).json({ error: 'Tidak ada alamat email penerima yang valid dari kriteria audiens tersebut.', code: 400 });
        return;
      }

      if (actionMode !== 'save_draft') {
        const draftValidation = validateEmailComposerDraft({
          subject,
          body: bodyText,
          recipients: resolved.recipients.map((r) => ({
            email: String(r.email || ''),
            fullName: String(r.fullName || ''),
            role: String(r.jabatan || ''),
            provinceName: String(r.provinsi || ''),
            memberNumber: String(r.nomorAnggota || ''),
            batchName: String(r.angkatan || ''),
          })),
        });
        if (!draftValidation.valid) {
          res.status(400).json({
            error: draftValidation.blockers[0] || 'Konten atau variabel email tidak valid.',
            errors: draftValidation.blockers,
            unknownVariables: draftValidation.unknownVariables,
            code: 400,
          });
          return;
        }
      }

      if (actionMode === 'send_now' && resolved.recipients.length > 1 && !hasScopedUserPermission(user, 'email', 'publish')) {
        res.status(403).json({
          error: 'Peran Anda hanya diizinkan mengirim uji/tunggal atau menyimpan draf. Pengiriman massal memerlukan izin publish email.',
          code: 403,
        });
        return;
      }

      const attachmentFileIds = Array.isArray(req.body?.attachmentFileIds) ? req.body.attachmentFileIds.map(String).filter(Boolean) : [];
      const attachmentFiles: { fileId: string; fileName: string; mimeType: string; sizeBytes: number }[] = [];
      for (const fid of attachmentFileIds) {
        const fRow = db.prepare('SELECT * FROM stored_files WHERE id = ?').get(fid) as Record<string, unknown> | undefined;
        if (!fRow || Number(fRow.is_archived || 0) === 1) {
          res.status(404).json({ error: `Berkas lampiran ${fid} tidak ditemukan atau sudah diarsipkan.`, code: 404 });
          return;
        }
        if (!canAccessStoredFile(db, user, fid).allowed) {
          res.status(403).json({ error: `Tidak ada izin akses untuk berkas lampiran ${String(fRow.original_name || fid)}.`, code: 403 });
          return;
        }
        const fName = String(fRow.original_name || 'lampiran');
        if (BLOCKED_ATTACHMENT_EXTS.has(path.extname(fName).toLowerCase())) {
          res.status(422).json({ error: `Lampiran ${fName} memiliki ekstensi terlarang.`, code: 422 });
          return;
        }
        attachmentFiles.push({
          fileId: String(fRow.id),
          fileName: fName,
          mimeType: String(fRow.mime_type || 'application/octet-stream'),
          sizeBytes: Number(fRow.size_bytes || 0),
        });
      }

      if (templateId) {
        const tplRow = db.prepare('SELECT is_active FROM email_templates WHERE id = ?').get(templateId) as { is_active: number } | undefined;
        if (tplRow && Number(tplRow.is_active) === 0) {
          res.status(409).json({ error: 'Templat yang dipilih berstatus nonaktif. Aktifkan templat terlebih dahulu atau kirim tanpa templat.', code: 409 });
          return;
        }
      }

      try {
        const bodyHtml = req.body?.bodyHtml ? sanitizeEmailHtmlFragment(String(req.body.bodyHtml)) : null;
        const result = await executeEmailCampaign(db, {
          title: title || (actionMode === 'test_self' ? `[Uji Diri] ${subject}` : subject),
          templateId,
          subject,
          bodyText,
          bodyHtml,
          nomorSurat: req.body?.nomorSurat ? String(req.body.nomorSurat) : undefined,
          nomorPengajuan: req.body?.nomorPengajuan ? String(req.body.nomorPengajuan) : undefined,
          namaProgram: req.body?.namaProgram ? String(req.body.namaProgram) : undefined,
          tenggat: req.body?.tenggat ? String(req.body.tenggat) : undefined,
          tautan: req.body?.tautan ? String(req.body.tautan) : undefined,
          audienceFilter: {
            mode: resolved.recipients.length > 1 ? 'bulk' : 'single',
            allActive: Boolean(filter.allActive),
            roles: Array.isArray(filter.roles) ? filter.roles.map(String) : undefined,
            bidang: filter.bidang ? String(filter.bidang) : undefined,
            provinceCode: filter.provinceCode ? String(filter.provinceCode) : undefined,
            batchId: filter.batchId ? String(filter.batchId) : undefined,
            manualEmails: Array.isArray(filter.manualEmails) ? filter.manualEmails.map(String) : undefined,
          },
          recipients: resolved.recipients,
          actionMode,
          scheduledAt,
          createdBy: user.id,
          createdByName: user.fullName,
          attachmentFiles,
          useQueue: Boolean(req.body?.useQueue),
        });

        writeAuditLog(
          db,
          user,
          `EMAIL_${actionMode.toUpperCase()}`,
          'email_campaign',
          result.campaignId,
          'berhasil',
          `Mode: ${result.deliveryMode} | Penerima: ${result.totalRecipients} | Terkirim: ${result.sentCount} | Antre: ${result.queuedCount} | Lampiran: ${attachmentFiles.length}`
        );

        res.status(201).json({ ok: true, ...result });
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Gagal memproses pengiriman email.', code: 400 });
      }
    }
  );

  app.post(
    '/api/email/campaigns/:id/pause',
    requireAuth,
    requirePermission('email', 'create'),
    (req: AuthenticatedRequest, res) => {
      const db = getDb();
      const user = req.authUser!;
      const id = String(req.params.id);
      const cmp = db.prepare('SELECT status FROM email_campaigns WHERE id = ?').get(id) as { status: string } | undefined;
      if (!cmp) {
        res.status(404).json({ error: 'Kampanye email tidak ditemukan.', code: 404 });
        return;
      }
      if (!['terjadwal', 'sedang_dikirim', 'dalam_antrean', 'menunggu_percobaan_ulang'].includes(cmp.status)) {
        res.status(409).json({
          error: 'Hanya kampanye terjadwal atau yang sedang mengantre yang dapat ditunda/dijeda.',
          code: 409,
        });
        return;
      }
      db.prepare('UPDATE email_campaigns SET paused = 1 WHERE id = ?').run(id);
      writeAuditLog(db, user, 'EMAIL_CAMPAIGN_PAUSE', 'email_campaign', id, 'berhasil', `Jadwal/antrean ditunda (${cmp.status})`);
      res.json({ ok: true, paused: true, status: cmp.status });
    }
  );

  app.post(
    '/api/email/campaigns/:id/resume',
    requireAuth,
    requirePermission('email', 'create'),
    async (req: AuthenticatedRequest, res) => {
      const db = getDb();
      const user = req.authUser!;
      const id = String(req.params.id);
      const cmp = db.prepare('SELECT status, cancelled_at FROM email_campaigns WHERE id = ?').get(id) as { status: string; cancelled_at: string | null } | undefined;
      if (!cmp) {
        res.status(404).json({ error: 'Kampanye email tidak ditemukan.', code: 404 });
        return;
      }
      if (cmp.cancelled_at || cmp.status === 'dibatalkan') {
        res.status(409).json({ error: 'Kampanye yang sudah dibatalkan tidak dapat dilanjutkan.', code: 409 });
        return;
      }
      if (cmp.status === 'terjadwal') {
        db.prepare('UPDATE email_campaigns SET paused = 0 WHERE id = ?').run(id);
        writeAuditLog(db, user, 'EMAIL_CAMPAIGN_RESUME', 'email_campaign', id, 'berhasil', 'Penjadwalan diaktifkan kembali');
        res.json({ ok: true, paused: false, status: 'terjadwal', processed: 0, remaining: 0 });
        return;
      }
      db.prepare("UPDATE email_campaigns SET paused = 0, status = 'sedang_dikirim' WHERE id = ?").run(id);
      const chunk = await processQueuedCampaignChunk(db, id, 15);
      if (chunk.remaining > 0 && chunk.status === 'sedang_dikirim') {
        scheduleCampaignQueueTick(db, id, 150);
      }
      writeAuditLog(db, user, 'EMAIL_CAMPAIGN_RESUME', 'email_campaign', id, 'berhasil', `Diproses: ${chunk.processed}, Sisa: ${chunk.remaining}`);
      res.json({ ok: true, ...chunk });
    }
  );

  app.post(
    '/api/email/campaigns/:id/process-next',
    requireAuth,
    requirePermission('email', 'create'),
    async (req: AuthenticatedRequest, res) => {
      const db = getDb();
      const id = String(req.params.id);
      const chunk = await processQueuedCampaignChunk(db, id, 15);
      res.json({ ok: true, ...chunk });
    }
  );

  app.patch(
    '/api/email/campaigns/:id/schedule',
    requireAuth,
    requirePermission('email', 'create'),
    (req: AuthenticatedRequest, res) => {
      const db = getDb();
      const user = req.authUser!;
      const id = String(req.params.id);
      const scheduledAt = String(req.body?.scheduledAt || '').trim();
      const timezone = String(req.body?.timezone || 'Asia/Jakarta').trim();
      if (!scheduledAt) {
        res.status(400).json({ error: 'Waktu penjadwalan baru wajib diisi.', code: 400 });
        return;
      }
      try {
        const result = rescheduleEmailCampaign(db, id, scheduledAt, timezone);
        writeAuditLog(
          db,
          user,
          'EMAIL_CAMPAIGN_RESCHEDULE',
          'email_campaign',
          id,
          'berhasil',
          `Jadwal diperbarui ke ${result.scheduledAt} (${result.timezone})`
        );
        res.json(result);
      } catch (err) {
        res.status(409).json({
          error: err instanceof Error ? err.message : 'Gagal memperbarui jadwal kampanye.',
          code: 409,
        });
      }
    }
  );

  app.patch(
    '/api/email/campaigns/:id',
    requireAuth,
    requirePermission('email', 'create'),
    (req: AuthenticatedRequest, res) => {
      const db = getDb();
      const user = req.authUser!;
      const id = String(req.params.id);

      let nextAudienceFilter:
        | {
            mode: 'single' | 'bulk';
            allActive?: boolean;
            roles?: string[];
            bidang?: string;
            provinceCode?: string;
            batchId?: string;
            manualEmails?: string[];
          }
        | undefined;
      let resolvedRecipientCount: number | undefined;
      if (req.body?.audienceFilter !== undefined && typeof req.body.audienceFilter === 'object' && req.body.audienceFilter !== null) {
        const rawFilter = req.body.audienceFilter as Record<string, unknown>;
        nextAudienceFilter = {
          mode: rawFilter.mode === 'bulk' ? 'bulk' : 'single',
          allActive: Boolean(rawFilter.allActive),
          roles: Array.isArray(rawFilter.roles) ? rawFilter.roles.map(String) : undefined,
          bidang: rawFilter.bidang ? String(rawFilter.bidang) : undefined,
          provinceCode: rawFilter.provinceCode ? String(rawFilter.provinceCode) : undefined,
          batchId: rawFilter.batchId ? String(rawFilter.batchId) : undefined,
          manualEmails: Array.isArray(rawFilter.manualEmails) ? rawFilter.manualEmails.map(String) : undefined,
        };
        const resolved = resolveEmailAudience(db, nextAudienceFilter);
        resolvedRecipientCount = resolved.recipients.length;
        if (resolvedRecipientCount === 0) {
          res.status(400).json({ error: 'Tidak ada alamat email penerima yang valid dari kriteria audiens tersebut.', code: 400 });
          return;
        }
      }

      let nextTemplateId: string | null | undefined = undefined;
      if (req.body?.templateId !== undefined) {
        nextTemplateId = req.body.templateId ? String(req.body.templateId).trim() : null;
        if (nextTemplateId) {
          const tplRow = db.prepare('SELECT is_active FROM email_templates WHERE id = ?').get(nextTemplateId) as
            | { is_active: number }
            | undefined;
          if (!tplRow) {
            res.status(404).json({ error: 'Templat yang dipilih tidak ditemukan.', code: 404 });
            return;
          }
          if (Number(tplRow.is_active) === 0) {
            res.status(409).json({ error: 'Templat yang dipilih berstatus nonaktif.', code: 409 });
            return;
          }
        }
      }

      let nextAttachmentFiles: { fileId: string; fileName: string; mimeType: string; sizeBytes: number }[] | undefined = undefined;
      if (req.body?.attachmentFileIds !== undefined) {
        const ids = Array.isArray(req.body.attachmentFileIds) ? req.body.attachmentFileIds.map(String).filter(Boolean) : [];
        nextAttachmentFiles = [];
        for (const fid of ids) {
          const fRow = db.prepare('SELECT * FROM stored_files WHERE id = ?').get(fid) as Record<string, unknown> | undefined;
          if (!fRow || Number(fRow.is_archived || 0) === 1) {
            res.status(404).json({ error: `Berkas lampiran ${fid} tidak ditemukan atau sudah diarsipkan.`, code: 404 });
            return;
          }
          if (!canAccessStoredFile(db, user, fid).allowed) {
            res.status(403).json({ error: `Tidak ada izin akses untuk berkas lampiran ${String(fRow.original_name || fid)}.`, code: 403 });
            return;
          }
          const fName = String(fRow.original_name || 'lampiran');
          if (BLOCKED_ATTACHMENT_EXTS.has(path.extname(fName).toLowerCase())) {
            res.status(422).json({ error: `Lampiran ${fName} memiliki ekstensi terlarang.`, code: 422 });
            return;
          }
          nextAttachmentFiles.push({
            fileId: String(fRow.id),
            fileName: fName,
            mimeType: String(fRow.mime_type || 'application/octet-stream'),
            sizeBytes: Number(fRow.size_bytes || 0),
          });
        }
      }

      try {
        const result = updateScheduledCampaign(db, id, {
          title: req.body?.title !== undefined ? String(req.body.title) : undefined,
          templateId: nextTemplateId,
          subject: req.body?.subject !== undefined ? String(req.body.subject) : undefined,
          bodyText: req.body?.bodyText !== undefined ? String(req.body.bodyText) : undefined,
          bodyHtml:
            req.body?.bodyHtml !== undefined
              ? req.body.bodyHtml
                ? sanitizeEmailHtmlFragment(String(req.body.bodyHtml))
                : null
              : undefined,
          audienceFilter: nextAudienceFilter,
          resolvedRecipientCount,
          attachmentFiles: nextAttachmentFiles,
          updatedBy: user.id,
          paused: req.body?.paused !== undefined ? Boolean(req.body.paused) : undefined,
          scheduledAt:
            req.body?.scheduledAt !== undefined
              ? req.body.scheduledAt
                ? String(req.body.scheduledAt)
                : null
              : undefined,
          timezone: req.body?.timezone ? String(req.body.timezone) : 'Asia/Jakarta',
        });
        writeAuditLog(
          db,
          user,
          'EMAIL_CAMPAIGN_EDIT',
          'email_campaign',
          id,
          'berhasil',
          `Status: ${result.status} | Penerima: ${result.totalRecipients}${result.scheduledAt ? ` | Jadwal: ${result.scheduledAt}` : ''}`
        );
        res.json(result);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Gagal memperbarui kampanye email.';
        const statusCode = msg.includes('tidak ditemukan') ? 404 : msg.includes('sudah terkirim') ? 409 : 400;
        res.status(statusCode).json({ error: msg, code: statusCode });
      }
    }
  );

  app.delete(
    '/api/email/campaigns/:id',
    requireAuth,
    requirePermission('email', 'create'),
    (req: AuthenticatedRequest, res) => {
      const db = getDb();
      const user = req.authUser!;
      const id = String(req.params.id);
      try {
        const result = deleteEmailCampaign(db, id);
        writeAuditLog(db, user, 'EMAIL_CAMPAIGN_DELETE', 'email_campaign', id, 'berhasil', `Dihapus: ${result.title}`);
        res.json({ ok: true });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Gagal menghapus kampanye email.';
        const statusCode = msg.includes('tidak ditemukan') ? 404 : 409;
        res.status(statusCode).json({ error: msg, code: statusCode });
      }
    }
  );

  app.post(
    '/api/email/campaigns/:id/cancel',
    requireAuth,
    requirePermission('email', 'create'),
    (req: AuthenticatedRequest, res) => {
      const db = getDb();
      const user = req.authUser!;
      const id = String(req.params.id);
      const cmp = db.prepare('SELECT status FROM email_campaigns WHERE id = ?').get(id) as { status: string } | undefined;
      if (!cmp) {
        res.status(404).json({ error: 'Kampanye email tidak ditemukan.', code: 404 });
        return;
      }
      if (!['draft', 'terjadwal', 'dalam_antrean', 'sedang_dikirim', 'menunggu_percobaan_ulang'].includes(cmp.status)) {
        res.status(409).json({ error: 'Hanya draf, terjadwal, atau kampanye yang sedang mengantre yang dapat dibatalkan.', code: 409 });
        return;
      }
      const now = new Date().toISOString();
      db.prepare(
        "UPDATE email_campaigns SET status = 'dibatalkan', paused = 1, cancelled_at = ?, queued_count = 0, locked_by = NULL, locked_at = NULL, next_retry_at = NULL WHERE id = ?"
      ).run(now, id);
      db.prepare(
        "UPDATE email_queue SET queue_status = 'dibatalkan', cancelled_at = ?, processed_at = ? WHERE campaign_id = ? AND queue_status IN ('dalam_antrean', 'menunggu_percobaan_ulang')"
      ).run(now, now, id);
      writeAuditLog(db, user, 'EMAIL_CAMPAIGN_CANCEL', 'email_campaign', id, 'berhasil', 'Dibatalkan oleh operator.');
      res.json({ ok: true });
    }
  );

  app.post(
    '/api/email/campaigns/:id/retry',
    requireAuth,
    requirePermission('email', 'create'),
    async (req: AuthenticatedRequest, res) => {
      const db = getDb();
      const user = req.authUser!;
      const id = String(req.params.id);
      const result = await retryCampaignFailedLogs(db, id);
      writeAuditLog(db, user, 'EMAIL_CAMPAIGN_RETRY', 'email_campaign', id, 'berhasil', `Ulang: ${result.retried}, Berhasil: ${result.succeeded}`);
      res.json({ ok: true, ...result });
    }
  );

  app.get('/api/email/logs/export', requireAuth, requirePermission('email', 'view'), (req: AuthenticatedRequest, res) => {
    const db = getDb();
    const user = req.authUser!;
    const campaignId = req.query.campaignId ? String(req.query.campaignId) : undefined;
    const csv = exportCampaignLogsCsv(db, campaignId);
    writeAuditLog(db, user, 'EXPORT_EMAIL_LOGS_CSV', 'email_logs', campaignId || 'all', 'berhasil', 'Ekspor log email CSV');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="satu-dpbi-email-logs.csv"');
    res.send(csv);
  });

  // ---------------------------------------------------------------------------
  // PENGINGAT AKUN TIDAK AKTIF (7 / 14 / 30 HARI) — SUPER ADMIN
  // ---------------------------------------------------------------------------
  app.get('/api/email/inactive-reminders', requireAuth, requirePermission('email', 'view'), (req: AuthenticatedRequest, res) => {
    if (!['super_admin', 'wakil_super_admin'].includes(req.authUser!.role)) {
      res.status(403).json({ error: 'Hanya Super Admin atau Wakil Super Admin yang dapat mengelola pengingat akun tidak aktif.', code: 403 });
      return;
    }
    const db = getDb();
    res.json({ ok: true, ...getInactiveReminderOverview(db) });
  });

  app.patch('/api/email/inactive-reminders/config', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    if (user.role !== 'super_admin') {
      res.status(403).json({ error: 'Hanya Super Admin yang dapat mengubah konfigurasi pengingat tidak aktif.', code: 403 });
      return;
    }
    const db = getDb();
    const enabled = Boolean(req.body?.enabled);
    const dailyLimit = Math.max(1, Math.min(500, Math.round(Number(req.body?.dailyLimit ?? 50) || 50)));
    const now = new Date().toISOString();
    const stmt = db.prepare(
      `INSERT INTO system_settings (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    );
    stmt.run('inactive_reminder_enabled', enabled ? 'true' : 'false', now);
    stmt.run('inactive_reminder_daily_limit', String(dailyLimit), now);
    writeAuditLog(
      db,
      user,
      'UPDATE_INACTIVE_REMINDER_CONFIG',
      'system_settings',
      'inactive_reminder',
      'berhasil',
      `Aktif=${enabled} | Batas harian=${dailyLimit}`
    );
    res.json({ ok: true, config: { enabled, dailyLimit } });
  });

  app.post('/api/email/inactive-reminders/run', requireAuth, async (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    if (user.role !== 'super_admin') {
      res.status(403).json({ error: 'Hanya Super Admin yang dapat menjalankan sapuan pengingat tidak aktif.', code: 403 });
      return;
    }
    const db = getDb();
    const summary = await runInactiveLoginReminderSweep(db, {
      actorId: user.id,
      actorName: user.fullName,
      forceEvenIfDisabled: Boolean(req.body?.forceEvenIfDisabled),
    });
    writeAuditLog(
      db,
      user,
      'RUN_INACTIVE_REMINDER_SWEEP',
      'inactive_reminder',
      'manual_run',
      'berhasil',
      `Diperiksa: ${summary.checkedUsers} | Terkirim: ${summary.sentCount} | Ditahan limit: ${summary.skippedLimitCount}`
    );
    res.json({ ok: true, summary, overview: getInactiveReminderOverview(db) });
  });

  app.post('/api/email/inactive-reminders/exclusions', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    if (user.role !== 'super_admin') {
      res.status(403).json({ error: 'Hanya Super Admin yang dapat mengecualikan akun dari pengingat.', code: 403 });
      return;
    }
    const userId = String(req.body?.userId || '').trim();
    const reason = String(req.body?.reason || 'Dikecualikan oleh Super Admin').trim().slice(0, 200);
    if (!userId) {
      res.status(400).json({ error: 'ID pengguna wajib disertakan.', code: 400 });
      return;
    }
    const db = getDb();
    const target = db.prepare('SELECT id, email FROM users WHERE id = ?').get(userId) as { id: string; email: string } | undefined;
    if (!target) {
      res.status(404).json({ error: 'Pengguna tidak ditemukan.', code: 404 });
      return;
    }
    db.prepare(
      `INSERT INTO inactive_reminder_exclusions (user_id, reason, excluded_by_id, excluded_by_name, created_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET reason = excluded.reason, excluded_by_id = excluded.excluded_by_id, excluded_by_name = excluded.excluded_by_name, created_at = excluded.created_at`
    ).run(userId, reason, user.id, user.fullName, new Date().toISOString());
    writeAuditLog(db, user, 'EXCLUDE_INACTIVE_REMINDER_USER', 'user', userId, 'berhasil', `${target.email}: ${reason}`);
    res.status(201).json({ ok: true, overview: getInactiveReminderOverview(db) });
  });

  app.delete('/api/email/inactive-reminders/exclusions/:userId', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    if (user.role !== 'super_admin') {
      res.status(403).json({ error: 'Hanya Super Admin yang dapat mencabut pengecualian akun.', code: 403 });
      return;
    }
    const userId = String(req.params.userId || '').trim();
    const db = getDb();
    db.prepare('DELETE FROM inactive_reminder_exclusions WHERE user_id = ?').run(userId);
    writeAuditLog(db, user, 'UNEXCLUDE_INACTIVE_REMINDER_USER', 'user', userId, 'berhasil', 'Pengecualian pengingat dicabut');
    res.json({ ok: true, overview: getInactiveReminderOverview(db) });
  });

  // ---------------------------------------------------------------------------
  // EMAIL PROMOSI PUBLIKASI & UNSUBSCRIBE TERPISAH (v4.10.0)
  // ---------------------------------------------------------------------------
  app.get('/api/email/promo/publications', requireAuth, requirePermission('email', 'view'), (_req, res) => {
    const db = getDb();
    const posts = db
      .prepare(
        `SELECT id, COALESCE(content_type, 'berita') AS content_type, title, slug, category, summary, cover_image_url, published_at
         FROM blog_posts
         WHERE status IN ('diterbitkan', 'dikoreksi')
         ORDER BY COALESCE(published_at, updated_at) DESC
         LIMIT 40`
      )
      .all() as Record<string, unknown>[];

    const programs = db
      .prepare(
        `SELECT id, name, category, summary, status, updated_at
         FROM flagship_programs
         WHERE status IN ('aktif', 'dibuka')
         ORDER BY updated_at DESC
         LIMIT 20`
      )
      .all() as Record<string, unknown>[];

    const announcements = db
      .prepare(
        `SELECT id, title, slug, category, summary, published_at
         FROM announcements
         WHERE status = 'terbit'
         ORDER BY COALESCE(published_at, created_at) DESC
         LIMIT 20`
      )
      .all() as Record<string, unknown>[];

    const items = [
      ...posts.map((p) => {
        const ctype = String(p.content_type || 'berita');
        const pathPrefix = ctype === 'artikel' ? '/artikel' : ctype === 'opini' ? '/opini' : '/berita';
        return {
          id: String(p.id),
          contentType: ctype,
          title: String(p.title),
          category: String(p.category || ctype.toUpperCase()),
          summary: String(p.summary || ''),
          thumbnailUrl: p.cover_image_url ? String(p.cover_image_url) : null,
          url: `${pathPrefix}/${encodeURIComponent(String(p.slug))}`,
          publishedAt: p.published_at ? String(p.published_at) : null,
        };
      }),
      ...programs.map((pr) => ({
        id: String(pr.id),
        contentType: 'program',
        title: String(pr.name),
        category: String(pr.category || 'Program Resmi'),
        summary: String(pr.summary || ''),
        thumbnailUrl: null,
        url: '/program',
        publishedAt: pr.updated_at ? String(pr.updated_at) : null,
      })),
      ...announcements.map((a) => ({
        id: String(a.id),
        contentType: 'pengumuman',
        title: String(a.title),
        category: String(a.category || 'Pengumuman Resmi'),
        summary: String(a.summary || ''),
        thumbnailUrl: null,
        url: `/pengumuman/${encodeURIComponent(String(a.slug || a.id))}`,
        publishedAt: a.published_at ? String(a.published_at) : null,
      })),
    ];

    res.json({ publications: items });
  });

  app.post('/api/email/promo/estimate', requireAuth, requirePermission('email', 'view'), (req, res) => {
    const db = getDb();
    const filter = (req.body?.filter || {}) as Record<string, unknown>;
    const frequencyCapHours =
      req.body?.disableFrequencyCap === true ? 0 : Math.max(0, Math.min(168, Number(req.body?.frequencyCapHours ?? 24) || 24));
    const resolved = resolvePromoAudienceWithOptOut(
      db,
      {
        mode: filter.mode === 'bulk' ? 'bulk' : 'single',
        allActive: Boolean(filter.allActive),
        roles: Array.isArray(filter.roles) ? filter.roles.map(String) : undefined,
        bidang: filter.bidang ? String(filter.bidang) : undefined,
        provinceCode: filter.provinceCode ? String(filter.provinceCode) : undefined,
        batchId: filter.batchId ? String(filter.batchId) : undefined,
        manualEmails: Array.isArray(filter.manualEmails) ? filter.manualEmails.map(String) : undefined,
        includeVerifiedPartners: Boolean(filter.includeVerifiedPartners),
      },
      frequencyCapHours
    );
    res.json({
      totalMatched: resolved.totalMatched,
      eligibleCount: resolved.recipients.length,
      optedOutExcludedCount: resolved.optedOutExcludedCount,
      cappedRecentCount: resolved.cappedRecentCount,
      truncatedByLimit: resolved.truncatedByLimit,
      sample: resolved.recipients.slice(0, 12).map((r) => ({
        email: r.email,
        fullName: r.fullName,
        jabatan: r.jabatan,
        provinsi: r.provinsi,
      })),
    });
  });

  app.post('/api/email/promo/send', requireAuth, requirePermission('email', 'create'), async (req: AuthenticatedRequest, res) => {
    const db = getDb();
    const user = req.authUser!;
    const throttle = checkGenericThrottle(`email-promo-send:${user.id}`, 10, 60_000);
    if (!throttle.allowed) {
      res.status(429).json({ error: `Batas laju pengiriman tercapai. Tunggu ${throttle.retryAfterSec} detik.`, code: 429 });
      return;
    }

    const title = String(req.body?.title || '').trim();
    const subject = String(req.body?.subject || '').trim();
    const bodyText = String(req.body?.bodyText || '').trim();
    const bodyHtml = req.body?.bodyHtml ? sanitizeEmailHtmlFragment(String(req.body.bodyHtml)) : null;
    const actionMode = (['send_now', 'schedule', 'test_self', 'save_draft'].includes(String(req.body?.actionMode))
      ? String(req.body.actionMode)
      : 'send_now') as 'send_now' | 'schedule' | 'test_self' | 'save_draft';
    const scheduledAt = req.body?.scheduledAt ? String(req.body.scheduledAt) : null;
    const sourceContentType = req.body?.sourceContentType ? String(req.body.sourceContentType) : null;
    const sourceContentId = req.body?.sourceContentId ? String(req.body.sourceContentId) : null;
    const targetUrl = req.body?.tautan ? String(req.body.tautan).trim() : '';
    const filter = (req.body?.audienceFilter || {}) as Record<string, unknown>;
    const frequencyCapHours =
      req.body?.disableFrequencyCap === true ? 0 : Math.max(0, Math.min(168, Number(req.body?.frequencyCapHours ?? 24) || 24));

    if (!subject || !bodyText) {
      res.status(422).json({ error: 'Subjek dan isi email promosi wajib diisi.', code: 422 });
      return;
    }

    const resolved =
      actionMode === 'test_self'
        ? {
            recipients: [
              {
                userId: user.id,
                email: user.email,
                fullName: user.fullName,
                jabatan: user.roleLabel,
                provinsi: user.provinceName || 'Nasional',
                angkatan: 'Nasional',
              },
            ],
            totalMatched: 1,
            optedOutExcludedCount: 0,
            cappedRecentCount: 0,
          }
        : resolvePromoAudienceWithOptOut(
            db,
            {
              mode: filter.mode === 'bulk' ? 'bulk' : 'single',
              allActive: Boolean(filter.allActive),
              roles: Array.isArray(filter.roles) ? filter.roles.map(String) : undefined,
              bidang: filter.bidang ? String(filter.bidang) : undefined,
              provinceCode: filter.provinceCode ? String(filter.provinceCode) : undefined,
              batchId: filter.batchId ? String(filter.batchId) : undefined,
              manualEmails: Array.isArray(filter.manualEmails) ? filter.manualEmails.map(String) : undefined,
              includeVerifiedPartners: Boolean(filter.includeVerifiedPartners),
            },
            frequencyCapHours
          );

    if (resolved.recipients.length === 0) {
      res.status(400).json({
        error: 'Tidak ada penerima opt-in yang memenuhi kriteria (kemungkinan sudah berhenti berlangganan atau terkena frequency cap 24 jam).',
        code: 400,
      });
      return;
    }

    if (actionMode === 'send_now' && resolved.recipients.length > 1 && !hasScopedUserPermission(user, 'email', 'publish')) {
      res.status(403).json({ error: 'Pengiriman promosi massal memerlukan izin publish email.', code: 403 });
      return;
    }

    try {
      const appUrl = (process.env.APP_URL || 'https://satu.dutapelajarberbudaya.web.id').replace(/\/$/, '');
      const fullLink = targetUrl ? (targetUrl.startsWith('/') ? `${appUrl}${targetUrl}` : targetUrl) : appUrl;
      const result = await executeEmailCampaign(db, {
        title: title || `[Promosi Publikasi] ${subject}`,
        subject,
        bodyText,
        bodyHtml,
        campaignType: 'promosi_publikasi',
        sourceContentType,
        sourceContentId,
        tautan: fullLink,
        namaProgram: title || subject,
        audienceFilter: {
          mode: resolved.recipients.length > 1 ? 'bulk' : 'single',
          allActive: Boolean(filter.allActive),
          roles: Array.isArray(filter.roles) ? filter.roles.map(String) : undefined,
          bidang: filter.bidang ? String(filter.bidang) : undefined,
          provinceCode: filter.provinceCode ? String(filter.provinceCode) : undefined,
          batchId: filter.batchId ? String(filter.batchId) : undefined,
          manualEmails: Array.isArray(filter.manualEmails) ? filter.manualEmails.map(String) : undefined,
        },
        recipients: resolved.recipients,
        actionMode,
        scheduledAt,
        createdBy: user.id,
        createdByName: user.fullName,
      });

      writeAuditLog(
        db,
        user,
        'EMAIL_PROMO_SEND',
        'email_campaign',
        result.campaignId,
        'berhasil',
        `Promo=${sourceContentType || 'custom'} | Terkirim=${result.sentCount} | OptOutDilewati=${resolved.optedOutExcludedCount}`
      );
      res.status(201).json({
        ok: true,
        ...result,
        optedOutExcludedCount: resolved.optedOutExcludedCount,
        cappedRecentCount: resolved.cappedRecentCount,
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Gagal mengirim email promosi.', code: 400 });
    }
  });

  app.get('/api/public/email/unsubscribe', (req, res) => {
    const token = String(req.query.token || '').trim();
    if (!token || token.length < 16) {
      res.status(400).json({ error: 'Token preferensi email promosi tidak valid.', code: 400 });
      return;
    }
    const db = getDb();
    const row = db
      .prepare('SELECT email, opt_in_promo, unsubscribed_at, unsubscribe_reason FROM promotional_email_preferences WHERE unsubscribe_token = ? LIMIT 1')
      .get(token) as { email: string; opt_in_promo: number; unsubscribed_at: string | null; unsubscribe_reason: string } | undefined;
    if (!row) {
      res.status(404).json({ error: 'Tautan preferensi email promosi tidak ditemukan.', code: 404 });
      return;
    }
    const [localPart, domain] = String(row.email).split('@');
    const maskedEmail =
      localPart && domain
        ? `${localPart.slice(0, 2)}${'*'.repeat(Math.max(2, localPart.length - 2))}@${domain}`
        : '***';
    res.json({
      maskedEmail,
      optInPromo: Number(row.opt_in_promo ?? 1) === 1,
      unsubscribedAt: row.unsubscribed_at,
      reason: row.unsubscribe_reason || '',
    });
  });

  app.post('/api/public/email/unsubscribe', (req, res) => {
    const token = String(req.body?.token || '').trim();
    if (!token || token.length < 16) {
      res.status(400).json({ error: 'Token preferensi email promosi tidak valid.', code: 400 });
      return;
    }
    const db = getDb();
    const row = db
      .prepare('SELECT email FROM promotional_email_preferences WHERE unsubscribe_token = ? LIMIT 1')
      .get(token) as { email: string } | undefined;
    if (!row) {
      res.status(404).json({ error: 'Tautan preferensi tidak ditemukan.', code: 404 });
      return;
    }
    const optInPromo = req.body?.optIn === true ? 1 : 0;
    const reason = String(req.body?.reason || '').trim().slice(0, 280);
    const now = new Date().toISOString();
    db.prepare(
      `UPDATE promotional_email_preferences
       SET opt_in_promo = ?,
           unsubscribed_at = CASE WHEN ? = 0 THEN ? ELSE unsubscribed_at END,
           unsubscribe_reason = CASE WHEN ? != '' THEN ? ELSE unsubscribe_reason END,
           updated_at = ?
       WHERE unsubscribe_token = ?`
    ).run(optInPromo, optInPromo, now, reason, reason, now, token);

    res.json({
      ok: true,
      optInPromo: optInPromo === 1,
      message:
        optInPromo === 1
          ? 'Langganan email promosi & publikasi SATU DPBI diaktifkan kembali.'
          : 'Anda telah berhenti berlangganan email promosi & publikasi. Email keamanan akun, verifikasi, dan administrasi resmi tetap dikirimkan sebagaimana mestinya.',
    });
  });

  app.get('/api/public/email/click/:campaignId/:logId', (req, res) => {
    const db = getDb();
    const campaignId = String(req.params.campaignId || '').trim();
    const logId = String(req.params.logId || '').trim();
    const rawUrl = String(req.query.url || '/').trim();
    const appOrigin = (process.env.APP_URL || 'https://satu.dutapelajarberbudaya.web.id').replace(/\/$/, '');
    let safeRedirect = '/';
    if (rawUrl.startsWith('/') && !rawUrl.startsWith('//')) {
      safeRedirect = rawUrl;
    } else if (rawUrl.startsWith(appOrigin) || rawUrl.startsWith('http://localhost:3000')) {
      safeRedirect = rawUrl;
    }

    try {
      const exists = db.prepare('SELECT id FROM email_campaigns WHERE id = ? LIMIT 1').get(campaignId);
      if (exists) {
        db.prepare(
          'INSERT INTO email_promo_clicks (id, campaign_id, email_log_id, target_url, clicked_at) VALUES (?, ?, ?, ?, ?)'
        ).run(`epc-${crypto.randomUUID().slice(0, 10)}`, campaignId, logId, safeRedirect, new Date().toISOString());
        db.prepare('UPDATE email_campaigns SET click_count = COALESCE(click_count, 0) + 1 WHERE id = ?').run(campaignId);
      }
    } catch {
      // ignore click log error and still redirect safely
    }
    res.redirect(302, safeRedirect);
  });
}

function pParamsGuard(params: string[], prov: string) {
  params.push(prov);
}
