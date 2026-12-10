# Catatan Rilis Resmi — SATU DPBI v4.5.0

**Tanggal Rilis:** 10 Desember 2026  
**Versi Aplikasi:** `4.5.0` (terverifikasi konsisten pada `package.json`, `GET /api/health`, `GET /api/system/version`, UI footer publik, dan halaman `/sistem`)  
**Commit:** `N/A (container workspace non-git)`  
**Prinsip Pengembangan:** **IMPROVE, DON'T REPLACE** (mempertahankan identitas visual *Floating Cards* + *Glassmorphism*, struktur navigasi, dan seluruh modul operasional yang sudah mapan).

---

## 1. Ringkasan Pembaruan (`4.4.0` → `4.5.0`)

Rilis minor **v4.5.0** menyelesaikan seluruh temuan keamanan, integrasi alur bisnis, konsistensi UI/aksesibilitas, dan kesiapan rilis hasil audit forensik menyeluruh:

1. **Keamanan Penyajian Berkas Biner/Arsip (`/api/files/:id/preview` & `/download`)**
   - `serveStoredFile` (`server/routes.ts`) kini selalu mengirim `X-Content-Type-Options: nosniff` dan memaksa `Content-Disposition: attachment` walaupun dipanggil melalui rute `/preview` untuk berkas `.apk`, `.zip`, `.exe`, `.html`, `.htm`, dan `application/octet-stream`.
   - Gambar/PDF aman tetap dapat dipratinjau secara `inline` di dalam portal terautentikasi dengan perlindungan IDOR & traversal jalur.

2. **Tata Kelola Penutupan Angkatan (Batch Closure RBAC + Two-Person Approval)**
   - **Sekretariat Nasional** kini memiliki tombol **"Ajukan Tutup Resmi"** di `/angkatan` (`OrganizationAndBatchesPages.tsx`) yang mengirim pengajuan `batch_closure` melalui `POST /api/two-person-approvals` (`routes_modules.ts`).
   - **Super Admin** dan **Wakil Super Admin** tetap memiliki otoritas final (penutupan langsung atau persetujuan/penolakan di `/persetujuan`); penolakan wajib menyertakan catatan ≥ 5 karakter dan mengirim notifikasi ke pemohon menuju `/angkatan`.
   - Tindakan sensitif lain (`role_elevation`, `permanent_delete_personnel`, `backup_restore`) tetap dikunci khusus untuk `super_admin` / `wakil_super_admin`.

3. **Pusat Kendala (`/kendala`): Pesan Sambutan Tersimpan, Deep-Link & Mutual Close**
   - Pembuatan tiket baru (`POST /api/support-tickets`) otomatis menyisipkan **pesan sambutan sistem** ke `ticket_messages`, menautkan seluruh notifikasi & email ke `/kendala?tiket=<id>`, serta mengirim pemberitahuan ke admin aktif jika aturan routing kategori belum memiliki PIC.
   - Halaman `/kendala` mendukung pembukaan otomatis modal percakapan via `?tiket=<id>`, pemisah tanggal kalender di riwayat chat, dan pengguliran otomatis ke pesan terbaru.
   - Alur penutupan kini bersifat dua arah: pelapor dapat menekan **"Minta Penutupan Tiket"** (`menunggu_tindak_lanjut`), sedangkan pelapor maupun tim helpdesk dapat menolak permintaan penutupan melalui `POST /api/support-tickets/:id/reject-close` dengan alasan wajib min. 5 karakter (`HTTP 422` bila kurang), memulihkan status menjadi `ditangani`.

4. **Formulir Personel Tahap 3 — Mode Satu Tautan Folder Google Drive**
   - Admin/Korwil/Sekretariat dapat memilih antara **"Unggah Per Dokumen"** atau **"Satu Tautan Folder Google Drive"** (`folder_berkas_lengkap`) pada Tahap 3 wizard tambah/ubah personel (`PersonnelPage.tsx`).
   - Dilengkapi validasi URL HTTPS `drive.google.com` / `docs.google.com` di frontend & backend (`POST /api/personnel`), kotak konfirmasi izin berbagi akses folder, serta dukungan tinjau dan verifikasi (`Sah`/`Revisi`/`Tolak`) pada modal detail personel.

5. **Konsistensi Keyboard (`Escape`), Klik Backdrop & Scroll Lock pada Seluruh Overlay**
   - Penyeragaman perilaku penutupan dengan `Escape`, klik di luar panel, dan penguncian scroll halaman pada `CommandPalette`, `ContextualHelpDrawer`, `RoleTourModal`, `AnimatedModal`, `A4PrintModal`, serta `Escape` untuk memperpanjang sesi pada dialog peringatan idle `AppShell`.

---

## 2. Perubahan Skema Database & Migrasi

- **Tidak ada perubahan destruktif atau penghapusan kolom/tabel produksi.**
- Seluruh 22 migrasi skema SQLite WAL (`server/db.ts`) dan keselarasan skema MySQL (`database/schema_mysql.sql`) tetap utuh dan tervalidasi oleh `server/migration.verify.test.ts`.
- Dokumen mode folder Google Drive disimpan menggunakan struktur tabel existing `personnel_documents` (`doc_key = 'folder_berkas_lengkap'`, `source_type = 'drive'`).

---

## 3. Ringkasan Pengujian & Risiko

- **Pengujian Otomatis:** **76/76 lulus** (`0` gagal, `0` skipped) mencakup unit test domain/verifikasi (`35` sub-tes) dan integrasi API, keamanan, migrasi, penjadwal email, & forensik v4.5 (`41` sub-tes).
- **Build & Type Check:** `npm run lint` (`tsc --noEmit`) **0 galat**; `npm run build` menghasilkan `dist/` dan `server.js` tanpa peringatan blokir.
- **Verifikasi Browser (Chromium Headless):** Terverifikasi pada desktop (`1440×900`) dan mobile (`390×844`) melintasi beranda publik, login cepat, `/beranda`, `/kendala` (termasuk pembuatan tiket, tampilan pesan sambutan di modal, dan penutupan via `Escape`), `/angkatan`, `/personalia` (Tahap 3 folder Google Drive), `/sistem`, serta Help Drawer (`?` → `Escape`).
- **Catatan Lingkungan Kontainer:** Workspace ini non-git dan tidak terhubung ke SMTP eksternal maupun server staging/produksi cPanel secara langsung; pengiriman email diuji menggunakan `sandbox_outbox` internal dan prosedur rilis ke staging/produksi disiapkan dalam `docs/DEPLOYMENT_GUIDE.md` serta `docs/ROLLBACK_GUIDE.md`.

---

## 4. Referensi Rilis Sebelumnya (`v4.4.0` & `v4.2.0`)

- Riwayat lengkap perubahan terdahulu tersedia pada `CHANGELOG.md`.
