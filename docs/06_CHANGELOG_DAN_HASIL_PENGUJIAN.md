# BAGIAN XX — 06. CHANGELOG INFRASTRUKTUR PUSAT & HASIL PENGUJIAN TERVERIFIKASI

**Tanggal Eksekusi Uji**: 30 Desember 2026  
**Status Rilis**: Terverifikasi Lengkap (Seluruh test suite lulus 100% tanpa kegagalan)

---

## 1. Ringkasan Perubahan Utama Pada Rilis Ini

1. **Fitur Ubah Dokumen yang Telah Dipublikasi (`EditPublishedDocModal.tsx` & `routes_doc_verify.ts`)**:
   - Penambahan modal dan endpoint terotorisasi Super Admin untuk mengubah judul, subjek, kategori, penanda tangan, metadata, serta mengganti PDF final dokumen berstatus `diterbitkan` dengan pencatatan versi aman, pembaruan hash SHA-256, dan pelestarian QR/tautan `/verify`.
2. **Ekspansi Infrastruktur Pusat & API Gateway Multi-Aplikasi (`/admin/api/...` — 20 Halaman)**:
   - Implementasi lengkap backend modular (`gatewaySecurity.ts`, `platformStorageAdapter.ts`, `routes_platform_core.ts`, `routes_platform_services.ts`, `routes_selection_platform.ts`, `routes_platform_reliability.ts`, `scheduler.ts`).
   - Implementasi 20 halaman administrasi di bawah `/admin/api/...`: Ikhtisar, Pendaftaran Aplikasi & Gate 7-Tahap, Workspace DBaaS, Storage & Signed URLs, Layanan Email & Suppression List, Mesin Impor & Ekspor, Webhooks 2-Arah & Antrean Tugas, Pipeline Seleksi 3-Tahap & Jadwal WIB, Monitoring Real, Backup WAL Terverifikasi + Pre-Restore Rollback, Insiden & Peringatan, Audit Logs, serta Dokumentasi Interaktif OpenAPI 3.1.

---

## 2. Rekapitulasi Pengujian Otomatis (`node:test`)

Seluruh pengujian dijalankan langsung terhadap Express router & SQLite nyata tanpa mock:

| File Uji | Cakupan Pengujian | Hasil |
|---|---|---|
| `server/doc_edit_published.test.ts` + `doc_revoke_delete.test.ts` + `doc_verify.security.test.ts` | Ubah dokumen terbit, cabut & hapus 2-tahap (tombstone), keamanan `/verify`, anti-reuse nomor, rate limit publik, batch bulk 100 sertifikat | **15/15 PASS** |
| `server/migration.verify.test.ts` | Idempotensi migrasi, `integrity_check`, `foreign_key_check`, rollback migrasi | **2/2 PASS** |
| `server/selectionScoring.test.ts` | Validasi rubrik 100%, perhitungan skor berbobot, tie-breaker ranking, deteksi konflik jadwal, status WIB | **5/5 PASS** |
| `server/v500.integration_audit.test.ts` | Diagnostik v5, pin announcement expiry, kewajiban LKL 7 hari, share links, email validator, tenant legacy | **7/7 PASS** |
| `server/platform_infrastructure.test.ts` | Siklus 7-tahap, 3 jenis key, IP allowlist, rotasi/revoke, isolasi DBaaS & rollback batch, Storage signed URL 1-use (`410`) & ref guard (`409`), 12 endpoint `/platform/satu/*`, Email suppression/bulk, HMAC webhook anti-replay & idempotensi, Import CSV rollback & Export 5 format, Seleksi 3-tahap -> approve -> sync -> retry, Backup WAL 3-lapis verify & pre-restore rollback, Incidents, Alerts, OpenAPI 3.1 | **1/1 PASS (All Stages)** |
| `server/platform_load.test.ts` | Pengujian beban serentak nyata & penegakan `429 Retry-After` | **1/1 PASS** |
| **TOTAL KESELURUHAN** | | **31/31 PASS (0 Fail)** |

---

## 3. Hasil Pengukuran Beban Serentak Nyata (`server/platform_load.test.ts`)

| Skenario Beban Serentak | Jumlah Request | Total Waktu | Throughput (RPS) | HTTP 2xx | HTTP 429 | Error Lain | p50 Latency | p95 Latency | p99 Latency |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `GET /api/v1/public/selection-status` | 120 serentak | 323.18 ms | **371.3 req/s** | 120 | 0 | 0 | 190.16 ms | 282.50 ms | 289.17 ms |
| Campuran DBaaS `POST` + `GET` paralel (WAL) | 100 serentak | 321.32 ms | **311.2 req/s** | 100 | 0 | 0 | 298.21 ms | 299.81 ms | 301.91 ms |
| `GET /api/v1/platform/satu/wilayah` | 100 serentak | 299.21 ms | **334.2 req/s** | 100 | 0 | 0 | 157.72 ms | 265.77 ms | 274.65 ms |
| Penegakan Rate-Limit (`30 req` pada kunci `15 rpm`) | 30 serentak | 51.78 ms | **579.4 req/s** | 15 | **15** | 0 | 46.03 ms | 48.79 ms | 48.95 ms |

*(Catatan metodologi: Diukur in-process terhadap instance Express + SQLite WAL lokal pada container pengujian; latensi jaringan internet produksi bergantung pada topologi reverse proxy/TLS.)*

---

## 4. Pernyataan Keterbatasan Jujur (*Honest System Boundaries*)

- **Model B (Container App Hosting Terkelola)**: Belum terimplementasi dalam runtime ini; saat ini beroperasi pada **Model A** (satu infrastruktur pusat terintegrasi melayani aplikasi independen melalui API Gateway).
- **Layanan Email SMTP & S3 Object Storage**: Adapter siap dikonfigurasi via variabel lingkungan (`SMTP_*` / `S3_*`), namun bila belum diisi, sistem secara jujur menampilkan status belum terkonfigurasi dan memakai disk privat lokal untuk storage serta antrean log lokal untuk email tanpa memalsukan status terkirim eksternal.

---

## 5. Daftar Tangkapan Layar Verifikasi Browser (`docs/screenshots/`)

Tangkapan layar verifikasi visual aktual disimpan di folder `/docs/screenshots/` setelah inspeksi headless Chromium (`playwright-cli`) pada resolusi Desktop (`1440x900`, Mode Terang & Gelap) serta Mobile (`390x844`):
- `01_pusat_dokumen_edit_modal.png`
- `02_admin_api_overview_light.png`
- `03_admin_api_overview_dark.png`
- `04_admin_api_applications.png`
- `05_admin_api_selection_sync.png`
- `06_admin_api_monitoring_backups.png`
- `07_admin_api_mobile.png`
