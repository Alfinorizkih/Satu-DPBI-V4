import React from 'react';
import { ArrowRight, Home, LogIn, Moon, ShieldCheck, Sparkles, Sun } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';

const PUBLIC_LINKS = [
  { label: 'Beranda', path: '/' },
  { label: 'Berita', path: '/berita' },
  { label: 'Artikel', path: '/artikel' },
  { label: 'Galeri', path: '/galeri' },
  { label: 'Program', path: '/program' },
  { label: 'Dokumen', path: '/pustaka-dokumen' },
  { label: 'SOP', path: '/pustaka-sop' },
  { label: 'Verifikasi', path: '/verify' },
  { label: 'Mitra', path: '/mitra' },
];

const MOBILE_TABS = [
  { label: 'Beranda', path: '/', icon: Home },
  { label: 'Program', path: '/program', icon: Sparkles },
  { label: 'Verifikasi', path: '/verify', icon: ShieldCheck },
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
      <header className="sticky top-0 z-40 w-full bg-white/95 dark:bg-[#0B1120]/95 backdrop-blur-md border-b border-slate-200 dark:border-slate-800 no-print">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          {/* Zone 1: Institutional Identity */}
          <button
            type="button"
            onClick={() => navigate('/')}
            className="flex items-center gap-3 whitespace-nowrap shrink-0 text-left focus-visible:outline-2 focus-visible:outline-[#0284C7] rounded-lg cursor-pointer"
          >
            <span className="h-9 w-9 aspect-square rounded-lg bg-white p-1 border border-slate-200 inline-flex items-center justify-center shrink-0">
              <img
                src="/assets/optimized/icon-utama_7bb14cc7.webp"
                alt="Logo SATU DPBI"
                width={28}
                height={28}
                decoding="async"
                referrerPolicy="no-referrer"
                className="w-full h-full object-contain"
              />
            </span>
            <span className="hidden sm:flex flex-col leading-tight">
              <span className="font-display text-sm font-extrabold tracking-tight text-slate-900 dark:text-white">
                SATU DPBI
              </span>
              <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Portal Administrasi Terpadu
              </span>
            </span>
          </button>

          {/* Zone 2: Clean Institutional Underline Navigation */}
          <nav aria-label="Navigasi Publik" className="hidden md:flex items-center h-full gap-0.5 lg:gap-1 overflow-x-auto no-scrollbar">
            {PUBLIC_LINKS.map((link) => {
              const active = isActive(link.path);
              return (
                <button
                  key={link.path}
                  type="button"
                  onClick={() => navigate(link.path)}
                  aria-current={active ? 'page' : undefined}
                  className={`h-full px-2.5 lg:px-3 inline-flex items-center border-b-2 text-xs lg:text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'border-[#0284C7] text-[#0284C7] dark:border-sky-400 dark:text-sky-300'
                      : 'border-transparent text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:border-slate-300 dark:hover:border-slate-700'
                  }`}
                >
                  {link.label}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: Theme Toggle & Primary Portal Entry */}
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={theme === 'light' ? 'Aktifkan mode gelap' : 'Aktifkan mode terang'}
              className="w-11 h-11 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:border-[#0284C7] hover:text-[#0284C7] inline-flex items-center justify-center transition-colors shrink-0 cursor-pointer"
            >
              {theme === 'light' ? <Moon className="w-4 h-4" /> : <Sun className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={() => navigate('/login')}
              className="motion-cta inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] rounded-lg bg-[#0284C7] hover:bg-[#0369A1] text-white text-xs sm:text-sm font-semibold whitespace-nowrap shrink-0 cursor-pointer"
            >
              <span>Masuk Portal</span>
              <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>
      </header>

      {/* Mobile Dock Bottom Navigation (4 concise tabs, full-width hairline dock) */}
      <nav
        aria-label="Navigasi Cepat Seluler"
        className="md:hidden fixed bottom-0 inset-x-0 z-40 pb-[env(safe-area-inset-bottom)] bg-white/95 dark:bg-[#0B1120]/95 backdrop-blur-md border-t border-slate-200 dark:border-slate-800 no-print"
      >
        <div className="grid grid-cols-4">
          {MOBILE_TABS.map((tab) => {
            const Icon = tab.icon;
            const active = isActive(tab.path);
            return (
              <button
                key={tab.path}
                type="button"
                onClick={() => navigate(tab.path)}
                aria-current={active ? 'page' : undefined}
                className={`min-h-[54px] flex flex-col items-center justify-center gap-1 text-[11px] font-semibold border-t-2 transition-colors ${
                  active
                    ? 'border-[#0284C7] text-[#0284C7] dark:border-sky-400 dark:text-sky-300 bg-sky-50/50 dark:bg-sky-950/30'
                    : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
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
} = {}) {
  const { navigate } = useAuth();
  const currentYear = new Date().getFullYear();

  return (
    <footer className="border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] pt-10 pb-20 md:pb-8 px-4 sm:px-6 text-xs text-slate-600 dark:text-slate-400 no-print">
      <div className="max-w-7xl mx-auto space-y-8">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-8">
          <div className="md:col-span-5 space-y-3">
            <div className="flex items-center gap-2.5">
              <span className="h-8 w-8 aspect-square rounded-lg bg-white p-1 border border-slate-200 inline-flex items-center justify-center shrink-0">
                <img
                  src="/assets/optimized/icon-utama_7bb14cc7.webp"
                  alt="SATU DPBI"
                  width={24}
                  height={24}
                  loading="lazy"
                  decoding="async"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-contain"
                />
              </span>
              <div>
                <p className="font-display text-sm font-bold text-slate-900 dark:text-white">SATU DPBI</p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Sistem Administrasi Terpadu Duta Pelajar Berbudaya Indonesia
                </p>
              </div>
            </div>
            <p className="leading-relaxed text-slate-600 dark:text-slate-400 max-w-md">
              {footerCopyright?.body ||
                'Organisasi kepemimpinan pelajar independen di bawah naungan yayasan untuk penguatan literasi budaya Nusantara dan koordinasi wilayah di 38 provinsi.'}
            </p>
          </div>

          <div className="md:col-span-4 space-y-2.5">
            <p className="font-bold text-slate-900 dark:text-white uppercase tracking-wider text-[11px]">
              Layanan Portal Publik
            </p>
            <div className="grid grid-cols-2 gap-y-2 gap-x-4">
              <button type="button" onClick={() => navigate('/verify')} className="text-left hover:text-[#0284C7] cursor-pointer">
                Verifikasi Dokumen
              </button>
              <button type="button" onClick={() => navigate('/pustaka-dokumen')} className="text-left hover:text-[#0284C7] cursor-pointer">
                Pustaka Dokumen
              </button>
              <button type="button" onClick={() => navigate('/pustaka-sop')} className="text-left hover:text-[#0284C7] cursor-pointer">
                Pustaka SOP
              </button>
              <button type="button" onClick={() => navigate('/program')} className="text-left hover:text-[#0284C7] cursor-pointer">
                Program Unggulan
              </button>
              <button type="button" onClick={() => navigate('/wilayah')} className="text-left hover:text-[#0284C7] cursor-pointer">
                Direktori 38 Provinsi
              </button>
              <button type="button" onClick={() => navigate('/berita')} className="text-left hover:text-[#0284C7] cursor-pointer">
                Berita DPBI
              </button>
              <button type="button" onClick={() => navigate('/artikel')} className="text-left hover:text-[#0284C7] cursor-pointer">
                Artikel &amp; Opini
              </button>
              <button type="button" onClick={() => navigate('/galeri')} className="text-left hover:text-[#0284C7] cursor-pointer">
                Galeri Budaya Nusantara
              </button>
              <button type="button" onClick={() => navigate('/formulir')} className="text-left hover:text-[#0284C7] cursor-pointer">
                Formulir Kegiatan
              </button>
              <button type="button" onClick={() => navigate('/mitra')} className="text-left hover:text-[#0284C7] cursor-pointer">
                Portal Kemitraan
              </button>
              <button type="button" onClick={() => navigate('/tentang')} className="text-left hover:text-[#0284C7] cursor-pointer">
                Profil Organisasi
              </button>
              <button type="button" onClick={() => navigate('/bantuan')} className="text-left hover:text-[#0284C7] cursor-pointer">
                Pusat Bantuan
              </button>
              <button type="button" onClick={() => navigate('/aktivasi-undangan')} className="text-left hover:text-[#0284C7] cursor-pointer">
                Aktivasi Akun
              </button>
            </div>
          </div>

          <div className="md:col-span-3 space-y-2.5">
            <p className="font-bold text-slate-900 dark:text-white uppercase tracking-wider text-[11px]">
              Tata Kelola &amp; Privasi
            </p>
            <div className="flex flex-col gap-2">
              <button type="button" onClick={() => navigate('/privasi')} className="text-left hover:text-[#0284C7] cursor-pointer">
                Kebijakan Privasi Data Pelajar
              </button>
              <button type="button" onClick={() => navigate('/ketentuan')} className="text-left hover:text-[#0284C7] cursor-pointer">
                Ketentuan &amp; Status Organisasi
              </button>
              <button type="button" onClick={() => navigate('/login')} className="text-left font-semibold text-[#0284C7] hover:underline cursor-pointer">
                Masuk Portal Internal
              </button>
            </div>
          </div>
        </div>

        <div className="pt-6 border-t border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
          <p>
            © {currentYear} Duta Pelajar Berbudaya Indonesia. Satu Sistem, Satu Data, Satu Koordinasi.
          </p>
          <p className="font-mono">SATU DPBI v4.11.0</p>
        </div>
      </div>
    </footer>
  );
}
