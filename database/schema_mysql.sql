-- ============================================================================
-- SATU DPBI — Skema Basis Data Relasional MySQL / MariaDB (cPanel Ready)
-- Sistem Administrasi Terpadu Utama Duta Pelajar Berbudaya Indonesia
-- Engine: InnoDB | Charset: utf8mb4_unicode_ci
-- ============================================================================

SET NAMES utf8mb4;
SET FOREIGN_KEY_CHECKS = 0;

CREATE TABLE IF NOT EXISTS `users` (
  `id` VARCHAR(64) NOT NULL,
  `email` VARCHAR(191) NOT NULL,
  `password_hash` VARCHAR(255) NOT NULL,
  `full_name` VARCHAR(191) NOT NULL,
  `role` VARCHAR(48) NOT NULL,
  `bidang` VARCHAR(120) NULL,
  `province_code` VARCHAR(16) NULL,
  `batch_id` VARCHAR(64) NULL,
  `personnel_id` VARCHAR(64) NULL,
  `account_status` VARCHAR(32) NOT NULL DEFAULT 'aktif',
  `alumni_access_expires_at` VARCHAR(40) NULL,
  `notification_prefs_json` LONGTEXT NULL,
  `is_demo` TINYINT(1) NOT NULL DEFAULT 0,
  `last_login_at` VARCHAR(40) NULL,
  `created_at` VARCHAR(40) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_users_email` (`email`),
  KEY `idx_users_role` (`role`),
  KEY `idx_users_province` (`province_code`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `sessions` (
  `id` VARCHAR(64) NOT NULL,
  `user_id` VARCHAR(64) NOT NULL,
  `token_hash` VARCHAR(128) NOT NULL,
  `device_label` VARCHAR(191) NOT NULL,
  `ip_address` VARCHAR(64) NOT NULL,
  `expires_at` VARCHAR(40) NOT NULL,
  `created_at` VARCHAR(40) NOT NULL,
  `last_seen_at` VARCHAR(40) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_sessions_token_hash` (`token_hash`),
  KEY `idx_sessions_user` (`user_id`),
  CONSTRAINT `fk_sessions_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `invitations` (
  `id` VARCHAR(64) NOT NULL,
  `email` VARCHAR(191) NOT NULL,
  `full_name` VARCHAR(191) NOT NULL,
  `role` VARCHAR(48) NOT NULL,
  `province_code` VARCHAR(16) NULL,
  `batch_id` VARCHAR(64) NULL,
  `token_hash` VARCHAR(128) NOT NULL,
  `expires_at` VARCHAR(40) NOT NULL,
  `used_at` VARCHAR(40) NULL,
  `created_by` VARCHAR(191) NOT NULL,
  `created_at` VARCHAR(40) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_invitations_token_hash` (`token_hash`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `password_resets` (
  `id` VARCHAR(64) NOT NULL,
  `user_id` VARCHAR(64) NOT NULL,
  `token_hash` VARCHAR(128) NOT NULL,
  `expires_at` VARCHAR(40) NOT NULL,
  `used_at` VARCHAR(40) NULL,
  `created_at` VARCHAR(40) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_password_resets_token` (`token_hash`),
  CONSTRAINT `fk_password_resets_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `reference_sequences` (
  `category` VARCHAR(16) NOT NULL,
  `year` INT NOT NULL,
  `last_seq` INT NOT NULL DEFAULT 0,
  PRIMARY KEY (`category`, `year`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `provinces` (
  `code` VARCHAR(16) NOT NULL,
  `name` VARCHAR(120) NOT NULL,
  `island` VARCHAR(64) NOT NULL,
  `status` VARCHAR(32) NOT NULL DEFAULT 'belum_terbentuk',
  `coordinator_id` VARCHAR(64) NULL,
  `coordinator_name` VARCHAR(191) NULL,
  `coaching_note` TEXT NULL,
  `logo_file_id` VARCHAR(64) NULL,
  `description` TEXT NULL,
  `min_lat` DOUBLE NOT NULL,
  `max_lat` DOUBLE NOT NULL,
  `min_lng` DOUBLE NOT NULL,
  `max_lng` DOUBLE NOT NULL,
  `center_lat` DOUBLE NOT NULL,
  `center_lng` DOUBLE NOT NULL,
  PRIMARY KEY (`code`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `batches` (
  `id` VARCHAR(64) NOT NULL,
  `batch_number` INT NOT NULL,
  `name` VARCHAR(120) NOT NULL,
  `opened_at` VARCHAR(40) NOT NULL,
  `closed_at` VARCHAR(40) NOT NULL,
  `briefing_at` VARCHAR(40) NOT NULL,
  `term_starts_at` VARCHAR(40) NOT NULL,
  `term_ends_at` VARCHAR(40) NOT NULL,
  `duration_months` INT NOT NULL DEFAULT 4,
  `status` VARCHAR(32) NOT NULL DEFAULT 'perencanaan',
  `created_at` VARCHAR(40) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_batches_number` (`batch_number`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `personnel` (
  `id` VARCHAR(64) NOT NULL,
  `member_number` VARCHAR(64) NOT NULL,
  `reference_number` VARCHAR(64) NOT NULL,
  `user_id` VARCHAR(64) NULL,
  `full_name` VARCHAR(191) NOT NULL,
  `nickname` VARCHAR(120) NOT NULL DEFAULT '',
  `birth_place` VARCHAR(120) NOT NULL DEFAULT '',
  `birth_date` VARCHAR(32) NOT NULL DEFAULT '',
  `gender` VARCHAR(32) NOT NULL DEFAULT '',
  `email` VARCHAR(191) NOT NULL,
  `phone` VARCHAR(48) NOT NULL DEFAULT '',
  `alt_contact` VARCHAR(120) NULL,
  `province_code` VARCHAR(16) NOT NULL,
  `assignment_province_code` VARCHAR(16) NULL,
  `regency_code` VARCHAR(16) NULL,
  `regency` VARCHAR(120) NOT NULL DEFAULT '',
  `district` VARCHAR(120) NOT NULL DEFAULT '',
  `village` VARCHAR(120) NOT NULL DEFAULT '',
  `postal_code` VARCHAR(16) NOT NULL DEFAULT '',
  `full_address` TEXT NOT NULL,
  `school_name` VARCHAR(191) NOT NULL DEFAULT '',
  `education_level` VARCHAR(64) NOT NULL DEFAULT 'SMA/SMK/MA',
  `grade_class` VARCHAR(32) NOT NULL DEFAULT '',
  `major` VARCHAR(120) NOT NULL DEFAULT '',
  `npsn` VARCHAR(32) NOT NULL DEFAULT '',
  `nisn` VARCHAR(32) NOT NULL DEFAULT '',
  `entry_year` INT NOT NULL DEFAULT 2024,
  `expected_grad_year` INT NOT NULL DEFAULT 2027,
  `school_address` TEXT NOT NULL,
  `school_regency` VARCHAR(120) NOT NULL DEFAULT '',
  `school_province` VARCHAR(120) NOT NULL DEFAULT '',
  `batch_id` VARCHAR(64) NOT NULL,
  `position_title` VARCHAR(120) NOT NULL DEFAULT 'Duta Pelajar Berbudaya',
  `bidang` VARCHAR(120) NOT NULL DEFAULT 'Kebudayaan',
  `role_code` VARCHAR(48) NOT NULL DEFAULT 'duta',
  `appointed_at` VARCHAR(32) NOT NULL DEFAULT '',
  `term_starts_at` VARCHAR(32) NOT NULL DEFAULT '',
  `term_ends_at` VARCHAR(32) NOT NULL DEFAULT '',
  `personnel_status` VARCHAR(32) NOT NULL DEFAULT 'aktif',
  `verification_status` VARCHAR(32) NOT NULL DEFAULT 'menunggu_verifikasi',
  `verification_note` TEXT NULL,
  `cultural_interests` TEXT NOT NULL,
  `activity_interests` TEXT NOT NULL,
  `org_experience` TEXT NOT NULL,
  `skills` TEXT NOT NULL,
  `guardian_name` VARCHAR(191) NOT NULL DEFAULT '',
  `guardian_relation` VARCHAR(64) NOT NULL DEFAULT '',
  `guardian_phone` VARCHAR(48) NOT NULL DEFAULT '',
  `docs_checklist_json` LONGTEXT NOT NULL,
  `avatar_file_id` VARCHAR(64) NULL,
  `created_at` VARCHAR(40) NOT NULL,
  `updated_at` VARCHAR(40) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_personnel_member_number` (`member_number`),
  UNIQUE KEY `uq_personnel_ref` (`reference_number`),
  KEY `idx_personnel_province` (`province_code`),
  KEY `idx_personnel_batch` (`batch_id`),
  KEY `idx_personnel_email` (`email`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `account_requests` (
  `id` VARCHAR(64) NOT NULL,
  `reference_number` VARCHAR(64) NOT NULL,
  `full_name` VARCHAR(191) NOT NULL,
  `email` VARCHAR(191) NOT NULL,
  `phone` VARCHAR(48) NOT NULL,
  `province_code` VARCHAR(16) NOT NULL,
  `batch_id` VARCHAR(64) NOT NULL,
  `school_name` VARCHAR(191) NOT NULL,
  `supporting_file_id` VARCHAR(64) NULL,
  `supporting_file_name` VARCHAR(191) NULL,
  `requested_by_user_id` VARCHAR(64) NOT NULL,
  `requested_by_name` VARCHAR(191) NOT NULL,
  `status` VARCHAR(32) NOT NULL DEFAULT 'menunggu',
  `decision_note` TEXT NULL,
  `decided_by` VARCHAR(191) NULL,
  `decided_at` VARCHAR(40) NULL,
  `created_at` VARCHAR(40) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_account_requests_ref` (`reference_number`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `organization_positions` (
  `id` VARCHAR(64) NOT NULL,
  `title` VARCHAR(191) NOT NULL,
  `bidang` VARCHAR(120) NOT NULL,
  `level` VARCHAR(64) NOT NULL,
  `holder_personnel_id` VARCHAR(64) NULL,
  `holder_name` VARCHAR(191) NULL,
  `sk_number` VARCHAR(120) NULL,
  `term_starts_at` VARCHAR(32) NULL,
  `term_ends_at` VARCHAR(32) NULL,
  `status` VARCHAR(32) NOT NULL DEFAULT 'aktif',
  `created_at` VARCHAR(40) NOT NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `delegations` (
  `id` VARCHAR(64) NOT NULL,
  `delegate_user_id` VARCHAR(64) NOT NULL,
  `delegate_name` VARCHAR(191) NOT NULL,
  `grantor_user_id` VARCHAR(64) NOT NULL,
  `grantor_name` VARCHAR(191) NOT NULL,
  `module` VARCHAR(64) NOT NULL,
  `action` VARCHAR(64) NOT NULL,
  `province_code` VARCHAR(16) NULL,
  `starts_at` VARCHAR(40) NOT NULL,
  `ends_at` VARCHAR(40) NOT NULL,
  `reason` TEXT NOT NULL,
  `status` VARCHAR(32) NOT NULL DEFAULT 'aktif',
  `created_at` VARCHAR(40) NOT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_delegations_delegate` (`delegate_user_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `handovers` (
  `id` VARCHAR(64) NOT NULL,
  `reference_number` VARCHAR(64) NOT NULL,
  `province_code` VARCHAR(16) NOT NULL,
  `outgoing_coordinator_id` VARCHAR(64) NULL,
  `outgoing_coordinator_name` VARCHAR(191) NOT NULL,
  `incoming_coordinator_id` VARCHAR(64) NULL,
  `incoming_coordinator_name` VARCHAR(191) NOT NULL,
  `active_tasks_count` INT NOT NULL DEFAULT 0,
  `open_proposals_count` INT NOT NULL DEFAULT 0,
  `notes` TEXT NOT NULL,
  `status` VARCHAR(32) NOT NULL DEFAULT 'menunggu_persetujuan',
  `approved_by` VARCHAR(191) NULL,
  `approved_at` VARCHAR(40) NULL,
  `created_at` VARCHAR(40) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_handovers_ref` (`reference_number`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `approval_matrix_rules` (
  `id` VARCHAR(64) NOT NULL,
  `bidang` VARCHAR(120) NOT NULL,
  `category` VARCHAR(120) NOT NULL,
  `risk_level` VARCHAR(32) NOT NULL,
  `uses_dpbi_identity` TINYINT(1) NOT NULL DEFAULT 0,
  `external_permit_needed` TINYINT(1) NOT NULL DEFAULT 0,
  `approver_role` VARCHAR(48) NOT NULL,
  `notes` TEXT NOT NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `proposals` (
  `id` VARCHAR(64) NOT NULL,
  `reference_number` VARCHAR(64) NOT NULL,
  `version` INT NOT NULL DEFAULT 1,
  `title` VARCHAR(255) NOT NULL,
  `applicant_personnel_id` VARCHAR(64) NOT NULL,
  `applicant_name` VARCHAR(191) NOT NULL,
  `province_code` VARCHAR(16) NOT NULL,
  `batch_id` VARCHAR(64) NOT NULL,
  `bidang` VARCHAR(120) NOT NULL,
  `category` VARCHAR(120) NOT NULL,
  `risk_level` VARCHAR(32) NOT NULL DEFAULT 'rendah',
  `uses_dpbi_identity` TINYINT(1) NOT NULL DEFAULT 1,
  `external_permit_needed` TINYINT(1) NOT NULL DEFAULT 0,
  `assigned_approver_role` VARCHAR(48) NOT NULL,
  `objective` TEXT NOT NULL,
  `target_audience` VARCHAR(191) NOT NULL,
  `event_date` VARCHAR(32) NOT NULL,
  `event_time` VARCHAR(32) NOT NULL,
  `location` VARCHAR(255) NOT NULL,
  `pic_name` VARCHAR(191) NOT NULL,
  `estimated_participants` INT NOT NULL DEFAULT 30,
  `activity_mode` VARCHAR(24) NOT NULL DEFAULT 'luring',
  `pdf_file_id` VARCHAR(64) NULL,
  `pdf_file_name` VARCHAR(191) NULL,
  `status` VARCHAR(48) NOT NULL DEFAULT 'diajukan',
  `decision_note` TEXT NULL,
  `decided_by` VARCHAR(191) NULL,
  `decided_at` VARCHAR(40) NULL,
  `created_at` VARCHAR(40) NOT NULL,
  `updated_at` VARCHAR(40) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_proposals_ref` (`reference_number`),
  KEY `idx_proposals_province` (`province_code`),
  KEY `idx_proposals_status` (`status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `proposal_versions` (
  `id` VARCHAR(64) NOT NULL,
  `proposal_id` VARCHAR(64) NOT NULL,
  `version` INT NOT NULL,
  `pdf_file_id` VARCHAR(64) NULL,
  `pdf_file_name` VARCHAR(191) NULL,
  `change_note` TEXT NOT NULL,
  `uploaded_by` VARCHAR(191) NOT NULL,
  `created_at` VARCHAR(40) NOT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_proposal_versions_prop` (`proposal_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `lkl_reports` (
  `id` VARCHAR(64) NOT NULL,
  `reference_number` VARCHAR(64) NOT NULL,
  `version` INT NOT NULL DEFAULT 1,
  `activity_name` VARCHAR(255) NOT NULL,
  `proposal_id` VARCHAR(64) NULL,
  `proposal_ref` VARCHAR(64) NULL,
  `submitter_personnel_id` VARCHAR(64) NOT NULL,
  `submitter_name` VARCHAR(191) NOT NULL,
  `province_code` VARCHAR(16) NOT NULL,
  `regency` VARCHAR(120) NOT NULL DEFAULT '',
  `district` VARCHAR(120) NOT NULL DEFAULT '',
  `village` VARCHAR(120) NOT NULL DEFAULT '',
  `venue_name` VARCHAR(191) NOT NULL DEFAULT '',
  `venue_address` TEXT NOT NULL,
  `event_date` VARCHAR(32) NOT NULL,
  `start_time` VARCHAR(16) NOT NULL,
  `end_time` VARCHAR(16) NOT NULL,
  `category` VARCHAR(120) NOT NULL,
  `activity_mode` VARCHAR(24) NOT NULL DEFAULT 'luring',
  `platform_name` VARCHAR(120) NULL,
  `platform_link` VARCHAR(255) NULL,
  `pic_name` VARCHAR(191) NOT NULL,
  `participant_count` INT NOT NULL DEFAULT 0,
  `summary` TEXT NOT NULL,
  `outcomes` TEXT NOT NULL,
  `obstacles` TEXT NOT NULL,
  `follow_up` TEXT NOT NULL,
  `pdf_file_id` VARCHAR(64) NULL,
  `pdf_file_name` VARCHAR(191) NULL,
  `photo_file_ids_json` LONGTEXT NOT NULL,
  `status` VARCHAR(48) NOT NULL DEFAULT 'menunggu_pemeriksaan',
  `review_note` TEXT NULL,
  `reviewed_by` VARCHAR(191) NULL,
  `reviewed_at` VARCHAR(40) NULL,
  `created_at` VARCHAR(40) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_lkl_ref` (`reference_number`),
  KEY `idx_lkl_province` (`province_code`),
  KEY `idx_lkl_status` (`status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `coordinator_reports` (
  `id` VARCHAR(64) NOT NULL,
  `reference_number` VARCHAR(64) NOT NULL,
  `report_type` VARCHAR(32) NOT NULL,
  `province_code` VARCHAR(16) NOT NULL,
  `batch_id` VARCHAR(64) NOT NULL,
  `coordinator_id` VARCHAR(64) NOT NULL,
  `coordinator_name` VARCHAR(191) NOT NULL,
  `period_label` VARCHAR(120) NOT NULL,
  `personnel_condition` TEXT NOT NULL,
  `activities_summary` TEXT NOT NULL,
  `lkl_recap_count` INT NOT NULL DEFAULT 0,
  `obstacles` TEXT NOT NULL,
  `coaching_needs` TEXT NOT NULL,
  `follow_up_plan` TEXT NOT NULL,
  `pdf_file_id` VARCHAR(64) NULL,
  `pdf_file_name` VARCHAR(191) NULL,
  `status` VARCHAR(32) NOT NULL DEFAULT 'dikirim',
  `review_note` TEXT NULL,
  `reviewed_by` VARCHAR(191) NULL,
  `created_at` VARCHAR(40) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_coord_reports_ref` (`reference_number`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `tasks` (
  `id` VARCHAR(64) NOT NULL,
  `reference_number` VARCHAR(64) NOT NULL,
  `title` VARCHAR(255) NOT NULL,
  `description` TEXT NOT NULL,
  `priority` VARCHAR(24) NOT NULL DEFAULT 'sedang',
  `status` VARCHAR(32) NOT NULL DEFAULT 'belum_dimulai',
  `deadline` VARCHAR(40) NOT NULL,
  `province_code` VARCHAR(16) NULL,
  `batch_id` VARCHAR(64) NULL,
  `assignee_id` VARCHAR(64) NOT NULL,
  `assignee_name` VARCHAR(191) NOT NULL,
  `creator_id` VARCHAR(64) NOT NULL,
  `creator_name` VARCHAR(191) NOT NULL,
  `checklist_json` LONGTEXT NOT NULL,
  `is_template` TINYINT(1) NOT NULL DEFAULT 0,
  `recurrence` VARCHAR(32) NOT NULL DEFAULT 'tidak',
  `attachment_file_id` VARCHAR(64) NULL,
  `attachment_file_name` VARCHAR(191) NULL,
  `created_at` VARCHAR(40) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_tasks_ref` (`reference_number`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `task_comments` (
  `id` VARCHAR(64) NOT NULL,
  `task_id` VARCHAR(64) NOT NULL,
  `author_id` VARCHAR(64) NOT NULL,
  `author_name` VARCHAR(191) NOT NULL,
  `body` TEXT NOT NULL,
  `created_at` VARCHAR(40) NOT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_task_comments_task` (`task_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `documents` (
  `id` VARCHAR(64) NOT NULL,
  `document_number` VARCHAR(64) NOT NULL,
  `title` VARCHAR(255) NOT NULL,
  `category` VARCHAR(64) NOT NULL,
  `owner_name` VARCHAR(191) NOT NULL,
  `issuer_name` VARCHAR(191) NOT NULL,
  `issued_date` VARCHAR(32) NOT NULL,
  `status` VARCHAR(32) NOT NULL DEFAULT 'berlaku',
  `version` VARCHAR(24) NOT NULL DEFAULT '1.0',
  `access_level` VARCHAR(48) NOT NULL DEFAULT 'internal_semua',
  `file_id` VARCHAR(64) NULL,
  `file_name` VARCHAR(191) NULL,
  `file_size_bytes` BIGINT NOT NULL DEFAULT 0,
  `notes` TEXT NOT NULL,
  `expires_at` VARCHAR(32) NULL,
  `created_at` VARCHAR(40) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_documents_number` (`document_number`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `announcements` (
  `id` VARCHAR(64) NOT NULL,
  `title` VARCHAR(255) NOT NULL,
  `body` TEXT NOT NULL,
  `scope` VARCHAR(32) NOT NULL DEFAULT 'nasional',
  `province_code` VARCHAR(16) NULL,
  `batch_id` VARCHAR(64) NULL,
  `priority` VARCHAR(24) NOT NULL DEFAULT 'normal',
  `author_name` VARCHAR(191) NOT NULL,
  `published_at` VARCHAR(40) NOT NULL,
  `status` VARCHAR(24) NOT NULL DEFAULT 'terbit',
  `is_public` TINYINT(1) NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `calendar_events` (
  `id` VARCHAR(64) NOT NULL,
  `title` VARCHAR(255) NOT NULL,
  `category` VARCHAR(64) NOT NULL,
  `start_at` VARCHAR(40) NOT NULL,
  `end_at` VARCHAR(40) NOT NULL,
  `province_code` VARCHAR(16) NULL,
  `batch_id` VARCHAR(64) NULL,
  `related_ref` VARCHAR(64) NULL,
  `location` VARCHAR(191) NOT NULL DEFAULT 'Nasional / Daring',
  `description` TEXT NOT NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `notifications` (
  `id` VARCHAR(64) NOT NULL,
  `user_id` VARCHAR(64) NOT NULL,
  `title` VARCHAR(191) NOT NULL,
  `message` TEXT NOT NULL,
  `category` VARCHAR(64) NOT NULL,
  `target_path` VARCHAR(120) NOT NULL DEFAULT '/dashboard',
  `is_read` TINYINT(1) NOT NULL DEFAULT 0,
  `created_at` VARCHAR(40) NOT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_notifications_user` (`user_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `saved_views` (
  `id` VARCHAR(64) NOT NULL,
  `user_id` VARCHAR(64) NOT NULL,
  `module` VARCHAR(64) NOT NULL,
  `name` VARCHAR(120) NOT NULL,
  `filter_json` LONGTEXT NOT NULL,
  `created_at` VARCHAR(40) NOT NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `risk_assessments` (
  `id` VARCHAR(64) NOT NULL,
  `proposal_id` VARCHAR(64) NULL,
  `activity_title` VARCHAR(255) NOT NULL,
  `province_code` VARCHAR(16) NOT NULL,
  `participant_under_18` TINYINT(1) NOT NULL DEFAULT 1,
  `adult_chaperone_count` INT NOT NULL DEFAULT 2,
  `environment_notes` TEXT NOT NULL,
  `transport_plan` TEXT NOT NULL,
  `emergency_plan` TEXT NOT NULL,
  `emergency_contact` VARCHAR(191) NOT NULL,
  `risk_level` VARCHAR(32) NOT NULL DEFAULT 'sedang',
  `status` VARCHAR(32) NOT NULL DEFAULT 'disetujui',
  `submitted_by` VARCHAR(191) NOT NULL,
  `created_at` VARCHAR(40) NOT NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `consent_records` (
  `id` VARCHAR(64) NOT NULL,
  `personnel_id` VARCHAR(64) NOT NULL,
  `personnel_name` VARCHAR(191) NOT NULL,
  `activity_title` VARCHAR(255) NOT NULL,
  `consent_participation` TINYINT(1) NOT NULL DEFAULT 1,
  `consent_guardian` TINYINT(1) NOT NULL DEFAULT 1,
  `consent_documentation` TINYINT(1) NOT NULL DEFAULT 1,
  `consent_publication` TINYINT(1) NOT NULL DEFAULT 0,
  `recorded_at` VARCHAR(40) NOT NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `incidents` (
  `id` VARCHAR(64) NOT NULL,
  `reference_number` VARCHAR(64) NOT NULL,
  `occurred_at` VARCHAR(40) NOT NULL,
  `location` VARCHAR(191) NOT NULL,
  `province_code` VARCHAR(16) NOT NULL,
  `category` VARCHAR(120) NOT NULL,
  `urgency` VARCHAR(32) NOT NULL,
  `chronology` TEXT NOT NULL,
  `initial_action` TEXT NOT NULL,
  `escalated_to` VARCHAR(191) NOT NULL,
  `status` VARCHAR(32) NOT NULL DEFAULT 'ditangani',
  `reported_by_user_id` VARCHAR(64) NOT NULL,
  `created_at` VARCHAR(40) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_incidents_ref` (`reference_number`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `whistleblowing_reports` (
  `id` VARCHAR(64) NOT NULL,
  `reference_number` VARCHAR(64) NOT NULL,
  `reporter_mode` VARCHAR(32) NOT NULL DEFAULT 'rahasia',
  `category` VARCHAR(120) NOT NULL,
  `chronology` TEXT NOT NULL,
  `assigned_handler_role` VARCHAR(48) NOT NULL DEFAULT 'penanggung_jawab',
  `conflict_rerouted` TINYINT(1) NOT NULL DEFAULT 0,
  `status` VARCHAR(32) NOT NULL DEFAULT 'baru',
  `follow_up_note` TEXT NULL,
  `created_at` VARCHAR(40) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_whistleblowing_ref` (`reference_number`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `evaluations` (
  `id` VARCHAR(64) NOT NULL,
  `personnel_id` VARCHAR(64) NOT NULL,
  `personnel_name` VARCHAR(191) NOT NULL,
  `role_code` VARCHAR(48) NOT NULL,
  `province_code` VARCHAR(16) NOT NULL,
  `batch_id` VARCHAR(64) NOT NULL,
  `task_completion_score` INT NOT NULL,
  `report_timeliness_score` INT NOT NULL,
  `report_quality_score` INT NOT NULL,
  `coordination_score` INT NOT NULL,
  `total_score` DOUBLE NOT NULL,
  `evaluator_name` VARCHAR(191) NOT NULL,
  `coaching_recommendation` TEXT NOT NULL,
  `status` VARCHAR(32) NOT NULL DEFAULT 'final',
  `created_at` VARCHAR(40) NOT NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `location_verifications` (
  `id` VARCHAR(64) NOT NULL,
  `user_id` VARCHAR(64) NOT NULL,
  `user_name` VARCHAR(191) NOT NULL,
  `province_code` VARCHAR(16) NOT NULL,
  `action_type` VARCHAR(64) NOT NULL,
  `latitude` DOUBLE NULL,
  `longitude` DOUBLE NULL,
  `matched` TINYINT(1) NOT NULL,
  `verification_mode` VARCHAR(32) NOT NULL,
  `reason` TEXT NOT NULL,
  `created_at` VARCHAR(40) NOT NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `location_exceptions` (
  `id` VARCHAR(64) NOT NULL,
  `user_id` VARCHAR(64) NOT NULL,
  `user_name` VARCHAR(191) NOT NULL,
  `province_code` VARCHAR(16) NOT NULL,
  `reason` TEXT NOT NULL,
  `evidence_note` TEXT NOT NULL,
  `valid_until` VARCHAR(40) NOT NULL,
  `status` VARCHAR(32) NOT NULL DEFAULT 'menunggu',
  `decided_by` VARCHAR(191) NULL,
  `created_at` VARCHAR(40) NOT NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `stored_files` (
  `id` VARCHAR(64) NOT NULL,
  `original_name` VARCHAR(255) NOT NULL,
  `stored_name` VARCHAR(255) NOT NULL,
  `mime_type` VARCHAR(120) NOT NULL,
  `size_bytes` BIGINT NOT NULL,
  `checksum_sha256` VARCHAR(64) NOT NULL,
  `module` VARCHAR(64) NOT NULL,
  `uploaded_by` VARCHAR(191) NOT NULL,
  `is_archived` TINYINT(1) NOT NULL DEFAULT 0,
  `created_at` VARCHAR(40) NOT NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `backups` (
  `id` VARCHAR(64) NOT NULL,
  `backup_name` VARCHAR(191) NOT NULL,
  `backup_type` VARCHAR(32) NOT NULL DEFAULT 'manual',
  `size_bytes` BIGINT NOT NULL,
  `checksum_sha256` VARCHAR(64) NOT NULL,
  `status` VARCHAR(32) NOT NULL DEFAULT 'berhasil',
  `notes` TEXT NOT NULL,
  `created_by` VARCHAR(191) NOT NULL,
  `created_at` VARCHAR(40) NOT NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `automation_jobs` (
  `id` VARCHAR(64) NOT NULL,
  `job_key` VARCHAR(64) NOT NULL,
  `name` VARCHAR(191) NOT NULL,
  `schedule_label` VARCHAR(120) NOT NULL,
  `enabled` TINYINT(1) NOT NULL DEFAULT 1,
  `last_run_at` VARCHAR(40) NULL,
  `last_status` VARCHAR(32) NOT NULL DEFAULT 'siap',
  `last_message` TEXT NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_automation_jobs_key` (`job_key`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `audit_logs` (
  `id` VARCHAR(64) NOT NULL,
  `actor_user_id` VARCHAR(64) NOT NULL,
  `actor_name` VARCHAR(191) NOT NULL,
  `actor_role` VARCHAR(48) NOT NULL,
  `action` VARCHAR(120) NOT NULL,
  `target_type` VARCHAR(64) NOT NULL,
  `target_id` VARCHAR(120) NOT NULL,
  `outcome` VARCHAR(32) NOT NULL DEFAULT 'berhasil',
  `context_note` TEXT NOT NULL,
  `created_at` VARCHAR(40) NOT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_audit_created` (`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `activity_timeline` (
  `id` VARCHAR(64) NOT NULL,
  `category` VARCHAR(64) NOT NULL,
  `title` VARCHAR(191) NOT NULL,
  `description` TEXT NOT NULL,
  `province_code` VARCHAR(16) NULL,
  `batch_id` VARCHAR(64) NULL,
  `actor_name` VARCHAR(191) NOT NULL,
  `related_path` VARCHAR(120) NOT NULL DEFAULT '/dashboard',
  `created_at` VARCHAR(40) NOT NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `system_settings` (
  `key` VARCHAR(120) NOT NULL,
  `value` LONGTEXT NOT NULL,
  `updated_at` VARCHAR(40) NOT NULL,
  PRIMARY KEY (`key`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `system_errors` (
  `id` VARCHAR(64) NOT NULL,
  `reference_code` VARCHAR(64) NOT NULL,
  `http_status` INT NOT NULL,
  `route` VARCHAR(191) NOT NULL,
  `error_message` TEXT NOT NULL,
  `created_at` VARCHAR(40) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_system_errors_ref` (`reference_code`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `regencies` (
  `code` VARCHAR(16) NOT NULL,
  `province_code` VARCHAR(16) NOT NULL,
  `name` VARCHAR(160) NOT NULL,
  `kind` VARCHAR(24) NOT NULL DEFAULT 'kabupaten',
  `status` VARCHAR(32) NOT NULL DEFAULT 'belum_terbentuk',
  `coordinator_name` VARCHAR(191) NULL,
  `coaching_note` TEXT NULL,
  PRIMARY KEY (`code`),
  KEY `idx_regencies_province` (`province_code`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `districts` (
  `code` VARCHAR(24) NOT NULL,
  `regency_code` VARCHAR(16) NOT NULL,
  `name` VARCHAR(160) NOT NULL,
  PRIMARY KEY (`code`),
  KEY `idx_districts_regency` (`regency_code`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `villages` (
  `code` VARCHAR(32) NOT NULL,
  `district_code` VARCHAR(24) NOT NULL,
  `name` VARCHAR(160) NOT NULL,
  PRIMARY KEY (`code`),
  KEY `idx_villages_district` (`district_code`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `region_history` (
  `id` VARCHAR(64) NOT NULL,
  `region_type` VARCHAR(24) NOT NULL,
  `region_code` VARCHAR(24) NOT NULL,
  `action` VARCHAR(48) NOT NULL,
  `summary` TEXT NOT NULL,
  `actor_name` VARCHAR(191) NOT NULL,
  `created_at` VARCHAR(40) NOT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_region_history_code` (`region_code`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `cms_contents` (
  `key` VARCHAR(64) NOT NULL,
  `title` VARCHAR(255) NOT NULL,
  `body` LONGTEXT NOT NULL,
  `updated_by` VARCHAR(191) NULL,
  `updated_at` VARCHAR(40) NOT NULL,
  PRIMARY KEY (`key`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `help_articles` (
  `id` VARCHAR(64) NOT NULL,
  `slug` VARCHAR(120) NOT NULL,
  `category` VARCHAR(64) NOT NULL,
  `role_target` VARCHAR(48) NOT NULL DEFAULT 'umum',
  `title` VARCHAR(255) NOT NULL,
  `summary` TEXT NOT NULL,
  `content` LONGTEXT NOT NULL,
  `sort_order` INT NOT NULL DEFAULT 1,
  `is_published` TINYINT(1) NOT NULL DEFAULT 1,
  `updated_at` VARCHAR(40) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_help_slug` (`slug`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `schema_migrations` (
  `version` INT NOT NULL,
  `name` VARCHAR(191) NOT NULL,
  `applied_at` VARCHAR(40) NOT NULL,
  PRIMARY KEY (`version`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `file_access_grants` (
  `id` VARCHAR(64) NOT NULL,
  `file_id` VARCHAR(64) NOT NULL,
  `user_id` VARCHAR(64) NOT NULL,
  `province_code` VARCHAR(16) NULL,
  `module` VARCHAR(64) NOT NULL DEFAULT 'umum',
  `created_at` VARCHAR(40) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_file_grant` (`file_id`, `user_id`),
  KEY `idx_file_grants_user` (`user_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `email_templates` (
  `id` VARCHAR(64) NOT NULL,
  `code` VARCHAR(80) NOT NULL,
  `name` VARCHAR(191) NOT NULL,
  `category` VARCHAR(80) NOT NULL,
  `subject` VARCHAR(255) NOT NULL,
  `body_text` LONGTEXT NOT NULL,
  `is_active` TINYINT(1) NOT NULL DEFAULT 1,
  `updated_at` VARCHAR(40) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_email_tpl_code` (`code`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `email_campaigns` (
  `id` VARCHAR(64) NOT NULL,
  `title` VARCHAR(255) NOT NULL,
  `template_id` VARCHAR(64) NULL,
  `subject` VARCHAR(255) NOT NULL,
  `body_text` LONGTEXT NOT NULL,
  `audience_filter_json` LONGTEXT NOT NULL,
  `delivery_mode` VARCHAR(32) NOT NULL DEFAULT 'sandbox_outbox',
  `status` VARCHAR(32) NOT NULL DEFAULT 'draft',
  `total_recipients` INT NOT NULL DEFAULT 0,
  `sent_count` INT NOT NULL DEFAULT 0,
  `failed_count` INT NOT NULL DEFAULT 0,
  `scheduled_at` VARCHAR(40) NULL,
  `sent_at` VARCHAR(40) NULL,
  `created_by` VARCHAR(64) NOT NULL,
  `created_by_name` VARCHAR(191) NOT NULL,
  `created_at` VARCHAR(40) NOT NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `email_logs` (
  `id` VARCHAR(64) NOT NULL,
  `campaign_id` VARCHAR(64) NOT NULL,
  `recipient_user_id` VARCHAR(64) NULL,
  `recipient_email` VARCHAR(191) NOT NULL,
  `recipient_name` VARCHAR(191) NOT NULL DEFAULT '',
  `subject_rendered` VARCHAR(255) NOT NULL,
  `body_rendered` LONGTEXT NOT NULL,
  `status` VARCHAR(32) NOT NULL DEFAULT 'terantre_outbox',
  `delivery_mode` VARCHAR(32) NOT NULL DEFAULT 'sandbox_outbox',
  `error_message` TEXT NULL,
  `provider_message_id` VARCHAR(191) NULL,
  `sent_at` VARCHAR(40) NULL,
  `created_at` VARCHAR(40) NOT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_email_logs_campaign` (`campaign_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Workflow linkage columns parity for MySQL 8
ALTER TABLE `proposals`
  ADD COLUMN `sla_due_at` VARCHAR(40) NULL,
  ADD COLUMN `escalated_to` VARCHAR(191) NULL,
  ADD COLUMN `escalated_at` VARCHAR(40) NULL,
  ADD COLUMN `cancelled_reason` TEXT NULL;

ALTER TABLE `tasks`
  ADD COLUMN `proposal_id` VARCHAR(64) NULL,
  ADD COLUMN `lkl_id` VARCHAR(64) NULL,
  ADD COLUMN `event_id` VARCHAR(64) NULL,
  ADD COLUMN `category` VARCHAR(48) NULL DEFAULT 'umum';

ALTER TABLE `calendar_events`
  ADD COLUMN `proposal_id` VARCHAR(64) NULL,
  ADD COLUMN `task_id` VARCHAR(64) NULL;

ALTER TABLE `evaluations`
  ADD COLUMN `lkl_id` VARCHAR(64) NULL;

ALTER TABLE `coordinator_reports`
  ADD COLUMN `reviewed_at` VARCHAR(40) NULL,
  ADD COLUMN `version` INT NOT NULL DEFAULT 1;

ALTER TABLE `documents`
  ADD COLUMN `owner_user_id` VARCHAR(64) NULL;

ALTER TABLE `notifications`
  ADD COLUMN `event_key` VARCHAR(160) NULL,
  ADD UNIQUE KEY `uq_notifications_user_event` (`user_id`, `event_key`);

-- Migrations 4-10 Parity for MySQL 8 (SATU DPBI v4.1.0)
CREATE TABLE IF NOT EXISTS `org_position_history` (
  `id` VARCHAR(64) NOT NULL,
  `position_id` VARCHAR(64) NOT NULL,
  `position_title` VARCHAR(191) NOT NULL,
  `personnel_id` VARCHAR(64) NULL,
  `holder_name` VARCHAR(191) NOT NULL,
  `bidang` VARCHAR(120) NOT NULL,
  `province_code` VARCHAR(16) NULL,
  `sk_number` VARCHAR(120) NULL,
  `started_at` VARCHAR(40) NOT NULL,
  `ended_at` VARCHAR(40) NULL,
  `change_reason` TEXT NOT NULL,
  `actor_name` VARCHAR(191) NOT NULL,
  `created_at` VARCHAR(40) NOT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_org_pos_hist_pos` (`position_id`),
  KEY `idx_org_pos_hist_pers` (`personnel_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `import_batches` (
  `id` VARCHAR(64) NOT NULL,
  `file_name` VARCHAR(255) NOT NULL,
  `total_rows` INT NOT NULL DEFAULT 0,
  `success_count` INT NOT NULL DEFAULT 0,
  `skipped_count` INT NOT NULL DEFAULT 0,
  `error_count` INT NOT NULL DEFAULT 0,
  `status` VARCHAR(32) NOT NULL DEFAULT 'selesai',
  `imported_by` VARCHAR(64) NOT NULL,
  `imported_by_name` VARCHAR(191) NOT NULL,
  `notes` TEXT NOT NULL,
  `created_at` VARCHAR(40) NOT NULL,
  `rolled_back_at` VARCHAR(40) NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `flagship_programs` (
  `id` VARCHAR(64) NOT NULL,
  `slug` VARCHAR(120) NOT NULL,
  `name` VARCHAR(191) NOT NULL,
  `tagline` VARCHAR(255) NOT NULL,
  `description` LONGTEXT NOT NULL,
  `objectives` LONGTEXT NOT NULL,
  `bidang` VARCHAR(120) NOT NULL,
  `lead_name` VARCHAR(191) NOT NULL,
  `status` VARCHAR(32) NOT NULL DEFAULT 'aktif',
  `target_provinces` INT NOT NULL DEFAULT 38,
  `target_participants` INT NOT NULL DEFAULT 1000,
  `period_label` VARCHAR(64) NOT NULL DEFAULT '2026',
  `is_public` TINYINT(1) NOT NULL DEFAULT 1,
  `updated_at` VARCHAR(40) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_flagship_slug` (`slug`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `approval_history` (
  `id` VARCHAR(64) NOT NULL,
  `entity_type` VARCHAR(48) NOT NULL,
  `entity_id` VARCHAR(64) NOT NULL,
  `action` VARCHAR(48) NOT NULL,
  `from_status` VARCHAR(48) NULL,
  `to_status` VARCHAR(48) NOT NULL,
  `stage_label` VARCHAR(191) NOT NULL DEFAULT '',
  `actor_user_id` VARCHAR(64) NOT NULL,
  `actor_name` VARCHAR(191) NOT NULL,
  `actor_role` VARCHAR(48) NOT NULL,
  `note` TEXT NOT NULL,
  `diff_json` LONGTEXT NULL,
  `created_at` VARCHAR(40) NOT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_approval_hist_entity` (`entity_type`, `entity_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `email_template_history` (
  `id` VARCHAR(64) NOT NULL,
  `template_id` VARCHAR(64) NOT NULL,
  `version` INT NOT NULL,
  `subject` VARCHAR(255) NOT NULL,
  `body_text` LONGTEXT NOT NULL,
  `body_html` LONGTEXT NULL,
  `updated_by` VARCHAR(191) NOT NULL,
  `created_at` VARCHAR(40) NOT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_email_tpl_hist_tpl` (`template_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `correspondence` (
  `id` VARCHAR(64) NOT NULL,
  `reference_number` VARCHAR(64) NOT NULL,
  `direction` VARCHAR(16) NOT NULL DEFAULT 'keluar',
  `letter_type` VARCHAR(64) NOT NULL,
  `subject` VARCHAR(255) NOT NULL,
  `sender_name` VARCHAR(191) NOT NULL,
  `recipient_name` VARCHAR(191) NOT NULL,
  `letter_date` VARCHAR(40) NOT NULL,
  `received_date` VARCHAR(40) NULL,
  `province_code` VARCHAR(16) NULL,
  `program_id` VARCHAR(64) NULL,
  `urgency` VARCHAR(24) NOT NULL DEFAULT 'biasa',
  `status` VARCHAR(32) NOT NULL DEFAULT 'baru',
  `file_id` VARCHAR(64) NULL,
  `file_name` VARCHAR(255) NULL,
  `summary` TEXT NOT NULL,
  `created_by` VARCHAR(64) NOT NULL,
  `created_by_name` VARCHAR(191) NOT NULL,
  `created_at` VARCHAR(40) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_correspondence_ref` (`reference_number`),
  KEY `idx_correspondence_dir` (`direction`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `correspondence_dispositions` (
  `id` VARCHAR(64) NOT NULL,
  `correspondence_id` VARCHAR(64) NOT NULL,
  `from_user_id` VARCHAR(64) NOT NULL,
  `from_user_name` VARCHAR(191) NOT NULL,
  `to_user_id` VARCHAR(64) NULL,
  `to_user_name` VARCHAR(191) NOT NULL,
  `instruction` TEXT NOT NULL,
  `due_date` VARCHAR(40) NULL,
  `status` VARCHAR(32) NOT NULL DEFAULT 'belum_dibaca',
  `response_note` TEXT NULL,
  `created_at` VARCHAR(40) NOT NULL,
  `completed_at` VARCHAR(40) NULL,
  PRIMARY KEY (`id`),
  KEY `idx_corr_disp_corr` (`correspondence_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE `invitations`
  ADD COLUMN `personnel_id` VARCHAR(64) NULL,
  ADD COLUMN `status` VARCHAR(32) NOT NULL DEFAULT 'undangan_terkirim',
  ADD COLUMN `resend_count` INT NOT NULL DEFAULT 0,
  ADD COLUMN `last_sent_at` VARCHAR(40) NULL,
  ADD COLUMN `opened_at` VARCHAR(40) NULL,
  ADD COLUMN `cancelled_at` VARCHAR(40) NULL,
  ADD COLUMN `cancelled_by` VARCHAR(191) NULL;

ALTER TABLE `personnel`
  ADD COLUMN `import_batch_id` VARCHAR(64) NULL,
  ADD COLUMN `nik_masked` VARCHAR(32) NULL;

ALTER TABLE `organization_positions`
  ADD COLUMN `parent_id` VARCHAR(64) NULL,
  ADD COLUMN `category` VARCHAR(64) NOT NULL DEFAULT 'Bidang',
  ADD COLUMN `sort_order` INT NOT NULL DEFAULT 10,
  ADD COLUMN `is_vacant` TINYINT(1) NOT NULL DEFAULT 0,
  ADD COLUMN `role_binding` VARCHAR(48) NULL;

ALTER TABLE `proposals`
  ADD COLUMN `program_id` VARCHAR(64) NULL;

ALTER TABLE `lkl_reports`
  ADD COLUMN `program_id` VARCHAR(64) NULL;

ALTER TABLE `tasks`
  ADD COLUMN `program_id` VARCHAR(64) NULL,
  ADD COLUMN `depends_on_task_id` VARCHAR(64) NULL;

ALTER TABLE `evaluations`
  ADD COLUMN `program_id` VARCHAR(64) NULL,
  ADD COLUMN `evaluator_type` VARCHAR(48) NOT NULL DEFAULT 'pengurus_nasional';

ALTER TABLE `email_templates`
  ADD COLUMN `body_html` LONGTEXT NULL,
  ADD COLUMN `version` INT NOT NULL DEFAULT 1;

ALTER TABLE `email_campaigns`
  ADD COLUMN `body_html` LONGTEXT NULL;

ALTER TABLE `email_logs`
  ADD COLUMN `delivery_channel` VARCHAR(32) NOT NULL DEFAULT 'sandbox_outbox';

ALTER TABLE `documents`
  ADD COLUMN `parent_document_id` VARCHAR(64) NULL,
  ADD COLUMN `replaced_by_id` VARCHAR(64) NULL,
  ADD COLUMN `program_id` VARCHAR(64) NULL;

ALTER TABLE `handovers`
  ADD COLUMN `package_json` LONGTEXT NULL;

ALTER TABLE `location_verifications`
  ADD COLUMN `reported_location_text` VARCHAR(255) NULL,
  ADD COLUMN `verified_location_proof` TEXT NULL;

CREATE TABLE IF NOT EXISTS `support_tickets` (
  `id` VARCHAR(64) NOT NULL,
  `ticket_number` VARCHAR(64) NOT NULL,
  `user_id` VARCHAR(64) NOT NULL,
  `user_name` VARCHAR(191) NOT NULL,
  `user_role` VARCHAR(48) NOT NULL,
  `province_code` VARCHAR(16) NULL,
  `page_path` VARCHAR(191) NOT NULL,
  `module_name` VARCHAR(64) NOT NULL DEFAULT 'umum',
  `category` VARCHAR(64) NOT NULL DEFAULT 'bug_fungsional',
  `title` VARCHAR(255) NOT NULL DEFAULT '',
  `description` TEXT NOT NULL,
  `screenshot_file_id` VARCHAR(64) NULL,
  `screenshot_file_name` VARCHAR(255) NULL,
  `error_ref_code` VARCHAR(64) NULL,
  `priority` VARCHAR(24) NOT NULL DEFAULT 'sedang',
  `status` VARCHAR(32) NOT NULL DEFAULT 'baru',
  `assigned_to_id` VARCHAR(64) NULL,
  `assigned_to_name` VARCHAR(191) NULL,
  `admin_note` TEXT NOT NULL,
  `resolution_note` TEXT NOT NULL,
  `created_at` VARCHAR(40) NOT NULL,
  `updated_at` VARCHAR(40) NOT NULL,
  `resolved_at` VARCHAR(40) NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_support_tickets_num` (`ticket_number`),
  KEY `idx_support_tickets_user` (`user_id`),
  KEY `idx_support_tickets_status` (`status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `idempotency_keys` (
  `idem_key` VARCHAR(128) NOT NULL,
  `user_id` VARCHAR(64) NOT NULL,
  `method` VARCHAR(16) NOT NULL,
  `path` VARCHAR(191) NOT NULL,
  `status_code` INT NOT NULL,
  `response_json` LONGTEXT NOT NULL,
  `created_at` VARCHAR(40) NOT NULL,
  PRIMARY KEY (`idem_key`, `user_id`, `method`, `path`),
  KEY `idx_idem_created` (`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `user_preferences` (
  `user_id` VARCHAR(64) NOT NULL,
  `start_page` VARCHAR(120) NOT NULL DEFAULT '/beranda',
  `display_scale` VARCHAR(24) NOT NULL DEFAULT 'nyaman',
  `favorite_paths_json` LONGTEXT NOT NULL,
  `notification_prefs_json` LONGTEXT NOT NULL,
  `tour_completed_roles_json` LONGTEXT NOT NULL,
  `updated_at` VARCHAR(40) NOT NULL,
  PRIMARY KEY (`user_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE `proposals`
  ADD COLUMN `soft_deleted_at` VARCHAR(40) NULL,
  ADD COLUMN `soft_deleted_by` VARCHAR(191) NULL,
  ADD COLUMN `pre_delete_status` VARCHAR(32) NULL;

ALTER TABLE `lkl_reports`
  ADD COLUMN `updated_at` VARCHAR(40) NULL,
  ADD COLUMN `soft_deleted_at` VARCHAR(40) NULL;

ALTER TABLE `tasks`
  ADD COLUMN `version` INT NOT NULL DEFAULT 1,
  ADD COLUMN `updated_at` VARCHAR(40) NULL,
  ADD COLUMN `soft_deleted_at` VARCHAR(40) NULL;

-- Migration 14 Parity: Email Attachments, Queue, Personnel Archival & Lifecycle
CREATE TABLE IF NOT EXISTS `email_attachments` (
  `id` VARCHAR(64) NOT NULL,
  `owner_type` VARCHAR(24) NOT NULL,
  `owner_id` VARCHAR(64) NOT NULL,
  `file_id` VARCHAR(64) NOT NULL,
  `file_name` VARCHAR(255) NOT NULL,
  `size_bytes` BIGINT NOT NULL DEFAULT 0,
  `mime_type` VARCHAR(120) NOT NULL DEFAULT 'application/octet-stream',
  `uploaded_by` VARCHAR(64) NOT NULL,
  `created_at` VARCHAR(40) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_email_att` (`owner_type`, `owner_id`, `file_id`),
  KEY `idx_email_att_owner` (`owner_type`, `owner_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `email_queue` (
  `id` VARCHAR(64) NOT NULL,
  `campaign_id` VARCHAR(64) NOT NULL,
  `recipient_user_id` VARCHAR(64) NULL,
  `recipient_email` VARCHAR(191) NOT NULL,
  `recipient_name` VARCHAR(191) NOT NULL DEFAULT '',
  `subject_rendered` VARCHAR(255) NOT NULL DEFAULT '',
  `body_rendered` LONGTEXT NOT NULL,
  `html_rendered` LONGTEXT NULL,
  `queue_status` VARCHAR(32) NOT NULL DEFAULT 'dalam_antrean',
  `attempts` INT NOT NULL DEFAULT 0,
  `last_error` TEXT NULL,
  `processed_at` VARCHAR(40) NULL,
  `created_at` VARCHAR(40) NOT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_email_queue_campaign_qstatus` (`campaign_id`, `queue_status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE `email_campaigns`
  ADD COLUMN `paused` TINYINT(1) NOT NULL DEFAULT 0,
  ADD COLUMN `cancelled_at` VARCHAR(40) NULL,
  ADD COLUMN `queued_count` INT NOT NULL DEFAULT 0;

ALTER TABLE `personnel`
  ADD COLUMN `archived_at` VARCHAR(40) NULL,
  ADD COLUMN `archived_reason` TEXT NULL,
  ADD COLUMN `archived_by` VARCHAR(191) NULL;

ALTER TABLE `users`
  ADD COLUMN `suspended_reason` TEXT NULL,
  ADD COLUMN `locked_until` VARCHAR(40) NULL;

ALTER TABLE `account_requests`
  ADD COLUMN `school_npsn` VARCHAR(32) NULL,
  ADD COLUMN `guardian_name` VARCHAR(191) NULL,
  ADD COLUMN `docs_checklist_json` LONGTEXT NULL,
  ADD COLUMN `revision_count` INT NOT NULL DEFAULT 0,
  ADD COLUMN `auto_approved` TINYINT(1) NOT NULL DEFAULT 0;

-- Migrations 15–18 Parity: Public Banners, OTP Login, Data Corrections, Trusted Devices & Persistent Email Scheduler
CREATE TABLE IF NOT EXISTS `public_banners` (
  `id` VARCHAR(64) NOT NULL,
  `internal_title` VARCHAR(191) NOT NULL,
  `alt_text` VARCHAR(255) NOT NULL,
  `desktop_image_url` TEXT NOT NULL,
  `mobile_image_url` TEXT NULL,
  `link_type` VARCHAR(32) NOT NULL DEFAULT 'none',
  `link_target` TEXT NULL,
  `status` VARCHAR(24) NOT NULL DEFAULT 'draft',
  `sort_order` INT NOT NULL DEFAULT 10,
  `starts_at` VARCHAR(40) NULL,
  `ends_at` VARCHAR(40) NULL,
  `created_by` VARCHAR(191) NULL,
  `updated_by` VARCHAR(191) NULL,
  `created_at` VARCHAR(40) NOT NULL,
  `updated_at` VARCHAR(40) NOT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_public_banners_status_order` (`status`, `sort_order`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `otp_challenges` (
  `id` VARCHAR(64) NOT NULL,
  `user_id` VARCHAR(64) NOT NULL,
  `email` VARCHAR(191) NOT NULL,
  `code_hash` VARCHAR(128) NOT NULL,
  `attempts` INT NOT NULL DEFAULT 0,
  `max_attempts` INT NOT NULL DEFAULT 5,
  `ip_address` VARCHAR(64) NOT NULL,
  `expires_at` VARCHAR(40) NOT NULL,
  `resend_available_at` VARCHAR(40) NOT NULL,
  `verified_at` VARCHAR(40) NULL,
  `invalidated_at` VARCHAR(40) NULL,
  `delivery_mode` VARCHAR(32) NOT NULL DEFAULT 'sandbox_outbox',
  `delivery_status` VARCHAR(40) NOT NULL DEFAULT 'terantre_outbox',
  `created_at` VARCHAR(40) NOT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_otp_challenges_user_active` (`user_id`, `created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `data_correction_requests` (
  `id` VARCHAR(64) NOT NULL,
  `personnel_id` VARCHAR(64) NOT NULL,
  `requester_user_id` VARCHAR(64) NOT NULL,
  `requester_name` VARCHAR(191) NOT NULL,
  `field_name` VARCHAR(80) NOT NULL,
  `current_value` TEXT NOT NULL,
  `requested_value` TEXT NOT NULL,
  `reason` TEXT NOT NULL,
  `evidence_file_id` VARCHAR(64) NULL,
  `status` VARCHAR(24) NOT NULL DEFAULT 'menunggu',
  `decided_by` VARCHAR(191) NULL,
  `decision_note` TEXT NULL,
  `decided_at` VARCHAR(40) NULL,
  `created_at` VARCHAR(40) NOT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_data_correction_requests_status` (`status`, `created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `document_history` (
  `id` VARCHAR(64) NOT NULL,
  `document_id` VARCHAR(64) NOT NULL,
  `action` VARCHAR(64) NOT NULL,
  `actor_name` VARCHAR(191) NOT NULL,
  `actor_role` VARCHAR(40) NOT NULL,
  `note` TEXT NULL,
  `created_at` VARCHAR(40) NOT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_document_history_doc` (`document_id`, `created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `trusted_devices` (
  `id` VARCHAR(64) NOT NULL,
  `user_id` VARCHAR(64) NOT NULL,
  `token_hash` VARCHAR(128) NOT NULL,
  `device_label` VARCHAR(191) NOT NULL,
  `ip_address` VARCHAR(64) NOT NULL,
  `user_agent` TEXT NOT NULL,
  `expires_at` VARCHAR(40) NOT NULL,
  `revoked_at` VARCHAR(40) NULL,
  `last_used_at` VARCHAR(40) NOT NULL,
  `created_at` VARCHAR(40) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_trusted_devices_token_hash` (`token_hash`),
  KEY `idx_trusted_devices_user` (`user_id`, `revoked_at`),
  CONSTRAINT `fk_trusted_devices_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE `documents`
  ADD COLUMN `source_type` VARCHAR(24) NOT NULL DEFAULT 'file',
  ADD COLUMN `external_url` TEXT NULL,
  ADD COLUMN `verification_status` VARCHAR(32) NOT NULL DEFAULT 'terverifikasi',
  ADD COLUMN `verified_by` VARCHAR(191) NULL,
  ADD COLUMN `verified_at` VARCHAR(40) NULL,
  ADD COLUMN `soft_deleted_at` VARCHAR(40) NULL;

ALTER TABLE `import_batches`
  ADD COLUMN `file_checksum` VARCHAR(128) NULL,
  ADD COLUMN `invitations_created_count` INT NOT NULL DEFAULT 0;

ALTER TABLE `announcements`
  ADD COLUMN `role_targets_json` LONGTEXT NULL,
  ADD COLUMN `send_email` TINYINT(1) NOT NULL DEFAULT 0,
  ADD COLUMN `scheduled_at` VARCHAR(40) NULL;

ALTER TABLE `email_campaigns`
  ADD COLUMN `processing_duration_ms` BIGINT NULL,
  ADD COLUMN `locked_by` VARCHAR(120) NULL,
  ADD COLUMN `locked_at` VARCHAR(40) NULL,
  ADD COLUMN `attempts` INT NOT NULL DEFAULT 0,
  ADD COLUMN `max_attempts` INT NOT NULL DEFAULT 3,
  ADD COLUMN `next_retry_at` VARCHAR(40) NULL,
  ADD COLUMN `last_error` TEXT NULL,
  ADD COLUMN `timezone` VARCHAR(64) NOT NULL DEFAULT 'Asia/Jakarta',
  ADD KEY `idx_email_campaigns_schedule` (`status`, `scheduled_at`);

ALTER TABLE `email_queue`
  ADD COLUMN `next_retry_at` VARCHAR(40) NULL,
  ADD COLUMN `max_attempts` INT NOT NULL DEFAULT 3,
  ADD COLUMN `cancelled_at` VARCHAR(40) NULL,
  ADD KEY `idx_email_queue_campaign_status` (`campaign_id`, `queue_status`, `next_retry_at`);

ALTER TABLE `tasks`
  ADD KEY `idx_tasks_status_deadline` (`status`, `deadline`);

-- Migration 19 Parity: Helpdesk 2-Way Thread + Routing, Emergency Contacts & Two-Person Approvals
CREATE TABLE IF NOT EXISTS `ticket_messages` (
  `id` VARCHAR(64) NOT NULL,
  `ticket_id` VARCHAR(64) NOT NULL,
  `sender_user_id` VARCHAR(64) NOT NULL,
  `sender_name` VARCHAR(191) NOT NULL,
  `sender_role` VARCHAR(40) NOT NULL,
  `is_staff` TINYINT(1) NOT NULL DEFAULT 0,
  `message` LONGTEXT NOT NULL,
  `attachment_file_id` VARCHAR(64) NULL,
  `attachment_file_name` VARCHAR(255) NULL,
  `attachment_mime_type` VARCHAR(120) NULL,
  `created_at` VARCHAR(40) NOT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_ticket_messages_ticket` (`ticket_id`, `created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `support_ticket_routing` (
  `category` VARCHAR(64) NOT NULL,
  `assignee_user_id` VARCHAR(64) NULL,
  `assignee_name` VARCHAR(191) NULL,
  `target_role` VARCHAR(40) NOT NULL DEFAULT 'sekretariat_nasional',
  `sla_hours` INT NOT NULL DEFAULT 24,
  `updated_by` VARCHAR(191) NULL,
  `updated_at` VARCHAR(40) NOT NULL,
  PRIMARY KEY (`category`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `emergency_contacts` (
  `id` VARCHAR(64) NOT NULL,
  `province_code` VARCHAR(16) NOT NULL,
  `agency_name` VARCHAR(191) NOT NULL,
  `service_type` VARCHAR(80) NOT NULL,
  `phone` VARCHAR(64) NOT NULL,
  `public_address` TEXT NULL,
  `service_hours` VARCHAR(120) NULL,
  `notes` TEXT NULL,
  `is_verified` TINYINT(1) NOT NULL DEFAULT 1,
  `verified_by` VARCHAR(191) NULL,
  `verified_at` VARCHAR(40) NULL,
  `created_by` VARCHAR(191) NOT NULL,
  `updated_at` VARCHAR(40) NOT NULL,
  `created_at` VARCHAR(40) NOT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_emergency_contacts_prov` (`province_code`, `agency_name`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `two_person_approvals` (
  `id` VARCHAR(64) NOT NULL,
  `action_type` VARCHAR(64) NOT NULL,
  `target_type` VARCHAR(64) NOT NULL,
  `target_id` VARCHAR(64) NOT NULL,
  `target_label` VARCHAR(191) NOT NULL,
  `payload_json` LONGTEXT NOT NULL,
  `reason` TEXT NOT NULL,
  `requested_by_id` VARCHAR(64) NOT NULL,
  `requested_by_name` VARCHAR(191) NOT NULL,
  `requested_by_role` VARCHAR(40) NOT NULL,
  `approved_by_id` VARCHAR(64) NULL,
  `approved_by_name` VARCHAR(191) NULL,
  `decision_note` TEXT NULL,
  `status` VARCHAR(24) NOT NULL DEFAULT 'menunggu',
  `created_at` VARCHAR(40) NOT NULL,
  `decided_at` VARCHAR(40) NULL,
  PRIMARY KEY (`id`),
  KEY `idx_two_person_status` (`status`, `created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE `support_tickets`
  ADD COLUMN `video_file_id` VARCHAR(64) NULL,
  ADD COLUMN `video_file_name` VARCHAR(255) NULL,
  ADD COLUMN `last_message_at` VARCHAR(40) NULL,
  ADD COLUMN `closed_reason` TEXT NULL;

ALTER TABLE `incidents`
  ADD COLUMN `follow_up_note` TEXT NULL,
  ADD COLUMN `evidence_file_id` VARCHAR(64) NULL,
  ADD COLUMN `evidence_file_name` VARCHAR(255) NULL,
  ADD COLUMN `updated_at` VARCHAR(40) NULL;

-- Migrations 20–21 Parity: Pusat Dokumen Resmi, TTE Internal, QR Verify, Sertifikat Massal, Inactive Reminders & Configurable Certificate Types
CREATE TABLE IF NOT EXISTS `document_certificate_types` (
  `code` VARCHAR(16) NOT NULL,
  `label` VARCHAR(191) NOT NULL,
  `description` TEXT NOT NULL,
  `is_system` TINYINT(1) NOT NULL DEFAULT 0,
  `is_active` TINYINT(1) NOT NULL DEFAULT 1,
  `sort_order` INT NOT NULL DEFAULT 10,
  `created_by` VARCHAR(191) NOT NULL DEFAULT 'system',
  `created_at` VARCHAR(40) NOT NULL,
  `updated_at` VARCHAR(40) NOT NULL,
  PRIMARY KEY (`code`),
  KEY `idx_doc_cert_types_active` (`is_active`, `sort_order`, `code`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `document_templates` (
  `id` VARCHAR(64) NOT NULL,
  `code` VARCHAR(64) NOT NULL,
  `document_kind` VARCHAR(64) NOT NULL,
  `name` VARCHAR(191) NOT NULL,
  `version` INT NOT NULL DEFAULT 1,
  `orientation` VARCHAR(16) NOT NULL DEFAULT 'portrait',
  `page_size` VARCHAR(16) NOT NULL DEFAULT 'A4',
  `letterhead_title` VARCHAR(191) NOT NULL,
  `letterhead_subtitle` VARCHAR(191) NOT NULL DEFAULT 'DUTA PELAJAR BERBUDAYA INDONESIA',
  `body_template` LONGTEXT NOT NULL,
  `footer_text` TEXT NOT NULL,
  `placeholders_json` LONGTEXT NOT NULL,
  `default_placement_json` LONGTEXT NOT NULL,
  `numbering_rule` VARCHAR(191) NOT NULL,
  `is_active` TINYINT(1) NOT NULL DEFAULT 1,
  `created_by` VARCHAR(191) NOT NULL,
  `created_at` VARCHAR(40) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_doc_tpl_code_ver` (`code`, `version`),
  KEY `idx_doc_templates_kind_active` (`document_kind`, `is_active`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `document_number_sequences` (
  `category_key` VARCHAR(64) NOT NULL,
  `period_key` VARCHAR(32) NOT NULL,
  `last_seq` INT NOT NULL DEFAULT 0,
  `updated_at` VARCHAR(40) NOT NULL,
  PRIMARY KEY (`category_key`, `period_key`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `official_documents` (
  `id` VARCHAR(64) NOT NULL,
  `verification_id` VARCHAR(64) NOT NULL,
  `document_number` VARCHAR(120) NULL,
  `legacy_document_id` VARCHAR(64) NULL,
  `document_kind` VARCHAR(64) NOT NULL,
  `type_code` VARCHAR(32) NOT NULL,
  `activity_code` VARCHAR(32) NULL,
  `title` VARCHAR(255) NOT NULL,
  `subject` TEXT NOT NULL,
  `description` LONGTEXT NOT NULL,
  `issued_date` VARCHAR(32) NOT NULL,
  `expires_at` VARCHAR(40) NULL,
  `issuer_user_id` VARCHAR(64) NOT NULL,
  `issuer_name` VARCHAR(191) NOT NULL,
  `signer_user_id` VARCHAR(64) NULL,
  `signer_name` VARCHAR(191) NOT NULL,
  `signer_title` VARCHAR(191) NOT NULL,
  `unit_or_region` VARCHAR(120) NOT NULL DEFAULT 'Nasional',
  `province_code` VARCHAR(16) NULL,
  `recipient_name` VARCHAR(191) NOT NULL DEFAULT '',
  `batch_code` VARCHAR(64) NOT NULL DEFAULT '',
  `template_id` VARCHAR(64) NULL,
  `template_version` INT NULL,
  `batch_id` VARCHAR(64) NULL,
  `status` VARCHAR(48) NOT NULL DEFAULT 'draft',
  `current_version` INT NOT NULL DEFAULT 1,
  `active_file_id` VARCHAR(64) NULL,
  `active_file_name` VARCHAR(255) NULL,
  `active_file_sha256` VARCHAR(128) NULL,
  `final_file_id` VARCHAR(64) NULL,
  `final_file_name` VARCHAR(255) NULL,
  `final_pdf_sha256` VARCHAR(128) NULL,
  `signature_trust_level` VARCHAR(48) NOT NULL DEFAULT 'satu_dpbi_internal_tte',
  `signature_placement_json` LONGTEXT NOT NULL,
  `inspection_status` VARCHAR(64) NOT NULL DEFAULT 'Memerlukan pemeriksaan manual',
  `inspection_report_json` LONGTEXT NOT NULL,
  `public_preview_allowed` TINYINT(1) NOT NULL DEFAULT 1,
  `private_scope` VARCHAR(32) NOT NULL DEFAULT 'organisasi',
  `owner_user_id` VARCHAR(64) NULL,
  `submitted_at` VARCHAR(40) NULL,
  `approved_by_id` VARCHAR(64) NULL,
  `approved_by_name` VARCHAR(191) NULL,
  `approved_at` VARCHAR(40) NULL,
  `signed_at` VARCHAR(40) NULL,
  `issued_at` VARCHAR(40) NULL,
  `revoked_by_id` VARCHAR(64) NULL,
  `revoked_by_name` VARCHAR(191) NULL,
  `revoked_at` VARCHAR(40) NULL,
  `revocation_reason_public` TEXT NULL,
  `revocation_reason_internal` TEXT NULL,
  `created_at` VARCHAR(40) NOT NULL,
  `updated_at` VARCHAR(40) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_official_docs_ver_id` (`verification_id`),
  UNIQUE KEY `uq_official_docs_number` (`document_number`),
  KEY `idx_official_docs_status` (`status`, `created_at`),
  KEY `idx_official_docs_kind` (`document_kind`, `issued_date`),
  KEY `idx_official_docs_issuer` (`issuer_user_id`),
  KEY `idx_official_docs_batch` (`batch_id`),
  KEY `idx_official_docs_legacy` (`legacy_document_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `document_versions` (
  `id` VARCHAR(64) NOT NULL,
  `document_id` VARCHAR(64) NOT NULL,
  `version_number` INT NOT NULL,
  `file_id` VARCHAR(64) NOT NULL,
  `file_name` VARCHAR(255) NOT NULL,
  `file_sha256` VARCHAR(128) NOT NULL,
  `is_signed_final` TINYINT(1) NOT NULL DEFAULT 0,
  `inspection_status` VARCHAR(64) NOT NULL DEFAULT 'Memerlukan pemeriksaan manual',
  `inspection_report_json` LONGTEXT NOT NULL,
  `change_note` TEXT NOT NULL,
  `uploaded_by_id` VARCHAR(64) NOT NULL,
  `uploaded_by_name` VARCHAR(191) NOT NULL,
  `created_at` VARCHAR(40) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_doc_ver_doc_num` (`document_id`, `version_number`),
  KEY `idx_doc_versions_doc` (`document_id`, `version_number`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `document_submissions` (
  `id` VARCHAR(64) NOT NULL,
  `document_id` VARCHAR(64) NOT NULL,
  `version_number` INT NOT NULL,
  `submitted_by_id` VARCHAR(64) NOT NULL,
  `submitted_by_name` VARCHAR(191) NOT NULL,
  `submitted_by_role` VARCHAR(40) NOT NULL,
  `submission_note` TEXT NOT NULL,
  `status` VARCHAR(32) NOT NULL DEFAULT 'menunggu',
  `created_at` VARCHAR(40) NOT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_doc_submissions_doc` (`document_id`, `created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `document_approvals` (
  `id` VARCHAR(64) NOT NULL,
  `document_id` VARCHAR(64) NOT NULL,
  `submission_id` VARCHAR(64) NULL,
  `batch_id` VARCHAR(64) NULL,
  `decision` VARCHAR(32) NOT NULL,
  `approver_user_id` VARCHAR(64) NOT NULL,
  `approver_name` VARCHAR(191) NOT NULL,
  `approver_role` VARCHAR(40) NOT NULL,
  `decision_note` TEXT NOT NULL,
  `inspected_preview` TINYINT(1) NOT NULL DEFAULT 1,
  `idempotency_key` VARCHAR(128) NULL,
  `created_at` VARCHAR(40) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_doc_approvals_idem` (`idempotency_key`),
  KEY `idx_doc_approvals_doc` (`document_id`, `created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `document_signatures` (
  `id` VARCHAR(64) NOT NULL,
  `document_id` VARCHAR(64) NOT NULL,
  `version_number` INT NOT NULL,
  `signer_user_id` VARCHAR(64) NOT NULL,
  `signer_name` VARCHAR(191) NOT NULL,
  `signer_title` VARCHAR(191) NOT NULL,
  `trust_level` VARCHAR(48) NOT NULL DEFAULT 'satu_dpbi_internal_tte',
  `provider_code` VARCHAR(48) NOT NULL DEFAULT 'satu_dpbi_internal',
  `provider_ref` VARCHAR(128) NULL,
  `placement_json` LONGTEXT NOT NULL,
  `document_hash_sha256` VARCHAR(128) NOT NULL,
  `reauth_verified` TINYINT(1) NOT NULL DEFAULT 0,
  `signed_at` VARCHAR(40) NOT NULL,
  `created_at` VARCHAR(40) NOT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_doc_signatures_doc` (`document_id`, `signed_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `document_verifications` (
  `id` VARCHAR(64) NOT NULL,
  `document_id` VARCHAR(64) NOT NULL,
  `verification_id` VARCHAR(64) NOT NULL,
  `document_number` VARCHAR(120) NULL,
  `verify_url` TEXT NOT NULL,
  `final_pdf_sha256` VARCHAR(128) NULL,
  `is_public_active` TINYINT(1) NOT NULL DEFAULT 0,
  `last_checked_at` VARCHAR(40) NULL,
  `check_count` INT NOT NULL DEFAULT 0,
  `created_at` VARCHAR(40) NOT NULL,
  `updated_at` VARCHAR(40) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_doc_ver_doc_id` (`document_id`),
  UNIQUE KEY `uq_doc_ver_vid` (`verification_id`),
  KEY `idx_doc_verifications_num` (`document_number`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `document_batches` (
  `id` VARCHAR(64) NOT NULL,
  `title` VARCHAR(255) NOT NULL,
  `document_kind` VARCHAR(64) NOT NULL DEFAULT 'sertifikat',
  `template_id` VARCHAR(64) NOT NULL,
  `template_version` INT NOT NULL DEFAULT 1,
  `cert_type_code` VARCHAR(16) NOT NULL DEFAULT 'PK',
  `batch_code` VARCHAR(32) NOT NULL DEFAULT 'A1',
  `year` INT NOT NULL,
  `signer_user_id` VARCHAR(64) NULL,
  `signer_name` VARCHAR(191) NOT NULL,
  `signer_title` VARCHAR(191) NOT NULL,
  `unit_or_region` VARCHAR(120) NOT NULL DEFAULT 'Nasional',
  `source_file_name` VARCHAR(255) NOT NULL DEFAULT '',
  `column_mapping_json` LONGTEXT NOT NULL,
  `total_rows` INT NOT NULL DEFAULT 0,
  `valid_rows` INT NOT NULL DEFAULT 0,
  `duplicate_rows` INT NOT NULL DEFAULT 0,
  `invalid_rows` INT NOT NULL DEFAULT 0,
  `issued_count` INT NOT NULL DEFAULT 0,
  `failed_count` INT NOT NULL DEFAULT 0,
  `status` VARCHAR(48) NOT NULL DEFAULT 'draft',
  `zip_file_id` VARCHAR(64) NULL,
  `zip_file_name` VARCHAR(255) NULL,
  `created_by_id` VARCHAR(64) NOT NULL,
  `created_by_name` VARCHAR(191) NOT NULL,
  `approved_by_id` VARCHAR(64) NULL,
  `approved_by_name` VARCHAR(191) NULL,
  `approved_at` VARCHAR(40) NULL,
  `decision_note` TEXT NULL,
  `created_at` VARCHAR(40) NOT NULL,
  `updated_at` VARCHAR(40) NOT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_doc_batches_status` (`status`, `created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `document_batch_items` (
  `id` VARCHAR(64) NOT NULL,
  `batch_id` VARCHAR(64) NOT NULL,
  `row_index` INT NOT NULL,
  `idempotency_key` VARCHAR(128) NOT NULL,
  `recipient_name` VARCHAR(191) NOT NULL,
  `cert_type_code` VARCHAR(16) NOT NULL,
  `batch_code` VARCHAR(32) NOT NULL,
  `year` INT NOT NULL,
  `activity_name` VARCHAR(255) NOT NULL,
  `issued_date` VARCHAR(32) NOT NULL,
  `signer_title` VARCHAR(191) NOT NULL,
  `notes` TEXT NOT NULL,
  `payload_json` LONGTEXT NOT NULL,
  `status` VARCHAR(32) NOT NULL DEFAULT 'menunggu',
  `error_message` TEXT NULL,
  `assigned_document_id` VARCHAR(64) NULL,
  `assigned_document_number` VARCHAR(120) NULL,
  `assigned_verification_id` VARCHAR(64) NULL,
  `attempts` INT NOT NULL DEFAULT 0,
  `created_at` VARCHAR(40) NOT NULL,
  `updated_at` VARCHAR(40) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_doc_batch_item_idem` (`idempotency_key`),
  KEY `idx_doc_batch_items_batch` (`batch_id`, `status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `document_audit_logs` (
  `id` VARCHAR(64) NOT NULL,
  `document_id` VARCHAR(64) NULL,
  `batch_id` VARCHAR(64) NULL,
  `action` VARCHAR(80) NOT NULL,
  `from_status` VARCHAR(48) NULL,
  `to_status` VARCHAR(48) NULL,
  `version_number` INT NULL,
  `actor_user_id` VARCHAR(64) NOT NULL,
  `actor_name` VARCHAR(191) NOT NULL,
  `actor_role` VARCHAR(40) NOT NULL,
  `note` TEXT NOT NULL,
  `metadata_json` LONGTEXT NOT NULL,
  `created_at` VARCHAR(40) NOT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_doc_audit_doc` (`document_id`, `created_at`),
  KEY `idx_doc_audit_batch` (`batch_id`, `created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `document_attachments` (
  `id` VARCHAR(64) NOT NULL,
  `document_id` VARCHAR(64) NOT NULL,
  `file_id` VARCHAR(64) NOT NULL,
  `file_name` VARCHAR(255) NOT NULL,
  `mime_type` VARCHAR(120) NOT NULL,
  `size_bytes` BIGINT NOT NULL DEFAULT 0,
  `uploaded_by_id` VARCHAR(64) NOT NULL,
  `created_at` VARCHAR(40) NOT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_doc_attachments_doc` (`document_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `notification_preferences` (
  `user_id` VARCHAR(64) NOT NULL,
  `email_dokumen` TINYINT(1) NOT NULL DEFAULT 1,
  `email_proposal` TINYINT(1) NOT NULL DEFAULT 1,
  `email_tugas` TINYINT(1) NOT NULL DEFAULT 1,
  `email_kegiatan` TINYINT(1) NOT NULL DEFAULT 1,
  `email_pengingat_aktif` TINYINT(1) NOT NULL DEFAULT 1,
  `updated_at` VARCHAR(40) NOT NULL,
  PRIMARY KEY (`user_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `inactive_reminder_logs` (
  `id` VARCHAR(64) NOT NULL,
  `user_id` VARCHAR(64) NOT NULL,
  `email` VARCHAR(191) NOT NULL,
  `stage_days` INT NOT NULL,
  `login_anchor_at` VARCHAR(40) NOT NULL,
  `status` VARCHAR(32) NOT NULL,
  `delivery_mode` VARCHAR(32) NOT NULL DEFAULT 'sandbox_outbox',
  `error_message` TEXT NULL,
  `campaign_id` VARCHAR(64) NULL,
  `sent_at` VARCHAR(40) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_inactive_rem_window` (`user_id`, `stage_days`, `login_anchor_at`),
  KEY `idx_inactive_rem_user` (`user_id`, `sent_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `inactive_reminder_exclusions` (
  `user_id` VARCHAR(64) NOT NULL,
  `reason` TEXT NOT NULL,
  `excluded_by_id` VARCHAR(64) NOT NULL,
  `excluded_by_name` VARCHAR(191) NOT NULL,
  `created_at` VARCHAR(40) NOT NULL,
  PRIMARY KEY (`user_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Default Seeds for Certificate Types, Routing & System Settings (v4.4.0)
INSERT IGNORE INTO `document_certificate_types` (`code`, `label`, `description`, `is_system`, `is_active`, `sort_order`, `created_by`, `created_at`, `updated_at`) VALUES
('PK', 'Sertifikat Pengukuhan / Penghargaan', 'Penetapan pengukuhan atau penghargaan resmi Duta Pelajar Berbudaya Indonesia', 1, 1, 10, 'system', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z'),
('PG', 'Sertifikat Penghargaan Khusus', 'Apresiasi khusus atas prestasi, kontribusi budaya, atau pengabdian unggul', 1, 1, 20, 'system', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z'),
('PT', 'Sertifikat Partisipasi', 'Keikutsertaan aktif dalam seminar, lokakarya, festival, atau program resmi DPBI', 1, 1, 30, 'system', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z'),
('KP', 'Sertifikat Kepanitiaan', 'Tugas dan kontribusi sebagai panitia pelaksana kegiatan resmi DPBI', 1, 1, 40, 'system', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z');

INSERT IGNORE INTO `support_ticket_routing` (`category`, `assignee_user_id`, `assignee_name`, `target_role`, `sla_hours`, `updated_by`, `updated_at`) VALUES
('bug_fungsional', NULL, NULL, 'super_admin', 12, 'system', '2026-01-01T00:00:00.000Z'),
('kesalahan_akses', NULL, NULL, 'super_admin', 8, 'system', '2026-01-01T00:00:00.000Z'),
('data_tidak_sesuai', NULL, NULL, 'sekretariat_nasional', 24, 'system', '2026-01-01T00:00:00.000Z'),
('kendala_unggah', NULL, NULL, 'super_admin', 12, 'system', '2026-01-01T00:00:00.000Z'),
('kinerja_lambat', NULL, NULL, 'super_admin', 24, 'system', '2026-01-01T00:00:00.000Z'),
('saran_perbaikan', NULL, NULL, 'sekretariat_nasional', 72, 'system', '2026-01-01T00:00:00.000Z');

INSERT IGNORE INTO `system_settings` (`key`, `value`, `updated_at`) VALUES
('duta_auto_approve', 'false', '2026-01-01T00:00:00.000Z'),
('invite_expiry_hours', '72', '2026-01-01T00:00:00.000Z'),
('require_sekretariat_duta_review', 'true', '2026-01-01T00:00:00.000Z'),
('maintenance_title', 'Portal Sedang Dalam Pemeliharaan Terjadwal', '2026-01-01T00:00:00.000Z'),
('maintenance_eta', '', '2026-01-01T00:00:00.000Z'),
('maintenance_contact', 'sekretariat@dpbi.or.id', '2026-01-01T00:00:00.000Z'),
('maintenance_block_public', 'false', '2026-01-01T00:00:00.000Z'),
('otp_required', 'true', '2026-01-01T00:00:00.000Z'),
('inactive_reminder_enabled', 'true', '2026-01-01T00:00:00.000Z'),
('inactive_reminder_daily_limit', '50', '2026-01-01T00:00:00.000Z'),
('doc_numbering_prefix', 'DPBI', '2026-01-01T00:00:00.000Z'),
('official_doc_footer_text', 'Untuk memastikan keaslian dokumen ini, silakan lakukan verifikasi digital melalui sistem resmi Duta Pelajar Berbudaya Indonesia dengan memindai QR Code yang tersedia kemudian masukkan nomor dokumen sesuai yang tertera. Dokumen yang terdaftar dan valid akan otomatis muncul pada sistem database resmi DPBI. Segala bentuk pemalsuan, pengubahan data, maupun penggunaan tanpa izin di luar ketentuan organisasi bukan menjadi tanggung jawab Duta Pelajar Berbudaya Indonesia.', '2026-01-01T00:00:00.000Z');

SET FOREIGN_KEY_CHECKS = 1;


