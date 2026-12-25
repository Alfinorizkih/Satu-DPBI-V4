import React from 'react';
import { Filter, Search, X } from 'lucide-react';

const CONTROL_BASE =
  'w-full px-3.5 py-2.5 min-h-[42px] rounded-lg border border-slate-900/[0.12] dark:border-white/[0.12] bg-white/85 dark:bg-white/[0.06] text-sm text-[#0F172A] dark:text-[#F8FAFC] placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-[#0284C7]/25 focus:border-[#0284C7] transition-colors';

export interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  error?: string;
  hint?: string;
}

export function Input({ label, error, hint, id, className = '', type = 'text', ...rest }: InputProps) {
  const autoId = React.useId();
  const controlId = id || autoId;
  return (
    <div className="space-y-1">
      {label && (
        <label htmlFor={controlId} className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
          {label}
        </label>
      )}
      <input
        id={controlId}
        type={type}
        aria-invalid={error ? 'true' : undefined}
        className={`${CONTROL_BASE} ${error ? 'border-rose-500 focus:ring-rose-500/30' : ''} ${className}`}
        {...rest}
      />
      {hint && !error && <p className="text-[11px] text-slate-500 dark:text-slate-400">{hint}</p>}
      {error && <p className="text-xs text-rose-600 dark:text-rose-400">{error}</p>}
    </div>
  );
}

export interface TextareaProps extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  label?: string;
  error?: string;
}

export function Textarea({ label, error, id, className = '', rows = 3, ...rest }: TextareaProps) {
  const autoId = React.useId();
  const controlId = id || autoId;
  return (
    <div className="space-y-1">
      {label && (
        <label htmlFor={controlId} className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
          {label}
        </label>
      )}
      <textarea
        id={controlId}
        rows={rows}
        aria-invalid={error ? 'true' : undefined}
        className={`${CONTROL_BASE} ${error ? 'border-rose-500 focus:ring-rose-500/30' : ''} ${className}`}
        {...rest}
      />
      {error && <p className="text-xs text-rose-600 dark:text-rose-400">{error}</p>}
    </div>
  );
}

export interface SelectProps extends React.SelectHTMLAttributes<HTMLSelectElement> {
  label?: string;
  error?: string;
}

export function Select({ label, error, id, className = '', children, ...rest }: SelectProps) {
  const autoId = React.useId();
  const controlId = id || autoId;
  return (
    <div className="space-y-1">
      {label && (
        <label htmlFor={controlId} className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
          {label}
        </label>
      )}
      <select
        id={controlId}
        aria-invalid={error ? 'true' : undefined}
        className={`${CONTROL_BASE} ${error ? 'border-rose-500 focus:ring-rose-500/30' : ''} ${className}`}
        {...rest}
      >
        {children}
      </select>
      {error && <p className="text-xs text-rose-600 dark:text-rose-400">{error}</p>}
    </div>
  );
}

export function Combobox({
  label,
  value,
  onChange,
  options,
  placeholder = 'Pilih atau ketik...',
  id,
}: {
  label?: string;
  value: string;
  onChange: (value: string) => void;
  options: { value: string; label: string }[];
  placeholder?: string;
  id?: string;
}) {
  const autoId = React.useId();
  const controlId = id || autoId;
  const listId = `${controlId}-list`;
  return (
    <div className="space-y-1">
      {label && (
        <label htmlFor={controlId} className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
          {label}
        </label>
      )}
      <input
        id={controlId}
        type="text"
        list={listId}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className={CONTROL_BASE}
      />
      <datalist id={listId}>
        {options.map((opt) => (
          <option key={opt.value} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </datalist>
    </div>
  );
}

export function DatePicker(props: Omit<InputProps, 'type'>) {
  return <Input {...props} type="date" />;
}

export function Checkbox({
  label,
  checked,
  onChange,
  description,
  id,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  description?: string;
  id?: string;
}) {
  const autoId = React.useId();
  const controlId = id || autoId;
  return (
    <label htmlFor={controlId} className="flex items-start gap-2.5 cursor-pointer select-none">
      <input
        id={controlId}
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="mt-0.5 w-4 h-4 rounded border-slate-300 text-[#0284C7] focus:ring-[#0284C7]"
      />
      <span className="text-xs sm:text-sm text-slate-700 dark:text-slate-300">
        <span className="font-medium block">{label}</span>
        {description && <span className="text-[11px] text-slate-500 dark:text-slate-400">{description}</span>}
      </span>
    </label>
  );
}

export function Radio({
  name,
  label,
  value,
  checked,
  onChange,
}: {
  name: string;
  label: string;
  value: string;
  checked: boolean;
  onChange: (val: string) => void;
}) {
  return (
    <label className="inline-flex items-center gap-2 cursor-pointer text-xs sm:text-sm text-slate-700 dark:text-slate-300">
      <input
        type="radio"
        name={name}
        value={value}
        checked={checked}
        onChange={() => onChange(value)}
        className="w-4 h-4 text-[#0284C7] border-slate-300 focus:ring-[#0284C7]"
      />
      <span>{label}</span>
    </label>
  );
}

export function Switch({
  label,
  checked,
  onChange,
  disabled,
}: {
  label?: string;
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className="inline-flex items-center gap-2.5 text-xs font-medium text-slate-700 dark:text-slate-300 disabled:opacity-50"
    >
      <span
        className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
          checked ? 'bg-[#0284C7]' : 'bg-slate-300 dark:bg-slate-700'
        }`}
      >
        <span
          className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
            checked ? 'translate-x-4.5' : 'translate-x-1'
          }`}
        />
      </span>
      {label && <span>{label}</span>}
    </button>
  );
}

export function SearchBar({
  value,
  onChange,
  placeholder = 'Cari data...',
  className = '',
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  className?: string;
}) {
  return (
    <div className={`relative ${className}`}>
      <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
      <input
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-label={placeholder}
        className={`${CONTROL_BASE} pl-10 pr-9`}
      />
      {value && (
        <button
          type="button"
          onClick={() => onChange('')}
          aria-label="Bersihkan pencarian"
          className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      )}
    </div>
  );
}

export function FilterPanel({
  children,
  onReset,
  hasActiveFilters,
}: {
  children: React.ReactNode;
  onReset?: () => void;
  hasActiveFilters?: boolean;
}) {
  return (
    <div className="glass-surface rounded-xl p-4 flex flex-wrap items-center gap-3">
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 dark:text-slate-300 mr-1">
        <Filter className="w-3.5 h-3.5 text-[#0284C7]" /> Filter
      </span>
      <div className="flex-1 flex flex-wrap items-center gap-2.5">{children}</div>
      {hasActiveFilters && onReset && (
        <button
          type="button"
          onClick={onReset}
          className="text-xs font-semibold text-[#0284C7] hover:underline whitespace-nowrap"
        >
          Reset Filter
        </button>
      )}
    </div>
  );
}
