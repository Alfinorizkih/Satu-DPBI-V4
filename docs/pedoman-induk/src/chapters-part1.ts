import type { AuditData, Chapter } from './book-types';

export function buildChaptersPart1(audit: AuditData): Chapter[] {
  const bab1: Chapter = {
    id: 'bab-1',
    number: 1,
    title: 'Pengenalan SATU DPBI',
    subtitle: 'Identitas Sistem, Filosofi Pengelolaan Organisasi, Empat Prinsip Desain, dan Pemisahan Ruang Publik serta Internal',
    sections: [
      {
        id: 'bab-1-1',
        title: '1.1 Apa Itu SATU DPBI dan Mengapa Dibangun',
        blocks: [
          {
            type: 'p',
            text: '**SATU DPBI** (*Sistem Administrasi Terpadu Duta Pelajar Berbudaya Indonesia*) adalah platform digital resmi yang dikembangkan dan dioperasikan untuk menyatukan seluruh siklus administrasi, tata kelola organisasi, pembinaan anggota, pelaporan kegiatan, penerbitan dokumen resmi bertanda tangan elektronik internal, komunikasi 38 provinsi, serta pemantauan dampak Duta Pelajar Berbudaya Indonesia dalam satu sistem terpusat.',
          },
          {
            type: 'p',
            text: 'Sebelum hadirnya sistem terpadu versi **4.13.0**, organisasi kepemudaan berskala nasional yang tersebar di **38 provinsi** kerap menghadapi empat persoalan struktural klasik: (1) tercecernya data anggota, riwayat angkatan, dan berkas persyaratan di berbagai formulir serta folder awan lepas; (2) ketidaksinkronan antara status keaktifan anggota di lapangan, akses ruang komunikasi, dan surat keputusan resmi; (3) lemahnya pengawasan berjenjang atas proposal kegiatan maupun laporan realisasi (LKL); serta (4) tingginya risiko kesalahan atau pemalsuan dokumen ketika penomoran surat, tanda tangan, dan verifikasi publik dilakukan secara manual.',
          },
          {
            type: 'p',
            text: 'SATU DPBI v4.13.0 menjawab seluruh persoalan tersebut melalui arsitektur basis data tunggal (`node:sqlite` mode WAL dengan **182 tabel** dan **41 migrasi teruji**), alur kerja (*workflow*) berjenjang yang diaudit otomatis oleh server, serta pemisahan peran berbasis izin (*Role-Based Access Control* — RBAC) untuk **8 peran internal** dan **Portal Mitra Eksternal terpisah**.',
          },
        ],
      },
      {
        id: 'bab-1-2',
        title: '1.2 Filosofi dan Empat Prinsip Desain Utama',
        blocks: [
          {
            type: 'p',
            text: 'Seluruh antarmuka (*Light/Dark Glassmorphism Design System*), alur persetujuan, dan mekanisme pelindungan data di dalam SATU DPBI dirancang mengikuti empat pilar rekayasa manusia dan keandalan sistem:',
          },
          {
            type: 'table',
            id: 'tbl-1-1',
            caption: 'Tabel 1.1 — Implementasi Empat Prinsip Desain Utama pada SATU DPBI v4.13.0',
            headers: ['Prinsip Desain', 'Makna Operasional', 'Bukti Implementasi Aktual di SATU DPBI'],
            rows: [
              [
                '**Easy to Understand** (Mudah Dipahami)',
                'Pengguna awam, pelajar Duta, Koordinator Wilayah, maupun pimpinan dapat langsung memahami status, wewenang, dan langkah berikutnya tanpa membaca kode program.',
                'Bahasa Indonesia baku di seluruh menu (`src/lib/navigation.ts`), pembedaan jelas lencana status akun/keanggotaan/dokumen, pusat bantuan terpadu (`/bantuan`), serta pesan kesalahan ramah dengan kode referensi `ERR-...` tanpa *stack trace* teknis.',
              ],
              [
                '**Easy to Navigate** (Mudah Dinavigasi)',
                'Struktur navigasi adaptif hanya menampilkan modul yang relevan bagi peran dan ruang lingkup pengguna, sehingga mengurangi kebingungan kognitif.',
                'Bilah sisi dinamis sesuai izin RBAC, *deep-link* langsung dari notifikasi (`target_path`), pencarian cepat direktori/dokumen, serta pemisahan jelas antara Portal Publik (`/`) dan Portal Kerja Internal (`/beranda`, `/dashboard`).',
              ],
              [
                '**Difficult to Misuse** (Sulit Disalahgunakan)',
                'Kesalahan fatal, konflik kepentingan, atau pelanggaran kewenangan dicegah secara struktural di sisi *server* sebelum data berubah.',
                'Blokir tegas *self-approval* (`HTTP 403`), Persetujuan Dua Pimpinan (TPA) untuk aksi kritikal, isolasi provinsi otomatis pada Koordinator Wilayah, isolasi kohort Non-Duta, validasi berkas berbasis *magic bytes*, serta proteksi anti-SSRF pada uji API.',
              ],
              [
                '**Easy to Recover** (Mudah Dipulihkan)',
                'Jika terjadi kesalahan input, gangguan sesi, atau kedaruratan data, sistem menyediakan jaring pengaman yang teraudit dan dapat dikembalikan dengan aman.',
                'Pusat Sampah (*soft delete*) di `/sampah`, penyimpanan sementara draf LKL secara luring (*offline queue*), *Pre-Restore Safety Snapshot* sebelum pemulihan database, arsip backup ZIP + manifest SHA-256, dan jalur darurat Mode Pemeliharaan (`/superadmin-access`).',
              ],
            ],
          },
        ],
      },
      {
        id: 'bab-1-3',
        title: '1.3 Pemisahan Portal Publik dan Portal Internal',
        blocks: [
          {
            type: 'p',
            text: 'Salah satu fondasi arsitektur terpenting SATU DPBI adalah pemisahan tegas antara **Portal Publik** (dapat diakses masyarakat luas, sekolah, orang tua, mitra calon, dan verifikator dokumen) dan **Portal Kerja Internal** (hanya dapat diakses oleh personel berakun terautentikasi melalui sesi cookie `satu_dpbi_sid`).',
          },
          {
            type: 'ul',
            items: [
              '**Portal Publik (`/` s.d. `/mitra`)**: Menyajikan profil organisasi (`/tentang`), direktori publik bebas-PII (`/direktori`), sebaran 38 provinsi (`/wilayah`), katalog program unggulan (`/program`), redaksi berita/artikel/opini/galeri, formulir pendaftaran dinamis (`/formulir/:id`), pustaka dokumen & SOP publik (`/pustaka-dokumen`, `/pustaka-sop`), serta portal verifikasi keaslian dokumen resmi & QR (`/verify`).',
              '**Portal Kerja Internal (`/beranda`, `/dashboard`, dan modul operasional)**: Mengelola seluruh transaksi sensitif—mulai dari data pribadi pelajar, pengajuan proposal dan LKL, ruang obrolan 38 provinsi, persuratan, persetujuan berjenjang, hingga manajemen cadangan (*backup*) dan kunci API.',
              '**Portal Kemitraan Terpisah (`/mitra` dengan sesi `dpbi_partner_sid`)**: Menyediakan ruang kolaborasi bagi mitra eksternal tervalidasi tanpa mencampurkannya ke dalam basis pengguna RBAC internal maupun kuota Duta angkatan.',
            ],
          },
          {
            type: 'callout',
            kind: 'info',
            title: 'Catatan Pelindungan Informasi Pribadi (Zero PII Publik)',
            text: 'Seluruh endpoint API publik (`/api/public/*` dan `/api/v1/*` baca publik) dilarang keras mengekspos nomor induk siswa/kependudukan, nomor telepon pribadi, alamat rumah lengkap, email pribadi anggota, sandi ter-hash, maupun token sesi.',
          },
        ],
      },
    ],
  };

  const bab2: Chapter = {
    id: 'bab-2',
    number: 2,
    title: 'Ekosistem Organisasi DPBI',
    subtitle: 'Tata Kelola Kelembagaan, Hubungan Yayasan, Struktur 6 Bidang Nasional, Jaringan 38 Provinsi, dan Isolasi Kohort Non-Duta',
    sections: [
      {
        id: 'bab-2-1',
        title: '2.1 Status Kelembagaan dan Naungan Yayasan',
        blocks: [
          {
            type: 'p',
            text: 'Duta Pelajar Berbudaya Indonesia (**DPBI**) berjalan sebagai organisasi pembinaan pelajar berkarakter dan berbudaya yang memiliki tata kelola terstruktur dari tingkat pembinaan yayasan, pimpinan pendiri, pengurus pusat, sekretariat nasional, hingga jaringan koordinator dan duta di seluruh **38 provinsi Indonesia**.',
          },
          {
            type: 'callout',
            kind: 'audit',
            title: 'Klarifikasi Hasil Audit Kode Sumber mengenai Istilah YASSPI',
            text: 'Dalam tata kelola kelembagaan DPBI, organisasi berada di bawah naungan yayasan pengampu (yang dalam referensi dokumen kelembagaan disebut **YASSPI**). Namun, berdasarkan pemeriksaan faktual penuh atas seluruh kode sumber (`server/`, `src/`, `database/`) pada versi **4.13.0**, singkatan literal `YASSPI` **BELUM TERIMPLEMENTASI** sebagai entitas atau tabel khusus di skema database maupun variabel lingkungan. Di dalam database (`server/seed.ts`, `organization_units`) dan halaman Tentang (`PublicAboutPage.tsx`), peran pembinaan yayasan dicatat secara generik dengan label `Dewan Pembina Yayasan` dan `Ketua Yayasan & Super Admin`. Pengelola sistem wajib memahami keselarasan antara konteks yayasan YASSPI secara hukum organisasi dengan penamaan generiknya di aplikasi.',
          },
        ],
      },
      {
        id: 'bab-2-2',
        title: '2.2 Struktur Organisasi dan 10 Unit Kerja Resmi',
        blocks: [
          {
            type: 'p',
            text: 'Pada tingkat basis data (`organization_units`) dan konfigurasi RBAC (`src/lib/rbac.ts`), ekosistem kepengurusan DPBI dibagi menjadi **10 unit organisasi** serta **6 Bidang Pengurus Nasional Resmi (`OFFICIAL_BIDANGS`)** yang menopang operasional harian.',
          },
          {
            type: 'diagram',
            id: 'fig-1',
            caption: 'Diagram 1 — Bagan Struktur Organisasi DPBI & Pemetaan Kewenangan Aktual v4.13.0',
            file: '01-struktur-organisasi-dpbi.svg',
          },
          {
            type: 'table',
            id: 'tbl-2-1',
            caption: 'Tabel 2.1 — Daftar Unit Organisasi Resmi (`organization_units`) dan Bidang Nasional (`OFFICIAL_BIDANGS`)',
            headers: ['Kode Unit / Bidang', 'Nama Resmi di Sistem', 'Tipe & Peran Organisasi'],
            rows: [
              ['`founder`', 'Founder Duta Pelajar Berbudaya Indonesia', 'Unit Kepemimpinan Pendiri — arah strategis dan pengawasan nilai historis gerakan.'],
              ['`co_founder`', 'Co-Founder Duta Pelajar Berbudaya Indonesia', 'Unit Kepemimpinan Pendiri — pendamping strategis arah nasional & pengawasan.'],
              ['`pengurus_nasional`', 'Pengurus Nasional', 'Kepengurusan eksekutif pusat yang membawahi 6 bidang operasional nasional.'],
              ['`sekretariat_nasional`', 'Sekretariat Nasional', 'Administrasi pusat, verifikasi berkas, penomoran surat, sertifikat massal, dan kelengkapan angkatan.'],
              ['`wilayah_provinsi`', 'Koordinator & Pengurus Wilayah (38 Provinsi)', 'Pelaksana pembinaan daerah yang dibatasi tegas pada satu provinsi penugasan.'],
              ['`bidang_administrasi` / `01`', 'Bidang Administrasi & Organisasi', 'Bidang resmi #1 Pengurus Nasional (tata kelola internal, SDM, persuratan, persetujuan keorganisasian).'],
              ['`bidang_program` / `02`', 'Bidang Program & Operasional', 'Bidang resmi #2 Pengurus Nasional (program unggulan, proposal operasional, LKL nasional).'],
              ['`bidang_wilayah` / `03`', 'Bidang Pengembangan Wilayah', 'Bidang resmi #3 Pengurus Nasional (pembinaan 38 provinsi dan koordinasi Korwil).'],
              ['`bidang_kebudayaan` / `04`', 'Bidang Pendidikan & Kebudayaan', 'Bidang resmi #4 Pengurus Nasional (kurikulum pembinaan, aksi edukasi, dan pelestarian budaya).'],
              ['`bidang_kemitraan` / `05`', 'Bidang Hubungan & Kemitraan', 'Bidang resmi #5 Pengurus Nasional (kurasi mitra eksternal, MoU, sponsor, dan izin eksternal).'],
              ['`bidang_media_ti` / `06`', 'Bidang Media, Publikasi & Teknologi', 'Bidang resmi #6 Pengurus Nasional (redaksi berita/artikel/opini, galeri, publikasi digital, dan dukungan sistem).'],
            ],
          },
        ],
      },
      {
        id: 'bab-2-3',
        title: '2.3 Perbedaan Jabatan Organisasi vs Kewenangan Aplikasi',
        blocks: [
          {
            type: 'p',
            text: 'Kesalahan paling sering dalam tata kelola sistem adalah menyamakan *jabatan kehormatan atau struktur organisasi* dengan *hak akses teknis (RoleCode)*. Di SATU DPBI v4.13.0, `Founder`, `Co-Founder`, maupun istilah umum `Admin` **tidak berdiri sebagai nilai `RoleCode` tersendiri** pada `src/lib/rbac.ts`. Sistem hanya mengenal **8 `RoleCode` internal resmi**.',
          },
          {
            type: 'table',
            id: 'tbl-2-2',
            caption: 'Tabel 2.2 — Peta Jabatan Organisasi terhadap Peran Teknis Aplikasi (`RoleCode`)',
            headers: ['Jabatan / Sebutan Organisasi', 'Kedudukan di Struktur (`organization_units`)', 'Pemetaan ke `RoleCode` Teknis (`users.role`)', 'Keterangan & Batas Teknis'],
            rows: [
              ['Dewan Pembina / Penanggung Jawab Yayasan', 'Pembina Kelembagaan', '`penanggung_jawab` atau `super_admin`', 'Memiliki akses audit menyeluruh, *whistleblowing conflict rerouting*, dan persetujuan tingkat puncak.'],
              ['Founder & Co-Founder DPBI', '`founder`, `co_founder`', '`super_admin` atau `penanggung_jawab`', 'Tercatat eksplisit pada unit organisasi & riwayat jabatan personalia; otoritas sistem mengikuti akun yang melekat.'],
              ['Super Admin & Wakil Super Admin', 'Pengelola Teknis Tertinggi', '`super_admin`, `wakil_super_admin`', 'Hanya `super_admin` yang memiliki izin penuh `sistem:*`, manajemen API Key, dan *override* TPA beralasan.'],
              ['Administrator Harian / Staf Admin', 'Operasional Kesekretariatan', '`sekretariat_nasional` atau `wakil_super_admin`', 'Istilah generik "Admin" tidak ada sebagai kode peran; dipetakan sesuai mandat tugasnya.'],
              ['Pengurus Nasional (6 Bidang)', '`pengurus_nasional` + `bidang`', '`pengurus_nasional`', 'Wajib memiliki nilai `bidang` dari `OFFICIAL_BIDANGS`; menyaring antrean persetujuan sesuai bidang (`?bidangOnly=1`).'],
              ['Koordinator Wilayah (38 Provinsi)', '`wilayah_provinsi`', '`koordinator_wilayah`', 'Terikat ketat pada `province_code` wilayah kerjanya; terisolasi dari provinsi lain.'],
              ['Duta Pelajar Berbudaya', 'Anggota Kohort Angkatan', '`duta`', 'Terhubung ke satu `batch_id` aktif; masa bakti baku 4 bulan (*configurable* per angkatan).'],
              ['Alumni Duta', 'Purna Tugas Kohort', '`alumni`', 'Akses baca & ekspor portofolio selama **30 hari** sejak selesai masa tugas (`alumni_access_expires_at`).'],
            ],
          },
        ],
      },
      {
        id: 'bab-2-4',
        title: '2.4 Pemisahan Domisili vs Penugasan, Masa Tugas, dan Isolasi Kohort Non-Duta',
        blocks: [
          {
            type: 'h3',
            text: 'A. Provinsi Domisili vs Provinsi Penugasan (`province_code` vs `assignment_province_code`)',
          },
          {
            type: 'p',
            text: 'Tabel `personnel` memiliki 64 kolom termasuk pemisahan antara alamat/provinsi asal domisili pelajar atau pengurus (`origin_province_code` / domisili) dengan provinsi tempat ia bertugas aktif (`province_code` dan `assignment_province_code`). Kebijakan isolasi akses Koordinator Wilayah dan ruang obrolan 38 provinsi (`room-prov-XX`) selalu mengacu pada **provinsi penugasan aktif**, sehingga ketika seorang anggota pindah tugas antarprovinsi, hak akses ruang obrolan dan pengawasannya ikut berpindah secara atomik via `syncUserAndPersonnelOnRoleOrStatusChange()`.',
          },
          {
            type: 'h3',
            text: 'B. Siklus Masa Tugas Angkatan',
          },
          {
            type: 'p',
            text: 'Setiap angkatan (*batch*) di tabel `batches` memiliki tanggal mulai (`term_starts_at`), tanggal selesai (`term_ends_at`), dan kuota per provinsi. Secara desain tata kelola DPBI, masa tugas aktif satu angkatan Duta berlangsung selama **4 bulan** (atau rentang tanggal khusus yang ditetapkan saat pembukaan/pembaruan angkatan oleh Super Admin / Sekretariat Nasional).',
          },
          {
            type: 'h3',
            text: 'C. Aturan Ketat Isolasi Kohort Non-Duta (`v4.13.0`)',
          },
          {
            type: 'p',
            text: 'Pada versi **4.13.0**, SATU DPBI menerapkan aturan isolasi mutlak antara **Kohort Duta** dan **Staf Struktural Non-Duta / Mitra**. Seluruh peran struktural (`super_admin`, `wakil_super_admin`, `penanggung_jawab`, `pengurus_nasional`, `sekretariat_nasional`, `koordinator_wilayah`) serta `partner_accounts` **wajib** memiliki `users.batch_id = NULL` dan `personnel.batch_id = ""`. Dampaknya:',
          },
          {
            type: 'ul',
            items: [
              'Pejabat struktural dan mitra **tidak pernah dihitung** ke dalam kuota jumlah Duta pada tiap angkatan maupun rekap `/api/batches`.',
              'Pada halaman Manajemen Angkatan (`/angkatan`), staf struktural dan non-duta ditampilkan dalam tab terpisah (**Staf Struktural / Non-Duta**), bukan di daftar peserta Duta angkatan.',
              'Endpoint API publik & integrasi (`/api/v1/*`) juga menjaga pemisahan ini agar statistik publik jumlah Duta aktif tetap akurat.',
            ],
          },
        ],
      },
    ],
  };

  const bab3: Chapter = {
    id: 'bab-3',
    number: 3,
    title: 'Akar Mekanisme DPBI (Dari Pendaftaran hingga Alumni)',
    subtitle: 'Alur 15 Tahap Siklus Hidup Duta, Definisi Status Keanggotaan dan Akun, serta Pemisahan Tiga Dimensi Status',
    sections: [
      {
        id: 'bab-3-1',
        title: '3.1 Diagram 15 Tahap Siklus Hidup Duta Pelajar Berbudaya Indonesia',
        blocks: [
          {
            type: 'p',
            text: 'Seluruh perjalanan seorang pelajar—dari calon peserta hingga purna tugas sebagai alumni—dikendalikan oleh aturan status dan transisi atomik di *backend*. Diagram 2 di bawah memetakan alur utuh ke-15 tahap tersebut beserta pembatas keamanan tiga dimensi status.',
          },
          {
            type: 'diagram',
            id: 'fig-2',
            caption: 'Diagram 2 — Siklus Hidup Duta Pelajar Berbudaya Indonesia (15 Tahap) & Pemisahan 3 Dimensi Status',
            file: '02-siklus-hidup-duta.svg',
          },
        ],
      },
      {
        id: 'bab-3-2',
        title: '3.2 Rincian Operasional Setiap Tahap (1 s.d. 15)',
        blocks: [
          {
            type: 'ol',
            items: [
              '**Tahap 1–3 — Pendaftaran, Seleksi & Penetapan Awal**: Calon peserta mengisi formulir publik (`/formulir/:id`), diajukan oleh Koordinator Wilayah lewat pengajuan akun (`account_requests`), atau diimpor secara massal melalui Excel/CSV (`/personalia/import`). Data awal divalidasi format serta bebas duplikasi email.',
              '**Tahap 4–5 — Pengumuman Lolos & Aktivasi Akun Sekali Pakai**: Setelah disetujui Sekretariat Nasional/Super Admin, sistem menerbitkan token aktivasi undangan berjangka waktu (`invite_expiry_hours`, default sistem). Calon Duta membuka `/aktivasi`, menetapkan kata sandi kuat (`scrypt`), dan sistem menyatukan tautan `users` ↔ `personnel` serta mengubah status akun menjadi `aktif`.',
              '**Tahap 6–7 — Penerbitan Kode Anggota CSPRNG & Penempatan Angkatan**: Sistem membangkitkan kode unik acak aman kriptografis berformat `DPBI-YYYY-XXXXXXXX` (`member_number`), menetapkan `batch_id` aktif dan `province_code`, serta memasukkan akun secara otomatis ke ruang obrolan provinsi `room-prov-XX`.',
              '**Tahap 8 — Pembekalan & Verifikasi Berkas Wajib**: Anggota melengkapi dokumen persyaratan perannya (`role_document_requirements`, seperti Pas Foto, Kartu Pelajar, Surat Rekomendasi Sekolah, Surat Izin Orang Tua/Wali, dan Surat Kesediaan Mengabdi) lewat unggahan lokal privat atau tautan Google Drive. Status awal dokumen adalah `menunggu_verifikasi` dan diperiksa oleh Korwil atau Sekretariat Nasional.',
              '**Tahap 9–10 — Pengajuan Proposal, Pelaksanaan Kegiatan & LKL**: Duta aktif mengajukan Proposal Kegiatan (`/proposal/baru`) yang dirutekan oleh `resolveProposalApprover()` menurut tingkat risiko, penggunaan identitas DPBI, dan izin eksternal. Bila disetujui, status kegiatan masuk ke `flagship_programs` aktif. Selesai pelaksanaan daring/luring, Duta wajib menyusun **Laporan Kegiatan Lapangan (LKL)** beserta bukti foto, berkas, dan koordinat GPS (termasuk antrean luring PWA bila sinyal terputus).',
              '**Tahap 11–12 — Verifikasi LKL, Penilaian & Penerbitan SK/Surat Tugas**: Korwil atau Pengurus Nasional memeriksa LKL (dengan pengingat otomatis H+1 s.d. H+7 WIB jika terlambat). Untuk kegiatan resmi, Pusat Dokumen menerbitkan SK atau Surat Tugas dengan penomoran WIB dan TTE Internal bersegel QR.',
              '**Tahap 13 — Sertifikasi & Hak Manfaat**: Apabila masa bakti atau proyek memenuhi syarat, Sekretariat Nasional/Pimpinan menerbitkan sertifikat resmi tunggal maupun massal ZIP (`recipient_personnel_id`), yang otomatis masuk ke riwayat profil Duta dan dapat diverifikasi publik di `/verify/:id`.',
              '**Tahap 14 — Penyesuaian Status (Cuti, Nonaktif, Ditangguhkan, atau Mutasi Wilayah)**: Selama bertugas, status dapat berubah sesuai kondisi lapangan dengan persetujuan berjenjang (`approval_history`) dan audit log penuh.',
              '**Tahap 15 — Transisi Alumni dengan Jendela Akses 30 Hari**: Ketika angkatan ditutup atau status dimutasi ke `alumni`, server mengisi kolom `alumni_access_expires_at = sekarang + 30 hari`. Pekerjaan otomatis `alumni_retention_window` (01:00 WIB) mengirimkan pengingat pada H-7, H-3, dan Hari Terakhir agar alumni mengunduh arsip dan sertifikatnya di `/alumni`. Pada hari ke-31, akun otomatis beralih menjadi `arsip_terkunci` (namun dapat diperpanjang sementara oleh Super Admin bila diperlukan).',
            ],
          },
        ],
      },
      {
        id: 'bab-3-3',
        title: '3.3 Definisi Status & Pemisahan Tiga Dimensi Status',
        blocks: [
          {
            type: 'p',
            text: 'SATU DPBI memisahkan secara tegas **tiga dimensi status** agar persoalan administratif (misalnya KTP/Kartu Pelajar belum diverifikasi) tidak mematikan akun pengguna, dan sebaliknya penangguhan login keamanan tidak serta-merta menghapus riwayat keanggotaan historis:',
          },
          {
            type: 'table',
            id: 'tbl-3-1',
            caption: 'Tabel 3.1 — Pemisahan Tiga Dimensi Status pada Basis Data SATU DPBI v4.13.0',
            headers: ['Dimensi Status', 'Kolom Basis Data', 'Nilai Status yang Berlaku', 'Dampak Sistem'],
            rows: [
              ['1. **Status Akun (Akses Login)**', '`users.account_status`', '`menunggu_persetujuan`, `aktif`, `ditangguhkan`, `arsip_terkunci`', 'Mengendalikan boleh/tidaknya login, verifikasi sesi `satu_dpbi_sid`, dan mode baca-saja Alumni.'],
              ['2. **Status Keanggotaan (Organisasi)**', '`personnel.personnel_status` & `role_code`', '`aktif`, `cuti`, `nonaktif`, `alumni`, `diberhentikan` / `ditangguhkan`', 'Menentukan keikutsertaan dalam program, kuota angkatan, keanggotaan ruang obrolan provinsi, dan hak penerima dokumen resmi.'],
              ['3. **Status Verifikasi Dokumen**', '`personnel_documents.verification_status`', '`menunggu_verifikasi`, `sah`, `revisi`, `ditolak`', 'Mengukur kelengkapan berkas syarat personel (`profile_completeness`). Status `revisi`/`ditolak` mewajibkan catatan peninjau minimal 4 huruf.'],
            ],
          },
        ],
      },
    ],
  };

  const bab4: Chapter = {
    id: 'bab-4',
    number: 4,
    title: 'Arsitektur Sistem SATU DPBI',
    subtitle: 'Tumpukan Teknologi, Topologi Server & Klien PWA, Siklus Hidup Permintaan HTTP, serta Mekanisme Penjadwalan Terpusat',
    sections: [
      {
        id: 'bab-4-1',
        title: '4.1 Tumpukan Teknologi & Topologi Runtime Aktual (v4.13.0)',
        blocks: [
          {
            type: 'p',
            text: 'SATU DPBI dibangun dengan arsitektur **Single-Repository Full-Stack TypeScript** yang dapat dikompilasi menjadi aplikasi monolit (`server.js` melayani API sekaligus aset statis `dist/` untuk cPanel Passenger/VPS) maupun topologi terpisah (*Split Topology*: Frontend SPA di Vercel CDN yang memanggil API Backend VPS melalui CORS ter-whitelist).',
          },
          {
            type: 'diagram',
            id: 'fig-4',
            caption: 'Diagram 4 — Arsitektur Teknologi & Topologi Runtime SATU DPBI v4.13.0',
            file: '04-arsitektur-satu-dpbi.svg',
          },
          {
            type: 'table',
            id: 'tbl-4-1',
            caption: 'Tabel 4.1 — Spesifikasi Tumpukan Teknologi Terverifikasi di `package.json`',
            headers: ['Lapisan', 'Teknologi & Versi', 'Fungsi Utama di SATU DPBI'],
            rows: [
              ['Frontend Core', 'React 19.0.1, TypeScript, Vite 8.3.0', 'Antarmuka SPA cepat berbasis `React.lazy()` *code-splitting* dan pemetaan rute di `src/lib/routes.ts`.'],
              ['Design & Visual', 'Tailwind CSS v4.3.3, Lucide React, Motion 12, Recharts 3.10', 'Sistem desain *White & Dark Glassmorphism*, animasi transisi terukur, dan grafik analitik dampak.'],
              ['PWA & Media Klien', 'Service Worker (`public/sw.js`), `jsqr` 1.4, `jspdf` 4.2, GeoJSON', 'Antrean LKL luring saat jaringan lemah, pemindai kamera QR `/verify`, mesin cetak A4, peta 38 provinsi + 517 kab/kota.'],
              ['Backend Runtime', 'Node.js >= 22, Express 4.21, `esbuild` 0.28, `tsx` 4.21', '755 endpoint HTTP tersebar di `server.ts` + 17 berkas router modular; kompilasi bundel `server.js` ramah Passenger.'],
              ['Basis Data Utama', '`node:sqlite` bawaan Node.js 22+ (Mode WAL)', '182 tabel operasional, 41 migrasi idempoten saat startup, `foreign_keys = ON`, transaksi atomik & `VACUUM INTO`.'],
              ['Dokumen, Gambar & Email', '`pdf-lib`, `jszip`, `exceljs`, `qrcode`, `sharp`, `nodemailer`', 'Generasi sertifikat/surat PDF + watermark QR, bundling ZIP, ekspor/impor XLSX, dan antrean email 69 templat HTML.'],
            ],
          },
        ],
      },
      {
        id: 'bab-4-2',
        title: '4.2 Siklus Perjalanan Permintaan (Request Lifecycle)',
        blocks: [
          {
            type: 'p',
            text: 'Setiap klik pengguna pada antarmuka React selalu melewati **5 gerbang pengamanan berurutan** sebelum satu baris data pun ditulis ke basis data. Prinsip ini memastikan aturan keamanan tidak pernah bergantung pada validasi antarmuka klien semata (*Zero Trust UI*).',
          },
          {
            type: 'diagram',
            id: 'fig-5',
            caption: 'Diagram 5 — Siklus Perjalanan Satu Permintaan Pengguna (Request Lifecycle)',
            file: '05-hubungan-frontend-backend-db.svg',
          },
        ],
      },
    ],
  };

  const bab5: Chapter = {
    id: 'bab-5',
    number: 5,
    title: 'Peta Seluruh Modul & Fitur SATU DPBI',
    subtitle: 'Inventaris Fungsional Lengkap Portal Publik, Operasional Wilayah & Pusat, Administrasi Dokumen, Komunikasi, serta Kontrol Sistem',
    sections: [
      {
        id: 'bab-5-1',
        title: '5.1 Tampilan Antarmuka Portal Publik & Beranda Internal',
        blocks: [
          {
            type: 'p',
            text: 'Portal Publik SATU DPBI dirancang dengan bahasa visual Glassmorphism berlatar putih bersih pada Mode Terang dan hitam elegan pada Mode Gelap, menghadirkan akses cepat menuju Direktori Nasional, Program Unggulan, 38 Wilayah, Publikasi Redaksi, Portal Kemitraan, serta Verifikasi Dokumen Resmi.',
          },
          {
            type: 'screenshot',
            id: 'scr-01',
            caption: 'Gambar Screenshot 1 — Portal Publik Beranda Utama SATU DPBI v4.13.0 (`/`) dalam Mode Terang',
            file: '01-portal-publik.png',
          },
          {
            type: 'screenshot',
            id: 'scr-04',
            caption: 'Gambar Screenshot 4 — Beranda Portal Kerja Internal (`/beranda`) Pasca-Login dengan Navigasi Sesuai Peran',
            file: '04-beranda-internal.png',
          },
        ],
      },
      {
        id: 'bab-5-2',
        title: '5.2 Daftar Lengkap Modul Aplikasi dan Rute Aksesnya',
        blocks: [
          {
            type: 'p',
            text: 'Tabel berikut merangkum seluruh modul utama yang aktif di versi **4.13.0** beserta jalur URL kanonik dan perannya dalam organisasi:',
          },
          {
            type: 'table',
            id: 'tbl-5-1',
            caption: 'Tabel 5.1 — Peta Modul Fungsional Lengkap SATU DPBI v4.13.0',
            compact: true,
            headers: ['Kelompok Modul', 'Nama Modul & Rute Utama', 'Ringkasan Fungsi & Pengguna Utama'],
            rows: [
              ['Portal Publik & Identitas', 'Beranda Publik (`/`), Tentang (`/tentang`), Direktori (`/direktori`), Wilayah (`/wilayah`), Program (`/program`)', 'Menampilkan profil kelembagaan DPBI, direktori pengurus/duta bebas-PII, capaian wilayah, dan peta sebaran nasional.'],
              ['Verifikasi & Pustaka Publik', 'Portal Verifikasi (`/verify`, `/verify/:id`), Pustaka Dokumen (`/pustaka-dokumen`), Pustaka SOP (`/pustaka-sop`)', 'Validasi keaslian SK/Sertifikat/Surat melalui QR, kode surat, atau unggah PDF/DOCX + akses dokumen publik terkurasi.'],
              ['Ringkasan & Analitik', 'Beranda (`/beranda`), Dashboard (`/dashboard`), Analitik (`/analitik`), Aktivitas Saya (`/aktivitas-saya`)', 'Pusat komando KPI nasional, realisasi proposal & LKL, tren pertumbuhan, serta ringkasan tugas harian pengguna.'],
              ['SDM & Struktur Organisasi', 'Personalia (`/personalia`), Organisasi (`/organisasi`), Pengurus Wilayah (`/pengurus-wilayah`), Profil (`/profil`)', 'Pengelolaan profil 64 kolom, kode anggota CSPRNG, impor Excel/Drive, verifikasi berkas pribadi, 6 bidang & delegasi.'],
              ['Wilayah & Kohort', 'Wilayah 38 Provinsi (`/wilayah`), Angkatan (`/angkatan`), Alumni (`/alumni`)', 'Peta GeoJSON 38 provinsi + 517 kab/kota, kop surat provinsi, siklus masa tugas 4 bulan, isolasi Non-Duta, & jendela alumni 30 hari.'],
              ['Operasional Program', 'Program Unggulan (`/program`), Proposal (`/proposal`), LKL (`/laporan-kegiatan`), Laporan Korwil (`/laporan-koordinator`), Tugas (`/tugas`)', 'Pengajuan proposal berjenjang, aktivasi program otomatis, pelaporan LKL daring/luring ber-GPS, laporan bulanan Korwil, dan manajemen tugas.'],
              ['Persetujuan & Dokumen', 'Pusat Persetujuan (`/persetujuan`), Pusat Dokumen & TTE (`/pusat-dokumen`), Persuratan (`/persuratan`), Pustaka (`/dokumen`)', 'Antrean persetujuan SLA & TPA, penomoran WIB atomik, 13 jenis dokumen, 4 jenis sertifikat massal ZIP, watermark, TTE QR, & arsip surat masuk/keluar.'],
              ['Komunikasi & Redaksi', 'Obrolan (`/obrolan`), Pengumuman (`/pengumuman`), Pusat Email (`/email`), Studio Konten (`/studio-konten`), Galeri (`/galeri-admin`), Form Builder (`/formulir-builder`)', 'Ruang 38 provinsi otomatis + DM terisolasi, ticker pengumuman terjadwal, 69 templat email HTML, redaksi berita/artikel/opini, & formulir publik dinamis.'],
              ['Kemitraan & Layanan', 'Portal Mitra (`/mitra`, `/mitra-kelola`), Pusat Bantuan (`/bantuan`), Pusat Kendala (`/kendala`), Kalender (`/kalender`)', 'Kolaborasi mitra eksternal bersesi terpisah, panduan bantuan, tiket kendala dua arah, serta kalender agenda terjadwal.'],
              ['Tata Kelola & Keamanan', 'Perlindungan (`/perlindungan`), Evaluasi (`/evaluasi`), Arsip (`/arsip`), Kontrol Sistem (`/sistem`, `/audit-log`, `/status-sistem`, `/otomatisasi`, `/sampah`), Pengaturan (`/pengaturan/*`, `/pengaturan/integrasi`)', 'Risk assessment <18 tahun & whistleblowing, audit log abadi, backup WAL-safe, scheduler 19 job + 14 rule, pusat sampah, RBAC, CMS, & API Gateway v1.'],
            ],
          },
        ],
      },
    ],
  };

  return [bab1, bab2, bab3, bab4, bab5];
}
