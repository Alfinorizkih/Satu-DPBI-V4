# DAFTAR KETERBATASAN TEKNIS & RISIKO OPERASIONAL — SATU DPBI v4.13.0

Dokumen ini memetakan keterbatasan arsitektur aktual serta risiko tata kelola dan operasional yang harus dipahami oleh Pimpinan, Super Admin, dan Tim Pengembang SATU DPBI.

## 1. Keterbatasan Teknis Sistem

| Kode | Kategori | Keterbatasan Aktual | Dampak Operasional | Mitigasi Saat Ini |
| --- | --- | --- | --- | --- |
| KT-01 | Basis Data | **SQLite Penulis Tunggal (`node:sqlite`)** dengan file lokal `satu_dpbi.sqlite` + `-wal/-shm`. | Tidak dirancang untuk multi-node horizontal scaling yang berbagi file DB lintas kontainer atau NFS. | Gunakan 1 node backend utama berdisk lokal cepat, mode WAL, `busy_timeout`, dan snapshot `VACUUM INTO`. |
| KT-02 | Penjadwalan Hosting | **Proses Node.js Passenger/Serverless dapat idle/sleep** saat tidak ada trafik HTTPS masuk. | Timer `setInterval` internal (`scheduler.ts`) tidak berjalan ketika proses ditidurkan server hosting. | Wajib jadwalkan cPanel Cron tiap 5 menit ke `POST/GET /api/cron/tick` (`X-Cron-Secret`) atau CLI `scripts/email-worker-cron.ts`. |
| KT-03 | Penyimpanan Berkas | Berkas unggahan (`storage/private/`) dan backup (`storage/backups/`) berada pada **disk lokal server**. | Jika disk penuh (`HTTP 507`) atau server rusak tanpa salinan off-site, arsip dapat hilang. | Pantau metrik disk di `/status-sistem`, jalankan deduplikasi SHA-256, dan unduh arsip backup ZIP secara berkala ke penyimpanan off-site. |
| KT-04 | Pemeliharaan Kode | Sebagian berkas router backend berukuran besar (`server/routes.ts`, `server/routes_addendum.ts`, `server/db.ts`). | Perubahan pada alur inti berisiko memengaruhi lintas modul jika tidak disertai pengujian regresi. | Wajib jalankan `npm run lint`, `npm test` (seluruh test suite `server/*.test.ts` & `src/lib/*.test.ts`), dan `npm run build`. |
| KT-05 | Skema Ganda | `database/schema_mysql.sql` (86 tabel) tertinggal jauh dari SQLite (182 tabel). | Tim baru bisa keliru mengira produksi memakai MySQL atau mencoba mengeksekusi migrasi v4.13 di MySQL. | Dokumentasi eksplisit menetapkan SQLite WAL sebagai mesin tunggal v4.13.0 dan melabeli MySQL sebagai referensi historis v4.4.0. |
| KT-06 | Verifikasi Eksternal | Validasi berkas Google Drive bergantung pada izin publik/berbagi tautan & `GOOGLE_DRIVE_API_KEY`. | Tautan Drive privat gagal dicek otomatis dan memerlukan verifikasi manual Seknas/Korwil. | Status jatuh aman ke `menunggu_verifikasi_manual` dengan instruksi berbagi yang jelas. |

## 2. Matriks Risiko Tata Kelola, Keamanan & Operasional

| Kode | Skenario Risiko | Tingkat Risiko | Kontrol Pencegahan & Pemulihan |
| --- | --- | :---: | --- |
| RS-01 | **Pemulihan Backup (Restore) yang Keliru** menimpa transaksi terbaru atau berasal dari arsip korup. | **Tinggi** | Memerlukan izin `sistem:restore` (Super Admin), validasi SHA-256 + `integrity_check` pra-pulih, **Pre-Restore Safety Snapshot** otomatis, serta pembersihan atomik `-wal/-shm`. |
| RS-02 | **Penyalahgunaan atau Kebocoran API Key v1 / Kredensial Admin**. | **Tinggi** | Key mentah tampil 1 kali saja, DB menyimpan hash SHA-256, header Bearer wajib, validasi `allowed_domains`, rate limiter, dan audit `api_usage_logs`; segera rotasi/cabut key di `/pengaturan/integrasi`. |
| RS-03 | **Pelanggaran Privasi Pelajar di Bawah Umur (<18 Tahun) & Kebocoran PII di Portal Publik**. | **Kritis** | Endpoint publik & portal `/verify/:id` melarang PII sensitif; pesan galeri/artikel tervalidasi; DM chat terisolasi; kegiatan peserta <18 tahun mewajibkan >= 2 pendamping dewasa di modul `/perlindungan`. |
| RS-04 | **Konflik Kepentingan pada Penyetujuan atau Laporan Whistleblowing**. | **Tinggi** | Blokir tegas *self-approval* (`HTTP 403`), TPA 2 orang berbeda untuk aksi kritikal, *conflict rerouting* pada pengaduan pejabat internal, dan `evidence_hold` (`HTTP 423`) pada pesan bukti. |
| RS-05 | **Kegagalan Migrasi atau Kesalahan Deployment di Server Produksi** (menimpa `.env` / `storage/` / DB aktif). | **Tinggi** | Wajib backup WAL-safe lengkap sebelum deploy, uji migrasi pada DB salinan terisolasi, larangan menimpa `.env`, `data/`, `storage/`, dan `.htaccess`. |
| RS-06 | **Alumni Kehilangan Akses Mendadak Setelah Masa Bakti Berakhir**. | **Sedang** | Jendela akses 30 hari dengan pengingat bertahap (H-7, H-3, Hari Terakhir), opsi unduh sertifikat/portofolio mandiri, dan hak perpanjangan sementara oleh Super Admin. |
