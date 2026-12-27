import fs from 'node:fs';
import path from 'node:path';

const OUT_DIR = path.resolve(process.cwd(), 'docs/pedoman-induk/diagrams');
fs.mkdirSync(OUT_DIR, { recursive: true });

const C = {
  navy: '#0F294A',
  navyMid: '#1D4478',
  blue: '#0284C7',
  blueLight: '#E0F2FE',
  gold: '#B48327',
  goldBg: '#FEF7E6',
  slate: '#334155',
  muted: '#64748B',
  border: '#CBD5E1',
  bg: '#F8FAFC',
  white: '#FFFFFF',
  green: '#047857',
  greenBg: '#ECFDF5',
  red: '#B91C1C',
  redBg: '#FEF2F2',
};

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function wrapSvg(width: number, height: number, title: string, body: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="${esc(title)}">
  <defs>
    <marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="${C.navyMid}" />
    </marker>
    <marker id="arrow-gold" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="${C.gold}" />
    </marker>
    <marker id="arrow-red" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="${C.red}" />
    </marker>
    <style>
      .t-h { font-family: 'DejaVu Sans', 'Liberation Sans', Arial, sans-serif; font-size: 11px; font-weight: 700; fill: ${C.navy}; }
      .t-hw { font-family: 'DejaVu Sans', 'Liberation Sans', Arial, sans-serif; font-size: 11px; font-weight: 700; fill: #FFFFFF; }
      .t-b { font-family: 'DejaVu Sans', 'Liberation Sans', Arial, sans-serif; font-size: 9.2px; fill: ${C.slate}; }
      .t-bw { font-family: 'DejaVu Sans', 'Liberation Sans', Arial, sans-serif; font-size: 9.2px; fill: #E2E8F0; }
      .t-badge { font-family: 'DejaVu Sans', 'Liberation Sans', Arial, sans-serif; font-size: 8.8px; font-weight: 700; fill: ${C.gold}; }
    </style>
  </defs>
  <rect x="0" y="0" width="${width}" height="${height}" rx="12" fill="${C.bg}" stroke="${C.border}" stroke-width="1.5" />
  <rect x="0" y="0" width="${width}" height="46" rx="12" fill="${C.navy}" />
  <rect x="0" y="34" width="${width}" height="12" fill="${C.navy}" />
  <rect x="0" y="46" width="${width}" height="3" fill="${C.gold}" />
  <text x="20" y="29" style="font-family: 'DejaVu Sans', Arial, sans-serif; font-size: 13.5px; font-weight: 700; fill: #FFFFFF;">${esc(title)}</text>
  <text x="${width - 20}" y="28" text-anchor="end" style="font-family: 'DejaVu Sans', Arial, sans-serif; font-size: 10px; font-weight: 600; fill: #FDE68A;">SATU DPBI v4.13.0</text>
  ${body}
</svg>`;
}

function box(x: number, y: number, w: number, h: number, title: string, lines: string[], opts?: { fill?: string; stroke?: string; header?: boolean; tag?: string }): string {
  const fill = opts?.fill ?? C.white;
  const stroke = opts?.stroke ?? C.navyMid;
  const isHeader = opts?.header ?? false;
  const textClass = isHeader ? 't-hw' : 't-h';
  const subClass = isHeader ? 't-bw' : 't-b';
  const lineSvg = lines
    .map((l, idx) => `<text x="${x + 11}" y="${y + (opts?.tag ? 43 : 36) + idx * 13.5}" class="${subClass}">${esc(l)}</text>`)
    .join('\n');
  return `
  <g data-box="1">
    <rect x="${x}" y="${y}" width="${w}" height="${h}" rx="8" fill="${fill}" stroke="${stroke}" stroke-width="1.5" />
    ${opts?.tag ? `<text x="${x + 11}" y="${y + 15}" class="t-badge">${esc(opts.tag)}</text>` : ''}
    <text x="${x + 11}" y="${y + (opts?.tag ? 28 : 20)}" class="${textClass}">${esc(title)}</text>
    ${lineSvg}
  </g>`;
}

function line(x1: number, y1: number, x2: number, y2: number, label?: string, color = C.navyMid, marker = 'arrow'): string {
  const mx = (x1 + x2) / 2;
  const my = (y1 + y2) / 2;
  return `
  <line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${color}" stroke-width="1.7" marker-end="url(#${marker})" />
  ${label ? `<rect x="${mx - label.length * 2.9 - 6}" y="${my - 8.5}" width="${label.length * 5.8 + 12}" height="15" rx="4" fill="${C.white}" stroke="${C.border}" stroke-width="0.8" />
  <text x="${mx}" y="${my + 2.5}" text-anchor="middle" style="font-family: 'DejaVu Sans', Arial, sans-serif; font-size: 8.5px; font-weight: 600; fill: ${C.navy};">${esc(label)}</text>` : ''}`;
}

// 1. Struktur Organisasi DPBI
const d1 = wrapSvg(960, 565, 'Diagram 1 — Bagan Struktur Organisasi DPBI & Pemetaan Kewenangan', `
  ${box(310, 64, 340, 72, 'Naungan Yayasan (Konteks: YASSPI)', ['Dewan Pembina Yayasan · Penanggung Jawab Organisasi', 'Otoritas legalitas kelembagaan & pengawasan kepatuhan'], { fill: C.navy, stroke: C.gold, header: true, tag: 'TINGKAT PEMBINAAN' })}
  ${line(480, 136, 480, 168)}
  ${box(90, 168, 330, 72, 'Founder & Co-Founder DPBI', ['Unit Kepemimpinan Historis & Arah Gerakan', 'Role teknis aplikasi: Super Admin / Penanggung Jawab'], { fill: C.goldBg, stroke: C.gold, tag: 'PIMPINAN PENDIRI' })}
  ${box(540, 168, 330, 72, 'Super Admin & Wakil Super Admin', ['Kendali Penuh Aplikasi SATU DPBI (sistem:*)', 'Bypass TPA teraudit, Backup WAL, API Key, Lock Akun'], { fill: C.blueLight, stroke: C.blue, tag: 'OTORITAS TEKNIS TERTINGGI' })}
  ${line(420, 204, 540, 204, 'Mandat Teknis', C.gold, 'arrow-gold')}
  ${line(255, 240, 255, 276)}
  ${line(705, 240, 705, 276)}
  ${box(40, 276, 425, 114, 'Pengurus Nasional — 6 Bidang Resmi (OFFICIAL_BIDANGS)', ['01. Administrasi & Organisasi    02. Program & Operasional', '03. Pengembangan Wilayah         04. Pendidikan & Kebudayaan', '05. Hubungan & Kemitraan         06. Media, Publikasi & Teknologi', 'Meninjau & menyetujui proposal risiko sedang/tinggi & lintas provinsi'], { fill: C.white, stroke: C.navyMid })}
  ${box(495, 276, 425, 114, 'Sekretariat Nasional (sekretariat_nasional)', ['Verifikasi akun & personalia nasional, impor massal CSV/XLSX', 'Penomoran surat, sertifikat massal ZIP, pengelolaan CMS publik', 'Pengecekan laporan Koordinator & pengajuan penutupan angkatan'], { fill: C.white, stroke: C.navyMid })}
  ${line(255, 390, 255, 426)}
  ${line(705, 390, 705, 426)}
  ${box(40, 426, 290, 108, 'Koordinator Wilayah (38 Provinsi)', ['role: koordinator_wilayah (isolasi 1 prov)', 'Pengajuan akun Duta, verifikasi LKL,', 'laporan bulanan, approval proposal lokal,', 'dan pengelolaan ruang chat wilayah'], { fill: C.white, stroke: C.blue })}
  ${box(350, 426, 295, 108, 'Duta Pelajar & Alumni (Kohort Batch)', ['role: duta (aktif) -> alumni (jendela 30h)', 'Pelaksana program, Proposal, LKL, Portofolio', 'Wajib verifikasi dokumen pribadi;', 'tidak tercampur dengan kohort Non-Duta'], { fill: C.greenBg, stroke: C.green })}
  ${box(665, 426, 255, 108, 'Mitra Eksternal & Non-Duta', ['Portal Mitra terpisah (dpbi_partner_sid)', 'Staf/Pengurus Struktural Non-Duta:', 'users.batch_id=NULL &', 'personnel.batch_id="" (di luar kuota batch)'], { fill: C.goldBg, stroke: C.gold })}
`);
fs.writeFileSync(path.join(OUT_DIR, '01-struktur-organisasi-dpbi.svg'), d1);

// 2. Siklus Hidup Duta
const d2 = wrapSvg(960, 535, 'Diagram 2 — Siklus Hidup Duta Pelajar Berbudaya Indonesia (15 Tahap)', `
  ${box(32, 70, 205, 76, '1-3. Pendaftaran & Seleksi', ['Calon peserta masuk antrean', 'account_requests / Impor XLSX', 'Data awal menunggu periksa'], { fill: C.white })}
  ${line(237, 108, 265, 108)}
  ${box(265, 70, 205, 76, '4-5. Pengumuman & Akun', ['Undangan token sekali pakai', 'Aktivasi di /aktivasi -> status', 'akun aktif & personnel terhubung'], { fill: C.blueLight, stroke: C.blue })}
  ${line(470, 108, 498, 108)}
  ${box(498, 70, 205, 76, '6-7. Kode Anggota & Batch', ['ID CSPRNG DPBI-YYYY-XXXXXXXX', 'Penetapan batch aktif + provinsi', 'Sync otomatis chat room wilayah'], { fill: C.white })}
  ${line(703, 108, 730, 108)}
  ${box(730, 70, 198, 76, '8. Pembekalan & Verifikasi', ['Dokumen: menunggu_verifikasi', 'Diperiksa Korwil/Seknas -> sah', 'Status docs terpisah dari akun'], { fill: C.goldBg, stroke: C.gold })}
  ${line(829, 146, 829, 184)}
  ${box(718, 184, 210, 84, '9-10. Penugasan & LKL', ['Ajukan Proposal -> Program Aktif', 'Pelaksanaan Daring / Luring', 'Lapor LKL + bukti foto/PDF/GPS'], { fill: C.white })}
  ${line(718, 226, 682, 226)}
  ${box(472, 184, 210, 84, '11-12. Verifikasi & SK Resmi', ['Korwil/Nasional verifikasi LKL', 'Penerbitan SK/Surat Tugas resmi', 'Pembubuhan TTE Internal + QR'], { fill: C.white })}
  ${line(472, 226, 436, 226)}
  ${box(226, 184, 210, 84, '13. Sertifikasi & Benefit', ['Sertifikat tunggal / Batch ZIP', 'Tertaut recipient_personnel_id', 'Verifikasi publik /verify/:id'], { fill: C.greenBg, stroke: C.green })}
  ${line(226, 226, 192, 226)}
  ${box(32, 184, 160, 84, '14. Mutasi / Cuti', ['Aktif / Nonaktif /', 'Ditangguhkan /', 'Pindah Wilayah'], { fill: C.white })}
  ${line(112, 268, 112, 306)}
  ${box(32, 306, 430, 106, '15. Transisi Alumni (Jendela Akses 30 Hari)', ['Saat batch selesai / mutasi -> alumni_access_expires_at = +30 hari', 'Pengingat H-7, H-3, Hari Terakhir; ekspor arsip & sertifikat (/alumni)', 'Hari ke-31: account_status = arsip_terkunci', '(dapat diperpanjang sementara oleh Super Admin)'], { fill: C.navy, stroke: C.gold, header: true })}
  ${box(482, 306, 446, 106, 'Pemisahan 3 Dimensi Status (Prinsip Keamanan Data)', ['1. Status Akun (users.account_status): menunggu_persetujuan, aktif,', '   ditangguhkan, arsip_terkunci', '2. Status Keanggotaan (personnel_status/role): aktif, cuti, nonaktif, alumni', '3. Status Dokumen: menunggu_verifikasi, sah, revisi, ditolak'], { fill: C.white, stroke: C.red })}
  ${box(32, 430, 896, 76, 'Aturan Isolasi Kohort Non-Duta (v4.13.0)', ['Peran struktural (Super Admin, Wakil, Penanggung Jawab, Pengurus Nasional, Sekretariat Nasional, Korwil) & Mitra memiliki', 'personnel.batch_id = "" dan users.batch_id = NULL. Mereka TIDAK dihitung dalam kuota Duta Angkatan dan ditampilkan terpisah', 'pada tab Hierarki Angkatan -> Staf Struktural / Non-Duta.'], { fill: C.goldBg, stroke: C.gold })}
`);
fs.writeFileSync(path.join(OUT_DIR, '02-siklus-hidup-duta.svg'), d2);

// 3. Alur Pengajuan dan Persetujuan
const d3 = wrapSvg(960, 505, 'Diagram 3 — Alur Pengajuan, Matriks Persetujuan & Otoritas Super Admin', `
  ${box(32, 68, 220, 84, 'Pengaju (Duta / Korwil / Staf)', ['Buat Proposal, LKL, Akun, Dokumen,', 'atau Pengajuan Tutup Angkatan', 'ID Referensi Atomik (DPBI/...)'], { fill: C.white })}
  ${line(252, 110, 298, 110, 'Submit')}
  ${box(298, 64, 310, 92, 'Mesin Perutean Otomatis (workflow.ts)', ['resolveProposalApprover():', 'Risiko Tinggi / Izin Eksternal -> Pengurus Nasional', 'Identitas DPBI / Nasional -> Pengurus Nasional Bidang', 'Lokal Risiko Rendah -> Koordinator Wilayah'], { fill: C.blueLight, stroke: C.blue })}
  ${line(608, 110, 650, 110)}
  ${box(650, 68, 278, 84, 'Antrean Pusat Persetujuan & SLA', ['sla_due_at dipantau scheduler WIB', 'Filter ?bidangOnly=1 bagi Pengurus Nasional', 'Blokir Self-Approval (HTTP 403)'], { fill: C.goldBg, stroke: C.gold })}
  ${line(453, 156, 453, 194)}
  ${box(32, 194, 282, 110, 'Keputusan Penyetuju Reguler', ['Setuju -> Status disetujui; jika Proposal,', 'otomatis Program Kerja -> aktif', 'Revisi/Tolak -> Wajib alasan min. 4-5 huruf', 'Tercatat ke approval_history + notifikasi'], { fill: C.greenBg, stroke: C.green })}
  ${box(334, 194, 292, 110, 'Persetujuan Dua Pimpinan (TPA)', ['Aksi kritikal (elevasi role, hapus permanen,', 'restore backup, tutup batch oleh Seknas):', 'Memerlukan Pengaju + Penyetuju BERBEDA', 'Self-approval ditolak tegas HTTP 403'], { fill: C.white, stroke: C.navyMid })}
  ${box(646, 194, 282, 110, 'Override Eksklusif Super Admin', ['super_admin dikecualikan dari TPA dengan', 'catatan alasan wajib min. 8 karakter', 'Diaudit: SUPER_ADMIN_DIRECT_OVERRIDE_TPA', 'Akun super_admin tidak bisa di-demote'], { fill: C.navy, stroke: C.gold, header: true })}
  ${box(32, 330, 896, 146, 'Sinkronisasi Lintas Modul Otomatis Saat Persetujuan (v4.12.0 - v4.13.0)', ['1. Proposal Disetujui -> Flagship Program status "aktif" (log SYNC_PROPOSAL_TO_PROGRAM) + trigger automation event proposal.approved.', '2. LKL Diterima -> Rekap realisasi wilayah & Dashboard dampak diperbarui; timestamp program kerja terhubung disinkronkan.', '3. Perubahan Peran/Status/Wilayah Disetujui -> syncUserAndPersonnelOnRoleOrStatusChange(): sinkron atomik users <-> personnel <->', '   personnel_batch_history <-> regional_chapters <-> pencabutan sesi lama <-> keanggotaan chat 38 provinsi <-> notifikasi & audit_logs.', '4. Seluruh persetujuan tercatat di approval_history dan menghentikan eskalasi SLA yang tertunda pada scheduler.'], { fill: C.white, stroke: C.navyMid })}
`);
fs.writeFileSync(path.join(OUT_DIR, '03-alur-pengajuan-persetujuan.svg'), d3);

// 4. Arsitektur Sistem SATU DPBI
const d4 = wrapSvg(960, 510, 'Diagram 4 — Arsitektur Teknologi & Topologi Runtime SATU DPBI v4.13.0', `
  ${box(32, 68, 225, 134, 'Klien Browser & PWA', ['React 19 + TypeScript + Vite 8', 'Tailwind CSS v4 (White/Dark Glass)', 'React.lazy Code Splitting', 'Service Worker & Offline LKL Queue', 'GeoJSON 38 Prov + 517 Kab/Kota', 'A4PrintEngine & Scanner QR (jsQR)'], { fill: C.blueLight, stroke: C.blue })}
  ${line(257, 135, 315, 135, 'HTTPS + Cookie')}
  ${box(315, 68, 300, 142, 'Server Node.js 22+ & Express 4', ['Entrypoint: server.ts -> dist/server.js', 'CORS, CSP, HSTS, Origin Guard, CSRF', 'Session SHA-256 + Idle 60m + OTP Guard', 'RBAC Middleware (18 router, 690 endpoint)', 'Hosting: Monolit Passenger / Split Vercel+VPS'], { fill: C.navy, stroke: C.gold, header: true })}
  ${line(615, 110, 665, 110)}
  ${line(615, 168, 665, 168)}
  ${box(665, 64, 263, 92, 'Basis Data SQLite Mode WAL', ['node:sqlite bawaan Node.js 22+', 'PRAGMA journal_mode=WAL; foreign_keys=ON', '182 Tabel · 41 Migrasi Idempoten', '(Ref MySQL 86 tbl: schema_mysql.sql)'], { fill: C.white, stroke: C.navyMid })}
  ${box(665, 172, 263, 92, 'Penyimpanan Berkas & Biner', ['storage/private/ (deduplikasi SHA-256)', 'storage/backups/ (ZIP + manifest JSON)', 'PDF Tools: pdf-lib, jsPDF, jszip, exceljs', 'Opsional Server: Ghostscript & Poppler'], { fill: C.white, stroke: C.navyMid })}
  ${box(32, 290, 435, 190, 'Mesin Otomatisasi & Penjadwal Terpusat WIB', ['Central Scheduler (server/scheduler.ts, 60s) & Email Scheduler (30s)', '19 Automation Jobs + 14 Event-Driven Rules + Retry Backoff', 'Zona Waktu Baku: Asia/Jakarta (WIB) + Stale Lock Recovery (>5m)', 'Pemicu Eksternal: HTTP Cron POST/GET /api/cron/tick (X-Cron-Secret)', 'atau cPanel Cron Job CLI: scripts/email-worker-cron.ts (passenger-safe)'], { fill: C.goldBg, stroke: C.gold })}
  ${box(493, 290, 435, 190, 'Integrasi Eksternal & Gateway API v1', ['Gateway API v1: 14 Scope (10 Public Read + 4 Bidirectional Integration)', 'API Key SHA-256, Bearer Auth Only, Allowed Domains CORS, Rate Limit', 'SMTP Relay (Nodemailer): Aktif jika SMTP_* ada; fallback sandbox_outbox', 'Validasi URL Drive: HTTPS drive/docs.google.com + GOOGLE_DRIVE_API_KEY', 'Portal Mitra (dpbi_partner_sid) & Asisten Penulisan Terkurasi Bebas-PII'], { fill: C.white, stroke: C.navyMid })}
`);
fs.writeFileSync(path.join(OUT_DIR, '04-arsitektur-satu-dpbi.svg'), d4);

// 5. Hubungan Frontend, Backend, Database
const d5 = wrapSvg(960, 445, 'Diagram 5 — Siklus Perjalanan Satu Permintaan Pengguna (Request Lifecycle)', `
  ${box(32, 80, 155, 100, '1. Browser SPA', ['Klik aksi di UI React', 'apiGet / apiPost()', 'credentials: include', 'X-Requested-With'], { fill: C.blueLight, stroke: C.blue })}
  ${line(187, 130, 215, 130)}
  ${box(215, 80, 165, 100, '2. Security Gate', ['CORS Allowlist Check', 'requireSafeOrigin()', 'Maintenance Guard 503', '(kecuali /v1/ & bypass)'], { fill: C.white })}
  ${line(380, 130, 408, 130)}
  ${box(408, 80, 165, 100, '3. Auth & RBAC', ['Cookie satu_dpbi_sid', 'Hash SHA-256 -> sessions', 'Cek Idle 60m (419)', 'requirePermission()'], { fill: C.white })}
  ${line(573, 130, 601, 130)}
  ${box(601, 80, 165, 100, '4. Route Handler', ['Validasi payload & ID', 'Cek isolasi provinsi/', 'kepemilikan data (403)', 'Proses logika/sync'], { fill: C.goldBg, stroke: C.gold })}
  ${line(766, 130, 794, 130)}
  ${box(794, 80, 134, 100, '5. SQLite WAL', ['Prepared stmt', 'Savepoint / Tx', 'Audit Log', 'Commit WAL'], { fill: C.navy, stroke: C.gold, header: true })}
  ${box(32, 218, 896, 194, 'Penanganan Status Respons & Proteksi Kegagalan', ['• HTTP 200 / 201: Respons JSON bersih bebas password_hash, token_hash, atau PII terlarang -> UI memperbarui state & notifikasi.', '• HTTP 401 / 419: Tidak terautentikasi atau idle timeout terlampaui -> Frontend mengunci aksi & mengarahkan ke halaman login aman.', '• HTTP 403 / 409 / 422 / 423: Penolakan RBAC/IDOR, konflik penomoran/status, validasi gagal, atau chat evidence hold dilindungi.', '• HTTP 429 / 503: Pembatas laju login/API aktif atau Mode Pemeliharaan berjalan (Super Admin dapat memulihkan lewat /pemeliharaan).', '• HTTP 500: Ditangkap global error handler -> dicatat ke tabel system_errors dengan ID Referensi (ERR-...) tanpa stack trace di browser.'], { fill: C.white, stroke: C.navyMid })}
`);
fs.writeFileSync(path.join(OUT_DIR, '05-hubungan-frontend-backend-db.svg'), d5);

// 6. ERD Database Utama
const d6 = wrapSvg(960, 540, 'Diagram 6 — ERD Hubungan Entitas Inti Basis Data SATU DPBI (182 Tabel Aktual)', `
  ${box(32, 68, 245, 120, 'users (22 kolom)', ['PK id, email (UNIQUE)', 'password_hash (scrypt)', 'role, bidang, province_code', 'account_status, batch_id', 'FK? personnel_id, locked_until', 'alumni_access_expires_at'], { fill: C.navy, stroke: C.gold, header: true })}
  ${box(350, 68, 265, 120, 'personnel (64 kolom)', ['PK id, member_number (UNIQUE)', 'user_id, full_name, role_code', 'province_code, assignment_prov', 'batch_id ("" u/ Non-Duta)', 'personnel_status, completeness', 'soft_deleted_at'], { fill: C.blueLight, stroke: C.blue })}
  ${box(686, 68, 242, 120, 'batches & history', ['batches: id, batch_number', 'term_starts_at, term_ends_at', 'personnel_batch_history:', 'from_batch_id -> to_batch_id', 'provinces (38) & regencies'], { fill: C.white })}
  ${line(277, 128, 350, 128, '1 : 1')}
  ${line(615, 128, 686, 128, 'N : 1')}
  ${line(154, 188, 154, 228, '1 : N')}
  ${line(482, 188, 482, 228, '1 : N')}
  ${box(32, 228, 250, 122, 'sessions / otp / audit', ['sessions (FK user_id CASCADE)', 'trusted_devices (FK user_id)', 'otp_challenges (email/purpose)', 'notifications & preferences', 'audit_logs (append-only)'], { fill: C.white })}
  ${box(324, 228, 295, 122, 'Operasional & Pelaporan', ['flagship_programs (id, slug, status)', 'proposals (51c, applicant_pers_id)', 'proposal_versions, approval_history', 'lkl_reports (57c, proposal_id, GPS)', 'coordinator_reports & tasks (38c)'], { fill: C.white })}
  ${box(660, 228, 268, 122, 'Dokumen, Verifikasi & TTE', ['official_documents (73c, rec_pers_id)', 'document_signatures, batches', 'document_verifications (/verify/:id)', 'personnel_documents (25c, Drive)', 'stored_files (SHA-256) & backups'], { fill: C.goldBg, stroke: C.gold })}
  ${line(619, 289, 660, 289, 'Link')}
  ${box(32, 376, 435, 134, 'Komunikasi, Email & Portal Publik', ['chat_rooms (37c, 38 room-prov-XX) <-> chat_room_members (22c)', 'chat_messages (44c, evidence_hold, scheduled_at, ephemeral)', 'email_templates (69), email_campaigns (32c), email_queue, digest', 'announcements, blog_posts, curated_gallery, dynamic_forms'], { fill: C.white, stroke: C.navyMid })}
  ${box(492, 376, 436, 134, 'Mitra Eksternal, API Gateway & Otomasi', ['partner_accounts (40c) <-> partner_sessions / proposals / docs', 'api_integrations <-> api_keys (hash) <-> scopes & usage_logs', 'automation_jobs (19), automation_rules (14), scheduled_jobs', 'two_person_approvals, system_settings (39), schema_migrations (41)'], { fill: C.white, stroke: C.navyMid })}
`);
fs.writeFileSync(path.join(OUT_DIR, '06-erd-database-utama.svg'), d6);

// 7. Alur Autentikasi dan Otorisasi
const d7 = wrapSvg(960, 465, 'Diagram 7 — Alur Autentikasi, Keamanan Sesi, OTP & Otorisasi RBAC', `
  ${box(32, 72, 205, 110, '1. Login / Aktivasi', ['POST /api/auth/login', 'Rate limit: 5 gagal / 15 menit', '(HTTP 429 Too Many Req)', 'Verifikasi scrypt + timingSafeEqual', 'Cek locked_until & account_status'], { fill: C.white })}
  ${line(237, 127, 268, 127)}
  ${box(268, 72, 215, 110, '2. OTP & Trusted Device', ['Jika otp_required aktif:', 'otp_challenges + cookie HttpOnly', 'Persist lintas app switch seluler', 'Trusted device token (30 hari)', 'Demo Switcher khusus DEMO_MODE'], { fill: C.goldBg, stroke: C.gold })}
  ${line(483, 127, 514, 127)}
  ${box(514, 72, 205, 110, '3. Sesi HttpOnly Rotatif', ['Cookie satu_dpbi_sid', 'DB simpan sha256(token)', 'TTL 8 jam, Idle 60m -> 419', 'Rotasi ID saat login/ganti sandi', 'Cabut semua sesi per user'], { fill: C.blueLight, stroke: C.blue })}
  ${line(719, 127, 748, 127)}
  ${box(748, 72, 180, 110, '4. Izin Efektif', ['BASE_ROLE_PERMISSIONS', '+ Delegasi Aktif', '+ Temp Permissions', 'Resolve 8 Peran'], { fill: C.navy, stroke: C.gold, header: true })}
  ${box(32, 222, 896, 212, 'Penegakan Isolasi Data Berlapis di Sisi Server (Zero Trust UI)', ['Lapisan 1 — Role Guard: requirePermission(module, action) menolak akses modul tanpa hak dengan HTTP 403.', 'Lapisan 2 — Province Scope Isolation: Koordinator Wilayah dibatasi ketat pada province_code miliknya (termasuk ruang chat', '            38 provinsi, personalia, proposal wilayah, LKL, kop surat provinsi, dan pengajuan akun Duta).', 'Lapisan 3 — Ownership & Privacy Isolation: Duta hanya mengelola profil/proposal/LKL/dokumen pribadinya; DM chat terisolasi', '            bahkan dari Super Admin; pengaduan whistleblowing menerapkan conflict rerouting; Alumni read-only 30 hari.', 'Lapisan 4 — Super Admin Immunity: Akun Super Admin kebal dari downgrade peran, suspensi, penghapusan, maupun TPA (HTTP 403).'], { fill: C.white, stroke: C.navyMid })}
`);
fs.writeFileSync(path.join(OUT_DIR, '07-alur-autentikasi-otorisasi.svg'), d7);

// 8. Alur Dokumen, TTE & Verifikasi
const d8 = wrapSvg(960, 480, 'Diagram 8 — Alur Dokumen Resmi, Penomoran WIB, TTE Internal & Verifikasi QR', `
  ${box(32, 72, 200, 102, '1. Draft & Nomor Pengajuan', ['Buat Surat / SK / Sertifikat / BA', 'atau Sertifikat Massal ZIP', 'ID Pengajuan: PGJ-YYYY-XXXX', 'Edit / Unggah Draf / Parse DOCX'], { fill: C.white })}
  ${line(232, 123, 260, 123)}
  ${box(260, 72, 210, 102, '2. Peninjauan & Penomoran', ['Penomoran terpusat Asia/Jakarta', 'Atomic counter per tahun/kategori', 'Pembatalan nomor dicatat ke', 'official_number_cancellations'], { fill: C.blueLight, stroke: C.blue })}
  ${line(470, 123, 498, 123)}
  ${box(498, 72, 222, 102, '3. Pengesahan & TTE Internal', ['Persetujuan pimpinan berwenang', 'Tautan recipient_personnel_id', 'Watermark pattern & segel QR PNG', 'Kunci lampiran pasca-terbit (409)'], { fill: C.navy, stroke: C.gold, header: true })}
  ${line(720, 123, 748, 123)}
  ${box(748, 72, 180, 102, '4. Terbit & Riwayat', ['Status: diterbitkan', 'Masuk Tab Riwayat', '& Profil Penerima', '+ Notifikasi IDEMP'], { fill: C.greenBg, stroke: C.green })}
  ${box(32, 216, 555, 228, 'Portal Verifikasi Publik (/verify & /verify/:id) — Tanpa Ekspos PII', ['• Sumber kebenaran server: /api/public/verify/:id (Cache-Control: no-store).', '• 4 Cara Verifikasi: (1) Input Kode Verifikasi/Nomor Surat, (2) Kamera QR (jsQR),', '  (3) Unggah Gambar QR, (4) Unggah Berkas PDF/DOCX (verifikasi SHA-256 hash).', '• Dokumen Sah -> Rute kanonik /verify/valid/:id (tampil metadata resmi bebas PII).', '• Dokumen Dicabut/Tidak Sah -> /verify/invalid/:id & unduhan berkas diblokir 410 Gone.', '• Redirect domain warisan verify.dutapelajarberbudaya.web.id ->', '  satu.dutapelajarberbudaya.web.id/verify.'], { fill: C.white, stroke: C.navyMid })}
  ${box(608, 216, 320, 228, 'Pustaka Publik & Dokumen Pribadi', ['• Dokumen/SOP klasifikasi publik tampil di', '  /pustaka-dokumen dan /pustaka-sop.', '• Dokumen personalia (CV, Rekomendasi,', '  Pernyataan, Pendukung, Tautan Drive)', '  tersimpan privat di storage/private/ dan', '  status wajib menunggu_verifikasi.', '• Penolakan/revisi wajib alasan >= 4 huruf.'], { fill: C.goldBg, stroke: C.gold })}
`);
fs.writeFileSync(path.join(OUT_DIR, '08-alur-dokumen-tte-verifikasi.svg'), d8);

// 9. Alur Komunikasi & Notifikasi
const d9 = wrapSvg(960, 470, 'Diagram 9 — Alur Komunikasi, Ruang Obrolan 38 Provinsi, Email & Notifikasi', `
  ${box(32, 70, 282, 130, 'Pusat Obrolan (/obrolan)', ['• Grup Wilayah Otomatis (38 room-prov-XX)', '  Filter angkatan (?batchId=) & badge', '• DM Terisolasi (privat dr Super Admin)', '• Channel Organisasi (terjadwal/baca-saja)', '• Perlindungan Evidence Hold (HTTP 423)', '• Panggilan WebRTC nonaktif (HTTP 410)'], { fill: C.blueLight, stroke: C.blue })}
  ${box(336, 70, 282, 130, 'Pengumuman & Portal Redaksi', ['• Pengumuman Nasional/Wilayah/Angkatan', '  Terjadwal (scheduled_announcements)', '• Studio Konten (Berita / Artikel / Opini)', '  Review berjenjang: Korwil -> Nasional', '• RSS Feed, Google News Sitemap & JSON-LD'], { fill: C.white })}
  ${box(640, 70, 288, 130, 'Pusat Email (69 Templat HTML)', ['• Tata letak tabel Dark Hero + Dual Logo', '• 30 variabel aman whitelist + XSS escape', '• Kampanye massal filter Angkatan dinamis', '• Nodemailer SMTP ATAU sandbox_outbox', '• Unsubscribe opt-out (/berhenti-berlangganan)'], { fill: C.goldBg, stroke: C.gold })}
  ${box(32, 232, 896, 206, 'Penyatuan Notifikasi In-App & Digest Email Berbasis Zona Waktu WIB', ['1. Pemicu Event (Proposal, LKL, Verifikasi Dokumen, Pengumuman, Tugas, Sinkronisasi Peran, Tiket Kendala) ->', '   createNotificationIdempotent() mencegah duplikasi notifikasi dengan event_key unik & tautan target_path langsung.', '2. Preferensi Pengguna (/pengaturan/notifikasi) mengatur pengiriman langsung vs Jam Tenang (Quiet Hours) vs Ringkasan Harian/Mingguan WIB.', '3. Antrean masuk email_digest_queue & email_queue dengan stale lock recovery (>5 menit) dan retry exponential backoff otomatis.', '4. Pusat Kendala (/kendala/:id) mendukung ruang percakapan 2-arah, lampiran .docx/.xlsx, routing kategori->PIC (Super Admin), & mutual-close.'], { fill: C.white, stroke: C.navyMid })}
`);
fs.writeFileSync(path.join(OUT_DIR, '09-alur-komunikasi-notifikasi.svg'), d9);

// 10. Alur Integrasi API v1
const d10 = wrapSvg(960, 470, 'Diagram 10 — Alur Gateway API v1 & Integrasi Eksternal Terkendali', `
  ${box(32, 72, 225, 114, 'Sistem Eksternal / Website', ['Kirim HTTPS ke /api/v1/*', 'Wajib Header:', 'Authorization: Bearer <API_KEY>', 'Dilarang key di URL query (401)', 'Origin header diperiksa CORS'], { fill: C.white })}
  ${line(257, 129, 294, 129)}
  ${box(294, 72, 305, 114, 'authenticateGateway(scope)', ['1. Hash SHA-256 key -> cocokkan api_keys', '2. Cek status aktif & masa berlaku kedaluwarsa', '3. Validasi Origin thd allowed_domains (403)', '4. Cek Scope granular api_key_scopes (403)', '5. SlidingWindowRateLimiter per key (429)'], { fill: C.navy, stroke: C.gold, header: true })}
  ${line(599, 129, 636, 129)}
  ${box(636, 72, 292, 114, 'Endpoint API v1 (14 Scope)', ['10 Scope Publik (read): org, regions,', '  coordinators, directory, partners, dll.', '4 Scope Integrasi Dua Arah:', '  /api/v1/integrations/members (GET/POST/PATCH)', '  /api/v1/integrations/applications (GET/POST)'], { fill: C.blueLight, stroke: C.blue })}
  ${box(32, 222, 435, 214, 'Kontrol Super Admin (/pengaturan/integrasi)', ['• Eksklusif Super Admin (non-Super Admin ditolak HTTP 403).', '• API Key mentah hanya tampil SATU KALI saat dibuat/rotasi.', '• Uji Koneksi API (POST /api/system/integrations/test-connection)', '  dilengkapi anti-SSRF (blokir localhost/127.0.0.1/IP privat -> 422).', '• Setiap akses dicatat ke api_usage_logs dgn IP tersamarkan.', '• Menjaga isolasi Non-Duta & Zero PII (tanpa NISN/alamat/HP).'], { fill: C.white, stroke: C.navyMid })}
  ${box(493, 222, 435, 214, 'Integrasi Eksternal Lainnya di Repository', ['• SMTP Relay (Nodemailer): Kirim email nyata jika SMTP_HOST/USER/PASS', '  terpasang; bila kosong berjalan aman pada mode sandbox_outbox.', '• Google Drive Links (bulkImport & Personalia): Validasi URL HTTPS', '  drive.google.com / docs.google.com + ID berkas. Pengecekan live', '  memakai GOOGLE_DRIVE_API_KEY (tanpa OAuth upload penuh).', '• Kemendikdasmen: Dinonaktifkan (KEMENDIKDASMEN_INTEGRATION_ENABLED=false).'], { fill: C.goldBg, stroke: C.gold })}
`);
fs.writeFileSync(path.join(OUT_DIR, '10-alur-integrasi-api-v1.svg'), d10);

// 11. Alur Backup & Restore
const d11 = wrapSvg(960, 450, 'Diagram 11 — Alur Pencadangan WAL-Safe & Pemulihan Darurat (Restore)', `
  ${box(32, 72, 200, 114, '1. Kunci & Ruang Disk', ['POST /api/system/backup', 'Concurrency lock -> 409 jika sibuk', 'Cek disk statfs -> 507 jika penuh', 'Hanya izin sistem:manage'], { fill: C.white })}
  ${line(232, 129, 260, 129)}
  ${box(260, 72, 215, 114, '2. Konsolidasi & Snapshot', ['SQLite Mode WAL: VACUUM INTO', 'ke berkas sementara bersih', 'Uji PRAGMA integrity_check = ok', 'Uji foreign_key_check = 0'], { fill: C.blueLight, stroke: C.blue })}
  ${line(475, 129, 503, 129)}
  ${box(503, 72, 205, 114, '3. Kemas ZIP + SHA-256', ['Arsip DB + storage/private +', 'manifest.json metadata', 'Simpan di storage/backups/', 'Catat checksum SHA-256 ke DB'], { fill: C.navy, stroke: C.gold, header: true })}
  ${line(708, 129, 736, 129)}
  ${box(736, 72, 192, 114, '4. Validasi & Hapus Aman', ['Validasi hash ZIP arsip', 'DELETE /:id cegah traversal', '(tolak ../ -> HTTP 403)', 'Unduh arsip off-site aman'], { fill: C.greenBg, stroke: C.green })}
  ${box(32, 224, 896, 190, 'Alur Pemulihan Sistem (Restore) dengan Pengaman Ganda', ['1. Gerbang Otoritas: Memerlukan peran Super Admin (izin sistem:restore) serta verifikasi ulang / pencatatan Audit Log.', '2. Validasi Pra-Pulih: Wajib memverifikasi checksum SHA-256 arsip ZIP & isi SQLite sebelum menyentuh basis data berjalan.', '3. Pre-Restore Safety Snapshot: Server otomatis membuat cadangan darurat database kondisi terakhir sesaat sebelum menimpa data.', '4. Pembersihan WAL/SHM & Penggantian Atomik: Reset koneksi DB -> hapus sisa -wal / -shm -> salin DB hasil restore -> re-inisialisasi koneksi.', '5. Verifikasi Pasca-Pulih: Pastikan /api/health & /api/ready ok, seluruh pengguna diarahkan login ulang dengan sesi baru.'], { fill: C.goldBg, stroke: C.gold })}
`);
fs.writeFileSync(path.join(OUT_DIR, '11-alur-backup-restore.svg'), d11);

// 12. Alur Deployment
const d12 = wrapSvg(960, 455, 'Diagram 12 — Alur Deployment Produksi, Migrasi 1–41 & Worker Cron', `
  ${box(32, 72, 200, 108, '1. Repository & CI GitHub', ['Push ke branch main', '.github/workflows/ci.yml:', 'npm run lint (tsc --noEmit)', 'npm test & npm run build', 'npm audit --omit=dev high'], { fill: C.white })}
  ${line(232, 126, 260, 126)}
  ${box(260, 72, 210, 108, '2. Pra-Deploy & Backup', ['Wajib backup DB produksi,', 'WAL/SHM, storage/, & .env', 'Uji migrasi di salinan DB', 'Jaga jangan menimpa .env,', 'data/, storage/, & .htaccess'], { fill: C.goldBg, stroke: C.gold })}
  ${line(470, 126, 498, 126)}
  ${box(498, 72, 215, 108, '3. Build & Runtime Hosting', ['Node.js >= 22 + npm 10+', 'npm run build -> dist/ & server.js', 'Passenger cPanel / VPS PM2', 'Atau Split: Vercel (SPA) +', 'API VPS (NODE_ENV=production)'], { fill: C.navy, stroke: C.gold, header: true })}
  ${line(713, 126, 741, 126)}
  ${box(741, 72, 187, 108, '4. Migrasi & Verifikasi', ['Migrasi 1-41 idempoten', 'saat startup getDb()', 'Cek /api/health v4.13.0', 'Cek /api/ready & SSO/SSL'], { fill: C.greenBg, stroke: C.green })}
  ${box(32, 218, 896, 202, 'Topologi Penjadwalan Hosting Passenger & Pemulihan Cepat (Rollback)', ['• Tantangan Passenger Node.js: Proses dapat idle/sleep saat tidak ada trafik HTTPS masuk.', '• Solusi Repository: Selain timer internal server.ts, jalankan Cron cPanel setiap 5 menit ke:', '  (a) Endpoint HTTP: POST/GET /api/cron/tick dengan header X-Cron-Secret, ATAU', '  (b) CLI Worker: npx tsx scripts/email-worker-cron.ts (aman dari duplikasi berkat atomic lock_owner di SQLite).', '• Rollback Rilis: Kembalikan commit Git stabil -> npm ci && npm run build -> restart Passenger (tmp/restart.txt) / PM2;', '  bila migrasi DB terbaru perlu dibatalkan, tersedia rollbackMigration40/41 atau pulihkan pre-upgrade snapshot backup.'], { fill: C.white, stroke: C.navyMid })}
`);
fs.writeFileSync(path.join(OUT_DIR, '12-alur-deployment-produksi.svg'), d12);

// 13. Alur Penanganan Insiden
const d13 = wrapSvg(960, 460, 'Diagram 13 — Alur Penanganan Insiden Teknis, Darurat Sistem & Safeguarding', `
  ${box(32, 70, 435, 174, 'Jalur A — Insiden Teknis, Error & Kesiapan Sistem', ['1. Deteksi: Pengguna terima pesan ramah + Kode Referensi ERR-...', '   atau lonjakan 401/403/429/500 pada /audit-log & /status-sistem.', '2. Isolasi Aman: Super Admin dapat mengaktifkan Mode Pemeliharaan', '   HTTP 503 (global / halaman spesifik) tanpa memutus jalur pemulihan', '   /admin-access, /superadmin-access, & /pemeliharaan.', '3. Investigasi: Telusuri system_errors berdasarkan reference_id,', '   cek disk/WAL/scheduler di /status-sistem.', '4. Pemulihan: Perbaiki konfigurasi atau pulihkan snapshot WAL-safe.'], { fill: C.blueLight, stroke: C.blue })}
  ${box(493, 70, 435, 174, 'Jalur B — Insiden Perlindungan Peserta & Whistleblowing', ['1. Pencegahan: Risk Assessment kegiatan (<18 tahun wajib >= 2', '   pendamping dewasa) & pencatatan Consent wali/publikasi terpisah.', '2. Pelaporan Insiden (/perlindungan): Laporan insiden lapangan atau', '   laporan rahasia Whistleblowing (nomor DPBI/ADU/...).', '3. Conflict Rerouting Otomatis: Bila pengaduan menyangkut pejabat', '   internal, akses dibuka secara otomatis & terbatas ke Penanggung', '   Jawab / Wakil Super Admin non-terlapor (menjaga kerahasiaan).', '4. Tindak Lanjut: Bukti pesan chat berstatus evidence_hold -> HTTP 423.'], { fill: C.redBg, stroke: C.red })}
  ${box(32, 270, 896, 154, 'Eskalasi & Dokumentasi Penutupan Insiden', ['• Tingkat 1 (Operasional/Akun): Ditangani Koordinator Wilayah (batas provinsi) atau Sekretariat Nasional (/kendala/:id).', '• Tingkat 2 (Hak Akses/Data/Safeguarding): Ditangani Penanggung Jawab Organisasi, Wakil Super Admin, atau Pengurus Nasional terkait.', '• Tingkat 3 (Keamanan Kritis, Kebocoran Key, Pemulihan DB, Bug Aplikasi): Eksklusif Super Admin & Tim Pengembang — wajib mencabut', '  API Key/Sesi terdampak, mencatat root cause di audit_logs, dan memperbarui pedoman serta pengujian regresi.'], { fill: C.navy, stroke: C.gold, header: true })}
`);
fs.writeFileSync(path.join(OUT_DIR, '13-alur-penanganan-insiden.svg'), d13);

console.log('Generated 13 clean SVG diagrams in:', OUT_DIR);
