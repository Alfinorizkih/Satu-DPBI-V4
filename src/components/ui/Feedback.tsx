import React from 'react';
import { AlertTriangle, ArrowLeft, Clock, LogIn, RefreshCw, ShieldAlert, WifiOff } from 'lucide-react';
import { GlassCard } from './DataDisplay';
import type { HttpErrorCode } from '../../lib/types';

const EMPTY_STATE_ASSETS: Record<
  'default' | 'search' | 'document' | 'email' | 'notification' | 'corrupt' | 'security',
  { src: string; alt: string }
> = {
  default: {
    src: '/assets/optimized/assets-berkastidakditemukan_8e127476.webp',
    alt: 'Ilustrasi berkas tidak ditemukan',
  },
  search: {
    src: '/assets/optimized/assets-pencarian_dc552672.webp',
    alt: 'Ilustrasi pencarian data',
  },
  document: {
    src: '/assets/optimized/assets-dokumen_524c5c68.webp',
    alt: 'Ilustrasi dokumen resmi',
  },
  email: {
    src: '/assets/optimized/assets-email_ffd9757b.webp',
    alt: 'Ilustrasi kotak email',
  },
  notification: {
    src: '/assets/optimized/assets-notifikasi_c67e12c7.webp',
    alt: 'Ilustrasi notifikasi',
  },
  corrupt: {
    src: '/assets/optimized/assets-berkasrusak_6e04609a.webp',
    alt: 'Ilustrasi berkas bermasalah',
  },
  security: {
    src: '/assets/optimized/assets-perisaikeamanan_5e82ff22.webp',
    alt: 'Ilustrasi keamanan akses',
  },
};

export function EmptyState({
  title,
  description,
  actionLabel,
  onAction,
  variant = 'default',
}: {
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
  variant?: 'default' | 'search' | 'document' | 'email' | 'notification' | 'corrupt' | 'security';
}) {
  const asset = EMPTY_STATE_ASSETS[variant] || EMPTY_STATE_ASSETS.default;
  return (
    <div className="relative overflow-hidden text-center pt-7 pb-8 px-6 border border-dashed border-slate-900/[0.14] dark:border-white/[0.14] rounded-xl bg-[#F8FAFC]/80 dark:bg-white/[0.03]">
      <div className="inline-flex items-end justify-center w-36 h-32 rounded-xl bg-white/85 dark:bg-white/[0.06] border border-slate-900/[0.08] dark:border-white/[0.10] overflow-hidden mb-4">
        <img
          src={asset.src}
          alt={asset.alt}
          width={112}
          height={112}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          className="w-28 h-28 object-contain object-bottom -mb-1 drop-shadow-xs"
        />
      </div>
      <p className="font-display text-base font-bold text-slate-900 dark:text-slate-100">{title}</p>
      <p className="text-sm text-slate-600 dark:text-slate-400 mt-1 max-w-md mx-auto leading-relaxed">{description}</p>
      {actionLabel && onAction && (
        <button
          type="button"
          onClick={onAction}
          className="motion-cta cursor-pointer mt-4 inline-flex items-center gap-2 px-4 py-2.5 min-h-[42px] rounded-lg bg-[#0284C7] hover:bg-[#0369A1] text-white text-sm font-semibold"
        >
          {actionLabel}
        </button>
      )}
    </div>
  );
}

export function Skeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div className="space-y-3" aria-busy="true" aria-label="Memuat data">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="h-12 rounded-xl skeleton-shimmer" />
      ))}
    </div>
  );
}

export const LoadingSkeleton = Skeleton;

export function SkeletonCard({ lines = 3 }: { lines?: number }) {
  return (
    <div className="glass-surface rounded-xl p-5 space-y-3" aria-busy="true" aria-label="Memuat kartu">
      <div className="h-4 w-24 rounded-md skeleton-shimmer" />
      <div className="h-5 w-3/4 rounded-md skeleton-shimmer" />
      {Array.from({ length: lines }).map((_, idx) => (
        <div key={idx} className={`h-3.5 rounded-md skeleton-shimmer ${idx === lines - 1 ? 'w-2/3' : 'w-full'}`} />
      ))}
    </div>
  );
}

export function SkeletonStats({ count = 4 }: { count?: number }) {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4" aria-busy="true" aria-label="Memuat statistik">
      {Array.from({ length: count }).map((_, idx) => (
        <div key={idx} className="glass-surface rounded-xl p-4 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="h-3.5 w-24 rounded-md skeleton-shimmer" />
            <div className="h-8 w-8 rounded-lg skeleton-shimmer" />
          </div>
          <div className="h-7 w-16 rounded-md skeleton-shimmer" />
          <div className="h-3 w-28 rounded-md skeleton-shimmer" />
        </div>
      ))}
    </div>
  );
}

export function SkeletonTable({ rows = 5, columns = 4 }: { rows?: number; columns?: number }) {
  return (
    <div className="glass-surface rounded-xl overflow-hidden" aria-busy="true" aria-label="Memuat tabel">
      <div className="px-4 py-3 border-b border-slate-900/[0.08] dark:border-white/[0.10] grid gap-3" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
        {Array.from({ length: columns }).map((_, c) => (
          <div key={c} className="h-3.5 rounded skeleton-shimmer" />
        ))}
      </div>
      <div className="divide-y divide-slate-900/[0.06] dark:divide-white/[0.08]">
        {Array.from({ length: rows }).map((_, r) => (
          <div key={r} className="px-4 py-3.5 grid gap-3 items-center" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
            {Array.from({ length: columns }).map((_, c) => (
              <div key={c} className={`h-4 rounded skeleton-shimmer ${c === 0 ? 'w-5/6' : 'w-3/4'}`} />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

export function SkeletonProfile() {
  return (
    <div className="glass-surface rounded-xl p-5 flex items-center gap-4" aria-busy="true" aria-label="Memuat profil">
      <div className="w-16 h-16 rounded-xl skeleton-shimmer shrink-0" />
      <div className="flex-1 min-w-0 space-y-2.5">
        <div className="h-5 w-48 max-w-full rounded-md skeleton-shimmer" />
        <div className="h-3.5 w-32 rounded-md skeleton-shimmer" />
        <div className="h-3 w-64 max-w-full rounded-md skeleton-shimmer" />
      </div>
    </div>
  );
}

export function SkeletonNews({ count = 6 }: { count?: number }) {
  return (
    <div className="space-y-6" aria-busy="true" aria-label="Memuat portal berita">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-8 glass-surface rounded-xl overflow-hidden">
          <div className="aspect-video w-full skeleton-shimmer" />
          <div className="p-5 space-y-3">
            <div className="h-4 w-28 rounded skeleton-shimmer" />
            <div className="h-7 w-5/6 rounded skeleton-shimmer" />
            <div className="h-4 w-full rounded skeleton-shimmer" />
            <div className="h-4 w-2/3 rounded skeleton-shimmer" />
          </div>
        </div>
        <div className="lg:col-span-4 glass-surface rounded-xl p-4 space-y-3">
          <div className="h-5 w-32 rounded skeleton-shimmer" />
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="pt-2.5 border-t border-slate-900/[0.06] dark:border-white/[0.08] space-y-1.5">
              <div className="h-4 w-full rounded skeleton-shimmer" />
              <div className="h-3 w-28 rounded skeleton-shimmer" />
            </div>
          ))}
        </div>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {Array.from({ length: Math.min(count, 6) }).map((_, i) => (
          <SkeletonCard key={i} lines={2} />
        ))}
      </div>
    </div>
  );
}

export function SkeletonDocumentList({ rows = 4 }: { rows?: number }) {
  return (
    <div className="space-y-2.5" aria-busy="true" aria-label="Memuat daftar dokumen">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="glass-surface rounded-xl p-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0 flex-1">
            <div className="w-10 h-10 rounded-lg skeleton-shimmer shrink-0" />
            <div className="space-y-2 flex-1 min-w-0">
              <div className="h-4 w-56 max-w-full rounded skeleton-shimmer" />
              <div className="h-3 w-36 rounded skeleton-shimmer" />
            </div>
          </div>
          <div className="h-8 w-20 rounded-lg skeleton-shimmer shrink-0" />
        </div>
      ))}
    </div>
  );
}

export function DataErrorState({
  title = 'Gagal Memuat Data',
  message = 'Terjadi gangguan sementara saat mengambil data dari server. Silakan coba lagi.',
  onRetry,
  retryLabel = 'Muat Ulang',
}: {
  title?: string;
  message?: string;
  onRetry?: () => void;
  retryLabel?: string;
}) {
  return (
    <div
      role="alert"
      className="glass-panel-readable rounded-xl border border-rose-200 dark:border-rose-900/70 p-6 text-center space-y-3"
    >
      <div className="w-11 h-11 rounded-xl bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 text-rose-600 dark:text-rose-400 inline-flex items-center justify-center mx-auto">
        <AlertTriangle className="w-5 h-5" aria-hidden="true" />
      </div>
      <div className="space-y-1">
        <p className="font-display text-base font-bold text-slate-900 dark:text-white">{title}</p>
        <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 max-w-md mx-auto leading-relaxed">{message}</p>
      </div>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="motion-cta cursor-pointer inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] rounded-lg bg-[#0284C7] hover:bg-[#0369A1] text-white text-xs font-semibold"
        >
          <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
          <span>{retryLabel}</span>
        </button>
      )}
    </div>
  );
}

const ERROR_DEFAULTS: Record<HttpErrorCode, { title: string; message: string; asset: string; alt: string }> = {
  400: {
    title: 'Permintaan Tidak Valid (400)',
    message: 'Format permintaan atau parameter yang dikirim tidak dapat dipahami oleh sistem. Periksa kembali masukan Anda.',
    asset: '/assets/optimized/assets-error2_baeeb2b7.webp',
    alt: 'Ilustrasi validasi permintaan',
  },
  401: {
    title: 'Autentikasi Diperlukan (401)',
    message: 'Anda belum masuk ke portal SATU DPBI. Silakan masuk terlebih dahulu menggunakan akun resmi Anda.',
    asset: '/assets/optimized/assets-perisaikeamanan_5e82ff22.webp',
    alt: 'Ilustrasi perisai keamanan',
  },
  403: {
    title: 'Akses Ditolak — Hak Akses RBAC (403)',
    message: 'Peran atau delegasi aktif Anda tidak memiliki kewenangan untuk mengakses halaman atau tindakan ini.',
    asset: '/assets/optimized/assets-perisaikeamanan_5e82ff22.webp',
    alt: 'Ilustrasi akses terbatas',
  },
  404: {
    title: 'Halaman atau Data Tidak Ditemukan (404)',
    message: 'Tautan atau catatan yang Anda cari tidak tersedia, telah dipindahkan, atau sudah diarsipkan.',
    asset: '/assets/optimized/assets-error_be995b32.webp',
    alt: 'Ilustrasi halaman tidak ditemukan',
  },
  410: {
    title: 'Formulir atau Tautan Ditutup (410 Gone)',
    message: 'Tautan atau formulir ini sudah kedaluwarsa, mencapai kuota, atau ditutup permanen oleh pengelola.',
    asset: '/assets/optimized/assets-error_be995b32.webp',
    alt: 'Ilustrasi tautan tidak lagi tersedia',
  },
  419: {
    title: 'Sesi atau Token Telah Kedaluwarsa (419)',
    message: 'Demi keamanan data organisasi, sesi Anda telah berakhir atau diakhiri karena tidak ada aktivitas. Silakan masuk kembali.',
    asset: '/assets/optimized/assets-menunggu_3c2d2fc0.webp',
    alt: 'Ilustrasi sesi berakhir',
  },
  422: {
    title: 'Data Masukan Tidak Valid (422)',
    message: 'Beberapa kolom wajib belum lengkap atau format data tidak memenuhi ketentuan validasi sistem.',
    asset: '/assets/optimized/assets-error2_baeeb2b7.webp',
    alt: 'Ilustrasi data masukan tidak valid',
  },
  429: {
    title: 'Terlalu Banyak Permintaan (429)',
    message: 'Sistem mendeteksi frekuensi permintaan yang terlalu tinggi. Mohon tunggu beberapa saat sebelum mencoba lagi.',
    asset: '/assets/optimized/assets-menunggu_3c2d2fc0.webp',
    alt: 'Ilustrasi jeda permintaan',
  },
  500: {
    title: 'Kesalahan Layanan Internal (500)',
    message: 'Terjadi gangguan sementara saat memproses permintaan Anda. Kejadian ini telah dicatat oleh sistem.',
    asset: '/assets/optimized/assets-kesalahanserver_a35b49e3.webp',
    alt: 'Ilustrasi kesalahan server',
  },
  502: {
    title: 'Gateway Bermasalah (502)',
    message: 'Layanan penghubung menerima respons tidak valid dari server aplikasi. Silakan muat ulang dalam beberapa saat.',
    asset: '/assets/optimized/assets-kesalahanserver_a35b49e3.webp',
    alt: 'Ilustrasi gangguan penghubung',
  },
  503: {
    title: 'Layanan Sedang Dalam Pemeliharaan (503)',
    message: 'Portal sedang dalam pemeliharaan terjadwal atau beban sistem sedang penuh. Seluruh data tersimpan dengan aman.',
    asset: '/assets/optimized/assets-maintence_458a58a9.webp',
    alt: 'Ilustrasi pemeliharaan sistem',
  },
};

export function ErrorView({
  code,
  title,
  message,
  description,
  eta,
  contact,
  phone,
  infoUrl,
  logoUrl,
  illustration,
  maintenanceTheme,
  scheduleWindow,
  referenceId,
  loginLabel,
  onBack,
  onLogin,
  onRetry,
  onLogout,
  onReportIssue,
  hideRecoveryHint = false,
}: {
  code: HttpErrorCode;
  title?: string;
  message?: string;
  description?: string;
  eta?: string;
  contact?: string;
  phone?: string;
  infoUrl?: string;
  logoUrl?: string;
  illustration?: string;
  maintenanceTheme?: string;
  scheduleWindow?: string;
  referenceId?: string;
  loginLabel?: string;
  onBack?: () => void;
  onLogin?: () => void;
  onRetry?: () => void;
  onLogout?: () => void;
  onReportIssue?: () => void;
  hideRecoveryHint?: boolean;
}) {
  const defaults = ERROR_DEFAULTS[code];
  const cleanDescription = description?.trim() || '';
  const cleanEta = eta?.trim() || '';
  const cleanContact = contact?.trim() || '';
  const cleanPhone = phone?.trim() || '';
  const cleanSchedule = scheduleWindow?.trim() || '';
  const rawInfoUrl = infoUrl?.trim() || '';
  const safeInfoUrl =
    rawInfoUrl &&
    (rawInfoUrl.startsWith('https://') ||
      rawInfoUrl.startsWith('http://') ||
      (rawInfoUrl.startsWith('/') && !rawInfoUrl.startsWith('//')))
      ? rawInfoUrl
      : '';
  const activeHeaderBg =
    maintenanceTheme === 'teal' || maintenanceTheme === 'sky'
      ? 'bg-[#0C4A6E]'
      : maintenanceTheme === 'amber'
      ? 'bg-amber-900'
      : maintenanceTheme === 'slate'
      ? 'bg-slate-800'
      : 'bg-slate-900';
  const activeIllustrationSrc =
    code === 503
      ? illustration === 'maintenance_alt'
        ? '/assets/optimized/assets-maintence_458a58a9.webp'
        : illustration === 'minimal'
        ? null
        : defaults.asset
      : defaults.asset;
  const activeLogoSrc = logoUrl?.trim() || '/assets/optimized/icon-utama_7bb14cc7.webp';
  return (
    <div className="min-h-[65vh] flex items-center justify-center p-4 sm:p-6">
      <GlassCard className="max-w-lg w-full overflow-hidden text-center">
        {code === 503 && (
          <div className={`px-5 py-3 ${activeHeaderBg} text-white flex items-center justify-between gap-3 text-left`}>
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="h-7 w-7 aspect-square rounded-lg bg-white p-0.5 inline-flex items-center justify-center shrink-0">
                <img
                  src={activeLogoSrc}
                  alt="SATU DPBI"
                  width={24}
                  height={24}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-contain"
                />
              </span>
              <span className="text-xs font-semibold truncate text-slate-200">Pemeliharaan Layanan</span>
            </div>
            <span className="font-mono text-[11px] font-bold px-2 py-0.5 rounded bg-sky-500/20 text-sky-300 border border-sky-400/30 shrink-0">
              HTTP 503
            </span>
          </div>
        )}
        {activeIllustrationSrc && (
          <div className="bg-[#F8FAFC] dark:bg-white/[0.03] border-b border-slate-900/[0.08] dark:border-white/[0.10] pt-6 px-6 pb-0 flex flex-col items-center">
            <img
              src={activeIllustrationSrc}
              alt={defaults.alt}
              referrerPolicy="no-referrer"
              className="w-36 h-36 sm:w-40 sm:h-40 object-contain object-bottom -mb-1 drop-shadow-sm motion-char-float"
            />
          </div>
        )}
        <div className="p-6 sm:p-8 space-y-4">
          <div>
            <p className="font-mono text-2xl font-bold text-[#0284C7] dark:text-sky-400 tabular-nums">{code}</p>
            <h1 className="font-display text-xl font-bold text-slate-900 dark:text-white mt-1">
              {title || defaults.title}
            </h1>
            <p className="text-sm text-slate-600 dark:text-slate-400 mt-2 leading-relaxed">
              {message || defaults.message}
            </p>
            {cleanDescription && (
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-2 leading-relaxed whitespace-pre-line">
                {cleanDescription}
              </p>
            )}
          </div>

        {(cleanEta || cleanContact || cleanPhone || cleanSchedule || safeInfoUrl) && (
          <div className="rounded-lg bg-sky-50/70 dark:bg-sky-950/30 border border-sky-200/80 dark:border-sky-800 p-3 text-left text-xs text-slate-700 dark:text-slate-300 space-y-1">
            {cleanSchedule && (
              <p>
                <span className="font-semibold text-slate-900 dark:text-white">Jadwal Pemeliharaan:</span> {cleanSchedule}
              </p>
            )}
            {cleanEta && (
              <p>
                <span className="font-semibold text-slate-900 dark:text-white">Estimasi Selesai:</span> {cleanEta}
              </p>
            )}
            {cleanContact && (
              <p>
                <span className="font-semibold text-slate-900 dark:text-white">Kontak Bantuan:</span> {cleanContact}
              </p>
            )}
            {cleanPhone && (
              <p>
                <span className="font-semibold text-slate-900 dark:text-white">Telepon / WhatsApp Resmi:</span> {cleanPhone}
              </p>
            )}
            {safeInfoUrl && (
              <p className="pt-1">
                <a
                  href={safeInfoUrl}
                  target={safeInfoUrl.startsWith('http') ? '_blank' : undefined}
                  rel={safeInfoUrl.startsWith('http') ? 'noopener noreferrer' : undefined}
                  className="font-semibold text-[#0284C7] hover:underline"
                >
                  Baca Pemberitahuan Resmi →
                </a>
              </p>
            )}
          </div>
        )}

        {referenceId && (
          <p className="text-xs font-mono text-slate-500 dark:text-slate-400">
            Kode Referensi Kejadian: <span className="font-semibold text-slate-800 dark:text-slate-200">{referenceId}</span>
          </p>
        )}

        {!hideRecoveryHint && (
          <div className="rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700 p-3 text-left text-xs text-slate-600 dark:text-slate-300 space-y-1">
            <p className="font-semibold text-slate-800 dark:text-slate-100">Langkah Pemulihan yang Disarankan:</p>
            <p>
              {code === 401 || code === 419
                ? 'Masuk kembali ke portal. Jika Anda sedang mengisi formulir Proposal atau LKL, draf lokal Anda tetap tersimpan otomatis.'
                : code === 403
                ? 'Pastikan Anda menggunakan akun dengan peran yang sesuai atau hubungi Koordinator/Sekretariat bila memerlukan delegasi akses.'
                : code === 410
                ? 'Tautan formulir atau undangan sudah berakhir dan tidak menerima pengisian baru. Hubungi panitia atau pengelola bila memerlukan tautan pengganti.'
                : code === 503
                ? 'Operasi perubahan data ditangguhkan sementara oleh pengelola sistem. Muat ulang halaman beberapa saat lagi atau hubungi Sekretariat.'
                : 'Muat ulang halaman atau kembali ke Beranda. Bila kendala berulang, kirimkan laporan melalui Pusat Kendala.'}
            </p>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
          {(code === 401 || code === 419 || code === 503) && onLogin && (
            <button
              type="button"
              onClick={onLogin}
              className="inline-flex items-center gap-2 px-5 py-2.5 min-h-[42px] rounded-lg bg-[#0284C7] hover:bg-[#0369A1] text-white text-sm font-semibold transition-colors cursor-pointer"
            >
              <LogIn className="w-4 h-4" /> {loginLabel || 'Masuk Kembali'}
            </button>
          )}
          {onRetry && (
            <button
              type="button"
              onClick={onRetry}
              className="motion-cta inline-flex items-center gap-2 px-4 py-2.5 min-h-[42px] rounded-lg border border-slate-900/[0.12] dark:border-white/[0.14] bg-white/85 dark:bg-white/[0.06] text-[#0F172A] dark:text-[#F8FAFC] text-sm font-semibold hover:border-[#0284C7] cursor-pointer"
            >
              <RefreshCw className="w-4 h-4" /> Coba Lagi
            </button>
          )}
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              className={`motion-cta inline-flex items-center gap-2 px-5 py-2.5 min-h-[42px] rounded-lg text-sm font-semibold transition-colors cursor-pointer ${
                (code === 401 || code === 419 || code === 503) && onLogin
                  ? 'border border-slate-900/[0.12] dark:border-white/[0.14] bg-white/85 dark:bg-white/[0.06] text-[#0F172A] dark:text-[#F8FAFC] hover:border-[#0284C7]'
                  : 'bg-[#0284C7] hover:bg-[#0369A1] text-white'
              }`}
            >
              <ArrowLeft className="w-4 h-4" /> Kembali ke Halaman Utama
            </button>
          )}
          {onLogout && (
            <button
              type="button"
              onClick={onLogout}
              className="motion-cta inline-flex items-center gap-1.5 px-4 py-2.5 min-h-[42px] rounded-lg border border-slate-900/[0.12] dark:border-white/[0.14] bg-white/85 dark:bg-white/[0.06] text-xs font-semibold text-[#0F172A] dark:text-[#F8FAFC] hover:border-rose-400 hover:text-rose-600 dark:hover:text-rose-400 cursor-pointer"
            >
              Keluar Akun
            </button>
          )}
          {onReportIssue && (
            <button
              type="button"
              onClick={onReportIssue}
              className="motion-cta inline-flex items-center gap-1.5 px-4 py-2.5 min-h-[42px] rounded-lg border border-slate-900/[0.12] dark:border-white/[0.14] bg-white/85 dark:bg-white/[0.06] text-xs font-semibold text-[#0F172A] dark:text-[#F8FAFC] hover:border-[#0284C7] cursor-pointer"
            >
              Laporkan Kendala
            </button>
          )}
        </div>
        </div>
      </GlassCard>
    </div>
  );
}

export const ErrorState = ErrorView;

export function AccountPendingView({ onBack }: { onBack: () => void }) {
  return (
    <div className="min-h-[65vh] flex items-center justify-center p-4 sm:p-6">
      <GlassCard className="max-w-lg w-full overflow-hidden text-center">
        <div className="bg-[#F8FAFC] dark:bg-white/[0.03] border-b border-slate-900/[0.08] dark:border-white/[0.10] pt-6 px-6 pb-0 flex justify-center">
          <img
            src="/assets/optimized/assets-menunggu_3c2d2fc0.webp"
            alt="Ilustrasi menunggu persetujuan akun"
            width={160}
            height={160}
            decoding="async"
            referrerPolicy="no-referrer"
            className="w-36 h-36 sm:w-40 sm:h-40 object-contain object-bottom -mb-1 drop-shadow-sm motion-char-float"
          />
        </div>
        <div className="p-6 sm:p-8 space-y-4">
          <h1 className="font-display text-xl font-bold text-slate-900 dark:text-white">
            Akun Menunggu Persetujuan
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
            Pendaftaran akun Anda telah tercatat dan saat ini sedang dalam proses peninjauan oleh Sekretariat Nasional DPBI. Anda akan menerima pemberitahuan setelah akun diaktifkan.
          </p>
          <button
            type="button"
            onClick={onBack}
            className="motion-cta cursor-pointer px-5 py-2.5 min-h-[44px] rounded-lg bg-[#0284C7] hover:bg-[#0369A1] text-white text-sm font-semibold"
          >
            Kembali ke Portal Masuk
          </button>
        </div>
      </GlassCard>
    </div>
  );
}

export function OfflineBanner({ onRetry }: { onRetry?: () => void }) {
  return (
    <div
      role="alert"
      className="bg-rose-600 text-white px-4 py-2 text-xs flex items-center justify-center gap-3 no-print"
    >
      <WifiOff className="w-4 h-4 shrink-0" />
      <span>Koneksi jaringan terputus atau layanan sedang tidak dapat dijangkau. Perubahan belum tentu tersimpan.</span>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="px-2.5 py-1 rounded-lg bg-white/20 hover:bg-white/30 font-semibold whitespace-nowrap"
        >
          Coba Sambungkan
        </button>
      )}
    </div>
  );
}

export function FormErrorSummary({ errors }: { errors: string[] }) {
  if (errors.length === 0) return null;
  return (
    <div role="alert" className="rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 p-3.5 text-xs text-rose-800 dark:text-rose-200 space-y-1">
      <p className="font-bold">Periksa kembali kolom berikut sebelum melanjutkan:</p>
      <ul className="list-disc pl-4 space-y-0.5">
        {errors.map((err, idx) => (
          <li key={idx}>{err}</li>
        ))}
      </ul>
    </div>
  );
}
