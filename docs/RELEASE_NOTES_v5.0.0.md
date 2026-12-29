# RELEASE NOTES — SATU DPBI v5.0.0

**Nama Sistem:** SATU DPBI (*Sistem Administrasi Terpadu Duta Pelajar Berbudaya Indonesia*)  
**Versi Rilis:** `5.0.0`  
**Tanggal Rilis:** 28 Desember 2026  
**Target Domain Produksi:** `https://satu.dutapelajarberbudaya.web.id`

---

## Ringkasan Eksekutif

Rilis **SATU DPBI v5.0.0** menghadirkan pembaruan desain menyeluruh berbasis **Glassmorphism (Light `#FFFFFF` & Dark `#09090B`)**, penguatan kepatuhan operasional administrasi Duta, tata kelola dokumen yang lebih terkendali, serta hadirnya **Hub API Multi-Tenant** untuk integrasi ekosistem eksternal yang aman. Seluruh pembaruan dibangun secara **non-destruktif** agar data historis—termasuk angkatan terdahulu (`batch-1`, `batch-2`), penomoran surat/dokumen lama, dan rekam jejak personalia—tetap utuh 100%.

---

## Sorotan Kemampuan Baru

1. **Antarmuka Modern Light & Dark Mode + Mobile-Ready**
   - Tampilan portal publik dan internal kini konsisten dengan palet putih bersih di Light Mode dan karbon gelap di Dark Mode, lengkap dengan navigasi yang tetap terjangkau di atas layar (*sticky navbar*) serta tampilan kartu banner promo khusus perangkat seluler yang tajam dan mudah dibaca.

2. **Kepatuhan Otomatis LKL Wajib 7 Hari**
   - Setiap proposal kegiatan yang disetujui/diselesaikan secara otomatis membuat kewajiban pelaporan LKL berdurasi 7 hari (168 jam) lengkap dengan pemantauan status *Menunggu*, *Terlambat*, dan *Terpenuhi*.

3. **Tautan Berbagi Dokumen Terkontrol & Jejak Audit**
   - Administrator dapat menerbitkan tautan berbagi dokumen dengan tingkat akses **Publik**, **Wajib Login**, atau **Terbatas Peran Tertentu**, disertai batas kedaluwarsa, pencabutan instan (`410 Gone`), serta log akses yang aman.

4. **Hub API Multi-Tenant, Kuota, & Webhook HMAC-SHA256**
   - Aplikasi pihak ketiga atau portal mitra kini dapat memperoleh ruang data dan berkas terisolasi (`/api/v1/tenant/*`), batas kuota harian/penyimpanan mandiri, dokumentasi interaktif **OpenAPI 3.1** (`/api/v1/docs`), dan pengiriman webhook dengan tanda tangan kriptografis `X-DPBI-Signature-256`.

5. **Kalender Terpadu, Form Builder Terpisah, & Pemisahan Layer Yayasan**
   - Agenda organisasi, tenggat tugas, jadwal editorial, dan masa berlaku MoU disatukan dalam satu sumber kalender dengan filter PIC yang akurat.
   - Modul pembuat formulir, editor field, dan rekap tanggapan (`.xlsx` / `.csv`) kini dipisah dalam alur kerja khusus yang lebih rapi.
   - Struktur organisasi secara visual dan skematis memisahkan naungan **Yayasan / Dewan Pembina** dari hierarki operasional DPBI.

6. **Diagnostik Sistem 9 Komponen & Proteksi Penghapusan Media**
   - Halaman *Status & Kesehatan Sistem* kini memantau SQLite WAL, mesin sesi, penyimpanan privat, aset banner publik, direktori backup, SMTP, penjadwal WIB, runtime API, dan versi migrasi (`#42`) secara langsung.
   - Media yang masih dipakai tidak bisa terhapus tidak sengaja (`HTTP 409`), dan berkas yang dihapus masuk ke *Sampah* agar dapat dipulihkan.

---

## Kompatibilitas & Jaminan Data Lama

- **Angkatan Historis Aman:** Standar durasi angkatan 3 bulan hanya diterapkan untuk angkatan baru atau perencanaan aktif; angkatan lama berstatus selesai/arsip tidak berubah.
- **Penomoran Dokumen Historis Tetap:** Seluruh nomor referensi `PROP`, `LKL`, `DOC`, `SURAT`, dan arsip lama dipertahankan tanpa penomoran ulang.
- **Migrasi Idempoten:** Migrasi `#42` aman dijalankan ulang dan dilengkapi mekanisme *rollback* (`rollbackMigration42`) serta snapshot SQLite WAL-safe (`VACUUM INTO`).

---

## Persyaratan Konfigurasi Produksi Wajib

Sebelum menjalankan v5.0.0 di server produksi, pastikan variabel `.env` produksi memenuhi ketentuan berikut:
- `NODE_ENV=production` dan `DEMO_MODE=false` (wajib agar database demo tidak pernah aktif di produksi).
- `SESSION_SECRET` dan `CRON_SECRET` menggunakan string acak kriptografis yang kuat (jangan gunakan nilai contoh `.env.example`).
- `CORS_ALLOWED_ORIGINS` mencakup domain resmi `https://satu.dutapelajarberbudaya.web.id`.
- `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, dan `SMTP_FROM` diisi jika ingin mengaktifkan pengiriman email eksternal nyata (jika kosong, sistem berjalan pada mode antrean internal *sandbox outbox* dengan aman).
