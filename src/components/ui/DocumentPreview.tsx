import React, { useRef, useState } from 'react';
import { Download, FileText, FileUp } from 'lucide-react';
import { apiUploadFile, apiUrl } from '../../lib/api';
import { compressImageFile } from '../../lib/imageCompress';

function formatBytesShort(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function FileDropzone({
  label,
  accept,
  moduleName,
  uploadedFileName,
  onUploaded,
  onUploadStateChange,
}: {
  label: string;
  accept: string;
  moduleName: string;
  uploadedFileName?: string | null;
  onUploaded: (res: { fileId: string; fileName: string; sizeBytes: number }) => void;
  onUploadStateChange?: (status: 'idle' | 'uploading' | 'success' | 'error') => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [uploadStatus, setUploadStatus] = useState<'idle' | 'uploading' | 'success' | 'error'>('idle');
  const [error, setError] = useState<string | null>(null);
  const [compressionNote, setCompressionNote] = useState<string | null>(null);

  const uploading = uploadStatus === 'uploading';
  const effectiveStatus = uploading
    ? 'mengunggah'
    : error
    ? 'gagal'
    : uploadedFileName
    ? 'berhasil'
    : 'menunggu';

  const handleFile = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    setCompressionNote(null);
    setUploadStatus('uploading');
    onUploadStateChange?.('uploading');
    try {
      const { file: readyFile, compressed, originalSize, finalSize } = await compressImageFile(file);
      if (compressed) {
        setCompressionNote(`Gambar dioptimalkan: ${formatBytesShort(originalSize)} -> ${formatBytesShort(finalSize)}`);
      }
      const res = await apiUploadFile(readyFile, moduleName);
      setUploadStatus('success');
      onUploadStateChange?.('success');
      onUploaded(res);
    } catch (err) {
      setUploadStatus('error');
      onUploadStateChange?.('error');
      setError(err instanceof Error ? err.message : 'Gagal mengunggah berkas.');
    }
  };

  return (
    <div>
      <div className="flex items-center justify-between gap-2 mb-1.5">
        <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">{label}</label>
        <span
          className={`text-[10px] font-semibold uppercase tracking-wide px-1.5 py-0.5 rounded border ${
            effectiveStatus === 'berhasil'
              ? 'border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300'
              : effectiveStatus === 'mengunggah'
              ? 'border-sky-200 dark:border-sky-800 bg-sky-50 dark:bg-sky-950/50 text-[#0284C7] dark:text-sky-300'
              : effectiveStatus === 'gagal'
              ? 'border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300'
              : 'border-slate-200 dark:border-slate-700 bg-slate-100/70 dark:bg-white/[0.04] text-slate-500 dark:text-slate-400'
          }`}
        >
          Status: {effectiveStatus}
        </span>
      </div>
      <div
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          handleFile(e.dataTransfer.files?.[0]);
        }}
        className={`flex items-center justify-between gap-3 rounded-xl border border-dashed px-4 py-3 transition-colors ${
          error
            ? 'border-rose-400 dark:border-rose-700 bg-rose-50/40 dark:bg-rose-950/20'
            : uploadedFileName
            ? 'border-emerald-300 dark:border-emerald-800 bg-emerald-50/30 dark:bg-emerald-950/15'
            : 'border-slate-300 dark:border-slate-700 bg-slate-50/70 dark:bg-white/[0.03]'
        }`}
      >
        <div className="flex items-center gap-3 min-w-0">
          <FileUp className={`w-5 h-5 shrink-0 ${error ? 'text-rose-600' : 'text-[#0284C7]'}`} />
          <div className="min-w-0">
            <p className="text-xs font-medium text-slate-800 dark:text-slate-200 truncate">
              {uploading ? 'Mengunggah & memverifikasi berkas ke server...' : uploadedFileName || 'Tarik & lepas berkas ke sini, atau pilih file'}
            </p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              {compressionNote || 'Validasi signature MIME & kompresi foto otomatis · Maksimal 15 MB'}
            </p>
          </div>
        </div>
        <input
          ref={inputRef}
          type="file"
          accept={accept}
          className="hidden"
          onChange={(e) => {
            handleFile(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
        <button
          type="button"
          disabled={uploading}
          onClick={() => inputRef.current?.click()}
          className="motion-cta cursor-pointer disabled:opacity-60 px-3 py-1.5 rounded-lg bg-white dark:bg-white/[0.08] border border-slate-200 dark:border-white/[0.12] text-xs font-semibold text-slate-700 dark:text-slate-200 hover:border-[#0284C7] shrink-0"
        >
          {uploading ? 'Mengunggah...' : uploadedFileName ? 'Ganti File' : 'Pilih File'}
        </button>
      </div>
      {error && <p className="text-xs text-rose-600 dark:text-rose-400 mt-1">{error}</p>}
    </div>
  );
}

export const FileUploader = FileDropzone;

export function DocumentPreview({
  fileId,
  fileName,
  heightClass = 'h-72',
}: {
  fileId: string;
  fileName?: string | null;
  heightClass?: string;
}) {
  const previewHref = apiUrl(`/api/files/${fileId}/preview`);
  const downloadHref = apiUrl(`/api/files/${fileId}/download`);
  const isImage = /\.(png|jpe?g|webp)$/i.test(fileName || '');

  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden bg-slate-50 dark:bg-slate-950/60">
      <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs">
        <span className="inline-flex items-center gap-1.5 font-medium text-slate-700 dark:text-slate-200 truncate">
          <FileText className="w-3.5 h-3.5 text-[#0284C7] shrink-0" />
          <span className="truncate">{fileName || 'Pratinjau Dokumen'}</span>
        </span>
        <a
          href={downloadHref}
          className="inline-flex items-center gap-1 text-[#0284C7] font-semibold hover:underline shrink-0"
        >
          <Download className="w-3.5 h-3.5" /> Unduh
        </a>
      </div>
      {isImage ? (
        <div className="p-3 flex justify-center">
          <img
            src={previewHref}
            alt={fileName || 'Pratinjau Gambar'}
            className={`max-w-full ${heightClass} object-contain rounded-lg`}
          />
        </div>
      ) : (
        <iframe
          title={`Pratinjau ${fileName || 'Dokumen PDF'}`}
          src={previewHref}
          className={`w-full ${heightClass} bg-white`}
        />
      )}
    </div>
  );
}
