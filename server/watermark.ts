import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import type { DatabaseSync } from 'node:sqlite';
import { PRIVATE_STORAGE_DIR, WATERMARK_CACHE_DIR } from './db';

export type WatermarkPosition =
  | 'bottom-right'
  | 'bottom-left'
  | 'top-right'
  | 'top-left'
  | 'center';

export interface WatermarkConfig {
  enabled: boolean;
  text: string;
  logoPath: string;
  logoFileId: string;
  position: WatermarkPosition;
  opacity: number;
  logoScale: number;
  fontSize: number;
  margin: number;
}

export const DEFAULT_WATERMARK_CONFIG: WatermarkConfig = {
  enabled: true,
  text: '',
  logoPath: '/assets/aistudio/logotp_bf31c116.png',
  logoFileId: '',
  position: 'bottom-right',
  opacity: 0.35,
  logoScale: 0.09,
  fontSize: 16,
  margin: 24,
};

const PUBLIC_ASSETS_ROOT = path.resolve(process.cwd(), 'public');

function clamp(num: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, num));
}

export function normalizeWatermarkConfig(input: Partial<Record<string, unknown>>): WatermarkConfig {
  const rawPos = String(input.position || DEFAULT_WATERMARK_CONFIG.position).trim();
  const position: WatermarkPosition = (
    ['bottom-right', 'bottom-left', 'top-right', 'top-left', 'center'].includes(rawPos)
      ? rawPos
      : DEFAULT_WATERMARK_CONFIG.position
  ) as WatermarkPosition;

  const logoPath =
    String(input.logoPath ?? DEFAULT_WATERMARK_CONFIG.logoPath).trim() ||
    DEFAULT_WATERMARK_CONFIG.logoPath;
  const logoFileId = String(input.logoFileId ?? '').trim();

  const rawEnabled = input.enabled;
  const enabled =
    rawEnabled === undefined
      ? true
      : rawEnabled === true || rawEnabled === 'true' || rawEnabled === 1 || rawEnabled === '1';

  return {
    enabled,
    // v4.10.0 spec: Watermark uses monochrome DPBI logo ONLY, never text/sentences
    text: '',
    logoPath,
    logoFileId,
    position,
    opacity: clamp(Number(input.opacity ?? DEFAULT_WATERMARK_CONFIG.opacity), 0.12, 0.90, 0.35),
    logoScale: clamp(Number(input.logoScale ?? DEFAULT_WATERMARK_CONFIG.logoScale), 0.04, 0.25, 0.09),
    fontSize: Math.round(clamp(Number(input.fontSize ?? DEFAULT_WATERMARK_CONFIG.fontSize), 10, 42, 16)),
    margin: Math.round(clamp(Number(input.margin ?? DEFAULT_WATERMARK_CONFIG.margin), 8, 80, 24)),
  };
}

export function loadWatermarkConfigFromDb(db: DatabaseSync): WatermarkConfig {
  const rows = db
    .prepare(
      `SELECT key, value FROM system_settings
       WHERE key IN (
         'watermark_enabled',
         'watermark_text',
         'watermark_logo_path',
         'watermark_logo_file_id',
         'watermark_position',
         'watermark_opacity',
         'watermark_logo_scale',
         'watermark_font_size',
         'watermark_margin'
       )`
    )
    .all() as { key: string; value: string }[];
  const map = new Map(rows.map((r) => [r.key, r.value]));
  return normalizeWatermarkConfig({
    enabled: map.get('watermark_enabled'),
    text: map.get('watermark_text'),
    logoPath: map.get('watermark_logo_path'),
    logoFileId: map.get('watermark_logo_file_id'),
    position: map.get('watermark_position'),
    opacity: map.get('watermark_opacity'),
    logoScale: map.get('watermark_logo_scale'),
    fontSize: map.get('watermark_font_size'),
    margin: map.get('watermark_margin'),
  });
}

export function saveWatermarkConfigToDb(db: DatabaseSync, cfg: WatermarkConfig): WatermarkConfig {
  const normalized = normalizeWatermarkConfig(cfg as unknown as Record<string, unknown>);
  const now = new Date().toISOString();
  const stmt = db.prepare(
    'INSERT INTO system_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at'
  );
  stmt.run('watermark_enabled', normalized.enabled ? 'true' : 'false', now);
  stmt.run('watermark_text', normalized.text, now);
  stmt.run('watermark_logo_path', normalized.logoPath, now);
  stmt.run('watermark_logo_file_id', normalized.logoFileId, now);
  stmt.run('watermark_position', normalized.position, now);
  stmt.run('watermark_opacity', String(normalized.opacity), now);
  stmt.run('watermark_logo_scale', String(normalized.logoScale), now);
  stmt.run('watermark_font_size', String(normalized.fontSize), now);
  stmt.run('watermark_margin', String(normalized.margin), now);
  return normalized;
}

export function resolveSafePublicAssetPath(relWebPath: string): string | null {
  const cleaned = String(relWebPath || '').split('?')[0].trim().replace(/^\/+/, '');
  if (!cleaned) return null;
  const resolved = path.resolve(PUBLIC_ASSETS_ROOT, cleaned);
  if (!resolved.startsWith(PUBLIC_ASSETS_ROOT + path.sep) && resolved !== PUBLIC_ASSETS_ROOT) {
    return null;
  }
  return fs.existsSync(resolved) && fs.statSync(resolved).isFile() ? resolved : null;
}

export function resolveSafePrivateFilePath(db: DatabaseSync, fileId: string): {
  filePath: string;
  mimeType: string;
  originalName: string;
  checksum: string;
} | null {
  const sf = db
    .prepare(
      'SELECT original_name, stored_name, mime_type, checksum_sha256 FROM stored_files WHERE id = ? AND is_archived = 0 LIMIT 1'
    )
    .get(fileId) as
    | { original_name: string; stored_name: string; mime_type: string; checksum_sha256: string }
    | undefined;
  if (!sf) return null;
  const safeStoredName = path.basename(sf.stored_name);
  const fullPath = path.resolve(PRIVATE_STORAGE_DIR, safeStoredName);
  if (!fullPath.startsWith(PRIVATE_STORAGE_DIR + path.sep)) return null;
  if (!fs.existsSync(fullPath)) return null;
  return {
    filePath: fullPath,
    mimeType: sf.mime_type || 'application/octet-stream',
    originalName: sf.original_name || safeStoredName,
    checksum: sf.checksum_sha256 || '',
  };
}

function xmlEscape(raw: string): string {
  return String(raw || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function resolveWatermarkLogoBuffer(db: DatabaseSync | null, cfg: WatermarkConfig): Buffer | null {
  if (db && cfg.logoFileId) {
    const priv = resolveSafePrivateFilePath(db, cfg.logoFileId);
    if (priv && priv.mimeType.startsWith('image/')) {
      return fs.readFileSync(priv.filePath);
    }
  }
  const pubLogo = resolveSafePublicAssetPath(cfg.logoPath || DEFAULT_WATERMARK_CONFIG.logoPath);
  if (pubLogo) return fs.readFileSync(pubLogo);
  const fallbackLogo = resolveSafePublicAssetPath(DEFAULT_WATERMARK_CONFIG.logoPath);
  return fallbackLogo ? fs.readFileSync(fallbackLogo) : null;
}

export async function applyWatermarkToImageBuffer(
  sourceBuffer: Buffer,
  configInput: Partial<WatermarkConfig>,
  options?: { db?: DatabaseSync | null; logoBuffer?: Buffer | null; outputFormat?: 'png' | 'jpeg' | 'webp' }
): Promise<{ buffer: Buffer; mimeType: string; extension: string }> {
  const cfg = normalizeWatermarkConfig(configInput as Record<string, unknown>);
  const baseImg = sharp(sourceBuffer, { failOn: 'none' }).rotate();
  const meta = await baseImg.metadata();
  const imgWidth = Math.max(320, meta.width || 1200);
  const imgHeight = Math.max(240, meta.height || 800);

  const outFmt: 'png' | 'jpeg' | 'webp' =
    options?.outputFormat ||
    (meta.format === 'png' ? 'png' : meta.format === 'webp' ? 'webp' : 'jpeg');

  if (!cfg.enabled) {
    const cleanOut =
      outFmt === 'png'
        ? await baseImg.png().toBuffer()
        : outFmt === 'webp'
        ? await baseImg.webp({ quality: 92 }).toBuffer()
        : await baseImg.jpeg({ quality: 92 }).toBuffer();
    return {
      buffer: cleanOut,
      mimeType: outFmt === 'png' ? 'image/png' : outFmt === 'webp' ? 'image/webp' : 'image/jpeg',
      extension: outFmt === 'jpeg' ? 'jpg' : outFmt,
    };
  }

  // Responsive proportional sizing relative to base image dimensions without distortion
  const scaleFactor = clamp(imgWidth / 1200, 0.45, 2.2, 1);
  const effectiveMargin = Math.max(8, Math.min(Math.round(cfg.margin * scaleFactor), Math.floor(imgWidth * 0.08)));
  const targetLogoWidth = Math.max(24, Math.min(Math.round(imgWidth * cfg.logoScale), Math.floor(imgWidth * 0.25)));
  const targetLogoHeight = Math.max(24, Math.min(Math.round(imgWidth * cfg.logoScale), Math.floor(imgHeight * 0.20)));

  const logoSrc = options?.logoBuffer ?? resolveWatermarkLogoBuffer(options?.db ?? null, cfg);
  let logoPngBuffer: Buffer | null = null;
  let logoWidth = 0;
  let logoHeight = 0;

  if (logoSrc) {
    try {
      const resized = sharp(logoSrc)
        .grayscale()
        .resize({
          width: targetLogoWidth,
          height: targetLogoHeight,
          fit: 'inside',
          withoutEnlargement: false,
        })
        .ensureAlpha()
        .png();
      const { data, info } = await resized.toBuffer({ resolveWithObject: true });
      const rawResized = sharp(data);
      const rawPixels = await rawResized.raw().toBuffer({ resolveWithObject: true });
      const bufCopy = Buffer.from(rawPixels.data);
      const alphaFactor = clamp(cfg.opacity, 0.12, 0.90, 0.35);
      for (let i = 3; i < bufCopy.length; i += 4) {
        bufCopy[i] = Math.round(bufCopy[i] * alphaFactor);
      }
      logoPngBuffer = await sharp(bufCopy, {
        raw: { width: rawPixels.info.width, height: rawPixels.info.height, channels: 4 },
      })
        .png()
        .toBuffer();
      logoWidth = info.width;
      logoHeight = info.height;
    } catch {
      logoPngBuffer = null;
      logoWidth = 0;
      logoHeight = 0;
    }
  }

  let logoLeft = effectiveMargin;
  let logoTop = effectiveMargin;
  if (cfg.position === 'bottom-right') {
    logoLeft = Math.max(0, imgWidth - logoWidth - effectiveMargin);
    logoTop = Math.max(0, imgHeight - logoHeight - effectiveMargin);
  } else if (cfg.position === 'bottom-left') {
    logoLeft = effectiveMargin;
    logoTop = Math.max(0, imgHeight - logoHeight - effectiveMargin);
  } else if (cfg.position === 'top-right') {
    logoLeft = Math.max(0, imgWidth - logoWidth - effectiveMargin);
    logoTop = effectiveMargin;
  } else if (cfg.position === 'top-left') {
    logoLeft = effectiveMargin;
    logoTop = effectiveMargin;
  } else if (cfg.position === 'center') {
    logoLeft = Math.max(0, Math.round((imgWidth - logoWidth) / 2));
    logoTop = Math.max(0, Math.round((imgHeight - logoHeight) / 2));
  }

  const composites: { input: Buffer; left: number; top: number }[] = [];
  if (logoPngBuffer && logoWidth > 0 && logoHeight > 0) {
    composites.push({ input: logoPngBuffer, left: logoLeft, top: logoTop });
  }

  const composited = composites.length > 0 ? baseImg.composite(composites) : baseImg;
  const outBuf =
    outFmt === 'png'
      ? await composited.png().toBuffer()
      : outFmt === 'webp'
      ? await composited.webp({ quality: 92 }).toBuffer()
      : await composited.jpeg({ quality: 92 }).toBuffer();

  return {
    buffer: outBuf,
    mimeType: outFmt === 'png' ? 'image/png' : outFmt === 'webp' ? 'image/webp' : 'image/jpeg',
    extension: outFmt === 'jpeg' ? 'jpg' : outFmt,
  };
}

export async function getOrCreateWatermarkedGalleryImage(
  db: DatabaseSync,
  galleryRow: Record<string, unknown>,
  options?: { overrideConfig?: Partial<WatermarkConfig>; forceRegenerate?: boolean }
): Promise<{ buffer: Buffer; mimeType: string; extension: string; fromCache: boolean; watermarkApplied: boolean }> {
  const globalCfg = loadWatermarkConfigFromDb(db);
  let itemOverride: Partial<WatermarkConfig> = {};
  try {
    const parsed = JSON.parse(String(galleryRow.watermark_override_json || '{}'));
    if (parsed && typeof parsed === 'object') itemOverride = parsed as Partial<WatermarkConfig>;
  } catch {
    itemOverride = {};
  }
  const mergedCfg = normalizeWatermarkConfig({
    ...globalCfg,
    ...itemOverride,
    ...(options?.overrideConfig || {}),
  } as Record<string, unknown>);

  const fileId = String(galleryRow.private_file_id || galleryRow.file_id || '').trim();
  let sourceBuffer: Buffer | null = null;
  let sourceSignature = '';

  if (fileId) {
    const priv = resolveSafePrivateFilePath(db, fileId);
    if (priv && priv.mimeType.startsWith('image/')) {
      sourceBuffer = fs.readFileSync(priv.filePath);
      sourceSignature = `priv:${fileId}:${priv.checksum}`;
    }
  }
  if (!sourceBuffer) {
    const pubPath = resolveSafePublicAssetPath(String(galleryRow.image_url || ''));
    if (pubPath) {
      sourceBuffer = fs.readFileSync(pubPath);
      const stat = fs.statSync(pubPath);
      sourceSignature = `pub:${pubPath}:${stat.mtimeMs}:${stat.size}`;
    }
  }
  if (!sourceBuffer) {
    throw new Error('Berkas gambar galeri tidak ditemukan atau format tidak didukung.');
  }

  const cacheHash = crypto
    .createHash('sha256')
    .update(JSON.stringify({ sourceSignature, mergedCfg }))
    .digest('hex');

  const cacheJsonPath = path.resolve(WATERMARK_CACHE_DIR, `${cacheHash}.json`);
  if (!options?.forceRegenerate && cacheJsonPath.startsWith(WATERMARK_CACHE_DIR + path.sep) && fs.existsSync(cacheJsonPath)) {
    try {
      const meta = JSON.parse(fs.readFileSync(cacheJsonPath, 'utf8')) as {
        mimeType: string;
        extension: string;
        dataFile: string;
      };
      const dataPath = path.resolve(WATERMARK_CACHE_DIR, path.basename(meta.dataFile));
      if (dataPath.startsWith(WATERMARK_CACHE_DIR + path.sep) && fs.existsSync(dataPath)) {
        return {
          buffer: fs.readFileSync(dataPath),
          mimeType: meta.mimeType,
          extension: meta.extension,
          fromCache: true,
          watermarkApplied: mergedCfg.enabled,
        };
      }
    } catch {
      // rebuild cache on corrupted metadata
    }
  }

  const result = await applyWatermarkToImageBuffer(sourceBuffer, mergedCfg, { db });
  fs.mkdirSync(WATERMARK_CACHE_DIR, { recursive: true });
  const dataFileName = `${cacheHash}.${result.extension}`;
  const dataPath = path.resolve(WATERMARK_CACHE_DIR, dataFileName);
  if (dataPath.startsWith(WATERMARK_CACHE_DIR + path.sep) && cacheJsonPath.startsWith(WATERMARK_CACHE_DIR + path.sep)) {
    fs.writeFileSync(dataPath, result.buffer);
    fs.writeFileSync(
      cacheJsonPath,
      JSON.stringify({ mimeType: result.mimeType, extension: result.extension, dataFile: dataFileName })
    );
  }
  return { ...result, fromCache: false, watermarkApplied: mergedCfg.enabled };
}

export async function generateWatermarkPreviewBuffer(
  db: DatabaseSync,
  overrideConfig?: Partial<WatermarkConfig>
): Promise<{ buffer: Buffer; mimeType: string; config: WatermarkConfig }> {
  const baseCfg = loadWatermarkConfigFromDb(db);
  const cfg = normalizeWatermarkConfig({
    ...baseCfg,
    ...(overrideConfig || {}),
  } as Record<string, unknown>);

  const samplePath =
    resolveSafePublicAssetPath('/assets/aistudio/assets-bersama_e0ffac58.png') ||
    resolveSafePublicAssetPath('/assets/aistudio/assets-dokumen_524c5c68.png');

  let sampleBuffer: Buffer;
  if (samplePath) {
    sampleBuffer = fs.readFileSync(samplePath);
  } else {
    sampleBuffer = await sharp({
      create: {
        width: 1200,
        height: 750,
        channels: 3,
        background: { r: 22, g: 48, b: 86 },
      },
    })
      .png()
      .toBuffer();
  }

  const out = await applyWatermarkToImageBuffer(sampleBuffer, cfg, { db, outputFormat: 'png' });
  return { buffer: out.buffer, mimeType: out.mimeType, config: cfg };
}

export interface PdfWatermarkOptions {
  enabled?: boolean;
  horizontalAlign?: 'left' | 'center' | 'right' | 'custom';
  verticalAlign?: 'top' | 'middle' | 'bottom' | 'custom';
  xPercent?: number;
  yPercent?: number;
  scalePercent?: number;
  opacity?: number;
  rotationDeg?: number;
  marginPt?: number;
  pageSelection?: string;
}

export function parsePdfPageSelection(selection: string | undefined, pageCount: number): number[] {
  if (pageCount <= 0) return [];
  const raw = String(selection || 'all').trim().toLowerCase();
  if (!raw || raw === 'all' || raw === 'semua') {
    return Array.from({ length: pageCount }, (_, i) => i);
  }
  if (raw === 'first' || raw === 'pertama') return [0];
  if (raw === 'last' || raw === 'terakhir') return [pageCount - 1];

  const indices = new Set<number>();
  for (const part of raw.split(',')) {
    const clean = part.trim();
    if (!clean) continue;
    const rangeMatch = clean.match(/^(\d+)\s*-\s*(\d+)$/);
    if (rangeMatch) {
      const a = Math.max(1, Number(rangeMatch[1]));
      const b = Math.min(pageCount, Number(rangeMatch[2]));
      for (let p = Math.min(a, b); p <= Math.max(a, b); p += 1) {
        if (p >= 1 && p <= pageCount) indices.add(p - 1);
      }
      continue;
    }
    const single = Number(clean);
    if (Number.isInteger(single) && single >= 1 && single <= pageCount) {
      indices.add(single - 1);
    }
  }
  return indices.size > 0
    ? Array.from(indices).sort((a, b) => a - b)
    : Array.from({ length: pageCount }, (_, i) => i);
}

export async function applyLogoWatermarkToPdfBuffer(
  sourcePdfBuffer: Buffer,
  options: PdfWatermarkOptions = {},
  db: DatabaseSync | null = null
): Promise<{ buffer: Buffer; pageCount: number; watermarkedPages: number[]; config: Required<PdfWatermarkOptions> }> {
  const { PDFDocument, degrees } = await import('pdf-lib');
  const pdfDoc = await PDFDocument.load(sourcePdfBuffer, { ignoreEncryption: false });
  const totalPages = pdfDoc.getPageCount();
  const normalized: Required<PdfWatermarkOptions> = {
    enabled: options.enabled !== false,
    horizontalAlign: (['left', 'center', 'right', 'custom'].includes(String(options.horizontalAlign))
      ? options.horizontalAlign
      : 'center') as Required<PdfWatermarkOptions>['horizontalAlign'],
    verticalAlign: (['top', 'middle', 'bottom', 'custom'].includes(String(options.verticalAlign))
      ? options.verticalAlign
      : 'middle') as Required<PdfWatermarkOptions>['verticalAlign'],
    xPercent: clamp(Number(options.xPercent ?? 50), 0, 100, 50),
    yPercent: clamp(Number(options.yPercent ?? 50), 0, 100, 50),
    scalePercent: clamp(Number(options.scalePercent ?? 24), 4, 65, 24),
    opacity: clamp(Number(options.opacity ?? 0.2), 0.05, 0.9, 0.2),
    rotationDeg: clamp(Number(options.rotationDeg ?? 0), -90, 90, 0),
    marginPt: clamp(Number(options.marginPt ?? 28), 8, 120, 28),
    pageSelection: String(options.pageSelection || 'all').trim() || 'all',
  };

  const targetPages = parsePdfPageSelection(normalized.pageSelection, totalPages);
  if (!normalized.enabled || targetPages.length === 0) {
    return {
      buffer: Buffer.from(await pdfDoc.save()),
      pageCount: totalPages,
      watermarkedPages: [],
      config: normalized,
    };
  }

  // Strictly monochrome official DPBI logo ONLY — no text watermark added
  const logoSrc = resolveWatermarkLogoBuffer(db, DEFAULT_WATERMARK_CONFIG);
  if (!logoSrc) {
    throw new Error('Logo resmi DPBI tidak ditemukan untuk watermark PDF.');
  }
  const monoPng = await sharp(logoSrc).grayscale().ensureAlpha().png().toBuffer();
  const embeddedLogo = await pdfDoc.embedPng(monoPng);
  const rawDims = embeddedLogo.scale(1);
  const aspectRatio = rawDims.height > 0 ? rawDims.width / rawDims.height : 1;

  const pages = pdfDoc.getPages();
  for (const pageIdx of targetPages) {
    const page = pages[pageIdx];
    if (!page) continue;
    const { width, height } = page.getSize();
    const drawW = (width * normalized.scalePercent) / 100;
    const drawH = drawW / (aspectRatio || 1);

    let x = (width - drawW) / 2;
    if (normalized.horizontalAlign === 'left') x = normalized.marginPt;
    else if (normalized.horizontalAlign === 'right') x = Math.max(0, width - drawW - normalized.marginPt);
    else if (normalized.horizontalAlign === 'custom') {
      x = Math.max(0, Math.min(width - drawW, (width * normalized.xPercent) / 100 - drawW / 2));
    }

    // PDF Y=0 is bottom edge; UI Y% is 0=top -> 100=bottom when verticalAlign==='custom'
    let y = (height - drawH) / 2;
    if (normalized.verticalAlign === 'bottom') y = normalized.marginPt;
    else if (normalized.verticalAlign === 'top') y = Math.max(0, height - drawH - normalized.marginPt);
    else if (normalized.verticalAlign === 'custom') {
      const fromBottom = 100 - normalized.yPercent;
      y = Math.max(0, Math.min(height - drawH, (height * fromBottom) / 100 - drawH / 2));
    }

    page.drawImage(embeddedLogo, {
      x,
      y,
      width: drawW,
      height: drawH,
      opacity: normalized.opacity,
      rotate: normalized.rotationDeg !== 0 ? degrees(normalized.rotationDeg) : undefined,
    });
  }

  return {
    buffer: Buffer.from(await pdfDoc.save()),
    pageCount: totalPages,
    watermarkedPages: targetPages.map((i) => i + 1),
    config: normalized,
  };
}

