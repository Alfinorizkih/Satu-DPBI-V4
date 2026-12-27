import type { AuditData, Chapter } from './book-types';

export function buildChaptersPart2(audit: AuditData): Chapter[] {
  const rbacRows = audit.rbacSummary.map((r) => {
    const entries = Object.entries(r.permissions || {});
    const totalActions = entries.reduce((sum, [, acts]) => sum + acts.length, 0);
    const formatted =
      entries.length === 0
        ? '—'
        : r.role === 'super_admin'
          ? `${entries.length} modul penuh (${entries.map(([m]) => `\`${m}\``).join(', ')}) — seluruh 15 aksi (\`view\` s.d. \`configure\`).`
          : entries.map(([m, acts]) => `\`${m}\`: ${acts.join('/')}`).join('; ');
    return [`\`${r.role}\``, `${entries.length} modul (${totalActions} izin)`, formatted];
  });

  const docReqRows = audit.roleDocRequirements.map((req) => [
    `\`${req.role_code}\``,
    req.label,
    req.is_required ? 'Wajib' : 'Opsional',
    `${req.allowed_formats} (Maks ${req.max_size_mb} MB)`,
  ]);

  const bab6: Chapter = {
    id: 'bab-6',
    number: 6,
    title: 'Sistem Peran, Hak Akses & Persetujuan',
    subtitle: 'Matriks RBAC Aktual 8 Peran Internal, Portal Mitra Terpisah, Delegasi, Isolasi Data Berlapis, dan Persetujuan Dua Pimpinan (TPA)',
    sections: [
      {
        id: 'bab-6-1',
        title: '6.1 Alur Autentikasi, Keamanan Sesi & Otorisasi Server',
        blocks: [
          {
            type: 'p',
            text: 'Keamanan hak akses di SATU DPBI ditegakkan di sisi server melalui `requirePermission(module, action)` pada setiap handler Express. Penyembunyian tombol di antarmuka hanyalah kenyamanan navigasi (*UX*), sedangkan pengamanan sesungguhnya berada pada empat lapisan validasi server sebagaimana digambarkan pada Diagram 7.',
          },
          {
            type: 'diagram',
            id: 'fig-7',
            caption: 'Diagram 7 — Alur Autentikasi, Keamanan Sesi, OTP & Otorisasi RBAC 4 Lapis',
            file: '07-alur-autentikasi-otorisasi.svg',
          },
          {
            type: 'screenshot',
            id: 'scr-17',
            caption: 'Gambar Screenshot 17 — Halaman Manajemen Hak Akses & Peran (RBAC) di Pengaturan Sistem (`/pengaturan/hak-akses`)',
            file: '17-hak-akses-rbac.png',
          },
        ],
      },
      {
        id: 'bab-6-2',
        title: '6.2 Matriks Peran Aktual (`BASE_ROLE_PERMISSIONS`) & Persyaratan Berkas Peran',
        blocks: [
          {
            type: 'p',
            text: 'Berdasarkan pemeriksaan langsung `src/lib/rbac.ts`, terdapat tepat **8 peran internal resmi**. Selain peran bawaan tersebut, akun dapat memperoleh tambahan hak sementara melalui tabel `role_delegations` (delegasi antarpejabat) atau `temporary_permissions` (hibah izin berbatas waktu oleh Super Admin). Portal Mitra eksternal menggunakan tabel dan sesi terpisah (`partner_accounts`, `dpbi_partner_sid`) dan tidak termasuk dalam 8 peran di bawah.',
          },
          {
            type: 'table',
            id: 'tbl-6-1',
            caption: 'Tabel 6.1 — Matriks Izin Dasar Aktual 8 Peran Internal (`src/lib/rbac.ts`)',
            compact: true,
            headers: ['Kode Peran (`RoleCode`)', 'Jumlah Izin Dasar', 'Cakupan Modul & Izin Utama'],
            rows: rbacRows,
          },
          {
            type: 'table',
            id: 'tbl-6-2',
            caption: 'Tabel 6.2 — Daftar Persyaratan Berkas Resmi per Peran (`role_document_requirements`)',
            compact: true,
            headers: ['Peran (`role_code`)', 'Nama Dokumen Persyaratan', 'Sifat', 'Format & Batas Ukuran'],
            rows: docReqRows,
          },
        ],
      },
      {
        id: 'bab-6-3',
        title: '6.3 Mesin Perutean Persetujuan (`resolveProposalApprover`), TPA & Override Super Admin',
        blocks: [
          {
            type: 'p',
            text: 'Setiap pengajuan proposal, perubahan status personel, penghapusan permanen, penutupan angkatan, maupun pemulihan basis data melewati mekanisme persetujuan terstruktur untuk mencegah penyalahgunaan wewenang sepihak:',
          },
          {
            type: 'diagram',
            id: 'fig-3',
            caption: 'Diagram 3 — Alur Pengajuan, Matriks Persetujuan Otomatis & Otoritas Override Super Admin',
            file: '03-alur-pengajuan-persetujuan.svg',
          },
          {
            type: 'table',
            id: 'tbl-6-3',
            caption: 'Tabel 6.3 — Aturan Perutean Persetujuan Proposal (`approval_matrix_rules`)',
            compact: true,
            headers: ['ID Aturan', 'Bidang / Kategori', 'Risiko & Syarat', 'Penyetuju Tujuan (`approver_role`)'],
            rows: audit.approvalMatrixRules.map((r) => [
              `\`${r.id}\``,
              `${r.bidang} — ${r.category}`,
              `Risiko **${r.risk_level}**, Identitas DPBI: ${r.uses_dpbi_identity ? 'Ya' : 'Tidak'}, Izin Eksternal: ${r.external_permit_needed ? 'Ya' : 'Tidak'}`,
              `\`${r.approver_role}\` — ${r.notes}`,
            ]),
          },
          {
            type: 'callout',
            kind: 'warn',
            title: 'Larangan Self-Approval & Otoritas Override Super Admin',
            text: 'Pengguna yang mengajukan permintaan tidak pernah diperbolehkan menyetujui pengajuannya sendiri (`HTTP 403`). Pada aksi berisiko tinggi (*Two-Person Approval* / TPA), pengaju dan penyetuju harus merupakan dua akun pimpinan yang berbeda. Satu-satunya pengecualian adalah peran `super_admin` yang dapat menjalankan eksekusi langsung dengan mencatat catatan alasan minimal **8 karakter** yang diaudit permanen sebagai `SUPER_ADMIN_DIRECT_OVERRIDE_TPA`. Selain itu, akun `super_admin` kebal dari penurunan peran (*demote*), suspensi, atau penghapusan oleh siapa pun.',
          },
        ],
      },
    ],
  };

  const bab7: Chapter = {
    id: 'bab-7',
    number: 7,
    title: 'Panduan Penggunaan SATU DPBI (Langkah demi Langkah)',
    subtitle: 'Prosedur Operasional Standar untuk 15 Alur Kerja Utama dengan Persyaratan, Kesalahan Umum, Solusi, dan Tangkapan Layar Aktual',
    sections: [
      {
        id: 'bab-7-1',
        title: '7.1 Panduan Akses Akun, Profil, dan Personalia (Alur 1–4)',
        blocks: [
          {
            type: 'screenshot',
            id: 'scr-03',
            caption: 'Gambar Screenshot 3 — Halaman Login Aman SATU DPBI (`/login`)',
            file: '03-halaman-login.png',
          },
          {
            type: 'guide',
            title: 'Alur 1 — Masuk ke Portal Internal (Login), Verifikasi OTP & Trusted Device',
            role: 'Seluruh Peran Internal (Super Admin s.d. Alumni)',
            tujuan: 'Membuka sesi kerja aman (`satu_dpbi_sid`) menuju portal internal sesuai peran dan ruang lingkup provinsi.',
            persyaratan: [
              'Akun sudah diaktivasi dan berstatus `aktif` (atau `alumni` dalam masa jendela 30 hari).',
              'Alamat email terdaftar beserta kata sandi aktif.',
              'Peramban modern yang mengizinkan cookie HttpOnly pihak pertama.',
            ],
            langkah: [
              'Buka halaman `/login` (atau `/masuk`).',
              'Masukkan alamat email resmi dan kata sandi dengan tepat.',
              'Apabila pengaturan `otp_required` aktif di server, periksa email untuk menyalin kode OTP 6 digit pada layar tantangan (cookie tantangan bertahan aman saat berpindah aplikasi email di ponsel).',
              'Centang opsi **Percayai Perangkat Ini (30 Hari)** hanya pada perangkat pribadi Anda agar terhubung dengan tabel `trusted_devices`.',
              'Klik **Masuk**; sistem mengarahkan otomatis ke `/beranda` atau `/dashboard`.',
            ],
            hasil: 'Sesi terenkripsi SHA-256 tercatat di tabel `sessions`, navigasi bilah sisi menampilkan modul sesuai hak akses, dan aktivitas login terekam di `audit_logs`.',
            kesalahanUmum: [
              'Salah memasukkan sandi lebih dari 5 kali dalam 15 menit hingga terkena kunci sementara (`HTTP 429` / `locked_until`).',
              'Berusaha login ke akun yang masih berstatus `menunggu_persetujuan` atau sudah masuk `arsip_terkunci` (hari ke-31 Alumni).',
            ],
            solusi: [
              'Tunggu jendela pembatas laju (15 menit) berakhir atau gunakan `/forgot-password` untuk reset sandi.',
              'Untuk akun `arsip_terkunci` atau `ditangguhkan`, hubungi Koordinator Wilayah atau Super Admin agar meninjau/memperpanjang akses.',
            ],
          },
          {
            type: 'guide',
            title: 'Alur 2 — Aktivasi Undangan Akun Baru & Pemulihan Kata Sandi',
            role: 'Calon Duta, Pengurus Baru, & Pengguna Terkunci',
            tujuan: 'Mengubah token undangan sekali pakai menjadi akun `aktif` dengan kata sandi pribadi atau memulihkan akses saat lupa sandi.',
            persyaratan: [
              'Memiliki tautan/token aktivasi dari email undangan atau dari Sekretariat Nasional (berlaku sesuai `invite_expiry_hours`).',
            ],
            langkah: [
              'Buka tautan `/aktivasi?token=...` dari email undangan resmi.',
              'Periksa nama lengkap, peran, dan wilayah penugasan yang tampil di layar konfirmasi.',
              'Buat kata sandi baru minimal 8 karakter dengan kombinasi huruf besar, huruf kecil, dan angka.',
              'Klik **Aktifkan Akun**; jika lupa sandi di kemudian hari, gunakan menu `/forgot-password` lalu ikuti tautan ke `/reset-password`.',
            ],
            hasil: 'Token undangan ditandai terpakai, status akun berubah menjadi `aktif`, dan akun langsung terhubung ke entri `personnel` serta `room-prov-XX`.',
            kesalahanUmum: [
              'Membuka tautan aktivasi yang sudah kedaluwarsa karena melewati batas jam `invite_expiry_hours`.',
              'Mengklik tautan lama yang sudah pernah digunakan sebelumnya.',
            ],
            solusi: [
              'Minta Sekretariat Nasional atau Super Admin menerbitkan ulang undangan aktivasi dari menu `/personalia` atau `/pengaturan/pengguna`.',
            ],
          },
          {
            type: 'screenshot',
            id: 'scr-06',
            caption: 'Gambar Screenshot 6 — Halaman Profil Pribadi & Status Kelengkapan Berkas (`/profil`)',
            file: '06-profil-pribadi.png',
          },
          {
            type: 'guide',
            title: 'Alur 3 — Melengkapi Profil Pribadi & Mengunggah Dokumen Persyaratan',
            role: 'Duta, Koordinator Wilayah, Pengurus Nasional, Sekretariat Nasional',
            tujuan: 'Mencapai 100% kelengkapan profil (`profile_completeness`) dan menyerahkan seluruh dokumen syarat peran untuk diverifikasi.',
            persyaratan: [
              'Akun aktif dan sudah masuk ke halaman `/profil`.',
              'Berkas pas foto, kartu pelajar/identitas, surat izin wali (untuk Duta), atau SK dalam format PDF/JPG/PNG/DOCX maksimal 15 MB, atau tautan Google Drive yang dapat diakses.',
            ],
            langkah: [
              'Buka menu **Profil Saya** (`/profil`) dan lengkapi kolom biodata, sekolah/instansi, bidang minat, dan kontak darurat.',
              'Gulir ke tab **Dokumen Persyaratan** (diatur dari `role_document_requirements`).',
              'Pilih salah satu metode untuk setiap jenis dokumen wajib: **Unggah Berkas Langsung** (tersimpan ke `storage/private/`) atau **Tempel Tautan Google Drive** berformat `https://drive.google.com/...`.',
              'Simpan perubahan dan pantau lencana status berubah menjadi `menunggu_verifikasi`.',
            ],
            hasil: 'Berkas masuk antrean pemeriksa; apabila disetujui oleh Korwil/Seknas, lencana menjadi `sah` dan persentase kelengkapan meningkat otomatis.',
            kesalahanUmum: [
              'Menempel tautan Google Drive yang masih dibatasi akses (*Restricted*) atau memakai URL bukan `drive.google.com` / `docs.google.com`.',
              'Mengunggah file melebihi 15 MB atau format gambar/dokumen palsu (ditolak *magic-byte check*).',
            ],
            solusi: [
              'Ubah akses tautan Google Drive menjadi *"Siapa saja yang memiliki tautan dapat melihat"* atau unggah berkas PDF/JPG langsung di bawah 15 MB.',
            ],
          },
          {
            type: 'screenshot',
            id: 'scr-07',
            caption: 'Gambar Screenshot 7 — Halaman Manajemen Personalia & Verifikasi Profil (`/personalia`)',
            file: '07-manajemen-personalia.png',
          },
          {
            type: 'guide',
            title: 'Alur 4 — Pengelolaan Personalia, Impor Massal XLSX/CSV & Verifikasi Berkas Anggota',
            role: 'Super Admin, Wakil Super Admin, Sekretariat Nasional, Koordinator Wilayah (batas provinsi)',
            tujuan: 'Menambah personel, melakukan impor massal puluhan/ratusan calon Duta dari Excel, serta memverifikasi dokumen persyaratan.',
            persyaratan: [
              'Memiliki izin modul `personalia` (`create`/`edit`/`verify`).',
              'Untuk impor massal (`/personalia/import`): berkas `.xlsx` atau `.csv` sesuai templat resmi (`exceljs`).',
            ],
            langkah: [
              'Buka `/personalia` untuk melihat daftar personel (Korwil otomatis hanya melihat provinsinya).',
              'Untuk impor massal, klik **Import Excel** (`/personalia/import`), unduh templat resmi, isi kolom wajib, lalu unggah untuk pratinjau validasi baris.',
              'Periksa peringatan duplikasi email atau tautan Google Drive yang tidak valid, lalu klik **Eksekusi Impor**.',
              'Untuk memverifikasi berkas personel, buka detail personel (`/personalia/:id`), periksa berkas/tautan Drive, lalu klik **Sahkan**, **Minta Revisi**, atau **Tolak** (wajib isi catatan alasan >= 4 karakter jika revisi/tolak).',
            ],
            hasil: 'Personel tercipta dengan kode anggota CSPRNG `DPBI-YYYY-XXXXXXXX`, log impor tersimpan di `excel_import_logs`, dan pemilik akun menerima notifikasi otomatis.',
            kesalahanUmum: [
              'Menolak atau meminta revisi berkas tanpa menuliskan alasan yang jelas (ditolak validasi server).',
              'Memasukkan peran struktural ke kolom `batch_id` angkatan Duta.',
            ],
            solusi: [
              'Tuliskan arahan koreksi minimal 4 karakter pada kolom alasan dan biarkan staf struktural Non-Duta tanpa `batch_id`.',
            ],
          },
        ],
      },
      {
        id: 'bab-7-2',
        title: '7.2 Panduan Wilayah, Angkatan, Proposal, dan LKL (Alur 5–8)',
        blocks: [
          {
            type: 'screenshot',
            id: 'scr-09',
            caption: 'Gambar Screenshot 9 — Halaman Wilayah 38 Provinsi & Peta Nasional (`/wilayah`)',
            file: '09-wilayah-38-provinsi.png',
          },
          {
            type: 'guide',
            title: 'Alur 5 — Mengelola Profil 38 Provinsi, Kop Surat Wilayah & Pengurus Daerah',
            role: 'Super Admin, Wakil Super Admin, Pengurus Nasional, Sekretariat Nasional, Koordinator Wilayah',
            tujuan: 'Memutakhirkan informasi resmi wilayah provinsi, daftar kabupaten/kota, kop surat provinsi, dan pengurus wilayah.',
            persyaratan: [
              'Akses modul `wilayah`; Koordinator Wilayah hanya dapat mengubah provinsi yang sesuai `province_code`-nya.',
            ],
            langkah: [
              'Buka `/wilayah` untuk melihat peta interaktif 38 provinsi dan sebaran 517 kabupaten/kota.',
              'Pilih salah satu provinsi (`/wilayah/:id`) atau buka `/pengurus-wilayah`.',
              'Perbarui alamat sekretariat wilayah, deskripsi program daerah, serta unggah aset kop surat resmi bila diizinkan.',
              'Simpan perubahan dan verifikasi hasilnya pada tampilan direktori wilayah publik (`/wilayah`).',
            ],
            hasil: 'Data regional diperbarui, kop surat siap dipakai pada dokumen wilayah, dan statistik provinsi tersinkron dengan daftar personel aktif.',
            kesalahanUmum: [
              'Koordinator Wilayah mencoba mengakses ubah data provinsi lain (ditolak server `HTTP 403`).',
            ],
            solusi: [
              'Pastikan Anda membuka detail provinsi penugasan Anda sendiri atau ajukan penyesuaian lintas wilayah ke Pengurus Nasional / Super Admin.',
            ],
          },
          {
            type: 'screenshot',
            id: 'scr-08',
            caption: 'Gambar Screenshot 8 — Halaman Manajemen Angkatan & Isolasi Kohort Non-Duta (`/angkatan`)',
            file: '08-manajemen-angkatan.png',
          },
          {
            type: 'guide',
            title: 'Alur 6 — Mengelola Siklus Angkatan, Kuota Duta, & Penutupan Angkatan ke Alumni',
            role: 'Super Admin, Wakil Super Admin, Sekretariat Nasional',
            tujuan: 'Membuka angkatan baru, memantau kuota Duta per provinsi terpisah dari staf Non-Duta, dan menutup angkatan secara aman.',
            persyaratan: [
              'Izin modul `angkatan`. Penutupan angkatan oleh Sekretariat Nasional memicu alur Two-Person Approval (TPA).',
            ],
            langkah: [
              'Buka `/angkatan` dan periksa daftar angkatan aktif maupun tab terpisah **Staf Struktural / Non-Duta**.',
              'Untuk membuka angkatan baru, klik **Tambah Angkatan**, tentukan nomor angkatan, tanggal mulai, dan tanggal selesai (baku 4 bulan).',
              'Untuk memindahkan seluruh Duta suatu angkatan menjadi Alumni saat masa bakti berakhir, pilih angkatan -> klik **Ajukan Tutup Angkatan**.',
              'Pimpinan kedua menyetujui di `/persetujuan` (atau Super Admin melakukan eksekusi/override beralasan).',
            ],
            hasil: 'Angkatan berubah status menjadi `selesai`, Duta terkait bertransisi ke peran `alumni` dengan batas akses 30 hari, serta tercatat di `personnel_batch_history`.',
            kesalahanUmum: [
              'Mengira jumlah total pengguna aplikasi sama dengan kuota Duta pada angkatan.',
            ],
            solusi: [
              'Gunakan tab **Peserta Angkatan (Duta)** yang secara resmi mengecualikan peran struktural dan mitra (`batch_id = NULL`).',
            ],
          },
          {
            type: 'screenshot',
            id: 'scr-18',
            caption: 'Gambar Screenshot 18 — Halaman Manajemen Proposal Kegiatan (`/proposal`)',
            file: '18-manajemen-proposal.png',
          },
          {
            type: 'guide',
            title: 'Alur 7 — Mengajukan Proposal Kegiatan & Sinkronisasi Program Kerja Otomatis',
            role: 'Duta, Koordinator Wilayah, Pengurus Nasional, Staf',
            tujuan: 'Mengajukan rencana kegiatan agar dinilai sesuai matriks risiko dan diaktifkan sebagai Program Kerja DPBI.',
            persyaratan: [
              'Akun `aktif` dengan profil minimal lengkap; informasi nama program, bidang, tingkat risiko, penggunaan identitas DPBI, dan izin eksternal.',
            ],
            langkah: [
              'Buka `/proposal` dan klik **Ajukan Proposal Baru** (`/proposal/baru`).',
              'Lengkapi judul, latar belakang, bidang (`OFFICIAL_BIDANGS`), target penerima manfaat, lokasi, anggaran ringkas, tingkat risiko, dan unggah dokumen proposal PDF/DOCX jika ada.',
              'Jika kegiatan melibatkan peserta <18 tahun, isi juga bagian penilaian risiko perlindungan peserta.',
              'Klik **Kirim Proposal**; mesin `resolveProposalApprover()` otomatis merutekan ke Korwil (risiko rendah lokal) atau Pengurus Nasional Bidang (risiko sedang/tinggi/identitas/izin eksternal).',
            ],
            hasil: 'Proposal memperoleh ID referensi atomik dan masuk antrean SLA; setelah disetujui, status langsung membentuk atau mengaktifkan `flagship_programs` (`SYNC_PROPOSAL_TO_PROGRAM`).',
            kesalahanUmum: [
              'Penyetuju mencoba menyetujui proposal yang diajukannya sendiri (`HTTP 403`).',
              'Menghapus dokumen proposal yang sudah disetujui dan dipakai program aktif.',
            ],
            solusi: [
              'Minta pejabat berwenang lain sesuai matriks bidang untuk meninjau proposal, atau gunakan tombol ajukan revisi.',
            ],
          },
          {
            type: 'guide',
            title: 'Alur 8 — Melaporkan Kegiatan Lapangan (LKL) Daring/Luring & Bukti GPS',
            role: 'Duta (Pelapor), Koordinator Wilayah & Pengurus Nasional (Verifikator)',
            tujuan: 'Mendokumentasikan realisasi kegiatan beserta bukti foto, berkas, dan lokasi guna menggugurkan kewajiban laporan H+1 s.d. H+7.',
            persyaratan: [
              'Proposal terkait telah disetujui/berjalan; minimal 1 foto/bukti dokumentasi kegiatan.',
            ],
            langkah: [
              'Buka `/laporan-kegiatan` dan klik **Ajukan Laporan Kegiatan (LKL)** (`/laporan-kegiatan/baru`).',
              'Tautkan LKL ke Proposal atau Program terkait, isi jumlah peserta nyata, capaian dampak, dan ringkasan pelaksanaan.',
              'Izinkan akses lokasi GPS peramban (opsional/tercatat untuk bukti lapangan) dan unggah foto dokumentasi.',
              'Bila koneksi internet di lokasi kegiatan terputus, simpan sebagai **Antrean Luring (Offline Queue)**; saat kembali daring, buka halaman ini untuk sinkronisasi otomatis.',
              'Kirim LKL agar diverifikasi Korwil atau Pengurus Nasional.',
            ],
            hasil: 'Realisasi kegiatan tercatat di dashboard wilayah dan nasional, pengingat H+7 berhenti, dan timestamp `flagship_programs` diperbarui.',
            kesalahanUmum: [
              'Melewati tenggat H+7 tanpa mengirim LKL sehingga menerima pengingat bertahap dari scheduler `proposal_lkl_h7_reminders`.',
            ],
            solusi: [
              'Gunakan fitur draf/antrean luring segera setelah kegiatan selesai, lalu kirim begitu foto kegiatan siap.',
            ],
          },
        ],
      },
      {
        id: 'bab-7-3',
        title: '7.3 Panduan Dokumen TTE, Persetujuan, Komunikasi, Redaksi & Bantuan (Alur 9–15)',
        blocks: [
          {
            type: 'screenshot',
            id: 'scr-10',
            caption: 'Gambar Screenshot 10 — Pusat Dokumen Resmi, Penomoran WIB & TTE Internal (`/pusat-dokumen`)',
            file: '10-pusat-dokumen-tte.png',
          },
          {
            type: 'guide',
            title: 'Alur 9 — Penerbitan Dokumen Resmi, Penomoran WIB, TTE Internal & Sertifikat Massal ZIP',
            role: 'Sekretariat Nasional, Pengurus Nasional, Super Admin, Wakil Super Admin',
            tujuan: 'Menerbitkan Surat Keputusan, Surat Tugas, Berita Acara, atau Sertifikat massal dengan nomor urut WIB dan segel QR verifikasi publik.',
            persyaratan: [
              'Izin modul `dokumen`; untuk sertifikat perorangan, penerima terhubung ke `recipient_personnel_id`.',
            ],
            langkah: [
              'Buka `/pusat-dokumen` lalu pilih tab jenis layanan (**Buat Dokumen Resmi** atau **Sertifikat Massal ZIP**).',
              'Pilih salah satu dari 13 `official_document_types` (misal `SK`, `ST`, `PK`) atau unggah berkas `.docx` untuk di-parse otomatis.',
              'Tautkan penerima (`recipient_personnel_id`), isi perihal, lalu sistem membuat ID pengajuan `PGJ-YYYY-XXXX`.',
              'Setelah ditinjau dan disahkan oleh pimpinan penandatangan, sistem mencetak nomor urut WIB atomik, watermark terkonfigurasi, dan QR Code internal -> status berubah menjadi `diterbitkan`.',
            ],
            hasil: 'Dokumen tampil pada tab Riwayat, muncul otomatis di profil penerima, dapat diunduh sebagai PDF/ZIP, dan langsung valid saat dipindai di `/verify`.',
            kesalahanUmum: [
              'Mencoba mengubah lampiran setelah dokumen berstatus `diterbitkan` (diblokir sistem `HTTP 409`).',
            ],
            solusi: [
              'Jika terdapat kekeliruan pasca-terbit, lakukan **Pembatalan / Pencabutan Dokumen** (tercatat ke `official_number_cancellations`) lalu terbitkan dokumen revisi baru.',
            ],
          },
          {
            type: 'screenshot',
            id: 'scr-11',
            caption: 'Gambar Screenshot 11 — Pusat Persetujuan Nasional & Antrean SLA (`/persetujuan`)',
            file: '11-pusat-persetujuan.png',
          },
          {
            type: 'guide',
            title: 'Alur 10 — Meninjau Antrean Pusat Persetujuan & Eksekusi Two-Person Approval (TPA)',
            role: 'Koordinator Wilayah, Pengurus Nasional, Sekretariat Nasional, Wakil Super Admin, Penanggung Jawab, Super Admin',
            tujuan: 'Menyelesaikan antrean persetujuan sebelum batas `sla_due_at` dan menjaga pengendalian ganda (TPA) untuk aksi kritikal.',
            persyaratan: [
              'Izin `persetujuan`; bukan pembuat/pengaju permintaan yang sama.',
            ],
            langkah: [
              'Buka `/persetujuan` (Pengurus Nasional dapat memfilter per bidang dengan parameter bidang aktif).',
              'Tinjau ringkasan entitas, riwayat persetujuan sebelumnya (`approval_history`), serta tenggat SLA.',
              'Pilih **Setujui**, **Minta Revisi**, atau **Tolak** (wajib alasan >= 4-5 huruf saat revisi/tolak).',
              'Untuk pengajuan TPA kritikal (misal elevasi peran, hapus permanen di Sampah, tutup angkatan, restore), konfirmasi dilakukan oleh pejabat kedua yang berbeda dengan pengaju.',
            ],
            hasil: 'Keputusan memicu sinkronisasi lintas modul secara atomik, menghentikan pengingat SLA, dan mengirim notifikasi ke pengaju.',
            kesalahanUmum: [
              'Mencoba menyetujui pengajuan yang dibuat oleh akun sendiri.',
            ],
            solusi: [
              'Teruskan peninjauan kepada pejabat berwenang lain sesuai hierarki bidang/wilayah (atau jalur *override* teraudit khusus `super_admin`).',
            ],
          },
          {
            type: 'screenshot',
            id: 'scr-12',
            caption: 'Gambar Screenshot 12 — Pusat Komunikasi & Ruang Obrolan 38 Provinsi (`/obrolan`)',
            file: '12-ruang-obrolan.png',
          },
          {
            type: 'guide',
            title: 'Alur 11 — Berkomunikasi di Ruang Obrolan 38 Provinsi, Saluran & DM Privat',
            role: 'Seluruh Peran Internal Aktif (Alumni baca-saja selama 30 hari)',
            tujuan: 'Berkoordinasi lintas wilayah atau bidang secara aman tanpa mencampur DM pribadi maupun bukti pengaduan.',
            persyaratan: [
              'Akun aktif; keanggotaan ruang provinsi `room-prov-XX` ditetapkan otomatis berdasarkan `province_code`.',
            ],
            langkah: [
              'Buka `/obrolan` dari menu utama.',
              'Pilih tab **Grup Wilayah** (`room-prov-XX`), **Saluran Resmi** (`/saluran/:slug`), atau **Pesan Langsung (DM)**.',
              'Pengurus pusat dan admin dapat memfilter anggota atau obrolan grup menurut angkatan (`?batchId=`).',
              'Kirim pesan teks atau lampiran yang diizinkan; apabila ingin bergabung ke grup undangan resmi, buka `/gabung/:token`.',
            ],
            hasil: 'Pesan tersampaikan seketika; seluruh DM tetap privat dari inspeksi peran lain bahkan dari Super Admin, sementara panggilan suara/video WebRTC tetap nonaktif (`HTTP 410`).',
            kesalahanUmum: [
              'Mencoba menghapus pesan obrolan yang telah ditandai sebagai bukti laporan perlindungan (`evidence_hold`), yang ditolak `HTTP 423`.',
            ],
            solusi: [
              'Pesan berstatus `evidence_hold` dilindungi hukum internal; tunggu hingga kasus di `/perlindungan` dinyatakan selesai secara resmi.',
            ],
          },
          {
            type: 'screenshot',
            id: 'scr-13',
            caption: 'Gambar Screenshot 13 — Pusat Email & 69 Templat HTML Resmi (`/email`)',
            file: '13-pusat-email.png',
          },
          {
            type: 'guide',
            title: 'Alur 12 — Mengelola Templat Email HTML & Mengirim Kampanye Massal per Angkatan',
            role: 'Super Admin, Wakil Super Admin, Sekretariat Nasional, Pengurus Nasional (sesuai izin `email`)',
            tujuan: 'Mengirim pengumuman atau undangan email bertata letak resmi *Dark Hero + Dual Logo* kepada segmen angkatan atau provinsi tertentu.',
            persyaratan: [
              'Izin modul `email`; bila mengirim ke alamat email nyata di produksi, pastikan variabel `SMTP_*` telah aktif (bila kosong berjalan di `sandbox_outbox`).',
            ],
            langkah: [
              'Buka `/email`, tinjau 69 templat standar yang tersedia atau buat kampanye baru di `/email/kampanye/baru`.',
              'Gunakan hanya variabel *whitelist* resmi (misal `{{full_name}}`, `{{member_number}}`, `{{batch_name}}`)—seluruh nilai otomatis di-escape mencegah XSS.',
              'Tentukan segmen penerima menggunakan filter Angkatan (`batch_id`), Wilayah, atau Peran secara dinamis.',
              'Lakukan pratinjau/uji kirim satu email terlebih dahulu sebelum menekan **Jadwalkan / Kirim Kampanye**.',
            ],
            hasil: 'Email masuk ke `email_queue` dengan batas laju aman (`EMAIL_RATE_PER_MIN`, `EMAIL_BATCH_LIMIT`), menyertakan tautan `/berhenti-berlangganan` otomatis.',
            kesalahanUmum: [
              'Menganggap pengiriman gagal saat testing lokal tanpa SMTP padahal server menaruhnya aman di `sandbox_outbox`.',
            ],
            solusi: [
              'Periksa tab **Riwayat / Antrean Outbox** di `/email` untuk melihat status `sandbox_outbox` vs `sent` pada lingkungan produksi.',
            ],
          },
          {
            type: 'screenshot',
            id: 'scr-14',
            caption: 'Gambar Screenshot 14 — Studio Konten CMS, Redaksi Berita/Artikel/Opini & Galeri (`/studio-konten`)',
            file: '14-studio-konten-cms.png',
          },
          {
            type: 'guide',
            title: 'Alur 13 — Menerbitkan Berita, Artikel, Opini, Galeri & Formulir Digital (CMS)',
            role: 'Bidang Media/Publikasi, Sekretariat Nasional, Koordinator Wilayah (pengajuan daerah), Super Admin',
            tujuan: 'Mengelola publikasi portal publik melalui review berjenjang serta mengumpulkan data peserta lewat Form Builder dinamis.',
            persyaratan: [
              'Izin CMS/Studio Konten (`/studio-konten`, `/formulir-builder`, `/galeri-admin`).',
            ],
            langkah: [
              'Buka `/studio-konten` untuk menulis Berita, Artikel, atau Opini (atau gunakan draf terkurasi bebas-PII dari Asisten Penulisan luring).',
              'Simpan draf, lengkapi metadata SEO & gambar dari `/pustaka-media`, lalu ajukan review (Korwil -> Pengurus Nasional).',
              'Setelah disetujui peninjau berbeda (anti *self-approval*), atur jadwal terbit pada `/kalendar-editorial`.',
              'Untuk survei atau pendaftaran, buat formulir pada `/formulir-builder`, atur tenggat buka/tutup otomatis, dan bagikan tautan `/formulir/:id`.',
            ],
            hasil: 'Artikel tampil di portal publik lengkap dengan JSON-LD, RSS Feed, dan Google News Sitemap; tanggapan formulir masuk ke dashboard analitik formulir.',
            kesalahanUmum: [
              'Menampilkan foto pelajar atau dokumen pribadi tanpa persetujuan (*consent*) atau melewati batas privasi publik.',
            ],
            solusi: [
              'Gunakan Pustaka Media yang sudah melewati kurasi, terapkan watermark galeri di `/galeri-admin`, dan hindari penulisan NIK/kontak pribadi di artikel.',
            ],
          },
          {
            type: 'guide',
            title: 'Alur 14 — Penilaian Risiko Peserta <18 Tahun & Pelaporan Rahasia Perlindungan',
            role: 'Seluruh Anggota & Penanggung Jawab Organisasi (`/perlindungan`)',
            tujuan: 'Menjamin keselamatan fisik dan psikologis peserta pelajar serta menyediakan kanal pengaduan aman anti konflik kepentingan.',
            persyaratan: [
              'Untuk kegiatan yang melibatkan peserta di bawah 18 tahun: wajib mencantumkan minimal **2 pendamping dewasa** serta pencatatan izin wali.',
            ],
            langkah: [
              'Buka menu **Perlindungan** (`/perlindungan`).',
              'Sebelum kegiatan lapangan, isi form **Penilaian Risiko (Risk Assessment)** dan pastikan rasio pendamping dewasa >= 2 orang bila terdapat peserta <18 tahun.',
              'Apabila terjadi insiden lapangan atau dugaan pelanggaran etika (*whistleblowing*), buka tab **Laporan Rahasia**, pilih kategori insiden, dan unggah kronologi.',
              'Kirim laporan; sistem menerbitkan nomor tiket rahasia berformat `DPBI/ADU/...`.',
            ],
            hasil: 'Apabila laporan menyebut pejabat internal tertentu, mesin *conflict rerouting* secara otomatis membatasi hak lihat hanya kepada Penanggung Jawab / Wakil Super Admin yang tidak terlapor, dan bukti obrolan terkait dikunci status `evidence_hold`.',
            kesalahanUmum: [
              'Mengajukan proposal kegiatan luring anak di bawah 18 tahun hanya dengan 1 orang pendamping.',
            ],
            solusi: [
              'Tambahkan minimal 2 pendamping dewasa tersertifikasi/terdaftar pada penilaian risiko sebelum pelaksanaan.',
            ],
          },
          {
            type: 'screenshot',
            id: 'scr-02',
            caption: 'Gambar Screenshot 2 — Portal Verifikasi Publik Dokumen & Pemindai QR (`/verify`)',
            file: '02-verifikasi-dokumen.png',
          },
          {
            type: 'guide',
            title: 'Alur 15 — Pelaporan Kendala Teknis 2-Arah & Verifikasi Publik Keaslian Dokumen',
            role: 'Seluruh Pengguna (`/kendala`) & Masyarakat Umum (`/verify`)',
            tujuan: 'Menyelesaikan kendala teknis melalui tiket percakapan terstruktur serta memvalidasi keaslian SK/Sertifikat DPBI secara mandiri.',
            persyaratan: [
              'Untuk `/kendala`: akun login aktif. Untuk `/verify`: terbuka bebas tanpa login.',
            ],
            langkah: [
              'Jika mengalami gangguan aplikasi, catat Kode Referensi `ERR-...` (bila muncul), buka `/kendala`, pilih kategori masalah, lampirkan tangkapan layar atau berkas `.docx/.xlsx`, lalu kirim tiket.',
              'Gunakan ruang percakapan 2-arah pada `/kendala/:id` bersama PIC (Super Admin) hingga masalah terselesaikan dan ditutup melalui konfirmasi bersama (*mutual-close*).',
              'Untuk memverifikasi dokumen resmi secara publik, buka `https://satu.dutapelajarberbudaya.web.id/verify`.',
              'Pilih salah satu dari 4 cara: ketik Nomor Surat/Kode Verifikasi, pindai QR dengan kamera (`jsQR`), unggah gambar QR, atau unggah berkas PDF/DOCX asli untuk pencocokan SHA-256.',
            ],
            hasil: 'Dokumen asli dialihkan ke rute kanonik `/verify/valid/:id` menampilkan metadata aman bebas-PII; dokumen dicabut diarahkan ke `/verify/invalid/:id` (`HTTP 410`).',
            kesalahanUmum: [
              'Mengunggah PDF hasil suntingan ulang atau kompilasi tangkapan layar untuk uji hash SHA-256.',
            ],
            solusi: [
              'Untuk berkas PDF yang sudah dicetak-pindai, gunakan metode ketik Nomor Surat atau pemindaian QR Code.',
            ],
          },
        ],
      },
    ],
  };

  const bab8: Chapter = {
    id: 'bab-8',
    number: 8,
    title: 'Panduan Khusus Super Admin',
    subtitle: 'Otoritas Teknis Tertinggi, 21 Area Pengendalian Strategis, Pagar Pengaman Aksi Berisiko Tinggi, dan Checklist Pra-Eksekusi',
    sections: [
      {
        id: 'bab-8-1',
        title: '8.1 Kedudukan & Tanggung Jawab Khusus Super Admin',
        blocks: [
          {
            type: 'p',
            text: 'Peran `super_admin` memegang kendali penuh atas keberlangsungan teknis, keamanan, integritas basis data, serta pemulihan darurat SATU DPBI. Karena besarnya dampak setiap tombol kendali yang tersedia bagi Super Admin, sistem membatasi fitur tertentu **secara eksklusif** hanya untuk peran ini (misalnya `sistem:restore`, manajemen `API Key`, rotasi rahasia integrasi, pemberian `temporary_permissions`, serta *override* TPA).',
          },
          {
            type: 'screenshot',
            id: 'scr-05',
            caption: 'Gambar Screenshot 5 — Dashboard Pengawasan Eksekutif & Analitik Dampak (`/dashboard`)',
            file: '05-dashboard-pengawasan.png',
          },
          {
            type: 'screenshot',
            id: 'scr-16',
            caption: 'Gambar Screenshot 16 — Kontrol Sistem, Penyimpanan Privat, & Cadangan WAL-Safe (`/sistem`)',
            file: '16-kontrol-sistem-backup.png',
          },
          {
            type: 'screenshot',
            id: 'scr-15',
            caption: 'Gambar Screenshot 15 — API Integration Center Khusus Super Admin (`/pengaturan/integrasi`)',
            file: '15-api-integration-center.png',
          },
        ],
      },
      {
        id: 'bab-8-2',
        title: '8.2 Rincian 21 Topik Operasional Wajib Super Admin',
        blocks: [
          {
            type: 'ol',
            items: [
              '**1. Pengelolaan Akun & Kekebalan Super Admin**: Mengelola pembuatan, penangguhan, penguncian sementara (`locked_until`), dan pencabutan sesi di `/pengaturan/pengguna`. Sistem melindungi akun `super_admin` dari penurunan peran maupun penghapusan oleh siapa pun.',
              '**2. Matriks Peran, Delegasi & Izin Temporer (`/pengaturan/hak-akses`, `/organisasi`)**: Memantau izin dasar 8 peran, mengaktifkan delegasi pejabat saat berhalangan, dan menerbitkan izin sementara bertanggal kedaluwarsa (`temporary_permissions`) untuk kebutuhan insidental.',
              '**3. Tata Kelola Pengurus Wilayah & Korwil 38 Provinsi (`/pengurus-wilayah`)**: Menetapkan atau memutasi Koordinator Wilayah agar sinkronisasi otomatis ke `personnel`, `regional_chapters`, dan `room-prov-XX` berjalan konsisten.',
              '**4. Manajemen Angkatan, Isolasi Non-Duta & Perpanjangan Alumni (`/angkatan`, `/alumni`)**: Memastikan peran struktural tetap bersih dari `batch_id`, mengawasi kuota angkatan, serta memperpanjang jendela akses 30 hari bagi alumni tertentu yang masih menyelesaikan berkas.',
              '**5. Penetapan Pengaturan Sistem Kunci (`system_settings` — 39 Parameter)**: Mengelola `otp_required`, `session_ttl_hours`, `idle_timeout_minutes`, `invite_expiry_hours`, `doc_numbering_prefix`, `duta_auto_approve`, serta `inactive_reminder_daily_limit`.',
              '**6. Konfigurasi Watermark & Segel Dokumen Resmi (`/pusat-dokumen`, `/sistem`)**: Mengatur teks watermark, gambar logo watermark (`watermark_logo_path`), opasitas, ukuran font, dan posisi untuk seluruh surat/sertifikat terbitan.',
              '**7. Pengendalian Penomoran Dokumen & Audit Pembatalan**: Mengawasi antrean pengajuan `PGJ-YYYY-XXXX`, memantau `official_number_cancellations`, dan mencegah bentrokan nomor lintas tahun WIB.',
              '**8. Eksekusi `SUPER_ADMIN_DIRECT_OVERRIDE_TPA`**: Dalam keadaan mendesak ketika persetujuan dua pimpinan (TPA) belum terpenuhi, Super Admin dapat mengeksekusi langsung aksi kritikal dengan mengisi alasan audit minimal 8 karakter (`SUPER_ADMIN_DIRECT_OVERRIDE_TPA`).',
              '**9. Pencadangan WAL-Safe (`VACUUM INTO`) & Verifikasi SHA-256 (`/sistem`)**: Memicu pencadangan ZIP yang menyatukan DB WAL + `storage/private` + `manifest.json`, lalu mengunduh salinan *off-site*.',
              '**10. Pemulihan Sistem Darurat (*Restore*) dengan Pengaman Ganda**: Memvalidasi arsip ZIP + SHA-256 + SQLite `integrity_check` dan membiarkan sistem membuat *Pre-Restore Safety Snapshot* sebelum mengganti basis data secara atomik.',
              '**11. Pemantauan Kesehatan, Ruang Disk & Kesiapan Peluncuran (`/status-sistem`, `/kesiapan-peluncuran`)**: Memeriksa sisa disk (`statfs` agar tidak terkena `HTTP 507`), status WAL SQLite, ketersediaan Ghostscript/Poppler, dan kesiapan produksi.',
              '**12. Audit Log & Pelacakan Error (`system_errors`, `/audit-log`)**: Menginvestigasi lonjakan `401/403/429/500`, menelusuri `reference_id` (`ERR-...`) dari laporan pengguna, dan memeriksa log perubahan sensitif yang bersifat *append-only*.',
              '**13. Pusat Otomatisasi & Scheduler WIB (`/otomatisasi`)**: Memantau 19 *scheduled jobs* dan 14 *automation rules*, mengaktifkan/menonaktifkan job tertentu, dan memicu eksekusi manual saat dibutuhkan.',
              '**14. Pusat Sampah & Penghapusan Permanen Terfilter (`/sampah`)**: Memulihkan data yang terhapus lunak (*soft delete*) atau membersihkan entri kedaluwarsa secara massal dengan perlindungan anti kesalahan.',
              '**15. Pengendalian Mode Pemeliharaan (*Maintenance Mode*)**: Mengaktifkan pemeliharaan `HTTP 503` secara global maupun per target halaman spesifik (`maintenance_blocked_targets`) beserta jadwal dan kontak darurat, sembari tetap menjaga akses pemulihan `/superadmin-access`.',
              '**16. Manajemen API Gateway v1 & Anti-SSRF (`/pengaturan/integrasi`)**: Menerbitkan/merotasi API Key per aplikasi mitra web, menetapkan 14 scope granular dan `allowed_domains`, menguji koneksi webhook dengan proteksi anti-SSRF, serta mengaudit `api_usage_logs`.',
              '**17. Pengawasan Pusat Kendala 2-Arah (`/kendala`)**: Meninjau tiket masuk, menetapkan PIC penanganan per kategori, dan memastikan tiket ditutup lewat kesepakatan bersama (*mutual-close*).',
              '**18. Pengawasan Perlindungan Peserta & Whistleblowing (`/perlindungan`)**: Memastikan laporan rahasia ber-`conflict rerouting` ditangani tanpa kebocoran ke pihak terlapor dan pesan bukti `evidence_hold` tidak terhapus.',
              '**19. Pengelolaan Email Relay, 69 Templat & Pengingat Nonaktif**: Mengonfigurasi kesiapan SMTP relay, mengaudit kampanye email, serta memastikan rasio batasan harian email tetap sehat.',
              '**20. Kurasi Portal Mitra Eksternal (`/mitra-kelola`)**: Menyetujui atau menonaktifkan akun mitra eksternal (`dpbi_partner_sid`), mengawasi masa berlaku MoU (`mou_expiry_scan`), dan memvalidasi kolaborasi.',
              '**21. Tata Kelola CMS Portal Publik (`/pengaturan/cms`, `/studio-konten`, `/galeri-admin`)**: Mengaudit konten halaman publik, banner promosi, FAQ pusat bantuan, dan kebijakan privasi/ketentuan.',
            ],
          },
        ],
      },
      {
        id: 'bab-8-3',
        title: '8.3 Pagar Pengaman Aksi Berisiko Tinggi & Checklist Pra-Eksekusi',
        blocks: [
          {
            type: 'callout',
            kind: 'danger',
            title: 'Checklist Wajib Super Admin Sebelum Menjalankan Aksi Kritikal',
            text: '(1) Pastikan Anda sudah mengunduh/membuat **Backup WAL-Safe terbaru** di `/sistem` sebelum melakukan *Restore*, *Bulk Delete Permanen*, *Migrasi Skema*, atau *Penutupan Angkatan*; (2) Catat tujuan tindakan secara jelas (minimal 8 karakter untuk *Override TPA*); (3) Untuk rotasi API Key atau pencabutan sesi massal, koordinasikan jadwal ke tim operasional melalui pengumuman/saluran resmi; (4) Jangan pernah menempelkan nilai rahasia (`.env`, API Key mentah, password, token cookie) ke dalam tiket kendala, chat, maupun dokumentasi.',
          },
        ],
      },
    ],
  };

  const bab9: Chapter = {
    id: 'bab-9',
    number: 9,
    title: 'Panduan Koordinator Wilayah',
    subtitle: 'Operasional Pembinaan 38 Provinsi, Verifikasi Berkas & LKL Daerah, Laporan Bulanan Korwil, serta Batas Tegas Wewenang',
    sections: [
      {
        id: 'bab-9-1',
        title: '9.1 Lingkup Kerja & Tugas Rutin Koordinator Wilayah',
        blocks: [
          {
            type: 'p',
            text: 'Koordinator Wilayah (`koordinator_wilayah`) adalah ujung tombak pelaksanaan program DPBI di tingkat provinsi. Setiap akun Koordinator Wilayah diikat secara kriptografis dan logika basis data pada **satu `province_code`** (dari 38 provinsi Indonesia). Anda memegang lima tanggung jawab operasional utama:',
          },
          {
            type: 'ul',
            items: [
              '**Pengajuan & Pembinaan Duta Provinsi**: Mengajukan calon akun Duta daerah (`account_requests`), memeriksa dan memverifikasi kelengkapan berkas (`pasFoto`, `kartuPelajar`, `suratSekolah`, `izinWali`, `suratKesediaan`) pada `/personalia`.',
              '**Persetujuan Proposal Lokal Risiko Rendah**: Meninjau dan menyetujui proposal kegiatan Duta di provinsinya yang berkategori risiko rendah, tanpa identitas DPBI nasional, dan tanpa izin eksternal (`amr-3`).',
              '**Verifikasi LKL & Pengawasan Kepatuhan H+7**: Memeriksa foto, lokasi, dan rincian realisasi LKL Duta di provinsinya sebelum diteruskan atau diselesaikan.',
              '**Pelaporan Bulanan Koordinator (`/laporan-koordinator`)**: Menyusun laporan perkembangan provinsi secara berkala untuk dievaluasi oleh Pengurus Nasional Bidang Pengembangan Wilayah dan Sekretariat Nasional.',
              '**Moderasi Ruang Obrolan Provinsi (`room-prov-XX`) & Artikel Wilayah**: Memfasilitasi koordinasi di ruang obrolan provinsinya dan meninjau draf berita/kegiatan dari Duta daerah sebelum naik ke review Pengurus Nasional.',
            ],
          },
        ],
      },
      {
        id: 'bab-9-2',
        title: '9.2 Batas Tegas Kewenangan Koordinator Wilayah vs Super Admin',
        blocks: [
          {
            type: 'table',
            id: 'tbl-9-1',
            caption: 'Tabel 9.1 — Perbandingan Batas Kewenangan Koordinator Wilayah terhadap Super Admin',
            headers: ['Aspek Operasional', 'Koordinator Wilayah (`koordinator_wilayah`)', 'Super Admin (`super_admin`)'],
            rows: [
              ['Cakupan Wilayah Data', 'Hanya 1 provinsi sesuai `province_code` akun (`HTTP 403` jika mengakses provinsi lain).', 'Seluruh 38 provinsi dan tingkat nasional.'],
              ['Penentuan Peran Strategis & Akun Admin', 'Hanya mengajukan akun Duta wilayah; tidak dapat mengangkat Pengurus Nasional atau mengubah peran struktural.', 'Penuh: membuat, memutasi, membekukan, dan mendelegasikan peran (kecuali sesama `super_admin`).'],
              ['Persetujuan Proposal Risiko Tinggi / Identitas DPBI', 'Dapat meninjau awal, namun otoritas akhir otomatis dirutekan ke Pengurus Nasional.', 'Dapat meninjau atau melakukan *override* beralasan pada kondisi darurat.'],
              ['Dokumen Resmi Nasional & Sertifikat Massal', 'Mengelola surat wilayah/rekomendasi sesuai izin, namun penomoran SK/Sertifikat nasional dikelola Seknas/Pusat.', 'Penuh atas penomoran, watermark, pencabutan dokumen, dan sertifikat ZIP.'],
              ['Sistem, Backup, Restore, API Key & Maintenance', 'Tidak memiliki akses ke `/sistem`, `/otomatisasi`, `/audit-log`, maupun `/pengaturan/integrasi`.', 'Eksklusif sepenuhnya berada di tangan Super Admin.'],
            ],
          },
        ],
      },
    ],
  };

  const bab10: Chapter = {
    id: 'bab-10',
    number: 10,
    title: 'Panduan Duta & Alumni',
    subtitle: 'Hak dan Kewajiban Duta Pelajar Berbudaya, Etika Perlindungan Peserta, Jendela Akses Alumni 30 Hari, serta Ekspor Portofolio',
    sections: [
      {
        id: 'bab-10-1',
        title: '10.1 Panduan Operasional Duta Aktif (`role: duta`)',
        blocks: [
          {
            type: 'p',
            text: 'Sebagai pelaksana utama misi kebudayaan dan pendidikan pelajar, Duta aktif menjalankan tiga siklus inti di SATU DPBI: **melengkapi identitas dan dokumen syarat**, **merencanakan serta melaporkan kegiatan (Proposal → LKL)**, dan **berpartisipasi aktif secara tertib di ruang komunikasi wilayah**.',
          },
          {
            type: 'ul',
            items: [
              '**Kelengkapan Identitas & Verifikasi**: Segera setelah aktivasi `/aktivasi`, unggah seluruh 5 berkas wajib Duta (`pasFoto`, `kartuPelajar`, `suratSekolah`, `izinWali`, `suratKesediaan`) di `/profil`. Jika berkas ditolak atau diminta revisi, perbaiki segera sesuai catatan Korwil.',
              '**Kepatuhan Proposal & LKL**: Jangan melaksanakan kegiatan mengatasnamakan DPBI sebelum proposal disetujui di `/proposal`. Selesai kegiatan, wajib mengunggah LKL maksimal **H+7** di `/laporan-kegiatan` beserta foto dan bukti pelaksanaan.',
              '**Perlindungan Peserta (<18 Tahun)**: Setiap kegiatan yang dihadiri pelajar di bawah usia 18 tahun wajib memenuhi syarat **minimal 2 pendamping dewasa** serta melampirkan persetujuan orang tua/wali.',
              '**Etika Komunikasi Digital**: Gunakan ruang obrolan provinsi (`room-prov-XX`) dan kanal DM secara santun. Dilarang membagikan data pribadi pelajar lain ke ruang publik atau media sosial tanpa izin.',
            ],
          },
        ],
      },
      {
        id: 'bab-10-2',
        title: '10.2 Transisi Alumni, Jendela Akses 30 Hari & Ekspor Portofolio (`/alumni`)',
        blocks: [
          {
            type: 'p',
            text: 'Setelah masa bakti angkatan berakhir dan angkatan ditutup melalui mekanisme persetujuan resmi, akun Duta secara otomatis beralih menjadi peran `alumni`. Untuk menjaga keseimbangan antara hak apresiasi alumni dan keamanan data aktif pelajar baru, sistem menerapkan kebijakan **Jendela Akses Alumni 30 Hari**:',
          },
          {
            type: 'table',
            id: 'tbl-10-1',
            caption: 'Tabel 10.1 — Lini Masa Otomatis Jendela Akses Alumni 30 Hari (`alumni_retention_window`)',
            headers: ['Hari Sejak Transisi Alumni', 'Status Akun (`account_status`)', 'Pengingat & Kemampuan Akses Sistem'],
            rows: [
              ['Hari 1 s.d. Hari 22', '`aktif` (peran `alumni`)', 'Akses **baca-saja** pada riwayat pribadi, ruang `/alumni`, `/arsip`, dan unduh PDF sertifikat serta rekap portofolio kegiatan pribadi.'],
              ['Hari 23 (H-7 Berakhir)', '`aktif` (peran `alumni`)', 'Scheduler `alumni_retention_window` (01:00 WIB) mengirim notifikasi pengingat pertama untuk segera mengunduh seluruh sertifikat dan portofolio.'],
              ['Hari 27 (H-3 Berakhir)', '`aktif` (peran `alumni`)', 'Pengingat kedua dikirim melalui notifikasi internal dan antrean email resmi agar tidak melewatkan tenggat pengarsipan mandiri.'],
              ['Hari 30 (Hari Terakhir)', '`aktif` (peran `alumni`)', 'Peringatan terakhir sebelum penguncian otomatis jendela akses.'],
              ['Hari ke-31 dst.', '`arsip_terkunci`', 'Akses login dibekukan otomatis demi keamanan arsip lama. Portal publik `/verify/:id` tetap mengonfirmasi keaslian sertifikat alumni selamanya, dan Super Admin dapat membuka/memperpanjang akses sementara jika ada kebutuhan khusus.'],
            ],
          },
        ],
      },
    ],
  };

  return [bab6, bab7, bab8, bab9, bab10];
}
