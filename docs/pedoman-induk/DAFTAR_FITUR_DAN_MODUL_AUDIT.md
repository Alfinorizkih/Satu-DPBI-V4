# DAFTAR FITUR DAN MODUL HASIL AUDIT SATU DPBI v4.13.0

**Tanggal Audit:** 27 Desember 2026  
**Basis Pemeriksaan:** Repository aktual `SATU DPBI` (`package.json` v4.13.0), skema SQLite WAL (`182` tabel, `41` migrasi), dan `755` definisi endpoint Express.

---

## 1. Ringkasan Statistik Sistem Terverifikasi

| Komponen Audit | Jumlah Aktual | Sumber Kebenaran |
| --- | ---: | --- |
| Tabel Database SQLite (WAL) | 182 | `sqlite_master` via `server/db.ts` |
| Tabel Referensi Skema MySQL (Subset v4.4.0) | 86 | `database/schema_mysql.sql` |
| Riwayat Migrasi Database | 41 | Tabel `schema_migrations` (Versi 1–41) |
| Definisi Endpoint HTTP Express | 755 | `server.ts` + 17 berkas router/modul |
| Peran RBAC Internal (`RoleCode`) | 8 | `src/lib/rbac.ts` (`BASE_ROLE_PERMISSIONS`) |
| Bidang Resmi Pengurus Nasional | 6 | `OFFICIAL_BIDANGS` di `src/lib/rbac.ts` |
| Unit Struktur Organisasi | 10 | Tabel `organization_units` |
| Job Otomatisasi Terjadwal (`automation_jobs`) | 19 | `server/scheduler.ts` & tabel `automation_jobs` |
| Aturan Otomatisasi Event-Driven (`automation_rules`) | 14 | `server/automationEngine.ts` |
| Jenis Dokumen Resmi (`official_document_types`) | 13 | `server/routes_doc_verify.ts` |
| Jenis Sertifikat (`document_certificate_types`) | 4 | `server/routes_doc_verify.ts` |
| Templat Email HTML (`email_templates`) | 69 | `server/email.ts` & tabel `email_templates` |
| Kunci Pengaturan Sistem (`system_settings`) | 39 | Tabel `system_settings` |
| Provinsi Terdaftar & Chat Wilayah | 38 | Tabel `provinces` & `room-prov-XX` |
| Rute Halaman Publik Terdaftar | 51 | `isPublicWebsitePath()` di `src/lib/routes.ts` |
| Rute Halaman Portal Internal Terdaftar | 98 | `matchPrivateRoute()` di `src/lib/routes.ts` |

---

## 2. Inventaris Modul Aplikasi & Fitur Terverifikasi

### A. Portal Publik, Verifikasi & Redaksi
1. **Portal Beranda & Identitas DPBI (`/`, `/tentang`, `/wilayah`, `/direktori`, `/program`)**: Statistik publik ber-cache, direktori duta/pengurus bebas-PII, profil 38 provinsi, program unggulan, serta pengalihan tautan warisan `verify.dutapelajarberbudaya.web.id` ke `/verify`.
2. **Portal Verifikasi Dokumen Publik (`/verify`, `/verify/:id`, `/verify/valid/:id`, `/verify/invalid/:id`)**: Mendukung 4 metode verifikasi (Input ID/Nomor Surat, Kamera QR `jsQR`, Unggah Gambar QR, Unggah PDF/DOCX dengan pencocokan SHA-256). Berkas diblokir `HTTP 410` jika dokumen dicabut.
3. **Pustaka Dokumen & SOP Publik (`/pustaka-dokumen`, `/pustaka-sop`)**: Menampilkan dokumen resmi bertanda publik serta SOP organisasi tanpa mengekspos berkas privat.
4. **Portal Kemitraan Terpisah (`/mitra`)**: Menggunakan tabel `partner_accounts`, `partner_sessions`, cookie khusus `dpbi_partner_sid`, serta pengajuan kolaborasi eksternal terpisah dari RBAC internal.
5. **Berita, Artikel, Opini, Galeri, & Formulir Publik (`/berita`, `/artikel`, `/opini`, `/galeri`, `/formulir/:id`)**: Dilengkapi RSS, Google News Sitemap, JSON-LD SEO, tanda air galeri, dan pelacakan keterisian formulir dinamis.
6. **Aktivasi Undangan & Pemulihan Akun (`/aktivasi`, `/forgot-password`, `/reset-password`, `/admin-access`, `/superadmin-access`)**: Token aktivasi sekali pakai, reset sandi via email/token, OTP tantangan HttpOnly, Trusted Device 30 hari, serta jalur darurat pemeliharaan.

### B. Portal Internal & Tata Kelola Organisasi
1. **Beranda, Dashboard & Analitik Dampak (`/beranda`, `/dashboard`, `/analitik`, `/aktivitas-saya`)**: KPI nasional, grafik rekap wilayah (Recharts), agenda terdekat, dan analitik keterlibatan.
2. **Struktur Organisasi, Dewan Pembina & Pengurus Wilayah (`/organisasi`, `/pengurus-wilayah`)**: Kelola 10 unit organisasi, 6 Bidang Pengurus Nasional, delegasi sementara, izin temporer Super Admin, serta pengurus wilayah 38 provinsi.
3. **Manajemen Personalia & Verifikasi Dokumen Pribadi (`/personalia`, `/personalia/import`, `/profil`)**: 64 kolom profil personalia, pemisahan identitas akun vs personalia, pembuatan kode anggota CSPRNG `DPBI-YYYY-XXXXXXXX`, impor massal CSV/XLSX (`exceljs`) dengan validasi URL Google Drive, kelengkapan berkas per peran (`role_document_requirements`), dan sinkronisasi lintas modul atomik.
4. **Wilayah 38 Provinsi & Peta Interaktif (`/wilayah`)**: Peta GeoJSON 38 provinsi dan 517 kabupaten/kota, kop surat provinsi, statistik kohort Duta per provinsi.
5. **Angkatan, Masa Tugas & Alumni (`/angkatan`, `/alumni`)**: Siklus masa tugas (default 4 bulan / dapat dikonfigurasi), aturan isolasi kohort Non-Duta (`users.batch_id = NULL`, `personnel.batch_id = ""`), alur pengajuan tutup angkatan (TPA oleh Seknas), dan jendela akses Alumni 30 hari sebelum `arsip_terkunci`.
6. **Proposal, Program Unggulan, LKL & Laporan Koordinator (`/proposal`, `/program`, `/laporan-kegiatan`, `/laporan-koordinator`)**: Mesin perutean persetujuan otomatis (`resolveProposalApprover()`), sinkronisasi otomatis proposal disetujui menjadi Program Unggulan `aktif`, antrean LKL luring (PWA Service Worker), bukti foto + lokasi GPS, serta pengingat H+1 s.d. H+7 WIB.
7. **Pusat Persetujuan & Two-Person Approval (`/persetujuan`)**: Pemisahan ketat anti self-approval (`HTTP 403`), SLA antrean dipantau scheduler WIB, TPA untuk aksi kritikal, dan jalur `SUPER_ADMIN_DIRECT_OVERRIDE_TPA` beralasan minimal 8 karakter.
8. **Pusat Dokumen Resmi, TTE Internal, Sertifikat Massal & Persuratan (`/pusat-dokumen`, `/persuratan`, `/dokumen`)**: Penomoran otomatis berbasis WIB, 13 kategori dokumen resmi, 4 kategori sertifikat, parsing draf DOCX, watermark gambar/teks, segel QR TTE internal, pencetakan PDF massal ZIP, penguncian lampiran pasca-terbit (`HTTP 409`), serta pencabutan nomor/dokumen.

### C. Komunikasi, Pengawasan & Administrasi Sistem
1. **Pusat Obrolan Terpadu (`/obrolan`, `/saluran/:slug`, `/gabung/:token`)**: 38 ruang provinsi otomatis (`room-prov-XX`), filter angkatan (`?batchId=`), DM privat terisolasi bahkan dari Super Admin, Channel organisasi terjadwal, serta pelindungan bukti pengaduan (`evidence_hold -> HTTP 423`).
2. **Pusat Email & Pengumuman (`/email`, `/pengumuman`)**: 69 templat HTML berdesain Dark Hero + Dual Logo (`Akun & Keamanan: 14, Program & Kegiatan: 3, Organisasi & Penugasan: 9, Laporan & Evaluasi: 7, Komunikasi Nasional: 7, Dokumen & Alumni: 6, Persetujuan & Alur Kerja: 9, Dokumen & Verifikasi: 8, Formulir & Publikasi: 2, Pengingat Aktivitas: 3, Kemitraan Eksternal: 1`), 30 variabel whitelist aman XSS, pengumuman nasional/wilayah/angkatan terjadwal, dan opt-out `/berhenti-berlangganan`.
3. **Studio Konten CMS, Galeri & Form Builder (`/studio-konten`, `/kalendar-editorial`, `/pustaka-media`, `/analitik-konten`, `/formulir-builder`, `/galeri-admin`, `/mitra-kelola`)**: Manajemen publikasi berjenjang, pustaka media deduplikasi SHA-256, dan pembangun formulir dinamis.
4. **Perlindungan Peserta, Evaluasi & Arsip (`/perlindungan`, `/evaluasi`, `/arsip`)**: Penilaian risiko kegiatan (<18 tahun wajib minimal 2 pendamping dewasa), pelaporan insiden & whistleblowing dengan *conflict rerouting* otomatis, serta arsip organisasi.
5. **Pusat Bantuan & Kendala 2-Arah (`/bantuan`, `/kendala`)**: Tiket kendala dua arah, lampiran `.docx/.xlsx`, penugasan PIC Super Admin, dan mekanisme tutup bersama (*mutual-close*).
6. **Kontrol Sistem, Backup WAL-Safe, Otomatisasi & Sampah (`/sistem`, `/status-sistem`, `/audit-log`, `/otomatisasi`, `/sampah`, `/pengaturan/*`)**: Cadangan ZIP konsisten `VACUUM INTO` + manifest SHA-256, pemulihan dengan safety snapshot, Mode Pemeliharaan bertarget, 19 job & 14 rule otomatisasi WIB, serta Pusat Sampah & aksi massal berpersetujuan ganda.
7. **API Integration Center v1 (`/pengaturan/integrasi`)**: 14 scope granular (10 baca publik, 4 integrasi dua arah), kunci SHA-256, pembatasan domain CORS, *sliding-window rate limiter*, log penggunaan IP tersamarkan, dan uji koneksi anti-SSRF.

---

## 3. Distribusi Endpoint Express per Berkas Sumber (755 Total)

| Berkas Router / Server | Jumlah Endpoint | Cakupan Fungsional Utama |
| --- | ---: | --- |
| `server/routes.ts` | 112 | /api/public/overview, /api/public/announcements, /api/public/banners |
| `server/routes_modules.ts` | 90 | /api/tasks, /api/tasks/bulk-assign, /api/tasks/:id |
| `server/routes_doc_verify.ts` | 75 | /api/public/verify, /api/doc-center/overview, /api/doc-center/bootstrap |
| `server/routes_v47.ts` | 75 | /api/v47/dashboard-actions, /api/v47/lkl, /api/v47/war-room |
| `server/routes_chat.ts` | 72 | /api/chat/stream, /api/chat/unread-summary, /api/chat/users |
| `server/routes_partner_portal.ts` | 49 | /api/partner-auth/upload-registration-doc, /api/partner-auth/register-draft, /api/partner-auth/registration-status |
| `server/routes_addendum2_editorial.ts` | 38 | /api/public/news, /api/public/articles, /api/public/opinions |
| `server/routes_workflow_email.ts` | 37 | /api/approval-center, /api/approval-center/:type, /api/email/overview |
| `server/routes_addendum2_forms_gallery.ts` | 36 | /api/public/forms, /api/v49/forms, /api/public/gallery |
| `server/routes_api_gateway.ts` | 32 | /api/system/integrations, /api/v1/public, /api/v1/integrations |
| `server/routes_addendum.ts` | 26 | /api/beranda, /api/auth/preferences, /api/process-tracker/:entityType |
| `server/routes_v411.ts` | 26 | /api/personnel/reconcile-accounts, /api/role-document-requirements, /api/role-document-requirements/:id |
| `server/routes_org_board.ts` | 25 | /api/public/organization, /api/public/directory, /api/public/partners-directory |
| `server/routes_programs_correspondence.ts` | 15 | /api/public/programs, /api/public/organization, /api/programs |
| `server.ts` | 14 | /api/health, /api/ready, /api/system/version |
| `server/routes_trash_drafts.ts` | 10 | /api/system/trash, /api/work-drafts/:entityType |
| `server/routes_workflow_admin.ts` | 10 | /api/proposals/:id, /api/proposals/change-requests, /api/lkl/recap |
| `server/scheduler.ts` | 8 | /api/cron/tick, /api/automation/overview, /api/automation/tick |
| `server/routes_pdf_tools.ts` | 5 | /api/files/extract-pdf, /api/files/extract-docx, /api/watermark/pdf |
