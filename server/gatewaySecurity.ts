import crypto from 'node:crypto';

export const PUBLIC_API_SCOPES = [
  'public:organization:read',
  'public:regions:read',
  'public:coordinators:read',
  'public:directory:read',
  'public:partners:read',
  'public:communities:read',
  'public:programs:read',
  'public:news:read',
  'public:announcements:read',
  'public:documents:read',
] as const;

export type PublicApiScope = (typeof PUBLIC_API_SCOPES)[number];

export const PUBLIC_API_SCOPE_META: Record<PublicApiScope, { label: string; description: string }> = {
  'public:organization:read': {
    label: 'Organisasi & Kepemimpinan',
    description: 'Membaca profil organisasi nasional, struktur hierarki unit, dan pimpinan nasional yang dipublikasikan.',
  },
  'public:regions:read': {
    label: 'Data 38 Wilayah Provinsi',
    description: 'Membaca daftar 38 provinsi, slug wilayah, status pembentukan, dan ringkasan kegiatan wilayah.',
  },
  'public:coordinators:read': {
    label: 'Koordinator Wilayah',
    description: 'Membaca identitas resmi Koordinator Wilayah yang telah disahkan per provinsi.',
  },
  'public:directory:read': {
    label: 'Direktori Pengurus Publik',
    description: 'Membaca daftar pengurus nasional & wilayah berstatus dipublikasikan beserta URL foto terotorisasi.',
  },
  'public:partners:read': {
    label: 'Mitra & Kolaborator',
    description: 'Membaca daftar mitra resmi, media partner, support partner, dan detail kerja sama publik.',
  },
  'public:communities:read': {
    label: 'Jaringan Komunitas',
    description: 'Membaca direktori komunitas pelajar, pendidikan, budaya, dan sosial yang terhubung dengan DPBI.',
  },
  'public:programs:read': {
    label: 'Program Unggulan',
    description: 'Membaca program kerja publik beserta agregasi partisipasi non-pribadi.',
  },
  'public:news:read': {
    label: 'Berita & Artikel Publik',
    description: 'Membaca daftar berita resmi dan artikel editorial yang sudah diterbitkan.',
  },
  'public:announcements:read': {
    label: 'Pengumuman Resmi',
    description: 'Membaca pengumuman publik yang aktif dan telah terbit.',
  },
  'public:documents:read': {
    label: 'Dokumen & SOP Publik',
    description: 'Membaca metadata dokumen resmi & SOP berkategori publik (bukan dokumen terbatas/personalia).',
  },
};

export const BIDIRECTIONAL_INTEGRATION_SCOPES = [
  'integrations:members:read',
  'integrations:members:write',
  'integrations:applications:read',
  'integrations:applications:write',
] as const;

export type BidirectionalIntegrationScope = (typeof BIDIRECTIONAL_INTEGRATION_SCOPES)[number];

export const TENANT_API_SCOPES = [
  'tenant:records:read',
  'tenant:records:write',
  'tenant:files:read',
  'tenant:files:write',
] as const;

export type TenantApiScope = (typeof TENANT_API_SCOPES)[number];

export const PLATFORM_API_SCOPES = [
  'database:read',
  'database:write',
  'database:schema',
  'database:import',
  'database:export',
  'storage:read',
  'storage:write',
  'storage:signed_url',
  'email:send',
  'email:read',
  'webhook:read',
  'webhook:manage',
  'members:read',
  'members:write',
  'applications:read',
  'applications:write',
  'import:write',
  'export:read',
  'backup:read',
  'backup:trigger',
  'selection:read',
  'selection:write',
  'satu:organization:read',
  'satu:personnel:read',
  'satu:personnel:write',
  'satu:announcements:read',
  'satu:announcements:write',
  'satu:documents:read',
  'satu:calendar:read',
  'satu:approvals:read',
  'satu:correspondence:read',
  'satu:activities:read',
  'satu:audit:read',
] as const;

export type PlatformApiScope = (typeof PLATFORM_API_SCOPES)[number];

export const ALL_API_SCOPES = [
  ...PUBLIC_API_SCOPES,
  ...BIDIRECTIONAL_INTEGRATION_SCOPES,
  ...TENANT_API_SCOPES,
  ...PLATFORM_API_SCOPES,
] as const;

export type ApiScope = (typeof ALL_API_SCOPES)[number];

export const BIDIRECTIONAL_SCOPE_META: Record<
  BidirectionalIntegrationScope,
  { label: string; description: string }
> = {
  'integrations:members:read': {
    label: 'Integrasi Anggota (Baca)',
    description: 'Membaca direktori Duta/personel tersinkronisasi (non-PII) dengan filter angkatan & provinsi.',
  },
  'integrations:members:write': {
    label: 'Integrasi Anggota (Tulis)',
    description: 'Mendaftarkan atau memperbarui data non-struktural Duta/personel dari portal mitra terautentikasi.',
  },
  'integrations:applications:read': {
    label: 'Integrasi Pendaftaran (Baca)',
    description: 'Memantau antrean pengajuan akun & kandidat dari portal eksternal tanpa eksposur data sensitif.',
  },
  'integrations:applications:write': {
    label: 'Integrasi Pendaftaran (Kirim)',
    description: 'Mengirim pengajuan kandidat/akun baru ke antrean review Sekretariat SATU DPBI.',
  },
};

export const TENANT_SCOPE_META: Record<
  TenantApiScope,
  { label: string; description: string }
> = {
  'tenant:records:read': {
    label: 'Data Tenant Terisolasi (Baca)',
    description: 'Membaca koleksi rekaman JSON yang terisolasi khusus untuk tenant pemilik API key.',
  },
  'tenant:records:write': {
    label: 'Data Tenant Terisolasi (Tulis)',
    description: 'Membuat, memperbarui, atau menghapus rekaman JSON milik tenant dan memicu webhook.',
  },
  'tenant:files:read': {
    label: 'Berkas Tenant Terisolasi (Baca)',
    description: 'Melihat daftar dan mengunduh berkas privat yang dimiliki oleh tenant terkait.',
  },
  'tenant:files:write': {
    label: 'Berkas Tenant Terisolasi (Tulis)',
    description: 'Mengunggah atau menghapus berkas privat tenant dalam batas kuota penyimpanan tenant.',
  },
};

export const PLATFORM_SCOPE_META: Record<
  PlatformApiScope,
  { label: string; description: string }
> = {
  'database:read': { label: 'DBaaS Baca Tabel', description: 'Membaca, memfilter, dan mengurutkan baris pada logical database space aplikasi.' },
  'database:write': { label: 'DBaaS Tulis & Transaksi', description: 'Menambah, memperbarui, menghapus, dan menjalankan batch transaksi pada tabel aplikasi.' },
  'database:schema': { label: 'DBaaS Kelola Skema', description: 'Melihat dan mengelola struktur kolom, relasi, dan indeks tabel milik aplikasi.' },
  'database:import': { label: 'DBaaS Impor Terstruktur', description: 'Mengimpor CSV/XLSX/JSON ke tabel milik aplikasi melalui staging & dry-run.' },
  'database:export': { label: 'DBaaS Ekspor Terstruktur', description: 'Menjalankan ekspor CSV/XLSX/JSON terotorisasi dari tabel aplikasi.' },
  'storage:read': { label: 'Storage Baca & Daftar', description: 'Mendaftar bucket/folder, pratinjau metadata, dan membaca berkas dalam namespace aplikasi.' },
  'storage:write': { label: 'Storage Unggah & Kelola', description: 'Mengunggah, mengganti versi, memindah, dan menghapus berkas dalam batas kuota aplikasi.' },
  'storage:signed_url': { label: 'Storage Signed URL', description: 'Menerbitkan tautan unduhan bertanda tangan HMAC dengan kedaluwarsa untuk berkas privat.' },
  'email:send': { label: 'Email Transaksional & Massal', description: 'Mengirim email tunggal/massal via queue pusat dengan template & suppression check.' },
  'email:read': { label: 'Email Log & Template', description: 'Membaca riwayat pengiriman, status antrean email, dan daftar template aplikasi.' },
  'webhook:read': { label: 'Webhook Log & Konfigurasi', description: 'Melihat endpoint webhook, langganan event, dan log pengiriman.' },
  'webhook:manage': { label: 'Webhook Kelola & Replay', description: 'Mendaftarkan endpoint, merotasi secret, dan mengulang event gagal.' },
  'members:read': { label: 'Data Anggota Terverifikasi (Baca)', description: 'Membaca data direktori Duta/personel terizin non-PII.' },
  'members:write': { label: 'Data Anggota (Ajukan Sinkron)', description: 'Mengirim data kandidat/anggota untuk ditinjau alur sinkronisasi.' },
  'applications:read': { label: 'Aplikasi Registry (Baca)', description: 'Membaca profil & status operasional aplikasi sendiri.' },
  'applications:write': { label: 'Aplikasi Registry (Ubah Konfigurasi)', description: 'Memperbarui metadata non-kritis aplikasi sendiri.' },
  'import:write': { label: 'Central Import Engine', description: 'Mengunggah staging, memvalidasi, dan menjalankan dry-run/commit impor.' },
  'export:read': { label: 'Central Export Engine', description: 'Membuat dan mengunduh berkas ekspor sesuai hak akses.' },
  'backup:read': { label: 'Status Backup Pusat (Baca)', description: 'Membaca metadata status & integritas cadangan sistem.' },
  'backup:trigger': { label: 'Pemicu Backup Terotorisasi', description: 'Memicu snapshot cadangan terverifikasi (khusus server secret berizin).' },
  'selection:read': { label: 'Seleksi Jadwal & Hasil (Baca)', description: 'Membaca periode jadwal seleksi WIB, pengumuman, dan rekap hasil aplikasi.' },
  'selection:write': { label: 'Seleksi Kirim Tahap & Nilai', description: 'Mengirim peserta dan nilai seleksi Administrasi/CBT/Video ke staging pusat.' },
  'satu:organization:read': { label: 'SATU DPBI Organisasi, Wilayah & Angkatan', description: 'Akses tervalidasi ke modul organisasi, 38 provinsi, angkatan, dan alumni non-PII.' },
  'satu:personnel:read': { label: 'SATU DPBI Personalia (Baca Terbatas)', description: 'Membaca ringkasan personel DPBI terotorisasi tanpa kebocoran NIK/dokumen privat.' },
  'satu:personnel:write': { label: 'SATU DPBI Personalia (Staging)', description: 'Mengirim usulan pembaruan/registrasi personel ke antrean persetujuan pusat.' },
  'satu:announcements:read': { label: 'SATU DPBI Pengumuman (Baca)', description: 'Membaca daftar pengumuman aktif organisasi & seleksi.' },
  'satu:announcements:write': { label: 'SATU DPBI Pengumuman (Draft/Terbit)', description: 'Mengirim draf atau pengumuman tervalidasi ke modul Pengumuman.' },
  'satu:documents:read': { label: 'SATU DPBI Dokumen & Verifikasi', description: 'Membaca metadata dokumen publik & status verifikasi resmi.' },
  'satu:calendar:read': { label: 'SATU DPBI Kalender Agenda', description: 'Membaca jadwal kegiatan organisasi resmi (Asia/Jakarta).' },
  'satu:approvals:read': { label: 'SATU DPBI Antrean Persetujuan', description: 'Memantau status persetujuan pengajuan lintas modul.' },
  'satu:correspondence:read': { label: 'SATU DPBI Persuratan (Ringkasan)', description: 'Membaca metadata persuratan yang diizinkan untuk aplikasi.' },
  'satu:activities:read': { label: 'SATU DPBI Aktivitas & LKL', description: 'Membaca ringkasan program/aktivitas organisasi non-sensitif.' },
  'satu:audit:read': { label: 'SATU DPBI Audit API Aplikasi', description: 'Membaca jejak audit akses API milik aplikasi terkait.' },
};

export const ALL_API_SCOPE_META: Record<
  ApiScope,
  { label: string; description: string; group: 'public' | 'integration' | 'tenant' | 'platform' }
> = {
  ...Object.fromEntries(
    Object.entries(PUBLIC_API_SCOPE_META).map(([k, v]) => [k, { ...v, group: 'public' as const }])
  ),
  ...Object.fromEntries(
    Object.entries(BIDIRECTIONAL_SCOPE_META).map(([k, v]) => [k, { ...v, group: 'integration' as const }])
  ),
  ...Object.fromEntries(
    Object.entries(TENANT_SCOPE_META).map(([k, v]) => [k, { ...v, group: 'tenant' as const }])
  ),
  ...Object.fromEntries(
    Object.entries(PLATFORM_SCOPE_META).map(([k, v]) => [k, { ...v, group: 'platform' as const }])
  ),
} as Record<ApiScope, { label: string; description: string; group: 'public' | 'integration' | 'tenant' | 'platform' }>;

export type ApiKeyType = 'server_secret' | 'public_client' | 'webhook_secret';
export type ApplicationApprovalStatus =
  | 'draft'
  | 'menunggu_persetujuan'
  | 'disetujui'
  | 'aktif'
  | 'ditangguhkan'
  | 'dinonaktifkan'
  | 'diarsipkan';

export function isTenantApprovedForProduction(
  approvalStatus: string | null | undefined,
  operationalStatus: string | null | undefined
): boolean {
  const appStat = String(approvalStatus || 'aktif').toLowerCase();
  const opStat = String(operationalStatus || 'aktif').toLowerCase();
  return (appStat === 'disetujui' || appStat === 'aktif') && opStat === 'aktif';
}

export function evaluateKeyTypeConstraint(
  keyType: string | null | undefined,
  requiredScope: string,
  method: string
): { allowed: boolean; code?: string; reason?: string } {
  const kt = String(keyType || 'server_secret');
  if (kt === 'webhook_secret') {
    return {
      allowed: false,
      code: 'WEBHOOK_SECRET_NOT_BEARER',
      reason: 'Webhook signing secret tidak dapat digunakan sebagai Bearer API Key.',
    };
  }
  if (kt === 'public_client') {
    const upperMethod = String(method || 'GET').toUpperCase();
    const isReadOnlyPublicOrSelection =
      upperMethod === 'GET' &&
      (requiredScope.startsWith('public:') ||
        requiredScope === 'selection:read' ||
        requiredScope === 'storage:read' ||
        requiredScope === 'satu:organization:read' ||
        requiredScope === 'satu:announcements:read' ||
        requiredScope === 'satu:calendar:read' ||
        requiredScope === 'satu:documents:read');
    if (!isReadOnlyPublicOrSelection) {
      return {
        allowed: false,
        code: 'PUBLIC_KEY_PRIVILEGED_DENIED',
        reason: `Public client key hanya diizinkan untuk pembacaan publik/nontransaksional, bukan '${requiredScope}' (${upperMethod}). Gunakan Server Secret Key.`,
      };
    }
  }
  return { allowed: true };
}

function ipv4ToInt(ip: string): number | null {
  const clean = ip.replace(/^::ffff:/, '').trim();
  const parts = clean.split('.');
  if (parts.length !== 4) return null;
  let out = 0;
  for (const p of parts) {
    if (!/^\d+$/.test(p)) return null;
    const n = Number(p);
    if (n < 0 || n > 255) return null;
    out = (out << 8) + n;
  }
  return out >>> 0;
}

export function isIpAllowedByAllowlist(
  rawIp: string | undefined,
  allowlistJson: string | null | undefined
): boolean {
  let entries: string[] = [];
  try {
    const parsed = JSON.parse(String(allowlistJson || '[]'));
    if (Array.isArray(parsed)) {
      entries = parsed.map((e) => String(e || '').trim()).filter(Boolean);
    }
  } catch {
    entries = String(allowlistJson || '')
      .split(/[\s,]+/)
      .map((s) => s.trim())
      .filter(Boolean);
  }
  if (entries.length === 0) return true;
  if (entries.includes('*')) return true;

  const clientIp = String(rawIp || '').trim().replace(/^::ffff:/, '');
  if (!clientIp) return false;

  const clientV4 = ipv4ToInt(clientIp);
  for (const rule of entries) {
    if (rule === clientIp || rule.replace(/^::ffff:/, '') === clientIp) {
      return true;
    }
    if (rule.includes('/') && clientV4 !== null) {
      const [baseStr, prefixStr] = rule.split('/');
      const baseInt = ipv4ToInt(baseStr);
      const prefix = Number(prefixStr);
      if (baseInt !== null && Number.isInteger(prefix) && prefix >= 0 && prefix <= 32) {
        const mask = prefix === 0 ? 0 : (~0 << (32 - prefix)) >>> 0;
        if ((clientV4 & mask) === (baseInt & mask)) {
          return true;
        }
      }
    }
  }
  return false;
}

export function validateCorsOriginForIntegration(
  originHeader: string | undefined,
  allowedDomainsCsv: string | null | undefined
): { allowed: boolean; matchedOrigin: string | null } {
  const origin = String(originHeader || '').trim();
  const rawList = String(allowedDomainsCsv || '')
    .split(/[\n,]+/)
    .map((s) => s.trim().toLowerCase().replace(/\/$/, ''))
    .filter(Boolean);
  if (!origin) {
    return { allowed: true, matchedOrigin: null };
  }
  if (rawList.length === 0) {
    return { allowed: true, matchedOrigin: origin };
  }
  let originHost = '';
  let normalizedOrigin = origin.toLowerCase().replace(/\/$/, '');
  try {
    const parsed = new URL(origin);
    originHost = parsed.hostname.toLowerCase();
    normalizedOrigin = `${parsed.protocol}//${parsed.host}`.toLowerCase();
  } catch {
    return { allowed: false, matchedOrigin: null };
  }
  for (const entry of rawList) {
    if (entry === '*') {
      return { allowed: true, matchedOrigin: origin };
    }
    if (entry.startsWith('http://') || entry.startsWith('https://')) {
      if (normalizedOrigin === entry) return { allowed: true, matchedOrigin: origin };
    } else if (entry.startsWith('*.')) {
      const suffix = entry.slice(1); // '.example.com'
      if (originHost.endsWith(suffix) && originHost.length > suffix.length) {
        return { allowed: true, matchedOrigin: origin };
      }
    } else if (originHost === entry) {
      return { allowed: true, matchedOrigin: origin };
    }
  }
  return { allowed: false, matchedOrigin: null };
}

export function hashApiKey(rawKey: string): string {
  return crypto.createHash('sha256').update(String(rawKey || ''), 'utf8').digest('hex');
}

export function timingSafeHexEquals(aHex: string, bHex: string): boolean {
  if (!aHex || !bHex || aHex.length !== bHex.length) return false;
  try {
    const a = Buffer.from(aHex, 'hex');
    const b = Buffer.from(bHex, 'hex');
    if (a.length === 0 || a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

export function generateHighEntropyApiKey(environment: 'development' | 'production' = 'production'): {
  plaintextKey: string;
  keyPrefix: string;
  keyHash: string;
} {
  const envTag = environment === 'development' ? 'dev' : 'live';
  const prefixRaw = crypto.randomBytes(4).toString('hex'); // 8 hex chars
  const secretRaw = crypto.randomBytes(24).toString('base64url'); // high-entropy CSPRNG (>=192 bits)
  const keyPrefix = `dpbi_${envTag}_${prefixRaw}`;
  const plaintextKey = `${keyPrefix}.${secretRaw}`;
  const keyHash = hashApiKey(plaintextKey);
  return { plaintextKey, keyPrefix, keyHash };
}

export function extractBearerToken(authHeader: string | undefined): string | null {
  if (!authHeader || typeof authHeader !== 'string') return null;
  const trimmed = authHeader.trim();
  const match = /^Bearer\s+([^\s]+)$/i.exec(trimmed);
  if (!match || !match[1]) return null;
  const token = match[1].trim();
  if (token.length < 24 || token.length > 256) return null;
  return token;
}

export function normalizeAllowedScopes(rawScopes: unknown): ApiScope[] {
  if (!Array.isArray(rawScopes)) return [];
  const validSet = new Set<string>(ALL_API_SCOPES);
  const out: ApiScope[] = [];
  for (const s of rawScopes) {
    const candidate = String(s || '').trim();
    if (validSet.has(candidate) && !out.includes(candidate as ApiScope)) {
      out.push(candidate as ApiScope);
    }
  }
  return out;
}

export function computeApiKeyExpiryIso(validityChoice: string | number | null | undefined): string | null {
  if (validityChoice === null || validityChoice === undefined || validityChoice === '' || validityChoice === 'never' || validityChoice === 'no_expiry') {
    return null;
  }
  const days = Number(validityChoice);
  if (!Number.isFinite(days) || days <= 0 || days > 3650) {
    throw new Error('Masa berlaku API key tidak valid.');
  }
  return new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
}

export function isApiKeyExpired(expiresAt: string | null | undefined, nowMs = Date.now()): boolean {
  if (!expiresAt) return false;
  const parsed = Date.parse(expiresAt);
  if (!Number.isFinite(parsed)) return false;
  return parsed <= nowMs;
}

export class SlidingWindowKeyRateLimiter {
  private readonly hits = new Map<string, number[]>();

  public checkAndRecord(
    keyId: string,
    limitPerWindow: number,
    windowMs = 60_000,
    nowMs = Date.now()
  ): { allowed: boolean; limit: number; remaining: number; resetAtEpochSec: number; retryAfterSec: number } {
    const safeLimit = Math.max(1, Math.min(10000, Math.floor(limitPerWindow || 60)));
    const prev = this.hits.get(keyId) ?? [];
    const active = prev.filter((ts) => nowMs - ts < windowMs);
    const oldest = active[0] ?? nowMs;
    const resetAtEpochSec = Math.ceil((oldest + windowMs) / 1000);

    if (active.length >= safeLimit) {
      this.hits.set(keyId, active);
      const retryAfterSec = Math.max(1, Math.ceil((windowMs - (nowMs - oldest)) / 1000));
      return {
        allowed: false,
        limit: safeLimit,
        remaining: 0,
        resetAtEpochSec,
        retryAfterSec,
      };
    }

    active.push(nowMs);
    this.hits.set(keyId, active);
    return {
      allowed: true,
      limit: safeLimit,
      remaining: Math.max(0, safeLimit - active.length),
      resetAtEpochSec,
      retryAfterSec: 0,
    };
  }

  public clear(keyId?: string): void {
    if (keyId) {
      this.hits.delete(keyId);
    } else {
      this.hits.clear();
    }
  }
}

export function maskClientIp(rawIp: string | undefined): string {
  const s = String(rawIp || '').trim();
  if (!s) return 'unknown';
  if (s.includes('.')) {
    const parts = s.split('.');
    if (parts.length === 4) {
      return `${parts[0]}.${parts[1]}.${parts[2]}.0`;
    }
  }
  if (s.includes(':')) {
    const segs = s.split(':').slice(0, 3);
    return `${segs.join(':')}::/48`;
  }
  return 'masked';
}

export interface ParsedImageDimensions {
  valid: boolean;
  mimeType: 'image/png' | 'image/jpeg' | 'image/webp' | null;
  width: number;
  height: number;
  aspectRatio: number;
  reason?: string;
}

/**
 * Inspects image headers from raw bytes (PNG IHDR, JPEG SOF0-SOF15, WebP VP8/VP8L/VP8X)
 * so the backend catches corrupt, spoofed, or undersized image uploads without native binaries.
 */
export function parseImageDimensionsFromBuffer(buf: Buffer): ParsedImageDimensions {
  if (!Buffer.isBuffer(buf) || buf.length < 16) {
    return { valid: false, mimeType: null, width: 0, height: 0, aspectRatio: 0, reason: 'Berkas gambar kosong atau terlalu kecil.' };
  }

  // PNG signature: 89 50 4E 47 0D 0A 1A 0A + IHDR
  if (
    buf.length >= 24 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a &&
    buf.toString('ascii', 12, 16) === 'IHDR'
  ) {
    const width = buf.readUInt32BE(16);
    const height = buf.readUInt32BE(20);
    if (width <= 0 || height <= 0 || width > 16000 || height > 16000) {
      return { valid: false, mimeType: 'image/png', width: 0, height: 0, aspectRatio: 0, reason: 'Header dimensi PNG tidak valid atau rusak.' };
    }
    return { valid: true, mimeType: 'image/png', width, height, aspectRatio: Number((width / height).toFixed(4)) };
  }

  // JPEG signature: FF D8
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    let offset = 2;
    while (offset + 4 <= buf.length) {
      if (buf[offset] !== 0xff) {
        offset += 1;
        continue;
      }
      const marker = buf[offset + 1];
      if (marker === 0xd8 || marker === 0xd9 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        offset += 2;
        continue;
      }
      if (offset + 4 > buf.length) break;
      const segLen = buf.readUInt16BE(offset + 2);
      if (segLen < 2 || offset + 2 + segLen > buf.length) break;
      const isSof =
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf);
      if (isSof && offset + 9 <= buf.length) {
        const height = buf.readUInt16BE(offset + 5);
        const width = buf.readUInt16BE(offset + 7);
        if (width <= 0 || height <= 0 || width > 16000 || height > 16000) {
          return { valid: false, mimeType: 'image/jpeg', width: 0, height: 0, aspectRatio: 0, reason: 'Dimensi JPEG tidak valid.' };
        }
        return { valid: true, mimeType: 'image/jpeg', width, height, aspectRatio: Number((width / height).toFixed(4)) };
      }
      offset += 2 + segLen;
    }
    return { valid: false, mimeType: 'image/jpeg', width: 0, height: 0, aspectRatio: 0, reason: 'Berkas JPEG rusak atau tidak memiliki frame dimensi (SOF).' };
  }

  // WebP RIFF....WEBP
  if (
    buf.length >= 30 &&
    buf.toString('ascii', 0, 4) === 'RIFF' &&
    buf.toString('ascii', 8, 12) === 'WEBP'
  ) {
    const chunkHeader = buf.toString('ascii', 12, 16);
    if (chunkHeader === 'VP8X' && buf.length >= 30) {
      const width = 1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16));
      const height = 1 + (buf[27] | (buf[28] << 8) | (buf[29] << 16));
      return { valid: true, mimeType: 'image/webp', width, height, aspectRatio: Number((width / height).toFixed(4)) };
    }
    if (chunkHeader === 'VP8 ' && buf.length >= 30 && buf[23] === 0x9d && buf[24] === 0x01 && buf[25] === 0x2a) {
      const width = buf.readUInt16LE(26) & 0x3fff;
      const height = buf.readUInt16LE(28) & 0x3fff;
      if (width > 0 && height > 0) {
        return { valid: true, mimeType: 'image/webp', width, height, aspectRatio: Number((width / height).toFixed(4)) };
      }
    }
    if (chunkHeader === 'VP8L' && buf.length >= 25 && buf[20] === 0x2f) {
      const bits = buf.readUInt32LE(21);
      const width = (bits & 0x3fff) + 1;
      const height = ((bits >> 14) & 0x3fff) + 1;
      return { valid: true, mimeType: 'image/webp', width, height, aspectRatio: Number((width / height).toFixed(4)) };
    }
    return { valid: false, mimeType: 'image/webp', width: 0, height: 0, aspectRatio: 0, reason: 'Header WebP tidak valid atau rusak.' };
  }

  return { valid: false, mimeType: null, width: 0, height: 0, aspectRatio: 0, reason: 'Format gambar harus berupa PNG, JPEG, atau WebP yang sah.' };
}

export function validateFormalPortraitDimensions(
  dims: ParsedImageDimensions,
  options?: { minWidth?: number; minHeight?: number }
): { ok: boolean; warning: string | null; error: string | null } {
  const minW = options?.minWidth ?? 300;
  const minH = options?.minHeight ?? 400;
  if (!dims.valid) {
    return { ok: false, warning: null, error: dims.reason || 'Berkas gambar rusak atau format tidak didukung.' };
  }
  if (dims.width < minW || dims.height < minH) {
    return {
      ok: false,
      warning: null,
      error: `Resolusi foto terlalu kecil (${dims.width}×${dims.height}px). Gunakan foto formal minimal ${minW}×${minH}px (rasio 3:4).`,
    };
  }
  const ratioDiff = Math.abs(dims.aspectRatio - 0.75);
  if (dims.aspectRatio > 0.9 || dims.aspectRatio < 0.55) {
    return {
      ok: false,
      warning: null,
      error: `Proporsi foto tidak sesuai standar pas foto formal 3:4 (terdeteksi ${dims.width}×${dims.height}px). Harap sesuaikan di cropper.`,
    };
  }
  const warning = ratioDiff > 0.08
    ? `Rasio gambar (${dims.aspectRatio.toFixed(2)}) sedikit menyimpang dari standar pas foto 3:4 (0.75). Pastikan kepala dan bahu tidak terpotong.`
    : null;
  return { ok: true, warning, error: null };
}

export function buildPublicApiEnvelope<T>(
  data: T,
  requestId: string,
  extraMeta?: Record<string, unknown>
): {
  success: true;
  data: T;
  meta: {
    version: 'v1';
    request_id: string;
    generated_at: string;
    [key: string]: unknown;
  };
} {
  return {
    success: true,
    data,
    meta: {
      version: 'v1',
      request_id: requestId,
      generated_at: new Date().toISOString(),
      ...(extraMeta || {}),
    },
  };
}

export function slugifyProvinceOrEntity(raw: string, fallback = 'item'): string {
  const cleaned = String(raw || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  return cleaned || fallback;
}

const STRIPPED_PII_FIELDS = new Set([
  'nik',
  'nisn',
  'npsn',
  'full_address',
  'fullAddress',
  'address',
  'alamat',
  'alamat_rumah',
  'birth_date',
  'birthDate',
  'tanggal_lahir',
  'birth_place',
  'birthPlace',
  'phone',
  'no_hp',
  'telephone',
  'guardian_phone',
  'guardianPhone',
  'guardian_name',
  'guardianName',
  'email',
  'personal_email',
  'password',
  'password_hash',
  'key_hash',
  'secret',
  'token',
  'review_note',
  'revision_reason',
  'coaching_note',
  'internal_note',
  'submitted_by_user_id',
  'reviewed_by_user_id',
  'docs_checklist_json',
]);

/**
 * Defense-in-depth sanitizer ensuring public responses and /api/v1 payloads never leak PII
 * or internal fields even if extra keys accidentally appear on a source object.
 */
export function sanitizePublicRecord<T>(input: T): T {
  if (input === null || input === undefined) return input;
  if (Array.isArray(input)) {
    return input.map((item) => sanitizePublicRecord(item)) as unknown as T;
  }
  if (typeof input === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
      if (STRIPPED_PII_FIELDS.has(k)) continue;
      out[k] = sanitizePublicRecord(v);
    }
    return out as T;
  }
  return input;
}
