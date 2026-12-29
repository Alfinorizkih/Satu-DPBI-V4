import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  Calendar,
  Download,
  ExternalLink,
  FileText,
  Lock,
  ShieldAlert,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { ApiError, apiGet, apiUrl } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { formatTanggalIndonesia } from '../lib/rbac';
import { PublicFooter, PublicNavbar, PublicPageBanner } from '../components/public/PublicChrome';
import { GlassCard, LoadingSkeleton } from '../components/ui';

interface SharedDocumentPayload {
  share: {
    id: string;
    visibility: 'public' | 'login' | 'role';
    allowedRoles: string[];
    expiresAt: string | null;
    createdAt: string;
  };
  document: {
    id: string;
    documentNumber: string;
    title: string;
    category: string;
    status: string;
    issuedDate: string | null;
    ownerName: string;
    issuerName: string;
    version: string | null;
    classification: string;
    hasFile: boolean;
    fileName: string | null;
  };
}

const VISIBILITY_LABELS: Record<'public' | 'login' | 'role', string> = {
  public: 'Akses Terbuka Publik',
  login: 'Khusus Pengguna Masuk Portal',
  role: 'Terbatas Peran Khusus',
};

export function SharedDocumentViewerPage({ token }: { token: string }) {
  const { user, navigate, setPendingRedirectPath } = useAuth();
  const [data, setData] = useState<SharedDocumentPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [errState, setErrState] = useState<{
    status: number;
    message: string;
    requiresAuth?: boolean;
    allowedRoles?: string[];
  } | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setErrState(null);
    apiGet<SharedDocumentPayload>(`/api/public/share/${encodeURIComponent(token)}`, true)
      .then((res) => {
        if (cancelled) return;
        setData(res);
        if (res.document?.title) {
          document.title = `${res.document.title} — Tautan Berbagi SATU DPBI`;
        }
      })
      .catch((err) => {
        if (cancelled) return;
        setData(null);
        if (err instanceof ApiError) {
          const payload = (err.payload || {}) as Record<string, unknown>;
          setErrState({
            status: err.status,
            message: err.message,
            requiresAuth: Boolean(payload.requiresAuth) || err.status === 401,
            allowedRoles: Array.isArray(payload.allowedRoles) ? payload.allowedRoles.map(String) : undefined,
          });
        } else {
          setErrState({
            status: 500,
            message: err instanceof Error ? err.message : 'Gagal memuat dokumen berbagi.',
          });
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [token, user?.id]);

  const pdfUrl = apiUrl(`/api/public/share/${encodeURIComponent(token)}/pdf`);

  const handleLoginRedirect = () => {
    setPendingRedirectPath(`/share/dokumen/${encodeURIComponent(token)}`);
    navigate('/login');
  };

  return (
    <div className="min-h-screen flex flex-col bg-white dark:bg-[#09090B] text-[#0F172A] dark:text-[#F8FAFC]">
      <PublicNavbar />
      <PublicPageBanner
        compact
        eyebrow="Tautan Berbagi Dokumen Terkendali"
        title={data?.document?.title || 'Pratinjau Dokumen Resmi DPBI'}
        subtitle="Akses dokumen melalui tautan berbagi terverifikasi dengan audit akses dan kedaluwarsa otomatis."
        breadcrumbs={[
          { label: 'Beranda', path: '/' },
          { label: 'Verifikasi', path: '/verify' },
          { label: 'Tautan Berbagi' },
        ]}
        rightSlot={
          <button
            type="button"
            onClick={() => navigate(user ? '/pusat-dokumen' : '/verify')}
            className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] rounded-xl border border-slate-900/[0.12] dark:border-white/[0.15] bg-white/85 dark:bg-white/[0.06] hover:border-[#0284C7] text-xs font-semibold cursor-pointer whitespace-nowrap"
          >
            <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{user ? 'Kembali ke Pusat Dokumen' : 'Portal Verifikasi'}</span>
          </button>
        }
      />

      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 pt-6 pb-14 space-y-6 motion-page-enter">
        {loading ? (
          <LoadingSkeleton rows={6} />
        ) : errState ? (
          <GlassCard className="p-6 sm:p-8 max-w-2xl mx-auto text-center space-y-4">
            <div className="w-12 h-12 rounded-2xl bg-sky-50 dark:bg-sky-950/50 border border-sky-200/80 dark:border-sky-800/70 text-[#0284C7] flex items-center justify-center mx-auto">
              {errState.requiresAuth || errState.status === 401 ? (
                <Lock className="w-6 h-6" aria-hidden="true" />
              ) : (
                <ShieldAlert className="w-6 h-6 text-amber-600 dark:text-amber-400" aria-hidden="true" />
              )}
            </div>
            <div className="space-y-1.5">
              <h2 className="font-display text-xl font-bold text-slate-900 dark:text-white">
                {errState.status === 401
                  ? 'Autentikasi Diperlukan untuk Membuka Dokumen'
                  : errState.status === 403
                  ? 'Akses Dokumen Dibatasi Peran'
                  : errState.status === 410
                  ? 'Tautan Berbagi Sudah Kedaluwarsa atau Dicabut'
                  : 'Tautan Berbagi Tidak Ditemukan'}
              </h2>
              <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                {errState.message}
              </p>
              {errState.allowedRoles && errState.allowedRoles.length > 0 && (
                <p className="text-xs text-slate-500 dark:text-slate-400 pt-1">
                  Peran yang diizinkan: <strong className="text-slate-800 dark:text-slate-200">{errState.allowedRoles.join(', ')}</strong>
                </p>
              )}
            </div>
            <div className="flex flex-wrap justify-center gap-2.5 pt-2">
              {errState.status === 401 && (
                <button
                  type="button"
                  onClick={handleLoginRedirect}
                  className="px-4 py-2.5 rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white text-xs font-semibold cursor-pointer"
                >
                  Masuk untuk Membuka Dokumen
                </button>
              )}
              <button
                type="button"
                onClick={() => navigate('/')}
                className="px-4 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold hover:border-[#0284C7] cursor-pointer"
              >
                Kembali ke Beranda
              </button>
            </div>
          </GlassCard>
        ) : data ? (
          <>
            <GlassCard className="p-5 sm:p-6 space-y-4">
              <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4 border-b border-slate-200/80 dark:border-slate-800 pb-4">
                <div className="space-y-1.5 min-w-0">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="inline-flex items-center gap-1.5 font-semibold text-[#0284C7] dark:text-sky-400">
                      <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>{VISIBILITY_LABELS[data.share.visibility] || 'Tautan Terkendali'}</span>
                    </span>
                    <span className="text-slate-400">·</span>
                    <span className="font-mono text-slate-600 dark:text-slate-300">{data.document.documentNumber}</span>
                  </div>
                  <h2 className="font-display text-xl sm:text-2xl font-bold text-slate-900 dark:text-white">
                    {data.document.title}
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Kategori: <strong className="text-slate-800 dark:text-slate-200">{data.document.category}</strong> ·{' '}
                    Penerbit: <strong className="text-slate-800 dark:text-slate-200">{data.document.issuerName}</strong>
                    {data.document.version ? ` · Versi ${data.document.version}` : ''}
                  </p>
                </div>

                {data.document.hasFile && (
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <a
                      href={pdfUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold hover:border-[#0284C7]"
                    >
                      <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Buka Tab Penuh</span>
                    </a>
                    <a
                      href={pdfUrl}
                      download={data.document.fileName || `${data.document.documentNumber || 'dokumen-dpbi'}.pdf`}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white text-xs font-semibold"
                    >
                      <Download className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Unduh PDF</span>
                    </a>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                <div className="p-3 rounded-xl bg-[#F8FAFC] dark:bg-white/[0.04] border border-slate-900/[0.08] dark:border-white/[0.10] flex items-center gap-2.5">
                  <Calendar className="w-4 h-4 text-[#0284C7] shrink-0" aria-hidden="true" />
                  <div>
                    <p className="text-slate-500 dark:text-slate-400">Tanggal Terbit</p>
                    <p className="font-semibold text-slate-900 dark:text-white tabular-nums">
                      {data.document.issuedDate ? formatTanggalIndonesia(data.document.issuedDate) : 'Tercatat Sistem'}
                    </p>
                  </div>
                </div>
                <div className="p-3 rounded-xl bg-[#F8FAFC] dark:bg-white/[0.04] border border-slate-900/[0.08] dark:border-white/[0.10] flex items-center gap-2.5">
                  <Users className="w-4 h-4 text-[#0284C7] shrink-0" aria-hidden="true" />
                  <div>
                    <p className="text-slate-500 dark:text-slate-400">Kebijakan Tautan</p>
                    <p className="font-semibold text-slate-900 dark:text-white">
                      {data.share.visibility === 'role' && data.share.allowedRoles.length > 0
                        ? `Peran: ${data.share.allowedRoles.join(', ')}`
                        : VISIBILITY_LABELS[data.share.visibility]}
                    </p>
                  </div>
                </div>
                <div className="p-3 rounded-xl bg-[#F8FAFC] dark:bg-white/[0.04] border border-slate-900/[0.08] dark:border-white/[0.10] flex items-center gap-2.5">
                  <FileText className="w-4 h-4 text-[#0284C7] shrink-0" aria-hidden="true" />
                  <div>
                    <p className="text-slate-500 dark:text-slate-400">Berlaku Hingga</p>
                    <p className="font-semibold text-slate-900 dark:text-white tabular-nums">
                      {data.share.expiresAt ? formatTanggalIndonesia(data.share.expiresAt, true) : 'Tanpa Kedaluwarsa'}
                    </p>
                  </div>
                </div>
              </div>
            </GlassCard>

            {data.document.hasFile ? (
              <GlassCard className="p-3 sm:p-4">
                <iframe
                  src={pdfUrl}
                  title={`Pratinjau ${data.document.title}`}
                  className="w-full h-[640px] rounded-xl border border-slate-200 dark:border-slate-800 bg-white"
                />
              </GlassCard>
            ) : (
              <GlassCard className="p-6 text-center text-sm text-slate-600 dark:text-slate-300">
                Berkas lampiran PDF tidak terlampir pada metadata dokumen ini.
              </GlassCard>
            )}
          </>
        ) : null}
      </main>

      <PublicFooter />
    </div>
  );
}
