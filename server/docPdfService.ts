import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import zlib from 'node:zlib';
import type { DatabaseSync } from 'node:sqlite';
import sharp from 'sharp';
import { PDFDocument, PDFName, PDFRawStream, StandardFonts, degrees, rgb, type PDFFont, type PDFImage, type PDFPage } from 'pdf-lib';
import JSZip from 'jszip';
import QRCode from 'qrcode';
import { PRIVATE_STORAGE_DIR } from './db';
import {
  buildVerificationUrl,
  DEFAULT_SIGNATURE_PLACEMENT_LANDSCAPE,
  DEFAULT_SIGNATURE_PLACEMENT_PORTRAIT,
  DOC_TYPE_MAP,
  formatOfficialCertificateNumber,
  formatOfficialLetterNumber,
  formatOfficialProposalNumber,
  getSequenceCategoryAndPeriod,
  OFFICIAL_ORG_NAME,
  OFFICIAL_VERIFICATION_FOOTER_TEXT,
  type OfficialDocumentKind,
  type OfficialNumberingKind,
  type PdfInspectionStatus,
  type SignaturePlacementConfig,
  type SignatureTrustLevel,
  type StampMode,
} from '../src/lib/documentVerify';

const execFileAsync = promisify(execFile);

const DPBI_LOGO_PATH = path.resolve(process.cwd(), 'public', 'assets', 'aistudio', 'logotp_bf31c116.png');
const DPBI_WATERMARK_PATTERN_PATH = path.resolve(process.cwd(), 'public', 'assets', 'optimized', 'watermark-pattern.png');

let cachedLogoBytes: Buffer | null = null;
let cachedLogoBase64DataUrl: string | null = null;
let cachedWatermarkBytes: Buffer | null = null;

export function getOfficialDpbiLogoBytes(): Buffer | null {
  if (cachedLogoBytes) return cachedLogoBytes;
  try {
    if (fs.existsSync(DPBI_LOGO_PATH)) {
      cachedLogoBytes = fs.readFileSync(DPBI_LOGO_PATH);
      return cachedLogoBytes;
    }
  } catch {
    // non-fatal fallback if logo file missing in test
  }
  return null;
}

let cachedMonoLogoBytes: Buffer | null = null;

export async function getMonochromeDpbiLogoBytes(): Promise<Buffer | null> {
  if (cachedMonoLogoBytes) return cachedMonoLogoBytes;
  const raw = getOfficialDpbiLogoBytes();
  if (!raw) return null;
  try {
    cachedMonoLogoBytes = await sharp(raw).grayscale().ensureAlpha().png().toBuffer();
    return cachedMonoLogoBytes;
  } catch {
    return raw;
  }
}

export function getOfficialWatermarkPatternBytes(): Buffer | null {
  if (cachedWatermarkBytes) return cachedWatermarkBytes;
  try {
    if (fs.existsSync(DPBI_WATERMARK_PATTERN_PATH)) {
      cachedWatermarkBytes = fs.readFileSync(DPBI_WATERMARK_PATTERN_PATH);
      return cachedWatermarkBytes;
    }
  } catch {
    // optional pattern image
  }
  return null;
}

export function getOfficialDpbiLogoDataUrl(): string | null {
  if (cachedLogoBase64DataUrl) return cachedLogoBase64DataUrl;
  const bytes = getOfficialDpbiLogoBytes();
  if (!bytes) return null;
  cachedLogoBase64DataUrl = `data:image/png;base64,${bytes.toString('base64')}`;
  return cachedLogoBase64DataUrl;
}

/**
 * Normalizes text safely for PDF StandardFonts (WinAnsi) without crashing on exotic Unicode glyphs.
 */
export function sanitizeWinAnsiText(input: string): string {
  return String(input ?? '')
    .replace(/\u2014|\u2013/g, '-')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u2022/g, '*')
    .replace(/[^\x09\x0A\x0D\x20-\x7E\xA0-\xFF]/g, ' ');
}

function wrapTextToLines(text: string, font: PDFFont, fontSize: number, maxWidth: number): string[] {
  const safe = sanitizeWinAnsiText(text);
  const paragraphs = safe.split(/\r?\n/);
  const lines: string[] = [];

  for (const para of paragraphs) {
    const trimmed = para.trim();
    if (!trimmed) {
      lines.push('');
      continue;
    }
    const words = trimmed.split(/\s+/);
    let current = '';
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (font.widthOfTextAtSize(candidate, fontSize) <= maxWidth) {
        current = candidate;
      } else {
        if (current) lines.push(current);
        if (font.widthOfTextAtSize(word, fontSize) <= maxWidth) {
          current = word;
        } else {
          // Break overly long token cleanly
          let chunk = '';
          for (const ch of word) {
            if (font.widthOfTextAtSize(chunk + ch, fontSize) > maxWidth && chunk) {
              lines.push(chunk);
              chunk = ch;
            } else {
              chunk += ch;
            }
          }
          current = chunk;
        }
      }
    }
    if (current) lines.push(current);
  }
  return lines;
}

export function formatJakartaReadableDate(dateInput?: string | Date | null): string {
  try {
    const d = dateInput ? new Date(dateInput) : new Date();
    if (Number.isNaN(d.getTime())) return String(dateInput || '-');
    return new Intl.DateTimeFormat('id-ID', {
      timeZone: 'Asia/Jakarta',
      day: '2-digit',
      month: 'long',
      year: 'numeric',
    }).format(d);
  } catch {
    return String(dateInput || '-');
  }
}

export function formatJakartaStampTime(iso?: string | null): string {
  try {
    const d = iso ? new Date(iso) : new Date();
    if (Number.isNaN(d.getTime())) return String(iso || '-');
    return `${new Intl.DateTimeFormat('id-ID', {
      timeZone: 'Asia/Jakarta',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(d)} WIB`;
  } catch {
    return String(iso || '-');
  }
}

export function getQrModuleMatrix(verifyUrl: string): { size: number; isDark: (r: number, c: number) => boolean; centerCutoutRadius: number } {
  const qr = QRCode.create(verifyUrl, { errorCorrectionLevel: 'H' });
  const size = qr.modules.size;
  // Error correction H tolerates up to 30% occlusion; a 21% centered cutout leaves >=26% safety margin
  // and keeps all 7x7 corner finder patterns + timing patterns 100% unobstructed.
  const centerCutoutRadius = Math.max(2, Math.floor(size * 0.11));
  const center = (size - 1) / 2;
  const isInCutout = (r: number, c: number) =>
    Math.abs(r - center) <= centerCutoutRadius && Math.abs(c - center) <= centerCutoutRadius;

  return {
    size,
    centerCutoutRadius,
    isDark: (r: number, c: number) => {
      if (isInCutout(r, c)) return false;
      return Boolean(qr.modules.get(r, c));
    },
  };
}

export function generateQrSvgWithCenterLogo(verifyUrl: string, sizePx = 220): string {
  const { size, isDark, centerCutoutRadius } = getQrModuleMatrix(verifyUrl);
  const quiet = 3;
  const totalModules = size + quiet * 2;
  const scale = sizePx / totalModules;

  const rects: string[] = [];
  for (let r = 0; r < size; r += 1) {
    for (let c = 0; c < size; c += 1) {
      if (isDark(r, c)) {
        const x = ((c + quiet) * scale).toFixed(2);
        const y = ((r + quiet) * scale).toFixed(2);
        const w = (scale + 0.08).toFixed(2);
        rects.push(`<rect x="${x}" y="${y}" width="${w}" height="${w}" fill="#0F172A"/>`);
      }
    }
  }

  const cutoutDiameter = ((centerCutoutRadius * 2 + 1) * scale).toFixed(2);
  const cutoutPos = ((sizePx - Number(cutoutDiameter)) / 2).toFixed(2);
  const logoPadding = Math.max(3, scale * 0.65);
  const logoSize = Math.max(16, Number(cutoutDiameter) - logoPadding * 2).toFixed(2);
  const logoPos = ((sizePx - Number(logoSize)) / 2).toFixed(2);
  const centerXy = (sizePx / 2).toFixed(2);
  const logoRadius = (Number(cutoutDiameter) / 2).toFixed(2);
  const dataUrl = getOfficialDpbiLogoDataUrl();

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${sizePx} ${sizePx}" width="${sizePx}" height="${sizePx}" role="img" aria-label="QR Verifikasi Resmi SATU DPBI">
  <rect width="${sizePx}" height="${sizePx}" rx="10" fill="#FFFFFF"/>
  ${rects.join('')}
  <rect x="${cutoutPos}" y="${cutoutPos}" width="${cutoutDiameter}" height="${cutoutDiameter}" rx="8" fill="#FFFFFF" stroke="#E2E8F0" stroke-width="1"/>
  <circle cx="${centerXy}" cy="${centerXy}" r="${logoRadius}" fill="#FFFFFF"/>
  ${
    dataUrl
      ? `<image href="${dataUrl}" x="${logoPos}" y="${logoPos}" width="${logoSize}" height="${logoSize}" preserveAspectRatio="xMidYMid meet"/>`
      : `<text x="${centerXy}" y="${centerXy}" text-anchor="middle" dominant-baseline="central" font-family="sans-serif" font-size="11" font-weight="700" fill="#0F172A">DPBI</text>`
  }
</svg>`;
}

export async function generateQrPngBuffer(verifyUrl: string, sizePx = 420): Promise<Buffer> {
  return QRCode.toBuffer(verifyUrl, {
    type: 'png',
    errorCorrectionLevel: 'H',
    width: Math.max(160, Math.min(1024, Math.round(sizePx))),
    margin: 2,
    color: {
      dark: '#0F172A',
      light: '#FFFFFF',
    },
  });
}

async function drawQrWithCenterLogoOnPdf(
  pdfDoc: PDFDocument,
  page: PDFPage,
  verifyUrl: string,
  x: number,
  y: number,
  sizePt: number,
  embeddedLogo?: PDFImage | null
): Promise<void> {
  const { size, isDark, centerCutoutRadius } = getQrModuleMatrix(verifyUrl);
  const quiet = 2;
  const totalModules = size + quiet * 2;
  const modSize = sizePt / totalModules;

  // Crisp white QR canvas with subtle border
  page.drawRectangle({
    x,
    y,
    width: sizePt,
    height: sizePt,
    color: rgb(1, 1, 1),
    borderColor: rgb(0.84, 0.87, 0.91),
    borderWidth: 0.6,
  });

  const navy = rgb(0.06, 0.09, 0.16);
  for (let r = 0; r < size; r += 1) {
    for (let c = 0; c < size; c += 1) {
      if (isDark(r, c)) {
        const px = x + (c + quiet) * modSize;
        // PDF origin is bottom-left, invert row for top-to-bottom QR orientation
        const py = y + sizePt - (r + quiet + 1) * modSize;
        page.drawRectangle({
          x: px,
          y: py,
          width: modSize + 0.05,
          height: modSize + 0.05,
          color: navy,
        });
      }
    }
  }

  const cutoutPt = (centerCutoutRadius * 2 + 1) * modSize;
  const cutoutX = x + (sizePt - cutoutPt) / 2;
  const cutoutY = y + (sizePt - cutoutPt) / 2;

  page.drawRectangle({
    x: cutoutX,
    y: cutoutY,
    width: cutoutPt,
    height: cutoutPt,
    color: rgb(1, 1, 1),
    borderColor: rgb(0.88, 0.9, 0.93),
    borderWidth: 0.5,
  });

  if (embeddedLogo) {
    const pad = Math.max(2, modSize * 0.55);
    const logoSize = Math.max(8, cutoutPt - pad * 2);
    page.drawImage(embeddedLogo, {
      x: x + (sizePt - logoSize) / 2,
      y: y + (sizePt - logoSize) / 2,
      width: logoSize,
      height: logoSize,
    });
  }
}

export function drawMandatoryVerificationFooter(
  page: PDFPage,
  regularFont: PDFFont,
  italicFont: PDFFont,
  customFooterText?: string | null
): void {
  const { width } = page.getSize();
  const marginX = 44;
  const maxWidth = width - marginX * 2;
  const footerStr = (customFooterText && customFooterText.trim()) || OFFICIAL_VERIFICATION_FOOTER_TEXT;
  const lines = wrapTextToLines(footerStr, italicFont, 6.4, maxWidth);

  page.drawLine({
    start: { x: marginX, y: 60 },
    end: { x: width - marginX, y: 60 },
    thickness: 0.6,
    color: rgb(0.8, 0.84, 0.89),
  });

  let cursorY = 52;
  for (const line of lines.slice(0, 5)) {
    page.drawText(line, {
      x: marginX,
      y: cursorY,
      size: 6.4,
      font: regularFont,
      color: rgb(0.32, 0.37, 0.44),
    });
    cursorY -= 8.4;
  }
}

export interface OfficialNumberAllocationResult {
  documentNumber: string;
  seq: number;
  categoryKey: string;
  periodKey: string;
  numberingKind?: OfficialNumberingKind;
}

const numberingMutexQueues = new Map<string, Promise<void>>();

/**
 * Serializes async PDF build + DB number commitment per numbering scope (e.g. SURAT:2026)
 * so concurrent approvals never collide or burn sequence numbers on failure.
 */
export async function withOfficialNumberingLock<T>(
  lockKey: string,
  fn: () => Promise<T>
): Promise<T> {
  const prev = numberingMutexQueues.get(lockKey) || Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  numberingMutexQueues.set(lockKey, prev.then(() => current, () => current));
  await prev;
  try {
    return await fn();
  } finally {
    release();
    if (numberingMutexQueues.get(lockKey) === current) {
      numberingMutexQueues.delete(lockKey);
    }
  }
}

/**
 * Reads the next available official document number WITHOUT advancing the stored sequence.
 * Call commitOfficialNumberSequence inside the final BEGIN IMMEDIATE transaction once PDF build succeeds.
 */
export function previewNextOfficialNumber(
  db: DatabaseSync,
  params: {
    documentKind: OfficialDocumentKind;
    numberingKindOverride?: OfficialNumberingKind | null;
    typeCode?: string | null;
    activityCode?: string | null;
    batchCode?: string | null;
    issuedAt?: string | Date | null;
  }
): OfficialNumberAllocationResult {
  const scope = getSequenceCategoryAndPeriod({
    documentKind: params.documentKind,
    numberingKindOverride: params.numberingKindOverride,
    typeCode: params.typeCode,
    activityCode: params.activityCode,
    batchCode: params.batchCode,
    issuedAt: params.issuedAt,
  });

  const existingRow = db
    .prepare('SELECT last_seq FROM document_number_sequences WHERE category_key = ? AND period_key = ?')
    .get(scope.categoryKey, scope.periodKey) as { last_seq: number } | undefined;

  let candidateSeq = existingRow ? Number(existingRow.last_seq) + 1 : 1;
  let formatted = '';

  for (let guard = 0; guard < 1000; guard += 1) {
    if (scope.numberingKind === 'proposal') {
      formatted = formatOfficialProposalNumber({
        seq: candidateSeq,
        activityCode: params.activityCode || params.typeCode || 'PRO-SOS',
        issuedAt: params.issuedAt,
      });
    } else if (scope.numberingKind === 'sertifikat') {
      formatted = formatOfficialCertificateNumber({
        seq: candidateSeq,
        certTypeCode: params.typeCode || 'PK',
        batchCode: params.batchCode || 'A1',
        year: Number(scope.periodKey),
        issuedAt: params.issuedAt,
      });
    } else {
      formatted = formatOfficialLetterNumber({
        seq: candidateSeq,
        typeCode: params.typeCode || 'INT',
        activityCode: params.activityCode,
        issuedAt: params.issuedAt,
      });
    }

    let collision = db
      .prepare(
        `SELECT 1 FROM official_documents WHERE UPPER(document_number) = UPPER(?)
         UNION
         SELECT 1 FROM documents WHERE UPPER(document_number) = UPPER(?)
         LIMIT 1`
      )
      .get(formatted, formatted);

    if (!collision) {
      try {
        collision = db
          .prepare('SELECT 1 FROM official_number_cancellations WHERE UPPER(cancelled_number) = UPPER(?) LIMIT 1')
          .get(formatted);
      } catch {
        // table may not exist in older pre-migration unit fixture
      }
    }

    if (!collision) {
      try {
        collision = db
          .prepare('SELECT 1 FROM deleted_document_tombstones WHERE UPPER(document_number) = UPPER(?) LIMIT 1')
          .get(formatted);
      } catch {
        // table may not exist in older pre-migration unit fixture
      }
    }

    if (!collision) {
      break;
    }
    candidateSeq += 1;
  }

  return {
    documentNumber: formatted,
    seq: candidateSeq,
    categoryKey: scope.categoryKey,
    periodKey: scope.periodKey,
    numberingKind: scope.numberingKind,
  };
}

/**
 * Advances the stored sequence atomically inside the caller's final transaction.
 */
export function commitOfficialNumberSequence(
  db: DatabaseSync,
  categoryKey: string,
  periodKey: string,
  seq: number
): void {
  const nowIso = new Date().toISOString();
  db.prepare(
    `INSERT INTO document_number_sequences (category_key, period_key, last_seq, updated_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(category_key, period_key) DO UPDATE SET
       last_seq = MAX(document_number_sequences.last_seq, excluded.last_seq),
       updated_at = excluded.updated_at`
  ).run(categoryKey, periodKey, seq, nowIso);
}

/**
 * Atomically allocates the next official sequential document number without ever reusing issued/revoked/cancelled numbers.
 */
export function allocateNextOfficialNumber(
  db: DatabaseSync,
  params: {
    documentKind: OfficialDocumentKind;
    numberingKindOverride?: OfficialNumberingKind | null;
    typeCode?: string | null;
    activityCode?: string | null;
    batchCode?: string | null;
    issuedAt?: string | Date | null;
  }
): OfficialNumberAllocationResult {
  db.exec('SAVEPOINT alloc_official_num;');
  try {
    const alloc = previewNextOfficialNumber(db, params);
    commitOfficialNumberSequence(db, alloc.categoryKey, alloc.periodKey, alloc.seq);
    db.exec('RELEASE SAVEPOINT alloc_official_num;');
    return alloc;
  } catch (err) {
    db.exec('ROLLBACK TO SAVEPOINT alloc_official_num;');
    db.exec('RELEASE SAVEPOINT alloc_official_num;');
    throw err;
  }
}

export interface LetterheadConfigData {
  id: string;
  name: string;
  scope: 'nasional' | 'sekretariat' | 'korwil' | 'wilayah' | 'khusus';
  provinceCode: string | null;
  orgLine1: string;
  orgLine2: string;
  unitName: string;
  addressLine: string;
  phoneLine: string;
  emailLine: string;
  websiteLine: string;
  logoUrl: string;
  borderStyle: 'double_black' | 'single_navy' | 'custom_image';
  fontFamily: 'TimesRoman' | 'Helvetica';
  fontSize: number;
  spacingPx: number;
  textAlign: 'center' | 'left';
  dividerThickness: number;
  headerImageFileId: string | null;
  watermarkEnabled: boolean;
  watermarkSource: 'pattern' | 'logo';
  watermarkText: string;
  watermarkOpacity: number;
  watermarkSize: number;
  watermarkPosition: 'diagonal' | 'center' | 'tile';
  watermarkSpacing: number;
  watermarkRotation: number;
  watermarkRepeat: boolean;
  isDefault: boolean;
  updatedBy: string;
  updatedAt: string;
}

export function mapLetterheadRow(row: Record<string, unknown>): LetterheadConfigData {
  const scopeVal = String(row.scope || 'nasional');
  const scope = (['nasional', 'sekretariat', 'korwil', 'wilayah', 'khusus'].includes(scopeVal)
    ? scopeVal
    : 'nasional') as LetterheadConfigData['scope'];
  const wmPos = String(row.watermark_position || 'diagonal');
  return {
    id: String(row.id || 'kop-dpbi-resmi'),
    name: String(row.name || 'Kop Surat Resmi Nasional DPBI'),
    scope,
    provinceCode: row.province_code ? String(row.province_code) : null,
    orgLine1: String(row.org_line_1 || 'DUTA PELAJAR'),
    orgLine2: String(row.org_line_2 || 'BERBUDAYA INDONESIA'),
    unitName: String(row.unit_name || ''),
    addressLine: String(row.address_line || ''),
    phoneLine: String(row.phone_line || ''),
    emailLine: String(row.email_line || 'E-mail: dutapelajarberbudayaindonesia@gmail.com'),
    websiteLine: String(row.website_line || 'Website: linktr.ee/dutapelajarberbudaya'),
    logoUrl: String(row.logo_url || '/assets/aistudio/logotp_bf31c116.png'),
    borderStyle: (row.border_style === 'single_navy' || row.border_style === 'custom_image'
      ? row.border_style
      : 'double_black') as LetterheadConfigData['borderStyle'],
    fontFamily: row.font_family === 'Helvetica' ? 'Helvetica' : 'TimesRoman',
    fontSize: Math.max(12, Math.min(22, Number(row.font_size ?? 17) || 17)),
    spacingPx: Math.max(2, Math.min(18, Number(row.spacing_px ?? 6) || 6)),
    textAlign: row.text_align === 'left' ? 'left' : 'center',
    dividerThickness: Math.max(1, Math.min(4, Number(row.divider_thickness ?? 2) || 2)),
    headerImageFileId: row.header_image_file_id ? String(row.header_image_file_id) : null,
    watermarkEnabled: Number(row.watermark_enabled ?? 1) === 1,
    watermarkSource: 'logo',
    watermarkText: '',
    watermarkOpacity: Math.max(5, Math.min(45, Number(row.watermark_opacity ?? 15))),
    watermarkSize: Math.max(20, Math.min(64, Number(row.watermark_size ?? 36) || 36)),
    watermarkPosition: (wmPos === 'center' || wmPos === 'tile' ? wmPos : 'diagonal') as LetterheadConfigData['watermarkPosition'],
    watermarkSpacing: Math.max(80, Math.min(280, Number(row.watermark_spacing ?? 140) || 140)),
    watermarkRotation: Math.max(-85, Math.min(85, Number(row.watermark_rotation ?? -32))),
    watermarkRepeat: Number(row.watermark_repeat ?? 1) === 1,
    isDefault: Number(row.is_default ?? 0) === 1,
    updatedBy: String(row.updated_by || 'system'),
    updatedAt: String(row.updated_at || ''),
  };
}

export function getStaticDefaultLetterhead(): LetterheadConfigData {
  return {
    id: 'kop-dpbi-resmi',
    name: 'Kop Surat Resmi Nasional DPBI',
    scope: 'nasional',
    provinceCode: null,
    orgLine1: 'DUTA PELAJAR',
    orgLine2: 'BERBUDAYA INDONESIA',
    unitName: '',
    addressLine: '',
    phoneLine: '',
    emailLine: 'E-mail: dutapelajarberbudayaindonesia@gmail.com',
    websiteLine: 'Website: linktr.ee/dutapelajarberbudaya',
    logoUrl: '/assets/aistudio/logotp_bf31c116.png',
    borderStyle: 'double_black',
    fontFamily: 'TimesRoman',
    fontSize: 17,
    spacingPx: 6,
    textAlign: 'center',
    dividerThickness: 2,
    headerImageFileId: null,
    watermarkEnabled: true,
    watermarkSource: 'logo',
    watermarkText: '',
    watermarkOpacity: 15,
    watermarkSize: 36,
    watermarkPosition: 'diagonal',
    watermarkSpacing: 140,
    watermarkRotation: -32,
    watermarkRepeat: false,
    isDefault: true,
    updatedBy: 'system',
    updatedAt: '',
  };
}

export function loadDefaultLetterheadConfig(db: DatabaseSync): LetterheadConfigData {
  try {
    if (typeof db?.prepare === 'function') {
      const row = db
        .prepare('SELECT * FROM letterhead_configs ORDER BY is_default DESC, updated_at DESC LIMIT 1')
        .get() as Record<string, unknown> | undefined;
      if (row) return mapLetterheadRow(row);
    }
  } catch {
    // fallback to default official Kop Surat
  }
  return getStaticDefaultLetterhead();
}

export function loadLetterheadConfigById(
  db: DatabaseSync | undefined,
  letterheadId?: string | null,
  provinceCode?: string | null
): LetterheadConfigData {
  if (!db || typeof db.prepare !== 'function') {
    return getStaticDefaultLetterhead();
  }
  try {
    if (letterheadId) {
      const byId = db.prepare('SELECT * FROM letterhead_configs WHERE id = ? LIMIT 1').get(letterheadId) as
        | Record<string, unknown>
        | undefined;
      if (byId) return mapLetterheadRow(byId);
    }
    if (provinceCode) {
      const byProv = db
        .prepare(
          "SELECT * FROM letterhead_configs WHERE scope IN ('korwil', 'wilayah') AND province_code = ? ORDER BY updated_at DESC LIMIT 1"
        )
        .get(provinceCode) as Record<string, unknown> | undefined;
      if (byProv) return mapLetterheadRow(byProv);
    }
  } catch {
    // fallback to national default
  }
  return loadDefaultLetterheadConfig(db);
}

function loadCustomLetterheadImage(
  db: DatabaseSync | undefined,
  headerImageFileId: string | null | undefined
): { bytes: Buffer; mime: string } | null {
  if (!db || !headerImageFileId) return null;
  try {
    const sf = db
      .prepare('SELECT stored_name, mime_type FROM stored_files WHERE id = ?')
      .get(headerImageFileId) as { stored_name?: string; mime_type?: string } | undefined;
    if (!sf?.stored_name) return null;
    const base = path.resolve(PRIVATE_STORAGE_DIR);
    const full = path.resolve(base, path.basename(sf.stored_name));
    if (!full.startsWith(base + path.sep) || !fs.existsSync(full)) return null;
    return { bytes: fs.readFileSync(full), mime: String(sf.mime_type || 'image/png') };
  } catch {
    return null;
  }
}

export interface GenerateTemplatePdfParams {
  documentKind: OfficialDocumentKind;
  title: string;
  documentNumber: string | null;
  verificationId: string;
  subject?: string;
  recipientName?: string;
  unitOrRegion?: string;
  batchCode?: string;
  issuedDate: string;
  expiresAt?: string | null;
  signerName: string;
  signerTitle: string;
  bodyText: string;
  letterheadTitle?: string;
  orientation?: 'portrait' | 'landscape';
  footerText?: string | null;
  letterhead?: Partial<LetterheadConfigData>;
  watermarkEnabled?: boolean;
  db?: DatabaseSync;
}

export async function generateOfficialTemplatePdf(params: GenerateTemplatePdfParams): Promise<Buffer> {
  const def = DOC_TYPE_MAP.get(params.documentKind);
  const orientation = params.orientation || def?.defaultOrientation || 'portrait';
  const pageDims: [number, number] = orientation === 'landscape' ? [841.89, 595.28] : [595.28, 841.89];

  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle(sanitizeWinAnsiText(params.title));
  pdfDoc.setAuthor(OFFICIAL_ORG_NAME);
  pdfDoc.setSubject(sanitizeWinAnsiText(`ID Verifikasi: ${params.verificationId}`));
  pdfDoc.setKeywords(['SATU DPBI', 'DPBI', params.verificationId, params.documentNumber || 'DRAFT']);
  pdfDoc.setCreator('SATU DPBI Document Center');

  const page = pdfDoc.addPage(pageDims);
  const { width, height } = page.getSize();
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontItalic = await pdfDoc.embedFont(StandardFonts.HelveticaOblique);
  const fontTimesBold = await pdfDoc.embedFont(StandardFonts.TimesRomanBold);
  const fontTimesItalic = await pdfDoc.embedFont(StandardFonts.TimesRomanItalic);

  const logoBytes = getOfficialDpbiLogoBytes();
  let embeddedLogo: PDFImage | null = null;
  if (logoBytes) {
    try {
      embeddedLogo = await pdfDoc.embedPng(logoBytes);
    } catch {
      embeddedLogo = null;
    }
  }

  const lh: LetterheadConfigData = {
    ...(params.db ? loadDefaultLetterheadConfig(params.db) : getStaticDefaultLetterhead()),
    ...(params.letterhead || {}),
  };

  const shouldDrawWatermark = params.watermarkEnabled !== false && lh.watermarkEnabled !== false;
  if (shouldDrawWatermark) {
    const wmOpacity = Math.max(0.05, Math.min(0.45, Number(lh.watermarkOpacity ?? 15) / 100));
    const wmPos = lh.watermarkPosition || 'center';
    const wmSize = Math.max(18, Math.min(64, Number(lh.watermarkSize || (orientation === 'landscape' ? 42 : 34))));
    const wmRotationDeg = Number.isFinite(Number(lh.watermarkRotation))
      ? Math.max(-85, Math.min(85, Number(lh.watermarkRotation)))
      : 0;

    // Strictly monochrome official DPBI logo watermark (no unrequested text overlays)
    const monoLogoBytes = await getMonochromeDpbiLogoBytes();
    if (monoLogoBytes) {
      try {
        const embeddedMono = await pdfDoc.embedPng(monoLogoBytes);
        const rawDims = embeddedMono.scale(1);
        const ratio = rawDims.height > 0 ? rawDims.width / rawDims.height : 1;
        const baseTargetSize =
          wmPos === 'center'
            ? Math.min(width, height) * 0.32 * (wmSize / 36)
            : 140 * (wmSize / 36);
        const drawW = ratio >= 1 ? baseTargetSize : baseTargetSize * ratio;
        const drawH = ratio >= 1 ? baseTargetSize / ratio : baseTargetSize;

        if (wmPos === 'tile') {
          const step = Math.max(120, Math.min(260, Number(lh.watermarkSpacing || 170)));
          const tileW = Math.min(drawW, 96);
          const tileH = tileW / (ratio || 1);
          for (let py = 95; py < height - 130; py += step * 1.45) {
            for (let px = 55; px < width - 100; px += step * 1.45) {
              page.drawImage(embeddedMono, {
                x: px,
                y: py,
                width: tileW,
                height: tileH,
                opacity: wmOpacity * 0.45,
                rotate: wmRotationDeg ? degrees(wmRotationDeg) : undefined,
              });
            }
          }
        } else {
          page.drawImage(embeddedMono, {
            x: (width - drawW) / 2,
            y: (height - drawH) / 2,
            width: drawW,
            height: drawH,
            opacity: wmOpacity * 0.55,
            rotate: wmRotationDeg ? degrees(wmRotationDeg) : undefined,
          });
        }
      } catch {
        // non-fatal if monochrome logo embedding fails
      }
    }
  }

  const marginX = 48;
  const navy = rgb(0.06, 0.09, 0.16);
  const sky = rgb(0.01, 0.52, 0.78);
  const slate = rgb(0.28, 0.34, 0.42);

  if (orientation === 'landscape') {
    // Certificate clean decorative frame
    page.drawRectangle({
      x: 22,
      y: 22,
      width: width - 44,
      height: height - 44,
      borderColor: navy,
      borderWidth: 2,
    });
    page.drawRectangle({
      x: 28,
      y: 28,
      width: width - 56,
      height: height - 56,
      borderColor: rgb(0.75, 0.62, 0.24),
      borderWidth: 0.9,
    });

    if (embeddedLogo) {
      page.drawImage(embeddedLogo, {
        x: width / 2 - 26,
        y: height - 96,
        width: 52,
        height: 52,
      });
    }

    const orgLabel = 'DUTA PELAJAR BERBUDAYA INDONESIA (DPBI)';
    const orgW = fontBold.widthOfTextAtSize(orgLabel, 13);
    page.drawText(orgLabel, {
      x: (width - orgW) / 2,
      y: height - 114,
      size: 13,
      font: fontBold,
      color: navy,
    });

    const heading = sanitizeWinAnsiText(params.letterheadTitle || params.title).toUpperCase();
    const hW = fontBold.widthOfTextAtSize(heading, 22);
    page.drawText(heading, {
      x: Math.max(48, (width - hW) / 2),
      y: height - 150,
      size: 22,
      font: fontBold,
      color: sky,
    });

    const numLine = sanitizeWinAnsiText(`Nomor: ${params.documentNumber || 'MENUNGGU PERSETUJUAN RESMI'}`);
    const nW = fontBold.widthOfTextAtSize(numLine, 10.5);
    page.drawText(numLine, {
      x: (width - nW) / 2,
      y: height - 170,
      size: 10.5,
      font: fontBold,
      color: slate,
    });

    if (params.recipientName) {
      const pre = 'Diberikan dengan penuh penghargaan kepada:';
      page.drawText(pre, {
        x: (width - fontRegular.widthOfTextAtSize(pre, 11)) / 2,
        y: height - 208,
        size: 11,
        font: fontRegular,
        color: slate,
      });
      const rec = sanitizeWinAnsiText(params.recipientName);
      const recSize = rec.length > 34 ? 19 : 23;
      page.drawText(rec, {
        x: Math.max(54, (width - fontBold.widthOfTextAtSize(rec, recSize)) / 2),
        y: height - 238,
        size: recSize,
        font: fontBold,
        color: navy,
      });
    }

    const bodyLines = wrapTextToLines(params.bodyText, fontRegular, 11, width - 160);
    let cy = height - 274;
    for (const line of bodyLines.slice(0, 7)) {
      if (line) {
        const lw = fontRegular.widthOfTextAtSize(line, 11);
        page.drawText(line, {
          x: Math.max(80, (width - lw) / 2),
          y: cy,
          size: 11,
          font: fontRegular,
          color: rgb(0.15, 0.2, 0.27),
        });
      }
      cy -= 17;
    }

    const dateLine = sanitizeWinAnsiText(
      `Ditetapkan di ${params.unitOrRegion || 'Jakarta'}, ${formatJakartaReadableDate(params.issuedDate)}`
    );
    page.drawText(dateLine, {
      x: 540,
      y: 176,
      size: 9.5,
      font: fontRegular,
      color: slate,
    });
  } else {
    // Portrait Official Document (Kop Surat Resmi DPBI with configurable level, fonts, spacing & alignment)
    const customImg = loadCustomLetterheadImage(params.db, lh.headerImageFileId);
    let drewCustomHeader = false;
    let kopBottomY = height - 112;

    if (lh.borderStyle === 'custom_image' && customImg) {
      try {
        const embeddedBanner = customImg.mime.includes('png')
          ? await pdfDoc.embedPng(customImg.bytes)
          : await pdfDoc.embedJpg(customImg.bytes);
        const targetW = width - marginX * 2;
        const targetH = Math.min(92, Math.max(54, (embeddedBanner.height / Math.max(1, embeddedBanner.width)) * targetW));
        page.drawImage(embeddedBanner, {
          x: marginX,
          y: height - 30 - targetH,
          width: targetW,
          height: targetH,
        });
        page.drawText('DUTA PELAJAR BERBUDAYA INDONESIA (DPBI)', {
          x: marginX,
          y: height - 24,
          size: 7.5,
          font: fontRegular,
          color: slate,
        });
        kopBottomY = height - 36 - targetH;
        drewCustomHeader = true;
      } catch {
        drewCustomHeader = false;
      }
    }

    if (!drewCustomHeader) {
      let activeEmblem: PDFImage | null = embeddedLogo;
      if (customImg) {
        try {
          activeEmblem = customImg.mime.includes('png')
            ? await pdfDoc.embedPng(customImg.bytes)
            : await pdfDoc.embedJpg(customImg.bytes);
        } catch {
          activeEmblem = embeddedLogo;
        }
      }

      if (activeEmblem) {
        page.drawImage(activeEmblem, {
          x: marginX + 2,
          y: height - 102,
          width: 66,
          height: 66,
        });
      }

      const textBoxLeft = activeEmblem ? marginX + 76 : marginX;
      const textBoxWidth = width - marginX - textBoxLeft;
      const isLeftAlign = lh.textAlign === 'left';
      const centerX = textBoxLeft + textBoxWidth / 2;

      const headingFont = lh.fontFamily === 'Helvetica' ? fontBold : fontTimesBold;
      const metaFont = lh.fontFamily === 'Helvetica' ? fontItalic : fontTimesItalic;
      const hSize = Math.max(12, Math.min(20, Number(lh.fontSize || 17)));
      const lineGap = Math.max(14, hSize + Math.min(6, Math.max(1, Math.round((lh.spacingPx || 6) / 2))));
      const black = rgb(0.05, 0.05, 0.07);
      const headingColor = lh.borderStyle === 'single_navy' ? navy : black;

      const placeX = (textWidth: number) =>
        isLeftAlign ? textBoxLeft : Math.max(textBoxLeft, centerX - textWidth / 2);

      let kopY = height - 50;
      const line1 = sanitizeWinAnsiText(lh.orgLine1 || 'DUTA PELAJAR').toUpperCase();
      page.drawText(line1, {
        x: placeX(headingFont.widthOfTextAtSize(line1, hSize)),
        y: kopY,
        size: hSize,
        font: headingFont,
        color: headingColor,
      });
      kopY -= lineGap;

      const line2 = sanitizeWinAnsiText(lh.orgLine2 || 'BERBUDAYA INDONESIA').toUpperCase();
      page.drawText(line2, {
        x: placeX(headingFont.widthOfTextAtSize(line2, hSize)),
        y: kopY,
        size: hSize,
        font: headingFont,
        color: headingColor,
      });
      kopY -= 14;

      if (lh.unitName?.trim()) {
        const uLine = sanitizeWinAnsiText(lh.unitName.trim()).toUpperCase();
        page.drawText(uLine, {
          x: placeX(headingFont.widthOfTextAtSize(uLine, 10.5)),
          y: kopY,
          size: 10.5,
          font: headingFont,
          color: sky,
        });
        kopY -= 12.5;
      }

      if (lh.addressLine?.trim()) {
        const aLine = sanitizeWinAnsiText(lh.addressLine.trim());
        page.drawText(aLine, {
          x: placeX(fontRegular.widthOfTextAtSize(aLine, 8.8)),
          y: kopY,
          size: 8.8,
          font: fontRegular,
          color: slate,
        });
        kopY -= 11.5;
      }

      const emailParts = [lh.phoneLine?.trim(), lh.emailLine || 'E-mail: dutapelajarberbudayaindonesia@gmail.com'].filter(Boolean);
      const emailStr = sanitizeWinAnsiText(emailParts.join(' · '));
      const emailW = metaFont.widthOfTextAtSize(emailStr, 9.8);
      const emailX = placeX(emailW);
      page.drawText(emailStr, {
        x: emailX,
        y: kopY,
        size: 9.8,
        font: metaFont,
        color: rgb(0.08, 0.36, 0.78),
      });
      page.drawLine({
        start: { x: emailX, y: kopY - 1.5 },
        end: { x: emailX + emailW, y: kopY - 1.5 },
        thickness: 0.6,
        color: rgb(0.08, 0.36, 0.78),
      });
      kopY -= 12.5;

      const webStr = sanitizeWinAnsiText(lh.websiteLine || 'Website: linktr.ee/dutapelajarberbudaya');
      const webW = metaFont.widthOfTextAtSize(webStr, 9.8);
      page.drawText(webStr, {
        x: placeX(webW),
        y: kopY,
        size: 9.8,
        font: metaFont,
        color: black,
      });

      const ruleY = Math.min(height - 107, kopY - 8);
      const divThickness = Math.max(1, Math.min(4, Number(lh.dividerThickness || 2)));
      if (lh.borderStyle === 'single_navy') {
        page.drawLine({
          start: { x: marginX, y: ruleY },
          end: { x: width - marginX, y: ruleY },
          thickness: divThickness,
          color: navy,
        });
        kopBottomY = ruleY - 6;
      } else {
        page.drawLine({
          start: { x: marginX, y: ruleY },
          end: { x: width - marginX, y: ruleY },
          thickness: divThickness + 0.2,
          color: black,
        });
        page.drawLine({
          start: { x: marginX, y: ruleY - 3.5 },
          end: { x: width - marginX, y: ruleY - 3.5 },
          thickness: 0.7,
          color: black,
        });
        kopBottomY = ruleY - 9;
      }
    }

    const docHeading = sanitizeWinAnsiText(params.letterheadTitle || def?.label || params.title).toUpperCase();
    const hW = fontBold.widthOfTextAtSize(docHeading, 13);
    page.drawText(docHeading, {
      x: Math.max(marginX, (width - hW) / 2),
      y: kopBottomY - 18,
      size: 13,
      font: fontBold,
      color: navy,
    });

    const numberStr = sanitizeWinAnsiText(`Nomor: ${params.documentNumber || 'MENUNGGU PENOMORAN RESMI'}`);
    const nW = fontBold.widthOfTextAtSize(numberStr, 10);
    page.drawText(numberStr, {
      x: Math.max(marginX, (width - nW) / 2),
      y: kopBottomY - 34,
      size: 10,
      font: fontBold,
      color: slate,
    });

    let cursorY = kopBottomY - 60;
    const metaRows: [string, string][] = [
      ['Judul Dokumen', params.title],
      ['Tanggal Terbit', formatJakartaReadableDate(params.issuedDate)],
    ];
    if (params.subject) metaRows.push(['Perihal / Agenda', params.subject]);
    if (params.recipientName) metaRows.push(['Kepada / Penerima', params.recipientName]);
    if (params.unitOrRegion) metaRows.push(['Unit / Wilayah', params.unitOrRegion]);
    if (params.batchCode) metaRows.push(['Angkatan / Batch', params.batchCode]);
    if (params.expiresAt) metaRows.push(['Berlaku Hingga', formatJakartaReadableDate(params.expiresAt)]);

    for (const [k, v] of metaRows) {
      page.drawText(sanitizeWinAnsiText(k), { x: marginX, y: cursorY, size: 9.5, font: fontBold, color: slate });
      page.drawText(':', { x: marginX + 106, y: cursorY, size: 9.5, font: fontRegular, color: slate });
      const valLines = wrapTextToLines(v, fontRegular, 9.5, width - marginX * 2 - 118);
      page.drawText(valLines[0] || '-', { x: marginX + 114, y: cursorY, size: 9.5, font: fontRegular, color: navy });
      cursorY -= 15;
    }

    page.drawLine({
      start: { x: marginX, y: cursorY + 3 },
      end: { x: width - marginX, y: cursorY + 3 },
      thickness: 0.6,
      color: rgb(0.86, 0.89, 0.93),
    });
    cursorY -= 16;

    const bodyLines = wrapTextToLines(params.bodyText, fontRegular, 10, width - marginX * 2);
    for (const line of bodyLines) {
      if (cursorY < 205) break;
      if (line) {
        page.drawText(line, {
          x: marginX,
          y: cursorY,
          size: 10,
          font: fontRegular,
          color: rgb(0.14, 0.18, 0.24),
        });
      }
      cursorY -= 14.5;
    }

    // Signer reservation header above signature block
    const placeLine = sanitizeWinAnsiText(
      `Ditetapkan di ${params.unitOrRegion || 'Jakarta'}, ${formatJakartaReadableDate(params.issuedDate)}`
    );
    page.drawText(placeLine, {
      x: 335,
      y: 194,
      size: 9.5,
      font: fontRegular,
      color: slate,
    });
    page.drawText(sanitizeWinAnsiText(params.signerTitle), {
      x: 335,
      y: 182,
      size: 9.5,
      font: fontBold,
      color: navy,
    });
  }

  // Always embed the mandatory official verification footer at the bottom
  drawMandatoryVerificationFooter(page, fontRegular, fontItalic, params.footerText);

  const bytes = await pdfDoc.save();
  return Buffer.from(bytes);
}

export interface StampSignatureOptions {
  documentNumber: string;
  verificationId: string;
  signerName: string;
  signerTitle: string;
  trustLevel: SignatureTrustLevel;
  signedAtIso: string;
  placement?: Partial<SignaturePlacementConfig>;
  stampMode?: StampMode;
  stampFooterIfMissing?: boolean;
  footerText?: string | null;
}

function isSafeExecutableFile(candidatePath: string): boolean {
  try {
    if (!candidatePath || /[\0\r\n;|&$`<>]/.test(candidatePath)) return false;
    const resolved = path.resolve(candidatePath);
    const stat = fs.statSync(resolved);
    if (!stat.isFile()) return false;
    if (process.platform !== 'win32') {
      fs.accessSync(resolved, fs.constants.X_OK);
    }
    return true;
  } catch {
    return false;
  }
}

export function resolveBinaryExecutable(
  binaryNames: string[],
  envOverride?: string | null,
  knownPaths: string[] = []
): string | null {
  const override = String(envOverride || '').trim();
  if (override) {
    if (path.isAbsolute(override) && isSafeExecutableFile(override)) {
      return path.resolve(override);
    }
    const baseOnly = /^[a-zA-Z0-9._-]+$/.test(override) ? [override] : [];
    if (baseOnly.length > 0) {
      const matched = resolveBinaryExecutable(baseOnly, null, []);
      if (matched) return matched;
    }
  }

  for (const candidate of knownPaths) {
    if (isSafeExecutableFile(candidate)) {
      return path.resolve(candidate);
    }
  }

  const pathDirs = String(process.env.PATH || '')
    .split(path.delimiter)
    .map((dir) => dir.trim())
    .filter(Boolean);

  for (const dir of pathDirs) {
    for (const name of binaryNames) {
      const fullPath = path.join(dir, name);
      if (isSafeExecutableFile(fullPath)) {
        return fullPath;
      }
    }
  }

  return null;
}

export function resolveGhostscriptExecutable(): string | null {
  const envPath = process.env.GHOSTSCRIPT_PATH || process.env.GS_PATH || null;
  const binaryNames =
    process.platform === 'win32'
      ? ['gswin64c.exe', 'gswin32c.exe', 'gs.exe', 'gs']
      : ['gs', 'ghostscript'];
  const knownPaths =
    process.platform === 'win32'
      ? []
      : ['/usr/bin/gs', '/usr/local/bin/gs', '/opt/homebrew/bin/gs', '/bin/gs', '/usr/bin/ghostscript'];
  return resolveBinaryExecutable(binaryNames, envPath, knownPaths);
}

export function resolvePdftotextExecutable(): string | null {
  const envPath = process.env.PDFTOTEXT_PATH || null;
  const binaryNames = process.platform === 'win32' ? ['pdftotext.exe', 'pdftotext'] : ['pdftotext'];
  const knownPaths =
    process.platform === 'win32'
      ? []
      : ['/usr/bin/pdftotext', '/usr/local/bin/pdftotext', '/opt/homebrew/bin/pdftotext', '/bin/pdftotext'];
  return resolveBinaryExecutable(binaryNames, envPath, knownPaths);
}

export async function renderPdfPagePreviewPng(
  pdfBuffer: Buffer,
  pageNumber = 1,
  dpi = 144
): Promise<{ pngBuffer: Buffer; pageCount: number; currentPage: number; widthPt: number; heightPt: number }> {
  const pdfDoc = await PDFDocument.load(pdfBuffer, { ignoreEncryption: false });
  const pageCount = pdfDoc.getPageCount();
  if (pageCount < 1) {
    throw new Error('Berkas PDF tidak memiliki halaman untuk dipratinjau.');
  }
  const gsBin = resolveGhostscriptExecutable();
  if (!gsBin) {
    throw new Error(
      "Ghostscript executable tidak ditemukan (periksa /usr/bin/gs, PATH, atau variabel GHOSTSCRIPT_PATH). Pastikan paket 'ghostscript' terpasang di server."
    );
  }
  const currentPage = Math.max(1, Math.min(pageCount, Math.round(Number(pageNumber) || 1)));
  const page = pdfDoc.getPage(currentPage - 1);
  const { width: widthPt, height: heightPt } = page.getSize();
  const safeDpi = Math.max(72, Math.min(220, Math.round(Number(dpi) || 144)));

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dpbi-pdf-preview-'));
  try {
    const inPdf = path.join(tmpDir, 'input.pdf');
    const outPng = path.join(tmpDir, 'page.png');
    fs.writeFileSync(inPdf, pdfBuffer);
    await execFileAsync(
      gsBin,
      [
        '-dSAFER',
        '-dBATCH',
        '-dNOPAUSE',
        '-sDEVICE=png16m',
        `-r${safeDpi}`,
        `-dFirstPage=${currentPage}`,
        `-dLastPage=${currentPage}`,
        `-sOutputFile=${outPng}`,
        inPdf,
      ],
      { timeout: 15_000 }
    );
    if (!fs.existsSync(outPng)) {
      throw new Error('Ghostscript gagal menghasilkan gambar halaman PDF.');
    }
    const pngBuffer = fs.readFileSync(outPng);
    return { pngBuffer, pageCount, currentPage, widthPt: Math.round(widthPt), heightPt: Math.round(heightPt) };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

export async function stampSignatureAndQrOnPdf(
  inputBuffer: Buffer,
  opts: StampSignatureOptions
): Promise<{ finalPdfBuffer: Buffer; sha256Hex: string }> {
  const pdfDoc = await PDFDocument.load(inputBuffer);
  const pages = pdfDoc.getPages();
  if (pages.length === 0) {
    throw new Error('Dokumen PDF tidak memiliki halaman yang valid.');
  }

  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontItalic = await pdfDoc.embedFont(StandardFonts.HelveticaOblique);

  const logoBytes = getOfficialDpbiLogoBytes();
  let embeddedLogo: PDFImage | null = null;
  if (logoBytes) {
    try {
      embeddedLogo = await pdfDoc.embedPng(logoBytes);
    } catch {
      embeddedLogo = null;
    }
  }

  const firstPage = pages[0];
  const { width: firstW, height: firstH } = firstPage.getSize();
  const isLandscape = firstW > firstH;
  const defaults = isLandscape ? DEFAULT_SIGNATURE_PLACEMENT_LANDSCAPE : DEFAULT_SIGNATURE_PLACEMENT_PORTRAIT;
  const stampMode: StampMode =
    opts.stampMode && ['qr_and_tte', 'qr_with_caption', 'qr_only'].includes(opts.stampMode)
      ? opts.stampMode
      : opts.placement?.stampMode && ['qr_and_tte', 'qr_with_caption', 'qr_only'].includes(opts.placement.stampMode)
      ? opts.placement.stampMode
      : 'qr_and_tte';

  const placement: SignaturePlacementConfig = {
    page: Math.max(1, Math.min(pages.length, Number(opts.placement?.page || defaults.page))),
    sigX: Number(opts.placement?.sigX ?? defaults.sigX),
    sigY: Number(opts.placement?.sigY ?? defaults.sigY),
    sigWidth: Math.max(160, Math.min(290, Number(opts.placement?.sigWidth ?? defaults.sigWidth))),
    sigHeight: Math.max(68, Math.min(110, Number(opts.placement?.sigHeight ?? defaults.sigHeight))),
    qrX: Number(opts.placement?.qrX ?? defaults.qrX),
    qrY: Number(opts.placement?.qrY ?? defaults.qrY),
    qrSize: Math.max(54, Math.min(150, Number(opts.placement?.qrSize ?? defaults.qrSize))),
    stampMode,
  };

  const targetPage = pages[placement.page - 1];
  const { width: pW, height: pH } = targetPage.getSize();

  const minFloorY = stampMode === 'qr_only' ? 24 : 66;
  const qrX = Math.max(20, Math.min(pW - placement.qrSize - 20, placement.qrX));
  const qrY = Math.max(minFloorY, Math.min(pH - placement.qrSize - 20, placement.qrY));

  const sigX = Math.max(24, Math.min(pW - placement.sigWidth - 24, placement.sigX));
  const sigY = Math.max(66, Math.min(pH - placement.sigHeight - 24, placement.sigY));

  const verifyUrl = buildVerificationUrl(opts.verificationId);

  // 1. Draw QR Code with Centered DPBI Emblem at the exact signature-column / configured coordinates
  await drawQrWithCenterLogoOnPdf(pdfDoc, targetPage, verifyUrl, qrX, qrY, placement.qrSize, embeddedLogo);

  if (stampMode === 'qr_with_caption' || stampMode === 'qr_and_tte') {
    targetPage.drawText(sanitizeWinAnsiText(`ID: ${opts.verificationId}`), {
      x: qrX,
      y: Math.max(20, qrY - 9),
      size: 6.5,
      font: fontBold,
      color: rgb(0.24, 0.3, 0.38),
    });
  }
  if (stampMode === 'qr_with_caption') {
    targetPage.drawText('Verifikasi: satu.dutapelajarberbudaya.web.id/verify', {
      x: qrX,
      y: Math.max(12, qrY - 17),
      size: 5.5,
      font: fontRegular,
      color: rgb(0.32, 0.38, 0.46),
    });
  }

  // 2. Draw Positioned Internal TTE Signature Box when stampMode === 'qr_and_tte'
  if (stampMode === 'qr_and_tte') {
    targetPage.drawRectangle({
      x: sigX,
      y: sigY,
      width: placement.sigWidth,
      height: placement.sigHeight,
      color: rgb(0.97, 0.99, 1),
      borderColor: rgb(0.01, 0.52, 0.78),
      borderWidth: 0.9,
    });

    let textStartX = sigX + 8;
    if (embeddedLogo) {
      targetPage.drawImage(embeddedLogo, {
        x: sigX + 7,
        y: sigY + placement.sigHeight - 36,
        width: 28,
        height: 28,
      });
      textStartX = sigX + 41;
    }

    const trustBanner =
      opts.trustLevel === 'psre_certified'
        ? 'TTE TERSERTIFIKASI (PSrE)'
        : opts.trustLevel === 'internal_approval'
        ? 'PERSETUJUAN INTERNAL SATU DPBI'
        : 'DITANDATANGANI SECARA ELEKTRONIK';

    targetPage.drawText(trustBanner, {
      x: textStartX,
      y: sigY + placement.sigHeight - 15,
      size: 6.4,
      font: fontBold,
      color: rgb(0.01, 0.41, 0.63),
    });
    targetPage.drawText('TTE Internal SATU DPBI', {
      x: textStartX,
      y: sigY + placement.sigHeight - 24,
      size: 6.1,
      font: fontRegular,
      color: rgb(0.32, 0.38, 0.46),
    });

    targetPage.drawText(sanitizeWinAnsiText(opts.signerName), {
      x: sigX + 8,
      y: sigY + 34,
      size: 8.8,
      font: fontBold,
      color: rgb(0.06, 0.09, 0.16),
    });
    targetPage.drawText(sanitizeWinAnsiText(opts.signerTitle), {
      x: sigX + 8,
      y: sigY + 24,
      size: 7.2,
      font: fontRegular,
      color: rgb(0.24, 0.3, 0.38),
    });
    targetPage.drawText(sanitizeWinAnsiText(`No: ${opts.documentNumber}`), {
      x: sigX + 8,
      y: sigY + 14,
      size: 6.4,
      font: fontRegular,
      color: rgb(0.32, 0.38, 0.46),
    });
    targetPage.drawText(sanitizeWinAnsiText(`Disahkan: ${formatJakartaStampTime(opts.signedAtIso)}`), {
      x: sigX + 8,
      y: sigY + 5,
      size: 6.2,
      font: fontRegular,
      color: rgb(0.32, 0.38, 0.46),
    });
  }

  if (opts.stampFooterIfMissing && stampMode === 'qr_and_tte') {
    drawMandatoryVerificationFooter(targetPage, fontRegular, fontItalic, opts.footerText);
  }

  pdfDoc.setSubject(sanitizeWinAnsiText(`Terverifikasi SATU DPBI | ${opts.documentNumber} | ${opts.verificationId}`));
  const savedBytes = await pdfDoc.save();
  const finalPdfBuffer = Buffer.from(savedBytes);
  const sha256Hex = crypto.createHash('sha256').update(finalPdfBuffer).digest('hex');

  return { finalPdfBuffer, sha256Hex };
}

export interface MultiSignerBlockInput {
  signerOrder: number;
  signerName: string;
  signerTitle: string;
  trustLevel: SignatureTrustLevel;
  signedAtIso: string;
  documentNumber?: string | null;
  verificationId: string;
  placement: SignaturePlacementConfig;
  stampMode?: StampMode;
  includeQr?: boolean;
  includeFooter?: boolean;
  footerText?: string | null;
}

function drawSignerTteBlockOnPage(params: {
  targetPage: PDFPage;
  fontRegular: PDFFont;
  fontBold: PDFFont;
  embeddedLogo: PDFImage | null;
  signerOrder?: number;
  signerName: string;
  signerTitle: string;
  documentNumber?: string | null;
  signedAtIso: string;
  trustLevel: SignatureTrustLevel;
  sigX: number;
  sigY: number;
  sigWidth: number;
  sigHeight: number;
}): void {
  const { targetPage, fontRegular, fontBold, embeddedLogo } = params;
  const { sigX, sigY, sigWidth, sigHeight } = params;

  targetPage.drawRectangle({
    x: sigX,
    y: sigY,
    width: sigWidth,
    height: sigHeight,
    color: rgb(0.97, 0.99, 1),
    borderColor: rgb(0.01, 0.52, 0.78),
    borderWidth: 0.9,
  });

  let textStartX = sigX + 8;
  if (embeddedLogo) {
    targetPage.drawImage(embeddedLogo, {
      x: sigX + 7,
      y: sigY + sigHeight - 36,
      width: 28,
      height: 28,
    });
    textStartX = sigX + 41;
  }

  const trustBanner =
    params.trustLevel === 'psre_certified'
      ? 'TTE TERSERTIFIKASI (PSrE)'
      : params.trustLevel === 'internal_approval'
      ? 'PERSETUJUAN INTERNAL SATU DPBI'
      : 'DITANDATANGANI SECARA ELEKTRONIK';

  const orderTag = params.signerOrder && params.signerOrder > 0 ? `#${params.signerOrder} · ` : '';

  targetPage.drawText(sanitizeWinAnsiText(`${orderTag}${trustBanner}`), {
    x: textStartX,
    y: sigY + sigHeight - 15,
    size: 6.2,
    font: fontBold,
    color: rgb(0.01, 0.41, 0.63),
  });
  targetPage.drawText('TTE Internal SATU DPBI', {
    x: textStartX,
    y: sigY + sigHeight - 24,
    size: 6.0,
    font: fontRegular,
    color: rgb(0.32, 0.38, 0.46),
  });

  targetPage.drawText(sanitizeWinAnsiText(params.signerName), {
    x: sigX + 8,
    y: sigY + 34,
    size: 8.6,
    font: fontBold,
    color: rgb(0.06, 0.09, 0.16),
  });
  targetPage.drawText(sanitizeWinAnsiText(params.signerTitle), {
    x: sigX + 8,
    y: sigY + 24,
    size: 7.1,
    font: fontRegular,
    color: rgb(0.24, 0.3, 0.38),
  });
  targetPage.drawText(
    sanitizeWinAnsiText(params.documentNumber ? `No: ${params.documentNumber}` : 'Menunggu Finalisasi Nomor Resmi'),
    {
      x: sigX + 8,
      y: sigY + 14,
      size: 6.3,
      font: fontRegular,
      color: rgb(0.32, 0.38, 0.46),
    }
  );
  targetPage.drawText(sanitizeWinAnsiText(`Disahkan: ${formatJakartaStampTime(params.signedAtIso)}`), {
    x: sigX + 8,
    y: sigY + 5,
    size: 6.1,
    font: fontRegular,
    color: rgb(0.32, 0.38, 0.46),
  });
}

export async function stampSingleSignerBlockOnPdf(
  inputBuffer: Buffer,
  opts: MultiSignerBlockInput
): Promise<{ finalPdfBuffer: Buffer; sha256Hex: string }> {
  const pdfDoc = await PDFDocument.load(inputBuffer);
  const pages = pdfDoc.getPages();
  if (pages.length === 0) {
    throw new Error('Dokumen PDF tidak memiliki halaman yang valid.');
  }

  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontItalic = await pdfDoc.embedFont(StandardFonts.HelveticaOblique);

  const logoBytes = getOfficialDpbiLogoBytes();
  let embeddedLogo: PDFImage | null = null;
  if (logoBytes) {
    try {
      embeddedLogo = await pdfDoc.embedPng(logoBytes);
    } catch {
      embeddedLogo = null;
    }
  }

  const stampMode: StampMode =
    opts.stampMode && ['qr_and_tte', 'qr_with_caption', 'qr_only'].includes(opts.stampMode)
      ? opts.stampMode
      : opts.placement?.stampMode && ['qr_and_tte', 'qr_with_caption', 'qr_only'].includes(opts.placement.stampMode)
      ? opts.placement.stampMode
      : 'qr_and_tte';

  const pageNum = Math.max(1, Math.min(pages.length, Number(opts.placement?.page || 1)));
  const targetPage = pages[pageNum - 1];
  const { width: pW, height: pH } = targetPage.getSize();
  const isLandscape = pW > pH;
  const defaults = isLandscape ? DEFAULT_SIGNATURE_PLACEMENT_LANDSCAPE : DEFAULT_SIGNATURE_PLACEMENT_PORTRAIT;

  const sigWidth = Math.max(160, Math.min(290, Number(opts.placement?.sigWidth ?? defaults.sigWidth)));
  const sigHeight = Math.max(68, Math.min(110, Number(opts.placement?.sigHeight ?? defaults.sigHeight)));
  const sigX = Math.max(24, Math.min(pW - sigWidth - 24, Number(opts.placement?.sigX ?? defaults.sigX)));
  const sigY = Math.max(66, Math.min(pH - sigHeight - 24, Number(opts.placement?.sigY ?? defaults.sigY)));

  if (stampMode === 'qr_and_tte') {
    drawSignerTteBlockOnPage({
      targetPage,
      fontRegular,
      fontBold,
      embeddedLogo,
      signerOrder: opts.signerOrder,
      signerName: opts.signerName,
      signerTitle: opts.signerTitle,
      documentNumber: opts.documentNumber,
      signedAtIso: opts.signedAtIso,
      trustLevel: opts.trustLevel,
      sigX,
      sigY,
      sigWidth,
      sigHeight,
    });
  }

  if (opts.includeQr) {
    const qrSize = Math.max(54, Math.min(150, Number(opts.placement?.qrSize ?? defaults.qrSize)));
    const minFloorY = stampMode === 'qr_only' ? 24 : 66;
    const qrX = Math.max(20, Math.min(pW - qrSize - 20, Number(opts.placement?.qrX ?? defaults.qrX)));
    const qrY = Math.max(minFloorY, Math.min(pH - qrSize - 20, Number(opts.placement?.qrY ?? defaults.qrY)));
    const verifyUrl = buildVerificationUrl(opts.verificationId);

    await drawQrWithCenterLogoOnPdf(pdfDoc, targetPage, verifyUrl, qrX, qrY, qrSize, embeddedLogo);
    if (stampMode === 'qr_with_caption' || stampMode === 'qr_and_tte') {
      targetPage.drawText(sanitizeWinAnsiText(`ID: ${opts.verificationId}`), {
        x: qrX,
        y: Math.max(20, qrY - 9),
        size: 6.5,
        font: fontBold,
        color: rgb(0.24, 0.3, 0.38),
      });
    }
  }

  if (opts.includeFooter) {
    drawMandatoryVerificationFooter(targetPage, fontRegular, fontItalic, opts.footerText);
  }

  if (opts.documentNumber) {
    pdfDoc.setSubject(sanitizeWinAnsiText(`Terverifikasi SATU DPBI | ${opts.documentNumber} | ${opts.verificationId}`));
  }
  const savedBytes = await pdfDoc.save();
  const finalPdfBuffer = Buffer.from(savedBytes);
  const sha256Hex = crypto.createHash('sha256').update(finalPdfBuffer).digest('hex');
  return { finalPdfBuffer, sha256Hex };
}

export async function stampMultipleSignaturesOnPdf(
  inputBuffer: Buffer,
  signers: MultiSignerBlockInput[],
  qrConfig: {
    verificationId: string;
    documentNumber: string;
    qrPlacement: SignaturePlacementConfig;
    stampMode?: StampMode;
    footerText?: string | null;
  }
): Promise<{ finalPdfBuffer: Buffer; sha256Hex: string }> {
  let workingBuffer = inputBuffer;
  const sorted = [...signers].sort((a, b) => a.signerOrder - b.signerOrder);
  for (let i = 0; i < sorted.length; i += 1) {
    const s = sorted[i];
    const res = await stampSingleSignerBlockOnPdf(workingBuffer, {
      ...s,
      documentNumber: qrConfig.documentNumber,
      verificationId: qrConfig.verificationId,
      includeQr: i === sorted.length - 1,
      includeFooter: i === sorted.length - 1,
      footerText: qrConfig.footerText,
      placement: i === sorted.length - 1
        ? { ...s.placement, qrX: qrConfig.qrPlacement.qrX, qrY: qrConfig.qrPlacement.qrY, qrSize: qrConfig.qrPlacement.qrSize }
        : s.placement,
      stampMode: qrConfig.stampMode || s.stampMode || 'qr_and_tte',
    });
    workingBuffer = res.finalPdfBuffer;
  }
  const sha256Hex = crypto.createHash('sha256').update(workingBuffer).digest('hex');
  return { finalPdfBuffer: workingBuffer, sha256Hex };
}

export interface SignatureProvider {
  providerCode: string;
  trustLevel: SignatureTrustLevel;
  signDocumentPdf(
    pdfBuffer: Buffer,
    opts: StampSignatureOptions
  ): Promise<{ signedPdfBuffer: Buffer; documentHashSha256: string; providerRef: string }>;
}

export class InternalSatuDpbiSignatureProvider implements SignatureProvider {
  providerCode = 'satu_dpbi_internal';
  trustLevel: SignatureTrustLevel = 'satu_dpbi_internal_tte';

  async signDocumentPdf(pdfBuffer: Buffer, opts: StampSignatureOptions) {
    const { finalPdfBuffer, sha256Hex } = await stampSignatureAndQrOnPdf(pdfBuffer, {
      ...opts,
      trustLevel: 'satu_dpbi_internal_tte',
    });
    return {
      signedPdfBuffer: finalPdfBuffer,
      documentHashSha256: sha256Hex,
      providerRef: `SATU-TTE-${opts.verificationId}`,
    };
  }
}

export class PsreExternalProviderAdapter implements SignatureProvider {
  providerCode = 'psre_external_adapter';
  trustLevel: SignatureTrustLevel = 'psre_certified';

  async signDocumentPdf(): Promise<never> {
    throw new Error(
      'Integrasi PSrE tersertifikasi eksternal belum dikonfigurasi pada lingkungan ini. Gunakan TTE Internal SATU DPBI.'
    );
  }
}

export interface PdfInspectionCheckItem {
  code: string;
  label: string;
  passed: boolean;
  detail: string;
}

export interface PdfInspectionResult {
  validFile: boolean;
  status: PdfInspectionStatus;
  isIndicatorOnly: true;
  pageCount: number;
  pageSizeLabel: string;
  orientation: 'portrait' | 'landscape';
  orientationDetected: 'portrait' | 'landscape';
  widthPt: number;
  heightPt: number;
  extractedTextSample: string;
  summary: string;
  warnings: string[];
  checks: PdfInspectionCheckItem[];
  reasons: string[];
}

function decodePdfStreamText(rawBytes: Uint8Array, filterName?: string): string {
  let raw = Buffer.from(rawBytes);
  if (filterName && filterName.includes('FlateDecode')) {
    try {
      raw = zlib.inflateSync(raw);
    } catch {
      // fallback to raw bytes
    }
  }
  const textStr = raw.toString('latin1');
  const chunks: string[] = [];
  const matches = textStr.match(/\(([^()]{2,240})\)/g);
  if (matches) {
    for (const m of matches) {
      chunks.push(m.slice(1, -1).replace(/\\([()\\])/g, '$1'));
    }
  }
  const hexMatches = textStr.match(/<([0-9A-Fa-f]{4,480})>/g);
  if (hexMatches) {
    for (const hm of hexMatches) {
      const hex = hm.slice(1, -1);
      if (hex.length % 2 === 0) {
        try {
          const decoded = Buffer.from(hex, 'hex').toString('latin1');
          if (/^[\x20-\x7E\xA0-\xFF\s]+$/.test(decoded)) {
            chunks.push(decoded);
          }
        } catch {
          // ignore malformed hex
        }
      }
    }
  }
  return chunks.join(' ').replace(/\s+/g, ' ').trim();
}

function extractReadableTextFromPdfDoc(pdfDoc: PDFDocument): {
  combinedText: string;
  streamText: string;
  pageSources: { page: number; charCount: number; snippet: string }[];
} {
  const metaChunks: string[] = [];
  const streamChunks: string[] = [];
  if (pdfDoc.getTitle()) metaChunks.push(String(pdfDoc.getTitle()));
  if (pdfDoc.getSubject()) metaChunks.push(String(pdfDoc.getSubject()));
  if (pdfDoc.getAuthor()) metaChunks.push(String(pdfDoc.getAuthor()));
  if (pdfDoc.getKeywords()) metaChunks.push(String(pdfDoc.getKeywords()));

  const pageSources: { page: number; charCount: number; snippet: string }[] = [];
  const seenRefs = new Set<string>();

  try {
    const pages = pdfDoc.getPages();
    for (let idx = 0; idx < pages.length; idx += 1) {
      const page = pages[idx];
      const pageTextParts: string[] = [];
      try {
        const contentsRef = page.node.get(PDFName.of('Contents'));
        const contentRefs: unknown[] = [];
        if (contentsRef) {
          const resolved = pdfDoc.context.lookup(contentsRef);
          if (resolved && 'asArray' in resolved && typeof (resolved as { asArray: () => unknown[] }).asArray === 'function') {
            contentRefs.push(...(resolved as { asArray: () => unknown[] }).asArray());
          } else {
            contentRefs.push(contentsRef);
          }
        }
        for (const cr of contentRefs) {
          const obj = pdfDoc.context.lookup(cr as Parameters<typeof pdfDoc.context.lookup>[0]);
          if (obj instanceof PDFRawStream) {
            if (cr && typeof (cr as { toString?: () => string }).toString === 'function') {
              seenRefs.add((cr as { toString: () => string }).toString());
            }
            const filter = obj.dict.get(PDFName.of('Filter'));
            const decoded = decodePdfStreamText(obj.contents, filter?.toString());
            if (decoded) pageTextParts.push(decoded);
          }
        }
      } catch {
        // fallback to enumerated scan below
      }
      const joined = pageTextParts.join(' ').replace(/\s+/g, ' ').trim();
      if (joined) streamChunks.push(joined);
      pageSources.push({
        page: idx + 1,
        charCount: joined.replace(/[^a-zA-Z0-9]/g, '').length,
        snippet: joined.slice(0, 180),
      });
    }

    const enumerated = pdfDoc.context.enumerateIndirectObjects();
    for (const [ref, obj] of enumerated) {
      if (seenRefs.has(ref.toString())) continue;
      if (obj instanceof PDFRawStream) {
        const filter = obj.dict.get(PDFName.of('Filter'));
        const decoded = decodePdfStreamText(obj.contents, filter?.toString());
        if (decoded) streamChunks.push(decoded);
      }
    }
  } catch {
    // non-fatal best-effort inspection
  }

  const streamText = streamChunks.join(' ').replace(/\s+/g, ' ').trim();
  const combinedText = [...metaChunks, streamText].join(' ').replace(/\s+/g, ' ').trim();
  return { combinedText, streamText, pageSources };
}

export async function extractIdentifiersFromPdfBuffer(buffer: Buffer): Promise<{
  validPdf: boolean;
  isScanned: boolean;
  detectedNumbers: string[];
  detectedVerificationIds: string[];
  errorReason?: string;
}> {
  if (!buffer || buffer.length < 16 || buffer.subarray(0, 5).toString('ascii') !== '%PDF-') {
    return {
      validPdf: false,
      isScanned: false,
      detectedNumbers: [],
      detectedVerificationIds: [],
      errorReason: 'Header berkas bukan format PDF yang sah (%PDF-).',
    };
  }
  let pdfDoc: PDFDocument;
  try {
    pdfDoc = await PDFDocument.load(buffer, { ignoreEncryption: false });
  } catch {
    return {
      validPdf: false,
      isScanned: false,
      detectedNumbers: [],
      detectedVerificationIds: [],
      errorReason: 'Berkas PDF rusak atau dilindungi kata sandi sehingga tidak dapat diverifikasi.',
    };
  }
  if (pdfDoc.getPageCount() < 1) {
    return {
      validPdf: false,
      isScanned: false,
      detectedNumbers: [],
      detectedVerificationIds: [],
      errorReason: 'Berkas PDF tidak memiliki halaman.',
    };
  }
  const { combinedText, streamText } = extractReadableTextFromPdfDoc(pdfDoc);
  const streamAlphaCount = streamText.replace(/[^a-zA-Z0-9]/g, '').length;
  const isScanned = streamAlphaCount < 30;

  const letterMatches = combinedText.match(/\b\d{3,4}\/DPBI\/[A-Z0-9-]+\/[IVXLCDM]+\/\d{4}\b/gi) || [];
  const certMatches = combinedText.match(/\bDPBI\/SERT\/[A-Z0-9-]+\/[A-Z0-9-]+\/\d{4}\/\d{3,4}\b/gi) || [];
  const detectedNumbers = Array.from(new Set([...letterMatches, ...certMatches]));

  const verMatches = combinedText.match(/\b(?:dpbi-doc-[a-f0-9]{12,}|DPBI-VRF-[A-Z0-9-]+)\b/gi) || [];
  const detectedVerificationIds = Array.from(new Set(verMatches));

  return {
    validPdf: true,
    isScanned,
    detectedNumbers,
    detectedVerificationIds,
  };
}

const MONTH_NAME_MAP: Record<string, string> = {
  januari: '01',
  jan: '01',
  februari: '02',
  feb: '02',
  maret: '03',
  mar: '03',
  april: '04',
  apr: '04',
  mei: '05',
  may: '05',
  juni: '06',
  jun: '06',
  juli: '07',
  jul: '07',
  agustus: '08',
  ags: '08',
  aug: '08',
  september: '09',
  sep: '09',
  oktober: '10',
  okt: '10',
  oct: '10',
  november: '11',
  nov: '11',
  desember: '12',
  des: '12',
  dec: '12',
};

export interface StructuredPdfExtractResult {
  validPdf: boolean;
  fileType: 'pdf';
  textQuality: 'text_readable' | 'partial' | 'scanned_needs_manual' | 'corrupt';
  isScanned: boolean;
  needsManualOcr: boolean;
  confidenceScore: number;
  confidenceLabel: 'tinggi' | 'sedang' | 'rendah';
  pageCount: number;
  pageSources: { page: number; charCount: number; snippet: string }[];
  fieldOrigins: Record<string, { page: number; confidence: 'tinggi' | 'sedang' | 'rendah' }>;
  title: string | null;
  subject: string | null;
  documentNumber: string | null;
  detectedNumbers: string[];
  verificationIds: string[];
  detectedDates: string[];
  applicantName: string | null;
  location: string | null;
  email: string | null;
  phone: string | null;
  summarySnippet: string;
  warnings: string[];
}

export async function extractPdfStructuredData(buffer: Buffer): Promise<StructuredPdfExtractResult> {
  if (!buffer || buffer.length < 16 || buffer.subarray(0, 5).toString('ascii') !== '%PDF-') {
    return {
      validPdf: false,
      fileType: 'pdf',
      textQuality: 'corrupt',
      isScanned: false,
      needsManualOcr: false,
      confidenceScore: 0,
      confidenceLabel: 'rendah',
      pageCount: 0,
      pageSources: [],
      fieldOrigins: {},
      title: null,
      subject: null,
      documentNumber: null,
      detectedNumbers: [],
      verificationIds: [],
      detectedDates: [],
      applicantName: null,
      location: null,
      email: null,
      phone: null,
      summarySnippet: '',
      warnings: ['Header berkas bukan PDF yang sah (%PDF-).'],
    };
  }

  let pdfDoc: PDFDocument;
  try {
    pdfDoc = await PDFDocument.load(buffer, { ignoreEncryption: false });
  } catch {
    return {
      validPdf: false,
      fileType: 'pdf',
      textQuality: 'corrupt',
      isScanned: false,
      needsManualOcr: false,
      confidenceScore: 0,
      confidenceLabel: 'rendah',
      pageCount: 0,
      pageSources: [],
      fieldOrigins: {},
      title: null,
      subject: null,
      documentNumber: null,
      detectedNumbers: [],
      verificationIds: [],
      detectedDates: [],
      applicantName: null,
      location: null,
      email: null,
      phone: null,
      summarySnippet: '',
      warnings: ['Berkas PDF rusak atau dilindungi kata sandi sehingga teks tidak dapat dibaca.'],
    };
  }

  const pageCount = pdfDoc.getPageCount();
  if (pageCount < 1) {
    return {
      validPdf: false,
      fileType: 'pdf',
      textQuality: 'corrupt',
      isScanned: false,
      needsManualOcr: false,
      confidenceScore: 0,
      confidenceLabel: 'rendah',
      pageCount: 0,
      pageSources: [],
      fieldOrigins: {},
      title: null,
      subject: null,
      documentNumber: null,
      detectedNumbers: [],
      verificationIds: [],
      detectedDates: [],
      applicantName: null,
      location: null,
      email: null,
      phone: null,
      summarySnippet: '',
      warnings: ['Berkas PDF tidak memiliki halaman.'],
    };
  }

  const { combinedText, streamText, pageSources } = extractReadableTextFromPdfDoc(pdfDoc);
  const streamAlphaCount = streamText.replace(/[^a-zA-Z0-9]/g, '').length;
  const isScanned = streamAlphaCount < 35;

  const findSourcePage = (needle: string | null | undefined): number => {
    if (!needle) return 1;
    const low = needle.toLowerCase();
    const hit = pageSources.find((p) => p.snippet.toLowerCase().includes(low));
    return hit ? hit.page : 1;
  };

  if (isScanned) {
    return {
      validPdf: true,
      fileType: 'pdf',
      textQuality: 'scanned_needs_manual',
      isScanned: true,
      needsManualOcr: true,
      confidenceScore: 15,
      confidenceLabel: 'rendah',
      pageCount,
      pageSources,
      fieldOrigins: {},
      title: pdfDoc.getTitle() ? String(pdfDoc.getTitle()).trim() : null,
      subject: null,
      documentNumber: null,
      detectedNumbers: [],
      verificationIds: [],
      detectedDates: [],
      applicantName: null,
      location: null,
      email: null,
      phone: null,
      summarySnippet: '',
      warnings: [
        'PDF terdeteksi sebagai dokumen hasil pindaian (scan/gambar) tanpa lapisan teks digital yang memadai (OCR diperlukan). Sistem tidak mengisi kolom resmi secara otomatis agar data tidak salah—harap periksa dan lengkapi secara manual.',
      ],
    };
  }

  const letterMatches = combinedText.match(/\b\d{1,4}\/[A-Z0-9-]+\/[A-Z0-9-]+\/[IVXLCDM]+\/\d{4}\b/gi) || [];
  const certMatches = combinedText.match(/\bDPBI\/[A-Z]+\/[A-Z0-9-]+\/[A-Z0-9-]+\/\d{4}(?:\/\d{1,4})?\b/gi) || [];
  const genericNoMatches = combinedText.match(/(?:Nomor|No\.?)\s*:\s*([A-Z0-9./-]{6,48})/gi) || [];
  const detectedNumbers = Array.from(
    new Set([
      ...letterMatches,
      ...certMatches,
      ...genericNoMatches.map((m) => m.replace(/^(?:Nomor|No\.?)\s*:\s*/i, '').trim()),
    ])
  );

  const verMatches = combinedText.match(/\b(?:dpbi-doc-[a-f0-9]{8,}|DPBI-VRF-[A-Z0-9-]+)\b/gi) || [];
  const verificationIds = Array.from(new Set(verMatches));

  const datesSet = new Set<string>();
  const isoDates = combinedText.match(/\b20\d{2}-\d{2}-\d{2}\b/g) || [];
  for (const d of isoDates) datesSet.add(d);

  const slashDates = combinedText.match(/\b(\d{1,2})[/-](\d{1,2})[/-](20\d{2})\b/g) || [];
  for (const sd of slashDates) {
    const m = sd.match(/^(\d{1,2})[/-](\d{1,2})[/-](20\d{2})$/);
    if (m) datesSet.add(`${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`);
  }

  const indoDates =
    combinedText.match(
      /\b(\d{1,2})\s+(Januari|Februari|Maret|April|Mei|Juni|Juli|Agustus|September|Oktober|November|Desember|Jan|Feb|Mar|Apr|Jun|Jul|Ags|Sep|Okt|Nov|Des)\s+(20\d{2})\b/gi
    ) || [];
  for (const idate of indoDates) {
    const m = idate.match(/^(\d{1,2})\s+([A-Za-z]+)\s+(20\d{2})$/);
    if (m) {
      const mm = MONTH_NAME_MAP[m[2].toLowerCase()];
      if (mm) datesSet.add(`${m[3]}-${mm}-${m[1].padStart(2, '0')}`);
    }
  }

  const nameMatch =
    combinedText.match(/(?:Nama\s*(?:Pemohon|Pengaju|Penanggung\s*Jawab|PIC|Lengkap|Penerima)|Pelapor)\s*:\s*([A-Za-z.'\s,-]{3,60})/i) ||
    combinedText.match(/(?:Diberikan kepada|Kepada Yth\.?)\s+([A-Za-z.'\s,-]{3,60})/i);
  const locMatch = combinedText.match(/(?:Lokasi|Tempat|Alamat|Wilayah)\s*:\s*([A-Za-z0-9.,'/\s-]{3,80})/i);
  const perihalMatch = combinedText.match(/(?:Perihal|Judul|Kegiatan)\s*:\s*([A-Za-z0-9.,'/\s:-]{4,100})/i);
  const emailMatch = combinedText.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
  const phoneMatch = combinedText.match(/(?:\+62|08)[0-9\s-]{8,14}/);

  const metaTitle = pdfDoc.getTitle() ? String(pdfDoc.getTitle()).trim() : null;
  const metaSubject = pdfDoc.getSubject() ? String(pdfDoc.getSubject()).trim() : null;
  const resolvedTitle = metaTitle || (perihalMatch ? perihalMatch[1].trim() : null);
  const resolvedSubject = perihalMatch ? perihalMatch[1].trim() : metaSubject;
  const resolvedNumber = detectedNumbers[0] || null;
  const resolvedName = nameMatch ? nameMatch[1].trim().replace(/\s+/g, ' ') : null;
  const resolvedLocation = locMatch ? locMatch[1].trim().replace(/\s+/g, ' ') : null;
  const resolvedEmail = emailMatch ? emailMatch[0].trim().toLowerCase() : null;
  const resolvedPhone = phoneMatch ? phoneMatch[0].replace(/\s+/g, '').trim() : null;
  const detectedDates = Array.from(datesSet);

  const readablePages = pageSources.filter((p) => p.charCount >= 25).length;
  const isPartial = streamAlphaCount < 120 || readablePages < pageCount;
  const confidenceScore = isPartial ? 62 : 90;
  const confidenceLabel: 'tinggi' | 'sedang' | 'rendah' = isPartial ? 'sedang' : 'tinggi';

  const warnings: string[] = [];
  if (isPartial) {
    warnings.push(
      `Hanya ${readablePages} dari ${pageCount} halaman PDF yang memiliki lapisan teks penuh. Periksa nilai yang terbaca sebelum menerapkan ke formulir resmi.`
    );
  }

  const fieldOrigins: Record<string, { page: number; confidence: 'tinggi' | 'sedang' | 'rendah' }> = {};
  if (resolvedTitle) fieldOrigins.title = { page: findSourcePage(resolvedTitle), confidence: confidenceLabel };
  if (resolvedNumber) fieldOrigins.documentNumber = { page: findSourcePage(resolvedNumber), confidence: 'tinggi' };
  if (resolvedName) fieldOrigins.applicantName = { page: findSourcePage(resolvedName), confidence: confidenceLabel };
  if (detectedDates[0]) fieldOrigins.eventDate = { page: findSourcePage(detectedDates[0]), confidence: 'tinggi' };

  return {
    validPdf: true,
    fileType: 'pdf',
    textQuality: isPartial ? 'partial' : 'text_readable',
    isScanned: false,
    needsManualOcr: false,
    confidenceScore,
    confidenceLabel,
    pageCount,
    pageSources,
    fieldOrigins,
    title: resolvedTitle,
    subject: resolvedSubject,
    documentNumber: resolvedNumber,
    detectedNumbers,
    verificationIds,
    detectedDates,
    applicantName: resolvedName,
    location: resolvedLocation,
    email: resolvedEmail,
    phone: resolvedPhone,
    summarySnippet: streamText.slice(0, 420),
    warnings,
  };
}

export async function inspectUploadedPdf(
  buffer: Buffer,
  expectedMeta: {
    documentKind: OfficialDocumentKind;
    expectedNumber?: string | null;
    expectedOrientation?: 'portrait' | 'landscape';
    hasCollision?: boolean;
  }
): Promise<PdfInspectionResult> {
  const defaultOrientation = expectedMeta.expectedOrientation || 'portrait';
  if (!buffer || buffer.length < 16 || buffer.subarray(0, 5).toString('ascii') !== '%PDF-') {
    const reasons = ['Berkas gagal lolos validasi magic bytes PDF (%PDF-).'];
    return {
      validFile: false,
      status: 'Gagal pemeriksaan',
      isIndicatorOnly: true,
      pageCount: 0,
      pageSizeLabel: '-',
      orientation: defaultOrientation,
      orientationDetected: defaultOrientation,
      widthPt: 0,
      heightPt: 0,
      extractedTextSample: '',
      summary: reasons[0],
      warnings: reasons,
      checks: [
        {
          code: 'magic_bytes',
          label: 'Validasi Header Berkas PDF (%PDF-)',
          passed: false,
          detail: 'Berkas bukan dokumen PDF yang sah atau header berkas rusak.',
        },
      ],
      reasons,
    };
  }

  let pdfDoc: PDFDocument;
  try {
    pdfDoc = await PDFDocument.load(buffer, { ignoreEncryption: false });
  } catch {
    const reasons = ['Struktur PDF rusak atau terenkripsi kata sandi.'];
    return {
      validFile: false,
      status: 'Gagal pemeriksaan',
      isIndicatorOnly: true,
      pageCount: 0,
      pageSizeLabel: '-',
      orientation: defaultOrientation,
      orientationDetected: defaultOrientation,
      widthPt: 0,
      heightPt: 0,
      extractedTextSample: '',
      summary: reasons[0],
      warnings: reasons,
      checks: [
        {
          code: 'pdf_parseable',
          label: 'Struktur PDF Dapat Dibaca Sistem',
          passed: false,
          detail: 'Berkas PDF terenkripsi kata sandi atau korup sehingga gagal diproses.',
        },
      ],
      reasons,
    };
  }

  const pageCount = pdfDoc.getPageCount();
  if (pageCount < 1) {
    const reasons = ['PDF kosong (0 halaman).'];
    return {
      validFile: false,
      status: 'Gagal pemeriksaan',
      isIndicatorOnly: true,
      pageCount: 0,
      pageSizeLabel: '-',
      orientation: 'portrait',
      orientationDetected: 'portrait',
      widthPt: 0,
      heightPt: 0,
      extractedTextSample: '',
      summary: reasons[0],
      warnings: reasons,
      checks: [
        {
          code: 'page_count',
          label: 'Jumlah Halaman',
          passed: false,
          detail: 'PDF tidak memiliki halaman.',
        },
      ],
      reasons,
    };
  }

  const firstPage = pdfDoc.getPage(0);
  const { width, height } = firstPage.getSize();
  const orientation: 'portrait' | 'landscape' = width > height ? 'landscape' : 'portrait';
  const expectedOri = expectedMeta.expectedOrientation || DOC_TYPE_MAP.get(expectedMeta.documentKind)?.defaultOrientation || 'portrait';
  const isApproxA4 =
    (Math.abs(width - 595.28) < 25 && Math.abs(height - 841.89) < 25) ||
    (Math.abs(width - 841.89) < 25 && Math.abs(height - 595.28) < 25);
  const pageSizeLabel = isApproxA4
    ? `A4 (${orientation === 'landscape' ? 'Lanskap' : 'Potret'})`
    : `${Math.round(width)} x ${Math.round(height)} pt (${orientation === 'landscape' ? 'Lanskap' : 'Potret'})`;

  const { combinedText: extractedText, streamText } = extractReadableTextFromPdfDoc(pdfDoc);
  const streamAlphaCount = streamText.replace(/[^a-zA-Z0-9]/g, '').length;
  const isScannedImageOnlyPdf = streamAlphaCount < 30;
  const lowerText = extractedText.toLowerCase();

  const hasOrgOrKop =
    lowerText.includes('duta pelajar berbudaya indonesia') ||
    lowerText.includes('dpbi') ||
    lowerText.includes('satu dpbi');
  const hasFooter =
    (lowerText.includes('untuk memastikan keaslian dokumen ini') || lowerText.includes('verifikasi digital')) &&
    lowerText.includes('duta pelajar berbudaya indonesia');
  const hasDateHint = /\b(20\d{2}|januari|februari|maret|april|mei|juni|juli|agustus|september|oktober|november|desember|jakarta)\b/i.test(
    extractedText
  );
  const hasSignatureArea =
    lowerText.includes('ditetapkan') ||
    lowerText.includes('ketua') ||
    lowerText.includes('sekretariat') ||
    lowerText.includes('ditandatangani') ||
    lowerText.includes('menunggu') ||
    lowerText.includes('penandatangan');
  const expectedNoLower = expectedMeta.expectedNumber?.trim().toLowerCase() || '';
  const hasNumberMatch = expectedNoLower
    ? lowerText.includes(expectedNoLower) || lowerText.includes('/dpbi/')
    : lowerText.includes('nomor') || lowerText.includes('/dpbi/');
  const oriMatches = orientation === expectedOri;

  const checks: PdfInspectionCheckItem[] = [
    {
      code: 'pdf_parseable',
      label: 'Berkas PDF Sah & Tidak Rusak',
      passed: true,
      detail: `${pageCount} halaman · ${pageSizeLabel}`,
    },
    {
      code: 'text_layer',
      label: 'Lapisan Teks Dapat Diekstrak',
      passed: !isScannedImageOnlyPdf,
      detail: isScannedImageOnlyPdf
        ? 'Berkas terbaca sebagai PDF pindaian/gambar tanpa lapisan teks yang cukup.'
        : 'Lapisan teks naskah dapat dibaca otomatis oleh sistem.',
    },
    {
      code: 'orientation',
      label: 'Kesesuaian Orientasi Halaman',
      passed: oriMatches,
      detail: oriMatches
        ? `Sesuai (${orientation === 'landscape' ? 'Lanskap' : 'Potret'})`
        : `Terdeteksi ${orientation}, standar jenis ini adalah ${expectedOri}.`,
    },
    {
      code: 'collision',
      label: 'Pemeriksaan Tabrakan Nomor Dokumen',
      passed: !expectedMeta.hasCollision,
      detail: expectedMeta.hasCollision ? 'Nomor dokumen sudah tercatat pada arsip lain.' : 'Tidak ada tabrakan nomor.',
    },
    {
      code: 'kop_org',
      label: 'Identitas / Kop Resmi DPBI',
      passed: hasOrgOrKop,
      detail: hasOrgOrKop ? 'Identitas Duta Pelajar Berbudaya Indonesia / DPBI terdeteksi.' : 'Teks identitas DPBI tidak terbaca otomatis (perlu tinjauan manual).',
    },
    {
      code: 'doc_number_meta',
      label: 'Indikasi Nomor & Tanggal Dokumen',
      passed: hasNumberMatch && hasDateHint,
      detail:
        hasNumberMatch && hasDateHint
          ? 'Nomor dokumen dan keterangan tanggal terdeteksi.'
          : 'Nomor atau tanggal belum terbaca jelas di lapisan teks PDF.',
    },
    {
      code: 'signature_area',
      label: 'Area Penandatangan / Keterangan Pengesahan',
      passed: hasSignatureArea,
      detail: hasSignatureArea ? 'Area pengesahan/penandatangan terdeteksi.' : 'Pastikan area TTE & QR tidak menimpa isi naskah.',
    },
    {
      code: 'verification_footer',
      label: 'Footer Wajib Verifikasi Digital DPBI',
      passed: hasFooter,
      detail: hasFooter
        ? 'Kalimat footer verifikasi wajib DPBI terdeteksi.'
        : 'Footer wajib belum terdeteksi di PDF unggahan (dapat ditambahkan saat TTE atau periksa pratinjau).',
    },
  ];

  const reasons = checks.filter((c) => !c.passed).map((c) => `${c.label}: ${c.detail}`);
  let status: PdfInspectionStatus = 'Lolos pemeriksaan otomatis';
  let summary = `PDF ${pageSizeLabel} (${pageCount} halaman) lolos indikator pemeriksaan awal.`;

  if (expectedMeta.hasCollision) {
    status = 'Gagal pemeriksaan';
    summary = 'Terdeteksi bentrokan nomor dokumen atau syarat integritas dasar tidak terpenuhi.';
  } else if (isScannedImageOnlyPdf) {
    status = 'Tidak dapat diperiksa otomatis';
    summary = 'PDF terbaca sebagai dokumen pindaian/gambar tanpa lapisan teks. Super Admin perlu meninjau pratinjau PDF secara manual.';
  } else if (reasons.length > 0) {
    status = 'Memerlukan pemeriksaan manual';
    summary = `${reasons.length} indikator memerlukan pemeriksaan manual oleh Super Admin sebelum pengesahan.`;
  }

  return {
    validFile: true,
    status,
    isIndicatorOnly: true,
    pageCount,
    pageSizeLabel,
    orientation,
    orientationDetected: orientation,
    widthPt: Math.round(width),
    heightPt: Math.round(height),
    extractedTextSample: extractedText.slice(0, 320),
    summary,
    warnings: reasons,
    checks,
    reasons,
  };
}

export interface DocxInspectionResult {
  validFile: boolean;
  status: PdfInspectionStatus;
  isIndicatorOnly: true;
  sourceFormat: 'docx';
  wordCount: number;
  paragraphCount: number;
  extractedText: string;
  extractedTextSample: string;
  detectedNumbers: string[];
  detectedVerificationIds: string[];
  summary: string;
  warnings: string[];
  checks: PdfInspectionCheckItem[];
  reasons: string[];
}

function decodeBasicXmlEntities(xmlText: string): string {
  return xmlText
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = Number(dec);
      return Number.isFinite(code) && code >= 9 && code <= 0x10ffff ? String.fromCodePoint(code) : ' ';
    });
}

export async function inspectUploadedDocx(
  buffer: Buffer,
  expectedMeta: {
    documentKind: OfficialDocumentKind;
    expectedNumber?: string | null;
    hasCollision?: boolean;
  }
): Promise<DocxInspectionResult> {
  const emptyFail = (code: string, label: string, detail: string): DocxInspectionResult => ({
    validFile: false,
    status: 'Gagal pemeriksaan',
    isIndicatorOnly: true,
    sourceFormat: 'docx',
    wordCount: 0,
    paragraphCount: 0,
    extractedText: '',
    extractedTextSample: '',
    detectedNumbers: [],
    detectedVerificationIds: [],
    summary: detail,
    warnings: [detail],
    checks: [{ code, label, passed: false, detail }],
    reasons: [detail],
  });

  if (
    !buffer ||
    buffer.length < 30 ||
    buffer[0] !== 0x50 ||
    buffer[1] !== 0x4b ||
    buffer[2] !== 0x03 ||
    buffer[3] !== 0x04
  ) {
    return emptyFail('magic_bytes', 'Validasi Header Berkas DOCX (ZIP PK)', 'Berkas bukan dokumen DOCX sah.');
  }

  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(buffer);
  } catch {
    return emptyFail('docx_zip', 'Struktur Arsip DOCX', 'Arsip berkas DOCX rusak atau tidak dapat dibuka.');
  }

  const entryNames = Object.keys(zip.files);
  if (entryNames.length > 500) {
    return emptyFail('zip_limits', 'Batas Entri Arsip DOCX', 'Berkas DOCX memiliki terlalu banyak entri arsip.');
  }

  const dangerousEntries = entryNames.filter((name) => {
    const low = name.toLowerCase();
    return (
      low.includes('vbaproject.bin') ||
      low.includes('vbadata.xml') ||
      /\.(bin|exe|dll|js|mjs|cjs|vbs|ps1|bat|cmd|sh|scr)$/i.test(low)
    );
  });
  if (dangerousEntries.length > 0) {
    return emptyFail(
      'macro_security',
      'Pemeriksaan Keamanan Makro & Skrip',
      `Berkas mengandung komponen makro atau biner yang tidak diizinkan (${dangerousEntries[0]}).`
    );
  }

  if (!zip.files['[Content_Types].xml'] || !zip.files['word/document.xml']) {
    return emptyFail(
      'docx_structure',
      'Kelengkapan Struktur OpenXML DOCX',
      'Berkas ZIP bukan dokumen Word DOCX yang lengkap (word/document.xml tidak ditemukan).'
    );
  }

  const xmlTargetPaths = entryNames
    .filter((n) => /^word\/(document|header\d*|footer\d*)\.xml$/i.test(n) && !zip.files[n].dir)
    .sort((a, b) => (a === 'word/document.xml' ? -1 : b === 'word/document.xml' ? 1 : a.localeCompare(b)));

  let totalXmlBytes = 0;
  const paragraphLines: string[] = [];
  for (const xmlPath of xmlTargetPaths) {
    const xmlStr = await zip.files[xmlPath].async('string');
    totalXmlBytes += Buffer.byteLength(xmlStr, 'utf8');
    if (totalXmlBytes > 20 * 1024 * 1024) {
      return emptyFail('xml_size', 'Batas Ukuran XML Dokumen', 'Ukuran isi XML DOCX melebihi batas aman 20 MB.');
    }
    const normalized = xmlStr
      .replace(/<w:br\b[^>]*\/?>/gi, '\n')
      .replace(/<\/w:p>/gi, '\n')
      .replace(/<\/w:tr>/gi, '\n')
      .replace(/<w:tab\b[^>]*\/?>/gi, ' ')
      .replace(/<[^>]+>/g, '');
    const decoded = decodeBasicXmlEntities(normalized)
      .split(/\r?\n/)
      .map((line) => line.replace(/\s+/g, ' ').trim())
      .filter(Boolean);
    paragraphLines.push(...decoded);
  }

  const extractedText = paragraphLines.join('\n').trim();
  const wordCount = extractedText ? extractedText.split(/\s+/).filter(Boolean).length : 0;
  const lower = extractedText.toLowerCase();

  const letterMatches = extractedText.match(/\b\d{3,4}\/DPBI\/[A-Z0-9-]+\/[IVXLCDM]+\/\d{4}\b/gi) || [];
  const certMatches = extractedText.match(/\bDPBI\/SERT\/[A-Z0-9-]+\/[A-Z0-9-]+\/\d{4}\/\d{3,4}\b/gi) || [];
  const detectedNumbers = Array.from(new Set([...letterMatches, ...certMatches]));
  const verMatches = extractedText.match(/\b(?:dpbi-doc-[a-f0-9]{12,}|DPBI-VRF-[A-Z0-9-]+)\b/gi) || [];
  const detectedVerificationIds = Array.from(new Set(verMatches));

  const hasOrg = lower.includes('duta pelajar berbudaya indonesia') || lower.includes('dpbi');
  const expectedLow = expectedMeta.expectedNumber?.trim().toLowerCase() || '';
  const hasDocNo = expectedLow ? lower.includes(expectedLow) || detectedNumbers.length > 0 : detectedNumbers.length > 0;

  const checks: PdfInspectionCheckItem[] = [
    {
      code: 'docx_parseable',
      label: 'Berkas DOCX Sah & Bebas Makro',
      passed: true,
      detail: `${paragraphLines.length} paragraf · ${wordCount} kata terbaca aman.`,
    },
    {
      code: 'text_layer',
      label: 'Kelengkapan Naskah Teks',
      passed: wordCount >= 5,
      detail: wordCount >= 5 ? 'Naskah teks berhasil diekstrak dari dokumen Word.' : 'Dokumen DOCX hampir kosong.',
    },
    {
      code: 'collision',
      label: 'Pemeriksaan Tabrakan Nomor Dokumen',
      passed: !expectedMeta.hasCollision,
      detail: expectedMeta.hasCollision ? 'Nomor dokumen sudah tercatat pada arsip lain.' : 'Tidak ada tabrakan nomor.',
    },
    {
      code: 'kop_org',
      label: 'Identitas / Kop Resmi DPBI',
      passed: hasOrg,
      detail: hasOrg ? 'Identitas DPBI terdeteksi dalam naskah.' : 'Teks identitas DPBI belum terdeteksi (perlu tinjauan manual).',
    },
    {
      code: 'doc_number_meta',
      label: 'Deteksi Nomor Dokumen / Token Verifikasi',
      passed: hasDocNo || detectedVerificationIds.length > 0,
      detail:
        detectedNumbers.length > 0
          ? `Terdeteksi nomor: ${detectedNumbers[0]}`
          : 'Nomor resmi akan dialokasikan otomatis saat disetujui.',
    },
  ];

  const reasons = checks.filter((c) => !c.passed).map((c) => `${c.label}: ${c.detail}`);
  let status: PdfInspectionStatus = 'Lolos pemeriksaan otomatis';
  let summary = `DOCX sah (${paragraphLines.length} paragraf, ${wordCount} kata) siap dikonversi ke pratinjau PDF.`;
  if (expectedMeta.hasCollision) {
    status = 'Gagal pemeriksaan';
    summary = 'Terdeteksi tabrakan nomor dokumen pada arsip lain.';
  } else if (reasons.length > 0) {
    status = 'Memerlukan pemeriksaan manual';
    summary = `${reasons.length} indikator memerlukan pemeriksaan manual peninjau.`;
  }

  return {
    validFile: true,
    status,
    isIndicatorOnly: true,
    sourceFormat: 'docx',
    wordCount,
    paragraphCount: paragraphLines.length,
    extractedText,
    extractedTextSample: extractedText.slice(0, 400),
    detectedNumbers,
    detectedVerificationIds,
    summary,
    warnings: reasons,
    checks,
    reasons,
  };
}
