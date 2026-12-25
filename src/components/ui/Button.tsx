import React from 'react';
import { Loader2 } from 'lucide-react';

type ButtonVariant = 'primary' | 'secondary' | 'outline' | 'ghost' | 'danger';
type ButtonSize = 'sm' | 'md' | 'lg';

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary: 'bg-[#0284C7] hover:bg-[#0369A1] text-white shadow-xs disabled:opacity-60',
  secondary:
    'bg-[#0F172A] hover:bg-slate-800 text-white dark:bg-white/[0.10] dark:hover:bg-white/[0.16] dark:text-[#F8FAFC] dark:border dark:border-white/[0.14] disabled:opacity-60',
  outline:
    'border border-slate-900/[0.12] dark:border-white/[0.14] bg-white/85 dark:bg-white/[0.06] text-[#0F172A] dark:text-[#F8FAFC] hover:border-[#0284C7] hover:text-[#0284C7] dark:hover:bg-white/[0.10] dark:hover:text-sky-300 disabled:opacity-50',
  ghost: 'text-[#475569] dark:text-[#E2E8F0] hover:bg-slate-100/80 dark:hover:bg-white/[0.08] disabled:opacity-50',
  danger: 'bg-rose-600 hover:bg-rose-700 text-white shadow-xs disabled:opacity-60',
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  sm: 'px-3 py-1.5 min-h-[36px] text-xs rounded-lg gap-1.5',
  md: 'px-4 py-2 min-h-[40px] text-xs sm:text-sm rounded-lg gap-2',
  lg: 'px-5 py-2.5 min-h-[44px] text-sm rounded-lg gap-2',
};

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  loadingText?: string;
}

export function Button({
  variant = 'primary',
  size = 'md',
  loading = false,
  loadingText = 'Memproses...',
  disabled,
  className = '',
  children,
  type = 'button',
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={`motion-cta cursor-pointer disabled:cursor-not-allowed inline-flex items-center justify-center font-semibold whitespace-nowrap ${VARIANT_CLASSES[variant]} ${SIZE_CLASSES[size]} ${className}`}
      {...rest}
    >
      {loading ? (
        <>
          <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" aria-hidden="true" />
          <span>{loadingText}</span>
        </>
      ) : (
        children
      )}
    </button>
  );
}

export interface IconButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  label: string;
  variant?: 'outline' | 'ghost' | 'danger';
}

export function IconButton({
  label,
  variant = 'outline',
  className = '',
  children,
  type = 'button',
  ...rest
}: IconButtonProps) {
  const styles =
    variant === 'danger'
      ? 'border border-rose-200 dark:border-rose-800 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40'
      : variant === 'ghost'
      ? 'text-[#475569] dark:text-[#E2E8F0] hover:text-[#0F172A] dark:hover:text-white hover:bg-slate-100/80 dark:hover:bg-white/[0.08]'
      : 'border border-slate-900/[0.12] dark:border-white/[0.14] bg-white/85 dark:bg-white/[0.06] text-[#0F172A] dark:text-[#F8FAFC] hover:border-[#0284C7] hover:text-[#0284C7] dark:hover:bg-white/[0.10] dark:hover:text-sky-300';
  return (
    <button
      type={type}
      aria-label={label}
      title={label}
      className={`motion-cta cursor-pointer min-w-[40px] min-h-[40px] inline-flex items-center justify-center rounded-lg ${styles} ${className}`}
      {...rest}
    >
      {children}
    </button>
  );
}
