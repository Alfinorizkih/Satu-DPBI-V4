import React from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  FileEdit,
  Info,
  ShieldAlert,
  XCircle,
} from 'lucide-react';

export function Card({ children, className = '' }: { children: React.ReactNode; className?: string }) {
  return <section className={`glass-surface rounded-xl ${className}`}>{children}</section>;
}

export const GlassCard = Card;

export function PageContainer({ children, className = '' }: { children: React.ReactNode; className?: string }) {
  return <div className={`space-y-5 ${className}`}>{children}</div>;
}

export function PageHeader({
  title,
  description,
  actions,
  eyebrow,
}: {
  title: string;
  description?: string;
  actions?: React.ReactNode;
  eyebrow?: string;
}) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3 pb-4 border-b border-slate-200/80 dark:border-slate-800/80">
      <div className="min-w-0">
        {eyebrow && (
          <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-[#0284C7] dark:text-sky-400 mb-1">
            {eyebrow}
          </p>
        )}
        <h1 className="font-display text-xl sm:text-2xl font-bold text-slate-900 dark:text-white tracking-tight">
          {title}
        </h1>
        {description && (
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 mt-1 leading-relaxed max-w-3xl">
            {description}
          </p>
        )}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2 shrink-0">{actions}</div>}
    </div>
  );
}

export function Breadcrumb({
  items,
  onNavigate,
}: {
  items: { label: string; path?: string }[];
  onNavigate: (path: string) => void;
}) {
  return (
    <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 flex-wrap">
      {items.map((item, idx) => {
        const isLast = idx === items.length - 1;
        return (
          <React.Fragment key={`${item.label}-${idx}`}>
            {idx > 0 && <span aria-hidden="true">/</span>}
            {item.path && !isLast ? (
              <button type="button" onClick={() => onNavigate(item.path!)} className="hover:text-[#0284C7] cursor-pointer">
                {item.label}
              </button>
            ) : (
              <span className={isLast ? 'font-semibold text-slate-900 dark:text-white' : ''}>{item.label}</span>
            )}
          </React.Fragment>
        );
      })}
    </nav>
  );
}

export function Badge({
  children,
  tone = 'neutral',
}: {
  children: React.ReactNode;
  tone?: 'neutral' | 'sky' | 'emerald' | 'amber' | 'rose';
}) {
  const toneClass: Record<string, string> = {
    neutral: 'bg-slate-100 dark:bg-slate-800/80 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700',
    sky: 'bg-sky-50 dark:bg-sky-950/60 text-[#0369A1] dark:text-sky-300 border-sky-200 dark:border-sky-800',
    emerald: 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800',
    amber: 'bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800',
    rose: 'bg-rose-50 dark:bg-rose-950/60 text-rose-800 dark:text-rose-300 border-rose-200 dark:border-rose-800',
  };
  return (
    <span className={`inline-flex items-center px-2 py-0.5 rounded border text-[11px] font-semibold ${toneClass[tone]}`}>
      {children}
    </span>
  );
}

export function Avatar({
  name,
  src,
  size = 'md',
}: {
  name: string;
  src?: string | null;
  size?: 'sm' | 'md' | 'lg';
}) {
  const initials = (name || 'DP')
    .split(/\s+/)
    .slice(0, 2)
    .map((s) => s[0]?.toUpperCase() || '')
    .join('');
  const sizeClass =
    size === 'sm' ? 'w-7 h-7 text-[11px]' : size === 'lg' ? 'w-12 h-12 text-sm' : 'w-9 h-9 text-xs';
  if (src) {
    return (
      <img
        src={src}
        alt={name}
        referrerPolicy="no-referrer"
        className={`${sizeClass} rounded-lg object-cover border border-slate-200 dark:border-slate-700 shrink-0`}
      />
    );
  }
  return (
    <div
      aria-label={name}
      className={`${sizeClass} rounded-lg bg-[#0284C7]/12 text-[#0284C7] dark:text-sky-300 font-bold flex items-center justify-center shrink-0`}
    >
      {initials}
    </div>
  );
}

const STATUS_STYLE_MAP: Record<
  string,
  { text: string; icon: React.ComponentType<{ className?: string }>; label: string }
> = {
  aktif: { text: 'text-emerald-700 dark:text-emerald-400', icon: CheckCircle2, label: 'Aktif' },
  valid: { text: 'text-emerald-700 dark:text-emerald-400', icon: CheckCircle2, label: 'Valid' },
  lulus: { text: 'text-emerald-700 dark:text-emerald-400', icon: CheckCircle2, label: 'Lulus' },
  disetujui: { text: 'text-emerald-700 dark:text-emerald-400', icon: CheckCircle2, label: 'Disetujui' },
  diterbitkan: { text: 'text-emerald-700 dark:text-emerald-400', icon: CheckCircle2, label: 'Diterbitkan' },
  diterima: { text: 'text-emerald-700 dark:text-emerald-400', icon: CheckCircle2, label: 'Diterima' },
  terverifikasi: { text: 'text-emerald-700 dark:text-emerald-400', icon: CheckCircle2, label: 'Terverifikasi' },
  selesai: { text: 'text-emerald-700 dark:text-emerald-400', icon: CheckCircle2, label: 'Selesai' },
  berhasil: { text: 'text-emerald-700 dark:text-emerald-400', icon: CheckCircle2, label: 'Berhasil' },
  berlaku: { text: 'text-emerald-700 dark:text-emerald-400', icon: CheckCircle2, label: 'Berlaku' },
  sehat: { text: 'text-emerald-700 dark:text-emerald-400', icon: CheckCircle2, label: 'Sehat' },

  draft: { text: 'text-slate-600 dark:text-slate-300', icon: FileEdit, label: 'Draft' },
  draf: { text: 'text-slate-600 dark:text-slate-300', icon: FileEdit, label: 'Draf' },
  pengingat_kadaluwarsa: { text: 'text-amber-700 dark:text-amber-400', icon: Clock, label: 'Pengingat Kedaluwarsa' },
  belum_diterbitkan: { text: 'text-slate-600 dark:text-slate-300', icon: Clock, label: 'Belum Diterbitkan' },
  belum_diuji: { text: 'text-slate-600 dark:text-slate-300', icon: Clock, label: 'Belum Diuji' },
  diajukan: { text: 'text-[#0284C7] dark:text-sky-400', icon: Info, label: 'Diajukan' },
  diperiksa: { text: 'text-[#0284C7] dark:text-sky-400', icon: Info, label: 'Diperiksa' },
  dikirim: { text: 'text-[#0284C7] dark:text-sky-400', icon: Info, label: 'Dikirim' },
  dikerjakan: { text: 'text-[#0284C7] dark:text-sky-400', icon: Info, label: 'Dikerjakan' },
  dalam_pengembangan: { text: 'text-[#0284C7] dark:text-sky-400', icon: Info, label: 'Dalam Pengembangan' },
  pembekalan: { text: 'text-[#0284C7] dark:text-sky-400', icon: Info, label: 'Pembekalan' },
  ditangani: { text: 'text-[#0284C7] dark:text-sky-400', icon: Info, label: 'Ditangani' },

  menunggu: { text: 'text-amber-700 dark:text-amber-400', icon: Clock, label: 'Menunggu' },
  menunggu_verifikasi: { text: 'text-amber-700 dark:text-amber-400', icon: Clock, label: 'Menunggu Verifikasi' },
  menunggu_pemeriksaan: { text: 'text-amber-700 dark:text-amber-400', icon: Clock, label: 'Menunggu Pemeriksaan' },
  menunggu_persetujuan: { text: 'text-amber-700 dark:text-amber-400', icon: Clock, label: 'Menunggu Persetujuan' },
  menunggu_persetujuan_nasional: {
    text: 'text-amber-700 dark:text-amber-400',
    icon: Clock,
    label: 'Menunggu Persetujuan Nasional',
  },
  perlu_revisi: { text: 'text-amber-700 dark:text-amber-400', icon: AlertCircle, label: 'Perlu Revisi' },
  perlu_perbaikan: { text: 'text-amber-700 dark:text-amber-400', icon: AlertCircle, label: 'Perlu Perbaikan' },
  perlu_perhatian: { text: 'text-amber-700 dark:text-amber-400', icon: AlertCircle, label: 'Perlu Perhatian' },
  perlu_pemeriksaan_manual: { text: 'text-amber-700 dark:text-amber-400', icon: AlertCircle, label: 'Perlu Pemeriksaan Manual' },
  bergantung_eksternal: { text: 'text-amber-700 dark:text-amber-400', icon: Clock, label: 'Bergantung Konfigurasi Eksternal' },
  dalam_pembinaan: { text: 'text-amber-700 dark:text-amber-400', icon: AlertCircle, label: 'Dalam Pembinaan' },
  peringatan: { text: 'text-amber-700 dark:text-amber-400', icon: AlertCircle, label: 'Peringatan' },

  ditolak: { text: 'text-rose-700 dark:text-rose-400', icon: XCircle, label: 'Ditolak' },
  dicabut: { text: 'text-rose-700 dark:text-rose-400', icon: XCircle, label: 'Dicabut' },
  gagal: { text: 'text-rose-700 dark:text-rose-400', icon: XCircle, label: 'Gagal' },
  tidak_valid: { text: 'text-rose-700 dark:text-rose-400', icon: XCircle, label: 'Tidak Valid' },
  tidak_ditemukan: { text: 'text-rose-700 dark:text-rose-400', icon: XCircle, label: 'Tidak Ditemukan' },
  token_qr_tidak_valid: { text: 'text-rose-700 dark:text-rose-400', icon: XCircle, label: 'Token QR Tidak Valid' },
  file_tidak_dapat_diverifikasi: { text: 'text-rose-700 dark:text-rose-400', icon: AlertCircle, label: 'File Tidak Dapat Diverifikasi' },
  hash_mismatch: { text: 'text-amber-700 dark:text-amber-400', icon: AlertCircle, label: 'Salinan Berkas Berbeda' },
  kritis: { text: 'text-rose-700 dark:text-rose-400', icon: ShieldAlert, label: 'Kritis' },

  diarsipkan: { text: 'text-slate-600 dark:text-slate-400', icon: Info, label: 'Diarsipkan' },
  belum_terbentuk: { text: 'text-slate-500 dark:text-slate-400', icon: Info, label: 'Belum Terbentuk' },
  belum_dimulai: { text: 'text-slate-600 dark:text-slate-400', icon: Clock, label: 'Belum Dimulai' },
  nonaktif: { text: 'text-slate-500 dark:text-slate-400', icon: Info, label: 'Nonaktif' },
  alumni_terbatas: { text: 'text-[#0284C7] dark:text-sky-400', icon: Info, label: 'Alumni (Akses Terbatas)' },

  dalam_antrean: { text: 'text-amber-700 dark:text-amber-400', icon: Clock, label: 'Dalam Antrean' },
  sedang_diproses: { text: 'text-[#0284C7] dark:text-sky-400', icon: Info, label: 'Sedang Diproses' },
  sedang_dikirim: { text: 'text-[#0284C7] dark:text-sky-400', icon: Info, label: 'Sedang Dikirim' },
  diterima_server_email: { text: 'text-emerald-700 dark:text-emerald-400', icon: CheckCircle2, label: 'Diterima Server Email' },
  terantre_outbox: { text: 'text-amber-700 dark:text-amber-400', icon: Clock, label: 'Tercatat di Outbox Internal' },
  menunggu_percobaan_ulang: { text: 'text-amber-700 dark:text-amber-400', icon: Clock, label: 'Menunggu Percobaan Ulang' },
  sebagian_gagal: { text: 'text-amber-700 dark:text-amber-400', icon: AlertCircle, label: 'Sebagian Gagal' },
  terkirim: { text: 'text-emerald-700 dark:text-emerald-400', icon: CheckCircle2, label: 'Terkirim' },
  tidak_dapat_dipastikan: { text: 'text-amber-700 dark:text-amber-400', icon: AlertCircle, label: 'Tidak Dapat Dipastikan' },
  dibatalkan: { text: 'text-slate-500 dark:text-slate-400', icon: XCircle, label: 'Dibatalkan' },
  selesai_sebagian: { text: 'text-amber-700 dark:text-amber-400', icon: AlertCircle, label: 'Selesai Sebagian' },
  dibatalkan_rollback: { text: 'text-slate-500 dark:text-slate-400', icon: Info, label: 'Dibatalkan (Rollback)' },
  terjadwal: { text: 'text-[#0284C7] dark:text-sky-400', icon: Clock, label: 'Terjadwal' },
  kedaluwarsa: { text: 'text-rose-700 dark:text-rose-400', icon: Clock, label: 'Kedaluwarsa' },
  undangan_terkirim: { text: 'text-[#0284C7] dark:text-sky-400', icon: Info, label: 'Undangan Terkirim' },
  aktivasi_dibuka: { text: 'text-amber-700 dark:text-amber-400', icon: Clock, label: 'Tautan Dibuka' },
  siap_diundang: { text: 'text-slate-600 dark:text-slate-300', icon: Clock, label: 'Siap Diundang' },

  baru: { text: 'text-[#0284C7] dark:text-sky-400', icon: Info, label: 'Baru' },
  menunggu_penugasan: { text: 'text-amber-700 dark:text-amber-400', icon: Clock, label: 'Menunggu Penugasan' },
  menunggu_informasi_pengguna: { text: 'text-amber-700 dark:text-amber-400', icon: AlertCircle, label: 'Menunggu Info Pelapor' },
  menunggu_tindak_lanjut: { text: 'text-[#0284C7] dark:text-sky-400', icon: Clock, label: 'Menunggu Tindak Lanjut' },
  ditutup: { text: 'text-slate-600 dark:text-slate-400', icon: CheckCircle2, label: 'Ditutup' },
  belum_dikonfigurasi: { text: 'text-amber-700 dark:text-amber-400', icon: AlertCircle, label: 'Belum Dikonfigurasi' },
  investigasi: { text: 'text-amber-700 dark:text-amber-400', icon: AlertCircle, label: 'Investigasi' },
  eskalasi: { text: 'text-rose-700 dark:text-rose-400', icon: ShieldAlert, label: 'Eskalasi' },
  terbit: { text: 'text-emerald-700 dark:text-emerald-400', icon: CheckCircle2, label: 'Terbit' },
  arsip: { text: 'text-slate-500 dark:text-slate-400', icon: Info, label: 'Arsip' },
  terkonfigurasi: { text: 'text-[#0284C7] dark:text-sky-400', icon: Info, label: 'Terkonfigurasi' },
};

export function StatusIndicator({ status, customLabel }: { status: string; customLabel?: string }) {
  const normalized = status.toLowerCase();
  const cfg = STATUS_STYLE_MAP[normalized] ?? {
    text: 'text-slate-600 dark:text-slate-400',
    icon: Info,
    label: status.replace(/_/g, ' '),
  };
  const Icon = cfg.icon;
  return (
    <span className={`inline-flex items-center gap-1.5 text-xs font-semibold whitespace-nowrap ${cfg.text}`}>
      <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      <span>{customLabel ?? cfg.label}</span>
    </span>
  );
}

export function AlertBanner({
  tone = 'info',
  title,
  children,
  className = '',
}: {
  tone?: 'info' | 'success' | 'warning' | 'danger';
  title?: string;
  children: React.ReactNode;
  className?: string;
}) {
  const styles = {
    info: 'bg-sky-50/80 dark:bg-sky-950/30 border-sky-200 dark:border-sky-800/80 text-sky-950 dark:text-sky-100',
    success: 'bg-emerald-50/80 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800/80 text-emerald-950 dark:text-emerald-100',
    warning: 'bg-amber-50/80 dark:bg-amber-950/30 border-amber-200 dark:border-amber-800/80 text-amber-950 dark:text-amber-100',
    danger: 'bg-rose-50/80 dark:bg-rose-950/30 border-rose-200 dark:border-rose-800/80 text-rose-950 dark:text-rose-100',
  }[tone];
  const Icon = tone === 'success' ? CheckCircle2 : tone === 'warning' ? AlertCircle : tone === 'danger' ? ShieldAlert : Info;
  const iconColor = {
    info: 'text-[#0284C7] dark:text-sky-400',
    success: 'text-emerald-600 dark:text-emerald-400',
    warning: 'text-amber-600 dark:text-amber-400',
    danger: 'text-rose-600 dark:text-rose-400',
  }[tone];

  return (
    <div role={tone === 'danger' ? 'alert' : 'status'} className={`rounded-xl border p-4 flex items-start gap-3 text-xs sm:text-sm ${styles} ${className}`}>
      <Icon className={`w-4 h-4 shrink-0 mt-0.5 ${iconColor}`} aria-hidden="true" />
      <div className="min-w-0 flex-1 space-y-1">
        {title && <p className="font-bold leading-snug">{title}</p>}
        <div className="leading-relaxed">{children}</div>
      </div>
    </div>
  );
}

export function ProcessTracker({
  steps,
  currentIndex,
  branchLabel,
  branchTone = 'warning',
}: {
  steps: string[];
  currentIndex: number;
  branchLabel?: string | null;
  branchTone?: 'warning' | 'danger';
}) {
  return (
    <div className="rounded-xl border border-slate-900/[0.08] dark:border-white/[0.10] bg-white/85 dark:bg-[#111318]/90 backdrop-blur-md p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-400">
          Alur Siklus Hidup Dokumen Resmi
        </p>
        {branchLabel && (
          <Badge tone={branchTone === 'danger' ? 'rose' : 'amber'}>{branchLabel}</Badge>
        )}
      </div>
      <ol className="grid grid-cols-2 sm:grid-cols-5 gap-2">
        {steps.map((step, idx) => {
          const isCompleted = idx < currentIndex;
          const isCurrent = idx === currentIndex;
          return (
            <li
              key={step}
              className={`rounded-lg border px-3 py-2.5 flex items-center gap-2 text-xs ${
                isCurrent
                  ? 'border-[#0284C7] bg-sky-50/70 dark:bg-sky-950/40 text-[#0369A1] dark:text-sky-200 font-bold'
                  : isCompleted
                  ? 'border-emerald-200 dark:border-emerald-800/60 bg-emerald-50/50 dark:bg-emerald-950/20 text-emerald-800 dark:text-emerald-300 font-semibold'
                  : 'border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/50 text-slate-500 dark:text-slate-400'
              }`}
            >
              <span
                className={`w-5 h-5 rounded-md text-[11px] font-mono tabular-nums font-bold inline-flex items-center justify-center shrink-0 ${
                  isCurrent
                    ? 'bg-[#0284C7] text-white'
                    : isCompleted
                    ? 'bg-emerald-600 text-white'
                    : 'bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                }`}
              >
                {idx + 1}
              </span>
              <span className="truncate">{step}</span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

export function DataTable<T>({
  columns,
  rows,
  keyExtractor,
  onRowClick,
  emptyState,
}: {
  columns: { key: string; header: string; align?: 'left' | 'right'; render: (row: T) => React.ReactNode }[];
  rows: T[];
  keyExtractor: (row: T) => string;
  onRowClick?: (row: T) => void;
  emptyState?: React.ReactNode;
}) {
  if (rows.length === 0 && emptyState) {
    return <>{emptyState}</>;
  }
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-xs sm:text-sm tabular-nums">
        <thead className="bg-[#F8FAFC]/90 dark:bg-white/[0.04] border-y border-slate-900/[0.08] dark:border-white/[0.10] text-[11px] uppercase tracking-wider text-slate-600 dark:text-slate-400">
          <tr>
            {columns.map((c) => (
              <th key={c.key} className={`py-3 px-3.5 font-semibold ${c.align === 'right' ? 'text-right' : ''}`}>
                {c.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-900/[0.06] dark:divide-white/[0.08]">
          {rows.map((row) => (
            <tr
              key={keyExtractor(row)}
              onClick={onRowClick ? () => onRowClick(row) : undefined}
              className={onRowClick ? 'cursor-pointer hover:bg-sky-50/50 dark:hover:bg-white/[0.04] transition-colors' : ''}
            >
              {columns.map((c) => (
                <td key={c.key} className={`py-3.5 px-3.5 min-h-[44px] ${c.align === 'right' ? 'text-right' : ''}`}>
                  {c.render(row)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Pagination({
  page,
  totalItems,
  pageSize,
  onPageChange,
}: {
  page: number;
  totalItems: number;
  pageSize: number;
  onPageChange: (nextPage: number) => void;
}) {
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  if (totalPages <= 1) return null;
  const start = (page - 1) * pageSize + 1;
  const end = Math.min(totalItems, page * pageSize);

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-slate-900/[0.08] dark:border-white/[0.10] text-xs text-slate-600 dark:text-slate-400">
      <p className="tabular-nums">
        Menampilkan <span className="font-semibold text-slate-900 dark:text-white">{start}–{end}</span> dari{' '}
        <span className="font-semibold text-slate-900 dark:text-white">{totalItems}</span> data
      </p>
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          disabled={page <= 1}
          onClick={() => onPageChange(page - 1)}
          aria-label="Halaman sebelumnya"
          className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[36px] rounded-lg border border-slate-900/[0.12] dark:border-white/[0.12] bg-white/80 dark:bg-white/[0.05] disabled:opacity-40 hover:border-[#0284C7] cursor-pointer"
        >
          <ChevronLeft className="w-3.5 h-3.5" /> Sebelumnya
        </button>
        <span className="px-2 font-mono tabular-nums font-semibold">
          {page} / {totalPages}
        </span>
        <button
          type="button"
          disabled={page >= totalPages}
          onClick={() => onPageChange(page + 1)}
          aria-label="Halaman berikutnya"
          className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[36px] rounded-lg border border-slate-900/[0.12] dark:border-white/[0.12] bg-white/80 dark:bg-white/[0.05] disabled:opacity-40 hover:border-[#0284C7] cursor-pointer"
        >
          Berikutnya <ChevronRight className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
}
