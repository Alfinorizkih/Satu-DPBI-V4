import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, ExternalLink } from 'lucide-react';
import {
  filterActivePublicBanners,
  resolveBannerHref,
  type PublicBannerRecord,
} from '../../lib/banners';

interface PublicPromoBannerProps {
  banners: PublicBannerRecord[];
  onNavigate: (path: string) => void;
}

export function PublicPromoBanner({ banners, onNavigate }: PublicPromoBannerProps) {
  const activeBanners = useMemo(() => filterActivePublicBanners(banners), [banners]);
  const [activeIndex, setActiveIndex] = useState(0);
  const [isPaused, setIsPaused] = useState(false);
  const [brokenIds, setBrokenIds] = useState<Record<string, boolean>>({});
  const [fallbackTriedIds, setFallbackTriedIds] = useState<Record<string, boolean>>({});
  const touchStartXRef = useRef<number | null>(null);

  const count = activeBanners.length;
  const safeIndex = count > 0 ? activeIndex % count : 0;
  const current = count > 0 ? activeBanners[safeIndex] : null;
  const currentIntervalMs = Math.max(2500, Math.min(20000, Number(current?.intervalMs) || 5500));

  useEffect(() => {
    if (count <= 1 || isPaused) return;
    if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      return;
    }
    const timer = window.setInterval(() => {
      setActiveIndex((prev) => (prev + 1) % count);
    }, currentIntervalMs);
    return () => window.clearInterval(timer);
  }, [count, isPaused, currentIntervalMs, safeIndex]);

  useEffect(() => {
    if (activeIndex >= count && count > 0) {
      setActiveIndex(0);
    }
  }, [activeIndex, count]);

  if (!current) {
    return null;
  }

  const goPrev = () => setActiveIndex((prev) => (prev - 1 + count) % count);
  const goNext = () => setActiveIndex((prev) => (prev + 1) % count);

  const renderSlideContent = (banner: PublicBannerRecord, isHidden = false) => {
    const resolvedLink = resolveBannerHref(banner.linkType, banner.linkTarget);
    const isBroken = Boolean(brokenIds[banner.id]);
    const useFallback = Boolean(fallbackTriedIds[banner.id] && banner.fallbackUrl);
    const fitClass = banner.objectFit === 'contain' ? 'object-contain' : 'object-cover';
    const posClass =
      banner.objectPosition === 'top'
        ? 'object-top'
        : banner.objectPosition === 'bottom'
        ? 'object-bottom'
        : 'object-center';

    const media = isBroken ? (
      <div className="w-full h-full bg-gradient-to-r from-[#0F172A] via-[#0C4A6E] to-[#0284C7] text-white px-6 sm:px-10 flex items-center justify-between gap-4">
        <div className="min-w-0">
          <p className="text-xs font-bold uppercase tracking-[0.14em] text-sky-200">
            SATU DPBI · Informasi Resmi
          </p>
          <p className="font-display text-base sm:text-xl lg:text-2xl font-bold truncate mt-0.5">
            {banner.internalTitle}
          </p>
          <p className="text-xs sm:text-sm text-slate-100/95 truncate">{banner.altText}</p>
        </div>
        {resolvedLink && (
          <span className="hidden sm:inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-white text-[#0369A1] text-xs font-bold shrink-0">
            Buka Tautan
            {resolvedLink.external && <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />}
          </span>
        )}
      </div>
    ) : (
      <picture className="block w-full h-full">
        {!useFallback && banner.mobileImageUrl && (
          <source media="(max-width: 639px)" srcSet={banner.mobileImageUrl} />
        )}
        <img
          src={useFallback && banner.fallbackUrl ? banner.fallbackUrl : banner.desktopImageUrl}
          alt={banner.altText || banner.internalTitle}
          width={1200}
          height={300}
          decoding="async"
          fetchPriority={!isHidden ? 'high' : 'low'}
          referrerPolicy="no-referrer"
          onError={() => {
            if (!useFallback && banner.fallbackUrl) {
              setFallbackTriedIds((prev) => ({ ...prev, [banner.id]: true }));
            } else {
              setBrokenIds((prev) => ({ ...prev, [banner.id]: true }));
            }
          }}
          className={`w-full h-full ${fitClass} ${posClass}`}
        />
      </picture>
    );

    if (!resolvedLink) {
      return <div className="w-full h-full">{media}</div>;
    }
    if (resolvedLink.external) {
      return (
        <a
          href={resolvedLink.href}
          target="_blank"
          rel="noopener noreferrer"
          tabIndex={isHidden ? -1 : undefined}
          aria-label={banner.altText || banner.internalTitle}
          className="block w-full h-full focus-visible:outline-2 focus-visible:outline-[#0284C7]"
        >
          {media}
        </a>
      );
    }
    return (
      <button
        type="button"
        tabIndex={isHidden ? -1 : undefined}
        onClick={() => onNavigate(resolvedLink.href)}
        aria-label={banner.altText || banner.internalTitle}
        className="block w-full h-full text-left cursor-pointer focus-visible:outline-2 focus-visible:outline-[#0284C7]"
      >
        {media}
      </button>
    );
  };

  const aspectClass = current.mobileImageUrl ? 'aspect-[16/6] sm:aspect-[4/1]' : 'aspect-[4/1]';
  const useFade = current.transitionStyle === 'fade';

  return (
    <section
      aria-label="Informasi dan Pengumuman Visual Utama"
      aria-roledescription={count > 1 ? 'carousel' : undefined}
      className="max-w-7xl mx-auto px-4 sm:px-6 pt-4 sm:pt-5"
    >
      <div
        onMouseEnter={() => setIsPaused(true)}
        onMouseLeave={() => setIsPaused(false)}
        onFocusCapture={() => setIsPaused(true)}
        onBlurCapture={() => setIsPaused(false)}
        onKeyDown={(e) => {
          if (count <= 1) return;
          if (e.key === 'ArrowLeft') {
            e.preventDefault();
            goPrev();
          } else if (e.key === 'ArrowRight') {
            e.preventDefault();
            goNext();
          }
        }}
        onTouchStart={(e) => {
          if (count <= 1) return;
          touchStartXRef.current = e.changedTouches[0]?.clientX ?? null;
        }}
        onTouchEnd={(e) => {
          if (count <= 1 || touchStartXRef.current === null) return;
          const endX = e.changedTouches[0]?.clientX ?? touchStartXRef.current;
          const delta = endX - touchStartXRef.current;
          touchStartXRef.current = null;
          if (Math.abs(delta) > 40) {
            if (delta > 0) goPrev();
            else goNext();
          }
        }}
        className={`group relative w-full ${aspectClass} rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-900 shadow-xs`}
      >
        {count === 1 ? (
          renderSlideContent(current, false)
        ) : useFade ? (
          <div className="relative w-full h-full">
            {activeBanners.map((b, idx) => {
              const hidden = idx !== safeIndex;
              return (
                <div
                  key={b.id}
                  aria-hidden={hidden}
                  {...(hidden ? { inert: true as unknown as boolean } : {})}
                  className={`absolute inset-0 transition-opacity duration-500 ${
                    !hidden ? 'opacity-100 z-10' : 'opacity-0 pointer-events-none z-0'
                  }`}
                >
                  {renderSlideContent(b, hidden)}
                </div>
              );
            })}
          </div>
        ) : (
          <div
            className="flex w-full h-full transition-transform duration-500 ease-out"
            style={{ transform: `translateX(-${safeIndex * 100}%)` }}
          >
            {activeBanners.map((b, idx) => {
              const hidden = idx !== safeIndex;
              return (
                <div
                  key={b.id}
                  aria-hidden={hidden}
                  {...(hidden ? { inert: true as unknown as boolean } : {})}
                  className="w-full h-full shrink-0"
                >
                  {renderSlideContent(b, hidden)}
                </div>
              );
            })}
          </div>
        )}

        {count > 1 && (
          <>
            <button
              type="button"
              onClick={goPrev}
              aria-label="Banner sebelumnya"
              className="absolute left-2 sm:left-3.5 top-1/2 -translate-y-1/2 z-20 min-w-[44px] min-h-[44px] w-11 h-11 rounded-full bg-slate-950/65 hover:bg-slate-950/85 text-white flex items-center justify-center border border-white/20 transition-opacity opacity-85 sm:opacity-0 sm:group-hover:opacity-100 focus-visible:opacity-100 cursor-pointer"
            >
              <ChevronLeft className="w-5 h-5" />
            </button>
            <button
              type="button"
              onClick={goNext}
              aria-label="Banner berikutnya"
              className="absolute right-2 sm:right-3.5 top-1/2 -translate-y-1/2 z-20 min-w-[44px] min-h-[44px] w-11 h-11 rounded-full bg-slate-950/65 hover:bg-slate-950/85 text-white flex items-center justify-center border border-white/20 transition-opacity opacity-85 sm:opacity-0 sm:group-hover:opacity-100 focus-visible:opacity-100 cursor-pointer"
            >
              <ChevronRight className="w-5 h-5" />
            </button>

            <div
              role="tablist"
              aria-label="Pilih slide banner"
              className="absolute bottom-2 left-1/2 -translate-x-1/2 z-20 inline-flex items-center px-1.5 rounded-full bg-slate-950/55 backdrop-blur-xs border border-white/15"
            >
              {activeBanners.map((b, idx) => (
                <button
                  key={b.id}
                  type="button"
                  role="tab"
                  aria-selected={idx === safeIndex}
                  aria-label={`Slide ${idx + 1} dari ${count}: ${b.internalTitle}`}
                  onClick={() => setActiveIndex(idx)}
                  className="min-h-[44px] min-w-[28px] px-1.5 inline-flex items-center justify-center cursor-pointer"
                >
                  <span
                    className={`block h-2 rounded-full transition-all ${
                      idx === safeIndex ? 'w-5 bg-white' : 'w-2 bg-white/55 hover:bg-white/80'
                    }`}
                  />
                </button>
              ))}
            </div>
          </>
        )}
      </div>
    </section>
  );
}
