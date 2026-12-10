# SATU DPBI — Audit Forensik Sistem Menyeluruh (Baseline v4.4.0 → Target v4.5.0)

**Tanggal Pemeriksaan:** 10 Desember 2026  
**Versi Baseline:** `4.4.0` (`package.json`, `server/security.ts`, `/api/system/version`)  
**Repository / Commit:** `N/A (container workspace non-git)`  
**Prinsip Utama:** Easy to Understand, Easy to Navigate, Difficult to Misuse, Easy to Recover.

---

## 1. Kondisi Sistem Saat Diperiksa (Baseline v4.4.0)

- **Arsitektur:** Monolith TypeScript SPA + API dalam satu server Express (`server.ts`, ~360 baris) dengan frontend React 19 + Vite 8 + Tailwind CSS v4 (`src/`) dan database SQLite terenkapsulasi (`node:sqlite`, WAL mode, 22 migrasi skema di `server/db.ts`).
- **Modularisasi Backend:** Rute API dibagi menjadi 6 modul terstruktur: `server/routes.ts` (autentikasi, personel, proposal, LKL, wilayah, tugas, file, dashboard), `server/routes_modules.ts` (sistem, backup, maintenance, banner CMS, Two-Person Approval, launch readiness), `server/routes_workflow_email.ts` (Email Center, SMTP live test, penjadwal WIB, undangan massal, batch/alumni), `server/routes_programs_correspondence.ts` (program unggulan, persuratan, disposisi), `server/routes_addendum.ts` (beranda, helpdesk, profil, publikasi CMS, pengajuan ubah email), dan `server/routes_doc_verify.ts` (Pusat Dokumen Resmi, generator massal sertifikat ZIP/PDF, TTE internal QR, verifikasi publik).
- **Test Baseline Awal:** Suite `npm test` (`src/lib/domain.test.ts`, `src/lib/documentVerify.test.ts`, `server/*.test.ts`), `npm run lint` (`tsc --noEmit`), dan `npm run build` (`vite build` + `esbuild server.ts`) berjalan di lingkungan kontainer.

---

## 2. Kategorisasi Seluruh Fitur dalam Repository

| Fitur / Modul | Lokasi Kode | Status Awal (v4.4.0) | Catatan Teknis |
|---|---|---|---|
| Public Portal, Hero Banner & Slideshow | `src/pages/PublicPortalPage.tsx`, `BannerManager.tsx`, `PublicPromoBanner.tsx` | **READY** | Mendukung >1 gambar dengan slideshow otomatis/manual, swipe sentuh, reduced-motion, `object-fit/position`, serta single-image statis. |
| Public CMS Draft/Preview/Publish & Cache | `server/routes_addendum.ts`, `PublicCmsPages` | **READY** | Draft, preview, publish, riwayat versi, audit log, dan header anti-cache publik. |
| Maintenance Mode & Halaman 503 | `server.ts`, `server/routes_modules.ts`, `SystemAndSettingsPages.tsx`, `src/components/ui/Feedback.tsx` | **READY** | Mode A (seluruh aplikasi) & Mode B (publik saja/modul tertentu), status HTTP 503 aktual, konfigurasi konten & kontak lengkap, bebas tautan rahasia admin di HTML 503. |
| Auth, Login, OTP Challenge & Recovery | `server/routes.ts`, `server/security.ts`, `PublicPortalPage.tsx` | **READY** | Tantangan OTP tersimpan di server + cookie `HttpOnly` agar tahan refresh & pindah tab, rate limit, lockout, rotasi sesi. |
| Email Center, Template & SMTP Live Test | `server/email.ts`, `EmailCenterPage.tsx`, `routes_workflow_email.ts` | **READY** | Pemisahan jujur `smtp_live` vs `sandbox_outbox`, antrean, retry, penjadwalan WIB, CSV penerima, dan lampiran berkas. |
| Sistem Undangan & Aktivasi Akun | `server/routes.ts`, `PersonnelPage.tsx`, `PublicPortalPage.tsx` | **READY** | Token ter-hash (`sha256`), sekali pakai, kirim ulang/batalkan/perpanjang, pengiriman massal berantrean. |
| Personalia & Pembuatan Akun Terintegrasi | `src/pages/PersonnelPage.tsx`, `server/routes.ts` | **PARTIAL** | Formulir 3 tahap terintegrasi & Drive per-dokumen sudah ada, tetapi mode **"Satu Tautan Folder Google Drive"** (Bagian 9.2 Tahap 3B) belum tersedia di antarmuka pembuatan/edit personel. |
| Impor Massal Personel (CSV & Rollback) | `PersonnelPage.tsx`, `server/routes.ts` | **READY** | Template CSV, preview pemetaan kolom, deteksi duplikasi & validasi baris, impor parsial jujur, dan rollback batch. |
| Profil Pengguna & Pengajuan Ubah Email | `ProfilePage.tsx`, `routes_addendum.ts` | **READY** | Pemisahan field langsung vs koreksi data sensitif via persetujuan + alur verifikasi ubah email. |
| Hierarki RBAC & Penyelesaian Batch | `src/lib/rbac.ts`, `routes_modules.ts`, `OrganizationAndBatchesPages.tsx` | **INCONSISTENT** | Super Admin dapat menyelesaikan langsung (`POST /api/batches/:id/complete`), namun `sekretariat_nasional` diblokir mengajukan penutupan batch melalui `POST /api/two-person-approvals` (`batch_closure`). |
| Pusat Dokumen Resmi & Verifikasi `/verify` | `routes_doc_verify.ts`, `OfficialDocCenterPage.tsx`, `VerifyPublicPage.tsx` | **READY** | Penomoran atomik, SHA-256, QR terverifikasi, `Cache-Control: no-store`, kop surat & watermark konfigurabel, pemisahan dokumen asli eksternal vs salinan ber-watermark. |
| Unduhan Berkas Privat (`/api/files/:id`) | `server/routes.ts` (`serveStoredFile`) | **INSECURE** | Sudah menerapkan IDOR ACL & traversal guard, namun belum memaksa `Content-Disposition: attachment` dan header eksplisit `nosniff` untuk file biner/arsip `.apk`/`.zip` pada endpoint `/preview`. |
| Pusat Kendala (Helpdesk) & Percakapan | `SupportCenterPage.tsx`, `server/routes_addendum.ts` | **PARTIAL** | Chat 2-arah, lampiran, typing TTL, ETA riil, dan triage sudah jalan; **namun** belum menyisipkan pesan sambutan otomatis tersimpan ke `ticket_messages`, notifikasi/email belum memakai deep-link `/kendala?tiket=<id>`, pelapor belum dapat memulai penutupan (`request-close` menolak non-staff), dan belum ada endpoint tolak penutupan dengan alasan wajib (`reject-close`) maupun pemisah tanggal/auto-scroll. |
| Modal, Dialog, Palette & Drawer | `Overlay.tsx`, `CommandPalette.tsx`, `HelpTourDrawer.tsx`, `MotionPrimitives.tsx`, `A4PrintEngine.tsx`, `AppShell.tsx` | **INCONSISTENT** | `Overlay.tsx` lengkap (focus trap, Escape, scroll lock, unsaved confirm), sedangkan `CommandPalette`, `ContextualHelpDrawer`, `RoleTourModal`, `AnimatedModal`, `A4PrintModal`, dan dialog idle-timeout belum konsisten mendukung tutup via `Escape` / klik luar / scroll lock. |
| Global Search, Notifikasi, Audit, Data Quality, Backup | `CommandPalette.tsx`, `NotificationsPage.tsx`, `SystemAndSettingsPages.tsx` | **READY** | Seluruh modul pendukung tersedia dan terhubung ke database SQLite WAL-safe. |
| CI/CD Pipeline & Automated Regression Suite v4.5 | `.github/`, `server/*.test.ts` | **PARTIAL** | Pengujian baseline 71 test ada, namun belum ada test khusus untuk alur mutual-close helpdesk, deep-link tiket, Sekretariat `batch_closure`, dan pembatasan header download APK. |

---

## 3. Perspektif Audit Independen

### Perspektif A — Audit Kebutuhan Produk & Pengalaman Pengguna (Product & UX)
- **Temuan A1 (Alur Penutupan Helpdesk & Deep-Link):** Pengguna yang menerima email/notifikasi tiket diarahkannya ke `/kendala` umum, bukan langsung membuka tiket terkait (`?tiket=<id>`). Selain itu pelapor tidak memiliki tombol "Minta Penutupan Tiket" apabila kendalanya sudah selesai mandiri, dan tidak ada pesan sambutan sistem otomatis di riwayat percakapan saat tiket baru dibuka.
- **Temuan A2 (Konsistensi Keyboard & Overlay):** `CommandPalette` menampilkan label `"ESC untuk tutup"` di footer namun tidak memasang listener `keydown` Escape, sementara `ContextualHelpDrawer`, `RoleTourModal`, `AnimatedModal`, dan `A4PrintModal` juga belum menutup dengan Escape atau mengunci scroll halaman di belakangnya.
- **Temuan A3 (Opsi Satu Folder Google Drive pada Tahap 3 Personel):** Admin atau Korwil yang menerima 1 folder Google Drive berisi seluruh berkas calon Duta terpaksa menempelkan link berulang di tiap dokumen, padahal kebutuhan organisasi (Bagian 9.2.3B) mengizinkan satu tautan folder terverifikasi.
- **Temuan A4 (Keterbacaan Chat Helpdesk):** Percakapan panjang tidak memiliki pemisah tanggal antarhari dan tidak otomatis menggulir ke pesan terbaru saat balasan baru terkirim.
- **Temuan A5 (Alur Penyelesaian Batch bagi Sekretariat):** Sekretariat Nasional tidak memiliki tombol pengajuan penutupan batch untuk disetujui Super Admin di Pusat Persetujuan, berbeda dengan aturan tata kelola organisasi.

### Perspektif B — Audit Rekayasa, Keamanan & Kualitas Teknis (Engineering & Security)
- **Temuan B1 (Keamanan Penyajian File `.apk`/`.zip` pada `/api/files/:id/preview`):** `serveStoredFile` di `server/routes.ts` melayani `inline` ketika dipanggil tanpa `?download=1`, tanpa memaksa `attachment` pada MIME executable/archive (`application/vnd.android.package-archive`, `application/zip`, `application/octet-stream`). Risiko XSS/eksekusi di konteks browser jika file HTML-polyglot/archive dibuka langsung via tab.
- **Temuan B2 (Penegakan Alur Persetujuan `batch_closure` di Backend):** Endpoint `POST /api/two-person-approvals` membatasi pemohon pada `['super_admin', 'wakil_super_admin']`, menolak `sekretariat_nasional` dengan HTTP 403 sehingga alur `Sekretariat mengajukan → Super Admin memutuskan` terhenti di API.
- **Temuan B3 (Integritas State Transisi Tiket Helpdesk):** Tidak ada endpoint backend untuk menolak permintaan penutupan tiket (`POST /api/support-tickets/:id/reject-close`) yang mewajibkan alasan penolakan (`reason >= 5 karakter`), mencatat pesan ke `ticket_messages`, dan memulihkan status tiket ke `ditangani`.
- **Temuan B4 (Sinkronisasi Versi & Artefak Dokumentasi Rilis):** Versi terpasang masih `4.4.0` dengan fallback literal di beberapa modul; dokumen formal `SATU_DPBI_*`, `CHANGELOG.md`, `RELEASE_NOTES.md`, `DEPLOYMENT_GUIDE.md`, dan `ROLLBACK_GUIDE.md` belum selaras dengan nama dokumen yang diminta.
- **Temuan B5 (Lingkungan Non-Git di Kontainer Preview):** Workspace kontainer tidak memiliki metadata `.git`, sehingga hash commit git tidak dapat dibaca otomatis dan wajib dicatat jujur sebagai `N/A (container workspace non-git)` sampai disinkronkan ke branch `main` GitHub.

### Rekonsiliasi Temuan (Daftar Pekerjaan Final v4.5.0)
1. **[P0 Keamanan]** Paksa `Content-Disposition: attachment` & `X-Content-Type-Options: nosniff` di `serveStoredFile` untuk tipe berkas berisiko / arsip (`.apk`, `.zip`, `.bin`).
2. **[P0 Workflow RBAC]** Buka akses `POST /api/two-person-approvals` khusus `actionType === 'batch_closure'` untuk `sekretariat_nasional` + notifikasi balik ke pemohon saat keputusan `disetujui`/`ditolak` + UI tombol di `BatchesPage`.
3. **[P1 Helpdesk]** Implementasikan pesan sambutan otomatis tersimpan di `ticket_messages`, tautan `/kendala?tiket=<id>` di seluruh notifikasi & email + auto-buka modal di frontend, alur penutupan dua arah (`request-close` untuk pelapor & staf, `reject-close` dengan alasan wajib, `approve-close`), pemisah tanggal, serta auto-scroll chat.
4. **[P1 Personel]** Tambahkan mode **Satu Tautan Folder Google Drive** di Tahap 3 formulir personel beserta validasi HTTPS Drive + konfirmasi akses + metadata pengunggah.
5. **[P1 UI/A11y Overlay]** Samakan perilaku Escape, klik backdrop, dan scroll-lock pada `CommandPalette`, `ContextualHelpDrawer`, `RoleTourModal`, `AnimatedModal`, `A4PrintModal`, dan dialog idle timeout `AppShell`.
6. **[P2 Release & QA]** Naikkan versi konsisten `4.4.0` → `4.5.0`, tambah automated test `server/v45.forensic.test.ts`, jalankan uji unit/integrasi/lint/build + live Chromium (`playwright-cli`), dan lengkapi seluruh dokumentasi audit & deployment.

---

## 4. Pemenuhan 18 Butir Wajib Audit

1. **Kondisi sistem:** Berjalan di `v4.4.0`, Express + Vite + React 19 + `node:sqlite`, 22 migrasi.
2. **Seluruh fitur ditemukan:** Tercantum pada Tabel Bagian 2 di atas (15 area modul utama).
3. **Fitur belum siap:** Helpdesk welcome message & reject-close, deep-link `?tiket=`, folder Drive tunggal Tahap 3, `batch_closure` Sekretariat.
4. **Fitur hanya UI:** Tidak ditemukan tombol kritis tanpa backend handler; `CommandPalette` hint `"ESC untuk tutup"` sebelumnya belum punya handler keyboard.
5. **Masalah frontend:** Inkonsistensi Escape/scroll-lock pada overlay non-`Overlay.tsx`, kurangnya pemisah tanggal & auto-scroll chat tiket, belum adanya switch mode folder Drive di Tahap 3 Personel.
6. **Masalah backend:** `serveStoredFile` melayani inline untuk arsip/APK, `POST /api/two-person-approvals` memblokir `sekretariat_nasional` pada `batch_closure`, `POST /api/support-tickets` belum menulis pesan sambutan ke `ticket_messages`, belum ada `POST /api/support-tickets/:id/reject-close`.
7. **Masalah database:** 22 migrasi SQLite WAL sehat, 0 pelanggaran FK; perlu memastikan indeks dan konsistensi audit log saat penolakan penutupan tiket.
8. **Masalah autentikasi & otorisasi:** OTP challenge, session rotation, RBAC & IDOR check sudah kuat; perlu pengecualian terukur bagi `sekretariat_nasional` khusus `batch_closure` menuju persetujuan Super Admin.
9. **Masalah email & notifikasi:** Email engine sudah jujur membedakan `smtp_live` vs `sandbox_outbox`; deep-link pada email & notifikasi helpdesk perlu diarahkan spesifik ke `/kendala?tiket=<id>`.
10. **Masalah upload & penyimpanan:** Magic byte `.apk`/`.pdf`/`.docx`/image sudah divalidasi (`inspectFileMagicBytes`), tetapi endpoint preview perlu memaksa unduhan (`attachment`) untuk biner/arsip.
11. **Masalah desain & responsivitas:** Floating Card & Glassmorphism DPBI terjaga baik; modal standar sudah responsif, overlay bantu/palette perlu sinkronisasi Escape.
12. **Masalah keamanan:** Tidak ditemukan kebocoran token mentah di `localStorage` atau SQL string concatenation; mitigasi `attachment` pada `.apk`/`.zip` mencegah penyajian konten biner secara inline.
13. **Potensi bug belum dilaporkan:** Klik "Tutup Resmi" pada batch oleh Sekretariat tidak tersedia; membuka `?tiket=` dari email hanya membuka daftar tiket tanpa membuka modal percakapan terkait.
14. **Akar penyebab:** Pemisahan implementasi fitur tambahan antar-komponen overlay dan pembatasan peran terlalu sempit pada endpoint TPA serta handler penutupan tiket.
15. **Solusi disarankan:** Rekonsiliasi 6 poin pekerjaan final v4.5.0 dengan perubahan terukur, backward-compatible, dan berdasar kontrak API yang ada.
16. **Prioritas perbaikan:** P0 (Keamanan file biner & RBAC `batch_closure`) → P1 (Helpdesk mutual close/welcome/deep-link, Folder Drive, Overlay Escape) → P2 (SemVer `4.5.0`, QA test, dokumentasi rilis).
17. **Risiko perubahan:** Rendah–Sedang; tidak ada penghapusan kolom/tabel DB produksi, seluruh skema lama kompatibel.
18. **Bukti & hasil pengujian:** Dicatat lengkap pada `docs/SATU_DPBI_QA_TEST_REPORT.md` setelah eksekusi pasca-perubahan.

---

## 5. Daftar Pertanyaan Pembanding Audit Independen
1. Apakah seluruh endpoint mutasi (`/api/support-tickets/*`, `/api/two-person-approvals/*`, `/api/personnel/*`) menegakkan pemeriksaan role & kepemilikan objek di sisi server tanpa bergantung pada UI?
2. Apakah file biner yang diunggah pengguna (`.apk`, `.zip`) selalu disajikan dengan header aman (`Content-Disposition: attachment`, `X-Content-Type-Options: nosniff`)?
3. Apakah setiap email dan notifikasi in-app mengarah langsung ke URL target yang valid saat dibuka pengguna?
4. Apakah Mode Maintenance mengembalikan status HTTP `503 Service Unavailable` yang sebenarnya dan selalu menyembunyikan informasi rute admin pada tampilan publik?
