# Catatan Perubahan (Changelog) — SATU DPBI

Seluruh perubahan besar pada arsitektur, antarmuka, keamanan, pemetaan wilayah, serta kesiapan produksi dicatat secara berurutan pada dokumen ini.

---

## [4.13.0] — Finalisasi Menyeluruh Integrasi Lintas Modul, Sinkronisasi RBAC, Portal Pengumuman, Gateway API Dua Arah & Keamanan Rilis

**Tanggal Rilis:** 26 Desember 2026
**Upgrade:** `4.12.0` → `4.13.0` (Minor release, kompatibel penuh ke belakang melalui Migrasi 41)

### Pembaruan Utama v4.13.0
- **Migrasi 41 & Keselarasan Versi (`server/db.ts`, `package.json`, `package-lock.json`, `security.ts`)**:
  - Memperbarui `system_settings.app_version = '4.13.0'`, mempertahankan seluruh migrasi historis 1–40 tanpa mutasi, menormalkan `users.batch_id = NULL` dan `personnel.batch_id = ''` untuk seluruh peran Non-Duta/Non-Alumni secara idempoten, menambahkan kolom `allowed_domains` pada `api_integrations` & `api_clients`, membackfill 38 ruang chat provinsi beserta hak akses korwil & duta aktif, serta menyediakan `rollbackMigration41(db)` dan `verifySqliteSnapshotIntegrity()`.
- **Sinkronisasi Lintas Modul & Isolasi Kohort Non-Duta (`server/syncService.ts`, `routes.ts`, `routes_v47.ts`, `PersonnelPage.tsx`)**:
  - Menetapkan peran struktural (`super_admin`, `wakil_super_admin`, `sekretariat_nasional`, `pengurus_pusat`, `koordinator_wilayah`, `mitra`) terisolasi dari kohort Duta/Alumni; statistik `/api/batches` mengecualikan Non-Duta (`nonDutaCount`); tampilan `/personalia` kini menyediakan **Hierarki Angkatan** dengan seksi terpisah untuk Struktural/Non-Duta.
  - Perubahan peran/status akun pada Pengguna, Personalia, Kepengurusan, dan Persetujuan Dua Orang otomatis menyinkronkan `users` ↔ `personnel` ↔ `regional_chapters` ↔ sesi aktif ↔ keanggotaan grup obrolan wilayah ↔ notifikasi, dengan perlindungan mutlak bagi `super_admin` dan validasi `provinceCode` untuk Koordinator Wilayah.
- **Impor Massal Google Drive & Antrean Verifikasi (`bulkImport.ts`, `routes_v47.ts`, `PersonnelPage.tsx`)**:
  - Mendukung 4 kolom tautan Google Drive tervalidasi HTTPS (`driveLinkCv`, `driveLinkRekomendasi`, `driveLinkSuratPernyataan`, `driveLinkPendukung`) saat pratinjau & impor CSV/XLSX. Tautan valid masuk ke `personnel_documents` dengan status wajib **`menunggu_verifikasi`** (tidak pernah otomatis terverifikasi) serta mengembalikan ringkasan `importedDocsCount` & unduhan `summaryCsv`.
- **Pusat Komunikasi & Keamanan Ruang Wilayah (`routes_chat.ts`, `ChatPage.tsx`)**:
  - Menutup celah IDOR pada `canUserAccessRoom` dengan memeriksa akses provinsi/status duta sebelum *membership bypass*, menyinkronkan keanggotaan 38 provinsi secara otomatis, serta menambahkan filter angkatan (`?batchId=`) dan badge angkatan pengirim di grup koordinasi wilayah.
- **Gateway API v1 Dua Arah & Tester Koneksi (`gatewaySecurity.ts`, `routes_api_gateway.ts`, `ApiIntegrationCenterPage.tsx`)**:
  - Menambahkan scope baca-tulis terarah (`/api/v1/integrations/members`, `/api/v1/integrations/applications`) dengan zero PII leakage, penegakan CORS `allowed_domains` (`403 ORIGIN_NOT_ALLOWED`), serta tab **`Uji Koneksi API`** bagi Super Admin (`POST /api/system/integrations/test-connection`).
- **Backup WAL Aman, Penghapusan Terproteksi & Penyederhanaan UI Super Admin (`routes_modules.ts`, `SystemAndSettingsPages.tsx`, `OrganizationAndBatchesPages.tsx`)**:
  - Backup SQLite kini memakai kunci serentak (`409`), pemeriksaan ruang disk (`507`), `VACUUM INTO` + verifikasi `PRAGMA integrity_check` & `foreign_key_check`, serta `DELETE /api/system/backup/:id` dengan proteksi path traversal (`403`). Tombol redundan `(2 Orang)` disembunyikan untuk `super_admin`.
- **Ticker Pengumuman Publik, Footer & Email Dual-Logo (`PublicChrome.tsx`, `PublicPortalPage.tsx`, `index.css`, `server/email.ts`)**:
  - Menambahkan banner marquee pengumuman publik responsif, menyesuaikan clearance footer di tablet/mobile (`pb-24 lg:pb-8`), memperbarui footer ke `SATU DPBI v4.13.0`, serta menyematkan dual logo resmi & kalimat hangat *Pusat Bantuan SATU DPBI* pada templat email.

---

## [4.12.0] — Finalisasi Integrasi Lintas Modul, Ketepatan Otomatisasi & Kesiapan Rilis Produksi

**Tanggal Rilis:** 23 Desember 2026
**Upgrade:** `4.11.0` → `4.12.0` (Minor release, kompatibel penuh ke belakang melalui Migrasi 38–39)

### Integrasi Lintas Modul & Ketepatan Otomatisasi
- **Keterhubungan Sertifikat, Personalia & Profil Pribadi (`db.ts`, `routes_doc_verify.ts`, `routes_addendum.ts`, `routes.ts`, `ProfilePage.tsx`, `PersonnelPage.tsx`)**:
  - Menambahkan kolom `recipient_personnel_id` pada `official_documents` & `document_batch_items` serta indeks pendukung melalui **Migrasi 39** (`system_settings.app_version = '4.12.0'`) tanpa mengubah nomor dokumen lama maupun menebak identitas saat ada duplikasi nama.
  - Penautan deterministik pada penerbitan sertifikat tunggal, batch ZIP, dan Multi-PDF terunggah ke `recipient_personnel_id`, `owner_user_id`, notifikasi idempoten penerima, tab **Riwayat** pada `/personalia`, kartu **Sertifikat & Piagam Resmi Saya** pada `/profil`, ringkasan Dashboard personal, dan portal verifikasi `/verify/:id`.
- **Proposal ↔ Program Kerja ↔ LKL ↔ Evaluasi & Jabatan Organisasi (`workflow.ts`, `routes_modules.ts`, `routes.ts`)**:
  - Persetujuan Proposal otomatis mengaktifkan status program kerja terhubung (`draft`/`diajukan`/`disetujui` → `aktif`) dan mencatat jejak audit `SYNC_PROPOSAL_TO_PROGRAM`; persetujuan LKL memperbarui timestamp program kerja; pengiriman Evaluasi otomatis memberi notifikasi idempoten kepada personel yang dinilai; penugasan jabatan organisasi menyinkronkan `position_title` dan `bidang` personel terkait.
- **Verifikasi Dokumen Personalia & Keselarasan Validasi (`routes.ts`)**:
  - Menyamakan aturan verifikasi dokumen tunggal dengan verifikasi massal (wajib catatan penolakan/revisi minimal 4 karakter, pencatatan `revision_requested_reason` & `verified_by_id`), serta menjaga konsistensi status verifikasi di Dashboard dan profil.
- **Komunikasi, RBAC, CMS & Zona Waktu Server**:
  - Menjaga penonaktifan WebRTC panggilan dan voice note baru (`HTTP 410 Gone`) sambil mempertahankan histori lama tetap terlindungi, menjaga isolasi RBAC kanal/grup/DM di backend, penomoran berbasis WIB (`Asia/Jakarta`), dan pratinjau PDF Ghostscript.

---

## [4.11.0] — Audit & Penyempurnaan Menyeluruh Pusat Komunikasi, Personalia, Dokumen Resmi, Otomatisasi & Rute `/masuk`

**Tanggal Rilis:** 21 Desember 2026
**Upgrade:** `4.10.0` → `4.11.0` (Minor release, kompatibel penuh ke belakang)

### Perbaikan & Penyempurnaan Utama
- **Rute Portal Masuk (`/masuk` & `/login`) (`routes.ts`, `App.tsx`, `AuthContext.tsx`)**:
  - Memastikan akses langsung ke `/masuk` (dan `/masuk/`) di browser menyajikan halaman Login resmi (bukan `404`), mengarahkan pengguna yang sudah masuk ke halaman beranda, serta mengecualikan `/masuk` dari pelacakan rute internal dan kategori info publik mode pemeliharaan.
- **Pusat Komunikasi & Obrolan (`/obrolan`, `ChatPage.tsx`, `routes_chat.ts`)**:
  - Menambahkan penanganan antrean pesan gagal terkirim dengan tombol **Kirim Ulang** & **Batalkan** langsung di utas percakapan.
  - Mempertegas isolasi DM (bahkan dari Super Admin), perlindungan pesan berstatus laporan/penahanan bukti (`evidence_hold`) dari penghapusan otomatis maupun manual (`HTTP 423`), riwayat baca-saja untuk anggota yang dikeluarkan, pesan terjadwal, jajak pendapat, catatan suara, berbagi lokasi berbatas waktu, serta kejujuran status WebRTC P2P (`STUN`/`TURN`) & grup (`SFU`).
- **Personalia, Undangan, Unggah Massal & Penomoran Resmi (`routes_v411.ts`, `PersonnelDocumentCenterPanel.tsx`, `OfficialDocCenterPage.tsx`)**:
  - Mendukung pengelola jenis dokumen personalia tanpa batas per peran, unggah multi-file & arsip `.zip` aman dengan pemeriksaan *magic-bytes* dan validasi *Zip-Slip*, ID CSPRNG (`DPBI-YYYY-XXXXXXXX` / `STAF-YYYY-XXXXXXXX`), rekonsiliasi akun-personel, serta penomoran surat & sertifikat resmi terpadu berbasis tahun kalender (`Migrasi 34–37`).
- **Otomatisasi Lintas Modul & Sampah Aman (`automationEngine.ts`, `routes_v411.ts`)**:
  - Menyatukan aturan otomatisasi agenda/proposal/notifikasi/formulir, distribusi promo konten yang menghormati opt-out, serta soft-delete yang menjaga relasi pengiriman formulir dan arsip sistem.

---

## [4.8.0] — Pemulihan & Penuntasan Menyeluruh Portal Komunitas, Alur Persetujuan Bertingkat, Formulir Dinamis & Kesiapan Produksi

**Tanggal Rilis:** 14 Desember 2026
**Upgrade:** `4.7.0` → `4.8.0` (Minor release, kompatibel penuh ke belakang)

### Pemulihan & Penguatan Fitur Inti
- **Pengumuman, Berita/Artikel & Studio Konten (`/studio-konten`, `CommsPages.tsx`, `CmsCommunityPanels.tsx`, `ApprovalCenterPage.tsx`)**:
  - Memulihkan kontrol semat (`is_pinned`), kedaluwarsa (`expires_at`), dan paginasi pada `/api/announcements` & `/pengumuman`.
  - Menambahkan alur persetujuan artikel bertingkat: Duta → Koordinator Wilayah provinsi terkait (`menunggu_korwil`) → tanda tangan ganda Super Admin & Sekretariat Nasional (`menunggu_nasional`) dengan penegakan anti-self-approval, pratinjau Markdown aman (`SafeMarkdownView`), dan riwayat revisi.
  - SEO & Crawler lengkap: `/robots.txt`, `/sitemap.xml`, `/sitemap-news.xml`, `/rss.xml`, metadata dinamis & JSON-LD `NewsArticle`, serta pengalihan slug lama (`redirectToSlug`).
- **Galeri Nusantara & Portal Kemitraan (`PublicCommunityPages.tsx`, `routes.ts`, `routes_v47.ts`)**:
  - Mendukung unggah & pratinjau foto (PNG/JPG/WebP) serta video (MP4/WebM) pada `/api/public/files/:id`, filter album/tipe media, Grid/Masonry, Lightbox interaktif, dan moderasi massal.
  - Portal Kemitraan (`/mitra`) dilengkapi unggah berkas proposal/MoU, pemantauan masa berlaku (`validFrom` / `validUntil` / `partnerStatus`), pengingat email kedaluwarsa, serta ruang obrolan 2 arah mitra ↔ sekretariat.
- **Dynamic Form Builder & Portofolio Duta (`ProfilePage.tsx`, `PublicCommunityPages.tsx`)**:
  - Mendukung 11 tipe field (termasuk `section`, `checkbox_group`, `file`), 5 templat siap pakai, duplikasi formulir, persetujuan formulir regional oleh pimpinan nasional, URL kustom bertingkat (`/formulir/provinsi/...`) melalui `/api/public/forms/by-slug`, QR code unduhan, dan ekspor XLSX/CSV.
  - Portofolio Duta pada `/profil` mendukung tambah, edit, unggah bukti, toggle privasi publik/privat, riwayat, hapus, etalase publik `/portofolio/:id` dengan QR & cetak PDF, serta moderasi di `/persetujuan`.
- **Sinkronisasi 7 Kunci CMS Publik & Pencarian Global (`PublicAboutPage.tsx`, `PublicRegionsPage.tsx`, `PublicLegalPage.tsx`, `HelpPage.tsx`, `ProgramsAndCorrespondencePages.tsx`)**:
  - Mengikat seluruh kunci CMS (`org_profile`, `programs_intro`, `activities_intro`, `regions_intro`, `legal_privacy`, `legal_terms`, `help_contact`, `footer_copyright`) ke halaman publik terkait dan menyelaraskan versi sistem ke `v4.8.0`.

---

## [4.7.0] — Arsitektur Modal-ke-Halaman, Analitik Dampak Nasional, Tata Kelola Super Admin, War Room Wilayah & Kanal Publik Terpadu

**Tanggal Rilis:** 13 Desember 2026
**Upgrade:** `4.6.0` → `4.7.0` (Minor release, kompatibel penuh ke belakang)

### Arsitektur UI/UX Modal-ke-Halaman & Aksesibilitas
- **Refactor Modal ke Rute/Panel Inline di 10 Modul Utama (`TasksAndDocsPages.tsx`, `CoordinatorReportsPage.tsx`, `CommsPages.tsx`, `ProgramsAndCorrespondencePages.tsx`, `OrganizationAndBatchesPages.tsx`, `ApprovalCenterPage.tsx`, `BannerManager.tsx`, `SafetyEvalArchivePages.tsx`, `SupportCenterPage.tsx`, `ProfilePage.tsx`)**: Menggantikan seluruh formulir tambah/ubah, pratinjau dokumen, detail alur, dan editor templat berbasis `<Modal>` menjadi halaman berute (`PageShellHeader`, `FormActionFooter`, `useUnsavedChangesGuard`) maupun panel ekspansi inline `GlassCard`. Hanya dialog konfirmasi destruktif (`ConfirmDialog`), cetak A4 (`A4PrintModal`), dan verifikasi GPS (`LocationVerifyModal`) yang tetap berupa modal terfokus.
- **Beranda Prioritas & Pencarian Global (`BerandaPage.tsx`, `DashboardPage.tsx`, `CommandPalette.tsx`, `AppShell.tsx`)**: Menambahkan antrean aksi *"Prioritas Hari Ini"* (`/api/v47/dashboard-actions`), bilah status sinkronisasi *offline* (`OfflineSyncStatusStrip`), tombol instalasi PWA kondisional (`usePwaInstall`), serta pencarian cepat lintas entitas (`/api/v47/search`) sesuai cakupan RBAC pengguna.

### Tata Kelola Super Admin, War Room, AI Draft & Impor Excel
- **Pengecualian Two-Person Approval untuk Super Admin (`server/routes_modules.ts`)**: `super_admin` dapat mengesahkan tindakan administratif langsung dengan catatan audit minimal 8 karakter (`SUPER_ADMIN_DIRECT_OVERRIDE_TPA`), sementara peran non-Super Admin tetap tunduk pada aturan dua pimpinan (`403` untuk persetujuan diri sendiri), dengan penguncian akun `super_admin` tetap aktif.
- **Analitik Dampak Nasional (`/analitik`, `AnalyticsPage.tsx`, `server/routes_v47.ts`)**: KPI penerima manfaat, tren kegiatan/peserta bulanan, perbandingan 38 provinsi ternormalisasi per Duta aktif, penyegelan *snapshot* berkala SHA-256 (`POST /api/v47/analytics/snapshots`), dan ringkasan publik tervalidasi privasi (`GET /api/public/impact-summary`).
- **War Room Wilayah, Sinkronisasi LKL Offline, Asisten Redaksi AI & Impor Excel (`server/routes_v47.ts`, `src/lib/pwa.ts`, `PersonnelPage.tsx`)**:
  - War Room 38 provinsi (`/api/v47/war-room`) terisolasi untuk Koordinator Wilayah;
  - Sinkronisasi batch LKL *offline* (`POST /api/v47/lkl/sync`) tanpa auto-approval dan deteksi konflik versi (`409`);
  - Asisten redaksi surat/pengumuman (`/api/v47/writing-assistant/draft`) dengan penyensoran PII (`redactPiiText`) dan disclaimer wajib tinjauan manusia;
  - Pratinjau & komitmen atomik impor `.xlsx`/`.csv` (`POST /api/v47/import/preview` & `/commit`);
  - Promosi tiket selesai menjadi kandidat FAQ publik bebas PII (`POST /api/v47/tickets/:id/promote-faq`).

### Kanal Website Publik Baru (`PublicCommunityPages.tsx`, `HelpPage.tsx`)
- **Rute Publik Baru**: `/berita` & `/berita/:slug`, `/galeri`, `/formulir` & `/formulir/:slug`, `/mitra` (pengajuan & pelacakan kode `MTR-...` dengan token ter-hash SHA-256 tanpa PII), `/portofolio` (karya Duta *opt-in* bermoderasi), serta integrasi FAQ hasil kurasi di `/bantuan`.

### Hasil Pengujian Rilis `4.7.0`
- **Automated Test Suite (`npm test`)**: **91/91** pengujian lulus (`0` gagal) di seluruh 12 berkas test (`server/v47.enhancement.test.ts` & `src/lib/v47.test.ts` terverifikasi penuh).
- **Lint & Production Build**: `tsc --noEmit` (`0` galat) dan `vite build` + `esbuild` (`server.js`) bersih.
- **Verifikasi Browser Nyata (`playwright-cli`)**: Desktop `1440×900` & Mobile `390×844` pada `/`, `/mitra`, `/berita`, `/portofolio`, `/login`, `/beranda`, `/analitik`, `/pusat-dokumen`, `/email`, `/tugas/baru`, `/pengaturan/hak-akses` (Round 1 & Round 2) lulus dengan `0` galat aplikasi, `0` error API, dan nol luapan horizontal.

---

## [4.6.0] — Penyempurnaan Menyeluruh Modal, Ruang Chat Kendala, Generator Berita Acara PDF & DOCX, Pengumuman Publik & Kinerja Portal

**Tanggal Rilis:** 11 Desember 2026
**Upgrade:** `4.5.1` → `4.6.0` (Minor release, kompatibel penuh ke belakang)

### Keamanan Akun & Persistensi OTP Seluler
- **Perlindungan Tanpa Syarat Akun Super Admin (`server/routes_modules.ts`, `SystemAndSettingsPages.tsx`)**: Menolak seluruh upaya penurunan peran (*demote*), pengajuan Two-Person Approval terhadap Super Admin, maupun penonaktifan akun `super_admin` dengan `HTTP 403`; menyembunyikan kontrol ubah/nonaktifkan di UI dan menampilkan lencana *"Dilindungi Sistem"*.
- **Persistensi Status OTP Lintas Aplikasi Seluler (`server/routes.ts`, `src/pages/PublicPortalPage.tsx`)**: Menyimpan *challenge ID* secara aman melalui cookie `HttpOnly` bertanda tangan yang terverifikasi ke tabel `otp_challenges` (tanpa menyimpan kode OTP di `localStorage`/`sessionStorage`), dilengkapi `autocomplete="one-time-code"`, dukungan tempel (*paste*) 6 digit, pemulihan otomatis saat event `visibilitychange` / `pageshow` / `pagehide`, serta sinkronisasi sisa waktu kirim ulang.

### Pusat Kendala (`/kendala/:id`) — Ruang Percakapan & Routing Super Admin
- **Halaman Ruang Percakapan Khusus (`/kendala/:id`) (`SupportCenterPage.tsx`, `src/lib/routes.ts`, `src/App.tsx`)**: Menggantikan modal percakapan padat dengan halaman ruang chat dua arah khusus berisi pesan sambutan resmi otomatis, indikator mengetik nyata berbasis backend (`/api/support-tickets/:id/typing`), metadata tiket, *reply-quote* antarpesan, unggahan lampiran dokumen (termasuk `.docx` dan `.xlsx`), pengajuan/persetujuan/penolakan pengakhiran tiket, pembukaan kembali tiket (`/reopen`), serta deep-link notifikasi ke `/kendala/:id`.
- **Konfigurasi Routing Kategori → PIC Khusus Super Admin (`server/routes_addendum.ts`)**: Panel dan endpoint aturan routing otomatis kini dibatasi ketat hanya untuk `super_admin` (`HTTP 403` bagi non-Super Admin) lengkap dengan PIC cadangan fallback saat PIC utama tidak aktif, pengaturan SLA, dan riwayat audit routing.

### Pusat Dokumen Resmi — Berita Acara (PDF & DOCX), Kop Surat Multi-Level, 9 Jenis Templat & Watermark
- **Generator Berita Acara Resmi PDF & Word (`.docx`) (`server/docxService.ts`, `server/docPdfService.ts`, `server/routes_doc_verify.ts`, `OfficialDocCenterPage.tsx`)**: Tab khusus penyusunan Berita Acara dengan pratinjau A4 langsung, penomoran resmi, pembubuhan TTE & QR verifikasi PDF, serta ekspor instan `.docx` baik dari formulir maupun dari dokumen Berita Acara yang telah disetujui.
- **Kop Surat Multi-Level, Parser Unggahan `.docx`, Kelengkapan Templat & Watermark Dinamis (`server/db.ts`, `server/docPdfService.ts`)**: Mendukung isolasi Kop Surat per provinsi untuk Koordinator Wilayah, ekstraksi otomatis teks & logo dari berkas Kop Surat `.docx` (`POST /api/doc-center/letterheads/parse-docx`) sambil menolak makro `.docm` (`422`), penambahan idempoten templat `surat_pemberitahuan`, `surat_rekomendasi`, dan `surat_pengantar` (melengkapi Undangan, Surat Tugas, SK, Permohonan, Keterangan, dan Berita Acara), serta watermark PDF berbasis pola terkompresi `watermark-pattern.png` (diturunkan dari `assets-pattern_b40affe5.png`) dengan pengaturan aktif/nonaktif, opasitas, ukuran, posisi, jarak, dan pengulangan.

### Website Publik, Pengumuman Berbasis Slug (`/pengumuman/:slug`) & Standar Penemuan AI/SEO
- **Rute Pengumuman Publik `/pengumuman/:slug` (`server/db.ts`, `server/routes.ts`, `server/routes_modules.ts`, `PublicPortalPage.tsx`, `CommsPages.tsx`)**: Kolom `slug` unik pada `announcements` + endpoint publik `GET /api/public/announcements` & `/api/public/announcements/:slug` (`Cache-Control: no-store`, `HTTP 404` untuk pengumuman internal/draf); halaman detail menampilkan judul, cakupan, penerbit, tanggal terbit, tanggal pembaruan, isi lengkap, salin tautan, dan pengumuman terkait.
- **Optimasi Performa, Modal, Aksesibilitas & Endpoint Discovery (`server.ts`, `PublicPromoBanner.tsx`, `Overlay.tsx`, `AppShell.tsx`, `BerandaPage.tsx`, `DashboardPage.tsx`, `PublicAboutPage.tsx`, `VerifyPublicPage.tsx`, `EmailCenterPage.tsx`, `Feedback.tsx`)**: Penambahan `/llms.txt`, `/.well-known/ard.json`, `/robots.txt`, dan `/sitemap.xml` dengan daftar slug pengumuman publik aktif; slide non-aktif carousel menggunakan `inert` + `tabIndex={-1}` dengan kontrol dan indikator berukuran minimal `44×44` px; migrasi seluruh ilustrasi karakter & logo UI yang tersisa ke WebP terkompresi (`public/assets/optimized/`); serta *wrap* tab responsif agar nol luapan horizontal di layar seluler (`390×844`) maupun desktop (`1440×900`).

### Hasil Pengujian Rilis `4.6.0`
- **Automated Test Suite (`npm test`)**: **82/82** pengujian lulus (`0` gagal), mencakup `server/v46.improvement.test.ts`.
- **Lint & Production Build**: `tsc --noEmit` (`0` galat) dan `vite build` + `esbuild` bersih.
- **Verifikasi Browser Nyata (`playwright-cli`)**: Desktop `1440×900` dan Mobile `390×844` pada `/`, `/pengumuman/:slug`, `/login`, `/kendala`, `/kendala/:id`, dan `/pusat-dokumen` lulus dengan `scrollWidth === innerWidth` dan `0` galat JavaScript aplikasi.

---

## [4.5.1] — Security Dependency Patch & Compatibility Hardening

**Tanggal Rilis:** 10 Desember 2026
**Branch:** `release/v4.5.1`
**Upgrade:** `4.5.0` → `4.5.1` (Patch release)

### Penguatan Keamanan Dependensi
- **Pembaruan dependensi transitif:** Menetapkan `glob` versi `14.0.6`, `unzipper` versi `0.12.5`, dan `uuid` versi `11.1.1` melalui npm overrides tanpa menurunkan versi ExcelJS.
- **Audit dependensi:** `npm audit` menghasilkan 0 vulnerabilities setelah pembaruan lockfile.
- **Validasi kompatibilitas:** Menambahkan regression test untuk `glob.sync`, `archiver-utils`, serta proses tulis-baca XLSX menggunakan ExcelJS.

### Konsistensi Versi & Pengujian
- Menyelaraskan versi aplikasi menjadi `4.5.1` pada metadata paket, backend, frontend, footer publik, dan endpoint informasi sistem.
- Memperbarui ekspektasi versi pada pengujian API dan launch-readiness.
- **Hasil validasi:** TypeScript lint lulus, 78/78 tes otomatis lulus, production build berhasil, dan audit dependensi menunjukkan 0 vulnerabilities.

---

## [4.5.0] — Keamanan Penyajian Berkas, Alur Mutual-Close Helpdesk, Mode Folder Google Drive, RBAC Penutupan Batch & Konsistensi Aksesibilitas Overlay

**Tanggal Rilis:** 10 Desember 2026  
**Commit:** `N/A (container workspace non-git)`  
**Upgrade:** `4.4.0` → `4.5.0` (Minor release, kompatibel penuh ke belakang)

### Keamanan & Integritas Penyajian Berkas
- **Proteksi Unduhan Biner/Arsip (`server/routes.ts` — `serveStoredFile`)**: Memaksa `Content-Disposition: attachment` dan `X-Content-Type-Options: nosniff` bahkan pada endpoint `/api/files/:id/preview` untuk tipe `.apk`, `.zip`, `.exe`, `.html`, `.htm`, dan `application/octet-stream` guna mencegah rendering atau eksekusi inline di browser.

### Tata Kelola Organisasi & RBAC Penutupan Batch
- **Pengajuan `batch_closure` untuk Sekretariat Nasional (`server/routes_modules.ts`, `OrganizationAndBatchesPages.tsx`, `ApprovalCenterPage.tsx`)**:
  - `sekretariat_nasional` kini dapat mengajukan penutupan resmi angkatan (`POST /api/two-person-approvals` khusus `actionType === 'batch_closure'`) melalui tombol **"Ajukan Tutup Resmi"** di `/angkatan`, sementara tindakan kritikal lain (`role_elevation`, `permanent_delete_personnel`, `backup_restore`) tetap dikunci untuk `super_admin` / `wakil_super_admin`.
  - Super Admin/Wakil Super Admin tetap dapat menutup angkatan langsung maupun meninjau pengajuan di `/persetujuan`; penolakan mewajibkan catatan min. 5 karakter dan mengirim notifikasi balik otomatis dengan target `/angkatan`.

### Pusat Kendala (Helpdesk) Real-Time & Deep-Link Tiket
- **Pesan Sambutan Sistem Otomatis & Deep-Link (`server/routes_addendum.ts`, `SupportCenterPage.tsx`)**:
  - `POST /api/support-tickets` menyisipkan pesan sambutan otomatis resmi dari sistem (`sender_user_id = 'system-helpdesk'`) ke tabel `ticket_messages`, menyertakan tautan `/kendala?tiket=<id>` di seluruh notifikasi/email helpdesk, serta melakukan fallback notifikasi ke admin aktif bila kategori belum memiliki PIC.
  - Halaman `/kendala` otomatis membuka modal percakapan untuk query `?tiket=<id>`, menampilkan pembatas tanggal antarhari, serta menggulirkan percakapan otomatis ke pesan terbaru.
- **Alur Penutupan Dua Arah (`request-close`, `reject-close`, `approve-close`)**:
  - Pelapor dapat meminta penutupan tiket dari modal percakapan; penolakan penutupan melalui `POST /api/support-tickets/:id/reject-close` mewajibkan alasan min. 5 karakter (`HTTP 422` bila kurang), memulihkan status ke `ditangani`, serta mencatat pesan riwayat `[Penutupan Tiket Ditolak]` ke percakapan.

### Formulir Personel Terintegrasi — Mode Satu Tautan Folder Google Drive
- **Tahap 3 Formulir Personel (`src/pages/PersonnelPage.tsx`, `server/routes.ts`)**:
  - Menambahkan opsi **Unggah Per Dokumen** vs **Satu Tautan Folder Google Drive** (`docKey: 'folder_berkas_lengkap'`) lengkap dengan validasi HTTPS `drive.google.com` / `docs.google.com` di klien dan backend, konfirmasi izin akses folder, serta verifikasi (`Sah` / `Revisi` / `Tolak`) di modal detail personel.

### Konsistensi Keyboard, Overlay & Standarisasi Versi `4.5.0`
- **Standarisasi Tutup `Escape`, Klik Backdrop & Scroll Lock**: Diterapkan seragam pada `CommandPalette.tsx`, `HelpTourDrawer.tsx` (`ContextualHelpDrawer` & `RoleTourModal`), `MotionPrimitives.tsx` (`AnimatedModal`), `A4PrintEngine.tsx` (`A4PrintModal`), serta `AppShell.tsx` (tombol `Escape` pada dialog peringatan sesi).
- **Konsistensi SemVer `4.5.0` & Pengujian**: Penyelarasan nomor versi di `package.json`, `server/security.ts`, `AuthContext.tsx`, `PublicChrome.tsx`, `SystemAndSettingsPages.tsx`, dan penambahan suite uji integrasi `server/v45.forensic.test.ts` (**76/76** test otomatis lulus, `tsc --noEmit` 0 galat, build sukses, verifikasi desktop & mobile Chromium lulus).

---

## [4.4.0] — Penyempurnaan Menyeluruh UI/UX, Pusat Verifikasi Kanonik & Audit Kesiapan Peluncuran

### Pusat Dokumen Resmi, TTE Internal & Portal Verifikasi Publik (`/verify`)
- **Rute Kanonik `/verify/valid/:id-dokumen` & `/verify/invalid/:id-dokumen` (`VerifyPublicPage.tsx`, `routes_doc_verify.ts`)**: Hasil verifikasi berbasis kebenaran server langsung menyarankan dan merutekan ke URL bersih tanpa duplikasi label `WIB WIB`, dilengkapi normalisasi slug tanda hubung aman (`001-DPBI-SK-VIII-2026`), penolakan parameter `?source=qr` di luar domain resmi, serta `Cache-Control: no-store, no-cache, private` agar pencabutan dokumen berlaku seketika.
- **Pemindai QR Kamera Langsung (`jsQR`) & Unggah QR/PDF/DOCX Universal (`VerifyPublicPage.tsx`)**: Pemindaian QR via kamera maupun unggah gambar QR berjalan lokal di browser; unggah berkas `.pdf` (*FlateDecode* auto-detect) maupun `.docx` dapat memverifikasi dokumen tanpa harus mengisi nomor terlebih dahulu melalui `/api/public/verify/check-hash`.
- **Unduhan QR PNG/SVG Resmi & Narasi Pengesahan Positif**: Endpoint `GET /api/public/verify/:id/qr.png` (mendukung `?download=1`), tombol **Unduh QR PNG** & **Unduh QR SVG**, serta kartu informasi *Tentang Pengesahan Digital SATU DPBI* yang jujur terhadap TTE Internal SATU DPBI.
- **Kode Jenis Sertifikat Terkonfigurasi & Alur Wilayah (Migrasi 21)**: Penambahan tabel `document_certificate_types` (kode bawaan `PK`, `PG`, `PT`, `KP` + penambahan/penonaktifan/penghapusan kode kustom oleh Super Admin dengan proteksi penghapusan kode yang sudah terpakai `409`), integrasi otomatis ke formulir pengajuan tunggal & generator massal, pemisahan nomor pengajuan `PGJ-YYYY-...`, kewenangan persetujuan Korwil per provinsi (`403`), serta penguncian lampiran pasca-terbit (`409 Conflict`).

### Penyempurnaan UI/UX ("Improve, Don't Replace") & Aksesibilitas
- **Pertahanan Identitas Desain SATU DPBI**: Mempertahankan *Floating Cards* (`glass-surface`), *Glassmorphism*, ilustrasi karakter (`CharacterHeroCard`, `/login`, `ErrorView`), struktur navigasi sidebar/topbar/breadcrumb/bottom bar, sembari menyelaraskan token Civic Blue (`#0284C7` / `#0369A1`) dan `prefers-reduced-motion`.
- **Aksesibilitas Interaktif & Formulir (`Overlay.tsx`, `FormControls.tsx`, `AppShell.tsx`, `Button.tsx`, `Feedback.tsx`)**: `Input`, `Textarea`, `Select`, `Combobox`, dan `Checkbox` kini mengaitkan `<label htmlFor>` secara otomatis melalui `React.useId()` untuk pembaca layar; `DropdownMenu` serta popover notifikasi/profil menutup otomatis saat klik di luar area atau `Escape`; tombol `Button` menampilkan `Loader2` + `aria-busy` saat memuat; dan `jakartaNow.dateIso` tampil penuh di tab Penomoran.

### Keamanan, Penyelarasan MySQL & Audit Kesiapan Peluncuran (`/kesiapan-peluncuran`)
- **Penguatan Keamanan Backend (`server/security.ts`, `server/routes.ts`, `server/email.ts`, `server.ts`)**:
  - Penolakan `Origin`/`Referer` lintas-asal pada middleware anti-CSRF dievaluasi **sebelum** menerima header `X-Requested-With`.
  - Penegakan status kunci akun sementara (`locked_until`) secara konsisten di login maupun seluruh pemeriksaan sesi aktif termasuk `isActiveSuperAdminRequest` (disertai pemeriksaan *idle timeout*).
  - Header `Retry-After` pada `HTTP 503` mode pemeliharaan hanya dikirim ketika ETA pemeliharaan di masa depan ditetapkan dengan valid (tanpa nilai palsu `300`).
  - Sanitasi fragment HTML email terpusat (`sanitizeEmailHtmlFragment`) pada jalur pengiriman, pembaruan kampanye terjadwal, dan penyimpanan templat untuk membersihkan tag/atribut/skema/CSS berbahaya.
- **Penyelarasan Skema Produksi MySQL (`database/schema_mysql.sql`)**: Penambahan seluruh tabel & indeks Migrasi 15–21 (`document_certificate_types`, `official_documents`, `document_verifications`, `document_batches`, `otp_challenges`, `trusted_devices`, `two_person_approvals`, `notification_preferences`, dll.) agar selaras dengan runtime SQLite `v4.4.0`.
- **Audit Kesiapan Peluncuran Live (`GET /api/system/launch-readiness`)**: 12 pemeriksaan server langsung dengan label objektif **PASS**, **NEEDS FIX**, **FAIL**, **NOT TESTED**, dan **EXTERNAL DEPENDENCY**, serta `0` kerentanan *high*/*critical* pada `npm audit --omit=dev --audit-level=high` (`67/67` tes lulus).

---

## [4.2.0] — Penyempurnaan Menyeluruh Visual, Pemeliharaan 503, Email Bermerek & Penjadwal Persisten

### Visual, Identitas Brand, Navigasi Publik & Aksesibilitas
- **Login & Hero Card Presisi**: Penyempurnaan halaman masuk (`/login`) satu kolom rapi di ponsel serta panel ganda berilustrasi karakter presisi (*bottom-flush* `-mb-0.5`), tombol lihat/sembunyikan kata sandi, alur lupa/reset kata sandi, OTP & perangkat tepercaya, serta komposisi karakter pas di `/beranda` & `/dashboard` (`CharacterHeroCard.tsx`).
- **Footer Publik & Banner Promo Klikable (`PublicChrome.tsx`, `PublicPromoBanner.tsx`, `BannerManager.tsx`)**: Footer publik kini hanya memuat teks hak cipta resmi; banner promo halaman depan langsung dapat diklik tanpa tombol *Pause/Play*, sedangkan pengelola banner menampilkan ukuran berkas (byte), dimensi (`width×height` px), rasio aspek, dan *fallback* gambar rusak tanpa URL contoh kementerian.
- **Pembersihan Aman Modul Kemendikdasmen**: Penghapusan menyeluruh modul *Integrasi Data Pendidikan Kemendikdasmen* dari UI `/sistem`, ringkasan `/api/system/overview`, skrip *seed*, pengujian, dan dokumentasi aktif tanpa migrasi destruktif `DELETE`.
- **Aksesibilitas Dialog & Peta (`Overlay.tsx`, `IndonesiaMap.tsx`)**: Modal dilengkapi *focus trap*, dukungan `Escape`, penguncian *scroll* body, pemulihan fokus awal, dan opsi konfirmasi perubahan belum disimpan (`hasUnsavedChanges`); Peta Nusantara dilengkapi toggle **Tabel Wilayah (Aksesibel)**.
- **Kejujuran Draft Lokal (`offlineDraft.ts`, `GuidedStepperForm.tsx`, `CoordinatorReportsPage.tsx`)**: Menampilkan label status sinkronisasi yang jujur (`Tersimpan lokal (belum dikirim)` vs tersinkron ke server).

### Mode Pemeliharaan Dedikasi (`HTTP 503`), Email HTML & Penjadwal `Asia/Jakarta`
- **Mode Pemeliharaan HTTP 503 Tanpa ETA Palsu**: Layar khusus **HTTP 503** bermerek SATU DPBI untuk akses publik/non-Super Admin dengan `maintenanceEta` kosong secara default (tanpa fallback `'Segera selesai...'`), sembari menjaga akses pemulihan `/admin-access`, `/superadmin-access`, `/pemeliharaan`, `/api/auth/*`, `/api/health`, `/api/ready`, `/api/system/version`, dan `/api/system/maintenance`.
- **Email HTML Dark Hero + Dual Logos + Overlapping White Card + Dark Footer (`server/email.ts`, `EmailCenterPage.tsx`)**: Tata letak email berbasis tabel untuk kompatibilitas klien email, dukungan **25 variabel aman** (termasuk `nomor_dokumen`, `judul_kegiatan`, `tautan_aksi`) dengan *HTML-escaping* anti-XSS dan nol kebocoran `{{...}}`.
- **Penjadwal Email Persisten `Asia/Jakarta` (Migrasi 18)**: Antrean berbasis SQLite dengan pemulihan *stale lock*, penguncian atomik, *exponential retry backoff*, penjadwalan ulang (`PATCH /api/email/campaigns/:id/schedule`), pembatalan aman, `GET /api/email/scheduler/status`, dan `POST /api/email/scheduler/tick`.

### Kinerja, Code Splitting & Kesiapan Produksi
- **Pemisahan Kode (`React.lazy` + Vite `manualChunks`) & Optimasi API**: Pengurangan ukuran *entry bundle* klien (`index-*.js`) dari **2.300,72 kB** (`524,38 kB` gzip) menjadi **597,88 kB** (`170,16 kB` gzip) melalui pemisahan per halaman dan *vendor chunks* (`vendor-charts`, `vendor-motion`), perbaikan query N+1 pada `GET /api/tasks`, penambahan 4 indeks komposit (Migrasi 18), serta endpoint kesiapan `GET /api/ready` (`4.2.0`).

---

## [4.1.0] — Transformasi Total Tata Kelola, Program Unggulan, Persuratan Digital & Ketahanan Sistem

### Arsitektur Data, Keamanan & Ketahanan Operasional
- **Migrasi Skema Non-Destruktif (Migrasi 4–10)**: Penambahan tabel `org_position_history`, `import_batches`, `flagship_programs`, `approval_history`, `email_template_history`, `correspondence`, `correspondence_dispositions`, serta penyelarasan `/database/schema_mysql.sql`.
- **Versioning & Mode Pemeliharaan**: Semantic Versioning `4.1.0` di `package.json`, endpoint `/api/system/version`, spanduk global **Mode Baca-Saja**, serta middleware `requireNotInMaintenance` (`HTTP 503`) untuk operasi tulis non-Super Admin.
- **Backup WAL-Safe & Transaksi Atomik**: Backup SQLite menggunakan `VACUUM INTO` agar konsisten saat WAL aktif, pembersihan `-wal`/`-shm` saat pemulihan, dan konversi `nextReferenceNumber()` menggunakan `SAVEPOINT` SQLite agar aman di dalam transaksi majemuk.

### Manajemen Personel, Organisasi, Approval & Handover
- **Pemisahan Bersih Personel vs Akun vs Jabatan**: 3 mode pembuatan akun di `/pengaturan/pengguna` (`create_both`, `link_existing` dengan proteksi ganda `409`, `operational_only`), impor CSV berpeta kolom dengan deteksi duplikasi & *rollback* batch, serta siklus penuh undangan 6 tahap + cooldown 60 detik.
- **Bagan Organisasi Hierarkis & Handover Paket Lengkap**: Struktur organisasi hierarkis dinamis (Pembina s.d. Alumni), posisi kosong, riwayat jabatan, cetak A4, ringkasan publik bebas-PII, serta serah terima Koordinator Wilayah dengan paket tugas/laporan/inventaris dan pencabutan sesi pejabat lama otomatis.
- **Approval Engine Permanen & Pusat Revisi**: Riwayat `approval_history`, penanda SLA & eskalasi, blokir *self-approval* (`HTTP 403`), penugasan ulang beralasan, dan tab **Pusat Revisi Terpusat**.

### Modul Baru & Ekspansi Fungsional
- **Flagship Program Command Center (`/program`, `/program/:slug`)**: Pelacakan menyeluruh *Behind The Culture*, *Sedapnya Warisanku*, dan *Budaya Masuk Sekolah* terhubung ke Proposal, LKL, Tugas, Dokumen, Persuratan, dan Evaluasi (termasuk tampilan publik bebas-PII).
- **Persuratan Digital & Disposisi (`/persuratan`)**: Agenda Surat Masuk/Keluar dengan penomoran atomik `DPBI/SURAT/...` dan disposisi bertenggat.
- **Pusat Email 18 Templat Resmi & Repositori Versi**: 18 templat resmi DPBI, editor & pratinjau HTML/Teks, 11 variabel aman, riwayat edit templat, impor penerima CSV, serta penandaan versi dokumen usang (`replaced_by_id`).
- **Tugas Ketergantungan, Evaluasi 6 Pihak & Kualitas Data**: Kunci ketergantungan tugas (`409`), 6 tipe penilai (`duta`, `panitia`, `peserta`, `sekolah`, `komunitas`, `mitra`), 7 pemeriksaan Data Quality Center, dan draft lapangan terisolasi per akun (`offlineDraft.ts`).

---

## [3.0.0] — Perombakan Total UI/UX, Website Publik, Peta GeoJSON 38 Provinsi, 6 Bidang & Mesin Cetak A4

### Pemisahan Website Publik & CMS Mandiri
- **3 Zona Terpisah (`/`, `/tentang`, `/wilayah`, `/wilayah/:code`, `/bantuan` vs `/login` vs Portal Internal)**:
  - Website Publik modern yang menampilkan profil gerakan DPBI (*Berbudaya, Bergerak, dan Berdampak Untuk Negeri*), struktur 6 Bidang Resmi, pengumuman publik terkurasi (`is_public = 1`), dan Pusat Bantuan yang dapat dicari serta difilter per peran.
  - Zero PII pelajar pada seluruh endpoint publik (`/api/public/overview`, `/api/public/provinces/:code`, `/api/public/help`, `/api/public/files/:id`) serta sanitasi jumlah Duta melalui `public_show_duta_count`.
  - Pemindahan *Demo Account Switcher* secara eksklusif ke halaman `/login` saat `DEMO_MODE=true`.
- **CMS Portal Publik & Pusat Bantuan (`/pengaturan/cms`)**:
  - Endpoint baru `GET /api/cms`, `PUT /api/cms/:key`, `POST/PATCH/DELETE /api/help-articles` dengan kewenangan khusus Super Admin, Wakil Super Admin, Sekretariat Nasional, dan Pengurus Nasional Bidang Media, Publikasi & Teknologi.
  - Toggle `isPublic` (`PATCH /api/announcements/:id`) pada Pusat Pengumuman.

### Pemetaan GeoJSON Nusantara & Integrasi 6 Bidang Resmi
- **Peta Nusantara GeoJSON Nyata (`public/maps/` & `IndonesiaMap.tsx`)**:
  - Memuat geometri batas resmi 38 provinsi dan *drilldown* 517 poligon kabupaten/kota secara *lazy-load*, lengkap dengan atribusi dataset pada `public/maps/metadata.json`.
  - Klasifikasi jujur wilayah (`classifyRegencyPresence`): membedakan **Duta Domisili** vs **Duta Penugasan**, keberadaan Koordinator Wilayah, serta realisasi Proposal/LKL, disertai fitur pemekaran daerah (`POST /api/regencies`) dan riwayat wilayah (`region_history`).
- **Integrasi 6 Bidang Pengurus Nasional (`OFFICIAL_BIDANGS`)**:
  - Bidang Administrasi & Organisasi, Bidang Program & Operasional, Bidang Pengembangan Wilayah, Bidang Pendidikan & Kebudayaan, Bidang Hubungan & Kemitraan, dan Bidang Media, Publikasi & Teknologi.
  - Kartu **Fokus Bidang Saya** pada Dashboard, pilihan Bidang pada manajemen pengguna & proposal, serta filter **`Hanya Bidang Saya`** (`?bidangOnly=1`) di `/proposal`.

### Mesin Cetak A4, Kelengkapan Modul & Dokumentasi Lengkap
- **Mesin Cetak A4 (`src/components/print/A4PrintEngine.tsx`)**:
  - Pratinjau dan cetak HTML/CSS `@page A4` (Potret & Lanskap) terintegrasi ke Wilayah, Personalia, Proposal, LKL, Laporan Koordinator, Dokumen Resmi (SK/Sertifikat/Surat), dan Arsip.
- **Peningkatan Modul Operasional**:
  - Lampiran berkas langsung (`FileDropzone`) pada pembuatan Tugas (`/tugas` -> `attachmentFileId`/`attachmentFileName`).
  - Lokasi bertingkat 4 level (`/api/locations/cascade`) dan deteksi duplikasi email/NISN pada Personalia.
- **Standarisasi Minimal Institutional Dashboard & Dokumentasi**:
  - Penghapusan status pil dekoratif statis, penerapan `tabular-nums`, kontrol satu baris rapi, serta penyusunan 17 panduan lengkap di `/docs/` (termasuk analisis jujur deployment ArenHost & Vercel).

---

## [2.0.0] — Arsitektur Modular, Deep Linking & Kesiapan Produksi
- Halaman baru `/aktivitas-saya`, `/tugas-saya`, `/alumni`, `/profil`, `/pengaturan/*`, `/audit-log`, dan `/status-sistem`.
- Endpoint `/api/health`, `/api/my-activity`, serta daftar `systemErrors`.
- Design System modular (`src/components/ui/`), router berparameter (`src/lib/routes.ts`), hook `useUnsavedChanges`, CORS multi-origin, `database/schema_mysql.sql`, `vercel.json`, dan skrip `create-release-zip.mjs`.

---

## [1.0.0] — Fondasi Awal SATU DPBI
- Implementasi server Express + SQLite WAL (`node:sqlite`), autentikasi sesi `HttpOnly`, RBAC + delegasi, 38 provinsi, Proposal, LKL, Laporan Koordinator, Tugas, Dokumen + PDF/ZIP bulk generator, Pengumuman, Kalender, Safeguarding, Evaluasi, Arsip Alumni 30 Hari, serta Backup/Restore ZIP SHA-256.
