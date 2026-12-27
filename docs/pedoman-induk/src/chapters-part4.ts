import type { AuditData, Chapter } from './book-types';

export function buildChaptersPart4(audit: AuditData): Chapter[] {
  // Group endpoints per file
  const epByFile = new Map<string, Array<{ method: string; path: string }>>();
  for (const ep of audit.endpoints) {
    if (!epByFile.has(ep.file)) epByFile.set(ep.file, []);
    epByFile.get(ep.file)!.push({ method: ep.method, path: ep.path });
  }
  const epRows = Array.from(epByFile.entries())
    .sort((a, b) => b[1].length - a[1].length)
    .map(([file, list]) => [
      `\`${file}\``,
      String(list.length),
      Array.from(new Set(list.map((e) => e.path.split('/').slice(0, 4).join('/')))).slice(0, 4).map((p) => `\`${p}\``).join(', '),
    ]);

  // All 182 tables compact table (2 tables per row or 1 row per table? 1 row per table is cleanest and crystal clear across pages!)
  const allTableRows = audit.tables.map((t, idx) => [
    String(idx + 1),
    `\`${t.name}\``,
    String(t.columnCount),
    String(t.indexCount),
    t.foreignKeys.length > 0 ? t.foreignKeys.slice(0, 2).join('; ') + (t.foreignKeys.length > 2 ? ` (+${t.foreignKeys.length - 2})` : '') : '—',
  ]);

  const envRows = audit.envVars.map((k) => {
    const desc =
      k.includes('SECRET') || k.includes('PASS') || k.includes('KEY')
        ? 'Kredensial/kunci rahasia server (wajib diisi aman di `.env` produksi, dilarang dipublikasikan).'
        : k.includes('SMTP') || k.includes('EMAIL')
          ? 'Konfigurasi relay & batas laju pengiriman email HTML.'
          : k.includes('COOKIE') || k.includes('CORS') || k.includes('APP_URL') || k.includes('VITE_')
            ? 'Konfigurasi origin HTTPS, domain cookie `satu_dpbi_sid`, & CORS.'
            : k.includes('PASSENGER') || k.includes('PORT') || k.includes('HOST') || k.includes('NGINX') || k.includes('NODE_ENV') || k.includes('DATA_ROOT')
              ? 'Konfigurasi topologi runtime, port 3000/hosting, & direktori data.'
              : 'Parameter kontrol fitur/biner OS (`DEMO_MODE`, `GHOSTSCRIPT_PATH`, `KEMENDIKDASMEN_INTEGRATION_ENABLED`, dll).';
    return [`\`${k}\``, '[DITETAPKAN DI `.env` PRODUKSI — TIDAK DITAMPILKAN]', desc];
  });

  const bab16: Chapter = {
    id: 'bab-16',
    number: 16,
    title: 'Keamanan & Perlindungan Data',
    subtitle: 'Kriptografi Kata Sandi & Sesi, Pertahanan CSRF/CORS/SSRF, Validasi Unggahan Magic-Bytes, dan Pelindungan Pelajar <18 Tahun',
    sections: [
      {
        id: 'bab-16-1',
        title: '16.1 Lapisan Pertahanan Kriptografi, Sesi & Endpoint',
        blocks: [
          {
            type: 'p',
            text: 'SATU DPBI mengelola data pribadi pelajar di bawah umur dan dokumen organisasi resmi, sehingga menerapkan pendekatan **pertahanan berlapis (*Defense in Depth*)** pada lapisan autentikasi, sesi, API, serta sistem berkas:',
          },
          {
            type: 'ul',
            items: [
              '**Penyimpanan Kata Sandi (`scrypt` + `timingSafeEqual`)**: Kata sandi di-hash menggunakan Node.js `crypto.scrypt` dengan *salt* unik per akun dan diverifikasi konstan waktu guna meniadakan serangan *timing* maupun penyimpanan sandi polos.',
              '**Sesi Cookie `satu_dpbi_sid` Rotatif**: Token acak CSPRNG hanya dikirim lewat cookie `HttpOnly` (`SameSite=Lax/None` sesuai topologi, `Secure` di HTTPS), sedangkan basis data hanya menyimpan `sha256(token)`. Sesi otomatis dirotasi saat login dan ganti sandi, dibatasi masa berlaku (`session_ttl_hours`) serta *idle timeout* 60 menit (`HTTP 419`).',
              '**Pertahanan CSRF & Origin (`requireSafeOrigin`)**: Seluruh permintaan pengubah status (`POST/PUT/PATCH/DELETE`) memvalidasi header `Origin`/`Referer` terhadap daftar domain tepercaya dan mewajibkan header `X-Requested-With`.',
              '**Validasi Unggahan & Anti Zip-Slip**: Server memverifikasi tanda tangan *magic bytes* biner (bukan sekadar ekstensi nama file), menamai berkas dengan hash SHA-256 di luar folder publik (`storage/private/`), memblokir *path traversal* (`../ -> HTTP 403`), serta menolak arsip ZIP berbahaya (*Zip-Slip*).',
              '**Gateway Anti-SSRF & Audit Permanen**: Uji koneksi integrasi memblokir IP loopback/privat (`127.0.0.1`, `10.x`, `169.254.x` -> `HTTP 422`), sementara `audit_logs` merekam jejak perubahan kritikal secara *append-only*.',
            ],
          },
        ],
      },
      {
        id: 'bab-16-2',
        title: '16.2 Perlindungan Pelajar <18 Tahun (*Safeguarding*) & Checklist Keamanan Admin',
        blocks: [
          {
            type: 'p',
            text: 'Sesuai komitmen etika perlindungan anak, seluruh kegiatan peserta di bawah 18 tahun di modul `/perlindungan` mewajibkan sekurang-kurangnya **2 pendamping dewasa**, persetujuan orang tua/wali tercatat terpisah, penyamaran PII pada portal `/verify` maupun `/direktori`, serta perutean konflik otomatis (*conflict rerouting*) apabila laporan whistleblowing menyangkut pejabat internal.',
          },
          {
            type: 'callout',
            kind: 'warn',
            title: 'Checklist Audit Keamanan Rutin untuk Administrator',
            text: '(1) Pastikan `NODE_ENV=production`, `DEMO_MODE=false`, dan `ALLOW_INSECURE_COOKIE=false` di produksi; (2) Gunakan `SESSION_SECRET`, `OTP_COOKIE_SECRET`, dan `CRON_SECRET` acak minimal 32 byte; (3) Pastikan berkas `storage/` dan `data/` tidak dapat diakses langsung via HTTP statis; (4) Tinjau `audit_logs` serta `api_usage_logs` secara mingguan dan segera cabut API Key atau sesi mencurigakan.',
          },
        ],
      },
    ],
  };

  const bab17: Chapter = {
    id: 'bab-17',
    number: 17,
    title: 'Deployment, Pemeliharaan & Pemulihan Produksi',
    subtitle: 'Gerbang Rilis GitHub Actions CI, Topologi cPanel Passenger & Split Hosting, Daftar 36 Variabel Lingkungan, Uji Migrasi, serta Rollback',
    sections: [
      {
        id: 'bab-17-1',
        title: '17.1 Pipeline CI, Build Produksi & Topologi Hosting',
        blocks: [
          {
            type: 'p',
            text: 'Setiap pembaruan kode menuju rilis resmi wajib lolos empat pemeriksaan berurutan pada `.github/workflows/ci.yml`: `npm run lint` (`tsc --noEmit`), `npm test` (unit + integrasi + keamanan + migrasi), `npm run build` (Vite SPA ke `dist/` + bundling Express `server.js`), serta `npm audit --omit=dev --audit-level=high`.',
          },
          {
            type: 'diagram',
            id: 'fig-12',
            caption: 'Diagram 12 — Alur Deployment Produksi, Migrasi 1–41, Worker Cron & Rollback',
            file: '12-alur-deployment-produksi.svg',
          },
          {
            type: 'callout',
            kind: 'audit',
            title: 'Klarifikasi Lingkungan Produksi Saat Penyusunan Pedoman',
            text: 'Seluruh prosedur deployment pada bab ini diverifikasi terhadap skrip resmi dan konfigurasi di repository (`package.json`, `scripts/email-worker-cron.ts`, `PANDUAN_DEPLOYMENT_SATU_DPBI.md`). Eksekusi langsung pada server cPanel/Passenger atau panel Vercel produksi berada di luar akses sandbox ini sehingga verifikasi runtime produksi langsung berstatus **BELUM TERVERIFIKASI** dari workspace.',
          },
        ],
      },
      {
        id: 'bab-17-2',
        title: `17.2 Daftar Lengkap ${audit.envVars.length} Variabel Lingkungan (.env) — Tanpa Nilai Rahasia`,
        blocks: [
          {
            type: 'p',
            text: 'Demi kepatuhan keamanan mutlak, tabel berikut hanya mencantumkan **nama kunci variabel lingkungan** dan fungsinya; **nilai rahasia aktual tidak pernah dicetak di dalam buku pedoman ini**.',
          },
          {
            type: 'table',
            id: 'tbl-17-1',
            caption: `Tabel 17.1 — Inventaris ${audit.envVars.length} Variabel Lingkungan Terdeteksi di Sistem`,
            compact: true,
            headers: ['Nama Variabel', 'Status Nilai', 'Kegunaan Operasional'],
            rows: envRows,
          },
        ],
      },
      {
        id: 'bab-17-3',
        title: '17.3 Prosedur Pemeliharaan, Backup Pra-Deploy & Rollback Rilis',
        blocks: [
          {
            type: 'ol',
            items: [
              '**Backup Wajib Pra-Deploy**: Amankan salinan database WAL-safe (`VACUUM INTO`), file `.env`, `storage/`, dan `.htaccess` dengan stempel waktu sebelum menyentuh kode produksi.',
              '**Uji Migrasi di Salinan Terisolasi**: Salin database produksi ke direktori uji sementara, jalankan startup/migrasi versi target, dan pastikan `PRAGMA integrity_check = ok` serta `PRAGMA foreign_key_check` bernilai kosong.',
              '**Pembaruan & Restart Aman**: Pastikan `.env`, `data/`, dan `storage/` tidak tertimpa saat menarik kode baru. Jalankan `npm ci && npm run build`, lalu sentuh `tmp/restart.txt` (Passenger) atau muat ulang PM2.',
              '**Verifikasi Pasca-Rilis**: Periksa `/api/health` (harus mengembalikan versi `4.13.0`), `/api/ready`, alur login, `/verify`, serta log cPanel Cron `/api/cron/tick`.',
              '**Rollback Cepat**: Jika ditemukan regresi kritikal, kembalikan tag/commit Git stabil sebelumnya, jalankan ulang `npm run build`, dan bila migrasi skema perlu diputar balik, gunakan fungsi rollback resmi atau pulihkan snapshot database pra-upgrade.',
            ],
          },
        ],
      },
    ],
  };

  const bab18: Chapter = {
    id: 'bab-18',
    number: 18,
    title: 'Troubleshooting & Penanganan Insiden',
    subtitle: 'Alur Penanganan Insiden Teknis vs Safeguarding serta 16 Skenario Diagnosis & Solusi Aman',
    sections: [
      {
        id: 'bab-18-1',
        title: '18.1 Alur Penanganan Insiden Teknis & Perlindungan Peserta',
        blocks: [
          {
            type: 'p',
            text: 'SATU DPBI memisahkan prosedur kedaruratan menjadi dua jalur utama: **Jalur A (Insiden Teknis & Error Sistem)** yang bertumpu pada Kode Referensi `ERR-...` serta Mode Pemeliharaan `HTTP 503`, dan **Jalur B (Insiden Safeguarding & Whistleblowing)** yang berfokus pada keselamatan pelajar, kerahasiaan pelapor, serta penguncian bukti (`evidence_hold`).',
          },
          {
            type: 'diagram',
            id: 'fig-13',
            caption: 'Diagram 13 — Alur Penanganan Insiden Teknis, Darurat Sistem & Safeguarding',
            file: '13-alur-penanganan-insiden.svg',
          },
        ],
      },
      {
        id: 'bab-18-2',
        title: '18.2 Matriks Troubleshooting 16 Skenario Nyata di SATU DPBI',
        blocks: [
          {
            type: 'table',
            id: 'tbl-18-1',
            caption: 'Tabel 18.1 — Panduan Diagnosis Cepat & Solusi Aman (16 Skenario)',
            compact: true,
            headers: ['No & Gejala Masalah', 'Kemungkinan Penyebab', 'Langkah Diagnosis', 'Solusi Aman & Kapan Hubungi Admin'],
            rows: [
              ['1. Gagal login (`HTTP 429` Too Many Requests)', 'Salah sandi >= 5x dalam 15 menit.', 'Periksa pesan hitung mundur kunci akun.', 'Tunggu 15 menit atau gunakan `/forgot-password`; Admin dapat membuka kunci di `/pengaturan/pengguna`.'],
              ['2. Sesi keluar mendadak (`HTTP 401` / `419`)', '*Idle timeout* 60 menit terlewati atau sesi dicabut.', 'Cek notifikasi idle atau login di perangkat lain.', 'Login kembali; jika terjadi sangat cepat, Super Admin periksa `idle_timeout_minutes` & jam server.'],
              ['3. Ditolak membuka menu/wilayah (`HTTP 403`)', 'Tidak punya izin RBAC atau akses lintas provinsi.', 'Cocokkan `role` & `province_code` di `/profil`.', 'Hubungi Korwil/Super Admin jika mutasi wilayah belum disinkronkan.'],
              ['4. Gagal unggah dokumen pribadi atau ditolak server', 'Ukuran >15 MB, format bukan asli (*magic bytes*), atau URL Drive bukan HTTPS.', 'Cek ukuran file dan jenis berkas sesungguhnya.', 'Ekspor ulang ke PDF/JPG standar <15 MB atau pastikan tautan `drive.google.com` valid.'],
              ['5. Tautan Google Drive berstatus `menunggu_verifikasi_manual`', '`GOOGLE_DRIVE_API_KEY` kosong atau berkas masih *Restricted*.', 'Buka tautan di jendela samaran (*incognito*).', 'Ubah izin bagikan Drive menjadi *Anyone with link can view*; Seknas verifikasi manual.'],
              ['6. Tidak bisa menyetujui pengajuan (`HTTP 403` Self-Approval)', 'Pengaju dan penyetuju memakai akun yang sama.', 'Bandingkan nama pengaju dengan akun login aktif.', 'Minta pejabat kedua sesuai hierarki memproses pengajuan (atau Super Admin jika darurat TPA).'],
              ['7. Tidak bisa ubah lampiran dokumen resmi (`HTTP 409`)', 'Dokumen sudah berstatus `diterbitkan` sehingga terkunci.', 'Lihat status dokumen di `/pusat-dokumen`.', 'Batalkan/cabut dokumen lama lalu terbitkan dokumen revisi baru dengan penomoran resmi.'],
              ['8. Halaman `/verify/:id` tampil tidak sah & unduhan `HTTP 410`', 'Dokumen telah dicabut atau ID verifikasi palsu.', 'Cocokkan nomor surat pada fisik berkas.', 'Hubungi Sekretariat Nasional bila ada kekeliruan status pencabutan.'],
              ['9. Pesan obrolan gagal dihapus (`HTTP 423 Locked`)', 'Pesan terkunci `evidence_hold` sebagai bukti pengaduan.', 'Konfirmasi status kasus di `/perlindungan`.', 'Biarkan terkunci demi integritas bukti sampai kasus ditutup Penanggung Jawab.'],
              ['10. Fitur panggilan suara/video chat tidak berfungsi (`HTTP 410`)', 'WebRTC & rekam suara chat memang dinonaktifkan sejak v4.12.', 'Baca pemberitahuan penonaktifan fitur.', 'Gunakan pesan teks, berkas lampiran, atau rapat teragenda.'],
              ['11. Email keluar tidak diterima di inbox saat pengujian', 'Server berada pada mode `sandbox_outbox` karena `SMTP_*` kosong.', 'Cek status pengiriman di `/email` & `/status-sistem`.', 'Isi `SMTP_HOST`, `SMTP_USER`, `SMTP_PASS` valid di `.env` produksi.'],
              ['12. Scheduler tidak berjalan otomatis di hosting Passenger', 'Proses Node.js tidur karena tidak ada trafik masuk.', 'Cek kolom `last_run_at` di `/otomatisasi`.', 'Aktifkan Cron cPanel tiap 5 menit memanggil `/api/cron/tick` atau `email-worker-cron.ts`.'],
              ['13. Gagal membuat backup ZIP (`HTTP 507` / `409`)', 'Ruang disk hampir penuh atau proses backup lain masih jalan.', 'Cek sisa kapasitas penyimpanan di `/status-sistem`.', 'Tunggu backup selesai, hapus cadangan usang sesudah diunduh *off-site*, atau tambah kuota disk.'],
              ['14. Uji koneksi API ditolak `HTTP 422`', 'Target URL mengarah ke `localhost` / `127.0.0.1` / IP privat (anti-SSRF).', 'Periksa URL webhook pada `/pengaturan/integrasi`.', 'Gunakan domain HTTPS publik yang valid; blokir IP lokal adalah fitur keamanan wajib.'],
              ['15. Akun Alumni tidak bisa login (`arsip_terkunci`)', 'Jendela akses Alumni 30 hari telah berakhir.', 'Periksa tanggal kelulusan/penutupan batch.', 'Hubungi Super Admin untuk perpanjangan akses sementara bila sertifikat belum terunduh.'],
              ['16. Muncul galat tak terduga dengan kode `ERR-...` (`HTTP 500`)', 'Galat internal aplikasi atau kueri basis data.', 'Salin kode `ERR-...` secara lengkap beserta waktu kejadian.', 'Laporkan ke Super Admin melalui `/kendala` agar ditelusuri di tabel `system_errors`.'],
            ],
          },
        ],
      },
    ],
  };

  const bab19: Chapter = {
    id: 'bab-19',
    number: 19,
    title: 'Standar Operasional Prosedur (SOP) & Tata Kelola',
    subtitle: '14 Standar Operasional Prosedur Resmi Penyelarasan Tata Kelola Organisasi dengan Mekanisme Digital SATU DPBI',
    sections: [
      {
        id: 'bab-19-1',
        title: '19.1 Matriks 14 Standar Operasional Prosedur Resmi SATU DPBI',
        blocks: [
          {
            type: 'p',
            text: 'Keempat belas SOP berikut wajib menjadi acuan operasional harian Pengurus Nasional, Sekretariat Nasional, Koordinator Wilayah, Duta, dan Super Admin:',
          },
          {
            type: 'table',
            id: 'tbl-19-1',
            caption: 'Tabel 19.1 — Katalog 14 SOP Tata Kelola & Operasional Resmi SATU DPBI v4.13.0',
            compact: true,
            headers: ['Kode & Nama SOP', 'Penanggung Jawab Utama', 'Ketentuan Baku & Verifikasi di Sistem'],
            rows: [
              ['**SOP-01** Penerimaan & Aktivasi Anggota Baru', 'Sekretariat Nasional & Korwil', 'Pengajuan masuk antrean -> persetujuan -> token sekali pakai (`invite_expiry_hours`) -> aktivasi mandiri `/aktivasi` -> kode CSPRNG `DPBI-YYYY-XXXXXXXX`.'],
              ['**SOP-02** Perubahan Peran, Mutasi Wilayah & Status', 'Super Admin / Wakil / Pengurus Nasional', 'Setiap perubahan dieksekusi lewat persetujuan/mutasi agar memicu `syncUserAndPersonnelOnRoleOrStatusChange()` dan pencabutan sesi lama.'],
              ['**SOP-03** Verifikasi Dokumen Persyaratan Anggota', 'Koordinator Wilayah & Seknas', 'Wajib periksa pas foto, identitas, rekomendasi sekolah, & izin wali; penolakan/revisi wajib alasan >= 4 huruf; Drive publik dicek jika tak diunggah langsung.'],
              ['**SOP-04** Pengajuan & Persetujuan Proposal Kegiatan', 'Duta, Korwil, & Pengurus Nasional', 'Proposal wajib diajukan sebelum hari-H; dirutekan otomatis berdasar risiko, identitas DPBI, dan izin eksternal; blokir tegas *self-approval*.'],
              ['**SOP-05** Pelaporan Kegiatan Lapangan (LKL) & H+7', 'Duta Pelaksana & Verifikator Wilayah', 'LKL + foto + koordinat wajib dikirim maksimal H+7 selesai kegiatan; pengingat otomatis berjalan H+1 s.d. H+7 pukul 08:00 WIB.'],
              ['**SOP-06** Penerbitan Dokumen Resmi & TTE Internal', 'Sekretariat Nasional & Pimpinan Penandatangan', 'Pengajuan `PGJ-YYYY-XXXX` -> penomoran atomik WIB -> TTE QR + watermark -> kunci lampiran pasca-terbit (`HTTP 409`).'],
              ['**SOP-07** Pembatalan Nomor & Pencabutan Dokumen', 'Sekretariat Nasional & Super Admin', 'Pembatalan dicatat di `official_number_cancellations`; dokumen dicabut langsung memblokir unduhan (`HTTP 410`) dan tampil tidak sah di `/verify`.'],
              ['**SOP-08** Manajemen Angkatan, Isolasi Non-Duta & Alumni', 'Seknas & Super Admin', 'Staf struktural & mitra wajib `batch_id = NULL / ""`; tutup batch via TPA membuka jendela akses Alumni tepat 30 hari sebelum `arsip_terkunci`.'],
              ['**SOP-09** Etika Ruang Obrolan, DM & Evidence Hold', 'Seluruh Pengguna & Penanggung Jawab', 'Grup 38 provinsi hanya untuk koordinasi resmi; DM bersifat privat penuh; pesan bukti kasus dikunci `evidence_hold` (`HTTP 423`).'],
              ['**SOP-10** Redaksi Berita, Artikel, Opini & Galeri CMS', 'Bidang Media/TI, Korwil & Pengurus Nasional', 'Draf daerah ditinjau berjenjang; dilarang mempublikasikan PII/foto pelajar di bawah umur tanpa izin tertulis.'],
              ['**SOP-11** Kemitraan Eksternal & Pengawasan MoU', 'Bidang Hubungan & Kemitraan', 'Mitra beroperasi di Portal Mitra (`dpbi_partner_sid`) terpisah dari Duta; masa berlaku MoU dipantau harian oleh `mou_expiry_scan`.'],
              ['**SOP-12** Perlindungan Peserta (<18 Tahun) & Whistleblowing', 'Penanggung Jawab & Seluruh Pelaksana', 'Kegiatan <18 tahun wajib >= 2 pendamping dewasa + izin wali; laporan rahasia `DPBI/ADU/...` memakai *conflict rerouting* anti konflik kepentingan.'],
              ['**SOP-13** Pencadangan Harian WAL-Safe & Uji Pemulihan', 'Super Admin', 'Jalankan backup ZIP (`VACUUM INTO` + SHA-256), simpan salinan *off-site*, dan uji validasi restore berkala di lingkungan uji sebelum pemeliharaan besar.'],
              ['**SOP-14** Penanganan Insiden Teknis & Mode Pemeliharaan', 'Super Admin & Tim Pengembang', 'Catat `ERR-...`, isolasi gangguan bila perlu lewat Mode Pemeliharaan `HTTP 503` (jaga jalur `/superadmin-access`), catat *root cause* di `audit_logs`.'],
            ],
          },
        ],
      },
    ],
  };

  const bab20: Chapter = {
    id: 'bab-20',
    number: 20,
    title: 'Pengembangan, Pemeliharaan Kode & Keberlanjutan Sistem',
    subtitle: 'Standar Rekayasa Kode, Pengujian Otomatis, Prosedur Penambahan Fitur/Migrasi Aman, Checklist Serah Terima (Handover), serta Area Risiko Teknis',
    sections: [
      {
        id: 'bab-20-1',
        title: '20.1 Standar Rekayasa, Tata Letak Repository & Verifikasi Otomatis',
        blocks: [
          {
            type: 'p',
            text: 'Pengembang penerus wajib menjaga kebersihan arsitektur TypeScript *strict* serta mematuhi konvensi gaya **White & Dark Glassmorphism** (`src/index.css`, `src/components/ui/*`). Setiap perubahan sebelum digabungkan ke `main` wajib melewati seluruh rangkaian pengujian:',
          },
          {
            type: 'ul',
            items: [
              '`npm run lint` (`tsc --noEmit`): Memastikan nol galat tipe statis di seluruh frontend (`src/`) dan backend (`server/`).',
              '`npm test` (`tsx --test`): Menjalankan puluhan suite uji di `src/lib/*.test.ts` dan `server/*.test.ts` (keamanan API, verifikasi dokumen, scheduler email, RBAC, audit v4.10–v4.13, dan verifikasi migrasi).',
              '`npm run build`: Memverifikasi kompilasi SPA Vite ke `dist/` dan *bundle* backend `server.js` berjalan bersih.',
              '**Aturan Migrasi Aman**: Penambahan tabel/kolom baru (Migrasi 42+) wajib idempoten (`CREATE TABLE IF NOT EXISTS`, cek `PRAGMA table_info` sebelum `ALTER TABLE`), mencatat entri ke `schema_migrations`, serta menyertakan fungsi rollback uji.',
            ],
          },
        ],
      },
      {
        id: 'bab-20-2',
        title: '20.2 Prosedur Penambahan Modul/Peran/API, Handover & Keterbatasan Pemeliharaan',
        blocks: [
          {
            type: 'ol',
            items: [
              '**Menambah Modul atau Peran**: Daftarkan tipe modul di `src/lib/types.ts`, izin di `src/lib/rbac.ts`, rute kanonik di `src/lib/routes.ts` + `navigation.ts`, lalu lindungi seluruh endpoint backend dengan `requirePermission()` dan isolasi provinsi/kepemilikan.',
              '**Menambah Endpoint API Gateway v1**: Tambahkan scope baru di `server/routes_api_gateway.ts`, pastikan *middleware* `authenticateGateway(scope)` aktif, terapkan penyamaran PII, dan perbarui dokumentasi API.',
              '**Checklist Serah Terima (*Handover*) Pengelola Baru**: Serahkan akses repository GitHub, kontrol panel hosting/DNS, lokasi salinan backup *off-site*, verifikasi daftar `.env` (via pengelola rahasia aman, bukan chat biasa), serta lakukan uji coba *Restore* di lingkungan *staging*.',
              '**Area Risiko Teknis yang Perlu Perhatian**: (a) Pertumbuhan ukuran berkas router monolit (`server/routes.ts`, `server/db.ts`) layak dipecah bertahap di rilis mayor mendatang; (b) Kesenjangan `database/schema_mysql.sql` (86 tabel) terhadap SQLite (182 tabel) perlu diputuskan apakah diperbarui penuh atau diarsipkan; (c) Ketergantungan pada disk lokal tunggal menuntut disiplin pemantauan ruang disk & salinan backup *off-site*.',
            ],
          },
        ],
      },
    ],
  };

  const bab21: Chapter = {
    id: 'bab-21',
    number: 21,
    title: 'Glosarium & Lampiran Teknis Induk',
    subtitle: 'Glosarium Istilah Organisasi & Teknis, Ringkasan 755 Endpoint, Inventaris Lengkap 182 Tabel Database, Referensi Visual, dan Penutup Resmi',
    sections: [
      {
        id: 'bab-21-1',
        title: '21.1 Glosarium Istilah Organisasi & Teknis',
        blocks: [
          {
            type: 'table',
            id: 'tbl-21-1',
            caption: 'Tabel 21.1 — Glosarium Terpadu Organisasi & Teknis SATU DPBI v4.13.0',
            compact: true,
            headers: ['Istilah / Singkatan', 'Definisi & Konteks di SATU DPBI'],
            rows: [
              ['**SATU DPBI**', 'Sistem Administrasi Terpadu Duta Pelajar Berbudaya Indonesia (platform resmi v4.13.0).'],
              ['**DPBI**', 'Duta Pelajar Berbudaya Indonesia — organisasi pembinaan pelajar berkarakter dan berbudaya di 38 provinsi.'],
              ['**Kohort Non-Duta**', 'Kelompok peran struktural (`super_admin`, `wakil_super_admin`, `penanggung_jawab`, `pengurus_nasional`, `sekretariat_nasional`, `koordinator_wilayah`) dan Mitra dengan `batch_id = NULL / ""`.'],
              ['**LKL**', 'Laporan Kegiatan Lapangan — pelaporan realisasi pasca-kegiatan berbukti foto/berkas/GPS dengan tenggat pengingat H+7 WIB.'],
              ['**TPA (*Two-Person Approval*)**', 'Mekanisme pengendalian ganda yang mewajibkan Pengaju dan Penyetuju dari 2 akun pimpinan berbeda untuk aksi kritikal.'],
              ['**`SUPER_ADMIN_DIRECT_OVERRIDE_TPA`**', 'Eksekusi langsung oleh Super Admin yang melewati antrean TPA dengan wajib mencatat alasan >= 8 karakter ke `audit_logs`.'],
              ['**WAL (*Write-Ahead Logging*)**', 'Mode transaksi SQLite berkecepatan dan keandalan tinggi yang dikonsolidasikan aman menggunakan `VACUUM INTO` saat pencadangan.'],
              ['**`satu_dpbi_sid` & `dpbi_partner_sid`**', 'Cookie sesi HttpOnly milik Portal Internal dan cookie terpisah milik Portal Kemitraan Eksternal (`/mitra`).'],
              ['**`evidence_hold` (`HTTP 423`)**', 'Status penguncian pesan obrolan yang dijadikan bukti pengaduan perlindungan sehingga tidak dapat dihapus siapa pun.'],
              ['**`arsip_terkunci`**', 'Status akun otomatis pada hari ke-31 setelah transisi Alumni (berakhirnya jendela akses mandiri 30 hari).'],
            ],
          },
        ],
      },
      {
        id: 'bab-21-2',
        title: `21.2 Lampiran A — Distribusi ${audit.counts.endpoints} Endpoint HTTP per Berkas Sumber`,
        blocks: [
          {
            type: 'table',
            id: 'tbl-21-2',
            caption: `Tabel 21.2 — Rekapitulasi ${audit.counts.endpoints} Endpoint Express pada ${epRows.length} Berkas Backend`,
            compact: true,
            headers: ['Berkas Backend', 'Jumlah Endpoint', 'Contoh Prefiks Rute Utama'],
            rows: epRows,
          },
        ],
      },
      {
        id: 'bab-21-3',
        title: `21.3 Lampiran B — Inventaris Lengkap Seluruh ${audit.counts.sqliteTables} Tabel Basis Data SQLite`,
        blocks: [
          {
            type: 'p',
            text: `Tabel berikut memuat **seluruh ${audit.counts.sqliteTables} tabel aktual** yang diekstrak langsung dari \`sqlite_master\` pada basis data runtime SATU DPBI v4.13.0 beserta jumlah kolom, indeks, dan relasi *Foreign Key* utamanya.`,
          },
          {
            type: 'table',
            id: 'tbl-21-3',
            caption: `Tabel 21.3 — Daftar Lengkap ${audit.counts.sqliteTables} Tabel Database SQLite SATU DPBI v4.13.0`,
            compact: true,
            headers: ['No', 'Nama Tabel', 'Kolom', 'Indeks', 'Relasi Foreign Key Utama'],
            rows: allTableRows,
          },
        ],
      },
      {
        id: 'bab-21-4',
        title: '21.4 Lampiran C — Daftar Berkas Audit Repository & Penutup Dokumen',
        blocks: [
          {
            type: 'ul',
            items: [
              '`/docs/pedoman-induk/DAFTAR_FITUR_DAN_MODUL_AUDIT.md` — Inventaris rinci modul, rute publik/privat, serta endpoint hasil audit.',
              '`/docs/pedoman-induk/DAFTAR_TEMUAN_BELUM_TERVERIFIKASI.md` — Catatan transparan mengenai istilah YASSPI, Gemini AI, Google Drive, SMTP, MySQL, WebRTC, dan akses produksi langsung.',
              '`/docs/pedoman-induk/DAFTAR_KETERBATASAN_DAN_RISIKO.md` — Analisis keterbatasan teknis SQLite/Passenger/penyimpanan serta matriks risiko.',
              '`/docs/pedoman-induk/CHANGELOG_PENYUSUNAN_PEDOMAN.md` — Riwayat penyusunan dokumen induk ini.',
              'Dokumentasi teknis pendamping di root repository: `ARSITEKTUR_SISTEM.md`, `STRUKTUR_DATABASE.md`, `PANDUAN_ADMIN.md`, `PANDUAN_PENGGUNA.md`, `PANDUAN_KEAMANAN.md`, `PANDUAN_BACKUP_RESTORE.md`, `PANDUAN_DEPLOYMENT_SATU_DPBI.md`, `docs/RBAC.md`, `docs/WORKFLOWS.md`, `docs/HANDOVER_GUIDE.md`.',
            ],
          },
          {
            type: 'callout',
            kind: 'info',
            title: 'Penutup Resmi — Pengesahan Pedoman Induk',
            text: 'Buku Pedoman Induk SATU DPBI v4.13.0 ini disusun berdasarkan kondisi faktual kode sumber, skema basis data, serta tampilan antarmuka resmi per tanggal **27 Desember 2026**. Setiap pembaruan sistem pada versi minor maupun mayor berikutnya wajib diikuti pemutakhiran pada sumber markdown/skrip di `/docs/pedoman-induk/src/` dan kompilasi ulang dokumen induk agar keselarasan tata kelola organisasi dan rekayasa perangkat lunak terus terjaga secara berkelanjutan.',
          },
        ],
      },
    ],
  };

  return [bab16, bab17, bab18, bab19, bab20, bab21];
}
