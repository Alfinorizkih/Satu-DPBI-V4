# Audit Kondisi Awal SATU DPBI v4.13.0

Tanggal Audit: 28 Desember 2026  
Baseline Versi: `4.13.0` (`package.json`, `system_settings.app_version`, `schema_migrations #41`)  
Status Pengujian Otomatis Awal: `npm test` -> **204/204 lulus**.

## 1. Ringkasan Eksekutif Audit Codebase & UI
Aplikasi SATU DPBI v4.13.0 telah memiliki fondasi fungsional yang matang (SQLite WAL-mode + Drizzle/raw `node:sqlite`, RBAC granular, Express API, React + Vite + Tailwind CSS v4, Dark/Light mode). Namun inspeksi menyeluruh pada kode sumber, rute frontend/backend, dan render browser aktual menemukan celah integrasi, inkonsistensi aturan bisnis, tampilan visual yang belum seragam, serta fitur setengah jalan yang perlu disempurnakan menuju **v5.0.0** tanpa merombak ulang arsitektur inti maupun merusak data historis.

## 2. Temuan Kritis per Domain

### A. Aturan Bisnis Angkatan 3 Bulan (§G.8)
- `server/db.ts` (`COHORTS` schema default `4`), `server/seed.ts` (`default_batch_duration_months = '4'`, teks panduan FAQ & dokumen pedoman menyebut `"4 bulan"`), `server/routes.ts` (`durationMonths || 4`), dan `src/pages/OrganizationAndBatchesPages.tsx` masih menggunakan durasi default **4 bulan**.
- Aturan operasional organisasi adalah **3 bulan** per angkatan dengan tetap menjaga integritas angkatan historis yang sudah ditutup.

### B. Portal Publik, Navbar Scroll-Aware, & Redundansi Tombol Masuk (§C)
- `src/components/public/PublicChrome.tsx` menggunakan `sticky top-0` sehingga navbar selalu tampil saat `scrollY === 0`. Belum memiliki perilaku **tersembunyi penuh di posisi paling atas** dan **muncul halus saat halaman digulir** tanpa layout shift.
- Tombol/CTA *"Masuk Portal Internal"* masih tersebar di beberapa badan halaman (`PublicPortalPage.tsx`, `ProgramsAndCorrespondencePages.tsx`, `PublicDocsAndSopPages.tsx`).
- Halaman `/mitra` (`PublicCommunityPages.tsx`) masih menampilkan empty-state ikon kaca pembesar generik dan belum mengikuti komposisi editorial referensi Duta Potensi (*Hero sinergi -> Alasan bermitra -> Kategori mitra -> PartnerLogoMarquee mulus tanpa celah -> Alur 6 langkah -> CTA*).
- Beberapa program aktif perlu diaudit untuk memastikan tidak ada referensi *"Program PJ"* pada menu/alur aktif, dan program unggulan perlu mendukung pengunggahan/penggantian logo via CMS.

### C. Login & Autentikasi (§F)
- Hasil tangkapan layar Chromium (`1440×900`) pada `/login` menunjukkan panel kiri memiliki ruang kosong cukup lebar antara subjudul dan ilustrasi bawah. Perlu pengisian komposisi informasi institusional dan identitas DPBI agar seimbang dan berwibawa.

### D. Formulir Dinamis & Form Builder (§E, §T)
- `StudioV49Pages.tsx` menumpuk daftar formulir, pembuatan, editor field, percabangan, undangan, dan tabel tanggapan dalam satu komponen/halaman tunggal (`/formulir-builder`).
- Belum tersedia pemisahan rute bersih untuk `/formulir-builder/buat`, `/formulir-builder/:id/edit`, dan `/formulir-builder/:id/tanggapan`, serta pengurutan ulang pertanyaan drag-and-drop belum tersedia secara mulus. Ekspor tanggapan perlu mendukung Excel (`.xlsx`) dan CSV yang rapi.

### E. Kewajiban LKL Otomatis 7 Hari (§H.3)
- `server/scheduler.ts` baru mengirim notifikasi pengingat, belum memiliki tabel idempoten `lkl_obligations` yang otomatis membuat **1 kewajiban LKL per proposal/kegiatan selesai** dengan tenggat **7 hari (`+168 jam`)**, status (`menunggu`, `terlambat`, `terpenuhi`), hitungan mundur, dan pemulihan saat server restart.

### F. Hub API Multi-Tenant & Developer Console (§Q)
- `ApiIntegrationCenterPage.tsx` mengirim payload `{ endpoint, method, apiKey, originHeader }` sementara `server/routes_api_gateway.ts` membaca `{ path, origin }` dan mengembalikan `statusCode` (ketidakcocokan kontrak uji koneksi).
- Belum ada entitas `api_tenants` yang mengisolasi penuh record (`api_tenant_records`), file storage (`api_tenant_files`), webhook (`api_tenant_webhooks`), dan kuota per-tenant agar bebas IDOR lintas tenant.
- Dokumentasi Developer Interaktif belum tersedia langsung di panel integrasi.

### G. Konsolidasi Modul & Celah Lintas Modul (§G–§P, §R)
- **Struktur Organisasi (§G.10)**: Data seed menempatkan pengelola di bawah dewan pembina dalam satu pohon linier; belum memisahkan secara visual dan konseptual antara **Yayasan (Pihak Naungan / Pembina, non-operasional)** dan **Struktur Operasional DPBI**.
- **Peta Indonesia (`src/components/IndonesiaMap.tsx`) (§G.3)**: Belum memiliki kustomisasi warna kategori wilayah dari UI/DB serta ekspor resolusi tinggi (**PNG, JPG, PDF, SVG**) lengkap dengan judul, identitas DPBI, legenda warna, tanggal pembaruan, dan tanpa terpotong.
- **Kalender (§I)**: `CalendarPage` (`/kalender`) dan `EditorialCalendarPage` (`/kalendar-editorial`) masih menarik endpoint terpisah (`/api/calendar` vs `/api/v49/editorial/calendar`) tanpa satu sumber data kalender terpadu.
- **Pengumuman (§K.2)**: Belum memiliki field `pin_expires_at` dan mekanisme otomatis lepas sematan (*auto-unpin*).
- **Email Composer (§K)**: Validasi placeholder sudah tersedia, namun panel pilih variabel visual + pemeriksa data penerima kosong sebelum kirim massal masih perlu diperkuat; sub-rute template/kampanye di `App.tsx` belum diteruskan sebagai prop ke `EmailCenterPage`.
- **Dokumen Publik & Share Links (§D.2)**: Belum ada token tautan berbagi bernomor kedaluwarsa (`public` / `login` / `role-based`), log akses tautan, serta alur redirect otomatis kembali ke dokumen tujuan setelah login.
- **Profil vs Pengaturan (§N)**: `SettingsPage` masih menggandakan tab profil; form koreksi identitas terkunci (`data_correction_requests`) di `SettingsPage` belum menyertakan unggah bukti pendukung.
- **Sampah, Backup Pruning, Audit & Status Sistem (§R)**: `TRASH_ENTITY_MAP` belum mencakup kategori media & galeri dengan pembersihan file fisik yatim (orphan); belum ada fitur *Dry-Run Backup Pruning* yang aman terhadap backup tunggal & database aktif; serta Tab Kesehatan belum memisahkan tab diagnostik mendalam (`Aplikasi`, `Runtime`, `Database`, `Storage`, `Performa`, uji latensi jaringan on-demand tanpa klaim Mbps palsu).
