import React, { useEffect, useState } from 'react';
import { ArrowRight, Clock, Command, Search, Star, X } from 'lucide-react';
import { apiGet } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import type { ModuleCode } from '../lib/types';
import { useAccessibleOverlay } from './ui/Overlay';

const QUICK_ROUTES: { label: string; path: string; module?: ModuleCode }[] = [
  { label: 'Beranda Saya (Ruang Kerja Pribadi)', path: '/beranda', module: 'dashboard' },
  { label: 'Buka Dashboard & Command Center', path: '/dashboard', module: 'dashboard' },
  { label: 'Analitik Dampak Nasional (KPI 38 Provinsi)', path: '/analitik', module: 'dashboard' },
  { label: 'Aktivitas Saya', path: '/aktivitas-saya', module: 'dashboard' },
  { label: 'Tugas Saya (Fokus Pribadi)', path: '/tugas-saya', module: 'tugas' },
  { label: 'Data Personalia & Profil Duta', path: '/personalia', module: 'personalia' },
  { label: 'Impor Excel Personel Massal', path: '/personalia/import', module: 'personalia' },
  { label: 'Peta & War Room 38 Provinsi', path: '/wilayah', module: 'wilayah' },
  { label: 'Manajemen Batch & Angkatan', path: '/angkatan', module: 'angkatan' },
  { label: 'Direktori & Akses Alumni', path: '/alumni', module: 'arsip' },
  { label: 'Program Unggulan Nasional DPBI', path: '/program', module: 'program' },
  { label: 'Persuratan & Disposisi Digital', path: '/persuratan', module: 'persuratan' },
  { label: 'Pusat Persetujuan Nasional (Approval Queue)', path: '/persetujuan', module: 'persetujuan' },
  { label: 'Pengajuan & Persetujuan Proposal', path: '/proposal', module: 'proposal' },
  { label: 'Laporan Kegiatan Lapangan (LKL)', path: '/laporan-kegiatan', module: 'lkl' },
  { label: 'Laporan Koordinator Wilayah', path: '/laporan-koordinator', module: 'laporan_koordinator' },
  { label: 'Task Management Center', path: '/tugas', module: 'tugas' },
  { label: 'Pusat Dokumen Resmi & TTE Internal', path: '/pusat-dokumen', module: 'dokumen' },
  { label: 'Digital Document Center & SOP', path: '/dokumen', module: 'dokumen' },
  { label: 'Studio Konten & Publikasi (Berita & Artikel)', path: '/studio-konten' },
  { label: 'Kalender Editorial Berita & Artikel', path: '/kalendar-editorial' },
  { label: 'Pustaka Media & Aset Privat', path: '/pustaka-media' },
  { label: 'Analitik Konten & Formulir', path: '/analitik-konten' },
  { label: 'Formulir Digital & Distribusi', path: '/formulir-builder' },
  { label: 'Galeri Nusantara & Watermark Studio', path: '/galeri-admin' },
  { label: 'Tata Kelola Portal Kemitraan', path: '/mitra-kelola' },
  { label: 'Pengumuman Resmi', path: '/pengumuman', module: 'pengumuman' },
  { label: 'Ruang Obrolan Organisasi', path: '/obrolan' },
  { label: 'Pusat Email & Pengiriman Massal', path: '/email', module: 'email' },
  { label: 'Kalender Organisasi', path: '/kalender', module: 'kalender' },
  { label: 'Arsip Organisasi & Ekspor', path: '/arsip', module: 'arsip' },
  { label: 'Perlindungan Peserta & Pengaduan', path: '/perlindungan', module: 'perlindungan' },
  { label: 'Pusat Otomatisasi & Scheduler WIB', path: '/otomatisasi', module: 'sistem' },
  { label: 'Sampah & Aksi Massal Terfilter', path: '/sampah', module: 'sistem' },
  { label: 'Audit Log Keamanan', path: '/audit-log', module: 'sistem' },
  { label: 'Status & Kesehatan Sistem', path: '/status-sistem', module: 'sistem' },
  { label: 'Audit Kesiapan Peluncuran (Go-Live)', path: '/kesiapan-peluncuran', module: 'sistem' },
  { label: 'Perangkat & Sesi Aktif', path: '/pengaturan/sesi', module: 'pengaturan' },
  { label: 'Hak Akses & Peran (RBAC)', path: '/pengaturan/hak-akses', module: 'pengaturan' },
  { label: 'Pengaturan & Keamanan Akun', path: '/pengaturan', module: 'pengaturan' },
  { label: 'Pusat Bantuan Internal', path: '/bantuan' },
  { label: 'Pusat Kendala & Laporan Error', path: '/kendala' },
];

export function CommandPalette({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const { navigate, can, recentlyViewed, preferences, toggleFavoritePath } = useAuth();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<{ type: string; title: string; subtitle: string; path: string }[]>([]);
  const [searching, setSearching] = useState(false);

  useEffect(() => {
    if (!open) {
      setQuery('');
      setResults([]);
      return;
    }
    if (!query.trim()) {
      setResults([]);
      return;
    }
    const timer = setTimeout(async () => {
      setSearching(true);
      try {
        const res = await apiGet<{
          results: { category?: string; type?: string; title: string; subtitle: string; path: string }[];
        }>(`/api/search?q=${encodeURIComponent(query.trim())}`);
        setResults(
          (res.results || []).map((r) => ({
            type: r.category || r.type || 'Data',
            title: r.title,
            subtitle: r.subtitle,
            path: r.path,
          }))
        );
      } catch {
        setResults([]);
      } finally {
        setSearching(false);
      }
    }, 220);
    return () => clearTimeout(timer);
  }, [query, open]);

  const { containerRef, requestClose } = useAccessibleOverlay({
    open,
    onClose,
  });

  if (!open) return null;

  const filteredRoutes = QUICK_ROUTES.filter(
    (r) =>
      (!r.module || can(r.module, 'view')) &&
      (!query.trim() || r.label.toLowerCase().includes(query.toLowerCase()))
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-[6vh] sm:pt-[10vh] px-3 sm:px-4 bg-black/55 backdrop-blur-sm overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-label="Pencarian Global dan Command Palette"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) requestClose();
      }}
    >
      <div
        ref={containerRef}
        tabIndex={-1}
        className="w-full max-w-xl max-h-[85dvh] flex flex-col rounded-2xl bg-white/95 dark:bg-[#111318]/95 backdrop-blur-xl border border-slate-900/[0.08] dark:border-white/[0.10] shadow-2xl overflow-hidden outline-none"
      >
        <div className="flex items-center gap-3 px-4 py-2.5 border-b border-slate-900/[0.08] dark:border-white/[0.08] shrink-0">
          <Search className="w-4 h-4 text-slate-400 shrink-0" />
          <input
            autoFocus
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Cari personel, nomor referensi DPBI, provinsi, proposal, dokumen, atau menu..."
            className="w-full min-h-[40px] bg-transparent text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none"
          />
          <button
            type="button"
            onClick={requestClose}
            aria-label="Tutup Command Palette"
            className="min-w-[44px] min-h-[44px] -mr-2 inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="max-h-96 overflow-y-auto p-3 space-y-4">
          {searching && <p className="text-xs text-slate-500 px-2">Mencari di database terpadu...</p>}

          {!query.trim() && recentlyViewed.length > 0 && (
            <div>
              <p className="px-2 text-[11px] font-semibold text-slate-500 dark:text-slate-400 mb-1.5">
                Terakhir Dibuka
              </p>
              <div className="space-y-1">
                {recentlyViewed.slice(0, 4).map((item) => (
                  <button
                    key={item.path}
                    type="button"
                    onClick={() => {
                      navigate(item.path);
                      onClose();
                    }}
                    className="w-full flex items-center justify-between gap-3 px-3 py-2 rounded-xl text-left hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                  >
                    <span className="inline-flex items-center gap-2 text-sm text-slate-700 dark:text-slate-200 truncate">
                      <Clock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <span className="truncate">{item.title}</span>
                    </span>
                    <span className="font-mono text-[11px] text-slate-400 shrink-0">{item.path}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {results.length > 0 && (
            <div>
              <p className="px-2 text-[11px] font-semibold text-slate-500 dark:text-slate-400 mb-1.5">
                Hasil Data Terkait
              </p>
              <div className="space-y-1">
                {results.map((item, idx) => (
                  <button
                    key={`${item.path}-${idx}`}
                    type="button"
                    onClick={() => {
                      navigate(item.path);
                      onClose();
                    }}
                    className="w-full flex items-center justify-between gap-3 px-3 py-2 rounded-xl text-left hover:bg-sky-50 dark:hover:bg-slate-800 transition-colors"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-slate-900 dark:text-white truncate">{item.title}</p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                        {item.type} · {item.subtitle}
                      </p>
                    </div>
                    <ArrowRight className="w-4 h-4 text-slate-400 shrink-0" />
                  </button>
                ))}
              </div>
            </div>
          )}

          <div>
            <p className="px-2 text-[11px] font-semibold text-slate-500 dark:text-slate-400 mb-1.5">
              Navigasi Cepat
            </p>
            <div className="space-y-1">
              {filteredRoutes.map((route) => {
                const isFav = preferences.favoritePaths.includes(route.path);
                return (
                  <div key={route.path} className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        navigate(route.path);
                        onClose();
                      }}
                      className="flex-1 min-w-0 flex items-center justify-between gap-3 px-3 py-2 rounded-xl text-left hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                    >
                      <span className="text-sm text-slate-700 dark:text-slate-200 truncate">{route.label}</span>
                      <span className="font-mono text-[11px] text-slate-400 shrink-0">{route.path}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => toggleFavoritePath(route.path)}
                      aria-label={isFav ? `Hapus ${route.label} dari favorit` : `Sematkan ${route.label} ke favorit`}
                      className="p-2 rounded-xl text-slate-400 hover:text-amber-500 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
                    >
                      <Star className={`w-3.5 h-3.5 ${isFav ? 'text-amber-500 fill-amber-500' : ''}`} />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        <div className="flex items-center justify-between px-4 py-2.5 bg-[#F8FAFC]/80 dark:bg-white/[0.04] border-t border-slate-900/[0.08] dark:border-white/[0.08] text-[11px] text-slate-500 dark:text-[#94A3B8]">
          <span className="inline-flex items-center gap-1.5">
            <Command className="w-3.5 h-3.5" /> Hasil pencarian mengikuti izin role Anda
          </span>
          <span>ESC untuk tutup</span>
        </div>
      </div>
    </div>
  );
}
