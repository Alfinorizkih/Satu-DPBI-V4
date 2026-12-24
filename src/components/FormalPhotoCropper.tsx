import React, { useEffect, useRef, useState } from 'react';
import { Camera, CheckCircle2, Eye, Grid, Info, RefreshCw, Upload, AlertTriangle } from 'lucide-react';
import { apiPostFormData, apiUrl } from '../lib/api';

export interface FormalPhotoUploadResult {
  fileId: string;
  width: number;
  height: number;
  previewUrl: string;
  meta: {
    zoom: number;
    offsetX: number;
    offsetY: number;
    luminance: number;
  };
}

interface FormalPhotoCropperProps {
  currentPreviewUrl?: string | null;
  subjectName?: string;
  subjectRoleTitle?: string;
  subjectProvince?: string;
  uploadEndpoint?: string;
  disabled?: boolean;
  onUploaded: (res: FormalPhotoUploadResult) => void;
}

const PREVIEW_W = 300;
const PREVIEW_H = 400;
const EXPORT_W = 900;
const EXPORT_H = 1200;

export function FormalPhotoCropper({
  currentPreviewUrl,
  subjectName,
  subjectRoleTitle,
  subjectProvince,
  uploadEndpoint = '/api/org-board/photo/upload',
  disabled = false,
  onUploaded,
}: FormalPhotoCropperProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const dragRef = useRef<{ active: boolean; startX: number; startY: number; origX: number; origY: number }>({
    active: false,
    startX: 0,
    startY: 0,
    origX: 0,
    origY: 0,
  });

  const [hasLoadedImage, setHasLoadedImage] = useState(false);
  const [sourceInfo, setSourceInfo] = useState<{ w: number; h: number; fileName: string } | null>(null);
  const [zoom, setZoom] = useState(1);
  const [offsetX, setOffsetX] = useState(0);
  const [offsetY, setOffsetY] = useState(0);
  const [showGrid, setShowGrid] = useState(true);
  const [luminance, setLuminance] = useState<number>(128);
  const [croppedDataUrl, setCroppedDataUrl] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadSuccess, setUploadSuccess] = useState<{ width: number; height: number; previewUrl: string } | null>(null);

  const drawCanvas = () => {
    const canvas = canvasRef.current;
    const img = imgRef.current;
    if (!canvas || !img || !hasLoadedImage) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.clearRect(0, 0, PREVIEW_W, PREVIEW_H);
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(0, 0, PREVIEW_W, PREVIEW_H);

    // Base cover scale so image always fills 3:4 at zoom = 1
    const baseScale = Math.max(PREVIEW_W / img.naturalWidth, PREVIEW_H / img.naturalHeight);
    const scale = baseScale * zoom;
    const drawW = img.naturalWidth * scale;
    const drawH = img.naturalHeight * scale;

    const maxPanX = Math.max(0, (drawW - PREVIEW_W) / 2);
    const maxPanY = Math.max(0, (drawH - PREVIEW_H) / 2);
    const clampedX = Math.max(-1, Math.min(1, offsetX));
    const clampedY = Math.max(-1, Math.min(1, offsetY));

    const dx = (PREVIEW_W - drawW) / 2 + clampedX * maxPanX;
    const dy = (PREVIEW_H - drawH) / 2 + clampedY * maxPanY;

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, dx, dy, drawW, drawH);

    // Compute mean luminance heuristic over center crop region
    try {
      const sample = ctx.getImageData(45, 45, PREVIEW_W - 90, PREVIEW_H - 90);
      const data = sample.data;
      let totalLum = 0;
      let count = 0;
      for (let i = 0; i < data.length; i += 16) {
        const r = data[i];
        const g = data[i + 1];
        const b = data[i + 2];
        totalLum += 0.2126 * r + 0.7152 * g + 0.0722 * b;
        count += 1;
      }
      if (count > 0) {
        setLuminance(Math.round(totalLum / count));
      }
    } catch {
      // Ignore cross-origin canvas read issues
    }

    try {
      setCroppedDataUrl(canvas.toDataURL('image/jpeg', 0.9));
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    drawCanvas();
  }, [hasLoadedImage, zoom, offsetX, offsetY]);

  const handleSelectFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadError(null);
    setUploadSuccess(null);

    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      setUploadError('Format file harus JPG, PNG, atau WebP.');
      return;
    }

    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      imgRef.current = img;
      setSourceInfo({ w: img.naturalWidth, h: img.naturalHeight, fileName: file.name });
      setZoom(1);
      setOffsetX(0);
      setOffsetY(0);
      setHasLoadedImage(true);
      URL.revokeObjectURL(objectUrl);
      if (img.naturalWidth < 300 || img.naturalHeight < 400) {
        setUploadError(
          `Resolusi foto sumber (${img.naturalWidth}×${img.naturalHeight}px) di bawah rekomendasi minimum 300×400px. Tetap dapat dipotong, namun disarankan unggah foto beresolusi lebih tinggi.`
        );
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      setUploadError('Gagal membaca berkas gambar. Pastikan file tidak rusak.');
    };
    img.src = objectUrl;
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!hasLoadedImage || disabled) return;
    dragRef.current = {
      active: true,
      startX: e.clientX,
      startY: e.clientY,
      origX: offsetX,
      origY: offsetY,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!dragRef.current.active) return;
    const deltaX = (e.clientX - dragRef.current.startX) / 110;
    const deltaY = (e.clientY - dragRef.current.startY) / 140;
    setOffsetX(Math.max(-1, Math.min(1, Number((dragRef.current.origX + deltaX).toFixed(2)))));
    setOffsetY(Math.max(-1, Math.min(1, Number((dragRef.current.origY + deltaY).toFixed(2)))));
  };

  const handlePointerUp = () => {
    dragRef.current.active = false;
  };

  const handleConfirmUpload = async () => {
    const img = imgRef.current;
    if (!img || !hasLoadedImage || disabled) return;

    setUploading(true);
    setUploadError(null);
    try {
      const exportCanvas = document.createElement('canvas');
      exportCanvas.width = EXPORT_W;
      exportCanvas.height = EXPORT_H;
      const ectx = exportCanvas.getContext('2d');
      if (!ectx) throw new Error('Kanvas ekspor browser tidak tersedia.');

      ectx.fillStyle = '#ffffff';
      ectx.fillRect(0, 0, EXPORT_W, EXPORT_H);

      const baseScale = Math.max(EXPORT_W / img.naturalWidth, EXPORT_H / img.naturalHeight);
      const scale = baseScale * zoom;
      const drawW = img.naturalWidth * scale;
      const drawH = img.naturalHeight * scale;
      const maxPanX = Math.max(0, (drawW - EXPORT_W) / 2);
      const maxPanY = Math.max(0, (drawH - EXPORT_H) / 2);
      const dx = (EXPORT_W - drawW) / 2 + Math.max(-1, Math.min(1, offsetX)) * maxPanX;
      const dy = (EXPORT_H - drawH) / 2 + Math.max(-1, Math.min(1, offsetY)) * maxPanY;

      ectx.imageSmoothingEnabled = true;
      ectx.imageSmoothingQuality = 'high';
      ectx.drawImage(img, dx, dy, drawW, drawH);

      const blob = await new Promise<Blob>((resolve, reject) => {
        exportCanvas.toBlob(
          (b) => (b ? resolve(b) : reject(new Error('Gagal mengonversi hasil crop menjadi JPEG.'))),
          'image/jpeg',
          0.92
        );
      });

      const fd = new FormData();
      fd.append('file', blob, 'pas-foto-resmi-3x4.jpg');
      const res = await apiPostFormData<{
        ok: boolean;
        fileId: string;
        width: number;
        height: number;
        previewUrl: string;
      }>(uploadEndpoint, fd);

      setUploadSuccess({ width: res.width, height: res.height, previewUrl: res.previewUrl });
      onUploaded({
        fileId: res.fileId,
        width: res.width,
        height: res.height,
        previewUrl: res.previewUrl,
        meta: { zoom, offsetX, offsetY, luminance },
      });
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Gagal mengunggah pas-foto resmi.');
    } finally {
      setUploading(false);
    }
  };

  const previewCardImage = croppedDataUrl || (uploadSuccess?.previewUrl ? apiUrl(uploadSuccess.previewUrl) : null) || (currentPreviewUrl ? apiUrl(currentPreviewUrl) : null);
  const luminanceWarning =
    hasLoadedImage && luminance < 45
      ? 'Pencahayaan foto terlihat cukup gelap. Pertimbangkan memilih foto dengan pencahayaan wajah lebih terang.'
      : hasLoadedImage && luminance > 245
      ? 'Foto terlihat sangat terang (overexposed). Pastikan detail wajah tetap jelas terbaca.'
      : null;

  return (
    <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-4 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
        <div>
          <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <Camera className="w-4 h-4 text-[#0284C7]" /> Editor &amp; Pemotong Pas-Foto Resmi 3:4
          </h3>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
            Output otomatis distandarkan ke rasio pas-foto resmi 3:4 (900×1200 px) untuk Direktori Publik DPBI.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setShowGrid((prev) => !prev)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200"
          >
            <Grid className="w-3.5 h-3.5 text-[#0284C7]" /> {showGrid ? 'Sembunyikan Panduan' : 'Tampilkan Panduan'}
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            onChange={handleSelectFile}
            disabled={disabled}
            className="hidden"
            aria-label="Pilih berkas foto resmi"
          />
          <button
            type="button"
            disabled={disabled}
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#0284C7] hover:bg-[#0369A1] text-white text-xs font-semibold disabled:opacity-50"
          >
            <Upload className="w-3.5 h-3.5" /> {hasLoadedImage ? 'Ganti Foto' : 'Pilih Foto (JPG/PNG/WebP)'}
          </button>
        </div>
      </div>

      {/* 3-Column Visual Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 items-start">
        {/* Column 1: Source Controls & Adjustments */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 p-3.5 space-y-3 text-xs">
          <p className="font-bold text-slate-900 dark:text-white">1. Kontrol Bingkai &amp; Posisi</p>
          {sourceInfo ? (
            <div className="rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-2.5 text-[11px] space-y-0.5">
              <p className="font-semibold text-slate-800 dark:text-slate-200 truncate">{sourceInfo.fileName}</p>
              <p className="font-mono text-slate-500 tabular-nums">
                Dimensi Sumber: {sourceInfo.w}×{sourceInfo.h} px · Luminans: {luminance}
              </p>
            </div>
          ) : (
            <p className="text-[11px] text-slate-500 leading-relaxed">
              Pilih berkas foto portrait berwarna (latar polos atau resmi organisasi) dengan posisi kepala &amp; bahu tegak di tengah bingkai.
            </p>
          )}

          <div className="space-y-2.5">
            <div>
              <div className="flex justify-between text-[11px] font-semibold mb-1">
                <span>Perbesaran (Zoom)</span>
                <span className="font-mono tabular-nums text-[#0284C7]">{zoom.toFixed(2)}×</span>
              </div>
              <input
                type="range"
                min={1}
                max={3}
                step={0.05}
                value={zoom}
                disabled={!hasLoadedImage || disabled}
                onChange={(e) => setZoom(Number(e.target.value))}
                className="w-full accent-[#0284C7]"
              />
            </div>

            <div>
              <div className="flex justify-between text-[11px] font-semibold mb-1">
                <span>Geser Horizontal (X)</span>
                <span className="font-mono tabular-nums">{offsetX.toFixed(2)}</span>
              </div>
              <input
                type="range"
                min={-1}
                max={1}
                step={0.02}
                value={offsetX}
                disabled={!hasLoadedImage || disabled}
                onChange={(e) => setOffsetX(Number(e.target.value))}
                className="w-full accent-[#0284C7]"
              />
            </div>

            <div>
              <div className="flex justify-between text-[11px] font-semibold mb-1">
                <span>Geser Vertikal (Y)</span>
                <span className="font-mono tabular-nums">{offsetY.toFixed(2)}</span>
              </div>
              <input
                type="range"
                min={-1}
                max={1}
                step={0.02}
                value={offsetY}
                disabled={!hasLoadedImage || disabled}
                onChange={(e) => setOffsetY(Number(e.target.value))}
                className="w-full accent-[#0284C7]"
              />
            </div>

            {hasLoadedImage && (
              <button
                type="button"
                onClick={() => {
                  setZoom(1);
                  setOffsetX(0);
                  setOffsetY(0);
                }}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-600 dark:text-slate-300 hover:text-[#0284C7]"
              >
                <RefreshCw className="w-3 h-3" /> Setel Ulang Posisi Bingkai
              </button>
            )}
          </div>

          <div className="rounded-lg border border-sky-200 dark:border-sky-900/60 bg-sky-50/70 dark:bg-sky-950/30 p-2.5 flex items-start gap-2 text-[11px] text-slate-700 dark:text-slate-300">
            <Info className="w-3.5 h-3.5 text-[#0284C7] shrink-0 mt-0.5" />
            <span>
              Pemeriksaan batas bingkai pas-foto 3:4 &amp; keterbacaan visual dasar — penanggung jawab memastikan kesesuaian foto resmi organisasi secara manual.
            </span>
          </div>
        </div>

        {/* Column 2: Interactive 3:4 Crop Canvas */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 p-3.5 flex flex-col items-center space-y-2.5">
          <div className="w-full flex items-center justify-between text-xs">
            <span className="font-bold text-slate-900 dark:text-white">2. Kanvas Potongan 3:4</span>
            <span className="font-mono text-[10px] text-slate-500 tabular-nums">300×400 preview</span>
          </div>

          <div className="relative w-[225px] h-[300px] rounded-xl overflow-hidden border-2 border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-900 select-none">
            <canvas
              ref={canvasRef}
              data-testid="formal-photo-cropper-canvas"
              width={PREVIEW_W}
              height={PREVIEW_H}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
              className={`w-full h-full block ${hasLoadedImage ? 'cursor-grab active:cursor-grabbing' : ''}`}
            />

            {!hasLoadedImage && (
              <div className="absolute inset-0 flex flex-col items-center justify-center text-center p-4 pointer-events-none">
                <Camera className="w-8 h-8 text-slate-400 mb-2" />
                <p className="text-xs font-semibold text-slate-600 dark:text-slate-300">Belum ada foto dipilih</p>
                <p className="text-[11px] text-slate-400 mt-0.5">Klik Pilih Foto lalu seret gambar untuk menyesuaikan posisi.</p>
              </div>
            )}

            {showGrid && (
              <svg
                viewBox="0 0 300 400"
                aria-label="Panduan bingkai pas-foto 3:4"
                className="absolute inset-0 w-full h-full pointer-events-none"
              >
                {/* Rule of thirds & head/shoulder alignment box */}
                <line x1="150" y1="0" x2="150" y2="400" stroke="#0284C7" strokeOpacity="0.45" strokeDasharray="4 4" strokeWidth="1" />
                <line x1="0" y1="133" x2="300" y2="133" stroke="#0284C7" strokeOpacity="0.35" strokeDasharray="4 4" strokeWidth="1" />
                <ellipse cx="150" cy="145" rx="68" ry="88" fill="none" stroke="#0284C7" strokeOpacity="0.65" strokeWidth="1.5" strokeDasharray="5 4" />
                <path d="M52 395 C65 305 110 278 150 278 C190 278 235 305 248 395" fill="none" stroke="#0284C7" strokeOpacity="0.5" strokeWidth="1.5" strokeDasharray="5 4" />
              </svg>
            )}
          </div>

          <p className="text-[11px] text-slate-500 text-center">
            {hasLoadedImage ? 'Seret langsung pada kanvas atau gunakan slider di kiri.' : 'Rasio terkunci 3:4 (Portrait Standar).'}
          </p>
        </div>

        {/* Column 3: Public Card Live Preview */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 p-3.5 space-y-2.5">
          <div className="flex items-center justify-between text-xs">
            <span className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
              <Eye className="w-3.5 h-3.5 text-[#0284C7]" /> 3. Pratinjau Kartu Direktori
            </span>
          </div>

          <div className="max-w-[210px] mx-auto rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden shadow-xs">
            <div className="aspect-[3/4] w-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
              {previewCardImage ? (
                <img
                  src={previewCardImage}
                  alt={subjectName || 'Pratinjau pas-foto direktori publik'}
                  className="w-full h-full object-cover object-top"
                />
              ) : (
                <div className="w-full h-full flex items-center justify-center text-xs text-slate-400">
                  Belum Ada Foto
                </div>
              )}
            </div>
            <div className="p-3 space-y-0.5">
              <p className="text-xs font-bold text-slate-900 dark:text-white truncate">
                {subjectName?.trim() || 'Nama Pejabat / Pengurus'}
              </p>
              <p className="text-[11px] font-semibold text-[#0284C7] truncate">
                {subjectRoleTitle?.trim() || 'Jabatan Organisasi'}
              </p>
              {subjectProvince && (
                <p className="text-[10px] text-slate-500 truncate">{subjectProvince}</p>
              )}
            </div>
          </div>
        </div>
      </div>

      {luminanceWarning && (
        <div className="rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 px-3 py-2 flex items-center gap-2 text-xs text-amber-800 dark:text-amber-200">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{luminanceWarning}</span>
        </div>
      )}

      {uploadError && (
        <div className="rounded-xl border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/30 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
          {uploadError}
        </div>
      )}

      {uploadSuccess && (
        <div className="rounded-xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/30 px-3 py-2 flex items-center gap-2 text-xs font-semibold text-emerald-800 dark:text-emerald-300">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>
            Pas-foto resmi 3:4 ({uploadSuccess.width}×{uploadSuccess.height} px) berhasil tersimpan dan siap diajukan.
          </span>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-end gap-2">
        <button
          type="button"
          disabled={!hasLoadedImage || uploading || disabled}
          onClick={handleConfirmUpload}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#0B1F3A] hover:bg-[#112c50] dark:bg-[#0284C7] dark:hover:bg-[#0369A1] text-white text-xs font-semibold disabled:opacity-50"
        >
          <CheckCircle2 className="w-4 h-4" />
          {uploading ? 'Mengunggah Pas-Foto 3:4...' : 'Konfirmasi & Unggah Pas-Foto 3:4'}
        </button>
      </div>
    </div>
  );
}
