# Catatan Rilis Resmi — SATU DPBI v4.2.0

**Tanggal Rilis:** Desember 2026  
**Versi Aplikasi:** `4.2.0` (diperiksa via `/api/system/version`, `/api/health`, `/api/ready` serta ditampilkan pada Pusat Kendali Sistem)

---

## Sorotan Pembaruan Utama (v4.2.0)

1. **Identitas Visual, Login & Komposisi Karakter Presisi (`v4.2.0`)**
   - Penyempurnaan halaman masuk (`/login`) satu kolom rapi di ponsel serta panel ganda berilustrasi karakter presisi (*bottom-flush*), tombol lihat/sembunyikan kata sandi, alur lupa/reset kata sandi, serta verifikasi OTP/perangkat tepercaya.
   - Kartu hero sapaan pada `/beranda`, `/dashboard`, dan halaman publik menampilkan maskot/karakter sejajar tanpa celah maupun pemotongan teks, serta footer publik ringkas yang hanya memuat teks hak cipta resmi.

2. **Mode Pemeliharaan Dedikasi (`HTTP 503`) Tanpa ETA Palsu**
   - Mengaktifkan Mode Pemeliharaan menampilkan halaman khusus **HTTP 503** bermerek SATU DPBI untuk akses publik/non-Super Admin, **tanpa** estimasi waktu selesai palsu ketika kolom ETA dikosongkan.
   - Rute pemulihan `/admin-access`, `/superadmin-access`, `/pemeliharaan`, `/api/auth/*`, `/api/health`, `/api/ready`, `/api/system/version`, dan `/api/system/maintenance` tetap tersedia agar Super Admin selalu dapat memulihkan sistem.

3. **Pusat Email HTML Dark Hero + Dual Logos + Floating Card & Penjadwal Persisten (`Asia/Jakarta`)**
   - Templat HTML email menggunakan tata letak berbasis tabel (*Dark Hero `#0F172A`*, *Dual Logos* DPBI, *Overlapping Floating White Card `#FFFFFF`*, *Dark Footer* dengan pemberitahuan otomatis & keamanan akun), mendukung **25 variabel aman** (termasuk `nomor_dokumen`, `judul_kegiatan`, `tautan_aksi`) berproteksi *HTML escape* dan nol kebocoran `{{...}}`.
   - Penjadwal antrean email berbasis SQLite (Migrasi 18) mendukung zona waktu **`Asia/Jakarta`**, pemulihan *stale lock*, penguncian atomik, *exponential retry backoff*, penjadwalan ulang (`PATCH /api/email/campaigns/:id/schedule`), pembatalan aman, `GET /api/email/scheduler/status`, dan `POST /api/email/scheduler/tick`.

4. **Pembersihan Aman Modul Integrasi Kemendikdasmen & CMS Banner Publik**
   - Modul Integrasi Data Pendidikan Kemendikdasmen telah dihapus bersih dari antarmuka `/sistem`, ringkasan `/api/system/overview`, skrip *seed*, pengujian, dan dokumentasi aktif tanpa migrasi destruktif `DELETE`.
   - `PublicPromoBanner` kini langsung dapat diklik tanpa tombol *Pause/Play*, sementara `BannerManager` menampilkan metadata ukuran berkas (byte), dimensi piksel (`width×height`), rasio aspek, dan *fallback* gambar rusak tanpa URL contoh kementerian.

5. **Aksesibilitas, Kejujuran Draft Lokal & Kinerja Bundel**
   - Dialog/Modal (`Overlay.tsx`) mendukung *focus trap*, tombol `Escape`, pemulihan fokus awal, penguncian *scroll* halaman, serta bilah konfirmasi perubahan belum disimpan (`hasUnsavedChanges`).
   - Peta Nusantara (`IndonesiaMap.tsx`) dilengkapi toggle tabel data provinsi/kabupaten yang sepenuhnya aksesibel bagi pembaca layar dan keyboard.
   - Pelaporan draft lokal (`offlineDraft.ts`, `GuidedStepperForm.tsx`, `CoordinatorReportsPage.tsx`) menampilkan status sinkronisasi jujur (`Tersimpan lokal (belum dikirim)` vs tersinkron ke server).
   - Pemisahan kode (*code splitting*) `React.lazy` + `<Suspense>`, konfigurasi *manualChunks* di Vite, perbaikan query N+1 pada `GET /api/tasks`, dan endpoint kesiapan `GET /api/ready`.

6. **Pengujian & Validasi Kualitas (`42/42 LULUS`)**
   - **42/42** sub-tes otomatis lulus (`src/lib/domain.test.ts` 25 tes, `server/api.security.test.ts` 14 tes, `server/email.scheduler.test.ts` 2 tes, `server/migration.verify.test.ts` 1 tes).
   - `tsc --noEmit` lulus dengan `0` galat, build produksi terverifikasi, serta uji peramban Chromium *headless* Desktop & Mobile.


