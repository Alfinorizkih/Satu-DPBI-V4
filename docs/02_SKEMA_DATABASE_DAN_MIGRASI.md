# BAGIAN XX — 02. SKEMA DATABASE & MIGRASI (MIGRASI 44)

**Engine Aktif**: Node.js built-in `node:sqlite` (`DatabaseSync`) dengan mode `WAL`, `synchronous = NORMAL`, `foreign_keys = ON`, dan `busy_timeout = 10000`.

---

## 1. Penambahan Tabel Infrastruktur Pusat (Migration 44 — `server/db.ts`)

| Kelompok | Nama Tabel | Fungsi Utama | Relasi & Isolasi Kunci |
|---|---|---|---|
| **Aplikasi Registry** | `api_integrations` | Profil aplikasi terdaftar, siklus hidup 7 tahap (`draft`, `menunggu_persetujuan`, `disetujui`, `aktif`, `sandbox`, `suspended`, `revoked`), kuota DB/Storage/Email | `tenant_id` terhubung ke `api_tenants`; hanya `aktif` diizinkan pada endpoint produksi |
| **DBaaS Terisolasi** | `platform_db_spaces` | Ruang database logis terpisah per aplikasi beserta batas baris & ukuran | `tenant_id UNIQUE` |
| **DBaaS Terisolasi** | `platform_db_tables` | Definisi tabel & skema kolom JSON (`columns_json`) per aplikasi | `space_id`, `tenant_id`, indeks unik `(tenant_id, table_name)` |
| **DBaaS Terisolasi** | `platform_db_rows` | Baris data JSON per tabel dengan `external_ref`, *versioning*, dan `soft_deleted_at` | `tenant_id`, `table_id`; seluruh query gateway wajib menyertakan filter `tenant_id` |
| **Storage SaaS** | `platform_storage_buckets` | Bucket publik maupun privat terisolasi per aplikasi | `(tenant_id, bucket_slug)` |
| **Storage SaaS** | `platform_storage_objects` | Metadata objek berkas, checksum SHA-256, visibilitas, versi aktif, `soft_deleted_at` | Merujuk ke `stored_files.id` |
| **Storage SaaS** | `platform_storage_versions` | Riwayat seluruh versi unggahan objek berkas | `object_id`, `tenant_id` |
| **Storage SaaS** | `platform_signed_urls` | Token HMAC signed URL dengan `expires_at`, `max_uses`, dan `used_count` | `object_id`, `tenant_id` |
| **Email Engine** | `email_suppression_list` | Daftar alamat *bounced* / *unsubscribed* yang dilewati/ditandai `Suppressed` | `email UNIQUE` |
| **Email Engine** | `platform_email_dispatches` | Riwayat pengiriman email tunggal/massal, provider aktif, status (`Queued`, `Sent`, `Suppressed`, `Failed`, `Unconfigured`) | `tenant_id`, `job_id` |
| **Antrean & Job** | `platform_jobs` | Antrean background job untuk bulk email, webhook delivery, import/export, sinkronisasi | `status`, `attempts`, `max_attempts`, `next_run_at` |
| **Import/Export** | `platform_import_jobs` | Staging impor CSV/XLSX/ZIP, ringkasan dry-run, baris tervalidasi, & snapshot *rollback* | `tenant_id`, `target_table`, `rollback_payload_json` |
| **Import/Export** | `platform_export_jobs` | Tugas ekspor CSV/JSON/XLSX/ZIP/PDF dan token unduhan berbatas waktu | `tenant_id`, `download_token_hash` |
| **Two-Way Webhook** | `platform_webhook_inbound_logs` | Log *inbound* dari aplikasi eksternal beserta verifikasi HMAC, timestamp, & `delivery_id` | `(tenant_id, delivery_id)` untuk *idempotency* anti-duplikat |
| **Seleksi Nasional** | `selection_batches` | Periode seleksi, bobot rubrik 3 tahap (`rubric_json`), `passing_grade`, & *override* status | Terhubung opsional ke `batches.id` |
| **Seleksi Nasional** | `selection_schedules` | Jadwal per tahap seleksi (`pendaftaran`, `administrasi`, `cbt`, `video_profil`, `pengumuman`) | Waktu disimpan ISO UTC dan diformat ke `Asia/Jakarta` (WIB) |
| **Seleksi Nasional** | `selection_participants` | Peserta seleksi eksternal, skor akhir berbobot, peringkat, flag konflik, & status persetujuan | `approval_status`, `synced_personnel_id -> personnel.id` |
| **Seleksi Nasional** | `selection_stage_results` | Skor per tahap dengan `result_version` (immutable audit trail) | `participant_id`, `stage_key` |
| **Seleksi Nasional** | `selection_announcements` | Pengumuman seleksi bertingkat (publik/batch/tahap/personal/internal) | `selection_batch_id` |
| **Seleksi Nasional** | `selection_sync_logs` | Log setiap percobaan sinkronisasi ke tabel `personnel` termasuk penyebab gagal untuk *retry* | `selection_batch_id`, `participant_id` |
| **Reliabilitas** | `platform_incidents` | Manajemen insiden layanan (`Terbuka`, `Investigasi`, `Mitigasi`, `Resolved`) + RCA | `affected_service`, `severity` |
| **Reliabilitas** | `platform_alert_rules` & `platform_alerts` | Aturan ambang metrik otomatis dan riwayat peringatan yang terpicu/diakui | `rule_key`, `acknowledged_by` |

---

## 2. Tabel Dokumen Terbit & Retensi yang Diperluas (`official_documents`)

Mendukung alur **Ubah Dokumen Terbit**, **Cabut Dokumen**, **Hapus Sementara (Trash)**, dan **Hapus Permanen (Tombstone)**:
- `official_documents` menyimpan `verification_id`, `document_number` (unik permanen — tidak pernah dipakai ulang setelah dicabut atau dihapus), `current_version`, `active_file_id`, `final_file_id`, `final_pdf_sha256`, `deleted_at`, `deleted_retention_until`, `revoked_at`, serta `reissued_from_id` / `replaced_by_id`.
- `document_versions` menyimpan riwayat setiap revisi berkas maupun metadata beserta `sha256` lama agar verifikasi QR tetap konsisten dan dapat diaudit.
- `deleted_document_tombstones` mempertahankan jejak verifikasi publik ketika dokumen sudah dihapus permanen agar tautan lama **tidak pernah** kembali valid.

---

## 3. Strategi Kesiapan Migrasi ke PostgreSQL (Tahap Lanjutan)

1. Seluruh ID primer memakai `TEXT` UUID string (bukan *auto-increment integer* spesifik SQLite).
2. Kolom terstruktur semi-dinamis disimpan sebagai JSON string standar (`columns_json`, `data_json`, `rubric_json`, `metadata_json`) yang siap dipetakan ke `JSONB` pada PostgreSQL.
3. Timestamp seragam memakai ISO-8601 UTC (`YYYY-MM-DDTHH:mm:ss.sssZ`) dan dikonversi di layer aplikasi ke `Asia/Jakarta` (WIB).
4. Pemisahan tabel inti SATU DPBI dengan tabel platform terisolasi `tenant_id` memudahkan pemisahan *schema* / *row-level security (RLS)* PostgreSQL apabila skala lalu lintas menuntut migrasi database eksternal.
