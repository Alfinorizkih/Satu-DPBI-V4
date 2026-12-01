import React, { useState } from 'react';
import { ArrowRight, Compass, Home, LogIn, MapPin, Moon, Sparkles, Sun } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { Modal } from '../ui/Primitives';

const PUBLIC_LINKS = [
  { label: 'Beranda', path: '/' },
  { label: 'Program', path: '/program' },
  { label: 'Wilayah', path: '/wilayah' },
  { label: 'Bantuan', path: '/bantuan' },
];

const MOBILE_TABS = [
  { label: 'Beranda', path: '/', icon: Home },
  { label: 'Program', path: '/program', icon: Sparkles },
  { label: 'Wilayah', path: '/wilayah', icon: MapPin },
  { label: 'Masuk', path: '/login', icon: LogIn },
];

export function PublicNavbar() {
  const { currentPath, navigate, theme, toggleTheme } = useAuth();

  const isActive = (path: string) => {
    if (path === '/') return currentPath === '/';
    return currentPath === path || currentPath.startsWith(`${path}/`);
  };

  return (
    <>
      <header className="sticky top-0 z-40 w-full px-3 sm:px-6 pt-2.5 pb-1 pointer-events-none no-print">
        <div className="pointer-events-auto max-w-6xl mx-auto rounded-full border border-slate-200/85 dark:border-slate-700/80 bg-white/90 dark:bg-slate-900/90 backdrop-blur-md shadow-[0_6px_24px_-8px_rgba(15,23,42,0.12)] px-4 sm:px-5 h-14 flex items-center justify-between gap-4">
          {/* Zone 1: Official Brand Logo */}
          <button
            type="button"
            onClick={() => navigate('/')}
            className="flex items-center gap-2.5 whitespace-nowrap shrink-0 text-left focus-visible:outline-2 focus-visible:outline-[#0EA5E9] rounded-full"
          >
            <img
              src="/assets/aistudio/icon-utama_7bb14cc7.png"
              alt="Logo Utama SATU DPBI"
              referrerPolicy="no-referrer"
              className="h-8 sm:h-9 w-auto object-contain rounded-lg bg-white px-1.5 py-0.5 border border-slate-200/80 shrink-0"
            />
            <span className="sr-only">SATU DPBI</span>
          </button>

          {/* Zone 2: Clean Desktop Pill Navigation (4 links) */}
          <nav aria-label="Navigasi Publik" className="hidden md:flex items-center gap-1">
            {PUBLIC_LINKS.map((link) => {
              const active = isActive(link.path);
              return (
                <button
                  key={link.path}
                  type="button"
                  onClick={() => navigate(link.path)}
                  aria-current={active ? 'page' : undefined}
                  className={`px-3.5 py-1.5 rounded-full text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? 'bg-sky-50 dark:bg-sky-950/70 text-[#0284C7] dark:text-[#38BDF8] font-semibold'
                      : 'text-slate-600 dark:text-slate-300 hover:text-[#0EA5E9] hover:bg-slate-100/70 dark:hover:bg-slate-800/70'
                  }`}
                >
                  {link.label}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: Theme Toggle + Login CTA */}
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={theme === 'light' ? 'Aktifkan mode gelap' : 'Aktifkan mode terang'}
              className="w-9 h-9 rounded-full border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:border-[#0EA5E9] inline-flex items-center justify-center transition-colors shrink-0"
            >
              {theme === 'light' ? <Moon className="w-4 h-4" /> : <Sun className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={() => navigate('/login')}
              className="motion-cta inline-flex items-center gap-1.5 px-4 py-2 min-h-[38px] rounded-full bg-[#0EA5E9] hover:bg-sky-600 text-white text-xs sm:text-sm font-semibold whitespace-nowrap shrink-0 shadow-xs"
            >
              <span>Masuk</span>
              <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>
      </header>

      {/* Mobile Floating Pill Bottom Navigation (<= 4 concise tabs) */}
      <nav
        aria-label="Navigasi Cepat Seluler"
        className="md:hidden fixed bottom-2.5 inset-x-3 z-40 pb-[env(safe-area-inset-bottom)] pointer-events-none no-print"
      >
        <div className="pointer-events-auto max-w-md mx-auto rounded-full bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border border-slate-200/90 dark:border-slate-700/80 shadow-[0_12px_30px_-8px_rgba(15,23,42,0.22)] px-2 py-1.5 grid grid-cols-4 gap-1">
          {MOBILE_TABS.map((tab) => {
            const Icon = tab.icon;
            const active = isActive(tab.path);
            return (
              <button
                key={tab.path}
                type="button"
                onClick={() => navigate(tab.path)}
                aria-current={active ? 'page' : undefined}
                className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 rounded-full text-[11px] font-semibold transition-all ${
                  active
                    ? 'text-white bg-[#0EA5E9] shadow-xs'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100/80 dark:hover:bg-slate-800/70'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span className="leading-tight truncate max-w-full px-1">{tab.label}</span>
              </button>
            );
          })}
        </div>
      </nav>
    </>
  );
}

export function PublicFooter({
  footerCopyright,
}: {
  footerCopyright?: { title: string; body: string } | null;
}) {
  const { navigate } = useAuth();
  const [privacyOpen, setPrivacyOpen] = useState(false);
  const currentYear = new Date().getFullYear();
  const orgTitle = footerCopyright?.title?.trim() || 'Duta Pelajar Berbudaya Indonesia (DPBI)';
  const orgSummary =
    footerCopyright?.body?.trim() ||
    'Sistem Administrasi Terpadu Duta Pelajar Berbudaya Indonesia — Berbudaya, Bergerak, Berdampak Untuk Negeri.';

  return (
    <>
      <footer className="border-t border-slate-200/90 dark:border-slate-800 bg-white/90 dark:bg-slate-950/90 pt-8 pb-24 md:pb-8 px-4 sm:px-6 text-sm text-slate-600 dark:text-slate-400 no-print">
        <div className="max-w-6xl mx-auto space-y-6">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-6">
            {/* Institutional Identity + Supported By Emblem */}
            <div className="flex flex-col sm:flex-row sm:items-center gap-4">
              <div className="flex items-center gap-3">
                <img
                  src="/assets/aistudio/icon-utama_7bb14cc7.png"
                  alt="Logo Utama SATU DPBI"
                  referrerPolicy="no-referrer"
                  className="h-10 w-auto object-contain rounded-xl bg-white px-2 py-1 border border-slate-200 dark:border-slate-700 shrink-0"
                />
                <img
                  src="/assets/aistudio/logotp_bf31c116.png"
                  alt="Lambang Duta Pelajar Berbudaya Indonesia"
                  referrerPolicy="no-referrer"
                  className="w-10 h-10 rounded-full object-contain bg-white p-0.5 border border-slate-200 dark:border-slate-700 shrink-0"
                />
              </div>
              <div className="space-y-0.5">
                <p className="font-display font-bold text-slate-900 dark:text-white text-sm">
                  SATU DPBI · {orgTitle}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md leading-relaxed">
                  {orgSummary}
                </p>
              </div>
            </div>

            {/* Clean Essential Links */}
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs font-medium text-slate-600 dark:text-slate-300">
              <button type="button" onClick={() => navigate('/tentang')} className="hover:text-[#0EA5E9] transition-colors">
                Tentang DPBI
              </button>
              <button type="button" onClick={() => navigate('/program')} className="hover:text-[#0EA5E9] transition-colors">
                Program
              </button>
              <button type="button" onClick={() => navigate('/wilayah')} className="hover:text-[#0EA5E9] transition-colors">
                Wilayah
              </button>
              <button type="button" onClick={() => navigate('/bantuan')} className="hover:text-[#0EA5E9] transition-colors">
                Bantuan
              </button>
              <button type="button" onClick={() => navigate('/privasi')} className="hover:text-[#0EA5E9] transition-colors">
                Privasi
              </button>
              <button type="button" onClick={() => navigate('/ketentuan')} className="hover:text-[#0EA5E9] transition-colors">
                Ketentuan
              </button>
              <a href="mailto:sekretariat@dpbi.or.id" className="text-[#0EA5E9] hover:underline">
                sekretariat@dpbi.or.id
              </a>
            </div>
          </div>

          <div className="pt-4 border-t border-slate-200/80 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
            <p>
              © {currentYear} {orgTitle} · SATU DPBI
            </p>
            <div className="flex items-center gap-4">
              <button
                type="button"
                onClick={() => setPrivacyOpen(true)}
                className="inline-flex items-center gap-1.5 hover:text-[#0EA5E9] transition-colors"
              >
                <Compass className="w-3.5 h-3.5 text-[#0EA5E9]" aria-hidden="true" />
                <span>Ringkasan Perlindungan Data</span>
              </button>
            </div>
          </div>
        </div>
      </footer>

      <Modal
        open={privacyOpen}
        onClose={() => setPrivacyOpen(false)}
        title="Ringkasan Perlindungan Data Pelajar"
      >
        <div className="space-y-3 text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
          <p>
            SATU DPBI menerapkan prinsip minimalisasi data dan pengendalian akses berbasis peran untuk melindungi data pribadi peserta didik dan pengurus.
          </p>
          <ul className="list-disc pl-5 space-y-1.5 text-xs sm:text-sm">
            <li>
              Halaman publik hanya menampilkan agregat wilayah, program resmi, dan pengumuman yang disetujui untuk publikasi.
            </li>
            <li>
              Dokumen identitas pelajar dan kontak wali tersimpan aman di ruang terautentikasi sesuai kewenangan peran.
            </li>
            <li>
              Alumni memperoleh masa unduh arsip pribadi selama 30 hari setelah masa tugas berakhir.
            </li>
          </ul>
          <div className="pt-2 flex justify-end">
            <button
              type="button"
              onClick={() => {
                setPrivacyOpen(false);
                navigate('/privasi');
              }}
              className="px-4 py-2 rounded-xl bg-[#0EA5E9] hover:bg-sky-600 text-white text-xs font-semibold"
            >
              Baca Kebijakan Lengkap
            </button>
          </div>
        </div>
      </Modal>
    </>
  );
}
