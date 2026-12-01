import React from 'react';

export interface CharacterHeroCardProps {
  variant?: 'brand' | 'subtle';
  eyebrow?: string;
  title: string;
  titleAs?: 'h1' | 'h2';
  subtitle?: string;
  metaLine?: string;
  actions?: React.ReactNode;
  characterSrc: string;
  characterAlt: string;
  compactMobile?: boolean;
  className?: string;
}

export function CharacterHeroCard({
  variant = 'brand',
  eyebrow,
  title,
  titleAs = 'h1',
  subtitle,
  metaLine,
  actions,
  characterSrc,
  characterAlt,
  compactMobile = false,
  className = '',
}: CharacterHeroCardProps) {
  const isBrand = variant === 'brand';
  const HeadingTag = titleAs;

  return (
    <section
      className={`relative overflow-hidden rounded-2xl border ${
        isBrand
          ? 'border-sky-400/40 bg-gradient-to-br from-[#0284C7] via-[#0EA5E9] to-[#38BDF8] text-white shadow-sm'
          : 'border-slate-200 dark:border-slate-800 bg-gradient-to-br from-white via-sky-50/50 to-white dark:from-slate-900 dark:via-slate-900 dark:to-sky-950/30 text-slate-900 dark:text-white'
      } ${className}`}
    >
      {/* Subtle geometric circle ornament */}
      <div
        aria-hidden="true"
        className={`pointer-events-none absolute -right-12 -bottom-16 w-64 h-64 rounded-full ${
          isBrand ? 'bg-white/10' : 'bg-sky-500/8 dark:bg-sky-400/10'
        }`}
      />

      <div
        className={`relative z-10 flex ${
          compactMobile
            ? 'flex-row items-end justify-between gap-2'
            : 'flex-col sm:flex-row sm:items-stretch justify-between gap-2 sm:gap-4'
        }`}
      >
        {/* Left copy & actions column */}
        <div
          className={`flex-1 min-w-0 flex flex-col justify-between ${
            compactMobile ? 'p-4 sm:p-6 gap-2.5' : 'p-5 sm:p-7 gap-4'
          }`}
        >
          <div className="space-y-1.5">
            {eyebrow && (
              <p
                className={`text-[11px] font-bold uppercase tracking-[0.14em] ${
                  isBrand ? 'text-sky-100' : 'text-[#0284C7] dark:text-[#38BDF8]'
                }`}
              >
                {eyebrow}
              </p>
            )}
            <HeadingTag
              className={`font-display font-bold tracking-tight leading-[1.15] [text-wrap:balance] ${
                compactMobile ? 'text-lg sm:text-2xl' : 'text-xl sm:text-2xl lg:text-[28px]'
              }`}
            >
              {title}
            </HeadingTag>
            {subtitle && (
              <p
                className={`text-xs sm:text-sm leading-relaxed max-w-2xl ${
                  isBrand ? 'text-sky-50/95' : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                {subtitle}
              </p>
            )}
            {metaLine && (
              <p
                className={`text-xs pt-0.5 leading-relaxed ${
                  isBrand ? 'text-sky-100/90' : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                {metaLine}
              </p>
            )}
          </div>

          {actions && <div className="flex flex-wrap items-center gap-2 pt-0.5">{actions}</div>}
        </div>

        {/* Right bottom-flush anchored character slot (ZERO bottom padding) */}
        <div
          className={`relative shrink-0 self-end flex items-end justify-end pb-0 pointer-events-none select-none ${
            compactMobile
              ? 'pr-2 sm:pr-5 pt-2'
              : 'w-full sm:w-auto justify-center sm:justify-end pr-0 sm:pr-6 pt-1 sm:pt-3'
          }`}
        >
          <img
            src={characterSrc}
            alt={characterAlt}
            referrerPolicy="no-referrer"
            className={`object-contain object-bottom -mb-3 sm:-mb-4 drop-shadow-md motion-char-float ${
              compactMobile
                ? 'h-28 sm:h-40 w-auto max-w-[128px] sm:max-w-[180px]'
                : 'h-40 sm:h-48 lg:h-56 w-auto max-w-[240px]'
            }`}
          />
        </div>
      </div>
    </section>
  );
}
