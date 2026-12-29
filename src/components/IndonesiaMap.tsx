import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ChevronDown, Download, Maximize2, RotateCcw, Table2, ZoomIn, ZoomOut } from 'lucide-react';
import {
  computeCollectionBBox,
  computeFeatureSvgCenter,
  geometryToSvgPath,
  INDONESIA_BBOX,
  type GeoJsonCollection,
} from '../lib/geojson';
import type { ProvinceRecord, ProvinceStatus, RegencyRecord } from '../lib/types';
import { StatusIndicator } from './ui/Primitives';

interface ProvFeatureProps {
  id?: string;
  KODE_PROV?: string;
  PROVINSI?: string;
}

interface KabFeatureProps {
  KDPKAB?: string;
  KDPPUM?: string;
  WADMKK?: string;
  WADMPR?: string;
}

export interface MapCategoryColors {
  aktif?: string;
  dalam_pembinaan?: string;
  belum_terbentuk?: string;
}

const DEFAULT_COLORS = {
  aktif: '#0284C7',
  dalam_pengembangan: '#38BDF8',
  dalam_pembinaan: '#F59E0B',
  belum_terbentuk: '#CBD5E1',
  tidak_aktif: '#FCA5A5',
};

const HEX_COLOR_RE = /^#[0-9A-Fa-f]{6}$/;

function safeHex(val: string | undefined, fallback: string): string {
  if (!val) return fallback;
  const trimmed = val.trim();
  return HEX_COLOR_RE.test(trimmed) ? trimmed : fallback;
}

const SVG_BOUNDS = { width: 960, height: 390, padding: 14 };

export function IndonesiaMap({
  provinces,
  selectedCode,
  onSelect,
  drillProvinceCode,
  onChangeDrillProvince,
  regencies = [],
  selectedRegencyCode = null,
  onSelectRegency,
  compact = false,
  categoryColors,
}: {
  provinces: ProvinceRecord[];
  selectedCode: string | null;
  onSelect: (province: ProvinceRecord) => void;
  drillProvinceCode?: string | null;
  onChangeDrillProvince?: (code: string | null) => void;
  regencies?: RegencyRecord[];
  selectedRegencyCode?: string | null;
  onSelectRegency?: (regency: RegencyRecord) => void;
  compact?: boolean;
  categoryColors?: MapCategoryColors;
}) {
  const [provGeo, setProvGeo] = useState<GeoJsonCollection<ProvFeatureProps> | null>(null);
  const [geoError, setGeoError] = useState<string | null>(null);
  const [internalDrillCode, setInternalDrillCode] = useState<string | null>(null);
  const [kabGeo, setKabGeo] = useState<GeoJsonCollection<KabFeatureProps> | null>(null);
  const [kabLoading, setKabLoading] = useState(false);
  const [hoveredProvCode, setHoveredProvCode] = useState<string | null>(null);
  const [hoveredKabCode, setHoveredKabCode] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [showTable, setShowTable] = useState(false);
  const [remoteColors, setRemoteColors] = useState<MapCategoryColors | null>(null);
  const [exportOpen, setExportOpen] = useState(false);
  const [exporting, setExporting] = useState(false);
  const exportRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);

  const activeDrillCode = drillProvinceCode !== undefined ? drillProvinceCode : internalDrillCode;

  useEffect(() => {
    if (categoryColors) return;
    let active = true;
    fetch('/api/public/overview', { credentials: 'include' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (active && data?.mapCategoryColors) {
          setRemoteColors(data.mapCategoryColors as MapCategoryColors);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [categoryColors]);

  useEffect(() => {
    if (!exportOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (exportRef.current && !exportRef.current.contains(e.target as Node)) {
        setExportOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [exportOpen]);

  const resolvedColors = useMemo(() => {
    const src = categoryColors || remoteColors || {};
    return {
      aktif: safeHex(src.aktif, DEFAULT_COLORS.aktif),
      dalam_pengembangan: DEFAULT_COLORS.dalam_pengembangan,
      dalam_pembinaan: safeHex(src.dalam_pembinaan, DEFAULT_COLORS.dalam_pembinaan),
      belum_terbentuk: safeHex(src.belum_terbentuk, DEFAULT_COLORS.belum_terbentuk),
      tidak_aktif: DEFAULT_COLORS.tidak_aktif,
    };
  }, [categoryColors, remoteColors]);

  const setDrillCode = (code: string | null) => {
    setZoom(1);
    setHoveredKabCode(null);
    if (onChangeDrillProvince) {
      onChangeDrillProvince(code);
    } else {
      setInternalDrillCode(code);
    }
  };

  useEffect(() => {
    let active = true;
    fetch('/maps/indonesia-38-provinces.geojson')
      .then((res) => {
        if (!res.ok) throw new Error('Gagal memuat peta wilayah 38 provinsi.');
        return res.json() as Promise<GeoJsonCollection<ProvFeatureProps>>;
      })
      .then((data) => {
        if (active) {
          setProvGeo(data);
          setGeoError(null);
        }
      })
      .catch((err) => {
        if (active) setGeoError(err instanceof Error ? err.message : 'Gagal memuat peta.');
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!activeDrillCode) {
      setKabGeo(null);
      return;
    }
    let active = true;
    setKabLoading(true);
    fetch(`/maps/kabupaten/${activeDrillCode}.geojson`)
      .then((res) => {
        if (!res.ok) throw new Error('Batas kabupaten/kota untuk provinsi ini tidak tersedia.');
        return res.json() as Promise<GeoJsonCollection<KabFeatureProps>>;
      })
      .then((data) => {
        if (active) {
          setKabGeo(data);
          setKabLoading(false);
        }
      })
      .catch(() => {
        if (active) {
          setKabGeo(null);
          setKabLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, [activeDrillCode]);

  const provinceMap = useMemo(() => {
    const m = new Map<string, ProvinceRecord>();
    for (const p of provinces) m.set(p.code, p);
    return m;
  }, [provinces]);

  const regencyMap = useMemo(() => {
    const m = new Map<string, RegencyRecord>();
    for (const r of regencies) m.set(r.code, r);
    return m;
  }, [regencies]);

  const nationalPaths = useMemo(() => {
    if (!provGeo) return [];
    return provGeo.features.map((feat) => {
      const code = String(feat.properties.KODE_PROV || feat.properties.id || '').trim();
      const name = String(feat.properties.PROVINSI || code);
      const d = geometryToSvgPath(feat.geometry, INDONESIA_BBOX, SVG_BOUNDS);
      const [cx, cy] = computeFeatureSvgCenter(feat.geometry, INDONESIA_BBOX, SVG_BOUNDS);
      return { code, name, d, cx, cy };
    });
  }, [provGeo]);

  const kabPaths = useMemo(() => {
    if (!kabGeo || !kabGeo.features?.length) return [];
    const bbox = computeCollectionBBox(kabGeo.features);
    return kabGeo.features.map((feat) => {
      const code = String(feat.properties.KDPKAB || '').trim();
      const name = String(feat.properties.WADMKK || code);
      const d = geometryToSvgPath(feat.geometry, bbox, SVG_BOUNDS);
      const [cx, cy] = computeFeatureSvgCenter(feat.geometry, bbox, SVG_BOUNDS);
      return { code, name, d, cx, cy };
    });
  }, [kabGeo]);

  const activeProvince = (hoveredProvCode ? provinceMap.get(hoveredProvCode) : null) ||
    (selectedCode ? provinceMap.get(selectedCode) : null);

  const drillProvince = activeDrillCode ? provinceMap.get(activeDrillCode) : null;
  const activeRegency =
    (hoveredKabCode ? regencyMap.get(hoveredKabCode) : null) ||
    (selectedRegencyCode ? regencyMap.get(selectedRegencyCode) : null);

  const hoveredKabFeatureName = hoveredKabCode
    ? kabPaths.find((k) => k.code === hoveredKabCode)?.name
    : null;

  const getStatusFill = (status: ProvinceStatus): string => {
    return resolvedColors[status] || resolvedColors.belum_terbentuk;
  };

  const triggerBlobDownload = (blob: Blob, filename: string) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  };

  const buildStandaloneExportSvg = (): string => {
    const titleText = activeDrillCode && drillProvince
      ? `Peta Wilayah Kabupaten/Kota · Provinsi ${drillProvince.name}`
      : 'Peta Persebaran 38 Provinsi Duta Pelajar Berbudaya Indonesia';
    const wibTimestamp = new Date().toLocaleString('id-ID', {
      timeZone: 'Asia/Jakarta',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });

    const activeShapes = (activeDrillCode && kabPaths.length > 0 ? kabPaths : nationalPaths)
      .map((item) => {
        const st: ProvinceStatus =
          activeDrillCode && kabPaths.length > 0
            ? regencyMap.get(item.code)?.status ?? drillProvince?.status ?? 'belum_terbentuk'
            : provinceMap.get(item.code)?.status ?? 'belum_terbentuk';
        const isSel = activeDrillCode
          ? selectedRegencyCode === item.code
          : selectedCode === item.code;
        const fill = getStatusFill(st);
        const stroke = isSel ? '#0F172A' : '#FFFFFF';
        const sw = isSel ? 2 : 0.85;
        return `<path d="${item.d.replace(/"/g, '&quot;')}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}" />`;
      })
      .join('');

    const esc = (s: string) =>
      s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

    // Full 1600x840 framed SVG container preserving complete 960x390 map viewBox cleanly without clipping
    return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="840" viewBox="0 0 1600 840">
  <rect width="1600" height="840" fill="#FFFFFF" />
  <rect x="24" y="24" width="1552" height="792" rx="18" fill="#F8FAFC" stroke="#CBD5E1" stroke-width="2" />
  <rect x="24" y="24" width="1552" height="88" rx="18" fill="#0F172A" />
  <rect x="24" y="94" width="1552" height="18" fill="#0F172A" />
  <text x="56" y="64" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="24" font-weight="700" fill="#FFFFFF">${esc(titleText)}</text>
  <text x="56" y="92" font-family="DM Sans, Arial, sans-serif" font-size="14" fill="#94A3B8">SATU DPBI · Sistem Administrasi Terpadu Duta Pelajar Berbudaya Indonesia</text>
  <text x="1544" y="76" text-anchor="end" font-family="JetBrains Mono, monospace" font-size="13" fill="#38BDF8">Waktu Cetak: ${esc(wibTimestamp)} WIB</text>
  <g transform="translate(80, 140) scale(1.5)">
    ${activeShapes}
  </g>
  <line x1="56" y1="744" x2="1544" y2="744" stroke="#E2E8F0" stroke-width="1.5" />
  <g transform="translate(56, 766)" font-family="DM Sans, Arial, sans-serif" font-size="14" fill="#334155">
    <rect x="0" y="0" width="16" height="16" rx="4" fill="${resolvedColors.aktif}" />
    <text x="24" y="13" font-weight="600">Aktif</text>
    <rect x="100" y="0" width="16" height="16" rx="4" fill="${resolvedColors.dalam_pengembangan}" />
    <text x="124" y="13" font-weight="600">Dalam Pengembangan</text>
    <rect x="305" y="0" width="16" height="16" rx="4" fill="${resolvedColors.dalam_pembinaan}" />
    <text x="329" y="13" font-weight="600">Dalam Pembinaan</text>
    <rect x="495" y="0" width="16" height="16" rx="4" fill="${resolvedColors.belum_terbentuk}" />
    <text x="519" y="13" font-weight="600">Belum Terbentuk</text>
  </g>
  <text x="1544" y="779" text-anchor="end" font-family="DM Sans, Arial, sans-serif" font-size="13" fill="#64748B">Sumber Resmi: Portal Wilayah SATU DPBI</text>
</svg>`;
  };

  const handleExport = async (format: 'png' | 'jpg' | 'svg' | 'pdf') => {
    setExportOpen(false);
    if (nationalPaths.length === 0 && kabPaths.length === 0) return;
    setExporting(true);
    const stamp = new Date().toISOString().slice(0, 10);
    const baseName = activeDrillCode ? `peta-dpbi-${activeDrillCode}-${stamp}` : `peta-dpbi-indonesia-${stamp}`;
    try {
      const svgMarkup = buildStandaloneExportSvg();
      if (format === 'svg') {
        triggerBlobDownload(new Blob([svgMarkup], { type: 'image/svg+xml;charset=utf-8' }), `${baseName}.svg`);
        return;
      }

      const svgBlob = new Blob([svgMarkup], { type: 'image/svg+xml;charset=utf-8' });
      const svgUrl = URL.createObjectURL(svgBlob);
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Gagal merender kanvas peta.'));
        el.src = svgUrl;
      });
      URL.revokeObjectURL(svgUrl);

      const canvas = document.createElement('canvas');
      canvas.width = 1600;
      canvas.height = 840;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Konteks grafis browser tidak tersedia.');
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

      if (format === 'png' || format === 'jpg') {
        const mime = format === 'jpg' ? 'image/jpeg' : 'image/png';
        const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, mime, 0.95));
        if (blob) {
          triggerBlobDownload(blob, `${baseName}.${format}`);
        }
        return;
      }

      if (format === 'pdf') {
        const pngBlob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png', 1));
        if (!pngBlob) throw new Error('Gagal membuat gambar peta PDF.');
        const pngBytes = new Uint8Array(await pngBlob.arrayBuffer());
        const { PDFDocument } = await import('pdf-lib');
        const pdfDoc = await PDFDocument.create();
        const page = pdfDoc.addPage([842, 595]); // A4 landscape
        const embedded = await pdfDoc.embedPng(pngBytes);
        const margin = 24;
        const maxW = page.getWidth() - margin * 2;
        const maxH = page.getHeight() - margin * 2;
        const ratio = Math.min(maxW / embedded.width, maxH / embedded.height);
        const drawW = embedded.width * ratio;
        const drawH = embedded.height * ratio;
        page.drawImage(embedded, {
          x: (page.getWidth() - drawW) / 2,
          y: (page.getHeight() - drawH) / 2,
          width: drawW,
          height: drawH,
        });
        const pdfBytes = await pdfDoc.save();
        triggerBlobDownload(
          new Blob([pdfBytes as unknown as BlobPart], { type: 'application/pdf' }),
          `${baseName}.pdf`
        );
      }
    } catch {
      // ignore export abort
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="space-y-3">
      {/* Legend & Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex flex-wrap items-center gap-3.5 text-slate-600 dark:text-slate-300">
          <span className="inline-flex items-center gap-1.5">
            <span
              className="w-3 h-3 rounded-xs inline-block shrink-0 border border-black/10"
              style={{ backgroundColor: resolvedColors.aktif }}
            />
            Aktif
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span
              className="w-3 h-3 rounded-xs inline-block shrink-0 border border-black/10"
              style={{ backgroundColor: resolvedColors.dalam_pengembangan }}
            />
            Dalam Pengembangan
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span
              className="w-3 h-3 rounded-xs inline-block shrink-0 border border-black/10"
              style={{ backgroundColor: resolvedColors.dalam_pembinaan }}
            />
            Dalam Pembinaan
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span
              className="w-3 h-3 rounded-xs inline-block shrink-0 border border-black/10"
              style={{ backgroundColor: resolvedColors.belum_terbentuk }}
            />
            Belum Terbentuk
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {activeDrillCode ? (
            <button
              type="button"
              onClick={() => setDrillCode(null)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 font-semibold hover:border-[#0284C7] whitespace-nowrap shrink-0 cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" /> Kembali ke Peta Indonesia
            </button>
          ) : (
            selectedCode && (
              <button
                type="button"
                onClick={() => setDrillCode(selectedCode)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#0284C7] text-white font-semibold hover:bg-[#0369A1] whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Maximize2 className="w-3.5 h-3.5" /> Drilldown Kab/Kota
              </button>
            )
          )}
          <div className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 overflow-hidden">
            <button
              type="button"
              onClick={() => setZoom((z) => Math.max(1, Math.round((z - 0.35) * 100) / 100))}
              aria-label="Perkecil peta"
              className="p-1.5 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <span className="px-2 font-mono text-[11px] tabular-nums text-slate-600 dark:text-slate-300">
              {Math.round(zoom * 100)}%
            </span>
            <button
              type="button"
              onClick={() => setZoom((z) => Math.min(3.1, Math.round((z + 0.35) * 100) / 100))}
              aria-label="Perbesar peta"
              className="p-1.5 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
            {zoom > 1 && (
              <button
                type="button"
                onClick={() => setZoom(1)}
                aria-label="Reset zoom peta"
                className="p-1.5 border-l border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div ref={exportRef} className="relative">
            <button
              type="button"
              disabled={exporting || nationalPaths.length === 0}
              aria-expanded={exportOpen}
              onClick={() => setExportOpen((v) => !v)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 font-semibold hover:border-[#0284C7] whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
            >
              <Download className="w-3.5 h-3.5 text-[#0284C7]" />
              <span>{exporting ? 'Mengekspor...' : 'Ekspor Peta'}</span>
              <ChevronDown className="w-3 h-3" />
            </button>
            {exportOpen && (
              <div className="motion-dropdown-enter absolute right-0 top-[calc(100%+4px)] w-44 rounded-xl glass-overlay p-1.5 space-y-0.5 z-30">
                <button
                  type="button"
                  onClick={() => handleExport('png')}
                  className="w-full text-left px-3 py-1.5 rounded-lg text-xs font-semibold hover:bg-slate-100 dark:hover:bg-white/10 cursor-pointer"
                >
                  Unduh Gambar PNG
                </button>
                <button
                  type="button"
                  onClick={() => handleExport('jpg')}
                  className="w-full text-left px-3 py-1.5 rounded-lg text-xs font-semibold hover:bg-slate-100 dark:hover:bg-white/10 cursor-pointer"
                >
                  Unduh Gambar JPG
                </button>
                <button
                  type="button"
                  onClick={() => handleExport('svg')}
                  className="w-full text-left px-3 py-1.5 rounded-lg text-xs font-semibold hover:bg-slate-100 dark:hover:bg-white/10 cursor-pointer"
                >
                  Unduh Vektor SVG
                </button>
                <button
                  type="button"
                  onClick={() => handleExport('pdf')}
                  className="w-full text-left px-3 py-1.5 rounded-lg text-xs font-semibold hover:bg-slate-100 dark:hover:bg-white/10 cursor-pointer"
                >
                  Unduh Dokumen PDF
                </button>
              </div>
            )}
          </div>

          <button
            type="button"
            aria-expanded={showTable}
            onClick={() => setShowTable((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
              showTable
                ? 'bg-[#0284C7] border-[#0284C7] text-white'
                : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:border-[#0284C7]'
            }`}
          >
            <Table2 className="w-3.5 h-3.5" />
            {showTable ? 'Sembunyikan Tabel Wilayah' : 'Tabel Wilayah (Aksesibel)'}
          </button>
        </div>
      </div>

      {/* Interactive GeoJSON Canvas */}
      <div className="relative rounded-2xl border border-slate-900/[0.08] dark:border-white/[0.10] bg-[#F8FAFC] dark:bg-[#111318] p-3 overflow-hidden">
        {activeDrillCode && drillProvince && (
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2 mb-2 border-b border-slate-200/70 dark:border-slate-800 text-xs">
            <span className="font-semibold text-slate-900 dark:text-white">
              Peta Kabupaten/Kota · {drillProvince.name}
            </span>
            <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
              {kabPaths.length} wilayah administratif
            </span>
          </div>
        )}

        <div className="overflow-auto">
          {geoError ? (
            <div className="py-12 text-center text-xs text-rose-600 dark:text-rose-400">{geoError}</div>
          ) : !provGeo ? (
            <div className="py-12 text-center text-xs text-slate-500 dark:text-slate-400">
              Memuat poligon resmi 38 provinsi Indonesia...
            </div>
          ) : activeDrillCode && kabLoading ? (
            <div className="py-12 text-center text-xs text-slate-500 dark:text-slate-400">
              Memuat batas Kabupaten/Kota untuk {drillProvince?.name || activeDrillCode}...
            </div>
          ) : (
            <svg
              ref={svgRef}
              viewBox={`0 0 ${SVG_BOUNDS.width} ${SVG_BOUNDS.height}`}
              style={{ width: `${Math.round(zoom * 100)}%` }}
              className={`min-w-full h-auto ${compact ? 'max-h-[300px]' : 'max-h-[410px]'} select-none transition-all duration-150`}
              role="img"
              aria-label={
                activeDrillCode
                  ? `Peta Kabupaten dan Kota Provinsi ${drillProvince?.name || activeDrillCode}`
                  : 'Peta interaktif 38 provinsi Indonesia SATU DPBI'
              }
            >
              <line
                x1="0"
                y1={SVG_BOUNDS.height / 2}
                x2={SVG_BOUNDS.width}
                y2={SVG_BOUNDS.height / 2}
                className="stroke-sky-200/40 dark:stroke-slate-800/70"
                strokeDasharray="4 4"
              />
              <line
                x1={SVG_BOUNDS.width / 2}
                y1="0"
                x2={SVG_BOUNDS.width / 2}
                y2={SVG_BOUNDS.height}
                className="stroke-sky-200/40 dark:stroke-slate-800/70"
                strokeDasharray="4 4"
              />

              {activeDrillCode && kabPaths.length > 0
                ? kabPaths.map((kab) => {
                    const reg = regencyMap.get(kab.code);
                    const status: ProvinceStatus = reg?.status ?? drillProvince?.status ?? 'belum_terbentuk';
                    const isSelected = selectedRegencyCode === kab.code;
                    const isHovered = hoveredKabCode === kab.code;
                    return (
                      <g
                        key={kab.code || kab.name}
                        data-regency-code={kab.code}
                        className="cursor-pointer"
                        role="button"
                        tabIndex={0}
                        aria-label={`${kab.name}, status ${status.replace(/_/g, ' ')}`}
                        onMouseEnter={() => setHoveredKabCode(kab.code)}
                        onMouseLeave={() => setHoveredKabCode(null)}
                        onClick={() => {
                          if (reg && onSelectRegency) {
                            onSelectRegency(reg);
                          }
                        }}
                        onKeyDown={(e) => {
                          if ((e.key === 'Enter' || e.key === ' ') && reg && onSelectRegency) {
                            e.preventDefault();
                            onSelectRegency(reg);
                          }
                        }}
                      >
                        <path
                          d={kab.d}
                          strokeWidth={isSelected ? 2 : 0.9}
                          style={{
                            fill: getStatusFill(status),
                            opacity: isHovered ? 0.85 : 1,
                          }}
                          className={`transition-opacity duration-150 ${
                            isSelected
                              ? 'stroke-slate-950 dark:stroke-white'
                              : 'stroke-white dark:stroke-slate-900'
                          }`}
                        />
                      </g>
                    );
                  })
                : nationalPaths.map((prov) => {
                    const rec = provinceMap.get(prov.code);
                    const status: ProvinceStatus = rec?.status ?? 'belum_terbentuk';
                    const isSelected = selectedCode === prov.code;
                    const isHovered = hoveredProvCode === prov.code;
                    return (
                      <g
                        key={prov.code}
                        data-province-code={prov.code}
                        className="cursor-pointer"
                        role="button"
                        tabIndex={0}
                        aria-label={`Provinsi ${rec?.name || prov.name}, status ${status.replace(/_/g, ' ')}`}
                        onMouseEnter={() => setHoveredProvCode(prov.code)}
                        onMouseLeave={() => setHoveredProvCode(null)}
                        onClick={() => rec && onSelect(rec)}
                        onDoubleClick={() => {
                          if (rec) {
                            onSelect(rec);
                            setDrillCode(rec.code);
                          }
                        }}
                        onKeyDown={(e) => {
                          if ((e.key === 'Enter' || e.key === ' ') && rec) {
                            e.preventDefault();
                            onSelect(rec);
                          }
                        }}
                      >
                        <path
                          d={prov.d}
                          strokeWidth={isSelected ? 1.8 : 0.75}
                          style={{
                            fill: getStatusFill(status),
                            opacity: isHovered ? 0.85 : 1,
                          }}
                          className={`transition-opacity duration-150 ${
                            isSelected
                              ? 'stroke-slate-950 dark:stroke-white'
                              : 'stroke-white/90 dark:stroke-slate-900'
                          }`}
                        />
                      </g>
                    );
                  })}
            </svg>
          )}
        </div>

        {/* Live hover or selected summary strip */}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-200/70 dark:border-slate-800 text-xs">
          {activeDrillCode ? (
            activeRegency ? (
              <>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-slate-900 dark:text-white">{activeRegency.name}</span>
                  <span aria-hidden="true" className="text-slate-400">·</span>
                  <span className="font-mono text-slate-500 dark:text-slate-400">{activeRegency.code}</span>
                  <span aria-hidden="true" className="text-slate-400">·</span>
                  <StatusIndicator status={activeRegency.status} />
                </div>
                <div className="flex flex-wrap items-center gap-3 text-slate-600 dark:text-slate-300 tabular-nums">
                  <span>Koordinator: {activeRegency.coordinatorName || 'Belum ditetapkan'}</span>
                  <span aria-hidden="true">·</span>
                  <span>{activeRegency.domicileDutaCount ?? 0} Domisili</span>
                  <span aria-hidden="true">·</span>
                  <span>{activeRegency.assignmentDutaCount ?? 0} Penugasan</span>
                </div>
              </>
            ) : hoveredKabFeatureName ? (
              <p className="text-slate-700 dark:text-slate-200 font-medium">{hoveredKabFeatureName}</p>
            ) : (
              <p className="text-slate-500 dark:text-slate-400">
                Arahkan kursor atau klik Kabupaten/Kota di {drillProvince?.name || 'provinsi'} untuk melihat keterwakilan daerah.
              </p>
            )
          ) : activeProvince ? (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold text-slate-900 dark:text-white">{activeProvince.name}</span>
                <span aria-hidden="true" className="text-slate-400">·</span>
                <span className="text-slate-500 dark:text-slate-400">{activeProvince.island}</span>
                <span aria-hidden="true" className="text-slate-400">·</span>
                <StatusIndicator status={activeProvince.status} />
              </div>
              <div className="flex flex-wrap items-center gap-3 text-slate-600 dark:text-slate-300 tabular-nums">
                <span>
                  {activeProvince.activeRegencyCount ?? 0}/{activeProvince.regencyCount ?? 0} Kab/Kota aktif
                </span>
                <span aria-hidden="true">·</span>
                <span>{activeProvince.lklCount ?? 0} LKL</span>
                <span aria-hidden="true">·</span>
                <span>{activeProvince.proposalCount ?? 0} Proposal</span>
              </div>
            </>
          ) : (
            <p className="text-slate-500 dark:text-slate-400">
              Klik salah satu dari 38 provinsi untuk memeriksa detail wilayah atau klik dua kali untuk drilldown Kabupaten/Kota.
            </p>
          )}
        </div>

        {showTable && (
          <div className="mt-3 pt-3 border-t border-slate-200/80 dark:border-slate-800 overflow-x-auto max-h-72">
            {activeDrillCode ? (
              <table className="w-full text-left text-xs border-collapse" aria-label={`Daftar Kabupaten/Kota ${drillProvince?.name || ''}`}>
                <thead className="sticky top-0 bg-slate-100 dark:bg-slate-900 text-slate-600 dark:text-slate-300">
                  <tr>
                    <th className="py-2 px-2.5 font-semibold">Kabupaten / Kota</th>
                    <th className="py-2 px-2.5 font-semibold">Kode</th>
                    <th className="py-2 px-2.5 font-semibold">Status</th>
                    <th className="py-2 px-2.5 font-semibold text-right">Pilih</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800">
                  {regencies
                    .filter((r) => r.provinceCode === activeDrillCode)
                    .map((r) => (
                      <tr key={r.code} className={selectedRegencyCode === r.code ? 'bg-sky-50/70 dark:bg-sky-950/30' : ''}>
                        <td className="py-2 px-2.5 font-medium text-slate-900 dark:text-white">{r.name}</td>
                        <td className="py-2 px-2.5 font-mono text-slate-500">{r.code}</td>
                        <td className="py-2 px-2.5">
                          <StatusIndicator status={r.status} />
                        </td>
                        <td className="py-2 px-2.5 text-right">
                          {onSelectRegency && (
                            <button
                              type="button"
                              onClick={() => onSelectRegency(r)}
                              className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 hover:border-[#0284C7] font-semibold"
                            >
                              Detail
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            ) : (
              <table className="w-full text-left text-xs border-collapse" aria-label="Daftar 38 Provinsi Indonesia">
                <thead className="sticky top-0 bg-slate-100 dark:bg-slate-900 text-slate-600 dark:text-slate-300">
                  <tr>
                    <th className="py-2 px-2.5 font-semibold">Provinsi</th>
                    <th className="py-2 px-2.5 font-semibold">Kepulauan</th>
                    <th className="py-2 px-2.5 font-semibold">Status</th>
                    <th className="py-2 px-2.5 font-semibold text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800">
                  {provinces.map((p) => (
                    <tr key={p.code} className={selectedCode === p.code ? 'bg-sky-50/70 dark:bg-sky-950/30' : ''}>
                      <td className="py-2 px-2.5 font-medium text-slate-900 dark:text-white">{p.name}</td>
                      <td className="py-2 px-2.5 text-slate-500 dark:text-slate-400">{p.island}</td>
                      <td className="py-2 px-2.5">
                        <StatusIndicator status={p.status} />
                      </td>
                      <td className="py-2 px-2.5 text-right space-x-1.5 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => onSelect(p)}
                          className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 hover:border-[#0284C7] font-semibold"
                        >
                          Pilih
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            onSelect(p);
                            setDrillCode(p.code);
                          }}
                          className="px-2.5 py-1 rounded-lg bg-[#0284C7] text-white font-semibold"
                        >
                          Kab/Kota
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
