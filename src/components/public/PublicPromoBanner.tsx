import React, { useMemo, useState } from 'react';
import { ExternalLink } from 'lucide-react';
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
  const [brokenIds, setBrokenIds] = useState<Record<string, boolean>>({});

  if (activeBanners.length === 0) {
    return null;
  }

  // Render strictly 1 highest-priority active banner as a static clickable banner (no carousel/timer).
  const current = activeBanners[0];
  const resolvedLink = resolveBannerHref(current.linkType, current.linkTarget);
  const isBroken = Boolean(brokenIds[current.id]);

  const bannerMedia = isBroken ? (
    <div className="w-full h-full bg-gradient-to-r from-[#0F172A] via-[#0C4A6E] to-[#0284C7] text-white px-6 sm:px-10 flex items-center justify-between gap-4">
      <div className="min-w-0">
        <p className="text-xs font-bold uppercase tracking-[0.14em] text-sky-200">
          SATU DPBI · Informasi Resmi
        </p>
        <p className="font-display text-base sm:text-xl lg:text-2xl font-bold truncate mt-0.5">
          {current.internalTitle}
        </p>
        <p className="text-xs sm:text-sm text-slate-100/95 truncate">{current.altText}</p>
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

  const bannerContent = resolvedLink ? (
    resolvedLink.external ? (
      <a
        href={resolvedLink.href}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={current.altText || current.internalTitle}
        className="block w-full h-full focus-visible:outline-2 focus-visible:outline-[#0284C7]"
      >
        {bannerMedia}
      </a>
    ) : (
      <button
        type="button"
        onClick={() => onNavigate(resolvedLink.href)}
        aria-label={current.altText || current.internalTitle}
        className="block w-full h-full text-left cursor-pointer focus-visible:outline-2 focus-visible:outline-[#0284C7]"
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
      className="max-w-7xl mx-auto px-4 sm:px-6 pt-4 sm:pt-5"
    >
      <div
        className={`relative w-full ${aspectClass} rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-900 shadow-xs`}
      >
        {bannerContent}
      </div>
    </section>
  );
}
