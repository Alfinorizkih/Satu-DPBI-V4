# Laporan Pengujian & Audit Kesiapan Sistem — SATU DPBI v4.6.0

Dokumen ini mencatat hasil verifikasi teknis, penyempurnaan UI/UX (*Improve, Don't Replace*), pengujian otomatis, verifikasi browser nyata, serta audit kesiapan peluncuran (*System Readiness Audit*) secara objektif menggunakan label status standar: **PASS**, **NEEDS FIX**, **FAIL**, **NOT TESTED**, dan **EXTERNAL DEPENDENCY**.

---

## 1. Ringkasan Eksekutif Pengujian Teknis

| Kategori Pengujian | Metode | Status | Keterangan |
|---|---|---|---|
| Pemeriksaan Tipe TypeScript (`npm run lint`) | `tsc --noEmit` | **PASS** | `0` galat tipe di seluruh `src/` dan `server/`. |
| Build Produksi & Bundel Server (`npm run build`) | Vite 8 + esbuild (`compile_applet`) | **PASS** | Seluruh modul klien (`dist/`) dan server (`server.js`) terkompilasi bersih untuk `v4.6.0`. |
| Pengujian Unit, Keamanan API, Verify, Scheduler & Rilis `4.6.0` (`npm test`) | `tsx --test src/lib/domain.test.ts src/lib/documentVerify.test.ts server/*.test.ts` | **PASS** | **82 dari 82** pengujian lulus (`fail 0`) di seluruh 10 berkas test. |
| Audit Kesiapan Peluncuran Server Live (`/api/system/launch-readiness` & `/kesiapan-peluncuran`) | Live Server Probe (12 Pemeriksaan) | **NEEDS FIX / BERSYARAT** | Infrastruktur kesiapan inti (`db_integrity`, `doc_registry`, `verify_no_store`, `storage_io`, `rbac_tpa`, `email_scheduler`, `upload_security`) **PASS**; status `DEMO_MODE=true` pada lingkungan simulasi wajib dimatikan saat *cutover*. |
| Uji Browser Nyata, UI/UX & Responsivitas | Chromium Headless (`playwright-cli`) Desktop (`1440x900`) & Mobile (`390x844`) | **PASS** | Verifikasi `/`, `/pengumuman/:slug`, `/llms.txt`, `/.well-known/ard.json`, `/sitemap.xml`, `/login`, `/beranda`, `/kendala`, `/kendala/:id`, `/pusat-dokumen` (tab Berita Acara & Templat/Kop): `0` galat JS aplikasi, `scrollWidth === innerWidth` pada `1440px` & `390px`. |
| Pengiriman Email SMTP Produksi, PSrE & Deployment Eksternal | Infrastruktur Eksternal | **EXTERNAL DEPENDENCY** | Pengiriman SMTP nyata (`SMTP_HOST`), sertifikat PSrE/BSrE berinduk Komdigi, terminasi HTTPS reverse proxy, serta deployment produksi menunggu kredensial & infrastruktur organisasi. |

---

## 2. Matriks Audit Kesiapan Peluncuran (`/api/system/launch-readiness`)

| ID Pemeriksaan | Modul & Fitur | Risiko | Status Audit | Temuan Fakta & Catatan |
|---|---|---|---|---|
| `db_integrity` | Basis Data (SQLite WAL & Foreign Key) | BLOCKER | **PASS** | `PRAGMA integrity_check=ok` dan `0` pelanggaran *foreign key*. |
| `doc_registry` | Pusat Verifikasi (`/verify`) — Keunikan Nomor & Token | BLOCKER | **PASS** | `0` duplikasi nomor dokumen maupun token verifikasi melalui transaksi atomik. |
| `verify_no_store` | Pusat Verifikasi (`/verify`) — Kebijakan Anti-Cache | HIGH | **PASS** | Header `Cache-Control: no-store, no-cache, private` aktif di endpoint verifikasi & `/api/public/announcements*`. |
| `storage_io` | Storage & Berkas — Akses Tulis Privat & Direktori Backup | BLOCKER | **PASS** | Direktori `storage/private` dan `storage/backups` terpisah dari folder publik dan siap tulis. |
| `rbac_tpa` | Keamanan & Tata Kelola — RBAC, Proteksi Super Admin & TPA | HIGH | **PASS** | Kunci proteksi `super_admin` (`403`), isolasi Kop Surat per provinsi, serta pembatasan routing Kendala hanya `super_admin` terverifikasi. |
| `email_scheduler` | Penjadwal Email WIB — Antrean, Retry & Rollback | MEDIUM | **PASS** | Jadwal WIB, *stale lock recovery*, dan pembatalan/rollback berjalan normal. |
| `upload_security` | Keamanan Unggahan Berkas — Magic-Byte, Anti-Macro & Isolasi | HIGH | **PASS** | Validasi magic-byte PDF/DOCX/Gambar, penolakan `.docm`/makro pada parser Kop DOCX (`422`), batas ukuran, serta sanitasi jalur berkas aktif. |
| `backup_snapshot` | Backup & Pemulihan — Snapshot WAL-Safe di Disk | HIGH | **PASS / NEEDS FIX** | Bergantung ketersediaan arsip ZIP `VACUUM INTO` terbaru pada disk target sebelum *cutover*. |
| `runtime_demo_mode` | Konfigurasi Runtime — Pemisahan Lingkungan (`DEMO_MODE`) | BLOCKER | **NEEDS FIX** | Saat ini lingkungan uji berjalan dengan `DEMO_MODE=true`. **Wajib** menyetel `DEMO_MODE=false` & `NODE_ENV=production` saat peluncuran resmi. |
| `smtp_external` | Pusat Email & OTP — Pengiriman SMTP Eksternal | HIGH | **EXTERNAL DEPENDENCY** | `SMTP_HOST` belum dikonfigurasi pada sandbox; OTP & email masuk Outbox Internal hingga kredensial SMTP organisasi diisikan dan diuji via tombol *Uji Koneksi SMTP Live*. |
| `psre_external` | Pengesahan Digital — Integrasi PSrE / BSrE | MEDIUM | **EXTERNAL DEPENDENCY** | TTE Internal SATU DPBI aktif secara penuh; tanda tangan elektronik tersertifikasi Komdigi memerlukan kontrak & adaptor API PSrE eksternal. |
| `cookie_transport` | Keamanan Sesi & Transport — Cookie `Secure` & HTTPS | HIGH | **EXTERNAL DEPENDENCY** | Flag `HttpOnly` & `SameSite=Lax` aktif; flag `Secure` ketat di produksi bergantung pada terminasi HTTPS di domain `satu.dutapelajarberbudaya.web.id`. |

**Catatan Arsitektur Rate-Limiter**: Pembatasan laju permintaan pada `/api/public/verify*` dan endpoint autentikasi (`429 Retry-After`) saat ini disimpan di memori proses Node.js. Pada skenario *single-node* produksi hal ini bekerja penuh; bila organisasi menskalakan aplikasi ke multi-instans di balik *load balancer*, gunakan *store* bersama (mis. Redis) agar kuota laju tersinkron lintas instans.

---

## 3. Rincian Pengujian Otomatis (`82/82 PASS`)

1. **`src/lib/domain.test.ts`**: 38 provinsi Indonesia, 6 Bidang Pengurus Nasional, klasifikasi jujur Duta domisili vs penugasan, sanitasi statistik publik, proyeksi GeoJSON, isolasi RBAC lintas peran/provinsi, `csvSafeCell`, templat 25 variabel anti-XSS, router bersih, sanitasi XSS banner, tab mobile `<= 4`, dan status *offline draft*.
2. **`src/lib/documentVerify.test.ts`**: Penomoran resmi surat/proposal/sertifikat & pengajuan `PGJ-`, zona waktu `Asia/Jakarta`, normalisasi slug aman (`toSafeDocumentSlug`, `isValidVerifySlug`), resolusi rute kanonik `/verify/valid/:id` & `/verify/invalid/:id`, validasi domain QR (`validateVerifyQrContent`), redaksi PII, pencocokan SHA-256, dan impor massal sertifikat.
3. **`server/api.security.test.ts`, `server/dependency.security.test.ts`, `server/doc_verify.security.test.ts`**: Sesi `HttpOnly`, RBAC & IDOR lintas provinsi (`403`), penguncian proteksi Super Admin (`403`), autentikasi 2 langkah OTP, penolakan `Origin` lintas-asal, sanitasi HTML email, kompatibilitas XLSX/ZIP/glob, penomoran atomik, pencabutan dokumen tanpa daur ulang nomor, `Cache-Control: no-store`, dan PDF *FlateDecode*.
4. **`server/email.scheduler.test.ts`, `server/migration.verify.test.ts`, `server/v44.forensic.test.ts`, `server/v45.forensic.test.ts`**: Renderer HTML email bermerek, penjadwal persisten `Asia/Jakarta`, idempotensi migrasi SQLite WAL, alur `batch_closure`, mutual-close helpdesk, dan mode folder Google Drive.
5. **`server/v46.improvement.test.ts`**: Penguncian mutlak akun `super_admin` (`403` untuk *demote*, TPA, & nonaktifkan), rute chat room `/kendala/:id` + *reply-quote* + unggahan lampiran `.docx` + pembatasan aturan routing khusus `super_admin` + backup PIC fallback, parser `.docx` Kop Surat + tolak makro `.docm`, isolasi Kop Surat Korwil per provinsi (`403`/`200`), ekspor Berita Acara PDF & `.docx`, serta endpoint pengumuman publik berbasis slug `/api/public/announcements/:slug` (`404` untuk pengumuman internal/draf).

---

## 4. Rincian Penyempurnaan & Verifikasi Live Browser (`playwright-cli`)

- **Pertahanan Identitas Desain ("Improve, Don't Replace")**: Floating Cards (`glass-surface`), Glassmorphism, ilustrasi karakter (`CharacterHeroCard`, panel masuk & OTP, perisai `ErrorView`), struktur grup menu Sidebar, Topbar, Breadcrumb, dan navigasi bawah seluler tetap dipertahankan utuh sambil menyelaraskan palet Civic Blue (`#0284C7` / `#0369A1`).
- **Temuan & Perbaikan dari Inspeksi Browser Nyata**:
  - **Luapan horizontal seluler (`480px > 390px`) pada `/pusat-dokumen`**: Ditemukan saat pengujian `390×844` akibat URL verifikasi panjang tanpa pemecahan baris dan pembungkus `Tabs`/`main` tanpa `min-w-0`. Diperbaiki dengan `break-all`, `min-w-0 max-w-full`, serta `md:flex-wrap` pada komponen `Tabs` sehingga tab *Penomoran & Collision* dan *Riwayat Audit* tampil utuh di desktop dan `scrollWidth === 390` di seluler.
- **Hasil Uji Visual Lintas Perangkat**:
  - Desktop `1440×900` dan Mobile `390×844` pada `/`, `/pengumuman/:slug`, `/login`, `/beranda`, `/kendala`, `/kendala/:id`, `/pusat-dokumen` (*Berita Acara* & *Templat/Kop*), serta pengecekan `/llms.txt`, `/sitemap.xml`, dan `/.well-known/ard.json`: `scrollWidth === innerWidth`, `0` galat JavaScript aplikasi, `0` respons API gagal (`>= 400`).

