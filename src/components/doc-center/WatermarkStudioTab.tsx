import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Download, Eye, FileText, History, RefreshCw, ShieldCheck, Upload } from 'lucide-react';
import { apiGet, apiUrl } from '../../lib/api';
import { formatTanggalIndonesia } from '../../lib/rbac';
import type { OfficialDocumentRecord } from '../../lib/types';
import { Button, Card, EmptyState, Input, Select, Skeleton } from '../ui';

interface WatermarkConfig {
  horizontalAlign: 'center' | 'left' | 'right' | 'custom';
  verticalAlign: 'middle' | 'top' | 'bottom' | 'custom';
  xPercent: number;
  yPercent: number;
  scalePercent: number;
  opacity: number;
  rotationDeg: number;
  marginPt: number;
  pageSelection: 'all' | 'first' | 'custom';
  customPages: string;
  page: number;
}

interface WatermarkHistoryItem {
  id: string;
  sourceFileId: string;
  outputFileId: string;
  sourceName: string;
  outputName: string;
  pageSelection: string;
  config: Partial<WatermarkConfig>;
  createdByName: string;
  createdAt: string;
}

export function WatermarkStudioTab({
  documents,
  notify,
}: {
  documents: OfficialDocumentRecord[];
  notify: (msg: string, tone?: 'info' | 'success' | 'warning' | 'error') => void;
}) {
  const [sourceMode, setSourceMode] = useState<'upload' | 'archive'>('upload');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [selectedDocFileId, setSelectedDocFileId] = useState<string>('');
  const [config, setConfig] = useState<WatermarkConfig>({
    horizontalAlign: 'center',
    verticalAlign: 'middle',
    xPercent: 50,
    yPercent: 50,
    scalePercent: 42,
    opacity: 15,
    rotationDeg: -30,
    marginPt: 36,
    pageSelection: 'all',
    customPages: '1',
    page: 1,
  });

  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewPageCount, setPreviewPageCount] = useState<number>(1);
  const [previewFallbackMsg, setPreviewFallbackMsg] = useState<string | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);

  const [applying, setApplying] = useState(false);
  const [lastOutput, setLastOutput] = useState<{
    outputFileId: string;
    outputName: string;
    downloadUrl: string;
    watermarkedPages: number;
    pageCount: number;
  } | null>(null);

  const [history, setHistory] = useState<WatermarkHistoryItem[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(true);
  const prevPreviewUrlRef = useRef<string | null>(null);

  const getDocPdfId = (d: OfficialDocumentRecord): string => {
    if (d.finalFileId) return d.finalFileId;
    if (d.activeFileId && (!d.activeFileName || d.activeFileName.toLowerCase().endsWith('.pdf'))) {
      return d.activeFileId;
    }
    return '';
  };

  const archivePdfDocs = documents.filter((d) => Boolean(getDocPdfId(d)));

  useEffect(() => {
    if (!selectedDocFileId && archivePdfDocs.length > 0) {
      setSelectedDocFileId(getDocPdfId(archivePdfDocs[0]));
    }
  }, [archivePdfDocs.length]);

  useEffect(() => {
    return () => {
      if (prevPreviewUrlRef.current) {
        URL.revokeObjectURL(prevPreviewUrlRef.current);
      }
    };
  }, []);

  const loadHistory = useCallback(async () => {
    setLoadingHistory(true);
    try {
      const res = await apiGet<{ items: WatermarkHistoryItem[] }>('/api/watermark/pdf/history');
      setHistory(res.items || []);
    } catch {
      // silent if permission limited
    } finally {
      setLoadingHistory(false);
    }
  }, []);

  useEffect(() => {
    void loadHistory();
  }, [loadHistory]);

  const hasValidSource =
    (sourceMode === 'upload' && Boolean(selectedFile)) ||
    (sourceMode === 'archive' && Boolean(selectedDocFileId));

  const handleRenderPreview = async () => {
    if (!hasValidSource) {
      notify('Pilih atau unggah file PDF terlebih dahulu untuk pratinjau.', 'warning');
      return;
    }
    setLoadingPreview(true);
    setPreviewFallbackMsg(null);
    try {
      let res: Response;
      if (sourceMode === 'upload' && selectedFile) {
        const fd = new FormData();
        fd.append('file', selectedFile);
        fd.append('configJson', JSON.stringify(config));
        res = await fetch(apiUrl('/api/watermark/pdf/preview'), {
          method: 'POST',
          credentials: 'include',
          headers: { 'X-Requested-With': 'SATU-DPBI' },
          body: fd,
        });
      } else {
        res = await fetch(apiUrl('/api/watermark/pdf/preview'), {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            'X-Requested-With': 'SATU-DPBI',
          },
          body: JSON.stringify({ ...config, fileId: selectedDocFileId }),
        });
      }

      if (!res.ok) {
        const errJson = await res.json().catch(() => ({ error: 'Pratinjau tidak tersedia.' }));
        setPreviewFallbackMsg(
          errJson.error || 'Renderer pratinjau gambar tidak tersedia, namun watermark PDF tetap dapat diterapkan langsung.'
        );
        return;
      }

      const pagesHdr = Number(res.headers.get('X-PDF-Page-Count') || '1');
      if (Number.isFinite(pagesHdr) && pagesHdr > 0) setPreviewPageCount(pagesHdr);
      const blob = await res.blob();
      const nextUrl = URL.createObjectURL(blob);
      if (prevPreviewUrlRef.current) URL.revokeObjectURL(prevPreviewUrlRef.current);
      prevPreviewUrlRef.current = nextUrl;
      setPreviewUrl(nextUrl);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memuat pratinjau watermark.', 'error');
    } finally {
      setLoadingPreview(false);
    }
  };

  const handleApplyWatermark = async () => {
    if (!hasValidSource) {
      notify('Pilih atau unggah file PDF terlebih dahulu.', 'warning');
      return;
    }
    setApplying(true);
    try {
      let res: Response;
      if (sourceMode === 'upload' && selectedFile) {
        const fd = new FormData();
        fd.append('file', selectedFile);
        fd.append('configJson', JSON.stringify(config));
        res = await fetch(apiUrl('/api/watermark/pdf/apply'), {
          method: 'POST',
          credentials: 'include',
          headers: { 'X-Requested-With': 'SATU-DPBI' },
          body: fd,
        });
      } else {
        res = await fetch(apiUrl('/api/watermark/pdf/apply'), {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            'X-Requested-With': 'SATU-DPBI',
          },
          body: JSON.stringify({ ...config, fileId: selectedDocFileId }),
        });
      }

      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Gagal membubuhkan watermark pada PDF.');
      setLastOutput({
        outputFileId: json.outputFileId,
        outputName: json.outputName,
        downloadUrl: json.downloadUrl,
        watermarkedPages: json.watermarkedPages,
        pageCount: json.pageCount,
      });
      notify(
        `Watermark Logo Resmi DPBI berhasil diterapkan (${json.watermarkedPages} dari ${json.pageCount} halaman). File asli tetap terjaga.`,
        'success'
      );
      await loadHistory();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memproses PDF watermark.', 'error');
    } finally {
      setApplying(false);
    }
  };

  return (
    <div className="space-y-5 text-xs">
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* Controls Column */}
        <Card className="xl:col-span-6 p-5 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="font-display text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <ShieldCheck className="w-5 h-5 text-[#0284C7]" /> Studio Watermark PDF Logo Resmi DPBI
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                Menggunakan logo monokrom resmi DPBI tanpa teks tambahan. Berkas sumber asli tidak ditimpa (menyimpan file turunan baru).
              </p>
            </div>
            <img
              src="/assets/aistudio/logotp_bf31c116.png"
              alt="Logo Monokrom Resmi DPBI"
              className="w-10 h-10 object-contain grayscale opacity-80 shrink-0 rounded-lg border border-slate-200 dark:border-slate-700 p-1 bg-white"
            />
          </div>

          {/* Source Switcher */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 space-y-3 bg-slate-50/60 dark:bg-slate-900/40">
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setSourceMode('upload')}
                className={`px-3 py-1.5 rounded-lg font-semibold ${
                  sourceMode === 'upload'
                    ? 'bg-[#0284C7] text-white'
                    : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                }`}
              >
                Unggah PDF Baru
              </button>
              <button
                type="button"
                onClick={() => setSourceMode('archive')}
                className={`px-3 py-1.5 rounded-lg font-semibold ${
                  sourceMode === 'archive'
                    ? 'bg-[#0284C7] text-white'
                    : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                }`}
              >
                Pilih dari Arsip Dokumen ({archivePdfDocs.length})
              </button>
            </div>

            {sourceMode === 'upload' ? (
              <div className="space-y-2">
                <label className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 cursor-pointer hover:border-[#0284C7] font-semibold">
                  <Upload className="w-4 h-4 text-[#0284C7]" />
                  <span>{selectedFile ? selectedFile.name : 'Pilih Berkas PDF (Maks. 15 MB)'}</span>
                  <input
                    type="file"
                    accept="application/pdf,.pdf"
                    onChange={(e) => setSelectedFile(e.target.files?.[0] || null)}
                    className="sr-only"
                  />
                </label>
              </div>
            ) : (
              <Select
                label="Dokumen PDF di Arsip"
                value={selectedDocFileId}
                onChange={(e) => setSelectedDocFileId(e.target.value)}
              >
                {archivePdfDocs.length === 0 && <option value="">— Belum ada PDF di arsip —</option>}
                {archivePdfDocs.map((d) => (
                  <option key={d.id} value={getDocPdfId(d)}>
                    {d.documentNumber ? `${d.documentNumber} — ` : ''}
                    {d.title}
                  </option>
                ))}
              </Select>
            )}
          </div>

          {/* Position & Transform Sliders */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Select
              label="Perataan Horizontal"
              value={config.horizontalAlign}
              onChange={(e) =>
                setConfig({
                  ...config,
                  horizontalAlign: e.target.value as WatermarkConfig['horizontalAlign'],
                })
              }
            >
              <option value="center">Tengah (Center)</option>
              <option value="left">Kiri (Left)</option>
              <option value="right">Kanan (Right)</option>
              <option value="custom">Kustom (Persen X)</option>
            </Select>
            <Select
              label="Perataan Vertikal"
              value={config.verticalAlign}
              onChange={(e) =>
                setConfig({
                  ...config,
                  verticalAlign: e.target.value as WatermarkConfig['verticalAlign'],
                })
              }
            >
              <option value="middle">Tengah Halaman (Middle)</option>
              <option value="top">Atas (Top)</option>
              <option value="bottom">Bawah (Bottom)</option>
              <option value="custom">Kustom (Persen Y)</option>
            </Select>
          </div>

          {(config.horizontalAlign === 'custom' || config.verticalAlign === 'custom') && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold mb-1">Posisi X ({config.xPercent}%)</label>
                <input
                  type="range"
                  min={5}
                  max={95}
                  value={config.xPercent}
                  onChange={(e) => setConfig({ ...config, xPercent: Number(e.target.value) })}
                  className="w-full"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Posisi Y ({config.yPercent}%)</label>
                <input
                  type="range"
                  min={5}
                  max={95}
                  value={config.yPercent}
                  onChange={(e) => setConfig({ ...config, yPercent: Number(e.target.value) })}
                  className="w-full"
                />
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block font-semibold mb-1">Skala Logo ({config.scalePercent}%)</label>
              <input
                type="range"
                min={10}
                max={85}
                value={config.scalePercent}
                onChange={(e) => setConfig({ ...config, scalePercent: Number(e.target.value) })}
                className="w-full"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Opasitas ({config.opacity}%)</label>
              <input
                type="range"
                min={5}
                max={45}
                value={config.opacity}
                onChange={(e) => setConfig({ ...config, opacity: Number(e.target.value) })}
                className="w-full"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Rotasi ({config.rotationDeg}°)</label>
              <input
                type="range"
                min={-85}
                max={85}
                value={config.rotationDeg}
                onChange={(e) => setConfig({ ...config, rotationDeg: Number(e.target.value) })}
                className="w-full"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Select
              label="Target Halaman"
              value={config.pageSelection}
              onChange={(e) =>
                setConfig({
                  ...config,
                  pageSelection: e.target.value as WatermarkConfig['pageSelection'],
                })
              }
            >
              <option value="all">Semua Halaman</option>
              <option value="first">Halaman Pertama Saja</option>
              <option value="custom">Halaman Tertentu</option>
            </Select>
            {config.pageSelection === 'custom' && (
              <Input
                label="Nomor Halaman (mis. 1,3-5)"
                value={config.customPages}
                onChange={(e) => setConfig({ ...config, customPages: e.target.value })}
              />
            )}
            <Input
              label="Margin Aman (pt)"
              type="number"
              min={0}
              max={120}
              value={config.marginPt}
              onChange={(e) => setConfig({ ...config, marginPt: Math.max(0, Number(e.target.value) || 0) })}
            />
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
            <Button
              type="button"
              variant="outline"
              loading={loadingPreview}
              disabled={!hasValidSource}
              onClick={handleRenderPreview}
            >
              <Eye className="w-3.5 h-3.5" /> Pratinjau Halaman {config.page}
            </Button>
            <Button
              type="button"
              loading={applying}
              disabled={!hasValidSource}
              onClick={handleApplyWatermark}
            >
              <ShieldCheck className="w-3.5 h-3.5" /> Terapkan &amp; Simpan PDF Baru
            </Button>
          </div>

          {lastOutput && (
            <div className="rounded-xl border border-emerald-300 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30 p-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="font-bold text-emerald-900 dark:text-emerald-200">
                  Berhasil Disimpan: {lastOutput.outputName}
                </p>
                <p className="text-[11px] text-emerald-700 dark:text-emerald-300">
                  {lastOutput.watermarkedPages} dari {lastOutput.pageCount} halaman dibubuhi logo monokrom DPBI.
                </p>
              </div>
              <a
                href={apiUrl(lastOutput.downloadUrl)}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold"
              >
                <Download className="w-3.5 h-3.5" /> Unduh PDF Hasil
              </a>
            </div>
          )}
        </Card>

        {/* Live Preview Column */}
        <Card className="xl:col-span-6 p-5 space-y-3 bg-slate-50/70 dark:bg-slate-950/60">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
              <FileText className="w-4 h-4 text-[#0284C7]" /> Pratinjau Hasil Watermark Logo DPBI
            </span>
            <div className="flex items-center gap-2">
              <label className="text-[11px] text-slate-500">Halaman:</label>
              <input
                type="number"
                min={1}
                max={Math.max(1, previewPageCount)}
                value={config.page}
                onChange={(e) => setConfig({ ...config, page: Math.max(1, Number(e.target.value) || 1) })}
                className="w-14 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-center font-mono"
              />
              <Button size="sm" variant="outline" loading={loadingPreview} onClick={handleRenderPreview} disabled={!hasValidSource}>
                <RefreshCw className="w-3 h-3" />
              </Button>
            </div>
          </div>

          {previewFallbackMsg && (
            <div className="rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30 p-3 text-amber-900 dark:text-amber-200">
              {previewFallbackMsg}
            </div>
          )}

          {previewUrl ? (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white p-2 flex justify-center">
              <img
                src={previewUrl}
                alt={`Pratinjau halaman ${config.page} PDF berwatermark`}
                className="max-h-[540px] w-auto object-contain rounded-lg"
              />
            </div>
          ) : (
            <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 min-h-[340px] flex flex-col items-center justify-center p-6 text-center space-y-3 bg-white/80 dark:bg-slate-900/40">
              <img
                src="/assets/aistudio/logotp_bf31c116.png"
                alt="Logo DPBI Monokrom"
                className="w-24 h-24 object-contain grayscale"
                style={{
                  opacity: Math.max(0.08, Math.min(0.45, config.opacity / 100)),
                  transform: `rotate(${config.rotationDeg}deg) scale(${Math.max(0.5, config.scalePercent / 50)})`,
                }}
              />
              <p className="text-slate-500 max-w-sm">
                Pilih berkas PDF lalu klik <strong>Pratinjau Halaman</strong> untuk merender halaman asli beserta posisi logo monokrom DPBI.
              </p>
            </div>
          )}
        </Card>
      </div>

      {/* History */}
      <Card className="p-5 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-bold text-sm text-slate-900 dark:text-white flex items-center gap-2">
            <History className="w-4 h-4 text-[#0284C7]" /> Riwayat Pembubuhan Watermark PDF
          </h3>
          <Button size="sm" variant="outline" onClick={() => void loadHistory()}>
            <RefreshCw className="w-3.5 h-3.5" /> Muat Ulang
          </Button>
        </div>

        {loadingHistory ? (
          <Skeleton rows={3} />
        ) : history.length === 0 ? (
          <EmptyState title="Belum ada riwayat watermark" description="Berkas PDF yang diberi watermark akan tercatat di sini." />
        ) : (
          <div className="divide-y divide-slate-200/70 dark:divide-slate-800">
            {history.map((item) => (
              <div key={item.id} className="py-2.5 flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-semibold text-slate-900 dark:text-white truncate">{item.outputName}</p>
                  <p className="text-[11px] text-slate-500">
                    Sumber: {item.sourceName} · Halaman: {item.pageSelection} · Oleh {item.createdByName} ·{' '}
                    {formatTanggalIndonesia(item.createdAt, true)}
                  </p>
                </div>
                <a
                  href={apiUrl(`/api/files/${encodeURIComponent(item.outputFileId)}?download=1`)}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold text-[#0284C7] hover:border-[#0284C7]"
                >
                  <Download className="w-3.5 h-3.5" /> Unduh
                </a>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}
