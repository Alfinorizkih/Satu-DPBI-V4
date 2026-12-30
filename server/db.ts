import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { generateCsprngMemberCode } from '../src/lib/memberCode';
import { buildDefaultFieldRulesForType, OFFICIAL_DOCUMENT_TYPES } from '../src/lib/documentVerify';
import { INDONESIA_PROVINCES } from '../src/lib/provinces';

export const IS_DEMO_MODE =
  process.env.DEMO_MODE === 'true' ||
  (process.env.DEMO_MODE === undefined && process.env.NODE_ENV !== 'production');

const DATA_ROOT = process.env.SATU_DPBI_DATA_ROOT
  ? path.resolve(process.env.SATU_DPBI_DATA_ROOT)
  : process.cwd();
const DATA_DIR = path.resolve(DATA_ROOT, 'data');
export const PRIVATE_STORAGE_DIR = path.resolve(DATA_ROOT, 'storage', 'private');
export const WATERMARK_CACHE_DIR = path.resolve(DATA_ROOT, 'storage', 'watermarked_cache');
export const PUBLIC_BANNERS_DIR = path.resolve(DATA_ROOT, 'storage', 'public_banners');
export const BACKUP_STORAGE_DIR = path.resolve(DATA_ROOT, 'storage', 'backups');
export const UPLOADS_DIR = path.resolve(DATA_ROOT, 'uploads');

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(PRIVATE_STORAGE_DIR, { recursive: true });
fs.mkdirSync(WATERMARK_CACHE_DIR, { recursive: true });
fs.mkdirSync(PUBLIC_BANNERS_DIR, { recursive: true });
fs.mkdirSync(BACKUP_STORAGE_DIR, { recursive: true });

export const DB_PATH = path.join(
  DATA_DIR,
  IS_DEMO_MODE ? 'satu_dpbi_demo.db' : 'satu_dpbi_prod.db'
);

let dbInstance: DatabaseSync | null = null;

export function getDb(): DatabaseSync {
  if (!dbInstance) {
    dbInstance = new DatabaseSync(DB_PATH);
    dbInstance.exec('PRAGMA journal_mode = WAL;');
    dbInstance.exec('PRAGMA busy_timeout = 5000;');
    dbInstance.exec('PRAGMA foreign_keys = ON;');
    initSchema(dbInstance);
  }
  return dbInstance;
}

export function resetDbConnection(): void {
  if (dbInstance) {
    try {
      dbInstance.close();
    } catch {
      // ignore close errors
    }
    dbInstance = null;
  }
}

function initSchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      full_name TEXT NOT NULL,
      role TEXT NOT NULL,
      bidang TEXT,
      province_code TEXT,
      batch_id TEXT,
      personnel_id TEXT,
      account_status TEXT NOT NULL DEFAULT 'aktif',
      alumni_access_expires_at TEXT,
      is_demo INTEGER NOT NULL DEFAULT 0,
      last_login_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      device_label TEXT NOT NULL,
      ip_address TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS invitations (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL,
      full_name TEXT NOT NULL,
      role TEXT NOT NULL,
      province_code TEXT,
      batch_id TEXT,
      token_hash TEXT NOT NULL UNIQUE,
      expires_at TEXT NOT NULL,
      used_at TEXT,
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS password_resets (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      expires_at TEXT NOT NULL,
      used_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS reference_sequences (
      category TEXT NOT NULL,
      year INTEGER NOT NULL,
      last_seq INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (category, year)
    );

    CREATE TABLE IF NOT EXISTS provinces (
      code TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      island TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'belum_terbentuk',
      coordinator_id TEXT,
      coordinator_name TEXT,
      coaching_note TEXT,
      min_lat REAL NOT NULL,
      max_lat REAL NOT NULL,
      min_lng REAL NOT NULL,
      max_lng REAL NOT NULL,
      center_lat REAL NOT NULL,
      center_lng REAL NOT NULL
    );

    CREATE TABLE IF NOT EXISTS batches (
      id TEXT PRIMARY KEY,
      batch_number INTEGER NOT NULL UNIQUE,
      name TEXT NOT NULL,
      opened_at TEXT NOT NULL,
      closed_at TEXT NOT NULL,
      briefing_at TEXT NOT NULL,
      term_starts_at TEXT NOT NULL,
      term_ends_at TEXT NOT NULL,
      duration_months INTEGER NOT NULL DEFAULT 4,
      status TEXT NOT NULL DEFAULT 'perencanaan',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS personnel (
      id TEXT PRIMARY KEY,
      member_number TEXT NOT NULL UNIQUE,
      reference_number TEXT NOT NULL UNIQUE,
      user_id TEXT,
      full_name TEXT NOT NULL,
      nickname TEXT NOT NULL DEFAULT '',
      birth_place TEXT NOT NULL DEFAULT '',
      birth_date TEXT NOT NULL DEFAULT '',
      gender TEXT NOT NULL DEFAULT '',
      email TEXT NOT NULL,
      phone TEXT NOT NULL DEFAULT '',
      alt_contact TEXT DEFAULT '',
      province_code TEXT NOT NULL,
      regency TEXT NOT NULL DEFAULT '',
      district TEXT NOT NULL DEFAULT '',
      village TEXT NOT NULL DEFAULT '',
      postal_code TEXT NOT NULL DEFAULT '',
      full_address TEXT NOT NULL DEFAULT '',
      school_name TEXT NOT NULL DEFAULT '',
      education_level TEXT NOT NULL DEFAULT 'SMA/SMK/MA',
      grade_class TEXT NOT NULL DEFAULT '',
      major TEXT NOT NULL DEFAULT '',
      npsn TEXT NOT NULL DEFAULT '',
      nisn TEXT NOT NULL DEFAULT '',
      entry_year INTEGER NOT NULL DEFAULT 2024,
      expected_grad_year INTEGER NOT NULL DEFAULT 2027,
      school_address TEXT NOT NULL DEFAULT '',
      school_regency TEXT NOT NULL DEFAULT '',
      school_province TEXT NOT NULL DEFAULT '',
      batch_id TEXT NOT NULL,
      position_title TEXT NOT NULL DEFAULT 'Duta Pelajar Berbudaya',
      bidang TEXT NOT NULL DEFAULT 'Kebudayaan',
      role_code TEXT NOT NULL DEFAULT 'duta',
      appointed_at TEXT NOT NULL DEFAULT '',
      term_starts_at TEXT NOT NULL DEFAULT '',
      term_ends_at TEXT NOT NULL DEFAULT '',
      personnel_status TEXT NOT NULL DEFAULT 'aktif',
      verification_status TEXT NOT NULL DEFAULT 'menunggu_verifikasi',
      verification_note TEXT,
      cultural_interests TEXT NOT NULL DEFAULT '',
      activity_interests TEXT NOT NULL DEFAULT '',
      org_experience TEXT NOT NULL DEFAULT '',
      skills TEXT NOT NULL DEFAULT '',
      guardian_name TEXT NOT NULL DEFAULT '',
      guardian_relation TEXT NOT NULL DEFAULT '',
      guardian_phone TEXT NOT NULL DEFAULT '',
      docs_checklist_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_personnel_province ON personnel(province_code);
    CREATE INDEX IF NOT EXISTS idx_personnel_batch ON personnel(batch_id);
    CREATE INDEX IF NOT EXISTS idx_personnel_email ON personnel(email);

    CREATE TABLE IF NOT EXISTS account_requests (
      id TEXT PRIMARY KEY,
      reference_number TEXT NOT NULL UNIQUE,
      full_name TEXT NOT NULL,
      email TEXT NOT NULL,
      phone TEXT NOT NULL,
      province_code TEXT NOT NULL,
      batch_id TEXT NOT NULL,
      school_name TEXT NOT NULL,
      supporting_file_id TEXT,
      supporting_file_name TEXT,
      requested_by_user_id TEXT NOT NULL,
      requested_by_name TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'menunggu',
      decision_note TEXT,
      decided_by TEXT,
      decided_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS organization_positions (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      bidang TEXT NOT NULL,
      level TEXT NOT NULL,
      holder_personnel_id TEXT,
      holder_name TEXT,
      sk_number TEXT,
      term_starts_at TEXT,
      term_ends_at TEXT,
      status TEXT NOT NULL DEFAULT 'aktif',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS delegations (
      id TEXT PRIMARY KEY,
      delegate_user_id TEXT NOT NULL,
      delegate_name TEXT NOT NULL,
      grantor_user_id TEXT NOT NULL,
      grantor_name TEXT NOT NULL,
      module TEXT NOT NULL,
      action TEXT NOT NULL,
      province_code TEXT,
      starts_at TEXT NOT NULL,
      ends_at TEXT NOT NULL,
      reason TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'aktif',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS handovers (
      id TEXT PRIMARY KEY,
      reference_number TEXT NOT NULL UNIQUE,
      province_code TEXT NOT NULL,
      outgoing_coordinator_id TEXT,
      outgoing_coordinator_name TEXT NOT NULL,
      incoming_coordinator_id TEXT,
      incoming_coordinator_name TEXT NOT NULL,
      active_tasks_count INTEGER NOT NULL DEFAULT 0,
      open_proposals_count INTEGER NOT NULL DEFAULT 0,
      notes TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'menunggu_persetujuan',
      approved_by TEXT,
      approved_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS approval_matrix_rules (
      id TEXT PRIMARY KEY,
      bidang TEXT NOT NULL,
      category TEXT NOT NULL,
      risk_level TEXT NOT NULL,
      uses_dpbi_identity INTEGER NOT NULL DEFAULT 0,
      external_permit_needed INTEGER NOT NULL DEFAULT 0,
      approver_role TEXT NOT NULL,
      notes TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS proposals (
      id TEXT PRIMARY KEY,
      reference_number TEXT NOT NULL UNIQUE,
      version INTEGER NOT NULL DEFAULT 1,
      title TEXT NOT NULL,
      applicant_personnel_id TEXT NOT NULL,
      applicant_name TEXT NOT NULL,
      province_code TEXT NOT NULL,
      batch_id TEXT NOT NULL,
      bidang TEXT NOT NULL,
      category TEXT NOT NULL,
      risk_level TEXT NOT NULL DEFAULT 'rendah',
      uses_dpbi_identity INTEGER NOT NULL DEFAULT 1,
      external_permit_needed INTEGER NOT NULL DEFAULT 0,
      assigned_approver_role TEXT NOT NULL,
      objective TEXT NOT NULL,
      target_audience TEXT NOT NULL,
      event_date TEXT NOT NULL,
      event_time TEXT NOT NULL,
      location TEXT NOT NULL,
      pic_name TEXT NOT NULL,
      estimated_participants INTEGER NOT NULL DEFAULT 30,
      activity_mode TEXT NOT NULL DEFAULT 'luring',
      pdf_file_id TEXT,
      pdf_file_name TEXT,
      status TEXT NOT NULL DEFAULT 'diajukan',
      decision_note TEXT,
      decided_by TEXT,
      decided_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_proposals_province ON proposals(province_code);
    CREATE INDEX IF NOT EXISTS idx_proposals_status ON proposals(status);

    CREATE TABLE IF NOT EXISTS proposal_versions (
      id TEXT PRIMARY KEY,
      proposal_id TEXT NOT NULL,
      version INTEGER NOT NULL,
      pdf_file_id TEXT,
      pdf_file_name TEXT,
      change_note TEXT NOT NULL,
      uploaded_by TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS lkl_reports (
      id TEXT PRIMARY KEY,
      reference_number TEXT NOT NULL UNIQUE,
      version INTEGER NOT NULL DEFAULT 1,
      activity_name TEXT NOT NULL,
      proposal_id TEXT,
      proposal_ref TEXT,
      submitter_personnel_id TEXT NOT NULL,
      submitter_name TEXT NOT NULL,
      province_code TEXT NOT NULL,
      regency TEXT NOT NULL DEFAULT '',
      district TEXT NOT NULL DEFAULT '',
      village TEXT NOT NULL DEFAULT '',
      venue_name TEXT NOT NULL DEFAULT '',
      venue_address TEXT NOT NULL DEFAULT '',
      event_date TEXT NOT NULL,
      start_time TEXT NOT NULL,
      end_time TEXT NOT NULL,
      category TEXT NOT NULL,
      activity_mode TEXT NOT NULL DEFAULT 'luring',
      platform_name TEXT,
      platform_link TEXT,
      pic_name TEXT NOT NULL,
      participant_count INTEGER NOT NULL DEFAULT 0,
      summary TEXT NOT NULL,
      outcomes TEXT NOT NULL,
      obstacles TEXT NOT NULL DEFAULT '',
      follow_up TEXT NOT NULL DEFAULT '',
      pdf_file_id TEXT,
      pdf_file_name TEXT,
      photo_file_ids_json TEXT NOT NULL DEFAULT '[]',
      status TEXT NOT NULL DEFAULT 'menunggu_pemeriksaan',
      review_note TEXT,
      reviewed_by TEXT,
      reviewed_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_lkl_province ON lkl_reports(province_code);
    CREATE INDEX IF NOT EXISTS idx_lkl_status ON lkl_reports(status);

    CREATE TABLE IF NOT EXISTS coordinator_reports (
      id TEXT PRIMARY KEY,
      reference_number TEXT NOT NULL UNIQUE,
      report_type TEXT NOT NULL,
      province_code TEXT NOT NULL,
      batch_id TEXT NOT NULL,
      coordinator_id TEXT NOT NULL,
      coordinator_name TEXT NOT NULL,
      period_label TEXT NOT NULL,
      personnel_condition TEXT NOT NULL,
      activities_summary TEXT NOT NULL,
      lkl_recap_count INTEGER NOT NULL DEFAULT 0,
      obstacles TEXT NOT NULL,
      coaching_needs TEXT NOT NULL,
      follow_up_plan TEXT NOT NULL,
      pdf_file_id TEXT,
      pdf_file_name TEXT,
      status TEXT NOT NULL DEFAULT 'dikirim',
      review_note TEXT,
      reviewed_by TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS tasks (
      id TEXT PRIMARY KEY,
      reference_number TEXT NOT NULL UNIQUE,
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      priority TEXT NOT NULL DEFAULT 'sedang',
      status TEXT NOT NULL DEFAULT 'belum_dimulai',
      deadline TEXT NOT NULL,
      province_code TEXT,
      batch_id TEXT,
      assignee_id TEXT NOT NULL,
      assignee_name TEXT NOT NULL,
      creator_id TEXT NOT NULL,
      creator_name TEXT NOT NULL,
      checklist_json TEXT NOT NULL DEFAULT '[]',
      is_template INTEGER NOT NULL DEFAULT 0,
      recurrence TEXT NOT NULL DEFAULT 'tidak',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS task_comments (
      id TEXT PRIMARY KEY,
      task_id TEXT NOT NULL,
      author_id TEXT NOT NULL,
      author_name TEXT NOT NULL,
      body TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS documents (
      id TEXT PRIMARY KEY,
      document_number TEXT NOT NULL UNIQUE,
      title TEXT NOT NULL,
      category TEXT NOT NULL,
      owner_name TEXT NOT NULL,
      issuer_name TEXT NOT NULL,
      issued_date TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'berlaku',
      version TEXT NOT NULL DEFAULT '1.0',
      access_level TEXT NOT NULL DEFAULT 'internal_semua',
      file_id TEXT,
      file_name TEXT,
      file_size_bytes INTEGER NOT NULL DEFAULT 0,
      notes TEXT NOT NULL DEFAULT '',
      expires_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS announcements (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      scope TEXT NOT NULL DEFAULT 'nasional',
      province_code TEXT,
      batch_id TEXT,
      priority TEXT NOT NULL DEFAULT 'normal',
      author_name TEXT NOT NULL,
      published_at TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'terbit'
    );

    CREATE TABLE IF NOT EXISTS calendar_events (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      category TEXT NOT NULL,
      start_at TEXT NOT NULL,
      end_at TEXT NOT NULL,
      province_code TEXT,
      batch_id TEXT,
      related_ref TEXT,
      location TEXT NOT NULL DEFAULT 'Nasional / Daring',
      description TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      category TEXT NOT NULL,
      target_path TEXT NOT NULL DEFAULT '/dashboard',
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS saved_views (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      module TEXT NOT NULL,
      name TEXT NOT NULL,
      filter_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS risk_assessments (
      id TEXT PRIMARY KEY,
      proposal_id TEXT,
      activity_title TEXT NOT NULL,
      province_code TEXT NOT NULL,
      participant_under_18 INTEGER NOT NULL DEFAULT 1,
      adult_chaperone_count INTEGER NOT NULL DEFAULT 2,
      environment_notes TEXT NOT NULL,
      transport_plan TEXT NOT NULL,
      emergency_plan TEXT NOT NULL,
      emergency_contact TEXT NOT NULL,
      risk_level TEXT NOT NULL DEFAULT 'sedang',
      status TEXT NOT NULL DEFAULT 'disetujui',
      submitted_by TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS consent_records (
      id TEXT PRIMARY KEY,
      personnel_id TEXT NOT NULL,
      personnel_name TEXT NOT NULL,
      activity_title TEXT NOT NULL,
      consent_participation INTEGER NOT NULL DEFAULT 1,
      consent_guardian INTEGER NOT NULL DEFAULT 1,
      consent_documentation INTEGER NOT NULL DEFAULT 1,
      consent_publication INTEGER NOT NULL DEFAULT 0,
      recorded_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS incidents (
      id TEXT PRIMARY KEY,
      reference_number TEXT NOT NULL UNIQUE,
      occurred_at TEXT NOT NULL,
      location TEXT NOT NULL,
      province_code TEXT NOT NULL,
      category TEXT NOT NULL,
      urgency TEXT NOT NULL,
      chronology TEXT NOT NULL,
      initial_action TEXT NOT NULL,
      escalated_to TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'ditangani',
      reported_by_user_id TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS whistleblowing_reports (
      id TEXT PRIMARY KEY,
      reference_number TEXT NOT NULL UNIQUE,
      reporter_mode TEXT NOT NULL DEFAULT 'rahasia',
      category TEXT NOT NULL,
      chronology TEXT NOT NULL,
      assigned_handler_role TEXT NOT NULL DEFAULT 'penanggung_jawab',
      conflict_rerouted INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'baru',
      follow_up_note TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS evaluations (
      id TEXT PRIMARY KEY,
      personnel_id TEXT NOT NULL,
      personnel_name TEXT NOT NULL,
      role_code TEXT NOT NULL,
      province_code TEXT NOT NULL,
      batch_id TEXT NOT NULL,
      task_completion_score INTEGER NOT NULL,
      report_timeliness_score INTEGER NOT NULL,
      report_quality_score INTEGER NOT NULL,
      coordination_score INTEGER NOT NULL,
      total_score REAL NOT NULL,
      evaluator_name TEXT NOT NULL,
      coaching_recommendation TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'final',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS location_verifications (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      user_name TEXT NOT NULL,
      province_code TEXT NOT NULL,
      action_type TEXT NOT NULL,
      latitude REAL,
      longitude REAL,
      matched INTEGER NOT NULL,
      verification_mode TEXT NOT NULL,
      reason TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS location_exceptions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      user_name TEXT NOT NULL,
      province_code TEXT NOT NULL,
      reason TEXT NOT NULL,
      evidence_note TEXT NOT NULL,
      valid_until TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'menunggu',
      decided_by TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS stored_files (
      id TEXT PRIMARY KEY,
      original_name TEXT NOT NULL,
      stored_name TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      checksum_sha256 TEXT NOT NULL,
      module TEXT NOT NULL,
      uploaded_by TEXT NOT NULL,
      is_archived INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS backups (
      id TEXT PRIMARY KEY,
      backup_name TEXT NOT NULL,
      backup_type TEXT NOT NULL DEFAULT 'manual',
      size_bytes INTEGER NOT NULL,
      checksum_sha256 TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'berhasil',
      notes TEXT NOT NULL DEFAULT '',
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS automation_jobs (
      id TEXT PRIMARY KEY,
      job_key TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      schedule_label TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      last_run_at TEXT,
      last_status TEXT NOT NULL DEFAULT 'siap',
      last_message TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      actor_user_id TEXT NOT NULL,
      actor_name TEXT NOT NULL,
      actor_role TEXT NOT NULL,
      action TEXT NOT NULL,
      target_type TEXT NOT NULL,
      target_id TEXT NOT NULL,
      outcome TEXT NOT NULL DEFAULT 'berhasil',
      context_note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS activity_timeline (
      id TEXT PRIMARY KEY,
      category TEXT NOT NULL,
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      province_code TEXT,
      batch_id TEXT,
      actor_name TEXT NOT NULL,
      related_path TEXT NOT NULL DEFAULT '/dashboard',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS system_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS system_errors (
      id TEXT PRIMARY KEY,
      reference_code TEXT NOT NULL UNIQUE,
      http_status INTEGER NOT NULL,
      route TEXT NOT NULL,
      error_message TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS regencies (
      code TEXT PRIMARY KEY,
      province_code TEXT NOT NULL,
      name TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'kabupaten',
      status TEXT NOT NULL DEFAULT 'belum_terbentuk',
      coordinator_name TEXT,
      coaching_note TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_regencies_province ON regencies(province_code);

    CREATE TABLE IF NOT EXISTS districts (
      code TEXT PRIMARY KEY,
      regency_code TEXT NOT NULL,
      name TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_districts_regency ON districts(regency_code);

    CREATE TABLE IF NOT EXISTS villages (
      code TEXT PRIMARY KEY,
      district_code TEXT NOT NULL,
      name TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_villages_district ON villages(district_code);

    CREATE TABLE IF NOT EXISTS region_history (
      id TEXT PRIMARY KEY,
      region_type TEXT NOT NULL,
      region_code TEXT NOT NULL,
      action TEXT NOT NULL,
      summary TEXT NOT NULL,
      actor_name TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_region_history_code ON region_history(region_code);

    CREATE TABLE IF NOT EXISTS cms_contents (
      key TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      updated_by TEXT,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS help_articles (
      id TEXT PRIMARY KEY,
      slug TEXT NOT NULL UNIQUE,
      category TEXT NOT NULL,
      role_target TEXT NOT NULL DEFAULT 'umum',
      title TEXT NOT NULL,
      summary TEXT NOT NULL,
      content TEXT NOT NULL,
      sort_order INTEGER NOT NULL DEFAULT 1,
      is_published INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS file_access_grants (
      id TEXT PRIMARY KEY,
      file_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      province_code TEXT,
      module TEXT NOT NULL DEFAULT 'umum',
      created_at TEXT NOT NULL,
      UNIQUE(file_id, user_id)
    );
    CREATE INDEX IF NOT EXISTS idx_file_grants_file ON file_access_grants(file_id);
    CREATE INDEX IF NOT EXISTS idx_file_grants_user ON file_access_grants(user_id);

    CREATE TABLE IF NOT EXISTS email_templates (
      id TEXT PRIMARY KEY,
      code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      category TEXT NOT NULL,
      subject TEXT NOT NULL,
      body_text TEXT NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS email_campaigns (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      template_id TEXT,
      subject TEXT NOT NULL,
      body_text TEXT NOT NULL,
      audience_filter_json TEXT NOT NULL DEFAULT '{}',
      delivery_mode TEXT NOT NULL DEFAULT 'sandbox_outbox',
      status TEXT NOT NULL DEFAULT 'draft',
      total_recipients INTEGER NOT NULL DEFAULT 0,
      sent_count INTEGER NOT NULL DEFAULT 0,
      failed_count INTEGER NOT NULL DEFAULT 0,
      scheduled_at TEXT,
      sent_at TEXT,
      created_by TEXT NOT NULL,
      created_by_name TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS email_logs (
      id TEXT PRIMARY KEY,
      campaign_id TEXT NOT NULL,
      recipient_user_id TEXT,
      recipient_email TEXT NOT NULL,
      recipient_name TEXT NOT NULL DEFAULT '',
      subject_rendered TEXT NOT NULL,
      body_rendered TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'terantre_outbox',
      delivery_mode TEXT NOT NULL DEFAULT 'sandbox_outbox',
      error_message TEXT,
      provider_message_id TEXT,
      sent_at TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_email_logs_campaign ON email_logs(campaign_id);
  `);

  // Safe idempotent column migrations for existing databases
  const addColumnIfMissing = (table: string, col: string, ddl: string) => {
    const cols = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
    if (!cols.some((c) => c.name === col)) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${ddl};`);
    }
  };

  addColumnIfMissing('personnel', 'avatar_file_id', 'TEXT');
  addColumnIfMissing('personnel', 'assignment_province_code', 'TEXT');
  addColumnIfMissing('personnel', 'regency_code', 'TEXT');

  addColumnIfMissing('users', 'notification_prefs_json', "TEXT DEFAULT '{}'");

  addColumnIfMissing('provinces', 'logo_file_id', 'TEXT');
  addColumnIfMissing('provinces', 'description', 'TEXT');

  addColumnIfMissing('tasks', 'attachment_file_id', 'TEXT');
  addColumnIfMissing('tasks', 'attachment_file_name', 'TEXT');
  addColumnIfMissing('tasks', 'proposal_id', 'TEXT');
  addColumnIfMissing('tasks', 'lkl_id', 'TEXT');
  addColumnIfMissing('tasks', 'event_id', 'TEXT');
  addColumnIfMissing('tasks', 'category', "TEXT DEFAULT 'umum'");

  addColumnIfMissing('announcements', 'is_public', 'INTEGER NOT NULL DEFAULT 0');

  addColumnIfMissing('proposals', 'sla_due_at', 'TEXT');
  addColumnIfMissing('proposals', 'escalated_to', 'TEXT');
  addColumnIfMissing('proposals', 'escalated_at', 'TEXT');
  addColumnIfMissing('proposals', 'cancelled_reason', 'TEXT');

  addColumnIfMissing('calendar_events', 'proposal_id', 'TEXT');
  addColumnIfMissing('calendar_events', 'task_id', 'TEXT');

  addColumnIfMissing('evaluations', 'lkl_id', 'TEXT');

  addColumnIfMissing('coordinator_reports', 'reviewed_at', 'TEXT');
  addColumnIfMissing('coordinator_reports', 'version', 'INTEGER NOT NULL DEFAULT 1');

  addColumnIfMissing('documents', 'owner_user_id', 'TEXT');

  addColumnIfMissing('notifications', 'event_key', 'TEXT');
  db.exec(
    'CREATE UNIQUE INDEX IF NOT EXISTS idx_notifications_user_event_key ON notifications(user_id, event_key) WHERE event_key IS NOT NULL;'
  );

  // Migration 4: Personnel vs Account vs Invitation separation, Org Position History & CSV Import Batches
  db.exec(`
    CREATE TABLE IF NOT EXISTS org_position_history (
      id TEXT PRIMARY KEY,
      position_id TEXT NOT NULL,
      position_title TEXT NOT NULL,
      personnel_id TEXT,
      holder_name TEXT NOT NULL,
      bidang TEXT NOT NULL,
      province_code TEXT,
      sk_number TEXT,
      started_at TEXT NOT NULL,
      ended_at TEXT,
      change_reason TEXT NOT NULL DEFAULT '',
      actor_name TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_org_pos_history_pos ON org_position_history(position_id);
    CREATE INDEX IF NOT EXISTS idx_org_pos_history_pers ON org_position_history(personnel_id);

    CREATE TABLE IF NOT EXISTS import_batches (
      id TEXT PRIMARY KEY,
      file_name TEXT NOT NULL,
      total_rows INTEGER NOT NULL DEFAULT 0,
      success_count INTEGER NOT NULL DEFAULT 0,
      skipped_count INTEGER NOT NULL DEFAULT 0,
      error_count INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'selesai',
      imported_by TEXT NOT NULL,
      imported_by_name TEXT NOT NULL,
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      rolled_back_at TEXT
    );
  `);
  addColumnIfMissing('invitations', 'personnel_id', 'TEXT');
  addColumnIfMissing('invitations', 'status', "TEXT NOT NULL DEFAULT 'undangan_terkirim'");
  addColumnIfMissing('invitations', 'resend_count', 'INTEGER NOT NULL DEFAULT 0');
  addColumnIfMissing('invitations', 'last_sent_at', 'TEXT');
  addColumnIfMissing('invitations', 'opened_at', 'TEXT');
  addColumnIfMissing('invitations', 'cancelled_at', 'TEXT');
  addColumnIfMissing('invitations', 'cancelled_by', 'TEXT');
  db.exec("UPDATE invitations SET status = 'aktif' WHERE used_at IS NOT NULL AND status = 'undangan_terkirim';");

  addColumnIfMissing('personnel', 'import_batch_id', 'TEXT');
  addColumnIfMissing('personnel', 'nik_masked', 'TEXT');

  // Migration 5: Org Hierarchy & Flagship Programs
  db.exec(`
    CREATE TABLE IF NOT EXISTS flagship_programs (
      id TEXT PRIMARY KEY,
      slug TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      tagline TEXT NOT NULL,
      description TEXT NOT NULL,
      objectives TEXT NOT NULL,
      bidang TEXT NOT NULL,
      lead_name TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'aktif',
      target_provinces INTEGER NOT NULL DEFAULT 38,
      target_participants INTEGER NOT NULL DEFAULT 1000,
      period_label TEXT NOT NULL DEFAULT '2026',
      is_public INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL
    );
  `);
  addColumnIfMissing('organization_positions', 'parent_id', 'TEXT');
  addColumnIfMissing('organization_positions', 'category', "TEXT NOT NULL DEFAULT 'Bidang'");
  addColumnIfMissing('organization_positions', 'sort_order', 'INTEGER NOT NULL DEFAULT 10');
  addColumnIfMissing('organization_positions', 'is_vacant', 'INTEGER NOT NULL DEFAULT 0');
  addColumnIfMissing('organization_positions', 'role_binding', 'TEXT');

  // Migration 6: Approval History, Task Dependencies & Program Linkage
  db.exec(`
    CREATE TABLE IF NOT EXISTS approval_history (
      id TEXT PRIMARY KEY,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      action TEXT NOT NULL,
      from_status TEXT,
      to_status TEXT NOT NULL,
      stage_label TEXT NOT NULL DEFAULT '',
      actor_user_id TEXT NOT NULL,
      actor_name TEXT NOT NULL,
      actor_role TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      diff_json TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_approval_history_entity ON approval_history(entity_type, entity_id);
  `);
  addColumnIfMissing('proposals', 'program_id', 'TEXT');
  addColumnIfMissing('lkl_reports', 'program_id', 'TEXT');
  addColumnIfMissing('tasks', 'program_id', 'TEXT');
  addColumnIfMissing('tasks', 'depends_on_task_id', 'TEXT');
  addColumnIfMissing('evaluations', 'program_id', 'TEXT');
  addColumnIfMissing('evaluations', 'evaluator_type', "TEXT NOT NULL DEFAULT 'pengurus_nasional'");

  // Migration 7: Email HTML + Versioning + Delivery Channel
  db.exec(`
    CREATE TABLE IF NOT EXISTS email_template_history (
      id TEXT PRIMARY KEY,
      template_id TEXT NOT NULL,
      version INTEGER NOT NULL,
      subject TEXT NOT NULL,
      body_text TEXT NOT NULL,
      body_html TEXT,
      updated_by TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_email_tpl_history_tpl ON email_template_history(template_id);
  `);
  addColumnIfMissing('email_templates', 'body_html', 'TEXT');
  addColumnIfMissing('email_templates', 'version', 'INTEGER NOT NULL DEFAULT 1');
  addColumnIfMissing('email_campaigns', 'body_html', 'TEXT');
  addColumnIfMissing('email_logs', 'delivery_channel', "TEXT NOT NULL DEFAULT 'sandbox_outbox'");

  // Migration 8: Correspondence (Persuratan) & Document Lineage/Superseding
  db.exec(`
    CREATE TABLE IF NOT EXISTS correspondence (
      id TEXT PRIMARY KEY,
      reference_number TEXT NOT NULL UNIQUE,
      direction TEXT NOT NULL DEFAULT 'keluar',
      letter_type TEXT NOT NULL,
      subject TEXT NOT NULL,
      sender_name TEXT NOT NULL,
      recipient_name TEXT NOT NULL,
      letter_date TEXT NOT NULL,
      received_date TEXT,
      province_code TEXT,
      program_id TEXT,
      urgency TEXT NOT NULL DEFAULT 'biasa',
      status TEXT NOT NULL DEFAULT 'baru',
      file_id TEXT,
      file_name TEXT,
      summary TEXT NOT NULL DEFAULT '',
      created_by TEXT NOT NULL,
      created_by_name TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_correspondence_dir ON correspondence(direction);

    CREATE TABLE IF NOT EXISTS correspondence_dispositions (
      id TEXT PRIMARY KEY,
      correspondence_id TEXT NOT NULL,
      from_user_id TEXT NOT NULL,
      from_user_name TEXT NOT NULL,
      to_user_id TEXT,
      to_user_name TEXT NOT NULL,
      instruction TEXT NOT NULL,
      due_date TEXT,
      status TEXT NOT NULL DEFAULT 'belum_dibaca',
      response_note TEXT,
      created_at TEXT NOT NULL,
      completed_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_corr_disp_corr ON correspondence_dispositions(correspondence_id);
  `);
  addColumnIfMissing('documents', 'parent_document_id', 'TEXT');
  addColumnIfMissing('documents', 'replaced_by_id', 'TEXT');
  addColumnIfMissing('documents', 'program_id', 'TEXT');

  // Migration 9: Handover Snapshot Package & Location Reported vs Verified Separation
  addColumnIfMissing('handovers', 'package_json', 'TEXT');
  addColumnIfMissing('location_verifications', 'reported_location_text', 'TEXT');
  addColumnIfMissing('location_verifications', 'verified_location_proof', 'TEXT');

  // Migration 10: Maintenance Mode Default Settings
  const migNow = new Date().toISOString();
  db.prepare(
    "INSERT OR IGNORE INTO system_settings (key, value, updated_at) VALUES ('maintenance_mode', 'false', ?)"
  ).run(migNow);
  db.prepare(
    "INSERT OR IGNORE INTO system_settings (key, value, updated_at) VALUES ('maintenance_message', 'Portal sedang menjalani pemeliharaan sistem terjadwal oleh Super Admin. Silakan coba kembali beberapa saat lagi.', ?)"
  ).run(migNow);

  // Enforce hard 24h ceiling on any pre-existing session_ttl_hours value
  const existingTtl = db
    .prepare("SELECT value FROM system_settings WHERE key = 'session_ttl_hours'")
    .get() as { value: string } | undefined;
  if (existingTtl) {
    const parsedTtl = Number(existingTtl.value);
    if (!Number.isFinite(parsedTtl) || parsedTtl > 24 || parsedTtl < 1) {
      const clamped = String(Math.max(1, Math.min(24, Number.isFinite(parsedTtl) ? Math.round(parsedTtl) : 24)));
      db.prepare("UPDATE system_settings SET value = ?, updated_at = ? WHERE key = 'session_ttl_hours'").run(
        clamped,
        migNow
      );
    }
  }

  // Migration 11: Global Error & Support Center (support_tickets)
  db.exec(`
    CREATE TABLE IF NOT EXISTS support_tickets (
      id TEXT PRIMARY KEY,
      ticket_number TEXT NOT NULL UNIQUE,
      user_id TEXT NOT NULL,
      user_name TEXT NOT NULL,
      user_role TEXT NOT NULL,
      province_code TEXT,
      page_path TEXT NOT NULL,
      module_name TEXT NOT NULL DEFAULT 'umum',
      category TEXT NOT NULL DEFAULT 'bug_fungsional',
      title TEXT NOT NULL DEFAULT '',
      description TEXT NOT NULL,
      screenshot_file_id TEXT,
      screenshot_file_name TEXT,
      error_ref_code TEXT,
      priority TEXT NOT NULL DEFAULT 'sedang',
      status TEXT NOT NULL DEFAULT 'baru',
      assigned_to_id TEXT,
      assigned_to_name TEXT,
      admin_note TEXT NOT NULL DEFAULT '',
      resolution_note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      resolved_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_support_tickets_user ON support_tickets(user_id);
    CREATE INDEX IF NOT EXISTS idx_support_tickets_status ON support_tickets(status);
  `);

  // Migration 12: Idempotency Keys, Optimistic Concurrency Versions & Soft-Delete Recovery
  db.exec(`
    CREATE TABLE IF NOT EXISTS idempotency_keys (
      idem_key TEXT NOT NULL,
      user_id TEXT NOT NULL,
      method TEXT NOT NULL,
      path TEXT NOT NULL,
      status_code INTEGER NOT NULL,
      response_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (idem_key, user_id, method, path)
    );
    CREATE INDEX IF NOT EXISTS idx_idem_created ON idempotency_keys(created_at);
  `);
  addColumnIfMissing('proposals', 'soft_deleted_at', 'TEXT');
  addColumnIfMissing('proposals', 'soft_deleted_by', 'TEXT');
  addColumnIfMissing('proposals', 'pre_delete_status', 'TEXT');
  addColumnIfMissing('lkl_reports', 'updated_at', 'TEXT');
  addColumnIfMissing('lkl_reports', 'soft_deleted_at', 'TEXT');
  addColumnIfMissing('tasks', 'version', 'INTEGER NOT NULL DEFAULT 1');
  addColumnIfMissing('tasks', 'updated_at', 'TEXT');
  addColumnIfMissing('tasks', 'soft_deleted_at', 'TEXT');

  // Migration 13: User Preferences & Accessibility Settings
  db.exec(`
    CREATE TABLE IF NOT EXISTS user_preferences (
      user_id TEXT PRIMARY KEY,
      start_page TEXT NOT NULL DEFAULT '/beranda',
      display_scale TEXT NOT NULL DEFAULT 'nyaman',
      favorite_paths_json TEXT NOT NULL DEFAULT '[]',
      notification_prefs_json TEXT NOT NULL DEFAULT '{"emailProposal":true,"emailTugas":true,"pengingatSesi":true}',
      tour_completed_roles_json TEXT NOT NULL DEFAULT '[]',
      updated_at TEXT NOT NULL
    );
  `);

  // Migration 14: Email Attachments, Chunked Email Queue, Personnel Archival, Account Lifecycle & Duta Approval Policy
  db.exec(`
    CREATE TABLE IF NOT EXISTS email_attachments (
      id TEXT PRIMARY KEY,
      owner_type TEXT NOT NULL,
      owner_id TEXT NOT NULL,
      file_id TEXT NOT NULL,
      file_name TEXT NOT NULL,
      size_bytes INTEGER NOT NULL DEFAULT 0,
      mime_type TEXT NOT NULL DEFAULT 'application/octet-stream',
      uploaded_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE(owner_type, owner_id, file_id)
    );
    CREATE INDEX IF NOT EXISTS idx_email_att_owner ON email_attachments(owner_type, owner_id);

    CREATE TABLE IF NOT EXISTS email_queue (
      id TEXT PRIMARY KEY,
      campaign_id TEXT NOT NULL,
      recipient_user_id TEXT,
      recipient_email TEXT NOT NULL,
      recipient_name TEXT NOT NULL DEFAULT '',
      subject_rendered TEXT NOT NULL DEFAULT '',
      body_rendered TEXT NOT NULL DEFAULT '',
      html_rendered TEXT,
      queue_status TEXT NOT NULL DEFAULT 'dalam_antrean',
      attempts INTEGER NOT NULL DEFAULT 0,
      last_error TEXT,
      processed_at TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_email_queue_campaign_qstatus ON email_queue(campaign_id, queue_status);
  `);
  addColumnIfMissing('email_attachments', 'uploaded_by', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing('email_queue', 'subject_rendered', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing('email_queue', 'body_rendered', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing('email_queue', 'html_rendered', 'TEXT');
  addColumnIfMissing('email_queue', 'queue_status', "TEXT NOT NULL DEFAULT 'dalam_antrean'");
  addColumnIfMissing('email_campaigns', 'paused', 'INTEGER NOT NULL DEFAULT 0');
  addColumnIfMissing('email_campaigns', 'cancelled_at', 'TEXT');
  addColumnIfMissing('email_campaigns', 'queued_count', 'INTEGER NOT NULL DEFAULT 0');
  addColumnIfMissing('personnel', 'archived_at', 'TEXT');
  addColumnIfMissing('personnel', 'archived_reason', 'TEXT');
  addColumnIfMissing('personnel', 'archived_by', 'TEXT');
  addColumnIfMissing('users', 'suspended_reason', 'TEXT');
  addColumnIfMissing('users', 'locked_until', 'TEXT');
  addColumnIfMissing('account_requests', 'school_npsn', "TEXT DEFAULT ''");
  addColumnIfMissing('account_requests', 'guardian_name', "TEXT DEFAULT ''");
  addColumnIfMissing('account_requests', 'docs_checklist_json', "TEXT DEFAULT '{}'");
  addColumnIfMissing('account_requests', 'revision_count', 'INTEGER NOT NULL DEFAULT 0');
  addColumnIfMissing('account_requests', 'auto_approved', 'INTEGER NOT NULL DEFAULT 0');

  db.prepare(
    "INSERT OR IGNORE INTO system_settings (key, value, updated_at) VALUES ('duta_auto_approve', 'false', ?)"
  ).run(migNow);
  db.prepare(
    "INSERT OR IGNORE INTO system_settings (key, value, updated_at) VALUES ('invite_expiry_hours', '72', ?)"
  ).run(migNow);
  db.prepare(
    "INSERT OR IGNORE INTO system_settings (key, value, updated_at) VALUES ('require_sekretariat_duta_review', 'true', ?)"
  ).run(migNow);

  db.prepare(
    "INSERT OR IGNORE INTO system_settings (key, value, updated_at) VALUES ('maintenance_title', 'Portal Sedang Dalam Pemeliharaan Terjadwal', ?)"
  ).run(migNow);
  db.prepare(
    "INSERT OR IGNORE INTO system_settings (key, value, updated_at) VALUES ('maintenance_eta', '', ?)"
  ).run(migNow);
  db.prepare(
    "INSERT OR IGNORE INTO system_settings (key, value, updated_at) VALUES ('maintenance_contact', 'sekretariat@dpbi.or.id', ?)"
  ).run(migNow);
  db.prepare(
    "INSERT OR IGNORE INTO system_settings (key, value, updated_at) VALUES ('maintenance_block_public', 'false', ?)"
  ).run(migNow);

  db.exec(`
    CREATE TABLE IF NOT EXISTS public_banners (
      id TEXT PRIMARY KEY,
      internal_title TEXT NOT NULL,
      alt_text TEXT NOT NULL,
      desktop_image_url TEXT NOT NULL,
      mobile_image_url TEXT,
      link_type TEXT NOT NULL DEFAULT 'none',
      link_target TEXT,
      status TEXT NOT NULL DEFAULT 'draft',
      sort_order INTEGER NOT NULL DEFAULT 10,
      starts_at TEXT,
      ends_at TEXT,
      created_by TEXT,
      updated_by TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_public_banners_status_order ON public_banners(status, sort_order);

    CREATE TABLE IF NOT EXISTS otp_challenges (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      email TEXT NOT NULL,
      code_hash TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      max_attempts INTEGER NOT NULL DEFAULT 5,
      ip_address TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      resend_available_at TEXT NOT NULL,
      verified_at TEXT,
      invalidated_at TEXT,
      delivery_mode TEXT NOT NULL DEFAULT 'sandbox_outbox',
      delivery_status TEXT NOT NULL DEFAULT 'terantre_outbox',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_otp_challenges_user_active ON otp_challenges(user_id, created_at);

    CREATE TABLE IF NOT EXISTS data_correction_requests (
      id TEXT PRIMARY KEY,
      personnel_id TEXT NOT NULL,
      requester_user_id TEXT NOT NULL,
      requester_name TEXT NOT NULL,
      field_name TEXT NOT NULL,
      current_value TEXT NOT NULL,
      requested_value TEXT NOT NULL,
      reason TEXT NOT NULL,
      evidence_file_id TEXT,
      status TEXT NOT NULL DEFAULT 'menunggu',
      decided_by TEXT,
      decision_note TEXT,
      decided_at TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_data_correction_requests_status ON data_correction_requests(status, created_at);

    CREATE TABLE IF NOT EXISTS document_history (
      id TEXT PRIMARY KEY,
      document_id TEXT NOT NULL,
      action TEXT NOT NULL,
      actor_name TEXT NOT NULL,
      actor_role TEXT NOT NULL,
      note TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_document_history_doc ON document_history(document_id, created_at);
  `);

  addColumnIfMissing('documents', 'source_type', "TEXT NOT NULL DEFAULT 'file'");
  addColumnIfMissing('documents', 'external_url', 'TEXT');
  addColumnIfMissing('documents', 'verification_status', "TEXT NOT NULL DEFAULT 'terverifikasi'");
  addColumnIfMissing('documents', 'verified_by', 'TEXT');
  addColumnIfMissing('documents', 'verified_at', 'TEXT');
  addColumnIfMissing('documents', 'soft_deleted_at', 'TEXT');

  addColumnIfMissing('import_batches', 'file_checksum', 'TEXT');
  addColumnIfMissing('import_batches', 'invitations_created_count', 'INTEGER NOT NULL DEFAULT 0');

  addColumnIfMissing('announcements', 'role_targets_json', 'TEXT');
  addColumnIfMissing('announcements', 'send_email', 'INTEGER NOT NULL DEFAULT 0');

  addColumnIfMissing('email_campaigns', 'processing_duration_ms', 'INTEGER');

  db.prepare(
    "INSERT OR IGNORE INTO system_settings (key, value, updated_at) VALUES ('otp_required', 'true', ?)"
  ).run(migNow);

  // Migration 17: Trusted Devices & Maintenance Audit Metadata
  db.exec(`
    CREATE TABLE IF NOT EXISTS trusted_devices (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      device_label TEXT NOT NULL,
      ip_address TEXT NOT NULL,
      user_agent TEXT NOT NULL DEFAULT '',
      expires_at TEXT NOT NULL,
      revoked_at TEXT,
      last_used_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_trusted_devices_user ON trusted_devices(user_id, revoked_at);
  `);
  db.prepare(
    "INSERT OR IGNORE INTO system_settings (key, value, updated_at) VALUES ('maintenance_started_at', '', ?)"
  ).run(migNow);
  db.prepare(
    "INSERT OR IGNORE INTO system_settings (key, value, updated_at) VALUES ('maintenance_started_by', '', ?)"
  ).run(migNow);

  // Migration 18: Persistent Scheduled Email Engine & Query Indexes
  addColumnIfMissing('email_campaigns', 'locked_by', 'TEXT');
  addColumnIfMissing('email_campaigns', 'locked_at', 'TEXT');
  addColumnIfMissing('email_campaigns', 'attempts', 'INTEGER NOT NULL DEFAULT 0');
  addColumnIfMissing('email_campaigns', 'max_attempts', 'INTEGER NOT NULL DEFAULT 3');
  addColumnIfMissing('email_campaigns', 'next_retry_at', 'TEXT');
  addColumnIfMissing('email_campaigns', 'last_error', 'TEXT');
  addColumnIfMissing('email_campaigns', 'timezone', "TEXT NOT NULL DEFAULT 'Asia/Jakarta'");

  addColumnIfMissing('email_queue', 'next_retry_at', 'TEXT');
  addColumnIfMissing('email_queue', 'max_attempts', 'INTEGER NOT NULL DEFAULT 3');
  addColumnIfMissing('email_queue', 'cancelled_at', 'TEXT');

  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_email_campaigns_schedule ON email_campaigns(status, scheduled_at);
    CREATE INDEX IF NOT EXISTS idx_email_queue_campaign_status ON email_queue(campaign_id, queue_status, next_retry_at);
    CREATE INDEX IF NOT EXISTS idx_tasks_status_deadline ON tasks(status, deadline);
    CREATE INDEX IF NOT EXISTS idx_task_comments_task_id ON task_comments(task_id);
  `);
  db.prepare(
    "UPDATE system_settings SET value = '', updated_at = ? WHERE key = 'maintenance_eta' AND value = 'Segera selesai sesuai jadwal pemeliharaan'"
  ).run(migNow);

  // Migration 19: Helpdesk 2-Way Thread + Routing, Emergency Contacts, Two-Person Approvals, Scheduled Announcements & Incident Follow-up
  db.exec(`
    CREATE TABLE IF NOT EXISTS ticket_messages (
      id TEXT PRIMARY KEY,
      ticket_id TEXT NOT NULL,
      sender_user_id TEXT NOT NULL,
      sender_name TEXT NOT NULL,
      sender_role TEXT NOT NULL,
      is_staff INTEGER NOT NULL DEFAULT 0,
      message TEXT NOT NULL,
      attachment_file_id TEXT,
      attachment_file_name TEXT,
      attachment_mime_type TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_ticket_messages_ticket ON ticket_messages(ticket_id, created_at);

    CREATE TABLE IF NOT EXISTS support_ticket_routing (
      category TEXT PRIMARY KEY,
      assignee_user_id TEXT,
      assignee_name TEXT,
      target_role TEXT NOT NULL DEFAULT 'sekretariat_nasional',
      sla_hours INTEGER NOT NULL DEFAULT 24,
      updated_by TEXT,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS emergency_contacts (
      id TEXT PRIMARY KEY,
      province_code TEXT NOT NULL,
      agency_name TEXT NOT NULL,
      service_type TEXT NOT NULL,
      phone TEXT NOT NULL,
      public_address TEXT,
      service_hours TEXT,
      notes TEXT,
      is_verified INTEGER NOT NULL DEFAULT 1,
      verified_by TEXT,
      verified_at TEXT,
      created_by TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_emergency_contacts_prov ON emergency_contacts(province_code, agency_name);

    CREATE TABLE IF NOT EXISTS two_person_approvals (
      id TEXT PRIMARY KEY,
      action_type TEXT NOT NULL,
      target_type TEXT NOT NULL,
      target_id TEXT NOT NULL,
      target_label TEXT NOT NULL,
      payload_json TEXT NOT NULL DEFAULT '{}',
      reason TEXT NOT NULL,
      requested_by_id TEXT NOT NULL,
      requested_by_name TEXT NOT NULL,
      requested_by_role TEXT NOT NULL,
      approved_by_id TEXT,
      approved_by_name TEXT,
      decision_note TEXT,
      status TEXT NOT NULL DEFAULT 'menunggu',
      created_at TEXT NOT NULL,
      decided_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_two_person_status ON two_person_approvals(status, created_at);
  `);

  addColumnIfMissing('support_tickets', 'video_file_id', 'TEXT');
  addColumnIfMissing('support_tickets', 'video_file_name', 'TEXT');
  addColumnIfMissing('support_tickets', 'last_message_at', 'TEXT');
  addColumnIfMissing('support_tickets', 'closed_reason', 'TEXT');

  addColumnIfMissing('announcements', 'scheduled_at', 'TEXT');

  addColumnIfMissing('incidents', 'follow_up_note', 'TEXT');
  addColumnIfMissing('incidents', 'evidence_file_id', 'TEXT');
  addColumnIfMissing('incidents', 'evidence_file_name', 'TEXT');
  addColumnIfMissing('incidents', 'updated_at', 'TEXT');

  const routeSeed = db.prepare(
    `INSERT OR IGNORE INTO support_ticket_routing (category, assignee_user_id, assignee_name, target_role, sla_hours, updated_by, updated_at)
     VALUES (?, NULL, NULL, ?, ?, 'system', ?)`
  );
  routeSeed.run('bug_fungsional', 'super_admin', 12, migNow);
  routeSeed.run('kesalahan_akses', 'super_admin', 8, migNow);
  routeSeed.run('data_tidak_sesuai', 'sekretariat_nasional', 24, migNow);
  routeSeed.run('kendala_unggah', 'super_admin', 12, migNow);
  routeSeed.run('kinerja_lambat', 'super_admin', 24, migNow);
  routeSeed.run('saran_perbaikan', 'sekretariat_nasional', 72, migNow);

  // Migration 20: Pusat Dokumen Resmi, Verifikasi Digital, TTE Internal, Sertifikat Massal & Pengingat Akun Tidak Aktif
  db.exec(`
    CREATE TABLE IF NOT EXISTS document_templates (
      id TEXT PRIMARY KEY,
      code TEXT NOT NULL,
      document_kind TEXT NOT NULL,
      name TEXT NOT NULL,
      version INTEGER NOT NULL DEFAULT 1,
      orientation TEXT NOT NULL DEFAULT 'portrait',
      page_size TEXT NOT NULL DEFAULT 'A4',
      letterhead_title TEXT NOT NULL,
      letterhead_subtitle TEXT NOT NULL DEFAULT 'DUTA PELAJAR BERBUDAYA INDONESIA',
      body_template TEXT NOT NULL,
      footer_text TEXT NOT NULL,
      placeholders_json TEXT NOT NULL DEFAULT '[]',
      default_placement_json TEXT NOT NULL DEFAULT '{}',
      numbering_rule TEXT NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE(code, version)
    );
    CREATE INDEX IF NOT EXISTS idx_doc_templates_kind_active ON document_templates(document_kind, is_active);

    CREATE TABLE IF NOT EXISTS document_number_sequences (
      category_key TEXT NOT NULL,
      period_key TEXT NOT NULL,
      last_seq INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (category_key, period_key)
    );

    CREATE TABLE IF NOT EXISTS official_documents (
      id TEXT PRIMARY KEY,
      verification_id TEXT NOT NULL UNIQUE,
      document_number TEXT UNIQUE,
      legacy_document_id TEXT,
      document_kind TEXT NOT NULL,
      type_code TEXT NOT NULL,
      activity_code TEXT,
      title TEXT NOT NULL,
      subject TEXT NOT NULL DEFAULT '',
      description TEXT NOT NULL DEFAULT '',
      issued_date TEXT NOT NULL,
      expires_at TEXT,
      issuer_user_id TEXT NOT NULL,
      issuer_name TEXT NOT NULL,
      signer_user_id TEXT,
      signer_name TEXT NOT NULL,
      signer_title TEXT NOT NULL,
      unit_or_region TEXT NOT NULL DEFAULT 'Nasional',
      province_code TEXT,
      recipient_name TEXT NOT NULL DEFAULT '',
      batch_code TEXT NOT NULL DEFAULT '',
      template_id TEXT,
      template_version INTEGER,
      batch_id TEXT,
      status TEXT NOT NULL DEFAULT 'draft',
      current_version INTEGER NOT NULL DEFAULT 1,
      active_file_id TEXT,
      active_file_name TEXT,
      active_file_sha256 TEXT,
      final_file_id TEXT,
      final_file_name TEXT,
      final_pdf_sha256 TEXT,
      signature_trust_level TEXT NOT NULL DEFAULT 'satu_dpbi_internal_tte',
      signature_placement_json TEXT NOT NULL DEFAULT '{}',
      inspection_status TEXT NOT NULL DEFAULT 'Memerlukan pemeriksaan manual',
      inspection_report_json TEXT NOT NULL DEFAULT '{}',
      public_preview_allowed INTEGER NOT NULL DEFAULT 1,
      private_scope TEXT NOT NULL DEFAULT 'organisasi',
      owner_user_id TEXT,
      submitted_at TEXT,
      approved_by_id TEXT,
      approved_by_name TEXT,
      approved_at TEXT,
      signed_at TEXT,
      issued_at TEXT,
      revoked_by_id TEXT,
      revoked_by_name TEXT,
      revoked_at TEXT,
      revocation_reason_public TEXT,
      revocation_reason_internal TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_official_docs_status ON official_documents(status, created_at);
    CREATE INDEX IF NOT EXISTS idx_official_docs_kind ON official_documents(document_kind, issued_date);
    CREATE INDEX IF NOT EXISTS idx_official_docs_issuer ON official_documents(issuer_user_id);
    CREATE INDEX IF NOT EXISTS idx_official_docs_batch ON official_documents(batch_id);
    CREATE INDEX IF NOT EXISTS idx_official_docs_legacy ON official_documents(legacy_document_id);

    CREATE TABLE IF NOT EXISTS document_versions (
      id TEXT PRIMARY KEY,
      document_id TEXT NOT NULL,
      version_number INTEGER NOT NULL,
      file_id TEXT NOT NULL,
      file_name TEXT NOT NULL,
      file_sha256 TEXT NOT NULL,
      is_signed_final INTEGER NOT NULL DEFAULT 0,
      inspection_status TEXT NOT NULL DEFAULT 'Memerlukan pemeriksaan manual',
      inspection_report_json TEXT NOT NULL DEFAULT '{}',
      change_note TEXT NOT NULL DEFAULT '',
      uploaded_by_id TEXT NOT NULL,
      uploaded_by_name TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE(document_id, version_number)
    );
    CREATE INDEX IF NOT EXISTS idx_doc_versions_doc ON document_versions(document_id, version_number);

    CREATE TABLE IF NOT EXISTS document_submissions (
      id TEXT PRIMARY KEY,
      document_id TEXT NOT NULL,
      version_number INTEGER NOT NULL,
      submitted_by_id TEXT NOT NULL,
      submitted_by_name TEXT NOT NULL,
      submitted_by_role TEXT NOT NULL,
      submission_note TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'menunggu',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_doc_submissions_doc ON document_submissions(document_id, created_at);

    CREATE TABLE IF NOT EXISTS document_approvals (
      id TEXT PRIMARY KEY,
      document_id TEXT NOT NULL,
      submission_id TEXT,
      batch_id TEXT,
      decision TEXT NOT NULL,
      approver_user_id TEXT NOT NULL,
      approver_name TEXT NOT NULL,
      approver_role TEXT NOT NULL,
      decision_note TEXT NOT NULL DEFAULT '',
      inspected_preview INTEGER NOT NULL DEFAULT 1,
      idempotency_key TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_doc_approvals_doc ON document_approvals(document_id, created_at);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_doc_approvals_idem ON document_approvals(idempotency_key) WHERE idempotency_key IS NOT NULL;

    CREATE TABLE IF NOT EXISTS document_signatures (
      id TEXT PRIMARY KEY,
      document_id TEXT NOT NULL,
      version_number INTEGER NOT NULL,
      signer_user_id TEXT NOT NULL,
      signer_name TEXT NOT NULL,
      signer_title TEXT NOT NULL,
      trust_level TEXT NOT NULL DEFAULT 'satu_dpbi_internal_tte',
      provider_code TEXT NOT NULL DEFAULT 'satu_dpbi_internal',
      provider_ref TEXT,
      placement_json TEXT NOT NULL DEFAULT '{}',
      document_hash_sha256 TEXT NOT NULL,
      reauth_verified INTEGER NOT NULL DEFAULT 0,
      signed_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_doc_signatures_doc ON document_signatures(document_id, signed_at);

    CREATE TABLE IF NOT EXISTS document_verifications (
      id TEXT PRIMARY KEY,
      document_id TEXT NOT NULL UNIQUE,
      verification_id TEXT NOT NULL UNIQUE,
      document_number TEXT,
      verify_url TEXT NOT NULL,
      final_pdf_sha256 TEXT,
      is_public_active INTEGER NOT NULL DEFAULT 0,
      last_checked_at TEXT,
      check_count INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_doc_verifications_num ON document_verifications(document_number);

    CREATE TABLE IF NOT EXISTS document_batches (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      document_kind TEXT NOT NULL DEFAULT 'sertifikat',
      template_id TEXT NOT NULL,
      template_version INTEGER NOT NULL DEFAULT 1,
      cert_type_code TEXT NOT NULL DEFAULT 'PK',
      batch_code TEXT NOT NULL DEFAULT 'A1',
      year INTEGER NOT NULL,
      signer_user_id TEXT,
      signer_name TEXT NOT NULL,
      signer_title TEXT NOT NULL,
      unit_or_region TEXT NOT NULL DEFAULT 'Nasional',
      source_file_name TEXT NOT NULL DEFAULT '',
      column_mapping_json TEXT NOT NULL DEFAULT '{}',
      total_rows INTEGER NOT NULL DEFAULT 0,
      valid_rows INTEGER NOT NULL DEFAULT 0,
      duplicate_rows INTEGER NOT NULL DEFAULT 0,
      invalid_rows INTEGER NOT NULL DEFAULT 0,
      issued_count INTEGER NOT NULL DEFAULT 0,
      failed_count INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'draft',
      zip_file_id TEXT,
      zip_file_name TEXT,
      created_by_id TEXT NOT NULL,
      created_by_name TEXT NOT NULL,
      approved_by_id TEXT,
      approved_by_name TEXT,
      approved_at TEXT,
      decision_note TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_doc_batches_status ON document_batches(status, created_at);

    CREATE TABLE IF NOT EXISTS document_batch_items (
      id TEXT PRIMARY KEY,
      batch_id TEXT NOT NULL,
      row_index INTEGER NOT NULL,
      idempotency_key TEXT NOT NULL UNIQUE,
      recipient_name TEXT NOT NULL,
      cert_type_code TEXT NOT NULL,
      batch_code TEXT NOT NULL,
      year INTEGER NOT NULL,
      activity_name TEXT NOT NULL,
      issued_date TEXT NOT NULL,
      signer_title TEXT NOT NULL,
      notes TEXT NOT NULL DEFAULT '',
      payload_json TEXT NOT NULL DEFAULT '{}',
      status TEXT NOT NULL DEFAULT 'menunggu',
      error_message TEXT,
      assigned_document_id TEXT,
      assigned_document_number TEXT,
      assigned_verification_id TEXT,
      attempts INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_doc_batch_items_batch ON document_batch_items(batch_id, status);

    CREATE TABLE IF NOT EXISTS document_audit_logs (
      id TEXT PRIMARY KEY,
      document_id TEXT,
      batch_id TEXT,
      action TEXT NOT NULL,
      from_status TEXT,
      to_status TEXT,
      version_number INTEGER,
      actor_user_id TEXT NOT NULL,
      actor_name TEXT NOT NULL,
      actor_role TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      metadata_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_doc_audit_doc ON document_audit_logs(document_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_doc_audit_batch ON document_audit_logs(batch_id, created_at);

    CREATE TABLE IF NOT EXISTS document_attachments (
      id TEXT PRIMARY KEY,
      document_id TEXT NOT NULL,
      file_id TEXT NOT NULL,
      file_name TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size_bytes INTEGER NOT NULL DEFAULT 0,
      uploaded_by_id TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_doc_attachments_doc ON document_attachments(document_id);

    CREATE TABLE IF NOT EXISTS notification_preferences (
      user_id TEXT PRIMARY KEY,
      email_dokumen INTEGER NOT NULL DEFAULT 1,
      email_proposal INTEGER NOT NULL DEFAULT 1,
      email_tugas INTEGER NOT NULL DEFAULT 1,
      email_kegiatan INTEGER NOT NULL DEFAULT 1,
      email_pengingat_aktif INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS inactive_reminder_logs (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      email TEXT NOT NULL,
      stage_days INTEGER NOT NULL,
      login_anchor_at TEXT NOT NULL,
      status TEXT NOT NULL,
      delivery_mode TEXT NOT NULL DEFAULT 'sandbox_outbox',
      error_message TEXT,
      campaign_id TEXT,
      sent_at TEXT NOT NULL,
      UNIQUE(user_id, stage_days, login_anchor_at)
    );
    CREATE INDEX IF NOT EXISTS idx_inactive_rem_user ON inactive_reminder_logs(user_id, sent_at);

    CREATE TABLE IF NOT EXISTS inactive_reminder_exclusions (
      user_id TEXT PRIMARY KEY,
      reason TEXT NOT NULL DEFAULT 'Dikecualikan Super Admin',
      excluded_by_id TEXT NOT NULL,
      excluded_by_name TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    -- Migration 21: Configurable Certificate Type Codes
    CREATE TABLE IF NOT EXISTS document_certificate_types (
      code TEXT PRIMARY KEY,
      label TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      is_system INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      sort_order INTEGER NOT NULL DEFAULT 10,
      created_by TEXT NOT NULL DEFAULT 'system',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_doc_cert_types_active ON document_certificate_types(is_active, sort_order, code);
  `);

  const certTypeSeed = db.prepare(
    `INSERT OR IGNORE INTO document_certificate_types
     (code, label, description, is_system, is_active, sort_order, created_by, created_at, updated_at)
     VALUES (?, ?, ?, 1, 1, ?, 'system', ?, ?)`
  );
  certTypeSeed.run('PK', 'Sertifikat Pengukuhan / Penghargaan', 'Penetapan pengukuhan atau penghargaan resmi Duta Pelajar Berbudaya Indonesia', 10, migNow, migNow);
  certTypeSeed.run('PG', 'Sertifikat Penghargaan Khusus', 'Apresiasi khusus atas prestasi, kontribusi budaya, atau pengabdian unggul', 20, migNow, migNow);
  certTypeSeed.run('PT', 'Sertifikat Partisipasi', 'Keikutsertaan aktif dalam seminar, lokakarya, festival, atau program resmi DPBI', 30, migNow, migNow);
  certTypeSeed.run('KP', 'Sertifikat Kepanitiaan', 'Tugas dan kontribusi sebagai panitia pelaksana kegiatan resmi DPBI', 40, migNow, migNow);

  db.prepare("INSERT OR IGNORE INTO system_settings (key, value, updated_at) VALUES ('inactive_reminder_enabled', 'true', ?)").run(migNow);
  db.prepare("INSERT OR IGNORE INTO system_settings (key, value, updated_at) VALUES ('inactive_reminder_daily_limit', '50', ?)").run(migNow);
  db.prepare("INSERT OR IGNORE INTO system_settings (key, value, updated_at) VALUES ('doc_numbering_prefix', 'DPBI', ?)").run(migNow);
  db.prepare(
    "INSERT OR IGNORE INTO system_settings (key, value, updated_at) VALUES ('official_doc_footer_text', 'Untuk memastikan keaslian dokumen ini, silakan lakukan verifikasi digital melalui sistem resmi Duta Pelajar Berbudaya Indonesia dengan memindai QR Code yang tersedia kemudian masukkan nomor dokumen sesuai yang tertera. Dokumen yang terdaftar dan valid akan otomatis muncul pada sistem database resmi DPBI. Segala bentuk pemalsuan, pengubahan data, maupun penggunaan tanpa izin di luar ketentuan organisasi bukan menjadi tanggung jawab Duta Pelajar Berbudaya Indonesia.', ?)"
  ).run(migNow);

  // Migration 22: Audit Forensik, Persyaratan Dokumen Per Role, Kop Surat Resmi DPBI, CMS Versioning, Helpdesk Typing & Maintenance Scopes
  db.exec(`
    CREATE TABLE IF NOT EXISTS role_document_requirements (
      id TEXT PRIMARY KEY,
      role_code TEXT NOT NULL,
      doc_key TEXT NOT NULL,
      label TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      is_required INTEGER NOT NULL DEFAULT 1,
      allowed_formats TEXT NOT NULL DEFAULT 'PDF / JPG / PNG / Google Drive',
      allow_drive_link INTEGER NOT NULL DEFAULT 1,
      sort_order INTEGER NOT NULL DEFAULT 10,
      updated_by TEXT NOT NULL DEFAULT 'system',
      updated_at TEXT NOT NULL,
      UNIQUE(role_code, doc_key)
    );
    CREATE INDEX IF NOT EXISTS idx_role_doc_req_role ON role_document_requirements(role_code, sort_order);

    CREATE TABLE IF NOT EXISTS personnel_documents (
      id TEXT PRIMARY KEY,
      personnel_id TEXT NOT NULL,
      role_code TEXT NOT NULL,
      doc_key TEXT NOT NULL,
      label TEXT NOT NULL,
      source_type TEXT NOT NULL DEFAULT 'file',
      file_id TEXT,
      file_name TEXT,
      mime_type TEXT,
      drive_url TEXT,
      drive_access_confirmed INTEGER NOT NULL DEFAULT 0,
      verification_status TEXT NOT NULL DEFAULT 'menunggu_verifikasi',
      verification_note TEXT,
      verified_by TEXT,
      verified_at TEXT,
      uploaded_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_personnel_docs_pers ON personnel_documents(personnel_id, doc_key);

    CREATE TABLE IF NOT EXISTS letterhead_configs (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      org_line_1 TEXT NOT NULL,
      org_line_2 TEXT NOT NULL,
      email_line TEXT NOT NULL,
      website_line TEXT NOT NULL,
      logo_url TEXT NOT NULL,
      border_style TEXT NOT NULL DEFAULT 'double_black',
      header_image_file_id TEXT,
      watermark_text TEXT NOT NULL DEFAULT '',
      watermark_opacity INTEGER NOT NULL DEFAULT 15,
      is_default INTEGER NOT NULL DEFAULT 0,
      updated_by TEXT NOT NULL DEFAULT 'system',
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS cms_content_history (
      id TEXT PRIMARY KEY,
      content_key TEXT NOT NULL,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'terbit',
      changed_by TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_cms_history_key ON cms_content_history(content_key, created_at);

    CREATE TABLE IF NOT EXISTS support_ticket_typing (
      ticket_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      user_name TEXT NOT NULL,
      user_role TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (ticket_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS support_ticket_routing_history (
      id TEXT PRIMARY KEY,
      category TEXT NOT NULL,
      assignee_user_id TEXT,
      assignee_name TEXT,
      backup_assignee_user_id TEXT,
      backup_assignee_name TEXT,
      target_role TEXT NOT NULL DEFAULT 'sekretariat_nasional',
      sla_hours INTEGER NOT NULL DEFAULT 24,
      priority TEXT NOT NULL DEFAULT 'sedang',
      is_active INTEGER NOT NULL DEFAULT 1,
      actor_user_id TEXT NOT NULL,
      actor_name TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_support_routing_hist_cat ON support_ticket_routing_history(category, created_at);
  `);

  addColumnIfMissing('users', 'avatar_file_id', 'TEXT');
  addColumnIfMissing('users', 'pending_email', 'TEXT');
  addColumnIfMissing('users', 'email_change_token_hash', 'TEXT');
  addColumnIfMissing('users', 'email_change_expires_at', 'TEXT');

  addColumnIfMissing('personnel', 'identity_locked', 'INTEGER NOT NULL DEFAULT 1');
  addColumnIfMissing('personnel', 'nik', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing('personnel', 'alt_phone', "TEXT NOT NULL DEFAULT ''");

  addColumnIfMissing('invitations', 'delivery_status', "TEXT NOT NULL DEFAULT 'terantre_outbox'");
  addColumnIfMissing('invitations', 'last_error', 'TEXT');
  addColumnIfMissing('invitations', 'extended_count', 'INTEGER NOT NULL DEFAULT 0');

  addColumnIfMissing('cms_contents', 'status', "TEXT NOT NULL DEFAULT 'terbit'");
  addColumnIfMissing('cms_contents', 'published_at', 'TEXT');
  addColumnIfMissing('cms_contents', 'scheduled_at', 'TEXT');

  addColumnIfMissing('public_banners', 'object_fit', "TEXT NOT NULL DEFAULT 'cover'");
  addColumnIfMissing('public_banners', 'object_position', "TEXT NOT NULL DEFAULT 'center'");
  addColumnIfMissing('public_banners', 'transition_style', "TEXT NOT NULL DEFAULT 'slide'");
  addColumnIfMissing('public_banners', 'interval_ms', 'INTEGER NOT NULL DEFAULT 5500');
  addColumnIfMissing('public_banners', 'fallback_url', 'TEXT');

  addColumnIfMissing('documents', 'classification', "TEXT NOT NULL DEFAULT 'internal'");
  addColumnIfMissing('documents', 'document_origin', "TEXT NOT NULL DEFAULT 'internal'");
  addColumnIfMissing('documents', 'file_kind', "TEXT NOT NULL DEFAULT 'pdf'");

  addColumnIfMissing('official_documents', 'classification', "TEXT NOT NULL DEFAULT 'internal'");
  addColumnIfMissing('official_documents', 'document_origin', "TEXT NOT NULL DEFAULT 'internal'");
  addColumnIfMissing('official_documents', 'file_kind', "TEXT NOT NULL DEFAULT 'pdf'");
  addColumnIfMissing('official_documents', 'watermark_enabled', 'INTEGER NOT NULL DEFAULT 1');
  addColumnIfMissing('official_documents', 'letterhead_id', 'TEXT');
  addColumnIfMissing('official_documents', 'extra_payload_json', "TEXT NOT NULL DEFAULT '{}'");

  addColumnIfMissing('letterhead_configs', 'scope', "TEXT NOT NULL DEFAULT 'nasional'");
  addColumnIfMissing('letterhead_configs', 'province_code', 'TEXT');
  addColumnIfMissing('letterhead_configs', 'unit_name', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing('letterhead_configs', 'address_line', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing('letterhead_configs', 'phone_line', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing('letterhead_configs', 'font_family', "TEXT NOT NULL DEFAULT 'TimesRoman'");
  addColumnIfMissing('letterhead_configs', 'font_size', 'INTEGER NOT NULL DEFAULT 17');
  addColumnIfMissing('letterhead_configs', 'spacing_px', 'INTEGER NOT NULL DEFAULT 6');
  addColumnIfMissing('letterhead_configs', 'text_align', "TEXT NOT NULL DEFAULT 'center'");
  addColumnIfMissing('letterhead_configs', 'divider_thickness', 'INTEGER NOT NULL DEFAULT 2');
  addColumnIfMissing('letterhead_configs', 'watermark_enabled', 'INTEGER NOT NULL DEFAULT 1');
  addColumnIfMissing('letterhead_configs', 'watermark_size', 'INTEGER NOT NULL DEFAULT 36');
  addColumnIfMissing('letterhead_configs', 'watermark_position', "TEXT NOT NULL DEFAULT 'diagonal'");
  addColumnIfMissing('letterhead_configs', 'watermark_spacing', 'INTEGER NOT NULL DEFAULT 140');
  addColumnIfMissing('letterhead_configs', 'watermark_repeat', 'INTEGER NOT NULL DEFAULT 1');

  addColumnIfMissing('ticket_messages', 'is_internal', 'INTEGER NOT NULL DEFAULT 0');
  addColumnIfMissing('ticket_messages', 'reply_to_message_id', 'TEXT');

  addColumnIfMissing('support_ticket_routing', 'backup_assignee_user_id', 'TEXT');
  addColumnIfMissing('support_ticket_routing', 'backup_assignee_name', 'TEXT');
  addColumnIfMissing('support_ticket_routing', 'priority', "TEXT NOT NULL DEFAULT 'sedang'");
  addColumnIfMissing('support_ticket_routing', 'is_active', 'INTEGER NOT NULL DEFAULT 1');

  addColumnIfMissing('support_tickets', 'close_requested_at', 'TEXT');
  addColumnIfMissing('support_tickets', 'close_requested_by', 'TEXT');
  addColumnIfMissing('support_tickets', 'close_approved_at', 'TEXT');
  addColumnIfMissing('support_tickets', 'first_staff_reply_at', 'TEXT');
  addColumnIfMissing('support_tickets', 'reopened_at', 'TEXT');

  addColumnIfMissing('announcements', 'slug', 'TEXT');
  addColumnIfMissing('announcements', 'image_file_id', 'TEXT');
  addColumnIfMissing('announcements', 'updated_at', 'TEXT');
  db.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_announcements_slug
    ON announcements(slug)
    WHERE slug IS NOT NULL AND slug != '';
  `);
  const unsluggedAnns = db
    .prepare("SELECT id, title, published_at, updated_at FROM announcements WHERE slug IS NULL OR slug = '' ORDER BY published_at ASC, id ASC")
    .all() as { id: string; title: string; published_at: string; updated_at: string | null }[];
  for (const row of unsluggedAnns) {
    const slug = ensureUniqueAnnouncementSlug(db, row.title || row.id, row.id);
    db.prepare('UPDATE announcements SET slug = ?, updated_at = COALESCE(updated_at, ?, ?) WHERE id = ?').run(
      slug,
      row.published_at || migNow,
      migNow,
      row.id
    );
  }

  // Seed default Kop Surat Resmi DPBI (matching kop_suray_6635824d.pdf)
  db.prepare(
    `INSERT OR IGNORE INTO letterhead_configs
     (id, name, scope, org_line_1, org_line_2, email_line, website_line, logo_url, border_style, watermark_text, watermark_opacity, watermark_enabled, is_default, updated_by, updated_at)
     VALUES ('kop-dpbi-resmi', 'Kop Surat Resmi Nasional DPBI', 'nasional', 'DUTA PELAJAR', 'BERBUDAYA INDONESIA', 'E-mail: dutapelajarberbudayaindonesia@gmail.com', 'Website: linktr.ee/dutapelajarberbudaya', '/assets/aistudio/logotp_bf31c116.png', 'double_black', '', 15, 1, 1, 'system', ?)`
  ).run(migNow);

  db.prepare(
    `INSERT OR IGNORE INTO document_templates
     (id, code, document_kind, name, version, orientation, page_size, letterhead_title, letterhead_subtitle, body_template, footer_text, placeholders_json, default_placement_json, numbering_rule, is_active, created_by, created_at)
     VALUES ('dtpl-berita-acara-v1', 'BERITA_ACARA', 'berita_acara', 'Berita Acara Resmi Kegiatan / Rapat / Serah Terima', 1, 'portrait', 'A4', 'BERITA ACARA RESMI', 'DUTA PELAJAR BERBUDAYA INDONESIA', ?, ?, ?, ?, '[001]/DPBI/BA/[ROMAWI]/[TAHUN]', 1, 'system', ?)`
  ).run(
    'Pada hari ini, tanggal {{tanggal_terbit}}, bertempat di wilayah/unit {{unit_wilayah}}, telah dilaksanakan kegiatan {{nama_kegiatan}} bersama Duta Pelajar Berbudaya Indonesia.\n\nHasil pelaksanaan dan catatan resmi:\n{{catatan}}\n\nDemikian Berita Acara ini dibuat dengan sebenar-benarnya untuk dipergunakan sebagaimana mestinya dalam administrasi resmi SATU DPBI.',
    'Untuk memastikan keaslian dokumen ini, silakan lakukan verifikasi digital melalui sistem resmi Duta Pelajar Berbudaya Indonesia.',
    JSON.stringify(['nama_kegiatan', 'tanggal_terbit', 'unit_wilayah', 'catatan']),
    JSON.stringify({ page: 1, sigX: 330, sigY: 86, sigWidth: 220, sigHeight: 86, qrX: 52, qrY: 86, qrSize: 82 }),
    migNow
  );

  const extraTemplates: Array<[string, string, string, string, string, string, string[], string]> = [
    [
      'dtpl-pbr-v1',
      'TPL-PBR',
      'surat_pemberitahuan',
      'Surat Pemberitahuan Resmi Kegiatan / Informasi',
      'SURAT PEMBERITAHUAN RESMI',
      'Dengan hormat,\nMelalui surat ini, {{unit_wilayah}} {{nama_organisasi}} menyampaikan pemberitahuan resmi kepada {{penerima}} mengenai {{perihal}}.\n\n[Silakan lengkapi rincian waktu, tempat, atau catatan sesuai pedoman resmi yang berlaku.]\n\nDemikian pemberitahuan ini kami sampaikan. Atas perhatian dan kerja samanya kami ucapkan terima kasih.',
      ['unit_wilayah', 'nama_organisasi', 'penerima', 'perihal'],
      '[NNN]/DPBI/PBR/[ROMAWI]/[TAHUN]',
    ],
    [
      'dtpl-rek-v1',
      'TPL-REK',
      'surat_rekomendasi',
      'Surat Rekomendasi Resmi Anggota / Program',
      'SURAT REKOMENDASI RESMI',
      'Yang bertanda tangan di bawah ini, pengurus {{unit_wilayah}} {{nama_organisasi}}, dengan ini memberikan rekomendasi kepada {{penerima}} terkait {{perihal}}.\n\n[Silakan sesuaikan pertimbangan dan masa berlaku rekomendasi sesuai verifikasi administratif resmi hingga {{masa_berlaku}}.]\n\nDemikian surat rekomendasi ini dibuat untuk dipergunakan sebagaimana mestinya.',
      ['unit_wilayah', 'nama_organisasi', 'penerima', 'perihal', 'masa_berlaku'],
      '[NNN]/DPBI/REK/[ROMAWI]/[TAHUN]',
    ],
    [
      'dtpl-png-v1',
      'TPL-PNG',
      'surat_pengantar',
      'Surat Pengantar Berkas / Delegasi Resmi',
      'SURAT PENGANTAR RESMI',
      'Kepada Yth. {{penerima}},\n\nBersama surat ini, {{unit_wilayah}} {{nama_organisasi}} menyampaikan pengantar berkas/dokumen terkait {{perihal}} untuk dapat diterima dan ditindaklanjuti sesuai ketentuan yang berlaku.\n\n[Cantumkan daftar lampiran dan jumlah berkas pada bagian catatan.]\n\nAtas perhatian dan bantuan yang diberikan, kami mengucapkan terima kasih.',
      ['penerima', 'unit_wilayah', 'nama_organisasi', 'perihal'],
      '[NNN]/DPBI/PNG/[ROMAWI]/[TAHUN]',
    ],
  ];
  const extraTplStmt = db.prepare(
    `INSERT OR IGNORE INTO document_templates
     (id, code, document_kind, name, version, orientation, page_size, letterhead_title, letterhead_subtitle, body_template, footer_text, placeholders_json, default_placement_json, numbering_rule, is_active, created_by, created_at)
     VALUES (?, ?, ?, ?, 1, 'portrait', 'A4', ?, 'DUTA PELAJAR BERBUDAYA INDONESIA (DPBI)', ?, ?, ?, ?, ?, 1, 'system', ?)`
  );
  for (const [id, code, kind, name, title, body, phs, rule] of extraTemplates) {
    extraTplStmt.run(
      id,
      code,
      kind,
      name,
      title,
      body,
      'Untuk memastikan keaslian dokumen ini, silakan lakukan verifikasi digital melalui sistem resmi Duta Pelajar Berbudaya Indonesia.',
      JSON.stringify(phs),
      JSON.stringify({ page: 1, sigX: 330, sigY: 86, sigWidth: 220, sigHeight: 86, qrX: 52, qrY: 86, qrSize: 82 }),
      rule,
      migNow
    );
  }

  // Seed default role document requirements
  const roleDocSeed = db.prepare(
    `INSERT OR IGNORE INTO role_document_requirements
     (id, role_code, doc_key, label, description, is_required, allowed_formats, allow_drive_link, sort_order, updated_by, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, 'system', ?)`
  );
  const defaultRoleDocs: Array<[string, string, string, string, number, number]> = [
    ['duta', 'pasFoto', 'Pas Foto Resmi', 'Foto latar biru/merah berpakaian rapi atau seragam resmi.', 1, 10],
    ['duta', 'kartuPelajar', 'Kartu Pelajar / Identitas Sekolah', 'Scan kartu pelajar atau surat keterangan aktif sekolah.', 1, 20],
    ['duta', 'suratSekolah', 'Surat Rekomendasi Sekolah', 'Rekomendasi kepala sekolah atau pembina kesiswaan.', 1, 30],
    ['duta', 'izinWali', 'Surat Izin Orang Tua / Wali', 'Persetujuan tertulis orang tua/wali bermeterai/ttd.', 1, 40],
    ['duta', 'suratKesediaan', 'Surat Kesediaan Mengabdi', 'Pakta komitmen masa bakti Duta Pelajar Berbudaya.', 1, 50],
    ['koordinator_wilayah', 'pasFoto', 'Pas Foto Resmi', 'Foto formal untuk SK penetapan Koordinator Wilayah.', 1, 10],
    ['koordinator_wilayah', 'skPenetapan', 'SK / Surat Tugas Wilayah', 'Surat keputusan penugasan Koordinator Wilayah.', 1, 20],
    ['koordinator_wilayah', 'paktaIntegritas', 'Pakta Integritas Koordinator', 'Komitmen pengawasan wilayah dan perlindungan pelajar.', 1, 30],
    ['pengurus_nasional', 'pasFoto', 'Pas Foto Resmi', 'Foto formal Pengurus Nasional.', 1, 10],
    ['pengurus_nasional', 'skPenetapan', 'SK Pengurus Nasional', 'SK pengangkatan pengurus pusat.', 1, 20],
    ['sekretariat_nasional', 'pasFoto', 'Pas Foto Resmi', 'Foto formal Sekretariat Nasional.', 1, 10],
    ['sekretariat_nasional', 'skPenetapan', 'SK Sekretariat Nasional', 'SK penugasan kesekretariatan.', 1, 20],
    ['wakil_super_admin', 'skPenetapan', 'SK Penetapan Pimpinan', 'Surat keputusan penugasan administrator senior.', 1, 10],
    ['penanggung_jawab', 'skPenetapan', 'SK Penanggung Jawab Nasional', 'Surat keputusan penanggung jawab organisasi.', 1, 10],
    ['alumni', 'sertifikatPurna', 'Sertifikat Purna Tugas / Alumni', 'Bukti kelulusan masa tugas angkatan sebelumnya.', 0, 10],
  ];
  for (const [rc, dk, lbl, desc, reqFlag, sortOrd] of defaultRoleDocs) {
    roleDocSeed.run(`req-${rc}-${dk}`, rc, dk, lbl, desc, reqFlag, 'PDF / JPG / PNG / Google Drive', sortOrd, migNow);
  }

  // Extended Maintenance Settings defaults (non-destructive)
  const extraMaintDefaults: Array<[string, string]> = [
    ['maintenance_description', 'Pemeliharaan berkala infrastruktur basis data, keamanan sesi, dan peningkatan layanan portal nasional.'],
    ['maintenance_phone', ''],
    ['maintenance_info_url', ''],
    ['maintenance_logo_url', '/assets/aistudio/logotp_bf31c116.png'],
    ['maintenance_illustration', '/assets/aistudio/assets-maintenance_cf20d827.png'],
    ['maintenance_theme', 'navy'],
    ['maintenance_schedule_start', ''],
    ['maintenance_schedule_end', ''],
    ['maintenance_scope_mode', 'all_app'],
    ['maintenance_blocked_targets', '[]'],
  ];
  const seedMaintStmt = db.prepare('INSERT OR IGNORE INTO system_settings (key, value, updated_at) VALUES (?, ?, ?)');
  for (const [mk, mv] of extraMaintDefaults) {
    seedMaintStmt.run(mk, mv, migNow);
  }

  // Migration 23-26 (v4.7.0): Watermark configurability, Visual Audit Diff, Temporary Permissions,
  // War Room Coordination, Dynamic Public Forms, Partner Portal, Duta Portfolios, Blog CMS, Gallery, FAQ Candidates, BI Snapshots & Excel Import History
  addColumnIfMissing('letterhead_configs', 'watermark_source', "TEXT NOT NULL DEFAULT 'pattern'");
  addColumnIfMissing('letterhead_configs', 'watermark_rotation', 'INTEGER NOT NULL DEFAULT -32');
  addColumnIfMissing('audit_logs', 'before_json', 'TEXT');
  addColumnIfMissing('audit_logs', 'after_json', 'TEXT');
  addColumnIfMissing('audit_logs', 'reason', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing('audit_logs', 'province_code', 'TEXT');
  addColumnIfMissing('audit_logs', 'risk_level', "TEXT NOT NULL DEFAULT 'low'");
  addColumnIfMissing('lkl_reports', 'offline_client_id', 'TEXT');
  addColumnIfMissing('lkl_reports', 'sync_version', 'INTEGER NOT NULL DEFAULT 1');
  addColumnIfMissing('lkl_reports', 'checklist_json', "TEXT DEFAULT '[]'");
  addColumnIfMissing('flagship_programs', 'milestones_json', "TEXT DEFAULT '[]'");
  addColumnIfMissing('flagship_programs', 'partners_json', "TEXT DEFAULT '[]'");
  addColumnIfMissing('flagship_programs', 'schedule_text', "TEXT DEFAULT ''");
  addColumnIfMissing('flagship_programs', 'summary_report', "TEXT DEFAULT ''");
  addColumnIfMissing('personnel', 'public_consent_granted', 'INTEGER NOT NULL DEFAULT 0');
  addColumnIfMissing('users', 'last_access_review_at', 'TEXT');

  db.exec(`
    CREATE TABLE IF NOT EXISTS temporary_permissions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      user_name TEXT NOT NULL,
      module_code TEXT NOT NULL,
      action_code TEXT NOT NULL,
      province_code TEXT,
      reason TEXT NOT NULL DEFAULT '',
      granted_by_id TEXT NOT NULL,
      granted_by_name TEXT NOT NULL,
      starts_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      revoked_at TEXT,
      revoked_by TEXT,
      status TEXT NOT NULL DEFAULT 'aktif',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_temp_perm_user ON temporary_permissions(user_id, status, expires_at);

    CREATE TABLE IF NOT EXISTS war_room_briefs (
      id TEXT PRIMARY KEY,
      province_code TEXT,
      province_name TEXT NOT NULL DEFAULT 'Nasional',
      title TEXT NOT NULL,
      agenda TEXT NOT NULL,
      notes TEXT NOT NULL DEFAULT '',
      decision_summary TEXT NOT NULL DEFAULT '',
      pic_user_id TEXT,
      pic_name TEXT NOT NULL DEFAULT '',
      due_date TEXT,
      priority TEXT NOT NULL DEFAULT 'sedang',
      status TEXT NOT NULL DEFAULT 'terbuka',
      linked_proposal_id TEXT,
      linked_lkl_id TEXT,
      linked_ticket_id TEXT,
      created_by_id TEXT NOT NULL,
      created_by_name TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_war_room_prov ON war_room_briefs(province_code, status);

    CREATE TABLE IF NOT EXISTS dynamic_forms (
      id TEXT PRIMARY KEY,
      slug TEXT NOT NULL UNIQUE,
      title TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'kegiatan',
      description TEXT NOT NULL DEFAULT '',
      fields_json TEXT NOT NULL DEFAULT '[]',
      status TEXT NOT NULL DEFAULT 'draft',
      is_public INTEGER NOT NULL DEFAULT 1,
      quota INTEGER,
      opens_at TEXT,
      closes_at TEXT,
      province_code TEXT,
      created_by_id TEXT NOT NULL,
      created_by_name TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS dynamic_form_submissions (
      id TEXT PRIMARY KEY,
      form_id TEXT NOT NULL,
      submission_code TEXT NOT NULL UNIQUE,
      applicant_name TEXT NOT NULL,
      applicant_email TEXT NOT NULL,
      applicant_phone TEXT NOT NULL DEFAULT '',
      province_code TEXT,
      answers_json TEXT NOT NULL DEFAULT '{}',
      status TEXT NOT NULL DEFAULT 'diterima',
      reviewer_note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_dyn_form_sub_form ON dynamic_form_submissions(form_id, status);

    CREATE TABLE IF NOT EXISTS partner_proposals (
      id TEXT PRIMARY KEY,
      reference_code TEXT NOT NULL UNIQUE,
      org_name TEXT NOT NULL,
      contact_name TEXT NOT NULL,
      contact_email TEXT NOT NULL,
      contact_phone TEXT NOT NULL DEFAULT '',
      sector TEXT NOT NULL DEFAULT 'Pendidikan',
      province_code TEXT,
      program_slug TEXT,
      title TEXT NOT NULL,
      summary TEXT NOT NULL,
      attachment_file_id TEXT,
      attachment_file_name TEXT,
      status TEXT NOT NULL DEFAULT 'diajukan',
      collaboration_progress TEXT NOT NULL DEFAULT 'Menunggu peninjauan sekretariat kemitraan.',
      public_milestone_note TEXT NOT NULL DEFAULT '',
      assigned_pic_name TEXT,
      access_token_hash TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_partner_prop_status ON partner_proposals(status, created_at);

    CREATE TABLE IF NOT EXISTS duta_portfolios (
      id TEXT PRIMARY KEY,
      personnel_id TEXT,
      user_id TEXT NOT NULL,
      author_name TEXT NOT NULL,
      province_code TEXT,
      title TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'Prestasi Budaya',
      description TEXT NOT NULL,
      evidence_url TEXT NOT NULL DEFAULT '',
      evidence_file_id TEXT,
      achieved_at TEXT NOT NULL,
      consent_public INTEGER NOT NULL DEFAULT 0,
      moderation_status TEXT NOT NULL DEFAULT 'menunggu',
      moderator_note TEXT NOT NULL DEFAULT '',
      is_featured INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_duta_port_mod ON duta_portfolios(moderation_status, is_featured);

    CREATE TABLE IF NOT EXISTS blog_posts (
      id TEXT PRIMARY KEY,
      slug TEXT NOT NULL UNIQUE,
      title TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'Berita Organisasi',
      excerpt TEXT NOT NULL DEFAULT '',
      body_markdown TEXT NOT NULL,
      thumbnail_url TEXT NOT NULL DEFAULT '',
      seo_title TEXT NOT NULL DEFAULT '',
      seo_description TEXT NOT NULL DEFAULT '',
      author_id TEXT NOT NULL,
      author_name TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'draft',
      scheduled_publish_at TEXT,
      published_at TEXT,
      province_code TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_blog_status_pub ON blog_posts(status, published_at);

    CREATE TABLE IF NOT EXISTS curated_gallery (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      caption TEXT NOT NULL DEFAULT '',
      program_slug TEXT,
      province_code TEXT,
      image_url TEXT NOT NULL DEFAULT '',
      file_id TEXT,
      photo_credit TEXT NOT NULL,
      usage_rights TEXT NOT NULL DEFAULT 'Hak Publikasi Internal & Publik DPBI',
      pii_screened INTEGER NOT NULL DEFAULT 0,
      moderation_status TEXT NOT NULL DEFAULT 'menunggu',
      is_public INTEGER NOT NULL DEFAULT 0,
      uploaded_by_id TEXT NOT NULL,
      uploaded_by_name TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS faq_candidates (
      id TEXT PRIMARY KEY,
      source_ticket_id TEXT,
      question TEXT NOT NULL,
      answer TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'Umum',
      pii_scrubbed INTEGER NOT NULL DEFAULT 1,
      status TEXT NOT NULL DEFAULT 'menunggu_persetujuan',
      approved_by_name TEXT,
      approved_at TEXT,
      created_by_name TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS analytics_snapshots (
      id TEXT PRIMARY KEY,
      period_type TEXT NOT NULL,
      period_label TEXT NOT NULL,
      province_code TEXT,
      metrics_json TEXT NOT NULL,
      methodology_note TEXT NOT NULL,
      checksum_sha256 TEXT NOT NULL,
      is_sealed INTEGER NOT NULL DEFAULT 1,
      created_by_id TEXT NOT NULL,
      created_by_name TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS excel_import_logs (
      id TEXT PRIMARY KEY,
      import_type TEXT NOT NULL,
      file_name TEXT NOT NULL,
      total_rows INTEGER NOT NULL DEFAULT 0,
      valid_rows INTEGER NOT NULL DEFAULT 0,
      duplicate_rows INTEGER NOT NULL DEFAULT 0,
      error_rows INTEGER NOT NULL DEFAULT 0,
      committed_rows INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'dikonfirmasi',
      summary_note TEXT NOT NULL DEFAULT '',
      actor_id TEXT NOT NULL,
      actor_name TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
  `);

  // Record schema migration versions cleanly (1..26)
  const migStmt = db.prepare('INSERT OR IGNORE INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)');
  migStmt.run(1, 'baseline_satu_dpbi_v4', migNow);
  migStmt.run(2, 'security_hardening_file_grants_and_24h_session_cap', migNow);
  migStmt.run(3, 'connected_workflow_linkage_and_email_center', migNow);
  migStmt.run(4, 'personnel_account_invitation_separation', migNow);
  migStmt.run(5, 'org_structure_and_programs', migNow);
  migStmt.run(6, 'approval_history_and_programs_sync', migNow);
  migStmt.run(7, 'email_18_templates_and_html', migNow);
  migStmt.run(8, 'correspondence_and_document_versioning', migNow);
  migStmt.run(9, 'handover_package_and_location_proof', migNow);
  migStmt.run(10, 'maintenance_and_versioning_settings', migNow);
  migStmt.run(11, 'support_tickets_and_error_center', migNow);
  migStmt.run(12, 'idempotency_optimistic_concurrency_and_soft_delete', migNow);
  migStmt.run(13, 'user_preferences_and_accessibility', migNow);
  migStmt.run(14, 'master_directive_email_attachments_queue_lifecycle_policy', migNow);
  migStmt.run(15, 'public_promotional_banners_and_visual_overhaul', migNow);
  migStmt.run(16, 'otp_login_batch100_document_lifecycle_maintenance_lock', migNow);
  migStmt.run(17, 'trusted_devices_maintenance_404_dual_logo_email', migNow);
  migStmt.run(18, 'persistent_email_scheduler_and_indexes', migNow);
  migStmt.run(19, 'v42_helpdesk_2way_emergency_two_person_and_scheduling', migNow);
  migStmt.run(20, 'v43_official_document_center_tte_qr_verify_bulk_and_inactive_reminders', migNow);
  migStmt.run(21, 'v44_configurable_certificate_types', migNow);
  migStmt.run(22, 'v44_audit_forensic_reconstruction', migNow);
  migStmt.run(23, 'v47_watermark_config_and_visual_audit_diff', migNow);
  migStmt.run(24, 'v47_superadmin_temp_permissions_and_war_room', migNow);
  migStmt.run(25, 'v47_dynamic_forms_partner_portal_and_portfolios', migNow);
  migStmt.run(26, 'v47_cms_blog_gallery_faq_bi_snapshots_and_excel_logs', migNow);

  // Migration 27: Pemulihan & penyempurnaan menyeluruh Pengumuman, Blog, Galeri, Formulir Dinamis, Kemitraan & Portofolio
  addColumnIfMissing('announcements', 'category', "TEXT NOT NULL DEFAULT 'Umum'");
  addColumnIfMissing('announcements', 'attachment_file_id', 'TEXT');
  addColumnIfMissing('announcements', 'attachment_file_name', 'TEXT');

  addColumnIfMissing('blog_posts', 'tags_json', "TEXT NOT NULL DEFAULT '[]'");

  addColumnIfMissing('curated_gallery', 'album_name', "TEXT NOT NULL DEFAULT 'Galeri Nusantara'");
  addColumnIfMissing('curated_gallery', 'alt_text', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing('curated_gallery', 'sort_order', 'INTEGER NOT NULL DEFAULT 10');

  addColumnIfMissing('dynamic_forms', 'confirmation_message', "TEXT NOT NULL DEFAULT 'Pendaftaran atau kiriman formulir Anda telah diterima dan tercatat resmi.'");
  addColumnIfMissing('dynamic_forms', 'notify_emails_json', "TEXT NOT NULL DEFAULT '[]'");

  addColumnIfMissing('partner_proposals', 'mou_file_id', 'TEXT');
  addColumnIfMissing('partner_proposals', 'mou_file_name', 'TEXT');
  addColumnIfMissing('partner_proposals', 'monitoring_notes', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing('partner_proposals', 'outcome_report', "TEXT NOT NULL DEFAULT ''");

  addColumnIfMissing('duta_portfolios', 'evidence_file_name', 'TEXT');
  addColumnIfMissing('duta_portfolios', 'visibility', "TEXT NOT NULL DEFAULT 'publik'");
  addColumnIfMissing('duta_portfolios', 'works_summary', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing('duta_portfolios', 'certificates_summary', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing('duta_portfolios', 'org_experience_summary', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing('duta_portfolios', 'impact_summary', "TEXT NOT NULL DEFAULT ''");

  db.exec(`
    CREATE TABLE IF NOT EXISTS announcement_history (
      id TEXT PRIMARY KEY,
      announcement_id TEXT NOT NULL,
      action TEXT NOT NULL,
      status_after TEXT NOT NULL,
      actor_user_id TEXT NOT NULL,
      actor_name TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_ann_history ON announcement_history(announcement_id, created_at);

    CREATE TABLE IF NOT EXISTS blog_post_history (
      id TEXT PRIMARY KEY,
      post_id TEXT NOT NULL,
      action TEXT NOT NULL,
      status_after TEXT NOT NULL,
      actor_user_id TEXT NOT NULL,
      actor_name TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_blog_history ON blog_post_history(post_id, created_at);

    CREATE TABLE IF NOT EXISTS partner_messages (
      id TEXT PRIMARY KEY,
      proposal_id TEXT NOT NULL,
      sender_type TEXT NOT NULL DEFAULT 'sekretariat',
      sender_name TEXT NOT NULL,
      message TEXT NOT NULL,
      attachment_file_id TEXT,
      attachment_file_name TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_partner_msg_prop ON partner_messages(proposal_id, created_at);

    CREATE TABLE IF NOT EXISTS portfolio_history (
      id TEXT PRIMARY KEY,
      portfolio_id TEXT NOT NULL,
      action TEXT NOT NULL,
      status_after TEXT NOT NULL,
      actor_user_id TEXT NOT NULL,
      actor_name TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_portfolio_hist ON portfolio_history(portfolio_id, created_at);
  `);

  migStmt.run(27, 'v47_recovery_full_cms_comms_forms_partners_portfolios', migNow);

  // Migration 28: Penyempurnaan menyeluruh v4.8.0 (pin & masa berlaku pengumuman, alur persetujuan & SEO artikel multi-tahap, galeri video/riwayat, persetujuan formulir regional & redirect slug, masa berlaku kemitraan, profil publik portofolio)
  addColumnIfMissing('announcements', 'is_pinned', 'INTEGER NOT NULL DEFAULT 0');
  addColumnIfMissing('announcements', 'expires_at', 'TEXT');

  addColumnIfMissing('blog_posts', 'focus_keyword', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing('blog_posts', 'event_location', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing('blog_posts', 'event_date', 'TEXT');
  addColumnIfMissing('blog_posts', 'photo_caption', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing('blog_posts', 'photo_source', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing('blog_posts', 'source_references', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing('blog_posts', 'supporting_gallery_json', "TEXT NOT NULL DEFAULT '[]'");
  addColumnIfMissing('blog_posts', 'og_image_url', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing('blog_posts', 'approval_stage', "TEXT NOT NULL DEFAULT 'selesai'");
  addColumnIfMissing('blog_posts', 'proposer_role', "TEXT NOT NULL DEFAULT 'sekretariat_nasional'");
  addColumnIfMissing('blog_posts', 'korwil_approved_by', 'TEXT');
  addColumnIfMissing('blog_posts', 'korwil_approved_at', 'TEXT');
  addColumnIfMissing('blog_posts', 'super_admin_approved_by', 'TEXT');
  addColumnIfMissing('blog_posts', 'super_admin_approved_at', 'TEXT');
  addColumnIfMissing('blog_posts', 'sekretariat_approved_by', 'TEXT');
  addColumnIfMissing('blog_posts', 'sekretariat_approved_at', 'TEXT');
  addColumnIfMissing('blog_posts', 'revision_note', "TEXT NOT NULL DEFAULT ''");

  addColumnIfMissing('curated_gallery', 'media_type', "TEXT NOT NULL DEFAULT 'image'");
  addColumnIfMissing('curated_gallery', 'location', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing('curated_gallery', 'activity_date', 'TEXT');

  addColumnIfMissing('dynamic_forms', 'requires_national_approval', 'INTEGER NOT NULL DEFAULT 0');
  addColumnIfMissing('dynamic_forms', 'approval_status', "TEXT NOT NULL DEFAULT 'disetujui'");
  addColumnIfMissing('dynamic_forms', 'approved_by_name', 'TEXT');
  addColumnIfMissing('dynamic_forms', 'approval_note', "TEXT NOT NULL DEFAULT ''");

  addColumnIfMissing('partner_proposals', 'valid_from', 'TEXT');
  addColumnIfMissing('partner_proposals', 'valid_until', 'TEXT');
  addColumnIfMissing('partner_proposals', 'partner_status', "TEXT NOT NULL DEFAULT 'aktif'");

  addColumnIfMissing('duta_portfolios', 'batch_label', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing('duta_portfolios', 'program_slug', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing('duta_portfolios', 'awards_summary', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing('duta_portfolios', 'articles_summary', "TEXT NOT NULL DEFAULT ''");

  db.exec(`
    CREATE TABLE IF NOT EXISTS blog_slug_redirects (
      old_slug TEXT PRIMARY KEY,
      post_id TEXT NOT NULL,
      new_slug TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_blog_redirect_post ON blog_slug_redirects(post_id);

    CREATE TABLE IF NOT EXISTS blog_approval_history (
      id TEXT PRIMARY KEY,
      post_id TEXT NOT NULL,
      stage TEXT NOT NULL,
      decision TEXT NOT NULL,
      actor_user_id TEXT NOT NULL,
      actor_name TEXT NOT NULL,
      actor_role TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_blog_approval_post ON blog_approval_history(post_id, created_at);

    CREATE TABLE IF NOT EXISTS gallery_history (
      id TEXT PRIMARY KEY,
      gallery_id TEXT NOT NULL,
      action TEXT NOT NULL,
      status_after TEXT NOT NULL,
      actor_user_id TEXT NOT NULL,
      actor_name TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_gallery_hist ON gallery_history(gallery_id, created_at);

    CREATE TABLE IF NOT EXISTS form_slug_redirects (
      old_slug TEXT PRIMARY KEY,
      form_id TEXT NOT NULL,
      new_slug TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_form_redirect_id ON form_slug_redirects(form_id);
  `);

  migStmt.run(28, 'v48_article_workflow_seo_gallery_video_forms_partner_portfolio', migNow);

  // Migration 29: Addendum v4.9.0 — Pemisahan Berita & Artikel, Komentar & Rating, Revisi & Pemulihan Konten,
  // Form Builder 4 Mode Visibilitas + Undangan Massal, dan Galeri Watermark Otomatis
  addColumnIfMissing('blog_posts', 'content_type', "TEXT NOT NULL DEFAULT 'berita'");
  addColumnIfMissing('blog_posts', 'subtitle', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing('blog_posts', 'reporter_name', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing('blog_posts', 'editor_reviewer_name', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing('blog_posts', 'fact_check_notes', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing('blog_posts', 'interviewees_json', "TEXT NOT NULL DEFAULT '[]'");
  addColumnIfMissing('blog_posts', 'interview_quotes_json', "TEXT NOT NULL DEFAULT '[]'");
  addColumnIfMissing('blog_posts', 'supporting_doc_refs_json', "TEXT NOT NULL DEFAULT '[]'");
  addColumnIfMissing('blog_posts', 'who_text', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing('blog_posts', 'what_text', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing('blog_posts', 'when_text', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing('blog_posts', 'where_text', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing('blog_posts', 'why_text', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing('blog_posts', 'how_text', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing('blog_posts', 'bibliography', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing('blog_posts', 'article_kind', "TEXT NOT NULL DEFAULT 'opini'");
  addColumnIfMissing('blog_posts', 'author_bio', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing('blog_posts', 'is_featured', 'INTEGER NOT NULL DEFAULT 0');
  addColumnIfMissing('blog_posts', 'comments_enabled', 'INTEGER NOT NULL DEFAULT 1');
  addColumnIfMissing('blog_posts', 'ratings_enabled', 'INTEGER NOT NULL DEFAULT 1');
  addColumnIfMissing('blog_posts', 'rating_scale_max', 'INTEGER NOT NULL DEFAULT 5');
  addColumnIfMissing('blog_posts', 'views_count', 'INTEGER NOT NULL DEFAULT 0');
  addColumnIfMissing('blog_posts', 'unique_visitors_count', 'INTEGER NOT NULL DEFAULT 0');
  addColumnIfMissing('blog_posts', 'reading_minutes', 'INTEGER NOT NULL DEFAULT 1');
  addColumnIfMissing('blog_posts', 'correction_note', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing('blog_posts', 'corrected_at', 'TEXT');
  addColumnIfMissing('blog_posts', 'written_at', 'TEXT');
  addColumnIfMissing('blog_posts', 'program_slug', "TEXT NOT NULL DEFAULT ''");

  db.exec(`
    CREATE TABLE IF NOT EXISTS editorial_comments (
      id TEXT PRIMARY KEY,
      post_id TEXT NOT NULL,
      parent_comment_id TEXT,
      user_id TEXT,
      author_name TEXT NOT NULL,
      author_role TEXT NOT NULL DEFAULT 'publik',
      author_email TEXT NOT NULL DEFAULT '',
      body TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'menunggu',
      report_count INTEGER NOT NULL DEFAULT 0,
      report_reasons_json TEXT NOT NULL DEFAULT '[]',
      moderated_by TEXT,
      moderation_note TEXT NOT NULL DEFAULT '',
      ip_hash TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_ed_comments_post ON editorial_comments(post_id, status, created_at);

    CREATE TABLE IF NOT EXISTS editorial_ratings (
      id TEXT PRIMARY KEY,
      post_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      rating INTEGER NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(post_id, user_id)
    );
    CREATE INDEX IF NOT EXISTS idx_ed_ratings_post ON editorial_ratings(post_id);

    CREATE TABLE IF NOT EXISTS editorial_revisions (
      id TEXT PRIMARY KEY,
      post_id TEXT NOT NULL,
      version_number INTEGER NOT NULL,
      content_type TEXT NOT NULL DEFAULT 'berita',
      title TEXT NOT NULL,
      status_at_snapshot TEXT NOT NULL,
      snapshot_json TEXT NOT NULL,
      change_note TEXT NOT NULL DEFAULT '',
      editor_note TEXT NOT NULL DEFAULT '',
      actor_user_id TEXT NOT NULL,
      actor_name TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_ed_revisions_post ON editorial_revisions(post_id, version_number);

    CREATE TABLE IF NOT EXISTS editorial_views (
      id TEXT PRIMARY KEY,
      post_id TEXT NOT NULL,
      visitor_hash TEXT NOT NULL,
      view_date TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE(post_id, visitor_hash, view_date)
    );
    CREATE INDEX IF NOT EXISTS idx_ed_views_post ON editorial_views(post_id, view_date);
  `);

  addColumnIfMissing('dynamic_forms', 'visibility_mode', "TEXT NOT NULL DEFAULT 'publik'");
  addColumnIfMissing('dynamic_forms', 'show_in_public_list', 'INTEGER NOT NULL DEFAULT 1');
  addColumnIfMissing('dynamic_forms', 'show_in_internal_search', 'INTEGER NOT NULL DEFAULT 1');
  addColumnIfMissing('dynamic_forms', 'allow_search_index', 'INTEGER NOT NULL DEFAULT 1');
  addColumnIfMissing('dynamic_forms', 'require_login', 'INTEGER NOT NULL DEFAULT 0');
  addColumnIfMissing('dynamic_forms', 'one_response_per_user', 'INTEGER NOT NULL DEFAULT 0');
  addColumnIfMissing('dynamic_forms', 'allowed_roles_json', "TEXT NOT NULL DEFAULT '[]'");
  addColumnIfMissing('dynamic_forms', 'allowed_provinces_json', "TEXT NOT NULL DEFAULT '[]'");
  addColumnIfMissing('dynamic_forms', 'allowed_batches_json', "TEXT NOT NULL DEFAULT '[]'");
  addColumnIfMissing('dynamic_forms', 'access_token_hash', 'TEXT');
  addColumnIfMissing('dynamic_forms', 'access_token_preview', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing('dynamic_forms', 'link_expires_at', 'TEXT');
  addColumnIfMissing('dynamic_forms', 'closed_message', "TEXT NOT NULL DEFAULT 'Formulir ini sedang ditutup atau tidak lagi menerima tanggapan.'");
  addColumnIfMissing('dynamic_forms', 'is_archived', 'INTEGER NOT NULL DEFAULT 0');
  addColumnIfMissing('dynamic_forms', 'form_settings_json', "TEXT NOT NULL DEFAULT '{}'");

  addColumnIfMissing('dynamic_form_submissions', 'user_id', 'TEXT');
  addColumnIfMissing('dynamic_form_submissions', 'invitation_id', 'TEXT');
  addColumnIfMissing('dynamic_form_submissions', 'completion_seconds', 'INTEGER NOT NULL DEFAULT 0');

  db.exec(`
    CREATE TABLE IF NOT EXISTS form_invitations (
      id TEXT PRIMARY KEY,
      form_id TEXT NOT NULL,
      campaign_id TEXT,
      recipient_user_id TEXT,
      recipient_email TEXT NOT NULL,
      recipient_name TEXT NOT NULL DEFAULT '',
      province_code TEXT,
      role_code TEXT,
      token_hash TEXT NOT NULL UNIQUE,
      status TEXT NOT NULL DEFAULT 'terjadwal',
      sent_at TEXT,
      opened_at TEXT,
      submitted_at TEXT,
      expires_at TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_form_inv_form ON form_invitations(form_id, status);
    CREATE INDEX IF NOT EXISTS idx_form_inv_email ON form_invitations(form_id, recipient_email);

    CREATE TABLE IF NOT EXISTS form_submission_history (
      id TEXT PRIMARY KEY,
      submission_id TEXT NOT NULL,
      form_id TEXT NOT NULL,
      action TEXT NOT NULL,
      status_after TEXT NOT NULL,
      actor_user_id TEXT NOT NULL,
      actor_name TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_form_sub_hist ON form_submission_history(submission_id, created_at);
  `);

  addColumnIfMissing('curated_gallery', 'allow_download', 'INTEGER NOT NULL DEFAULT 1');
  addColumnIfMissing('curated_gallery', 'private_file_id', 'TEXT');
  addColumnIfMissing('curated_gallery', 'photographer_name', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing('curated_gallery', 'event_name', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing('curated_gallery', 'watermark_override_json', "TEXT NOT NULL DEFAULT '{}'");
  addColumnIfMissing('curated_gallery', 'download_count', 'INTEGER NOT NULL DEFAULT 0');
  addColumnIfMissing('curated_gallery', 'is_archived', 'INTEGER NOT NULL DEFAULT 0');

  db.exec(`
    CREATE TABLE IF NOT EXISTS gallery_download_logs (
      id TEXT PRIMARY KEY,
      gallery_id TEXT NOT NULL,
      user_id TEXT,
      user_name TEXT NOT NULL DEFAULT 'Publik',
      downloader_ip_hash TEXT NOT NULL DEFAULT '',
      watermark_applied INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_gal_dl_logs ON gallery_download_logs(gallery_id, created_at);
  `);

  const watermarkDefaults: Array<[string, string]> = [
    ['watermark_enabled', 'true'],
    ['watermark_text', 'Foto ini milik Duta Pelajar Berbudaya Indonesia'],
    ['watermark_logo_path', '/assets/aistudio/logotp_bf31c116.png'],
    ['watermark_logo_file_id', ''],
    ['watermark_position', 'bottom-right'],
    ['watermark_opacity', '0.88'],
    ['watermark_logo_scale', '0.12'],
    ['watermark_font_size', '18'],
    ['watermark_margin', '24'],
  ];
  const seedWmStmt = db.prepare('INSERT OR IGNORE INTO system_settings (key, value, updated_at) VALUES (?, ?, ?)');
  for (const [wk, wv] of watermarkDefaults) {
    seedWmStmt.run(wk, wv, migNow);
  }

  db.prepare(
    `UPDATE blog_posts
     SET content_type = 'artikel',
         article_kind = 'edukasi',
         bibliography = CASE WHEN bibliography = '' THEN 'Pedoman Tata Persuratan Nasional SATU DPBI v4.9; Standar Hashing Integritas SHA-256.' ELSE bibliography END,
         author_bio = CASE WHEN author_bio = '' THEN 'Pengelola sistem administrasi terpadu dan arsitektur verifikasi naskah resmi DPBI.' ELSE author_bio END,
         reading_minutes = 2,
         is_featured = 1
     WHERE id = 'blg-demo-1' AND content_type = 'berita' AND bibliography = ''`
  ).run();

  migStmt.run(29, 'v49_addendum_berita_artikel_forms_watermark_analytics', migNow);

  // Migration 30: Penyempurnaan Menyeluruh v4.9.0 — Kategori & Tag Terpisah Berita/Artikel,
  // Portal Mitra Eksternal Terisolasi, LKL 9-Tahap + Komentar/Revisi, Realisasi & Perubahan Resmi Proposal,
  // Monitoring Program Kerja, Arsip & Template Persuratan, Mode Stempel QR PDF, Quiet Hours & Digest Notifikasi
  db.exec(`
    CREATE TABLE IF NOT EXISTS editorial_categories (
      id TEXT PRIMARY KEY,
      content_type TEXT NOT NULL DEFAULT 'berita',
      name TEXT NOT NULL,
      slug TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      image_url TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'aktif',
      sort_order INTEGER NOT NULL DEFAULT 10,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(content_type, slug)
    );
    CREATE INDEX IF NOT EXISTS idx_ed_cat_type ON editorial_categories(content_type, status, sort_order);

    CREATE TABLE IF NOT EXISTS editorial_tags (
      id TEXT PRIMARY KEY,
      content_type TEXT NOT NULL DEFAULT 'berita',
      name TEXT NOT NULL,
      slug TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'aktif',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(content_type, slug)
    );

    CREATE TABLE IF NOT EXISTS partner_accounts (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      organization_name TEXT NOT NULL,
      organization_type TEXT NOT NULL DEFAULT 'Komunitas / Lembaga',
      pic_name TEXT NOT NULL,
      pic_title TEXT NOT NULL DEFAULT 'Penanggung Jawab',
      pic_phone TEXT NOT NULL DEFAULT '',
      website TEXT NOT NULL DEFAULT '',
      address TEXT NOT NULL DEFAULT '',
      cooperation_focus TEXT NOT NULL DEFAULT 'Pendidikan & Kebudayaan',
      organization_profile TEXT NOT NULL DEFAULT '',
      logo_file_id TEXT,
      legal_doc_file_id TEXT,
      status TEXT NOT NULL DEFAULT 'aktif',
      verification_status TEXT NOT NULL DEFAULT 'menunggu',
      verification_note TEXT NOT NULL DEFAULT '',
      reset_token_hash TEXT,
      reset_expires_at TEXT,
      last_login_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_partner_acc_email ON partner_accounts(email, status);

    CREATE TABLE IF NOT EXISTS partner_sessions (
      id TEXT PRIMARY KEY,
      partner_account_id TEXT NOT NULL,
      csrf_token TEXT NOT NULL,
      ip_address TEXT NOT NULL DEFAULT '',
      user_agent TEXT NOT NULL DEFAULT '',
      expires_at TEXT NOT NULL,
      revoked_at TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (partner_account_id) REFERENCES partner_accounts(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_partner_sess_acc ON partner_sessions(partner_account_id, expires_at);

    CREATE TABLE IF NOT EXISTS lkl_comments (
      id TEXT PRIMARY KEY,
      lkl_id TEXT NOT NULL,
      section_key TEXT NOT NULL DEFAULT 'umum',
      author_user_id TEXT NOT NULL,
      author_name TEXT NOT NULL,
      author_role TEXT NOT NULL,
      comment TEXT NOT NULL,
      is_resolved INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_lkl_comments ON lkl_comments(lkl_id, created_at);

    CREATE TABLE IF NOT EXISTS lkl_revisions (
      id TEXT PRIMARY KEY,
      lkl_id TEXT NOT NULL,
      version_number INTEGER NOT NULL,
      snapshot_json TEXT NOT NULL,
      change_note TEXT NOT NULL DEFAULT '',
      actor_user_id TEXT NOT NULL,
      actor_name TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_lkl_revisions ON lkl_revisions(lkl_id, version_number);

    CREATE TABLE IF NOT EXISTS proposal_change_requests (
      id TEXT PRIMARY KEY,
      proposal_id TEXT NOT NULL,
      request_type TEXT NOT NULL DEFAULT 'jadwal_dan_anggaran',
      requested_event_date TEXT,
      requested_location TEXT,
      requested_budget_notes TEXT NOT NULL DEFAULT '',
      reason TEXT NOT NULL,
      supporting_file_id TEXT,
      status TEXT NOT NULL DEFAULT 'menunggu',
      requester_user_id TEXT NOT NULL,
      requester_name TEXT NOT NULL,
      decided_by TEXT,
      decision_note TEXT,
      decided_at TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_prop_chg_req ON proposal_change_requests(proposal_id, status);
  `);

  addColumnIfMissing('partner_proposals', 'partner_account_id', 'TEXT');
  addColumnIfMissing('partner_proposals', 'milestones_json', "TEXT NOT NULL DEFAULT '[]'");
  addColumnIfMissing('partner_proposals', 'meeting_notes_json', "TEXT NOT NULL DEFAULT '[]'");
  addColumnIfMissing('partner_proposals', 'evaluation_summary', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing('partner_proposals', 'mou_file_id', 'TEXT');
  addColumnIfMissing('partner_proposals', 'expiry_alert_sent_at', 'TEXT');

  addColumnIfMissing('lkl_reports', 'approval_stage', "TEXT NOT NULL DEFAULT 'pengajuan'");
  addColumnIfMissing('lkl_reports', 'korwil_reviewed_by', 'TEXT');
  addColumnIfMissing('lkl_reports', 'korwil_reviewed_at', 'TEXT');
  addColumnIfMissing('lkl_reports', 'sekretariat_reviewed_by', 'TEXT');
  addColumnIfMissing('lkl_reports', 'sekretariat_reviewed_at', 'TEXT');
  addColumnIfMissing('lkl_reports', 'finalized_by', 'TEXT');
  addColumnIfMissing('lkl_reports', 'finalized_at', 'TEXT');
  addColumnIfMissing('lkl_reports', 'archived_at', 'TEXT');
  addColumnIfMissing('lkl_reports', 'archived_by', 'TEXT');
  addColumnIfMissing('lkl_reports', 'completeness_checklist_json', "TEXT NOT NULL DEFAULT '{}'");
  addColumnIfMissing('lkl_reports', 'impact_summary', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing('lkl_reports', 'partner_org', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing('lkl_reports', 'achievement_indicators', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing('lkl_reports', 'submission_deadline', 'TEXT');
  addColumnIfMissing('lkl_reports', 'updated_at', 'TEXT');

  addColumnIfMissing('proposals', 'rab_summary', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing('proposals', 'funding_source', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing('proposals', 'success_indicators', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing('proposals', 'partner_org', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing('proposals', 'risk_mitigation', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing('proposals', 'realization_summary', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing('proposals', 'realization_budget_planned', 'INTEGER NOT NULL DEFAULT 0');
  addColumnIfMissing('proposals', 'realization_budget_actual', 'INTEGER NOT NULL DEFAULT 0');
  addColumnIfMissing('proposals', 'realization_proof_file_id', 'TEXT');
  addColumnIfMissing('proposals', 'realization_outcomes', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing('proposals', 'realization_submitted_at', 'TEXT');
  addColumnIfMissing('proposals', 'archived_at', 'TEXT');

  addColumnIfMissing('flagship_programs', 'progress_percent', 'INTEGER NOT NULL DEFAULT 0');
  addColumnIfMissing('flagship_programs', 'realization_notes', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing('flagship_programs', 'evaluation_report', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing('flagship_programs', 'evidence_file_ids_json', "TEXT NOT NULL DEFAULT '[]'");
  addColumnIfMissing('flagship_programs', 'budget_amount', 'INTEGER NOT NULL DEFAULT 0');
  addColumnIfMissing('flagship_programs', 'resource_needs', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing('flagship_programs', 'risk_notes', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing('flagship_programs', 'partner_org', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing('flagship_programs', 'province_code', 'TEXT');

  addColumnIfMissing('correspondence', 'template_code', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing('correspondence', 'body_html', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing('correspondence', 'verification_id', 'TEXT');
  addColumnIfMissing('correspondence', 'official_doc_id', 'TEXT');
  addColumnIfMissing('correspondence', 'archived_at', 'TEXT');
  addColumnIfMissing('correspondence', 'archived_by', 'TEXT');

  addColumnIfMissing('official_documents', 'stamp_mode', "TEXT NOT NULL DEFAULT 'qr_and_tte'");

  addColumnIfMissing('notification_preferences', 'quiet_hours_enabled', 'INTEGER NOT NULL DEFAULT 0');
  addColumnIfMissing('notification_preferences', 'quiet_start_wib', "TEXT NOT NULL DEFAULT '22:00'");
  addColumnIfMissing('notification_preferences', 'quiet_end_wib', "TEXT NOT NULL DEFAULT '06:00'");
  addColumnIfMissing('notification_preferences', 'digest_mode', "TEXT NOT NULL DEFAULT 'instant'");
  addColumnIfMissing('notification_preferences', 'last_digest_sent_at', 'TEXT');

  // Seed kategori berita & artikel terpisah
  const seedCatStmt = db.prepare(
    `INSERT OR IGNORE INTO editorial_categories (id, content_type, name, slug, description, image_url, status, sort_order, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, '', 'aktif', ?, ?, ?)`
  );
  const beritaCats: Array<[string, string, string, string]> = [
    ['cat-b-kegiatan-nas', 'Kegiatan Nasional', 'kegiatan-nasional', 'Liputan faktual agenda tingkat nasional DPBI.'],
    ['cat-b-kegiatan-wil', 'Kegiatan Wilayah', 'kegiatan-wilayah', 'Pelaporan kegiatan pelajar dan Koordinator di 38 provinsi.'],
    ['cat-b-pendidikan', 'Pendidikan', 'pendidikan', 'Berita kegiatan pendidikan dan literasi pelajar.'],
    ['cat-b-budaya', 'Budaya', 'budaya', 'Peliputan pelestarian budaya dan bahasa daerah.'],
    ['cat-b-organisasi', 'Organisasi', 'organisasi', 'Perkembangan kelembagaan, rapat koordinasi, dan pelantikan.'],
    ['cat-b-kemitraan', 'Kemitraan', 'kemitraan', 'Penandatanganan kerja sama sekolah, pemerintah, dan mitra.'],
    ['cat-b-prestasi', 'Prestasi', 'prestasi', 'Pencapaian resmi Duta dan wilayah berprestasi.'],
    ['cat-b-pengumuman', 'Pengumuman', 'pengumuman', 'Siaran berita informatif untuk publik.'],
    ['cat-b-program', 'Program', 'program', 'Peluncuran dan capaian program unggulan DPBI.'],
  ];
  beritaCats.forEach(([cid, name, slug, desc], idx) => {
    seedCatStmt.run(cid, 'berita', name, slug, desc, (idx + 1) * 10, migNow, migNow);
  });

  const artikelCats: Array<[string, string, string, string]> = [
    ['cat-a-pendidikan', 'Pendidikan', 'pendidikan', 'Artikel analitis dan edukatif seputar dunia pendidikan.'],
    ['cat-a-kebudayaan', 'Kebudayaan', 'kebudayaan', 'Esai mendalam pelestarian tradisi dan budaya Nusantara.'],
    ['cat-a-kepemimpinan', 'Kepemimpinan', 'kepemimpinan', 'Gagasan dan panduan kepemimpinan pelajar berintegritas.'],
    ['cat-a-literasi', 'Literasi', 'literasi', 'Penguatan budaya baca, tulis, dan literasi digital.'],
    ['cat-a-pengembangan', 'Pengembangan Diri', 'pengembangan-diri', 'Panduan keterampilan karakter dan kapasitas pelajar.'],
    ['cat-a-opini', 'Opini', 'opini', 'Opini dan sudut pandang penulis berlabel editorial jelas.'],
    ['cat-a-nusantara', 'Wawasan Nusantara', 'wawasan-nusantara', 'Kebinekaan, persatuan, dan sejarah daerah Indonesia.'],
    ['cat-a-lingkungan', 'Lingkungan', 'lingkungan', 'Kajian ekologi, kearifan lokal alam, dan keberlanjutan.'],
    ['cat-a-sosial', 'Sosial', 'sosial', 'Analisis isu sosial kepemudaan dan komunitas pelajar.'],
    ['cat-a-teknologi', 'Teknologi', 'teknologi', 'Teknologi pendidikan, tata kelola digital, dan keamanan siber.'],
    ['cat-a-edukasi-tata', 'Edukasi & Tata Kelola', 'edukasi-tata-kelola', 'Panduan administrasi, integritas dokumen, dan tata kelola organisasi.'],
  ];
  artikelCats.forEach(([cid, name, slug, desc], idx) => {
    seedCatStmt.run(cid, 'artikel', name, slug, desc, (idx + 1) * 10, migNow, migNow);
  });

  const seedTagStmt = db.prepare(
    `INSERT OR IGNORE INTO editorial_tags (id, content_type, name, slug, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'aktif', ?, ?)`
  );
  [
    ['tag-b-rakornas', 'berita', 'Rakornas', 'rakornas'],
    ['tag-b-38prov', 'berita', '38 Provinsi', '38-provinsi'],
    ['tag-b-lkl', 'berita', 'Pelaporan LKL', 'pelaporan-lkl'],
    ['tag-a-verifikasi', 'artikel', 'Verifikasi QR', 'verifikasi-qr'],
    ['tag-a-literasi', 'artikel', 'Literasi Budaya', 'literasi-budaya'],
    ['tag-a-tata-kelola', 'artikel', 'Tata Kelola', 'tata-kelola'],
  ].forEach(([tid, ctype, name, slug]) => seedTagStmt.run(tid, ctype, name, slug, migNow, migNow));

  db.prepare(
    `INSERT INTO system_settings (key, value, updated_at) VALUES ('app_version', '4.9.0', ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
  ).run(migNow);

  migStmt.run(30, 'v49_final_complete_workflows_editorial_partner_doc_email', migNow);

  // Migration 31: Penyempurnaan Menyeluruh v4.10.0 — Portal Mitra 4-Langkah & Portofolio Publik,
  // Opini + Riwayat Komentar Editorial, Email Promosi Publikasi & Unsubscribe Terpisah,
  // Revisi & Draf Formulir Digital, Watermark Logo Monokrom DPBI, Tugas 8-Tahap,
  // Panduan Berversi, Kalender Publik/Internal, dan Konsolidasi Korwil
  db.exec(`
    CREATE TABLE IF NOT EXISTS partner_documents (
      id TEXT PRIMARY KEY,
      partner_account_id TEXT NOT NULL,
      doc_type TEXT NOT NULL,
      title TEXT NOT NULL DEFAULT '',
      file_id TEXT NOT NULL,
      file_name TEXT NOT NULL,
      mime_type TEXT NOT NULL DEFAULT '',
      expires_at TEXT,
      review_status TEXT NOT NULL DEFAULT 'menunggu',
      review_note TEXT NOT NULL DEFAULT '',
      version_number INTEGER NOT NULL DEFAULT 1,
      uploaded_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (partner_account_id) REFERENCES partner_accounts(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_partner_docs_acc ON partner_documents(partner_account_id, doc_type);

    CREATE TABLE IF NOT EXISTS partner_verification_history (
      id TEXT PRIMARY KEY,
      partner_account_id TEXT NOT NULL,
      from_status TEXT,
      to_status TEXT NOT NULL,
      action TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      actor_user_id TEXT,
      actor_name TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (partner_account_id) REFERENCES partner_accounts(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_partner_ver_hist ON partner_verification_history(partner_account_id, created_at);

    CREATE TABLE IF NOT EXISTS partner_registration_drafts (
      id TEXT PRIMARY KEY,
      draft_token TEXT NOT NULL UNIQUE,
      email TEXT NOT NULL DEFAULT '',
      step INTEGER NOT NULL DEFAULT 1,
      payload_json TEXT NOT NULL DEFAULT '{}',
      updated_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_partner_reg_draft_email ON partner_registration_drafts(email);

    CREATE TABLE IF NOT EXISTS editorial_comment_history (
      id TEXT PRIMARY KEY,
      comment_id TEXT NOT NULL,
      post_id TEXT NOT NULL,
      action TEXT NOT NULL,
      before_body TEXT,
      after_body TEXT,
      before_status TEXT,
      after_status TEXT,
      actor_user_id TEXT,
      actor_name TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_ed_cmt_hist ON editorial_comment_history(comment_id, created_at);

    CREATE TABLE IF NOT EXISTS promotional_email_preferences (
      email TEXT PRIMARY KEY,
      user_id TEXT,
      partner_id TEXT,
      opt_in_promo INTEGER NOT NULL DEFAULT 1,
      unsubscribe_token TEXT NOT NULL UNIQUE,
      unsubscribed_at TEXT,
      unsubscribe_reason TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_promo_pref_token ON promotional_email_preferences(unsubscribe_token);

    CREATE TABLE IF NOT EXISTS email_promo_clicks (
      id TEXT PRIMARY KEY,
      campaign_id TEXT NOT NULL,
      email_log_id TEXT,
      target_url TEXT NOT NULL,
      clicked_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_promo_clicks_cmp ON email_promo_clicks(campaign_id, clicked_at);

    CREATE TABLE IF NOT EXISTS dynamic_form_revisions (
      id TEXT PRIMARY KEY,
      form_id TEXT NOT NULL,
      version_number INTEGER NOT NULL,
      title TEXT NOT NULL,
      fields_json TEXT NOT NULL,
      change_note TEXT NOT NULL DEFAULT '',
      actor_user_id TEXT,
      actor_name TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_dyn_form_rev ON dynamic_form_revisions(form_id, version_number);

    CREATE TABLE IF NOT EXISTS dynamic_form_drafts (
      id TEXT PRIMARY KEY,
      form_id TEXT NOT NULL,
      draft_key TEXT NOT NULL,
      applicant_name TEXT NOT NULL DEFAULT '',
      applicant_email TEXT NOT NULL DEFAULT '',
      answers_json TEXT NOT NULL DEFAULT '{}',
      updated_at TEXT NOT NULL,
      UNIQUE(form_id, draft_key)
    );

    CREATE TABLE IF NOT EXISTS task_status_history (
      id TEXT PRIMARY KEY,
      task_id TEXT NOT NULL,
      from_status TEXT,
      to_status TEXT NOT NULL,
      actor_user_id TEXT,
      actor_name TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      evidence_file_id TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_task_stat_hist ON task_status_history(task_id, created_at);
  `);

  addColumnIfMissing('partner_accounts', 'registration_code', 'TEXT');
  addColumnIfMissing('partner_accounts', 'short_name', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing('partner_accounts', 'sector', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing('partner_accounts', 'province_code', 'TEXT');
  addColumnIfMissing('partner_accounts', 'regency', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing('partner_accounts', 'institution_phone', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing('partner_accounts', 'pic_id_file_id', 'TEXT');
  addColumnIfMissing('partner_accounts', 'pic_relationship', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing('partner_accounts', 'consents_json', "TEXT NOT NULL DEFAULT '{}'");
  addColumnIfMissing('partner_accounts', 'consent_public_portfolio', 'INTEGER NOT NULL DEFAULT 0');
  addColumnIfMissing('partner_accounts', 'portfolio_visible', 'INTEGER NOT NULL DEFAULT 1');
  addColumnIfMissing('partner_accounts', 'portfolio_sort_order', 'INTEGER NOT NULL DEFAULT 100');
  addColumnIfMissing('partner_accounts', 'portfolio_category', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing('partner_accounts', 'submitted_at', 'TEXT');
  addColumnIfMissing('partner_accounts', 'verified_by', 'TEXT');
  addColumnIfMissing('partner_accounts', 'verified_at', 'TEXT');
  addColumnIfMissing('partner_accounts', 'suspended_reason', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing('partner_accounts', 'revoked_reason', "TEXT NOT NULL DEFAULT ''");

  addColumnIfMissing('editorial_comments', 'edited_at', 'TEXT');
  addColumnIfMissing('editorial_comments', 'deleted_by', 'TEXT');
  addColumnIfMissing('editorial_comments', 'deleted_reason', "TEXT NOT NULL DEFAULT ''");

  addColumnIfMissing('email_campaigns', 'campaign_type', "TEXT NOT NULL DEFAULT 'operasional'");
  addColumnIfMissing('email_campaigns', 'source_content_type', 'TEXT');
  addColumnIfMissing('email_campaigns', 'source_content_id', 'TEXT');
  addColumnIfMissing('email_campaigns', 'click_count', 'INTEGER NOT NULL DEFAULT 0');

  addColumnIfMissing('dynamic_forms', 'allow_edit_response', 'INTEGER NOT NULL DEFAULT 0');
  addColumnIfMissing('dynamic_forms', 'allow_draft', 'INTEGER NOT NULL DEFAULT 1');
  addColumnIfMissing('dynamic_forms', 'version', 'INTEGER NOT NULL DEFAULT 1');

  addColumnIfMissing('tasks', 'instructions', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing('tasks', 'completion_indicator', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing('tasks', 'evidence_file_id', 'TEXT');
  addColumnIfMissing('tasks', 'evidence_note', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing('tasks', 'accepted_at', 'TEXT');
  addColumnIfMissing('tasks', 'submitted_review_at', 'TEXT');
  addColumnIfMissing('tasks', 'archived_at', 'TEXT');
  addColumnIfMissing('tasks', 'last_reminded_at', 'TEXT');

  addColumnIfMissing('help_articles', 'version', 'INTEGER NOT NULL DEFAULT 1');
  addColumnIfMissing('help_articles', 'status', "TEXT NOT NULL DEFAULT 'aktif'");
  addColumnIfMissing('help_articles', 'is_outdated', 'INTEGER NOT NULL DEFAULT 0');
  addColumnIfMissing('help_articles', 'updated_by_name', "TEXT NOT NULL DEFAULT 'Sekretariat Nasional DPBI'");

  addColumnIfMissing('calendar_events', 'visibility', "TEXT NOT NULL DEFAULT 'internal'");
  addColumnIfMissing('calendar_events', 'status', "TEXT NOT NULL DEFAULT 'terjadwal'");

  // Seed Opini categories/tags alongside Artikel & Berita
  seedCatStmt.run('cat-o-opini-pelajar', 'opini', 'Opini Pelajar', 'opini-pelajar', 'Sudut pandang dan gagasan resmi pelajar berbudaya.', 10, migNow, migNow);
  seedCatStmt.run('cat-o-refleksi', 'opini', 'Refleksi Kebudayaan', 'refleksi-kebudayaan', 'Tulisan argumentatif dan refleksi kebudayaan Nusantara.', 20, migNow, migNow);

  // Enforce v4.10.0 monochrome DPBI-logo-only watermark default when upgrading from old v4.9 text defaults
  const prevWmText = db.prepare("SELECT value FROM system_settings WHERE key = 'watermark_text'").get() as { value?: string } | undefined;
  if (!prevWmText || prevWmText.value === 'Foto ini milik Duta Pelajar Berbudaya Indonesia') {
    db.prepare(
      "INSERT INTO system_settings (key, value, updated_at) VALUES ('watermark_text', '', ?) ON CONFLICT(key) DO UPDATE SET value = '', updated_at = excluded.updated_at"
    ).run(migNow);
    db.prepare(
      "INSERT INTO system_settings (key, value, updated_at) VALUES ('watermark_opacity', '0.35', ?) ON CONFLICT(key) DO UPDATE SET value = '0.35', updated_at = excluded.updated_at"
    ).run(migNow);
    db.prepare(
      "INSERT INTO system_settings (key, value, updated_at) VALUES ('watermark_logo_scale', '0.09', ?) ON CONFLICT(key) DO UPDATE SET value = '0.09', updated_at = excluded.updated_at"
    ).run(migNow);
    db.prepare(
      "INSERT INTO system_settings (key, value, updated_at) VALUES ('watermark_position', 'bottom-right', ?) ON CONFLICT(key) DO UPDATE SET value = 'bottom-right', updated_at = excluded.updated_at"
    ).run(migNow);
  }

  db.prepare(
    `INSERT INTO system_settings (key, value, updated_at) VALUES ('app_version', '4.10.0', ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
  ).run(migNow);

  migStmt.run(31, 'v410_comprehensive_refinement_partner_editorial_promo_watermark_korwil', migNow);

  // ==================== MIGRATION 32: v4.10.0 MASTER REFINEMENT ====================
  db.exec(`
    CREATE TABLE IF NOT EXISTS scheduled_jobs (
      id TEXT PRIMARY KEY,
      job_key TEXT NOT NULL,
      job_type TEXT NOT NULL,
      domain TEXT NOT NULL,
      title TEXT NOT NULL,
      payload_json TEXT NOT NULL DEFAULT '{}',
      status TEXT NOT NULL DEFAULT 'pending',
      scheduled_for TEXT NOT NULL,
      next_run_at TEXT,
      attempts INTEGER NOT NULL DEFAULT 0,
      max_attempts INTEGER NOT NULL DEFAULT 3,
      lock_owner TEXT,
      locked_at TEXT,
      started_at TEXT,
      finished_at TEXT,
      last_error TEXT,
      idempotency_key TEXT UNIQUE,
      created_by TEXT NOT NULL DEFAULT 'system',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_sched_jobs_status_due ON scheduled_jobs(status, scheduled_for);
    CREATE INDEX IF NOT EXISTS idx_sched_jobs_domain ON scheduled_jobs(domain, status);

    CREATE TABLE IF NOT EXISTS scheduler_runs (
      id TEXT PRIMARY KEY,
      trigger_source TEXT NOT NULL,
      started_at TEXT NOT NULL,
      finished_at TEXT,
      checked_count INTEGER NOT NULL DEFAULT 0,
      executed_count INTEGER NOT NULL DEFAULT 0,
      failed_count INTEGER NOT NULL DEFAULT 0,
      summary_json TEXT NOT NULL DEFAULT '{}'
    );
    CREATE INDEX IF NOT EXISTS idx_sched_runs_started ON scheduler_runs(started_at DESC);

    CREATE TABLE IF NOT EXISTS email_digest_queue (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      recipient_email TEXT NOT NULL,
      recipient_name TEXT NOT NULL,
      digest_mode TEXT NOT NULL,
      template_code TEXT NOT NULL,
      subject TEXT NOT NULL,
      body_text TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'sistem',
      reference_code TEXT NOT NULL DEFAULT '',
      target_url TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'pending',
      scheduled_for TEXT NOT NULL,
      sent_at TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_digest_queue_due ON email_digest_queue(status, digest_mode, scheduled_for);
    CREATE INDEX IF NOT EXISTS idx_digest_queue_user ON email_digest_queue(user_id, status);

    CREATE TABLE IF NOT EXISTS chat_rooms (
      id TEXT PRIMARY KEY,
      slug TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      room_type TEXT NOT NULL DEFAULT 'organisasi',
      scope_province_code TEXT,
      scope_bidang TEXT,
      program_slug TEXT,
      is_read_only_for_members INTEGER NOT NULL DEFAULT 0,
      created_by_id TEXT NOT NULL,
      created_by_name TEXT NOT NULL DEFAULT 'Sistem SATU DPBI',
      archived_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_chat_rooms_type ON chat_rooms(room_type, archived_at);

    CREATE TABLE IF NOT EXISTS chat_room_members (
      id TEXT PRIMARY KEY,
      room_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      member_role TEXT NOT NULL DEFAULT 'anggota',
      is_muted INTEGER NOT NULL DEFAULT 0,
      last_read_message_id TEXT,
      last_read_at TEXT,
      joined_at TEXT NOT NULL,
      UNIQUE(room_id, user_id)
    );
    CREATE INDEX IF NOT EXISTS idx_chat_members_user ON chat_room_members(user_id, room_id);

    CREATE TABLE IF NOT EXISTS chat_messages (
      id TEXT PRIMARY KEY,
      room_id TEXT NOT NULL,
      sender_user_id TEXT NOT NULL,
      sender_name TEXT NOT NULL,
      sender_role TEXT NOT NULL,
      reply_to_message_id TEXT,
      message_type TEXT NOT NULL DEFAULT 'text',
      body TEXT NOT NULL,
      attachment_file_id TEXT,
      attachment_name TEXT,
      attachment_mime TEXT,
      is_pinned INTEGER NOT NULL DEFAULT 0,
      pinned_by TEXT,
      pinned_at TEXT,
      edited_at TEXT,
      deleted_at TEXT,
      deleted_by TEXT,
      deleted_reason TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_chat_messages_room_time ON chat_messages(room_id, created_at);

    CREATE TABLE IF NOT EXISTS chat_message_reactions (
      id TEXT PRIMARY KEY,
      message_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      emoji TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE(message_id, user_id, emoji)
    );
    CREATE INDEX IF NOT EXISTS idx_chat_reactions_msg ON chat_message_reactions(message_id);

    CREATE TABLE IF NOT EXISTS chat_reports (
      id TEXT PRIMARY KEY,
      message_id TEXT NOT NULL,
      room_id TEXT NOT NULL,
      reporter_user_id TEXT NOT NULL,
      reporter_name TEXT NOT NULL,
      reason TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'menunggu',
      reviewed_by TEXT,
      reviewed_at TEXT,
      resolution_note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_chat_reports_status ON chat_reports(status, created_at);

    CREATE TABLE IF NOT EXISTS pdf_watermarked_files (
      id TEXT PRIMARY KEY,
      source_file_id TEXT NOT NULL,
      output_file_id TEXT NOT NULL,
      source_name TEXT NOT NULL,
      output_name TEXT NOT NULL,
      config_json TEXT NOT NULL DEFAULT '{}',
      page_selection TEXT NOT NULL DEFAULT 'all',
      created_by TEXT NOT NULL,
      created_by_name TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_pdf_wm_source ON pdf_watermarked_files(source_file_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS work_drafts (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL DEFAULT 'new',
      payload_json TEXT NOT NULL DEFAULT '{}',
      version INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL,
      UNIQUE(user_id, entity_type, entity_id)
    );
    CREATE INDEX IF NOT EXISTS idx_work_drafts_lookup ON work_drafts(user_id, entity_type, entity_id);
  `);

  // Extended calendar metadata columns
  addColumnIfMissing('calendar_events', 'source_type', 'TEXT');
  addColumnIfMissing('calendar_events', 'source_id', 'TEXT');
  addColumnIfMissing('calendar_events', 'pic_user_id', 'TEXT');
  addColumnIfMissing('calendar_events', 'pic_name', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing('calendar_events', 'organizer', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing('calendar_events', 'target_participants', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing('calendar_events', 'attachment_file_id', 'TEXT');
  addColumnIfMissing('calendar_events', 'reminder_minutes', 'INTEGER NOT NULL DEFAULT 60');
  addColumnIfMissing('calendar_events', 'cancelled_reason', 'TEXT');
  addColumnIfMissing('calendar_events', 'cancelled_at', 'TEXT');
  addColumnIfMissing('calendar_events', 'updated_at', 'TEXT');

  // Ensure soft-delete audit metadata across Trash-capable modules
  for (const tbl of ['proposals', 'lkl_reports', 'tasks', 'documents', 'announcements', 'blog_posts', 'dynamic_forms', 'correspondence', 'personnel']) {
    addColumnIfMissing(tbl, 'soft_deleted_at', 'TEXT');
    addColumnIfMissing(tbl, 'soft_deleted_by', 'TEXT');
    addColumnIfMissing(tbl, 'soft_deleted_reason', 'TEXT');
  }

  // Enforce clean monochrome DPBI logo watermark defaults in default letterhead (no unrequested text stamp)
  db.prepare(
    `UPDATE letterhead_configs
     SET watermark_source = 'logo', watermark_text = ''
     WHERE id = 'kop-dpbi-resmi' AND (watermark_text = 'RESMI SATU DPBI' OR watermark_source = 'pattern')`
  ).run();

  // Seed core organizational chat rooms idempotently
  const seedChatRoom = db.prepare(
    `INSERT OR IGNORE INTO chat_rooms
     (id, slug, name, description, room_type, scope_province_code, scope_bidang, is_read_only_for_members, created_by_id, created_by_name, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'system', 'Sistem SATU DPBI', ?, ?)`
  );
  seedChatRoom.run(
    'room-nasional',
    'ruang-nasional-dpbi',
    'Ruang Koordinasi Nasional DPBI',
    'Kanal diskusi resmi lintas pengurus nasional, koordinator wilayah, dan duta aktif SATU DPBI.',
    'organisasi',
    null,
    null,
    0,
    migNow,
    migNow
  );
  seedChatRoom.run(
    'room-pengumuman-resmi',
    'kanal-pengumuman-resmi',
    'Kanal Pengumuman & Instruksi Resmi',
    'Pengumuman satu arah dari Admin/Sekretariat Nasional untuk seluruh anggota terdaftar.',
    'pengumuman_resmi',
    null,
    null,
    1,
    migNow,
    migNow
  );
  seedChatRoom.run(
    'room-korwil',
    'ruang-koordinator-wilayah',
    'Forum Koordinator Wilayah 38 Provinsi',
    'Ruang koordinasi operasional antar Koordinator Wilayah, Pengurus Nasional, dan Sekretariat.',
    'wilayah',
    null,
    null,
    0,
    migNow,
    migNow
  );

  // Seed missing automation job definitions in automation_jobs so Pusat Otomatisasi covers all 14 domains
  const seedAutoJob = db.prepare(
    `INSERT OR IGNORE INTO automation_jobs
     (id, job_key, name, schedule_label, enabled, last_run_at, last_status, last_message)
     VALUES (?, ?, ?, ?, 1, NULL, 'siap', 'Menunggu jadwal eksekusi berikutnya (WIB).')`
  );
  const autoJobsCatalog: Array<[string, string, string, string]> = [
    ['auto-email-campaigns', 'email_campaigns_queue', 'Antrean Email Massal & Retry Gagal', 'Setiap 1 menit (WIB)'],
    ['auto-email-digest', 'email_digest_wib', 'Ringkasan Email Harian & Mingguan (Digest WIB)', 'Setiap hari 07:00 WIB / Senin 07:00 WIB'],
    ['auto-announcements', 'scheduled_announcements', 'Publikasi Pengumuman Terjadwal', 'Setiap 1 menit (WIB)'],
    ['auto-editorial', 'scheduled_editorial', 'Publikasi Berita, Artikel & Opini Terjadwal', 'Setiap 1 menit (WIB)'],
    ['auto-forms', 'scheduled_forms_window', 'Buka/Tutup Jadwal Formulir Otomatis', 'Setiap 5 menit (WIB)'],
    ['auto-calendar-reminders', 'calendar_upcoming_reminders', 'Pengingat Agenda Kegiatan & Rapat Mendatang', 'Setiap 15 menit (WIB)'],
    ['auto-task-overdue', 'task_overdue_reminders', 'Pengingat Tugas Mendekati & Melewati Tenggat', 'Setiap 1 jam (WIB)'],
    ['auto-lkl-h7', 'proposal_lkl_h7_reminders', 'Pengingat Wajib Unggah LKL (H+1 s.d. H+7)', 'Setiap hari 08:00 WIB'],
    ['auto-approval-sla', 'approval_sla_escalation', 'Eskalasi Antrean Persetujuan Melewati SLA', 'Setiap 1 jam (WIB)'],
    ['auto-expiry-alerts', 'document_partner_expiry_alerts', 'Peringatan Masa Berlaku Sertifikat, Dokumen & Legalitas Mitra', 'Setiap hari 07:30 WIB'],
    ['auto-invite-cleanup', 'expired_invitations_cleanup', 'Penandaan Kedaluwarsa Tautan Undangan Aktivasi', 'Setiap 1 jam (WIB)'],
    ['auto-alumni-window', 'alumni_retention_window', 'Evaluasi Jendela Akses Alumni 30 Hari', 'Setiap hari 01:00 WIB'],
    ['auto-auto-archive', 'expired_content_auto_archive', 'Pengarsipan Otomatis Agenda & Dokumen Kedaluwarsa', 'Setiap hari 02:00 WIB'],
    ['auto-db-maintenance', 'wal_backup_housekeeping', 'Pemeliharaan & Checksum Cadangan Berkala', 'Setiap hari 03:00 WIB'],
  ];
  for (const [jid, jkey, jname, jsched] of autoJobsCatalog) {
    seedAutoJob.run(jid, jkey, jname, jsched);
  }

  migStmt.run(32, 'v410_scheduler_digest_chat_watermark_pdf_trash_workdrafts', migNow);

  // ==================== MIGRATION 33: v4.10.0 PARIPURNA COMMS HUB + PARTNER TASKS/EVALUATIONS ====================
  db.exec(`
    CREATE TABLE IF NOT EXISTS chat_communities (
      id TEXT PRIMARY KEY,
      slug TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      announcement_room_id TEXT,
      created_by_id TEXT NOT NULL,
      created_by_name TEXT NOT NULL DEFAULT 'Pengelola SATU DPBI',
      archived_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS chat_starred_messages (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      message_id TEXT NOT NULL,
      room_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE(user_id, message_id)
    );
    CREATE INDEX IF NOT EXISTS idx_chat_starred_user ON chat_starred_messages(user_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS chat_group_invites (
      id TEXT PRIMARY KEY,
      room_id TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      token_preview TEXT NOT NULL DEFAULT '',
      created_by TEXT NOT NULL,
      created_by_name TEXT NOT NULL DEFAULT '',
      expires_at TEXT,
      max_uses INTEGER,
      use_count INTEGER NOT NULL DEFAULT 0,
      require_approval INTEGER NOT NULL DEFAULT 0,
      revoked_at TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_chat_invites_room ON chat_group_invites(room_id, revoked_at);

    CREATE TABLE IF NOT EXISTS chat_join_requests (
      id TEXT PRIMARY KEY,
      room_id TEXT NOT NULL,
      invite_id TEXT,
      user_id TEXT NOT NULL,
      user_name TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'menunggu',
      reviewed_by TEXT,
      reviewed_at TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_chat_join_req_room ON chat_join_requests(room_id, status);

    CREATE TABLE IF NOT EXISTS chat_poll_votes (
      id TEXT PRIMARY KEY,
      message_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      option_idx INTEGER NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE(message_id, user_id)
    );
    CREATE INDEX IF NOT EXISTS idx_chat_poll_votes_msg ON chat_poll_votes(message_id);

    CREATE TABLE IF NOT EXISTS chat_room_audit_logs (
      id TEXT PRIMARY KEY,
      room_id TEXT NOT NULL,
      actor_id TEXT NOT NULL,
      actor_name TEXT NOT NULL,
      action TEXT NOT NULL,
      detail TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_chat_room_audit_room ON chat_room_audit_logs(room_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS chat_user_privacy (
      user_id TEXT PRIMARY KEY,
      allow_dm_from TEXT NOT NULL DEFAULT 'all',
      show_read_receipts INTEGER NOT NULL DEFAULT 1,
      blocked_user_ids_json TEXT NOT NULL DEFAULT '[]',
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS partner_tasks (
      id TEXT PRIMARY KEY,
      partner_account_id TEXT NOT NULL,
      proposal_id TEXT,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      due_date TEXT,
      priority TEXT NOT NULL DEFAULT 'sedang',
      status TEXT NOT NULL DEFAULT 'belum_dimulai',
      completion_note TEXT NOT NULL DEFAULT '',
      created_by_id TEXT NOT NULL,
      created_by_name TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_partner_tasks_acc ON partner_tasks(partner_account_id, status);

    CREATE TABLE IF NOT EXISTS partner_evaluations (
      id TEXT PRIMARY KEY,
      partner_account_id TEXT NOT NULL,
      proposal_id TEXT,
      period_label TEXT NOT NULL DEFAULT 'Semester Berjalan',
      score_coordination INTEGER NOT NULL DEFAULT 4,
      score_impact INTEGER NOT NULL DEFAULT 4,
      score_compliance INTEGER NOT NULL DEFAULT 4,
      summary TEXT NOT NULL DEFAULT '',
      recommendations TEXT NOT NULL DEFAULT '',
      evaluator_id TEXT NOT NULL,
      evaluator_name TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_partner_evals_acc ON partner_evaluations(partner_account_id, created_at DESC);
  `);

  addColumnIfMissing('chat_rooms', 'room_kind', "TEXT NOT NULL DEFAULT 'group'");
  addColumnIfMissing('chat_rooms', 'is_private', 'INTEGER NOT NULL DEFAULT 0');
  addColumnIfMissing('chat_rooms', 'is_verified', 'INTEGER NOT NULL DEFAULT 0');
  addColumnIfMissing('chat_rooms', 'verified_by', 'TEXT');
  addColumnIfMissing('chat_rooms', 'verified_at', 'TEXT');
  addColumnIfMissing('chat_rooms', 'verification_note', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing('chat_rooms', 'dm_pair_key', 'TEXT');
  addColumnIfMissing('chat_rooms', 'community_id', 'TEXT');
  addColumnIfMissing('chat_rooms', 'avatar_url', 'TEXT');
  addColumnIfMissing('chat_rooms', 'rules_text', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing('chat_rooms', 'who_can_post', "TEXT NOT NULL DEFAULT 'all'");
  addColumnIfMissing('chat_rooms', 'who_can_edit_info', "TEXT NOT NULL DEFAULT 'admins'");
  addColumnIfMissing('chat_rooms', 'who_can_invite', "TEXT NOT NULL DEFAULT 'admins'");
  addColumnIfMissing('chat_rooms', 'join_approval_required', 'INTEGER NOT NULL DEFAULT 0');
  addColumnIfMissing('chat_rooms', 'follower_count', 'INTEGER NOT NULL DEFAULT 0');
  addColumnIfMissing('chat_rooms', 'suspended_at', 'TEXT');
  addColumnIfMissing('chat_rooms', 'suspended_reason', "TEXT NOT NULL DEFAULT ''");

  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_chat_rooms_dm_pair ON chat_rooms(dm_pair_key) WHERE dm_pair_key IS NOT NULL;');
  db.exec('CREATE INDEX IF NOT EXISTS idx_chat_rooms_kind ON chat_rooms(room_kind, is_private, archived_at);');

  addColumnIfMissing('chat_room_members', 'is_pinned_by_user', 'INTEGER NOT NULL DEFAULT 0');
  addColumnIfMissing('chat_room_members', 'is_archived_by_user', 'INTEGER NOT NULL DEFAULT 0');
  addColumnIfMissing('chat_room_members', 'marked_unread', 'INTEGER NOT NULL DEFAULT 0');
  addColumnIfMissing('chat_room_members', 'is_blocked', 'INTEGER NOT NULL DEFAULT 0');
  addColumnIfMissing('chat_room_members', 'blocked_by', 'TEXT');
  addColumnIfMissing('chat_room_members', 'status', "TEXT NOT NULL DEFAULT 'active'");
  addColumnIfMissing('chat_room_members', 'last_delivered_message_id', 'TEXT');
  addColumnIfMissing('chat_room_members', 'last_delivered_at', 'TEXT');

  addColumnIfMissing('chat_messages', 'is_edited', 'INTEGER NOT NULL DEFAULT 0');
  addColumnIfMissing('chat_messages', 'forwarded_from_id', 'TEXT');
  addColumnIfMissing('chat_messages', 'forwarded_from_name', 'TEXT');
  addColumnIfMissing('chat_messages', 'forwarded_from_type', 'TEXT');
  addColumnIfMissing('chat_messages', 'shared_entity_type', 'TEXT');
  addColumnIfMissing('chat_messages', 'shared_entity_id', 'TEXT');
  addColumnIfMissing('chat_messages', 'scheduled_for', 'TEXT');
  addColumnIfMissing('chat_messages', 'publish_status', "TEXT NOT NULL DEFAULT 'published'");
  addColumnIfMissing('chat_messages', 'poll_json', 'TEXT');
  addColumnIfMissing('chat_messages', 'mentions_json', 'TEXT');
  addColumnIfMissing('chat_messages', 'media_duration_sec', 'INTEGER');
  addColumnIfMissing('chat_messages', 'updated_at', 'TEXT');

  db.exec('CREATE INDEX IF NOT EXISTS idx_chat_messages_pub ON chat_messages(publish_status, scheduled_for);');

  // Backfill legacy channel room kind cleanly
  db.prepare(
    `UPDATE chat_rooms
     SET room_kind = 'channel', who_can_post = 'admins'
     WHERE id = 'room-pengumuman-resmi' AND room_kind = 'group'`
  ).run();

  // Seed default public DPBI community + scheduled channel updates job idempotently
  db.prepare(
    `INSERT OR IGNORE INTO chat_communities
     (id, slug, name, description, announcement_room_id, created_by_id, created_by_name, created_at, updated_at)
     VALUES ('comm-dpbi-nasional', 'komunitas-dpbi-nasional', 'Komunitas Nasional SATU DPBI', 'Payung komunitas terpadu untuk ruang koordinasi nasional, koordinator wilayah, dan kanal pengumuman resmi.', 'room-pengumuman-resmi', 'system', 'Sistem SATU DPBI', ?, ?)`
  ).run(migNow, migNow);
  db.prepare(
    `UPDATE chat_rooms SET community_id = 'comm-dpbi-nasional' WHERE id IN ('room-nasional', 'room-pengumuman-resmi', 'room-korwil') AND community_id IS NULL`
  ).run();

  seedAutoJob.run(
    'auto-channel-updates',
    'scheduled_channel_updates',
    'Publikasi Pembaruan Channel Terjadwal',
    'Setiap 1 menit (WIB)'
  );

  migStmt.run(33, 'v410_paripurna_comms_hub_dm_groups_channels_partner_tasks', migNow);

  // Migration 34: v4.11.0 Comprehensive Master Improvements (Batch History, Document Versioning & Bulk Docs, Chat Edits & Locations, Soft Deletes, Publication Distributions, Event Automation Rules)
  db.exec(`
    CREATE TABLE IF NOT EXISTS personnel_batch_history (
      id TEXT PRIMARY KEY,
      personnel_id TEXT NOT NULL,
      from_batch_id TEXT,
      to_batch_id TEXT NOT NULL,
      role_in_batch TEXT NOT NULL DEFAULT 'duta',
      action TEXT NOT NULL DEFAULT 'DITEMPATKAN',
      reason TEXT NOT NULL DEFAULT '',
      actor_name TEXT NOT NULL DEFAULT 'Sistem SATU DPBI',
      started_at TEXT NOT NULL,
      ended_at TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_pers_batch_hist_pers ON personnel_batch_history(personnel_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_pers_batch_hist_to ON personnel_batch_history(to_batch_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS personnel_document_versions (
      id TEXT PRIMARY KEY,
      document_id TEXT NOT NULL,
      personnel_id TEXT NOT NULL,
      doc_key TEXT NOT NULL,
      version_number INTEGER NOT NULL DEFAULT 1,
      source_type TEXT NOT NULL DEFAULT 'upload',
      file_id TEXT,
      file_name TEXT NOT NULL DEFAULT '',
      drive_url TEXT NOT NULL DEFAULT '',
      uploaded_by_id TEXT,
      uploaded_by_name TEXT NOT NULL DEFAULT '',
      note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_pers_doc_ver_doc ON personnel_document_versions(document_id, version_number DESC);
    CREATE INDEX IF NOT EXISTS idx_pers_doc_ver_pers ON personnel_document_versions(personnel_id, doc_key);

    CREATE TABLE IF NOT EXISTS bulk_doc_import_batches (
      id TEXT PRIMARY KEY,
      source_mode TEXT NOT NULL DEFAULT 'multi_file',
      total_files INTEGER NOT NULL DEFAULT 0,
      matched_count INTEGER NOT NULL DEFAULT 0,
      unmatched_count INTEGER NOT NULL DEFAULT 0,
      committed_count INTEGER NOT NULL DEFAULT 0,
      summary_json TEXT NOT NULL DEFAULT '[]',
      actor_id TEXT NOT NULL,
      actor_name TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS chat_message_edits (
      id TEXT PRIMARY KEY,
      message_id TEXT NOT NULL,
      version_number INTEGER NOT NULL DEFAULT 1,
      previous_body TEXT NOT NULL,
      new_body TEXT NOT NULL,
      edited_by_id TEXT NOT NULL,
      edited_by_name TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_chat_msg_edits_msg ON chat_message_edits(message_id, version_number DESC);

    CREATE TABLE IF NOT EXISTS publication_distributions (
      id TEXT PRIMARY KEY,
      content_type TEXT NOT NULL,
      content_id TEXT NOT NULL,
      content_title TEXT NOT NULL,
      promo_title TEXT NOT NULL,
      promo_summary TEXT NOT NULL DEFAULT '',
      short_description TEXT NOT NULL DEFAULT '',
      target_channels_json TEXT NOT NULL DEFAULT '[]',
      send_email INTEGER NOT NULL DEFAULT 0,
      email_campaign_id TEXT,
      dedupe_key TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'selesai',
      recipient_count INTEGER NOT NULL DEFAULT 0,
      channel_posts_count INTEGER NOT NULL DEFAULT 0,
      dispatched_by_id TEXT NOT NULL,
      dispatched_by_name TEXT NOT NULL,
      error_note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      cancelled_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_pub_dist_content ON publication_distributions(content_type, content_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_pub_dist_dedupe ON publication_distributions(dedupe_key, status);

    CREATE TABLE IF NOT EXISTS automation_rules (
      id TEXT PRIMARY KEY,
      rule_key TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      trigger_event TEXT NOT NULL,
      action_type TEXT NOT NULL,
      is_enabled INTEGER NOT NULL DEFAULT 1,
      max_retries INTEGER NOT NULL DEFAULT 2,
      config_json TEXT NOT NULL DEFAULT '{}',
      last_triggered_at TEXT,
      total_executions INTEGER NOT NULL DEFAULT 0,
      failed_executions INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS automation_executions (
      id TEXT PRIMARY KEY,
      rule_key TEXT NOT NULL,
      trigger_event TEXT NOT NULL,
      target_id TEXT NOT NULL DEFAULT '',
      idempotency_key TEXT UNIQUE NOT NULL,
      status TEXT NOT NULL DEFAULT 'berhasil',
      attempt_count INTEGER NOT NULL DEFAULT 1,
      summary TEXT NOT NULL DEFAULT '',
      error_message TEXT,
      payload_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL,
      finished_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_auto_exec_rule ON automation_executions(rule_key, created_at DESC);
  `);

  addColumnIfMissing('role_document_requirements', 'category', "TEXT NOT NULL DEFAULT 'identitas'");
  addColumnIfMissing('role_document_requirements', 'max_size_mb', 'INTEGER NOT NULL DEFAULT 15');
  addColumnIfMissing('role_document_requirements', 'allowed_extensions', "TEXT NOT NULL DEFAULT 'pdf,jpg,jpeg,png,docx'");
  addColumnIfMissing('role_document_requirements', 'has_expiry', 'INTEGER NOT NULL DEFAULT 0');
  addColumnIfMissing('role_document_requirements', 'expires_days', 'INTEGER');

  addColumnIfMissing('personnel_documents', 'version_number', 'INTEGER NOT NULL DEFAULT 1');
  addColumnIfMissing('personnel_documents', 'expires_at', 'TEXT');
  addColumnIfMissing('personnel_documents', 'verified_by_id', 'TEXT');
  addColumnIfMissing('personnel_documents', 'revision_requested_reason', 'TEXT');

  addColumnIfMissing('announcements', 'batch_id', 'TEXT');
  addColumnIfMissing('announcements', 'province_code', 'TEXT');

  addColumnIfMissing('chat_rooms', 'soft_deleted_at', 'TEXT');
  addColumnIfMissing('chat_rooms', 'soft_deleted_by', 'TEXT');
  addColumnIfMissing('chat_rooms', 'soft_deleted_reason', 'TEXT');
  addColumnIfMissing('chat_rooms', 'org_criteria_json', 'TEXT');

  addColumnIfMissing('chat_messages', 'soft_deleted_at', 'TEXT');
  addColumnIfMissing('chat_messages', 'soft_deleted_by', 'TEXT');
  addColumnIfMissing('chat_messages', 'soft_deleted_reason', 'TEXT');
  addColumnIfMissing('chat_messages', 'location_lat', 'REAL');
  addColumnIfMissing('chat_messages', 'location_lng', 'REAL');
  addColumnIfMissing('chat_messages', 'location_label', 'TEXT');
  addColumnIfMissing('chat_messages', 'location_consent', 'INTEGER NOT NULL DEFAULT 0');

  addColumnIfMissing('flagship_programs', 'soft_deleted_at', 'TEXT');
  addColumnIfMissing('flagship_programs', 'soft_deleted_by', 'TEXT');
  addColumnIfMissing('flagship_programs', 'soft_deleted_reason', 'TEXT');

  // Remove misleading unverified E2E encryption text from any existing DM room descriptions
  db.prepare(
    "UPDATE chat_rooms SET description = 'Obrolan Pribadi Internal' WHERE description = 'Obrolan Pribadi Terenkripsi Internal'"
  ).run();

  // Backfill initial batch history for personnel without an initial record
  db.prepare(
    `INSERT OR IGNORE INTO personnel_batch_history (id, personnel_id, from_batch_id, to_batch_id, role_in_batch, action, reason, actor_name, started_at, created_at)
     SELECT 'bh-init-' || p.id, p.id, NULL, p.batch_id, p.role_code, 'PENEMPATAN_AWAL', 'Catatan penempatan awal angkatan', 'Sistem SATU DPBI', COALESCE(p.appointed_at, p.created_at), COALESCE(p.created_at, ?)
     FROM personnel p
     WHERE p.batch_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM personnel_batch_history h WHERE h.personnel_id = p.id)`
  ).run(migNow);

  // Backfill initial document version row for existing personnel_documents
  db.prepare(
    `INSERT OR IGNORE INTO personnel_document_versions (id, document_id, personnel_id, doc_key, version_number, source_type, file_id, file_name, drive_url, uploaded_by_name, note, created_at)
     SELECT 'dv-init-' || d.id, d.id, d.personnel_id, d.doc_key, COALESCE(d.version_number, 1), COALESCE(d.source_type, 'upload'), d.file_id, COALESCE(d.file_name, ''), COALESCE(d.drive_url, ''), 'Sistem SATU DPBI', 'Versi awal dokumen', COALESCE(d.created_at, d.updated_at, ?)
     FROM personnel_documents d
     WHERE NOT EXISTS (SELECT 1 FROM personnel_document_versions v WHERE v.document_id = d.id)`
  ).run(migNow);

  // Seed default event-driven automation rules idempotently
  const seedRule = db.prepare(
    `INSERT OR IGNORE INTO automation_rules (id, rule_key, name, description, trigger_event, action_type, is_enabled, max_retries, config_json, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 2, '{}', ?)`
  );
  const defaultRules: Array<[string, string, string, string, string, string, number]> = [
    ['ar-sync-acc', 'rule_account_personnel_sync', 'Sinkronisasi Status Akun & Personalia', 'Menjaga status akun, undangan, dan personalia tetap sinkron otomatis saat permohonan akun disetujui atau undangan diaktivasi.', 'account.activated', 'sync_personnel_account', 1],
    ['ar-doc-notify', 'rule_doc_verification_notify', 'Notifikasi Verifikasi & Revisi Dokumen', 'Mengirim notifikasi internal saat dokumen personel diverifikasi atau diminta perbaikan.', 'document.reviewed', 'notify_personnel', 1],
    ['ar-pub-promo', 'rule_approved_pub_promo_ready', 'Siapkan Promosi Konten Disetujui', 'Menyiapkan draf ringkasan promosi otomatis saat Berita, Artikel, atau Pengumuman resmi diterbitkan penuh.', 'publication.published', 'prepare_promo_draft', 1],
    ['ar-batch-alumni', 'rule_batch_completion_sync', 'Transisi Alumni & Pengumuman Angkatan', 'Mencatat riwayat transisi batch & membuat notifikasi saat angkatan diselesaikan.', 'batch.completed', 'record_batch_transition', 1],
    ['ar-sla-proposal', 'rule_proposal_lkl_reminder', 'Pengingat Tinjauan Proposal & LKL', 'Memicu pengingat kepada Koordinator Wilayah & Sekretariat untuk proposal/LKL melewati batas SLA.', 'workflow.sla_due', 'dispatch_sla_reminder', 1],
    ['ar-doc-expiry', 'rule_document_expiry_alert', 'Peringatan Dokumen Mendekati Kedaluwarsa', 'Memeriksa dokumen personel dengan tanggal kedaluwarsa dan mengirim peringatan pembaruan.', 'document.expiry_scan', 'notify_expiry', 1],
  ];
  for (const [id, key, name, desc, trig, act, enabled] of defaultRules) {
    seedRule.run(id, key, name, desc, trig, act, enabled, migNow);
  }

  migStmt.run(34, 'v411_comprehensive_master_upgrade', migNow);

  // Migration 35: Section F Advanced Communications (WebRTC Calls & Infra Status, Audience-Scoped Statuses, Location Expiry, Per-Room Privacy/Notifications, Ephemeral Retention & Evidence Hold)
  addColumnIfMissing('chat_rooms', 'disappearing_ttl_hours', 'INTEGER');
  addColumnIfMissing('chat_room_members', 'notification_mode', "TEXT NOT NULL DEFAULT 'all'");
  addColumnIfMissing('chat_room_members', 'hide_preview', 'INTEGER NOT NULL DEFAULT 0');
  addColumnIfMissing('chat_room_members', 'read_receipt_override', "TEXT NOT NULL DEFAULT 'inherit'");

  addColumnIfMissing('chat_messages', 'location_expires_at', 'TEXT');
  addColumnIfMissing('chat_messages', 'expires_at', 'TEXT');
  addColumnIfMissing('chat_messages', 'evidence_hold', 'INTEGER NOT NULL DEFAULT 0');
  addColumnIfMissing('chat_messages', 'evidence_hold_reason', 'TEXT');
  addColumnIfMissing('chat_messages', 'evidence_hold_by', 'TEXT');
  addColumnIfMissing('chat_messages', 'evidence_hold_at', 'TEXT');

  db.exec(`
    CREATE TABLE IF NOT EXISTS chat_statuses (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      user_name TEXT NOT NULL,
      user_role TEXT NOT NULL,
      province_code TEXT,
      batch_id TEXT,
      text_body TEXT NOT NULL,
      bg_tone TEXT NOT NULL DEFAULT 'sky',
      media_file_id TEXT,
      media_mime TEXT,
      audience_scope TEXT NOT NULL DEFAULT 'all',
      audience_user_ids_json TEXT NOT NULL DEFAULT '[]',
      expires_at TEXT NOT NULL,
      evidence_hold INTEGER NOT NULL DEFAULT 0,
      soft_deleted_at TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_chat_statuses_exp ON chat_statuses(expires_at, soft_deleted_at);

    CREATE TABLE IF NOT EXISTS chat_status_views (
      id TEXT PRIMARY KEY,
      status_id TEXT NOT NULL,
      viewer_user_id TEXT NOT NULL,
      viewer_name TEXT NOT NULL,
      viewed_at TEXT NOT NULL,
      UNIQUE(status_id, viewer_user_id)
    );

    CREATE TABLE IF NOT EXISTS chat_call_sessions (
      id TEXT PRIMARY KEY,
      room_id TEXT NOT NULL,
      call_type TEXT NOT NULL DEFAULT 'audio',
      topology TEXT NOT NULL DEFAULT 'p2p',
      initiator_user_id TEXT NOT NULL,
      initiator_name TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'ringing',
      turn_configured INTEGER NOT NULL DEFAULT 0,
      sfu_configured INTEGER NOT NULL DEFAULT 0,
      participants_json TEXT NOT NULL DEFAULT '[]',
      started_at TEXT NOT NULL,
      answered_at TEXT,
      ended_at TEXT,
      end_reason TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_chat_calls_room ON chat_call_sessions(room_id, started_at DESC);
  `);

  seedAutoJob.run(
    'auto-chat-ephemeral-ret',
    'chat_ephemeral_retention',
    'Retensi Pesan Sementara Obrolan (Lindungi Bukti Laporan)',
    'Setiap 5 menit (WIB)'
  );

  migStmt.run(35, 'v411_section_f_advanced_communications', migNow);

  // Migration 36: Dynamic Master Official Document Types (15-field rules), Chat DM/Avatar/Kicked Columns, Expanded Automation Rules
  db.exec(`
    CREATE TABLE IF NOT EXISTS official_document_types (
      kind TEXT PRIMARY KEY,
      code TEXT NOT NULL,
      label TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'persuratan',
      numbering_kind TEXT NOT NULL DEFAULT 'surat',
      description TEXT NOT NULL DEFAULT '',
      number_format TEXT NOT NULL DEFAULT '{SEQ}/DPBI/{KODE}/{BULAN_ROMAWI}/{TAHUN}',
      is_active INTEGER NOT NULL DEFAULT 1,
      signer_rules_json TEXT NOT NULL DEFAULT '["super_admin","wakil_super_admin"]',
      required_docs_json TEXT NOT NULL DEFAULT '["Berkas Draf PDF"]',
      scope_level TEXT NOT NULL DEFAULT 'semua',
      field_rules_json TEXT NOT NULL DEFAULT '{}',
      default_letter_code TEXT NOT NULL DEFAULT 'INT',
      requires_activity_code INTEGER NOT NULL DEFAULT 0,
      shows_recipient INTEGER NOT NULL DEFAULT 1,
      shows_unit_region INTEGER NOT NULL DEFAULT 1,
      shows_batch INTEGER NOT NULL DEFAULT 0,
      shows_expiry INTEGER NOT NULL DEFAULT 0,
      shows_subject INTEGER NOT NULL DEFAULT 1,
      default_orientation TEXT NOT NULL DEFAULT 'portrait',
      is_system INTEGER NOT NULL DEFAULT 1,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_by TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_official_doc_types_active ON official_document_types(is_active, sort_order ASC);
  `);

  const seedDocTypeStmt = db.prepare(
    `INSERT OR IGNORE INTO official_document_types (
      kind, code, label, category, numbering_kind, description, number_format,
      is_active, signer_rules_json, required_docs_json, scope_level, field_rules_json,
      default_letter_code, requires_activity_code, shows_recipient, shows_unit_region,
      shows_batch, shows_expiry, shows_subject, default_orientation, is_system,
      sort_order, created_by, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, 'semua', ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, 'usr-super', ?, ?)`
  );
  OFFICIAL_DOCUMENT_TYPES.forEach((def, idx) => {
    const category =
      def.numberingKind === 'proposal'
        ? 'proposal'
        : def.numberingKind === 'sertifikat'
        ? 'sertifikat'
        : 'persuratan';
    const numFmt =
      def.numberingKind === 'sertifikat'
        ? 'DPBI/SERT/{KODE}/{BATCH}/{TAHUN}/{SEQ}'
        : def.numberingKind === 'proposal'
        ? '{SEQ}/DPBI/{KEGIATAN}/{BULAN_ROMAWI}/{TAHUN}'
        : '{SEQ}/DPBI/{KODE}/{BULAN_ROMAWI}/{TAHUN}';
    const desc =
      def.numberingKind === 'sertifikat'
        ? 'Penomoran sertifikat terpadu tahunan per grup SERTIFIKAT dengan reset 001 setiap tahun kalender.'
        : def.numberingKind === 'proposal'
        ? 'Penomoran proposal kegiatan terpadu tahunan grup PROPOSAL dengan reset 001 setiap tahun kalender.'
        : 'Penomoran surat resmi terpadu tahunan grup SURAT dengan reset 001 setiap tahun kalender.';
    const fieldRules = buildDefaultFieldRulesForType(def);
    seedDocTypeStmt.run(
      def.kind,
      def.defaultLetterCode,
      def.label,
      category,
      def.numberingKind,
      desc,
      numFmt,
      JSON.stringify(['super_admin', 'wakil_super_admin']),
      JSON.stringify(def.numberingKind === 'sertifikat' ? ['Daftar Penerima / CSV', 'Templat Latar'] : ['Berkas Draf PDF']),
      JSON.stringify(fieldRules),
      def.defaultLetterCode,
      def.requiresActivityCode ? 1 : 0,
      def.showsRecipient ? 1 : 0,
      def.showsUnitRegion ? 1 : 0,
      def.showsBatch ? 1 : 0,
      def.showsExpiry ? 1 : 0,
      def.showsSubject ? 1 : 0,
      def.defaultOrientation,
      idx + 1,
      migNow,
      migNow
    );
  });

  addColumnIfMissing('chat_rooms', 'avatar_file_id', 'TEXT');
  addColumnIfMissing('chat_room_members', 'hidden_at', 'TEXT');
  addColumnIfMissing('chat_room_members', 'cleared_before_at', 'TEXT');
  addColumnIfMissing('chat_room_members', 'kicked_at', 'TEXT');

  const extraAutomationRules: Array<[string, string, string, string, string, string, number]> = [
    ['ar-prop-approved', 'rule_proposal_approved_sync', 'Sinkronisasi Program Kerja Saat Proposal Disetujui', 'Membuat atau memperbarui agenda program kerja serta notifikasi pelaksana ketika proposal disetujui final.', 'proposal.approved', 'sync_approved_proposal', 1],
    ['ar-prop-cancel', 'rule_proposal_cancelled_sync', 'Tindak Lanjut Proposal Dibatalkan / Ditolak', 'Menutup agenda terkait dan mengirim pemberitahuan resmi saat proposal dibatalkan atau ditolak.', 'proposal.cancelled', 'handle_cancelled_proposal', 1],
    ['ar-doc-issued', 'rule_official_doc_issued', 'Notifikasi Penerbitan & TTE Dokumen Resmi', 'Mengirim notifikasi internal ke pengaju dan pencatatan indeks verifikasi publik saat dokumen diterbitkan.', 'official_doc.issued', 'notify_official_doc_issued', 1],
    ['ar-ann-pub', 'rule_announcement_notify', 'Distribusi Pengumuman Organisasi Baru', 'Menyiapkan notifikasi ringkasan saat pengumuman organisasi diterbitkan ke publik atau internal.', 'announcement.published', 'dispatch_announcement_alert', 1],
    ['ar-mou-exp', 'rule_mou_expiry_alert', 'Peringatan Masa Berlaku MoU Mitra', 'Memindai kerja sama/MoU mitra yang mendekati tanggal berakhir (30 hari ke depan) dan mengirim peringatan.', 'mou.expiry_scan', 'notify_mou_expiry', 1],
    ['ar-inv-exp', 'rule_invite_expiry_alert', 'Pemindaian Undangan Akun Kedaluwarsa', 'Menandai undangan aktivasi akun yang melewati masa berlaku menjadi kedaluwarsa dan memberitahu admin.', 'invite.expiry_scan', 'expire_stale_invites', 1],
    ['ar-form-dl', 'rule_form_deadline_auto', 'Penutupan & Pengingat Tenggat Formulir', 'Menutup otomatis formulir aktif yang melewati batas waktu pengisian dan memberi tahu pembuat formulir.', 'form.deadline_scan', 'close_expired_forms', 1],
    ['ar-chat-join', 'rule_chat_join_sync', 'Catatan Sistem Anggota Bergabung Grup', 'Mencatat penyambutan atau sinkronisasi notifikasi saat anggota baru bergabung ke grup/channel.', 'chat.room_joined', 'sync_chat_membership', 1],
  ];
  for (const [id, key, name, desc, trig, act, enabled] of extraAutomationRules) {
    seedRule.run(id, key, name, desc, trig, act, enabled, migNow);
  }

  seedAutoJob.run('auto-mou-expiry', 'mou_expiry_scan', 'Pindai Masa Berlaku MoU Mitra', 'Setiap hari 07:30 WIB');
  seedAutoJob.run('auto-invite-expiry', 'invite_expiry_scan', 'Pindai Undangan Aktivasi Kedaluwarsa', 'Setiap 1 jam (WIB)');
  seedAutoJob.run('auto-form-deadline', 'form_deadline_scan', 'Pindai Tenggat Tutup Formulir Dinamis', 'Setiap 15 menit (WIB)');

  migStmt.run(36, 'v411_audit_doc_types_chat_automation_completion', migNow);

  // Migration 37: Align app_version metadata to 4.11.0 & optimize chat room list lookup index
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_chat_rooms_kind_upd
      ON chat_rooms(room_kind, soft_deleted_at, archived_at, updated_at DESC);
  `);
  db.prepare(
    `INSERT INTO system_settings (key, value, updated_at) VALUES ('app_version', '4.11.0', ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
  ).run(migNow);

  migStmt.run(37, 'v411_final_release_version_and_audit', migNow);

  // Migration 38: Multi-signer TTE, numbering review & cancellation log, soft-delete audit metadata, & public Doc/SOP slugs
  db.exec(`
    CREATE TABLE IF NOT EXISTS official_document_signers (
      id TEXT PRIMARY KEY,
      document_id TEXT NOT NULL,
      signer_order INTEGER NOT NULL DEFAULT 1,
      signing_mode TEXT NOT NULL DEFAULT 'sequential',
      signer_user_id TEXT,
      signer_name TEXT NOT NULL,
      signer_title TEXT NOT NULL,
      role_code TEXT,
      approval_status TEXT NOT NULL DEFAULT 'menunggu',
      signing_status TEXT NOT NULL DEFAULT 'belum_ttd',
      status TEXT NOT NULL DEFAULT 'menunggu',
      placement_json TEXT NOT NULL DEFAULT '{}',
      stamp_mode TEXT NOT NULL DEFAULT 'qr_and_tte',
      trust_level TEXT NOT NULL DEFAULT 'satu_dpbi_internal_tte',
      signed_at TEXT,
      reauth_verified INTEGER NOT NULL DEFAULT 0,
      note TEXT NOT NULL DEFAULT '',
      notified_at TEXT,
      signature_hash TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (document_id) REFERENCES official_documents(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_official_doc_signers_doc_order
      ON official_document_signers(document_id, signer_order ASC);

    CREATE TABLE IF NOT EXISTS official_number_cancellations (
      id TEXT PRIMARY KEY,
      document_id TEXT,
      document_number TEXT NOT NULL DEFAULT '',
      cancelled_number TEXT NOT NULL DEFAULT '',
      category_key TEXT NOT NULL,
      period_key TEXT NOT NULL,
      reason TEXT NOT NULL,
      cancelled_by_id TEXT NOT NULL,
      cancelled_by_name TEXT NOT NULL,
      cancelled_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_official_num_cancel_scope
      ON official_number_cancellations(category_key, period_key, cancelled_at DESC);
  `);

  addColumnIfMissing('official_document_signers', 'approval_status', "TEXT DEFAULT 'menunggu'");
  addColumnIfMissing('official_document_signers', 'signing_status', "TEXT DEFAULT 'belum_ttd'");
  addColumnIfMissing('official_document_signers', 'notified_at', 'TEXT');
  addColumnIfMissing('official_number_cancellations', 'cancelled_number', "TEXT DEFAULT ''");

  addColumnIfMissing('official_documents', 'signing_mode', "TEXT DEFAULT 'sequential'");
  addColumnIfMissing('official_documents', 'number_review_status', "TEXT DEFAULT 'belum_direview'");
  addColumnIfMissing('official_documents', 'number_reviewed_by', 'TEXT');
  addColumnIfMissing('official_documents', 'number_reviewed_at', 'TEXT');
  addColumnIfMissing('official_documents', 'number_review_note', 'TEXT');
  addColumnIfMissing('official_documents', 'deleted_at', 'TEXT');
  addColumnIfMissing('official_documents', 'deleted_by', 'TEXT');
  addColumnIfMissing('official_documents', 'deleted_reason', 'TEXT');
  addColumnIfMissing('official_documents', 'slug', 'TEXT');
  addColumnIfMissing('official_documents', 'sop_version', 'TEXT');
  addColumnIfMissing('official_documents', 'effective_date', 'TEXT');
  addColumnIfMissing('official_documents', 'is_public_portal', 'INTEGER DEFAULT 0');
  addColumnIfMissing('official_documents', 'public_category', 'TEXT');

  addColumnIfMissing('documents', 'slug', 'TEXT');
  addColumnIfMissing('documents', 'sop_version', 'TEXT');
  addColumnIfMissing('documents', 'effective_date', 'TEXT');
  addColumnIfMissing('documents', 'unit_bidang', 'TEXT');
  addColumnIfMissing('documents', 'summary', 'TEXT');
  addColumnIfMissing('documents', 'is_public_portal', 'INTEGER DEFAULT 0');
  addColumnIfMissing('documents', 'deleted_at', 'TEXT');
  addColumnIfMissing('documents', 'deleted_by', 'TEXT');
  addColumnIfMissing('documents', 'deleted_reason', 'TEXT');

  const toSlugSafe = (raw: string, fallbackPrefix = 'dokumen'): string => {
    const cleaned = String(raw || '')
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 72);
    return cleaned || fallbackPrefix;
  };

  // Backfill unique slugs & default public portal flags for legacy public SOPs/docs idempotently
  const legacyDocsWithoutSlug = db
    .prepare("SELECT id, title, category, access_level, status FROM documents WHERE slug IS NULL OR slug = ''")
    .all() as { id: string; title: string; category?: string; access_level?: string; status?: string }[];
  const updateLegacyDocSlug = db.prepare(
    'UPDATE documents SET slug = ?, is_public_portal = COALESCE(is_public_portal, ?), sop_version = COALESCE(sop_version, ?) WHERE id = ?'
  );
  for (const d of legacyDocsWithoutSlug) {
    const base = toSlugSafe(d.title, 'sop-dpbi');
    let candidate = base;
    for (let i = 0; i < 20; i += 1) {
      const taken = db.prepare('SELECT id FROM documents WHERE slug = ? AND id != ? LIMIT 1').get(candidate, d.id);
      if (!taken) break;
      candidate = `${base}-${i + 2}`;
    }
    const pubFlag = d.access_level === 'publik' && d.status === 'berlaku' ? 1 : 0;
    const defaultSopVer = String(d.category || '').toUpperCase().includes('SOP') ? '1.0' : null;
    updateLegacyDocSlug.run(candidate, pubFlag, defaultSopVer, d.id);
  }

  const officialDocsWithoutSlug = db
    .prepare("SELECT id, title, verification_id, classification FROM official_documents WHERE slug IS NULL OR slug = ''")
    .all() as { id: string; title: string; verification_id: string; classification?: string }[];
  const updateOfficialSlug = db.prepare(
    'UPDATE official_documents SET slug = ?, is_public_portal = COALESCE(is_public_portal, ?) WHERE id = ?'
  );
  for (const od of officialDocsWithoutSlug) {
    const base = toSlugSafe(od.title, String(od.verification_id || 'dokumen').toLowerCase());
    let candidate = base;
    for (let i = 0; i < 20; i += 1) {
      const taken = db.prepare('SELECT id FROM official_documents WHERE slug = ? AND id != ? LIMIT 1').get(candidate, od.id);
      if (!taken) break;
      candidate = `${base}-${i + 2}`;
    }
    const pubFlag = od.classification === 'publik' ? 1 : 0;
    updateOfficialSlug.run(candidate, pubFlag, od.id);
  }

  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_documents_slug_pub ON documents(slug, is_public_portal, deleted_at);
    CREATE INDEX IF NOT EXISTS idx_official_documents_slug_pub ON official_documents(slug, is_public_portal, deleted_at);
  `);

  migStmt.run(38, 'v411_audit_multisign_numberreview_publicdocs_sop', migNow);

  // Migration 39: v4.12.0 Cross-module integration (recipient_personnel_id on certificates/official docs, safe unambiguous backfill, & version alignment 4.12.0)
  addColumnIfMissing('official_documents', 'recipient_personnel_id', 'TEXT');
  addColumnIfMissing('document_batch_items', 'recipient_personnel_id', 'TEXT');

  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_official_docs_recipient_pers
      ON official_documents(recipient_personnel_id, status, deleted_at);
  `);

  // Safe deterministic backfill for recipient_personnel_id ONLY when unambiguous (no guessing)
  const unlinkedCerts = db
    .prepare(
      `SELECT id, recipient_name, owner_user_id
       FROM official_documents
       WHERE document_kind IN ('sertifikat', 'piagam_penghargaan')
         AND deleted_at IS NULL
         AND (recipient_personnel_id IS NULL OR recipient_personnel_id = '')`
    )
    .all() as Array<{ id: string; recipient_name: string; owner_user_id: string | null }>;

  const findExactPersByName = db.prepare(
    `SELECT id, user_id
     FROM personnel
     WHERE soft_deleted_at IS NULL
       AND archived_at IS NULL
       AND LOWER(TRIM(full_name)) = LOWER(TRIM(?))`
  );
  const findOwnerPers = db.prepare(
    `SELECT p.id, p.full_name
     FROM users u
     JOIN personnel p ON p.id = u.personnel_id
     WHERE u.id = ? AND p.soft_deleted_at IS NULL LIMIT 1`
  );
  const updateCertLink = db.prepare(
    `UPDATE official_documents
     SET recipient_personnel_id = ?,
         owner_user_id = COALESCE(?, owner_user_id)
     WHERE id = ?`
  );

  for (const cert of unlinkedCerts) {
    const cleanRecip = String(cert.recipient_name || '').trim();
    if (cert.owner_user_id) {
      const ownerPers = findOwnerPers.get(cert.owner_user_id) as { id: string; full_name: string } | undefined;
      if (ownerPers && cleanRecip && ownerPers.full_name.trim().toLowerCase() === cleanRecip.toLowerCase()) {
        updateCertLink.run(ownerPers.id, cert.owner_user_id, cert.id);
        continue;
      }
    }
    if (cleanRecip.length >= 3) {
      const matches = findExactPersByName.all(cleanRecip) as Array<{ id: string; user_id: string | null }>;
      if (matches.length === 1) {
        updateCertLink.run(matches[0].id, matches[0].user_id || null, cert.id);
      }
    }
  }

  db.prepare(
    `INSERT INTO system_settings (key, value, updated_at) VALUES ('app_version', '4.12.0', ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
  ).run(migNow);

  migStmt.run(39, 'v412_release_integration_hardening_and_version', migNow);

  // Migration 40: v4.12.0+ National/Regional Organization Hierarchy, Korwil Board Approvals, Partner & Community Showcase, and Super Admin API Gateway
  addColumnIfMissing('organization_positions', 'unit_code', 'TEXT');
  addColumnIfMissing('organization_positions', 'photo_file_id', 'TEXT');
  addColumnIfMissing('organization_positions', 'province_code', 'TEXT');
  addColumnIfMissing('organization_positions', 'is_public', 'INTEGER NOT NULL DEFAULT 1');
  addColumnIfMissing('organization_positions', 'bio_short', 'TEXT');
  addColumnIfMissing('organization_positions', 'term_label', "TEXT NOT NULL DEFAULT '2026–2027'");
  addColumnIfMissing('organization_positions', 'tier', "TEXT NOT NULL DEFAULT 'bidang'");

  db.exec(`
    CREATE TABLE IF NOT EXISTS organization_units (
      id TEXT PRIMARY KEY,
      code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      scope_level TEXT NOT NULL DEFAULT 'nasional',
      tier TEXT NOT NULL DEFAULT 'bidang',
      parent_unit_id TEXT,
      description TEXT NOT NULL DEFAULT '',
      sort_order INTEGER NOT NULL DEFAULT 10,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS organization_terms (
      id TEXT PRIMARY KEY,
      label TEXT NOT NULL UNIQUE,
      starts_at TEXT NOT NULL,
      ends_at TEXT NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 0,
      description TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS regional_chapters (
      province_code TEXT PRIMARY KEY REFERENCES provinces(code) ON DELETE CASCADE,
      slug TEXT NOT NULL UNIQUE,
      province_name TEXT NOT NULL,
      island TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'belum_terbentuk',
      term_label TEXT NOT NULL DEFAULT '2026–2027',
      coordinator_board_id TEXT,
      coordinator_name TEXT,
      coordinator_personnel_id TEXT,
      formation_note TEXT NOT NULL DEFAULT '',
      published_members_count INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_regional_chapters_slug ON regional_chapters(slug);
    CREATE INDEX IF NOT EXISTS idx_regional_chapters_status ON regional_chapters(status);

    CREATE TABLE IF NOT EXISTS regional_board_members (
      id TEXT PRIMARY KEY,
      province_code TEXT NOT NULL REFERENCES provinces(code) ON DELETE CASCADE,
      personnel_id TEXT,
      unit_code TEXT,
      full_name TEXT NOT NULL,
      position_title TEXT NOT NULL,
      position_role TEXT NOT NULL DEFAULT 'bidang',
      bidang TEXT NOT NULL DEFAULT 'Pengembangan Wilayah',
      sort_order INTEGER NOT NULL DEFAULT 50,
      term_label TEXT NOT NULL DEFAULT '2026–2027',
      short_bio TEXT NOT NULL DEFAULT '',
      photo_file_id TEXT,
      photo_width INTEGER DEFAULT 0,
      photo_height INTEGER DEFAULT 0,
      photo_crop_meta_json TEXT,
      approval_status TEXT NOT NULL DEFAULT 'draf',
      is_published INTEGER NOT NULL DEFAULT 0,
      pending_changes_json TEXT,
      has_pending_revision INTEGER NOT NULL DEFAULT 0,
      submitted_by_user_id TEXT,
      submitted_by_name TEXT,
      submitted_at TEXT,
      reviewed_by_user_id TEXT,
      reviewed_by_name TEXT,
      reviewed_at TEXT,
      review_note TEXT,
      revision_reason TEXT,
      approved_at TEXT,
      published_at TEXT,
      archived_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_reg_board_prov_pub ON regional_board_members(province_code, approval_status, is_published);
    CREATE INDEX IF NOT EXISTS idx_reg_board_pers ON regional_board_members(personnel_id);

    CREATE TABLE IF NOT EXISTS regional_board_submissions (
      id TEXT PRIMARY KEY,
      board_member_id TEXT NOT NULL REFERENCES regional_board_members(id) ON DELETE CASCADE,
      province_code TEXT NOT NULL,
      submission_type TEXT NOT NULL DEFAULT 'baru',
      status TEXT NOT NULL DEFAULT 'diajukan_korwil',
      submitted_by_user_id TEXT NOT NULL,
      submitted_by_name TEXT NOT NULL,
      reviewed_by_user_id TEXT,
      reviewed_by_name TEXT,
      note TEXT NOT NULL DEFAULT '',
      revision_reason TEXT,
      created_at TEXT NOT NULL,
      decided_at TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_reg_board_sub_member ON regional_board_submissions(board_member_id, created_at);

    CREATE TABLE IF NOT EXISTS regional_board_revisions (
      id TEXT PRIMARY KEY,
      board_member_id TEXT NOT NULL REFERENCES regional_board_members(id) ON DELETE CASCADE,
      province_code TEXT NOT NULL,
      from_status TEXT NOT NULL,
      to_status TEXT NOT NULL,
      actor_user_id TEXT NOT NULL,
      actor_name TEXT NOT NULL,
      actor_role TEXT NOT NULL,
      before_json TEXT,
      after_json TEXT,
      note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_reg_board_rev_member ON regional_board_revisions(board_member_id, created_at);

    CREATE TABLE IF NOT EXISTS partner_categories (
      id TEXT PRIMARY KEY,
      slug TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      sort_order INTEGER NOT NULL DEFAULT 10,
      is_active INTEGER NOT NULL DEFAULT 1,
      show_in_marquee INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS partners_directory (
      id TEXT PRIMARY KEY,
      slug TEXT NOT NULL UNIQUE,
      partner_account_id TEXT,
      category_slug TEXT NOT NULL,
      name TEXT NOT NULL,
      short_name TEXT NOT NULL DEFAULT '',
      province_code TEXT,
      logo_file_id TEXT,
      website TEXT NOT NULL DEFAULT '',
      description TEXT NOT NULL DEFAULT '',
      cooperation_period TEXT NOT NULL DEFAULT '',
      cooperation_status TEXT NOT NULL DEFAULT 'draf',
      related_programs TEXT NOT NULL DEFAULT '',
      proof_doc_file_id TEXT,
      proof_reference TEXT NOT NULL DEFAULT '',
      is_verified_official INTEGER NOT NULL DEFAULT 0,
      is_featured INTEGER NOT NULL DEFAULT 0,
      show_in_marquee INTEGER NOT NULL DEFAULT 1,
      submitted_by_user_id TEXT,
      submitted_by_name TEXT,
      submitted_by_role TEXT,
      reviewed_by_user_id TEXT,
      reviewed_by_name TEXT,
      review_note TEXT,
      sort_order INTEGER NOT NULL DEFAULT 100,
      published_at TEXT,
      archived_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_partners_dir_cat_status ON partners_directory(category_slug, cooperation_status, sort_order);
    CREATE INDEX IF NOT EXISTS idx_partners_dir_prov ON partners_directory(province_code);

    CREATE TABLE IF NOT EXISTS partner_agreements (
      id TEXT PRIMARY KEY,
      partner_id TEXT NOT NULL REFERENCES partners_directory(id) ON DELETE CASCADE,
      agreement_number TEXT NOT NULL DEFAULT '',
      agreement_title TEXT NOT NULL,
      valid_from TEXT,
      valid_until TEXT,
      proof_file_id TEXT,
      status TEXT NOT NULL DEFAULT 'aktif',
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS partner_submissions (
      id TEXT PRIMARY KEY,
      partner_id TEXT NOT NULL REFERENCES partners_directory(id) ON DELETE CASCADE,
      province_code TEXT,
      requested_category_slug TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'diajukan',
      submitted_by_user_id TEXT NOT NULL,
      submitted_by_name TEXT NOT NULL,
      submitted_by_role TEXT NOT NULL,
      reviewed_by_user_id TEXT,
      reviewed_by_name TEXT,
      note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      decided_at TEXT
    );

    CREATE TABLE IF NOT EXISTS partner_revisions (
      id TEXT PRIMARY KEY,
      partner_id TEXT NOT NULL REFERENCES partners_directory(id) ON DELETE CASCADE,
      from_status TEXT NOT NULL,
      to_status TEXT NOT NULL,
      actor_user_id TEXT NOT NULL,
      actor_name TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      snapshot_json TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS api_integrations (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      external_app_name TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'website_publik',
      environment TEXT NOT NULL DEFAULT 'production',
      allowed_domains TEXT NOT NULL DEFAULT '',
      rate_limit_per_min INTEGER NOT NULL DEFAULT 60,
      status TEXT NOT NULL DEFAULT 'aktif',
      created_by_user_id TEXT NOT NULL,
      created_by_name TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS api_keys (
      id TEXT PRIMARY KEY,
      integration_id TEXT NOT NULL REFERENCES api_integrations(id) ON DELETE CASCADE,
      key_prefix TEXT NOT NULL,
      key_hash TEXT NOT NULL UNIQUE,
      scopes_json TEXT NOT NULL DEFAULT '[]',
      status TEXT NOT NULL DEFAULT 'aktif',
      expires_at TEXT,
      rate_limit_per_min INTEGER NOT NULL DEFAULT 60,
      last_used_at TEXT,
      revoked_at TEXT,
      revoked_by TEXT,
      revoke_reason TEXT,
      rotated_from_key_id TEXT,
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_api_keys_hash ON api_keys(key_hash);
    CREATE INDEX IF NOT EXISTS idx_api_keys_integ ON api_keys(integration_id, status);

    CREATE TABLE IF NOT EXISTS api_key_scopes (
      key_id TEXT NOT NULL REFERENCES api_keys(id) ON DELETE CASCADE,
      scope TEXT NOT NULL,
      granted_at TEXT NOT NULL,
      PRIMARY KEY (key_id, scope)
    );

    CREATE TABLE IF NOT EXISTS api_usage_logs (
      id TEXT PRIMARY KEY,
      integration_id TEXT,
      key_id TEXT,
      key_prefix TEXT,
      request_id TEXT NOT NULL,
      method TEXT NOT NULL,
      endpoint TEXT NOT NULL,
      status_code INTEGER NOT NULL,
      scope_required TEXT,
      latency_ms INTEGER NOT NULL DEFAULT 0,
      masked_ip TEXT NOT NULL DEFAULT '',
      user_agent TEXT NOT NULL DEFAULT '',
      error_code TEXT,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_api_usage_created ON api_usage_logs(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_api_usage_key ON api_usage_logs(key_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS api_audit_logs (
      id TEXT PRIMARY KEY,
      integration_id TEXT,
      key_id TEXT,
      actor_user_id TEXT NOT NULL,
      actor_name TEXT NOT NULL,
      action TEXT NOT NULL,
      detail TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_api_audit_created ON api_audit_logs(created_at DESC);
  `);

  // Seed structural organization units (non-fictional structural taxonomy only)
  const insUnit = db.prepare(
    `INSERT OR IGNORE INTO organization_units (id, code, name, scope_level, tier, parent_unit_id, description, sort_order, is_active, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`
  );
  insUnit.run('unit-founder', 'founder', 'Founder Duta Pelajar Berbudaya Indonesia', 'nasional', 'founder', null, 'Pendiri dan inisiator gerakan Duta Pelajar Berbudaya Indonesia.', 1, migNow);
  insUnit.run('unit-co-founder', 'co_founder', 'Co-Founder Duta Pelajar Berbudaya Indonesia', 'nasional', 'co_founder', 'unit-founder', 'Pendamping pendirian dan arah strategis kelembagaan nasional.', 2, migNow);
  insUnit.run('unit-pengurus-nasional', 'pengurus_nasional', 'Pengurus Nasional', 'nasional', 'pengurus_nasional', 'unit-founder', 'Jajaran pimpinan operasional dan pengendalian program nasional.', 3, migNow);
  insUnit.run('unit-sekretariat', 'sekretariat_nasional', 'Sekretariat Nasional', 'nasional', 'sekretariat_nasional', 'unit-pengurus-nasional', 'Tata usaha resmi, penomoran, verifikasi dokumen, dan arsip.', 4, migNow);
  insUnit.run('unit-bidang-program', 'bidang_program', 'Bidang Program & Operasional', 'nasional', 'bidang', 'unit-pengurus-nasional', 'Perancangan program unggulan dan evaluasi pelaksanaan nasional.', 5, migNow);
  insUnit.run('unit-bidang-wilayah', 'bidang_wilayah', 'Bidang Pengembangan Wilayah', 'nasional', 'bidang', 'unit-pengurus-nasional', 'Pembinaan Koordinator Wilayah 38 provinsi dan konsolidasi cabang.', 6, migNow);
  insUnit.run('unit-bidang-budaya', 'bidang_kebudayaan', 'Bidang Pendidikan & Kebudayaan', 'nasional', 'bidang', 'unit-pengurus-nasional', 'Pelestarian budaya Nusantara, literasi pelajar, dan kurikulum.', 7, migNow);
  insUnit.run('unit-bidang-mitra', 'bidang_kemitraan', 'Bidang Hubungan & Kemitraan', 'nasional', 'bidang', 'unit-pengurus-nasional', 'Tata kelola mitra strategis, komunitas, dan kolaborasi eksternal.', 8, migNow);
  insUnit.run('unit-bidang-media', 'bidang_media_ti', 'Bidang Media, Publikasi & Teknologi', 'nasional', 'bidang', 'unit-pengurus-nasional', 'Portal publik, publikasi redaksional, dan infrastruktur sistem SATU DPBI.', 9, migNow);
  insUnit.run('unit-korwil-template', 'wilayah_provinsi', 'Koordinator & Pengurus Wilayah (38 Provinsi)', 'wilayah', 'wilayah', 'unit-bidang-wilayah', 'Pelaksana representasi DPBI pada tingkat provinsi.', 20, migNow);

  db.prepare(
    `INSERT OR IGNORE INTO organization_terms (id, label, starts_at, ends_at, is_active, description, created_at)
     VALUES ('term-2026-2027', '2026–2027', '2026-09-15', '2027-09-15', 1, 'Periode Kepengurusan Nasional & Wilayah 2026–2027', ?)`
  ).run(migNow);

  // Seed default CMS-editable Partner & Community categories (only structural categories, never fake partners)
  const insPartnerCat = db.prepare(
    `INSERT OR IGNORE INTO partner_categories (id, slug, name, description, sort_order, is_active, show_in_marquee, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 1, 1, ?, ?)`
  );
  insPartnerCat.run('pcat-mitra-resmi', 'mitra-resmi', 'Mitra Resmi', 'Organisasi, lembaga, institusi, atau perusahaan yang memiliki kerja sama resmi dan bukti pengesahan.', 1, migNow, migNow);
  insPartnerCat.run('pcat-komunitas', 'komunitas', 'Komunitas', 'Komunitas pelajar, sosial, pendidikan, dan budaya yang terhubung dengan ekosistem DPBI.', 2, migNow, migNow);
  insPartnerCat.run('pcat-media', 'media-partner', 'Media Partner', 'Media dan kanal informasi yang menjalin kerja sama publikasi kegiatan DPBI.', 3, migNow, migNow);
  insPartnerCat.run('pcat-support', 'support-partner', 'Support Partner', 'Pihak pendukung teknis, logistik, atau fasilitas kegiatan sesuai kesepakatan.', 4, migNow, migNow);
  insPartnerCat.run('pcat-kolaborator', 'kolaborator', 'Kolaborator', 'Mitra kolaborasi program maupun inisiatif bersama pada tingkat nasional atau wilayah.', 5, migNow, migNow);

  // Backfill 38 regional_chapters cleanly from existing provinces table (preserves existing data, default 'belum_terbentuk')
  const existingProvs = db
    .prepare('SELECT code, name, island, status, coordinator_id, coordinator_name, coaching_note FROM provinces ORDER BY code ASC')
    .all() as Array<{ code: string; name: string; island: string; status: string; coordinator_id: string | null; coordinator_name: string | null; coaching_note: string | null }>;
  const upsertChapter = db.prepare(
    `INSERT INTO regional_chapters (province_code, slug, province_name, island, status, term_label, coordinator_personnel_id, coordinator_name, formation_note, published_members_count, updated_at)
     VALUES (?, ?, ?, ?, ?, '2026–2027', ?, ?, ?, 0, ?)
     ON CONFLICT(province_code) DO UPDATE SET
       province_name = excluded.province_name,
       island = excluded.island`
  );
  for (const prv of existingProvs) {
    const slug = toSlugSafe(prv.name, `provinsi-${prv.code}`);
    const hasOfficialCoord = prv.status === 'aktif' && Boolean(String(prv.coordinator_name || '').trim());
    const chapterStatus = hasOfficialCoord ? 'aktif' : 'belum_terbentuk';
    upsertChapter.run(
      prv.code,
      slug,
      prv.name,
      prv.island,
      chapterStatus,
      hasOfficialCoord ? prv.coordinator_id : null,
      hasOfficialCoord ? prv.coordinator_name : null,
      prv.coaching_note || '',
      migNow
    );
  }

  migStmt.run(40, 'v412_portal_org_partners_api_gateway', migNow);

  // Migration 41: v4.13.0 Full Cross-Module Sync, Google Drive Bulk Doc Metadata, Non-Duta Batch Isolation, & Chat Province Guard
  const hasMigration41 = Boolean(
    db.prepare('SELECT 1 FROM schema_migrations WHERE version = 41 LIMIT 1').get()
  );

  addColumnIfMissing('personnel_documents', 'drive_file_id', 'TEXT');
  addColumnIfMissing('personnel_documents', 'drive_access_status', 'TEXT');
  addColumnIfMissing('personnel_documents', 'drive_checked_at', 'TEXT');

  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_personnel_role_batch
      ON personnel(role_code, batch_id, soft_deleted_at, archived_at);
    CREATE INDEX IF NOT EXISTS idx_pers_docs_status
      ON personnel_documents(verification_status, source_type);
  `);

  // Ensure all 38 Indonesian province chat rooms exist & scrub stale cross-province or alumni/inactive memberships
  const findProvRoom = db.prepare('SELECT id FROM chat_rooms WHERE id = ? LIMIT 1');
  const insProvRoom = db.prepare(
    `INSERT OR IGNORE INTO chat_rooms
     (id, slug, name, description, room_type, room_kind, scope_province_code, is_read_only_for_members, is_private, created_by_id, created_by_name, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'wilayah', 'group', ?, 0, 0, 'system', 'Sistem SATU DPBI', ?, ?)`
  );
  for (const prv of INDONESIA_PROVINCES) {
    const roomId = `room-prov-${prv.code}`;
    if (!findProvRoom.get(roomId)) {
      insProvRoom.run(
        roomId,
        `ruang-wilayah-${prv.code}`,
        `Grup Wilayah · ${prv.name}`,
        `Ruang koordinasi resmi Duta dan Koordinator Wilayah Provinsi ${prv.name}.`,
        prv.code,
        migNow,
        migNow
      );
    }
  }

  db.exec(`
    DELETE FROM chat_room_members
    WHERE room_id LIKE 'room-prov-%'
      AND user_id IN (
        SELECT u.id
        FROM users u
        WHERE u.account_status != 'aktif'
           OR u.role = 'alumni'
           OR u.province_code IS NULL
           OR TRIM(u.province_code) = ''
           OR ('room-prov-' || u.province_code) != chat_room_members.room_id
      );
  `);

  if (!hasMigration41) {
    // Isolate non-Duta structural staff from Duta cohort batch counters while preserving Duta & Alumni cohorts
    db.exec(`
      UPDATE personnel
      SET batch_id = ''
      WHERE role_code NOT IN ('duta', 'alumni')
        AND personnel_status != 'alumni'
        AND COALESCE(batch_id, '') != '';
      UPDATE users
      SET batch_id = NULL
      WHERE role NOT IN ('duta', 'alumni')
        AND batch_id IS NOT NULL;
    `);
  }

  db.prepare(
    `INSERT INTO system_settings (key, value, updated_at) VALUES ('app_version', '4.13.0', ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
  ).run(migNow);

  migStmt.run(41, 'v413_full_integration_sync_rbac_drive_chat_backup', migNow);

  // Migration 42: v5.0.0 Comprehensive Polish — 3-Month Cohorts, LKL 7-Day Obligations, Document Share Links, Program Logos, Pin Expiry, Yayasan Separation, & Multi-Tenant API Hub
  addColumnIfMissing('flagship_programs', 'logo_file_id', 'TEXT');
  addColumnIfMissing('flagship_programs', 'logo_url', 'TEXT');
  addColumnIfMissing('flagship_programs', 'is_archived', 'INTEGER NOT NULL DEFAULT 0');
  addColumnIfMissing('flagship_programs', 'archived_at', 'TEXT');
  addColumnIfMissing('flagship_programs', 'archived_by', 'TEXT');
  addColumnIfMissing('announcements', 'pin_expires_at', 'TEXT');
  addColumnIfMissing('organization_positions', 'governance_layer', "TEXT DEFAULT 'operasional'");
  addColumnIfMissing('api_integrations', 'tenant_id', 'TEXT');
  addColumnIfMissing('api_keys', 'tenant_id', 'TEXT');
  addColumnIfMissing('api_usage_logs', 'tenant_id', 'TEXT');
  addColumnIfMissing('curated_gallery', 'soft_deleted_at', 'TEXT');
  addColumnIfMissing('curated_gallery', 'soft_deleted_by', 'TEXT');
  addColumnIfMissing('curated_gallery', 'soft_deleted_reason', 'TEXT');
  addColumnIfMissing('stored_files', 'soft_deleted_at', 'TEXT');
  addColumnIfMissing('stored_files', 'soft_deleted_by', 'TEXT');
  addColumnIfMissing('stored_files', 'soft_deleted_reason', 'TEXT');

  db.exec(`
    CREATE TABLE IF NOT EXISTS lkl_obligations (
      id TEXT PRIMARY KEY,
      proposal_id TEXT NOT NULL UNIQUE,
      reference_number TEXT NOT NULL,
      activity_title TEXT NOT NULL,
      province_code TEXT,
      organizer_user_id TEXT,
      organizer_personnel_id TEXT,
      activity_completed_at TEXT NOT NULL,
      due_at TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'menunggu',
      lkl_report_id TEXT,
      fulfilled_at TEXT,
      last_reminded_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_lkl_obligations_status ON lkl_obligations(status, due_at);
    CREATE INDEX IF NOT EXISTS idx_lkl_obligations_org ON lkl_obligations(organizer_user_id, province_code);

    CREATE TABLE IF NOT EXISTS document_share_links (
      id TEXT PRIMARY KEY,
      doc_source TEXT NOT NULL DEFAULT 'documents',
      document_id TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      token_prefix TEXT NOT NULL,
      visibility_mode TEXT NOT NULL DEFAULT 'login',
      allowed_roles_json TEXT DEFAULT '[]',
      expires_at TEXT,
      revoked_at TEXT,
      revoked_by TEXT,
      access_count INTEGER NOT NULL DEFAULT 0,
      last_accessed_at TEXT,
      created_by_id TEXT NOT NULL,
      created_by_name TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_doc_share_doc ON document_share_links(doc_source, document_id, revoked_at);

    CREATE TABLE IF NOT EXISTS document_access_logs (
      id TEXT PRIMARY KEY,
      share_link_id TEXT,
      doc_source TEXT NOT NULL,
      document_id TEXT NOT NULL,
      user_id TEXT,
      user_name TEXT,
      user_role TEXT,
      action TEXT NOT NULL,
      outcome TEXT NOT NULL,
      ip_hash TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_doc_access_doc ON document_access_logs(document_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS api_tenants (
      id TEXT PRIMARY KEY,
      slug TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      description TEXT DEFAULT '',
      organization_name TEXT DEFAULT '',
      allowed_domains TEXT DEFAULT '',
      status TEXT NOT NULL DEFAULT 'aktif',
      quota_daily_requests INTEGER NOT NULL DEFAULT 5000,
      quota_storage_mb INTEGER NOT NULL DEFAULT 100,
      config_json TEXT DEFAULT '{}',
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS api_tenant_records (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      collection TEXT NOT NULL,
      external_ref TEXT,
      title TEXT DEFAULT '',
      payload_json TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'aktif',
      created_by_key_id TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_tenant_records_scope ON api_tenant_records(tenant_id, collection, status, updated_at DESC);

    CREATE TABLE IF NOT EXISTS api_tenant_files (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      stored_file_id TEXT NOT NULL,
      original_name TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      checksum_sha256 TEXT NOT NULL,
      visibility TEXT NOT NULL DEFAULT 'private',
      uploaded_by_key_id TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_tenant_files_scope ON api_tenant_files(tenant_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS api_tenant_webhooks (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      name TEXT NOT NULL,
      target_url TEXT NOT NULL,
      events_json TEXT NOT NULL DEFAULT '["record.created"]',
      signing_secret_enc TEXT NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_tenant_webhooks_scope ON api_tenant_webhooks(tenant_id, is_active);

    CREATE TABLE IF NOT EXISTS api_tenant_webhook_logs (
      id TEXT PRIMARY KEY,
      webhook_id TEXT NOT NULL,
      tenant_id TEXT NOT NULL,
      event_name TEXT NOT NULL,
      status_code INTEGER,
      success INTEGER NOT NULL DEFAULT 0,
      latency_ms INTEGER DEFAULT 0,
      response_excerpt TEXT DEFAULT '',
      attempt_count INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_tenant_webhook_logs_scope ON api_tenant_webhook_logs(tenant_id, webhook_id, created_at DESC);
  `);

  // Non-destructive updates for v5.0.0 standards
  db.prepare(
    `UPDATE organization_positions
     SET governance_layer = 'yayasan_pembina'
     WHERE id = 'pos-root-pembina' OR LOWER(title) LIKE '%yayasan%' OR LOWER(level) = 'pembina'`
  ).run();

  db.prepare(
    `UPDATE flagship_programs
     SET is_archived = 1, is_public = 0
     WHERE LOWER(name) LIKE '%program pj%' OR LOWER(slug) = 'program-pj'`
  ).run();

  db.prepare(
    `INSERT OR IGNORE INTO system_settings (key, value, updated_at)
     VALUES ('map_category_colors', '{"aktif":"#0284C7","dalam_pembinaan":"#F59E0B","belum_terbentuk":"#CBD5E1"}', ?)`
  ).run(migNow);

  db.prepare(
    `UPDATE system_settings SET value = '3', updated_at = ?
     WHERE key = 'default_batch_duration_months' AND value = '4'`
  ).run(migNow);

  db.prepare(
    `INSERT INTO system_settings (key, value, updated_at) VALUES ('app_version', '5.0.0', ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
  ).run(migNow);

  migStmt.run(42, 'v500_glassmorphism_multitenant_lkl_docs_calendar', migNow);

  // Migration 43: v5.0.1 Revoke, Reissue Lineage, Two-Stage Deletion Retention & Public Verification Tombstones
  addColumnIfMissing('official_documents', 'reissued_from_id', 'TEXT');
  addColumnIfMissing('official_documents', 'reissued_from_number', 'TEXT');
  addColumnIfMissing('official_documents', 'replaced_by_id', 'TEXT');
  addColumnIfMissing('official_documents', 'replaced_by_number', 'TEXT');
  addColumnIfMissing('official_documents', 'replaced_by_verification_id', 'TEXT');
  addColumnIfMissing('official_documents', 'deleted_retention_until', 'TEXT');
  addColumnIfMissing('official_documents', 'deleted_by_name', 'TEXT');

  db.exec(`
    CREATE TABLE IF NOT EXISTS deleted_document_tombstones (
      id TEXT PRIMARY KEY,
      document_id TEXT NOT NULL UNIQUE,
      verification_id TEXT NOT NULL,
      document_number TEXT,
      document_kind TEXT,
      title TEXT,
      file_sha256 TEXT,
      delete_stage TEXT NOT NULL DEFAULT 'soft',
      deleted_reason TEXT NOT NULL DEFAULT '',
      deleted_by_id TEXT,
      deleted_by_name TEXT,
      deleted_at TEXT NOT NULL,
      retention_until TEXT,
      restored_at TEXT,
      restored_by TEXT,
      purged_at TEXT,
      purged_by_id TEXT,
      purged_by_name TEXT,
      purged_reason TEXT,
      metadata_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_deleted_tomb_vid ON deleted_document_tombstones(verification_id);
    CREATE INDEX IF NOT EXISTS idx_deleted_tomb_num ON deleted_document_tombstones(document_number);
    CREATE INDEX IF NOT EXISTS idx_deleted_tomb_sha ON deleted_document_tombstones(file_sha256);
    CREATE INDEX IF NOT EXISTS idx_deleted_tomb_stage ON deleted_document_tombstones(delete_stage, updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_official_docs_reissued ON official_documents(reissued_from_id, replaced_by_id);
  `);

  migStmt.run(43, 'v501_doc_revoke_reissue_delete_tombstones', migNow);

  // Migration 44: v510 Central Digital Infrastructure (Registry, Granular Keys, DBaaS, Storage, Email, Queues, Import/Export, Selection, Incidents)
  addColumnIfMissing('api_tenants', 'owner_name', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing('api_tenants', 'org_unit', "TEXT NOT NULL DEFAULT 'Sekretariat Nasional'");
  addColumnIfMissing('api_tenants', 'primary_domain', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing('api_tenants', 'frontend_url', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing('api_tenants', 'callback_url', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing('api_tenants', 'logo_file_id', 'TEXT');
  addColumnIfMissing('api_tenants', 'approval_status', "TEXT NOT NULL DEFAULT 'aktif'");
  addColumnIfMissing('api_tenants', 'approval_notes', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing('api_tenants', 'production_approved_by', 'TEXT');
  addColumnIfMissing('api_tenants', 'production_approved_at', 'TEXT');
  addColumnIfMissing('api_tenants', 'integration_version', "TEXT NOT NULL DEFAULT 'v1'");
  addColumnIfMissing('api_tenants', 'last_active_at', 'TEXT');
  addColumnIfMissing('api_tenants', 'data_classification', "TEXT NOT NULL DEFAULT 'internal'");
  addColumnIfMissing('api_tenants', 'retention_days', 'INTEGER NOT NULL DEFAULT 365');
  addColumnIfMissing('api_tenants', 'environment', "TEXT NOT NULL DEFAULT 'production'");
  addColumnIfMissing('api_tenants', 'model_mode', "TEXT NOT NULL DEFAULT 'model_a_shared'");
  addColumnIfMissing('api_tenants', 'deployment_notes', "TEXT NOT NULL DEFAULT ''");

  addColumnIfMissing('api_keys', 'key_type', "TEXT NOT NULL DEFAULT 'server_secret'");
  addColumnIfMissing('api_keys', 'ip_allowlist_json', "TEXT NOT NULL DEFAULT '[]'");
  addColumnIfMissing('api_keys', 'owner_name', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing('api_keys', 'description', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing('api_keys', 'origin_policy', "TEXT NOT NULL DEFAULT 'strict'");
  addColumnIfMissing('api_keys', 'last_rotated_at', 'TEXT');
  addColumnIfMissing('api_keys', 'revoked_at', 'TEXT');
  addColumnIfMissing('api_keys', 'revoked_by', 'TEXT');
  addColumnIfMissing('api_keys', 'revoke_reason', "TEXT NOT NULL DEFAULT ''");

  db.exec(`
    CREATE TABLE IF NOT EXISTS platform_db_spaces (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL UNIQUE,
      space_slug TEXT NOT NULL UNIQUE,
      display_name TEXT NOT NULL,
      quota_rows INTEGER NOT NULL DEFAULT 50000,
      quota_tables INTEGER NOT NULL DEFAULT 30,
      read_only INTEGER NOT NULL DEFAULT 0,
      description TEXT NOT NULL DEFAULT '',
      created_by TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS platform_db_tables (
      id TEXT PRIMARY KEY,
      space_id TEXT NOT NULL,
      tenant_id TEXT NOT NULL,
      table_name TEXT NOT NULL,
      display_name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      schema_columns_json TEXT NOT NULL DEFAULT '[]',
      relations_json TEXT NOT NULL DEFAULT '[]',
      indexes_json TEXT NOT NULL DEFAULT '[]',
      allow_public_read INTEGER NOT NULL DEFAULT 0,
      row_level_policy TEXT NOT NULL DEFAULT 'tenant_strict',
      is_locked INTEGER NOT NULL DEFAULT 0,
      created_by TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(tenant_id, table_name)
    );
    CREATE INDEX IF NOT EXISTS idx_pdb_tables_tenant ON platform_db_tables(tenant_id, table_name);

    CREATE TABLE IF NOT EXISTS platform_db_rows (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      table_id TEXT NOT NULL,
      table_name TEXT NOT NULL,
      external_ref TEXT,
      data_json TEXT NOT NULL DEFAULT '{}',
      version INTEGER NOT NULL DEFAULT 1,
      status TEXT NOT NULL DEFAULT 'aktif',
      created_by_key_id TEXT,
      updated_by_key_id TEXT,
      soft_deleted_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_pdb_rows_scope ON platform_db_rows(tenant_id, table_name, status, updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_pdb_rows_extref ON platform_db_rows(tenant_id, table_name, external_ref);

    CREATE TABLE IF NOT EXISTS platform_storage_buckets (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      bucket_slug TEXT NOT NULL,
      display_name TEXT NOT NULL,
      visibility TEXT NOT NULL DEFAULT 'private',
      adapter_mode TEXT NOT NULL DEFAULT 'local_private',
      max_file_size_bytes INTEGER NOT NULL DEFAULT 10485760,
      allowed_mime_csv TEXT NOT NULL DEFAULT 'image/png,image/jpeg,image/webp,application/pdf,text/csv,application/json',
      retention_days INTEGER NOT NULL DEFAULT 365,
      versioning_enabled INTEGER NOT NULL DEFAULT 1,
      created_by TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(tenant_id, bucket_slug)
    );
    CREATE INDEX IF NOT EXISTS idx_pst_buckets_tenant ON platform_storage_buckets(tenant_id, bucket_slug);

    CREATE TABLE IF NOT EXISTS platform_storage_objects (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      bucket_id TEXT NOT NULL,
      bucket_slug TEXT NOT NULL,
      folder_path TEXT NOT NULL DEFAULT '/',
      object_key TEXT NOT NULL,
      file_name TEXT NOT NULL,
      stored_file_id TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size_bytes INTEGER NOT NULL DEFAULT 0,
      checksum_sha256 TEXT NOT NULL,
      visibility TEXT NOT NULL DEFAULT 'private',
      current_version INTEGER NOT NULL DEFAULT 1,
      reference_count INTEGER NOT NULL DEFAULT 0,
      referenced_by_json TEXT NOT NULL DEFAULT '[]',
      metadata_json TEXT NOT NULL DEFAULT '{}',
      uploaded_by_key_id TEXT,
      uploaded_by_user TEXT,
      soft_deleted_at TEXT,
      expires_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(tenant_id, bucket_slug, object_key)
    );
    CREATE INDEX IF NOT EXISTS idx_pst_obj_scope ON platform_storage_objects(tenant_id, bucket_slug, soft_deleted_at, updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_pst_obj_sha ON platform_storage_objects(tenant_id, checksum_sha256);

    CREATE TABLE IF NOT EXISTS platform_storage_versions (
      id TEXT PRIMARY KEY,
      object_id TEXT NOT NULL,
      tenant_id TEXT NOT NULL,
      version_number INTEGER NOT NULL,
      stored_file_id TEXT NOT NULL,
      size_bytes INTEGER NOT NULL DEFAULT 0,
      checksum_sha256 TEXT NOT NULL,
      change_note TEXT NOT NULL DEFAULT '',
      created_by TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_pst_ver_obj ON platform_storage_versions(object_id, version_number DESC);

    CREATE TABLE IF NOT EXISTS platform_signed_urls (
      id TEXT PRIMARY KEY,
      token_hash TEXT NOT NULL UNIQUE,
      object_id TEXT NOT NULL,
      tenant_id TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      max_uses INTEGER NOT NULL DEFAULT 0,
      use_count INTEGER NOT NULL DEFAULT 0,
      revoked_at TEXT,
      created_by TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_pst_signed_exp ON platform_signed_urls(expires_at);

    CREATE TABLE IF NOT EXISTS email_suppression_list (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      reason TEXT NOT NULL DEFAULT 'unsubscribed',
      source_tenant_id TEXT,
      notes TEXT NOT NULL DEFAULT '',
      created_by TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS platform_email_dispatches (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      key_id TEXT,
      idempotency_key TEXT,
      recipient_email TEXT NOT NULL,
      recipient_name TEXT NOT NULL DEFAULT '',
      template_key TEXT,
      subject TEXT NOT NULL,
      body_text TEXT NOT NULL,
      body_html TEXT,
      variables_json TEXT NOT NULL DEFAULT '{}',
      email_kind TEXT NOT NULL DEFAULT 'transactional',
      status TEXT NOT NULL DEFAULT 'Queued',
      provider_mode TEXT NOT NULL DEFAULT 'sandbox_outbox',
      provider_message_id TEXT,
      attempts INTEGER NOT NULL DEFAULT 0,
      max_attempts INTEGER NOT NULL DEFAULT 3,
      next_retry_at TEXT,
      last_error TEXT,
      sent_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(tenant_id, idempotency_key)
    );
    CREATE INDEX IF NOT EXISTS idx_pemail_tenant ON platform_email_dispatches(tenant_id, status, created_at DESC);

    CREATE TABLE IF NOT EXISTS platform_jobs (
      id TEXT PRIMARY KEY,
      tenant_id TEXT,
      job_type TEXT NOT NULL,
      priority INTEGER NOT NULL DEFAULT 5,
      idempotency_key TEXT,
      payload_json TEXT NOT NULL DEFAULT '{}',
      result_json TEXT NOT NULL DEFAULT '{}',
      status TEXT NOT NULL DEFAULT 'pending',
      progress_pct INTEGER NOT NULL DEFAULT 0,
      attempts INTEGER NOT NULL DEFAULT 0,
      max_attempts INTEGER NOT NULL DEFAULT 3,
      next_run_at TEXT NOT NULL,
      started_at TEXT,
      completed_at TEXT,
      dead_lettered_at TEXT,
      last_error TEXT,
      created_by TEXT NOT NULL DEFAULT 'system',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_pjobs_due ON platform_jobs(status, next_run_at, priority);
    CREATE INDEX IF NOT EXISTS idx_pjobs_tenant ON platform_jobs(tenant_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS platform_import_jobs (
      id TEXT PRIMARY KEY,
      tenant_id TEXT,
      target_kind TEXT NOT NULL,
      target_table TEXT,
      source_format TEXT NOT NULL,
      file_name TEXT NOT NULL,
      stored_file_id TEXT,
      mapping_json TEXT NOT NULL DEFAULT '{}',
      preview_rows_json TEXT NOT NULL DEFAULT '[]',
      validation_report_json TEXT NOT NULL DEFAULT '{}',
      total_rows INTEGER NOT NULL DEFAULT 0,
      valid_rows INTEGER NOT NULL DEFAULT 0,
      duplicate_rows INTEGER NOT NULL DEFAULT 0,
      error_rows INTEGER NOT NULL DEFAULT 0,
      committed_rows INTEGER NOT NULL DEFAULT 0,
      created_ids_json TEXT NOT NULL DEFAULT '[]',
      status TEXT NOT NULL DEFAULT 'staged',
      dry_run_ok INTEGER NOT NULL DEFAULT 0,
      created_by TEXT NOT NULL DEFAULT '',
      committed_by TEXT,
      rolled_back_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS platform_export_jobs (
      id TEXT PRIMARY KEY,
      tenant_id TEXT,
      source_kind TEXT NOT NULL,
      export_format TEXT NOT NULL,
      filters_json TEXT NOT NULL DEFAULT '{}',
      selected_columns_json TEXT NOT NULL DEFAULT '[]',
      row_count INTEGER NOT NULL DEFAULT 0,
      stored_file_id TEXT,
      download_token_hash TEXT,
      expires_at TEXT,
      status TEXT NOT NULL DEFAULT 'pending',
      error_message TEXT,
      created_by TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS platform_webhook_inbound_logs (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      tenant_slug TEXT NOT NULL,
      event_name TEXT NOT NULL,
      delivery_id TEXT NOT NULL,
      signature_valid INTEGER NOT NULL DEFAULT 0,
      timestamp_header TEXT,
      payload_sha256 TEXT NOT NULL,
      payload_json TEXT NOT NULL DEFAULT '{}',
      processing_status TEXT NOT NULL DEFAULT 'accepted',
      error_message TEXT,
      created_at TEXT NOT NULL,
      UNIQUE(tenant_id, delivery_id)
    );

    CREATE TABLE IF NOT EXISTS selection_batches (
      id TEXT PRIMARY KEY,
      batch_id TEXT,
      code TEXT NOT NULL UNIQUE,
      title TEXT NOT NULL,
      year INTEGER NOT NULL,
      registration_state TEXT NOT NULL DEFAULT 'upcoming',
      current_stage TEXT NOT NULL DEFAULT 'pendaftaran',
      timezone TEXT NOT NULL DEFAULT 'Asia/Jakarta',
      rubric_json TEXT NOT NULL DEFAULT '{}',
      passing_grade REAL NOT NULL DEFAULT 75.0,
      closed_reason TEXT NOT NULL DEFAULT '',
      public_banner_note TEXT NOT NULL DEFAULT '',
      is_published INTEGER NOT NULL DEFAULT 1,
      updated_by TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS selection_schedules (
      id TEXT PRIMARY KEY,
      selection_batch_id TEXT NOT NULL,
      stage_key TEXT NOT NULL,
      stage_label TEXT NOT NULL,
      starts_at TEXT NOT NULL,
      ends_at TEXT NOT NULL,
      announcement_at TEXT,
      extension_note TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'terjadwal',
      revision_no INTEGER NOT NULL DEFAULT 1,
      updated_by TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(selection_batch_id, stage_key)
    );

    CREATE TABLE IF NOT EXISTS selection_participants (
      id TEXT PRIMARY KEY,
      selection_batch_id TEXT NOT NULL,
      external_application_id TEXT NOT NULL,
      external_participant_id TEXT NOT NULL,
      registration_number TEXT NOT NULL,
      full_name TEXT NOT NULL,
      email TEXT NOT NULL,
      province_code TEXT,
      regency TEXT NOT NULL DEFAULT '',
      school_name TEXT NOT NULL DEFAULT '',
      current_stage TEXT NOT NULL DEFAULT 'administrasi',
      final_score REAL,
      rank_position INTEGER,
      final_status TEXT NOT NULL DEFAULT 'proses',
      conflict_flag INTEGER NOT NULL DEFAULT 0,
      conflict_reason TEXT NOT NULL DEFAULT '',
      approval_status TEXT NOT NULL DEFAULT 'menunggu',
      approved_by TEXT,
      approved_at TEXT,
      synced_personnel_id TEXT,
      synced_at TEXT,
      source_tenant_id TEXT,
      metadata_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(selection_batch_id, external_application_id)
    );
    CREATE INDEX IF NOT EXISTS idx_sel_part_batch ON selection_participants(selection_batch_id, final_status, approval_status);

    CREATE TABLE IF NOT EXISTS selection_stage_results (
      id TEXT PRIMARY KEY,
      selection_batch_id TEXT NOT NULL,
      participant_id TEXT NOT NULL,
      stage_key TEXT NOT NULL,
      stage_status TEXT NOT NULL DEFAULT 'belum_dinilai',
      score REAL NOT NULL DEFAULT 0,
      rubric_breakdown_json TEXT NOT NULL DEFAULT '{}',
      notes TEXT NOT NULL DEFAULT '',
      evaluator_name TEXT NOT NULL DEFAULT '',
      source_system TEXT NOT NULL DEFAULT 'portal_seleksi',
      evidence_ref TEXT NOT NULL DEFAULT '',
      result_version INTEGER NOT NULL DEFAULT 1,
      processed_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(participant_id, stage_key, result_version)
    );
    CREATE INDEX IF NOT EXISTS idx_sel_res_part ON selection_stage_results(participant_id, stage_key, result_version DESC);

    CREATE TABLE IF NOT EXISTS selection_announcements (
      id TEXT PRIMARY KEY,
      selection_batch_id TEXT,
      category TEXT NOT NULL DEFAULT 'publik',
      stage_key TEXT,
      target_participant_id TEXT,
      title TEXT NOT NULL,
      summary TEXT NOT NULL DEFAULT '',
      body TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'draft',
      is_pinned INTEGER NOT NULL DEFAULT 0,
      scheduled_at TEXT,
      published_at TEXT,
      expires_at TEXT,
      revision_no INTEGER NOT NULL DEFAULT 1,
      attachment_file_id TEXT,
      created_by TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS selection_sync_logs (
      id TEXT PRIMARY KEY,
      selection_batch_id TEXT NOT NULL,
      announcement_id TEXT,
      participant_id TEXT NOT NULL,
      personnel_id TEXT,
      sync_status TEXT NOT NULL,
      error_message TEXT,
      synced_by TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS platform_incidents (
      id TEXT PRIMARY KEY,
      incident_code TEXT NOT NULL UNIQUE,
      severity TEXT NOT NULL DEFAULT 'sedang',
      affected_service TEXT NOT NULL,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      action_taken TEXT NOT NULL DEFAULT '',
      root_cause TEXT NOT NULL DEFAULT '',
      follow_up TEXT NOT NULL DEFAULT '',
      owner_name TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'Investigating',
      started_at TEXT NOT NULL,
      detected_at TEXT NOT NULL,
      resolved_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS platform_alert_rules (
      id TEXT PRIMARY KEY,
      rule_key TEXT NOT NULL UNIQUE,
      title TEXT NOT NULL,
      metric_key TEXT NOT NULL,
      threshold_value REAL NOT NULL,
      severity TEXT NOT NULL DEFAULT 'sedang',
      enabled INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS platform_alerts (
      id TEXT PRIMARY KEY,
      rule_key TEXT NOT NULL,
      tenant_id TEXT,
      severity TEXT NOT NULL,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      metric_value REAL,
      status TEXT NOT NULL DEFAULT 'open',
      acknowledged_by TEXT,
      acknowledged_at TEXT,
      created_at TEXT NOT NULL
    );
  `);

  migStmt.run(44, 'v510_central_platform_dbaas_storage_selection_reliability', migNow);
}

export function rollbackMigration40(db: DatabaseSync): void {
  db.exec(`
    DROP TABLE IF EXISTS api_audit_logs;
    DROP TABLE IF EXISTS api_usage_logs;
    DROP TABLE IF EXISTS api_key_scopes;
    DROP TABLE IF EXISTS api_keys;
    DROP TABLE IF EXISTS api_integrations;
    DROP TABLE IF EXISTS partner_revisions;
    DROP TABLE IF EXISTS partner_submissions;
    DROP TABLE IF EXISTS partner_agreements;
    DROP TABLE IF EXISTS partners_directory;
    DROP TABLE IF EXISTS partner_categories;
    DROP TABLE IF EXISTS regional_board_revisions;
    DROP TABLE IF EXISTS regional_board_submissions;
    DROP TABLE IF EXISTS regional_board_members;
    DROP TABLE IF EXISTS regional_chapters;
    DROP TABLE IF EXISTS organization_terms;
    DROP TABLE IF EXISTS organization_units;
  `);
  db.prepare('DELETE FROM schema_migrations WHERE version = 40').run();
}

export function rollbackMigration41(db: DatabaseSync): void {
  db.exec(`
    DROP INDEX IF EXISTS idx_personnel_role_batch;
    DROP INDEX IF EXISTS idx_pers_docs_status;
  `);
  db.prepare("UPDATE system_settings SET value = '4.12.0' WHERE key = 'app_version'").run();
  db.prepare('DELETE FROM schema_migrations WHERE version = 41').run();
}

export function rollbackMigration42(db: DatabaseSync): void {
  db.exec(`
    DROP TABLE IF EXISTS api_tenant_webhook_logs;
    DROP TABLE IF EXISTS api_tenant_webhooks;
    DROP TABLE IF EXISTS api_tenant_files;
    DROP TABLE IF EXISTS api_tenant_records;
    DROP TABLE IF EXISTS api_tenants;
    DROP TABLE IF EXISTS document_access_logs;
    DROP TABLE IF EXISTS document_share_links;
    DROP TABLE IF EXISTS lkl_obligations;
    DROP INDEX IF EXISTS idx_lkl_obligations_status;
    DROP INDEX IF EXISTS idx_lkl_obligations_org;
    DROP INDEX IF EXISTS idx_doc_share_doc;
    DROP INDEX IF EXISTS idx_doc_access_doc;
    DROP INDEX IF EXISTS idx_tenant_records_scope;
    DROP INDEX IF EXISTS idx_tenant_files_scope;
    DROP INDEX IF EXISTS idx_tenant_webhooks_scope;
    DROP INDEX IF EXISTS idx_tenant_webhook_logs_scope;
  `);
  db.prepare("UPDATE system_settings SET value = '4.13.0' WHERE key = 'app_version'").run();
  db.prepare('DELETE FROM schema_migrations WHERE version = 42').run();
}

export function rollbackMigration43(db: DatabaseSync): void {
  db.exec(`
    DROP INDEX IF EXISTS idx_deleted_tomb_vid;
    DROP INDEX IF EXISTS idx_deleted_tomb_num;
    DROP INDEX IF EXISTS idx_deleted_tomb_sha;
    DROP INDEX IF EXISTS idx_deleted_tomb_stage;
    DROP INDEX IF EXISTS idx_official_docs_reissued;
    DROP TABLE IF EXISTS deleted_document_tombstones;
  `);
  db.prepare('DELETE FROM schema_migrations WHERE version = 43').run();
}

export function rollbackMigration44(db: DatabaseSync): void {
  db.exec(`
    DROP TABLE IF EXISTS platform_alerts;
    DROP TABLE IF EXISTS platform_alert_rules;
    DROP TABLE IF EXISTS platform_incidents;
    DROP TABLE IF EXISTS selection_sync_logs;
    DROP TABLE IF EXISTS selection_announcements;
    DROP TABLE IF EXISTS selection_stage_results;
    DROP TABLE IF EXISTS selection_participants;
    DROP TABLE IF EXISTS selection_schedules;
    DROP TABLE IF EXISTS selection_batches;
    DROP TABLE IF EXISTS platform_webhook_inbound_logs;
    DROP TABLE IF EXISTS platform_export_jobs;
    DROP TABLE IF EXISTS platform_import_jobs;
    DROP TABLE IF EXISTS platform_jobs;
    DROP TABLE IF EXISTS platform_email_dispatches;
    DROP TABLE IF EXISTS email_suppression_list;
    DROP TABLE IF EXISTS platform_signed_urls;
    DROP TABLE IF EXISTS platform_storage_versions;
    DROP TABLE IF EXISTS platform_storage_objects;
    DROP TABLE IF EXISTS platform_storage_buckets;
    DROP TABLE IF EXISTS platform_db_rows;
    DROP TABLE IF EXISTS platform_db_tables;
    DROP TABLE IF EXISTS platform_db_spaces;
  `);
  db.prepare('DELETE FROM schema_migrations WHERE version = 44').run();
}

export function createWalSafeSqliteSnapshot(db: DatabaseSync, destFilePath: string): void {
  const escaped = destFilePath.replace(/'/g, "''");
  if (fs.existsSync(destFilePath)) {
    fs.unlinkSync(destFilePath);
  }
  db.exec(`VACUUM INTO '${escaped}';`);
}

export function verifySqliteSnapshotIntegrity(snapshotPath: string): {
  ok: boolean;
  integrityCheck: string;
  foreignKeyViolations: number;
} {
  const checkDb = new DatabaseSync(snapshotPath, { readOnly: true });
  try {
    const integ = checkDb.prepare('PRAGMA integrity_check').get() as { integrity_check?: string } | undefined;
    const fkRows = checkDb.prepare('PRAGMA foreign_key_check').all() as unknown[];
    const integrityCheck = String(integ?.integrity_check || 'unknown');
    return {
      ok: integrityCheck.toLowerCase() === 'ok' && fkRows.length === 0,
      integrityCheck,
      foreignKeyViolations: fkRows.length,
    };
  } finally {
    checkDb.close();
  }
}

export function cleanupSqliteSidecarFiles(dbPath: string): void {
  for (const suffix of ['-wal', '-shm']) {
    const sidecar = `${dbPath}${suffix}`;
    if (fs.existsSync(sidecar)) {
      fs.unlinkSync(sidecar);
    }
  }
}

export function nextReferenceNumber(
  db: DatabaseSync,
  category: 'PROP' | 'LKL' | 'LKW' | 'AKUN' | 'DOC' | 'TGS' | 'ADU' | 'INS' | 'PERS' | 'HND' | 'SURAT' | 'PROG' | 'TIKET' | 'DUTA' | 'MTR',
  year: number = new Date().getFullYear()
): string {
  db.exec('SAVEPOINT next_ref_sp;');
  try {
    const existing = db
      .prepare('SELECT last_seq FROM reference_sequences WHERE category = ? AND year = ?')
      .get(category, year) as { last_seq: number } | undefined;
    const nextSeq = existing ? existing.last_seq + 1 : 1;
    if (existing) {
      db.prepare('UPDATE reference_sequences SET last_seq = ? WHERE category = ? AND year = ?').run(
        nextSeq,
        category,
        year
      );
    } else {
      db.prepare('INSERT INTO reference_sequences (category, year, last_seq) VALUES (?, ?, ?)').run(
        category,
        year,
        nextSeq
      );
    }
    db.exec('RELEASE SAVEPOINT next_ref_sp;');
    if (category === 'DUTA') {
      return `DPBI-${year}-${String(nextSeq).padStart(4, '0')}`;
    }
    if (category === 'MTR') {
      return `MTR-REG-${year}-${String(nextSeq).padStart(4, '0')}`;
    }
    return `DPBI/${category}/${year}/${String(nextSeq).padStart(4, '0')}`;
  } catch (err) {
    db.exec('ROLLBACK TO SAVEPOINT next_ref_sp;');
    db.exec('RELEASE SAVEPOINT next_ref_sp;');
    throw err;
  }
}

/**
 * Assigns a cryptographically random, collision-checked member code with clear distinction
 * between Duta/Alumni (DPBI-YYYY-XXXXXXXX) and Pengurus/Staf (STAF-YYYY-XXXXXXXX).
 * Legacy DPBI-YYYY-XXXX and STAF-... records remain untouched and immutable.
 */
export function assignPersonnelMemberCode(
  db: DatabaseSync,
  roleCode: string,
  _refNo: string,
  year: number = new Date().getFullYear()
): string {
  return generateCsprngMemberCode(roleCode, year, (candidate) => {
    const exists = db.prepare('SELECT id FROM personnel WHERE member_number = ?').get(candidate);
    return Boolean(exists);
  });
}

export function slugifyAnnouncementTitle(raw: string): string {
  const cleaned = String(raw || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 72);
  return cleaned || 'pengumuman-resmi';
}

export function ensureUniqueAnnouncementSlug(db: DatabaseSync, rawTitleOrSlug: string, excludeId?: string): string {
  const base = slugifyAnnouncementTitle(rawTitleOrSlug);
  let candidate = base;
  for (let i = 0; i < 40; i += 1) {
    const existing = excludeId
      ? (db.prepare('SELECT id FROM announcements WHERE slug = ? AND id != ?').get(candidate, excludeId) as { id: string } | undefined)
      : (db.prepare('SELECT id FROM announcements WHERE slug = ?').get(candidate) as { id: string } | undefined);
    if (!existing) return candidate;
    candidate = `${base}-${i + 2}`;
  }
  return `${base}-${crypto.randomBytes(2).toString('hex')}`;
}
