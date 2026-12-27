import fs from 'node:fs';
import path from 'node:path';

const AUDIT_PATH = path.resolve(process.cwd(), 'docs/pedoman-induk/src/audit-data.json');
const OUT_DIR = path.resolve(process.cwd(), 'docs/pedoman-induk');
const audit = JSON.parse(fs.readFileSync(AUDIT_PATH, 'utf8'));

// Group endpoints by file
const epByFile = new Map<string, Array<{ method: string; path: string }>>();
for (const ep of audit.endpoints as Array<{ method: string; path: string; file: string }>) {
  if (!epByFile.has(ep.file)) epByFile.set(ep.file, []);
  epByFile.get(ep.file)!.push({ method: ep.method, path: ep.path });
}

// Extract public & private routes directly from src/lib/routes.ts
const routesSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/lib/routes.ts'), 'utf8');
const publicRoutes = Array.from(new Set(Array.from(routesSrc.slice(0, routesSrc.indexOf('export function matchPrivateRoute')).matchAll(/['"](\/[^'"]*)['"]/g)).map((m) => m[1])));
const privateRoutes = Array.from(new Set(Array.from(routesSrc.slice(routesSrc.indexOf('export function matchPrivateRoute'), routesSrc.indexOf('export function getRouteTitle')).matchAll(/['"](\/[^'"]*)['"]/g)).map((m) => m[1])));

// Group email templates by category
const tplByCat = new Map<string, number>();
for (const t of audit.emailTemplates as Array<{ category?: string }>) {
  const c = t.category || 'umum';
  tplByCat.set(c, (tplByCat.get(c) || 0) + 1);
}

// 1. DAFTAR_FITUR_DAN_MODUL_AUDIT.md
const fiturMd = `# DAFTAR FITUR DAN MODUL HASIL AUDIT SATU DPBI v4.13.0

**Tanggal Audit:** 27 Desember 2026  
**Basis Pemeriksaan:** Repository aktual \`SATU DPBI\` (\`package.json\` v4.13.0), skema SQLite WAL (\`${audit.counts.sqliteTables}\` tabel, \`${audit.counts.migrations}\` migrasi), dan \`${audit.counts.endpoints}\` definisi endpoint Express.

---

## 1. Ringkasan Statistik Sistem Terverifikasi

| Komponen Audit | Jumlah Aktual | Sumber Kebenaran |
| --- | ---: | --- |
| Tabel Database SQLite (WAL) | ${audit.counts.sqliteTables} | \`sqlite_master\` via \`server/db.ts\` |
| Tabel Referensi Skema MySQL (Subset v4.4.0) | ${audit.counts.mysqlReferenceTables} | \`database/schema_mysql.sql\` |
| Riwayat Migrasi Database | ${audit.counts.migrations} | Tabel \`schema_migrations\` (Versi 1–41) |
| Definisi Endpoint HTTP Express | ${audit.counts.endpoints} | \`server.ts\` + 17 berkas router/modul |
| Peran RBAC Internal (\`RoleCode\`) | ${audit.rbacSummary.length} | \`src/lib/rbac.ts\` (\`BASE_ROLE_PERMISSIONS\`) |
| Bidang Resmi Pengurus Nasional | ${audit.officialBidangs.length} | \`OFFICIAL_BIDANGS\` di \`src/lib/rbac.ts\` |
| Unit Struktur Organisasi | ${audit.counts.orgUnits} | Tabel \`organization_units\` |
| Job Otomatisasi Terjadwal (\`automation_jobs\`) | ${audit.counts.automationJobs} | \`server/scheduler.ts\` & tabel \`automation_jobs\` |
| Aturan Otomatisasi Event-Driven (\`automation_rules\`) | ${audit.counts.automationRules} | \`server/automationEngine.ts\` |
| Jenis Dokumen Resmi (\`official_document_types\`) | ${audit.counts.officialDocTypes} | \`server/routes_doc_verify.ts\` |
| Jenis Sertifikat (\`document_certificate_types\`) | ${audit.counts.certTypes} | \`server/routes_doc_verify.ts\` |
| Templat Email HTML (\`email_templates\`) | ${audit.counts.emailTemplates} | \`server/email.ts\` & tabel \`email_templates\` |
| Kunci Pengaturan Sistem (\`system_settings\`) | ${audit.counts.systemSettings} | Tabel \`system_settings\` |
| Provinsi Terdaftar & Chat Wilayah | ${audit.counts.provinces} | Tabel \`provinces\` & \`room-prov-XX\` |
| Rute Halaman Publik Terdaftar | ${publicRoutes.length} | \`isPublicWebsitePath()\` di \`src/lib/routes.ts\` |
| Rute Halaman Portal Internal Terdaftar | ${privateRoutes.length} | \`matchPrivateRoute()\` di \`src/lib/routes.ts\` |

---

## 2. Inventaris Modul Aplikasi & Fitur Terverifikasi

### A. Portal Publik, Verifikasi & Redaksi
1. **Portal Beranda & Identitas DPBI (\`/\`, \`/tentang\`, \`/wilayah\`, \`/direktori\`, \`/program\`)**: Statistik publik ber-cache, direktori duta/pengurus bebas-PII, profil 38 provinsi, program unggulan, serta pengalihan tautan warisan \`verify.dutapelajarberbudaya.web.id\` ke \`/verify\`.
2. **Portal Verifikasi Dokumen Publik (\`/verify\`, \`/verify/:id\`, \`/verify/valid/:id\`, \`/verify/invalid/:id\`)**: Mendukung 4 metode verifikasi (Input ID/Nomor Surat, Kamera QR \`jsQR\`, Unggah Gambar QR, Unggah PDF/DOCX dengan pencocokan SHA-256). Berkas diblokir \`HTTP 410\` jika dokumen dicabut.
3. **Pustaka Dokumen & SOP Publik (\`/pustaka-dokumen\`, \`/pustaka-sop\`)**: Menampilkan dokumen resmi bertanda publik serta SOP organisasi tanpa mengekspos berkas privat.
4. **Portal Kemitraan Terpisah (\`/mitra\`)**: Menggunakan tabel \`partner_accounts\`, \`partner_sessions\`, cookie khusus \`dpbi_partner_sid\`, serta pengajuan kolaborasi eksternal terpisah dari RBAC internal.
5. **Berita, Artikel, Opini, Galeri, & Formulir Publik (\`/berita\`, \`/artikel\`, \`/opini\`, \`/galeri\`, \`/formulir/:id\`)**: Dilengkapi RSS, Google News Sitemap, JSON-LD SEO, tanda air galeri, dan pelacakan keterisian formulir dinamis.
6. **Aktivasi Undangan & Pemulihan Akun (\`/aktivasi\`, \`/forgot-password\`, \`/reset-password\`, \`/admin-access\`, \`/superadmin-access\`)**: Token aktivasi sekali pakai, reset sandi via email/token, OTP tantangan HttpOnly, Trusted Device 30 hari, serta jalur darurat pemeliharaan.

### B. Portal Internal & Tata Kelola Organisasi
1. **Beranda, Dashboard & Analitik Dampak (\`/beranda\`, \`/dashboard\`, \`/analitik\`, \`/aktivitas-saya\`)**: KPI nasional, grafik rekap wilayah (Recharts), agenda terdekat, dan analitik keterlibatan.
2. **Struktur Organisasi, Dewan Pembina & Pengurus Wilayah (\`/organisasi\`, \`/pengurus-wilayah\`)**: Kelola 10 unit organisasi, 6 Bidang Pengurus Nasional, delegasi sementara, izin temporer Super Admin, serta pengurus wilayah 38 provinsi.
3. **Manajemen Personalia & Verifikasi Dokumen Pribadi (\`/personalia\`, \`/personalia/import\`, \`/profil\`)**: 64 kolom profil personalia, pemisahan identitas akun vs personalia, pembuatan kode anggota CSPRNG \`DPBI-YYYY-XXXXXXXX\`, impor massal CSV/XLSX (\`exceljs\`) dengan validasi URL Google Drive, kelengkapan berkas per peran (\`role_document_requirements\`), dan sinkronisasi lintas modul atomik.
4. **Wilayah 38 Provinsi & Peta Interaktif (\`/wilayah\`)**: Peta GeoJSON 38 provinsi dan 517 kabupaten/kota, kop surat provinsi, statistik kohort Duta per provinsi.
5. **Angkatan, Masa Tugas & Alumni (\`/angkatan\`, \`/alumni\`)**: Siklus masa tugas (default 4 bulan / dapat dikonfigurasi), aturan isolasi kohort Non-Duta (\`users.batch_id = NULL\`, \`personnel.batch_id = ""\`), alur pengajuan tutup angkatan (TPA oleh Seknas), dan jendela akses Alumni 30 hari sebelum \`arsip_terkunci\`.
6. **Proposal, Program Unggulan, LKL & Laporan Koordinator (\`/proposal\`, \`/program\`, \`/laporan-kegiatan\`, \`/laporan-koordinator\`)**: Mesin perutean persetujuan otomatis (\`resolveProposalApprover()\`), sinkronisasi otomatis proposal disetujui menjadi Program Unggulan \`aktif\`, antrean LKL luring (PWA Service Worker), bukti foto + lokasi GPS, serta pengingat H+1 s.d. H+7 WIB.
7. **Pusat Persetujuan & Two-Person Approval (\`/persetujuan\`)**: Pemisahan ketat anti self-approval (\`HTTP 403\`), SLA antrean dipantau scheduler WIB, TPA untuk aksi kritikal, dan jalur \`SUPER_ADMIN_DIRECT_OVERRIDE_TPA\` beralasan minimal 8 karakter.
8. **Pusat Dokumen Resmi, TTE Internal, Sertifikat Massal & Persuratan (\`/pusat-dokumen\`, \`/persuratan\`, \`/dokumen\`)**: Penomoran otomatis berbasis WIB, 13 kategori dokumen resmi, 4 kategori sertifikat, parsing draf DOCX, watermark gambar/teks, segel QR TTE internal, pencetakan PDF massal ZIP, penguncian lampiran pasca-terbit (\`HTTP 409\`), serta pencabutan nomor/dokumen.

### C. Komunikasi, Pengawasan & Administrasi Sistem
1. **Pusat Obrolan Terpadu (\`/obrolan\`, \`/saluran/:slug\`, \`/gabung/:token\`)**: 38 ruang provinsi otomatis (\`room-prov-XX\`), filter angkatan (\`?batchId=\`), DM privat terisolasi bahkan dari Super Admin, Channel organisasi terjadwal, serta pelindungan bukti pengaduan (\`evidence_hold -> HTTP 423\`).
2. **Pusat Email & Pengumuman (\`/email\`, \`/pengumuman\`)**: 69 templat HTML berdesain Dark Hero + Dual Logo (\`${Array.from(tplByCat.entries()).map(([k, v]) => `${k}: ${v}`).join(', ')}\`), 30 variabel whitelist aman XSS, pengumuman nasional/wilayah/angkatan terjadwal, dan opt-out \`/berhenti-berlangganan\`.
3. **Studio Konten CMS, Galeri & Form Builder (\`/studio-konten\`, \`/kalendar-editorial\`, \`/pustaka-media\`, \`/analitik-konten\`, \`/formulir-builder\`, \`/galeri-admin\`, \`/mitra-kelola\`)**: Manajemen publikasi berjenjang, pustaka media deduplikasi SHA-256, dan pembangun formulir dinamis.
4. **Perlindungan Peserta, Evaluasi & Arsip (\`/perlindungan\`, \`/evaluasi\`, \`/arsip\`)**: Penilaian risiko kegiatan (<18 tahun wajib minimal 2 pendamping dewasa), pelaporan insiden & whistleblowing dengan *conflict rerouting* otomatis, serta arsip organisasi.
5. **Pusat Bantuan & Kendala 2-Arah (\`/bantuan\`, \`/kendala\`)**: Tiket kendala dua arah, lampiran \`.docx/.xlsx\`, penugasan PIC Super Admin, dan mekanisme tutup bersama (*mutual-close*).
6. **Kontrol Sistem, Backup WAL-Safe, Otomatisasi & Sampah (\`/sistem\`, \`/status-sistem\`, \`/audit-log\`, \`/otomatisasi\`, \`/sampah\`, \`/pengaturan/*\`)**: Cadangan ZIP konsisten \`VACUUM INTO\` + manifest SHA-256, pemulihan dengan safety snapshot, Mode Pemeliharaan bertarget, 19 job & 14 rule otomatisasi WIB, serta Pusat Sampah & aksi massal berpersetujuan ganda.
7. **API Integration Center v1 (\`/pengaturan/integrasi\`)**: 14 scope granular (10 baca publik, 4 integrasi dua arah), kunci SHA-256, pembatasan domain CORS, *sliding-window rate limiter*, log penggunaan IP tersamarkan, dan uji koneksi anti-SSRF.

---

## 3. Distribusi Endpoint Express per Berkas Sumber (${audit.counts.endpoints} Total)

| Berkas Router / Server | Jumlah Endpoint | Cakupan Fungsional Utama |
| --- | ---: | --- |
${Array.from(epByFile.entries())
  .sort((a, b) => b[1].length - a[1].length)
  .map(([file, list]) => `| \`${file}\` | ${list.length} | ${Array.from(new Set(list.map((e) => e.path.split('/').slice(0, 4).join('/')))).slice(0, 3).join(', ')} |`)
  .join('\n')}
`;

fs.writeFileSync(path.join(OUT_DIR, 'DAFTAR_FITUR_DAN_MODUL_AUDIT.md'), fiturMd);

// 2. DAFTAR_TEMUAN_BELUM_TERVERIFIKASI.md
const temuanMd = `# DAFTAR TEMUAN BELUM TERIMPLEMENTASI & BELUM TERVERIFIKASI — SATU DPBI v4.13.0

Dokumen ini mencatat secara jujur seluruh aspek organisasi, konfigurasi, maupun fitur yang dalam kode sumber aktual versi **4.13.0** berstatus **BELUM TERIMPLEMENTASI**, **DINONAKTIFKAN**, **BERGANTUNG KONFIGURASI EKSTERNAL**, atau **BELUM TERVERIFIKASI** dari lingkungan sandbox pengembangan.

| No | Aspek / Topik | Status Audit | Fakta Kode Sumber & Basis Data Aktual | Dampak & Rekomendasi |
| --- | --- | --- | --- | --- |
| 1 | Penamaan & entitas eksplisit **YASSPI** | **BELUM TERIMPLEMENTASI** sebagai entitas kode/DB | Penelusuran penuh pada \`server/\`, \`src/\`, dan \`database/\` tidak menemukan string \`YASSPI\`. Struktur pembina tercatat generik sebagai \`Dewan Pembina Yayasan\` / \`Ketua Yayasan & Super Admin\` (\`server/seed.ts\`, \`PublicAboutPage.tsx\`). | Diakui dalam tata kelola organisasi sebagai konteks naungan yayasan; bila diperlukan identitas resmi pada kop surat/portal publik, tambahkan konstanta/pengaturan resmi di \`system_settings\`. |
| 2 | Peran terpisah bernama \`admin\`, \`founder\`, dan \`co_founder\` di RBAC | **BERBEDA STRUKTUR** di \`src/lib/rbac.ts\` | \`RoleCode\` hanya memiliki 8 nilai: \`super_admin\`, \`wakil_super_admin\`, \`penanggung_jawab\`, \`pengurus_nasional\`, \`sekretariat_nasional\`, \`koordinator_wilayah\`, \`duta\`, \`alumni\`. \`founder\` dan \`co_founder\` berbentuk unit struktur di \`organization_units\` (bukan \`RoleCode\`). | Gunakan pemetaan \`founder\`/\`co_founder\` via \`organization_units\` + \`personnel\`, serta peta fungsi "Admin" operasional ke \`super_admin\` / \`wakil_super_admin\` / \`sekretariat_nasional\`. |
| 3 | Integrasi **Gemini AI** (\`GEMINI_API_KEY\` & \`@google/genai\`) | **BELUM TERIMPLEMENTASI** di runtime | \`GEMINI_API_KEY\` tercantum di \`.env.example\` dan \`@google/genai\` di \`package.json\`, tetapi \`POST /api/v47/writing-assistant/draft\` bekerja menggunakan templat terkurasi luring + \`redactPiiText()\`, tanpa panggilan API model eksternal. | Aman dari kebocoran PII ke pihak ketiga dan berfungsi luring; jangan mendokumentasikannya sebagai AI generatif daring aktif. |
| 4 | Integrasi **Google Drive** penuh (OAuth upload / sinkronisasi otomatis) | **TERBATAS / PARSIAL** | Sistem memvalidasi format URL HTTPS \`drive.google.com\` / \`docs.google.com\` dan mengekstrak ID berkas. Pengecekan aksesibilitas daring hanya aktif jika \`GOOGLE_DRIVE_API_KEY\` terisi; jika kosong status jatuh ke \`menunggu_verifikasi_manual\`. | Unggahan utama tetap mengandalkan penyimpanan privat lokal \`storage/private/\`; pastikan pemilik berkas Drive mengatur izin baca bila menautkan tautan eksternal. |
| 5 | Pengiriman Email Nyata via **SMTP Live** | **BELUM TERVERIFIKASI** di lingkungan sandbox | \`server/email.ts\` mendukung \`nodemailer\` SMTP nyata bila \`SMTP_HOST\`, \`SMTP_USER\`, dan \`SMTP_PASS\` terkonfigurasi. Di lingkungan tanpa kredensial SMTP, sistem masuk ke mode \`sandbox_outbox\`. | Verifikasi pengiriman email nyata wajib dilakukan pada server produksi/staging dengan kredensial SMTP resmi melalui uji kirim di \`/email\`. |
| 6 | Adapter Runtime & Skema **MySQL** penuh v4.13.0 | **BELUM TERIMPLEMENTASI** (Adapter) & **TERTINGGAL** (Skema) | \`server/db.ts\` berjalan eksklusif pada \`node:sqlite\` (\`${audit.counts.sqliteTables}\` tabel, 41 migrasi). \`database/schema_mysql.sql\` hanya mencakup \`${audit.counts.mysqlReferenceTables}\` tabel referensi (sampai basis v4.4.0) dan belum ada driver MySQL runtime. | Anggap SQLite mode WAL sebagai satu-satunya mesin basis data produksi resmi v4.13.0; perbarui atau tandai \`schema_mysql.sql\` sebagai referensi parsial. |
| 7 | Fitur Panggilan Suara/Video **WebRTC** & Rekaman Suara Obrolan Baru | **DINONAKTIFKAN PERMANEN (HTTP 410)** | Endpoint terkait pada \`server/routes_chat.ts\` mengembalikan \`HTTP 410 Gone\` sesuai kebijakan penonaktifan v4.12.0 demi keamanan pelajar dan stabilitas hosting. | Tidak tersedia bagi pengguna; gunakan pesan teks, lampiran dokumen aman, atau rapat teragenda eksternal. |
| 8 | Integrasi **Kemendikdasmen** | **DINONAKTIFKAN PERMANEN** | Flag \`KEMENDIKDASMEN_INTEGRATION_ENABLED=false\` di \`.env.example\` dan panel terkait telah dihapus dari antarmuka pengaturan/integrasi. | Tidak ada pertukaran data otomatis ke sistem Kemendikdasmen pada versi 4.13.0. |
| 9 | Kondisi Server Produksi Langsung (SSH, cPanel Passenger, Vercel Split, SSL, Cron cPanel) | **BELUM TERVERIFIKASI** dari workspace | Lingkungan sandbox ini tidak memiliki akses SSH langsung ke \`/home/satudut1/satu-dpbi\` maupun panel ArenHost/cPanel/Vercel produksi. | Seluruh prosedur produksi didokumentasikan berdasarkan skrip, konfigurasi Passenger/Cron, dan panduan resmi di repository, lalu diverifikasi operator saat rilis. |
| 10 | Utilitas Biner OS Opsional (**Ghostscript** & **Poppler \`pdftotext\`**) | **BERGANTUNG HOSTING** | \`server/routes_pdf_tools.ts\` dan \`envVars\` mendukung \`GHOSTSCRIPT_PATH\` / \`PDFTOTEXT_PATH\`. Di container/shared hosting tertentu biner OS ini mungkin tidak tersedia. | Uji ketersediaan \`gs\` dan \`pdftotext\` di \`/status-sistem\` atau gunakan fallback library JS (\`pdf-lib\`, \`jsPDF\`). |
`;

fs.writeFileSync(path.join(OUT_DIR, 'DAFTAR_TEMUAN_BELUM_TERVERIFIKASI.md'), temuanMd);

// 3. DAFTAR_KETERBATASAN_DAN_RISIKO.md
const risikoMd = `# DAFTAR KETERBATASAN TEKNIS & RISIKO OPERASIONAL — SATU DPBI v4.13.0

Dokumen ini memetakan keterbatasan arsitektur aktual serta risiko tata kelola dan operasional yang harus dipahami oleh Pimpinan, Super Admin, dan Tim Pengembang SATU DPBI.

## 1. Keterbatasan Teknis Sistem

| Kode | Kategori | Keterbatasan Aktual | Dampak Operasional | Mitigasi Saat Ini |
| --- | --- | --- | --- | --- |
| KT-01 | Basis Data | **SQLite Penulis Tunggal (\`node:sqlite\`)** dengan file lokal \`satu_dpbi.sqlite\` + \`-wal/-shm\`. | Tidak dirancang untuk multi-node horizontal scaling yang berbagi file DB lintas kontainer atau NFS. | Gunakan 1 node backend utama berdisk lokal cepat, mode WAL, \`busy_timeout\`, dan snapshot \`VACUUM INTO\`. |
| KT-02 | Penjadwalan Hosting | **Proses Node.js Passenger/Serverless dapat idle/sleep** saat tidak ada trafik HTTPS masuk. | Timer \`setInterval\` internal (\`scheduler.ts\`) tidak berjalan ketika proses ditidurkan server hosting. | Wajib jadwalkan cPanel Cron tiap 5 menit ke \`POST/GET /api/cron/tick\` (\`X-Cron-Secret\`) atau CLI \`scripts/email-worker-cron.ts\`. |
| KT-03 | Penyimpanan Berkas | Berkas unggahan (\`storage/private/\`) dan backup (\`storage/backups/\`) berada pada **disk lokal server**. | Jika disk penuh (\`HTTP 507\`) atau server rusak tanpa salinan off-site, arsip dapat hilang. | Pantau metrik disk di \`/status-sistem\`, jalankan deduplikasi SHA-256, dan unduh arsip backup ZIP secara berkala ke penyimpanan off-site. |
| KT-04 | Pemeliharaan Kode | Sebagian berkas router backend berukuran besar (\`server/routes.ts\`, \`server/routes_addendum.ts\`, \`server/db.ts\`). | Perubahan pada alur inti berisiko memengaruhi lintas modul jika tidak disertai pengujian regresi. | Wajib jalankan \`npm run lint\`, \`npm test\` (seluruh test suite \`server/*.test.ts\` & \`src/lib/*.test.ts\`), dan \`npm run build\`. |
| KT-05 | Skema Ganda | \`database/schema_mysql.sql\` (${audit.counts.mysqlReferenceTables} tabel) tertinggal jauh dari SQLite (${audit.counts.sqliteTables} tabel). | Tim baru bisa keliru mengira produksi memakai MySQL atau mencoba mengeksekusi migrasi v4.13 di MySQL. | Dokumentasi eksplisit menetapkan SQLite WAL sebagai mesin tunggal v4.13.0 dan melabeli MySQL sebagai referensi historis v4.4.0. |
| KT-06 | Verifikasi Eksternal | Validasi berkas Google Drive bergantung pada izin publik/berbagi tautan & \`GOOGLE_DRIVE_API_KEY\`. | Tautan Drive privat gagal dicek otomatis dan memerlukan verifikasi manual Seknas/Korwil. | Status jatuh aman ke \`menunggu_verifikasi_manual\` dengan instruksi berbagi yang jelas. |

## 2. Matriks Risiko Tata Kelola, Keamanan & Operasional

| Kode | Skenario Risiko | Tingkat Risiko | Kontrol Pencegahan & Pemulihan |
| --- | --- | :---: | --- |
| RS-01 | **Pemulihan Backup (Restore) yang Keliru** menimpa transaksi terbaru atau berasal dari arsip korup. | **Tinggi** | Memerlukan izin \`sistem:restore\` (Super Admin), validasi SHA-256 + \`integrity_check\` pra-pulih, **Pre-Restore Safety Snapshot** otomatis, serta pembersihan atomik \`-wal/-shm\`. |
| RS-02 | **Penyalahgunaan atau Kebocoran API Key v1 / Kredensial Admin**. | **Tinggi** | Key mentah tampil 1 kali saja, DB menyimpan hash SHA-256, header Bearer wajib, validasi \`allowed_domains\`, rate limiter, dan audit \`api_usage_logs\`; segera rotasi/cabut key di \`/pengaturan/integrasi\`. |
| RS-03 | **Pelanggaran Privasi Pelajar di Bawah Umur (<18 Tahun) & Kebocoran PII di Portal Publik**. | **Kritis** | Endpoint publik & portal \`/verify/:id\` melarang PII sensitif; pesan galeri/artikel tervalidasi; DM chat terisolasi; kegiatan peserta <18 tahun mewajibkan >= 2 pendamping dewasa di modul \`/perlindungan\`. |
| RS-04 | **Konflik Kepentingan pada Penyetujuan atau Laporan Whistleblowing**. | **Tinggi** | Blokir tegas *self-approval* (\`HTTP 403\`), TPA 2 orang berbeda untuk aksi kritikal, *conflict rerouting* pada pengaduan pejabat internal, dan \`evidence_hold\` (\`HTTP 423\`) pada pesan bukti. |
| RS-05 | **Kegagalan Migrasi atau Kesalahan Deployment di Server Produksi** (menimpa \`.env\` / \`storage/\` / DB aktif). | **Tinggi** | Wajib backup WAL-safe lengkap sebelum deploy, uji migrasi pada DB salinan terisolasi, larangan menimpa \`.env\`, \`data/\`, \`storage/\`, dan \`.htaccess\`. |
| RS-06 | **Alumni Kehilangan Akses Mendadak Setelah Masa Bakti Berakhir**. | **Sedang** | Jendela akses 30 hari dengan pengingat bertahap (H-7, H-3, Hari Terakhir), opsi unduh sertifikat/portofolio mandiri, dan hak perpanjangan sementara oleh Super Admin. |
`;

fs.writeFileSync(path.join(OUT_DIR, 'DAFTAR_KETERBATASAN_DAN_RISIKO.md'), risikoMd);

// 4. CHANGELOG_PENYUSUNAN_PEDOMAN.md
const changelogMd = `# CHANGELOG PENYUSUNAN BUKU PEDOMAN INDUK SATU DPBI

| Versi Dokumen | Tanggal | Versi Sistem Acuan | Penulis / Penyusun | Ringkasan Perubahan |
| --- | --- | --- | --- | --- |
| **1.0.0** | 27 Desember 2026 | **SATU DPBI v4.13.0** | Tim Arsitektur & Dokumentasi SATU DPBI | Penyusunan edisi perdana **Buku Pedoman Induk SATU DPBI** (21 Bab lengkap, Kata Pengantar, Daftar Isi/Gambar/Tabel dengan nomor halaman terkalibrasi dua-pass, 13 diagram alur SVG Bahasa Indonesia bebas potong, 18 tangkapan layar aplikasi aktual tersanitasi PII, inventaris 182 tabel SQLite, 41 migrasi, 755 endpoint, 19 job & 14 aturan otomatisasi, 69 templat email, serta dokumen audit kejujuran sistem). |

## Daftar Artefak Pendukung yang Dihasilkan
1. \`/BUKU_PEDOMAN_INDUK_SATU_DPBI_v4.13.0.pdf\` — Dokumen PDF Induk resmi berformat A4.
2. \`/docs/pedoman-induk/src/\` — Sumber terstruktur yang dapat disunting dan dikompilasi ulang (\`chapters_*.ts\`, \`build-book.ts\`, \`generate-diagrams.ts\`, \`extract-audit.ts\`, \`audit-data.json\`, serta \`BUKU_PEDOMAN_INDUK_SATU_DPBI_v4.13.0.md\`).
3. \`/docs/pedoman-induk/screenshots/\` — 18 tangkapan layar antarmuka aktual Mode Terang tanpa PII.
4. \`/docs/pedoman-induk/diagrams/\` — 13 diagram arsitektur dan alur kerja SVG berbahasa Indonesia.
5. \`/docs/pedoman-induk/DAFTAR_FITUR_DAN_MODUL_AUDIT.md\` — Inventaris modul, rute, endpoint, dan komponen terverifikasi.
6. \`/docs/pedoman-induk/DAFTAR_TEMUAN_BELUM_TERVERIFIKASI.md\` — Daftar terbuka kesenjangan/fitur belum terverifikasi.
7. \`/docs/pedoman-induk/DAFTAR_KETERBATASAN_DAN_RISIKO.md\` — Peta keterbatasan teknis & risiko operasional.
8. \`/docs/pedoman-induk/CHANGELOG_PENYUSUNAN_PEDOMAN.md\` — Riwayat penyusunan dokumen ini.
`;

fs.writeFileSync(path.join(OUT_DIR, 'CHANGELOG_PENYUSUNAN_PEDOMAN.md'), changelogMd);
console.log('Generated 4 supporting audit markdown files in:', OUT_DIR);
