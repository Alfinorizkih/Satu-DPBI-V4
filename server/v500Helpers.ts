import crypto from 'node:crypto';

export interface MapCategoryColors {
  aktif: string;
  dalam_pembinaan: string;
  belum_terbentuk: string;
}

export const DEFAULT_MAP_CATEGORY_COLORS: MapCategoryColors = {
  aktif: '#0284C7',
  dalam_pembinaan: '#F59E0B',
  belum_terbentuk: '#CBD5E1',
};

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

export function resolveMapCategoryColors(raw: unknown): MapCategoryColors {
  if (!raw) return { ...DEFAULT_MAP_CATEGORY_COLORS };
  let parsed: Record<string, unknown> = {};
  if (typeof raw === 'string') {
    try {
      const obj = JSON.parse(raw);
      if (obj && typeof obj === 'object') parsed = obj as Record<string, unknown>;
    } catch {
      return { ...DEFAULT_MAP_CATEGORY_COLORS };
    }
  } else if (typeof raw === 'object') {
    parsed = raw as Record<string, unknown>;
  }
  const aktif = typeof parsed.aktif === 'string' && HEX_COLOR_RE.test(parsed.aktif.trim()) ? parsed.aktif.trim() : DEFAULT_MAP_CATEGORY_COLORS.aktif;
  const dalam_pembinaan =
    typeof parsed.dalam_pembinaan === 'string' && HEX_COLOR_RE.test(parsed.dalam_pembinaan.trim())
      ? parsed.dalam_pembinaan.trim()
      : DEFAULT_MAP_CATEGORY_COLORS.dalam_pembinaan;
  const belum_terbentuk =
    typeof parsed.belum_terbentuk === 'string' && HEX_COLOR_RE.test(parsed.belum_terbentuk.trim())
      ? parsed.belum_terbentuk.trim()
      : DEFAULT_MAP_CATEGORY_COLORS.belum_terbentuk;
  return { aktif, dalam_pembinaan, belum_terbentuk };
}

/**
 * Menghitung tanggal mulai dan selesai angkatan DPBI (standar masa tugas 3 bulan).
 * Menjaga keamanan batas akhir bulan (misalnya 30 November -> 28/29 Februari).
 */
export function computeThreeMonthCohortDates(
  startDateIso: string,
  durationMonths = 3
): { startDate: string; endDate: string; durationMonths: number } {
  const safeMonths = Number.isFinite(durationMonths) && durationMonths >= 1 && durationMonths <= 24 ? Math.round(durationMonths) : 3;
  const cleanStart = /^\d{4}-\d{2}-\d{2}/.test(String(startDateIso || '').trim())
    ? String(startDateIso).trim().slice(0, 10)
    : new Date().toISOString().slice(0, 10);
  const [y, m, d] = cleanStart.split('-').map(Number);
  const targetYear = y + Math.floor((m - 1 + safeMonths) / 12);
  const targetMonthZero = (m - 1 + safeMonths) % 12;
  const lastDayOfTargetMonth = new Date(Date.UTC(targetYear, targetMonthZero + 1, 0)).getUTCDate();
  const clampedDay = Math.min(d, lastDayOfTargetMonth);
  const endDt = new Date(Date.UTC(targetYear, targetMonthZero, clampedDay));
  return {
    startDate: cleanStart,
    endDate: endDt.toISOString().slice(0, 10),
    durationMonths: safeMonths,
  };
}

export const LKL_OBLIGATION_WINDOW_HOURS = 7 * 24;

export function computeLklDueAtIso(activityCompletedAtIso: string): string {
  const parsed = Date.parse(String(activityCompletedAtIso || ''));
  const baseMs = Number.isFinite(parsed) ? parsed : Date.now();
  return new Date(baseMs + LKL_OBLIGATION_WINDOW_HOURS * 3600_000).toISOString();
}

export function computeLklRemainingSummary(
  dueAtIso: string,
  nowMs = Date.now()
): { hoursRemaining: number; daysRemaining: number; isOverdue: boolean; label: string } {
  const dueMs = Date.parse(String(dueAtIso || ''));
  if (!Number.isFinite(dueMs)) {
    return { hoursRemaining: 0, daysRemaining: 0, isOverdue: false, label: 'Tenggat tidak terdefinisi' };
  }
  const diffMs = dueMs - nowMs;
  const hoursRemaining = Math.ceil(diffMs / 3600_000);
  const daysRemaining = Math.ceil(diffMs / 86_400_000);
  if (diffMs < 0) {
    const lateHours = Math.max(1, Math.abs(Math.floor(diffMs / 3600_000)));
    const lateDays = Math.floor(lateHours / 24);
    return {
      hoursRemaining,
      daysRemaining,
      isOverdue: true,
      label: lateDays >= 1 ? `Terlambat ${lateDays} hari` : `Terlambat ${lateHours} jam`,
    };
  }
  if (hoursRemaining <= 24) {
    return { hoursRemaining, daysRemaining, isOverdue: false, label: `Sisa ${Math.max(1, hoursRemaining)} jam` };
  }
  return { hoursRemaining, daysRemaining, isOverdue: false, label: `Sisa ${daysRemaining} hari` };
}

export interface EmailVariableSpec {
  key: string;
  label: string;
  meaning: string;
  source: string;
  example: string;
}

export const SUPPORTED_EMAIL_VARIABLES: EmailVariableSpec[] = [
  { key: 'nama', label: 'Nama Lengkap', meaning: 'Nama lengkap penerima surat elektronik', source: 'users.full_name / personnel.full_name', example: 'Bima Pratama' },
  { key: 'email', label: 'Alamat Email', meaning: 'Alamat email resmi akun penerima', source: 'users.email', example: 'bima@dutapelajar.id' },
  { key: 'role', label: 'Peran / Jabatan', meaning: 'Label jabatan atau role operasional DPBI', source: 'ROLE_LABELS[users.role]', example: 'Duta Provinsi' },
  { key: 'provinsi', label: 'Wilayah Provinsi', meaning: 'Nama provinsi penempatan/asal akun', source: 'provinces.name', example: 'Jawa Tengah' },
  { key: 'kode_anggota', label: 'Kode Anggota', meaning: 'Nomor induk keanggotaan DPBI terverifikasi', source: 'personnel.member_number', example: 'DPBI-2026-014' },
  { key: 'angkatan', label: 'Angkatan', meaning: 'Nama angkatan aktif penerima', source: 'batches.name', example: 'Angkatan III — 2026' },
  { key: 'tanggal', label: 'Tanggal WIB', meaning: 'Tanggal pengiriman pada zona waktu Asia/Jakarta', source: 'Sistem Waktu WIB', example: '28 Desember 2026' },
  { key: 'nama_program', label: 'Nama Program / Agenda', meaning: 'Judul kegiatan atau formulir rujukan', source: 'Konteks acara / formulir', example: 'Pelatihan Kepemimpinan Budaya' },
  { key: 'tautan', label: 'Tautan Resmi', meaning: 'Tautan aksi atau portal SATU DPBI', source: 'Sistem URL Aplikasi', example: 'https://satu.dutapelajarberbudaya.web.id' },
  { key: 'tenggat', label: 'Tenggat Waktu', meaning: 'Batas waktu pengumpulan/tanggapan', source: 'Jadwal modul terkait', example: '4 Januari 2027, 23:59 WIB' },
];

export interface EmailRecipientRecord {
  id?: string;
  email: string;
  fullName?: string;
  role?: string;
  provinceName?: string;
  memberNumber?: string;
  batchName?: string;
  variables?: Record<string, string>;
}

export interface EmailValidationReport {
  valid: boolean;
  usedVariables: string[];
  unknownVariables: string[];
  invalidEmails: string[];
  emptyVariableWarnings: Array<{ email: string; variable: string }>;
  recipientCount: number;
  blockers: string[];
}

const ENGINE_COMPAT_VARS = [
  'jabatan',
  'kabupaten',
  'nomor_anggota',
  'nomor_surat',
  'nomor_pengajuan',
  'nomor_dokumen',
  'judul_kegiatan',
  'tautan_aktivasi',
  'tautan_dokumen',
  'tautan_aksi',
  'catatan_pemeriksa',
  'nama_pemeriksa',
  'nama_organisasi',
  'referensi',
  'jumlah_notifikasi',
];

const ALLOWED_VAR_SET = new Set([
  ...SUPPORTED_EMAIL_VARIABLES.map((v) => v.key),
  ...ENGINE_COMPAT_VARS,
]);
const SIMPLE_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function extractTemplateVariables(text: string): string[] {
  const found = new Set<string>();
  const re = /\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(String(text || ''))) !== null) {
    if (m[1]) found.add(m[1].trim());
  }
  return Array.from(found);
}

export function validateEmailComposerDraft(params: {
  subject: string;
  body: string;
  recipients: EmailRecipientRecord[];
  extraAllowedVars?: string[];
}): EmailValidationReport {
  const allowed = new Set([...ALLOWED_VAR_SET, ...(params.extraAllowedVars || [])]);
  const usedVariables = Array.from(
    new Set([
      ...extractTemplateVariables(params.subject),
      ...extractTemplateVariables(params.body),
    ])
  );
  const unknownVariables = usedVariables.filter((v) => !allowed.has(v));
  const invalidEmails: string[] = [];
  const emptyVariableWarnings: Array<{ email: string; variable: string }> = [];

  for (const r of params.recipients) {
    const email = String(r.email || '').trim();
    if (!email || !SIMPLE_EMAIL_RE.test(email)) {
      invalidEmails.push(email || '(email kosong)');
      continue;
    }
    const resolved: Record<string, string> = {
      nama: String(r.fullName || '').trim(),
      email,
      role: String(r.role || '').trim(),
      jabatan: String(r.role || '').trim(),
      provinsi: String(r.provinceName || '').trim(),
      kode_anggota: String(r.memberNumber || '').trim(),
      nomor_anggota: String(r.memberNumber || '').trim(),
      angkatan: String(r.batchName || '').trim(),
      tanggal: new Date().toISOString().slice(0, 10),
      ...(r.variables || {}),
    };
    for (const v of usedVariables) {
      if (!unknownVariables.includes(v) && !String(resolved[v] || '').trim()) {
        // Optional contextual vars like tautan/tenggat/nama_program may be filled at send time if supplied, warn on member identity blanks
        if (['nama', 'role', 'jabatan', 'provinsi', 'kode_anggota', 'nomor_anggota', 'angkatan', 'email'].includes(v)) {
          emptyVariableWarnings.push({ email, variable: v });
        }
      }
    }
  }

  const blockers: string[] = [];
  if (!String(params.subject || '').trim()) blockers.push('Subjek email wajib diisi.');
  if (!String(params.body || '').trim()) blockers.push('Isi email tidak boleh kosong.');
  if (params.recipients.length === 0) blockers.push('Minimal satu penerima email wajib dipilih.');
  if (unknownVariables.length > 0) {
    blockers.push(`Variabel tidak dikenali: ${unknownVariables.map((v) => `{{${v}}}`).join(', ')}`);
  }
  if (invalidEmails.length > 0) {
    blockers.push(`Terdapat ${invalidEmails.length} alamat email penerima yang tidak valid.`);
  }

  return {
    valid: blockers.length === 0,
    usedVariables,
    unknownVariables,
    invalidEmails,
    emptyVariableWarnings,
    recipientCount: params.recipients.length,
    blockers,
  };
}

export interface BranchRuleCondition {
  dependsOnKey: string;
  operator: 'equals' | 'not_equals' | 'contains' | 'not_empty';
  value?: string;
}

export interface BranchableFormField {
  key: string;
  type?: string;
  condition?: BranchRuleCondition | null;
}

export function evaluateFormFieldVisibility(
  field: BranchableFormField,
  answers: Record<string, unknown>
): boolean {
  const cond = field.condition;
  if (!cond || !cond.dependsOnKey) return true;
  const rawVal = answers[cond.dependsOnKey];
  const valStr = Array.isArray(rawVal) ? rawVal.map(String).join(',').toLowerCase() : String(rawVal ?? '').trim().toLowerCase();
  const targetStr = String(cond.value ?? '').trim().toLowerCase();
  switch (cond.operator) {
    case 'not_empty':
      return Array.isArray(rawVal) ? rawVal.length > 0 : valStr.length > 0;
    case 'equals':
      return Array.isArray(rawVal)
        ? rawVal.some((item) => String(item).trim().toLowerCase() === targetStr)
        : valStr === targetStr;
    case 'not_equals':
      return Array.isArray(rawVal)
        ? !rawVal.some((item) => String(item).trim().toLowerCase() === targetStr)
        : valStr !== targetStr;
    case 'contains':
      return valStr.includes(targetStr);
    default:
      return true;
  }
}

export function signTenantWebhookPayload(
  secret: string,
  timestampSec: number,
  payloadJson: string
): string {
  const message = `${timestampSec}.${payloadJson}`;
  return crypto.createHmac('sha256', secret).update(message, 'utf8').digest('hex');
}

export function validateWebhookTargetUrl(
  rawUrl: string,
  allowLocalhostForTest = false
): { valid: boolean; reason?: string; normalized?: string } {
  const cleaned = String(rawUrl || '').trim();
  if (!cleaned) return { valid: false, reason: 'URL endpoint webhook wajib diisi.' };
  let parsed: URL;
  try {
    parsed = new URL(cleaned);
  } catch {
    return { valid: false, reason: 'Format URL webhook tidak valid.' };
  }
  if (!['https:', 'http:'].includes(parsed.protocol)) {
    return { valid: false, reason: 'Webhook hanya mendukung protokol HTTP atau HTTPS.' };
  }
  const host = parsed.hostname.toLowerCase();
  const isPrivateHost =
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host.endsWith('.local') ||
    host.startsWith('10.') ||
    host.startsWith('192.168.') ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
    host === '169.254.169.254';
  if (isPrivateHost && !allowLocalhostForTest) {
    return { valid: false, reason: 'Target host privat / loopback tidak diizinkan demi mencegah SSRF.' };
  }
  return { valid: true, normalized: parsed.toString() };
}
