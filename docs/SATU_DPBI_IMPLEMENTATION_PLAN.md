# SATU DPBI — Rencana Implementasi & Root Cause Analysis (v4.5.0)

## 1. Root Cause Analysis (RCA) Masalah Teridentifikasi

| Masalah | Gejala | Cara Reproduksi | Penyebab Teknis | Penyebab Proses Bisnis | Dampak | Solusi | Pencegahan Regresi |
|---|---|---|---|---|---|---|---|
| **RCA-01: Unduhan Biner/APK di Endpoint Preview** | Endpoint `/api/files/:id/preview` menyajikan `Content-Disposition: inline` untuk seluruh tipe file termasuk `.apk`/`.zip`. | Unggah `.apk`/`.zip` valid lalu panggil `GET /api/files/:id/preview`. | `serveStoredFile` hanya mengatur `inline` atau `attachment` dari argumen boolean rute tanpa memeriksa MIME biner berisiko. | Kurangnya kebijakan paksa-unduh untuk tipe arsip/aplikasi sesuai Bagian XII (APK hanya sebagai arsip unduhan). | Potensi rendering/eksekusi biner tidak aman di browser. | Paksa `attachment` + `X-Content-Type-Options: nosniff` bila MIME termasuk biner/arsip atau `.apk`/`.zip`. | Assert header `Content-Disposition` & `nosniff` di `v45.forensic.test.ts`. |
| **RCA-02: Sekretariat Terblokir Ajukan Penutupan Batch** | Sekretariat tidak dapat menutup batch langsung (benar) dan juga ditolak saat mencoba mengajukan `batch_closure`. | Login sebagai `sekretariat_nasional` lalu panggil `POST /api/two-person-approvals` (`actionType: 'batch_closure'`). | Guard endpoint mengharuskan `['super_admin', 'wakil_super_admin']` untuk semua jenis `actionType`. | Aturan bisnis Bagian 11.4 mewajibkan Sekretariat mengajukan penyelesaian batch ke Super Admin untuk persetujuan. | Proses tutup angkatan dari Sekretariat macet tanpa jalur pengajuan resmi. | Izinkan `sekretariat_nasional` mengajukan `batch_closure` di `POST /api/two-person-approvals`, tambahkan notifikasi balik & tombol di `BatchesPage`. | Uji alur lengkap Sekretariat → ajukan → Super Admin setujui/tolak di `v45.forensic.test.ts`. |
| **RCA-03: Helpdesk Tanpa Pesan Sambutan DB, Deep-Link `?tiket=`, & Reject-Close** | Tiket baru tidak otomatis berisi pesan sambutan sistem di riwayat chat; link notifikasi ke `/kendala`; pelapor tak bisa minta tutup; penolakan tutup tak tercatat alasan. | Buat tiket via `/api/support-tickets`, cek `/messages` & notifikasi; coba pelapor panggil `request-close`. | `POST /api/support-tickets` tidak menyisipkan baris awal ke `ticket_messages`; URL memakai `/kendala`; `request-close` menolak non-staff; tidak ada endpoint `reject-close`. | Alur penutupan timbal balik (Bagian XIII) membutuhkan konfirmasi 2 arah dan akses cepat lewat tautan tiket. | Pengguna bingung arah tindak lanjut, harus mencari manual tiket dari daftar. | Sisipkan pesan sambutan DB saat tiket dibuat, gunakan `/kendala?tiket=${id}`, dukung `request-close` oleh pelapor maupun staf, tambah `/reject-close` (alasan wajib >=5 char), dukung query `?tiket=` di UI + pemisah tanggal + auto-scroll. | Test otomatis pembuatan tiket → cek welcome msg → deep-link → reporter close req → admin reject close → approve close di `v45.forensic.test.ts`. |
| **RCA-04: Tahap 3 Personel Tanpa Mode 1 Folder Google Drive** | Admin harus menempelkan URL Drive satu per satu pada setiap item syarat dokumen. | Buka `/personalia/tambah` Tahap 3 dan coba lampirkan satu folder Google Drive lengkap. | UI `PersonnelPage.tsx` hanya merender kotak input Drive per item syarat (`activeRoleReqs.map`). | Organisasi membutuhkan opsi pengiriman 1 folder Drive agar efisien namun tetap tervalidasi & tercatat pengunggahnya. | Proses input personel melambat jika berkas dikumpulkan dalam 1 folder Drive. | Tambah pemilih mode lampiran ("Per Dokumen" vs "Satu Tautan Folder Google Drive") yang menyimpan `folder_berkas_lengkap` ke API dokumen personel. | Uji penyimpanan `folder_berkas_lengkap` + validasi URL Drive via API test. |
| **RCA-05: Perilaku Keyboard Overlay Non-`Modal` Tidak Seragam** | `CommandPalette` (punya teks `"ESC untuk tutup"`), `ContextualHelpDrawer`, `RoleTourModal`, `AnimatedModal`, `A4PrintModal` tidak merespons tombol Escape. | Buka Command Palette (`Ctrl+K`) atau Bantuan (`?`) lalu tekan `Escape`. | Komponen overlay tersebut merender backdrop custom tanpa listener `keydown` Escape dan scroll lock body. | Tidak semua komponen overlay mengadopsi standar perilaku Bagian VI (`Overlay.tsx`). | UX keyboard tersendat dan halaman belakang masih dapat tergulir. | Tambahkan listener Escape, backdrop click aman, dan body scroll lock terpadu pada komponen terkait. | Verifikasi manual & Playwright keyboard Escape pada UI langsung. |

---

## 2. Tahapan Eksekusi & Urutan Prioritas (Fase 5 → 9)

1. **Keamanan & Integritas (`server/routes.ts`, `server/routes_modules.ts`):**
   - Paksa header keamanan unduhan berkas biner/arsip.
   - Buka otorisasi terukur `sekretariat_nasional` khusus `batch_closure` + notifikasi balik pemohon.
2. **Alur Helpdesk & Deep-Link (`server/routes_addendum.ts`, `src/pages/SupportCenterPage.tsx`):**
   - Auto-welcome message pada `POST /api/support-tickets`.
   - Deep-link `/kendala?tiket=<id>` pada seluruh notifikasi & email serta auto-open modal di frontend.
   - Alur `request-close` timbal-balik + endpoint `reject-close` (alasan wajib >=5 karakter) + date divider & scroll-to-bottom.
3. **Personel Tahap 3 & Overlay A11y (`src/pages/PersonnelPage.tsx`, `CommandPalette.tsx`, `HelpTourDrawer.tsx`, `MotionPrimitives.tsx`, `A4PrintEngine.tsx`, `AppShell.tsx`):**
   - Tambah switch mode "Satu Tautan Folder Google Drive" + validasi aman.
   - Konsistensi Escape, backdrop click, dan scroll-lock pada overlay.
4. **SemVer & Verifikasi Berlapis (`package.json`, `server/security.ts`, `AuthContext.tsx`, `PublicChrome.tsx`, `SystemAndSettingsPages.tsx`, `server/v45.forensic.test.ts`):**
   - Bump `4.4.0` → `4.5.0`.
   - Jalankan `npm test`, `compile_applet`, `lint_applet`, restart dev server, dan uji browser `playwright-cli` desktop + mobile.
   - Finalisasi `CHANGELOG.md`, `RELEASE_NOTES.md`, `DEPLOYMENT_GUIDE.md`, `ROLLBACK_GUIDE.md`, dan `SATU_DPBI_QA_TEST_REPORT.md`.
