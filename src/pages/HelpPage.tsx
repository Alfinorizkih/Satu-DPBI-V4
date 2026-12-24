import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  ChevronDown,
  ChevronRight,
  Compass,
  Edit3,
  HelpCircle,
  LifeBuoy,
  PlayCircle,
  Plus,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { apiDelete, apiGet, apiPatch, apiPost } from '../lib/api';
import { DPBI_GLOSSARY, FAQ_ITEMS, ROLE_TOURS } from '../lib/guidance';
import { ROLE_LABELS } from '../lib/rbac';
import type { HelpArticleRecord, RoleCode } from '../lib/types';
import { PublicFooter, PublicNavbar, PublicPageBanner } from '../components/public/PublicChrome';
import { GlassCard, SearchBar, StatusIndicator } from '../components/ui/Primitives';

type HelpTab = 'artikel' | 'alur' | 'faq' | 'glosarium' | 'kelola';

const ROLE_ORDER: RoleCode[] = [
  'duta',
  'koordinator_wilayah',
  'sekretariat_nasional',
  'pengurus_nasional',
  'penanggung_jawab',
  'wakil_super_admin',
  'super_admin',
  'alumni',
];

export function HelpPage() {
  const { user, setTourOpen, navigate, notify } = useAuth();
  const [articles, setArticles] = useState<HelpArticleRecord[]>([]);
  const [cmsArticles, setCmsArticles] = useState<HelpArticleRecord[]>([]);
  const [dynamicFaqs, setDynamicFaqs] = useState<{ id: string; question: string; answer: string; category: string }[]>([]);
  const [activeTab, setActiveTab] = useState<HelpTab>('artikel');
  const [search, setSearch] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('');
  const [selectedRole, setSelectedRole] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const [openFaqId, setOpenFaqId] = useState<string | null>(FAQ_ITEMS[0]?.id ?? null);
  const [guideRole, setGuideRole] = useState<RoleCode>(user?.role ?? 'duta');
  const [cms, setCms] = useState<Record<string, { title: string; body: string }>>({});
  const canEditKnowledge = Boolean(
    user && ['super_admin', 'wakil_super_admin', 'sekretariat_nasional', 'pengurus_nasional', 'penanggung_jawab'].includes(user.role)
  );
  const [cmsEditingId, setCmsEditingId] = useState<string | null>(null);
  const [cmsSaving, setCmsSaving] = useState(false);
  const [cmsForm, setCmsForm] = useState({
    title: '',
    category: 'Umum & Publik',
    roleTarget: 'umum',
    summary: '',
    content: '',
    sortOrder: 10,
    isPublished: true,
    status: 'aktif' as 'aktif' | 'diarsipkan' | 'kedaluwarsa',
    isOutdated: false,
  });

  useEffect(() => {
    if (user?.role) setGuideRole(user.role);
  }, [user?.role]);

  const loadPublicHelp = () => {
    apiGet<{ articles: HelpArticleRecord[] }>('/api/public/help', true)
      .then((d) => {
        setArticles(d.articles || []);
        if (d.articles?.length && !openId) setOpenId(d.articles[0].id);
      })
      .catch(() => {});
  };

  const loadCmsArticles = () => {
    if (!canEditKnowledge) return;
    apiGet<{ articles: HelpArticleRecord[] }>('/api/help-articles')
      .then((d) => setCmsArticles(d.articles || []))
      .catch(() => {});
  };

  useEffect(() => {
    loadPublicHelp();
    loadCmsArticles();
    apiGet<{ faqs: { id: string; question: string; answer: string; category: string }[] }>('/api/public/faq', true)
      .then((d) => setDynamicFaqs(d.faqs || []))
      .catch(() => {});
    apiGet<{ cms?: Record<string, { title: string; body: string }> }>('/api/public/overview', true)
      .then((d) => {
        if (d.cms) setCms(d.cms);
      })
      .catch(() => {});
  }, [canEditKnowledge]);

  const resetCmsForm = () => {
    setCmsEditingId(null);
    setCmsForm({
      title: '',
      category: 'Umum & Publik',
      roleTarget: 'umum',
      summary: '',
      content: '',
      sortOrder: 10,
      isPublished: true,
      status: 'aktif',
      isOutdated: false,
    });
  };

  const startEditArticle = (art: HelpArticleRecord) => {
    setCmsEditingId(art.id);
    setCmsForm({
      title: art.title,
      category: art.category,
      roleTarget: art.roleTarget,
      summary: art.summary,
      content: art.content,
      sortOrder: art.sortOrder,
      isPublished: art.isPublished,
      status: art.status || 'aktif',
      isOutdated: Boolean(art.isOutdated),
    });
  };

  const handleSaveCmsArticle = async (e: React.FormEvent) => {
    e.preventDefault();
    setCmsSaving(true);
    try {
      if (cmsEditingId) {
        const res = await apiPatch<{ ok: boolean; version: number }>(`/api/help-articles/${cmsEditingId}`, cmsForm);
        notify(`Artikel panduan diperbarui ke versi v${res.version}.`, 'success');
      } else {
        await apiPost('/api/help-articles', cmsForm);
        notify('Artikel panduan baru berhasil diterbitkan.', 'success');
      }
      resetCmsForm();
      loadPublicHelp();
      loadCmsArticles();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menyimpan artikel panduan.', 'error');
    } finally {
      setCmsSaving(false);
    }
  };

  const handleDeleteCmsArticle = async (artId: string) => {
    try {
      await apiDelete(`/api/help-articles/${artId}`);
      notify('Artikel panduan dihapus.', 'success');
      if (cmsEditingId === artId) resetCmsForm();
      loadPublicHelp();
      loadCmsArticles();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menghapus artikel panduan.', 'error');
    }
  };

  const categories = useMemo(
    () => Array.from(new Set(articles.map((a) => a.category))).sort(),
    [articles]
  );

  const q = search.trim().toLowerCase();

  const filteredArticles = useMemo(() => {
    return articles.filter((a) => {
      if (selectedCategory && a.category !== selectedCategory) return false;
      if (selectedRole && a.roleTarget !== selectedRole) return false;
      if (
        q &&
        !a.title.toLowerCase().includes(q) &&
        !a.summary.toLowerCase().includes(q) &&
        !a.content.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [articles, search, selectedCategory, selectedRole, q]);

  const allFaqs = useMemo(() => {
    const merged: { id: string; question: string; answer: string; category: string; actionPath?: string; actionLabel?: string }[] = [
      ...FAQ_ITEMS,
    ];
    const seen = new Set(merged.map((f) => f.question.trim().toLowerCase()));
    for (const f of dynamicFaqs) {
      const key = f.question.trim().toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        merged.push({
          id: f.id,
          question: f.question,
          answer: f.answer,
          category: f.category || 'Tiket Terpublikasi',
        });
      }
    }
    return merged;
  }, [dynamicFaqs]);

  const filteredFaqs = useMemo(() => {
    return allFaqs.filter((f) => {
      if (!q) return true;
      return (
        f.question.toLowerCase().includes(q) ||
        f.answer.toLowerCase().includes(q) ||
        f.category.toLowerCase().includes(q)
      );
    });
  }, [allFaqs, q]);

  const filteredGlossary = useMemo(() => {
    return DPBI_GLOSSARY.filter((g) => {
      if (!q) return true;
      return (
        g.term.toLowerCase().includes(q) ||
        g.fullName.toLowerCase().includes(q) ||
        g.definition.toLowerCase().includes(q)
      );
    });
  }, [q]);

  const activeTour = ROLE_TOURS[guideRole] || ROLE_TOURS.duta;

  const body = (
    <div className="space-y-6 max-w-5xl mx-auto py-6 px-4 sm:px-6 w-full motion-page-enter">
      {user && (
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#0284C7] dark:text-sky-400">
              Pusat Bantuan &amp; Dokumentasi Operasional
            </p>
            <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white">
              Panduan Penggunaan SATU DPBI
            </h1>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400">
              Panduan langkah demi langkah per peran, FAQ interaktif, glosarium istilah DPBI, dan kontak Sekretariat Nasional.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setTourOpen(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#0284C7] hover:bg-[#0369A1] text-white text-xs font-semibold transition-colors cursor-pointer"
            >
              <PlayCircle className="w-4 h-4" /> Mulai Tur Peran Interaktif
            </button>
            <button
              type="button"
              onClick={() => navigate('/kendala')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-[#0284C7] text-slate-700 dark:text-slate-200 text-xs font-semibold transition-colors cursor-pointer"
            >
              <LifeBuoy className="w-4 h-4 text-[#0284C7]" /> Laporkan Kendala
            </button>
          </div>
        </div>
      )}

      {/* Role Summary Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <GlassCard className="p-5 space-y-2 motion-card">
          <BookOpen className="w-5 h-5 text-[#0284C7]" />
          <h2 className="text-sm font-bold text-slate-900 dark:text-white">Panduan Duta</h2>
          <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
            Lengkapi profil &amp; dokumen identitas, ajukan proposal PDF 4-langkah, kirim LKL setelah kegiatan, dan pantau tugas pribadi.
          </p>
        </GlassCard>
        <GlassCard className="p-5 space-y-2 motion-card">
          <ShieldCheck className="w-5 h-5 text-[#0284C7]" />
          <h2 className="text-sm font-bold text-slate-900 dark:text-white">Panduan Koordinator Wilayah</h2>
          <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
            Kelola keterwakilan kabupaten/kota, ajukan akun Duta wilayah, periksa LKL, dan kirim laporan bulanan sebelum tanggal 5.
          </p>
        </GlassCard>
        <GlassCard className="p-5 space-y-2 motion-card">
          <HelpCircle className="w-5 h-5 text-[#0284C7]" />
          <h2 className="text-sm font-bold text-slate-900 dark:text-white">
            {cms.help_contact?.title || 'Sekretariat Nasional'}
          </h2>
          <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed whitespace-pre-line">
            {cms.help_contact?.body ||
              'Email resmi: sekretariat@dpbi.or.id · Jam layanan koordinasi: Senin–Jumat 09:00–17:00 WIB.'}
          </p>
        </GlassCard>
      </div>

      {/* Search & Section Tabs */}
      <GlassCard className="p-4 space-y-3">
        <div className="flex flex-wrap items-center gap-3">
          <SearchBar
            value={search}
            onChange={setSearch}
            placeholder="Cari panduan, pertanyaan FAQ, istilah DPBI, proposal, atau LKL..."
            className="flex-1 min-w-[220px]"
          />
          {activeTab === 'artikel' && (
            <>
              <select
                aria-label="Filter kategori bantuan"
                value={selectedCategory}
                onChange={(e) => setSelectedCategory(e.target.value)}
                className="pl-3 pr-8 py-2.5 min-w-[165px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100"
              >
                <option value="">Semua Kategori</option>
                {categories.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
              <select
                aria-label="Filter sasaran peran"
                value={selectedRole}
                onChange={(e) => setSelectedRole(e.target.value)}
                className="pl-3 pr-8 py-2.5 min-w-[155px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100"
              >
                <option value="">Semua Peran</option>
                <option value="umum">Umum &amp; Publik</option>
                <option value="duta">Duta</option>
                <option value="koordinator_wilayah">Koordinator Wilayah</option>
                <option value="pengurus">Pengurus / Sekretariat</option>
              </select>
            </>
          )}
        </div>

        <div className="flex flex-wrap gap-1 border-b border-slate-200 dark:border-slate-800">
          {(
            [
              ['artikel', `Artikel Panduan (${filteredArticles.length})`],
              ['alur', 'Alur Kerja Peran'],
              ['faq', `Pertanyaan Umum (${filteredFaqs.length})`],
              ['glosarium', `Glosarium DPBI (${filteredGlossary.length})`],
              ...(canEditKnowledge ? ([['kelola', `Kelola Panduan CMS (${cmsArticles.length})`]] as [HelpTab, string][]) : []),
            ] as [HelpTab, string][]
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => {
                setActiveTab(id);
                if (id === 'kelola') loadCmsArticles();
              }}
              className={`px-3.5 py-2.5 border-b-2 -mb-px text-xs font-semibold transition-colors cursor-pointer ${
                activeTab === id
                  ? 'border-[#0284C7] text-[#0284C7] dark:border-sky-400 dark:text-sky-300'
                  : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </GlassCard>

      {activeTab === 'artikel' && (
        <GlassCard className="p-6 space-y-3">
          <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-200 dark:border-slate-800">
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              Artikel &amp; Panduan Tersedia
            </h2>
            <span className="text-xs font-mono text-slate-500 tabular-nums">
              {filteredArticles.length} artikel
            </span>
          </div>
          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {filteredArticles.map((item) => {
              const expanded = openId === item.id;
              return (
                <div key={item.id} className="py-3.5">
                  <button
                    type="button"
                    onClick={() => setOpenId(expanded ? null : item.id)}
                    aria-expanded={expanded}
                    className="w-full text-left flex items-start justify-between gap-4"
                  >
                    <div>
                      <p className="text-[11px] font-semibold text-[#0284C7] tabular-nums">
                        {item.category} · Sasaran: {item.roleTarget.replace(/_/g, ' ')} · Versi v{item.version || 1}
                        {item.isOutdated && (
                          <span className="ml-2 text-amber-600 dark:text-amber-400 font-bold">· Perlu Pembaruan</span>
                        )}
                      </p>
                      <p className="text-sm font-bold text-slate-900 dark:text-white mt-0.5">{item.title}</p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{item.summary}</p>
                    </div>
                    <span className="p-1 text-slate-400 shrink-0">
                      {expanded ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                    </span>
                  </button>
                  {expanded && (
                    <div className="mt-3 pt-3 border-t border-slate-100 dark:border-slate-800 text-xs sm:text-sm text-slate-700 dark:text-slate-300 leading-relaxed whitespace-pre-line">
                      {item.content}
                    </div>
                  )}
                </div>
              );
            })}
            {filteredArticles.length === 0 && (
              <p className="py-8 text-center text-xs text-slate-500">
                Tidak ada artikel bantuan yang sesuai dengan filter Anda.
              </p>
            )}
          </div>
        </GlassCard>
      )}

      {activeTab === 'alur' && (
        <GlassCard className="p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Compass className="w-4 h-4 text-[#0284C7]" /> {activeTour.headline}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{activeTour.summary}</p>
            </div>
            <select
              aria-label="Pilih alur kerja berdasarkan peran"
              value={guideRole}
              onChange={(e) => setGuideRole(e.target.value as RoleCode)}
              className="pl-3 pr-8 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-900 dark:text-slate-100"
            >
              {ROLE_ORDER.map((r) => (
                <option key={r} value={r}>
                  {ROLE_LABELS[r]}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {activeTour.steps.map((step) => (
              <div
                key={step.title}
                className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 p-4 flex flex-col justify-between gap-3"
              >
                <div className="space-y-1.5">
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">{step.title}</h3>
                  <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">{step.description}</p>
                </div>
                {user && (
                  <div>
                    <button
                      type="button"
                      onClick={() => navigate(step.targetPath)}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-[#0284C7] hover:underline"
                    >
                      {step.actionLabel} <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </GlassCard>
      )}

      {activeTab === 'faq' && (
        <GlassCard className="p-6 space-y-3">
          <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-200 dark:border-slate-800">
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              Pertanyaan yang Sering Diajukan (FAQ)
            </h2>
            <span className="text-xs font-mono text-slate-500 tabular-nums">{filteredFaqs.length} topik</span>
          </div>
          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {filteredFaqs.map((faq) => {
              const expanded = openFaqId === faq.id;
              return (
                <div key={faq.id} className="py-3.5">
                  <button
                    type="button"
                    onClick={() => setOpenFaqId(expanded ? null : faq.id)}
                    aria-expanded={expanded}
                    className="w-full text-left flex items-start justify-between gap-4"
                  >
                    <div>
                      <p className="text-[11px] font-semibold text-[#0284C7]">{faq.category}</p>
                      <p className="text-sm font-bold text-slate-900 dark:text-white mt-0.5">{faq.question}</p>
                    </div>
                    <span className="p-1 text-slate-400 shrink-0">
                      {expanded ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                    </span>
                  </button>
                  {expanded && (
                    <div className="mt-3 pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2 text-xs sm:text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
                      <p>{faq.answer}</p>
                      {user && faq.actionPath && faq.actionLabel && (
                        <button
                          type="button"
                          onClick={() => navigate(faq.actionPath!)}
                          className="inline-flex items-center gap-1 text-xs font-semibold text-[#0284C7] hover:underline"
                        >
                          {faq.actionLabel} <ArrowRight className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
            {filteredFaqs.length === 0 && (
              <p className="py-8 text-center text-xs text-slate-500">
                Tidak ada FAQ yang cocok dengan kata kunci pencarian Anda.
              </p>
            )}
          </div>
        </GlassCard>
      )}

      {activeTab === 'glosarium' && (
        <GlassCard className="p-6 space-y-4">
          <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-200 dark:border-slate-800">
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              Glosarium Istilah Organisasi DPBI
            </h2>
            <span className="text-xs font-mono text-slate-500 tabular-nums">{filteredGlossary.length} istilah</span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            {filteredGlossary.map((g) => (
              <div
                key={g.term}
                className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 p-4 space-y-1.5"
              >
                <div className="flex items-baseline justify-between gap-2">
                  <p className="text-sm font-bold text-slate-900 dark:text-white">{g.term}</p>
                  <span className="text-[11px] font-medium text-[#0284C7] truncate">{g.fullName}</span>
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">{g.definition}</p>
                {user && g.relatedPath && (
                  <button
                    type="button"
                    onClick={() => navigate(g.relatedPath!)}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#0284C7] hover:underline pt-1"
                  >
                    Buka Modul Terkait <ArrowRight className="w-3 h-3" />
                  </button>
                )}
              </div>
            ))}
            {filteredGlossary.length === 0 && (
              <p className="col-span-full py-8 text-center text-xs text-slate-500">
                Tidak ada istilah glosarium yang cocok dengan pencarian Anda.
              </p>
            )}
          </div>
        </GlassCard>
      )}
      {activeTab === 'kelola' && canEditKnowledge && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 text-xs">
          <GlassCard className="lg:col-span-5 p-5 space-y-4 h-fit">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                <Plus className="w-4 h-4 text-[#0284C7]" /> {cmsEditingId ? 'Perbarui Artikel Panduan' : 'Buat Artikel Panduan Baru'}
              </h2>
              {cmsEditingId && (
                <button type="button" onClick={resetCmsForm} className="text-[#0284C7] font-semibold hover:underline">
                  Reset Form
                </button>
              )}
            </div>
            <form onSubmit={handleSaveCmsArticle} className="space-y-3">
              <div>
                <label className="block font-semibold mb-1">Judul Panduan *</label>
                <input
                  required
                  value={cmsForm.title}
                  onChange={(e) => setCmsForm({ ...cmsForm, title: e.target.value })}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold mb-1">Kategori</label>
                  <input
                    value={cmsForm.category}
                    onChange={(e) => setCmsForm({ ...cmsForm, category: e.target.value })}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Sasaran Peran</label>
                  <select
                    value={cmsForm.roleTarget}
                    onChange={(e) => setCmsForm({ ...cmsForm, roleTarget: e.target.value })}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                  >
                    <option value="umum">Umum &amp; Publik</option>
                    <option value="duta">Duta</option>
                    <option value="koordinator_wilayah">Koordinator Wilayah</option>
                    <option value="pengurus">Pengurus / Sekretariat</option>
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold mb-1">Status Artikel</label>
                  <select
                    value={cmsForm.status}
                    onChange={(e) => setCmsForm({ ...cmsForm, status: e.target.value as 'aktif' | 'diarsipkan' | 'kedaluwarsa' })}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                  >
                    <option value="aktif">Aktif</option>
                    <option value="diarsipkan">Diarsipkan</option>
                    <option value="kedaluwarsa">Kedaluwarsa</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold mb-1">Urutan Tampil</label>
                  <input
                    type="number"
                    min={1}
                    value={cmsForm.sortOrder}
                    onChange={(e) => setCmsForm({ ...cmsForm, sortOrder: Number(e.target.value || 10) })}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                  />
                </div>
              </div>
              <div>
                <label className="block font-semibold mb-1">Ringkasan</label>
                <input
                  value={cmsForm.summary}
                  onChange={(e) => setCmsForm({ ...cmsForm, summary: e.target.value })}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Isi Panduan Lengkap *</label>
                <textarea
                  required
                  rows={6}
                  value={cmsForm.content}
                  onChange={(e) => setCmsForm({ ...cmsForm, content: e.target.value })}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                />
              </div>
              <div className="flex flex-col gap-2">
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={cmsForm.isPublished}
                    onChange={(e) => setCmsForm({ ...cmsForm, isPublished: e.target.checked })}
                  />
                  <span>Terbitkan ke halaman Panduan publik/internal</span>
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={cmsForm.isOutdated}
                    onChange={(e) => setCmsForm({ ...cmsForm, isOutdated: e.target.checked })}
                  />
                  <span>Tandai sebagai Perlu Pembaruan (Outdated)</span>
                </label>
              </div>
              <button
                type="submit"
                disabled={cmsSaving}
                className="w-full py-2.5 rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white font-semibold disabled:opacity-60"
              >
                {cmsSaving ? 'Menyimpan...' : cmsEditingId ? 'Simpan Pembaruan (Naik Versi)' : 'Terbitkan Artikel Panduan'}
              </button>
            </form>
          </GlassCard>

          <GlassCard className="lg:col-span-7 p-5 space-y-3">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              Daftar Artikel Knowledge CMS ({cmsArticles.length})
            </h2>
            {cmsArticles.length === 0 ? (
              <p className="text-slate-500 py-4">Belum ada artikel panduan tersimpan di CMS.</p>
            ) : (
              <div className="divide-y divide-slate-200/70 dark:divide-slate-800">
                {cmsArticles.map((art) => (
                  <div key={art.id} className="py-3 flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-[11px] font-bold text-[#0284C7]">v{art.version || 1}</span>
                        <StatusIndicator status={art.status || 'aktif'} />
                        {art.isOutdated && <span className="text-[11px] font-bold text-amber-600">Perlu Pembaruan</span>}
                        {!art.isPublished && <span className="text-[11px] text-slate-500">Draft Tersembunyi</span>}
                      </div>
                      <p className="text-sm font-bold text-slate-900 dark:text-white">{art.title}</p>
                      <p className="text-slate-500">
                        {art.category} · {art.roleTarget} · Diperbarui oleh {art.updatedByName || 'Sekretariat Nasional'}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => startEditArticle(art)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold hover:border-[#0284C7]"
                      >
                        <Edit3 className="w-3.5 h-3.5" /> Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteCmsArticle(art.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 font-semibold"
                      >
                        <Trash2 className="w-3.5 h-3.5" /> Hapus
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </GlassCard>
        </div>
      )}
    </div>
  );

  if (!user) {
    return (
      <div className="min-h-screen flex flex-col bg-[#F8FAFC] dark:bg-[#090D16] text-[#0F172A] dark:text-slate-100">
        <PublicNavbar />
        <PublicPageBanner
          eyebrow="Pusat Bantuan & Dokumentasi Operasional"
          title="Panduan Penggunaan SATU DPBI"
          subtitle="Panduan langkah demi langkah per peran, FAQ interaktif, glosarium istilah DPBI, dan kontak Sekretariat Nasional."
          breadcrumbs={[{ label: 'Beranda', path: '/' }, { label: 'Pusat Bantuan' }]}
          compact
        />
        <main className="flex-1 -mt-4 relative z-10">{body}</main>
        <PublicFooter footerCopyright={cms.footer_copyright} />
      </div>
    );
  }

  return body;
}
