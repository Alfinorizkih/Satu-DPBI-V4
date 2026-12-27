import type { AuditData, Chapter } from './book-types';

export function buildChaptersPart3(audit: AuditData): Chapter[] {
  const docTypeRows = audit.officialDocTypes.map((t) => [
    `\`${t.code}\``,
    t.name,
    t.category || 'Resmi',
    t.requires_recipient ? 'Wajib (`recipient_personnel_id`)' : 'Opsional / Kolektif',
  ]);

  const certTypeRows = audit.certTypes.map((c) => [
    `\`${c.code}\``,
    c.name,
    c.description || 'Sertifikat resmi terverifikasi QR',
  ]);

  const migrationRows = audit.migrations.map((m) => [
    String(m.version),
    `\`${m.name}\``,
    m.version <= 18
      ? 'Fondasi skema, RBAC, sesi, email 18 templat, OTP, trusted device & scheduler.'
      : m.version <= 26
        ? 'Helpdesk 2-arah, TPA, Pusat Dokumen TTE, watermark, form dinamis, portal mitra & CMS.'
        : m.version <= 33
          ? 'Redaksi berita/artikel/opini, galeri, obrolan 38 provinsi, DM, channel & sampah terfilter.'
          : m.version <= 38
            ? 'Peningkatan terpadu v4.11, multi-penandatangan, tinjauan nomor & pustaka SOP publik.'
            : 'Hardening v4.12–v4.13, API Gateway 14 scope, isolasi Non-Duta, Drive & backup WAL.',
  ]);

  const jobRows = audit.automationJobs.map((j) => [
    `\`${j.job_key}\``,
    j.name,
    j.schedule_label,
    j.enabled ? 'Aktif (WIB)' : 'Nonaktif',
  ]);

  const ruleRows = audit.automationRules.map((r) => [
    `\`${r.rule_key}\``,
    r.name,
    `\`${r.trigger_event}\` -> \`${r.action_type}\``,
    `Maks ${r.max_retries}x retry`,
  ]);

  const tplByCat = new Map<string, string[]>();
  for (const t of audit.emailTemplates) {
    const cat = t.category || 'umum';
    if (!tplByCat.has(cat)) tplByCat.set(cat, []);
    tplByCat.get(cat)!.push(t.key || t.template_key || t.name || '-');
  }
  const tplRows = Array.from(tplByCat.entries()).map(([cat, keys]) => [
    `**${cat}**`,
    String(keys.length),
    keys.slice(0, 6).map((k) => `\`${k}\``).join(', ') + (keys.length > 6 ? `, ... (+${keys.length - 6})` : ''),
  ]);

  const bab11: Chapter = {
    id: 'bab-11',
    number: 11,
    title: 'Sistem Dokumen & Administrasi Digital',
    subtitle: '13 Jenis Dokumen Resmi, Penomoran WIB Atomik, DOCX Parser, Watermark, TTE Internal QR, dan Portal Verifikasi Publik Tanpa PII',
    sections: [
      {
        id: 'bab-11-1',
        title: '11.1 Siklus Hidup Dokumen Resmi & Tanda Tangan Elektronik Internal',
        blocks: [
          {
            type: 'p',
            text: 'SATU DPBI menyatukan seluruh alur penerbitan surat keputusan, surat tugas, berita acara, surat kerja sama, dan sertifikat melalui modul **Pusat Dokumen Resmi** (`/pusat-dokumen`). Sistem memisahkan tahap **Pengajuan (`PGJ-YYYY-XXXX`)**, **Penomoran Atomik Berbasis Asia/Jakarta (WIB)**, **Pengesahan + TTE Internal Ber-QR**, hingga **Distribusi ke Profil Penerima dan Verifikasi Publik**.',
          },
          {
            type: 'diagram',
            id: 'fig-8',
            caption: 'Diagram 8 — Alur Dokumen Resmi, Penomoran WIB, TTE Internal & Portal Verifikasi Publik',
            file: '08-alur-dokumen-tte-verifikasi.svg',
          },
          {
            type: 'table',
            id: 'tbl-11-1',
            caption: `Tabel 11.1 — Katalog ${audit.counts.officialDocTypes} Jenis Dokumen Resmi (\`official_document_types\`)`,
            compact: true,
            headers: ['Kode Jenis', 'Nama Dokumen Resmi', 'Kategori', 'Tautan Penerima'],
            rows: docTypeRows,
          },
          {
            type: 'table',
            id: 'tbl-11-2',
            caption: `Tabel 11.2 — Katalog ${audit.counts.certTypes} Kategori Sertifikat (\`document_certificate_types\`)`,
            compact: true,
            headers: ['Kode Sertifikat', 'Nama Kategori', 'Keterangan Penggunaan'],
            rows: certTypeRows,
          },
        ],
      },
      {
        id: 'bab-11-2',
        title: '11.2 Penomoran WIB, Penguncian Pasca-Terbit, Watermark & Verifikasi Publik',
        blocks: [
          {
            type: 'ul',
            items: [
              '**Penomoran WIB & Anti-Duplikasi**: Nomor surat dihitung secara atomik di SQLite berdasarkan zona waktu `Asia/Jakarta` dan prefiks `doc_numbering_prefix`. Jika nomor dibatalkan, catatan pembatalan tersimpan permanen di `official_number_cancellations` agar tidak memicu celah audit.',
              '**DOCX Parser & Sertifikat Massal ZIP**: Operator dapat mengunggah draf `.docx` untuk diekstrak menjadi isi dokumen resmi atau menerbitkan puluhan sertifikat sekaligus dalam satu arsip `.zip` (`document_batches`).',
              '**Watermark Terkonfigurasi & Kunci Lampiran (`HTTP 409`)**: Setelah dokumen berstatus `diterbitkan`, lampiran terkunci permanen (`HTTP 409 Conflict`) dan seluruh hasil PDF menyertakan tanda air (*watermark*) logo/teks serta kode QR PNG beresolusi tinggi.',
              '**Portal Verifikasi Publik (`/verify` & `HTTP 410`)**: Masyarakat dan mitra memverifikasi keaslian dokumen melalui 4 jalur (input kode surat, kamera QR `jsQR`, unggah gambar QR, atau unggah PDF/DOCX untuk pencocokan SHA-256). Domain warisan `verify.dutapelajarberbudaya.web.id` otomatis diarahkan ke `satu.dutapelajarberbudaya.web.id/verify`. Dokumen sah tampil di `/verify/valid/:id` bebas PII; dokumen dicabut tampil di `/verify/invalid/:id` dan unduhan diblokir `HTTP 410 Gone`.',
              '**Pustaka Publik vs Dokumen Pribadi**: Dokumen/SOP bertanda publik tampil di `/pustaka-dokumen` & `/pustaka-sop`, sedangkan berkas syarat pribadi anggota (`personnel_documents`) tersimpan privat pada `storage/private/`.',
            ],
          },
        ],
      },
    ],
  };

  const bab12: Chapter = {
    id: 'bab-12',
    number: 12,
    title: 'Sistem Komunikasi, Email & Redaksi Informasi',
    subtitle: 'Ruang Obrolan 38 Provinsi, DM Terisolasi, Perlindungan Evidence Hold, 69 Templat Email HTML, Studio Konten CMS & Tiket Kendala',
    sections: [
      {
        id: 'bab-12-1',
        title: '12.1 Arsitektur Terpadu Komunikasi & Notifikasi WIB',
        blocks: [
          {
            type: 'p',
            text: 'SATU DPBI mengintegrasikan empat kanal komunikasi resmi: **Pusat Obrolan (`/obrolan`)**, **Pengumuman & Ticker Terjadwal (`/pengumuman`)**, **Studio Konten Redaksi (`/studio-konten`)**, dan **Pusat Email 69 Templat (`/email`)**, seluruhnya terhubung ke mesin notifikasi idempoten (`createNotificationIdempotent()`) yang menghormati *Quiet Hours* serta zona waktu WIB.',
          },
          {
            type: 'diagram',
            id: 'fig-9',
            caption: 'Diagram 9 — Alur Komunikasi, Ruang Obrolan 38 Provinsi, Email & Notifikasi WIB',
            file: '09-alur-komunikasi-notifikasi.svg',
          },
        ],
      },
      {
        id: 'bab-12-2',
        title: '12.2 Ruang Obrolan, Pusat Email 69 Templat, CMS Redaksi & Pusat Kendala',
        blocks: [
          {
            type: 'h3',
            text: 'A. Ruang Obrolan 38 Provinsi, Isolasi DM & Evidence Hold',
          },
          {
            type: 'p',
            text: 'Terdapat 38 ruang grup provinsi otomatis (`room-prov-XX`) yang keanggotaannya disinkronkan saat aktivasi maupun mutasi wilayah. Pimpinan dapat menyaring peserta menurut angkatan (`?batchId=`). Pesan langsung (*Direct Message* / DM) diisolasi secara ketat antarpeserta percakapan bahkan tidak dapat diintip oleh Super Admin. Pesan yang menjadi bukti pelaporan perlindungan ditandai `evidence_hold` dan dilindungi dari penghapusan dengan status `HTTP 423 Locked`. Sesuai kebijakan v4.12.0, fitur panggilan WebRTC dan rekaman suara baru dinonaktifkan permanen (`HTTP 410 Gone`).',
          },
          {
            type: 'h3',
            text: `B. Pusat Email (${audit.counts.emailTemplates} Templat HTML) & 30 Variabel Whitelist`,
          },
          {
            type: 'p',
            text: 'Seluruh email keluar memakai kerangka tabel HTML *Dark Hero + Dual Logo* (tahan terhadap klien email desktop/seluler) dengan 30 variabel ter-*whitelist* serta proteksi XSS. Pengiriman massal mendukung filter angkatan dinamis dan tautan berhenti berlangganan (`/berhenti-berlangganan`).',
          },
          {
            type: 'table',
            id: 'tbl-12-1',
            caption: `Tabel 12.1 — Sebaran Kategori ${audit.counts.emailTemplates} Templat Email Resmi (\`email_templates\`)`,
            compact: true,
            headers: ['Kategori Templat', 'Jumlah', 'Contoh Kunci Templat'],
            rows: tplRows,
          },
          {
            type: 'h3',
            text: 'C. Studio Konten CMS, RSS/SEO & Pusat Kendala 2-Arah',
          },
          {
            type: 'p',
            text: 'Redaksi Berita, Artikel, dan Opini menerapkan alur peninjauan berjenjang anti *self-approval* (Korwil -> Pengurus Nasional), dilengkapi RSS Feed, Google News Sitemap, serta JSON-LD. Sementara itu, **Pusat Kendala (`/kendala/:id`)** menyediakan percakapan 2-arah teraudit dengan lampiran `.docx/.xlsx`, perutean otomatis kategori ke PIC Super Admin, dan mekanisme tutup bersama (*mutual-close*).',
          },
        ],
      },
    ],
  };

  const bab13: Chapter = {
    id: 'bab-13',
    number: 13,
    title: 'Sistem API & Integrasi Eksternal',
    subtitle: 'Gateway API v1 Ber-14 Scope, Keamanan Bearer Key SHA-256 & Anti-SSRF, Validasi Google Drive, SMTP Relay, serta Status Integrasi Pihak Ketiga',
    sections: [
      {
        id: 'bab-13-1',
        title: '13.1 Arsitektur Gateway API v1 (`/api/v1/*`) & API Integration Center',
        blocks: [
          {
            type: 'p',
            text: 'Untuk menghubungkan SATU DPBI dengan situs web organisasi atau aplikasi pendukung secara aman tanpa membuka akses langsung ke database, versi 4.12–4.13 menyediakan **API Integration Center** (`/pengaturan/integrasi`) yang **eksklusif hanya dapat diakses oleh Super Admin** (`HTTP 403` bagi peran lain).',
          },
          {
            type: 'diagram',
            id: 'fig-10',
            caption: 'Diagram 10 — Alur Gateway API v1 (14 Scope) & Integrasi Eksternal Terkendali',
            file: '10-alur-integrasi-api-v1.svg',
          },
          {
            type: 'table',
            id: 'tbl-13-1',
            caption: 'Tabel 13.1 — Daftar 14 Scope Resmi Gateway API v1 (`server/routes_api_gateway.ts`)',
            compact: true,
            headers: ['Kelompok Scope', 'Nama Scope & Endpoint', 'Metode & Pengamanan'],
            rows: [
              ['10 Scope Publik (Read-Only)', '`public:org`, `public:regions`, `public:coordinators`, `public:directory`, `public:partners`, `public:programs`, `public:announcements`, `public:publications`, `public:gallery`, `public:verify`', '`GET /api/v1/*` — Bebas PII sensitif; menjaga isolasi Non-Duta; dicatat ke `api_usage_logs`.'],
              ['4 Scope Integrasi Dua Arah', '`integrations:members:read`, `integrations:members:write`, `integrations:applications:read`, `integrations:applications:write`', '`GET/POST/PATCH /api/v1/integrations/members` & `/applications` — Wajib Bearer Key + CORS `allowed_domains` + Sliding Rate Limit.'],
            ],
          },
        ],
      },
      {
        id: 'bab-13-2',
        title: '13.2 Status Jujur Seluruh Integrasi Eksternal di Kode Aktual',
        blocks: [
          {
            type: 'table',
            id: 'tbl-13-2',
            caption: 'Tabel 13.2 — Audit Kesiapan & Status Nyata Integrasi Eksternal v4.13.0',
            headers: ['Integrasi', 'Status di Repository v4.13.0', 'Mekanisme & Keterangan Teknis'],
            rows: [
              ['**API Gateway v1 & Anti-SSRF Test Connection**', 'Terimplementasi Penuh', 'Key di-hash SHA-256 (tampil mentah 1x saja), key via URL query ditolak `HTTP 401`, `test-connection` memblokir `localhost`/`127.0.0.1`/IP privat (`HTTP 422`).'],
              ['**SMTP Email Relay (Nodemailer)**', 'Siap Produksi (Bergantung Env)', 'Mengirim email nyata bila `SMTP_HOST`, `SMTP_USER`, `SMTP_PASS` diisi; bila kosong otomatis masuk `sandbox_outbox` aman.'],
              ['**Google Drive Links**', 'Parsial / Verifikasi URL + Key Opsional', 'Validasi URL HTTPS `drive/docs.google.com` & ID berkas aktif. Uji akses daring memakai `GOOGLE_DRIVE_API_KEY`; OAuth upload penuh **BELUM TERIMPLEMENTASI**.'],
              ['**Gemini AI (`GEMINI_API_KEY`)**', '**BELUM TERIMPLEMENTASI** di Runtime', 'Asisten penulisan (`/api/v47/writing-assistant/draft`) memakai templat kurasi luring + `redactPiiText()`, belum memanggil Gemini API eksternal.'],
              ['**Integrasi Kemendikdasmen**', 'Dinonaktifkan Permanen', '`KEMENDIKDASMEN_INTEGRATION_ENABLED=false`; tombol dan rute antarmukanya telah dihapus dari UI.'],
            ],
          },
        ],
      },
    ],
  };

  const bab14: Chapter = {
    id: 'bab-14',
    number: 14,
    title: 'Database & Mekanisme Penyimpanan',
    subtitle: 'Arsitektur SQLite Mode WAL (182 Tabel Aktual), Relasi Entitas Inti, Penyimpanan Berkas Deduplikasi SHA-256, dan Riwayat 41 Migrasi',
    sections: [
      {
        id: 'bab-14-1',
        title: '14.1 Struktur Basis Data SQLite Mode WAL vs Referensi Skema MySQL',
        blocks: [
          {
            type: 'p',
            text: 'SATU DPBI v4.13.0 mengoperasikan mesin basis data tertanam **`node:sqlite` bawaan Node.js 22+** dengan konfigurasi `PRAGMA journal_mode = WAL`, `PRAGMA foreign_keys = ON`, dan `busy_timeout`. Pada basis data aktif saat pedoman ini disusun, tercatat tepat **182 tabel operasional** yang dikelola oleh **41 skrip migrasi idempoten**. Meskipun terdapat berkas `database/schema_mysql.sql`, berkas tersebut hanya memuat **86 tabel** referensi historis dari era v4.4.0 dan **tidak terdapat adapter runtime MySQL** pada versi ini.',
          },
          {
            type: 'diagram',
            id: 'fig-6',
            caption: 'Diagram 6 — ERD Hubungan Entitas Inti Basis Data SATU DPBI (182 Tabel Aktual)',
            file: '06-erd-database-utama.svg',
          },
          {
            type: 'diagram',
            id: 'fig-11',
            caption: 'Diagram 11 — Alur Pencadangan WAL-Safe (`VACUUM INTO`) & Pemulihan Darurat (Restore)',
            file: '11-alur-backup-restore.svg',
          },
        ],
      },
      {
        id: 'bab-14-2',
        title: '14.2 Mekanisme Penyimpanan Berkas Privat & Backup ZIP SHA-256',
        blocks: [
          {
            type: 'ul',
            items: [
              '**Penyimpanan Privat & Deduplikasi**: Berkas unggahan pengguna disimpan di `storage/private/` menggunakan penamaan aman berbasis hash konten SHA-256 dan metadata di tabel `stored_files`, sehingga berkas identik tidak memenuhi disk ganda dan tidak pernah dapat diakses langsung tanpa izin sesi.',
              '**Pencadangan Konsisten Mode WAL**: Saat membuat backup di `/sistem`, server mengunci proses (`HTTP 409` jika bersamaan), mengecek ruang disk lewat `statfs` (`HTTP 507` jika penuh), menjalankan `VACUUM INTO` untuk membekukan transaksi `-wal` dan `-shm` secara konsisten ke file tunggal bersih, menguji `PRAGMA integrity_check = ok` dan `foreign_key_check = 0`, lalu mengemasnya bersama `storage/private/` dan `manifest.json` ke dalam arsip ZIP di `storage/backups/`.',
            ],
          },
        ],
      },
      {
        id: 'bab-14-3',
        title: '14.3 Riwayat Lengkap 41 Migrasi Skema Database (`schema_migrations`)',
        blocks: [
          {
            type: 'p',
            text: 'Seluruh 41 versi migrasi berikut dieksekusi secara idempoten saat inisialisasi `getDb()` dan dapat diverifikasi oleh pengujian otomatis `server/migration.verify.test.ts`:',
          },
          {
            type: 'table',
            id: 'tbl-14-1',
            caption: `Tabel 14.1 — Daftar Lengkap Migrasi Database Versi 1 s.d. ${audit.counts.migrations}`,
            compact: true,
            headers: ['Versi', 'Nama Migrasi (`schema_migrations.name`)', 'Ringkasan Perubahan Skema'],
            rows: migrationRows,
          },
        ],
      },
    ],
  };

  const bab15: Chapter = {
    id: 'bab-15',
    number: 15,
    title: 'Otomatisasi & Penjadwal (Scheduler WIB)',
    subtitle: 'Arsitektur Central Scheduler & Email Worker, Cron Hosting Passenger, Retry Exponential Backoff, serta Katalog 19 Job & 14 Aturan Otomatis',
    sections: [
      {
        id: 'bab-15-1',
        title: '15.1 Mekanisme Penjadwalan Terpusat Berbasis Asia/Jakarta (WIB)',
        blocks: [
          {
            type: 'p',
            text: 'Agar proses organisasi berjalan presisi tanpa ketergantungan pada zona waktu server hosting (yang sering kali UTC), seluruh penghitungan tenggat, pengingat H+7 LKL, jendela alumni 30 hari, serta ringkasan email harian/mingguan memakai acuan resmi **Waktu Indonesia Barat (`Asia/Jakarta`)**.',
          },
          {
            type: 'ul',
            items: [
              '**Timer Internal Runtime**: `server/scheduler.ts` menjalankan siklus pemeriksaan setiap **60 detik**, sedangkan pekerja antrean email (`server/email.ts`) memeriksa antrean setiap **30 detik** selama proses Node.js aktif.',
              '**Pemicu Eksternal Ramah Passenger**: Karena cPanel Phusion Passenger dapat menidurkan proses Node.js ketika tidak ada trafik HTTP, operator wajib mengaktifkan Cron Job cPanel setiap 5 menit ke `POST/GET /api/cron/tick` (dengan header `X-Cron-Secret`) atau menjalankan `npx tsx scripts/email-worker-cron.ts`.',
              '**Anti-Duplikasi & Stale Lock Recovery**: Setiap pekerjaan dan antrean email dilindungi kunci atomik (`lock_owner`, `locked_at`) di SQLite dengan pemulihan kunci macet (*stale lock recovery*) setelah **> 5 menit** serta mekanisme pengulangan *exponential backoff*.',
            ],
          },
        ],
      },
      {
        id: 'bab-15-2',
        title: `15.2 Katalog Lengkap ${audit.counts.automationJobs} Job Terjadwal & ${audit.counts.automationRules} Aturan Event-Driven`,
        blocks: [
          {
            type: 'p',
            text: 'Penting membedakan dua jenis otomatisasi di `/otomatisasi`: **Job Terjadwal (`automation_jobs`)** yang berjalan berdasarkan jam/interval WIB, dan **Aturan Event-Driven (`automation_rules`)** yang langsung terpicu seketika oleh peristiwa transaksi (misal saat Proposal disetujui atau Akun diaktifkan), selain eksekusi **Manual** yang dapat dipicu Super Admin kapan saja.',
          },
          {
            type: 'table',
            id: 'tbl-15-1',
            caption: `Tabel 15.1 — Daftar Lengkap ${audit.counts.automationJobs} Job Terjadwal (\`automation_jobs\`)`,
            compact: true,
            headers: ['Kunci Job (`job_key`)', 'Nama Pekerjaan Otomatis', 'Jadwal WIB', 'Status Bawaan'],
            rows: jobRows,
          },
          {
            type: 'table',
            id: 'tbl-15-2',
            caption: `Tabel 15.2 — Daftar Lengkap ${audit.counts.automationRules} Aturan Otomatisasi Event-Driven (\`automation_rules\`)`,
            compact: true,
            headers: ['Kunci Aturan (`rule_key`)', 'Nama Aturan', 'Pemicu Event -> Aksi', 'Ketahanan'],
            rows: ruleRows,
          },
        ],
      },
    ],
  };

  return [bab11, bab12, bab13, bab14, bab15];
}
