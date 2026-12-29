# CHANGELOG — SATU DPBI v5.0.0

Tanggal Rilis: 28 Desember 2026  
Versi Sebelumnya: `4.13.0`  
Versi Target: `5.0.0`  
Skema Basis Data: Migrasi `#42` (`v500_glassmorphism_multitenant_lkl_docs_calendar`)

---

## Ringkasan Perubahan Utama

Versi **5.0.0** merupakan pembaruan menyeluruh (*upgrade in-place*, non-destruktif) untuk platform **SATU DPBI** yang menyatukan desain antarmuka Light/Dark Glassmorphism, mengonsolidasikan modul kalender dan formulir, menambahkan kepatuhan LKL wajib 7 hari, tautan berbagi dokumen ter-scope, serta memperluas **API Integration Center** menjadi **Hub API Multi-Tenant** dengan spesifikasi OpenAPI 3.1 dan webhook bertanda tangan HMAC-SHA256.

---

## 1. Basis Data & Migrasi (`server/db.ts`)

### Migrasi `#42` (Idempoten & Non-Destruktif)
- **Penambahan Kolom pada Tabel Eksisting**:
  - `flagship_programs`: `logo_file_id`, `logo_url`, `is_archived`, `archived_at`, `archived_by`
  - `announcements`: `pin_expires_at`
  - `organization_positions`: `governance_layer` (`'operasional'` | `'yayasan_pembina'`)
  - `api_integrations`, `api_keys`, `api_usage_logs`: `tenant_id`
  - `curated_gallery`, `stored_files`: `soft_deleted_at`, `soft_deleted_by`, `soft_deleted_reason`
- **Tabel & Indeks Baru**:
  - `lkl_obligations` (+ `idx_lkl_obligations_status`, `idx_lkl_obligations_org`) — kewajiban LKL otomatis 7 hari (168 jam) setelah kegiatan disetujui/selesai.
  - `document_share_links` (+ `idx_doc_share_doc`) & `document_access_logs` (+ `idx_doc_access_doc`) — tautan berbagi dokumen berbatas peran/waktu dengan audit akses tanpa ekspos path disk.
  - `api_tenants`, `api_tenant_records` (+ `idx_tenant_records_scope`), `api_tenant_files` (+ `idx_tenant_files_scope`), `api_tenant_webhooks` (+ `idx_tenant_webhooks_scope`), `api_tenant_webhook_logs` (+ `idx_tenant_webhook_logs_scope`) — isolasi data & berkas multi-tenant.
- **Pembaruan Pengaturan Sistem & Data Non-Destruktif**:
  - `system_settings.app_version` diperbarui ke `'5.0.0'`.
  - `system_settings.default_batch_duration_months` disesuaikan ke `'3'` bulan (dengan proteksi leap-year clamping); angkatan historis (`batch-1`, `batch-2`, `selesai`/`arsip`) tidak diubah.
  - `system_settings.map_category_colors` menyimpan palet warna kategori peta provinsi yang dapat dikonfigurasi admin.
  - Pemisahan layer struktur `organization_positions` untuk Yayasan (`yayasan_pembina`) vs hierarki operasional DPBI.
  - Pengarsipan non-destruktif referensi `Program PJ` (`is_archived = 1`, `is_public = 0`) tanpa menghapus data historis.
- **Fungsi Rollback & Keamanan WAL**:
  - Menyediakan `rollbackMigration42(db)`, `createWalSafeSqliteSnapshot(db, destFilePath)` (`VACUUM INTO`), dan `verifySqliteSnapshotIntegrity(snapshotPath)` (`PRAGMA integrity_check` & `PRAGMA foreign_key_check`).

---

## 2. Backend, Keamanan & Otomatisasi

- **Kewajiban LKL 7 Hari (`server/routes_modules.ts`, `server/v500Helpers.ts`)**:
  - Penciptaan otomatis entri `lkl_obligations` ketika proposal disetujui/diselesaikan melalui `POST /api/proposals/:id/decide`.
  - Pelacakan status `menunggu`, `terlambat`, dan `terpenuhi` pada `GET /api/lkl/obligations`, serta pemenuhan otomatis saat LKL diunggah/terhubung.
- **Tautan Berbagi Dokumen Terkontrol (`server/routes_programs_correspondence.ts`)**:
  - Pembuatan share link dengan mode visibilitas `public`, `login`, dan `role`, pencabutan link (`410 Gone` setelah dicabut), dan pencatatan `document_access_logs`.
- **Kalender Terpadu (`server/routes_modules.ts`)**:
  - Konsolidasi `buildUnifiedCalendarSnapshot` untuk `org_events`, `editorial_schedule`, `task_deadlines`, `proposal_events`, dan `mou_expiry`.
  - **Perbaikan Bug**: Filter `picFilter` pada `GET /api/calendar?pic=...` kini mencocokkan `raw?.pic_name`, `raw?.organizer`, dan `title` selain `location`/`description`.
- **Arsip Program Unggulan (`server/routes_programs_correspondence.ts`)**:
  - **Perbaikan Bug**: `PATCH /api/programs/:id` menyinkronkan kolom `is_archived`, `archived_at`, dan `archived_by` saat `isArchived` atau `status === 'diarsipkan'` dikirim, serta mendukung unggah logo program.
- **Pengelolaan Sampah, Media Guard, & Storage (`server/routes_modules.ts`)**:
  - Proteksi `HTTP 409` saat menghapus media yang masih dirujuk entitas aktif, dengan dukungan `?force=1` dan pemulihan dari Sampah (*Trash*).
  - Pembersih file yatim (*storage orphan cleaner*), dry-run preview pemangkasan backup (`prune-preview` dengan `protectedBackups`), serta pembatasan kedaluwarsa pin pengumuman (`pin_expires_at`).
- **Diagnostik Mendalam & Validasi Email**:
  - Pemeriksaan kesehatan 9 komponen real-time (`/api/system/status/deep`), penjadwal WIB, dan validator variabel template email (`{{var}}`).
- **Hub API Multi-Tenant & OpenAPI 3.1 (`server/routes_api_gateway.ts`)**:
  - Endpoint terisolasi `/api/v1/tenant/*` (CRUD records, upload/unduh file dengan kuota penyimpanan & kuota harian, manajemen webhook).
  - Pengiriman webhook anti-SSRF dengan header tanda tangan Stripe-style `X-DPBI-Signature-256: t=<timestampSec>,v1=<hex64>`.
  - Penolakan `?api_key=` pada query string (`HTTP 401`) demi keamanan; wajib menggunakan `Authorization: Bearer dpbi_live_...`.
  - Spesifikasi OpenAPI 3.1 live pada `GET /api/v1/docs`.

---

## 3. Antarmuka & Pengalaman Pengguna (UI/UX)

- **Sistem Desain Light (`#FFFFFF`) & Dark Mode (`#09090B`) Glassmorphism (`src/index.css`)**:
  - Konfigurasi `@custom-variant dark (&:where(.dark, .dark *));`, tipografi `'Plus Jakarta Sans'`, `'DM Sans'`, dan `'JetBrains Mono'`, angka tabular, kartu kaca tunggal bebas penumpukan metadata berlebih.
- **Portal Publik (`PublicChrome.tsx`, `PublicPortalPage.tsx`, `PublicPromoBanner.tsx`)**:
  - Navbar publik `sticky top-0` tetap tampil konsisten pada `/` dan seluruh subhalaman, menghilangkan tombol pengubah tema ganda di area hero.
  - Kartu promo banner mobile khusus (`sm:hidden`) agar informasi terbaca jelas pada layar sempit (`390px`) tanpa mengecilkan teks SVG secara mikroskopis.
  - Peta interaktif 38 provinsi Indonesia dengan warna kategori terkonfigurasi dan ekspor beresolusi tinggi (PNG, JPG, PDF, SVG).
- **Konsolidasi Halaman Internal**:
  - Pemisahan alur **Form Builder** (`/formulir/:slug`, `/formulir-builder`, `/formulir-builder/buat`, `/formulir-builder/:id/edit`, `/formulir-builder/:id/tanggapan`).
  - **API Integration Center & Multi-Tenant Hub** (`/pengaturan/integrasi`) lengkap dengan tab `Multi-Tenant & Webhook` dan `OpenAPI 3.1 & Dokumentasi v1`.
  - **Pusat Kendali Sistem, Storage & Audit** (`/status-sistem`) dengan panel pemeriksaan 9 komponen real-time dan indikator skema `#42`.

---

## 4. Pengujian & Jaminan Mutu

- **Unit & Integrasi**: Total **217 / 217** pengujian lulus (`npm test`), mencakup seluruh regresi v4.5–v4.13 ditambah suite baru `server/v500_helpers.test.ts` (6 unit test) dan `server/v500.integration_audit.test.ts` (7 end-to-end integration test `I1`–`I7`).
- **Pemeriksaan Tipe & Keamanan**: `tsc --noEmit` bebas galat; `npm audit --omit=dev --audit-level=high` 0 kerentanan.
- **Verifikasi Browser Nyata (Playwright Chromium)**: Diuji pada viewport desktop (`1440×900`) dan mobile (`390×844`) untuk portal publik (Light/Dark), peta provinsi, `/status-sistem`, `/pengaturan/integrasi`, dan `/formulir-builder` tanpa galat konsol JavaScript maupun horizontal overflow.
