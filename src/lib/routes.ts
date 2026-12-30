import type { HttpErrorCode, ModuleCode } from './types';

export type MatchedPrivateRoute =
  | { kind: 'beranda'; module: ModuleCode; title: string }
  | { kind: 'dashboard'; module: ModuleCode; title: string }
  | { kind: 'analytics'; module: ModuleCode; title: string }
  | { kind: 'my_activity'; module: ModuleCode; title: string }
  | { kind: 'organization'; module: ModuleCode; title: string }
  | { kind: 'regional_board'; module: ModuleCode; title: string }
  | { kind: 'personnel'; module: ModuleCode; title: string; mode: 'list' | 'create' | 'detail' | 'edit' | 'history' | 'import'; id?: string }
  | { kind: 'regions'; module: ModuleCode; title: string; id?: string }
  | { kind: 'batches'; module: ModuleCode; title: string; id?: string }
  | { kind: 'alumni'; module: ModuleCode; title: string }
  | { kind: 'proposals'; module: ModuleCode; title: string; mode: 'list' | 'create' | 'detail'; id?: string }
  | { kind: 'lkl'; module: ModuleCode; title: string; mode: 'list' | 'create' | 'detail'; id?: string }
  | { kind: 'coordinator_reports'; module: ModuleCode; title: string; mode?: 'list' | 'create' | 'detail'; id?: string }
  | { kind: 'tasks'; module: ModuleCode; title: string; scope: 'all' | 'mine'; mode?: 'list' | 'create' | 'detail'; id?: string }
  | { kind: 'official_doc_center'; module: ModuleCode; title: string; initialTab?: string; docId?: string }
  | { kind: 'documents'; module: ModuleCode; title: string; mode?: 'list' | 'create' | 'detail'; id?: string }
  | { kind: 'announcements'; module: ModuleCode; title: string; mode?: 'list' | 'create' | 'detail' | 'edit'; id?: string }
  | { kind: 'calendar'; module: ModuleCode; title: string; mode?: 'list' | 'create' }
  | { kind: 'notifications'; title: string }
  | { kind: 'safeguarding'; module: ModuleCode; title: string }
  | { kind: 'evaluations'; module: ModuleCode; title: string }
  | { kind: 'archive'; module: ModuleCode; title: string }
  | { kind: 'approval_center'; module: ModuleCode; title: string }
  | { kind: 'email'; module: ModuleCode; title: string; subKind?: 'template' | 'kampanye'; subId?: string }
  | { kind: 'programs'; module: ModuleCode; title: string; slug?: string }
  | { kind: 'correspondence'; module: ModuleCode; title: string; mode?: 'list' | 'create' | 'detail'; id?: string }
  | { kind: 'chat'; title: string; roomId?: string; channelSlug?: string }
  | { kind: 'chat_invite'; title: string; token: string }
  | { kind: 'system'; module: ModuleCode; title: string; initialTab: 'storage' | 'backup' | 'kualitas' | 'kesehatan' | 'kesiapan' | 'otomatisasi' | 'sampah' | 'audit' | 'timeline' }
  | { kind: 'profile'; title: string }
  | { kind: 'settings'; module: ModuleCode; title: string; initialTab: 'profil' | 'keamanan' | 'sesi' | 'preferensi' | 'notifikasi' | 'pengguna' | 'hak_akses' | 'organisasi' | 'cms' | 'integrasi'; createUser?: boolean }
  | { kind: 'api_integrations'; title: string }
  | { kind: 'help'; title: string }
  | { kind: 'support'; title: string; id?: string }
  | { kind: 'legal'; section: 'privasi' | 'ketentuan'; title: string }
  | { kind: 'content_studio'; title: string; initialTab?: 'berita' | 'artikel' | 'opini' | 'kategori' | 'komentar' | 'kalendar' | 'media' | 'analitik' | 'galeri' | 'formulir' | 'mitra' }
  | { kind: 'editorial_calendar'; title: string }
  | { kind: 'media_library'; title: string }
  | { kind: 'content_analytics'; title: string }
  | { kind: 'form_builder'; title: string; formId?: string; formMode?: 'list' | 'create' | 'edit' | 'responses' }
  | { kind: 'gallery_admin'; title: string }
  | { kind: 'partner_admin'; title: string }
  | {
      kind: 'admin_api';
      title: string;
      section:
        | 'overview'
        | 'applications'
        | 'application_detail'
        | 'keys'
        | 'scopes'
        | 'database'
        | 'database_app'
        | 'storage'
        | 'storage_app'
        | 'email'
        | 'import'
        | 'export'
        | 'webhooks'
        | 'queues'
        | 'selection_sync'
        | 'monitoring'
        | 'backups'
        | 'incidents'
        | 'audit'
        | 'documentation';
      appId?: string;
    };

export const VALID_ERROR_CODES: HttpErrorCode[] = [400, 401, 403, 404, 410, 419, 422, 429, 500, 502, 503];

export function normalizePathname(pathname: string): string {
  const clean = (pathname || '/').split('?')[0].split('#')[0];
  if (clean.length > 1 && clean.endsWith('/')) {
    return clean.slice(0, -1);
  }
  return clean || '/';
}

export function isPublicWebsitePath(pathname: string): boolean {
  const p = normalizePathname(pathname);
  return (
    p === '/' ||
    p === '/tentang' ||
    p === '/direktori' ||
    p.startsWith('/direktori/') ||
    p === '/wilayah' ||
    p.startsWith('/wilayah/') ||
    p === '/program' ||
    p.startsWith('/program/') ||
    (p.startsWith('/pengumuman/') && !matchPrivateRoute(p)) ||
    p === '/berita' ||
    p.startsWith('/berita/') ||
    p === '/artikel' ||
    p.startsWith('/artikel/') ||
    p === '/opini' ||
    p.startsWith('/opini/') ||
    p.startsWith('/penulis/') ||
    p === '/berhenti-berlangganan' ||
    p === '/galeri' ||
    p === '/formulir' ||
    (p.startsWith('/formulir/') && p !== '/formulir/buat') ||
    p === '/mitra' ||
    p.startsWith('/mitra/') ||
    p === '/bantuan' ||
    p === '/pusat-bantuan' ||
    p === '/privasi' ||
    p === '/ketentuan' ||
    p === '/hak-cipta' ||
    p === '/pemeliharaan' ||
    p === '/login' ||
    p === '/masuk' ||
    p === '/forgot-password' ||
    p === '/lupa-password' ||
    p === '/reset-password' ||
    p === '/reset-sandi' ||
    p === '/admin-access' ||
    p === '/superadmin-access' ||
    p === '/verify' ||
    p.startsWith('/verify/') ||
    p === '/v' ||
    p.startsWith('/v/') ||
    p === '/pustaka-dokumen' ||
    p.startsWith('/pustaka-dokumen/') ||
    p === '/pustaka-sop' ||
    p === '/sop' ||
    p.startsWith('/sop/') ||
    (p.startsWith('/dokumen/') && p !== '/dokumen/baru') ||
    p === '/aktivasi' ||
    p === '/aktivasi-akun' ||
    p === '/aktivasi-undangan' ||
    p === '/verifikasi-undangan' ||
    p.startsWith('/share/dokumen/')
  );
}

function safeSegment(raw: string): string | null {
  const decoded = decodeURIComponent(raw).trim();
  if (!decoded || decoded.includes('/') || decoded.includes('..') || decoded.length > 96) {
    return null;
  }
  return decoded;
}

export function matchPrivateRoute(pathname: string): MatchedPrivateRoute | null {
  const p = normalizePathname(pathname);

  if (p === '/beranda') return { kind: 'beranda', module: 'dashboard', title: 'Beranda Saya' };
  if (p === '/dashboard') return { kind: 'dashboard', module: 'dashboard', title: 'Dashboard & Ringkasan' };
  if (p === '/analitik' || p === '/analytics') return { kind: 'analytics', module: 'dashboard', title: 'Analitik Dampak Nasional' };
  if (p === '/aktivitas-saya') return { kind: 'my_activity', module: 'dashboard', title: 'Aktivitas Saya' };
  if (p === '/tugas-saya') return { kind: 'tasks', module: 'tugas', title: 'Tugas Saya', scope: 'mine' };
  if (p === '/organisasi') return { kind: 'organization', module: 'organisasi', title: 'Struktur Organisasi & Delegasi' };
  if (p === '/pengurus-wilayah') return { kind: 'regional_board', module: 'wilayah', title: 'Tata Kelola Pengurus Wilayah & Korwil' };
  if (p === '/alumni') return { kind: 'alumni', module: 'arsip', title: 'Direktori & Akses Alumni' };
  if (p === '/laporan-koordinator') {
    return { kind: 'coordinator_reports', module: 'laporan_koordinator', title: 'Laporan Koordinator Wilayah', mode: 'list' };
  }
  if (p === '/laporan-koordinator/baru') {
    return { kind: 'coordinator_reports', module: 'laporan_koordinator', title: 'Buat Laporan Koordinator', mode: 'create' };
  }
  if (p.startsWith('/laporan-koordinator/')) {
    const id = safeSegment(p.slice('/laporan-koordinator/'.length));
    return id ? { kind: 'coordinator_reports', module: 'laporan_koordinator', title: 'Detail Laporan Koordinator', mode: 'detail', id } : null;
  }
  if (p === '/pengumuman') return { kind: 'announcements', module: 'pengumuman', title: 'Pusat Pengumuman', mode: 'list' };
  if (p === '/pengumuman/baru') return { kind: 'announcements', module: 'pengumuman', title: 'Terbitkan Pengumuman Baru', mode: 'create' };
  if (p.startsWith('/pengumuman/detail/')) {
    const id = safeSegment(p.slice('/pengumuman/detail/'.length));
    return id ? { kind: 'announcements', module: 'pengumuman', title: 'Detail Pengumuman Resmi', mode: 'detail', id } : null;
  }
  if (p.startsWith('/pengumuman/') && p.endsWith('/ubah')) {
    const rawId = p.slice('/pengumuman/'.length, -'/ubah'.length);
    const id = safeSegment(rawId);
    return id ? { kind: 'announcements', module: 'pengumuman', title: 'Ubah Pengumuman', mode: 'edit', id } : null;
  }
  if (p === '/kalender') return { kind: 'calendar', module: 'kalender', title: 'Kalender Organisasi', mode: 'list' };
  if (p === '/kalender/baru') return { kind: 'calendar', module: 'kalender', title: 'Tambah Agenda Organisasi', mode: 'create' };
  if (p === '/notifikasi') return { kind: 'notifications', title: 'Pusat Notifikasi' };
  if (p === '/perlindungan') return { kind: 'safeguarding', module: 'perlindungan', title: 'Perlindungan Peserta & Pengaduan' };
  if (p === '/evaluasi') return { kind: 'evaluations', module: 'evaluasi', title: 'Monitoring & Evaluasi Kinerja' };
  if (p === '/arsip') return { kind: 'archive', module: 'arsip', title: 'Arsip Organisasi' };
  if (p === '/persetujuan') return { kind: 'approval_center', module: 'persetujuan', title: 'Pusat Persetujuan Nasional' };
  if (p === '/email') return { kind: 'email', module: 'email', title: 'Pusat Email & Pengiriman Massal' };
  if (p.startsWith('/email/template/')) {
    const id = safeSegment(p.slice('/email/template/'.length));
    return id ? { kind: 'email', module: 'email', title: 'Editor Template Email', subKind: 'template', subId: id } : null;
  }
  if (p.startsWith('/email/kampanye/')) {
    const id = safeSegment(p.slice('/email/kampanye/'.length));
    return id ? { kind: 'email', module: 'email', title: 'Komposer Kampanye Email', subKind: 'kampanye', subId: id } : null;
  }
  if (p === '/program') return { kind: 'programs', module: 'program', title: 'Pusat Program Unggulan DPBI' };
  if (p.startsWith('/program/')) {
    const slug = safeSegment(p.slice('/program/'.length));
    return slug ? { kind: 'programs', module: 'program', title: 'Detail Program Unggulan', slug } : null;
  }
  if (p === '/persuratan') return { kind: 'correspondence', module: 'persuratan', title: 'Persuratan & Disposisi Resmi', mode: 'list' };
  if (p === '/persuratan/baru') return { kind: 'correspondence', module: 'persuratan', title: 'Catat Surat Resmi Baru', mode: 'create' };
  if (p.startsWith('/persuratan/')) {
    const id = safeSegment(p.slice('/persuratan/'.length));
    return id ? { kind: 'correspondence', module: 'persuratan', title: 'Detail Surat Resmi', mode: 'detail', id } : null;
  }
  if (p === '/bantuan' || p === '/pusat-bantuan') return { kind: 'help', title: 'Pusat Bantuan & Panduan' };
  if (p === '/kendala' || p === '/lapor-error') return { kind: 'support', title: 'Pusat Kendala & Laporan Error' };
  if (p.startsWith('/kendala/')) {
    const id = safeSegment(p.slice('/kendala/'.length));
    return id ? { kind: 'support', title: 'Ruang Percakapan Tiket Kendala', id } : null;
  }
  if (p === '/privasi') return { kind: 'legal', section: 'privasi', title: 'Kebijakan Privasi & Data Pelajar' };
  if (p === '/ketentuan' || p === '/hak-cipta') return { kind: 'legal', section: 'ketentuan', title: 'Ketentuan Penggunaan & Tata Kelola' };

  if (p === '/obrolan' || p === '/chat') return { kind: 'chat', title: 'Pusat Komunikasi & Obrolan' };
  if (p.startsWith('/obrolan/')) {
    const roomId = safeSegment(p.slice('/obrolan/'.length));
    return roomId ? { kind: 'chat', title: 'Pusat Komunikasi & Obrolan', roomId } : null;
  }
  if (p.startsWith('/saluran/')) {
    const channelSlug = safeSegment(p.slice('/saluran/'.length));
    return channelSlug ? { kind: 'chat', title: 'Saluran Resmi Organisasi', channelSlug } : null;
  }
  if (p.startsWith('/gabung/')) {
    const token = safeSegment(p.slice('/gabung/'.length));
    return token ? { kind: 'chat_invite', title: 'Undangan Gabung Grup / Saluran', token } : null;
  }

  // System & Governance sub-routes
  if (p === '/sistem') return { kind: 'system', module: 'sistem', title: 'Kontrol Sistem, Storage & Backup', initialTab: 'storage' };
  if (p === '/audit-log') return { kind: 'system', module: 'sistem', title: 'Audit Log Keamanan', initialTab: 'audit' };
  if (p === '/status-sistem') return { kind: 'system', module: 'sistem', title: 'Status & Kesehatan Sistem', initialTab: 'kesehatan' };
  if (p === '/kesiapan-peluncuran') return { kind: 'system', module: 'sistem', title: 'Audit Kesiapan Peluncuran', initialTab: 'kesiapan' };
  if (p === '/otomatisasi' || p === '/pusat-otomatisasi') return { kind: 'system', module: 'sistem', title: 'Pusat Otomatisasi & Scheduler WIB', initialTab: 'otomatisasi' };
  if (p === '/sampah' || p === '/pusat-sampah') return { kind: 'system', module: 'sistem', title: 'Sampah & Aksi Massal Terfilter', initialTab: 'sampah' };

  // Settings & Profile sub-routes
  if (p === '/profil') return { kind: 'profile', title: 'Profil Pribadi & Identitas' };
  if (p === '/pengaturan/profil') return { kind: 'settings', module: 'pengaturan', title: 'Profil Pribadi', initialTab: 'profil' };
  if (p === '/pengaturan') return { kind: 'settings', module: 'pengaturan', title: 'Pengaturan Akun & Sistem', initialTab: 'profil' };
  if (p === '/pengaturan/keamanan') return { kind: 'settings', module: 'pengaturan', title: 'Keamanan & Kata Sandi', initialTab: 'keamanan' };
  if (p === '/pengaturan/sesi') return { kind: 'settings', module: 'pengaturan', title: 'Perangkat & Sesi Aktif', initialTab: 'sesi' };
  if (p === '/pengaturan/notifikasi') return { kind: 'settings', module: 'pengaturan', title: 'Preferensi Notifikasi & Digest', initialTab: 'notifikasi' };
  if (p === '/pengaturan/pengguna') return { kind: 'settings', module: 'pengaturan', title: 'Manajemen Pengguna', initialTab: 'pengguna' };
  if (p === '/pengaturan/pengguna/tambah') return { kind: 'settings', module: 'pengaturan', title: 'Tambah Pengguna Baru', initialTab: 'pengguna', createUser: true };
  if (p === '/pengaturan/hak-akses') return { kind: 'settings', module: 'pengaturan', title: 'Hak Akses & Peran (RBAC)', initialTab: 'hak_akses' };
  if (p === '/pengaturan/cms' || p === '/cms') return { kind: 'settings', module: 'pengaturan', title: 'CMS Portal Publik & Bantuan', initialTab: 'cms' };
  if (p === '/pengaturan/integrasi') return { kind: 'api_integrations', title: 'API Integration Center (Khusus Super Admin)' };
  if (p === '/admin/api') return { kind: 'admin_api', section: 'overview', title: 'Pusat Infrastruktur API & Platform' };
  if (p === '/admin/api/applications') return { kind: 'admin_api', section: 'applications', title: 'Aplikasi Terdaftar & Lifecycle' };
  if (p.startsWith('/admin/api/applications/')) {
    const appId = safeSegment(p.slice('/admin/api/applications/'.length));
    return appId ? { kind: 'admin_api', section: 'application_detail', appId, title: 'Detail Aplikasi Terdaftar' } : null;
  }
  if (p === '/admin/api/keys') return { kind: 'admin_api', section: 'keys', title: 'API Key & Token Management' };
  if (p === '/admin/api/scopes') return { kind: 'admin_api', section: 'scopes', title: 'Matriks Scope & Izin API' };
  if (p === '/admin/api/database') return { kind: 'admin_api', section: 'database', title: 'DBaaS Terisolasi' };
  if (p.startsWith('/admin/api/database/')) {
    const appId = safeSegment(p.slice('/admin/api/database/'.length));
    return appId ? { kind: 'admin_api', section: 'database_app', appId, title: 'Workspace DBaaS Aplikasi' } : null;
  }
  if (p === '/admin/api/storage') return { kind: 'admin_api', section: 'storage', title: 'Object Storage Terisolasi' };
  if (p.startsWith('/admin/api/storage/')) {
    const appId = safeSegment(p.slice('/admin/api/storage/'.length));
    return appId ? { kind: 'admin_api', section: 'storage_app', appId, title: 'Workspace Storage Aplikasi' } : null;
  }
  if (p === '/admin/api/email') return { kind: 'admin_api', section: 'email', title: 'Layanan Email Terpusat' };
  if (p === '/admin/api/import') return { kind: 'admin_api', section: 'import', title: 'Import Engine Terpusat' };
  if (p === '/admin/api/export') return { kind: 'admin_api', section: 'export', title: 'Export Engine Terpusat' };
  if (p === '/admin/api/webhooks') return { kind: 'admin_api', section: 'webhooks', title: 'Webhooks 2-Arah' };
  if (p === '/admin/api/queues') return { kind: 'admin_api', section: 'queues', title: 'Antrean Latar Belakang' };
  if (p === '/admin/api/selection-sync') return { kind: 'admin_api', section: 'selection_sync', title: 'Seleksi & Sinkronisasi Personalia' };
  if (p === '/admin/api/monitoring') return { kind: 'admin_api', section: 'monitoring', title: 'Monitoring Infrastruktur Server' };
  if (p === '/admin/api/backups') return { kind: 'admin_api', section: 'backups', title: 'Backup & Restore Terverifikasi' };
  if (p === '/admin/api/incidents') return { kind: 'admin_api', section: 'incidents', title: 'Insiden & Alert Metrik' };
  if (p === '/admin/api/audit') return { kind: 'admin_api', section: 'audit', title: 'Audit & Log API Gateway' };
  if (p === '/admin/api/documentation') return { kind: 'admin_api', section: 'documentation', title: 'OpenAPI 3.1 & Konsol Penguji' };
  if (p === '/studio-konten') return { kind: 'content_studio', title: 'Studio Konten & Publikasi' };
  if (p === '/kalendar-editorial') return { kind: 'editorial_calendar', title: 'Kalender Editorial Berita & Artikel' };
  if (p === '/pustaka-media') return { kind: 'media_library', title: 'Pustaka Media & Aset Privat' };
  if (p === '/analitik-konten') return { kind: 'content_analytics', title: 'Analitik Konten, Formulir & Keterbacaan' };
  if (p === '/formulir-builder') return { kind: 'form_builder', title: 'Form Builder Digital & Distribusi', formMode: 'list' };
  if (p === '/formulir-builder/buat' || p === '/formulir/buat') {
    return { kind: 'form_builder', title: 'Buat Formulir Digital Baru', formMode: 'create' };
  }
  if (p.startsWith('/formulir-builder/')) {
    const rest = p.slice('/formulir-builder/'.length);
    if (rest.endsWith('/tanggapan')) {
      const formId = safeSegment(rest.slice(0, -'/tanggapan'.length));
      return formId ? { kind: 'form_builder', title: 'Tanggapan & Ekspor Formulir', formId, formMode: 'responses' } : null;
    }
    if (rest.endsWith('/edit')) {
      const formId = safeSegment(rest.slice(0, -'/edit'.length));
      return formId ? { kind: 'form_builder', title: 'Editor Formulir Digital', formId, formMode: 'edit' } : null;
    }
    const formId = safeSegment(rest);
    return formId ? { kind: 'form_builder', title: 'Editor Formulir Digital', formId, formMode: 'edit' } : null;
  }
  if (p === '/galeri-admin') return { kind: 'gallery_admin', title: 'Pengelolaan Galeri Nusantara & Watermark' };
  if (p === '/mitra-kelola') return { kind: 'partner_admin', title: 'Tata Kelola Portal Kemitraan' };

  // Personalia
  if (p === '/personalia' || p === '/personalia/daftar') return { kind: 'personnel', module: 'personalia', title: 'Personalia & Verifikasi Profil', mode: 'list' };
  if (p === '/personalia/tambah') return { kind: 'personnel', module: 'personalia', title: 'Tambah Personel Baru', mode: 'create' };
  if (p === '/personalia/import') return { kind: 'personnel', module: 'personalia', title: 'Import Excel Personel Massal', mode: 'import' };
  if (p === '/personalia/riwayat') return { kind: 'personnel', module: 'personalia', title: 'Riwayat Jabatan & Aktivitas Personel', mode: 'history' };
  if (p.startsWith('/personalia/')) {
    const rest = p.slice('/personalia/'.length);
    if (rest.endsWith('/ubah')) {
      const id = safeSegment(rest.slice(0, -'/ubah'.length));
      if (id) return { kind: 'personnel', module: 'personalia', title: 'Ubah Profil Personel', mode: 'edit', id };
    } else {
      const id = safeSegment(rest);
      if (id) return { kind: 'personnel', module: 'personalia', title: 'Detail Profil Personel', mode: 'detail', id };
    }
    return null;
  }

  // Wilayah
  if (p === '/wilayah') return { kind: 'regions', module: 'wilayah', title: 'Wilayah 38 Provinsi & Kabupaten/Kota' };
  if (p.startsWith('/wilayah/')) {
    const id = safeSegment(p.slice('/wilayah/'.length));
    return id ? { kind: 'regions', module: 'wilayah', title: 'Detail Wilayah Provinsi', id } : null;
  }

  // Angkatan
  if (p === '/angkatan') return { kind: 'batches', module: 'angkatan', title: 'Angkatan & Siklus Masa Tugas' };
  if (p.startsWith('/angkatan/')) {
    const id = safeSegment(p.slice('/angkatan/'.length));
    return id ? { kind: 'batches', module: 'angkatan', title: 'Detail Angkatan', id } : null;
  }

  // Proposal
  if (p === '/proposal') return { kind: 'proposals', module: 'proposal', title: 'Manajemen Proposal Kegiatan', mode: 'list' };
  if (p === '/proposal/baru') return { kind: 'proposals', module: 'proposal', title: 'Ajukan Proposal Baru', mode: 'create' };
  if (p.startsWith('/proposal/')) {
    const id = safeSegment(p.slice('/proposal/'.length));
    return id ? { kind: 'proposals', module: 'proposal', title: 'Detail Proposal Kegiatan', mode: 'detail', id } : null;
  }

  // Laporan Kegiatan (LKL)
  if (p === '/laporan-kegiatan') return { kind: 'lkl', module: 'lkl', title: 'Laporan Kegiatan Lapangan (LKL)', mode: 'list' };
  if (p === '/laporan-kegiatan/baru') return { kind: 'lkl', module: 'lkl', title: 'Ajukan Laporan Kegiatan (LKL)', mode: 'create' };
  if (p.startsWith('/laporan-kegiatan/')) {
    const id = safeSegment(p.slice('/laporan-kegiatan/'.length));
    return id ? { kind: 'lkl', module: 'lkl', title: 'Detail Laporan Kegiatan (LKL)', mode: 'detail', id } : null;
  }

  // Tugas
  if (p === '/tugas') return { kind: 'tasks', module: 'tugas', title: 'Task Management Center', scope: 'all', mode: 'list' };
  if (p === '/tugas/baru') return { kind: 'tasks', module: 'tugas', title: 'Buat Tugas Baru', scope: 'all', mode: 'create' };
  if (p.startsWith('/tugas/')) {
    const id = safeSegment(p.slice('/tugas/'.length));
    return id ? { kind: 'tasks', module: 'tugas', title: 'Detail Tugas', scope: 'all', mode: 'detail', id } : null;
  }

  // Pusat Dokumen Resmi, TTE Internal & Verifikasi
  if (p === '/pusat-dokumen') {
    return { kind: 'official_doc_center', module: 'dokumen', title: 'Pusat Dokumen Resmi & TTE' };
  }
  if (p.startsWith('/pusat-dokumen/dokumen/')) {
    const docId = safeSegment(p.slice('/pusat-dokumen/dokumen/'.length));
    return docId
      ? { kind: 'official_doc_center', module: 'dokumen', title: 'Detail Dokumen Resmi', initialTab: 'dokumen', docId }
      : null;
  }
  if (p.startsWith('/pusat-dokumen/')) {
    const tab = safeSegment(p.slice('/pusat-dokumen/'.length));
    return tab
      ? { kind: 'official_doc_center', module: 'dokumen', title: 'Pusat Dokumen Resmi & TTE', initialTab: tab }
      : null;
  }

  // Dokumen (Legacy / Pustaka SOP)
  if (p === '/dokumen') return { kind: 'documents', module: 'dokumen', title: 'Pustaka Dokumen & SOP', mode: 'list' };
  if (p === '/dokumen/baru') return { kind: 'documents', module: 'dokumen', title: 'Unggah Dokumen SOP Baru', mode: 'create' };
  if (p.startsWith('/dokumen/')) {
    const id = safeSegment(p.slice('/dokumen/'.length));
    return id ? { kind: 'documents', module: 'dokumen', title: 'Pratinjau Dokumen Resmi', mode: 'detail', id } : null;
  }

  return null;
}

export function getRouteTitle(pathname: string): string {
  const matched = matchPrivateRoute(pathname);
  return matched?.title || 'Portal Internal SATU DPBI';
}

export function resolveBaseNavPath(pathname: string): string {
  const p = normalizePathname(pathname);
  if (p === '/beranda') return '/beranda';
  if (p === '/analitik' || p === '/analytics') return '/analitik';
  if (p === '/aktivitas-saya') return '/aktivitas-saya';
  if (p === '/tugas-saya') return '/tugas-saya';
  if (p === '/alumni') return '/alumni';
  if (p === '/audit-log') return '/audit-log';
  if (p === '/status-sistem' || p === '/kesiapan-peluncuran') return '/status-sistem';
  if (p === '/otomatisasi' || p === '/pusat-otomatisasi') return '/otomatisasi';
  if (p === '/sampah' || p === '/pusat-sampah') return '/sampah';
  if (p === '/obrolan' || p.startsWith('/obrolan/') || p === '/chat' || p.startsWith('/saluran/') || p.startsWith('/gabung/')) return '/obrolan';
  if (p === '/kendala' || p.startsWith('/kendala/') || p === '/lapor-error') return '/kendala';
  if (p === '/profil') return '/profil';
  if (p === '/pengaturan' || p === '/pengaturan/profil' || p === '/pengaturan/keamanan' || p === '/pengaturan/sesi' || p === '/pengaturan/notifikasi') return '/pengaturan';
  if (p.startsWith('/pengaturan/pengguna')) return '/pengaturan/pengguna';
  if (p === '/pengaturan/hak-akses') return '/pengaturan/hak-akses';
  if (p === '/pengaturan/cms' || p === '/cms') return '/pengaturan/cms';
  if (p === '/pengaturan/integrasi') return '/pengaturan/integrasi';
  if (p === '/admin/api' || p.startsWith('/admin/api/')) return '/admin/api';
  if (p === '/pengurus-wilayah') return '/pengurus-wilayah';
  if (p === '/studio-konten') return '/studio-konten';
  if (p === '/kalendar-editorial') return '/kalendar-editorial';
  if (p === '/pustaka-media') return '/pustaka-media';
  if (p === '/analitik-konten') return '/analitik-konten';
  if (p === '/formulir-builder' || p.startsWith('/formulir-builder/') || p === '/formulir/buat') return '/formulir-builder';
  if (p === '/galeri-admin') return '/galeri-admin';
  if (p === '/mitra-kelola') return '/mitra-kelola';
  if (p.startsWith('/personalia')) return '/personalia';
  if (p.startsWith('/wilayah')) return '/wilayah';
  if (p.startsWith('/angkatan')) return '/angkatan';
  if (p.startsWith('/proposal')) return '/proposal';
  if (p.startsWith('/laporan-kegiatan')) return '/laporan-kegiatan';
  if (p.startsWith('/laporan-koordinator')) return '/laporan-koordinator';
  if (p.startsWith('/tugas')) return '/tugas';
  if (p === '/pusat-bantuan') return '/bantuan';
  if (p === '/hak-cipta') return '/ketentuan';
  if (p.startsWith('/pusat-dokumen')) return '/pusat-dokumen';
  if (p.startsWith('/dokumen')) return '/dokumen';
  if (p.startsWith('/program')) return '/program';
  if (p.startsWith('/persuratan')) return '/persuratan';
  if (p.startsWith('/email')) return '/email';
  if (p.startsWith('/pengumuman')) return '/pengumuman';
  if (p.startsWith('/kalender')) return '/kalender';
  return p;
}
