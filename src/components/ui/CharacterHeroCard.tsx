import React from 'react';

export interface CharacterHeroCardProps {
  variant?: 'brand' | 'subtle';
  headerSlot?: React.ReactNode;
  eyebrow?: string;
  title: string;
  titleAs?: 'h1' | 'h2';
  greetingLine?: string;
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
  headerSlot,
  eyebrow,
  title,
  titleAs = 'h1',
  greetingLine,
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
      className={`relative overflow-hidden rounded-xl border backdrop-blur-xl ${
        isBrand
          ? 'glass-panel-readable border-slate-900/[0.08] dark:border-white/[0.12] text-[#0F172A] dark:text-[#F8FAFC]'
          : 'glass-surface border-slate-900/[0.08] dark:border-white/[0.11] text-[#0F172A] dark:text-[#F8FAFC]'
      } ${className}`}
    >
      {/* Subtle geometric accent */}
      <div
        aria-hidden="true"
        className={`pointer-events-none absolute -right-14 -bottom-16 w-64 h-64 rounded-full ${
          isBrand ? 'bg-[#0284C7]/[0.07] dark:bg-sky-400/[0.08]' : 'bg-sky-500/5 dark:bg-sky-400/[0.06]'
        }`}
      />

      <div
        className={`relative z-10 flex ${
          compactMobile
            ? 'flex-row items-end justify-between gap-2'
            : 'flex-col sm:flex-row sm:items-stretch justify-between gap-2 sm:gap-4'
        }`}
      >
        <div
          className={`flex-1 min-w-0 flex flex-col justify-between ${
            compactMobile ? 'p-4 sm:p-6 gap-2.5' : 'p-5 sm:p-7 gap-4'
          }`}
        >
          <div className="space-y-2">
            {headerSlot && <div className="flex flex-wrap items-center gap-2.5">{headerSlot}</div>}
            {eyebrow && (
              <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#0284C7] dark:text-sky-400">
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
            {greetingLine && (
              <p className="text-sm sm:text-base font-semibold text-[#0369A1] dark:text-sky-300 leading-snug">
                {greetingLine}
              </p>
            )}
            {subtitle && (
              <p className="text-xs sm:text-sm leading-relaxed max-w-2xl text-[#475569] dark:text-[#CBD5E1]">
                {subtitle}
              </p>
            )}
            {metaLine && (
              <p className="text-xs pt-0.5 leading-relaxed text-[#64748B] dark:text-[#94A3B8]">
                {metaLine}
              </p>
            )}
          </div>

          {actions && <div className="flex flex-wrap items-center gap-2 pt-0.5">{actions}</div>}
        </div>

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
            width={240}
            height={224}
            decoding="async"
            referrerPolicy="no-referrer"
            className={`block object-contain object-bottom -mb-3 sm:-mb-4 drop-shadow-sm ${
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
