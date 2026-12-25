import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Bell,
  BookOpen,
  Calendar,
  Camera,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Clock,
  Copy,
  Download,
  Edit3,
  ExternalLink,
  Eye,
  FileText,
  Film,
  Grid,
  Handshake,
  KeyRound,
  Laptop,
  LayoutGrid,
  Lock,
  LogIn,
  LogOut,
  MailCheck,
  MapPin,
  MessageSquare,
  Newspaper,
  Save,
  Search,
  Send,
  Share2,
  ShieldCheck,
  Sparkles,
  Star,
  Tag,
  Upload,
  UserCheck,
  UserPlus,
} from 'lucide-react';
import { ApiError, apiDelete, apiGet, apiPatch, apiPost, apiPostFormData, apiUrl } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { INDONESIA_PROVINCES } from '../lib/provinces';
import { formatTanggalIndonesia } from '../lib/rbac';
import {
  formatPersonalizedGreeting,
  formatWibDateOnly,
  formatWibTimeOnly,
  getRoleCompanionMessage,
} from '../lib/wib';
import {
  ARTICLE_KIND_LABELS,
  formatEditorialWib,
  isFieldVisibleByBranching,
  splitFormIntoSections,
  validateDynamicFormFull,
  type ArticleKind,
  type EditorialContentType,
  type ExtendedFormField,
  type FormSectionStatus,
} from '../lib/editorial';
import { SafeMarkdownView } from '../components/cms/MarkdownRenderer';
import { PartnerLogoMarquee, type MarqueePartnerItem } from '../components/public/PartnerLogoMarquee';
import { PublicFooter, PublicNavbar, PublicPageBanner } from '../components/public/PublicChrome';
import { Avatar, Badge, DataErrorState, EmptyState, ErrorView, FormErrorSummary, GlassCard, LoadingSkeleton, Modal, Pagination, SearchBar, SkeletonNews, StatusIndicator } from '../components/ui';
import { Button } from '../components/ui/Button';

interface PublicCmsMap {
  footer_copyright?: { title: string; body: string };
  [key: string]: { title: string; body: string } | undefined;
}

function usePublicCms(): PublicCmsMap {
  const [cms, setCms] = useState<PublicCmsMap>({});
  useEffect(() => {
    apiGet<{ cms?: PublicCmsMap }>('/api/public/overview', true)
      .then((res) => {
        if (res.cms) setCms(res.cms);
      })
      .catch(() => {});
  }, []);
  return cms;
}

// ==================== 1. BERITA vs ARTIKEL vs OPINI TERPISAH (/berita*, /artikel*, /opini*) ====================
function formatArchiveMonthLabel(ym: string): string {
  const [yStr, mStr] = String(ym || '').split('-');
  const y = Number(yStr);
  const m = Number(mStr);
  if (!Number.isFinite(y) || !Number.isFinite(m) || m < 1 || m > 12) return ym;
  try {
    return new Intl.DateTimeFormat('id-ID', { month: 'long', year: 'numeric' }).format(new Date(Date.UTC(y, m - 1, 1)));
  } catch {
    return ym;
  }
}

export function PublicNewsPage({
  contentType = 'berita',
  slug,
  categorySlug,
}: {
  contentType?: EditorialContentType;
  slug?: string;
  categorySlug?: string;
}) {
  const { user, navigate, notify } = useAuth();
  const cms = usePublicCms();
  const isOpini = contentType === 'opini';
  const isArticle = contentType === 'artikel';
  const isArticleOrOpini = isArticle || isOpini;
  const baseRoute = isOpini ? '/opini' : isArticle ? '/artikel' : '/berita';
  const apiListUrl = isOpini ? '/api/public/opinions' : isArticle ? '/api/public/articles' : '/api/public/news';
  const apiDetailPrefix = apiListUrl;
  const typeLabel = isOpini ? 'Opini' : isArticle ? 'Artikel' : 'Berita';

  const [items, setItems] = useState<any[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const pageSize = 9;
  const [categories, setCategories] = useState<string[]>([]);
  const [provinces, setProvinces] = useState<Array<{ code: string; name: string }>>([]);
  const [archives, setArchives] = useState<Array<{ month: string; count: number }>>([]);
  const [popular, setPopular] = useState<any[]>([]);
  const [featured, setFeatured] = useState<any[]>([]);
  const [detail, setDetail] = useState<any | null>(null);
  const [related, setRelated] = useState<any[]>([]);
  const [comments, setComments] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [cat, setCat] = useState('');
  const [provinceFilter, setProvinceFilter] = useState('');
  const [archiveMonth, setArchiveMonth] = useState('');
  const [sort, setSort] = useState<'terbaru' | 'populer' | 'rating'>('terbaru');

  // Comments & Ratings
  const [cmtName, setCmtName] = useState('');
  const [cmtEmail, setCmtEmail] = useState('');
  const [cmtBody, setCmtBody] = useState('');
  const [replyToId, setReplyToId] = useState<string | null>(null);
  const [editingCommentId, setEditingCommentId] = useState<string | null>(null);
  const [editingCommentBody, setEditingCommentBody] = useState('');
  const [postingComment, setPostingComment] = useState(false);
  const [ratingBusy, setRatingBusy] = useState(false);

  // Reset pagination & filters when channel or route changes
  useEffect(() => {
    setPage(1);
    setCat('');
    setProvinceFilter('');
    setArchiveMonth('');
    setSearch('');
  }, [contentType, categorySlug]);

  const loadContent = async () => {
    setLoading(true);
    setError(null);
    if (slug) {
      try {
        const res = await apiGet<{
          redirectToSlug?: string | null;
          canonicalContentType?: EditorialContentType;
          wrongRoutePrefix?: boolean;
          post: any;
          related?: any[];
          comments?: any[];
        }>(`${apiDetailPrefix}/${encodeURIComponent(slug)}`, true);

        if (res.wrongRoutePrefix && res.canonicalContentType) {
          const correctPrefix =
            res.canonicalContentType === 'opini'
              ? '/opini'
              : res.canonicalContentType === 'artikel'
              ? '/artikel'
              : '/berita';
          navigate(`${correctPrefix}/${encodeURIComponent(res.redirectToSlug || slug)}`);
          return;
        }
        if (res.redirectToSlug && res.redirectToSlug !== slug) {
          navigate(`${baseRoute}/${encodeURIComponent(res.redirectToSlug)}`);
          return;
        }
        setDetail(res.post);
        setRelated(res.related || []);
        setComments(res.comments || []);
      } catch (err) {
        setDetail(null);
        setError(err instanceof Error ? err.message : `${typeLabel} tidak ditemukan atau gagal dimuat.`);
      } finally {
        setLoading(false);
      }
    } else {
      setDetail(null);
      setRelated([]);
      try {
        const qs = new URLSearchParams();
        qs.set('page', String(page));
        qs.set('limit', String(pageSize));
        if (categorySlug) qs.set('category', categorySlug);
        else if (cat) qs.set('category', cat);
        if (provinceFilter) qs.set('province', provinceFilter);
        if (archiveMonth) qs.set('archiveMonth', archiveMonth);
        if (sort) qs.set('sort', sort);
        if (search.trim()) qs.set('q', search.trim());
        const res = await apiGet<any>(`${apiListUrl}?${qs.toString()}`, true);
        setItems(res.items || res.posts || []);
        setTotal(Number(res.total ?? (res.items || res.posts || []).length));
        setCategories(res.categories || []);
        setProvinces(res.provinces || []);
        setArchives(res.archives || []);
        setPopular(res.popular || []);
        setFeatured(res.featured || []);
      } catch (err) {
        setItems([]);
        setError(err instanceof Error ? err.message : `Gagal memuat daftar ${typeLabel.toLowerCase()}.`);
      } finally {
        setLoading(false);
      }
    }
  };

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadContent();
    }, search.trim() ? 220 : 0);
    return () => window.clearTimeout(timer);
  }, [contentType, slug, categorySlug, sort, cat, provinceFilter, archiveMonth, page, search]);

  // Dynamic SPA SEO Head (Title, Description, Canonical, Open Graph, Twitter Card & NewsArticle/Article JSON-LD)
  useEffect(() => {
    const origin = typeof window !== 'undefined' ? window.location.origin : 'https://satu.dutapelajarberbudaya.web.id';
    const currentUrl = typeof window !== 'undefined' ? window.location.href : `${origin}${baseRoute}`;
    const prevTitle = document.title;

    const upsertMeta = (attr: 'name' | 'property', key: string, content: string): (() => void) => {
      let el = document.head.querySelector(`meta[${attr}="${key}"]`) as HTMLMetaElement | null;
      const created = !el;
      const prevContent = el?.getAttribute('content') ?? null;
      if (!el) {
        el = document.createElement('meta');
        el.setAttribute(attr, key);
        document.head.appendChild(el);
      }
      el.setAttribute('content', content);
      return () => {
        if (!el) return;
        if (created) el.remove();
        else if (prevContent !== null) el.setAttribute('content', prevContent);
      };
    };

    let canonicalEl = document.head.querySelector('link[rel="canonical"]') as HTMLLinkElement | null;
    const createdCanonical = !canonicalEl;
    const prevCanonical = canonicalEl?.getAttribute('href') ?? null;
    if (!canonicalEl) {
      canonicalEl = document.createElement('link');
      canonicalEl.rel = 'canonical';
      document.head.appendChild(canonicalEl);
    }

    const cleanups: Array<() => void> = [];
    const existingScript = document.getElementById('dpbi-news-jsonld');
    if (existingScript) existingScript.remove();

    if (detail) {
      const seoTitle = `${detail.seoTitle || detail.title} | SATU DPBI`;
      const seoDesc = String(detail.seoDescription || detail.excerpt || '').slice(0, 160);
      const canonicalHref = `${origin}${baseRoute}/${encodeURIComponent(detail.slug)}`;
      const ogImg = detail.ogImageUrl || detail.thumbnailUrl ? apiUrl(detail.ogImageUrl || detail.thumbnailUrl) : '';

      document.title = seoTitle;
      canonicalEl.href = canonicalHref;
      cleanups.push(
        upsertMeta('name', 'description', seoDesc),
        upsertMeta('property', 'og:type', 'article'),
        upsertMeta('property', 'og:title', detail.seoTitle || detail.title),
        upsertMeta('property', 'og:description', seoDesc),
        upsertMeta('property', 'og:url', canonicalHref),
        upsertMeta('name', 'twitter:card', ogImg ? 'summary_large_image' : 'summary'),
        upsertMeta('name', 'twitter:title', detail.seoTitle || detail.title),
        upsertMeta('name', 'twitter:description', seoDesc)
      );
      if (ogImg) {
        cleanups.push(upsertMeta('property', 'og:image', ogImg));
      }

      const ldJson = {
        '@context': 'https://schema.org',
        '@type': isArticleOrOpini ? 'Article' : 'NewsArticle',
        mainEntityOfPage: { '@type': 'WebPage', '@id': canonicalHref },
        headline: detail.title,
        alternativeHeadline: detail.subtitle || undefined,
        description: seoDesc,
        image: ogImg ? [ogImg] : undefined,
        datePublished: detail.publishedAt,
        dateModified: detail.correctedAt || detail.updatedAt || detail.publishedAt,
        author: [{ '@type': 'Person', name: detail.authorName }],
        publisher: { '@type': 'Organization', name: 'Duta Pelajar Berbudaya Indonesia (DPBI)' },
        articleSection: detail.category,
        keywords: [...(detail.tags || []), detail.focusKeyword].filter(Boolean).join(', '),
      };
      const script = document.createElement('script');
      script.id = 'dpbi-news-jsonld';
      script.type = 'application/ld+json';
      script.textContent = JSON.stringify(ldJson);
      document.head.appendChild(script);
    } else {
      const listTitle = isOpini
        ? 'Portal Opini Publik DPBI | SATU DPBI'
        : isArticle
        ? 'Portal Artikel & Kajian DPBI | SATU DPBI'
        : 'Portal Berita & Warta DPBI | SATU DPBI';
      const listDesc = isOpini
        ? 'Kolom opini pelajar, refleksi kepemimpinan budaya, dan gagasan kontributif lintas provinsi DPBI.'
        : isArticle
        ? 'Artikel kajian budaya, edukasi literasi Nusantara, dan esai mendalam Duta Pelajar Berbudaya Indonesia.'
        : 'Liputan faktual terverifikasi 5W+1H dan berita resmi kegiatan DPBI di 38 provinsi Indonesia.';
      document.title = listTitle;
      canonicalEl.href = currentUrl;
      cleanups.push(
        upsertMeta('name', 'description', listDesc),
        upsertMeta('property', 'og:type', 'website'),
        upsertMeta('property', 'og:title', listTitle),
        upsertMeta('property', 'og:description', listDesc),
        upsertMeta('property', 'og:url', currentUrl)
      );
    }

    return () => {
      document.title = prevTitle;
      cleanups.forEach((fn) => fn());
      if (canonicalEl) {
        if (createdCanonical) canonicalEl.remove();
        else if (prevCanonical !== null) canonicalEl.href = prevCanonical;
      }
      const el = document.getElementById('dpbi-news-jsonld');
      if (el) el.remove();
    };
  }, [detail, isArticle, isOpini, isArticleOrOpini, baseRoute]);

  const handleSubmitComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail) return;
    setPostingComment(true);
    try {
      const res = await apiPost<{ message: string }>(`/api/public/editorial/${encodeURIComponent(detail.id)}/comments`, {
        authorName: user ? user.fullName : cmtName,
        authorEmail: user ? user.email : cmtEmail,
        body: cmtBody,
        parentCommentId: replyToId,
      });
      setCmtBody('');
      setReplyToId(null);
      notify(res.message || 'Komentar terkirim.', 'success');
      await loadContent();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mengirim komentar.', 'error');
    } finally {
      setPostingComment(false);
    }
  };

  const handleSaveCommentEdit = async (commentId: string) => {
    if (!editingCommentBody.trim()) return;
    setPostingComment(true);
    try {
      await apiPatch(`/api/public/editorial/comments/${encodeURIComponent(commentId)}`, {
        body: editingCommentBody.trim(),
      });
      setEditingCommentId(null);
      setEditingCommentBody('');
      notify('Komentar berhasil diperbarui.', 'success');
      await loadContent();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memperbarui komentar.', 'error');
    } finally {
      setPostingComment(false);
    }
  };

  const handleRate = async (stars: number) => {
    if (!detail) return;
    if (!user) {
      notify('Masuk ke akun SATU DPBI terlebih dahulu untuk memberikan penilaian pembaca.', 'warning');
      return;
    }
    setRatingBusy(true);
    try {
      const res = await apiPost<{ ratingSummary: any }>(`/api/public/editorial/${encodeURIComponent(detail.id)}/rating`, {
        rating: stars,
      });
      setDetail((prev: any) => (prev ? { ...prev, ratingSummary: res.ratingSummary } : prev));
      notify(`Penilaian ${stars} bintang tercatat.`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mencatat penilaian.', 'error');
    } finally {
      setRatingBusy(false);
    }
  };

  const hasActiveFilter = Boolean(search.trim() || cat || categorySlug || provinceFilter || archiveMonth || sort !== 'terbaru');
  const showLeadHeadline =
    !slug && !hasActiveFilter && page === 1 && items.length > 0;
  const leadStory = showLeadHeadline ? featured[0] || items[0] : null;
  const feedItems = leadStory ? items.filter((it) => it.id !== leadStory.id) : items;
  const breakingItem = !slug && !hasActiveFilter && page === 1 && featured.length > 0 ? featured[0] : null;

  const resetAllFilters = () => {
    setSearch('');
    setCat('');
    setProvinceFilter('');
    setArchiveMonth('');
    setSort('terbaru');
    setPage(1);
    if (categorySlug) navigate(baseRoute);
  };

  const shareTargetUrl = typeof window !== 'undefined' && detail ? `${window.location.origin}${baseRoute}/${encodeURIComponent(detail.slug)}` : '';

  return (
    <div className="min-h-screen flex flex-col bg-white dark:bg-[#09090B] text-[#0F172A] dark:text-[#F8FAFC]">
      <PublicNavbar />
      <PublicPageBanner
        eyebrow={
          isOpini
            ? 'Kolom Opini, Gagasan & Sudut Pandang'
            : isArticle
            ? 'Ruang Gagasan & Kajian Mendalam'
            : 'Liputan Faktual & Informasi Resmi'
        }
        title={
          slug && detail
            ? detail.title
            : isOpini
            ? 'Portal Opini Publik DPBI'
            : isArticle
            ? 'Portal Artikel & Kajian DPBI'
            : 'Portal Berita & Warta DPBI'
        }
        subtitle={
          slug && detail
            ? `${detail.category || typeLabel} · ${detail.authorName || 'Redaksi SATU DPBI'}${detail.publishedAt ? ` · ${formatEditorialWib(detail.publishedAt)}` : ''}`
            : isOpini
            ? 'Kolom opini pelajar, refleksi kepemimpinan budaya, dan gagasan kontributif lintas provinsi.'
            : isArticle
            ? 'Analisis mendalam, edukasi literasi budaya Nusantara, dan esai terkurasi.'
            : 'Pelaporan kegiatan faktual terverifikasi 5W+1H dari Sekretariat Nasional dan 38 provinsi.'
        }
        breadcrumbs={[
          { label: 'Beranda', path: '/' },
          ...(slug
            ? [{ label: isOpini ? 'Opini' : isArticle ? 'Artikel' : 'Berita', path: baseRoute }, { label: detail?.title || 'Baca Publikasi' }]
            : [{ label: isOpini ? 'Opini' : isArticle ? 'Artikel' : 'Berita' }]),
        ]}
        rightSlot={
          !slug ? (
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => navigate('/berita')}
                className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                  !isArticleOrOpini
                    ? 'bg-[#0284C7] text-white'
                    : 'border border-slate-900/[0.12] dark:border-white/[0.15] bg-white/85 dark:bg-white/[0.06] text-[#0F172A] dark:text-[#F8FAFC] hover:border-[#0284C7]'
                }`}
              >
                <Newspaper className="w-3.5 h-3.5" /> Berita Faktual
              </button>
              <button
                type="button"
                onClick={() => navigate('/artikel')}
                className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                  isArticle
                    ? 'bg-[#0284C7] text-white'
                    : 'border border-slate-900/[0.12] dark:border-white/[0.15] bg-white/85 dark:bg-white/[0.06] text-[#0F172A] dark:text-[#F8FAFC] hover:border-[#0284C7]'
                }`}
              >
                <BookOpen className="w-3.5 h-3.5" /> Artikel
              </button>
              <button
                type="button"
                onClick={() => navigate('/opini')}
                className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                  isOpini
                    ? 'bg-[#0284C7] text-white'
                    : 'border border-slate-900/[0.12] dark:border-white/[0.15] bg-white/85 dark:bg-white/[0.06] text-[#0F172A] dark:text-[#F8FAFC] hover:border-[#0284C7]'
                }`}
              >
                <MessageSquare className="w-3.5 h-3.5" /> Opini
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => navigate(baseRoute)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-900/[0.12] dark:border-white/[0.15] bg-white/85 dark:bg-white/[0.06] hover:border-[#0284C7] text-[#0F172A] dark:text-[#F8FAFC] text-xs font-semibold cursor-pointer transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5" /> Kembali ke Portal {typeLabel}
            </button>
          )
        }
        compact={Boolean(slug)}
      />

      <main
        key={`${contentType}-${slug || 'list'}`}
        className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 pb-12 pt-6 relative z-10 space-y-6 motion-page-enter"
      >
        {slug ? (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => navigate(baseRoute)}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0284C7] hover:underline cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" /> Kembali ke Portal {isOpini ? 'Opini Publik' : isArticle ? 'Artikel' : 'Berita DPBI'}
              </button>
              {detail && (
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={async () => {
                      await navigator.clipboard?.writeText(shareTargetUrl || window.location.href).catch(() => {});
                      notify('Tautan publikasi berhasil disalin.', 'success');
                    }}
                  >
                    <Copy className="w-3.5 h-3.5" /> Salin Tautan
                  </Button>
                </div>
              )}
            </div>

            {loading ? (
              <SkeletonNews />
            ) : error || !detail ? (
              <DataErrorState
                title={`${typeLabel} Tidak Dapat Dimuat`}
                message={error || `${typeLabel} tidak ditemukan atau sudah diarsipkan.`}
                onRetry={loadContent}
              />
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                <div className="lg:col-span-8 space-y-6">
                  <article>
                    <div className="glass-panel-readable rounded-2xl p-5 sm:p-8 space-y-6">
                      {/* 1-3: Breadcrumb, Category & Channel Badges */}
                      <div className="space-y-3 border-b border-slate-900/[0.08] dark:border-white/[0.10] pb-4">
                        <nav aria-label="Breadcrumb publikasi" className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                          <button type="button" onClick={() => navigate('/')} className="hover:text-[#0284C7] cursor-pointer">
                            Beranda
                          </button>
                          <span>/</span>
                          <button type="button" onClick={() => navigate(baseRoute)} className="hover:text-[#0284C7] cursor-pointer">
                            {typeLabel}
                          </button>
                          <span>/</span>
                          <span className="text-slate-700 dark:text-slate-200 font-medium truncate max-w-[260px] sm:max-w-md">
                            {detail.title}
                          </span>
                        </nav>

                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                          <div className="flex flex-wrap items-center gap-2">
                            <Badge tone={isOpini ? 'amber' : isArticle ? 'sky' : 'emerald'}>
                              {isOpini ? 'Kolom Opini' : isArticle ? 'Artikel Kajian' : 'Berita Faktual'}
                            </Badge>
                            {detail.isFeatured && <Badge tone="amber">Sorotan Utama</Badge>}
                            {detail.status === 'dikoreksi' && <Badge tone="sky">Diperbarui / Ralat Resmi</Badge>}
                            <span className="font-semibold uppercase tracking-wider text-[#0284C7]">
                              {detail.category}
                              {detail.provinceName ? ` · ${detail.provinceName}` : ''}
                            </span>
                            {isArticleOrOpini && detail.articleKind && (
                              <Badge tone="neutral">
                                {ARTICLE_KIND_LABELS[detail.articleKind as ArticleKind] || detail.articleKind}
                              </Badge>
                            )}
                          </div>
                        </div>

                        {/* 4-5: Headline & Deck */}
                        <div className="space-y-2.5 pt-1">
                          <h1
                            className="font-display text-2xl sm:text-3xl lg:text-[2.15rem] font-bold text-[#0F172A] dark:text-[#F8FAFC] leading-tight"
                            style={{ textWrap: 'balance' }}
                          >
                            {detail.title}
                          </h1>
                          {detail.subtitle && (
                            <p className="text-sm sm:text-base text-slate-600 dark:text-slate-300 font-medium leading-relaxed">
                              {detail.subtitle}
                            </p>
                          )}
                        </div>

                        {/* 6-10: Author, Publisher, WIB Published & Updated Timestamps, Reading Time, Views */}
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-slate-600 dark:text-slate-400 pt-1">
                          <button
                            type="button"
                            onClick={() => navigate(`/penulis/${encodeURIComponent(detail.authorKey || detail.authorId)}`)}
                            className="inline-flex items-center gap-1.5 hover:text-[#0284C7] font-semibold cursor-pointer"
                          >
                            <span>{isOpini ? 'Penulis Opini:' : isArticle ? 'Penulis:' : 'Peliput / Penulis:'}</span>
                            <span className="text-[#0F172A] dark:text-[#F8FAFC] underline decoration-dotted">
                              {detail.authorName}
                            </span>
                          </button>
                          <span>Redaksi SATU DPBI</span>
                          <span className="inline-flex items-center gap-1 tabular-nums">
                            <Clock className="w-3.5 h-3.5 text-[#0284C7]" /> Terbit: {formatEditorialWib(detail.publishedAt)}
                          </span>
                          {(detail.correctedAt || (detail.updatedAt && detail.updatedAt !== detail.publishedAt)) && (
                            <span className="inline-flex items-center gap-1 tabular-nums text-slate-500 dark:text-slate-400">
                              Diperbarui: {formatEditorialWib(detail.correctedAt || detail.updatedAt)}
                            </span>
                          )}
                          <span className="tabular-nums">{detail.readingMinutes || 2} menit baca</span>
                          <span className="inline-flex items-center gap-1 tabular-nums">
                            <Eye className="w-3.5 h-3.5 text-[#0284C7]" /> {Number(detail.viewsCount || 0).toLocaleString('id-ID')} kali dibaca
                          </span>
                        </div>

                        {!isArticleOrOpini && (detail.eventLocation || detail.eventDate) && (
                          <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600 dark:text-slate-300">
                            {detail.eventLocation && (
                              <span className="inline-flex items-center gap-1">
                                <MapPin className="w-3.5 h-3.5 text-[#0284C7]" /> {detail.eventLocation}
                              </span>
                            )}
                            {detail.eventDate && (
                              <span className="inline-flex items-center gap-1 tabular-nums">
                                <Calendar className="w-3.5 h-3.5 text-[#0284C7]" /> Tanggal Kegiatan: {formatTanggalIndonesia(detail.eventDate)}
                              </span>
                            )}
                          </div>
                        )}
                      </div>

                      {/* Opini Non-Institutional Disclaimer */}
                      {isOpini && (
                        <div className="rounded-xl border border-amber-500/35 bg-amber-50/75 dark:bg-amber-950/25 p-3.5 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2.5">
                          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
                          <div>
                            <p className="font-bold">Catatan Rubrik Opini</p>
                            <p className="mt-0.5 leading-relaxed">
                              Tulisan ini merupakan pendapat, analisis, dan refleksi pribadi penulis. Isi opini tidak serta-merta mencerminkan sikap atau kebijakan resmi kelembagaan Duta Pelajar Berbudaya Indonesia (DPBI).
                            </p>
                          </div>
                        </div>
                      )}

                      {detail.correctionNote && (
                        <div className="rounded-xl border border-sky-500/30 bg-sky-50/70 dark:bg-sky-950/30 p-3.5 text-xs">
                          <p className="font-bold text-sky-900 dark:text-sky-200">Catatan Ralat / Pembaruan Redaksi</p>
                          <p className="text-slate-700 dark:text-slate-300 mt-0.5">{detail.correctionNote}</p>
                        </div>
                      )}

                      {/* 11-12: Hero Image & Caption/Credit */}
                      {detail.thumbnailUrl && (
                        <figure className="space-y-2">
                          <div className="aspect-video w-full overflow-hidden rounded-xl border border-slate-900/[0.08] dark:border-white/[0.10] bg-slate-100 dark:bg-zinc-900">
                            <img
                              src={apiUrl(detail.thumbnailUrl)}
                              alt={detail.photoCaption || detail.title}
                              className="w-full h-full object-cover"
                            />
                          </div>
                          {(detail.photoCaption || detail.photoSource) && (
                            <figcaption className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                              {detail.photoCaption}
                              {detail.photoCaption && detail.photoSource ? ' · ' : ''}
                              {detail.photoSource ? `Kredit Foto / Sumber: ${detail.photoSource}` : ''}
                            </figcaption>
                          )}
                        </figure>
                      )}

                      {/* 13-14: Comfortable Reading Body */}
                      <div className="prose prose-slate dark:prose-invert max-w-none leading-relaxed text-[15px] sm:text-base">
                        <SafeMarkdownView content={detail.bodyMarkdown || detail.excerpt} />
                      </div>

                      {/* 15: Supporting Gallery if available */}
                      {Array.isArray(detail.supportingGallery) && detail.supportingGallery.length > 0 && (
                        <section className="space-y-3 pt-2 border-t border-slate-900/[0.08] dark:border-white/[0.10]">
                          <h2 className="font-display text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC] flex items-center gap-2">
                            <Camera className="w-4 h-4 text-[#0284C7]" /> Dokumentasi Foto Pendukung
                          </h2>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            {detail.supportingGallery.map((gItem: any, idx: number) => (
                              <figure key={idx} className="space-y-1">
                                <img
                                  src={apiUrl(gItem.url)}
                                  alt={gItem.caption || `${detail.title} (${idx + 1})`}
                                  loading="lazy"
                                  className="w-full aspect-video object-cover rounded-xl border border-slate-900/[0.08] dark:border-white/[0.10]"
                                />
                                {(gItem.caption || gItem.credit) && (
                                  <figcaption className="text-[11px] text-slate-500 dark:text-slate-400">
                                    {gItem.caption}
                                    {gItem.caption && gItem.credit ? ' · ' : ''}
                                    {gItem.credit}
                                  </figcaption>
                                )}
                              </figure>
                            ))}
                          </div>
                        </section>
                      )}

                      {/* 16: Verification / Sources / Bibliography */}
                      {!isArticleOrOpini &&
                        (detail.sourceReferences ||
                          (detail.interviewQuotes && detail.interviewQuotes.length > 0) ||
                          detail.whoText ||
                          detail.whatText) && (
                          <div className="rounded-xl border border-slate-900/[0.08] dark:border-white/[0.10] bg-slate-50/75 dark:bg-white/[0.03] p-4 space-y-2.5 text-xs">
                            <p className="font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                              Verifikasi Sumber &amp; Ringkasan Liputan
                            </p>
                            {(detail.interviewQuotes || []).map((iq: any, idx: number) => (
                              <blockquote
                                key={idx}
                                className="rounded-lg border border-slate-900/[0.08] dark:border-white/[0.10] bg-white/70 dark:bg-black/20 px-3.5 py-2.5 italic text-slate-700 dark:text-slate-300"
                              >
                                "{iq.quote}" — <strong className="not-italic">{iq.speaker}</strong>
                                {iq.role ? ` (${iq.role})` : ''}
                              </blockquote>
                            ))}
                            {detail.sourceReferences && (
                              <p className="text-slate-600 dark:text-slate-400">
                                <strong>Sumber Informasi:</strong> {detail.sourceReferences}
                              </p>
                            )}
                            {detail.editorReviewerName && (
                              <p className="text-[11px] text-slate-500">
                                Diperiksa redaksi: {detail.editorReviewerName}
                              </p>
                            )}
                          </div>
                        )}

                      {isArticleOrOpini && (detail.bibliography || detail.authorBio) && (
                        <div className="rounded-xl border border-slate-900/[0.08] dark:border-white/[0.10] bg-slate-50/75 dark:bg-white/[0.03] p-4 space-y-2 text-xs">
                          {detail.authorBio && (
                            <p className="text-slate-700 dark:text-slate-300 leading-relaxed">
                              <strong>Tentang Penulis ({detail.authorName}):</strong> {detail.authorBio}
                            </p>
                          )}
                          {detail.bibliography && (
                            <div>
                              <p className="font-bold text-[#0F172A] dark:text-[#F8FAFC]">Daftar Pustaka &amp; Rujukan:</p>
                              <p className="whitespace-pre-line text-slate-600 dark:text-slate-400 mt-0.5 leading-relaxed">
                                {detail.bibliography}
                              </p>
                            </div>
                          )}
                        </div>
                      )}

                      {/* 17-18: Rectangular Topic Tags & Interactive Share Bar */}
                      <div className="pt-4 border-t border-slate-900/[0.08] dark:border-white/[0.10] flex flex-wrap items-center justify-between gap-4">
                        {detail.tags && detail.tags.length > 0 ? (
                          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                            <Tag className="w-3.5 h-3.5 text-[#0284C7]" />
                            {detail.tags.map((t: string) => (
                              <button
                                key={t}
                                type="button"
                                onClick={() => {
                                  setSearch(t);
                                  navigate(baseRoute);
                                }}
                                className="px-2.5 py-1 rounded-lg border border-slate-900/[0.08] dark:border-white/[0.10] bg-slate-100/80 dark:bg-white/[0.05] text-slate-700 dark:text-slate-300 font-medium hover:border-[#0284C7] cursor-pointer"
                              >
                                #{t}
                              </button>
                            ))}
                          </div>
                        ) : (
                          <span className="text-xs text-slate-500">Topik: {detail.category}</span>
                        )}

                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className="inline-flex items-center gap-1 text-slate-500 font-semibold">
                            <Share2 className="w-3.5 h-3.5" /> Bagikan:
                          </span>
                          <button
                            type="button"
                            onClick={async () => {
                              await navigator.clipboard?.writeText(shareTargetUrl || window.location.href).catch(() => {});
                              notify('Tautan disalin ke clipboard.', 'success');
                            }}
                            className="px-2.5 py-1.5 rounded-lg border border-slate-900/[0.10] dark:border-white/[0.12] hover:border-[#0284C7] text-xs font-medium cursor-pointer"
                          >
                            Salin
                          </button>
                          <a
                            href={`https://wa.me/?text=${encodeURIComponent(`${detail.title} - ${shareTargetUrl}`)}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="px-2.5 py-1.5 rounded-lg border border-slate-900/[0.10] dark:border-white/[0.12] hover:border-[#0284C7] text-xs font-medium"
                          >
                            WhatsApp
                          </a>
                          <a
                            href={`https://twitter.com/intent/tweet?text=${encodeURIComponent(detail.title)}&url=${encodeURIComponent(shareTargetUrl)}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="px-2.5 py-1.5 rounded-lg border border-slate-900/[0.10] dark:border-white/[0.12] hover:border-[#0284C7] text-xs font-medium"
                          >
                            X / Twitter
                          </a>
                        </div>
                      </div>

                      {/* Star Rating */}
                      {detail.ratingsEnabled !== false && (
                        <div className="pt-4 border-t border-slate-900/[0.08] dark:border-white/[0.10] flex flex-wrap items-center justify-between gap-3 text-xs">
                          <div>
                            <p className="font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                              Penilaian Pembaca: ★ {detail.ratingSummary?.average || 0} / 5 ({detail.ratingSummary?.count || 0} ulasan)
                            </p>
                            <p className="text-[11px] text-slate-500">
                              {user ? 'Klik bintang untuk memberi penilaian Anda.' : 'Masuk ke SATU DPBI untuk memberikan rating bintang.'}
                            </p>
                          </div>
                          <div className="flex items-center gap-1">
                            {[1, 2, 3, 4, 5].map((star) => (
                              <button
                                key={star}
                                type="button"
                                disabled={ratingBusy}
                                aria-label={`Beri ${star} bintang`}
                                onClick={() => handleRate(star)}
                                className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
                                  (detail.ratingSummary?.userRating || 0) >= star
                                    ? 'text-amber-500'
                                    : 'text-slate-300 dark:text-slate-600 hover:text-amber-400'
                                }`}
                              >
                                <Star className="w-5 h-5 fill-current" />
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  </article>

                  {/* Moderated Comments Section */}
                  {detail.commentsEnabled !== false && (
                    <GlassCard className="p-6 space-y-4">
                      <h2 className="font-display text-lg font-bold text-[#0F172A] dark:text-[#F8FAFC] flex items-center gap-2">
                        <MessageSquare className="w-4 h-4 text-[#0284C7]" /> Komentar Pembaca ({comments.length})
                      </h2>
                      <div className="space-y-2.5">
                        {comments.length === 0 ? (
                          <p className="text-xs text-slate-500">Belum ada komentar terbit. Jadilah yang pertama memberi tanggapan santun.</p>
                        ) : (
                          comments.map((c) => {
                            const canEditThis =
                              Boolean(user) &&
                              (c.isOwnComment ||
                                user?.id === c.authorUserId ||
                                (c.authorEmail && user?.email?.toLowerCase() === String(c.authorEmail).toLowerCase()));
                            return (
                              <div
                                key={c.id}
                                className={`rounded-xl border border-slate-900/[0.08] dark:border-white/[0.10] p-3.5 text-xs space-y-1.5 ${
                                  c.parentCommentId ? 'ml-5 sm:ml-8 bg-slate-50/70 dark:bg-white/[0.03]' : ''
                                }`}
                              >
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <span className="font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                                    {c.authorName}{' '}
                                    <span className="text-[10px] font-normal text-slate-500">· {c.authorRole}</span>
                                  </span>
                                  <span className="text-[11px] text-slate-400 tabular-nums">
                                    {formatEditorialWib(c.createdAt)}
                                    {c.editedAt && ` · Disunting ${formatEditorialWib(c.editedAt)}`}
                                  </span>
                                </div>
                                {editingCommentId === c.id ? (
                                  <div className="space-y-2 pt-1">
                                    <textarea
                                      rows={2}
                                      value={editingCommentBody}
                                      onChange={(e) => setEditingCommentBody(e.target.value)}
                                      className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#09090B] px-3 py-2 text-xs"
                                    />
                                    <div className="flex gap-2">
                                      <Button size="sm" loading={postingComment} loadingText="Menyimpan..." onClick={() => handleSaveCommentEdit(c.id)}>
                                        Simpan Perubahan
                                      </Button>
                                      <Button
                                        size="sm"
                                        variant="outline"
                                        onClick={() => {
                                          setEditingCommentId(null);
                                          setEditingCommentBody('');
                                        }}
                                      >
                                        Batal
                                      </Button>
                                    </div>
                                  </div>
                                ) : (
                                  <p className="text-slate-700 dark:text-slate-200 leading-relaxed">{c.body}</p>
                                )}
                                <div className="flex flex-wrap items-center gap-3 pt-1 text-[11px]">
                                  <button type="button" onClick={() => setReplyToId(c.id)} className="text-[#0284C7] font-semibold hover:underline cursor-pointer">
                                    Balas
                                  </button>
                                  {canEditThis && editingCommentId !== c.id && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setEditingCommentId(c.id);
                                        setEditingCommentBody(c.body || '');
                                      }}
                                      className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-300 hover:text-[#0284C7] font-semibold cursor-pointer"
                                    >
                                      <Edit3 className="w-3 h-3" /> Edit
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={async () => {
                                      await apiPost(`/api/public/editorial/comments/${encodeURIComponent(c.id)}/report`, { reason: 'Perlu tinjauan redaksi' });
                                      notify('Komentar dilaporkan ke moderator redaksi.', 'info');
                                    }}
                                    className="text-slate-400 hover:text-rose-500 cursor-pointer"
                                  >
                                    Laporkan
                                  </button>
                                </div>
                              </div>
                            );
                          })
                        )}
                      </div>

                      <form onSubmit={handleSubmitComment} className="space-y-2.5 pt-3 border-t border-slate-900/[0.08] dark:border-white/[0.10] text-xs">
                        {replyToId && (
                          <div className="flex items-center justify-between bg-sky-50/75 dark:bg-sky-950/30 px-3 py-1.5 rounded-lg">
                            <span>Membalas komentar</span>
                            <button type="button" onClick={() => setReplyToId(null)} className="font-semibold text-rose-600 cursor-pointer">Batal</button>
                          </div>
                        )}
                        {!user && (
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                            <input required minLength={3} placeholder="Nama Anda *" value={cmtName} onChange={(e) => setCmtName(e.target.value)} className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#09090B] px-3 py-2" />
                            <input required type="email" placeholder="Email Aktif (tidak dipublikasikan) *" value={cmtEmail} onChange={(e) => setCmtEmail(e.target.value)} className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#09090B] px-3 py-2" />
                          </div>
                        )}
                        <textarea
                          required
                          minLength={3}
                          rows={3}
                          placeholder="Tulis tanggapan yang konstruktif (tautan eksternal diblokir otomatis)..."
                          value={cmtBody}
                          onChange={(e) => setCmtBody(e.target.value)}
                          className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#09090B] px-3 py-2"
                        />
                        <Button type="submit" size="sm" loading={postingComment} loadingText="Mengirim...">
                          <Send className="w-3.5 h-3.5" /> Kirim Komentar
                        </Button>
                      </form>
                    </GlassCard>
                  )}
                </div>

                {/* Right Sidebar on Detail View */}
                <aside className="lg:col-span-4 space-y-5 lg:sticky lg:top-24">
                  <GlassCard className="p-5 space-y-3 text-xs">
                    <h2 className="font-display text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                      Informasi Publikasi
                    </h2>
                    <dl className="space-y-2 text-slate-600 dark:text-slate-300">
                      <div className="flex justify-between gap-2">
                        <dt className="text-slate-500">Kanal</dt>
                        <dd className="font-semibold text-[#0F172A] dark:text-[#F8FAFC]">{typeLabel}</dd>
                      </div>
                      <div className="flex justify-between gap-2">
                        <dt className="text-slate-500">Kategori</dt>
                        <dd className="font-semibold text-[#0284C7]">{detail.category}</dd>
                      </div>
                      <div className="flex justify-between gap-2">
                        <dt className="text-slate-500">Wilayah</dt>
                        <dd className="font-semibold">{detail.provinceName || 'Nasional'}</dd>
                      </div>
                      <div className="flex justify-between gap-2">
                        <dt className="text-slate-500">Terbit</dt>
                        <dd className="tabular-nums text-right">{formatEditorialWib(detail.publishedAt)}</dd>
                      </div>
                    </dl>
                  </GlassCard>

                  {/* 19-20: Artikel Terkait & Lainnya */}
                  {related.length > 0 && (
                    <GlassCard className="p-5 space-y-3.5">
                      <h2 className="font-display text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                        {typeLabel} Terkait &amp; Lainnya
                      </h2>
                      <div className="space-y-3">
                        {related.map((r) => (
                          <button
                            key={r.id}
                            type="button"
                            onClick={() => navigate(`${baseRoute}/${encodeURIComponent(r.slug)}`)}
                            className="w-full text-left group flex gap-3 items-start pb-3 border-b last:border-b-0 last:pb-0 border-slate-900/[0.08] dark:border-white/[0.10] cursor-pointer"
                          >
                            {r.thumbnailUrl && (
                              <img
                                src={apiUrl(r.thumbnailUrl)}
                                alt={r.title}
                                loading="lazy"
                                className="w-20 h-14 object-cover rounded-lg border border-slate-900/[0.08] dark:border-white/[0.10] shrink-0"
                              />
                            )}
                            <div className="min-w-0 space-y-1">
                              <p className="text-[10px] font-semibold uppercase text-[#0284C7]">{r.category}</p>
                              <h3 className="text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC] group-hover:text-[#0284C7] leading-snug line-clamp-2">
                                {r.title}
                              </h3>
                              <p className="text-[10px] text-slate-500 tabular-nums">{formatEditorialWib(r.publishedAt)}</p>
                            </div>
                          </button>
                        ))}
                      </div>
                    </GlassCard>
                  )}

                  <GlassCard className="p-5 space-y-2.5 text-xs">
                    <h2 className="font-display text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC]">Jelajahi Rubrik Lain</h2>
                    <div className="grid grid-cols-3 gap-2">
                      <button
                        type="button"
                        onClick={() => navigate('/berita')}
                        className="px-2.5 py-2 rounded-lg border border-slate-900/[0.10] dark:border-white/[0.12] font-semibold hover:border-[#0284C7] cursor-pointer text-center"
                      >
                        Berita
                      </button>
                      <button
                        type="button"
                        onClick={() => navigate('/artikel')}
                        className="px-2.5 py-2 rounded-lg border border-slate-900/[0.10] dark:border-white/[0.12] font-semibold hover:border-[#0284C7] cursor-pointer text-center"
                      >
                        Artikel
                      </button>
                      <button
                        type="button"
                        onClick={() => navigate('/opini')}
                        className="px-2.5 py-2 rounded-lg border border-slate-900/[0.10] dark:border-white/[0.12] font-semibold hover:border-[#0284C7] cursor-pointer text-center"
                      >
                        Opini
                      </button>
                    </div>
                  </GlassCard>
                </aside>
              </div>
            )}
          </>
        ) : (
          <>
            {/* Conditional Breaking / Sorotan Strip ONLY when real featured post exists */}
            {breakingItem && (
              <GlassCard className="px-4 py-3 flex flex-wrap items-center justify-between gap-3 border-amber-500/35">
                <div className="flex items-center gap-3 min-w-0">
                  <span className="whitespace-nowrap shrink-0">
                    <Badge tone="amber">Sorotan Redaksi</Badge>
                  </span>
                  <button
                    type="button"
                    onClick={() => navigate(`${baseRoute}/${encodeURIComponent(breakingItem.slug)}`)}
                    className="text-xs sm:text-sm font-semibold text-[#0F172A] dark:text-[#F8FAFC] hover:text-[#0284C7] truncate text-left cursor-pointer"
                  >
                    {breakingItem.title}
                  </button>
                </div>
                <span className="text-[11px] text-slate-500 tabular-nums shrink-0">
                  {formatEditorialWib(breakingItem.publishedAt)}
                </span>
              </GlassCard>
            )}

            {/* Filter & Search Toolbar */}
            <GlassCard className="p-4 space-y-3">
              <div className="flex flex-wrap items-center gap-3">
                <SearchBar
                  value={search}
                  onChange={(v) => {
                    setSearch(v);
                    setPage(1);
                  }}
                  placeholder={`Cari judul, topik, atau penulis ${typeLabel.toLowerCase()}...`}
                  className="flex-1 min-w-[220px]"
                />
                <select
                  aria-label="Filter kategori"
                  value={categorySlug || cat}
                  onChange={(e) => {
                    setCat(e.target.value);
                    setPage(1);
                    if (categorySlug) navigate(baseRoute);
                  }}
                  className="rounded-xl border border-slate-900/[0.12] dark:border-white/[0.14] bg-white dark:bg-[#09090B] px-3 py-2 text-xs min-h-[40px]"
                >
                  <option value="">Semua Kategori</option>
                  {categories.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
                {provinces.length > 0 && (
                  <select
                    aria-label="Filter provinsi"
                    value={provinceFilter}
                    onChange={(e) => {
                      setProvinceFilter(e.target.value);
                      setPage(1);
                    }}
                    className="rounded-xl border border-slate-900/[0.12] dark:border-white/[0.14] bg-white dark:bg-[#09090B] px-3 py-2 text-xs min-h-[40px]"
                  >
                    <option value="">Semua Wilayah</option>
                    {provinces.map((p) => (
                      <option key={p.code} value={p.code}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                )}
                {archives.length > 0 && (
                  <select
                    aria-label="Arsip bulan"
                    value={archiveMonth}
                    onChange={(e) => {
                      setArchiveMonth(e.target.value);
                      setPage(1);
                    }}
                    className="rounded-xl border border-slate-900/[0.12] dark:border-white/[0.14] bg-white dark:bg-[#09090B] px-3 py-2 text-xs min-h-[40px]"
                  >
                    <option value="">Semua Periode</option>
                    {archives.map((a) => (
                      <option key={a.month} value={a.month}>
                        {formatArchiveMonthLabel(a.month)} ({a.count})
                      </option>
                    ))}
                  </select>
                )}
                <select
                  aria-label="Urutkan"
                  value={sort}
                  onChange={(e) => {
                    setSort(e.target.value as any);
                    setPage(1);
                  }}
                  className="rounded-xl border border-slate-900/[0.12] dark:border-white/[0.14] bg-white dark:bg-[#09090B] px-3 py-2 text-xs min-h-[40px]"
                >
                  <option value="terbaru">Terbaru</option>
                  <option value="populer">Terpopuler</option>
                  <option value="rating">Rating Tertinggi</option>
                </select>
                {hasActiveFilter && (
                  <Button size="sm" variant="outline" onClick={resetAllFilters}>
                    Reset Filter
                  </Button>
                )}
              </div>
            </GlassCard>

            {loading ? (
              <SkeletonNews />
            ) : error ? (
              <DataErrorState
                title={`Gagal Memuat Portal ${typeLabel}`}
                message={error}
                onRetry={loadContent}
              />
            ) : items.length === 0 ? (
              <EmptyState
                title={hasActiveFilter ? `Tidak Ada ${typeLabel} yang Cocok` : `Belum Ada ${typeLabel} Publik`}
                description={
                  hasActiveFilter
                    ? 'Coba ubah kata kunci pencarian, kategori, atau filter wilayah untuk melihat publikasi lain.'
                    : `${typeLabel} yang diterbitkan akan tampil secara otomatis di halaman ini.`
                }
                actionLabel={hasActiveFilter ? 'Tampilkan Semua' : undefined}
                onAction={hasActiveFilter ? resetAllFilters : undefined}
              />
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                {/* Main Newsroom Feed (8 Columns) */}
                <div className="lg:col-span-8 space-y-6">
                  {leadStory && (
                    <GlassCard className="overflow-hidden glass-card-interactive">
                      <div className="p-5 sm:p-6 space-y-4">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                          <div className="flex items-center gap-2">
                            <Badge tone={isOpini ? 'amber' : isArticle ? 'sky' : 'emerald'}>
                              Headline Utama · {leadStory.category}
                            </Badge>
                            {leadStory.provinceName && (
                              <span className="text-[11px] text-slate-500">{leadStory.provinceName}</span>
                            )}
                          </div>
                          <span className="text-[11px] text-slate-500 tabular-nums">
                            {formatEditorialWib(leadStory.publishedAt)}
                          </span>
                        </div>

                        {leadStory.thumbnailUrl && (
                          <button
                            type="button"
                            onClick={() => navigate(`${baseRoute}/${encodeURIComponent(leadStory.slug)}`)}
                            className="block w-full aspect-video overflow-hidden rounded-xl border border-slate-900/[0.08] dark:border-white/[0.10] cursor-pointer"
                          >
                            <img
                              src={apiUrl(leadStory.thumbnailUrl)}
                              alt={leadStory.title}
                              className="w-full h-full object-cover"
                            />
                          </button>
                        )}

                        <div className="space-y-2">
                          <h2
                            className="font-display text-xl sm:text-2xl lg:text-[1.7rem] font-bold text-[#0F172A] dark:text-[#F8FAFC] leading-snug"
                            style={{ textWrap: 'balance' }}
                          >
                            <button
                              type="button"
                              onClick={() => navigate(`${baseRoute}/${encodeURIComponent(leadStory.slug)}`)}
                              className="text-left hover:text-[#0284C7] cursor-pointer"
                            >
                              {leadStory.title}
                            </button>
                          </h2>
                          <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed line-clamp-3">
                            {leadStory.excerpt}
                          </p>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-900/[0.08] dark:border-white/[0.10] text-xs text-slate-500 dark:text-slate-400">
                          <div className="flex flex-wrap items-center gap-3">
                            <span className="font-semibold text-[#0F172A] dark:text-[#F8FAFC]">{leadStory.authorName}</span>
                            <span>{leadStory.readingMinutes || 2} mnt baca</span>
                            <span className="inline-flex items-center gap-1 tabular-nums">
                              <Eye className="w-3.5 h-3.5 text-[#0284C7]" /> {Number(leadStory.viewsCount || 0).toLocaleString('id-ID')}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => navigate(`${baseRoute}/${encodeURIComponent(leadStory.slug)}`)}
                            className="inline-flex items-center gap-1 font-semibold text-[#0284C7] hover:underline cursor-pointer"
                          >
                            Baca Selengkapnya <ArrowRight className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    </GlassCard>
                  )}

                  {feedItems.length > 0 && (
                    <div className="space-y-4">
                      <div className="flex items-center justify-between">
                        <h2 className="font-display text-base sm:text-lg font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                          {hasActiveFilter ? `Hasil Pencarian ${typeLabel} (${total})` : `${typeLabel} Terbaru`}
                        </h2>
                        <span className="text-xs text-slate-500 tabular-nums">Halaman {page}</span>
                      </div>

                      <div className="space-y-3.5">
                        {feedItems.map((post) => (
                          <GlassCard key={post.id} className="p-4 sm:p-5 glass-card-interactive">
                            <div className="flex flex-col sm:flex-row gap-4">
                              {post.thumbnailUrl && (
                                <button
                                  type="button"
                                  onClick={() => navigate(`${baseRoute}/${encodeURIComponent(post.slug)}`)}
                                  className="sm:w-48 lg:w-52 shrink-0 aspect-video sm:aspect-[4/3] overflow-hidden rounded-xl border border-slate-900/[0.08] dark:border-white/[0.10] cursor-pointer"
                                >
                                  <img
                                    src={apiUrl(post.thumbnailUrl)}
                                    alt={post.title}
                                    loading="lazy"
                                    className="w-full h-full object-cover"
                                  />
                                </button>
                              )}
                              <div className="flex-1 min-w-0 flex flex-col justify-between gap-2.5">
                                <div className="space-y-1.5">
                                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                                    <span className="font-semibold text-[#0284C7] uppercase tracking-wide">
                                      {post.category}
                                      {post.provinceName ? ` · ${post.provinceName}` : ''}
                                    </span>
                                    <span className="tabular-nums">{formatEditorialWib(post.publishedAt)}</span>
                                  </div>
                                  <h3 className="font-display text-base sm:text-lg font-bold text-[#0F172A] dark:text-[#F8FAFC] leading-snug">
                                    <button
                                      type="button"
                                      onClick={() => navigate(`${baseRoute}/${encodeURIComponent(post.slug)}`)}
                                      className="text-left hover:text-[#0284C7] cursor-pointer"
                                    >
                                      {post.title}
                                    </button>
                                  </h3>
                                  <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 line-clamp-2 leading-relaxed">
                                    {post.excerpt}
                                  </p>
                                </div>

                                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400 pt-1">
                                  <div className="flex flex-wrap items-center gap-2.5">
                                    <span className="font-medium text-slate-700 dark:text-slate-300">{post.authorName}</span>
                                    <span>· {post.readingMinutes || 2} mnt baca</span>
                                    <span className="inline-flex items-center gap-1 tabular-nums">
                                      <Eye className="w-3 h-3 text-[#0284C7]" /> {Number(post.viewsCount || 0).toLocaleString('id-ID')}
                                    </span>
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() => navigate(`${baseRoute}/${encodeURIComponent(post.slug)}`)}
                                    className="inline-flex items-center gap-1 font-semibold text-[#0284C7] hover:underline cursor-pointer"
                                  >
                                    Baca {typeLabel} <ArrowRight className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </div>
                            </div>
                          </GlassCard>
                        ))}
                      </div>
                    </div>
                  )}

                  <Pagination page={page} totalItems={total} pageSize={pageSize} onPageChange={setPage} />
                </div>

                {/* Newsroom Right Sidebar (4 Columns) */}
                <aside className="lg:col-span-4 space-y-5 lg:sticky lg:top-24">
                  {/* Popular / Most Read based STRICTLY on real viewsCount */}
                  <GlassCard className="p-5 space-y-3.5">
                    <div className="flex items-center justify-between">
                      <h2 className="font-display text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                        {typeLabel} Populer
                      </h2>
                      <span className="text-[11px] text-slate-500">Berdasarkan Pembaca</span>
                    </div>
                    {popular.length === 0 ? (
                      <p className="text-xs text-slate-500">Belum ada data popularitas publikasi.</p>
                    ) : (
                      <ol className="space-y-3">
                        {popular.map((pop, idx) => (
                          <li
                            key={pop.id}
                            className="flex items-start gap-3 pb-3 border-b last:border-b-0 last:pb-0 border-slate-900/[0.08] dark:border-white/[0.10]"
                          >
                            <span className="font-mono text-sm font-bold text-[#0284C7] tabular-nums shrink-0 mt-0.5">
                              0{idx + 1}
                            </span>
                            <div className="min-w-0 space-y-1">
                              <button
                                type="button"
                                onClick={() => navigate(`${baseRoute}/${encodeURIComponent(pop.slug)}`)}
                                className="text-xs font-bold text-left text-[#0F172A] dark:text-[#F8FAFC] hover:text-[#0284C7] leading-snug line-clamp-2 cursor-pointer"
                              >
                                {pop.title}
                              </button>
                              <div className="flex flex-wrap items-center gap-2 text-[10px] text-slate-500 dark:text-slate-400">
                                <span>{pop.category}</span>
                                <span>·</span>
                                <span className="tabular-nums">{Number(pop.viewsCount || 0).toLocaleString('id-ID')} dibaca</span>
                              </div>
                            </div>
                          </li>
                        ))}
                      </ol>
                    )}
                  </GlassCard>

                  {/* Real Category Directory */}
                  {categories.length > 0 && (
                    <GlassCard className="p-5 space-y-3">
                      <h2 className="font-display text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                        Kanal Kategori
                      </h2>
                      <div className="flex flex-wrap gap-1.5">
                        {categories.map((c) => {
                          const activeCat = (categorySlug || cat).toLowerCase() === c.toLowerCase();
                          return (
                            <button
                              key={c}
                              type="button"
                              onClick={() => {
                                setCat(activeCat ? '' : c);
                                setPage(1);
                                if (categorySlug) navigate(baseRoute);
                              }}
                              className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                                activeCat
                                  ? 'bg-[#0284C7] text-white border-[#0284C7]'
                                  : 'border-slate-900/[0.10] dark:border-white/[0.12] bg-white/70 dark:bg-white/[0.04] hover:border-[#0284C7]'
                              }`}
                            >
                              {c}
                            </button>
                          );
                        })}
                      </div>
                    </GlassCard>
                  )}

                  {/* Real Monthly Archive */}
                  {archives.length > 0 && (
                    <GlassCard className="p-5 space-y-3">
                      <h2 className="font-display text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                        Arsip Bulanan
                      </h2>
                      <ul className="space-y-1.5 text-xs">
                        {archives.slice(0, 6).map((a) => (
                          <li key={a.month}>
                            <button
                              type="button"
                              onClick={() => {
                                setArchiveMonth(archiveMonth === a.month ? '' : a.month);
                                setPage(1);
                              }}
                              className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg transition-colors cursor-pointer ${
                                archiveMonth === a.month
                                  ? 'bg-[#0284C7]/12 text-[#0284C7] font-semibold'
                                  : 'hover:bg-slate-100/80 dark:hover:bg-white/[0.05] text-slate-700 dark:text-slate-300'
                              }`}
                            >
                              <span>{formatArchiveMonthLabel(a.month)}</span>
                              <span className="font-mono text-[11px] tabular-nums">{a.count}</span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    </GlassCard>
                  )}

                  {/* Sindikasi RSS */}
                  <GlassCard className="p-5 space-y-2 text-xs">
                    <h2 className="font-display text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                      Sindikasi RSS Resmi
                    </h2>
                    <p className="text-slate-600 dark:text-slate-400">
                      Berlangganan pembaruan terstruktur melalui umpan XML portal SATU DPBI.
                    </p>
                    <div className="flex flex-wrap gap-2 pt-1">
                      <a href="/rss-berita.xml" className="px-2.5 py-1 rounded-lg border border-slate-900/[0.10] dark:border-white/[0.12] hover:border-[#0284C7] font-medium">
                        RSS Berita
                      </a>
                      <a href="/rss-artikel.xml" className="px-2.5 py-1 rounded-lg border border-slate-900/[0.10] dark:border-white/[0.12] hover:border-[#0284C7] font-medium">
                        RSS Artikel
                      </a>
                      <a href="/rss-opini.xml" className="px-2.5 py-1 rounded-lg border border-slate-900/[0.10] dark:border-white/[0.12] hover:border-[#0284C7] font-medium">
                        RSS Opini
                      </a>
                    </div>
                  </GlassCard>
                </aside>
              </div>
            )}
          </>
        )}
      </main>
      <PublicFooter footerCopyright={cms.footer_copyright} />
    </div>
  );
}

// ==================== 1B. HALAMAN PROFIL PENULIS PUBLIK (/penulis/:key) ====================
export function PublicAuthorPage({ authorKey }: { authorKey: string }) {
  const { navigate } = useAuth();
  const cms = usePublicCms();
  const [author, setAuthor] = useState<any | null>(null);
  const [items, setItems] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    apiGet<{ author: any; items: any[] }>(`/api/public/authors/${encodeURIComponent(authorKey)}`, true)
      .then((res) => {
        setAuthor(res.author);
        setItems(res.items || []);
      })
      .catch(() => setAuthor(null))
      .finally(() => setLoading(false));
  }, [authorKey]);

  return (
    <div className="min-h-screen flex flex-col bg-white dark:bg-[#09090B] text-[#0F172A] dark:text-[#F8FAFC]">
      <PublicNavbar />
      <PublicPageBanner
        eyebrow="Profil Kontributor Resmi"
        title={author ? author.name : 'Profil Penulis Publik'}
        subtitle={
          author
            ? `${author.roleLabel} · ${author.provinceName}${author.positionTitle ? ` · ${author.positionTitle}` : ''}`
            : 'Rekam publikasi kontributor terverifikasi SATU DPBI.'
        }
        breadcrumbs={[
          { label: 'Beranda', path: '/' },
          { label: 'Berita', path: '/berita' },
          { label: author?.name || 'Penulis' },
        ]}
        rightSlot={
          <button
            type="button"
            onClick={() => navigate('/berita')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-900/[0.12] dark:border-white/[0.15] bg-white/85 dark:bg-white/[0.06] hover:border-[#0284C7] text-[#0F172A] dark:text-[#F8FAFC] text-xs font-semibold cursor-pointer transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> Kembali ke Portal Media
          </button>
        }
        compact
      />
      <main className="flex-1 max-w-5xl w-full mx-auto px-4 sm:px-6 pb-8 pt-6 relative z-10 space-y-6 motion-page-enter">

        {loading ? (
          <LoadingSkeleton rows={4} />
        ) : !author ? (
          <EmptyState title="Profil penulis tidak ditemukan" description="Penulis mungkin belum memiliki karya terpublikasi." />
        ) : (
          <>
            <GlassCard className="p-6 space-y-2">
              <Badge tone="sky">{author.roleLabel} · {author.provinceName}</Badge>
              <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">{author.name}</h1>
              {author.positionTitle && <p className="text-xs font-semibold text-[#0284C7]">{author.positionTitle}</p>}
              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300">{author.bio}</p>
              <p className="text-xs text-slate-500 pt-1">
                {author.publishedCount} publikasi terbit ({author.newsCount} berita · {author.articlesCount} artikel · {author.opinionsCount ?? 0} opini)
              </p>
            </GlassCard>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {items.map((p) => {
                const targetPrefix = p.contentType === 'opini' ? '/opini' : p.contentType === 'artikel' ? '/artikel' : '/berita';
                return (
                  <GlassCard key={p.id} className="p-5 space-y-2.5 flex flex-col justify-between">
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-[11px]">
                        <Badge tone={p.contentType === 'berita' ? 'amber' : 'sky'}>{p.contentType}</Badge>
                        <span className="text-slate-500">{formatTanggalIndonesia(p.publishedAt)}</span>
                      </div>
                      <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">{p.title}</h2>
                      <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-2">{p.excerpt}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => navigate(`${targetPrefix}/${encodeURIComponent(p.slug)}`)}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-[#0284C7] hover:underline self-start"
                    >
                      Baca Karya <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </GlassCard>
                );
              })}
            </div>
          </>
        )}
      </main>
      <PublicFooter footerCopyright={cms.footer_copyright} />
    </div>
  );
}

// ==================== 2. GALERI TERKURASI BEBAS PII & WATERMARK DOWNLOAD (/galeri) ====================
export function PublicGalleryPage() {
  const cms = usePublicCms();
  const [items, setItems] = useState<any[]>([]);
  const [albums, setAlbums] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [provinceFilter, setProvinceFilter] = useState('');
  const [albumFilter, setAlbumFilter] = useState('');
  const [mediaTypeFilter, setMediaTypeFilter] = useState<'all' | 'image' | 'video'>('all');
  const [layoutMode, setLayoutMode] = useState<'grid' | 'masonry'>('grid');
  const [search, setSearch] = useState('');
  const [selectedIdx, setSelectedIdx] = useState<number | null>(null);

  useEffect(() => {
    setLoading(true);
    apiGet<{ items: any[]; albums?: string[] }>('/api/public/gallery', true)
      .then((res) => {
        setItems(res.items || []);
        setAlbums(res.albums || []);
      })
      .catch(() => setItems([]))
      .finally(() => setLoading(false));
  }, []);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((item) => {
      if (provinceFilter && item.province_code !== provinceFilter) return false;
      if (albumFilter && (item.albumName || item.album_name) !== albumFilter) return false;
      const isVid = item.mediaType === 'video' || /\.(mp4|webm)(\?|$)/i.test(item.imageUrl || item.image_url);
      if (mediaTypeFilter === 'video' && !isVid) return false;
      if (mediaTypeFilter === 'image' && isVid) return false;
      if (
        q &&
        !String(item.title || '').toLowerCase().includes(q) &&
        !String(item.caption || '').toLowerCase().includes(q) &&
        !String(item.location || '').toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [items, provinceFilter, albumFilter, mediaTypeFilter, search]);

  const selected = selectedIdx !== null && filtered[selectedIdx] ? filtered[selectedIdx] : null;

  return (
    <div className="min-h-screen flex flex-col bg-white dark:bg-[#09090B] text-[#0F172A] dark:text-[#F8FAFC]">
      <PublicNavbar />
      <PublicPageBanner
        eyebrow="Dokumentasi Resmi Terkurasi"
        title="Galeri Budaya & Dokumentasi Nusantara"
        subtitle="Dokumentasi kegiatan pelajar Indonesia dari 38 provinsi dengan penyaringan privasi dan unduhan ber-watermark resmi DPBI."
        breadcrumbs={[{ label: 'Beranda', path: '/' }, { label: 'Galeri Nusantara' }]}
        rightSlot={
          <div className="inline-flex rounded-lg border border-slate-900/[0.12] dark:border-white/[0.15] bg-white/85 dark:bg-white/[0.06] p-1">
            <button
              type="button"
              onClick={() => setLayoutMode('grid')}
              className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-semibold cursor-pointer transition-colors ${
                layoutMode === 'grid' ? 'bg-[#0284C7] text-white' : 'text-[#475569] dark:text-[#CBD5E1] hover:text-[#0F172A] dark:hover:text-white'
              }`}
            >
              <Grid className="w-3.5 h-3.5" /> Grid
            </button>
            <button
              type="button"
              onClick={() => setLayoutMode('masonry')}
              className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-semibold cursor-pointer transition-colors ${
                layoutMode === 'masonry' ? 'bg-[#0284C7] text-white' : 'text-[#475569] dark:text-[#CBD5E1] hover:text-[#0F172A] dark:hover:text-white'
              }`}
            >
              <LayoutGrid className="w-3.5 h-3.5" /> Masonry
            </button>
          </div>
        }
      />
      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 pb-8 pt-6 relative z-10 space-y-6 motion-page-enter">
        <GlassCard className="p-4 flex flex-wrap items-center gap-3">
          <SearchBar value={search} onChange={setSearch} placeholder="Cari dokumentasi, kegiatan, lokasi..." className="flex-1 min-w-[180px]" />
          {albums.length > 0 && (
            <select value={albumFilter} onChange={(e) => setAlbumFilter(e.target.value)} className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs">
              <option value="">Semua Album</option>
              {albums.map((a) => (
                <option key={a} value={a}>{a}</option>
              ))}
            </select>
          )}
          <select value={provinceFilter} onChange={(e) => setProvinceFilter(e.target.value)} className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs">
            <option value="">Semua Wilayah</option>
            {INDONESIA_PROVINCES.map((p) => (
              <option key={p.code} value={p.code}>{p.name}</option>
            ))}
          </select>
          <select value={mediaTypeFilter} onChange={(e) => setMediaTypeFilter(e.target.value as any)} className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs">
            <option value="all">Foto &amp; Video</option>
            <option value="image">Foto Saja</option>
            <option value="video">Video Saja</option>
          </select>
        </GlassCard>

        {loading ? (
          <LoadingSkeleton rows={4} />
        ) : filtered.length === 0 ? (
          <EmptyState title="Galeri Belum Tersedia" description="Foto/video dokumentasi yang telah disetujui akan tampil di sini." />
        ) : (
          <div className={layoutMode === 'masonry' ? 'columns-1 sm:columns-2 lg:columns-3 gap-5 space-y-5' : 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5'}>
            {filtered.map((item, idx) => {
              const isVideo = item.mediaType === 'video' || /\.(mp4|webm)(\?|$)/i.test(item.imageUrl || item.image_url);
              const imgSrc = apiUrl(item.imageUrl || item.image_url);
              return (
                <GlassCard key={item.id} className={`overflow-hidden flex flex-col justify-between motion-card ${layoutMode === 'masonry' ? 'break-inside-avoid mb-5' : ''}`}>
                  <button type="button" onClick={() => setSelectedIdx(idx)} className="text-left group w-full">
                    <div className={`${layoutMode === 'masonry' ? '' : 'aspect-[16/10]'} bg-slate-900/5 dark:bg-slate-800 overflow-hidden relative`}>
                      {isVideo ? (
                        <div className="relative w-full h-48 bg-slate-950 flex items-center justify-center">
                          <video src={imgSrc} muted playsInline preload="metadata" className="w-full h-full object-cover opacity-90" />
                          <span className="absolute top-2.5 right-2.5 inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-900/80 text-white text-[10px] font-semibold">
                            <Film className="w-3 h-3" /> Video
                          </span>
                        </div>
                      ) : (
                        <img src={imgSrc} alt={item.alt_text || item.title} loading="lazy" className="w-full h-full object-cover group-hover:scale-[1.02] transition-transform" />
                      )}
                    </div>
                    <div className="p-4 space-y-1.5">
                      <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500">
                        <span className="font-semibold text-[#0284C7]">{item.provinceName}</span>
                        <span className="inline-flex items-center gap-1 truncate">
                          <Camera className="w-3 h-3 shrink-0" /> {item.photographerName || item.photo_credit}
                        </span>
                      </div>
                      <h2 className="text-sm font-bold text-slate-900 dark:text-white group-hover:text-[#0284C7]">{item.title}</h2>
                      <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-2">{item.caption}</p>
                    </div>
                  </button>
                </GlassCard>
              );
            })}
          </div>
        )}
      </main>

      <Modal
        open={Boolean(selected)}
        onClose={() => setSelectedIdx(null)}
        title={selected?.title || 'Pratinjau Media'}
        subtitle={selected ? `${selected.albumName || selected.album_name || 'Galeri Nusantara'} · ${selected.provinceName}` : undefined}
        maxWidth="max-w-4xl"
      >
        {selected && (
          <div className="space-y-4">
            <div className="relative rounded-xl overflow-hidden bg-slate-950 flex items-center justify-center max-h-[58vh]">
              {selected.mediaType === 'video' || /\.(mp4|webm)(\?|$)/i.test(selected.imageUrl || selected.image_url) ? (
                <video src={apiUrl(selected.imageUrl || selected.image_url)} controls autoPlay={false} className="w-full max-h-[56vh]" />
              ) : (
                <img src={apiUrl(selected.imageUrl || selected.image_url)} alt={selected.alt_text || selected.title} className="w-full max-h-[56vh] object-contain" />
              )}
            </div>
            <div className="space-y-3 text-xs">
              <p className="text-sm text-slate-700 dark:text-slate-200 leading-relaxed">{selected.caption}</p>
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-slate-50 dark:bg-slate-900/70 p-3">
                <div className="space-y-0.5">
                  <p><strong>Kredit:</strong> {selected.photographerName || selected.photo_credit}</p>
                  <p className="text-slate-500">{selected.usage_rights || 'Hak Publikasi Resmi DPBI'} · {selected.downloadCount || 0} unduhan</p>
                </div>
                {selected.allowDownload ? (
                  <a
                    href={apiUrl(selected.downloadUrl || `/api/public/gallery/${selected.id}/download`)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#0284C7] text-white font-semibold"
                  >
                    <Download className="w-3.5 h-3.5" /> Unduh Ber-Watermark
                  </a>
                ) : (
                  <Badge tone="neutral">Unduhan Dinonaktifkan Pengelola</Badge>
                )}
              </div>
              {filtered.length > 1 && selectedIdx !== null && (
                <div className="flex items-center justify-between pt-1">
                  <Button size="sm" variant="outline" onClick={() => setSelectedIdx((selectedIdx - 1 + filtered.length) % filtered.length)}>
                    <ChevronLeft className="w-4 h-4" /> Sebelumnya
                  </Button>
                  <span className="font-mono text-slate-500 tabular-nums">{selectedIdx + 1} / {filtered.length}</span>
                  <Button size="sm" variant="outline" onClick={() => setSelectedIdx((selectedIdx + 1) % filtered.length)}>
                    Berikutnya <ChevronRight className="w-4 h-4" />
                  </Button>
                </div>
              )}
            </div>
          </div>
        )}
      </Modal>
      <PublicFooter footerCopyright={cms.footer_copyright} />
    </div>
  );
}

// ==================== 3. FORMULIR PUBLIK DINAMIS (18 FIELD + BRANCHING + TOKEN/INVITE) ====================
export function PublicFormsPage({ slug }: { slug?: string }) {
  const { navigate, notify } = useAuth();
  const cms = usePublicCms();
  const [forms, setForms] = useState<any[]>([]);
  const [activeForm, setActiveForm] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [applicantName, setApplicantName] = useState('');
  const [applicantEmail, setApplicantEmail] = useState('');
  const [applicantPhone, setApplicantPhone] = useState('');
  const [provinceCode, setProvinceCode] = useState('31');
  const [answers, setAnswers] = useState<Record<string, any>>({});
  const [privacyConsent, setPrivacyConsent] = useState(false);
  const [uploadingFieldKey, setUploadingFieldKey] = useState<string | null>(null);
  const [fileUploadStates, setFileUploadStates] = useState<Record<string, { status: 'menunggu' | 'mengunggah' | 'berhasil' | 'gagal'; fileName?: string; error?: string }>>({});
  const [currentSectionIdx, setCurrentSectionIdx] = useState(0);
  const [touchedSections, setTouchedSections] = useState<number[]>([0]);
  const [submittedAttempt, setSubmittedAttempt] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [submitErrors, setSubmitErrors] = useState<string[]>([]);
  const [incompleteSummary, setIncompleteSummary] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [receipt, setReceipt] = useState<{ code: string; message: string } | null>(null);
  const [errorCode, setErrorCode] = useState<number | null>(null);
  const [draftSaving, setDraftSaving] = useState(false);
  const [draftSavedAt, setDraftSavedAt] = useState<string | null>(null);
  const [startedAt] = useState(() => Date.now());

  const urlParams = useMemo(() => new URLSearchParams(typeof window !== 'undefined' ? window.location.search : ''), [slug]);
  const accessTokenParam = urlParams.get('token') || urlParams.get('accessToken') || '';
  const inviteParam = urlParams.get('invite') || urlParams.get('inviteToken') || '';
  const draftKey = useMemo(() => {
    if (!slug || typeof window === 'undefined') return '';
    const storageKey = `dpbi-form-draft-key-${slug}`;
    let existing = window.localStorage.getItem(storageKey);
    if (!existing) {
      existing = `fd-${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`;
      window.localStorage.setItem(storageKey, existing);
    }
    return existing;
  }, [slug]);

  useEffect(() => {
    setLoading(true);
    setError(null);
    setErrorCode(null);
    setReceipt(null);
    setDraftSavedAt(null);
    setCurrentSectionIdx(0);
    setTouchedSections([0]);
    setSubmittedAttempt(false);
    setFieldErrors({});
    setSubmitErrors([]);
    setIncompleteSummary('');
    setFileUploadStates({});
    if (slug) {
      const qs = new URLSearchParams({ slug });
      if (accessTokenParam) qs.set('token', accessTokenParam);
      if (inviteParam) qs.set('invite', inviteParam);
      apiGet<{ form: any; redirectSlug?: string | null }>(`/api/public/forms/by-slug?${qs.toString()}`, true)
        .then(async (res) => {
          if (res.redirectSlug && res.redirectSlug !== slug) {
            navigate(`/formulir/${res.redirectSlug}${window.location.search}`);
          }
          setActiveForm(res.form);
          if (res.form?.invitedEmail) setApplicantEmail(res.form.invitedEmail);
          if (res.form?.invitedName) setApplicantName(res.form.invitedName);
          if (res.form?.allowDraft !== false && draftKey) {
            try {
              const dr = await apiGet<{ draft: { applicantName?: string; applicantEmail?: string; answers?: Record<string, any>; updatedAt?: string } | null }>(
                `/api/public/forms/by-slug/draft?slug=${encodeURIComponent(res.form?.slug || slug)}&draftKey=${encodeURIComponent(draftKey)}`,
                true
              );
              if (dr?.draft) {
                if (dr.draft.applicantName && !res.form?.invitedName) setApplicantName(dr.draft.applicantName);
                if (dr.draft.applicantEmail && !res.form?.invitedEmail) setApplicantEmail(dr.draft.applicantEmail);
                if (dr.draft.answers) setAnswers(dr.draft.answers);
                if (dr.draft.updatedAt) setDraftSavedAt(dr.draft.updatedAt);
              }
            } catch {
              // ignore missing draft
            }
          }
        })
        .catch((err) => {
          if (err instanceof ApiError && (err.status === 410 || err.payload?.formClosed)) {
            setErrorCode(410);
          } else if (err instanceof ApiError) {
            setErrorCode(err.status);
          }
          setError(err instanceof Error ? err.message : 'Formulir tidak tersedia.');
        })
        .finally(() => setLoading(false));
    } else {
      setActiveForm(null);
      apiGet<{ forms: any[] }>('/api/public/forms', true)
        .then((res) => setForms(res.forms || []))
        .catch(() => setForms([]))
        .finally(() => setLoading(false));
    }
  }, [slug, navigate, accessTokenParam, inviteParam, draftKey]);

  const formSections = useMemo(
    () =>
      splitFormIntoSections((activeForm?.fields as ExtendedFormField[]) || [], {
        includeIdentitySection: true,
        includeConsentSection: true,
      }),
    [activeForm?.fields]
  );

  const failedUploadKeys = useMemo(
    () => Object.entries(fileUploadStates).filter(([, s]) => s.status === 'gagal').map(([k]) => k),
    [fileUploadStates]
  );
  const uploadingKeys = useMemo(
    () => Object.entries(fileUploadStates).filter(([, s]) => s.status === 'mengunggah').map(([k]) => k),
    [fileUploadStates]
  );

  const liveValidation = useMemo(
    () =>
      validateDynamicFormFull((activeForm?.fields as ExtendedFormField[]) || [], answers, {
        checkIdentity: {
          name: applicantName,
          email: applicantEmail,
          phone: applicantPhone,
          provinceCode,
        },
        checkPrivacyConsent: privacyConsent,
        requirePrivacyConsent: true,
        includeIdentitySection: true,
        includeConsentSection: true,
        uploadedFailedKeys: failedUploadKeys,
        uploadingKeys,
        touchedSections,
        submittedAttempt,
      }),
    [activeForm?.fields, answers, applicantName, applicantEmail, applicantPhone, provinceCode, privacyConsent, failedUploadKeys, uploadingKeys, touchedSections, submittedAttempt]
  );

  const handleSaveDraft = async () => {
    if (!activeForm || !draftKey) return;
    setDraftSaving(true);
    try {
      const res = await apiPost<{ ok: boolean; updatedAt: string }>('/api/public/forms/by-slug/draft', {
        slug: activeForm.slug,
        draftKey,
        applicantName,
        applicantEmail,
        answers,
      });
      setDraftSavedAt(res.updatedAt);
      notify('Draf pengisian formulir tersimpan aman (belum diajukan resmi).', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menyimpan draf.', 'error');
    } finally {
      setDraftSaving(false);
    }
  };

  const clearFieldErr = (key: string) => {
    setFieldErrors((prev) => {
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  };

  const handleUploadFormFieldFile = async (fieldKey: string, file: File) => {
    if (!activeForm) return;
    setUploadingFieldKey(fieldKey);
    setFileUploadStates((prev) => ({
      ...prev,
      [fieldKey]: { status: 'mengunggah', fileName: file.name },
    }));
    clearFieldErr(fieldKey);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const qs = new URLSearchParams({ slug: activeForm.slug });
      if (accessTokenParam) qs.set('token', accessTokenParam);
      if (inviteParam) qs.set('invite', inviteParam);
      const res = await apiPostFormData<{ ok: boolean; fileId: string; originalName: string; mimeType: string }>(
        `/api/public/forms/by-slug/upload?${qs.toString()}`,
        fd
      );
      if (!res?.fileId) {
        throw new Error('Server tidak mengembalikan ID berkas yang sah.');
      }
      setAnswers((prev) => ({
        ...prev,
        [fieldKey]: { fileId: res.fileId, fileName: res.originalName, mimeType: res.mimeType, status: 'berhasil' },
      }));
      setFileUploadStates((prev) => ({
        ...prev,
        [fieldKey]: { status: 'berhasil', fileName: res.originalName },
      }));
      notify(`Berkas "${res.originalName}" berhasil diunggah.`, 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal mengunggah berkas.';
      setAnswers((prev) => {
        const next = { ...prev };
        delete next[fieldKey];
        return next;
      });
      setFileUploadStates((prev) => ({
        ...prev,
        [fieldKey]: { status: 'gagal', fileName: file.name, error: msg },
      }));
      setFieldErrors((prev) => ({ ...prev, [fieldKey]: `Unggahan "${file.name}" gagal: ${msg}` }));
      notify(msg, 'error');
    } finally {
      setUploadingFieldKey(null);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeForm || submitting) return;
    setSubmittedAttempt(true);
    const fullCheck = validateDynamicFormFull((activeForm.fields as ExtendedFormField[]) || [], answers, {
      checkIdentity: {
        name: applicantName,
        email: applicantEmail,
        phone: applicantPhone,
        provinceCode,
      },
      checkPrivacyConsent: privacyConsent,
      requirePrivacyConsent: true,
      includeIdentitySection: true,
      includeConsentSection: true,
      uploadedFailedKeys: failedUploadKeys,
      uploadingKeys,
      touchedSections,
      submittedAttempt: true,
    });

    if (!fullCheck.valid) {
      setFieldErrors(fullCheck.fieldErrors);
      setSubmitErrors(fullCheck.errors);
      setIncompleteSummary(fullCheck.summaryMessage);
      if (fullCheck.firstInvalidSectionIndex >= 0) {
        setCurrentSectionIdx(fullCheck.firstInvalidSectionIndex);
      }
      notify(fullCheck.summaryMessage || fullCheck.errors[0], 'error');
      return;
    }

    setFieldErrors({});
    setSubmitErrors([]);
    setIncompleteSummary('');
    setSubmitting(true);
    try {
      const qs = new URLSearchParams({ slug: activeForm.slug });
      if (accessTokenParam) qs.set('token', accessTokenParam);
      if (inviteParam) qs.set('invite', inviteParam);
      const res = await apiPost<{ ok: boolean; submissionCode: string; confirmationMessage?: string }>(
        `/api/public/forms/by-slug/submit?${qs.toString()}`,
        {
          applicantName,
          applicantEmail,
          applicantPhone,
          provinceCode,
          answers,
          privacyConsent,
          requirePrivacyConsent: true,
          accessToken: accessTokenParam || undefined,
          inviteToken: inviteParam || undefined,
          completionSeconds: Math.round((Date.now() - startedAt) / 1000),
        }
      );
      setReceipt({
        code: res.submissionCode,
        message: res.confirmationMessage || activeForm.confirmationMessage || 'Kiriman formulir Anda tercatat resmi.',
      });
      notify(`Formulir tercatat (${res.submissionCode}).`, 'success');
    } catch (err) {
      if (err instanceof ApiError && err.status === 422 && err.payload?.fieldErrors) {
        const srvErrors = err.payload.fieldErrors as Record<string, string>;
        setFieldErrors(srvErrors);
        setSubmitErrors(Object.values(srvErrors));
        if (typeof err.payload.summaryMessage === 'string') setIncompleteSummary(err.payload.summaryMessage);
        if (typeof err.payload.firstInvalidSectionIndex === 'number' && err.payload.firstInvalidSectionIndex >= 0) {
          setCurrentSectionIdx(err.payload.firstInvalidSectionIndex);
        }
      }
      notify(err instanceof Error ? err.message : 'Gagal mengirim formulir.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-white dark:bg-[#09090B] text-[#0F172A] dark:text-[#F8FAFC]">
      <PublicNavbar />
      <PublicPageBanner
        eyebrow="Pendaftaran & Partisipasi Publik"
        title={slug && activeForm ? activeForm.title : 'Formulir Kegiatan & Seleksi DPBI'}
        subtitle={
          slug && activeForm
            ? activeForm.description
            : 'Formulir pendaftaran Duta, survei resmi, dan partisipasi kegiatan budaya yang dikelola Sekretariat DPBI.'
        }
        breadcrumbs={[
          { label: 'Beranda', path: '/' },
          ...(slug ? [{ label: 'Formulir', path: '/formulir' }, { label: activeForm?.title || 'Isi Formulir' }] : [{ label: 'Formulir Publik' }]),
        ]}
        compact={Boolean(slug)}
      />
      <main className="flex-1 max-w-5xl w-full mx-auto px-4 sm:px-6 pb-8 pt-6 relative z-10 space-y-6 motion-page-enter">
        {slug ? (
          <>
            <button
              type="button"
              onClick={() => navigate('/formulir')}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0284C7] hover:underline"
            >
              <ArrowLeft className="w-3.5 h-3.5" /> Kembali ke Daftar Formulir
            </button>

            {loading ? (
              <LoadingSkeleton rows={5} />
            ) : errorCode === 410 ? (
              <ErrorView
                code={410}
                message={error || 'Formulir atau tautan ini telah berakhir, mencapai kuota maksimal, atau ditutup permanen.'}
                onBack={() => navigate('/formulir')}
              />
            ) : error || !activeForm ? (
              <GlassCard className="p-8 text-center space-y-3">
                <h1 className="font-display text-xl font-bold">Formulir Tidak Dapat Dibuka</h1>
                <p className="text-sm text-slate-600 dark:text-slate-300">{error}</p>
                <div className="flex justify-center gap-2">
                  <Button size="sm" onClick={() => navigate('/formulir')}>Lihat Formulir Publik</Button>
                  <Button size="sm" variant="outline" onClick={() => navigate('/login')}>Masuk Akun SATU DPBI</Button>
                </div>
              </GlassCard>
            ) : receipt ? (
              <GlassCard className="p-6 sm:p-8 space-y-4 border-emerald-300 dark:border-emerald-800">
                <div className="flex items-center gap-2.5 text-emerald-700 dark:text-emerald-400">
                  <CheckCircle2 className="w-6 h-6 shrink-0" />
                  <h1 className="font-display text-xl font-bold">Pendaftaran / Pengisian Berhasil Dicatat</h1>
                </div>
                <p className="text-sm text-slate-600 dark:text-slate-300">{receipt.message}</p>
                <div className="rounded-xl bg-slate-50 dark:bg-slate-800/70 p-4 flex items-center justify-between gap-3">
                  <div>
                    <p className="text-[11px] text-slate-500">Kode Referensi Bukti</p>
                    <p className="font-mono text-lg font-bold text-[#0284C7]">{receipt.code}</p>
                  </div>
                  <Button size="sm" variant="outline" onClick={() => navigator.clipboard?.writeText(receipt.code)}>
                    <Copy className="w-3.5 h-3.5" /> Salin
                  </Button>
                </div>
              </GlassCard>
            ) : (
              <GlassCard className="p-6 sm:p-8 space-y-5">
                <div className="border-b border-slate-200 dark:border-slate-800 pb-4 space-y-1.5">
                  <p className="text-xs font-semibold uppercase tracking-wider text-[#0284C7]">
                    Formulir Resmi · {activeForm.category} {activeForm.provinceName ? `· ${activeForm.provinceName}` : ''}
                  </p>
                  <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">{activeForm.title}</h1>
                  {activeForm.description && <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300">{activeForm.description}</p>}
                </div>

                {activeForm.isOpen === false ? (
                  <div className="rounded-xl border border-amber-300 bg-amber-50 dark:bg-amber-950/30 p-4 flex items-start gap-3 text-xs sm:text-sm text-amber-900 dark:text-amber-200">
                    <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5 text-amber-600" />
                    <div>
                      <p className="font-bold">Formulir Tidak Sedang Menerima Kiriman</p>
                      <p>{activeForm.reason || activeForm.closedMessage}</p>
                    </div>
                  </div>
                ) : (
                  <form noValidate onSubmit={handleSubmit} className="space-y-5">
                    {/* Multi-section progress & status tabs */}
                    {(() => {
                      const totalSecs = Math.max(1, formSections.length);
                      const completedSecs = liveValidation.sectionStatuses.filter((s) => s === 'lengkap').length;
                      const pct = Math.round((completedSecs / totalSecs) * 100);
                      const goSection = (nextIdx: number) => {
                        setTouchedSections((prev) => Array.from(new Set([...prev, currentSectionIdx, nextIdx])));
                        setCurrentSectionIdx(Math.max(0, Math.min(totalSecs - 1, nextIdx)));
                      };
                      const activeSec = formSections[currentSectionIdx] || formSections[0];
                      const statusLabelMap: Record<FormSectionStatus, string> = {
                        belum_dimulai: 'Belum dimulai',
                        sedang_dikerjakan: 'Sedang diisi',
                        belum_lengkap: 'Belum lengkap',
                        lengkap: 'Lengkap',
                        memiliki_kesalahan: 'Perlu diperbaiki',
                      };
                      return (
                        <>
                          <div className="glass-surface rounded-xl p-3.5 space-y-2">
                            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                              <span className="font-semibold text-slate-800 dark:text-slate-100">
                                Kemajuan Validitas Bagian: <span className="font-mono tabular-nums text-[#0284C7]">{pct}%</span> ({completedSecs}/{totalSecs} bagian lengkap)
                              </span>
                              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                                Bagian {currentSectionIdx + 1} dari {totalSecs}
                              </span>
                            </div>
                            <div className="h-1.5 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                              <div className="h-full bg-[#0284C7] transition-all duration-200" style={{ width: `${pct}%` }} />
                            </div>
                            <nav aria-label="Daftar bagian formulir" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 pt-1">
                              {formSections.map((sec, idx) => {
                                const st = liveValidation.sectionStatuses[idx] || 'belum_dimulai';
                                const isActive = idx === currentSectionIdx;
                                const isComplete = st === 'lengkap';
                                const hasErr = st === 'memiliki_kesalahan';
                                return (
                                  <button
                                    key={sec.id}
                                    type="button"
                                    onClick={() => goSection(idx)}
                                    aria-current={isActive ? 'step' : undefined}
                                    className={`text-left px-3 py-2 rounded-xl border text-xs transition-colors ${
                                      hasErr
                                        ? 'border-rose-400 dark:border-rose-700 bg-rose-50/75 dark:bg-rose-950/30'
                                        : isActive
                                        ? 'border-[#0284C7] bg-sky-50/75 dark:bg-sky-950/40'
                                        : isComplete
                                        ? 'border-emerald-300 dark:border-emerald-800 bg-emerald-50/50 dark:bg-emerald-950/20'
                                        : 'border-slate-900/[0.10] dark:border-white/[0.12] hover:border-slate-400 dark:hover:border-white/25'
                                    }`}
                                  >
                                    <div className="flex items-center justify-between gap-1.5">
                                      <span className="font-semibold truncate text-slate-900 dark:text-white">
                                        {idx + 1}. {sec.title}
                                      </span>
                                      {isComplete && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />}
                                    </div>
                                    <span
                                      className={`block text-[10px] font-semibold mt-0.5 ${
                                        hasErr
                                          ? 'text-rose-600 dark:text-rose-400'
                                          : isComplete
                                          ? 'text-emerald-700 dark:text-emerald-400'
                                          : 'text-slate-500 dark:text-slate-400'
                                      }`}
                                    >
                                      {statusLabelMap[st]}
                                    </span>
                                  </button>
                                );
                              })}
                            </nav>
                          </div>

                          {incompleteSummary && submitErrors.length > 0 && (
                            <div role="status" className="rounded-xl border border-rose-300 dark:border-rose-800 bg-rose-50/80 dark:bg-rose-950/35 px-4 py-2.5 text-xs font-semibold text-rose-800 dark:text-rose-200">
                              {incompleteSummary}
                            </div>
                          )}

                          <FormErrorSummary errors={submitErrors} />

                          {/* Section Body */}
                          {activeSec?.kind === 'identity' && (
                            <div className="space-y-3">
                              <div>
                                <h2 className="text-sm font-bold text-slate-900 dark:text-white">{activeSec.title}</h2>
                                {activeSec.description && <p className="text-xs text-slate-500 dark:text-slate-400">{activeSec.description}</p>}
                              </div>
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                                <div>
                                  <label htmlFor="frm-name" className="block text-xs font-semibold mb-1">Nama Lengkap *</label>
                                  <input id="frm-name" required minLength={3} aria-invalid={Boolean(fieldErrors.__applicantName)} value={applicantName} onChange={(e) => { setApplicantName(e.target.value); clearFieldErr('__applicantName'); }} className={`w-full rounded-xl border bg-white dark:bg-slate-950 px-3.5 py-2.5 text-sm ${fieldErrors.__applicantName ? 'border-rose-500 ring-1 ring-rose-500/40' : 'border-slate-300 dark:border-slate-700'}`} />
                                  {fieldErrors.__applicantName && <p className="text-[11px] text-rose-600 dark:text-rose-400 mt-1">{fieldErrors.__applicantName}</p>}
                                </div>
                                <div>
                                  <label htmlFor="frm-email" className="block text-xs font-semibold mb-1">Email Aktif *</label>
                                  <input id="frm-email" type="email" required aria-invalid={Boolean(fieldErrors.__applicantEmail)} value={applicantEmail} onChange={(e) => { setApplicantEmail(e.target.value); clearFieldErr('__applicantEmail'); }} className={`w-full rounded-xl border bg-white dark:bg-slate-950 px-3.5 py-2.5 text-sm ${fieldErrors.__applicantEmail ? 'border-rose-500 ring-1 ring-rose-500/40' : 'border-slate-300 dark:border-slate-700'}`} />
                                  {fieldErrors.__applicantEmail && <p className="text-[11px] text-rose-600 dark:text-rose-400 mt-1">{fieldErrors.__applicantEmail}</p>}
                                </div>
                                <div>
                                  <label htmlFor="frm-phone" className="block text-xs font-semibold mb-1">WhatsApp / Telepon</label>
                                  <input id="frm-phone" type="tel" aria-invalid={Boolean(fieldErrors.__applicantPhone)} value={applicantPhone} onChange={(e) => { setApplicantPhone(e.target.value); clearFieldErr('__applicantPhone'); }} className={`w-full rounded-xl border bg-white dark:bg-slate-950 px-3.5 py-2.5 text-sm ${fieldErrors.__applicantPhone ? 'border-rose-500 ring-1 ring-rose-500/40' : 'border-slate-300 dark:border-slate-700'}`} />
                                  {fieldErrors.__applicantPhone && <p className="text-[11px] text-rose-600 dark:text-rose-400 mt-1">{fieldErrors.__applicantPhone}</p>}
                                </div>
                                <div>
                                  <label htmlFor="frm-prov" className="block text-xs font-semibold mb-1">Asal Provinsi *</label>
                                  <select id="frm-prov" aria-invalid={Boolean(fieldErrors.__provinceCode)} value={provinceCode} onChange={(e) => { setProvinceCode(e.target.value); clearFieldErr('__provinceCode'); }} className={`w-full rounded-xl border bg-white dark:bg-slate-950 px-3.5 py-2.5 text-sm ${fieldErrors.__provinceCode ? 'border-rose-500 ring-1 ring-rose-500/40' : 'border-slate-300 dark:border-slate-700'}`}>
                                    {INDONESIA_PROVINCES.map((p) => (
                                      <option key={p.code} value={p.code}>{p.name}</option>
                                    ))}
                                  </select>
                                  {fieldErrors.__provinceCode && <p className="text-[11px] text-rose-600 dark:text-rose-400 mt-1">{fieldErrors.__provinceCode}</p>}
                                </div>
                              </div>
                            </div>
                          )}

                          {activeSec?.kind === 'fields' && (
                            <div className="space-y-4">
                              <div className="border-b border-slate-200/80 dark:border-slate-800 pb-2">
                                <h2 className="text-sm font-bold text-[#0284C7]">{activeSec.title}</h2>
                                {activeSec.description && <p className="text-xs text-slate-500 mt-0.5">{activeSec.description}</p>}
                              </div>
                              {activeSec.fields.map((f) => {
                                if (!isFieldVisibleByBranching(f, answers)) return null;
                                if (f.type === 'description') {
                                  return (
                                    <div key={f.key} className="rounded-xl bg-slate-50 dark:bg-slate-900 p-3 text-xs text-slate-600 dark:text-slate-300">
                                      <p className="font-bold text-slate-900 dark:text-white">{f.label}</p>
                                      {f.description && <p className="mt-0.5">{f.description}</p>}
                                    </div>
                                  );
                                }
                                const curVal = answers[f.key];
                                const errMsg = fieldErrors[f.key];
                                const inputBorderCls = errMsg ? 'border-rose-500 ring-1 ring-rose-500/40' : 'border-slate-300 dark:border-slate-700';

                                if (f.type === 'textarea') {
                                  return (
                                    <div key={f.key}>
                                      <label className="block text-xs font-semibold mb-1">{f.label} {f.required ? '*' : ''}</label>
                                      <textarea required={f.required} aria-invalid={Boolean(errMsg)} rows={3} placeholder={f.placeholder} value={typeof curVal === 'string' ? curVal : ''} onChange={(e) => { setAnswers((p) => ({ ...p, [f.key]: e.target.value })); clearFieldErr(f.key); }} className={`w-full rounded-xl border bg-white dark:bg-slate-950 px-3.5 py-2.5 text-sm ${inputBorderCls}`} />
                                      {errMsg && <p className="text-[11px] text-rose-600 dark:text-rose-400 mt-1">{errMsg}</p>}
                                    </div>
                                  );
                                }
                                if (f.type === 'select' && Array.isArray(f.options)) {
                                  return (
                                    <div key={f.key}>
                                      <label className="block text-xs font-semibold mb-1">{f.label} {f.required ? '*' : ''}</label>
                                      <select required={f.required} aria-invalid={Boolean(errMsg)} value={typeof curVal === 'string' ? curVal : ''} onChange={(e) => { setAnswers((p) => ({ ...p, [f.key]: e.target.value })); clearFieldErr(f.key); }} className={`w-full rounded-xl border bg-white dark:bg-slate-950 px-3.5 py-2.5 text-sm ${inputBorderCls}`}>
                                        <option value="">Pilih jawaban...</option>
                                        {f.options.map((opt) => (<option key={opt} value={opt}>{opt}</option>))}
                                      </select>
                                      {errMsg && <p className="text-[11px] text-rose-600 dark:text-rose-400 mt-1">{errMsg}</p>}
                                    </div>
                                  );
                                }
                                if (f.type === 'radio' && Array.isArray(f.options)) {
                                  return (
                                    <fieldset key={f.key} className={`space-y-1.5 rounded-xl p-3 border ${errMsg ? 'border-rose-500 bg-rose-50/40 dark:bg-rose-950/20' : 'border-transparent'}`}>
                                      <legend className="text-xs font-semibold">{f.label} {f.required ? '*' : ''}</legend>
                                      {f.options.map((opt) => (
                                        <label key={opt} className="flex items-center gap-2 text-xs sm:text-sm cursor-pointer">
                                          <input type="radio" name={`fld-${f.key}`} required={f.required} checked={curVal === opt} onChange={() => { setAnswers((p) => ({ ...p, [f.key]: opt })); clearFieldErr(f.key); }} />
                                          <span>{opt}</span>
                                        </label>
                                      ))}
                                      {errMsg && <p className="text-[11px] text-rose-600 dark:text-rose-400 mt-1">{errMsg}</p>}
                                    </fieldset>
                                  );
                                }
                                if (f.type === 'checkbox') {
                                  if (Array.isArray(f.options) && f.options.length > 0) {
                                    const arr = Array.isArray(curVal) ? curVal : [];
                                    return (
                                      <fieldset key={f.key} className={`space-y-1.5 rounded-xl p-3 border ${errMsg ? 'border-rose-500 bg-rose-50/40 dark:bg-rose-950/20' : 'border-transparent'}`}>
                                        <legend className="text-xs font-semibold">{f.label} {f.required ? '*' : ''}</legend>
                                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                                          {f.options.map((opt) => (
                                            <label key={opt} className="flex items-center gap-2 text-xs sm:text-sm cursor-pointer">
                                              <input
                                                type="checkbox"
                                                checked={arr.includes(opt)}
                                                onChange={(e) => {
                                                  const next = e.target.checked ? [...arr, opt] : arr.filter((x: string) => x !== opt);
                                                  setAnswers((p) => ({ ...p, [f.key]: next }));
                                                  clearFieldErr(f.key);
                                                }}
                                              />
                                              <span>{opt}</span>
                                            </label>
                                          ))}
                                        </div>
                                        {errMsg && <p className="text-[11px] text-rose-600 dark:text-rose-400 mt-1">{errMsg}</p>}
                                      </fieldset>
                                    );
                                  }
                                  return (
                                    <div key={f.key}>
                                      <label className="flex items-start gap-2 text-xs sm:text-sm cursor-pointer">
                                        <input type="checkbox" required={f.required} checked={curVal === true} onChange={(e) => { setAnswers((p) => ({ ...p, [f.key]: e.target.checked })); clearFieldErr(f.key); }} className="mt-0.5" />
                                        <span>{f.label} {f.required ? '*' : ''}</span>
                                      </label>
                                      {errMsg && <p className="text-[11px] text-rose-600 dark:text-rose-400 mt-1">{errMsg}</p>}
                                    </div>
                                  );
                                }
                                if (f.type === 'consent') {
                                  return (
                                    <div key={f.key}>
                                      <label className={`flex items-start gap-2 rounded-xl border p-3 text-xs cursor-pointer ${errMsg ? 'border-rose-500 bg-rose-50/40 dark:bg-rose-950/20' : 'border-slate-200 dark:border-slate-800'}`}>
                                        <input type="checkbox" required={f.required} checked={curVal === true} onChange={(e) => { setAnswers((p) => ({ ...p, [f.key]: e.target.checked })); clearFieldErr(f.key); }} className="mt-0.5" />
                                        <span>{f.label} {f.required ? '*' : ''}</span>
                                      </label>
                                      {errMsg && <p className="text-[11px] text-rose-600 dark:text-rose-400 mt-1">{errMsg}</p>}
                                    </div>
                                  );
                                }
                                if (f.type === 'linear_scale') {
                                  const min = f.scaleMin ?? 1;
                                  const max = f.scaleMax ?? 5;
                                  const vals = Array.from({ length: max - min + 1 }, (_, i) => min + i);
                                  return (
                                    <div key={f.key} className="space-y-1.5">
                                      <p className="text-xs font-semibold">{f.label} {f.required ? '*' : ''}</p>
                                      <div className="flex flex-wrap gap-2">
                                        {vals.map((v) => (
                                          <button
                                            key={v}
                                            type="button"
                                            onClick={() => { setAnswers((p) => ({ ...p, [f.key]: String(v) })); clearFieldErr(f.key); }}
                                            className={`w-9 h-9 rounded-xl border text-xs font-bold ${
                                              String(curVal) === String(v) ? 'bg-[#0284C7] text-white border-[#0284C7]' : 'border-slate-300 dark:border-slate-700'
                                            }`}
                                          >
                                            {v}
                                          </button>
                                        ))}
                                      </div>
                                      {errMsg && <p className="text-[11px] text-rose-600 dark:text-rose-400 mt-1">{errMsg}</p>}
                                    </div>
                                  );
                                }
                                if (f.type === 'rating') {
                                  return (
                                    <div key={f.key} className="space-y-1.5">
                                      <p className="text-xs font-semibold">{f.label} {f.required ? '*' : ''}</p>
                                      <div className="flex gap-1">
                                        {[1, 2, 3, 4, 5].map((st) => (
                                          <button
                                            key={st}
                                            type="button"
                                            onClick={() => { setAnswers((p) => ({ ...p, [f.key]: String(st) })); clearFieldErr(f.key); }}
                                            className={`p-1 ${Number(curVal || 0) >= st ? 'text-amber-500' : 'text-slate-300'}`}
                                          >
                                            <Star className="w-5 h-5 fill-current" />
                                          </button>
                                        ))}
                                      </div>
                                      {errMsg && <p className="text-[11px] text-rose-600 dark:text-rose-400 mt-1">{errMsg}</p>}
                                    </div>
                                  );
                                }
                                if (f.type === 'file') {
                                  const uploadedObj = curVal && typeof curVal === 'object' && curVal.fileId ? curVal : null;
                                  const upState = fileUploadStates[f.key] || {
                                    status: uploadedObj ? 'berhasil' : 'menunggu',
                                    fileName: uploadedObj?.fileName,
                                  };
                                  return (
                                    <div key={f.key} className="space-y-1.5">
                                      <p className="text-xs font-semibold">{f.label} {f.required ? '*' : ''}</p>
                                      <div className={`rounded-xl border border-dashed p-3 flex flex-wrap items-center justify-between gap-2 text-xs ${upState.status === 'gagal' || errMsg ? 'border-rose-500 bg-rose-50/40 dark:bg-rose-950/20' : upState.status === 'berhasil' ? 'border-emerald-400 bg-emerald-50/30 dark:bg-emerald-950/20' : 'border-slate-300 dark:border-slate-700'}`}>
                                        <div>
                                          <p className="font-medium text-slate-800 dark:text-slate-100">
                                            {upState.status === 'mengunggah'
                                              ? `Mengunggah: ${upState.fileName || 'berkas'}...`
                                              : upState.status === 'berhasil' && upState.fileName
                                              ? `Terunggah: ${upState.fileName}`
                                              : upState.status === 'gagal'
                                              ? `Gagal mengunggah ${upState.fileName || 'berkas'}`
                                              : 'PDF, DOCX, PNG, JPG, WebP'}
                                          </p>
                                          <p className="text-[11px] text-slate-500 dark:text-slate-400">
                                            Status unggahan: <span className="font-semibold">{upState.status}</span>
                                          </p>
                                        </div>
                                        <label className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 font-semibold cursor-pointer bg-white dark:bg-slate-900">
                                          <Upload className="w-3.5 h-3.5 text-[#0284C7]" />
                                          <span>{uploadingFieldKey === f.key ? 'Mengunggah...' : 'Pilih Berkas'}</span>
                                          <input
                                            type="file"
                                            accept=".pdf,.docx,.png,.jpg,.jpeg,.webp"
                                            className="sr-only"
                                            onChange={(e) => {
                                              const file = e.target.files?.[0];
                                              if (file) handleUploadFormFieldFile(f.key, file);
                                              e.target.value = '';
                                            }}
                                          />
                                        </label>
                                      </div>
                                      {errMsg && <p className="text-[11px] text-rose-600 dark:text-rose-400">{errMsg}</p>}
                                    </div>
                                  );
                                }
                                if (f.type === 'signature') {
                                  return (
                                    <div key={f.key}>
                                      <label className="block text-xs font-semibold mb-1">{f.label} {f.required ? '*' : ''} (Ketik Nama Lengkap sebagai Pernyataan Sah)</label>
                                      <input required={f.required} aria-invalid={Boolean(errMsg)} placeholder={f.placeholder || 'Nama Lengkap Penandatangan'} value={typeof curVal === 'string' ? curVal : ''} onChange={(e) => { setAnswers((p) => ({ ...p, [f.key]: e.target.value })); clearFieldErr(f.key); }} className={`w-full rounded-xl border bg-white dark:bg-slate-950 px-3.5 py-2.5 text-sm font-serif italic ${inputBorderCls}`} />
                                      {errMsg && <p className="text-[11px] text-rose-600 dark:text-rose-400 mt-1">{errMsg}</p>}
                                    </div>
                                  );
                                }
                                const inputType = f.type === 'tel' ? 'tel' : f.type === 'url' ? 'url' : f.type === 'time' ? 'time' : f.type === 'date' ? 'date' : f.type === 'number' ? 'number' : f.type === 'email' ? 'email' : 'text';
                                return (
                                  <div key={f.key}>
                                    <label className="block text-xs font-semibold mb-1">{f.label} {f.required ? '*' : ''}</label>
                                    <input type={inputType} required={f.required} aria-invalid={Boolean(errMsg)} placeholder={f.placeholder} value={typeof curVal === 'string' || typeof curVal === 'number' ? String(curVal) : ''} onChange={(e) => { setAnswers((p) => ({ ...p, [f.key]: e.target.value })); clearFieldErr(f.key); }} className={`w-full rounded-xl border bg-white dark:bg-slate-950 px-3.5 py-2.5 text-sm ${inputBorderCls}`} />
                                    {errMsg && <p className="text-[11px] text-rose-600 dark:text-rose-400 mt-1">{errMsg}</p>}
                                  </div>
                                );
                              })}
                            </div>
                          )}

                          {activeSec?.kind === 'consent' && (
                            <div className="space-y-4">
                              <div>
                                <h2 className="text-sm font-bold text-slate-900 dark:text-white">{activeSec.title}</h2>
                                <p className="text-xs text-slate-500 dark:text-slate-400">Periksa ringkasan status seluruh bagian sebelum mengirimkan formulir.</p>
                              </div>
                              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-3.5 space-y-1.5 text-xs">
                                <p className="font-semibold text-slate-900 dark:text-white">Ringkasan Identitas Pengirim</p>
                                <p><strong>Nama:</strong> {applicantName || '—'}</p>
                                <p><strong>Email:</strong> {applicantEmail || '—'}</p>
                                <p><strong>Provinsi:</strong> {INDONESIA_PROVINCES.find((p) => p.code === provinceCode)?.name || provinceCode}</p>
                              </div>
                              <div>
                                <label className={`flex items-start gap-2.5 rounded-xl border p-3.5 text-xs cursor-pointer ${fieldErrors.__privacyConsent ? 'border-rose-500 bg-rose-50/40 dark:bg-rose-950/20 text-rose-900 dark:text-rose-100' : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'}`}>
                                  <input type="checkbox" required checked={privacyConsent} onChange={(e) => { setPrivacyConsent(e.target.checked); clearFieldErr('__privacyConsent'); }} className="mt-0.5" />
                                  <span>Saya menyatakan seluruh data yang diisi pada semua bagian benar dan menyetujui pemrosesan oleh Sekretariat DPBI. *</span>
                                </label>
                                {fieldErrors.__privacyConsent && <p className="text-[11px] text-rose-600 dark:text-rose-400 mt-1">{fieldErrors.__privacyConsent}</p>}
                              </div>
                            </div>
                          )}

                          {/* Step Footer Controls */}
                          <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-2">
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                disabled={currentSectionIdx === 0 || submitting}
                                onClick={() => goSection(currentSectionIdx - 1)}
                              >
                                <ChevronLeft className="w-3.5 h-3.5" /> Sebelumnya
                              </Button>
                              {activeForm.allowDraft !== false && (
                                <Button type="button" variant="outline" size="sm" loading={draftSaving} loadingText="Menyimpan..." onClick={handleSaveDraft}>
                                  <Save className="w-3.5 h-3.5" /> Simpan Draf
                                </Button>
                              )}
                            </div>
                            <div className="flex items-center gap-2">
                              {currentSectionIdx < totalSecs - 1 ? (
                                <Button
                                  type="button"
                                  size="sm"
                                  disabled={submitting}
                                  onClick={() => goSection(currentSectionIdx + 1)}
                                >
                                  Berikutnya <ChevronRight className="w-3.5 h-3.5" />
                                </Button>
                              ) : (
                                <Button type="submit" size="sm" loading={submitting} loadingText="Mengirim...">
                                  <Send className="w-3.5 h-3.5" /> Kirim Formulir Sekarang
                                </Button>
                              )}
                            </div>
                          </div>
                          {draftSavedAt && (
                            <p className="text-[11px] text-emerald-600 dark:text-emerald-400 tabular-nums text-right">
                              Draf tersimpan {formatTanggalIndonesia(draftSavedAt, true)}
                            </p>
                          )}
                        </>
                      );
                    })()}
                  </form>
                )}
              </GlassCard>
            )}
          </>
        ) : (
          <>
            {loading ? (
              <LoadingSkeleton rows={4} />
            ) : forms.length === 0 ? (
              <EmptyState title="Belum Ada Formulir Publik Aktif" description="Formulir publik aktif akan tampil di sini." />
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                {forms.map((f) => (
                  <GlassCard key={f.id} className="p-5 flex flex-col justify-between gap-4 motion-card">
                    <div className="space-y-2">
                      <span className="text-xs font-semibold text-[#0284C7]">{f.category} {f.provinceName ? `· ${f.provinceName}` : ''}</span>
                      <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">{f.title}</h2>
                      <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300">{f.description}</p>
                    </div>
                    <Button size="sm" onClick={() => navigate(`/formulir/${f.slug}`)}>Isi Formulir <ArrowRight className="w-3.5 h-3.5" /></Button>
                  </GlassCard>
                ))}
              </div>
            )}
          </>
        )}
      </main>
      <PublicFooter footerCopyright={cms.footer_copyright} />
    </div>
  );
}

// ==================== 4. PORTAL MITRA TERPISAH (4-STEP WIZARD + GOVERNANCE + DASHBOARD) ====================
export function PublicPartnerPage({ subPath = '' }: { subPath?: string }) {
  const { navigate, notify } = useAuth();
  const cms = usePublicCms();

  const [partner, setPartner] = useState<any | null>(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [dashboard, setDashboard] = useState<any | null>(null);
  const [partnerDocs, setPartnerDocs] = useState<any[]>([]);

  // Login & 403 status state
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPass, setLoginPass] = useState('');
  const [loginStatusInfo, setLoginStatusInfo] = useState<{
    message: string;
    registrationCode?: string;
    revisionNote?: string;
    suspensionReason?: string;
  } | null>(null);

  // 4-step Partner Registration Wizard state
  const [wizardStep, setWizardStep] = useState<1 | 2 | 3 | 4>(1);
  const [draftToken, setDraftToken] = useState<string>(() => {
    if (typeof window === 'undefined') return '';
    return window.localStorage.getItem('dpbi-partner-draft-token') || '';
  });
  const [regForm, setRegForm] = useState({
    email: '',
    password: '',
    confirmPassword: '',
    organizationName: '',
    shortName: '',
    organizationType: 'Instansi Pendidikan / Kampus',
    sector: 'Pendidikan & Kebudayaan',
    provinceCode: '31',
    regency: 'Jakarta Pusat',
    institutionPhone: '',
    picName: '',
    picTitle: 'Kepala Divisi Kemitraan',
    picPhone: '',
    picRelationship: 'Pengurus Resmi',
    website: '',
    address: '',
    cooperationFocus: 'Pendidikan & Kebudayaan',
    organizationProfile: '',
    logoFileId: '',
    logoFileName: '',
    legalDocFileId: '',
    legalDocFileName: '',
    legalDocExpiresAt: '',
    picIdFileId: '',
    picIdFileName: '',
    suratTugasFileId: '',
    suratTugasFileName: '',
    consents: {
      truthful: false,
      terms: false,
      dataProcessing: false,
      authorized: false,
      publicPortfolio: true,
    },
  });
  const [regReceipt, setRegReceipt] = useState<{ registrationCode: string; organizationName: string } | null>(null);
  const [regBusy, setRegBusy] = useState(false);
  const [uploadingRegDoc, setUploadingRegDoc] = useState<string | null>(null);

  // Registration status check & revision resubmit
  const [statusCode, setStatusCode] = useState('');
  const [statusEmail, setStatusEmail] = useState('');
  const [statusResult, setStatusResult] = useState<any | null>(null);
  const [revPassword, setRevPassword] = useState('');
  const [revNote, setRevNote] = useState('');
  const [revOrgName, setRevOrgName] = useState('');
  const [revWebsite, setRevWebsite] = useState('');
  const [revLegalFileId, setRevLegalFileId] = useState('');

  // Forgot/Reset
  const [forgotEmail, setForgotEmail] = useState('');
  const [resetToken, setResetToken] = useState('');
  const [resetPassword, setResetPassword] = useState('');

  // Partner Dashboard Proposals, Profile, Security & Tabs
  const [dashTab, setDashTab] = useState<'ringkasan' | 'profil' | 'dokumen' | 'proposal' | 'program_tugas' | 'mou' | 'evaluasi' | 'keamanan' | 'bantuan'>('ringkasan');
  const [propForm, setPropForm] = useState({ title: '', summary: '', partnershipType: 'Pendidikan & Kebudayaan', provinceCode: '31' });
  const [propDraftBackup, setPropDraftBackup] = useState<{ title: string; summary: string; partnershipType: string; provinceCode: string; savedAt: string } | null>(null);
  const [taskBusyId, setTaskBusyId] = useState<string | null>(null);
  const [selectedPropDetail, setSelectedPropDetail] = useState<any | null>(null);
  const [msgText, setMsgText] = useState('');
  const [msgAttFile, setMsgAttFile] = useState<{ fileId: string; fileName: string } | null>(null);
  const [reportText, setReportText] = useState('');
  const [docForm, setDocForm] = useState({ docType: 'legalitas_institusi', title: 'Dokumen Legalitas Resmi', expiresAt: '' });
  const [docBusy, setDocBusy] = useState(false);
  const [extractBusy, setExtractBusy] = useState(false);
  const [extractHint, setExtractHint] = useState<string | null>(null);
  const [profileForm, setProfileForm] = useState({
    organizationName: '',
    shortName: '',
    organizationType: '',
    provinceCode: '31',
    regency: '',
    institutionPhone: '',
    picName: '',
    picTitle: '',
    picPhone: '',
    picRelationship: '',
    website: '',
    address: '',
    cooperationFocus: '',
    organizationProfile: '',
    consentPublicPortfolio: true,
  });
  const [profileSaving, setProfileSaving] = useState(false);
  const [partnerSessions, setPartnerSessions] = useState<Array<{ id: string; isCurrent: boolean; ipAddress: string; userAgent: string; expiresAt: string; createdAt: string }>>([]);
  const [pwForm, setPwForm] = useState({ currentPassword: '', newPassword: '', confirmPassword: '' });
  const [pwSaving, setPwSaving] = useState(false);

  // Public tracking fallback on /mitra landing
  const [trackCode, setTrackCode] = useState('');
  const [trackToken, setTrackToken] = useState('');
  const [tracked, setTracked] = useState<any | null>(null);

  // Public Categorized Partners & Communities Showcase (/mitra & /mitra/:slug)
  const [dirCategories, setDirCategories] = useState<
    Array<{ id: string; slug: string; name: string; description: string; sortOrder: number; count: number }>
  >([]);
  const [dirItems, setDirItems] = useState<any[]>([]);
  const [dirMarquee, setDirMarquee] = useState<MarqueePartnerItem[]>([]);
  const [dirStats, setDirStats] = useState<{ totalPublished: number; officialPartnersCount: number; communitiesCount: number }>({
    totalPublished: 0,
    officialPartnersCount: 0,
    communitiesCount: 0,
  });
  const [dirCategoryFilter, setDirCategoryFilter] = useState('semua');
  const [dirSearch, setDirSearch] = useState('');
  const [dirLoading, setDirLoading] = useState(false);
  const [slugPartnerDetail, setSlugPartnerDetail] = useState<any | null>(null);
  const [slugPartnerLoading, setSlugPartnerLoading] = useState(false);

  const loadPartnerSession = async () => {
    try {
      const sess = await apiGet<{ authenticated: boolean; partner: any | null }>('/api/partner-auth/session', true);
      if (sess.authenticated && sess.partner) {
        setPartner(sess.partner);
        setProfileForm({
          organizationName: sess.partner.organizationName || '',
          shortName: sess.partner.shortName || '',
          organizationType: sess.partner.organizationType || '',
          provinceCode: sess.partner.provinceCode || '31',
          regency: sess.partner.regency || '',
          institutionPhone: sess.partner.institutionPhone || '',
          picName: sess.partner.picName || '',
          picTitle: sess.partner.picTitle || '',
          picPhone: sess.partner.picPhone || '',
          picRelationship: sess.partner.picRelationship || '',
          website: sess.partner.website || '',
          address: sess.partner.address || '',
          cooperationFocus: sess.partner.cooperationFocus || '',
          organizationProfile: sess.partner.organizationProfile || '',
          consentPublicPortfolio: Boolean(sess.partner.consentPublicPortfolio),
        });
        const [dash, docsRes, sessRes] = await Promise.all([
          apiGet('/api/partner/dashboard', true),
          apiGet<{ documents: any[] }>('/api/partner/documents', true).catch(() => ({ documents: [] })),
          apiGet<{ sessions: any[] }>('/api/partner/sessions', true).catch(() => ({ sessions: [] })),
        ]);
        setDashboard(dash);
        setPartnerDocs(docsRes.documents || []);
        setPartnerSessions(sessRes.sessions || []);
      } else {
        setPartner(null);
        setDashboard(null);
        setPartnerDocs([]);
        setPartnerSessions([]);
      }
    } catch {
      setPartner(null);
      setDashboard(null);
      setPartnerDocs([]);
      setPartnerSessions([]);
    } finally {
      setAuthChecked(true);
    }
  };

  useEffect(() => {
    void loadPartnerSession();
    const qs = new URLSearchParams(typeof window !== 'undefined' ? window.location.search : '');
    if (qs.get('token')) setResetToken(qs.get('token') || '');
    const qCode = qs.get('code') || qs.get('cek') || '';
    if (qCode) setStatusCode(qCode);
    const savedDraftTok = typeof window !== 'undefined' ? window.localStorage.getItem('dpbi-partner-draft-token') || '' : '';
    if (subPath.includes('daftar') && savedDraftTok) {
      apiGet<{ draftToken: string; step: number; payload: any }>(`/api/partner-auth/register-draft?token=${encodeURIComponent(savedDraftTok)}`, true)
        .then((d) => {
          if (d?.payload && typeof d.payload === 'object') {
            setRegForm((prev) => ({ ...prev, ...d.payload, password: '', confirmPassword: '' }));
            if (d.step >= 1 && d.step <= 4) setWizardStep(d.step as 1 | 2 | 3 | 4);
          }
        })
        .catch(() => {});
    }
  }, [subPath]);

  useEffect(() => {
    if (!partner?.id || typeof window === 'undefined') return;
    const key = `dpbi-partner-proposal-draft-${partner.id}`;
    if (!propForm.title.trim() && !propForm.summary.trim()) {
      try {
        const raw = window.localStorage.getItem(key);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed && (parsed.title || parsed.summary)) {
            setPropDraftBackup(parsed);
          }
        }
      } catch {
        // ignore
      }
      return;
    }
    const timer = window.setTimeout(() => {
      try {
        window.localStorage.setItem(key, JSON.stringify({ ...propForm, savedAt: new Date().toISOString() }));
      } catch {
        // ignore
      }
    }, 900);
    return () => window.clearTimeout(timer);
  }, [partner?.id, propForm]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginStatusInfo(null);
    try {
      await apiPost('/api/partner-auth/login', { email: loginEmail, password: loginPass }, true);
      notify('Berhasil masuk ke Portal Mitra.', 'success');
      await loadPartnerSession();
      navigate('/mitra/dashboard');
    } catch (err) {
      if (err instanceof ApiError && err.status === 403 && err.payload) {
        setLoginStatusInfo({
          message: err.message,
          registrationCode: err.payload.registrationCode ? String(err.payload.registrationCode) : undefined,
          revisionNote: err.payload.revisionNote ? String(err.payload.revisionNote) : undefined,
          suspensionReason: err.payload.suspensionReason ? String(err.payload.suspensionReason) : undefined,
        });
        return;
      }
      notify(err instanceof Error ? err.message : 'Gagal masuk ke Portal Mitra.', 'error');
    }
  };

  const handleUploadRegDoc = async (docType: 'logo' | 'legalitas_institusi' | 'identitas_pic' | 'surat_tugas', file: File) => {
    setUploadingRegDoc(docType);
    const fd = new FormData();
    fd.append('docType', docType);
    fd.append('file', file);
    try {
      const res = await apiPostFormData<{ fileId: string; originalName: string }>('/api/partner-auth/upload-registration-doc', fd);
      if (docType === 'logo') setRegForm((p) => ({ ...p, logoFileId: res.fileId, logoFileName: res.originalName }));
      else if (docType === 'legalitas_institusi') setRegForm((p) => ({ ...p, legalDocFileId: res.fileId, legalDocFileName: res.originalName }));
      else if (docType === 'identitas_pic') setRegForm((p) => ({ ...p, picIdFileId: res.fileId, picIdFileName: res.originalName }));
      else if (docType === 'surat_tugas') setRegForm((p) => ({ ...p, suratTugasFileId: res.fileId, suratTugasFileName: res.originalName }));
      notify(`Berkas "${res.originalName}" terunggah.`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mengunggah dokumen pendaftaran.', 'error');
    } finally {
      setUploadingRegDoc(null);
    }
  };

  const handleSaveRegDraft = async () => {
    try {
      const { password: _pw, confirmPassword: _cpw, ...safePayload } = regForm;
      const res = await apiPost<{ ok: boolean; draftToken: string }>('/api/partner-auth/register-draft', {
        draftToken: draftToken || undefined,
        step: wizardStep,
        payload: safePayload,
      });
      setDraftToken(res.draftToken);
      if (typeof window !== 'undefined') window.localStorage.setItem('dpbi-partner-draft-token', res.draftToken);
      notify('Draf pendaftaran mitra tersimpan aman.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menyimpan draf.', 'error');
    }
  };

  const handleSubmitWizardRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    if (regForm.password.length < 8 || regForm.password !== regForm.confirmPassword) {
      notify('Kata sandi minimal 8 karakter dan konfirmasi kata sandi harus cocok.', 'warning');
      return;
    }
    if (!regForm.consents.truthful || !regForm.consents.terms || !regForm.consents.dataProcessing || !regForm.consents.authorized) {
      notify('Harap setujui seluruh pernyataan kebenaran data dan kewenangan institusi.', 'warning');
      return;
    }
    setRegBusy(true);
    try {
      const documents = [
        ...(regForm.legalDocFileId
          ? [{ docType: 'legalitas_institusi', title: 'Legalitas Institusi', fileId: regForm.legalDocFileId, expiresAt: regForm.legalDocExpiresAt || null }]
          : []),
        ...(regForm.picIdFileId ? [{ docType: 'identitas_pic', title: 'Identitas Resmi PIC', fileId: regForm.picIdFileId }] : []),
        ...(regForm.suratTugasFileId ? [{ docType: 'surat_tugas', title: 'Surat Tugas / Penunjukan PIC', fileId: regForm.suratTugasFileId }] : []),
      ];
      const res = await apiPost<{ ok: boolean; registrationCode: string }>('/api/partner-auth/register', {
        wizardMode: true,
        draftToken: draftToken || undefined,
        ...regForm,
        documents,
      });
      if (typeof window !== 'undefined') window.localStorage.removeItem('dpbi-partner-draft-token');
      setDraftToken('');
      setRegReceipt({ registrationCode: res.registrationCode, organizationName: regForm.organizationName });
      setStatusCode(res.registrationCode);
      setStatusEmail(regForm.email);
      notify(`Pendaftaran mitra terkirim (${res.registrationCode}). Menunggu verifikasi Sekretariat Nasional.`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Pendaftaran mitra gagal.', 'error');
    } finally {
      setRegBusy(false);
    }
  };

  const handleCheckRegistrationStatus = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiGet<any>(
        `/api/partner-auth/registration-status?code=${encodeURIComponent(statusCode)}&email=${encodeURIComponent(statusEmail)}`,
        true
      );
      setStatusResult(res);
      setRevOrgName(res.organizationName || '');
    } catch (err) {
      setStatusResult(null);
      notify(err instanceof Error ? err.message : 'Data pendaftaran tidak ditemukan.', 'error');
    }
  };

  const handleResubmitRevision = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiPost('/api/partner-auth/revision-resubmit', {
        email: statusEmail,
        password: revPassword,
        registrationCode: statusCode,
        organizationName: revOrgName || undefined,
        website: revWebsite || undefined,
        legalDocFileId: revLegalFileId || undefined,
        revisionNote: revNote || 'Perbaikan dokumen dan data institusi telah dikirim.',
      });
      notify('Perbaikan pendaftaran mitra dikirim ulang untuk peninjauan.', 'success');
      setRevPassword('');
      const refreshed = await apiGet<any>(
        `/api/partner-auth/registration-status?code=${encodeURIComponent(statusCode)}&email=${encodeURIComponent(statusEmail)}`,
        true
      );
      setStatusResult(refreshed);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mengirim ulang perbaikan.', 'error');
    }
  };

  const handleLogoutPartner = async () => {
    await apiPost('/api/partner-auth/logout', {});
    setPartner(null);
    setDashboard(null);
    navigate('/mitra');
  };

  const handleCreateProposal = async (e: React.FormEvent, asDraft = false) => {
    e.preventDefault();
    try {
      await apiPost('/api/partner/proposals', { ...propForm, asDraft });
      if (partner?.id && typeof window !== 'undefined') {
        window.localStorage.removeItem(`dpbi-partner-proposal-draft-${partner.id}`);
      }
      setPropDraftBackup(null);
      setPropForm({ ...propForm, title: '', summary: '' });
      notify(
        asDraft
          ? 'Draf proposal kerja sama disimpan di Dashboard Mitra.'
          : 'Proposal kerja sama berhasil dikirimkan ke Sekretariat DPBI.',
        'success'
      );
      await loadPartnerSession();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menyimpan proposal.', 'error');
    }
  };

  const handleSubmitDraftProposal = async (id: string) => {
    try {
      await apiPatch(`/api/partner/proposals/${encodeURIComponent(id)}`, { submit: true });
      notify('Draf proposal berhasil diajukan ke Sekretariat Nasional.', 'success');
      await loadPartnerSession();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mengajukan draf proposal.', 'error');
    }
  };

  const handlePartnerExtractPdf = async (file: File, target: 'proposal' | 'document') => {
    setExtractBusy(true);
    setExtractHint(null);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await apiPostFormData<{ ok: boolean; fileName: string; extracted: any }>('/api/partner/extract-pdf', fd);
      const ex = res.extracted;
      if (ex?.isScanned) {
        setExtractHint('PDF terdeteksi sebagai hasil pindai gambar (scanned) — lengkapi rincian secara manual bila teks kurang terbaca.');
      } else if (ex) {
        if (target === 'proposal') {
          setPropForm((prev) => ({
            ...prev,
            title: !prev.title.trim() && ex.title ? ex.title : prev.title,
            summary: !prev.summary.trim() && ex.summarySnippet ? ex.summarySnippet : prev.summary,
          }));
          setExtractHint(`Ekstraksi PDF "${res.fileName}" berhasil mengisi usulan kolom kosong.`);
        } else {
          setDocForm((prev) => ({
            ...prev,
            title: !prev.title.trim() ? (ex.title || ex.documentNumber || prev.title) : prev.title,
            expiresAt: !prev.expiresAt && ex.detectedDates?.[0] && /^\d{4}-\d{2}-\d{2}$/.test(ex.detectedDates[0]) ? ex.detectedDates[0] : prev.expiresAt,
          }));
          setExtractHint(`Ekstraksi PDF "${res.fileName}" mendeteksi ${ex.pageCount || 1} halaman (kolom yang sudah terisi tidak ditimpa).`);
        }
      }
      notify('Analisis PDF selesai.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mengekstrak data PDF.', 'error');
    } finally {
      setExtractBusy(false);
    }
  };

  const handleSavePartnerProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setProfileSaving(true);
    try {
      await apiPatch('/api/partner/profile', profileForm);
      notify('Profil organisasi mitra berhasil diperbarui.', 'success');
      await loadPartnerSession();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memperbarui profil organisasi.', 'error');
    } finally {
      setProfileSaving(false);
    }
  };

  const handleChangePartnerPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (pwForm.newPassword.length < 8 || pwForm.newPassword !== pwForm.confirmPassword) {
      notify('Kata sandi baru minimal 8 karakter dan konfirmasi harus cocok.', 'warning');
      return;
    }
    setPwSaving(true);
    try {
      const res = await apiPost<{ message: string }>('/api/partner/change-password', {
        currentPassword: pwForm.currentPassword,
        newPassword: pwForm.newPassword,
      });
      setPwForm({ currentPassword: '', newPassword: '', confirmPassword: '' });
      notify(res.message || 'Kata sandi diperbarui.', 'success');
      await loadPartnerSession();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mengubah kata sandi.', 'error');
    } finally {
      setPwSaving(false);
    }
  };

  const handleUploadAsset = async (assetKind: 'logo' | 'legal_doc', file: File) => {
    const fd = new FormData();
    fd.append('assetKind', assetKind);
    fd.append('file', file);
    try {
      await apiPostFormData('/api/partner/upload-asset', fd);
      notify('Dokumen institusi berhasil diunggah.', 'success');
      await loadPartnerSession();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mengunggah berkas.', 'error');
    }
  };

  const handleUploadPartnerDocumentVersion = async (file: File) => {
    setDocBusy(true);
    try {
      const fd = new FormData();
      fd.append('assetKind', docForm.docType === 'legalitas_institusi' ? 'legal_doc' : 'pendukung_kerjasama');
      fd.append('file', file);
      const up = await apiPostFormData<{ fileId: string }>('/api/partner/upload-asset', fd);
      await apiPost('/api/partner/documents', {
        docType: docForm.docType,
        title: docForm.title || docForm.docType,
        fileId: up.fileId,
        expiresAt: docForm.expiresAt || null,
      });
      notify('Dokumen baru berhasil diunggah dengan pencatatan versi & masa berlaku.', 'success');
      await loadPartnerSession();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memperbarui dokumen.', 'error');
    } finally {
      setDocBusy(false);
    }
  };

  const cleanSub = subPath.replace(/^\/+|\/+$/g, '').toLowerCase();
  const isReservedPartnerSubpath = useMemo(
    () => new Set(['masuk', 'daftar', 'lupa-sandi', 'reset-sandi', 'status', 'dashboard', 'profil']).has(cleanSub),
    [cleanSub]
  );
  const isPartnerSlugDetail = cleanSub !== '' && !isReservedPartnerSubpath;

  useEffect(() => {
    if (cleanSub === '') {
      setDirLoading(true);
      apiGet<{
        categories?: any[];
        items?: any[];
        marqueeItems?: MarqueePartnerItem[];
        stats?: { totalPublished: number; officialPartnersCount: number; communitiesCount: number };
      }>('/api/public/partners-directory', true)
        .then((res) => {
          setDirCategories(res.categories || []);
          setDirItems(res.items || []);
          setDirMarquee(res.marqueeItems || []);
          if (res.stats) setDirStats(res.stats);
        })
        .catch(() => {
          setDirItems([]);
        })
        .finally(() => setDirLoading(false));
    } else if (isPartnerSlugDetail) {
      setSlugPartnerLoading(true);
      setSlugPartnerDetail(null);
      apiGet<{ partner: any }>(`/api/public/partners-directory/${encodeURIComponent(cleanSub)}`, true)
        .then((res) => setSlugPartnerDetail(res.partner || null))
        .catch(() => setSlugPartnerDetail(null))
        .finally(() => setSlugPartnerLoading(false));
    }
  }, [cleanSub, isPartnerSlugDetail]);

  const filteredDirItems = useMemo(() => {
    const q = dirSearch.trim().toLowerCase();
    return dirItems.filter((item) => {
      if (dirCategoryFilter !== 'semua' && String(item.categorySlug || '').toLowerCase() !== dirCategoryFilter) {
        return false;
      }
      if (
        q &&
        ![item.name, item.shortName, item.description, item.relatedPrograms, item.provinceName, item.categoryName]
          .some((v) => String(v || '').toLowerCase().includes(q))
      ) {
        return false;
      }
      return true;
    });
  }, [dirItems, dirCategoryFilter, dirSearch]);

  const bannerTitle = isPartnerSlugDetail
    ? slugPartnerDetail?.name || 'Detail Mitra & Komunitas DPBI'
    : cleanSub === 'masuk'
    ? 'Masuk Portal Akun Mitra'
    : cleanSub === 'daftar'
    ? 'Pendaftaran Mitra Resmi (4 Tahap)'
    : cleanSub === 'dashboard'
    ? `Dashboard Mitra — ${partner?.organizationName || 'SATU DPBI'}`
    : 'Mitra, Komunitas & Jejaring Kolaborasi';

  const bannerSubtitle = isPartnerSlugDetail
    ? `${slugPartnerDetail?.categoryName || 'Mitra DPBI'} · ${slugPartnerDetail?.provinceName || 'Nasional'}${slugPartnerDetail?.cooperationPeriod ? ` · Periode ${slugPartnerDetail.cooperationPeriod}` : ''}`
    : 'Direktori terkurasi mitra strategis, komunitas budaya, media partner, support partner, kolaborator, serta portal kolaborasi resmi DPBI.';

  return (
    <div className="min-h-screen flex flex-col bg-white dark:bg-[#09090B] text-[#0F172A] dark:text-[#F8FAFC]">
      <PublicNavbar />
      <PublicPageBanner
        eyebrow="Portal Kemitraan & Jejaring Resmi"
        title={bannerTitle}
        subtitle={bannerSubtitle}
        breadcrumbs={[
          { label: 'Beranda', path: '/' },
          ...(cleanSub ? [{ label: 'Mitra', path: '/mitra' }, { label: slugPartnerDetail?.shortName || cleanSub }] : [{ label: 'Mitra & Komunitas' }]),
        ]}
        rightSlot={
          <div className="flex flex-wrap gap-2 text-xs">
            <button
              type="button"
              onClick={() => navigate('/mitra')}
              className={`px-3 py-2 rounded-lg font-semibold cursor-pointer transition-colors ${
                !cleanSub ? 'bg-[#0284C7] text-white' : 'border border-slate-900/[0.12] dark:border-white/[0.15] bg-white/85 dark:bg-white/[0.06] text-[#0F172A] dark:text-[#F8FAFC] hover:border-[#0284C7]'
              }`}
            >
              Direktori Mitra
            </button>
            {partner ? (
              <>
                <button
                  type="button"
                  onClick={() => navigate('/mitra/dashboard')}
                  className={`px-3 py-2 rounded-lg font-semibold cursor-pointer transition-colors ${
                    cleanSub === 'dashboard' ? 'bg-[#0284C7] text-white' : 'border border-slate-900/[0.12] dark:border-white/[0.15] bg-white/85 dark:bg-white/[0.06] text-[#0F172A] dark:text-[#F8FAFC] hover:border-[#0284C7]'
                  }`}
                >
                  Dashboard ({partner.organizationName})
                </button>
                <button
                  type="button"
                  onClick={handleLogoutPartner}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-900/[0.12] dark:border-white/[0.15] bg-white/85 dark:bg-white/[0.06] text-[#0F172A] dark:text-[#F8FAFC] hover:border-rose-500 font-semibold cursor-pointer transition-colors"
                >
                  <LogOut className="w-3.5 h-3.5" /> Keluar
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => navigate('/mitra/masuk')}
                  className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg font-semibold cursor-pointer transition-colors ${
                    cleanSub === 'masuk' ? 'bg-[#0284C7] text-white' : 'border border-slate-900/[0.12] dark:border-white/[0.15] bg-white/85 dark:bg-white/[0.06] text-[#0F172A] dark:text-[#F8FAFC] hover:border-[#0284C7]'
                  }`}
                >
                  <LogIn className="w-3.5 h-3.5" /> Masuk Mitra
                </button>
                <button
                  type="button"
                  onClick={() => navigate('/mitra/daftar')}
                  className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg font-semibold cursor-pointer transition-colors ${
                    cleanSub === 'daftar' ? 'bg-[#0284C7] text-white' : 'border border-slate-900/[0.12] dark:border-white/[0.15] bg-white/85 dark:bg-white/[0.06] text-[#0F172A] dark:text-[#F8FAFC] hover:border-[#0284C7]'
                  }`}
                >
                  <UserPlus className="w-3.5 h-3.5" /> Daftar Akun Mitra
                </button>
              </>
            )}
          </div>
        }
        compact={Boolean(cleanSub)}
      />
      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 pb-10 pt-6 relative z-10 space-y-6 motion-page-enter">

        {cleanSub === 'masuk' && !partner && (
          <GlassCard className="p-6 max-w-md mx-auto space-y-4">
            <h2 className="font-display text-lg font-bold">Masuk ke Dashboard Organisasi Mitra</h2>
            <form onSubmit={handleLogin} className="space-y-3 text-xs">
              <input type="email" required placeholder="Email Resmi Organisasi *" value={loginEmail} onChange={(e) => setLoginEmail(e.target.value)} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5" />
              <input type="password" required placeholder="Kata Sandi *" value={loginPass} onChange={(e) => setLoginPass(e.target.value)} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5" />
              {loginStatusInfo && (
                <div role="alert" className="rounded-xl border border-amber-300 bg-amber-50 dark:bg-amber-950/40 p-3 space-y-1.5 text-xs">
                  <p className="font-bold text-amber-900 dark:text-amber-200">{loginStatusInfo.message}</p>
                  {loginStatusInfo.registrationCode && <p className="font-mono">Kode Registrasi: {loginStatusInfo.registrationCode}</p>}
                  {loginStatusInfo.revisionNote && <p>Catatan Revisi: {loginStatusInfo.revisionNote}</p>}
                  {loginStatusInfo.suspensionReason && <p className="text-rose-700">Alasan: {loginStatusInfo.suspensionReason}</p>}
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => navigate(loginStatusInfo.registrationCode ? `/mitra/daftar?code=${encodeURIComponent(loginStatusInfo.registrationCode)}` : '/mitra/daftar')}
                  >
                    Cek Status / Ajukan Revisi
                  </Button>
                </div>
              )}
              <Button type="submit" size="sm">Masuk Portal Mitra</Button>
              <div className="flex justify-between text-[11px] pt-1">
                <button type="button" onClick={() => navigate('/mitra/lupa-sandi')} className="text-[#0284C7] hover:underline">Lupa Kata Sandi?</button>
                <button type="button" onClick={() => navigate('/mitra/daftar')} className="text-[#0284C7] hover:underline">Daftar Baru (4 Tahap)</button>
              </div>
            </form>
          </GlassCard>
        )}

        {cleanSub === 'daftar' && !partner && (
          <div className="space-y-5">
            {regReceipt ? (
              <GlassCard className="p-6 space-y-4 border-emerald-300 dark:border-emerald-800">
                <div className="flex items-center gap-2.5 text-emerald-700 dark:text-emerald-400">
                  <CheckCircle2 className="w-6 h-6 shrink-0" />
                  <h2 className="font-display text-xl font-bold">Pendaftaran Mitra Resmi Terkirim</h2>
                </div>
                <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300">
                  Permohonan akun untuk <strong>{regReceipt.organizationName}</strong> kini berstatus <strong>Menunggu Verifikasi Sekretariat Nasional</strong>. Akun dapat digunakan untuk masuk setelah verifikasi disetujui.
                </p>
                <div className="rounded-xl bg-slate-50 dark:bg-slate-900 p-4 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="text-[11px] text-slate-500">Nomor Registrasi Mitra</p>
                    <p className="font-mono text-lg font-bold text-[#0284C7]">{regReceipt.registrationCode}</p>
                  </div>
                  <Button size="sm" variant="outline" onClick={() => navigator.clipboard?.writeText(regReceipt.registrationCode)}>
                    <Copy className="w-3.5 h-3.5" /> Salin Kode
                  </Button>
                </div>
              </GlassCard>
            ) : (
              <GlassCard className="p-6 space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
                  <div>
                    <h2 className="font-display text-lg font-bold">Pendaftaran Kemitraan Resmi (4 Tahap Terpandu)</h2>
                    <p className="text-xs text-slate-500">Tahap {wizardStep} dari 4 · Akun diaktifkan setelah diverifikasi Sekretariat Nasional DPBI.</p>
                  </div>
                  <Button type="button" size="sm" variant="outline" onClick={handleSaveRegDraft}>
                    <Save className="w-3.5 h-3.5" /> Simpan Draf
                  </Button>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                  {[
                    [1, '1. Identitas Institusi'],
                    [2, '2. PIC & Akun'],
                    [3, '3. Dokumen Legal'],
                    [4, '4. Tinjau & Kirim'],
                  ].map(([stepNum, label]) => (
                    <button
                      key={stepNum}
                      type="button"
                      onClick={() => setWizardStep(stepNum as 1 | 2 | 3 | 4)}
                      className={`px-3 py-2 rounded-xl border text-left font-semibold transition-colors ${
                        wizardStep === stepNum
                          ? 'border-[#0284C7] bg-sky-50 dark:bg-sky-950/40 text-[#0284C7]'
                          : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <form onSubmit={handleSubmitWizardRegister} className="space-y-4 text-xs">
                  {wizardStep === 1 && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <input required placeholder="Nama Institusi / Lembaga *" value={regForm.organizationName} onChange={(e) => setRegForm({ ...regForm, organizationName: e.target.value })} className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5" />
                      <input placeholder="Singkatan / Nama Pendek Institusi" value={regForm.shortName} onChange={(e) => setRegForm({ ...regForm, shortName: e.target.value })} className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5" />
                      <select value={regForm.organizationType} onChange={(e) => setRegForm({ ...regForm, organizationType: e.target.value })} className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5">
                        <option value="Instansi Pendidikan / Kampus">Instansi Pendidikan / Kampus</option>
                        <option value="Lembaga Kebudayaan & Komunitas">Lembaga Kebudayaan &amp; Komunitas</option>
                        <option value="Media & Publikasi">Media &amp; Publikasi</option>
                        <option value="Dunia Usaha / CSR">Dunia Usaha / CSR</option>
                        <option value="Instansi Pemerintah">Instansi Pemerintah</option>
                      </select>
                      <select value={regForm.cooperationFocus} onChange={(e) => setRegForm({ ...regForm, cooperationFocus: e.target.value, sector: e.target.value })} className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5">
                        <option value="Pendidikan & Kebudayaan">Pendidikan &amp; Kebudayaan</option>
                        <option value="Literasi & Publikasi Pelajar">Literasi &amp; Publikasi Pelajar</option>
                        <option value="Program Sosial & CSR">Program Sosial &amp; CSR</option>
                        <option value="Teknologi & Inovasi Daerah">Teknologi &amp; Inovasi Daerah</option>
                      </select>
                      <select value={regForm.provinceCode} onChange={(e) => setRegForm({ ...regForm, provinceCode: e.target.value })} className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5">
                        {INDONESIA_PROVINCES.map((p) => (
                          <option key={p.code} value={p.code}>{p.name}</option>
                        ))}
                      </select>
                      <input required placeholder="Kota / Kabupaten *" value={regForm.regency} onChange={(e) => setRegForm({ ...regForm, regency: e.target.value })} className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5" />
                      <input placeholder="Situs Web Resmi (https://...)" value={regForm.website} onChange={(e) => setRegForm({ ...regForm, website: e.target.value })} className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5" />
                      <input placeholder="Telepon Kantor Institusi" value={regForm.institutionPhone} onChange={(e) => setRegForm({ ...regForm, institutionPhone: e.target.value })} className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5" />
                      <textarea rows={2} placeholder="Alamat Sekretariat Institusi" value={regForm.address} onChange={(e) => setRegForm({ ...regForm, address: e.target.value })} className="sm:col-span-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5" />
                      <textarea rows={2} placeholder="Profil singkat organisasi & ruang lingkup kolaborasi yang diharapkan" value={regForm.organizationProfile} onChange={(e) => setRegForm({ ...regForm, organizationProfile: e.target.value })} className="sm:col-span-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5" />
                    </div>
                  )}

                  {wizardStep === 2 && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <input required placeholder="Nama Lengkap Penanggung Jawab (PIC) *" value={regForm.picName} onChange={(e) => setRegForm({ ...regForm, picName: e.target.value })} className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5" />
                      <input required placeholder="Jabatan PIC di Institusi *" value={regForm.picTitle} onChange={(e) => setRegForm({ ...regForm, picTitle: e.target.value })} className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5" />
                      <input required placeholder="Nomor WhatsApp / Telepon PIC *" value={regForm.picPhone} onChange={(e) => setRegForm({ ...regForm, picPhone: e.target.value })} className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5" />
                      <input required placeholder="Status Hubungan PIC *" value={regForm.picRelationship} onChange={(e) => setRegForm({ ...regForm, picRelationship: e.target.value })} className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5" />
                      <input required type="email" placeholder="Email Resmi Institusi / Login *" value={regForm.email} onChange={(e) => setRegForm({ ...regForm, email: e.target.value })} className="sm:col-span-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5" />
                      <input required minLength={8} type="password" placeholder="Kata Sandi Akun (min. 8 karakter) *" value={regForm.password} onChange={(e) => setRegForm({ ...regForm, password: e.target.value })} className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5" />
                      <input required minLength={8} type="password" placeholder="Ulangi Kata Sandi *" value={regForm.confirmPassword} onChange={(e) => setRegForm({ ...regForm, confirmPassword: e.target.value })} className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5" />
                    </div>
                  )}

                  {wizardStep === 3 && (
                    <div className="space-y-3">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 p-3 space-y-2">
                          <p className="font-bold">Logo Resmi Institusi (PNG/JPG/WebP)</p>
                          <p className="text-[11px] text-slate-500">{regForm.logoFileName ? `Terunggah: ${regForm.logoFileName}` : 'Belum diunggah'}</p>
                          <label className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-300 font-semibold cursor-pointer">
                            <Upload className="w-3.5 h-3.5 text-[#0284C7]" /> {uploadingRegDoc === 'logo' ? 'Mengunggah...' : 'Pilih Logo'}
                            <input type="file" accept="image/*" className="sr-only" onChange={(e) => e.target.files?.[0] && handleUploadRegDoc('logo', e.target.files[0])} />
                          </label>
                        </div>
                        <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 p-3 space-y-2">
                          <p className="font-bold">Dokumen Legalitas / SK / MoU (PDF/DOCX)</p>
                          <p className="text-[11px] text-slate-500">{regForm.legalDocFileName ? `Terunggah: ${regForm.legalDocFileName}` : 'Belum diunggah'}</p>
                          <div className="flex flex-wrap items-center gap-2">
                            <label className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-300 font-semibold cursor-pointer">
                              <Upload className="w-3.5 h-3.5 text-[#0284C7]" /> {uploadingRegDoc === 'legalitas_institusi' ? 'Mengunggah...' : 'Unggah Legalitas'}
                              <input type="file" accept=".pdf,.docx" className="sr-only" onChange={(e) => e.target.files?.[0] && handleUploadRegDoc('legalitas_institusi', e.target.files[0])} />
                            </label>
                            <input type="date" aria-label="Masa berlaku dokumen legalitas" value={regForm.legalDocExpiresAt} onChange={(e) => setRegForm({ ...regForm, legalDocExpiresAt: e.target.value })} className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 text-[11px]" />
                          </div>
                        </div>
                        <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 p-3 space-y-2">
                          <p className="font-bold">Identitas Resmi PIC</p>
                          <p className="text-[11px] text-slate-500">{regForm.picIdFileName ? `Terunggah: ${regForm.picIdFileName}` : 'Opsional saat pra-registrasi'}</p>
                          <label className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-300 font-semibold cursor-pointer">
                            <Upload className="w-3.5 h-3.5 text-[#0284C7]" /> {uploadingRegDoc === 'identitas_pic' ? 'Mengunggah...' : 'Unggah Identitas PIC'}
                            <input type="file" accept=".pdf,.png,.jpg,.jpeg" className="sr-only" onChange={(e) => e.target.files?.[0] && handleUploadRegDoc('identitas_pic', e.target.files[0])} />
                          </label>
                        </div>
                        <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 p-3 space-y-2">
                          <p className="font-bold">Surat Tugas / Penunjukan</p>
                          <p className="text-[11px] text-slate-500">{regForm.suratTugasFileName ? `Terunggah: ${regForm.suratTugasFileName}` : 'Opsional'}</p>
                          <label className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-300 font-semibold cursor-pointer">
                            <Upload className="w-3.5 h-3.5 text-[#0284C7]" /> {uploadingRegDoc === 'surat_tugas' ? 'Mengunggah...' : 'Unggah Surat Tugas'}
                            <input type="file" accept=".pdf,.docx" className="sr-only" onChange={(e) => e.target.files?.[0] && handleUploadRegDoc('surat_tugas', e.target.files[0])} />
                          </label>
                        </div>
                      </div>
                    </div>
                  )}

                  {wizardStep === 4 && (
                    <div className="space-y-4">
                      <div className="rounded-xl bg-slate-50 dark:bg-slate-900 p-4 space-y-1.5">
                        <p className="font-bold text-slate-900 dark:text-white">{regForm.organizationName || 'Nama Institusi Belum Diisi'} ({regForm.organizationType})</p>
                        <p className="text-slate-600 dark:text-slate-300">Wilayah: {INDONESIA_PROVINCES.find((p) => p.code === regForm.provinceCode)?.name} · {regForm.regency}</p>
                        <p className="text-slate-600 dark:text-slate-300">PIC: {regForm.picName} ({regForm.picTitle}) · {regForm.email} · {regForm.picPhone}</p>
                        <p className="text-slate-500">Dokumen: {[regForm.logoFileName && 'Logo', regForm.legalDocFileName && 'Legalitas', regForm.picIdFileName && 'Identitas PIC', regForm.suratTugasFileName && 'Surat Tugas'].filter(Boolean).join(', ') || 'Belum ada berkas terunggah'}</p>
                      </div>
                      <div className="space-y-2">
                        {[
                          ['truthful', 'Saya menyatakan seluruh data institusi dan PIC yang disampaikan adalah benar dan dapat dipertanggungjawabkan.'],
                          ['terms', 'Saya menyetujui ketentuan tata kelola kemitraan dan perlindungan peserta pelajar DPBI.'],
                          ['dataProcessing', 'Saya menyetujui pemrosesan data registrasi untuk keperluan verifikasi resmi Sekretariat Nasional.'],
                          ['authorized', 'Saya bertindak atas nama atau memiliki kewenangan resmi dari institusi yang didaftarkan.'],
                          ['publicPortfolio', 'Izinkan nama & logo organisasi tampil pada Portofolio Mitra Resmi publik setelah disetujui (tanpa PII).'],
                        ].map(([k, lbl]) => (
                          <label key={k} className="flex items-start gap-2 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={Boolean((regForm.consents as any)[k])}
                              onChange={(e) => setRegForm({ ...regForm, consents: { ...regForm.consents, [k]: e.target.checked } })}
                              className="mt-0.5"
                            />
                            <span>{lbl}</span>
                          </label>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
                    <Button type="button" size="sm" variant="outline" disabled={wizardStep === 1} onClick={() => setWizardStep((s) => Math.max(1, s - 1) as any)}>
                      <ChevronLeft className="w-3.5 h-3.5" /> Tahap Sebelumnya
                    </Button>
                    {wizardStep < 4 ? (
                      <Button type="button" size="sm" onClick={() => setWizardStep((s) => Math.min(4, s + 1) as any)}>
                        Lanjut Tahap {wizardStep + 1} <ChevronRight className="w-3.5 h-3.5" />
                      </Button>
                    ) : (
                      <Button type="submit" size="sm" loading={regBusy}>Kirim Pendaftaran Mitra</Button>
                    )}
                  </div>
                </form>
              </GlassCard>
            )}

            {/* Status Checker & Revision Resubmission */}
            <GlassCard className="p-6 space-y-4 text-xs">
              <h2 className="font-display text-base font-bold">Cek Status Pendaftaran &amp; Ajukan Perbaikan (Revisi)</h2>
              <form onSubmit={handleCheckRegistrationStatus} className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <input required placeholder="Nomor Registrasi (MTR-REG-...)" value={statusCode} onChange={(e) => setStatusCode(e.target.value)} className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono" />
                <input required type="email" placeholder="Email Resmi Institusi *" value={statusEmail} onChange={(e) => setStatusEmail(e.target.value)} className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2" />
                <Button type="submit" size="sm">Periksa Status Verifikasi</Button>
              </form>
              {statusResult && (
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900 p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="font-bold text-sm text-slate-900 dark:text-white">{statusResult.organizationName}</p>
                      <p className="font-mono text-[#0284C7]">{statusResult.registrationCode}</p>
                    </div>
                    <Badge tone={statusResult.status === 'aktif' ? 'emerald' : statusResult.status === 'perlu_perbaikan' ? 'amber' : 'neutral'}>
                      {statusResult.status} ({statusResult.verificationStatus})
                    </Badge>
                  </div>
                  {statusResult.verificationNote && <p className="text-slate-700 dark:text-slate-300"><strong>Catatan Pemeriksa:</strong> {statusResult.verificationNote}</p>}
                  {statusResult.status === 'perlu_perbaikan' && (
                    <form onSubmit={handleResubmitRevision} className="space-y-2.5 pt-3 border-t border-slate-200 dark:border-slate-800">
                      <p className="font-bold text-amber-700 dark:text-amber-300">Kirim Perbaikan Data &amp; Dokumen Revisi</p>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <input placeholder="Pembaruan Nama Institusi (opsional)" value={revOrgName} onChange={(e) => setRevOrgName(e.target.value)} className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2" />
                        <input placeholder="Situs Web Institusi (opsional)" value={revWebsite} onChange={(e) => setRevWebsite(e.target.value)} className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2" />
                        <input required type="password" placeholder="Kata Sandi Akun Mitra untuk Konfirmasi *" value={revPassword} onChange={(e) => setRevPassword(e.target.value)} className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2" />
                        <label className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-dashed border-slate-300 px-3 py-2 font-semibold cursor-pointer">
                          <Upload className="w-3.5 h-3.5 text-[#0284C7]" /> {revLegalFileId ? 'Dokumen Revisi Siap' : 'Unggah Legalitas Baru (Opsional)'}
                          <input
                            type="file"
                            accept=".pdf,.docx"
                            className="sr-only"
                            onChange={async (e) => {
                              const file = e.target.files?.[0];
                              if (!file) return;
                              const fd = new FormData();
                              fd.append('docType', 'legalitas_institusi');
                              fd.append('file', file);
                              const up = await apiPostFormData<{ fileId: string }>('/api/partner-auth/upload-registration-doc', fd);
                              setRevLegalFileId(up.fileId);
                              notify('Berkas revisi terunggah.', 'success');
                            }}
                          />
                        </label>
                      </div>
                      <textarea rows={2} placeholder="Catatan perbaikan untuk pemeriksa..." value={revNote} onChange={(e) => setRevNote(e.target.value)} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2" />
                      <Button type="submit" size="sm">Kirim Ulang Pengajuan Revisi</Button>
                    </form>
                  )}
                </div>
              )}
            </GlassCard>
          </div>
        )}

        {cleanSub === 'lupa-sandi' && (
          <GlassCard className="p-6 max-w-md mx-auto space-y-4 text-xs">
            <h2 className="font-display text-lg font-bold">Pemulihan Sandi Akun Mitra</h2>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                await apiPost('/api/partner-auth/forgot-password', { email: forgotEmail });
                notify('Tautan pemulihan sandi telah dikirim jika email terdaftar.', 'success');
              }}
              className="space-y-2.5"
            >
              <input type="email" required placeholder="Email Akun Mitra" value={forgotEmail} onChange={(e) => setForgotEmail(e.target.value)} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2" />
              <Button type="submit" size="sm">Kirim Tautan Pemulihan</Button>
            </form>
            {resetToken && (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  await apiPost('/api/partner-auth/reset-password', { token: resetToken, newPassword: resetPassword });
                  notify('Sandi berhasil diperbarui. Silakan masuk.', 'success');
                  navigate('/mitra/masuk');
                }}
                className="space-y-2.5 pt-3 border-t border-slate-200 dark:border-slate-800"
              >
                <p className="font-bold">Atur Kata Sandi Baru</p>
                <input type="password" required minLength={8} placeholder="Kata sandi baru (min. 8 karakter)" value={resetPassword} onChange={(e) => setResetPassword(e.target.value)} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2" />
                <Button type="submit" size="sm">Simpan Sandi Baru</Button>
              </form>
            )}
          </GlassCard>
        )}

        {(cleanSub === 'dashboard' || (partner && !cleanSub)) && dashboard && (() => {
          const nowWib = new Date();
          const partnerGreeting = formatPersonalizedGreeting(partner.picName || partner.organizationName, nowWib);
          const partnerCompanion = getRoleCompanionMessage('mitra', {
            organizationName: partner.organizationName,
          });
          return (
          <div className="space-y-5">
            <GlassCard className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-slate-900/[0.08] dark:border-white/[0.12]">
              <div className="flex items-start gap-3.5 min-w-0">
                <Avatar
                  name={partner.picName || partner.organizationName || 'Mitra DPBI'}
                  src={partner.logoUrl ? apiUrl(partner.logoUrl) : null}
                  size="lg"
                />
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2 text-[11px]">
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-slate-900/[0.10] dark:border-white/[0.12] bg-white/80 dark:bg-white/[0.06] font-mono font-semibold text-slate-700 dark:text-slate-200 tabular-nums">
                      <Clock className="w-3 h-3 text-[#0284C7] dark:text-sky-400" aria-hidden="true" />
                      {formatWibTimeOnly(nowWib)}
                    </span>
                    <span className="text-slate-500 dark:text-slate-400">{formatWibDateOnly(nowWib, false)}</span>
                    <Badge tone="sky">Portal Mitra Resmi</Badge>
                  </div>
                  <h2 className="font-display text-lg sm:text-xl font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                    {partnerGreeting.headline}
                  </h2>
                  {partnerGreeting.greetingText && (
                    <p className="text-xs sm:text-sm font-semibold text-[#0369A1] dark:text-sky-300">
                      {partnerGreeting.greetingText}
                    </p>
                  )}
                  <p className="text-xs text-[#475569] dark:text-[#CBD5E1] leading-relaxed">
                    {partnerCompanion}
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <Button size="sm" onClick={() => setDashTab('proposal')}>
                  Ajukan Proposal
                </Button>
                <Button size="sm" variant="outline" onClick={() => setDashTab('dokumen')}>
                  Kelengkapan Dokumen
                </Button>
              </div>
            </GlassCard>

            {/* Sub-Navigasi Dashboard Mitra Lengkap */}
            <div className="flex flex-wrap p-1 rounded-xl border border-slate-900/[0.08] dark:border-white/[0.10] bg-white/80 dark:bg-white/[0.05] backdrop-blur-md gap-1 text-xs">
              {[
                ['ringkasan', 'Ringkasan'],
                ['profil', 'Profil Organisasi'],
                ['dokumen', `Dokumen (${partnerDocs.length})`],
                ['proposal', `Proposal (${(dashboard.proposals || []).length})`],
                ['program_tugas', `Program & Tugas (${(dashboard.partnerTasks || []).length})`],
                ['mou', `MoU / PKS (${(dashboard.mouDocuments || []).length})`],
                ['evaluasi', `Evaluasi (${(dashboard.partnerEvaluations || []).length})`],
                ['keamanan', 'Keamanan & Sesi'],
                ['bantuan', 'Panduan & FAQ'],
              ].map(([k, lbl]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setDashTab(k as any)}
                  className={`px-3 py-1.5 rounded-lg font-semibold whitespace-nowrap transition-colors ${
                    dashTab === k
                      ? 'bg-[#0284C7] text-white'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>

            {dashTab === 'ringkasan' && (
              <div className="space-y-5">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                  <GlassCard className="p-4">
                    <p className="text-slate-500">Status Verifikasi Akun</p>
                    <p className="text-lg font-bold mt-0.5 capitalize">{partner.verificationStatus}</p>
                  </GlassCard>
                  <GlassCard className="p-4">
                    <p className="text-slate-500">Kerja Sama Aktif</p>
                    <p className="text-lg font-bold mt-0.5 tabular-nums">{dashboard.summary?.activeCooperations ?? 0}</p>
                  </GlassCard>
                  <GlassCard className="p-4">
                    <p className="text-slate-500">Dalam Penelaahan</p>
                    <p className="text-lg font-bold mt-0.5 tabular-nums">{dashboard.summary?.inProcess ?? 0}</p>
                  </GlassCard>
                  <GlassCard className="p-4">
                    <p className="text-slate-500">Segera Berakhir</p>
                    <p className="text-lg font-bold mt-0.5 tabular-nums">{dashboard.summary?.expiringSoon ?? 0}</p>
                  </GlassCard>
                </div>

                {dashboard.missingChecklist && dashboard.missingChecklist.length > 0 && (
                  <GlassCard className="p-4 border-amber-200 dark:border-amber-900 text-xs space-y-2">
                    <p className="font-bold text-amber-800 dark:text-amber-300">Kelengkapan Dokumen Organisasi:</p>
                    <ul className="list-disc pl-5 text-slate-600 dark:text-slate-300 space-y-0.5">
                      {dashboard.missingChecklist.map((c: string) => (<li key={c}>{c}</li>))}
                    </ul>
                    <div className="flex flex-wrap gap-2 pt-1">
                      <label className="px-3 py-1.5 rounded-lg border border-slate-300 font-semibold cursor-pointer">
                        Unggah Dokumen Legalitas (PDF)
                        <input type="file" accept=".pdf,.docx" className="sr-only" onChange={(e) => e.target.files?.[0] && handleUploadAsset('legal_doc', e.target.files[0])} />
                      </label>
                      <label className="px-3 py-1.5 rounded-lg border border-slate-300 font-semibold cursor-pointer">
                        Unggah Logo Organisasi
                        <input type="file" accept="image/*" className="sr-only" onChange={(e) => e.target.files?.[0] && handleUploadAsset('logo', e.target.files[0])} />
                      </label>
                    </div>
                  </GlassCard>
                )}

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
                  <GlassCard className="p-5 space-y-3">
                    <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                      <Calendar className="w-4 h-4 text-[#0284C7]" /> Jadwal Pertemuan &amp; Notulen
                    </h2>
                    {(!dashboard.upcomingMeetings || dashboard.upcomingMeetings.length === 0) ? (
                      <p className="text-slate-500">Belum ada jadwal pertemuan atau notulen kerja sama tercatat.</p>
                    ) : (
                      <div className="divide-y divide-slate-200 dark:divide-slate-800">
                        {dashboard.upcomingMeetings.map((m: any, idx: number) => (
                          <div key={idx} className="py-2 space-y-0.5">
                            <p className="font-bold text-slate-900 dark:text-white">{m.agenda || m.proposalTitle}</p>
                            <p className="text-[11px] text-[#0284C7] font-mono">{m.referenceCode} · {m.date || 'Jadwal fleksibel'}</p>
                            {m.summary && <p className="text-slate-600 dark:text-slate-300">{m.summary}</p>}
                          </div>
                        ))}
                      </div>
                    )}
                  </GlassCard>

                  <GlassCard className="p-5 space-y-3">
                    <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                      <MessageSquare className="w-4 h-4 text-[#0284C7]" /> Pesan Sekretariat Terbaru
                    </h2>
                    {(!dashboard.recentMessages || dashboard.recentMessages.length === 0) ? (
                      <p className="text-slate-500">Belum ada pesan korespondensi kemitraan terbaru.</p>
                    ) : (
                      <div className="divide-y divide-slate-200 dark:divide-slate-800">
                        {dashboard.recentMessages.slice(0, 5).map((m: any) => (
                          <div key={m.id} className="py-2 space-y-0.5">
                            <p className="font-bold text-slate-900 dark:text-white">{m.senderName} <span className="font-normal text-slate-500">({m.referenceCode})</span></p>
                            <p className="text-slate-600 dark:text-slate-300 line-clamp-2">{m.message}</p>
                          </div>
                        ))}
                      </div>
                    )}
                  </GlassCard>
                </div>

                {Array.isArray(dashboard.partnerNotifications) && dashboard.partnerNotifications.length > 0 && (
                  <GlassCard className="p-5 space-y-3 text-xs">
                    <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                      <Bell className="w-4 h-4 text-[#0284C7]" /> Notifikasi &amp; Pembaruan Kemitraan
                    </h2>
                    <div className="divide-y divide-slate-200 dark:divide-slate-800">
                      {dashboard.partnerNotifications.map((n: any) => (
                        <div key={n.id} className="py-2 flex items-start justify-between gap-3">
                          <div>
                            <p className="font-semibold text-slate-900 dark:text-white">{n.title}</p>
                            <p className="text-slate-500">{n.detail}</p>
                          </div>
                          <Badge tone={n.level === 'warning' ? 'amber' : n.level === 'success' ? 'emerald' : 'sky'}>{n.level}</Badge>
                        </div>
                      ))}
                    </div>
                  </GlassCard>
                )}

                {Array.isArray(dashboard.verificationHistory) && dashboard.verificationHistory.length > 0 && (
                  <GlassCard className="p-5 space-y-3 text-xs">
                    <h2 className="text-sm font-bold text-slate-900 dark:text-white">Riwayat Verifikasi Akun Institusi</h2>
                    <div className="divide-y divide-slate-200 dark:divide-slate-800">
                      {dashboard.verificationHistory.map((h: any) => (
                        <div key={h.id} className="py-2 flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <p className="font-semibold text-slate-900 dark:text-white">{h.action} → {h.toStatus}</p>
                            {h.note && <p className="text-slate-500">{h.note}</p>}
                          </div>
                          <span className="text-[11px] text-slate-400 tabular-nums">{formatTanggalIndonesia(h.createdAt, true)}</span>
                        </div>
                      ))}
                    </div>
                  </GlassCard>
                )}
              </div>
            )}

            {dashTab === 'profil' && (
              <GlassCard className="p-5 space-y-4 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-sm font-bold text-slate-900 dark:text-white">Profil Institusi &amp; Penanggung Jawab (PIC)</h2>
                  <span className="font-mono text-[#0284C7]">{partner.registrationCode || partner.id}</span>
                </div>
                <form onSubmit={handleSavePartnerProfile} className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <input required placeholder="Nama Institusi *" value={profileForm.organizationName} onChange={(e) => setProfileForm({ ...profileForm, organizationName: e.target.value })} className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2" />
                  <input placeholder="Singkatan Institusi" value={profileForm.shortName} onChange={(e) => setProfileForm({ ...profileForm, shortName: e.target.value })} className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2" />
                  <input placeholder="Jenis Organisasi" value={profileForm.organizationType} onChange={(e) => setProfileForm({ ...profileForm, organizationType: e.target.value })} className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2" />
                  <input placeholder="Fokus Kerja Sama" value={profileForm.cooperationFocus} onChange={(e) => setProfileForm({ ...profileForm, cooperationFocus: e.target.value })} className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2" />
                  <select value={profileForm.provinceCode} onChange={(e) => setProfileForm({ ...profileForm, provinceCode: e.target.value })} className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2">
                    {INDONESIA_PROVINCES.map((p) => (
                      <option key={p.code} value={p.code}>{p.name}</option>
                    ))}
                  </select>
                  <input placeholder="Kabupaten / Kota" value={profileForm.regency} onChange={(e) => setProfileForm({ ...profileForm, regency: e.target.value })} className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2" />
                  <input required placeholder="Nama PIC *" value={profileForm.picName} onChange={(e) => setProfileForm({ ...profileForm, picName: e.target.value })} className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2" />
                  <input placeholder="Jabatan PIC" value={profileForm.picTitle} onChange={(e) => setProfileForm({ ...profileForm, picTitle: e.target.value })} className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2" />
                  <input placeholder="Telepon / WhatsApp PIC" value={profileForm.picPhone} onChange={(e) => setProfileForm({ ...profileForm, picPhone: e.target.value })} className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2" />
                  <input placeholder="Situs Web Resmi" value={profileForm.website} onChange={(e) => setProfileForm({ ...profileForm, website: e.target.value })} className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2" />
                  <textarea rows={2} placeholder="Alamat Sekretariat Organisasi" value={profileForm.address} onChange={(e) => setProfileForm({ ...profileForm, address: e.target.value })} className="sm:col-span-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2" />
                  <textarea rows={3} placeholder="Profil singkat & deskripsi kolaborasi" value={profileForm.organizationProfile} onChange={(e) => setProfileForm({ ...profileForm, organizationProfile: e.target.value })} className="sm:col-span-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2" />
                  <label className="sm:col-span-2 flex items-center gap-2 cursor-pointer">
                    <input type="checkbox" checked={profileForm.consentPublicPortfolio} onChange={(e) => setProfileForm({ ...profileForm, consentPublicPortfolio: e.target.checked })} />
                    <span>Tampilkan nama &amp; logo organisasi pada Direktori Mitra Publik resmi (tanpa PII).</span>
                  </label>
                  <div className="sm:col-span-2">
                    <Button type="submit" size="sm" loading={profileSaving}>Simpan Perubahan Profil</Button>
                  </div>
                </form>
              </GlassCard>
            )}

            {dashTab === 'dokumen' && (
              <GlassCard className="p-5 space-y-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-sm font-bold text-slate-900 dark:text-white">Dokumen Legalitas &amp; Masa Berlaku ({partnerDocs.length})</h2>
                  <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-sky-300 text-[#0284C7] font-semibold cursor-pointer">
                    <Sparkles className="w-3.5 h-3.5" /> {extractBusy ? 'Mengekstrak...' : 'Ekstrak Info dari PDF'}
                    <input type="file" accept=".pdf" className="sr-only" onChange={(e) => e.target.files?.[0] && handlePartnerExtractPdf(e.target.files[0], 'document')} />
                  </label>
                </div>
                {extractHint && <p className="text-[11px] text-[#0284C7]">{extractHint}</p>}
                <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 items-center">
                  <select value={docForm.docType} onChange={(e) => setDocForm({ ...docForm, docType: e.target.value })} className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2">
                    <option value="legalitas_institusi">Legalitas Institusi</option>
                    <option value="identitas_pic">Identitas PIC</option>
                    <option value="surat_tugas">Surat Tugas</option>
                    <option value="pendukung_kerjasama">Pendukung Kerja Sama / MoU</option>
                  </select>
                  <input placeholder="Judul Dokumen" value={docForm.title} onChange={(e) => setDocForm({ ...docForm, title: e.target.value })} className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2" />
                  <input type="date" aria-label="Tanggal kedaluwarsa dokumen" value={docForm.expiresAt} onChange={(e) => setDocForm({ ...docForm, expiresAt: e.target.value })} className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2" />
                  <label className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-[#0284C7] text-white font-semibold cursor-pointer">
                    <Upload className="w-3.5 h-3.5" /> {docBusy ? 'Mengunggah...' : 'Unggah Versi Baru'}
                    <input type="file" accept=".pdf,.docx,.png,.jpg,.jpeg" className="sr-only" onChange={(e) => e.target.files?.[0] && handleUploadPartnerDocumentVersion(e.target.files[0])} />
                  </label>
                </div>
                {partnerDocs.length > 0 && (
                  <div className="divide-y divide-slate-200 dark:divide-slate-800">
                    {partnerDocs.map((d) => (
                      <div key={d.id} className="py-2 flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <p className="font-semibold text-slate-900 dark:text-white">{d.title} (v{d.versionNumber})</p>
                          <p className="text-[11px] text-slate-500">
                            {d.fileName} {d.expiresAt ? `· Berlaku s.d. ${d.expiresAt}` : ''}
                          </p>
                          {d.reviewNote && <p className="text-[11px] text-amber-700 dark:text-amber-300">Catatan Pemeriksa: {d.reviewNote}</p>}
                        </div>
                        <div className="flex items-center gap-1.5">
                          {(d.isExpired || d.isExpiringSoon) && (
                            <Badge tone={d.isExpired ? 'rose' : 'amber'}>{d.isExpired ? 'Kedaluwarsa' : 'Segera Berakhir'}</Badge>
                          )}
                          <Badge tone={d.reviewStatus === 'terverifikasi' ? 'emerald' : d.reviewStatus === 'perlu_revisi' ? 'amber' : 'neutral'}>
                            {d.reviewStatus}
                          </Badge>
                          <a href={apiUrl(`/api/partner/files/${d.fileId}?download=1`)} className="px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 font-semibold">
                            Unduh
                          </a>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </GlassCard>
            )}

            {dashTab === 'proposal' && (
              <div className="space-y-4">
                <GlassCard className="p-5 space-y-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-sm font-bold text-slate-900 dark:text-white">Ajukan Proposal Kerja Sama Baru</h2>
                    <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-sky-300 text-[#0284C7] font-semibold cursor-pointer">
                      <Sparkles className="w-3.5 h-3.5" /> {extractBusy ? 'Mengekstrak...' : 'Isi Otomatis dari PDF'}
                      <input type="file" accept=".pdf" className="sr-only" onChange={(e) => e.target.files?.[0] && handlePartnerExtractPdf(e.target.files[0], 'proposal')} />
                    </label>
                  </div>
                  {extractHint && <p className="text-[11px] text-[#0284C7]">{extractHint}</p>}
                  {propDraftBackup && (
                    <div className="p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                      <span className="text-amber-900 dark:text-amber-200">
                        Draf proposal lokal ditemukan ({formatTanggalIndonesia(propDraftBackup.savedAt, true)}).
                      </span>
                      <div className="flex gap-1.5">
                        <Button
                          type="button"
                          size="sm"
                          onClick={() => {
                            setPropForm({
                              title: propDraftBackup.title || '',
                              summary: propDraftBackup.summary || '',
                              partnershipType: propDraftBackup.partnershipType || 'Pendidikan & Kebudayaan',
                              provinceCode: propDraftBackup.provinceCode || '31',
                            });
                            setPropDraftBackup(null);
                          }}
                        >
                          Pulihkan Draf
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            if (partner?.id && typeof window !== 'undefined') {
                              window.localStorage.removeItem(`dpbi-partner-proposal-draft-${partner.id}`);
                            }
                            setPropDraftBackup(null);
                          }}
                        >
                          Abaikan
                        </Button>
                      </div>
                    </div>
                  )}
                  <form onSubmit={(e) => handleCreateProposal(e, false)} className="space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <input required minLength={5} placeholder="Judul Program Kerja Sama *" value={propForm.title} onChange={(e) => setPropForm({ ...propForm, title: e.target.value })} className="sm:col-span-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2" />
                      <select value={propForm.partnershipType} onChange={(e) => setPropForm({ ...propForm, partnershipType: e.target.value })} className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2">
                        <option value="Pendidikan & Kebudayaan">Pendidikan &amp; Kebudayaan</option>
                        <option value="Sponsorship Program Nasional">Sponsorship Program Nasional</option>
                        <option value="Kolaborasi Media & Publikasi">Kolaborasi Media &amp; Publikasi</option>
                      </select>
                    </div>
                    <textarea required minLength={15} rows={3} placeholder="Ringkasan ruang lingkup kolaborasi (min. 15 karakter) *" value={propForm.summary} onChange={(e) => setPropForm({ ...propForm, summary: e.target.value })} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2" />
                    <div className="flex flex-wrap gap-2">
                      <Button type="button" size="sm" variant="outline" onClick={(e) => handleCreateProposal(e as any, true)}>
                        <Save className="w-3.5 h-3.5" /> Simpan sebagai Draf
                      </Button>
                      <Button type="submit" size="sm">Kirim Proposal Kemitraan</Button>
                    </div>
                  </form>
                </GlassCard>

                <GlassCard className="p-5 space-y-3 text-xs">
                  <h2 className="text-sm font-bold text-slate-900 dark:text-white">Daftar Pengajuan &amp; Kerja Sama ({(dashboard.proposals || []).length})</h2>
                  {(dashboard.proposals || []).map((p: any) => (
                    <div key={p.id} className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono font-bold text-[#0284C7]">{p.trackingCode}</span>
                          <Badge tone={p.status === 'aktif' || p.status === 'disetujui' ? 'emerald' : p.status === 'draf' ? 'neutral' : 'amber'}>{p.status}</Badge>
                        </div>
                        <p className="font-bold text-slate-900 dark:text-white mt-0.5">{p.title}</p>
                        <p className="text-slate-500">{p.decisionNote}</p>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {p.status === 'draf' && (
                          <Button size="sm" onClick={() => handleSubmitDraftProposal(p.id)}>
                            Ajukan Draf
                          </Button>
                        )}
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={async () => {
                            const d = await apiGet<{ proposal?: any; messages?: any[] }>(`/api/partner/proposals/${encodeURIComponent(p.id)}`, true);
                            setSelectedPropDetail(d);
                            setReportText(d.proposal?.outcomeReport || '');
                          }}
                        >
                          Diskusi &amp; Laporan
                        </Button>
                      </div>
                    </div>
                  ))}
                </GlassCard>
              </div>
            )}

            {dashTab === 'program_tugas' && (
              <div className="space-y-4 text-xs">
                <GlassCard className="p-5 space-y-3">
                  <h2 className="text-sm font-bold text-slate-900 dark:text-white">Tugas Kolaborasi &amp; Tenggat Waktu ({(dashboard.partnerTasks || []).length})</h2>
                  {(!dashboard.partnerTasks || dashboard.partnerTasks.length === 0) ? (
                    <EmptyState title="Belum ada tugas mitra" description="Tugas atau tindak lanjut administrasi dari Sekretariat DPBI akan tampil di sini." />
                  ) : (
                    <div className="divide-y divide-slate-200 dark:divide-slate-800">
                      {dashboard.partnerTasks.map((t: any) => (
                        <div key={t.id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                          <div className="space-y-0.5">
                            <div className="flex items-center gap-2">
                              <span className="font-bold text-slate-900 dark:text-white">{t.title}</span>
                              <Badge tone={t.status === 'selesai' ? 'emerald' : t.status === 'dikerjakan' ? 'sky' : 'amber'}>{t.status.replace(/_/g, ' ')}</Badge>
                            </div>
                            {t.description && <p className="text-slate-600 dark:text-slate-300">{t.description}</p>}
                            <p className="text-[11px] text-slate-500">
                              Prioritas: {t.priority} {t.dueDate ? `· Tenggat ${t.dueDate}` : ''} · Dari {t.createdByName || 'Sekretariat DPBI'}
                            </p>
                          </div>
                          <div className="flex flex-wrap gap-1.5 shrink-0">
                            {t.status !== 'dikerjakan' && t.status !== 'selesai' && (
                              <Button
                                size="sm"
                                variant="outline"
                                loading={taskBusyId === t.id}
                                onClick={async () => {
                                  setTaskBusyId(t.id);
                                  try {
                                    await apiPatch(`/api/partner/tasks/${encodeURIComponent(t.id)}/status`, { status: 'dikerjakan' });
                                    notify('Tugas ditandai sedang dikerjakan.', 'success');
                                    await loadPartnerSession();
                                  } finally {
                                    setTaskBusyId(null);
                                  }
                                }}
                              >
                                Mulai Kerjakan
                              </Button>
                            )}
                            {t.status !== 'selesai' && (
                              <Button
                                size="sm"
                                loading={taskBusyId === t.id}
                                onClick={async () => {
                                  setTaskBusyId(t.id);
                                  try {
                                    await apiPatch(`/api/partner/tasks/${encodeURIComponent(t.id)}/status`, { status: 'selesai' });
                                    notify('Tugas ditandai selesai.', 'success');
                                    await loadPartnerSession();
                                  } finally {
                                    setTaskBusyId(null);
                                  }
                                }}
                              >
                                Tandai Selesai
                              </Button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </GlassCard>

                <GlassCard className="p-5 space-y-3">
                  <h2 className="text-sm font-bold text-slate-900 dark:text-white">Program Unggulan DPBI Terbuka untuk Kolaborasi</h2>
                  {(!dashboard.sharedPrograms || dashboard.sharedPrograms.length === 0) ? (
                    <p className="text-slate-500">Belum ada program terbuka saat ini.</p>
                  ) : (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      {dashboard.sharedPrograms.map((fp: any) => (
                        <div key={fp.id} className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 space-y-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-bold text-slate-900 dark:text-white">{fp.title}</span>
                            <Badge tone="sky">{fp.status}</Badge>
                          </div>
                          <p className="text-slate-600 dark:text-slate-300 line-clamp-2">{fp.summary}</p>
                          <p className="text-[11px] text-slate-500">{fp.category} {fp.periodLabel ? `· ${fp.periodLabel}` : ''}</p>
                        </div>
                      ))}
                    </div>
                  )}
                </GlassCard>
              </div>
            )}

            {dashTab === 'evaluasi' && (
              <GlassCard className="p-5 space-y-3 text-xs">
                <h2 className="text-sm font-bold text-slate-900 dark:text-white">Evaluasi Kerja Sama Organisasi ({(dashboard.partnerEvaluations || []).length})</h2>
                {(!dashboard.partnerEvaluations || dashboard.partnerEvaluations.length === 0) ? (
                  <EmptyState title="Belum ada evaluasi kerja sama" description="Hasil penilaian kinerja koordinasi, dampak program, dan kepatuhan administrasi akan muncul setelah evaluasi diterbitkan Sekretariat DPBI." />
                ) : (
                  <div className="space-y-3">
                    {dashboard.partnerEvaluations.map((ev: any) => (
                      <div key={ev.id} className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <p className="font-bold text-slate-900 dark:text-white">{ev.periodLabel}</p>
                          <Badge tone="emerald">Skor Rata-Rata: {ev.averageScore} / 5.0</Badge>
                        </div>
                        <div className="grid grid-cols-3 gap-2 text-[11px]">
                          <div className="p-2 rounded-lg bg-slate-50 dark:bg-slate-900">Koordinasi: <strong>{ev.scoreCoordination}/5</strong></div>
                          <div className="p-2 rounded-lg bg-slate-50 dark:bg-slate-900">Dampak Program: <strong>{ev.scoreImpact}/5</strong></div>
                          <div className="p-2 rounded-lg bg-slate-50 dark:bg-slate-900">Kepatuhan Administrasi: <strong>{ev.scoreCompliance}/5</strong></div>
                        </div>
                        {ev.summary && <p className="text-slate-600 dark:text-slate-300">{ev.summary}</p>}
                        {ev.recommendations && <p className="text-[#0284C7]">Rekomendasi: {ev.recommendations}</p>}
                        <p className="text-[10px] text-slate-400">Penilai: {ev.evaluatorName} · {formatTanggalIndonesia(ev.createdAt, true)}</p>
                      </div>
                    ))}
                  </div>
                )}
              </GlassCard>
            )}

            {dashTab === 'mou' && (
              <GlassCard className="p-5 space-y-3 text-xs">
                <h2 className="text-sm font-bold text-slate-900 dark:text-white">Dokumen MoU &amp; Perjanjian Kerja Sama (PKS) Resmi</h2>
                {(!dashboard.mouDocuments || dashboard.mouDocuments.length === 0) ? (
                  <EmptyState title="Belum ada dokumen MoU/PKS terbit" description="Dokumen MoU resmi yang diunggah Sekretariat Nasional akan tersedia di sini." />
                ) : (
                  <div className="divide-y divide-slate-200 dark:divide-slate-800">
                    {dashboard.mouDocuments.map((m: any) => (
                      <div key={m.proposalId} className="py-3 flex flex-wrap items-center justify-between gap-3">
                        <div>
                          <p className="font-bold text-slate-900 dark:text-white">{m.title}</p>
                          <p className="text-[11px] text-slate-500 font-mono">
                            {m.referenceCode} · {m.fileName}
                            {m.validFrom || m.validUntil ? ` · Berlaku: ${m.validFrom || '-'} s.d. ${m.validUntil || '-'}` : ''}
                          </p>
                        </div>
                        <a
                          href={apiUrl(m.downloadUrl)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0284C7] text-white font-semibold"
                        >
                          <Download className="w-3.5 h-3.5" /> Unduh MoU
                        </a>
                      </div>
                    ))}
                  </div>
                )}
              </GlassCard>
            )}

            {dashTab === 'keamanan' && (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
                <GlassCard className="p-5 space-y-3">
                  <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                    <Lock className="w-4 h-4 text-[#0284C7]" /> Ubah Kata Sandi Portal Mitra
                  </h2>
                  <form onSubmit={handleChangePartnerPassword} className="space-y-2.5">
                    <input required type="password" placeholder="Kata Sandi Saat Ini *" value={pwForm.currentPassword} onChange={(e) => setPwForm({ ...pwForm, currentPassword: e.target.value })} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2" />
                    <input required minLength={8} type="password" placeholder="Kata Sandi Baru (min. 8 karakter) *" value={pwForm.newPassword} onChange={(e) => setPwForm({ ...pwForm, newPassword: e.target.value })} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2" />
                    <input required minLength={8} type="password" placeholder="Konfirmasi Kata Sandi Baru *" value={pwForm.confirmPassword} onChange={(e) => setPwForm({ ...pwForm, confirmPassword: e.target.value })} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2" />
                    <Button type="submit" size="sm" loading={pwSaving}>Perbarui Kata Sandi</Button>
                  </form>
                </GlassCard>

                <GlassCard className="p-5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                      <Laptop className="w-4 h-4 text-[#0284C7]" /> Sesi &amp; Perangkat Aktif ({partnerSessions.length})
                    </h2>
                    {partnerSessions.length > 1 && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={async () => {
                          await apiPost('/api/partner/sessions/revoke-others', {});
                          notify('Semua sesi perangkat lain dicabut.', 'success');
                          await loadPartnerSession();
                        }}
                      >
                        Cabut Sesi Lain
                      </Button>
                    )}
                  </div>
                  <div className="divide-y divide-slate-200 dark:divide-slate-800">
                    {partnerSessions.map((s) => (
                      <div key={s.id} className="py-2 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className="font-semibold truncate">{s.userAgent}</p>
                          <p className="text-[11px] text-slate-500">
                            IP {s.ipAddress} · Masuk {formatTanggalIndonesia(s.createdAt, true)} {s.isCurrent ? '· Sesi Saat Ini' : ''}
                          </p>
                        </div>
                        {!s.isCurrent && (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={async () => {
                              await apiDelete(`/api/partner/sessions/${encodeURIComponent(s.id)}`);
                              notify('Sesi dicabut.', 'success');
                              await loadPartnerSession();
                            }}
                          >
                            Cabut
                          </Button>
                        )}
                      </div>
                    ))}
                  </div>
                </GlassCard>
              </div>
            )}

            {dashTab === 'bantuan' && (
              <GlassCard className="p-5 space-y-3 text-xs">
                <h2 className="text-sm font-bold text-slate-900 dark:text-white">Panduan &amp; FAQ Portal Mitra DPBI</h2>
                <div className="space-y-3">
                  {(dashboard.faqItems || []).map((f: any, idx: number) => (
                    <div key={idx} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-3.5 space-y-1">
                      <p className="font-bold text-slate-900 dark:text-white">{f.q}</p>
                      <p className="text-slate-600 dark:text-slate-300 leading-relaxed">{f.a}</p>
                    </div>
                  ))}
                </div>
              </GlassCard>
            )}

            <Modal open={Boolean(selectedPropDetail)} onClose={() => setSelectedPropDetail(null)} title={selectedPropDetail?.proposal?.title || 'Detail Kerja Sama'} maxWidth="max-w-2xl">
              {selectedPropDetail && (
                <div className="space-y-4 text-xs">
                  <div className="space-y-2 max-h-56 overflow-y-auto">
                    {(selectedPropDetail.messages || []).map((m: any) => (
                      <div key={m.id} className="p-2.5 rounded-xl border border-slate-200 dark:border-slate-800">
                        <p className="font-bold">{m.senderName}</p>
                        <p className="text-slate-600 dark:text-slate-300">{m.message}</p>
                        {m.attachmentFileId && (
                          <a href={apiUrl(`/api/partner/files/${m.attachmentFileId}?download=1`)} className="inline-flex items-center gap-1 text-[#0284C7] font-semibold mt-1 hover:underline">
                            <Download className="w-3 h-3" /> {m.attachmentFileName || 'Unduh Lampiran'}
                          </a>
                        )}
                      </div>
                    ))}
                  </div>
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      await apiPost(`/api/partner/proposals/${encodeURIComponent(selectedPropDetail.proposal.id)}/messages`, {
                        message: msgText,
                        attachmentFileId: msgAttFile?.fileId,
                        attachmentFileName: msgAttFile?.fileName,
                      });
                      setMsgText('');
                      setMsgAttFile(null);
                      const refreshed = await apiGet(`/api/partner/proposals/${encodeURIComponent(selectedPropDetail.proposal.id)}`, true);
                      setSelectedPropDetail(refreshed);
                    }}
                    className="space-y-2"
                  >
                    <div className="flex gap-2">
                      <input required minLength={3} placeholder="Tulis pesan ke Sekretariat DPBI..." value={msgText} onChange={(e) => setMsgText(e.target.value)} className="flex-1 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2" />
                      <label className="inline-flex items-center gap-1 px-2.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 cursor-pointer font-semibold">
                        <Upload className="w-3.5 h-3.5" />
                        <input
                          type="file"
                          className="sr-only"
                          onChange={async (e) => {
                            const file = e.target.files?.[0];
                            if (!file) return;
                            const fd = new FormData();
                            fd.append('assetKind', 'proposal_doc');
                            fd.append('file', file);
                            const up = await apiPostFormData<{ fileId: string; originalName: string }>('/api/partner/upload-asset', fd);
                            setMsgAttFile({ fileId: up.fileId, fileName: up.originalName });
                          }}
                        />
                      </label>
                      <Button type="submit" size="sm">Kirim</Button>
                    </div>
                    {msgAttFile && <p className="text-[11px] text-[#0284C7]">Lampiran siap: {msgAttFile.fileName}</p>}
                  </form>
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      await apiPost(`/api/partner/proposals/${encodeURIComponent(selectedPropDetail.proposal.id)}/report`, { outcomeReport: reportText });
                      notify('Laporan realisasi mitra tersimpan.', 'success');
                    }}
                    className="space-y-2 pt-3 border-t border-slate-200 dark:border-slate-800"
                  >
                    <p className="font-bold">Laporan Realisasi / Capaian Kerja Sama</p>
                    <textarea required minLength={15} rows={3} value={reportText} onChange={(e) => setReportText(e.target.value)} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2" />
                    <Button type="submit" size="sm" variant="outline">Simpan Laporan Realisasi</Button>
                  </form>
                </div>
              )}
            </Modal>
          </div>
          );
        })()}

        {isPartnerSlugDetail && (
          <div className="space-y-5">
            <button
              type="button"
              onClick={() => navigate('/mitra')}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0284C7] hover:underline cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" /> Kembali ke Direktori Mitra &amp; Komunitas
            </button>

            {slugPartnerLoading ? (
              <LoadingSkeleton rows={4} />
            ) : !slugPartnerDetail ? (
              <EmptyState
                title="Profil Mitra atau Komunitas Tidak Ditemukan"
                description="Entri mungkin telah diarsipkan atau belum disetujui untuk penayangan publik."
              />
            ) : (
              <GlassCard className="p-6 sm:p-8 space-y-5">
                <div className="flex flex-wrap items-start gap-5 border-b border-slate-200 dark:border-slate-800 pb-5">
                  {slugPartnerDetail.logoUrl ? (
                    <div className="w-20 h-20 rounded-xl border border-slate-200 dark:border-slate-700 bg-white p-2 flex items-center justify-center shrink-0">
                      <img
                        src={apiUrl(slugPartnerDetail.logoUrl)}
                        alt={`Logo ${slugPartnerDetail.name}`}
                        className="max-w-full max-h-full object-contain"
                      />
                    </div>
                  ) : (
                    <div className="w-20 h-20 rounded-xl border border-slate-200 dark:border-slate-700 bg-sky-50 dark:bg-sky-950/40 text-[#0284C7] flex items-center justify-center font-display font-bold text-xl shrink-0">
                      {String(slugPartnerDetail.shortName || slugPartnerDetail.name || 'DP').slice(0, 2).toUpperCase()}
                    </div>
                  )}
                  <div className="space-y-1.5 flex-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <Badge tone="sky">{slugPartnerDetail.categoryName}</Badge>
                      <Badge tone="emerald">{slugPartnerDetail.cooperationStatusLabel || 'Aktif'}</Badge>
                    </div>
                    <h2 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
                      {slugPartnerDetail.name}
                    </h2>
                    <p className="text-xs text-slate-500">
                      {slugPartnerDetail.provinceName || 'Nasional'}
                      {slugPartnerDetail.cooperationPeriod ? ` · Periode Kerja Sama ${slugPartnerDetail.cooperationPeriod}` : ''}
                    </p>
                  </div>
                </div>

                {slugPartnerDetail.description && (
                  <div className="space-y-1.5">
                    <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">Profil &amp; Ruang Lingkup Kolaborasi</p>
                    <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed whitespace-pre-line">
                      {slugPartnerDetail.description}
                    </p>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  {slugPartnerDetail.relatedPrograms && (
                    <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200/70 dark:border-slate-800">
                      <p className="text-slate-500">Program / Inisiatif Terkait</p>
                      <p className="font-semibold text-slate-900 dark:text-white mt-0.5">{slugPartnerDetail.relatedPrograms}</p>
                    </div>
                  )}
                  {slugPartnerDetail.website && /^https?:\/\//i.test(slugPartnerDetail.website) && (
                    <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200/70 dark:border-slate-800">
                      <p className="text-slate-500">Situs Resmi</p>
                      <a
                        href={slugPartnerDetail.website}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-semibold text-[#0284C7] hover:underline inline-flex items-center gap-1 mt-0.5 break-all"
                      >
                        {slugPartnerDetail.website} <ExternalLink className="w-3 h-3 shrink-0" />
                      </a>
                    </div>
                  )}
                </div>
              </GlassCard>
            )}
          </div>
        )}

        {!cleanSub && (
          <div className="space-y-6">
            {/* Marquee Logos Resmi */}
            {dirMarquee.length > 0 && (
              <GlassCard className="p-5 sm:p-6">
                <PartnerLogoMarquee
                  items={dirMarquee}
                  onNavigate={navigate}
                  title="Jejaring Mitra, Komunitas & Media Partner Terverifikasi"
                  subtitle="Logo resmi lembaga mitra, komunitas daerah, media partner, dan support partner DPBI."
                />
              </GlassCard>
            )}

            {/* Filter Kategori & Pencarian */}
            <GlassCard className="p-5 space-y-4">
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-3">
                <div className="flex items-center gap-1 overflow-x-auto no-scrollbar -mb-3 pb-0">
                  <button
                    type="button"
                    onClick={() => setDirCategoryFilter('semua')}
                    className={`px-3 py-2.5 border-b-2 text-xs font-semibold whitespace-nowrap cursor-pointer transition-colors ${
                      dirCategoryFilter === 'semua'
                        ? 'border-[#0284C7] text-[#0284C7] dark:border-sky-400 dark:text-sky-300'
                        : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    Semua ({dirStats.totalPublished || dirItems.length})
                  </button>
                  {dirCategories.map((catItem) => {
                    const active = dirCategoryFilter === catItem.slug.toLowerCase();
                    return (
                      <button
                        key={catItem.id}
                        type="button"
                        onClick={() => setDirCategoryFilter(catItem.slug.toLowerCase())}
                        className={`px-3 py-2.5 border-b-2 text-xs font-semibold whitespace-nowrap cursor-pointer transition-colors tabular-nums ${
                          active
                            ? 'border-[#0284C7] text-[#0284C7] dark:border-sky-400 dark:text-sky-300'
                            : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                        }`}
                      >
                        {catItem.name} ({catItem.count})
                      </button>
                    );
                  })}
                </div>
                <SearchBar
                  value={dirSearch}
                  onChange={setDirSearch}
                  placeholder="Cari mitra atau komunitas..."
                  className="lg:w-72"
                />
              </div>

              {dirLoading ? (
                <LoadingSkeleton rows={4} />
              ) : filteredDirItems.length === 0 ? (
                <EmptyState
                  title="Belum Ada Mitra atau Komunitas pada Kategori Ini"
                  description="Coba ubah filter kategori atau kata kunci pencarian."
                />
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                  {filteredDirItems.map((item) => (
                    <GlassCard key={item.id} className="p-5 flex flex-col justify-between gap-4 motion-card">
                      <div className="space-y-3">
                        <div className="flex items-start justify-between gap-3">
                          {item.logoUrl ? (
                            <div className="w-12 h-12 rounded-xl border border-slate-200 dark:border-slate-700 bg-white p-1.5 flex items-center justify-center shrink-0">
                              <img
                                src={apiUrl(item.logoUrl)}
                                alt={`Logo ${item.name}`}
                                className="max-w-full max-h-full object-contain"
                                loading="lazy"
                              />
                            </div>
                          ) : (
                            <div className="w-12 h-12 rounded-xl border border-slate-200 dark:border-slate-700 bg-sky-50 dark:bg-sky-950/40 text-[#0284C7] flex items-center justify-center font-display font-bold text-sm shrink-0">
                              {String(item.shortName || item.name || 'DP').slice(0, 2).toUpperCase()}
                            </div>
                          )}
                          <span className="text-[11px] font-semibold text-[#0284C7] uppercase tracking-wider text-right">
                            {item.categoryName}
                          </span>
                        </div>
                        <div className="space-y-1">
                          <h3 className="font-display text-base font-bold text-slate-900 dark:text-white leading-snug">
                            {item.name}
                          </h3>
                          <p className="text-[11px] text-slate-500">
                            {item.provinceName || 'Nasional'} · Periode {item.cooperationPeriod || 'Aktif'}
                          </p>
                          {item.description && (
                            <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-3 leading-relaxed">
                              {item.description}
                            </p>
                          )}
                        </div>
                      </div>
                      <div className="pt-3 border-t border-slate-200/80 dark:border-slate-800 flex items-center justify-between gap-2">
                        <span className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                          {item.cooperationStatusLabel || 'Aktif'}
                        </span>
                        <button
                          type="button"
                          onClick={() => navigate(`/mitra/${encodeURIComponent(item.slug)}`)}
                          className="inline-flex items-center gap-1 text-xs font-semibold text-[#0284C7] hover:underline cursor-pointer"
                        >
                          Detail <ArrowRight className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </GlassCard>
                  ))}
                </div>
              )}
            </GlassCard>

            {/* Partner Account Entry & Legacy Proposal Tracking */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              <GlassCard className="p-6 space-y-3">
                <Handshake className="w-8 h-8 text-[#0284C7]" />
                <h2 className="font-display text-xl font-bold">Bergabung sebagai Mitra Resmi DPBI</h2>
                <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                  Lembaga pendidikan, komunitas budaya, media, dan mitra strategis dapat mendaftarkan akun terverifikasi melalui formulir 4-tahap untuk mengajukan proposal kerja sama, mengunggah legalitas/MoU, serta memantau evaluasi bersama Sekretariat Nasional.
                </p>
                <div className="flex flex-wrap gap-2 pt-2">
                  <Button size="sm" onClick={() => navigate('/mitra/daftar')}>Daftar Akun Mitra (4 Tahap)</Button>
                  <Button size="sm" variant="outline" onClick={() => navigate('/mitra/masuk')}>Masuk Akun Mitra</Button>
                </div>
              </GlassCard>

              <GlassCard className="p-6 space-y-3 text-xs">
                <h2 className="font-display text-lg font-bold">Lacak Cepat Kode Proposal Lama</h2>
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    try {
                      const res = await apiGet<{ proposal: any }>(`/api/public/partner/status?code=${encodeURIComponent(trackCode)}&token=${encodeURIComponent(trackToken)}`, true);
                      setTracked(res.proposal);
                    } catch (err) {
                      notify(err instanceof Error ? err.message : 'Kode tidak cocok.', 'error');
                    }
                  }}
                  className="space-y-2.5"
                >
                  <input required placeholder="Kode Pelacakan (DPBI-MTR-...)" value={trackCode} onChange={(e) => setTrackCode(e.target.value)} className="w-full rounded-xl border border-slate-900/[0.12] dark:border-white/[0.12] bg-white/90 dark:bg-white/[0.06] px-3 py-2 font-mono text-[#0F172A] dark:text-[#F8FAFC]" />
                  <input required placeholder="Token Akses" value={trackToken} onChange={(e) => setTrackToken(e.target.value)} className="w-full rounded-xl border border-slate-900/[0.12] dark:border-white/[0.12] bg-white/90 dark:bg-white/[0.06] px-3 py-2 font-mono text-[#0F172A] dark:text-[#F8FAFC]" />
                  <Button type="submit" size="sm">Lacak Progres</Button>
                </form>
                {tracked && (
                  <div className="p-3 rounded-xl bg-[#F8FAFC] dark:bg-white/[0.05] border border-slate-900/[0.08] dark:border-white/[0.10] space-y-1">
                    <p className="font-bold">{tracked.title} ({tracked.status})</p>
                    <p className="text-slate-500">{tracked.progressNote}</p>
                  </div>
                )}
              </GlassCard>
            </div>
          </div>
        )}
      </main>
      <PublicFooter footerCopyright={cms.footer_copyright} />
    </div>
  );
}

// ==================== 5. PROFIL PUBLIK MITRA RESMI (/mitra/profil/:id, ZERO PII) ====================
export function PublicPartnerProfilePage({ partnerId }: { partnerId: string }) {
  const { navigate } = useAuth();
  const cms = usePublicCms();
  const [partner, setPartner] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setLoading(true);
    setError(null);
    apiGet<{ partner: any }>(`/api/public/partners/${encodeURIComponent(partnerId)}`, true)
      .then((res) => setPartner(res.partner))
      .catch((err) => setError(err instanceof Error ? err.message : 'Profil mitra tidak ditemukan.'))
      .finally(() => setLoading(false));
  }, [partnerId]);

  return (
    <div className="min-h-screen flex flex-col bg-white dark:bg-[#09090B] text-[#0F172A] dark:text-[#F8FAFC]">
      <PublicNavbar />
      <PublicPageBanner
        eyebrow="Mitra Resmi SATU DPBI"
        title={partner ? partner.organizationName : 'Profil Mitra Terpublikasi'}
        subtitle={
          partner
            ? `${partner.provinceName}${partner.regency ? ` · ${partner.regency}` : ''} · Periode ${partner.cooperationPeriod}`
            : 'Profil organisasi mitra yang telah diverifikasi Sekretariat Nasional DPBI.'
        }
        breadcrumbs={[
          { label: 'Beranda', path: '/' },
          { label: 'Mitra', path: '/mitra' },
          { label: partner?.shortName || 'Profil Mitra' },
        ]}
        rightSlot={
          <button
            type="button"
            onClick={() => navigate('/mitra')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-900/[0.12] dark:border-white/[0.15] bg-white/85 dark:bg-white/[0.06] hover:border-[#0284C7] text-[#0F172A] dark:text-[#F8FAFC] text-xs font-semibold cursor-pointer transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> Direktori Mitra
          </button>
        }
        compact
      />
      <main className="flex-1 max-w-4xl w-full mx-auto px-4 sm:px-6 pb-8 pt-6 relative z-10 space-y-6 motion-page-enter">
        <button type="button" onClick={() => navigate('/')} className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0284C7] hover:underline">
          <ArrowLeft className="w-3.5 h-3.5" /> Kembali ke Beranda Portal
        </button>

        {loading ? (
          <LoadingSkeleton rows={4} />
        ) : error || !partner ? (
          <EmptyState title="Profil Mitra Tidak Tersedia" description={error || 'Mitra belum dipublikasikan.'} />
        ) : (
          <GlassCard className="p-6 sm:p-8 space-y-5">
            <div className="flex flex-wrap items-start gap-4 border-b border-slate-200 dark:border-slate-800 pb-5">
              {partner.logoUrl && (
                <img
                  src={apiUrl(partner.logoUrl)}
                  alt={`Logo ${partner.organizationName}`}
                  className="w-16 h-16 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-1.5 object-contain shrink-0"
                />
              )}
              <div className="space-y-1 flex-1 min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone="emerald">{partner.relationshipStatus || 'Mitra Resmi'}</Badge>
                  <Badge tone="neutral">{partner.organizationType}</Badge>
                </div>
                <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">{partner.organizationName}</h1>
                <p className="text-xs text-slate-500">
                  {partner.provinceName} {partner.regency ? `· ${partner.regency}` : ''} · Periode Kerja Sama {partner.cooperationPeriod}
                </p>
              </div>
            </div>

            {partner.organizationProfile && (
              <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed">{partner.organizationProfile}</p>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-900">
                <p className="text-slate-500">Fokus Kolaborasi</p>
                <p className="font-semibold text-slate-900 dark:text-white mt-0.5">{partner.cooperationFocus}</p>
              </div>
              {partner.website && (
                <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-900">
                  <p className="text-slate-500">Situs Resmi Institusi</p>
                  <a href={partner.website} target="_blank" rel="noreferrer" className="font-semibold text-[#0284C7] hover:underline inline-flex items-center gap-1 mt-0.5">
                    {partner.website} <ExternalLink className="w-3 h-3" />
                  </a>
                </div>
              )}
            </div>

            {(partner.programs || []).length > 0 && (
              <div className="space-y-2.5 pt-2 border-t border-slate-200 dark:border-slate-800">
                <h2 className="text-sm font-bold text-slate-900 dark:text-white">Riwayat Program &amp; Inisiatif Kerja Sama</h2>
                <div className="space-y-2">
                  {partner.programs.map((pr: any) => (
                    <div key={pr.id} className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-slate-900 dark:text-white">{pr.title}</span>
                        <Badge tone="sky">{pr.status}</Badge>
                      </div>
                      {pr.publicMilestoneNote && <p className="text-slate-600 dark:text-slate-300 mt-1">{pr.publicMilestoneNote}</p>}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </GlassCard>
        )}
      </main>
      <PublicFooter footerCopyright={cms.footer_copyright} />
    </div>
  );
}

// ==================== 6. PREFERENSI BERHENTI LANGGANAN EMAIL PROMOSI (/berhenti-berlangganan) ====================
export function PublicUnsubscribePage() {
  const { navigate, notify } = useAuth();
  const cms = usePublicCms();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [pref, setPref] = useState<{ maskedEmail: string; optInPromo: boolean; unsubscribedAt: string | null; reason: string } | null>(null);
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);

  const token = useMemo(() => {
    if (typeof window === 'undefined') return '';
    return new URLSearchParams(window.location.search).get('token') || '';
  }, []);

  useEffect(() => {
    if (!token) {
      setLoading(false);
      setError('Tautan preferensi email promosi tidak menyertakan token yang valid.');
      return;
    }
    setLoading(true);
    apiGet<{ maskedEmail: string; optInPromo: boolean; unsubscribedAt: string | null; reason: string }>(
      `/api/public/email/unsubscribe?token=${encodeURIComponent(token)}`,
      true
    )
      .then((res) => {
        setPref(res);
        setReason(res.reason || '');
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Tautan tidak valid atau kedaluwarsa.'))
      .finally(() => setLoading(false));
  }, [token]);

  const handleToggle = async (nextOptIn: boolean) => {
    if (!token) return;
    setSaving(true);
    try {
      const res = await apiPost<{ ok: boolean; optInPromo: boolean; message: string }>('/api/public/email/unsubscribe', {
        token,
        optIn: nextOptIn,
        reason,
      });
      setPref((prev) => (prev ? { ...prev, optInPromo: res.optInPromo, reason } : prev));
      notify(res.message, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memperbarui preferensi email.', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-white dark:bg-[#09090B] text-[#0F172A] dark:text-[#F8FAFC]">
      <PublicNavbar />
      <main className="flex-1 max-w-2xl w-full mx-auto px-4 sm:px-6 py-10 space-y-5 motion-page-enter">
        <GlassCard className="p-6 sm:p-8 space-y-4">
          <div className="flex items-center gap-2.5 text-[#0284C7]">
            <MailCheck className="w-6 h-6" />
            <h1 className="font-display text-xl font-bold text-slate-900 dark:text-white">
              Preferensi Email Promosi &amp; Publikasi SATU DPBI
            </h1>
          </div>

          {loading ? (
            <LoadingSkeleton rows={3} />
          ) : error || !pref ? (
            <div className="space-y-3 text-xs sm:text-sm">
              <p className="text-rose-600 dark:text-rose-400">{error}</p>
              <Button size="sm" onClick={() => navigate('/')}>Kembali ke Beranda</Button>
            </div>
          ) : (
            <div className="space-y-4 text-xs sm:text-sm">
              <p className="text-slate-600 dark:text-slate-300">
                Alamat email terdaftar: <strong className="font-mono text-slate-900 dark:text-white">{pref.maskedEmail}</strong>
              </p>
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 p-4 space-y-1.5">
                <p className="font-semibold text-slate-900 dark:text-white">
                  Status Langganan Promosi Publikasi: {pref.optInPromo ? 'Aktif (Menerima Informasi)' : 'Berhenti Berlangganan'}
                </p>
                <p className="text-xs text-slate-500">
                  Catatan Penting: Berhenti berlangganan hanya berlaku untuk email promosi berita, artikel, opini, program, atau kampanye publikasi. Email keamanan akun (OTP, pemulihan kata sandi), verifikasi mitra, dan administrasi resmi tetap dikirimkan demi keamanan.
                </p>
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Alasan (Opsional)</label>
                <input
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="Mis. Terlalu sering atau ingin mengurangi email publikasi..."
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                />
              </div>
              <div className="flex flex-wrap gap-2">
                {pref.optInPromo ? (
                  <Button size="sm" loading={saving} onClick={() => handleToggle(false)}>
                    Berhenti Berlangganan Email Promosi
                  </Button>
                ) : (
                  <Button size="sm" loading={saving} onClick={() => handleToggle(true)}>
                    Aktifkan Kembali Langganan Promosi
                  </Button>
                )}
                <Button size="sm" variant="outline" onClick={() => navigate('/')}>
                  Kembali ke Beranda
                </Button>
              </div>
            </div>
          )}
        </GlassCard>
      </main>
      <PublicFooter footerCopyright={cms.footer_copyright} />
    </div>
  );
}

