# Dokumentasi Teknis & Kesiapan Operasional — SATU DPBI v4.4.0

**Platform:** Sistem Administrasi Terpadu Duta Pelajar Berbudaya Indonesia (`https://satu.dutapelajarberbudaya.web.id`)  
**Arsitektur:** React 19 + TypeScript + Vite SPA + Express + `node:sqlite` (Migrasi Schema 1–22)  
**Prinsip Pengembangan:** *IMPROVE, DON'T REPLACE* — mempertahankan identitas visual resmi DPBI, struktur navigasi sidebar, dan alur kerja yang telah terbukti stabil sembari menyempurnakan keandalan menyeluruh.

---

## 1. Keamanan, Autentikasi, OTP & Hierarki Super Admin (P1)
- **Persistensi Tantangan OTP**: Tantangan OTP 6 digit disimpan ter-hash (`sha256`) di tabel `otp_challenges` dengan *signed cookie* `satu_dpbi_otp_challenge`, dipulihkan otomatis saat reload halaman lewat `GET /api/auth/otp-challenge` dan dapat dibatalkan aman melalui `DELETE /api/auth/otp-challenge`.
- **Supremasi 1-Klik Super Admin**: Super Admin memiliki eksekusi langsung tanpa blokir *Two-Person Approval* untuk penangguhan, aktivasi kembali, maupun perubahan peran (`PATCH /api/settings/users/:id/status`), kecuali perlindungan akun Super Admin aktif terakhir.
- **Siklus Undangan Aktivasi**: Pengelola personalia dapat mengirim undangan, memperpanjang masa berlaku (`POST /api/invitations/:id/extend`), dan mengirim ulang tautan aktivasi baru (`POST /api/invitations/:id/retry`) serta pengiriman massal (`POST /api/invitations/batch-dispatch`).
- **Keamanan Pengisian Modal (`Overlay.tsx`)**: Hook `useAccessibleOverlay` menyimpan *callback* pada `useRef` dan memindahkan fokus awal hanya saat modal baru terbuka (`!container.contains(document.activeElement)`), mencegah pencurian fokus saat mengetik di kolom input atau textarea modal.

## 2. Personalia, Persyaratan Dokumen Per-Peran & Impor Massal CSV (P2)
- **Halaman Dedikasi Tambah & Ubah (`/personalia/tambah`, `/personalia/:id/ubah`)**: Form personel lengkap mencakup data diri, afiliasi sekolah/wilayah, minat budaya, dan lampiran persyaratan.
- **Konfigurasi Dokumen Wajib Per Peran (`role_document_requirements`)**: Super Admin / Sekretariat Nasional dapat mengatur daftar dokumen wajib per peran (`GET /api/role-document-requirements`, `PUT /api/role-document-requirements/:roleCode`).
- **Verifikasi Berkas & Tautan Google Drive Tervalidasi (`personnel_documents`)**: Mendukung unggahan berkas fisik tervalidasi magic-bytes maupun tautan HTTPS resmi `drive.google.com` / `docs.google.com` dengan konfirmasi akses publik (`POST /api/personnel/:id/documents`, `PATCH /api/personnel/:id/documents/:docId/verify`).
- **Pembedaan Kode Anggota Duta vs Staf**: Peran `duta` dan `alumni` otomatis memperoleh nomor anggota `DPBI-YYYY-XXXX`; peran pengurus/staf internal memakai kode `STAF-...` di basis data dan tidak ditampilkan sebagai nomor anggota Duta.

## 3. Portal Publik, CMS, Carousel Banner, Pemeliharaan 503 & Pusat Dokumen (P3)
- **CMS Siklus Hidup Lengkap**: Konten halaman publik (`cms_contents`) mendukung status `draft`, `terbit`, `terjadwal` (*auto-publish* sesuai jadwal), dan `arsip` lengkap dengan riwayat versi (`GET /api/cms/:key/history`) dan pemulihan satu klik (`POST /api/cms/:key/restore/:historyId`).
- **Multi-Banner Carousel Publik**: Banner promosi (`/api/banners`, `PublicPromoBanner`) mendukung banyak *slide* aktif dengan pengaturan `objectFit`, `objectPosition`, `transitionStyle` (`slide` / `fade`), `intervalMs`, dan `fallbackUrl`.
- **Mode Pemeliharaan HTTP 503 Beraturan**: Mengembalikan header standar `Retry-After` dengan mode cakupan (`all_app`, `public_only`, `specific_pages`, `specific_modules`), tanpa ETA palsu bila dikosongkan, dan **Zero Exposure** (nol referensi `/admin-access` atau `/superadmin-access` pada layar 503 maupun HTML publik).
- **Pusat Dokumen & Kop Surat Resmi**:
  - Konfigurasi Kop Surat (`PUT /api/doc-center/letterheads/:id`) menampilkan logo bundar DPBI (`/assets/aistudio/logotp_bf31c116.png`), teks rata tengah **DUTA PELAJAR / BERBUDAYA INDONESIA**, email biru bergaris bawah miring, situs miring hitam, garis ganda hitam, serta opsi watermark diagonal (default ~15% opacity `RESMI SATU DPBI`).
  - Mendukung Berita Acara, klasifikasi keamanan dokumen (`publik`, `internal`, `terbatas`, `rahasia`), registrasi dokumen eksternal (`POST /api/doc-center/documents/register-external`), serta verifikasi publik via QR dan `/verify/:id`.

## 4. Halaman Profil Pribadi (`/profil`) & Pusat Kendala Real-Time (`/kendala`) (P4)
- **Profil Mandiri Terdedikasi (`/profil`)**:
  - Pemotong & pengompres foto profil berbasis `<canvas>` (persegi 512×512 JPEG), validasi *magic bytes* server (`POST /api/profile/avatar`, `DELETE /api/profile/avatar`), serta tampilan avatar di sidebar footer dan topbar.
  - Perubahan bidang pribadi & preferensi notifikasi (`PATCH /api/profile`), penguncian identitas organisasi inti dengan pengajuan koreksi resmi (`/api/data-correction-requests`), serta alur perubahan email **OTP 2-langkah** (`POST /api/profile/request-email-change` & `POST /api/profile/verify-email-change`).
- **Pusat Kendala & Tata Kelola Tiket (`/kendala`)**:
  - **Estimasi Waktu Respons Nyata**: Dihitung langsung dari selisih `first_staff_reply_at - created_at` di SQLite; menampilkan `Estimasi waktu respons belum tersedia` jika sampel historis `< 2`.
  - **Indikator Mengetik & Sinkronisasi Berkala**: *Polling* pesan tiap 5 detik dan status pengetikan tiap 3 detik (`GET/POST /api/support-tickets/:id/typing`, TTL 6 detik).
  - **Catatan Internal Staf Terisolasi**: Pesan dengan flag `isInternal: true` hanya bisa dikirim dan dibaca oleh pengelola dukungan; pelapor tidak pernah menerima catatan internal.
  - **Alur Tutup Bersama & Buka Kembali**: Staf mengajukan penyelesaian (`POST /api/support-tickets/:id/request-close`), pelapor atau admin senior menyetujui penutupan (`POST /api/support-tickets/:id/approve-close`), serta opsi buka kembali (`POST /api/support-tickets/:id/reopen`).
