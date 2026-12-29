# PANDUAN DEPLOYMENT & ROLLBACK PRODUKSI — SATU DPBI v5.0.0

Dokumen ini menjadi prosedur standar operasional (*runbook*) untuk menaikkan versi produksi **SATU DPBI** dari `v4.13.0` (skema `#41`) ke **`v5.0.0`** (skema `#42`) secara aman pada lingkungan **cPanel / Phusion Passenger + Node.js v22 + SQLite WAL**.

- **Direktori Aplikasi Produksi:** `/home/satudut1/satu-dpbi`
- **URL Produksi:** `https://satu.dutapelajarberbudaya.web.id`
- **Target Versi:** `5.0.0` (Migrasi Database `#42`)

---

## 1. Pra-Syarat & Pemeriksaan Awal (Pre-Flight)

Pastikan seluruh gate rilis lokal/CI telah lulus sebelum menyentuh server produksi:

1. **Verifikasi Runtime Server:**
   - Node.js versi **22.x** (`node -v`) dan npm kompatibel (`npm -v`).
   - Tersedia ruang disk yang cukup untuk backup penuh + build artefak (`df -h`).
   - Biner pendukung PDF/media (seperti Ghostscript dan Poppler) tersedia bila fitur pemrosesan PDF diaktifkan.
2. **Validasi Kode & Build Sumber:**
   ```bash
   npm ci
   npm run lint
   npm test
   npm audit --omit=dev --audit-level=high
   npm run build
   ```
   Pastikan `npm run build` menghasilkan folder `dist/` dan berkas `server.js` tanpa error.
3. **Pastikan `.env` Produksi Aman (Jangan Pernah Timpa `.env` Saat Deploy):**
   - `NODE_ENV=production`
   - `DEMO_MODE=false`
   - `APP_URL="https://satu.dutapelajarberbudaya.web.id"`
   - `CORS_ALLOWED_ORIGINS="https://satu.dutapelajarberbudaya.web.id"`
   - `SESSION_SECRET` & `CRON_SECRET` terisi nilai acak produksi (bukan placeholder).

---

## 2. Backup Wajib Sebelum Deployment (WAL-Safe)

> **PERINGATAN KERAS:** Karena SQLite menggunakan mode **WAL (Write-Ahead Logging)**, menyalin file `.sqlite` secara langsung dengan `cp` saat transaksi berlangsung berisiko menghasilkan database korup atau kehilangan transaksi terbaru di `-wal`. **Selalu gunakan `sqlite3 .backup` atau `VACUUM INTO`.**

Jalankan dari server produksi (atau buat direktori backup bertimestamp):

```bash
BACKUP_DIR="/home/satudut1/backups/satu-dpbi-pre-v5.0.0-$(date +%Y%m%d-%H%M%S)"
mkdir -p "$BACKUP_DIR"

# 1. Backup database SQLite secara WAL-safe (sesuaikan path file DB aktual di storage/data)
DB_PATH="/home/satudut1/satu-dpbi/storage/satu_dpbi.sqlite"
sqlite3 "$DB_PATH" "PRAGMA wal_checkpoint(TRUNCATE);"
sqlite3 "$DB_PATH" ".backup '$BACKUP_DIR/satu_dpbi.sqlite'"

# 2. Validasi integritas file hasil backup
sqlite3 "$BACKUP_DIR/satu_dpbi.sqlite" "PRAGMA integrity_check;"
sqlite3 "$BACKUP_DIR/satu_dpbi.sqlite" "PRAGMA foreign_key_check;"

# 3. Backup storage, uploads, dokumen publik, serta konfigurasi environment & Passenger
cp -a /home/satudut1/satu-dpbi/storage "$BACKUP_DIR/storage"
cp -a /home/satudut1/satu-dpbi/.env "$BACKUP_DIR/.env.bak"
[ -f /home/satudut1/satu-dpbi/.htaccess ] && cp -a /home/satudut1/satu-dpbi/.htaccess "$BACKUP_DIR/.htaccess.bak"
```

Jangan lanjut ke tahap deployment jika `PRAGMA integrity_check` tidak mengembalikan `ok` atau terdapat baris pelanggaran pada `PRAGMA foreign_key_check`.

---

## 3. Uji Migrasi #42 pada Salinan Database Produksi (Dry-Run)

Sebelum aplikasi produksi dijalankan pada database asli, uji Migrasi `#42` pada salinan terisolasi:

1. Salin `$BACKUP_DIR/satu_dpbi.sqlite` ke direktori staging sementara (misalnya `/tmp/dpbi-m42-test/satu_dpbi.sqlite`).
2. Jalankan inisialisasi skema aplikasi terhadap database salinan tersebut (misalnya menggunakan skrip `initDatabase` pada path salinan di environment terisolasi dengan `DEMO_MODE=false`).
3. Verifikasi hasil migrasi pada salinan:
   ```bash
   TEST_DB="/tmp/dpbi-m42-test/satu_dpbi.sqlite"
   sqlite3 "$TEST_DB" "PRAGMA integrity_check;"          # Harus: ok
   sqlite3 "$TEST_DB" "PRAGMA foreign_key_check;"        # Harus: kosong (0 baris)
   sqlite3 "$TEST_DB" "SELECT version, name FROM schema_migrations ORDER BY version DESC LIMIT 3;"
   sqlite3 "$TEST_DB" "SELECT key, value FROM system_settings WHERE key IN ('app_version','default_batch_duration_months','map_category_colors');"
   sqlite3 "$TEST_DB" "SELECT COUNT(*) FROM batches; SELECT COUNT(*) FROM documents; SELECT COUNT(*) FROM flagship_programs;"
   ```
4. Pastikan data angkatan lama (`batch-1`, `batch-2`) dan jumlah dokumen historis tetap sama persis dengan sebelum migrasi. Jika ada kegagalan, **HENTIKAN** deployment.

---

## 4. Prosedur Deployment ke Produksi (`/home/satudut1/satu-dpbi`)

1. **Sinkronkan Kode Sumber Tanpa Menimpa Data Produksi:**
   - **JANGAN** menimpa atau menghapus `.env`, `storage/`, `uploads/`, `.htaccess`, maupun file `.sqlite*` produksi.
   - Ambil commit rilis v5.0.0 (`git fetch origin && git checkout <commit-v5.0.0>` atau unggah artefak kode sumber baru selain folder `storage/`, `.env`, `.htaccess`, `tmp/`).
2. **Pasang Dependensi & Bangun Ulang Produksi:**
   ```bash
   cd /home/satudut1/satu-dpbi
   npm ci --omit=dev || npm ci
   npm run build
   ```
   *(Catatan: Jika `npm run build` memerlukan `devDependencies` seperti `vite` & `esbuild`, jalankan `npm ci` lalu `npm run build`, atau bangun `dist/` dan `server.js` di CI lalu salin ke server bersama `node_modules` produksi).*
3. **Pastikan Entry Point & Konfigurasi Passenger:**
   - Periksa agar Passenger / start script menunjuk ke `server.js` dengan `NODE_ENV=production` (`"start": "NODE_ENV=production node server.js"`).
4. **Restart Aplikasi Passenger:**
   ```bash
   mkdir -p /home/satudut1/satu-dpbi/tmp
   touch /home/satudut1/satu-dpbi/tmp/restart.txt
   ```

---

## 5. Verifikasi Pasca-Deployment

Segera lakukan pengecekan berikut setelah `tmp/restart.txt` disentuh:

1. **Health Check HTTP:**
   ```bash
   curl -sS https://satu.dutapelajarberbudaya.web.id/api/health
   ```
   Pastikan status sehat dan versi mencerminkan `5.0.0` (tanpa mode demo aktif).
2. **Pemeriksaan Panel Admin:**
   - Login sebagai **Super Admin** pada `https://satu.dutapelajarberbudaya.web.id/masuk`.
   - Pastikan **tidak ada** banner *Mode Simulasi / Demo* di bagian atas halaman.
   - Buka `/status-sistem`: pastikan kartu **Basis Data Utama Terpadu** menampilkan `quick_check: ok · WAL` serta `Skema: 42 migrasi (#42)`, dan 9 komponen pemeriksaan real-time berstatus sehat/sesuai konfigurasi.
   - Buka portal publik `/` (Desktop & Mobile) serta `/pengaturan/integrasi` untuk memastikan seluruh aset CSS/JS termuat tanpa error 404/500.

---

## 6. Prosedur Rollback Darurat (`v5.0.0` → `v4.13.0`)

Apabila ditemukan kendala kritis setelah upgrade, tersedia dua jalur pemulihan:

### Opsi A — Rollback Penuh Snapshot Backup (Paling Aman & Direkomendasikan)
Gunakan opsi ini jika aplikasi akan dikembalikan utuh ke kondisi tepat sebelum upgrade:

1. Hentikan/nonaktifkan sementara akses aplikasi atau aktifkan mode pemeliharaan.
2. Kembalikan kode sumber ke tag/commit `v4.13.0` dan jalankan `npm ci && npm run build`.
3. Pindahkan file database aktif (termasuk `-wal` dan `-shm`) ke folder karantina, lalu pulihkan snapshot tervalidasi dari `$BACKUP_DIR`:
   ```bash
   QUARANTINE="/home/satudut1/backups/failed-v5-$(date +%Y%m%d-%H%M%S)"
   mkdir -p "$QUARANTINE"
   mv /home/satudut1/satu-dpbi/storage/satu_dpbi.sqlite* "$QUARANTINE/"

   cp -a "$BACKUP_DIR/satu_dpbi.sqlite" /home/satudut1/satu-dpbi/storage/satu_dpbi.sqlite
   sqlite3 /home/satudut1/satu-dpbi/storage/satu_dpbi.sqlite "PRAGMA integrity_check;"
   ```
4. Kembalikan berkas `storage/` lain bila ada perubahan, lalu restart Passenger:
   ```bash
   touch /home/satudut1/satu-dpbi/tmp/restart.txt
   ```

### Opsi B — Rollback Skema Migrasi `#42` In-Place (Menggunakan `rollbackMigration42`)
Gunakan opsi ini hanya bila ingin melepas tabel-tabel baru v5.0.0 (`api_tenants`, `lkl_obligations`, `document_share_links`, dll.) tanpa mengganti file database:

1. Buat backup WAL-safe kondisi terkini terlebih dahulu ke direktori cadangan terpisah.
2. Jalankan skrip Node/TSX satu kali yang memanggil `rollbackMigration42(db)` dari `server/db.ts` terhadap database target:
   ```bash
   npx tsx -e "
   import { DatabaseSync } from 'node:sqlite';
   import { rollbackMigration42 } from './server/db.ts';
   const db = new DatabaseSync('/home/satudut1/satu-dpbi/storage/satu_dpbi.sqlite');
   rollbackMigration42(db);
   db.close();
   console.log('Rollback Migration 42 selesai.');
   "
   ```
   Fungsi `rollbackMigration42` akan menghapus tabel & indeks baru Migrasi `#42`, mengembalikan `system_settings.app_version` menjadi `'4.13.0'`, dan menghapus baris versi `42` dari `schema_migrations`, sembari tetap menjaga kolom tambahan yang bersifat non-destruktif.
3. Kembalikan kode sumber ke `v4.13.0`, jalankan `npm run build`, dan sentuh `tmp/restart.txt`.
