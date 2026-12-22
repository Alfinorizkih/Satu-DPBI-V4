import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  BookOpen,
  Calendar,
  Download,
  ExternalLink,
  FileText,
  Filter,
  FolderOpen,
  LogIn,
  Search,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { ApiError, apiGet, apiUrl } from '../lib/api';
import { formatTanggalIndonesia } from '../lib/rbac';
import type { HttpErrorCode, PublicDocumentSopItem } from '../lib/types';
import { PublicFooter, PublicNavbar } from '../components/public/PublicChrome';
import { EmptyState, ErrorView, GlassCard, LoadingSkeleton } from '../components/ui';

export function PublicDocsPortalPage({
  initialMode = 'dokumen',
  slug,
}: {
  initialMode?: 'dokumen' | 'sop';
  slug?: string;
}) {
  const { user, navigate } = useAuth();
  const [activeTab, setActiveTab] = useState<'dokumen' | 'sop'>(initialMode);
  const [items, setItems] = useState<PublicDocumentSopItem[]>([]);
  const [listLoading, setListLoading] = useState(!slug);
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [unitFilter, setUnitFilter] = useState('all');

  const [detailDoc, setDetailDoc] = useState<PublicDocumentSopItem | null>(null);
  const [detailLoading, setDetailLoading] = useState(Boolean(slug));
  const [detailError, setDetailError] = useState<{ code: HttpErrorCode; message: string } | null>(null);

  useEffect(() => {
    setActiveTab(initialMode);
  }, [initialMode]);

  useEffect(() => {
    if (slug) return;
    let active = true;
    setListLoading(true);
    const endpoint = activeTab === 'sop' ? '/api/public/sop' : '/api/public/documents';
    apiGet<{ items: PublicDocumentSopItem[] }>(endpoint)
      .then((res) => {
        if (!active) return;
        setItems(res.items || []);
      })
      .catch(() => {
        if (active) setItems([]);
      })
      .finally(() => {
        if (active) setListLoading(false);
      });
    return () => {
      active = false;
    };
  }, [activeTab, slug]);

  useEffect(() => {
    if (!slug) {
      setDetailDoc(null);
      setDetailError(null);
      return;
    }
    let active = true;
    setDetailLoading(true);
    setDetailError(null);
    const endpoint =
      activeTab === 'sop'
        ? `/api/public/sop/${encodeURIComponent(slug)}`
        : `/api/public/documents/${encodeURIComponent(slug)}`;

    apiGet<{ ok: boolean; document: PublicDocumentSopItem }>(endpoint)
      .then((res) => {
        if (!active) return;
        setDetailDoc(res.document || null);
      })
      .catch((err) => {
        if (!active) return;
        if (err instanceof ApiError) {
          const validCode: HttpErrorCode =
            err.status === 401 || err.status === 403 || err.status === 404 || err.status === 410
              ? err.status
              : 404;
          setDetailError({
            code: validCode,
            message: err.message,
          });
        } else {
          setDetailError({
            code: 404,
            message: 'Dokumen publik tidak ditemukan atau tidak tersedia.',
          });
        }
      })
      .finally(() => {
        if (active) setDetailLoading(false);
      });

    return () => {
      active = false;
    };
  }, [slug, activeTab]);

  const categories = useMemo(
    () => Array.from(new Set(items.map((i) => i.category).filter(Boolean))).sort(),
    [items]
  );

  const units = useMemo(
    () => Array.from(new Set(items.map((i) => i.unitBidang).filter(Boolean))).sort(),
    [items]
  );

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return items.filter((item) => {
      if (categoryFilter !== 'all' && item.category !== categoryFilter) return false;
      if (unitFilter !== 'all' && item.unitBidang !== unitFilter) return false;
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        String(item.documentNumber || '').toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q) ||
        item.unitBidang.toLowerCase().includes(q) ||
        String(item.summary || '').toLowerCase().includes(q)
      );
    });
  }, [items, categoryFilter, unitFilter, searchQuery]);

  if (slug) {
    if (detailLoading) {
      return (
        <div className="min-h-screen flex flex-col bg-[#F8FAFC] dark:bg-[#090D16]">
          <PublicNavbar />
          <main className="flex-1 max-w-5xl w-full mx-auto px-4 sm:px-6 py-8 sm:py-12">
            <LoadingSkeleton rows={6} />
          </main>
          <PublicFooter />
        </div>
      );
    }

    if (detailError || !detailDoc) {
      return (
        <div className="min-h-screen flex flex-col bg-[#F8FAFC] dark:bg-[#090D16]">
          <PublicNavbar />
          <main className="flex-1">
            <ErrorView
              code={detailError?.code || 404}
              message={detailError?.message}
              onLogin={
                detailError?.code === 401 && !user
                  ? () => navigate('/login')
                  : undefined
              }
              onBack={() => navigate(activeTab === 'sop' ? '/pustaka-sop' : '/pustaka-dokumen')}
            />
          </main>
          <PublicFooter />
        </div>
      );
    }

    const pdfInlineUrl = detailDoc.pdfUrl ? apiUrl(detailDoc.pdfUrl) : null;
    const pdfDownloadUrl = detailDoc.pdfUrl ? apiUrl(`${detailDoc.pdfUrl}?download=1`) : null;

    return (
      <div className="min-h-screen flex flex-col bg-[#F8FAFC] dark:bg-[#090D16] text-slate-900 dark:text-slate-100">
        <PublicNavbar />
        <main className="flex-1 max-w-5xl w-full mx-auto px-4 sm:px-6 py-8 sm:py-10 space-y-6 motion-page-enter">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => navigate(detailDoc.isSop ? '/pustaka-sop' : '/pustaka-dokumen')}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0284C7] hover:underline cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Kembali ke {detailDoc.isSop ? 'Pustaka SOP' : 'Pustaka Dokumen'}</span>
            </button>

            {detailDoc.verificationId && (
              <button
                type="button"
                onClick={() => navigate(`/verify/${encodeURIComponent(detailDoc.verificationId!)}`)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:border-[#0284C7] cursor-pointer"
              >
                <ShieldCheck className="w-3.5 h-3.5 text-[#0284C7]" aria-hidden="true" />
                <span>Verifikasi Keaslian ({detailDoc.verificationId})</span>
              </button>
            )}
          </div>

          {detailDoc.isRevoked && (
            <div
              role="alert"
              className="rounded-xl border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 p-4 sm:p-5 flex items-start gap-3"
            >
              <ShieldAlert className="w-5 h-5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" aria-hidden="true" />
              <div className="space-y-1 text-xs sm:text-sm">
                <p className="font-bold text-rose-900 dark:text-rose-200 uppercase tracking-wide">
                  DICABUT — TIDAK BERLAKU LAGI
                </p>
                <p className="text-rose-800 dark:text-rose-300 leading-relaxed">
                  {detailDoc.revocationReasonPublic ||
                    'Dokumen ini telah dicabut secara resmi oleh Sekretariat / Super Admin dan tidak lagi memiliki kekuatan berlaku.'}
                </p>
              </div>
            </div>
          )}

          <GlassCard className="p-5 sm:p-7 space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200/80 dark:border-slate-800 pb-5">
              <div className="space-y-2 min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-600 dark:text-slate-300">
                  <span className="font-semibold text-[#0284C7] dark:text-sky-400">
                    {detailDoc.isSop ? 'SOP Resmi DPBI' : detailDoc.category}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>{detailDoc.unitBidang}</span>
                  {detailDoc.sopVersion && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono">Versi {detailDoc.sopVersion}</span>
                    </>
                  )}
                  <span aria-hidden="true">·</span>
                  <span
                    className={`font-semibold ${
                      detailDoc.isRevoked
                        ? 'text-rose-600 dark:text-rose-400'
                        : 'text-emerald-700 dark:text-emerald-400'
                    }`}
                  >
                    {detailDoc.isRevoked ? 'DICABUT' : 'BERLAKU'}
                  </span>
                </div>

                <h1 className="font-display text-xl sm:text-2xl font-extrabold text-slate-900 dark:text-white leading-snug">
                  {detailDoc.title}
                </h1>

                {detailDoc.documentNumber && (
                  <p className="font-mono text-xs sm:text-sm font-semibold text-slate-700 dark:text-slate-300">
                    Nomor: {detailDoc.documentNumber}
                  </p>
                )}
              </div>

              {!detailDoc.isRevoked && detailDoc.fileAvailable && pdfDownloadUrl && (
                <a
                  href={pdfDownloadUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-2 px-4 py-2.5 min-h-[42px] rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white text-xs sm:text-sm font-semibold shrink-0 transition-colors"
                >
                  <Download className="w-4 h-4" aria-hidden="true" />
                  <span>Unduh Salinan PDF</span>
                </a>
              )}
            </div>

            <dl className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-3.5">
                <dt className="text-slate-500 dark:text-slate-400">Tanggal Berlaku / Terbit</dt>
                <dd className="font-semibold text-slate-900 dark:text-white mt-1 tabular-nums flex items-center gap-1.5">
                  <Calendar className="w-3.5 h-3.5 text-[#0284C7]" aria-hidden="true" />
                  <span>{formatTanggalIndonesia(detailDoc.effectiveDate || detailDoc.publishedAt)}</span>
                </dd>
              </div>
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-3.5">
                <dt className="text-slate-500 dark:text-slate-400">Unit / Bidang Penerbit</dt>
                <dd className="font-semibold text-slate-900 dark:text-white mt-1">{detailDoc.unitBidang}</dd>
              </div>
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-3.5">
                <dt className="text-slate-500 dark:text-slate-400">Pembaruan Publikasi (WIB)</dt>
                <dd className="font-semibold text-slate-900 dark:text-white mt-1 tabular-nums">
                  {detailDoc.publishedAt ? formatTanggalIndonesia(detailDoc.publishedAt, true) : 'Tercatat Resmi'}
                </dd>
              </div>
            </dl>

            {detailDoc.summary && (
              <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white/80 dark:bg-slate-900/60 p-4 text-xs sm:text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
                {detailDoc.summary}
              </div>
            )}

            {!detailDoc.isRevoked && detailDoc.fileAvailable && pdfInlineUrl ? (
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden bg-slate-100 dark:bg-slate-950">
                <div className="px-4 py-2.5 bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-slate-700 dark:text-slate-200">
                    Pratinjau Dokumen PDF Resmi
                  </span>
                  <a
                    href={pdfInlineUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-[#0284C7] font-semibold hover:underline"
                  >
                    <span>Buka Penuh</span>
                    <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                  </a>
                </div>
                <iframe
                  title={`Pratinjau ${detailDoc.title}`}
                  src={pdfInlineUrl}
                  className="w-full h-[68vh] min-h-[420px]"
                />
              </div>
            ) : (
              <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 p-6 text-center text-xs text-slate-500 dark:text-slate-400">
                {detailDoc.isRevoked
                  ? 'Pratinjau dan pengunduhan berkas dinonaktifkan karena dokumen telah dicabut resmi.'
                  : 'Salinan berkas PDF tidak dilampirkan pada entri publik ini.'}
              </div>
            )}
          </GlassCard>
        </main>
        <PublicFooter />
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col bg-[#F8FAFC] dark:bg-[#090D16] text-slate-900 dark:text-slate-100">
      <PublicNavbar />

      <main className="flex-1 motion-page-enter">
        {/* Clean Navy Institutional Header */}
        <section className="bg-[#0A192F] text-white border-b border-slate-800">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 py-10 sm:py-12 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="space-y-2 max-w-2xl">
                <p className="text-xs font-bold uppercase tracking-[0.14em] text-amber-400">
                  Transparansi &amp; Tata Kelola Organisasi
                </p>
                <h1 className="font-display text-2xl sm:text-3xl font-extrabold tracking-tight text-white">
                  {activeTab === 'sop'
                    ? 'Pustaka SOP & Pedoman Resmi DPBI'
                    : 'Pustaka Dokumen Resmi Publik'}
                </h1>
                <p className="text-sm text-slate-300 leading-relaxed">
                  {activeTab === 'sop'
                    ? 'Standar Operasional Prosedur, pedoman organisasi, dan petunjuk teknis berlaku lintas wilayah Indonesia.'
                    : 'Repositori dokumen resmi berklasifikasi publik, surat keputusan terbuka, pedoman, serta tautan verifikasi keaslian.'}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => navigate('/verify')}
                  className="inline-flex items-center gap-2 px-4 py-2.5 min-h-[42px] rounded-xl bg-white/10 hover:bg-white/20 border border-white/20 text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
                >
                  <ShieldCheck className="w-4 h-4 text-sky-300" aria-hidden="true" />
                  <span>Cek QR / Verifikasi</span>
                </button>
                {!user && (
                  <button
                    type="button"
                    onClick={() => navigate('/login')}
                    className="inline-flex items-center gap-2 px-4 py-2.5 min-h-[42px] rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <LogIn className="w-4 h-4" aria-hidden="true" />
                    <span>Masuk Portal Internal</span>
                  </button>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  setActiveTab('dokumen');
                  setCategoryFilter('all');
                  setUnitFilter('all');
                  navigate('/pustaka-dokumen');
                }}
                className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                  activeTab === 'dokumen'
                    ? 'bg-[#0284C7] text-white'
                    : 'bg-white/10 text-slate-200 hover:bg-white/15'
                }`}
              >
                <FolderOpen className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Pustaka Dokumen Publik</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setActiveTab('sop');
                  setCategoryFilter('all');
                  setUnitFilter('all');
                  navigate('/pustaka-sop');
                }}
                className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                  activeTab === 'sop'
                    ? 'bg-[#0284C7] text-white'
                    : 'bg-white/10 text-slate-200 hover:bg-white/15'
                }`}
              >
                <BookOpen className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Pustaka SOP Berlaku</span>
              </button>
            </div>
          </div>
        </section>

        <section className="max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-6">
          {/* Search & Filters */}
          <GlassCard className="p-4 sm:p-5">
            <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-center text-xs">
              <div className="md:col-span-6 relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" aria-hidden="true" />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Cari judul dokumen, nomor surat, kategori, atau bidang..."
                  aria-label="Cari dokumen atau SOP publik"
                  className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                />
              </div>
              <div className="md:col-span-3 flex items-center gap-2">
                <Filter className="w-4 h-4 text-slate-400 shrink-0 hidden sm:block" aria-hidden="true" />
                <select
                  value={categoryFilter}
                  onChange={(e) => setCategoryFilter(e.target.value)}
                  aria-label="Filter kategori"
                  className="w-full py-2.5 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                >
                  <option value="all">Semua Kategori</option>
                  {categories.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <div className="md:col-span-3">
                <select
                  value={unitFilter}
                  onChange={(e) => setUnitFilter(e.target.value)}
                  aria-label="Filter unit atau bidang"
                  className="w-full py-2.5 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                >
                  <option value="all">Semua Unit / Bidang</option>
                  {units.map((u) => (
                    <option key={u} value={u}>
                      {u}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </GlassCard>

          {listLoading ? (
            <LoadingSkeleton rows={5} />
          ) : filteredItems.length === 0 ? (
            <EmptyState
              variant="document"
              title={activeTab === 'sop' ? 'Belum ada SOP publik yang cocok' : 'Belum ada dokumen publik yang cocok'}
              description="Hanya dokumen berklasifikasi publik yang terbit resmi ditampilkan di halaman ini. Dokumen internal dan terbatas hanya dapat diakses melalui portal internal setelah masuk."
            />
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {filteredItems.map((item) => {
                const targetHref = item.isSop
                  ? `/sop/${encodeURIComponent(item.slug)}`
                  : `/pustaka-dokumen/${encodeURIComponent(item.slug)}`;
                return (
                  <GlassCard key={`${item.source}-${item.id}`} className="p-5 flex flex-col justify-between gap-4 hover:border-[#0284C7] transition-colors">
                    <div className="space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="font-semibold text-[#0284C7] dark:text-sky-400">
                          {item.category}
                          {item.sopVersion ? ` · v${item.sopVersion}` : ''}
                        </span>
                        <span
                          className={`font-bold tabular-nums ${
                            item.isRevoked
                              ? 'text-rose-600 dark:text-rose-400'
                              : 'text-emerald-700 dark:text-emerald-400'
                          }`}
                        >
                          {item.isRevoked ? 'DICABUT' : 'BERLAKU'}
                        </span>
                      </div>

                      <h2 className="font-display text-base font-bold text-slate-900 dark:text-white leading-snug">
                        <a
                          href={targetHref}
                          onClick={(e) => {
                            e.preventDefault();
                            navigate(targetHref);
                          }}
                          className="hover:text-[#0284C7] transition-colors"
                        >
                          {item.title}
                        </a>
                      </h2>

                      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                        {item.documentNumber && (
                          <span className="font-mono text-slate-700 dark:text-slate-300">
                            {item.documentNumber}
                          </span>
                        )}
                        {item.documentNumber && <span aria-hidden="true">·</span>}
                        <span>{item.unitBidang}</span>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">
                          {formatTanggalIndonesia(item.effectiveDate || item.publishedAt)}
                        </span>
                      </div>

                      {item.summary && (
                        <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-2 leading-relaxed">
                          {item.summary}
                        </p>
                      )}

                      {item.isRevoked && (
                        <p className="text-xs text-rose-600 dark:text-rose-400 flex items-center gap-1.5 font-medium">
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                          <span>{item.revocationReasonPublic || 'Dokumen tidak berlaku lagi.'}</span>
                        </p>
                      )}
                    </div>

                    <div className="pt-3 border-t border-slate-200/70 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <button
                        type="button"
                        onClick={() => navigate(targetHref)}
                        className="inline-flex items-center gap-1.5 font-semibold text-[#0284C7] hover:underline cursor-pointer"
                      >
                        <FileText className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Lihat Detail &amp; Pratinjau</span>
                      </button>

                      <div className="flex items-center gap-3">
                        {item.verificationId && (
                          <button
                            type="button"
                            onClick={() => navigate(`/verify/${encodeURIComponent(item.verificationId!)}`)}
                            className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-300 hover:text-[#0284C7] font-medium cursor-pointer"
                          >
                            <ShieldCheck className="w-3.5 h-3.5 text-[#0284C7]" aria-hidden="true" />
                            <span>Verifikasi</span>
                          </button>
                        )}
                        {!item.isRevoked && item.fileAvailable && item.pdfUrl && (
                          <a
                            href={apiUrl(`${item.pdfUrl}?download=1`)}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 font-semibold text-slate-700 dark:text-slate-200 hover:text-[#0284C7]"
                          >
                            <Download className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>PDF</span>
                          </a>
                        )}
                      </div>
                    </div>
                  </GlassCard>
                );
              })}
            </div>
          )}
        </section>
      </main>

      <PublicFooter />
    </div>
  );
}
