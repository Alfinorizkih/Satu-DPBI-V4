import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  ChevronDown,
  ChevronRight,
  Home,
  LogIn,
  Megaphone,
  Menu,
  Moon,
  ShieldCheck,
  Sun,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';

const PRIMARY_LINKS = [
  { label: 'Beranda', path: '/' },
  { label: 'Tentang', path: '/tentang' },
  { label: 'Direktori', path: '/direktori' },
  { label: 'Program', path: '/program' },
];

const PUBLIKASI_SUBLINKS = [
  { label: 'Berita Resmi', path: '/berita', desc: 'Warta kegiatan DPBI nasional dan daerah' },
  { label: 'Artikel Budaya', path: '/artikel', desc: 'Esai, gagasan, dan kajian literasi budaya' },
  { label: 'Opini Publik', path: '/opini', desc: 'Pandangan pelajar dan pembina daerah' },
  { label: 'Pustaka Dokumen', path: '/pustaka-dokumen', desc: 'Arsip pedoman dan rilis dokumen resmi' },
  { label: 'Pustaka SOP', path: '/pustaka-sop', desc: 'Standar operasional baku yang berlaku' },
  { label: 'Galeri Nusantara', path: '/galeri', desc: 'Dokumentasi visual kegiatan terkurasi' },
  { label: 'Formulir Publik', path: '/formulir', desc: 'Pendaftaran dan partisipasi kegiatan' },
];

const TRAILING_LINKS = [
  { label: 'Mitra', path: '/mitra' },
  { label: 'Verifikasi', path: '/verify' },
];

const ALL_MOBILE_LINKS = [
  ...PRIMARY_LINKS,
  ...PUBLIKASI_SUBLINKS.map((p) => ({ label: p.label, path: p.path })),
  ...TRAILING_LINKS,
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
  announcements,
}: {
  announcement?: PublicAnnouncementStrip | null;
  announcements?: PublicAnnouncementStrip[] | null;
}) {
  const { navigate } = useAuth();
  const items = (
    announcements && announcements.length > 0
      ? announcements
      : announcement
      ? [announcement]
      : []
  ).filter((item) => Boolean(item?.title?.trim()));

  if (items.length === 0) return null;

  const renderStripItem = (item: PublicAnnouncementStrip, idx: number, isClone = false) => {
    const content = (
      <>
        <span className="font-semibold text-[#B45309] dark:text-amber-300 uppercase tracking-wider text-[11px] shrink-0">
          {item.label || 'Pengumuman Resmi'}
        </span>
        <span aria-hidden="true" className="text-slate-300 dark:text-white/25">·</span>
        <span className="text-[#0F172A] dark:text-[#F8FAFC] font-medium whitespace-nowrap">
          {item.title}
        </span>
        {item.path && (
          <span className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-[#0284C7] dark:text-sky-400 whitespace-nowrap shrink-0">
            <span>Rincian</span>
            <ArrowRight className="w-3 h-3" aria-hidden="true" />
          </span>
        )}
      </>
    );

    return (
      <span
        key={`${isClone ? 'clone' : 'orig'}-${idx}-${item.title}`}
        className={`inline-flex items-center gap-2 shrink-0 ${isClone ? 'announcement-marquee-clone' : ''}`}
      >
        {item.path ? (
          <button
            type="button"
            tabIndex={isClone ? -1 : 0}
            onClick={() => navigate(item.path!)}
            className="inline-flex items-center gap-2 hover:underline cursor-pointer transition-colors text-left"
          >
            {content}
          </button>
        ) : (
          <span className="inline-flex items-center gap-2">{content}</span>
        )}
      </span>
    );
  };

  return (
    <div className="border-b border-slate-900/[0.08] dark:border-white/[0.10] bg-[#F8FAFC]/85 dark:bg-[#111318]/85 backdrop-blur-md">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-2 flex items-center gap-3 text-xs text-[#475569] dark:text-[#CBD5E1]">
        <span className="inline-flex items-center gap-1.5 shrink-0 font-bold text-[#B45309] dark:text-amber-300 text-[11px] uppercase tracking-wider">
          <Megaphone className="w-3.5 h-3.5 text-[#D97706] dark:text-amber-400 shrink-0" aria-hidden="true" />
          <span className="hidden sm:inline">Info Terkini</span>
        </span>
        <div
          className="announcement-marquee-viewport flex-1"
          role="region"
          aria-label="Pengumuman Resmi Berjalan"
        >
          <div className="announcement-marquee-track">
            {items.map((item, idx) => renderStripItem(item, idx, false))}
            <span aria-hidden="true" className="announcement-marquee-clone contents">
              {items.map((item, idx) => renderStripItem(item, idx, true))}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}

export function PublicNavbar() {
  const { currentPath, navigate, theme, toggleTheme, appVersion } = useAuth();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [pubDropdownOpen, setPubDropdownOpen] = useState(false);
  const [scrolledPastHero, setScrolledPastHero] = useState(false);
  const dropdownRef = useRef<HTMLDivElement | null>(null);

  const isLandingHome = currentPath === '/';

  useEffect(() => {
    const syncScroll = () => {
      setScrolledPastHero(window.scrollY >= 48);
    };
    syncScroll();
    window.addEventListener('scroll', syncScroll, { passive: true });
    return () => window.removeEventListener('scroll', syncScroll);
  }, [currentPath]);

  useEffect(() => {
    setPubDropdownOpen(false);
    setMobileMenuOpen(false);
  }, [currentPath]);

  useEffect(() => {
    if (!pubDropdownOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setPubDropdownOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPubDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [pubDropdownOpen]);

  const isActive = (path: string) => {
    if (path === '/') return currentPath === '/';
    return currentPath === path || currentPath.startsWith(`${path}/`);
  };

  const isPublikasiActive = PUBLIKASI_SUBLINKS.some((sub) => isActive(sub.path));

  return (
    <>
      <header
        className="sticky top-0 z-40 w-full glass-nav border-b text-[#0F172A] dark:text-[#F8FAFC] transition-all duration-200 no-print"
      >
        <div className="max-w-7xl mx-auto px-3 sm:px-6 h-16 flex items-center justify-between gap-2 sm:gap-4">
          {/* Zone 1: Institutional Identity */}
          <button
            type="button"
            onClick={() => navigate('/')}
            className="flex items-center gap-2.5 sm:gap-3 whitespace-nowrap shrink-0 text-left focus-visible:outline-2 focus-visible:outline-[#0284C7] rounded-lg cursor-pointer"
          >
            <span className="h-9 w-9 aspect-square rounded-lg bg-white p-1 border border-slate-900/10 dark:border-white/15 inline-flex items-center justify-center shrink-0 shadow-2xs">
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
              <span className="font-display text-sm font-extrabold tracking-tight text-[#0F172A] dark:text-[#F8FAFC]">
                SATU DPBI
              </span>
              <span className="hidden sm:inline text-[11px] font-medium text-[#64748B] dark:text-[#94A3B8]">
                Portal Terpadu v{appVersion || '5.0.0'}
              </span>
            </span>
          </button>

          {/* Zone 2: Clean Institutional Underline Navigation + Publikasi Dropdown (Desktop >= lg) */}
          <nav
            aria-label="Navigasi Publik"
            className="hidden lg:flex items-center h-full gap-1"
          >
            {PRIMARY_LINKS.map((link) => {
              const active = isActive(link.path);
              return (
                <button
                  key={link.path}
                  type="button"
                  onClick={() => navigate(link.path)}
                  aria-current={active ? 'page' : undefined}
                  className={`h-full px-3 inline-flex items-center border-b-2 text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'border-[#0284C7] dark:border-sky-400 text-[#0284C7] dark:text-[#F8FAFC]'
                      : 'border-transparent text-[#475569] dark:text-[#CBD5E1] hover:text-[#0F172A] dark:hover:text-white hover:border-slate-300 dark:hover:border-white/25'
                  }`}
                >
                  {link.label}
                </button>
              );
            })}

            <div ref={dropdownRef} className="relative h-full flex items-center">
              <button
                type="button"
                aria-expanded={pubDropdownOpen}
                aria-haspopup="menu"
                onClick={() => setPubDropdownOpen((v) => !v)}
                className={`h-full px-3 inline-flex items-center gap-1 border-b-2 text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  isPublikasiActive || pubDropdownOpen
                    ? 'border-[#0284C7] dark:border-sky-400 text-[#0284C7] dark:text-[#F8FAFC]'
                    : 'border-transparent text-[#475569] dark:text-[#CBD5E1] hover:text-[#0F172A] dark:hover:text-white hover:border-slate-300 dark:hover:border-white/25'
                }`}
              >
                <span>Publikasi</span>
                <ChevronDown
                  className={`w-3.5 h-3.5 transition-transform ${pubDropdownOpen ? 'rotate-180' : ''}`}
                  aria-hidden="true"
                />
              </button>

              {pubDropdownOpen && (
                <div
                  role="menu"
                  aria-label="Submenu Publikasi DPBI"
                  className="motion-dropdown-enter absolute left-0 top-[calc(100%+6px)] w-72 rounded-2xl glass-overlay p-2 space-y-1 z-50"
                >
                  {PUBLIKASI_SUBLINKS.map((sub) => {
                    const active = isActive(sub.path);
                    return (
                      <button
                        key={sub.path}
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setPubDropdownOpen(false);
                          navigate(sub.path);
                        }}
                        className={`w-full text-left px-3 py-2 rounded-xl transition-colors cursor-pointer ${
                          active
                            ? 'bg-sky-50 dark:bg-sky-950/60 text-[#0284C7] dark:text-sky-300'
                            : 'hover:bg-slate-900/[0.04] dark:hover:bg-white/[0.06] text-[#0F172A] dark:text-[#F8FAFC]'
                        }`}
                      >
                        <p className="text-xs font-bold leading-snug">{sub.label}</p>
                        <p className="text-[11px] text-[#64748B] dark:text-[#94A3B8] leading-snug mt-0.5">
                          {sub.desc}
                        </p>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {TRAILING_LINKS.map((link) => {
              const active = isActive(link.path);
              return (
                <button
                  key={link.path}
                  type="button"
                  onClick={() => navigate(link.path)}
                  aria-current={active ? 'page' : undefined}
                  className={`h-full px-3 inline-flex items-center border-b-2 text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'border-[#0284C7] dark:border-sky-400 text-[#0284C7] dark:text-[#F8FAFC]'
                      : 'border-transparent text-[#475569] dark:text-[#CBD5E1] hover:text-[#0F172A] dark:hover:text-white hover:border-slate-300 dark:hover:border-white/25'
                  }`}
                >
                  {link.label}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: Theme Toggle, Mobile/Tablet Drawer Trigger & Primary Portal Entry */}
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={theme === 'light' ? 'Aktifkan mode gelap' : 'Aktifkan mode terang'}
              title={theme === 'light' ? 'Mode Gelap' : 'Mode Terang'}
              className="w-9 h-9 sm:w-10 sm:h-10 rounded-lg border border-slate-900/12 dark:border-white/15 bg-white/80 dark:bg-white/[0.06] text-[#475569] dark:text-[#CBD5E1] hover:border-[#0284C7] hover:text-[#0284C7] dark:hover:bg-white/12 dark:hover:text-white inline-flex items-center justify-center transition-colors shrink-0 cursor-pointer"
            >
              {theme === 'light' ? <Moon className="w-4 h-4" /> : <Sun className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={() => navigate('/login')}
              className="motion-cta inline-flex items-center gap-1 sm:gap-1.5 px-2.5 sm:px-4 py-2 min-h-[38px] sm:min-h-[40px] rounded-lg bg-[#0284C7] hover:bg-[#0369A1] text-white text-xs sm:text-sm font-semibold whitespace-nowrap shrink-0 cursor-pointer shadow-xs"
            >
              <span className="sm:hidden">Masuk</span>
              <span className="hidden sm:inline">Masuk Portal</span>
              <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              aria-label={mobileMenuOpen ? 'Tutup menu navigasi' : 'Buka menu navigasi'}
              aria-expanded={mobileMenuOpen}
              className="lg:hidden w-9 h-9 sm:w-10 sm:h-10 rounded-lg border border-slate-900/12 dark:border-white/15 bg-white/80 dark:bg-white/[0.06] text-[#0F172A] dark:text-[#F8FAFC] hover:border-[#0284C7] inline-flex items-center justify-center transition-colors shrink-0 cursor-pointer"
            >
              {mobileMenuOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
            </button>
          </div>
        </div>

        {/* Tablet & Mobile Dropdown Glass Menu */}
        {mobileMenuOpen && (
          <nav
            aria-label="Menu Navigasi Seluler dan Tablet"
            className="lg:hidden border-t border-slate-900/[0.08] dark:border-white/[0.10] bg-white/95 dark:bg-[#111318]/95 backdrop-blur-xl px-4 py-3 max-h-[75vh] overflow-y-auto"
          >
            <div className="max-w-7xl mx-auto grid grid-cols-2 sm:grid-cols-4 gap-2">
              {ALL_MOBILE_LINKS.map((link) => {
                const active = isActive(link.path);
                return (
                  <button
                    key={link.path}
                    type="button"
                    onClick={() => {
                      setMobileMenuOpen(false);
                      navigate(link.path);
                    }}
                    className={`px-3 py-2.5 rounded-lg text-left text-xs font-semibold transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#0284C7] text-white'
                        : 'border border-slate-900/[0.08] dark:border-white/[0.10] bg-white/80 dark:bg-white/[0.05] text-[#0F172A] dark:text-[#F8FAFC] hover:border-[#0284C7]'
                    }`}
                  >
                    {link.label}
                  </button>
                );
              })}
            </div>
          </nav>
        )}
      </header>

      {/* Mobile & Tablet Dock Bottom Navigation (4 concise tabs, compact glass dock) */}
      <nav
        aria-label="Navigasi Cepat Seluler"
        className="lg:hidden fixed bottom-0 inset-x-0 z-40 pb-[env(safe-area-inset-bottom)] glass-nav border-t text-[#0F172A] dark:text-[#F8FAFC] no-print"
      >
        <div className="grid grid-cols-4">
          {MOBILE_TABS.map((tab) => {
            const Icon = tab.icon;
            const active = isActive(tab.path);
            return (
              <button
                key={tab.path}
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  navigate(tab.path);
                }}
                aria-current={active ? 'page' : undefined}
                className={`min-h-[52px] flex flex-col items-center justify-center gap-1 text-[11px] font-semibold border-t-2 transition-colors ${
                  active
                    ? 'border-[#0284C7] dark:border-sky-400 text-[#0284C7] dark:text-white bg-sky-50/70 dark:bg-white/[0.06]'
                    : 'border-transparent text-[#64748B] dark:text-[#94A3B8] hover:text-[#0F172A] dark:hover:text-white'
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
    <section className="relative bg-[#F8FAFC]/80 dark:bg-[#111318]/85 backdrop-blur-md border-b border-slate-900/[0.08] dark:border-white/[0.10] overflow-hidden">
      <AnnouncementBanner announcement={announcement} />

      <div
        className={`max-w-7xl mx-auto px-4 sm:px-6 ${
          compact ? 'pt-6 pb-6 sm:pt-8 sm:pb-7' : 'pt-8 pb-7 sm:pt-10 sm:pb-9'
        } space-y-5`}
      >
        {breadcrumbs && breadcrumbs.length > 0 && (
          <nav aria-label="Breadcrumb" className="flex flex-wrap items-center gap-1.5 text-xs text-[#64748B] dark:text-[#94A3B8]">
            {breadcrumbs.map((crumb, idx) => (
              <React.Fragment key={`${crumb.label}-${idx}`}>
                {idx > 0 && <ChevronRight className="w-3.5 h-3.5 text-slate-400 dark:text-white/30 shrink-0" aria-hidden="true" />}
                {crumb.path ? (
                  <button
                    type="button"
                    onClick={() => navigate(crumb.path!)}
                    className="hover:text-[#0284C7] dark:hover:text-sky-400 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    {crumb.label}
                  </button>
                ) : (
                  <span className="text-[#0F172A] dark:text-[#F8FAFC] font-semibold truncate">{crumb.label}</span>
                )}
              </React.Fragment>
            ))}
          </nav>
        )}

        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-5">
          <div className="space-y-2.5 max-w-3xl">
            {eyebrow && (
              <p className="text-xs font-bold uppercase tracking-[0.16em] text-[#0284C7] dark:text-sky-400">
                {eyebrow}
              </p>
            )}
            <h1 className="font-display text-2xl sm:text-3xl lg:text-[36px] font-extrabold tracking-tight text-[#0F172A] dark:text-[#F8FAFC] leading-[1.16] [text-wrap:balance]">
              {title}
            </h1>
            {subtitle && (
              <p className="text-xs sm:text-sm lg:text-base text-[#475569] dark:text-[#CBD5E1] leading-relaxed max-w-2xl">
                {subtitle}
              </p>
            )}
          </div>

          {rightSlot && <div className="flex flex-wrap items-center gap-2.5 shrink-0">{rightSlot}</div>}
        </div>

        {bottomSlot && <div className="pt-1">{bottomSlot}</div>}
      </div>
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
    <footer className="border-t border-slate-900/[0.08] dark:border-white/[0.10] bg-[#F8FAFC] dark:bg-[#111318] pt-10 pb-24 lg:pb-8 px-4 sm:px-6 text-xs text-[#475569] dark:text-[#94A3B8] no-print">
      <div className="max-w-7xl mx-auto space-y-8">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-8">
          <div className="md:col-span-5 space-y-3">
            <div className="flex items-center gap-2.5">
              <span className="h-8 w-8 aspect-square rounded-lg bg-white p-1 border border-slate-900/10 dark:border-white/15 inline-flex items-center justify-center shrink-0">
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
                <p className="font-display text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC]">SATU DPBI</p>
                <p className="text-[11px] text-[#64748B] dark:text-[#94A3B8]">
                  Sistem Administrasi Terpadu Duta Pelajar Berbudaya Indonesia
                </p>
              </div>
            </div>
            <p className="leading-relaxed text-[#475569] dark:text-[#94A3B8] max-w-md">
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
          <p className="font-mono">SATU DPBI v5.0.0</p>
        </div>
      </div>
    </footer>
  );
}
