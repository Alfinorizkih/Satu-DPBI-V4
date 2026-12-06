# Laporan Pengujian & Audit Kesiapan Sistem — SATU DPBI v4.4.0

Dokumen ini mencatat hasil verifikasi teknis, penyempurnaan UI/UX (*Improve, Don't Replace*), pengujian otomatis, verifikasi browser nyata, serta audit kesiapan peluncuran (*System Readiness Audit*) secara objektif menggunakan label status standar: **PASS**, **NEEDS FIX**, **FAIL**, **NOT TESTED**, dan **EXTERNAL DEPENDENCY**.

---

## 1. Ringkasan Eksekutif Pengujian Teknis

| Kategori Pengujian | Metode | Status | Keterangan |
|---|---|---|---|
| Pemeriksaan Tipe TypeScript (`npm run lint`) | `tsc --noEmit` | **PASS** | `0` galat tipe di seluruh `src/` dan `server/`. |
| Build Produksi & Bundel Server (`npm run build`) | Vite 8 + esbuild (`compile_applet`) | **PASS** | Seluruh modul klien (`dist/`) dan server (`server.js`) terkompilasi bersih untuk `v4.4.0`. |
| Audit Dependensi Produksi (`npm audit --omit=dev --audit-level=high`) | npm lockfile audit | **PASS** | **0** kerentanan tingkat *critical* atau *high* (exit code `0`). Tujuh temuan tingkat *moderate* berada pada dependensi transitif arsip `exceljs`. |
| Pengujian Unit, Keamanan API, Verify & Scheduler (`npm test`) | `tsx --test src/lib/domain.test.ts src/lib/documentVerify.test.ts server/*.test.ts` | **PASS** | **67 dari 67** sub-tes lulus (`fail 0`): `domain.test.ts`, `documentVerify.test.ts`, `api.security.test.ts`, `doc_verify.security.test.ts`, `email.scheduler.test.ts`, `migration.verify.test.ts`. |
| Audit Kesiapan Peluncuran Server Live (`/api/system/launch-readiness` & `/kesiapan-peluncuran`) | Live Server Probe (12 Pemeriksaan) | **NEEDS FIX / BERSYARAT** | `7 PASS`, `2 NEEDS FIX` (`DEMO_MODE=true` pada lingkungan simulasi & tinjauan log/snapshot produksi), `0 FAIL` (`0 Blocker` gagal), `3 EXTERNAL DEPENDENCY`. |
| Uji Browser Nyata, UI/UX & Responsivitas | Chromium Headless (`playwright-cli`) Desktop (`1440x900`), Tablet (`1024x768`), Mobile (`390x844`) | **PASS** | Verifikasi rute publik, `/verify/valid|invalid/:id`, login email+sandi+OTP, `/beranda`, `/dashboard`, `/pusat-dokumen/penomoran`, `/pusat-dokumen/buat`, `/email`, dan `/kesiapan-peluncuran`: `0` galat aplikasi, `0` HTTP `>=400`, `0` luapan horizontal (`scrollWidth === innerWidth`). |
| Pengiriman Email SMTP Produksi, PSrE & Deployment Eksternal | Infrastruktur Eksternal | **EXTERNAL DEPENDENCY** | Pengiriman SMTP nyata (`SMTP_HOST`), sertifikat PSrE/BSrE berinduk Komdigi, terminasi HTTPS reverse proxy, serta deployment produksi menunggu kredensial & infrastruktur organisasi. |

---

## 2. Matriks Audit Kesiapan Peluncuran (`/api/system/launch-readiness`)

| ID Pemeriksaan | Modul & Fitur | Risiko | Status Audit | Temuan Fakta & Catatan |
|---|---|---|---|---|
| `db_integrity` | Basis Data (SQLite WAL & Foreign Key) | BLOCKER | **PASS** | `PRAGMA integrity_check=ok` dan `0` pelanggaran *foreign key*. |
| `doc_registry` | Pusat Verifikasi (`/verify`) — Keunikan Nomor & Token | BLOCKER | **PASS** | `0` duplikasi nomor dokumen maupun token verifikasi melalui transaksi atomik. |
| `verify_no_store` | Pusat Verifikasi (`/verify`) — Kebijakan Anti-Cache | HIGH | **PASS** | Header `Cache-Control: no-store, no-cache, private` aktif di endpoint verifikasi & status `/verify/valid|invalid/:id` langsung berubah saat dokumen dicabut. |
| `storage_io` | Storage & Berkas — Akses Tulis Privat & Direktori Backup | BLOCKER | **PASS** | Direktori `storage/private` dan `storage/backups` terpisah dari folder publik dan siap tulis. |
| `rbac_tpa` | Keamanan & Tata Kelola — RBAC, Two-Person Approval & Akun | HIGH | **PASS** | `0` akun aktif tanpa role terdefinisi; pengawasan 2 pimpinan (`two_person_approvals`) aktif. |
| `email_scheduler` | Penjadwal Email WIB — Antrean, Retry & Rollback | MEDIUM | **PASS** | Jadwal WIB, *stale lock recovery*, dan pembatalan/rollback berjalan normal. |
| `upload_security` | Keamanan Unggahan Berkas — Magic-Byte & Isolasi Privat | HIGH | **PASS** | Validasi magic-byte PDF/DOCX/Gambar, proteksi makro `.docx`, batas ukuran, serta sanitasi jalur berkas aktif. |
| `backup_snapshot` | Backup & Pemulihan — Snapshot WAL-Safe di Disk | HIGH | **PASS / NEEDS FIX** | Bergantung ketersediaan arsip ZIP `VACUUM INTO` terbaru pada disk target sebelum *cutover*. |
| `runtime_demo_mode` | Konfigurasi Runtime — Pemisahan Lingkungan (`DEMO_MODE`) | BLOCKER | **NEEDS FIX** | Saat ini lingkungan uji berjalan dengan `DEMO_MODE=true`. **Wajib** menyetel `DEMO_MODE=false` & `NODE_ENV=production` saat peluncuran resmi. |
| `smtp_external` | Pusat Email & OTP — Pengiriman SMTP Eksternal | HIGH | **EXTERNAL DEPENDENCY** | `SMTP_HOST` belum dikonfigurasi pada sandbox; OTP & email masuk Outbox Internal hingga kredensial SMTP organisasi diisikan dan diuji via tombol *Uji Koneksi SMTP Live*. |
| `psre_external` | Pengesahan Digital — Integrasi PSrE / BSrE | MEDIUM | **EXTERNAL DEPENDENCY** | TTE Internal SATU DPBI aktif secara penuh; tanda tangan elektronik tersertifikasi Komdigi memerlukan kontrak & adaptor API PSrE eksternal. |
| `cookie_transport` | Keamanan Sesi & Transport — Cookie `Secure` & HTTPS | HIGH | **EXTERNAL DEPENDENCY** | Flag `HttpOnly` & `SameSite=Lax` aktif; flag `Secure` ketat di produksi bergantung pada terminasi HTTPS di domain `satu.dutapelajarberbudaya.web.id`. |

**Catatan Arsitektur Rate-Limiter**: Pembatasan laju permintaan pada `/api/public/verify*` dan endpoint autentikasi (`429 Retry-After`) saat ini disimpan di memori proses Node.js. Pada skenario *single-node* produksi hal ini bekerja penuh; bila organisasi menskalakan aplikasi ke multi-instans di balik *load balancer*, gunakan *store* bersama (mis. Redis) agar kuota laju tersinkron lintas instans.

---

## 3. Rincian Pengujian Otomatis (`67/67 PASS`)

1. **`src/lib/domain.test.ts`**: 38 provinsi Indonesia, 6 Bidang Pengurus Nasional, klasifikasi jujur Duta domisili vs penugasan, sanitasi statistik publik, proyeksi GeoJSON, isolasi RBAC lintas peran/provinsi, `csvSafeCell`, templat 25 variabel anti-XSS, router bersih, sanitasi XSS banner, tab mobile `<= 4`, dan status *offline draft*.
2. **`src/lib/documentVerify.test.ts`**: Penomoran resmi surat/proposal/sertifikat & pengajuan `PGJ-`, zona waktu `Asia/Jakarta`, normalisasi slug aman (`toSafeDocumentSlug`, `isValidVerifySlug`), resolusi rute kanonik `/verify/valid/:id` & `/verify/invalid/:id`, validasi domain QR (`validateVerifyQrContent`), redaksi PII, pencocokan SHA-256, dan impor massal sertifikat.
3. **`server/api.security.test.ts`**: Sesi `HttpOnly`, RBAC & IDOR lintas provinsi (`403`), autentikasi 2 langkah OTP, penolakan `Origin` lintas-asal mendahului `X-Requested-With`, sanitasi HTML email, penegakan `locked_until` pada sesi & login, proteksi SSRF Google Drive, mode pemeliharaan `HTTP 503` (tanpa header `Retry-After` palsu bila ETA kosong), inspeksi `.docx`, eksekusi *tick* penjadwal email, serta telemetri `v4.4.0`.
4. **`server/doc_verify.security.test.ts`**: Penomoran atomik, konfigurasi dinamis jenis sertifikat (`document_certificate_types` CRUD, RBAC, blokir hapus kode sistem/terpakai), pencabutan resmi tanpa daur ulang nomor, lookup slug garis miring/tanda hubung (`001-DPBI-SK-VIII-2026`), `Cache-Control: no-store`, validasi `?source=qr`, unggah PDF *FlateDecode* otomatis pada `/api/public/verify/check-hash`, pembatasan laju (`HTTP 429`), RBAC `/api/system/launch-readiness` (`403`/`200` dengan `auditStatus`), serta isolasi persetujuan Korwil per provinsi.
5. **`server/email.scheduler.test.ts` & `server/migration.verify.test.ts`**: Renderer HTML email bermerek & sanitasi fragment HTML, penjadwal persisten `Asia/Jakarta` (`retry` + pemulihan *stale lock*), serta idempotensi migrasi SQLite WAL hingga Migrasi 21.

---

## 4. Rincian Penyempurnaan & Verifikasi Live Browser (`playwright-cli`)

- **Pertahanan Identitas Desain ("Improve, Don't Replace")**: Floating Cards (`glass-surface`), Glassmorphism, ilustrasi karakter (`CharacterHeroCard`, panel masuk & OTP, perisai `ErrorView`), struktur grup menu Sidebar, Topbar, Breadcrumb, dan navigasi bawah seluler tetap dipertahankan utuh sambil menyelaraskan palet Civic Blue (`#0284C7` / `#0369A1`).
- **Perbaikan yang Diterapkan & Diverifikasi**:
  - Penghapusan duplikasi label zona waktu `WIB WIB` pada hasil verifikasi `/verify/invalid/:id` serta pemulihan `jakartaNow.dateIso` pada `/api/doc-center/numbering`.
  - Penyempurnaan aksesibilitas `DropdownMenu`, popover `AppShell`, dan pengaitan `<label htmlFor>` otomatis via `React.useId()` pada `Input`, `Textarea`, `Select`, `Combobox`, dan `Checkbox` (`FormControls.tsx`).
  - Penambahan antarmuka pengelolaan **Kode Jenis Sertifikat & Piagam** di `/pusat-dokumen/penomoran` yang tersinkron langsung ke formulir pembuatan dokumen tunggal dan batch sertifikat massal.
- **Hasil Uji Visual Lintas Perangkat**:
  - Desktop `1440x900` dan Mobile `390x844` pada `/`, `/verify/valid/...`, `/login` (alur penuh email + kata sandi + OTP 6 digit), `/beranda`, `/dashboard`, `/pusat-dokumen/penomoran`, `/pusat-dokumen/buat`, `/email`, dan `/kesiapan-peluncuran`: `scrollWidth === innerWidth` di semua ukuran layar, nol error JavaScript aplikasi, nol HTTP `>= 400`.
