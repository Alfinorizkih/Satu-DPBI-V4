import React, { useState } from 'react';
import { ArrowRight, Building2, Pause, Play } from 'lucide-react';
import { apiUrl } from '../../lib/api';

export interface MarqueePartnerItem {
  id: string;
  slug?: string;
  profileUrl?: string;
  name: string;
  shortName?: string | null;
  categoryName?: string;
  categorySlug?: string;
  provinceName?: string | null;
  logoUrl?: string | null;
  cooperationStatusLabel?: string;
  isVerifiedOfficial?: boolean;
}

function PartnerLogoCard({
  item,
  onNavigate,
}: {
  item: MarqueePartnerItem;
  onNavigate: (path: string) => void;
}) {
  const [imgError, setImgError] = useState(false);
  const targetPath = item.profileUrl || (item.slug ? `/mitra/${encodeURIComponent(item.slug)}` : `/mitra/profil/${encodeURIComponent(item.id)}`);

  return (
    <button
      type="button"
      onClick={() => onNavigate(targetPath)}
      className="group shrink-0 w-[235px] sm:w-[255px] text-left rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900/90 hover:border-[#0284C7] dark:hover:border-sky-500 p-4 flex items-center gap-3.5 transition-colors cursor-pointer shadow-xs"
    >
      <div className="w-12 h-12 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 flex items-center justify-center overflow-hidden shrink-0 p-1.5">
        {item.logoUrl && !imgError ? (
          <img
            src={apiUrl(item.logoUrl)}
            alt={`Logo ${item.name}`}
            loading="lazy"
            decoding="async"
            onError={() => setImgError(true)}
            className="w-full h-full object-contain"
          />
        ) : (
          <Building2 className="w-5 h-5 text-[#0284C7]" aria-hidden="true" />
        )}
      </div>
      <div className="min-w-0 flex-1">
        <p className="text-[11px] font-semibold text-[#0284C7] dark:text-sky-400 truncate">
          {item.categoryName || 'Mitra Kolaborasi'}
        </p>
        <p className="text-sm font-bold text-slate-900 dark:text-white group-hover:text-[#0284C7] transition-colors truncate">
          {item.name}
        </p>
        <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
          {item.provinceName || 'Nasional'}
        </p>
      </div>
    </button>
  );
}

export function PartnerLogoMarquee({
  items,
  onNavigate,
  title = 'Mitra & Komunitas Kolaborasi',
  subtitle = 'Institusi, media, dan komunitas terverifikasi yang bersinergi bersama DPBI.',
}: {
  items: MarqueePartnerItem[];
  onNavigate: (path: string) => void;
  title?: string;
  subtitle?: string;
}) {
  const [paused, setPaused] = useState(false);

  if (!items || items.length === 0) {
    return null;
  }

  // Honest rendering: do NOT artificially clone cards when there are fewer than 5 partners
  const useMarquee = items.length >= 5;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.12em] text-[#0284C7] dark:text-sky-400">
            Ekosistem Kolaborasi DPBI
          </p>
          <h2 className="font-display text-xl sm:text-2xl font-bold text-slate-900 dark:text-white mt-0.5">
            {title}
          </h2>
          {subtitle && (
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 mt-0.5">
              {subtitle}
            </p>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {useMarquee && (
            <button
              type="button"
              onClick={() => setPaused((p) => !p)}
              aria-pressed={paused}
              aria-label={paused ? 'Putar berjalan daftar logo mitra' : 'Jeda berjalan daftar logo mitra'}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:border-[#0284C7] cursor-pointer"
            >
              {paused ? <Play className="w-3.5 h-3.5 text-[#0284C7]" /> : <Pause className="w-3.5 h-3.5 text-[#0284C7]" />}
              <span>{paused ? 'Putar' : 'Jeda'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => onNavigate('/mitra')}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-[#0284C7] hover:border-[#0284C7] cursor-pointer whitespace-nowrap"
          >
            <span>Semua Mitra</span>
            <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      {!useMarquee ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
          {items.map((item) => (
            <div key={item.id} className="min-w-0">
              <button
                type="button"
                onClick={() =>
                  onNavigate(
                    item.profileUrl || (item.slug ? `/mitra/${encodeURIComponent(item.slug)}` : `/mitra/profil/${encodeURIComponent(item.id)}`)
                  )
                }
                className="w-full h-full group text-left rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900/90 hover:border-[#0284C7] dark:hover:border-sky-500 p-4 flex items-center gap-3.5 transition-colors cursor-pointer shadow-xs"
              >
                <div className="w-12 h-12 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 flex items-center justify-center overflow-hidden shrink-0 p-1.5">
                  {item.logoUrl ? (
                    <img
                      src={apiUrl(item.logoUrl)}
                      alt={`Logo ${item.name}`}
                      loading="lazy"
                      decoding="async"
                      className="w-full h-full object-contain"
                    />
                  ) : (
                    <Building2 className="w-5 h-5 text-[#0284C7]" aria-hidden="true" />
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-[11px] font-semibold text-[#0284C7] dark:text-sky-400 truncate">
                    {item.categoryName || 'Mitra Kolaborasi'}
                  </p>
                  <p className="text-sm font-bold text-slate-900 dark:text-white group-hover:text-[#0284C7] transition-colors truncate">
                    {item.name}
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    {item.provinceName || 'Nasional'}
                  </p>
                </div>
              </button>
            </div>
          ))}
        </div>
      ) : (
        <div
          className={`partner-marquee-viewport py-1 ${paused ? 'partner-marquee-paused' : ''}`}
          role="region"
          aria-label="Deretan Logo Mitra dan Komunitas DPBI"
        >
          <div className="partner-marquee-track">
            {items.map((item) => (
              <PartnerLogoCard key={`primary-${item.id}`} item={item} onNavigate={onNavigate} />
            ))}
            <div className="partner-marquee-clone flex gap-4" aria-hidden="true">
              {items.map((item) => (
                <PartnerLogoCard key={`clone-${item.id}`} item={item} onNavigate={onNavigate} />
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
