# Panduan Deployment SATU DPBI (GitHub → Vercel → Domainesia → ArenHost)

Dokumen ini memandu tim pengelola **SATU DPBI** dari kode sumber lokal hingga siap tayang di produksi menggunakan alur **GitHub (repositori & CI) → Vercel (Frontend SPA) → Domainesia (Domain & DNS) → ArenHost (Backend API & Database MySQL)**.

> **Catatan Arsitektur Penting Mengenai ArenHost & Backend Node.js**:
> Aplikasi backend SATU DPBI dibangun di atas **Node.js (>= 22) + Express 4** (`server.ts`) dengan basis data lokal SQLite (`node:sqlite`) dan skema produksi MySQL (`database/schema_mysql.sql`).
> Sebelum melakukan deployment backend ke **ArenHost**, periksa paket hosting ArenHost yang Anda miliki:
> - **Opsi A — ArenHost VPS atau Shared Hosting dengan fitur *Setup Node.js App* (CloudLinux NodeJS Selector versi >= 22)**: Dapat langsung menjalankan `server.js` hasil `npm run build`.
> - **Opsi B — ArenHost Shared Hosting PHP/MySQL-only (tanpa runtime Node.js >= 22)**: Paket shared hosting PHP standar **tidak dapat** mengeksekusi server Node.js/Express secara persisten. Jika paket Anda adalah PHP-only, Anda harus menjalankan backend Express di **VPS ArenHost / layanan Node.js hosting lain** (mis. `api.dutapelajarberbudaya.web.id`) sambil tetap memakai MySQL cPanel ArenHost, **atau** mem-porting lapisan endpoint `server/routes*.ts` ke PHP PDO/Laravel bila seluruhnya harus berjalan di shared hosting PHP.

---

## Tahap 1 — Pra-Syarat Akun, Alat & Informasi

Siapkan hal berikut sebelum memulai deployment:
1. **Akun GitHub** (untuk menyimpan repositori privat organisasi DPBI dan menjalankan `.github/workflows/ci.yml`).
2. **Akun Vercel** (terhubung ke GitHub untuk hosting frontend React/Vite berkecepatan tinggi dengan SSL otomatis).
3. **Akun Domainesia** (tempat domain resmi organisasi dikelola, misal `dutapelajarberbudaya.web.id`).
4. **Akun ArenHost** (cPanel/VPS beserta akses Database MySQL dan manajemen proses Node.js).
5. **Alat Lokal**: Git, Node.js versi **22.x**, dan npm `10.x`.
6. **Dependensi PDF Server Produksi (Wajib untuk Pratinjau PDF & Pustaka Dokumen/SOP)**: `ghostscript` (`/usr/bin/gs`) dan `poppler-utils` (`pdftotext`/`pdftoppm`). Pada Ubuntu/Debian/VPS:
   ```bash
   sudo apt-get update && sudo apt-get install -y ghostscript poppler-utils
   gs --version
   ```
7. **Rahasia Produksi**: Buat `SESSION_SECRET` acak minimal 64 karakter hex sebelum konfigurasi server:
   ```bash
   openssl rand -hex 32
   ```

---

## Tahap 2 — Menyiapkan & Mengunggah Kode ke GitHub

1. Pastikan berkas `.gitignore` sudah mengabaikan `.env`, `node_modules/`, `data/`, `storage/`, `server.js`, `*.db`, dan `*.zip`.
2. Verifikasi secara lokal bahwa kode bersih sebelum di-push:
   ```bash
   npm ci
   npm run lint
   npm test
   npm run build
   ```
3. Inisialisasi dan dorong repositori ke GitHub (gunakan repositori **Private**):
   ```bash
   git init
   git add .
   git commit -m "chore: siapkan rilis produksi SATU DPBI"
   git branch -M main
   git remote add origin https://github.com/ORGANISASI-DPBI/satu-dpbi.git
   git push -u origin main
   ```
4. Buka tab **Actions** di GitHub dan pastikan workflow **CI Validasi SATU DPBI** (`.github/workflows/ci.yml`) berstatus hijau (lulus `lint`, `test`, dan `build`).

---

## Tahap 3 — Build & Deployment Frontend di Vercel

1. Masuk ke dashboard **Vercel** → **Add New... → Project** → pilih repositori `satu-dpbi`.
2. Konfigurasi build (sudah disiapkan di `vercel.json`):
   - **Framework Preset**: `Vite`
   - **Build Command**: `npm run build` *(atau `npx vite build` jika ingin mengompilasi sisi klien saja)*
   - **Output Directory**: `dist`
3. Tambahkan **Environment Variables** di Vercel:
   - `VITE_API_BASE_URL` = `https://api.dutapelajarberbudaya.web.id` *(ganti sesuai domain/subdomain backend Anda, tanpa `/` di belakang)*.
4. Klik **Deploy** dan tunggu hingga Vercel menerbitkan URL pratinjau (mis. `satu-dpbi.vercel.app`).
5. Pastikan setiap URL rute langsung (mis. `/proposal/baru`, `/aktivitas-saya`) tidak menghasilkan 404 karena `vercel.json` sudah memuat aturan rewrite SPA.

---

## Tahap 4 — Pengaturan Domain & DNS di Domainesia

Misalkan domain utama organisasi adalah `dutapelajarberbudaya.web.id`:
- Frontend di Vercel akan memakai: **`satu.dutapelajarberbudaya.web.id`** (atau domain puncak `dutapelajarberbudaya.web.id`).
- Backend API di ArenHost/VPS akan memakai: **`api.dutapelajarberbudaya.web.id`**.

Langkah di **MyDomainesia → Domain → Kelola DNS (DNS Management)**:
1. Tambahkan record untuk **Frontend (Vercel)**:
   - Tipe: `CNAME`
   - Nama/Host: `satu` (untuk `satu.dutapelajarberbudaya.web.id`)
   - Value/Target: `cname.vercel-dns.com.`
   - TTL: `300` atau bawaan.
   - *(Lalu masuk ke **Vercel → Project Settings → Domains**, tambahkan `satu.dutapelajarberbudaya.web.id` dan tunggu status SSL Valid).*
2. Tambahkan record untuk **Backend API (ArenHost/VPS)**:
   - Tipe: `A`
   - Nama/Host: `api` (untuk `api.dutapelajarberbudaya.web.id`)
   - Value/Target: **Alamat IP Publik server/VPS ArenHost Anda**.
3. Jika seluruh aplikasi (frontend + backend) di-hosting bersamaan dalam satu server ArenHost tanpa Vercel, cukup arahkan `satu` (`A` record) langsung ke IP ArenHost dan kosongkan `VITE_API_BASE_URL`.

---

## Tahap 5 — Menyiapkan Backend & Hosting di ArenHost

1. **Verifikasi Dukungan Node.js di ArenHost**:
   - Masuk ke **cPanel ArenHost** dan cari menu **Setup Node.js App**, **atau** masuk melalui SSH jika menggunakan **VPS ArenHost**.
   - Pastikan tersedia runtime **Node.js 22.x** (wajib untuk `node:sqlite` dan ESM bundle `server.js`).
2. **Aktifkan SSL/HTTPS untuk `api.dutapelajarberbudaya.web.id`**:
   - Di cPanel → **SSL/TLS Status** → jalankan **Run AutoSSL** untuk `api.dutapelajarberbudaya.web.id` (atau gunakan **Certbot / Nginx Reverse Proxy** di VPS).
   - HTTPS **wajib aktif** agar cookie sesi `HttpOnly` lintas subdomain berfungsi aman.
3. **Unggah Proyek & Bangun Server**:
   - Clone repositori (atau unggah hasil bersih tanpa `node_modules`) ke direktori aplikasi, misalnya `/home/user/satu-dpbi-api`:
     ```bash
     npm ci
     npm run build
     ```
   - File eksekusi produksi backend adalah **`server.js`** dengan perintah mulai: `npm start` (`NODE_ENV=production node server.js`).
4. **Reverse Proxy (Khusus VPS dengan Nginx)**:
   ```nginx
   server {
       listen 443 ssl http2;
       server_name api.dutapelajarberbudaya.web.id;

       location / {
           proxy_pass http://127.0.0.1:3000;
           proxy_http_version 1.1;
           proxy_set_header Host $host;
           proxy_set_header X-Real-IP $remote_addr;
           proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
           proxy_set_header X-Forwarded-Proto $scheme;
       }
   }
   ```

---

## Tahap 6 — Konfigurasi Database MySQL & Variabel `.env` Produksi

1. **Membuat Database MySQL di cPanel ArenHost**:
   - Buka **MySQL Databases** → buat database baru (mis. `dpbiorid_satudpbi`).
   - Buat user MySQL dengan kata sandi kuat lalu berikan **ALL PRIVILEGES** ke database tersebut.
2. **Impor Skema Resmi (`database/schema_mysql.sql`)**:
   - Buka **phpMyAdmin**, pilih database `dpbiorid_satudpbi` → tab **Import** → pilih berkas `database/schema_mysql.sql` → klik **Go**.
   - Verifikasi seluruh tabel inti hingga ekspansi `v4.4.0` (termasuk `users`, `sessions`, `otp_challenges`, `trusted_devices`, `two_person_approvals`, `provinces`, `personnel`, `proposals`, `lkl_reports`, `official_documents`, `document_certificate_types`, `document_verifications`, `document_batches`, `system_errors`, dst.) berhasil dibuat dengan engine `InnoDB` dan collation `utf8mb4_unicode_ci`.
   > **Catatan Konektor Database Saat Ini**: Implementasi runtime `server/db.ts` saat ini menggunakan `node:sqlite` (`data/satu_dpbi_prod.db`) secara bawaan agar zero-dependency. Jika Anda menargetkan persistence langsung ke MySQL ArenHost pada runtime, pasangkan adaptor `mysql2/promise` di `server/db.ts` atau jalankan SQLite pada volume disk persisten VPS ArenHost sambil menggunakan `schema_mysql.sql` untuk migrasi relasional terpusat.
3. **Buat Berkas `.env` Produksi di Server Backend** *(jangan pernah commit berkas ini)*:
   ```env
   NODE_ENV="production"
   PORT="3000"
   APP_URL="https://satu.dutapelajarberbudaya.web.id"
   DEMO_MODE="false"
   SESSION_SECRET="<TEMPEL_64_KARAKTER_HEX_ACAK_DISINI>"
   STORAGE_QUOTA_MB="10240"
   KEMENDIKDASMEN_INTEGRATION_ENABLED="false"

   CORS_ALLOWED_ORIGINS="https://satu.dutapelajarberbudaya.web.id"
   COOKIE_SAMESITE="lax"
   COOKIE_DOMAIN=".dutapelajarberbudaya.web.id"
   ```

---

## Tahap 7 — Migrasi Data Awal & Inisialisasi Super Admin Produksi

1. Jalankan server backend dalam mode produksi (`DEMO_MODE="false"`):
   ```bash
   pm2 start server.js --name satu-dpbi-api
   pm2 save
   ```
2. Saat dijalankan pertama kali:
   - 38 data resmi provinsi Indonesia (`provinces`), aturan matriks persetujuan (`approval_matrix_rules`), pekerjaan otomasi (`automation_jobs`), dan pengaturan default organisasi otomatis ditanamkan oleh `ensureSeeded` **tanpa akun demo**.
3. Buka `https://satu.dutapelajarberbudaya.web.id` di peramban:
   - Karena `DEMO_MODE="false"` dan tabel `users` masih kosong, portal otomatis menampilkan formulir **Inisialisasi Super Admin Pertama**.
   - Daftarkan email resmi Ketua/Pengelola Utama dan kata sandi kuat.
   - Setelah akun Super Admin dibuat, fitur bootstrap terkunci permanen.
4. Masuk ke `/pengaturan/pengguna` untuk mulai mengundang Pengurus Nasional, Sekretariat Nasional, dan Koordinator Wilayah menggunakan **token undangan sekali pakai**.

---

## Tahap 8 — Koneksi Frontend–Backend, CORS, HTTPS & Cookie Lintas Subdomain

Verifikasi pengaturan komunikasi antara Vercel dan Backend:
1. **Jika menggunakan satu domain induk (`satu.dutapelajarberbudaya.web.id` & `api.dutapelajarberbudaya.web.id`)**:
   - Gunakan `COOKIE_SAMESITE="lax"` dan `COOKIE_DOMAIN=".dutapelajarberbudaya.web.id"`. Ini lebih ramah terhadap kebijakan *third-party cookie blocking* di Safari/Chrome terbaru.
2. **Jika menggunakan domain berbeda sepenuhnya (mis. `satu-dpbi.vercel.app` & `api.dutapelajarberbudaya.web.id`)**:
   - Atur `COOKIE_SAMESITE="none"` dan kosongkan `COOKIE_DOMAIN=""`.
   - Kedua situs **wajib HTTPS**.
3. **Header Anti-CSRF**:
   - Pastikan proxy Nginx/Cloudflare tidak menghapus header `Origin`, `Cookie`, `Set-Cookie`, dan `X-Requested-With`.

---

## Tahap 9 — Pengujian Pasca-Deployment (Wajib Sebelum Rilis Umum)

Lakukan uji berikut langsung pada URL produksi `https://satu.dutapelajarberbudaya.web.id`:
1. Buka `https://api.dutapelajarberbudaya.web.id/api/health` → pastikan respons JSON: `{"ok":true,"service":"SATU DPBI","version":"4.12.0","mode":"PRODUKSI",...}`.
2. Sebelum upgrade produksi dari v4.11.0 ke v4.12.0, buat backup database SQLite/storage melalui menu `/pengaturan/sistem` dan salin berkas `.zip` backup ke penyimpanan eksternal. Pastikan Migrasi 38 & 39 berjalan idempoten tanpa mengubah nomor surat lama maupun membuka dokumen privat.
3. Login sebagai Super Admin di `https://satu.dutapelajarberbudaya.web.id`, lalu muat ulang halaman (`F5`) → sesi wajib tetap aktif.
4. Uji deep link langsung di bilah alamat: `/masuk`, `/aktivitas-saya`, `/tugas-saya`, `/alumni`, `/proposal/baru`, `/pusat-dokumen`, `/pustaka-dokumen`, `/pustaka-sop`, `/audit-log`, `/status-sistem`.
5. Buat proposal uji coba, unggah lampiran PDF, dan buka pratinjaunya untuk memastikan `storage/private/` memiliki izin tulis (`chmod 750`) serta binary Ghostscript (`gs`) terbaca.
6. Uji logout, login ulang dengan password salah 6 kali untuk memastikan rate limiter HTTP `429` aktif, lalu login kembali.
7. Verifikasi tab `/pengaturan/sesi` menampilkan perangkat aktif dan tombol **Keluar dari Semua Perangkat** berfungsi.

---

## Tahap 10 — Checklist Keamanan & Pemeliharaan Berkala

- [ ] `DEMO_MODE` terkonfirmasi `"false"` di server produksi (tombol demo switch tidak muncul di halaman login).
- [ ] `KEMENDIKDASMEN_INTEGRATION_ENABLED` tetap `"false"`.
- [ ] HTTPS HSTS aktif dan sertifikat SSL auto-renew berjalan di Vercel dan ArenHost.
- [ ] Backup database & folder `storage/private/` terjadwal harian otomatis (lihat `PANDUAN_BACKUP_RESTORE.md`).
- [ ] Peninjauan rutin `/audit-log` dan `/status-sistem` dilakukan minimal mingguan oleh Super Admin/Sekretariat.

---

## Tahap 11 — Penjadwal Email Persisten & Cron Job cPanel (Passenger Node.js 22)

Selain *tick* otomatis di dalam proses server Express, SATU DPBI menyediakan worker cron mandiri di `scripts/email-worker-cron.ts` agar pengiriman email terjadwal (`Asia/Jakarta`), percobaan ulang otomatis (*retry backoff*), pemublikasian pengumuman/banner terjadwal, dan sapuan pengingat akun tidak aktif (H+7/14/30) tetap berjalan andal meskipun proses Passenger sempat *idle* atau restart.

1. Masuk ke **cPanel → Cron Jobs** (pada akun hosting aplikasi `/home/satudut1/satu-dpbi`).
2. Atur jadwal **Every 5 Minutes (`*/5 * * * *`)** dengan perintah:
   ```bash
   cd /home/satudut1/satu-dpbi && /home/satudut1/nodevenv/satu-dpbi/22/bin/node ./node_modules/.bin/tsx scripts/email-worker-cron.ts >> /home/satudut1/logs/email-cron.log 2>&1
   ```
   *(Jika memakai Node.js global/VPS dengan `npx`, gunakan `cd /home/satudut1/satu-dpbi && npx tsx scripts/email-worker-cron.ts >> logs/email-cron.log 2>&1`).*
3. Worker ini menggunakan kunci atomik basis data (`locked_by` / `locked_at`) dan pemulihan *stale lock* sehingga aman dijalankan bersamaan dengan proses utama `server.js` tanpa risiko pengiriman ganda.

