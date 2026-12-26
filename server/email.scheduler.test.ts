import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  computeRetryBackoffIso,
  deleteEmailCampaign,
  executeEmailCampaign,
  formatJakartaTimestamp,
  getEmailSchedulerStatus,
  getLastSmtpVerificationSnapshot,
  isCampaignDueForExecution,
  processScheduledContent,
  rescheduleEmailCampaign,
  runEmailSchedulerTick,
  sanitizeEmailHtmlFragment,
  updateScheduledCampaign,
  verifySmtpConnection,
  wrapBrandedEmailHtml,
  wrapBrandedEmailShell,
} from './email';
import { ALLOWED_EMAIL_VARIABLES, renderEmailTemplate } from '../src/lib/rbac';

function createSchedulerTestDb(): { db: DatabaseSync; cleanup: () => void } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dpbi-sched-'));
  const dbPath = path.join(dir, 'test.db');
  const db = new DatabaseSync(dbPath);
  db.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE batches (id TEXT PRIMARY KEY, name TEXT);
    CREATE TABLE personnel (id TEXT PRIMARY KEY, regency TEXT, member_number TEXT);
    CREATE TABLE users (
      id TEXT PRIMARY KEY,
      email TEXT,
      full_name TEXT,
      role TEXT,
      bidang TEXT,
      province_code TEXT,
      batch_id TEXT,
      personnel_id TEXT,
      account_status TEXT
    );
    CREATE TABLE stored_files (id TEXT PRIMARY KEY, stored_name TEXT, is_archived INTEGER);
    CREATE TABLE email_attachments (
      id TEXT PRIMARY KEY,
      owner_type TEXT,
      owner_id TEXT,
      file_id TEXT,
      file_name TEXT,
      mime_type TEXT,
      size_bytes INTEGER,
      uploaded_by TEXT,
      created_at TEXT
    );
    CREATE TABLE email_campaigns (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      template_id TEXT,
      subject TEXT NOT NULL,
      body_text TEXT NOT NULL,
      body_html TEXT,
      audience_filter_json TEXT NOT NULL,
      delivery_mode TEXT NOT NULL,
      status TEXT NOT NULL,
      total_recipients INTEGER NOT NULL DEFAULT 0,
      sent_count INTEGER NOT NULL DEFAULT 0,
      failed_count INTEGER NOT NULL DEFAULT 0,
      queued_count INTEGER NOT NULL DEFAULT 0,
      processing_duration_ms INTEGER,
      paused INTEGER NOT NULL DEFAULT 0,
      scheduled_at TEXT,
      sent_at TEXT,
      created_by TEXT NOT NULL,
      created_by_name TEXT NOT NULL,
      created_at TEXT NOT NULL,
      locked_by TEXT,
      locked_at TEXT,
      attempts INTEGER NOT NULL DEFAULT 0,
      max_attempts INTEGER NOT NULL DEFAULT 3,
      next_retry_at TEXT,
      last_error TEXT,
      timezone TEXT NOT NULL DEFAULT 'Asia/Jakarta',
      cancelled_at TEXT,
      campaign_type TEXT DEFAULT 'kegiatan',
      source_content_type TEXT,
      source_content_id TEXT,
      click_count INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE email_queue (
      id TEXT PRIMARY KEY,
      campaign_id TEXT NOT NULL,
      recipient_user_id TEXT,
      recipient_email TEXT NOT NULL,
      recipient_name TEXT NOT NULL,
      subject_rendered TEXT NOT NULL,
      body_rendered TEXT NOT NULL,
      html_rendered TEXT,
      queue_status TEXT NOT NULL DEFAULT 'dalam_antrean',
      attempts INTEGER NOT NULL DEFAULT 0,
      max_attempts INTEGER NOT NULL DEFAULT 3,
      next_retry_at TEXT,
      cancelled_at TEXT,
      last_error TEXT,
      created_at TEXT NOT NULL,
      processed_at TEXT
    );
    CREATE TABLE email_logs (
      id TEXT PRIMARY KEY,
      campaign_id TEXT NOT NULL,
      recipient_user_id TEXT,
      recipient_email TEXT NOT NULL,
      recipient_name TEXT NOT NULL,
      subject_rendered TEXT NOT NULL,
      body_rendered TEXT NOT NULL,
      status TEXT NOT NULL,
      delivery_mode TEXT NOT NULL,
      delivery_channel TEXT,
      error_message TEXT,
      provider_message_id TEXT,
      sent_at TEXT,
      created_at TEXT NOT NULL
    );
    CREATE TABLE announcements (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      scope TEXT NOT NULL,
      province_code TEXT,
      batch_id TEXT,
      priority TEXT NOT NULL,
      author_name TEXT NOT NULL,
      published_at TEXT NOT NULL,
      scheduled_at TEXT,
      status TEXT NOT NULL DEFAULT 'terbit',
      is_public INTEGER NOT NULL DEFAULT 0,
      role_targets_json TEXT,
      send_email INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE notifications (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      category TEXT NOT NULL,
      target_path TEXT NOT NULL,
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      event_key TEXT UNIQUE
    );
    CREATE TABLE public_banners (
      id TEXT PRIMARY KEY,
      status TEXT NOT NULL,
      starts_at TEXT,
      ends_at TEXT,
      updated_at TEXT
    );
  `);

  db.prepare("INSERT INTO batches (id, name) VALUES ('batch-3', 'Angkatan 3')").run();
  db.prepare(
    `INSERT INTO users (id, email, full_name, role, bidang, province_code, batch_id, account_status)
     VALUES ('u-duta-1', 'duta.jabar@dpbi.or.id', 'Raka Pratama <test>', 'duta', 'Literasi', '32', 'batch-3', 'aktif')`
  ).run();

  return {
    db,
    cleanup: () => {
      db.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

test('v4.2.0: branded HTML email shell renders Dark Hero, Dual Logos, Floating White Card, Dark Footer, and safe escaping', () => {
  assert.equal(ALLOWED_EMAIL_VARIABLES.length, 30);

  const html = wrapBrandedEmailShell(
    'Pemberitahuan Rapat <Nasional>',
    '<p>Yth. <strong>Raka</strong>,</p>',
    {
      headline: 'Undangan Koordinasi',
      subheadline: 'Sekretariat Nasional SATU DPBI',
      dataRows: [
        { label: 'Nomor Dokumen', value: 'DPBI/001/<script>' },
        { label: 'Batas Waktu', value: '12 Desember 2026' },
      ],
      ctaLabel: 'Buka Portal',
      ctaUrl: 'https://satu.dutapelajarberbudaya.web.id/proposal',
      helpNote: 'Hubungi sekretariat@dpbi.or.id bila terkendala.',
    }
  );

  assert.ok(html.includes('background-color:#0B1F3A'), 'Expected DPBI institutional navy #0B1F3A header/CTA');
  assert.ok(html.includes('#C9972C'), 'Expected DPBI gold #C9972C accent border');
  assert.ok(html.includes('background-color:#FFFFFF'), 'Expected floating white card');
  assert.ok(html.includes('max-width:600px'), 'Expected 600px responsive table container');
  assert.ok(html.includes('icon-utama_7bb14cc7.png'), 'Expected SATU DPBI emblem asset');
  assert.ok(html.includes('logotp_bf31c116.png'), 'Expected DPBI official logo asset');
  assert.ok(html.includes('Pusat Bantuan SATU DPBI'), 'Expected Pusat Bantuan attribution in footer');
  assert.equal(html.includes('Kotak masuk ini tidak dipantau'), false, 'Old stiff no-reply phrase must be replaced');
  assert.ok(html.includes(String(new Date().getFullYear())), 'Expected dynamic year in footer');
  assert.ok(html.includes('DPBI/001/&lt;script&gt;'), 'Expected HTML escaping on data box values');
  assert.equal(html.includes('<script>'), false);

  const rendered = renderEmailTemplate(
    'Halo {{nama}}, dokumen {{nomor_dokumen}} untuk {{judul_kegiatan}} di {{tautan_aksi}}',
    {
      nama: 'Siti',
      nomor_dokumen: 'SK-01',
      judul_kegiatan: 'Festival Sastra',
      tautan_aksi: 'https://satu.dutapelajarberbudaya.web.id/kegiatan',
    },
    { htmlEscape: true }
  );
  assert.equal(/\{\{[^}]+\}\}/.test(rendered), false, 'Zero raw placeholders should remain after render');

  const wrappedFromText = wrapBrandedEmailHtml('Info Uji', 'Baris satu\n\nBaris dua');
  assert.ok(wrappedFromText.includes('Baris satu'));
  assert.ok(wrappedFromText.includes('Pusat Bantuan SATU DPBI'));

  const sanitized = sanitizeEmailHtmlFragment(
    '<p>Yth. <strong>Duta</strong>,</p><script>alert(1)</script><iframe src="https://evil.test"></iframe><img src="x" onerror="alert(2)"><a href="javascript:alert(3)" onclick="hack()">Klik</a><a href="https://satu.dutapelajarberbudaya.web.id">Portal</a><div style="background:url(https://evil.test/px)">Info</div>'
  );
  assert.equal(/<script|<iframe|onerror=|onclick=|javascript:|url\(/i.test(sanitized), false);
  assert.ok(sanitized.includes('<strong>Duta</strong>'));
  assert.ok(sanitized.includes('https://satu.dutapelajarberbudaya.web.id'));
});

test('v4.2.0: Persistent Email Scheduler executes due Asia/Jakarta jobs, honors cancellation/reschedule, recovers stale locks & caps retries', async () => {
  const ctx = createSchedulerTestDb();
  try {
    // Time formatting & backoff math
    assert.ok(formatJakartaTimestamp('2026-12-01T10:00:00.000Z').includes('WIB'));
    const b1 = Date.parse(computeRetryBackoffIso(1, 1_000_000, 60_000));
    const b2 = Date.parse(computeRetryBackoffIso(2, 1_000_000, 60_000));
    assert.equal(b1, 1_060_000);
    assert.equal(b2, 1_120_000);

    // 1. Schedule campaign in the future (2099)
    const sched = await executeEmailCampaign(ctx.db, {
      title: 'Kampanye Terjadwal 2099',
      subject: 'Info {{nama}}',
      bodyText: 'Halo {{nama}}',
      audienceFilter: { mode: 'single', manualEmails: ['duta.jabar@dpbi.or.id'] },
      recipients: [
        {
          userId: 'u-duta-1',
          email: 'duta.jabar@dpbi.or.id',
          fullName: 'Raka Pratama',
          jabatan: 'Duta',
          provinsi: 'Jawa Barat',
          angkatan: 'Angkatan 3',
        },
      ],
      actionMode: 'schedule',
      scheduledAt: '2099-05-01T08:00:00.000Z',
      createdBy: 'u-admin',
      createdByName: 'Super Admin',
    });
    assert.equal(sched.status, 'terjadwal');

    // Early tick (2026) must NOT execute future campaign
    const earlyTick = await runEmailSchedulerTick(ctx.db, { nowIso: '2026-12-01T01:00:00.000Z' });
    assert.equal(earlyTick.started, 0);
    assert.equal(earlyTick.processed, 0);

    // 2. Reschedule campaign to 2026-12-01T05:00:00Z, then cancel check on another campaign
    const resched = rescheduleEmailCampaign(ctx.db, sched.campaignId, '2026-12-01T05:00:00.000Z', 'Asia/Jakarta');
    assert.equal(resched.ok, true);
    assert.equal(resched.timezone, 'Asia/Jakarta');

    // Create a cancelled campaign due now -> must never run
    const cancelId = crypto.randomUUID();
    ctx.db
      .prepare(
        `INSERT INTO email_campaigns (id, title, subject, body_text, audience_filter_json, delivery_mode, status, scheduled_at, cancelled_at, created_by, created_by_name, created_at)
         VALUES (?, 'Batal', 'Subj', 'Body', '{"mode":"single","manualEmails":["duta.jabar@dpbi.or.id"]}', 'sandbox_outbox', 'dibatalkan', '2026-11-01T00:00:00.000Z', '2026-11-01T00:00:00.000Z', 'u-admin', 'Admin', '2026-11-01T00:00:00.000Z')`
      )
      .run(cancelId);
    assert.equal(
      isCampaignDueForExecution(
        { status: 'dibatalkan', scheduled_at: '2026-11-01T00:00:00.000Z', cancelled_at: '2026-11-01T00:00:00.000Z' },
        '2026-12-01T06:00:00.000Z'
      ),
      false
    );

    // Due tick after 05:00Z -> must execute & finish cleanly (and release lock)
    const dueTick = await runEmailSchedulerTick(ctx.db, { nowIso: '2026-12-01T06:00:00.000Z' });
    assert.equal(dueTick.started, 1);
    assert.equal(dueTick.processed, 1);

    const rowAfter = ctx.db
      .prepare('SELECT status, sent_count, locked_by, locked_at FROM email_campaigns WHERE id = ?')
      .get(sched.campaignId) as { status: string; sent_count: number; locked_by: string | null; locked_at: string | null };
    assert.equal(rowAfter.status, 'terkirim');
    assert.equal(rowAfter.sent_count, 1);
    assert.equal(rowAfter.locked_by, null);
    assert.equal(rowAfter.locked_at, null);

    // 3. Stale lock recovery verification
    const staleCampaignId = crypto.randomUUID();
    ctx.db
      .prepare(
        `INSERT INTO email_campaigns (id, title, subject, body_text, audience_filter_json, delivery_mode, status, scheduled_at, locked_by, locked_at, created_by, created_by_name, created_at)
         VALUES (?, 'Stale Lock Recovery', 'S', 'B', '{"mode":"single","manualEmails":["duta.jabar@dpbi.or.id"]}', 'sandbox_outbox', 'terjadwal', '2026-12-01T04:00:00.000Z', 'dead-worker', '2026-12-01T05:00:00.000Z', 'u-admin', 'Admin', '2026-12-01T04:00:00.000Z')`
      )
      .run(staleCampaignId);

    const recoveryTick = await runEmailSchedulerTick(ctx.db, {
      nowIso: '2026-12-01T06:00:00.000Z',
      staleLockMs: 60_000,
    });
    assert.equal(recoveryTick.recoveredStaleLocks, 1);
    assert.equal(recoveryTick.started, 1);

    // Status introspection works
    const status = getEmailSchedulerStatus(ctx.db);
    assert.equal(status.timezone, 'Asia/Jakarta');
    assert.equal(status.scheduledCount, 0);

    // 4. processScheduledContent auto-publishes due scheduled announcements and notifies matching users
    ctx.db
      .prepare(
        `INSERT INTO announcements (id, title, body, scope, priority, author_name, published_at, scheduled_at, status)
         VALUES ('ann-sched-1', 'Pengumuman Terjadwal Uji', 'Isi pengumuman terjadwal.', 'nasional', 'normal', 'Admin', '2026-11-30T00:00:00.000Z', '2026-12-01T05:00:00.000Z', 'terjadwal')`
      )
      .run();
    const schedRes = processScheduledContent(ctx.db, '2026-12-01T06:00:00.000Z');
    assert.equal(schedRes.publishedAnnouncements, 1);
    const annRow = ctx.db.prepare('SELECT status, published_at FROM announcements WHERE id = ?').get('ann-sched-1') as {
      status: string;
      published_at: string;
    };
    assert.equal(annRow.status, 'terbit');
    assert.equal(annRow.published_at, '2026-12-01T06:00:00.000Z');

    // 5. Edit & Delete pending/draft/scheduled campaign + Sent immutability + SMTP live verification snapshot
    ctx.db
      .prepare("INSERT INTO users (id, email, full_name, role, bidang, province_code, batch_id, account_status) VALUES ('u-korwil-1', 'korwil@dpbi.or.id', 'Korwil Test', 'koordinator_wilayah', 'Literasi', '32', 'batch-3', 'aktif')")
      .run();
    ctx.db.prepare("INSERT INTO stored_files (id, stored_name, is_archived) VALUES ('file-att-1', 'lampiran.pdf', 0)").run();

    const editable = await executeEmailCampaign(ctx.db, {
      title: 'Draf Edit Uji',
      subject: 'Subjek Awal',
      bodyText: 'Isi awal',
      audienceFilter: { mode: 'single', manualEmails: ['duta.jabar@dpbi.or.id'] },
      recipients: [
        {
          userId: 'u-duta-1',
          email: 'duta.jabar@dpbi.or.id',
          fullName: 'Raka Pratama',
          jabatan: 'Duta',
          provinsi: 'Jawa Barat',
          angkatan: 'Angkatan 3',
        },
      ],
      actionMode: 'schedule',
      scheduledAt: '2099-06-01T09:00:00.000Z',
      createdBy: 'u-admin',
      createdByName: 'Super Admin',
    });
    const upd = updateScheduledCampaign(ctx.db, editable.campaignId, {
      title: 'Draf Edit Baru',
      templateId: 'tpl-custom-1',
      subject: 'Subjek Baru',
      bodyText: 'Isi baru diperbarui',
      bodyHtml: '<p>Isi baru HTML</p>',
      audienceFilter: { mode: 'single', manualEmails: ['duta.jabar@dpbi.or.id', 'korwil@dpbi.or.id'] },
      attachmentFiles: [
        {
          fileId: 'file-att-1',
          fileName: 'lampiran.pdf',
          mimeType: 'application/pdf',
          sizeBytes: 2048,
        },
      ],
      paused: true,
      scheduledAt: '2026-11-01T00:00:00.000Z',
    });
    assert.equal(upd.ok, true);
    assert.equal(upd.totalRecipients, 2);
    assert.equal(upd.paused, true);

    const updRow = ctx.db
      .prepare('SELECT title, template_id, subject, body_html, total_recipients, paused FROM email_campaigns WHERE id = ?')
      .get(editable.campaignId) as {
      title: string;
      template_id: string;
      subject: string;
      body_html: string;
      total_recipients: number;
      paused: number;
    };
    assert.equal(updRow.title, 'Draf Edit Baru');
    assert.equal(updRow.template_id, 'tpl-custom-1');
    assert.equal(updRow.subject, 'Subjek Baru');
    assert.equal(updRow.body_html, '<p>Isi baru HTML</p>');
    assert.equal(updRow.total_recipients, 2);
    assert.equal(updRow.paused, 1);

    const attCount = (
      ctx.db.prepare("SELECT COUNT(*) AS c FROM email_attachments WHERE owner_type = 'campaign' AND owner_id = ?").get(editable.campaignId) as {
        c: number;
      }
    ).c;
    assert.equal(attCount, 1);

    // Paused scheduled campaign due in the past MUST NOT execute on tick
    const pausedTick = await runEmailSchedulerTick(ctx.db, { nowIso: '2026-12-01T06:00:00.000Z' });
    assert.equal(pausedTick.started, 0);

    // Sent ('terkirim') campaign MUST reject both edit and delete
    assert.throws(() => updateScheduledCampaign(ctx.db, sched.campaignId, { title: 'Coba Ubah Terkirim' }), /sudah terkirim/);
    assert.throws(() => deleteEmailCampaign(ctx.db, sched.campaignId), /sudah terkirim/);

    const del = deleteEmailCampaign(ctx.db, editable.campaignId);
    assert.equal(del.ok, true);
    const gone = ctx.db.prepare('SELECT id FROM email_campaigns WHERE id = ?').get(editable.campaignId);
    assert.equal(gone, undefined);

    const smtpSnap = await verifySmtpConnection();
    assert.equal(smtpSnap.smtpConfigured, false);
    assert.ok(getLastSmtpVerificationSnapshot()?.checkedAt);
  } finally {
    ctx.cleanup();
  }
});
