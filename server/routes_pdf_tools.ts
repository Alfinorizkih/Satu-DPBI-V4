import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Express, Response } from 'express';
import multer from 'multer';
import { getDb, PRIVATE_STORAGE_DIR } from './db';
import { extractPdfStructuredData, generateOfficialTemplatePdf, renderPdfPagePreviewPng } from './docPdfService';
import { extractDocxStructuredData } from './docxService';
import {
  type AuthenticatedRequest,
  canAccessStoredFile,
  checkGenericThrottle,
  inspectFileMagicBytes,
  requireAuth,
  requirePermission,
  sha256,
  writeAuditLog,
} from './security';
import { applyLogoWatermarkToPdfBuffer, type PdfWatermarkOptions } from './watermark';

const pdfToolUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024 },
});

function loadStoredPdfIfAuthorized(
  fileId: string,
  user: NonNullable<AuthenticatedRequest['authUser']>
): { ok: true; buffer: Buffer; row: Record<string, unknown> } | { ok: false; status: number; error: string } {
  const db = getDb();
  const sf = db
    .prepare('SELECT * FROM stored_files WHERE id = ? LIMIT 1')
    .get(fileId) as Record<string, unknown> | undefined;
  if (!sf) return { ok: false, status: 404, error: 'Berkas PDF tidak ditemukan.' };
  const access = canAccessStoredFile(db, user, fileId);
  if (!access.allowed) {
    return { ok: false, status: 403, error: 'Anda tidak berwenang mengakses berkas ini.' };
  }
  const safeStored = path.basename(String(sf.stored_name || ''));
  const full = path.resolve(PRIVATE_STORAGE_DIR, safeStored);
  if (!full.startsWith(PRIVATE_STORAGE_DIR + path.sep) || !fs.existsSync(full)) {
    return { ok: false, status: 404, error: 'Berkas fisik tidak ditemukan di penyimpanan privat.' };
  }
  return { ok: true, buffer: fs.readFileSync(full), row: sf };
}

function parsePdfWatermarkBody(body: Record<string, unknown>): PdfWatermarkOptions {
  return {
    enabled: body.enabled !== false && body.enabled !== 'false',
    horizontalAlign: body.horizontalAlign as PdfWatermarkOptions['horizontalAlign'],
    verticalAlign: body.verticalAlign as PdfWatermarkOptions['verticalAlign'],
    xPercent: body.xPercent !== undefined ? Number(body.xPercent) : undefined,
    yPercent: body.yPercent !== undefined ? Number(body.yPercent) : undefined,
    scalePercent: body.scalePercent !== undefined ? Number(body.scalePercent) : undefined,
    opacity: body.opacity !== undefined ? Number(body.opacity) : undefined,
    rotationDeg: body.rotationDeg !== undefined ? Number(body.rotationDeg) : undefined,
    marginPt: body.marginPt !== undefined ? Number(body.marginPt) : undefined,
    pageSelection: body.pageSelection ? String(body.pageSelection) : 'all',
  };
}

export function registerPdfToolsRoutes(app: Express): void {
  // Structured PDF field extraction for all internal forms & document workflows
  app.post(
    '/api/files/extract-pdf',
    requireAuth,
    pdfToolUpload.single('file'),
    async (req: AuthenticatedRequest, res: Response) => {
      const user = req.authUser!;
      const throttle = checkGenericThrottle(`extract-pdf:${user.id}`, 30, 60_000);
      if (!throttle.allowed) {
        res.status(429).json({ error: `Terlalu banyak permintaan ekstraksi PDF. Tunggu ${throttle.retryAfterSec} detik.` });
        return;
      }

      let pdfBuffer: Buffer | null = null;
      let fileName = 'dokumen.pdf';

      if (req.file?.buffer) {
        const magic = inspectFileMagicBytes(req.file.buffer, req.file.mimetype, req.file.originalname, { allowOfficeDocs: false });
        if (!magic.valid || magic.detectedMime !== 'application/pdf') {
          res.status(400).json({ error: magic.reason || 'Berkas yang diunggah bukan PDF yang valid (%PDF-).' });
          return;
        }
        pdfBuffer = req.file.buffer;
        fileName = req.file.originalname;
      } else if (req.body?.fileId) {
        const loaded = loadStoredPdfIfAuthorized(String(req.body.fileId), user);
        if (!loaded.ok) {
          res.status(loaded.status).json({ error: loaded.error });
          return;
        }
        pdfBuffer = loaded.buffer;
        fileName = String(loaded.row.original_name || 'dokumen.pdf');
      } else {
        res.status(422).json({ error: 'Unggah berkas PDF atau kirim fileId untuk diekstrak.' });
        return;
      }

      const extracted = await extractPdfStructuredData(pdfBuffer);
      res.json({ ok: extracted.validPdf, fileName, extracted });
    }
  );

  // Structured DOCX field extraction without mutating the source file
  app.post(
    '/api/files/extract-docx',
    requireAuth,
    pdfToolUpload.single('file'),
    async (req: AuthenticatedRequest, res: Response) => {
      const user = req.authUser!;
      const throttle = checkGenericThrottle(`extract-docx:${user.id}`, 30, 60_000);
      if (!throttle.allowed) {
        res.status(429).json({ error: `Terlalu banyak permintaan ekstraksi DOCX. Tunggu ${throttle.retryAfterSec} detik.` });
        return;
      }
      if (!req.file?.buffer) {
        res.status(422).json({ error: 'Unggah berkas Word (.docx) terlebih dahulu.' });
        return;
      }
      const extracted = await extractDocxStructuredData(req.file.buffer);
      res.status(extracted.validDocx ? 200 : 422).json({
        ok: extracted.validDocx,
        fileName: req.file.originalname || 'dokumen.docx',
        extracted,
      });
    }
  );

  // List derivative PDF watermarks created by Studio Watermark PDF
  app.get(
    '/api/watermark/pdf/history',
    requireAuth,
    requirePermission('dokumen', 'view'),
    (_req: AuthenticatedRequest, res: Response) => {
      const db = getDb();
      const rows = db
        .prepare(
          `SELECT id, source_file_id, output_file_id, source_name, output_name, config_json, page_selection, created_by_name, created_at
           FROM pdf_watermarked_files
           ORDER BY created_at DESC LIMIT 40`
        )
        .all() as Record<string, unknown>[];
      res.json({
        items: rows.map((r) => ({
          id: String(r.id),
          sourceFileId: String(r.source_file_id),
          outputFileId: String(r.output_file_id),
          sourceName: String(r.source_name),
          outputName: String(r.output_name),
          pageSelection: String(r.page_selection || 'all'),
          config: (() => {
            try {
              return JSON.parse(String(r.config_json || '{}'));
            } catch {
              return {};
            }
          })(),
          createdByName: String(r.created_by_name || ''),
          createdAt: String(r.created_at),
        })),
      });
    }
  );

  // Live Ghostscript PNG preview of any PDF page with requested monochrome DPBI logo watermark
  app.post(
    '/api/watermark/pdf/preview',
    requireAuth,
    requirePermission('dokumen', 'view'),
    pdfToolUpload.single('file'),
    async (req: AuthenticatedRequest, res: Response) => {
      const db = getDb();
      const user = req.authUser!;
      let body: Record<string, unknown> = (req.body ?? {}) as Record<string, unknown>;
      if (typeof body.configJson === 'string') {
        try {
          body = { ...body, ...(JSON.parse(body.configJson) as Record<string, unknown>) };
        } catch {
          // ignore malformed optional JSON
        }
      }

      let sourcePdfBuffer: Buffer | null = null;
      if (req.file?.buffer) {
        const magic = inspectFileMagicBytes(req.file.buffer, req.file.mimetype, req.file.originalname, { allowOfficeDocs: false });
        if (!magic.valid || magic.detectedMime !== 'application/pdf') {
          res.status(400).json({ error: magic.reason || 'Berkas contoh harus berformat PDF valid.' });
          return;
        }
        sourcePdfBuffer = req.file.buffer;
      } else if (body.fileId) {
        const loaded = loadStoredPdfIfAuthorized(String(body.fileId), user);
        if (!loaded.ok) {
          res.status(loaded.status).json({ error: loaded.error });
          return;
        }
        sourcePdfBuffer = loaded.buffer;
      } else {
        // Generate an A4 sample PDF when admin previews watermark settings before picking a PDF
        sourcePdfBuffer = await generateOfficialTemplatePdf({
          documentKind: 'surat_resmi',
          title: 'Pratinjau Dokumen Resmi SATU DPBI',
          documentNumber: '001/DPBI/PREVIEW/XII/2026',
          verificationId: 'dpbi-doc-preview',
          issuedDate: new Date().toISOString().slice(0, 10),
          signerName: user.fullName,
          signerTitle: user.roleLabel,
          bodyText:
            'Dokumen contoh ini menampilkan tata letak posisi, skala, rotasi, dan opasitas watermark logo resmi DPBI monokrom secara langsung sebelum diterapkan ke berkas PDF asli.',
          db,
          watermarkEnabled: false,
        });
      }

      const wmOptions = parsePdfWatermarkBody(body);
      const wmRes = await applyLogoWatermarkToPdfBuffer(sourcePdfBuffer, wmOptions, db);
      const pageNum = Math.max(1, Math.min(wmRes.pageCount, Number(body.page || 1) || 1));
      try {
        const rendered = await renderPdfPagePreviewPng(wmRes.buffer, pageNum);
        if (!rendered?.pngBuffer || rendered.pngBuffer.length === 0) {
          res.status(503).json({
            error: 'Pratinjau raster PNG memerlukan utilitas Ghostscript pada server, namun penerapan PDF tetap tersedia.',
            pageCount: wmRes.pageCount,
          });
          return;
        }
        res.setHeader('Content-Type', 'image/png');
        res.setHeader('X-PDF-Page-Count', String(rendered.pageCount || wmRes.pageCount));
        res.setHeader('Cache-Control', 'no-store');
        res.send(rendered.pngBuffer);
      } catch {
        res.status(503).json({
          error: 'Pratinjau raster PNG tidak tersedia pada lingkungan ini, namun penerapan watermark PDF tetap tersedia.',
          pageCount: wmRes.pageCount,
        });
      }
    }
  );

  // Apply monochrome DPBI logo watermark to PDF without altering the original PDF stored_files row
  app.post(
    '/api/watermark/pdf/apply',
    requireAuth,
    requirePermission('dokumen', 'create'),
    pdfToolUpload.single('file'),
    async (req: AuthenticatedRequest, res: Response) => {
      const db = getDb();
      const user = req.authUser!;
      let body: Record<string, unknown> = (req.body ?? {}) as Record<string, unknown>;
      if (typeof body.configJson === 'string') {
        try {
          body = { ...body, ...(JSON.parse(body.configJson) as Record<string, unknown>) };
        } catch {
          // ignore
        }
      }

      let sourcePdfBuffer: Buffer | null = null;
      let sourceFileId = '';
      let sourceName = 'dokumen.pdf';
      const now = new Date().toISOString();
      fs.mkdirSync(PRIVATE_STORAGE_DIR, { recursive: true });

      if (req.file?.buffer) {
        const magic = inspectFileMagicBytes(req.file.buffer, req.file.mimetype, req.file.originalname, { allowOfficeDocs: false });
        if (!magic.valid || magic.detectedMime !== 'application/pdf') {
          res.status(400).json({ error: magic.reason || 'Berkas yang diunggah bukan PDF yang valid.' });
          return;
        }
        sourcePdfBuffer = req.file.buffer;
        sourceName = req.file.originalname;
        sourceFileId = crypto.randomUUID();
        const safeOrig = `orig-${Date.now()}-${sourceFileId.slice(0, 8)}-${path.basename(sourceName).replace(/[^a-zA-Z0-9._-]/g, '_')}`;
        fs.writeFileSync(path.resolve(PRIVATE_STORAGE_DIR, safeOrig), sourcePdfBuffer);
        db.prepare(
          `INSERT INTO stored_files (id, original_name, stored_name, mime_type, size_bytes, checksum_sha256, module, uploaded_by, is_archived, created_at)
           VALUES (?, ?, ?, 'application/pdf', ?, ?, 'dokumen_resmi', ?, 0, ?)`
        ).run(sourceFileId, sourceName, safeOrig, sourcePdfBuffer.length, sha256(sourcePdfBuffer), user.id, now);
      } else if (body.fileId) {
        const loaded = loadStoredPdfIfAuthorized(String(body.fileId), user);
        if (!loaded.ok) {
          res.status(loaded.status).json({ error: loaded.error });
          return;
        }
        sourcePdfBuffer = loaded.buffer;
        sourceFileId = String(loaded.row.id);
        sourceName = String(loaded.row.original_name || 'dokumen.pdf');
      } else {
        res.status(422).json({ error: 'Pilih PDF yang sudah ada atau unggah PDF terlebih dahulu.' });
        return;
      }

      const wmOptions = parsePdfWatermarkBody(body);
      const wmRes = await applyLogoWatermarkToPdfBuffer(sourcePdfBuffer, wmOptions, db);

      const outputFileId = crypto.randomUUID();
      const baseTitle = path.basename(sourceName, path.extname(sourceName)).replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 72);
      const outputName = `${baseTitle}-watermark.pdf`;
      const storedOutName = `wm-${Date.now()}-${outputFileId.slice(0, 8)}-${outputName}`;
      fs.writeFileSync(path.resolve(PRIVATE_STORAGE_DIR, storedOutName), wmRes.buffer);

      db.prepare(
        `INSERT INTO stored_files (id, original_name, stored_name, mime_type, size_bytes, checksum_sha256, module, uploaded_by, is_archived, created_at)
         VALUES (?, ?, ?, 'application/pdf', ?, ?, 'dokumen_resmi', ?, 0, ?)`
      ).run(outputFileId, outputName, storedOutName, wmRes.buffer.length, sha256(wmRes.buffer), user.id, now);

      const recordId = crypto.randomUUID();
      db.prepare(
        `INSERT INTO pdf_watermarked_files (id, source_file_id, output_file_id, source_name, output_name, config_json, page_selection, created_by, created_by_name, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        recordId,
        sourceFileId,
        outputFileId,
        sourceName,
        outputName,
        JSON.stringify(wmRes.config),
        wmRes.config.pageSelection,
        user.id,
        user.fullName,
        now
      );

      writeAuditLog(
        db,
        user,
        'APPLY_PDF_WATERMARK',
        'stored_file',
        outputFileId,
        'berhasil',
        `Salinan watermark PDF dibuat dari ${sourceName} (${wmRes.watermarkedPages.length} halaman) tanpa mengubah berkas asli (${sourceFileId}).`
      );

      res.status(201).json({
        ok: true,
        id: recordId,
        sourceFileId,
        outputFileId,
        outputName,
        pageCount: wmRes.pageCount,
        watermarkedPages: wmRes.watermarkedPages,
        downloadUrl: `/api/files/${outputFileId}?download=1`,
      });
    }
  );
}
