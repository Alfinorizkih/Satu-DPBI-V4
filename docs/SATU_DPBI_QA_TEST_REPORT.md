# Laporan Pengujian & Penjaminan Mutu — SATU DPBI v4.5.0

**Tanggal Pengujian Terakhir:** 10 Desember 2026  
**Versi Teruji:** `4.5.0` (`package.json`, `/api/health`, `/api/system/version`)  
**Commit / Branch:** `N/A (container workspace non-git)`  
**Prinsip Pelaporan:** Seluruh hasil di bawah berasal langsung dari eksekusi nyata pada codebase dan runtime lokal container port `3000` setelah seluruh perubahan kode selesai. Fitur yang bergantung pada layanan eksternal di luar container ditandai jujur sebagaimana adanya.

---

## 1. Ringkasan Eksekusi Pengujian Akhir

| Kategori Uji | Perintah / Alat | Hasil Aktual | Catatan & Bukti |
|---|---|---|---|
| **Type Check (`lint`)** | `npm run lint` (`tsc --noEmit`) | **LULUS (0 galat)** | Memeriksa seluruh TypeScript client (`src/`) dan server (`server/`). |
| **Build Produksi** | `npm run build` (`vite build` + `esbuild server.ts`) | **LULUS** | Menghasilkan bundel `dist/` dan server produksi `server.js` (0 error). |
| **Unit & Integration Test Suite** | `npm test` (`tsx --test src/lib/domain.test.ts src/lib/documentVerify.test.ts server/*.test.ts`) | **LULUS (76/76)** | 76 sub-tes lulus, 0 gagal, 0 skipped, 0 cancelled. |
| **Live Server Health & Version** | `GET http://localhost:3000/api/health` & `/api/system/version` | **LULUS** | HTTP `200`, `version: "4.5.0"`, `maintenanceMode: false`, `ok: true`. |
| **Browser UI & E2E (Chromium)** | `playwright-cli` (`1440×900` & `390×844`) | **LULUS** | Halaman publik, quick-login, `/beranda`, `/kendala` (form tiket + modal welcome message + Escape), `/angkatan`, `/personalia` Step 3 Drive Folder, `/sistem`, Help Drawer (`?` → Escape), mobile zero horizontal overflow; 0 galat JS aplikasi. |
| **External SMTP Live Delivery** | `sandbox_outbox` fallback (container offline SMTP) | **EXTERNAL DEPENDENCY** | Mode `sandbox_outbox` diuji penuh (`terantre_outbox`); pengiriman SMTP eksternal memerlukan kredensial SMTP produksi pada server target. |
| **Staging & cPanel Production Deploy** | Prosedur terdokumentasi di `docs/DEPLOYMENT_GUIDE.md` | **NOT EXECUTED IN CONTAINER** | Container dev tidak memiliki akses SSH ke `/home/satudut1/satu-dpbi-staging` atau `/home/satudut1/satu-dpbi`. |

---

## 2. Rincian Suite Pengujian Otomatis (`76/76 LULUS`)

| Berkas Test | Jumlah Sub-Tes | Status | Cakupan Fungsional |
|---|---:|---|---|
| `src/lib/domain.test.ts` | 25 | **PASS** | 38 provinsi, 6 Bidang resmi, klasifikasi domisili vs penugasan, GeoJSON SVG projection, RBAC Duta/Korwil/Admin, delegasi berjangka, formula CSV guard, 25 variabel template email HTML-escaped, sanitizer banner, tab navigasi mobile ≤ 4, offlineDraft. |
| `src/lib/documentVerify.test.ts` | 10 | **PASS** | Penomoran dokumen resmi & `PGJ-...` pengajuan terpisah, pembentuk URL verifikasi kanonik `/verify/valid|invalid/:id`, traversal guard, validasi QR, deteksi hash mismatch, proteksi notif keamanan wajib, pengingat inaktif H+7/14/30. |
| `server/api.security.test.ts` | 17 | **PASS** | Kebijakan sesi & TTL, lockout brute-force 429, CSRF cross-origin blocking, IDOR antar-akun/provinsi, alur terhubung Proposal → Kalender/Tugas → LKL → Koordinasi → Email Center, verifikasi versi API `4.5.0`, serta fallback `sandbox_outbox`. |
| `server/doc_verify.security.test.ts` | 12 | **PASS** | Keamanan Pusat Dokumen Resmi, penomoran atomik, SHA-256 PDF/DOCX, penolakan modifikasi lampiran pasca-terbit (`409`), jenis sertifikat kustom (`document_certificate_types`), pencabutan & cache invalidation `/verify`, dan ekspor QR PNG/SVG. |
| `server/email.scheduler.test.ts` | 2 | **PASS** | Penjadwal email zona `Asia/Jakarta`, penguncian atomik, pemulihan stale lock, retry backoff. |
| `server/migration.verify.test.ts` | 1 | **PASS** | Verifikasi seluruh 22 migrasi skema SQLite WAL, integritas foreign key, dan tabel wajib. |
| `server/v44.forensic.test.ts` | 4 | **PASS** | Persistensi OTP challenge tahan-refresh, HTML 503 mode pemeliharaan bebas bocoran URL admin, sanitasi HTML email, penolakan variabel ilegal. |
| `server/v45.forensic.test.ts` | 5 | **PASS** | **R1**: Konsistensi versi `4.5.0` & `maintenanceMode: false`; **R2**: `serveStoredFile` memaksa `nosniff` + `Content-Disposition: attachment` pada `.apk`/`.zip` via `/preview`; **R3**: Sekretariat `batch_closure` TPA (201) + penolakan wajib catatan ≥ 5 karakter (422) + notif `/angkatan`, Duta/Korwil tetap 403; **R4**: Helpdesk auto-welcome tersimpan DB + notif `?tiket=<id>` + `request-close` pelapor + `reject-close` (422/200) + `approve-close`; **R5**: Validasi HTTPS Google Drive folder pada `POST /api/personnel`. |

---

## 3. Hasil Pengujian UI, Responsivitas & Perilaku Modal (Headless Chromium)

| Skenario Uji | Viewport | Hasil | Bukti / Catatan Teknis |
|---|---|---|---|
| Halaman Beranda Publik `/` & Footer Versi | `1440×900` & `390×844` | **PASS** | Footer menampilkan `SATU DPBI v4.5.0`, slideshow banner tampil rapi, horizontal overflow `false` di desktop & mobile. |
| Quick Login Super Admin → `/beranda` | `1440×900` & `390×844` | **PASS** | Sesi cookie `HttpOnly` aktif, kartu hero & metrik riil SQLite termuat, bottom bar mobile ≤ 4 tab rapi. |
| Help Drawer Shortcut `?` & Tutup `Escape` | `1440×900` | **PASS** | Menekan `?` membuka drawer (`HELP_OPEN=true`), menekan `Escape` menutup drawer cleanly (`HELP_CLOSED_ESC=true`). |
| Pusat Kendala `/kendala`: Buat Tiket → Buka Modal → Pesan Sambutan → Tutup `Escape` | `1440×900` & `390×844` | **PASS** | Formulir `#tiket-title` & `#tiket-desc` mengirim tiket, klik `"Kelola & Percakapan"` membuka `[role=dialog]` yang memuat pesan sambutan sistem otomatis & tombol kontrol penutupan, tekan `Escape` menutup modal (`dialogAfterEsc: false`); mobile overflow `false`. (Tiket uji sementara dibersihkan setelah uji). |
| Halaman `/angkatan` & Otoritas Tutup Resmi | `1440×900` | **PASS** | Tombol `"Tutup Resmi (2 Orang)"` untuk Admin dan `"Ajukan Tutup Resmi"` untuk Sekretariat tampil sesuai role tanpa overflow. |
| Formulir Personel `/personalia` Tahap 3 Mode Folder Drive | `1440×900` | **PASS** | Toggle `"Satu Tautan Folder Google Drive"` memunculkan input `#pers-drive-folder` dengan validasi HTTPS Drive + konfirmasi berbagi akses. |
| Halaman `/sistem` & Status Pemeliharaan | `1440×900` | **PASS** | Menampilkan `v4.5.0` serta status Mode Pemeliharaan **NONAKTIF (false)**. |
| Pemeriksaan Konsol Browser (`playwright-cli console error`) | Semua rute uji | **PASS** | `0` galat JS aplikasi; hanya 1 pesan dev container yang diharapkan pada WebSocket HMR Vite port `24678` (HMR dinonaktifkan di lingkungan container). |

---

## 4. Risiko & Tindak Lanjut Pengujian di Staging/Produksi

1. **Email SMTP Live**: Lakukan 1 kali pengiriman tes SMTP langsung dari `/email` setelah `.env` produksi dikonfigurasi agar status `diterima_server_email` dan penerimaan inbox terverifikasi penuh.
2. **Staging Verification (Bagian 23.1)**: Jalankan langkah `npm ci`, `npm run lint`, `npm test`, `npm run build` pada clone GitHub serta uji di `/home/satudut1/satu-dpbi-staging` sebelum menyentuh `/home/satudut1/satu-dpbi`.
3. **Database Integrity**: Sebelum deployment produksi, jalankan backup WAL-safe di `/sistem` dan verifikasi checksum `SHA-256` sesuai `docs/ROLLBACK_GUIDE.md`.
