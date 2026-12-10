# SATU DPBI — Matriks Peran, Hak Akses & Persetujuan (v4.5.0)

**Sumber Kebenaran Utama:** `src/lib/rbac.ts` (matriks modul/aksi), `server/security.ts` (`requirePermission` + delegasi waktu terbatas + kontrol IDOR wilayah/kepemilikan), dan endpoint khusus tata kelola (`routes_modules.ts`, `routes_doc_verify.ts`, `routes_addendum.ts`).

---

## 1. Hirarki Peran Resmi

| Kode Role | Label Sistem | Cakupan Wilayah | Catatan Wewenang Inti |
|---|---|---|---|
| `super_admin` | Super Admin | Nasional | Otoritas tertinggi sistem, konfigurasi maintenance 503, TTE & persetujuan dokumen resmi nasional, penyelesaian batch langsung, audit & backup, delegasi, persetujuan kritis. |
| `wakil_super_admin` | Wakil Super Admin | Nasional | Wakil pimpinan nasional; akses kendali sistem & persetujuan ganda (Two-Person Approval), penugasan, serta supervisi modul nasional. |
| `penanggung_jawab` | Penanggung Jawab Program | Nasional | Pembina/pengawas tata kelola; memiliki akses peninjauan, persetujuan tingkat pimpinan, audit log, dan peninjauan pengaduan. |
| `sekretariat_nasional` | Sekretariat Nasional | Nasional | Pengelola administrasi harian nasional (personel, proposal, LKL, surat, email, CMS, helpdesk); tindakan kritis tertentu (mis. penyelesaian akhir batch) **diajukan ke Super Admin**. |
| `pengurus_nasional` | Pengurus Nasional | Nasional (per Bidang) | Pengelola program unggulan, dokumen kerja, tugas, publikasi bidang, dan laporan evaluasi nasional. |
| `koordinator_wilayah` | Koordinator Wilayah | Provinsi (`provinceCode`) | Mengelola personel, pengajuan akun, proposal, LKL, surat masuk/keluar, dan laporan koordinator **hanya untuk provinsinya sendiri** (diblokir IDOR lintas provinsi). |
| `duta` | Duta Pelajar Berbudaya | Individu / Provinsi | Mengisi profil pribadi & dokumen syarat, mengajukan proposal kegiatan, mengirim LKL, menyelesaikan tugas pribadi, dan melaporkan kendala di Helpdesk. |
| `alumni` | Alumni Duta (Terbatas) | Individu | Akses baca terbatas terhadap arsip/riwayat pribadi selama masa transisi; dilarang mendaftarkan dokumen resmi baru atau mutasi operasional aktif. |

---

## 2. Matriks Aktivitas & Alur Persetujuan (Centralized Policy)

| Aktivitas / Workflow | Super Admin | Sekretariat Nasional | Koordinator Wilayah | Duta |
|---|---|---|---|---|
| Konfigurasi Sistem, Storage, Backup & Maintenance 503 | **Langsung** (+ konfirmasi eksplisit untuk 503; Restore via 2-Person Approval) | Tidak diizinkan | Tidak diizinkan | Tidak diizinkan |
| Hapus Permanen Personel (tanpa riwayat operasional) | **Langsung** (`DELETE /api/personnel/:id`) atau TPA 2 Orang | Hanya Arsipkan (`archive`) | Hanya Arsipkan (provinsi sendiri) | Tidak diizinkan |
| **Penyelesaian Masa Jabatan Batch** | **Langsung 1-Klik** (`POST /api/batches/:id/complete`) dengan catatan audit | **Mengajukan Persetujuan** (`POST /api/two-person-approvals` `batch_closure`) → Diputuskan Super Admin/Wakil | Tidak diizinkan | Tidak diizinkan |
| Perubahan Peran / Elevasi Role | **Langsung** dengan audit & rotasi sesi (atau via TPA 2 Orang) | Tidak diizinkan | Tidak diizinkan | Tidak diizinkan |
| Delegasi Kewenangan Terbatas | Dapat menerbitkan & mencabut | Tidak diizinkan | Tidak diizinkan | Tidak diizinkan |
| Pembuatan Personel & Akun | Langsung (termasuk `create_active` atau undangan) | Langsung / Undangan | Wilayah sendiri (atau Jalur 1 Ajukan Akun Duta) | Tidak diizinkan |
| Persetujuan Pengajuan Akun Duta (Jalur 1) | Memutuskan (Setujui/Revisi/Tolak) | Memutuskan (Setujui/Revisi/Tolak) | Mengajukan & Merevisi | Tidak diizinkan |
| Proposal Kegiatan & Anggaran | Pemeriksaan & Keputusan Akhir | Pemeriksaan Administrasi | Verifikasi Wilayah Awal (provinsi sendiri) | Mengajukan & Memperbaiki Revisi |
| Laporan Kegiatan Lapangan (LKL) | Persetujuan Nasional | Pemeriksaan & Persetujuan | Pemeriksaan Wilayah (provinsi sendiri) | Mengirim & Merevisi LKL milik sendiri |
| Koreksi Data Sensitif (Nama, Email Login, Role) | Memutuskan & Menyinkronkan | Memutuskan sesuai delegasi/kewenangan | Mengajukan / memeriksa wilayah | Mengajukan Koreksi / Ubah Email via verifikasi |
| Dokumen Resmi & TTE Internal | Pengesahan Akhir Nasional & Pencabutan | Pengajuan Draft, Berita Acara & Kop Surat | Persetujuan dokumen wilayah provinsinya | Baca dokumen terbit ruang lingkup `organisasi` |
| Tiket Pusat Kendala (Helpdesk) | Kelola semua tiket, triage, PIC, Setujui/Tolak Penutupan | Kelola semua tiket, triage, PIC, Setujui/Tolak Penutupan | Buat tiket sendiri, balas, **Minta Penutupan** / konfirmasi | Buat tiket sendiri, balas, **Minta Penutupan** / konfirmasi |

---

## 3. Penegakan Keamanan Backend (Defense in Depth)
1. **Keputusan Akhir di Server:** UI menyembunyikan tombol berdasarkan `can(...)`, sementara setiap endpoint memvalidasi token sesi `HttpOnly`, status aktif akun, masa kedaluwarsa sesi/idle, izin RBAC + delegasi aktif, serta kepemilikan objek (`user_id`, `personnel_id`, `province_code`) untuk mencegah IDOR.
2. **Pemisahan Kewenangan (Segregation of Duties):** Pemohon pada `two_person_approvals` dilarang menyetujui permohonannya sendiri (`requested_by_id !== user.id` -> HTTP 403); pembuat LKL/proposal dilarang menyetujui pengajuannya sendiri.
