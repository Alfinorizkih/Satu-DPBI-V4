# Panduan Pemulihan & Rollback Cepat — SATU DPBI v4.5.0

Setiap rilis wajib memiliki jalur pemulihan yang teruji dan aman terhadap data produksi. Gunakan panduan ini jika terjadi kegagalan startup, error berulang setelah deployment `v4.5.0`, atau gangguan fungsional kritikal di lingkungan staging/produksi.

> **Aturan Keselamatan Utama:**
> 1. Jangan menghapus `data/` maupun `storage/` dalam keadaan panik.
> 2. Jangan mengganti basis data tanpa memverifikasi checksum `SHA-256` cadangan terlebih dahulu.
> 3. Gunakan **Mode Pemeliharaan HTTP 503** jika sistem masih dapat diakses dan memerlukan isolasi trafik saat pemulihan berlangsung.

---

## 1. Skenario A — Rollback Kode Aplikasi (Database Masih Kompatibel)

Karena `v4.5.0` **tidak melakukan migrasi destruktif** (seluruh 22 tabel/kolom kompatibel dengan `v4.4.0`), kegagalan pada kode aplikasi dapat dipulihkan tanpa menyentuh `data/satu_dpbi_prod.db`:

1. **Isolasi Trafik (Opsional)**:
   - Jika portal masih hidup dan admin dapat masuk ke `/pemeliharaan`, aktifkan Mode Pemeliharaan (Mode A) agar pengguna menerima halaman resmi `HTTP 503`.
2. **Amankan Kondisi Saat Ini Sebelum Rollback**:
   ```bash
   tar -czf /home/satudut1/backups/prod/failed_attempt_$(date +%F_%H%M).tar.gz \
     -C /home/satudut1/satu-dpbi --exclude=node_modules dist server.js server src package.json
   ```
3. **Pulihkan Berkas Aplikasi dari Arsip Pre-Deploy Terakhir**:
   ```bash
   cd /home/satudut1/satu-dpbi
   # Ekstrak HANYA folder aplikasi dari backup pre-deploy (jangan menimpa data/, storage/, .env, .htaccess, tmp/)
   tar -xzf /home/satudut1/backups/prod/prod_pre_v45_<TIMESTAMP>.tar.gz \
     --exclude='data' --exclude='data/*' \
     --exclude='storage' --exclude='storage/*' \
     --exclude='.env' --exclude='.htaccess' --exclude='tmp'
   npm ci --omit=dev
   ```
4. **Restart Phusion Passenger**:
   ```bash
   mkdir -p /home/satudut1/satu-dpbi/tmp
   touch /home/satudut1/satu-dpbi/tmp/restart.txt
   ```
5. **Verifikasi Pemulihan**:
   - Cek `GET /api/health` → `ok: true` dan versi kembali ke versi sebelum rilis (`4.4.0`).
   - Cek login dan fitur kritis, lalu matikan Mode Pemeliharaan jika diaktifkan.

---

## 2. Skenario B — Pemulihan Basis Data & Berkas Privat (Restore Backup)

Jika terjadi korupsi data atau insiden data akibat kesalahan operasional:

### Jalur 1 — Melalui Portal Super Admin (`/sistem`)
1. Masuk sebagai **Super Admin** ke `/sistem` (atau melalui `/admin-access` bila mode pemeliharaan aktif).
2. Pilih arsip cadangan `satu_dpbi_backup_*.zip` target pada daftar Backup.
3. Klik **Validasi SHA-256** → pastikan status validasi lolos dan cocok dengan checksum tercatat.
4. Klik **Pulihkan (Restore)** (atau ajukan melalui **Persetujuan Dua Orang** bila kebijakan produksi mewajibkan `two_person_approvals`).
5. Setelah restore selesai (`resetDbConnection()` menutup koneksi, mengganti `database.sqlite`, membersihkan `-wal`/`-shm`, dan membuka ulang koneksi WAL), verifikasi data melalui `/audit-log` dan `/kualitas-data`.

### Jalur 2 — Pemulihan Darurat via Shell Server (Jika Portal Tidak Dapat Diakses)
1. Hentikan/tahan trafik masuk (aktifkan maintenance `.htaccess` sementara atau masuk lewat terminal SSH/cPanel).
2. **Salin data berjalan saat ini ke folder karantina terlebih dahulu**:
   ```bash
   mkdir -p /home/satudut1/backups/quarantine_$(date +%F_%H%M)
   cp -a /home/satudut1/satu-dpbi/data /home/satudut1/backups/quarantine_$(date +%F_%H%M)/
   ```
3. **Verifikasi integritas arsip cadangan ZIP (`sha256sum`)**, ekstrak `database.sqlite` ke file sementara, uji `PRAGMA integrity_check;` dengan `node` / `sqlite3`:
   ```bash
   node -e "import('node:sqlite').then(({DatabaseSync})=>{const db=new DatabaseSync('/tmp/restore_check/database.sqlite'); console.log(db.prepare('PRAGMA integrity_check').all());})"
   ```
4. Hapus file `-wal` dan `-shm` lama sebelum mengganti `data/satu_dpbi_prod.db`, salin `database.sqlite` yang lolos `integrity_check`, lalu restart Passenger via `touch tmp/restart.txt`.

---

## 3. Penanganan Insiden & Eskalasi

1. Setiap kegagalan API `5xx` menghasilkan kode referensi **`ERR-...`** yang terekam pada tabel `system_errors` (dapat ditelusuri di `/status-sistem` tanpa membocorkan stack trace ke pengguna).
2. Jika Mode Pemeliharaan tidak sengaja tertinggal dalam kondisi aktif:
   - Buka rute pemulihan resmi `/admin-access` (atau `/pemeliharaan` sebagai Super Admin), matikan Mode Pemeliharaan, dan konfirmasi `GET /api/system/version` mengembalikan `"maintenanceMode": false`.
3. Catat setiap insiden rollback dalam log operasional organisasi beserta waktu mulai, akar masalah sementara, arsip backup yang dipulihkan, dan verifikasi pasca-pulih.
