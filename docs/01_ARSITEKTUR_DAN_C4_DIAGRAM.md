# BAGIAN XX — 01. ARSITEKTUR SISTEM & DIAGRAM C4 DPBI CENTRAL DIGITAL INFRASTRUCTURE

**Tanggal Verifikasi Kode**: 30 Desember 2026  
**Versi Referensi Aplikasi**: `5.0.0` (SATU DPBI & DPBI Central Digital Infrastructure)  
**Model Deployment Aktif**: **Model A — Satu Infrastruktur Pusat, Banyak Aplikasi Independen**

---

## 1. Ringkasan Eksekutif Evolusi Arsitektur

SATU DPBI tidak lagi sekadar aplikasi administrasi tunggal, melainkan telah diperluas menjadi **DPBI Central Digital Infrastructure**: pusat database terkelola (DBaaS), pusat penyimpanan berkas (*Storage as a Service*), pusat layanan email transaksional/massal, mesin impor/ekspor data, orkestrator *webhook* dua arah, antrean tugas latar belakang, pusat verifikasi dokumen publik, portal status seleksi nasional, dan *API Gateway* ber-RBAC untuk melayani aplikasi resmi DPBI lain di bawah kepemilikan **Super Admin**.

### Kejujuran Status Model Deployment
- **Model A (TERIMPLEMENTASI & AKTIF)**: Satu server terpadu SATU DPBI (`server.ts` + Express + React SPA + SQLite WAL) menyediakan API Gateway terotentikasi (`/api/v1/platform/*`, `/api/v1/public/*`) bagi aplikasi eksternal independen (misalnya Portal Pendaftaran & Seleksi Nasional atau situs publik DPBI).
- **Model B (BELUM TERIMPLEMENTASI — ARSITEKTUR TAHAP LANJUTAN)**: Penyediaan/orkestrasi kontainer *runtime* atau *process runner* terkelola langsung dari panel admin belum diaktifkan pada lingkungan container Node/SQLite saat ini; arsitektur ruang logis aplikasi (*Application Registry*, *DBaaS Space*, *Storage Bucket*) sudah disiapkan agar dapat ditingkatkan ke orkestrator eksternal bila dibutuhkan.

---

## 2. Diagram C4 Level 1 — System Context

```mermaid
C4Context
  title System Context — SATU DPBI sebagai Infrastruktur Digital Pusat

  Person(superadmin, "Super Admin / Founder", "Mengelola Pusat Infrastruktur API (/admin/api), persetujuan aplikasi, kunci API, seleksi, dan pemulihan.")
  Person(internal, "Pengurus Pusat / Korwil / Duta", "Pengguna internal operasional administrasi SATU DPBI.")
  Person(publicUser, "Masyarakat & Peserta Seleksi", "Mengakses verifikasi dokumen (/verify) dan status seleksi publik.")

  System(satuCore, "SATU DPBI Central Infrastructure", "Core DB, DBaaS Terisolasi, Storage & Signed URL, Email Engine, Import/Export, Queue, Selection Sync, & Gateway /api/v1.")

  System_Ext(portalSeleksi, "Portal Pendaftaran & Seleksi Nasional", "Aplikasi eksternal independen yang mengirim peserta, skor 3 tahap, dan membaca jadwal/status via API.")
  System_Ext(webPublik, "Website Profil / Portal Publik DPBI", "Membaca jadwal seleksi, wilayah, pengurus terverifikasi, & pengumuman via Public API.")
  System_Ext(smtpRelay, "SMTP / Email Relay Eksternal", "Opsional via env SMTP_*; jika tidak terkonfigurasi, status diset jujur sebagai unconfigured / log antrean lokal.")

  Rel(superadmin, satuCore, "Kelola 20 halaman /admin/api/* (Session + OTP)")
  Rel(internal, satuCore, "Operasional SATU DPBI (RBAC)")
  Rel(publicUser, webPublik, "Membaca informasi seleksi")
  Rel(publicUser, satuCore, "Verifikasi QR & tautan /verify")
  Rel(portalSeleksi, satuCore, "Bearer dpbi_live_... & HMAC Webhook", "HTTPS /api/v1/platform/*")
  Rel(webPublik, satuCore, "Public JSON API (tanpa PII)", "HTTPS /api/v1/public/*")
  Rel(satuCore, smtpRelay, "Kirim email (hanya jika SMTP env aktif)")
```

---

## 3. Diagram C4 Level 2 — Container Architecture

```
+-----------------------------------------------------------------------------------+
|                        CLIENT LAYER (React 19 + Tailwind CSS v4)                  |
|  - SATU DPBI Workspace (/dashboard, /pusat-dokumen, /personalia, dll.)            |
|  - Public Document Verification (/verify)                                         |
|  - Super Admin API & Infrastructure Center (/admin/api/* — 20 halaman)            |
+-----------------------------------------+-----------------------------------------+
                                          | HTTPS / Same-Origin Cookie / Bearer API Key
+-----------------------------------------v-----------------------------------------+
|                    EXPRESS APPLICATION & API GATEWAY (Port 3000)                  |
|                                                                                   |
|  [Auth & Gateway Security]  (`server/security.ts`, `server/gatewaySecurity.ts`)   |
|   - Session cookie RBAC + 2FA OTP + IP Allowlist + Sliding-Window Rate Limiter    |
|   - Key Separation: server_secret vs public_client vs webhook_secret              |
|                                                                                   |
|  [Modular Domain Routers]                                                         |
|   - `routes_doc_verify.ts`       : Penerbitan, ubah dokumen terbit, cabut/hapus   |
|   - `routes_platform_core.ts`    : App Registry, API Keys, DBaaS, Storage, Monitor|
|   - `routes_platform_services.ts`: Email, Import/Export, Webhooks, Queues, /satu/*|
|   - `routes_selection_platform.ts`: Batch Seleksi, Jadwal WIB, Skor, Sync Gate    |
|   - `routes_platform_reliability.ts`: WAL Backup/Verify/Restore, Incidents, Alerts|
|   - `routes_api_gateway.ts`      : OpenAPI 3.1 (/api/v1/docs) & Gateway Tenant v1 |
|   - `scheduler.ts`               : Queue worker & automatic schedule/alert sweeps |
+-----------------------------------------+-----------------------------------------+
                                          |
        +---------------------------------+---------------------------------+
        |                                                                   |
+-------v-------------------------+             +---------------------------v-------+
|    DATA ENGINE (SQLite WAL)     |             |     OBJECT STORAGE ADAPTER        |
|    `database/satu_dpbi.sqlite`  |             |  `server/platformStorageAdapter`  |
|  - journal_mode = WAL           |             |  - Mode aktif: Local Private Disk |
|  - synchronous = NORMAL         |             |  - Private vs Public Buckets      |
|  - foreign_keys = ON            |             |  - Versioned SHA-256 Objects      |
|  - busy_timeout = 10000 ms      |             |  - HMAC Signed URLs (TTL+MaxUse)  |
|  - Migration 1..44 terverifikasi|             |  - Adapter S3-compatible siap env |
+---------------------------------+             +-----------------------------------+
```

---

## 4. Diagram C4 Level 3 — Komponen Internal Infrastruktur Pusat

1. **`gatewaySecurity.ts` (Keamanan & Otorisasi Gateway)**:
   - Mengelompokkan `ALL_API_SCOPES` menjadi: `PUBLIC_API_SCOPES` (10), `BIDIRECTIONAL_INTEGRATION_SCOPES` (4), `TENANT_API_SCOPES` (4), dan `PLATFORM_API_SCOPES` (33) sehingga setiap aplikasi eksternal terikat prinsip *least privilege*.
   - Memisahkan jenis kunci: `server_secret`, `public_client` (dibatasi read-only & tidak boleh write/email), serta `webhook_secret` (ditolak jika dipakai sebagai `Bearer`).
   - Memverifikasi `ip_allowlist_json`, kuota RPM per kunci (menghasilkan HTTP `429` dengan header `Retry-After` saat melebihi batas), serta *lifecycle gate* aplikasi (hanya aplikasi berstatus `aktif` yang boleh mengakses gateway produksi).
2. **`platformStorageAdapter.ts` (Penyimpanan Terisolasi & Guard Referensi)**:
   - Memaksa bucket `private-assets` menolak akses publik tanpa autentikasi/signed URL (`HTTP 403`).
   - Mendukung penulisan & baca objek per aplikasi (`storage_objects` + `storage_versions`), penandatanganan URL berbatas waktu dan jumlah akses (`max_uses`, membalas `HTTP 410 Gone` setelah terpakai habis), serta validasi referensi ke `official_documents` (`HTTP 409 Conflict` saat penghapusan permanen terblokir oleh referensi dokumen resmi aktif).
   - Mendukung konfigurasi adapter S3 eksternal secara modular tanpa membocorkan kredensial, dan secara eksplisit melaporkan status *belum terkonfigurasi* saat variabel lingkungan S3 tidak tersedia.
3. **`selectionScoring.ts` & `routes_selection_platform.ts` (Pipeline Seleksi 3-Tahap)**:
   - Menormalisasi dan memvalidasi bobot rubrik tiga tahap (`administrasi + cbt + video_profil = 100`).
   - Menghitung skor terbobot, status kelulusan otomatis terhadap `passing_grade`, serta pemeringkatan deterministik (*tie-breaker*: CBT -> Video Profil -> Administrasi -> Nomor Registrasi).
   - Mendeteksi bentrokan jadwal (`INVALID_RANGE`, `OVERLAP`, `OUT_OF_ORDER`) dalam zona waktu `Asia/Jakarta` (WIB).
   - Menyediakan gerbang sinkronisasi (`preview`, `execute`, `retryFailedOnly`) yang **wajib** melalui persetujuan Super Admin sebelum memasukkan kandidat lulus ke tabel `personnel` beserta `personnel_batch_history`.
4. **Ubah Dokumen yang Telah Dipublikasi (`EditPublishedDocModal.tsx` + `routes_doc_verify.ts`)**:
   - Memungkinkan Super Admin memperbarui metadata atau mengganti berkas PDF dokumen berstatus diterbitkan secara atomik tanpa merusak `verification_id` permanen, mencatat riwayat versi pada `document_versions` dan `document_audit_logs`, serta menjaga integritas checksum SHA-256 pada halaman `/verify`.
