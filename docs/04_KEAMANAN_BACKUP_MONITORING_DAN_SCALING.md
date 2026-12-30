# BAGIAN XX — 04. KEAMANAN, BACKUP WAL, MONITORING, & SCALING

---

## 1. Mekanisme Keamanan Berlapis

1. **Verifikasi Webhook HMAC & Anti-Replay (`server/routes_platform_services.ts`)**:
   - Header wajib pada inbound webhook: `x-dpbi-webhook-signature: sha256=<hex>`, `x-dpbi-webhook-timestamp` (epoch detik), dan `x-dpbi-delivery-id`.
   - Jendela toleransi timestamp ketat ($\pm 300$ detik); permintaan kedaluwarsa ditolak `HTTP 401` guna mencegah *replay attack*.
   - Perbandingan HMAC menggunakan `crypto.timingSafeEqual` agar tahan *timing attack*.
   - `delivery_id` disimpan di `platform_webhook_inbound_logs` sehingga pengiriman ulang dengan `delivery_id` sama dikembalikan secara idempoten (`duplicateIgnored: true`) tanpa memproses efek ganda.
2. **Isolasi Lintas Tenant & Sanitasi PII**:
   - Setiap query DBaaS dan Storage memfilter ketat berdasarkan `tenantId` dari token API yang sedang terotentikasi; akses lintas aplikasi mengembalikan `HTTP 404` sehingga tidak membocorkan keberadaan resource pihak lain.
   - Endpoint `/api/v1/public/*` dan modul baca `/api/v1/platform/satu/*` membersihkan kolom sensitif (email pribadi mentah, nomor telepon pribadi, NIK) melalui `sanitizePublicRecord`.
3. **Perlindungan Penghapusan Objek Penyimpanan & Dokumen Terbit**:
   - Penghapusan permanen objek storage yang masih terikat pada `official_documents` aktif otomatis diblokir (`HTTP 409 Conflict`).
   - Dokumen resmi yang dicabut/dihapus dikunci nomor dan `verification_id`-nya secara permanen via `deleted_document_tombstones` dan `official_number_cancellations`.
4. **Rate Limiter Nyata Berbasis Sliding Window**:
   - Diberlakukan per `key_id` (`rate_limit_per_min`), menghasilkan `HTTP 429 Too Many Requests` disertai header `Retry-After` yang terverifikasi pada pengujian beban serentak.

---

## 2. Backup WAL-Safe, Verifikasi 3-Lapis, & Pre-Restore Rollback

Implementasi pada `server/routes_platform_reliability.ts` menghindari penyalinan mentah file `.sqlite` yang sedang ditulis:
1. **Create Backup (`VACUUM INTO`)**:
   - Menjalankan perintah SQLite `VACUUM INTO '<path>'` sehingga menghasilkan snapshot konsisten penuh meski lalu lintas transaksi WAL sedang berlangsung, lalu menghitung checksum **SHA-256** dan mencatat ukuran aktual.
2. **Verify Backup (3 Tahap)**:
   - Validasi integritas checksum `sha256` terhadap berkas cadangan di disk.
   - Membuka database cadangan dalam mode *read-only* dan mengeksekusi `PRAGMA integrity_check` (`ok`).
   - Memeriksa keberadaan tabel inti kompatibilitas skema (`users`, `personnel`, `official_documents`, `api_integrations`).
3. **Restore dengan Automatic Pre-Restore Rollback**:
   - Sebelum memulihkan cadangan ke database produksi aktif, sistem **wajib** menuntut `confirmed: true`, memverifikasi ulang cadangan target, lalu membuat snapshot cadangan otomatis berawalan `pre_restore_rollback_<timestamp>.sqlite` agar administrator selalu memiliki titik kembali jika pemulihan gagal atau keliru.

---

## 3. Monitoring Real & Kejujuran Telemetri (`server/routes_platform_core.ts`)

Halaman `/admin/api/monitoring` hanya menampilkan metrik nyata yang diukur langsung oleh Node.js & SQLite:
- **OS & Proses Nyata**: `os.loadavg()`, penggunaan memori OS (`totalmem`, `freemem`), heap/RSS proses Node.js (`process.memoryUsage()`), serta waktu aktif (`process.uptime()`).
- **Kepatuhan Database Nyata**: hasil `PRAGMA journal_mode` (`wal`), `PRAGMA quick_check` (`ok`), ukuran file utama + `-wal` + `-shm`, serta ukuran direktori unggahan.
- **Lalu Lintas & Antrean Nyata**: total request gateway, error rate 4xx/5xx, p95 latency dari `api_usage_logs`, jumlah `platform_jobs` tertunda/gagal, serta status aturan `platform_alert_rules`.
- **Keterbatasan Layanan Eksternal (Dilaporkan Jujur)**:
  - Jika variabel lingkungan SMTP tidak disetel, status layanan email dilaporkan `Belum Dikonfigurasi` (bukan mengirim pura-pura berhasil).
  - Jika variabel lingkungan S3 eksternal tidak disetel, penyimpanan beroperasi murni pada adapter disk lokal privat sambil melaporkan status adapter S3 belum terkonfigurasi.

---

## 4. Evaluasi Peringatan Otomatis & Manajemen Insiden

- **Rules Engine (`/api/admin/api/alerts/*`)**: mengevaluasi metrik nyata (`error_rate_percent`, `queue_failed_count`, `platform_storage_mb`, `email_failed_count`, `open_incidents_count`) terhadap ambang batas aturan aktif dan menerbitkan peringatan ke `platform_alerts` untuk ditinjau/diakui (`acknowledge`).
- **Incidents (`/api/admin/api/incidents`)**: mencatat status insiden, tingkat keparahan (`rendah`, `sedang`, `tinggi`, `kritis`), layanan terdampak, analisis akar masalah (*Root Cause*), dan tindak lanjut.
