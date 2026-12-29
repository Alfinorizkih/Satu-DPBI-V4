import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { INDONESIA_PROVINCES } from '../src/lib/provinces';
import { IS_DEMO_MODE, PRIVATE_STORAGE_DIR } from './db';
import { hashPassword, sha256 } from './security';
import {
  buildVerificationUrl,
  DEFAULT_SIGNATURE_PLACEMENT_LANDSCAPE,
  DEFAULT_SIGNATURE_PLACEMENT_PORTRAIT,
  OFFICIAL_ORG_NAME,
  OFFICIAL_VERIFICATION_FOOTER_TEXT,
} from '../src/lib/documentVerify';
import { generateOfficialTemplatePdf, stampSignatureAndQrOnPdf } from './docPdfService';

function createMinimalPdfBuffer(title: string, refNo: string, bodyLine: string): Buffer {
  const safeText = (t: string) => t.replace(/[()\\]/g, '');
  const content = `BT /F1 14 Tf 50 750 Td (${safeText(title)}) Tj 0 -24 Td /F1 10 Tf (Nomor Referensi: ${safeText(refNo)}) Tj 0 -18 Td (${safeText(bodyLine)}) Tj 0 -18 Td (Dokumen Resmi SATU DPBI - Sistem Administrasi Terpadu Utama) Tj ET`;
  const pdf = `%PDF-1.4
1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj
2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj
3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj
4 0 obj << /Length ${content.length} >> stream
${content}
endstream endobj
5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj
xref
0 6
0000000000 65535 f 
0000000009 00000 n 
0000000058 00000 n 
0000000115 00000 n 
0000000241 00000 n 
0000000450 00000 n 
trailer << /Size 6 /Root 1 0 R >>
startxref
520
%%EOF`;
  return Buffer.from(pdf, 'utf8');
}

function saveSeedPdf(
  db: DatabaseSync,
  title: string,
  refNo: string,
  bodyLine: string,
  module: string,
  uploadedBy: string
): { fileId: string; fileName: string; sizeBytes: number } {
  const buf = createMinimalPdfBuffer(title, refNo, bodyLine);
  const fileId = crypto.randomUUID();
  const storedName = `${fileId}.pdf`;
  const fileName = `${refNo.replace(/\//g, '_')}.pdf`;
  fs.writeFileSync(path.join(PRIVATE_STORAGE_DIR, storedName), buf);
  db.prepare(
    `INSERT INTO stored_files (id, original_name, stored_name, mime_type, size_bytes, checksum_sha256, module, uploaded_by, is_archived, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`
  ).run(
    fileId,
    fileName,
    storedName,
    'application/pdf',
    buf.length,
    sha256(buf),
    module,
    uploadedBy,
    new Date().toISOString()
  );
  return { fileId, fileName, sizeBytes: buf.length };
}

export function ensureSeeded(db: DatabaseSync): void {
  const now = new Date().toISOString();

  // 1. Always seed 38 Provinces if empty
  const provCount = (db.prepare('SELECT COUNT(*) AS c FROM provinces').get() as { c: number }).c;
  if (provCount === 0) {
    const stmt = db.prepare(
      `INSERT INTO provinces (code, name, island, status, coordinator_id, coordinator_name, coaching_note, min_lat, max_lat, min_lng, max_lng, center_lat, center_lng)
       VALUES (?, ?, ?, ?, NULL, NULL, NULL, ?, ?, ?, ?, ?, ?)`
    );
    for (const p of INDONESIA_PROVINCES) {
      stmt.run(p.code, p.name, p.island, 'belum_terbentuk', p.minLat, p.maxLat, p.minLng, p.maxLng, p.centerLat, p.centerLng);
    }
  }

  // 1b. Always seed Regencies (~514 real kabupaten/kota) from public/maps/regencies-index.json if empty
  const regCount = (db.prepare('SELECT COUNT(*) AS c FROM regencies').get() as { c: number }).c;
  if (regCount === 0) {
    const regIndexPath = path.resolve(process.cwd(), 'public', 'maps', 'regencies-index.json');
    if (fs.existsSync(regIndexPath)) {
      const regItems = JSON.parse(fs.readFileSync(regIndexPath, 'utf8')) as {
        code: string;
        provinceCode: string;
        name: string;
        kind: string;
      }[];
      const regStmt = db.prepare(
        `INSERT OR IGNORE INTO regencies (code, province_code, name, kind, status, coordinator_name, coaching_note)
         VALUES (?, ?, ?, ?, 'belum_terbentuk', NULL, NULL)`
      );
      for (const r of regItems) {
        if (!r.code || r.code.includes('/') || r.code.length > 6) continue;
        regStmt.run(r.code, r.provinceCode, r.name, r.kind || 'kabupaten');
      }
    }
  }

  // 1c. Seed cascading sample districts & villages for major operational regions if empty
  const distCount = (db.prepare('SELECT COUNT(*) AS c FROM districts').get() as { c: number }).c;
  if (distCount === 0) {
    const distRows: [string, string, string][] = [
      ['31.74.01', '31.74', 'Kebayoran Baru'],
      ['31.74.02', '31.74', 'Tebet'],
      ['31.71.01', '31.71', 'Menteng'],
      ['31.75.01', '31.75', 'Pulo Gadung'],
      ['32.73.01', '32.73', 'Coblong'],
      ['32.73.02', '32.73', 'Bandung Wetan'],
      ['32.71.01', '32.71', 'Bogor Tengah'],
      ['32.71.02', '32.71', 'Tanah Sareal'],
      ['32.76.01', '32.76', 'Beji'],
      ['33.72.01', '33.72', 'Laweyan'],
      ['33.74.01', '33.74', 'Semarang Tengah'],
      ['34.71.01', '34.71', 'Gondokusuman'],
      ['35.73.01', '35.73', 'Klojen'],
      ['35.78.01', '35.78', 'Genteng'],
      ['51.71.01', '51.71', 'Denpasar Timur'],
      ['51.71.02', '51.71', 'Denpasar Barat'],
      ['12.71.01', '12.71', 'Medan Baru'],
      ['13.71.01', '13.71', 'Padang Barat'],
      ['73.71.01', '73.71', 'Makassar'],
      ['64.72.01', '64.72', 'Samarinda Ulu'],
    ];
    const dStmt = db.prepare('INSERT OR IGNORE INTO districts (code, regency_code, name) VALUES (?, ?, ?)');
    for (const d of distRows) dStmt.run(...d);

    const vilRows: [string, string, string][] = [
      ['31.74.01.1001', '31.74.01', 'Senayan'],
      ['31.74.01.1002', '31.74.01', 'Selong'],
      ['31.74.02.1001', '31.74.02', 'Tebet Barat'],
      ['31.71.01.1001', '31.71.01', 'Cikini'],
      ['31.75.01.1001', '31.75.01', 'Jati'],
      ['32.73.01.1001', '32.73.01', 'Dago'],
      ['32.73.01.1002', '32.73.01', 'Lebak Siliwangi'],
      ['32.73.02.1001', '32.73.02', 'Citarum'],
      ['32.71.01.1001', '32.71.01', 'Paledang'],
      ['32.71.01.1002', '32.71.01', 'Pabaton'],
      ['33.72.01.1001', '33.72.01', 'Sriwedari'],
      ['33.74.01.1001', '33.74.01', 'Sekayu'],
      ['34.71.01.1001', '34.71.01', 'Terban'],
      ['35.73.01.1001', '35.73.01', 'Oro-oro Dowo'],
      ['35.78.01.1001', '35.78.01', 'Ketabang'],
      ['51.71.01.1001', '51.71.01', 'Sumerta'],
      ['51.71.02.1001', '51.71.02', 'Pemecutan'],
      ['12.71.01.1001', '12.71.01', 'Babura'],
      ['13.71.01.1001', '13.71.01', 'Belakang Tangsi'],
      ['73.71.01.1001', '73.71.01', 'Maricaya'],
    ];
    const vStmt = db.prepare('INSERT OR IGNORE INTO villages (code, district_code, name) VALUES (?, ?, ?)');
    for (const v of vilRows) vStmt.run(...v);
  }

  // 2. Always seed default system settings & approval matrix rules
  const settingsCount = (db.prepare('SELECT COUNT(*) AS c FROM system_settings').get() as { c: number }).c;
  const defaultSettings: [string, string][] = [
    ['public_stats_approved', 'true'],
    ['public_show_duta_count', 'true'],
    ['default_batch_duration_months', '3'],
    ['map_category_colors', '{"aktif":"#0284C7","dalam_pembinaan":"#F59E0B","belum_terbentuk":"#CBD5E1"}'],
    ['monthly_report_deadline_day', '5'],
    ['final_report_deadline_hours', '168'],
    ['alumni_access_window_days', '30'],
    ['storage_quota_mb', process.env.STORAGE_QUOTA_MB || '10240'],
    ['max_pdf_upload_mb', '15'],
    ['max_photo_upload_mb', '5'],
    ['safeguarding_min_chaperones_u18', '2'],
    ['eval_weight_task', '30'],
    ['eval_weight_timeliness', '25'],
    ['eval_weight_quality', '25'],
    ['eval_weight_coordination', '20'],
    ['session_ttl_hours', '24'],
    ['idle_timeout_minutes', '45'],
    ['otp_required', 'true'],
  ];
  const sStmt = db.prepare('INSERT OR IGNORE INTO system_settings (key, value, updated_at) VALUES (?, ?, ?)');
  if (settingsCount === 0) {
    for (const [k, v] of defaultSettings) {
      sStmt.run(k, v, now);
    }
  } else {
    sStmt.run('public_show_duta_count', 'true', now);
    sStmt.run('session_ttl_hours', '24', now);
    sStmt.run('idle_timeout_minutes', '45', now);
    sStmt.run('otp_required', 'true', now);
    sStmt.run('default_batch_duration_months', '3', now);
    sStmt.run('map_category_colors', '{"aktif":"#0284C7","dalam_pembinaan":"#F59E0B","belum_terbentuk":"#CBD5E1"}', now);
  }

  // 2b. Always seed CMS Public Contents & Help Center Articles (INSERT OR IGNORE so upgrades pick up new keys)
  const cmsItems: [string, string, string][] = [
    [
      'hero_headline',
      'Berbudaya, Bergerak, dan Berdampak Untuk Negeri.',
      'Lihat Persebaran Wilayah',
    ],
    [
      'hero_subtitle',
      'Portal Layanan & Koordinasi Resmi DPBI',
      'Satu pintu resmi untuk akses portal internal, panduan anggota, serta informasi sebaran layanan Duta Pelajar Berbudaya Indonesia di 38 provinsi.',
    ],
    [
      'services_overview',
      'Layanan Utama SATU DPBI',
      'Pengelolaan proposal, laporan kegiatan, personalia 38 provinsi, arsip dokumen resmi, dan koordinasi persuratan dalam satu alur kerja.',
    ],
    [
      'access_guide',
      'Panduan Singkat Masuk Portal',
      'Masuk dengan email resmi DPBI Anda, lalu selesaikan verifikasi kode OTP 6 digit yang dikirim ke email terdaftar untuk menjaga keamanan data organisasi.',
    ],
    [
      'about_dpbi',
      'Tentang Duta Pelajar Berbudaya Indonesia (DPBI)',
      'Duta Pelajar Berbudaya Indonesia (DPBI) menghubungkan pelajar dan koordinator wilayah di 38 provinsi dalam satu sistem koordinasi administrasi, pelaporan kegiatan, dan arsip resmi.',
    ],
    [
      'vision_mission',
      'Visi, Misi, dan Prinsip Tata Kelola',
      'Visi: Generasi pelajar Indonesia yang berbudaya, bergerak aktif, dan berdampak terukur di setiap provinsi.\n\nMisi:\n1. Pembinaan terstruktur lintas 38 provinsi.\n2. Pelaporan kegiatan berbasis bukti dan dokumen resmi.\n3. Tata kelola administrasi yang aman dan mudah dipahami.',
    ],
    [
      'official_contact',
      'Sekretariat Nasional & Kontak Resmi',
      'Sekretariat Nasional DPBI · Email: sekretariat@dpbi.or.id · Layanan: Senin–Jumat, 09.00–17.00 WIB',
    ],
    [
      'social_links',
      'Kanal Informasi Resmi',
      'Instagram: @dutapelajarberbudaya.id | YouTube: DPBI Official Nusantara',
    ],
    [
      'footer_copyright',
      'SATU DPBI',
      'Portal Administrasi Terpadu Duta Pelajar Berbudaya Indonesia',
    ],
    [
      'seo_meta',
      'SATU DPBI — Portal Resmi Duta Pelajar Berbudaya Indonesia',
      'Portal resmi administrasi, koordinasi wilayah, dan pusat informasi Duta Pelajar Berbudaya Indonesia.',
    ],
    [
      'faq_public',
      'Pertanyaan Umum SATU DPBI',
      'Siapa yang dapat masuk ke portal internal?\nHanya personel resmi yang telah menerima undangan atau persetujuan Sekretariat Nasional.\n\nMengapa diminta kode OTP saat login?\nSetiap login akun internal dilindungi verifikasi 2 langkah (kode OTP 6 digit ke email terdaftar) agar data aman.',
    ],
    [
      'org_profile',
      'Profil & Tata Kelola Organisasi DPBI',
      'Duta Pelajar Berbudaya Indonesia (DPBI) adalah wadah kepemimpinan pelajar di bawah naungan yayasan untuk penguatan literasi budaya Nusantara, pengabdian daerah, dan jejaring kolaborasi di 38 provinsi.',
    ],
    [
      'programs_intro',
      'Program Nasional & Unggulan DPBI',
      'Daftar program strategis Duta Pelajar Berbudaya Indonesia beserta capaian penerima manfaat, sebaran provinsi, dan dukungan daerah.',
    ],
    [
      'activities_intro',
      'Dokumentasi Kegiatan & Agenda Wilayah',
      'Rekam jejak kegiatan pelajar berbudaya dari berbagai provinsi yang telah diverifikasi melalui sistem pelaporan resmi SATU DPBI.',
    ],
    [
      'regions_intro',
      'Direktori Koordinasi 38 Provinsi',
      'Status keaktifan wilayah kerja, koordinator wilayah aktif, dan ringkasan kontribusi program di seluruh Indonesia.',
    ],
    [
      'legal_privacy',
      'Kebijakan Privasi & Perlindungan Data Pelajar',
      'SATU DPBI menerapkan prinsip kehati-hatian terhadap data pribadi pelajar: informasi sensitif tidak dipublikasikan ke halaman terbuka tanpa persetujuan sah, akses berkas memakai tautan bertoken/terautentikasi, dan seluruh tindakan sensitif dicatat pada log audit.',
    ],
    [
      'legal_terms',
      'Ketentuan Penggunaan & Status Hukum Portal',
      'Portal SATU DPBI digunakan secara eksklusif untuk tata kelola administrasi, pelaporan, verifikasi dokumen QR, dan koordinasi resmi Duta Pelajar Berbudaya Indonesia di bawah naungan yayasan.',
    ],
    [
      'help_contact',
      'Pusat Bantuan & Saluran Pengaduan Resmi',
      'Untuk kendala akses akun, verifikasi dokumen, atau pertanyaan program, hubungi Sekretariat Nasional melalui saluran tiket bantuan internal atau email resmi sekretariat@dpbi.or.id.',
    ],
  ];
  const cmsStmt = db.prepare(
    'INSERT OR IGNORE INTO cms_contents (key, title, body, updated_by, updated_at) VALUES (?, ?, ?, ?, ?)'
  );
  for (const [k, t, b] of cmsItems) {
    cmsStmt.run(k, t, b, 'Sekretariat Nasional', now);
  }
  // Ensure pre-existing DB rows don't retain stale pipe-packed services_overview or legacy footer boilerplate
  db.prepare(
    `UPDATE cms_contents
     SET body = ?, updated_at = ?
     WHERE key = 'services_overview' AND body LIKE '%|%'`
  ).run(
    'Pengelolaan proposal, laporan kegiatan, personalia 38 provinsi, arsip dokumen resmi, dan koordinasi persuratan dalam satu alur kerja.',
    now
  );
  db.prepare(
    `UPDATE cms_contents
     SET title = 'Duta Pelajar Berbudaya Indonesia (DPBI)',
         body = 'Sistem Administrasi Terpadu Duta Pelajar Berbudaya Indonesia — Berbudaya, Bergerak, Berdampak Untuk Negeri.',
         updated_at = ?
     WHERE key = 'footer_copyright' AND (body LIKE '%dilindungi%' OR body LIKE '%kekayaan intelektual%')`
  ).run(now);

  const helpCount = (db.prepare('SELECT COUNT(*) AS c FROM help_articles').get() as { c: number }).c;
  if (helpCount === 0) {
    const articles: [string, string, string, string, string, string, string, number][] = [
      [
        'hlp-1', 'pengenalan-satu-dpbi', 'Umum & Publik', 'umum',
        'Apa itu SATU DPBI dan Perbedaannya dengan Website Informasi DPBI?',
        'Penjelasan ringkas mengenai fungsi portal administrasi internal SATU DPBI serta keterbukaan informasi publik yang aman.',
        'Website Informasi DPBI menyediakan pengenalan organisasi, visi-misi, serta peta persebaran wilayah 38 provinsi dan kabupaten/kota yang aman diakses masyarakat. Sementara itu, Portal Internal SATU DPBI digunakan khusus oleh personel terdaftar (Duta, Koordinator Wilayah, Pengurus Nasional, Sekretariat, dan Pengawas) untuk mengelola proposal, LKL, personalia, dokumen SK/Sertifikat, dan arsip.',
        1,
      ],
      [
        'hlp-2', 'cara-aktivasi-dan-login', 'Akun & Keamanan', 'umum',
        'Cara Aktivasi Akun Undangan dan Pemulihan Kata Sandi',
        'Langkah-langkah mengaktifkan akun baru dari undangan Sekretariat Nasional serta prosedur lupa kata sandi.',
        'Setiap akun baru diterbitkan melalui pengajuan Koordinator Wilayah atau undangan resmi Sekretariat Nasional dengan token aktivasi sekali pakai berbatas waktu. Gunakan halaman Verifikasi Undangan/Aktivasi untuk mengatur kata sandi minimal 8 karakter. Bila lupa kata sandi, ajukan tautan pemulihan melalui menu Lupa Kata Sandi pada halaman Masuk SATU DPBI.',
        2,
      ],
      [
        'hlp-3', 'panduan-duta-proposal-lkl', 'Operasional Duta', 'duta',
        'Panduan Pengajuan Proposal Kegiatan dan Laporan Kegiatan Lapangan (LKL)',
        'Alur pengajuan proposal berdasarkan Approval Matrix hingga pelaporan LKL beserta foto dokumentasi dan cetak A4.',
        '1. Lengkapi profil personalia (termasuk wilayah domisili bertingkat dan berkas wajib).\n2. Ajukan proposal pada menu Proposal dengan mencantumkan kategori, tingkat risiko, penggunaan identitas DPBI, dan estimasi peserta.\n3. Setelah disetujui (oleh Koordinator Wilayah untuk kegiatan lokal berisiko rendah atau Pengurus Nasional sesuai Bidang untuk kegiatan berdampak luas), laksanakan kegiatan dan kirim LKL beserta unggahan PDF serta foto dokumentasi.',
        3,
      ],
      [
        'hlp-4', 'panduan-koordinator-wilayah', 'Koordinasi Wilayah', 'koordinator_wilayah',
        'Tugas Koordinator Wilayah, Verifikasi LKL, dan Laporan Bulanan',
        'Tanggung jawab pemantauan kabupaten/kota, pemeriksaan LKL Duta, dan batas waktu laporan bulanan tanggal 5.',
        'Koordinator Wilayah memantau keterwakilan kabupaten/kota di provinsinya, memeriksa kelengkapan berkas Duta baru, meninjau proposal lokal maupun LKL kegiatan wilayah, serta menyampaikan Laporan Bulanan Koordinator paling lambat tanggal 5 setiap bulan (serta Laporan Akhir maksimal 7 hari setelah penutupan angkatan).',
        4,
      ],
      [
        'hlp-5', 'struktur-6-bidang-pengurus', 'Kepengurusan Nasional', 'pengurus_nasional',
        'Struktur 6 Bidang Resmi Pengurus Nasional DPBI',
        'Pembagian ruang kerja 6 Bidang Pengurus Nasional dalam meninjau proposal, program wilayah, dan publikasi.',
        'Pengurus Nasional terbagi menjadi 6 Bidang resmi: (1) Bidang Administrasi & Organisasi, (2) Bidang Program & Operasional, (3) Bidang Pengembangan Wilayah, (4) Bidang Pendidikan & Kebudayaan, (5) Bidang Hubungan & Kemitraan, serta (6) Bidang Media, Publikasi & Teknologi. Masing-masing bidang memiliki fokus antrean persetujuan dan pemantauan program yang relevan.',
        5,
      ],
      [
        'hlp-6', 'keamanan-data-perlindungan', 'Keamanan & Privasi', 'umum',
        'Kebijakan Privasi, Perlindungan Pelajar, dan Masa Akses Alumni 30 Hari',
        'Bagaimana SATU DPBI melindungi data pribadi siswa (NISN, alamat, kontak wali) serta masa transisi alumni.',
        'Data pribadi seperti alamat lengkap, NISN, nomor telepon pribadi, dan kontak orang tua/wali dilindungi ketat dan tidak pernah ditampilkan di halaman publik maupun kepada pihak tanpa kewenangan. Setelah masa tugas 3 bulan berakhir, akun Alumni memperoleh jendela akses 30 hari untuk mengunduh sertifikat resmi dan arsip pribadinya.',
        6,
      ],
    ];
    const hStmt = db.prepare(
      `INSERT OR IGNORE INTO help_articles (id, slug, category, role_target, title, summary, content, sort_order, is_published, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`
    );
    for (const a of articles) {
      hStmt.run(...a, now);
    }
  }

  const matrixCount = (db.prepare('SELECT COUNT(*) AS c FROM approval_matrix_rules').get() as { c: number }).c;
  if (matrixCount === 0) {
    const rules = [
      ['amr-1', 'Kebudayaan', 'Festival / Pameran Budaya', 'tinggi', 1, 1, 'pengurus_nasional', 'Melibatkan peserta luas & izin eksternal; diputuskan Pengurus Nasional Bidang Kebudayaan.'],
      ['amr-2', 'Pendidikan', 'Lokakarya / Literasi Pelajar', 'sedang', 1, 0, 'pengurus_nasional', 'Menggunakan identitas resmi DPBI tingkat wilayah/nasional; ditinjau Pengurus Nasional Bidang Pendidikan.'],
      ['amr-3', 'Program dan Operasional', 'Diskusi / Aksi Sekolah Lokal', 'rendah', 0, 0, 'koordinator_wilayah', 'Kegiatan berisiko rendah tingkat sekolah/kota; disetujui oleh Koordinator Wilayah setempat.'],
      ['amr-4', 'Hubungan dan Kemitraan', 'Kemitraan Eksternal / Lintas Lembaga', 'tinggi', 1, 1, 'pengurus_nasional', 'Wajib verifikasi Pengurus Nasional Bidang Kemitraan dan Penilaian Risiko.'],
    ];
    const mStmt = db.prepare(
      `INSERT INTO approval_matrix_rules (id, bidang, category, risk_level, uses_dpbi_identity, external_permit_needed, approver_role, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const r of rules) {
      mStmt.run(...r);
    }
  }

  const autoCount = (db.prepare('SELECT COUNT(*) AS c FROM automation_jobs').get() as { c: number }).c;
  if (autoCount === 0) {
    const jobs = [
      ['job-1', 'penomoran_otomatis', 'Penomoran Referensi Atomik DPBI', 'Real-time saat pembuatan objek', 1, now, 'berhasil', 'Sequence terjamin unik per tahun.'],
      ['job-2', 'pengingat_laporan_bulanan', 'Pengingat Laporan Bulanan Koordinator', 'Setiap tanggal 1 & 4 pukul 08:00 WIB', 1, now, 'berhasil', 'Notifikasi pengingat tanggal 5 aktif.'],
      ['job-3', 'pengingat_alumni_30_hari', 'Pengingat Batas Akses Alumni (H-7, H-3, H-1)', 'Harian pukul 07:00 WIB', 1, now, 'berhasil', 'Memantau jendela arsip 30 hari alumni.'],
      ['job-4', 'pengingat_tenggat_tugas', 'Eskalasi Tugas & Proposal Mendekati Tenggat', 'Setiap 6 jam', 1, now, 'berhasil', 'Idempotency key aktif untuk cegah duplikasi.'],
      ['job-5', 'pemeriksaan_kapasitas_storage', 'Pemantauan Kapasitas Storage (70% / 85% / 95%)', 'Setiap jam', 1, now, 'berhasil', 'Ambang batas terpantau normal.'],
    ];
    const jStmt = db.prepare(
      `INSERT INTO automation_jobs (id, job_key, name, schedule_label, enabled, last_run_at, last_status, last_message)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const j of jobs) jStmt.run(...j);
  }

  // Always ensure flagship programs, public header banner, document templates, & official email templates exist in both Prod & Demo
  seedFlagshipPrograms(db, now);
  seedDefaultEmailTemplates(db, now);
  seedDefaultBanners(db, now);
  seedDocumentTemplates(db, now);
  bridgeLegacyDocuments(db, now);
  syncSeededRegionalChapters(db, now);

  // Stop here if NOT in Demo Mode — production starts clean with zero demo accounts!
  if (!IS_DEMO_MODE) return;

  // Idempotent migration/alignment on existing demo DBs: align Pengurus Bidang to the 6 official Bidang & active sample regencies
  const userCount = (db.prepare('SELECT COUNT(*) AS c FROM users').get() as { c: number }).c;
  if (userCount > 0) {
    db.prepare("UPDATE users SET bidang = 'Bidang Pendidikan & Kebudayaan' WHERE id = 'usr-pengurus' AND (bidang = 'Kebudayaan' OR bidang IS NULL)").run();
    db.prepare("UPDATE personnel SET bidang = 'Bidang Pendidikan & Kebudayaan', position_title = 'Ketua Bidang Pendidikan & Kebudayaan' WHERE id = 'pers-4' AND bidang = 'Kebudayaan'").run();
    db.prepare("UPDATE announcements SET is_public = 1 WHERE id IN ('ann-1', 'ann-2')").run();
    const activeRegs: [string, string, string][] = [
      ['31.74', 'aktif', 'Tim Koordinasi Jakarta Selatan'],
      ['32.73', 'aktif', 'Koordinator Kota Bandung'],
      ['32.71', 'aktif', 'Koordinator Kota Bogor'],
      ['33.72', 'dalam_pengembangan', 'Tim Pelopor Kota Surakarta'],
      ['34.71', 'aktif', 'Koordinator Kota Yogyakarta'],
      ['35.73', 'dalam_pengembangan', 'Alumni & Pendamping Malang'],
      ['51.71', 'aktif', 'Koordinator Kota Denpasar'],
    ];
    const rUpd = db.prepare("UPDATE regencies SET status = ?, coordinator_name = COALESCE(coordinator_name, ?) WHERE code = ? AND status = 'belum_terbentuk'");
    for (const [rc, st, cn] of activeRegs) rUpd.run(st, cn, rc);
    seedOrgHierarchyPositions(db, now);
    // Link seeded proposals/LKL/tasks to Flagship Programs idempotently
    db.prepare("UPDATE proposals SET program_id = 'prog-btc' WHERE id = 'prop-1' AND program_id IS NULL").run();
    db.prepare("UPDATE proposals SET program_id = 'prog-bms' WHERE id = 'prop-2' AND program_id IS NULL").run();
    db.prepare("UPDATE proposals SET program_id = 'prog-sw' WHERE id = 'prop-3' AND program_id IS NULL").run();
    db.prepare("UPDATE lkl_reports SET program_id = 'prog-btc' WHERE id = 'lkl-1' AND program_id IS NULL").run();
    db.prepare("UPDATE lkl_reports SET program_id = 'prog-bms' WHERE id = 'lkl-2' AND program_id IS NULL").run();
    db.prepare("UPDATE tasks SET program_id = 'prog-btc' WHERE id = 'tgs-4' AND program_id IS NULL").run();
    seedDemoOfficialDocumentsSync(db, now);
    syncSeededRegionalChapters(db, now);
    return;
  }

  // 3. Seed Isolated Demo Simulation Data
  const demoPassHash = hashPassword('Simulasi2026!');

  // Batches
  db.prepare(
    `INSERT INTO batches (id, batch_number, name, opened_at, closed_at, briefing_at, term_starts_at, term_ends_at, duration_months, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run('batch-1', 1, 'Angkatan I — Perintis Nusantara', '2025-11-01', '2025-12-01', '2025-12-15', '2026-01-01', '2026-04-30', 4, 'diarsipkan', now);
  db.prepare(
    `INSERT INTO batches (id, batch_number, name, opened_at, closed_at, briefing_at, term_starts_at, term_ends_at, duration_months, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run('batch-2', 2, 'Angkatan II — Gelora Budaya', '2026-03-01', '2026-04-05', '2026-04-20', '2026-05-01', '2026-08-31', 4, 'selesai', now);
  db.prepare(
    `INSERT INTO batches (id, batch_number, name, opened_at, closed_at, briefing_at, term_starts_at, term_ends_at, duration_months, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run('batch-3', 3, 'Angkatan III — Karya Pelajar Berbudaya', '2026-08-01', '2026-09-01', '2026-09-12', '2026-09-15', '2026-12-15', 3, 'aktif', now);

  // Sequences initialized
  const seqStmt = db.prepare('INSERT INTO reference_sequences (category, year, last_seq) VALUES (?, 2026, ?)');
  seqStmt.run('PERS', 10);
  seqStmt.run('PROP', 4);
  seqStmt.run('LKL', 4);
  seqStmt.run('LKW', 3);
  seqStmt.run('TGS', 5);
  seqStmt.run('DOC', 6);
  seqStmt.run('AKUN', 2);
  seqStmt.run('INS', 1);
  seqStmt.run('ADU', 1);
  seqStmt.run('HND', 1);

  // Demo Users & Personnel across all 8 roles
  const demoUsers = [
    {
      id: 'usr-super', email: 'superadmin@simulasi.dpbi.or.id', fullName: 'Raden Bagus Prasetyo (Simulasi)',
      role: 'super_admin', bidang: 'Tata Kelola Nasional', provinceCode: '31', batchId: 'batch-3', personnelId: 'pers-1',
      status: 'aktif', alumniExp: null,
    },
    {
      id: 'usr-wakil', email: 'wakil@simulasi.dpbi.or.id', fullName: 'Ayu Lestari Kusuma (Simulasi)',
      role: 'wakil_super_admin', bidang: 'Koordinasi Wilayah & Sistem', provinceCode: '31', batchId: 'batch-3', personnelId: 'pers-2',
      status: 'aktif', alumniExp: null,
    },
    {
      id: 'usr-pj', email: 'pengawas@simulasi.dpbi.or.id', fullName: 'Dr. Hendra Wijaya (Simulasi)',
      role: 'penanggung_jawab', bidang: 'Pengawasan & Perlindungan', provinceCode: '31', batchId: 'batch-3', personnelId: 'pers-3',
      status: 'aktif', alumniExp: null,
    },
    {
      id: 'usr-pengurus', email: 'pengurus.budaya@simulasi.dpbi.or.id', fullName: 'Niken Larasati (Simulasi)',
      role: 'pengurus_nasional', bidang: 'Bidang Pendidikan & Kebudayaan', provinceCode: '34', batchId: 'batch-3', personnelId: 'pers-4',
      status: 'aktif', alumniExp: null,
    },
    {
      id: 'usr-pengurus-wilayah', email: 'pengurus.wilayah@simulasi.dpbi.or.id', fullName: 'Bagas Prakoso (Simulasi)',
      role: 'pengurus_nasional', bidang: 'Bidang Pengembangan Wilayah', provinceCode: '31', batchId: 'batch-3', personnelId: 'pers-4',
      status: 'aktif', alumniExp: null,
    },
    {
      id: 'usr-sekretariat', email: 'sekretariat@simulasi.dpbi.or.id', fullName: 'Fajar Ramadhan (Simulasi)',
      role: 'sekretariat_nasional', bidang: 'Administrasi dan Pengembangan Organisasi', provinceCode: '31', batchId: 'batch-3', personnelId: 'pers-5',
      status: 'aktif', alumniExp: null,
    },
    {
      id: 'usr-korwil-jabar', email: 'korwil.jabar@simulasi.dpbi.or.id', fullName: 'Siti Nurhaliza Putri (Simulasi)',
      role: 'koordinator_wilayah', bidang: 'Program dan Operasional', provinceCode: '32', batchId: 'batch-3', personnelId: 'pers-6',
      status: 'aktif', alumniExp: null,
    },
    {
      id: 'usr-korwil-bali', email: 'korwil.bali@simulasi.dpbi.or.id', fullName: 'I Made Arya Putra (Simulasi)',
      role: 'koordinator_wilayah', bidang: 'Kebudayaan', provinceCode: '51', batchId: 'batch-3', personnelId: 'pers-7',
      status: 'aktif', alumniExp: null,
    },
    {
      id: 'usr-duta-jabar', email: 'duta.jabar@simulasi.dpbi.or.id', fullName: 'Raka Pratama (Simulasi)',
      role: 'duta', bidang: 'Kebudayaan', provinceCode: '32', batchId: 'batch-3', personnelId: 'pers-8',
      status: 'aktif', alumniExp: null,
    },
    {
      id: 'usr-duta-jateng', email: 'duta.jateng@simulasi.dpbi.or.id', fullName: 'Sekar Arum Sari (Simulasi)',
      role: 'duta', bidang: 'Pendidikan', provinceCode: '33', batchId: 'batch-3', personnelId: 'pers-9',
      status: 'aktif', alumniExp: null,
    },
    {
      id: 'usr-alumni', email: 'alumni.b2@simulasi.dpbi.or.id', fullName: 'Bima Sakti Nugroho (Simulasi)',
      role: 'alumni', bidang: 'Kebudayaan', provinceCode: '35', batchId: 'batch-2', personnelId: 'pers-10',
      status: 'alumni_terbatas', alumniExp: new Date(Date.now() + 18 * 24 * 60 * 60 * 1000).toISOString(),
    },
  ];

  const uStmt = db.prepare(
    `INSERT INTO users (id, email, password_hash, full_name, role, bidang, province_code, batch_id, personnel_id, account_status, alumni_access_expires_at, is_demo, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`
  );
  for (const u of demoUsers) {
    uStmt.run(u.id, u.email, demoPassHash, u.fullName, u.role, u.bidang, u.provinceCode, u.batchId, u.personnelId, u.status, u.alumniExp, now);
  }

  // Personnel records
  const persList = [
    {
      id: 'pers-1', memberNo: 'DPBI-2026-0001', ref: 'DPBI/PERS/2026/0001', userId: 'usr-super',
      name: 'Raden Bagus Prasetyo (Simulasi)', nick: 'Bagus', bp: 'Jakarta', bd: '2001-05-14', gender: 'Laki-laki',
      email: 'superadmin@simulasi.dpbi.or.id', phone: '081100000001', prov: '31', reg: 'Jakarta Selatan', dist: 'Kebayoran Baru', vil: 'Senayan',
      addr: 'Jl. Hang Tuah Raya No. 12', school: 'Sekretariat Pusat DPBI', lvl: 'Pengelola', cls: 'Pusat', major: 'Tata Kelola', npsn: '20100001', nisn: '-',
      batch: 'batch-3', pos: 'Super Admin Sistem', bidang: 'Tata Kelola Nasional', role: 'super_admin',
      pStatus: 'aktif', vStatus: 'terverifikasi', guardian: 'Keluarga Prasetyo', gRel: 'Orang Tua', gPhone: '081100009001',
      docs: { pasFoto: true, kartuPelajar: true, suratSekolah: true, izinWali: true, suratKesediaan: true },
    },
    {
      id: 'pers-2', memberNo: 'DPBI-2026-0002', ref: 'DPBI/PERS/2026/0002', userId: 'usr-wakil',
      name: 'Ayu Lestari Kusuma (Simulasi)', nick: 'Ayu', bp: 'Surabaya', bd: '2002-08-22', gender: 'Perempuan',
      email: 'wakil@simulasi.dpbi.or.id', phone: '081100000002', prov: '31', reg: 'Jakarta Pusat', dist: 'Menteng', vil: 'Cikini',
      addr: 'Jl. Cikini Raya No. 48', school: 'Sekretariat Pusat DPBI', lvl: 'Pengelola', cls: 'Pusat', major: 'Koordinasi', npsn: '20100002', nisn: '-',
      batch: 'batch-3', pos: 'Wakil Super Admin', bidang: 'Koordinasi Wilayah & Sistem', role: 'wakil_super_admin',
      pStatus: 'aktif', vStatus: 'terverifikasi', guardian: 'Kusuma Wijaya', gRel: 'Orang Tua', gPhone: '081100009002',
      docs: { pasFoto: true, kartuPelajar: true, suratSekolah: true, izinWali: true, suratKesediaan: true },
    },
    {
      id: 'pers-3', memberNo: 'DPBI-2026-0003', ref: 'DPBI/PERS/2026/0003', userId: 'usr-pj',
      name: 'Dr. Hendra Wijaya (Simulasi)', nick: 'Hendra', bp: 'Semarang', bd: '1984-03-10', gender: 'Laki-laki',
      email: 'pengawas@simulasi.dpbi.or.id', phone: '081100000003', prov: '31', reg: 'Jakarta Timur', dist: 'Rawamangun', vil: 'Jati',
      addr: 'Jl. Pemuda No. 88', school: 'Dewan Pembina Yayasan', lvl: 'Pembina', cls: 'Pusat', major: 'Pengawasan', npsn: '-', nisn: '-',
      batch: 'batch-3', pos: 'Penanggung Jawab Organisasi', bidang: 'Pengawasan & Perlindungan', role: 'penanggung_jawab',
      pStatus: 'aktif', vStatus: 'terverifikasi', guardian: '-', gRel: '-', gPhone: '-',
      docs: { pasFoto: true, kartuPelajar: true, suratSekolah: true, izinWali: true, suratKesediaan: true },
    },
    {
      id: 'pers-4', memberNo: 'DPBI-2026-0004', ref: 'DPBI/PERS/2026/0004', userId: 'usr-pengurus',
      name: 'Niken Larasati (Simulasi)', nick: 'Niken', bp: 'Yogyakarta', bd: '2003-11-04', gender: 'Perempuan',
      email: 'pengurus.budaya@simulasi.dpbi.or.id', phone: '081100000004', prov: '34', reg: 'Kota Yogyakarta', dist: 'Gondokusuman', vil: 'Terban',
      addr: 'Jl. Suroto No. 19', school: 'Pengurus Nasional DPBI', lvl: 'Pengurus', cls: 'Nasional', major: 'Kebudayaan', npsn: '-', nisn: '-',
      batch: 'batch-3', pos: 'Ketua Bidang Pendidikan & Kebudayaan', bidang: 'Bidang Pendidikan & Kebudayaan', role: 'pengurus_nasional',
      pStatus: 'aktif', vStatus: 'terverifikasi', guardian: 'Sri Wahyuni', gRel: 'Ibu', gPhone: '081100009004',
      docs: { pasFoto: true, kartuPelajar: true, suratSekolah: true, izinWali: true, suratKesediaan: true },
    },
    {
      id: 'pers-5', memberNo: 'DPBI-2026-0005', ref: 'DPBI/PERS/2026/0005', userId: 'usr-sekretariat',
      name: 'Fajar Ramadhan (Simulasi)', nick: 'Fajar', bp: 'Bekasi', bd: '2004-01-20', gender: 'Laki-laki',
      email: 'sekretariat@simulasi.dpbi.or.id', phone: '081100000005', prov: '31', reg: 'Jakarta Selatan', dist: 'Tebet', vil: 'Tebet Barat',
      addr: 'Jl. Tebet Barat Dalam No. 25', school: 'Sekretariat Nasional DPBI', lvl: 'Sekretariat', cls: 'Nasional', major: 'Administrasi', npsn: '-', nisn: '-',
      batch: 'batch-3', pos: 'Kepala Sekretariat Nasional', bidang: 'Administrasi dan Pengembangan Organisasi', role: 'sekretariat_nasional',
      pStatus: 'aktif', vStatus: 'terverifikasi', guardian: 'Hendra Ramadhan', gRel: 'Ayah', gPhone: '081100009005',
      docs: { pasFoto: true, kartuPelajar: true, suratSekolah: true, izinWali: true, suratKesediaan: true },
    },
    {
      id: 'pers-6', memberNo: 'DPBI-2026-0006', ref: 'DPBI/PERS/2026/0006', userId: 'usr-korwil-jabar',
      name: 'Siti Nurhaliza Putri (Simulasi)', nick: 'Siti', bp: 'Bandung', bd: '2006-07-17', gender: 'Perempuan',
      email: 'korwil.jabar@simulasi.dpbi.or.id', phone: '081222000006', prov: '32', reg: 'Kota Bandung', dist: 'Coblong', vil: 'Dago',
      addr: 'Jl. Ir. H. Juanda No. 114', school: 'SMAN 3 Bandung', lvl: 'SMA/SMK/MA', cls: 'XII', major: 'IPS', npsn: '20219256', nisn: '0061234506',
      batch: 'batch-3', pos: 'Koordinator Wilayah Jawa Barat', bidang: 'Program dan Operasional', role: 'koordinator_wilayah',
      pStatus: 'aktif', vStatus: 'terverifikasi', guardian: 'Dedi Mulyono', gRel: 'Ayah', gPhone: '081222009006',
      docs: { pasFoto: true, kartuPelajar: true, suratSekolah: true, izinWali: true, suratKesediaan: true },
    },
    {
      id: 'pers-7', memberNo: 'DPBI-2026-0007', ref: 'DPBI/PERS/2026/0007', userId: 'usr-korwil-bali',
      name: 'I Made Arya Putra (Simulasi)', nick: 'Arya', bp: 'Denpasar', bd: '2006-09-02', gender: 'Laki-laki',
      email: 'korwil.bali@simulasi.dpbi.or.id', phone: '081236000007', prov: '51', reg: 'Kota Denpasar', dist: 'Denpasar Timur', vil: 'Sumerta',
      addr: 'Jl. Hayam Wuruk No. 72', school: 'SMAN 1 Denpasar', lvl: 'SMA/SMK/MA', cls: 'XII', major: 'IPA', npsn: '50103127', nisn: '0061234507',
      batch: 'batch-3', pos: 'Koordinator Wilayah Bali', bidang: 'Kebudayaan', role: 'koordinator_wilayah',
      pStatus: 'aktif', vStatus: 'terverifikasi', guardian: 'I Nyoman Putra', gRel: 'Ayah', gPhone: '081236009007',
      docs: { pasFoto: true, kartuPelajar: true, suratSekolah: true, izinWali: true, suratKesediaan: true },
    },
    {
      id: 'pers-8', memberNo: 'DPBI-2026-0008', ref: 'DPBI/PERS/2026/0008', userId: 'usr-duta-jabar',
      name: 'Raka Pratama (Simulasi)', nick: 'Raka', bp: 'Bogor', bd: '2009-02-11', gender: 'Laki-laki',
      email: 'duta.jabar@simulasi.dpbi.or.id', phone: '081311000008', prov: '32', reg: 'Kota Bogor', dist: 'Bogor Tengah', vil: 'Paledang',
      addr: 'Jl. Kapten Muslihat No. 31', school: 'SMAN 1 Bogor', lvl: 'SMA/SMK/MA', cls: 'XI', major: 'Bahasa & Budaya', npsn: '20220331', nisn: '0091234508',
      batch: 'batch-3', pos: 'Duta Pelajar Berbudaya Jawa Barat', bidang: 'Kebudayaan', role: 'duta',
      pStatus: 'aktif', vStatus: 'terverifikasi', guardian: 'Ratna Dewi', gRel: 'Ibu', gPhone: '081311009008',
      docs: { pasFoto: true, kartuPelajar: true, suratSekolah: true, izinWali: true, suratKesediaan: true },
    },
    {
      id: 'pers-9', memberNo: 'DPBI-2026-0009', ref: 'DPBI/PERS/2026/0009', userId: 'usr-duta-jateng',
      name: 'Sekar Arum Sari (Simulasi)', nick: 'Sekar', bp: 'Surakarta', bd: '2009-06-28', gender: 'Perempuan',
      email: 'duta.jateng@simulasi.dpbi.or.id', phone: '081326000009', prov: '33', reg: 'Kota Surakarta', dist: 'Laweyan', vil: 'Sriwedari',
      addr: 'Jl. Slamet Riyadi No. 210', school: 'SMAN 1 Surakarta', lvl: 'SMA/SMK/MA', cls: 'XI', major: 'IPA', npsn: '20327966', nisn: '0091234509',
      batch: 'batch-3', pos: 'Duta Pelajar Berbudaya Jawa Tengah', bidang: 'Pendidikan', role: 'duta',
      pStatus: 'aktif', vStatus: 'menunggu_verifikasi', guardian: 'Bambang Sutrisno', gRel: 'Ayah', gPhone: '081326009009',
      docs: { pasFoto: true, kartuPelajar: true, suratSekolah: true, izinWali: false, suratKesediaan: true },
    },
    {
      id: 'pers-10', memberNo: 'DPBI-2026-0010', ref: 'DPBI/PERS/2026/0010', userId: 'usr-alumni',
      name: 'Bima Sakti Nugroho (Simulasi)', nick: 'Bima', bp: 'Malang', bd: '2008-04-05', gender: 'Laki-laki',
      email: 'alumni.b2@simulasi.dpbi.or.id', phone: '081334000010', prov: '35', reg: 'Kota Malang', dist: 'Klojen', vil: 'Oro-oro Dowo',
      addr: 'Jl. Ijen No. 44', school: 'SMAN 3 Malang', lvl: 'SMA/SMK/MA', cls: 'XII', major: 'IPS', npsn: '20533660', nisn: '0081234510',
      batch: 'batch-2', pos: 'Alumni Duta Angkatan II', bidang: 'Kebudayaan', role: 'alumni',
      pStatus: 'alumni', vStatus: 'terverifikasi', guardian: 'Agus Nugroho', gRel: 'Ayah', gPhone: '081334009010',
      docs: { pasFoto: true, kartuPelajar: true, suratSekolah: true, izinWali: true, suratKesediaan: true },
    },
  ];

  const pStmt = db.prepare(
    `INSERT INTO personnel (
      id, member_number, reference_number, user_id, full_name, nickname, birth_place, birth_date, gender,
      email, phone, province_code, regency, district, village, postal_code, full_address,
      school_name, education_level, grade_class, major, npsn, nisn, entry_year, expected_grad_year,
      school_address, school_regency, school_province, batch_id, position_title, bidang, role_code,
      appointed_at, term_starts_at, term_ends_at, personnel_status, verification_status, verification_note,
      cultural_interests, activity_interests, org_experience, skills, guardian_name, guardian_relation, guardian_phone,
      docs_checklist_json, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '10000', ?, ?, ?, ?, ?, ?, ?, 2024, 2027, ?, ?, ?, ?, ?, ?, ?, '2026-09-15', '2026-09-15', '2027-01-15', ?, ?, NULL, 'Tari Tradisional, Sastra Daerah', 'Edukasi Pelajar, Pelestarian Bahasa Daerah', 'OSIS & Forum Pelajar', 'Public Speaking, Dokumentasi', ?, ?, ?, ?, ?, ?)`
  );

  for (const p of persList) {
    pStmt.run(
      p.id, p.memberNo, p.ref, p.userId, p.name, p.nick, p.bp, p.bd, p.gender,
      p.email, p.phone, p.prov, p.reg, p.dist, p.vil, p.addr,
      p.school, p.lvl, p.cls, p.major, p.npsn, p.nisn,
      `${p.addr} (Kampus Sekolah)`, p.reg, p.prov, p.batch, p.pos, p.bidang, p.role,
      p.pStatus, p.vStatus, p.guardian, p.gRel, p.gPhone,
      JSON.stringify(p.docs), now, now
    );
  }

  // Update province statuses & coordinators for realistic 38-province national map
  const activeProvinces = [
    ['31', 'aktif', 'usr-sekretariat', 'Fajar Ramadhan (Simulasi)', 'Pusat koordinasi nasional & perwakilan DKI Jakarta berjalan optimal.'],
    ['32', 'aktif', 'usr-korwil-jabar', 'Siti Nurhaliza Putri (Simulasi)', 'Program Gelora Aksara Sunda aktif di 8 sekolah.'],
    ['33', 'aktif', null, 'Ratri Puspita (Simulasi)', 'Pendampingan verifikasi berkas Duta Angkatan III.'],
    ['34', 'aktif', 'usr-pengurus', 'Niken Larasati (Simulasi)', 'Aktif dalam program literasi budaya Yogyakarta.'],
    ['35', 'aktif', null, 'Bagas Adi Wijaya (Simulasi)', 'Menunggu pengumpulan laporan bulanan wilayah.'],
    ['51', 'aktif', 'usr-korwil-bali', 'I Made Arya Putra (Simulasi)', 'Festival Aksara Bali siap dilaksanakan.'],
    ['12', 'aktif', null, 'M. Rizky Siregar (Simulasi)', 'Koordinasi aktif lintas sekolah Medan & Deli Serdang.'],
    ['13', 'aktif', null, 'Aulia Putri Minang (Simulasi)', 'Program edukasi adat Minangkabau berjalan.'],
    ['73', 'aktif', null, 'Andi Fikri (Simulasi)', 'Kegiatan literasi maritim pelajar aktif.'],
    ['64', 'aktif', null, 'Rizka Amelia (Simulasi)', 'Pembinaan Duta Kalimantan Timur berjalan baik.'],
    ['11', 'dalam_pengembangan', null, 'Cut Nabila (Simulasi)', 'Tahap konsolidasi tim wilayah Aceh.'],
    ['14', 'dalam_pengembangan', null, 'Hafiz Alamsyah (Simulasi)', 'Menunggu kelengkapan 2 surat rekomendasi sekolah.'],
    ['36', 'dalam_pengembangan', null, 'Dewi Anggraini (Simulasi)', 'Penjadwalan pembekalan wilayah Banten.'],
    ['52', 'dalam_pengembangan', null, 'Lalu Ahmad (Simulasi)', 'Persiapan forum budaya pelajar NTB.'],
    ['61', 'dalam_pengembangan', null, 'Stefanus Yoga (Simulasi)', 'Konsolidasi awal Kalimantan Barat.'],
    ['71', 'dalam_pengembangan', null, 'Gabriel Tumbel (Simulasi)', 'Penjajakan kemitraan sekolah di Manado.'],
    ['18', 'dalam_pembinaan', null, null, 'Membutuhkan pendampingan Koordinator baru pasca transisi.'],
    ['63', 'dalam_pembinaan', null, null, 'Perlu tindak lanjut laporan bulanan wilayah.'],
    ['81', 'dalam_pembinaan', null, null, 'Pembinaan aktif oleh Pengurus Nasional Bidang Program.'],
    ['91', 'dalam_pembinaan', null, null, 'Pembinaan awal kepengurusan wilayah Papua.'],
  ];

  const updProv = db.prepare(
    'UPDATE provinces SET status = ?, coordinator_id = ?, coordinator_name = ?, coaching_note = ? WHERE code = ?'
  );
  for (const [code, status, cid, cname, note] of activeProvinces) {
    updProv.run(status, cid, cname, note, code);
  }

  // Update active demo regencies so Kabupaten/Kota drilldown shows realistic coverage
  const activeRegenciesSeed: [string, string, string, string][] = [
    ['31.74', 'aktif', 'Fajar Ramadhan (Simulasi)', 'Pusat koordinasi Jakarta Selatan aktif.'],
    ['31.71', 'aktif', 'Ayu Lestari (Simulasi)', 'Koordinasi program pusat Jakarta Pusat.'],
    ['32.73', 'aktif', 'Siti Nurhaliza Putri (Simulasi)', 'Program aktif di 5 sekolah Kota Bandung.'],
    ['32.71', 'aktif', 'Raka Pratama (Simulasi)', 'Lokasi kegiatan Pekan Literasi Aksara Sunda.'],
    ['32.76', 'dalam_pengembangan', 'Tim Pelopor Depok', 'Penjajakan pembina OSIS Kota Depok.'],
    ['33.72', 'dalam_pengembangan', 'Sekar Arum Sari (Simulasi)', 'Persiapan simposium bahasa daerah Surakarta.'],
    ['34.71', 'aktif', 'Niken Larasati (Simulasi)', 'Aktif literasi budaya Yogyakarta.'],
    ['35.73', 'aktif', 'Bima Sakti Nugroho (Simulasi)', 'Pembinaan komunitas pelajar Kota Malang.'],
    ['51.71', 'aktif', 'I Made Arya Putra (Simulasi)', 'Pusat persiapan Festival Tenun & Sastra Bali.'],
    ['12.71', 'aktif', 'M. Rizky Siregar (Simulasi)', 'Program budaya pelajar Kota Medan.'],
    ['73.71', 'aktif', 'Andi Fikri (Simulasi)', 'Literasi maritim pelajar Kota Makassar.'],
  ];
  const updReg = db.prepare('UPDATE regencies SET status = ?, coordinator_name = ?, coaching_note = ? WHERE code = ?');
  for (const [rcode, rstat, rcoor, rnote] of activeRegenciesSeed) {
    updReg.run(rstat, rcoor, rnote, rcode);
  }

  // Organization structure (all 6 Official Pengurus Nasional Bidang + Pengawas) & delegations
  const posStmt = db.prepare(
    `INSERT INTO organization_positions (id, title, bidang, level, holder_personnel_id, holder_name, sk_number, term_starts_at, term_ends_at, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, '2026-09-15', '2027-01-15', 'aktif', ?)`
  );
  posStmt.run('pos-1', 'Penanggung Jawab Organisasi', 'Pengawasan & Perlindungan', 'Nasional', 'pers-3', 'Dr. Hendra Wijaya (Simulasi)', 'DPBI/DOC/2026/0001', now);
  posStmt.run('pos-2', 'Ketua Bidang Administrasi & Organisasi', 'Bidang Administrasi & Organisasi', 'Nasional', 'pers-5', 'Fajar Ramadhan (Simulasi)', 'DPBI/DOC/2026/0002', now);
  posStmt.run('pos-3', 'Ketua Bidang Program & Operasional', 'Bidang Program & Operasional', 'Nasional', 'pers-2', 'Ayu Lestari Kusuma (Simulasi)', 'DPBI/DOC/2026/0003', now);
  posStmt.run('pos-4', 'Ketua Bidang Pengembangan Wilayah', 'Bidang Pengembangan Wilayah', 'Nasional', null, 'Bagas Prakoso (Simulasi)', 'DPBI/DOC/2026/0004', now);
  posStmt.run('pos-5', 'Ketua Bidang Pendidikan & Kebudayaan', 'Bidang Pendidikan & Kebudayaan', 'Nasional', 'pers-4', 'Niken Larasati (Simulasi)', 'DPBI/DOC/2026/0005', now);
  posStmt.run('pos-6', 'Ketua Bidang Hubungan & Kemitraan', 'Bidang Hubungan & Kemitraan', 'Nasional', null, 'Ratna Kusumawardani (Simulasi)', 'DPBI/DOC/2026/0006', now);
  posStmt.run('pos-7', 'Ketua Bidang Media, Publikasi & Teknologi', 'Bidang Media, Publikasi & Teknologi', 'Nasional', 'pers-1', 'Raden Bagus Prasetyo (Simulasi)', 'DPBI/DOC/2026/0007', now);

  db.prepare(
    `INSERT INTO delegations (id, delegate_user_id, delegate_name, grantor_user_id, grantor_name, module, action, province_code, starts_at, ends_at, reason, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, 'aktif', ?)`
  ).run(
    'del-demo-1', 'usr-wakil', 'Ayu Lestari Kusuma (Simulasi)', 'usr-super', 'Raden Bagus Prasetyo (Simulasi)',
    'wilayah', 'manage', '2026-10-01T00:00:00Z', '2027-02-01T23:59:59Z',
    'Delegasi pengelolaan operasional 38 wilayah periode Angkatan III', now
  );

  // Handover demo
  db.prepare(
    `INSERT INTO handovers (id, reference_number, province_code, outgoing_coordinator_id, outgoing_coordinator_name, incoming_coordinator_id, incoming_coordinator_name, active_tasks_count, open_proposals_count, notes, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 3, 2, ?, 'menunggu_persetujuan', ?)`
  ).run(
    'hnd-1', 'DPBI/HND/2026/0001', '35', 'pers-10', 'Bagas Adi Wijaya (Simulasi)',
    null, 'Calon Koordinator Jawa Timur (Simulasi)',
    'Serah terima dokumen wilayah, daftar Duta aktif Jawa Timur, serta agenda kegiatan bulan berjalan.', now
  );

  // Account requests
  db.prepare(
    `INSERT INTO account_requests (id, reference_number, full_name, email, phone, province_code, batch_id, school_name, requested_by_user_id, requested_by_name, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'menunggu', ?)`
  ).run(
    'req-1', 'DPBI/AKUN/2026/0001', 'Tariq Alfarizi (Simulasi)', 'tariq.simulasi@dpbi.or.id', '081299887766',
    '32', 'batch-3', 'SMAN 5 Bandung', 'usr-korwil-jabar', 'Siti Nurhaliza Putri (Simulasi)', now
  );
  db.prepare(
    `INSERT INTO account_requests (id, reference_number, full_name, email, phone, province_code, batch_id, school_name, requested_by_user_id, requested_by_name, status, decision_note, decided_by, decided_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'disetujui', 'Berkas lengkap dan sesuai kuota wilayah Bali.', 'Fajar Ramadhan (Simulasi)', ?, ?)`
  ).run(
    'req-2', 'DPBI/AKUN/2026/0002', 'Ni Putu Ayu Lestari (Simulasi)', 'putu.simulasi@dpbi.or.id', '081236778899',
    '51', 'batch-3', 'SMAN 4 Denpasar', 'usr-korwil-bali', 'I Made Arya Putra (Simulasi)', now, now
  );

  // Seed PDF files & Proposals
  const propPdf1 = saveSeedPdf(db, 'Proposal Pekan Literasi Aksara Sunda Pelajar', 'DPBI/PROP/2026/0001', 'Lokasi: Aula SMAN 1 Bogor - Bidang Kebudayaan', 'proposal', 'usr-duta-jabar');
  const propPdf2 = saveSeedPdf(db, 'Proposal Simposium Bahasa Daerah Nusantara', 'DPBI/PROP/2026/0002', 'Lokasi: Daring Nasional - Bidang Pendidikan', 'proposal', 'usr-duta-jateng');
  const propPdf3 = saveSeedPdf(db, 'Proposal Pameran Tenun & Sastra Bali', 'DPBI/PROP/2026/0003', 'Lokasi: Taman Budaya Denpasar - Bidang Kebudayaan', 'proposal', 'usr-korwil-bali');

  const propStmt = db.prepare(
    `INSERT INTO proposals (
      id, reference_number, version, title, applicant_personnel_id, applicant_name, province_code, batch_id,
      bidang, category, risk_level, uses_dpbi_identity, external_permit_needed, assigned_approver_role,
      objective, target_audience, event_date, event_time, location, pic_name, estimated_participants,
      activity_mode, pdf_file_id, pdf_file_name, status, decision_note, decided_by, decided_at, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );

  propStmt.run(
    'prop-1', 'DPBI/PROP/2026/0001', 1, 'Pekan Literasi Aksara Sunda Pelajar Jawa Barat', 'pers-8', 'Raka Pratama (Simulasi)',
    '32', 'batch-3', 'Kebudayaan', 'Lokakarya / Literasi Pelajar', 'sedang', 1, 0, 'pengurus_nasional',
    'Mengenalkan aksara Sunda dan manuskrip lokal kepada 80 pelajar SMA di Kota Bogor.', 'Pelajar SMA/SMK Kota Bogor',
    '2026-11-28', '09:00 - 14:00 WIB', 'Aula SMAN 1 Bogor', 'Raka Pratama (Simulasi)', 80, 'luring',
    propPdf1.fileId, propPdf1.fileName, 'disetujui', 'Disetujui sesuai program kerja Bidang Kebudayaan. Pastikan 2 pendamping dewasa hadir.', 'Niken Larasati (Simulasi)', now, now, now
  );
  propStmt.run(
    'prop-2', 'DPBI/PROP/2026/0002', 1, 'Simposium Daring Bahasa Daerah Nusantara', 'pers-9', 'Sekar Arum Sari (Simulasi)',
    '33', 'batch-3', 'Pendidikan', 'Seminar Daring', 'rendah', 1, 0, 'pengurus_nasional',
    'Diskusi interaktif pelestarian bahasa ibu di sekolah menengah.', 'Pelajar lintas provinsi',
    '2026-12-06', '13:00 - 15:30 WIB', 'Platform Konferensi Video Daring', 'Sekar Arum Sari (Simulasi)', 150, 'daring',
    propPdf2.fileId, propPdf2.fileName, 'menunggu_persetujuan_nasional', null, null, null, now, now
  );
  propStmt.run(
    'prop-3', 'DPBI/PROP/2026/0003', 2, 'Festival Tenun & Sastra Pelajar Bali', 'pers-7', 'I Made Arya Putra (Simulasi)',
    '51', 'batch-3', 'Kebudayaan', 'Festival / Pameran Budaya', 'tinggi', 1, 1, 'pengurus_nasional',
    'Pameran karya kriya tenun pelajar dan pembacaan puisi Bali.', 'Pelajar & Masyarakat Umum',
    '2026-12-14', '08:30 - 16:00 WITA', 'Taman Budaya Art Center Denpasar', 'I Made Arya Putra (Simulasi)', 200, 'luring',
    propPdf3.fileId, propPdf3.fileName, 'perlu_revisi', 'Mohon lengkapi lampiran surat izin penggunaan gedung dan daftar 3 pendamping dewasa.', 'Niken Larasati (Simulasi)', now, now, now
  );

  // Proposal version history
  db.prepare(
    `INSERT INTO proposal_versions (id, proposal_id, version, pdf_file_id, pdf_file_name, change_note, uploaded_by, created_at)
     VALUES (?, ?, 1, ?, ?, 'Pengajuan awal dokumen proposal PDF', 'Raka Pratama (Simulasi)', ?)`
  ).run('pv-1', 'prop-1', propPdf1.fileId, propPdf1.fileName, now);
  db.prepare(
    `INSERT INTO proposal_versions (id, proposal_id, version, pdf_file_id, pdf_file_name, change_note, uploaded_by, created_at)
     VALUES (?, ?, 1, ?, ?, 'Dokumen awal sebelum revisi', 'I Made Arya Putra (Simulasi)', ?)`
  ).run('pv-2', 'prop-3', propPdf3.fileId, propPdf3.fileName, now);
  db.prepare(
    `INSERT INTO proposal_versions (id, proposal_id, version, pdf_file_id, pdf_file_name, change_note, uploaded_by, created_at)
     VALUES (?, ?, 2, ?, ?, 'Pembaruan estimasi peserta dan rincian keamanan', 'I Made Arya Putra (Simulasi)', ?)`
  ).run('pv-3', 'prop-3', propPdf3.fileId, propPdf3.fileName, now);

  // LKL Reports (Luring & Daring)
  const lklPdf1 = saveSeedPdf(db, 'LKL Klinik Aksara Sunda Tahap 1', 'DPBI/LKL/2026/0001', 'Jumlah Peserta: 64 Pelajar - Lokasi: Kota Bogor', 'lkl', 'usr-duta-jabar');
  const lklPdf2 = saveSeedPdf(db, 'LKL Webinar Budaya Tutur Jawa Tengah', 'DPBI/LKL/2026/0002', 'Kegiatan Daring - Jumlah Peserta: 112 Pelajar', 'lkl', 'usr-duta-jateng');

  const lklStmt = db.prepare(
    `INSERT INTO lkl_reports (
      id, reference_number, version, activity_name, proposal_id, proposal_ref, submitter_personnel_id, submitter_name,
      province_code, regency, district, village, venue_name, venue_address, event_date, start_time, end_time,
      category, activity_mode, platform_name, platform_link, pic_name, participant_count, summary, outcomes,
      obstacles, follow_up, pdf_file_id, pdf_file_name, photo_file_ids_json, status, review_note, reviewed_by, reviewed_at, created_at
    ) VALUES (?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', ?, ?, ?, ?, ?)`
  );

  lklStmt.run(
    'lkl-1', 'DPBI/LKL/2026/0001', 'Klinik Aksara Sunda Tahap 1 — SMAN 1 Bogor', 'prop-1', 'DPBI/PROP/2026/0001',
    'pers-8', 'Raka Pratama (Simulasi)', '32', 'Kota Bogor', 'Bogor Tengah', 'Paledang', 'Aula SMAN 1 Bogor',
    'Jl. Ir. H. Juanda No. 16, Bogor', '2026-11-10', '09:00', '12:30', 'Lokakarya Budaya', 'luring', null, null,
    'Raka Pratama (Simulasi)', 64,
    'Pelatihan menulis dan membaca aksara Sunda bersama komunitas literasi sekolah dengan pendampingan 2 guru pembina.',
    '85% peserta mampu menyalin 1 paragraf aksara Sunda dan terbentuk kelompok belajar aksara di sekolah.',
    'Keterbatasan proyektor di ruang kedua teratasi dengan pembagian lembar kerja cetak.',
    'Lanjutan sesi praktik digitalisasi font aksara pada pekan berikutnya.',
    lklPdf1.fileId, lklPdf1.fileName, 'diterima', 'Dokumentasi lengkap dan sesuai SOP kegiatan luring.', 'Siti Nurhaliza Putri (Simulasi)', now, now
  );
  lklStmt.run(
    'lkl-2', 'DPBI/LKL/2026/0002', 'Webinar Budaya Tutur Pelajar Jawa Tengah', null, null,
    'pers-9', 'Sekar Arum Sari (Simulasi)', '33', '', '', '', '', '', '2026-11-12', '15:30', '17:00',
    'Edukasi Daring', 'daring', 'Zoom Meeting Resmi DPBI', 'https://meeting.dpbi.or.id/tutur-jateng',
    'Sekar Arum Sari (Simulasi)', 112,
    'Sesi bincang daring mengenai pelestarian tembang dan cerita rakyat Jawa Tengah di kalangan siswa SMA.',
    '112 peserta dari 14 kabupaten/kota di Jawa Tengah hadir aktif dan mengumpulkan 28 karya ringkas cerita rakyat.',
    'Sebagian peserta mengalami kendala jaringan ringan di awal sesi.',
    'Kompilasi naskah cerita rakyat akan diterbitkan di repositori materi pembekalan.',
    lklPdf2.fileId, lklPdf2.fileName, 'menunggu_pemeriksaan', null, null, null, now
  );

  // Coordinator reports
  const lkwPdf1 = saveSeedPdf(db, 'Laporan Bulanan Koordinator Jawa Barat Oktober 2026', 'DPBI/LKW/2026/0001', 'Provinsi Jawa Barat - Status Operasional Aktif', 'laporan_koordinator', 'usr-korwil-jabar');
  db.prepare(
    `INSERT INTO coordinator_reports (id, reference_number, report_type, province_code, batch_id, coordinator_id, coordinator_name, period_label, personnel_condition, activities_summary, lkl_recap_count, obstacles, coaching_needs, follow_up_plan, pdf_file_id, pdf_file_name, status, created_at)
     VALUES (?, ?, 'bulanan', '32', 'batch-3', 'usr-korwil-jabar', 'Siti Nurhaliza Putri (Simulasi)', 'Oktober 2026', ?, ?, 4, ?, ?, ?, ?, ?, 'diterima', ?)`
  ).run(
    'lkw-1', 'DPBI/LKW/2026/0001',
    'Seluruh 12 Duta Jawa Barat aktif dan sehat; 1 calon Duta sedang proses verifikasi akun.',
    'Terlaksana 4 kegiatan literasi budaya tingkat kota/kabupaten dengan total 260 peserta pelajar.',
    'Penyelarasan jadwal kegiatan dengan ujian tengah semester di beberapa sekolah.',
    'Dukungan template surat izin sekolah untuk kegiatan bulan November.',
    'Pemantauan LKL Pekan Literasi Aksara Sunda dan verifikasi profil berkas.',
    lkwPdf1.fileId, lkwPdf1.fileName, now
  );

  // Tasks
  const tStmt = db.prepare(
    `INSERT INTO tasks (id, reference_number, title, description, priority, status, deadline, province_code, batch_id, assignee_id, assignee_name, creator_id, creator_name, checklist_json, is_template, recurrence, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'batch-3', ?, ?, 'usr-sekretariat', 'Fajar Ramadhan (Simulasi)', ?, 0, ?, ?)`
  );
  tStmt.run('tgs-1', 'DPBI/TGS/2026/0001', 'Verifikasi Surat Izin Wali Duta Jawa Tengah', 'Periksa dan lengkapi unggahan surat izin orang tua/wali pada profil Sekar Arum Sari.', 'tinggi', 'perlu_perhatian', '2026-11-20', '33', 'usr-duta-jateng', 'Sekar Arum Sari (Simulasi)', JSON.stringify([{ id: 'c1', text: 'Unduh format surat izin wali', done: true }, { id: 'c2', text: 'Unggah PDF bertanda tangan', done: false }]), 'tidak', now);
  tStmt.run('tgs-2', 'DPBI/TGS/2026/0002', 'Kirim Laporan Bulanan Wilayah November 2026', 'Susun rekapitulasi kegiatan, kondisi personel, dan LKL sebelum tanggal 5 bulan berikutnya.', 'tinggi', 'dikerjakan', '2026-12-05', '32', 'usr-korwil-jabar', 'Siti Nurhaliza Putri (Simulasi)', JSON.stringify([{ id: 'c1', text: 'Rekap LKL bulan berjalan', done: true }, { id: 'c2', text: 'Unggah PDF resmi laporan', done: false }]), 'bulanan', now);
  tStmt.run('tgs-3', 'DPBI/TGS/2026/0003', 'Tinjau Revisi Proposal Festival Tenun Bali', 'Pastikan lampiran izin lokasi dan daftar 3 pendamping dewasa telah diperbarui.', 'sedang', 'menunggu', '2026-11-25', '51', 'usr-pengurus', 'Niken Larasati (Simulasi)', JSON.stringify([{ id: 'c1', text: 'Periksa aspek safeguarding U18', done: true }]), 'tidak', now);
  tStmt.run('tgs-4', 'DPBI/TGS/2026/0004', 'Finalisasi LKL Pekan Literasi Aksara Sunda', 'Lampirkan foto dokumentasi dan daftar hadir kegiatan luring di SMAN 1 Bogor.', 'sedang', 'selesai', '2026-11-15', '32', 'usr-duta-jabar', 'Raka Pratama (Simulasi)', JSON.stringify([{ id: 'c1', text: 'Unggah PDF LKL', done: true }, { id: 'c2', text: 'Unggah foto dokumentasi', done: true }]), 'tidak', now);

  // Documents & SOP Library
  const sopPdf = saveSeedPdf(db, 'SOP Perlindungan Peserta Pelajar & Standar Pendampingan', 'DPBI/DOC/2026/0001', 'Standar Operasional Prosedur Perlindungan Anak dan Keselamatan Kegiatan DPBI v2.1', 'dokumen', 'usr-pj');
  const skPdf = saveSeedPdf(db, 'SK Penetapan Duta & Koordinator Angkatan III', 'DPBI/DOC/2026/0002', 'Surat Keputusan Penetapan Personel Angkatan III Masa Tugas 4 Bulan', 'dokumen', 'usr-sekretariat');
  const modPdf = saveSeedPdf(db, 'Modul Pembekalan Kepemimpinan Budaya Pelajar', 'DPBI/DOC/2026/0003', 'Materi Wajib Pembekalan Duta Angkatan III - Sekretariat Nasional', 'dokumen', 'usr-pengurus');

  const dStmt = db.prepare(
    `INSERT INTO documents (id, document_number, title, category, owner_name, issuer_name, issued_date, status, version, access_level, file_id, file_name, file_size_bytes, notes, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'berlaku', ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  dStmt.run('doc-1', 'DPBI/DOC/2026/0001', 'SOP Perlindungan Peserta Pelajar & Keselamatan Kegiatan', 'SOP', 'Bidang Pengawasan & Perlindungan', 'Penanggung Jawab Organisasi', '2026-09-01', '2.1', 'internal_semua', sopPdf.fileId, sopPdf.fileName, sopPdf.sizeBytes, 'Kebijakan internal minimal 2 pendamping dewasa untuk kegiatan luring peserta di bawah 18 tahun.', null, now);
  dStmt.run('doc-2', 'DPBI/DOC/2026/0002', 'SK Penetapan Pengurus, Koordinator, dan Duta Angkatan III', 'SK', 'Sekretariat Nasional', 'Ketua Yayasan & Super Admin', '2026-09-15', '1.0', 'internal_semua', skPdf.fileId, skPdf.fileName, skPdf.sizeBytes, 'Berlaku selama masa tugas 4 bulan hingga 15 Januari 2027.', '2027-01-15', now);
  dStmt.run('doc-3', 'DPBI/DOC/2026/0003', 'Modul Pembekalan: Tata Kelola & Pelaporan LKL Berbasis Bukti', 'Materi Pembekalan', 'Bidang Kebudayaan', 'Pengurus Nasional', '2026-09-10', '1.2', 'internal_semua', modPdf.fileId, modPdf.fileName, modPdf.sizeBytes, 'Panduan penyusunan proposal PDF dan LKL lapangan.', null, now);

  // Announcements (2 public approved announcements + 1 internal notice)
  const annStmt = db.prepare(
    `INSERT INTO announcements (id, title, body, scope, province_code, batch_id, priority, author_name, published_at, status, is_public)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'terbit', ?)`
  );
  annStmt.run('ann-1', 'Pembukaan Pemutakhiran Data Wilayah 38 Provinsi & Kabupaten/Kota', 'Koordinator Wilayah di 38 provinsi telah memulai pendataan keterwakilan Kabupaten/Kota serta dokumentasi kegiatan literasi budaya Angkatan III.', 'nasional', null, 'batch-3', 'penting', 'Fajar Ramadhan (Simulasi)', now, 1);
  annStmt.run('ann-2', 'Standar Perlindungan Peserta Pelajar & Pendampingan Kegiatan', 'Seluruh kegiatan luring resmi DPBI menerapkan rasio pendamping dewasa dan persetujuan orang tua/wali sebagai komitmen tata kelola pelajar berbudaya.', 'nasional', null, 'batch-3', 'normal', 'Dr. Hendra Wijaya (Simulasi)', now, 1);
  annStmt.run('ann-3', 'Batas Waktu Pengiriman Laporan Bulanan Wilayah (Internal)', 'Mohon seluruh Koordinator Wilayah mengirimkan Laporan Bulanan beserta rekap LKL paling lambat tanggal 5 setiap bulan pukul 23:59 WIB.', 'nasional', null, 'batch-3', 'penting', 'Fajar Ramadhan (Simulasi)', now, 0);

  // Calendar events
  const calStmt = db.prepare(
    `INSERT INTO calendar_events (id, title, category, start_at, end_at, province_code, batch_id, related_ref, location, description)
     VALUES (?, ?, ?, ?, ?, ?, 'batch-3', ?, ?, ?)`
  );
  calStmt.run('cal-1', 'Rapat Koordinasi Nasional Tengah Periode Angkatan III', 'Rapat Nasional', '2026-11-22T19:00:00+07:00', '2026-11-22T21:00:00+07:00', null, 'DPBI/DOC/2026/0002', 'Daring Nasional', 'Evaluasi capaian 38 provinsi dan kesiapan program bulan Desember.');
  calStmt.run('cal-2', 'Pekan Literasi Aksara Sunda Pelajar Jawa Barat', 'Kegiatan Wilayah', '2026-11-28T09:00:00+07:00', '2026-11-28T14:00:00+07:00', '32', 'DPBI/PROP/2026/0001', 'Aula SMAN 1 Bogor', 'Kegiatan luring disetujui dengan 2 pendamping dewasa.');
  calStmt.run('cal-3', 'Tenggat Laporan Bulanan Koordinator Wilayah', 'Tenggat Laporan', '2026-12-05T23:59:00+07:00', '2026-12-05T23:59:00+07:00', null, 'DPBI/TGS/2026/0002', 'Portal SATU DPBI', 'Batas pengumpulan rutin laporan bulanan koordinator.');
  calStmt.run('cal-4', 'Penutupan Masa Tugas Angkatan III (4 Bulan)', 'Penutupan Batch', '2027-01-15T17:00:00+07:00', '2027-01-15T17:00:00+07:00', null, null, 'Nasional', 'Peralihan status ke Alumni dengan jendela akses arsip 30 hari.');

  // Safeguarding
  db.prepare(
    `INSERT INTO risk_assessments (id, proposal_id, activity_title, province_code, participant_under_18, adult_chaperone_count, environment_notes, transport_plan, emergency_plan, emergency_contact, risk_level, status, submitted_by, created_at)
     VALUES (?, 'prop-1', 'Pekan Literasi Aksara Sunda Pelajar Jawa Barat', '32', 1, 2, ?, ?, ?, ?, 'sedang', 'disetujui', 'Raka Pratama (Simulasi)', ?)`
  ).run(
    'rsk-1',
    'Ruang aula sekolah tertutup dengan ventilasi baik dan akses P3K.',
    'Peserta diantar langsung oleh orang tua/wali atau guru pendamping sekolah.',
    'Titik kumpul halaman utama sekolah, koordinasi UKS dan Puskesmas Bogor Tengah.',
    'Pembina OSIS SMAN 1 Bogor (0812-0000-1122)', now
  );

  db.prepare(
    `INSERT INTO consent_records (id, personnel_id, personnel_name, activity_title, consent_participation, consent_guardian, consent_documentation, consent_publication, recorded_at)
     VALUES (?, 'pers-8', 'Raka Pratama (Simulasi)', 'Pekan Literasi Aksara Sunda Pelajar', 1, 1, 1, 1, ?)`
  ).run('cns-1', now);
  db.prepare(
    `INSERT INTO consent_records (id, personnel_id, personnel_name, activity_title, consent_participation, consent_guardian, consent_documentation, consent_publication, recorded_at)
     VALUES (?, 'pers-9', 'Sekar Arum Sari (Simulasi)', 'Simposium Daring Bahasa Daerah Nusantara', 1, 1, 1, 0, ?)`
  ).run('cns-2', now);

  db.prepare(
    `INSERT INTO incidents (id, reference_number, occurred_at, location, province_code, category, urgency, chronology, initial_action, escalated_to, status, reported_by_user_id, created_at)
     VALUES (?, 'DPBI/INS/2026/0001', '2026-11-10T11:15:00+07:00', 'Aula SMAN 1 Bogor', '32', 'Kesehatan Ringan Peserta', 'rendah', ?, ?, 'Penanggung Jawab Organisasi', 'selesai', 'usr-korwil-jabar', ?)`
  ).run(
    'inc-1',
    'Salah satu peserta mengalami kelelahan ringan saat sesi siang dan langsung diarahkan beristirahat di ruang UKS didampingi pembina.',
    'Pemberian air minum, istirahat di UKS 20 menit, dan pemberitahuan kepada orang tua.', now
  );

  db.prepare(
    `INSERT INTO whistleblowing_reports (id, reference_number, reporter_mode, category, chronology, assigned_handler_role, conflict_rerouted, status, follow_up_note, created_at)
     VALUES (?, 'DPBI/ADU/2026/0001', 'rahasia', 'Tata Kelola Administrasi', ?, 'penanggung_jawab', 0, 'ditinjau', 'Sedang dilakukan klarifikasi tertutup oleh Penanggung Jawab Organisasi.', ?)`
  ).run(
    'adu-1',
    'Laporan simulasi terkait keterlambatan penerbitan surat rekomendasi wilayah oleh salah satu tim administrasi lokal.', now
  );

  // Evaluations
  db.prepare(
    `INSERT INTO evaluations (id, personnel_id, personnel_name, role_code, province_code, batch_id, task_completion_score, report_timeliness_score, report_quality_score, coordination_score, total_score, evaluator_name, coaching_recommendation, status, created_at)
     VALUES (?, 'pers-6', 'Siti Nurhaliza Putri (Simulasi)', 'koordinator_wilayah', '32', 'batch-3', 92, 95, 90, 94, 92.6, 'Niken Larasati (Simulasi)', 'Kinerja sangat baik. Pertahankan ketepatan waktu laporan dan dampingi Duta baru.', 'final', ?)`
  ).run('ev-1', now);
  db.prepare(
    `INSERT INTO evaluations (id, personnel_id, personnel_name, role_code, province_code, batch_id, task_completion_score, report_timeliness_score, report_quality_score, coordination_score, total_score, evaluator_name, coaching_recommendation, status, created_at)
     VALUES (?, 'pers-8', 'Raka Pratama (Simulasi)', 'duta', '32', 'batch-3', 90, 88, 92, 89, 89.8, 'Siti Nurhaliza Putri (Simulasi)', 'Dokumentasi LKL sangat rapi. Tingkatkan koordinasi lintas sekolah pada bulan Desember.', 'final', ?)`
  ).run('ev-2', now);

  // Location verifications & exception
  db.prepare(
    `INSERT INTO location_verifications (id, user_id, user_name, province_code, action_type, latitude, longitude, matched, verification_mode, reason, created_at)
     VALUES (?, 'usr-korwil-jabar', 'Siti Nurhaliza Putri (Simulasi)', '32', 'review_lkl', -6.9175, 107.6191, 1, 'gps_browser', 'Koordinat terkonfirmasi berada dalam cakupan wilayah Jawa Barat.', ?)`
  ).run('loc-1', now);

  // Notifications
  const nStmt = db.prepare(
    `INSERT INTO notifications (id, user_id, title, message, category, target_path, is_read, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 0, ?)`
  );
  nStmt.run('not-1', 'usr-super', '1 Permintaan Akun Duta Menunggu Persetujuan', 'DPBI/AKUN/2026/0001 diajukan oleh Koordinator Jawa Barat.', 'akun', '/personalia', now);
  nStmt.run('not-2', 'usr-pengurus', 'Proposal Menunggu Keputusan Nasional', 'DPBI/PROP/2026/0002 (Simposium Daring Bahasa Daerah) siap ditinjau.', 'proposal', '/proposal', now);
  nStmt.run('not-3', 'usr-duta-jabar', 'Proposal Disetujui', 'Proposal DPBI/PROP/2026/0001 telah disetujui oleh Pengurus Nasional.', 'proposal', '/proposal', now);
  nStmt.run('not-4', 'usr-alumni', 'Pengingat Masa Akses Arsip Alumni 30 Hari', 'Anda memiliki sisa 18 hari untuk mengekspor sertifikat dan arsip pribadi.', 'alumni', '/arsip', now);

  // Audit log & Timeline
  db.prepare(
    `INSERT INTO audit_logs (id, actor_user_id, actor_name, actor_role, action, target_type, target_id, outcome, context_note, created_at)
     VALUES (?, 'usr-pengurus', 'Niken Larasati (Simulasi)', 'pengurus_nasional', 'APPROVE_PROPOSAL', 'proposal', 'DPBI/PROP/2026/0001', 'berhasil', 'Persetujuan bidang kebudayaan dengan syarat 2 pendamping dewasa.', ?)`
  ).run('aud-1', now);
  db.prepare(
    `INSERT INTO audit_logs (id, actor_user_id, actor_name, actor_role, action, target_type, target_id, outcome, context_note, created_at)
     VALUES (?, 'usr-korwil-jabar', 'Siti Nurhaliza Putri (Simulasi)', 'koordinator_wilayah', 'VERIFY_LKL', 'lkl', 'DPBI/LKL/2026/0001', 'berhasil', 'LKL luring diverifikasi dengan konfirmasi lokasi wilayah Jawa Barat.', ?)`
  ).run('aud-2', now);

  const tlStmt = db.prepare(
    `INSERT INTO activity_timeline (id, category, title, description, province_code, batch_id, actor_name, related_path, created_at)
     VALUES (?, ?, ?, ?, ?, 'batch-3', ?, ?, ?)`
  );
  tlStmt.run('tl-1', 'Proposal', 'Proposal DPBI/PROP/2026/0001 Disetujui', 'Pekan Literasi Aksara Sunda Pelajar Jawa Barat memperoleh persetujuan nasional.', '32', 'Niken Larasati (Simulasi)', '/proposal', now);
  tlStmt.run('tl-2', 'LKL', 'LKL DPBI/LKL/2026/0001 Diterima', 'Klinik Aksara Sunda Tahap 1 di SMAN 1 Bogor diterima dengan 64 peserta pelajar.', '32', 'Siti Nurhaliza Putri (Simulasi)', '/laporan-kegiatan', now);
  tlStmt.run('tl-3', 'Dokumen', 'SOP Perlindungan Peserta v2.1 Diterbitkan', 'Pembaruan standar pendampingan peserta di bawah 18 tahun berlaku nasional.', null, 'Dr. Hendra Wijaya (Simulasi)', '/dokumen', now);

  // Backfill file_access_grants for seeded files
  db.prepare(
    `INSERT OR IGNORE INTO file_access_grants (id, file_id, user_id, province_code, module, created_at)
     SELECT 'fg-' || id, id, uploaded_by, NULL, module, created_at FROM stored_files`
  ).run();

  seedOrgHierarchyPositions(db, now);
  db.prepare("UPDATE proposals SET program_id = 'prog-btc' WHERE id = 'prop-1'").run();
  db.prepare("UPDATE proposals SET program_id = 'prog-bms' WHERE id = 'prop-2'").run();
  db.prepare("UPDATE proposals SET program_id = 'prog-sw' WHERE id = 'prop-3'").run();
  db.prepare("UPDATE lkl_reports SET program_id = 'prog-btc' WHERE id = 'lkl-1'").run();
  db.prepare("UPDATE lkl_reports SET program_id = 'prog-bms' WHERE id = 'lkl-2'").run();
  db.prepare("UPDATE tasks SET program_id = 'prog-btc' WHERE id = 'tgs-4'").run();
  seedDefaultEmailTemplates(db, now);
  bridgeLegacyDocuments(db, now);
  seedDemoOfficialDocumentsSync(db, now);
  syncSeededRegionalChapters(db, now);
}

function syncSeededRegionalChapters(db: DatabaseSync, now: string) {
  const existingProvs = db
    .prepare('SELECT code, name, island, status, coordinator_id, coordinator_name, coaching_note FROM provinces ORDER BY code ASC')
    .all() as Array<{
    code: string;
    name: string;
    island: string;
    status: string;
    coordinator_id: string | null;
    coordinator_name: string | null;
    coaching_note: string | null;
  }>;
  const ins = db.prepare(
    `INSERT OR IGNORE INTO regional_chapters
     (province_code, slug, province_name, island, status, term_label, coordinator_personnel_id, coordinator_name, formation_note, published_members_count, updated_at)
     VALUES (?, ?, ?, ?, ?, '2026–2027', ?, ?, ?, 0, ?)`
  );
  for (const prv of existingProvs) {
    const slug =
      prv.name
        .toLowerCase()
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 80) || `provinsi-${prv.code}`;
    const hasOfficialCoord = prv.status === 'aktif' && Boolean(String(prv.coordinator_name || '').trim());
    const chapterStatus = hasOfficialCoord ? 'aktif' : 'belum_terbentuk';
    ins.run(
      prv.code,
      slug,
      prv.name,
      prv.island,
      chapterStatus,
      hasOfficialCoord ? prv.coordinator_id : null,
      hasOfficialCoord ? prv.coordinator_name : null,
      prv.coaching_note || '',
      now
    );
  }
}

function seedFlagshipPrograms(db: DatabaseSync, now: string) {
  const stmt = db.prepare(
    `INSERT OR IGNORE INTO flagship_programs
     (id, slug, name, tagline, description, objectives, bidang, lead_name, status, target_provinces, target_participants, period_label, is_public, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`
  );
  stmt.run(
    'prog-btc',
    'behind-the-culture',
    'Behind The Culture',
    'Eksplorasi Riset, Narasi, dan Dokumentasi Warisan Budaya Pelajar Nusantara',
    'Program unggulan dokumentasi dan literasi riset budaya daerah berbasis karya tulis, arsip lisan, dan pameran pelajar lintas provinsi.',
    'Menghasilkan dokumentasi terverifikasi atas aksara, sastra lisan, seni kriya, dan tradisi lokal di 38 provinsi dengan keterlibatan aktif Duta Pelajar.',
    'Bidang Pendidikan & Kebudayaan',
    'Niken Larasati',
    'aktif',
    38,
    2500,
    '2026–2027',
    now
  );
  stmt.run(
    'prog-sw',
    'sedapnya-warisanku',
    'Sedapnya Warisanku',
    'Pelestarian Gastronomi Tradisional & Kuliner Warisan Nusantara di Kalangan Pelajar',
    'Program eksplorasi sejarah pangan lokal, resep warisan keluarga, dan festival edukasi gastronomi tradisional oleh Duta Pelajar Berbudaya.',
    'Mendokumentasikan kekayaan kuliner daerah, nilai filosofi bahan pangan Nusantara, dan menggelar lokakarya edukatif di sekolah maupun komunitas.',
    'Bidang Program & Operasional',
    'Ayu Lestari Kusuma',
    'aktif',
    38,
    1800,
    '2026–2027',
    now
  );
  stmt.run(
    'prog-bms',
    'budaya-masuk-sekolah',
    'Budaya Masuk Sekolah',
    'Gerakan Ekosistem Budaya Nusantara & Literasi Karakter di Satuan Pendidikan',
    'Program kolaborasi Duta Pelajar bersama OSIS, guru pembina, dan satuan pendidikan untuk menghadirkan ruang ekspresi budaya di lingkungan sekolah.',
    'Menjangkau sekolah menengah di seluruh Indonesia melalui simposium, klinik aksara/bahasa daerah, dan kelas literasi budaya terstruktur.',
    'Bidang Hubungan & Kemitraan',
    'Fajar Ramadhan',
    'aktif',
    38,
    4000,
    '2026–2027',
    now
  );
}

function seedOrgHierarchyPositions(db: DatabaseSync, now: string) {
  const updExisting = db.prepare(
    `UPDATE organization_positions
     SET parent_id = COALESCE(parent_id, ?), category = ?, sort_order = ?, role_binding = ?
     WHERE id = ?`
  );
  updExisting.run('pos-root-pembina', 'Pengawasan & Perlindungan', 3, 'penanggung_jawab', 'pos-1');
  updExisting.run('pos-pimpinan-sekretariat', 'Bidang Nasional', 11, 'sekretariat_nasional', 'pos-2');
  updExisting.run('pos-pimpinan-wakil', 'Bidang Nasional', 12, 'wakil_super_admin', 'pos-3');
  updExisting.run('pos-pimpinan-wakil', 'Bidang Nasional', 13, 'pengurus_nasional', 'pos-4');
  updExisting.run('pos-pimpinan-wakil', 'Bidang Nasional', 14, 'pengurus_nasional', 'pos-5');
  updExisting.run('pos-pimpinan-wakil', 'Bidang Nasional', 15, 'pengurus_nasional', 'pos-6');
  updExisting.run('pos-pimpinan-super', 'Bidang Nasional', 16, 'super_admin', 'pos-7');

  const ins = db.prepare(
    `INSERT OR IGNORE INTO organization_positions
     (id, title, bidang, level, holder_personnel_id, holder_name, sk_number, term_starts_at, term_ends_at, status, parent_id, category, sort_order, is_vacant, role_binding, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, '2026-09-15', '2027-01-15', 'aktif', ?, ?, ?, ?, ?, ?)`
  );
  ins.run('pos-root-pembina', 'Dewan Pembina Nasional (Naungan Yayasan)', 'Tata Kelola & Pembinaan Yayasan', 'Pembina', null, 'Dewan Pembina Yayasan', 'DPBI/DOC/2026/0000', null, 'Pembina', 1, 0, 'penanggung_jawab', now);
  db.prepare("UPDATE organization_positions SET governance_layer = 'yayasan_pembina' WHERE id = 'pos-root-pembina'").run();
  ins.run('pos-pimpinan-super', 'Pimpinan Sistem & Tata Kelola (Super Admin)', 'Tata Kelola Nasional', 'Pimpinan Nasional', 'pers-1', 'Raden Bagus Prasetyo (Simulasi)', 'DPBI/DOC/2026/0007', 'pos-root-pembina', 'Pimpinan Nasional', 2, 0, 'super_admin', now);
  ins.run('pos-pimpinan-wakil', 'Wakil Pimpinan Operasional (Wakil Super Admin)', 'Koordinasi Wilayah & Sistem', 'Pimpinan Nasional', 'pers-2', 'Ayu Lestari Kusuma (Simulasi)', 'DPBI/DOC/2026/0003', 'pos-pimpinan-super', 'Pimpinan Nasional', 4, 0, 'wakil_super_admin', now);
  ins.run('pos-pimpinan-sekretariat', 'Sekretariat Nasional DPBI', 'Bidang Administrasi & Organisasi', 'Sekretariat', 'pers-5', 'Fajar Ramadhan (Simulasi)', 'DPBI/DOC/2026/0002', 'pos-pimpinan-super', 'Sekretariat', 5, 0, 'sekretariat_nasional', now);
  ins.run('pos-korwil-jabar', 'Koordinator Wilayah Jawa Barat', 'Bidang Pengembangan Wilayah', 'Wilayah', 'pers-6', 'Siti Nurhaliza Putri (Simulasi)', 'DPBI/DOC/2026/0011', 'pos-4', 'Koordinator Wilayah', 21, 0, 'koordinator_wilayah', now);
  ins.run('pos-korwil-bali', 'Koordinator Wilayah Bali', 'Bidang Pengembangan Wilayah', 'Wilayah', 'pers-7', 'I Made Arya Putra (Simulasi)', 'DPBI/DOC/2026/0012', 'pos-4', 'Koordinator Wilayah', 22, 0, 'koordinator_wilayah', now);
  ins.run('pos-vacant-kaltim', 'Koordinator Wilayah Kalimantan Timur', 'Bidang Pengembangan Wilayah', 'Wilayah', null, null, null, 'pos-4', 'Koordinator Wilayah', 23, 1, 'koordinator_wilayah', now);
  ins.run('pos-vacant-sekbid', 'Sekretaris Bidang Media, Publikasi & Teknologi', 'Bidang Media, Publikasi & Teknologi', 'Bidang', null, null, null, 'pos-7', 'Tim Bidang', 24, 1, 'pengurus_nasional', now);
}

function wrapOfficialEmailHtml(heading: string, bodyParagraphs: string): string {
  const appUrl = (process.env.APP_URL || 'https://satu.dutapelajarberbudaya.web.id').replace(/\/$/, '');
  const logoSatuUrl = `${appUrl}/assets/aistudio/icon-utama_7bb14cc7.png`;
  const logoDpbiUrl = `${appUrl}/assets/aistudio/logotp_bf31c116.png`;
  const year = new Date().getFullYear();
  const paragraphs = bodyParagraphs
    .split('\n\n')
    .map((p) => p.trim())
    .filter(Boolean);
  const firstParagraph = paragraphs[0]
    ? `<p style="margin:0 0 12px 0;line-height:1.65;color:#334155;font-size:14px;">${paragraphs[0].replace(/\n/g, '<br/>')}</p>`
    : '';
  const remainingHtml = paragraphs
    .slice(1)
    .map((p) => `<p style="margin:0 0 14px 0;line-height:1.65;color:#334155;font-size:14px;">${p.replace(/\n/g, '<br/>')}</p>`)
    .join('');

  return `<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1.0" />
  <title>${heading}</title>
</head>
<body style="margin:0;padding:24px 12px;background-color:#F1F5F9;font-family:'Segoe UI',Inter,Arial,sans-serif;color:#1E293B;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;mso-hide:all;">${heading} — Informasi resmi SATU DPBI.</div>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:600px;margin:0 auto;background-color:#F8FAFC;border:1px solid #E2E8F0;border-radius:16px;overflow:hidden;">
    <tr>
      <td style="background-color:#0F172A;color:#FFFFFF;padding:22px 24px 18px 24px;">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
          <tr>
            <td style="vertical-align:middle;padding-bottom:16px;">
              <table role="presentation" cellspacing="0" cellpadding="0" border="0">
                <tr>
                  <td style="vertical-align:middle;padding-right:10px;">
                    <img src="${logoDpbiUrl}" alt="Logo DPBI" height="38" style="display:block;height:38px;width:auto;border-radius:10px;background-color:#FFFFFF;padding:3px;" />
                  </td>
                  <td style="vertical-align:middle;">
                    <img src="${logoSatuUrl}" alt="Logo SATU DPBI" height="36" style="display:block;height:36px;width:auto;border-radius:10px;background-color:#FFFFFF;padding:4px 8px;" />
                  </td>
                </tr>
              </table>
            </td>
            <td style="text-align:right;vertical-align:middle;padding-bottom:16px;">
              <span style="display:inline-block;padding:4px 10px;border-radius:6px;background-color:#0284C7;color:#FFFFFF;font-size:10px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;">SATU DPBI · RESMI</span>
            </td>
          </tr>
          <tr>
            <td colspan="2" style="vertical-align:top;">
              <h1 style="margin:0 0 6px 0;font-size:20px;line-height:1.3;font-weight:700;color:#FFFFFF;">${heading}</h1>
              <p style="margin:0;font-size:12px;line-height:1.5;color:#94A3B8;">Sistem Administrasi Terpadu Duta Pelajar Berbudaya Indonesia</p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
    <tr>
      <td style="background-color:#0F172A;padding:0 20px 0 20px;">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#FFFFFF;border-top-left-radius:14px;border-top-right-radius:14px;border:1px solid #E2E8F0;border-bottom:none;">
          <tr>
            <td style="padding:22px 22px 6px 22px;color:#334155;font-size:14px;line-height:1.65;">
              ${firstParagraph || '<p style="margin:0;font-size:14px;color:#334155;">Informasi resmi dari sistem SATU DPBI:</p>'}
            </td>
          </tr>
        </table>
      </td>
    </tr>
    <tr>
      <td style="background-color:#F8FAFC;padding:0 20px 22px 20px;">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#FFFFFF;border-bottom-left-radius:14px;border-bottom-right-radius:14px;border:1px solid #E2E8F0;border-top:none;">
          <tr>
            <td style="padding:4px 22px 22px 22px;color:#334155;font-size:14px;line-height:1.65;">
              ${remainingHtml}
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin-top:16px;background-color:#F8FAFC;border:1px solid #E2E8F0;border-radius:10px;">
                <tr>
                  <td style="padding:12px 14px;font-size:12px;color:#475569;line-height:1.55;">
                    <strong style="color:#0F172A;">Referensi:</strong> {{referensi}} &nbsp;·&nbsp; <strong style="color:#0F172A;">Organisasi:</strong> {{nama_organisasi}}
                  </td>
                </tr>
              </table>
              <p style="margin:14px 0 0 0;font-size:12px;color:#64748B;line-height:1.5;">Jika memerlukan bantuan lebih lanjut, silakan buka portal resmi SATU DPBI melalui tautan berikut: <a href="{{tautan}}" style="color:#0284C7;text-decoration:underline;">{{tautan}}</a></p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
    <tr>
      <td style="background-color:#0F172A;color:#CBD5E1;padding:20px 24px;">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
          <tr>
            <td style="padding-bottom:12px;">
              <p style="margin:0 0 8px 0;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:0.08em;color:#94A3B8;">Didukung oleh</p>
              <table role="presentation" cellspacing="0" cellpadding="0" border="0">
                <tr>
                  <td style="vertical-align:middle;padding-right:10px;">
                    <img src="${logoDpbiUrl}" alt="Logo DPBI" height="30" style="display:block;height:30px;width:auto;border-radius:8px;background-color:#FFFFFF;padding:2px;" />
                  </td>
                  <td style="vertical-align:middle;">
                    <img src="${logoSatuUrl}" alt="Logo SATU DPBI" height="30" style="display:block;height:30px;width:auto;border-radius:8px;background-color:#FFFFFF;padding:3px 7px;" />
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="font-size:11px;color:#94A3B8;line-height:1.6;">
              <strong style="color:#FFFFFF;">SATU DPBI</strong> — Duta Pelajar Berbudaya Indonesia<br/>
              Berbudaya, Bergerak, dan Berdampak Untuk Negeri · &copy; ${year} Duta Pelajar Berbudaya Indonesia.<br/>
              <span style="color:#64748B;">Email ini dikirim otomatis oleh sistem SATU DPBI. Demi keamanan akun, jangan pernah membagikan kata sandi, kode OTP, atau tautan aktivasi pribadi kepada siapa pun.</span>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

function seedDefaultEmailTemplates(db: DatabaseSync, now: string) {
  const templates: [string, string, string, string, string, string][] = [
    // 1. Akun, Aktivasi & Keamanan (10)
    [
      'etpl-1', 'undangan_akun', 'Undangan Aktivasi Akun Resmi SATU DPBI', 'Akun & Keamanan',
      '[SATU DPBI] Undangan Aktivasi Akun {{jabatan}} — {{provinsi}}',
      'Yth. {{nama}},\n\nAkun resmi Anda pada portal {{nama_organisasi}} ({{jabatan}} · {{role}} — {{provinsi}}, {{angkatan}}) telah disiapkan.\nSilakan selesaikan aktivasi melalui tautan undangan resmi berikut sebelum {{tenggat}}:\n{{tautan_aktivasi}}\n\nReferensi: {{referensi}}\nSatu Sistem, Satu Data, Satu Koordinasi.',
    ],
    [
      'etpl-2', 'kirim_ulang_undangan', 'Kirim Ulang Undangan Aktivasi Akun', 'Akun & Keamanan',
      '[SATU DPBI] Pengingat & Tautan Baru Aktivasi Akun — {{nama}}',
      'Yth. {{nama}},\n\nBerikut tautan undangan aktivasi terbaru untuk akun SATU DPBI Anda ({{jabatan}} — {{provinsi}}). Tautan sebelumnya otomatis dinonaktifkan demi keamanan.\nTautan aktivasi: {{tautan_aktivasi}}\nBerlaku hingga: {{tenggat}}\n\nReferensi: {{referensi}}',
    ],
    [
      'etpl-3', 'aktivasi_berhasil', 'Konfirmasi Aktivasi Akun Berhasil', 'Akun & Keamanan',
      '[SATU DPBI] Akun Resmi Anda Telah Aktif — {{nama}}',
      'Halo {{nama}},\n\nAktivasi akun SATU DPBI Anda ({{jabatan}} · {{role}} — {{provinsi}}) berhasil diselesaikan pada {{tanggal}}.\nAnda kini dapat masuk ke portal melalui {{tautan}} untuk mengakses tugas, proposal, dan koordinasi wilayah.\n\nNomor Anggota: {{nomor_anggota}}\nReferensi: {{referensi}}',
    ],
    [
      'etpl-4', 'reset_password', 'Tautan Reset Kata Sandi Akun', 'Akun & Keamanan',
      '[SATU DPBI] Permintaan Reset Kata Sandi — {{nama}}',
      'Yth. {{nama}},\n\nKami menerima permintaan pengaturan ulang kata sandi untuk akun {{email}} pada {{tanggal}}.\nGunakan tautan satu kali pakai berikut (kedaluwarsa {{tenggat}}):\n{{tautan}}\n\nJika Anda tidak merasa meminta reset sandi, abaikan pesan ini dan hubungi Sekretariat Nasional.',
    ],
    [
      'etpl-5', 'konfirmasi_reset_password', 'Konfirmasi Perubahan Kata Sandi', 'Akun & Keamanan',
      '[SATU DPBI] Kata Sandi Berhasil Diperbarui',
      'Yth. {{nama}},\n\nKata sandi untuk akun {{email}} telah diperbarui pada {{tanggal}} dan seluruh sesi perangkat sebelumnya telah dirotasi.\nJika bukan Anda yang melakukan perubahan ini, segera hubungi Super Admin SATU DPBI.\n\nReferensi: {{referensi}}',
    ],
    [
      'etpl-19', 'permohonan_akun_diterima', 'Konfirmasi Pengajuan Permohonan Akun Duta', 'Akun & Keamanan',
      '[SATU DPBI] Pengajuan Akun Duta Diterima untuk Verifikasi — {{nama}}',
      'Yth. {{nama}},\n\nPengajuan akun calon Duta Pelajar Berbudaya Indonesia ({{provinsi}}, {{angkatan}}) telah dicatat oleh sistem dengan nomor referensi {{referensi}} pada {{tanggal}}.\nTim Sekretariat Nasional akan memverifikasi kelengkapan data sebelum mengirimkan tautan aktivasi.\n\nPantau status melalui: {{tautan}}',
    ],
    [
      'etpl-20', 'permohonan_akun_revisi', 'Permintaan Perbaikan Data Permohonan Akun Duta', 'Akun & Keamanan',
      '[SATU DPBI] Permohonan Akun {{referensi}} Memerlukan Perbaikan Data',
      'Yth. {{nama}},\n\nPengajuan akun Duta bernomor {{referensi}} ({{provinsi}}) memerlukan perbaikan kelengkapan data berdasarkan pemeriksaan {{nama_pemeriksa}} pada {{tanggal}}.\nCatatan pemeriksa: {{catatan_pemeriksa}}\n\nKoordinator Wilayah dapat memperbarui data pengajuan ulang melalui: {{tautan}}',
    ],
    [
      'etpl-21', 'permohonan_akun_ditolak', 'Pemberitahuan Penolakan Permohonan Akun Duta', 'Akun & Keamanan',
      '[SATU DPBI] Keputusan Permohonan Akun — {{referensi}}',
      'Yth. {{nama}},\n\nDengan mempertimbangkan hasil verifikasi administrasi wilayah {{provinsi}}, permohonan akun {{referensi}} belum dapat disetujui pada {{tanggal}}.\nAlasan keputusan: {{catatan_pemeriksa}}\n\nDetail catatan tersedia di: {{tautan}}',
    ],
    [
      'etpl-22', 'akun_ditangguhkan', 'Pemberitahuan Penangguhan Sementara Akses Akun', 'Akun & Keamanan',
      '[SATU DPBI] Informasi Status Penangguhan Akun — {{nama}}',
      'Yth. {{nama}},\n\nAkses akun {{email}} pada portal SATU DPBI sementara ditangguhkan per {{tanggal}} untuk keperluan peninjauan administratif.\nCatatan: {{catatan_pemeriksa}}\n\nUntuk klarifikasi resmi, silakan menghubungi Sekretariat Nasional melalui {{tautan}}.',
    ],
    [
      'etpl-23', 'akun_diaktifkan_kembali', 'Pemberitahuan Aktivasi Ulang Akses Akun', 'Akun & Keamanan',
      '[SATU DPBI] Akses Akun Anda Telah Diaktifkan Kembali — {{nama}}',
      'Yth. {{nama}},\n\nAkun {{email}} ({{jabatan}} — {{provinsi}}) telah diaktifkan kembali per {{tanggal}} dan seluruh hak akses sesuai peran {{role}} telah pulih.\nSilakan masuk melalui: {{tautan}}\n\nReferensi: {{referensi}}',
    ],
    [
      'etpl-otp-login', 'kode_otp_login', 'Kode Verifikasi Login (OTP 6 Digit)', 'Akun & Keamanan',
      '[SATU DPBI] Kode Verifikasi Masuk Portal — {{kode_otp}}',
      'Yth. {{nama}},\n\nGunakan kode OTP berikut untuk menyelesaikan proses masuk ke portal {{nama_organisasi}}:\nKode OTP: {{kode_otp}}\n\nKode berlaku hingga {{tenggat}} (5 menit) dan hanya dapat digunakan satu kali.\nJangan bagikan kode ini kepada siapa pun. Jika Anda tidak merasa melakukan percobaan masuk, segera hubungi Sekretariat Nasional.',
    ],

    // 2. Persetujuan & Alur Kerja (9)
    [
      'etpl-6', 'notifikasi_pengajuan', 'Notifikasi Pengajuan Proposal / Permohonan Baru', 'Persetujuan & Alur Kerja',
      '[SATU DPBI] Pengajuan Baru Menunggu Tinjauan ({{referensi}})',
      'Yth. {{nama}},\n\nTerdapat pengajuan baru bernomor {{referensi}} ({{nomor_pengajuan}}) dari wilayah {{provinsi}} ({{angkatan}}) yang memerlukan peninjauan Anda sebelum {{tenggat}}.\nBuka antrean persetujuan pada: {{tautan}}\n\nSatu Sistem, Satu Data, Satu Koordinasi.',
    ],
    [
      'etpl-7', 'notifikasi_revisi', 'Permintaan Revisi Proposal atau Laporan (LKL)', 'Persetujuan & Alur Kerja',
      '[SATU DPBI] Pengajuan Perlu Revisi — {{referensi}}',
      'Yth. {{nama}},\n\nPengajuan {{referensi}} ({{provinsi}}) berstatus Perlu Revisi setelah pemeriksaan oleh {{nama_pemeriksa}} pada {{tanggal}}.\nCatatan pemeriksa: {{catatan_pemeriksa}}\n\nMohon perbaiki dokumen dan ajukan ulang sebelum {{tenggat}} melalui:\n{{tautan}}',
    ],
    [
      'etpl-8', 'proposal_disetujui', 'Pemberitahuan Proposal Kegiatan Disetujui', 'Persetujuan & Alur Kerja',
      '[SATU DPBI] Proposal Disetujui — {{referensi}}',
      'Selamat {{nama}},\n\nProposal kegiatan {{referensi}} untuk wilayah {{provinsi}} ({{angkatan}}) telah resmi disetujui oleh {{nama_pemeriksa}} pada {{tanggal}}.\nAgenda kalender dan tugas tindak lanjut (termasuk kewajiban LKL) telah dibuat otomatis di portal:\n{{tautan}}',
    ],
    [
      'etpl-9', 'proposal_ditolak', 'Pemberitahuan Proposal Tidak Dapat Disetujui', 'Persetujuan & Alur Kerja',
      '[SATU DPBI] Keputusan Penolakan Proposal — {{referensi}}',
      'Yth. {{nama}},\n\nBerdasarkan evaluasi administrasi dan kesesuaian risiko, proposal {{referensi}} ({{provinsi}}) belum dapat disetujui pada {{tanggal}}.\nCatatan peninjau: {{catatan_pemeriksa}}\n\nSilakan tinjau catatan keputusan lengkap pada: {{tautan}}',
    ],
    [
      'etpl-24', 'eskalasi_sla_persetujuan', 'Eskalasi Batas Waktu (SLA) Pemeriksaan Pengajuan', 'Persetujuan & Alur Kerja',
      '[ESKALASI SLA] Pengajuan {{referensi}} Melewati Batas Pemeriksaan',
      'Yth. {{nama}},\n\nPengajuan {{referensi}} dari wilayah {{provinsi}} telah melewati tenggat pemeriksaan {{tenggat}}.\nMohon segera menindaklanjuti atau mendelegasikan pemeriksaan di Pusat Persetujuan:\n{{tautan}}',
    ],
    [
      'etpl-25', 'revisi_diterima_kembali', 'Konfirmasi Pengiriman Ulang Revisi Diterima Sistem', 'Persetujuan & Alur Kerja',
      '[SATU DPBI] Revisi Pengajuan {{referensi}} Telah Diterima untuk Pemeriksaan Ulang',
      'Yth. {{nama}},\n\nRevisi dokumen untuk {{referensi}} ({{provinsi}}) berhasil dikirim ulang pada {{tanggal}} dan kini kembali masuk antrean pemeriksaan {{nama_pemeriksa}}.\nPantau linimasa proses pada: {{tautan}}',
    ],
    [
      'etpl-26', 'verifikasi_administrasi_proposal', 'Proposal Lolos Pemeriksaan Administrasi Awal', 'Persetujuan & Alur Kerja',
      '[SATU DPBI] Proposal {{referensi}} Lolos Administrasi & Lanjut ke Peninjauan Substansi',
      'Yth. {{nama}},\n\nProposal {{referensi}} wilayah {{provinsi}} telah lolos pemeriksaan kelengkapan administrasi pada {{tanggal}} dan diteruskan ke tahap peninjauan substansi.\nLihat progres proses di: {{tautan}}',
    ],
    [
      'etpl-27', 'pengecualian_lokasi_keputusan', 'Keputusan Pengajuan Pengecualian Verifikasi Lokasi', 'Persetujuan & Alur Kerja',
      '[SATU DPBI] Keputusan Pengecualian Lokasi Wilayah {{provinsi}} — {{referensi}}',
      'Yth. {{nama}},\n\nPengajuan pengecualian verifikasi lokasi ({{referensi}}) untuk wilayah {{provinsi}} telah diputuskan pada {{tanggal}}.\nCatatan: {{catatan_pemeriksa}}\n\nRincian dapat diperiksa melalui: {{tautan}}',
    ],
    [
      'etpl-28', 'delegasi_wewenang_aktif', 'Pemberitahuan Pelimpahan Wewenang Persetujuan Sementara', 'Persetujuan & Alur Kerja',
      '[SATU DPBI] Pelimpahan Wewenang Persetujuan Sementara Aktif ({{provinsi}})',
      'Yth. {{nama}},\n\nTerhitung sejak {{tanggal}} hingga {{tenggat}}, Anda ditetapkan sebagai pelaksana wewenang sementara pada antrean persetujuan untuk menjaga kelancaran koordinasi.\nLihat detail delegasi pada: {{tautan}}\n\nReferensi: {{referensi}}',
    ],

    // 3. Proposal, Program & Kegiatan (9)
    [
      'etpl-10', 'konfirmasi_kegiatan', 'Konfirmasi Jadwal & Pelaksanaan Kegiatan Resmi', 'Program & Kegiatan',
      '[Informasi Kegiatan] Konfirmasi Program {{nama_program}} ({{angkatan}}) — {{provinsi}}',
      'Halo {{nama}},\n\nBerikut konfirmasi jadwal pelaksanaan kegiatan resmi {{nama_program}} DPBI untuk wilayah {{provinsi}} pada {{tanggal}}.\nPastikan daftar hadir, izin lokasi, dan pendamping dewasa tersedia sesuai SOP. Detail agenda:\n{{tautan}}\n\nReferensi: {{referensi}}',
    ],
    [
      'etpl-12', 'notifikasi_laporan', 'Status Pemeriksaan LKL / Laporan Koordinator', 'Laporan & Evaluasi',
      '[SATU DPBI] Pembaruan Status Laporan {{referensi}}',
      'Yth. {{nama}},\n\nLaporan {{referensi}} wilayah {{provinsi}} telah diperiksa oleh {{nama_pemeriksa}} pada {{tanggal}}.\nCatatan pemeriksa: {{catatan_pemeriksa}}\n\nLihat hasil verifikasi dan evaluasi kinerja melalui:\n{{tautan}}',
    ],
    [
      'etpl-16', 'rekap_bulanan', 'Rekapitulasi Bulanan Operasional Wilayah & Program', 'Laporan & Evaluasi',
      '[SATU DPBI] Rekapitulasi Bulanan Wilayah {{provinsi}} — {{tanggal}}',
      'Yth. {{nama}},\n\nBerikut ringkasan rekapitulasi operasional bulanan wilayah {{provinsi}} untuk periode berjalan per {{tanggal}}.\nTinjau indikator capaian proposal, LKL, dan tugas di:\n{{tautan}}\n\nNomor Rekap: {{nomor_surat}}',
    ],
    [
      'etpl-29', 'undangan_program_unggulan', 'Pembukaan Partisipasi Program Unggulan Nasional DPBI', 'Program & Kegiatan',
      '[Program DPBI] Partisipasi Resmi Program {{nama_program}} — {{angkatan}}',
      'Yth. {{nama}} ({{jabatan}} — {{provinsi}}),\n\nProgram Unggulan Nasional {{nama_program}} untuk {{angkatan}} resmi dibuka bagi Duta Pelajar dan Koordinator Wilayah.\nAjukan proposal kegiatan terkait program ini sebelum {{tenggat}} melalui:\n{{tautan}}',
    ],
    [
      'etpl-30', 'pengingat_kirim_lkl', 'Pengingat Pelaporan Kegiatan Lapangan (LKL) Pasca-Acara', 'Laporan & Evaluasi',
      '[Pengingat LKL] Segera Kirim Laporan Kegiatan untuk Proposal {{referensi}}',
      'Yth. {{nama}},\n\nKegiatan yang merujuk pada proposal {{referensi}} telah melewati tanggal pelaksanaan. Mohon segera mengunggah LKL beserta dokumentasi foto & laporan PDF sebelum {{tenggat}} melalui:\n{{tautan}}',
    ],
    [
      'etpl-31', 'lkl_diterima_apresiasi', 'Konfirmasi Laporan Kegiatan Lapangan (LKL) Resmi Diterima', 'Laporan & Evaluasi',
      '[SATU DPBI] LKL {{referensi}} Resmi Diterima — Terima Kasih atas Kontribusinya',
      'Selamat {{nama}},\n\nLaporan Kegiatan Lapangan (LKL) bernomor {{referensi}} di wilayah {{provinsi}} telah diperiksa dan dinyatakan DITERIMA pada {{tanggal}}.\nStatistik kegiatan telah otomatis tercatat pada capaian wilayah dan evaluasi angkatan:\n{{tautan}}',
    ],
    [
      'etpl-32', 'evaluasi_kinerja_terbit', 'Pemberitahuan Hasil Evaluasi Kinerja Berkala', 'Laporan & Evaluasi',
      '[SATU DPBI] Hasil Evaluasi & Pembinaan Kinerja {{angkatan}} — {{nama}}',
      'Yth. {{nama}},\n\nHasil evaluasi kinerja berkala Anda untuk periode {{angkatan}} ({{provinsi}}) telah diterbitkan pada {{tanggal}}.\nTinjau skor indikator dan rekomendasi pembinaan dari Koordinator/Pengawas melalui:\n{{tautan}}',
    ],
    [
      'etpl-33', 'pengingat_laporan_bulanan_korwil', 'Pengingat Rutin Laporan Bulanan Koordinator (Tanggal 5)', 'Laporan & Evaluasi',
      '[Pengingat Tanggal 5] Laporan Bulanan Koordinator Wilayah {{provinsi}}',
      'Yth. {{nama}} (Koordinator Wilayah {{provinsi}}),\n\nMengingatkan batas akhir penyampaian Laporan Bulanan Koordinator jatuh pada {{tenggat}}.\nLampirkan ringkasan perkembangan kabupaten/kota dan kendala wilayah melalui:\n{{tautan}}',
    ],
    [
      'etpl-34', 'pengingat_laporan_akhir_angkatan', 'Pengingat Laporan Akhir Penutupan Angkatan', 'Laporan & Evaluasi',
      '[SATU DPBI] Kewajiban Laporan Akhir {{angkatan}} — Wilayah {{provinsi}}',
      'Yth. {{nama}},\n\nMenjelang penutupan {{angkatan}}, Koordinator Wilayah wajib mengirimkan Laporan Akhir maksimal H+7 penutupan ({{tenggat}}) sebelum proses transisi Duta menjadi Alumni:\n{{tautan}}',
    ],

    // 4. Organisasi, Personalia & Penugasan Wilayah (9)
    [
      'etpl-11', 'pengingat_tenggat', 'Pengingat Tenggat Tugas, Proposal & Laporan Bulanan', 'Organisasi & Penugasan',
      '[Pengingat Tenggat] Kewajiban {{jabatan}} {{provinsi}} — Batas {{tenggat}}',
      'Yth. {{nama}} ({{jabatan}} — {{provinsi}}),\n\nMohon segera menuntaskan kewajiban tugas/administrasi Anda sebelum tenggat {{tenggat}}.\nAkses daftar tugas langsung di:\n{{tautan}}\n\nReferensi: {{referensi}}',
    ],
    [
      'etpl-13', 'penetapan_jabatan', 'Surat Keputusan & Penetapan Jabatan Resmi', 'Organisasi & Penugasan',
      '[SATU DPBI] Penetapan Jabatan Resmi: {{jabatan}} ({{nomor_surat}})',
      'Yth. {{nama}},\n\nSelamat atas penetapan amanah resmi Anda sebagai {{jabatan}} di wilayah {{provinsi}} ({{angkatan}}) berdasarkan surat nomor {{nomor_surat}} tertanggal {{tanggal}}.\nUnduh SK dan kelengkapan tugas di:\n{{tautan_dokumen}}',
    ],
    [
      'etpl-14', 'perubahan_jabatan', 'Pemberitahuan Perubahan / Rotasi Jabatan', 'Organisasi & Penugasan',
      '[SATU DPBI] Pembaruan Penugasan Jabatan — {{nama}} ({{nomor_surat}})',
      'Yth. {{nama}},\n\nTerdapat pembaruan penugasan jabatan Anda menjadi {{jabatan}} ({{provinsi}}) efektif per {{tanggal}} sesuai catatan nomor {{nomor_surat}}.\nRiwayat jabatan telah tercatat permanen di profil Anda:\n{{tautan}}',
    ],
    [
      'etpl-18', 'serah_terima_jabatan', 'Berita Acara Serah Terima Jabatan Koordinator Wilayah', 'Organisasi & Penugasan',
      '[SATU DPBI] Serah Terima Jabatan Wilayah {{provinsi}} ({{nomor_surat}})',
      'Yth. {{nama}},\n\nProses serah terima jabatan Koordinator Wilayah {{provinsi}} ({{nomor_surat}}) telah dicatat pada {{tanggal}} mencakup pengalihan tugas, proposal aktif, dan arsip dokumen.\nTinjau paket serah terima lengkap di:\n{{tautan}}',
    ],
    [
      'etpl-35', 'verifikasi_berkas_lengkap', 'Konfirmasi Verifikasi Berkas Personalia Diterima', 'Organisasi & Penugasan',
      '[SATU DPBI] Berkas Personalia {{nomor_anggota}} Terverifikasi Lengkap',
      'Yth. {{nama}},\n\nSeluruh berkas persyaratan keanggotaan Anda (Nomor Anggota: {{nomor_anggota}}, Wilayah: {{provinsi}}) telah dinyatakan TERVERIFIKASI pada {{tanggal}}.\nAnda kini dapat mengajukan proposal kegiatan dan berpartisipasi penuh dalam program angkatan:\n{{tautan}}',
    ],
    [
      'etpl-36', 'verifikasi_berkas_perbaikan', 'Permintaan Melengkapi Berkas Personalia', 'Organisasi & Penugasan',
      '[SATU DPBI] Lengkapi Berkas Personalia {{nomor_anggota}} — {{provinsi}}',
      'Yth. {{nama}},\n\nHasil pemeriksaan berkas personalia ({{nomor_anggota}}) memerlukan pembaruan/pelengkapan dokumen.\nCatatan pemeriksa: {{catatan_pemeriksa}}\n\nSilakan perbarui profil dan unggah ulang berkas melalui:\n{{tautan}}',
    ],
    [
      'etpl-37', 'penugasan_tugas_baru', 'Pemberitahuan Penugasan Tugas Operasional Baru', 'Organisasi & Penugasan',
      '[SATU DPBI] Tugas Operasional Baru ({{referensi}}) — Tenggat {{tenggat}}',
      'Yth. {{nama}},\n\nAnda menerima penugasan operasional baru bernomor {{referensi}} pada wilayah {{provinsi}} dengan batas waktu {{tenggat}}.\nPeriksa rincian checklist dan instruksi pengerjaan di:\n{{tautan}}',
    ],
    [
      'etpl-38', 'penyambutan_angkatan_baru', 'Selamat Datang & Orientasi Resmi Angkatan Baru DPBI', 'Organisasi & Penugasan',
      '[Selamat Datang] Orientasi Resmi {{angkatan}} — {{nama_organisasi}}',
      'Selamat datang {{nama}}!\n\nDengan bangga kami menyambut Anda dalam {{angkatan}} {{nama_organisasi}} sebagai {{jabatan}} perwakilan {{provinsi}} ({{kabupaten}}).\nSilakan mempelajari panduan onboarding dan jadwal pembekalan pada:\n{{tautan}}',
    ],
    [
      'etpl-39', 'pembinaan_wilayah_aktif', 'Pemberitahuan Pendampingan & Pembinaan Wilayah', 'Organisasi & Penugasan',
      '[SATU DPBI] Program Pendampingan Koordinasi Wilayah {{provinsi}}',
      'Yth. {{nama}},\n\nWilayah {{provinsi}} saat ini masuk agenda pendampingan penguatan koordinasi kabupaten/kota.\nCatatan pembinaan: {{catatan_pemeriksa}}\n\nSilakan koordinasikan tindak lanjut bersama Pengurus Bidang Pengembangan Wilayah melalui:\n{{tautan}}',
    ],

    // 5. Komunikasi, Pengumuman & Perlindungan (7)
    [
      'etpl-15', 'pengumuman_organisasi', 'Pengumuman Resmi Organisasi DPBI', 'Komunikasi Nasional',
      '[Pengumuman Resmi DPBI] Informasi Organisasi — {{tanggal}}',
      'Yth. {{nama}} ({{jabatan}} — {{provinsi}}),\n\nSekretariat Nasional DPBI menyampaikan pengumuman resmi organisasi terkait pelaksanaan program {{angkatan}}.\nSilakan membaca naskah lengkap pengumuman pada:\n{{tautan}}\n\nReferensi: {{referensi}}',
    ],
    [
      'etpl-40', 'undangan_rapat_koordinasi', 'Undangan Rapat Koordinasi Nasional / Wilayah', 'Komunikasi Nasional',
      '[Undangan Rapat] Koordinasi {{jabatan}} — {{tanggal}}',
      'Yth. {{nama}} ({{jabatan}} — {{provinsi}}),\n\nAnda diundang menghadiri Rapat Koordinasi resmi DPBI yang dijadwalkan pada {{tanggal}}.\nAgenda rapat dan tautan ruang pertemuan tercantum pada kalender portal:\n{{tautan}}\n\nNomor Undangan: {{nomor_surat}}',
    ],
    [
      'etpl-41', 'edaran_kepatuhan_safeguarding', 'Edaran Standar Perlindungan Peserta Didik (Safeguarding)', 'Komunikasi Nasional',
      '[PENTING] Edaran Kepatuhan Perlindungan Peserta Didik & Pendampingan U-18',
      'Yth. {{nama}} ({{jabatan}} — {{provinsi}}),\n\nSesuai standar perlindungan peserta didik DPBI, seluruh kegiatan luring yang melibatkan pelajar wajib mematuhi rasio pendamping dewasa dan izin tertulis orang tua/wali.\nUnduh SOP terbaru melalui:\n{{tautan_dokumen}}',
    ],
    [
      'etpl-42', 'tindak_lanjut_pengaduan', 'Konfirmasi Tindak Lanjut Laporan Perlindungan / Pengaduan', 'Komunikasi Nasional',
      '[RAHASIA] Pembaruan Penanganan Laporan Perlindungan — {{referensi}}',
      'Yth. {{nama}},\n\nLaporan perlindungan/pengaduan dengan nomor referensi {{referensi}} sedang ditangani secara tertutup oleh Penanggung Jawab berwenang per {{tanggal}}.\nTinjau status terkini melalui akses aman:\n{{tautan}}',
    ],
    [
      'etpl-43', 'pembaruan_agenda_kalender', 'Pemberitahuan Perubahan Jadwal / Agenda Organisasi', 'Komunikasi Nasional',
      '[SATU DPBI] Pembaruan Jadwal Kegiatan ({{referensi}}) — {{provinsi}}',
      'Yth. {{nama}},\n\nTerdapat pembaruan waktu atau lokasi agenda organisasi yang terhubung dengan {{referensi}} ({{provinsi}}).\nPastikan kalender koordinasi Anda telah sinkron melalui:\n{{tautan}}',
    ],
    [
      'etpl-44', 'laporan_kendala_diterima', 'Konfirmasi Tiket Kendala Teknis / Operasional Diterima', 'Komunikasi Nasional',
      '[Pusat Kendala SATU DPBI] Laporan Anda ({{referensi}}) Sedang Ditangani',
      'Yth. {{nama}},\n\nLaporan kendala Anda dengan nomor tiket {{referensi}} telah diterima oleh tim pengelola sistem pada {{tanggal}}.\nKami akan memberi pembaruan setelah pemeriksaan selesai. Pantau tiket di:\n{{tautan}}',
    ],
    [
      'etpl-45', 'laporan_kendala_selesai', 'Pemberitahuan Penyelesaian Tiket Kendala', 'Komunikasi Nasional',
      '[Pusat Kendala SATU DPBI] Tiket {{referensi}} Telah Diselesaikan',
      'Yth. {{nama}},\n\nTiket kendala {{referensi}} telah ditindaklanjuti dan diselesaikan pada {{tanggal}}.\nCatatan penyelesaian: {{catatan_pemeriksa}}\n\nSilakan memeriksa kembali fitur terkait melalui: {{tautan}}',
    ],

    // 6. Dokumen, Arsip & Alumni (6)
    [
      'etpl-17', 'informasi_alumni', 'Informasi Transisi & Jendela Akses Arsip Alumni', 'Dokumen & Alumni',
      '[SATU DPBI] Informasi Alumni & Jendela Arsip 30 Hari — {{nama}}',
      'Yth. {{nama}},\n\nMasa tugas {{angkatan}} telah memasuki fase Alumni. Anda memiliki akses arsip pribadi & unduh sertifikat hingga {{tenggat}} melalui:\n{{tautan}}\n\nReferensi: {{referensi}}',
    ],
    [
      'etpl-46', 'pengingat_alumni_h7', 'Pengingat Batas Akses Arsip Alumni Tersisa 7 Hari', 'Dokumen & Alumni',
      '[Pengingat H-7] Masa Akses Arsip Alumni Berakhir pada {{tenggat}}',
      'Yth. {{nama}},\n\nMasa akses arsip pribadi dan pengunduhan sertifikat {{angkatan}} tinggal 7 hari lagi (berakhir {{tenggat}}).\nSegera unduh seluruh SK, sertifikat, dan riwayat kegiatan resmi Anda di:\n{{tautan_dokumen}}',
    ],
    [
      'etpl-47', 'dokumen_sk_terbit', 'Pemberitahuan Penerbitan Surat Keputusan / Sertifikat Resmi', 'Dokumen & Alumni',
      '[SATU DPBI] Dokumen Resmi {{nomor_surat}} Tersedia untuk Diunduh',
      'Yth. {{nama}},\n\nDokumen resmi bernomor {{nomor_surat}} telah diterbitkan oleh Sekretariat Nasional pada {{tanggal}}.\nSilakan mengunduh berkas asli dari pustaka dokumen terotorisasi:\n{{tautan_dokumen}}',
    ],
    [
      'etpl-48', 'pembaruan_sop_nasional', 'Pemberitahuan Pembaruan SOP & Pedoman Organisasi', 'Dokumen & Alumni',
      '[SATU DPBI] Pembaruan Dokumen Pedoman/SOP Resmi ({{nomor_surat}})',
      'Yth. {{nama}} ({{jabatan}} — {{provinsi}}),\n\nDokumen pedoman/SOP versi terbaru ({{nomor_surat}}) telah berlaku mulai {{tanggal}} dan menggantikan versi sebelumnya.\nPelajari pembaruan tersebut melalui:\n{{tautan_dokumen}}',
    ],
    [
      'etpl-49', 'surat_keluar_resmi', 'Penyampaian Surat Dinas / Korespondensi Resmi DPBI', 'Dokumen & Alumni',
      '[Surat Resmi DPBI] {{nomor_surat}} — {{nama_organisasi}}',
      'Yth. {{nama}},\n\nTerlampir/tersedia surat dinas resmi dari {{nama_organisasi}} bernomor {{nomor_surat}} tertanggal {{tanggal}} untuk perhatian dan tindak lanjut di wilayah {{provinsi}}.\nAkses naskah dan lampiran pada:\n{{tautan_dokumen}}',
    ],
    [
      'etpl-50', 'penutupan_angkatan_arsip', 'Pemberitahuan Pengarsipan Resmi Angkatan & Ringkasan Kinerja', 'Dokumen & Alumni',
      '[SATU DPBI] Penutupan & Pengarsipan Resmi {{angkatan}}',
      'Yth. {{nama}} ({{jabatan}} — {{provinsi}}),\n\nRangkaian program {{angkatan}} telah resmi selesai dan seluruh catatan operasional telah diarsipkan dalam repositori SATU DPBI per {{tanggal}}.\nTerima kasih atas dedikasi Anda. Ringkasan arsip tersedia pada:\n{{tautan}}',
    ],
    [
      'etpl-51', 'peringatan_keamanan_login', 'Pemberitahuan Keamanan Login & Perangkat Tepercaya', 'Akun & Keamanan',
      '[SATU DPBI] Aktivitas Masuk & Keamanan Akun — {{nama}}',
      'Yth. {{nama}},\n\nTerdeteksi aktivitas masuk portal pada akun {{email}} ({{tanggal}}).\nJika ini bukan Anda, segera cabut sesi dan ubah kata sandi Anda melalui:\n{{tautan}}\n\nReferensi: {{referensi}}',
    ],
    [
      'etpl-52', 'pemeliharaan_sistem_info', 'Pemberitahuan Status Mode Pemeliharaan Sistem', 'Akun & Keamanan',
      '[SATU DPBI] Pembaruan Status Pemeliharaan Sistem ({{tanggal}})',
      'Yth. {{nama}},\n\nStatus Mode Pemeliharaan portal SATU DPBI telah diperbarui pada {{tanggal}} oleh {{nama_pemeriksa}}.\nCatatan: {{catatan_pemeriksa}}\n\nAkses kendali pengelola melalui: {{tautan}}',
    ],

    // 7. Pusat Dokumen Resmi, Verifikasi & Pengingat Akun Tidak Aktif (11)
    [
      'etpl-doc-1', 'dokumen_pengajuan_diterima', 'Konfirmasi Pengajuan Verifikasi Dokumen Diterima', 'Dokumen & Verifikasi',
      '[SATU DPBI] Pengajuan Verifikasi Dokumen {{referensi}} Diterima',
      'Yth. {{nama}},\n\nPengajuan dokumen resmi ({{referensi}}) atas nama unit {{provinsi}} telah diterima oleh sistem pada {{tanggal}} dan kini menunggu pemeriksaan Super Admin.\nPantau status pengajuan pada:\n{{tautan_dokumen}}',
    ],
    [
      'etpl-doc-2', 'dokumen_perlu_revisi', 'Permintaan Revisi Dokumen Resmi', 'Dokumen & Verifikasi',
      '[SATU DPBI] Dokumen {{referensi}} Memerlukan Perbaikan',
      'Yth. {{nama}},\n\nPemeriksaan atas pengajuan dokumen {{referensi}} oleh {{nama_pemeriksa}} pada {{tanggal}} memerlukan revisi sebelum dapat diterbitkan.\nCatatan pemeriksa: {{catatan_pemeriksa}}\n\nSilakan perbarui dokumen melalui:\n{{tautan_dokumen}}',
    ],
    [
      'etpl-doc-3', 'dokumen_disetujui_resmi', 'Pemberitahuan Dokumen Resmi Disetujui & Ditandatangani', 'Dokumen & Verifikasi',
      '[SATU DPBI] Dokumen {{nomor_dokumen}} Resmi Disetujui (TTE Internal)',
      'Yth. {{nama}},\n\nDokumen bernomor {{nomor_dokumen}} telah disetujui oleh Super Admin ({{nama_pemeriksa}}) dan ditandai dengan Tanda Tangan Elektronik Internal SATU DPBI pada {{tanggal}}.\nTautan verifikasi publik: {{tautan}}\nAkses berkas resmi: {{tautan_dokumen}}',
    ],
    [
      'etpl-doc-4', 'dokumen_ditolak', 'Pemberitahuan Penolakan Pengajuan Dokumen', 'Dokumen & Verifikasi',
      '[SATU DPBI] Pengajuan Dokumen {{referensi}} Ditolak',
      'Yth. {{nama}},\n\nPengajuan dokumen {{referensi}} belum dapat disetujui untuk diterbitkan pada {{tanggal}}.\nAlasan keputusan {{nama_pemeriksa}}: {{catatan_pemeriksa}}\n\nLihat detail catatan di:\n{{tautan_dokumen}}',
    ],
    [
      'etpl-doc-5', 'dokumen_diterbitkan', 'Pemberitahuan Penerbitan & Aktivasi Verifikasi Publik Dokumen', 'Dokumen & Verifikasi',
      '[SATU DPBI] Dokumen {{nomor_dokumen}} Terbit & Aktif di Portal Verifikasi',
      'Yth. {{nama}},\n\nDokumen resmi bernomor {{nomor_dokumen}} kini berstatus DITERBITKAN pada {{tanggal}} dengan QR Code tersemat.\nPortal Verifikasi Digital DPBI: {{tautan}}\nUnduh dokumen di Pusat Dokumen:\n{{tautan_dokumen}}',
    ],
    [
      'etpl-doc-6', 'dokumen_dicabut_resmi', 'Pemberitahuan Pencabutan Dokumen Resmi Organisasi', 'Dokumen & Verifikasi',
      '[PENTING SATU DPBI] Dokumen {{nomor_dokumen}} Resmi Dicabut',
      'Yth. {{nama}},\n\nDokumen bernomor {{nomor_dokumen}} telah DICABUT secara resmi oleh Super Admin ({{nama_pemeriksa}}) pada {{tanggal}} dan tidak lagi berlaku.\nKeterangan resmi: {{catatan_pemeriksa}}\n\nPeriksa status pada halaman verifikasi:\n{{tautan}}',
    ],
    [
      'etpl-doc-7', 'sertifikat_tersedia', 'Pemberitahuan Sertifikat Resmi DPBI Tersedia', 'Dokumen & Verifikasi',
      '[SATU DPBI] Sertifikat Resmi {{nomor_dokumen}} Sudah Tersedia',
      'Selamat {{nama}},\n\nSertifikat resmi DPBI Anda bernomor {{nomor_dokumen}} untuk program {{nama_program}} telah diterbitkan pada {{tanggal}}.\nAnda dapat memverifikasi keasliannya di {{tautan}} atau mengunduhnya melalui:\n{{tautan_dokumen}}',
    ],
    [
      'etpl-doc-8', 'persetujuan_menunggu_tindakan', 'Antrean Persetujuan Dokumen Menunggu Tindakan Super Admin', 'Dokumen & Verifikasi',
      '[Tindakan Diperlukan] Dokumen {{referensi}} Menunggu Persetujuan Super Admin',
      'Yth. {{nama}},\n\nTerdapat pengajuan dokumen baru ({{referensi}}) yang menunggu peninjauan penuh, persetujuan, dan penandaan TTE Internal oleh Super Admin pada {{tanggal}}.\nBuka antrean persetujuan:\n{{tautan_dokumen}}',
    ],
    [
      'etpl-inact-7', 'pengingat_tidak_aktif_7', 'Pengingat Hangat Akun Tidak Aktif (7 Hari)', 'Pengingat Aktivitas',
      '[SATU DPBI] Tetap Terhubung Bersama Gerakan Pelajar Berbudaya',
      'Halo {{nama}},\n\nSudah 7 hari sejak Anda terakhir masuk ke portal {{nama_organisasi}} ({{jabatan}} — {{provinsi}}).\nSaat ini terdapat agenda koordinasi wilayah serta dokumen resmi terbaru yang dapat Anda tinjau bersama tim.\n\nMasuk kembali ke SATU DPBI melalui tautan aman berikut:\n{{tautan}}\n\nAnda dapat mengatur preferensi notifikasi pengingat berkala di menu Pengaturan Akun.',
    ],
    [
      'etpl-inact-14', 'pengingat_tidak_aktif_14', 'Pengingat Agenda & Pembaruan Tugas (14 Hari Tidak Aktif)', 'Pengingat Aktivitas',
      '[SATU DPBI] Pembaruan Agenda & Tugas Wilayah Menunggu Anda — {{nama}}',
      'Yth. {{nama}} ({{jabatan}} — {{provinsi}}),\n\nKami mencatat Anda belum mengakses portal SATU DPBI selama 14 hari terakhir.\nMohon luangkan waktu sejenak untuk memeriksa penugasan, pengumuman organisasi, maupun laporan kegiatan terbaru pada portal.\n\nAkses SATU DPBI sekarang:\n{{tautan}}\n\nJika mengalami kendala masuk akun, silakan hubungi Sekretariat Nasional.',
    ],
    [
      'etpl-inact-30', 'pengingat_tidak_aktif_30', 'Pengingat Aktivitas Bulanan & Kesiapan Akses Akun (30 Hari)', 'Pengingat Aktivitas',
      '[SATU DPBI] Kami Merindukan Kontribusi Anda — Periksa Status Akun {{nama}}',
      'Yth. {{nama}} ({{jabatan}} — {{provinsi}}, {{angkatan}}),\n\nSelama 30 hari terakhir akun Anda belum tercatat melakukan login di portal SATU DPBI.\nPastikan koordinasi wilayah, berkas keanggotaan, dan dokumen penting Anda tetap terpantau dengan baik.\n\nSilakan masuk kembali melalui portal resmi:\n{{tautan}}\n\nAtur preferensi email Anda kapan saja di menu Pengaturan Akun.',
    ],
    [
      'etpl-form-invite', 'formulir_undangan_responden', 'Undangan Pengisian Formulir Digital Resmi', 'Formulir & Publikasi',
      '[Undangan Formulir] {{judul_formulir}} — {{nama_organisasi}}',
      'Yth. {{nama}},\n\nAnda diundang untuk mengisi formulir resmi "{{judul_formulir}}" pada platform {{nama_organisasi}}.\nMohon lengkapi tanggapan Anda sebelum {{tenggat}} melalui tautan unik berikut:\n{{tautan_aksi}}\n\nReferensi formulir: {{referensi}}',
    ],
    [
      'etpl-ed-workflow', 'berita_artikel_persetujuan', 'Pembaruan Status Editorial Berita & Artikel', 'Formulir & Publikasi',
      '[Editorial SATU DPBI] Status Konten {{referensi}} — {{nama}}',
      'Yth. {{nama}},\n\nNaskah berita/artikel Anda dengan referensi {{referensi}} telah diperiksa oleh {{nama_pemeriksa}} pada {{tanggal}}.\nCatatan pemeriksa: {{catatan_pemeriksa}}\n\nTinjau antrean dan pratinjau di Studio Konten:\n{{tautan}}',
    ],
    [
      'etpl-partner-status', 'kemitraan_status_update', 'Pembaruan Status Kemitraan & Proposal Mitra', 'Kemitraan Eksternal',
      '[Portal Mitra DPBI] Pembaruan Status {{nama_mitra}} ({{referensi}})',
      'Yth. {{nama}} ({{nama_mitra}}),\n\nPengajuan kemitraan bernomor {{referensi}} telah diperbarui statusnya pada {{tanggal}}.\nCatatan tim DPBI: {{catatan_pemeriksa}}\n\nPantau progres dan kerja sama aktif melalui Dashboard Mitra:\n{{tautan}}',
    ],
    [
      'etpl-profile-chg', 'perubahan_profil_keputusan', 'Keputusan Permohonan Perubahan Data Profil', 'Akun & Keamanan',
      '[SATU DPBI] Status Permohonan Perubahan Profil — {{nama}}',
      'Yth. {{nama}},\n\nPermohonan perubahan data profil ({{referensi}}) telah ditindaklanjuti oleh {{nama_pemeriksa}} pada {{tanggal}}.\nKeterangan: {{catatan_pemeriksa}}\n\nPeriksa profil Anda di:\n{{tautan}}',
    ],
    [
      'etpl-program-upd', 'program_kerja_status', 'Pembaruan Status & Evaluasi Program Kerja', 'Program & Kegiatan',
      '[Program Kerja DPBI] {{nama_program}} — {{referensi}}',
      'Yth. {{nama}},\n\nProgram kerja {{nama_program}} ({{referensi}}) memperoleh pembaruan status atau catatan evaluasi per {{tanggal}}.\nCatatan: {{catatan_pemeriksa}}\n\nLihat rincian monitoring dan realisasi di:\n{{tautan}}',
    ],
  ];

  const insStmt = db.prepare(
    `INSERT OR IGNORE INTO email_templates (id, code, name, category, subject, body_text, body_html, version, is_active, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 1, 1, ?)`
  );
  const updHtmlStmt = db.prepare(
    `UPDATE email_templates
     SET body_html = ?
     WHERE code = ?
       AND (body_html IS NULL OR TRIM(body_html) = '' OR body_html LIKE '%Didukung oleh%' OR body_html LIKE '%Kotak masuk ini tidak dipantau%' OR body_html NOT LIKE '%icon-utama_7bb14cc7.png%')`
  );

  for (const [id, code, name, cat, subj, bodyText] of templates) {
    const html = wrapOfficialEmailHtml(name, bodyText);
    insStmt.run(id, code, name, cat, subj, bodyText, html, now);
    updHtmlStmt.run(html, code);
  }
}

function seedDefaultBanners(db: DatabaseSync, now: string) {
  const countRow = db.prepare('SELECT COUNT(*) AS c FROM public_banners').get() as { c: number };
  if (countRow.c > 0) return;

  const ins = db.prepare(
    `INSERT OR IGNORE INTO public_banners
     (id, internal_title, alt_text, desktop_image_url, mobile_image_url, link_type, link_target, status, sort_order, starts_at, ends_at, created_by, updated_by, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );

  ins.run(
    'bnr-default-utama',
    'Banner Utama Angkatan Aktif & Program Unggulan Nasional',
    'Gerakan Duta Pelajar Berbudaya Indonesia di 38 Provinsi — Jelajahi Program Unggulan Nasional',
    '/assets/banners/banner-satu-dpbi-default.svg',
    null,
    'internal',
    '/program',
    'aktif',
    1,
    null,
    null,
    'Sekretariat Nasional',
    'Sekretariat Nasional',
    now,
    now
  );

  ins.run(
    'bnr-draft-rekrutmen',
    'Draft Kampanye Pengenalan Wilayah 38 Provinsi',
    'Eksplorasi Peta Persebaran Duta Pelajar Berbudaya Indonesia',
    '/assets/banners/banner-satu-dpbi-default.svg',
    null,
    'internal',
    '/wilayah',
    'draft',
    2,
    null,
    null,
    'Sekretariat Nasional',
    'Sekretariat Nasional',
    now,
    now
  );
}

function seedDocumentTemplates(db: DatabaseSync, now: string) {
  const portraitPlacement = JSON.stringify(DEFAULT_SIGNATURE_PLACEMENT_PORTRAIT);
  const landscapePlacement = JSON.stringify(DEFAULT_SIGNATURE_PLACEMENT_LANDSCAPE);

  const items: [
    string,
    string,
    string,
    string,
    'portrait' | 'landscape',
    string,
    string,
    string[],
    string
  ][] = [
    [
      'dtpl-sk-1',
      'TPL-SK',
      'surat_keputusan',
      'Surat Keputusan (SK) Pengangkatan & Penetapan',
      'portrait',
      'SURAT KEPUTUSAN PENGURUS NASIONAL',
      'Menimbang:\na. Bahwa dalam rangka kelancaran tata kelola organisasi {{nama_organisasi}}, dipandang perlu menetapkan keputusan resmi.\n\nMemutuskan & Menetapkan:\nPertama: Menetapkan {{penerima}} ({{unit_wilayah}}) sesuai ketentuan masa bakti {{angkatan}}.\nKedua: Keputusan ini berlaku sejak tanggal ditetapkan hingga {{masa_berlaku}}.',
      ['penerima', 'unit_wilayah', 'angkatan', 'masa_berlaku', 'nama_organisasi'],
      '[NNN]/DPBI/SK/[ROMAWI]/[TAHUN]',
    ],
    [
      'dtpl-und-1',
      'TPL-UND',
      'surat_undangan',
      'Surat Undangan Rapat / Kegiatan Resmi',
      'portrait',
      'SURAT UNDANGAN RESMI',
      'Dengan hormat,\nSehubungan dengan agenda {{perihal}} yang diselenggarakan oleh {{unit_wilayah}}, kami mengundang {{penerima}} untuk berkenan hadir dalam kegiatan tersebut.\n\nDemikian surat undangan ini disampaikan. Atas perhatian dan kehadirannya kami ucapkan terima kasih.',
      ['perihal', 'unit_wilayah', 'penerima'],
      '[NNN]/DPBI/UND/[ROMAWI]/[TAHUN]',
    ],
    [
      'dtpl-ks-1',
      'TPL-KS',
      'surat_kerja_sama',
      'Surat Kerja Sama & Kemitraan Lembaga',
      'portrait',
      'SURAT KERJA SAMA LEMBAGA',
      'Yang bertanda tangan di bawah ini mewakili {{nama_organisasi}} ({{unit_wilayah}}) menyampaikan kesepakatan kerja sama dengan {{penerima}} perihal {{perihal}} hingga {{masa_berlaku}} berdasarkan prinsip saling mendukung dan perlindungan pelajar.',
      ['nama_organisasi', 'unit_wilayah', 'penerima', 'perihal', 'masa_berlaku'],
      '[NNN]/DPBI/KS/[ROMAWI]/[TAHUN]',
    ],
    [
      'dtpl-ket-1',
      'TPL-KET',
      'surat_keterangan',
      'Surat Keterangan Aktif / Keanggotaan DPBI',
      'portrait',
      'SURAT KETERANGAN RESMI',
      'Sekretariat Nasional {{nama_organisasi}} menerangkan dengan sebenarnya bahwa {{penerima}} tercatat sebagai anggota/pengurus aktif pada {{unit_wilayah}} periode {{angkatan}} dan memiliki rekam administratif yang sah hingga {{masa_berlaku}}.',
      ['nama_organisasi', 'penerima', 'unit_wilayah', 'angkatan', 'masa_berlaku'],
      '[NNN]/DPBI/KET/[ROMAWI]/[TAHUN]',
    ],
    [
      'dtpl-pm-1',
      'TPL-PM',
      'surat_permohonan',
      'Surat Permohonan Izin / Narasumber / Sosialisasi',
      'portrait',
      'SURAT PERMOHONAN RESMI',
      'Kepada Yth. {{penerima}},\n\nMelalui surat ini, {{unit_wilayah}} {{nama_organisasi}} mengajukan permohonan terkait {{perihal}} demi mendukung program pembinaan pelajar berbudaya di Indonesia.',
      ['penerima', 'unit_wilayah', 'nama_organisasi', 'perihal'],
      '[NNN]/DPBI/PM-[SUBKODE]/[ROMAWI]/[TAHUN]',
    ],
    [
      'dtpl-st-1',
      'TPL-ST',
      'surat_tugas',
      'Surat Tugas Delegasi / Pendampingan Resmi',
      'portrait',
      'SURAT TUGAS RESMI',
      'Pimpinan {{nama_organisasi}} menugaskan {{penerima}} pada unit {{unit_wilayah}} ({{angkatan}}) untuk melaksanakan tugas organisasi secara penuh tanggung jawab hingga {{masa_berlaku}} dan menyampaikan laporan pelaksanaan.',
      ['nama_organisasi', 'penerima', 'unit_wilayah', 'angkatan', 'masa_berlaku'],
      '[NNN]/DPBI/ST/[ROMAWI]/[TAHUN]',
    ],
    [
      'dtpl-ba-1',
      'TPL-BA',
      'berita_acara',
      'Berita Acara Kegiatan / Serah Terima Jabatan',
      'portrait',
      'BERITA ACARA RESMI',
      'Pada hari ini telah dilangsungkan pencatatan resmi mengenai {{perihal}} di lingkungan {{unit_wilayah}} ({{angkatan}}). Berita acara ini disahkan sebagai dokumen autentik organisasi {{nama_organisasi}}.',
      ['perihal', 'unit_wilayah', 'angkatan', 'nama_organisasi'],
      '[NNN]/DPBI/BA/[ROMAWI]/[TAHUN]',
    ],
    [
      'dtpl-edr-1',
      'TPL-EDR',
      'surat_edaran',
      'Surat Edaran Kebijakan Nasional / Wilayah',
      'portrait',
      'SURAT EDARAN RESMI',
      'Kepada seluruh personel {{unit_wilayah}} ({{angkatan}}),\nSehubungan dengan {{perihal}}, seluruh jajaran diminta mematuhi pedoman operasional resmi {{nama_organisasi}} terhitung sejak tanggal penetapan hingga {{masa_berlaku}}.',
      ['unit_wilayah', 'angkatan', 'perihal', 'nama_organisasi', 'masa_berlaku'],
      '[NNN]/DPBI/EDR/[ROMAWI]/[TAHUN]',
    ],
    [
      'dtpl-pro-1',
      'TPL-PRO',
      'proposal',
      'Proposal Program / Kegiatan Resmi DPBI',
      'portrait',
      'LEMBAR PENGESAHAN PROPOSAL KEGIATAN',
      'Judul Kegiatan / Perihal: {{perihal}}\nPengusul / Unit: {{unit_wilayah}} ({{angkatan}})\n\nProposal ini memuat latar belakang, tujuan terukur, rencana keselamatan peserta (safeguarding), serta rancangan pelaporan kegiatan lapangan sesuai standar {{nama_organisasi}}.',
      ['perihal', 'unit_wilayah', 'angkatan', 'nama_organisasi'],
      '[NNN]/DPBI/PRO-[KEGIATAN]/[ROMAWI]/[TAHUN]',
    ],
    [
      'dtpl-sert-pk',
      'TPL-SERT-PK',
      'sertifikat',
      'Sertifikat Pengukuhan & Kelulusan Duta (PK)',
      'landscape',
      'SERTIFIKAT PENGUKUHAN DUTA PELAJAR BERBUDAYA',
      'Telah menyelesaikan rangkaian pembekalan, pengabdian, dan pelaporan kegiatan Duta Pelajar Berbudaya Indonesia pada {{unit_wilayah}} periode {{angkatan}} dengan dedikasi tinggi.',
      ['penerima', 'unit_wilayah', 'angkatan'],
      'DPBI/SERT/PK/[BATCH]/[TAHUN]/[NNN]',
    ],
    [
      'dtpl-sert-pg',
      'TPL-SERT-PG',
      'sertifikat',
      'Sertifikat Penghargaan Khusus / Narasumber (PG)',
      'landscape',
      'SERTIFIKAT PENGHARGAAN KHUSUS',
      'Atas kontribusi, dukungan, dan kepeloporan inspiratif dalam pengembangan budaya pelajar Nusantara bersama {{nama_organisasi}} ({{unit_wilayah}} — {{angkatan}}).',
      ['penerima', 'nama_organisasi', 'unit_wilayah', 'angkatan'],
      'DPBI/SERT/PG/[BATCH]/[TAHUN]/[NNN]',
    ],
    [
      'dtpl-sert-pt',
      'TPL-SERT-PT',
      'sertifikat',
      'Sertifikat Partisipasi / Peserta Kegiatan (PT)',
      'landscape',
      'SERTIFIKAT PARTISIPASI RESMI',
      'Telah berpartisipasi aktif dalam kegiatan resmi {{nama_organisasi}} wilayah {{unit_wilayah}} ({{angkatan}}) sebagai wujud komitmen pelajar berbudaya.',
      ['penerima', 'nama_organisasi', 'unit_wilayah', 'angkatan'],
      'DPBI/SERT/PT/[BATCH]/[TAHUN]/[NNN]',
    ],
  ];

  const stmt = db.prepare(
    `INSERT OR IGNORE INTO document_templates
     (id, code, document_kind, name, version, orientation, page_size, letterhead_title, letterhead_subtitle, body_template, footer_text, placeholders_json, default_placement_json, numbering_rule, is_active, created_by, created_at)
     VALUES (?, ?, ?, ?, 1, ?, 'A4', ?, 'DUTA PELAJAR BERBUDAYA INDONESIA (DPBI)', ?, ?, ?, ?, ?, 1, 'Sekretariat Nasional', ?)`
  );

  for (const [id, code, kind, name, ori, lh, body, phs, rule] of items) {
    stmt.run(
      id,
      code,
      kind,
      name,
      ori,
      lh,
      body,
      OFFICIAL_VERIFICATION_FOOTER_TEXT,
      JSON.stringify(phs),
      ori === 'landscape' ? landscapePlacement : portraitPlacement,
      rule,
      now
    );
  }
}

function bridgeLegacyDocuments(db: DatabaseSync, now: string) {
  const legacyDocs = db
    .prepare('SELECT * FROM documents WHERE soft_deleted_at IS NULL')
    .all() as Record<string, unknown>[];

  for (const d of legacyDocs) {
    const legId = String(d.id);
    const exists = db
      .prepare('SELECT id FROM official_documents WHERE legacy_document_id = ? OR document_number = ? LIMIT 1')
      .get(legId, String(d.document_number));
    if (exists) continue;

    const verId = `DPBI-VRF-LEG-${legId.replace(/[^a-zA-Z0-9]/g, '').toUpperCase()}`;
    const docId = `odoc-leg-${legId}`;
    const cat = String(d.category || '').toUpperCase();
    const kind = cat === 'SK' ? 'surat_keputusan' : cat === 'SERTIFIKAT' ? 'sertifikat' : 'surat_resmi';
    const typeCode = cat === 'SK' ? 'SK' : cat === 'SERTIFIKAT' ? 'PK' : 'INT';

    let fileHash: string | null = null;
    const fileId = d.file_id ? String(d.file_id) : null;
    if (fileId) {
      const sf = db.prepare('SELECT checksum_sha256 FROM stored_files WHERE id = ?').get(fileId) as
        | { checksum_sha256: string }
        | undefined;
      fileHash = sf?.checksum_sha256 ?? null;
    }

    const isIssued = String(d.status) === 'berlaku';
    const isRevoked = String(d.status) === 'dicabut';
    const lifecycle = isRevoked ? 'dicabut' : isIssued ? 'diterbitkan' : 'kedaluwarsa';

    db.prepare(
      `INSERT OR IGNORE INTO official_documents (
        id, verification_id, document_number, legacy_document_id, document_kind, type_code, activity_code,
        title, subject, description, issued_date, expires_at, issuer_user_id, issuer_name, signer_user_id, signer_name, signer_title,
        unit_or_region, province_code, recipient_name, batch_code, template_id, template_version, status, current_version,
        active_file_id, active_file_name, active_file_sha256, final_file_id, final_file_name, final_pdf_sha256,
        signature_trust_level, signature_placement_json, inspection_status, inspection_report_json,
        public_preview_allowed, private_scope, issued_at, approved_at, signed_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, 'usr-sekretariat', ?, 'usr-super', ?, 'Sekretariat Nasional / Pimpinan', 'Nasional', NULL, ?, 'A3', NULL, 1, ?, 1, ?, ?, ?, ?, ?, ?, 'internal_approval', ?, 'Lolos pemeriksaan otomatis', ?, 1, 'organisasi', ?, ?, ?, ?, ?)`
    ).run(
      docId,
      verId,
      String(d.document_number),
      legId,
      kind,
      typeCode,
      String(d.title),
      String(d.category || ''),
      String(d.notes || ''),
      String(d.issued_date || now.slice(0, 10)),
      d.expires_at ? String(d.expires_at) : null,
      String(d.issuer_name || 'Sekretariat Nasional'),
      String(d.issuer_name || 'Sekretariat Nasional'),
      String(d.owner_name || ''),
      lifecycle,
      fileId,
      d.file_name ? String(d.file_name) : null,
      fileHash,
      isIssued ? fileId : null,
      isIssued && d.file_name ? String(d.file_name) : null,
      isIssued ? fileHash : null,
      JSON.stringify(DEFAULT_SIGNATURE_PLACEMENT_PORTRAIT),
      JSON.stringify({ validFile: true, status: 'Lolos pemeriksaan otomatis', isIndicatorOnly: true, reasons: [] }),
      isIssued ? now : null,
      isIssued ? now : null,
      isIssued ? now : null,
      String(d.created_at || now),
      now
    );

    db.prepare(
      `INSERT OR IGNORE INTO document_verifications
       (id, document_id, verification_id, document_number, verify_url, final_pdf_sha256, is_public_active, check_count, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`
    ).run(
      `dv-${docId}`,
      docId,
      verId,
      String(d.document_number),
      buildVerificationUrl(verId),
      fileHash,
      lifecycle === 'diterbitkan' || lifecycle === 'dicabut' ? 1 : 0,
      now,
      now
    );
  }
}

function seedDemoOfficialDocumentsSync(db: DatabaseSync, now: string) {
  const existingCount = (
    db.prepare("SELECT COUNT(*) AS c FROM official_documents WHERE id LIKE 'odoc-demo-%'").get() as { c: number }
  ).c;
  if (existingCount > 0) return;

  const year = 2026;
  db.prepare(
    `INSERT OR IGNORE INTO document_number_sequences (category_key, period_key, last_seq, updated_at) VALUES (?, ?, ?, ?)`
  ).run('SURAT', String(year), 2, now);
  db.prepare(
    `INSERT OR IGNORE INTO document_number_sequences (category_key, period_key, last_seq, updated_at) VALUES (?, ?, ?, ?)`
  ).run('PROPOSAL', String(year), 1, now);
  db.prepare(
    `INSERT OR IGNORE INTO document_number_sequences (category_key, period_key, last_seq, updated_at) VALUES (?, ?, ?, ?)`
  ).run('SERT-PK-A1', String(year), 1, now);

  const docsSpec = [
    {
      id: 'odoc-demo-sk1',
      verId: 'DPBI-VRF-2026-SK0001',
      num: '001/DPBI/SK/VIII/2026',
      kind: 'surat_keputusan',
      typeCode: 'SK',
      actCode: null,
      title: 'SK Pengukuhan Duta & Pengurus Wilayah Angkatan III Tahun 2026',
      subject: 'Pengukuhan Resmi Angkatan III',
      desc: 'Surat Keputusan resmi pengangkatan dan penetapan Duta Pelajar Berbudaya Indonesia Angkatan III.',
      issuedDate: '2026-08-17',
      expiresAt: '2027-08-17',
      issuerId: 'usr-sekretariat',
      issuerName: 'Fajar Ramadhan (Simulasi)',
      signerId: 'usr-super',
      signerName: 'Raden Bagus Prasetyo (Simulasi)',
      signerTitle: 'Ketua Umum / Super Admin SATU DPBI',
      unit: 'Sekretariat Nasional',
      prov: '31',
      recipient: 'Pengurus Nasional, Koordinator Wilayah & Duta Angkatan III',
      batchCode: 'A3',
      tplId: 'dtpl-sk-1',
      status: 'diterbitkan',
      revPublic: null,
      revInternal: null,
    },
    {
      id: 'odoc-demo-cert1',
      verId: 'DPBI-VRF-2026-CRT001',
      num: 'DPBI/SERT/PK/A1/2026/001',
      kind: 'sertifikat',
      typeCode: 'PK',
      actCode: null,
      title: 'Sertifikat Pengukuhan Duta — Raka Pratama (Jawa Barat)',
      subject: 'Penghargaan Pengukuhan Angkatan III',
      desc: 'Sertifikat pengukuhan resmi Duta Pelajar Berbudaya Indonesia Provinsi Jawa Barat.',
      issuedDate: '2026-08-20',
      expiresAt: null,
      issuerId: 'usr-sekretariat',
      issuerName: 'Fajar Ramadhan (Simulasi)',
      signerId: 'usr-super',
      signerName: 'Raden Bagus Prasetyo (Simulasi)',
      signerTitle: 'Ketua Umum DPBI',
      unit: 'Jawa Barat',
      prov: '32',
      recipient: 'Raka Pratama (Simulasi)',
      batchCode: 'A1',
      tplId: 'dtpl-sert-pk',
      status: 'diterbitkan',
      revPublic: null,
      revInternal: null,
    },
    {
      id: 'odoc-demo-pro1',
      verId: 'DPBI-VRF-2026-PRO001',
      num: '001/DPBI/PRO-FPBI/VIII/2026',
      kind: 'proposal',
      typeCode: 'PRO',
      actCode: 'PRO-FPBI',
      title: 'Proposal Festival Pelajar Berbudaya Indonesia (FPBI) Nusantara',
      subject: 'Festival Pelajar Berbudaya Indonesia 2026',
      desc: 'Proposal resmi penyelenggaraan puncak Festival Pelajar Berbudaya Indonesia.',
      issuedDate: '2026-08-22',
      expiresAt: null,
      issuerId: 'usr-pengurus',
      issuerName: 'Niken Larasati (Simulasi)',
      signerId: 'usr-super',
      signerName: 'Raden Bagus Prasetyo (Simulasi)',
      signerTitle: 'Super Admin SATU DPBI',
      unit: 'Bidang Pendidikan & Kebudayaan',
      prov: '34',
      recipient: 'Panitia Nasional FPBI 2026',
      batchCode: 'A3',
      tplId: 'dtpl-pro-1',
      status: 'diterbitkan',
      revPublic: null,
      revInternal: null,
    },
    {
      id: 'odoc-demo-pending1',
      verId: 'DPBI-VRF-2026-PND001',
      num: null,
      kind: 'surat_tugas',
      typeCode: 'ST',
      actCode: null,
      title: 'Surat Tugas Delegasi Kunjungan Sekolah Jawa Barat',
      subject: 'Penugasan Sosialisasi Budaya Masuk Sekolah',
      desc: 'Pengajuan surat tugas resmi delegasi tim Jawa Barat menunggu persetujuan Super Admin.',
      issuedDate: '2026-09-05',
      expiresAt: '2026-12-30',
      issuerId: 'usr-korwil-jabar',
      issuerName: 'Siti Nurhaliza Putri (Simulasi)',
      signerId: 'usr-super',
      signerName: 'Raden Bagus Prasetyo (Simulasi)',
      signerTitle: 'Super Admin SATU DPBI',
      unit: 'Koordinator Wilayah Jawa Barat',
      prov: '32',
      recipient: 'Raka Pratama & Tim Jawa Barat',
      batchCode: 'A3',
      tplId: 'dtpl-st-1',
      status: 'menunggu_persetujuan_super_admin',
      revPublic: null,
      revInternal: null,
    },
    {
      id: 'odoc-demo-revoked1',
      verId: 'DPBI-VRF-2026-REV001',
      num: '002/DPBI/SK/VIII/2026',
      kind: 'surat_keputusan',
      typeCode: 'SK',
      actCode: null,
      title: 'SK Penunjukan Panitia Sementara (Telah Diganti SK Baru)',
      subject: 'SK Panitia Sementara',
      desc: 'Dokumen ini telah dicabut secara resmi dan digantikan oleh keputusan terbaru.',
      issuedDate: '2026-08-18',
      expiresAt: null,
      issuerId: 'usr-sekretariat',
      issuerName: 'Fajar Ramadhan (Simulasi)',
      signerId: 'usr-super',
      signerName: 'Raden Bagus Prasetyo (Simulasi)',
      signerTitle: 'Super Admin SATU DPBI',
      unit: 'Sekretariat Nasional',
      prov: '31',
      recipient: 'Tim Panitia Ad-Hoc',
      batchCode: 'A3',
      tplId: 'dtpl-sk-1',
      status: 'dicabut',
      revPublic: 'Dicabut secara administratif karena pembaruan susunan panitia resmi.',
      revInternal: 'Diganti melalui restrukturisasi tim per 25 Agustus 2026.',
    },
  ];

  for (const spec of docsSpec) {
    const pdf = saveSeedPdf(
      db,
      spec.title,
      spec.num || spec.verId,
      spec.desc,
      'dokumen_resmi',
      spec.issuerId
    );
    const pdfHashRow = db
      .prepare('SELECT checksum_sha256 FROM stored_files WHERE id = ?')
      .get(pdf.fileId) as { checksum_sha256: string };
    const isIssuedOrRevoked = spec.status === 'diterbitkan' || spec.status === 'dicabut';
    const placement =
      spec.kind === 'sertifikat'
        ? DEFAULT_SIGNATURE_PLACEMENT_LANDSCAPE
        : DEFAULT_SIGNATURE_PLACEMENT_PORTRAIT;

    db.prepare(
      `INSERT OR IGNORE INTO official_documents (
        id, verification_id, document_number, legacy_document_id, document_kind, type_code, activity_code,
        title, subject, description, issued_date, expires_at, issuer_user_id, issuer_name, signer_user_id, signer_name, signer_title,
        unit_or_region, province_code, recipient_name, batch_code, template_id, template_version, status, current_version,
        active_file_id, active_file_name, active_file_sha256, final_file_id, final_file_name, final_pdf_sha256,
        signature_trust_level, signature_placement_json, inspection_status, inspection_report_json,
        public_preview_allowed, private_scope, owner_user_id, submitted_at, approved_by_id, approved_by_name, approved_at, signed_at, issued_at,
        revoked_by_id, revoked_by_name, revoked_at, revocation_reason_public, revocation_reason_internal, created_at, updated_at
      ) VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, 1, ?, ?, ?, ?, ?, ?, 'satu_dpbi_internal_tte', ?, 'Lolos pemeriksaan otomatis', ?, 1, 'organisasi', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      spec.id,
      spec.verId,
      spec.num,
      spec.kind,
      spec.typeCode,
      spec.actCode,
      spec.title,
      spec.subject,
      spec.desc,
      spec.issuedDate,
      spec.expiresAt,
      spec.issuerId,
      spec.issuerName,
      spec.signerId,
      spec.signerName,
      spec.signerTitle,
      spec.unit,
      spec.prov,
      spec.recipient,
      spec.batchCode,
      spec.tplId,
      spec.status,
      pdf.fileId,
      pdf.fileName,
      pdfHashRow.checksum_sha256,
      isIssuedOrRevoked ? pdf.fileId : null,
      isIssuedOrRevoked ? pdf.fileName : null,
      isIssuedOrRevoked ? pdfHashRow.checksum_sha256 : null,
      JSON.stringify(placement),
      JSON.stringify({
        validFile: true,
        status: 'Lolos pemeriksaan otomatis',
        isIndicatorOnly: true,
        pageCount: 1,
        orientation: spec.kind === 'sertifikat' ? 'landscape' : 'portrait',
        reasons: [],
      }),
      spec.issuerId,
      now,
      isIssuedOrRevoked ? 'usr-super' : null,
      isIssuedOrRevoked ? 'Raden Bagus Prasetyo (Simulasi)' : null,
      isIssuedOrRevoked ? now : null,
      isIssuedOrRevoked ? now : null,
      isIssuedOrRevoked ? now : null,
      spec.status === 'dicabut' ? 'usr-super' : null,
      spec.status === 'dicabut' ? 'Raden Bagus Prasetyo (Simulasi)' : null,
      spec.status === 'dicabut' ? now : null,
      spec.revPublic,
      spec.revInternal,
      now,
      now
    );

    db.prepare(
      `INSERT OR IGNORE INTO document_versions
       (id, document_id, version_number, file_id, file_name, file_sha256, is_signed_final, inspection_status, inspection_report_json, change_note, uploaded_by_id, uploaded_by_name, created_at)
       VALUES (?, ?, 1, ?, ?, ?, ?, 'Lolos pemeriksaan otomatis', '{}', 'Versi awal resmi', ?, ?, ?)`
    ).run(
      `dver-${spec.id}`,
      spec.id,
      pdf.fileId,
      pdf.fileName,
      pdfHashRow.checksum_sha256,
      isIssuedOrRevoked ? 1 : 0,
      spec.issuerId,
      spec.issuerName,
      now
    );

    db.prepare(
      `INSERT OR IGNORE INTO document_verifications
       (id, document_id, verification_id, document_number, verify_url, final_pdf_sha256, is_public_active, check_count, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`
    ).run(
      `dverif-${spec.id}`,
      spec.id,
      spec.verId,
      spec.num,
      buildVerificationUrl(spec.verId),
      isIssuedOrRevoked ? pdfHashRow.checksum_sha256 : null,
      isIssuedOrRevoked ? 1 : 0,
      now,
      now
    );

    if (isIssuedOrRevoked) {
      db.prepare(
        `INSERT OR IGNORE INTO document_signatures
         (id, document_id, version_number, signer_user_id, signer_name, signer_title, trust_level, provider_code, provider_ref, placement_json, document_hash_sha256, reauth_verified, signed_at, created_at)
         VALUES (?, ?, 1, 'usr-super', ?, ?, 'satu_dpbi_internal_tte', 'satu_dpbi_internal', ?, ?, ?, 1, ?, ?)`
      ).run(
        `dsig-${spec.id}`,
        spec.id,
        spec.signerName,
        spec.signerTitle,
        `SATU-TTE-${spec.verId}`,
        JSON.stringify(placement),
        pdfHashRow.checksum_sha256,
        now,
        now
      );
    }

    db.prepare(
      `INSERT OR IGNORE INTO document_audit_logs
       (id, document_id, batch_id, action, from_status, to_status, version_number, actor_user_id, actor_name, actor_role, note, metadata_json, created_at)
       VALUES (?, ?, NULL, ?, NULL, ?, 1, ?, ?, 'super_admin', ?, '{}', ?)`
    ).run(
      `daud-${spec.id}`,
      spec.id,
      spec.status === 'dicabut'
        ? 'REVOKE_OFFICIAL_DOCUMENT'
        : isIssuedOrRevoked
        ? 'ISSUE_AND_SIGN_DOCUMENT'
        : 'SUBMIT_FOR_APPROVAL',
      spec.status,
      spec.issuerId,
      spec.issuerName,
      spec.desc,
      now
    );
  }

  // Sample draft certificate batch
  db.prepare(
    `INSERT OR IGNORE INTO document_batches
     (id, title, document_kind, template_id, template_version, cert_type_code, batch_code, year, signer_user_id, signer_name, signer_title, unit_or_region, source_file_name, column_mapping_json, total_rows, valid_rows, duplicate_rows, invalid_rows, issued_count, failed_count, status, created_by_id, created_by_name, created_at, updated_at)
     VALUES ('batch-demo-1', 'Batch Sertifikat Partisipasi Simposium Nasional 2026', 'sertifikat', 'dtpl-sert-pt', 1, 'PT', 'A3', 2026, 'usr-super', 'Raden Bagus Prasetyo (Simulasi)', 'Ketua Umum DPBI', 'Nasional', 'peserta-simposium-demo.csv', '{"recipientName":"nama_penerima"}', 2, 2, 0, 0, 0, 0, 'menunggu_persetujuan_super_admin', 'usr-sekretariat', 'Fajar Ramadhan (Simulasi)', ?, ?)`
  ).run(now, now);

  db.prepare(
    `INSERT OR IGNORE INTO document_batch_items
     (id, batch_id, row_index, idempotency_key, recipient_name, cert_type_code, batch_code, year, activity_name, issued_date, signer_title, notes, status, created_at, updated_at)
     VALUES (?, 'batch-demo-1', ?, ?, ?, 'PT', 'A3', 2026, 'Simposium Nasional Pelajar Berbudaya 2026', '2026-09-10', 'Ketua Umum DPBI', 'Peserta Aktif', 'menunggu', ?, ?)`
  ).run('bitem-demo-1', 1, 'batch-demo-1-row-1', 'Sekar Arum Sari', now, now);
  db.prepare(
    `INSERT OR IGNORE INTO document_batch_items
     (id, batch_id, row_index, idempotency_key, recipient_name, cert_type_code, batch_code, year, activity_name, issued_date, signer_title, notes, status, created_at, updated_at)
     VALUES (?, 'batch-demo-1', ?, ?, ?, 'PT', 'A3', 2026, 'Simposium Nasional Pelajar Berbudaya 2026', '2026-09-10', 'Ketua Umum DPBI', 'Peserta Aktif', 'menunggu', ?, ?)`
  ).run('bitem-demo-2', 2, 'batch-demo-1-row-2', 'Raka Pratama', now, now);

  // v4.7.0 Seed: Dynamic Forms, Blog CMS, Curated Gallery, Approved FAQs, Duta Portfolio & War Room Brief
  db.prepare(
    `INSERT OR IGNORE INTO dynamic_forms
     (id, slug, title, category, description, fields_json, status, is_public, quota, province_code, created_by_id, created_by_name, created_at, updated_at)
     VALUES ('df-demo-1', 'pendaftaran-relawan-budaya-2026', 'Pendaftaran Relawan Literasi Budaya Daerah 2026', 'rekruitmen', 'Formulir terbuka bagi pelajar dan pemuda yang ingin berpartisipasi pada program literasi budaya daerah bersama DPBI.', ?, 'aktif', 1, 250, NULL, 'usr-sekretariat', 'Fajar Ramadhan (Simulasi)', ?, ?)`
  ).run(
    JSON.stringify([
      { key: 'asalSekolah', label: 'Asal Sekolah / Perguruan Tinggi', type: 'text', required: true, placeholder: 'Contoh: SMAN 1 Yogyakarta' },
      { key: 'minatBidang', label: 'Minat Kontribusi', type: 'select', required: true, options: ['Literasi Aksara & Bahasa Daerah', 'Dokumentasi Budaya Visual', 'Pendampingan Komunitas'] },
      { key: 'motivasi', label: 'Motivasi Singkat', type: 'textarea', required: true, placeholder: 'Ceritakan komitmen kontribusi budaya Anda' },
    ]),
    now,
    now
  );

  db.prepare(
    `INSERT OR IGNORE INTO dynamic_forms
     (id, slug, title, category, description, fields_json, status, is_public, quota, province_code, created_by_id, created_by_name, created_at, updated_at)
     VALUES ('df-demo-2', 'aspirasi-program-pelajar-daerah', 'Survei Aspirasi Program Pelajar Berbudaya', 'survei', 'Jaring aspirasi pelajar lintas provinsi untuk prioritas program kerja budaya semester berikutnya.', ?, 'aktif', 1, NULL, NULL, 'usr-sekretariat', 'Fajar Ramadhan (Simulasi)', ?, ?)`
  ).run(
    JSON.stringify([
      { key: 'topikPrioritas', label: 'Topik Budaya Prioritas', type: 'select', required: true, options: ['Pelestarian Bahasa Ibu', 'Etika Digital & Literasi', 'Festival Kesenian Pelajar', 'Kepemimpinan Berbudaya'] },
      { key: 'saranKegiatan', label: 'Usulan Format Kegiatan', type: 'textarea', required: false, placeholder: 'Lokakarya, pameran, atau forum daring' },
    ]),
    now,
    now
  );

  db.prepare(
    `INSERT OR IGNORE INTO blog_posts
     (id, slug, title, subtitle, content_type, category, excerpt, body_markdown, thumbnail_url, seo_title, seo_description, author_id, author_name, author_bio, article_kind, bibliography, reading_minutes, is_featured, status, published_at, written_at, province_code, created_at, updated_at)
     VALUES ('blg-demo-1', 'pedoman-verifikasi-sertifikat-digital-qr', 'Pedoman Verifikasi Keaslian Sertifikat & Surat Resmi Melalui QR SATU DPBI', 'Panduan mendalam tata cara pemeriksaan dokumen digital DPBI dengan tanda tangan elektronik internal dan SHA-256.', 'artikel', 'Edukasi & Tata Kelola', 'Setiap sertifikat dan surat keputusan resmi DPBI kini dilengkapi QR verifikasi langsung dengan penanda SHA-256 anti-manipulasi.', '# Mengapa Verifikasi Digital Penting?\n\nSeluruh sertifikat dan surat resmi yang diterbitkan melalui Pusat Dokumen Resmi SATU DPBI memiliki kode verifikasi unik serta QR digital.\n\n## Langkah Pemeriksaan Mandiri\n\n1. Buka halaman **Verifikasi Dokumen (/verify)**.\n2. Pindai QR pada dokumen atau unggah berkas PDF resmi untuk pencocokan SHA-256.\n3. Pastikan status menunjukkan **Terverifikasi & Aktif** dengan nomor dokumen dan tanggal pengesahan yang sesuai.\n\n> Transparansi dokumen memastikan integritas organisasi pelajar di seluruh 38 provinsi tetap terjaga.', '/assets/aistudio/assets-dokumen_524c5c68.png', 'Verifikasi Dokumen Resmi SATU DPBI', 'Panduan resmi pemeriksaan keaslian surat dan sertifikat DPBI via /verify.', 'usr-super', 'Raden Bagus Prasetyo (Simulasi)', 'Pengelola sistem administrasi terpadu dan arsitektur verifikasi naskah resmi DPBI.', 'edukasi', 'Pedoman Tata Persuratan Nasional SATU DPBI v4.9; Standar Hashing Integritas SHA-256.', 2, 1, 'diterbitkan', ?, ?, NULL, ?, ?)`
  ).run(now, now, now, now);

  db.prepare(
    `INSERT OR IGNORE INTO blog_posts
     (id, slug, title, subtitle, content_type, category, excerpt, body_markdown, thumbnail_url, seo_title, seo_description, reporter_name, editor_reviewer_name, event_location, event_date, who_text, what_text, when_text, where_text, why_text, how_text, source_references, interviewees_json, interview_quotes_json, author_id, author_name, reading_minutes, is_featured, status, published_at, province_code, created_at, updated_at)
     VALUES ('blg-demo-2', 'sinergi-duta-pelajar-38-provinsi', 'Sinergi Koordinasi 38 Provinsi Duta Pelajar Berbudaya Indonesia', 'Konsolidasi program literasi budaya pelajar dan pelaporan kegiatan lapangan lintas wilayah.', 'berita', 'Kegiatan Nasional', 'Penguatan kolaborasi lintas wilayah antara Pengurus Nasional, Koordinator Wilayah, dan Duta Pelajar.', 'Melalui koordinasi terpadu lintas 38 provinsi, Duta Pelajar Berbudaya Indonesia terus mendorong gerakan pelajar yang berakar pada nilai kearifan lokal sekaligus adaptif terhadap perkembangan teknologi digital.\n\nSetiap laporan kegiatan lapangan (LKL) yang terverifikasi menjadi dasar evaluasi dampak budaya secara transparan dan akuntabel.', '/assets/aistudio/assets-bersama_e0ffac58.png', 'Sinergi 38 Provinsi DPBI', 'Kolaborasi program budaya Duta Pelajar Berbudaya Indonesia di 38 provinsi.', 'Fajar Ramadhan (Simulasi)', 'Niken Larasati (Simulasi)', 'Jakarta & Daring 38 Provinsi', '2026-11-22', 'Pengurus Nasional, Koordinator Wilayah, dan Duta Pelajar 38 Provinsi', 'Rapat Koordinasi Nasional dan sinkronisasi program literasi budaya pelajar', '22 November 2026 pukul 19:00 WIB', 'Sekretariat Nasional Jakarta & Konferensi Daring Nasional', 'Menyatukan standar pelaporan LKL, perlindungan pelajar, dan agenda budaya semester berjalan', 'Dilaksanakan secara hibrida dengan sesi pleno dan evaluasi capaian tiap wilayah', 'Notula Rakornas DPBI 2026; Rekapitulasi LKL Triwulan IV', ?, ?, 'usr-sekretariat', 'Fajar Ramadhan (Simulasi)', 2, 1, 'diterbitkan', ?, NULL, ?, ?)`
  ).run(
    JSON.stringify(['Fajar Ramadhan (Sekretariat Nasional)', 'Siti Nurhaliza Putri (Korwil Jawa Barat)']),
    JSON.stringify([{ speaker: 'Fajar Ramadhan', role: 'Sekretariat Nasional', quote: 'Setiap LKL yang terverifikasi menjadi dasar dampak nyata gerakan pelajar berbudaya.' }]),
    now,
    now,
    now
  );

  db.prepare(
    `INSERT OR IGNORE INTO curated_gallery
     (id, title, caption, album_name, event_name, photographer_name, province_code, program_slug, image_url, photo_credit, usage_rights, pii_screened, moderation_status, is_public, allow_download, uploaded_by_id, uploaded_by_name, created_at, updated_at)
     VALUES ('gal-demo-1', 'Ilustrasi Kolaborasi Pelajar Berbudaya Nasional', 'Dokumentasi visual agenda kolaborasi lintas provinsi dalam penguatan karakter pelajar.', 'Galeri Nusantara', 'Rapat Koordinasi Nasional DPBI', 'Tim Media & Publikasi DPBI', '31', 'literasi-budaya-daerah', '/assets/aistudio/assets-bersama_e0ffac58.png', 'Tim Media & Publikasi DPBI', 'Hak Publikasi Resmi DPBI', 1, 'disetujui', 1, 1, 'usr-sekretariat', 'Fajar Ramadhan (Simulasi)', ?, ?)`
  ).run(now, now);

  db.prepare(
    `INSERT OR IGNORE INTO curated_gallery
     (id, title, caption, album_name, event_name, photographer_name, province_code, program_slug, image_url, photo_credit, usage_rights, pii_screened, moderation_status, is_public, allow_download, uploaded_by_id, uploaded_by_name, created_at, updated_at)
     VALUES ('gal-demo-2', 'Sistem Tata Kelola Naskah & Verifikasi Resmi', 'Alur tata persuratan elektronik dan sertifikasi digital berbasis SHA-256.', 'Tata Kelola Digital', 'Peluncuran Pusat Dokumen Resmi', 'Sekretariat Nasional DPBI', '34', 'digitalisasi-budaya', '/assets/aistudio/assets-dokumen_524c5c68.png', 'Sekretariat Nasional DPBI', 'Hak Publikasi Resmi DPBI', 1, 'disetujui', 1, 1, 'usr-sekretariat', 'Fajar Ramadhan (Simulasi)', ?, ?)`
  ).run(now, now);

  db.prepare(
    `INSERT OR IGNORE INTO faq_candidates
     (id, source_ticket_id, question, answer, category, pii_scrubbed, status, approved_by_name, approved_at, created_by_name, created_at, updated_at)
     VALUES ('faq-demo-1', NULL, 'Bagaimana cara memverifikasi keaslian sertifikat atau surat tugas DPBI?', 'Buka halaman /verify lalu masukkan Kode Verifikasi (contoh: DPBI-VER-...), pindai kode QR melalui kamera, atau unggah berkas PDF resmi untuk memverifikasi checksum SHA-256 secara langsung.', 'Verifikasi Dokumen', 1, 'disetujui', 'Raden Bagus Prasetyo (Simulasi)', ?, 'Sekretariat Nasional', ?, ?)`
  ).run(now, now, now);

  db.prepare(
    `INSERT OR IGNORE INTO faq_candidates
     (id, source_ticket_id, question, answer, category, pii_scrubbed, status, approved_by_name, approved_at, created_by_name, created_at, updated_at)
     VALUES ('faq-demo-2', NULL, 'Mengapa saya masih bisa mengedit draf LKL saat koneksi internet terputus?', 'SATU DPBI menyediakan penyimpanan draf lokal sementara. Setelah perangkat kembali terhubung ke internet, tekan tombol Sinkronkan Sekarang untuk mengirim draf dengan pengecekan konflik versi otomatis.', 'LKL & Offline', 1, 'disetujui', 'Raden Bagus Prasetyo (Simulasi)', ?, 'Sekretariat Nasional', ?, ?)`
  ).run(now, now, now);

  db.prepare(
    `INSERT OR IGNORE INTO faq_candidates
     (id, source_ticket_id, question, answer, category, pii_scrubbed, status, approved_by_name, approved_at, created_by_name, created_at, updated_at)
     VALUES ('faq-demo-3', NULL, 'Berapa lama masa akses arsip bagi akun berstatus Alumni?', 'Akun Alumni memperoleh jendela akses arsip terbatas selama 30 hari sejak masa bakti berakhir untuk mengunduh sertifikat dan riwayat kegiatan resmi.', 'Keanggotaan & Alumni', 1, 'disetujui', 'Raden Bagus Prasetyo (Simulasi)', ?, 'Sekretariat Nasional', ?, ?)`
  ).run(now, now, now);

  db.prepare(
    `INSERT OR IGNORE INTO war_room_briefs
     (id, province_code, province_name, title, agenda, notes, decision_summary, pic_user_id, pic_name, due_date, priority, status, created_by_id, created_by_name, created_at, updated_at)
     VALUES ('wrb-demo-1', '32', 'Jawa Barat', 'Sinkronisasi Verifikasi LKL & Persiapan Festival Pelajar Wilayah', 'Memastikan seluruh proposal yang melewati SLA 72 jam segera ditindaklanjuti dan laporan LKL bulan berjalan tervalidasi.', 'Koordinator Wilayah Jawa Barat memantau antrean 3 kegiatan sekolah binaan.', 'Prioritaskan pemeriksaan dokumen lampiran sebelum akhir pekan.', 'usr-korwil-jabar', 'Bagas Prakoso (Simulasi)', '2026-12-20', 'tinggi', 'terbuka', 'usr-super', 'Raden Bagus Prasetyo (Simulasi)', ?, ?)`
  ).run(now, now);
}

/**
 * Upgrades seeded demo official documents with full crisp pdf-lib vector PDFs, centered-logo QR codes,
 * positioned internal TTE stamps, and mandatory official footers on server boot.
 */
export async function ensureOfficialDemoPdfFiles(db: DatabaseSync): Promise<void> {
  if (!IS_DEMO_MODE) return;
  const rows = db
    .prepare(
      `SELECT od.*, sf.stored_name, sf.size_bytes
       FROM official_documents od
       LEFT JOIN stored_files sf ON sf.id = od.active_file_id
       WHERE od.id LIKE 'odoc-demo-%'`
    )
    .all() as Record<string, unknown>[];

  for (const row of rows) {
    // Skip if already upgraded to full pdf-lib stamped PDF (> 2500 bytes)
    if (Number(row.size_bytes || 0) > 2500) continue;
    const storedName = row.stored_name ? String(row.stored_name) : '';
    const fileId = row.active_file_id ? String(row.active_file_id) : '';
    if (!storedName || !fileId) continue;

    try {
      const kind = String(row.document_kind) as 'surat_keputusan' | 'sertifikat' | 'proposal' | 'surat_tugas';
      const orientation = kind === 'sertifikat' ? 'landscape' : 'portrait';
      const baseBuf = await generateOfficialTemplatePdf({
        documentKind: kind,
        title: String(row.title),
        documentNumber: row.document_number ? String(row.document_number) : null,
        verificationId: String(row.verification_id),
        subject: row.subject ? String(row.subject) : undefined,
        recipientName: row.recipient_name ? String(row.recipient_name) : undefined,
        unitOrRegion: row.unit_or_region ? String(row.unit_or_region) : 'Nasional',
        batchCode: row.batch_code ? String(row.batch_code) : undefined,
        issuedDate: String(row.issued_date),
        expiresAt: row.expires_at ? String(row.expires_at) : null,
        signerName: String(row.signer_name),
        signerTitle: String(row.signer_title),
        bodyText: String(row.description || row.title),
        orientation,
      });

      let finalBuf = baseBuf;
      let finalHash = sha256(baseBuf);
      const isSigned = ['diterbitkan', 'dicabut'].includes(String(row.status));

      if (isSigned && row.document_number) {
        const stamped = await stampSignatureAndQrOnPdf(baseBuf, {
          documentNumber: String(row.document_number),
          verificationId: String(row.verification_id),
          signerName: String(row.signer_name),
          signerTitle: String(row.signer_title),
          trustLevel: 'satu_dpbi_internal_tte',
          signedAtIso: String(row.signed_at || row.created_at),
          placement: JSON.parse(String(row.signature_placement_json || '{}')),
          stampFooterIfMissing: false,
        });
        finalBuf = stamped.finalPdfBuffer;
        finalHash = stamped.sha256Hex;
      }

      const fullPath = path.join(PRIVATE_STORAGE_DIR, path.basename(storedName));
      fs.writeFileSync(fullPath, finalBuf);

      db.prepare('UPDATE stored_files SET size_bytes = ?, checksum_sha256 = ? WHERE id = ?').run(
        finalBuf.length,
        finalHash,
        fileId
      );
      db.prepare(
        `UPDATE official_documents
         SET active_file_sha256 = ?,
             final_pdf_sha256 = CASE WHEN status IN ('diterbitkan', 'dicabut') THEN ? ELSE final_pdf_sha256 END
         WHERE id = ?`
      ).run(finalHash, finalHash, String(row.id));
      db.prepare('UPDATE document_versions SET file_sha256 = ? WHERE document_id = ? AND version_number = 1').run(
        finalHash,
        String(row.id)
      );
      if (isSigned) {
        db.prepare('UPDATE document_verifications SET final_pdf_sha256 = ? WHERE document_id = ?').run(
          finalHash,
          String(row.id)
        );
        db.prepare('UPDATE document_signatures SET document_hash_sha256 = ? WHERE document_id = ?').run(
          finalHash,
          String(row.id)
        );
      }
    } catch {
      // keep existing file on non-fatal PDF upgrade skip
    }
  }
}


