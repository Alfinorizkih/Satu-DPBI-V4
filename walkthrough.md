# Security Summary

Audit keamanan aplikasi **SATU DPBI** dilaksanakan pada lapisan backend Express + SQLite dan frontend React + TypeScript dengan ruang lingkup pengendalian autentikasi 2 langkah, otorisasi RBAC lintas peran dan provinsi, integritas data keanggotaan, pengelolaan email massal, impor CSV massal, serta pencegahan SSRF/XSS pada dokumen dan spanduk promosi publik.

## Safeguards Implemented

1. **Otentikasi 2 Langkah OTP & Manajemen Sesi (`server/routes.ts`, `server/security.ts`, `server/db.ts`)**
   - Login kredensial (`/api/auth/login`) memverifikasi kata sandi *scrypt* dan menerbitkan tantangan OTP 6 digit acak secara kriptografis (`crypto.randomInt`) yang disimpan sebagai hash SHA-256 (`otp_hash`) di tabel `otp_challenges`.
   - Kode OTP dibatasi sekali pakai (`consumed_at`), masa berlaku 5 menit (`expires_at`), batas maksimal 5 percobaan (`attempts`), serta pembatalan kode lama saat pengiriman ulang (`resend` dengan jeda tunggu 45 detik).
   - Toggle kebijakan `otp_required` pada `system_settings` dikontrol oleh administrator berwenang dan tercatat pada `audit_logs`.
   - Sesi dibatasi maksimal 24 jam (`session_ttl_hours`) dengan cookie `HttpOnly`, `SameSite=Lax`, serta dukungan pencabutan sesi aktif per perangkat atau massal.
   - Pratinjau kode OTP uji (`sandboxOtpPreview`) hanya dikembalikan ketika `IS_DEMO_MODE` aktif dan SMTP belum dikonfigurasi.

2. **Kontrol Akses (RBAC) & Batas Wilayah (`src/lib/rbac.ts`, `server/routes_modules.ts`)**
   - Pemisahan kewenangan antarperan (`super_admin`, `wakil_super_admin`, `penanggung_jawab`, `pengurus_nasional`, `sekretariat_nasional`, `koordinator_wilayah`, `duta`, `alumni`) ditegakkan pada setiap rute API melalui middleware `requireAuth`, `requirePermission`, dan pemeriksaan ruang lingkup provinsi (`hasScopedPermission`).
   - Pengawasan akun `last Super Admin` mencegah penurunan atau pengarsipan Super Admin terakhir.
   - Penolakan persetujuan diri sendiri (*self-approval*) mengembalikan HTTP `403`.

3. **Kunci Identitas Inti & Alur Koreksi Data (`server/routes_modules.ts`, `src/pages/PersonnelPage.tsx`)**
   - Bidang identitas inti personel (`full_name`, `email`, `member_number`, `role`) dikunci terhadap pengeditan langsung oleh selain administrator nasional yang berwenang.
   - Operator wilayah atau pemilik profil mengajukan perubahan lewat `/api/data-correction-requests`; administrator nasional menyetujui atau menolak secara atomik melalui `/api/data-correction-requests/:id/decide` yang langsung memperbarui profil sekaligus menulis log audit.

4. **Keamanan Impor CSV & Pusat Email (`server/routes_workflow_email.ts`, `server/email.ts`, `src/lib/domain.ts`)**
   - Pratinjau impor CSV (`/api/personnel/import/preview`) memvalidasi baris sebelum eksekusi, menghitung *checksum* SHA-256 berkas, menolak unggahan ulang berkas identik tanpa persetujuan eksplisit (HTTP `409`), memblokir eskalasi peran `super_admin` melalui CSV, dan menyediakan ekspor baris gagal yang disanitasi menggunakan `csvSafeCell` terhadap injeksi formula spreadsheet (`=`, `+`, `-`, `@`).
   - Pengiriman email massal dibatasi maksimal 100 penerima per batch (`batchLimit: 100`) melalui `resolveEmailAudience`, memvalidasi placeholder hanya dari 22 variabel resmi (`ALLOWED_EMAIL_VARIABLES`), meng-*escape* seluruh nilai variabel HTML via `renderEmailTemplate(..., { htmlEscape: true })`, serta memantau progres antrean melalui `/api/email/campaigns/:id/progress`.

5. **Pencegahan SSRF & XSS pada Dokumen, Pengumuman, & Banner Publik (`server/routes_modules.ts`, `src/lib/banner.ts`)**
   - Dokumen bertipe tautan eksternal (`gdrive_link`) divalidasi ketat terhadap daftar domain resmi Google Drive/Docs (`drive.google.com`, `docs.google.com`), memblokir protokol non-HTTPS maupun alamat IP privat/metadata seperti `169.254.169.254` (HTTP `422`).
   - Pengunggahan aset banner memverifikasi *magic bytes* gambar pada sisi server dan tautan aksi disanitasi dari skema berbahaya (`javascript:`, `data:`).
   - Pengumuman terarah (`roleTargets`, `provinceCode`) melakukan *fan-out* notifikasi secara idempoten berdasarkan peran dan wilayah target yang sah.

## PoC Verification

Seluruh kontrol keamanan dan alur fungsional diverifikasi melalui uji unit (`src/lib/domain.test.ts`) serta uji integrasi API terhadap aplikasi Express + SQLite aktual (`server/api.security.test.ts`):

- **Uji Unit (`npm test`)**: `24 / 24` skenario lulus (`pass 24`, `fail 0`), mencakup validasi 22 variabel email, sanitasi formula `csvSafeCell`, *escape* HTML `escapeHtml`, pengurai CSV RFC-4180, batas wewenang `hasScopedPermission`, sanitasi tautan banner, dan batasan 4 tab navigasi seluler berdasarkan RBAC.
- **Uji Integrasi Keamanan & Fungsional API (`npx --yes tsx --test server/api.security.test.ts`)**: `13 / 13` skenario lulus (`pass 13`, `fail 0`), mencakup:
  - *Subtest 1*: Pembatasan durasi sesi <= 24 jam, pencabutan sesi aktif, dan penguncian kegagalan login.
  - *Subtest 2*: Penegakan batas IDOR & lintas provinsi antara Duta dan Koordinator Wilayah.
  - *Subtest 4–5*: Pencegahan duplikasi penerima email, validasi placeholder, jeda/lanjut antrean, ekspor CSV aman formula.
  - *Subtest 6, 9, 11*: Impor CSV personel dengan *rollback* batch, penolakan eskalasi peran CSV, penguncian Super Admin terakhir, *masking* nomor anggota per peran, serta pencetakan dokumen ber-*watermark*.
  - *Subtest 12*: CRUD *promotional header banner*, pemeriksaan *magic bytes*, pemblokiran tautan XSS.
  - *Subtest 13 (`v4.5.0 Final Audit`)*:
    - Uji siklus OTP 2 langkah penuh: penolakan OTP salah hingga penguncian percobaan ke-5 (`423`/`429`), batas jeda kirim ulang 45 detik (`429`), pembatalan OTP lama saat kode baru diterbitkan, penolakan kode kedaluwarsa, verifikasi kode terbaru (`200`), penolakan *replay* kode yang sudah terpakai (`401`/`409`), serta pengubahan toggle `otp_required`.
    - Uji *Core Identity Lock* (HTTP `403` saat pihak non-admin nasional mencoba mengubah identitas inti langsung) dan persetujuan pengajuan koreksi data (`/api/data-correction-requests`).
    - Uji pratinjau CSV dengan *checksum* SHA-256 dan pemblokiran impor ganda (`409`).
    - Uji batas batch 100 penerima pada `/api/email/audience-preview` (`totalMatched: 105`, `selectedCount: 100`, `truncatedByLimit: true`, `batchLimit: 100`) dan pelacakan progres `/api/email/campaigns/:id/progress`.
    - Uji pemblokiran SSRF/domain eksternal pada dokumen Google Drive (`https://169.254.169.254/latest/meta-data` -> `422`, `https://evil-site.example/doc.pdf` -> `422`, tautan Drive resmi -> `201`), verifikasi dokumen, dan riwayat dokumen.
    - Uji *fan-out* pengumuman terarah berdasarkan `roleTargets` dan `provinceCode`.
