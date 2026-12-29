# Arsitektur Penyempurnaan SATU DPBI v5.0.0

Prinsip Utama: **Penyempurnaan Menyeluruh & Non-Destruktif (*Upgrade In-Place*)**.  
Target: Menyatukan desain Light/Dark Glassmorphism, memperketat kualitas UX, mengonsolidasikan modul ganda ke *"Satu Sumber Data Utama, Banyak Tampilan"*, memperkuat otomatisasi operasional, serta memperluas Hub API Multi-Tenant menuju **v5.0.0**.

## 1. Skema Database & Migrasi 42 (Idempoten & Aman WAL)
Migration 42 berjalan idempoten di atas Migration 41 dengan fungsi rollback `rollbackMigration42` untuk pengujian:
1. **`system_settings`**:
   - `default_batch_duration_months = '3'`
   - `map_category_colors` (JSON palet warna kategori provinsi yang dapat dikustomisasi admin)
   - `app_version = '5.0.0'`
   - Penyesuaian non-destruktif angkatan berstatus `perencanaan` atau `aktif` bila perlu tanpa menyentuh angkatan historis `selesai`/`arsip`.
2. **`flagship_programs`**:
   - Kolom `logo_file_id TEXT`, `logo_url TEXT`, `is_archived INTEGER NOT NULL DEFAULT 0`.
   - Mengarsipkan bersih referensi historis `Program PJ` dari katalog aktif tanpa menghapus catatan lampau.
3. **`announcements`**:
   - Kolom `pin_expires_at TEXT` agar pin otomatis terlepas oleh penjadwal & saat query bila waktu lewat.
4. **`lkl_obligations`**:
   - Tabel wajib `UNIQUE(proposal_id)` menyimpan `id`, `proposal_id`, `reference_number`, `activity_title`, `province_code`, `organizer_user_id`, `organizer_personnel_id`, `activity_completed_at`, `due_at` (`+7 hari / 168 jam`), `status` (`menunggu` / `terlambat` / `terpenuhi`), `lkl_report_id`, `fulfilled_at`, `last_reminded_at`, `created_at`, `updated_at`.
5. **`document_share_links` & `document_access_logs`**:
   - Mendukung mode `public`, `login`, dan `role`, `allowed_roles_json`, token ter-hash (`token_hash`), `expires_at`, `revoked_at`, `access_count`, dan log akses aman (tanpa bocor path disk).
6. **`api_tenants`, `api_tenant_records`, `api_tenant_files`, `api_tenant_webhooks`, `api_tenant_webhook_logs`**:
   - Kolom `tenant_id` pada `api_integrations`, `api_keys`, `api_usage_logs`.
   - Isolasi ketat berbasis `tenant_id` pada seluruh endpoint CRUD, upload/unduh file tenant, pengiriman webhook bertanda tangan HMAC, dan kuota per-tenant.

## 2. Pemisahan Rute & Konsolidasi UI
- **Navbar Publik Scroll-Aware**: Tersembunyi pada `scrollY === 0` (`opacity-0 -translate-y-full pointer-events-none`) menggunakan `fixed top-0 inset-x-0` agar nol CLS; muncul mulus saat digulir ke bawah dengan dropdown terstruktur (`Publikasi` -> Berita, Artikel, Opini, Dokumen, Pengumuman).
- **Auth (`/login`, `/forgot-password`, `/reset-password`, `/aktivasi`)**:
  - Panel kiri Desktop Login berisi identitas institusional DPBI, ringkasan fitur aman, dan ilustrasi proporsional tanpa ruang kosong janggal.
  - Mendukung redirect kembali (`pendingRedirectPath`) ke tautan dokumen/halaman asal setelah berhasil login.
- **Pemisahan Formulir Builder**:
  - `/formulir/:slug` -> halaman pengisian publik/internal dengan progress multi-seksi, validasi, & autosave.
  - `/formulir-builder` -> daftar & manajemen formulir.
  - `/formulir-builder/buat` (dan alias `/formulir/buat`) -> kreator formulir terdedikasi.
  - `/formulir-builder/:id/edit` -> editor field (11+ tipe), drag-and-drop urutan, percabangan, pratinjau.
  - `/formulir-builder/:id/tanggapan` -> tabel tanggapan, analitik ringkas, ekspor `.xlsx` & `.csv`.
- **Kalender Terpadu**:
  - Satu layanan API sumber kalender (`org_events`, `editorial_schedule`, `task_deadlines`, `proposal_events`, `mou_expiry`) yang dipakai bersama oleh `/kalender` dan `/kalendar-editorial` serta memublikasikan agenda publik otomatis.
- **Struktur Organisasi Yayasan vs DPBI**:
  - Tampilan pohon organisasi memisahkan kotak tingkat atas **Yayasan (Pihak Naungan / Dewan Pembina — non-operasional)** dengan garis putus-putus koordinasi pembinaan terhadap **Hierarki Operasional DPBI** (`Founder → Co-Founder → Pengurus Nasional → Sekretariat/Bidang → Koordinator Wilayah → Duta`).
- **Ekspor Peta Indonesia**:
  - Ekspor bersih resolusi tinggi **PNG, JPG, PDF, SVG** merender judul, lencana DPBI, legenda kategori warna, tanggal pembaruan, dan atribusi tanpa terpotong.
