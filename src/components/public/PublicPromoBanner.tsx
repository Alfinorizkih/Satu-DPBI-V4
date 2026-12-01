import React, { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { ChevronLeft, ChevronRight, ExternalLink, Pause, Play } from 'lucide-react';
import {
  filterActivePublicBanners,
  resolveBannerHref,
  type PublicBannerRecord,
} from '../../lib/banners';
import { DPBI_EASE } from '../ui/MotionPrimitives';

interface PublicPromoBannerProps {
  banners: PublicBannerRecord[];
  onNavigate: (path: string) => void;
}

export function PublicPromoBanner({ banners, onNavigate }: PublicPromoBannerProps) {
  const activeBanners = useMemo(() => filterActivePublicBanners(banners), [banners]);
  const [activeIndex, setActiveIndex] = useState(0);
  const [direction, setDirection] = useState(1);
  const [hoverPaused, setHoverPaused] = useState(false);
  const [userPaused, setUserPaused] = useState(false);
  const [brokenIds, setBrokenIds] = useState<Record<string, boolean>>({});
  const shouldReduceMotion = useReducedMotion();

  useEffect(() => {
    if (activeIndex >= activeBanners.length) {
      setActiveIndex(0);
    }
  }, [activeBanners.length, activeIndex]);

  useEffect(() => {
    if (activeBanners.length <= 1 || hoverPaused || userPaused || shouldReduceMotion) return;
    const timer = window.setInterval(() => {
      setDirection(1);
      setActiveIndex((prev) => (prev + 1) % activeBanners.length);
    }, 6500);
    return () => window.clearInterval(timer);
  }, [activeBanners.length, hoverPaused, userPaused, shouldReduceMotion]);

  if (activeBanners.length === 0) {
    return null;
  }

  const current = activeBanners[activeIndex] || activeBanners[0];
  const resolvedLink = resolveBannerHref(current.linkType, current.linkTarget);
  const isBroken = Boolean(brokenIds[current.id]);

  const bannerMedia = isBroken ? (
    <div className="w-full h-full bg-gradient-to-r from-[#0284C7] via-[#0EA5E9] to-[#38BDF8] text-white px-6 sm:px-10 flex items-center justify-between gap-4">
      <div className="min-w-0">
        <p className="text-xs font-bold uppercase tracking-[0.14em] text-sky-100">
          SATU DPBI · Informasi Resmi
        </p>
        <p className="font-display text-base sm:text-xl lg:text-2xl font-bold truncate mt-0.5">
          {current.internalTitle}
        </p>
        <p className="text-xs sm:text-sm text-sky-50/95 truncate">{current.altText}</p>
      </div>
      {resolvedLink && (
        <span className="hidden sm:inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-white text-[#0369A1] text-xs font-bold shrink-0">
          Buka Tautan
          {resolvedLink.external && <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />}
        </span>
      )}
    </div>
  ) : (
    <picture className="block w-full h-full">
      {current.mobileImageUrl && (
        <source media="(max-width: 639px)" srcSet={current.mobileImageUrl} />
      )}
      <img
        src={current.desktopImageUrl}
        alt={current.altText || current.internalTitle}
        referrerPolicy="no-referrer"
        onError={() => setBrokenIds((prev) => ({ ...prev, [current.id]: true }))}
        className="w-full h-full object-cover"
      />
    </picture>
  );

  const aspectClass = current.mobileImageUrl ? 'aspect-[16/6] sm:aspect-[4/1]' : 'aspect-[4/1]';

  const slideContent = resolvedLink ? (
    resolvedLink.external ? (
      <a
        href={resolvedLink.href}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={current.altText || current.internalTitle}
        className="block w-full h-full focus-visible:outline-2 focus-visible:outline-[#0EA5E9]"
      >
        {bannerMedia}
      </a>
    ) : (
      <button
        type="button"
        onClick={() => onNavigate(resolvedLink.href)}
        aria-label={current.altText || current.internalTitle}
        className="block w-full h-full text-left cursor-pointer focus-visible:outline-2 focus-visible:outline-[#0EA5E9]"
      >
        {bannerMedia}
      </button>
    )
  ) : (
    <div className="w-full h-full">{bannerMedia}</div>
  );

  return (
    <section
      aria-label="Informasi dan Pengumuman Visual Utama"
      className="max-w-6xl mx-auto px-4 sm:px-6 pt-3 sm:pt-5"
      onMouseEnter={() => setHoverPaused(true)}
      onMouseLeave={() => setHoverPaused(false)}
      onFocus={() => setHoverPaused(true)}
      onBlur={() => setHoverPaused(false)}
    >
      <div
        className={`relative w-full ${aspectClass} rounded-2xl overflow-hidden border border-slate-200/90 dark:border-slate-800 bg-sky-50 dark:bg-slate-900 shadow-xs group`}
      >
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={current.id}
            initial={shouldReduceMotion ? { opacity: 1 } : { opacity: 0, x: direction * 20 }}
            animate={{ opacity: 1, x: 0 }}
            exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, x: direction * -20 }}
            transition={{ duration: 0.24, ease: DPBI_EASE }}
            className="w-full h-full"
          >
            {slideContent}
          </motion.div>
        </AnimatePresence>

        {activeBanners.length > 1 && (
          <>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setDirection(-1);
                setActiveIndex((prev) => (prev - 1 + activeBanners.length) % activeBanners.length);
              }}
              aria-label="Banner sebelumnya"
              className="motion-cta absolute left-2.5 top-1/2 -translate-y-1/2 w-8 h-8 sm:w-9 sm:h-9 rounded-full bg-slate-900/55 hover:bg-slate-900/80 text-white inline-flex items-center justify-center opacity-85 sm:opacity-0 sm:group-hover:opacity-100 focus-visible:opacity-100 transition-opacity"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setDirection(1);
                setActiveIndex((prev) => (prev + 1) % activeBanners.length);
              }}
              aria-label="Banner berikutnya"
              className="motion-cta absolute right-2.5 top-1/2 -translate-y-1/2 w-8 h-8 sm:w-9 sm:h-9 rounded-full bg-slate-900/55 hover:bg-slate-900/80 text-white inline-flex items-center justify-center opacity-85 sm:opacity-0 sm:group-hover:opacity-100 focus-visible:opacity-100 transition-opacity"
            >
              <ChevronRight className="w-4 h-4" />
            </button>

            <div className="absolute bottom-2.5 left-1/2 -translate-x-1/2 flex items-center gap-2 px-3 py-1 rounded-full bg-slate-900/50 backdrop-blur-xs">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setUserPaused((p) => !p);
                }}
                aria-label={userPaused ? 'Putar putar otomatis banner' : 'Jeda putar otomatis banner'}
                className="text-white/85 hover:text-white inline-flex items-center justify-center"
              >
                {userPaused ? <Play className="w-3 h-3" /> : <Pause className="w-3 h-3" />}
              </button>
              <div className="flex items-center gap-1.5">
                {activeBanners.map((b, idx) => (
                  <button
                    key={b.id}
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setDirection(idx >= activeIndex ? 1 : -1);
                      setActiveIndex(idx);
                    }}
                    aria-label={`Tampilkan banner ${idx + 1}: ${b.internalTitle}`}
                    aria-current={idx === activeIndex ? 'true' : undefined}
                    className={`h-1.5 rounded-full transition-all ${
                      idx === activeIndex ? 'w-5 bg-white' : 'w-1.5 bg-white/55 hover:bg-white/85'
                    }`}
                  />
                ))}
              </div>
            </div>
          </>
        )}
      </div>
    </section>
  );
}
