import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';

test('v4.2.0 Migration 18 is idempotent, passes integrity_check & foreign_key_check, and omits legacy Kemendikdasmen/fake-ETA seeds', () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dpbi-mig-'));
  const runnerPath = path.join(tempRoot, 'run_mig.ts');

  try {
    const repoDbModule = path.resolve(process.cwd(), 'server', 'db.ts');
    const repoSeedModule = path.resolve(process.cwd(), 'server', 'seed.ts');
    fs.writeFileSync(
      runnerPath,
      `
import { getDb, resetDbConnection, DB_PATH } from ${JSON.stringify(repoDbModule)};
import { ensureSeeded } from ${JSON.stringify(repoSeedModule)};

const db1 = getDb();
ensureSeeded(db1);
const migs1 = db1.prepare('SELECT MAX(version) AS maxVer FROM schema_migrations').get();
resetDbConnection();

const db2 = getDb();
ensureSeeded(db2);
const migs2 = db2.prepare('SELECT MAX(version) AS maxVer FROM schema_migrations').get();
const integ = db2.prepare('PRAGMA integrity_check').get();
const fk = db2.prepare('PRAGMA foreign_key_check').all();
const eta = db2.prepare("SELECT value FROM system_settings WHERE key = 'maintenance_eta'").get();
const kem = db2.prepare("SELECT value FROM system_settings WHERE key = 'kemendikdasmen_status'").get();
const appVer = db2.prepare("SELECT value FROM system_settings WHERE key = 'app_version'").get();
resetDbConnection();

console.log(JSON.stringify({ dbPath: DB_PATH, migs1, migs2, integ, fkLen: fk.length, eta, kem, appVer }));
`,
      'utf8'
    );

    const out = execFileSync('npx', ['--yes', 'tsx', runnerPath], {
      cwd: process.cwd(),
      env: {
        ...process.env,
        SATU_DPBI_DATA_ROOT: tempRoot,
        DEMO_MODE: 'true',
        NODE_ENV: 'test',
      },
      encoding: 'utf8',
    });

    const jsonLine = out
      .trim()
      .split('\n')
      .reverse()
      .find((line) => line.startsWith('{'));
    assert.ok(jsonLine, `Expected JSON output from migration runner, got: ${out}`);
    const parsed = JSON.parse(jsonLine) as {
      dbPath: string;
      migs1: { maxVer: number };
      migs2: { maxVer: number };
      integ: { integrity_check: string };
      fkLen: number;
      eta: { value: string } | undefined;
      kem: { value: string } | undefined;
      appVer: { value: string } | undefined;
    };

    assert.equal(parsed.migs1.maxVer, 44);
    assert.equal(parsed.migs2.maxVer, 44);
    assert.equal(parsed.integ.integrity_check, 'ok');
    assert.equal(parsed.fkLen, 0);
    assert.equal(parsed.eta?.value ?? '', '');
    assert.equal(parsed.kem, undefined);
    assert.equal(parsed.appVer?.value, '5.0.0');

    const directDb = new DatabaseSync(parsed.dbPath);
    const campCols = directDb.prepare('PRAGMA table_info(email_campaigns)').all() as { name: string }[];
    const colNames = new Set(campCols.map((c) => c.name));
    for (const reqCol of ['locked_by', 'locked_at', 'attempts', 'max_attempts', 'next_retry_at', 'last_error', 'timezone']) {
      assert.ok(colNames.has(reqCol), `Expected Migration column '${reqCol}' on email_campaigns`);
    }
    const tblRows = directDb
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
      .all() as { name: string }[];
    const tblNames = new Set(tblRows.map((t) => t.name));
    for (const reqTbl of [
      'ticket_messages',
      'support_ticket_routing',
      'emergency_contacts',
      'two_person_approvals',
      'official_documents',
      'official_document_signers',
      'official_number_cancellations',
      'document_templates',
      'document_verifications',
      'document_batches',
      'document_batch_items',
      'document_audit_logs',
      'document_certificate_types',
      'document_number_sequences',
      'notification_preferences',
      'inactive_reminder_logs',
      'inactive_reminder_exclusions',
      'role_document_requirements',
      'personnel_documents',
      'letterhead_configs',
      'cms_content_history',
      'support_ticket_typing',
      'war_room_briefs',
      'dynamic_forms',
      'partner_proposals',
      'analytics_snapshots',
      'faq_candidates',
      'blog_approval_history',
      'blog_post_history',
      'form_slug_redirects',
      'portfolio_history',
      'gallery_history',
      'partner_messages',
      'chat_rooms',
      'chat_messages',
      'chat_message_reactions',
      'chat_reports',
      'chat_communities',
      'chat_starred_messages',
      'chat_group_invites',
      'chat_join_requests',
      'chat_poll_votes',
      'chat_room_audit_logs',
      'chat_user_privacy',
      'partner_tasks',
      'partner_evaluations',
      'pdf_watermarked_files',
      'work_drafts',
      'personnel_batch_history',
      'personnel_document_versions',
      'bulk_doc_import_batches',
      'chat_message_edits',
      'publication_distributions',
      'automation_rules',
      'automation_executions',
      'chat_statuses',
      'chat_status_views',
      'chat_call_sessions',
      'official_document_types',
      'organization_units',
      'organization_terms',
      'regional_chapters',
      'regional_board_members',
      'regional_board_submissions',
      'regional_board_revisions',
      'partner_categories',
      'partners_directory',
      'partner_agreements',
      'partner_submissions',
      'partner_revisions',
      'api_integrations',
      'api_keys',
      'api_key_scopes',
      'api_usage_logs',
      'api_audit_logs',
      'platform_db_spaces',
      'platform_db_tables',
      'platform_db_rows',
      'platform_storage_buckets',
      'platform_storage_objects',
      'platform_storage_versions',
      'platform_signed_urls',
      'platform_email_dispatches',
      'platform_jobs',
      'platform_import_jobs',
      'platform_export_jobs',
      'selection_batches',
      'selection_schedules',
      'selection_participants',
      'selection_stage_results',
      'selection_announcements',
      'platform_incidents',
    ]) {
      assert.ok(tblNames.has(reqTbl), `Expected Migration table '${reqTbl}'`);
    }
    const chaptersCount = (directDb.prepare('SELECT COUNT(*) AS c FROM regional_chapters').get() as { c: number }).c;
    assert.equal(chaptersCount, 38, 'Expected all 38 Indonesia provinces in regional_chapters');

    const catCount = (directDb.prepare('SELECT COUNT(*) AS c FROM partner_categories').get() as { c: number }).c;
    assert.ok(catCount >= 5, 'Expected default 5 partner categories');

    const certTypeCodes = (
      directDb.prepare('SELECT code FROM document_certificate_types WHERE is_active = 1 ORDER BY code ASC').all() as {
        code: string;
      }[]
    ).map((r) => r.code);
    for (const defCode of ['KP', 'PG', 'PK', 'PT']) {
      assert.ok(certTypeCodes.includes(defCode), `Expected default certificate type '${defCode}'`);
    }
    const idxRows = directDb
      .prepare("SELECT name FROM sqlite_master WHERE type = 'index'")
      .all() as { name: string }[];
    const idxNames = new Set(idxRows.map((i) => i.name));
    for (const reqIdx of [
      'idx_email_campaigns_schedule',
      'idx_email_queue_campaign_status',
      'idx_tasks_status_deadline',
      'idx_task_comments_task_id',
      'idx_ticket_messages_ticket',
      'idx_emergency_contacts_prov',
      'idx_two_person_status',
      'idx_official_docs_status',
      'idx_doc_verifications_num',
      'idx_doc_batches_status',
      'idx_inactive_rem_user',
      'idx_chat_rooms_kind_upd',
      'idx_regional_chapters_slug',
      'idx_reg_board_prov_pub',
      'idx_api_keys_hash',
    ]) {
      assert.ok(idxNames.has(reqIdx), `Expected Migration index '${reqIdx}'`);
    }

    const legacyDocsCount = (
      directDb.prepare('SELECT COUNT(*) AS c FROM documents').get() as { c: number }
    ).c;
    const bridgedCount = (
      directDb.prepare('SELECT COUNT(*) AS c FROM official_documents WHERE legacy_document_id IS NOT NULL').get() as {
        c: number;
      }
    ).c;
    assert.ok(legacyDocsCount > 0, 'Expected legacy seeded documents');
    assert.ok(bridgedCount >= legacyDocsCount, `Expected bridged official_documents (${bridgedCount}) >= legacy documents (${legacyDocsCount})`);

    directDb.close();
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('Migration 40 rollbackMigration40 and clean re-apply preserves schema & foreign keys', () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dpbi-mig40-rb-'));
  const runnerPath = path.join(tempRoot, 'run_rb.ts');
  try {
    const repoDbModule = path.resolve(process.cwd(), 'server', 'db.ts');
    const repoSeedModule = path.resolve(process.cwd(), 'server', 'seed.ts');
    fs.writeFileSync(
      runnerPath,
      `
import { getDb, resetDbConnection, rollbackMigration40, rollbackMigration41, rollbackMigration42, rollbackMigration43, rollbackMigration44 } from ${JSON.stringify(repoDbModule)};
import { ensureSeeded } from ${JSON.stringify(repoSeedModule)};

const db1 = getDb();
ensureSeeded(db1);
rollbackMigration44(db1);
rollbackMigration43(db1);
rollbackMigration42(db1);
rollbackMigration41(db1);
rollbackMigration40(db1);
const maxAfterRb = db1.prepare('SELECT MAX(version) AS maxVer FROM schema_migrations').get();
resetDbConnection();

const db2 = getDb();
const maxAfterReapply = db2.prepare('SELECT MAX(version) AS maxVer FROM schema_migrations').get();
const fk = db2.prepare('PRAGMA foreign_key_check').all();
const chapters = db2.prepare('SELECT COUNT(*) AS c FROM regional_chapters').get();
resetDbConnection();
console.log(JSON.stringify({ maxAfterRb, maxAfterReapply, fkLen: fk.length, chapters }));
`,
      'utf8'
    );
    const out = execFileSync('npx', ['--yes', 'tsx', runnerPath], {
      cwd: process.cwd(),
      env: { ...process.env, SATU_DPBI_DATA_ROOT: tempRoot, DEMO_MODE: 'true', NODE_ENV: 'test' },
      encoding: 'utf8',
    });
    const parsed = JSON.parse(out.trim().split('\n').reverse().find((l) => l.startsWith('{'))!) as {
      maxAfterRb: { maxVer: number };
      maxAfterReapply: { maxVer: number };
      fkLen: number;
      chapters: { c: number };
    };
    assert.equal(parsed.maxAfterRb.maxVer, 39);
    assert.equal(parsed.maxAfterReapply.maxVer, 44);
    assert.equal(parsed.fkLen, 0);
    assert.equal(parsed.chapters.c, 38);
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});
