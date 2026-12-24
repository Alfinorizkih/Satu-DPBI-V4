import React from 'react';
import { ArrowRight, ChevronRight, Home, LogIn, Megaphone, Moon, ShieldCheck, Sun, Users } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';

const PUBLIC_LINKS = [
  { label: 'Beranda', path: '/' },
  { label: 'Direktori', path: '/direktori' },
  { label: 'Program', path: '/program' },
  { label: 'Berita', path: '/berita' },
  { label: 'Mitra', path: '/mitra' },
  { label: 'Dokumen', path: '/pustaka-dokumen' },
  { label: 'Verifikasi', path: '/verify' },
];

const MOBILE_TABS = [
  { label: 'Beranda', path: '/', icon: Home },
  { label: 'Direktori', path: '/direktori', icon: Users },
  { label: 'Verifikasi', path: '/verify', icon: ShieldCheck },
  { label: 'Masuk', path: '/login', icon: LogIn },
];

export interface PublicAnnouncementStrip {
  label?: string;
  title: string;
  path?: string;
}

export function AnnouncementBanner({
  announcement,
}: {
  announcement?: PublicAnnouncementStrip | null;
}) {
  const { navigate } = useAuth();
  if (!announcement || !announcement.title?.trim()) return null;

  return (
    <div className="border-b border-white/[0.08] bg-white/[0.05] backdrop-blur-md">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-sky-100">
        <div className="flex items-center gap-2.5 min-w-0">
          <Megaphone className="w-3.5 h-3.5 text-amber-300 shrink-0" aria-hidden="true" />
          <span className="font-semibold text-amber-300 uppercase tracking-wider text-[11px] shrink-0">
            {announcement.label || 'Pengumuman Resmi'}
          </span>
          <span aria-hidden="true" className="text-white/30">·</span>
          <span className="truncate text-white/95 font-medium">{announcement.title}</span>
        </div>
        {announcement.path && (
          <button
            type="button"
            onClick={() => navigate(announcement.path!)}
            className="inline-flex items-center gap-1 text-[11px] font-semibold text-sky-300 hover:text-white whitespace-nowrap shrink-0 cursor-pointer transition-colors"
          >
            <span>Lihat Rincian</span>
            <ArrowRight className="w-3 h-3" aria-hidden="true" />
          </button>
        )}
      </div>
    </div>
  );
}

export function PublicNavbar() {
  const { currentPath, navigate, theme, toggleTheme } = useAuth();

  const isActive = (path: string) => {
    if (path === '/') return currentPath === '/';
    return currentPath === path || currentPath.startsWith(`${path}/`);
  };

  return (
    <>
      <header className="sticky top-0 z-40 w-full bg-[#071224]/92 backdrop-blur-xl text-white border-b border-white/[0.08] no-print">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          {/* Zone 1: Institutional Identity */}
          <button
            type="button"
            onClick={() => navigate('/')}
            className="flex items-center gap-3 whitespace-nowrap shrink-0 text-left focus-visible:outline-2 focus-visible:outline-sky-400 rounded-lg cursor-pointer"
          >
            <span className="h-9 w-9 aspect-square rounded-lg bg-white/95 p-1 border border-white/25 inline-flex items-center justify-center shrink-0">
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
            <span className="flex flex-col leading-tight">
              <span className="font-display text-sm font-extrabold tracking-tight text-white">
                SATU DPBI
              </span>
              <span className="hidden sm:inline text-[11px] font-medium text-sky-200/80">
                Portal Terpadu DPBI
              </span>
            </span>
          </button>

          {/* Zone 2: Clean Institutional Underline Navigation */}
          <nav
            aria-label="Navigasi Publik"
            className="hidden md:flex items-center h-full gap-1 lg:gap-1.5 overflow-x-auto no-scrollbar"
          >
            {PUBLIC_LINKS.map((link) => {
              const active = isActive(link.path);
              return (
                <button
                  key={link.path}
                  type="button"
                  onClick={() => navigate(link.path)}
                  aria-current={active ? 'page' : undefined}
                  className={`h-full px-2.5 lg:px-3.5 inline-flex items-center border-b-2 text-xs lg:text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'border-sky-400 text-white'
                      : 'border-transparent text-slate-300 hover:text-white hover:border-white/30'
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
              className="w-10 h-10 rounded-lg border border-white/15 bg-white/[0.06] text-slate-200 hover:bg-white/15 hover:text-white inline-flex items-center justify-center transition-colors shrink-0 cursor-pointer"
            >
              {theme === 'light' ? <Moon className="w-4 h-4" /> : <Sun className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={() => navigate('/login')}
              className="motion-cta inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] rounded-lg bg-[#0284C7] hover:bg-[#0EA5E9] text-white text-xs sm:text-sm font-semibold whitespace-nowrap shrink-0 cursor-pointer shadow-xs"
            >
              <span>Masuk Portal</span>
              <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>
      </header>

      {/* Mobile Dock Bottom Navigation (4 concise tabs, compact dock) */}
      <nav
        aria-label="Navigasi Cepat Seluler"
        className="md:hidden fixed bottom-0 inset-x-0 z-40 pb-[env(safe-area-inset-bottom)] bg-[#071224]/95 backdrop-blur-xl text-white border-t border-white/10 no-print"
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
                className={`min-h-[52px] flex flex-col items-center justify-center gap-1 text-[11px] font-semibold border-t-2 transition-colors ${
                  active
                    ? 'border-sky-400 text-white bg-white/[0.06]'
                    : 'border-transparent text-slate-300 hover:text-white'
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

export interface PublicPageBannerProps {
  eyebrow?: string;
  title: string;
  subtitle?: string;
  breadcrumbs?: Array<{ label: string; path?: string }>;
  rightSlot?: React.ReactNode;
  bottomSlot?: React.ReactNode;
  announcement?: PublicAnnouncementStrip | null;
  compact?: boolean;
}

export function PublicPageBanner({
  eyebrow,
  title,
  subtitle,
  breadcrumbs,
  rightSlot,
  bottomSlot,
  announcement,
  compact = false,
}: PublicPageBannerProps) {
  const { navigate } = useAuth();

  return (
    <section className="dpbi-header-canvas overflow-hidden">
      <AnnouncementBanner announcement={announcement} />

      <div
        className={`max-w-7xl mx-auto px-4 sm:px-6 ${
          compact ? 'pt-6 pb-3 sm:pt-8 sm:pb-4' : 'pt-8 pb-4 sm:pt-11 sm:pb-6'
        } space-y-5`}
      >
        {breadcrumbs && breadcrumbs.length > 0 && (
          <nav aria-label="Breadcrumb" className="flex flex-wrap items-center gap-1.5 text-xs text-sky-200/80">
            {breadcrumbs.map((crumb, idx) => (
              <React.Fragment key={`${crumb.label}-${idx}`}>
                {idx > 0 && <ChevronRight className="w-3.5 h-3.5 text-white/30 shrink-0" aria-hidden="true" />}
                {crumb.path ? (
                  <button
                    type="button"
                    onClick={() => navigate(crumb.path!)}
                    className="hover:text-white transition-colors cursor-pointer whitespace-nowrap"
                  >
                    {crumb.label}
                  </button>
                ) : (
                  <span className="text-white font-semibold truncate">{crumb.label}</span>
                )}
              </React.Fragment>
            ))}
          </nav>
        )}

        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-5">
          <div className="space-y-2.5 max-w-3xl">
            {eyebrow && (
              <p className="text-xs font-bold uppercase tracking-[0.16em] text-amber-300">
                {eyebrow}
              </p>
            )}
            <h1 className="font-display text-2xl sm:text-3xl lg:text-[36px] font-extrabold tracking-tight text-white leading-[1.16] [text-wrap:balance]">
              {title}
            </h1>
            {subtitle && (
              <p className="text-xs sm:text-sm lg:text-base text-slate-200/90 leading-relaxed max-w-2xl">
                {subtitle}
              </p>
            )}
          </div>

          {rightSlot && <div className="flex flex-wrap items-center gap-2.5 shrink-0">{rightSlot}</div>}
        </div>

        {bottomSlot && <div className="pt-1">{bottomSlot}</div>}
      </div>

      {/* Seamless atmospheric fade into light/dark body surface */}
      <div className="dpbi-header-fade" aria-hidden="true" />
    </section>
  );
}

export function PublicHeader(props: PublicPageBannerProps) {
  return (
    <>
      <PublicNavbar />
      <PublicPageBanner {...props} />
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
              Direktori &amp; Layanan Publik
            </p>
            <div className="grid grid-cols-2 gap-y-2 gap-x-4">
              <button type="button" onClick={() => navigate('/direktori')} className="text-left hover:text-[#0284C7] cursor-pointer">
                Direktori Nasional &amp; Wilayah
              </button>
              <button type="button" onClick={() => navigate('/tentang')} className="text-left hover:text-[#0284C7] cursor-pointer">
                Tentang &amp; Tata Kelola
              </button>
              <button type="button" onClick={() => navigate('/mitra')} className="text-left hover:text-[#0284C7] cursor-pointer">
                Mitra &amp; Komunitas
              </button>
              <button type="button" onClick={() => navigate('/program')} className="text-left hover:text-[#0284C7] cursor-pointer">
                Program Unggulan
              </button>
              <button type="button" onClick={() => navigate('/wilayah')} className="text-left hover:text-[#0284C7] cursor-pointer">
                Peta 38 Provinsi
              </button>
              <button type="button" onClick={() => navigate('/verify')} className="text-left hover:text-[#0284C7] cursor-pointer">
                Verifikasi Dokumen
              </button>
              <button type="button" onClick={() => navigate('/pustaka-dokumen')} className="text-left hover:text-[#0284C7] cursor-pointer">
                Pustaka Dokumen
              </button>
              <button type="button" onClick={() => navigate('/pustaka-sop')} className="text-left hover:text-[#0284C7] cursor-pointer">
                Pustaka SOP
              </button>
              <button type="button" onClick={() => navigate('/berita')} className="text-left hover:text-[#0284C7] cursor-pointer">
                Berita Resmi DPBI
              </button>
              <button type="button" onClick={() => navigate('/artikel')} className="text-left hover:text-[#0284C7] cursor-pointer">
                Artikel &amp; Opini
              </button>
              <button type="button" onClick={() => navigate('/galeri')} className="text-left hover:text-[#0284C7] cursor-pointer">
                Galeri Nusantara
              </button>
              <button type="button" onClick={() => navigate('/formulir')} className="text-left hover:text-[#0284C7] cursor-pointer">
                Formulir Kegiatan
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
          <p className="font-mono">SATU DPBI v4.12.0</p>
        </div>
      </div>
    </footer>
  );
}
