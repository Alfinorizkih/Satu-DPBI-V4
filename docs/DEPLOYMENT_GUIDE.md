# Panduan Deployment Terkendali (Staging & Produksi) — SATU DPBI v4.5.0

Panduan ini mengatur prosedur rilis **SATU DPBI v4.5.0** dari repository sumber (`Alfinorizkih/Satu-DPBI-V4`, branch `main`) menuju lingkungan **Staging** (`/home/satudut1/satu-dpbi-staging`) dan **Produksi** (`/home/satudut1/satu-dpbi`) di server **cPanel Passenger (Node.js 22.23.5 / npm 10.9.9)**.

> **Aturan Perlindungan Produksi (WAJIB DIPATUHI):**
> Dilarang keras menimpa produksi secara langsung sebelum verifikasi build, pengujian otomatis, backup, dan uji staging lulus.  
> **JANGAN PERNAH** menghapus atau menimpa direktori `data/`, `storage/`, `tmp/`, file `.env`, `.htaccess`, konfigurasi Passenger wrapper, maupun arsip backup yang sudah ada.

---

## 1. Konteks Infrastruktur Terverifikasi

| Komponen | Nilai Operasional |
|---|---|
| Domain Produksi | `https://satu.dutapelajarberbudaya.web.id` |
| Repository GitHub | `https://github.com/Alfinorizkih/Satu-DPBI-V4.git` (branch `main`) |
| Root Produksi | `/home/satudut1/satu-dpbi` (bukan working tree Git; di-deploy dari artefak rilis teruji) |
| Root Staging | `/home/satudut1/satu-dpbi-staging` |
| Runtime Target | Node.js `22.23.5` (minimal Node 22.x untuk `node:sqlite`), npm `10.9.9`, cPanel Phusion Passenger |
| File Startup Server | `server.js` (hasil kompilasi `esbuild server.ts`) |
| Database Produksi | `data/satu_dpbi_prod.db` (SQLite WAL mode) + cadangan ZIP di `storage/backups/` |

---

## 2. Pra-Syarat Rilis (Sebelum Sentuh Staging/Produksi)

Jalankan pada environment CI / build mesin dengan kode final:

1. **Sinkronisasi Git & Pemeriksaan Tree**:
   ```bash
   git status
   git pull origin main
   ```
   *(Catatan: Jika membangun dari workspace kontainer non-git, salin seluruh file sumber terverifikasi kecuali `node_modules/`, `data/`, `storage/`, `tmp/`, dan `.env` ke working clone lokal terlebih dahulu sebelum `git commit` & tag `v4.5.0`.)*

2. **Verifikasi Kualitas Lengkap**:
   ```bash
   npm ci
   npm run lint
   npm test
   npm run build
   ```
   Pastikan:
   - `npm run lint` (`tsc --noEmit`) keluar dengan kode `0`.
   - `npm test` meluluskan `76/76` sub-tes tanpa skip/gagal.
   - `npm run build` menghasilkan `dist/` dan `server.js` terbaru.
   - Jalankan `npm audit --omit=dev --audit-level=high` untuk memastikan tidak ada kerentanan dependensi tinggi/kritis.

3. **Buat Paket Artefak Rilis (tanpa menyertakan data/storage/secret)**:
   ```bash
   npm run package:zip
   ```
   Atau arsipkan hanya file aplikasi (`dist/`, `server.js`, `server/`, `src/`, `public/`, `database/`, `scripts/`, `package.json`, `package-lock.json`, `metadata.json`, `docs/`) tanpa menimpa `.env`, `data/`, `storage/`, `tmp/`, `.htaccess`, dan file Passenger wrapper.

---

## 3. Tahap Deployment ke Staging (`/home/satudut1/satu-dpbi-staging`)

1. **Backup Staging Terlebih Dahulu**:
   ```bash
   mkdir -p /home/satudut1/backups/staging
   tar -czf /home/satudut1/backups/staging/staging_pre_v45_$(date +%F_%H%M).tar.gz \
     -C /home/satudut1/satu-dpbi-staging \
     --exclude=node_modules .
   ```
2. **Ekstrak Artefak Rilis & Pasang Dependensi Produksi**:
   - Pertahankan `/home/satudut1/satu-dpbi-staging/.env`, `data/`, `storage/`, `tmp/`, dan wrapper Passenger.
   - Jalankan instalasi & build via environment Node 22 cPanel (tidak membunuh proses staging secara paksa; gunakan mekanisme restart Passenger):
   ```bash
   cd /home/satudut1/satu-dpbi-staging
   npm ci --omit=dev
   mkdir -p tmp
   touch tmp/restart.txt
   ```
3. **Uji Staging Sebelum Produksi**:
   - Cek `GET https://<domain-staging>/api/health` → `ok: true`, `version: "4.5.0"`.
   - Cek `GET https://<domain-staging>/api/system/version` → `version: "4.5.0"`, `maintenanceMode: false`.
   - Uji login, OTP, Pusat Kendala (`?tiket=`), Formulir Personel (mode folder Drive), `/angkatan` (Sekretariat ajukan tutup resmi), `/persetujuan`, `/verify`, dan ekspor PDF/unduhan APK (`Content-Disposition: attachment`).

---

## 4. Tahap Deployment Terkendali ke Produksi (`/home/satudut1/satu-dpbi`)

1. **Backup Penuh Produksi (Wajib Lulus Checksum SHA-256)**:
   - Masuk sebagai Super Admin di portal produksi `/sistem` → klik **Buat Backup Sekarang** + **Validasi SHA-256** + unduh salinan offline.
   - Selain itu buat arsip tingkat shell sebelum ekstraksi file baru:
   ```bash
   mkdir -p /home/satudut1/backups/prod
   tar -czf /home/satudut1/backups/prod/prod_pre_v45_$(date +%F_%H%M).tar.gz \
     -C /home/satudut1/satu-dpbi \
     --exclude=node_modules .
   ```
2. **Aktifkan Mode Pemeliharaan Sementara (Opsional untuk Jendela Perubahan)**:
   - Jika organisasi memilih jendela pemeliharaan singkat saat swap berkas: aktifkan Mode Pemeliharaan melalui UI `/pemeliharaan` (Mode A, dengan pesan jelas & ETA jujur).
3. **Deploy Berkas Baru Tanpa Menghapus Data Persisten**:
   - Salin file rilis teruji (`dist/`, `server.js`, `server/`, `public/`, `database/`, `scripts/`, `package.json`, `package-lock.json`, `docs/`, `CHANGELOG.md`, `metadata.json`) ke `/home/satudut1/satu-dpbi`.
   - Pastikan **tidak** menimpa `data/`, `storage/`, `tmp/`, `.env`, `.htaccess`, dan file Passenger wrapper.
   - Verifikasi variabel `.env` produksi:
     - `NODE_ENV="production"`
     - `DEMO_MODE="false"`
     - `APP_URL="https://satu.dutapelajarberbudaya.web.id"`
     - `SESSION_SECRET` kuat (≥ 64 hex)
     - Konfigurasi SMTP valid jika email langsung diaktifkan.
4. **Instal Dependensi & Restart Passenger**:
   ```bash
   cd /home/satudut1/satu-dpbi
   npm ci --omit=dev
   mkdir -p tmp
   touch tmp/restart.txt
   ```
   *(Atau klik tombol **Restart** pada menu **Setup Node.js App** di cPanel).*

---

## 5. Verifikasi Pasca-Deploy (Smoke Test Produksi)

Wajib dilakukan segera setelah restart Passenger sebelum menyatakan rilis selesai:

1. **Health & Readiness Endpoint**:
   - `curl -fsS https://satu.dutapelajarberbudaya.web.id/api/health` → pastikan `"ok":true`, `"version":"4.5.0"`, `"mode":"PRODUKSI"`.
   - `curl -fsS https://satu.dutapelajarberbudaya.web.id/api/system/version` → pastikan `"version":"4.5.0"` dan `"maintenanceMode":false` (matikan Mode Pemeliharaan via `/pemeliharaan` bila sempat dinyalakan saat deploy).
   - `curl -fsS https://satu.dutapelajarberbudaya.web.id/api/ready` → status HTTP `200`.
2. **Pemeriksaan Database & Antarmuka Publik**:
   - Akses `/` → pastikan beranda publik & slideshow banner tampil utuh, footer menampilkan `v4.5.0`, serta tidak ada galat konsol.
   - Uji login Super Admin di `/login` (konfirmasi tombol demo tidak muncul karena `DEMO_MODE="false"`).
   - Periksa `/kesiapan-peluncuran` dan `/status-sistem` → seluruh pemeriksaan live SQLite, storage, dan hash dokumen sehat.
   - Pantau log Passenger / aplikasi selama 15–30 menit pertama untuk memastikan nol galat `500`.

Jika ditemukan regresi kritikal pada salah satu langkah di atas, segera ikuti prosedur pada `docs/ROLLBACK_GUIDE.md`.
