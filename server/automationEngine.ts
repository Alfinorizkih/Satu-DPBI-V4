import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { generatePromoCopy, normalizePromoContentType } from '../src/lib/publicationPromo';
import { getDb, IS_DEMO_MODE } from './db';
import { createNotificationIdempotent, writeAuditLog } from './security';

export interface AutomationEventResult {
  ruleKey: string;
  executed: boolean;
  skippedReason?: string;
  status: 'berhasil' | 'gagal' | 'dilewati';
  executionId?: string;
  summary: string;
}

function commandExists(cmd: string): boolean {
  try {
    const out = execFileSync('which', [cmd], { stdio: ['ignore', 'pipe', 'ignore'] }).toString('utf8').trim();
    return out.length > 0;
  } catch {
    return false;
  }
}

export function getHostingReadinessSnapshot() {
  const smtpHost = Boolean(process.env.SMTP_HOST?.trim());
  const smtpPort = Boolean(process.env.SMTP_PORT?.trim());
  const smtpUser = Boolean(process.env.SMTP_USER?.trim());
  const smtpPass = Boolean(process.env.SMTP_PASS?.trim());
  const smtpConfigured = smtpHost && smtpUser && smtpPass;

  const cronSecretConfigured = Boolean(process.env.CRON_SECRET && process.env.CRON_SECRET.trim().length >= 8);
  const passengerDetected = Boolean(
    process.env.PASSENGER_APP_ENV ||
      process.env.IN_PASSENGER ||
      String(process.env.SERVER_SOFTWARE || '').toLowerCase().includes('passenger')
  );

  const pdftotextAvailable = commandExists('pdftotext');
  const ghostscriptAvailable = commandExists('gs');

  return {
    mode: IS_DEMO_MODE ? 'DEMO_SIMULASI' : 'PRODUKSI',
    cronSecretConfigured,
    smtpConfigured,
    smtpDetails: {
      hostSet: smtpHost,
      portSet: smtpPort,
      userSet: smtpUser,
      passSet: smtpPass,
      mode: smtpConfigured ? 'smtp_aktif' : 'sandbox_lokal',
    },
    passengerDetected,
    binaries: {
      pdftotext: pdftotextAvailable,
      ghostscript: ghostscriptAvailable,
    },
    timezone: 'Asia/Jakarta',
  };
}

export function dispatchAutomationEvent(
  db: ReturnType<typeof getDb>,
  triggerEvent: string,
  targetId: string,
  payload: Record<string, unknown> = {},
  idempotencySeed?: string
): AutomationEventResult[] {
  const rules = db
    .prepare('SELECT * FROM automation_rules WHERE trigger_event = ?')
    .all(triggerEvent) as Record<string, unknown>[];

  const results: AutomationEventResult[] = [];
  const now = new Date().toISOString();

  for (const r of rules) {
    const ruleKey = String(r.rule_key);
    const isEnabled = Number(r.is_enabled) === 1;
    if (!isEnabled) {
      results.push({
        ruleKey,
        executed: false,
        skippedReason: 'Aturan otomatis sedang dinonaktifkan.',
        status: 'dilewati',
        summary: `${String(r.name)} dilewati (nonaktif).`,
      });
      continue;
    }

    const idemKey = idempotencySeed
      ? `${ruleKey}:${triggerEvent}:${targetId}:${idempotencySeed}`
      : `${ruleKey}:${triggerEvent}:${targetId}:${now.slice(0, 16)}`;

    const existing = db
      .prepare('SELECT id, status FROM automation_executions WHERE idempotency_key = ? LIMIT 1')
      .get(idemKey) as { id: string; status: string } | undefined;

    if (existing) {
      results.push({
        ruleKey,
        executed: false,
        skippedReason: 'Idempotency guard mencegah eksekusi ganda.',
        status: 'dilewati',
        executionId: existing.id,
        summary: `${String(r.name)} sudah dieksekusi sebelumnya.`,
      });
      continue;
    }

    const execId = crypto.randomUUID();
    const maxRetries = Math.max(1, Math.min(5, Number(r.max_retries || 2)));
    let attemptCount = 0;
    let status: 'berhasil' | 'gagal' = 'berhasil';
    let summary = '';
    let errorMessage: string | null = null;

    while (attemptCount < maxRetries) {
      attemptCount += 1;
      try {
        if (ruleKey === 'rule_account_personnel_sync') {
          const userId = payload.userId ? String(payload.userId) : null;
          if (userId && targetId) {
            db.prepare('UPDATE personnel SET user_id = COALESCE(user_id, ?), updated_at = ? WHERE id = ?').run(
              userId,
              now,
              targetId
            );
          }
          summary = `Sinkronisasi akun & personalia dijalankan untuk target ${targetId}.`;
        } else if (ruleKey === 'rule_doc_verification_notify') {
          const userId = payload.userId ? String(payload.userId) : '';
          const docLabel = String(payload.docLabel || 'Dokumen Personalia');
          const verStatus = String(payload.status || 'diperbarui');
          if (userId) {
            createNotificationIdempotent(db, {
              userId,
              title: `Status Dokumen: ${docLabel}`,
              message: `Dokumen "${docLabel}" kini berstatus ${verStatus}.`,
              category: 'Personalia',
              targetPath: '/personalia',
              eventKey: `auto-doc:${targetId}:${verStatus}:${now.slice(0, 13)}`,
            });
          }
          summary = `Notifikasi verifikasi dokumen (${docLabel} → ${verStatus}) dicatat.`;
        } else if (ruleKey === 'rule_approved_pub_promo_ready') {
          const title = String(payload.title || targetId);
          const normType = normalizePromoContentType(String(payload.contentType || 'berita'));
          let slug = targetId;
          let subtitle = '';
          let excerpt = '';
          let bodyMarkdown = '';
          let category = '';
          let authorName = String(payload.authorName || 'Tim Redaksi DPBI');
          let recTitle = title;

          if (['berita', 'artikel', 'opini', 'analisis', 'edukasi', 'ulasan'].includes(normType)) {
            const post = db.prepare('SELECT * FROM blog_posts WHERE id = ? LIMIT 1').get(targetId) as Record<string, unknown> | undefined;
            if (post) {
              recTitle = String(post.title || title);
              slug = String(post.slug || targetId);
              subtitle = String(post.subtitle || '');
              excerpt = String(post.excerpt || '');
              bodyMarkdown = String(post.body_markdown || '');
              category = String(post.category || '');
              authorName = String(post.author_name || authorName);
            }
          } else if (normType === 'pengumuman') {
            const ann = db.prepare('SELECT * FROM announcements WHERE id = ? LIMIT 1').get(targetId) as Record<string, unknown> | undefined;
            if (ann) {
              recTitle = String(ann.title || title);
              slug = String(ann.slug || targetId);
              subtitle = String(ann.scope || '');
              excerpt = String(ann.body || '').slice(0, 200);
              bodyMarkdown = String(ann.body || '');
              category = String(ann.category || 'Pengumuman');
              authorName = String(ann.author_name || authorName);
            }
          }

          const copy = generatePromoCopy({
            id: targetId,
            contentType: normType,
            title: recTitle,
            subtitle,
            excerpt,
            bodyMarkdown,
            category,
            authorName,
            slug,
          });
          const queueDedupeKey = `auto-ready:${normType}:${targetId}`;
          const alreadyQueued = db
            .prepare("SELECT id FROM publication_distributions WHERE dedupe_key = ? AND status != 'dibatalkan' LIMIT 1")
            .get(queueDedupeKey);
          if (!alreadyQueued) {
            db.prepare(
              `INSERT INTO publication_distributions
               (id, content_type, content_id, content_title, promo_title, promo_summary, short_description,
                target_channels_json, send_email, email_campaign_id, dedupe_key, status, recipient_count, channel_posts_count,
                dispatched_by_id, dispatched_by_name, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, '[]', 0, NULL, ?, 'siap_promosi', 0, 0, 'system', 'Sistem Otomatisasi Promosi', ?)`
            ).run(
              `pdist-${crypto.randomUUID().slice(0, 10)}`,
              normType,
              targetId,
              recTitle,
              copy.promoTitle,
              copy.promoSummary,
              copy.shortDescription,
              queueDedupeKey,
              now
            );
          }

          const promoManagers = db
            .prepare("SELECT id FROM users WHERE role IN ('super_admin', 'sekretariat_nasional') AND account_status = 'aktif' LIMIT 8")
            .all() as { id: string }[];
          for (const mgr of promoManagers) {
            createNotificationIdempotent(db, {
              userId: mgr.id,
              title: `Siap Promosi Otomatis: ${recTitle.slice(0, 80)}`,
              message: `Publikasi ${normType} "${recTitle}" otomatis masuk antrean Pusat Promosi (${copy.publicPath}).`,
              category: 'Publikasi',
              targetPath: '/studio-konten',
              eventKey: `auto-promo-ready:${targetId}:${mgr.id}`,
            });
          }
          summary = `Publikasi ${normType} "${recTitle}" otomatis dimasukkan ke antrean Siap Promosi (${copy.publicPath}).`;
        } else if (ruleKey === 'rule_batch_completion_sync') {
          summary = `Transisi angkatan ${targetId} selesai dicatat (${Number(payload.transitionedCount || 0)} duta ke alumni).`;
        } else if (ruleKey === 'rule_document_expiry_alert' || ruleKey === 'rule_mou_expiry_alert') {
          const soonDate = new Date(Date.now() + (ruleKey === 'rule_mou_expiry_alert' ? 30 : 14) * 86400000).toISOString().slice(0, 10);
          if (ruleKey === 'rule_mou_expiry_alert') {
            const partnerDocs = db
              .prepare(
                `SELECT pd.id, pd.title, pd.expires_at, pa.organization_name
                 FROM partner_documents pd
                 JOIN partner_accounts pa ON pa.id = pd.partner_account_id
                 WHERE pd.expires_at IS NOT NULL AND pd.expires_at != '' AND pd.expires_at <= ?`
              )
              .all(soonDate) as Array<{ id: string; title: string; expires_at: string; organization_name: string }>;
            const admins = db
              .prepare("SELECT id FROM users WHERE role IN ('super_admin', 'sekretariat_nasional') AND account_status = 'aktif' LIMIT 6")
              .all() as { id: string }[];
            for (const item of partnerDocs) {
              for (const adm of admins) {
                createNotificationIdempotent(db, {
                  userId: adm.id,
                  title: `Masa Berlaku MoU Mitra: ${item.organization_name}`,
                  message: `Dokumen "${item.title}" berakhir pada ${item.expires_at}.`,
                  category: 'Mitra',
                  targetPath: '/mitra-admin',
                  eventKey: `mou-exp:${item.id}:${adm.id}:${now.slice(0, 10)}`,
                });
              }
            }
            summary = `Pemindaian MoU mitra selesai (${partnerDocs.length} dokumen mendekati atau melewati kedaluwarsa).`;
          } else {
            const expiring = db
              .prepare(
                `SELECT pd.id, pd.label, p.full_name, p.user_id
                 FROM personnel_documents pd
                 JOIN personnel p ON p.id = pd.personnel_id
                 WHERE pd.expires_at IS NOT NULL AND pd.expires_at != '' AND pd.expires_at <= ? AND p.archived_at IS NULL`
              )
              .all(soonDate) as Array<{ id: string; label: string; full_name: string; user_id: string | null }>;
            for (const item of expiring) {
              if (item.user_id) {
                createNotificationIdempotent(db, {
                  userId: item.user_id,
                  title: `Pembaruan Dokumen: ${item.label}`,
                  message: `Dokumen ${item.label} milik ${item.full_name} mendekati atau melewati tanggal kedaluwarsa.`,
                  category: 'Personalia',
                  targetPath: '/personalia',
                  eventKey: `doc-exp:${item.id}:${now.slice(0, 10)}`,
                });
              }
            }
            summary = `Pemindaian kedaluwarsa dokumen selesai (${expiring.length} dokumen terdeteksi).`;
          }
        } else if (ruleKey === 'rule_proposal_approved_sync') {
          summary = `Proposal ${String(payload.referenceNumber || targetId)} disinkronkan ke agenda kalender & daftar tugas pelaksana.`;
        } else if (ruleKey === 'rule_proposal_cancelled_sync') {
          summary = `Proposal ${String(payload.referenceNumber || targetId)} dibatalkan/ditolak (${Number(payload.cancelledEventCount || 0)} agenda & ${Number(payload.cancelledTaskCount || 0)} tugas dihentikan).`;
        } else if (ruleKey === 'rule_official_doc_issued') {
          const docNo = String(payload.officialNumber || targetId);
          const verifyCode = String(payload.verificationCode || '');
          summary = `Dokumen resmi terbit bernomor ${docNo}${verifyCode ? ` (Verifikasi ${verifyCode} aktif)` : ''}.`;
        } else if (ruleKey === 'rule_announcement_notify') {
          summary = `Distribusi pengumuman "${String(payload.title || targetId)}" (${Number(payload.notifiedCount || 0)} penerima) tercatat.`;
        } else if (ruleKey === 'rule_invite_expiry_alert') {
          const soonIso = new Date(Date.now() + 24 * 3600_000).toISOString();
          const soonExp = db
            .prepare(
              `SELECT id, full_name, email, expires_at FROM invitations
               WHERE status IN ('undangan_terkirim', 'aktivasi_dibuka', 'terkirim', 'dibuka')
                 AND used_at IS NULL AND expires_at IS NOT NULL AND expires_at <= ? AND expires_at > ?`
            )
            .all(soonIso, now) as Array<{ id: string; full_name: string; email: string; expires_at: string }>;
          summary = `Pemindaian undangan aktivasi selesai (${soonExp.length} undangan mendekati kedaluwarsa dalam 24 jam).`;
        } else if (ruleKey === 'rule_form_deadline_auto') {
          const closedCount = Number(payload.closedCount || 0);
          summary = `Evaluasi tenggat formulir dinamis selesai (${closedCount} formulir ditutup otomatis).`;
        } else if (ruleKey === 'rule_chat_join_sync') {
          const addedUserIds = Array.isArray(payload.addedUserIds) ? payload.addedUserIds.map(String) : [];
          const roomName = String(payload.roomName || targetId);
          for (const uid of addedUserIds.slice(0, 30)) {
            createNotificationIdempotent(db, {
              userId: uid,
              title: `Bergabung ke Ruang: ${roomName}`,
              message: `Keanggotaan Anda di ruang komunikasi "${roomName}" telah aktif.`,
              category: 'Obrolan',
              targetPath: '/obrolan',
              eventKey: `chat-joined:${targetId}:${uid}:${now.slice(0, 13)}`,
            });
          }
          summary = `Keanggotaan ruang "${roomName}" disinkronkan untuk ${addedUserIds.length} pengguna.`;
        } else {
          summary = `Aturan ${ruleKey} dieksekusi untuk target ${targetId || 'global'}.`;
        }
        status = 'berhasil';
        errorMessage = null;
        break;
      } catch (err) {
        status = 'gagal';
        errorMessage = err instanceof Error ? err.message : 'Eksekusi aturan gagal.';
      }
    }

    const finishedAt = new Date().toISOString();
    db.prepare(
      `INSERT INTO automation_executions (id, rule_key, trigger_event, target_id, idempotency_key, status, attempt_count, summary, error_message, payload_json, created_at, finished_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      execId,
      ruleKey,
      triggerEvent,
      targetId,
      idemKey,
      status,
      attemptCount,
      summary,
      errorMessage,
      JSON.stringify(payload),
      now,
      finishedAt
    );

    db.prepare(
      `UPDATE automation_rules
       SET last_triggered_at = ?,
           total_executions = COALESCE(total_executions, 0) + 1,
           failed_executions = COALESCE(failed_executions, 0) + ?
       WHERE rule_key = ?`
    ).run(finishedAt, status === 'gagal' ? 1 : 0, ruleKey);

    writeAuditLog(
      db,
      { id: 'system', fullName: 'Pusat Otomatisasi', role: 'system' },
      'AUTOMATION_RULE_EXEC',
      'automation_rule',
      ruleKey,
      status === 'berhasil' ? 'berhasil' : 'gagal',
      summary
    );

    results.push({
      ruleKey,
      executed: true,
      status,
      executionId: execId,
      summary,
    });
  }

  return results;
}
