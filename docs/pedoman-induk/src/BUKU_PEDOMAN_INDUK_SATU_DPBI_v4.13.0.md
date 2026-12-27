# BUKU PEDOMAN INDUK SATU DPBI
*Panduan Sistem, Tata Kelola, Mekanisme Organisasi, Administrasi Digital, dan Pengoperasian Sistem Administrasi Terpadu Duta Pelajar Berbudaya Indonesia.*

- **Versi Aplikasi Acuan:** 4.13.0
- **Tanggal Penyusunan:** 27 Desember 2026
- **Status Dokumen:** Pedoman Induk Internal
- **Alamat Aplikasi:** https://satu.dutapelajarberbudaya.web.id
- **Repository:** https://github.com/Alfinorizkih/Satu-DPBI-V4

---

## BAB 1 — Pengenalan SATU DPBI
*Identitas Sistem, Filosofi Pengelolaan Organisasi, Empat Prinsip Desain, dan Pemisahan Ruang Publik serta Internal*

### 1.1 Apa Itu SATU DPBI dan Mengapa Dibangun

**SATU DPBI** (*Sistem Administrasi Terpadu Duta Pelajar Berbudaya Indonesia*) adalah platform digital resmi yang dikembangkan dan dioperasikan untuk menyatukan seluruh siklus administrasi, tata kelola organisasi, pembinaan anggota, pelaporan kegiatan, penerbitan dokumen resmi bertanda tangan elektronik internal, komunikasi 38 provinsi, serta pemantauan dampak Duta Pelajar Berbudaya Indonesia dalam satu sistem terpusat.

Sebelum hadirnya sistem terpadu versi **4.13.0**, organisasi kepemudaan berskala nasional yang tersebar di **38 provinsi** kerap menghadapi empat persoalan struktural klasik: (1) tercecernya data anggota, riwayat angkatan, dan berkas persyaratan di berbagai formulir serta folder awan lepas; (2) ketidaksinkronan antara status keaktifan anggota di lapangan, akses ruang komunikasi, dan surat keputusan resmi; (3) lemahnya pengawasan berjenjang atas proposal kegiatan maupun laporan realisasi (LKL); serta (4) tingginya risiko kesalahan atau pemalsuan dokumen ketika penomoran surat, tanda tangan, dan verifikasi publik dilakukan secara manual.

SATU DPBI v4.13.0 menjawab seluruh persoalan tersebut melalui arsitektur basis data tunggal (`node:sqlite` mode WAL dengan **182 tabel** dan **41 migrasi teruji**), alur kerja (*workflow*) berjenjang yang diaudit otomatis oleh server, serta pemisahan peran berbasis izin (*Role-Based Access Control* — RBAC) untuk **8 peran internal** dan **Portal Mitra Eksternal terpisah**.

### 1.2 Filosofi dan Empat Prinsip Desain Utama

Seluruh antarmuka (*Light/Dark Glassmorphism Design System*), alur persetujuan, dan mekanisme pelindungan data di dalam SATU DPBI dirancang mengikuti empat pilar rekayasa manusia dan keandalan sistem:

**Tabel 1.1 — Implementasi Empat Prinsip Desain Utama pada SATU DPBI v4.13.0**

| Prinsip Desain | Makna Operasional | Bukti Implementasi Aktual di SATU DPBI |
| --- | --- | --- |
| **Easy to Understand** (Mudah Dipahami) | Pengguna awam, pelajar Duta, Koordinator Wilayah, maupun pimpinan dapat langsung memahami status, wewenang, dan langkah berikutnya tanpa membaca kode program. | Bahasa Indonesia baku di seluruh menu (`src/lib/navigation.ts`), pembedaan jelas lencana status akun/keanggotaan/dokumen, pusat bantuan terpadu (`/bantuan`), serta pesan kesalahan ramah dengan kode referensi `ERR-...` tanpa *stack trace* teknis. |
| **Easy to Navigate** (Mudah Dinavigasi) | Struktur navigasi adaptif hanya menampilkan modul yang relevan bagi peran dan ruang lingkup pengguna, sehingga mengurangi kebingungan kognitif. | Bilah sisi dinamis sesuai izin RBAC, *deep-link* langsung dari notifikasi (`target_path`), pencarian cepat direktori/dokumen, serta pemisahan jelas antara Portal Publik (`/`) dan Portal Kerja Internal (`/beranda`, `/dashboard`). |
| **Difficult to Misuse** (Sulit Disalahgunakan) | Kesalahan fatal, konflik kepentingan, atau pelanggaran kewenangan dicegah secara struktural di sisi *server* sebelum data berubah. | Blokir tegas *self-approval* (`HTTP 403`), Persetujuan Dua Pimpinan (TPA) untuk aksi kritikal, isolasi provinsi otomatis pada Koordinator Wilayah, isolasi kohort Non-Duta, validasi berkas berbasis *magic bytes*, serta proteksi anti-SSRF pada uji API. |
| **Easy to Recover** (Mudah Dipulihkan) | Jika terjadi kesalahan input, gangguan sesi, atau kedaruratan data, sistem menyediakan jaring pengaman yang teraudit dan dapat dikembalikan dengan aman. | Pusat Sampah (*soft delete*) di `/sampah`, penyimpanan sementara draf LKL secara luring (*offline queue*), *Pre-Restore Safety Snapshot* sebelum pemulihan database, arsip backup ZIP + manifest SHA-256, dan jalur darurat Mode Pemeliharaan (`/superadmin-access`). |

### 1.3 Pemisahan Portal Publik dan Portal Internal

Salah satu fondasi arsitektur terpenting SATU DPBI adalah pemisahan tegas antara **Portal Publik** (dapat diakses masyarakat luas, sekolah, orang tua, mitra calon, dan verifikator dokumen) dan **Portal Kerja Internal** (hanya dapat diakses oleh personel berakun terautentikasi melalui sesi cookie `satu_dpbi_sid`).

- **Portal Publik (`/` s.d. `/mitra`)**: Menyajikan profil organisasi (`/tentang`), direktori publik bebas-PII (`/direktori`), sebaran 38 provinsi (`/wilayah`), katalog program unggulan (`/program`), redaksi berita/artikel/opini/galeri, formulir pendaftaran dinamis (`/formulir/:id`), pustaka dokumen & SOP publik (`/pustaka-dokumen`, `/pustaka-sop`), serta portal verifikasi keaslian dokumen resmi & QR (`/verify`).
- **Portal Kerja Internal (`/beranda`, `/dashboard`, dan modul operasional)**: Mengelola seluruh transaksi sensitif—mulai dari data pribadi pelajar, pengajuan proposal dan LKL, ruang obrolan 38 provinsi, persuratan, persetujuan berjenjang, hingga manajemen cadangan (*backup*) dan kunci API.
- **Portal Kemitraan Terpisah (`/mitra` dengan sesi `dpbi_partner_sid`)**: Menyediakan ruang kolaborasi bagi mitra eksternal tervalidasi tanpa mencampurkannya ke dalam basis pengguna RBAC internal maupun kuota Duta angkatan.

> **[INFO] Catatan Pelindungan Informasi Pribadi (Zero PII Publik)**
> Seluruh endpoint API publik (`/api/public/*` dan `/api/v1/*` baca publik) dilarang keras mengekspos nomor induk siswa/kependudukan, nomor telepon pribadi, alamat rumah lengkap, email pribadi anggota, sandi ter-hash, maupun token sesi.

---

## BAB 2 — Ekosistem Organisasi DPBI
*Tata Kelola Kelembagaan, Hubungan Yayasan, Struktur 6 Bidang Nasional, Jaringan 38 Provinsi, dan Isolasi Kohort Non-Duta*

### 2.1 Status Kelembagaan dan Naungan Yayasan

Duta Pelajar Berbudaya Indonesia (**DPBI**) berjalan sebagai organisasi pembinaan pelajar berkarakter dan berbudaya yang memiliki tata kelola terstruktur dari tingkat pembinaan yayasan, pimpinan pendiri, pengurus pusat, sekretariat nasional, hingga jaringan koordinator dan duta di seluruh **38 provinsi Indonesia**.

> **[AUDIT] Klarifikasi Hasil Audit Kode Sumber mengenai Istilah YASSPI**
> Dalam tata kelola kelembagaan DPBI, organisasi berada di bawah naungan yayasan pengampu (yang dalam referensi dokumen kelembagaan disebut **YASSPI**). Namun, berdasarkan pemeriksaan faktual penuh atas seluruh kode sumber (`server/`, `src/`, `database/`) pada versi **4.13.0**, singkatan literal `YASSPI` **BELUM TERIMPLEMENTASI** sebagai entitas atau tabel khusus di skema database maupun variabel lingkungan. Di dalam database (`server/seed.ts`, `organization_units`) dan halaman Tentang (`PublicAboutPage.tsx`), peran pembinaan yayasan dicatat secara generik dengan label `Dewan Pembina Yayasan` dan `Ketua Yayasan & Super Admin`. Pengelola sistem wajib memahami keselarasan antara konteks yayasan YASSPI secara hukum organisasi dengan penamaan generiknya di aplikasi.

### 2.2 Struktur Organisasi dan 10 Unit Kerja Resmi

Pada tingkat basis data (`organization_units`) dan konfigurasi RBAC (`src/lib/rbac.ts`), ekosistem kepengurusan DPBI dibagi menjadi **10 unit organisasi** serta **6 Bidang Pengurus Nasional Resmi (`OFFICIAL_BIDANGS`)** yang menopang operasional harian.

![Diagram 1 — Bagan Struktur Organisasi DPBI & Pemetaan Kewenangan Aktual v4.13.0](../diagrams/01-struktur-organisasi-dpbi.svg)
*Diagram 1 — Bagan Struktur Organisasi DPBI & Pemetaan Kewenangan Aktual v4.13.0*

**Tabel 2.1 — Daftar Unit Organisasi Resmi (`organization_units`) dan Bidang Nasional (`OFFICIAL_BIDANGS`)**

| Kode Unit / Bidang | Nama Resmi di Sistem | Tipe & Peran Organisasi |
| --- | --- | --- |
| `founder` | Founder Duta Pelajar Berbudaya Indonesia | Unit Kepemimpinan Pendiri — arah strategis dan pengawasan nilai historis gerakan. |
| `co_founder` | Co-Founder Duta Pelajar Berbudaya Indonesia | Unit Kepemimpinan Pendiri — pendamping strategis arah nasional & pengawasan. |
| `pengurus_nasional` | Pengurus Nasional | Kepengurusan eksekutif pusat yang membawahi 6 bidang operasional nasional. |
| `sekretariat_nasional` | Sekretariat Nasional | Administrasi pusat, verifikasi berkas, penomoran surat, sertifikat massal, dan kelengkapan angkatan. |
| `wilayah_provinsi` | Koordinator & Pengurus Wilayah (38 Provinsi) | Pelaksana pembinaan daerah yang dibatasi tegas pada satu provinsi penugasan. |
| `bidang_administrasi` / `01` | Bidang Administrasi & Organisasi | Bidang resmi #1 Pengurus Nasional (tata kelola internal, SDM, persuratan, persetujuan keorganisasian). |
| `bidang_program` / `02` | Bidang Program & Operasional | Bidang resmi #2 Pengurus Nasional (program unggulan, proposal operasional, LKL nasional). |
| `bidang_wilayah` / `03` | Bidang Pengembangan Wilayah | Bidang resmi #3 Pengurus Nasional (pembinaan 38 provinsi dan koordinasi Korwil). |
| `bidang_kebudayaan` / `04` | Bidang Pendidikan & Kebudayaan | Bidang resmi #4 Pengurus Nasional (kurikulum pembinaan, aksi edukasi, dan pelestarian budaya). |
| `bidang_kemitraan` / `05` | Bidang Hubungan & Kemitraan | Bidang resmi #5 Pengurus Nasional (kurasi mitra eksternal, MoU, sponsor, dan izin eksternal). |
| `bidang_media_ti` / `06` | Bidang Media, Publikasi & Teknologi | Bidang resmi #6 Pengurus Nasional (redaksi berita/artikel/opini, galeri, publikasi digital, dan dukungan sistem). |

### 2.3 Perbedaan Jabatan Organisasi vs Kewenangan Aplikasi

Kesalahan paling sering dalam tata kelola sistem adalah menyamakan *jabatan kehormatan atau struktur organisasi* dengan *hak akses teknis (RoleCode)*. Di SATU DPBI v4.13.0, `Founder`, `Co-Founder`, maupun istilah umum `Admin` **tidak berdiri sebagai nilai `RoleCode` tersendiri** pada `src/lib/rbac.ts`. Sistem hanya mengenal **8 `RoleCode` internal resmi**.

**Tabel 2.2 — Peta Jabatan Organisasi terhadap Peran Teknis Aplikasi (`RoleCode`)**

| Jabatan / Sebutan Organisasi | Kedudukan di Struktur (`organization_units`) | Pemetaan ke `RoleCode` Teknis (`users.role`) | Keterangan & Batas Teknis |
| --- | --- | --- | --- |
| Dewan Pembina / Penanggung Jawab Yayasan | Pembina Kelembagaan | `penanggung_jawab` atau `super_admin` | Memiliki akses audit menyeluruh, *whistleblowing conflict rerouting*, dan persetujuan tingkat puncak. |
| Founder & Co-Founder DPBI | `founder`, `co_founder` | `super_admin` atau `penanggung_jawab` | Tercatat eksplisit pada unit organisasi & riwayat jabatan personalia; otoritas sistem mengikuti akun yang melekat. |
| Super Admin & Wakil Super Admin | Pengelola Teknis Tertinggi | `super_admin`, `wakil_super_admin` | Hanya `super_admin` yang memiliki izin penuh `sistem:*`, manajemen API Key, dan *override* TPA beralasan. |
| Administrator Harian / Staf Admin | Operasional Kesekretariatan | `sekretariat_nasional` atau `wakil_super_admin` | Istilah generik "Admin" tidak ada sebagai kode peran; dipetakan sesuai mandat tugasnya. |
| Pengurus Nasional (6 Bidang) | `pengurus_nasional` + `bidang` | `pengurus_nasional` | Wajib memiliki nilai `bidang` dari `OFFICIAL_BIDANGS`; menyaring antrean persetujuan sesuai bidang (`?bidangOnly=1`). |
| Koordinator Wilayah (38 Provinsi) | `wilayah_provinsi` | `koordinator_wilayah` | Terikat ketat pada `province_code` wilayah kerjanya; terisolasi dari provinsi lain. |
| Duta Pelajar Berbudaya | Anggota Kohort Angkatan | `duta` | Terhubung ke satu `batch_id` aktif; masa bakti baku 4 bulan (*configurable* per angkatan). |
| Alumni Duta | Purna Tugas Kohort | `alumni` | Akses baca & ekspor portofolio selama **30 hari** sejak selesai masa tugas (`alumni_access_expires_at`). |

### 2.4 Pemisahan Domisili vs Penugasan, Masa Tugas, dan Isolasi Kohort Non-Duta

#### A. Provinsi Domisili vs Provinsi Penugasan (`province_code` vs `assignment_province_code`)

Tabel `personnel` memiliki 64 kolom termasuk pemisahan antara alamat/provinsi asal domisili pelajar atau pengurus (`origin_province_code` / domisili) dengan provinsi tempat ia bertugas aktif (`province_code` dan `assignment_province_code`). Kebijakan isolasi akses Koordinator Wilayah dan ruang obrolan 38 provinsi (`room-prov-XX`) selalu mengacu pada **provinsi penugasan aktif**, sehingga ketika seorang anggota pindah tugas antarprovinsi, hak akses ruang obrolan dan pengawasannya ikut berpindah secara atomik via `syncUserAndPersonnelOnRoleOrStatusChange()`.

#### B. Siklus Masa Tugas Angkatan

Setiap angkatan (*batch*) di tabel `batches` memiliki tanggal mulai (`term_starts_at`), tanggal selesai (`term_ends_at`), dan kuota per provinsi. Secara desain tata kelola DPBI, masa tugas aktif satu angkatan Duta berlangsung selama **4 bulan** (atau rentang tanggal khusus yang ditetapkan saat pembukaan/pembaruan angkatan oleh Super Admin / Sekretariat Nasional).

#### C. Aturan Ketat Isolasi Kohort Non-Duta (`v4.13.0`)

Pada versi **4.13.0**, SATU DPBI menerapkan aturan isolasi mutlak antara **Kohort Duta** dan **Staf Struktural Non-Duta / Mitra**. Seluruh peran struktural (`super_admin`, `wakil_super_admin`, `penanggung_jawab`, `pengurus_nasional`, `sekretariat_nasional`, `koordinator_wilayah`) serta `partner_accounts` **wajib** memiliki `users.batch_id = NULL` dan `personnel.batch_id = ""`. Dampaknya:

- Pejabat struktural dan mitra **tidak pernah dihitung** ke dalam kuota jumlah Duta pada tiap angkatan maupun rekap `/api/batches`.
- Pada halaman Manajemen Angkatan (`/angkatan`), staf struktural dan non-duta ditampilkan dalam tab terpisah (**Staf Struktural / Non-Duta**), bukan di daftar peserta Duta angkatan.
- Endpoint API publik & integrasi (`/api/v1/*`) juga menjaga pemisahan ini agar statistik publik jumlah Duta aktif tetap akurat.

---

## BAB 3 — Akar Mekanisme DPBI (Dari Pendaftaran hingga Alumni)
*Alur 15 Tahap Siklus Hidup Duta, Definisi Status Keanggotaan dan Akun, serta Pemisahan Tiga Dimensi Status*

### 3.1 Diagram 15 Tahap Siklus Hidup Duta Pelajar Berbudaya Indonesia

Seluruh perjalanan seorang pelajar—dari calon peserta hingga purna tugas sebagai alumni—dikendalikan oleh aturan status dan transisi atomik di *backend*. Diagram 2 di bawah memetakan alur utuh ke-15 tahap tersebut beserta pembatas keamanan tiga dimensi status.

![Diagram 2 — Siklus Hidup Duta Pelajar Berbudaya Indonesia (15 Tahap) & Pemisahan 3 Dimensi Status](../diagrams/02-siklus-hidup-duta.svg)
*Diagram 2 — Siklus Hidup Duta Pelajar Berbudaya Indonesia (15 Tahap) & Pemisahan 3 Dimensi Status*

### 3.2 Rincian Operasional Setiap Tahap (1 s.d. 15)

1. **Tahap 1–3 — Pendaftaran, Seleksi & Penetapan Awal**: Calon peserta mengisi formulir publik (`/formulir/:id`), diajukan oleh Koordinator Wilayah lewat pengajuan akun (`account_requests`), atau diimpor secara massal melalui Excel/CSV (`/personalia/import`). Data awal divalidasi format serta bebas duplikasi email.
2. **Tahap 4–5 — Pengumuman Lolos & Aktivasi Akun Sekali Pakai**: Setelah disetujui Sekretariat Nasional/Super Admin, sistem menerbitkan token aktivasi undangan berjangka waktu (`invite_expiry_hours`, default sistem). Calon Duta membuka `/aktivasi`, menetapkan kata sandi kuat (`scrypt`), dan sistem menyatukan tautan `users` ↔ `personnel` serta mengubah status akun menjadi `aktif`.
3. **Tahap 6–7 — Penerbitan Kode Anggota CSPRNG & Penempatan Angkatan**: Sistem membangkitkan kode unik acak aman kriptografis berformat `DPBI-YYYY-XXXXXXXX` (`member_number`), menetapkan `batch_id` aktif dan `province_code`, serta memasukkan akun secara otomatis ke ruang obrolan provinsi `room-prov-XX`.
4. **Tahap 8 — Pembekalan & Verifikasi Berkas Wajib**: Anggota melengkapi dokumen persyaratan perannya (`role_document_requirements`, seperti Pas Foto, Kartu Pelajar, Surat Rekomendasi Sekolah, Surat Izin Orang Tua/Wali, dan Surat Kesediaan Mengabdi) lewat unggahan lokal privat atau tautan Google Drive. Status awal dokumen adalah `menunggu_verifikasi` dan diperiksa oleh Korwil atau Sekretariat Nasional.
5. **Tahap 9–10 — Pengajuan Proposal, Pelaksanaan Kegiatan & LKL**: Duta aktif mengajukan Proposal Kegiatan (`/proposal/baru`) yang dirutekan oleh `resolveProposalApprover()` menurut tingkat risiko, penggunaan identitas DPBI, dan izin eksternal. Bila disetujui, status kegiatan masuk ke `flagship_programs` aktif. Selesai pelaksanaan daring/luring, Duta wajib menyusun **Laporan Kegiatan Lapangan (LKL)** beserta bukti foto, berkas, dan koordinat GPS (termasuk antrean luring PWA bila sinyal terputus).
6. **Tahap 11–12 — Verifikasi LKL, Penilaian & Penerbitan SK/Surat Tugas**: Korwil atau Pengurus Nasional memeriksa LKL (dengan pengingat otomatis H+1 s.d. H+7 WIB jika terlambat). Untuk kegiatan resmi, Pusat Dokumen menerbitkan SK atau Surat Tugas dengan penomoran WIB dan TTE Internal bersegel QR.
7. **Tahap 13 — Sertifikasi & Hak Manfaat**: Apabila masa bakti atau proyek memenuhi syarat, Sekretariat Nasional/Pimpinan menerbitkan sertifikat resmi tunggal maupun massal ZIP (`recipient_personnel_id`), yang otomatis masuk ke riwayat profil Duta dan dapat diverifikasi publik di `/verify/:id`.
8. **Tahap 14 — Penyesuaian Status (Cuti, Nonaktif, Ditangguhkan, atau Mutasi Wilayah)**: Selama bertugas, status dapat berubah sesuai kondisi lapangan dengan persetujuan berjenjang (`approval_history`) dan audit log penuh.
9. **Tahap 15 — Transisi Alumni dengan Jendela Akses 30 Hari**: Ketika angkatan ditutup atau status dimutasi ke `alumni`, server mengisi kolom `alumni_access_expires_at = sekarang + 30 hari`. Pekerjaan otomatis `alumni_retention_window` (01:00 WIB) mengirimkan pengingat pada H-7, H-3, dan Hari Terakhir agar alumni mengunduh arsip dan sertifikatnya di `/alumni`. Pada hari ke-31, akun otomatis beralih menjadi `arsip_terkunci` (namun dapat diperpanjang sementara oleh Super Admin bila diperlukan).

### 3.3 Definisi Status & Pemisahan Tiga Dimensi Status

SATU DPBI memisahkan secara tegas **tiga dimensi status** agar persoalan administratif (misalnya KTP/Kartu Pelajar belum diverifikasi) tidak mematikan akun pengguna, dan sebaliknya penangguhan login keamanan tidak serta-merta menghapus riwayat keanggotaan historis:

**Tabel 3.1 — Pemisahan Tiga Dimensi Status pada Basis Data SATU DPBI v4.13.0**

| Dimensi Status | Kolom Basis Data | Nilai Status yang Berlaku | Dampak Sistem |
| --- | --- | --- | --- |
| 1. **Status Akun (Akses Login)** | `users.account_status` | `menunggu_persetujuan`, `aktif`, `ditangguhkan`, `arsip_terkunci` | Mengendalikan boleh/tidaknya login, verifikasi sesi `satu_dpbi_sid`, dan mode baca-saja Alumni. |
| 2. **Status Keanggotaan (Organisasi)** | `personnel.personnel_status` & `role_code` | `aktif`, `cuti`, `nonaktif`, `alumni`, `diberhentikan` / `ditangguhkan` | Menentukan keikutsertaan dalam program, kuota angkatan, keanggotaan ruang obrolan provinsi, dan hak penerima dokumen resmi. |
| 3. **Status Verifikasi Dokumen** | `personnel_documents.verification_status` | `menunggu_verifikasi`, `sah`, `revisi`, `ditolak` | Mengukur kelengkapan berkas syarat personel (`profile_completeness`). Status `revisi`/`ditolak` mewajibkan catatan peninjau minimal 4 huruf. |

---

## BAB 4 — Arsitektur Sistem SATU DPBI
*Tumpukan Teknologi, Topologi Server & Klien PWA, Siklus Hidup Permintaan HTTP, serta Mekanisme Penjadwalan Terpusat*

### 4.1 Tumpukan Teknologi & Topologi Runtime Aktual (v4.13.0)

SATU DPBI dibangun dengan arsitektur **Single-Repository Full-Stack TypeScript** yang dapat dikompilasi menjadi aplikasi monolit (`server.js` melayani API sekaligus aset statis `dist/` untuk cPanel Passenger/VPS) maupun topologi terpisah (*Split Topology*: Frontend SPA di Vercel CDN yang memanggil API Backend VPS melalui CORS ter-whitelist).

![Diagram 4 — Arsitektur Teknologi & Topologi Runtime SATU DPBI v4.13.0](../diagrams/04-arsitektur-satu-dpbi.svg)
*Diagram 4 — Arsitektur Teknologi & Topologi Runtime SATU DPBI v4.13.0*

**Tabel 4.1 — Spesifikasi Tumpukan Teknologi Terverifikasi di `package.json`**

| Lapisan | Teknologi & Versi | Fungsi Utama di SATU DPBI |
| --- | --- | --- |
| Frontend Core | React 19.0.1, TypeScript, Vite 8.3.0 | Antarmuka SPA cepat berbasis `React.lazy()` *code-splitting* dan pemetaan rute di `src/lib/routes.ts`. |
| Design & Visual | Tailwind CSS v4.3.3, Lucide React, Motion 12, Recharts 3.10 | Sistem desain *White & Dark Glassmorphism*, animasi transisi terukur, dan grafik analitik dampak. |
| PWA & Media Klien | Service Worker (`public/sw.js`), `jsqr` 1.4, `jspdf` 4.2, GeoJSON | Antrean LKL luring saat jaringan lemah, pemindai kamera QR `/verify`, mesin cetak A4, peta 38 provinsi + 517 kab/kota. |
| Backend Runtime | Node.js >= 22, Express 4.21, `esbuild` 0.28, `tsx` 4.21 | 755 endpoint HTTP tersebar di `server.ts` + 17 berkas router modular; kompilasi bundel `server.js` ramah Passenger. |
| Basis Data Utama | `node:sqlite` bawaan Node.js 22+ (Mode WAL) | 182 tabel operasional, 41 migrasi idempoten saat startup, `foreign_keys = ON`, transaksi atomik & `VACUUM INTO`. |
| Dokumen, Gambar & Email | `pdf-lib`, `jszip`, `exceljs`, `qrcode`, `sharp`, `nodemailer` | Generasi sertifikat/surat PDF + watermark QR, bundling ZIP, ekspor/impor XLSX, dan antrean email 69 templat HTML. |

### 4.2 Siklus Perjalanan Permintaan (Request Lifecycle)

Setiap klik pengguna pada antarmuka React selalu melewati **5 gerbang pengamanan berurutan** sebelum satu baris data pun ditulis ke basis data. Prinsip ini memastikan aturan keamanan tidak pernah bergantung pada validasi antarmuka klien semata (*Zero Trust UI*).

![Diagram 5 — Siklus Perjalanan Satu Permintaan Pengguna (Request Lifecycle)](../diagrams/05-hubungan-frontend-backend-db.svg)
*Diagram 5 — Siklus Perjalanan Satu Permintaan Pengguna (Request Lifecycle)*

---

## BAB 5 — Peta Seluruh Modul & Fitur SATU DPBI
*Inventaris Fungsional Lengkap Portal Publik, Operasional Wilayah & Pusat, Administrasi Dokumen, Komunikasi, serta Kontrol Sistem*

### 5.1 Tampilan Antarmuka Portal Publik & Beranda Internal

Portal Publik SATU DPBI dirancang dengan bahasa visual Glassmorphism berlatar putih bersih pada Mode Terang dan hitam elegan pada Mode Gelap, menghadirkan akses cepat menuju Direktori Nasional, Program Unggulan, 38 Wilayah, Publikasi Redaksi, Portal Kemitraan, serta Verifikasi Dokumen Resmi.

![Gambar Screenshot 1 — Portal Publik Beranda Utama SATU DPBI v4.13.0 (`/`) dalam Mode Terang](../screenshots/01-portal-publik.png)
*Gambar Screenshot 1 — Portal Publik Beranda Utama SATU DPBI v4.13.0 (`/`) dalam Mode Terang*

![Gambar Screenshot 4 — Beranda Portal Kerja Internal (`/beranda`) Pasca-Login dengan Navigasi Sesuai Peran](../screenshots/04-beranda-internal.png)
*Gambar Screenshot 4 — Beranda Portal Kerja Internal (`/beranda`) Pasca-Login dengan Navigasi Sesuai Peran*

### 5.2 Daftar Lengkap Modul Aplikasi dan Rute Aksesnya

Tabel berikut merangkum seluruh modul utama yang aktif di versi **4.13.0** beserta jalur URL kanonik dan perannya dalam organisasi:

**Tabel 5.1 — Peta Modul Fungsional Lengkap SATU DPBI v4.13.0**

| Kelompok Modul | Nama Modul & Rute Utama | Ringkasan Fungsi & Pengguna Utama |
| --- | --- | --- |
| Portal Publik & Identitas | Beranda Publik (`/`), Tentang (`/tentang`), Direktori (`/direktori`), Wilayah (`/wilayah`), Program (`/program`) | Menampilkan profil kelembagaan DPBI, direktori pengurus/duta bebas-PII, capaian wilayah, dan peta sebaran nasional. |
| Verifikasi & Pustaka Publik | Portal Verifikasi (`/verify`, `/verify/:id`), Pustaka Dokumen (`/pustaka-dokumen`), Pustaka SOP (`/pustaka-sop`) | Validasi keaslian SK/Sertifikat/Surat melalui QR, kode surat, atau unggah PDF/DOCX + akses dokumen publik terkurasi. |
| Ringkasan & Analitik | Beranda (`/beranda`), Dashboard (`/dashboard`), Analitik (`/analitik`), Aktivitas Saya (`/aktivitas-saya`) | Pusat komando KPI nasional, realisasi proposal & LKL, tren pertumbuhan, serta ringkasan tugas harian pengguna. |
| SDM & Struktur Organisasi | Personalia (`/personalia`), Organisasi (`/organisasi`), Pengurus Wilayah (`/pengurus-wilayah`), Profil (`/profil`) | Pengelolaan profil 64 kolom, kode anggota CSPRNG, impor Excel/Drive, verifikasi berkas pribadi, 6 bidang & delegasi. |
| Wilayah & Kohort | Wilayah 38 Provinsi (`/wilayah`), Angkatan (`/angkatan`), Alumni (`/alumni`) | Peta GeoJSON 38 provinsi + 517 kab/kota, kop surat provinsi, siklus masa tugas 4 bulan, isolasi Non-Duta, & jendela alumni 30 hari. |
| Operasional Program | Program Unggulan (`/program`), Proposal (`/proposal`), LKL (`/laporan-kegiatan`), Laporan Korwil (`/laporan-koordinator`), Tugas (`/tugas`) | Pengajuan proposal berjenjang, aktivasi program otomatis, pelaporan LKL daring/luring ber-GPS, laporan bulanan Korwil, dan manajemen tugas. |
| Persetujuan & Dokumen | Pusat Persetujuan (`/persetujuan`), Pusat Dokumen & TTE (`/pusat-dokumen`), Persuratan (`/persuratan`), Pustaka (`/dokumen`) | Antrean persetujuan SLA & TPA, penomoran WIB atomik, 13 jenis dokumen, 4 jenis sertifikat massal ZIP, watermark, TTE QR, & arsip surat masuk/keluar. |
| Komunikasi & Redaksi | Obrolan (`/obrolan`), Pengumuman (`/pengumuman`), Pusat Email (`/email`), Studio Konten (`/studio-konten`), Galeri (`/galeri-admin`), Form Builder (`/formulir-builder`) | Ruang 38 provinsi otomatis + DM terisolasi, ticker pengumuman terjadwal, 69 templat email HTML, redaksi berita/artikel/opini, & formulir publik dinamis. |
| Kemitraan & Layanan | Portal Mitra (`/mitra`, `/mitra-kelola`), Pusat Bantuan (`/bantuan`), Pusat Kendala (`/kendala`), Kalender (`/kalender`) | Kolaborasi mitra eksternal bersesi terpisah, panduan bantuan, tiket kendala dua arah, serta kalender agenda terjadwal. |
| Tata Kelola & Keamanan | Perlindungan (`/perlindungan`), Evaluasi (`/evaluasi`), Arsip (`/arsip`), Kontrol Sistem (`/sistem`, `/audit-log`, `/status-sistem`, `/otomatisasi`, `/sampah`), Pengaturan (`/pengaturan/*`, `/pengaturan/integrasi`) | Risk assessment <18 tahun & whistleblowing, audit log abadi, backup WAL-safe, scheduler 19 job + 14 rule, pusat sampah, RBAC, CMS, & API Gateway v1. |

---

## BAB 6 — Sistem Peran, Hak Akses & Persetujuan
*Matriks RBAC Aktual 8 Peran Internal, Portal Mitra Terpisah, Delegasi, Isolasi Data Berlapis, dan Persetujuan Dua Pimpinan (TPA)*

### 6.1 Alur Autentikasi, Keamanan Sesi & Otorisasi Server

Keamanan hak akses di SATU DPBI ditegakkan di sisi server melalui `requirePermission(module, action)` pada setiap handler Express. Penyembunyian tombol di antarmuka hanyalah kenyamanan navigasi (*UX*), sedangkan pengamanan sesungguhnya berada pada empat lapisan validasi server sebagaimana digambarkan pada Diagram 7.

![Diagram 7 — Alur Autentikasi, Keamanan Sesi, OTP & Otorisasi RBAC 4 Lapis](../diagrams/07-alur-autentikasi-otorisasi.svg)
*Diagram 7 — Alur Autentikasi, Keamanan Sesi, OTP & Otorisasi RBAC 4 Lapis*

![Gambar Screenshot 17 — Halaman Manajemen Hak Akses & Peran (RBAC) di Pengaturan Sistem (`/pengaturan/hak-akses`)](../screenshots/17-hak-akses-rbac.png)
*Gambar Screenshot 17 — Halaman Manajemen Hak Akses & Peran (RBAC) di Pengaturan Sistem (`/pengaturan/hak-akses`)*

### 6.2 Matriks Peran Aktual (`BASE_ROLE_PERMISSIONS`) & Persyaratan Berkas Peran

Berdasarkan pemeriksaan langsung `src/lib/rbac.ts`, terdapat tepat **8 peran internal resmi**. Selain peran bawaan tersebut, akun dapat memperoleh tambahan hak sementara melalui tabel `role_delegations` (delegasi antarpejabat) atau `temporary_permissions` (hibah izin berbatas waktu oleh Super Admin). Portal Mitra eksternal menggunakan tabel dan sesi terpisah (`partner_accounts`, `dpbi_partner_sid`) dan tidak termasuk dalam 8 peran di bawah.

**Tabel 6.1 — Matriks Izin Dasar Aktual 8 Peran Internal (`src/lib/rbac.ts`)**

| Kode Peran (`RoleCode`) | Jumlah Izin Dasar | Cakupan Modul & Izin Utama |
| --- | --- | --- |
| `super_admin` | 22 modul (330 izin) | 22 modul penuh (`dashboard`, `command_center`, `organisasi`, `personalia`, `wilayah`, `angkatan`, `proposal`, `lkl`, `laporan_koordinator`, `tugas`, `dokumen`, `pengumuman`, `kalender`, `perlindungan`, `evaluasi`, `arsip`, `persetujuan`, `email`, `program`, `persuratan`, `sistem`, `pengaturan`) — seluruh 15 aksi (`view` s.d. `configure`). |
| `wakil_super_admin` | 21 modul (64 izin) | `dashboard`: view/export; `command_center`: view/review/export; `organisasi`: view/review/assign; `personalia`: view/review/export; `wilayah`: view/review/export; `angkatan`: view/review; `proposal`: view/review/approve/reject; `lkl`: view/review; `laporan_koordinator`: view/review; `tugas`: view/create/edit/assign; `dokumen`: view/download/publish; `pengumuman`: view/create/edit/publish; `kalender`: view/create/edit; `perlindungan`: view/review; `evaluasi`: view/review/export; `arsip`: view/download; `persetujuan`: view/review/approve/reject/assign; `email`: view/create/publish; `program`: view/create/edit/review/manage; `persuratan`: view/create/edit/assign/download; `pengaturan`: view |
| `penanggung_jawab` | 21 modul (36 izin) | `dashboard`: view/export; `command_center`: view; `organisasi`: view; `personalia`: view; `wilayah`: view; `angkatan`: view; `proposal`: view/review; `lkl`: view/review; `laporan_koordinator`: view/review; `tugas`: view; `dokumen`: view/download; `pengumuman`: view; `kalender`: view; `perlindungan`: view/review/manage; `evaluasi`: view/review/export; `arsip`: view/download; `persetujuan`: view/review/approve/reject; `email`: view; `program`: view/review; `persuratan`: view/download; `pengaturan`: view |
| `pengurus_nasional` | 21 modul (55 izin) | `dashboard`: view/export; `command_center`: view; `organisasi`: view; `personalia`: view; `wilayah`: view; `angkatan`: view/create/edit; `proposal`: view/review/approve/reject; `lkl`: view/review; `laporan_koordinator`: view/review; `tugas`: view/create/edit/assign; `dokumen`: view/create/download/publish; `pengumuman`: view/create/edit/publish; `kalender`: view/create/edit; `perlindungan`: view/review; `evaluasi`: view/create/review; `arsip`: view/download; `persetujuan`: view/review/approve/reject; `email`: view/create; `program`: view/create/edit/manage; `persuratan`: view/create/edit/assign/download; `pengaturan`: view |
| `sekretariat_nasional` | 20 modul (63 izin) | `dashboard`: view/export; `organisasi`: view/create/edit; `personalia`: view/create/edit/review/export; `wilayah`: view/edit; `angkatan`: view/create/edit; `proposal`: view/create/edit/review; `lkl`: view/review; `laporan_koordinator`: view/review; `tugas`: view/create/edit/assign; `dokumen`: view/create/edit/download/publish/archive; `pengumuman`: view/create/edit/publish; `kalender`: view/create/edit; `perlindungan`: view/create; `evaluasi`: view; `arsip`: view/create/download/archive; `persetujuan`: view/review; `email`: view/create/publish; `program`: view/create/edit/review; `persuratan`: view/create/edit/assign/download/archive; `pengaturan`: view |
| `koordinator_wilayah` | 18 modul (48 izin) | `dashboard`: view; `personalia`: view/create/edit/review; `wilayah`: view/edit; `angkatan`: view; `proposal`: view/create/edit/review; `lkl`: view/review/approve/reject; `laporan_koordinator`: view/create/edit; `tugas`: view/create/edit/assign; `dokumen`: view/download; `pengumuman`: view/create/edit; `kalender`: view/create/edit; `perlindungan`: view/create; `evaluasi`: view/create; `arsip`: view/download; `persetujuan`: view/review/approve/reject; `program`: view/create/edit; `persuratan`: view/create/download; `pengaturan`: view |
| `duta` | 15 modul (27 izin) | `dashboard`: view; `personalia`: view/edit; `angkatan`: view; `proposal`: view/create/edit; `lkl`: view/create/edit; `tugas`: view/edit; `dokumen`: view/download; `pengumuman`: view; `kalender`: view; `perlindungan`: view/create; `evaluasi`: view; `arsip`: view/download; `program`: view/create; `persuratan`: view/create/download; `pengaturan`: view |
| `alumni` | 5 modul (8 izin) | `dashboard`: view; `dokumen`: view/download; `arsip`: view/download/export; `program`: view; `pengaturan`: view |

**Tabel 6.2 — Daftar Persyaratan Berkas Resmi per Peran (`role_document_requirements`)**

| Peran (`role_code`) | Nama Dokumen Persyaratan | Sifat | Format & Batas Ukuran |
| --- | --- | --- | --- |
| `alumni` | Sertifikat Purna Tugas / Alumni | Opsional | PDF / JPG / PNG / Google Drive (Maks 15 MB) |
| `duta` | Surat Izin Orang Tua / Wali | Wajib | PDF / JPG / PNG / Google Drive (Maks 15 MB) |
| `duta` | Kartu Pelajar / Identitas Sekolah | Wajib | PDF / JPG / PNG / Google Drive (Maks 15 MB) |
| `duta` | Pas Foto Resmi | Wajib | PDF / JPG / PNG / Google Drive (Maks 15 MB) |
| `duta` | Surat Kesediaan Mengabdi | Wajib | PDF / JPG / PNG / Google Drive (Maks 15 MB) |
| `duta` | Surat Rekomendasi Sekolah | Wajib | PDF / JPG / PNG / Google Drive (Maks 15 MB) |
| `koordinator_wilayah` | Pakta Integritas Koordinator | Wajib | PDF / JPG / PNG / Google Drive (Maks 15 MB) |
| `koordinator_wilayah` | Pas Foto Resmi | Wajib | PDF / JPG / PNG / Google Drive (Maks 15 MB) |
| `koordinator_wilayah` | SK / Surat Tugas Wilayah | Wajib | PDF / JPG / PNG / Google Drive (Maks 15 MB) |
| `penanggung_jawab` | SK Penanggung Jawab Nasional | Wajib | PDF / JPG / PNG / Google Drive (Maks 15 MB) |
| `pengurus_nasional` | Pas Foto Resmi | Wajib | PDF / JPG / PNG / Google Drive (Maks 15 MB) |
| `pengurus_nasional` | SK Pengurus Nasional | Wajib | PDF / JPG / PNG / Google Drive (Maks 15 MB) |
| `sekretariat_nasional` | Pas Foto Resmi | Wajib | PDF / JPG / PNG / Google Drive (Maks 15 MB) |
| `sekretariat_nasional` | SK Sekretariat Nasional | Wajib | PDF / JPG / PNG / Google Drive (Maks 15 MB) |
| `wakil_super_admin` | SK Penetapan Pimpinan | Wajib | PDF / JPG / PNG / Google Drive (Maks 15 MB) |

### 6.3 Mesin Perutean Persetujuan (`resolveProposalApprover`), TPA & Override Super Admin

Setiap pengajuan proposal, perubahan status personel, penghapusan permanen, penutupan angkatan, maupun pemulihan basis data melewati mekanisme persetujuan terstruktur untuk mencegah penyalahgunaan wewenang sepihak:

![Diagram 3 — Alur Pengajuan, Matriks Persetujuan Otomatis & Otoritas Override Super Admin](../diagrams/03-alur-pengajuan-persetujuan.svg)
*Diagram 3 — Alur Pengajuan, Matriks Persetujuan Otomatis & Otoritas Override Super Admin*

**Tabel 6.3 — Aturan Perutean Persetujuan Proposal (`approval_matrix_rules`)**

| ID Aturan | Bidang / Kategori | Risiko & Syarat | Penyetuju Tujuan (`approver_role`) |
| --- | --- | --- | --- |
| `amr-1` | Kebudayaan — Festival / Pameran Budaya | Risiko **tinggi**, Identitas DPBI: Ya, Izin Eksternal: Ya | `pengurus_nasional` — Melibatkan peserta luas & izin eksternal; diputuskan Pengurus Nasional Bidang Kebudayaan. |
| `amr-2` | Pendidikan — Lokakarya / Literasi Pelajar | Risiko **sedang**, Identitas DPBI: Ya, Izin Eksternal: Tidak | `pengurus_nasional` — Menggunakan identitas resmi DPBI tingkat wilayah/nasional; ditinjau Pengurus Nasional Bidang Pendidikan. |
| `amr-3` | Program dan Operasional — Diskusi / Aksi Sekolah Lokal | Risiko **rendah**, Identitas DPBI: Tidak, Izin Eksternal: Tidak | `koordinator_wilayah` — Kegiatan berisiko rendah tingkat sekolah/kota; disetujui oleh Koordinator Wilayah setempat. |
| `amr-4` | Hubungan dan Kemitraan — Kemitraan Eksternal / Lintas Lembaga | Risiko **tinggi**, Identitas DPBI: Ya, Izin Eksternal: Ya | `pengurus_nasional` — Wajib verifikasi Pengurus Nasional Bidang Kemitraan dan Penilaian Risiko. |

> **[WARN] Larangan Self-Approval & Otoritas Override Super Admin**
> Pengguna yang mengajukan permintaan tidak pernah diperbolehkan menyetujui pengajuannya sendiri (`HTTP 403`). Pada aksi berisiko tinggi (*Two-Person Approval* / TPA), pengaju dan penyetuju harus merupakan dua akun pimpinan yang berbeda. Satu-satunya pengecualian adalah peran `super_admin` yang dapat menjalankan eksekusi langsung dengan mencatat catatan alasan minimal **8 karakter** yang diaudit permanen sebagai `SUPER_ADMIN_DIRECT_OVERRIDE_TPA`. Selain itu, akun `super_admin` kebal dari penurunan peran (*demote*), suspensi, atau penghapusan oleh siapa pun.

---

## BAB 7 — Panduan Penggunaan SATU DPBI (Langkah demi Langkah)
*Prosedur Operasional Standar untuk 15 Alur Kerja Utama dengan Persyaratan, Kesalahan Umum, Solusi, dan Tangkapan Layar Aktual*

### 7.1 Panduan Akses Akun, Profil, dan Personalia (Alur 1–4)

![Gambar Screenshot 3 — Halaman Login Aman SATU DPBI (`/login`)](../screenshots/03-halaman-login.png)
*Gambar Screenshot 3 — Halaman Login Aman SATU DPBI (`/login`)*

#### Alur 1 — Masuk ke Portal Internal (Login), Verifikasi OTP & Trusted Device
- **Peran Terkait:** Seluruh Peran Internal (Super Admin s.d. Alumni)
- **Tujuan:** Membuka sesi kerja aman (`satu_dpbi_sid`) menuju portal internal sesuai peran dan ruang lingkup provinsi.
- **Persyaratan:** Akun sudah diaktivasi dan berstatus `aktif` (atau `alumni` dalam masa jendela 30 hari).; Alamat email terdaftar beserta kata sandi aktif.; Peramban modern yang mengizinkan cookie HttpOnly pihak pertama.
- **Langkah-Langkah:**
  1. Buka halaman `/login` (atau `/masuk`).
  2. Masukkan alamat email resmi dan kata sandi dengan tepat.
  3. Apabila pengaturan `otp_required` aktif di server, periksa email untuk menyalin kode OTP 6 digit pada layar tantangan (cookie tantangan bertahan aman saat berpindah aplikasi email di ponsel).
  4. Centang opsi **Percayai Perangkat Ini (30 Hari)** hanya pada perangkat pribadi Anda agar terhubung dengan tabel `trusted_devices`.
  5. Klik **Masuk**; sistem mengarahkan otomatis ke `/beranda` atau `/dashboard`.
- **Hasil yang Diharapkan:** Sesi terenkripsi SHA-256 tercatat di tabel `sessions`, navigasi bilah sisi menampilkan modul sesuai hak akses, dan aktivitas login terekam di `audit_logs`.
- **Kesalahan Umum:** Salah memasukkan sandi lebih dari 5 kali dalam 15 menit hingga terkena kunci sementara (`HTTP 429` / `locked_until`).; Berusaha login ke akun yang masih berstatus `menunggu_persetujuan` atau sudah masuk `arsip_terkunci` (hari ke-31 Alumni).
- **Solusi:** Tunggu jendela pembatas laju (15 menit) berakhir atau gunakan `/forgot-password` untuk reset sandi.; Untuk akun `arsip_terkunci` atau `ditangguhkan`, hubungi Koordinator Wilayah atau Super Admin agar meninjau/memperpanjang akses.

#### Alur 2 — Aktivasi Undangan Akun Baru & Pemulihan Kata Sandi
- **Peran Terkait:** Calon Duta, Pengurus Baru, & Pengguna Terkunci
- **Tujuan:** Mengubah token undangan sekali pakai menjadi akun `aktif` dengan kata sandi pribadi atau memulihkan akses saat lupa sandi.
- **Persyaratan:** Memiliki tautan/token aktivasi dari email undangan atau dari Sekretariat Nasional (berlaku sesuai `invite_expiry_hours`).
- **Langkah-Langkah:**
  1. Buka tautan `/aktivasi?token=...` dari email undangan resmi.
  2. Periksa nama lengkap, peran, dan wilayah penugasan yang tampil di layar konfirmasi.
  3. Buat kata sandi baru minimal 8 karakter dengan kombinasi huruf besar, huruf kecil, dan angka.
  4. Klik **Aktifkan Akun**; jika lupa sandi di kemudian hari, gunakan menu `/forgot-password` lalu ikuti tautan ke `/reset-password`.
- **Hasil yang Diharapkan:** Token undangan ditandai terpakai, status akun berubah menjadi `aktif`, dan akun langsung terhubung ke entri `personnel` serta `room-prov-XX`.
- **Kesalahan Umum:** Membuka tautan aktivasi yang sudah kedaluwarsa karena melewati batas jam `invite_expiry_hours`.; Mengklik tautan lama yang sudah pernah digunakan sebelumnya.
- **Solusi:** Minta Sekretariat Nasional atau Super Admin menerbitkan ulang undangan aktivasi dari menu `/personalia` atau `/pengaturan/pengguna`.

![Gambar Screenshot 6 — Halaman Profil Pribadi & Status Kelengkapan Berkas (`/profil`)](../screenshots/06-profil-pribadi.png)
*Gambar Screenshot 6 — Halaman Profil Pribadi & Status Kelengkapan Berkas (`/profil`)*

#### Alur 3 — Melengkapi Profil Pribadi & Mengunggah Dokumen Persyaratan
- **Peran Terkait:** Duta, Koordinator Wilayah, Pengurus Nasional, Sekretariat Nasional
- **Tujuan:** Mencapai 100% kelengkapan profil (`profile_completeness`) dan menyerahkan seluruh dokumen syarat peran untuk diverifikasi.
- **Persyaratan:** Akun aktif dan sudah masuk ke halaman `/profil`.; Berkas pas foto, kartu pelajar/identitas, surat izin wali (untuk Duta), atau SK dalam format PDF/JPG/PNG/DOCX maksimal 15 MB, atau tautan Google Drive yang dapat diakses.
- **Langkah-Langkah:**
  1. Buka menu **Profil Saya** (`/profil`) dan lengkapi kolom biodata, sekolah/instansi, bidang minat, dan kontak darurat.
  2. Gulir ke tab **Dokumen Persyaratan** (diatur dari `role_document_requirements`).
  3. Pilih salah satu metode untuk setiap jenis dokumen wajib: **Unggah Berkas Langsung** (tersimpan ke `storage/private/`) atau **Tempel Tautan Google Drive** berformat `https://drive.google.com/...`.
  4. Simpan perubahan dan pantau lencana status berubah menjadi `menunggu_verifikasi`.
- **Hasil yang Diharapkan:** Berkas masuk antrean pemeriksa; apabila disetujui oleh Korwil/Seknas, lencana menjadi `sah` dan persentase kelengkapan meningkat otomatis.
- **Kesalahan Umum:** Menempel tautan Google Drive yang masih dibatasi akses (*Restricted*) atau memakai URL bukan `drive.google.com` / `docs.google.com`.; Mengunggah file melebihi 15 MB atau format gambar/dokumen palsu (ditolak *magic-byte check*).
- **Solusi:** Ubah akses tautan Google Drive menjadi *"Siapa saja yang memiliki tautan dapat melihat"* atau unggah berkas PDF/JPG langsung di bawah 15 MB.

![Gambar Screenshot 7 — Halaman Manajemen Personalia & Verifikasi Profil (`/personalia`)](../screenshots/07-manajemen-personalia.png)
*Gambar Screenshot 7 — Halaman Manajemen Personalia & Verifikasi Profil (`/personalia`)*

#### Alur 4 — Pengelolaan Personalia, Impor Massal XLSX/CSV & Verifikasi Berkas Anggota
- **Peran Terkait:** Super Admin, Wakil Super Admin, Sekretariat Nasional, Koordinator Wilayah (batas provinsi)
- **Tujuan:** Menambah personel, melakukan impor massal puluhan/ratusan calon Duta dari Excel, serta memverifikasi dokumen persyaratan.
- **Persyaratan:** Memiliki izin modul `personalia` (`create`/`edit`/`verify`).; Untuk impor massal (`/personalia/import`): berkas `.xlsx` atau `.csv` sesuai templat resmi (`exceljs`).
- **Langkah-Langkah:**
  1. Buka `/personalia` untuk melihat daftar personel (Korwil otomatis hanya melihat provinsinya).
  2. Untuk impor massal, klik **Import Excel** (`/personalia/import`), unduh templat resmi, isi kolom wajib, lalu unggah untuk pratinjau validasi baris.
  3. Periksa peringatan duplikasi email atau tautan Google Drive yang tidak valid, lalu klik **Eksekusi Impor**.
  4. Untuk memverifikasi berkas personel, buka detail personel (`/personalia/:id`), periksa berkas/tautan Drive, lalu klik **Sahkan**, **Minta Revisi**, atau **Tolak** (wajib isi catatan alasan >= 4 karakter jika revisi/tolak).
- **Hasil yang Diharapkan:** Personel tercipta dengan kode anggota CSPRNG `DPBI-YYYY-XXXXXXXX`, log impor tersimpan di `excel_import_logs`, dan pemilik akun menerima notifikasi otomatis.
- **Kesalahan Umum:** Menolak atau meminta revisi berkas tanpa menuliskan alasan yang jelas (ditolak validasi server).; Memasukkan peran struktural ke kolom `batch_id` angkatan Duta.
- **Solusi:** Tuliskan arahan koreksi minimal 4 karakter pada kolom alasan dan biarkan staf struktural Non-Duta tanpa `batch_id`.

### 7.2 Panduan Wilayah, Angkatan, Proposal, dan LKL (Alur 5–8)

![Gambar Screenshot 9 — Halaman Wilayah 38 Provinsi & Peta Nasional (`/wilayah`)](../screenshots/09-wilayah-38-provinsi.png)
*Gambar Screenshot 9 — Halaman Wilayah 38 Provinsi & Peta Nasional (`/wilayah`)*

#### Alur 5 — Mengelola Profil 38 Provinsi, Kop Surat Wilayah & Pengurus Daerah
- **Peran Terkait:** Super Admin, Wakil Super Admin, Pengurus Nasional, Sekretariat Nasional, Koordinator Wilayah
- **Tujuan:** Memutakhirkan informasi resmi wilayah provinsi, daftar kabupaten/kota, kop surat provinsi, dan pengurus wilayah.
- **Persyaratan:** Akses modul `wilayah`; Koordinator Wilayah hanya dapat mengubah provinsi yang sesuai `province_code`-nya.
- **Langkah-Langkah:**
  1. Buka `/wilayah` untuk melihat peta interaktif 38 provinsi dan sebaran 517 kabupaten/kota.
  2. Pilih salah satu provinsi (`/wilayah/:id`) atau buka `/pengurus-wilayah`.
  3. Perbarui alamat sekretariat wilayah, deskripsi program daerah, serta unggah aset kop surat resmi bila diizinkan.
  4. Simpan perubahan dan verifikasi hasilnya pada tampilan direktori wilayah publik (`/wilayah`).
- **Hasil yang Diharapkan:** Data regional diperbarui, kop surat siap dipakai pada dokumen wilayah, dan statistik provinsi tersinkron dengan daftar personel aktif.
- **Kesalahan Umum:** Koordinator Wilayah mencoba mengakses ubah data provinsi lain (ditolak server `HTTP 403`).
- **Solusi:** Pastikan Anda membuka detail provinsi penugasan Anda sendiri atau ajukan penyesuaian lintas wilayah ke Pengurus Nasional / Super Admin.

![Gambar Screenshot 8 — Halaman Manajemen Angkatan & Isolasi Kohort Non-Duta (`/angkatan`)](../screenshots/08-manajemen-angkatan.png)
*Gambar Screenshot 8 — Halaman Manajemen Angkatan & Isolasi Kohort Non-Duta (`/angkatan`)*

#### Alur 6 — Mengelola Siklus Angkatan, Kuota Duta, & Penutupan Angkatan ke Alumni
- **Peran Terkait:** Super Admin, Wakil Super Admin, Sekretariat Nasional
- **Tujuan:** Membuka angkatan baru, memantau kuota Duta per provinsi terpisah dari staf Non-Duta, dan menutup angkatan secara aman.
- **Persyaratan:** Izin modul `angkatan`. Penutupan angkatan oleh Sekretariat Nasional memicu alur Two-Person Approval (TPA).
- **Langkah-Langkah:**
  1. Buka `/angkatan` dan periksa daftar angkatan aktif maupun tab terpisah **Staf Struktural / Non-Duta**.
  2. Untuk membuka angkatan baru, klik **Tambah Angkatan**, tentukan nomor angkatan, tanggal mulai, dan tanggal selesai (baku 4 bulan).
  3. Untuk memindahkan seluruh Duta suatu angkatan menjadi Alumni saat masa bakti berakhir, pilih angkatan -> klik **Ajukan Tutup Angkatan**.
  4. Pimpinan kedua menyetujui di `/persetujuan` (atau Super Admin melakukan eksekusi/override beralasan).
- **Hasil yang Diharapkan:** Angkatan berubah status menjadi `selesai`, Duta terkait bertransisi ke peran `alumni` dengan batas akses 30 hari, serta tercatat di `personnel_batch_history`.
- **Kesalahan Umum:** Mengira jumlah total pengguna aplikasi sama dengan kuota Duta pada angkatan.
- **Solusi:** Gunakan tab **Peserta Angkatan (Duta)** yang secara resmi mengecualikan peran struktural dan mitra (`batch_id = NULL`).

![Gambar Screenshot 18 — Halaman Manajemen Proposal Kegiatan (`/proposal`)](../screenshots/18-manajemen-proposal.png)
*Gambar Screenshot 18 — Halaman Manajemen Proposal Kegiatan (`/proposal`)*

#### Alur 7 — Mengajukan Proposal Kegiatan & Sinkronisasi Program Kerja Otomatis
- **Peran Terkait:** Duta, Koordinator Wilayah, Pengurus Nasional, Staf
- **Tujuan:** Mengajukan rencana kegiatan agar dinilai sesuai matriks risiko dan diaktifkan sebagai Program Kerja DPBI.
- **Persyaratan:** Akun `aktif` dengan profil minimal lengkap; informasi nama program, bidang, tingkat risiko, penggunaan identitas DPBI, dan izin eksternal.
- **Langkah-Langkah:**
  1. Buka `/proposal` dan klik **Ajukan Proposal Baru** (`/proposal/baru`).
  2. Lengkapi judul, latar belakang, bidang (`OFFICIAL_BIDANGS`), target penerima manfaat, lokasi, anggaran ringkas, tingkat risiko, dan unggah dokumen proposal PDF/DOCX jika ada.
  3. Jika kegiatan melibatkan peserta <18 tahun, isi juga bagian penilaian risiko perlindungan peserta.
  4. Klik **Kirim Proposal**; mesin `resolveProposalApprover()` otomatis merutekan ke Korwil (risiko rendah lokal) atau Pengurus Nasional Bidang (risiko sedang/tinggi/identitas/izin eksternal).
- **Hasil yang Diharapkan:** Proposal memperoleh ID referensi atomik dan masuk antrean SLA; setelah disetujui, status langsung membentuk atau mengaktifkan `flagship_programs` (`SYNC_PROPOSAL_TO_PROGRAM`).
- **Kesalahan Umum:** Penyetuju mencoba menyetujui proposal yang diajukannya sendiri (`HTTP 403`).; Menghapus dokumen proposal yang sudah disetujui dan dipakai program aktif.
- **Solusi:** Minta pejabat berwenang lain sesuai matriks bidang untuk meninjau proposal, atau gunakan tombol ajukan revisi.

#### Alur 8 — Melaporkan Kegiatan Lapangan (LKL) Daring/Luring & Bukti GPS
- **Peran Terkait:** Duta (Pelapor), Koordinator Wilayah & Pengurus Nasional (Verifikator)
- **Tujuan:** Mendokumentasikan realisasi kegiatan beserta bukti foto, berkas, dan lokasi guna menggugurkan kewajiban laporan H+1 s.d. H+7.
- **Persyaratan:** Proposal terkait telah disetujui/berjalan; minimal 1 foto/bukti dokumentasi kegiatan.
- **Langkah-Langkah:**
  1. Buka `/laporan-kegiatan` dan klik **Ajukan Laporan Kegiatan (LKL)** (`/laporan-kegiatan/baru`).
  2. Tautkan LKL ke Proposal atau Program terkait, isi jumlah peserta nyata, capaian dampak, dan ringkasan pelaksanaan.
  3. Izinkan akses lokasi GPS peramban (opsional/tercatat untuk bukti lapangan) dan unggah foto dokumentasi.
  4. Bila koneksi internet di lokasi kegiatan terputus, simpan sebagai **Antrean Luring (Offline Queue)**; saat kembali daring, buka halaman ini untuk sinkronisasi otomatis.
  5. Kirim LKL agar diverifikasi Korwil atau Pengurus Nasional.
- **Hasil yang Diharapkan:** Realisasi kegiatan tercatat di dashboard wilayah dan nasional, pengingat H+7 berhenti, dan timestamp `flagship_programs` diperbarui.
- **Kesalahan Umum:** Melewati tenggat H+7 tanpa mengirim LKL sehingga menerima pengingat bertahap dari scheduler `proposal_lkl_h7_reminders`.
- **Solusi:** Gunakan fitur draf/antrean luring segera setelah kegiatan selesai, lalu kirim begitu foto kegiatan siap.

### 7.3 Panduan Dokumen TTE, Persetujuan, Komunikasi, Redaksi & Bantuan (Alur 9–15)

![Gambar Screenshot 10 — Pusat Dokumen Resmi, Penomoran WIB & TTE Internal (`/pusat-dokumen`)](../screenshots/10-pusat-dokumen-tte.png)
*Gambar Screenshot 10 — Pusat Dokumen Resmi, Penomoran WIB & TTE Internal (`/pusat-dokumen`)*

#### Alur 9 — Penerbitan Dokumen Resmi, Penomoran WIB, TTE Internal & Sertifikat Massal ZIP
- **Peran Terkait:** Sekretariat Nasional, Pengurus Nasional, Super Admin, Wakil Super Admin
- **Tujuan:** Menerbitkan Surat Keputusan, Surat Tugas, Berita Acara, atau Sertifikat massal dengan nomor urut WIB dan segel QR verifikasi publik.
- **Persyaratan:** Izin modul `dokumen`; untuk sertifikat perorangan, penerima terhubung ke `recipient_personnel_id`.
- **Langkah-Langkah:**
  1. Buka `/pusat-dokumen` lalu pilih tab jenis layanan (**Buat Dokumen Resmi** atau **Sertifikat Massal ZIP**).
  2. Pilih salah satu dari 13 `official_document_types` (misal `SK`, `ST`, `PK`) atau unggah berkas `.docx` untuk di-parse otomatis.
  3. Tautkan penerima (`recipient_personnel_id`), isi perihal, lalu sistem membuat ID pengajuan `PGJ-YYYY-XXXX`.
  4. Setelah ditinjau dan disahkan oleh pimpinan penandatangan, sistem mencetak nomor urut WIB atomik, watermark terkonfigurasi, dan QR Code internal -> status berubah menjadi `diterbitkan`.
- **Hasil yang Diharapkan:** Dokumen tampil pada tab Riwayat, muncul otomatis di profil penerima, dapat diunduh sebagai PDF/ZIP, dan langsung valid saat dipindai di `/verify`.
- **Kesalahan Umum:** Mencoba mengubah lampiran setelah dokumen berstatus `diterbitkan` (diblokir sistem `HTTP 409`).
- **Solusi:** Jika terdapat kekeliruan pasca-terbit, lakukan **Pembatalan / Pencabutan Dokumen** (tercatat ke `official_number_cancellations`) lalu terbitkan dokumen revisi baru.

![Gambar Screenshot 11 — Pusat Persetujuan Nasional & Antrean SLA (`/persetujuan`)](../screenshots/11-pusat-persetujuan.png)
*Gambar Screenshot 11 — Pusat Persetujuan Nasional & Antrean SLA (`/persetujuan`)*

#### Alur 10 — Meninjau Antrean Pusat Persetujuan & Eksekusi Two-Person Approval (TPA)
- **Peran Terkait:** Koordinator Wilayah, Pengurus Nasional, Sekretariat Nasional, Wakil Super Admin, Penanggung Jawab, Super Admin
- **Tujuan:** Menyelesaikan antrean persetujuan sebelum batas `sla_due_at` dan menjaga pengendalian ganda (TPA) untuk aksi kritikal.
- **Persyaratan:** Izin `persetujuan`; bukan pembuat/pengaju permintaan yang sama.
- **Langkah-Langkah:**
  1. Buka `/persetujuan` (Pengurus Nasional dapat memfilter per bidang dengan parameter bidang aktif).
  2. Tinjau ringkasan entitas, riwayat persetujuan sebelumnya (`approval_history`), serta tenggat SLA.
  3. Pilih **Setujui**, **Minta Revisi**, atau **Tolak** (wajib alasan >= 4-5 huruf saat revisi/tolak).
  4. Untuk pengajuan TPA kritikal (misal elevasi peran, hapus permanen di Sampah, tutup angkatan, restore), konfirmasi dilakukan oleh pejabat kedua yang berbeda dengan pengaju.
- **Hasil yang Diharapkan:** Keputusan memicu sinkronisasi lintas modul secara atomik, menghentikan pengingat SLA, dan mengirim notifikasi ke pengaju.
- **Kesalahan Umum:** Mencoba menyetujui pengajuan yang dibuat oleh akun sendiri.
- **Solusi:** Teruskan peninjauan kepada pejabat berwenang lain sesuai hierarki bidang/wilayah (atau jalur *override* teraudit khusus `super_admin`).

![Gambar Screenshot 12 — Pusat Komunikasi & Ruang Obrolan 38 Provinsi (`/obrolan`)](../screenshots/12-ruang-obrolan.png)
*Gambar Screenshot 12 — Pusat Komunikasi & Ruang Obrolan 38 Provinsi (`/obrolan`)*

#### Alur 11 — Berkomunikasi di Ruang Obrolan 38 Provinsi, Saluran & DM Privat
- **Peran Terkait:** Seluruh Peran Internal Aktif (Alumni baca-saja selama 30 hari)
- **Tujuan:** Berkoordinasi lintas wilayah atau bidang secara aman tanpa mencampur DM pribadi maupun bukti pengaduan.
- **Persyaratan:** Akun aktif; keanggotaan ruang provinsi `room-prov-XX` ditetapkan otomatis berdasarkan `province_code`.
- **Langkah-Langkah:**
  1. Buka `/obrolan` dari menu utama.
  2. Pilih tab **Grup Wilayah** (`room-prov-XX`), **Saluran Resmi** (`/saluran/:slug`), atau **Pesan Langsung (DM)**.
  3. Pengurus pusat dan admin dapat memfilter anggota atau obrolan grup menurut angkatan (`?batchId=`).
  4. Kirim pesan teks atau lampiran yang diizinkan; apabila ingin bergabung ke grup undangan resmi, buka `/gabung/:token`.
- **Hasil yang Diharapkan:** Pesan tersampaikan seketika; seluruh DM tetap privat dari inspeksi peran lain bahkan dari Super Admin, sementara panggilan suara/video WebRTC tetap nonaktif (`HTTP 410`).
- **Kesalahan Umum:** Mencoba menghapus pesan obrolan yang telah ditandai sebagai bukti laporan perlindungan (`evidence_hold`), yang ditolak `HTTP 423`.
- **Solusi:** Pesan berstatus `evidence_hold` dilindungi hukum internal; tunggu hingga kasus di `/perlindungan` dinyatakan selesai secara resmi.

![Gambar Screenshot 13 — Pusat Email & 69 Templat HTML Resmi (`/email`)](../screenshots/13-pusat-email.png)
*Gambar Screenshot 13 — Pusat Email & 69 Templat HTML Resmi (`/email`)*

#### Alur 12 — Mengelola Templat Email HTML & Mengirim Kampanye Massal per Angkatan
- **Peran Terkait:** Super Admin, Wakil Super Admin, Sekretariat Nasional, Pengurus Nasional (sesuai izin `email`)
- **Tujuan:** Mengirim pengumuman atau undangan email bertata letak resmi *Dark Hero + Dual Logo* kepada segmen angkatan atau provinsi tertentu.
- **Persyaratan:** Izin modul `email`; bila mengirim ke alamat email nyata di produksi, pastikan variabel `SMTP_*` telah aktif (bila kosong berjalan di `sandbox_outbox`).
- **Langkah-Langkah:**
  1. Buka `/email`, tinjau 69 templat standar yang tersedia atau buat kampanye baru di `/email/kampanye/baru`.
  2. Gunakan hanya variabel *whitelist* resmi (misal `{{full_name}}`, `{{member_number}}`, `{{batch_name}}`)—seluruh nilai otomatis di-escape mencegah XSS.
  3. Tentukan segmen penerima menggunakan filter Angkatan (`batch_id`), Wilayah, atau Peran secara dinamis.
  4. Lakukan pratinjau/uji kirim satu email terlebih dahulu sebelum menekan **Jadwalkan / Kirim Kampanye**.
- **Hasil yang Diharapkan:** Email masuk ke `email_queue` dengan batas laju aman (`EMAIL_RATE_PER_MIN`, `EMAIL_BATCH_LIMIT`), menyertakan tautan `/berhenti-berlangganan` otomatis.
- **Kesalahan Umum:** Menganggap pengiriman gagal saat testing lokal tanpa SMTP padahal server menaruhnya aman di `sandbox_outbox`.
- **Solusi:** Periksa tab **Riwayat / Antrean Outbox** di `/email` untuk melihat status `sandbox_outbox` vs `sent` pada lingkungan produksi.

![Gambar Screenshot 14 — Studio Konten CMS, Redaksi Berita/Artikel/Opini & Galeri (`/studio-konten`)](../screenshots/14-studio-konten-cms.png)
*Gambar Screenshot 14 — Studio Konten CMS, Redaksi Berita/Artikel/Opini & Galeri (`/studio-konten`)*

#### Alur 13 — Menerbitkan Berita, Artikel, Opini, Galeri & Formulir Digital (CMS)
- **Peran Terkait:** Bidang Media/Publikasi, Sekretariat Nasional, Koordinator Wilayah (pengajuan daerah), Super Admin
- **Tujuan:** Mengelola publikasi portal publik melalui review berjenjang serta mengumpulkan data peserta lewat Form Builder dinamis.
- **Persyaratan:** Izin CMS/Studio Konten (`/studio-konten`, `/formulir-builder`, `/galeri-admin`).
- **Langkah-Langkah:**
  1. Buka `/studio-konten` untuk menulis Berita, Artikel, atau Opini (atau gunakan draf terkurasi bebas-PII dari Asisten Penulisan luring).
  2. Simpan draf, lengkapi metadata SEO & gambar dari `/pustaka-media`, lalu ajukan review (Korwil -> Pengurus Nasional).
  3. Setelah disetujui peninjau berbeda (anti *self-approval*), atur jadwal terbit pada `/kalendar-editorial`.
  4. Untuk survei atau pendaftaran, buat formulir pada `/formulir-builder`, atur tenggat buka/tutup otomatis, dan bagikan tautan `/formulir/:id`.
- **Hasil yang Diharapkan:** Artikel tampil di portal publik lengkap dengan JSON-LD, RSS Feed, dan Google News Sitemap; tanggapan formulir masuk ke dashboard analitik formulir.
- **Kesalahan Umum:** Menampilkan foto pelajar atau dokumen pribadi tanpa persetujuan (*consent*) atau melewati batas privasi publik.
- **Solusi:** Gunakan Pustaka Media yang sudah melewati kurasi, terapkan watermark galeri di `/galeri-admin`, dan hindari penulisan NIK/kontak pribadi di artikel.

#### Alur 14 — Penilaian Risiko Peserta <18 Tahun & Pelaporan Rahasia Perlindungan
- **Peran Terkait:** Seluruh Anggota & Penanggung Jawab Organisasi (`/perlindungan`)
- **Tujuan:** Menjamin keselamatan fisik dan psikologis peserta pelajar serta menyediakan kanal pengaduan aman anti konflik kepentingan.
- **Persyaratan:** Untuk kegiatan yang melibatkan peserta di bawah 18 tahun: wajib mencantumkan minimal **2 pendamping dewasa** serta pencatatan izin wali.
- **Langkah-Langkah:**
  1. Buka menu **Perlindungan** (`/perlindungan`).
  2. Sebelum kegiatan lapangan, isi form **Penilaian Risiko (Risk Assessment)** dan pastikan rasio pendamping dewasa >= 2 orang bila terdapat peserta <18 tahun.
  3. Apabila terjadi insiden lapangan atau dugaan pelanggaran etika (*whistleblowing*), buka tab **Laporan Rahasia**, pilih kategori insiden, dan unggah kronologi.
  4. Kirim laporan; sistem menerbitkan nomor tiket rahasia berformat `DPBI/ADU/...`.
- **Hasil yang Diharapkan:** Apabila laporan menyebut pejabat internal tertentu, mesin *conflict rerouting* secara otomatis membatasi hak lihat hanya kepada Penanggung Jawab / Wakil Super Admin yang tidak terlapor, dan bukti obrolan terkait dikunci status `evidence_hold`.
- **Kesalahan Umum:** Mengajukan proposal kegiatan luring anak di bawah 18 tahun hanya dengan 1 orang pendamping.
- **Solusi:** Tambahkan minimal 2 pendamping dewasa tersertifikasi/terdaftar pada penilaian risiko sebelum pelaksanaan.

![Gambar Screenshot 2 — Portal Verifikasi Publik Dokumen & Pemindai QR (`/verify`)](../screenshots/02-verifikasi-dokumen.png)
*Gambar Screenshot 2 — Portal Verifikasi Publik Dokumen & Pemindai QR (`/verify`)*

#### Alur 15 — Pelaporan Kendala Teknis 2-Arah & Verifikasi Publik Keaslian Dokumen
- **Peran Terkait:** Seluruh Pengguna (`/kendala`) & Masyarakat Umum (`/verify`)
- **Tujuan:** Menyelesaikan kendala teknis melalui tiket percakapan terstruktur serta memvalidasi keaslian SK/Sertifikat DPBI secara mandiri.
- **Persyaratan:** Untuk `/kendala`: akun login aktif. Untuk `/verify`: terbuka bebas tanpa login.
- **Langkah-Langkah:**
  1. Jika mengalami gangguan aplikasi, catat Kode Referensi `ERR-...` (bila muncul), buka `/kendala`, pilih kategori masalah, lampirkan tangkapan layar atau berkas `.docx/.xlsx`, lalu kirim tiket.
  2. Gunakan ruang percakapan 2-arah pada `/kendala/:id` bersama PIC (Super Admin) hingga masalah terselesaikan dan ditutup melalui konfirmasi bersama (*mutual-close*).
  3. Untuk memverifikasi dokumen resmi secara publik, buka `https://satu.dutapelajarberbudaya.web.id/verify`.
  4. Pilih salah satu dari 4 cara: ketik Nomor Surat/Kode Verifikasi, pindai QR dengan kamera (`jsQR`), unggah gambar QR, atau unggah berkas PDF/DOCX asli untuk pencocokan SHA-256.
- **Hasil yang Diharapkan:** Dokumen asli dialihkan ke rute kanonik `/verify/valid/:id` menampilkan metadata aman bebas-PII; dokumen dicabut diarahkan ke `/verify/invalid/:id` (`HTTP 410`).
- **Kesalahan Umum:** Mengunggah PDF hasil suntingan ulang atau kompilasi tangkapan layar untuk uji hash SHA-256.
- **Solusi:** Untuk berkas PDF yang sudah dicetak-pindai, gunakan metode ketik Nomor Surat atau pemindaian QR Code.

---

## BAB 8 — Panduan Khusus Super Admin
*Otoritas Teknis Tertinggi, 21 Area Pengendalian Strategis, Pagar Pengaman Aksi Berisiko Tinggi, dan Checklist Pra-Eksekusi*

### 8.1 Kedudukan & Tanggung Jawab Khusus Super Admin

Peran `super_admin` memegang kendali penuh atas keberlangsungan teknis, keamanan, integritas basis data, serta pemulihan darurat SATU DPBI. Karena besarnya dampak setiap tombol kendali yang tersedia bagi Super Admin, sistem membatasi fitur tertentu **secara eksklusif** hanya untuk peran ini (misalnya `sistem:restore`, manajemen `API Key`, rotasi rahasia integrasi, pemberian `temporary_permissions`, serta *override* TPA).

![Gambar Screenshot 5 — Dashboard Pengawasan Eksekutif & Analitik Dampak (`/dashboard`)](../screenshots/05-dashboard-pengawasan.png)
*Gambar Screenshot 5 — Dashboard Pengawasan Eksekutif & Analitik Dampak (`/dashboard`)*

![Gambar Screenshot 16 — Kontrol Sistem, Penyimpanan Privat, & Cadangan WAL-Safe (`/sistem`)](../screenshots/16-kontrol-sistem-backup.png)
*Gambar Screenshot 16 — Kontrol Sistem, Penyimpanan Privat, & Cadangan WAL-Safe (`/sistem`)*

![Gambar Screenshot 15 — API Integration Center Khusus Super Admin (`/pengaturan/integrasi`)](../screenshots/15-api-integration-center.png)
*Gambar Screenshot 15 — API Integration Center Khusus Super Admin (`/pengaturan/integrasi`)*

### 8.2 Rincian 21 Topik Operasional Wajib Super Admin

1. **1. Pengelolaan Akun & Kekebalan Super Admin**: Mengelola pembuatan, penangguhan, penguncian sementara (`locked_until`), dan pencabutan sesi di `/pengaturan/pengguna`. Sistem melindungi akun `super_admin` dari penurunan peran maupun penghapusan oleh siapa pun.
2. **2. Matriks Peran, Delegasi & Izin Temporer (`/pengaturan/hak-akses`, `/organisasi`)**: Memantau izin dasar 8 peran, mengaktifkan delegasi pejabat saat berhalangan, dan menerbitkan izin sementara bertanggal kedaluwarsa (`temporary_permissions`) untuk kebutuhan insidental.
3. **3. Tata Kelola Pengurus Wilayah & Korwil 38 Provinsi (`/pengurus-wilayah`)**: Menetapkan atau memutasi Koordinator Wilayah agar sinkronisasi otomatis ke `personnel`, `regional_chapters`, dan `room-prov-XX` berjalan konsisten.
4. **4. Manajemen Angkatan, Isolasi Non-Duta & Perpanjangan Alumni (`/angkatan`, `/alumni`)**: Memastikan peran struktural tetap bersih dari `batch_id`, mengawasi kuota angkatan, serta memperpanjang jendela akses 30 hari bagi alumni tertentu yang masih menyelesaikan berkas.
5. **5. Penetapan Pengaturan Sistem Kunci (`system_settings` — 39 Parameter)**: Mengelola `otp_required`, `session_ttl_hours`, `idle_timeout_minutes`, `invite_expiry_hours`, `doc_numbering_prefix`, `duta_auto_approve`, serta `inactive_reminder_daily_limit`.
6. **6. Konfigurasi Watermark & Segel Dokumen Resmi (`/pusat-dokumen`, `/sistem`)**: Mengatur teks watermark, gambar logo watermark (`watermark_logo_path`), opasitas, ukuran font, dan posisi untuk seluruh surat/sertifikat terbitan.
7. **7. Pengendalian Penomoran Dokumen & Audit Pembatalan**: Mengawasi antrean pengajuan `PGJ-YYYY-XXXX`, memantau `official_number_cancellations`, dan mencegah bentrokan nomor lintas tahun WIB.
8. **8. Eksekusi `SUPER_ADMIN_DIRECT_OVERRIDE_TPA`**: Dalam keadaan mendesak ketika persetujuan dua pimpinan (TPA) belum terpenuhi, Super Admin dapat mengeksekusi langsung aksi kritikal dengan mengisi alasan audit minimal 8 karakter (`SUPER_ADMIN_DIRECT_OVERRIDE_TPA`).
9. **9. Pencadangan WAL-Safe (`VACUUM INTO`) & Verifikasi SHA-256 (`/sistem`)**: Memicu pencadangan ZIP yang menyatukan DB WAL + `storage/private` + `manifest.json`, lalu mengunduh salinan *off-site*.
10. **10. Pemulihan Sistem Darurat (*Restore*) dengan Pengaman Ganda**: Memvalidasi arsip ZIP + SHA-256 + SQLite `integrity_check` dan membiarkan sistem membuat *Pre-Restore Safety Snapshot* sebelum mengganti basis data secara atomik.
11. **11. Pemantauan Kesehatan, Ruang Disk & Kesiapan Peluncuran (`/status-sistem`, `/kesiapan-peluncuran`)**: Memeriksa sisa disk (`statfs` agar tidak terkena `HTTP 507`), status WAL SQLite, ketersediaan Ghostscript/Poppler, dan kesiapan produksi.
12. **12. Audit Log & Pelacakan Error (`system_errors`, `/audit-log`)**: Menginvestigasi lonjakan `401/403/429/500`, menelusuri `reference_id` (`ERR-...`) dari laporan pengguna, dan memeriksa log perubahan sensitif yang bersifat *append-only*.
13. **13. Pusat Otomatisasi & Scheduler WIB (`/otomatisasi`)**: Memantau 19 *scheduled jobs* dan 14 *automation rules*, mengaktifkan/menonaktifkan job tertentu, dan memicu eksekusi manual saat dibutuhkan.
14. **14. Pusat Sampah & Penghapusan Permanen Terfilter (`/sampah`)**: Memulihkan data yang terhapus lunak (*soft delete*) atau membersihkan entri kedaluwarsa secara massal dengan perlindungan anti kesalahan.
15. **15. Pengendalian Mode Pemeliharaan (*Maintenance Mode*)**: Mengaktifkan pemeliharaan `HTTP 503` secara global maupun per target halaman spesifik (`maintenance_blocked_targets`) beserta jadwal dan kontak darurat, sembari tetap menjaga akses pemulihan `/superadmin-access`.
16. **16. Manajemen API Gateway v1 & Anti-SSRF (`/pengaturan/integrasi`)**: Menerbitkan/merotasi API Key per aplikasi mitra web, menetapkan 14 scope granular dan `allowed_domains`, menguji koneksi webhook dengan proteksi anti-SSRF, serta mengaudit `api_usage_logs`.
17. **17. Pengawasan Pusat Kendala 2-Arah (`/kendala`)**: Meninjau tiket masuk, menetapkan PIC penanganan per kategori, dan memastikan tiket ditutup lewat kesepakatan bersama (*mutual-close*).
18. **18. Pengawasan Perlindungan Peserta & Whistleblowing (`/perlindungan`)**: Memastikan laporan rahasia ber-`conflict rerouting` ditangani tanpa kebocoran ke pihak terlapor dan pesan bukti `evidence_hold` tidak terhapus.
19. **19. Pengelolaan Email Relay, 69 Templat & Pengingat Nonaktif**: Mengonfigurasi kesiapan SMTP relay, mengaudit kampanye email, serta memastikan rasio batasan harian email tetap sehat.
20. **20. Kurasi Portal Mitra Eksternal (`/mitra-kelola`)**: Menyetujui atau menonaktifkan akun mitra eksternal (`dpbi_partner_sid`), mengawasi masa berlaku MoU (`mou_expiry_scan`), dan memvalidasi kolaborasi.
21. **21. Tata Kelola CMS Portal Publik (`/pengaturan/cms`, `/studio-konten`, `/galeri-admin`)**: Mengaudit konten halaman publik, banner promosi, FAQ pusat bantuan, dan kebijakan privasi/ketentuan.

### 8.3 Pagar Pengaman Aksi Berisiko Tinggi & Checklist Pra-Eksekusi

> **[DANGER] Checklist Wajib Super Admin Sebelum Menjalankan Aksi Kritikal**
> (1) Pastikan Anda sudah mengunduh/membuat **Backup WAL-Safe terbaru** di `/sistem` sebelum melakukan *Restore*, *Bulk Delete Permanen*, *Migrasi Skema*, atau *Penutupan Angkatan*; (2) Catat tujuan tindakan secara jelas (minimal 8 karakter untuk *Override TPA*); (3) Untuk rotasi API Key atau pencabutan sesi massal, koordinasikan jadwal ke tim operasional melalui pengumuman/saluran resmi; (4) Jangan pernah menempelkan nilai rahasia (`.env`, API Key mentah, password, token cookie) ke dalam tiket kendala, chat, maupun dokumentasi.

---

## BAB 9 — Panduan Koordinator Wilayah
*Operasional Pembinaan 38 Provinsi, Verifikasi Berkas & LKL Daerah, Laporan Bulanan Korwil, serta Batas Tegas Wewenang*

### 9.1 Lingkup Kerja & Tugas Rutin Koordinator Wilayah

Koordinator Wilayah (`koordinator_wilayah`) adalah ujung tombak pelaksanaan program DPBI di tingkat provinsi. Setiap akun Koordinator Wilayah diikat secara kriptografis dan logika basis data pada **satu `province_code`** (dari 38 provinsi Indonesia). Anda memegang lima tanggung jawab operasional utama:

- **Pengajuan & Pembinaan Duta Provinsi**: Mengajukan calon akun Duta daerah (`account_requests`), memeriksa dan memverifikasi kelengkapan berkas (`pasFoto`, `kartuPelajar`, `suratSekolah`, `izinWali`, `suratKesediaan`) pada `/personalia`.
- **Persetujuan Proposal Lokal Risiko Rendah**: Meninjau dan menyetujui proposal kegiatan Duta di provinsinya yang berkategori risiko rendah, tanpa identitas DPBI nasional, dan tanpa izin eksternal (`amr-3`).
- **Verifikasi LKL & Pengawasan Kepatuhan H+7**: Memeriksa foto, lokasi, dan rincian realisasi LKL Duta di provinsinya sebelum diteruskan atau diselesaikan.
- **Pelaporan Bulanan Koordinator (`/laporan-koordinator`)**: Menyusun laporan perkembangan provinsi secara berkala untuk dievaluasi oleh Pengurus Nasional Bidang Pengembangan Wilayah dan Sekretariat Nasional.
- **Moderasi Ruang Obrolan Provinsi (`room-prov-XX`) & Artikel Wilayah**: Memfasilitasi koordinasi di ruang obrolan provinsinya dan meninjau draf berita/kegiatan dari Duta daerah sebelum naik ke review Pengurus Nasional.

### 9.2 Batas Tegas Kewenangan Koordinator Wilayah vs Super Admin

**Tabel 9.1 — Perbandingan Batas Kewenangan Koordinator Wilayah terhadap Super Admin**

| Aspek Operasional | Koordinator Wilayah (`koordinator_wilayah`) | Super Admin (`super_admin`) |
| --- | --- | --- |
| Cakupan Wilayah Data | Hanya 1 provinsi sesuai `province_code` akun (`HTTP 403` jika mengakses provinsi lain). | Seluruh 38 provinsi dan tingkat nasional. |
| Penentuan Peran Strategis & Akun Admin | Hanya mengajukan akun Duta wilayah; tidak dapat mengangkat Pengurus Nasional atau mengubah peran struktural. | Penuh: membuat, memutasi, membekukan, dan mendelegasikan peran (kecuali sesama `super_admin`). |
| Persetujuan Proposal Risiko Tinggi / Identitas DPBI | Dapat meninjau awal, namun otoritas akhir otomatis dirutekan ke Pengurus Nasional. | Dapat meninjau atau melakukan *override* beralasan pada kondisi darurat. |
| Dokumen Resmi Nasional & Sertifikat Massal | Mengelola surat wilayah/rekomendasi sesuai izin, namun penomoran SK/Sertifikat nasional dikelola Seknas/Pusat. | Penuh atas penomoran, watermark, pencabutan dokumen, dan sertifikat ZIP. |
| Sistem, Backup, Restore, API Key & Maintenance | Tidak memiliki akses ke `/sistem`, `/otomatisasi`, `/audit-log`, maupun `/pengaturan/integrasi`. | Eksklusif sepenuhnya berada di tangan Super Admin. |

---

## BAB 10 — Panduan Duta & Alumni
*Hak dan Kewajiban Duta Pelajar Berbudaya, Etika Perlindungan Peserta, Jendela Akses Alumni 30 Hari, serta Ekspor Portofolio*

### 10.1 Panduan Operasional Duta Aktif (`role: duta`)

Sebagai pelaksana utama misi kebudayaan dan pendidikan pelajar, Duta aktif menjalankan tiga siklus inti di SATU DPBI: **melengkapi identitas dan dokumen syarat**, **merencanakan serta melaporkan kegiatan (Proposal → LKL)**, dan **berpartisipasi aktif secara tertib di ruang komunikasi wilayah**.

- **Kelengkapan Identitas & Verifikasi**: Segera setelah aktivasi `/aktivasi`, unggah seluruh 5 berkas wajib Duta (`pasFoto`, `kartuPelajar`, `suratSekolah`, `izinWali`, `suratKesediaan`) di `/profil`. Jika berkas ditolak atau diminta revisi, perbaiki segera sesuai catatan Korwil.
- **Kepatuhan Proposal & LKL**: Jangan melaksanakan kegiatan mengatasnamakan DPBI sebelum proposal disetujui di `/proposal`. Selesai kegiatan, wajib mengunggah LKL maksimal **H+7** di `/laporan-kegiatan` beserta foto dan bukti pelaksanaan.
- **Perlindungan Peserta (<18 Tahun)**: Setiap kegiatan yang dihadiri pelajar di bawah usia 18 tahun wajib memenuhi syarat **minimal 2 pendamping dewasa** serta melampirkan persetujuan orang tua/wali.
- **Etika Komunikasi Digital**: Gunakan ruang obrolan provinsi (`room-prov-XX`) dan kanal DM secara santun. Dilarang membagikan data pribadi pelajar lain ke ruang publik atau media sosial tanpa izin.

### 10.2 Transisi Alumni, Jendela Akses 30 Hari & Ekspor Portofolio (`/alumni`)

Setelah masa bakti angkatan berakhir dan angkatan ditutup melalui mekanisme persetujuan resmi, akun Duta secara otomatis beralih menjadi peran `alumni`. Untuk menjaga keseimbangan antara hak apresiasi alumni dan keamanan data aktif pelajar baru, sistem menerapkan kebijakan **Jendela Akses Alumni 30 Hari**:

**Tabel 10.1 — Lini Masa Otomatis Jendela Akses Alumni 30 Hari (`alumni_retention_window`)**

| Hari Sejak Transisi Alumni | Status Akun (`account_status`) | Pengingat & Kemampuan Akses Sistem |
| --- | --- | --- |
| Hari 1 s.d. Hari 22 | `aktif` (peran `alumni`) | Akses **baca-saja** pada riwayat pribadi, ruang `/alumni`, `/arsip`, dan unduh PDF sertifikat serta rekap portofolio kegiatan pribadi. |
| Hari 23 (H-7 Berakhir) | `aktif` (peran `alumni`) | Scheduler `alumni_retention_window` (01:00 WIB) mengirim notifikasi pengingat pertama untuk segera mengunduh seluruh sertifikat dan portofolio. |
| Hari 27 (H-3 Berakhir) | `aktif` (peran `alumni`) | Pengingat kedua dikirim melalui notifikasi internal dan antrean email resmi agar tidak melewatkan tenggat pengarsipan mandiri. |
| Hari 30 (Hari Terakhir) | `aktif` (peran `alumni`) | Peringatan terakhir sebelum penguncian otomatis jendela akses. |
| Hari ke-31 dst. | `arsip_terkunci` | Akses login dibekukan otomatis demi keamanan arsip lama. Portal publik `/verify/:id` tetap mengonfirmasi keaslian sertifikat alumni selamanya, dan Super Admin dapat membuka/memperpanjang akses sementara jika ada kebutuhan khusus. |

---

## BAB 11 — Sistem Dokumen & Administrasi Digital
*13 Jenis Dokumen Resmi, Penomoran WIB Atomik, DOCX Parser, Watermark, TTE Internal QR, dan Portal Verifikasi Publik Tanpa PII*

### 11.1 Siklus Hidup Dokumen Resmi & Tanda Tangan Elektronik Internal

SATU DPBI menyatukan seluruh alur penerbitan surat keputusan, surat tugas, berita acara, surat kerja sama, dan sertifikat melalui modul **Pusat Dokumen Resmi** (`/pusat-dokumen`). Sistem memisahkan tahap **Pengajuan (`PGJ-YYYY-XXXX`)**, **Penomoran Atomik Berbasis Asia/Jakarta (WIB)**, **Pengesahan + TTE Internal Ber-QR**, hingga **Distribusi ke Profil Penerima dan Verifikasi Publik**.

![Diagram 8 — Alur Dokumen Resmi, Penomoran WIB, TTE Internal & Portal Verifikasi Publik](../diagrams/08-alur-dokumen-tte-verifikasi.svg)
*Diagram 8 — Alur Dokumen Resmi, Penomoran WIB, TTE Internal & Portal Verifikasi Publik*

**Tabel 11.1 — Katalog 13 Jenis Dokumen Resmi (`official_document_types`)**

| Kode Jenis | Nama Dokumen Resmi | Kategori | Tautan Penerima |
| --- | --- | --- | --- |
| `BA` | — | persuratan | Opsional / Kolektif |
| `PNG` | — | persuratan | Opsional / Kolektif |
| `MEMO` | — | persuratan | Opsional / Kolektif |
| `PRO` | — | proposal | Opsional / Kolektif |
| `PK` | — | sertifikat | Opsional / Kolektif |
| `EDR` | — | persuratan | Opsional / Kolektif |
| `SK` | — | persuratan | Opsional / Kolektif |
| `KS` | — | persuratan | Opsional / Kolektif |
| `KET` | — | persuratan | Opsional / Kolektif |
| `PM` | — | persuratan | Opsional / Kolektif |
| `INT` | — | persuratan | Opsional / Kolektif |
| `ST` | — | persuratan | Opsional / Kolektif |
| `UND` | — | persuratan | Opsional / Kolektif |

**Tabel 11.2 — Katalog 4 Kategori Sertifikat (`document_certificate_types`)**

| Kode Sertifikat | Nama Kategori | Keterangan Penggunaan |
| --- | --- | --- |
| `KP` | — | Tugas dan kontribusi sebagai panitia pelaksana kegiatan resmi DPBI |
| `PG` | — | Apresiasi khusus atas prestasi, kontribusi budaya, atau pengabdian unggul |
| `PK` | — | Penetapan pengukuhan atau penghargaan resmi Duta Pelajar Berbudaya Indonesia |
| `PT` | — | Keikutsertaan aktif dalam seminar, lokakarya, festival, atau program resmi DPBI |

### 11.2 Penomoran WIB, Penguncian Pasca-Terbit, Watermark & Verifikasi Publik

- **Penomoran WIB & Anti-Duplikasi**: Nomor surat dihitung secara atomik di SQLite berdasarkan zona waktu `Asia/Jakarta` dan prefiks `doc_numbering_prefix`. Jika nomor dibatalkan, catatan pembatalan tersimpan permanen di `official_number_cancellations` agar tidak memicu celah audit.
- **DOCX Parser & Sertifikat Massal ZIP**: Operator dapat mengunggah draf `.docx` untuk diekstrak menjadi isi dokumen resmi atau menerbitkan puluhan sertifikat sekaligus dalam satu arsip `.zip` (`document_batches`).
- **Watermark Terkonfigurasi & Kunci Lampiran (`HTTP 409`)**: Setelah dokumen berstatus `diterbitkan`, lampiran terkunci permanen (`HTTP 409 Conflict`) dan seluruh hasil PDF menyertakan tanda air (*watermark*) logo/teks serta kode QR PNG beresolusi tinggi.
- **Portal Verifikasi Publik (`/verify` & `HTTP 410`)**: Masyarakat dan mitra memverifikasi keaslian dokumen melalui 4 jalur (input kode surat, kamera QR `jsQR`, unggah gambar QR, atau unggah PDF/DOCX untuk pencocokan SHA-256). Domain warisan `verify.dutapelajarberbudaya.web.id` otomatis diarahkan ke `satu.dutapelajarberbudaya.web.id/verify`. Dokumen sah tampil di `/verify/valid/:id` bebas PII; dokumen dicabut tampil di `/verify/invalid/:id` dan unduhan diblokir `HTTP 410 Gone`.
- **Pustaka Publik vs Dokumen Pribadi**: Dokumen/SOP bertanda publik tampil di `/pustaka-dokumen` & `/pustaka-sop`, sedangkan berkas syarat pribadi anggota (`personnel_documents`) tersimpan privat pada `storage/private/`.

---

## BAB 12 — Sistem Komunikasi, Email & Redaksi Informasi
*Ruang Obrolan 38 Provinsi, DM Terisolasi, Perlindungan Evidence Hold, 69 Templat Email HTML, Studio Konten CMS & Tiket Kendala*

### 12.1 Arsitektur Terpadu Komunikasi & Notifikasi WIB

SATU DPBI mengintegrasikan empat kanal komunikasi resmi: **Pusat Obrolan (`/obrolan`)**, **Pengumuman & Ticker Terjadwal (`/pengumuman`)**, **Studio Konten Redaksi (`/studio-konten`)**, dan **Pusat Email 69 Templat (`/email`)**, seluruhnya terhubung ke mesin notifikasi idempoten (`createNotificationIdempotent()`) yang menghormati *Quiet Hours* serta zona waktu WIB.

![Diagram 9 — Alur Komunikasi, Ruang Obrolan 38 Provinsi, Email & Notifikasi WIB](../diagrams/09-alur-komunikasi-notifikasi.svg)
*Diagram 9 — Alur Komunikasi, Ruang Obrolan 38 Provinsi, Email & Notifikasi WIB*

### 12.2 Ruang Obrolan, Pusat Email 69 Templat, CMS Redaksi & Pusat Kendala

#### A. Ruang Obrolan 38 Provinsi, Isolasi DM & Evidence Hold

Terdapat 38 ruang grup provinsi otomatis (`room-prov-XX`) yang keanggotaannya disinkronkan saat aktivasi maupun mutasi wilayah. Pimpinan dapat menyaring peserta menurut angkatan (`?batchId=`). Pesan langsung (*Direct Message* / DM) diisolasi secara ketat antarpeserta percakapan bahkan tidak dapat diintip oleh Super Admin. Pesan yang menjadi bukti pelaporan perlindungan ditandai `evidence_hold` dan dilindungi dari penghapusan dengan status `HTTP 423 Locked`. Sesuai kebijakan v4.12.0, fitur panggilan WebRTC dan rekaman suara baru dinonaktifkan permanen (`HTTP 410 Gone`).

#### B. Pusat Email (69 Templat HTML) & 30 Variabel Whitelist

Seluruh email keluar memakai kerangka tabel HTML *Dark Hero + Dual Logo* (tahan terhadap klien email desktop/seluler) dengan 30 variabel ter-*whitelist* serta proteksi XSS. Pengiriman massal mendukung filter angkatan dinamis dan tautan berhenti berlangganan (`/berhenti-berlangganan`).

**Tabel 12.1 — Sebaran Kategori 69 Templat Email Resmi (`email_templates`)**

| Kategori Templat | Jumlah | Contoh Kunci Templat |
| --- | --- | --- |
| **Akun & Keamanan** | 14 | `Undangan Aktivasi Akun Resmi SATU DPBI`, `Konfirmasi Pengajuan Permohonan Akun Duta`, `Kirim Ulang Undangan Aktivasi Akun`, `Permintaan Perbaikan Data Permohonan Akun Duta`, `Pemberitahuan Penolakan Permohonan Akun Duta`, `Pemberitahuan Penangguhan Sementara Akses Akun`, ... (+8) |
| **Program & Kegiatan** | 3 | `Konfirmasi Jadwal & Pelaksanaan Kegiatan Resmi`, `Pembukaan Partisipasi Program Unggulan Nasional DPBI`, `Pembaruan Status & Evaluasi Program Kerja` |
| **Organisasi & Penugasan** | 9 | `Pengingat Tenggat Tugas, Proposal & Laporan Bulanan`, `Surat Keputusan & Penetapan Jabatan Resmi`, `Pemberitahuan Perubahan / Rotasi Jabatan`, `Berita Acara Serah Terima Jabatan Koordinator Wilayah`, `Konfirmasi Verifikasi Berkas Personalia Diterima`, `Permintaan Melengkapi Berkas Personalia`, ... (+3) |
| **Laporan & Evaluasi** | 7 | `Status Pemeriksaan LKL / Laporan Koordinator`, `Rekapitulasi Bulanan Operasional Wilayah & Program`, `Pengingat Pelaporan Kegiatan Lapangan (LKL) Pasca-Acara`, `Konfirmasi Laporan Kegiatan Lapangan (LKL) Resmi Diterima`, `Pemberitahuan Hasil Evaluasi Kinerja Berkala`, `Pengingat Rutin Laporan Bulanan Koordinator (Tanggal 5)`, ... (+1) |
| **Komunikasi Nasional** | 7 | `Pengumuman Resmi Organisasi DPBI`, `Undangan Rapat Koordinasi Nasional / Wilayah`, `Edaran Standar Perlindungan Peserta Didik (Safeguarding)`, `Konfirmasi Tindak Lanjut Laporan Perlindungan / Pengaduan`, `Pemberitahuan Perubahan Jadwal / Agenda Organisasi`, `Konfirmasi Tiket Kendala Teknis / Operasional Diterima`, ... (+1) |
| **Dokumen & Alumni** | 6 | `Informasi Transisi & Jendela Akses Arsip Alumni`, `Pengingat Batas Akses Arsip Alumni Tersisa 7 Hari`, `Pemberitahuan Penerbitan Surat Keputusan / Sertifikat Resmi`, `Pemberitahuan Pembaruan SOP & Pedoman Organisasi`, `Penyampaian Surat Dinas / Korespondensi Resmi DPBI`, `Pemberitahuan Pengarsipan Resmi Angkatan & Ringkasan Kinerja` |
| **Persetujuan & Alur Kerja** | 9 | `Eskalasi Batas Waktu (SLA) Pemeriksaan Pengajuan`, `Konfirmasi Pengiriman Ulang Revisi Diterima Sistem`, `Proposal Lolos Pemeriksaan Administrasi Awal`, `Keputusan Pengajuan Pengecualian Verifikasi Lokasi`, `Pemberitahuan Pelimpahan Wewenang Persetujuan Sementara`, `Notifikasi Pengajuan Proposal / Permohonan Baru`, ... (+3) |
| **Dokumen & Verifikasi** | 8 | `Konfirmasi Pengajuan Verifikasi Dokumen Diterima`, `Permintaan Revisi Dokumen Resmi`, `Pemberitahuan Dokumen Resmi Disetujui & Ditandatangani`, `Pemberitahuan Penolakan Pengajuan Dokumen`, `Pemberitahuan Penerbitan & Aktivasi Verifikasi Publik Dokumen`, `Pemberitahuan Pencabutan Dokumen Resmi Organisasi`, ... (+2) |
| **Formulir & Publikasi** | 2 | `Pembaruan Status Editorial Berita & Artikel`, `Undangan Pengisian Formulir Digital Resmi` |
| **Pengingat Aktivitas** | 3 | `Pengingat Agenda & Pembaruan Tugas (14 Hari Tidak Aktif)`, `Pengingat Aktivitas Bulanan & Kesiapan Akses Akun (30 Hari)`, `Pengingat Hangat Akun Tidak Aktif (7 Hari)` |
| **Kemitraan Eksternal** | 1 | `Pembaruan Status Kemitraan & Proposal Mitra` |

#### C. Studio Konten CMS, RSS/SEO & Pusat Kendala 2-Arah

Redaksi Berita, Artikel, dan Opini menerapkan alur peninjauan berjenjang anti *self-approval* (Korwil -> Pengurus Nasional), dilengkapi RSS Feed, Google News Sitemap, serta JSON-LD. Sementara itu, **Pusat Kendala (`/kendala/:id`)** menyediakan percakapan 2-arah teraudit dengan lampiran `.docx/.xlsx`, perutean otomatis kategori ke PIC Super Admin, dan mekanisme tutup bersama (*mutual-close*).

---

## BAB 13 — Sistem API & Integrasi Eksternal
*Gateway API v1 Ber-14 Scope, Keamanan Bearer Key SHA-256 & Anti-SSRF, Validasi Google Drive, SMTP Relay, serta Status Integrasi Pihak Ketiga*

### 13.1 Arsitektur Gateway API v1 (`/api/v1/*`) & API Integration Center

Untuk menghubungkan SATU DPBI dengan situs web organisasi atau aplikasi pendukung secara aman tanpa membuka akses langsung ke database, versi 4.12–4.13 menyediakan **API Integration Center** (`/pengaturan/integrasi`) yang **eksklusif hanya dapat diakses oleh Super Admin** (`HTTP 403` bagi peran lain).

![Diagram 10 — Alur Gateway API v1 (14 Scope) & Integrasi Eksternal Terkendali](../diagrams/10-alur-integrasi-api-v1.svg)
*Diagram 10 — Alur Gateway API v1 (14 Scope) & Integrasi Eksternal Terkendali*

**Tabel 13.1 — Daftar 14 Scope Resmi Gateway API v1 (`server/routes_api_gateway.ts`)**

| Kelompok Scope | Nama Scope & Endpoint | Metode & Pengamanan |
| --- | --- | --- |
| 10 Scope Publik (Read-Only) | `public:org`, `public:regions`, `public:coordinators`, `public:directory`, `public:partners`, `public:programs`, `public:announcements`, `public:publications`, `public:gallery`, `public:verify` | `GET /api/v1/*` — Bebas PII sensitif; menjaga isolasi Non-Duta; dicatat ke `api_usage_logs`. |
| 4 Scope Integrasi Dua Arah | `integrations:members:read`, `integrations:members:write`, `integrations:applications:read`, `integrations:applications:write` | `GET/POST/PATCH /api/v1/integrations/members` & `/applications` — Wajib Bearer Key + CORS `allowed_domains` + Sliding Rate Limit. |

### 13.2 Status Jujur Seluruh Integrasi Eksternal di Kode Aktual

**Tabel 13.2 — Audit Kesiapan & Status Nyata Integrasi Eksternal v4.13.0**

| Integrasi | Status di Repository v4.13.0 | Mekanisme & Keterangan Teknis |
| --- | --- | --- |
| **API Gateway v1 & Anti-SSRF Test Connection** | Terimplementasi Penuh | Key di-hash SHA-256 (tampil mentah 1x saja), key via URL query ditolak `HTTP 401`, `test-connection` memblokir `localhost`/`127.0.0.1`/IP privat (`HTTP 422`). |
| **SMTP Email Relay (Nodemailer)** | Siap Produksi (Bergantung Env) | Mengirim email nyata bila `SMTP_HOST`, `SMTP_USER`, `SMTP_PASS` diisi; bila kosong otomatis masuk `sandbox_outbox` aman. |
| **Google Drive Links** | Parsial / Verifikasi URL + Key Opsional | Validasi URL HTTPS `drive/docs.google.com` & ID berkas aktif. Uji akses daring memakai `GOOGLE_DRIVE_API_KEY`; OAuth upload penuh **BELUM TERIMPLEMENTASI**. |
| **Gemini AI (`GEMINI_API_KEY`)** | **BELUM TERIMPLEMENTASI** di Runtime | Asisten penulisan (`/api/v47/writing-assistant/draft`) memakai templat kurasi luring + `redactPiiText()`, belum memanggil Gemini API eksternal. |
| **Integrasi Kemendikdasmen** | Dinonaktifkan Permanen | `KEMENDIKDASMEN_INTEGRATION_ENABLED=false`; tombol dan rute antarmukanya telah dihapus dari UI. |

---

## BAB 14 — Database & Mekanisme Penyimpanan
*Arsitektur SQLite Mode WAL (182 Tabel Aktual), Relasi Entitas Inti, Penyimpanan Berkas Deduplikasi SHA-256, dan Riwayat 41 Migrasi*

### 14.1 Struktur Basis Data SQLite Mode WAL vs Referensi Skema MySQL

SATU DPBI v4.13.0 mengoperasikan mesin basis data tertanam **`node:sqlite` bawaan Node.js 22+** dengan konfigurasi `PRAGMA journal_mode = WAL`, `PRAGMA foreign_keys = ON`, dan `busy_timeout`. Pada basis data aktif saat pedoman ini disusun, tercatat tepat **182 tabel operasional** yang dikelola oleh **41 skrip migrasi idempoten**. Meskipun terdapat berkas `database/schema_mysql.sql`, berkas tersebut hanya memuat **86 tabel** referensi historis dari era v4.4.0 dan **tidak terdapat adapter runtime MySQL** pada versi ini.

![Diagram 6 — ERD Hubungan Entitas Inti Basis Data SATU DPBI (182 Tabel Aktual)](../diagrams/06-erd-database-utama.svg)
*Diagram 6 — ERD Hubungan Entitas Inti Basis Data SATU DPBI (182 Tabel Aktual)*

![Diagram 11 — Alur Pencadangan WAL-Safe (`VACUUM INTO`) & Pemulihan Darurat (Restore)](../diagrams/11-alur-backup-restore.svg)
*Diagram 11 — Alur Pencadangan WAL-Safe (`VACUUM INTO`) & Pemulihan Darurat (Restore)*

### 14.2 Mekanisme Penyimpanan Berkas Privat & Backup ZIP SHA-256

- **Penyimpanan Privat & Deduplikasi**: Berkas unggahan pengguna disimpan di `storage/private/` menggunakan penamaan aman berbasis hash konten SHA-256 dan metadata di tabel `stored_files`, sehingga berkas identik tidak memenuhi disk ganda dan tidak pernah dapat diakses langsung tanpa izin sesi.
- **Pencadangan Konsisten Mode WAL**: Saat membuat backup di `/sistem`, server mengunci proses (`HTTP 409` jika bersamaan), mengecek ruang disk lewat `statfs` (`HTTP 507` jika penuh), menjalankan `VACUUM INTO` untuk membekukan transaksi `-wal` dan `-shm` secara konsisten ke file tunggal bersih, menguji `PRAGMA integrity_check = ok` dan `foreign_key_check = 0`, lalu mengemasnya bersama `storage/private/` dan `manifest.json` ke dalam arsip ZIP di `storage/backups/`.

### 14.3 Riwayat Lengkap 41 Migrasi Skema Database (`schema_migrations`)

Seluruh 41 versi migrasi berikut dieksekusi secara idempoten saat inisialisasi `getDb()` dan dapat diverifikasi oleh pengujian otomatis `server/migration.verify.test.ts`:

**Tabel 14.1 — Daftar Lengkap Migrasi Database Versi 1 s.d. 41**

| Versi | Nama Migrasi (`schema_migrations.name`) | Ringkasan Perubahan Skema |
| --- | --- | --- |
| 1 | `baseline_satu_dpbi_v4` | Fondasi skema, RBAC, sesi, email 18 templat, OTP, trusted device & scheduler. |
| 2 | `security_hardening_file_grants_and_24h_session_cap` | Fondasi skema, RBAC, sesi, email 18 templat, OTP, trusted device & scheduler. |
| 3 | `connected_workflow_linkage_and_email_center` | Fondasi skema, RBAC, sesi, email 18 templat, OTP, trusted device & scheduler. |
| 4 | `personnel_account_invitation_separation` | Fondasi skema, RBAC, sesi, email 18 templat, OTP, trusted device & scheduler. |
| 5 | `org_structure_and_programs` | Fondasi skema, RBAC, sesi, email 18 templat, OTP, trusted device & scheduler. |
| 6 | `approval_history_and_programs_sync` | Fondasi skema, RBAC, sesi, email 18 templat, OTP, trusted device & scheduler. |
| 7 | `email_18_templates_and_html` | Fondasi skema, RBAC, sesi, email 18 templat, OTP, trusted device & scheduler. |
| 8 | `correspondence_and_document_versioning` | Fondasi skema, RBAC, sesi, email 18 templat, OTP, trusted device & scheduler. |
| 9 | `handover_package_and_location_proof` | Fondasi skema, RBAC, sesi, email 18 templat, OTP, trusted device & scheduler. |
| 10 | `maintenance_and_versioning_settings` | Fondasi skema, RBAC, sesi, email 18 templat, OTP, trusted device & scheduler. |
| 11 | `support_tickets_and_error_center` | Fondasi skema, RBAC, sesi, email 18 templat, OTP, trusted device & scheduler. |
| 12 | `idempotency_optimistic_concurrency_and_soft_delete` | Fondasi skema, RBAC, sesi, email 18 templat, OTP, trusted device & scheduler. |
| 13 | `user_preferences_and_accessibility` | Fondasi skema, RBAC, sesi, email 18 templat, OTP, trusted device & scheduler. |
| 14 | `master_directive_email_attachments_queue_lifecycle_policy` | Fondasi skema, RBAC, sesi, email 18 templat, OTP, trusted device & scheduler. |
| 15 | `public_promotional_banners_and_visual_overhaul` | Fondasi skema, RBAC, sesi, email 18 templat, OTP, trusted device & scheduler. |
| 16 | `otp_login_batch100_document_lifecycle_maintenance_lock` | Fondasi skema, RBAC, sesi, email 18 templat, OTP, trusted device & scheduler. |
| 17 | `trusted_devices_maintenance_404_dual_logo_email` | Fondasi skema, RBAC, sesi, email 18 templat, OTP, trusted device & scheduler. |
| 18 | `persistent_email_scheduler_and_indexes` | Fondasi skema, RBAC, sesi, email 18 templat, OTP, trusted device & scheduler. |
| 19 | `v42_helpdesk_2way_emergency_two_person_and_scheduling` | Helpdesk 2-arah, TPA, Pusat Dokumen TTE, watermark, form dinamis, portal mitra & CMS. |
| 20 | `v43_official_document_center_tte_qr_verify_bulk_and_inactive_reminders` | Helpdesk 2-arah, TPA, Pusat Dokumen TTE, watermark, form dinamis, portal mitra & CMS. |
| 21 | `v44_configurable_certificate_types` | Helpdesk 2-arah, TPA, Pusat Dokumen TTE, watermark, form dinamis, portal mitra & CMS. |
| 22 | `v44_audit_forensic_reconstruction` | Helpdesk 2-arah, TPA, Pusat Dokumen TTE, watermark, form dinamis, portal mitra & CMS. |
| 23 | `v47_watermark_config_and_visual_audit_diff` | Helpdesk 2-arah, TPA, Pusat Dokumen TTE, watermark, form dinamis, portal mitra & CMS. |
| 24 | `v47_superadmin_temp_permissions_and_war_room` | Helpdesk 2-arah, TPA, Pusat Dokumen TTE, watermark, form dinamis, portal mitra & CMS. |
| 25 | `v47_dynamic_forms_partner_portal_and_portfolios` | Helpdesk 2-arah, TPA, Pusat Dokumen TTE, watermark, form dinamis, portal mitra & CMS. |
| 26 | `v47_cms_blog_gallery_faq_bi_snapshots_and_excel_logs` | Helpdesk 2-arah, TPA, Pusat Dokumen TTE, watermark, form dinamis, portal mitra & CMS. |
| 27 | `v47_recovery_full_cms_comms_forms_partners_portfolios` | Redaksi berita/artikel/opini, galeri, obrolan 38 provinsi, DM, channel & sampah terfilter. |
| 28 | `v48_article_workflow_seo_gallery_video_forms_partner_portfolio` | Redaksi berita/artikel/opini, galeri, obrolan 38 provinsi, DM, channel & sampah terfilter. |
| 29 | `v49_addendum_berita_artikel_forms_watermark_analytics` | Redaksi berita/artikel/opini, galeri, obrolan 38 provinsi, DM, channel & sampah terfilter. |
| 30 | `v49_final_complete_workflows_editorial_partner_doc_email` | Redaksi berita/artikel/opini, galeri, obrolan 38 provinsi, DM, channel & sampah terfilter. |
| 31 | `v410_comprehensive_refinement_partner_editorial_promo_watermark_korwil` | Redaksi berita/artikel/opini, galeri, obrolan 38 provinsi, DM, channel & sampah terfilter. |
| 32 | `v410_scheduler_digest_chat_watermark_pdf_trash_workdrafts` | Redaksi berita/artikel/opini, galeri, obrolan 38 provinsi, DM, channel & sampah terfilter. |
| 33 | `v410_paripurna_comms_hub_dm_groups_channels_partner_tasks` | Redaksi berita/artikel/opini, galeri, obrolan 38 provinsi, DM, channel & sampah terfilter. |
| 34 | `v411_comprehensive_master_upgrade` | Peningkatan terpadu v4.11, multi-penandatangan, tinjauan nomor & pustaka SOP publik. |
| 35 | `v411_section_f_advanced_communications` | Peningkatan terpadu v4.11, multi-penandatangan, tinjauan nomor & pustaka SOP publik. |
| 36 | `v411_audit_doc_types_chat_automation_completion` | Peningkatan terpadu v4.11, multi-penandatangan, tinjauan nomor & pustaka SOP publik. |
| 37 | `v411_final_release_version_and_audit` | Peningkatan terpadu v4.11, multi-penandatangan, tinjauan nomor & pustaka SOP publik. |
| 38 | `v411_audit_multisign_numberreview_publicdocs_sop` | Peningkatan terpadu v4.11, multi-penandatangan, tinjauan nomor & pustaka SOP publik. |
| 39 | `v412_release_integration_hardening_and_version` | Hardening v4.12–v4.13, API Gateway 14 scope, isolasi Non-Duta, Drive & backup WAL. |
| 40 | `v412_portal_org_partners_api_gateway` | Hardening v4.12–v4.13, API Gateway 14 scope, isolasi Non-Duta, Drive & backup WAL. |
| 41 | `v413_full_integration_sync_rbac_drive_chat_backup` | Hardening v4.12–v4.13, API Gateway 14 scope, isolasi Non-Duta, Drive & backup WAL. |

---

## BAB 15 — Otomatisasi & Penjadwal (Scheduler WIB)
*Arsitektur Central Scheduler & Email Worker, Cron Hosting Passenger, Retry Exponential Backoff, serta Katalog 19 Job & 14 Aturan Otomatis*

### 15.1 Mekanisme Penjadwalan Terpusat Berbasis Asia/Jakarta (WIB)

Agar proses organisasi berjalan presisi tanpa ketergantungan pada zona waktu server hosting (yang sering kali UTC), seluruh penghitungan tenggat, pengingat H+7 LKL, jendela alumni 30 hari, serta ringkasan email harian/mingguan memakai acuan resmi **Waktu Indonesia Barat (`Asia/Jakarta`)**.

- **Timer Internal Runtime**: `server/scheduler.ts` menjalankan siklus pemeriksaan setiap **60 detik**, sedangkan pekerja antrean email (`server/email.ts`) memeriksa antrean setiap **30 detik** selama proses Node.js aktif.
- **Pemicu Eksternal Ramah Passenger**: Karena cPanel Phusion Passenger dapat menidurkan proses Node.js ketika tidak ada trafik HTTP, operator wajib mengaktifkan Cron Job cPanel setiap 5 menit ke `POST/GET /api/cron/tick` (dengan header `X-Cron-Secret`) atau menjalankan `npx tsx scripts/email-worker-cron.ts`.
- **Anti-Duplikasi & Stale Lock Recovery**: Setiap pekerjaan dan antrean email dilindungi kunci atomik (`lock_owner`, `locked_at`) di SQLite dengan pemulihan kunci macet (*stale lock recovery*) setelah **> 5 menit** serta mekanisme pengulangan *exponential backoff*.

### 15.2 Katalog Lengkap 19 Job Terjadwal & 14 Aturan Event-Driven

Penting membedakan dua jenis otomatisasi di `/otomatisasi`: **Job Terjadwal (`automation_jobs`)** yang berjalan berdasarkan jam/interval WIB, dan **Aturan Event-Driven (`automation_rules`)** yang langsung terpicu seketika oleh peristiwa transaksi (misal saat Proposal disetujui atau Akun diaktifkan), selain eksekusi **Manual** yang dapat dipicu Super Admin kapan saja.

**Tabel 15.1 — Daftar Lengkap 19 Job Terjadwal (`automation_jobs`)**

| Kunci Job (`job_key`) | Nama Pekerjaan Otomatis | Jadwal WIB | Status Bawaan |
| --- | --- | --- | --- |
| `alumni_retention_window` | Evaluasi Jendela Akses Alumni 30 Hari | Setiap hari 01:00 WIB | Aktif (WIB) |
| `scheduled_announcements` | Publikasi Pengumuman Terjadwal | Setiap 1 menit (WIB) | Aktif (WIB) |
| `approval_sla_escalation` | Eskalasi Antrean Persetujuan Melewati SLA | Setiap 1 jam (WIB) | Aktif (WIB) |
| `expired_content_auto_archive` | Pengarsipan Otomatis Agenda & Dokumen Kedaluwarsa | Setiap hari 02:00 WIB | Aktif (WIB) |
| `calendar_upcoming_reminders` | Pengingat Agenda Kegiatan & Rapat Mendatang | Setiap 15 menit (WIB) | Aktif (WIB) |
| `scheduled_channel_updates` | Publikasi Pembaruan Channel Terjadwal | Setiap 1 menit (WIB) | Aktif (WIB) |
| `chat_ephemeral_retention` | Retensi Pesan Sementara Obrolan (Lindungi Bukti Laporan) | Setiap 5 menit (WIB) | Aktif (WIB) |
| `wal_backup_housekeeping` | Pemeliharaan & Checksum Cadangan Berkala | Setiap hari 03:00 WIB | Aktif (WIB) |
| `scheduled_editorial` | Publikasi Berita, Artikel & Opini Terjadwal | Setiap 1 menit (WIB) | Aktif (WIB) |
| `email_campaigns_queue` | Antrean Email Massal & Retry Gagal | Setiap 1 menit (WIB) | Aktif (WIB) |
| `email_digest_wib` | Ringkasan Email Harian & Mingguan (Digest WIB) | Setiap hari 07:00 WIB / Senin 07:00 WIB | Aktif (WIB) |
| `document_partner_expiry_alerts` | Peringatan Masa Berlaku Sertifikat, Dokumen & Legalitas Mitra | Setiap hari 07:30 WIB | Aktif (WIB) |
| `form_deadline_scan` | Pindai Tenggat Tutup Formulir Dinamis | Setiap 15 menit (WIB) | Aktif (WIB) |
| `scheduled_forms_window` | Buka/Tutup Jadwal Formulir Otomatis | Setiap 5 menit (WIB) | Aktif (WIB) |
| `expired_invitations_cleanup` | Penandaan Kedaluwarsa Tautan Undangan Aktivasi | Setiap 1 jam (WIB) | Aktif (WIB) |
| `invite_expiry_scan` | Pindai Undangan Aktivasi Kedaluwarsa | Setiap 1 jam (WIB) | Aktif (WIB) |
| `proposal_lkl_h7_reminders` | Pengingat Wajib Unggah LKL (H+1 s.d. H+7) | Setiap hari 08:00 WIB | Aktif (WIB) |
| `mou_expiry_scan` | Pindai Masa Berlaku MoU Mitra | Setiap hari 07:30 WIB | Aktif (WIB) |
| `task_overdue_reminders` | Pengingat Tugas Mendekati & Melewati Tenggat | Setiap 1 jam (WIB) | Aktif (WIB) |

**Tabel 15.2 — Daftar Lengkap 14 Aturan Otomatisasi Event-Driven (`automation_rules`)**

| Kunci Aturan (`rule_key`) | Nama Aturan | Pemicu Event -> Aksi | Ketahanan |
| --- | --- | --- | --- |
| `rule_announcement_notify` | Distribusi Pengumuman Organisasi Baru | `announcement.published` -> `dispatch_announcement_alert` | Maks 2x retry |
| `rule_batch_completion_sync` | Transisi Alumni & Pengumuman Angkatan | `batch.completed` -> `record_batch_transition` | Maks 2x retry |
| `rule_chat_join_sync` | Catatan Sistem Anggota Bergabung Grup | `chat.room_joined` -> `sync_chat_membership` | Maks 2x retry |
| `rule_document_expiry_alert` | Peringatan Dokumen Mendekati Kedaluwarsa | `document.expiry_scan` -> `notify_expiry` | Maks 2x retry |
| `rule_official_doc_issued` | Notifikasi Penerbitan & TTE Dokumen Resmi | `official_doc.issued` -> `notify_official_doc_issued` | Maks 2x retry |
| `rule_doc_verification_notify` | Notifikasi Verifikasi & Revisi Dokumen | `document.reviewed` -> `notify_personnel` | Maks 2x retry |
| `rule_form_deadline_auto` | Penutupan & Pengingat Tenggat Formulir | `form.deadline_scan` -> `close_expired_forms` | Maks 2x retry |
| `rule_invite_expiry_alert` | Pemindaian Undangan Akun Kedaluwarsa | `invite.expiry_scan` -> `expire_stale_invites` | Maks 2x retry |
| `rule_mou_expiry_alert` | Peringatan Masa Berlaku MoU Mitra | `mou.expiry_scan` -> `notify_mou_expiry` | Maks 2x retry |
| `rule_proposal_approved_sync` | Sinkronisasi Program Kerja Saat Proposal Disetujui | `proposal.approved` -> `sync_approved_proposal` | Maks 2x retry |
| `rule_proposal_cancelled_sync` | Tindak Lanjut Proposal Dibatalkan / Ditolak | `proposal.cancelled` -> `handle_cancelled_proposal` | Maks 2x retry |
| `rule_approved_pub_promo_ready` | Siapkan Promosi Konten Disetujui | `publication.published` -> `prepare_promo_draft` | Maks 2x retry |
| `rule_proposal_lkl_reminder` | Pengingat Tinjauan Proposal & LKL | `workflow.sla_due` -> `dispatch_sla_reminder` | Maks 2x retry |
| `rule_account_personnel_sync` | Sinkronisasi Status Akun & Personalia | `account.activated` -> `sync_personnel_account` | Maks 2x retry |

---

## BAB 16 — Keamanan & Perlindungan Data
*Kriptografi Kata Sandi & Sesi, Pertahanan CSRF/CORS/SSRF, Validasi Unggahan Magic-Bytes, dan Pelindungan Pelajar <18 Tahun*

### 16.1 Lapisan Pertahanan Kriptografi, Sesi & Endpoint

SATU DPBI mengelola data pribadi pelajar di bawah umur dan dokumen organisasi resmi, sehingga menerapkan pendekatan **pertahanan berlapis (*Defense in Depth*)** pada lapisan autentikasi, sesi, API, serta sistem berkas:

- **Penyimpanan Kata Sandi (`scrypt` + `timingSafeEqual`)**: Kata sandi di-hash menggunakan Node.js `crypto.scrypt` dengan *salt* unik per akun dan diverifikasi konstan waktu guna meniadakan serangan *timing* maupun penyimpanan sandi polos.
- **Sesi Cookie `satu_dpbi_sid` Rotatif**: Token acak CSPRNG hanya dikirim lewat cookie `HttpOnly` (`SameSite=Lax/None` sesuai topologi, `Secure` di HTTPS), sedangkan basis data hanya menyimpan `sha256(token)`. Sesi otomatis dirotasi saat login dan ganti sandi, dibatasi masa berlaku (`session_ttl_hours`) serta *idle timeout* 60 menit (`HTTP 419`).
- **Pertahanan CSRF & Origin (`requireSafeOrigin`)**: Seluruh permintaan pengubah status (`POST/PUT/PATCH/DELETE`) memvalidasi header `Origin`/`Referer` terhadap daftar domain tepercaya dan mewajibkan header `X-Requested-With`.
- **Validasi Unggahan & Anti Zip-Slip**: Server memverifikasi tanda tangan *magic bytes* biner (bukan sekadar ekstensi nama file), menamai berkas dengan hash SHA-256 di luar folder publik (`storage/private/`), memblokir *path traversal* (`../ -> HTTP 403`), serta menolak arsip ZIP berbahaya (*Zip-Slip*).
- **Gateway Anti-SSRF & Audit Permanen**: Uji koneksi integrasi memblokir IP loopback/privat (`127.0.0.1`, `10.x`, `169.254.x` -> `HTTP 422`), sementara `audit_logs` merekam jejak perubahan kritikal secara *append-only*.

### 16.2 Perlindungan Pelajar <18 Tahun (*Safeguarding*) & Checklist Keamanan Admin

Sesuai komitmen etika perlindungan anak, seluruh kegiatan peserta di bawah 18 tahun di modul `/perlindungan` mewajibkan sekurang-kurangnya **2 pendamping dewasa**, persetujuan orang tua/wali tercatat terpisah, penyamaran PII pada portal `/verify` maupun `/direktori`, serta perutean konflik otomatis (*conflict rerouting*) apabila laporan whistleblowing menyangkut pejabat internal.

> **[WARN] Checklist Audit Keamanan Rutin untuk Administrator**
> (1) Pastikan `NODE_ENV=production`, `DEMO_MODE=false`, dan `ALLOW_INSECURE_COOKIE=false` di produksi; (2) Gunakan `SESSION_SECRET`, `OTP_COOKIE_SECRET`, dan `CRON_SECRET` acak minimal 32 byte; (3) Pastikan berkas `storage/` dan `data/` tidak dapat diakses langsung via HTTP statis; (4) Tinjau `audit_logs` serta `api_usage_logs` secara mingguan dan segera cabut API Key atau sesi mencurigakan.

---

## BAB 17 — Deployment, Pemeliharaan & Pemulihan Produksi
*Gerbang Rilis GitHub Actions CI, Topologi cPanel Passenger & Split Hosting, Daftar 36 Variabel Lingkungan, Uji Migrasi, serta Rollback*

### 17.1 Pipeline CI, Build Produksi & Topologi Hosting

Setiap pembaruan kode menuju rilis resmi wajib lolos empat pemeriksaan berurutan pada `.github/workflows/ci.yml`: `npm run lint` (`tsc --noEmit`), `npm test` (unit + integrasi + keamanan + migrasi), `npm run build` (Vite SPA ke `dist/` + bundling Express `server.js`), serta `npm audit --omit=dev --audit-level=high`.

![Diagram 12 — Alur Deployment Produksi, Migrasi 1–41, Worker Cron & Rollback](../diagrams/12-alur-deployment-produksi.svg)
*Diagram 12 — Alur Deployment Produksi, Migrasi 1–41, Worker Cron & Rollback*

> **[AUDIT] Klarifikasi Lingkungan Produksi Saat Penyusunan Pedoman**
> Seluruh prosedur deployment pada bab ini diverifikasi terhadap skrip resmi dan konfigurasi di repository (`package.json`, `scripts/email-worker-cron.ts`, `PANDUAN_DEPLOYMENT_SATU_DPBI.md`). Eksekusi langsung pada server cPanel/Passenger atau panel Vercel produksi berada di luar akses sandbox ini sehingga verifikasi runtime produksi langsung berstatus **BELUM TERVERIFIKASI** dari workspace.

### 17.2 Daftar Lengkap 36 Variabel Lingkungan (.env) — Tanpa Nilai Rahasia

Demi kepatuhan keamanan mutlak, tabel berikut hanya mencantumkan **nama kunci variabel lingkungan** dan fungsinya; **nilai rahasia aktual tidak pernah dicetak di dalam buku pedoman ini**.

**Tabel 17.1 — Inventaris 36 Variabel Lingkungan Terdeteksi di Sistem**

| Nama Variabel | Status Nilai | Kegunaan Operasional |
| --- | --- | --- |
| `ALLOW_INSECURE_COOKIE` | [DITETAPKAN DI `.env` PRODUKSI — TIDAK DITAMPILKAN] | Konfigurasi origin HTTPS, domain cookie `satu_dpbi_sid`, & CORS. |
| `APP_URL` | [DITETAPKAN DI `.env` PRODUKSI — TIDAK DITAMPILKAN] | Konfigurasi origin HTTPS, domain cookie `satu_dpbi_sid`, & CORS. |
| `COOKIE_DOMAIN` | [DITETAPKAN DI `.env` PRODUKSI — TIDAK DITAMPILKAN] | Konfigurasi origin HTTPS, domain cookie `satu_dpbi_sid`, & CORS. |
| `COOKIE_SAMESITE` | [DITETAPKAN DI `.env` PRODUKSI — TIDAK DITAMPILKAN] | Konfigurasi origin HTTPS, domain cookie `satu_dpbi_sid`, & CORS. |
| `CORS_ALLOWED_ORIGINS` | [DITETAPKAN DI `.env` PRODUKSI — TIDAK DITAMPILKAN] | Konfigurasi origin HTTPS, domain cookie `satu_dpbi_sid`, & CORS. |
| `CRON_SECRET` | [DITETAPKAN DI `.env` PRODUKSI — TIDAK DITAMPILKAN] | Kredensial/kunci rahasia server (wajib diisi aman di `.env` produksi, dilarang dipublikasikan). |
| `DEFAULT_APP_PORT` | [DITETAPKAN DI `.env` PRODUKSI — TIDAK DITAMPILKAN] | Konfigurasi topologi runtime, port 3000/hosting, & direktori data. |
| `DEMO_MODE` | [DITETAPKAN DI `.env` PRODUKSI — TIDAK DITAMPILKAN] | Parameter kontrol fitur/biner OS (`DEMO_MODE`, `GHOSTSCRIPT_PATH`, `KEMENDIKDASMEN_INTEGRATION_ENABLED`, dll). |
| `DISABLE_HMR` | [DITETAPKAN DI `.env` PRODUKSI — TIDAK DITAMPILKAN] | Parameter kontrol fitur/biner OS (`DEMO_MODE`, `GHOSTSCRIPT_PATH`, `KEMENDIKDASMEN_INTEGRATION_ENABLED`, dll). |
| `EMAIL_BATCH_LIMIT` | [DITETAPKAN DI `.env` PRODUKSI — TIDAK DITAMPILKAN] | Konfigurasi relay & batas laju pengiriman email HTML. |
| `EMAIL_RATE_PER_MIN` | [DITETAPKAN DI `.env` PRODUKSI — TIDAK DITAMPILKAN] | Konfigurasi relay & batas laju pengiriman email HTML. |
| `GEMINI_API_KEY` | [DITETAPKAN DI `.env` PRODUKSI — TIDAK DITAMPILKAN] | Kredensial/kunci rahasia server (wajib diisi aman di `.env` produksi, dilarang dipublikasikan). |
| `GHOSTSCRIPT_PATH` | [DITETAPKAN DI `.env` PRODUKSI — TIDAK DITAMPILKAN] | Konfigurasi topologi runtime, port 3000/hosting, & direktori data. |
| `GOOGLE_DRIVE_API_KEY` | [DITETAPKAN DI `.env` PRODUKSI — TIDAK DITAMPILKAN] | Kredensial/kunci rahasia server (wajib diisi aman di `.env` produksi, dilarang dipublikasikan). |
| `GS_PATH` | [DITETAPKAN DI `.env` PRODUKSI — TIDAK DITAMPILKAN] | Parameter kontrol fitur/biner OS (`DEMO_MODE`, `GHOSTSCRIPT_PATH`, `KEMENDIKDASMEN_INTEGRATION_ENABLED`, dll). |
| `HOST` | [DITETAPKAN DI `.env` PRODUKSI — TIDAK DITAMPILKAN] | Konfigurasi topologi runtime, port 3000/hosting, & direktori data. |
| `IN_PASSENGER` | [DITETAPKAN DI `.env` PRODUKSI — TIDAK DITAMPILKAN] | Kredensial/kunci rahasia server (wajib diisi aman di `.env` produksi, dilarang dipublikasikan). |
| `KEMENDIKDASMEN_INTEGRATION_ENABLED` | [DITETAPKAN DI `.env` PRODUKSI — TIDAK DITAMPILKAN] | Parameter kontrol fitur/biner OS (`DEMO_MODE`, `GHOSTSCRIPT_PATH`, `KEMENDIKDASMEN_INTEGRATION_ENABLED`, dll). |
| `NGINX_PORT` | [DITETAPKAN DI `.env` PRODUKSI — TIDAK DITAMPILKAN] | Konfigurasi topologi runtime, port 3000/hosting, & direktori data. |
| `NODE_ENV` | [DITETAPKAN DI `.env` PRODUKSI — TIDAK DITAMPILKAN] | Konfigurasi topologi runtime, port 3000/hosting, & direktori data. |
| `OTP_COOKIE_SECRET` | [DITETAPKAN DI `.env` PRODUKSI — TIDAK DITAMPILKAN] | Kredensial/kunci rahasia server (wajib diisi aman di `.env` produksi, dilarang dipublikasikan). |
| `PASSENGER_APP_ENV` | [DITETAPKAN DI `.env` PRODUKSI — TIDAK DITAMPILKAN] | Kredensial/kunci rahasia server (wajib diisi aman di `.env` produksi, dilarang dipublikasikan). |
| `PATH` | [DITETAPKAN DI `.env` PRODUKSI — TIDAK DITAMPILKAN] | Parameter kontrol fitur/biner OS (`DEMO_MODE`, `GHOSTSCRIPT_PATH`, `KEMENDIKDASMEN_INTEGRATION_ENABLED`, dll). |
| `PDFTOTEXT_PATH` | [DITETAPKAN DI `.env` PRODUKSI — TIDAK DITAMPILKAN] | Parameter kontrol fitur/biner OS (`DEMO_MODE`, `GHOSTSCRIPT_PATH`, `KEMENDIKDASMEN_INTEGRATION_ENABLED`, dll). |
| `PORT` | [DITETAPKAN DI `.env` PRODUKSI — TIDAK DITAMPILKAN] | Konfigurasi topologi runtime, port 3000/hosting, & direktori data. |
| `SATU_DPBI_DATA_ROOT` | [DITETAPKAN DI `.env` PRODUKSI — TIDAK DITAMPILKAN] | Konfigurasi topologi runtime, port 3000/hosting, & direktori data. |
| `SERVER_SOFTWARE` | [DITETAPKAN DI `.env` PRODUKSI — TIDAK DITAMPILKAN] | Parameter kontrol fitur/biner OS (`DEMO_MODE`, `GHOSTSCRIPT_PATH`, `KEMENDIKDASMEN_INTEGRATION_ENABLED`, dll). |
| `SESSION_SECRET` | [DITETAPKAN DI `.env` PRODUKSI — TIDAK DITAMPILKAN] | Kredensial/kunci rahasia server (wajib diisi aman di `.env` produksi, dilarang dipublikasikan). |
| `SMTP_FROM` | [DITETAPKAN DI `.env` PRODUKSI — TIDAK DITAMPILKAN] | Konfigurasi relay & batas laju pengiriman email HTML. |
| `SMTP_HOST` | [DITETAPKAN DI `.env` PRODUKSI — TIDAK DITAMPILKAN] | Konfigurasi relay & batas laju pengiriman email HTML. |
| `SMTP_PASS` | [DITETAPKAN DI `.env` PRODUKSI — TIDAK DITAMPILKAN] | Kredensial/kunci rahasia server (wajib diisi aman di `.env` produksi, dilarang dipublikasikan). |
| `SMTP_PORT` | [DITETAPKAN DI `.env` PRODUKSI — TIDAK DITAMPILKAN] | Konfigurasi relay & batas laju pengiriman email HTML. |
| `SMTP_SECURE` | [DITETAPKAN DI `.env` PRODUKSI — TIDAK DITAMPILKAN] | Konfigurasi relay & batas laju pengiriman email HTML. |
| `SMTP_USER` | [DITETAPKAN DI `.env` PRODUKSI — TIDAK DITAMPILKAN] | Konfigurasi relay & batas laju pengiriman email HTML. |
| `STORAGE_QUOTA_MB` | [DITETAPKAN DI `.env` PRODUKSI — TIDAK DITAMPILKAN] | Parameter kontrol fitur/biner OS (`DEMO_MODE`, `GHOSTSCRIPT_PATH`, `KEMENDIKDASMEN_INTEGRATION_ENABLED`, dll). |
| `VITE_API_BASE_URL` | [DITETAPKAN DI `.env` PRODUKSI — TIDAK DITAMPILKAN] | Konfigurasi origin HTTPS, domain cookie `satu_dpbi_sid`, & CORS. |

### 17.3 Prosedur Pemeliharaan, Backup Pra-Deploy & Rollback Rilis

1. **Backup Wajib Pra-Deploy**: Amankan salinan database WAL-safe (`VACUUM INTO`), file `.env`, `storage/`, dan `.htaccess` dengan stempel waktu sebelum menyentuh kode produksi.
2. **Uji Migrasi di Salinan Terisolasi**: Salin database produksi ke direktori uji sementara, jalankan startup/migrasi versi target, dan pastikan `PRAGMA integrity_check = ok` serta `PRAGMA foreign_key_check` bernilai kosong.
3. **Pembaruan & Restart Aman**: Pastikan `.env`, `data/`, dan `storage/` tidak tertimpa saat menarik kode baru. Jalankan `npm ci && npm run build`, lalu sentuh `tmp/restart.txt` (Passenger) atau muat ulang PM2.
4. **Verifikasi Pasca-Rilis**: Periksa `/api/health` (harus mengembalikan versi `4.13.0`), `/api/ready`, alur login, `/verify`, serta log cPanel Cron `/api/cron/tick`.
5. **Rollback Cepat**: Jika ditemukan regresi kritikal, kembalikan tag/commit Git stabil sebelumnya, jalankan ulang `npm run build`, dan bila migrasi skema perlu diputar balik, gunakan fungsi rollback resmi atau pulihkan snapshot database pra-upgrade.

---

## BAB 18 — Troubleshooting & Penanganan Insiden
*Alur Penanganan Insiden Teknis vs Safeguarding serta 16 Skenario Diagnosis & Solusi Aman*

### 18.1 Alur Penanganan Insiden Teknis & Perlindungan Peserta

SATU DPBI memisahkan prosedur kedaruratan menjadi dua jalur utama: **Jalur A (Insiden Teknis & Error Sistem)** yang bertumpu pada Kode Referensi `ERR-...` serta Mode Pemeliharaan `HTTP 503`, dan **Jalur B (Insiden Safeguarding & Whistleblowing)** yang berfokus pada keselamatan pelajar, kerahasiaan pelapor, serta penguncian bukti (`evidence_hold`).

![Diagram 13 — Alur Penanganan Insiden Teknis, Darurat Sistem & Safeguarding](../diagrams/13-alur-penanganan-insiden.svg)
*Diagram 13 — Alur Penanganan Insiden Teknis, Darurat Sistem & Safeguarding*

### 18.2 Matriks Troubleshooting 16 Skenario Nyata di SATU DPBI

**Tabel 18.1 — Panduan Diagnosis Cepat & Solusi Aman (16 Skenario)**

| No & Gejala Masalah | Kemungkinan Penyebab | Langkah Diagnosis | Solusi Aman & Kapan Hubungi Admin |
| --- | --- | --- | --- |
| 1. Gagal login (`HTTP 429` Too Many Requests) | Salah sandi >= 5x dalam 15 menit. | Periksa pesan hitung mundur kunci akun. | Tunggu 15 menit atau gunakan `/forgot-password`; Admin dapat membuka kunci di `/pengaturan/pengguna`. |
| 2. Sesi keluar mendadak (`HTTP 401` / `419`) | *Idle timeout* 60 menit terlewati atau sesi dicabut. | Cek notifikasi idle atau login di perangkat lain. | Login kembali; jika terjadi sangat cepat, Super Admin periksa `idle_timeout_minutes` & jam server. |
| 3. Ditolak membuka menu/wilayah (`HTTP 403`) | Tidak punya izin RBAC atau akses lintas provinsi. | Cocokkan `role` & `province_code` di `/profil`. | Hubungi Korwil/Super Admin jika mutasi wilayah belum disinkronkan. |
| 4. Gagal unggah dokumen pribadi atau ditolak server | Ukuran >15 MB, format bukan asli (*magic bytes*), atau URL Drive bukan HTTPS. | Cek ukuran file dan jenis berkas sesungguhnya. | Ekspor ulang ke PDF/JPG standar <15 MB atau pastikan tautan `drive.google.com` valid. |
| 5. Tautan Google Drive berstatus `menunggu_verifikasi_manual` | `GOOGLE_DRIVE_API_KEY` kosong atau berkas masih *Restricted*. | Buka tautan di jendela samaran (*incognito*). | Ubah izin bagikan Drive menjadi *Anyone with link can view*; Seknas verifikasi manual. |
| 6. Tidak bisa menyetujui pengajuan (`HTTP 403` Self-Approval) | Pengaju dan penyetuju memakai akun yang sama. | Bandingkan nama pengaju dengan akun login aktif. | Minta pejabat kedua sesuai hierarki memproses pengajuan (atau Super Admin jika darurat TPA). |
| 7. Tidak bisa ubah lampiran dokumen resmi (`HTTP 409`) | Dokumen sudah berstatus `diterbitkan` sehingga terkunci. | Lihat status dokumen di `/pusat-dokumen`. | Batalkan/cabut dokumen lama lalu terbitkan dokumen revisi baru dengan penomoran resmi. |
| 8. Halaman `/verify/:id` tampil tidak sah & unduhan `HTTP 410` | Dokumen telah dicabut atau ID verifikasi palsu. | Cocokkan nomor surat pada fisik berkas. | Hubungi Sekretariat Nasional bila ada kekeliruan status pencabutan. |
| 9. Pesan obrolan gagal dihapus (`HTTP 423 Locked`) | Pesan terkunci `evidence_hold` sebagai bukti pengaduan. | Konfirmasi status kasus di `/perlindungan`. | Biarkan terkunci demi integritas bukti sampai kasus ditutup Penanggung Jawab. |
| 10. Fitur panggilan suara/video chat tidak berfungsi (`HTTP 410`) | WebRTC & rekam suara chat memang dinonaktifkan sejak v4.12. | Baca pemberitahuan penonaktifan fitur. | Gunakan pesan teks, berkas lampiran, atau rapat teragenda. |
| 11. Email keluar tidak diterima di inbox saat pengujian | Server berada pada mode `sandbox_outbox` karena `SMTP_*` kosong. | Cek status pengiriman di `/email` & `/status-sistem`. | Isi `SMTP_HOST`, `SMTP_USER`, `SMTP_PASS` valid di `.env` produksi. |
| 12. Scheduler tidak berjalan otomatis di hosting Passenger | Proses Node.js tidur karena tidak ada trafik masuk. | Cek kolom `last_run_at` di `/otomatisasi`. | Aktifkan Cron cPanel tiap 5 menit memanggil `/api/cron/tick` atau `email-worker-cron.ts`. |
| 13. Gagal membuat backup ZIP (`HTTP 507` / `409`) | Ruang disk hampir penuh atau proses backup lain masih jalan. | Cek sisa kapasitas penyimpanan di `/status-sistem`. | Tunggu backup selesai, hapus cadangan usang sesudah diunduh *off-site*, atau tambah kuota disk. |
| 14. Uji koneksi API ditolak `HTTP 422` | Target URL mengarah ke `localhost` / `127.0.0.1` / IP privat (anti-SSRF). | Periksa URL webhook pada `/pengaturan/integrasi`. | Gunakan domain HTTPS publik yang valid; blokir IP lokal adalah fitur keamanan wajib. |
| 15. Akun Alumni tidak bisa login (`arsip_terkunci`) | Jendela akses Alumni 30 hari telah berakhir. | Periksa tanggal kelulusan/penutupan batch. | Hubungi Super Admin untuk perpanjangan akses sementara bila sertifikat belum terunduh. |
| 16. Muncul galat tak terduga dengan kode `ERR-...` (`HTTP 500`) | Galat internal aplikasi atau kueri basis data. | Salin kode `ERR-...` secara lengkap beserta waktu kejadian. | Laporkan ke Super Admin melalui `/kendala` agar ditelusuri di tabel `system_errors`. |

---

## BAB 19 — Standar Operasional Prosedur (SOP) & Tata Kelola
*14 Standar Operasional Prosedur Resmi Penyelarasan Tata Kelola Organisasi dengan Mekanisme Digital SATU DPBI*

### 19.1 Matriks 14 Standar Operasional Prosedur Resmi SATU DPBI

Keempat belas SOP berikut wajib menjadi acuan operasional harian Pengurus Nasional, Sekretariat Nasional, Koordinator Wilayah, Duta, dan Super Admin:

**Tabel 19.1 — Katalog 14 SOP Tata Kelola & Operasional Resmi SATU DPBI v4.13.0**

| Kode & Nama SOP | Penanggung Jawab Utama | Ketentuan Baku & Verifikasi di Sistem |
| --- | --- | --- |
| **SOP-01** Penerimaan & Aktivasi Anggota Baru | Sekretariat Nasional & Korwil | Pengajuan masuk antrean -> persetujuan -> token sekali pakai (`invite_expiry_hours`) -> aktivasi mandiri `/aktivasi` -> kode CSPRNG `DPBI-YYYY-XXXXXXXX`. |
| **SOP-02** Perubahan Peran, Mutasi Wilayah & Status | Super Admin / Wakil / Pengurus Nasional | Setiap perubahan dieksekusi lewat persetujuan/mutasi agar memicu `syncUserAndPersonnelOnRoleOrStatusChange()` dan pencabutan sesi lama. |
| **SOP-03** Verifikasi Dokumen Persyaratan Anggota | Koordinator Wilayah & Seknas | Wajib periksa pas foto, identitas, rekomendasi sekolah, & izin wali; penolakan/revisi wajib alasan >= 4 huruf; Drive publik dicek jika tak diunggah langsung. |
| **SOP-04** Pengajuan & Persetujuan Proposal Kegiatan | Duta, Korwil, & Pengurus Nasional | Proposal wajib diajukan sebelum hari-H; dirutekan otomatis berdasar risiko, identitas DPBI, dan izin eksternal; blokir tegas *self-approval*. |
| **SOP-05** Pelaporan Kegiatan Lapangan (LKL) & H+7 | Duta Pelaksana & Verifikator Wilayah | LKL + foto + koordinat wajib dikirim maksimal H+7 selesai kegiatan; pengingat otomatis berjalan H+1 s.d. H+7 pukul 08:00 WIB. |
| **SOP-06** Penerbitan Dokumen Resmi & TTE Internal | Sekretariat Nasional & Pimpinan Penandatangan | Pengajuan `PGJ-YYYY-XXXX` -> penomoran atomik WIB -> TTE QR + watermark -> kunci lampiran pasca-terbit (`HTTP 409`). |
| **SOP-07** Pembatalan Nomor & Pencabutan Dokumen | Sekretariat Nasional & Super Admin | Pembatalan dicatat di `official_number_cancellations`; dokumen dicabut langsung memblokir unduhan (`HTTP 410`) dan tampil tidak sah di `/verify`. |
| **SOP-08** Manajemen Angkatan, Isolasi Non-Duta & Alumni | Seknas & Super Admin | Staf struktural & mitra wajib `batch_id = NULL / ""`; tutup batch via TPA membuka jendela akses Alumni tepat 30 hari sebelum `arsip_terkunci`. |
| **SOP-09** Etika Ruang Obrolan, DM & Evidence Hold | Seluruh Pengguna & Penanggung Jawab | Grup 38 provinsi hanya untuk koordinasi resmi; DM bersifat privat penuh; pesan bukti kasus dikunci `evidence_hold` (`HTTP 423`). |
| **SOP-10** Redaksi Berita, Artikel, Opini & Galeri CMS | Bidang Media/TI, Korwil & Pengurus Nasional | Draf daerah ditinjau berjenjang; dilarang mempublikasikan PII/foto pelajar di bawah umur tanpa izin tertulis. |
| **SOP-11** Kemitraan Eksternal & Pengawasan MoU | Bidang Hubungan & Kemitraan | Mitra beroperasi di Portal Mitra (`dpbi_partner_sid`) terpisah dari Duta; masa berlaku MoU dipantau harian oleh `mou_expiry_scan`. |
| **SOP-12** Perlindungan Peserta (<18 Tahun) & Whistleblowing | Penanggung Jawab & Seluruh Pelaksana | Kegiatan <18 tahun wajib >= 2 pendamping dewasa + izin wali; laporan rahasia `DPBI/ADU/...` memakai *conflict rerouting* anti konflik kepentingan. |
| **SOP-13** Pencadangan Harian WAL-Safe & Uji Pemulihan | Super Admin | Jalankan backup ZIP (`VACUUM INTO` + SHA-256), simpan salinan *off-site*, dan uji validasi restore berkala di lingkungan uji sebelum pemeliharaan besar. |
| **SOP-14** Penanganan Insiden Teknis & Mode Pemeliharaan | Super Admin & Tim Pengembang | Catat `ERR-...`, isolasi gangguan bila perlu lewat Mode Pemeliharaan `HTTP 503` (jaga jalur `/superadmin-access`), catat *root cause* di `audit_logs`. |

---

## BAB 20 — Pengembangan, Pemeliharaan Kode & Keberlanjutan Sistem
*Standar Rekayasa Kode, Pengujian Otomatis, Prosedur Penambahan Fitur/Migrasi Aman, Checklist Serah Terima (Handover), serta Area Risiko Teknis*

### 20.1 Standar Rekayasa, Tata Letak Repository & Verifikasi Otomatis

Pengembang penerus wajib menjaga kebersihan arsitektur TypeScript *strict* serta mematuhi konvensi gaya **White & Dark Glassmorphism** (`src/index.css`, `src/components/ui/*`). Setiap perubahan sebelum digabungkan ke `main` wajib melewati seluruh rangkaian pengujian:

- `npm run lint` (`tsc --noEmit`): Memastikan nol galat tipe statis di seluruh frontend (`src/`) dan backend (`server/`).
- `npm test` (`tsx --test`): Menjalankan puluhan suite uji di `src/lib/*.test.ts` dan `server/*.test.ts` (keamanan API, verifikasi dokumen, scheduler email, RBAC, audit v4.10–v4.13, dan verifikasi migrasi).
- `npm run build`: Memverifikasi kompilasi SPA Vite ke `dist/` dan *bundle* backend `server.js` berjalan bersih.
- **Aturan Migrasi Aman**: Penambahan tabel/kolom baru (Migrasi 42+) wajib idempoten (`CREATE TABLE IF NOT EXISTS`, cek `PRAGMA table_info` sebelum `ALTER TABLE`), mencatat entri ke `schema_migrations`, serta menyertakan fungsi rollback uji.

### 20.2 Prosedur Penambahan Modul/Peran/API, Handover & Keterbatasan Pemeliharaan

1. **Menambah Modul atau Peran**: Daftarkan tipe modul di `src/lib/types.ts`, izin di `src/lib/rbac.ts`, rute kanonik di `src/lib/routes.ts` + `navigation.ts`, lalu lindungi seluruh endpoint backend dengan `requirePermission()` dan isolasi provinsi/kepemilikan.
2. **Menambah Endpoint API Gateway v1**: Tambahkan scope baru di `server/routes_api_gateway.ts`, pastikan *middleware* `authenticateGateway(scope)` aktif, terapkan penyamaran PII, dan perbarui dokumentasi API.
3. **Checklist Serah Terima (*Handover*) Pengelola Baru**: Serahkan akses repository GitHub, kontrol panel hosting/DNS, lokasi salinan backup *off-site*, verifikasi daftar `.env` (via pengelola rahasia aman, bukan chat biasa), serta lakukan uji coba *Restore* di lingkungan *staging*.
4. **Area Risiko Teknis yang Perlu Perhatian**: (a) Pertumbuhan ukuran berkas router monolit (`server/routes.ts`, `server/db.ts`) layak dipecah bertahap di rilis mayor mendatang; (b) Kesenjangan `database/schema_mysql.sql` (86 tabel) terhadap SQLite (182 tabel) perlu diputuskan apakah diperbarui penuh atau diarsipkan; (c) Ketergantungan pada disk lokal tunggal menuntut disiplin pemantauan ruang disk & salinan backup *off-site*.

---

## BAB 21 — Glosarium & Lampiran Teknis Induk
*Glosarium Istilah Organisasi & Teknis, Ringkasan 755 Endpoint, Inventaris Lengkap 182 Tabel Database, Referensi Visual, dan Penutup Resmi*

### 21.1 Glosarium Istilah Organisasi & Teknis

**Tabel 21.1 — Glosarium Terpadu Organisasi & Teknis SATU DPBI v4.13.0**

| Istilah / Singkatan | Definisi & Konteks di SATU DPBI |
| --- | --- |
| **SATU DPBI** | Sistem Administrasi Terpadu Duta Pelajar Berbudaya Indonesia (platform resmi v4.13.0). |
| **DPBI** | Duta Pelajar Berbudaya Indonesia — organisasi pembinaan pelajar berkarakter dan berbudaya di 38 provinsi. |
| **Kohort Non-Duta** | Kelompok peran struktural (`super_admin`, `wakil_super_admin`, `penanggung_jawab`, `pengurus_nasional`, `sekretariat_nasional`, `koordinator_wilayah`) dan Mitra dengan `batch_id = NULL / ""`. |
| **LKL** | Laporan Kegiatan Lapangan — pelaporan realisasi pasca-kegiatan berbukti foto/berkas/GPS dengan tenggat pengingat H+7 WIB. |
| **TPA (*Two-Person Approval*)** | Mekanisme pengendalian ganda yang mewajibkan Pengaju dan Penyetuju dari 2 akun pimpinan berbeda untuk aksi kritikal. |
| **`SUPER_ADMIN_DIRECT_OVERRIDE_TPA`** | Eksekusi langsung oleh Super Admin yang melewati antrean TPA dengan wajib mencatat alasan >= 8 karakter ke `audit_logs`. |
| **WAL (*Write-Ahead Logging*)** | Mode transaksi SQLite berkecepatan dan keandalan tinggi yang dikonsolidasikan aman menggunakan `VACUUM INTO` saat pencadangan. |
| **`satu_dpbi_sid` & `dpbi_partner_sid`** | Cookie sesi HttpOnly milik Portal Internal dan cookie terpisah milik Portal Kemitraan Eksternal (`/mitra`). |
| **`evidence_hold` (`HTTP 423`)** | Status penguncian pesan obrolan yang dijadikan bukti pengaduan perlindungan sehingga tidak dapat dihapus siapa pun. |
| **`arsip_terkunci`** | Status akun otomatis pada hari ke-31 setelah transisi Alumni (berakhirnya jendela akses mandiri 30 hari). |

### 21.2 Lampiran A — Distribusi 755 Endpoint HTTP per Berkas Sumber

**Tabel 21.2 — Rekapitulasi 755 Endpoint Express pada 19 Berkas Backend**

| Berkas Backend | Jumlah Endpoint | Contoh Prefiks Rute Utama |
| --- | --- | --- |
| `server/routes.ts` | 112 | `/api/public/overview`, `/api/public/announcements`, `/api/public/banners`, `/api/public/provinces` |
| `server/routes_modules.ts` | 90 | `/api/tasks`, `/api/tasks/bulk-assign`, `/api/tasks/:id`, `/api/tasks/send-deadline-reminders` |
| `server/routes_doc_verify.ts` | 75 | `/api/public/verify`, `/api/doc-center/overview`, `/api/doc-center/bootstrap`, `/api/doc-center/doc-types` |
| `server/routes_v47.ts` | 75 | `/api/v47/dashboard-actions`, `/api/v47/lkl`, `/api/v47/war-room`, `/api/v47/search` |
| `server/routes_chat.ts` | 72 | `/api/chat/stream`, `/api/chat/unread-summary`, `/api/chat/users`, `/api/chat/privacy` |
| `server/routes_partner_portal.ts` | 49 | `/api/partner-auth/upload-registration-doc`, `/api/partner-auth/register-draft`, `/api/partner-auth/registration-status`, `/api/partner-auth/register` |
| `server/routes_addendum2_editorial.ts` | 38 | `/api/public/news`, `/api/public/articles`, `/api/public/opinions`, `/api/public/editorial` |
| `server/routes_workflow_email.ts` | 37 | `/api/approval-center`, `/api/approval-center/:type`, `/api/email/overview`, `/api/email/scheduler` |
| `server/routes_addendum2_forms_gallery.ts` | 36 | `/api/public/forms`, `/api/v49/forms`, `/api/public/gallery`, `/api/v49/gallery` |
| `server/routes_api_gateway.ts` | 32 | `/api/system/integrations`, `/api/v1/public`, `/api/v1/integrations` |
| `server/routes_addendum.ts` | 26 | `/api/beranda`, `/api/auth/preferences`, `/api/process-tracker/:entityType`, `/api/proposals/:id` |
| `server/routes_v411.ts` | 26 | `/api/personnel/reconcile-accounts`, `/api/role-document-requirements`, `/api/role-document-requirements/:id`, `/api/personnel-documents` |
| `server/routes_org_board.ts` | 25 | `/api/public/organization`, `/api/public/directory`, `/api/public/partners-directory`, `/api/org-board/members` |
| `server/routes_programs_correspondence.ts` | 15 | `/api/public/programs`, `/api/public/organization`, `/api/programs`, `/api/programs/:slug` |
| `server.ts` | 14 | `/api/health`, `/api/ready`, `/api/system/version`, `/robots.txt` |
| `server/routes_trash_drafts.ts` | 10 | `/api/system/trash`, `/api/work-drafts/:entityType` |
| `server/routes_workflow_admin.ts` | 10 | `/api/proposals/:id`, `/api/proposals/change-requests`, `/api/lkl/recap`, `/api/lkl/:id` |
| `server/scheduler.ts` | 8 | `/api/cron/tick`, `/api/automation/overview`, `/api/automation/tick`, `/api/automation/jobs` |
| `server/routes_pdf_tools.ts` | 5 | `/api/files/extract-pdf`, `/api/files/extract-docx`, `/api/watermark/pdf` |

### 21.3 Lampiran B — Inventaris Lengkap Seluruh 182 Tabel Basis Data SQLite

Tabel berikut memuat **seluruh 182 tabel aktual** yang diekstrak langsung dari `sqlite_master` pada basis data runtime SATU DPBI v4.13.0 beserta jumlah kolom, indeks, dan relasi *Foreign Key* utamanya.

**Tabel 21.3 — Daftar Lengkap 182 Tabel Database SQLite SATU DPBI v4.13.0**

| No | Nama Tabel | Kolom | Indeks | Relasi Foreign Key Utama |
| --- | --- | --- | --- | --- |
| 1 | `account_requests` | 22 | 2 | — |
| 2 | `activity_timeline` | 9 | 1 | — |
| 3 | `analytics_snapshots` | 11 | 1 | — |
| 4 | `announcement_history` | 8 | 2 | — |
| 5 | `announcements` | 25 | 2 | — |
| 6 | `api_audit_logs` | 8 | 2 | — |
| 7 | `api_integrations` | 13 | 1 | — |
| 8 | `api_key_scopes` | 3 | 1 | key_id -> api_keys.id (CASCADE) |
| 9 | `api_keys` | 15 | 4 | integration_id -> api_integrations.id (CASCADE) |
| 10 | `api_usage_logs` | 14 | 3 | — |
| 11 | `approval_history` | 13 | 2 | — |
| 12 | `approval_matrix_rules` | 8 | 1 | — |
| 13 | `audit_logs` | 15 | 1 | — |
| 14 | `automation_executions` | 12 | 3 | — |
| 15 | `automation_jobs` | 8 | 2 | — |
| 16 | `automation_rules` | 13 | 2 | — |
| 17 | `backups` | 9 | 1 | — |
| 18 | `batches` | 11 | 2 | — |
| 19 | `blog_approval_history` | 9 | 2 | — |
| 20 | `blog_post_history` | 8 | 2 | — |
| 21 | `blog_posts` | 66 | 3 | — |
| 22 | `blog_slug_redirects` | 4 | 2 | — |
| 23 | `bulk_doc_import_batches` | 10 | 1 | — |
| 24 | `calendar_events` | 25 | 1 | — |
| 25 | `chat_call_sessions` | 14 | 2 | — |
| 26 | `chat_communities` | 10 | 2 | — |
| 27 | `chat_group_invites` | 12 | 3 | — |
| 28 | `chat_join_requests` | 10 | 2 | — |
| 29 | `chat_message_edits` | 8 | 2 | — |
| 30 | `chat_message_reactions` | 5 | 3 | — |
| 31 | `chat_messages` | 44 | 3 | — |
| 32 | `chat_poll_votes` | 5 | 3 | — |
| 33 | `chat_reports` | 11 | 2 | — |
| 34 | `chat_room_audit_logs` | 7 | 2 | — |
| 35 | `chat_room_members` | 22 | 3 | — |
| 36 | `chat_rooms` | 37 | 6 | — |
| 37 | `chat_starred_messages` | 5 | 3 | — |
| 38 | `chat_status_views` | 5 | 2 | — |
| 39 | `chat_statuses` | 16 | 2 | — |
| 40 | `chat_user_privacy` | 5 | 1 | — |
| 41 | `cms_content_history` | 7 | 2 | — |
| 42 | `cms_contents` | 8 | 1 | — |
| 43 | `consent_records` | 9 | 1 | — |
| 44 | `coordinator_reports` | 22 | 2 | — |
| 45 | `correspondence` | 28 | 3 | — |
| 46 | `correspondence_dispositions` | 12 | 2 | — |
| 47 | `curated_gallery` | 29 | 1 | — |
| 48 | `data_correction_requests` | 14 | 2 | — |
| 49 | `delegations` | 13 | 1 | — |
| 50 | `districts` | 3 | 2 | — |
| 51 | `document_approvals` | 12 | 3 | — |
| 52 | `document_attachments` | 8 | 2 | — |
| 53 | `document_audit_logs` | 13 | 3 | — |
| 54 | `document_batch_items` | 22 | 3 | — |
| 55 | `document_batches` | 31 | 2 | — |
| 56 | `document_certificate_types` | 9 | 2 | — |
| 57 | `document_history` | 7 | 2 | — |
| 58 | `document_number_sequences` | 4 | 1 | — |
| 59 | `document_signatures` | 14 | 2 | — |
| 60 | `document_submissions` | 9 | 2 | — |
| 61 | `document_templates` | 17 | 3 | — |
| 62 | `document_verifications` | 11 | 4 | — |
| 63 | `document_versions` | 13 | 3 | — |
| 64 | `documents` | 40 | 3 | — |
| 65 | `duta_portfolios` | 27 | 2 | — |
| 66 | `dynamic_form_drafts` | 7 | 2 | — |
| 67 | `dynamic_form_revisions` | 9 | 2 | — |
| 68 | `dynamic_form_submissions` | 15 | 3 | — |
| 69 | `dynamic_forms` | 43 | 2 | — |
| 70 | `editorial_categories` | 10 | 3 | — |
| 71 | `editorial_comment_history` | 12 | 2 | — |
| 72 | `editorial_comments` | 19 | 2 | — |
| 73 | `editorial_ratings` | 6 | 3 | — |
| 74 | `editorial_revisions` | 12 | 2 | — |
| 75 | `editorial_tags` | 7 | 2 | — |
| 76 | `editorial_views` | 5 | 3 | — |
| 77 | `email_attachments` | 9 | 3 | — |
| 78 | `email_campaigns` | 32 | 2 | — |
| 79 | `email_digest_queue` | 15 | 3 | — |
| 80 | `email_logs` | 14 | 2 | — |
| 81 | `email_promo_clicks` | 5 | 2 | — |
| 82 | `email_queue` | 16 | 3 | — |
| 83 | `email_template_history` | 8 | 2 | — |
| 84 | `email_templates` | 10 | 2 | — |
| 85 | `emergency_contacts` | 14 | 2 | — |
| 86 | `evaluations` | 18 | 1 | — |
| 87 | `excel_import_logs` | 13 | 1 | — |
| 88 | `faq_candidates` | 12 | 1 | — |
| 89 | `file_access_grants` | 6 | 4 | — |
| 90 | `flagship_programs` | 30 | 2 | — |
| 91 | `form_invitations` | 15 | 4 | — |
| 92 | `form_slug_redirects` | 4 | 2 | — |
| 93 | `form_submission_history` | 9 | 2 | — |
| 94 | `gallery_download_logs` | 7 | 2 | — |
| 95 | `gallery_history` | 8 | 2 | — |
| 96 | `handovers` | 15 | 2 | — |
| 97 | `help_articles` | 14 | 2 | — |
| 98 | `idempotency_keys` | 7 | 2 | — |
| 99 | `import_batches` | 14 | 1 | — |
| 100 | `inactive_reminder_exclusions` | 5 | 1 | — |
| 101 | `inactive_reminder_logs` | 10 | 3 | — |
| 102 | `incidents` | 17 | 2 | — |
| 103 | `invitations` | 21 | 2 | — |
| 104 | `letterhead_configs` | 31 | 1 | — |
| 105 | `lkl_comments` | 9 | 2 | — |
| 106 | `lkl_reports` | 57 | 4 | — |
| 107 | `lkl_revisions` | 8 | 2 | — |
| 108 | `location_exceptions` | 10 | 1 | — |
| 109 | `location_verifications` | 13 | 1 | — |
| 110 | `notification_preferences` | 12 | 1 | — |
| 111 | `notifications` | 9 | 2 | — |
| 112 | `official_document_signers` | 21 | 2 | document_id -> official_documents.id (CASCADE) |
| 113 | `official_document_types` | 25 | 2 | — |
| 114 | `official_documents` | 73 | 10 | — |
| 115 | `official_number_cancellations` | 10 | 2 | — |
| 116 | `org_position_history` | 13 | 3 | — |
| 117 | `organization_positions` | 23 | 1 | — |
| 118 | `organization_terms` | 7 | 2 | — |
| 119 | `organization_units` | 10 | 2 | — |
| 120 | `otp_challenges` | 14 | 2 | — |
| 121 | `partner_accounts` | 40 | 3 | — |
| 122 | `partner_agreements` | 10 | 1 | partner_id -> partners_directory.id (CASCADE) |
| 123 | `partner_categories` | 9 | 2 | — |
| 124 | `partner_documents` | 13 | 2 | partner_account_id -> partner_accounts.id (CASCADE) |
| 125 | `partner_evaluations` | 12 | 2 | — |
| 126 | `partner_messages` | 8 | 2 | — |
| 127 | `partner_proposals` | 32 | 3 | — |
| 128 | `partner_registration_drafts` | 7 | 3 | — |
| 129 | `partner_revisions` | 9 | 1 | partner_id -> partners_directory.id (CASCADE) |
| 130 | `partner_sessions` | 8 | 2 | partner_account_id -> partner_accounts.id (CASCADE) |
| 131 | `partner_submissions` | 13 | 1 | partner_id -> partners_directory.id (CASCADE) |
| 132 | `partner_tasks` | 13 | 2 | — |
| 133 | `partner_verification_history` | 9 | 2 | partner_account_id -> partner_accounts.id (CASCADE) |
| 134 | `partners_directory` | 29 | 4 | — |
| 135 | `password_resets` | 6 | 2 | — |
| 136 | `pdf_watermarked_files` | 10 | 2 | — |
| 137 | `personnel` | 64 | 7 | — |
| 138 | `personnel_batch_history` | 11 | 3 | — |
| 139 | `personnel_document_versions` | 13 | 3 | — |
| 140 | `personnel_documents` | 25 | 3 | — |
| 141 | `portfolio_history` | 8 | 2 | — |
| 142 | `promotional_email_preferences` | 8 | 3 | — |
| 143 | `proposal_change_requests` | 15 | 2 | — |
| 144 | `proposal_versions` | 8 | 1 | — |
| 145 | `proposals` | 51 | 4 | — |
| 146 | `provinces` | 15 | 1 | — |
| 147 | `public_banners` | 20 | 2 | — |
| 148 | `publication_distributions` | 19 | 3 | — |
| 149 | `reference_sequences` | 3 | 1 | — |
| 150 | `regencies` | 7 | 2 | — |
| 151 | `region_history` | 7 | 2 | — |
| 152 | `regional_board_members` | 32 | 3 | province_code -> provinces.code (CASCADE) |
| 153 | `regional_board_revisions` | 12 | 2 | board_member_id -> regional_board_members.id (CASCADE) |
| 154 | `regional_board_submissions` | 13 | 2 | board_member_id -> regional_board_members.id (CASCADE) |
| 155 | `regional_chapters` | 12 | 4 | province_code -> provinces.code (CASCADE) |
| 156 | `risk_assessments` | 14 | 1 | — |
| 157 | `role_document_requirements` | 16 | 3 | — |
| 158 | `saved_views` | 6 | 1 | — |
| 159 | `scheduled_jobs` | 20 | 4 | — |
| 160 | `scheduler_runs` | 8 | 2 | — |
| 161 | `schema_migrations` | 3 | 0 | — |
| 162 | `sessions` | 8 | 2 | user_id -> users.id (CASCADE) |
| 163 | `stored_files` | 10 | 1 | — |
| 164 | `support_ticket_routing` | 11 | 1 | — |
| 165 | `support_ticket_routing_history` | 13 | 2 | — |
| 166 | `support_ticket_typing` | 5 | 1 | — |
| 167 | `support_tickets` | 32 | 4 | — |
| 168 | `system_errors` | 6 | 2 | — |
| 169 | `system_settings` | 3 | 1 | — |
| 170 | `task_comments` | 6 | 2 | — |
| 171 | `task_status_history` | 9 | 2 | — |
| 172 | `tasks` | 38 | 3 | — |
| 173 | `temporary_permissions` | 15 | 2 | — |
| 174 | `ticket_messages` | 13 | 2 | — |
| 175 | `trusted_devices` | 10 | 3 | user_id -> users.id (CASCADE) |
| 176 | `two_person_approvals` | 16 | 2 | — |
| 177 | `user_preferences` | 7 | 1 | — |
| 178 | `users` | 22 | 2 | — |
| 179 | `villages` | 3 | 2 | — |
| 180 | `war_room_briefs` | 19 | 2 | — |
| 181 | `whistleblowing_reports` | 10 | 2 | — |
| 182 | `work_drafts` | 7 | 3 | — |

### 21.4 Lampiran C — Daftar Berkas Audit Repository & Penutup Dokumen

- `/docs/pedoman-induk/DAFTAR_FITUR_DAN_MODUL_AUDIT.md` — Inventaris rinci modul, rute publik/privat, serta endpoint hasil audit.
- `/docs/pedoman-induk/DAFTAR_TEMUAN_BELUM_TERVERIFIKASI.md` — Catatan transparan mengenai istilah YASSPI, Gemini AI, Google Drive, SMTP, MySQL, WebRTC, dan akses produksi langsung.
- `/docs/pedoman-induk/DAFTAR_KETERBATASAN_DAN_RISIKO.md` — Analisis keterbatasan teknis SQLite/Passenger/penyimpanan serta matriks risiko.
- `/docs/pedoman-induk/CHANGELOG_PENYUSUNAN_PEDOMAN.md` — Riwayat penyusunan dokumen induk ini.
- Dokumentasi teknis pendamping di root repository: `ARSITEKTUR_SISTEM.md`, `STRUKTUR_DATABASE.md`, `PANDUAN_ADMIN.md`, `PANDUAN_PENGGUNA.md`, `PANDUAN_KEAMANAN.md`, `PANDUAN_BACKUP_RESTORE.md`, `PANDUAN_DEPLOYMENT_SATU_DPBI.md`, `docs/RBAC.md`, `docs/WORKFLOWS.md`, `docs/HANDOVER_GUIDE.md`.

> **[INFO] Penutup Resmi — Pengesahan Pedoman Induk**
> Buku Pedoman Induk SATU DPBI v4.13.0 ini disusun berdasarkan kondisi faktual kode sumber, skema basis data, serta tampilan antarmuka resmi per tanggal **27 Desember 2026**. Setiap pembaruan sistem pada versi minor maupun mayor berikutnya wajib diikuti pemutakhiran pada sumber markdown/skrip di `/docs/pedoman-induk/src/` dan kompilasi ulang dokumen induk agar keselarasan tata kelola organisasi dan rekayasa perangkat lunak terus terjaga secara berkelanjutan.

---
