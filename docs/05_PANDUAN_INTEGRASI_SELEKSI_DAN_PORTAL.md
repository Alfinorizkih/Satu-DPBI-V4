# BAGIAN XX — 05. PANDUAN INTEGRASI PORTAL SELEKSI 3-TAHAP & PORTAL PUBLIK

---

## 1. Formula Penilaian 3-Tahap Deterministik (`server/selectionScoring.ts`)

Sistem seleksi DPBI mendukung konfigurasi bobot persentase tiga tahap pada tiap `selection_batches` dengan syarat mutlak:

$$\text{bobot}(\text{administrasi}) + \text{bobot}(\text{cbt}) + \text{bobot}(\text{video\_profil}) = 100\%$$

*(Bawaan standar: Administrasi `25%`, CBT `45%`, Video Profil `30%`, Passing Grade `75.00`.)*

### Aturan Status & Pemeringkatan (*Tie-Breaker*)
1. Nilai setiap tahap berada pada rentang `0.00` s.d. `100.00`.
2. Jika terdapat satu tahap berstatus `tidak_lulus`, kandidat otomatis berstatus akhir `tidak_lulus`.
3. Jika ketiga tahap telah ternilai, kandidat dinyatakan `lulus` apabila $\text{finalScore} \ge \text{passingGrade}$.
4. Peringkat dihitung deterministik dengan urutan pemecah seri:
   1. Skor Akhir Berbobot tertinggi (`finalScore`)
   2. Skor CBT tertinggi (`cbtScore`)
   3. Skor Video Profil tertinggi (`videoScore`)
   4. Skor Administrasi tertinggi (`administrasiScore`)
   5. Urutan leksikografis `registrationNumber`

---

## 2. Pengaturan Jadwal Zona Waktu WIB (`Asia/Jakarta`) & Deteksi Konflik

- Panel `/admin/api/selection-sync` memungkinkan Super Admin mengatur jendela jadwal tiap tahap (`pendaftaran`, `administrasi`, `cbt`, `video_profil`, `pengumuman`) beserta status *override* opsional.
- Setiap penambahan/pembaruan jadwal otomatis menjalankan `detectScheduleConflicts` untuk memberi peringatan atas:
  - `INVALID_RANGE`: waktu mulai $\ge$ waktu selesai.
  - `OVERLAP`: dua tahapan memiliki rentang waktu saling bertumpukan.
  - `OUT_OF_ORDER`: tahap lebih awal dimulai sesudah tahap berikutnya.
- Endpoint publik **`GET /api/v1/public/selection-status`** selalu memformat seluruh jadwal ke string `YYYY-MM-DD HH:mm WIB` (`Asia/Jakarta`) dan menghitung `derivedPeriodState` (`upcoming`, `open`, `closed`, `selection_ongoing`, `announced`, `completed`).

---

## 3. Alur Integrasi Aplikasi Eksternal Portal Seleksi -> SATU DPBI

1. **Pendaftaran Batch & Kredensial**: Super Admin mendaftarkan aplikasi Portal Seleksi pada `/admin/api/applications`, menyetujui siklus hidupnya ke status `aktif`, dan menerbitkan API key `server_secret` dengan scope minimal: `selection:read`, `selection:write`, `storage:write`, `email:send`.
2. **Sinkronisasi Peserta (`POST /api/v1/platform/selection/participants`)**: Portal eksternal mengirim kandidat beserta kode provinsi resmi BPS (`provinceCode`, misal `'11'` Aceh, `'33'` Jawa Tengah). Sistem otomatis menandai `conflictFlag = true` apabila kode provinsi tidak valid atau email sudah terdaftar pada `personnel`.
3. **Pengiriman Skor per Tahap (`POST /api/v1/platform/selection/stages/:stageKey/results`)**: Setiap pengiriman skor membuat versi baru pada `selection_stage_results` (`result_version`) dan otomatis menghitung ulang skor berbobot serta peringkat seluruh batch.
4. **Gerbang Persetujuan & Sinkronisasi ke Personalia (`/api/admin/api/selection-sync`)**:
   - **Preview (`mode: 'preview'`)**: Memeriksa kelayakan seluruh kandidat (`status = lulus`, `approval_status = disetujui`, bebas konflik, kode provinsi valid, belum duplikat di `personnel`). Kandidat yang belum disetujui Super Admin masuk daftar `blocked`.
   - **Execute (`mode: 'execute'`)**: Setiap kandidat siap sinkron disisipkan ke tabel `personnel` (`role_code = 'duta'`, nomor anggota resmi via `assignPersonnelMemberCode`, nomor referensi via `nextReferenceNumber`) **dan** dicatat di `personnel_batch_history` dalam transaksi atomik `BEGIN IMMEDIATE ... COMMIT`.
   - **Retry Failed (`retryFailedOnly: true`)**: Memproses ulang hanya kandidat yang sebelumnya gagal atau tertahan setelah konfliknya diselesaikan / disetujui.
