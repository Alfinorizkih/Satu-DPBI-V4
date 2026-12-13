import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Award,
  Camera,
  CheckCircle2,
  ClipboardList,
  Copy,
  ExternalLink,
  Handshake,
  Search,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { apiGet, apiPost } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { INDONESIA_PROVINCES } from '../lib/provinces';
import { formatTanggalIndonesia } from '../lib/rbac';
import { PublicFooter, PublicNavbar } from '../components/public/PublicChrome';
import { EmptyState, GlassCard, LoadingSkeleton, SearchBar, StatusIndicator } from '../components/ui';
import { Button } from '../components/ui/Button';

// ==================== 1. BERITA & ARTIKEL PUBLIK (/berita, /berita/:slug) ====================
interface PublicBlogPost {
  id: string;
  slug: string;
  title: string;
  category: string;
  excerpt: string;
  body_markdown?: string;
  thumbnail_url?: string;
  author_name: string;
  published_at: string;
  province_code?: string | null;
}

export function PublicNewsPage({ slug }: { slug?: string }) {
  const { navigate, notify } = useAuth();
  const [posts, setPosts] = useState<PublicBlogPost[]>([]);
  const [detail, setDetail] = useState<PublicBlogPost | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [cat, setCat] = useState('');

  useEffect(() => {
    setLoading(true);
    setError(null);
    if (slug) {
      apiGet<{ post: PublicBlogPost }>(`/api/public/blog/${encodeURIComponent(slug)}`, true)
        .then((res) => setDetail(res.post))
        .catch((err) => setError(err instanceof Error ? err.message : 'Artikel berita tidak ditemukan.'))
        .finally(() => setLoading(false));
    } else {
      apiGet<{ posts: PublicBlogPost[] }>('/api/public/blog', true)
        .then((res) => setPosts(res.posts || []))
        .catch(() => setPosts([]))
        .finally(() => setLoading(false));
    }
  }, [slug]);

  const categories = useMemo(
    () => Array.from(new Set(posts.map((p) => p.category))).sort(),
    [posts]
  );

  const filteredPosts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return posts.filter((p) => {
      if (cat && p.category !== cat) return false;
      if (q && !p.title.toLowerCase().includes(q) && !p.excerpt.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [posts, search, cat]);

  return (
    <div className="min-h-screen flex flex-col bg-[#F8FAFC] dark:bg-[#090D16] text-[#0F172A] dark:text-slate-100">
      <PublicNavbar />
      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-8 space-y-6 motion-page-enter">
        {slug ? (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => navigate('/berita')}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0284C7] hover:underline"
              >
                <ArrowLeft className="w-3.5 h-3.5" /> Kembali ke Daftar Berita DPBI
              </button>
              {detail && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={async () => {
                    try {
                      await navigator.clipboard?.writeText(window.location.href);
                      notify('Tautan artikel berhasil disalin.', 'success');
                    } catch {
                      notify('Salin tautan dari bilah alamat browser.', 'info');
                    }
                  }}
                >
                  <Copy className="w-3.5 h-3.5" /> Salin Tautan
                </Button>
              )}
            </div>

            {loading ? (
              <LoadingSkeleton rows={4} />
            ) : error || !detail ? (
              <GlassCard className="p-8 text-center space-y-3">
                <h1 className="font-display text-xl font-bold text-slate-900 dark:text-white">Artikel Tidak Ditemukan</h1>
                <p className="text-sm text-slate-600 dark:text-slate-300">{error || 'Artikel mungkin belum diterbitkan.'}</p>
                <Button size="sm" onClick={() => navigate('/berita')}>
                  Lihat Artikel Lainnya
                </Button>
              </GlassCard>
            ) : (
              <article>
                <GlassCard className="p-6 sm:p-8 space-y-5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800 pb-4">
                    <span className="font-semibold uppercase tracking-wider text-[#0284C7]">{detail.category}</span>
                    <span className="tabular-nums">
                      Diterbitkan {formatTanggalIndonesia(detail.published_at, true)}
                    </span>
                  </div>
                  <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white leading-tight">
                    {detail.title}
                  </h1>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Penulis / Redaksi: <strong className="text-slate-800 dark:text-slate-200">{detail.author_name}</strong>
                  </p>
                  {detail.thumbnail_url && (
                    <img
                      src={detail.thumbnail_url}
                      alt={detail.title}
                      className="w-full max-h-80 object-cover rounded-xl border border-slate-200 dark:border-slate-800"
                    />
                  )}
                  <div className="text-sm sm:text-base text-slate-700 dark:text-slate-200 leading-relaxed whitespace-pre-line">
                    {detail.body_markdown || detail.excerpt}
                  </div>
                </GlassCard>
              </article>
            )}
          </>
        ) : (
          <>
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#0284C7]">
                  Kabar &amp; Publikasi Nasional
                </p>
                <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white mt-0.5">
                  Berita &amp; Warta Literasi Budaya
                </h1>
                <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 mt-1">
                  Liputan kegiatan resmi, siaran pers, dan cerita gerakan pelajar berbudaya dari 38 provinsi.
                </p>
              </div>
            </div>

            <GlassCard className="p-4 flex flex-wrap items-center gap-3">
              <SearchBar
                value={search}
                onChange={setSearch}
                placeholder="Cari judul atau topik berita..."
                className="flex-1 min-w-[220px]"
              />
              <select
                aria-label="Filter kategori berita"
                value={cat}
                onChange={(e) => setCat(e.target.value)}
                className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs"
              >
                <option value="">Semua Kategori</option>
                {categories.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </GlassCard>

            {loading ? (
              <LoadingSkeleton rows={4} />
            ) : filteredPosts.length === 0 ? (
              <EmptyState
                title="Belum Ada Berita Publik"
                description="Artikel berita yang telah diterbitkan oleh Sekretariat Nasional akan tampil di halaman ini."
              />
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
                {filteredPosts.map((post) => (
                  <GlassCard key={post.id} className="p-5 flex flex-col justify-between gap-4 motion-card">
                    <div className="space-y-2.5">
                      {post.thumbnail_url && (
                        <img
                          src={post.thumbnail_url}
                          alt={post.title}
                          loading="lazy"
                          className="w-full h-40 object-cover rounded-xl border border-slate-200 dark:border-slate-800"
                        />
                      )}
                      <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500">
                        <span className="font-semibold text-[#0284C7] uppercase">{post.category}</span>
                        <span className="tabular-nums">{formatTanggalIndonesia(post.published_at)}</span>
                      </div>
                      <h2 className="font-display text-base font-bold text-slate-900 dark:text-white leading-snug">
                        {post.title}
                      </h2>
                      <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-3 leading-relaxed">
                        {post.excerpt}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => navigate(`/berita/${encodeURIComponent(post.slug)}`)}
                      className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0284C7] hover:underline self-start"
                    >
                      <span>Baca Artikel Lengkap</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </GlassCard>
                ))}
              </div>
            )}
          </>
        )}
      </main>
      <PublicFooter />
    </div>
  );
}

// ==================== 2. GALERI TERKURASI BEBAS PII (/galeri) ====================
interface GalleryItem {
  id: string;
  title: string;
  caption: string;
  program_slug: string | null;
  province_code: string | null;
  provinceName: string;
  image_url: string;
  photo_credit: string;
  usage_rights: string | null;
  created_at: string;
}

export function PublicGalleryPage() {
  const [items, setItems] = useState<GalleryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<GalleryItem | null>(null);

  useEffect(() => {
    apiGet<{ items: GalleryItem[] }>('/api/public/gallery', true)
      .then((res) => setItems(res.items || []))
      .catch(() => setItems([]))
      .finally(() => setLoading(false));
  }, []);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter(
      (i) =>
        !q ||
        i.title.toLowerCase().includes(q) ||
        i.caption.toLowerCase().includes(q) ||
        i.provinceName.toLowerCase().includes(q)
    );
  }, [items, search]);

  return (
    <div className="min-h-screen flex flex-col bg-[#F8FAFC] dark:bg-[#090D16] text-[#0F172A] dark:text-slate-100">
      <PublicNavbar />
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-8 space-y-6 motion-page-enter">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#0284C7]">
              Dokumentasi Terkurasi &amp; Izin Publik
            </p>
            <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white mt-0.5">
              Galeri Budaya Nusantara DPBI
            </h1>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 mt-1">
              Seluruh foto telah melalui pemeriksaan perlindungan privasi pelajar (bebas PII) dan verifikasi hak cipta dokumentasi.
            </p>
          </div>
          <SearchBar
            value={search}
            onChange={setSearch}
            placeholder="Cari dokumentasi atau provinsi..."
            className="w-full sm:w-72"
          />
        </div>

        {/* Inline Expanded Photo Spotlight (No modal popup) */}
        {selected && (
          <GlassCard className="p-5 sm:p-6 border-sky-300 dark:border-sky-800 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-[11px] font-semibold uppercase text-[#0284C7]">
                  Pratinjau Dokumentasi · {selected.provinceName}
                </p>
                <h2 className="text-lg font-bold text-slate-900 dark:text-white">{selected.title}</h2>
              </div>
              <Button size="sm" variant="outline" onClick={() => setSelected(null)}>
                Tutup Pratinjau
              </Button>
            </div>
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-center">
              <div className="lg:col-span-7">
                <img
                  src={selected.image_url}
                  alt={selected.title}
                  className="w-full max-h-[420px] object-cover rounded-xl border border-slate-200 dark:border-slate-800"
                />
              </div>
              <div className="lg:col-span-5 space-y-3 text-xs">
                <p className="text-sm text-slate-700 dark:text-slate-200 leading-relaxed">{selected.caption}</p>
                <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 p-3.5 space-y-1.5">
                  <p>Kredit Foto: <strong className="text-slate-900 dark:text-white">{selected.photo_credit}</strong></p>
                  <p>Hak Penggunaan: <strong>{selected.usage_rights || 'Publikasi Resmi DPBI'}</strong></p>
                  <p>Tanggal Unggah: <span className="tabular-nums">{formatTanggalIndonesia(selected.created_at)}</span></p>
                </div>
              </div>
            </div>
          </GlassCard>
        )}

        {loading ? (
          <LoadingSkeleton rows={4} />
        ) : filtered.length === 0 ? (
          <EmptyState
            title="Belum Ada Foto Terkurasi"
            description="Dokumentasi kegiatan yang lulus moderasi perlindungan anak akan tampil di galeri ini."
          />
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
            {filtered.map((item) => (
              <GlassCard key={item.id} className="overflow-hidden flex flex-col justify-between motion-card">
                <button
                  type="button"
                  onClick={() => setSelected(item)}
                  className="text-left group focus-visible:outline-2 focus-visible:outline-[#0284C7]"
                >
                  <div className="aspect-[16/10] bg-slate-100 dark:bg-slate-800 overflow-hidden">
                    <img
                      src={item.image_url}
                      alt={item.title}
                      loading="lazy"
                      className="w-full h-full object-cover group-hover:scale-[1.02] transition-transform"
                    />
                  </div>
                  <div className="p-4 space-y-1.5">
                    <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500">
                      <span className="font-semibold text-[#0284C7]">{item.provinceName}</span>
                      <span className="inline-flex items-center gap-1">
                        <Camera className="w-3 h-3" /> {item.photo_credit}
                      </span>
                    </div>
                    <h2 className="text-sm font-bold text-slate-900 dark:text-white group-hover:text-[#0284C7] transition-colors">
                      {item.title}
                    </h2>
                    <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-2">{item.caption}</p>
                  </div>
                </button>
              </GlassCard>
            ))}
          </div>
        )}
      </main>
      <PublicFooter />
    </div>
  );
}

// ==================== 3. FORMULIR PUBLIK DINAMIS (/formulir, /formulir/:slug) ====================
interface DynamicField {
  key: string;
  label: string;
  type?: 'text' | 'textarea' | 'select' | 'number' | 'date';
  required?: boolean;
  options?: string[];
  placeholder?: string;
}

interface DynamicFormItem {
  id: string;
  slug: string;
  title: string;
  category: string;
  description: string;
  fields: DynamicField[];
  quota: number | null;
  provinceCode: string | null;
}

export function PublicFormsPage({ slug }: { slug?: string }) {
  const { navigate, notify } = useAuth();
  const [forms, setForms] = useState<DynamicFormItem[]>([]);
  const [activeForm, setActiveForm] = useState<DynamicFormItem | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [applicantName, setApplicantName] = useState('');
  const [applicantEmail, setApplicantEmail] = useState('');
  const [applicantPhone, setApplicantPhone] = useState('');
  const [provinceCode, setProvinceCode] = useState('31');
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const [receiptCode, setReceiptCode] = useState<string | null>(null);

  useEffect(() => {
    setLoading(true);
    setError(null);
    setReceiptCode(null);
    if (slug) {
      apiGet<{ form: DynamicFormItem }>(`/api/public/forms/${encodeURIComponent(slug)}`, true)
        .then((res) => setActiveForm(res.form))
        .catch((err) => setError(err instanceof Error ? err.message : 'Formulir tidak tersedia.'))
        .finally(() => setLoading(false));
    } else {
      apiGet<{ forms: DynamicFormItem[] }>('/api/public/forms', true)
        .then((res) => setForms(res.forms || []))
        .catch(() => setForms([]))
        .finally(() => setLoading(false));
    }
  }, [slug]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeForm) return;
    setSubmitting(true);
    try {
      const res = await apiPost<{ ok: boolean; submissionCode: string }>(
        `/api/public/forms/${encodeURIComponent(activeForm.slug)}/submit`,
        { applicantName, applicantEmail, applicantPhone, provinceCode, answers }
      );
      setReceiptCode(res.submissionCode);
      notify(`Formulir tercatat dengan nomor referensi ${res.submissionCode}.`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mengirim formulir.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#F8FAFC] dark:bg-[#090D16] text-[#0F172A] dark:text-slate-100">
      <PublicNavbar />
      <main className="flex-1 max-w-5xl w-full mx-auto px-4 sm:px-6 py-8 space-y-6 motion-page-enter">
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
            ) : error || !activeForm ? (
              <GlassCard className="p-8 text-center space-y-3">
                <h1 className="font-display text-xl font-bold">Formulir Tidak Ditemukan</h1>
                <p className="text-sm text-slate-600 dark:text-slate-300">{error}</p>
                <Button size="sm" onClick={() => navigate('/formulir')}>
                  Lihat Formulir Aktif
                </Button>
              </GlassCard>
            ) : receiptCode ? (
              <GlassCard className="p-6 sm:p-8 space-y-4 border-emerald-300 dark:border-emerald-800">
                <div className="flex items-center gap-2.5 text-emerald-700 dark:text-emerald-400">
                  <CheckCircle2 className="w-6 h-6 shrink-0" />
                  <h1 className="font-display text-xl font-bold">Pendaftaran / Pengisian Berhasil Dicatat</h1>
                </div>
                <p className="text-sm text-slate-600 dark:text-slate-300">
                  Terima kasih, <strong>{applicantName}</strong>. Pengisian untuk <strong>{activeForm.title}</strong> telah masuk ke antrean resmi Sekretariat DPBI.
                </p>
                <div className="rounded-xl bg-slate-50 dark:bg-slate-800/70 p-4 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="text-[11px] text-slate-500">Kode Referensi Bukti Pengisian</p>
                    <p className="font-mono text-lg font-bold text-[#0284C7]">{receiptCode}</p>
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={async () => {
                      await navigator.clipboard?.writeText(receiptCode).catch(() => {});
                      notify('Kode referensi disalin.', 'success');
                    }}
                  >
                    <Copy className="w-3.5 h-3.5" /> Salin Kode
                  </Button>
                </div>
              </GlassCard>
            ) : (
              <GlassCard className="p-6 sm:p-8 space-y-5">
                <div className="border-b border-slate-200 dark:border-slate-800 pb-4">
                  <p className="text-xs font-semibold uppercase tracking-wider text-[#0284C7]">
                    Formulir Resmi · {activeForm.category}
                  </p>
                  <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white mt-1">
                    {activeForm.title}
                  </h1>
                  {activeForm.description && (
                    <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 mt-1.5 leading-relaxed">
                      {activeForm.description}
                    </p>
                  )}
                </div>

                <form onSubmit={handleSubmit} className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label htmlFor="frm-name" className="block text-xs font-semibold mb-1">Nama Lengkap *</label>
                      <input
                        id="frm-name"
                        type="text"
                        required
                        minLength={3}
                        value={applicantName}
                        onChange={(e) => setApplicantName(e.target.value)}
                        className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-sm"
                      />
                    </div>
                    <div>
                      <label htmlFor="frm-email" className="block text-xs font-semibold mb-1">Email Aktif *</label>
                      <input
                        id="frm-email"
                        type="email"
                        required
                        value={applicantEmail}
                        onChange={(e) => setApplicantEmail(e.target.value)}
                        className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-sm"
                      />
                    </div>
                    <div>
                      <label htmlFor="frm-phone" className="block text-xs font-semibold mb-1">Nomor WhatsApp / Telepon</label>
                      <input
                        id="frm-phone"
                        type="tel"
                        value={applicantPhone}
                        onChange={(e) => setApplicantPhone(e.target.value)}
                        className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-sm"
                      />
                    </div>
                    <div>
                      <label htmlFor="frm-prov" className="block text-xs font-semibold mb-1">Asal Provinsi *</label>
                      <select
                        id="frm-prov"
                        value={provinceCode}
                        onChange={(e) => setProvinceCode(e.target.value)}
                        className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-sm"
                      >
                        {INDONESIA_PROVINCES.map((p) => (
                          <option key={p.code} value={p.code}>
                            {p.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {activeForm.fields.length > 0 && (
                    <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-4">
                      {activeForm.fields.map((f) => (
                        <div key={f.key}>
                          <label htmlFor={`fld-${f.key}`} className="block text-xs font-semibold mb-1">
                            {f.label} {f.required ? '*' : ''}
                          </label>
                          {f.type === 'textarea' ? (
                            <textarea
                              id={`fld-${f.key}`}
                              required={f.required}
                              rows={3}
                              placeholder={f.placeholder}
                              value={answers[f.key] || ''}
                              onChange={(e) => setAnswers((prev) => ({ ...prev, [f.key]: e.target.value }))}
                              className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-sm"
                            />
                          ) : f.type === 'select' && Array.isArray(f.options) ? (
                            <select
                              id={`fld-${f.key}`}
                              required={f.required}
                              value={answers[f.key] || ''}
                              onChange={(e) => setAnswers((prev) => ({ ...prev, [f.key]: e.target.value }))}
                              className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-sm"
                            >
                              <option value="">Pilih jawaban...</option>
                              {f.options.map((opt) => (
                                <option key={opt} value={opt}>
                                  {opt}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <input
                              id={`fld-${f.key}`}
                              type={f.type || 'text'}
                              required={f.required}
                              placeholder={f.placeholder}
                              value={answers[f.key] || ''}
                              onChange={(e) => setAnswers((prev) => ({ ...prev, [f.key]: e.target.value }))}
                              className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-sm"
                            />
                          )}
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="pt-2">
                    <Button type="submit" loading={submitting}>
                      Kirim Formulir Sekarang
                    </Button>
                  </div>
                </form>
              </GlassCard>
            )}
          </>
        ) : (
          <>
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#0284C7]">
                Pendaftaran &amp; Partisipasi Publik
              </p>
              <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white mt-0.5">
                Formulir Kegiatan &amp; Seleksi DPBI
              </h1>
              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 mt-1">
                Daftar formulir aktif yang dibuka oleh Sekretariat Nasional dan Koordinator Wilayah DPBI.
              </p>
            </div>

            {loading ? (
              <LoadingSkeleton rows={4} />
            ) : forms.length === 0 ? (
              <EmptyState
                title="Belum Ada Formulir Publik Aktif"
                description="Formulir pendaftaran kegiatan atau seleksi pelajar berbudaya yang dibuka akan muncul di sini."
              />
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                {forms.map((f) => (
                  <GlassCard key={f.id} className="p-5 flex flex-col justify-between gap-4 motion-card">
                    <div className="space-y-2">
                      <div className="flex items-center justify-between text-xs text-[#0284C7] font-semibold">
                        <span className="inline-flex items-center gap-1.5">
                          <ClipboardList className="w-4 h-4" /> {f.category}
                        </span>
                        {f.quota && <span className="font-mono text-[11px] text-slate-500">Kuota: {f.quota}</span>}
                      </div>
                      <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">{f.title}</h2>
                      <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                        {f.description}
                      </p>
                    </div>
                    <Button size="sm" onClick={() => navigate(`/formulir/${encodeURIComponent(f.slug)}`)}>
                      Isi Formulir <ArrowRight className="w-3.5 h-3.5" />
                    </Button>
                  </GlassCard>
                ))}
              </div>
            )}
          </>
        )}
      </main>
      <PublicFooter />
    </div>
  );
}

// ==================== 4. PORTAL KEMITRAAN & SPONSOR (/mitra) ====================
export function PublicPartnerPage() {
  const { notify } = useAuth();
  const [tab, setTab] = useState<'ajukan' | 'lacak'>('ajukan');

  const [organizationName, setOrganizationName] = useState('');
  const [contactName, setContactName] = useState('');
  const [contactEmail, setContactEmail] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [partnershipType, setPartnershipType] = useState('Pendidikan & Kebudayaan');
  const [provinceCode, setProvinceCode] = useState('31');
  const [title, setTitle] = useState('');
  const [summary, setSummary] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [receipt, setReceipt] = useState<{ trackingCode: string; accessToken: string } | null>(null);

  const [trackCode, setTrackCode] = useState('');
  const [trackToken, setTrackToken] = useState('');
  const [searching, setSearching] = useState(false);
  const [trackError, setTrackError] = useState<string | null>(null);
  const [tracked, setTracked] = useState<{
    trackingCode: string;
    organizationName: string;
    title: string;
    sector: string;
    status: string;
    progressNote: string;
    publicMilestoneNote: string;
    picName: string;
    updatedAt: string;
  } | null>(null);

  const handlePartnerSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const res = await apiPost<{ ok: boolean; trackingCode: string; accessToken: string }>(
        '/api/public/partner/submit',
        { organizationName, contactName, contactEmail, contactPhone, partnershipType, provinceCode, title, summary }
      );
      setReceipt({ trackingCode: res.trackingCode, accessToken: res.accessToken });
      setTrackCode(res.trackingCode);
      setTrackToken(res.accessToken);
      notify(`Usulan kemitraan dicatat (${res.trackingCode}). Simpan token akses Anda.`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mengirim usulan kemitraan.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleTrackStatus = async (e: React.FormEvent) => {
    e.preventDefault();
    setSearching(true);
    setTrackError(null);
    setTracked(null);
    try {
      const res = await apiGet<{ proposal: NonNullable<typeof tracked> }>(
        `/api/public/partner/status?code=${encodeURIComponent(trackCode.trim())}&token=${encodeURIComponent(trackToken.trim())}`,
        true
      );
      setTracked(res.proposal);
    } catch (err) {
      setTrackError(err instanceof Error ? err.message : 'Kode pelacakan atau token akses tidak cocok.');
    } finally {
      setSearching(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#F8FAFC] dark:bg-[#090D16] text-[#0F172A] dark:text-slate-100">
      <PublicNavbar />
      <main className="flex-1 max-w-5xl w-full mx-auto px-4 sm:px-6 py-8 space-y-6 motion-page-enter">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#0284C7]">
            Kolaborasi Instansi, Sekolah &amp; Mitra
          </p>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white mt-0.5">
            Portal Kemitraan &amp; Sponsor DPBI
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 mt-1">
            Ajukan proposal kerja sama program literasi budaya pelajar dan pantau perkembangan penelaahan secara transparan.
          </p>
        </div>

        <div className="flex gap-2 border-b border-slate-200 dark:border-slate-800">
          <button
            type="button"
            onClick={() => setTab('ajukan')}
            className={`px-4 py-2.5 text-xs font-semibold border-b-2 -mb-px transition-colors ${
              tab === 'ajukan'
                ? 'border-[#0284C7] text-[#0284C7]'
                : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            Ajukan Proposal Kemitraan
          </button>
          <button
            type="button"
            onClick={() => setTab('lacak')}
            className={`px-4 py-2.5 text-xs font-semibold border-b-2 -mb-px transition-colors ${
              tab === 'lacak'
                ? 'border-[#0284C7] text-[#0284C7]'
                : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            Lacak Progres Kemitraan
          </button>
        </div>

        {tab === 'ajukan' ? (
          receipt ? (
            <GlassCard className="p-6 sm:p-8 space-y-4 border-emerald-300 dark:border-emerald-800">
              <div className="flex items-center gap-2.5 text-emerald-700 dark:text-emerald-400">
                <Handshake className="w-6 h-6 shrink-0" />
                <h2 className="font-display text-xl font-bold">Usulan Kemitraan Terdaftar</h2>
              </div>
              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300">
                Simpan kode pelacakan dan token akses berikut untuk memeriksa perkembangan peninjauan di tab <strong>Lacak Progres Kemitraan</strong>.
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/70">
                  <p className="text-slate-500">Kode Pelacakan</p>
                  <p className="font-mono text-lg font-bold text-[#0284C7] mt-0.5">{receipt.trackingCode}</p>
                </div>
                <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/70">
                  <p className="text-slate-500">Token Akses Status (Rahasia Mitra)</p>
                  <p className="font-mono text-lg font-bold text-slate-900 dark:text-white mt-0.5">{receipt.accessToken}</p>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" onClick={() => setTab('lacak')}>
                  Lacak Status Sekarang <ArrowRight className="w-3.5 h-3.5" />
                </Button>
                <Button size="sm" variant="outline" onClick={() => setReceipt(null)}>
                  Ajukan Usulan Lain
                </Button>
              </div>
            </GlassCard>
          ) : (
            <GlassCard className="p-6 sm:p-8">
              <form onSubmit={handlePartnerSubmit} className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="mtr-org" className="block text-xs font-semibold mb-1">Nama Instansi / Lembaga / Perusahaan *</label>
                    <input
                      id="mtr-org"
                      type="text"
                      required
                      value={organizationName}
                      onChange={(e) => setOrganizationName(e.target.value)}
                      className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-sm"
                    />
                  </div>
                  <div>
                    <label htmlFor="mtr-contact" className="block text-xs font-semibold mb-1">Nama Narahubung *</label>
                    <input
                      id="mtr-contact"
                      type="text"
                      required
                      value={contactName}
                      onChange={(e) => setContactName(e.target.value)}
                      className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-sm"
                    />
                  </div>
                  <div>
                    <label htmlFor="mtr-email" className="block text-xs font-semibold mb-1">Email Resmi Narahubung *</label>
                    <input
                      id="mtr-email"
                      type="email"
                      required
                      value={contactEmail}
                      onChange={(e) => setContactEmail(e.target.value)}
                      className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-sm"
                    />
                  </div>
                  <div>
                    <label htmlFor="mtr-phone" className="block text-xs font-semibold mb-1">Telepon / WhatsApp</label>
                    <input
                      id="mtr-phone"
                      type="tel"
                      value={contactPhone}
                      onChange={(e) => setContactPhone(e.target.value)}
                      className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-sm"
                    />
                  </div>
                  <div>
                    <label htmlFor="mtr-type" className="block text-xs font-semibold mb-1">Bidang / Sektor Kemitraan</label>
                    <select
                      id="mtr-type"
                      value={partnershipType}
                      onChange={(e) => setPartnershipType(e.target.value)}
                      className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-sm"
                    >
                      <option value="Pendidikan & Kebudayaan">Pendidikan &amp; Kebudayaan</option>
                      <option value="Sponsorship Program Nasional">Sponsorship Program Nasional</option>
                      <option value="Kolaborasi Media & Publikasi">Kolaborasi Media &amp; Publikasi</option>
                      <option value="Dukungan Wilayah / Daerah">Dukungan Wilayah / Daerah</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor="mtr-prov" className="block text-xs font-semibold mb-1">Cakupan Provinsi Utama</label>
                    <select
                      id="mtr-prov"
                      value={provinceCode}
                      onChange={(e) => setProvinceCode(e.target.value)}
                      className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-sm"
                    >
                      {INDONESIA_PROVINCES.map((p) => (
                        <option key={p.code} value={p.code}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <div>
                  <label htmlFor="mtr-title" className="block text-xs font-semibold mb-1">Judul Rencana Kerja Sama *</label>
                  <input
                    id="mtr-title"
                    type="text"
                    required
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="Contoh: Program Beasiswa Literasi Budaya Pelajar Nusantara"
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-sm"
                  />
                </div>
                <div>
                  <label htmlFor="mtr-summary" className="block text-xs font-semibold mb-1">Ringkasan Bentuk Kerja Sama (Min. 15 karakter) *</label>
                  <textarea
                    id="mtr-summary"
                    required
                    minLength={15}
                    rows={4}
                    value={summary}
                    onChange={(e) => setSummary(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-sm"
                  />
                </div>
                <Button type="submit" loading={submitting}>
                  <Handshake className="w-4 h-4" /> Kirim Usulan Kemitraan
                </Button>
              </form>
            </GlassCard>
          )
        ) : (
          <GlassCard className="p-6 sm:p-8 space-y-5">
            <form onSubmit={handleTrackStatus} className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
              <div>
                <label htmlFor="trk-code" className="block text-xs font-semibold mb-1">Kode Pelacakan (MTR-...)</label>
                <input
                  id="trk-code"
                  type="text"
                  required
                  value={trackCode}
                  onChange={(e) => setTrackCode(e.target.value)}
                  placeholder="MTR-2026-XXXXXX"
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-sm font-mono uppercase"
                />
              </div>
              <div>
                <label htmlFor="trk-token" className="block text-xs font-semibold mb-1">Token Akses Status</label>
                <input
                  id="trk-token"
                  type="text"
                  required
                  value={trackToken}
                  onChange={(e) => setTrackToken(e.target.value)}
                  placeholder="16 karakter hex"
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-sm font-mono uppercase"
                />
              </div>
              <Button type="submit" loading={searching}>
                <Search className="w-4 h-4" /> Periksa Status
              </Button>
            </form>

            {trackError && (
              <p role="alert" className="text-xs text-rose-600 dark:text-rose-400">
                {trackError}
              </p>
            )}

            {tracked && (
              <div className="rounded-xl border border-sky-200 dark:border-sky-800 bg-sky-50/60 dark:bg-sky-950/30 p-5 space-y-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="font-mono text-[11px] text-slate-500">{tracked.trackingCode} · {tracked.sector}</p>
                    <h2 className="text-base font-bold text-slate-900 dark:text-white">{tracked.title}</h2>
                    <p className="text-slate-600 dark:text-slate-300">{tracked.organizationName}</p>
                  </div>
                  <StatusIndicator status={tracked.status} />
                </div>
                <p className="text-sm text-slate-700 dark:text-slate-200 leading-relaxed">{tracked.progressNote}</p>
                {tracked.publicMilestoneNote && (
                  <p className="text-slate-600 dark:text-slate-300">
                    Catatan Milestone: <strong>{tracked.publicMilestoneNote}</strong>
                  </p>
                )}
                <div className="flex flex-wrap justify-between gap-2 pt-2 border-t border-sky-200/70 dark:border-sky-900 text-[11px] text-slate-500">
                  <span>PIC Penanganan: {tracked.picName}</span>
                  <span className="tabular-nums">Diperbarui: {formatTanggalIndonesia(tracked.updatedAt, true)}</span>
                </div>
              </div>
            )}
          </GlassCard>
        )}
      </main>
      <PublicFooter />
    </div>
  );
}

// ==================== 5. ETALASE PORTOFOLIO & KARYA DUTA PUBLIK (/portofolio) ====================
interface PublicPortfolioItem {
  id: string;
  displayName: string;
  provinceCode: string | null;
  provinceName: string | null;
  title: string;
  category: string;
  description: string;
  evidenceUrl: string;
  achievedAt: string;
  isFeatured: boolean;
}

export function PublicPortfoliosPage() {
  const [items, setItems] = useState<PublicPortfolioItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [cat, setCat] = useState('');

  useEffect(() => {
    apiGet<{ portfolios: PublicPortfolioItem[] }>('/api/public/portfolios', true)
      .then((res) => setItems(res.portfolios || []))
      .catch(() => setItems([]))
      .finally(() => setLoading(false));
  }, []);

  const categories = useMemo(
    () => Array.from(new Set(items.map((p) => p.category))).sort(),
    [items]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((p) => {
      if (cat && p.category !== cat) return false;
      if (
        q &&
        !p.title.toLowerCase().includes(q) &&
        !p.displayName.toLowerCase().includes(q) &&
        !(p.provinceName || '').toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [items, search, cat]);

  return (
    <div className="min-h-screen flex flex-col bg-[#F8FAFC] dark:bg-[#090D16] text-[#0F172A] dark:text-slate-100">
      <PublicNavbar />
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-8 space-y-6 motion-page-enter">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#0284C7]">
              Apresiasi Prestasi &amp; Karya Berbudaya
            </p>
            <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white mt-0.5">
              Portofolio &amp; Karya Duta DPBI
            </h1>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 mt-1">
              Menampilkan karya dan prestasi pelajar dengan persetujuan publik eksplisit (opt-in) dan moderasi sekretariat, tanpa informasi pribadi sensitif.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <SearchBar value={search} onChange={setSearch} placeholder="Cari karya, duta, provinsi..." className="w-56" />
            <select
              aria-label="Filter kategori portofolio"
              value={cat}
              onChange={(e) => setCat(e.target.value)}
              className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs"
            >
              <option value="">Semua Kategori</option>
              {categories.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
        </div>

        {loading ? (
          <LoadingSkeleton rows={4} />
        ) : filtered.length === 0 ? (
          <EmptyState
            title="Belum Ada Portofolio Publik Disetujui"
            description="Karya dan prestasi Duta DPBI yang memiliki persetujuan publik eksplisit dan telah dimoderasi akan ditampilkan di sini."
          />
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {filtered.map((p) => (
              <GlassCard key={p.id} className="p-5 flex flex-col justify-between gap-4 motion-card">
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="inline-flex items-center gap-1 font-semibold text-[#0284C7]">
                      {p.isFeatured ? <Sparkles className="w-3.5 h-3.5" /> : <Award className="w-3.5 h-3.5" />}
                      {p.category}
                    </span>
                    <span className="text-slate-500 tabular-nums">{formatTanggalIndonesia(p.achievedAt)}</span>
                  </div>
                  <h2 className="font-display text-base font-bold text-slate-900 dark:text-white leading-snug">
                    {p.title}
                  </h2>
                  <p className="text-xs font-medium text-slate-700 dark:text-slate-200">
                    {p.displayName} · <span className="text-slate-500">{p.provinceName || 'Nasional'}</span>
                  </p>
                  <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">{p.description}</p>
                </div>
                <div className="pt-3 border-t border-slate-200/80 dark:border-slate-800 flex items-center justify-between text-xs">
                  <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-medium">
                    <ShieldCheck className="w-3.5 h-3.5" /> Izin Publik Sah
                  </span>
                  {p.evidenceUrl && /^https?:\/\//i.test(p.evidenceUrl) && (
                    <a
                      href={p.evidenceUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 font-semibold text-[#0284C7] hover:underline"
                    >
                      Lihat Karya <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                </div>
              </GlassCard>
            ))}
          </div>
        )}
      </main>
      <PublicFooter />
    </div>
  );
}
