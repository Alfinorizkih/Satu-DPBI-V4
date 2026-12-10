# SATU DPBI — Arsitektur & Alur Data Sistem (v4.5.0)

## 1. Alur Autentikasi, Tantangan OTP & Sesi
1. Pengguna mengisi kredensial di `/login` (atau `/admin-access` saat mode pemeliharaan) → `POST /api/auth/login`.
2. Backend memverifikasi hash `scrypt` (`verifyPassword`), status akun (`aktif`), dan lock brute-force (`LOGIN_ATTEMPTS`).
3. Jika kebijakan OTP berlaku:
   - Server membuat challenge di tabel `otp_challenges` dengan kode OTP ter-hash, masa kedaluwarsa, dan status belum dipakai.
   - Server mengirimkan email kode OTP melalui `sendTransactionalEmail` serta menaruh signed cookie `HttpOnly` tantangan OTP (`satu_dpbi_otp`) pada respons.
   - Saat pengguna refresh atau kembali dari aplikasi email, `GET /api/auth/otp-challenge/current` membaca cookie tantangan terverifikasi dan memulihkan layar input OTP beserta sisa countdown tanpa mengulang login password.
4. Setelah verifikasi OTP sukses (`POST /api/auth/verify-otp`): challenge ditandai terpakai (`consumed_at`), cookie tantangan dihapus, dan sesi baru dibuat pada tabel `sessions` (`satu_dpbi_sid`, `HttpOnly`, `SameSite`, dan `Secure` di HTTPS produksi).

---

## 2. Alur Personel Terintegrasi, Bulk CSV & Dokumen Persyaratan
1. **Registrasi 3 Tahap (`/personalia/tambah`):**
   - Tahap 1: Identitas inti + Role + Opsi Akun (`none` | `invite` | `create_active`) + Avatar.
   - Tahap 2: Sekolah, NPSN/NISN, Domisili bertingkat (Provinsi → Kab/Kota → Kecamatan → Kelurahan).
   - Tahap 3: Data Wali & Dokumen Persyaratan (pilih **Upload Berkas / Drive Satuan** atau **Satu Tautan Folder Google Drive** `folder_berkas_lengkap`).
2. **Penyimpanan Transaksional (`POST /api/personnel`):**
   - Validasi duplikasi (email, NIK, atau nama+sekolah).
   - Simpan baris `personnel`, simpan lampiran/tautan di `personnel_documents` beserta pengunggah & timestamp, dan jika dipilih `invite`/`create_active`, buat akun `users` dan/atau `user_invitations` + kirim email undangan terantre secara atomik.
3. **Alur Bulk Import CSV:** Upload/tempel CSV → `POST /api/personnel/import/preview` (pemetaan kolom & deteksi baris invalid/duplikat) → `POST /api/personnel/import` (menyimpan hanya baris valid, mencatat batch impor dengan SHA-256 untuk dukungan `rollback`).

---

## 3. Alur Penyelesaian Batch (Super Admin vs Sekretariat)
- **Jalur Super Admin:** `BatchesPage` → "Selesaikan Langsung" → `POST /api/batches/:id/complete` → Transaksi SQLite mengubah status batch menjadi `selesai`, memelihara seluruh riwayat proposal/LKL, opsional transisi Duta menjadi `alumni` (grace period 30 hari), dan mencatat `audit_logs` + `activity_timeline`.
- **Jalur Sekretariat Nasional:** `BatchesPage` → "Ajukan Penutupan Angkatan" → `POST /api/two-person-approvals` (`actionType: 'batch_closure'`) → Notifikasi ke Super Admin / Wakil → Pimpinan meninjau di `/persetujuan` (`POST /api/two-person-approvals/:id/decide`) → Jika `disetujui`, batch selesai; jika `ditolak`, alasan penolakan tercatat dan pemohon mendapat notifikasi in-app.

---

## 4. Alur Pusat Dokumen Resmi, Watermark & Verifikasi Publik `/verify`
1. **Pendaftaran / Draft Dokumen:** Mengisi jenis dokumen (`sk`, `surat_tugas`, `sertifikat`, `berita_acara`, dll.), metadata, tingkat akses (`publik`/`internal`/`terbatas`/`rahasia`), dan dokumen sumber (`internal` template/PDF vs `eksternal` unggahan PDF/DOCX/Gambar/APK arsip).
2. **Inspeksi & Integritas:** `inspectUploadedPdf` / `inspectUploadedDocx` / `inspectFileMagicBytes` memeriksa keutuhan berkas, penandaan makro/anomaly, dan mencocokkan nomor dokumen.
3. **Pengesahan & Penerbitan:** Super Admin / Korwil berwenang menyetujui → alokasi nomor berurut atomik (`allocateNextOfficialNumber`), generasi PDF final ber-QR + kop surat + watermark 15% (khusus dokumen internal; dokumen eksternal tidak diubah sepihak dan dibedakan salinan vs asli), hitung hash SHA-256, simpan ke `document_versions`, `document_signatures`, dan `document_verifications`.
4. **Verifikasi Publik (`/verify/:id`):** Endpoint publik mengembalikan metadata aman dengan header `Cache-Control: no-store`, memeriksa hash file apabila pengguna melakukan check-hash, dan tidak pernah membocorkan dokumen `terbatas`/`rahasia`.

---

## 5. Alur Pusat Kendala (Helpdesk) & Mutual Closure
1. **Pembuatan Tiket (`POST /api/support-tickets`):** Simpan `support_tickets`, tentukan PIC otomatis via `support_ticket_routing`, **sisipkan pesan sambutan otomatis resmi ke `ticket_messages`**, kirim notifikasi in-app + email berisi tautan langsung `/kendala?tiket=<id>`.
2. **Percakapan & Triage:** Pelapor dan staf bertukar pesan & lampiran bukti melalui `ticket_messages` (dengan catatan internal staf `is_internal=1` tersembunyi dari pelapor), disertai indikator mengetik nyata TTL 6 detik (`support_ticket_typing`), pemisah tanggal, serta ETA respons dari data historis riil.
3. **Penutupan Timbal-Balik (Mutual Closure):**
   - Pelapor atau Staf memanggil `POST /api/support-tickets/:id/request-close`.
   - Pihak peninjau dapat **Menyetujui** (`POST /api/support-tickets/:id/approve-close` → status `ditutup` + email konfirmasi ber-link `/kendala?tiket=<id>`) atau **Menolak** (`POST /api/support-tickets/:id/reject-close` dengan alasan wajib minimal 5 karakter → status kembali `ditangani`, alasan masuk `ticket_messages`, notifikasi dikirim ke peminta tutup).
   - Tiket yang sudah ditutup dapat dibuka kembali melalui `POST /api/support-tickets/:id/reopen`.

---

## 6. Alur CMS Publik, Banner & Mode Maintenance (503)
- Editor CMS mengubah konten / banner di dashboard → tersimpan sebagai draft/published beserta riwayat versi di SQLite → `GET /api/public/overview` dengan `no-store` langsung menyajikan konten publik terbaru dan carousel multi-gambar.
- Aktivasi Mode Maintenance (`POST /api/system/maintenance`, wajib `confirmed: true`) menyimpan konfigurasi Mode A/B/Target dan jadwal ke `system_settings`; middleware `server.ts` & `requireNotInMaintenance` mengembalikan HTTP `503 Service Unavailable` secara nyata kepada publik/pengguna non-Super Admin sambil menjaga `/admin-access` tetap dapat diakses oleh Super Admin untuk pemulihan.
